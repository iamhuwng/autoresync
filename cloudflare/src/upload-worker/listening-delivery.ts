import {
  issueListeningAssetDeliveryUrl,
  refreshListeningAssetDeliveryUrl,
  ListeningAssetDeliveryError,
  type IssueListeningAssetDeliveryUrlInput,
  type ListeningAssetDeliveryDependencies,
  type ListeningDeliveryAssetGraph,
  type ListeningDeliveryIssuedUrl,
  type ListeningDeliveryLiveScope,
  type ListeningDeliveryRefreshedUrl,
  type ListeningDeliveryRangeProbeRequest,
  type ListeningDeliveryRangeProbeResult,
  type ListeningDeliveryRetainedLiveSession,
  type ListeningDeliveryRetainedResult,
  type ListeningDeliveryRetainedSoloAccess,
  type ListeningDeliveryRetainedVersion,
  type ListeningDeliverySoloScope,
  type RefreshListeningAssetDeliveryUrlInput,
} from '../../../src/features/assessment/listening/storage/listeningAssetDelivery.service.ts';
import type { ListeningMediaAssetReferences } from '../../../src/features/assessment/listening/storage/listeningAssetRegistry.ts';
import {
  FirebaseRtdbRestClient,
  type RepositoryEnv,
  type FirebaseRtdbQuery,
} from './listening-authoring/rtdb.ts';
import { buildListeningStudentSafeDocument } from './listening-authoring/published-material.ts';
import { ListeningAudioReplacementError, readListeningAudioReplacementWarning, resolveListeningAudioReplacement } from './listening-authoring/audio-replacement.ts';
import type { ListeningPublishedVersionRecord } from '../../../functions/src/listening-authoring/repository.shared';
import { readListeningCourseAccess } from './listening-course-access.ts';
import { BackblazeAudioSource } from './external-audio/b2-source.ts';
import { createExternalAudioConnections } from './external-audio/connections.ts';
import { createAudioCredentialStore } from './external-audio/credential-store.ts';
import { resolveExternalAudioProxyConfig } from './external-audio/proxy.ts';
import { externalAudioDraftsEnabled, externalAudioPrivateHomeworkEnabled, externalAudioPublicListeningEnabled, readDraftAudioAsset, type DraftAudioEnv } from './external-audio/draft-assets.ts';
import { DRAFT_AUDIO_ASSET_ID } from '../../../src/types/assessmentAudio.types.ts';

export interface ListeningDeliveryWorkerIssuer {
  issue(input: IssueListeningAssetDeliveryUrlInput): Promise<ListeningDeliveryIssuedUrl>;
  refresh?(input: RefreshListeningAssetDeliveryUrlInput): Promise<ListeningDeliveryRefreshedUrl>;
}

export type ListeningDeliveryWorkerEnv = RepositoryEnv & DraftAudioEnv & Record<string, unknown> & {
  LISTENING_DELIVERY_SECRET?: string;
  FIREBASE_DATABASE_EMULATOR_URL?: string;
  readDatabaseValue?: (path: string) => Promise<unknown>;
  resolveListeningDeliveryAssetGraph?: (assetId: string) => Promise<ListeningDeliveryAssetGraph | null>;
  createListeningAuthorizedUrl?: ListeningAssetDeliveryDependencies['signer']['createAuthorizedUrl'];
  probeListeningDeliveryRange?: (
    input: ListeningDeliveryRangeProbeRequest,
  ) => Promise<ListeningDeliveryRangeProbeResult>;
  readListeningHomeworkDocument?: (path: string) => Promise<unknown>;
  readListeningResultDocument?: (resultId: string, authorization: string | null) => Promise<unknown>;
  R2_BUCKET?: {
    get?: (key: string, options?: unknown) => Promise<unknown>;
    head?: (key: string) => Promise<unknown>;
  };
};
type WorkerEnv = ListeningDeliveryWorkerEnv;

export class ListeningDeliveryWorkerError extends Error {
  constructor(public readonly code: string, public readonly statusCode = 400, message?: string) {
    super(message ?? code);
    this.name = 'ListeningDeliveryWorkerError';
  }
}

const BROWSER_AUTHORITY_FIELDS = [
  'ownerId',
  'callerUserId',
  'context',
  'runtime',
  'durableKey',
  'url',
  'tokenId',
  'issuedAt',
  'expiresAt',
  'refreshAfter',
  'objectKey',
  'providerVersionId',
  'connectionId',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const DELIVERY_TOKEN_VERSION = 1;
const DELIVERY_CONTENT_PATH = '/listening-delivery/content';
const MIN_DELIVERY_SECRET_LENGTH = 32;
const DELIVERY_TTL_MS = 60 * 60 * 1000;
const DELIVERY_REFRESH_THRESHOLD_MS = 10 * 60 * 1000;

interface ListeningDeliveryContentToken {
  readonly version: 1;
  readonly tokenId: string;
  readonly assetId: string;
  readonly durableKey: string;
  readonly contentType: string;
  readonly expiresAt: number;
}

const bytesToBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
};

const base64UrlToBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};

const requireDeliverySecret = (env: WorkerEnv): string => {
  const secret = env.LISTENING_DELIVERY_SECRET;
  if (typeof secret !== 'string' || secret.length < MIN_DELIVERY_SECRET_LENGTH) {
    throw new ListeningDeliveryWorkerError('delivery_secret_unavailable', 500);
  }
  return secret;
};

const importDeliveryHmacKey = (
  env: WorkerEnv,
  usages: KeyUsage[],
): Promise<CryptoKey> => crypto.subtle.importKey(
  'raw',
  textEncoder.encode(requireDeliverySecret(env)),
  { name: 'HMAC', hash: 'SHA-256' },
  false,
  usages,
);

const createOpaqueId = (): string => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
};

const createDeliveryContentToken = async (
  env: WorkerEnv,
  payload: ListeningDeliveryContentToken,
): Promise<string> => {
  const encodedPayload = bytesToBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign(
    'HMAC',
    await importDeliveryHmacKey(env, ['sign']),
    textEncoder.encode(encodedPayload),
  );
  return `${encodedPayload}.${bytesToBase64Url(new Uint8Array(signature))}`;
};

export const createOwnerListeningPreviewUrl = async (
  env: WorkerEnv,
  input: { assetId: string; durableKey: string; contentType: string; expiresAt: number },
  requestUrl: string,
): Promise<string> => {
  const token = await createDeliveryContentToken(env, {
    version: DELIVERY_TOKEN_VERSION, tokenId: createOpaqueId(), ...input,
  });
  const url = new URL(DELIVERY_CONTENT_PATH, requestUrl);
  url.search = '';
  url.searchParams.set('token', token);
  return url.toString();
};

const readDeliveryContentToken = async (
  env: WorkerEnv,
  rawToken: string,
  now: number,
): Promise<ListeningDeliveryContentToken> => {
  const [encodedPayload, encodedSignature, extra] = rawToken.split('.');
  if (!encodedPayload || !encodedSignature || extra) {
    throw new ListeningDeliveryWorkerError('delivery_token_invalid', 403);
  }

  let signature: Uint8Array<ArrayBuffer>;
  let payload: unknown;
  try {
    signature = base64UrlToBytes(encodedSignature);
    payload = JSON.parse(textDecoder.decode(base64UrlToBytes(encodedPayload)));
  } catch {
    throw new ListeningDeliveryWorkerError('delivery_token_invalid', 403);
  }

  const signatureValid = await crypto.subtle.verify(
    'HMAC',
    await importDeliveryHmacKey(env, ['verify']),
    signature,
    textEncoder.encode(encodedPayload),
  );
  if (!signatureValid || !isRecord(payload)) {
    throw new ListeningDeliveryWorkerError('delivery_token_invalid', 403);
  }

  if (
    payload.version !== DELIVERY_TOKEN_VERSION
    || typeof payload.tokenId !== 'string'
    || !payload.tokenId
    || typeof payload.assetId !== 'string'
    || !payload.assetId
    || typeof payload.durableKey !== 'string'
    || !payload.durableKey
    || typeof payload.contentType !== 'string'
    || !payload.contentType
    || !Number.isSafeInteger(payload.expiresAt)
  ) {
    throw new ListeningDeliveryWorkerError('delivery_token_invalid', 403);
  }
  if (now >= Number(payload.expiresAt)) {
    throw new ListeningDeliveryWorkerError('delivery_token_expired', 403);
  }

  return payload as unknown as ListeningDeliveryContentToken;
};

const readJsonBody = async (request: Request): Promise<unknown> => {
  const contentType = request.headers.get('Content-Type')?.toLowerCase() ?? '';
  if (!contentType.includes('application/json')) return {};
  try {
    return await request.json();
  } catch {
    throw new ListeningDeliveryWorkerError('invalid_request', 400);
  }
};

const requireString = (
  body: Record<string, unknown>,
  field: string,
): string => {
  const value = body[field];
  if (typeof value !== 'string' || !value.trim()) {
    throw new ListeningDeliveryWorkerError(`${field}_required`, 400);
  }
  return value.trim();
};

const requireDatabaseKey = (
  body: Record<string, unknown>,
  field: 'assetId' | 'versionId' | 'testId' | 'sessionCode' | 'resultId' | 'homeworkId' | 'submissionId' | 'courseId' | 'moduleId' | 'operationId',
): string => {
  const value = requireString(body, field);
  if (value.length > 256 || /[.#$\[\]\/\u0000-\u001f\u007f]/.test(value)) {
    throw new ListeningDeliveryWorkerError(`${field}_invalid`, 400);
  }
  return value;
};

const requireSoloMode = (body: Record<string, unknown>) => {
  const mode = requireString(body, 'mode');
  if (mode !== 'self_study' && mode !== 'course_material' && mode !== 'homework') {
    throw new ListeningDeliveryWorkerError('mode_invalid', 400);
  }
  return mode;
};

const optionalString = (body: Record<string, unknown>, field: string): string | undefined => {
  const value = body[field];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

const optionalNumber = (body: Record<string, unknown>, field: string): number | undefined => {
  const value = body[field];
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
};

const requirePositiveNumber = (body: Record<string, unknown>, field: string): number => {
  const value = optionalNumber(body, field);
  if (value === undefined || value <= 0) {
    throw new ListeningDeliveryWorkerError(`${field}_required`, 400);
  }
  return value;
};

const assertNoBrowserAuthority = (body: Record<string, unknown>): void => {
  for (const field of BROWSER_AUTHORITY_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      throw new ListeningDeliveryWorkerError('browser_authority_not_allowed', 400);
    }
  }
};

const normalizeBooleanMap = (value: unknown): Record<string, true> | undefined => {
  if (!isRecord(value)) return undefined;
  const normalized: Record<string, true> = {};
  for (const [key, enabled] of Object.entries(value)) {
    if (enabled === true) normalized[key] = true;
  }
  return Object.keys(normalized).length ? normalized : undefined;
};

const normalizeReferences = (value: unknown): ListeningMediaAssetReferences => {
  const references = isRecord(value) ? value : {};
  return {
    drafts: normalizeBooleanMap(references.drafts),
    tests: normalizeBooleanMap(references.tests),
    versions: normalizeBooleanMap(references.versions),
    results: normalizeBooleanMap(references.results),
    assignments: normalizeBooleanMap(references.assignments),
    sessions: normalizeBooleanMap(references.sessions),
  };
};

const normalizeArray = <T>(
  value: unknown,
  normalize: (entry: Record<string, unknown>) => T | null,
): readonly T[] => {
  const rawEntries = Array.isArray(value)
    ? value
    : isRecord(value)
      ? Object.values(value)
      : [];
  return rawEntries
    .filter(isRecord)
    .map(normalize)
    .filter((entry): entry is T => entry !== null);
};

const normalizeStringArray = (value: unknown): readonly string[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const entries = value.filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()));
  return entries.length ? entries : undefined;
};

const normalizeNumberArray = (value: unknown): readonly number[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const entries = value.filter((entry): entry is number => Number.isSafeInteger(entry));
  return entries.length ? entries : undefined;
};

const normalizeRetainedVersions = (value: unknown): readonly ListeningDeliveryRetainedVersion[] =>
  normalizeArray(value, (entry) => {
    const versionId = typeof entry.versionId === 'string' ? entry.versionId : '';
    const ownerId = typeof entry.ownerId === 'string' ? entry.ownerId : '';
    if (!versionId || !ownerId) return null;
    return {
      versionId,
      ownerId,
      immutable: entry.immutable === true,
      active: entry.active === true,
    };
  });

const normalizeRetainedResults = (value: unknown): readonly ListeningDeliveryRetainedResult[] =>
  normalizeArray(value, (entry) => {
    const resultId = typeof entry.resultId === 'string' ? entry.resultId : '';
    const versionId = typeof entry.versionId === 'string' ? entry.versionId : '';
    const viewers = Array.isArray(entry.viewerUserIds)
      ? entry.viewerUserIds.filter((viewer): viewer is string => typeof viewer === 'string')
      : [];
    if (!resultId || !versionId) return null;
    return {
      resultId,
      versionId,
      active: entry.active === true,
      viewerUserIds: viewers,
    };
  });

const normalizeRetainedSoloAccess = (value: unknown): readonly ListeningDeliveryRetainedSoloAccess[] =>
  normalizeArray(value, (entry) => {
    const testId = typeof entry.testId === 'string' ? entry.testId : '';
    const versionId = typeof entry.versionId === 'string' ? entry.versionId : '';
    const studentUserIds = normalizeStringArray(entry.studentUserIds) ?? [];
    if (!testId || !versionId || studentUserIds.length === 0) return null;
    return {
      testId,
      versionId,
      active: entry.active === true,
      studentUserIds,
      modes: normalizeStringArray(entry.modes) as ListeningDeliveryRetainedSoloAccess['modes'],
      courseIds: normalizeStringArray(entry.courseIds),
      moduleIds: normalizeStringArray(entry.moduleIds),
      homeworkIds: normalizeStringArray(entry.homeworkIds),
      submissionIds: normalizeStringArray(entry.submissionIds),
    };
  });

const normalizeRetainedLiveSessions = (value: unknown): readonly ListeningDeliveryRetainedLiveSession[] =>
  normalizeArray(value, (entry) => {
    const sessionCode = typeof entry.sessionCode === 'string' ? entry.sessionCode : '';
    const testId = typeof entry.testId === 'string' ? entry.testId : '';
    const versionId = typeof entry.versionId === 'string' ? entry.versionId : '';
    const studentUserIds = normalizeStringArray(entry.studentUserIds) ?? [];
    if (!sessionCode || !testId || !versionId || studentUserIds.length === 0) return null;
    return {
      sessionCode,
      testId,
      versionId,
      active: entry.active === true,
      studentUserIds,
      classIds: normalizeStringArray(entry.classIds),
      sectionNumbers: normalizeNumberArray(entry.sectionNumbers),
    };
  });

const normalizeAssetGraph = (
  requestedAssetId: string,
  record: Record<string, unknown>,
): ListeningDeliveryAssetGraph | null => {
  if (record.storageProvider === 'b2') return null;
  const assetId = typeof record.assetId === 'string' ? record.assetId : requestedAssetId;
  const ownerId = typeof record.ownerId === 'string' ? record.ownerId : '';
  const state = typeof record.state === 'string' ? record.state : '';
  const durableKey = typeof record.durableKey === 'string'
    ? record.durableKey
    : typeof record.tempKey === 'string'
      ? record.tempKey
      : '';
  const contentType = typeof record.contentType === 'string' ? record.contentType : '';
  const sizeBytes = typeof record.sizeBytes === 'number' ? record.sizeBytes : Number(record.sizeBytes);
  if (!ownerId || !state || !durableKey || !contentType || !Number.isSafeInteger(sizeBytes)) {
    return null;
  }

  return {
    assetId,
    canonicalAssetId: typeof record.canonicalAssetId === 'string'
      ? record.canonicalAssetId
      : assetId,
    ownerId,
    state: state as ListeningDeliveryAssetGraph['state'],
    durableKey,
    contentType,
    sizeBytes,
    references: normalizeReferences(record.references),
    retainedVersions: normalizeRetainedVersions(record.retainedVersions),
    retainedResults: normalizeRetainedResults(record.retainedResults),
    retainedSoloAccess: normalizeRetainedSoloAccess(record.retainedSoloAccess),
    retainedLiveSessions: normalizeRetainedLiveSessions(record.retainedLiveSessions),
  };
};

const bodyLength = async (value: unknown): Promise<number> => {
  if (typeof value === 'string') return value.length;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (value instanceof Uint8Array) return value.byteLength;
  if (isRecord(value) && typeof value.arrayBuffer === 'function') {
    return (await (value.arrayBuffer as () => Promise<ArrayBuffer>)()).byteLength;
  }
  if (isRecord(value) && value.body) {
    return (await new Response(value.body as BodyInit).arrayBuffer()).byteLength;
  }
  return 0;
};

const probeR2Range = async (
  env: WorkerEnv,
  input: ListeningDeliveryRangeProbeRequest,
): Promise<ListeningDeliveryRangeProbeResult> => {
  const bucket = env.R2_BUCKET;
  if (!bucket?.get) {
    throw new ListeningDeliveryWorkerError('delivery_range_probe_unavailable', 500);
  }
  const object = await bucket.get(input.durableKey, {
    range: { offset: 0, length: 1 },
  });
  if (!isRecord(object)) {
    return {
      requestRange: input.rangeHeader,
      status: 404,
      headers: {},
      bodyLengthBytes: 0,
    };
  }
  const size = typeof object.size === 'number'
    ? object.size
    : Number(object.size);
  const length = await bodyLength(object);
  return {
    requestRange: input.rangeHeader,
    status: 206,
    headers: {
      'accept-ranges': 'bytes',
      'content-length': length,
      'content-range': `bytes 0-${Math.max(0, length - 1)}/${size}`,
    },
    bodyLengthBytes: length,
  };
};

export const readListeningDatabaseValue = async (
  env: WorkerEnv,
  path: string,
  query?: FirebaseRtdbQuery,
): Promise<unknown> => {
  if (typeof env.readDatabaseValue === 'function') {
    return query ? env.readDatabaseValue(path, query) : env.readDatabaseValue(path);
  }
  if (typeof env.FIREBASE_DATABASE_EMULATOR_URL === 'string') {
    const emulatorUrl = new URL(env.FIREBASE_DATABASE_EMULATOR_URL);
    if (
      emulatorUrl.protocol !== 'http:'
      || (emulatorUrl.hostname !== 'localhost' && emulatorUrl.hostname !== '127.0.0.1')
    ) {
      throw new ListeningDeliveryWorkerError('delivery_emulator_url_invalid', 500);
    }
    const url = new URL(`${emulatorUrl.toString().replace(/\/$/, '')}/${path}.json`);
    for (const [field, value] of Object.entries(query ?? {})) url.searchParams.set(field, JSON.stringify(value));
    const response = await fetch(url);
    if (!response.ok) {
      throw new ListeningDeliveryWorkerError('delivery_emulator_read_failed', 500);
    }
    return response.json();
  }
  return new FirebaseRtdbRestClient({
    env,
    fetchImpl: globalThis.fetch.bind(globalThis),
  }).readValue(path, query);
};
const readWorkerDatabaseValue = readListeningDatabaseValue;

const readNestedString = (
  record: Record<string, unknown>,
  field: string,
): string | undefined => {
  const value = record[field];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

export const readListeningAuthoritativeVersionId = (test: Record<string, unknown>): string | undefined => {
  const authoringVersioning = isRecord(test.authoringVersioning)
    ? test.authoringVersioning
    : undefined;
  return (
    (authoringVersioning ? readNestedString(authoringVersioning, 'versionId') : undefined)
    ?? readNestedString(test, 'versionId')
    ?? readNestedString(test, 'latestPublishedVersionId')
    ?? readNestedString(test, 'publishedVersionId')
  );
};

const findAuthoritativeAudioSection = (
  test: Record<string, unknown>,
  sectionNumber: number,
): Record<string, unknown> | undefined => {
  const sections = Array.isArray(test.audioSections)
    ? test.audioSections
    : isRecord(test.audioSections)
      ? Object.values(test.audioSections)
      : [];
  return sections
    .filter(isRecord)
    .find((section) => Number(section.number) === sectionNumber);
};

const readSessionTeacherUserIds = (sessionValue: Record<string, unknown>): readonly string[] => (
  [
    readNestedString(sessionValue, 'createdByUserId'),
    readNestedString(sessionValue, 'createdBy'),
    readNestedString(sessionValue, 'teacherId'),
  ].filter((value, index, values): value is string =>
    typeof value === 'string' && values.indexOf(value) === index)
);

const resolveCurrentLiveAuthorization = async (
  env: WorkerEnv,
  scope: ListeningDeliveryLiveScope,
  callerUserId: string,
  assetId: string,
): Promise<{
  readonly scope: ListeningDeliveryLiveScope;
  readonly retainedSession: ListeningDeliveryRetainedLiveSession;
}> => {
  const sessionValue = await readWorkerDatabaseValue(
    env,
    `game_sessions/${scope.sessionCode}`,
  );
  if (!isRecord(sessionValue) || sessionValue.status !== 'in-progress') {
    throw new ListeningDeliveryWorkerError('delivery_live_session_inactive', 403);
  }
  if (readNestedString(sessionValue, 'testId') !== scope.testId) {
    throw new ListeningDeliveryWorkerError('delivery_live_scope_mismatch', 403);
  }

  const players = isRecord(sessionValue.players) ? sessionValue.players : {};
  const students = isRecord(sessionValue.students) ? sessionValue.students : {};
  const bannedPlayers = isRecord(sessionValue.bannedPlayers) ? sessionValue.bannedPlayers : {};
  const teacherUserIds = readSessionTeacherUserIds(sessionValue);
  const callerIsTeacher = teacherUserIds.includes(callerUserId);
  const callerIsPlayer = (
    Object.prototype.hasOwnProperty.call(players, callerUserId)
    || Object.prototype.hasOwnProperty.call(students, callerUserId)
  );
  if (
    (!callerIsTeacher && !callerIsPlayer)
    || Object.prototype.hasOwnProperty.call(bannedPlayers, callerUserId)
  ) {
    throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
  }

  const pin = isRecord(sessionValue.listeningTestPin) ? sessionValue.listeningTestPin : null;
  const published = pin ? await readWorkerDatabaseValue(env, `listening_authoring/versions/${scope.versionId}`) : null;
  const testValue = pin && isRecord(published) && published.testId === scope.testId && published.versionId === scope.versionId
    && isRecord(published.document) ? { ...published.document, versionId: published.versionId }
    : pin ? null : await readWorkerDatabaseValue(env, `tests/${scope.testId}`);
  if (
    !isRecord(testValue)
    || (pin && (pin.testId !== scope.testId || pin.versionId !== scope.versionId))
    || readListeningAuthoritativeVersionId(testValue) !== scope.versionId
    || scope.sectionNumber === undefined
  ) {
    throw new ListeningDeliveryWorkerError('delivery_live_scope_mismatch', 403);
  }
  const section = findAuthoritativeAudioSection(testValue, scope.sectionNumber);
  if (!section || readNestedString(section, 'assetId') !== assetId) {
    throw new ListeningDeliveryWorkerError('delivery_live_asset_mismatch', 403);
  }

  const classId = readNestedString(sessionValue, 'classId');
  const authoritativeScope: ListeningDeliveryLiveScope = {
    sessionCode: scope.sessionCode,
    testId: scope.testId,
    versionId: scope.versionId,
    studentId: callerUserId,
    classId,
    sectionNumber: scope.sectionNumber,
  };
  return {
    scope: authoritativeScope,
    retainedSession: {
      sessionCode: scope.sessionCode,
      testId: scope.testId,
      versionId: scope.versionId,
      active: true,
      studentUserIds: [callerUserId],
      classIds: classId ? [classId] : undefined,
      sectionNumbers: [scope.sectionNumber],
    },
  };
};

export const readListeningHomeworkDocument = async (
  env: WorkerEnv,
  path: string,
  authorization: string | null,
): Promise<unknown> => {
  if (env.readListeningHomeworkDocument) return env.readListeningHomeworkDocument(path);
  if (!authorization || typeof env.FIREBASE_PROJECT_ID !== 'string') {
    throw new ListeningDeliveryWorkerError('delivery_homework_reader_unavailable', 500);
  }
  const emulator = env.FIREBASE_PROJECT_ID === 'demo-luyentap-local' &&
    /^http:\/\/localhost:[1-9][0-9]{1,4}$/u.test(env.FIRESTORE_EMULATOR_URL ?? '');
  const origin = emulator ? env.FIRESTORE_EMULATOR_URL : 'https://firestore.googleapis.com';
  const response = await fetch(
    `${origin}/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents/${path}`,
    { headers: { Authorization: authorization }, redirect: 'manual' },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new ListeningDeliveryWorkerError('delivery_homework_read_failed', 403);
  const document = await response.json() as { fields?: Record<string, unknown> };
  const decode = (value: unknown): unknown => {
    if (!isRecord(value)) return undefined;
    if ('stringValue' in value) return value.stringValue;
    if ('booleanValue' in value) return value.booleanValue;
    if ('integerValue' in value) return Number(value.integerValue);
    if ('doubleValue' in value) return Number(value.doubleValue);
    if (isRecord(value.mapValue)) return decodeFields(value.mapValue.fields);
    if (isRecord(value.arrayValue)) {
      return Array.isArray(value.arrayValue.values) ? value.arrayValue.values.map(decode) : [];
    }
    return null;
  };
  const decodeFields = (fields: unknown): Record<string, unknown> => isRecord(fields)
    ? Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decode(value)]))
    : {};
  return decodeFields(document.fields);
};
const readHomeworkDocument = readListeningHomeworkDocument;

const assertHomeworkId = (id: string | undefined): string => {
  if (!id || id.length > 256 || /[.#$\[\]\/\u0000-\u001f\u007f]/.test(id)) {
    throw new ListeningDeliveryWorkerError('delivery_homework_scope_invalid', 403);
  }
  return id;
};

export const authorizeListeningHomework = async (input: {
  env: WorkerEnv;
  scope: ListeningDeliverySoloScope;
  authorization: string | null;
  now: number;
  graph?: ListeningDeliveryAssetGraph;
  existingResultId?: string;
  existingSubmittedAt?: number;
  startingSubmission?: Record<string, unknown>;
}): Promise<{ homework: Record<string, unknown>; submission: Record<string, unknown>; grant: Record<string, unknown> }> => {
  const { env, scope, authorization, now, graph } = input;
  const homeworkId = assertHomeworkId(scope.homeworkId);
  const submissionId = assertHomeworkId(scope.submissionId);
  const [rawGrant, homework, submission] = await Promise.all([
    readWorkerDatabaseValue(env, `homework_test_access/${scope.testId}/${scope.studentId}/${homeworkId}`),
    readHomeworkDocument(env, `homework_assignments/${homeworkId}`, authorization),
    input.startingSubmission ?? readHomeworkDocument(env, `homework_submissions/${submissionId}`, authorization),
  ]);
  const content = isRecord(homework) && isRecord(homework.contentRef) ? homework.contentRef : {};
  const isListeningV2 = content.source === 'listening-v2';
  const contentVersion = typeof content.version === 'string' ? content.version : undefined;
  const versionedGrants = isRecord(rawGrant) && isRecord(rawGrant.versions) ? rawGrant.versions : undefined;
  const grant = (contentVersion && versionedGrants && isRecord(versionedGrants[contentVersion]))
    ? versionedGrants[contentVersion]
    : (isRecord(rawGrant) && rawGrant.versionId === content.version ? rawGrant : undefined);
  const grantAssetIds = isRecord(grant) ? grant.assetIds : undefined;
  const assetIds = Array.isArray(grantAssetIds) ? grantAssetIds : undefined;
  // RTDB omits empty lists. A V2 attempt with direct audio has no asset graph.
  const allowsEmptyAssetGrant = isListeningV2 && !graph && grantAssetIds === undefined;
  const attemptVersion = isRecord(submission) ? submission.listeningVersionId ?? content.version : content.version;
  const scheduling = isRecord(homework) && isRecord(homework.scheduling) ? homework.scheduling : {};
  const config = isRecord(homework) && isRecord(homework.config) ? homework.config : {};
  const overrides = isRecord(homework) && isRecord(homework.studentOverrides) ? homework.studentOverrides : {};
  const studentOverride = overrides[scope.studentId];
  const override = isRecord(studentOverride) ? studentOverride : {};
  const dueDate = Number(override.dueDate ?? scheduling.dueDate);
  const acceptedRetry = isRecord(submission) && input.existingResultId
    && submission.resultId === input.existingResultId && ['submitted', 'graded'].includes(String(submission.status));
  const submittedOnTime = input.existingResultId && Number.isSafeInteger(input.existingSubmittedAt)
    && Number(input.existingSubmittedAt) <= dueDate;
  if (!isRecord(grant) || grant.contentKind !== 'ielts_listening'
    || grant.versionId !== content.version || (!assetIds && !allowsEmptyAssetGrant)
    || (graph && !(isRecord(submission) && submission.listeningVersionId)
      && (!assetIds?.includes(graph.assetId) || graph.references.assignments?.[homeworkId] !== true))
    || !isRecord(homework) || homework.id !== homeworkId || homework.createdBy !== grant.teacherId
    || homework.materialId !== scope.testId || homework.materialType !== 'test' || homework.materialSkill !== 'listening'
    || !Number.isSafeInteger(grant.createdAt) || homework.createdAt !== grant.createdAt
    || content.contentKind !== 'ielts_listening' || content.contentId !== scope.testId || attemptVersion !== scope.versionId
    || homework.archived !== false || !['active', 'past_due', 'scheduled'].includes(String(homework.status))
    || !Number.isFinite(Number(scheduling.availableFrom)) || now < Number(scheduling.availableFrom)
    || !Number.isFinite(dueDate) || (!acceptedRetry && !submittedOnTime && now > dueDate && config.lateSubmissionAllowed !== true)
    || override.exempted === true || scope.courseId || scope.moduleId
    || !isRecord(submission) || submission.id !== submissionId || submission.studentId !== scope.studentId
    || submission.homeworkId !== homeworkId || submission.teacherId !== grant.teacherId
    || (isListeningV2 && submission.listeningVersionId !== scope.versionId)
    || (submission.status !== 'in_progress' && !acceptedRetry)) {
    throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
  }
  const target = isRecord(homework.target) ? homework.target : {};
  let member = target.type === 'students' && Array.isArray(target.studentIds) && target.studentIds.includes(scope.studentId);
  if (target.type === 'class') {
    const classId = assertHomeworkId(typeof target.classId === 'string' ? target.classId : undefined);
    const classroom = await readWorkerDatabaseValue(env, `classes/${classId}`);
    const students = isRecord(classroom) && classroom.status !== 'deleted' && isRecord(classroom.students)
      ? classroom.students
      : {};
    member = Object.entries(students).some(([id, student]) => (id === scope.studentId
      || (isRecord(student) && student.uid === scope.studentId))
      && (!isRecord(student) || student.status === undefined || student.status === 'active'));
  } else if (target.type === 'group') {
    const groupId = assertHomeworkId(typeof target.groupId === 'string' ? target.groupId : undefined);
    const group = await readHomeworkDocument(env, `student_groups/${groupId}`, authorization).catch(() => null);
    const groupRecord = isRecord(group) ? group : null;
    const groupStudents = groupRecord && Array.isArray(groupRecord.studentIds)
      ? groupRecord.studentIds
      : groupRecord && isRecord(groupRecord.students)
        ? Object.keys(groupRecord.students)
        : [];
    const ownerMatches = Boolean(groupRecord) && (groupRecord!.teacherId === undefined || groupRecord!.teacherId === homework.createdBy);
    member = ownerMatches && groupStudents.includes(scope.studentId);
  }
  if (!member) throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
  return { homework, submission, grant };
};

const enrichSoloGraph = async (
  env: WorkerEnv,
  graph: ListeningDeliveryAssetGraph,
  scope: ListeningDeliverySoloScope,
  authorization: string | null,
  now: number,
): Promise<ListeningDeliveryAssetGraph> => {
  const version = await readWorkerDatabaseValue(env, `listening_authoring/versions/${scope.versionId}`);
  if (!isRecord(version)) {
    if (scope.mode === 'homework' || graph.references.tests?.[scope.testId] !== true) {
      throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
    }
    return graph;
  }
  const document = isRecord(version.document) ? version.document : {};
  const archive = isRecord(version.archive) ? version.archive : {};
  const assets = isRecord(version.assetIds) ? version.assetIds : {};
  const sections = Array.isArray(document.audioSections) ? document.audioSections : [];
  if (
    version.recordType !== 'published-version'
    || version.versionId !== scope.versionId
    || version.testId !== scope.testId
    || version.ownerId !== graph.ownerId
    || assets[graph.assetId] !== true
    || !sections.some((section) => isRecord(section) && section.assetId === graph.assetId)
    || graph.references.versions?.[scope.versionId] !== true
    || (archive.state !== 'active' && archive.state !== 'archived')
  ) throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);

  let access: ListeningDeliveryRetainedSoloAccess;
  if (scope.mode === 'self_study') {
    if (document.isPublic !== true || archive.state !== 'active'
      || scope.courseId || scope.moduleId || scope.homeworkId || scope.submissionId) {
      throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
    }
    access = { testId: scope.testId, versionId: scope.versionId, active: true,
      studentUserIds: [scope.studentId], modes: ['self_study'] };
  } else if (scope.mode === 'homework') {
    const homeworkId = assertHomeworkId(scope.homeworkId);
    const submissionId = assertHomeworkId(scope.submissionId);
    await authorizeListeningHomework({ env, scope, authorization, now, graph });
    graph = { ...graph, references: { ...graph.references, assignments: { ...graph.references.assignments, [homeworkId]: true } } };
    access = { testId: scope.testId, versionId: scope.versionId, active: true,
      studentUserIds: [scope.studentId], modes: ['homework'], homeworkIds: [homeworkId], submissionIds: [submissionId] };
  } else if (scope.mode === 'course_material') {
    const courseAccess = await readListeningCourseAccess((path, query) => readWorkerDatabaseValue(env, path, query),
      scope, scope.studentId, graph.ownerId, now);
    if (!courseAccess || archive.state !== 'active') throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
    // The text version is retained; enrollment and placement remain current authorization.
    access = { testId: scope.testId, versionId: scope.versionId, active: true,
      studentUserIds: [scope.studentId], modes: ['course_material' as const], courseIds: [scope.courseId!], moduleIds: [scope.moduleId!] };
  } else {
    return graph;
  }
  return { ...graph, retainedVersions: [{ versionId: scope.versionId, ownerId: graph.ownerId,
    immutable: true, active: archive.state === 'active' }], retainedSoloAccess: [access] };
};

export async function readAuthorizedAssessmentResult(env: WorkerEnv, resultId: string, authorization: string | null) {
  let result: unknown;
  if (env.readListeningResultDocument) result = await env.readListeningResultDocument(resultId, authorization);
  else {
    if (!authorization?.startsWith('Bearer ')) throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
    const base = new URL(env.FIREBASE_DB_URL || `https://${env.FIREBASE_PROJECT_ID}-default-rtdb.firebaseio.com`);
    const url = new URL(`${base.pathname.replace(/\/$/u, '')}/test_results/${resultId}.json`, base);
    if (base.searchParams.has('ns')) url.searchParams.set('ns', base.searchParams.get('ns')!);
    else if (env.FIREBASE_PROJECT_ID === 'demo-luyentap-local' && base.origin === env.FIREBASE_DATABASE_EMULATOR_URL) {
      url.searchParams.set('ns', env.FIREBASE_PROJECT_ID);
    }
    // Firebase rules, including current teacher ownership, decide who can review the canonical result.
    url.searchParams.set('auth', authorization.slice(7));
    const response = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!response.ok) throw new ListeningDeliveryWorkerError('delivery_not_authorized', response.status === 401 || response.status === 403 ? 403 : 503);
    result = await response.json();
  }
  if (!isRecord(result) || result.resultId !== resultId) throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
  return result;
}

async function authorizeListeningResult(env: WorkerEnv, scope: { resultId: string; versionId: string }, assetId: string, uid: string, authorization: string | null) {
  const result = await readAuthorizedAssessmentResult(env, scope.resultId, authorization);
  if (
    (result.materialVersionId ?? (isRecord(result.listeningResultReviewAudio) ? result.listeningResultReviewAudio.versionId : null)) !== scope.versionId
    || String(result.testSkill).toLowerCase() !== 'listening') throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
  const version = await readWorkerDatabaseValue(env, `listening_authoring/versions/${scope.versionId}`);
  if (!isRecord(version) || version.versionId !== scope.versionId || version.testId !== result.testId
    || !isRecord(version.assetIds) || version.assetIds[assetId] !== true || !isRecord(version.document)
    || !Array.isArray(version.document.audioSections) || !version.document.audioSections.some(section =>
      isRecord(section) && (section.assetId === assetId || (isRecord(section.externalAudio) && section.externalAudio.assetId === assetId)))) {
    throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
  }
  return { version, result, resultId: scope.resultId, uid };
}

const createDeliveryDependencies = (
  env: WorkerEnv,
  requestUrl?: string,
  liveAuthorization?: ListeningDeliveryRetainedLiveSession,
  soloScope?: ListeningDeliverySoloScope,
  authorization: string | null = null,
  now = Date.now(),
  resultAuthorization?: Awaited<ReturnType<typeof authorizeListeningResult>>,
): ListeningAssetDeliveryDependencies => {
  let originalRecord: unknown;
  return {
  async resolvePhysicalAsset(graph) {
    const resolved = await resolveListeningAudioReplacement(path => readWorkerDatabaseValue(env, path), graph.assetId, originalRecord);
    if (!resolved?.audioReplaced) return graph;
    const metadata = await env.R2_BUCKET?.head?.(resolved.physical.durableKey);
    if (readObjectSize(metadata) !== resolved.physical.sizeBytes) {
      throw new ListeningDeliveryWorkerError('delivery_replacement_object_invalid', 409);
    }
    return { ...graph, durableKey: resolved.physical.durableKey, contentType: resolved.physical.contentType,
      sizeBytes: resolved.physical.sizeBytes, audioReplaced: true, audioReplacedAt: resolved.audioReplacedAt };
  },
  referenceGraph: {
    async resolveCanonicalAssetGraph(assetId) {
      const record = typeof env.resolveListeningDeliveryAssetGraph === 'function'
        ? await env.resolveListeningDeliveryAssetGraph(assetId)
        : await readWorkerDatabaseValue(env, `media_assets/${assetId}`);
      if (!isRecord(record)) return null;
      originalRecord = record;
      let graph = normalizeAssetGraph(assetId, record);
      if (graph && resultAuthorization) {
        const { version, resultId, uid } = resultAuthorization;
        if (version.ownerId !== graph.ownerId || graph.references.versions?.[String(version.versionId)] !== true) throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
        graph = { ...graph, references: { ...graph.references, results: { ...graph.references.results, [resultId]: true } },
          retainedVersions: [{ versionId: String(version.versionId), ownerId: graph.ownerId, immutable: true, active: true }],
          retainedResults: [{ resultId, versionId: String(version.versionId), active: true, viewerUserIds: [uid] }] };
      }
      if (graph && soloScope) graph = await enrichSoloGraph(env, graph, soloScope, authorization, now);
      return graph && liveAuthorization
        ? { ...graph, retainedLiveSessions: [liveAuthorization] }
        : graph;
    },
  },
  signer: {
    async createAuthorizedUrl(input) {
      if (typeof env.createListeningAuthorizedUrl === 'function') {
        return env.createListeningAuthorizedUrl(input);
      }
      if (!requestUrl) {
        throw new ListeningDeliveryWorkerError('delivery_request_origin_unavailable', 500);
      }
      const tokenId = createOpaqueId();
      const token = await createDeliveryContentToken(env, {
        version: DELIVERY_TOKEN_VERSION,
        tokenId,
        assetId: input.assetId,
        durableKey: input.durableKey,
        contentType: input.contentType,
        expiresAt: input.expiresAt,
      });
      const url = new URL(DELIVERY_CONTENT_PATH, requestUrl);
      url.search = '';
      url.searchParams.set('token', token);
      return {
        url: url.toString(),
        tokenId,
      };
    },
  },
  rangeProbe: {
    async probe(input) {
      if (typeof env.probeListeningDeliveryRange === 'function') {
        return env.probeListeningDeliveryRange(input);
      }
      return probeR2Range(env, input);
    },
  },
};
};

const assertSignedPreviousDelivery = async (
  env: WorkerEnv,
  requestUrl: string | undefined,
  input: RefreshListeningAssetDeliveryUrlInput,
): Promise<void> => {
  if (!requestUrl) {
    throw new ListeningDeliveryWorkerError('delivery_request_origin_unavailable', 500);
  }
  let previousUrl: URL;
  let currentUrl: URL;
  try {
    previousUrl = new URL(input.previous.url);
    currentUrl = new URL(requestUrl);
  } catch {
    throw new ListeningDeliveryWorkerError('previous_delivery_invalid', 400);
  }
  const token = previousUrl.searchParams.get('token');
  if (
    previousUrl.origin !== currentUrl.origin
    || previousUrl.pathname !== DELIVERY_CONTENT_PATH
    || !token
    || [...previousUrl.searchParams.keys()].some((key) => key !== 'token')
  ) {
    throw new ListeningDeliveryWorkerError('previous_delivery_invalid', 400);
  }

  const signed = await readDeliveryContentToken(env, token, input.now);
  const expectedIssuedAt = signed.expiresAt - DELIVERY_TTL_MS;
  const expectedRefreshAfter = signed.expiresAt - DELIVERY_REFRESH_THRESHOLD_MS;
  if (
    signed.assetId !== input.previous.assetId
    || signed.tokenId !== input.previous.tokenId
    || signed.expiresAt !== input.previous.expiresAt
    || input.previous.issuedAt !== expectedIssuedAt
    || input.previous.refreshAfter !== expectedRefreshAfter
    || input.previous.ttlMs !== DELIVERY_TTL_MS
  ) {
    throw new ListeningDeliveryWorkerError('previous_delivery_invalid', 400);
  }
};

const createWorkerBoundIssuer = (
  env: WorkerEnv,
  requestUrl?: string,
  authorization: string | null = null,
): ListeningDeliveryWorkerIssuer => ({
  async issue(input) {
    const resultAuthorization = input.resultScope ? await authorizeListeningResult(env, input.resultScope, input.assetId, input.context.callerUserId, authorization) : undefined;
    const liveAuthorization = input.liveScope
      ? await resolveCurrentLiveAuthorization(
          env,
          input.liveScope,
          input.context.callerUserId,
          input.assetId,
        )
      : undefined;
    const authorizedInput = liveAuthorization
      ? { ...input, liveScope: liveAuthorization.scope }
      : input;
    const delivery = await issueListeningAssetDeliveryUrl(
      authorizedInput,
      createDeliveryDependencies(env, requestUrl, liveAuthorization?.retainedSession, input.soloScope, authorization, input.now, resultAuthorization),
    );
    const version = input.resultScope ? await readWorkerDatabaseValue(env, `listening_authoring/versions/${input.resultScope.versionId}`) : null;
    return { ...delivery, ...(isRecord(version) ? await readListeningAudioReplacementWarning(path => readWorkerDatabaseValue(env, path), version) : {}) };
  },
  async refresh(input) {
    await assertSignedPreviousDelivery(env, requestUrl, input);
    const resultAuthorization = input.resultScope ? await authorizeListeningResult(env, input.resultScope, input.previous.assetId, input.context.callerUserId, authorization) : undefined;
    const liveAuthorization = input.liveScope
      ? await resolveCurrentLiveAuthorization(
          env,
          input.liveScope,
          input.context.callerUserId,
          input.previous.assetId,
        )
      : undefined;
    const authorizedInput = liveAuthorization
      ? { ...input, liveScope: liveAuthorization.scope }
      : input;
    const delivery = await refreshListeningAssetDeliveryUrl(
      authorizedInput,
      createDeliveryDependencies(env, requestUrl, liveAuthorization?.retainedSession, input.soloScope, authorization, input.now, resultAuthorization),
    );
    const version = input.resultScope ? await readWorkerDatabaseValue(env, `listening_authoring/versions/${input.resultScope.versionId}`) : null;
    return { ...delivery, ...(isRecord(version) ? await readListeningAudioReplacementWarning(path => readWorkerDatabaseValue(env, path), version) : {}) };
  },
});

const readPreviousDelivery = (body: Record<string, unknown>): ListeningDeliveryIssuedUrl | undefined => {
  if (!isRecord(body.previous)) return undefined;
  const previous = body.previous;
  const range = isRecord(previous.range) ? previous.range : {};
  if (range.acceptRanges !== 'bytes') {
    throw new ListeningDeliveryWorkerError('previous_delivery_invalid', 400);
  }
  const delivery: Partial<ListeningDeliveryIssuedUrl> = {
    assetId: typeof previous.assetId === 'string' ? previous.assetId : undefined,
    url: typeof previous.url === 'string' ? previous.url : undefined,
    tokenId: typeof previous.tokenId === 'string' ? previous.tokenId : undefined,
    issuedAt: Number(previous.issuedAt),
    expiresAt: Number(previous.expiresAt),
    refreshAfter: Number(previous.refreshAfter),
    ttlMs: Number(previous.ttlMs) as ListeningDeliveryIssuedUrl['ttlMs'],
    deliveryReady: previous.deliveryReady === true ? true : undefined,
    range: {
      requestRange: typeof range.requestRange === 'string' ? range.requestRange : '',
      status: Number(range.status) as 206,
      acceptRanges: 'bytes',
      contentLength: Number(range.contentLength),
      contentRange: typeof range.contentRange === 'string' ? range.contentRange : '',
    },
  };

  if (
    !delivery.assetId
    || !delivery.url
    || !delivery.tokenId
    || !Number.isSafeInteger(delivery.issuedAt)
    || !Number.isSafeInteger(delivery.expiresAt)
    || !Number.isSafeInteger(delivery.refreshAfter)
    || !Number.isSafeInteger(delivery.ttlMs)
    || delivery.deliveryReady !== true
    || !delivery.range?.requestRange
    || delivery.range.status !== 206
    || !Number.isSafeInteger(delivery.range.contentLength)
    || !delivery.range.contentRange
  ) {
    throw new ListeningDeliveryWorkerError('previous_delivery_invalid', 400);
  }

  return delivery as ListeningDeliveryIssuedUrl;
};

const issueOrRefresh = async (
  issuer: ListeningDeliveryWorkerIssuer,
  input: IssueListeningAssetDeliveryUrlInput,
  body: Record<string, unknown>,
): Promise<ListeningDeliveryIssuedUrl | ListeningDeliveryRefreshedUrl> => {
  const previous = readPreviousDelivery(body);
  if (!previous) {
    return issuer.issue(input);
  }
  if (!issuer.refresh) {
    throw new ListeningDeliveryWorkerError('delivery_refresh_unavailable', 500);
  }
  if (previous.assetId !== input.assetId) {
    throw new ListeningDeliveryWorkerError('previous_delivery_asset_mismatch', 400);
  }
  return issuer.refresh({
    previous,
    context: input.context,
    now: input.now,
    resultScope: input.resultScope,
    soloScope: input.soloScope,
    liveScope: input.liveScope,
  });
};

const withDeliveryErrors = async <T>(
  action: () => Promise<T>,
) => {
  try {
    return {
      body: await action(),
    };
  } catch (error) {
    const safeError = asError(error);
    if (safeError.statusCode >= 500) {
      console.error(JSON.stringify({
        message: 'Listening delivery request failed',
        code: safeError.code,
        ...(safeError.code === 'delivery_unexpected_error'
          ? {
              diagnosticCode: diagnosticCodeForUnexpectedError(error),
              diagnosticMessage: diagnosticMessageForUnexpectedError(error),
            }
          : {}),
      },
      ));
    }
    return {
      body: { code: safeError.code },
      init: { status: safeError.statusCode },
    };
  }
};

const statusForDeliveryCode = (code: string): number => {
  if (code === 'asset_not_found') return 404;
  if (
    code === 'delivery_not_authorized'
    || code === 'asset_id_not_canonical'
    || code === 'asset_not_committed'
    || code === 'asset_not_deliverable'
  ) {
    return 403;
  }
  if (code.startsWith('range_')) return 502;
  return 400;
};

const asError = (error: unknown): ListeningDeliveryWorkerError => {
  if (error instanceof ListeningDeliveryWorkerError) return error;
  if (error instanceof ListeningAudioReplacementError) return new ListeningDeliveryWorkerError(error.message, 403);
  if (error instanceof ListeningAssetDeliveryError) {
    return new ListeningDeliveryWorkerError(
      error.code,
      statusForDeliveryCode(error.code),
    );
  }
  return new ListeningDeliveryWorkerError('delivery_unexpected_error', 500);
};

const diagnosticCodeForUnexpectedError = (error: unknown): string => {
  if (error instanceof TypeError) return 'type_error';
  if (!(error instanceof Error)) return 'non_error_throw';
  const message = error.message;
  if (message.startsWith('firebase_rtdb_get_failed:')) return 'firebase_rtdb_get_failed';
  if (message.startsWith('firebase_rtdb_put_failed:')) return 'firebase_rtdb_put_failed';
  if (message.startsWith('google_oauth_failed:')) return 'google_oauth_failed';
  if (message === 'invalid_google_sa_key') return 'invalid_google_sa_key';
  if (message === 'missing_google_sa_key') return 'missing_google_sa_key';
  if (message === 'missing_firebase_db_url') return 'missing_firebase_db_url';
  if (message.startsWith('missing_firebase_etag:')) return 'missing_firebase_etag';
  return error.name || 'unknown_error';
};

const diagnosticMessageForUnexpectedError = (error: unknown): string | undefined => {
  if (!(error instanceof Error) || !error.message) return undefined;
  return error.message
    .replace(/[A-Za-z0-9_-]{80,}/g, '[redacted]')
    .slice(0, 240);
};

interface DeliveryByteRange {
  readonly offset: number;
  readonly length: number;
  readonly start: number;
  readonly end: number;
}

const readObjectSize = (value: unknown): number => {
  if (!isRecord(value)) return 0;
  const size = typeof value.size === 'number' ? value.size : Number(value.size);
  return Number.isSafeInteger(size) && size > 0 ? size : 0;
};

const parseDeliveryRange = (
  rangeHeader: string | null,
  size: number,
): DeliveryByteRange | null => {
  if (!rangeHeader) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match || (!match[1] && !match[2])) {
    throw new ListeningDeliveryWorkerError('delivery_range_invalid', 416);
  }

  let start: number;
  let end: number;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      throw new ListeningDeliveryWorkerError('delivery_range_invalid', 416);
    }
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }

  if (
    !Number.isSafeInteger(start)
    || !Number.isSafeInteger(end)
    || start < 0
    || start >= size
    || end < start
  ) {
    throw new ListeningDeliveryWorkerError('delivery_range_invalid', 416);
  }
  end = Math.min(end, size - 1);
  return {
    offset: start,
    length: end - start + 1,
    start,
    end,
  };
};

const objectBody = (value: unknown): BodyInit | null => {
  if (!isRecord(value) || value.body === undefined || value.body === null) return null;
  return value.body as BodyInit;
};

const createDeliveryContentResponse = async (input: {
  request: Request;
  env: WorkerEnv;
  now: number;
}): Promise<Response> => {
  const token = new URL(input.request.url).searchParams.get('token');
  if (!token) {
    throw new ListeningDeliveryWorkerError('delivery_token_required', 403);
  }
  let payload = await readDeliveryContentToken(input.env, token, input.now);
  const resolved = await resolveListeningAudioReplacement(path => readWorkerDatabaseValue(input.env, path), payload.assetId);
  if (resolved?.audioReplaced) {
    payload = { ...payload, durableKey: resolved.physical.durableKey, contentType: resolved.physical.contentType };
  }
  const bucket = input.env.R2_BUCKET;
  if (!bucket?.head || !bucket.get) {
    throw new ListeningDeliveryWorkerError('delivery_bucket_unavailable', 500);
  }

  const metadata = await bucket.head(payload.durableKey);
  const size = readObjectSize(metadata);
  if (resolved?.audioReplaced && size !== resolved.physical.sizeBytes) {
    throw new ListeningDeliveryWorkerError('delivery_replacement_object_invalid', 409);
  }
  if (size <= 0) {
    throw new ListeningDeliveryWorkerError('delivery_object_not_found', 404);
  }

  let range: DeliveryByteRange | null;
  try {
    range = parseDeliveryRange(input.request.headers.get('Range'), size);
  } catch (error) {
    const safeError = asError(error);
    return new Response(JSON.stringify({ code: safeError.code }), {
      status: safeError.statusCode,
      headers: {
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes */${size}`,
        'Content-Type': 'application/json',
      },
    });
  }

  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Content-Type': payload.contentType,
    'X-Content-Type-Options': 'nosniff',
  });
  if (isRecord(metadata)) {
    const etag = typeof metadata.httpEtag === 'string'
      ? metadata.httpEtag
      : typeof metadata.etag === 'string'
        ? metadata.etag
        : undefined;
    if (etag) headers.set('ETag', etag);
  }

  if (input.request.method === 'HEAD') {
    headers.set('Content-Length', String(size));
    return new Response(null, { status: 200, headers });
  }

  const object = await bucket.get(
    payload.durableKey,
    range ? { range: { offset: range.offset, length: range.length } } : undefined,
  );
  const body = objectBody(object);
  if (!body) {
    throw new ListeningDeliveryWorkerError('delivery_object_not_found', 404);
  }

  if (range) {
    headers.set('Content-Length', String(range.length));
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
    return new Response(body, { status: 206, headers });
  }

  headers.set('Content-Length', String(size));
  return new Response(body, { status: 200, headers });
};

const withDeliveryContentErrors = async (
  action: () => Promise<Response>,
): Promise<Response> => {
  try {
    return await action();
  } catch (error) {
    const safeError = asError(error);
    if (safeError.statusCode >= 500) {
      console.error(JSON.stringify({
        message: 'Listening delivery content request failed',
        code: safeError.code,
        ...(safeError.code === 'delivery_unexpected_error'
          ? {
              diagnosticCode: diagnosticCodeForUnexpectedError(error),
              diagnosticMessage: diagnosticMessageForUnexpectedError(error),
            }
          : {}),
      }));
    }
    return new Response(JSON.stringify({ code: safeError.code }), {
      status: safeError.statusCode,
      headers: {
        'Cache-Control': 'private, no-store',
        'Content-Type': 'application/json',
      },
    });
  }
};

const readAuthorizedHomeworkVersion = async (input: {
  request: Request; env: WorkerEnv; uid: string; now: number;
}): Promise<ListeningPublishedVersionRecord> => {
  const body = await readJsonBody(input.request);
  if (!isRecord(body)) throw new ListeningDeliveryWorkerError('invalid_request', 400);
  assertNoBrowserAuthority(body);
  const scope = {
    testId: requireDatabaseKey(body, 'testId'), versionId: '',
    studentId: input.uid, mode: 'homework' as const,
    homeworkId: requireDatabaseKey(body, 'homeworkId'), submissionId: requireDatabaseKey(body, 'submissionId'),
  };
  const submission = await readHomeworkDocument(input.env, `homework_submissions/${scope.submissionId}`, input.request.headers.get('Authorization'));
  const homework = isRecord(submission) && typeof submission.listeningVersionId === 'string' ? null
    : await readHomeworkDocument(input.env, `homework_assignments/${scope.homeworkId}`, input.request.headers.get('Authorization'));
  scope.versionId = requireDatabaseKey({ versionId: isRecord(submission) && submission.listeningVersionId
    || (isRecord(homework) && isRecord(homework.contentRef) ? homework.contentRef.version : undefined) }, 'versionId');
  const version = await readWorkerDatabaseValue(input.env, `listening_authoring/versions/${scope.versionId}`);
  const document = isRecord(version) && isRecord(version.document) ? version.document : null;
  const sections = document && Array.isArray(document.audioSections) ? document.audioSections.filter(isRecord) : [];
  const externalSection = sections.find((section) => isRecord(section.externalAudio));
  if (externalSection && isRecord(externalSection.externalAudio) && isRecord(version)) {
    const assetId = requireDatabaseKey(externalSection.externalAudio, 'assetId');
    const graph = await readWorkerDatabaseValue(input.env, `media_assets/${assetId}`);
    await authorizeExternalAudio(input, scope, assetId, graph, version);
    return version as unknown as ListeningPublishedVersionRecord;
  }
  const section = sections[0];
  const assetId = isRecord(section) && typeof section.assetId === 'string' ? section.assetId : '';
  const record = assetId ? await readWorkerDatabaseValue(input.env, `media_assets/${assetId}`) : null;
  const graph = isRecord(record) ? normalizeAssetGraph(assetId, record) : null;
  if (!document || document.skill !== 'Listening' || !graph || graph.state !== 'committed'
    || graph.canonicalAssetId !== assetId) throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
  await enrichSoloGraph(input.env, graph, scope, input.request.headers.get('Authorization'), input.now);
  return version as unknown as ListeningPublishedVersionRecord;
};

type ExternalDeliveryInput = { request: Request; env: WorkerEnv; uid: string; now: number; clock?: () => number };

function externalListeningMembership(testId: string, versionId: string, assetId: string, graph: unknown, version: unknown) {
  if (!DRAFT_AUDIO_ASSET_ID.test(assetId) || !isRecord(graph) || graph.storageProvider !== 'b2' ||
    graph.assetId !== assetId || graph.canonicalAssetId !== assetId || graph.state !== 'committed' ||
    !isRecord(version) || !isRecord(version.document) || version.document.skill !== 'Listening' ||
    version.document.type !== 'IELTS' || typeof version.document.isPublic !== 'boolean' ||
    version.recordType !== 'published-version' || version.testId !== testId || version.versionId !== versionId ||
    version.ownerId !== graph.ownerId || version.sourceDraftId !== graph.sourceDraftId ||
    !isRecord(version.assetIds) || version.assetIds[assetId] !== true ||
    !isRecord(version.archive) || !['active', 'archived'].includes(String(version.archive.state)) ||
    !Array.isArray(version.document.audioSections) || !version.document.audioSections.some((section) =>
      isRecord(section) && section.number === graph.sectionNumber && isRecord(section.externalAudio) &&
      section.externalAudio.scope === 'section' && section.externalAudio.assetId === assetId)) {
    throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
  }
  const refs = normalizeReferences(graph.references);
  if (refs.tests?.[testId] !== true || refs.versions?.[versionId] !== true) {
    throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
  }
  return { graph, refs, isPublic: version.document.isPublic, state: version.archive.state };
}

async function authorizeExternalAudio(
  input: ExternalDeliveryInput, scope: ListeningDeliverySoloScope, assetId: string, rawGraph: unknown, version: unknown,
) {
  const deny = (): never => { throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403); };
  const { graph, refs, isPublic, state } = externalListeningMembership(scope.testId, scope.versionId, assetId, rawGraph, version);
  if (scope.mode === 'course_material') {
    if (!externalAudioDraftsEnabled(input.env, input.request) || scope.homeworkId || scope.submissionId || state !== 'active') deny();
    const [courseAccess, profile] = await Promise.all([
      readListeningCourseAccess((path, query) => readWorkerDatabaseValue(input.env, path, query),
        scope, input.uid, String(graph.ownerId), input.now),
      readWorkerDatabaseValue(input.env, `users/${input.uid}`),
    ]);
    if (!courseAccess) return deny();
    if (!isRecord(profile) || profile.role !== 'student' || profile.disabled === true || profile.forceReauth === true ||
      ['blocked', 'disabled', 'inactive', 'suspended'].includes(String(profile.status)) ||
      courseAccess.current.isPublished !== true || courseAccess.current.state !== 'active' ||
      (courseAccess.course.ownerId !== graph.ownerId && (courseAccess.current.isPublic !== true || !isPublic))) deny();
    if (scope.courseAttempt) {
      if (!await verifyListeningCourseAttempt(input.env, scope, scope.courseAttempt.operationId, input.now, scope.courseAttempt.handle)) deny();
    } else if (readListeningAuthoritativeVersionId(courseAccess.current) !== scope.versionId) deny();
    return graph;
  }
  if (!(isPublic ? externalAudioPublicListeningEnabled(input.env, input.request)
    : scope.mode === 'homework' && externalAudioPrivateHomeworkEnabled(input.env, input.request))) deny();

  const [profile, runtime] = await Promise.all([
    readWorkerDatabaseValue(input.env, `users/${input.uid}`),
    readWorkerDatabaseValue(input.env, `tests/${scope.testId}`),
  ]);
  if (!isRecord(profile) || profile.disabled === true || profile.forceReauth === true
    || ['blocked', 'disabled', 'inactive', 'suspended'].includes(String(profile.status))
    || !isRecord(runtime) || runtime.ownerId !== graph.ownerId) {
    throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
  }
  if (isPublic && (runtime.isPublic !== true || runtime.isPublished !== true || runtime.state !== 'active')) deny();
  if (scope.mode === 'self_study') {
    if (!['student', 'teacher', 'super_admin'].includes(String(profile.role)) ||
      state !== 'active' || readListeningAuthoritativeVersionId(runtime) !== scope.versionId ||
      scope.courseId || scope.moduleId || scope.homeworkId || scope.submissionId) deny();
    return graph;
  }

  const { homework, grant } = await authorizeListeningHomework({
    env: input.env, scope, authorization: input.request.headers.get('Authorization'), now: input.now,
  });
  if (profile.role !== 'student' || (!isPublic && grant.teacherId !== graph.ownerId)
    || homework.privateListeningPlayback !== true
    || grant.versionId !== scope.versionId || !Array.isArray(grant.assetIds) ||
    !grant.assetIds.includes(assetId) || refs.assignments?.[scope.homeworkId!] !== true) deny();
  return graph;
}

type ExternalRefreshScope = readonly (string | undefined)[];

function externalRefreshScope(scope: ListeningDeliverySoloScope, assetId: string): ExternalRefreshScope {
  return [
    'listening-external-audio', scope.mode,
    scope.studentId, scope.testId, scope.versionId,
    scope.homeworkId, scope.submissionId, scope.courseId, scope.moduleId, assetId,
    scope.courseAttempt?.operationId,
  ];
}

export async function verifyExternalPlaybackRefresh(
  env: WorkerEnv, scope: ExternalRefreshScope, now: number, handle: unknown,
) {
  const match = typeof handle === 'string' && /^(\d{13})\.([A-Za-z0-9_-]{43})$/u.exec(handle);
  return Boolean(match && Number(match[1]) > now && await crypto.subtle.verify(
    'HMAC', await importDeliveryHmacKey(env, ['verify']), base64UrlToBytes(match[2]),
    textEncoder.encode(JSON.stringify([...scope, Number(match[1])])),
  ));
}

export const ASSESSMENT_ATTEMPT_TTL_MS = 4 * 60 * 60 * 1000;

export async function createExternalPlaybackRefresh(env: WorkerEnv, scope: ExternalRefreshScope, now: number, ttlMs = DELIVERY_TTL_MS) {
  const validUntil = now + ttlMs;
  const signature = await crypto.subtle.sign('HMAC', await importDeliveryHmacKey(env, ['sign']),
    textEncoder.encode(JSON.stringify([...scope, validUntil])));
  return `${validUntil}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

function listeningCourseAttemptScope(scope: Pick<ListeningDeliverySoloScope, 'studentId' | 'testId' | 'versionId' | 'courseId' | 'moduleId'>,
  operationId: string) {
  return ['listening-course-attempt', scope.studentId, scope.testId, scope.versionId, scope.courseId, scope.moduleId, operationId];
}

export function verifyListeningCourseAttempt(env: WorkerEnv, scope: Parameters<typeof listeningCourseAttemptScope>[0],
  operationId: string, now: number, handle: unknown) {
  return verifyExternalPlaybackRefresh(env, listeningCourseAttemptScope(scope, operationId), now, handle);
}

async function issueExternalAudio(
  input: ExternalDeliveryInput,
  assetId: string,
  body: Record<string, unknown>,
  allowedFields: readonly string[],
  refreshScope: ExternalRefreshScope,
  authorize: (now: number) => Promise<Record<string, unknown>>,
): Promise<ListeningDeliveryIssuedUrl> {
  if (Object.keys(body).some((key) => !allowedFields.includes(key))) {
    throw new ListeningDeliveryWorkerError('invalid_request', 400);
  }
  if (body.refreshHandle !== undefined && !await verifyExternalPlaybackRefresh(input.env, refreshScope, input.now, body.refreshHandle)) {
    throw new ListeningDeliveryWorkerError('previous_delivery_invalid', 403);
  }
  const graph = await authorize(input.now);
  let delivery: { url: string; expiresAt: number };
  let ttlSeconds: number;
  try {
    const store = createAudioCredentialStore(input.env);
    const asset = await readDraftAudioAsset(store, String(graph.ownerId), {
      testType: 'ielts-listening', draftId: String(graph.sourceDraftId), sectionId: String(graph.sectionNumber),
    }, assetId);
    if (graph.sizeBytes !== asset.sizeBytes || graph.contentType !== asset.contentType) throw new Error('asset_metadata_mismatch');
    const qaTtl = Number(input.env.EXTERNAL_AUDIO_PLAYBACK_QA_TTL_SECONDS);
    ttlSeconds = Number.isSafeInteger(qaTtl) && qaTtl >= 5 && qaTtl <= 120 ? qaTtl : 120;
    const service = createExternalAudioConnections({
      store, source: new BackblazeAudioSource(), now: input.clock ?? (() => input.now),
      proxy: resolveExternalAudioProxyConfig(input.env),
    });
    delivery = await service.signPlayback(asset, ttlSeconds);
  } catch {
    throw new ListeningDeliveryWorkerError('external_audio_unavailable', 422);
  }
  // A grant lost while Backblaze is being checked must not release a playback URL.
  const currentTime = input.clock?.() ?? input.now;
  await authorize(currentTime);
  if (delivery.expiresAt <= (input.clock?.() ?? currentTime)) {
    throw new ListeningDeliveryWorkerError('external_audio_unavailable', 422);
  }
  return {
    url: delivery.url, assetId, tokenId: createOpaqueId(), deliveryReady: true,
    refreshHandle: await createExternalPlaybackRefresh(input.env, refreshScope, currentTime),
    issuedAt: delivery.expiresAt - ttlSeconds * 1000, expiresAt: delivery.expiresAt,
    refreshAfter: delivery.expiresAt - Math.min(30_000, ttlSeconds * 250),
    ttlMs: ttlSeconds * 1000,
    range: { requestRange: 'bytes=0-0', status: 206, acceptRanges: 'bytes', contentLength: 1,
      contentRange: `bytes 0-0/${graph.sizeBytes}` },
  };
}

export const createListeningDeliveryWorkerHandlers = (options: {
  deliveryIssuer?: ListeningDeliveryWorkerIssuer;
  now?: () => number;
} = {}) => ({
  async courseOpen(input: { request: Request; env: WorkerEnv; uid: string; now: () => number }) {
    const result = await withDeliveryErrors(async () => {
      if (!externalAudioDraftsEnabled(input.env, input.request)) throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
      const body = await readJsonBody(input.request);
      if (!isRecord(body) || Object.keys(body).some(key => !['testId', 'versionId', 'courseId', 'moduleId', 'operationId'].includes(key))) {
        throw new ListeningDeliveryWorkerError('invalid_request', 400);
      }
      const testId = requireDatabaseKey(body, 'testId');
      const versionId = requireDatabaseKey(body, 'versionId');
      const courseId = requireDatabaseKey(body, 'courseId');
      const moduleId = requireDatabaseKey(body, 'moduleId');
      const operationId = requireDatabaseKey(body, 'operationId');
      const scope: ListeningDeliverySoloScope = { testId, versionId, courseId, moduleId, studentId: input.uid, mode: 'course_material' };
      const version = await readWorkerDatabaseValue(input.env, `listening_authoring/versions/${versionId}`);
      const sections = isRecord(version) && isRecord(version.document) && Array.isArray(version.document.audioSections)
        ? version.document.audioSections.filter(isRecord) : [];
      const attachment = sections.find(section => isRecord(section.externalAudio))?.externalAudio;
      if (!isRecord(attachment)) throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
      const assetId = requireDatabaseKey(attachment, 'assetId');
      const graph = await readWorkerDatabaseValue(input.env, `media_assets/${assetId}`);
      const now = (options.now ?? input.now)();
      await authorizeExternalAudio({ ...input, now }, scope, assetId, graph, version);
      return { attemptHandle: await createExternalPlaybackRefresh(input.env, listeningCourseAttemptScope(scope, operationId), now, ASSESSMENT_ATTEMPT_TTL_MS) };
    });
    return { ...result, init: { ...result.init, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } } };
  },
  async homeworkDocument(input: {
    request: Request;
    env: WorkerEnv;
    uid: string;
    now: () => number;
  }) {
    const result = await withDeliveryErrors(async () => {
      const published = await readAuthorizedHomeworkVersion({ ...input, now: (options.now ?? input.now)() });
      return {
        ...buildListeningStudentSafeDocument(published.document), id: published.testId,
        ...await readListeningAudioReplacementWarning(path => readWorkerDatabaseValue(input.env, path), published),
        ownerId: published.ownerId, createdBy: published.publishedBy,
        createdAt: published.publishedAt, updatedAt: published.publishedAt, isPublished: true,
        versionId: published.versionId, publishedSnapshotVersionId: published.versionId,
      };
    });
    return { ...result, init: { ...result.init, headers: { 'Cache-Control': 'private, no-store' } } };
  },

  async content(input: {
    request: Request;
    env: WorkerEnv;
    now: () => number;
  }) {
    return withDeliveryContentErrors(() => createDeliveryContentResponse({
      request: input.request,
      env: input.env,
      now: (options.now ?? input.now)(),
    }));
  },

  async resultReview(input: {
    request: Request;
    env: WorkerEnv;
    uid: string;
    now: () => number;
  }) {
    const result = await withDeliveryErrors(async () => {
      const rawBody = await readJsonBody(input.request);
      if (!isRecord(rawBody)) {
        throw new ListeningDeliveryWorkerError('invalid_request', 400);
      }
      assertNoBrowserAuthority(rawBody);
      const assetId = requireDatabaseKey(rawBody, 'assetId');
      const resultId = requireDatabaseKey(rawBody, 'resultId');
      const versionId = requireDatabaseKey(rawBody, 'versionId');
      const clock = options.now ?? input.now;
      if (!options.deliveryIssuer && (externalAudioDraftsEnabled(input.env, input.request)
        || externalAudioPrivateHomeworkEnabled(input.env, input.request)
        || externalAudioPublicListeningEnabled(input.env, input.request))) {
        const initialGraph = await readWorkerDatabaseValue(input.env, `media_assets/${assetId}`);
        if (isRecord(initialGraph) && initialGraph.storageProvider === 'b2') {
          const authorize = async () => {
            const [{ version, result }, graph, profile] = await Promise.all([
              authorizeListeningResult(input.env, { resultId, versionId }, assetId, input.uid, input.request.headers.get('Authorization')),
              readWorkerDatabaseValue(input.env, `media_assets/${assetId}`),
              readWorkerDatabaseValue(input.env, `users/${input.uid}`),
            ]);
            if (!isRecord(profile) || !['student', 'teacher', 'super_admin'].includes(String(profile.role)) ||
              profile.disabled === true || profile.forceReauth === true ||
              ['blocked', 'disabled', 'inactive', 'suspended'].includes(String(profile.status)) ||
              result.deliveryEngine !== 'listening' || result.materialVersionId !== versionId || result.sourceMaterialRemoved === true) {
              throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403);
            }
            return externalListeningMembership(String(result.testId), versionId, assetId, graph, version).graph;
          };
          return await issueExternalAudio({ ...input, now: clock(), clock }, assetId, rawBody,
            ['assetId', 'resultId', 'versionId', 'refreshHandle'],
            ['listening-result-external-audio', input.uid, resultId, versionId, assetId], authorize);
        }
      }
      const issuer = options.deliveryIssuer ?? createWorkerBoundIssuer(input.env, input.request.url, input.request.headers.get('Authorization'));

      return issueOrRefresh(issuer, {
        assetId,
        context: {
          runtime: 'trusted-server',
          callerUserId: input.uid,
        },
        now: (options.now ?? input.now)(),
        resultScope: {
          resultId,
          versionId,
        },
      }, rawBody);
    });
    return { ...result, init: { ...result.init, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } } };
  },

  async solo(input: {
    request: Request;
    env: WorkerEnv;
    uid: string;
    now: () => number;
  }) {
    const result = await withDeliveryErrors(async () => {
      const rawBody = await readJsonBody(input.request);
      if (!isRecord(rawBody)) {
        throw new ListeningDeliveryWorkerError('invalid_request', 400);
      }
      assertNoBrowserAuthority(rawBody);
      const assetId = requireDatabaseKey(rawBody, 'assetId');
      const testId = requireDatabaseKey(rawBody, 'testId');
      const versionId = requireDatabaseKey(rawBody, 'versionId');
      const mode = requireSoloMode(rawBody);
      const now = (options.now ?? input.now)();
      const courseAttempt = rawBody.courseAttemptHandle === undefined && rawBody.operationId === undefined ? undefined : {
        operationId: requireDatabaseKey(rawBody, 'operationId'),
        handle: requireString(rawBody, 'courseAttemptHandle'),
      };
      if (courseAttempt && mode !== 'course_material') throw new ListeningDeliveryWorkerError('invalid_request', 400);
      const soloScope: ListeningDeliverySoloScope = {
        testId, versionId, studentId: input.uid, mode,
        courseId: optionalString(rawBody, 'courseId'),
        moduleId: optionalString(rawBody, 'moduleId'),
        homeworkId: optionalString(rawBody, 'homeworkId'),
        submissionId: optionalString(rawBody, 'submissionId'),
        ...(courseAttempt ? { courseAttempt } : {}),
      };
      if (!options.deliveryIssuer && ((mode === 'course_material' && externalAudioDraftsEnabled(input.env, input.request))
        || externalAudioPrivateHomeworkEnabled(input.env, input.request)
        || externalAudioPublicListeningEnabled(input.env, input.request))) {
        const graph = await readWorkerDatabaseValue(input.env, `media_assets/${assetId}`);
        if (isRecord(graph) && graph.storageProvider === 'b2') {
          const authorize = async (currentTime: number) => {
            const [currentGraph, version] = await Promise.all([
              readWorkerDatabaseValue(input.env, `media_assets/${assetId}`),
              readWorkerDatabaseValue(input.env, `listening_authoring/versions/${versionId}`),
            ]);
            return await authorizeExternalAudio({ ...input, now: currentTime }, soloScope, assetId, currentGraph, version);
          };
          return await issueExternalAudio({ ...input, now, clock: options.now ?? input.now }, assetId, rawBody,
            ['assetId', 'testId', 'versionId', 'mode', 'homeworkId', 'submissionId', 'courseId', 'moduleId', 'refreshHandle', 'operationId', 'courseAttemptHandle'],
            externalRefreshScope(soloScope, assetId), authorize);
        }
      }
      if (rawBody.refreshHandle !== undefined) throw new ListeningDeliveryWorkerError('previous_delivery_invalid', 403);
      const issuer = options.deliveryIssuer ?? createWorkerBoundIssuer(input.env, input.request.url, input.request.headers.get('Authorization'));

      return issueOrRefresh(issuer, {
        assetId,
        context: {
          runtime: 'trusted-server',
          callerUserId: input.uid,
        },
        now,
        soloScope,
      }, rawBody);
    });
    return { ...result, init: { ...result.init, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } } };
  },

  async live(input: {
    request: Request;
    env: WorkerEnv;
    uid: string;
    now: () => number;
  }) {
    return withDeliveryErrors(async () => {
      const rawBody = await readJsonBody(input.request);
      if (!isRecord(rawBody)) {
        throw new ListeningDeliveryWorkerError('invalid_request', 400);
      }
      assertNoBrowserAuthority(rawBody);
      const assetId = requireDatabaseKey(rawBody, 'assetId');
      const sessionCode = requireDatabaseKey(rawBody, 'sessionCode');
      const testId = requireDatabaseKey(rawBody, 'testId');
      const versionId = requireDatabaseKey(rawBody, 'versionId');
      const sectionNumber = requirePositiveNumber(rawBody, 'sectionNumber');
      const issuer = options.deliveryIssuer ?? createWorkerBoundIssuer(input.env, input.request.url, input.request.headers.get('Authorization'));

      return issueOrRefresh(issuer, {
        assetId,
        context: {
          runtime: 'trusted-server',
          callerUserId: input.uid,
        },
        now: (options.now ?? input.now)(),
        liveScope: {
          sessionCode,
          testId,
          versionId,
          studentId: input.uid,
          classId: optionalString(rawBody, 'classId'),
          sectionNumber,
        },
      }, rawBody);
    });
  },
});
