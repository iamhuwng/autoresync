import {
  LISTENING_V2_PATHS,
  stripUndefinedDeep,
  type ListeningV2DraftRecord,
  type ListeningV2PublishedVersionRecord,
} from '../../../src/services/listening-v2/listeningV2Publish.service.ts';
import { hydrateListeningV2Document } from '../../../src/services/listening-v2/listeningV2Hydration.ts';
import {
  cleanAuthoredListeningPartSubtitle,
  extractListeningV2PartPackage,
  listeningV2PartContentFingerprint,
  type ListeningV2PartRef,
} from '../../../src/services/listening-v2/listeningV2PartPackages.service.ts';
import type { ListeningV2Document, ListeningV2PartNumber } from '../../../src/types/listeningV2.types.ts';
import { record } from './external-audio/protocol.ts';
import { assertListeningPhysicalAsset } from './listening-authoring/audio-replacement.ts';
import { ListeningAuthoringAssets } from './listening-authoring/assets.ts';
import type { FirebaseRtdbRestClient } from './listening-authoring/rtdb.ts';

export type Data = Record<string, unknown>;

export const safeKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= 200 &&
  /^(?:[A-Za-z0-9_-]|%[0-9A-F]{2})+$/u.test(value) &&
  !['__proto__', 'constructor', 'prototype'].includes(value);

export class UpgradeRefError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra?: Data,
  ) {
    super(message);
  }
}

function encodeDerivedPartSourceKey(partId: string): string {
  return encodeURIComponent(partId).replace(/[.!~*'()_]/gu, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

function tagsEqual(left: readonly string[] | undefined, right: readonly string[] | undefined): boolean {
  const a = left ?? [];
  const b = right ?? [];
  return a.length === b.length && a.every((item, idx) => item === b[idx]);
}

function wrapperFieldsMatch(draftDoc: ListeningV2Document, publishedDoc: ListeningV2Document): boolean {
  return (
    draftDoc.title === publishedDoc.title &&
    draftDoc.description === publishedDoc.description &&
    draftDoc.difficulty === publishedDoc.difficulty &&
    draftDoc.durationMinutes === publishedDoc.durationMinutes &&
    (draftDoc.targetBand ?? undefined) === (publishedDoc.targetBand ?? undefined) &&
    tagsEqual(draftDoc.tags, publishedDoc.tags)
  );
}

/**
 * Exact Draft Cleanliness Check (§3.3):
 * 1. `draft.publishedVersionId === expectedMasterVersionId` & `publishedVersionNumber === latestVersionNumber`
 * 2. All wrapper fields (`title`, `description`, `difficulty`, `tags`, `targetBand`, `durationMinutes`) match
 * 3. For each slot 1..4, `extractListeningV2PartPackage` + `listeningV2PartContentFingerprint` matches
 * 4. Derived slots allow absent or matching `libraryPin`; external/Library slots MUST carry exact matching `libraryPin`.
 */
export function isListeningV2MasterDraftClean(input: {
  readonly masterId: string;
  readonly expectedMasterVersionId: string;
  readonly latestVersionNumber: number;
  readonly publishedVersion: ListeningV2PublishedVersionRecord;
  readonly draft: ListeningV2DraftRecord | null;
}): boolean {
  const { masterId, expectedMasterVersionId, latestVersionNumber, publishedVersion, draft } = input;
  if (!draft || !draft.document) return false;
  if (draft.publishedVersionId !== expectedMasterVersionId) return false;
  if (draft.publishedVersionNumber !== latestVersionNumber) return false;
  if (typeof draft.revision !== 'number' || !Number.isSafeInteger(draft.revision) || draft.revision < 1) {
    return false;
  }

  const draftDoc = hydrateListeningV2Document(draft.document);
  const publishedDoc = hydrateListeningV2Document(publishedVersion.document);
  if (!wrapperFieldsMatch(draftDoc, publishedDoc)) return false;

  const refBySlot = new Map<ListeningV2PartNumber, ListeningV2PartRef>(
    (publishedVersion.partRefs ?? []).map((ref) => [ref.slot, ref]),
  );

  for (const slot of [1, 2, 3, 4] as const) {
    const draftPart = draftDoc.parts[slot - 1];
    const pubPart = publishedDoc.parts[slot - 1];
    if (!draftPart || !pubPart) return false;
    const pubRef = refBySlot.get(slot);
    if (!pubRef) {
      const hasAudio = Boolean(draftPart.audio?.audioUrl?.trim() || draftPart.audio?.assetId || draftPart.audio?.externalAudio);
      const hasTranscript = Array.isArray(draftPart.transcript) && draftPart.transcript.length > 0;
      const subtitleChanged =
        cleanAuthoredListeningPartSubtitle(draftPart.title) !== cleanAuthoredListeningPartSubtitle(pubPart.title);
      if (draftPart.taskGroupIds.length > 0 || pubPart.taskGroupIds.length > 0 || draftPart.libraryPin || hasAudio || hasTranscript || subtitleChanged) {
        return false;
      }
      continue;
    }
    if (draftPart.taskGroupIds.length === 0 || pubPart.taskGroupIds.length === 0) return false;
    const draftFp = listeningV2PartContentFingerprint(
      extractListeningV2PartPackage(draftDoc, draftPart, pubRef.partMaterialId),
    );
    const pubFp = listeningV2PartContentFingerprint(
      extractListeningV2PartPackage(publishedDoc, pubPart, pubRef.partMaterialId),
    );
    if (draftFp !== pubFp) return false;

    const derivedId = `${masterId}_part_${encodeDerivedPartSourceKey(draftPart.partId)}`;
    const isDerived = pubRef.partMaterialId === derivedId;
    const pin = draftPart.libraryPin;
    if (isDerived) {
      if (pin && (pin.partMaterialId !== pubRef.partMaterialId || pin.versionId !== pubRef.versionId)) return false;
    } else if (!pin || pin.partMaterialId !== pubRef.partMaterialId || pin.versionId !== pubRef.versionId) {
      return false;
    }
  }
  return true;
}

async function resolveForeignPinVersionId(input: {
  slotRef: ListeningV2PartRef | undefined;
  assetId: string;
  old: Data;
  refs: Data;
  prevAssetIds: Data;
  prevMasterVersionId: string;
  read: FirebaseRtdbRestClient['readValue'];
}): Promise<string | undefined> {
  const { slotRef, assetId, old, refs, prevAssetIds, prevMasterVersionId, read } = input;
  if (slotRef && refs[slotRef.versionId] === true) {
    const [pinMetaRaw, pinVerRaw] = await Promise.all([
      read(LISTENING_V2_PATHS.materialMetadata(slotRef.partMaterialId)),
      read(LISTENING_V2_PATHS.version(slotRef.versionId)),
    ]);
    const pinMeta = record(pinMetaRaw);
    const pinVer = record(pinVerRaw);
    if (
      pinMeta.materialKind === 'listening-v2-part' &&
      pinMeta.visibility === 'public' &&
      pinMeta.state === 'published' &&
      pinMeta.latestVersionId === slotRef.versionId &&
      pinVer.materialKind === 'listening-v2-part' &&
      pinVer.testId === slotRef.partMaterialId &&
      pinVer.ownerId === old.ownerId
    ) {
      return slotRef.versionId;
    }
  }
  if (prevAssetIds[assetId] === true && refs[prevMasterVersionId] === true) {
    return prevMasterVersionId;
  }
  return undefined;
}

export async function retainUpgradedMasterAudio(input: {
  nextVersion: ListeningV2PublishedVersionRecord;
  prevMasterVersion: ListeningV2PublishedVersionRecord;
  uid: string;
  read: FirebaseRtdbRestClient['readValue'];
  r2: ListeningAuthoringAssets;
  nextPartRefs: readonly ListeningV2PartRef[];
}): Promise<{ version: ListeningV2PublishedVersionRecord; mediaUpdates: Data }> {
  const { nextVersion, prevMasterVersion, uid, read, r2, nextPartRefs } = input;
  const mediaUpdates: Data = {};
  const assetIds: Record<string, true> = {};
  const partAssetPins: Record<string, string> = {};
  const assetCache = new Map<string, Promise<Data>>();
  const r2Verified = new Map<string, Promise<void>>();
  const readAsset = (id: string) => {
    const cached = assetCache.get(id) ?? read(`media_assets/${id}`).then(record);
    assetCache.set(id, cached);
    return cached;
  };
  const prevAssetIds = record(prevMasterVersion.assetIds);

  for (const part of nextVersion.document.parts) {
    const audio = part.audio;
    const assetId = audio?.externalAudio?.assetId ?? audio?.assetId;
    if (!audio || (!audio.externalAudio && !assetId)) continue;
    if (!safeKey(assetId) || (audio.assetId && audio.assetId !== assetId)) {
      throw new UpgradeRefError(422, 'audio_unavailable', `Part ${part.partNumber} has an invalid audio asset reference.`);
    }
    const old = await readAsset(assetId);
    if (!Object.keys(old).length) {
      throw new UpgradeRefError(422, 'audio_unavailable', `Part ${part.partNumber} audio asset is missing.`);
    }
    const refs = record(record(old.references).versions);
    const isForeign = old.ownerId !== uid;
    let foreignPinVersionId: string | undefined;
    if (isForeign) {
      foreignPinVersionId = await resolveForeignPinVersionId({
        slotRef: nextPartRefs.find((r) => r.slot === part.partNumber),
        assetId,
        old,
        refs,
        prevAssetIds,
        prevMasterVersionId: prevMasterVersion.versionId,
        read,
      });
      if (!foreignPinVersionId) {
        throw new UpgradeRefError(
          403,
          'foreign_part_audio_not_allowed',
          'Cross-owner audio requires a published public Library Part or prior Master carry-forward.',
        );
      }
    }
    const assetOwnerId = isForeign ? String(old.ownerId) : uid;
    if (audio.externalAudio) {
      if (
        audio.externalAudio.scope !== 'section' || audio.audioUrl || audio.streamUrl ||
        old.ownerId !== assetOwnerId || old.canonicalAssetId !== assetId ||
        old.storageProvider !== 'b2' || old.state !== 'committed' || old.replacement
      ) {
        throw new UpgradeRefError(422, 'audio_unavailable', `Part ${part.partNumber} external audio asset is unavailable.`);
      }
    } else {
      assertListeningPhysicalAsset(old, assetId, assetOwnerId);
      if (old.replacement || audio.audioUrl !== old.publicUrl) {
        throw new UpgradeRefError(422, 'audio_unavailable', `Part ${part.partNumber} audio asset is unavailable.`);
      }
      const verified = r2Verified.get(assetId) ?? r2.verifyCommittedAudio(old);
      r2Verified.set(assetId, verified);
      await verified;
    }
    assetIds[assetId] = true;
    if (isForeign && foreignPinVersionId) partAssetPins[assetId] = foreignPinVersionId;
    if (refs[nextVersion.versionId] !== true) {
      mediaUpdates[`media_assets/${assetId}/references/versions/${nextVersion.versionId}`] = true;
    }
  }

  return {
    version: stripUndefinedDeep({
      ...nextVersion,
      ...(Object.keys(assetIds).length > 0 ? { assetIds } : {}),
      ...(Object.keys(partAssetPins).length > 0 ? { partAssetPins } : {}),
    }),
    mediaUpdates,
  };
}
