import {
  readingV2Ids,
  type ReadingV2Anchor,
  type ReadingV2Document,
  type ReadingV2Interaction,
  type ReadingV2StimulusNode,
  type ReadingV2TaskGroup,
} from '../../../../types/readingV2.types';
import { readingV2CompletionAnswerViolatesRule } from '../../../../services/reading-v2/readingV2Validation.service';

export type FlowchartStimulus = ReadingV2StimulusNode & {
  readonly content: Extract<ReadingV2StimulusNode['content'], { readonly kind: 'flowchart-content' }>;
};

export type DiagramStimulus = ReadingV2StimulusNode & {
  readonly content: Extract<ReadingV2StimulusNode['content'], { readonly kind: 'diagram-content' }>;
};

export const isFlowchartStimulus = (stimulus: ReadingV2StimulusNode | undefined): stimulus is FlowchartStimulus =>
  stimulus?.content.kind === 'flowchart-content';

export const isDiagramStimulus = (stimulus: ReadingV2StimulusNode | undefined): stimulus is DiagramStimulus =>
  stimulus?.content.kind === 'diagram-content';

export const getFlowchartStimulus = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): FlowchartStimulus | undefined =>
  taskGroup.stimulusRefs.map((ref) => document.stimuli[ref.stimulusId]).find(isFlowchartStimulus);

export const getDiagramStimulus = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): DiagramStimulus | undefined =>
  taskGroup.stimulusRefs.map((ref) => document.stimuli[ref.stimulusId]).find(isDiagramStimulus);

export const findInteractionByAnchor = (
  interactions: readonly ReadingV2Interaction[],
  anchorId: string | undefined,
): ReadingV2Interaction | undefined =>
  anchorId ? interactions.find((interaction) => interaction.primaryAnchorId === anchorId) : undefined;

export const replaceStimulus = (
  document: ReadingV2Document,
  stimulus: ReadingV2StimulusNode,
): ReadingV2Document => ({
  ...document,
  stimuli: { ...document.stimuli, [stimulus.stimulusId]: stimulus },
});

export const createUniqueStructuredAnchorId = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  suffix: string,
): ReadingV2Anchor['anchorId'] => {
  const base = `${taskGroup.taskGroupId}-${suffix}`;
  let anchorId = readingV2Ids.anchorId(base);
  let index = 2;
  while (document.anchors[anchorId]) {
    anchorId = readingV2Ids.anchorId(`${base}-${index}`);
    index += 1;
  }
  return anchorId;
};

export const createUniqueStructuredInteractionId = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): ReadingV2Interaction['interactionId'] => {
  const base = `${taskGroup.taskGroupId}-structured-question-${taskGroup.interactionIds.length + 1}`;
  let interactionId = readingV2Ids.interactionId(base);
  let index = 2;
  while (document.interactions[interactionId]) {
    interactionId = readingV2Ids.interactionId(`${base}-${index}`);
    index += 1;
  }
  return interactionId;
};

const addAnchorToTaskGroupRef = (
  taskGroup: ReadingV2TaskGroup,
  stimulus: ReadingV2StimulusNode,
  anchorId: ReadingV2Anchor['anchorId'],
): ReadingV2TaskGroup => ({
  ...taskGroup,
  stimulusRefs: taskGroup.stimulusRefs.map((ref) =>
    ref.stimulusId === stimulus.stimulusId
      ? { ...ref, anchorIds: [...new Set([...(ref.anchorIds ?? []), anchorId])] }
      : ref,
  ),
});

const removeAnchorFromTaskGroupRef = (
  taskGroup: ReadingV2TaskGroup,
  stimulus: ReadingV2StimulusNode,
  anchorId: string,
): ReadingV2TaskGroup => ({
  ...taskGroup,
  stimulusRefs: taskGroup.stimulusRefs.map((ref) =>
    ref.stimulusId === stimulus.stimulusId
      ? { ...ref, anchorIds: (ref.anchorIds ?? []).filter((id) => id !== anchorId) }
      : ref,
  ),
});

export const addStructuredInteractionToDocument = (input: {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly stimulus: ReadingV2StimulusNode;
  readonly anchor: ReadingV2Anchor;
  readonly promptText: string;
}): ReadingV2Document => {
  const existing = Object.values(input.document.interactions).find(
    (item) => item.taskGroupId === input.taskGroup.taskGroupId && item.primaryAnchorId === input.anchor.anchorId,
  );
  if (existing) return input.document;

  const interactionId = createUniqueStructuredInteractionId(input.document, input.taskGroup);
  const currentTaskGroup = input.document.taskGroups[input.taskGroup.taskGroupId] ?? input.taskGroup;
  const structure = currentTaskGroup.officialTaskType === 'flowchart-completion' ? 'flowchart' : 'diagram';
  const nextTaskGroup = addAnchorToTaskGroupRef(
    { ...currentTaskGroup, interactionIds: [...currentTaskGroup.interactionIds, interactionId] },
    input.stimulus,
    input.anchor.anchorId,
  );

  return {
    ...input.document,
    anchors: { ...input.document.anchors, [input.anchor.anchorId]: input.anchor },
    taskGroups: { ...input.document.taskGroups, [nextTaskGroup.taskGroupId]: nextTaskGroup },
    interactions: {
      ...input.document.interactions,
      [interactionId]: {
        interactionId,
        taskGroupId: currentTaskGroup.taskGroupId,
        responseShape: { kind: 'structured-entry', structure },
        scoringRule: { maxScore: 1, acceptableAnswers: [] },
        reviewLabel: {},
        promptText: input.promptText,
        primaryAnchorId: input.anchor.anchorId,
        contextAnchorIds: [input.anchor.anchorId],
        placeholder: true,
      },
    },
  };
};

export const updateInteractionPromptForAnchor = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  anchorId: string | undefined,
  promptText: string,
): ReadingV2Document => {
  if (!anchorId) return document;
  const interaction = Object.values(document.interactions).find(
    (candidate) => candidate.taskGroupId === taskGroup.taskGroupId && candidate.primaryAnchorId === anchorId,
  );
  if (!interaction) return document;
  return {
    ...document,
    interactions: {
      ...document.interactions,
      [interaction.interactionId]: { ...interaction, promptText },
    },
  };
};

export const removeUnlinkedStructuredAnchor = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  stimulus: ReadingV2StimulusNode,
  anchorId: string | undefined,
): ReadingV2Document => {
  if (!anchorId) return document;
  const nextAnchors = { ...document.anchors };
  delete nextAnchors[anchorId];
  const nextTaskGroup = removeAnchorFromTaskGroupRef(taskGroup, stimulus, anchorId);
  return {
    ...document,
    anchors: nextAnchors,
    taskGroups: { ...document.taskGroups, [nextTaskGroup.taskGroupId]: nextTaskGroup },
    stimuli: {
      ...document.stimuli,
      [stimulus.stimulusId]: {
        ...stimulus,
        anchorIds: stimulus.anchorIds.filter((id) => id !== anchorId),
      },
    },
  };
};

export const moveStructuredItem = <T,>(items: readonly T[], fromIndex: number, toIndex: number): readonly T[] => {
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= items.length || toIndex >= items.length) return items;
  const next = [...items];
  const [item] = next.splice(fromIndex, 1);
  if (item === undefined) return items;
  next.splice(toIndex, 0, item);
  return next;
};

/**
 * Atomically reorders flowchart steps AND the task group's linked `interactionIds`
 * so question numbering follows the visible step order while preserving each interaction ID & key.
 */
export const reorderFlowchartStepsInDocument = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  stimulus: FlowchartStimulus,
  fromIndex: number,
  toIndex: number,
): ReadingV2Document => {
  const nextSteps = moveStructuredItem(stimulus.content.steps, fromIndex, toIndex);
  if (nextSteps === stimulus.content.steps) return document;

  const currentTaskGroup = document.taskGroups[taskGroup.taskGroupId] ?? taskGroup;
  const interactionIdByAnchor = new Map<string, ReadingV2Interaction['interactionId']>();
  for (const interactionId of currentTaskGroup.interactionIds) {
    const interaction = document.interactions[interactionId];
    if (interaction?.primaryAnchorId) {
      interactionIdByAnchor.set(interaction.primaryAnchorId, interactionId);
    }
  }

  const orderedStepInteractionIds: ReadingV2Interaction['interactionId'][] = [];
  for (const step of nextSteps) {
    if (!step.anchorId) continue;
    const interactionId = interactionIdByAnchor.get(step.anchorId);
    if (interactionId && !orderedStepInteractionIds.includes(interactionId)) {
      orderedStepInteractionIds.push(interactionId);
    }
  }
  const orderedSet = new Set(orderedStepInteractionIds);
  let stepCursor = 0;
  const nextInteractionIds = currentTaskGroup.interactionIds.map((id) =>
    orderedSet.has(id) ? orderedStepInteractionIds[stepCursor++]! : id,
  );

  return {
    ...replaceStimulus(document, {
      ...stimulus,
      content: { ...stimulus.content, steps: nextSteps },
    }),
    taskGroups: {
      ...document.taskGroups,
      [currentTaskGroup.taskGroupId]: {
        ...currentTaskGroup,
        interactionIds: nextInteractionIds,
      },
    },
  };
};

/**
 * Inverse of "Mark as Blank" for flowchart steps: removes the linked interaction and its anchor
 * references while keeping the step, its text, and its edges intact.
 */
export const clearFlowchartStepBlankInDocument = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  stimulus: FlowchartStimulus,
  stepId: string,
): ReadingV2Document => {
  const step = stimulus.content.steps.find((candidate) => candidate.stepId === stepId);
  if (!step?.anchorId) return document;
  const anchorId = step.anchorId;
  const currentTaskGroup = document.taskGroups[taskGroup.taskGroupId] ?? taskGroup;
  const linkedInteractionId = currentTaskGroup.interactionIds.find(
    (id) => document.interactions[id]?.primaryAnchorId === anchorId,
  );

  const nextInteractions = { ...document.interactions };
  if (linkedInteractionId) {
    delete nextInteractions[linkedInteractionId];
  }
  const nextAnchors = { ...document.anchors };
  delete nextAnchors[anchorId];

  const nextStimulus: FlowchartStimulus = {
    ...stimulus,
    anchorIds: stimulus.anchorIds.filter((id) => id !== anchorId),
    content: {
      ...stimulus.content,
      steps: stimulus.content.steps.map((current) => {
        if (current.stepId !== stepId) return current;
        const { anchorId: _removed, ...rest } = current;
        return rest;
      }),
    },
  };

  const nextTaskGroup: ReadingV2TaskGroup = removeAnchorFromTaskGroupRef(
    {
      ...currentTaskGroup,
      interactionIds: linkedInteractionId
        ? currentTaskGroup.interactionIds.filter((id) => id !== linkedInteractionId)
        : currentTaskGroup.interactionIds,
      validationState: {
        issues: currentTaskGroup.validationState.issues.filter(
          (issue) => issue.objectId !== linkedInteractionId && issue.objectId !== anchorId,
        ),
      },
    },
    nextStimulus,
    anchorId,
  );

  return {
    ...document,
    anchors: nextAnchors,
    interactions: nextInteractions,
    stimuli: { ...document.stimuli, [nextStimulus.stimulusId]: nextStimulus },
    taskGroups: { ...document.taskGroups, [nextTaskGroup.taskGroupId]: nextTaskGroup },
    validationState: {
      issues: document.validationState.issues.filter(
        (issue) => issue.objectId !== linkedInteractionId && issue.objectId !== anchorId,
      ),
    },
  };
};

/**
 * Computes staggered non-overlapping default coordinates for newly created diagram hotspots
 * so new pins never stack on top of each other at (50%, 50%).
 */
export const computeNextHotspotPosition = (
  existingHotspots: readonly { readonly xPercent: number; readonly yPercent: number }[],
): { readonly xPercent: number; readonly yPercent: number } => {
  const presets: readonly { readonly xPercent: number; readonly yPercent: number }[] = [
    { xPercent: 25, yPercent: 25 },
    { xPercent: 72, yPercent: 25 },
    { xPercent: 25, yPercent: 52 },
    { xPercent: 72, yPercent: 52 },
    { xPercent: 25, yPercent: 78 },
    { xPercent: 72, yPercent: 78 },
    { xPercent: 50, yPercent: 35 },
    { xPercent: 50, yPercent: 68 },
  ];
  const isOccupied = (x: number, y: number) =>
    existingHotspots.some((h) => Math.abs(h.xPercent - x) < 7 && Math.abs(h.yPercent - y) < 7);

  for (const candidate of presets) {
    if (!isOccupied(candidate.xPercent, candidate.yPercent)) return candidate;
  }
  const baseIndex = existingHotspots.length;
  for (let attempt = 0; attempt < 48; attempt += 1) {
    const idx = baseIndex + attempt;
    const xPercent = 14 + ((idx * 19) % 72);
    const yPercent = 14 + ((idx * 17) % 72);
    if (!isOccupied(xPercent, yPercent)) {
      return { xPercent, yPercent };
    }
  }
  return {
    xPercent: 14 + ((baseIndex * 19) % 72),
    yPercent: 14 + ((baseIndex * 17) % 72),
  };
};

export const findWordLimitExceededAnswers = (
  answers: readonly string[] | undefined,
  wordLimit: number | undefined,
  taskGroup?: ReadingV2TaskGroup,
): readonly string[] => {
  if (!wordLimit || wordLimit < 1 || !answers) return [];
  return answers.filter((ans) => ans.trim().length > 0 && readingV2CompletionAnswerViolatesRule(ans, wordLimit, taskGroup));
};
