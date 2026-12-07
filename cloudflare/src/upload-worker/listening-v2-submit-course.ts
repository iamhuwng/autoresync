import { ListeningDeliveryWorkerError } from './listening-delivery.ts';
import {
  assertCourseMaxAttemptsAvailable,
  assertCurrentCourseAccessForPin,
  COURSE_SESSION_RELOAD_CODE,
  COURSE_SESSION_RELOAD_MESSAGE,
} from './listening-v2-course-start.ts';
import { buildIndexUpdates } from './listening-v2-submit-result.ts';
import {
  fail,
  isRecord,
  type Data,
  type ListeningV2SubmitRepository,
  type ListeningV2SubmitRequest,
} from './listening-v2-submit-contract.ts';

export function assertMatchingResultRecord(
  result: unknown,
  resultId: string,
  studentId: string,
  request: ListeningV2SubmitRequest,
): Data {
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
  return result as Data;
}

export async function persistM4CoursePlacementResult({
  repository,
  request,
  resultId,
  studentId,
  proposed,
  now,
}: {
  repository: ListeningV2SubmitRepository;
  request: ListeningV2SubmitRequest;
  resultId: string;
  studentId: string;
  proposed: Data;
  now: number;
}): Promise<Data> {
  const placementId = request.placementId!;
  const claimPath = `listening_v2/course_draft_claims/${placementId}/${studentId}/${request.operationId}`;

  const resolveExistingClaim = async (): Promise<Data | null> => {
    const existingClaim = await repository.read(claimPath);
    if (!isRecord(existingClaim)) return null;
    if (existingClaim.kind === 'm5_attached') {
      fail(COURSE_SESSION_RELOAD_CODE, 409, COURSE_SESSION_RELOAD_MESSAGE);
    }
    if (existingClaim.kind === 'm4_submitted' && typeof existingClaim.resultId === 'string') {
      const replayed = await repository.read(`test_results/${existingClaim.resultId}`);
      return assertMatchingResultRecord(replayed, existingClaim.resultId, studentId, request);
    }
    fail('listening_v2_result_conflict', 409);
  };

  const preClaimed = await resolveExistingClaim();
  if (preClaimed) return preClaimed;

  const updates: Record<string, unknown> = {
    [`test_results/${resultId}`]: proposed,
    ...buildIndexUpdates(proposed),
    [claimPath]: {
      kind: 'm4_submitted',
      resultId,
      versionId: request.versionId,
      submittedAt: now,
    },
  };

  try {
    if (!repository.commitCourseM4Submit) {
      fail('listening_v2_course_m4_commit_unavailable', 503);
    }
    await repository.commitCourseM4Submit({
      studentId,
      placementId,
      draftSubmissionId: request.operationId,
      resultId,
      updates,
    });
    return proposed;
  } catch (error) {
    if (error instanceof ListeningDeliveryWorkerError) throw error;
    const recovered = await resolveExistingClaim();
    if (recovered) return recovered;
    throw error;
  }
}

export async function resolveM4CommittedReceiptBeforeAuth(
  repository: ListeningV2SubmitRepository,
  request: ListeningV2SubmitRequest,
  studentId: string,
  resultId: string,
): Promise<Data | null> {
  if (request.mode !== 'course_material' || request.courseAttemptId || !request.placementId) {
    return null;
  }
  const claimPath = `listening_v2/course_draft_claims/${request.placementId}/${studentId}/${request.operationId}`;
  const existingClaim = await repository.read(claimPath);
  if (isRecord(existingClaim)) {
    if (existingClaim.kind === 'm5_attached') {
      fail(COURSE_SESSION_RELOAD_CODE, 409, COURSE_SESSION_RELOAD_MESSAGE);
    }
    if (existingClaim.kind === 'm4_submitted' && typeof existingClaim.resultId === 'string') {
      const replayed = await repository.read(`test_results/${existingClaim.resultId}`);
      return assertMatchingResultRecord(replayed, existingClaim.resultId, studentId, request);
    }
  }
  const existingResult = await repository.read(`test_results/${resultId}`);
  if (existingResult) {
    return assertMatchingResultRecord(existingResult, resultId, studentId, request);
  }
  return null;
}

export async function resolveM5CoursePinForSubmit(
  repository: ListeningV2SubmitRepository,
  request: ListeningV2SubmitRequest,
  studentId: string,
  resultId: string,
  now: number,
): Promise<{
  readonly replayResult?: Data;
  readonly pin?: Data;
  readonly course?: Data;
  readonly enrollmentId?: string;
}> {
  const placementId = request.placementId!;
  const attemptId = request.courseAttemptId!;
  const pinPath = `listening_v2/course_attempt_pins/${placementId}/${studentId}/${attemptId}`;
  const [pin, activeLock] = await Promise.all([
    repository.read(pinPath),
    repository.read(`listening_v2/course_active_attempts/${placementId}/${studentId}`),
  ]);
  if (
    !isRecord(pin) ||
    pin.attemptId !== attemptId ||
    pin.placementId !== placementId ||
    pin.courseId !== request.courseId ||
    pin.moduleId !== request.moduleId ||
    pin.materialId !== request.testId ||
    pin.versionId !== request.versionId
  ) {
    fail('listening_v2_course_not_authorized', 403);
  }
  if (pin.status === 'completed' && pin.resultId === resultId) {
    const existing = await repository.read(`test_results/${resultId}`);
    return { replayResult: assertMatchingResultRecord(existing, resultId, studentId, request) };
  }
  const tryReplayCompletedPin = async (): Promise<Data | null> => {
    const latestPin = await repository.read(pinPath);
    if (isRecord(latestPin) && latestPin.status === 'completed' && latestPin.resultId === resultId) {
      const existing = await repository.read(`test_results/${resultId}`);
      return assertMatchingResultRecord(existing, resultId, studentId, request);
    }
    return null;
  };
  if (pin.status !== 'in_progress' || !isRecord(activeLock) || activeLock.attemptId !== attemptId) {
    const replayed = await tryReplayCompletedPin();
    if (replayed) return { replayResult: replayed };
    fail('listening_v2_course_not_authorized', 403);
  }
  const { course, enrollmentId, maxAttempts } = await assertCurrentCourseAccessForPin({
    read: repository.read,
    courseId: request.courseId!,
    moduleId: request.moduleId!,
    materialId: request.testId,
    studentId,
    now,
  });
  try {
    await assertCourseMaxAttemptsAvailable({
      read: repository.read,
      studentId,
      materialId: request.testId,
      maxAttempts,
    });
  } catch (err) {
    if (err instanceof ListeningDeliveryWorkerError && err.code === 'listening_v2_max_attempts_reached') {
      const replayed = await tryReplayCompletedPin();
      if (replayed) return { replayResult: replayed };
    }
    throw err;
  }
  return { pin, course, enrollmentId };
}

export async function persistM5CourseAttemptResult({
  repository,
  request,
  resultId,
  studentId,
  enrollmentId,
  pin,
  proposed,
  now,
}: {
  repository: ListeningV2SubmitRepository;
  request: ListeningV2SubmitRequest;
  resultId: string;
  studentId: string;
  enrollmentId: string;
  pin: Data;
  proposed: Data;
  now: number;
}): Promise<Data> {
  const placementId = request.placementId!;
  const attemptId = request.courseAttemptId!;
  const pinPath = `listening_v2/course_attempt_pins/${placementId}/${studentId}/${attemptId}`;
  const updates: Record<string, unknown> = {
    [`test_results/${resultId}`]: proposed,
    ...buildIndexUpdates(proposed),
    [pinPath]: {
      ...pin,
      status: 'completed',
      resultId,
      completedAt: now,
    },
    [`listening_v2/course_active_attempts/${placementId}/${studentId}`]: null,
  };

  try {
    if (!repository.commitCourseM5Submit) {
      fail('listening_v2_course_m5_commit_unavailable', 503);
    }
    await repository.commitCourseM5Submit({
      studentId,
      placementId,
      attemptId,
      resultId,
      enrollmentId,
      updates,
    });
    return proposed;
  } catch (error) {
    if (error instanceof ListeningDeliveryWorkerError) throw error;
    const [latestPin, existingResult] = await Promise.all([
      repository.read(pinPath),
      repository.read(`test_results/${resultId}`),
    ]);
    if (
      isRecord(latestPin) &&
      latestPin.status === 'completed' &&
      latestPin.resultId === resultId &&
      existingResult
    ) {
      return assertMatchingResultRecord(existingResult, resultId, studentId, request);
    }
    throw error;
  }
}
