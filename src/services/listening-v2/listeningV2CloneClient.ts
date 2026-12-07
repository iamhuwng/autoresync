import { getAuth } from 'firebase/auth';
import type { ListeningV2MaterialMetadata } from './listeningV2Publish.types';
import { LISTENING_V2_CLIENT_VERSION } from './listeningV2CoursePlacement.service';
import type { MaterialSummary } from '../materialCatalog/materialSummaryPort.service';

export class ListeningV2CloneClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ListeningV2CloneClientError';
  }
}

export interface CloneListeningV2PartInput {
  readonly sourcePartId: string;
  readonly sourceVersionId: string;
  readonly operationId?: string;
}

export interface CloneListeningV2PartResult {
  readonly ok: true;
  readonly replayed: boolean;
  readonly partMaterialId: string;
  readonly versionId: string;
  readonly assetId?: string;
  readonly metadata: ListeningV2MaterialMetadata;
  readonly summary: MaterialSummary | null;
}

function getWorkerBaseUrl(): string {
  return (import.meta.env.VITE_R2_UPLOAD_WORKER_URL || import.meta.env.VITE_UPLOAD_WORKER_URL || '').replace(/\/+$/u, '');
}

function createCloneOperationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `clone_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export async function clonePublicListeningV2PartViaWorker(
  input: CloneListeningV2PartInput,
): Promise<CloneListeningV2PartResult> {
  const base = getWorkerBaseUrl();
  const user = getAuth().currentUser;
  if (!base || !user) {
    throw new Error('Listening V2 clone Worker is unavailable.');
  }
  const operationId = input.operationId?.trim() || createCloneOperationId();
  const response = await fetch(`${base}/api/listening-v2/clone-part`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await user.getIdToken()}`,
      'Content-Type': 'application/json',
      'X-Listening-V2-Client-Version': LISTENING_V2_CLIENT_VERSION,
    },
    body: JSON.stringify({
      sourcePartId: input.sourcePartId,
      sourceVersionId: input.sourceVersionId,
      operationId,
    }),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || data.ok !== true) {
    const code = typeof data.error === 'string' && data.error.trim()
      ? data.error
      : 'clone_failed';
    const message = typeof data.message === 'string' && data.message.trim()
      ? data.message
      : `Could not clone Listening Part (${response.status}).`;
    throw new ListeningV2CloneClientError(response.status, code, message);
  }
  return data as unknown as CloneListeningV2PartResult;
}
