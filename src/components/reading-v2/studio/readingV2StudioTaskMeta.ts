import type {
  ReadingV2Interaction,
  ReadingV2PassageParagraph,
  ReadingV2TaskGroup,
} from '../../../types/readingV2.types';
import type { ReadingV2CanonicalTaskType } from '../../../types/readingV2Taxonomy';
import { updateReadingV2InstructionLimits } from '../../../services/reading-v2/readingV2InstructionTemplates.service';

export interface ReadingV2BuildPassageSlot {
  readonly passageNumber: number;
  readonly sectionId?: string;
  readonly stimulusId?: string;
  readonly title: string;
  readonly text: string;
  readonly paragraphs: readonly ReadingV2PassageParagraph[];
  readonly questionGroupCount: number;
  readonly questionCount: number;
  readonly hasTitle: boolean;
  readonly hasText: boolean;
}

export interface ReadingV2QuestionLinkTarget {
  readonly anchorId?: string;
  readonly interactionId?: string;
  readonly taskGroupId?: string;
  readonly source: 'question' | 'block' | 'diagnostic' | 'repair';
}

export const TASK_TYPE_CATEGORIES: readonly {
  readonly category: string;
  readonly taskTypes: readonly ReadingV2CanonicalTaskType[];
}[] = [
  {
    category: 'Completion',
    taskTypes: [
      'sentence-completion',
      'summary-completion-text',
      'summary-completion-list',
      'note-completion',
      'table-completion',
      'flowchart-completion',
      'diagram-labeling',
    ],
  },
  {
    category: 'Judgement',
    taskTypes: ['true-false-not-given', 'yes-no-not-given'],
  },
  {
    category: 'Matching',
    taskTypes: [
      'matching-headings',
      'matching-information',
      'matching-features',
      'matching-sentence-endings',
    ],
  },
  {
    category: 'Choice',
    taskTypes: ['multiple-choice', 'multiple-select'],
  },
  {
    category: 'Short Answer',
    taskTypes: ['short-answer'],
  },
];

const TASK_TYPE_LABELS: Readonly<Record<ReadingV2CanonicalTaskType, string>> = {
  'sentence-completion': 'Sentence Completion',
  'summary-completion-text': 'Summary Completion: words from passage',
  'summary-completion-list': 'Summary Completion: choose from list',
  'note-completion': 'Note Completion',
  'table-completion': 'Table Completion',
  'flowchart-completion': 'Flowchart Completion',
  'diagram-labeling': 'Diagram Labelling',
  'true-false-not-given': 'True / False / Not Given',
  'yes-no-not-given': 'Yes / No / Not Given',
  'matching-headings': 'Matching Headings',
  'matching-information': 'Matching Information',
  'matching-features': 'Matching Features',
  'matching-sentence-endings': 'Matching Sentence Endings',
  'multiple-choice': 'Multiple Choice',
  'multiple-select': 'Multiple Selection',
  'short-answer': 'Short Answer Questions',
};

export const getReadingV2BuildTaskTypeLabel = (taskType: ReadingV2CanonicalTaskType): string =>
  TASK_TYPE_LABELS[taskType];

const INSTRUCTION_WORD_LIMIT_TASK_TYPES: readonly ReadingV2CanonicalTaskType[] = [
  'sentence-completion',
  'summary-completion-text',
  'note-completion',
  'table-completion',
  'flowchart-completion',
  'diagram-labeling',
  'short-answer',
];

export const showsInstructionWordLimit = (taskType: ReadingV2CanonicalTaskType): boolean =>
  INSTRUCTION_WORD_LIMIT_TASK_TYPES.includes(taskType);

export const getDefaultWordLimitForTaskType = (taskType: ReadingV2CanonicalTaskType): number =>
  taskType === 'note-completion' ? 1 : taskType === 'short-answer' ? 3 : 2;

export const IELTS_WORD_LIMIT_OPTIONS = [1, 2, 3] as const;

export const normalizeWordLimit = (wordLimit: number, fallback = 1): number =>
  Number.isFinite(wordLimit) ? Math.min(3, Math.max(1, Math.round(wordLimit))) : fallback;

export const withGroupWordLimit = (
  taskGroup: ReadingV2TaskGroup,
  wordLimit: number,
): ReadingV2TaskGroup => ({
  ...taskGroup,
  instructionBlocks: taskGroup.instructionBlocks.map((block) => ({
    ...block,
    text: updateReadingV2InstructionLimits(block.text, { wordLimit }),
  })),
  answerRule: {
    ...taskGroup.answerRule,
    wordLimit,
    responseShape:
      taskGroup.answerRule.responseShape.kind === 'free-text'
        ? { kind: 'free-text', wordLimit }
        : taskGroup.answerRule.responseShape,
  },
});

export const withInteractionWordLimit = (
  interaction: ReadingV2Interaction,
  wordLimit: number,
): ReadingV2Interaction => ({
  ...interaction,
  responseShape: { kind: 'free-text', wordLimit },
});

export const getInstructionWordLimitLabel = (taskType: ReadingV2CanonicalTaskType): string => {
  switch (taskType) {
    case 'sentence-completion':
      return 'Sentence completion word limit';
    case 'summary-completion-text':
      return 'Summary completion word limit';
    case 'note-completion':
      return 'Note completion word limit';
    default:
      return `${TASK_TYPE_LABELS[taskType]} word limit`;
  }
};
