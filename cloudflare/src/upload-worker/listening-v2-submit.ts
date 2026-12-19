import { hydrateListeningV2Document } from '../../../src/services/listening-v2/listeningV2Hydration.ts';
import type { ListeningV2Document } from '../../../src/types/listeningV2.types.ts';
import { ListeningDeliveryWorkerError, authorizeListeningHomework, type ListeningDeliveryWorkerEnv } from './listening-delivery.ts';
import { readListeningCourseAccess } from './listening-course-access.ts';
import {
  COURSE_SESSION_RELOAD_CODE,
  COURSE_SESSION_RELOAD_MESSAGE,
  emitLegacyCourseTelemetry,
  isCourseAttemptPinsRequired,
} from './listening-v2-course-start.ts';
import { buildCanonicalResult, buildIndexUpdates } from './listening-v2-submit-result.ts';
import {
  assertMatchingResultRecord,
  persistM4CoursePlacementResult,
  persistM5CourseAttemptResult,
  resolveM4CommittedReceiptBeforeAuth,
  resolveM5CoursePinForSubmit,
} from './listening-v2-submit-course.ts';
import { createDefaultListeningV2SubmitRepository } from './listening-v2-submit-repository.ts';
import {
  fail,
  isRecord,
  parseJsonBody,
  parseSubmitRequest,
  sanitizeAnswers,
  type Data,
  type ListeningV2SubmitRequest,
  type ListeningV2SubmitRepository,
  type PublishedVersionRecord,
} from './listening-v2-submit-contract.ts';

export { createDefaultListeningV2SubmitRepository } from './listening-v2-submit-repository.ts';
export type { ListeningV2SubmitMode, ListeningV2SubmitRequest, ListeningV2SubmitRepository } from './listening-v2-submit-contract.ts';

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

const RELOAD_REQUIRED_CODE = COURSE_SESSION_RELOAD_CODE;
const RELOAD_REQUIRED_MESSAGE = COURSE_SESSION_RELOAD_MESSAGE;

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
  if (restoring === true || (isRecord(restoring) && (restoring.active === true || restoring.inProgress === true))) {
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
    {
      courseId: request.courseId,
      moduleId: request.moduleId,
      placementId: request.placementId,
      testId: request.testId,
      versionId: request.versionId,
    },
    studentId,
    versionOwnerId,
    now,
    { listeningV2: true },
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

async function authorizeSubmissionContext({ input, repository, request, now, studentId, ownerId, resultId, prior }: {
  input: HandlerInput; repository: ListeningV2SubmitRepository; request: ListeningV2SubmitRequest;
  now: number; studentId: string; ownerId: string; resultId: string; prior: unknown;
}) {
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
          existingResultId: isRecord(prior) ? resultId : undefined,
          existingSubmittedAt: isRecord(prior) ? prior.submittedAt : undefined,
        })
      : undefined;

  const course =
    request.mode === 'course_material' && !request.courseAttemptId
      ? await resolveCourseContext(repository, request, studentId, now, ownerId)
      : undefined;

  if (request.mode === 'course_material' && !request.courseAttemptId) {
    if (!prior && course && course.maxAttempts !== null) {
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
      meta.ownerId !== ownerId ||
      meta.latestVersionId !== request.versionId
    ) {
      fail('listening_v2_version_not_public', 403);
    }
  }
  return { homework, course };
}

async function persistResult({ repository, request, resultId, studentId, prior, proposed, homework, now }: {
  repository: ListeningV2SubmitRepository; request: ListeningV2SubmitRequest; resultId: string; studentId: string;
  prior: Awaited<ReturnType<ListeningV2SubmitRepository['readWithEtag']>>; proposed: Data; homework?: Data; now: number;
}) {
  if (request.mode === 'course_material' && request.placementId) {
    if (prior.data) {
      return assertMatchingResultRecord(prior.data, resultId, studentId, request);
    }
    return persistM4CoursePlacementResult({ repository, request, resultId, studentId, proposed, now });
  }

  let result = prior.data;
  if (!result) {
    const created = await repository.createIfUnchanged(
      `test_results/${resultId}`,
      proposed,
      prior.etag,
    );
    result = created ? proposed : await repository.read(`test_results/${resultId}`);
  }

  const verified = assertMatchingResultRecord(result, resultId, studentId, request);

  if (homework) {
    await repository.completeHomework({
      request,
      result: verified,
      homework,
    });
  }

  const updates = buildIndexUpdates(verified);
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
      ownerTeacherId: verified.teacherId,
      homeworkId: request.homeworkId,
      homeworkSubmissionId: request.submissionId,
      createdAt: verified.createdAt,
      submittedAt: verified.submittedAt,
      homeworkSubmittedAt: verified.submittedAt,
    };
  }
  await repository.update(updates);
  if (homework && request.submissionId) {
    await repository.markHomeworkProjectionComplete?.(request.submissionId).catch(() => {});
  }
  return verified;
}

async function computeSubmitResultId(
  request: ListeningV2SubmitRequest,
  studentId: string,
): Promise<string> {
  const tuple =
    request.mode === 'course_material' && request.courseAttemptId
      ? [
          request.mode,
          studentId,
          request.testId,
          request.versionId,
          request.courseId ?? '',
          request.moduleId ?? '',
          request.placementId ?? '',
          request.courseAttemptId,
        ]
      : [
          request.mode,
          studentId,
          request.testId,
          request.versionId,
          request.homeworkId ?? '',
          request.submissionId ?? '',
          request.courseId ?? '',
          request.moduleId ?? '',
          ...(request.placementId ? [request.placementId] : []),
          request.mode === 'homework' ? '' : request.operationId,
        ];
  return `lisv2_result_${await sha256Hex(JSON.stringify(tuple))}`;
}

async function executeListeningV2Submit(
  input: HandlerInput,
  repository: ListeningV2SubmitRepository,
): Promise<Data> {
  const request = parseSubmitRequest(await parseJsonBody(input.request));
  const now = input.now();
  const profile = await assertWritable(repository, input.uid);
  if (profile.role !== 'student') {
    fail('listening_v2_student_required', 403);
  }

  const studentId = input.uid;
  if (request.mode === 'course_material' && !request.courseAttemptId) {
    if (isCourseAttemptPinsRequired(input.env)) {
      fail(RELOAD_REQUIRED_CODE, 409, RELOAD_REQUIRED_MESSAGE);
    }
    emitLegacyCourseTelemetry(
      'legacy_course_submit_without_pin',
      {
        studentId,
        testId: request.testId,
        versionId: request.versionId,
        courseId: request.courseId,
        moduleId: request.moduleId,
        placementId: request.placementId ?? null,
        clientVersion: input.request.headers.get('X-Listening-V2-Client-Version') ?? 'pre-m4',
      },
      input.env,
    );
  }

  const version = await readPublishedVersion(repository, request.testId, request.versionId);
  const resultId = await computeSubmitResultId(request, studentId);

  if (request.mode === 'course_material' && request.courseAttemptId) {
    const m5 = await resolveM5CoursePinForSubmit(repository, request, studentId, resultId, now);
    if (m5.replayResult) return m5.replayResult;
    const answers = sanitizeAnswers(request.answers, version.document);
    const proposed = buildCanonicalResult({
      request,
      resultId,
      studentId,
      studentName: profile.displayName || profile.name || 'Student',
      version,
      answers,
      now,
      attemptNumber: 1,
      course: m5.course,
    });
    return persistM5CourseAttemptResult({
      repository,
      request,
      resultId,
      studentId,
      enrollmentId: m5.enrollmentId!,
      pin: m5.pin!,
      proposed,
      now,
    });
  }

  const m4Replayed = await resolveM4CommittedReceiptBeforeAuth(
    repository,
    request,
    studentId,
    resultId,
  );
  if (m4Replayed) return m4Replayed;

  const prior = await repository.readWithEtag(`test_results/${resultId}`);
  const { homework, course } = await authorizeSubmissionContext({
    input, repository, request, now, studentId, ownerId: version.ownerId, resultId, prior: prior.data,
  });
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
  return persistResult({ repository, request, resultId, studentId, prior, proposed, homework: homework?.homework, now });
}

export function createListeningV2SubmitWorkerHandlers(deps?: {
  readonly repository?: ListeningV2SubmitRepository;
}) {
  return {
    async submit(input: HandlerInput): Promise<ListeningV2WorkerResponse> {
      try {
        const repository =
          deps?.repository ?? createDefaultListeningV2SubmitRepository(input.env);
        const result = await executeListeningV2Submit(input, repository);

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
          body: {
            ok: false,
            error: safe.code,
            ...(safe.statusCode === 409 && safe.message && safe.message !== safe.code ? { message: safe.message } : {}),
          },
          init: {
            status: safe.statusCode,
            headers: { 'Cache-Control': 'private, no-store' },
          },
        };
      }
    },
  };
}
