import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createBookResultRouteHandle } from './bookResult.browser';
import {
  clearResultHandleClientCache,
  ResultHandleClientError,
} from './resultHandleClient';
import {
  buildOpaqueResultDetailLinkOrFail,
  formatResultHandleMintError,
  isTrustedNotificationWorkerConfigured,
  mintResultHandleOrFail,
  normalizeResultHandleTarget,
} from './resultHandleNavigation';
import { useOpaqueResultNavigation } from '../hooks/useOpaqueResultNavigation';

const { mockNavigateTo, mockToastError } = vi.hoisted(() => ({
  mockNavigateTo: vi.fn(),
  mockToastError: vi.fn(),
}));

vi.mock('../hooks/useAppNavigate', () => ({
  useAppNavigate: () => ({ navigateTo: mockNavigateTo, goBack: vi.fn() }),
}));

vi.mock('../components/modern', () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  },
}));

const WORKER_URL = 'https://luyentap-result-handles-spare.iamhuwng.workers.dev';
const HANDLE_A = `rh1_k1_${'a'.repeat(56)}`;
const HANDLE_B = `rh1_k1_${'b'.repeat(56)}`;
const BOOK_ADDRESS = {
  bookId: 'book-1',
  studentId: 'student-1',
  groupKey: 'g_activity_1',
  homeworkId: 'hw-1',
} as const;
const LEGACY_BOOK_HANDLE = createBookResultRouteHandle(BOOK_ADDRESS);

describe('resultHandleNavigation (fail-closed producer helper)', () => {
  beforeEach(() => {
    clearResultHandleClientCache();
    mockNavigateTo.mockReset();
    mockToastError.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('normalizes raw RTDB IDs, legacy br_ handles, opaque rh1_ handles, and structured targets', () => {
    expect(normalizeResultHandleTarget(HANDLE_A)).toEqual({ alreadyOpaque: true, handle: HANDLE_A });
    expect(normalizeResultHandleTarget('res-123')).toEqual({
      alreadyOpaque: false,
      target: { kind: 'rtdb_result', resultId: 'res-123' },
      legacyParam: 'res-123',
    });
    expect(normalizeResultHandleTarget(LEGACY_BOOK_HANDLE)).toEqual({
      alreadyOpaque: false,
      target: { kind: 'book_result', address: BOOK_ADDRESS },
      legacyParam: LEGACY_BOOK_HANDLE,
    });
    expect(normalizeResultHandleTarget('')).toBeNull();
    expect(normalizeResultHandleTarget('../escape')).toBeNull();
  });

  it('degrades cleanly to legacy links ONLY when VITE_RESULT_HANDLE_WORKER_URL is unset', async () => {
    const fetchSpy = vi.fn();
    await expect(
      mintResultHandleOrFail('res-1', { env: {}, fetchImpl: fetchSpy }),
    ).resolves.toBe('res-1');
    await expect(
      mintResultHandleOrFail(LEGACY_BOOK_HANDLE, { env: {}, fetchImpl: fetchSpy }),
    ).resolves.toBe(LEGACY_BOOK_HANDLE);
    await expect(
      buildOpaqueResultDetailLinkOrFail('res-1', { env: {}, fetchImpl: fetchSpy }),
    ).resolves.toBe('/result/res-1');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('mints rh1_ handles for RTDB and legacy br_ inputs when Worker URL is configured', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body)) as { target: { kind: string } };
      return new Response(
        JSON.stringify({ handle: parsed.target.kind === 'book_result' ? HANDLE_B : HANDLE_A }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const rtdbHandle = await mintResultHandleOrFail('res-rtdb-1', {
      env: { VITE_RESULT_HANDLE_WORKER_URL: WORKER_URL },
      uid: 'student-1',
      getIdToken: async () => 'token-1',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(rtdbHandle).toBe(HANDLE_A);

    const bookHandle = await mintResultHandleOrFail(LEGACY_BOOK_HANDLE, {
      env: { VITE_RESULT_HANDLE_WORKER_URL: WORKER_URL },
      uid: 'student-1',
      getIdToken: async () => 'token-1',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(bookHandle).toBe(HANDLE_B);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fails closed on 403, 404, 500, malformed handle, and timeout when Worker URL is configured', async () => {
    const baseOpts = {
      env: { VITE_RESULT_HANDLE_WORKER_URL: WORKER_URL },
      uid: 'student-1',
      getIdToken: async () => 'token-1',
    };

    // 403 forbidden
    await expect(
      mintResultHandleOrFail('res-403', {
        ...baseOpts,
        fetchImpl: vi.fn(async () => new Response(JSON.stringify({ code: 'forbidden' }), { status: 403 })) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'forbidden', status: 403 });

    // 404 not_found
    await expect(
      mintResultHandleOrFail('res-404', {
        ...baseOpts,
        fetchImpl: vi.fn(async () => new Response(JSON.stringify({ code: 'not_found' }), { status: 404 })) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'not_found', status: 404 });

    // 503 server_unavailable
    await expect(
      mintResultHandleOrFail('res-503', {
        ...baseOpts,
        fetchImpl: vi.fn(async () => new Response(JSON.stringify({ code: 'unavailable' }), { status: 503 })) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'server_unavailable', status: 503 });

    // Malformed handle in 200 response
    await expect(
      mintResultHandleOrFail('res-malformed', {
        ...baseOpts,
        fetchImpl: vi.fn(async () => new Response(JSON.stringify({ handle: 'raw-not-opaque' }), { status: 200 })) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'invalid_response', status: 502 });

    // Timeout aborts fetch and fails closed as network_failure
    const slowFetch = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );
    await expect(
      mintResultHandleOrFail('res-timeout', {
        ...baseOpts,
        timeoutMs: 25,
        fetchImpl: slowFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'network_failure' });

    // User-facing copy checks
    expect(formatResultHandleMintError(new ResultHandleClientError('forbidden', 403))).toBe(
      'You do not have access to open this result.',
    );
    expect(formatResultHandleMintError(new ResultHandleClientError('not_found', 404))).toBe(
      'This result is no longer available.',
    );
    expect(formatResultHandleMintError(new ResultHandleClientError('network_failure', 0))).toBe(
      'Could not open this result right now. Please try again.',
    );
  });

  it('guards trusted notification worker configuration cleanly', () => {
    expect(isTrustedNotificationWorkerConfigured({})).toBe(false);
    expect(isTrustedNotificationWorkerConfigured({ VITE_NOTIFICATION_COMMAND_WORKER_URL: '   ' })).toBe(false);
    expect(
      isTrustedNotificationWorkerConfigured({
        VITE_NOTIFICATION_COMMAND_WORKER_URL: 'https://luyentap-notification-command.iamhuwng.workers.dev',
      }),
    ).toBe(true);
  });

  describe('useOpaqueResultNavigation hook', () => {
    function TestHarness({
      onResult,
    }: {
      readonly onResult?: (ok: boolean) => void;
    }) {
      const { openResultDetail, openAcademicRecordResult } = useOpaqueResultNavigation();
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              void openResultDetail('res-a', { state: { tag: 'a' } }).then((ok) => onResult?.(ok));
            }}
          >
            Open A
          </button>
          <button
            type="button"
            onClick={() => {
              void openResultDetail('res-b', { state: { tag: 'b' } }).then((ok) => onResult?.(ok));
            }}
          >
            Open B
          </button>
          <button
            type="button"
            onClick={() => {
              void openAcademicRecordResult('res-record').then((ok) => onResult?.(ok));
            }}
          >
            Open Record
          </button>
        </div>
      );
    }

    it('navigates synchronously with legacy ID when Worker URL is unset', () => {
      vi.stubEnv('VITE_RESULT_HANDLE_WORKER_URL', '');
      render(<TestHarness />);
      fireEvent.click(screen.getByText('Open A'));
      expect(mockNavigateTo).toHaveBeenCalledWith('RESULT_DETAIL', { resultId: 'res-a' }, { state: { tag: 'a' } });

      fireEvent.click(screen.getByText('Open Record'));
      expect(mockNavigateTo).toHaveBeenCalledWith('STUDENT_ACADEMIC_RECORD', undefined, {
        query: { result: 'res-record' },
      });
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it('prevents navigation and shows honest error toast on mint failure when Worker URL is configured', async () => {
      vi.stubEnv('VITE_RESULT_HANDLE_WORKER_URL', WORKER_URL);
      const originalFetch = globalThis.fetch;
      const results: boolean[] = [];
      // Mock firebase auth via unauthenticated failure when Worker URL is set -> fails closed!
      globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ code: 'forbidden' }), { status: 403 })) as unknown as typeof fetch;
      try {
        render(<TestHarness onResult={(ok) => results.push(ok)} />);
        fireEvent.click(screen.getByText('Open A'));
        await waitFor(() => {
          expect(mockToastError).toHaveBeenCalledTimes(1);
        });
        expect(mockNavigateTo).not.toHaveBeenCalled();
        expect(results).toEqual([false]);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('cancels stale rapid clicks and ignores resolution after unmount without error toast', async () => {
      vi.stubEnv('VITE_RESULT_HANDLE_WORKER_URL', WORKER_URL);
      const { auth } = await import('./firebase');
      const prevUser = (auth as { currentUser: unknown }).currentUser;
      (auth as { currentUser: unknown }).currentUser = {
        uid: 'student-1',
        getIdToken: vi.fn(async () => 'id-token'),
      };

      const pendingResolvers: Array<(res: Response) => void> = [];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(
        () => new Promise<Response>((resolve) => {
          pendingResolvers.push(resolve);
        }),
      ) as unknown as typeof fetch;

      try {
        const { unmount } = render(<TestHarness />);
        fireEvent.click(screen.getByText('Open A'));
        fireEvent.click(screen.getByText('Open B'));

        await waitFor(() => {
          expect(pendingResolvers.length).toBe(2);
        });

        // Resolve the first (stale) click first -> must be ignored!
        await act(async () => {
          pendingResolvers[0]!(new Response(JSON.stringify({ handle: HANDLE_A }), { status: 200 }));
        });
        expect(mockNavigateTo).not.toHaveBeenCalled();

        // Resolve the second (latest) click -> navigates with HANDLE_B!
        await act(async () => {
          pendingResolvers[1]!(new Response(JSON.stringify({ handle: HANDLE_B }), { status: 200 }));
        });
        await waitFor(() => {
          expect(mockNavigateTo).toHaveBeenCalledWith(
            'RESULT_DETAIL',
            { resultId: HANDLE_B },
            { state: { tag: 'b' } },
          );
        });
        expect(mockNavigateTo).toHaveBeenCalledTimes(1);

        // Unmount while a third click is in flight -> no navigation, no toast
        fireEvent.click(screen.getByText('Open Record'));
        await waitFor(() => {
          expect(pendingResolvers.length).toBe(3);
        });
        unmount();
        await act(async () => {
          pendingResolvers[2]!(new Response(JSON.stringify({ code: 'unavailable' }), { status: 503 }));
        });
        expect(mockToastError).not.toHaveBeenCalled();
        expect(mockNavigateTo).toHaveBeenCalledTimes(1);
      } finally {
        globalThis.fetch = originalFetch;
        (auth as { currentUser: unknown }).currentUser = prevUser;
      }
    });
  });
});
