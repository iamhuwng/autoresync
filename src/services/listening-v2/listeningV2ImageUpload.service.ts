import r2StorageService from '../r2Storage';
import type { MoveResult, UploadProgress, UploadResult } from '../r2UploadClient';
import { isSafeVisualUrl, isTempVisualUrl } from './listeningV2PartAssembly.service';

export const LISTENING_V2_VISUAL_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const LISTENING_V2_ALLOWED_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export const LISTENING_V2_TEMP_IMAGE_URL_ERROR = 'This is a temporary upload link — re-upload the image';

const ALLOWED_MIME_SET = new Set<string>(LISTENING_V2_ALLOWED_IMAGE_MIME_TYPES);
const EXTENSION_TO_MIME: Readonly<Record<string, (typeof LISTENING_V2_ALLOWED_IMAGE_MIME_TYPES)[number]>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};
const DEFAULT_PROMOTE_RETRY_DELAY_MS = 150;
const PROMOTE_FAILED_MESSAGE = 'Image uploaded, but finalizing its permanent URL failed. Retry to finish.';

export type ListeningV2ImageValidationErrorCode = 'invalid_file' | 'file_too_large' | 'unsupported_type';
export type ListeningV2ImageUploadErrorCode =
  | ListeningV2ImageValidationErrorCode
  | 'upload_failed'
  | 'promote_failed'
  | 'owner_mismatch'
  | 'aborted';

export type ListeningV2ImageValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: ListeningV2ImageValidationErrorCode; readonly message: string };

export type ListeningV2PastedImageUrlValidationResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly code: 'temp_url' | 'unsafe_url'; readonly message: string };

export interface ListeningV2ImageUploadProgress {
  readonly phase: 'uploading' | 'promoting';
  readonly percent: number;
}

export interface ListeningV2ImageStorageAdapter {
  uploadFile(file: File, folder?: string, onProgress?: UploadProgress, signal?: AbortSignal): Promise<UploadResult>;
  promoteDraftImage(tempKey: string, signal?: AbortSignal): Promise<MoveResult>;
}

export interface ListeningV2PromoteImageOptions {
  readonly storage?: ListeningV2ImageStorageAdapter;
  readonly onProgress?: (progress: ListeningV2ImageUploadProgress) => void;
  readonly signal?: AbortSignal;
  readonly retryDelayMs?: number;
}

export type ListeningV2ImageUploadOptions = ListeningV2PromoteImageOptions;

export interface ListeningV2PromotedVisualImage { readonly url: string; readonly key: string; }
export interface ListeningV2UploadedVisualImage extends ListeningV2PromotedVisualImage {
  readonly contentType: string;
  readonly sizeBytes: number;
}

export class ListeningV2ImageUploadError extends Error {
  readonly code: ListeningV2ImageUploadErrorCode;
  readonly tempKey?: string;

  constructor(
    code: ListeningV2ImageUploadErrorCode,
    message: string,
    options?: { readonly tempKey?: string; readonly cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'ListeningV2ImageUploadError';
    this.code = code;
    this.tempKey = options?.tempKey;
  }
}

interface ErrorLikeShape {
  readonly name?: unknown;
  readonly code?: unknown;
  readonly status?: unknown;
  readonly workerError?: unknown;
  readonly recoverable?: unknown;
  readonly message?: unknown;
}

const asErrorShape = (error: unknown): ErrorLikeShape =>
  (typeof error === 'object' && error !== null ? (error as ErrorLikeShape) : {});

const clampPercent = (value: number): number =>
  (Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0);

const abortError = (tempKey?: string, cause?: unknown): ListeningV2ImageUploadError =>
  new ListeningV2ImageUploadError('aborted', 'Image upload was cancelled.', { tempKey, cause });

function throwIfAborted(signal?: AbortSignal, tempKey?: string): void {
  if (signal?.aborted) throw abortError(tempKey);
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof ListeningV2ImageUploadError && error.code === 'aborted') return true;
  const shape = asErrorShape(error);
  return shape.name === 'AbortError' || shape.code === 'aborted' || shape.code === 'upload_aborted';
}

function isOwnerMismatchOrInvalidDraftError(error: unknown): boolean {
  const shape = asErrorShape(error);
  if (shape.status === 403) return true;
  const codes = [shape.workerError, shape.code]
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.toLowerCase());
  if (codes.includes('owner_mismatch') || codes.includes('invalid_draft_image')) return true;
  const msg = typeof shape.message === 'string' ? shape.message.toLowerCase() : '';
  return msg.includes('owner_mismatch') || msg.includes('invalid_draft_image');
}

function isTransientPromoteError(error: unknown, signal?: AbortSignal): boolean {
  if (isAbortError(error, signal) || isOwnerMismatchOrInvalidDraftError(error)) return false;
  if (error instanceof ListeningV2ImageUploadError) return false;
  const shape = asErrorShape(error);
  if (typeof shape.status === 'number') return shape.status >= 500 && shape.status < 600;
  if (shape.code === 'network_error' || error instanceof TypeError) return true;
  const nonRetryableCodes = new Set(['auth_expired', 'auth_required', 'token_unavailable', 'invalid_response']);
  if (shape.recoverable === true && !nonRetryableCodes.has(String(shape.code ?? ''))) return true;
  if (shape.recoverable === false || shape.code === 'invalid_response') return false;
  const msg = typeof shape.message === 'string' ? shape.message : '';
  return /\b(5\d\d|network|timeout|econnreset|temporarily unavailable)\b/i.test(msg);
}

function waitWithAbort(delayMs: number, signal?: AbortSignal, tempKey?: string): Promise<void> {
  throwIfAborted(signal, tempKey);
  if (delayMs <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError(tempKey));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function resolveVisualImageMime(file: Pick<File, 'name' | 'type'>): string {
  const rawMime = (file.type || '').split(';', 1)[0]!.trim().toLowerCase();
  if (rawMime) return rawMime;
  const fileName = (file.name || '').trim().toLowerCase();
  for (const [ext, inferredMime] of Object.entries(EXTENSION_TO_MIME)) {
    if (fileName.endsWith(ext)) return inferredMime;
  }
  return '';
}

export function validateListeningV2VisualImageFile(
  file: Pick<File, 'name' | 'type' | 'size'>,
): ListeningV2ImageValidationResult {
  const mime = resolveVisualImageMime(file);
  const fileName = (file.name || '').trim().toLowerCase();
  if (mime === 'image/svg+xml' || fileName.endsWith('.svg')) {
    return { ok: false, code: 'unsupported_type', message: 'SVG images are not supported. Upload a PNG, JPEG, WEBP, or GIF image.' };
  }
  if (!ALLOWED_MIME_SET.has(mime)) {
    return { ok: false, code: 'unsupported_type', message: 'Unsupported image format. Upload a PNG, JPEG, WEBP, or GIF image.' };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, code: 'invalid_file', message: 'Image file is empty. Choose a valid PNG, JPEG, WEBP, or GIF image.' };
  }
  if (file.size > LISTENING_V2_VISUAL_IMAGE_MAX_BYTES) {
    return { ok: false, code: 'file_too_large', message: 'Image exceeds the 10 MB limit. Upload a smaller PNG, JPEG, WEBP, or GIF image.' };
  }
  return { ok: true };
}

export function validateListeningV2PastedImageUrl(url: string): ListeningV2PastedImageUrlValidationResult {
  const trimmed = url.trim();
  if (isTempVisualUrl(trimmed)) {
    return { ok: false, code: 'temp_url', message: LISTENING_V2_TEMP_IMAGE_URL_ERROR };
  }
  if (!isSafeVisualUrl(trimmed)) {
    return { ok: false, code: 'unsafe_url', message: 'Enter a valid https:// image URL.' };
  }
  return { ok: true, url: trimmed };
}

export async function promoteListeningV2DraftImage(
  tempKey: string,
  options: ListeningV2PromoteImageOptions = {},
): Promise<ListeningV2PromotedVisualImage> {
  const normalizedTempKey = tempKey.trim();
  const { storage = r2StorageService, onProgress, signal, retryDelayMs = DEFAULT_PROMOTE_RETRY_DELAY_MS } = options;
  throwIfAborted(signal, normalizedTempKey || undefined);
  if (!normalizedTempKey) {
    throw new ListeningV2ImageUploadError('promote_failed', 'Missing temporary image key. Please re-upload the image.');
  }
  onProgress?.({ phase: 'promoting', percent: 0 });

  for (let attempt = 0; ; attempt += 1) {
    throwIfAborted(signal, normalizedTempKey);
    try {
      const moved = signal
        ? await storage.promoteDraftImage(normalizedTempKey, signal)
        : await storage.promoteDraftImage(normalizedTempKey);
      throwIfAborted(signal, normalizedTempKey);
      if (
        !moved?.success
        || typeof moved.newKey !== 'string'
        || !moved.newKey.trim()
        || typeof moved.newUrl !== 'string'
        || !isSafeVisualUrl(moved.newUrl)
        || isTempVisualUrl(moved.newUrl)
      ) {
        throw new ListeningV2ImageUploadError(
          'promote_failed',
          'Image promotion returned an invalid permanent URL. Retry promotion or re-upload.',
          { tempKey: normalizedTempKey },
        );
      }
      onProgress?.({ phase: 'promoting', percent: 100 });
      return { url: moved.newUrl.trim(), key: moved.newKey.trim() };
    } catch (error) {
      if (isAbortError(error, signal)) throw abortError(normalizedTempKey, error);
      if (isOwnerMismatchOrInvalidDraftError(error)) {
        throw new ListeningV2ImageUploadError('owner_mismatch', LISTENING_V2_TEMP_IMAGE_URL_ERROR, { cause: error });
      }
      if (attempt === 0 && isTransientPromoteError(error, signal)) {
        await waitWithAbort(retryDelayMs, signal, normalizedTempKey);
        continue;
      }
      if (error instanceof ListeningV2ImageUploadError) throw error;
      throw new ListeningV2ImageUploadError('promote_failed', PROMOTE_FAILED_MESSAGE, { tempKey: normalizedTempKey, cause: error });
    }
  }
}

export async function uploadListeningV2VisualImage(
  file: File,
  options: ListeningV2ImageUploadOptions = {},
): Promise<ListeningV2UploadedVisualImage> {
  const { storage = r2StorageService, onProgress, signal } = options;
  const validation = validateListeningV2VisualImageFile(file);
  if (!validation.ok) throw new ListeningV2ImageUploadError(validation.code, validation.message);
  throwIfAborted(signal);

  let uploaded: UploadResult;
  try {
    const progressCb: UploadProgress = (p) => { if (!signal?.aborted) onProgress?.({ phase: 'uploading', percent: clampPercent(p) }); };
    uploaded = signal
      ? await storage.uploadFile(file, 'images', progressCb, signal)
      : await storage.uploadFile(file, 'images', progressCb);
  } catch (error) {
    if (isAbortError(error, signal)) throw abortError(undefined, error);
    throw new ListeningV2ImageUploadError('upload_failed', 'Image upload failed. Check your connection and try again.', { cause: error });
  }

  throwIfAborted(signal, uploaded?.key);
  if (!uploaded?.key?.trim()) {
    throw new ListeningV2ImageUploadError('upload_failed', 'Upload completed without a valid file key. Try again.');
  }
  const promoted = await promoteListeningV2DraftImage(uploaded.key, options);
  return { url: promoted.url, key: promoted.key, contentType: resolveVisualImageMime(file), sizeBytes: file.size };
}
