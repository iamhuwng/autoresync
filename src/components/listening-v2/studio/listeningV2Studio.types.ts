import type {
  ListeningV2Document,
  ListeningV2MaterialKind,
  ListeningV2PartNumber,
  ListeningV2TaskGroup,
} from '../../../types/listeningV2.types';
import type { ListeningV2CanonicalTaskType } from '../../../types/listeningV2Taxonomy';
import type { DerivedListeningV2Numbering } from '../../../services/listening-v2/listeningV2Numbering.service';
import type {
  ListeningV2DraftRecord,
  ListeningV2VersionIndexEntry,
  ListeningV2Visibility,
  PublishListeningV2Result,
} from '../../../services/listening-v2/listeningV2Repository.service';
import type { ListeningV2PartRef } from '../../../services/listening-v2/listeningV2PartPackages.service';
import type { ListeningV2ReviewIssue } from '../../../services/listening-v2/listeningV2Validation.service';

export type ListeningV2SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error';

export type ListeningV2StudioFamilyLabel =
  | 'Completion'
  | 'Structured Layout'
  | 'Multiple Choice'
  | 'Matching'
  | 'Visual Labelling';

export interface ListeningV2StudioTaskMeta {
  readonly taskType: ListeningV2CanonicalTaskType;
  readonly family: ListeningV2StudioFamilyLabel;
  readonly label: string;
  readonly description: string;
  readonly keywords: readonly string[];
}

export interface ListeningV2PatchOptions {
  readonly label?: string;
  readonly coalesceKey?: string;
  readonly barrier?: boolean;
}

export type ListeningV2PatchDocumentFn = (
  updater: (current: ListeningV2Document) => ListeningV2Document,
  options?: ListeningV2PatchOptions,
) => boolean | void;

export interface ListeningV2ExternalResyncPayload {
  readonly token: number;
  readonly draft: ListeningV2DraftRecord;
  readonly dirtySincePublish: boolean;
}

export interface ListeningV2StudioEditorProps<
  TGroup extends ListeningV2TaskGroup = ListeningV2TaskGroup,
> {
  readonly group: TGroup;
  readonly doc: ListeningV2Document;
  readonly numbering: DerivedListeningV2Numbering;
  readonly localIssues: readonly ListeningV2ReviewIssue[];
  readonly onPatchDocument: ListeningV2PatchDocumentFn;
  readonly editingLocked?: boolean;
  readonly onFindInTranscript?: (query: string) => void;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
}

export interface ListeningV2StudioShellProps {
  readonly testId: string;
  readonly ownerId?: string;
  readonly scopeMode?: 'full-test' | 'part';
  readonly materialKind?: ListeningV2MaterialKind;
  readonly initialPartRefs?: readonly ListeningV2PartRef[];
  readonly initialDraft: ListeningV2DraftRecord;
  readonly initialDirtySincePublish?: boolean;
  readonly externalResync?: ListeningV2ExternalResyncPayload | null;
  readonly initialVisibility?: ListeningV2Visibility;
  readonly initialOpenImport?: 'external' | 'in-app' | false;
  readonly onBackToMaterials: () => void;
  readonly onSaveDraft: (
    doc: ListeningV2Document,
    expectedRevision: number,
  ) => Promise<ListeningV2DraftRecord>;
  readonly onDuplicateAsCopy: (doc: ListeningV2Document) => Promise<ListeningV2DraftRecord>;
  readonly onPublishDraft: (
    visibility: ListeningV2Visibility,
    expectedRevision: number,
    options?: { readonly publishDerivedPartsPublic?: boolean },
  ) => Promise<PublishListeningV2Result>;
  readonly onPublishSuccess?: (result: PublishListeningV2Result) => void;
  readonly onListVersions?: () => Promise<readonly ListeningV2VersionIndexEntry[]>;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onBuildFullTestFromPart?: () => Promise<void> | void;
  /** Optional override for DraftAudioChooser in unit tests / custom hosts. */
  readonly renderExternalAudioChooser?: (props: {
    partId: string;
    partNumber: ListeningV2PartNumber;
    value?: ListeningV2Document['parts'][number]['audio'];
    openTriggerToken?: number;
    onChange: (audio: ListeningV2Document['parts'][number]['audio']) => void;
  }) => React.ReactNode;
}
