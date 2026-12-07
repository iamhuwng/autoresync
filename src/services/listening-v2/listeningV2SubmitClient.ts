import { getAuth } from 'firebase/auth';
import { notifyCommittedEvent } from '../notificationProducerClient';
import { toast } from '../../components/modern';
import type { ListeningV2RawAnswers } from './listeningV2Grading.service';
import type { ListeningV2ReviewPayload } from './listeningV2ReviewPayload.service';
import { LISTENING_V2_CLIENT_VERSION } from './listeningV2CoursePlacement.service';

export type ListeningV2SubmitMode = 'homework' | 'self_study' | 'course_material';

export interface ListeningV2SubmitClientRequest {
  readonly mode: ListeningV2SubmitMode;
  readonly testId: string;
  readonly versionId: string;
  readonly operationId: string;
  readonly answers: ListeningV2RawAnswers;
  readonly homeworkId?: string;
  readonly submissionId?: string;
  readonly courseId?: string;
  readonly moduleId?: string;
  readonly placementId?: string;
  readonly courseAttemptId?: string;
  readonly timeElapsed?: number;
  readonly integrity?: Record<string, unknown>;
  readonly attemptsNullified?: boolean;
}

export interface ListeningV2SubmitClientResponse {
  readonly ok: true;
  readonly resultId: string;
  readonly totalScore: number;
  readonly maxScore: number;
  readonly percentage: number;
  readonly bandScore: number | null;
  readonly correct: number;
  readonly incorrect: number;
  readonly totalQuestions: number;
  readonly reviewPayload: ListeningV2ReviewPayload;
}

export class ListeningV2SubmitClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, status: number, message?: string) {
    super(message ?? `Listening V2 submit failed (${status}): ${code}`);
    this.name = 'ListeningV2SubmitClientError';
    this.code = code;
    this.status = status;
  }
}

function resolveWorkerBaseUrl(): string {
  const configured =
    (import.meta.env.VITE_R2_UPLOAD_WORKER_URL as string | undefined) ||
    (import.meta.env.VITE_UPLOAD_WORKER_URL as string | undefined) ||
    '';
  return configured.replace(/\/+$/u, '');
}

async function getFirebaseIdToken(): Promise<string> {
  const user = getAuth().currentUser;
  if (!user) {
    throw new ListeningV2SubmitClientError('unauthenticated', 401, 'You must be signed in to submit.');
  }
  return user.getIdToken();
}

export async function submitListeningV2Attempt(
  payload: ListeningV2SubmitClientRequest,
  options?: {
    readonly workerBaseUrl?: string;
    readonly getToken?: () => Promise<string>;
    readonly fetchImpl?: typeof fetch;
  },
): Promise<ListeningV2SubmitClientResponse> {
  const baseUrl = (options?.workerBaseUrl ?? resolveWorkerBaseUrl()).replace(/\/+$/u, '');
  const token = await (options?.getToken ?? getFirebaseIdToken)();
  const fetchFn = options?.fetchImpl ?? fetch;

  const response = await fetchFn(`${baseUrl}/api/listening-v2/submit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Listening-V2-Client-Version': LISTENING_V2_CLIENT_VERSION,
    },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || data.ok !== true) {
    const code = typeof data.error === 'string' ? data.error : `http_${response.status}`;
    const message = typeof data.message === 'string' && data.message.trim() ? data.message : undefined;
    throw new ListeningV2SubmitClientError(code, response.status, message);
  }

  const result = data as unknown as ListeningV2SubmitClientResponse;

  // Emit committed domain notifications (matches listeningSubmissionClient.ts contract)
  const events = [notifyCommittedEvent({ eventKind: 'result-completed', resultId: result.resultId })];
  if (payload.mode === 'homework' && payload.submissionId) {
    events.push(notifyCommittedEvent({ eventKind: 'homework-submitted', submissionId: payload.submissionId }));
  }
  void Promise.allSettled(events).then((notices) => {
    if (notices.some((notice) => notice.status === 'rejected'
      || notice.value.status === 'failed' || notice.value.status === 'unknown')) {
      toast.warning('Your Listening result was saved, but notification delivery could not be confirmed.');
    }
  });

  return result;
}
