import { HighlightableRuntimeText } from '../components/ReadingV2HighlightContext';
import { useReadingV2OptionAssignment } from '../hooks/useReadingV2OptionAssignment';
import type {
  FamilyRendererProps,
  ProjectedNoteCompletionLayout,
  ProjectedSummaryListLayout,
  ProjectedSummaryTextLayout,
} from '../readingV2Runtime.types';
import {
  getOptionSet,
  getPromptText,
  getQuestionAnchorId,
  isTaskGroupOptionReuseAllowed,
  noteCompletionSections,
} from '../readingV2RuntimeHelpers';
import { InlineAnswerInput, InlineAnswerText } from './InlineAnswerControls';

interface SummaryListRuntimeProps extends FamilyRendererProps {
  readonly layout: ProjectedSummaryListLayout;
}

export function SummaryListRuntime({
  taskGroup,
  optionSets,
  answers,
  disabled,
  isMobile = false,
  onAnswer,
  onAnswersBatchChange,
  onClear,
  onFocusInteraction,
  registerQuestionAnchor,
  layout,
}: SummaryListRuntimeProps) {
  const firstChoiceInteraction = taskGroup.interactions.find((interaction) => interaction.responseShape.kind === 'single-choice');
  const optionSet = firstChoiceInteraction?.responseShape.kind === 'single-choice'
    ? getOptionSet(optionSets, firstChoiceInteraction.responseShape.optionSetId)
    : undefined;
  const allowReuse = isTaskGroupOptionReuseAllowed(taskGroup);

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
  } = useReadingV2OptionAssignment({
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

  return (
    <section className="reading-v2-runtime__summary-list" aria-label="Summary completion choose from list">
      {optionSet ? (
        <section
          className="reading-v2-runtime__summary-word-bank"
          aria-label="Summary completion option list"
          onDragOver={(event) => {
            if (!disabled) {
              event.preventDefault();
            }
          }}
          onDrop={handleBankDrop}
        >
          <h3>List of phrases</h3>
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
                  {isMobile ? (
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
                      aria-label={`${option.label}. ${option.text}${isUsed ? ' (used)' : ''}`}
                      onClick={() => handleBankOptionClick(option.optionId)}
                      onDragStart={(event) => handleBankOptionDragStart(event, option.optionId)}
                    >
                      <strong>{option.label}</strong>
                    </button>
                  )}
                  {' '}
                  <span
                    className="reading-v2-runtime__bank-text"
                    onClick={isMobile ? undefined : () => {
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
                      nodeId={`rv2-q-sum-bank-${taskGroup.taskGroupId}-${option.optionId}`}
                      text={option.text}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <p className="reading-v2-runtime__summary-body">
        {taskGroup.interactions.map((interaction, index) => {
          const segment = layout.segments[index];
          const rawValue = answers[interaction.interactionId];
          const value = typeof rawValue === 'string' ? rawValue : '';
          const matchedOption = value ? optionById.get(value) : undefined;
          const isSelectedSlot = selectedSlotId === interaction.interactionId;
          const isDragOver = dragOverSlotId === interaction.interactionId;
          const slotDisplay = matchedOption ? `${matchedOption.label}. ${matchedOption.text}` : '';

          return (
            <span className="reading-v2-runtime__summary-segment" key={interaction.interactionId}>
              {segment ? (
                <span>
                  <HighlightableRuntimeText
                    nodeId={`rv2-q-sumlist-seg-${taskGroup.taskGroupId}-${index}`}
                    text={`${segment} `}
                  />
                </span>
              ) : null}
              {interaction.responseShape.kind === 'single-choice' && optionSet ? (
                <span
                  className="reading-v2-runtime__summary-blank"
                  id={getQuestionAnchorId(interaction.displayNumber)}
                  ref={(element) => registerQuestionAnchor?.(interaction, element)}
                >
                  <span className="reading-v2-runtime__summary-number">{interaction.displayNumber}</span>
                  {isMobile ? (
                    <select
                      aria-label={`Question ${interaction.displayNumber} answer`}
                      disabled={disabled}
                      value={value}
                      onChange={(event) => assignOption(interaction, event.currentTarget.value)}
                    >
                      <option value="">Select</option>
                      {optionSet.options.map((option) => {
                        const usedElsewhere = !allowReuse
                          && taskGroup.interactions.some((otherInteraction) =>
                            otherInteraction.interactionId !== interaction.interactionId
                            && answers[otherInteraction.interactionId] === option.optionId,
                          );
                        return (
                          <option key={option.optionId} value={option.optionId} disabled={usedElsewhere}>
                            {usedElsewhere ? `${option.label} (used)` : option.label}
                          </option>
                        );
                      })}
                    </select>
                  ) : (
                    <button
                      type="button"
                      className="reading-v2-runtime__drop-slot reading-v2-runtime__drop-slot--inline"
                      data-testid={`reading-v2-summary-slot-${interaction.displayNumber}`}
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
                      {matchedOption ? matchedOption.label : `Drop ${interaction.displayNumber}`}
                    </button>
                  )}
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
                </span>
              ) : (
                <span
                  className="reading-v2-runtime__blank-marker"
                  id={getQuestionAnchorId(interaction.displayNumber)}
                  ref={(element) => registerQuestionAnchor?.(interaction, element)}
                >
                  Q{interaction.displayNumber}
                </span>
              )}
            </span>
          );
        })}
        {layout.segments[taskGroup.interactions.length] ? (
          <span>
            <HighlightableRuntimeText
              nodeId={`rv2-q-sumlist-seg-${taskGroup.taskGroupId}-${taskGroup.interactions.length}`}
              text={` ${layout.segments[taskGroup.interactions.length]}`}
            />
          </span>
        ) : null}
      </p>

      <div className="reading-v2-runtime__sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>
    </section>
  );
}

interface SummaryTextRuntimeProps extends FamilyRendererProps {
  readonly layout: ProjectedSummaryTextLayout;
}

export function SummaryTextRuntime({
  taskGroup,
  answers,
  disabled,
  onAnswer,
  onClear,
  onFocusInteraction,
  registerQuestionAnchor,
  layout,
}: SummaryTextRuntimeProps) {
  return (
    <section className="reading-v2-runtime__summary-list reading-v2-runtime__summary-list--text" aria-label="Summary completion answer text">
      <div className="reading-v2-runtime__answer-frame">
        <h3>{taskGroup.groupTitle?.trim() || 'Summary'}</h3>
        <p className="reading-v2-runtime__summary-body">
          {taskGroup.interactions.map((interaction, index) => (
            <span
              className="reading-v2-runtime__summary-segment"
              id={getQuestionAnchorId(interaction.displayNumber)}
              key={interaction.interactionId}
              ref={(element) => registerQuestionAnchor?.(interaction, element)}
            >
              {layout.segments[index] ? (
                <span>
                  <HighlightableRuntimeText
                    nodeId={`rv2-q-sumtext-seg-${taskGroup.taskGroupId}-${index}`}
                    text={`${layout.segments[index]} `}
                  />
                </span>
              ) : null}
              <InlineAnswerInput
                interaction={interaction}
                value={answers[interaction.interactionId]}
                disabled={disabled}
                onAnswer={onAnswer}
                onClear={onClear}
                onFocusInteraction={onFocusInteraction}
              />
            </span>
          ))}
          {layout.segments[taskGroup.interactions.length] ? (
            <span>
              <HighlightableRuntimeText
                nodeId={`rv2-q-sumtext-seg-${taskGroup.taskGroupId}-${taskGroup.interactions.length}`}
                text={` ${layout.segments[taskGroup.interactions.length]}`}
              />
            </span>
          ) : null}
        </p>
      </div>
    </section>
  );
}

interface NoteCompletionRuntimeProps extends FamilyRendererProps {
  readonly layout: ProjectedNoteCompletionLayout;
}

export function NoteCompletionRuntime({
  taskGroup,
  stimulus,
  answers,
  disabled,
  onAnswer,
  onClear,
  onFocusInteraction,
  registerQuestionAnchor,
  layout,
}: NoteCompletionRuntimeProps) {
  const sections = noteCompletionSections(taskGroup, layout);

  return (
    <section className="reading-v2-runtime__note-completion" aria-label="Note completion answer notes">
      <div className="reading-v2-runtime__answer-frame reading-v2-runtime__answer-frame--notes">
        <h3>{layout.subheading?.trim() || taskGroup.groupTitle?.trim() || stimulus?.title?.trim() || 'Notes'}</h3>
        {sections.map((section, sectionIndex) => (
          <section className="reading-v2-runtime__note-section" key={`${section.heading ?? 'note-section'}-${sectionIndex}`}>
            {section.heading ? <h4>{section.heading}</h4> : null}
            <ul>
              {section.interactions.map((interaction) => (
                <li
                  id={getQuestionAnchorId(interaction.displayNumber)}
                  key={interaction.interactionId}
                  ref={(element) => registerQuestionAnchor?.(interaction, element)}
                >
                  <span className="reading-v2-runtime__note-line">
                    <span className="reading-v2-runtime__note-bullet" aria-hidden="true">•</span>
                    <span className="reading-v2-runtime__note-text">
                      <InlineAnswerText
                        nodeIdPrefix={`rv2-q-note-${interaction.interactionId}`}
                        text={getPromptText(interaction, taskGroup, stimulus)}
                        interaction={interaction}
                        value={answers[interaction.interactionId]}
                        disabled={disabled}
                        showNumber={false}
                        onAnswer={onAnswer}
                        onClear={onClear}
                        onFocusInteraction={onFocusInteraction}
                      />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}
