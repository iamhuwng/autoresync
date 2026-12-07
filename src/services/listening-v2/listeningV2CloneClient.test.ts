import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetIdToken = vi.fn().mockResolvedValue('id-token-123');

vi.mock('firebase/auth', () => ({
  getAuth: () => ({
    currentUser: {
      uid: 'teacher_1',
      getIdToken: mockGetIdToken,
    },
  }),
}));

import { clonePublicListeningV2PartViaWorker } from './listeningV2CloneClient';

describe('clonePublicListeningV2PartViaWorker', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'https://worker.example.com/');
    vi.clearAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
  });

  it('posts to /api/listening-v2/clone-part with auth header, client version, and idempotent operationId', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          replayed: false,
          partMaterialId: 'lisv2_clone_1',
          versionId: 'lisv2_clone_1_v1',
          assetId: 'lisv2_ca_1',
          metadata: { testId: 'lisv2_clone_1' },
          summary: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await clonePublicListeningV2PartViaWorker({
      sourcePartId: 'pub_part_1',
      sourceVersionId: 'pub_part_1_v1',
      operationId: 'op-fixed-123',
    });

    expect(result.partMaterialId).toBe('lisv2_clone_1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://worker.example.com/api/listening-v2/clone-part');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer id-token-123');
    expect(init.headers['X-Listening-V2-Client-Version']).toBeTruthy();
    expect(JSON.parse(init.body)).toEqual({
      sourcePartId: 'pub_part_1',
      sourceVersionId: 'pub_part_1_v1',
      operationId: 'op-fixed-123',
    });
  });

  it('surfaces server error message on failure', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: 'audio_too_large', message: 'Source Part audio exceeds the 50 MB clone limit.' }),
        { status: 413, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    await expect(
      clonePublicListeningV2PartViaWorker({
        sourcePartId: 'pub_part_1',
        sourceVersionId: 'pub_part_1_v1',
      }),
    ).rejects.toThrow('Source Part audio exceeds the 50 MB clone limit.');
  });
});
