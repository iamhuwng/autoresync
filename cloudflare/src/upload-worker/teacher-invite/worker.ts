import { SignJWT, UnsecuredJWT, importPKCS8 } from 'jose';
import {
  createTrustedFirebaseRtdbServiceAccountAccessTokenProvider,
} from '../../../../src/services/book-source-delivery/sourceUpload.firebaseRtdbTransaction.ts';
import { normalizeTeacherInviteCode } from '../../../../src/constants/teacherInviteCode.ts';
import { FirebaseRtdbRestClient } from '../listening-authoring/rtdb.ts';
// @ts-ignore JavaScript module has no declaration file.
import { parseSpareAllowedLocalhostOrigins } from '../cors-policy.js';

const MAX_BODY_BYTES = 2 * 1024;
const CUSTOM_TOKEN_TTL_SECONDS = 60;
const MAX_SUBREQUEST_OPS = 24;
const UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const ALLOWED_CORS_HEADERS = new Set(['authorization', 'content-type', 'x-request-id']);
const IDENTITY_TOOLKIT_CUSTOM_TOKEN_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken';
const FIREBASE_CUSTOM_TOKEN_AUDIENCE = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';

export interface TeacherInviteWorkerEnv extends Record<string, unknown> {
  readonly FIREBASE_DB_URL?: unknown;
  readonly FIREBASE_PROJECT_ID?: unknown;
  readonly FIREBASE_WEB_API_KEY?: unknown;
  readonly GOOGLE_SA_KEY?: unknown;
  readonly BOOK_HOMEWORK_SERVICE_IDENTITY?: unknown;
  readonly BOOK_HOMEWORK_GOOGLE_SA_KEY?: unknown;
  readonly STUDENT_AUTH_ROUTES_ENABLED?: unknown;
  readonly STUDENT_AUTH_ALLOWED_ORIGINS?: unknown;
  readonly SPARE_ALLOWED_LOCALHOST_PORTS?: unknown;
  readonly LOCAL_EMULATOR_AUTH?: unknown;
  readonly UPLOAD_RATE_LIMITER?: {
    limit: (input: { key: string }) => Promise<{ success: boolean }> | { success: boolean };
  };
}

export interface FirebaseIdentityResult {
  readonly valid: boolean;
  readonly uid?: string;
  readonly reason?: string;
}

export interface FirebaseVerifier {
  verifyAuthorizationHeader: (
    header: string | null,
    env: TeacherInviteWorkerEnv,
  ) => Promise<FirebaseIdentityResult> | FirebaseIdentityResult;
}

export interface TeacherInviteRedeemClaims {
  readonly ti_op: 'redeem';
  readonly ti_code: string;
  readonly ti_hash: string;
  readonly ti_epoch: number;
  readonly ti_audit: string;
  readonly ti_until: number;
}

export interface TeacherInviteAtomicUpdate {
  readonly path: string;
  readonly value: unknown;
}

export interface TeacherInviteDatabase {
  readValue(path: string): Promise<unknown>;
  commitAtomicRedemption(
    uid: string,
    claims: TeacherInviteRedeemClaims,
    updates: readonly TeacherInviteAtomicUpdate[],
  ): Promise<'committed' | 'permission_denied'>;
}

export interface TeacherInviteWorkerOptions {
  readonly firebaseVerifier?: FirebaseVerifier;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly databaseFactory?: (
    env: TeacherInviteWorkerEnv,
    fetchImpl: typeof fetch,
  ) => Promise<TeacherInviteDatabase> | TeacherInviteDatabase;
  readonly rateLimit?: (
    keys: readonly [string, string],
    env: TeacherInviteWorkerEnv,
  ) => Promise<boolean>;
}

class RestoreFenceError extends Error {
  constructor(message = 'restore_in_progress') {
    super(message);
    this.name = 'RestoreFenceError';
  }
}

const asRecord = (value: unknown): Record<string, unknown> | null => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
);

const requiredString = (value: unknown, code: string, maxLength = 32 * 1024): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new Error(code);
  }
  return value.trim();
};

const createManualRedirectFetch = (fetchImpl: typeof fetch): typeof fetch => (
  (input, init) => fetchImpl.call(globalThis, input, {
    ...(init ?? {}),
    redirect: 'manual',
  })
);

const isLocalEmulator = (env: TeacherInviteWorkerEnv): boolean => {
  if (env.LOCAL_EMULATOR_AUTH !== 'true' || env.FIREBASE_PROJECT_ID !== 'demo-luyentap-local') {
    return false;
  }
  try {
    const databaseUrl = new URL(requiredString(env.FIREBASE_DB_URL, 'database_url_missing'));
    return databaseUrl.protocol === 'http:'
      && databaseUrl.hostname === 'localhost'
      && databaseUrl.port === '9000';
  } catch {
    return false;
  }
};

const buildLocalDatabaseUrl = (databaseUrl: string, path: string, authToken?: string): string => {
  const url = new URL(databaseUrl);
  const basePath = url.pathname.replace(/\/$/u, '');
  const suffix = path ? `${path}.json` : '.json';
  url.pathname = `${basePath}/${suffix}`;
  if (authToken !== undefined) {
    url.searchParams.set('auth', authToken);
  }
  return url.toString();
};

const mintTeacherInviteRedeemIdToken = async (
  env: TeacherInviteWorkerEnv,
  uid: string,
  claims: TeacherInviteRedeemClaims,
  safeFetch: typeof fetch,
  now: () => number,
): Promise<string> => {
  const issuedAt = Math.floor(now() / 1000);
  if (isLocalEmulator(env)) {
    return new UnsecuredJWT({ ...claims, user_id: uid, auth_time: issuedAt })
      .setIssuer('https://securetoken.google.com/demo-luyentap-local')
      .setAudience('demo-luyentap-local')
      .setSubject(uid)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + CUSTOM_TOKEN_TTL_SECONDS)
      .encode();
  }

  const projectId = requiredString(env.FIREBASE_PROJECT_ID, 'project_id_missing');
  const apiKey = requiredString(env.FIREBASE_WEB_API_KEY, 'firebase_web_api_key_missing');
  const saJson = requiredString(env.GOOGLE_SA_KEY, 'token_signer_sa_missing', 64 * 1024);

  let serviceAccount: Record<string, unknown> | null = null;
  try {
    serviceAccount = asRecord(JSON.parse(saJson));
  } catch {
    throw new Error('token_signer_sa_invalid');
  }
  const clientEmail = typeof serviceAccount?.client_email === 'string'
    ? serviceAccount.client_email.trim()
    : '';
  const privateKeyPem = typeof serviceAccount?.private_key === 'string'
    ? serviceAccount.private_key.replace(/\\n/gu, '\n').trim()
    : '';
  if (!clientEmail.endsWith(`@${projectId}.iam.gserviceaccount.com`) || !privateKeyPem) {
    throw new Error('token_signer_sa_identity_mismatch');
  }

  const privateKey = await importPKCS8(privateKeyPem, 'RS256');
  const customToken = await new SignJWT({
    uid,
    claims,
    iss: clientEmail,
    sub: clientEmail,
    aud: FIREBASE_CUSTOM_TOKEN_AUDIENCE,
    iat: issuedAt,
    exp: issuedAt + CUSTOM_TOKEN_TTL_SECONDS,
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .sign(privateKey);

  const response = await safeFetch(
    `${IDENTITY_TOOLKIT_CUSTOM_TOKEN_URL}?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: customToken, returnSecureToken: true }),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`teacher_invite_token_exchange_failed:${response.status}`);
  }
  let exchanged: Record<string, unknown> | null = null;
  try {
    exchanged = asRecord(await response.json());
  } catch {
    throw new Error('teacher_invite_token_exchange_invalid');
  }
  if (typeof exchanged?.idToken !== 'string' || exchanged.idToken.length < 16) {
    throw new Error('teacher_invite_token_missing');
  }
  return exchanged.idToken;
};

const createLocalDatabase = (
  env: TeacherInviteWorkerEnv,
  fetchImpl: typeof fetch,
  now: () => number,
): TeacherInviteDatabase => {
  const databaseUrl = requiredString(env.FIREBASE_DB_URL, 'database_url_missing');
  const safeFetch = createManualRedirectFetch(fetchImpl);

  return {
    async readValue(path) {
      const response = await safeFetch(buildLocalDatabaseUrl(databaseUrl, path), {
        headers: { Authorization: 'Bearer owner' },
      });
      if (!response.ok) throw new Error(`database_read_failed:${response.status}`);
      const value = await response.json() as unknown;
      return value ?? null;
    },
    async commitAtomicRedemption(uid, claims, updates) {
      const token = await mintTeacherInviteRedeemIdToken(env, uid, claims, safeFetch, now);
      const payload: Record<string, unknown> = {};
      for (const update of updates) {
        payload[update.path] = update.value;
      }
      const response = await safeFetch(buildLocalDatabaseUrl(databaseUrl, '', token), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (response.status === 401 || response.status === 403) {
        const text = await response.text().catch(() => '');
        if (/permission denied/iu.test(text) || response.status === 403) {
          return 'permission_denied';
        }
      }
      if (!response.ok) {
        throw new Error(`database_patch_failed:${response.status}`);
      }
      return 'committed';
    },
  };
};

const createProductionDatabase = (
  env: TeacherInviteWorkerEnv,
  fetchImpl: typeof fetch,
  now: () => number,
): TeacherInviteDatabase => {
  // Pinned read service account — strictly BOOK_HOMEWORK_GOOGLE_SA_KEY, never falls back to GOOGLE_SA_KEY.
  const serviceIdentity = requiredString(env.BOOK_HOMEWORK_SERVICE_IDENTITY, 'service_identity_missing');
  const serviceAccountJson = requiredString(env.BOOK_HOMEWORK_GOOGLE_SA_KEY, 'service_account_missing', 64 * 1024);
  let serviceAccount: Record<string, unknown> | null = null;
  try {
    serviceAccount = asRecord(JSON.parse(serviceAccountJson));
  } catch {
    throw new Error('service_account_invalid');
  }
  if (serviceAccount?.client_email !== serviceIdentity
    || typeof serviceAccount.private_key !== 'string'
    || !serviceAccount.private_key.trim()) {
    throw new Error('service_account_identity_mismatch');
  }

  const databaseUrl = requiredString(env.FIREBASE_DB_URL, 'database_url_missing');
  const parsedDatabaseUrl = new URL(databaseUrl);
  if (parsedDatabaseUrl.protocol !== 'https:'
    || parsedDatabaseUrl.search
    || parsedDatabaseUrl.hash
    || !/(?:firebaseio\.com|firebasedatabase\.app)$/u.test(parsedDatabaseUrl.hostname)) {
    throw new Error('database_url_invalid');
  }

  const projectId = requiredString(env.FIREBASE_PROJECT_ID, 'project_id_missing');
  const safeFetch = createManualRedirectFetch(fetchImpl);
  const accessTokenProvider = createTrustedFirebaseRtdbServiceAccountAccessTokenProvider({
    serviceAccountEmail: serviceIdentity,
    serviceAccountPrivateKey: serviceAccount.private_key.replace(/\\n/gu, '\n'),
    fetchImpl: safeFetch,
    now,
  });

  const readClient = new FirebaseRtdbRestClient({
    env: {
      FIREBASE_DB_URL: databaseUrl,
      FIREBASE_PROJECT_ID: projectId,
      GOOGLE_SA_KEY: serviceAccountJson,
    },
    fetchImpl: safeFetch,
    getAccessToken: () => accessTokenProvider.getAccessToken(),
  });

  return {
    readValue: (path) => readClient.readValue(path),
    async commitAtomicRedemption(uid, claims, updates) {
      const idToken = await mintTeacherInviteRedeemIdToken(env, uid, claims, safeFetch, now);
      const writeClient = new FirebaseRtdbRestClient({
        env: {
          FIREBASE_DB_URL: databaseUrl,
          FIREBASE_PROJECT_ID: projectId,
        },
        fetchImpl: safeFetch,
        firebaseAuthToken: true,
        getFirebaseAuthToken: async () => idToken,
      });
      try {
        await writeClient.patchMultiLocation(updates);
        return 'committed';
      } catch (error) {
        if (error instanceof Error && error.message.includes(':permission_denied')) {
          return 'permission_denied';
        }
        throw error;
      }
    },
  };
};

const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

const buildAuditId = (codeSha256: string, targetUid: string): string => (
  `invite_redeem_${codeSha256.slice(0, 24)}_${targetUid}`
);

const isRestoreFlagActive = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false || value === 0 || value === '') {
    return false;
  }
  if (value === true) return true;
  const record = asRecord(value);
  if (record) {
    // Fail closed on { active: true }, { inProgress: true }, or ambiguous {}.
    return !(record.active === false && record.inProgress !== true);
  }
  if (typeof value === 'string') return value.trim().toLowerCase() !== 'false';
  return true;
};

const parseRestoreEpoch = (value: unknown): number => {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  throw new RestoreFenceError('restore_epoch_invalid');
};

const getAllowedOrigins = (env: TeacherInviteWorkerEnv): Set<string> => {
  const origins = new Set(
    requiredString(env.STUDENT_AUTH_ALLOWED_ORIGINS, 'allowed_origins_missing', 4096)
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  );
  parseSpareAllowedLocalhostOrigins(env).forEach((origin) => origins.add(origin));
  return origins;
};

const jsonResponse = (
  body: Record<string, unknown>,
  status: number,
  origin: string,
  allowed: boolean,
  extraHeaders: Record<string, string> = {},
): Response => {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    Vary: 'Origin',
    ...extraHeaders,
  });
  if (allowed) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Request-Id');
  }
  return new Response(JSON.stringify(body), { status, headers });
};

const readJsonBody = async (request: Request): Promise<Record<string, unknown>> => {
  const declaredLength = request.headers.get('content-length');
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_BODY_BYTES) {
      throw new Error('body_too_large');
    }
  }
  if (!(request.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
    throw new Error('invalid_content_type');
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    throw new Error('body_too_large');
  }
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = asRecord(JSON.parse(raw));
  } catch {
    throw new Error('invalid_request');
  }
  if (!parsed) throw new Error('invalid_request');
  return parsed;
};

const workerError = (code: string, status: number): { body: Record<string, unknown>; status: number } => ({
  body: { code },
  status,
});

const isProfileActive = (profile: Record<string, unknown>): boolean => (
  profile.status === 'active' && profile.forceReauth !== true
);

const createBudgetedDatabase = (
  database: TeacherInviteDatabase,
  maxOps = MAX_SUBREQUEST_OPS,
): TeacherInviteDatabase => {
  let opsUsed = 0;
  const consume = (cost = 1) => {
    opsUsed += cost;
    if (opsUsed > maxOps) {
      throw new Error('subrequest_budget_exceeded');
    }
  };
  return {
    readValue(path) {
      consume(1);
      return database.readValue(path);
    },
    commitAtomicRedemption(uid, claims, updates) {
      // Accounts for 1 Identity Toolkit custom-token exchange + 1 atomic root RTDB PATCH.
      consume(2);
      return database.commitAtomicRedemption(uid, claims, updates);
    },
  };
};

const evaluateRedemptionState = (
  uid: string,
  userProfile: Record<string, unknown> | null,
  invite: Record<string, unknown> | null,
  currentNow: number,
): { body: Record<string, unknown>; status: number } | null => {
  if (!userProfile) return workerError('profile_incomplete', 409);
  if (!isProfileActive(userProfile)) return workerError('account_inactive', 403);

  // Same-UID idempotent retry runs BEFORE generic already_elevated.
  if (
    userProfile.role === 'teacher'
    && invite
    && invite.status === 'redeemed'
    && invite.redeemedBy === uid
  ) {
    return { body: { success: true, alreadyRedeemedByCaller: true }, status: 200 };
  }

  // Generic caller role eligibility (never burns invite code).
  if (userProfile.role === 'teacher' || userProfile.role === 'super_admin') {
    return workerError('already_elevated', 409);
  }
  if (userProfile.role !== 'student') {
    return workerError('forbidden_role', 403);
  }

  // Invite existence & terminal states.
  if (!invite) return workerError('invite_not_found', 404);
  if (invite.status === 'revoked') return workerError('invite_revoked', 410);
  if (invite.status === 'redeemed') return workerError('invite_already_redeemed', 409);
  if (invite.status === 'expired' || (typeof invite.expiresAt === 'number' && invite.expiresAt < currentNow)) {
    return workerError('invite_expired', 410);
  }
  if (invite.status !== 'active') {
    return workerError('invite_unavailable', 409);
  }

  return null;
};

export const createTeacherInviteWorkerHandlers = (options: TeacherInviteWorkerOptions = {}) => {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const productionDatabaseCache = new Map<string, TeacherInviteDatabase>();

  const resolveProductionDatabase = (env: TeacherInviteWorkerEnv): TeacherInviteDatabase => {
    const cacheKey = [
      String(env.BOOK_HOMEWORK_SERVICE_IDENTITY ?? ''),
      String(env.FIREBASE_DB_URL ?? ''),
      String(env.FIREBASE_PROJECT_ID ?? ''),
      String(env.BOOK_HOMEWORK_GOOGLE_SA_KEY ?? ''),
      String(env.GOOGLE_SA_KEY ?? ''),
      String(env.FIREBASE_WEB_API_KEY ?? ''),
    ].join('\0');
    const cached = productionDatabaseCache.get(cacheKey);
    if (cached) return cached;
    const database = createProductionDatabase(env, fetchImpl, now);
    if (productionDatabaseCache.size >= 8) productionDatabaseCache.clear();
    productionDatabaseCache.set(cacheKey, database);
    return database;
  };

  const resolveDatabase = options.databaseFactory ?? ((env: TeacherInviteWorkerEnv) => (
    isLocalEmulator(env)
      ? createLocalDatabase(env, fetchImpl, now)
      : resolveProductionDatabase(env)
  ));

  const enforceDualRateLimit = options.rateLimit ?? (async (keys, env) => {
    const limiter = env.UPLOAD_RATE_LIMITER;
    if (!limiter || typeof limiter.limit !== 'function') {
      return isLocalEmulator(env);
    }
    const [uidLimit, ipLimit] = await Promise.all([
      limiter.limit({ key: keys[0] }),
      limiter.limit({ key: keys[1] }),
    ]);
    return uidLimit?.success === true && ipLimit?.success === true;
  });

  const redeem = async (
    uid: string,
    normalizedCode: string,
    env: TeacherInviteWorkerEnv,
  ): Promise<{ body: Record<string, unknown>; status: number }> => {
    const database = createBudgetedDatabase(await resolveDatabase(env, fetchImpl));
    const currentNow = now();
    const codeSha256 = await sha256Hex(normalizedCode);
    const auditId = buildAuditId(codeSha256, uid);
    const codeSha256Prefix = codeSha256.slice(0, 16);
    const userPath = `users/${uid}`;
    const invitePath = `invitations/${normalizedCode}`;

    // 1. Read restore fence + user profile + invitation in parallel (4 subrequests).
    const [rawRestoreFlag, rawRestoreEpoch, rawUser, rawInvite] = await Promise.all([
      database.readValue('system_flags/restore_in_progress'),
      database.readValue('system_flags/restore_epoch'),
      database.readValue(userPath),
      database.readValue(invitePath),
    ]);

    if (isRestoreFlagActive(rawRestoreFlag)) {
      throw new RestoreFenceError('restore_in_progress');
    }
    const initialEpoch = parseRestoreEpoch(rawRestoreEpoch);
    const userProfile = asRecord(rawUser);
    const invite = asRecord(rawInvite);

    const earlyOutcome = evaluateRedemptionState(uid, userProfile, invite, currentNow);
    if (earlyOutcome) {
      return earlyOutcome;
    }

    // 2. Single atomic rules-enforced multi-location PATCH committing invitation, user role,
    //    and PII-free audit log together, atomically fenced by restore_in_progress & restore_epoch.
    const issuedAtSec = Math.floor(currentNow / 1000);
    const claims: TeacherInviteRedeemClaims = {
      ti_op: 'redeem',
      ti_code: normalizedCode,
      ti_hash: codeSha256,
      ti_epoch: initialEpoch,
      ti_audit: auditId,
      ti_until: (issuedAtSec + CUSTOM_TOKEN_TTL_SECONDS) * 1000,
    };

    const createdBy = typeof invite?.createdBy === 'string' && invite.createdBy.trim()
      ? invite.createdBy.trim()
      : null;

    const updates: TeacherInviteAtomicUpdate[] = [
      { path: `${invitePath}/status`, value: 'redeemed' },
      { path: `${invitePath}/redeemedBy`, value: uid },
      { path: `${invitePath}/redeemedAt`, value: currentNow },
      { path: `${userPath}/role`, value: 'teacher' },
      ...(createdBy ? [{ path: `${userPath}/invitedBy`, value: createdBy }] : []),
      { path: `${userPath}/upgradedAt`, value: currentNow },
      { path: `${userPath}/upgradedFromInvite`, value: true },
      { path: `${userPath}/upgradedFromInviteHash`, value: codeSha256 },
      { path: `${userPath}/roleUpdatedAt`, value: currentNow },
      {
        path: `audit_logs/${auditId}`,
        value: {
          action: 'TEACHER_INVITE_REDEEMED',
          userId: uid,
          userRole: 'teacher',
          target: 'invitation',
          targetId: codeSha256Prefix,
          timestamp: new Date(currentNow).toISOString(),
          serverTime: currentNow,
          details: {
            previousRole: 'student',
            newRole: 'teacher',
            codeSha256Prefix,
          },
        },
      },
    ];

    let commitResult: 'committed' | 'permission_denied';
    try {
      commitResult = await database.commitAtomicRedemption(uid, claims, updates);
    } catch {
      return workerError('upgrade_failed', 503);
    }

    if (commitResult === 'committed') {
      return { body: { success: true }, status: 200 };
    }

    // 3. Atomic PATCH was rejected by RTDB rules (zero partial writes occurred).
    //    Re-read live state to classify the exact cause (restore fence, concurrent race, revoke, expiry).
    const [postRestoreFlag, postRestoreEpoch, postUserRaw, postInviteRaw] = await Promise.all([
      database.readValue('system_flags/restore_in_progress'),
      database.readValue('system_flags/restore_epoch'),
      database.readValue(userPath),
      database.readValue(invitePath),
    ]);

    if (isRestoreFlagActive(postRestoreFlag)) {
      return workerError('restoring', 503);
    }
    const observedEpoch = parseRestoreEpoch(postRestoreEpoch);
    if (observedEpoch !== initialEpoch) {
      return workerError('restoring', 503);
    }

    const postOutcome = evaluateRedemptionState(
      uid,
      asRecord(postUserRaw),
      asRecord(postInviteRaw),
      now(),
    );
    return postOutcome ?? workerError('invite_unavailable', 409);
  };

  return {
    async fetch(request: Request, env: TeacherInviteWorkerEnv): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname !== '/auth/teacher-invite/redeem') {
        return jsonResponse({ code: 'not_found' }, 404, '', false);
      }
      if (env.STUDENT_AUTH_ROUTES_ENABLED !== 'enabled') {
        return jsonResponse({ code: 'not_found' }, 404, '', false);
      }

      let allowedOrigins: Set<string>;
      try {
        allowedOrigins = getAllowedOrigins(env);
      } catch {
        return jsonResponse({ code: 'teacher_invite_unavailable' }, 503, '', false);
      }

      const origin = request.headers.get('Origin') ?? '';
      const allowed = Boolean(origin) && allowedOrigins.has(origin);
      if (!allowed) {
        return jsonResponse({ code: 'origin_denied' }, 403, origin, false);
      }

      const requestedHeaders = (request.headers.get('Access-Control-Request-Headers') ?? '')
        .split(',')
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);
      if (requestedHeaders.some((header) => !ALLOWED_CORS_HEADERS.has(header))) {
        return jsonResponse({ code: 'cors_header_denied' }, 403, origin, true);
      }

      if (request.method === 'OPTIONS') {
        const requestedMethod = request.headers.get('Access-Control-Request-Method')?.trim().toUpperCase() ?? '';
        if (requestedMethod !== 'POST') {
          return jsonResponse({ code: 'method_not_allowed' }, 405, origin, true, { Allow: 'OPTIONS, POST' });
        }
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Request-Id',
            'Access-Control-Max-Age': '86400',
            'Cache-Control': 'no-store',
            Vary: 'Origin',
          },
        });
      }

      if (request.method !== 'POST') {
        return jsonResponse({ code: 'method_not_allowed' }, 405, origin, true, { Allow: 'OPTIONS, POST' });
      }

      // Fast-path Content-Length cap check before consuming auth/rate-limit budget.
      const declaredLength = request.headers.get('content-length');
      if (declaredLength !== null) {
        const parsedLength = Number(declaredLength);
        if (Number.isFinite(parsedLength) && parsedLength > MAX_BODY_BYTES) {
          return jsonResponse({ code: 'body_too_large' }, 413, origin, true);
        }
      }

      if (!options.firebaseVerifier) {
        return jsonResponse({ code: 'teacher_invite_unavailable' }, 503, origin, true);
      }

      let verified: FirebaseIdentityResult;
      try {
        verified = await options.firebaseVerifier.verifyAuthorizationHeader(
          request.headers.get('Authorization'),
          env,
        );
      } catch {
        return jsonResponse({ code: 'teacher_invite_unavailable' }, 503, origin, true);
      }

      if (!verified.valid) {
        if (verified.reason === 'jwks_unavailable' || verified.reason === 'missing_project_id') {
          return jsonResponse({ code: 'teacher_invite_unavailable' }, 503, origin, true);
        }
        return jsonResponse({ code: 'unauthorized' }, 401, origin, true);
      }

      const uid = typeof verified.uid === 'string' ? verified.uid : '';
      if (!UID_PATTERN.test(uid)) {
        return jsonResponse({ code: 'unauthorized' }, 401, origin, true);
      }

      const clientIp = request.headers.get('CF-Connecting-IP')?.trim() || 'unknown';
      try {
        const withinLimit = await enforceDualRateLimit(
          [`teacher_invite_uid:${uid}`, `teacher_invite_ip:${clientIp}`],
          env,
        );
        if (!withinLimit) {
          return jsonResponse({ code: 'rate_limited' }, 429, origin, true);
        }
      } catch {
        return jsonResponse({ code: 'teacher_invite_unavailable' }, 503, origin, true);
      }

      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(request);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'invalid_request';
        if (message === 'body_too_large') {
          return jsonResponse({ code: 'body_too_large' }, 413, origin, true);
        }
        if (message === 'invalid_content_type') {
          return jsonResponse({ code: 'invalid_content_type' }, 415, origin, true);
        }
        return jsonResponse({ code: 'invalid_request' }, 400, origin, true);
      }

      const normalizedCode = normalizeTeacherInviteCode(body.code);
      if (!normalizedCode) {
        return jsonResponse({ code: 'invalid_code' }, 400, origin, true);
      }

      try {
        const result = await redeem(uid, normalizedCode, env);
        return jsonResponse(result.body, result.status, origin, true);
      } catch (error) {
        if (error instanceof RestoreFenceError) {
          return jsonResponse({ code: 'restoring' }, 503, origin, true);
        }
        return jsonResponse({ code: 'teacher_invite_unavailable' }, 503, origin, true);
      }
    },
  };
};
