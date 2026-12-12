import type {
  ReadingV2AuthoringPublicationBase,
  ReadingV2Document,
  ReadingV2DraftRecord,
  ReadingV2TaskGroupId,
} from '../../../types/readingV2.types';
import type { ReadingV2CanonicalTaskType } from '../../../types/readingV2Taxonomy';
import type { ReadingV2DerivedProjection } from '../../../services/reading-v2/readingV2Projection.service';
import type { ReadingV2AutoSplitDuplicateWarning } from '../../../services/reading-v2/readingV2PublishPipeline.service';
import type { ReadingV2StudioWorkflowOrigin } from '../../../services/reading-v2/readingV2StudioWorkflow.service';
import type { ReadingV2AuthoringSourceRecord } from '../../../services/reading-v2/readingV2AuthoringQuality.service';
import type { ReadingV2ImportCandidate } from '../../../services/reading-v2/readingV2ImportNormalization.service';
import type { ReadingV2StudioMetadata } from './ReadingV2MetadataPanel';
import type { ReadingV2TeacherStudioStep } from './readingV2Studio.types';
import type { ReadingV2StudioOperationalStateId } from './ReadingV2StudioOperationalStates';

export type ReadingV2StudioMode =
  | 'create-blank'
  | 'create-from-import'
  | 'create-from-auto'
  | 'resume-draft'
  | 'revise-published'
  | 'duplicate-material'
  | 'extract-task-group-material';

export type ReadingV2StudioTab = ReadingV2TeacherStudioStep;

export interface ReadingV2ReturnContext {
  readonly surface: 'teacher-lobby' | 'material-profile' | 'direct-studio-route';
  readonly label: string;
}

export interface ReadingV2StudioActionMetadata {
  readonly [key: string]: unknown;
  readonly mode: ReadingV2StudioMode;
  readonly tab?: ReadingV2StudioTab;
  readonly step?: ReadingV2TeacherStudioStep;
  readonly host?: 'page' | 'modal';
  readonly outcome?: string;
  readonly draftId?: string;
  readonly materialId?: string;
  readonly revision?: number;
  readonly taskType?: ReadingV2CanonicalTaskType;
}

export type ReadingV2StudioActionHandler = (
  actionName: string,
  metadata?: ReadingV2StudioActionMetadata,
) => void;

export interface ReadingV2StudioWorkflowSnapshot {
  readonly draftId: string;
  readonly materialId?: string;
  readonly document: ReadingV2Document;
  readonly metadata: ReadingV2StudioMetadata;
  readonly authoringContext?: ReadingV2DraftRecord['authoringContext'];
  readonly sourceRecords?: readonly ReadingV2AuthoringSourceRecord[];
  readonly replaceImportSource?: boolean;
  readonly workflowOrigin?: ReadingV2StudioWorkflowOrigin;
  readonly revision: number;
  readonly returnContext?: string;
}

export interface ReadingV2StudioSaveResult {
  readonly revision: number;
}

export interface ReadingV2StudioConflictReloadResult {
  readonly document: ReadingV2Document;
  readonly metadata: ReadingV2StudioMetadata;
  readonly authoringContext?: ReadingV2DraftRecord['authoringContext'];
  readonly workflowOrigin?: ReadingV2StudioWorkflowOrigin;
  readonly resolvedSourceEvidence?: readonly ReadingV2AuthoringSourceRecord[];
  readonly revision: number;
}

export interface ReadingV2StudioConflictDuplicateResult {
  readonly draftId: string;
  readonly materialId?: string;
  readonly document: ReadingV2Document;
  readonly metadata: ReadingV2StudioMetadata;
  readonly authoringContext?: ReadingV2DraftRecord['authoringContext'];
  readonly workflowOrigin?: ReadingV2StudioWorkflowOrigin;
  readonly resolvedSourceEvidence?: readonly ReadingV2AuthoringSourceRecord[];
  readonly revision: number;
}

export interface ReadingV2StudioExtractionRequest {
  readonly taskGroupIds: readonly ReadingV2TaskGroupId[];
  readonly materialKind: 'task-group-material' | 'extracted-task-group-material';
}

export interface ReadingV2StudioExtractionResult {
  readonly draftId: string;
  readonly materialId?: string;
  readonly document: ReadingV2Document;
  readonly metadata: ReadingV2StudioMetadata;
  readonly authoringContext?: ReadingV2DraftRecord['authoringContext'];
  readonly workflowOrigin?: ReadingV2StudioWorkflowOrigin;
  readonly resolvedSourceEvidence?: readonly ReadingV2AuthoringSourceRecord[];
  readonly revision: number;
}

export interface ReadingV2StudioPublishResult {
  readonly snapshotVersionId: string;
  readonly materialId?: string;
  readonly publicationBase?: ReadingV2AuthoringPublicationBase;
  readonly draftRevision?: number;
  readonly firebaseCommitStatus?: 'committed' | 'already-committed';
  readonly firebaseCommitPath?: string;
  readonly firebaseOperationCount?: number;
  readonly publishOutcome?: 'success' | 'partial-failure';
  readonly duplicateWarnings?: readonly ReadingV2AutoSplitDuplicateWarning[];
  readonly generatedReadingPassages?: readonly {
    readonly materialId: string;
    readonly snapshotVersionId: string;
    readonly title: string;
  }[];
}

export interface ReadingV2StudioShellProps {
  readonly mode: ReadingV2StudioMode;
  readonly document?: ReadingV2Document;
  readonly metadata?: Partial<ReadingV2StudioMetadata>;
  readonly authoringContext?: ReadingV2DraftRecord['authoringContext'];
  readonly workflowOrigin?: ReadingV2StudioWorkflowOrigin;
  readonly resolvedSourceEvidence?: readonly ReadingV2AuthoringSourceRecord[];
  readonly actorId?: string;
  readonly returnContext?: ReadingV2ReturnContext;
  readonly host?: 'page' | 'modal';
  readonly operationalState?: ReadingV2StudioOperationalStateId;
  readonly importCandidate?: ReadingV2ImportCandidate;
  readonly draftId?: string;
  readonly materialId?: string;
  readonly revision?: number;
  readonly saveState?: 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
  readonly saveError?: string | null;
  readonly onAction?: ReadingV2StudioActionHandler;
  readonly onLeaseChange?: (locked: boolean) => void;
  readonly onSaveDraft?: (snapshot: ReadingV2StudioWorkflowSnapshot) => ReadingV2StudioSaveResult | Promise<ReadingV2StudioSaveResult>;
  readonly onDraftChange?: (snapshot: ReadingV2StudioWorkflowSnapshot) => void;
  readonly onReloadLatest?: (snapshot: ReadingV2StudioWorkflowSnapshot) => ReadingV2StudioConflictReloadResult | Promise<ReadingV2StudioConflictReloadResult>;
  readonly onDuplicateDraft?: (snapshot: ReadingV2StudioWorkflowSnapshot) => ReadingV2StudioConflictDuplicateResult | Promise<ReadingV2StudioConflictDuplicateResult>;
  readonly onPreview?: (snapshot: ReadingV2StudioWorkflowSnapshot) => ReadingV2DerivedProjection | Promise<ReadingV2DerivedProjection>;
  readonly onPublish?: (snapshot: ReadingV2StudioWorkflowSnapshot) => ReadingV2StudioPublishResult | Promise<ReadingV2StudioPublishResult>;
  readonly onPublishSuccess?: (snapshot: ReadingV2StudioWorkflowSnapshot, result: ReadingV2StudioPublishResult) => void;
  readonly onDiscard?: (snapshot: ReadingV2StudioWorkflowSnapshot) => void | Promise<void>;
  readonly onExtract?: (snapshot: ReadingV2StudioWorkflowSnapshot, request: ReadingV2StudioExtractionRequest) => ReadingV2StudioExtractionResult | Promise<ReadingV2StudioExtractionResult>;
  readonly onExit?: () => void;
}
