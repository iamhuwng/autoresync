import {
  LISTENING_V2_PATHS,
  ListeningV2PublishBlockedError,
  buildPartRefSummary,
  mergeEverPublicVersionIds,
  stripUndefinedDeep,
  type ListeningV2CatalogBridgeRecord,
  type ListeningV2DraftRecord,
  type ListeningV2MaterialMetadata,
  type ListeningV2PublishedVersionRecord,
  type ListeningV2VersionIndexEntry,
  type ListeningV2Visibility,
} from '../../../src/services/listening-v2/listeningV2Publish.service.ts';
import { hydrateListeningV2Document } from '../../../src/services/listening-v2/listeningV2Hydration.ts';
import {
  insertLibraryPartIntoSlot,
  validateListeningV2CrossPartAssembly,
} from '../../../src/services/listening-v2/listeningV2PartAssembly.service.ts';
import type { ListeningV2PartRef } from '../../../src/services/listening-v2/listeningV2PartPackages.service.ts';
import { buildListeningV2StudentProjection } from '../../../src/services/listening-v2/listeningV2Projection.service.ts';
import { validateListeningV2Document } from '../../../src/services/listening-v2/listeningV2Validation.service.ts';
import { createLegacyTestMaterialSummary } from '../../../src/services/materialCatalog/legacyTestMaterialSummary.service.ts';
import { buildMaterialSummaryUpdatePayload } from '../../../src/services/materialCatalog/materialSummaryPort.service.ts';
import { LISTENING_V2_ENGINE } from '../../../src/types/listeningV2Taxonomy.ts';
import type { ListeningV2Document, ListeningV2PartNumber } from '../../../src/types/listeningV2.types.ts';
import { ExternalAudioError, readJson, record } from './external-audio/protocol.ts';
import { ListeningAuthoringAssets, type ListeningAssetBucket } from './listening-authoring/assets.ts';
import {
  FirebaseRtdbRestClient,
  mintListeningV2TeacherClaimToken,
  type ListeningV2TeacherClaim,
  type RepositoryEnv,
} from './listening-authoring/rtdb.ts';
import {
  UpgradeRefError,
  isListeningV2MasterDraftClean,
  retainUpgradedMasterAudio,
  safeKey,
  type Data,
} from './listening-v2-upgrade-ref-helpers.ts';

export { isListeningV2MasterDraftClean } from './listening-v2-upgrade-ref-helpers.ts';

type Env = RepositoryEnv & { LISTENING_AUDIO_BUCKET?: ListeningAssetBucket };

const ALLOWED_KEYS = new Set([
  'masterId', 'expectedMasterVersionId', 'slot', 'partMaterialId', 'oldPartVersionId', 'newPartVersionId',
]);

export interface UpgradePartReferenceRequest {
  readonly masterId: string;
  readonly expectedMasterVersionId: string;
  readonly slot: ListeningV2PartNumber;
  readonly partMaterialId: string;
  readonly oldPartVersionId: string;
  readonly newPartVersionId: string;
}

export interface UpgradePartReferenceResponse {
  readonly masterId: string;
  readonly previousVersionId: string;
  readonly newVersionId: string;
  readonly newVersionNumber: number;
  readonly draftUpdated: boolean;
  readonly draftRebaseRequired: boolean;
}

function parseRequest(body: Data): UpgradePartReferenceRequest {
  if (Object.keys(body).some((key) => !ALLOWED_KEYS.has(key))) {
    throw new UpgradeRefError(400, 'invalid_request', 'Unexpected fields in upgrade-part-reference request.');
  }
  const { masterId, expectedMasterVersionId, slot, partMaterialId, oldPartVersionId, newPartVersionId } = body;
  if (
    !safeKey(masterId) || !safeKey(expectedMasterVersionId) || !safeKey(partMaterialId) ||
    !safeKey(oldPartVersionId) || !safeKey(newPartVersionId) ||
    (slot !== 1 && slot !== 2 && slot !== 3 && slot !== 4)
  ) {
    throw new UpgradeRefError(400, 'invalid_request', 'Invalid upgrade-part-reference parameters.');
  }
  if (oldPartVersionId === newPartVersionId) {
    throw new UpgradeRefError(400, 'already_current', 'Target Part version is already pinned in this slot.');
  }
  return { masterId, expectedMasterVersionId, slot, partMaterialId, oldPartVersionId, newPartVersionId };
}

async function verifyTeacherAndRestore(read: FirebaseRtdbRestClient['readValue'], uid: string): Promise<void> {
  const [profile, restore] = await Promise.all([
    read(`users/${uid}`),
    read('system_flags/restore_in_progress'),
  ]);
  const user = record(profile);
  if (
    !['teacher', 'super_admin'].includes(String(user.role)) ||
    user.disabled === true || user.forceReauth === true ||
    ['blocked', 'disabled', 'inactive', 'suspended'].includes(String(user.status))
  ) {
    throw new UpgradeRefError(403, 'teacher_required', 'An active teacher account is required.');
  }
  if (restore === true || record(restore).active === true || record(restore).inProgress === true) {
    throw new ExternalAudioError('restore_in_progress');
  }
}

async function loadAndValidateUpgradeContext(
  read: FirebaseRtdbRestClient['readValue'],
  uid: string,
  input: UpgradePartReferenceRequest,
) {
  const [masterMetaRaw, prevVersionRaw, draftRaw, partMetaRaw, targetPartVerRaw, existingBridgeRaw] =
    await Promise.all([
      read(LISTENING_V2_PATHS.materialMetadata(input.masterId)),
      read(LISTENING_V2_PATHS.version(input.expectedMasterVersionId)),
      read(LISTENING_V2_PATHS.draft(input.masterId)),
      read(LISTENING_V2_PATHS.materialMetadata(input.partMaterialId)),
      read(LISTENING_V2_PATHS.version(input.newPartVersionId)),
      read(LISTENING_V2_PATHS.catalogBridge(input.masterId)),
    ]);

  const masterMeta = masterMetaRaw as ListeningV2MaterialMetadata | null;
  if (
    !masterMeta || masterMeta.ownerId !== uid || masterMeta.state !== 'published' ||
    (masterMeta.materialKind && masterMeta.materialKind !== 'listening-v2-full-test')
  ) {
    throw new UpgradeRefError(403, 'master_not_found', 'Published Listening full test is unavailable.');
  }
  if (
    masterMeta.latestVersionId !== input.expectedMasterVersionId ||
    typeof masterMeta.latestVersionNumber !== 'number' || masterMeta.latestVersionNumber < 1
  ) {
    throw new UpgradeRefError(409, 'master_version_conflict', 'Master test was updated by another change.', {
      latestVersionId: masterMeta.latestVersionId,
    });
  }

  const prevVersion = prevVersionRaw as ListeningV2PublishedVersionRecord | null;
  if (
    !prevVersion || prevVersion.versionId !== input.expectedMasterVersionId ||
    prevVersion.testId !== input.masterId || prevVersion.ownerId !== uid || !prevVersion.document
  ) {
    throw new UpgradeRefError(409, 'master_version_missing', 'Master latest version record is missing.');
  }
  const currentPin = prevVersion.partRefs?.find((ref) => ref.slot === input.slot);
  if (!currentPin || currentPin.partMaterialId !== input.partMaterialId || currentPin.versionId !== input.oldPartVersionId) {
    throw new UpgradeRefError(409, 'slot_pin_mismatch', 'Slot no longer pins the expected Part version.');
  }

  const partMeta = partMetaRaw as ListeningV2MaterialMetadata | null;
  const targetPartVer = targetPartVerRaw as ListeningV2PublishedVersionRecord | null;
  const isOwnedPart = partMeta?.ownerId === uid;
  const isPublicLatestPart = partMeta?.visibility === 'public' && partMeta?.latestVersionId === input.newPartVersionId;
  if (
    !partMeta || partMeta.materialKind !== 'listening-v2-part' || partMeta.state !== 'published' ||
    !targetPartVer || targetPartVer.materialKind !== 'listening-v2-part' ||
    targetPartVer.testId !== input.partMaterialId || targetPartVer.versionId !== input.newPartVersionId ||
    targetPartVer.ownerId !== partMeta.ownerId || (!isOwnedPart && !isPublicLatestPart)
  ) {
    throw new UpgradeRefError(403, 'part_not_authorized', 'Target Listening Part version is unavailable or not authorized.');
  }

  return {
    masterMeta,
    prevVersion,
    draft: draftRaw as ListeningV2DraftRecord | null,
    targetPartVer,
    existingBridge: existingBridgeRaw as Record<string, unknown> | null,
  };
}

function buildMetadataAndCatalogUpdates(input: {
  req: UpgradePartReferenceRequest;
  masterMeta: ListeningV2MaterialMetadata;
  publishedNextDoc: ListeningV2Document;
  nextPartRefs: readonly ListeningV2PartRef[];
  nextVersionId: string;
  nextVersionNumber: number;
  totalQuestions: number;
  visibility: ListeningV2Visibility;
  existingBridge: Record<string, unknown> | null;
  uid: string;
  now: number;
}): Data {
  const {
    req, masterMeta, publishedNextDoc, nextPartRefs, nextVersionId,
    nextVersionNumber, totalQuestions, visibility, existingBridge, uid, now,
  } = input;
  const everPublicVersionIds = mergeEverPublicVersionIds(masterMeta, nextVersionId, visibility);
  const nextMetadata: ListeningV2MaterialMetadata = stripUndefinedDeep({
    ...masterMeta,
    engine: LISTENING_V2_ENGINE,
    materialKind: 'listening-v2-full-test',
    partRefSummary: buildPartRefSummary(nextPartRefs),
    latestVersionId: nextVersionId,
    latestVersionNumber: nextVersionNumber,
    totalQuestions,
    durationMinutes: publishedNextDoc.durationMinutes,
    ...(everPublicVersionIds ? { everPublicVersionIds } : {}),
    updatedAt: now,
  });
  const catalogBridge: ListeningV2CatalogBridgeRecord = stripUndefinedDeep({
    id: req.masterId,
    engine: LISTENING_V2_ENGINE,
    skill: 'Listening',
    type: 'ielts',
    testType: 'IELTS',
    materialKind: 'listening-v2-full-test',
    title: publishedNextDoc.title,
    description: publishedNextDoc.description,
    difficulty: publishedNextDoc.difficulty,
    tags: publishedNextDoc.tags,
    duration: publishedNextDoc.durationMinutes,
    totalQuestions,
    questionCount: totalQuestions,
    listeningV2VersionId: nextVersionId,
    listeningV2VersionNumber: nextVersionNumber,
    ownerId: uid,
    createdBy: uid,
    visibility,
    isPublic: visibility === 'public',
    isPublished: true,
    updatedAt: now,
  });
  const nextSummary = createLegacyTestMaterialSummary(req.masterId, {
    ...catalogBridge,
    questionCount: totalQuestions,
    publishedSnapshotVersionId: nextVersionId,
    metadata: { tags: publishedNextDoc.tags },
  });
  const previousSummary =
    existingBridge && existingBridge.title && (existingBridge.ownerId || existingBridge.createdBy)
      ? createLegacyTestMaterialSummary(req.masterId, existingBridge)
      : null;

  return {
    [LISTENING_V2_PATHS.materialMetadata(req.masterId)]: nextMetadata,
    [LISTENING_V2_PATHS.catalogBridge(req.masterId)]: catalogBridge,
    ...buildMaterialSummaryUpdatePayload(nextSummary, previousSummary),
  };
}

async function buildUpgradeMasterUpdates(input: {
  req: UpgradePartReferenceRequest;
  ctx: Awaited<ReturnType<typeof loadAndValidateUpgradeContext>>;
  uid: string;
  now: number;
  read: FirebaseRtdbRestClient['readValue'];
  r2: ListeningAuthoringAssets;
}) {
  const { req, ctx, uid, now, read, r2 } = input;
  const { masterMeta, prevVersion, draft, targetPartVer, existingBridge } = ctx;
  const nextVersionNumber = masterMeta.latestVersionNumber! + 1;
  const nextVersionId = `${req.masterId}_upgrade_v${nextVersionNumber}`;
  const targetPartDoc = hydrateListeningV2Document(targetPartVer.document);
  const newPin = {
    partMaterialId: req.partMaterialId,
    versionId: req.newPartVersionId,
    versionNumber: targetPartVer.versionNumber,
  };
  const composedWithPins = insertLibraryPartIntoSlot(
    hydrateListeningV2Document(prevVersion.document), req.slot, targetPartDoc, newPin,
  );
  const publishedNextDoc: ListeningV2Document = {
    ...composedWithPins,
    parts: composedWithPins.parts.map(({ libraryPin: _pin, ...part }) => part) as unknown as ListeningV2Document['parts'],
  };
  const blockers = [
    ...validateListeningV2Document(publishedNextDoc).blockers,
    ...validateListeningV2CrossPartAssembly(publishedNextDoc).filter((issue) => issue.severity === 'publish-blocker'),
  ];
  if (blockers.length > 0) throw new ListeningV2PublishBlockedError(blockers);

  const nextPartRefs: ListeningV2PartRef[] = (prevVersion.partRefs ?? []).map((ref) =>
    ref.slot === req.slot
      ? { slot: req.slot, partMaterialId: req.partMaterialId, versionId: req.newPartVersionId }
      : ref,
  );
  const visibility: ListeningV2Visibility = masterMeta.visibility === 'public' ? 'public' : 'private';
  const { version: nextVersion, mediaUpdates } = await retainUpgradedMasterAudio({
    nextVersion: stripUndefinedDeep({
      versionId: nextVersionId,
      versionNumber: nextVersionNumber,
      testId: req.masterId,
      ownerId: uid,
      publishedAt: now,
      document: publishedNextDoc,
      materialKind: 'listening-v2-full-test',
      partRefs: nextPartRefs,
      publishedVisibility: visibility,
    }),
    prevMasterVersion: prevVersion,
    uid,
    read,
    r2,
    nextPartRefs,
  });
  const projection = stripUndefinedDeep(
    buildListeningV2StudentProjection(publishedNextDoc, {
      testId: req.masterId,
      versionId: nextVersionId,
      materialKind: 'listening-v2-full-test',
      includeTranscript: false,
    }),
  );
  const versionIndexEntry: ListeningV2VersionIndexEntry = stripUndefinedDeep({
    versionId: nextVersionId, versionNumber: nextVersionNumber, testId: req.masterId, ownerId: uid, publishedAt: now,
  });
  const draftClean = isListeningV2MasterDraftClean({
    masterId: req.masterId,
    expectedMasterVersionId: req.expectedMasterVersionId,
    latestVersionNumber: masterMeta.latestVersionNumber!,
    publishedVersion: prevVersion,
    draft,
  });
  const updates: Data = {
    [LISTENING_V2_PATHS.version(nextVersionId)]: nextVersion,
    [LISTENING_V2_PATHS.versionIndexEntry(req.masterId, nextVersionId)]: versionIndexEntry,
    [LISTENING_V2_PATHS.studentProjection(nextVersionId)]: projection,
    ...buildMetadataAndCatalogUpdates({
      req, masterMeta, publishedNextDoc, nextPartRefs, nextVersionId, nextVersionNumber,
      totalQuestions: projection.totalQuestions, visibility, existingBridge, uid, now,
    }),
    ...mediaUpdates,
  };
  let draftRev: number | undefined;
  if (draftClean && draft) {
    draftRev = draft.revision;
    updates[LISTENING_V2_PATHS.draft(req.masterId)] = stripUndefinedDeep({
      ...draft,
      document: insertLibraryPartIntoSlot(hydrateListeningV2Document(draft.document), req.slot, targetPartDoc, newPin),
      revision: draft.revision + 1,
      publishedVersionId: nextVersionId,
      publishedVersionNumber: nextVersionNumber,
      updatedAt: now,
    });
  }
  const claim: Omit<ListeningV2TeacherClaim, 'until'> = {
    op: 'upgrade_ref',
    id: req.masterId,
    fromVer: req.expectedMasterVersionId,
    toVer: nextVersionId,
    ...(draftRev !== undefined ? { draftRev } : {}),
  };
  const result: UpgradePartReferenceResponse = {
    masterId: req.masterId,
    previousVersionId: req.expectedMasterVersionId,
    newVersionId: nextVersionId,
    newVersionNumber: nextVersionNumber,
    draftUpdated: draftClean,
    draftRebaseRequired: Boolean(draft) && !draftClean,
  };
  return { updates, claim, result };
}

export function createListeningV2UpgradePartRefWorkerHandler(deps?: {
  read?: FirebaseRtdbRestClient['readValue'];
  commit?: (updates: Data, claim: Omit<ListeningV2TeacherClaim, 'until'>) => Promise<void>;
  fetchImpl?: typeof fetch;
}) {
  return async ({ request, env, uid, now }: { request: Request; env: Env; uid: string; now?: number | (() => number) }) => {
    try {
      const timestamp = typeof now === 'function' ? now() : (typeof now === 'number' ? now : Date.now());
      if (!safeKey(uid)) throw new UpgradeRefError(403, 'teacher_required', 'Invalid user.');
      const req = parseRequest(record(await readJson(request, 2048, 'invalid_request')));
      const fetchImpl = deps?.fetchImpl ?? fetch;
      const rtdb = new FirebaseRtdbRestClient({ env, fetchImpl });
      const read = deps?.read ?? rtdb.readValue.bind(rtdb);
      await verifyTeacherAndRestore(read, uid);

      const ctx = await loadAndValidateUpgradeContext(read, uid, req);
      const r2 = new ListeningAuthoringAssets({ rtdb, bucket: env.LISTENING_AUDIO_BUCKET, now: () => timestamp });
      const { updates, claim, result } = await buildUpgradeMasterUpdates({ req, ctx, uid, now: timestamp, read, r2 });

      if (deps?.commit) {
        await deps.commit(updates, claim);
      } else {
        const token = await mintListeningV2TeacherClaimToken(env, uid, claim, fetchImpl);
        const client = new FirebaseRtdbRestClient({
          env, fetchImpl, firebaseAuthToken: true, getFirebaseAuthToken: async () => token,
        });
        await client.patchMultiLocation(Object.entries(updates).map(([path, value]) => ({ path, value })));
      }
      return { status: 200, payload: { ok: true, result } };
    } catch (error) {
      if (error instanceof ListeningV2PublishBlockedError) {
        return { status: 422, payload: { error: 'publish_blocked', message: error.message } };
      }
      if (error instanceof UpgradeRefError) {
        return { status: error.status, payload: { error: error.code, message: error.message, ...(error.extra ?? {}) } };
      }
      if (error instanceof ExternalAudioError) {
        return { status: error.status, payload: { error: error.code, message: error.message } };
      }
      if (error instanceof Error && /firebase_rtdb_multi_location_patch_failed:40[13]/u.test(error.message)) {
        return { status: 409, payload: { error: 'upgrade_conflict', message: 'Master or draft changed concurrently.' } };
      }
      console.error('listening_v2_upgrade_ref_failed', error instanceof Error ? `${error.name}:${error.message}` : 'unknown');
      return { status: 503, payload: { error: 'upgrade_failed' } };
    }
  };
}
