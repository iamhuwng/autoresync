import { IconX } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import type { ReadingV2AnchorId, ReadingV2Interaction, ReadingV2OptionSet } from '../../../../types/readingV2.types';
import type { ReadingV2CanonicalTaskType } from '../../../../types/readingV2Taxonomy';
import {
  extractPassageLabelledParagraphs,
  findDocumentSectionPassageStimulus,
  parseMatchingHeadingsLayout,
  type ReadingV2LabelledParagraphOption,
  type ReadingV2MatchingHeadingsDisplayMode,
} from '../../../../services/reading-v2/readingV2MatchingHeadingsLayout';
import {
  isReadingV2MatrixCapableTaskType,
  parseReadingV2MatchingLayout,
  serializeReadingV2MatchingLayout,
  type ReadingV2MatchingDisplayMode,
} from '../../../../services/reading-v2/readingV2MatchingLayout';
import {
  applyInlineParagraphSelection,
  applyMatchingHeadingsDisplayMode,
  getInlineParagraphLinkStatus,
  MatchingHeadingParagraphPicker,
  MatchingHeadingPlacementControl,
} from './MatchingHeadingPlacementControl';
import { MatchingDisplayModeControl, MatchingReuseBar } from './MatchingDisplayModeControl';
import { MatchingOptionBank } from './MatchingOptionBank';
import {
  answerMatchesOption,
  createOptionSetForEditor,
  findSelectedOptionLabel,
  READING_V2_EDITOR_TASK_LABELS,
  setInteractionAnswerKey,
  syncOptionReuseInstructionBlocks,
  withTaskGroupOptionSetRef,
  type ReadingV2TaskEditorProps,
} from './readingV2EditorHelpers';
import './readingV2Editors.css';

interface MatchingCopy {
  readonly reuseLabel: string;
  readonly questionSectionLabel: string;
  readonly promptLabel: string;
  readonly promptPlaceholder: string;
  readonly answerLabel: string;
  readonly addQuestionLabel: string;
}

const MATCHING_COPY: Readonly<Partial<Record<ReadingV2CanonicalTaskType, MatchingCopy>>> = {
  'matching-headings': {
    reuseLabel: 'Reuse headings',
    questionSectionLabel: 'Paragraphs or sections',
    promptLabel: 'Paragraph or section',
    promptPlaceholder: 'Paragraph A, Section B, or the passage row to match',
    answerLabel: 'Correct heading',
    addQuestionLabel: 'Add paragraph row',
  },
  'matching-information': {
    reuseLabel: 'Reuse paragraphs',
    questionSectionLabel: 'Information statements',
    promptLabel: 'Information statement',
    promptPlaceholder: 'Statement from the question list',
    answerLabel: 'Correct paragraph',
    addQuestionLabel: 'Add statement',
  },
  'matching-features': {
    reuseLabel: 'Reuse features',
    questionSectionLabel: 'Feature statements',
    promptLabel: 'Statement',
    promptPlaceholder: 'Statement that must be matched to a feature',
    answerLabel: 'Correct feature',
    addQuestionLabel: 'Add statement',
  },
  'matching-sentence-endings': {
    reuseLabel: 'Reuse endings',
    questionSectionLabel: 'Sentence beginnings',
    promptLabel: 'Sentence beginning',
    promptPlaceholder: 'Sentence beginning from the question list',
    answerLabel: 'Correct ending',
    addQuestionLabel: 'Add sentence beginning',
  },
};

const DEFAULT_MATCHING_COPY: MatchingCopy = {
  reuseLabel: 'Reuse options',
  questionSectionLabel: 'Questions',
  promptLabel: 'Prompt',
  promptPlaceholder: 'Question prompt',
  answerLabel: 'Correct option',
  addQuestionLabel: 'Add row',
};

interface MatchingQuestionRowProps {
  readonly interaction: ReadingV2Interaction;
  readonly interactions: readonly ReadingV2Interaction[];
  readonly qNum: number;
  readonly copy: MatchingCopy;
  readonly optionSet?: ReadingV2OptionSet;
  readonly optionReuse: 'allowed' | 'disallowed';
  readonly editingLocked: boolean;
  readonly pendingDelete: boolean;
  readonly onRequestDelete: () => void;
  readonly onCancelDelete: () => void;
  readonly onConfirmDelete: () => void;
  readonly onSelectAnswer: (optionLabel: string) => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly inlineParagraphOptions?: readonly ReadingV2LabelledParagraphOption[];
  readonly onSelectParagraph?: (anchorId: ReadingV2AnchorId | undefined) => void;
}

function MatchingQuestionRow({
  interaction,
  interactions,
  qNum,
  copy,
  optionSet,
  optionReuse,
  editingLocked,
  pendingDelete,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onSelectAnswer,
  onInteractionChange,
  inlineParagraphOptions,
  onSelectParagraph,
}: MatchingQuestionRowProps) {
  const rawAnswer = interaction.scoringRule.acceptableAnswers?.[0] ?? '';
  const selectedLabel = optionSet && rawAnswer ? findSelectedOptionLabel(rawAnswer, optionSet) : rawAnswer;
  const promptMissing = !(interaction.promptText ?? '').trim();
  const answerMissing = !selectedLabel.trim()
    || (optionSet ? !optionSet.options.some((opt) => answerMatchesOption(selectedLabel, opt)) : true);
  const inlineLinkStatus = inlineParagraphOptions
    ? getInlineParagraphLinkStatus(interaction, interactions, inlineParagraphOptions)
    : null;
  const needsAttention = promptMissing || answerMissing || (inlineLinkStatus !== null && inlineLinkStatus !== 'valid');

  return (
    <fieldset className="rv2-ed-card reading-v2-matching-editor__row" data-needs-attention={needsAttention ? 'true' : 'false'}>
      <legend className="rv2-ed-legend">Question {qNum}</legend>
      <div className="rv2-ed-section-head">
        <div className="rv2-ed-row">
          <span className="rv2-ed-badge" data-tone={answerMissing ? 'warn' : undefined}>
            {answerMissing ? 'Missing key' : `Key: ${selectedLabel}`}
          </span>
          {inlineLinkStatus === 'missing' ? (
            <span className="rv2-ed-badge" data-tone="warn">Missing paragraph link</span>
          ) : inlineLinkStatus === 'duplicate' ? (
            <span className="rv2-ed-badge" data-tone="warn">Duplicate link</span>
          ) : null}
        </div>
        <button type="button" className="rv2-soft-btn is-xs is-danger" aria-label={`Delete Question ${qNum}`} disabled={editingLocked} onClick={onRequestDelete}>
          <IconX aria-hidden="true" size={15} stroke={2} />
        </button>
      </div>

      <label className="rv2-ed-field">
        {copy.promptLabel}
        <textarea
          aria-label={`${copy.promptLabel} for Question ${qNum}`}
          rows={2}
          placeholder={copy.promptPlaceholder}
          disabled={editingLocked}
          value={interaction.promptText ?? ''}
          onChange={(e) => onInteractionChange({ ...interaction, promptText: e.currentTarget.value })}
        />
      </label>

      {inlineParagraphOptions && onSelectParagraph ? (
        <MatchingHeadingParagraphPicker
          interaction={interaction}
          interactions={interactions}
          qNum={qNum}
          availableParagraphs={inlineParagraphOptions}
          editingLocked={editingLocked}
          onSelectParagraph={onSelectParagraph}
        />
      ) : null}

      {optionSet ? (
        <label className="rv2-ed-field">
          {copy.answerLabel}
          <select
            aria-label={`Correct match for Question ${qNum}`}
            data-answer-state={answerMissing ? 'missing' : 'complete'}
            disabled={editingLocked}
            value={selectedLabel}
            onChange={(e) => onSelectAnswer(e.currentTarget.value)}
          >
            <option value="">Choose match</option>
            {optionSet.options.map((opt) => {
              const usedElsewhere = optionReuse === 'disallowed'
                && interactions.some((cand) =>
                  cand.interactionId !== interaction.interactionId
                  && (cand.scoringRule.acceptableAnswers ?? []).some((ans) => answerMatchesOption(ans, opt)),
                );
              return (
                <option key={opt.optionId} value={opt.label} disabled={usedElsewhere}>
                  {opt.text.trim() ? `${opt.label} - ${opt.text}` : opt.label}
                </option>
              );
            })}
          </select>
        </label>
      ) : null}

      {pendingDelete ? (
        <section className="rv2-ed-confirm" role="alert">
          <span>Delete Question {qNum}? This removes the prompt and match key.</span>
          <div className="rv2-ed-toolbar">
            <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={onCancelDelete}>Keep question</button>
            <button type="button" className="rv2-soft-btn is-xs is-danger" disabled={editingLocked} onClick={onConfirmDelete}>Delete question</button>
          </div>
        </section>
      ) : null}
    </fieldset>
  );
}

export interface MatchingEditorProps extends ReadingV2TaskEditorProps {
  /**
   * Clean Track C extension seam for `matching-headings` placement controls
   * (`Right pane (default)` vs `Inline above passage paragraphs`).
   */
  readonly renderHeadingPlacementSlot?: () => ReactNode;
}

export function MatchingEditor({
  document,
  taskGroup,
  interactions,
  optionSet,
  numberByInteractionId,
  editingLocked = false,
  onTaskGroupChange,
  onInteractionChange,
  onInteractionRemove,
  onOptionSetChange,
  onAddQuestion,
  renderHeadingPlacementSlot,
}: MatchingEditorProps) {
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const taskType = taskGroup.officialTaskType;
  const copy = MATCHING_COPY[taskType] ?? DEFAULT_MATCHING_COPY;
  const optionReuse = taskGroup.answerRule.optionReuse
    ?? (taskType === 'matching-headings' || taskType === 'matching-sentence-endings' ? 'disallowed' : 'allowed');
  const isMatchingHeadings = taskType === 'matching-headings';
  const isMatrixCapable = isReadingV2MatrixCapableTaskType(taskType);
  const matchingDisplayMode: ReadingV2MatchingDisplayMode = isMatrixCapable
    ? parseReadingV2MatchingLayout(taskGroup.layoutHint).display
    : 'drag-and-drop';
  const headingDisplayMode: ReadingV2MatchingHeadingsDisplayMode = isMatchingHeadings
    ? parseMatchingHeadingsLayout(taskGroup.layoutHint).display
    : 'right-pane';
  const isInlineHeadings = isMatchingHeadings && headingDisplayMode === 'passage-inline';
  const passageStimulus = isMatchingHeadings ? findDocumentSectionPassageStimulus(document, taskGroup) : undefined;
  const availableParagraphs = passageStimulus ? extractPassageLabelledParagraphs(passageStimulus) : [];
  const validInlineLinkedCount = isInlineHeadings
    ? interactions.filter(
        (interaction) => getInlineParagraphLinkStatus(interaction, interactions, availableParagraphs) === 'valid',
      ).length
    : 0;

  const handleMatchingDisplayModeChange = (nextMode: ReadingV2MatchingDisplayMode) => {
    if (editingLocked || nextMode === matchingDisplayMode) return;
    onTaskGroupChange({
      ...taskGroup,
      layoutHint: serializeReadingV2MatchingLayout(nextMode),
    });
  };

  const handleHeadingDisplayModeChange = (nextMode: ReadingV2MatchingHeadingsDisplayMode) => {
    if (editingLocked || nextMode === headingDisplayMode) return;
    applyMatchingHeadingsDisplayMode({
      taskGroup,
      interactions,
      passageStimulusId: passageStimulus?.stimulusId,
      availableParagraphs,
      nextMode,
      onTaskGroupChange,
      onInteractionChange,
    });
  };

  const handleReuseChange = (nextReuse: 'allowed' | 'disallowed') => {
    if (editingLocked) return;
    onTaskGroupChange({
      ...taskGroup,
      instructionBlocks: syncOptionReuseInstructionBlocks(taskGroup.instructionBlocks, nextReuse, taskType),
      answerRule: {
        ...taskGroup.answerRule,
        optionReuse: nextReuse,
        responseShape: taskGroup.answerRule.responseShape.kind === 'matching'
          ? { ...taskGroup.answerRule.responseShape, optionReuse: nextReuse }
          : taskGroup.answerRule.responseShape,
      },
    });
    interactions.forEach((interaction) => {
      if (interaction.responseShape.kind === 'matching') {
        onInteractionChange({ ...interaction, responseShape: { ...interaction.responseShape, optionReuse: nextReuse } });
      }
    });
  };

  const handleSelectAnswer = (interaction: ReadingV2Interaction, optionLabel: string) => {
    onInteractionChange(setInteractionAnswerKey(interaction, optionLabel ? [optionLabel] : []));
    if (optionReuse === 'disallowed' && optionLabel) {
      const matchedOpt = optionSet?.options.find((opt) => opt.label === optionLabel);
      interactions
        .filter((cand) => cand.interactionId !== interaction.interactionId)
        .filter((cand) =>
          (cand.scoringRule.acceptableAnswers ?? []).some((ans) =>
            matchedOpt ? answerMatchesOption(ans, matchedOpt) : ans === optionLabel,
          ),
        )
        .forEach((cand) => onInteractionChange(setInteractionAnswerKey(cand, [])));
    }
  };

  return (
    <section className="rv2-ed-root reading-v2-matching-editor" aria-label={`${READING_V2_EDITOR_TASK_LABELS[taskType]} dedicated editor`}>
      {optionSet ? (
        <MatchingOptionBank taskGroup={taskGroup} optionSet={optionSet} interactions={interactions} numberByInteractionId={numberByInteractionId} editingLocked={editingLocked} showUsage onOptionSetChange={onOptionSetChange} onInteractionChange={onInteractionChange} />
      ) : (
        <div className="rv2-ed-row">
          <span>This matching task needs an option bank.</span>
          <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => {
            const nextOptionSet = createOptionSetForEditor(taskGroup, taskType);
            onOptionSetChange(nextOptionSet);
            onTaskGroupChange(withTaskGroupOptionSetRef(taskGroup, nextOptionSet.optionSetId));
          }}>
            Add option bank
          </button>
        </div>
      )}

      <MatchingReuseBar label={copy.reuseLabel} optionReuse={optionReuse} editingLocked={editingLocked} onChange={handleReuseChange} />

      {/* Track C: matching-headings placement toggle (Right pane vs Inline above paragraphs) */}
      {isMatchingHeadings ? (
        renderHeadingPlacementSlot ? (
          renderHeadingPlacementSlot()
        ) : (
          <MatchingHeadingPlacementControl
            displayMode={headingDisplayMode}
            availableParagraphs={availableParagraphs}
            linkedCount={validInlineLinkedCount}
            totalCount={interactions.length}
            editingLocked={editingLocked}
            onChangeDisplayMode={handleHeadingDisplayModeChange}
          />
        )
      ) : null}

      {isMatrixCapable ? (
        <MatchingDisplayModeControl
          displayMode={matchingDisplayMode}
          editingLocked={editingLocked}
          onChangeDisplayMode={handleMatchingDisplayModeChange}
        />
      ) : null}

      <section className="rv2-ed-root reading-v2-matching-editor__mapping" aria-label={`${copy.questionSectionLabel} for ${READING_V2_EDITOR_TASK_LABELS[taskType]}`}>
        <div className="rv2-ed-section-head">
          <h4>{copy.questionSectionLabel}</h4>
          <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => onAddQuestion(taskGroup)}>
            {copy.addQuestionLabel}
          </button>
        </div>
        <div className="rv2-ed-root">
          {interactions.map((interaction, idx) => (
            <MatchingQuestionRow
              key={interaction.interactionId}
              interaction={interaction}
              interactions={interactions}
              qNum={numberByInteractionId.get(interaction.interactionId) ?? idx + 1}
              copy={copy}
              optionSet={optionSet}
              optionReuse={optionReuse}
              editingLocked={editingLocked}
              pendingDelete={pendingDeleteId === interaction.interactionId}
              onRequestDelete={() => setPendingDeleteId(interaction.interactionId)}
              onCancelDelete={() => setPendingDeleteId(null)}
              onConfirmDelete={() => {
                if (editingLocked) return;
                setPendingDeleteId(null);
                onInteractionRemove(interaction.interactionId, taskGroup);
              }}
              onSelectAnswer={(label) => handleSelectAnswer(interaction, label)}
              onInteractionChange={onInteractionChange}
              inlineParagraphOptions={isInlineHeadings ? availableParagraphs : undefined}
              onSelectParagraph={isInlineHeadings
                ? (anchorId) => applyInlineParagraphSelection({ taskGroup, interaction, passageStimulusId: passageStimulus?.stimulusId, anchorId, onTaskGroupChange, onInteractionChange })
                : undefined}
            />
          ))}
        </div>
      </section>
    </section>
  );
}
