export const LISTENING_V2_ENGINE = 'listening-v2' as const;
export const LISTENING_V2_SCHEMA_VERSION = 1 as const;

export type ListeningV2EngineeringFamily =
  | 'completion'
  | 'structured-layout'
  | 'choice'
  | 'matching'
  | 'visual-spatial';

export type ListeningV2CanonicalTaskType =
  | 'form-completion'
  | 'note-completion'
  | 'sentence-completion'
  | 'summary-completion-text'
  | 'short-answer'
  | 'table-completion'
  | 'flowchart-completion-text'
  | 'flowchart-completion-list'
  | 'multiple-choice'
  | 'multiple-select'
  | 'matching'
  | 'summary-completion-list'
  | 'visual-labelling';

export interface ListeningV2TaskTaxonomyEntry {
  readonly canonicalSlug: ListeningV2CanonicalTaskType;
  readonly label: string;
  readonly family: ListeningV2EngineeringFamily;
  readonly usesWordLimit: boolean;
  readonly usesOptionSet: boolean;
  readonly supportsMultiSlot: boolean;
}

export const LISTENING_V2_ENGINEERING_FAMILIES = [
  'completion',
  'structured-layout',
  'choice',
  'matching',
  'visual-spatial',
] as const satisfies readonly ListeningV2EngineeringFamily[];

export const LISTENING_V2_TASK_TAXONOMY: Readonly<
  Record<ListeningV2CanonicalTaskType, ListeningV2TaskTaxonomyEntry>
> = {
  'form-completion': {
    canonicalSlug: 'form-completion',
    label: 'Form Completion',
    family: 'completion',
    usesWordLimit: true,
    usesOptionSet: false,
    supportsMultiSlot: false,
  },
  'note-completion': {
    canonicalSlug: 'note-completion',
    label: 'Note Completion',
    family: 'completion',
    usesWordLimit: true,
    usesOptionSet: false,
    supportsMultiSlot: false,
  },
  'sentence-completion': {
    canonicalSlug: 'sentence-completion',
    label: 'Sentence Completion',
    family: 'completion',
    usesWordLimit: true,
    usesOptionSet: false,
    supportsMultiSlot: false,
  },
  'summary-completion-text': {
    canonicalSlug: 'summary-completion-text',
    label: 'Summary Completion (Text)',
    family: 'completion',
    usesWordLimit: true,
    usesOptionSet: false,
    supportsMultiSlot: false,
  },
  'short-answer': {
    canonicalSlug: 'short-answer',
    label: 'Short-Answer Questions',
    family: 'completion',
    usesWordLimit: true,
    usesOptionSet: false,
    supportsMultiSlot: true,
  },
  'table-completion': {
    canonicalSlug: 'table-completion',
    label: 'Table Completion',
    family: 'structured-layout',
    usesWordLimit: true,
    usesOptionSet: false,
    supportsMultiSlot: false,
  },
  'flowchart-completion-text': {
    canonicalSlug: 'flowchart-completion-text',
    label: 'Flow-chart Completion (Text)',
    family: 'structured-layout',
    usesWordLimit: true,
    usesOptionSet: false,
    supportsMultiSlot: false,
  },
  'flowchart-completion-list': {
    canonicalSlug: 'flowchart-completion-list',
    label: 'Flow-chart Completion (List)',
    family: 'structured-layout',
    usesWordLimit: false,
    usesOptionSet: true,
    supportsMultiSlot: false,
  },
  'multiple-choice': {
    canonicalSlug: 'multiple-choice',
    label: 'Multiple Choice (Single)',
    family: 'choice',
    usesWordLimit: false,
    usesOptionSet: true,
    supportsMultiSlot: false,
  },
  'multiple-select': {
    canonicalSlug: 'multiple-select',
    label: 'Multiple Choice (Multiple)',
    family: 'choice',
    usesWordLimit: false,
    usesOptionSet: true,
    supportsMultiSlot: true,
  },
  matching: {
    canonicalSlug: 'matching',
    label: 'Matching',
    family: 'matching',
    usesWordLimit: false,
    usesOptionSet: true,
    supportsMultiSlot: false,
  },
  'summary-completion-list': {
    canonicalSlug: 'summary-completion-list',
    label: 'Summary Completion (List)',
    family: 'matching',
    usesWordLimit: false,
    usesOptionSet: true,
    supportsMultiSlot: false,
  },
  'visual-labelling': {
    canonicalSlug: 'visual-labelling',
    label: 'Plan / Map / Diagram Labelling',
    family: 'visual-spatial',
    usesWordLimit: true,
    usesOptionSet: true,
    supportsMultiSlot: false,
  },
};

export const LISTENING_V2_CANONICAL_TASK_TYPES = Object.keys(
  LISTENING_V2_TASK_TAXONOMY,
) as readonly ListeningV2CanonicalTaskType[];

export type ListeningV2WordLimitRule =
  | 'one-word-only'
  | 'one-word-and-or-number'
  | 'two-words-only'
  | 'two-words-and-or-number'
  | 'three-words-only'
  | 'three-words-and-or-number'
  | 'number-only';

export interface ListeningV2WordLimitSpec {
  readonly rule: ListeningV2WordLimitRule;
  readonly maxWords: number;
  readonly allowNumber: boolean;
  readonly numberOnly: boolean;
  readonly instructionText: string;
}

export const LISTENING_V2_WORD_LIMIT_SPECS: Readonly<
  Record<ListeningV2WordLimitRule, ListeningV2WordLimitSpec>
> = {
  'one-word-only': {
    rule: 'one-word-only',
    maxWords: 1,
    allowNumber: false,
    numberOnly: false,
    instructionText: 'Write ONE WORD ONLY for each answer.',
  },
  'one-word-and-or-number': {
    rule: 'one-word-and-or-number',
    maxWords: 1,
    allowNumber: true,
    numberOnly: false,
    instructionText: 'Write ONE WORD AND/OR A NUMBER for each answer.',
  },
  'two-words-only': {
    rule: 'two-words-only',
    maxWords: 2,
    allowNumber: false,
    numberOnly: false,
    instructionText: 'Write NO MORE THAN TWO WORDS for each answer.',
  },
  'two-words-and-or-number': {
    rule: 'two-words-and-or-number',
    maxWords: 2,
    allowNumber: true,
    numberOnly: false,
    instructionText: 'Write NO MORE THAN TWO WORDS AND/OR A NUMBER for each answer.',
  },
  'three-words-only': {
    rule: 'three-words-only',
    maxWords: 3,
    allowNumber: false,
    numberOnly: false,
    instructionText: 'Write NO MORE THAN THREE WORDS for each answer.',
  },
  'three-words-and-or-number': {
    rule: 'three-words-and-or-number',
    maxWords: 3,
    allowNumber: true,
    numberOnly: false,
    instructionText: 'Write NO MORE THAN THREE WORDS AND/OR A NUMBER for each answer.',
  },
  'number-only': {
    rule: 'number-only',
    maxWords: 0,
    allowNumber: true,
    numberOnly: true,
    instructionText: 'Write A NUMBER ONLY for each answer.',
  },
};

export function getListeningV2TaskFamily(
  taskType: ListeningV2CanonicalTaskType,
): ListeningV2EngineeringFamily {
  return LISTENING_V2_TASK_TAXONOMY[taskType].family;
}
