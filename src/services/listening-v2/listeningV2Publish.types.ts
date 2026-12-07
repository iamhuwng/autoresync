import { LISTENING_V2_ENGINE } from '../../types/listeningV2Taxonomy';
import type {
  ListeningV2Difficulty,
  ListeningV2Document,
  ListeningV2MaterialKind,
  ListeningV2PartNumber,
  ListeningV2PublishedMaterialKind,
  ListeningV2TitleSource,
} from '../../types/listeningV2.types';
import type { ListeningV2PartRef } from './listeningV2PartPackages.service';
import type { ListeningV2StudentProjection } from './listeningV2Projection.service';
import type { ListeningV2ValidationReport } from './listeningV2Validation.service';

export type ListeningV2Visibility = 'private' | 'public';
export type ListeningV2MaterialState = 'draft' | 'published' | 'archived';

export interface ListeningV2PartRefSummaryEntry {
  readonly partMaterialId: string;
  readonly versionId: string;
}

export type ListeningV2PartRefSummary = Partial<
  Record<'1' | '2' | '3' | '4', ListeningV2PartRefSummaryEntry>
>;

export interface ListeningV2DraftRecord {
  readonly testId: string;
  readonly ownerId: string;
  readonly revision: number;
  readonly document: ListeningV2Document;
  readonly updatedAt: number;
  readonly publishedVersionId?: string;
  readonly publishedVersionNumber?: number;
  readonly compositionMode?: 'collection';
  readonly pendingVisibility?: ListeningV2Visibility;
}

export interface ListeningV2PublishedVersionRecord {
  readonly versionId: string;
  readonly versionNumber: number;
  readonly testId: string;
  readonly ownerId: string;
  readonly publishedAt: number;
  readonly document: ListeningV2Document;
  readonly materialKind?: ListeningV2PublishedMaterialKind;
  readonly partRefs?: readonly ListeningV2PartRef[];
  readonly publishedFromRevision?: number;
  readonly publishedVisibility?: ListeningV2Visibility;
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
  readonly materialKind?: ListeningV2MaterialKind;
  readonly ieltsPartType?: ListeningV2PartNumber;
  readonly titleSource?: ListeningV2TitleSource;
  readonly sourceFullTestId?: string;
  readonly sourceFullTestTitle?: string;
  readonly sourceSlot?: ListeningV2PartNumber;
  readonly sourceQuestionRange?: string;
  readonly partRefSummary?: ListeningV2PartRefSummary;
  readonly everPublicVersionIds?: Readonly<Record<string, true>>;
  readonly archivedFromVisibility?: ListeningV2Visibility;
  readonly draftRevision?: number;
}

export interface ListeningV2CatalogBridgeRecord {
  readonly id: string;
  readonly engine: typeof LISTENING_V2_ENGINE;
  readonly skill: 'Listening';
  readonly type: 'ielts';
  readonly testType: 'IELTS';
  readonly materialKind?: 'listening-v2-full-test';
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

export class ListeningV2PartRevisionConflictError extends Error {
  constructor(readonly partMaterialId: string) {
    super('A Listening Part was published separately. Reconcile the pinned Part before republishing this test.');
    this.name = 'ListeningV2PartRevisionConflictError';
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

export interface PublishListeningV2DraftInput {
  readonly testId: string;
  readonly ownerId: string;
  readonly expectedRevision: number;
  readonly visibility?: ListeningV2Visibility;
  readonly publishDerivedPartsPublic?: boolean;
  readonly adapter?: ListeningV2RtdbAdapter;
}

export interface ListeningV2PublishSummaryItem {
  readonly slot: ListeningV2PartNumber;
  readonly action: 'new' | 'reused' | 'revised';
  readonly canonicalTitle: string;
}

export interface PublishListeningV2Result {
  readonly materialKind?: ListeningV2PublishedMaterialKind;
  readonly version: ListeningV2PublishedVersionRecord;
  readonly projection: ListeningV2StudentProjection;
  readonly metadata: ListeningV2MaterialMetadata;
  readonly catalogBridge?: ListeningV2CatalogBridgeRecord;
}
