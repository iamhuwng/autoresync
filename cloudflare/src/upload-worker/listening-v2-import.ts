import type { ListeningV2PartNumber } from '../../../src/types/listeningV2.types.ts';
import { isRestoreInProgress } from './listening-v2-course-policy.ts';
import { FirebaseRtdbRestClient, type RepositoryEnv } from './listening-authoring/rtdb.ts';
import { record } from './external-audio/protocol.ts';

export const LISTENING_V2_IMPORT_MODEL = '@cf/google/gemma-4-26b-a4b-it' as const;
export const LISTENING_V2_IMPORT_RATE_LIMIT_GROUP = 'listening_v2_import' as const;
export const LISTENING_V2_PDF_OCR_RATE_LIMIT_GROUP = 'listening_v2_pdf_ocr' as const;
export const LISTENING_V2_IMPORT_MAX_BODY_BYTES = 100_000;
export const LISTENING_V2_PDF_OCR_MAX_BODY_BYTES = 300_000;
export const LISTENING_V2_PDF_OCR_MAX_PAGES = 50;
export const LISTENING_V2_PDF_OCR_MAX_BASE64_CHARS = 240_000;
export const LISTENING_V2_IMPORT_MAX_SOURCE_CHARS = 24_000;
export const LISTENING_V2_IMPORT_MAX_ANSWER_KEY_CHARS = 4_000;
export const LISTENING_V2_IMPORT_MAX_PREVIOUS_OUTPUT_CHARS = 24_000;
export const LISTENING_V2_IMPORT_MAX_COMPLETION_TOKENS = 8_192;
export const LISTENING_V2_IMPORT_MAX_REPAIR_ERRORS = 10;
const MAX_REPAIR_ERROR_CHARS = 300;
const ALLOWED_BODY_KEYS = new Set(['partNumber', 'sourceText', 'answerKeyText', 'expectedQuestions', 'repairErrors', 'previousOutput']);
const ALLOWED_OCR_BODY_KEYS = new Set(['pageNumber', 'totalPages', 'mimeType', 'imageBase64']);
const ALLOWED_OCR_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export interface AiGatewayBinding {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

export type ListeningV2ImportWorkerEnv = RepositoryEnv & { THCS_GEMMA?: AiGatewayBinding };

interface ValidatedImportRequest {
  readonly partNumber: ListeningV2PartNumber;
  readonly sourceText: string;
  readonly answerKeyText?: string;
  readonly expectedQuestions?: { readonly start: number; readonly end: number };
  readonly repairErrors?: readonly string[];
  readonly previousOutput?: string;
}

interface ValidatedPdfOcrRequest {
  readonly pageNumber: number;
  readonly totalPages?: number;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly imageBase64: string;
}

type ImportWorkerErrorCode =
  | 'invalid_request' | 'body_too_large' | 'teacher_required' | 'restore_in_progress'
  | 'ai_quota_exhausted' | 'rate_limited' | 'ai_busy' | 'ai_timeout' | 'ai_incomplete' | 'ai_unavailable';

class ImportWorkerError extends Error {
  constructor(readonly status: number, readonly code: ImportWorkerErrorCode, message: string, readonly retryAfter?: number) {
    super(message);
  }
}

async function readBoundedJsonBody(
  request: Request,
  maxBytes: number = LISTENING_V2_IMPORT_MAX_BODY_BYTES,
  limitLabel: string = '100 KB',
): Promise<unknown> {
  if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    throw new ImportWorkerError(400, 'invalid_request', 'Content-Type must be application/json.');
  }
  const claimedLength = request.headers.get('content-length');
  if (claimedLength !== null && (!/^\d+$/u.test(claimedLength.trim()) || Number(claimedLength) > maxBytes)) {
    throw new ImportWorkerError(413, 'body_too_large', `Request payload exceeds the ${limitLabel} limit.`);
  }
  if (!request.body) throw new ImportWorkerError(400, 'invalid_request', 'Request body is required.');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      totalBytes += next.value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ImportWorkerError(413, 'body_too_large', `Request payload exceeds the ${limitLabel} limit.`);
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new ImportWorkerError(400, 'invalid_request', 'Malformed JSON request body.');
  }
}

function parseOptionalStringCap(val: unknown, field: string, maxChars: number): string | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== 'string') throw new ImportWorkerError(400, 'invalid_request', `${field} must be a string.`);
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxChars) throw new ImportWorkerError(413, 'body_too_large', `${field} exceeds the ${maxChars}-character cap.`);
  return trimmed;
}

function parseExpectedQuestions(raw: unknown): { readonly start: number; readonly end: number } | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ImportWorkerError(400, 'invalid_request', 'expectedQuestions must be an object with start and end.');
  }
  const { start, end } = raw as Record<string, unknown>;
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > 40) {
    throw new ImportWorkerError(400, 'invalid_request', 'expectedQuestions must satisfy integer 1 <= start <= end <= 40.');
  }
  return { start, end };
}

function validateImportRequestBody(raw: unknown): ValidatedImportRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ImportWorkerError(400, 'invalid_request', 'Request body must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_BODY_KEYS.has(key)) throw new ImportWorkerError(400, 'invalid_request', `Unsupported request field "${key}".`);
  }
  const { partNumber, sourceText, answerKeyText, expectedQuestions, repairErrors, previousOutput } = obj;
  if (partNumber !== 1 && partNumber !== 2 && partNumber !== 3 && partNumber !== 4) {
    throw new ImportWorkerError(400, 'invalid_request', 'partNumber must be 1, 2, 3, or 4.');
  }
  const trimmedSource = parseOptionalStringCap(sourceText, 'sourceText', LISTENING_V2_IMPORT_MAX_SOURCE_CHARS);
  if (!trimmedSource) throw new ImportWorkerError(400, 'invalid_request', 'sourceText must be a non-empty string.');
  const trimmedKey = parseOptionalStringCap(answerKeyText, 'answerKeyText', LISTENING_V2_IMPORT_MAX_ANSWER_KEY_CHARS);
  const trimmedPrev = parseOptionalStringCap(previousOutput, 'previousOutput', LISTENING_V2_IMPORT_MAX_PREVIOUS_OUTPUT_CHARS);
  const parsedExpected = parseExpectedQuestions(expectedQuestions);

  let sanitizedRepairErrors: string[] | undefined;
  if (repairErrors !== undefined) {
    if (!Array.isArray(repairErrors) || repairErrors.length > LISTENING_V2_IMPORT_MAX_REPAIR_ERRORS || !repairErrors.every((entry) => typeof entry === 'string' && entry.trim().length > 0 && entry.trim().length <= MAX_REPAIR_ERROR_CHARS)) {
      throw new ImportWorkerError(400, 'invalid_request', `repairErrors must be an array of at most ${LISTENING_V2_IMPORT_MAX_REPAIR_ERRORS} non-empty strings.`);
    }
    sanitizedRepairErrors = repairErrors.map((entry) => entry.trim());
  }
  return {
    partNumber, sourceText: trimmedSource,
    ...(trimmedKey ? { answerKeyText: trimmedKey } : {}),
    ...(parsedExpected ? { expectedQuestions: parsedExpected } : {}),
    ...(sanitizedRepairErrors?.length ? { repairErrors: sanitizedRepairErrors } : {}),
    ...(trimmedPrev ? { previousOutput: trimmedPrev } : {}),
  };
}

async function assertActiveTeacherNotRestoring(read: FirebaseRtdbRestClient['readValue'], uid: string): Promise<void> {
  let profile: unknown;
  let restore: unknown;
  try {
    [profile, restore] = await Promise.all([read(`users/${uid}`), read('system_flags/restore_in_progress')]);
  } catch {
    throw new ImportWorkerError(503, 'ai_unavailable', 'Unable to verify teacher session state.');
  }
  const user = record(profile);
  const role = String(user.role ?? '');
  if (!['teacher', 'super_admin'].includes(role) || user.disabled === true || user.forceReauth === true || ['blocked', 'disabled', 'inactive', 'suspended'].includes(String(user.status ?? ''))) {
    throw new ImportWorkerError(403, 'teacher_required', 'An active teacher account is required.');
  }
  if (isRestoreInProgress(restore)) {
    throw new ImportWorkerError(503, 'restore_in_progress', 'Service is temporarily paused while a data restore is in progress.');
  }
}

function classifyWorkersAiError(error: unknown): ImportWorkerError {
  const errObj = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const nestedErrors = Array.isArray(errObj.errors) ? errObj.errors : [];
  const codes = new Set<number>();
  const addCode = (val: unknown) => {
    const n = typeof val === 'number' ? val : typeof val === 'string' && /^\d+$/.test(val.trim()) ? Number(val) : NaN;
    if (Number.isFinite(n)) codes.add(n);
  };
  addCode(errObj.code);
  for (const item of nestedErrors) if (item && typeof item === 'object') addCode((item as Record<string, unknown>).code);
  const msg = [
    error instanceof Error ? error.message : String(error ?? ''),
    ...nestedErrors.map((item) => (item && typeof item === 'object' ? String((item as Record<string, unknown>).message ?? '') : '')),
  ].join(' ');

  if (codes.has(3036) || /\b3036\b|daily\s+free\s+allocation|neuron.*quota/i.test(msg)) {
    return new ImportWorkerError(429, 'ai_quota_exhausted', 'Daily Workers AI quota is exhausted (resets at 00:00 UTC). Completed Parts are preserved — use External AI for the remaining Parts.');
  }
  if (codes.has(3040) || /\b3040\b|capacity|temporarily\s+overloaded/i.test(msg)) {
    return new ImportWorkerError(503, 'ai_busy', 'Workers AI is temporarily at capacity. Retry this Part shortly or paste External AI JSON.');
  }
  if (codes.has(3007) || codes.has(3008) || /\b300[78]\b|timed?\s*out|timeout/i.test(msg)) {
    return new ImportWorkerError(504, 'ai_timeout', 'Workers AI timed out on this Part. Retry manually or paste External AI JSON.');
  }
  return new ImportWorkerError(503, 'ai_unavailable', 'In-app AI extraction provider is temporarily unavailable.');
}

function validatePdfOcrRequestBody(raw: unknown): ValidatedPdfOcrRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ImportWorkerError(400, 'invalid_request', 'Request body must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_OCR_BODY_KEYS.has(key)) {
      throw new ImportWorkerError(400, 'invalid_request', `Unsupported request field "${key}".`);
    }
  }
  const { pageNumber, totalPages, mimeType, imageBase64 } = obj;
  if (
    typeof pageNumber !== 'number'
    || !Number.isInteger(pageNumber)
    || pageNumber < 1
    || pageNumber > LISTENING_V2_PDF_OCR_MAX_PAGES
  ) {
    throw new ImportWorkerError(400, 'invalid_request', `pageNumber must be an integer between 1 and ${LISTENING_V2_PDF_OCR_MAX_PAGES}.`);
  }
  let parsedTotalPages: number | undefined;
  if (totalPages !== undefined) {
    if (
      typeof totalPages !== 'number'
      || !Number.isInteger(totalPages)
      || totalPages < pageNumber
      || totalPages > LISTENING_V2_PDF_OCR_MAX_PAGES
    ) {
      throw new ImportWorkerError(400, 'invalid_request', `totalPages must be an integer between pageNumber and ${LISTENING_V2_PDF_OCR_MAX_PAGES}.`);
    }
    parsedTotalPages = totalPages;
  }
  if (typeof mimeType !== 'string' || !ALLOWED_OCR_MIME_TYPES.has(mimeType)) {
    throw new ImportWorkerError(400, 'invalid_request', 'mimeType must be image/jpeg, image/png, or image/webp.');
  }
  if (typeof imageBase64 !== 'string') {
    throw new ImportWorkerError(400, 'invalid_request', 'imageBase64 must be a base64 string.');
  }
  const trimmedBase64 = imageBase64.trim();
  if (!trimmedBase64) {
    throw new ImportWorkerError(400, 'invalid_request', 'imageBase64 must be non-empty.');
  }
  if (trimmedBase64.length > LISTENING_V2_PDF_OCR_MAX_BASE64_CHARS) {
    throw new ImportWorkerError(413, 'body_too_large', `imageBase64 exceeds the ${LISTENING_V2_PDF_OCR_MAX_BASE64_CHARS}-character cap.`);
  }
  if (trimmedBase64.length % 4 !== 0 || !BASE64_PATTERN.test(trimmedBase64)) {
    throw new ImportWorkerError(400, 'invalid_request', 'imageBase64 must be valid base64.');
  }
  return {
    pageNumber,
    ...(parsedTotalPages !== undefined ? { totalPages: parsedTotalPages } : {}),
    mimeType: mimeType as ValidatedPdfOcrRequest['mimeType'],
    imageBase64: trimmedBase64,
  };
}

function throwGatewayFailure(
  gatewayResponse: Response,
  gatewayPayload: Record<string, unknown> | null,
  context: { readonly limitLabel: string; readonly invalidMessage: string },
): never {
  const error = typeof gatewayPayload?.error === 'string' ? gatewayPayload.error : 'unavailable';
  const attempts = (gatewayPayload?.meta as Record<string, unknown> | undefined)?.attempts;
  const hasAttemptOutcome = (outcome: string): boolean => Array.isArray(attempts)
    && attempts.some((attempt) => attempt && typeof attempt === 'object' && (attempt as Record<string, unknown>).outcome === outcome);
  if (error === 'denied') throw new ImportWorkerError(403, 'teacher_required', 'An active teacher account is required.');
  if (error === 'invalid_request') throw new ImportWorkerError(400, 'invalid_request', context.invalidMessage);
  if (error === 'rate_limited' && hasAttemptOutcome('daily_exhausted')) {
    throw new ImportWorkerError(429, 'ai_quota_exhausted', 'Daily AI quota is exhausted. Completed work is preserved — use External AI for the remaining content.');
  }
  if (error === 'rate_limited') {
    const retryAfter = gatewayPayload?.retryAfter;
    const retryMessage = typeof retryAfter === 'number' && retryAfter > 0
      ? ` Retry after ${Math.ceil(retryAfter)} seconds.` : '';
    throw new ImportWorkerError(429, 'rate_limited', `In-app AI extraction is rate limited. Retry shortly or use External AI.${retryMessage}`, typeof retryAfter === 'number' && retryAfter > 0 ? Math.ceil(retryAfter) : undefined);
  }
  if (error === 'too_large') throw new ImportWorkerError(413, 'body_too_large', `Request payload exceeds the ${context.limitLabel} limit.`);
  if (error === 'truncated' || error === 'blocked') throw new ImportWorkerError(502, 'ai_incomplete', 'AI response was incomplete or truncated. Retry or use External AI.');
  if (gatewayResponse.status === 504) throw new ImportWorkerError(504, 'ai_timeout', 'In-app AI extraction provider is temporarily unavailable.');
  if (hasAttemptOutcome('busy')) throw new ImportWorkerError(503, 'ai_busy', 'AI is temporarily at capacity. Retry shortly or use External AI.');
  throw new ImportWorkerError(503, 'ai_unavailable', 'In-app AI extraction provider is temporarily unavailable.');
}

function extractUsageFromGateway(result: unknown): { readonly promptTokens?: number; readonly completionTokens?: number } | undefined {
  const resObj = (result ?? {}) as { meta?: { usage?: Record<string, unknown> } };
  const usageSource = resObj.meta?.usage;
  if (!usageSource || typeof usageSource !== 'object') return undefined;
  const pt = usageSource.prompt_tokens ?? usageSource.promptTokens;
  const ct = usageSource.completion_tokens ?? usageSource.completionTokens;
  const promptTokens = typeof pt === 'number' && Number.isFinite(pt) ? pt : undefined;
  const completionTokens = typeof ct === 'number' && Number.isFinite(ct) ? ct : undefined;
  if (promptTokens === undefined && completionTokens === undefined) return undefined;
  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
  };
}

function extractGatewayResponse(result: unknown): {
  readonly rawText: string;
  readonly usage?: { readonly promptTokens?: number; readonly completionTokens?: number };
} {
  const resObj = (result ?? {}) as { text?: unknown };
  const content = resObj.text;
  if (typeof content !== 'string' || content.trim().length <= 10) {
    throw new ImportWorkerError(502, 'ai_incomplete', 'AI response was incomplete or truncated. Retry this Part or paste External AI JSON.');
  }
  const usage = extractUsageFromGateway(result);
  return { rawText: content, ...(usage ? { usage } : {}) };
}

function extractOcrGatewayResponse(result: unknown): {
  readonly text: string;
  readonly usage?: { readonly promptTokens?: number; readonly completionTokens?: number };
} {
  const resObj = (result ?? {}) as { text?: unknown };
  const content = resObj.text;
  if (typeof content !== 'string' || !content.trim()) {
    throw new ImportWorkerError(502, 'ai_incomplete', 'AI OCR returned empty text for this page. Retry or use External AI.');
  }
  const usage = extractUsageFromGateway(result);
  return { text: content.trim(), ...(usage ? { usage } : {}) };
}

export function createListeningV2ImportWorkerHandler(deps?: {
  readonly read?: FirebaseRtdbRestClient['readValue'];
  readonly fetchImpl?: typeof fetch;
}) {
  return async ({ request, env, uid }: { readonly request: Request; readonly env: ListeningV2ImportWorkerEnv; readonly uid: string }): Promise<{ readonly status: number; readonly payload: Record<string, unknown> }> => {
    try {
      const rawBody = await readBoundedJsonBody(request, LISTENING_V2_IMPORT_MAX_BODY_BYTES, '100 KB');
      const rtdb = new FirebaseRtdbRestClient({ env, fetchImpl: deps?.fetchImpl ?? fetch });
      await assertActiveTeacherNotRestoring(deps?.read ?? rtdb.readValue.bind(rtdb), uid);
      const validated = validateImportRequestBody(rawBody);
      if (!env.THCS_GEMMA || typeof env.THCS_GEMMA.fetch !== 'function') {
        throw new ImportWorkerError(503, 'ai_unavailable', 'In-app AI extraction is currently unavailable.');
      }

      let gatewayResponse: Response;
      try {
        gatewayResponse = await env.THCS_GEMMA.fetch('https://thcs-gemma.internal/ai/run', {
          method: 'POST',
          headers: {
            Authorization: request.headers.get('Authorization') ?? '',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            taskId: 'listening.import',
            input: validated,
          }),
        });
      } catch (error) {
        throw classifyWorkersAiError(error);
      }

      const gatewayPayload = await gatewayResponse.json().catch(() => null) as Record<string, unknown> | null;
      if (!gatewayResponse.ok) {
        throwGatewayFailure(gatewayResponse, gatewayPayload, {
          limitLabel: '100 KB',
          invalidMessage: 'Invalid Listening import request.',
        });
      }

      const extracted = extractGatewayResponse(gatewayPayload);
      return {
        status: 200,
        payload: { ok: true, partNumber: validated.partNumber, rawText: extracted.rawText, model: (gatewayPayload?.meta as Record<string, unknown> | undefined)?.model ?? 'gateway', ...(extracted.usage ? { usage: extracted.usage } : {}) },
      };
    } catch (error) {
      if (error instanceof ImportWorkerError) return { status: error.status, payload: { error: error.code, message: error.message, ...(error.retryAfter !== undefined ? { retryAfter: error.retryAfter } : {}) } };
      return { status: 503, payload: { error: 'ai_unavailable', message: 'In-app AI extraction failed.' } };
    }
  };
}

export function createListeningV2PdfOcrWorkerHandler(deps?: {
  readonly read?: FirebaseRtdbRestClient['readValue'];
  readonly fetchImpl?: typeof fetch;
}) {
  return async ({ request, env, uid }: { readonly request: Request; readonly env: ListeningV2ImportWorkerEnv; readonly uid: string }): Promise<{ readonly status: number; readonly payload: Record<string, unknown> }> => {
    try {
      const rawBody = await readBoundedJsonBody(request, LISTENING_V2_PDF_OCR_MAX_BODY_BYTES, '300 KB');
      const rtdb = new FirebaseRtdbRestClient({ env, fetchImpl: deps?.fetchImpl ?? fetch });
      await assertActiveTeacherNotRestoring(deps?.read ?? rtdb.readValue.bind(rtdb), uid);
      const validated = validatePdfOcrRequestBody(rawBody);
      if (!env.THCS_GEMMA || typeof env.THCS_GEMMA.fetch !== 'function') {
        throw new ImportWorkerError(503, 'ai_unavailable', 'In-app AI PDF OCR is currently unavailable.');
      }

      let gatewayResponse: Response;
      try {
        gatewayResponse = await env.THCS_GEMMA.fetch('https://thcs-gemma.internal/ai/run', {
          method: 'POST',
          headers: {
            Authorization: request.headers.get('Authorization') ?? '',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            taskId: 'listening.pdf_ocr',
            input: validated,
          }),
        });
      } catch (error) {
        throw classifyWorkersAiError(error);
      }

      const gatewayPayload = await gatewayResponse.json().catch(() => null) as Record<string, unknown> | null;
      if (!gatewayResponse.ok) {
        throwGatewayFailure(gatewayResponse, gatewayPayload, {
          limitLabel: '300 KB',
          invalidMessage: 'Invalid Listening PDF OCR request.',
        });
      }

      const extracted = extractOcrGatewayResponse(gatewayPayload);
      return {
        status: 200,
        payload: {
          ok: true,
          pageNumber: validated.pageNumber,
          text: extracted.text,
          model: (gatewayPayload?.meta as Record<string, unknown> | undefined)?.model ?? 'gateway',
          ...(extracted.usage ? { usage: extracted.usage } : {}),
        },
      };
    } catch (error) {
      if (error instanceof ImportWorkerError) {
        return {
          status: error.status,
          payload: {
            error: error.code,
            message: error.message,
            ...(error.retryAfter !== undefined ? { retryAfter: error.retryAfter } : {}),
          },
        };
      }
      return { status: 503, payload: { error: 'ai_unavailable', message: 'In-app AI PDF OCR failed.' } };
    }
  };
}
