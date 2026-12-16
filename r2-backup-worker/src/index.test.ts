import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerEnv } from './types';

const {
  verifyAdminTokenMock,
  clearStaleRestoreFlagMock,
  r2GetObjectAsJsonMock,
  r2PutObjectMock,
  r2ListObjectsMock,
  r2DeleteObjectMock,
} = vi.hoisted(() => ({
  verifyAdminTokenMock: vi.fn(),
  clearStaleRestoreFlagMock: vi.fn(async () => undefined),
  r2GetObjectAsJsonMock: vi.fn(),
  r2PutObjectMock: vi.fn(),
  r2ListObjectsMock: vi.fn(),
  r2DeleteObjectMock: vi.fn(),
}));

vi.mock('./auth/firebase-auth', async () => {
  const actual = await vi.importActual<typeof import('./auth/firebase-auth')>('./auth/firebase-auth');
  return {
    ...actual,
    verifyAdminToken: verifyAdminTokenMock,
  };
});

vi.mock('./backup/auto-backup', () => ({
  clearStaleRestoreFlag: clearStaleRestoreFlagMock,
}));

vi.mock('./utils/r2-client', () => ({
  BackupR2Client: class {
    getObjectAsJson = r2GetObjectAsJsonMock;
    putObject = r2PutObjectMock;
    listObjects = r2ListObjectsMock;
    deleteObject = r2DeleteObjectMock;
  },
}));

import worker from './index';

const WORKER_ORIGIN = 'https://r2-backup-worker.test';
const apiUrl = (...segments: string[]): string => `${WORKER_ORIGIN}/${['api', ...segments].join('/')}`;

const makeEnv = (): WorkerEnv => ({
  PRIMARY_R2: {} as R2Bucket,
  FIREBASE_PROJECT_ID: 'temp-a1437',
  FIREBASE_DB_URL: 'https://temp-a1437-default-rtdb.firebaseio.com',
  BACKUP_RETENTION_COUNT: '10',
  MEDIA_CHECKPOINT_INTERVAL: '6',
  ADMIN_UID: 'admin-uid',
  GOOGLE_SA_KEY: '{}',
  BACKUP_R2_ACCESS_KEY_ID: 'key',
  BACKUP_R2_SECRET_ACCESS_KEY: 'secret',
  BACKUP_R2_BUCKET_NAME: 'backup-bucket',
  BACKUP_R2_ENDPOINT: 'https://r2.example.test',
});

const makeCtx = (): ExecutionContext => ({
  waitUntil: vi.fn(),
  passThroughOnException: vi.fn(),
} as unknown as ExecutionContext);

describe('r2-backup-worker HTTP router', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    verifyAdminTokenMock.mockResolvedValue({ valid: true, uid: 'admin-uid' });
    r2GetObjectAsJsonMock.mockResolvedValue([]);
  });

  it('returns 404 for removed diagnostic upload, read, and purge routes', async () => {
    const env = makeEnv();
    const ctx = makeCtx();

    const uploadRes = await worker.fetch(
      new Request(apiUrl('diagnostic'), {
        method: 'POST',
        headers: {
          Origin: 'https://kahut1.web.app',
          Authorization: 'Bearer valid-admin-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ errorId: 'err-1' }),
      }),
      env,
      ctx,
    );
    expect(uploadRes.status).toBe(404);
    expect(await uploadRes.json()).toEqual({ error: 'Not found' });

    const readRes = await worker.fetch(
      new Request(apiUrl('diagnostic', 'err-1'), {
        method: 'GET',
        headers: {
          Origin: 'https://kahut1.web.app',
          Authorization: 'Bearer valid-admin-jwt',
        },
      }),
      env,
      ctx,
    );
    expect(readRes.status).toBe(404);
    expect(await readRes.json()).toEqual({ error: 'Not found' });

    const purgeRes = await worker.fetch(
      new Request(apiUrl('purge-diagnostics'), {
        method: 'POST',
        headers: {
          Origin: 'https://kahut1.web.app',
          Authorization: 'Bearer valid-admin-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ cutoffDate: '2026-01-01' }),
      }),
      env,
      ctx,
    );
    expect(purgeRes.status).toBe(404);
    expect(await purgeRes.json()).toEqual({ error: 'Not found' });

    expect(r2PutObjectMock).not.toHaveBeenCalled();
    expect(r2ListObjectsMock).not.toHaveBeenCalled();
    expect(r2DeleteObjectMock).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated diagnostic upload with 403 instead of accepting a shared token', async () => {
    verifyAdminTokenMock.mockResolvedValue({ valid: false, error: 'Invalid token' });

    const res = await worker.fetch(
      new Request(apiUrl('diagnostic'), {
        method: 'POST',
        headers: {
          Origin: 'https://kahut1.web.app',
          Authorization: 'Bearer legacy-shared-secret',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ errorId: 'err-unauth' }),
      }),
      makeEnv(),
      makeCtx(),
    );

    expect(res.status).toBe(403);
    expect(verifyAdminTokenMock).toHaveBeenCalledTimes(1);
    expect(r2PutObjectMock).not.toHaveBeenCalled();
  });

  it('keeps backup, reading-v2, and homework routes wired and responsive', async () => {
    const env = makeEnv();
    const ctx = makeCtx();
    r2GetObjectAsJsonMock.mockResolvedValueOnce([{ backupId: 'BK-1', status: 'complete' }]);

    const historyRes = await worker.fetch(
      new Request(apiUrl('backup', 'history'), {
        method: 'GET',
        headers: {
          Origin: 'https://kahut1.web.app',
          Authorization: 'Bearer valid-admin-jwt',
        },
      }),
      env,
      ctx,
    );
    expect(historyRes.status).toBe(200);
    expect(await historyRes.json()).toEqual([{ backupId: 'BK-1', status: 'complete' }]);
    expect(verifyAdminTokenMock).toHaveBeenCalledTimes(1);
    verifyAdminTokenMock.mockClear();

    const readingRes = await worker.fetch(
      new Request(apiUrl('reading-v2', 'submit'), {
        method: 'POST',
        headers: {
          Origin: 'https://kahut1.web.app',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      }),
      env,
      ctx,
    );
    expect(readingRes.status).toBe(403);
    expect(await readingRes.json()).toEqual({
      error: 'Missing Authorization header',
      message: 'Missing Authorization header',
    });

    const homeworkRes = await worker.fetch(
      new Request(apiUrl('homework', 'assignments'), {
        method: 'POST',
        headers: {
          Origin: 'https://kahut1.web.app',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      }),
      env,
      ctx,
    );
    expect(homeworkRes.status).toBe(401);
    expect(await homeworkRes.json()).toMatchObject({
      reasonCode: 'INVALID_ASSIGNMENT_REQUEST',
    });

    const refreshRes = await worker.fetch(
      new Request(apiUrl('homework', 'refresh-listening-v2-version'), {
        method: 'POST',
        headers: {
          Origin: 'https://kahut1.web.app',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      }),
      env,
      ctx,
    );
    expect(refreshRes.status).toBe(401);
    expect(await refreshRes.json()).toEqual({
      error: 'unauthorized',
      message: 'Missing Authorization header',
    });
    expect(verifyAdminTokenMock).not.toHaveBeenCalled();
  });
});
