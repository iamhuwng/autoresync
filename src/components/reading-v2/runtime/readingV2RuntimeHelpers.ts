import type {
  ReadingV2DerivedProjection,
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedOptionSet,
  ReadingV2ProjectedStimulus,
  ReadingV2ProjectedTaskGroup,
} from '../../../services/reading-v2/readingV2Projection.service';
import {
  getReadingV2InstructionText,
  readReadingV2InstructionFacts,
  readReadingV2WordLimitText,
  readingV2InstructionLooksStandard,
  type ReadingV2InstructionSemantics,
} from '../../../services/reading-v2/readingV2InstructionTemplates.service';
import {
  READING_V2_TASK_TAXONOMY,
  type ReadingV2CanonicalTaskType,
} from '../../../types/readingV2Taxonomy';
import type {
  ProjectedNoteCompletionLayout,
  ProjectedSummaryListLayout,
  ProjectedSummaryTextLayout,
  ReadingV2AnswerValue,
  ReadingV2ProjectedSection,
  ReadingV2RuntimeState,
  ReadingV2RuntimeSubmitPayload,
} from './readingV2Runtime.types';

export const RUNTIME_STATES: Record<ReadingV2RuntimeState, { title: string; message: string }> = {
  ready: {
    title: 'Ready',
    message: 'Reading runtime is ready.',
  },
  loading: {
    title: 'Loading Reading material',
    message: 'Preparing the Reading passage and questions.',
  },
  empty: {
    title: 'No Reading content',
    message: 'This projection has no sections, passages, or task groups.',
  },
  'missing-projection': {
    title: 'Reading material unavailable',
    message: 'The launch surface did not provide a Reading V2 projection.',
  },
  'permission-denied': {
    title: 'Permission required',
    message: 'This Reading material is not available for the current student.',
  },
  'network-failure': {
    title: 'Connection problem',
    message: 'The Reading projection could not be loaded. Try again from the existing launch surface.',
  },
  'submit-pending': {
    title: 'Submitting answers',
    message: 'Your Reading answers are being submitted.',
  },
  'submit-failure': {
    title: 'Submit failed',
    message: 'Your answers are still on this device. Try submitting again.',
  },
  'duplicate-submit': {
    title: 'Already submitted',
    message: 'This Reading attempt has already been submitted.',
  },
  'submit-success': {
    title: 'Submitted',
    message: 'Your Reading answers were submitted.',
  },
};

const DIAG_PREFIX = '[Diag][ReadingV2Runtime]';

export const logRuntimeDiagnostic = (
  event: string,
  payload: Record<string, unknown>,
): void => {
  if (!import.meta.env.DEV || import.meta.env.MODE === 'test') {
    return;
  }

  console.log(`${DIAG_PREFIX} ${event}`, payload);
};

export const asArray = (value: ReadingV2AnswerValue | undefined): readonly string[] =>
  typeof value === 'string' ? [value] : value ?? [];

export const isAnswered = (value: ReadingV2AnswerValue | undefined): boolean =>
  typeof value === 'string' ? value.trim().length > 0 : Boolean(value?.length);

export const isInteractionComplete = (
  interaction: ReadingV2ProjectedInteraction,
  value: ReadingV2AnswerValue | undefined,
): boolean => {
  if (interaction.responseShape.kind === 'multi-select') {
    return asArray(value).length === interaction.responseShape.selectionLimit;
  }

  return isAnswered(value);
};

export const getOptionSet = (
  optionSets: readonly ReadingV2ProjectedOptionSet[],
  optionSetId: string,
): ReadingV2ProjectedOptionSet | undefined =>
  optionSets.find((optionSet) => optionSet.optionSetId === optionSetId);

export const getOptionSubmissionValue = (
  optionSets: readonly ReadingV2ProjectedOptionSet[],
  optionSetId: string,
  optionId: string,
): string => {
  const option = getOptionSet(optionSets, optionSetId)?.options.find((entry) => entry.optionId === optionId);
  return option?.label?.trim() || option?.text?.trim() || optionId;
};

export const getSubmissionAnswerValue = (
  interaction: ReadingV2ProjectedInteraction,
  value: ReadingV2AnswerValue,
  optionSets: readonly ReadingV2ProjectedOptionSet[],
): ReadingV2AnswerValue => {
  const { responseShape } = interaction;

  switch (responseShape.kind) {
    case 'single-choice':
    case 'matching':
      return typeof value === 'string'
        ? getOptionSubmissionValue(optionSets, responseShape.optionSetId, value)
        : value;
    case 'multi-select':
      return asArray(value).map((optionId) => getOptionSubmissionValue(
        optionSets,
        responseShape.optionSetId,
        optionId,
      ));
    default:
      return value;
  }
};

export const buildReadingV2SubmitPayload = (
  runtimeProjection: ReadingV2DerivedProjection,
  allInteractions: readonly ReadingV2ProjectedInteraction[],
  answers: Readonly<Record<string, ReadingV2AnswerValue>>,
): ReadingV2RuntimeSubmitPayload => ({
  projectionId: runtimeProjection.projectionId,
  sourceSnapshotVersionId: runtimeProjection.sourceSnapshotVersionId,
  materialId: runtimeProjection.materialId,
  answers: allInteractions
    .filter((interaction) => isAnswered(answers[interaction.interactionId]))
    .map((interaction) => ({
      interactionId: interaction.interactionId,
      taskGroupId: interaction.taskGroupId,
      visibleNumber: interaction.displayNumber,
      value: getSubmissionAnswerValue(
        interaction,
        answers[interaction.interactionId] ?? '',
        runtimeProjection.content.optionSets,
      ),
    })),
});

export const getPrimaryStimulus = (
  taskGroup: ReadingV2ProjectedTaskGroup,
  stimuli: readonly ReadingV2ProjectedStimulus[],
): ReadingV2ProjectedStimulus | undefined => {
  const primaryRef = taskGroup.stimulusRefs[0];
  return primaryRef ? stimuli.find((stimulus) => stimulus.stimulusId === primaryRef.stimulusId) : undefined;
};

export const getSectionStimulus = (
  section: ReadingV2ProjectedSection,
  stimuli: readonly ReadingV2ProjectedStimulus[],
): ReadingV2ProjectedStimulus | undefined => {
  const stimulusId = section.stimulusIds[0];
  return stimulusId ? stimuli.find((stimulus) => stimulus.stimulusId === stimulusId) : undefined;
};

export const getSectionTaskGroups = (
  section: ReadingV2ProjectedSection,
  taskGroups: readonly ReadingV2ProjectedTaskGroup[],
): readonly ReadingV2ProjectedTaskGroup[] =>
  section.taskGroupIds
    .map((taskGroupId) => taskGroups.find((taskGroup) => taskGroup.taskGroupId === taskGroupId))
    .filter((taskGroup): taskGroup is ReadingV2ProjectedTaskGroup => Boolean(taskGroup));

export const getTaskGroupRange = (taskGroup: ReadingV2ProjectedTaskGroup): string => {
  const first = taskGroup.interactions[0]?.displayNumber;
  const lastInteraction = taskGroup.interactions[taskGroup.interactions.length - 1];
  const last = lastInteraction?.displayNumberEnd ?? lastInteraction?.displayNumber;
  if (!first) {
    return 'Questions';
  }
  return first === last ? `Question ${first}` : `Questions ${first}-${last}`;
};

export const getSectionRange = (taskGroups: readonly ReadingV2ProjectedTaskGroup[]): string => {
  const interactions = taskGroups.flatMap((taskGroup) => taskGroup.interactions);
  const first = interactions[0]?.displayNumber;
  const lastInteraction = interactions[interactions.length - 1];
  const last = lastInteraction?.displayNumberEnd ?? lastInteraction?.displayNumber;
  if (!first) {
    return 'Questions';
  }
  return first === last ? `Q${first}` : `Q${first}-${last}`;
};

export const getInteractionQuestionLabel = (interaction: ReadingV2ProjectedInteraction): string =>
  interaction.displayNumberEnd && interaction.displayNumberEnd > interaction.displayNumber
    ? `Questions ${interaction.displayNumber}-${interaction.displayNumberEnd}`
    : `Question ${interaction.displayNumber}`;

export const getInteractionQuestionNumbers = (
  interaction: ReadingV2ProjectedInteraction,
): readonly number[] => {
  const start = interaction.displayNumber;
  const end = interaction.displayNumberEnd;
  if (typeof end === 'number' && Number.isFinite(end) && end > start) {
    return Array.from({ length: end - start + 1 }, (_, index) => start + index);
  }
  return [start];
};

export const isInteractionSlotAnswered = (
  interaction: ReadingV2ProjectedInteraction,
  value: ReadingV2AnswerValue | undefined,
  slotIndex: number,
): boolean => {
  if (interaction.responseShape.kind === 'multi-select') {
    const selected = asArray(value).filter((entry) => entry.trim().length > 0);
    return slotIndex < selected.length;
  }
  return isInteractionComplete(interaction, value);
};

export const getQuestionAnchorId = (displayNumber: number): string => `reading-v2-question-${displayNumber}`;

export const getPassageLabel = (index: number): string => `Passage ${index + 1}`;

export const getParagraphDisplayLabel = (label: string | undefined): string | null => {
  const trimmed = label?.trim();
  if (!trimmed) {
    return null;
  }

  const letterMatch = trimmed.match(/^(?:paragraph\s*)?([a-z])$/i);
  if (letterMatch?.[1]) {
    return letterMatch[1].toUpperCase();
  }

  const numericMatch = trimmed.match(/^(?:paragraph\s*)?\d+$/i);
  if (numericMatch) {
    return null;
  }

  return trimmed;
};

export const getPromptText = (
  interaction: ReadingV2ProjectedInteraction,
  taskGroup: ReadingV2ProjectedTaskGroup,
  stimulus?: ReadingV2ProjectedStimulus,
): string => {
  if (interaction.promptText?.trim()) {
    return interaction.promptText.trim();
  }

  if (taskGroup.engineeringFamily === 'completion' || taskGroup.engineeringFamily === 'binary-judgement') {
    return `Question ${interaction.displayNumber}`;
  }

  if (!stimulus) {
    return `Question ${interaction.displayNumber}`;
  }

  if (stimulus.content.kind === 'passage-content') {
    const paragraph = stimulus.content.paragraphs.find(
      (entry) => entry.anchorId === interaction.primaryAnchorId,
    );
    return paragraph?.text ?? `Question ${interaction.displayNumber}`;
  }

  if (stimulus.content.kind === 'table-content') {
    const cell = stimulus.content.rows.flat().find(
      (entry) => entry.anchorId === interaction.primaryAnchorId
        || Boolean(entry.anchorIds?.some((anchorId) => anchorId === interaction.primaryAnchorId)),
    );
    return cell?.text || `Table blank ${interaction.displayNumber}`;
  }

  if (stimulus.content.kind === 'flowchart-content') {
    const step = stimulus.content.steps.find((entry) => entry.anchorId === interaction.primaryAnchorId);
    return step?.text ?? `Flow step ${interaction.displayNumber}`;
  }

  if (stimulus.content.kind === 'diagram-content') {
    const hotspot = stimulus.content.hotspots.find(
      (entry) => entry.anchorId === interaction.primaryAnchorId,
    );
    return hotspot?.label ?? `Diagram target ${interaction.displayNumber}`;
  }

  return `Question ${interaction.displayNumber}`;
};

export const splitProjectedSummaryPrompt = (source?: string): { before: string; after: string } => {
  const text = source ?? '';
  const match = /(\[blank\]|_{3,})/i.exec(text);
  if (!match || match.index === undefined) {
    return { before: text, after: '' };
  }

  return {
    before: text.slice(0, match.index).trimEnd(),
    after: text.slice(match.index + match[0].length).trimStart(),
  };
};

export const joinProjectedSummarySegments = (left: string | undefined, right: string | undefined): string =>
  [left?.trim(), right?.trim()].filter(Boolean).join(' ');

export const deriveProjectedSummaryListSegments = (
  interactions: readonly ReadingV2ProjectedInteraction[],
): readonly string[] => {
  if (interactions.length === 0) {
    return [''];
  }

  const segments: string[] = [];
  interactions.forEach((interaction, index) => {
    const promptParts = splitProjectedSummaryPrompt(interaction.promptText);
    if (index === 0) {
      segments.push(promptParts.before);
    } else {
      segments[index] = joinProjectedSummarySegments(segments[index], promptParts.before);
    }
    segments[index + 1] = joinProjectedSummarySegments(segments[index + 1], promptParts.after);
  });

  return segments;
};

export const normalizeProjectedSummarySegments = (
  segments: readonly string[] | undefined,
  interactions: readonly ReadingV2ProjectedInteraction[],
): readonly string[] => {
  const fallback = deriveProjectedSummaryListSegments(interactions);
  return Array.from({ length: interactions.length + 1 }, (_, index) =>
    (segments?.[index] ?? fallback[index] ?? '').trim(),
  );
};

export const parseProjectedSummaryListLayout = (
  taskGroup: ReadingV2ProjectedTaskGroup,
): ProjectedSummaryListLayout | null => {
  if (taskGroup.officialTaskType !== 'summary-completion-list') {
    return null;
  }

  if (taskGroup.layoutHint) {
    try {
      const parsed = JSON.parse(taskGroup.layoutHint) as Partial<ProjectedSummaryListLayout> & { readonly kind?: string };
      if (parsed.kind === 'summary-list' && Array.isArray(parsed.segments)) {
        return {
          kind: 'summary-list',
          segments: normalizeProjectedSummarySegments(parsed.segments, taskGroup.interactions),
        };
      }
    } catch {
      // Student runtime can still render from interaction prompts when an authoring hint is malformed.
    }
  }

  return {
    kind: 'summary-list',
    segments: normalizeProjectedSummarySegments(undefined, taskGroup.interactions),
  };
};

export const parseProjectedSummaryTextLayout = (
  taskGroup: ReadingV2ProjectedTaskGroup,
): ProjectedSummaryTextLayout | null => {
  if (taskGroup.officialTaskType !== 'summary-completion-text') {
    return null;
  }

  if (taskGroup.layoutHint) {
    try {
      const parsed = JSON.parse(taskGroup.layoutHint) as Partial<ProjectedSummaryTextLayout> & { readonly kind?: string };
      if (parsed.kind === 'summary-text' && Array.isArray(parsed.segments)) {
        return {
          kind: 'summary-text',
          segments: normalizeProjectedSummarySegments(parsed.segments, taskGroup.interactions),
        };
      }
    } catch {
      // Student runtime can still render from interaction prompts when an authoring hint is malformed.
    }
  }

  return {
    kind: 'summary-text',
    segments: normalizeProjectedSummarySegments(undefined, taskGroup.interactions),
  };
};

export const parseProjectedNoteCompletionLayout = (
  taskGroup: ReadingV2ProjectedTaskGroup,
): ProjectedNoteCompletionLayout | null => {
  if (taskGroup.officialTaskType !== 'note-completion') {
    return null;
  }

  if (taskGroup.layoutHint) {
    try {
      const parsed = JSON.parse(taskGroup.layoutHint) as Partial<ProjectedNoteCompletionLayout> & { readonly kind?: string };
      if (parsed.kind === 'note-completion-layout') {
        return {
          kind: 'note-completion-layout',
          subheading: parsed.subheading,
          sections: Array.isArray(parsed.sections)
            ? parsed.sections
                .map((section) => ({
                  heading: typeof section.heading === 'string' ? section.heading : undefined,
                  questionNumbers: Array.isArray(section.questionNumbers)
                    ? section.questionNumbers.filter((value: unknown): value is number =>
                        typeof value === 'number' && Number.isFinite(value),
                      )
                    : [],
                }))
                .filter((section) => section.heading?.trim() || section.questionNumbers.length > 0)
            : undefined,
        };
      }
    } catch {
      // Notes can still render from prompt text if the layout hint is unavailable.
    }
  }

  return { kind: 'note-completion-layout' };
};

export const noteCompletionSections = (
  taskGroup: ReadingV2ProjectedTaskGroup,
  layout: ProjectedNoteCompletionLayout,
): readonly {
  readonly heading?: string;
  readonly interactions: readonly ReadingV2ProjectedInteraction[];
}[] => {
  const interactionsByNumber = new Map(
    taskGroup.interactions.map((interaction) => [interaction.displayNumber, interaction]),
  );
  const usedInteractionIds = new Set<string>();
  const sections = (layout.sections ?? [])
    .map((section) => {
      const interactions = (section.questionNumbers ?? [])
        .map((questionNumber) => interactionsByNumber.get(questionNumber))
        .filter((interaction): interaction is ReadingV2ProjectedInteraction => Boolean(interaction));

      interactions.forEach((interaction) => usedInteractionIds.add(interaction.interactionId));

      return {
        heading: section.heading?.trim() || undefined,
        interactions,
      };
    })
    .filter((section) => section.heading || section.interactions.length > 0);
  const unassigned = taskGroup.interactions.filter((interaction) => !usedInteractionIds.has(interaction.interactionId));

  if (sections.length === 0) {
    return [{ interactions: taskGroup.interactions }];
  }

  return unassigned.length > 0
    ? [...sections, { interactions: unassigned }]
    : sections;
};

export const getInteractionAnchorIds = (
  interaction: ReadingV2ProjectedInteraction,
): readonly string[] => [
  ...(interaction.primaryAnchorId ? [interaction.primaryAnchorId] : []),
  ...(interaction.contextAnchorIds ?? []),
];

export const getAnchoredInteraction = (
  taskGroup: ReadingV2ProjectedTaskGroup,
  anchorId: string | undefined,
): ReadingV2ProjectedInteraction | undefined => {
  if (!anchorId) {
    return undefined;
  }

  return taskGroup.interactions.find((interaction) =>
    getInteractionAnchorIds(interaction).some((candidate) => candidate === anchorId),
  );
};

export const getTaskGroupWordLimit = (taskGroup: ReadingV2ProjectedTaskGroup): number | undefined => {
  if (typeof taskGroup.wordLimit === 'number') {
    return taskGroup.wordLimit;
  }

  const legacyAnswerRuleWordLimit = (
    taskGroup as { readonly answerRule?: { readonly wordLimit?: number } }
  ).answerRule?.wordLimit;
  if (typeof legacyAnswerRuleWordLimit === 'number') {
    return legacyAnswerRuleWordLimit;
  }

  const freeTextInteraction = taskGroup.interactions.find(
    (interaction) => interaction.responseShape.kind === 'free-text',
  );

  return freeTextInteraction?.responseShape.kind === 'free-text'
    ? freeTextInteraction.responseShape.wordLimit
    : undefined;
};

export const getTaskGroupOptionReuse = (
  taskGroup: ReadingV2ProjectedTaskGroup,
): 'allowed' | 'disallowed' | undefined => {
  const matching = taskGroup.interactions.find(
    (interaction) => interaction.responseShape.kind === 'matching',
  )?.responseShape;
  if (matching?.kind === 'matching' && matching.optionReuse) {
    return matching.optionReuse;
  }

  if (taskGroup.optionReuse) {
    return taskGroup.optionReuse;
  }

  const legacyGroup = taskGroup as {
    readonly optionReuse?: 'allowed' | 'disallowed';
    readonly answerRule?: { readonly optionReuse?: 'allowed' | 'disallowed' };
  };
  const legacyReuse = legacyGroup.optionReuse ?? legacyGroup.answerRule?.optionReuse;
  if (legacyReuse) {
    return legacyReuse;
  }

  const instructionText = taskGroup.instructionBlocks.map((block) => block.text).join('\n');
  return readReadingV2InstructionFacts(instructionText).optionReuse;
};

export const isTaskGroupOptionReuseAllowed = (
  taskGroup: ReadingV2ProjectedTaskGroup,
): boolean => getTaskGroupOptionReuse(taskGroup) === 'allowed';

export const getTaskGroupSelectionLimit = (taskGroup: ReadingV2ProjectedTaskGroup): number | undefined => {
  const multiSelectInteraction = taskGroup.interactions.find(
    (interaction) => interaction.responseShape.kind === 'multi-select',
  );

  return multiSelectInteraction?.responseShape.kind === 'multi-select'
    ? multiSelectInteraction.responseShape.selectionLimit
    : undefined;
};

export const isCanonicalTaskType = (taskType: string): taskType is ReadingV2CanonicalTaskType =>
  taskType in READING_V2_TASK_TAXONOMY;

export const getTaskGroupQuestionRange = (
  taskGroup: ReadingV2ProjectedTaskGroup,
): ReadingV2InstructionSemantics['questionRange'] | undefined => {
  const numbers = taskGroup.interactions
    .flatMap((interaction) => [interaction.displayNumber, interaction.displayNumberEnd ?? interaction.displayNumber])
    .filter((number) => Number.isFinite(number));

  if (numbers.length === 0) {
    return undefined;
  }

  return {
    start: Math.min(...numbers),
    end: Math.max(...numbers),
  };
};

export const getRuntimeInstructionSemantics = (
  taskGroup: ReadingV2ProjectedTaskGroup,
  sourceText?: string,
): ReadingV2InstructionSemantics => {
  const authored = taskGroup.instructionBlocks.map((block) => block.text).join('\n');
  const facts = { ...readReadingV2InstructionFacts(authored), ...readReadingV2InstructionFacts(sourceText ?? '') };
  const rangePattern = /\b([A-Z]|[ivxlcdm]+)\s*[-–—]\s*([A-Z]|[ivxlcdm]+)\b/i;
  const labels = sourceText?.match(rangePattern) ?? authored.match(rangePattern);
  const labelRange = labels ? `${labels[1]}-${labels[2]}` : undefined;
  const optionReuse = getTaskGroupOptionReuse(taskGroup);
  return {
    questionRange: getTaskGroupQuestionRange(taskGroup),
    wordLimit: getTaskGroupWordLimit(taskGroup),
    wordLimitText: readReadingV2WordLimitText(sourceText ?? '') ?? readReadingV2WordLimitText(authored),
    selectionLimit: facts.selectionLimit ?? getTaskGroupSelectionLimit(taskGroup),
    optionLabelRange: labelRange,
    referenceLabelRange: labelRange,
    reuseAllowed: facts.optionReuse
      ? facts.optionReuse === 'allowed'
      : optionReuse
        ? optionReuse === 'allowed'
        : undefined,
  };
};

export const getRuntimeInstructionText = (
  taskGroup: ReadingV2ProjectedTaskGroup,
  text: string,
): string => {
  const baseText = text.trim();
  if (!isCanonicalTaskType(taskGroup.officialTaskType)) {
    return baseText;
  }

  const semantics = getRuntimeInstructionSemantics(taskGroup, baseText);
  if (!baseText || readingV2InstructionLooksStandard(taskGroup.officialTaskType, baseText, semantics)) {
    return getReadingV2InstructionText(taskGroup.officialTaskType, semantics);
  }

  return baseText;
};

export const getMatchingReferenceLabel = (taskType: string): string => {
  switch (taskType) {
    case 'matching-headings':
      return 'Matching headings reference list';
    case 'matching-information':
      return 'Paragraph reference list';
    case 'matching-features':
      return 'Matching features reference list';
    case 'matching-sentence-endings':
      return 'Matching endings reference list';
    default:
      return 'Matching option reference list';
  }
};

export const getMatchingSelectPlaceholder = (taskType: string): string => {
  switch (taskType) {
    case 'matching-headings':
      return 'Select heading';
    case 'matching-information':
      return 'Select paragraph';
    case 'matching-sentence-endings':
      return 'Select ending';
    default:
      return 'Select option';
  }
};

export const formatRuntimeSeconds = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`;

export const formatInsperaClock = (seconds: number): string => {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

export const formatInsperaHeaderTimer = (seconds: number, revealExact = false): string => {
  const safe = Math.max(0, Math.floor(seconds));
  if (revealExact || safe <= 120) {
    return formatInsperaClock(safe);
  }
  const mins = Math.ceil(safe / 60);
  return `${mins} ${mins === 1 ? 'minute' : 'minutes'} left`;
};

export const fontSizeToTextSizePreset = (fontSize: number): 'regular' | 'large' | 'xlarge' => {
  if (fontSize >= 20) return 'xlarge';
  if (fontSize >= 17) return 'large';
  return 'regular';
};

export const textSizePresetToFontSize = (preset: 'regular' | 'large' | 'xlarge'): number => {
  if (preset === 'xlarge') return 21;
  if (preset === 'large') return 18;
  return 16;
};

export const lineHeightToSpacingPreset = (lineHeight: number): 'compact' | 'normal' | 'relaxed' => {
  if (lineHeight <= 1.45) return 'compact';
  if (lineHeight >= 1.8) return 'relaxed';
  return 'normal';
};

export const spacingPresetToLineHeight = (preset: 'compact' | 'normal' | 'relaxed'): number => {
  if (preset === 'compact') return 1.4;
  if (preset === 'relaxed') return 1.9;
  return 1.6;
};

export interface ReadingV2SlotProgress {
  readonly answeredSlots: number;
  readonly totalSlots: number;
}

export const countReadingV2AnsweredSlots = (
  interactions: readonly ReadingV2ProjectedInteraction[],
  answers: Readonly<Record<string, ReadingV2AnswerValue>>,
): ReadingV2SlotProgress => {
  let answeredSlots = 0;
  let totalSlots = 0;

  for (const interaction of interactions) {
    const numbers = getInteractionQuestionNumbers(interaction);
    const isMultiSlot = numbers.length > 1;
    const value = answers[interaction.interactionId];
    totalSlots += numbers.length;
    for (let slotIndex = 0; slotIndex < numbers.length; slotIndex += 1) {
      const answered = isMultiSlot && interaction.responseShape.kind === 'multi-select'
        ? isInteractionSlotAnswered(interaction, value, slotIndex)
        : isInteractionComplete(interaction, value);
      if (answered) {
        answeredSlots += 1;
      }
    }
  }

  return { answeredSlots, totalSlots };
};
