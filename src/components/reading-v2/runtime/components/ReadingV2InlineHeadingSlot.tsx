import type { ReadingV2ProjectedInteraction } from '../../../../services/reading-v2/readingV2Projection.service';
import type { ReadingV2InlineHeadingSlotDescriptor } from '../hooks/useReadingV2InlineHeadings';
import { getQuestionAnchorId, isAnswered } from '../readingV2RuntimeHelpers';
import { ReadingV2QuestionBadge } from '../task-type-components/ReadingV2TaskTypeComponents';

export interface ReadingV2InlineHeadingSlotProps {
  readonly slot: ReadingV2InlineHeadingSlotDescriptor;
  readonly isMobile: boolean;
  readonly registerQuestionAnchor?: (
    interaction: ReadingV2ProjectedInteraction,
    element: HTMLElement | null,
  ) => void;
}

export function ReadingV2InlineHeadingSlot({
  slot,
  isMobile,
  registerQuestionAnchor,
}: ReadingV2InlineHeadingSlotProps) {
  const {
    interaction,
    optionSet,
    allowReuse,
    paragraphLabel,
    value,
    matchedOption,
    usedOptionIds,
    isSelectedSlot,
    isDragOver,
    isPickedActive,
    disabled,
    assignOption,
    clearSlot,
    handleSlotClick,
    handleSlotDragStart,
    handleSlotDragOver,
    handleSlotDragLeave,
    handleSlotDrop,
  } = slot;

  const displayNumber = interaction.displayNumber;
  const slotDisplay = matchedOption
    ? `${matchedOption.label}${matchedOption.text ? `. ${matchedOption.text}` : ''}`
    : '';

  return (
    <div
      className="reading-v2-runtime__inline-heading-box"
      id={getQuestionAnchorId(displayNumber)}
      ref={(element) => registerQuestionAnchor?.(interaction, element)}
      data-allow-select="false"
      data-filled={value ? 'true' : 'false'}
      data-selected={isSelectedSlot ? 'true' : 'false'}
      data-drag-over={isDragOver ? 'true' : 'false'}
      data-picked-ready={isPickedActive ? 'true' : 'false'}
      role="group"
      aria-label={`Question ${displayNumber} heading${paragraphLabel ? ` for Paragraph ${paragraphLabel}` : ''}`}
    >
      <ReadingV2QuestionBadge
        className="reading-v2-runtime__inline-heading-badge"
        number={displayNumber}
        state={isAnswered(value) ? 'answered' : 'empty'}
      />

      {isMobile ? (
        <select
          className="reading-v2-runtime__inline-heading-select"
          data-testid={`reading-v2-inline-heading-slot-${displayNumber}`}
          aria-label={`Question ${displayNumber} heading`}
          disabled={disabled}
          value={value}
          onChange={(event) => assignOption(interaction, event.currentTarget.value)}
        >
          <option value="">Select heading (Q{displayNumber})</option>
          {optionSet.options.map((option) => {
            const usedElsewhere = !allowReuse
              && usedOptionIds.has(option.optionId)
              && value !== option.optionId;
            return (
              <option key={option.optionId} value={option.optionId} disabled={usedElsewhere}>
                {option.text ? `${option.label}. ${option.text}` : option.label}
              </option>
            );
          })}
        </select>
      ) : (
        <button
          type="button"
          className="reading-v2-runtime__inline-heading-slot"
          data-testid={`reading-v2-inline-heading-slot-${displayNumber}`}
          data-filled={value ? 'true' : 'false'}
          data-selected={isSelectedSlot ? 'true' : 'false'}
          data-drag-over={isDragOver ? 'true' : 'false'}
          draggable={!disabled && Boolean(value)}
          disabled={disabled}
          aria-pressed={isSelectedSlot}
          aria-label={`Question ${displayNumber} inline heading slot${slotDisplay ? `: ${slotDisplay}` : ' (empty)'}`}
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
          {slotDisplay || `Drop or select heading (Q${displayNumber})`}
        </button>
      )}

      {value && !disabled ? (
        <button
          type="button"
          className="reading-v2-runtime__slot-clear"
          aria-label={`Clear Question ${displayNumber}`}
          onClick={() => clearSlot(interaction)}
        >
          ×
        </button>
      ) : null}
    </div>
  );
}
