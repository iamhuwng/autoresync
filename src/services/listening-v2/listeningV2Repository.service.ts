import {
  equalTo,
  get,
  orderByChild,
  query,
  ref,
  runTransaction as firebaseRunTransaction,
  set,
  update,
} from 'firebase/database';
// @ts-ignore - JS firebase entry
import { database } from '../firebase';
import { isRestoreInProgress } from '../restoreGuard';
import { getAuth } from 'firebase/auth';
import { LISTENING_V2_ENGINE } from '../../types/listeningV2Taxonomy';
import type { ListeningV2Document } from '../../types/listeningV2.types';
import { deriveListeningV2Numbers } from './listeningV2Numbering.service';
import { hydrateListeningV2Document } from './listeningV2Hydration';
import { createLegacyTestMaterialSummary } from '../materialCatalog/legacyTestMaterialSummary.service';
import { createListeningV2PartSummary } from '../materialCatalog/listeningV2PartSummary.service';
import {
  buildMaterialSummaryUpdatePayload,
  getMaterialSummaryRecordPath,
  type MaterialSummary,
} from '../materialCatalog/materialSummaryPort.service';
import {
  LISTENING_V2_PATHS,
  ListeningV2PartRevisionConflictError,
  ListeningV2RestoreInProgressError,
  ListeningV2RevisionConflictError,
  getListeningV2Draft as readDraft,
  getListeningV2MaterialMetadata as readMetadata,
  getListeningV2PublishedVersion as readVersion,
  getListeningV2StudentProjection as readProjection,
  publishListeningV2FromStore,
  stripUndefinedDeep,
  type ListeningV2DraftRecord,
  type ListeningV2MaterialMetadata,
  type ListeningV2RtdbAdapter,
  type ListeningV2VersionIndexEntry,
  type ListeningV2Visibility,
  type PublishListeningV2DraftInput,
  type PublishListeningV2Result,
} from './listeningV2Publish.service';
import {
  archiveListeningV2PartInStore,
  openOrCreateListeningV2PartDraftFromStore,
  publishListeningV2PartFromStore,
  resyncListeningV2PartDraftInStore,
} from './listeningV2PartLifecycle.service';
export * from './listeningV2Publish.service';
export { publishListeningV2PartFromStore } from './listeningV2PartLifecycle.service';

const defaultRtdbAdapter: ListeningV2RtdbAdapter = {
  async read<T>(path: string): Promise<T | null> {
    const snap = await get(ref(database, path));
    return snap.exists() ? (snap.val() as T) : null;
  },
  async queryByChildEqual<T>(
    path: string,
    childKey: string,
    value: string | boolean,
  ): Promise<Record<string, T> | null> {
    const q = query(ref(database, path), orderByChild(childKey), equalTo(value));
    const snap = await get(q);
    return snap.exists() ? (snap.val() as Record<string, T>) : null;
  },
  async write(path: string, value: unknown): Promise<void> {
    await set(ref(database, path), value);
  },
  async patch(updates: Record<string, unknown>): Promise<void> {
    await update(ref(database), updates);
  },
  async runTransaction<T>(
    path: string,
    updater: (current: T | null) => T | undefined,
  ): Promise<{ committed: boolean; snapshot: T | null }> {
    const result = await firebaseRunTransaction(ref(database, path), (current) =>
      updater((current as T | null) ?? null),
    );
    return {
      committed: result.committed,
      snapshot: result.snapshot.exists() ? (result.snapshot.val() as T) : null,
    };
  },
};

function generateId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${random}`;
}

async function assertNotRestoring(): Promise<void> {
  if (await isRestoreInProgress()) {
    throw new ListeningV2RestoreInProgressError();
  }
}

export interface CreateListeningV2DraftInput {
  readonly testId?: string;
  readonly ownerId: string;
  readonly document: ListeningV2Document;
  readonly visibility?: ListeningV2Visibility;
  readonly compositionMode?: ListeningV2DraftRecord['compositionMode'];
  readonly adapter?: ListeningV2RtdbAdapter;
}

export async function createListeningV2Draft(
  input: CreateListeningV2DraftInput,
): Promise<ListeningV2DraftRecord> {
  await assertNotRestoring();
  const adapter = input.adapter ?? defaultRtdbAdapter;
  const now = Date.now();
  const testId = input.testId ?? generateId('lisv2_test');
  const numbering = deriveListeningV2Numbers(input.document);

  const draft: ListeningV2DraftRecord = stripUndefinedDeep({
    testId,
    ownerId: input.ownerId,
    revision: 1,
    document: input.document,
    updatedAt: now,
    compositionMode: input.compositionMode,
  });

  const metadata: ListeningV2MaterialMetadata = stripUndefinedDeep({
    engine: LISTENING_V2_ENGINE,
    testId,
    ownerId: input.ownerId,
    title: input.document.title,
    description: input.document.description,
    difficulty: input.document.difficulty,
    tags: input.document.tags,
    visibility: input.visibility ?? 'private',
    state: 'draft',
    materialKind: input.compositionMode === 'collection' ? 'listening-v2-full-test' : 'listening-v2-draft',
    draftRevision: 1,
    totalQuestions: numbering.totalQuestions,
    durationMinutes: input.document.durationMinutes,
    updatedAt: now,
  });

  await adapter.patch({
    [LISTENING_V2_PATHS.draft(testId)]: draft,
    [LISTENING_V2_PATHS.materialMetadata(testId)]: metadata,
  });

  return draft;
}

export interface SaveListeningV2DraftInput {
  readonly testId: string;
  readonly ownerId: string;
  readonly expectedRevision: number;
  readonly document: ListeningV2Document;
  readonly compositionMode?: ListeningV2DraftRecord['compositionMode'];
  readonly pendingVisibility?: ListeningV2Visibility;
  readonly adapter?: ListeningV2RtdbAdapter;
}

export async function saveListeningV2Draft(
  input: SaveListeningV2DraftInput,
): Promise<ListeningV2DraftRecord> {
  await assertNotRestoring();
  const adapter = input.adapter ?? defaultRtdbAdapter;
  const now = Date.now();
  const numbering = deriveListeningV2Numbers(input.document);

  let savedDraft: ListeningV2DraftRecord | null = null;

  if (adapter.runTransaction) {
    const initialDraft = await adapter.read<ListeningV2DraftRecord>(LISTENING_V2_PATHS.draft(input.testId));
    if (!initialDraft || initialDraft.ownerId !== input.ownerId) {
      throw new Error('Listening V2 draft is unavailable.');
    }
    const tx = await adapter.runTransaction<ListeningV2DraftRecord>(
      LISTENING_V2_PATHS.draft(input.testId),
      (cached) => {
        const current = cached ?? initialDraft;
        if (current.ownerId !== input.ownerId || current.revision !== input.expectedRevision) {
          return undefined; // abort transaction on revision mismatch
        }
        return stripUndefinedDeep({
          ...current,
          revision: current.revision + 1,
          document: input.document,
          updatedAt: now,
          compositionMode: input.compositionMode ?? current.compositionMode,
          pendingVisibility: input.pendingVisibility ?? current.pendingVisibility,
        });
      },
    );
    if (!tx.committed && tx.snapshot) {
      const hydratedRemote: ListeningV2DraftRecord = {
        ...tx.snapshot,
        document: hydrateListeningV2Document(tx.snapshot.document),
      };
      throw new ListeningV2RevisionConflictError(
        input.expectedRevision,
        hydratedRemote.revision,
        hydratedRemote,
      );
    }
    savedDraft = tx.snapshot
      ? { ...tx.snapshot, document: hydrateListeningV2Document(tx.snapshot.document) }
      : null;
  } else {
    const existing = await adapter.read<ListeningV2DraftRecord>(
      LISTENING_V2_PATHS.draft(input.testId),
    );
    if (!existing || existing.ownerId !== input.ownerId) {
      throw new Error('Listening V2 draft is unavailable.');
    }
    if (existing.revision !== input.expectedRevision) {
      const hydratedRemote: ListeningV2DraftRecord = {
        ...existing,
        document: hydrateListeningV2Document(existing.document),
      };
      throw new ListeningV2RevisionConflictError(
        input.expectedRevision,
        hydratedRemote.revision,
        hydratedRemote,
      );
    }
    savedDraft = stripUndefinedDeep({
      ...existing,
      revision: existing.revision + 1,
      document: input.document,
      updatedAt: now,
      compositionMode: input.compositionMode ?? existing.compositionMode,
      pendingVisibility: input.pendingVisibility ?? existing.pendingVisibility,
    });
    await adapter.write(LISTENING_V2_PATHS.draft(input.testId), savedDraft);
  }

  if (!savedDraft) {
    throw new Error(`Failed to persist Listening V2 draft for testId=${input.testId}`);
  }

  const metadataPath = LISTENING_V2_PATHS.materialMetadata(input.testId);
  const savedRevision = savedDraft.revision;
  const refreshDraftMetadata = (current: ListeningV2MaterialMetadata | null) => {
    if (current?.state !== 'draft' || (current.draftRevision ?? 0) >= savedRevision) return undefined;
    return {
      ...current,
      title: input.document.title,
      description: input.document.description,
      difficulty: input.document.difficulty,
      tags: input.document.tags,
      totalQuestions: numbering.totalQuestions,
      durationMinutes: input.document.durationMinutes,
      draftRevision: savedRevision,
      updatedAt: now,
    };
  };
  if (!savedDraft.publishedVersionId) {
    const existingMeta = await adapter.read<ListeningV2MaterialMetadata>(metadataPath);
    if (existingMeta?.state === 'draft') {
      if (adapter.runTransaction) {
        await adapter.runTransaction<ListeningV2MaterialMetadata>(
          metadataPath, (current) => refreshDraftMetadata(current ?? existingMeta),
        );
      } else {
        const next = refreshDraftMetadata(existingMeta);
        if (next) await adapter.write(metadataPath, next);
      }
    }
  }
  return savedDraft;
}

export interface DuplicateListeningV2DraftInput {
  readonly sourceDocument: ListeningV2Document;
  readonly ownerId: string;
  readonly copyTitle?: string;
  readonly adapter?: ListeningV2RtdbAdapter;
}

export async function duplicateListeningV2Draft(
  input: DuplicateListeningV2DraftInput,
): Promise<ListeningV2DraftRecord> {
  await assertNotRestoring();
  const newTestId = generateId('lisv2_test');
  const clonedDoc: ListeningV2Document = stripUndefinedDeep({
    ...input.sourceDocument,
    documentId: newTestId,
    title: input.copyTitle ?? `${input.sourceDocument.title} (Copy)`,
  });

  return createListeningV2Draft({
    testId: newTestId,
    ownerId: input.ownerId,
    document: clonedDoc,
    visibility: 'private',
    adapter: input.adapter,
  });
}

export async function listListeningV2Versions(
  testId: string,
  adapter: ListeningV2RtdbAdapter = defaultRtdbAdapter,
): Promise<readonly ListeningV2VersionIndexEntry[]> {
  const index = await adapter.read<Record<string, ListeningV2VersionIndexEntry>>(
    LISTENING_V2_PATHS.versionIndex(testId),
  );
  if (!index) return [];
  return Object.values(index)
    .filter((entry) => Boolean(entry && entry.testId === testId))
    .sort((a, b) => b.versionNumber - a.versionNumber);
}

export async function deleteListeningV2Draft(
  testId: string,
  adapter: ListeningV2RtdbAdapter = defaultRtdbAdapter,
): Promise<{ success: boolean; error?: string }> {
  await assertNotRestoring();
  const meta = await adapter.read<ListeningV2MaterialMetadata>(
    LISTENING_V2_PATHS.materialMetadata(testId),
  );
  if (meta && meta.state !== 'draft') {
    return { success: false, error: 'Published Listening V2 tests must be archived, not deleted as drafts.' };
  }
  await adapter.patch({
    [LISTENING_V2_PATHS.draft(testId)]: null,
    [LISTENING_V2_PATHS.materialMetadata(testId)]: null,
  });
  return { success: true };
}

export async function listTeacherListeningV2Metadata(
  ownerId: string,
  adapter: ListeningV2RtdbAdapter = defaultRtdbAdapter,
): Promise<readonly ListeningV2MaterialMetadata[]> {
  const rows = adapter.queryByChildEqual
    ? await adapter.queryByChildEqual<ListeningV2MaterialMetadata>(
        LISTENING_V2_PATHS.materialMetadataRoot(),
        'ownerId',
        ownerId,
      )
    : await adapter.read<Record<string, ListeningV2MaterialMetadata>>(
        LISTENING_V2_PATHS.materialMetadataRoot(),
      );
  if (!rows) return [];
  return Object.values(rows)
    .filter((entry) => Boolean(entry && entry.ownerId === ownerId))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function archiveListeningV2Test(
  testId: string,
  adapter?: ListeningV2RtdbAdapter,
): Promise<void> {
  await assertNotRestoring();
  if (!adapter) {
    const { archiveListeningV2MaterialViaWorker } = await import('./listeningV2ArchiveClient');
    await archiveListeningV2MaterialViaWorker({ materialId: testId, includeDerivedParts: false });
    return;
  }
  const now = Date.now();
  const existingBridge = await adapter.read<Record<string, unknown>>(
    LISTENING_V2_PATHS.catalogBridge(testId),
  );
  const summaryUpdates =
    existingBridge && existingBridge.title && (existingBridge.ownerId || existingBridge.createdBy)
      ? buildMaterialSummaryUpdatePayload(
          createLegacyTestMaterialSummary(testId, { ...existingBridge, updatedAt: now }, 'archived'),
          createLegacyTestMaterialSummary(testId, existingBridge),
        )
      : {};
  await adapter.patch({
    [`${LISTENING_V2_PATHS.materialMetadata(testId)}/state`]: 'archived',
    [`${LISTENING_V2_PATHS.materialMetadata(testId)}/updatedAt`]: now,
    [`${LISTENING_V2_PATHS.catalogBridge(testId)}/isPublished`]: false,
    [`${LISTENING_V2_PATHS.catalogBridge(testId)}/isPublic`]: false,
    [`${LISTENING_V2_PATHS.catalogBridge(testId)}/updatedAt`]: now,
    ...summaryUpdates,
  });
}

export interface SetListeningV2PartVisibilityInput {
  readonly partMaterialId: string;
  readonly visibility: ListeningV2Visibility;
  readonly ownerId?: string;
  readonly adapter?: ListeningV2RtdbAdapter;
}

export async function setListeningV2PartVisibility(
  input: SetListeningV2PartVisibilityInput,
): Promise<{ metadata: ListeningV2MaterialMetadata; summary: MaterialSummary }> {
  await assertNotRestoring();
  const adapter = input.adapter ?? defaultRtdbAdapter;
  const meta = await readMetadata(input.partMaterialId, adapter);
  if (!meta || meta.materialKind !== 'listening-v2-part' || meta.state !== 'published' || !meta.latestVersionId) {
    throw new Error('Published Listening Part metadata is required to update visibility.');
  }
  if (input.ownerId && meta.ownerId !== input.ownerId) {
    throw new Error('Only the Part owner can change its visibility.');
  }
  const now = Date.now();
  const [projection, existingSummary] = await Promise.all([
    readProjection(meta.latestVersionId, adapter),
    adapter.read<MaterialSummary>(getMaterialSummaryRecordPath(input.partMaterialId)),
  ]);
  const stampEverPublic = input.visibility === 'public' || meta.visibility === 'public';
  const nextMeta: ListeningV2MaterialMetadata = {
    ...meta,
    visibility: input.visibility,
    ...(stampEverPublic
      ? { everPublicVersionIds: { ...(meta.everPublicVersionIds ?? {}), [meta.latestVersionId]: true } }
      : {}),
    updatedAt: now,
  };
  const nextSummary = createListeningV2PartSummary(nextMeta, projection);
  const previousSummary = existingSummary ?? createListeningV2PartSummary(meta, projection);
  const summaryUpdates = buildMaterialSummaryUpdatePayload(nextSummary, previousSummary);
  await adapter.patch({
    [`${LISTENING_V2_PATHS.materialMetadata(input.partMaterialId)}/visibility`]: input.visibility,
    ...(stampEverPublic
      ? { [`${LISTENING_V2_PATHS.materialMetadata(input.partMaterialId)}/everPublicVersionIds/${meta.latestVersionId}`]: true }
      : {}),
    [`${LISTENING_V2_PATHS.materialMetadata(input.partMaterialId)}/updatedAt`]: now,
    ...summaryUpdates,
  });
  return { metadata: nextMeta, summary: nextSummary };
}

export async function openOrCreateListeningV2PartDraft(input: {
  readonly partMaterialId: string;
  readonly ownerId: string;
  readonly adapter?: ListeningV2RtdbAdapter;
}) {
  await assertNotRestoring();
  return openOrCreateListeningV2PartDraftFromStore({
    ...input,
    adapter: input.adapter ?? defaultRtdbAdapter,
  });
}

export async function resyncListeningV2PartDraft(input: {
  readonly partMaterialId: string;
  readonly ownerId: string;
  readonly nextDraft: ListeningV2DraftRecord;
  readonly adapter?: ListeningV2RtdbAdapter;
}): Promise<ListeningV2DraftRecord> {
  await assertNotRestoring();
  return resyncListeningV2PartDraftInStore({
    ...input,
    adapter: input.adapter ?? defaultRtdbAdapter,
  });
}

export async function resyncListeningV2MasterDraft(input: {
  readonly masterId: string;
  readonly ownerId: string;
  readonly expectedRevision?: number;
  readonly nextDraft: ListeningV2DraftRecord;
  readonly adapter?: ListeningV2RtdbAdapter;
}): Promise<ListeningV2DraftRecord> {
  await assertNotRestoring();
  const adapter = input.adapter ?? defaultRtdbAdapter;
  const draftPath = LISTENING_V2_PATHS.draft(input.masterId);
  const [initial, metadata] = await Promise.all([
    readDraft(input.masterId, adapter),
    readMetadata(input.masterId, adapter),
  ]);
  if (!metadata || metadata.ownerId !== input.ownerId || metadata.state !== 'published' ||
      metadata.materialKind === 'listening-v2-part' || !metadata.latestVersionId ||
      metadata.latestVersionId !== input.nextDraft.publishedVersionId ||
      metadata.latestVersionNumber !== input.nextDraft.publishedVersionNumber) {
    throw new Error('The latest published Master changed. Refresh before rebasing.');
  }
  if (initial && initial.ownerId !== input.ownerId) throw new Error('Listening Master draft is unavailable for rebase.');
  const rebase = (current: ListeningV2DraftRecord | null) => {
    if (current?.revision !== input.expectedRevision || (current && current.ownerId !== input.ownerId)) return undefined;
    return stripUndefinedDeep({
      ...current,
      ...input.nextDraft,
      testId: input.masterId,
      ownerId: input.ownerId,
      revision: (current?.revision ?? 0) + 1,
      updatedAt: Date.now(),
    });
  };
  const resynced = rebase(initial);
  if (adapter.runTransaction && resynced) {
    const tx = await adapter.runTransaction<ListeningV2DraftRecord>(draftPath, (current) => rebase(current ?? initial));
    if (tx.committed && tx.snapshot) return { ...tx.snapshot, document: hydrateListeningV2Document(tx.snapshot.document) };
    if (tx.snapshot) {
      const remote = { ...tx.snapshot, document: hydrateListeningV2Document(tx.snapshot.document) };
      throw new ListeningV2RevisionConflictError(input.expectedRevision ?? 0, remote.revision, remote);
    }
    throw new Error('Listening Master draft changed. Refresh before rebasing.');
  }
  if (!resynced) {
    if (initial) throw new ListeningV2RevisionConflictError(input.expectedRevision ?? 0, initial.revision, initial);
    throw new Error('Listening Master draft changed. Refresh before rebasing.');
  }
  await adapter.write(draftPath, resynced);
  return resynced;
}

export async function archiveListeningV2Part(input: {
  readonly partMaterialId: string;
  readonly ownerId?: string;
  readonly adapter?: ListeningV2RtdbAdapter;
}): Promise<{ metadata: ListeningV2MaterialMetadata; summary: MaterialSummary } | { materialId: string; archivedAt: string }> {
  await assertNotRestoring();
  if (!input.adapter) {
    const { archiveListeningV2MaterialViaWorker } = await import('./listeningV2ArchiveClient');
    const result = await archiveListeningV2MaterialViaWorker({ materialId: input.partMaterialId });
    return { materialId: result.materialId, archivedAt: result.archivedAt };
  }
  return archiveListeningV2PartInStore({
    ...input,
    adapter: input.adapter,
  });
}

export const getListeningV2Draft = (id: string, adapter = defaultRtdbAdapter) => readDraft(id, adapter);
export const getListeningV2PublishedVersion = (id: string, adapter = defaultRtdbAdapter) => readVersion(id, adapter);
export const getListeningV2MaterialMetadata = (id: string, adapter = defaultRtdbAdapter) => readMetadata(id, adapter);
export const getListeningV2StudentProjection = (id: string, adapter = defaultRtdbAdapter) => readProjection(id, adapter);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isPublishListeningV2Result(value: unknown): value is PublishListeningV2Result {
  return isPlainRecord(value) &&
    isPlainRecord(value.version) &&
    isPlainRecord(value.projection) &&
    isPlainRecord(value.metadata);
}

export async function publishListeningV2Draft(input: PublishListeningV2DraftInput): Promise<PublishListeningV2Result> {
  await assertNotRestoring();
  const adapter = input.adapter ?? defaultRtdbAdapter;
  const url = (import.meta.env.VITE_R2_UPLOAD_WORKER_URL || import.meta.env.VITE_UPLOAD_WORKER_URL || '').replace(/\/+$/u, '');
  if (!input.adapter) {
    if (!url) {
      throw new Error('Listening V2 publication requires the configured Listening V2 publish Worker.');
    }
    const user = getAuth().currentUser;
    if (!user || user.uid !== input.ownerId) throw new Error('Listening V2 publish requires your teacher session.');
    const response = await fetch(`${url}/api/listening-v2/publish`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await user.getIdToken()}`,
        'Content-Type': 'application/json',
        'X-Listening-V2-Client-Version': 'm4',
      },
      body: JSON.stringify({
        testId: input.testId,
        expectedRevision: input.expectedRevision,
        visibility: input.visibility,
        publishDerivedPartsPublic: input.publishDerivedPartsPublic === true,
      }),
    });
    const raw = await response.json().catch(() => null);
    const data = isPlainRecord(raw) ? raw : {};
    if (response.ok && data.ok === true && isPublishListeningV2Result(data.result)) return data.result;
    if (data.error === 'draft_conflict') {
      const current = await readDraft(input.testId, adapter);
      if (current) throw new ListeningV2RevisionConflictError(input.expectedRevision, current.revision, current);
    }
    if (data.error === 'part_conflict' && typeof data.partMaterialId === 'string') {
      throw new ListeningV2PartRevisionConflictError(data.partMaterialId);
    }
    throw new Error(typeof data.message === 'string' && data.message ? data.message : 'Listening V2 publication failed.');
  }
  const [draft, existingMeta] = await Promise.all([
    readDraft(input.testId, adapter),
    readMetadata(input.testId, adapter),
  ]);
  if (draft?.document.parts.some(({ audio }) => audio?.assetId || audio?.externalAudio)) {
    throw new Error('Managed audio requires the Listening V2 publish Worker.');
  }
  if (existingMeta?.materialKind === 'listening-v2-part' && existingMeta.state === 'published') {
    return publishListeningV2PartFromStore(input, adapter);
  }
  return publishListeningV2FromStore(input, adapter);
}
