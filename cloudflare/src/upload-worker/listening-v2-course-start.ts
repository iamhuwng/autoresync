import {
  FirebaseRtdbRestClient,
  mintListeningV2CourseStudentToken,
  type FirebaseRtdbQuery,
} from './listening-authoring/rtdb.ts';
import {
  ListeningDeliveryWorkerError,
  readListeningDatabaseValue,
} from './listening-delivery.ts';
import { readJson, record } from './external-audio/protocol.ts';
import {
  assertCourseMaxAttemptsAvailable,
  assertCurrentCourseAccessForPin,
  COURSE_SESSION_RELOAD_CODE,
  COURSE_SESSION_RELOAD_MESSAGE,
  deriveTrustedCoursePublicAudioEligible,
  isRestoreInProgress,
  type CoursePolicyEnv as Env,
  type CoursePolicyRow as Row,
} from './listening-v2-course-policy.ts';

export {
  assertCourseMaxAttemptsAvailable,
  assertCurrentCourseAccessForPin,
  COURSE_SESSION_RELOAD_CODE,
  COURSE_SESSION_RELOAD_MESSAGE,
  deriveTrustedCoursePublicAudioEligible,
  emitLegacyCourseTelemetry,
  isCourseAttemptPinsRequired,
  isRestoreInProgress,
} from './listening-v2-course-policy.ts';

const SAFE_KEY = /^(?:[A-Za-z0-9_-]|%[0-9A-F]{2}){1,256}$/u;
const ALLOWED_START_FIELDS = new Set([
  'courseId',
  'moduleId',
  'materialId',
  'placementId',
  'm4DraftSubmissionId',
  'm4DraftVersionId',
]);

const isKey = (value: unknown): value is string =>
  typeof value === 'string' && SAFE_KEY.test(value);

const isRow = (value: unknown): value is Row =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

export interface ListeningV2CourseStartCommitInput {
  readonly studentId: string;
  readonly placementId: string;
  readonly attemptId: string;
  readonly versionId: string;
  readonly enrollmentId: string;
  readonly draftSubmissionId?: string;
  readonly updates: Readonly<Record<string, unknown>>;
}

export interface ListeningV2CourseStartDeps {
  readonly read?: (path: string, query?: FirebaseRtdbQuery) => Promise<unknown>;
  readonly commitStart?: (input: ListeningV2CourseStartCommitInput) => Promise<void>;
  readonly createAttemptId?: () => string;
}

interface ParsedCourseStartBody {
  readonly courseId: string;
  readonly moduleId: string;
  readonly materialId: string;
  readonly placementId?: string;
  readonly m4DraftSubmissionId?: string;
  readonly m4DraftVersionId?: string;
}

function parseStartBody(body: Row): ParsedCourseStartBody {
  for (const field of Object.keys(body)) {
    if (!ALLOWED_START_FIELDS.has(field)) {
      throw new ListeningDeliveryWorkerError('invalid_course_start_request', 400);
    }
  }
  const { courseId, moduleId, materialId, placementId, m4DraftSubmissionId, m4DraftVersionId } =
    body;
  if (!isKey(courseId) || !isKey(moduleId) || !isKey(materialId)) {
    throw new ListeningDeliveryWorkerError('invalid_course_start_request', 400);
  }
  if (placementId !== undefined && !isKey(placementId)) {
    throw new ListeningDeliveryWorkerError('invalid_course_start_request', 400);
  }
  if (m4DraftSubmissionId !== undefined && !isKey(m4DraftSubmissionId)) {
    throw new ListeningDeliveryWorkerError('invalid_course_start_request', 400);
  }
  if (m4DraftVersionId !== undefined && !isKey(m4DraftVersionId)) {
    throw new ListeningDeliveryWorkerError('invalid_course_start_request', 400);
  }
  return {
    courseId,
    moduleId,
    materialId,
    ...(placementId ? { placementId } : {}),
    ...(m4DraftSubmissionId ? { m4DraftSubmissionId } : {}),
    ...(m4DraftVersionId ? { m4DraftVersionId } : {}),
  };
}

function isStudentProfileActive(user: Row): boolean {
  return (
    user.role === 'student' &&
    user.disabled !== true &&
    user.forceReauth !== true &&
    !['blocked', 'disabled', 'inactive', 'suspended'].includes(String(user.status ?? ''))
  );
}

function isPlacementMatching(
  entry: unknown,
  scope: { readonly courseId: string; readonly moduleId: string; readonly materialId: string },
): entry is Row {
  return (
    isRow(entry) &&
    entry.courseId === scope.courseId &&
    entry.moduleId === scope.moduleId &&
    entry.materialId === scope.materialId &&
    entry.materialKind !== 'book-delivery'
  );
}

function resolveMaterialKind(metadata: Row): 'listening-v2-part' | 'listening-v2-full-test' {
  return metadata.materialKind === 'listening-v2-part'
    ? 'listening-v2-part'
    : 'listening-v2-full-test';
}

function resolveAuthorizedLiveVersion(input: {
  readonly placement: Row;
  readonly metadata: Row;
  readonly courseOwnerId: string;
}): string {
  const { placement, metadata, courseOwnerId } = input;
  if (metadata.engine !== 'listening-v2' || typeof metadata.ownerId !== 'string') {
    throw new ListeningDeliveryWorkerError('course_material_not_authorized', 403);
  }
  const isPart = metadata.materialKind === 'listening-v2-part';
  if (typeof placement.snapshotVersionId === 'string' && placement.snapshotVersionId.length > 0) {
    const isValidatedPinned =
      (typeof placement.placementPinRuleVersion === 'number' &&
        placement.placementPinRuleVersion >= 2) ||
      (isPart &&
        placement.materialKind === 'listening-v2-part' &&
        metadata.ownerId === courseOwnerId);
    if (!isValidatedPinned) {
      if (
        metadata.state !== 'published' ||
        (courseOwnerId !== metadata.ownerId && metadata.visibility !== 'public')
      ) {
        throw new ListeningDeliveryWorkerError('course_material_not_authorized', 403);
      }
    } else if (metadata.state !== 'published' && metadata.state !== 'archived') {
      throw new ListeningDeliveryWorkerError('course_material_not_authorized', 403);
    }
    return placement.snapshotVersionId;
  }

  // Pre-existing unpinned legacy Master
  if (
    isPart ||
    metadata.state !== 'published' ||
    typeof metadata.latestVersionId !== 'string' ||
    !metadata.latestVersionId ||
    (courseOwnerId !== metadata.ownerId && metadata.visibility !== 'public')
  ) {
    throw new ListeningDeliveryWorkerError('course_material_not_authorized', 403);
  }
  return metadata.latestVersionId;
}

async function resolvePlacementIdAndCourse(input: {
  readonly read: (path: string, query?: FirebaseRtdbQuery) => Promise<unknown>;
  readonly parsed: ParsedCourseStartBody;
  readonly studentId: string;
  readonly now: number;
}): Promise<{
  readonly placementId: string;
  readonly courseOwnerId: string;
  readonly enrollmentId: string;
  readonly maxAttempts: number | null;
}> {
  const { read, parsed, studentId, now } = input;
  const { courseOwnerId, enrollmentId, maxAttempts } = await assertCurrentCourseAccessForPin({
    read,
    courseId: parsed.courseId,
    moduleId: parsed.moduleId,
    materialId: parsed.materialId,
    studentId,
    now,
  });

  if (parsed.placementId) {
    const exact = await read(`course_materials/${parsed.placementId}`);
    if (!isPlacementMatching(exact, parsed)) {
      throw new ListeningDeliveryWorkerError('course_placement_unavailable', 404);
    }
    return { placementId: parsed.placementId, courseOwnerId, enrollmentId, maxAttempts };
  }

  const byModule = record(
    await read('course_materials', { orderBy: 'moduleId', equalTo: parsed.moduleId }),
  );
  const matches = Object.entries(byModule).filter(([, entry]) =>
    isPlacementMatching(entry, parsed),
  );
  if (matches.length === 0) {
    throw new ListeningDeliveryWorkerError('course_placement_unavailable', 404);
  }
  if (matches.length > 1) {
    throw new ListeningDeliveryWorkerError('course_placement_ambiguous', 409);
  }
  return { placementId: matches[0][0], courseOwnerId, enrollmentId, maxAttempts };
}

async function readValidatedProjection(
  read: (path: string) => Promise<unknown>,
  materialId: string,
  versionId: string,
): Promise<Row> {
  const projection = record(await read(`listening_v2/projections/student_safe/${versionId}`));
  if (
    projection.engine !== 'listening-v2' ||
    projection.projectionKind !== 'student' ||
    projection.testId !== materialId ||
    projection.versionId !== versionId
  ) {
    throw new ListeningDeliveryWorkerError('listening_v2_projection_unavailable', 404);
  }
  return projection;
}

async function tryReadActiveInProgressPin(input: {
  readonly read: (path: string) => Promise<unknown>;
  readonly parsed: ParsedCourseStartBody;
  readonly placementId: string;
  readonly studentId: string;
}): Promise<Row | null> {
  const { read, parsed, placementId, studentId } = input;
  const activeLock = record(
    await read(`listening_v2/course_active_attempts/${placementId}/${studentId}`),
  );
  if (!isKey(activeLock.attemptId)) return null;

  const pin = record(
    await read(
      `listening_v2/course_attempt_pins/${placementId}/${studentId}/${activeLock.attemptId}`,
    ),
  );
  if (
    pin.status !== 'in_progress' ||
    pin.attemptId !== activeLock.attemptId ||
    pin.placementId !== placementId ||
    pin.courseId !== parsed.courseId ||
    pin.moduleId !== parsed.moduleId ||
    pin.materialId !== parsed.materialId ||
    !isKey(pin.versionId)
  ) {
    return null;
  }

  const [projection, rawMeta] = await Promise.all([
    readValidatedProjection(read, parsed.materialId, pin.versionId),
    read(`listening_v2/material_metadata/${parsed.materialId}`),
  ]);
  const metadata = record(rawMeta);
  const m4DraftAttachAllowed = Boolean(
    parsed.m4DraftSubmissionId &&
      pin.attachedM4DraftSubmissionId === parsed.m4DraftSubmissionId &&
      pin.versionId === parsed.m4DraftVersionId,
  );
  const supersededDraftVersion = Boolean(
    parsed.m4DraftVersionId && pin.versionId !== parsed.m4DraftVersionId,
  );

  return {
    projection,
    courseAttemptId: activeLock.attemptId,
    placementId,
    versionId: pin.versionId,
    materialKind: resolveMaterialKind(metadata),
    m4DraftAttachAllowed,
    supersededDraftVersion,
  };
}

function createDefaultCommitStart(
  env: Env,
): (input: ListeningV2CourseStartCommitInput) => Promise<void> {
  return async ({ studentId, placementId, attemptId, versionId, enrollmentId, draftSubmissionId, updates }) => {
    const token = await mintListeningV2CourseStudentToken(env, studentId, {
      op: 'm5_start',
      pid: placementId,
      sid: studentId,
      attId: attemptId,
      ver: versionId,
      enrId: enrollmentId,
      ...(draftSubmissionId ? { subId: draftSubmissionId } : {}),
    });
    const studentClient = new FirebaseRtdbRestClient({
      env,
      fetchImpl: globalThis.fetch,
      firebaseAuthToken: true,
      getFirebaseAuthToken: async () => token,
    });
    await studentClient.patchMultiLocation(
      Object.entries(updates).map(([path, value]) => ({ path, value })),
    );
  };
}

async function attemptSingleCourseStart(input: {
  readonly read: (path: string, query?: FirebaseRtdbQuery) => Promise<unknown>;
  readonly commitStart: (input: ListeningV2CourseStartCommitInput) => Promise<void>;
  readonly createAttemptId: () => string;
  readonly parsed: ParsedCourseStartBody;
  readonly placementId: string;
  readonly courseOwnerId: string;
  readonly enrollmentId: string;
  readonly maxAttempts: number | null;
  readonly uid: string;
  readonly timestamp: number;
}): Promise<Row | null> {
  const { read, commitStart, createAttemptId, parsed, placementId, courseOwnerId, enrollmentId, maxAttempts, uid, timestamp } = input;
  // Step 1: Active-lock re-read FIRST — strictly requiring pin.status === 'in_progress'
  const activeResponse = await tryReadActiveInProgressPin({ read, parsed, placementId, studentId: uid });
  if (activeResponse) return activeResponse;

  // Enforce maxAttempts before creating a new attempt (resuming active pin above is always allowed)
  await assertCourseMaxAttemptsAvailable({ read, studentId: uid, materialId: parsed.materialId, maxAttempts });

  // Step 2: Re-read restore flag, placement, live metadata, pins, and optional draft claim
  const [restoringNow, rawPlacement, rawMeta, rawPins, rawClaim] = await Promise.all([
    read('system_flags/restore_in_progress'),
    read(`course_materials/${placementId}`),
    read(`listening_v2/material_metadata/${parsed.materialId}`),
    read(`listening_v2/course_attempt_pins/${placementId}/${uid}`),
    parsed.m4DraftSubmissionId
      ? read(`listening_v2/course_draft_claims/${placementId}/${uid}/${parsed.m4DraftSubmissionId}`)
      : Promise.resolve(null),
  ]);

  if (isRestoreInProgress(restoringNow)) throw new ListeningDeliveryWorkerError('restore_in_progress', 503);
  if (!isPlacementMatching(rawPlacement, parsed)) {
    throw new ListeningDeliveryWorkerError('course_placement_unavailable', 404);
  }

  const metadata = record(rawMeta);
  const liveVersionId = resolveAuthorizedLiveVersion({ placement: rawPlacement, metadata, courseOwnerId });
  const version = record(await read(`listening_v2/versions/${liveVersionId}`));
  if (version.testId !== parsed.materialId || version.versionId !== liveVersionId || version.ownerId !== metadata.ownerId) {
    throw new ListeningDeliveryWorkerError('listening_v2_version_unavailable', 404);
  }

  const publicAudioEligible = deriveTrustedCoursePublicAudioEligible({
    placement: rawPlacement, version, metadata, versionId: liveVersionId,
  });
  const hasSupersededDraft = Boolean(parsed.m4DraftVersionId && liveVersionId !== parsed.m4DraftVersionId);
  const existingPinsEmpty = !rawPins || (isRow(rawPins) && Object.keys(rawPins).length === 0);
  const canAttachM4Draft = Boolean(
    parsed.m4DraftSubmissionId && parsed.m4DraftVersionId && !hasSupersededDraft && existingPinsEmpty && !rawClaim,
  );

  const attemptId = createAttemptId();
  const updates: Record<string, unknown> = {
    [`listening_v2/course_active_attempts/${placementId}/${uid}`]: {
      attemptId,
      versionId: liveVersionId,
      courseId: parsed.courseId,
      moduleId: parsed.moduleId,
      materialId: parsed.materialId,
    },
    [`listening_v2/course_attempt_pins/${placementId}/${uid}/${attemptId}`]: {
      attemptId,
      versionId: liveVersionId,
      placementId,
      courseId: parsed.courseId,
      moduleId: parsed.moduleId,
      materialId: parsed.materialId,
      publicAudioEligible,
      ...(canAttachM4Draft ? { attachedM4DraftSubmissionId: parsed.m4DraftSubmissionId } : {}),
      startedAt: timestamp,
      status: 'in_progress',
    },
  };
  if (canAttachM4Draft && parsed.m4DraftSubmissionId) {
    updates[`listening_v2/course_draft_claims/${placementId}/${uid}/${parsed.m4DraftSubmissionId}`] = {
      kind: 'm5_attached',
      attemptId,
      versionId: liveVersionId,
      attachedAt: timestamp,
    };
  }

  try {
    await commitStart({
      studentId: uid,
      placementId,
      attemptId,
      versionId: liveVersionId,
      enrollmentId,
      ...(canAttachM4Draft ? { draftSubmissionId: parsed.m4DraftSubmissionId } : {}),
      updates,
    });
    const projection = await readValidatedProjection(read, parsed.materialId, liveVersionId);
    return {
      projection,
      courseAttemptId: attemptId,
      placementId,
      versionId: liveVersionId,
      materialKind: resolveMaterialKind(metadata),
      m4DraftAttachAllowed: canAttachM4Draft,
      supersededDraftVersion: hasSupersededDraft,
    };
  } catch (err) {
    if (err instanceof ListeningDeliveryWorkerError) throw err;
    return null;
  }
}

export async function startListeningV2CourseAttempt({
  request,
  env,
  uid,
  now,
  deps,
}: {
  request: Request;
  env: Env;
  uid: string;
  now: () => number;
  deps?: ListeningV2CourseStartDeps;
}) {
  try {
    const read =
      deps?.read ??
      ((path: string, query?: FirebaseRtdbQuery) => readListeningDatabaseValue(env, path, query));
    const commitStart = deps?.commitStart ?? createDefaultCommitStart(env);
    const createAttemptId = deps?.createAttemptId ?? (() => crypto.randomUUID());

    const body = record(await readJson(request, 4096, 'invalid_course_start_request'));
    const parsed = parseStartBody(body);
    const timestamp = now();

    const [rawUser, rawRestoring] = await Promise.all([
      read(`users/${uid}`),
      read('system_flags/restore_in_progress'),
    ]);
    if (!isStudentProfileActive(record(rawUser))) {
      throw new ListeningDeliveryWorkerError('course_student_required', 403);
    }
    if (isRestoreInProgress(rawRestoring)) {
      throw new ListeningDeliveryWorkerError('restore_in_progress', 503);
    }

    const { placementId, courseOwnerId, enrollmentId, maxAttempts } = await resolvePlacementIdAndCourse({
      read,
      parsed,
      studentId: uid,
      now: timestamp,
    });

    const MAX_RETRIES = 2;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      const response = await attemptSingleCourseStart({
        read,
        commitStart,
        createAttemptId,
        parsed,
        placementId,
        courseOwnerId,
        enrollmentId,
        maxAttempts,
        uid,
        timestamp,
      });
      if (response) {
        return {
          body: response,
          init: { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
        };
      }
    }

    const finalActive = await tryReadActiveInProgressPin({
      read,
      parsed,
      placementId,
      studentId: uid,
    });
    if (finalActive) {
      return {
        body: finalActive,
        init: { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
      };
    }

    throw new ListeningDeliveryWorkerError(
      COURSE_SESSION_RELOAD_CODE,
      409,
      COURSE_SESSION_RELOAD_MESSAGE,
    );
  } catch (error) {
    if (error instanceof ListeningDeliveryWorkerError) {
      return {
        body: {
          error: error.code,
          ...(error.message && error.message !== error.code ? { message: error.message } : {}),
        },
        init: { status: error.statusCode, headers: { 'Cache-Control': 'private, no-store' } },
      };
    }
    return {
      body: { error: 'listening_v2_course_start_unavailable' },
      init: { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
    };
  }
}
