import React from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2RawAnswers } from '../../../services/listening-v2/listeningV2Grading.service';
import type { ListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Projection.service';

export interface QuestionSlotDescriptor {
  readonly questionNumber: number;
  readonly interactionId: string;
  readonly slotIndex: number;
  readonly partNumber: ListeningV2PartNumber;
  readonly isShortAnswerMultiSlot: boolean;
}

export function isSlotAnswered(
  slot: QuestionSlotDescriptor,
  answers: ListeningV2RawAnswers,
): boolean {
  const val = answers[slot.interactionId];
  if (typeof val === 'string') {
    return val.trim().length > 0;
  }
  if (Array.isArray(val)) {
    if (slot.isShortAnswerMultiSlot) {
      return String(val[slot.slotIndex] ?? '').trim().length > 0;
    }
    const nonEmptyCount = val.filter((v) => String(v).trim().length > 0).length;
    return slot.slotIndex < nonEmptyCount;
  }
  return false;
}

export interface ListeningV2BottomNavProps {
  readonly projection: ListeningV2StudentProjection;
  readonly questionSlots: readonly QuestionSlotDescriptor[];
  readonly activePartNumber: ListeningV2PartNumber;
  readonly activeInteractionId: string | null;
  readonly answers: ListeningV2RawAnswers;
  readonly flaggedSet: ReadonlySet<string>;
  readonly isMobile: boolean;
  readonly onSelectPart: (partNumber: ListeningV2PartNumber) => void;
  readonly onJumpToQuestion: (slot: QuestionSlotDescriptor) => void;
  readonly onStepQuestion: (delta: -1 | 1) => void;
  readonly onToggleFlagActive: () => void;
}

export const ListeningV2BottomNav: React.FC<ListeningV2BottomNavProps> = ({
  projection,
  questionSlots,
  activePartNumber,
  activeInteractionId,
  answers,
  flaggedSet,
  isMobile,
  onSelectPart,
  onJumpToQuestion,
  onStepQuestion,
  onToggleFlagActive,
}) => {
  const activePartSlots = questionSlots.filter((s) => s.partNumber === activePartNumber);
  const orderedInteractions = projection.numbering.orderedInteractions;
  const currentInteractionIndex = orderedInteractions.findIndex(
    (item) => item.interactionId === activeInteractionId,
  );
  const canStepPrev = currentInteractionIndex > 0;
  const canStepNext =
    currentInteractionIndex >= 0 && currentInteractionIndex < orderedInteractions.length - 1;
  const isActiveFlagged = Boolean(activeInteractionId && flaggedSet.has(activeInteractionId));

  const populatedParts = projection.parts.filter((part) => part.taskGroupIds.length > 0);
  const visibleParts = populatedParts.length > 0 ? populatedParts : projection.parts;

  return (
    <nav className="lisv2-bottom-nav" aria-label="Question navigation">
      <div className="lisv2-part-tabs" role="tablist" aria-label="Listening parts">
        {visibleParts.map((part) => {
          const partSlots = questionSlots.filter((s) => s.partNumber === part.partNumber);
          const answeredInPart = partSlots.filter((s) => isSlotAnswered(s, answers)).length;
          const isCurrentPart = part.partNumber === activePartNumber;

          return (
            <button
              key={part.partId}
              type="button"
              role="tab"
              aria-selected={isCurrentPart}
              className="lisv2-part-tab"
              data-testid={`lisv2-part-tab-${part.partNumber}`}
              data-active={String(isCurrentPart)}
              onClick={() => onSelectPart(part.partNumber)}
            >
              <span>Part {part.partNumber}</span>
              <span style={{ opacity: 0.85, fontSize: '0.75rem' }}>
                {answeredInPart}/{partSlots.length}
              </span>
            </button>
          );
        })}
      </div>

      {!isMobile && (
        <div className="lisv2-question-pills" aria-label={`Part ${activePartNumber} questions`}>
          {activePartSlots.map((slot) => {
            const answered = isSlotAnswered(slot, answers);
            const flagged = flaggedSet.has(slot.interactionId);
            const current = activeInteractionId === slot.interactionId;
            return (
              <button
                key={`${slot.interactionId}-${slot.slotIndex}`}
                type="button"
                className="lisv2-q-pill"
                data-testid={`lisv2-pill-${slot.questionNumber}`}
                data-answered={String(answered)}
                data-flagged={String(flagged)}
                data-current={String(current)}
                aria-label={`Go to question ${slot.questionNumber}${answered ? ', answered' : ''}${flagged ? ', flagged' : ''}`}
                aria-current={current ? 'step' : undefined}
                onClick={() => onJumpToQuestion(slot)}
              >
                {slot.questionNumber}
              </button>
            );
          })}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', marginLeft: 'auto' }}>
        <button
          type="button"
          className="lisv2-btn"
          aria-label="Flag current question for review"
          aria-pressed={isActiveFlagged}
          disabled={!activeInteractionId}
          onClick={onToggleFlagActive}
        >
          {isActiveFlagged ? 'Flagged' : 'Flag'}
        </button>
        <button
          type="button"
          className="lisv2-btn"
          aria-label="Previous question"
          disabled={!canStepPrev}
          onClick={() => onStepQuestion(-1)}
        >
          ←
        </button>
        <button
          type="button"
          className="lisv2-btn"
          aria-label="Next question"
          disabled={!canStepNext}
          onClick={() => onStepQuestion(1)}
        >
          →
        </button>
      </div>
    </nav>
  );
};
