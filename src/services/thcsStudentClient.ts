import { getAuth } from 'firebase/auth';
import { resolveUploadSignerWorkerOrigin } from './homeworkAssignmentClient';
import type { THCSTest } from '../types/thcs-test.types';
import type {
  ThcsStudentReadWireResponse,
  ThcsStudentSubmitWireResponse,
} from '../../shared/integrity/homeworkWireContracts';

export type ThcsStudentReadResponse = ThcsStudentReadWireResponse;
export type ThcsStudentSubmitResponse = ThcsStudentSubmitWireResponse;

export type ThcsStudentReadMode =
  | 'homework'
  | 'course_material'
  | 'self_study'
  | 'live_session'
  | 'course_summary'
  | 'source_review';

export interface ThcsStudentRequestOptions {
  readonly workerOrigin?: string;
  readonly fetchImpl?: typeof fetch;
  readonly getIdToken?: () => Promise<string>;
  readonly signal?: AbortSignal;
}

export interface ThcsCourseSummaryEntry {
  readonly id: string;
  readonly title: string;
  readonly duration: number;
  readonly sectionCount: number;
  readonly questionCount: number;
  readonly hasExternalAudio: boolean;
  readonly externalAudioVersionId: string | null;
}

export class ThcsStudentClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ThcsStudentClientError';
  }
}

const COURSE_SUMMARY_CHUNK_SIZE = 20;

async function postThcsWorker(
  endpoint: '/api/thcs/student/read' | '/api/thcs/student/submit',
  body: Record<string, unknown>,
  options: ThcsStudentRequestOptions = {},
): Promise<Record<string, unknown>> {
  let token: string;
  if (options.getIdToken) {
    token = await options.getIdToken();
  } else {
    const user = getAuth().currentUser;
    if (!user) {
      throw new ThcsStudentClientError(401, 'unauthenticated', 'Sign in to continue.');
    }
    token = await user.getIdToken();
  }
  const origin = (options.workerOrigin ?? resolveUploadSignerWorkerOrigin()).replace(/\/+$/u, '');
  const response = await (options.fetchImpl ?? fetch)(`${origin}${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
    signal: options.signal,
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof payload.error === 'string'
      ? payload.error
      : typeof payload.code === 'string'
        ? payload.code
        : 'thcs_student_request_failed';
    const message = typeof payload.message === 'string' ? payload.message : 'THCS request failed.';
    throw new ThcsStudentClientError(response.status, code, message);
  }
  return payload;
}

export async function readThcsStudentTest(
  input: {
    readonly mode: 'homework' | 'course_material' | 'self_study' | 'live_session';
    readonly testId: string;
    readonly homeworkId?: string;
    readonly attemptId?: string;
    readonly courseId?: string;
    readonly moduleId?: string;
    readonly sessionCode?: string;
  },
  options: ThcsStudentRequestOptions = {},
): Promise<ThcsStudentReadResponse> {
  const payload = await postThcsWorker('/api/thcs/student/read', {
    mode: input.mode,
    testId: input.testId,
    ...(input.homeworkId ? { homeworkId: input.homeworkId } : {}),
    ...(input.attemptId ? { attemptId: input.attemptId } : {}),
    ...(input.courseId ? { courseId: input.courseId } : {}),
    ...(input.moduleId ? { moduleId: input.moduleId } : {}),
    ...(input.sessionCode ? { sessionCode: input.sessionCode } : {}),
  }, options);

  const doc = payload.document as THCSTest | undefined;
  if (!doc || typeof doc !== 'object') {
    throw new ThcsStudentClientError(502, 'invalid_thcs_document', 'THCS test payload is invalid.');
  }
  return {
    document: doc,
    serverShuffled: payload.serverShuffled === true,
    shuffleSeed: typeof payload.shuffleSeed === 'string' ? payload.shuffleSeed : '',
    ...(typeof payload.versionId === 'string' ? { versionId: payload.versionId } : {}),
  };
}

/**
 * Fetches key-free THCS metadata summaries for enrolled course materials.
 * Automatically chunks requests into <= 20 testIds to stay within Cloudflare Free subrequest limits.
 */
export async function readThcsCourseSummaries(
  input: { readonly courseId: string; readonly testIds: readonly string[] },
  options: ThcsStudentRequestOptions = {},
): Promise<Record<string, ThcsCourseSummaryEntry>> {
  const uniqueIds = [...new Set(input.testIds.filter((id) => typeof id === 'string' && id.trim().length > 0))];
  if (uniqueIds.length === 0) return {};

  const merged: Record<string, ThcsCourseSummaryEntry> = {};
  for (let i = 0; i < uniqueIds.length; i += COURSE_SUMMARY_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + COURSE_SUMMARY_CHUNK_SIZE);
    const payload = await postThcsWorker('/api/thcs/student/read', {
      mode: 'course_summary',
      courseId: input.courseId,
      testIds: chunk,
    }, options);
    const summaries = payload.summaries && typeof payload.summaries === 'object'
      ? (payload.summaries as Record<string, ThcsCourseSummaryEntry>)
      : {};
    Object.assign(merged, summaries);
  }
  return merged;
}

export async function readThcsSourceReview(
  resultId: string,
  options: ThcsStudentRequestOptions = {},
): Promise<THCSTest | null> {
  const payload = await postThcsWorker('/api/thcs/student/read', {
    mode: 'source_review',
    resultId,
  }, options);
  const source = payload.source as THCSTest | undefined;
  return source && typeof source === 'object' ? source : null;
}

export async function submitThcsStudentAttempt(
  input: {
    readonly mode: 'homework' | 'course_material' | 'self_study' | 'live_session';
    readonly testId: string;
    readonly answers: Record<string, string | string[]>;
    readonly timeElapsed: number;
    readonly operationId: string;
    readonly homeworkId?: string;
    readonly attemptId?: string;
    readonly courseId?: string;
    readonly moduleId?: string;
    readonly courseName?: string;
    readonly sessionCode?: string;
    readonly inlineBatch?: Record<string, unknown>;
  },
  options: ThcsStudentRequestOptions = {},
): Promise<ThcsStudentSubmitResponse> {
  const payload = await postThcsWorker('/api/thcs/student/submit', {
    mode: input.mode,
    testId: input.testId,
    answers: input.answers,
    timeElapsed: input.timeElapsed,
    operationId: input.operationId,
    ...(input.homeworkId ? { homeworkId: input.homeworkId } : {}),
    ...(input.attemptId ? { attemptId: input.attemptId } : {}),
    ...(input.courseId ? { courseId: input.courseId } : {}),
    ...(input.moduleId ? { moduleId: input.moduleId } : {}),
    ...(input.courseName ? { courseName: input.courseName } : {}),
    ...(input.sessionCode ? { sessionCode: input.sessionCode } : {}),
    ...(input.inlineBatch ? { inlineBatch: input.inlineBatch } : {}),
  }, options);

  const resultId = typeof payload.resultId === 'string' ? payload.resultId : '';
  if (!resultId) {
    throw new ThcsStudentClientError(502, 'invalid_thcs_submit_response', 'THCS submission returned no result ID.');
  }

  return {
    resultId,
    ...(typeof payload.attemptId === 'string' ? { attemptId: payload.attemptId } : {}),
    replayed: payload.replayed === true,
    totalScore: typeof payload.totalScore === 'number' ? payload.totalScore : 0,
    maxScore: typeof payload.maxScore === 'number' ? payload.maxScore : 0,
    percentage: typeof payload.percentage === 'number' ? payload.percentage : 0,
    scaledScore: typeof payload.scaledScore === 'number' ? payload.scaledScore : 0,
    pendingWritingCount: typeof payload.pendingWritingCount === 'number' ? payload.pendingWritingCount : 0,
    gradingStatus: payload.gradingStatus === 'auto-graded' ? 'auto-graded' : 'fully-graded',
    questionCorrectMap: payload.questionCorrectMap && typeof payload.questionCorrectMap === 'object'
      ? (payload.questionCorrectMap as Record<string, boolean>)
      : {},
  };
}
