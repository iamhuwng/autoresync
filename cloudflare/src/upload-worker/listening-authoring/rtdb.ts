import { SignJWT, UnsecuredJWT, importPKCS8 } from 'jose';
import { readJson, record } from '../external-audio/protocol.ts';

export interface RepositoryEnv {
  readonly FIREBASE_DB_URL?: string;
  readonly FIREBASE_PROJECT_ID?: string;
  readonly FIREBASE_WEB_API_KEY?: string;
  readonly GOOGLE_SA_KEY?: string;
  readonly LISTENING_AUTHORING_IDEMPOTENCY_SECRET?: string;
  readonly LISTENING_AUTHORING_DEV_WRITES_ENABLED?: string;
  readonly LOCAL_EMULATOR_AUTH?: string;
  readonly readDatabaseValue?: (path: string, query?: FirebaseRtdbQuery) => Promise<unknown>;
}

export interface FirebaseRtdbQuery {
  readonly orderBy: '$key' | string;
  readonly equalTo?: string | number | boolean | null;
  readonly limitToFirst?: number;
  readonly limitToLast?: number;
}

export interface FirebaseRtdbAuthRequest {
  readonly path: string;
  readonly query?: FirebaseRtdbQuery;
}

export interface CourseBookAuthority102EnrollmentClaims {
  readonly operation: 'enrollment-transition';
  readonly actorUid: string;
  readonly courseId: string;
  readonly studentId: string;
  readonly legacyEnrollmentId: string;
  readonly expectedLegacyRevision: number;
  readonly expectedAuthorityRevision: number;
  readonly operationId: string;
}

export interface CourseBookAuthority102ReleaseClaims {
  readonly operation: 'release-transition';
  readonly actorUid: string;
  readonly courseId: string;
  readonly moduleId: string;
  readonly studentId: string;
  readonly expectedReleaseRevision: number;
  readonly operationId: string;
}

export interface CourseBookAuthority102RequestClaims {
  readonly operation: 'enrollment-request-transition';
  readonly actorUid: string;
  readonly courseId: string;
  readonly studentId: string;
  readonly legacyEnrollmentId: string;
  readonly requestId: string;
  readonly requestType: 'join' | 'unenroll';
  readonly expectedLegacyRevision: number;
  readonly expectedAuthorityRevision: number;
  readonly operationId: string;
}

export type CourseBookAuthority102Claims =
  | CourseBookAuthority102PlacementClaims
  | CourseBookAuthority102RequestClaims
  | CourseBookAuthority102EnrollmentClaims
  | CourseBookAuthority102ReleaseClaims;

export interface CourseBookAuthority102PlacementClaims {
  readonly operation: 'placement-transition';
  readonly action: 'create' | 'revoke';
  readonly actorUid: string;
  readonly courseId: string;
  readonly moduleId: string;
  readonly courseMaterialId: string;
  readonly operationId: string;
  readonly expectedPlacementRevision: number;
  readonly nextPlacementRevision: number;
  readonly fingerprint: string;
}

export type CourseBookAuthority102TokenProvider =
  (claims: CourseBookAuthority102Claims) => Promise<string>;

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
}

const OAUTH2_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const IDENTITY_TOOLKIT_CUSTOM_TOKEN_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken';
const FIREBASE_CUSTOM_TOKEN_AUDIENCE = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';
const FIREBASE_SCOPES = [
  'https://www.googleapis.com/auth/firebase.database',
  'https://www.googleapis.com/auth/datastore',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');
const ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{2,159}$/u;
const PATH_ID = /^[A-Za-z0-9._:@-]{1,160}$/u;
const OPERATION = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

class TokenCache {
  private cachedToken: string | null = null;
  private expiresAt = 0;

  constructor(
    private readonly saKeyJson: string,
    private readonly fetchImpl: typeof fetch,
  ) {}

  async getToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.expiresAt - REFRESH_BUFFER_MS) {
      return this.cachedToken;
    }
    let serviceAccount: ServiceAccountKey;
    try {
      serviceAccount = JSON.parse(this.saKeyJson) as ServiceAccountKey;
    } catch {
      throw new Error('invalid_google_sa_key');
    }
    if (!serviceAccount.client_email || !serviceAccount.private_key) {
      throw new Error('invalid_google_sa_key');
    }

    const privateKey = await importPKCS8(serviceAccount.private_key, 'RS256');
    const now = Math.floor(Date.now() / 1000);
    const assertion = await new SignJWT({
      iss: serviceAccount.client_email,
      sub: serviceAccount.client_email,
      aud: OAUTH2_TOKEN_URL,
      iat: now,
      exp: now + 3600,
      scope: FIREBASE_SCOPES,
    })
      .setProtectedHeader({ alg: 'RS256' })
      .sign(privateKey);

    const response = await this.fetchImpl.call(globalThis, OAUTH2_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${assertion}`,
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`google_oauth_failed:${response.status}:${body}`);

    const token = JSON.parse(body) as TokenResponse;
    if (typeof token.access_token !== 'string' || token.access_token === '') {
      throw new Error('google_oauth_failed:invalid_response');
    }

    this.cachedToken = token.access_token;
    this.expiresAt = Date.now() + Math.max(0, (token.expires_in || 3600) * 1000);
    return this.cachedToken;
  }
}

const tokenCaches = new Map<string, TokenCache>();
const getTokenCache = (saKeyJson: string, fetchImpl: typeof fetch): TokenCache => {
  let cache = tokenCaches.get(saKeyJson);
  if (!cache) {
    cache = new TokenCache(saKeyJson, fetchImpl);
    tokenCaches.set(saKeyJson, cache);
  }
  return cache;
};

export const getFirebaseServiceAccountAccessToken = (
  env: RepositoryEnv,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<string> => {
  if (!env.GOOGLE_SA_KEY?.trim()) throw new Error('missing_google_sa_key');
  return getTokenCache(env.GOOGLE_SA_KEY, fetchImpl).getToken();
};

const stableCourseClaims = (claims: CourseBookAuthority102Claims): string => {
  switch (claims.operation) {
    case 'placement-transition':
      return JSON.stringify({ operation: claims.operation, action: claims.action, actorUid: claims.actorUid,
        courseId: claims.courseId, moduleId: claims.moduleId, courseMaterialId: claims.courseMaterialId,
        operationId: claims.operationId, expectedPlacementRevision: claims.expectedPlacementRevision,
        nextPlacementRevision: claims.nextPlacementRevision, fingerprint: claims.fingerprint });
    case 'enrollment-transition':
      return JSON.stringify({
        operation: claims.operation,
        actorUid: claims.actorUid,
        courseId: claims.courseId,
        studentId: claims.studentId,
        legacyEnrollmentId: claims.legacyEnrollmentId,
        expectedLegacyRevision: claims.expectedLegacyRevision,
        expectedAuthorityRevision: claims.expectedAuthorityRevision,
        operationId: claims.operationId,
      });
    case 'release-transition':
      return JSON.stringify({
        operation: claims.operation,
        actorUid: claims.actorUid,
        courseId: claims.courseId,
        moduleId: claims.moduleId,
        studentId: claims.studentId,
        expectedReleaseRevision: claims.expectedReleaseRevision,
        operationId: claims.operationId,
      });
    case 'enrollment-request-transition':
      return JSON.stringify({
        operation: claims.operation, actorUid: claims.actorUid, courseId: claims.courseId,
        studentId: claims.studentId, legacyEnrollmentId: claims.legacyEnrollmentId,
        requestId: claims.requestId, requestType: claims.requestType,
        expectedLegacyRevision: claims.expectedLegacyRevision,
        expectedAuthorityRevision: claims.expectedAuthorityRevision, operationId: claims.operationId,
      });
    default:
      throw new Error('invalid_course_book_authority_102_claims');
  }
};

const assertCourseClaims = (claims: CourseBookAuthority102Claims): void => {
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) {
    throw new Error('invalid_course_book_authority_102_claims');
  }
  if (claims.operation === 'placement-transition') {
    const keys = Object.keys(claims).sort().join('\u0000');
    if (keys !== ['operation', 'action', 'actorUid', 'courseId', 'moduleId', 'courseMaterialId', 'operationId',
      'expectedPlacementRevision', 'nextPlacementRevision', 'fingerprint'].sort().join('\u0000')
      || !['create', 'revoke'].includes(claims.action)
      || ![claims.actorUid, claims.courseId, claims.moduleId, claims.courseMaterialId].every((value) => ID.test(value))
      || !OPERATION.test(claims.operationId) || !/^[0-9a-f]{64}$/u.test(claims.fingerprint)
      || !Number.isSafeInteger(claims.expectedPlacementRevision) || claims.expectedPlacementRevision < 0
      || !Number.isSafeInteger(claims.nextPlacementRevision) || claims.nextPlacementRevision !== claims.expectedPlacementRevision + 1
      || (claims.action === 'create' && claims.expectedPlacementRevision !== 0)
      || (claims.action === 'revoke' && claims.expectedPlacementRevision < 1)) throw new Error('invalid_course_book_authority_102_claims');
    return;
  }
  if (claims.operation === 'enrollment-transition') {
    const keys = Object.keys(claims as unknown as Record<string, unknown>).sort();
    if (keys.join('\u0000') !== [
      'actorUid', 'courseId', 'expectedAuthorityRevision', 'expectedLegacyRevision',
      'legacyEnrollmentId', 'operation', 'operationId', 'studentId',
    ].sort().join('\u0000')) {
      throw new Error('invalid_course_book_authority_102_claims');
    }
    if (![claims.actorUid, claims.courseId, claims.studentId, claims.legacyEnrollmentId]
      .every((value) => typeof value === 'string' && ID.test(value))
      || !OPERATION.test(claims.operationId)
      || !Number.isSafeInteger(claims.expectedLegacyRevision)
      || !Number.isSafeInteger(claims.expectedAuthorityRevision)
      || claims.expectedLegacyRevision < 0
      || claims.expectedAuthorityRevision < 0) {
      throw new Error('invalid_course_book_authority_102_claims');
    }
    return;
  }
  if (claims.operation === 'release-transition') {
    const keys = Object.keys(claims as unknown as Record<string, unknown>).sort();
    if (keys.join('\u0000') !== [
      'actorUid', 'courseId', 'expectedReleaseRevision', 'moduleId',
      'operation', 'operationId', 'studentId',
    ].sort().join('\u0000')) {
      throw new Error('invalid_course_book_authority_102_claims');
    }
    if (![claims.actorUid, claims.courseId, claims.moduleId, claims.studentId]
      .every((value) => typeof value === 'string' && ID.test(value))
      || !OPERATION.test(claims.operationId)
      || !Number.isSafeInteger(claims.expectedReleaseRevision)
      || claims.expectedReleaseRevision < 0) {
      throw new Error('invalid_course_book_authority_102_claims');
    }
    return;
  }
  if (claims.operation === 'enrollment-request-transition') {
    const keys = Object.keys(claims as unknown as Record<string, unknown>).sort();
    if (keys.join('\u0000') !== [
      'actorUid', 'courseId', 'expectedAuthorityRevision', 'expectedLegacyRevision',
      'legacyEnrollmentId', 'operation', 'operationId', 'requestId', 'requestType', 'studentId',
    ].sort().join('\u0000')) throw new Error('invalid_course_book_authority_102_claims');
    if (!ID.test(claims.actorUid)
      || ![claims.courseId, claims.studentId, claims.legacyEnrollmentId]
        .every((value) => typeof value === 'string' && PATH_ID.test(value))
      || !/^[A-Za-z0-9_-]{1,128}$/u.test(claims.requestId)
      || (claims.requestType !== 'join' && claims.requestType !== 'unenroll')
      || !OPERATION.test(claims.operationId)
      || !Number.isSafeInteger(claims.expectedLegacyRevision)
      || !Number.isSafeInteger(claims.expectedAuthorityRevision)
      || claims.expectedLegacyRevision < 0 || claims.expectedAuthorityRevision < 0) {
      throw new Error('invalid_course_book_authority_102_claims');
    }
    return;
  }
  throw new Error('invalid_course_book_authority_102_claims');
};

const jwtClaimsFor = (claims: CourseBookAuthority102Claims): Record<string, unknown> => {
  switch (claims.operation) {
    case 'placement-transition':
      return { courseBookAuthority102: true, ...claims };
    case 'enrollment-transition':
      return {
        courseBookAuthority102: true,
        operation: claims.operation,
        actorUid: claims.actorUid,
        courseId: claims.courseId,
        studentId: claims.studentId,
        legacyEnrollmentId: claims.legacyEnrollmentId,
        expectedLegacyRevision: claims.expectedLegacyRevision,
        expectedAuthorityRevision: claims.expectedAuthorityRevision,
        operationId: claims.operationId,
      };
    case 'release-transition':
      return {
        courseBookAuthority102: true,
        operation: claims.operation,
        actorUid: claims.actorUid,
        courseId: claims.courseId,
        moduleId: claims.moduleId,
        studentId: claims.studentId,
        expectedReleaseRevision: claims.expectedReleaseRevision,
        operationId: claims.operationId,
      };
    case 'enrollment-request-transition':
      return {
        courseBookAuthority102: true, operation: claims.operation,
        actorUid: claims.actorUid, courseId: claims.courseId, studentId: claims.studentId,
        legacyEnrollmentId: claims.legacyEnrollmentId, requestId: claims.requestId,
        requestType: claims.requestType, expectedLegacyRevision: claims.expectedLegacyRevision,
        expectedAuthorityRevision: claims.expectedAuthorityRevision, operationId: claims.operationId,
      };
    default:
      throw new Error('invalid_course_book_authority_102_claims');
  }
};

/** Mints and exchanges a short-lived Firebase ID token for one exact #102 mutation. */
export const createCourseBookAuthority102TokenProvider = (options: {
  readonly env: RepositoryEnv;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
}): CourseBookAuthority102TokenProvider => {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const tokenCache = new Map<string, { token: string; expiresAt: number }>();
  return async (claims: CourseBookAuthority102Claims): Promise<string> => {
    assertCourseClaims(claims);
    const serviceAccountJson = options.env.GOOGLE_SA_KEY?.trim();
    const apiKey = options.env.FIREBASE_WEB_API_KEY?.trim();
    if (!serviceAccountJson) throw new Error('missing_course_book_authority_google_sa_key');
    if (!apiKey) throw new Error('missing_course_book_authority_firebase_web_api_key');
    let serviceAccount: ServiceAccountKey;
    try {
      serviceAccount = JSON.parse(serviceAccountJson) as ServiceAccountKey;
    } catch {
      throw new Error('invalid_course_book_authority_google_sa_key');
    }
    if (!serviceAccount || typeof serviceAccount !== 'object' || Array.isArray(serviceAccount)
      || typeof serviceAccount.client_email !== 'string'
      || !serviceAccount.client_email.trim()
      || typeof serviceAccount.private_key !== 'string'
      || !serviceAccount.private_key.trim()) {
      throw new Error('invalid_course_book_authority_google_sa_key');
    }
    const cacheKey = JSON.stringify([
      apiKey,
      serviceAccountJson,
      stableCourseClaims(claims),
    ]);
    const cached = tokenCache.get(cacheKey);
    if (cached && now() < cached.expiresAt - 60_000) return cached.token;
    const issuedAt = Math.floor(now() / 1000);
    const privateKey = await importPKCS8(serviceAccount.private_key, 'RS256');
    const customToken = await new SignJWT({
      iss: serviceAccount.client_email,
      sub: serviceAccount.client_email,
      aud: FIREBASE_CUSTOM_TOKEN_AUDIENCE,
      iat: issuedAt,
      exp: issuedAt + 300,
      uid: `course-book-authority-102:${claims.operationId}`,
      claims: jwtClaimsFor(claims),
    }).setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).sign(privateKey);
    let response: Response;
    try {
      response = await fetchImpl.call(globalThis, `${IDENTITY_TOOLKIT_CUSTOM_TOKEN_URL}?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: customToken, returnSecureToken: true }),
      });
    } catch {
      throw new Error('course_book_authority_token_exchange_transport_failed');
    }
    const raw = await response.text();
    if (!response.ok) throw new Error(`course_book_authority_token_exchange_failed:${response.status}`);
    let exchanged: { idToken?: unknown; expiresIn?: unknown };
    try {
      exchanged = JSON.parse(raw) as { idToken?: unknown; expiresIn?: unknown };
    } catch {
      throw new Error('course_book_authority_token_exchange_invalid_response');
    }
    const expiresIn = exchanged.expiresIn;
    const expiresInString = typeof expiresIn === 'number'
      ? Number.isSafeInteger(expiresIn) ? String(expiresIn) : ''
      : typeof expiresIn === 'string' ? expiresIn : '';
    const expiresInSeconds = Number(expiresInString);
    if (typeof exchanged.idToken !== 'string'
      || exchanged.idToken.length < 16
      || exchanged.idToken.trim() !== exchanged.idToken
      || !/^\d+$/u.test(expiresInString)
      || !Number.isSafeInteger(expiresInSeconds)
      || expiresInSeconds < 1) {
      throw new Error('course_book_authority_token_exchange_invalid_response');
    }
    const lifetime = Math.min(300, expiresInSeconds) * 1000;
    tokenCache.set(cacheKey, { token: exchanged.idToken, expiresAt: now() + lifetime });
    return exchanged.idToken;
  };
};

const parseJsonBody = (value: string): unknown => {
  if (!value.trim()) return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const encodeRtdbPath = (path: string): string =>
  path
    .split('/')
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join('/');

const isLocalEmulatorRtdb = (env: RepositoryEnv): boolean => {
  const e = env as RepositoryEnv & { LOCAL_EMULATOR_AUTH?: string };
  if (e.LOCAL_EMULATOR_AUTH !== 'true' || env.FIREBASE_PROJECT_ID !== 'demo-luyentap-local') {
    return false;
  }
  try {
    const parsed = new URL(env.FIREBASE_DB_URL ?? '');
    return parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  } catch {
    return false;
  }
};

const rtdbUrl = (env: RepositoryEnv, path: string): string => {
  const baseUrl = env.FIREBASE_DB_URL?.trim();
  if (!baseUrl) throw new Error('missing_firebase_db_url');
  const parsed = new URL(baseUrl);
  const encodedPath = encodeRtdbPath(path);
  const basePath = parsed.pathname.replace(/\/$/u, '');
  parsed.pathname = encodedPath ? `${basePath}/${encodedPath}.json` : `${basePath}/.json`;
  return parsed.toString();
};

const withQuery = (
  url: string,
  query?: FirebaseRtdbQuery,
  authToken?: string,
): string => {
  const parsed = new URL(url);
  if (query) {
    parsed.searchParams.set('orderBy', JSON.stringify(query.orderBy));
    if (query.equalTo !== undefined) parsed.searchParams.set('equalTo', JSON.stringify(query.equalTo));
    if (query.limitToFirst !== undefined) parsed.searchParams.set('limitToFirst', String(query.limitToFirst));
    if (query.limitToLast !== undefined) parsed.searchParams.set('limitToLast', String(query.limitToLast));
  }
  if (authToken !== undefined) parsed.searchParams.set('auth', authToken);
  return parsed.toString();
};

const PATCH_PATH = /^(?:[A-Za-z0-9_:-]|%[0-9A-F]{2}){1,256}(?:\/(?:[A-Za-z0-9_:-]|%[0-9A-F]{2}){1,256})*$/u;

export type ListeningV2TeacherClaim =
  | { readonly op: 'publish'; readonly id: string; readonly rev: number; readonly until: number }
  | { readonly op: 'archive' | 'restore'; readonly id: string; readonly ver: string; readonly until: number }
  | {
    readonly op: 'upgrade_ref';
    readonly id: string;
    readonly fromVer: string;
    readonly toVer: string;
    readonly draftRev?: number;
    readonly until: number;
  }
  | { readonly op: 'clone'; readonly id: string; readonly toVer: string; readonly opId: string; readonly until: number };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type ListeningV2CourseStudentClaim =
  | {
    readonly op: 'm4_submit';
    readonly pid: string;
    readonly sid: string;
    readonly subId: string;
    readonly resId: string;
    readonly until: number;
  }
  | {
    readonly op: 'm5_start';
    readonly pid: string;
    readonly sid: string;
    readonly attId: string;
    readonly ver: string;
    readonly enrId: string;
    readonly subId?: string;
    readonly until: number;
  }
  | {
    readonly op: 'm5_submit';
    readonly pid: string;
    readonly sid: string;
    readonly attId: string;
    readonly resId: string;
    readonly enrId: string;
    readonly until: number;
  };

async function mintCustomClaimIdToken(
  env: RepositoryEnv,
  actor: string,
  claims: Record<string, unknown>,
  issuedAt: number,
  ttlSeconds: number,
  fetchImpl = globalThis.fetch,
): Promise<string> {
  if (isLocalEmulatorRtdb(env) && new URL(env.FIREBASE_DB_URL!).searchParams.get('ns') === 'demo-luyentap-local') {
    // RTDB's local Auth verifier accepts unsigned emulator ID tokens. This
    // branch requires the exact demo namespace and a loopback RTDB URL.
    return new UnsecuredJWT({ ...claims, user_id: actor, auth_time: issuedAt })
      .setIssuer('https://securetoken.google.com/demo-luyentap-local')
      .setAudience('demo-luyentap-local').setSubject(actor)
      .setIssuedAt(issuedAt).setExpirationTime(issuedAt + ttlSeconds).encode();
  }
  const saKey = env.GOOGLE_SA_KEY?.trim();
  const apiKey = env.FIREBASE_WEB_API_KEY?.trim();
  if (!saKey || !apiKey) throw new Error('listening_v2_publish_credentials_missing');
  const account = JSON.parse(saKey) as ServiceAccountKey;
  const key = await importPKCS8(account.private_key, 'RS256');
  const token = await new SignJWT({
    uid: actor, claims, iss: account.client_email, sub: account.client_email,
    aud: FIREBASE_CUSTOM_TOKEN_AUDIENCE, iat: issuedAt, exp: issuedAt + ttlSeconds,
  }).setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).sign(key);
  const response = await fetchImpl.call(globalThis, `${IDENTITY_TOOLKIT_CUSTOM_TOKEN_URL}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, returnSecureToken: true }), signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`listening_v2_publish_token_exchange_failed:${response.status}`);
  }
  const exchanged = record(await readJson(response, 16000, 'store_unavailable'));
  if (typeof exchanged.idToken !== 'string' || !exchanged.idToken) throw new Error('listening_v2_publish_token_missing');
  return exchanged.idToken;
}

function flattenClaimPrefix(
  prefix: 'lp_' | 'lcs_',
  claim: Record<string, unknown>,
): Record<string, unknown> {
  const flattened: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(claim)) {
    if (value !== undefined) flattened[`${prefix}${key}`] = value;
  }
  return flattened;
}

export async function mintListeningV2TeacherClaimToken(
  env: RepositoryEnv,
  actor: string,
  claim: DistributiveOmit<ListeningV2TeacherClaim, 'until'>,
  fetchImpl = globalThis.fetch,
): Promise<string> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const lp: ListeningV2TeacherClaim = { ...claim, until: (issuedAt + 120) * 1000 } as ListeningV2TeacherClaim;
  return mintCustomClaimIdToken(env, actor, flattenClaimPrefix('lp_', lp), issuedAt, 120, fetchImpl);
}

export async function mintListeningV2PublishToken(
  env: RepositoryEnv, actor: string, testId: string, revision: number, fetchImpl = globalThis.fetch,
): Promise<string> {
  return mintListeningV2TeacherClaimToken(env, actor, { op: 'publish', id: testId, rev: revision }, fetchImpl);
}

export async function mintListeningV2CourseStudentToken(
  env: RepositoryEnv,
  actor: string,
  claim: DistributiveOmit<ListeningV2CourseStudentClaim, 'until'>,
  fetchImpl = globalThis.fetch,
): Promise<string> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const lcs: ListeningV2CourseStudentClaim = { ...claim, until: (issuedAt + 60) * 1000 } as ListeningV2CourseStudentClaim;
  return mintCustomClaimIdToken(env, actor, flattenClaimPrefix('lcs_', lcs), issuedAt, 60, fetchImpl);
}

export class FirebaseRtdbRestClient {
  constructor(
    private readonly options: {
      env: RepositoryEnv;
      fetchImpl: typeof fetch;
      getAccessToken?: (request?: FirebaseRtdbAuthRequest) => Promise<string>;
      firebaseAuthToken?: boolean;
      getFirebaseAuthToken?: (request?: FirebaseRtdbAuthRequest) => Promise<string>;
    },
  ) {}

  async readValue(path: string, query?: FirebaseRtdbQuery): Promise<unknown> {
    if (this.options.env.readDatabaseValue) {
      return this.options.env.readDatabaseValue(path, query);
    }
    const auth = await this.requestAuth(path, query);
    const response = await this.options.fetchImpl.call(globalThis, auth.url, {
      method: 'GET',
      headers: auth.headers,
    });
    const body = parseJsonBody(await response.text());
    if (!response.ok) throw new Error(`firebase_rtdb_get_failed:${response.status}`);
    return body;
  }

  async readShallowKeys(path: string): Promise<unknown> {
    const auth = await this.requestAuth(path);
    const url = new URL(auth.url);
    url.searchParams.set('shallow', 'true');
    const response = await this.options.fetchImpl.call(globalThis, url.toString(), {
      method: 'GET',
      headers: auth.headers,
    });
    const body = parseJsonBody(await response.text());
    if (!response.ok) throw new Error(`firebase_rtdb_shallow_get_failed:${response.status}`);
    return body;
  }

  async readWithEtag<T>(path: string): Promise<{ data: T; etag: string }> {
    const auth = await this.requestAuth(path);
    const response = await this.options.fetchImpl.call(globalThis, auth.url, {
      method: 'GET',
      headers: {
        ...auth.headers,
        'X-Firebase-ETag': 'true',
      },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`firebase_rtdb_get_failed:${response.status}`);
    }
    const body = parseJsonBody(await response.text());
    const etag = response.headers.get('etag');
    if (!etag) throw new Error(`missing_firebase_etag:${path || '/'}`);
    return { data: body as T, etag };
  }

  async patchMultiLocation(
    updates: readonly { readonly path: string; readonly value: unknown }[],
  ): Promise<void> {
    if (!this.options.firebaseAuthToken) {
      throw new Error('firebase_rtdb_multi_location_patch_requires_firebase_auth_token');
    }
    await this.patchLocations(updates);
  }

  async patchAdminMultiLocation(updates: Readonly<Record<string, unknown>>): Promise<void> {
    if (this.options.firebaseAuthToken) {
      throw new Error('firebase_rtdb_admin_patch_requires_service_account');
    }
    await this.patchLocations(Object.entries(updates).map(([path, value]) => ({ path, value })));
  }

  /**
   * Multi-location PATCH scoped under `basePath`, writing exact relative child
   * paths in a single RTDB HTTP request. Each leaf path is still evaluated
   * independently by RTDB security rules.
   */
  async patchRelative(
    basePath: string,
    updates: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    const entries = Object.entries(updates);
    if (entries.length === 0) return;
    const payload: Record<string, unknown> = {};
    for (const [relativePath, value] of entries) {
      if (typeof relativePath !== 'string'
        || !relativePath
        || relativePath.startsWith('/')
        || relativePath.endsWith('/')
        || relativePath.includes('//')
        || relativePath.includes('..')
        || Object.prototype.hasOwnProperty.call(payload, relativePath)
        || Object.keys(payload).some((other) => relativePath.startsWith(`${other}/`) || other.startsWith(`${relativePath}/`))) {
        throw new Error('firebase_rtdb_relative_patch_invalid');
      }
      payload[relativePath] = value;
    }
    const auth = await this.requestAuth(basePath);
    let response: Response;
    try {
      response = await this.options.fetchImpl.call(globalThis, auth.url, {
        method: 'PATCH',
        headers: { ...auth.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch {
      throw new Error('firebase_rtdb_relative_patch_transport_failed');
    }
    if (!response.ok) {
      const body = (await response.text()).slice(0, 240).replace(/[\r]+/gu, ' ');
      throw new Error(`firebase_rtdb_patch_failed:${response.status}:${basePath}:${body}`);
    }
  }

  private async patchLocations(
    updates: readonly { readonly path: string; readonly value: unknown }[],
  ): Promise<void> {
    if (!Array.isArray(updates) || updates.length < 2) {
      throw new Error('firebase_rtdb_multi_location_patch_invalid');
    }
    const payload: Record<string, unknown> = {};
    for (const update of updates) {
      const path = update?.path;
      if (typeof path !== 'string' || !PATCH_PATH.test(path)
        || Object.prototype.hasOwnProperty.call(payload, path)
        || Object.keys(payload).some((other) => path.startsWith(`${other}/`) || other.startsWith(`${path}/`))) {
        throw new Error('firebase_rtdb_multi_location_patch_invalid');
      }
      payload[path] = update.value;
    }
    const auth = await this.requestAuth('');
    let response: Response;
    try {
      response = await this.options.fetchImpl.call(globalThis, auth.url, {
        method: 'PATCH',
        headers: { ...auth.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (/too many subrequests/iu.test(message)) {
        throw new Error('firebase_rtdb_multi_location_patch_too_many_subrequests');
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error('firebase_rtdb_multi_location_patch_timeout');
      }
      if (error instanceof TypeError) {
        throw new Error('firebase_rtdb_multi_location_patch_type_error');
      }
      throw new Error('firebase_rtdb_multi_location_patch_transport_failed');
    }
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      const reason = /permission denied/iu.test(errText)
        ? ':permission_denied'
        : /expired/iu.test(errText)
          ? ':token_expired'
          : /aud|audience|project/iu.test(errText)
            ? ':token_aud_mismatch'
            : /parse|invalid.*token|auth/iu.test(errText)
              ? ':token_invalid'
              : '';
      throw new Error(`firebase_rtdb_multi_location_patch_failed:${response.status}${reason}`);
    }
  }

  async writeIfMatch(path: string, value: unknown, etag: string): Promise<boolean> {
    const auth = await this.requestAuth(path);
    const response = await this.options.fetchImpl.call(globalThis, auth.url, {
      method: 'PUT',
      headers: {
        ...auth.headers,
        'Content-Type': 'application/json',
        'if-match': etag,
      },
      body: JSON.stringify(value),
    });
    if (response.status === 412) return false;
    if (!response.ok) {
      const body = (await response.text()).slice(0, 240).replace(/[\r]+/gu, ' ');
      throw new Error(`firebase_rtdb_put_failed:${response.status}:${path}:${body}`);
    }
    return true;
  }

  private async accessToken(request: FirebaseRtdbAuthRequest): Promise<string> {
    if (this.options.getAccessToken) return this.options.getAccessToken(request);
    if (isLocalEmulatorRtdb(this.options.env)) return 'owner';
    const saKey = this.options.env.GOOGLE_SA_KEY?.trim();
    if (!saKey) throw new Error('missing_google_sa_key');
    return getTokenCache(saKey, this.options.fetchImpl).getToken();
  }

  private async requestAuth(path: string, query?: FirebaseRtdbQuery): Promise<{
    url: string;
    headers: Record<string, string>;
  }> {
    if (this.options.firebaseAuthToken) {
      const getFirebaseAuthToken = this.options.getFirebaseAuthToken ?? this.options.getAccessToken;
      if (!getFirebaseAuthToken) {
        throw new Error('firebase_rtdb_multi_location_patch_requires_firebase_auth_token');
      }
      const token = await getFirebaseAuthToken({ path, query });
      if (typeof token !== 'string' || !token.trim()) {
        throw new Error('firebase_rtdb_multi_location_patch_requires_firebase_auth_token');
      }
      return { url: withQuery(rtdbUrl(this.options.env, path), query, token), headers: {} };
    }
    return {
      url: withQuery(rtdbUrl(this.options.env, path), query),
      headers: { Authorization: `Bearer ${await this.accessToken({ path, query })}` },
    };
  }
}
