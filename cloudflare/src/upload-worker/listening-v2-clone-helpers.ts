import { createHash } from 'node:crypto';
import {
  LISTENING_V2_PATHS,
  stripUndefinedDeep,
  type ListeningV2MaterialMetadata,
  type ListeningV2PublishedVersionRecord,
  type ListeningV2VersionIndexEntry,
} from '../../../src/services/listening-v2/listeningV2Publish.service.ts';
import { hydrateListeningV2Document } from '../../../src/services/listening-v2/listeningV2Hydration.ts';
import { buildListeningV2StudentProjection } from '../../../src/services/listening-v2/listeningV2Projection.service.ts';
import { createListeningV2PartSummary } from '../../../src/services/materialCatalog/listeningV2PartSummary.service.ts';
import {
  buildMaterialSummaryUpdatePayload,
  type MaterialSummary,
} from '../../../src/services/materialCatalog/materialSummaryPort.service.ts';
import { LISTENING_V2_ENGINE } from '../../../src/types/listeningV2Taxonomy.ts';
import type { ListeningV2Document, ListeningV2Part, ListeningV2PartNumber } from '../../../src/types/listeningV2.types.ts';
import { BackblazeAudioSource } from './external-audio/b2-source.ts';
import { createAudioCredentialStore, type CredentialStoreEnv } from './external-audio/credential-store.ts';
import { readDraftAudioAsset, type DraftAudioEnv } from './external-audio/draft-assets.ts';
import { ExternalAudioError, record } from './external-audio/protocol.ts';
import { assertListeningPhysicalAsset } from './listening-authoring/audio-replacement.ts';
import type { ListeningAssetBucket } from './listening-authoring/assets.ts';
import type { FirebaseRtdbRestClient, RepositoryEnv } from './listening-authoring/rtdb.ts';

export type Data = Record<string, unknown>;
export type ClonePartEnv = DraftAudioEnv & CredentialStoreEnv & RepositoryEnv & {
  readonly LISTENING_AUDIO_BUCKET?: ListeningAssetBucket;
  readonly PUBLIC_URL?: string;
};

export const MAX_CLONE_AUDIO_BYTES = 50 * 1024 * 1024;
const ALLOWED_REQUEST_KEYS = new Set(['sourcePartId', 'sourceVersionId', 'operationId']);
const OPERATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;

export const safeKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= 200 &&
  /^(?:[A-Za-z0-9_-]|%[0-9A-F]{2})+$/u.test(value) &&
  !['__proto__', 'constructor', 'prototype'].includes(value);

export class ClonePartError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Data,
  ) {
    super(message);
  }
}

export interface ClonePartRequest {
  readonly sourcePartId: string; readonly sourceVersionId: string; readonly operationId: string;
}
export interface CloneDeterministicIdentity {
  readonly clonedPartId: string; readonly clonedVersionId: string; readonly clonedAssetId: string; readonly uploadSessionId: string;
}
export interface DownloadedSourceAudio {
  readonly bytes: Uint8Array; readonly contentType: string; readonly safeFileName: string;
}
export interface UploadedCloneAudio {
  readonly assetId: string; readonly uploadSessionId: string; readonly tempKey: string;
  readonly durableKey: string; readonly publicUrl: string; readonly checksum: string;
  readonly sizeBytes: number; readonly contentType: string; readonly mediaAssetRecord: Data;
}

export function parseClonePartRequest(body: Data, uid: string): ClonePartRequest {
  if (!safeKey(uid)) {
    throw new ClonePartError(403, 'teacher_required', 'An active teacher account is required.');
  }
  if (Object.keys(body).some((key) => !ALLOWED_REQUEST_KEYS.has(key))) {
    throw new ClonePartError(400, 'invalid_request', 'Unexpected fields in clone-part request.');
  }
  const { sourcePartId, sourceVersionId, operationId } = body;
  if (
    !safeKey(sourcePartId) ||
    !safeKey(sourceVersionId) ||
    typeof operationId !== 'string' ||
    !OPERATION_ID_PATTERN.test(operationId) ||
    ['__proto__', 'constructor', 'prototype'].includes(operationId)
  ) {
    throw new ClonePartError(400, 'invalid_request', 'Invalid clone-part parameters.');
  }
  return { sourcePartId, sourceVersionId, operationId };
}

export function deriveCloneIdentity(
  uid: string,
  sourceVersionId: string,
  operationId: string,
): CloneDeterministicIdentity {
  const digest = createHash('sha256')
    .update(`lisv2-clone-v1:${uid}:${sourceVersionId}:${operationId}`)
    .digest('hex')
    .slice(0, 24);
  const clonedPartId = `lisv2_clone_${digest}`;
  return {
    clonedPartId,
    clonedVersionId: `${clonedPartId}_v1`,
    clonedAssetId: `lisv2_ca_${digest}`,
    uploadSessionId: `lisv2_cs_${digest}`,
  };
}

export function sanitizeAudioFileName(rawPath: string | undefined): string {
  const leaf = (rawPath ?? '').split('/').pop() ?? '';
  const cleaned = leaf
    .replace(/\.\.+/gu, '.')
    .replace(/[^A-Za-z0-9._-]/gu, '_')
    .replace(/^\.+|\.+$/gu, '')
    .slice(0, 80);
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.includes('..')) {
    return 'audio.mp3';
  }
  return cleaned;
}

export function resolveClonePublicBaseUrl(rawUrl: string | undefined): string {
  const trimmed = rawUrl?.trim().replace(/\/+$/u, '');
  if (!trimmed) {
    throw new ClonePartError(503, 'asset_public_url_unavailable', 'Listening audio storage public URL is unavailable.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ClonePartError(503, 'asset_public_url_invalid', 'Listening audio storage public URL is invalid.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new ClonePartError(503, 'asset_public_url_invalid', 'Listening audio storage public URL is invalid.');
  }
  return trimmed;
}

export async function verifyCloneTeacherAndRestore(
  read: FirebaseRtdbRestClient['readValue'],
  uid: string,
): Promise<void> {
  const [profile, restore] = await Promise.all([
    read(`users/${uid}`),
    read('system_flags/restore_in_progress'),
  ]);
  const user = record(profile);
  if (
    !['teacher', 'super_admin'].includes(String(user.role)) ||
    user.disabled === true ||
    user.forceReauth === true ||
    ['blocked', 'disabled', 'inactive', 'suspended'].includes(String(user.status))
  ) {
    throw new ClonePartError(403, 'teacher_required', 'An active teacher account is required.');
  }
  if (restore === true || record(restore).active === true || record(restore).inProgress === true) {
    throw new ExternalAudioError('restore_in_progress');
  }
}

export async function readStreamWithMaxBytes(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new ClonePartError(413, 'audio_too_large', 'Source audio exceeds the 50 MB clone limit.');
    }
  }
  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new ClonePartError(413, 'audio_too_large', 'Source audio exceeds the 50 MB clone limit.');
    }
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ClonePartError(413, 'audio_too_large', 'Source audio exceeds the 50 MB clone limit.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

async function downloadB2SourceAudio(input: {
  asset: Data;
  sourceOwnerId: string;
  sourceAssetId: string;
  declaredSize: number;
  env: ClonePartEnv;
  fetchImpl: typeof fetch;
  now: number;
  downloadB2Audio?: (params: {
    sourceOwnerId: string;
    sourceAssetId: string;
    sourceDraftId: string;
    sectionId: string;
    expectedSizeBytes: number;
    expectedContentType: string;
  }) => Promise<DownloadedSourceAudio>;
}): Promise<DownloadedSourceAudio> {
  const { asset, sourceOwnerId, sourceAssetId, declaredSize, env, fetchImpl, now, downloadB2Audio } = input;
  if (!safeKey(asset.sourceDraftId) || !safeKey(asset.sectionId) || typeof asset.contentType !== 'string') {
    throw new ClonePartError(409, 'source_audio_unavailable', 'Source B2 audio metadata is invalid.');
  }
  if (downloadB2Audio) {
    const downloaded = await downloadB2Audio({
      sourceOwnerId,
      sourceAssetId,
      sourceDraftId: asset.sourceDraftId,
      sectionId: asset.sectionId,
      expectedSizeBytes: declaredSize,
      expectedContentType: asset.contentType,
    });
    if (downloaded.bytes.byteLength <= 0) {
      throw new ClonePartError(422, 'invalid_audio_size', 'Source B2 audio is empty.');
    }
    if (downloaded.bytes.byteLength > MAX_CLONE_AUDIO_BYTES) {
      throw new ClonePartError(413, 'audio_too_large', 'Source Part audio exceeds the 50 MB clone limit.');
    }
    return downloaded;
  }
  const store = createAudioCredentialStore(env, fetchImpl);
  const pinned = await readDraftAudioAsset(store, sourceOwnerId, {
    testType: 'ielts-listening',
    draftId: asset.sourceDraftId,
    sectionId: asset.sectionId,
  }, sourceAssetId);
  if (pinned.sizeBytes !== declaredSize || pinned.contentType !== asset.contentType) {
    throw new ClonePartError(409, 'source_audio_unavailable', 'Source B2 audio metadata mismatch.');
  }
  if (pinned.sizeBytes > MAX_CLONE_AUDIO_BYTES) {
    throw new ClonePartError(413, 'audio_too_large', 'Source Part audio exceeds the 50 MB clone limit.');
  }
  const { value } = await store.read(sourceOwnerId);
  const connection = value.connections?.[pinned.connectionId];
  if (!connection || connection.state === 'revoked' || connection.scope.bucketId !== pinned.bucketId) {
    throw new ClonePartError(409, 'source_audio_unavailable', 'Source external audio connection is unavailable or revoked.');
  }
  const key = await store.open(sourceOwnerId, connection);
  const b2Source = new BackblazeAudioSource(fetchImpl);
  const signedUrl = await b2Source.signDirectGetUrl(
    key,
    connection.scope,
    { objectKey: pinned.objectKey, providerVersionId: pinned.providerVersionId },
    () => now,
    60,
  );
  const upstream = await fetchImpl.call(globalThis, signedUrl, {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(25_000),
  });
  if (!upstream.ok) {
    await upstream.body?.cancel().catch(() => {});
    throw new ClonePartError(409, 'source_audio_unavailable', 'Could not download source external audio.');
  }
  const returnedVersionId = upstream.headers.get('x-amz-version-id');
  if (returnedVersionId && returnedVersionId !== pinned.providerVersionId) {
    await upstream.body?.cancel().catch(() => {});
    throw new ClonePartError(409, 'source_audio_unavailable', 'Source external audio version changed unexpectedly.');
  }
  const bytes = await readStreamWithMaxBytes(upstream, MAX_CLONE_AUDIO_BYTES);
  if (bytes.byteLength <= 0 || bytes.byteLength !== pinned.sizeBytes) {
    throw new ClonePartError(409, 'source_audio_unavailable', 'Downloaded external audio size did not match.');
  }
  return {
    bytes,
    contentType: pinned.contentType,
    safeFileName: sanitizeAudioFileName(pinned.objectKey),
  };
}

async function downloadR2SourceAudio(
  asset: Data,
  sourceAssetId: string,
  sourceOwnerId: string,
  env: ClonePartEnv,
): Promise<DownloadedSourceAudio> {
  assertListeningPhysicalAsset(asset, sourceAssetId, sourceOwnerId);
  if (!env.LISTENING_AUDIO_BUCKET) {
    throw new ClonePartError(503, 'asset_storage_unavailable', 'Listening audio storage is unavailable.');
  }
  const r2Obj = await env.LISTENING_AUDIO_BUCKET.get(asset.durableKey);
  if (!r2Obj) {
    throw new ClonePartError(409, 'source_audio_unavailable', 'Source R2 audio object is missing.');
  }
  if (!Number.isSafeInteger(r2Obj.size) || r2Obj.size <= 0) {
    throw new ClonePartError(422, 'invalid_audio_size', 'Source R2 audio object size is invalid.');
  }
  if (r2Obj.size > MAX_CLONE_AUDIO_BYTES) {
    throw new ClonePartError(413, 'audio_too_large', 'Source Part audio exceeds the 50 MB clone limit.');
  }
  const bytes = new Uint8Array(await r2Obj.arrayBuffer());
  if (bytes.byteLength !== r2Obj.size || bytes.byteLength !== asset.sizeBytes || bytes.byteLength > MAX_CLONE_AUDIO_BYTES) {
    throw new ClonePartError(422, 'invalid_audio_size', 'Source R2 audio byte length mismatch.');
  }
  const actualChecksum = createHash('sha256').update(bytes).digest('hex');
  if (actualChecksum !== asset.checksum) {
    throw new ClonePartError(409, 'source_audio_unavailable', 'Source R2 audio integrity check failed.');
  }
  return {
    bytes,
    contentType: asset.contentType,
    safeFileName: sanitizeAudioFileName(asset.durableKey),
  };
}

export async function downloadSourceAudioBytes(input: {
  part: ListeningV2Part;
  sourceOwnerId: string;
  sourceVersionId: string;
  read: FirebaseRtdbRestClient['readValue'];
  env: ClonePartEnv;
  fetchImpl: typeof fetch;
  now: number;
  downloadB2Audio?: (params: {
    sourceOwnerId: string;
    sourceAssetId: string;
    sourceDraftId: string;
    sectionId: string;
    expectedSizeBytes: number;
    expectedContentType: string;
  }) => Promise<DownloadedSourceAudio>;
}): Promise<DownloadedSourceAudio | null> {
  const { part, sourceOwnerId, sourceVersionId, read, env, fetchImpl, now, downloadB2Audio } = input;
  const audio = part.audio;
  const b2AssetId = audio?.externalAudio?.assetId;
  const sourceAssetId = b2AssetId ?? audio?.assetId;
  if (!audio) return null;
  if (!sourceAssetId) {
    const hasDirectUrl = Boolean(audio.audioUrl?.trim() || audio.streamUrl?.trim());
    if (hasDirectUrl) {
      throw new ClonePartError(
        422,
        'unmanaged_audio_not_clonable',
        'This Listening Part uses an unmanaged direct audio URL and cannot be cloned. Ask the author to re-upload managed audio.',
      );
    }
    return null;
  }
  if (!safeKey(sourceAssetId)) {
    throw new ClonePartError(409, 'source_audio_unavailable', 'Source Part audio metadata is invalid.');
  }

  const asset = record(await read(`media_assets/${sourceAssetId}`));
  const refs = record(record(asset.references).versions);
  if (
    asset.assetId !== sourceAssetId ||
    asset.canonicalAssetId !== sourceAssetId ||
    asset.ownerId !== sourceOwnerId ||
    asset.state !== 'committed' ||
    asset.replacement ||
    refs[sourceVersionId] !== true
  ) {
    throw new ClonePartError(409, 'source_audio_unavailable', 'Source Part audio is unavailable.');
  }

  const declaredSize = asset.sizeBytes;
  if (typeof declaredSize !== 'number' || !Number.isSafeInteger(declaredSize) || declaredSize <= 0) {
    throw new ClonePartError(422, 'invalid_audio_size', 'Source Part audio size is invalid.');
  }
  if (declaredSize > MAX_CLONE_AUDIO_BYTES) {
    throw new ClonePartError(413, 'audio_too_large', 'Source Part audio exceeds the 50 MB clone limit.');
  }

  if (asset.storageProvider === 'b2') {
    if (!b2AssetId) {
      throw new ClonePartError(409, 'source_audio_unavailable', 'Source B2 audio metadata is invalid.');
    }
    return downloadB2SourceAudio({
      asset, sourceOwnerId, sourceAssetId, declaredSize, env, fetchImpl, now, downloadB2Audio,
    });
  }
  if (b2AssetId !== undefined) {
    throw new ClonePartError(409, 'source_audio_unavailable', 'Source Part audio provider mismatch.');
  }
  return downloadR2SourceAudio(asset, sourceAssetId, sourceOwnerId, env);
}

export async function uploadClonedAudioAttempt(input: {
  uid: string;
  identity: CloneDeterministicIdentity;
  attemptId: string;
  audio: DownloadedSourceAudio;
  bucket: ListeningAssetBucket;
  publicBaseUrl: string;
  now: number;
}): Promise<UploadedCloneAudio> {
  const { uid, identity, attemptId, audio, bucket, publicBaseUrl, now } = input;
  const { clonedAssetId, clonedVersionId, uploadSessionId } = identity;
  if (!audio.contentType.startsWith('audio/')) {
    throw new ClonePartError(422, 'unsupported_audio', 'Source audio content type is unsupported.');
  }
  const attemptFileName = `${attemptId}-${audio.safeFileName}`;
  const tempKey = `temp/listening/${uid}/${uploadSessionId}/${clonedAssetId}-${attemptFileName}`;
  const durableKey = `assessment-assets/listening/${uid}/${clonedAssetId}/${attemptFileName}`;
  const publicUrl = `${publicBaseUrl}/${durableKey}`;
  const checksum = createHash('sha256').update(audio.bytes).digest('hex');

  await bucket.put(durableKey, audio.bytes, {
    httpMetadata: { contentType: audio.contentType },
  });

  const mediaAssetRecord: Data = {
    assetId: clonedAssetId,
    canonicalAssetId: clonedAssetId,
    ownerId: uid,
    createdBy: uid,
    uploadSessionId,
    tempKey,
    durableKey,
    publicUrl,
    checksum,
    checksumAlgorithm: 'sha256',
    sizeBytes: audio.bytes.byteLength,
    contentType: audio.contentType,
    state: 'committed',
    createdAt: now,
    committedAt: now,
    updatedAt: now,
    lastReferencedAt: now,
    references: {
      versions: {
        [clonedVersionId]: true,
      },
    },
  };
  assertListeningPhysicalAsset(mediaAssetRecord, clonedAssetId, uid);

  return {
    assetId: clonedAssetId,
    uploadSessionId,
    tempKey,
    durableKey,
    publicUrl,
    checksum,
    sizeBytes: audio.bytes.byteLength,
    contentType: audio.contentType,
    mediaAssetRecord,
  };
}

export function buildCloneCommitPayload(input: {
  uid: string;
  now: number;
  identity: CloneDeterministicIdentity;
  sourceMeta: ListeningV2MaterialMetadata;
  sourceVersion: ListeningV2PublishedVersionRecord;
  uploadedAudio: UploadedCloneAudio | null;
}): {
  readonly updates: Data;
  readonly metadata: ListeningV2MaterialMetadata;
  readonly summary: MaterialSummary;
} {
  const { uid, now, identity, sourceMeta, sourceVersion, uploadedAudio } = input;
  const { clonedPartId, clonedVersionId } = identity;
  const hydrated = hydrateListeningV2Document(sourceVersion.document);
  const ieltsPartType: ListeningV2PartNumber =
    sourceMeta.ieltsPartType ?? hydrated.ieltsPartType ?? sourceMeta.sourceSlot ?? 1;

  const clonedParts = hydrated.parts.map((part, idx) => {
    const { libraryPin: _strippedPin, ...withoutPin } = part;
    if (idx === 0) {
      if (uploadedAudio) {
        return stripUndefinedDeep({
          ...withoutPin,
          audio: {
            audioUrl: uploadedAudio.publicUrl,
            streamUrl: uploadedAudio.publicUrl,
            assetId: uploadedAudio.assetId,
            durationSeconds: part.audio?.durationSeconds,
            waitTimeBefore: part.audio?.waitTimeBefore,
            playLimit: part.audio?.playLimit,
          },
        });
      }
      const { audio: _strippedAudio, ...withoutAudio } = withoutPin;
      return withoutAudio;
    }
    const { audio: _unusedAudio, ...emptyPart } = withoutPin;
    return emptyPart;
  }) as unknown as ListeningV2Document['parts'];

  const clonedDoc: ListeningV2Document = stripUndefinedDeep({
    ...hydrated,
    documentId: clonedPartId,
    ieltsPartType,
    parts: clonedParts,
  });

  const clonedVersion: ListeningV2PublishedVersionRecord & { assetIds?: Record<string, true> } = stripUndefinedDeep({
    versionId: clonedVersionId,
    versionNumber: 1,
    testId: clonedPartId,
    ownerId: uid,
    publishedAt: now,
    document: clonedDoc,
    materialKind: 'listening-v2-part' as const,
    publishedVisibility: 'private' as const,
    ...(uploadedAudio ? { assetIds: { [uploadedAudio.assetId]: true as const } } : {}),
  });

  const versionIndex: ListeningV2VersionIndexEntry = {
    versionId: clonedVersionId,
    versionNumber: 1,
    testId: clonedPartId,
    ownerId: uid,
    publishedAt: now,
  };

  const projection = stripUndefinedDeep(
    buildListeningV2StudentProjection(clonedDoc, {
      testId: clonedPartId,
      versionId: clonedVersionId,
      materialKind: 'listening-v2-part',
      ieltsPartType,
      includeTranscript: false,
    }),
  );

  const metadata: ListeningV2MaterialMetadata = stripUndefinedDeep({
    engine: LISTENING_V2_ENGINE,
    materialKind: 'listening-v2-part' as const,
    testId: clonedPartId,
    ownerId: uid,
    title: clonedDoc.title,
    description: clonedDoc.description,
    difficulty: clonedDoc.difficulty,
    tags: clonedDoc.tags,
    visibility: 'private' as const,
    state: 'published' as const,
    latestVersionId: clonedVersionId,
    latestVersionNumber: 1,
    totalQuestions: projection.totalQuestions,
    durationMinutes: clonedDoc.durationMinutes,
    ieltsPartType,
    titleSource: 'custom' as const,
    ...(sourceMeta.sourceQuestionRange ? { sourceQuestionRange: sourceMeta.sourceQuestionRange } : {}),
    updatedAt: now,
  });

  const summary = createListeningV2PartSummary(metadata, projection);
  const updates: Data = {
    ...(uploadedAudio ? { [`media_assets/${uploadedAudio.assetId}`]: uploadedAudio.mediaAssetRecord } : {}),
    [LISTENING_V2_PATHS.version(clonedVersionId)]: clonedVersion,
    [LISTENING_V2_PATHS.versionIndexEntry(clonedPartId, clonedVersionId)]: versionIndex,
    [LISTENING_V2_PATHS.studentProjection(clonedVersionId)]: projection,
    [LISTENING_V2_PATHS.materialMetadata(clonedPartId)]: metadata,
    ...buildMaterialSummaryUpdatePayload(summary, null),
  };

  return { updates, metadata, summary };
}
