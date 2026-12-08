import {
  readingV2Ids,
  type ReadingV2Anchor,
  type ReadingV2Document,
  type ReadingV2Interaction,
  type ReadingV2OptionSet,
  type ReadingV2StimulusId,
  type ReadingV2StimulusNode,
  type ReadingV2TableCellContent,
  type ReadingV2TaskGroup,
  type ReadingV2TaskGroupId,
} from '../../types/readingV2.types';
import { READING_V2_TASK_TAXONOMY } from '../../types/readingV2Taxonomy';
import { makeUniqueReadingV2Id, remapOptionResponseShape } from './readingV2StudioFactories';

const remapTableCellForDuplicate = (
  cell: ReadingV2TableCellContent,
  nextTaskGroupId: ReadingV2TaskGroupId,
  rowIndex: number,
  cellIndex: number,
  remapAnchorId: (anchorId: ReadingV2Anchor['anchorId'] | undefined) => ReadingV2Anchor['anchorId'] | undefined,
  remapAnchorIds: (anchorIds: readonly ReadingV2Anchor['anchorId'][] | undefined) => readonly ReadingV2Anchor['anchorId'][] | undefined,
): ReadingV2TableCellContent => ({
  ...cell,
  cellId: cell.cellId ? `${nextTaskGroupId}-${cell.cellId}` : `${nextTaskGroupId}-table-cell-r${rowIndex + 1}-c${cellIndex + 1}`,
  anchorId: remapAnchorId(cell.anchorId),
  anchorIds: remapAnchorIds(cell.anchorIds),
  splitSourceCells: cell.splitSourceCells?.map((snapshot) => ({
    ...snapshot,
    anchorId: remapAnchorId(snapshot.anchorId),
    anchorIds: remapAnchorIds(snapshot.anchorIds),
  })),
});

const cloneStructuredStimulusForDuplicate = (
  stimulus: ReadingV2StimulusNode,
  nextStimulusId: ReadingV2StimulusId,
  nextTaskGroupId: ReadingV2TaskGroupId,
  remapAnchorId: (anchorId: ReadingV2Anchor['anchorId'] | undefined) => ReadingV2Anchor['anchorId'] | undefined,
  remapAnchorIds: (anchorIds: readonly ReadingV2Anchor['anchorId'][] | undefined) => readonly ReadingV2Anchor['anchorId'][] | undefined,
): ReadingV2StimulusNode => {
  const baseStimulus: ReadingV2StimulusNode = {
    ...stimulus,
    stimulusId: nextStimulusId,
    title: stimulus.title ? `${stimulus.title} Copy` : stimulus.title,
    anchorIds: remapAnchorIds(stimulus.anchorIds) ?? [],
  };

  if (stimulus.content.kind === 'table-content') {
    return {
      ...baseStimulus,
      content: {
        ...stimulus.content,
        rows: stimulus.content.rows.map((row, rowIndex) =>
          row.map((cell, cellIndex) =>
            remapTableCellForDuplicate(cell, nextTaskGroupId, rowIndex, cellIndex, remapAnchorId, remapAnchorIds),
          ),
        ),
      },
    };
  }

  if (stimulus.content.kind === 'flowchart-content') {
    const stepIdMap = new Map(
      stimulus.content.steps.map((step, index) => [step.stepId, `${nextTaskGroupId}-flow-step-${index + 1}`]),
    );
    return {
      ...baseStimulus,
      content: {
        ...stimulus.content,
        steps: stimulus.content.steps.map((step) => ({
          ...step,
          stepId: stepIdMap.get(step.stepId) ?? step.stepId,
          nextStepIds: step.nextStepIds?.map((stepId) => stepIdMap.get(stepId) ?? stepId),
          anchorId: remapAnchorId(step.anchorId),
        })),
      },
    };
  }

  if (stimulus.content.kind === 'diagram-content') {
    return {
      ...baseStimulus,
      content: {
        ...stimulus.content,
        hotspots: stimulus.content.hotspots.map((hotspot) => ({
          ...hotspot,
          anchorId: remapAnchorId(hotspot.anchorId) ?? hotspot.anchorId,
        })),
      },
    };
  }

  return baseStimulus;
};

const collectDuplicateIdMaps = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  nextTaskGroupId: ReadingV2TaskGroupId,
) => {
  const structuredStimulusIds = new Set(
    taskGroup.stimulusRefs
      .map((stimulusRef) => stimulusRef.stimulusId)
      .filter((stimulusId) => {
        const stimulus = document.stimuli[stimulusId];
        return stimulus?.kind === 'table-shell'
          || stimulus?.kind === 'flowchart-shell'
          || stimulus?.kind === 'diagram-shell';
      }),
  );

  const stimulusIdMap = new Map<ReadingV2StimulusId, ReadingV2StimulusId>();
  structuredStimulusIds.forEach((stimulusId) => {
    const stimulus = document.stimuli[stimulusId];
    const stimulusSuffix = stimulus?.kind === 'table-shell'
      ? 'table'
      : stimulus?.kind === 'flowchart-shell'
        ? 'flowchart'
        : 'diagram';
    stimulusIdMap.set(
      stimulusId,
      makeUniqueReadingV2Id(
        `${nextTaskGroupId}-${stimulusSuffix}`,
        (candidate) => Boolean(document.stimuli[candidate]),
        readingV2Ids.stimulusId,
      ),
    );
  });

  const sourceAnchorIds = new Set(
    [
      ...[...structuredStimulusIds].flatMap((stimulusId) => document.stimuli[stimulusId]?.anchorIds ?? []),
      ...taskGroup.stimulusRefs.flatMap((stimulusRef) => stimulusRef.anchorIds ?? []),
      ...taskGroup.interactionIds.flatMap((interactionId) => {
        const interaction = document.interactions[interactionId];
        return interaction ? [interaction.primaryAnchorId, ...(interaction.contextAnchorIds ?? [])] : [];
      }),
    ].filter((anchorId): anchorId is ReadingV2Anchor['anchorId'] => {
      if (!anchorId) return false;
      const anchor = document.anchors[anchorId];
      return Boolean(anchor && structuredStimulusIds.has(anchor.stimulusId));
    }),
  );
  const anchorIdMap = new Map<ReadingV2Anchor['anchorId'], ReadingV2Anchor['anchorId']>();
  [...sourceAnchorIds].forEach((anchorId, index) => {
    anchorIdMap.set(
      anchorId,
      makeUniqueReadingV2Id(
        `${nextTaskGroupId}-anchor-${index + 1}`,
        (candidate) => Boolean(document.anchors[candidate]),
        readingV2Ids.anchorId,
      ),
    );
  });

  const sourceOptionSetIds = new Set([
    ...taskGroup.optionSetRefs,
    ...taskGroup.interactionIds.flatMap((interactionId) => {
      const responseShape = document.interactions[interactionId]?.responseShape;
      return responseShape?.kind === 'single-choice' || responseShape?.kind === 'multi-select' || responseShape?.kind === 'matching'
        ? [responseShape.optionSetId]
        : [];
    }),
  ]);
  const optionSetIdMap = new Map<ReadingV2OptionSet['optionSetId'], ReadingV2OptionSet['optionSetId']>();
  [...sourceOptionSetIds].forEach((optionSetId, index) => {
    if (!document.optionSets[optionSetId]) return;
    optionSetIdMap.set(
      optionSetId,
      makeUniqueReadingV2Id(
        `${nextTaskGroupId}-option-set-${index + 1}`,
        (candidate) => Boolean(document.optionSets[candidate]),
        readingV2Ids.optionSetId,
      ),
    );
  });

  const interactionIdMap = new Map<ReadingV2Interaction['interactionId'], ReadingV2Interaction['interactionId']>();
  taskGroup.interactionIds.forEach((interactionId, index) => {
    interactionIdMap.set(
      interactionId,
      makeUniqueReadingV2Id(
        `${nextTaskGroupId}-question-${index + 1}`,
        (candidate) => Boolean(document.interactions[candidate]),
        readingV2Ids.interactionId,
      ),
    );
  });

  return { stimulusIdMap, anchorIdMap, optionSetIdMap, interactionIdMap };
};

const buildClonedTaskGroupEntities = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  nextTaskGroupId: ReadingV2TaskGroupId,
  maps: ReturnType<typeof collectDuplicateIdMaps>,
  remapAnchorId: (anchorId: ReadingV2Anchor['anchorId'] | undefined) => ReadingV2Anchor['anchorId'] | undefined,
  remapAnchorIds: (anchorIds: readonly ReadingV2Anchor['anchorId'][] | undefined) => readonly ReadingV2Anchor['anchorId'][] | undefined,
) => {
  const { stimulusIdMap, anchorIdMap, optionSetIdMap, interactionIdMap } = maps;
  const clonedStimuli: Record<string, ReadingV2StimulusNode> = Object.fromEntries(
    [...stimulusIdMap.entries()].map(([sourceStimulusId, nextStimulusId]) => [
      nextStimulusId,
      cloneStructuredStimulusForDuplicate(
        document.stimuli[sourceStimulusId]!,
        nextStimulusId,
        nextTaskGroupId,
        remapAnchorId,
        remapAnchorIds,
      ),
    ]),
  );
  const clonedAnchors: Record<string, ReadingV2Anchor> = Object.fromEntries(
    [...anchorIdMap.entries()].map(([sourceAnchorId, nextAnchorId]) => {
      const anchor = document.anchors[sourceAnchorId]!;
      return [
        nextAnchorId,
        {
          ...anchor,
          anchorId: nextAnchorId,
          stimulusId: stimulusIdMap.get(anchor.stimulusId) ?? anchor.stimulusId,
        },
      ];
    }),
  );
  const clonedOptionSets: Record<string, ReadingV2OptionSet> = Object.fromEntries(
    [...optionSetIdMap.entries()].map(([sourceOptionSetId, nextOptionSetId]) => {
      const optionSet = document.optionSets[sourceOptionSetId]!;
      return [
        nextOptionSetId,
        {
          ...optionSet,
          optionSetId: nextOptionSetId,
          taskGroupId: nextTaskGroupId,
          options: optionSet.options.map((option) => ({
            ...option,
            optionId: `${nextOptionSetId}-${option.label.toLowerCase()}`,
          })),
        },
      ];
    }),
  );
  const clonedInteractions: Record<string, ReadingV2Interaction> = Object.fromEntries(
    taskGroup.interactionIds.flatMap((sourceInteractionId) => {
      const interaction = document.interactions[sourceInteractionId];
      const nextInteractionId = interactionIdMap.get(sourceInteractionId);
      if (!interaction || !nextInteractionId) return [];
      return [[
        nextInteractionId,
        {
          ...interaction,
          interactionId: nextInteractionId,
          taskGroupId: nextTaskGroupId,
          responseShape: remapOptionResponseShape(interaction.responseShape, optionSetIdMap),
          primaryAnchorId: remapAnchorId(interaction.primaryAnchorId),
          contextAnchorIds: remapAnchorIds(interaction.contextAnchorIds),
        },
      ]];
    }),
  );
  return { clonedStimuli, clonedAnchors, clonedOptionSets, clonedInteractions };
};

export const duplicateTaskGroup = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  fallbackGroupTitle?: string,
): { readonly document: ReadingV2Document; readonly taskGroupId: ReadingV2TaskGroupId } => {
  const section = document.sections[taskGroup.sectionId];
  const originalIndex = section?.taskGroupIds.indexOf(taskGroup.taskGroupId) ?? -1;
  const nextTaskGroupId = makeUniqueReadingV2Id(
    `${taskGroup.taskGroupId}-copy`,
    (candidate) => Boolean(document.taskGroups[candidate]),
    readingV2Ids.taskGroupId,
  );
  const maps = collectDuplicateIdMaps(document, taskGroup, nextTaskGroupId);
  const { stimulusIdMap, anchorIdMap, optionSetIdMap, interactionIdMap } = maps;
  const remapAnchorId = (anchorId: ReadingV2Anchor['anchorId'] | undefined) =>
    anchorId ? anchorIdMap.get(anchorId) ?? anchorId : undefined;
  const remapAnchorIds = (anchorIds: readonly ReadingV2Anchor['anchorId'][] | undefined) =>
    anchorIds?.map((anchorId) => remapAnchorId(anchorId)).filter((anchorId): anchorId is ReadingV2Anchor['anchorId'] => Boolean(anchorId));
  const { clonedStimuli, clonedAnchors, clonedOptionSets, clonedInteractions } = buildClonedTaskGroupEntities(
    document,
    taskGroup,
    nextTaskGroupId,
    maps,
    remapAnchorId,
    remapAnchorIds,
  );
  const remapValidationObjectId = (objectId: string | undefined) => {
    if (!objectId) return objectId;
    return interactionIdMap.get(readingV2Ids.interactionId(objectId))
      ?? anchorIdMap.get(readingV2Ids.anchorId(objectId))
      ?? optionSetIdMap.get(readingV2Ids.optionSetId(objectId))
      ?? (objectId === taskGroup.taskGroupId ? nextTaskGroupId : objectId);
  };
  const defaultLabel = fallbackGroupTitle ?? READING_V2_TASK_TAXONOMY[taskGroup.officialTaskType].label;
  const clonedTaskGroup: ReadingV2TaskGroup = {
    ...taskGroup,
    taskGroupId: nextTaskGroupId,
    groupTitle: taskGroup.groupTitle ? `${taskGroup.groupTitle} Copy` : `${defaultLabel} Copy`,
    instructionBlocks: taskGroup.instructionBlocks.map((block, index) => ({
      ...block,
      id: `${nextTaskGroupId}-instruction-${index + 1}`,
    })),
    answerRule: {
      ...taskGroup.answerRule,
      responseShape: remapOptionResponseShape(taskGroup.answerRule.responseShape, optionSetIdMap),
    },
    stimulusRefs: taskGroup.stimulusRefs.map((stimulusRef) => ({
      ...stimulusRef,
      stimulusId: stimulusIdMap.get(stimulusRef.stimulusId) ?? stimulusRef.stimulusId,
      anchorIds: remapAnchorIds(stimulusRef.anchorIds),
    })),
    optionSetRefs: taskGroup.optionSetRefs.map((optionSetId) => optionSetIdMap.get(optionSetId) ?? optionSetId),
    interactionIds: taskGroup.interactionIds
      .map((interactionId) => interactionIdMap.get(interactionId))
      .filter((interactionId): interactionId is ReadingV2Interaction['interactionId'] => Boolean(interactionId)),
    validationState: {
      issues: taskGroup.validationState.issues.map((issue) => ({
        ...issue,
        objectId: remapValidationObjectId(issue.objectId),
      })),
    },
  };

  return {
    taskGroupId: nextTaskGroupId,
    document: {
      ...document,
      sections: section
        ? {
            ...document.sections,
            [section.sectionId]: {
              ...section,
              taskGroupIds: [
                ...section.taskGroupIds.slice(0, originalIndex >= 0 ? originalIndex + 1 : section.taskGroupIds.length),
                nextTaskGroupId,
                ...section.taskGroupIds.slice(originalIndex >= 0 ? originalIndex + 1 : section.taskGroupIds.length),
              ],
              stimulusIds: [
                ...section.stimulusIds,
                ...[...stimulusIdMap.values()].filter((stimulusId) => !section.stimulusIds.includes(stimulusId)),
              ],
            },
          }
        : document.sections,
      stimuli: { ...document.stimuli, ...clonedStimuli },
      anchors: { ...document.anchors, ...clonedAnchors },
      taskGroups: { ...document.taskGroups, [nextTaskGroupId]: clonedTaskGroup },
      interactions: { ...document.interactions, ...clonedInteractions },
      optionSets: { ...document.optionSets, ...clonedOptionSets },
    },
  };
};
