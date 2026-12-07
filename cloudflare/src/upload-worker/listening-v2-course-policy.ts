import type { FirebaseRtdbQuery } from './listening-authoring/rtdb.ts';
import {
  ListeningDeliveryWorkerError,
  type ListeningDeliveryWorkerEnv,
} from './listening-delivery.ts';
import { record } from './external-audio/protocol.ts';

export const COURSE_SESSION_RELOAD_CODE =
  'course_session_reload_required_please_reload_page_answers_saved';
export const COURSE_SESSION_RELOAD_MESSAGE =
  'Please reload the page to submit — your saved answers are preserved.';

export type CoursePolicyRow = Record<string, unknown>;
export type CoursePolicyEnv = ListeningDeliveryWorkerEnv & {
  LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED?: string;
  onListeningV2LegacyTelemetry?: (event: string, payload: Record<string, unknown>) => void;
};

const isRow = (value: unknown): value is CoursePolicyRow =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

export function isCourseAttemptPinsRequired(env: CoursePolicyEnv): boolean {
  return env.LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED === 'enabled';
}

export function isRestoreInProgress(raw: unknown): boolean {
  return raw === true || (isRow(raw) && (raw.active === true || raw.inProgress === true));
}

export function emitLegacyCourseTelemetry(
  event: 'legacy_course_audio_without_pin' | 'legacy_course_submit_without_pin',
  payload: Record<string, unknown>,
  env?: CoursePolicyEnv,
): void {
  const entry = { event, ...payload };
  console.info(JSON.stringify(entry));
  if (typeof env?.onListeningV2LegacyTelemetry === 'function') {
    env.onListeningV2LegacyTelemetry(event, payload);
  }
}

export function deriveTrustedCoursePublicAudioEligible(input: {
  readonly placement?: CoursePolicyRow | null;
  readonly version: CoursePolicyRow;
  readonly metadata: CoursePolicyRow;
  readonly versionId: string;
}): boolean {
  const { placement, version, metadata, versionId } = input;
  const isValidatedM5Placement =
    isRow(placement) &&
    typeof placement.placementPinRuleVersion === 'number' &&
    placement.placementPinRuleVersion >= 2;

  if (isValidatedM5Placement && placement.publicAudioEligible === true) {
    return true;
  }
  if (version.publishedVisibility === 'public') return true;
  const everPublic = record(metadata.everPublicVersionIds);
  if (everPublic[versionId] === true) return true;
  if (metadata.latestVersionId === versionId) {
    if (metadata.visibility === 'public') return true;
    if (metadata.state === 'archived' && metadata.archivedFromVisibility === 'public') {
      return true;
    }
  }
  return false;
}

export async function assertCurrentCourseAccessForPin(input: {
  readonly read: (path: string, query?: FirebaseRtdbQuery) => Promise<unknown>;
  readonly courseId: string;
  readonly moduleId: string;
  readonly materialId: string;
  readonly studentId: string;
  readonly now: number;
}): Promise<{
  readonly course: CoursePolicyRow;
  readonly courseOwnerId: string;
  readonly enrollmentId: string;
  readonly maxAttempts: number | null;
}> {
  const { read, courseId, moduleId, materialId, studentId, now } = input;
  const [rawCourse, rawModule, rawEnrollments, rawMaterialSettings, rawModuleSettings] =
    await Promise.all([
      read(`courses/${courseId}`),
      read(`course_modules/${moduleId}`),
      read('course_enrollments', { orderBy: 'studentId', equalTo: studentId }),
      read(`courses/${courseId}/modules/${moduleId}/materials/${materialId}/practiceSettings`),
      read(`courses/${courseId}/modules/${moduleId}/practiceSettings`),
    ]);
  const course = record(rawCourse);
  const mod = record(rawModule);
  const enrollments = record(rawEnrollments);
  const matchedEnrollment = Object.entries(enrollments).find(
    ([, entry]) =>
      isRow(entry) &&
      entry.studentId === studentId &&
      entry.courseId === courseId &&
      entry.status === 'active' &&
      (entry.expiresAt === 0 || (typeof entry.expiresAt === 'number' && entry.expiresAt > now)),
  );
  if (
    !isRow(rawCourse) ||
    course.archivedAt ||
    typeof course.ownerId !== 'string' ||
    !isRow(rawModule) ||
    mod.courseId !== courseId ||
    !matchedEnrollment
  ) {
    throw new ListeningDeliveryWorkerError('course_not_authorized', 403);
  }
  const settings = [rawMaterialSettings, rawModuleSettings, course.practiceSettings];
  const enabledEntry = settings.find(
    (s) => isRow(s) && s.enabled !== undefined && s.enabled !== 'default',
  );
  if (isRow(enabledEntry) && enabledEntry.enabled !== true) {
    throw new ListeningDeliveryWorkerError('course_practice_disabled', 403);
  }
  const maxEntry = settings.find(
    (s) => isRow(s) && s.maxAttempts !== undefined && s.maxAttempts !== 'default',
  );
  const rawMax = isRow(maxEntry) ? maxEntry.maxAttempts : null;
  const maxAttempts = rawMax === null || rawMax === undefined ? null : Number(rawMax);
  if (maxAttempts !== null && (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1)) {
    throw new ListeningDeliveryWorkerError('listening_v2_course_settings_invalid', 500);
  }
  return { course, courseOwnerId: course.ownerId, enrollmentId: matchedEnrollment[0], maxAttempts };
}

export async function assertCourseMaxAttemptsAvailable(input: {
  readonly read: (path: string, query?: FirebaseRtdbQuery) => Promise<unknown>;
  readonly studentId: string;
  readonly materialId: string;
  readonly maxAttempts: number | null;
}): Promise<void> {
  if (input.maxAttempts === null) return;
  const results = await input.read('test_results', {
    orderBy: 'studentId',
    equalTo: input.studentId,
  });
  if (
    isRow(results) &&
    Object.values(results).filter(
      (entry) =>
        isRow(entry) &&
        entry.studentId === input.studentId &&
        entry.testId === input.materialId,
    ).length >= input.maxAttempts
  ) {
    throw new ListeningDeliveryWorkerError('listening_v2_max_attempts_reached', 409);
  }
}
