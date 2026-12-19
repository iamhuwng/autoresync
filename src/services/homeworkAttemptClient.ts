import { getAuth } from 'firebase/auth';
import { isV2AttemptId } from '../../shared/integrity/homeworkWireContracts';
import { resolveUploadSignerWorkerOrigin } from './homeworkAssignmentClient';

export { isV2AttemptId };

export type HomeworkAttemptMode = 'open' | 'monitored';

export interface HomeworkAttemptStartInput {
  readonly homeworkId: string;
  readonly operationId: string;
}

export interface HomeworkAttemptStartResult {
  readonly attemptId: string;
  readonly mode: HomeworkAttemptMode;
  readonly expireAt?: number;
  readonly guardFlags: Readonly<{
    pastePrevention: boolean;
    copyOutDetection: boolean;
    bulkInputDetection: boolean;
  }>;
  readonly shuffleSeed?: string;
  readonly attemptToken?: string;
  readonly legacyAttempt?: boolean;
  readonly resumed?: boolean;
}

export type HomeworkSkillSubmit = 'reading-v2' | 'writing' | 'thcs';

export interface HomeworkSkillSubmitInput {
  readonly skill: HomeworkSkillSubmit;
  readonly attemptId: string;
  readonly homeworkId: string;
  readonly testId: string;
  readonly payload: Record<string, unknown>;
}

export interface HomeworkSkillSubmitResult {
  readonly resultId: string;
  readonly attemptId: string;
  readonly replayed?: boolean;
  readonly [key: string]: unknown;
}

export interface HomeworkAttemptResetResult {
  readonly eventId: string;
  readonly notificationEligible: boolean;
  readonly submissionsDeleted: number;
  readonly resultsDeleted: number;
  readonly resultCleanupComplete: boolean;
}

export class HomeworkAttemptWorkerError extends Error {
  constructor(readonly status: number, readonly reasonCode: string, message: string) {
    super(message);
    this.name = 'HomeworkAttemptWorkerError';
  }
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export const homeworkServerAuthorityEnabled = (): boolean =>
  import.meta.env.VITE_HOMEWORK_SERVER_AUTHORITY === 'enabled';

const endpointForSkill = (skill: HomeworkSkillSubmit): string => {
  switch (skill) {
    case 'reading-v2': return '/api/homework/reading-v2/submit';
    case 'writing': return '/api/homework/writing/submit';
    case 'thcs': return '/api/thcs/student/submit';
  }
};

function assertAttemptId(value: string): void {
  if (!isV2AttemptId(value)) {
    throw new HomeworkAttemptWorkerError(400, 'INVALID_ATTEMPT_REQUEST', 'Invalid homework attempt.');
  }
}

export interface WorkerRequestOptions {
  workerOrigin?: string;
  fetchImpl?: typeof fetch;
  getIdToken?: () => Promise<string>;
}

async function workerRequest(
  endpoint: string,
  body: Record<string, unknown>,
  options: WorkerRequestOptions = {},
): Promise<Record<string, unknown>> {
  const user = getAuth().currentUser;
  if (!user && !options.getIdToken) {
    throw new HomeworkAttemptWorkerError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  }
  const token = await (options.getIdToken ?? (() => user!.getIdToken()))();
  const origin = (options.workerOrigin ?? resolveUploadSignerWorkerOrigin()).replace(/\/+$/u, '');
  const response = await (options.fetchImpl ?? fetch)(`${origin}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new HomeworkAttemptWorkerError(
      response.status,
      typeof payload.error === 'string'
        ? payload.error
        : typeof payload.reasonCode === 'string'
          ? payload.reasonCode
          : 'HOMEWORK_WORKER_REQUEST_FAILED',
      typeof payload.message === 'string' ? payload.message : 'Homework request failed.',
    );
  }
  return payload;
}

export async function startHomeworkAttempt(
  input: HomeworkAttemptStartInput,
  options: WorkerRequestOptions = {},
): Promise<HomeworkAttemptStartResult> {
  if (!ID_PATTERN.test(input.homeworkId) || !UUID_PATTERN.test(input.operationId)) {
    throw new HomeworkAttemptWorkerError(400, 'INVALID_HOMEWORK_REQUEST', 'Invalid homework attempt start request.');
  }
  const payload = await workerRequest('/api/homework/attempts/start', {
    homeworkId: input.homeworkId,
    operationId: input.operationId,
  }, options);
  const attemptId = typeof payload.attemptId === 'string' ? payload.attemptId : '';
  const legacyAttempt = payload.legacyAttempt === true;
  if (!legacyAttempt) {
    assertAttemptId(attemptId);
  } else if (!ID_PATTERN.test(attemptId)) {
    throw new HomeworkAttemptWorkerError(400, 'INVALID_ATTEMPT_REQUEST', 'Invalid legacy homework attempt.');
  }
  const mode: HomeworkAttemptMode = payload.mode === 'monitored' ? 'monitored' : 'open';
  const rawFlags = payload.guardFlags && typeof payload.guardFlags === 'object'
    ? payload.guardFlags as Record<string, unknown>
    : {};
  return {
    attemptId,
    mode,
    ...(typeof payload.expireAt === 'number' ? { expireAt: payload.expireAt } : {}),
    guardFlags: {
      pastePrevention: rawFlags.pastePrevention === true,
      copyOutDetection: rawFlags.copyOutDetection === true,
      bulkInputDetection: rawFlags.bulkInputDetection === true,
    },
    ...(typeof payload.shuffleSeed === 'string' ? { shuffleSeed: payload.shuffleSeed } : {}),
    ...(typeof payload.attemptToken === 'string' ? { attemptToken: payload.attemptToken } : {}),
    ...(legacyAttempt ? { legacyAttempt: true } : {}),
    ...(payload.resumed === true ? { resumed: true } : {}),
  };
}

export async function submitHomeworkSkillAttempt(
  input: HomeworkSkillSubmitInput,
  options: WorkerRequestOptions = {},
): Promise<HomeworkSkillSubmitResult> {
  assertAttemptId(input.attemptId);
  if (!ID_PATTERN.test(input.homeworkId) || !ID_PATTERN.test(input.testId)) {
    throw new HomeworkAttemptWorkerError(400, 'INVALID_HOMEWORK_REQUEST', 'Invalid homework submission.');
  }
  const payload = await workerRequest(endpointForSkill(input.skill), {
    ...input.payload,
    attemptId: input.attemptId,
    homeworkId: input.homeworkId,
    testId: input.testId,
  }, options);
  const resultId = typeof payload.resultId === 'string' ? payload.resultId : '';
  if (!resultId) {
    throw new HomeworkAttemptWorkerError(502, 'INVALID_HOMEWORK_RESPONSE', 'Homework submission returned no result ID.');
  }
  return {
    ...payload,
    resultId,
    attemptId: typeof payload.attemptId === 'string' ? payload.attemptId : input.attemptId,
    ...(typeof payload.replayed === 'boolean' ? { replayed: payload.replayed } : {}),
  };
}

export async function resetHomeworkAttempt(
  input: { readonly homeworkId: string; readonly studentId: string },
  options: WorkerRequestOptions = {},
): Promise<HomeworkAttemptResetResult> {
  if (!ID_PATTERN.test(input.homeworkId) || !ID_PATTERN.test(input.studentId)) {
    throw new HomeworkAttemptWorkerError(400, 'INVALID_RESET_REQUEST', 'Invalid reset request.');
  }
  const payload = await workerRequest('/api/homework/attempts/reset', {
    homeworkId: input.homeworkId,
    studentId: input.studentId,
  }, options);
  return {
    eventId: typeof payload.eventId === 'string' ? payload.eventId : '',
    notificationEligible: payload.notificationEligible === true,
    submissionsDeleted: typeof payload.submissionsDeleted === 'number' ? payload.submissionsDeleted : 0,
    resultsDeleted: typeof payload.resultsDeleted === 'number' ? payload.resultsDeleted : 0,
    resultCleanupComplete: payload.resultCleanupComplete !== false,
  };
}

export async function purgeStudentIntegrityRecords(
  input: { readonly targetUid: string; readonly cursor?: string; readonly forceEarlyDelete?: boolean },
  options: WorkerRequestOptions = {},
): Promise<{ readonly cursor?: string; readonly hasMore: boolean; readonly deleted: number }> {
  if (!ID_PATTERN.test(input.targetUid)) {
    throw new HomeworkAttemptWorkerError(400, 'INVALID_PURGE_REQUEST', 'Invalid student UID.');
  }
  const payload = await workerRequest('/api/account/purge-student-integrity', {
    targetUid: input.targetUid,
    ...(input.cursor ? { cursor: input.cursor } : {}),
    ...(input.forceEarlyDelete === true ? { forceEarlyDelete: true } : {}),
  }, options);
  return {
    ...(typeof payload.cursor === 'string' ? { cursor: payload.cursor } : {}),
    hasMore: payload.hasMore === true,
    deleted: typeof payload.deleted === 'number' ? payload.deleted : 0,
  };
}
