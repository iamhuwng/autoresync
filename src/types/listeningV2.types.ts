import type { DraftSectionAudio } from './assessmentAudio.types';
import {
  LISTENING_V2_ENGINE,
  LISTENING_V2_SCHEMA_VERSION,
  type ListeningV2CanonicalTaskType,
  type ListeningV2WordLimitRule,
} from './listeningV2Taxonomy';

export type ListeningV2Difficulty = 'Beginner' | 'Intermediate' | 'Advanced';
export type ListeningV2PartNumber = 1 | 2 | 3 | 4;
export type ListeningV2PublishedMaterialKind = 'listening-v2-full-test' | 'listening-v2-part';
export type ListeningV2MaterialKind = 'listening-v2-draft' | ListeningV2PublishedMaterialKind;
export type ListeningV2TitleSource = 'derived' | 'custom';

/** Reuses the exact Image-Mode R2/B2 per-part audio model. */
export interface ListeningV2PartAudio {
  readonly audioUrl: string;
  readonly streamUrl?: string;
  readonly assetId?: string;
  readonly externalAudio?: DraftSectionAudio;
  readonly durationSeconds?: number;
  readonly waitTimeBefore?: number;
  readonly playLimit?: number;
}

export interface ListeningV2TranscriptSegment {
  readonly segmentId: string;
  readonly startSeconds: number;
  readonly endSeconds?: number;
  readonly speaker?: string;
  readonly text: string;
}

export interface ListeningV2PartLibraryPin {
  readonly partMaterialId: string;
  readonly versionId: string;
  readonly versionNumber: number;
}

export interface ListeningV2Part {
  readonly partId: string;
  readonly partNumber: ListeningV2PartNumber;
  readonly title: string;
  readonly audio?: ListeningV2PartAudio;
  readonly transcript?: readonly ListeningV2TranscriptSegment[];
  readonly taskGroupIds: readonly string[];
  readonly libraryPin?: ListeningV2PartLibraryPin;
}

export interface ListeningV2OptionItem {
  readonly label: string;
  readonly text: string;
  readonly imageUrl?: string;
}

export interface ListeningV2OptionSet {
  readonly optionSetId: string;
  readonly title?: string;
  readonly items: readonly ListeningV2OptionItem[];
}

export interface ListeningV2ScoringRule {
  /** Single-slot accepted answers (primary canonical + variants), or option labels for choice/matching/multi-select. */
  readonly acceptedAnswers: readonly string[];
  /**
   * Required for multi-slot `short-answer` (`slotCount > 1`):
   * one synonym group per distinct required item (e.g. `[['(a) photo ID', 'passport'], ['water bottle', 'bottle']]`).
   * Graded 1-to-1 per distinct group so two synonyms for the same item never earn 2 points.
   */
  readonly acceptedAnswerGroups?: readonly (readonly string[])[];
  /** Defaults to true: `1,500` == `1500` while decimals, units, and slashes stay intact. */
  readonly allowThousandsNormalization?: boolean;
  /** Defaults to false (case-insensitive). */
  readonly caseSensitive?: boolean;
  /** Auto-generated IELTS Listening variants explicitly excluded by the teacher. */
  readonly excludedAutoVariants?: readonly string[];
}

export interface ListeningV2Interaction {
  readonly interactionId: string;
  readonly taskGroupId: string;
  readonly partId: string;
  readonly prompt?: string;
  readonly optionSetId?: string;
  readonly scoringRule: ListeningV2ScoringRule;
}

// ---------------------------------------------------------------------------
// Discriminated Task Group Content Types (13 canonical IELTS Listening types)
// Single source of truth for taskType, selectionLimit, slotCount, presentation.
// ---------------------------------------------------------------------------

interface ListeningV2TaskGroupBase {
  readonly taskGroupId: string;
  readonly partId: string;
  readonly taskType: ListeningV2CanonicalTaskType;
  readonly instructions: string;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly interactionIds: readonly string[];
}

export interface ListeningV2FormRow {
  readonly rowId: string;
  readonly label: string;
  readonly template: string;
}

export interface ListeningV2FormCompletionGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'form-completion';
  readonly formTitle: string;
  readonly exampleRow?: { readonly label: string; readonly value: string };
  readonly rows: readonly ListeningV2FormRow[];
}

export interface ListeningV2NoteBlock {
  readonly blockId: string;
  readonly kind: 'heading' | 'subheading' | 'bullet';
  readonly indent: 0 | 1 | 2;
  readonly template: string;
}

export interface ListeningV2NoteCompletionGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'note-completion';
  readonly notesTitle: string;
  readonly blocks: readonly ListeningV2NoteBlock[];
}

export interface ListeningV2TableCell {
  readonly cellId: string;
  readonly role: 'header' | 'body';
  readonly rowSpan: number;
  readonly colSpan: number;
  readonly template: string;
}

export interface ListeningV2TableCompletionGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'table-completion';
  readonly tableTitle: string;
  readonly rows: readonly (readonly ListeningV2TableCell[])[];
}

export interface ListeningV2SentenceItem {
  readonly interactionId: string;
  readonly template: string;
}

export interface ListeningV2SentenceCompletionGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'sentence-completion';
  readonly items: readonly ListeningV2SentenceItem[];
}

export interface ListeningV2SummaryCompletionTextGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'summary-completion-text';
  readonly summaryTitle: string;
  readonly paragraphs: readonly string[];
}

export interface ListeningV2SummaryCompletionListGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'summary-completion-list';
  readonly summaryTitle: string;
  readonly paragraphs: readonly string[];
  readonly optionSetId: string;
  readonly allowReuse: boolean;
}

export interface ListeningV2FlowchartStep {
  readonly stepId: string;
  readonly isContextOnly: boolean;
  readonly template: string;
}

export interface ListeningV2FlowchartCompletionTextGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'flowchart-completion-text';
  readonly flowchartTitle: string;
  readonly steps: readonly ListeningV2FlowchartStep[];
}

export interface ListeningV2FlowchartCompletionListGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'flowchart-completion-list';
  readonly flowchartTitle: string;
  readonly steps: readonly ListeningV2FlowchartStep[];
  readonly optionSetId: string;
  readonly allowReuse: boolean;
}

export interface ListeningV2MultipleChoiceItem {
  readonly interactionId: string;
  readonly prompt: string;
  readonly optionSetId: string;
}

export interface ListeningV2MultipleChoiceGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'multiple-choice';
  readonly items: readonly ListeningV2MultipleChoiceItem[];
}

export interface ListeningV2MultipleSelectGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'multiple-select';
  readonly prompt: string;
  readonly interactionId: string;
  readonly optionSetId: string;
  readonly selectionLimit: 2 | 3;
}

export interface ListeningV2MatchingItem {
  readonly interactionId: string;
  readonly prompt: string;
}

export interface ListeningV2MatchingGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'matching';
  readonly layout: 'drag-bank' | 'radio-matrix';
  readonly allowReuse: boolean;
  readonly optionSetId: string;
  readonly optionBankTitle: string;
  readonly items: readonly ListeningV2MatchingItem[];
}

export interface ListeningV2VisualLabellingItem {
  readonly interactionId: string;
  readonly label: string;
  /** Normalized 0-100 coordinates on the image for `hotspot-drag` presentation. */
  readonly hotspot?: { readonly x: number; readonly y: number };
}

export interface ListeningV2VisualLabellingGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'visual-labelling';
  readonly visualKind: 'map' | 'plan' | 'diagram';
  readonly presentation: 'split-matrix' | 'hotspot-drag' | 'text-entry';
  readonly imageUrl: string;
  readonly imageAlt: string;
  readonly allowReuse?: boolean;
  readonly optionSetId?: string;
  readonly items: readonly ListeningV2VisualLabellingItem[];
}

export interface ListeningV2ShortAnswerItem {
  readonly interactionId: string;
  readonly prompt: string;
  readonly slotCount: 1 | 2 | 3;
}

export interface ListeningV2ShortAnswerGroup extends ListeningV2TaskGroupBase {
  readonly taskType: 'short-answer';
  readonly mode: 'single' | 'multi-slot';
  readonly items: readonly ListeningV2ShortAnswerItem[];
}

export type ListeningV2TaskGroup =
  | ListeningV2FormCompletionGroup
  | ListeningV2NoteCompletionGroup
  | ListeningV2TableCompletionGroup
  | ListeningV2SentenceCompletionGroup
  | ListeningV2SummaryCompletionTextGroup
  | ListeningV2SummaryCompletionListGroup
  | ListeningV2FlowchartCompletionTextGroup
  | ListeningV2FlowchartCompletionListGroup
  | ListeningV2MultipleChoiceGroup
  | ListeningV2MultipleSelectGroup
  | ListeningV2MatchingGroup
  | ListeningV2VisualLabellingGroup
  | ListeningV2ShortAnswerGroup;

export interface ListeningV2Document {
  readonly documentId: string;
  readonly schemaVersion: typeof LISTENING_V2_SCHEMA_VERSION;
  readonly engine: typeof LISTENING_V2_ENGINE;
  readonly title: string;
  readonly description: string;
  readonly difficulty: ListeningV2Difficulty;
  readonly tags: readonly string[];
  readonly targetBand?: string;
  /** IELTS Part type (1–4) for standalone Listening Part documents. */
  readonly ieltsPartType?: ListeningV2PartNumber;
  /** Default 32 minutes (30 min audio + 2 min Inspera answer check). */
  readonly durationMinutes: number;
  readonly parts: readonly [
    ListeningV2Part,
    ListeningV2Part,
    ListeningV2Part,
    ListeningV2Part,
  ];
  readonly taskGroups: Readonly<Record<string, ListeningV2TaskGroup>>;
  readonly interactions: Readonly<Record<string, ListeningV2Interaction>>;
  readonly optionSets: Readonly<Record<string, ListeningV2OptionSet>>;
}

export function isTextEntryTaskGroup(group: ListeningV2TaskGroup): boolean {
  switch (group.taskType) {
    case 'form-completion':
    case 'note-completion':
    case 'table-completion':
    case 'sentence-completion':
    case 'summary-completion-text':
    case 'flowchart-completion-text':
    case 'short-answer':
      return true;
    case 'visual-labelling':
      return group.presentation === 'text-entry';
    default:
      return false;
  }
}

export function createEmptyListeningV2Document(
  overrides: Partial<Pick<ListeningV2Document, 'documentId' | 'title' | 'description' | 'difficulty' | 'tags' | 'targetBand' | 'ieltsPartType' | 'durationMinutes'>> = {},
): ListeningV2Document {
  const parts: [ListeningV2Part, ListeningV2Part, ListeningV2Part, ListeningV2Part] = [
    { partId: 'part-1', partNumber: 1, title: 'Part 1', taskGroupIds: [] },
    { partId: 'part-2', partNumber: 2, title: 'Part 2', taskGroupIds: [] },
    { partId: 'part-3', partNumber: 3, title: 'Part 3', taskGroupIds: [] },
    { partId: 'part-4', partNumber: 4, title: 'Part 4', taskGroupIds: [] },
  ];

  return {
    documentId: overrides.documentId ?? 'listening-v2-draft',
    schemaVersion: LISTENING_V2_SCHEMA_VERSION,
    engine: LISTENING_V2_ENGINE,
    title: overrides.title ?? '',
    description: overrides.description ?? '',
    difficulty: overrides.difficulty ?? 'Intermediate',
    tags: overrides.tags ?? [],
    ...(overrides.targetBand !== undefined ? { targetBand: overrides.targetBand } : {}),
    ...(overrides.ieltsPartType !== undefined ? { ieltsPartType: overrides.ieltsPartType } : {}),
    durationMinutes: overrides.durationMinutes ?? 32,
    parts,
    taskGroups: {},
    interactions: {},
    optionSets: {},
  };
}
