import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveUploadSignerWorkerOrigin } from './homeworkAssignmentClient';
import {
  purgeStudentIntegrityRecords,
  resetHomeworkAttempt,
  startHomeworkAttempt,
  submitHomeworkSkillAttempt,
} from './homeworkAttemptClient';
import { uploadIntegrityBatch } from './homeworkIntegrityBatchClient';

vi.mock('firebase/auth', () => ({
  getAuth: () => ({
    currentUser: {
      uid: 'student-1',
      getIdToken: async () => 'firebase-id-token',
    },
  }),
}));

describe('resolveUploadSignerWorkerOrigin', () => {
  it('prefers explicit VITE_R2_UPLOAD_WORKER_URL and never falls back to Book Worker env vars', () => {
    expect(resolveUploadSignerWorkerOrigin({
      VITE_R2_UPLOAD_WORKER_URL: 'https://custom-upload.example.com/',
    })).toBe('https://custom-upload.example.com');
  });

  it('falls back safely to Spare QA or Production r2-upload-signer when unset', () => {
    expect(resolveUploadSignerWorkerOrigin({
      VITE_FIREBASE_PROJECT_ID: 'luyentap-pdf-qa-20261021',
    })).toBe('https://luyentap-qualification-upload-signer.iamhuwng.workers.dev');

    expect(resolveUploadSignerWorkerOrigin({
      VITE_FIREBASE_PROJECT_ID: 'temp-a1437',
    })).toBe('https://r2-upload-signer.iamhuwng.workers.dev');
  });
});

describe('homeworkAttemptClient & homeworkIntegrityBatchClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('starts an attempt and returns guardFlags, shuffleSeed, and attemptToken', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      attemptId: 'hw_att_123',
      mode: 'monitored',
      expireAt: 99999,
      guardFlags: { pastePrevention: true, copyOutDetection: true, bulkInputDetection: true },
      shuffleSeed: 'hw_att_123',
      attemptToken: 'tok.sig',
    }), { status: 200 }));

    const result = await startHomeworkAttempt(
      { homeworkId: 'hw-1', operationId: '11111111-1111-4111-8111-111111111111' },
      { workerOrigin: 'http://localhost:8793', fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(result).toEqual({
      attemptId: 'hw_att_123',
      mode: 'monitored',
      expireAt: 99999,
      guardFlags: { pastePrevention: true, copyOutDetection: true, bulkInputDetection: true },
      shuffleSeed: 'hw_att_123',
      attemptToken: 'tok.sig',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:8793/api/homework/attempts/start',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('routes skill submit, reset, and super_admin purge to the exact r2-upload-signer endpoints', async () => {
    const urls: string[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      urls.push(String(url));
      if (String(url).endsWith('/submit')) {
        return new Response(JSON.stringify({ resultId: 'writing_hw_abc', attemptId: 'hw_att_123' }), { status: 200 });
      }
      if (String(url).endsWith('/reset')) {
        return new Response(JSON.stringify({
          eventId: 'hw_reset_1',
          notificationEligible: true,
          submissionsDeleted: 1,
          resultsDeleted: 1,
          resultCleanupComplete: true,
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ cursor: '1', hasMore: true, deleted: 2 }), { status: 200 });
    });
    const opts = { workerOrigin: 'http://localhost:8793', fetchImpl: fetchMock as unknown as typeof fetch };

    await submitHomeworkSkillAttempt({
      skill: 'writing',
      attemptId: 'hw_att_123',
      homeworkId: 'hw-1',
      testId: 'test-1',
      payload: { tasks: [] },
    }, opts);
    await resetHomeworkAttempt({ homeworkId: 'hw-1', studentId: 'student-1' }, opts);
    await purgeStudentIntegrityRecords({ targetUid: 'student-1' }, opts);

    expect(urls).toEqual([
      'http://localhost:8793/api/homework/writing/submit',
      'http://localhost:8793/api/homework/attempts/reset',
      'http://localhost:8793/api/account/purge-student-integrity',
    ]);
  });

  it('sends text/plain beacon fallback with attemptToken when Firebase ID token is unavailable', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      acceptedBatchIds: ['b-1'],
      telemetryIncomplete: false,
      attemptToken: 'tok.refreshed',
    }), { status: 200 }));

    const result = await uploadIntegrityBatch({
      attemptId: 'hw_att_123',
      batchId: 'b-1',
      clientId: 'tab-1',
      seq: 1,
      events: [{ type: 'blocked_paste', at: 1000 }],
      chainHash: 'hash-1',
      attemptToken: 'tok.initial',
      keepalive: true,
    }, {
      workerOrigin: 'http://localhost:8793',
      fetchImpl: fetchMock as unknown as typeof fetch,
      getIdToken: async () => null,
    });

    expect(result).toEqual({
      ok: true,
      status: 200,
      acceptedBatchIds: ['b-1'],
      telemetryIncomplete: false,
      attemptToken: 'tok.refreshed',
    });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('text/plain;charset=UTF-8');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(init.keepalive).toBe(true);
    expect(JSON.parse(String(init.body))).toMatchObject({ attemptToken: 'tok.initial', batchId: 'b-1' });
  });
});
