import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearResultHandleClientCache,
  isResultHandleWorkerConfigured,
  mintResultHandle,
  mintResultHandlesBatch,
  resolveResultHandle,
  ResultHandleClientError,
} from './resultHandleClient';

const { authState, authListeners } = vi.hoisted(() => {
  const listeners: Array<(user: { uid: string } | null) => void> = [];
  const state = {
    currentUser: null as null | {
      uid: string;
      getIdToken: (force?: boolean) => Promise<string>;
    },
  };
  return { authState: state, authListeners: listeners };
});

vi.mock('./firebase', () => ({
  auth: {
    get currentUser() {
      return authState.currentUser;
    },
    onAuthStateChanged(cb: (user: { uid: string } | null) => void) {
      authListeners.push(cb);
      return () => {};
    },
  },
}));

const VALID_HANDLE_A = `rh1_k1_${'A'.repeat(48)}`;
const VALID_HANDLE_B = `rh1_k1_${'B'.repeat(48)}`;
const BASE_URL = 'https://luyentap-result-handles.iamhuwng.workers.dev';

describe('resultHandleClient', () => {
  beforeEach(() => {
    clearResultHandleClientCache();
    authState.currentUser = {
      uid: 'user-1',
      getIdToken: vi.fn(async () => 'id-token-user-1'),
    };
  });

  it('validates worker origin configuration strictly', () => {
    expect(isResultHandleWorkerConfigured({ VITE_RESULT_HANDLE_WORKER_URL: BASE_URL })).toBe(true);
    expect(isResultHandleWorkerConfigured({ VITE_RESULT_HANDLE_WORKER_URL: 'http://localhost:8787' })).toBe(true);
    expect(isResultHandleWorkerConfigured({ VITE_RESULT_HANDLE_WORKER_URL: '' })).toBe(false);
    expect(isResultHandleWorkerConfigured({ VITE_RESULT_HANDLE_WORKER_URL: 'http://example.com' })).toBe(false);
    expect(isResultHandleWorkerConfigured({ VITE_RESULT_HANDLE_WORKER_URL: `${BASE_URL}/extra` })).toBe(false);
  });

  it('caches bidirectional resolve/mint lookups per uid and invalidates on auth switch', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/results/handles/resolve')) {
        return new Response(JSON.stringify({ kind: 'rtdb_result', resultId: 'res-1' }), { status: 200 });
      }
      return new Response(JSON.stringify({ handle: VALID_HANDLE_A }), { status: 200 });
    });

    const resolved = await resolveResultHandle(VALID_HANDLE_A, {
      baseUrl: BASE_URL,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(resolved).toEqual({ kind: 'rtdb_result', resultId: 'res-1' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Repeat resolve hits cache (0 extra fetches)
    const resolvedAgain = await resolveResultHandle(VALID_HANDLE_A, {
      baseUrl: BASE_URL,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(resolvedAgain).toEqual(resolved);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Reverse mint for same target & uid hits cache (0 extra fetches)
    const minted = await mintResultHandle({ kind: 'rtdb_result', resultId: 'res-1' }, {
      baseUrl: BASE_URL,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(minted).toBe(VALID_HANDLE_A);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Switch authenticated user -> cache clears immediately and re-fetches!
    authState.currentUser = {
      uid: 'user-2',
      getIdToken: vi.fn(async () => 'id-token-user-2'),
    };
    for (const listener of authListeners) listener({ uid: 'user-2' });

    await resolveResultHandle(VALID_HANDLE_A, {
      baseUrl: BASE_URL,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('supports partial cache hits and null entries in mintResultHandlesBatch', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/results/handles/mint')) {
        return new Response(JSON.stringify({ handle: VALID_HANDLE_A }), { status: 200 });
      }
      const parsed = JSON.parse(String(init?.body)) as { targets: unknown[] };
      expect(parsed.targets).toHaveLength(2);
      return new Response(JSON.stringify({ handles: [VALID_HANDLE_B, null] }), { status: 200 });
    });

    // Warm cache for res-1
    await mintResultHandle({ kind: 'rtdb_result', resultId: 'res-1' }, {
      baseUrl: BASE_URL,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const batch = await mintResultHandlesBatch(
      [
        { kind: 'rtdb_result', resultId: 'res-1' },
        { kind: 'rtdb_result', resultId: 'res-2' },
        { kind: 'rtdb_result', resultId: 'res-denied' },
      ],
      { baseUrl: BASE_URL, fetchImpl: fetchMock as unknown as typeof fetch },
    );

    expect(batch).toEqual([VALID_HANDLE_A, VALID_HANDLE_B, null]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('maps HTTP status codes and unconfigured/malformed states fail-closed', async () => {
    await expect(resolveResultHandle(VALID_HANDLE_A, { env: {} }))
      .rejects.toMatchObject({ code: 'not_configured' });

    const errorCases: Array<[number, string]> = [
      [400, 'invalid_handle'],
      [401, 'unauthorized'],
      [403, 'forbidden'],
      [404, 'not_found'],
      [429, 'rate_limited'],
      [503, 'server_unavailable'],
    ];

    for (const [status, expectedCode] of errorCases) {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: expectedCode }), { status }));
      await expect(resolveResultHandle(VALID_HANDLE_A, {
        baseUrl: BASE_URL,
        fetchImpl: fetchMock as unknown as typeof fetch,
      })).rejects.toMatchObject({ code: expectedCode, status });
    }

    // Malformed handle in mint response fails closed with invalid_response
    const malformedMint = vi.fn(async () => new Response(JSON.stringify({ handle: 'not_an_opaque_handle' }), { status: 200 }));
    await expect(mintResultHandle({ kind: 'rtdb_result', resultId: 'res-bad' }, {
      baseUrl: BASE_URL,
      fetchImpl: malformedMint as unknown as typeof fetch,
    })).rejects.toBeInstanceOf(ResultHandleClientError);
  });
});
