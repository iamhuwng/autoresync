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
  | 'stale-draft-pin';

export interface ListeningV2SlotDiagnostic {
  readonly slot: ListeningV2PartNumber;
  readonly partMaterialId: string;
  readonly pinnedVersionId: string;
  readonly state: ListeningV2SlotDiagnosticState;
  readonly title: string;
  readonly isOwned: boolean;
  readonly playable: boolean;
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

async function diagnoseSingleSlot(input: {
  slot: ListeningV2PartNumber;
  partMaterialId: string;
  pinnedVersionId: string;
  partAudioAssetId?: string;
  isExternalB2: boolean;
  hasDraftPin: boolean;
  ownerId: string;
  readers: SlotDiagnosticsReaders;
}): Promise<ListeningV2SlotDiagnostic | null> {
  const { slot, partMaterialId, pinnedVersionId, partAudioAssetId, isExternalB2, ownerId, readers } = input;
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
  // RTDB rules restrict direct client reads of foreign media_assets/versions; for owned Parts, permission denial means missing.
  const foreignVersionRetained = !isOwned && versionRes.denied;
  const foreignProjectionRetained = !isOwned && projectionRes.denied;
  const foreignMediaRetained = !isOwned && mediaRes.denied;
  const audioOk = !partAudioAssetId || foreignMediaRetained || isAssetAvailable(mediaRes.value, isExternalB2);
  const playable = Boolean((version || foreignVersionRetained) && (projection || foreignProjectionRetained) && audioOk);

  if (metaRes.denied) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'inaccessible', title, isOwned: false, playable,
      message: 'Pinned foreign Part is now private or inaccessible (retained snapshot remains playable if unchanged).',
    };
  }
  if (!meta) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'missing', title, isOwned: false, playable,
      message: 'Pinned Listening Part metadata is missing from the library.',
    };
  }
  if (!version && !foreignVersionRetained) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'missing-version', title, isOwned, playable: false,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: 'Pinned Listening Part version snapshot is missing.',
    };
  }
  if (!projection && !foreignProjectionRetained) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'missing-projection', title, isOwned, playable: false,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: 'Pinned Listening Part is missing its student-safe runtime projection.',
    };
  }
  if (!audioOk) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'audio-unavailable', title, isOwned, playable: false,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: isExternalB2
        ? 'External B2 audio for this pinned Part is unavailable or revoked.'
        : 'Audio asset for this pinned Part is unavailable.',
    };
  }
  if (meta.state === 'archived') {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'archived', title, isOwned, playable,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: isOwned
        ? 'Pinned Part is archived in your library (playable via pinned snapshot). Restore or replace it.'
        : 'Pinned Part was archived by its author (playable via pinned snapshot).',
    };
  }
  if (!isOwned && meta.visibility !== 'public') {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'inaccessible', title, isOwned: false, playable,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: 'Pinned foreign Part is now private (retained snapshot remains playable if unchanged).',
    };
  }
  if (meta.state === 'published' && meta.latestVersionId && meta.latestVersionId !== pinnedVersionId) {
    return {
      slot, partMaterialId, pinnedVersionId, state: 'stale-draft-pin', title, isOwned, playable,
      latestVersionId: meta.latestVersionId, latestVersionNumber: meta.latestVersionNumber,
      message: `Newer version available (v${meta.latestVersionNumber ?? ''}) for "${title}".`,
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
    return diagnoseSingleSlot({
      slot: part.partNumber,
      partMaterialId,
      pinnedVersionId,
      partAudioAssetId,
      isExternalB2: Boolean(extAssetId),
      hasDraftPin: Boolean(part.libraryPin),
      ownerId,
      readers,
    });
  }));
  return results
    .filter((item): item is ListeningV2SlotDiagnostic => item !== null)
    .sort((a, b) => a.slot - b.slot);
}
