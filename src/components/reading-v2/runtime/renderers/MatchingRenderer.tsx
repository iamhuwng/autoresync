import { HighlightableRuntimeText } from '../components/ReadingV2HighlightContext';
import { useReadingV2OptionAssignment } from '../hooks/useReadingV2OptionAssignment';
import {
  ReadingV2QuestionBadge,
} from '../task-type-components/ReadingV2TaskTypeComponents';
import type { FamilyRendererProps } from '../readingV2Runtime.types';
import {
  getMatchingReferenceLabel,
  getMatchingSelectPlaceholder,
  getOptionSet,
  getPromptText,
  getQuestionAnchorId,
  isAnswered,
  isTaskGroupOptionReuseAllowed,
} from '../readingV2RuntimeHelpers';

export function MatchingRuntime({
  taskGroup,
  stimulus,
  optionSets,
  answers,
  disabled,
  isMobile = false,
  onAnswer,
  onAnswersBatchChange,
  onClear,
  onFocusInteraction,
  registerQuestionAnchor,
  inlineHeadingsController,
}: FamilyRendererProps) {
  const firstMatchingInteraction = taskGroup.interactions.find((interaction) => interaction.responseShape.kind === 'matching');
  const optionSet = firstMatchingInteraction?.responseShape.kind === 'matching'
    ? getOptionSet(optionSets, firstMatchingInteraction.responseShape.optionSetId)
    : undefined;

  const allowReuse = isTaskGroupOptionReuseAllowed(taskGroup);

  const localController = useReadingV2OptionAssignment({
    interactions: taskGroup.interactions,
    optionSet,
    answers,
    allowReuse,
    disabled,
    onAnswer,
    onAnswersBatchChange,
    onClear,
    onFocusInteraction,
  });

  const {
    pickedOptionId,
    selectedSlotId,
    dragOverSlotId,
    usedOptionIds,
    optionById,
    liveAnnouncement,
    assignOption,
    clearSlot,
    handleSlotClick,
    handleBankOptionClick,
    handleBankOptionDragStart,
    handleSlotDragStart,
    handleSlotDragOver,
    handleSlotDragLeave,
    handleSlotDrop,
    handleBankDrop,
  } = inlineHeadingsController ?? localController;

  const isPassageInline = Boolean(inlineHeadingsController);
  const isPhoneInlineReferenceOnly = isPassageInline && isMobile;

  if (!firstMatchingInteraction || firstMatchingInteraction.responseShape.kind !== 'matching' || !optionSet) {
    return null;
  }

  const bankTitle = getMatchingReferenceLabel(taskGroup.officialTaskType).replace(' reference list', '');
  const bankAriaLabel = getMatchingReferenceLabel(taskGroup.officialTaskType);
  const isFeatureTask = taskGroup.officialTaskType === 'matching-features';

  return (
    <section className="reading-v2-runtime__matching-task" aria-label="Matching answer task">
      <section
        className="reading-v2-runtime__reference-bank"
        aria-label={bankAriaLabel}
        onDragOver={(event) => {
          if (!disabled) {
            event.preventDefault();
          }
        }}
        onDrop={handleBankDrop}
      >
        <h3>{bankTitle}</h3>
        <ul>
          {optionSet.options.map((option) => {
            const isUsed = !allowReuse && usedOptionIds.has(option.optionId);
            const isPicked = pickedOptionId === option.optionId;
            return (
              <li
                key={option.optionId}
                className="reading-v2-runtime__bank-item"
                data-used={isUsed ? 'true' : 'false'}
                data-picked={isPicked ? 'true' : 'false'}
              >
                {isPhoneInlineReferenceOnly ? (
                  <span
                    className="reading-v2-runtime__bank-chip"
                    data-option-id={option.optionId}
                    data-used={isUsed ? 'true' : 'false'}
                  >
                    <strong>{option.label}</strong>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="reading-v2-runtime__bank-chip"
                    draggable={!disabled}
                    disabled={disabled}
                    data-option-id={option.optionId}
                    data-used={isUsed ? 'true' : 'false'}
                    data-picked={isPicked ? 'true' : 'false'}
                    aria-pressed={isPicked}
                    aria-label={`${option.label}${option.text ? `. ${option.text}` : ''}${isUsed ? ' (used)' : ''}`}
                    onClick={() => handleBankOptionClick(option.optionId)}
                    onDragStart={(event) => handleBankOptionDragStart(event, option.optionId)}
                  >
                    <strong>{option.label}</strong>
                  </button>
                )}
                {' '}
                {option.text ? (
                  <span
                    className="reading-v2-runtime__bank-text"
                    onClick={isPhoneInlineReferenceOnly ? undefined : () => {
                      if (disabled) {
                        return;
                      }
                      const selection = window.getSelection?.();
                      if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
                        return;
                      }
                      handleBankOptionClick(option.optionId);
                    }}
                  >
                    <HighlightableRuntimeText
                      nodeId={`rv2-q-bank-${taskGroup.taskGroupId}-${option.optionId}`}
                      text={option.text}
                    />
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      {isPassageInline ? (
        <p className="reading-v2-runtime__inline-headings-hint" data-testid="reading-v2-inline-headings-hint">
          {isPhoneInlineReferenceOnly
            ? 'Use the heading picker above each paragraph in the passage to choose your answers.'
            : 'Drag or select a heading from the list above, then place it into the boxes above each paragraph in the passage.'}
        </p>
      ) : (
      <div className="reading-v2-runtime__matching-rows">
        {taskGroup.interactions.map((interaction) => {
          const rawValue = answers[interaction.interactionId];
          const value = typeof rawValue === 'string' ? rawValue : '';
          const matchedOption = value ? optionById.get(value) : undefined;
          const prompt = getPromptText(interaction, taskGroup, stimulus);
          const isSelectedSlot = selectedSlotId === interaction.interactionId;
          const isDragOver = dragOverSlotId === interaction.interactionId;
          const slotDisplay = matchedOption
            ? `${matchedOption.label}${matchedOption.text ? `. ${matchedOption.text}` : ''}`
            : '';

          return (
            <section
              className="reading-v2-runtime__matching-row"
              id={getQuestionAnchorId(interaction.displayNumber)}
              key={interaction.interactionId}
              ref={(element) => registerQuestionAnchor?.(interaction, element)}
              aria-label={`Question ${interaction.displayNumber}`}
            >
              <ReadingV2QuestionBadge
                className="reading-v2-runtime__question-number"
                number={interaction.displayNumber}
                state={isAnswered(value) ? 'answered' : 'empty'}
              />
              <p>
                <HighlightableRuntimeText
                  nodeId={`rv2-q-prompt-${interaction.interactionId}`}
                  text={prompt}
                />
              </p>

              <div className="reading-v2-runtime__matching-controls">
                <div className="reading-v2-runtime__drop-slot-wrap">
                  <button
                    type="button"
                    className="reading-v2-runtime__drop-slot"
                    data-testid={`reading-v2-matching-slot-${interaction.displayNumber}`}
                    data-filled={value ? 'true' : 'false'}
                    data-selected={isSelectedSlot ? 'true' : 'false'}
                    data-drag-over={isDragOver ? 'true' : 'false'}
                    draggable={!disabled && Boolean(value)}
                    disabled={disabled}
                    aria-pressed={isSelectedSlot}
                    aria-label={`Question ${interaction.displayNumber} drop slot${slotDisplay ? `: ${slotDisplay}` : ' (empty)'}`}
                    onClick={() => handleSlotClick(interaction)}
                    onKeyDown={(event) => {
                      if ((event.key === 'Backspace' || event.key === 'Delete') && value && !disabled) {
                        event.preventDefault();
                        clearSlot(interaction);
                      }
                    }}
                    onDragStart={(event) => handleSlotDragStart(event, interaction, value)}
                    onDragOver={(event) => handleSlotDragOver(event, interaction.interactionId)}
                    onDragLeave={() => handleSlotDragLeave(interaction.interactionId)}
                    onDrop={(event) => handleSlotDrop(event, interaction)}
                  >
                    {slotDisplay || `Drop or tap (${interaction.displayNumber})`}
                  </button>
                  {value && !disabled ? (
                    <button
                      type="button"
                      className="reading-v2-runtime__slot-clear"
                      aria-label={`Clear Question ${interaction.displayNumber}`}
                      onClick={() => clearSlot(interaction)}
                    >
                      ×
                    </button>
                  ) : null}
                </div>

                {isFeatureTask ? (
                  <div className="reading-v2-runtime__matching-options" aria-label={`Question ${interaction.displayNumber} tap to assign choices`}>
                    {optionSet.options.map((option) => {
                      const usedElsewhere = !allowReuse
                        && usedOptionIds.has(option.optionId)
                        && value !== option.optionId;
                      return (
                        <button
                          className="reading-v2-runtime__choice-button"
                          key={option.optionId}
                          type="button"
                          disabled={disabled}
                          data-used-elsewhere={usedElsewhere ? 'true' : 'false'}
                          aria-pressed={value === option.optionId}
                          title={usedElsewhere ? 'Assigned to another question — click to move here' : undefined}
                          onClick={() => assignOption(interaction, option.optionId)}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <label className="reading-v2-runtime__matching-select">
                    <span>Answer</span>
                    <select
                      aria-label={`Question ${interaction.displayNumber} answer`}
                      disabled={disabled}
                      value={value}
                      onChange={(event) => assignOption(interaction, event.currentTarget.value)}
                    >
                      <option value="">{getMatchingSelectPlaceholder(taskGroup.officialTaskType)}</option>
                      {optionSet.options.map((option) => {
                        const usedElsewhere = !allowReuse
                          && taskGroup.interactions.some((otherInteraction) =>
                            otherInteraction.interactionId !== interaction.interactionId
                            && answers[otherInteraction.interactionId] === option.optionId,
                          );
                        return (
                          <option key={option.optionId} value={option.optionId} disabled={usedElsewhere}>
                            {option.text ? `${option.label}. ${option.text}` : option.label}
                          </option>
                        );
                      })}
                    </select>
                  </label>
                )}
              </div>
            </section>
          );
        })}
      </div>
      )}

      <div className="reading-v2-runtime__sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>
    </section>
  );
}
