import { describe, expect, it, vi } from 'vitest';
import { createUploadWorker } from '../worker.js';
import {
  createHomeworkIntegrityRepository,
  createHomeworkIntegrityWorkerHandlers,
  issueIntegrityAttemptToken,
} from '../src/upload-worker/homework-integrity/test-barrel.ts';

// Helper that encodes values into Firestore REST shape for test assertions
function fsVal(v: unknown): Record<string, unknown> {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(fsVal) } };
  return { mapValue: { fields: fsFields(v as Record<string, unknown>) } };
}
function fsFields(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fsVal(v)]));
}

describe('Homework Integrity v2 Worker lifecycle & fetch-budget contracts', () => {
  it('dispatches pre-authenticate text/plain HKDF attemptToken beacon and rate-limits once', async () => {
    const rateLimiter = { limit: vi.fn(async () => ({ success: true })) };
    const batchSpy = vi.fn(async () => ({
      acceptedBatchIds: ['b-1'],
      telemetryIncomplete: false,
      attemptToken: 'refreshed-token',
    }));
    const worker = createUploadWorker({
      now: () => 1_700_000_000_000,
      firebaseVerifier: { verifyIdToken: vi.fn(async () => { throw new Error('must not be called for text/plain beacon'); }) },
      homeworkIntegrityHandlers: createHomeworkIntegrityWorkerHandlers({ batch: batchSpy }),
    });
    const secret = 'test-delivery-secret';
    const token = await issueIntegrityAttemptToken(secret, {
      uid: 'student-1',
      attemptId: 'hw_att_123',
      exp: 1_700_000_060_000,
    });

    const response = await worker.fetch(
      new Request('https://r2-upload-signer.iamhuwng.workers.dev/api/homework/integrity/batch', {
        method: 'POST',
        headers: {
          Origin: 'https://hocthem.net',
          'Content-Type': 'text/plain;charset=UTF-8',
        },
        body: JSON.stringify({
          attemptId: 'hw_att_123',
          batchId: 'b-1',
          clientId: 'tab-1',
          seq: 1,
          events: [{ type: 'blocked_paste', at: 1_700_000_000_000 }],
          writingPoints: [{ at: 1_700_000_000_000, wordCount: 42, activeTypingSeconds: 30 }],
          chainHash: 'h1',
          attemptToken: token,
        }),
      }),
      {
        ALLOWED_ORIGINS: 'https://hocthem.net',
        LISTENING_DELIVERY_SECRET: secret,
        UPLOAD_RATE_LIMITER: rateLimiter,
      },
      {} as ExecutionContext,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      acceptedBatchIds: ['b-1'],
      telemetryIncomplete: false,
      attemptToken: 'refreshed-token',
    });
    expect(rateLimiter.limit).toHaveBeenCalledTimes(1);
    expect(rateLimiter.limit).toHaveBeenCalledWith({ key: 'homework-integrity:batch:student-1:unknown' });
    expect(batchSpy).toHaveBeenCalledWith(expect.objectContaining({
      attemptId: 'hw_att_123',
      uid: 'student-1',
      writingPoints: [{ at: 1_700_000_000_000, wordCount: 42, activeTypingSeconds: 30 }],
    }));
  });

  it('persists listeningVersionId for contentKind=ielts_listening, avoids hot-doc CAS on homework_assignments, and stays within <= 9 subrequests', async () => {
    let fetchCount = 0;
    const committedWrites: Array<Record<string, unknown>> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      fetchCount += 1;
      const url = String(input);
      if (url.includes('system_flags/restore_in_progress.json')) return Response.json(false);
      if (url.endsWith('/documents/student_groups/grp-1')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/student_groups/grp-1',
          updateTime: '2026-12-18T00:00:00Z',
          fields: fsFields({ id: 'grp-1', teacherId: 'teacher-1', studentIds: ['student-1'] }),
        });
      }
      if (url.endsWith('/documents/homework_assignments/hw-1')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/homework_assignments/hw-1',
          updateTime: '2026-12-18T00:00:00Z',
          fields: fsFields({
            id: 'hw-1',
            createdBy: 'teacher-1',
            materialType: 'test',
            materialSkill: 'listening',
            integrityMode: 'monitored',
            target: { type: 'group', groupId: 'grp-1' },
            contentRef: { contentKind: 'ielts_listening', contentId: 'test-1', version: 'v2-pub-42' },
            scheduling: { availableFrom: 1000, dueDate: 9_999_999_999_999 },
            config: { maxAttempts: 2, lateSubmissionAllowed: false, timerMinutes: 30 },
            stats: { totalAssigned: 1, started: 0, submitted: 0, lateSubmissions: 0 },
          }),
        });
      }
      if (url.endsWith(':batchGet')) {
        const body = JSON.parse(String(init?.body)) as { documents: string[] };
        return Response.json(body.documents.map((doc) => ({ missing: doc })));
      }
      if (url.endsWith(':runQuery')) {
        return Response.json([]);
      }
      if (url.endsWith(':commit')) {
        const body = JSON.parse(String(init?.body)) as { writes: Array<Record<string, unknown>> };
        committedWrites.push(...body.writes);
        return Response.json({ writeResults: body.writes.map(() => ({})) });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const repo = createHomeworkIntegrityRepository({
      FIREBASE_PROJECT_ID: 'demo-luyentap-local',
      LOCAL_EMULATOR_AUTH: 'true',
      FIRESTORE_EMULATOR_URL: 'http://localhost:10305',
      FIREBASE_DB_URL: 'http://localhost:10304',
      LISTENING_DELIVERY_SECRET: 'test-secret',
    }, fetchMock);

    const started = await repo.start({
      request: { homeworkId: 'hw-1', operationId: '11111111-1111-4111-8111-111111111111' },
      uid: 'student-1',
      now: 1_700_000_000_000,
    });

    expect(started.attemptId).toMatch(/^hw_att_/);
    expect(started.mode).toBe('monitored');
    expect(started.guardFlags).toEqual({
      pastePrevention: true,
      copyOutDetection: true,
      bulkInputDetection: true,
    });
    expect(fetchCount).toBeLessThanOrEqual(9);

    const subWrite = committedWrites.find((w) => String((w.update as Record<string, unknown>)?.name ?? '').includes('/homework_submissions/'));
    expect((subWrite?.update as { fields: Record<string, unknown> }).fields.listeningVersionId).toEqual({ stringValue: 'v2-pub-42' });
    expect((subWrite?.update as { fields: Record<string, unknown> }).fields.integrityMode).toBeUndefined();

    const idemWrite = committedWrites.find((w) => String((w.update as Record<string, unknown>)?.name ?? '').includes('/homework_start_idempotency/'));
    expect((idemWrite?.update as { fields: { guardFlags: { mapValue: { fields: Record<string, unknown> } } } }).fields.guardFlags.mapValue.fields).toEqual({
      pastePrevention: { booleanValue: true },
      copyOutDetection: { booleanValue: true },
      bulkInputDetection: { booleanValue: true },
    });

    const statsTransform = committedWrites.find((w) => Boolean(w.transform));
    expect(statsTransform).toBeDefined();
    expect(statsTransform?.currentDocument).toBeUndefined();
  });

  it('rejects homework start when the targeted class has status === deleted', async () => {
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('system_flags/restore_in_progress.json')) return Response.json(false);
      if (url.includes('users/student-1.json')) return Response.json({ role: 'student' });
      if (url.includes('classes/class-del.json')) {
        return Response.json({ status: 'deleted', students: { 'student-1': true } });
      }
      if (url.endsWith('/documents/homework_assignments/hw-del')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/homework_assignments/hw-del',
          updateTime: '2026-12-18T00:00:00Z',
          fields: {
            id: { stringValue: 'hw-del' },
            createdBy: { stringValue: 'teacher-1' },
            materialId: { stringValue: 'reading-1' },
            materialType: { stringValue: 'reading-test' },
            integrityMode: { stringValue: 'monitored' },
            target: { mapValue: { fields: { type: { stringValue: 'class' }, classId: { stringValue: 'class-del' } } } },
            scheduling: { mapValue: { fields: { availableFrom: { integerValue: '1000' }, dueDate: { integerValue: '9999999999999' } } } },
            config: { mapValue: { fields: { maxAttempts: { integerValue: '1' } } } },
          },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const repo = createHomeworkIntegrityRepository({
      FIREBASE_PROJECT_ID: 'demo-luyentap-local',
      LOCAL_EMULATOR_AUTH: 'true',
      FIRESTORE_EMULATOR_URL: 'http://localhost:10305',
      FIREBASE_DB_URL: 'http://localhost:10304',
      LISTENING_DELIVERY_SECRET: 'test-secret',
    }, fetchMock);

    await expect(repo.start({
      request: { homeworkId: 'hw-del', operationId: '22222222-2222-4222-8222-222222222222' },
      uid: 'student-1',
      now: 1_700_000_000_000,
    })).rejects.toMatchObject({ status: 403, code: 'homework_forbidden' });
  });

  it('returns 413 body_too_large on oversized (>64 KB) authenticated JSON integrity batch', async () => {
    const worker = createUploadWorker({
      firebaseVerifier: {
        verifyAuthorizationHeader: async () => ({ valid: true, uid: 'student-1' }),
      },
      homeworkIntegrityHandlers: createHomeworkIntegrityWorkerHandlers(),
    });
    const oversized = JSON.stringify({
      attemptId: 'hw_att_1',
      batchId: 'b1',
      clientId: 'c1',
      seq: 1,
      chainHash: 'h',
      events: [{ type: 'exit_ended', at: 1_700_000_000_000, note: 'x'.repeat(70_000) }],
    });
    const res = await worker.fetch(
      new Request('https://worker.example/api/homework/integrity/batch', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:5174',
          Authorization: 'Bearer ok',
          'Content-Type': 'application/json',
        },
        body: oversized,
      }),
      {
        SPARE_ALLOWED_LOCALHOST_PORTS: '5173-5182',
        UPLOAD_RATE_LIMITER: { limit: async () => ({ success: true }) },
      },
    );
    expect(res.status).toBe(413);
    await expect(res.json()).resolves.toEqual({ error: 'body_too_large' });
  });
});
