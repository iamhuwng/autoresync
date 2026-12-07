import { getAuth } from 'firebase/auth';
import { hydrateListeningV2StudentProjection } from './listeningV2Hydration';
import { LISTENING_V2_CLIENT_VERSION } from './listeningV2CoursePlacement.service';
import type { ListeningV2StudentProjection, ListeningV2StudentPart } from './listeningV2Projection.service';

export type ListeningV2DeliveryScope = {
  testId: string;
  versionId: string;
  mode: 'homework' | 'self_study' | 'course_material' | 'teacher_preview';
  homeworkId?: string;
  submissionId?: string;
  courseId?: string;
  moduleId?: string;
  placementId?: string;
  courseAttemptId?: string;
};

export interface ListeningV2CourseStartRequest {
  readonly courseId: string;
  readonly moduleId: string;
  readonly materialId: string;
  readonly placementId?: string;
  readonly m4DraftSubmissionId?: string;
  readonly m4DraftVersionId?: string;
}

export interface ListeningV2CourseStartResponse {
  readonly projection: ListeningV2StudentProjection;
  readonly courseAttemptId: string;
  readonly placementId: string;
  readonly versionId: string;
  readonly materialKind: 'listening-v2-part' | 'listening-v2-full-test';
  readonly m4DraftAttachAllowed: boolean;
  readonly supersededDraftVersion: boolean;
}

export interface ListeningV2ResolvedAudioDescriptor {
  readonly url: string | null;
  readonly expiresAt?: number;
  readonly refreshAfter?: number;
}

export type ListeningV2ResolvedAudio = string | null | ListeningV2ResolvedAudioDescriptor;

export class ListeningV2DeliveryClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, status: number, message?: string) {
    super(message ?? 'This Listening version is unavailable for this attempt.');
    this.name = 'ListeningV2DeliveryClientError';
    this.code = code;
    this.status = status;
  }
}

async function requestDelivery(scope: ListeningV2DeliveryScope, partId?: string) {
  const base = (import.meta.env.VITE_R2_UPLOAD_WORKER_URL || import.meta.env.VITE_UPLOAD_WORKER_URL || '').replace(/\/+$/u, '');
  const user = getAuth().currentUser;
  if (!user || !base) throw new Error('Listening delivery is unavailable.');
  const response = await fetch(`${base}/api/listening-v2/delivery`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await user.getIdToken()}`,
      'Content-Type': 'application/json',
      'X-Listening-V2-Client-Version': LISTENING_V2_CLIENT_VERSION,
    },
    body: JSON.stringify({ ...scope, partId }),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof data.error === 'string' ? data.error : `http_${response.status}`;
    const message = typeof data.message === 'string' && data.message.trim()
      ? data.message
      : 'This Listening version is unavailable for this attempt.';
    throw new ListeningV2DeliveryClientError(code, response.status, message);
  }
  return data;
}

export async function startListeningV2CourseAttemptClient(
  payload: ListeningV2CourseStartRequest,
): Promise<ListeningV2CourseStartResponse> {
  const base = (import.meta.env.VITE_R2_UPLOAD_WORKER_URL || import.meta.env.VITE_UPLOAD_WORKER_URL || '').replace(/\/+$/u, '');
  const user = getAuth().currentUser;
  if (!user || !base) throw new Error('Listening delivery is unavailable.');
  const response = await fetch(`${base}/api/listening-v2/course-start`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await user.getIdToken()}`,
      'Content-Type': 'application/json',
      'X-Listening-V2-Client-Version': LISTENING_V2_CLIENT_VERSION,
    },
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof data.error === 'string' ? data.error : `http_${response.status}`;
    const message = typeof data.message === 'string' && data.message.trim()
      ? data.message
      : 'This Listening version is unavailable for this attempt.';
    throw new ListeningV2DeliveryClientError(code, response.status, message);
  }
  const projection = data.projection as ListeningV2StudentProjection | undefined;
  if (
    projection?.engine !== 'listening-v2' ||
    typeof data.courseAttemptId !== 'string' ||
    typeof data.placementId !== 'string' ||
    typeof data.versionId !== 'string' ||
    projection.versionId !== data.versionId ||
    projection.testId !== payload.materialId
  ) {
    throw new Error('The Listening Course attempt response is invalid.');
  }
  return {
    projection: hydrateListeningV2StudentProjection(projection),
    courseAttemptId: data.courseAttemptId,
    placementId: data.placementId,
    versionId: data.versionId,
    materialKind: data.materialKind === 'listening-v2-part' ? 'listening-v2-part' : 'listening-v2-full-test',
    m4DraftAttachAllowed: data.m4DraftAttachAllowed === true,
    supersededDraftVersion: data.supersededDraftVersion === true,
  };
}

export async function loadListeningV2PartProjection(scope: ListeningV2DeliveryScope) {
  const data = await requestDelivery(scope);
  const projection = data.projection as ListeningV2StudentProjection | undefined;
  if (projection?.engine !== 'listening-v2' || projection.versionId !== scope.versionId || projection.testId !== scope.testId) {
    throw new Error('The Listening projection does not match the pinned version.');
  }
  return hydrateListeningV2StudentProjection(projection);
}

export async function resolveListeningV2PartAudio(
  scope: ListeningV2DeliveryScope,
  part: ListeningV2StudentPart,
): Promise<ListeningV2ResolvedAudio> {
  if (!part.audio?.assetId) return part.audio?.streamUrl || part.audio?.audioUrl || null;
  const delivery = await requestDelivery(scope, part.partId);
  const url = typeof delivery.url === 'string' ? delivery.url : null;
  const expiresAt = typeof delivery.expiresAt === 'number' && Number.isFinite(delivery.expiresAt)
    ? delivery.expiresAt
    : undefined;
  const refreshAfter = typeof delivery.refreshAfter === 'number' && Number.isFinite(delivery.refreshAfter)
    ? delivery.refreshAfter
    : undefined;
  if (url && (expiresAt !== undefined || refreshAfter !== undefined)) {
    return { url, expiresAt, refreshAfter };
  }
  return url;
}
