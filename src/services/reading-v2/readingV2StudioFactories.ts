import { READING_V2_ENGINE, READING_V2_PRODUCT_LABEL } from '../../config/readingV2FeatureFlags';
import {
  READING_V2_SCHEMA_VERSION,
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
  type ReadingV2CanonicalTaskType,
} from '../../types/readingV2Taxonomy';
import {
  deserializeReadingV2CanonicalToEditorDocument,
  serializeReadingV2EditorDocumentToCanonical,
  validateReadingV2EditorDocument,
} from './readingV2EditorDocument.service';
import type {
  ReadingV2StudioWorkflowMetadata,
  ReadingV2StudioWorkflowMode,
} from './readingV2StudioWorkflow.service';

export interface ReadingV2StructuredTaskStateSummary {
  readonly tableGroupCount: number;
  readonly flowchartGroupCount: number;
  readonly diagramGroupCount: number;
  readonly tableBlankCount: number;
  readonly flowchartStepCount: number;
  readonly diagramHotspotCount: number;
  readonly diagramImageCount: number;
}

export interface ReadingV2EditorBlockNormalizationResult {
  readonly document: ReadingV2Document;
  readonly normalized: boolean;
  readonly issueCount: number;
  readonly firstIssue?: string;
}

export const getFirstTaskGroupId = (document: ReadingV2Document): string | null =>
  document.sectionIds
    .map((sectionId) => document.sections[sectionId]?.taskGroupIds[0])
    .find((taskGroupId) => taskGroupId !== undefined) ?? null;

export const getFirstPassageStimulusId = (document: ReadingV2Document): ReadingV2StimulusId | null =>
  document.sectionIds
    .map((sectionId) => document.sections[sectionId]?.stimulusIds[0])
    .find((stimulusId): stimulusId is ReadingV2StimulusId => stimulusId !== undefined) ?? null;

export const getSectionIdForStimulus = (
  document: ReadingV2Document,
  stimulusId: string | null,
): ReadingV2SectionId | undefined =>
  stimulusId
    ? document.sectionIds.find((sectionId) =>
        document.sections[sectionId]?.stimulusIds.includes(readingV2Ids.stimulusId(stimulusId)),
      )
    : undefined;

export const getPassageIdsByNumber = (
  document: ReadingV2Document,
  passageNumber: number,
): { readonly sectionId?: ReadingV2SectionId; readonly stimulusId?: ReadingV2StimulusId } => {
  const sectionId = document.sectionIds[passageNumber - 1];
  const section = sectionId ? document.sections[sectionId] : undefined;
  return {
    sectionId,
    stimulusId: section?.stimulusIds[0],
  };
};

export const getPassageText = (stimulus: ReadingV2StimulusNode | undefined): string => {
  if (!stimulus || stimulus.content.kind !== 'passage-content') {
    return '';
  }

  return stimulus.content.paragraphs.map((paragraph) => paragraph.text).join('\n\n');
};

export const createDefaultReadingV2StudioMetadata = (
  overrides: Partial<ReadingV2StudioWorkflowMetadata> = {},
): ReadingV2StudioWorkflowMetadata => ({
  title: overrides.title ?? '',
  productMarker: READING_V2_PRODUCT_LABEL,
  materialKind: overrides.materialKind ?? 'full-test',
  durationMinutes: overrides.durationMinutes ?? 60,
  difficulty: overrides.difficulty ?? 'intermediate',
  targetBand: overrides.targetBand ?? 'Band 6-7',
  description: overrides.description ?? '',
  tags: overrides.tags ?? [],
  visibility: overrides.visibility ?? 'private',
  ownerId: overrides.ownerId ?? '',
  provenanceSummary: overrides.provenanceSummary ?? 'Original Reading V2 draft',
  primaryTestTypeId: overrides.primaryTestTypeId,
  testTypeIds: overrides.testTypeIds ? [...overrides.testTypeIds] : undefined,
  testTypeConfigs: overrides.testTypeConfigs ? [...overrides.testTypeConfigs] : undefined,
});

export const createBlankReadingV2Document = (): ReadingV2Document => {
  const documentId = readingV2Ids.documentId('blank-reading-v2-draft');
  const sectionId = readingV2Ids.sectionId('blank-passage-1');
  const stimulusId = readingV2Ids.stimulusId('blank-passage-1-content');
  const anchorId = readingV2Ids.anchorId('blank-passage-1-paragraph-1');

  return {
    deliveryEngine: READING_V2_ENGINE,
    plane: 'canonical',
    schemaVersion: READING_V2_SCHEMA_VERSION,
    documentId,
    title: '',
    sectionIds: [sectionId],
    sections: {
      [sectionId]: {
        sectionId,
        title: '',
        stimulusIds: [stimulusId],
        taskGroupIds: [],
      },
    },
    stimuli: {
      [stimulusId]: {
        stimulusId,
        kind: 'passage',
        title: '',
        content: {
          kind: 'passage-content',
          paragraphs: [
            {
              anchorId,
              label: 'Paragraph 1',
              text: '',
            },
          ],
        },
        anchorIds: [anchorId],
      },
    },
    anchors: {
      [anchorId]: {
        anchorId,
        stimulusId,
        kind: 'paragraph',
        label: 'Paragraph 1',
      },
    },
    taskGroups: {},
    interactions: {},
    optionSets: {},
    validationState: { issues: [] },
  };
};

export const createResponseShapeForTaskType = (
  taskType: ReadingV2CanonicalTaskType,
  optionSetId: ReadingV2OptionSet['optionSetId'],
): ReadingV2Interaction['responseShape'] => {
  const family = getReadingV2TaskFamily(taskType);

  if (taskType === 'multiple-select') {
    return { kind: 'multi-select', optionSetId, selectionLimit: 2 };
  }

  if (family === 'choice') {
    return { kind: 'single-choice', optionSetId };
  }

  if (family === 'binary-judgement') {
    return {
      kind: 'binary-judgement',
      vocabulary: taskType === 'true-false-not-given' ? 'TFNG' : 'YNNG',
    };
  }

  if (family === 'matching') {
    return {
      kind: 'matching',
      optionSetId,
      optionReuse: taskType === 'matching-headings' || taskType === 'matching-sentence-endings'
        ? 'disallowed'
        : 'allowed',
    };
  }

  if (family === 'structured-layout') {
    return {
      kind: 'structured-entry',
      structure:
        taskType === 'table-completion'
          ? 'table'
          : taskType === 'flowchart-completion'
            ? 'flowchart'
            : 'diagram',
    };
  }

  return { kind: 'free-text', wordLimit: taskType === 'short-answer' ? 3 : 2 };
};

export const createOptionSetForTaskType = (
  taskType: ReadingV2CanonicalTaskType,
  taskGroupId: ReadingV2TaskGroupId,
  optionSetId: ReadingV2OptionSet['optionSetId'],
): ReadingV2OptionSet | null => {
  const family = getReadingV2TaskFamily(taskType);

  if (family !== 'choice' && family !== 'matching') {
    return null;
  }

  const headingOptions = taskType === 'matching-headings';
  const labels = headingOptions
    ? ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii']
    : taskType === 'summary-completion-list' || taskType === 'matching-information'
      ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
      : taskType === 'matching-sentence-endings'
        ? ['A', 'B', 'C', 'D', 'E', 'F', 'G']
        : taskType === 'matching-features'
          ? ['A', 'B', 'C', 'D', 'E']
          : ['A', 'B', 'C', 'D'];

  return {
    optionSetId,
    taskGroupId,
    options: labels.map((label) => ({
      optionId: `${optionSetId}-${label.toLowerCase()}`,
      label,
      text: '',
    })),
  };
};

export const createReadingV2ManualPassage = (
  document: ReadingV2Document,
  passageNumber: number,
): ReadingV2Document => {
  let nextDocument = document;

  for (let index = 0; index < passageNumber; index += 1) {
    const currentPassageNumber = index + 1;
    const existingSectionId = nextDocument.sectionIds[index];
    const existingSection = existingSectionId ? nextDocument.sections[existingSectionId] : undefined;
    if (existingSection?.stimulusIds[0]) {
      continue;
    }

    let sectionId = existingSectionId ?? readingV2Ids.sectionId(`manual-passage-${currentPassageNumber}`);
    let stimulusId = readingV2Ids.stimulusId(`manual-passage-${currentPassageNumber}-content`);
    let anchorId = readingV2Ids.anchorId(`manual-passage-${currentPassageNumber}-paragraph-1`);
    let uniqueSuffix = 2;

    while (!existingSectionId && nextDocument.sections[sectionId]) {
      sectionId = readingV2Ids.sectionId(`manual-passage-${currentPassageNumber}-${uniqueSuffix}`);
      uniqueSuffix += 1;
    }

    uniqueSuffix = 2;
    while (nextDocument.stimuli[stimulusId]) {
      stimulusId = readingV2Ids.stimulusId(`manual-passage-${currentPassageNumber}-content-${uniqueSuffix}`);
      uniqueSuffix += 1;
    }

    uniqueSuffix = 2;
    while (nextDocument.anchors[anchorId]) {
      anchorId = readingV2Ids.anchorId(`manual-passage-${currentPassageNumber}-paragraph-1-${uniqueSuffix}`);
      uniqueSuffix += 1;
    }

    const passage: ReadingV2StimulusNode = {
      stimulusId,
      kind: 'passage',
      title: '',
      content: {
        kind: 'passage-content',
        paragraphs: [{ anchorId, label: 'Paragraph 1', text: '' }],
      },
      anchorIds: [anchorId],
    };
    const section = {
      sectionId,
      title: '',
      stimulusIds: [stimulusId],
      taskGroupIds: existingSection?.taskGroupIds ?? [],
    };

    nextDocument = {
      ...nextDocument,
      sectionIds: existingSectionId ? nextDocument.sectionIds : [...nextDocument.sectionIds, sectionId],
      sections: { ...nextDocument.sections, [sectionId]: section },
      stimuli: { ...nextDocument.stimuli, [stimulusId]: passage },
      anchors: {
        ...nextDocument.anchors,
        [anchorId]: { anchorId, stimulusId, kind: 'paragraph', label: 'Paragraph 1' },
      },
    };
  }

  return nextDocument;
};

export const ensurePassageDocument = (
  document: ReadingV2Document,
  passageNumber: number,
): { readonly document: ReadingV2Document; readonly sectionId?: ReadingV2SectionId; readonly stimulusId?: ReadingV2StimulusId } => {
  const nextDocument = createReadingV2ManualPassage(document, passageNumber);
  const ids = getPassageIdsByNumber(nextDocument, passageNumber);
  return { document: nextDocument, ...ids };
};

export const normalizeStructuredDocumentThroughEditorBlocks = (
  document: ReadingV2Document,
): ReadingV2EditorBlockNormalizationResult => {
  try {
    const editorDocument = deserializeReadingV2CanonicalToEditorDocument(document);
    const blockingIssues = validateReadingV2EditorDocument(editorDocument)
      .filter((candidate) => candidate.severity === 'error');

    if (blockingIssues.length > 0) {
      return {
        document,
        normalized: false,
        issueCount: blockingIssues.length,
        firstIssue: blockingIssues[0]?.message,
      };
    }

    return {
      document: serializeReadingV2EditorDocumentToCanonical(editorDocument),
      normalized: true,
      issueCount: 0,
    };
  } catch (error) {
    return {
      document,
      normalized: false,
      issueCount: 1,
      firstIssue: error instanceof Error ? error.message : 'Editor block normalization failed.',
    };
  }
};

export const hasTeacherAnswerKey = (interaction: ReadingV2Interaction): boolean =>
  interaction.scoringRule.maxScore > 0
  && (interaction.scoringRule.acceptableAnswers ?? []).some((answer) => answer.trim().length > 0);

export const summarizeStructuredTaskState = (
  document: ReadingV2Document,
): ReadingV2StructuredTaskStateSummary => {
  const taskGroups = Object.values(document.taskGroups);
  const structuredStimuli = taskGroups
    .flatMap((taskGroup) => taskGroup.stimulusRefs.map((stimulusRef) => document.stimuli[stimulusRef.stimulusId]))
    .filter((stimulus): stimulus is ReadingV2StimulusNode => Boolean(stimulus));

  return {
    tableGroupCount: taskGroups.filter((taskGroup) => taskGroup.officialTaskType === 'table-completion').length,
    flowchartGroupCount: taskGroups.filter((taskGroup) => taskGroup.officialTaskType === 'flowchart-completion').length,
    diagramGroupCount: taskGroups.filter((taskGroup) => taskGroup.officialTaskType === 'diagram-labeling').length,
    tableBlankCount: structuredStimuli.reduce(
      (count, stimulus) =>
        count + (stimulus.content.kind === 'table-content'
          ? stimulus.content.rows.flatMap((row) => row).filter((cell) => cell.isBlank).length
          : 0),
      0,
    ),
    flowchartStepCount: structuredStimuli.reduce(
      (count, stimulus) => count + (stimulus.content.kind === 'flowchart-content' ? stimulus.content.steps.length : 0),
      0,
    ),
    diagramHotspotCount: structuredStimuli.reduce(
      (count, stimulus) => count + (stimulus.content.kind === 'diagram-content' ? stimulus.content.hotspots.length : 0),
      0,
    ),
    diagramImageCount: structuredStimuli.filter(
      (stimulus) => stimulus.content.kind === 'diagram-content' && Boolean(stimulus.content.imageUrl?.trim()),
    ).length,
  };
};

export const getReadingV2StudioModeLabel = (mode: ReadingV2StudioWorkflowMode): string => {
  switch (mode) {
    case 'create-blank':
      return 'Create blank';
    case 'create-from-import':
      return 'Create from import';
    case 'create-from-auto':
      return 'Create from Auto';
    case 'resume-draft':
      return 'Resume draft';
    case 'revise-published':
      return 'Edit published test';
    case 'duplicate-material':
      return 'Duplicate test';
    case 'extract-task-group-material':
      return 'Extract questions';
  }
};

export const makeUniqueReadingV2Id = <T extends string>(
  base: string,
  exists: (candidate: string) => boolean,
  makeId: (candidate: string) => T,
): T => {
  let suffix = 1;
  let candidate = makeId(base);

  while (exists(candidate)) {
    suffix += 1;
    candidate = makeId(`${base}-${suffix}`);
  }

  return candidate;
};

export const remapOptionResponseShape = (
  responseShape: ReadingV2Interaction['responseShape'],
  optionSetIdMap: ReadonlyMap<string, ReadingV2OptionSet['optionSetId']>,
): ReadingV2Interaction['responseShape'] => {
  if (responseShape.kind === 'single-choice' || responseShape.kind === 'matching' || responseShape.kind === 'multi-select') {
    return {
      ...responseShape,
      optionSetId: optionSetIdMap.get(responseShape.optionSetId) ?? responseShape.optionSetId,
    };
  }

  return responseShape;
};
