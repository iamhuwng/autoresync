import {
  buildReadingV2TrustedSubmissionPlan,
  getMaterialIdFromRequest,
  parseReadingV2TrustedSubmissionRequest,
  sanitizeRtdbValue,
  type ReadingV2SubmitLoadedRecords,
} from '../../../../functions/src/readingV2SubmitCore.ts';
import { evaluateEffectiveDeadline } from '../../../../shared/integrity/effectiveDeadlineCore.ts';
import { buildCanonicalHomeworkResultId } from '../../../../shared/integrity/integritySealCore.ts';
import {
  isReadingPassageSetSubmit,
  loadReadingPassageSetRecords,
  loadStandardReadingV2Records,
  type ReadingV2LoaderSource,
} from '../../../../shared/reading-v2/index.ts';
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
const ATTEMPT_ID_PATTERN = /^hw_att_[A-Za-z0-9_-]{1,128}$/u;

export interface ReadingV2HomeworkHandlers {
  readonly submit: (input: {
    readonly request: Request;
    readonly env: HomeworkIntegrityRepositoryEnv;
    readonly uid: string;
    readonly now: number;
  }) => Promise<{ readonly body: unknown; readonly init: ResponseInit }>;
}

const json = (body: unknown, status = 200): { body: unknown; init: ResponseInit } => ({
  body,
  init: { status, headers: { 'Cache-Control': 'no-store' } },
});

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

export function createReadingV2HomeworkHandlers(fetchImpl: typeof fetch = globalThis.fetch): ReadingV2HomeworkHandlers {
  const submit: ReadingV2HomeworkHandlers['submit'] = async ({ request, env, uid, now }) => {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    const rawBytes = await request.arrayBuffer();
    if (rawBytes.byteLength > MAX_BODY_BYTES) return json({ error: 'body_too_large' }, 413);

    let rawBody: JsonRecord;
    try {
      rawBody = asRecord(JSON.parse(new TextDecoder().decode(rawBytes)));
    } catch {
      return json({ error: 'invalid_json' }, 400);
    }

    try {
      const submissionReq = parseReadingV2TrustedSubmissionRequest(rawBody);
      if (submissionReq.context?.surface !== 'homework') {
        return json({ error: 'homework_surface_required' }, 400);
      }
      const homeworkId = submissionReq.context.homeworkId ?? (typeof rawBody.homeworkId === 'string' ? rawBody.homeworkId : '');
      const attemptId = submissionReq.context.attemptId ?? (typeof rawBody.attemptId === 'string' ? rawBody.attemptId : '');
      if (!homeworkId || !ATTEMPT_ID_PATTERN.test(attemptId)) {
        return json({ error: 'invalid_homework_attempt' }, 400);
      }

      const client = createFirebaseAdminRestClient(env, fetchImpl);
      await client.assertNotRestoring();

      const assignment = await authorizeHomeworkAssignmentForStudent(client, homeworkId, uid);
      const resultId = await buildCanonicalHomeworkResultId('reading', attemptId);
      const markerPath = `homework_assignment_student_stats/${safeDocSegment(homeworkId)}_${safeDocSegment(uid)}`;
      const [submissionDoc, reportDoc, timelineDoc, markerDoc] = await client.readManyDocs([
        `homework_submissions/${attemptId}`,
        `homework_integrity_reports/${attemptId}`,
        `homework_integrity_timelines/${attemptId}`,
        markerPath,
      ]);

      if (!submissionDoc || submissionDoc.data.studentId !== uid || submissionDoc.data.homeworkId !== homeworkId) {
        return json({ error: 'homework_forbidden' }, 403);
      }

      const alreadySubmitted = ['submitted', 'graded'].includes(String(submissionDoc.data.status));
      if (alreadySubmitted && submissionDoc.data.resultId && submissionDoc.data.resultId !== resultId) {
        return json({ error: 'homework_already_submitted' }, 409);
      }
      if (alreadySubmitted && submissionDoc.data.projectionState === 'complete') {
        const existingResult = asRecord(await client.readRtdb(`test_results/${resultId}`).catch(() => null));
        return json({
          resultId,
          attemptId,
          replayed: true,
          score: Number(submissionDoc.data.score ?? existingResult.totalScore ?? 0),
          maxScore: Number(submissionDoc.data.maxScore ?? existingResult.maxScore ?? 0),
          percentage: Number(submissionDoc.data.percentage ?? existingResult.percentage ?? 0),
          bandScore: Number(submissionDoc.data.bandScore ?? existingResult.bandScore ?? 0),
          readingV2: existingResult.readingV2,
        });
      }

      const nowTime = Number.isFinite(now) ? Math.trunc(now) : Date.now();
      const submittedAtMs = alreadySubmitted && typeof submissionDoc.data.submittedAt === 'number'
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
      }, submittedAtMs);
      if (!alreadySubmitted && !deadline.canSubmit) {
        return json({ error: 'homework_closed' }, 409);
      }

      const materialId = getMaterialIdFromRequest(submissionReq);
      const loaderSource: ReadingV2LoaderSource = {
        loadRtdb: <T>(path: string) => client.readRtdb<T>(path),
        loadFirestoreDoc: async <T>(path: string) => {
          if (path === `homework_assignments/${homeworkId}`) return assignment.data as T;
          const doc = await client.readDoc(path);
          return (doc?.data ?? null) as T | null;
        },
      };
      const submittedAtIso = new Date(submittedAtMs).toISOString();
      const [records, studentProfile] = await Promise.all([
        isReadingPassageSetSubmit(submissionReq, materialId)
          ? loadReadingPassageSetRecords({
            source: loaderSource,
            request: submissionReq,
            materialId,
            snapshotVersionId: submissionReq.sourceSnapshotVersionId,
            generatedAt: submittedAtIso,
          })
          : loadStandardReadingV2Records({
            source: loaderSource,
            materialId,
            snapshotVersionId: submissionReq.sourceSnapshotVersionId,
            generatedAt: submittedAtIso,
          }),
        client.readRtdb<JsonRecord>(`users/${uid}`),
      ]);

      if (!records.snapshot || Object.keys(records.snapshot).length === 0) {
        return json({ error: 'snapshot_not_found' }, 404);
      }
      if (!records.reviewProjection || Object.keys(records.reviewProjection).length === 0) {
        return json({ error: 'review_projection_not_found' }, 404);
      }

      const loadedRecords: ReadingV2SubmitLoadedRecords = {
        ...records,
        session: null,
        studentProfile,
        homework: records.homework ?? { ...assignment.data, id: assignment.data.id ?? homeworkId },
      };
      const plan = buildReadingV2TrustedSubmissionPlan({
        request: submissionReq,
        auth: { uid, name: typeof studentProfile?.displayName === 'string' ? studentProfile.displayName : undefined },
        records: loadedRecords,
        identity: {
          resultId,
          attemptId,
          submittedAtIso,
          submittedAtMs,
        },
      });

      const saved = asRecord(plan.savedResult);
      const timeSpent = typeof rawBody.timeElapsed === 'number' && Number.isFinite(rawBody.timeElapsed) && rawBody.timeElapsed >= 0
        ? Math.round(rawBody.timeElapsed)
        : 0;
      if (timeSpent > 0 && plan.savedResult && typeof plan.savedResult === 'object') {
        (plan.savedResult as JsonRecord).timeElapsed = timeSpent;
      }
      const teacherId = typeof assignment.data.createdBy === 'string' ? assignment.data.createdBy : '';

      // Step 2: Authoritative Firestore Terminal Commit BEFORE RTDB projection!
      if (!alreadySubmitted) {
        const submissionUpdate: JsonRecord = {
          id: attemptId,
          status: 'submitted',
          projectionState: 'pending',
          resultId,
          score: Number(saved.totalScore ?? 0),
          maxScore: Number(saved.maxScore ?? 0),
          percentage: Number(saved.percentage ?? 0),
          bandScore: Number(saved.bandScore ?? 0),
          submittedAt: submittedAtMs,
          timeSpent,
          isLate: deadline.isLate,
        };
        const seal = buildHomeworkSealWrites({
          docName: client.docName,
          attemptId,
          homeworkId,
          studentId: uid,
          teacherId,
          resultId,
          submittedAt: submittedAtMs,
          isLate: deadline.isLate,
          report: reportDoc,
          timeline: timelineDoc,
          marker: markerDoc,
          inlineBatch: parseInlineBatch(rawBody.inlineBatch),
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

      // Step 3: Idempotent Keyed RTDB Projections (NEVER writes result_notification_authority)
      const rtdbUpdates: Record<string, unknown> = {
        [plan.canonicalResultPath]: sanitizeRtdbValue({
          ...saved,
          timeElapsed: timeSpent,
        }),
        ...sanitizeRtdbValue(plan.secondaryUpdates),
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

      return json({
        ...plan.response,
        resultId,
        attemptId,
        replayed: alreadySubmitted,
      });
    } catch (error) {
      if (error instanceof HomeworkIntegrityError) return json({ error: error.code }, error.status);
      const message = error instanceof Error ? error.message : 'reading_v2_submit_failed';
      const status = message.includes('not found') || message.includes('could not load')
        ? 404
        : message.includes('does not match')
          ? 409
          : message.includes('requires') || message.includes('missing') || message.includes('must be') || message.includes('unsupported')
            ? 400
            : 500;
      return json({ error: message }, status);
    }
  };

  return { submit };
}
