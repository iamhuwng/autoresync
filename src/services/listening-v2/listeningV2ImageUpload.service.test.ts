import { describe, expect, it, vi } from 'vitest';
import { R2StorageService } from '../r2Storage';
import R2UploadClient, { R2UploadClientError, type MoveResult, type UploadResult } from '../r2UploadClient';
import {
  LISTENING_V2_TEMP_IMAGE_URL_ERROR,
  LISTENING_V2_VISUAL_IMAGE_MAX_BYTES,
  ListeningV2ImageUploadError,
  promoteListeningV2DraftImage,
  uploadListeningV2VisualImage,
  validateListeningV2PastedImageUrl,
  validateListeningV2VisualImageFile,
  type ListeningV2ImageStorageAdapter,
  type ListeningV2ImageUploadProgress,
} from './listeningV2ImageUpload.service';

function makeFile(name: string, type: string, sizeBytes = 1024): File {
  const file = new File([new Uint8Array(Math.min(sizeBytes, 8))], name, { type });
  if (sizeBytes !== file.size) Object.defineProperty(file, 'size', { value: sizeBytes });
  return file;
}

function makeUploadResult(key = 'temp/images/u1/map.png'): UploadResult {
  const url = `https://r2.example.com/${key}`;
  return { url, streamUrl: url, directUrl: url, fileName: 'map.png', key, isTemp: true };
}

function makeMoveResult(overrides: Partial<MoveResult> = {}): MoveResult {
  return { success: true, newKey: 'images/u1/map.png', newUrl: 'https://r2.example.com/images/u1/map.png', ...overrides };
}

function createStorageMock(overrides: Partial<ListeningV2ImageStorageAdapter> = {}) {
  return {
    uploadFile: vi.fn(async (_file, _folder, onProgress) => {
      onProgress?.(50, 512, 1024);
      onProgress?.(100, 1024, 1024);
      return makeUploadResult();
    }),
    promoteDraftImage: vi.fn(async () => makeMoveResult()),
    ...overrides,
  } satisfies ListeningV2ImageStorageAdapter;
}

function makeAbortableXhr() {
  const listeners = new Map<string, Array<() => void>>();
  return {
    upload: { addEventListener: vi.fn() },
    addEventListener: (event: string, cb: () => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), cb]);
    },
    open: vi.fn(),
    setRequestHeader: vi.fn(),
    send: vi.fn(),
    abort: vi.fn(() => { for (const cb of listeners.get('abort') ?? []) cb(); }),
  } as unknown as XMLHttpRequest;
}

describe('listeningV2ImageUpload.service (M1c)', () => {
  it.each([
    ['map.png', 'image/png'],
    ['photo.jpg', 'image/jpeg'],
    ['diagram.webp', 'image/webp'],
    ['anim.gif', 'image/gif'],
  ])('uploads and immediately promotes valid %s (%s) to a permanent https:// URL', async (name, type) => {
    const storage = createStorageMock();
    const progress: ListeningV2ImageUploadProgress[] = [];
    const file = makeFile(name, type, 2048);

    const result = await uploadListeningV2VisualImage(file, {
      storage,
      onProgress: (p) => progress.push(p),
      retryDelayMs: 0,
    });

    expect(storage.uploadFile).toHaveBeenCalledWith(file, 'images', expect.any(Function));
    expect(storage.promoteDraftImage).toHaveBeenCalledTimes(1);
    expect(storage.promoteDraftImage).toHaveBeenCalledWith('temp/images/u1/map.png');
    expect(result).toEqual({
      url: 'https://r2.example.com/images/u1/map.png',
      key: 'images/u1/map.png',
      contentType: type,
      sizeBytes: 2048,
    });
    expect(progress).toEqual([
      { phase: 'uploading', percent: 50 },
      { phase: 'uploading', percent: 100 },
      { phase: 'promoting', percent: 0 },
      { phase: 'promoting', percent: 100 },
    ]);
  });

  it('normalizes MIME parameters and infers allowed raster MIME when file.type is blank (while still blocking .svg)', async () => {
    const storage = createStorageMock();
    const withParam = makeFile('map.png', 'image/png; charset=binary', 1024);
    const blankTypePng = makeFile('floorplan.PNG', '', 1024);
    const blankTypeSvg = makeFile('diagram.SVG', '', 1024);

    expect(validateListeningV2VisualImageFile(withParam)).toEqual({ ok: true });
    expect(validateListeningV2VisualImageFile(blankTypePng)).toEqual({ ok: true });
    expect(validateListeningV2VisualImageFile(blankTypeSvg).ok).toBe(false);

    const res1 = await uploadListeningV2VisualImage(withParam, { storage, retryDelayMs: 0 });
    const res2 = await uploadListeningV2VisualImage(blankTypePng, { storage, retryDelayMs: 0 });
    expect(res1.contentType).toBe('image/png');
    expect(res2.contentType).toBe('image/png');
  });

  it('rejects SVG, non-image MIME, 0-byte, and >10 MB files before calling uploadFile', async () => {
    const storage = createStorageMock();
    const cases: Array<[File, 'unsupported_type' | 'invalid_file' | 'file_too_large']> = [
      [makeFile('vector.svg', 'image/svg+xml', 256), 'unsupported_type'],
      [makeFile('spoof.svg', '', 256), 'unsupported_type'],
      [makeFile('spoof.SVG', 'image/png', 256), 'unsupported_type'],
      [makeFile('doc.pdf', 'application/pdf', 256), 'unsupported_type'],
      [makeFile('empty.png', 'image/png', 0), 'invalid_file'],
      [makeFile('huge.png', 'image/png', LISTENING_V2_VISUAL_IMAGE_MAX_BYTES + 1), 'file_too_large'],
    ];
    for (const [file, expectedCode] of cases) {
      expect(validateListeningV2VisualImageFile(file)).toMatchObject({ ok: false, code: expectedCode });
      await expect(uploadListeningV2VisualImage(file, { storage })).rejects.toMatchObject({
        name: 'ListeningV2ImageUploadError',
        code: expectedCode,
      });
    }
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(storage.promoteDraftImage).not.toHaveBeenCalled();
  });

  it('retries once on transient network/5xx promote failure and succeeds idempotently', async () => {
    const storage = createStorageMock({
      promoteDraftImage: vi
        .fn()
        .mockRejectedValueOnce(new R2UploadClientError('network_error', 'Network error', true))
        .mockResolvedValueOnce(makeMoveResult()),
    });
    const result = await uploadListeningV2VisualImage(makeFile('map.png', 'image/png'), { storage, retryDelayMs: 0 });
    expect(storage.uploadFile).toHaveBeenCalledTimes(1);
    expect(storage.promoteDraftImage).toHaveBeenCalledTimes(2);
    expect(result.url).toBe('https://r2.example.com/images/u1/map.png');
  });

  it('surfaces promote_failed with tempKey on permanent failure and supports retry via promoteListeningV2DraftImage', async () => {
    const storage = createStorageMock({
      promoteDraftImage: vi
        .fn()
        .mockRejectedValueOnce(new R2UploadClientError('draft_image_promotion_failed', 'HTTP 503', true, 503))
        .mockRejectedValueOnce(new R2UploadClientError('draft_image_promotion_failed', 'HTTP 503', true, 503))
        .mockResolvedValueOnce(makeMoveResult()),
    });
    let caught: unknown;
    try {
      await uploadListeningV2VisualImage(makeFile('map.png', 'image/png'), { storage, retryDelayMs: 0 });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ListeningV2ImageUploadError);
    expect(caught).toMatchObject({ code: 'promote_failed', tempKey: 'temp/images/u1/map.png' });
    expect(storage.promoteDraftImage).toHaveBeenCalledTimes(2);

    const retried = await promoteListeningV2DraftImage((caught as ListeningV2ImageUploadError).tempKey!, { storage, retryDelayMs: 0 });
    expect(retried).toEqual({ url: 'https://r2.example.com/images/u1/map.png', key: 'images/u1/map.png' });
    expect(storage.uploadFile).toHaveBeenCalledTimes(1);
  });

  it('does not retry 400/404 promote errors', async () => {
    for (const status of [400, 404]) {
      const storage = createStorageMock({
        promoteDraftImage: vi.fn().mockRejectedValue(
          new R2UploadClientError('draft_image_promotion_failed', `HTTP ${status}`, false, status),
        ),
      });
      await expect(promoteListeningV2DraftImage('temp/images/u1/map.png', { storage, retryDelayMs: 0 }))
        .rejects.toMatchObject({ code: 'promote_failed', tempKey: 'temp/images/u1/map.png' });
      expect(storage.promoteDraftImage).toHaveBeenCalledTimes(1);
    }
  });

  it('maps real Worker 403 owner_mismatch and 400 invalid_draft_image Responses via R2UploadClient without retrying', async () => {
    const responses = [
      new Response(JSON.stringify({ error: 'owner_mismatch' }), { status: 403 }),
      new Response(JSON.stringify({ error: 'invalid_draft_image' }), { status: 400 }),
    ];
    for (const response of responses) {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(response);
      const client = new R2UploadClient({ endpoint: 'https://upload.example.test', fetch: fetchImpl, getIdToken: async () => 'tok' });
      const storage = new R2StorageService(client);
      await expect(promoteListeningV2DraftImage('temp/images/u1/map.png', { storage, retryDelayMs: 0 }))
        .rejects.toMatchObject({ code: 'owner_mismatch', message: LISTENING_V2_TEMP_IMAGE_URL_ERROR });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    makeMoveResult({ success: false }),
    makeMoveResult({ newUrl: 'https://r2.example.com/temp/images/u1/map.png' }),
    makeMoveResult({ newUrl: 'http://r2.example.com/images/u1/map.png' }),
  ])('rejects invalid promoteDraftImage payload (%o) safely without retrying', async (badMove) => {
    const storage = createStorageMock({ promoteDraftImage: vi.fn().mockResolvedValue(badMove) });
    await expect(uploadListeningV2VisualImage(makeFile('map.png', 'image/png'), { storage, retryDelayMs: 0 }))
      .rejects.toMatchObject({ code: 'promote_failed', tempKey: 'temp/images/u1/map.png' });
    expect(storage.promoteDraftImage).toHaveBeenCalledTimes(1);
  });

  it('validates pasted URLs (rejects /temp/, http://, //, javascript:; accepts https://)', () => {
    expect(validateListeningV2PastedImageUrl('https://r2.example.com/temp/images/u1/map.png')).toEqual({
      ok: false, code: 'temp_url', message: LISTENING_V2_TEMP_IMAGE_URL_ERROR,
    });
    expect(validateListeningV2PastedImageUrl('http://cdn.example.com/map.png')).toEqual({
      ok: false, code: 'unsafe_url', message: 'Enter a valid https:// image URL.',
    });
    expect(validateListeningV2PastedImageUrl('//cdn.example.com/map.png')).toMatchObject({ ok: false, code: 'unsafe_url' });
    expect(validateListeningV2PastedImageUrl('javascript:alert(1)')).toMatchObject({ ok: false, code: 'unsafe_url' });
    expect(validateListeningV2PastedImageUrl('  https://cdn.example.com/images/map.png  ')).toEqual({
      ok: true, url: 'https://cdn.example.com/images/map.png',
    });
  });

  it('aborts cleanly before upload, during in-flight XHR upload, and during in-flight promote', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const storageBefore = createStorageMock();
    await expect(uploadListeningV2VisualImage(makeFile('map.png', 'image/png'), { storage: storageBefore, signal: preAborted.signal }))
      .rejects.toMatchObject({ code: 'aborted' });
    expect(storageBefore.uploadFile).not.toHaveBeenCalled();

    const uploadAbort = new AbortController();
    const xhr = makeAbortableXhr();
    const authFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      key: 'temp/images/u1/map.png',
      uploadUrl: 'https://upload.example.test/upload?grant=g1',
      publicUrl: 'https://r2.example.com/temp/images/u1/map.png',
      moveGrant: 'm1',
      expiresAt: Date.now() + 60_000,
    }), { status: 200 }));
    const uploadStorage = new R2StorageService(new R2UploadClient({
      endpoint: 'https://upload.example.test', fetch: authFetch, getIdToken: async () => 'tok', xhrFactory: () => xhr,
    }));
    const uploadPromise = uploadListeningV2VisualImage(makeFile('map.png', 'image/png'), { storage: uploadStorage, signal: uploadAbort.signal });
    await vi.waitFor(() => expect(xhr.send).toHaveBeenCalledTimes(1));
    uploadAbort.abort();
    await expect(uploadPromise).rejects.toMatchObject({ code: 'aborted' });
    expect(xhr.abort).toHaveBeenCalledTimes(1);

    const promoteAbort = new AbortController();
    const promoteFetch = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
    }));
    const promoteStorage = new R2StorageService(new R2UploadClient({
      endpoint: 'https://upload.example.test', fetch: promoteFetch, getIdToken: async () => 'tok',
    }));
    const promotePromise = promoteListeningV2DraftImage('temp/images/u1/map.png', { storage: promoteStorage, signal: promoteAbort.signal });
    await vi.waitFor(() => expect(promoteFetch).toHaveBeenCalledTimes(1));
    promoteAbort.abort();
    await expect(promotePromise).rejects.toMatchObject({ code: 'aborted', tempKey: 'temp/images/u1/map.png' });
  });
});
