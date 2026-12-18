import { getFirebaseServiceAccountAccessToken, type RepositoryEnv } from '../listening-authoring/rtdb.ts';
import { readListeningDatabaseValue } from '../listening-delivery.ts';

export type JsonRecord = Record<string, any>;
export type FirestoreTimestamp = { readonly __timestamp: number };
export interface FirestoreDocument {
  readonly name: string;
  readonly data: JsonRecord;
  readonly updateTime: string;
}

export interface HomeworkIntegrityRepositoryEnv extends RepositoryEnv {
  readonly FIRESTORE_EMULATOR_URL?: string;
  readonly FIRESTORE_EMULATOR_HOST?: string;
  readonly FIREBASE_DATABASE_EMULATOR_URL?: string;
  readonly FIREBASE_DATABASE_EMULATOR_HOST?: string;
  readonly LISTENING_DELIVERY_SECRET?: string;
}

export class HomeworkIntegrityError extends Error {
  constructor(readonly code: string, readonly status = 503) {
    super(code);
    this.name = 'HomeworkIntegrityError';
  }
}

export const asRecord = (value: unknown): JsonRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};

export const firestoreTimestamp = (ms: number): FirestoreTimestamp => ({ __timestamp: ms });

const isFirestoreTimestamp = (value: unknown): value is FirestoreTimestamp =>
  asRecord(value).__timestamp !== undefined && typeof asRecord(value).__timestamp === 'number';

export const decodeFirestoreValue = (value: JsonRecord): any => {
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('nullValue' in value) return null;
  if (asRecord(value.mapValue).fields) return decodeFirestoreFields(asRecord(value.mapValue).fields);
  if (value.mapValue && typeof value.mapValue === 'object') return {};
  if (Array.isArray(asRecord(value.arrayValue).values)) {
    return asRecord(value.arrayValue).values.map((entry: JsonRecord) => decodeFirestoreValue(entry));
  }
  if (value.arrayValue && typeof value.arrayValue === 'object') return [];
  return null;
};

export const decodeFirestoreFields = (fields: JsonRecord = {}): JsonRecord =>
  Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeFirestoreValue(asRecord(value))]));

export const encodeFirestoreValue = (value: any): JsonRecord => {
  if (value === null || value === undefined) return { nullValue: null };
  if (isFirestoreTimestamp(value)) return { timestampValue: new Date(value.__timestamp).toISOString() };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeFirestoreValue) } };
  return { mapValue: { fields: encodeFirestoreFields(asRecord(value)) } };
};

export const encodeFirestoreFields = (fields: JsonRecord): JsonRecord =>
  Object.fromEntries(
    Object.entries(fields)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, encodeFirestoreValue(value)]),
  );

export const safeDocSegment = (value: string): string =>
  value.replace(/[^A-Za-z0-9_-]/gu, '_').slice(0, 240);

export const readTimestampMs = (value: unknown): number =>
  typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : Number.NaN;

export function resolveFirestoreOrigin(env: HomeworkIntegrityRepositoryEnv): { origin: string; local: boolean } {
  const emulatorUrl = typeof env.FIRESTORE_EMULATOR_URL === 'string' && env.FIRESTORE_EMULATOR_URL.trim()
    ? env.FIRESTORE_EMULATOR_URL.trim().replace(/\/+$/u, '')
    : typeof env.FIRESTORE_EMULATOR_HOST === 'string' && env.FIRESTORE_EMULATOR_HOST.trim()
      ? `http://${env.FIRESTORE_EMULATOR_HOST.trim().replace(/^https?:\/\//u, '').replace(/\/+$/u, '')}`
      : null;
  const local = Boolean(emulatorUrl && (env.LOCAL_EMULATOR_AUTH === 'true' || env.FIREBASE_PROJECT_ID?.startsWith('demo-')));
  return {
    origin: local && emulatorUrl ? emulatorUrl : 'https://firestore.googleapis.com',
    local,
  };
}

export function resolveRtdbBaseUrl(env: HomeworkIntegrityRepositoryEnv): { baseUrl: string | null; local: boolean } {
  const rawDbUrl = typeof env.FIREBASE_DB_URL === 'string' && env.FIREBASE_DB_URL.trim()
    ? env.FIREBASE_DB_URL.trim().replace(/\/+$/u, '')
    : null;
  const emulatorBase = typeof env.FIREBASE_DATABASE_EMULATOR_URL === 'string' && env.FIREBASE_DATABASE_EMULATOR_URL.trim()
    ? env.FIREBASE_DATABASE_EMULATOR_URL.trim().replace(/\/+$/u, '')
    : typeof env.FIREBASE_DATABASE_EMULATOR_HOST === 'string' && env.FIREBASE_DATABASE_EMULATOR_HOST.trim()
      ? `http://${env.FIREBASE_DATABASE_EMULATOR_HOST.trim().replace(/^https?:\/\//u, '').replace(/\/+$/u, '')}`
      : null;
  const local = env.LOCAL_EMULATOR_AUTH === 'true' || Boolean(env.FIREBASE_PROJECT_ID?.startsWith('demo-'));
  if (rawDbUrl) return { baseUrl: rawDbUrl, local: local && /^https?:\/\/(localhost|127\.0\.0\.1)/iu.test(rawDbUrl) };
  if (local && emulatorBase) return { baseUrl: emulatorBase, local: true };
  return { baseUrl: null, local: false };
}

export interface RtdbReadQuery {
  readonly orderBy: string;
  readonly equalTo: string | number | boolean;
}

export interface FirebaseAdminRestClient {
  readonly projectId: string;
  readonly local: boolean;
  readonly docName: (relativePath: string) => string;
  readonly readDoc: (relativePath: string) => Promise<FirestoreDocument | null>;
  readonly readManyDocs: (relativePaths: readonly string[]) => Promise<readonly (FirestoreDocument | null)[]>;
  readonly queryDocs: (structuredQuery: JsonRecord) => Promise<readonly FirestoreDocument[]>;
  readonly commitWrites: (writes: readonly JsonRecord[]) => Promise<void>;
  readonly readRtdb: <T = unknown>(path: string, query?: RtdbReadQuery) => Promise<T | null>;
  readonly patchRtdb: (updates: Readonly<Record<string, unknown>>) => Promise<void>;
  readonly putRtdb: (path: string, value: unknown) => Promise<void>;
  readonly assertNotRestoring: () => Promise<void>;
}

export function createFirebaseAdminRestClient(
  env: HomeworkIntegrityRepositoryEnv,
  fetchImpl: typeof fetch = globalThis.fetch,
): FirebaseAdminRestClient {
  const projectId = env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new HomeworkIntegrityError('homework_integrity_unavailable', 503);

  const { origin, local } = resolveFirestoreOrigin(env);
  const rtdbInfo = resolveRtdbBaseUrl(env);
  const docRoot = `projects/${projectId}/databases/(default)/documents`;
  const docName = (relativePath: string) => `${docRoot}/${relativePath}`;

  const getToken = async (): Promise<string> =>
    local ? 'owner' : getFirebaseServiceAccountAccessToken(env, fetchImpl);

  const fsRequest = async (path: string, init: RequestInit = {}) =>
    fetchImpl(`${origin}/v1/${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${await getToken()}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });

  const readDoc = async (relativePath: string): Promise<FirestoreDocument | null> => {
    const response = await fsRequest(docName(relativePath));
    if (response.status === 404) return null;
    if (!response.ok) throw new HomeworkIntegrityError('homework_integrity_read_failed', 503);
    const body = (await response.json()) as JsonRecord;
    if (typeof body.updateTime !== 'string') throw new HomeworkIntegrityError('homework_integrity_invalid_document', 500);
    return {
      name: typeof body.name === 'string' ? body.name : docName(relativePath),
      data: decodeFirestoreFields(asRecord(body.fields)),
      updateTime: body.updateTime,
    };
  };

  const readManyDocs = async (relativePaths: readonly string[]): Promise<readonly (FirestoreDocument | null)[]> => {
    if (relativePaths.length === 0) return [];
    const response = await fsRequest(`${docRoot}:batchGet`, {
      method: 'POST',
      body: JSON.stringify({ documents: relativePaths.map(docName) }),
    });
    if (response.status === 404 || response.status === 405) {
      return Promise.all(relativePaths.map((p) => readDoc(p)));
    }
    if (!response.ok) throw new HomeworkIntegrityError('homework_integrity_read_failed', 503);
    const body = await response.json().catch(() => null);
    if (!Array.isArray(body)) return Promise.all(relativePaths.map((p) => readDoc(p)));
    const found = new Map<string, FirestoreDocument>();
    for (const entry of body) {
      const document = asRecord(asRecord(entry).found);
      if (typeof document.name !== 'string' || typeof document.updateTime !== 'string') continue;
      found.set(document.name, {
        name: document.name,
        data: decodeFirestoreFields(asRecord(document.fields)),
        updateTime: document.updateTime,
      });
    }
    return relativePaths.map((p) => found.get(docName(p)) ?? null);
  };

  const queryDocs = async (structuredQuery: JsonRecord): Promise<readonly FirestoreDocument[]> => {
    const response = await fsRequest(`${docRoot}:runQuery`, {
      method: 'POST',
      body: JSON.stringify({ structuredQuery }),
    });
    if (response.status === 404) return [];
    if (!response.ok) throw new HomeworkIntegrityError('homework_integrity_read_failed', 503);
    const rows = (await response.json().catch(() => [])) as unknown;
    if (!Array.isArray(rows)) return [];
    const results: FirestoreDocument[] = [];
    for (const row of rows) {
      const document = asRecord(asRecord(row).document);
      if (typeof document.name !== 'string') continue;
      results.push({
        name: document.name,
        data: decodeFirestoreFields(asRecord(document.fields)),
        updateTime: typeof document.updateTime === 'string' ? document.updateTime : '',
      });
    }
    return results;
  };

  const commitWrites = async (writes: readonly JsonRecord[]): Promise<void> => {
    if (writes.length === 0) return;
    const response = await fsRequest(`${docRoot}:commit`, {
      method: 'POST',
      body: JSON.stringify({ writes }),
    });
    if (!response.ok) {
      const conflict = response.status === 409 || response.status === 412;
      throw new HomeworkIntegrityError(
        conflict ? 'homework_integrity_conflict' : 'homework_integrity_write_failed',
        conflict ? 409 : 503,
      );
    }
  };

  const buildRtdbUrl = (path: string, query?: RtdbReadQuery): string => {
    if (!rtdbInfo.baseUrl) throw new HomeworkIntegrityError('homework_rtdb_unavailable', 503);
    const url = new URL(rtdbInfo.baseUrl);
    const clean = path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
    url.pathname = `${url.pathname.replace(/\/+$/u, '')}/${clean}.json`;
    if (rtdbInfo.local && !url.searchParams.has('ns')) {
      url.searchParams.set('ns', projectId);
    }
    if (query) {
      url.searchParams.set('orderBy', JSON.stringify(query.orderBy));
      url.searchParams.set('equalTo', JSON.stringify(query.equalTo));
    }
    return url.toString();
  };

  const readRtdb = async <T = unknown>(path: string, query?: RtdbReadQuery): Promise<T | null> => {
    if (typeof env.readDatabaseValue === 'function') {
      return (await env.readDatabaseValue(path)) as T | null;
    }
    if (!rtdbInfo.baseUrl) {
      return (await readListeningDatabaseValue(env as any, path)) as T | null;
    }
    const accessToken = rtdbInfo.local ? 'owner' : await getFirebaseServiceAccountAccessToken(env, fetchImpl);
    const response = await fetchImpl(buildRtdbUrl(path, query), {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new HomeworkIntegrityError('homework_rtdb_read_failed', 503);
    return (await response.json()) as T | null;
  };

  const patchRtdb = async (updates: Readonly<Record<string, unknown>>): Promise<void> => {
    if (Object.keys(updates).length === 0) return;
    if (!rtdbInfo.baseUrl) return;
    const accessToken = rtdbInfo.local ? 'owner' : await getFirebaseServiceAccountAccessToken(env, fetchImpl);
    const response = await fetchImpl(buildRtdbUrl(''), {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    if (!response.ok) throw new HomeworkIntegrityError('homework_rtdb_write_failed', 503);
  };

  const putRtdb = async (path: string, value: unknown): Promise<void> => {
    if (!rtdbInfo.baseUrl) return;
    const accessToken = rtdbInfo.local ? 'owner' : await getFirebaseServiceAccountAccessToken(env, fetchImpl);
    const response = await fetchImpl(buildRtdbUrl(path), {
      method: 'PUT',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    });
    if (!response.ok) throw new HomeworkIntegrityError('homework_rtdb_write_failed', 503);
  };

  const assertNotRestoring = async (): Promise<void> => {
    let flag: unknown;
    try {
      flag = await readRtdb('system_flags/restore_in_progress');
    } catch {
      throw new HomeworkIntegrityError('restore_state_unavailable', 503);
    }
    if (flag === true || asRecord(flag).active === true || asRecord(flag).inProgress === true) {
      throw new HomeworkIntegrityError('restore_in_progress', 503);
    }
  };

  return {
    projectId,
    local,
    docName,
    readDoc,
    readManyDocs,
    queryDocs,
    commitWrites,
    readRtdb,
    patchRtdb,
    putRtdb,
    assertNotRestoring,
  };
}
