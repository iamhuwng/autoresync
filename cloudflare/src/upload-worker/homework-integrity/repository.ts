import type { WritingTimelinePoint } from '../../../../shared/integrity/assessmentIntegrity.types.ts';
import { isV2AttemptId } from '../../../../shared/integrity/homeworkWireContracts.ts';
import { evaluateEffectiveDeadline } from '../../../../shared/integrity/effectiveDeadlineCore.ts';
import {
  acceptIntegrityBatch,
  computeGuardFlags,
  normalizeIntegrityCounters,
  type HomeworkAttemptStartRequest,
  type HomeworkGuardFlags,
  type HomeworkIntegrityMode,
  type IntegrityBatchEvent,
  type StudentIntegrityPurgeRequest,
} from './contracts.ts';
import {
  asRecord,
  createFirebaseAdminRestClient,
  encodeFirestoreFields,
  encodeFirestoreValue,
  firestoreTimestamp,
  HomeworkIntegrityError,
  readTimestampMs,
  safeDocSegment,
  type FirebaseAdminRestClient,
  type FirestoreDocument,
  type HomeworkIntegrityRepositoryEnv,
  type JsonRecord,
} from './firestoreRest.ts';
import { issueIntegrityAttemptToken } from './index.ts';

export { HomeworkIntegrityError, type HomeworkIntegrityRepositoryEnv };

const DAY_MS = 24 * 60 * 60 * 1000;
const TIMELINE_RETENTION_MS = 90 * DAY_MS;
const TOKEN_TTL_MS = 15 * 60 * 1000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const ATTEMPT_ID_PATTERN = /^hw_att_[A-Za-z0-9_-]{1,128}$/u;
const PURGE_COLLECTIONS = [
  'homework_integrity_reports',
  'homework_integrity_timelines',
  'teacher_student_accommodations',
  'homework_integrity_overrides',
  'homework_assignment_student_stats',
  'homework_start_idempotency',
  'homework_notification_proofs',
  'homework_reset_notification_intents',
  'homework_submissions',
  'writing_submissions',
] as const;

const toNowMs = (value: number): number => (Number.isFinite(value) ? Math.trunc(value) : Date.now());

export interface HomeworkAttemptStartOutput {
  readonly attemptId: string;
  readonly mode: HomeworkIntegrityMode;
  readonly expireAt: number;
  readonly guardFlags: HomeworkGuardFlags;
  readonly shuffleSeed?: string;
  readonly attemptToken?: string;
  readonly legacyAttempt?: boolean;
  readonly resumed?: boolean;
}

export interface HomeworkAttemptBatchOutput {
  readonly acceptedBatchIds: readonly string[];
  readonly telemetryIncomplete: boolean;
  readonly attemptToken?: string;
}

export interface HomeworkAttemptResetOutput {
  readonly eventId: string;
  readonly notificationEligible: boolean;
  readonly submissionsDeleted: number;
  readonly resultsDeleted: number;
  readonly resultCleanupComplete: boolean;
}

export interface HomeworkIntegrityRepository {
  start(input: { readonly request: HomeworkAttemptStartRequest; readonly uid: string; readonly now: number }): Promise<HomeworkAttemptStartOutput>;
  batch(input: {
    readonly attemptId: string;
    readonly batchId: string;
    readonly clientId: string;
    readonly seq: number;
    readonly events: readonly IntegrityBatchEvent[];
    readonly writingPoints?: readonly WritingTimelinePoint[];
    readonly chainHash: string;
    readonly uid: string;
    readonly now: number;
  }): Promise<HomeworkAttemptBatchOutput>;
  reset(input: { readonly homeworkId: string; readonly studentId: string; readonly uid: string; readonly now: number }): Promise<HomeworkAttemptResetOutput>;
  purge(input: StudentIntegrityPurgeRequest & { readonly uid: string; readonly now: number }): Promise<{ readonly cursor?: string; readonly hasMore: boolean; readonly deleted: number }>;
}

export async function authorizeHomeworkAssignmentForStudent(
  client: FirebaseAdminRestClient,
  homeworkId: string,
  uid: string,
): Promise<FirestoreDocument> {
  const assignment = await client.readDoc(`homework_assignments/${homeworkId}`);
  if (!assignment) throw new HomeworkIntegrityError('homework_not_found', 404);
  const data = assignment.data;
  if (
    data.archived === true
    || data.retired === true
    || data.status === 'retired'
    || data.status === 'closed'
    || data.materialType === 'quiz'
    || asRecord(data.contentRef).contentKind === 'quiz'
  ) {
    throw new HomeworkIntegrityError('homework_retired', 409);
  }
  const target = asRecord(data.target);
  if (target.type === 'students') {
    if (!Array.isArray(target.studentIds) || !target.studentIds.includes(uid)) {
      throw new HomeworkIntegrityError('homework_forbidden', 403);
    }
  } else if (target.type === 'group') {
    const groupId = typeof target.groupId === 'string' ? target.groupId : '';
    const fsGroup = groupId ? await client.readDoc(`student_groups/${groupId}`).catch(() => null) : null;
    const group = fsGroup ? fsGroup.data : {};
    const groupStudents = Array.isArray(group.studentIds)
      ? group.studentIds
      : Object.keys(asRecord(group.students));
    const ownerMismatch = typeof data.createdBy === 'string'
      && group.teacherId !== undefined
      && group.teacherId !== data.createdBy;
    if (!groupId || !fsGroup || !groupStudents.includes(uid) || ownerMismatch) {
      throw new HomeworkIntegrityError('homework_forbidden', 403);
    }
  } else if (target.type === 'class') {
    const classId = typeof target.classId === 'string' ? target.classId : '';
    const classData = classId ? asRecord(await client.readRtdb(`classes/${classId}`)) : {};
    if (!classId || classData.status === 'deleted') throw new HomeworkIntegrityError('homework_forbidden', 403);
    const students = asRecord(classData.students);
    const rawMember = students[uid];
    const member = asRecord(rawMember);
    const active = rawMember !== undefined && (member.status === undefined || member.status === 'active');
    if (!active) throw new HomeworkIntegrityError('homework_forbidden', 403);
  } else if (data.studentId !== uid) {
    throw new HomeworkIntegrityError('homework_forbidden', 403);
  }
  return assignment;
}

function isAssignmentTimed(assignment: JsonRecord): boolean {
  const config = asRecord(assignment.config);
  if (typeof config.timerMinutes === 'number' && config.timerMinutes > 0) return true;
  if (typeof config.duration === 'number' && config.duration > 0) return true;
  if (typeof config.timeLimit === 'number' && config.timeLimit > 0) return true;
  const thcs = asRecord(assignment.thcsConfig);
  if (thcs.timerModeOverride === 'strict') return true;
  return false;
}

function resolveIntegrityMode(assignment: JsonRecord): HomeworkIntegrityMode {
  if (assignment.integrityMode === 'monitored') return 'monitored';
  if (assignment.integrityMode === 'open') return 'open';
  return asRecord(assignment.integrity).mode === 'monitored' ? 'monitored' : 'open';
}

function resolveListeningVersionId(assignment: JsonRecord): string | undefined {
  const ref = asRecord(assignment.contentRef);
  if (ref.contentKind === 'ielts_listening' && typeof ref.version === 'string' && ref.version.trim().length > 0) {
    return ref.version.trim();
  }
  return undefined;
}

async function maybeMintToken(
  env: HomeworkIntegrityRepositoryEnv,
  uid: string,
  attemptId: string,
  now: number,
): Promise<{ readonly attemptToken?: string }> {
  if (!env.LISTENING_DELIVERY_SECRET) return {};
  return {
    attemptToken: await issueIntegrityAttemptToken(env.LISTENING_DELIVERY_SECRET, {
      uid,
      attemptId,
      exp: toNowMs(now) + TOKEN_TTL_MS,
    }),
  };
}

function resolveGuardFlagsFromPolicy(
  mode: HomeworkIntegrityMode,
  reportData: JsonRecord | null | undefined,
): HomeworkGuardFlags {
  const policy = asRecord(reportData?.policy);
  const effectiveMode: HomeworkIntegrityMode = policy.mode === 'monitored'
    ? 'monitored'
    : policy.mode === 'open'
      ? 'open'
      : mode;
  return computeGuardFlags(effectiveMode, policy.accommodated === true);
}

async function queryAttemptsForStudent(
  client: FirebaseAdminRestClient,
  homeworkId: string,
  studentId: string,
): Promise<readonly FirestoreDocument[]> {
  return client.queryDocs({
    from: [{ collectionId: 'homework_submissions' }],
    where: {
      compositeFilter: {
        op: 'AND',
        filters: [
          { fieldFilter: { field: { fieldPath: 'homeworkId' }, op: 'EQUAL', value: encodeFirestoreValue(homeworkId) } },
          { fieldFilter: { field: { fieldPath: 'studentId' }, op: 'EQUAL', value: encodeFirestoreValue(studentId) } },
        ],
      },
    },
    limit: 100,
  });
}

function extractRtdbDeletePaths(
  studentId: string,
  teacherId: string,
  attemptId: string,
  resultId: string | null,
  resultDoc: JsonRecord | null,
): Record<string, null> {
  const deletes: Record<string, null> = {
    [`reading_v2/attempts/${attemptId}`]: null,
  };
  if (!resultId) return deletes;
  deletes[`test_results/${resultId}`] = null;
  deletes[`result_notification_authority/${resultId}`] = null;
  deletes[`thcs_result_audio/${resultId}`] = null;
  deletes[`test_results_by_student/${studentId}/${resultId}`] = null;
  deletes[`test_results_solo_practice_by_student/${studentId}/${resultId}`] = null;
  deletes[`reading_v2/results/${resultId}`] = null;
  deletes[`reading_v2/review_indexes/${resultId}`] = null;
  if (teacherId) deletes[`teacher_result_keys/${teacherId}/${resultId}`] = null;

  const ctx = asRecord(resultDoc?.context);
  const sessionCode = typeof resultDoc?.sessionCode === 'string' && resultDoc.sessionCode
    ? resultDoc.sessionCode
    : typeof ctx.sessionCode === 'string' && ctx.sessionCode
      ? ctx.sessionCode
      : null;
  const classId = typeof resultDoc?.classId === 'string' && resultDoc.classId
    ? resultDoc.classId
    : typeof ctx.classId === 'string' && ctx.classId
      ? ctx.classId
      : typeof asRecord(ctx.assignment).classId === 'string' && asRecord(ctx.assignment).classId
        ? asRecord(ctx.assignment).classId
        : null;
  const courseId = typeof resultDoc?.courseId === 'string' && resultDoc.courseId
    ? resultDoc.courseId
    : typeof ctx.courseId === 'string' && ctx.courseId
      ? ctx.courseId
      : null;
  if (sessionCode) deletes[`test_results_by_session/${sessionCode}/${resultId}`] = null;
  if (classId) deletes[`test_results_by_class/${classId}/${resultId}`] = null;
  if (courseId) deletes[`test_results_by_course/${courseId}/${resultId}`] = null;
  return deletes;
}

async function resolveAccommodations(
  client: FirebaseAdminRestClient,
  teacherId: string,
  homeworkId: string,
  uid: string,
): Promise<{ accommodated: boolean; accommodationScope?: 'homework' | 'all-monitored-homework' }> {
  const paths = teacherId
    ? [
      `teacher_student_accommodations/${safeDocSegment(teacherId)}_${safeDocSegment(uid)}`,
      `homework_integrity_overrides/${safeDocSegment(homeworkId)}_${safeDocSegment(uid)}`,
    ]
    : [`homework_integrity_overrides/${safeDocSegment(homeworkId)}_${safeDocSegment(uid)}`];
  const docs = await client.readManyDocs(paths);
  const profilePolicy = teacherId ? asRecord(docs[0]?.data) : {};
  const hwPolicy = asRecord(docs[teacherId ? 1 : 0]?.data);
  const hwActive = hwPolicy.accommodated === true || hwPolicy.enabled === true || hwPolicy.active === true;
  const hwExplicitFalse = hwPolicy.accommodated === false || hwPolicy.enabled === false;
  const profileActive = !hwExplicitFalse && (profilePolicy.accommodated === true || profilePolicy.enabled === true || profilePolicy.active === true);
  if (hwActive) return { accommodated: true, accommodationScope: 'homework' };
  if (profileActive) return { accommodated: true, accommodationScope: 'all-monitored-homework' };
  return { accommodated: false };
}

export function createHomeworkIntegrityRepository(
  env: HomeworkIntegrityRepositoryEnv,
  fetchImpl: typeof fetch = globalThis.fetch,
): HomeworkIntegrityRepository {
  const client = createFirebaseAdminRestClient(env, fetchImpl);

  const start: HomeworkIntegrityRepository['start'] = async ({ request: input, uid, now }) => {
    if (!ID_PATTERN.test(input.homeworkId) || !uid) throw new HomeworkIntegrityError('invalid_request', 400);
    await client.assertNotRestoring();
    const nowTime = toNowMs(now);
    const idempotencyKey = `${safeDocSegment(input.homeworkId)}_${safeDocSegment(uid)}_${safeDocSegment(input.operationId)}`;
    const assignment = await authorizeHomeworkAssignmentForStudent(client, input.homeworkId, uid);
    const schedule = asRecord(assignment.data.scheduling);
    const config = asRecord(assignment.data.config);
    const override = asRecord(asRecord(assignment.data.studentOverrides)[uid]);
    const deadline = evaluateEffectiveDeadline({
      availableFrom: schedule.availableFrom,
      dueAt: schedule.dueDate,
      overrideDueAt: override.dueDate,
      exempted: override.exempted,
      lateSubmissionAllowed: config.lateSubmissionAllowed,
    }, nowTime);
    if (deadline.exempted) throw new HomeworkIntegrityError('homework_closed', 409);
    if (!deadline.available) throw new HomeworkIntegrityError('homework_not_available', 409);
    if (!deadline.canSubmit) throw new HomeworkIntegrityError('homework_closed', 409);

    const mode = resolveIntegrityMode(assignment.data);
    const teacherId = typeof assignment.data.createdBy === 'string' && assignment.data.createdBy
      ? assignment.data.createdBy
      : typeof assignment.data.teacherId === 'string'
        ? assignment.data.teacherId
        : '';
    const accommodation = await resolveAccommodations(client, teacherId, input.homeworkId, uid);

    for (let retry = 0; retry < 3; retry += 1) {
      const markerPath = `homework_assignment_student_stats/${safeDocSegment(input.homeworkId)}_${safeDocSegment(uid)}`;
      const [[existingIdem, marker], attempts] = await Promise.all([
        client.readManyDocs([`homework_start_idempotency/${idempotencyKey}`, markerPath]),
        queryAttemptsForStudent(client, input.homeworkId, uid),
      ]);

      if (
        existingIdem?.data.studentId === uid
        && existingIdem.data.homeworkId === input.homeworkId
        && typeof existingIdem.data.attemptId === 'string'
      ) {
        const savedMode: HomeworkIntegrityMode = existingIdem.data.mode === 'monitored' ? 'monitored' : 'open';
        const savedFlags = asRecord(existingIdem.data.guardFlags);
        const guardFlags: HomeworkGuardFlags = typeof savedFlags.pastePrevention === 'boolean'
          ? {
            pastePrevention: savedFlags.pastePrevention === true,
            copyOutDetection: savedFlags.copyOutDetection === true,
            bulkInputDetection: savedFlags.bulkInputDetection === true,
          }
          : computeGuardFlags(savedMode, accommodation.accommodated);
        return {
          attemptId: existingIdem.data.attemptId,
          mode: savedMode,
          expireAt: readTimestampMs(existingIdem.data.timelineExpiresAt) || readTimestampMs(existingIdem.data.expireAt),
          guardFlags,
          ...(typeof existingIdem.data.shuffleSeed === 'string' ? { shuffleSeed: existingIdem.data.shuffleSeed } : {}),
          ...(await maybeMintToken(env, uid, existingIdem.data.attemptId, nowTime)),
        };
      }

      const inProgress = attempts.find((doc) => doc.data.status === 'in_progress' && typeof doc.data.id === 'string');
      if (inProgress) {
        const attemptId = String(inProgress.data.id);
        const startedAt = readTimestampMs(inProgress.data.startedAt);
        if (!isV2AttemptId(attemptId)) {
          // Pre-cutover legacy attempt: let client finish safely on legacy submit without 400 batch errors.
          return {
            attemptId,
            mode: 'open',
            expireAt: Number.isFinite(startedAt) ? startedAt + TIMELINE_RETENTION_MS : nowTime + TIMELINE_RETENTION_MS,
            guardFlags: computeGuardFlags('open', false),
            legacyAttempt: true,
            resumed: true,
          };
        }
        const report = await client.readDoc(`homework_integrity_reports/${attemptId}`);
        const reportPolicyMode = asRecord(report?.data.policy).mode;
        const resumeMode: HomeworkIntegrityMode = reportPolicyMode === 'monitored' ? 'monitored' : 'open';
        const guardFlags = resolveGuardFlagsFromPolicy(resumeMode, report?.data);
        const expireAt = readTimestampMs(report?.data.timelineExpiresAt)
          || (Number.isFinite(startedAt) ? startedAt + TIMELINE_RETENTION_MS : nowTime + TIMELINE_RETENTION_MS);
        return {
          attemptId,
          mode: resumeMode,
          expireAt,
          guardFlags,
          resumed: true,
          ...(typeof inProgress.data.shuffleSeed === 'string' ? { shuffleSeed: inProgress.data.shuffleSeed } : {}),
          ...(await maybeMintToken(env, uid, attemptId, nowTime)),
        };
      }

      const completed = attempts.filter((doc) => doc.data.status === 'submitted' || doc.data.status === 'graded');
      const maxAttempts = config.maxAttempts ?? assignment.data.maxAttempts;
      if (maxAttempts !== null && maxAttempts !== undefined && Number.isSafeInteger(maxAttempts) && completed.length >= Number(maxAttempts)) {
        throw new HomeworkIntegrityError('max_attempts_reached', 409);
      }

      const attemptId = `hw_att_${crypto.randomUUID()}`;
      const timelineExpiresAt = nowTime + TIMELINE_RETENTION_MS;
      const idempotencyExpiresAt = nowTime + DAY_MS;
      const timed = isAssignmentTimed(assignment.data);
      const guardFlags = computeGuardFlags(mode, accommodation.accommodated);
      let listeningVersionId = resolveListeningVersionId(assignment.data);
      if (
        !listeningVersionId
        && (assignment.data.materialSkill === 'listening' || asRecord(assignment.data.contentRef).contentKind === 'ielts_listening')
        && typeof assignment.data.materialId === 'string'
        && ID_PATTERN.test(assignment.data.materialId)
      ) {
        const materialId = assignment.data.materialId;
        const [lisv2Meta, rawTest] = await Promise.all([
          client.readRtdb<JsonRecord>(`listening_v2/material_metadata/${materialId}`).catch(() => null),
          client.readRtdb<JsonRecord>(`tests/${materialId}`).catch(() => null),
        ]);
        const v2Latest = typeof asRecord(lisv2Meta).latestVersionId === 'string' ? String(asRecord(lisv2Meta).latestVersionId) : '';
        const testVer = typeof asRecord(rawTest).listeningV2VersionId === 'string'
          ? String(asRecord(rawTest).listeningV2VersionId)
          : typeof asRecord(rawTest).publishedVersionId === 'string'
            ? String(asRecord(rawTest).publishedVersionId)
            : '';
        if (v2Latest || testVer) listeningVersionId = v2Latest || testVer;
      }
      const skill = typeof assignment.data.materialSkill === 'string'
        ? assignment.data.materialSkill
        : typeof assignment.data.skill === 'string'
          ? assignment.data.skill
          : 'unknown';

      const submissionFields: JsonRecord = {
        id: attemptId,
        attemptId,
        attemptNumber: completed.length + 1,
        homeworkId: input.homeworkId,
        studentId: uid,
        teacherId,
        status: 'in_progress',
        projectionState: 'none',
        resultId: null,
        shuffleSeed: attemptId,
        startedAt: nowTime,
        ...(listeningVersionId ? { listeningVersionId } : {}),
      };

      const writes: JsonRecord[] = [
        {
          update: {
            name: client.docName(`homework_start_idempotency/${idempotencyKey}`),
            fields: encodeFirestoreFields({
              homeworkId: input.homeworkId,
              studentId: uid,
              operationId: input.operationId,
              attemptId,
              mode,
              guardFlags,
              shuffleSeed: attemptId,
              timelineExpiresAt,
              expireAt: firestoreTimestamp(idempotencyExpiresAt),
              createdAt: nowTime,
            }),
          },
          currentDocument: { exists: false },
        },
        {
          update: {
            name: client.docName(`homework_submissions/${attemptId}`),
            fields: encodeFirestoreFields(submissionFields),
          },
          currentDocument: { exists: false },
        },
        {
          update: {
            name: client.docName(`homework_integrity_reports/${attemptId}`),
            fields: encodeFirestoreFields({
              attemptId,
              submissionId: attemptId,
              homeworkId: input.homeworkId,
              studentId: uid,
              teacherId,
              skill,
              policy: {
                mode,
                timed,
                accommodated: accommodation.accommodated,
                ...(accommodation.accommodationScope ? { accommodationScope: accommodation.accommodationScope } : {}),
                thresholdVersion: 1,
              },
              sealed: false,
              archivedByReset: false,
              counters: normalizeIntegrityCounters({}),
              activeExits: {},
              acceptedClientSeqs: {},
              acceptedBatchIds: [],
              lastBatchHash: '',
              telemetryIncomplete: false,
              hasTimeline: true,
              timelineExpiresAt,
              updatedAt: nowTime,
            }),
          },
          currentDocument: { exists: false },
        },
        {
          update: {
            name: client.docName(`homework_integrity_timelines/${attemptId}`),
            fields: encodeFirestoreFields({
              attemptId,
              homeworkId: input.homeworkId,
              studentId: uid,
              teacherId,
              events: [{ type: 'attempt_started', at: nowTime }],
              expireAt: firestoreTimestamp(timelineExpiresAt),
              updatedAt: nowTime,
            }),
          },
          currentDocument: { exists: false },
        },
      ];

      if (!marker) {
        writes.push({
          update: {
            name: client.docName(markerPath),
            fields: encodeFirestoreFields({
              homeworkId: input.homeworkId,
              studentId: uid,
              teacherId,
              started: true,
              submitted: false,
              late: false,
              updatedAt: nowTime,
            }),
          },
          currentDocument: { exists: false },
        });
        writes.push({
          transform: {
            document: client.docName(`homework_assignments/${input.homeworkId}`),
            fieldTransforms: [{ fieldPath: 'stats.started', increment: { integerValue: '1' } }],
          },
        });
      }

      try {
        await client.commitWrites(writes);
        return {
          attemptId,
          mode,
          expireAt: timelineExpiresAt,
          guardFlags,
          shuffleSeed: attemptId,
          ...(await maybeMintToken(env, uid, attemptId, nowTime)),
        };
      } catch (error) {
        if (!(error instanceof HomeworkIntegrityError) || error.status !== 409) throw error;
      }
    }

    const raced = await client.readDoc(`homework_start_idempotency/${idempotencyKey}`);
    if (raced?.data.studentId === uid && raced.data.homeworkId === input.homeworkId && typeof raced.data.attemptId === 'string') {
      const savedMode: HomeworkIntegrityMode = raced.data.mode === 'monitored' ? 'monitored' : 'open';
      const savedFlags = asRecord(raced.data.guardFlags);
      return {
        attemptId: raced.data.attemptId,
        mode: savedMode,
        expireAt: readTimestampMs(raced.data.timelineExpiresAt) || readTimestampMs(raced.data.expireAt),
        guardFlags: {
          pastePrevention: savedFlags.pastePrevention === true,
          copyOutDetection: savedFlags.copyOutDetection === true,
          bulkInputDetection: savedFlags.bulkInputDetection === true,
        },
        ...(typeof raced.data.shuffleSeed === 'string' ? { shuffleSeed: raced.data.shuffleSeed } : {}),
        ...(await maybeMintToken(env, uid, raced.data.attemptId, nowTime)),
      };
    }
    throw new HomeworkIntegrityError('homework_integrity_conflict', 409);
  };

  const batch: HomeworkIntegrityRepository['batch'] = async ({
    attemptId, batchId, clientId, seq, events, writingPoints = [], chainHash, uid, now,
  }) => {
    if (!ATTEMPT_ID_PATTERN.test(attemptId)) throw new HomeworkIntegrityError('invalid_batch', 400);
    await client.assertNotRestoring();
    const nowTime = toNowMs(now);

    for (let retry = 0; retry < 3; retry += 1) {
      const [attempt, report, timeline] = await client.readManyDocs([
        `homework_submissions/${attemptId}`,
        `homework_integrity_reports/${attemptId}`,
        `homework_integrity_timelines/${attemptId}`,
      ]);
      if (!attempt || !report || !timeline || attempt.data.studentId !== uid) {
        throw new HomeworkIntegrityError('homework_forbidden', 403);
      }
      if (report.data.sealed === true || ['submitted', 'graded'].includes(String(attempt.data.status))) {
        throw new HomeworkIntegrityError('ATTEMPT_SEALED', 409);
      }

      const accepted = Array.isArray(report.data.acceptedBatchIds)
        ? report.data.acceptedBatchIds.filter((v: unknown): v is string => typeof v === 'string')
        : [];
      if (accepted.includes(batchId)) {
        return {
          acceptedBatchIds: accepted.slice(-50),
          telemetryIncomplete: report.data.telemetryIncomplete === true,
          ...(await maybeMintToken(env, uid, attemptId, nowTime)),
        };
      }

      const seqs = asRecord(report.data.acceptedClientSeqs);
      if (typeof seqs[clientId] === 'number' && seq <= seqs[clientId]) {
        throw new HomeworkIntegrityError('stale_client_seq', 409);
      }
      if (Object.keys(seqs).length >= 64 && seqs[clientId] === undefined) {
        throw new HomeworkIntegrityError('too_many_clients', 409);
      }

      const timed = asRecord(report.data.policy).timed === true;
      const nextState = acceptIntegrityBatch(
        {
          acceptedBatchIds: accepted,
          counters: normalizeIntegrityCounters(asRecord(report.data.counters)),
          activeExits: asRecord(report.data.activeExits),
          lastBatchHash: typeof report.data.lastBatchHash === 'string' ? report.data.lastBatchHash : '',
        },
        batchId,
        events,
        chainHash,
        { timed, fallbackClientId: clientId },
      );

      const timelineEvents = Array.isArray(timeline.data.events) ? timeline.data.events.slice() : [];
      timelineEvents.push(...events.map((event) => ({ ...event })));
      while (timelineEvents.length > 150 || JSON.stringify(timelineEvents).length > 16 * 1024) {
        timelineEvents.shift();
      }

      const existingWriting = Array.isArray(timeline.data.writingTimeline) ? timeline.data.writingTimeline.slice() : [];
      if (writingPoints.length > 0) {
        existingWriting.push(...writingPoints.map((p) => ({ ...p })));
        while (existingWriting.length > 120) existingWriting.shift();
      }

      const reportData: JsonRecord = {
        ...report.data,
        counters: nextState.counters,
        activeExits: nextState.activeExits,
        acceptedClientSeqs: { ...seqs, [clientId]: seq },
        acceptedBatchIds: nextState.acceptedBatchIds,
        lastBatchHash: chainHash,
        telemetryIncomplete: report.data.telemetryIncomplete === true,
        updatedAt: nowTime,
      };
      const existingExpireAtMs = readTimestampMs(timeline.data.expireAt);
      const timelineData: JsonRecord = {
        ...timeline.data,
        events: timelineEvents,
        ...(existingWriting.length > 0 ? { writingTimeline: existingWriting } : {}),
        expireAt: firestoreTimestamp(
          Number.isFinite(existingExpireAtMs) ? existingExpireAtMs : nowTime + TIMELINE_RETENTION_MS,
        ),
        updatedAt: nowTime,
      };

      try {
        await client.commitWrites([
          {
            update: { name: client.docName(`homework_integrity_reports/${attemptId}`), fields: encodeFirestoreFields(reportData) },
            currentDocument: { updateTime: report.updateTime },
          },
          {
            update: { name: client.docName(`homework_integrity_timelines/${attemptId}`), fields: encodeFirestoreFields(timelineData) },
            currentDocument: { updateTime: timeline.updateTime },
          },
        ]);
        return {
          acceptedBatchIds: nextState.acceptedBatchIds,
          telemetryIncomplete: reportData.telemetryIncomplete === true,
          ...(await maybeMintToken(env, uid, attemptId, nowTime)),
        };
      } catch (error) {
        if (!(error instanceof HomeworkIntegrityError) || error.status !== 409) throw error;
      }
    }

    throw new HomeworkIntegrityError('homework_integrity_conflict', 409);
  };

  const reset: HomeworkIntegrityRepository['reset'] = async ({ homeworkId, studentId, uid, now }) => {
    await client.assertNotRestoring();
    const nowTime = toNowMs(now);
    const [assignment, callerRole] = await Promise.all([
      client.readDoc(`homework_assignments/${homeworkId}`),
      client.readRtdb<string>(`users/${uid}/role`).catch(() => null),
    ]);
    const isOwner = Boolean(assignment && assignment.data.createdBy === uid);
    const isSuperAdmin = callerRole === 'super_admin';
    if (!assignment || (!isOwner && !isSuperAdmin)) {
      throw new HomeworkIntegrityError('homework_forbidden', 403);
    }

    const markerPath = `homework_assignment_student_stats/${safeDocSegment(homeworkId)}_${safeDocSegment(studentId)}`;
    const [marker, submissions, idempotencyDocs] = await Promise.all([
      client.readDoc(markerPath),
      queryAttemptsForStudent(client, homeworkId, studentId),
      client.queryDocs({
        from: [{ collectionId: 'homework_start_idempotency' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [
              { fieldFilter: { field: { fieldPath: 'homeworkId' }, op: 'EQUAL', value: encodeFirestoreValue(homeworkId) } },
              { fieldFilter: { field: { fieldPath: 'studentId' }, op: 'EQUAL', value: encodeFirestoreValue(studentId) } },
            ],
          },
        },
        limit: 100,
      }),
    ]);

    const attemptIds = submissions
      .map((doc) => doc.name.split('/').pop() ?? '')
      .filter((value) => value.length > 0);
    const resultIds = submissions
      .map((doc) => (typeof doc.data.resultId === 'string' && doc.data.resultId.length > 0 ? doc.data.resultId : null));
    const uniqueResultIds = [...new Set(resultIds.filter((value): value is string => value !== null))];

    const [reports, timelines, writingDocs, rtdbResults] = await Promise.all([
      client.readManyDocs(attemptIds.map((attemptId) => `homework_integrity_reports/${attemptId}`)),
      client.readManyDocs(attemptIds.map((attemptId) => `homework_integrity_timelines/${attemptId}`)),
      client.readManyDocs(uniqueResultIds.map((resultId) => `writing_submissions/${resultId}`)),
      Promise.all(uniqueResultIds.map(async (resultId) => [resultId, asRecord(await client.readRtdb(`test_results/${resultId}`).catch(() => null))] as const)),
    ]);

    const rtdbResultById = new Map<string, JsonRecord>(rtdbResults);
    const writingById = new Map<string, FirestoreDocument>();
    uniqueResultIds.forEach((resultId, index) => {
      const doc = writingDocs[index];
      if (doc) writingById.set(resultId, doc);
    });

    const writes: JsonRecord[] = [];
    const rtdbDeletes: Record<string, null> = {};
    const teacherId = typeof assignment.data.createdBy === 'string' ? assignment.data.createdBy : '';

    if (marker) {
      writes.push({ delete: client.docName(markerPath), currentDocument: { updateTime: marker.updateTime } });
    }
    for (const idemDoc of idempotencyDocs) {
      writes.push({
        delete: idemDoc.name,
        ...(idemDoc.updateTime ? { currentDocument: { updateTime: idemDoc.updateTime } } : {}),
      });
    }

    let latestSubmission: FirestoreDocument | null = null;
    for (let i = 0; i < submissions.length; i += 1) {
      const sub = submissions[i];
      const attemptId = attemptIds[i];
      if (!attemptId) continue;
      if (!latestSubmission || Number(sub.data.attemptNumber ?? 0) >= Number(latestSubmission.data.attemptNumber ?? 0)) {
        latestSubmission = sub;
      }
      writes.push({
        delete: sub.name,
        ...(sub.updateTime ? { currentDocument: { updateTime: sub.updateTime } } : {}),
      });
      writes.push({ delete: client.docName(`homework_notification_proofs/${attemptId}`) });

      const report = reports[i];
      const timeline = timelines[i];
      if (report?.data.sealed === true) {
        writes.push({
          update: {
            name: client.docName(`homework_integrity_reports/${attemptId}`),
            fields: encodeFirestoreFields({ ...report.data, archivedByReset: true, resetAt: nowTime }),
          },
          currentDocument: { updateTime: report.updateTime },
        });
      } else {
        if (report) writes.push({ delete: report.name, currentDocument: { updateTime: report.updateTime } });
        if (timeline) writes.push({ delete: timeline.name, currentDocument: { updateTime: timeline.updateTime } });
      }

      const resultId = resultIds[i];
      Object.assign(
        rtdbDeletes,
        extractRtdbDeletePaths(studentId, teacherId, attemptId, resultId, resultId ? rtdbResultById.get(resultId) ?? null : null),
      );
    }

    for (const [resultId, writingDoc] of writingById.entries()) {
      writes.push({
        update: {
          name: client.docName(`writing_submissions/${resultId}`),
          fields: encodeFirestoreFields({ archivedByReset: true }),
        },
        updateMask: { fieldPaths: ['archivedByReset'] },
        currentDocument: { updateTime: writingDoc.updateTime },
      });
    }

    const hadAnyAttempt = submissions.some((s) => ['in_progress', 'submitted', 'graded'].includes(String(s.data.status)));
    const hadSubmitted = submissions.some((s) => ['submitted', 'graded'].includes(String(s.data.status)));
    const hadLate = submissions.some((s) => ['submitted', 'graded'].includes(String(s.data.status)) && s.data.isLate === true);
    const stats = asRecord(assignment.data.stats);
    const fieldTransforms: JsonRecord[] = [];
    if ((marker ? marker.data.started === true : hadAnyAttempt) && Number(stats.started ?? 0) > 0) {
      fieldTransforms.push({ fieldPath: 'stats.started', increment: { integerValue: '-1' } });
    }
    if ((marker ? marker.data.submitted === true : hadSubmitted) && Number(stats.submitted ?? 0) > 0) {
      fieldTransforms.push({ fieldPath: 'stats.submitted', increment: { integerValue: '-1' } });
    }
    if ((marker ? marker.data.late === true : hadLate) && Number(stats.lateSubmissions ?? 0) > 0) {
      fieldTransforms.push({ fieldPath: 'stats.lateSubmissions', increment: { integerValue: '-1' } });
    }
    if (fieldTransforms.length > 0) {
      writes.push({
        transform: {
          document: client.docName(`homework_assignments/${homeworkId}`),
          fieldTransforms,
        },
      });
    }

    const eventId = `hw_reset_${crypto.randomUUID()}`;
    const notificationEligible = isOwner && latestSubmission !== null;
    if (notificationEligible && latestSubmission) {
      const sourceSubmissionId = String(latestSubmission.data.id ?? latestSubmission.name.split('/').pop() ?? '');
      const latestResultId = typeof latestSubmission.data.resultId === 'string' && latestSubmission.data.resultId.length > 0
        ? latestSubmission.data.resultId
        : undefined;
      const intentFields: JsonRecord = {
        schemaVersion: 1,
        eventId,
        homeworkId,
        studentId,
        sourceSubmissionId,
        actorUid: uid,
        occurredAt: nowTime,
        ...(latestResultId !== undefined ? { resultId: latestResultId } : {}),
      };
      writes.push({
        update: {
          name: client.docName(`homework_reset_notification_intents/${eventId}`),
          fields: encodeFirestoreFields(intentFields),
        },
        currentDocument: { exists: false },
      });
    }

    if (writes.length <= 450) {
      await client.commitWrites(writes);
    } else {
      for (let offset = 0; offset < writes.length; offset += 400) {
        await client.commitWrites(writes.slice(offset, offset + 400));
      }
    }
    await client.patchRtdb(rtdbDeletes);

    return {
      eventId,
      notificationEligible,
      submissionsDeleted: submissions.length,
      resultsDeleted: uniqueResultIds.length,
      resultCleanupComplete: true,
    };
  };

  const purge: HomeworkIntegrityRepository['purge'] = async ({ targetUid, cursor, forceEarlyDelete, uid, now }) => {
    await client.assertNotRestoring();
    const nowTime = toNowMs(now);
    const callerRole = await client.readRtdb<string>(`users/${uid}/role`).catch(() => null);
    if (callerRole !== 'super_admin') throw new HomeworkIntegrityError('homework_forbidden', 403);

    const deletionRaw = await client.readRtdb(`deleted_users/${targetUid}`);
    const deletionRecord = asRecord(deletionRaw);
    const deletionStatus = deletionRecord.status
      ?? (typeof deletionRaw === 'string' ? deletionRaw : await client.readRtdb(`deleted_users/${targetUid}/status`));
    if (!['pending', 'completed'].includes(String(deletionStatus))) {
      throw new HomeworkIntegrityError('purge_not_eligible', 409);
    }

    const userRaw = await client.readRtdb(`users/${targetUid}`);
    const userRecord = asRecord(userRaw);
    const synthetic = userRecord.isSyntheticProbe
      ?? (userRaw === null ? await client.readRtdb(`users/${targetUid}/isSyntheticProbe`) : false);
    if (synthetic === true) throw new HomeworkIntegrityError('purge_synthetic_probe', 409);

    if (deletionStatus === 'pending' && forceEarlyDelete !== true) {
      const dueAt = [deletionRecord.scheduledDeletionAt, deletionRecord.graceEndsAt, deletionRecord.deleteAfter]
        .map(readTimestampMs)
        .find(Number.isFinite);
      if (dueAt === undefined || nowTime < dueAt) {
        throw new HomeworkIntegrityError('purge_grace_period', 409);
      }
    }

    const collectionIndex = Math.max(0, Number.parseInt(cursor ?? '0', 10) || 0);
    if (collectionIndex >= PURGE_COLLECTIONS.length) return { hasMore: false, deleted: 0 };

    const collectionId = PURGE_COLLECTIONS[collectionIndex];
    const rows = await client.queryDocs({
      from: [{ collectionId }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'studentId' },
          op: 'EQUAL',
          value: encodeFirestoreValue(targetUid),
        },
      },
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: 25,
    });
    const deletes = rows.map((row) => ({ delete: row.name }));
    if (deletes.length > 0) await client.commitWrites(deletes);

    if (forceEarlyDelete === true && !cursor) {
      await client.patchRtdb({
        [`audit_logs/${safeDocSegment(`integrity_purge_${targetUid}_${nowTime}`)}`]: {
          actorUid: uid,
          targetUid,
          forceEarlyDelete: true,
          createdAt: nowTime,
        },
      });
    }

    const pageFull = rows.length >= 25;
    const nextIndex = pageFull ? collectionIndex : collectionIndex + 1;
    const hasMore = pageFull || nextIndex < PURGE_COLLECTIONS.length;
    return {
      ...(hasMore ? { cursor: String(nextIndex) } : {}),
      hasMore,
      deleted: deletes.length,
    };
  };

  return { start, batch, reset, purge };
}
