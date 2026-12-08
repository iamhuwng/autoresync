import { useState } from 'react';
import { updateReadingV2InstructionLimits } from '../../../../services/reading-v2/readingV2InstructionTemplates.service';
import { setReadingV2MultipleSelectCount } from '../../../../services/reading-v2/readingV2MultipleSelectNormalization.service';
import { readingV2Ids, type ReadingV2Interaction, type ReadingV2OptionSet, type ReadingV2TaskGroup } from '../../../../types/readingV2.types';
import {
  addOptionToSet,
  createOptionSetForEditor,
  findSelectedOptionLabel,
  getInteractionOptionSet,
  getInteractionOptionSetId,
  READING_V2_EDITOR_TASK_LABELS,
  removeOptionFromSet,
  setInteractionAnswerKey,
  updateOptionSetOption,
  withTaskGroupOptionSetRef,
  type ReadingV2TaskEditorProps,
} from './readingV2EditorHelpers';
import './readingV2Editors.css';

interface ChoiceOptionListProps {
  readonly interaction: ReadingV2Interaction;
  readonly qNum: number;
  readonly isMultipleSelect: boolean;
  readonly optionSet: ReadingV2OptionSet;
  readonly selectedAnswers: readonly string[];
  readonly selectedLabels: readonly string[];
  readonly selectionLimit: number;
  readonly editingLocked: boolean;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onOptionSetChange: (optionSet: ReadingV2OptionSet) => void;
}

function ChoiceOptionList({
  interaction,
  qNum,
  isMultipleSelect,
  optionSet,
  selectedAnswers,
  selectedLabels,
  selectionLimit,
  editingLocked,
  onInteractionChange,
  onOptionSetChange,
}: ChoiceOptionListProps) {
  return (
    <div className="rv2-ed-option-list reading-v2-choice-editor__options" aria-label={`Answer options for Question ${qNum}`}>
      {optionSet.options.map((option, optIdx) => {
        const selected = selectedLabels.includes(option.label);
        const disabledByLimit = isMultipleSelect && !selected && selectedLabels.length >= selectionLimit;
        return (
          <div key={option.optionId} className="rv2-ed-option-row reading-v2-choice-editor__option" data-selected={selected ? 'true' : 'false'}>
            <label className="rv2-ed-choice-selector">
              <input
                aria-label={`Mark option ${option.label} correct for Question ${qNum}`}
                type={isMultipleSelect ? 'checkbox' : 'radio'}
                name={`${interaction.interactionId}-correct-answer`}
                checked={selected}
                disabled={editingLocked || disabledByLimit}
                onChange={(e) => {
                  if (isMultipleSelect) {
                    const next = new Set(selectedLabels);
                    if (e.currentTarget.checked) next.add(option.label);
                    else next.delete(option.label);
                    onInteractionChange(setInteractionAnswerKey(interaction, Array.from(next).slice(0, selectionLimit), { orderMatters: false }));
                    return;
                  }
                  onInteractionChange(setInteractionAnswerKey(interaction, [option.label]));
                }}
              />
            </label>
            <label className="rv2-ed-option-input-wrap reading-v2-choice-editor__option-text">
              <span className="rv2-ed-option-badge">{option.label}</span>
              <input
                aria-label={`Question ${qNum} option ${option.label}`}
                data-option-id={option.optionId}
                placeholder={`Option ${option.label}`}
                disabled={editingLocked}
                value={option.text}
                onChange={(e) => onOptionSetChange(updateOptionSetOption(optionSet, optIdx, { text: e.currentTarget.value }))}
              />
            </label>
            <button
              type="button"
              className="rv2-soft-btn is-xs"
              disabled={editingLocked || optionSet.options.length <= 2}
              onClick={() => {
                onOptionSetChange(removeOptionFromSet(optionSet, option.optionId));
                if (selected) {
                  onInteractionChange(setInteractionAnswerKey(
                    interaction,
                    selectedAnswers.filter((ans) => ans !== option.label && ans !== option.optionId),
                    isMultipleSelect ? { orderMatters: false } : {},
                  ));
                }
              }}
            >
              Remove
            </button>
          </div>
        );
      })}
    </div>
  );
}

interface ChoiceQuestionRowProps {
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interaction: ReadingV2Interaction;
  readonly qNum: number;
  readonly isMultipleSelect: boolean;
  readonly maxGroupSelectionLimit: number;
  readonly currentOptionSet?: ReadingV2OptionSet;
  readonly editingLocked: boolean;
  readonly pendingDelete: boolean;
  readonly onRequestDelete: () => void;
  readonly onCancelDelete: () => void;
  readonly onConfirmDelete: () => void;
  readonly onCreateOptionSet: () => void;
  readonly onSelectionLimitChange: (rawValue: number) => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onOptionSetChange: (optionSet: ReadingV2OptionSet) => void;
}

function ChoiceQuestionRow({
  taskGroup,
  interaction,
  qNum,
  isMultipleSelect,
  maxGroupSelectionLimit,
  currentOptionSet,
  editingLocked,
  pendingDelete,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onCreateOptionSet,
  onSelectionLimitChange,
  onInteractionChange,
  onOptionSetChange,
}: ChoiceQuestionRowProps) {
  const selectedAnswers = interaction.scoringRule.acceptableAnswers ?? [];
  const validLabels = new Set(currentOptionSet?.options.map((opt) => opt.label) ?? []);
  const selectedLabels = selectedAnswers
    .map((ans) => (currentOptionSet ? findSelectedOptionLabel(ans, currentOptionSet) : ans))
    .filter((ans) => validLabels.has(ans));
  const selectionLimit = interaction.responseShape.kind === 'multi-select' ? interaction.responseShape.selectionLimit : 1;
  const answerComplete = isMultipleSelect ? selectedLabels.length === selectionLimit : selectedLabels.length === 1;

  return (
    <fieldset className="rv2-ed-card reading-v2-choice-editor__question" data-needs-attention={answerComplete ? 'false' : 'true'}>
      <legend className="rv2-ed-legend">Question {qNum}</legend>
      <div className={isMultipleSelect
        ? 'rv2-ed-row reading-v2-choice-editor__prompt-row reading-v2-choice-editor__prompt-row--with-count'
        : 'rv2-ed-row reading-v2-choice-editor__prompt-row'}
      >
        <label className="rv2-ed-field reading-v2-choice-editor__prompt">
          Question text
          <textarea
            aria-label={`Question ${qNum} question text`}
            rows={2}
            disabled={editingLocked}
            value={interaction.promptText ?? ''}
            onChange={(e) => onInteractionChange({ ...interaction, promptText: e.currentTarget.value })}
          />
        </label>
        {isMultipleSelect ? (
          <label className="rv2-ed-field reading-v2-choice-editor__count" style={{ flex: '0 0 110px' }}>
            <span>Select answers</span>
            <input
              aria-label={`Selection count for Question ${qNum}`}
              type="number"
              min={1}
              max={maxGroupSelectionLimit}
              disabled={editingLocked}
              value={selectionLimit}
              onChange={(e) => onSelectionLimitChange(Number(e.currentTarget.value))}
            />
          </label>
        ) : null}
      </div>

      {currentOptionSet ? (
        <ChoiceOptionList
          interaction={interaction}
          qNum={qNum}
          isMultipleSelect={isMultipleSelect}
          optionSet={currentOptionSet}
          selectedAnswers={selectedAnswers}
          selectedLabels={selectedLabels}
          selectionLimit={selectionLimit}
          editingLocked={editingLocked}
          onInteractionChange={onInteractionChange}
          onOptionSetChange={onOptionSetChange}
        />
      ) : (
        <div className="rv2-ed-row">
          <span>Question {qNum} needs its own option list.</span>
          <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={onCreateOptionSet}>
            Create option list
          </button>
        </div>
      )}

      <div className="rv2-ed-toolbar reading-v2-choice-editor__row-actions">
        {currentOptionSet ? (
          <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => onOptionSetChange(addOptionToSet(currentOptionSet, taskGroup.officialTaskType))}>
            Add option
          </button>
        ) : null}
        <button type="button" className="rv2-soft-btn is-xs is-danger" disabled={editingLocked} onClick={onRequestDelete}>
          Delete question
        </button>
        {isMultipleSelect ? (
          <span className="rv2-ed-badge" data-tone={answerComplete ? undefined : 'warn'}>
            {selectedLabels.length}/{selectionLimit} selected
          </span>
        ) : null}
      </div>

      {!answerComplete ? (
        <p className="reading-v2-studio__sr-only">
          {isMultipleSelect ? `Select exactly ${selectionLimit} correct answers.` : 'Select one correct answer.'}
        </p>
      ) : null}

      {pendingDelete ? (
        <section className="rv2-ed-confirm" role="alert">
          <span>Delete Question {qNum}? This removes the prompt, options, and answer key.</span>
          <div className="rv2-ed-toolbar">
            <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={onCancelDelete}>Keep question</button>
            <button type="button" className="rv2-soft-btn is-xs is-danger" disabled={editingLocked} onClick={onConfirmDelete}>Delete question</button>
          </div>
        </section>
      ) : null}
    </fieldset>
  );
}

export function ChoiceEditor({
  taskGroup,
  interactions,
  optionSet,
  optionSets,
  numberByInteractionId,
  editingLocked = false,
  onTaskGroupChange,
  onInteractionChange,
  onInteractionRemove,
  onOptionSetChange,
  onAddQuestion,
}: ReadingV2TaskEditorProps) {
  const isMultipleSelect = taskGroup.officialTaskType === 'multiple-select';
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const bankSizes = interactions
    .map((item) => getInteractionOptionSet(item, optionSets, optionSet)?.options.length)
    .filter((count): count is number => typeof count === 'number' && count > 0);
  const maxGroupSelectionLimit = bankSizes.length > 0 ? Math.max(1, Math.min(...bankSizes)) : 1;

  const createMissingOptionSet = (interaction: ReadingV2Interaction) => {
    if (editingLocked) return;
    const optionSetId = getInteractionOptionSetId(interaction) ?? readingV2Ids.optionSetId(`${interaction.interactionId}-options`);
    const nextOptionSet = createOptionSetForEditor(withTaskGroupOptionSetRef(taskGroup, optionSetId), taskGroup.officialTaskType);
    onOptionSetChange({ ...nextOptionSet, optionSetId, taskGroupId: taskGroup.taskGroupId });
    onTaskGroupChange(withTaskGroupOptionSetRef(taskGroup, optionSetId));
  };

  const handleSelectionLimitChange = (rawValue: number) => {
    if (editingLocked) return;
    const nextLimit = Math.min(maxGroupSelectionLimit, Math.max(1, Number.isFinite(rawValue) ? Math.round(rawValue) : 1));
    const groupOptionSetId = taskGroup.answerRule.responseShape.kind === 'multi-select'
      ? taskGroup.answerRule.responseShape.optionSetId
      : optionSet?.optionSetId ?? getInteractionOptionSetId(interactions[0]!);
    if (!groupOptionSetId) return;

    onTaskGroupChange({
      ...taskGroup,
      instructionBlocks: taskGroup.instructionBlocks.map((block) => ({
        ...block,
        text: updateReadingV2InstructionLimits(block.text, { selectionLimit: nextLimit }),
      })),
      answerRule: { ...taskGroup.answerRule, responseShape: { kind: 'multi-select', optionSetId: groupOptionSetId, selectionLimit: nextLimit } },
    });

    interactions.forEach((item) => {
      const rowOptionSetId = getInteractionOptionSetId(item) ?? groupOptionSetId;
      onInteractionChange(setReadingV2MultipleSelectCount({
        ...item,
        responseShape: { kind: 'multi-select', optionSetId: rowOptionSetId, selectionLimit: nextLimit },
        scoringRule: {
          ...item.scoringRule,
          acceptableAnswers: (item.scoringRule.acceptableAnswers ?? []).slice(0, nextLimit),
          orderMatters: false,
        },
      }, nextLimit));
    });
  };

  return (
    <section
      className="rv2-ed-root reading-v2-choice-editor"
      aria-label={`${READING_V2_EDITOR_TASK_LABELS[taskGroup.officialTaskType]} dedicated editor`}
    >
      {interactions.map((interaction, idx) => (
        <ChoiceQuestionRow
          key={interaction.interactionId}
          taskGroup={taskGroup}
          interaction={interaction}
          qNum={numberByInteractionId.get(interaction.interactionId) ?? idx + 1}
          isMultipleSelect={isMultipleSelect}
          maxGroupSelectionLimit={maxGroupSelectionLimit}
          currentOptionSet={getInteractionOptionSet(interaction, optionSets, optionSet)}
          editingLocked={editingLocked}
          pendingDelete={pendingDeleteId === interaction.interactionId}
          onRequestDelete={() => setPendingDeleteId(interaction.interactionId)}
          onCancelDelete={() => setPendingDeleteId(null)}
          onConfirmDelete={() => {
            if (editingLocked) return;
            setPendingDeleteId(null);
            onInteractionRemove(interaction.interactionId, taskGroup);
          }}
          onCreateOptionSet={() => createMissingOptionSet(interaction)}
          onSelectionLimitChange={handleSelectionLimitChange}
          onInteractionChange={onInteractionChange}
          onOptionSetChange={onOptionSetChange}
        />
      ))}
      <div>
        <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => onAddQuestion(taskGroup)}>
          Add Question
        </button>
      </div>
    </section>
  );
}
