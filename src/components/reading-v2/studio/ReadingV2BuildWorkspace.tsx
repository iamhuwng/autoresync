// @ts-nocheck
import {
  IconCopy,
  IconEdit,
  IconPlus,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../modern/ToastNotification';
import r2StorageService from '../../../services/r2Storage';
import type { ReadingV2DerivedNumber } from '../../../services/reading-v2/readingV2Numbering.service';
import {
  readingV2Ids,
  type ReadingV2Anchor,
  type ReadingV2Document,
  type ReadingV2Interaction,
  type ReadingV2OptionSet,
  type ReadingV2PassageParagraph,
  type ReadingV2StimulusNode,
  type ReadingV2TaskGroup,
} from '../../../types/readingV2.types';
import {
  type ReadingV2CanonicalTaskType,
} from '../../../types/readingV2Taxonomy';
import type { ReadingV2ReviewIssue } from '../../../services/reading-v2/readingV2ReviewIssueMapping.service';
import type { ReadingV2StudioMetadata, ReadingV2Visibility } from './ReadingV2MetadataPanel';
import { ReadingV2PassageEditor } from './ReadingV2PassageEditor';
import { ReadingV2ReviewIssuesPanel } from './ReadingV2ReviewIssuesPanel';
import { ReadingV2TableCompletionBuilder } from './ReadingV2TableCompletionBuilder';
import { updateReadingV2InstructionLimits } from '../../../services/reading-v2/readingV2InstructionTemplates.service';
import { ChoiceEditor } from './editors/ChoiceEditor';
import { JudgementEditor } from './editors/JudgementEditor';
import { MatchingEditor } from './editors/MatchingEditor';
import { NoteCompletionEditor } from './editors/NoteCompletionEditor';
import {
  answerMatchesOption,
  formatAcceptedAnswers as formatAnswers,
  parseAcceptedAnswers as parseAnswers,
  setInteractionAnswerKey as setAnswerKey,
  type ReadingV2TaskEditorProps,
} from './editors/readingV2EditorHelpers';
import { SentenceCompletionEditor } from './editors/SentenceCompletionEditor';
import { ShortAnswerEditor } from './editors/ShortAnswerEditor';
import { SummaryCompletionEditor } from './editors/SummaryCompletionEditor';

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

export interface ReadingV2BuildWorkspaceProps {
  readonly document: ReadingV2Document;
  readonly metadata: ReadingV2StudioMetadata;
  readonly modeLabel: string;
  readonly passageSlots: readonly ReadingV2BuildPassageSlot[];
  readonly selectedPassageNumber: number;
  readonly selectedPassageTaskGroups: readonly ReadingV2TaskGroup[];
  readonly allTaskGroups: readonly ReadingV2TaskGroup[];
  readonly interactions: Readonly<Record<string, ReadingV2Interaction>>;
  readonly optionSets: Readonly<Record<string, ReadingV2OptionSet>>;
  readonly authoringNumbers: readonly ReadingV2DerivedNumber[];
  readonly selectedTaskGroupId?: string | null;
  readonly selectedQuestionLink?: ReadingV2QuestionLinkTarget | null;
  readonly reviewIssues: readonly ReadingV2ReviewIssue[];
  readonly publishBlocked: boolean;
  readonly workflowMessage?: string | null;
  readonly publishState: string;
  readonly workflowBusy?: boolean;
  readonly operationalActionLabel?: string;
  readonly onSaveDraft: () => void;
  readonly saveState?: 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
  readonly saveError?: string | null;
  readonly saveConflict?: boolean;
  readonly onKeepAsCopy?: () => void;
  readonly onReloadLatest?: () => void;
  readonly onPreview: () => void;
  readonly onPublish: () => void;
  readonly onExit: () => void;
  readonly onOperationalAction?: () => void;
  readonly onToolbarMoreToggle?: (outcome: 'open' | 'close') => void;
  readonly onSelectPassage: (passageNumber: number) => void;
  readonly onAddPassage?: () => void;
  readonly onRemovePassage?: (passageNumber: number) => void;
  readonly onMetadataChange: (metadata: ReadingV2StudioMetadata) => void;
  readonly onPassageTitleChange: (passageNumber: number, title: string) => void;
  readonly onPassageTextChange: (passageNumber: number, paragraphs: readonly ReadingV2PassageParagraph[]) => boolean | void;
  readonly onAddQuestionGroup: (taskType: ReadingV2CanonicalTaskType) => void;
  readonly onSelectTaskGroup: (taskGroupId: string) => void;
  readonly onTaskGroupChange: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onInteractionRemove: (interactionId: string, taskGroup: ReadingV2TaskGroup) => void;
  readonly onOptionSetChange: (optionSet: ReadingV2OptionSet) => void;
  readonly onDocumentChange: (document: ReadingV2Document) => void;
  readonly onPassageEditorAction?: (action: string, metadata?: Record<string, string | number | boolean | undefined>) => void;
  readonly onTableCompletionAction?: (outcome: string, metadata?: Record<string, string | number | boolean | undefined>) => void;
  readonly onQuestionLinkNavigation?: (target: ReadingV2QuestionLinkTarget) => void;
  readonly onQuestionLinkRepair?: (outcome: string, metadata?: Record<string, string | number | boolean | undefined>) => void;
  readonly onReviewIssuesAction?: (action: string, metadata?: Record<string, string | number | boolean | undefined>) => void;
  readonly renderIssueResolution?: (issue: ReadingV2ReviewIssue) => ReactNode;
  readonly onAddQuestion: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onDuplicateQuestionGroup: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onDeleteQuestionGroup: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onOpenQuestionGroupModal: () => void;
  readonly onCloseQuestionGroupModal: () => void;
}

const TASK_TYPE_CATEGORIES: readonly {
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

const UNSUPPORTED_TASK_TYPES: Partial<Record<ReadingV2CanonicalTaskType, string>> = {};

const TASK_TYPE_LABELS: Record<ReadingV2CanonicalTaskType, string> = {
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
  Number.isFinite(wordLimit)
    ? Math.min(3, Math.max(1, Math.round(wordLimit)))
    : fallback;

export const withGroupWordLimit = (
  taskGroup: ReadingV2TaskGroup,
  wordLimit: number,
): ReadingV2TaskGroup => ({
  ...taskGroup,
  instructionBlocks: taskGroup.instructionBlocks.map((block) => ({ ...block, text: updateReadingV2InstructionLimits(block.text, { wordLimit }) })),
  answerRule: {
    ...taskGroup.answerRule,
    wordLimit,
    responseShape: taskGroup.answerRule.responseShape.kind === 'free-text'
      ? {
          kind: 'free-text',
          wordLimit,
        }
      : taskGroup.answerRule.responseShape,
  },
});

export const withInteractionWordLimit = (
  interaction: ReadingV2Interaction,
  wordLimit: number,
): ReadingV2Interaction => ({
  ...interaction,
  responseShape: {
    kind: 'free-text',
    wordLimit,
  },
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

export function AddQuestionGroupModal({
  onClose,
  onContinue,
}: {
  readonly onClose: () => void;
  readonly onContinue: (taskType: ReadingV2CanonicalTaskType) => void;
}) {
  const [searchValue, setSearchValue] = useState('');
  const [selectedTaskType, setSelectedTaskType] = useState<ReadingV2CanonicalTaskType | null>(null);
  const normalizedSearch = searchValue.trim().toLowerCase();
  const visibleCategories = TASK_TYPE_CATEGORIES.map((category) => ({
    ...category,
    taskTypes: category.taskTypes.filter((taskType) =>
      TASK_TYPE_LABELS[taskType].toLowerCase().includes(normalizedSearch),
    ),
  })).filter((category) => category.taskTypes.length > 0);

  return (
    <div className="reading-v2-build-modal__backdrop">
      <section
        className="reading-v2-build-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reading-v2-add-question-group-title"
      >
        <header className="reading-v2-build-modal__header">
          <h2 id="reading-v2-add-question-group-title">Add Question Group</h2>
          <button
            className="reading-v2-build__icon-button"
            type="button"
            aria-label="Close add question group modal"
            onClick={onClose}
          >
            x
          </button>
        </header>
        <div className="reading-v2-build-modal__search">
          <label className="reading-v2-build-modal__search-label">
            <span className="reading-v2-studio__sr-only">Search question types</span>
            <input
              aria-label="Search question types"
              placeholder="Search question types..."
              value={searchValue}
              onChange={(event) => setSearchValue(event.currentTarget.value)}
            />
          </label>
        </div>
        <div className="reading-v2-build-modal__grid">
          {visibleCategories.map((category) => (
            <details key={category.category} className="reading-v2-build-modal__category" open={normalizedSearch.length > 0}>
              <summary>
                <span>{category.category}</span>
                <span>{category.taskTypes.length}</span>
              </summary>
              <div className="reading-v2-build-modal__types">
                {category.taskTypes.map((taskType) => {
                  const disabledReason = UNSUPPORTED_TASK_TYPES[taskType];
                  const selected = selectedTaskType === taskType;

                  return (
                    <button
                      key={taskType}
                      className="reading-v2-build-modal__type"
                      type="button"
                      aria-pressed={selected}
                      disabled={Boolean(disabledReason)}
                      onClick={() => setSelectedTaskType(taskType)}
                    >
                      <span>{TASK_TYPE_LABELS[taskType]}</span>
                      {disabledReason ? <small>{disabledReason}</small> : null}
                    </button>
                  );
                })}
              </div>
            </details>
          ))}
        </div>
        <footer className="reading-v2-build-modal__footer">
          <button className="reading-v2-studio__button" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="reading-v2-studio__button reading-v2-studio__button--primary"
            type="button"
            disabled={!selectedTaskType}
            onClick={() => {
              if (selectedTaskType) {
                onContinue(selectedTaskType);
              }
            }}
          >
            Continue
          </button>
        </footer>
      </section>
    </div>
  );
}

type FlowchartStimulus = ReadingV2StimulusNode & {
  readonly content: Extract<ReadingV2StimulusNode['content'], { readonly kind: 'flowchart-content' }>;
};

type DiagramStimulus = ReadingV2StimulusNode & {
  readonly content: Extract<ReadingV2StimulusNode['content'], { readonly kind: 'diagram-content' }>;
};

const isFlowchartStimulus = (stimulus: ReadingV2StimulusNode | undefined): stimulus is FlowchartStimulus =>
  stimulus?.content.kind === 'flowchart-content';

const isDiagramStimulus = (stimulus: ReadingV2StimulusNode | undefined): stimulus is DiagramStimulus =>
  stimulus?.content.kind === 'diagram-content';

type MediaStimulus = ReadingV2StimulusNode & {
  readonly content: Extract<ReadingV2StimulusNode['content'], { readonly kind: 'media-content' }>;
};

const isMediaStimulus = (stimulus: ReadingV2StimulusNode | undefined): stimulus is MediaStimulus =>
  stimulus?.content.kind === 'media-content';

const getFlowchartStimulus = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): FlowchartStimulus | undefined =>
  taskGroup.stimulusRefs
    .map((stimulusRef) => document.stimuli[stimulusRef.stimulusId])
    .find(isFlowchartStimulus);

const getDiagramStimulus = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): DiagramStimulus | undefined =>
  taskGroup.stimulusRefs
    .map((stimulusRef) => document.stimuli[stimulusRef.stimulusId])
    .find(isDiagramStimulus);

const findInteractionByAnchor = (
  interactions: readonly ReadingV2Interaction[],
  anchorId: string | undefined,
): ReadingV2Interaction | undefined =>
  anchorId
    ? interactions.find((interaction) => interaction.primaryAnchorId === anchorId)
    : undefined;

const replaceStimulus = (
  document: ReadingV2Document,
  stimulus: ReadingV2StimulusNode,
): ReadingV2Document => ({
  ...document,
  stimuli: {
    ...document.stimuli,
    [stimulus.stimulusId]: stimulus,
  },
});

const createUniqueAnchorId = (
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

const createUniqueInteractionId = (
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
  stimulusRefs: taskGroup.stimulusRefs.map((stimulusRef) =>
    stimulusRef.stimulusId === stimulus.stimulusId
      ? {
          ...stimulusRef,
          anchorIds: [...new Set([...(stimulusRef.anchorIds ?? []), anchorId])],
        }
      : stimulusRef,
  ),
});

const removeAnchorFromTaskGroupRef = (
  taskGroup: ReadingV2TaskGroup,
  stimulus: ReadingV2StimulusNode,
  anchorId: string,
): ReadingV2TaskGroup => ({
  ...taskGroup,
  stimulusRefs: taskGroup.stimulusRefs.map((stimulusRef) =>
    stimulusRef.stimulusId === stimulus.stimulusId
      ? {
          ...stimulusRef,
          anchorIds: (stimulusRef.anchorIds ?? []).filter((currentAnchorId) => currentAnchorId !== anchorId),
        }
      : stimulusRef,
  ),
});

const addStructuredInteractionToDocument = (input: {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly stimulus: ReadingV2StimulusNode;
  readonly anchor: ReadingV2Anchor;
  readonly promptText: string;
}): ReadingV2Document => {
  const existingInteraction = Object.values(input.document.interactions).find(
    (interaction) =>
      interaction.taskGroupId === input.taskGroup.taskGroupId
      && interaction.primaryAnchorId === input.anchor.anchorId,
  );

  if (existingInteraction) {
    return input.document;
  }

  const interactionId = createUniqueInteractionId(input.document, input.taskGroup);
  const currentTaskGroup = input.document.taskGroups[input.taskGroup.taskGroupId] ?? input.taskGroup;
  const taskType = currentTaskGroup.officialTaskType;
  const structure = taskType === 'flowchart-completion' ? 'flowchart' : 'diagram';
  const nextTaskGroup = addAnchorToTaskGroupRef(
    {
      ...currentTaskGroup,
      interactionIds: [...currentTaskGroup.interactionIds, interactionId],
    },
    input.stimulus,
    input.anchor.anchorId,
  );

  return {
    ...input.document,
    anchors: {
      ...input.document.anchors,
      [input.anchor.anchorId]: input.anchor,
    },
    taskGroups: {
      ...input.document.taskGroups,
      [nextTaskGroup.taskGroupId]: nextTaskGroup,
    },
    interactions: {
      ...input.document.interactions,
      [interactionId]: {
        interactionId,
        taskGroupId: currentTaskGroup.taskGroupId,
        responseShape: {
          kind: 'structured-entry',
          structure,
        },
        scoringRule: {
          maxScore: 1,
          acceptableAnswers: [],
        },
        reviewLabel: {},
        promptText: input.promptText,
        primaryAnchorId: input.anchor.anchorId,
        contextAnchorIds: [input.anchor.anchorId],
        placeholder: true,
      },
    },
  };
};

const updateInteractionPromptForAnchor = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  anchorId: string | undefined,
  promptText: string,
): ReadingV2Document => {
  const interaction = Object.values(document.interactions).find(
    (candidate) =>
      candidate.taskGroupId === taskGroup.taskGroupId
      && candidate.primaryAnchorId === anchorId,
  );

  if (!interaction) {
    return document;
  }

  return {
    ...document,
    interactions: {
      ...document.interactions,
      [interaction.interactionId]: {
        ...interaction,
        promptText,
      },
    },
  };
};

const removeUnlinkedStructuredAnchor = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  stimulus: ReadingV2StimulusNode,
  anchorId: string | undefined,
): ReadingV2Document => {
  if (!anchorId) {
    return document;
  }

  const nextAnchors = { ...document.anchors };
  delete nextAnchors[anchorId];
  const nextTaskGroup = removeAnchorFromTaskGroupRef(taskGroup, stimulus, anchorId);

  return {
    ...document,
    anchors: nextAnchors,
    taskGroups: {
      ...document.taskGroups,
      [nextTaskGroup.taskGroupId]: nextTaskGroup,
    },
    stimuli: {
      ...document.stimuli,
      [stimulus.stimulusId]: {
        ...stimulus,
        anchorIds: stimulus.anchorIds.filter((currentAnchorId) => currentAnchorId !== anchorId),
      },
    },
  };
};

const moveStructuredItem = <T,>(items: readonly T[], fromIndex: number, toIndex: number): readonly T[] => {
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= items.length || toIndex >= items.length) {
    return items;
  }

  const next = [...items];
  const [item] = next.splice(fromIndex, 1);

  if (item === undefined) {
    return items;
  }

  next.splice(toIndex, 0, item);
  return next;
};

function FlowchartTaskEditor({
  document,
  taskGroup,
  interactions,
  numberByInteractionId,
  selectedQuestionLink,
  onDocumentChange,
  onInteractionChange,
  onInteractionRemove,
  onQuestionLinkNavigation,
  onQuestionLinkRepair,
}: ReadingV2TaskEditorProps) {
  const stimulus = getFlowchartStimulus(document, taskGroup);
  const [pendingDeleteStepId, setPendingDeleteStepId] = useState<string | null>(null);

  if (!stimulus) {
    return (
      <section className="reading-v2-build-inline-check reading-v2-build-inline-check--warning">
        <span>This Flowchart Completion group needs a flowchart shell before editing can continue.</span>
      </section>
    );
  }

  const commitStimulus = (nextStimulus: FlowchartStimulus) => {
    onDocumentChange(replaceStimulus(document, nextStimulus));
  };

  const updateStepText = (stepId: string, anchorId: string | undefined, text: string) => {
    const nextStimulus: FlowchartStimulus = {
      ...stimulus,
      content: {
        ...stimulus.content,
        steps: stimulus.content.steps.map((step) =>
          step.stepId === stepId
            ? {
                ...step,
                text,
              }
            : step,
        ),
      },
    };
    const nextDocument = updateInteractionPromptForAnchor(
      replaceStimulus(document, nextStimulus),
      taskGroup,
      anchorId,
      text,
    );
    onDocumentChange(nextDocument);
  };

  const markStepAsBlank = (stepId: string, stepIndex: number) => {
    const step = stimulus.content.steps.find((candidate) => candidate.stepId === stepId);
    if (!step) {
      return;
    }

    const anchorId = step.anchorId ?? createUniqueAnchorId(document, taskGroup, `flow-step-${stepIndex + 1}`);
    const anchor: ReadingV2Anchor = document.anchors[anchorId] ?? {
      anchorId,
      stimulusId: stimulus.stimulusId,
      kind: 'flow-step',
      label: `Flowchart step ${stepIndex + 1}`,
    };
    const nextStimulus: FlowchartStimulus = {
      ...stimulus,
      anchorIds: stimulus.anchorIds.includes(anchorId)
        ? stimulus.anchorIds
        : [...stimulus.anchorIds, anchorId],
      content: {
        ...stimulus.content,
        steps: stimulus.content.steps.map((current) =>
          current.stepId === stepId
            ? {
                ...current,
                anchorId,
              }
            : current,
        ),
      },
    };
    const nextDocument = addStructuredInteractionToDocument({
      document: replaceStimulus(document, nextStimulus),
      taskGroup,
      stimulus: nextStimulus,
      anchor,
      promptText: step.text.trim() || `Flowchart step ${stepIndex + 1}`,
    });
    onDocumentChange(nextDocument);
  };

  const addStep = () => {
    const nextIndex = stimulus.content.steps.length + 1;
    const stepId = `${taskGroup.taskGroupId}-flow-step-${nextIndex}`;
    const steps = stimulus.content.steps.map((step, index) =>
      index === stimulus.content.steps.length - 1
        ? {
            ...step,
            nextStepIds: [...new Set([...(step.nextStepIds ?? []), stepId])],
          }
        : step,
    );
    const nextStimulus: FlowchartStimulus = {
      ...stimulus,
      content: {
        ...stimulus.content,
        steps: [
          ...steps,
          {
            stepId,
            text: `Step ${nextIndex}`,
          },
        ],
      },
    };
    commitStimulus(nextStimulus);
  };

  const moveStep = (fromIndex: number, toIndex: number) => {
    const nextStimulus: FlowchartStimulus = {
      ...stimulus,
      content: {
        ...stimulus.content,
        steps: moveStructuredItem(stimulus.content.steps, fromIndex, toIndex),
      },
    };
    commitStimulus(nextStimulus);
  };

  const removeStep = (stepId: string) => {
    const step = stimulus.content.steps.find((candidate) => candidate.stepId === stepId);
    const linkedInteraction = findInteractionByAnchor(interactions, step?.anchorId);

    if (linkedInteraction) {
      onInteractionRemove(linkedInteraction.interactionId, taskGroup);
      return;
    }

    const nextStimulus: FlowchartStimulus = {
      ...stimulus,
      content: {
        ...stimulus.content,
        steps: stimulus.content.steps
          .filter((current) => current.stepId !== stepId)
          .map((current) => ({
            ...current,
            nextStepIds: current.nextStepIds?.filter((nextStepId) => nextStepId !== stepId),
          })),
      },
    };
    onDocumentChange(removeUnlinkedStructuredAnchor(
      replaceStimulus(document, nextStimulus),
      taskGroup,
      nextStimulus,
      step?.anchorId,
    ));
  };

  return (
    <section className="reading-v2-flowchart-editor" aria-label="Flowchart Completion dedicated editor">
      <label>
        Title
        <input
          aria-label="Flowchart title"
          value={stimulus.title ?? ''}
          onChange={(event) =>
            commitStimulus({
              ...stimulus,
              title: event.currentTarget.value,
            })
          }
        />
      </label>

      <section className="reading-v2-flowchart-editor__canvas" aria-label="Flowchart steps">
        {stimulus.content.steps.map((step, stepIndex) => {
          const interaction = findInteractionByAnchor(interactions, step.anchorId);
          const questionNumber = interaction
            ? numberByInteractionId.get(interaction.interactionId) ?? stepIndex + 1
            : undefined;
          const answerComplete = interaction
            ? (interaction.scoringRule.acceptableAnswers ?? []).some((answer) => answer.trim().length > 0)
            : true;
          const linkedSelected = selectedQuestionLink?.anchorId === step.anchorId
            || selectedQuestionLink?.interactionId === interaction?.interactionId;

          return (
            <div className="reading-v2-flowchart-editor__step-wrap" key={step.stepId}>
              <section
                className="reading-v2-flowchart-editor__step"
                data-blank={interaction ? 'true' : 'false'}
                data-linked-selected={linkedSelected ? 'true' : 'false'}
                data-needs-attention={!answerComplete ? 'true' : 'false'}
                aria-label={`Flowchart step ${stepIndex + 1}`}
              >
                <span className="reading-v2-flowchart-editor__drag" aria-hidden="true">::</span>
                {interaction ? (
                  <span className="reading-v2-flowchart-editor__blank-marker">[{questionNumber}]</span>
                ) : null}
                <input
                  aria-label={`Flowchart step ${stepIndex + 1} text`}
                  value={step.text}
                  onChange={(event) => updateStepText(step.stepId, step.anchorId, event.currentTarget.value)}
                />
                <div className="reading-v2-flowchart-editor__step-actions">
                  <button
                    className="reading-v2-build__icon-button"
                    type="button"
                    disabled={stepIndex === 0}
                    aria-label={`Move flowchart step ${stepIndex + 1} up`}
                    onClick={() => moveStep(stepIndex, stepIndex - 1)}
                  >
                    Up
                  </button>
                  <button
                    className="reading-v2-build__icon-button"
                    type="button"
                    disabled={stepIndex === stimulus.content.steps.length - 1}
                    aria-label={`Move flowchart step ${stepIndex + 1} down`}
                    onClick={() => moveStep(stepIndex, stepIndex + 1)}
                  >
                    Down
                  </button>
                  {interaction ? null : (
                    <button
                      className="reading-v2-build__icon-button"
                      type="button"
                      onClick={() => {
                        markStepAsBlank(step.stepId, stepIndex);
                        onQuestionLinkRepair?.('flow-step-linked-question-created', {
                          taskGroupId: taskGroup.taskGroupId,
                          stepId: step.stepId,
                          stepNumber: stepIndex + 1,
                        });
                      }}
                    >
                      Mark as Blank
                    </button>
                  )}
                  {interaction ? (
                    <button
                      className="reading-v2-build__icon-button"
                      type="button"
                      onClick={() => onQuestionLinkNavigation?.({
                        anchorId: step.anchorId,
                        interactionId: interaction.interactionId,
                        taskGroupId: taskGroup.taskGroupId,
                        source: 'block',
                      })}
                    >
                      Reveal question
                    </button>
                  ) : null}
                  <button
                    className="reading-v2-build__icon-button"
                    type="button"
                    onClick={() => setPendingDeleteStepId(step.stepId)}
                  >
                    Remove Step
                  </button>
                </div>
              </section>
              {stepIndex < stimulus.content.steps.length - 1 ? (
                <span className="reading-v2-flowchart-editor__arrow" aria-hidden="true" />
              ) : null}

              {pendingDeleteStepId === step.stepId ? (
                <section className="reading-v2-build-confirm" role="alert">
                  <span>Remove flowchart step {stepIndex + 1}? Linked answer blanks will be removed too.</span>
                  <div className="reading-v2-studio__inline-actions">
                    <button className="reading-v2-studio__button reading-v2-studio__button--quiet" type="button" onClick={() => setPendingDeleteStepId(null)}>
                      Keep step
                    </button>
                    <button
                      className="reading-v2-studio__button reading-v2-studio__button--danger"
                      type="button"
                      onClick={() => {
                        setPendingDeleteStepId(null);
                        removeStep(step.stepId);
                      }}
                    >
                      Remove step
                    </button>
                  </div>
                </section>
              ) : null}
            </div>
          );
        })}

        <button className="reading-v2-studio__button reading-v2-studio__button--quiet" type="button" onClick={addStep}>
          Add Step
        </button>
      </section>

      <section className="reading-v2-flowchart-editor__answer-key" aria-label="Flowchart answer key">
        <h4>Answer Key</h4>
        {interactions.map((interaction, interactionIndex) => {
          const questionNumber = numberByInteractionId.get(interaction.interactionId) ?? interactionIndex + 1;
          const answers = interaction.scoringRule.acceptableAnswers ?? [];
          const answerComplete = answers.some((answer) => answer.trim().length > 0);

          return (
            <label
              className="reading-v2-flowchart-editor__answer-row"
              data-linked-selected={selectedQuestionLink?.interactionId === interaction.interactionId ? 'true' : 'false'}
              key={interaction.interactionId}
            >
              <span>{questionNumber}</span>
              <input
                aria-label={`Flowchart answer for Question ${questionNumber}`}
                data-answer-state={answerComplete ? 'complete' : 'missing'}
                placeholder="Correct answer"
                value={formatAnswers(answers)}
                onChange={(event) => onInteractionChange(setAnswerKey(interaction, parseAnswers(event.currentTarget.value)))}
              />
            </label>
          );
        })}
      </section>
    </section>
  );
}

function DiagramLabelingTaskEditor({
  document,
  taskGroup,
  interactions,
  numberByInteractionId,
  selectedQuestionLink,
  onDocumentChange,
  onInteractionChange,
  onInteractionRemove,
  onQuestionLinkNavigation,
  onQuestionLinkRepair,
}: ReadingV2TaskEditorProps) {
  const stimulus = getDiagramStimulus(document, taskGroup);
  const [imageSourceMode, setImageSourceMode] = useState<'url' | 'upload'>(() =>
    stimulus?.content.imageUrl?.startsWith('data:') ? 'upload' : 'url',
  );
  const [uploadingImage, setUploadingImage] = useState(false);
  const documentRef = useRef(document);
  documentRef.current = document;

  if (!stimulus) {
    return (
      <section className="reading-v2-build-inline-check reading-v2-build-inline-check--warning">
        <span>This Diagram Labelling group needs a diagram shell before editing can continue.</span>
      </section>
    );
  }

  const commitStimulus = (nextStimulus: DiagramStimulus) => {
    onDocumentChange(replaceStimulus(document, nextStimulus));
  };

  const addLabel = () => {
    const nextIndex = stimulus.content.hotspots.length + 1;
    const anchorId = createUniqueAnchorId(document, taskGroup, `diagram-hotspot-${nextIndex}`);
    const anchor: ReadingV2Anchor = {
      anchorId,
      stimulusId: stimulus.stimulusId,
      kind: 'diagram-hotspot',
      label: `Diagram answer ${nextIndex}`,
    };
    const nextStimulus: DiagramStimulus = {
      ...stimulus,
      anchorIds: [...stimulus.anchorIds, anchorId],
      content: {
        ...stimulus.content,
        hotspots: [
          ...stimulus.content.hotspots,
          {
            anchorId,
            label: `Question ${nextIndex}`,
            xPercent: 50,
            yPercent: 50,
          },
        ],
      },
    };
    const nextDocument = addStructuredInteractionToDocument({
      document: replaceStimulus(document, nextStimulus),
      taskGroup,
      stimulus: nextStimulus,
      anchor,
      promptText: `Question ${nextIndex}`,
    });
    onDocumentChange(nextDocument);
  };

  const removeLabel = (anchorId: string) => {
    const linkedInteraction = findInteractionByAnchor(interactions, anchorId);
    if (linkedInteraction) {
      onInteractionRemove(linkedInteraction.interactionId, taskGroup);
      return;
    }

    const nextStimulus: DiagramStimulus = {
      ...stimulus,
      content: {
        ...stimulus.content,
        hotspots: stimulus.content.hotspots.filter((hotspot) => hotspot.anchorId !== anchorId),
      },
    };
    onDocumentChange(removeUnlinkedStructuredAnchor(
      replaceStimulus(document, nextStimulus),
      taskGroup,
      nextStimulus,
      anchorId,
    ));
  };

  const handleDiagramFile = async (file: File | undefined) => {
    if (!file || uploadingImage) {
      return;
    }
    setUploadingImage(true);
    try {
      const { url } = await r2StorageService.uploadImage(file);
      const currentDocument = documentRef.current;
      const currentStimulus = getDiagramStimulus(currentDocument, taskGroup);
      if (currentStimulus) {
        onDocumentChange(replaceStimulus(currentDocument, {
          ...currentStimulus,
          content: { ...currentStimulus.content, imageUrl: url },
        }));
        toast.success('Diagram image uploaded. Save the draft when ready.');
      }
    } catch {
      toast.error('Could not upload the diagram image. Please try again.');
    } finally {
      setUploadingImage(false);
    }
  };

  const imagePresent = Boolean(stimulus.content.imageUrl?.trim());

  return (
    <section className="reading-v2-diagram-editor" aria-label="Diagram Labelling dedicated editor">
      <label>
        Diagram title
        <input
          aria-label="Diagram title"
          value={stimulus.title ?? ''}
          onChange={(event) =>
            commitStimulus({
              ...stimulus,
              title: event.currentTarget.value,
            })
          }
        />
      </label>

      <section className="reading-v2-diagram-editor__source" aria-label="Diagram image source">
        <div className="reading-v2-diagram-editor__source-header">
          <h4>Diagram image</h4>
          <div className="reading-v2-diagram-editor__source-toggle" role="group" aria-label="Choose diagram image source">
            <button
              type="button"
              aria-pressed={imageSourceMode === 'url'}
              data-selected={imageSourceMode === 'url' ? 'true' : 'false'}
              onClick={() => setImageSourceMode('url')}
            >
              Use URL
            </button>
            <button
              type="button"
              aria-pressed={imageSourceMode === 'upload'}
              data-selected={imageSourceMode === 'upload' ? 'true' : 'false'}
              onClick={() => setImageSourceMode('upload')}
            >
              Upload file
            </button>
          </div>
        </div>

        {imageSourceMode === 'url' ? (
          <label key="diagram-image-url-source">
            Diagram image URL
            <input
              aria-label="Diagram image URL"
              placeholder="https://..."
              value={stimulus.content.imageUrl ?? ''}
              onChange={(event) =>
                commitStimulus({
                  ...stimulus,
                  content: {
                    ...stimulus.content,
                    imageUrl: event.currentTarget.value,
                  },
                })
              }
            />
          </label>
        ) : (
          <label key="diagram-image-upload-source" className="reading-v2-diagram-editor__upload-field">
            Diagram image file
            <input
              aria-label="Diagram image file"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={uploadingImage}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                void handleDiagramFile(file);
              }}
            />
            <span>{uploadingImage ? 'Uploading image…' : 'PNG, JPG, or WebP stored with this draft.'}</span>
          </label>
        )}
      </section>

      {!imagePresent ? (
        <section className="reading-v2-task-editor__error" role="alert">
          Image required for diagram labelling question type.
        </section>
      ) : null}

      <section className="reading-v2-diagram-editor__canvas" aria-label="Diagram image preview">
        {imagePresent ? (
          <img src={stimulus.content.imageUrl} alt={stimulus.title?.trim() || 'Diagram for labelling'} />
        ) : (
          <div className="reading-v2-diagram-editor__empty-visual" aria-hidden="true">
            <span />
          </div>
        )}
      </section>

      <section className="reading-v2-diagram-editor__labels" aria-label="Diagram answer key">
        <div className="reading-v2-diagram-editor__labels-header">
          <h4>Answer Key</h4>
          <button className="reading-v2-studio__button reading-v2-studio__button--quiet" type="button" onClick={addLabel}>
            Add answer field
          </button>
        </div>
        {stimulus.content.hotspots.map((hotspot, hotspotIndex) => {
          const interaction = findInteractionByAnchor(interactions, hotspot.anchorId);
          const questionNumber = interaction
            ? numberByInteractionId.get(interaction.interactionId) ?? hotspotIndex + 1
            : hotspotIndex + 1;
          const answers = interaction?.scoringRule.acceptableAnswers ?? [];
          const answerComplete = answers.some((answer) => answer.trim().length > 0);
          const linkedSelected = selectedQuestionLink?.anchorId === hotspot.anchorId
            || selectedQuestionLink?.interactionId === interaction?.interactionId;

          return (
            <section
              className="reading-v2-diagram-editor__label-row"
              data-linked-selected={linkedSelected ? 'true' : 'false'}
              data-needs-attention={!answerComplete ? 'true' : 'false'}
              key={hotspot.anchorId}
            >
              <span className="reading-v2-diagram-editor__label-number">{questionNumber}</span>
              <div className="reading-v2-diagram-editor__label-fields">
                {interaction ? (
                  <label>
                    Accepted answers
                    <input
                      aria-label={`Diagram answer for Question ${questionNumber}`}
                      data-answer-state={answerComplete ? 'complete' : 'missing'}
                      placeholder="Correct answer"
                      value={formatAnswers(answers)}
                      onChange={(event) => onInteractionChange(setAnswerKey(interaction, parseAnswers(event.currentTarget.value)))}
                    />
                  </label>
                ) : (
                  <button
                    className="reading-v2-studio__button reading-v2-studio__button--quiet"
                    type="button"
                    onClick={() => {
                      const anchor: ReadingV2Anchor = document.anchors[hotspot.anchorId] ?? {
                        anchorId: hotspot.anchorId,
                        stimulusId: stimulus.stimulusId,
                        kind: 'diagram-hotspot',
                        label: `Diagram answer ${questionNumber}`,
                      };
                      onDocumentChange(addStructuredInteractionToDocument({
                        document,
                        taskGroup,
                        stimulus,
                        anchor,
                        promptText: `Question ${questionNumber}`,
                      }));
                      onQuestionLinkRepair?.('diagram-target-linked-question-created', {
                        anchorId: hotspot.anchorId,
                        taskGroupId: taskGroup.taskGroupId,
                      });
                      onQuestionLinkNavigation?.({
                        anchorId: hotspot.anchorId,
                        taskGroupId: taskGroup.taskGroupId,
                        source: 'repair',
                      });
                    }}
                  >
                    Create answer key
                  </button>
                )}
              </div>
              {interaction ? (
                <button
                  className="reading-v2-build__icon-button"
                  type="button"
                  onClick={() => onQuestionLinkNavigation?.({
                    anchorId: hotspot.anchorId,
                    interactionId: interaction.interactionId,
                    taskGroupId: taskGroup.taskGroupId,
                    source: 'block',
                  })}
                >
                  Reveal
                </button>
              ) : null}
              <button
                className="reading-v2-build__icon-button"
                type="button"
                aria-label={`Delete answer field for Question ${questionNumber}`}
                onClick={() => removeLabel(hotspot.anchorId)}
              >
                Delete
              </button>
            </section>
          );
        })}
      </section>
    </section>
  );
}

interface ReadingV2TaskEditorDefinition {
  readonly taskType: ReadingV2CanonicalTaskType;
  readonly designFolder: string;
  readonly status: 'active' | 'inactive';
  readonly blocker?: string;
  readonly render: (props: ReadingV2TaskEditorProps) => ReactNode;
}

const renderChoiceTaskEditor = (props: ReadingV2TaskEditorProps): ReactNode => <ChoiceEditor {...props} />;
const renderShortAnswerTaskEditor = (props: ReadingV2TaskEditorProps): ReactNode => <ShortAnswerEditor {...props} />;
const renderJudgementTaskEditor = (props: ReadingV2TaskEditorProps): ReactNode => <JudgementEditor {...props} />;
const renderSentenceCompletionTaskEditor = (props: ReadingV2TaskEditorProps): ReactNode => <SentenceCompletionEditor {...props} />;
const renderSummaryCompletionTaskEditor = (props: ReadingV2TaskEditorProps): ReactNode => <SummaryCompletionEditor {...props} />;
const renderNoteCompletionTaskEditor = (props: ReadingV2TaskEditorProps): ReactNode => <NoteCompletionEditor {...props} />;
const renderMatchingTaskEditor = (props: ReadingV2TaskEditorProps): ReactNode => <MatchingEditor {...props} />;

const renderTableCompletionTaskEditor = ({
  document,
  taskGroup,
  interactions,
  authoringNumbers,
  selectedQuestionLink,
  onDocumentChange,
  onTableCompletionAction,
  onQuestionLinkNavigation,
  onQuestionLinkRepair,
}: ReadingV2TaskEditorProps): ReactNode => (
  <ReadingV2TableCompletionBuilder
    document={document}
    taskGroup={taskGroup}
    interactions={interactions}
    visibleNumbers={authoringNumbers}
    selectedLinkAnchorId={selectedQuestionLink?.anchorId}
    onDocumentChange={onDocumentChange}
    onTableCompletionAction={onTableCompletionAction}
    onQuestionLinkNavigation={onQuestionLinkNavigation}
    onQuestionLinkRepair={onQuestionLinkRepair}
  />
);

const renderFlowchartTaskEditor = (props: ReadingV2TaskEditorProps): ReactNode => (
  <FlowchartTaskEditor {...props} />
);

const renderDiagramLabelingTaskEditor = (props: ReadingV2TaskEditorProps): ReactNode => (
  <DiagramLabelingTaskEditor {...props} />
);

export const ReadingV2TaskEditorRegistry: Readonly<Record<ReadingV2CanonicalTaskType, ReadingV2TaskEditorDefinition>> = {
  'multiple-choice': {
    taskType: 'multiple-choice',
    designFolder: 'ielts_choice_short_answer_editors',
    status: 'active',
    render: renderChoiceTaskEditor,
  },
  'sentence-completion': {
    taskType: 'sentence-completion',
    designFolder: 'ielts_sentence_summary_completion_editors',
    status: 'active',
    render: renderSentenceCompletionTaskEditor,
  },
  'matching-headings': {
    taskType: 'matching-headings',
    designFolder: 'ielts_matching_headings_information_editors',
    status: 'active',
    render: renderMatchingTaskEditor,
  },
  'true-false-not-given': {
    taskType: 'true-false-not-given',
    designFolder: 'ielts_judgement_task_editors',
    status: 'active',
    render: renderJudgementTaskEditor,
  },
  'summary-completion-list': {
    taskType: 'summary-completion-list',
    designFolder: 'ielts_list_summary_note_completion_editors',
    status: 'active',
    render: renderSummaryCompletionTaskEditor,
  },
  'yes-no-not-given': {
    taskType: 'yes-no-not-given',
    designFolder: 'ielts_judgement_task_editors',
    status: 'active',
    render: renderJudgementTaskEditor,
  },
  'summary-completion-text': {
    taskType: 'summary-completion-text',
    designFolder: 'ielts_sentence_summary_completion_editors',
    status: 'active',
    render: renderSummaryCompletionTaskEditor,
  },
  'note-completion': {
    taskType: 'note-completion',
    designFolder: 'ielts_list_summary_note_completion_editors',
    status: 'active',
    render: renderNoteCompletionTaskEditor,
  },
  'matching-information': {
    taskType: 'matching-information',
    designFolder: 'ielts_matching_headings_information_editors',
    status: 'active',
    render: renderMatchingTaskEditor,
  },
  'matching-features': {
    taskType: 'matching-features',
    designFolder: 'ielts_matching_features_endings_editors',
    status: 'active',
    render: renderMatchingTaskEditor,
  },
  'matching-sentence-endings': {
    taskType: 'matching-sentence-endings',
    designFolder: 'ielts_matching_features_endings_editors',
    status: 'active',
    render: renderMatchingTaskEditor,
  },
  'multiple-select': {
    taskType: 'multiple-select',
    designFolder: 'ielts_choice_short_answer_editors',
    status: 'active',
    render: renderChoiceTaskEditor,
  },
  'short-answer': {
    taskType: 'short-answer',
    designFolder: 'ielts_choice_short_answer_editors',
    status: 'active',
    render: renderShortAnswerTaskEditor,
  },
  'table-completion': {
    taskType: 'table-completion',
    designFolder: 'ielts_table_completion_editor',
    status: 'active',
    render: renderTableCompletionTaskEditor,
  },
  'flowchart-completion': {
    taskType: 'flowchart-completion',
    designFolder: 'ielts_flowchart_diagram_editors',
    status: 'active',
    render: renderFlowchartTaskEditor,
  },
  'diagram-labeling': {
    taskType: 'diagram-labeling',
    designFolder: 'ielts_flowchart_diagram_editors',
    status: 'active',
    render: renderDiagramLabelingTaskEditor,
  },
};

const getFirstPassageAnchorIdForTaskGroup = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): string | undefined => {
  const passageStimulus = taskGroup.stimulusRefs
    .map((stimulusRef) => document.stimuli[stimulusRef.stimulusId])
    .find((stimulus) => stimulus?.content.kind === 'passage-content');

  return passageStimulus?.anchorIds[0];
};

const optionRepairIdPart = (value: string): string =>
  value.replace(/[^a-z0-9-]/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'option';

export function QuestionLinkPanel({
  document,
  taskGroup,
  interactions,
  optionSet,
  numberByInteractionId,
  selectedQuestionLink,
  onInteractionChange,
  onOptionSetChange,
  onQuestionLinkNavigation,
  onQuestionLinkRepair,
}: {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interactions: readonly ReadingV2Interaction[];
  readonly optionSet?: ReadingV2OptionSet;
  readonly numberByInteractionId: ReadonlyMap<string, number>;
  readonly selectedQuestionLink?: ReadingV2QuestionLinkTarget | null;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onOptionSetChange: (optionSet: ReadingV2OptionSet) => void;
  readonly onQuestionLinkNavigation?: (target: ReadingV2QuestionLinkTarget) => void;
  readonly onQuestionLinkRepair?: (outcome: string, metadata?: Record<string, string | number | boolean | undefined>) => void;
}) {
  const fallbackPassageAnchorId = getFirstPassageAnchorIdForTaskGroup(document, taskGroup);
  const linkRows = interactions.map((interaction, interactionIndex) => {
    const questionNumber = numberByInteractionId.get(interaction.interactionId) ?? interactionIndex + 1;
    const answers = interaction.scoringRule.acceptableAnswers ?? [];
    const answerMissing = !answers.some((answer) => answer.trim().length > 0);
    const staleOptionAnswer = optionSet
      ? answers.find((answer) =>
          answer.trim().length > 0
          && !optionSet.options.some((option) => answerMatchesOption(answer, option)),
        )
      : undefined;
    const selected =
      selectedQuestionLink?.interactionId === interaction.interactionId
      || (interaction.primaryAnchorId && selectedQuestionLink?.anchorId === interaction.primaryAnchorId);
    const needsAttention = !interaction.primaryAnchorId || answerMissing || Boolean(staleOptionAnswer);

    return {
      answerMissing,
      interaction,
      needsAttention,
      questionNumber,
      selected,
      staleOptionAnswer,
    };
  });
  const visibleRows = linkRows.filter((row) => row.needsAttention || row.selected);

  if (visibleRows.length === 0) {
    return null;
  }

  const issueCount = linkRows.filter((row) => row.needsAttention).length;

  return (
    <section className="reading-v2-question-links" aria-label={`Question links for ${taskGroup.groupTitle ?? taskGroup.taskGroupId}`}>
      <div className="reading-v2-question-links__heading">
        <h4>Question Link Checks</h4>
        <span>{issueCount > 0 ? `${issueCount} issue${issueCount === 1 ? '' : 's'}` : `${visibleRows.length} selected`}</span>
      </div>
      <div className="reading-v2-question-links__rows">
        {visibleRows.map(({
          answerMissing,
          interaction,
          needsAttention,
          questionNumber,
          selected,
          staleOptionAnswer,
        }) => {
          return (
            <section
              className="reading-v2-question-links__row"
              data-linked-selected={selected ? 'true' : 'false'}
              data-needs-attention={needsAttention ? 'true' : 'false'}
              key={interaction.interactionId}
            >
              <strong>Q{questionNumber}</strong>
              <span>{interaction.primaryAnchorId ? 'Linked' : 'No block link'}</span>
              {answerMissing ? <span>Missing answer</span> : null}
              {staleOptionAnswer ? <span>Stale option</span> : null}
              <div className="reading-v2-question-links__actions">
                <button
                  className="reading-v2-studio__button reading-v2-studio__button--quiet"
                  type="button"
                  disabled={!interaction.primaryAnchorId}
                  onClick={() => onQuestionLinkNavigation?.({
                    anchorId: interaction.primaryAnchorId,
                    interactionId: interaction.interactionId,
                    taskGroupId: taskGroup.taskGroupId,
                    source: 'question',
                  })}
                >
                  Reveal linked block
                </button>
                {!interaction.primaryAnchorId && fallbackPassageAnchorId ? (
                  <button
                    className="reading-v2-studio__button reading-v2-studio__button--quiet"
                    type="button"
                    onClick={() => {
                      onInteractionChange({
                        ...interaction,
                        primaryAnchorId: readingV2Ids.anchorId(fallbackPassageAnchorId),
                        contextAnchorIds: [readingV2Ids.anchorId(fallbackPassageAnchorId)],
                      });
                      onQuestionLinkRepair?.('orphan-question-linked-to-passage', {
                        anchorId: fallbackPassageAnchorId,
                        interactionId: interaction.interactionId,
                        taskGroupId: taskGroup.taskGroupId,
                      });
                      onQuestionLinkNavigation?.({
                        anchorId: fallbackPassageAnchorId,
                        interactionId: interaction.interactionId,
                        taskGroupId: taskGroup.taskGroupId,
                        source: 'repair',
                      });
                    }}
                  >
                    Link to passage
                  </button>
                ) : null}
                {staleOptionAnswer && optionSet ? (
                  <button
                    className="reading-v2-studio__button reading-v2-studio__button--quiet"
                    type="button"
                    onClick={() => {
                      const optionId = `${optionSet.optionSetId}-${optionRepairIdPart(staleOptionAnswer)}`;
                      onOptionSetChange({
                        ...optionSet,
                        options: [
                          ...optionSet.options,
                          {
                            optionId,
                            label: staleOptionAnswer,
                            text: staleOptionAnswer,
                          },
                        ],
                      });
                      onQuestionLinkRepair?.('stale-option-added-to-bank', {
                        answer: staleOptionAnswer,
                        interactionId: interaction.interactionId,
                        taskGroupId: taskGroup.taskGroupId,
                      });
                    }}
                  >
                    Add missing option
                  </button>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}

export function ReadingV2QuestionGroupCard({
  document,
  taskGroup,
  interactions,
  optionSet,
  optionSets,
  visibleRange,
  numberByInteractionId,
  selected,
  authoringNumbers,
  selectedQuestionLink,
  onSelect,
  onTaskGroupChange,
  onInteractionChange,
  onInteractionRemove,
  onOptionSetChange,
  onDocumentChange,
  onTableCompletionAction,
  reviewIssues,
  onReviewIssueActivate,
  onQuestionLinkNavigation,
  onQuestionLinkRepair,
  onAddQuestion,
  onDuplicateQuestionGroup,
  onDeleteQuestionGroup,
}: {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interactions: readonly ReadingV2Interaction[];
  readonly optionSet?: ReadingV2OptionSet;
  readonly optionSets: Readonly<Record<string, ReadingV2OptionSet>>;
  readonly visibleRange: string;
  readonly numberByInteractionId: ReadonlyMap<string, number>;
  readonly selected: boolean;
  readonly authoringNumbers: readonly ReadingV2DerivedNumber[];
  readonly selectedQuestionLink?: ReadingV2QuestionLinkTarget | null;
  readonly onSelect: (taskGroupId: string) => void;
  readonly onTaskGroupChange: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onInteractionRemove: (interactionId: string, taskGroup: ReadingV2TaskGroup) => void;
  readonly onOptionSetChange: (optionSet: ReadingV2OptionSet) => void;
  readonly onDocumentChange: (document: ReadingV2Document) => void;
  readonly onTableCompletionAction?: (outcome: string, metadata?: Record<string, string | number | boolean | undefined>) => void;
  readonly reviewIssues: readonly ReadingV2ReviewIssue[];
  readonly onReviewIssueActivate: (issue: ReadingV2ReviewIssue) => void;
  readonly onQuestionLinkNavigation?: (target: ReadingV2QuestionLinkTarget) => void;
  readonly onQuestionLinkRepair?: (outcome: string, metadata?: Record<string, string | number | boolean | undefined>) => void;
  readonly onAddQuestion: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onDuplicateQuestionGroup: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onDeleteQuestionGroup: (taskGroup: ReadingV2TaskGroup) => void;
}) {
  const taskType = taskGroup.officialTaskType;
  const taskEditor = ReadingV2TaskEditorRegistry[taskType];
  const disabledReason = taskEditor.status === 'inactive'
    ? taskEditor.blocker ?? UNSUPPORTED_TASK_TYPES[taskType]
    : UNSUPPORTED_TASK_TYPES[taskType];
  const currentOptionSet = optionSet;
  const showInstructionWordLimit = showsInstructionWordLimit(taskType);
  const instructionWordLimit = taskGroup.answerRule.wordLimit ?? getDefaultWordLimitForTaskType(taskType);
  const updateInstructionWordLimit = (wordLimitValue: number) => {
    const nextWordLimit = normalizeWordLimit(wordLimitValue, getDefaultWordLimitForTaskType(taskType));
    onTaskGroupChange(withGroupWordLimit(taskGroup, nextWordLimit));
    interactions.forEach((interaction) => {
      if (interaction.responseShape.kind === 'free-text') {
        onInteractionChange(withInteractionWordLimit(interaction, nextWordLimit));
      }
    });
  };
  const [deletePending, setDeletePending] = useState(false);
  const wordLimitControl = (
    <label className="reading-v2-build-card__instruction-word-limit">
      Word limit
      <select
        aria-label={getInstructionWordLimitLabel(taskType)}
        value={instructionWordLimit}
        onChange={(event) => updateInstructionWordLimit(Number(event.currentTarget.value))}
      >
        {IELTS_WORD_LIMIT_OPTIONS.map((wordLimitOption) => (
          <option key={wordLimitOption} value={wordLimitOption}>
            {wordLimitOption}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <article className="reading-v2-build-card" data-task-group-id={taskGroup.taskGroupId} data-selected={selected ? 'true' : 'false'}>
      <header className="reading-v2-build-card__header">
        <div>
          <span className="reading-v2-build-card__range">{visibleRange}</span>
          <h3>{TASK_TYPE_LABELS[taskType]}</h3>
        </div>
        <div className="reading-v2-build-card__actions">
          <button
            className="reading-v2-build-card__action-button"
            type="button"
            aria-label={`Edit ${TASK_TYPE_LABELS[taskType]}`}
            onClick={() => onSelect(taskGroup.taskGroupId)}
          >
            <IconEdit aria-hidden="true" size={16} stroke={1.8} />
            <span>Edit</span>
          </button>
          <button
            className="reading-v2-build-card__action-button"
            type="button"
            title="Duplicate question group"
            onClick={() => onDuplicateQuestionGroup(taskGroup)}
          >
            <IconCopy aria-hidden="true" size={16} stroke={1.8} />
            <span>Duplicate</span>
          </button>
          <button
            className="reading-v2-build-card__action-button reading-v2-build-card__action-button--danger"
            type="button"
            onClick={() => setDeletePending(true)}
          >
            <IconTrash aria-hidden="true" size={16} stroke={1.8} />
            <span>Delete</span>
          </button>
        </div>
      </header>

      {reviewIssues.length > 0 ? (
        <button
          className="reading-v2-build__issue-marker"
          type="button"
          onClick={() => onReviewIssueActivate(reviewIssues[0])}
        >
          {reviewIssues.length === 1 ? reviewIssues[0].detail : `${reviewIssues.length} issues`}
        </button>
      ) : null}

      {deletePending ? (
        <section className="reading-v2-build-confirm" role="alert">
          <span>Delete this {TASK_TYPE_LABELS[taskType]} group? All questions and answer keys in the group will be removed.</span>
          <div className="reading-v2-studio__inline-actions">
            <button className="reading-v2-studio__button reading-v2-studio__button--quiet" type="button" onClick={() => setDeletePending(false)}>
              Keep group
            </button>
            <button
              className="reading-v2-studio__button reading-v2-studio__button--danger"
              type="button"
              onClick={() => {
                setDeletePending(false);
                onDeleteQuestionGroup(taskGroup);
              }}
            >
              Delete group
            </button>
          </div>
        </section>
      ) : null}

      {disabledReason ? (
        <section className="reading-v2-build-card__disabled" role="note">
          <strong>{TASK_TYPE_LABELS[taskType]} is disabled for editing.</strong>
          <p>{disabledReason}</p>
        </section>
      ) : (
        <>
          <section
            className={showInstructionWordLimit
              ? 'reading-v2-build-card__section reading-v2-build-card__section--instruction-with-word-limit'
              : 'reading-v2-build-card__section'}
            aria-label="Instructions"
          >
            {taskGroup.instructionBlocks.map((block, blockIndex) => (
              <div className="reading-v2-build-card__instruction-row" key={block.id}>
                <label className="reading-v2-build-card__instruction-field">
                  Instruction {blockIndex + 1}
                  <textarea
                    aria-label={`${TASK_TYPE_LABELS[taskType]} instruction ${blockIndex + 1}`}
                    value={block.text}
                    onChange={(event) =>
                      onTaskGroupChange({
                        ...taskGroup,
                        instructionBlocks: taskGroup.instructionBlocks.map((current) =>
                          current.id === block.id ? { ...current, text: event.currentTarget.value } : current,
                        ),
                      })
                    }
                  />
                </label>
                {showInstructionWordLimit && blockIndex === 0 ? wordLimitControl : null}
              </div>
            ))}
          </section>
          <QuestionLinkPanel
            document={document}
            taskGroup={taskGroup}
            interactions={interactions}
            optionSet={currentOptionSet}
            numberByInteractionId={numberByInteractionId}
            selectedQuestionLink={selectedQuestionLink}
            onInteractionChange={onInteractionChange}
            onOptionSetChange={onOptionSetChange}
            onQuestionLinkNavigation={onQuestionLinkNavigation}
            onQuestionLinkRepair={onQuestionLinkRepair}
          />
          {taskEditor.render({
            document,
            taskGroup,
            interactions,
            optionSet: currentOptionSet,
            optionSets,
            numberByInteractionId,
            authoringNumbers,
            selectedQuestionLink,
            onTaskGroupChange,
            onInteractionChange,
            onInteractionRemove,
            onOptionSetChange,
            onDocumentChange,
            onTableCompletionAction,
            onQuestionLinkNavigation,
            onQuestionLinkRepair,
            onAddQuestion,
          })}
        </>
      )}
    </article>
  );
}

export function ReadingV2BuildWorkspace({
  document,
  metadata,
  modeLabel,
  passageSlots,
  selectedPassageNumber,
  selectedPassageTaskGroups,
  allTaskGroups,
  interactions,
  optionSets,
  authoringNumbers,
  selectedTaskGroupId,
  selectedQuestionLink,
  reviewIssues,
  publishBlocked,
  workflowMessage,
  publishState,
  workflowBusy = false,
  operationalActionLabel,
  onSaveDraft,
  saveState = 'idle',
  saveError,
  saveConflict,
  onKeepAsCopy,
  onReloadLatest,
  onPreview,
  onPublish,
  onExit,
  onOperationalAction,
  onToolbarMoreToggle,
  onSelectPassage,
  onAddPassage,
  onRemovePassage,
  onMetadataChange,
  onPassageTitleChange,
  onPassageTextChange,
  onAddQuestionGroup,
  onSelectTaskGroup,
  onTaskGroupChange,
  onInteractionChange,
  onInteractionRemove,
  onOptionSetChange,
  onDocumentChange,
  onPassageEditorAction,
  onTableCompletionAction,
  onQuestionLinkNavigation,
  onQuestionLinkRepair,
  onReviewIssuesAction,
  renderIssueResolution,
  onAddQuestion,
  onDuplicateQuestionGroup,
  onDeleteQuestionGroup,
  onOpenQuestionGroupModal,
  onCloseQuestionGroupModal,
}: ReadingV2BuildWorkspaceProps) {
  const [addGroupModalOpen, setAddGroupModalOpen] = useState(false);
  const [exitPending, setExitPending] = useState(false);
  const [passageFocusRequest, setPassageFocusRequest] = useState(0);
  const [reviewIssuesOpen, setReviewIssuesOpen] = useState(false);
  const [titleEditing, setTitleEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(metadata.title);
  const [uploadingImageBlockId, setUploadingImageBlockId] = useState<string | null>(null);
  const documentRef = useRef(document);
  documentRef.current = document;
  const selectedPassage = passageSlots.find((passage) => passage.passageNumber === selectedPassageNumber)
    ?? passageSlots[0];
  const numberByInteractionId = useMemo(
    () => new Map(authoringNumbers.map((item) => [item.interactionId, item.displayNumber])),
    [authoringNumbers],
  );
  const title = metadata.title.trim() || 'Untitled IELTS Reading Test';
  const saveBlocked = Boolean(saveConflict || saveError || saveState === 'error' || saveState === 'conflict');
  const statusLabel =
    publishState === 'success'
      ? 'Published'
      : publishState === 'pending'
        ? 'Publishing'
        : saveBlocked
          ? 'Save needed'
        : publishBlocked
          ? 'Needs review'
          : 'Ready';

  const getGroupRange = (taskGroup: ReadingV2TaskGroup): string => {
    const numbers = taskGroup.interactionIds
      .map((interactionId) => numberByInteractionId.get(interactionId))
      .filter((number): number is number => number !== undefined);

    if (numbers.length === 0) {
      return 'Questions not numbered';
    }

    const first = numbers[0]!;
    const last = numbers[numbers.length - 1]!;
    return first === last ? `Question ${first}` : `Questions ${first}-${last}`;
  };

  const getReviewIssuesForGroup = (taskGroup: ReadingV2TaskGroup): readonly ReadingV2ReviewIssue[] =>
    reviewIssues.filter((issue) => issue.target.taskGroupId === taskGroup.taskGroupId
      || (issue.target.interactionId && taskGroup.interactionIds.includes(issue.target.interactionId)));

  const getPassageNumberForTaskGroup = (taskGroupId: string | undefined): number | undefined => {
    if (!taskGroupId) {
      return undefined;
    }

    const sectionIndex = document.sectionIds.findIndex((sectionId) =>
      document.sections[sectionId]?.taskGroupIds.includes(readingV2Ids.taskGroupId(taskGroupId)),
    );

    return sectionIndex >= 0 ? sectionIndex + 1 : undefined;
  };

  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [editIssue, setEditIssue] = useState<ReadingV2ReviewIssue | null>(null);
  const handleReviewIssueActivate = (issue: ReadingV2ReviewIssue) => {
    setSelectedIssueId(issue.id);
    setReviewIssuesOpen(true);
    onReviewIssuesAction?.('reviewIssuesOpen', { issueId: issue.id, issueCount: reviewIssues.length });
  };
  const handleIssueEdit = (issue: ReadingV2ReviewIssue) => {
    const target = issue.target;
    const taskGroupId = target.taskGroupId ?? (target.interactionId ? interactions[target.interactionId]?.taskGroupId : undefined);
    const passageNumber = getPassageNumberForTaskGroup(taskGroupId)
      ?? passageSlots.find((passage) => passage.sectionId === target.sectionId || passage.stimulusId === target.stimulusId)?.passageNumber;
    if (passageNumber && passageNumber !== selectedPassageNumber) onSelectPassage(passageNumber);
    if (taskGroupId) onSelectTaskGroup(taskGroupId);
    if (target.interactionId || taskGroupId || target.anchorId) {
      onQuestionLinkNavigation?.({ ...target, taskGroupId, source: 'diagnostic' });
    }
    setReviewIssuesOpen(false);
    if (issue.action === 'add' && !target.sourceRequirementId && !taskGroupId) openAddGroupModal();
    setEditIssue(issue);
    onReviewIssuesAction?.('reviewIssueNavigate', { issueId: issue.id, issueType: issue.type });
  };
  useEffect(() => {
    if (!editIssue) return;
    const target = editIssue.target;
    const taskGroupId = target.taskGroupId ?? (target.interactionId ? interactions[target.interactionId]?.taskGroupId : undefined);
    const number = target.interactionId ? numberByInteractionId.get(target.interactionId) : undefined;
    if (target.field === 'title' && !taskGroupId && !target.stimulusId) {
      startTitleEdit();
    } else if (taskGroupId) {
      const card = Array.from(window.document.querySelectorAll<HTMLElement>('[data-task-group-id]'))
        .find((element) => element.dataset.taskGroupId === taskGroupId);
      const fields = Array.from(card?.querySelectorAll<HTMLElement>('input, textarea, select, [contenteditable="true"]') ?? []);
      const field = fields.find((element) => {
        const label = element.getAttribute('aria-label') ?? '';
        return (number === undefined || new RegExp(`(?:Question|Statement) ${number}(?:\\D|$)`).test(label))
          && (target.field !== 'options' || /^Option .+ text$/.test(label))
          && (target.field !== 'answer' || /answer|correct/i.test(label));
      }) ?? fields[0];
      field?.focus();
      field?.scrollIntoView?.({ block: 'center', behavior: 'auto' });
    } else if (target.field === 'title') {
      window.document.querySelector<HTMLInputElement>('input[aria-label="Passage title"]')?.focus();
    } else if (target.sectionId || target.stimulusId) {
      setPassageFocusRequest((current) => current + 1);
    }
    setEditIssue(null);
  }, [editIssue, selectedPassageNumber]);

  const handleReviewIssuesOpenChange = (open: boolean) => {
    setReviewIssuesOpen(open);
    onReviewIssuesAction?.(open ? 'reviewIssuesOpen' : 'reviewIssuesClose', {
      issueCount: reviewIssues.length,
    });
  };

  const handleVisibilityChange = (visibility: ReadingV2Visibility) => {
    onMetadataChange({ ...metadata, visibility });
  };

  const startTitleEdit = () => {
    setDraftTitle(metadata.title);
    setTitleEditing(true);
  };

  const commitTitleEdit = () => {
    onMetadataChange({ ...metadata, title: draftTitle.trim() });
    setTitleEditing(false);
  };

  const cancelTitleEdit = () => {
    setDraftTitle(metadata.title);
    setTitleEditing(false);
  };

  const handleTitleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitTitleEdit();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelTitleEdit();
    }
  };

  const passageVisibility = metadata.visibility === 'public' || metadata.visibility === 'library-eligible'
    ? 'public'
    : 'private';
  const showVisibilityControl = metadata.materialKind === 'reading-passage' || metadata.materialKind === 'full-test';
  const visibilityControlLabel = metadata.materialKind === 'reading-passage'
    ? 'Reading Passage visibility'
    : 'Master test visibility';

  const openAddGroupModal = () => {
    setAddGroupModalOpen(true);
    onOpenQuestionGroupModal();
  };

  const closeAddGroupModal = () => {
    setAddGroupModalOpen(false);
    onCloseQuestionGroupModal();
  };

  const continueAddGroup = (taskType: ReadingV2CanonicalTaskType) => {
    onAddQuestionGroup(taskType);
    closeAddGroupModal();
  };

  const handlePassageEditorAction = (action: string) => {
    onPassageEditorAction?.(action, {
      passageNumber: selectedPassageNumber,
      stimulusId: selectedPassage?.stimulusId,
    });
  };
  const selectedSection = selectedPassage?.sectionId
    ? document.sections[readingV2Ids.sectionId(selectedPassage.sectionId)]
    : undefined;
  const selectedAnchor = selectedQuestionLink?.anchorId
    ? document.anchors[readingV2Ids.anchorId(selectedQuestionLink.anchorId)]
    : undefined;
  const selectedPassageAnchor = selectedAnchor
    && selectedPassage?.stimulusId
    && selectedAnchor.stimulusId === readingV2Ids.stimulusId(selectedPassage.stimulusId)
      ? selectedAnchor
      : undefined;
  const selectedPassageImageBlocks = selectedSection
    ? selectedSection.stimulusIds
        .map((stimulusId) => document.stimuli[stimulusId])
        .filter(isMediaStimulus)
    : [];

  const commitPassageImageBlock = (stimulus: MediaStimulus) => {
    if (!selectedSection) {
      return;
    }

    onDocumentChange({
      ...document,
      sections: {
        ...document.sections,
        [selectedSection.sectionId]: {
          ...selectedSection,
          stimulusIds: selectedSection.stimulusIds.includes(stimulus.stimulusId)
            ? selectedSection.stimulusIds
            : [...selectedSection.stimulusIds, stimulus.stimulusId],
        },
      },
      stimuli: {
        ...document.stimuli,
        [stimulus.stimulusId]: stimulus,
      },
    });
  };

  const addPassageImageBlock = () => {
    if (!selectedSection) {
      return;
    }

    const base = `${selectedSection.sectionId}-image-${selectedPassageImageBlocks.length + 1}`;
    let stimulusId = readingV2Ids.stimulusId(base);
    let suffix = 2;

    while (document.stimuli[stimulusId]) {
      stimulusId = readingV2Ids.stimulusId(`${base}-${suffix}`);
      suffix += 1;
    }

    commitPassageImageBlock({
      stimulusId,
      kind: 'media',
      title: `Passage ${selectedPassageNumber} image`,
      content: {
        kind: 'media-content',
        mediaUrl: '',
        alt: '',
        caption: '',
        source: '',
      },
      anchorIds: [],
    });
    onPassageEditorAction?.('image-block-created', {
      passageNumber: selectedPassageNumber,
      stimulusId,
    });
  };

  const updatePassageImageBlock = (
    stimulusId: string,
    updater: (stimulus: MediaStimulus) => MediaStimulus,
    outcome: string,
  ) => {
    const currentDocument = documentRef.current;
    const currentStimulus = currentDocument.stimuli[stimulusId];
    if (!isMediaStimulus(currentStimulus)) {
      return;
    }

    const nextStimulus = updater(currentStimulus);
    onDocumentChange({
      ...currentDocument,
      stimuli: {
        ...currentDocument.stimuli,
        [nextStimulus.stimulusId]: nextStimulus,
      },
    });
    onPassageEditorAction?.(outcome, {
      passageNumber: selectedPassageNumber,
      stimulusId: nextStimulus.stimulusId,
    });
  };

  const deletePassageImageBlock = (stimulusId: string) => {
    if (!selectedSection) {
      return;
    }

    const nextStimuli = { ...document.stimuli };
    delete nextStimuli[stimulusId];
    onDocumentChange({
      ...document,
      sections: {
        ...document.sections,
        [selectedSection.sectionId]: {
          ...selectedSection,
          stimulusIds: selectedSection.stimulusIds.filter((currentStimulusId) => currentStimulusId !== stimulusId),
        },
      },
      stimuli: nextStimuli,
    });
    onPassageEditorAction?.('image-block-deleted', {
      passageNumber: selectedPassageNumber,
      stimulusId,
    });
  };

  const handlePassageImageFile = async (stimulusId: string, file: File | undefined) => {
    if (!file || uploadingImageBlockId) {
      return;
    }
    setUploadingImageBlockId(stimulusId);
    try {
      const { url } = await r2StorageService.uploadImage(file);
      if (isMediaStimulus(documentRef.current.stimuli[stimulusId])) {
        updatePassageImageBlock(
          stimulusId,
          (stimulus) => ({
            ...stimulus,
            content: { ...stimulus.content, mediaUrl: url },
          }),
          'image-block-uploaded',
        );
        toast.success('Image block uploaded. Save the draft when ready.');
      }
    } catch {
      toast.error('Could not upload the image block. Please try again.');
    } finally {
      setUploadingImageBlockId(null);
    }
  };

  const passageSelector = (
    <nav className="reading-v2-build__passage-tabs" aria-label="Passage selector">
      <div className="reading-v2-build__passage-tab-list">
        {passageSlots.map((passage) => {
          const removeDisabled = passageSlots.length <= 1 || passage.questionGroupCount > 0;
          const removeTitle = passage.questionGroupCount > 0
            ? 'Remove the question groups in this passage before deleting it.'
            : passageSlots.length <= 1
              ? 'At least one passage is required.'
              : `Remove Passage ${passage.passageNumber}`;

          return (
            <div className="reading-v2-build__passage-tab-item" key={passage.passageNumber}>
              <button
                className="reading-v2-build__passage-tab"
                type="button"
                aria-label={`Passage ${passage.passageNumber}`}
                aria-pressed={passage.passageNumber === selectedPassageNumber}
                onClick={() => onSelectPassage(passage.passageNumber)}
              >
                <span className="reading-v2-build__passage-tab-label-full">Passage {passage.passageNumber}</span>
                <span className="reading-v2-build__passage-tab-label-short" aria-hidden="true">{passage.passageNumber}</span>
              </button>
              {onRemovePassage ? (
                <button
                  className="reading-v2-build__passage-remove"
                  type="button"
                  aria-label={`Remove Passage ${passage.passageNumber}`}
                  disabled={removeDisabled}
                  title={removeTitle}
                  onClick={() => onRemovePassage(passage.passageNumber)}
                >
                  <IconX aria-hidden="true" size={14} stroke={2} />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      {onAddPassage ? (
        <button
          className="reading-v2-build__passage-add"
          type="button"
          aria-label="Add Passage"
          title="Add Passage"
          onClick={onAddPassage}
        >
          <IconPlus aria-hidden="true" size={16} stroke={1.9} />
        </button>
      ) : null}
    </nav>
  );

  return (
    <section className="reading-v2-build" aria-label="Reading V2 build workspace">
      <fieldset className="reading-v2-build__editable" disabled={publishState === 'pending' || workflowBusy} inert={publishState === 'pending' || workflowBusy} onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          if (saveState !== 'saving') onSaveDraft();
        }
      }}>
      <header className="reading-v2-build__topbar">
        <div className="reading-v2-build__identity">
          <p>IELTS Reading V2: Build Test</p>
          {titleEditing ? (
            <input
              aria-label="Test title"
              autoFocus
              className="reading-v2-build__title-input"
              value={draftTitle}
              onBlur={commitTitleEdit}
              onChange={(event) => setDraftTitle(event.currentTarget.value)}
              onKeyDown={handleTitleKeyDown}
            />
          ) : (
            <h1 title={title} onDoubleClick={startTitleEdit}>{title}</h1>
          )}
        </div>
        <div className="reading-v2-build__state-row" aria-label="Build status">
          <p className="reading-v2-studio__sr-only" role="status" aria-live="polite">
            {reviewIssues.length > 0
              ? `${reviewIssues.length} current issue${reviewIssues.length === 1 ? '' : 's'}.`
              : 'No current issues.'}
          </p>
          <span className={publishBlocked || saveBlocked ? 'reading-v2-status reading-v2-status--warning' : 'reading-v2-status'}>
            {statusLabel}
          </span>
          <span className="reading-v2-build__mode">{modeLabel}</span>
          <span className="reading-v2-build__save-state">
            {saveConflict || saveError ? 'Unsaved changes' : saveState === 'saving' ? 'Saving…' : saveState === 'dirty' ? 'Unsaved changes' : saveState === 'saved' ? 'Saved' : ''}
          </span>
        </div>
        <div className="reading-v2-build__actions" aria-label="Build workspace actions">
          <button className="reading-v2-studio__button" type="button" disabled={saveState === 'saving'} onClick={onSaveDraft}>
            Save Draft
          </button>
          <button className="reading-v2-studio__button" type="button" onClick={onPreview}>
            Preview
          </button>
          <div className="reading-v2-build__warning-menu">
            {!publishBlocked && reviewIssues.length > 0 ? (
              <button className="reading-v2-studio__button reading-v2-studio__button--quiet" type="button" onClick={() => handleReviewIssueActivate(reviewIssues[0])}>
                {reviewIssues.length} suggestion{reviewIssues.length === 1 ? '' : 's'}
              </button>
            ) : null}
            <button
              className="reading-v2-studio__button reading-v2-studio__button--primary"
              type="button"
              aria-expanded={publishBlocked && !saveBlocked ? reviewIssuesOpen : undefined}
              disabled={saveBlocked}
              title={saveBlocked ? 'Resolve the draft save issue before publishing.' : undefined}
              onClick={publishBlocked ? () => handleReviewIssueActivate(reviewIssues.find((issue) => issue.severity === 'publish-blocker') ?? reviewIssues[0]) : onPublish}
            >
              {publishState === 'pending' ? 'Publishing…' : saveBlocked ? 'Resolve save issue' : publishBlocked ? `Review ${reviewIssues.filter((issue) => issue.severity === 'publish-blocker').length} issues` : 'Publish'}
            </button>
            <ReadingV2ReviewIssuesPanel
              issues={reviewIssues}
              selectedIssueId={selectedIssueId}
              open={reviewIssuesOpen}
              onOpenChange={handleReviewIssuesOpenChange}
              onIssueActivate={handleIssueEdit}
              renderResolution={renderIssueResolution}
            />
          </div>
          <button
            className="reading-v2-studio__button reading-v2-studio__button--quiet"
            type="button"
            onClick={() => {
              onToolbarMoreToggle?.('open');
              onToolbarMoreToggle?.('close');
              setExitPending(true);
            }}
          >
            Exit
          </button>
        </div>
      </header>

      {saveConflict || saveError ? (
        <section className="reading-v2-build__save-recovery" aria-label="Draft save recovery">
          <p>{saveConflict ? 'Another save exists. Keep your edits as a copy, or reload the latest saved draft. Reloading replaces your local edits.' : saveError}</p>
          <div className="reading-v2-studio__inline-actions">
            {onKeepAsCopy ? <button className="reading-v2-studio__button" type="button" onClick={onKeepAsCopy}>Keep as a copy</button> : null}
            {onReloadLatest ? <button className="reading-v2-studio__button" type="button" onClick={onReloadLatest}>Reload latest</button> : null}
          </div>
        </section>
      ) : null}

      {exitPending ? (
        <section className="reading-v2-build__exit-warning" aria-label="Exit confirmation">
          <p>Leave this workspace? Save your draft first if you want to keep recent changes.</p>
          <div className="reading-v2-studio__inline-actions">
            <button className="reading-v2-studio__button" type="button" onClick={() => setExitPending(false)}>
              Stay
            </button>
            <button className="reading-v2-studio__button reading-v2-studio__button--secondary" type="button" onClick={onExit}>
              Leave Workspace
            </button>
          </div>
        </section>
      ) : null}

      <div className="reading-v2-build__workspace">
        <section className="reading-v2-build__passage-panel" aria-label={`Passage ${selectedPassageNumber} editor`}>
          {passageSelector}
          <label>
            Passage title
            <input
              aria-label="Passage title"
              value={selectedPassage?.title ?? ''}
              onChange={(event) => onPassageTitleChange(selectedPassageNumber, event.currentTarget.value)}
            />
          </label>
          {selectedPassageAnchor ? (
            <section
              className="reading-v2-build__linked-anchor-status"
              aria-label="Selected passage link"
              data-linked-selected="true"
            >
              <strong>Linked passage block selected</strong>
              <span>{selectedPassageAnchor.label ?? selectedPassageAnchor.anchorId}</span>
            </section>
          ) : null}
          <ReadingV2PassageEditor
            ariaLabel="Passage editor"
            focusRequestKey={passageFocusRequest}
            onAction={handlePassageEditorAction}
            onChange={(nextText) => onPassageTextChange(selectedPassageNumber, nextText)}
            passageNumber={selectedPassageNumber}
            reservedAnchorIds={Object.keys(document.anchors).filter((id) => !selectedPassage?.paragraphs.some((paragraph) => paragraph.anchorId === id))}
            value={selectedPassage?.paragraphs ?? []}
          />
          <section className="reading-v2-image-blocks" aria-label="Passage image blocks">
            <header className="reading-v2-image-blocks__header">
              <h3>Image Blocks</h3>
              <button
                className="reading-v2-studio__button reading-v2-studio__button--quiet"
                type="button"
                onClick={addPassageImageBlock}
              >
                Add image block
              </button>
            </header>
            {selectedPassageImageBlocks.map((imageBlock, imageIndex) => {
              const imageUrl = imageBlock.content.mediaUrl ?? '';
              const imageAlt = imageBlock.content.alt;

              return (
                <section className="reading-v2-image-block" aria-label={`Image block ${imageIndex + 1}`} key={imageBlock.stimulusId}>
                  <label>
                    Caption
                    <input
                      aria-label={`Image block ${imageIndex + 1} caption`}
                      value={imageBlock.content.caption ?? imageBlock.title ?? ''}
                      onChange={(event) =>
                        updatePassageImageBlock(
                          imageBlock.stimulusId,
                          (stimulus) => ({
                            ...stimulus,
                            title: event.currentTarget.value,
                            content: {
                              ...stimulus.content,
                              caption: event.currentTarget.value,
                            },
                          }),
                          'image-block-caption-updated',
                        )
                      }
                    />
                  </label>
                  <div className="reading-v2-image-block__source-row">
                    <label>
                      Image URL
                      <input
                        aria-label={`Image block ${imageIndex + 1} URL`}
                        placeholder="https://..."
                        value={imageUrl}
                        onChange={(event) =>
                          updatePassageImageBlock(
                            imageBlock.stimulusId,
                            (stimulus) => ({
                              ...stimulus,
                              content: {
                                ...stimulus.content,
                                mediaUrl: event.currentTarget.value,
                              },
                            }),
                            'image-block-url-updated',
                          )
                        }
                      />
                    </label>
                    <label className="reading-v2-image-block__upload">
                      Upload file
                      <input
                        aria-label={`Image block ${imageIndex + 1} file`}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        disabled={uploadingImageBlockId !== null}
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          event.currentTarget.value = '';
                          void handlePassageImageFile(imageBlock.stimulusId, file);
                        }}
                      />
                    </label>
                  </div>
                  {uploadingImageBlockId === imageBlock.stimulusId ? <span role="status">Uploading image…</span> : null}
                  <label>
                    Alt text
                    <input
                      aria-label={`Image block ${imageIndex + 1} alt text`}
                      value={imageAlt}
                      onChange={(event) =>
                        updatePassageImageBlock(
                          imageBlock.stimulusId,
                          (stimulus) => ({
                            ...stimulus,
                            content: {
                              ...stimulus.content,
                              alt: event.currentTarget.value,
                            },
                          }),
                          'image-block-alt-updated',
                        )
                      }
                    />
                  </label>
                  <label>
                    Source
                    <input
                      aria-label={`Image block ${imageIndex + 1} source`}
                      value={imageBlock.content.source ?? ''}
                      onChange={(event) =>
                        updatePassageImageBlock(
                          imageBlock.stimulusId,
                          (stimulus) => ({
                            ...stimulus,
                            content: {
                              ...stimulus.content,
                              source: event.currentTarget.value,
                            },
                          }),
                          'image-block-source-updated',
                        )
                      }
                    />
                  </label>
                  <div className="reading-v2-image-block__preview" aria-label={`Image block ${imageIndex + 1} preview`}>
                    {imageUrl.trim() ? (
                      <img src={imageUrl} alt={imageAlt || imageBlock.title || `Image block ${imageIndex + 1}`} />
                    ) : (
                      <span>No image source</span>
                    )}
                  </div>
                  <button
                    className="reading-v2-studio__button reading-v2-studio__button--danger"
                    type="button"
                    onClick={() => deletePassageImageBlock(imageBlock.stimulusId)}
                  >
                    Delete image block
                  </button>
                </section>
              );
            })}
          </section>
          {!selectedPassage?.hasText ? (
            <section className="reading-v2-build__empty-passage" aria-label="Empty passage state">
              <h2>No passage text yet</h2>
              <p>Start by adding the passage title and text.</p>
              <button className="reading-v2-studio__button reading-v2-studio__button--secondary" type="button" onClick={() => setPassageFocusRequest((current) => current + 1)}>
                Add passage text
              </button>
            </section>
          ) : null}
        </section>

        <section className="reading-v2-build__question-panel" aria-label={`Questions for Passage ${selectedPassageNumber}`}>
          <header className="reading-v2-build__question-header">
            <div>
              <h2>Questions for Passage {selectedPassageNumber}</h2>
              <p>{selectedPassageTaskGroups.length} group{selectedPassageTaskGroups.length === 1 ? '' : 's'} in this passage, {allTaskGroups.length} total.</p>
            </div>
            <div className="reading-v2-build__question-actions">
              {showVisibilityControl ? (
                <fieldset className="reading-v2-build__visibility-control">
                  <legend className="reading-v2-studio__sr-only">{visibilityControlLabel}</legend>
                  <button
                    type="button"
                    className="reading-v2-build__visibility-option"
                    data-selected={passageVisibility === 'private' ? 'true' : 'false'}
                    aria-pressed={passageVisibility === 'private'}
                    onClick={() => handleVisibilityChange('private')}
                  >
                    Private
                  </button>
                  <button
                    type="button"
                    className="reading-v2-build__visibility-option"
                    data-selected={passageVisibility === 'public' ? 'true' : 'false'}
                    aria-pressed={passageVisibility === 'public'}
                    onClick={() => handleVisibilityChange('public')}
                  >
                    Public
                  </button>
                </fieldset>
              ) : null}
              <button className="reading-v2-studio__button reading-v2-studio__button--primary" type="button" onClick={openAddGroupModal}>
                Add Question Group
              </button>
            </div>
          </header>

          {selectedPassageTaskGroups.length === 0 ? (
            <section className="reading-v2-build__empty-questions" aria-label="No questions for selected passage">
              <h3>No question groups for this passage yet.</h3>
              <p>Start building your assessment by adding a question group.</p>
              <button className="reading-v2-studio__button" type="button" onClick={openAddGroupModal}>
                Add Question Group
              </button>
            </section>
          ) : (
            <div className="reading-v2-build__question-cards">
              {selectedPassageTaskGroups.map((taskGroup) => {
                const groupInteractions = taskGroup.interactionIds
                  .map((interactionId) => interactions[interactionId])
                  .filter((interaction): interaction is ReadingV2Interaction => Boolean(interaction));
                const optionSet = taskGroup.optionSetRefs
                  .map((optionSetId) => optionSets[optionSetId])
                  .find((candidate): candidate is ReadingV2OptionSet => Boolean(candidate));
                const groupReviewIssues = getReviewIssuesForGroup(taskGroup);

                return (
                  <ReadingV2QuestionGroupCard
                    key={taskGroup.taskGroupId}
                    document={document}
                    taskGroup={taskGroup}
                    interactions={groupInteractions}
                    optionSet={optionSet}
                    optionSets={optionSets}
                    visibleRange={getGroupRange(taskGroup)}
                    reviewIssues={groupReviewIssues}
                    onReviewIssueActivate={handleReviewIssueActivate}
                    numberByInteractionId={numberByInteractionId}
                    selected={taskGroup.taskGroupId === selectedTaskGroupId}
                    authoringNumbers={authoringNumbers}
                    selectedQuestionLink={selectedQuestionLink}
                    onSelect={onSelectTaskGroup}
                    onTaskGroupChange={onTaskGroupChange}
                    onInteractionChange={onInteractionChange}
                    onInteractionRemove={onInteractionRemove}
                    onOptionSetChange={onOptionSetChange}
                    onDocumentChange={onDocumentChange}
                    onTableCompletionAction={onTableCompletionAction}
                    onQuestionLinkNavigation={onQuestionLinkNavigation}
                    onQuestionLinkRepair={onQuestionLinkRepair}
                    onAddQuestion={onAddQuestion}
                    onDuplicateQuestionGroup={onDuplicateQuestionGroup}
                    onDeleteQuestionGroup={onDeleteQuestionGroup}
                  />
                );
              })}
            </div>
          )}
        </section>
      </div>

      {addGroupModalOpen ? (
        <AddQuestionGroupModal
          onClose={closeAddGroupModal}
          onContinue={continueAddGroup}
        />
      ) : null}
      </fieldset>
    </section>
  );
}
