import { get, ref } from 'firebase/database';
import { database } from '../firebase';
import type { ListeningV2Document, ListeningV2PartNumber } from '../../types/listeningV2.types';
import type { ListeningV2PartRef } from './listeningV2PartPackages.service';
import type { ListeningV2MaterialMetadata, ListeningV2PublishedVersionRecord } from './listeningV2Publish.types';
import type { ListeningV2StudentProjection } from './listeningV2Projection.service';

export type ListeningV2SlotDiagnosticState =
  | 'archived'
  | 'missing'
  | 'inaccessible'
  | 'missing-version'
  | 'missing-projection'
  | 'audio-unavailable'
  | 'unverified'
  | 'stale-draft-pin';

export interface ListeningV2SlotDiagnostic {
  readonly slot: ListeningV2PartNumber;
  readonly partMaterialId: string;
  readonly pinnedVersionId: string;
  readonly state: ListeningV2SlotDiagnosticState;
  readonly title: string;
  readonly isOwned: boolean;
  readonly playable: boolean;
  readonly isArchived?: boolean;
  readonly canVerifyOnPublish?: boolean;
  readonly latestVersionId?: string;
  readonly latestVersionNumber?: number;
  readonly message: string;
}

export interface SlotDiagnosticsReaders {
  readonly readMetadata: (partMaterialId: string) => Promise<ListeningV2MaterialMetadata | null>;
  readonly readVersion: (versionId: string) => Promise<ListeningV2PublishedVersionRecord | null>;
  readonly readProjection: (versionId: string) => Promise<ListeningV2StudentProjection | null>;
  readonly readMediaAsset: (assetId: string) => Promise<Record<string, unknown> | null>;
}

const defaultReaders: SlotDiagnosticsReaders = {
  async readMetadata(partMaterialId) {
    const snap = await get(ref(database, `listening_v2/material_metadata/${partMaterialId}`));
    return snap.exists() ? (snap.val() as ListeningV2MaterialMetadata) : null;
  },
  async readVersion(versionId) {
    const snap = await get(ref(database, `listening_v2/versions/${versionId}`));
    return snap.exists() ? (snap.val() as ListeningV2PublishedVersionRecord) : null;
  },
  async readProjection(versionId) {
    const snap = await get(ref(database, `listening_v2/projections/student_safe/${versionId}`));
    return snap.exists() ? (snap.val() as ListeningV2StudentProjection) : null;
  },
  async readMediaAsset(assetId) {
    const snap = await get(ref(database, `media_assets/${assetId}`));
    return snap.exists() ? (snap.val() as Record<string, unknown>) : null;
  },
};

function isAssetAvailable(asset: Record<string, unknown> | null, isExternalB2: boolean): boolean {
  if (!asset) return false;
  if (asset.state !== 'committed' || asset.replacement) return false;
  if (isExternalB2 && (asset.storageProvider !== 'b2' || asset.revoked === true || asset.connectionRevoked === true)) {
    return false;
  }
  return true;
}

function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const msg = String((error as { code?: unknown; message?: unknown }).code ?? (error as { message?: unknown }).message ?? '');
  return /permission[_ -]?denied/iu.test(msg);
}

async function safeRead<T>(fn: () => Promise<T | null>): Promise<{ value: T | null; denied: boolean }> {
  try {
    return { value: await fn(), denied: false };
  } catch (err) {
    return { value: null, denied: isPermissionDeniedError(err) };
  }
}

export async function diagnoseListeningV2PartReference(input: {
  slot: ListeningV2PartNumber;
  partMaterialId: string;
  pinnedVersionId: string;
  partAudioAssetId?: string;
  isExternalB2: boolean;
  retainedByMaster?: boolean;
  ownerId: string;
  readers?: SlotDiagnosticsReaders;
}): Promise<ListeningV2SlotDiagnostic | null> {
  const {
    slot, partMaterialId, pinnedVersionId, partAudioAssetId, isExternalB2, ownerId,
    readers = defaultReaders, retainedByMaster = false,
  } = input;
  const [metaRes, versionRes, projectionRes, mediaRes] = await Promise.all([
    safeRead(() => readers.readMetadata(partMaterialId)),
    safeRead(() => readers.readVersion(pinnedVersionId)),
    safeRead(() => readers.readProjection(pinnedVersionId)),
    partAudioAssetId
      ? safeRead(() => readers.readMediaAsset(partAudioAssetId))
      : Promise.resolve({ value: null, denied: false }),
  ]);

  const meta = metaRes.value;
  const version = versionRes.value;
  const projection = projectionRes.value;
  const title = meta?.title || version?.document?.title || `Part ${slot}`;
  const isOwned = Boolean(meta && meta.ownerId === ownerId);
  const audioOk = !partAudioAssetId || isAssetAvailable(mediaRes.value, isExternalB2);
  const playable = Boolean(version && projection && audioOk);
  const publicLatest = meta?.state === 'published' && meta.visibility === 'public' && meta.latestVersionId === pinnedVersionId;
  const canVerifyOnPublish = !isOwned && (retainedByMaster || publicLatest) &&
    Boolean(version || (retainedByMaster && versionRes.denied)) &&
    Boolean(projection || (retainedByMaster && projectionRes.denied)) &&
    (audioOk || mediaRes.denied);
  const lifecycle = { isArchived: meta?.state === 'archived', canVerifyOnPublish };

  if (metaRes.denied) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'inaccessible', title, isOwned: false, playable,
      ...lifecycle,
      message: 'The source Part is private, archived, or unavailable. Publishing verifies any retained pin.',
    };
  }
  if (!meta) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'missing', title, isOwned: false, playable,
      message: 'Pinned Listening Part metadata is missing from the library.',
    };
  }
  if (!version && !(retainedByMaster && versionRes.denied && !isOwned)) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'missing-version', title, isOwned, playable: false, ...lifecycle,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: 'Pinned Listening Part version snapshot is missing.',
    };
  }
  if (!projection && !(retainedByMaster && projectionRes.denied && !isOwned)) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'missing-projection', title, isOwned, playable: false, ...lifecycle,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: 'Pinned Listening Part is missing its student-safe runtime projection.',
    };
  }
  if (!audioOk && !canVerifyOnPublish) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'audio-unavailable', title, isOwned, playable: false, ...lifecycle,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: isExternalB2
        ? 'External B2 audio for this pinned Part is unavailable or revoked.'
        : 'Audio asset for this pinned Part is unavailable.',
    };
  }
  if (meta.state === 'archived') {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'archived', title, isOwned, playable, ...lifecycle,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: isOwned
        ? 'Pinned Part is archived in your library (playable via pinned snapshot). Restore or replace it.'
        : 'Pinned Part was archived by its author (playable via pinned snapshot).',
    };
  }
  if (!isOwned && meta.visibility !== 'public') {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'inaccessible', title, isOwned: false, playable, ...lifecycle,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: 'The source Part is private. Publishing verifies any retained pin.',
    };
  }
  if (meta.state === 'published' && meta.latestVersionId && meta.latestVersionId !== pinnedVersionId) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'stale-draft-pin', title, isOwned, playable, ...lifecycle,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: `Newer version available (v${meta.latestVersionNumber ?? ''}) for "${title}".`,
    };
  }
  if (!playable) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'unverified', title, isOwned, playable, ...lifecycle,
      message: 'Audio access could not be verified. Publishing checks the pinned audio.',
    };
  }
  return null;
}

export async function diagnoseListeningV2StudioSlots(input: {
  readonly doc: ListeningV2Document;
  readonly ownerId: string;
  readonly initialPartRefs?: readonly ListeningV2PartRef[];
  readonly readers?: SlotDiagnosticsReaders;
}): Promise<readonly ListeningV2SlotDiagnostic[]> {
  const { doc, ownerId, initialPartRefs, readers = defaultReaders } = input;
  const results = await Promise.all(doc.parts.map(async (part) => {
    const refPin = initialPartRefs?.find((entry) => entry.slot === part.partNumber);
    const partMaterialId = part.libraryPin?.partMaterialId ?? refPin?.partMaterialId;
    const pinnedVersionId = part.libraryPin?.versionId ?? refPin?.versionId;
    if (!partMaterialId || !pinnedVersionId) return null;
    const extAssetId = part.audio?.externalAudio?.assetId;
    const partAudioAssetId = extAssetId ?? part.audio?.assetId;
    return diagnoseListeningV2PartReference({
      slot: part.partNumber,
      partMaterialId,
      pinnedVersionId,
      partAudioAssetId,
      isExternalB2: Boolean(extAssetId),
      retainedByMaster: Boolean(refPin && refPin.partMaterialId === partMaterialId && refPin.versionId === pinnedVersionId),
      ownerId,
      readers,
    });
  }));
  return results
    .filter((item): item is ListeningV2SlotDiagnostic => item !== null)
    .sort((a, b) => a.slot - b.slot);
}
