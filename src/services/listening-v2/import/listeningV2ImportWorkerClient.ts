import { getAuth } from 'firebase/auth';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2ImportUsage } from './listeningV2Import.types';

export type ListeningV2ImportWorkerErrorCode =
  | 'restore_in_progress'
  | 'rate_limited'
  | 'ai_quota_exhausted'
  | 'ai_busy'
  | 'ai_timeout'
  | 'ai_incomplete'
  | 'ai_unavailable'
  | 'body_too_large'
  | 'invalid_request'
  | 'teacher_required'
  | 'aborted'
  | 'network_error'
  | 'worker_unconfigured';

export interface ListeningV2ImportExtractDeps {
  readonly fetchImpl?: typeof fetch;
  readonly getAuthToken?: () => Promise<string | null>;
  readonly workerBaseUrl?: string;
  readonly maxRepairAttempts?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export type WorkerExtractResult =
  | {
      readonly ok: true;
      readonly rawText: string;
      readonly model: string;
      readonly usage?: ListeningV2ImportUsage;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: ListeningV2ImportWorkerErrorCode;
      readonly message: string;
    };

export type WorkerPdfOcrResult =
  | {
      readonly ok: true;
      readonly pageNumber: number;
      readonly text: string;
      readonly model: string;
      readonly usage?: ListeningV2ImportUsage;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: ListeningV2ImportWorkerErrorCode;
      readonly message: string;
    };

/** 120 s per-call client timeout (§4.2 v3.1). Never automatically retried. */
export const DEFAULT_LISTENING_V2_EXTRACT_TIMEOUT_MS = 120_000;
export const MAX_PREVIOUS_OUTPUT_CHARS = 24_000;

function resolveWorkerBaseUrl(override?: string): string {
  const raw =
    override ?? import.meta.env?.VITE_R2_UPLOAD_WORKER_URL ?? import.meta.env?.VITE_UPLOAD_WORKER_URL ?? '';
  return String(raw).replace(/\/+$/u, '');
}

async function resolveAuthToken(override?: () => Promise<string | null>): Promise<string | null> {
  if (override) return override();
  try {
    const user = getAuth().currentUser;
    return user ? await user.getIdToken() : null;
  } catch {
    return null;
  }
}

function parseUsage(raw: unknown): ListeningV2ImportUsage | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const promptTokens = typeof obj.promptTokens === 'number' && Number.isFinite(obj.promptTokens) ? obj.promptTokens : undefined;
  const completionTokens = typeof obj.completionTokens === 'number' && Number.isFinite(obj.completionTokens) ? obj.completionTokens : undefined;
  if (promptTokens === undefined && completionTokens === undefined) return undefined;
  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
  };
}

function classifyHttpFallbackCode(status: number): ListeningV2ImportWorkerErrorCode {
  if (status === 429) return 'rate_limited';
  if (status === 504) return 'ai_timeout';
  if (status === 502) return 'ai_incomplete';
  if (status === 413) return 'body_too_large';
  if (status === 403) return 'teacher_required';
  if (status === 400) return 'invalid_request';
  return 'ai_unavailable';
}

export async function requestListeningV2ImportExtract(
  input: {
    readonly partNumber: ListeningV2PartNumber;
    readonly sourceText: string;
    readonly answerKeyText?: string;
    readonly expectedQuestions?: { readonly start: number; readonly end: number };
    readonly repairErrors?: readonly string[];
    readonly previousOutput?: string;
  },
  deps?: ListeningV2ImportExtractDeps,
): Promise<WorkerExtractResult> {
  const base = resolveWorkerBaseUrl(deps?.workerBaseUrl);
  const token = await resolveAuthToken(deps?.getAuthToken);
  if (!base || !token) {
    return {
      ok: false,
      status: 503,
      code: 'worker_unconfigured',
      message: 'In-app AI import requires an authenticated teacher session and configured Worker URL.',
    };
  }
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_LISTENING_V2_EXTRACT_TIMEOUT_MS;
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  if (deps?.signal?.aborted) {
    return { ok: false, status: 0, code: 'aborted', message: 'Extraction cancelled.' };
  }
  deps?.signal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const trimmedPrev = input.previousOutput?.trim().slice(0, MAX_PREVIOUS_OUTPUT_CHARS);
    const response = await fetchImpl(`${base}/api/listening-v2/import-extract`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        partNumber: input.partNumber,
        sourceText: input.sourceText,
        ...(input.answerKeyText?.trim() ? { answerKeyText: input.answerKeyText.trim() } : {}),
        ...(input.expectedQuestions ? { expectedQuestions: input.expectedQuestions } : {}),
        ...(input.repairErrors?.length ? { repairErrors: input.repairErrors.slice(0, 10) } : {}),
        ...(trimmedPrev ? { previousOutput: trimmedPrev } : {}),
      }),
      signal: controller.signal,
    });
    // Read response text WITHOUT swallowing abort errors so post-header timeouts classify as ai_timeout
    const responseText = await response.text();
    let data: Record<string, unknown> = {};
    if (responseText.trim()) {
      try {
        const parsed: unknown = JSON.parse(responseText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>;
        }
      } catch {
        data = {};
      }
    }
    if (!response.ok || data.ok !== true || typeof data.rawText !== 'string') {
      const code = (
        typeof data.error === 'string' && data.error.trim()
          ? data.error.trim()
          : classifyHttpFallbackCode(response.status)
      ) as ListeningV2ImportWorkerErrorCode;
      const message =
        typeof data.message === 'string' && data.message.trim()
          ? data.message
          : `Extraction failed (${code}).`;
      return { ok: false, status: response.status, code, message };
    }
    const usage = parseUsage(data.usage);
    return {
      ok: true,
      rawText: data.rawText,
      model: typeof data.model === 'string' ? data.model : '@cf/google/gemma-4-26b-a4b-it',
      ...(usage ? { usage } : {}),
    };
  } catch (error) {
    if (timedOut) {
      return {
        ok: false,
        status: 504,
        code: 'ai_timeout',
        message: 'AI extraction timed out after 120 seconds. Retry this Part manually or paste External AI JSON.',
      };
    }
    if (deps?.signal?.aborted) {
      return { ok: false, status: 0, code: 'aborted', message: 'Extraction cancelled.' };
    }
    return {
      ok: false,
      status: 0,
      code: 'network_error',
      message: error instanceof Error ? error.message : 'Network error during AI extraction.',
    };
  } finally {
    clearTimeout(timer);
    deps?.signal?.removeEventListener('abort', onParentAbort);
  }
}

export async function requestListeningV2PdfPageOcr(
  input: {
    readonly pageNumber: number;
    readonly totalPages?: number;
    readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    readonly imageBase64: string;
  },
  deps?: ListeningV2ImportExtractDeps,
): Promise<WorkerPdfOcrResult> {
  const base = resolveWorkerBaseUrl(deps?.workerBaseUrl);
  const token = await resolveAuthToken(deps?.getAuthToken);
  if (!base || !token) {
    return {
      ok: false,
      status: 503,
      code: 'worker_unconfigured',
      message: 'In-app AI PDF OCR requires an authenticated teacher session and configured Worker URL.',
    };
  }
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_LISTENING_V2_EXTRACT_TIMEOUT_MS;
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  if (deps?.signal?.aborted) {
    return { ok: false, status: 0, code: 'aborted', message: 'PDF OCR cancelled.' };
  }
  deps?.signal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchImpl(`${base}/api/listening-v2/import-ocr`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageNumber: input.pageNumber,
        ...(input.totalPages !== undefined ? { totalPages: input.totalPages } : {}),
        mimeType: input.mimeType,
        imageBase64: input.imageBase64,
      }),
      signal: controller.signal,
    });
    const responseText = await response.text();
    let data: Record<string, unknown> = {};
    if (responseText.trim()) {
      try {
        const parsed: unknown = JSON.parse(responseText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>;
        }
      } catch {
        data = {};
      }
    }
    if (!response.ok || data.ok !== true || typeof data.text !== 'string') {
      const code = (
        typeof data.error === 'string' && data.error.trim()
          ? data.error.trim()
          : classifyHttpFallbackCode(response.status)
      ) as ListeningV2ImportWorkerErrorCode;
      const message =
        typeof data.message === 'string' && data.message.trim()
          ? data.message
          : `AI PDF OCR failed (${code}).`;
      return { ok: false, status: response.status, code, message };
    }
    const usage = parseUsage(data.usage);
    return {
      ok: true,
      pageNumber: typeof data.pageNumber === 'number' ? data.pageNumber : input.pageNumber,
      text: data.text,
      model: typeof data.model === 'string' ? data.model : 'gateway',
      ...(usage ? { usage } : {}),
    };
  } catch (error) {
    if (timedOut) {
      return {
        ok: false,
        status: 504,
        code: 'ai_timeout',
        message: `AI PDF OCR timed out on page ${input.pageNumber}. Retry or use External AI instead.`,
      };
    }
    if (deps?.signal?.aborted) {
      return { ok: false, status: 0, code: 'aborted', message: 'PDF OCR cancelled.' };
    }
    return {
      ok: false,
      status: 0,
      code: 'network_error',
      message: error instanceof Error ? error.message : 'Network error during AI PDF OCR.',
    };
  } finally {
    clearTimeout(timer);
    deps?.signal?.removeEventListener('abort', onParentAbort);
  }
}
