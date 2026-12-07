import { LISTENING_AUTHORING_PATHS } from '../../../../functions/src/listening-authoring/constants.ts';
import { supportsTestAudio, type AudioTestType } from '../../../../src/config/testTypeCapabilities.ts';
import { DRAFT_AUDIO_ASSET_ID, type AudioAssetRecord } from '../../../../src/types/assessmentAudio.types.ts';
// @ts-ignore JavaScript module has no declaration file.
import { isApprovedLocalAppOrigin, isApprovedOrigin } from '../cors-policy.js';
import type { createAudioCredentialStore, CredentialStoreEnv } from './credential-store.ts';
import { ExternalAudioError, fail, mapWithConcurrency, readJson, record } from './protocol.ts';

type Store = ReturnType<typeof createAudioCredentialStore>;
type Asset = Extract<AudioAssetRecord, { storageProvider: 'b2' }>;

const PRODUCTION_APP_ORIGINS = new Set(['https://kahut1.web.app', 'https://hocthem.net', 'https://www.hocthem.net']);

export interface DraftAudioEnv extends CredentialStoreEnv {
  readonly EXTERNAL_AUDIO_DRAFTS_ENABLED?: string;
  readonly EXTERNAL_AUDIO_PRIVATE_HOMEWORK_ENABLED?: string;
  readonly EXTERNAL_AUDIO_PUBLIC_LISTENING_ENABLED?: string;
  readonly EXTERNAL_AUDIO_THCS_ENABLED?: string;
  readonly EXTERNAL_AUDIO_UPLOAD_ROLLOUT?: string;
  readonly EXTERNAL_AUDIO_UPLOAD_ROLLBACK?: string;
  readonly EXTERNAL_AUDIO_PLAYBACK_QA_TTL_SECONDS?: string;
  readonly FIRESTORE_EMULATOR_URL?: string;
  readonly FIREBASE_DB_URL?: string;
}

export interface DraftAudioTarget {
  readonly testType: AudioTestType;
  readonly draftId: string;
  readonly sectionId: string;
}

const targetId = /^[A-Za-z0-9_-]{1,128}$/u;
const listeningTargetId = /^(?:[A-Za-z0-9_-]|%[0-9A-F]{2})+$/u;
const localEndpoint = /^http:\/\/localhost:[1-9][0-9]{1,4}$/u;

function isValidTargetId(testType: AudioTestType, value: string): boolean {
  return testType === 'ielts-listening'
    ? value.length >= 1 && value.length <= 200 && listeningTargetId.test(value)
    : targetId.test(value);
}

export function externalAudioDraftsEnabled(env: DraftAudioEnv, request: Request) {
  if (env.EXTERNAL_AUDIO_ROUTES_ENABLED !== 'enabled' || env.EXTERNAL_AUDIO_DRAFTS_ENABLED !== 'enabled') return false;
  const origin = request.headers.get('Origin');
  if (env.EXTERNAL_AUDIO_ENVIRONMENT === 'local') {
    return env.FIREBASE_PROJECT_ID === 'demo-luyentap-local'
      && localEndpoint.test(env.FIREBASE_DATABASE_EMULATOR_URL ?? '')
      && isApprovedLocalAppOrigin(origin, env);
  }
  if (env.EXTERNAL_AUDIO_ENVIRONMENT === 'production') {
    return env.FIREBASE_PROJECT_ID === 'temp-a1437'
      && !env.FIREBASE_DATABASE_EMULATOR_URL
      && typeof origin === 'string' && PRODUCTION_APP_ORIGINS.has(origin);
  }
  if (env.EXTERNAL_AUDIO_ENVIRONMENT === 'qualification') {
    return env.FIREBASE_PROJECT_ID === 'luyentap-pdf-qa-20261021'
      && !env.FIREBASE_DATABASE_EMULATOR_URL
      && isApprovedOrigin(origin, env);
  }
  return false;
}

/** Adoption is independently reversible while existing playback remains available. */
export function externalAudioAdoptionEnabled(env: DraftAudioEnv) {
  return env.EXTERNAL_AUDIO_UPLOAD_ROLLOUT !== 'disabled' && env.EXTERNAL_AUDIO_UPLOAD_ROLLBACK !== 'enabled';
}

const isQualificationSurfaceDefault = (env: DraftAudioEnv, value: string | undefined) =>
  env.EXTERNAL_AUDIO_ENVIRONMENT === 'qualification'
  && env.FIREBASE_PROJECT_ID === 'luyentap-pdf-qa-20261021'
  && value === undefined;

export function externalAudioPrivateHomeworkEnabled(env: DraftAudioEnv, request: Request) {
  return (env.EXTERNAL_AUDIO_PRIVATE_HOMEWORK_ENABLED === 'enabled'
    || isQualificationSurfaceDefault(env, env.EXTERNAL_AUDIO_PRIVATE_HOMEWORK_ENABLED))
    && externalAudioDraftsEnabled(env, request);
}

export function externalAudioPublicListeningEnabled(env: DraftAudioEnv, request: Request) {
  return (env.EXTERNAL_AUDIO_PUBLIC_LISTENING_ENABLED === 'enabled'
    || isQualificationSurfaceDefault(env, env.EXTERNAL_AUDIO_PUBLIC_LISTENING_ENABLED))
    && externalAudioDraftsEnabled(env, request);
}

export function externalAudioThcsEnabled(env: DraftAudioEnv, request: Request) {
  if (env.EXTERNAL_AUDIO_THCS_ENABLED !== 'enabled' || !externalAudioDraftsEnabled(env, request)) return false;
  if (env.EXTERNAL_AUDIO_ENVIRONMENT === 'local') {
    return env.FIREBASE_DB_URL === env.FIREBASE_DATABASE_EMULATOR_URL
      && localEndpoint.test(env.FIRESTORE_EMULATOR_URL ?? '');
  }
  return !env.FIRESTORE_EMULATOR_URL && !env.FIREBASE_DATABASE_EMULATOR_URL;
}

function resolveFirestoreTarget(env: DraftAudioEnv): { origin: string; projectId: string } {
  if (env.EXTERNAL_AUDIO_ENVIRONMENT === 'local') {
    const origin = env.FIRESTORE_EMULATOR_URL;
    if (env.FIREBASE_PROJECT_ID !== 'demo-luyentap-local' || !origin || !localEndpoint.test(origin)) {
      fail('store_unavailable');
    }
    return { origin, projectId: 'demo-luyentap-local' };
  }
  if (env.EXTERNAL_AUDIO_ENVIRONMENT === 'production' && env.FIREBASE_PROJECT_ID === 'temp-a1437' && !env.FIRESTORE_EMULATOR_URL) {
    return { origin: 'https://firestore.googleapis.com', projectId: 'temp-a1437' };
  }
  if (env.EXTERNAL_AUDIO_ENVIRONMENT === 'qualification' && env.FIREBASE_PROJECT_ID === 'luyentap-pdf-qa-20261021' && !env.FIRESTORE_EMULATOR_URL) {
    return { origin: 'https://firestore.googleapis.com', projectId: 'luyentap-pdf-qa-20261021' };
  }
  return fail('store_unavailable');
}

export function parseDraftAudioTarget(body: Record<string, unknown>): DraftAudioTarget {
  const { testType, draftId, sectionId } = body;
  if (!supportsTestAudio(testType, 'section') || typeof draftId !== 'string' || !isValidTargetId(testType as AudioTestType, draftId)
    || typeof sectionId !== 'string' || !isValidTargetId(testType as AudioTestType, sectionId)) fail('invalid_request');
  return { testType: testType as AudioTestType, draftId, sectionId };
}

export async function assertDraftAudioTarget(
  target: DraftAudioTarget,
  uid: string,
  env: DraftAudioEnv,
  request: Request,
  readAppValue: (path: string) => Promise<unknown>,
  fetchImpl: typeof fetch,
) {
  if (target.testType === 'ielts-listening') {
    const draft = record(await readAppValue(`${LISTENING_AUTHORING_PATHS.drafts}/${target.draftId}`)
      ?? await readAppValue(`${LISTENING_AUTHORING_PATHS.revisionDrafts}/${target.draftId}`));
    const sections = record(draft.document).audioSections;
    if (draft.ownerId === uid && draft.state === 'active' && Array.isArray(sections)
      && sections.filter((section) => String(record(section).number) === target.sectionId).length === 1) return;
    const v2 = record(await readAppValue(`listening_v2/drafts/${target.draftId}`));
    const document = record(v2.document);
    const parts = document.parts;
    if (v2.ownerId === uid && v2.testId === target.draftId && document.engine === 'listening-v2' &&
      Array.isArray(parts) && parts.filter((part) => record(part).partId === target.sectionId).length === 1) return;
    fail('draft_audio_not_found');
  }
  if (target.testType !== 'thcs-thpt') fail('invalid_request');

  const { draft } = await readThcsAudioDraft(target.draftId, uid, env, request, fetchImpl);
  if (!Array.isArray(draft.sections) || draft.sections.filter((section) => record(section).id === target.sectionId).length !== 1) {
    fail('draft_audio_not_found');
  }
}

function decode(value: unknown): unknown {
  const field = record(value);
  if ('stringValue' in field) return field.stringValue;
  if ('booleanValue' in field) return field.booleanValue;
  if ('integerValue' in field) return Number(field.integerValue);
  if ('doubleValue' in field) return field.doubleValue;
  if ('mapValue' in field) return decodeFields(record(field.mapValue).fields);
  const entries = record(field.arrayValue).values;
  if ('arrayValue' in field) return Array.isArray(entries) ? entries.map(decode) : [];
  return null;
}

function decodeFields(fields: unknown) {
  return Object.fromEntries(Object.entries(record(fields)).map(([key, value]) => [key, decode(value)]));
}

export async function readThcsAudioDraft(
  draftId: string, uid: string, env: DraftAudioEnv, request: Request, fetchImpl: typeof fetch,
) {
  if (!targetId.test(draftId)) fail('invalid_request');
  // Firebase evaluates the signed-in caller's owner-only rules.
  const { origin, projectId } = resolveFirestoreTarget(env);
  const authorization = request.headers.get('Authorization');
  if (!authorization) fail('store_unavailable');
  const response = await fetchImpl.call(globalThis,
    `${origin}/v1/projects/${projectId}/databases/(default)/documents/thcs_drafts/${draftId}`, {
      headers: { Authorization: authorization },
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
  if (!response.ok) {
    await response.body?.cancel();
    fail([401, 403, 404].includes(response.status) ? 'draft_audio_not_found' : 'store_unavailable');
  }
  const result = record(await readJson(response, 2_000_000, 'store_unavailable'));
  const draft = decodeFields(result.fields);
  if (draft.userId !== uid || draft.testType !== 'THCS-THPT' ||
    (!['editing', 'review'].includes(String(draft.status)) &&
      !(draft.status === 'published' && externalAudioThcsEnabled(env, request)))) fail('draft_audio_not_found');
  return { draft, updateTime: result.updateTime };
}

export async function readThcsDraftRecordingReferences(
  ownerId: string, env: DraftAudioEnv, bearer: string, fetchImpl: typeof fetch,
) {
  const { origin, projectId } = resolveFirestoreTarget(env);
  const response = await fetchImpl.call(globalThis,
    `${origin}/v1/projects/${projectId}/databases/(default)/documents:runQuery`, {
      method: 'POST', headers: { Authorization: bearer, 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery: {
        from: [{ collectionId: 'thcs_drafts' }],
        select: { fields: [{ fieldPath: 'status' }, { fieldPath: 'sections' }] },
        where: { fieldFilter: { field: { fieldPath: 'userId' }, op: 'EQUAL', value: { stringValue: ownerId } } },
      } }),
      redirect: 'manual', signal: AbortSignal.timeout(8000),
    });
  if (!response.ok) {
    await response.body?.cancel();
    fail('store_unavailable');
  }
  const rows = await readJson(response, 4_000_000, 'store_unavailable');
  if (!Array.isArray(rows)) fail('store_unavailable');
  return rows.flatMap((row) => {
    const document = record(row).document;
    return document ? [decodeFields(record(document).fields)] : [];
  });
}

export async function readAudioHomeworkVersions(
  ids: readonly string[], env: DraftAudioEnv, bearer: string, fetchImpl: typeof fetch,
) {
  const { origin, projectId } = resolveFirestoreTarget(env);
  const db = `projects/${projectId}/databases/(default)/documents`;
  const versions = new Map<string, string>();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    if (batch.some((id) => !targetId.test(id))) fail('store_unavailable');
    const response = await fetchImpl.call(globalThis, `${origin}/v1/${db}:batchGet`, {
      method: 'POST', headers: { Authorization: bearer, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documents: batch.map((id) => `${db}/homework_assignments/${id}`),
        mask: { fieldPaths: ['contentRef.contentKind', 'contentRef.version'] },
      }),
      redirect: 'manual', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      fail('store_unavailable');
    }
    const rows = await readJson(response, 1_000_000, 'store_unavailable');
    if (!Array.isArray(rows)) fail('store_unavailable');
    for (const row of rows) {
      const found = record(record(row).found);
      const id = typeof found.name === 'string' ? found.name.split('/').at(-1) : undefined;
      const content = record(decodeFields(found.fields).contentRef);
      if (id && batch.includes(id) && content.contentKind === 'thcs_test' && typeof content.version === 'string') {
        versions.set(id, content.version);
      }
    }
  }
  return versions;
}

async function readForeignPublicPartB2Asset(
  store: Store,
  target: DraftAudioTarget,
  assetId: string,
  media: Record<string, unknown>,
  readAppValue: (path: string) => Promise<unknown>,
): Promise<Asset | null> {
  if (typeof media.ownerId !== 'string' || typeof media.sourceDraftId !== 'string' || typeof media.sectionId !== 'string') {
    return null;
  }
  const draft = record(await readAppValue(`listening_v2/drafts/${target.draftId}`));
  const parts = record(draft.document).parts;
  const slotPart = Array.isArray(parts) ? parts.map(record).find((p) => p.partId === target.sectionId) : undefined;
  const pin = record(slotPart?.libraryPin);
  if (typeof pin.partMaterialId !== 'string' || typeof pin.versionId !== 'string') return null;
  const [pinMetaRaw, pinVersionRaw] = await Promise.all([
    readAppValue(`listening_v2/material_metadata/${pin.partMaterialId}`),
    readAppValue(`listening_v2/versions/${pin.versionId}`),
  ]);
  const pinMeta = record(pinMetaRaw);
  const pinVersion = record(pinVersionRaw);
  const refs = record(record(media.references).versions);
  const publicLatestAllowed = pinMeta.materialKind === 'listening-v2-part' && pinMeta.visibility === 'public' &&
    pinMeta.state === 'published' && pinMeta.latestVersionId === pin.versionId &&
    pinVersion.materialKind === 'listening-v2-part' && pinVersion.testId === pin.partMaterialId &&
    pinVersion.ownerId === media.ownerId && refs[pin.versionId] === true;
  let carriedForwardAllowed = false;
  if (!publicLatestAllowed && typeof draft.publishedVersionId === 'string' && draft.publishedVersionId) {
    const publishedVersion = record(await readAppValue(`listening_v2/versions/${draft.publishedVersionId}`));
    carriedForwardAllowed = publishedVersion.testId === target.draftId &&
      record(publishedVersion.assetIds)[assetId] === true &&
      refs[draft.publishedVersionId] === true;
  }
  if (!publicLatestAllowed && !carriedForwardAllowed) {
    return null;
  }
  const foreignStored = record(await store.readDraftAsset(media.ownerId, assetId));
  const foreignAsset = record(foreignStored.asset);
  if (foreignStored.testType !== 'ielts-listening' || foreignStored.draftId !== media.sourceDraftId ||
      foreignStored.sectionId !== media.sectionId || foreignAsset.ownerId !== media.ownerId ||
      foreignAsset.assetId !== assetId || foreignAsset.storageProvider !== 'b2') {
    return null;
  }
  return foreignAsset as unknown as Asset;
}

function parseStoredDraftAudioAsset(raw: unknown, ownerId: string, target: DraftAudioTarget, assetId: string): Asset {
  if (!DRAFT_AUDIO_ASSET_ID.test(assetId)) fail('invalid_request');
  const stored = record(raw);
  const asset = record(stored.asset);
  if (stored.testType !== target.testType || stored.draftId !== target.draftId || stored.sectionId !== target.sectionId
    || asset.ownerId !== ownerId || asset.assetId !== assetId || asset.storageProvider !== 'b2') {
    fail('draft_audio_not_found');
  }
  return asset as unknown as Asset;
}

export async function readDraftAudioAsset(
  store: Store,
  ownerId: string,
  target: DraftAudioTarget,
  assetId: string,
  readAppValue?: (path: string) => Promise<unknown>,
): Promise<Asset> {
  if (!DRAFT_AUDIO_ASSET_ID.test(assetId)) fail('invalid_request');
  const stored = record(await store.readDraftAsset(ownerId, assetId));
  const asset = record(stored.asset);
  const ownedValid = stored.testType === target.testType && asset.ownerId === ownerId &&
    asset.assetId === assetId && asset.storageProvider === 'b2';
  if (ownedValid && stored.draftId === target.draftId && stored.sectionId === target.sectionId) {
    return asset as unknown as Asset;
  }
  if (target.testType === 'ielts-listening' && readAppValue) {
    const media = record(await readAppValue(`media_assets/${assetId}`));
    if (media.assetId === assetId && media.storageProvider === 'b2' && media.state === 'committed') {
      if (ownedValid && media.ownerId === ownerId && media.sourceDraftId === stored.draftId && media.sectionId === stored.sectionId) {
        return asset as unknown as Asset;
      }
      if (media.ownerId !== ownerId) {
        const foreign = await readForeignPublicPartB2Asset(store, target, assetId, media, readAppValue);
        if (foreign) return foreign;
      }
    }
  }
  fail('draft_audio_not_found');
}

export type DraftAudioAssetReadResult =
  | { readonly ok: true; readonly asset: Asset }
  | { readonly ok: false; readonly error: unknown };

export async function readDraftAudioAssets(
  store: Store,
  ownerId: string,
  items: readonly { readonly target: DraftAudioTarget; readonly assetId: string }[],
  concurrency = 4,
): Promise<readonly DraftAudioAssetReadResult[]> {
  if (items.length === 0) return [];
  if (items.length === 1) {
    const [{ target, assetId }] = items;
    try {
      return [{ ok: true, asset: await readDraftAudioAsset(store, ownerId, target, assetId) }];
    } catch (error) {
      return [{ ok: false, error }];
    }
  }
  try {
    const all = record(await store.readDraftAssets(ownerId));
    return items.map(({ target, assetId }) => {
      try {
        const entry = Object.hasOwn(all, assetId) ? all[assetId] : undefined;
        return { ok: true as const, asset: parseStoredDraftAudioAsset(entry, ownerId, target, assetId) };
      } catch (error) {
        return { ok: false as const, error };
      }
    });
  } catch (error) {
    if (!(error instanceof ExternalAudioError) || error.code !== 'store_unavailable') {
      return items.map(() => ({ ok: false as const, error }));
    }
    return mapWithConcurrency(items, concurrency, async ({ target, assetId }) => {
      try {
        return { ok: true as const, asset: await readDraftAudioAsset(store, ownerId, target, assetId) };
      } catch (itemError) {
        return { ok: false as const, error: itemError };
      }
    });
  }
}
