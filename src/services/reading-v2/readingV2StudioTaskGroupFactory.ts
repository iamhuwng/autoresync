import {
  readingV2Ids,
  type ReadingV2Anchor,
  type ReadingV2Document,
  type ReadingV2Interaction,
  type ReadingV2OptionSet,
  type ReadingV2SectionId,
  type ReadingV2StimulusId,
  type ReadingV2StimulusNode,
  type ReadingV2TaskGroup,
  type ReadingV2TaskGroupId,
} from '../../types/readingV2.types';
import {
  getReadingV2TaskFamily,
  READING_V2_TASK_TAXONOMY,
  type ReadingV2CanonicalTaskType,
} from '../../types/readingV2Taxonomy';
import { getReadingV2InstructionText, readReadingV2InstructionFacts } from './readingV2InstructionTemplates.service';
import {
  createOptionSetForTaskType,
  createResponseShapeForTaskType,
} from './readingV2StudioFactories';

const buildStructuredStimulusForTaskGroup = (
  taskGroupId: ReadingV2TaskGroupId,
  canonicalTaskType: ReadingV2CanonicalTaskType,
  taskTypeLabel: string,
  structuredStimulusId: ReadingV2StimulusId,
  structuredAnchorIds: readonly ReadingV2Anchor['anchorId'][],
): ReadingV2StimulusNode | null => {
  if (canonicalTaskType === 'table-completion') {
    return {
      stimulusId: structuredStimulusId,
      kind: 'table-shell',
      title: `${taskTypeLabel} Table`,
      content: {
        kind: 'table-content',
        rows: [
          [
            { cellId: `${taskGroupId}-table-cell-r1-c1`, text: 'Category', role: 'header', rowSpan: 1, colSpan: 1 },
            { cellId: `${taskGroupId}-table-cell-r1-c2`, text: 'Answer', role: 'header', rowSpan: 1, colSpan: 1 },
          ],
          [
            { cellId: `${taskGroupId}-table-cell-r2-c1`, text: 'Item 1', role: 'body', rowSpan: 1, colSpan: 1 },
            { cellId: `${taskGroupId}-table-cell-r2-c2`, anchorId: structuredAnchorIds[0]!, anchorIds: [structuredAnchorIds[0]!], text: '___', role: 'body', isBlank: true, rowSpan: 1, colSpan: 1 },
          ],
          [
            { cellId: `${taskGroupId}-table-cell-r3-c1`, text: 'Item 2', role: 'body', rowSpan: 1, colSpan: 1 },
            { cellId: `${taskGroupId}-table-cell-r3-c2`, anchorId: structuredAnchorIds[1]!, anchorIds: [structuredAnchorIds[1]!], text: '___', role: 'body', isBlank: true, rowSpan: 1, colSpan: 1 },
          ],
        ],
      },
      anchorIds: structuredAnchorIds,
    };
  }

  if (canonicalTaskType === 'flowchart-completion') {
    return {
      stimulusId: structuredStimulusId,
      kind: 'flowchart-shell',
      title: `${taskTypeLabel} Flowchart`,
      content: {
        kind: 'flowchart-content',
        steps: [
          { stepId: `${taskGroupId}-flow-step-1`, text: 'Step 1', nextStepIds: [`${taskGroupId}-flow-step-2`] },
          { anchorId: structuredAnchorIds[0]!, stepId: `${taskGroupId}-flow-step-2`, text: 'Flowchart step 1', nextStepIds: [`${taskGroupId}-flow-step-3`] },
          { anchorId: structuredAnchorIds[1]!, stepId: `${taskGroupId}-flow-step-3`, text: 'Flowchart step 2' },
        ],
      },
      anchorIds: structuredAnchorIds,
    };
  }

  if (canonicalTaskType === 'diagram-labeling') {
    return {
      stimulusId: structuredStimulusId,
      kind: 'diagram-shell',
      title: `${taskTypeLabel} Diagram`,
      content: {
        kind: 'diagram-content',
        imageAlt: 'Diagram for labelling',
        hotspots: [
          { anchorId: structuredAnchorIds[0]!, label: 'Label 1', xPercent: 32, yPercent: 36 },
          { anchorId: structuredAnchorIds[1]!, label: 'Label 2', xPercent: 68, yPercent: 58 },
        ],
      },
      anchorIds: structuredAnchorIds,
    };
  }

  return null;
};

const buildScaffoldedInteractions = (input: {
  readonly canonicalTaskType: ReadingV2CanonicalTaskType;
  readonly taskGroupId: ReadingV2TaskGroupId;
  readonly interactionIds: readonly ReadingV2Interaction['interactionId'][];
  readonly usesPerQuestionChoiceOptions: boolean;
  readonly interactionOptionSetIds: readonly ReadingV2OptionSet['optionSetId'][];
  readonly optionSetId: ReadingV2OptionSet['optionSetId'];
  readonly responseShape: ReadingV2Interaction['responseShape'];
  readonly structuredAnchorIds: readonly ReadingV2Anchor['anchorId'][];
}): Record<string, ReadingV2Interaction> =>
  Object.fromEntries(
    input.interactionIds.map((interactionId, index) => {
      const shape = input.usesPerQuestionChoiceOptions
        ? createResponseShapeForTaskType(input.canonicalTaskType, input.interactionOptionSetIds[index] ?? input.optionSetId)
        : input.responseShape;
      const promptText = input.canonicalTaskType === 'table-completion'
        ? `Table blank ${index + 1}`
        : input.canonicalTaskType === 'flowchart-completion'
          ? `Flowchart step ${index + 1}`
          : input.canonicalTaskType === 'diagram-labeling'
            ? `Diagram label ${index + 1}`
            : '';
      return [
        interactionId,
        {
          interactionId,
          taskGroupId: input.taskGroupId,
          responseShape: shape,
          scoringRule: {
            maxScore: shape.kind === 'multi-select' ? shape.selectionLimit : 1,
            acceptableAnswers: [],
            orderMatters: shape.kind === 'multi-select' ? false : undefined,
          },
          reviewLabel: shape.kind === 'multi-select' ? { answerSlotCount: shape.selectionLimit } : {},
          promptText,
          primaryAnchorId: input.structuredAnchorIds[index],
          contextAnchorIds: input.structuredAnchorIds[index] ? [input.structuredAnchorIds[index]] : undefined,
          placeholder: true,
        } satisfies ReadingV2Interaction,
      ];
    }),
  );

const assembleManualTaskGroupDocument = (input: {
  readonly document: ReadingV2Document;
  readonly section: ReadingV2Document['sections'][string];
  readonly taskGroup: ReadingV2TaskGroup;
  readonly canonicalTaskType: ReadingV2CanonicalTaskType;
  readonly scaffoldedInteractions: Record<string, ReadingV2Interaction>;
  readonly optionSets: readonly (ReadingV2OptionSet | null)[];
  readonly structuredStimulus: ReadingV2StimulusNode | null;
  readonly structuredAnchorIds: readonly ReadingV2Anchor['anchorId'][];
  readonly structuredAnchorKind: ReadingV2Anchor['kind'];
}): ReadingV2Document => {
  const { document, section, taskGroup, canonicalTaskType, structuredStimulus, structuredAnchorIds, structuredAnchorKind } = input;
  return {
    ...document,
    sections: {
      ...document.sections,
      [section.sectionId]: {
        ...section,
        taskGroupIds: [...section.taskGroupIds, taskGroup.taskGroupId],
        stimulusIds: structuredStimulus && !section.stimulusIds.includes(structuredStimulus.stimulusId)
          ? [...section.stimulusIds, structuredStimulus.stimulusId]
          : section.stimulusIds,
      },
    },
    stimuli: structuredStimulus
      ? { ...document.stimuli, [structuredStimulus.stimulusId]: structuredStimulus }
      : document.stimuli,
    anchors: structuredStimulus
      ? {
          ...document.anchors,
          ...Object.fromEntries(
            structuredAnchorIds.map((anchorId, index) => [
              anchorId,
              {
                anchorId,
                stimulusId: structuredStimulus.stimulusId,
                kind: structuredAnchorKind,
                label: canonicalTaskType === 'table-completion'
                  ? `Question blank ${index + 1}`
                  : canonicalTaskType === 'flowchart-completion'
                    ? `Flowchart step ${index + 1}`
                    : `Diagram label ${index + 1}`,
              },
            ]),
          ),
        }
      : document.anchors,
    taskGroups: { ...document.taskGroups, [taskGroup.taskGroupId]: taskGroup },
    interactions: { ...document.interactions, ...input.scaffoldedInteractions },
    optionSets: input.optionSets.some(Boolean)
      ? {
          ...document.optionSets,
          ...Object.fromEntries(
            input.optionSets
              .filter((candidate): candidate is ReadingV2OptionSet => Boolean(candidate))
              .map((optionSet) => [optionSet.optionSetId, optionSet]),
          ),
        }
      : document.optionSets,
  };
};

export const createManualReadingV2TaskGroup = (
  document: ReadingV2Document,
  taskType: ReadingV2CanonicalTaskType = 'sentence-completion',
  preferredSectionId?: ReadingV2SectionId,
): ReadingV2Document => {
  const canonicalTaskType = READING_V2_TASK_TAXONOMY[taskType] ? taskType : 'sentence-completion';
  const sectionId = preferredSectionId ?? document.sectionIds[0];
  if (!sectionId) {
    throw new Error('Cannot add a Reading V2 question group without a passage.');
  }

  const section = document.sections[sectionId];
  const stimulusId = section?.stimulusIds[0];
  if (!section || !stimulusId) {
    throw new Error('Cannot add a Reading V2 question group without linked passage context.');
  }

  let nextPosition = section.taskGroupIds.length + 1;
  const taskTypeLabel = READING_V2_TASK_TAXONOMY[canonicalTaskType].label;
  const safeSectionId = section.sectionId.replace(/[^a-z0-9-]/gi, '-').toLowerCase();
  while (document.taskGroups[`${safeSectionId}-${canonicalTaskType}-question-group-${nextPosition}`]) nextPosition += 1;
  const taskGroupId = readingV2Ids.taskGroupId(`${safeSectionId}-${canonicalTaskType}-question-group-${nextPosition}`);
  const family = getReadingV2TaskFamily(canonicalTaskType);
  const optionSetId = readingV2Ids.optionSetId(`${taskGroupId}-options`);
  const responseShape = createResponseShapeForTaskType(canonicalTaskType, optionSetId);
  const usesPerQuestionChoiceOptions = canonicalTaskType === 'multiple-choice' || canonicalTaskType === 'multiple-select';
  const isStructuredCompletion =
    canonicalTaskType === 'table-completion'
    || canonicalTaskType === 'flowchart-completion'
    || canonicalTaskType === 'diagram-labeling';
  const structuredStimulusId = readingV2Ids.stimulusId(
    `${taskGroupId}-${canonicalTaskType === 'table-completion' ? 'table' : canonicalTaskType === 'flowchart-completion' ? 'flowchart' : 'diagram'}`,
  );
  const structuredAnchorKind: ReadingV2Anchor['kind'] = canonicalTaskType === 'table-completion'
    ? 'table-cell'
    : canonicalTaskType === 'flowchart-completion'
      ? 'flow-step'
      : 'diagram-hotspot';
  const structuredAnchorIds = isStructuredCompletion
    ? [1, 2].map((i) => readingV2Ids.anchorId(`${taskGroupId}-${structuredAnchorKind}-${i}`))
    : [];
  const interactionIds = (canonicalTaskType === 'multiple-select' ? [1] : [1, 2]).map((i) =>
    readingV2Ids.interactionId(`${taskGroupId}-question-${i}`),
  );
  const interactionOptionSetIds = usesPerQuestionChoiceOptions
    ? interactionIds.map((id) => readingV2Ids.optionSetId(`${id}-options`))
    : [optionSetId];

  const taskGroup: ReadingV2TaskGroup = {
    taskGroupId,
    sectionId: section.sectionId,
    officialTaskType: canonicalTaskType,
    engineeringFamily: family,
    groupTitle: taskTypeLabel,
    instructionBlocks: [{
      id: `${taskGroupId}-instruction-1`,
      text: getReadingV2InstructionText(canonicalTaskType, {
        wordLimit: responseShape.kind === 'free-text' ? responseShape.wordLimit : undefined,
      }),
    }],
    answerRule: {
      responseShape,
      wordLimit: responseShape.kind === 'free-text'
        ? responseShape.wordLimit
        : responseShape.kind === 'structured-entry'
          ? readReadingV2InstructionFacts(getReadingV2InstructionText(canonicalTaskType)).wordLimit
          : undefined,
      optionReuse: responseShape.kind === 'matching' ? responseShape.optionReuse : undefined,
      casing: 'ignored',
      punctuation: 'ignored',
    },
    stimulusRefs: [{
      stimulusId: isStructuredCompletion ? structuredStimulusId : stimulusId,
      anchorIds: structuredAnchorIds.length > 0 ? structuredAnchorIds : undefined,
    }],
    optionSetRefs:
      responseShape.kind === 'single-choice' || responseShape.kind === 'multi-select' || responseShape.kind === 'matching'
        ? interactionOptionSetIds
        : [],
    interactionIds,
    validationState: { issues: [] },
  };

  const scaffoldedInteractions = buildScaffoldedInteractions({
    canonicalTaskType,
    taskGroupId,
    interactionIds,
    usesPerQuestionChoiceOptions,
    interactionOptionSetIds,
    optionSetId,
    responseShape,
    structuredAnchorIds,
  });
  const optionSets = usesPerQuestionChoiceOptions
    ? interactionOptionSetIds.map((id) => createOptionSetForTaskType(canonicalTaskType, taskGroupId, id))
    : [createOptionSetForTaskType(canonicalTaskType, taskGroupId, optionSetId)];
  const structuredStimulus = buildStructuredStimulusForTaskGroup(
    taskGroupId,
    canonicalTaskType,
    taskTypeLabel,
    structuredStimulusId,
    structuredAnchorIds,
  );

  return assembleManualTaskGroupDocument({
    document,
    section,
    taskGroup,
    canonicalTaskType,
    scaffoldedInteractions,
    optionSets,
    structuredStimulus,
    structuredAnchorIds,
    structuredAnchorKind,
  });
};
