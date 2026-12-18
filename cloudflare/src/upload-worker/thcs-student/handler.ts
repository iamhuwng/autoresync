import { calculateBandScore } from '../../../../src/services/autoMarking.service.ts';
import { markThcsTest, thcsResultToTestMarkingResult } from '../../../../src/services/thcsAutoMarking.service.ts';
import { shuffleTest } from '../../../../src/utils/thcsShuffle.ts';
import { evaluateEffectiveDeadline } from '../../../../shared/integrity/effectiveDeadlineCore.ts';
import { buildCanonicalHomeworkResultId, sha256HexUtf8 } from '../../../../shared/integrity/integritySealCore.ts';
import {
  asRecord,
  createFirebaseAdminRestClient,
  encodeFirestoreFields,
  HomeworkIntegrityError,
  safeDocSegment,
  type JsonRecord,
} from '../homework-integrity/firestoreRest.ts';
import { authorizeHomeworkAssignmentForStudent } from '../homework-integrity/repository.ts';
import { buildHomeworkSealWrites, type InlineSealBatch } from '../homework-integrity/sealHelper.ts';
import {
  applyBoundedAiWritingGrades,
  authorizeLiveThcsSession,
  authorizeThcsCourseEnrollment,
  loadThcsTestVersion,
  sanitizeThcsAnswers,
  stripThcsAnswerKeys,
  verifyTestInCourse,
  type ThcsStudentEnv,
} from './helpers.ts';

const MAX_BODY_BYTES = 512 * 1024;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const ATTEMPT_ID_PATTERN = /^hw_att_[A-Za-z0-9_-]{1,128}$/u;

export interface ThcsStudentHandlers {
  readonly read: (request: Request, env: ThcsStudentEnv, uid: string, now?: number) => Promise<Response>;
  readonly submit: (request: Request, env: ThcsStudentEnv, uid: string, now?: number) => Promise<Response>;
}

const jsonRes = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

async function parseJsonBody(request: Request): Promise<JsonRecord> {
  if (request.method !== 'POST') throw new HomeworkIntegrityError('method_not_allowed', 405);
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_BODY_BYTES) throw new HomeworkIntegrityError('body_too_large', 413);
  try {
    return asRecord(JSON.parse(new TextDecoder().decode(buf)));
  } catch {
    throw new HomeworkIntegrityError('invalid_json', 400);
  }
}

function parseInlineBatch(raw: unknown): InlineSealBatch | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const b = raw as Record<string, unknown>;
  return {
    ...(typeof b.batchId === 'string' ? { batchId: b.batchId } : {}),
    ...(typeof b.clientId === 'string' ? { clientId: b.clientId } : {}),
    ...(typeof b.seq === 'number' && Number.isSafeInteger(b.seq) ? { seq: b.seq } : {}),
    ...(typeof b.chainHash === 'string' ? { chainHash: b.chainHash } : {}),
    ...(Array.isArray(b.events) ? { events: b.events as InlineSealBatch['events'] } : {}),
    ...(typeof b.finalSeq === 'number' && Number.isSafeInteger(b.finalSeq) ? { finalSeq: b.finalSeq } : {}),
    ...(typeof b.batchChainHash === 'string' ? { batchChainHash: b.batchChainHash } : {}),
    ...(b.telemetryIncomplete === true ? { telemetryIncomplete: true } : {}),
  };
}

function buildTestSummary(test: JsonRecord): JsonRecord {
  const meta = asRecord(test.metadata);
  const sections = Array.isArray(test.sections) ? test.sections.map(asRecord) : [];
  const questionCount = sections.reduce((sum, s) => sum + (Array.isArray(s.questions) ? s.questions.length : 0), 0);
  return {
    id: test.id,
    title: typeof meta.title === 'string' ? meta.title : 'THCS Test',
    description: typeof meta.description === 'string' ? meta.description : '',
    duration: typeof meta.duration === 'number' ? meta.duration : 45,
    grade: meta.grade ?? null,
    subject: meta.subject ?? null,
    difficulty: meta.difficulty ?? null,
    sectionCount: sections.length,
    questionCount,
    hasExternalAudio: sections.some((s) => Boolean(s.externalAudio)),
    externalAudioVersionId: typeof test.externalAudioVersionId === 'string' ? test.externalAudioVersionId : null,
  };
}

export function createThcsStudentHandlers(fetchImpl: typeof fetch = globalThis.fetch): ThcsStudentHandlers {
  const read: ThcsStudentHandlers['read'] = async (request, env, uid, now = Date.now()) => {
    try {
      const body = await parseJsonBody(request);
      const mode = typeof body.mode === 'string' ? body.mode : '';
      const client = createFirebaseAdminRestClient(env, fetchImpl);

      if (mode === 'course_summary') {
        const courseId = typeof body.courseId === 'string' ? body.courseId : '';
        const rawIds = Array.isArray(body.testIds) ? body.testIds : [];
        const uniqueIds = [...new Set(rawIds.filter((v): v is string => typeof v === 'string' && ID_PATTERN.test(v)))];
        if (!ID_PATTERN.test(courseId) || uniqueIds.length === 0 || uniqueIds.length > 20) {
          return jsonRes({ error: 'invalid_course_summary_request' }, 400);
        }
        const testIds = uniqueIds;
        const { course } = await authorizeThcsCourseEnrollment(client, courseId, uid, now);
        const linked = await verifyTestInCourse(client, courseId, testIds);
        if (!linked) return jsonRes({ error: 'course_material_forbidden' }, 403);
        const tests = await Promise.all(testIds.map(async (testId) => {
          const doc = await client.readRtdb<JsonRecord>(`tests/${testId}`);
          if (!doc) return null;
          if (doc.isPublic !== true && doc.ownerId !== course.ownerId) return null;
          return buildTestSummary(doc);
        }));
        return jsonRes({
          summaries: Object.fromEntries(tests.filter((t): t is JsonRecord => t !== null).map((t) => [String(t.id), t])),
        });
      }

      if (mode === 'source_review') {
        const resultId = typeof body.resultId === 'string' ? body.resultId : '';
        if (!ID_PATTERN.test(resultId)) return jsonRes({ error: 'invalid_result_id' }, 400);
        const resultRaw = await client.readRtdb<JsonRecord>(`test_results/${resultId}`);
        const result = asRecord(resultRaw);
        const submittedAt = Number(result.submittedAt ?? 0);
        if (
          !resultRaw
          || result.studentId !== uid
          || result.testType !== 'THCS-THPT'
          || !Number.isFinite(submittedAt)
          || submittedAt <= 0
        ) {
          return jsonRes({ error: 'source_review_forbidden' }, 403);
        }
        const ctx = asRecord(result.context);
        if (ctx.type === 'homework') {
          const hwId = String(asRecord(ctx.assignment).homeworkId ?? asRecord(ctx.source).id ?? '');
          if (!hwId || !ID_PATTERN.test(hwId)) {
            return jsonRes({ error: 'feedback_not_released' }, 403);
          }
          const hwDoc = await client.readDoc(`homework_assignments/${hwId}`);
          if (!hwDoc && result.feedbackReleased !== true) {
            return jsonRes({ error: 'feedback_not_released' }, 403);
          }
          const hwCfg = asRecord(hwDoc?.data.config);
          const thcsCfg = asRecord(hwDoc?.data.thcsConfig);
          const timing = String(thcsCfg.feedbackTiming ?? hwCfg.feedbackTiming ?? 'after-submission')
            .trim()
            .toLowerCase();
          if (hwCfg.allowAnswerReview === false || thcsCfg.showCorrectAnswers === false) {
            return jsonRes({ error: 'feedback_not_released' }, 403);
          }
          if (timing === 'never') {
            return jsonRes({ error: 'feedback_not_released' }, 403);
          }
          if (timing === 'manual' && result.feedbackReleased !== true) {
            return jsonRes({ error: 'feedback_not_released' }, 403);
          }
          if (timing === 'after-deadline' || timing === 'after_deadline') {
            const schedule = asRecord(hwDoc?.data.scheduling);
            const override = asRecord(asRecord(hwDoc?.data.studentOverrides)[uid]);
            const dueAt = Number(override.dueDate ?? schedule.dueDate ?? 0);
            if (!Number.isFinite(dueAt) || dueAt <= 0 || now < dueAt) {
              return jsonRes({ error: 'feedback_not_released' }, 403);
            }
          }
        }
        const testId = String(result.testId ?? '');
        if (!ID_PATTERN.test(testId)) return jsonRes({ error: 'thcs_test_not_found' }, 404);
        const versionId = typeof result.materialVersionId === 'string' ? result.materialVersionId : undefined;
        const { test } = await loadThcsTestVersion(client, testId, versionId);
        return jsonRes({
          resultId,
          testId,
          source: {
            id: test.id,
            metadata: test.metadata,
            sections: test.sections,
          },
        });
      }

      const testId = typeof body.testId === 'string' ? body.testId : '';
      if (!ID_PATTERN.test(testId)) return jsonRes({ error: 'invalid_test_id' }, 400);

      if (mode === 'homework') {
        const homeworkId = typeof body.homeworkId === 'string' ? body.homeworkId : '';
        const attemptId = typeof body.attemptId === 'string' ? body.attemptId : '';
        if (!ID_PATTERN.test(homeworkId) || !ATTEMPT_ID_PATTERN.test(attemptId)) {
          return jsonRes({ error: 'invalid_homework_read' }, 400);
        }
        const assignment = await authorizeHomeworkAssignmentForStudent(client, homeworkId, uid);
        if (assignment.data.materialId !== testId) return jsonRes({ error: 'homework_test_mismatch' }, 409);
        const submission = await client.readDoc(`homework_submissions/${attemptId}`);
        if (!submission || submission.data.studentId !== uid || submission.data.homeworkId !== homeworkId) {
          return jsonRes({ error: 'homework_forbidden' }, 403);
        }
        const pinnedVersion = typeof asRecord(assignment.data.contentRef).version === 'string'
          ? String(asRecord(assignment.data.contentRef).version)
          : undefined;
        const { test, versionId } = await loadThcsTestVersion(client, testId, pinnedVersion);
        const shuffleSeed = typeof submission.data.shuffleSeed === 'string' && submission.data.shuffleSeed
          ? submission.data.shuffleSeed
          : uid;
        const shuffled = shuffleTest(test, shuffleSeed);
        return jsonRes({
          document: stripThcsAnswerKeys(shuffled),
          serverShuffled: true,
          shuffleSeed,
          ...(versionId ? { versionId } : {}),
        });
      }

      if (mode === 'course_material') {
        const courseId = typeof body.courseId === 'string' ? body.courseId : '';
        const moduleId = typeof body.moduleId === 'string' ? body.moduleId : undefined;
        if (!ID_PATTERN.test(courseId)) return jsonRes({ error: 'invalid_course_read' }, 400);
        const { course } = await authorizeThcsCourseEnrollment(client, courseId, uid, now);
        const linked = await verifyTestInCourse(client, courseId, [testId], moduleId);
        if (!linked) return jsonRes({ error: 'course_material_forbidden' }, 403);
        const { test, versionId } = await loadThcsTestVersion(client, testId, typeof body.versionId === 'string' ? body.versionId : undefined);
        if (test.isPublic !== true && test.ownerId !== course.ownerId) {
          return jsonRes({ error: 'thcs_test_forbidden' }, 403);
        }
        const shuffleSeed = typeof body.shuffleSeed === 'string' && ID_PATTERN.test(body.shuffleSeed) ? body.shuffleSeed : uid;
        const shuffled = shuffleTest(test, shuffleSeed);
        return jsonRes({
          document: stripThcsAnswerKeys(shuffled),
          serverShuffled: true,
          shuffleSeed,
          ...(versionId ? { versionId } : {}),
        });
      }

      if (mode === 'self_study') {
        const { test, versionId } = await loadThcsTestVersion(client, testId);
        if (test.isPublic !== true) return jsonRes({ error: 'thcs_test_forbidden' }, 403);
        const shuffleSeed = typeof body.shuffleSeed === 'string' && ID_PATTERN.test(body.shuffleSeed) ? body.shuffleSeed : uid;
        const shuffled = shuffleTest(test, shuffleSeed);
        return jsonRes({
          document: stripThcsAnswerKeys(shuffled),
          serverShuffled: true,
          shuffleSeed,
          ...(versionId ? { versionId } : {}),
        });
      }

      if (mode === 'live_session') {
        const sessionCode = typeof body.sessionCode === 'string' ? body.sessionCode : '';
        if (!ID_PATTERN.test(sessionCode)) return jsonRes({ error: 'invalid_live_session' }, 400);
        await authorizeLiveThcsSession(client, sessionCode, testId, uid, now);
        const { test, versionId } = await loadThcsTestVersion(client, testId);
        const shuffleSeed = `${sessionCode}_${uid}`;
        const shuffled = shuffleTest(test, shuffleSeed);
        return jsonRes({
          document: stripThcsAnswerKeys(shuffled),
          serverShuffled: true,
          shuffleSeed,
          ...(versionId ? { versionId } : {}),
        });
      }

      return jsonRes({ error: 'invalid_thcs_mode' }, 400);
    } catch (error) {
      if (error instanceof HomeworkIntegrityError) return jsonRes({ error: error.code }, error.status);
      return jsonRes({ error: 'thcs_read_unavailable' }, 503);
    }
  };

  const submit: ThcsStudentHandlers['submit'] = async (request, env, uid, now = Date.now()) => {
    try {
      const body = await parseJsonBody(request);
      const mode = typeof body.mode === 'string' ? body.mode : 'homework';
      const testId = typeof body.testId === 'string' ? body.testId : '';
      if (!ID_PATTERN.test(testId)) return jsonRes({ error: 'invalid_test_id' }, 400);

      const client = createFirebaseAdminRestClient(env, fetchImpl);
      await client.assertNotRestoring();
      const nowTime = Number.isFinite(now) ? Math.trunc(now) : Date.now();
      const timeElapsed = typeof body.timeElapsed === 'number' && Number.isFinite(body.timeElapsed) && body.timeElapsed >= 0
        ? Math.round(body.timeElapsed)
        : 0;
      const studentBearer = request.headers.get('Authorization');

      if (mode === 'homework') {
        const homeworkId = typeof body.homeworkId === 'string' ? body.homeworkId : '';
        const attemptId = typeof body.attemptId === 'string' ? body.attemptId : '';
        if (!ID_PATTERN.test(homeworkId) || !ATTEMPT_ID_PATTERN.test(attemptId)) {
          return jsonRes({ error: 'invalid_homework_submit' }, 400);
        }
        const assignment = await authorizeHomeworkAssignmentForStudent(client, homeworkId, uid);
        if (assignment.data.materialId !== testId) return jsonRes({ error: 'homework_test_mismatch' }, 409);

        const resultId = await buildCanonicalHomeworkResultId('thcs', attemptId);
        const markerPath = `homework_assignment_student_stats/${safeDocSegment(homeworkId)}_${safeDocSegment(uid)}`;
        const [[submissionDoc, reportDoc, timelineDoc, markerDoc], studentProfileRaw] = await Promise.all([
          client.readManyDocs([
            `homework_submissions/${attemptId}`,
            `homework_integrity_reports/${attemptId}`,
            `homework_integrity_timelines/${attemptId}`,
            markerPath,
          ]),
          client.readRtdb<JsonRecord>(`users/${uid}`),
        ]);

        if (!submissionDoc || submissionDoc.data.studentId !== uid || submissionDoc.data.homeworkId !== homeworkId) {
          return jsonRes({ error: 'homework_forbidden' }, 403);
        }
        const alreadySubmitted = ['submitted', 'graded'].includes(String(submissionDoc.data.status));
        if (alreadySubmitted && submissionDoc.data.resultId && submissionDoc.data.resultId !== resultId) {
          return jsonRes({ error: 'homework_already_submitted' }, 409);
        }
        if (alreadySubmitted && submissionDoc.data.projectionState === 'complete') {
          const existing = asRecord(await client.readRtdb(`test_results/${resultId}`).catch(() => null));
          return jsonRes({
            resultId,
            attemptId,
            replayed: true,
            score: Number(submissionDoc.data.score ?? existing.totalScore ?? 0),
            maxScore: Number(submissionDoc.data.maxScore ?? existing.maxScore ?? 0),
            percentage: Number(submissionDoc.data.percentage ?? existing.percentage ?? 0),
          });
        }

        const submittedAt = alreadySubmitted && typeof submissionDoc.data.submittedAt === 'number'
          ? submissionDoc.data.submittedAt
          : nowTime;
        const schedule = asRecord(assignment.data.scheduling);
        const config = asRecord(assignment.data.config);
        const override = asRecord(asRecord(assignment.data.studentOverrides)[uid]);
        const deadline = evaluateEffectiveDeadline({
          availableFrom: schedule.availableFrom,
          dueAt: schedule.dueDate,
          overrideDueAt: override.dueDate,
          exempted: override.exempted,
          lateSubmissionAllowed: config.lateSubmissionAllowed,
        }, submittedAt);
        if (!alreadySubmitted && !deadline.canSubmit) {
          return jsonRes({ error: 'homework_closed' }, 409);
        }

        const pinnedVersion = typeof asRecord(assignment.data.contentRef).version === 'string'
          ? String(asRecord(assignment.data.contentRef).version)
          : undefined;
        const { test, versionId } = await loadThcsTestVersion(client, testId, pinnedVersion);
        // P0 Shuffle Parity: reconstruct exact shuffle order served to the student!
        const shuffleSeed = typeof submissionDoc.data.shuffleSeed === 'string' && submissionDoc.data.shuffleSeed
          ? submissionDoc.data.shuffleSeed
          : uid;
        const shuffled = shuffleTest(test, shuffleSeed);
        const answers = sanitizeThcsAnswers(body.answers, shuffled.sections);
        const rawGrading = markThcsTest(testId, uid, shuffled.sections, answers);
        const grading = await applyBoundedAiWritingGrades({
          env,
          studentBearer,
          sections: shuffled.sections,
          grading: rawGrading,
        });

        // Apply THCS late penalty if configured
        const thcsCfg = asRecord(assignment.data.thcsConfig);
        if (deadline.isLate && thcsCfg.lateSubmissionPolicy === 'penalty' && typeof thcsCfg.penaltyPercent === 'number' && thcsCfg.penaltyPercent > 0) {
          const factor = Math.max(0, 1 - thcsCfg.penaltyPercent / 100);
          grading.totalPoints = Math.round(grading.totalPoints * factor * 100) / 100;
          grading.scaledScore = grading.maxPoints > 0 ? Math.round((grading.totalPoints / grading.maxPoints) * 100) / 10 : 0;
        }

        const { markingResult, thcsData } = thcsResultToTestMarkingResult(grading, shuffled.metadata, shuffled.sections);
        const bandScore = calculateBandScore(markingResult.percentage);
        const teacherId = typeof assignment.data.createdBy === 'string' ? assignment.data.createdBy : '';
        const studentProfile = asRecord(studentProfileRaw);
        const studentName = typeof studentProfile.displayName === 'string' && studentProfile.displayName.trim()
          ? studentProfile.displayName.trim()
          : 'Student';

        // Step 2: Authoritative Firestore Terminal Commit BEFORE RTDB projection!
        if (!alreadySubmitted) {
          const submissionUpdate: JsonRecord = {
            id: attemptId,
            status: 'submitted',
            projectionState: 'pending',
            resultId,
            score: markingResult.totalScore,
            maxScore: markingResult.maxScore,
            percentage: markingResult.percentage,
            bandScore,
            submittedAt,
            timeSpent: timeElapsed,
            isLate: deadline.isLate,
          };
          const seal = buildHomeworkSealWrites({
            docName: client.docName,
            attemptId,
            homeworkId,
            studentId: uid,
            teacherId,
            resultId,
            submittedAt,
            isLate: deadline.isLate,
            report: reportDoc,
            timeline: timelineDoc,
            marker: markerDoc,
            inlineBatch: parseInlineBatch(body.inlineBatch),
            writeNotificationProof: true,
          });
          await client.commitWrites([
            {
              update: {
                name: client.docName(`homework_submissions/${attemptId}`),
                fields: encodeFirestoreFields(submissionUpdate),
              },
              updateMask: { fieldPaths: Object.keys(submissionUpdate) },
              currentDocument: { updateTime: submissionDoc.updateTime },
            },
            ...seal.writes,
          ]);
        }

        // Step 3: Keyed RTDB Projections (exact THCS schema v3: NO teacherId field on test_results, sessionCode = homework_practice_<attemptId>)
        const sessionCode = `homework_practice_${attemptId}`;
        const summary = {
          resultId,
          studentId: uid,
          studentName,
          testId,
          sessionCode,
          submittedAt,
          percentage: markingResult.percentage,
          bandScore,
          testSkill: 'Mixed',
          testTitle: shuffled.metadata.title,
        };
        const rtdbResult: JsonRecord = {
          ...summary,
          testType: 'THCS-THPT',
          deliveryEngine: 'thcs-homework',
          ...(versionId ? { materialVersionId: versionId } : {}),
          totalScore: markingResult.totalScore,
          maxScore: markingResult.maxScore,
          questionResults: markingResult.questionResults,
          correct: markingResult.summary.correct,
          incorrect: markingResult.summary.incorrect,
          partialCredit: markingResult.summary.partialCredit,
          totalQuestions: markingResult.summary.totalQuestions,
          testDuration: shuffled.metadata.duration,
          timeElapsed,
          createdAt: submittedAt,
          markingStatus: grading.gradingStatus === 'fully-graded' ? 'auto-marked' : 'pending-review',
          isGuest: false,
          thcsData,
          context: {
            type: 'homework',
            assignment: { homeworkId },
            source: { type: 'homework', id: homeworkId, submissionId: attemptId },
          },
          visibility: {
            ownershipResolved: false,
          },
        };
        const rtdbUpdates: Record<string, unknown> = {
          [`test_results/${resultId}`]: rtdbResult,
          [`test_results_by_student/${uid}/${resultId}`]: summary,
          [`test_results_by_session/${sessionCode}/${resultId}`]: summary,
          ...(teacherId ? { [`teacher_result_keys/${teacherId}/${resultId}`]: true } : {}),
          ...(versionId ? {
            [`thcs_result_audio/${resultId}`]: {
              studentId: uid,
              testId,
              versionId,
              ownerId: test.ownerId ?? teacherId,
              homeworkId,
              teacherId,
            },
          } : {}),
        };
        await client.patchRtdb(rtdbUpdates);

        // Step 4: Mark projectionState = 'complete'
        await client.commitWrites([
          {
            update: {
              name: client.docName(`homework_submissions/${attemptId}`),
              fields: encodeFirestoreFields({ projectionState: 'complete' }),
            },
            updateMask: { fieldPaths: ['projectionState'] },
          },
        ]);

        const questionCorrectMap: Record<string, boolean> = {};
        for (const [qNum, qr] of Object.entries(grading.questionResults)) {
          questionCorrectMap[qNum] = Boolean(qr.isCorrect);
        }
        return jsonRes({
          resultId,
          attemptId,
          totalScore: markingResult.totalScore,
          maxScore: markingResult.maxScore,
          percentage: markingResult.percentage,
          scaledScore: grading.scaledScore,
          pendingWritingCount: Number(thcsData.pendingWritingCount ?? 0),
          gradingStatus: grading.gradingStatus,
          questionCorrectMap,
          replayed: alreadySubmitted,
        });
      }

      // Non-homework modes: course_material | self_study | live_session
      let course: JsonRecord | null = null;
      let sessionCode = '';
      const courseId = typeof body.courseId === 'string' ? body.courseId : '';
      const moduleId = typeof body.moduleId === 'string' ? body.moduleId : '';
      if (mode === 'course_material') {
        if (!ID_PATTERN.test(courseId)) return jsonRes({ error: 'invalid_course_submit' }, 400);
        const enrolled = await authorizeThcsCourseEnrollment(client, courseId, uid, nowTime);
        course = enrolled.course;
        const linked = await verifyTestInCourse(client, courseId, [testId], moduleId || undefined);
        if (!linked) return jsonRes({ error: 'course_material_forbidden' }, 403);
      } else if (mode === 'live_session') {
        sessionCode = typeof body.sessionCode === 'string' ? body.sessionCode : '';
        if (!ID_PATTERN.test(sessionCode)) return jsonRes({ error: 'invalid_live_session' }, 400);
        await authorizeLiveThcsSession(client, sessionCode, testId, uid, nowTime);
      } else if (mode !== 'self_study') {
        return jsonRes({ error: 'invalid_thcs_mode' }, 400);
      }

      const [{ test, versionId }, studentProfileRaw] = await Promise.all([
        loadThcsTestVersion(client, testId, typeof body.versionId === 'string' ? body.versionId : undefined),
        client.readRtdb<JsonRecord>(`users/${uid}`),
      ]);
      if (mode === 'self_study' && test.isPublic !== true) {
        return jsonRes({ error: 'thcs_test_forbidden' }, 403);
      }
      if (mode === 'course_material' && test.isPublic !== true && test.ownerId !== course?.ownerId) {
        return jsonRes({ error: 'thcs_test_forbidden' }, 403);
      }

      const shuffleSeed = mode === 'live_session'
        ? `${sessionCode}_${uid}`
        : typeof body.shuffleSeed === 'string' && ID_PATTERN.test(body.shuffleSeed)
          ? body.shuffleSeed
          : uid;
      const shuffled = shuffleTest(test, shuffleSeed);
      const answers = sanitizeThcsAnswers(body.answers, shuffled.sections);
      const rawGrading = markThcsTest(testId, uid, shuffled.sections, answers);
      const grading = await applyBoundedAiWritingGrades({
        env,
        studentBearer,
        sections: shuffled.sections,
        grading: rawGrading,
      });
      const { markingResult, thcsData } = thcsResultToTestMarkingResult(grading, shuffled.metadata, shuffled.sections);
      const bandScore = calculateBandScore(markingResult.percentage);

      // Unique retake resultId (idempotent by operationId if supplied, fresh UUID per retake otherwise)
      const operationId = typeof body.operationId === 'string' && body.operationId.trim()
        ? body.operationId.trim()
        : crypto.randomUUID();
      const resultHash = await sha256HexUtf8(JSON.stringify([mode, uid, testId, courseId, sessionCode, operationId]));
      const resultId = `thcs_res_${resultHash.slice(0, 32)}`;
      const studentProfile = asRecord(studentProfileRaw);
      const studentName = typeof studentProfile.displayName === 'string' && studentProfile.displayName.trim()
        ? studentProfile.displayName.trim()
        : 'Student';
      const resolvedSessionCode = mode === 'live_session' ? sessionCode : resultId;
      const teacherId = mode === 'course_material' ? String(course?.ownerId ?? '') : '';

      const summary = {
        resultId,
        studentId: uid,
        studentName,
        testId,
        sessionCode: resolvedSessionCode,
        submittedAt: nowTime,
        percentage: markingResult.percentage,
        bandScore,
        testSkill: 'Mixed',
        testTitle: shuffled.metadata.title,
      };
      const contextType = mode === 'live_session' ? 'class_session' : mode;
      const rtdbResult: JsonRecord = {
        ...summary,
        testType: 'THCS-THPT',
        deliveryEngine: `thcs-${mode}`,
        ...(versionId ? { materialVersionId: versionId } : {}),
        totalScore: markingResult.totalScore,
        maxScore: markingResult.maxScore,
        questionResults: markingResult.questionResults,
        correct: markingResult.summary.correct,
        incorrect: markingResult.summary.incorrect,
        partialCredit: markingResult.summary.partialCredit,
        totalQuestions: markingResult.summary.totalQuestions,
        testDuration: shuffled.metadata.duration,
        timeElapsed,
        createdAt: nowTime,
        markingStatus: grading.gradingStatus === 'fully-graded' ? 'auto-marked' : 'pending-review',
        isGuest: false,
        thcsData,
        ...(courseId ? { courseId, moduleId } : {}),
        ...(teacherId ? { teacherId } : {}),
        context: {
          type: contextType,
          ...(courseId ? { courseId, source: { type: 'course', id: courseId, courseId } } : {}),
          ...(mode === 'live_session' ? { sessionCode, source: { type: 'session', id: sessionCode, sessionCode } } : {}),
          ...(mode === 'self_study' ? { source: { type: 'solo', id: testId } } : {}),
        },
        visibility: mode === 'course_material'
          ? {
            contextType: 'course_material',
            sourceType: 'course',
            sourceId: courseId,
            visibilityOwnerTeacherId: teacherId,
            ownershipResolved: Boolean(teacherId),
            ownerResolutionSource: 'course.ownerId',
            courseId,
          }
          : {
            contextType: mode === 'self_study' ? 'solo_practice' : 'class_session',
            ownershipResolved: mode === 'self_study',
          },
      };

      const updates: Record<string, unknown> = {
        [`test_results/${resultId}`]: rtdbResult,
        [`test_results_by_student/${uid}/${resultId}`]: summary,
        [`test_results_by_session/${resolvedSessionCode}/${resultId}`]: summary,
        ...(mode === 'self_study' ? { [`test_results_solo_practice_by_student/${uid}/${resultId}`]: summary } : {}),
        ...(mode === 'course_material' && courseId ? {
          [`test_results_by_course/${courseId}/${uid}/${resultId}`]: { ...summary, moduleId },
          ...(teacherId ? { [`teacher_result_keys/${teacherId}/${resultId}`]: true } : {}),
        } : {}),
        ...(mode === 'live_session' ? {
          [`game_sessions/${sessionCode}/players/${uid}/submitted`]: true,
          [`game_sessions/${sessionCode}/players/${uid}/resultId`]: resultId,
          [`game_sessions/${sessionCode}/players/${uid}/submittedAt`]: nowTime,
        } : {}),
        ...(versionId ? {
          [`thcs_result_audio/${resultId}`]: {
            studentId: uid,
            testId,
            versionId,
            ownerId: test.ownerId ?? teacherId,
            ...(courseId ? { courseId, teacherId } : {}),
          },
        } : {}),
      };
      await client.patchRtdb(updates);

      const questionCorrectMap: Record<string, boolean> = {};
      for (const [qNum, qr] of Object.entries(grading.questionResults)) {
        questionCorrectMap[qNum] = Boolean(qr.isCorrect);
      }
      return jsonRes({
        resultId,
        totalScore: markingResult.totalScore,
        maxScore: markingResult.maxScore,
        percentage: markingResult.percentage,
        scaledScore: grading.scaledScore,
        pendingWritingCount: Number(thcsData.pendingWritingCount ?? 0),
        gradingStatus: grading.gradingStatus,
        questionCorrectMap,
      });
    } catch (error) {
      if (error instanceof HomeworkIntegrityError) return jsonRes({ error: error.code }, error.status);
      return jsonRes({ error: 'thcs_submit_unavailable' }, 503);
    }
  };

  return { read, submit };
}
