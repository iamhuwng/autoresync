import {
  LISTENING_V2_PATHS,
  type ListeningV2MaterialMetadata,
  type ListeningV2PublishedVersionRecord,
} from '../../../src/services/listening-v2/listeningV2Publish.service.ts';
import {
  getMaterialSummaryRecordPath,
  type MaterialSummary,
} from '../../../src/services/materialCatalog/materialSummaryPort.service.ts';
import { ExternalAudioError, readJson, record } from './external-audio/protocol.ts';
import { ListeningAudioReplacementError } from './listening-authoring/audio-replacement.ts';
import {
  FirebaseRtdbRestClient,
  mintListeningV2TeacherClaimToken,
} from './listening-authoring/rtdb.ts';
import {
  ClonePartError,
  buildCloneCommitPayload,
  deriveCloneIdentity,
  downloadSourceAudioBytes,
  parseClonePartRequest,
  resolveClonePublicBaseUrl,
  uploadClonedAudioAttempt,
  verifyCloneTeacherAndRestore,
  type ClonePartEnv,
  type Data,
  type DownloadedSourceAudio,
  type UploadedCloneAudio,
} from './listening-v2-clone-helpers.ts';

export { deriveCloneIdentity } from './listening-v2-clone-helpers.ts';

export interface ClonePartResponsePayload {
  readonly ok: true;
  readonly replayed: boolean;
  readonly partMaterialId: string;
  readonly versionId: string;
  readonly assetId?: string;
  readonly metadata: ListeningV2MaterialMetadata;
  readonly summary: MaterialSummary | null;
}

type CloneClaim = { readonly op: 'clone'; readonly id: string; readonly toVer: string; readonly opId: string };

async function buildReplayResponse(
  read: FirebaseRtdbRestClient['readValue'],
  clonedPartId: string,
  clonedAssetId: string,
  committedMeta: ListeningV2MaterialMetadata,
  replayed: boolean,
): Promise<{ status: 200; payload: ClonePartResponsePayload }> {
  const [summaryRaw, mediaRaw] = await Promise.all([
    read(getMaterialSummaryRecordPath(clonedPartId)).catch(() => null),
    read(`media_assets/${clonedAssetId}`).catch(() => null),
  ]);
  const summary = summaryRaw && typeof summaryRaw === 'object' ? summaryRaw as MaterialSummary : null;
  const media = record(mediaRaw);
  const assetId = media.assetId === clonedAssetId && media.ownerId === committedMeta.ownerId
    ? clonedAssetId
    : undefined;
  return {
    status: 200,
    payload: {
      ok: true,
      replayed,
      partMaterialId: clonedPartId,
      versionId: String(committedMeta.latestVersionId),
      ...(assetId ? { assetId } : {}),
      metadata: committedMeta,
      summary,
    },
  };
}

async function handleFailedCloneCommit(input: {
  commitError: unknown;
  uid: string;
  clonedPartId: string;
  clonedAssetId: string;
  uploadedAudio: UploadedCloneAudio | null;
  read: FirebaseRtdbRestClient['readValue'];
  env: ClonePartEnv;
}): Promise<{ status: number; payload: Data }> {
  const { commitError, uid, clonedPartId, clonedAssetId, uploadedAudio, read, env } = input;
  let committedMetaRaw: unknown;
  let committedMediaRaw: unknown;
  try {
    [committedMetaRaw, committedMediaRaw] = await Promise.all([
      read(LISTENING_V2_PATHS.materialMetadata(clonedPartId)),
      uploadedAudio ? read(`media_assets/${clonedAssetId}`) : Promise.resolve(null),
    ]);
  } catch {
    // Do NOT delete thisAttemptDurableKey if read-back failed: we cannot prove it wasn't committed.
    return {
      status: 503,
      payload: { error: 'clone_commit_uncertain', message: 'Clone commit status could not be verified.' },
    };
  }

  const committedMeta = record(committedMetaRaw);
  const committedMedia = record(committedMediaRaw);
  const committedForOwner =
    committedMeta.ownerId === uid &&
    committedMeta.materialKind === 'listening-v2-part' &&
    typeof committedMeta.latestVersionId === 'string';

  if (committedForOwner) {
    if (uploadedAudio) {
      if (committedMedia.durableKey === uploadedAudio.durableKey) {
        // Our own PATCH committed despite a lost response — do NOT delete our audio!
        return buildReplayResponse(
          read,
          clonedPartId,
          clonedAssetId,
          committedMeta as unknown as ListeningV2MaterialMetadata,
          false,
        );
      }
      // A sibling retry won the race — delete ONLY our own unreferenced attempt key, then replay winner.
      if (env.LISTENING_AUDIO_BUCKET) {
        await env.LISTENING_AUDIO_BUCKET.delete(uploadedAudio.durableKey).catch(() => {});
      }
    }
    return buildReplayResponse(
      read,
      clonedPartId,
      clonedAssetId,
      committedMeta as unknown as ListeningV2MaterialMetadata,
      true,
    );
  }

  const message = commitError instanceof Error ? commitError.message : '';
  const isDefinitiveRejection = /firebase_rtdb_.*patch_failed:4(?:00|01|03|04|09|12|22)(?::|$)/u.test(message);

  // Delete ONLY on definitive 4xx RTDB rejection when our key is confirmed not committed.
  // On ambiguous transport/5xx errors where read-back returned empty, RTDB may still be
  // processing our PATCH — NEVER delete thisAttemptDurableKey!
  if (isDefinitiveRejection) {
    if (uploadedAudio && committedMedia.durableKey !== uploadedAudio.durableKey && env.LISTENING_AUDIO_BUCKET) {
      await env.LISTENING_AUDIO_BUCKET.delete(uploadedAudio.durableKey).catch(() => {});
    }
    return {
      status: 409,
      payload: { error: 'clone_rejected', message: 'Could not commit cloned Listening Part.' },
    };
  }
  return {
    status: 503,
    payload: { error: 'clone_commit_uncertain', message: 'Could not confirm cloned Listening Part commit. Please retry.' },
  };
}

interface CloneHandlerDeps {
  read?: FirebaseRtdbRestClient['readValue'];
  commit?: (updates: Data, claim: CloneClaim) => Promise<void>;
  fetchImpl?: typeof fetch;
  randomUUID?: () => string;
  downloadB2Audio?: (params: {
    sourceOwnerId: string;
    sourceAssetId: string;
    sourceDraftId: string;
    sectionId: string;
    expectedSizeBytes: number;
    expectedContentType: string;
  }) => Promise<DownloadedSourceAudio>;
}

async function loadAndAuthorizeSourcePart(
  read: FirebaseRtdbRestClient['readValue'],
  uid: string,
  sourcePartId: string,
  sourceVersionId: string,
): Promise<{
  readonly sourceMeta: ListeningV2MaterialMetadata;
  readonly sourceVersion: ListeningV2PublishedVersionRecord;
}> {
  const [sourceMetaRaw, sourceVersionRaw] = await Promise.all([
    read(LISTENING_V2_PATHS.materialMetadata(sourcePartId)),
    read(LISTENING_V2_PATHS.version(sourceVersionId)),
  ]);
  const sourceMeta = sourceMetaRaw as ListeningV2MaterialMetadata | null;
  const sourceVersion = sourceVersionRaw as ListeningV2PublishedVersionRecord | null;
  if (
    !sourceMeta ||
    sourceMeta.engine !== 'listening-v2' ||
    sourceMeta.materialKind !== 'listening-v2-part' ||
    sourceMeta.visibility !== 'public' ||
    sourceMeta.state !== 'published' ||
    sourceMeta.latestVersionId !== sourceVersionId ||
    !sourceVersion ||
    sourceVersion.versionId !== sourceVersionId ||
    sourceVersion.testId !== sourcePartId ||
    sourceVersion.ownerId !== sourceMeta.ownerId ||
    sourceVersion.materialKind !== 'listening-v2-part' ||
    !sourceVersion.document?.parts?.[0]
  ) {
    throw new ClonePartError(
      403,
      'source_part_not_clonable',
      'Only active public latest Listening Parts can be cloned.',
    );
  }
  if (sourceMeta.ownerId === uid) {
    throw new ClonePartError(403, 'cannot_clone_own_part', 'You already own this Listening Part.');
  }
  return { sourceMeta, sourceVersion };
}

async function executeClonePartRequest(
  deps: CloneHandlerDeps | undefined,
  params: { request: Request; env: ClonePartEnv; uid: string; now?: number | (() => number) },
): Promise<{ status: number; payload: Data }> {
  const { request, env, uid, now } = params;
  const body = record(await readJson(request, 2048, 'invalid_request'));
  const req = parseClonePartRequest(body, uid);
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const rtdb = new FirebaseRtdbRestClient({ env, fetchImpl });
  const read = deps?.read ?? rtdb.readValue.bind(rtdb);
  const timestamp = typeof now === 'function' ? now() : (typeof now === 'number' ? now : Date.now());

  await verifyCloneTeacherAndRestore(read, uid);

  const identity = deriveCloneIdentity(uid, req.sourceVersionId, req.operationId);

  // Replay-first idempotency: read cloned metadata BEFORE touching source audio or R2.
  const existingClone = record(await read(LISTENING_V2_PATHS.materialMetadata(identity.clonedPartId)));
  if (Object.keys(existingClone).length > 0) {
    if (
      existingClone.ownerId === uid &&
      existingClone.materialKind === 'listening-v2-part' &&
      typeof existingClone.latestVersionId === 'string'
    ) {
      return buildReplayResponse(
        read,
        identity.clonedPartId,
        identity.clonedAssetId,
        existingClone as unknown as ListeningV2MaterialMetadata,
        true,
      );
    }
    throw new ClonePartError(409, 'clone_id_conflict', 'Clone target identifier is already in use.');
  }

  const { sourceMeta, sourceVersion } = await loadAndAuthorizeSourcePart(
    read, uid, req.sourcePartId, req.sourceVersionId,
  );

  const downloadedAudio = await downloadSourceAudioBytes({
    part: sourceVersion.document.parts[0],
    sourceOwnerId: sourceMeta.ownerId,
    sourceVersionId: req.sourceVersionId,
    read,
    env,
    fetchImpl,
    now: timestamp,
    downloadB2Audio: deps?.downloadB2Audio,
  });

  let uploadedAudio: UploadedCloneAudio | null = null;
  if (downloadedAudio) {
    if (!env.LISTENING_AUDIO_BUCKET) {
      throw new ClonePartError(503, 'asset_storage_unavailable', 'Listening audio storage is unavailable.');
    }
    const publicBaseUrl = resolveClonePublicBaseUrl(env.PUBLIC_URL);
    const attemptId = deps?.randomUUID?.() ?? crypto.randomUUID();
    uploadedAudio = await uploadClonedAudioAttempt({
      uid, identity, attemptId, audio: downloadedAudio,
      bucket: env.LISTENING_AUDIO_BUCKET, publicBaseUrl, now: timestamp,
    });
  }

  const { updates, metadata, summary } = buildCloneCommitPayload({
    uid, now: timestamp, identity, sourceMeta, sourceVersion, uploadedAudio,
  });
  const claim: CloneClaim = {
    op: 'clone', id: identity.clonedPartId, toVer: identity.clonedVersionId, opId: req.operationId,
  };

  try {
    if (deps?.commit) {
      await deps.commit(updates, claim);
    } else {
      const token = await mintListeningV2TeacherClaimToken(env, uid, claim, fetchImpl);
      const client = new FirebaseRtdbRestClient({
        env, fetchImpl, firebaseAuthToken: true, getFirebaseAuthToken: async () => token,
      });
      await client.patchMultiLocation(Object.entries(updates).map(([path, value]) => ({ path, value })));
    }
  } catch (commitError) {
    return handleFailedCloneCommit({
      commitError, uid, clonedPartId: identity.clonedPartId, clonedAssetId: identity.clonedAssetId,
      uploadedAudio, read, env,
    });
  }

  return {
    status: 200,
    payload: {
      ok: true,
      replayed: false,
      partMaterialId: identity.clonedPartId,
      versionId: identity.clonedVersionId,
      ...(uploadedAudio ? { assetId: uploadedAudio.assetId } : {}),
      metadata,
      summary,
    },
  };
}

export function createListeningV2ClonePartWorkerHandler(deps?: CloneHandlerDeps) {
  return async (params: {
    request: Request;
    env: ClonePartEnv;
    uid: string;
    now?: number | (() => number);
  }) => {
    try {
      return await executeClonePartRequest(deps, params);
    } catch (error) {
      if (error instanceof ClonePartError || error instanceof ExternalAudioError) {
        return {
          status: error.status,
          payload: { error: error.code, message: error.message },
        };
      }
      if (error instanceof ListeningAudioReplacementError) {
        return {
          status: 409,
          payload: { error: 'source_audio_unavailable', message: 'Source Part audio metadata is invalid.' },
        };
      }
      return {
        status: 503,
        payload: { error: 'clone_failed', message: 'Could not clone this Listening Part.' },
      };
    }
  };
}
