import type { MutableRefObject } from 'react';
import type { ReadingV2OptionAssignmentController } from './hooks/useReadingV2OptionAssignment';
import type {
  ReadingV2DerivedProjection,
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedOptionSet,
  ReadingV2ProjectedStimulus,
  ReadingV2ProjectedTaskGroup,
} from '../../../services/reading-v2/readingV2Projection.service';
import type {
  ReadingV2ContrastTheme,
  ReadingV2LineSpacingPreset,
  ReadingV2RuntimeDraftHighlight,
  ReadingV2RuntimeDraftNote,
  ReadingV2TextSizePreset,
} from '../../../services/reading-v2/readingV2RuntimeDraft.service';

export type {
  ReadingV2ContrastTheme,
  ReadingV2LineSpacingPreset,
  ReadingV2RuntimeDraftNote,
  ReadingV2TextSizePreset,
};

export type ReadingV2RuntimeExitAction = 'save-and-resume' | 'discard' | 'confirm';

export type ReadingV2RuntimeState =
  | 'ready'
  | 'loading'
  | 'empty'
  | 'missing-projection'
  | 'permission-denied'
  | 'network-failure'
  | 'submit-pending'
  | 'submit-failure'
  | 'duplicate-submit'
  | 'submit-success';

export type ReadingV2AnswerValue = string | readonly string[];

export interface ReadingV2RuntimeAnswerRecord {
  readonly interactionId: string;
  readonly taskGroupId: string;
  readonly visibleNumber: number;
  readonly value: ReadingV2AnswerValue;
}

export interface ReadingV2RuntimeSubmitPayload {
  readonly projectionId: string;
  readonly sourceSnapshotVersionId: string;
  readonly materialId?: string;
  readonly answers: readonly ReadingV2RuntimeAnswerRecord[];
}

export interface ReadingV2RuntimeLifecycle {
  readonly status?: 'waiting' | 'in-progress' | 'paused' | 'completed';
  readonly message?: string;
  readonly forceSubmitToken?: string | number | null;
}

export interface ReadingV2RuntimeTimer {
  readonly durationMinutes?: number | null;
  readonly startedAt?: number | null;
  readonly pausedDurationMs?: number;
  readonly running?: boolean;
  readonly autoSubmitOnExpiry?: boolean;
}

export type ReadingV2RuntimeSubmitHandler = (
  payload: ReadingV2RuntimeSubmitPayload,
) => void | Promise<void>;

export type ReadingV2RuntimeAction =
  | 'openQuestionSheet'
  | 'closeQuestionSheet'
  | 'jumpToQuestion'
  | 'openReviewSummary'
  | 'closeReviewSummary'
  | 'openOverflowMenu'
  | 'closeOverflowMenu'
  | 'openTextSizeControl'
  | 'adjustTextSize'
  | 'closeTextSizeControl'
  | 'openInstructions'
  | 'closeInstructions'
  | 'internalCopy'
  | 'internalPaste';

export interface ReadingV2InternalCopyPasteBridge {
  readonly shouldAllowInternalCopy: (event: Event) => boolean;
  readonly shouldAllowInternalPaste: (event: Event) => boolean;
}

export interface ReadingV2RuntimeShellProps {
  readonly projection?: ReadingV2DerivedProjection;
  readonly state?: ReadingV2RuntimeState;
  readonly candidateLabel?: string;
  readonly canSaveAndResumeOnExit?: boolean;
  readonly onSubmit?: ReadingV2RuntimeSubmitHandler;
  readonly onExit?: (action?: ReadingV2RuntimeExitAction) => void;
  readonly onAction?: (
    action: ReadingV2RuntimeAction,
    metadata?: Readonly<Record<string, unknown>>,
  ) => void;
  readonly initialAnswers?: Readonly<Record<string, ReadingV2AnswerValue>>;
  readonly onAnswersChange?: (answers: Readonly<Record<string, ReadingV2AnswerValue>>) => void;
  readonly persistenceKey?: string;
  readonly textSizeStorageKey?: string;
  readonly lifecycle?: ReadingV2RuntimeLifecycle;
  readonly timer?: ReadingV2RuntimeTimer;
  /** True when host enforces detectCopyPaste or detectKeyboardShortcuts */
  readonly restrictCopyPaste?: boolean;
  /** Bridge ref registered by ReadingV2RuntimeShell so host useAntiCopyPaste can exempt approved <=5w transfers */
  readonly internalCopyPasteBridgeRef?: MutableRefObject<ReadingV2InternalCopyPasteBridge | null>;
}

export type ReadingV2ProjectedSection = ReadingV2DerivedProjection['content']['sections'][number];

export type PassageHighlight = ReadingV2RuntimeDraftHighlight;
export type ReadingV2RuntimeNote = ReadingV2RuntimeDraftNote;

export interface ReadingV2AnswerPatchEntry {
  readonly interaction: ReadingV2ProjectedInteraction;
  readonly value: ReadingV2AnswerValue | null;
}

export interface ProjectedSummaryListLayout {
  readonly kind: 'summary-list';
  readonly segments: readonly string[];
}

export interface ProjectedSummaryTextLayout {
  readonly kind: 'summary-text';
  readonly segments: readonly string[];
}

export interface ProjectedNoteCompletionLayout {
  readonly kind: 'note-completion-layout';
  readonly subheading?: string;
  readonly sections?: readonly {
    readonly heading?: string;
    readonly questionNumbers?: readonly number[];
  }[];
}

export type RuntimeNavigationScrollTarget =
  | { readonly kind: 'section' }
  | { readonly kind: 'interaction'; readonly displayNumber: number };

export interface FamilyRendererProps {
  readonly taskGroup: ReadingV2ProjectedTaskGroup;
  readonly stimulus?: ReadingV2ProjectedStimulus;
  readonly optionSets: readonly ReadingV2ProjectedOptionSet[];
  readonly answers: Readonly<Record<string, ReadingV2AnswerValue>>;
  readonly disabled: boolean;
  readonly isMobile?: boolean;
  readonly activeInteractionId?: string | null;
  readonly onAnswer: (interaction: ReadingV2ProjectedInteraction, value: ReadingV2AnswerValue) => void;
  readonly onAnswersBatchChange?: (entries: readonly ReadingV2AnswerPatchEntry[]) => void;
  readonly onClear: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onFocusInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly registerQuestionAnchor?: (interaction: ReadingV2ProjectedInteraction, element: HTMLElement | null) => void;
  readonly inlineHeadingsController?: ReadingV2OptionAssignmentController;
}
