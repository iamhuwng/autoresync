import { createHash, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createUploadWorker } from '../worker.js';
import {
  createTeacherInviteWorkerHandlers,
  type TeacherInviteAtomicUpdate,
  type TeacherInviteRedeemClaims,
  type TeacherInviteWorkerEnv,
} from '../src/upload-worker/teacher-invite/worker.ts';

const ALLOWED_ORIGIN = 'https://hocthem.net';
const NOW = 1_800_000_000_000;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const isRestoreActiveInRules = (flag: unknown): boolean => {
  if (flag === null || flag === undefined || flag === false || flag === 0 || flag === '') {
    return false;
  }
  if (flag === true) return true;
  if (typeof flag === 'object' && !Array.isArray(flag)) {
    const rec = flag as Record<string, unknown>;
    return !(rec.active === false && rec.inProgress !== true);
  }
  if (typeof flag === 'string') return flag !== 'false';
  return true;
};

/**
 * In-memory atomic RTDB simulator enforcing the exact database.rules.json
 * invariants inside commitAtomicRedemption (restore_in_progress, restore_epoch,
 * active unexpired invite, active student user, unused audit id).
 */
const createAtomicMemoryDatabase = (
  seed: Record<string, unknown> = {},
  clock: () => number = () => NOW,
) => {
  const values = new Map<string, unknown>(
    Object.entries(seed).map(([key, value]) => [key, structuredClone(value)]),
  );

  const setPath = (path: string, value: unknown) => {
    if (values.has(path) || path.startsWith('audit_logs/') || path.startsWith('system_flags/')) {
      if (value === null) values.delete(path);
      else values.set(path, structuredClone(value));
      return;
    }
    const parts = path.split('/');
    const parentPath = parts.slice(0, 2).join('/');
    const field = parts.slice(2).join('/');
    if (!field) {
      if (value === null) values.delete(parentPath);
      else values.set(parentPath, structuredClone(value));
      return;
    }
    const parent = structuredClone((values.get(parentPath) as Record<string, unknown> | undefined) ?? {});
    parent[field] = structuredClone(value);
    values.set(parentPath, parent);
  };

  const applyAtomicCommit = (
    uid: string,
    claims: TeacherInviteRedeemClaims,
    updates: readonly TeacherInviteAtomicUpdate[],
  ): 'committed' | 'permission_denied' => {
    const nowMs = clock();
    if (claims.ti_op !== 'redeem' || claims.ti_until < nowMs) return 'permission_denied';

    const restoreFlag = values.get('system_flags/restore_in_progress') ?? null;
    if (isRestoreActiveInRules(restoreFlag)) return 'permission_denied';

    const rawEpoch = values.get('system_flags/restore_epoch');
    const currentEpoch = typeof rawEpoch === 'number' ? rawEpoch : 0;
    if (currentEpoch !== claims.ti_epoch) return 'permission_denied';

    const user = values.get(`users/${uid}`) as Record<string, unknown> | undefined;
    const invite = values.get(`invitations/${claims.ti_code}`) as Record<string, unknown> | undefined;
    if (!user || user.role !== 'student' || user.status !== 'active' || user.forceReauth === true) {
      return 'permission_denied';
    }
    if (!invite || invite.status !== 'active') return 'permission_denied';
    if (typeof invite.expiresAt === 'number' && invite.expiresAt < nowMs) return 'permission_denied';
    if (values.has(`audit_logs/${claims.ti_audit}`)) return 'permission_denied';

    for (const update of updates) {
      setPath(update.path, update.value);
    }
    return 'committed';
  };

  return {
    values,
    setPath,
    readValue: vi.fn(async (path: string) => (
      values.has(path) ? structuredClone(values.get(path)) : null
    )),
    commitAtomicRedemption: vi.fn(async (
      uid: string,
      claims: TeacherInviteRedeemClaims,
      updates: readonly TeacherInviteAtomicUpdate[],
    ) => applyAtomicCommit(uid, claims, updates)),
  };
};

const makeEnv = (overrides: Partial<TeacherInviteWorkerEnv> = {}): TeacherInviteWorkerEnv => ({
  FIREBASE_PROJECT_ID: 'temp-a1437',
  FIREBASE_DB_URL: 'https://temp-a1437-default-rtdb.firebaseio.com',
  FIREBASE_WEB_API_KEY: 'test-web-api-key',
  BOOK_HOMEWORK_SERVICE_IDENTITY: 'book-homework-runtime@temp-a1437.iam.gserviceaccount.com',
  BOOK_HOMEWORK_GOOGLE_SA_KEY: JSON.stringify({
    client_email: 'book-homework-runtime@temp-a1437.iam.gserviceaccount.com',
    private_key: 'test-key',
  }),
  GOOGLE_SA_KEY: JSON.stringify({
    client_email: 'firebase-adminsdk-fbsvc@temp-a1437.iam.gserviceaccount.com',
    private_key: 'test-admin-key',
  }),
  STUDENT_AUTH_ROUTES_ENABLED: 'enabled',
  STUDENT_AUTH_ALLOWED_ORIGINS: ALLOWED_ORIGIN,
  UPLOAD_RATE_LIMITER: {
    limit: vi.fn(async () => ({ success: true })),
  },
  ...overrides,
});

const makeRequest = (
  body?: unknown,
  options: {
    url?: string;
    origin?: string | null;
    method?: string;
    authorization?: string | null;
    contentType?: string | null;
    ip?: string;
    extraHeaders?: Record<string, string>;
  } = {},
) => {
  const headers = new Headers();
  if (options.origin !== null) {
    headers.set('Origin', options.origin ?? ALLOWED_ORIGIN);
  }
  if (options.authorization !== null) {
    headers.set('Authorization', options.authorization ?? 'Bearer valid-id-token');
  }
  if (options.ip) {
    headers.set('CF-Connecting-IP', options.ip);
  }
  if (options.contentType !== null && (body !== undefined || options.contentType)) {
    headers.set('Content-Type', options.contentType ?? 'application/json');
  }
  if (options.extraHeaders) {
    for (const [k, v] of Object.entries(options.extraHeaders)) {
      headers.set(k, v);
    }
  }
  const serializedBody = typeof body === 'string'
    ? body
    : body !== undefined
      ? JSON.stringify(body)
      : undefined;

  return new Request(options.url ?? 'https://r2-upload-signer.iamhuwng.workers.dev/auth/teacher-invite/redeem', {
    method: options.method ?? 'POST',
    headers,
    ...(serializedBody !== undefined ? { body: serializedBody } : {}),
  });
};

const activeStudentSeed = (uid = 'student-1', extra: Record<string, unknown> = {}) => ({
  uid,
  email: 'student@example.com',
  displayName: 'Test Student',
  role: 'student',
  status: 'active',
  forceReauth: false,
  ...extra,
});

const activeInviteSeed = (code = 'ABC123', extra: Record<string, unknown> = {}) => ({
  code,
  createdBy: 'admin-1',
  createdAt: NOW - 10_000,
  expiresAt: NOW + 7 * 24 * 60 * 60 * 1000,
  status: 'active',
  ...extra,
});

const readJson = async (response: Response) => response.json() as Promise<Record<string, unknown>>;

describe('teacher invite redemption Worker (single atomic multi-location PATCH)', () => {
  it('commits invitation, user role upgrade, and PII-free audit atomically in one transaction', async () => {
    const database = createAtomicMemoryDatabase({
      'system_flags/restore_in_progress': null,
      'system_flags/restore_epoch': 2,
      'users/student-1': activeStudentSeed('student-1'),
      'invitations/ABC123': activeInviteSeed('ABC123'),
    });
    const worker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => database,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })) },
      now: () => NOW,
    });

    const response = await worker.fetch(makeRequest({ code: '  abc123  ' }, { ip: '203.0.113.10' }), makeEnv());
    const payload = await readJson(response);

    expect(response.status).toBe(200);
    expect(payload).toEqual({ success: true });
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ALLOWED_ORIGIN);
    expect(response.headers.get('Vary')).toBe('Origin');
    expect(database.commitAtomicRedemption).toHaveBeenCalledTimes(1);

    const codeHash = sha256('ABC123');
    const [commitUid, commitClaims] = database.commitAtomicRedemption.mock.calls[0];
    expect(commitUid).toBe('student-1');
    expect(commitClaims).toEqual({
      ti_op: 'redeem',
      ti_code: 'ABC123',
      ti_hash: codeHash,
      ti_epoch: 2,
      ti_audit: `invite_redeem_${codeHash.slice(0, 24)}_student-1`,
      ti_until: NOW + 60_000,
    });

    expect(database.values.get('users/student-1')).toMatchObject({
      uid: 'student-1',
      role: 'teacher',
      invitedBy: 'admin-1',
      upgradedAt: NOW,
      upgradedFromInvite: true,
      upgradedFromInviteHash: codeHash,
      roleUpdatedAt: NOW,
    });

    expect(database.values.get('invitations/ABC123')).toMatchObject({
      code: 'ABC123',
      status: 'redeemed',
      redeemedBy: 'student-1',
      redeemedAt: NOW,
    });

    const auditId = `invite_redeem_${codeHash.slice(0, 24)}_student-1`;
    const auditRecord = database.values.get(`audit_logs/${auditId}`) as Record<string, unknown>;
    expect(auditRecord).toEqual({
      action: 'TEACHER_INVITE_REDEEMED',
      userId: 'student-1',
      userRole: 'teacher',
      target: 'invitation',
      targetId: codeHash.slice(0, 16),
      timestamp: new Date(NOW).toISOString(),
      serverTime: NOW,
      details: {
        previousRole: 'student',
        newRole: 'teacher',
        codeSha256Prefix: codeHash.slice(0, 16),
      },
    });

    // Strict PII-free audit assertion.
    const serializedAudit = JSON.stringify(auditRecord);
    expect(serializedAudit).not.toContain('student@example.com');
    expect(serializedAudit).not.toContain('Test Student');
    expect(serializedAudit).not.toContain('ABC123');
    expect(auditRecord).not.toHaveProperty('email');
    expect(auditRecord).not.toHaveProperty('userName');
  });

  it('prevents double-redemption under concurrent race between two students (atomic winner + 409 loser)', async () => {
    const database = createAtomicMemoryDatabase({
      'users/student-a': activeStudentSeed('student-a'),
      'users/student-b': activeStudentSeed('student-b'),
      'invitations/ABC123': activeInviteSeed('ABC123'),
    });

    // Delay student-a's atomic commit until AFTER student-b commits (worst-case interleaving).
    const baseCommit = database.commitAtomicRedemption.getMockImplementation()!;
    let releaseStudentA!: () => void;
    const studentAPaused = new Promise<void>((resolve) => {
      releaseStudentA = resolve;
    });
    let studentAReachedCommit!: () => void;
    const waitStudentAAtCommit = new Promise<void>((resolve) => {
      studentAReachedCommit = resolve;
    });

    database.commitAtomicRedemption.mockImplementation(async (uid, claims, updates) => {
      if (uid === 'student-a') {
        studentAReachedCommit();
        await studentAPaused;
      }
      return baseCommit(uid, claims, updates);
    });

    const worker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => database,
      firebaseVerifier: {
        verifyAuthorizationHeader: vi.fn(async (auth) => ({
          valid: true,
          uid: auth === 'Bearer token-a' ? 'student-a' : 'student-b',
        })),
      },
      now: () => NOW,
    });

    const reqA = worker.fetch(makeRequest({ code: 'ABC123' }, { authorization: 'Bearer token-a' }), makeEnv());
    await waitStudentAAtCommit;

    // Student B runs end-to-end and commits while Student A is paused right before commit.
    const resB = await worker.fetch(makeRequest({ code: 'ABC123' }, { authorization: 'Bearer token-b' }), makeEnv());
    releaseStudentA();
    const resA = await reqA;

    expect(resB.status).toBe(200);
    expect(await readJson(resB)).toEqual({ success: true });
    expect(resA.status).toBe(409);
    expect(await readJson(resA)).toEqual({ code: 'invite_already_redeemed' });

    // Exactly ONE user upgraded; student-a stayed student; exactly ONE audit log exists.
    expect((database.values.get('users/student-b') as Record<string, unknown>).role).toBe('teacher');
    expect((database.values.get('users/student-a') as Record<string, unknown>).role).toBe('student');
    expect((database.values.get('invitations/ABC123') as Record<string, unknown>).redeemedBy).toBe('student-b');
    const auditKeys = [...database.values.keys()].filter((k) => k.startsWith('audit_logs/'));
    expect(auditKeys).toHaveLength(1);
  });

  it('returns 200 alreadyRedeemedByCaller idempotently on both sequential and concurrent same-UID retries', async () => {
    const database = createAtomicMemoryDatabase({
      'users/student-1': activeStudentSeed('student-1'),
      'invitations/ABC123': activeInviteSeed('ABC123'),
    });
    const worker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => database,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })) },
      now: () => NOW,
    });

    // Two concurrent requests from the SAME student.
    const [r1, r2] = await Promise.all([
      worker.fetch(makeRequest({ code: 'ABC123' }), makeEnv()),
      worker.fetch(makeRequest({ code: 'ABC123' }), makeEnv()),
    ]);
    const bodies = [await readJson(r1), await readJson(r2)];
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(bodies).toContainEqual({ success: true });
    expect(bodies).toContainEqual({ success: true, alreadyRedeemedByCaller: true });

    // Sequential retry after commit -> 200 alreadyRedeemedByCaller without any write.
    const commitsBefore = database.commitAtomicRedemption.mock.calls.length;
    const r3 = await worker.fetch(makeRequest({ code: 'ABC123' }), makeEnv());
    expect(r3.status).toBe(200);
    expect(await readJson(r3)).toEqual({ success: true, alreadyRedeemedByCaller: true });
    expect(database.commitAtomicRedemption).toHaveBeenCalledTimes(commitsBefore);

    const auditKeys = [...database.values.keys()].filter((k) => k.startsWith('audit_logs/'));
    expect(auditKeys).toHaveLength(1);
  });

  it('atomically blocks writes with 503 restoring on pre-existing restore, mid-flight restore_in_progress, and mid-flight restore_epoch bump (zero writes)', async () => {
    // 1. Pre-existing restore_in_progress -> 503 restoring before commit is ever attempted.
    const preRestoreDb = createAtomicMemoryDatabase({
      'system_flags/restore_in_progress': { active: true, startedAt: NOW, backupId: 'b1' },
      'system_flags/restore_epoch': 5,
      'users/student-1': activeStudentSeed('student-1'),
      'invitations/ABC123': activeInviteSeed('ABC123'),
    });
    const preWorker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => preRestoreDb,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })) },
      now: () => NOW,
    });
    const blockedStart = await preWorker.fetch(makeRequest({ code: 'ABC123' }), makeEnv());
    expect(blockedStart.status).toBe(503);
    expect(await readJson(blockedStart)).toEqual({ code: 'restoring' });
    expect(preRestoreDb.commitAtomicRedemption).not.toHaveBeenCalled();

    // 2. Ambiguous {} restore_in_progress fails closed 503 restoring.
    const ambiguousRestoreDb = createAtomicMemoryDatabase({
      'system_flags/restore_in_progress': {},
      'users/student-1': activeStudentSeed('student-1'),
      'invitations/ABC123': activeInviteSeed('ABC123'),
    });
    const ambiguousWorker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => ambiguousRestoreDb,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })) },
      now: () => NOW,
    });
    const blockedAmbiguous = await ambiguousWorker.fetch(makeRequest({ code: 'ABC123' }), makeEnv());
    expect(blockedAmbiguous.status).toBe(503);
    expect(await readJson(blockedAmbiguous)).toEqual({ code: 'restoring' });

    // 3. restore_in_progress flips true AFTER pre-read and BEFORE atomic PATCH -> RTDB rejects atomically -> 503 restoring, ZERO mutation.
    const midRestoreDb = createAtomicMemoryDatabase({
      'system_flags/restore_in_progress': null,
      'system_flags/restore_epoch': 3,
      'users/student-1': activeStudentSeed('student-1'),
      'invitations/ABC123': activeInviteSeed('ABC123'),
    });
    const baseMidRestoreCommit = midRestoreDb.commitAtomicRedemption.getMockImplementation()!;
    midRestoreDb.commitAtomicRedemption.mockImplementation(async (uid, claims, updates) => {
      midRestoreDb.setPath('system_flags/restore_in_progress', { active: true, epoch: 4 });
      return baseMidRestoreCommit(uid, claims, updates);
    });
    const midRestoreWorker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => midRestoreDb,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })) },
      now: () => NOW,
    });
    const resMidRestore = await midRestoreWorker.fetch(makeRequest({ code: 'ABC123' }), makeEnv());
    expect(resMidRestore.status).toBe(503);
    expect(await readJson(resMidRestore)).toEqual({ code: 'restoring' });
    expect((midRestoreDb.values.get('users/student-1') as Record<string, unknown>).role).toBe('student');
    expect((midRestoreDb.values.get('invitations/ABC123') as Record<string, unknown>).status).toBe('active');
    expect([...midRestoreDb.values.keys()].filter((k) => k.startsWith('audit_logs/'))).toHaveLength(0);

    // 4. restore_epoch increments AFTER pre-read and BEFORE atomic PATCH (flag already cleared) -> RTDB rejects atomically -> 503 restoring, ZERO post-restore mutation!
    const midEpochDb = createAtomicMemoryDatabase({
      'system_flags/restore_in_progress': null,
      'system_flags/restore_epoch': 3,
      'users/student-1': activeStudentSeed('student-1'),
      'invitations/ABC123': activeInviteSeed('ABC123'),
    });
    const baseMidEpochCommit = midEpochDb.commitAtomicRedemption.getMockImplementation()!;
    midEpochDb.commitAtomicRedemption.mockImplementation(async (uid, claims, updates) => {
      midEpochDb.setPath('system_flags/restore_epoch', 4);
      return baseMidEpochCommit(uid, claims, updates);
    });
    const midEpochWorker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => midEpochDb,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })) },
      now: () => NOW,
    });
    const resMidEpoch = await midEpochWorker.fetch(makeRequest({ code: 'ABC123' }), makeEnv());
    expect(resMidEpoch.status).toBe(503);
    expect(await readJson(resMidEpoch)).toEqual({ code: 'restoring' });
    expect((midEpochDb.values.get('users/student-1') as Record<string, unknown>).role).toBe('student');
    expect((midEpochDb.values.get('invitations/ABC123') as Record<string, unknown>).status).toBe('active');
    expect([...midEpochDb.values.keys()].filter((k) => k.startsWith('audit_logs/'))).toHaveLength(0);
  });

  it('classifies mid-flight revocation, account block, and transport errors cleanly without partial writes', async () => {
    // Mid-flight revoke before atomic commit -> 410 invite_revoked
    const revokeDb = createAtomicMemoryDatabase({
      'users/student-1': activeStudentSeed('student-1'),
      'invitations/ABC123': activeInviteSeed('ABC123'),
    });
    const baseRevokeCommit = revokeDb.commitAtomicRedemption.getMockImplementation()!;
    revokeDb.commitAtomicRedemption.mockImplementation(async (uid, claims, updates) => {
      revokeDb.setPath('invitations/ABC123/status', 'revoked');
      return baseRevokeCommit(uid, claims, updates);
    });
    const revokeWorker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => revokeDb,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })) },
      now: () => NOW,
    });
    const revokedRes = await revokeWorker.fetch(makeRequest({ code: 'ABC123' }), makeEnv());
    expect(revokedRes.status).toBe(410);
    expect(await readJson(revokedRes)).toEqual({ code: 'invite_revoked' });
    expect((revokeDb.values.get('users/student-1') as Record<string, unknown>).role).toBe('student');

    // Mid-flight admin block before atomic commit -> 403 account_inactive
    const blockDb = createAtomicMemoryDatabase({
      'users/student-1': activeStudentSeed('student-1'),
      'invitations/ABC123': activeInviteSeed('ABC123'),
    });
    const baseBlockCommit = blockDb.commitAtomicRedemption.getMockImplementation()!;
    blockDb.commitAtomicRedemption.mockImplementation(async (uid, claims, updates) => {
      blockDb.setPath('users/student-1/status', 'blocked');
      return baseBlockCommit(uid, claims, updates);
    });
    const blockWorker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => blockDb,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })) },
      now: () => NOW,
    });
    const blockedRes = await blockWorker.fetch(makeRequest({ code: 'ABC123' }), makeEnv());
    expect(blockedRes.status).toBe(403);
    expect(await readJson(blockedRes)).toEqual({ code: 'account_inactive' });
    expect((blockDb.values.get('invitations/ABC123') as Record<string, unknown>).status).toBe('active');

    // Transport / token exchange error during commit -> 503 upgrade_failed (invite untouched!)
    const failDb = createAtomicMemoryDatabase({
      'users/student-1': activeStudentSeed('student-1'),
      'invitations/ABC123': activeInviteSeed('ABC123'),
    });
    failDb.commitAtomicRedemption.mockRejectedValueOnce(new Error('teacher_invite_token_exchange_failed:503'));
    const failWorker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => failDb,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })) },
      now: () => NOW,
    });
    const failedRes = await failWorker.fetch(makeRequest({ code: 'ABC123' }), makeEnv());
    expect(failedRes.status).toBe(503);
    expect(await readJson(failedRes)).toEqual({ code: 'upgrade_failed' });
    expect((failDb.values.get('invitations/ABC123') as Record<string, unknown>).status).toBe('active');
    expect((failDb.values.get('users/student-1') as Record<string, unknown>).role).toBe('student');
  });

  it('rejects expired, revoked, missing, invalid invites and ineligible callers without touching RTDB writes', async () => {
    const database = createAtomicMemoryDatabase({
      'users/student-1': activeStudentSeed('student-1'),
      'users/blocked-1': activeStudentSeed('blocked-1', { status: 'blocked' }),
      'users/reauth-1': activeStudentSeed('reauth-1', { forceReauth: true }),
      'users/teacher-1': activeStudentSeed('teacher-1', { role: 'teacher' }),
      'users/admin-1': activeStudentSeed('admin-1', { role: 'super_admin' }),
      'users/guest-1': activeStudentSeed('guest-1', { role: 'guest' }),
      'invitations/ACTIVE1': activeInviteSeed('ACTIVE1'),
      'invitations/REVOKED1': activeInviteSeed('REVOKED1', { status: 'revoked' }),
      'invitations/EXPIRED1': activeInviteSeed('EXPIRED1', { expiresAt: NOW - 1000 }),
      'invitations/USED1': activeInviteSeed('USED1', { status: 'redeemed', redeemedBy: 'other-user' }),
    });
    let currentUid = 'student-1';
    const worker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => database,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: currentUid })) },
      now: () => NOW,
    });

    expect((await worker.fetch(makeRequest({ code: 'AB' }), makeEnv())).status).toBe(400);
    expect((await worker.fetch(makeRequest({ code: 'ABC-123!' }), makeEnv())).status).toBe(400);

    const missing = await worker.fetch(makeRequest({ code: 'NOPE99' }), makeEnv());
    expect(missing.status).toBe(404);
    expect(await readJson(missing)).toEqual({ code: 'invite_not_found' });

    const revoked = await worker.fetch(makeRequest({ code: 'REVOKED1' }), makeEnv());
    expect(revoked.status).toBe(410);
    expect(await readJson(revoked)).toEqual({ code: 'invite_revoked' });

    const expired = await worker.fetch(makeRequest({ code: 'EXPIRED1' }), makeEnv());
    expect(expired.status).toBe(410);
    expect(await readJson(expired)).toEqual({ code: 'invite_expired' });

    const used = await worker.fetch(makeRequest({ code: 'USED1' }), makeEnv());
    expect(used.status).toBe(409);
    expect(await readJson(used)).toEqual({ code: 'invite_already_redeemed' });

    currentUid = 'missing-profile';
    expect((await worker.fetch(makeRequest({ code: 'ACTIVE1' }), makeEnv())).status).toBe(409);

    currentUid = 'blocked-1';
    expect((await worker.fetch(makeRequest({ code: 'ACTIVE1' }), makeEnv())).status).toBe(403);

    currentUid = 'reauth-1';
    expect((await worker.fetch(makeRequest({ code: 'ACTIVE1' }), makeEnv())).status).toBe(403);

    currentUid = 'teacher-1';
    const alreadyTeacher = await worker.fetch(makeRequest({ code: 'ACTIVE1' }), makeEnv());
    expect(alreadyTeacher.status).toBe(409);
    expect(await readJson(alreadyTeacher)).toEqual({ code: 'already_elevated' });

    currentUid = 'admin-1';
    const alreadyAdmin = await worker.fetch(makeRequest({ code: 'ACTIVE1' }), makeEnv());
    expect(alreadyAdmin.status).toBe(409);
    expect(await readJson(alreadyAdmin)).toEqual({ code: 'already_elevated' });

    currentUid = 'guest-1';
    const guest = await worker.fetch(makeRequest({ code: 'ACTIVE1' }), makeEnv());
    expect(guest.status).toBe(403);
    expect(await readJson(guest)).toEqual({ code: 'forbidden_role' });

    expect(database.commitAtomicRedemption).not.toHaveBeenCalled();
    expect((database.values.get('invitations/ACTIVE1') as Record<string, unknown>).status).toBe('active');
  });

  it('enforces dual-key rate limiting (uid + ip) before any RTDB read, returns 401 on bad auth and 503 on JWKS failure', async () => {
    const database = createAtomicMemoryDatabase();
    const limitMock = vi.fn(async ({ key }: { key: string }) => ({
      success: !key.startsWith('teacher_invite_ip:198.51.100.9'),
    }));
    const verifierMock = vi.fn(async () => ({ valid: true, uid: 'student-1' }) as { valid: boolean; uid?: string; reason?: string });
    const worker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => database,
      firebaseVerifier: { verifyAuthorizationHeader: verifierMock },
      now: () => NOW,
    });

    const ipLimited = await worker.fetch(
      makeRequest({ code: 'ABC123' }, { ip: '198.51.100.9' }),
      makeEnv({ UPLOAD_RATE_LIMITER: { limit: limitMock } }),
    );
    expect(ipLimited.status).toBe(429);
    expect(await readJson(ipLimited)).toEqual({ code: 'rate_limited' });
    expect(limitMock).toHaveBeenCalledWith({ key: 'teacher_invite_uid:student-1' });
    expect(limitMock).toHaveBeenCalledWith({ key: 'teacher_invite_ip:198.51.100.9' });
    expect(database.readValue).not.toHaveBeenCalled();

    const uidLimited = await worker.fetch(
      makeRequest({ code: 'ABC123' }, { ip: '203.0.113.1' }),
      makeEnv({
        UPLOAD_RATE_LIMITER: {
          limit: vi.fn(async ({ key }) => ({ success: !key.startsWith('teacher_invite_uid:') })),
        },
      }),
    );
    expect(uidLimited.status).toBe(429);
    expect(database.readValue).not.toHaveBeenCalled();

    verifierMock.mockResolvedValueOnce({ valid: false, reason: 'invalid_token' });
    const unauth = await worker.fetch(makeRequest({ code: 'ABC123' }), makeEnv());
    expect(unauth.status).toBe(401);
    expect(await readJson(unauth)).toEqual({ code: 'unauthorized' });

    verifierMock.mockResolvedValueOnce({ valid: false, reason: 'jwks_unavailable' });
    const jwksOutage = await worker.fetch(makeRequest({ code: 'ABC123' }), makeEnv());
    expect(jwksOutage.status).toBe(503);
    expect(await readJson(jwksOutage)).toEqual({ code: 'teacher_invite_unavailable' });
  });

  it('enforces strict CORS allowlist, OPTIONS preflight, method restrictions, and 2 KiB body cap (413)', async () => {
    const database = createAtomicMemoryDatabase();
    const worker = createTeacherInviteWorkerHandlers({
      databaseFactory: () => database,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })) },
      now: () => NOW,
    });

    const badOrigin = await worker.fetch(
      makeRequest({ code: 'ABC123' }, { origin: 'https://evil.example' }),
      makeEnv(),
    );
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.headers.get('Vary')).toBe('Origin');
    expect(badOrigin.headers.get('Access-Control-Allow-Origin')).toBeNull();

    const sparePreflight = await worker.fetch(
      makeRequest(undefined, {
        method: 'OPTIONS',
        origin: 'http://localhost:5178',
        authorization: null,
        contentType: null,
        extraHeaders: {
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type',
        },
      }),
      makeEnv({ SPARE_ALLOWED_LOCALHOST_PORTS: '5173-5182' }),
    );
    expect(sparePreflight.status).toBe(204);
    expect(sparePreflight.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5178');

    const originOnlyOptions = await worker.fetch(
      makeRequest(undefined, { method: 'OPTIONS', authorization: null, contentType: null }),
      makeEnv(),
    );
    expect(originOnlyOptions.status).toBe(405);

    const getRes = await worker.fetch(
      makeRequest(undefined, { method: 'GET', contentType: null }),
      makeEnv(),
    );
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get('Allow')).toBe('OPTIONS, POST');

    const hugeBody = JSON.stringify({ code: 'ABC123', pad: 'x'.repeat(2100) });
    const tooLarge = await worker.fetch(makeRequest(hugeBody), makeEnv());
    expect(tooLarge.status).toBe(413);
    expect(await readJson(tooLarge)).toEqual({ code: 'body_too_large' });
  });

  it('mounts after audio.hocthem.net guard (404), fails closed 404 when STUDENT_AUTH_ROUTES_ENABLED is unset, and pins BOOK_HOMEWORK_GOOGLE_SA_KEY for reads', async () => {
    const uploadWorker = createUploadWorker({
      firebaseVerifier: {
        verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })),
      },
      now: () => NOW,
    });

    const audioHostResponse = await uploadWorker.fetch(
      makeRequest({ code: 'ABC123' }, {
        url: 'https://audio.hocthem.net/auth/teacher-invite/redeem',
      }),
      makeEnv({ EXTERNAL_AUDIO_PROXY_ORIGIN: 'https://audio.hocthem.net' }),
      {} as ExecutionContext,
    );
    expect(audioHostResponse.status).toBe(404);

    const bookPdfResponse = await uploadWorker.fetch(
      makeRequest({ code: 'ABC123' }),
      makeEnv({ STUDENT_AUTH_ROUTES_ENABLED: undefined }),
      {} as ExecutionContext,
    );
    expect(bookPdfResponse.status).toBe(404);

    // Never falls back to generic GOOGLE_SA_KEY for RTDB reads when BOOK_HOMEWORK_GOOGLE_SA_KEY is absent.
    const noPinnedSaResponse = await uploadWorker.fetch(
      makeRequest({ code: 'ABC123' }),
      makeEnv({
        BOOK_HOMEWORK_GOOGLE_SA_KEY: undefined,
        GOOGLE_SA_KEY: JSON.stringify({
          client_email: 'book-homework-runtime@temp-a1437.iam.gserviceaccount.com',
          private_key: 'generic-key',
        }),
      }),
      {} as ExecutionContext,
    );
    expect(noPinnedSaResponse.status).toBe(503);
    expect(await readJson(noPinnedSaResponse)).toEqual({ code: 'teacher_invite_unavailable' });
  });

  it('exercises production wire path: pinned read SA, Identity Toolkit custom-token exchange, single root PATCH with redirect:manual, and project-scoped GOOGLE_SA_KEY check', async () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const calls: Array<{ url: string; method: string; redirect?: RequestRedirect; body?: string }> = [];
    let inviteState: Record<string, unknown> = activeInviteSeed('ABC123');
    let patchReturnsDenied = false;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({ url, method, redirect: init?.redirect, body: typeof init?.body === 'string' ? init.body : undefined });

      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'ya29.read-access-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken')) {
        return new Response(JSON.stringify({ idToken: 'exchanged-custom-claim-id-token-12345', expiresIn: '3600' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'GET' && url.includes('/system_flags/restore_in_progress.json')) {
        return new Response('null', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.includes('/system_flags/restore_epoch.json')) {
        return new Response('4', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.includes('/users/student-1.json')) {
        return new Response(JSON.stringify(activeStudentSeed('student-1')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'GET' && url.includes('/invitations/ABC123.json')) {
        return new Response(JSON.stringify(inviteState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'PATCH' && url.includes('/.json?auth=exchanged-custom-claim-id-token-12345')) {
        if (patchReturnsDenied) {
          inviteState = activeInviteSeed('ABC123', { status: 'redeemed', redeemedBy: 'student-other', redeemedAt: NOW });
          return new Response(JSON.stringify({ error: 'Permission denied' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('unexpected', { status: 500 });
    });

    const prodEnv = makeEnv({
      BOOK_HOMEWORK_GOOGLE_SA_KEY: JSON.stringify({
        client_email: 'book-homework-runtime@temp-a1437.iam.gserviceaccount.com',
        private_key: privateKey,
      }),
      GOOGLE_SA_KEY: JSON.stringify({
        client_email: 'firebase-adminsdk-fbsvc@temp-a1437.iam.gserviceaccount.com',
        private_key: privateKey,
      }),
    });

    const worker = createTeacherInviteWorkerHandlers({
      fetchImpl: mockFetch as unknown as typeof fetch,
      firebaseVerifier: { verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'student-1' })) },
      now: () => NOW,
    });

    // 1. Happy path commits via ONE root PATCH with custom-claim ID token and redirect:manual.
    const okRes = await worker.fetch(makeRequest({ code: 'ABC123' }), prodEnv);
    expect(okRes.status).toBe(200);
    expect(await readJson(okRes)).toEqual({ success: true });
    expect(calls.every((call) => call.redirect === 'manual')).toBe(true);
    const patchCalls = calls.filter((call) => call.method === 'PATCH');
    expect(patchCalls).toHaveLength(1);
    const patchPayload = JSON.parse(patchCalls[0].body!) as Record<string, unknown>;
    expect(patchPayload['invitations/ABC123/status']).toBe('redeemed');
    expect(patchPayload['users/student-1/role']).toBe('teacher');
    expect(patchPayload['users/student-1/invitedBy']).toBe('admin-1');

    // 2. RTDB 401 Permission denied on root PATCH classifies live winner -> 409 invite_already_redeemed.
    patchReturnsDenied = true;
    const deniedRes = await worker.fetch(makeRequest({ code: 'ABC123' }), prodEnv);
    expect(deniedRes.status).toBe(409);
    expect(await readJson(deniedRes)).toEqual({ code: 'invite_already_redeemed' });

    // 3. Cross-project GOOGLE_SA_KEY fails closed 503 upgrade_failed before token exchange.
    inviteState = activeInviteSeed('ABC123');
    patchReturnsDenied = false;
    const wrongProjectEnv = makeEnv({
      BOOK_HOMEWORK_GOOGLE_SA_KEY: JSON.stringify({
        client_email: 'book-homework-runtime@temp-a1437.iam.gserviceaccount.com',
        private_key: privateKey,
      }),
      GOOGLE_SA_KEY: JSON.stringify({
        client_email: 'firebase-adminsdk-fbsvc@other-project.iam.gserviceaccount.com',
        private_key: privateKey,
      }),
    });
    const wrongProjectRes = await worker.fetch(makeRequest({ code: 'ABC123' }), wrongProjectEnv);
    expect(wrongProjectRes.status).toBe(503);
    expect(await readJson(wrongProjectRes)).toEqual({ code: 'upgrade_failed' });
  });
});
