import { evaluateEffectiveDeadline } from '../../../../shared/integrity/effectiveDeadlineCore.ts';
import { buildCanonicalHomeworkResultId } from '../../../../shared/integrity/integritySealCore.ts';
import {
  asRecord,
  createFirebaseAdminRestClient,
  encodeFirestoreFields,
  HomeworkIntegrityError,
  safeDocSegment,
  type HomeworkIntegrityRepositoryEnv,
  type JsonRecord,
} from './firestoreRest.ts';
import { authorizeHomeworkAssignmentForStudent } from './repository.ts';
import { buildHomeworkSealWrites, type InlineSealBatch } from './sealHelper.ts';

const MAX_BODY_BYTES = 512 * 1024;
const MAX_ESSAY_CHARS = 50_000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const ATTEMPT_ID_PATTERN = /^hw_att_[A-Za-z0-9_-]{1,128}$/u;

export interface WritingHomeworkHandlers {
  readonly submit: (input: {
    readonly request: Request;
    readonly env: HomeworkIntegrityRepositoryEnv;
    readonly uid: string;
    readonly now: number;
  }) => Promise<{ readonly body: unknown; readonly init: ResponseInit }>;
}

interface SubmittedWritingTaskInput {
  readonly taskNumber: 1 | 2;
  readonly essayText: string;
  readonly timeSpentSeconds: number;
}

const json = (body: unknown, status = 200): { body: unknown; init: ResponseInit } => ({
  body,
  init: { status, headers: { 'Cache-Control': 'no-store' } },
});

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/u).length;
}

function parseSubmittedTasks(raw: unknown): readonly SubmittedWritingTaskInput[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 2) {
    throw new HomeworkIntegrityError('invalid_writing_tasks', 400);
  }
  const seen = new Set<number>();
  return raw.map((entry) => {
    const t = asRecord(entry);
    const taskNumber = t.taskNumber === 1 || t.taskNumber === 2 ? t.taskNumber : null;
    if (!taskNumber || seen.has(taskNumber)) throw new HomeworkIntegrityError('invalid_writing_tasks', 400);
    seen.add(taskNumber);
    const essayText = typeof t.essayText === 'string'
      ? t.essayText
      : typeof t.text === 'string'
        ? t.text
        : null;
    if (essayText === null || essayText.length > MAX_ESSAY_CHARS) {
      throw new HomeworkIntegrityError('invalid_writing_tasks', 400);
    }
    const rawSeconds =
      typeof t.activeTimeSeconds === 'number' && Number.isFinite(t.activeTimeSeconds) && t.activeTimeSeconds >= 0
        ? t.activeTimeSeconds
        : typeof t.timeSpentSeconds === 'number' && Number.isFinite(t.timeSpentSeconds) && t.timeSpentSeconds >= 0
          ? t.timeSpentSeconds
          : 0;
    const timeSpentSeconds = Math.round(rawSeconds);
    return { taskNumber, essayText, timeSpentSeconds };
  });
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
    ...(Array.isArray(b.writingPoints) ? { writingPoints: b.writingPoints as InlineSealBatch['writingPoints'] } : {}),
    ...(typeof b.finalSeq === 'number' && Number.isSafeInteger(b.finalSeq) ? { finalSeq: b.finalSeq } : {}),
    ...(typeof b.batchChainHash === 'string' ? { batchChainHash: b.batchChainHash } : {}),
    ...(b.telemetryIncomplete === true ? { telemetryIncomplete: true } : {}),
  };
}

function isWritingTestAssignableByTeacher(testRecord: JsonRecord, teacherId: string): boolean {
  if (testRecord.ownerId === teacherId || testRecord.createdBy === teacherId) return true;
  return testRecord.isPublic === true || testRecord.visibility === 'public';
}

function hydrateTasksFromTest(
  submitted: readonly SubmittedWritingTaskInput[],
  testRecord: JsonRecord,
): { readonly tasks: readonly JsonRecord[]; readonly totalWordCount: number; readonly totalTimeSeconds: number } {
  const canonicalTasks = Array.isArray(testRecord.tasks) ? testRecord.tasks.map(asRecord) : [];
  let totalWordCount = 0;
  let totalTimeSeconds = 0;
  const tasks = submitted.map((item) => {
    const source = canonicalTasks.find((t) => Number(t.taskNumber) === item.taskNumber) ?? {};
    const wordCount = countWords(item.essayText);
    totalWordCount += wordCount;
    totalTimeSeconds += item.timeSpentSeconds;
    return {
      taskNumber: item.taskNumber,
      taskType: typeof source.taskType === 'string' ? source.taskType : (item.taskNumber === 1 ? 'academic-graph' : 'opinion'),
      promptText: typeof source.promptText === 'string' ? source.promptText : '',
      ...(source.showModelAnswerToStudent === true && typeof source.modelAnswer === 'string' && source.modelAnswer
        ? { modelAnswer: source.modelAnswer }
        : {}),
      ...(typeof source.wordMinimum === 'number' ? { wordMinimum: source.wordMinimum } : {}),
      ...(typeof source.recommendedTimeMinutes === 'number' ? { recommendedTimeMinutes: source.recommendedTimeMinutes } : {}),
      essayText: item.essayText,
      wordCount,
      activeTimeSeconds: item.timeSpentSeconds,
      timeSpentSeconds: item.timeSpentSeconds,
    };
  });
  return { tasks, totalWordCount, totalTimeSeconds };
}

/**
 * Exact Writing schema v2 RTDB projection satisfying cloudflare/homework-result-authority.ts sameCanonicalIdentity.
 * Used for BOTH initial submission AND pending-projection replay.
 */
export function buildWritingHomeworkRtdbUpdates(input: {
  readonly resultId: string;
  readonly studentId: string;
  readonly studentName: string;
  readonly teacherId: string;
  readonly homeworkId: string;
  readonly testId: string;
  readonly testTitle: string;
  readonly testDuration: number;
  readonly submittedAt: number;
  readonly totalWordCount: number;
  readonly totalTimeSeconds: number;
  readonly tasks: readonly JsonRecord[];
}): Record<string, unknown> {
  const resultRecord = {
    resultId: input.resultId,
    studentId: input.studentId,
    studentName: input.studentName,
    testId: input.testId,
    testTitle: input.testTitle,
    testType: 'homework',
    testSkill: 'writing',
    testDuration: input.testDuration,
    timeElapsed: input.totalTimeSeconds,
    isGuest: false,
    submittedAt: input.submittedAt,
    createdAt: input.submittedAt,
    markingStatus: 'pending-review',
    totalScore: 0,
    maxScore: 0,
    percentage: 0,
    visibility: {
      ownershipResolved: false,
    },
    context: {
      type: 'homework',
      assignment: { homeworkId: input.homeworkId },
      source: {
        type: 'homework',
        id: input.homeworkId,
        submissionId: input.resultId,
      },
    },
    writingData: {
      submissionId: input.resultId,
      totalWordCount: input.totalWordCount,
      tasks: input.tasks.map((t) => ({
        taskNumber: t.taskNumber,
        wordCount: t.wordCount,
      })),
    },
  };
  const studentIndex = {
    resultId: input.resultId,
    testId: input.testId,
    testTitle: input.testTitle,
    testSkill: 'writing',
    submittedAt: input.submittedAt,
    markingStatus: 'pending-review',
  };
  return {
    [`test_results/${input.resultId}`]: resultRecord,
    [`test_results_by_student/${input.studentId}/${input.resultId}`]: studentIndex,
    ...(input.teacherId ? { [`teacher_result_keys/${input.teacherId}/${input.resultId}`]: true } : {}),
  };
}

export function createWritingHomeworkHandlers(fetchImpl: typeof fetch = globalThis.fetch): WritingHomeworkHandlers {
  const submit: WritingHomeworkHandlers['submit'] = async ({ request, env, uid, now }) => {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    const rawBytes = await request.arrayBuffer();
    if (rawBytes.byteLength > MAX_BODY_BYTES) return json({ error: 'body_too_large' }, 413);

    let body: JsonRecord;
    try {
      body = asRecord(JSON.parse(new TextDecoder().decode(rawBytes)));
    } catch {
      return json({ error: 'invalid_json' }, 400);
    }

    try {
      const attemptId = typeof body.attemptId === 'string' ? body.attemptId : '';
      const homeworkId = typeof body.homeworkId === 'string' ? body.homeworkId : '';
      const testId = typeof body.testId === 'string' ? body.testId : '';
      if (!ATTEMPT_ID_PATTERN.test(attemptId) || !ID_PATTERN.test(homeworkId) || !ID_PATTERN.test(testId)) {
        return json({ error: 'invalid_writing_request' }, 400);
      }

      const submittedTasks = parseSubmittedTasks(body.tasks);
      const client = createFirebaseAdminRestClient(env, fetchImpl);
      await client.assertNotRestoring();

      const assignment = await authorizeHomeworkAssignmentForStudent(client, homeworkId, uid);
      const teacherId = typeof assignment.data.createdBy === 'string' ? assignment.data.createdBy : '';
      if (assignment.data.materialId !== testId) {
        return json({ error: 'homework_test_mismatch' }, 409);
      }

      const resultId = await buildCanonicalHomeworkResultId('writing', attemptId);
      const markerPath = `homework_assignment_student_stats/${safeDocSegment(homeworkId)}_${safeDocSegment(uid)}`;
      const [[submissionDoc, reportDoc, timelineDoc, markerDoc, existingWritingDoc], testRecordRaw, studentProfileRaw] = await Promise.all([
        client.readManyDocs([
          `homework_submissions/${attemptId}`,
          `homework_integrity_reports/${attemptId}`,
          `homework_integrity_timelines/${attemptId}`,
          markerPath,
          `writing_submissions/${resultId}`,
        ]),
        client.readRtdb<JsonRecord>(`tests/${testId}`),
        client.readRtdb<JsonRecord>(`users/${uid}`),
      ]);

      if (!submissionDoc || submissionDoc.data.studentId !== uid || submissionDoc.data.homeworkId !== homeworkId) {
        return json({ error: 'homework_forbidden' }, 403);
      }
      const alreadySubmitted = ['submitted', 'graded'].includes(String(submissionDoc.data.status));
      if (alreadySubmitted && submissionDoc.data.resultId && submissionDoc.data.resultId !== resultId) {
        return json({ error: 'homework_already_submitted' }, 409);
      }
      if (alreadySubmitted && submissionDoc.data.projectionState === 'complete') {
        return json({
          resultId,
          attemptId,
          submissionId: resultId,
          replayed: true,
        });
      }

      const testRecord = asRecord(testRecordRaw);
      if (!testRecordRaw || Object.keys(testRecord).length === 0) {
        return json({ error: 'writing_test_not_found' }, 404);
      }
      if (!isWritingTestAssignableByTeacher(testRecord, teacherId)) {
        return json({ error: 'writing_test_forbidden' }, 403);
      }

      const nowTime = Number.isFinite(now) ? Math.trunc(now) : Date.now();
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
        return json({ error: 'homework_closed' }, 409);
      }

      const studentProfile = asRecord(studentProfileRaw);
      const studentName = typeof studentProfile.displayName === 'string' && studentProfile.displayName.trim()
        ? studentProfile.displayName.trim()
        : typeof studentProfile.name === 'string' && studentProfile.name.trim()
          ? studentProfile.name.trim()
          : 'Student';
      const testMeta = asRecord(testRecord.metadata);
      const testTitle = typeof testMeta.title === 'string' && testMeta.title
        ? testMeta.title
        : typeof assignment.data.materialTitle === 'string'
          ? assignment.data.materialTitle
          : 'Writing Homework';
      const testDuration = typeof testMeta.duration === 'number' ? testMeta.duration : 60;
      const testFormat = typeof testMeta.format === 'string' ? testMeta.format : 'task2-only';

      const hydrated = existingWritingDoc
        ? {
          tasks: Array.isArray(existingWritingDoc.data.tasks) ? existingWritingDoc.data.tasks.map(asRecord) : [],
          totalWordCount: Number(existingWritingDoc.data.totalWordCount ?? 0),
          totalTimeSeconds: Number(existingWritingDoc.data.totalElapsedTimeSeconds ?? existingWritingDoc.data.timeSpentSeconds ?? 0),
        }
        : hydrateTasksFromTest(submittedTasks, testRecord);

      const requestedElapsed =
        typeof body.totalElapsedTimeSeconds === 'number'
        && Number.isFinite(body.totalElapsedTimeSeconds)
        && body.totalElapsedTimeSeconds >= 0
          ? Math.round(body.totalElapsedTimeSeconds)
          : null;
      const effectiveElapsedSeconds = requestedElapsed !== null && requestedElapsed > 0
        ? requestedElapsed
        : hydrated.totalTimeSeconds;
      const studentNote = typeof body.studentNote === 'string' && body.studentNote.trim().length > 0
        ? body.studentNote.trim().slice(0, 4000)
        : undefined;

      // Step 2: Authoritative Firestore Terminal Commit BEFORE RTDB projection!
      // NEVER write integritySummary, accommodated, or pasteAttemptCount onto student-readable docs.
      if (!alreadySubmitted) {
        const writingSubmissionDoc: JsonRecord = {
          id: resultId,
          studentId: uid,
          studentName,
          submittedAt,
          markingStatus: 'pending-review',
          archivedByReset: false,
          totalWordCount: hydrated.totalWordCount,
          timeSpentSeconds: effectiveElapsedSeconds,
          totalElapsedTimeSeconds: effectiveElapsedSeconds,
          testMeta: {
            testId,
            title: testTitle,
            format: testFormat,
            duration: testDuration,
          },
          context: {
            type: 'homework',
            homeworkId,
            homeworkSubmissionId: attemptId,
            assigningTeacherId: teacherId,
            ...(studentNote ? { studentNote } : {}),
          },
          tasks: hydrated.tasks,
        };
        const submissionUpdate: JsonRecord = {
          id: attemptId,
          status: 'submitted',
          projectionState: 'pending',
          resultId,
          submittedAt,
          timeSpent: effectiveElapsedSeconds,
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
              name: client.docName(`writing_submissions/${resultId}`),
              fields: encodeFirestoreFields(writingSubmissionDoc),
            },
            currentDocument: { exists: false },
          },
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

      // Step 3: Idempotent Keyed RTDB Projections (exact Writing schema v2 sameCanonicalIdentity)
      const rtdbUpdates = buildWritingHomeworkRtdbUpdates({
        resultId,
        studentId: uid,
        studentName,
        teacherId,
        homeworkId,
        testId,
        testTitle,
        testDuration,
        submittedAt,
        totalWordCount: hydrated.totalWordCount,
        totalTimeSeconds: hydrated.totalTimeSeconds,
        tasks: hydrated.tasks,
      });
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

      return json({
        resultId,
        attemptId,
        submissionId: resultId,
        submittedAt,
        totalWordCount: hydrated.totalWordCount,
        replayed: alreadySubmitted,
      });
    } catch (error) {
      if (error instanceof HomeworkIntegrityError) return json({ error: error.code }, error.status);
      return json({ error: 'writing_submit_unavailable' }, 503);
    }
  };

  return { submit };
}
