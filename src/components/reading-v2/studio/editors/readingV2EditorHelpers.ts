import type { ReadingV2DerivedNumber } from '../../../../services/reading-v2/readingV2Numbering.service';
import { readReadingV2InstructionFacts } from '../../../../services/reading-v2/readingV2InstructionTemplates.service';
import {
  readingV2Ids,
  type ReadingV2Document,
  type ReadingV2Interaction,
  type ReadingV2OptionSet,
  type ReadingV2TaskGroup,
} from '../../../../types/readingV2.types';
import type { ReadingV2CanonicalTaskType } from '../../../../types/readingV2Taxonomy';

export interface ReadingV2EditorQuestionLinkTarget {
  readonly anchorId?: string;
  readonly interactionId?: string;
  readonly taskGroupId?: string;
  readonly source: 'question' | 'block' | 'diagnostic' | 'repair';
}

export interface ReadingV2TaskEditorProps {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interactions: readonly ReadingV2Interaction[];
  readonly optionSet?: ReadingV2OptionSet;
  readonly optionSets: Readonly<Record<string, ReadingV2OptionSet>>;
  readonly numberByInteractionId: ReadonlyMap<string, number>;
  readonly authoringNumbers: readonly ReadingV2DerivedNumber[];
  readonly selectedQuestionLink?: ReadingV2EditorQuestionLinkTarget | null;
  readonly editingLocked?: boolean;
  readonly onTaskGroupChange: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onInteractionRemove: (interactionId: string, taskGroup: ReadingV2TaskGroup) => void;
  readonly onOptionSetChange: (optionSet: ReadingV2OptionSet) => void;
  readonly onDocumentChange: (document: ReadingV2Document) => void;
  readonly onTableCompletionAction?: (outcome: string, metadata?: Record<string, string | number | boolean | undefined>) => void;
  readonly onQuestionLinkNavigation?: (target: ReadingV2EditorQuestionLinkTarget) => void;
  readonly onQuestionLinkRepair?: (outcome: string, metadata?: Record<string, string | number | boolean | undefined>) => void;
  readonly onAddQuestion: (taskGroup: ReadingV2TaskGroup) => void;
}

export const READING_V2_EDITOR_TASK_LABELS: Readonly<Record<ReadingV2CanonicalTaskType, string>> = {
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

export const ROMAN_OPTION_LABELS = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'] as const;
export const LETTER_OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'] as const;

export const getDefaultOptionLabels = (taskType: ReadingV2CanonicalTaskType): readonly string[] => {
  if (taskType === 'matching-headings') return ROMAN_OPTION_LABELS.slice(0, 8);
  if (taskType === 'summary-completion-list' || taskType === 'matching-information') return LETTER_OPTION_LABELS.slice(0, 8);
  if (taskType === 'matching-sentence-endings') return LETTER_OPTION_LABELS.slice(0, 7);
  if (taskType === 'matching-features') return LETTER_OPTION_LABELS.slice(0, 5);
  return LETTER_OPTION_LABELS.slice(0, 4);
};

export const getNextOptionLabel = (optionSet: ReadingV2OptionSet, taskType: ReadingV2CanonicalTaskType): string => {
  const candidates = taskType === 'matching-headings' ? ROMAN_OPTION_LABELS : LETTER_OPTION_LABELS;
  const used = new Set(optionSet.options.map((opt) => opt.label));
  return candidates.find((label) => !used.has(label)) ?? String(optionSet.options.length + 1);
};

export const createOptionSetForEditor = (
  taskGroup: ReadingV2TaskGroup,
  taskType: ReadingV2CanonicalTaskType,
): ReadingV2OptionSet => {
  const { responseShape } = taskGroup.answerRule;
  const optionSetId =
    responseShape.kind === 'single-choice' || responseShape.kind === 'multi-select' || responseShape.kind === 'matching'
      ? responseShape.optionSetId
      : readingV2Ids.optionSetId(`${taskGroup.taskGroupId}-options`);

  return {
    optionSetId,
    taskGroupId: taskGroup.taskGroupId,
    options: getDefaultOptionLabels(taskType).map((label) => ({
      optionId: `${optionSetId}-${label.toLowerCase()}`,
      label,
      text: '',
    })),
  };
};

export const updateOptionSetOption = (
  optionSet: ReadingV2OptionSet,
  optionIndex: number,
  patch: Partial<ReadingV2OptionSet['options'][number]>,
): ReadingV2OptionSet => ({
  ...optionSet,
  options: optionSet.options.map((opt, idx) => (idx === optionIndex ? { ...opt, ...patch } : opt)),
});

export const addOptionToSet = (optionSet: ReadingV2OptionSet, taskType: ReadingV2CanonicalTaskType): ReadingV2OptionSet => {
  const label = getNextOptionLabel(optionSet, taskType);
  return {
    ...optionSet,
    options: [...optionSet.options, { optionId: `${optionSet.optionSetId}-${label.toLowerCase()}`, label, text: '' }],
  };
};

export const removeOptionFromSet = (optionSet: ReadingV2OptionSet, optionId: string): ReadingV2OptionSet => ({
  ...optionSet,
  options: optionSet.options.filter((opt) => opt.optionId !== optionId),
});

export const withTaskGroupOptionSetRef = (
  taskGroup: ReadingV2TaskGroup,
  optionSetId: ReadingV2OptionSet['optionSetId'],
): ReadingV2TaskGroup =>
  taskGroup.optionSetRefs.includes(optionSetId)
    ? taskGroup
    : { ...taskGroup, optionSetRefs: [...taskGroup.optionSetRefs, optionSetId] };

export const getInteractionOptionSetId = (
  interaction: ReadingV2Interaction,
): ReadingV2OptionSet['optionSetId'] | null => {
  const { responseShape } = interaction;
  if (responseShape.kind === 'single-choice' || responseShape.kind === 'multi-select' || responseShape.kind === 'matching') {
    return responseShape.optionSetId;
  }
  return null;
};

export const getInteractionOptionSet = (
  interaction: ReadingV2Interaction,
  optionSets: Readonly<Record<string, ReadingV2OptionSet>>,
  fallbackOptionSet?: ReadingV2OptionSet,
): ReadingV2OptionSet | undefined => {
  const optionSetId = getInteractionOptionSetId(interaction);
  return optionSetId ? optionSets[optionSetId] ?? fallbackOptionSet : fallbackOptionSet;
};

export const parseAcceptedAnswers = (value: string): readonly string[] =>
  value
    .split('|')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
export const formatAcceptedAnswers = (answers: readonly string[] | undefined): string => answers?.join(' | ') ?? '';

export const setInteractionAnswerKey = (
  interaction: ReadingV2Interaction,
  answers: readonly string[],
  patch: Partial<ReadingV2Interaction['scoringRule']> = {},
): ReadingV2Interaction => ({
  ...interaction,
  scoringRule: {
    ...interaction.scoringRule,
    maxScore: interaction.scoringRule.maxScore > 0 ? interaction.scoringRule.maxScore : 1,
    acceptableAnswers: answers,
    ...patch,
  },
  placeholder: answers.length === 0,
});

export const answerMatchesOption = (answer: string, option: ReadingV2OptionSet['options'][number]): boolean =>
  answer === option.label || answer === option.optionId;

export const findSelectedOptionLabel = (answer: string | undefined, optionSet: ReadingV2OptionSet): string =>
  optionSet.options.find((opt) => opt.label === answer || opt.optionId === answer)?.label ?? answer ?? '';

/** Official IELTS judgement vocabularies — NEVER normalize TFNG into YNNG or vice versa. */
export const getJudgementVocabulary = (
  taskType: ReadingV2CanonicalTaskType,
): readonly { readonly label: string; readonly value: string }[] =>
  taskType === 'yes-no-not-given'
    ? [
        { label: 'YES', value: 'Yes' },
        { label: 'NO', value: 'No' },
        { label: 'NOT GIVEN', value: 'Not Given' },
      ]
    : [
        { label: 'TRUE', value: 'True' },
        { label: 'FALSE', value: 'False' },
        { label: 'NOT GIVEN', value: 'Not Given' },
      ];

export const INLINE_BLANK_MARKER = '_____';
export const BLANK_MARKER_PATTERN = /_{3,}|\[\s*(?:blank|\d+)\s*\]|\{\{\s*(?:blank|\d+)\s*\}\}/i;
const BLANK_MARKER_GLOBAL = /_{3,}|\[\s*(?:blank|\d+)\s*\]|\{\{\s*(?:blank|\d+)\s*\}\}/gi;

export const hasBlankMarker = (value: string | undefined): boolean => BLANK_MARKER_PATTERN.test(value ?? '');

export const normalizeVisibleBlankMarkers = (value: string | undefined): string =>
  (value ?? '').replace(BLANK_MARKER_GLOBAL, INLINE_BLANK_MARKER);

export const insertInlineBlankMarker = (
  value: string | undefined,
  selectionStart?: number,
  selectionEnd?: number,
): string => {
  const source = normalizeVisibleBlankMarkers(value);
  if (hasBlankMarker(source)) return source;
  const start = Math.max(0, Math.min(selectionStart ?? source.length, source.length));
  const end = Math.max(start, Math.min(selectionEnd ?? start, source.length));
  const before = source.slice(0, start).trimEnd();
  const after = source.slice(end).trimStart();
  return [before, INLINE_BLANK_MARKER, after].filter(Boolean).join(' ');
};

export const removeInlineBlankMarker = (value: string | undefined): string =>
  normalizeVisibleBlankMarkers(value).replace(BLANK_MARKER_PATTERN, '').replace(/\s{2,}/g, ' ').trim();

export const applyNoteTextFormat = (
  value: string | undefined,
  selectionStart: number | undefined,
  selectionEnd: number | undefined,
  format: 'bold' | 'italic' | 'underline' | 'bullet' | 'numbered',
): string => {
  const source = value ?? '';
  const start = Math.max(0, Math.min(selectionStart ?? source.length, source.length));
  const end = Math.max(start, Math.min(selectionEnd ?? start, source.length));
  const selected = source.slice(start, end);

  if (format === 'bullet' || format === 'numbered') {
    const lineStart = source.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const prefix = format === 'bullet' ? '- ' : '1. ';
    return `${source.slice(0, lineStart)}${prefix}${source.slice(lineStart)}`;
  }

  const wrappers: Readonly<Record<'bold' | 'italic' | 'underline', readonly [string, string]>> = {
    bold: ['**', '**'],
    italic: ['*', '*'],
    underline: ['__', '__'],
  };
  const [open, close] = wrappers[format];
  return `${source.slice(0, start)}${open}${selected || 'text'}${close}${source.slice(end)}`;
};

export const getDefaultWordLimitForEditor = (taskType: ReadingV2CanonicalTaskType): number =>
  taskType === 'note-completion' ? 1 : taskType === 'short-answer' ? 3 : 2;

const replaceReuseSentencesInText = (text: string, replacement: string | null): { readonly text: string; readonly replaced: boolean } => {
  let replaced = false;
  const nextLines: string[] = [];

  for (const line of text.split('\n')) {
    if (!readReadingV2InstructionFacts(line).optionReuse) {
      nextLines.push(line);
      continue;
    }

    const sentences = line.split(/(?<=[.!?])\s+/);
    let lineReplaced = false;
    const nextSentences: string[] = [];
    for (const sentence of sentences) {
      if (readReadingV2InstructionFacts(sentence).optionReuse) {
        if (!lineReplaced && replacement) {
          nextSentences.push(replacement);
        }
        lineReplaced = true;
        replaced = true;
      } else {
        nextSentences.push(sentence);
      }
    }

    if (!lineReplaced) {
      replaced = true;
      if (replacement) nextSentences.push(replacement);
    }

    const rebuilt = nextSentences.join(' ').trim();
    if (rebuilt) nextLines.push(rebuilt);
  }

  return { text: nextLines.join('\n'), replaced };
};

/**
 * Syncs `optionReuse` toggle cleanly into `instructionBlocks` using the same canonical
 * `readReadingV2InstructionFacts` recognizer as publish validation.
 */
export const syncOptionReuseInstructionBlocks = (
  instructionBlocks: ReadingV2TaskGroup['instructionBlocks'],
  nextReuse: 'allowed' | 'disallowed',
  taskType: ReadingV2CanonicalTaskType,
): ReadingV2TaskGroup['instructionBlocks'] => {
  const noun = taskType === 'matching-headings' ? 'heading' : 'letter';
  const phrase = nextReuse === 'allowed'
    ? `NB You may use any ${noun} more than once.`
    : `Use each ${noun} only once.`;

  if (instructionBlocks.length === 0) return instructionBlocks;

  let replacedAny = false;
  const updatedBlocks = instructionBlocks.map((block) => {
    if (!readReadingV2InstructionFacts(block.text).optionReuse) return block;
    const result = replaceReuseSentencesInText(block.text, replacedAny ? null : phrase);
    if (result.replaced) {
      replacedAny = true;
      return { ...block, text: result.text };
    }
    return block;
  });

  if (replacedAny) {
    return updatedBlocks;
  }

  if (nextReuse === 'allowed') {
    const lastIndex = instructionBlocks.length - 1;
    return instructionBlocks.map((block, index) =>
      index === lastIndex
        ? { ...block, text: block.text.trim() ? `${block.text.trim()}\n${phrase}` : phrase }
        : block,
    );
  }

  return instructionBlocks;
};
