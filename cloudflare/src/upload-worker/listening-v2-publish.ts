import {
  LISTENING_V2_PATHS,
  ListeningV2PartRevisionConflictError,
  ListeningV2PublishBlockedError,
  ListeningV2RevisionConflictError,
  publishListeningV2FromStore,
  type ListeningV2DraftRecord,
  type ListeningV2PublishedVersionRecord,
} from '../../../src/services/listening-v2/listeningV2Publish.service.ts';
import { publishListeningV2PartFromStore } from '../../../src/services/listening-v2/listeningV2PartLifecycle.service.ts';
import { hydrateListeningV2Document } from '../../../src/services/listening-v2/listeningV2Hydration.ts';
import type { AudioAssetRecord } from '../../../src/types/assessmentAudio.types.ts';
import { BackblazeAudioSource } from './external-audio/b2-source.ts';
import { createExternalAudioConnections } from './external-audio/connections.ts';
import { createAudioCredentialStore } from './external-audio/credential-store.ts';
import { readDraftAudioAsset, type DraftAudioEnv } from './external-audio/draft-assets.ts';
import { ExternalAudioError, readJson, record } from './external-audio/protocol.ts';
import { assertListeningPhysicalAsset } from './listening-authoring/audio-replacement.ts';
import { ListeningAuthoringAssets, type ListeningAssetBucket } from './listening-authoring/assets.ts';
import { FirebaseRtdbRestClient, mintListeningV2PublishToken, type RepositoryEnv } from './listening-authoring/rtdb.ts';

type Data = Record<string, unknown>;
type B2Asset = Extract<AudioAssetRecord, { storageProvider: 'b2' }>;
type Env = DraftAudioEnv & RepositoryEnv & { LISTENING_AUDIO_BUCKET?: ListeningAssetBucket };
type PublishScope = { uid: string; testId: string; expectedRevision: number };
type ResolveB2 = (target: { ownerId: string; draftId: string; sectionId: string; assetId: string }) => Promise<B2Asset>;
const safeKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= 200 &&
  /^(?:[A-Za-z0-9_-]|%[0-9A-F]{2})+$/u.test(value) &&
  !['__proto__', 'constructor', 'prototype'].includes(value);

class PublishError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

async function readPublishDraft(read: FirebaseRtdbRestClient['readValue'], { uid, testId }: PublishScope) {
  const [profile, restore, draftValue, metadataValue, bridgeValue] = await Promise.all([
    read(`users/${uid}`), read('system_flags/restore_in_progress'), read(LISTENING_V2_PATHS.draft(testId)),
    read(LISTENING_V2_PATHS.materialMetadata(testId)),
    read(LISTENING_V2_PATHS.catalogBridge(testId)),
  ]);
  const user = record(profile);
  if (!['teacher', 'super_admin'].includes(String(user.role)) || user.disabled === true ||
      user.forceReauth === true || ['blocked', 'disabled', 'inactive', 'suspended'].includes(String(user.status))) {
    throw new PublishError(403, 'teacher_required', 'An active teacher account is required.');
  }
  if (restore === true || record(restore).active === true || record(restore).inProgress === true) {
    throw new ExternalAudioError('restore_in_progress');
  }
  const draft = draftValue as ListeningV2DraftRecord | null;
  const meta = record(metadataValue);
  const bridge = record(bridgeValue);
  const isPublishedPart = meta.materialKind === 'listening-v2-part';
  if (draft?.ownerId !== uid || draft.testId !== testId || meta.ownerId !== uid ||
      (isPublishedPart && meta.state !== 'published') ||
      (!isPublishedPart && bridgeValue && (bridge.ownerId !== uid || bridge.engine !== 'listening-v2'))) {
    throw new PublishError(403, 'draft_unavailable', 'Listening V2 draft is unavailable.');
  }
  return {
    draft,
    metadataValue,
    bridgeValue,
    isPublishedPart,
    previousMasterVersionId: !isPublishedPart && typeof meta.latestVersionId === 'string' ? meta.latestVersionId : undefined,
  };
}

async function verifyPublicPartPin(
  read: FirebaseRtdbRestClient['readValue'],
  partMaterialId: string,
  pinVersionId: string,
  assetOwnerId: unknown,
  asset: Data,
) {
  if (!safeKey(partMaterialId) || !safeKey(pinVersionId) || !safeKey(assetOwnerId)) return false;
  const [pinMetaRaw, pinVersionRaw] = await Promise.all([
    read(LISTENING_V2_PATHS.materialMetadata(partMaterialId)),
    read(LISTENING_V2_PATHS.version(pinVersionId)),
  ]);
  const pinMeta = record(pinMetaRaw);
  const pinVersion = record(pinVersionRaw);
  const refs = record(record(asset.references).versions);
  return pinMeta.materialKind === 'listening-v2-part' &&
    pinMeta.visibility === 'public' &&
    pinMeta.state === 'published' &&
    pinMeta.latestVersionId === pinVersionId &&
    pinVersion.materialKind === 'listening-v2-part' &&
    pinVersion.testId === partMaterialId &&
    pinVersion.ownerId === assetOwnerId &&
    refs[pinVersionId] === true;
}

async function retainListeningPartAudio(input: {
  part: ListeningV2PublishedVersionRecord['document']['parts'][number];
  full: ListeningV2PublishedVersionRecord;
  updates: Data;
  media: Data;
  verification: Map<string, Promise<void>>;
  read: FirebaseRtdbRestClient['readValue'];
  readAsset: (id: string) => Promise<Data>;
  readPrevMasterVersion: () => Promise<Data>;
  previousMasterVersionId?: string;
  r2: ListeningAuthoringAssets;
  resolveB2: ResolveB2;
  scope: PublishScope;
  now: number;
}) {
  const {
    part, full, updates, media, verification, read, readAsset, readPrevMasterVersion,
    previousMasterVersionId, r2, resolveB2, scope: { testId, uid }, now,
  } = input;
  const audio = part.audio;
  const assetId = audio?.externalAudio?.assetId ?? audio?.assetId;
  if (!audio || (!audio.externalAudio && !assetId)) return;
  if (!safeKey(assetId) || !safeKey(part.partId) || (audio.assetId && audio.assetId !== assetId)) {
    throw new ExternalAudioError('draft_audio_not_found');
  }
  const path = `media_assets/${assetId}`;
  const old = await readAsset(assetId);
  const existingRecord = Object.keys(old).length > 0;
  const pin = full.partRefs?.find(({ slot }) => slot === part.partNumber);
  const isForeign = existingRecord && old.ownerId !== uid;
  let foreignAssetPinVersionId: string | undefined;
  if (isForeign) {
    const publicPinAllowed = Boolean(pin) && await verifyPublicPartPin(read, pin!.partMaterialId, pin!.versionId, old.ownerId, old);
    if (publicPinAllowed && pin) {
      foreignAssetPinVersionId = pin.versionId;
    } else if (previousMasterVersionId) {
      const prevMaster = await readPrevMasterVersion();
      const refs = record(record(old.references).versions);
      if (prevMaster.testId === testId && record(prevMaster.assetIds)[assetId] === true && refs[previousMasterVersionId] === true) {
        foreignAssetPinVersionId = previousMasterVersionId;
      }
    }
    if (!foreignAssetPinVersionId) {
      throw new PublishError(403, 'foreign_part_audio_not_allowed', 'Cross-owner audio requires a published public Library Part.');
    }
  }
  const assetOwnerId = isForeign ? String(old.ownerId) : uid;
  let created = record(media[path]);
  if (audio.externalAudio) {
    const b2DraftId = existingRecord && typeof old.sourceDraftId === 'string' && safeKey(old.sourceDraftId)
      ? old.sourceDraftId : testId;
    const b2SectionId = existingRecord && typeof old.sectionId === 'string' && safeKey(old.sectionId)
      ? old.sectionId : part.partId;
    if (audio.externalAudio.scope !== 'section' || audio.audioUrl || audio.streamUrl ||
        (created.sectionId && created.sectionId !== part.partId) ||
        (existingRecord && (old.ownerId !== assetOwnerId || old.canonicalAssetId !== assetId ||
          old.storageProvider !== 'b2' || old.state !== 'committed'))) {
      throw new ExternalAudioError('draft_audio_not_found');
    }
    const pinned = await resolveB2({ ownerId: assetOwnerId, draftId: b2DraftId, sectionId: b2SectionId, assetId });
    if (pinned.ownerId !== assetOwnerId || pinned.assetId !== assetId || pinned.storageProvider !== 'b2') {
      throw new ExternalAudioError('draft_audio_not_found');
    }
    if (!existingRecord && !Object.keys(created).length) {
      created = {
        assetId, canonicalAssetId: assetId, ownerId: uid, sourceDraftId: testId, sectionId: part.partId,
        storageProvider: 'b2', testType: 'listening-v2', state: 'committed',
        contentType: pinned.contentType, sizeBytes: pinned.sizeBytes, createdAt: now, updatedAt: now,
      };
    }
  } else {
    assertListeningPhysicalAsset(old, assetId, assetOwnerId);
    if (old.replacement || audio.audioUrl !== old.publicUrl) throw new ExternalAudioError('audio_unavailable');
    const verified = verification.get(assetId) ?? r2.verifyCommittedAudio(old);
    verification.set(assetId, verified);
    await verified;
  }
  const ids = pin && (!isForeign || foreignAssetPinVersionId === pin.versionId) ? [full.versionId, pin.versionId] : [full.versionId];
  const pins = record(record(old.references).versions);
  const newPins = record(record(created.references).versions);
  for (const id of ids) {
    const versionPath = LISTENING_V2_PATHS.version(id);
    const plannedVersion = updates[versionPath];
    if (plannedVersion) {
      const row = record(plannedVersion);
      updates[versionPath] = {
        ...row,
        assetIds: { ...record(row.assetIds), [assetId]: true },
        ...(isForeign && foreignAssetPinVersionId && id === full.versionId
          ? { partAssetPins: { ...record(row.partAssetPins), [assetId]: foreignAssetPinVersionId } }
          : {}),
      };
    }
    if (pins[id] === true) continue;
    if (Object.keys(created).length) newPins[id] = true;
    else media[`${path}/references/versions/${id}`] = true;
  }
  if (Object.keys(created).length) media[path] = { ...created, references: { versions: newPins } };
}

function createAudioPlan(input: {
  read: FirebaseRtdbRestClient['readValue'];
  r2: ListeningAuthoringAssets;
  resolveB2: ResolveB2;
  scope: PublishScope;
  previousMasterVersionId?: string;
  now: number;
}) {
  const { read, r2, resolveB2, scope, previousMasterVersionId, now } = input;
  const { uid, testId } = scope;
  const records = new Map<string, Promise<Data>>();
  let prevMasterPromise: Promise<Data> | null = null;
  const readAsset = (id: string) => {
    const current = records.get(id) ?? read(`media_assets/${id}`).then(record);
    records.set(id, current);
    return current;
  };
  const readPrevMasterVersion = () => {
    if (!previousMasterVersionId) return Promise.resolve<Data>({});
    prevMasterPromise ??= read(LISTENING_V2_PATHS.version(previousMasterVersionId)).then(record);
    return prevMasterPromise;
  };
  return {
    async normalize(draft: ListeningV2DraftRecord) {
      const document = hydrateListeningV2Document(draft.document);
      const parts = await Promise.all(document.parts.map(async (part) => {
        const audio = part.audio;
        if (!audio || audio.externalAudio || !safeKey(audio.assetId)) return part;
        const asset = await readAsset(audio.assetId);
        if (typeof asset.publicUrl !== 'string') return part;
        let allowed = asset.ownerId === uid || (
          Boolean(part.libraryPin) &&
          await verifyPublicPartPin(read, part.libraryPin!.partMaterialId, part.libraryPin!.versionId, asset.ownerId, asset)
        );
        if (!allowed && previousMasterVersionId) {
          const prevMaster = await readPrevMasterVersion();
          const refs = record(record(asset.references).versions);
          allowed = prevMaster.testId === testId &&
            record(prevMaster.assetIds)[audio.assetId] === true &&
            refs[previousMasterVersionId] === true;
        }
        if (!allowed) return part;
        return { ...part, audio: { ...audio, audioUrl: asset.publicUrl, streamUrl: asset.publicUrl } };
      }));
      return { ...draft, document: { ...document, parts } };
    },
    async retain(updates: Data, full: ListeningV2PublishedVersionRecord) {
      const media: Data = {};
      const verification = new Map<string, Promise<void>>();
      for (const part of full.document.parts) {
        await retainListeningPartAudio({
          part, full, updates, media, verification, read, readAsset, readPrevMasterVersion,
          previousMasterVersionId, r2, resolveB2, scope, now,
        });
      }
      return media;
    },
  };
}

const ALLOWED_PUBLISH_ERROR_CODE_PATTERNS: readonly RegExp[] = [
  /^listening_v2_publish_credentials_missing$/,
  /^listening_v2_publish_token_missing$/,
  /^listening_v2_publish_token_exchange_failed:\d{3}$/,
  /^firebase_rtdb_get_failed:\d{3}$/,
  /^firebase_rtdb_multi_location_patch_failed:\d{3}(?::(?:permission_denied|token_expired|token_aud_mismatch|token_invalid))?$/,
  /^firebase_rtdb_multi_location_patch_too_many_subrequests$/,
  /^firebase_rtdb_multi_location_patch_timeout$/,
  /^firebase_rtdb_multi_location_patch_type_error$/,
  /^firebase_rtdb_multi_location_patch_transport_failed$/,
  /^firebase_rtdb_multi_location_patch_invalid$/,
  /^firebase_rtdb_multi_location_patch_requires_firebase_auth_token$/,
  /^missing_google_sa_key$/,
  /^invalid_google_sa_key$/,
  /^missing_firebase_db_url$/,
  /^durable_verification_failed$/,
];

function classifyPublishLogCode(error: unknown): string {
  if (!(error instanceof Error)) return 'unexpected_publish_error';
  const msg = error.message;
  for (const pattern of ALLOWED_PUBLISH_ERROR_CODE_PATTERNS) {
    if (pattern.test(msg)) return msg;
  }
  return 'unexpected_publish_error';
}

export function createListeningV2PublishWorkerHandler(deps?: {
  read?: FirebaseRtdbRestClient['readValue'];
  commit?: (updates: Data, scope: PublishScope) => Promise<void>;
  resolveB2?: ResolveB2;
  fetchImpl?: typeof fetch;
}) {
  return async ({ request, env, uid, now }: { request: Request; env: Env; uid: string; now?: number | (() => number) }) => {
    try {
      const timestamp = typeof now === 'function' ? now() : (typeof now === 'number' ? now : Date.now());
      const body = record(await readJson(request, 2048, 'invalid_request'));
      const { testId, expectedRevision, visibility, publishDerivedPartsPublic } = body;
      if (!safeKey(uid) || !safeKey(testId) ||
          typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 ||
          (visibility !== undefined && visibility !== 'private' && visibility !== 'public') ||
          (publishDerivedPartsPublic !== undefined && typeof publishDerivedPartsPublic !== 'boolean') ||
          Object.keys(body).some((key) => !['testId', 'expectedRevision', 'visibility', 'publishDerivedPartsPublic'].includes(key))) {
        throw new ExternalAudioError('invalid_request');
      }
      const scope = { uid, testId, expectedRevision };
      const fetchImpl = deps?.fetchImpl ?? fetch;
      const rtdb = new FirebaseRtdbRestClient({ env, fetchImpl });
      const read = deps?.read ?? rtdb.readValue.bind(rtdb);
      const { draft, metadataValue, bridgeValue, isPublishedPart, previousMasterVersionId } = await readPublishDraft(read, scope);
      const resolvedVisibility = isPublishedPart ? visibility : (visibility ?? 'private');
      let b2Context: {
        store: ReturnType<typeof createAudioCredentialStore>;
        connections: ReturnType<typeof createExternalAudioConnections>;
      } | null = null;
      const getB2Context = () => {
        if (!b2Context) {
          const store = createAudioCredentialStore(env, fetchImpl);
          const connections = createExternalAudioConnections({
            store,
            source: new BackblazeAudioSource(fetchImpl, { cacheScopeAuthorization: true }),
            now: () => timestamp,
          });
          b2Context = { store, connections };
        }
        return b2Context;
      };
      const audio = createAudioPlan({
        read, scope, previousMasterVersionId, now: timestamp, r2: new ListeningAuthoringAssets({ rtdb, bucket: env.LISTENING_AUDIO_BUCKET, now: () => timestamp }),
        resolveB2: deps?.resolveB2 ?? (async ({ ownerId, draftId, sectionId, assetId }) => {
          const { store, connections } = getB2Context();
          const asset = await readDraftAudioAsset(store, ownerId, { testType: 'ielts-listening', draftId, sectionId }, assetId);
          await connections.verifyPinnedAsset(asset);
          return asset;
        }),
      });
      let firstDraftRead = true;
      let firstMetaRead = true;
      let firstBridgeRead = true;
      const publishFn = isPublishedPart ? publishListeningV2PartFromStore : publishListeningV2FromStore;
      const result = await publishFn({
        testId,
        ownerId: uid,
        expectedRevision,
        ...(resolvedVisibility ? { visibility: resolvedVisibility } : {}),
        ...(!isPublishedPart && publishDerivedPartsPublic ? { publishDerivedPartsPublic: true } : {}),
      }, {
        read: async <T,>(path: string) => {
          if (firstDraftRead && path === LISTENING_V2_PATHS.draft(testId)) {
            firstDraftRead = false;
            return (draft.revision === expectedRevision ? await audio.normalize(draft) : draft) as T;
          }
          if (firstMetaRead && path === LISTENING_V2_PATHS.materialMetadata(testId)) {
            firstMetaRead = false;
            return (metadataValue ?? null) as T | null;
          }
          if (firstBridgeRead && path === LISTENING_V2_PATHS.catalogBridge(testId)) {
            firstBridgeRead = false;
            return (bridgeValue ?? null) as T | null;
          }
          return await read(path) as T | null;
        },
        write: async () => { throw new Error('Unexpected standalone publish write.'); },
        patch: async (updates) => {
          const nextDraft = updates[LISTENING_V2_PATHS.draft(testId)] as ListeningV2DraftRecord;
          const version = updates[LISTENING_V2_PATHS.version(nextDraft.publishedVersionId!)] as ListeningV2PublishedVersionRecord;
          const pins = await audio.retain(updates, version);
          const writes = { ...updates, ...pins };
          if (deps?.commit) return deps.commit(writes, scope);
          const token = await mintListeningV2PublishToken(env, uid, testId, expectedRevision, fetchImpl);
          const client = new FirebaseRtdbRestClient({
            env, fetchImpl, firebaseAuthToken: true, getFirebaseAuthToken: async () => token,
          });
          await client.patchMultiLocation(Object.entries(writes).map(([path, value]) => ({ path, value })));
        },
      });
      return { status: 200, payload: { ok: true, result } };
    } catch (error) {
      if (error instanceof ListeningV2RevisionConflictError) return { status: 409, payload: { error: 'draft_conflict' } };
      if (error instanceof ListeningV2PartRevisionConflictError) {
        return { status: 409, payload: { error: 'part_conflict', partMaterialId: error.partMaterialId } };
      }
      if (error instanceof ListeningV2PublishBlockedError || error instanceof PublishError || error instanceof ExternalAudioError) {
        return {
          status: error instanceof ListeningV2PublishBlockedError ? 422 : error.status,
          payload: { error: 'code' in error ? error.code : 'publish_blocked', message: error.message },
        };
      }
      console.error('listening_v2_publish_failed', classifyPublishLogCode(error));
      return { status: 503, payload: { error: 'publish_failed' } };
    }
  };
}
