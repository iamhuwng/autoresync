import { getAuth } from 'firebase/auth';
import type { WritingTimelinePoint } from '../../shared/integrity/assessmentIntegrity.types';
import { resolveUploadSignerWorkerOrigin } from './homeworkAssignmentClient';

export interface IntegrityBatchUploadEvent {
  readonly type:
    | 'blocked_paste'
    | 'blocked_drop'
    | 'bulk_input_detected'
    | 'blocked_copy_out'
    | 'exit_started'
    | 'exit_ended'
    | 'session_resume';
  readonly at: number;
  readonly durationMs?: number;
  readonly duringAudio?: boolean;
  readonly clientId?: string;
}

export interface IntegrityBatchUploadInput {
  readonly attemptId: string;
  readonly batchId: string;
  readonly clientId: string;
  readonly seq: number;
  readonly events: readonly IntegrityBatchUploadEvent[];
  readonly writingPoints?: readonly WritingTimelinePoint[];
  readonly chainHash: string;
  readonly attemptToken?: string;
  readonly keepalive?: boolean;
}

export interface IntegrityBatchUploadResult {
  readonly ok: boolean;
  readonly status: number;
  readonly sealed?: boolean;
  readonly acceptedBatchIds?: readonly string[];
  readonly telemetryIncomplete?: boolean;
  readonly attemptToken?: string;
}

export interface IntegrityBatchClientOptions {
  readonly workerOrigin?: string;
  readonly fetchImpl?: typeof fetch;
  readonly getIdToken?: () => Promise<string | null>;
}

export async function uploadIntegrityBatch(
  input: IntegrityBatchUploadInput,
  options: IntegrityBatchClientOptions = {},
): Promise<IntegrityBatchUploadResult> {
  const origin = (options.workerOrigin ?? resolveUploadSignerWorkerOrigin()).replace(/\/+$/u, '');
  const endpoint = `${origin}/api/homework/integrity/batch`;
  const fetchImpl = options.fetchImpl ?? fetch;

  const user = getAuth().currentUser;
  const idToken = options.getIdToken
    ? await options.getIdToken()
    : user
      ? await user.getIdToken().catch(() => null)
      : null;

  const basePayload = {
    attemptId: input.attemptId,
    batchId: input.batchId,
    clientId: input.clientId,
    seq: input.seq,
    events: input.events,
    ...(input.writingPoints && input.writingPoints.length > 0 ? { writingPoints: input.writingPoints } : {}),
    chainHash: input.chainHash,
  };

  let response: Response;
  if (idToken) {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      keepalive: input.keepalive === true,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(basePayload),
    });
  } else if (input.attemptToken) {
    // Beacon / pagehide fallback without Firebase bearer token (pre-line-292 text/plain route)
    response = await fetchImpl(endpoint, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ ...basePayload, attemptToken: input.attemptToken }),
    });
  } else {
    return { ok: false, status: 401 };
  }

  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      sealed: response.status === 409 && body.error === 'ATTEMPT_SEALED',
    };
  }
  return {
    ok: true,
    status: response.status,
    acceptedBatchIds: Array.isArray(body.acceptedBatchIds)
      ? body.acceptedBatchIds.filter((v): v is string => typeof v === 'string')
      : undefined,
    telemetryIncomplete: body.telemetryIncomplete === true,
    attemptToken: typeof body.attemptToken === 'string' ? body.attemptToken : undefined,
  };
}
