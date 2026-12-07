import type {
  ListeningV2Difficulty,
  ListeningV2PartNumber,
} from '../../../types/listeningV2.types';
import type { ListeningV2WordLimitRule } from '../../../types/listeningV2Taxonomy';

export const LISTENING_V2_IMPORT_SCHEMA = 'lisv2-import-v1' as const;
export const LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA = 'lisv2-transcript-v1' as const;
export const LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA = 'lisv2-transcript-multi-v1' as const;

export interface ListeningV2ImportOptionItem {
  readonly label: string;
  readonly text: string;
}

export interface ListeningV2ImportAnswerEntry {
  /** Single-slot canonical + variants, OR normalized option labels for choice/matching/multi-select. */
  readonly accepted?: readonly string[];
  /** Multi-slot short-answer ("List TWO/THREE"): one synonym group per distinct required item. */
  readonly groups?: readonly (readonly string[])[];
  /** Copied source key text for diagnostics only (never split into scoring answers). */
  readonly raw?: string;
}

export interface ListeningV2ImportTranscriptSegment {
  readonly startSeconds: number;
  readonly endSeconds?: number;
  readonly speaker?: string;
  readonly text: string;
}

export interface ListeningV2ImportFormCompletionGroup {
  readonly taskType: 'form-completion';
  readonly instructions: string;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly formTitle: string;
  readonly exampleRow?: { readonly label: string; readonly value: string };
  readonly rows: readonly { readonly label: string; readonly template: string }[];
}

export interface ListeningV2ImportNoteCompletionGroup {
  readonly taskType: 'note-completion';
  readonly instructions: string;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly notesTitle: string;
  readonly blocks: readonly {
    readonly kind: 'heading' | 'subheading' | 'bullet';
    readonly indent: 0 | 1 | 2;
    readonly template: string;
  }[];
}

export interface ListeningV2ImportTableCell {
  readonly role: 'header' | 'body';
  readonly rowSpan?: number;
  readonly colSpan?: number;
  readonly template: string;
}

export interface ListeningV2ImportTableCompletionGroup {
  readonly taskType: 'table-completion';
  readonly instructions: string;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly tableTitle: string;
  readonly rows: readonly (readonly ListeningV2ImportTableCell[])[];
}

export interface ListeningV2ImportSentenceCompletionGroup {
  readonly taskType: 'sentence-completion';
  readonly instructions: string;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly items: readonly { readonly questionNumber: number; readonly template: string }[];
}

export interface ListeningV2ImportSummaryCompletionTextGroup {
  readonly taskType: 'summary-completion-text';
  readonly instructions: string;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly summaryTitle: string;
  readonly paragraphs: readonly string[];
}

export interface ListeningV2ImportSummaryCompletionListGroup {
  readonly taskType: 'summary-completion-list';
  readonly instructions: string;
  readonly summaryTitle: string;
  readonly paragraphs: readonly string[];
  readonly options: readonly ListeningV2ImportOptionItem[];
  readonly allowReuse: boolean;
}

export interface ListeningV2ImportFlowchartStep {
  readonly isContextOnly: boolean;
  readonly template: string;
}

export interface ListeningV2ImportFlowchartCompletionTextGroup {
  readonly taskType: 'flowchart-completion-text';
  readonly instructions: string;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly flowchartTitle: string;
  readonly steps: readonly ListeningV2ImportFlowchartStep[];
}

export interface ListeningV2ImportFlowchartCompletionListGroup {
  readonly taskType: 'flowchart-completion-list';
  readonly instructions: string;
  readonly flowchartTitle: string;
  readonly steps: readonly ListeningV2ImportFlowchartStep[];
  readonly options: readonly ListeningV2ImportOptionItem[];
  readonly allowReuse: boolean;
}

export interface ListeningV2ImportMultipleChoiceGroup {
  readonly taskType: 'multiple-choice';
  readonly instructions: string;
  readonly items: readonly {
    readonly questionNumber: number;
    readonly prompt: string;
    readonly options: readonly ListeningV2ImportOptionItem[];
  }[];
}

export interface ListeningV2ImportMultipleSelectGroup {
  readonly taskType: 'multiple-select';
  readonly instructions: string;
  readonly questionNumbers: readonly [number, number] | readonly [number, number, number];
  readonly selectionLimit: 2 | 3;
  readonly prompt: string;
  readonly options: readonly ListeningV2ImportOptionItem[];
}

export interface ListeningV2ImportMatchingGroup {
  readonly taskType: 'matching';
  readonly instructions: string;
  readonly layout: 'drag-bank' | 'radio-matrix';
  readonly allowReuse: boolean;
  readonly optionBankTitle: string;
  readonly options: readonly ListeningV2ImportOptionItem[];
  readonly items: readonly { readonly questionNumber: number; readonly prompt: string }[];
}

export interface ListeningV2ImportVisualLabellingGroup {
  readonly taskType: 'visual-labelling';
  readonly instructions: string;
  readonly visualKind: 'map' | 'plan' | 'diagram';
  readonly presentation: 'split-matrix' | 'hotspot-drag' | 'text-entry';
  readonly imageAlt: string;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly allowReuse?: boolean;
  readonly options?: readonly ListeningV2ImportOptionItem[];
  readonly items: readonly { readonly questionNumber: number; readonly label: string }[];
}

export interface ListeningV2ImportShortAnswerGroup {
  readonly taskType: 'short-answer';
  readonly instructions: string;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly items: readonly {
    readonly questionNumbers: readonly number[];
    readonly prompt: string;
  }[];
}

export type ListeningV2ImportGroup =
  | ListeningV2ImportFormCompletionGroup
  | ListeningV2ImportNoteCompletionGroup
  | ListeningV2ImportTableCompletionGroup
  | ListeningV2ImportSentenceCompletionGroup
  | ListeningV2ImportSummaryCompletionTextGroup
  | ListeningV2ImportSummaryCompletionListGroup
  | ListeningV2ImportFlowchartCompletionTextGroup
  | ListeningV2ImportFlowchartCompletionListGroup
  | ListeningV2ImportMultipleChoiceGroup
  | ListeningV2ImportMultipleSelectGroup
  | ListeningV2ImportMatchingGroup
  | ListeningV2ImportVisualLabellingGroup
  | ListeningV2ImportShortAnswerGroup;

export interface ListeningV2ImportPart {
  readonly partNumber: ListeningV2PartNumber;
  readonly title?: string;
  readonly groups: readonly ListeningV2ImportGroup[];
  readonly transcript?: readonly ListeningV2ImportTranscriptSegment[];
}

export interface ListeningV2ImportIRv1 {
  readonly schema: typeof LISTENING_V2_IMPORT_SCHEMA;
  readonly title?: string;
  readonly difficulty?: ListeningV2Difficulty;
  readonly durationMinutes?: number;
  readonly parts: readonly ListeningV2ImportPart[];
  readonly answerKey: Readonly<Record<string, ListeningV2ImportAnswerEntry>>;
  readonly notes?: readonly string[];
}

export interface ListeningV2TranscriptImportIRv1 {
  readonly schema: typeof LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA;
  readonly segments: readonly ListeningV2ImportTranscriptSegment[];
}

export interface ListeningV2MultiPartTranscriptPartEntry {
  readonly partNumber: ListeningV2PartNumber;
  readonly segments: readonly ListeningV2ImportTranscriptSegment[];
}

export interface ListeningV2MultiPartTranscriptImportIRv1 {
  readonly schema: typeof LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA;
  readonly parts: readonly ListeningV2MultiPartTranscriptPartEntry[];
}

export type ListeningV2TranscriptImportPayload =
  | ListeningV2TranscriptImportIRv1
  | ListeningV2MultiPartTranscriptImportIRv1;

export type ListeningV2ImportTargetIntent =
  | { readonly mode: 'standalone-part' }
  | { readonly mode: 'slot'; readonly targetSlot: ListeningV2PartNumber }
  | { readonly mode: 'full-test' };

export interface ListeningV2ImportIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
  readonly severity: 'error' | 'warning';
  readonly partNumber?: ListeningV2PartNumber;
  readonly questionNumbers?: readonly number[];
}

/** Located answer-key review item emitted by two-tier answer compilation (§3.3). */
export interface ListeningV2ImportAnswerReviewItem {
  readonly ownerKey?: string;
  readonly questionNumbers: readonly number[];
  readonly code: string;
  readonly message: string;
  readonly raw?: string;
}

/** Per-Part isolated parse result (§3.4). */
export interface ListeningV2ImportPartParseResult {
  readonly partNumber?: ListeningV2PartNumber;
  readonly ok: boolean;
  readonly part?: ListeningV2ImportPart;
  readonly questionNumbers: readonly number[];
  readonly issues: readonly ListeningV2ImportIssue[];
}

export interface ListeningV2ImportUsage {
  readonly promptTokens?: number;
  readonly completionTokens?: number;
}

export interface ListeningV2ImportRoutingHint {
  readonly route: 'in-app' | 'external-ai';
  readonly reason: string;
  readonly code: string;
}

export type ListeningV2ImportParseResult<T> =
  | {
      readonly ok: true;
      readonly data: T;
      readonly warnings: readonly ListeningV2ImportIssue[];
      readonly partResults?: readonly ListeningV2ImportPartParseResult[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly ListeningV2ImportIssue[];
      readonly warnings: readonly ListeningV2ImportIssue[];
      readonly rootErrors?: readonly ListeningV2ImportIssue[];
      readonly partResults?: readonly ListeningV2ImportPartParseResult[];
      readonly partialData?: T;
    };
