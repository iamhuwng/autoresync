import { HighlightableRuntimeText } from '../components/ReadingV2HighlightContext';
import { useReadingV2OptionAssignment } from '../hooks/useReadingV2OptionAssignment';
import {
  isReadingV2MatrixCapableTaskType,
  parseReadingV2MatchingLayout,
} from '../../../../services/reading-v2/readingV2MatchingLayout';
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

const revealMatrixRadioInScrollWrap = (radio: HTMLInputElement | null): void => {
  if (!radio) return;
  const wrap = radio.closest<HTMLElement>('.reading-v2-runtime__matrix-wrap');
  const row = radio.closest<HTMLTableRowElement>('tr');
  const cell = radio.closest<HTMLElement>('td');
  const stickyHeader = row?.querySelector<HTMLElement>('.reading-v2-runtime__matrix-row-header');
  if (!wrap || !cell || wrap.scrollWidth <= wrap.clientWidth) return;

  const wrapRect = wrap.getBoundingClientRect();
  const cellRect = cell.getBoundingClientRect();
  const visibleLeft = (stickyHeader ? stickyHeader.getBoundingClientRect().right : wrapRect.left) + 4;
  const visibleRight = wrapRect.right - 4;

  if (cellRect.left < visibleLeft) {
    wrap.scrollLeft = Math.max(0, wrap.scrollLeft - (visibleLeft - cellRect.left));
  } else if (cellRect.right > visibleRight) {
    const maxScroll = Math.max(0, wrap.scrollWidth - wrap.clientWidth);
    wrap.scrollLeft = Math.min(maxScroll, wrap.scrollLeft + (cellRect.right - visibleRight));
  }
};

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
  const isRadioMatrix = !isPassageInline
    && isReadingV2MatrixCapableTaskType(taskGroup.officialTaskType)
    && parseReadingV2MatchingLayout(taskGroup.layoutHint).display === 'radio-matrix';
  const isReferenceOnlyBank = isMobile || isRadioMatrix;

  if (!firstMatchingInteraction || firstMatchingInteraction.responseShape.kind !== 'matching' || !optionSet) {
    return null;
  }

  const bankTitle = getMatchingReferenceLabel(taskGroup.officialTaskType).replace(' reference list', '');
  const bankAriaLabel = getMatchingReferenceLabel(taskGroup.officialTaskType);
  const isTrivialParagraphBank = isRadioMatrix
    && taskGroup.officialTaskType === 'matching-information'
    && optionSet.options.every((option) => {
      const normalizedText = (option.text ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
      const normalizedLabel = option.label.trim().toLowerCase();
      return !normalizedText
        || normalizedText === normalizedLabel
        || normalizedText === `paragraph ${normalizedLabel}`
        || normalizedText === `section ${normalizedLabel}`;
    });

  if (optionSet.options.length === 0) {
    return (
      <section
        className="reading-v2-runtime__matching-task"
        aria-label="Matching answer task"
        data-matching-layout={isPassageInline ? 'passage-inline' : isRadioMatrix ? 'radio-matrix' : 'drag-and-drop'}
      >
        <p className="reading-v2-runtime__inline-headings-hint" role="status" data-testid="reading-v2-matching-empty">
          No matching options configured yet.
        </p>
      </section>
    );
  }

  return (
    <section
      className="reading-v2-runtime__matching-task"
      aria-label="Matching answer task"
      data-matching-layout={isPassageInline ? 'passage-inline' : isRadioMatrix ? 'radio-matrix' : 'drag-and-drop'}
    >
      <section
        className="reading-v2-runtime__reference-bank"
        data-compact={isTrivialParagraphBank ? 'true' : 'false'}
        aria-label={bankAriaLabel}
        onDragOver={(event) => {
          if (!disabled && !isReferenceOnlyBank) {
            event.preventDefault();
          }
        }}
        onDrop={isReferenceOnlyBank ? undefined : handleBankDrop}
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
                {isReferenceOnlyBank ? (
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
                    onClick={isReferenceOnlyBank ? undefined : () => {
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
          {isReferenceOnlyBank
            ? 'Use the heading picker above each paragraph in the passage to choose your answers.'
            : 'Drag or select a heading from the list above, then place it into the boxes above each paragraph in the passage.'}
        </p>
      ) : isRadioMatrix ? (
        <div
          className="reading-v2-runtime__matrix-wrap"
          data-testid="reading-v2-matching-matrix"
          role="region"
          aria-label={`${bankTitle} answer matrix`}
          tabIndex={0}
        >
          <table className="reading-v2-runtime__matrix-table" aria-label={bankTitle}>
            <thead>
              <tr>
                <th scope="col" className="reading-v2-runtime__matrix-corner">
                  Question
                </th>
                {optionSet.options.map((option) => (
                  <th
                    key={option.optionId}
                    scope="col"
                    className="reading-v2-runtime__matrix-opt-col"
                    title={option.text || option.label}
                  >
                    {option.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {taskGroup.interactions.map((interaction) => {
                const rawValue = answers[interaction.interactionId];
                const value = typeof rawValue === 'string' ? rawValue : '';
                const prompt = getPromptText(interaction, taskGroup, stimulus);
                return (
                  <tr
                    key={interaction.interactionId}
                    id={getQuestionAnchorId(interaction.displayNumber)}
                    ref={(element) => registerQuestionAnchor?.(interaction, element)}
                    aria-label={`Question ${interaction.displayNumber}`}
                  >
                    <th scope="row" className="reading-v2-runtime__matrix-row-header">
                      <div className="reading-v2-runtime__matrix-question">
                        <ReadingV2QuestionBadge
                          className="reading-v2-runtime__question-number"
                          number={interaction.displayNumber}
                          state={isAnswered(value) ? 'answered' : 'empty'}
                        />
                        <span className="reading-v2-runtime__matrix-prompt">
                          <HighlightableRuntimeText
                            nodeId={`rv2-q-prompt-${interaction.interactionId}`}
                            text={prompt}
                          />
                        </span>
                        {value && !disabled ? (
                          <button
                            type="button"
                            className="reading-v2-runtime__slot-clear reading-v2-runtime__matrix-clear"
                            aria-label={`Clear Question ${interaction.displayNumber}`}
                            onClick={(event) => {
                              const row = event.currentTarget.closest('tr');
                              clearSlot(interaction);
                              const nextRadio = row?.querySelector<HTMLInputElement>('input[type="radio"]:not(:disabled)') ?? null;
                              nextRadio?.focus({ preventScroll: true });
                            }}
                          >
                            ×
                          </button>
                        ) : null}
                      </div>
                    </th>
                    {optionSet.options.map((option) => {
                      const isChecked = value === option.optionId;
                      const usedElsewhere = !allowReuse && usedOptionIds.has(option.optionId) && !isChecked;
                      return (
                        <td key={option.optionId} className="reading-v2-runtime__matrix-opt-col">
                          <label
                            className="reading-v2-runtime__matrix-cell"
                            data-checked={isChecked ? 'true' : 'false'}
                            data-used-elsewhere={usedElsewhere ? 'true' : 'false'}
                            title={usedElsewhere ? 'Assigned to another question — select to move here' : (option.text || option.label)}
                          >
                            <input
                              type="radio"
                              name={`rv2-matrix-${interaction.interactionId}`}
                              value={option.optionId}
                              checked={isChecked}
                              disabled={disabled}
                              aria-label={`Question ${interaction.displayNumber}: ${option.label}${option.text ? `. ${option.text}` : ''}`}
                              onFocus={(event) => {
                                onFocusInteraction(interaction);
                                revealMatrixRadioInScrollWrap(event.currentTarget);
                              }}
                              onChange={() => assignOption(interaction, option.optionId)}
                            />
                          </label>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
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
                {isMobile ? (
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
                        const optionLabel = option.text ? `${option.label}. ${option.text}` : option.label;
                        return (
                          <option key={option.optionId} value={option.optionId} disabled={usedElsewhere}>
                            {usedElsewhere ? `${optionLabel} (used)` : optionLabel}
                          </option>
                        );
                      })}
                    </select>
                  </label>
                ) : (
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
