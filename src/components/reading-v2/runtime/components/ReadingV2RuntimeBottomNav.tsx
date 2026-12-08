import type {
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedTaskGroup,
} from '../../../../services/reading-v2/readingV2Projection.service';
import type {
  ReadingV2AnswerValue,
  ReadingV2ProjectedSection,
} from '../readingV2Runtime.types';
import {
  getInteractionQuestionNumbers,
  isInteractionSlotAnswered,
} from '../readingV2RuntimeHelpers';

export interface RuntimeFooterNavProps {
  readonly sections: readonly ReadingV2ProjectedSection[];
  readonly activeSectionId: string;
  readonly activeInteractionId: string | null;
  readonly answers: Readonly<Record<string, ReadingV2AnswerValue>>;
  readonly flaggedSet: ReadonlySet<string>;
  readonly taskGroupsBySection: (section: ReadingV2ProjectedSection) => readonly ReadingV2ProjectedTaskGroup[];
  readonly isInteractionComplete: (interaction: ReadingV2ProjectedInteraction) => boolean;
  readonly canStepPrev: boolean;
  readonly canStepNext: boolean;
  readonly canSubmit: boolean;
  readonly submitDisabled: boolean;
  readonly onSelectSection: (section: ReadingV2ProjectedSection) => void;
  readonly onSelectInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onToggleFlagActive: () => void;
  readonly onStepInteraction: (direction: -1 | 1) => void;
  readonly onSubmit: () => void;
}

export function RuntimeFooterNav({
  sections,
  activeSectionId,
  activeInteractionId,
  answers,
  flaggedSet,
  taskGroupsBySection,
  isInteractionComplete,
  canStepPrev,
  canStepNext,
  canSubmit,
  submitDisabled,
  onSelectSection,
  onSelectInteraction,
  onToggleFlagActive,
  onStepInteraction,
  onSubmit,
}: RuntimeFooterNavProps) {
  const isActiveFlagged = Boolean(activeInteractionId && flaggedSet.has(activeInteractionId));

  return (
    <footer className="reading-v2-runtime__footer" aria-label="Reading footer navigator">
      <div className="reading-v2-runtime__footer-parts" aria-label="Passage navigator">
        {sections.map((section, index) => {
          const isActive = section.sectionId === activeSectionId;
          const sectionInteractions = taskGroupsBySection(section).flatMap((taskGroup) => taskGroup.interactions);
          const sectionSlots = sectionInteractions.flatMap((interaction) => {
            const numbers = getInteractionQuestionNumbers(interaction);
            const isMultiSlot = numbers.length > 1;
            return numbers.map((questionNumber, slotIndex) => ({
              interaction,
              questionNumber,
              slotIndex,
              isMultiSlot,
            }));
          });
          const answeredSlots = sectionSlots.filter(({ interaction, slotIndex, isMultiSlot }) =>
            isMultiSlot && interaction.responseShape.kind === 'multi-select'
              ? isInteractionSlotAnswered(interaction, answers[interaction.interactionId], slotIndex)
              : isInteractionComplete(interaction),
          ).length;

          return (
            <div
              className="reading-v2-runtime__footer-part-slot"
              data-active={isActive ? 'true' : 'false'}
              key={section.sectionId}
            >
              <button
                className="reading-v2-runtime__footer-part"
                type="button"
                aria-pressed={isActive}
                onClick={() => onSelectSection(section)}
              >
                <span>Part {index + 1}</span>
                <small>{answeredSlots}/{sectionSlots.length}</small>
              </button>
              {isActive ? (
                <div className="reading-v2-runtime__footer-questions" aria-label="Question navigator">
                  {sectionSlots.map(({ interaction, questionNumber, slotIndex, isMultiSlot }) => {
                    const answered = isMultiSlot && interaction.responseShape.kind === 'multi-select'
                      ? isInteractionSlotAnswered(interaction, answers[interaction.interactionId], slotIndex)
                      : isInteractionComplete(interaction);
                    const flagged = flaggedSet.has(interaction.interactionId);
                    const current = interaction.interactionId === activeInteractionId;

                    return (
                      <button
                        className="reading-v2-runtime__footer-question"
                        key={`${interaction.interactionId}-${slotIndex}`}
                        type="button"
                        data-testid={`reading-v2-pill-${questionNumber}`}
                        data-answered={answered ? 'true' : 'false'}
                        data-flagged={flagged ? 'true' : 'false'}
                        aria-pressed={current}
                        title={flagged ? `Question ${questionNumber} (Flagged for review)` : `Question ${questionNumber}`}
                        onClick={() => onSelectInteraction(interaction)}
                      >
                        {questionNumber}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="reading-v2-runtime__footer-actions" aria-label="Question actions and submission">
        <button
          className="reading-v2-runtime__footer-flag"
          type="button"
          aria-label="Flag current question for review"
          aria-pressed={isActiveFlagged}
          disabled={!activeInteractionId}
          onClick={onToggleFlagActive}
        >
          {isActiveFlagged ? 'Flagged' : 'Flag'}
        </button>
        <div className="reading-v2-runtime__footer-arrows" aria-label="Previous and next question controls">
          <button
            className="reading-v2-runtime__footer-arrow"
            type="button"
            aria-label="Previous question"
            disabled={!canStepPrev}
            onClick={() => onStepInteraction(-1)}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12.5 8h-9" />
              <path d="M7 4.5L3.5 8 7 11.5" />
            </svg>
          </button>
          <button
            className="reading-v2-runtime__footer-arrow"
            type="button"
            aria-label="Next question"
            disabled={!canStepNext}
            onClick={() => onStepInteraction(1)}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3.5 8h9" />
              <path d="M9 4.5L12.5 8 9 11.5" />
            </svg>
          </button>
        </div>
        <button
          className="reading-v2-runtime__finish-button"
          type="button"
          aria-label="Submit"
          disabled={!canSubmit || submitDisabled}
          onClick={onSubmit}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </button>
      </div>
    </footer>
  );
}
