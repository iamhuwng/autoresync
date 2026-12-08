import {
  readingV2Ids,
  type ReadingV2Anchor,
  type ReadingV2Document,
  type ReadingV2Interaction,
  type ReadingV2OptionSet,
  type ReadingV2StimulusNode,
  type ReadingV2TaskGroup,
} from '../../types/readingV2.types';
import {
  createOptionSetForTaskType,
  createResponseShapeForTaskType,
  hasTeacherAnswerKey,
} from './readingV2StudioFactories';

export {
  createBlankReadingV2Document,
  createDefaultReadingV2StudioMetadata,
  createOptionSetForTaskType,
  createReadingV2ManualPassage,
  createResponseShapeForTaskType,
  ensurePassageDocument,
  getFirstPassageStimulusId,
  getFirstTaskGroupId,
  getPassageIdsByNumber,
  getPassageText,
  getReadingV2StudioModeLabel,
  getSectionIdForStimulus,
  hasTeacherAnswerKey,
  makeUniqueReadingV2Id,
  normalizeStructuredDocumentThroughEditorBlocks,
  remapOptionResponseShape,
  summarizeStructuredTaskState,
  type ReadingV2EditorBlockNormalizationResult,
  type ReadingV2StructuredTaskStateSummary,
} from './readingV2StudioFactories';
export { createManualReadingV2TaskGroup } from './readingV2StudioTaskGroupFactory';
export {
  convertReadingV2PassageBlock,
  removeReadingV2ManualPassage,
  reorderReadingV2LinkedStimuli,
  reorderReadingV2TopLevelTaskGroups,
  updateReadingV2PassageText,
  updateReadingV2PassageTitle,
  type ReadingV2PassageBlockKind,
} from './readingV2StudioPassageMutations';
export { duplicateTaskGroup } from './readingV2StudioGroupDuplication';

export const updateTaskGroup = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): ReadingV2Document => ({
  ...document,
  taskGroups: { ...document.taskGroups, [taskGroup.taskGroupId]: taskGroup },
});

export const updateInteraction = (
  document: ReadingV2Document,
  interaction: ReadingV2Interaction,
): ReadingV2Document => ({
  ...document,
  interactions: { ...document.interactions, [interaction.interactionId]: interaction },
});

export const updateInteractionWithAnswerKeyCleanup = (
  document: ReadingV2Document,
  interaction: ReadingV2Interaction,
): ReadingV2Document => {
  const nextInteraction = hasTeacherAnswerKey(interaction)
    ? { ...interaction, placeholder: false }
    : interaction;
  const taskGroup = document.taskGroups[nextInteraction.taskGroupId];
  const nextDocument: ReadingV2Document = {
    ...document,
    validationState: {
      issues: document.validationState.issues.filter((issue) => issue.objectId !== nextInteraction.interactionId),
    },
  };

  if (!taskGroup) {
    return updateInteraction(nextDocument, nextInteraction);
  }

  return updateInteraction(
    updateTaskGroup(nextDocument, {
      ...taskGroup,
      validationState: {
        issues: taskGroup.validationState.issues.filter((issue) => issue.objectId !== nextInteraction.interactionId),
      },
    }),
    nextInteraction,
  );
};

export const removeInteraction = (
  document: ReadingV2Document,
  interactionId: string,
  taskGroup: ReadingV2TaskGroup,
): ReadingV2Document => {
  const interaction = document.interactions[interactionId];
  const removableOptionSetId =
    (taskGroup.officialTaskType === 'multiple-choice' || taskGroup.officialTaskType === 'multiple-select')
    && interaction
    && (interaction.responseShape.kind === 'single-choice' || interaction.responseShape.kind === 'multi-select')
      ? interaction.responseShape.optionSetId
      : null;
  const removableStructuredAnchorId =
    (taskGroup.officialTaskType === 'flowchart-completion' || taskGroup.officialTaskType === 'diagram-labeling')
    && interaction?.primaryAnchorId
      ? interaction.primaryAnchorId
      : null;
  const nextInteractions = { ...document.interactions };
  const nextOptionSets = { ...document.optionSets };
  const nextStimuli = { ...document.stimuli };
  const nextAnchors = { ...document.anchors };
  delete nextInteractions[interactionId];
  if (removableOptionSetId) {
    delete nextOptionSets[removableOptionSetId];
  }
  let nextTaskGroup: ReadingV2TaskGroup = {
    ...taskGroup,
    interactionIds: taskGroup.interactionIds.filter((candidate) => candidate !== interactionId),
    optionSetRefs: removableOptionSetId
      ? taskGroup.optionSetRefs.filter((candidate) => candidate !== removableOptionSetId)
      : taskGroup.optionSetRefs,
    validationState: {
      issues: [
        ...taskGroup.validationState.issues.filter((issue) => issue.objectId !== interactionId),
        ...(taskGroup.interactionIds.length <= 1
          ? [{
              code: 'missing-scoring-response-shape',
              severity: 'error' as const,
              message: `Task group ${taskGroup.taskGroupId} needs at least one scoring-bearing interaction.`,
              objectId: taskGroup.taskGroupId,
            }]
          : []),
      ],
    },
  };

  if (removableStructuredAnchorId) {
    const stimulusRef = taskGroup.stimulusRefs.find((candidate) =>
      candidate.anchorIds?.includes(removableStructuredAnchorId),
    );
    const stimulus = stimulusRef ? document.stimuli[stimulusRef.stimulusId] : undefined;

    if (stimulus?.content.kind === 'flowchart-content') {
      const steps = stimulus.content.steps;
      nextStimuli[stimulus.stimulusId] = {
        ...stimulus,
        anchorIds: stimulus.anchorIds.filter((anchorId) => anchorId !== removableStructuredAnchorId),
        content: {
          ...stimulus.content,
          steps: steps
            .filter((step) => step.anchorId !== removableStructuredAnchorId)
            .map((step) => ({
              ...step,
              nextStepIds: step.nextStepIds?.filter((nextStepId) =>
                steps.some((candidate) =>
                  candidate.stepId === nextStepId && candidate.anchorId !== removableStructuredAnchorId,
                ),
              ),
            })),
        },
      };
      delete nextAnchors[removableStructuredAnchorId];
      nextTaskGroup = {
        ...nextTaskGroup,
        stimulusRefs: nextTaskGroup.stimulusRefs.map((candidate) =>
          candidate.stimulusId === stimulus.stimulusId
            ? { ...candidate, anchorIds: candidate.anchorIds?.filter((anchorId) => anchorId !== removableStructuredAnchorId) }
            : candidate,
        ),
      };
    }

    if (stimulus?.content.kind === 'diagram-content') {
      nextStimuli[stimulus.stimulusId] = {
        ...stimulus,
        anchorIds: stimulus.anchorIds.filter((anchorId) => anchorId !== removableStructuredAnchorId),
        content: {
          ...stimulus.content,
          hotspots: stimulus.content.hotspots.filter((hotspot) => hotspot.anchorId !== removableStructuredAnchorId),
        },
      };
      delete nextAnchors[removableStructuredAnchorId];
      nextTaskGroup = {
        ...nextTaskGroup,
        stimulusRefs: nextTaskGroup.stimulusRefs.map((candidate) =>
          candidate.stimulusId === stimulus.stimulusId
            ? { ...candidate, anchorIds: candidate.anchorIds?.filter((anchorId) => anchorId !== removableStructuredAnchorId) }
            : candidate,
        ),
      };
    }
  }

  return updateTaskGroup(
    {
      ...document,
      interactions: nextInteractions,
      optionSets: nextOptionSets,
      stimuli: nextStimuli,
      anchors: nextAnchors,
      validationState: {
        issues: document.validationState.issues.filter((issue) => issue.objectId !== interactionId),
      },
    },
    nextTaskGroup,
  );
};

const appendStructuredQuestionAnchor = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  interactionId: ReadingV2Interaction['interactionId'],
): {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly structuredAnchorId?: ReadingV2Anchor['anchorId'];
  readonly structuredPromptText: string;
} => {
  if (taskGroup.officialTaskType !== 'flowchart-completion' && taskGroup.officialTaskType !== 'diagram-labeling') {
    return { document, taskGroup, structuredPromptText: '' };
  }

  const stimulusRef = taskGroup.stimulusRefs[0];
  const stimulus = stimulusRef ? document.stimuli[stimulusRef.stimulusId] : undefined;
  const anchorKind: ReadingV2Anchor['kind'] =
    taskGroup.officialTaskType === 'flowchart-completion' ? 'flow-step' : 'diagram-hotspot';
  const structuredAnchorId = readingV2Ids.anchorId(`${interactionId}-${anchorKind}`);
  const anchor: ReadingV2Anchor = {
    anchorId: structuredAnchorId,
    stimulusId: stimulus?.stimulusId ?? readingV2Ids.stimulusId(`${taskGroup.taskGroupId}-${anchorKind}-missing-stimulus`),
    kind: anchorKind,
    label: taskGroup.officialTaskType === 'flowchart-completion'
      ? `Flowchart step ${taskGroup.interactionIds.length + 1}`
      : `Diagram label ${taskGroup.interactionIds.length + 1}`,
  };

  if (stimulus?.content.kind === 'flowchart-content') {
    const currentSteps = stimulus.content.steps;
    const stepId = `${taskGroup.taskGroupId}-flow-step-${currentSteps.length + 1}`;
    const structuredPromptText = `Flowchart step ${taskGroup.interactionIds.length + 1}`;
    const chainedSteps = currentSteps.map((step, index) =>
      index === currentSteps.length - 1
        ? { ...step, nextStepIds: [...new Set([...(step.nextStepIds ?? []), stepId])] }
        : step,
    );
    const nextStimulus: ReadingV2StimulusNode = {
      ...stimulus,
      anchorIds: [...stimulus.anchorIds, structuredAnchorId],
      content: {
        ...stimulus.content,
        steps: [...chainedSteps, { anchorId: structuredAnchorId, stepId, text: structuredPromptText }],
      },
    };
    return {
      document: {
        ...document,
        stimuli: { ...document.stimuli, [nextStimulus.stimulusId]: nextStimulus },
        anchors: { ...document.anchors, [structuredAnchorId]: anchor },
      },
      taskGroup: {
        ...taskGroup,
        stimulusRefs: taskGroup.stimulusRefs.map((candidate) =>
          candidate.stimulusId === nextStimulus.stimulusId
            ? { ...candidate, anchorIds: [...new Set([...(candidate.anchorIds ?? []), structuredAnchorId])] }
            : candidate,
        ),
      },
      structuredAnchorId,
      structuredPromptText,
    };
  }

  if (stimulus?.content.kind === 'diagram-content') {
    const structuredPromptText = `Label ${stimulus.content.hotspots.length + 1}`;
    const nextStimulus: ReadingV2StimulusNode = {
      ...stimulus,
      anchorIds: [...stimulus.anchorIds, structuredAnchorId],
      content: {
        ...stimulus.content,
        hotspots: [
          ...stimulus.content.hotspots,
          { anchorId: structuredAnchorId, label: structuredPromptText, xPercent: 50, yPercent: 50 },
        ],
      },
    };
    return {
      document: {
        ...document,
        stimuli: { ...document.stimuli, [nextStimulus.stimulusId]: nextStimulus },
        anchors: { ...document.anchors, [structuredAnchorId]: anchor },
      },
      taskGroup: {
        ...taskGroup,
        stimulusRefs: taskGroup.stimulusRefs.map((candidate) =>
          candidate.stimulusId === nextStimulus.stimulusId
            ? { ...candidate, anchorIds: [...new Set([...(candidate.anchorIds ?? []), structuredAnchorId])] }
            : candidate,
        ),
      },
      structuredAnchorId,
      structuredPromptText,
    };
  }

  return { document, taskGroup, structuredAnchorId, structuredPromptText: '' };
};

export const createQuestionForTaskGroup = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): { readonly document: ReadingV2Document; readonly interactionId: ReadingV2Interaction['interactionId'] } => {
  const base = `${taskGroup.taskGroupId}-manual-question-${taskGroup.interactionIds.length + 1}`;
  let interactionId = readingV2Ids.interactionId(base);
  let suffix = 2;

  while (document.interactions[interactionId]) {
    interactionId = readingV2Ids.interactionId(`${base}-${suffix}`);
    suffix += 1;
  }

  const usesPerQuestionChoiceOptions =
    taskGroup.officialTaskType === 'multiple-choice'
    || taskGroup.officialTaskType === 'multiple-select';
  const optionSetId = usesPerQuestionChoiceOptions
    ? readingV2Ids.optionSetId(`${interactionId}-options`)
    : undefined;
  const baseResponseShape = optionSetId
    ? createResponseShapeForTaskType(taskGroup.officialTaskType, optionSetId)
    : taskGroup.answerRule.responseShape;
  const existingMultiSelectLimit =
    taskGroup.answerRule.responseShape.kind === 'multi-select'
      ? taskGroup.answerRule.responseShape.selectionLimit
      : taskGroup.interactionIds
          .map((id) => document.interactions[id]?.responseShape)
          .find((shape): shape is Extract<ReadingV2Interaction['responseShape'], { readonly kind: 'multi-select' }> =>
            shape?.kind === 'multi-select',
          )?.selectionLimit;
  const responseShape =
    baseResponseShape.kind === 'multi-select' && typeof existingMultiSelectLimit === 'number' && existingMultiSelectLimit >= 1
      ? { ...baseResponseShape, selectionLimit: existingMultiSelectLimit }
      : baseResponseShape;
  const structured = appendStructuredQuestionAnchor(document, taskGroup, interactionId);
  const interaction: ReadingV2Interaction = {
    interactionId,
    taskGroupId: taskGroup.taskGroupId,
    responseShape,
    scoringRule: {
      maxScore: responseShape.kind === 'multi-select' ? responseShape.selectionLimit : 1,
      acceptableAnswers: [],
      orderMatters: responseShape.kind === 'multi-select' ? false : undefined,
    },
    reviewLabel: responseShape.kind === 'multi-select' ? { answerSlotCount: responseShape.selectionLimit } : {},
    promptText: structured.structuredPromptText,
    primaryAnchorId: structured.structuredAnchorId,
    contextAnchorIds: structured.structuredAnchorId ? [structured.structuredAnchorId] : undefined,
    placeholder: true,
  };
  const optionSet = optionSetId
    ? createOptionSetForTaskType(taskGroup.officialTaskType, taskGroup.taskGroupId, optionSetId)
    : null;
  const nextDocument = optionSet
    ? { ...structured.document, optionSets: { ...structured.document.optionSets, [optionSet.optionSetId]: optionSet } }
    : structured.document;

  return {
    interactionId,
    document: updateTaskGroup(
      updateInteraction(nextDocument, interaction),
      {
        ...structured.taskGroup,
        interactionIds: [...structured.taskGroup.interactionIds, interactionId],
        optionSetRefs: optionSet && !structured.taskGroup.optionSetRefs.includes(optionSet.optionSetId)
          ? [...structured.taskGroup.optionSetRefs, optionSet.optionSetId]
          : structured.taskGroup.optionSetRefs,
        validationState: {
          issues: [
            ...taskGroup.validationState.issues,
            {
              code: 'unresolved-draft-placeholder',
              severity: 'error',
              message: `Question ${interactionId} needs an answer key.`,
              objectId: interactionId,
            },
          ],
        },
      },
    ),
  };
};

export const removeTaskGroup = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): ReadingV2Document => {
  const nextTaskGroups = { ...document.taskGroups };
  const nextInteractions = { ...document.interactions };
  const nextOptionSets = { ...document.optionSets };
  const nextStimuli = { ...document.stimuli };
  const nextAnchors = { ...document.anchors };
  delete nextTaskGroups[taskGroup.taskGroupId];
  taskGroup.interactionIds.forEach((interactionId) => { delete nextInteractions[interactionId]; });
  taskGroup.optionSetRefs.forEach((optionSetId) => { delete nextOptionSets[optionSetId]; });
  const removableStimulusIds = taskGroup.stimulusRefs
    .map((stimulusRef) => stimulusRef.stimulusId)
    .filter((stimulusId) => {
      const stimulus = document.stimuli[stimulusId];
      return stimulus?.kind === 'table-shell'
        || stimulus?.kind === 'flowchart-shell'
        || stimulus?.kind === 'diagram-shell';
    });
  removableStimulusIds.forEach((stimulusId) => {
    delete nextStimuli[stimulusId];
    Object.values(document.anchors)
      .filter((anchor) => anchor.stimulusId === stimulusId)
      .forEach((anchor) => { delete nextAnchors[anchor.anchorId]; });
  });

  const section = document.sections[taskGroup.sectionId];
  return {
    ...document,
    sections: section
      ? {
          ...document.sections,
          [section.sectionId]: {
            ...section,
            taskGroupIds: section.taskGroupIds.filter((candidate) => candidate !== taskGroup.taskGroupId),
            stimulusIds: section.stimulusIds.filter((stimulusId) => !removableStimulusIds.includes(stimulusId)),
          },
        }
      : document.sections,
    stimuli: nextStimuli,
    anchors: nextAnchors,
    taskGroups: nextTaskGroups,
    interactions: nextInteractions,
    optionSets: nextOptionSets,
    validationState: {
      issues: document.validationState.issues.filter((issue) => issue.objectId !== taskGroup.taskGroupId),
    },
  };
};

export const updateOptionSet = (
  document: ReadingV2Document,
  optionSet: ReadingV2OptionSet,
): ReadingV2Document => ({
  ...document,
  optionSets: { ...document.optionSets, [optionSet.optionSetId]: optionSet },
});
