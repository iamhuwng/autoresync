import type { ListeningV2RawAnswers } from '../../../src/services/listening-v2/listeningV2Grading.service.ts';
import type { ListeningV2Document } from '../../../src/types/listeningV2.types.ts';
import type { FirebaseRtdbQuery } from './listening-authoring/rtdb.ts';
import { ListeningDeliveryWorkerError } from './listening-delivery.ts';

export type Data = Record<string, any>;
export type ListeningV2SubmitMode = 'homework' | 'self_study' | 'course_material';

export interface ListeningV2SubmitRequest {
  readonly mode: ListeningV2SubmitMode;
  readonly testId: string;
  readonly versionId: string;
  readonly operationId: string;
  readonly answers?: ListeningV2RawAnswers;
  readonly homeworkId?: string;
  readonly submissionId?: string;
  readonly courseId?: string;
  readonly moduleId?: string;
  readonly placementId?: string;
  readonly courseAttemptId?: string;
  readonly timeElapsed?: number;
  readonly integrity?: Data;
  readonly attemptsNullified?: boolean;
}

export interface ListeningV2CourseM4SubmitCommitInput {
  readonly studentId: string;
  readonly placementId: string;
  readonly draftSubmissionId: string;
  readonly resultId: string;
  readonly updates: Readonly<Record<string, unknown>>;
}

export interface ListeningV2CourseM5SubmitCommitInput {
  readonly studentId: string;
  readonly placementId: string;
  readonly attemptId: string;
  readonly resultId: string;
  readonly enrollmentId: string;
  readonly updates: Readonly<Record<string, unknown>>;
}

export interface ListeningV2SubmitRepository {
  read(path: string, query?: FirebaseRtdbQuery): Promise<any>;
  readWithEtag(path: string): Promise<{ data: any; etag: string }>;
  createIfUnchanged(path: string, value: unknown, etag: string): Promise<boolean>;
  update(updates: Record<string, unknown>): Promise<void>;
  commitCourseM4Submit?(input: ListeningV2CourseM4SubmitCommitInput): Promise<void>;
  commitCourseM5Submit?(input: ListeningV2CourseM5SubmitCommitInput): Promise<void>;
  completeHomework(input: {
    request: ListeningV2SubmitRequest;
    result: Data;
    homework: Data;
  }): Promise<void>;
  markHomeworkProjectionComplete?(submissionId: string): Promise<void>;
}

export interface PublishedVersionRecord {
  readonly versionId: string;
  readonly versionNumber: number;
  readonly testId: string;
  readonly ownerId: string;
  readonly publishedAt: number;
  readonly document: ListeningV2Document;
}

export const isRecord = (value: unknown): value is Data =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const fail = (code: string, status = 403, message?: string): never => {
  throw new ListeningDeliveryWorkerError(code, status, message);
};

export const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const MAX_INTEGRITY_BYTES = 64 * 1024;
const ILLEGAL_RTDB_KEY_CHARS = /[.#$\[\]\/\u0000-\u001f\u007f]/gu;

export const assertSafeKey = (value: unknown, field: string): string => {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 256 ||
    /[.#$\[\]\/\u0000-\u001f\u007f]/u.test(value)
  ) {
    fail(`listening_v2_${field}_invalid`, 400);
  }
  return value as string;
};

function sanitizeRtdbKeysDeep(value: unknown, depth = 0): unknown {
  if (depth > 8) return null;
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 500).map((entry) => sanitizeRtdbKeysDeep(entry, depth + 1));
  }
  if (isRecord(value)) {
    const out: Data = {};
    for (const [rawKey, entry] of Object.entries(value)) {
      const safeKey = rawKey.replace(ILLEGAL_RTDB_KEY_CHARS, '_').slice(0, 128);
      if (!safeKey) continue;
      out[safeKey] = sanitizeRtdbKeysDeep(entry, depth + 1);
    }
    return out;
  }
  return null;
}

function sanitizeIntegrity(raw: unknown): Data | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) fail('listening_v2_integrity_invalid', 400);
  const sanitized = sanitizeRtdbKeysDeep(raw) as Data;
  const bytes = new TextEncoder().encode(JSON.stringify(sanitized)).byteLength;
  if (bytes > MAX_INTEGRITY_BYTES) {
    fail('listening_v2_integrity_too_large', 400);
  }
  return sanitized;
}

export async function parseJsonBody(request: Request): Promise<Data> {
  if (!request.headers.get('Content-Type')?.toLowerCase().includes('application/json')) {
    fail('listening_v2_json_required', 400);
  }
  if (Number(request.headers.get('Content-Length')) > 512 * 1024) {
    fail('listening_v2_payload_too_large', 413);
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 512 * 1024) {
    fail('listening_v2_payload_too_large', 413);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail('listening_v2_invalid_json', 400);
  }
  if (!isRecord(parsed)) fail('listening_v2_request_invalid', 400);
  return parsed as Data;
}

export function parseSubmitRequest(value: Data): ListeningV2SubmitRequest {
  const allowed = [
    'mode',
    'testId',
    'versionId',
    'operationId',
    'answers',
    'homeworkId',
    'submissionId',
    'courseId',
    'moduleId',
    'placementId',
    'courseAttemptId',
    'timeElapsed',
    'integrity',
    'attemptsNullified',
  ];
  if (Object.keys(value).some((field) => !allowed.includes(field))) {
    fail('listening_v2_browser_authority', 400);
  }
  if (value.mode === 'live') {
    fail('listening_v2_live_not_supported', 400);
  }
  if (!['homework', 'self_study', 'course_material'].includes(value.mode)) {
    fail('listening_v2_mode_invalid', 400);
  }

  for (const field of ['testId', 'versionId', 'operationId']) {
    assertSafeKey(value[field], field);
  }
  for (const field of ['homeworkId', 'submissionId', 'courseId', 'moduleId', 'placementId', 'courseAttemptId']) {
    if (value[field] !== undefined) assertSafeKey(value[field], field);
  }

  if (value.mode === 'homework') {
    assertSafeKey(value.homeworkId, 'homeworkId');
    assertSafeKey(value.submissionId, 'submissionId');
    if (value.courseId || value.moduleId || value.placementId || value.courseAttemptId) fail('listening_v2_scope_invalid', 400);
  } else if (value.mode === 'course_material') {
    assertSafeKey(value.courseId, 'courseId');
    assertSafeKey(value.moduleId, 'moduleId');
    if (value.homeworkId || value.submissionId) fail('listening_v2_scope_invalid', 400);
    if (value.courseAttemptId && !value.placementId) fail('listening_v2_scope_invalid', 400);
  } else if (value.homeworkId || value.submissionId || value.courseId || value.moduleId || value.placementId || value.courseAttemptId) {
    fail('listening_v2_scope_invalid', 400);
  }

  if (
    value.timeElapsed !== undefined &&
    (typeof value.timeElapsed !== 'number' ||
      !Number.isFinite(value.timeElapsed) ||
      value.timeElapsed < 0 ||
      value.timeElapsed > 7 * 86400)
  ) {
    fail('listening_v2_time_invalid', 400);
  }
  if (value.attemptsNullified !== undefined && typeof value.attemptsNullified !== 'boolean') {
    fail('listening_v2_integrity_invalid', 400);
  }

  const sanitizedIntegrity = sanitizeIntegrity(value.integrity);
  return {
    ...(value as ListeningV2SubmitRequest),
    ...(sanitizedIntegrity !== undefined ? { integrity: sanitizedIntegrity } : {}),
  };
}

export function sanitizeAnswers(
  rawAnswers: unknown,
  doc: ListeningV2Document,
): ListeningV2RawAnswers {
  if (rawAnswers === undefined || rawAnswers === null) return {};
  if (!isRecord(rawAnswers)) fail('listening_v2_answers_invalid', 400);

  const validInteractionIds = new Set(Object.keys(doc.interactions));
  const entries = Object.entries(rawAnswers);
  if (entries.length > validInteractionIds.size) {
    fail('listening_v2_answers_invalid', 400);
  }

  const sanitized: Record<string, string | readonly string[]> = {};
  for (const [interactionId, val] of entries) {
    if (!validInteractionIds.has(interactionId)) {
      fail('listening_v2_interaction_invalid', 400);
    }
    if (val === null || val === undefined) continue;
    if (typeof val === 'string') {
      if (val.length > 4096) fail('listening_v2_answer_invalid', 400);
      sanitized[interactionId] = val;
    } else if (Array.isArray(val)) {
      if (val.length > 20 || !val.every((entry) => typeof entry === 'string' && entry.length <= 4096)) {
        fail('listening_v2_answer_invalid', 400);
      }
      sanitized[interactionId] = val;
    } else {
      fail('listening_v2_answer_invalid', 400);
    }
  }
  return sanitized;
}

