import {
  gradeListeningV2Submission,
  type ListeningV2RawAnswers,
} from '../../../src/services/listening-v2/listeningV2Grading.service.ts';
import {
  buildListeningV2PassageResults,
  buildListeningV2ReviewPayload,
  buildListeningV2ReviewSections,
} from '../../../src/services/listening-v2/listeningV2ReviewPayload.service.ts';
import { hydrateListeningV2Document } from '../../../src/services/listening-v2/listeningV2Hydration.ts';
import type { ListeningV2Document } from '../../../src/types/listeningV2.types.ts';
import {
  ListeningDeliveryWorkerError,
  readListeningDatabaseValue,
  authorizeListeningHomework,
  type ListeningDeliveryWorkerEnv,
} from './listening-delivery.ts';
import {
  FirebaseRtdbRestClient,
  getFirebaseServiceAccountAccessToken,
  type FirebaseRtdbQuery,
} from './listening-authoring/rtdb.ts';
import { readListeningCourseAccess } from './listening-course-access.ts';

type Data = Record<string, any>;
export type ListeningV2SubmitMode = 'homework' | 'self_study' | 'course_material';

export interface ListeningV2SubmitRequest {
  readonly mode: ListeningV2SubmitMode;
  readonly testId: string;
  readonly versionId: string;
  readonly operationId: string;
  readonly answers?: ListeningV2RawAnswers;
  readonly homeworkId?: string;
  readonly submissionId?: string;
  readonly courseId?: string;
  readonly moduleId?: string;
  readonly timeElapsed?: number;
  readonly integrity?: Data;
  readonly attemptsNullified?: boolean;
}

export interface ListeningV2SubmitRepository {
  read(path: string, query?: FirebaseRtdbQuery): Promise<any>;
  readWithEtag(path: string): Promise<{ data: any; etag: string }>;
  createIfUnchanged(path: string, value: unknown, etag: string): Promise<boolean>;
  update(updates: Record<string, unknown>): Promise<void>;
  completeHomework(input: {
    request: ListeningV2SubmitRequest;
    result: Data;
    homework: Data;
  }): Promise<void>;
}

interface PublishedVersionRecord {
  readonly versionId: string;
  readonly versionNumber: number;
  readonly testId: string;
  readonly ownerId: string;
  readonly publishedAt: number;
  readonly document: ListeningV2Document;
}

interface FirestoreDocument {
  readonly data: Data;
  readonly updateTime: string;
}

type HandlerInput = {
  request: Request;
  env: ListeningDeliveryWorkerEnv;
  uid: string;
  now: () => number;
};

export interface ListeningV2WorkerResponse {
  readonly body: Record<string, unknown>;
  readonly init: ResponseInit;
}

const MAX_INTEGRITY_BYTES = 64 * 1024;
const ILLEGAL_RTDB_KEY_CHARS = /[.#$\[\]\/\u0000-\u001f\u007f]/gu;

const isRecord = (value: unknown): value is Data =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const fail = (code: string, status = 403): never => {
  throw new ListeningDeliveryWorkerError(code, status);
};

const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const assertSafeKey = (value: unknown, field: string): string => {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 256 ||
    /[.#$\[\]\/\u0000-\u001f\u007f]/u.test(value)
  ) {
    fail(`listening_v2_${field}_invalid`, 400);
  }
  return value as string;
};

const profileAllowed = (profile: unknown): profile is Data =>
  isRecord(profile) &&
  ['student', 'teacher', 'super_admin'].includes(profile.role) &&
  profile.disabled !== true &&
  profile.forceReauth !== true &&
  !['blocked', 'inactive', 'suspended'].includes(profile.status);

const sha256Hex = async (value: string): Promise<string> =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');

function sanitizeRtdbKeysDeep(value: unknown, depth = 0): unknown {
  if (depth > 8) return null;
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 500).map((entry) => sanitizeRtdbKeysDeep(entry, depth + 1));
  }
  if (isRecord(value)) {
    const out: Data = {};
    for (const [rawKey, entry] of Object.entries(value)) {
      const safeKey = rawKey.replace(ILLEGAL_RTDB_KEY_CHARS, '_').slice(0, 128);
      if (!safeKey) continue;
      out[safeKey] = sanitizeRtdbKeysDeep(entry, depth + 1);
    }
    return out;
  }
  return null;
}

function sanitizeIntegrity(raw: unknown): Data | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) fail('listening_v2_integrity_invalid', 400);
  const sanitized = sanitizeRtdbKeysDeep(raw) as Data;
  const bytes = new TextEncoder().encode(JSON.stringify(sanitized)).byteLength;
  if (bytes > MAX_INTEGRITY_BYTES) {
    fail('listening_v2_integrity_too_large', 400);
  }
  return sanitized;
}

async function parseJsonBody(request: Request): Promise<Data> {
  if (!request.headers.get('Content-Type')?.toLowerCase().includes('application/json')) {
    fail('listening_v2_json_required', 400);
  }
  if (Number(request.headers.get('Content-Length')) > 512 * 1024) {
    fail('listening_v2_payload_too_large', 413);
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 512 * 1024) {
    fail('listening_v2_payload_too_large', 413);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail('listening_v2_invalid_json', 400);
  }
  if (!isRecord(parsed)) fail('listening_v2_request_invalid', 400);
  return parsed as Data;
}

function parseSubmitRequest(value: Data): ListeningV2SubmitRequest {
  const allowed = [
    'mode',
    'testId',
    'versionId',
    'operationId',
    'answers',
    'homeworkId',
    'submissionId',
    'courseId',
    'moduleId',
    'timeElapsed',
    'integrity',
    'attemptsNullified',
  ];
  if (Object.keys(value).some((field) => !allowed.includes(field))) {
    fail('listening_v2_browser_authority', 400);
  }
  if (value.mode === 'live') {
    fail('listening_v2_live_not_supported', 400);
  }
  if (!['homework', 'self_study', 'course_material'].includes(value.mode)) {
    fail('listening_v2_mode_invalid', 400);
  }

  for (const field of ['testId', 'versionId', 'operationId']) {
    assertSafeKey(value[field], field);
  }
  for (const field of ['homeworkId', 'submissionId', 'courseId', 'moduleId']) {
    if (value[field] !== undefined) assertSafeKey(value[field], field);
  }

  if (value.mode === 'homework') {
    assertSafeKey(value.homeworkId, 'homeworkId');
    assertSafeKey(value.submissionId, 'submissionId');
    if (value.courseId || value.moduleId) fail('listening_v2_scope_invalid', 400);
  } else if (value.mode === 'course_material') {
    assertSafeKey(value.courseId, 'courseId');
    assertSafeKey(value.moduleId, 'moduleId');
    if (value.homeworkId || value.submissionId) fail('listening_v2_scope_invalid', 400);
  } else if (value.homeworkId || value.submissionId || value.courseId || value.moduleId) {
    fail('listening_v2_scope_invalid', 400);
  }

  if (
    value.timeElapsed !== undefined &&
    (typeof value.timeElapsed !== 'number' ||
      !Number.isFinite(value.timeElapsed) ||
      value.timeElapsed < 0 ||
      value.timeElapsed > 7 * 86400)
  ) {
    fail('listening_v2_time_invalid', 400);
  }
  if (value.attemptsNullified !== undefined && typeof value.attemptsNullified !== 'boolean') {
    fail('listening_v2_integrity_invalid', 400);
  }

  const sanitizedIntegrity = sanitizeIntegrity(value.integrity);
  return {
    ...(value as ListeningV2SubmitRequest),
    ...(sanitizedIntegrity !== undefined ? { integrity: sanitizedIntegrity } : {}),
  };
}

function sanitizeAnswers(
  rawAnswers: unknown,
  doc: ListeningV2Document,
): ListeningV2RawAnswers {
  if (rawAnswers === undefined || rawAnswers === null) return {};
  if (!isRecord(rawAnswers)) fail('listening_v2_answers_invalid', 400);

  const validInteractionIds = new Set(Object.keys(doc.interactions));
  const entries = Object.entries(rawAnswers);
  if (entries.length > validInteractionIds.size) {
    fail('listening_v2_answers_invalid', 400);
  }

  const sanitized: Record<string, string | readonly string[]> = {};
  for (const [interactionId, val] of entries) {
    if (!validInteractionIds.has(interactionId)) {
      fail('listening_v2_interaction_invalid', 400);
    }
    if (val === null || val === undefined) continue;
    if (typeof val === 'string') {
      if (val.length > 4096) fail('listening_v2_answer_invalid', 400);
      sanitized[interactionId] = val;
    } else if (Array.isArray(val)) {
      if (val.length > 20 || !val.every((entry) => typeof entry === 'string' && entry.length <= 4096)) {
        fail('listening_v2_answer_invalid', 400);
      }
      sanitized[interactionId] = val;
    } else {
      fail('listening_v2_answer_invalid', 400);
    }
  }
  return sanitized;
}

async function readPublishedVersion(
  repository: ListeningV2SubmitRepository,
  testId: string,
  versionId: string,
): Promise<PublishedVersionRecord> {
  const version = await repository.read(`listening_v2/versions/${versionId}`);
  if (
    !isRecord(version) ||
    version.versionId !== versionId ||
    version.testId !== testId ||
    typeof version.ownerId !== 'string' ||
    !isRecord(version.document) ||
    version.document.engine !== 'listening-v2'
  ) {
    fail('listening_v2_version_unavailable', 404);
  }
  return {
    ...(version as unknown as PublishedVersionRecord),
    document: hydrateListeningV2Document(version.document as ListeningV2Document),
  };
}

async function assertWritable(
  repository: ListeningV2SubmitRepository,
  uid: string,
): Promise<Data> {
  const [profile, restoring] = await Promise.all([
    repository.read(`users/${uid}`),
    repository.read('system_flags/restore_in_progress'),
  ]);
  if (!profileAllowed(profile)) fail('listening_v2_profile_required', 403);
  if (restoring === true || (isRecord(restoring) && restoring.active === true)) {
    fail('restore_in_progress', 503);
  }
  return profile;
}

async function resolveCourseContext(
  repository: ListeningV2SubmitRepository,
  request: ListeningV2SubmitRequest,
  studentId: string,
  now: number,
  versionOwnerId: string,
) {
  const access = await readListeningCourseAccess(
    repository.read,
    { courseId: request.courseId, moduleId: request.moduleId, testId: request.testId },
    studentId,
    versionOwnerId,
    now,
  );
  if (!access) fail('listening_v2_course_not_authorized', 403);
  const resolveSetting = (field: string) =>
    access.settings.find(
      (settings): settings is Data =>
        isRecord(settings) && settings[field] !== undefined && settings[field] !== 'default',
    )?.[field] ?? null;
  const maxAttempts = resolveSetting('maxAttempts');
  if (maxAttempts !== null && (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1)) {
    fail('listening_v2_course_settings_invalid', 500);
  }
  return { course: access.course, maxAttempts };
}

function buildCanonicalResult(input: {
  readonly request: ListeningV2SubmitRequest;
  readonly resultId: string;
  readonly studentId: string;
  readonly studentName: string;
  readonly version: PublishedVersionRecord;
  readonly answers: ListeningV2RawAnswers;
  readonly now: number;
  readonly homework?: Data;
  readonly attemptNumber?: number;
  readonly course?: Data;
}): Data {
  const { request, resultId, studentId, studentName, version, answers, now } = input;
  const doc = version.document;
  const grading = gradeListeningV2Submission(doc, answers);
  const reviewPayload = buildListeningV2ReviewPayload(doc, grading);
  const passageResults = buildListeningV2PassageResults(reviewPayload);
  const reviewSections = buildListeningV2ReviewSections(reviewPayload);

  const totalQuestions = grading.totalQuestions;
  const correct = grading.correctCount;
  const incorrect = Math.max(0, totalQuestions - correct);
  const percentage = totalQuestions > 0 ? Math.round((correct / totalQuestions) * 100) : 0;

  const sessionCode =
    request.mode === 'homework'
      ? `homework_practice_${request.submissionId}`
      : request.operationId;
  const courseId = request.courseId ?? null;
  const moduleId = request.moduleId ?? null;
  const teacherId = input.homework?.createdBy ?? input.course?.ownerId ?? null;
  const contextType = request.mode;
  const sourceType =
    request.mode === 'homework'
      ? 'homework'
      : request.mode === 'course_material'
        ? 'course'
        : 'library';
  const sourceId = request.homeworkId ?? request.courseId ?? request.testId;
  const sourceName = input.homework?.title ?? input.course?.name ?? doc.title;

  return clean({
    resultId,
    sessionCode,
    testId: request.testId,
    studentId,
    studentName,
    deliveryEngine: 'listening-v2',
    materialVersionId: request.versionId,
    listeningContext: {
      mode: request.mode,
      versionId: request.versionId,
      homeworkId: request.homeworkId,
      submissionId: request.submissionId,
      courseId: request.courseId,
      moduleId: request.moduleId,
    },
    submissionOperationId: resultId,
    totalScore: correct,
    maxScore: totalQuestions,
    percentage,
    bandScore: grading.bandScore,
    correct,
    incorrect,
    totalQuestions,
    submittedAt: now,
    createdAt: now,
    timeElapsed: request.timeElapsed ?? 0,
    testDuration: doc.durationMinutes,
    testTitle: doc.title,
    testType: 'ielts',
    testSkill: 'Listening',
    markingStatus: 'auto-marked',
    isGuest: false,
    teacherId: teacherId ?? undefined,
    courseId,
    moduleId,
    listeningV2ReviewPayload: reviewPayload,
    listeningReviewSections: reviewSections,
    ieltsData: passageResults.length > 0 ? { passageResults } : undefined,
    context: {
      type: contextType,
      source: {
        type: sourceType,
        id: sourceId,
        name: sourceName,
        submissionId: request.submissionId,
        courseId: courseId ?? undefined,
      },
      courseId: courseId ?? undefined,
      assignment: request.homeworkId
        ? { homeworkId: request.homeworkId, attemptNumber: input.attemptNumber ?? 1 }
        : undefined,
      configApplied: {
        timerMinutes: doc.durationMinutes,
        feedbackTiming: 'after_completion',
        source: input.homework ? 'teacher_override' : 'material_default',
      },
    },
    visibility: {
      contextType: request.mode === 'self_study' ? 'solo_practice' : contextType,
      sourceType: request.mode === 'self_study' ? 'solo_practice' : sourceType,
      sourceId,
      sourceNameSnapshot: sourceName,
      visibilityOwnerTeacherId: teacherId,
      ownershipResolved: true,
      unresolvedReason: null,
      ownerResolutionSource: input.homework
        ? 'homework.createdBy'
        : input.course
          ? 'course.ownerId'
          : 'solo_practice',
      homeworkId: request.homeworkId ?? null,
      courseId,
    },
    listeningIntegrity: request.integrity,
    listeningAttemptsNullified: request.attemptsNullified,
    submittedBy: 'student',
  });
}

function buildIndexUpdates(result: Data): Record<string, unknown> {
  const studentIndex = {
    resultId: result.resultId,
    sessionCode: result.sessionCode,
    testId: result.testId,
    percentage: result.percentage,
    submittedAt: result.submittedAt,
  };
  const updates: Record<string, unknown> = {
    [`test_results_by_student/${result.studentId}/${result.resultId}`]: studentIndex,
  };
  if (result.listeningContext?.mode !== 'homework') {
    updates[`test_results_by_session/${result.sessionCode}/${result.resultId}`] = {
      resultId: result.resultId,
      studentId: result.studentId,
      studentName: result.studentName,
      percentage: result.percentage,
      submittedAt: result.submittedAt,
    };
  }
  if (result.listeningContext?.mode === 'self_study') {
    updates[`test_results_solo_practice_by_student/${result.studentId}/${result.resultId}`] =
      studentIndex;
  }
  if (result.teacherId) {
    updates[`teacher_result_keys/${result.teacherId}/${result.resultId}`] = true;
  }
  if (result.courseId) {
    updates[`test_results_by_course/${result.courseId}/${result.studentId}/${result.resultId}`] = {
      resultId: result.resultId,
      studentId: result.studentId,
      studentName: result.studentName,
      percentage: result.percentage,
      bandScore: result.bandScore,
      testTitle: result.testTitle,
      testSkill: result.testSkill,
      submittedAt: result.submittedAt,
      moduleId: result.moduleId,
    };
  }
  return updates;
}

// ── Firestore REST field codecs (mirrors listening-submit.ts) ──────────────

const decodeFirestoreValue = (value: Data): unknown =>
  'stringValue' in value
    ? value.stringValue
    : 'booleanValue' in value
      ? value.booleanValue
      : 'integerValue' in value
        ? Number(value.integerValue)
        : 'doubleValue' in value
          ? Number(value.doubleValue)
          : 'timestampValue' in value
            ? value.timestampValue
            : isRecord(value.mapValue)
              ? decodeFirestoreFields(value.mapValue.fields)
              : isRecord(value.arrayValue)
                ? (value.arrayValue.values ?? []).map(decodeFirestoreValue)
                : null;

const decodeFirestoreFields = (fields: Data = {}): Data =>
  Object.fromEntries(
    Object.entries(fields).map(([field, value]) => [field, decodeFirestoreValue(value)]),
  );

const encodeFirestoreValue = (value: any): Data =>
  value === null
    ? { nullValue: null }
    : typeof value === 'string'
      ? { stringValue: value }
      : typeof value === 'boolean'
        ? { booleanValue: value }
        : typeof value === 'number'
          ? Number.isInteger(value)
            ? { integerValue: String(value) }
            : { doubleValue: value }
          : Array.isArray(value)
            ? { arrayValue: { values: value.map(encodeFirestoreValue) } }
            : { mapValue: { fields: encodeFirestoreFields(value) } };

const encodeFirestoreFields = (data: Data): Data =>
  Object.fromEntries(
    Object.entries(data).map(([field, value]) => [field, encodeFirestoreValue(value)]),
  );

export function createDefaultListeningV2SubmitRepository(
  env: ListeningDeliveryWorkerEnv,
  fetchImpl: typeof fetch = globalThis.fetch,
  getAccessToken?: () => Promise<string>,
): ListeningV2SubmitRepository {
  const client = new FirebaseRtdbRestClient({
    env,
    fetchImpl,
    ...(getAccessToken ? { getAccessToken } : {}),
  });
  const isLocalEmulator =
    env.LOCAL_EMULATOR_AUTH === 'true' &&
    env.FIREBASE_PROJECT_ID === 'demo-luyentap-local' &&
    typeof env.FIRESTORE_EMULATOR_URL === 'string' &&
    /^http:\/\/localhost:[1-9][0-9]{1,4}$/u.test(env.FIRESTORE_EMULATOR_URL);
  const firestoreOrigin = isLocalEmulator
    ? env.FIRESTORE_EMULATOR_URL
    : 'https://firestore.googleapis.com';
  const resolveToken =
    getAccessToken ??
    (() => (isLocalEmulator ? Promise.resolve('owner') : getFirebaseServiceAccountAccessToken(env)));
  const documentName = (path: string) =>
    `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;

  const firestoreFetch = async (path: string, init: RequestInit = {}) =>
    fetchImpl(`${firestoreOrigin}/v1/${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${await resolveToken()}`,
        'Content-Type': 'application/json',
      },
    });

  const readDocument = async (path: string): Promise<FirestoreDocument> => {
    const response = await firestoreFetch(documentName(path));
    if (!response.ok) {
      fail('listening_v2_homework_read_failed', response.status === 404 ? 404 : 503);
    }
    const value = (await response.json()) as Data;
    if (!value.updateTime || !isRecord(value.fields)) {
      fail('listening_v2_homework_invalid', 500);
    }
    return { data: decodeFirestoreFields(value.fields), updateTime: value.updateTime };
  };

  return {
    read: (path, query) =>
      query ? client.readValue(path, query) : readListeningDatabaseValue(env, path),
    readWithEtag: (path) => client.readWithEtag(path),
    createIfUnchanged: (path, value, etag) => client.writeIfMatch(path, value, etag),
    update: (updates) => client.patchAdminMultiLocation(updates),
    async completeHomework({ request, result }) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const [submission, assignment] = await Promise.all([
          readDocument(`homework_submissions/${request.submissionId}`),
          readDocument(`homework_assignments/${request.homeworkId}`),
        ]);
        const current = submission.data;
        const resolvedVersion =
          current.listeningVersionId ?? assignment.data.contentRef?.version;
        if (
          current.studentId !== result.studentId ||
          current.homeworkId !== request.homeworkId ||
          current.teacherId !== result.teacherId ||
          assignment.data.createdBy !== result.teacherId ||
          (resolvedVersion && resolvedVersion !== request.versionId) ||
          assignment.data.materialId !== request.testId
        ) {
          fail('listening_v2_homework_changed', 409);
        }
        if (['submitted', 'graded'].includes(current.status)) {
          if (current.resultId !== result.resultId) {
            fail('listening_v2_homework_already_submitted', 409);
          }
          return;
        }
        if (current.status !== 'in_progress') {
          fail('listening_v2_homework_changed', 409);
        }

        const homework = assignment.data;
        const dueDate =
          homework.studentOverrides?.[result.studentId]?.dueDate ??
          homework.scheduling?.dueDate;
        const isLate = Number.isFinite(Number(dueDate)) && result.submittedAt > Number(dueDate);
        const submissionUpdate = clean({
          status: 'submitted',
          submittedAt: result.submittedAt,
          resultId: result.resultId,
          score: result.totalScore,
          totalScore: result.totalScore,
          maxScore: result.maxScore,
          percentage: result.percentage,
          bandScore: result.bandScore,
          timeSpent: result.timeElapsed,
          isLate,
          integrity: result.listeningIntegrity,
          ...(result.listeningAttemptsNullified ? { attemptsNullified: true } : {}),
        });
        const stats: Data = {
          ...(homework.stats ?? {}),
          submitted: Number(homework.stats?.submitted ?? 0) + 1,
          lateSubmissions: Number(homework.stats?.lateSubmissions ?? 0) + (isLate ? 1 : 0),
        };
        if (Number(stats.totalAssigned) > 0) {
          stats.completionRate = Math.round(
            (stats.submitted / Number(stats.totalAssigned)) * 100,
          );
        }

        const response = await firestoreFetch(
          `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`,
          {
            method: 'POST',
            body: JSON.stringify({
              writes: [
                {
                  update: {
                    name: documentName(`homework_submissions/${request.submissionId}`),
                    fields: encodeFirestoreFields(submissionUpdate),
                  },
                  updateMask: { fieldPaths: Object.keys(submissionUpdate) },
                  currentDocument: { updateTime: submission.updateTime },
                },
                {
                  update: {
                    name: documentName(`homework_assignments/${request.homeworkId}`),
                    fields: encodeFirestoreFields({ stats }),
                  },
                  updateMask: { fieldPaths: ['stats'] },
                  currentDocument: { updateTime: assignment.updateTime },
                },
              ],
            }),
          },
        );
        if (response.ok) return;
        const error = (await response.json().catch(() => null)) as Data | null;
        if (
          ![409, 412].includes(response.status) &&
          !['ABORTED', 'FAILED_PRECONDITION'].includes(error?.error?.status)
        ) {
          fail('listening_v2_homework_write_failed', 503);
        }
      }
      fail('listening_v2_homework_changed', 409);
    },
  };
}

export function createListeningV2SubmitWorkerHandlers(deps?: {
  readonly repository?: ListeningV2SubmitRepository;
}) {
  return {
    async submit(input: HandlerInput): Promise<ListeningV2WorkerResponse> {
      try {
        const repository =
          deps?.repository ?? createDefaultListeningV2SubmitRepository(input.env);
        const request = parseSubmitRequest(await parseJsonBody(input.request));
        const now = input.now();
        const profile = await assertWritable(repository, input.uid);
        if (profile.role !== 'student') {
          fail('listening_v2_student_required', 403);
        }

        const studentId = input.uid;
        const version = await readPublishedVersion(repository, request.testId, request.versionId);

        const resultId = `lisv2_result_${await sha256Hex(
          JSON.stringify([
            request.mode,
            studentId,
            request.testId,
            request.versionId,
            request.homeworkId ?? '',
            request.submissionId ?? '',
            request.courseId ?? '',
            request.moduleId ?? '',
            request.mode === 'homework' ? '' : request.operationId,
          ]),
        )}`;

        const prior = await repository.readWithEtag(`test_results/${resultId}`);

        const homework =
          request.mode === 'homework'
            ? await authorizeListeningHomework({
                env: { ...input.env, readDatabaseValue: (path) => repository.read(path) },
                scope: {
                  testId: request.testId,
                  versionId: request.versionId,
                  studentId,
                  mode: 'homework',
                  homeworkId: request.homeworkId,
                  submissionId: request.submissionId,
                },
                authorization: input.request.headers.get('Authorization'),
                now,
                existingResultId: isRecord(prior.data) ? resultId : undefined,
                existingSubmittedAt: isRecord(prior.data) ? prior.data.submittedAt : undefined,
              })
            : undefined;

        const course =
          request.mode === 'course_material'
            ? await resolveCourseContext(repository, request, studentId, now, version.ownerId)
            : undefined;

        if (request.mode === 'course_material') {
          const meta = await repository.read(`listening_v2/material_metadata/${request.testId}`);
          if (isRecord(meta) && meta.state !== 'published') {
            fail('listening_v2_version_archived', 403);
          }
          if (!prior.data && course && course.maxAttempts !== null) {
            const results = await repository.read('test_results', {
              orderBy: 'studentId',
              equalTo: studentId,
            });
            if (
              isRecord(results) &&
              Object.values(results).filter(
                (entry) =>
                  isRecord(entry) &&
                  entry.studentId === studentId &&
                  entry.testId === request.testId,
              ).length >= course.maxAttempts
            ) {
              fail('listening_v2_max_attempts_reached', 409);
            }
          }
        }

        if (request.mode === 'self_study') {
          const meta = await repository.read(`listening_v2/material_metadata/${request.testId}`);
          if (
            !isRecord(meta) ||
            meta.visibility !== 'public' ||
            meta.state !== 'published' ||
            (typeof meta.latestVersionId === 'string' &&
              meta.latestVersionId !== request.versionId)
          ) {
            fail('listening_v2_version_not_public', 403);
          }
        }

        const attemptNumber = Number(
          (homework as { submission?: { attemptNumber?: number } } | undefined)?.submission
            ?.attemptNumber ?? 1,
        );

        const answers = sanitizeAnswers(request.answers, version.document);
        const proposed = buildCanonicalResult({
          request,
          resultId,
          studentId,
          studentName: profile.displayName || profile.name || 'Student',
          version,
          answers,
          now,
          homework: homework?.homework,
          attemptNumber: Number.isSafeInteger(attemptNumber) && attemptNumber >= 1 ? attemptNumber : 1,
          course: course?.course,
        });

        let result = prior.data;
        if (!result) {
          const created = await repository.createIfUnchanged(
            `test_results/${resultId}`,
            proposed,
            prior.etag,
          );
          result = created ? proposed : await repository.read(`test_results/${resultId}`);
        }

        if (
          !isRecord(result) ||
          result.deliveryEngine !== 'listening-v2' ||
          result.resultId !== resultId ||
          result.studentId !== studentId ||
          result.testId !== request.testId ||
          result.materialVersionId !== request.versionId
        ) {
          fail('listening_v2_result_conflict', 409);
        }

        if (homework) {
          await repository.completeHomework({
            request,
            result,
            homework: homework.homework,
          });
        }

        const updates = buildIndexUpdates(result);
        if (homework) {
          updates[`result_notification_authority/${resultId}`] = {
            schemaVersion: 4,
            materialType: 'test',
            testSkill: 'Listening',
            contextType: 'homework',
            resultId,
            studentId,
            testId: request.testId,
            versionId: request.versionId,
            ownerTeacherId: result.teacherId,
            homeworkId: request.homeworkId,
            homeworkSubmissionId: request.submissionId,
            createdAt: result.createdAt,
            submittedAt: result.submittedAt,
            homeworkSubmittedAt: result.submittedAt,
          };
        }
        await repository.update(updates);

        return {
          body: {
            ok: true,
            resultId: result.resultId,
            totalScore: result.totalScore,
            maxScore: result.maxScore,
            percentage: result.percentage,
            bandScore: result.bandScore,
            correct: result.correct,
            incorrect: result.incorrect,
            totalQuestions: result.totalQuestions,
            reviewPayload: result.listeningV2ReviewPayload,
          },
          init: {
            status: 200,
            headers: { 'Cache-Control': 'private, no-store' },
          },
        };
      } catch (err) {
        if (!(err instanceof ListeningDeliveryWorkerError)) {
          console.error('listening_v2_submit_failed', err instanceof Error ? err.message : 'unknown');
        }
        const safe =
          err instanceof ListeningDeliveryWorkerError
            ? err
            : new ListeningDeliveryWorkerError('listening_v2_submit_failed', 503);
        return {
          body: { ok: false, error: safe.code },
          init: {
            status: safe.statusCode,
            headers: { 'Cache-Control': 'private, no-store' },
          },
        };
      }
    },
  };
}
