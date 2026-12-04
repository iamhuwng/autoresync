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
import { LISTENING_V2_ENGINE } from '../../types/listeningV2Taxonomy';
import type { ListeningV2Difficulty, ListeningV2Document } from '../../types/listeningV2.types';
import { deriveListeningV2Numbers } from './listeningV2Numbering.service';
import {
  hydrateListeningV2Document,
  hydrateListeningV2StudentProjection,
} from './listeningV2Hydration';
import { createLegacyTestMaterialSummary } from '../materialCatalog/legacyTestMaterialSummary.service';
import { buildMaterialSummaryUpdatePayload } from '../materialCatalog/materialSummaryPort.service';
import {
  buildListeningV2StudentProjection,
  type ListeningV2StudentProjection,
} from './listeningV2Projection.service';
import {
  validateListeningV2Document,
  type ListeningV2ValidationReport,
} from './listeningV2Validation.service';

export type ListeningV2Visibility = 'private' | 'public';
export type ListeningV2MaterialState = 'draft' | 'published' | 'archived';

export interface ListeningV2DraftRecord {
  readonly testId: string;
  readonly ownerId: string;
  readonly revision: number;
  readonly document: ListeningV2Document;
  readonly updatedAt: number;
  readonly publishedVersionId?: string;
  readonly publishedVersionNumber?: number;
}

export interface ListeningV2PublishedVersionRecord {
  readonly versionId: string;
  readonly versionNumber: number;
  readonly testId: string;
  readonly ownerId: string;
  readonly publishedAt: number;
  readonly document: ListeningV2Document;
}

export interface ListeningV2VersionIndexEntry {
  readonly versionId: string;
  readonly versionNumber: number;
  readonly testId: string;
  readonly ownerId: string;
  readonly publishedAt: number;
}

export interface ListeningV2MaterialMetadata {
  readonly engine: typeof LISTENING_V2_ENGINE;
  readonly testId: string;
  readonly ownerId: string;
  readonly title: string;
  readonly description: string;
  readonly difficulty: ListeningV2Difficulty;
  readonly tags: readonly string[];
  readonly visibility: ListeningV2Visibility;
  readonly state: ListeningV2MaterialState;
  readonly latestVersionId?: string;
  readonly latestVersionNumber?: number;
  readonly totalQuestions: number;
  readonly durationMinutes: number;
  readonly updatedAt: number;
}

export interface ListeningV2CatalogBridgeRecord {
  readonly id: string;
  readonly engine: typeof LISTENING_V2_ENGINE;
  readonly skill: 'Listening';
  readonly type: 'ielts';
  readonly testType: 'IELTS';
  readonly title: string;
  readonly description: string;
  readonly difficulty: ListeningV2Difficulty;
  readonly tags: readonly string[];
  readonly duration: number;
  readonly totalQuestions: number;
  readonly questionCount: number;
  readonly listeningV2VersionId: string;
  readonly listeningV2VersionNumber: number;
  readonly ownerId: string;
  readonly createdBy: string;
  readonly visibility: ListeningV2Visibility;
  readonly isPublic: boolean;
  readonly isPublished: boolean;
  readonly updatedAt: number;
}

export class ListeningV2RevisionConflictError extends Error {
  readonly code = 'LISTENING_V2_REVISION_CONFLICT';
  readonly expectedRevision: number;
  readonly actualRevision: number;
  readonly remoteDraft: ListeningV2DraftRecord;

  constructor(
    expectedRevision: number,
    actualRevision: number,
    remoteDraft: ListeningV2DraftRecord,
  ) {
    super(
      `Draft revision conflict: expected revision ${expectedRevision}, but remote is at revision ${actualRevision}.`,
    );
    this.name = 'ListeningV2RevisionConflictError';
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
    this.remoteDraft = remoteDraft;
  }
}

export class ListeningV2PublishBlockedError extends Error {
  readonly code = 'LISTENING_V2_PUBLISH_BLOCKED';
  readonly blockers: ListeningV2ValidationReport['blockers'];

  constructor(blockers: ListeningV2ValidationReport['blockers']) {
    super(`Cannot publish Listening V2 test: ${blockers.length} blocker(s) found.`);
    this.name = 'ListeningV2PublishBlockedError';
    this.blockers = blockers;
  }
}

export class ListeningV2RestoreInProgressError extends Error {
  readonly code = 'LISTENING_V2_RESTORE_IN_PROGRESS';

  constructor() {
    super('Database restore is currently in progress. Please try again shortly.');
    this.name = 'ListeningV2RestoreInProgressError';
  }
}

export interface ListeningV2RtdbAdapter {
  read<T>(path: string): Promise<T | null>;
  queryByChildEqual?<T>(path: string, childKey: string, value: string | boolean): Promise<Record<string, T> | null>;
  write(path: string, value: unknown): Promise<void>;
  patch(updates: Record<string, unknown>): Promise<void>;
  runTransaction?<T>(
    path: string,
    updater: (current: T | null) => T | undefined,
  ): Promise<{ committed: boolean; snapshot: T | null }>;
}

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

export const LISTENING_V2_PATHS = {
  draft: (testId: string) => `listening_v2/drafts/${testId}`,
  version: (versionId: string) => `listening_v2/versions/${versionId}`,
  versionIndex: (testId: string) => `listening_v2/version_index/${testId}`,
  versionIndexEntry: (testId: string, versionId: string) =>
    `listening_v2/version_index/${testId}/${versionId}`,
  studentProjection: (versionId: string) => `listening_v2/projections/student_safe/${versionId}`,
  materialMetadataRoot: () => `listening_v2/material_metadata`,
  materialMetadata: (testId: string) => `listening_v2/material_metadata/${testId}`,
  catalogBridge: (testId: string) => `tests/${testId}`,
} as const;

function stripUndefinedDeep<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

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

export async function getListeningV2Draft(
  testId: string,
  adapter: ListeningV2RtdbAdapter = defaultRtdbAdapter,
): Promise<ListeningV2DraftRecord | null> {
  const raw = await adapter.read<ListeningV2DraftRecord>(LISTENING_V2_PATHS.draft(testId));
  if (!raw || !raw.document) return null;
  return {
    ...raw,
    document: hydrateListeningV2Document(raw.document),
  };
}

export interface SaveListeningV2DraftInput {
  readonly testId: string;
  readonly ownerId: string;
  readonly expectedRevision: number;
  readonly document: ListeningV2Document;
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
    const tx = await adapter.runTransaction<ListeningV2DraftRecord>(
      LISTENING_V2_PATHS.draft(input.testId),
      (current) => {
        if (current && current.revision !== input.expectedRevision) {
          return undefined; // abort transaction on revision mismatch
        }
        return stripUndefinedDeep({
          testId: input.testId,
          ownerId: current?.ownerId ?? input.ownerId,
          revision: (current?.revision ?? 0) + 1,
          document: input.document,
          updatedAt: now,
          ...(current?.publishedVersionId
            ? { publishedVersionId: current.publishedVersionId }
            : {}),
          ...(current?.publishedVersionNumber !== undefined
            ? { publishedVersionNumber: current.publishedVersionNumber }
            : {}),
        });
      },
    );
    if (!tx.committed && tx.snapshot) {
      throw new ListeningV2RevisionConflictError(
        input.expectedRevision,
        tx.snapshot.revision,
        tx.snapshot,
      );
    }
    savedDraft = tx.snapshot;
  } else {
    const existing = await adapter.read<ListeningV2DraftRecord>(
      LISTENING_V2_PATHS.draft(input.testId),
    );
    if (existing && existing.revision !== input.expectedRevision) {
      throw new ListeningV2RevisionConflictError(
        input.expectedRevision,
        existing.revision,
        existing,
      );
    }
    savedDraft = stripUndefinedDeep({
      testId: input.testId,
      ownerId: existing?.ownerId ?? input.ownerId,
      revision: (existing?.revision ?? 0) + 1,
      document: input.document,
      updatedAt: now,
      ...(existing?.publishedVersionId ? { publishedVersionId: existing.publishedVersionId } : {}),
      ...(existing?.publishedVersionNumber !== undefined
        ? { publishedVersionNumber: existing.publishedVersionNumber }
        : {}),
    });
    await adapter.write(LISTENING_V2_PATHS.draft(input.testId), savedDraft);
  }

  if (!savedDraft) {
    throw new Error(`Failed to persist Listening V2 draft for testId=${input.testId}`);
  }

  const existingMeta = await adapter.read<ListeningV2MaterialMetadata>(
    LISTENING_V2_PATHS.materialMetadata(input.testId),
  );
  const nextMeta: ListeningV2MaterialMetadata = stripUndefinedDeep({
    engine: LISTENING_V2_ENGINE,
    testId: input.testId,
    ownerId: existingMeta?.ownerId ?? savedDraft.ownerId,
    title: input.document.title,
    description: input.document.description,
    difficulty: input.document.difficulty,
    tags: input.document.tags,
    visibility: existingMeta?.visibility ?? 'private',
    state: existingMeta?.state ?? 'draft',
    ...(existingMeta?.latestVersionId ? { latestVersionId: existingMeta.latestVersionId } : {}),
    ...(existingMeta?.latestVersionNumber !== undefined
      ? { latestVersionNumber: existingMeta.latestVersionNumber }
      : {}),
    totalQuestions: numbering.totalQuestions,
    durationMinutes: input.document.durationMinutes,
    updatedAt: now,
  });

  await adapter.write(LISTENING_V2_PATHS.materialMetadata(input.testId), nextMeta);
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

export interface PublishListeningV2DraftInput {
  readonly testId: string;
  readonly ownerId: string;
  readonly visibility?: ListeningV2Visibility;
  readonly adapter?: ListeningV2RtdbAdapter;
}

export interface PublishListeningV2Result {
  readonly version: ListeningV2PublishedVersionRecord;
  readonly projection: ListeningV2StudentProjection;
  readonly metadata: ListeningV2MaterialMetadata;
  readonly catalogBridge: ListeningV2CatalogBridgeRecord;
}

export async function publishListeningV2Draft(
  input: PublishListeningV2DraftInput,
): Promise<PublishListeningV2Result> {
  await assertNotRestoring();
  const adapter = input.adapter ?? defaultRtdbAdapter;
  const rawDraft = await adapter.read<ListeningV2DraftRecord>(LISTENING_V2_PATHS.draft(input.testId));
  if (!rawDraft || !rawDraft.document) {
    throw new Error(`Listening V2 draft not found for testId=${input.testId}`);
  }
  const draft: ListeningV2DraftRecord = {
    ...rawDraft,
    document: hydrateListeningV2Document(rawDraft.document),
  };

  const validation = validateListeningV2Document(draft.document);
  if (!validation.canPublish) {
    throw new ListeningV2PublishBlockedError(validation.blockers);
  }

  const now = Date.now();
  const nextVersionNumber = (draft.publishedVersionNumber ?? 0) + 1;
  const versionId = `${input.testId}_v${nextVersionNumber}_${now}`;
  const visibility = input.visibility ?? 'private';
  const ownerId = draft.ownerId || input.ownerId;

  const version: ListeningV2PublishedVersionRecord = stripUndefinedDeep({
    versionId,
    versionNumber: nextVersionNumber,
    testId: input.testId,
    ownerId,
    publishedAt: now,
    document: draft.document,
  });

  const versionIndexEntry: ListeningV2VersionIndexEntry = stripUndefinedDeep({
    versionId,
    versionNumber: nextVersionNumber,
    testId: input.testId,
    ownerId,
    publishedAt: now,
  });

  const projection = stripUndefinedDeep(
    buildListeningV2StudentProjection(draft.document, {
      testId: input.testId,
      versionId,
      includeTranscript: false,
    }),
  );

  const metadata: ListeningV2MaterialMetadata = stripUndefinedDeep({
    engine: LISTENING_V2_ENGINE,
    testId: input.testId,
    ownerId,
    title: draft.document.title,
    description: draft.document.description,
    difficulty: draft.document.difficulty,
    tags: draft.document.tags,
    visibility,
    state: 'published',
    latestVersionId: versionId,
    latestVersionNumber: nextVersionNumber,
    totalQuestions: projection.totalQuestions,
    durationMinutes: draft.document.durationMinutes,
    updatedAt: now,
  });

  // Student-safe catalog discovery bridge under tests/{testId} — strictly ZERO answer keys!
  const catalogBridge: ListeningV2CatalogBridgeRecord = stripUndefinedDeep({
    id: input.testId,
    engine: LISTENING_V2_ENGINE,
    skill: 'Listening',
    type: 'ielts',
    testType: 'IELTS',
    title: draft.document.title,
    description: draft.document.description,
    difficulty: draft.document.difficulty,
    tags: draft.document.tags,
    duration: draft.document.durationMinutes,
    totalQuestions: projection.totalQuestions,
    questionCount: projection.totalQuestions,
    listeningV2VersionId: versionId,
    listeningV2VersionNumber: nextVersionNumber,
    ownerId,
    createdBy: ownerId,
    visibility,
    isPublic: visibility === 'public',
    isPublished: true,
    updatedAt: now,
  });

  const updatedDraft: ListeningV2DraftRecord = stripUndefinedDeep({
    ...draft,
    revision: draft.revision + 1,
    updatedAt: now,
    publishedVersionId: versionId,
    publishedVersionNumber: nextVersionNumber,
  });

  const existingBridge = await adapter.read<Record<string, unknown>>(
    LISTENING_V2_PATHS.catalogBridge(input.testId),
  );
  const nextSummary = createLegacyTestMaterialSummary(input.testId, {
    ...catalogBridge,
    questionCount: projection.totalQuestions,
    publishedSnapshotVersionId: versionId,
    metadata: { tags: draft.document.tags },
  });
  const previousSummary =
    existingBridge && existingBridge.title && (existingBridge.ownerId || existingBridge.createdBy)
      ? createLegacyTestMaterialSummary(input.testId, existingBridge)
      : null;

  await adapter.patch({
    [LISTENING_V2_PATHS.version(versionId)]: version,
    [LISTENING_V2_PATHS.versionIndexEntry(input.testId, versionId)]: versionIndexEntry,
    [LISTENING_V2_PATHS.studentProjection(versionId)]: projection,
    [LISTENING_V2_PATHS.materialMetadata(input.testId)]: metadata,
    [LISTENING_V2_PATHS.draft(input.testId)]: updatedDraft,
    [LISTENING_V2_PATHS.catalogBridge(input.testId)]: catalogBridge,
    ...buildMaterialSummaryUpdatePayload(nextSummary, previousSummary),
  });

  return { version, projection, metadata, catalogBridge };
}

export async function getListeningV2PublishedVersion(
  versionId: string,
  adapter: ListeningV2RtdbAdapter = defaultRtdbAdapter,
): Promise<ListeningV2PublishedVersionRecord | null> {
  const raw = await adapter.read<ListeningV2PublishedVersionRecord>(LISTENING_V2_PATHS.version(versionId));
  if (!raw || !raw.document) return null;
  return {
    ...raw,
    document: hydrateListeningV2Document(raw.document),
  };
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

export async function getListeningV2MaterialMetadata(
  testId: string,
  adapter: ListeningV2RtdbAdapter = defaultRtdbAdapter,
): Promise<ListeningV2MaterialMetadata | null> {
  return adapter.read<ListeningV2MaterialMetadata>(LISTENING_V2_PATHS.materialMetadata(testId));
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

export async function getListeningV2StudentProjection(
  versionId: string,
  adapter: ListeningV2RtdbAdapter = defaultRtdbAdapter,
): Promise<ListeningV2StudentProjection | null> {
  const raw = await adapter.read<ListeningV2StudentProjection>(
    LISTENING_V2_PATHS.studentProjection(versionId),
  );
  if (!raw) return null;
  return hydrateListeningV2StudentProjection(raw);
}

export async function archiveListeningV2Test(
  testId: string,
  adapter: ListeningV2RtdbAdapter = defaultRtdbAdapter,
): Promise<void> {
  await assertNotRestoring();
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
