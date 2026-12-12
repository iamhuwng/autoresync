import { useRef, useState, type CSSProperties, type ReactNode, type RefObject, type TouchEvent } from 'react';
import type {
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedTaskGroup,
} from '../../../../services/reading-v2/readingV2Projection.service';
import type {
  ReadingV2AnswerValue,
  ReadingV2ProjectedSection,
  ReadingV2RuntimeAction,
} from '../readingV2Runtime.types';
import {
  countReadingV2AnsweredSlots,
  getInteractionQuestionNumbers,
  getPassageLabel,
  getSectionRange,
  isInteractionSlotAnswered,
} from '../readingV2RuntimeHelpers';
import { useReadingV2FocusTrap } from '../hooks/useReadingV2FocusTrap';
import { PassageTabs } from './ReadingV2PassagePane';

export interface ReadingV2PhoneQuestionSheetProps {
  readonly sections: readonly ReadingV2ProjectedSection[];
  readonly activeSection: ReadingV2ProjectedSection;
  readonly activeSectionIndex: number;
  readonly activeSectionTaskGroups: readonly ReadingV2ProjectedTaskGroup[];
  readonly activeSectionInteractions: readonly ReadingV2ProjectedInteraction[];
  readonly activeInteractionId: string | null;
  readonly answers: Readonly<Record<string, ReadingV2AnswerValue>>;
  readonly flaggedSet: ReadonlySet<string>;
  readonly phoneQuestionSheetRef: RefObject<HTMLElement | null>;
  readonly questionSheetCloseRef: RefObject<HTMLButtonElement | null>;
  readonly getSectionProgress: (section: ReadingV2ProjectedSection) => string;
  readonly isInteractionComplete: (interaction: ReadingV2ProjectedInteraction) => boolean;
  readonly onSelectSection: (section: ReadingV2ProjectedSection) => void;
  readonly onSelectInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onToggleFlagActive?: () => void;
  readonly onClose: () => void;
  readonly onAction?: (
    action: ReadingV2RuntimeAction,
    metadata?: Readonly<Record<string, unknown>>,
  ) => void;
  readonly children: ReactNode;
}

export function ReadingV2PhoneQuestionSheet({
  sections,
  activeSection,
  activeSectionIndex,
  activeSectionTaskGroups,
  activeSectionInteractions,
  activeInteractionId,
  answers,
  flaggedSet,
  phoneQuestionSheetRef,
  questionSheetCloseRef,
  getSectionProgress,
  isInteractionComplete,
  onSelectSection,
  onSelectInteraction,
  onToggleFlagActive,
  onClose,
  onAction,
  children,
}: ReadingV2PhoneQuestionSheetProps) {
  const [sheetSnap, setSheetSnap] = useState<'full' | 'half'>('full');
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const dragStartYRef = useRef<number | null>(null);
  const SWIPE_CLOSE_THRESHOLD_PX = 72;

  useReadingV2FocusTrap({
    active: true,
    containerRef: phoneQuestionSheetRef,
    onClose,
  });

  const handleDragTouchStart = (event: TouchEvent<HTMLElement>) => {
    if (event.touches.length !== 1) {
      return;
    }
    dragStartYRef.current = event.touches[0]?.clientY ?? null;
    setDragOffsetY(0);
  };

  const handleDragTouchMove = (event: TouchEvent<HTMLElement>) => {
    const startY = dragStartYRef.current;
    const currentY = event.touches[0]?.clientY;
    if (startY === null || typeof currentY !== 'number') {
      return;
    }
    const deltaY = Math.max(0, currentY - startY);
    setDragOffsetY(deltaY);
  };

  const handleDragTouchEnd = (event: TouchEvent<HTMLElement>) => {
    const startY = dragStartYRef.current;
    const endY = event.changedTouches?.[0]?.clientY;
    const finalOffset = startY !== null && typeof endY === 'number'
      ? Math.max(0, endY - startY)
      : dragOffsetY;
    dragStartYRef.current = null;
    setDragOffsetY(0);
    if (finalOffset >= SWIPE_CLOSE_THRESHOLD_PX) {
      onClose();
    }
  };

  const handleDragTouchCancel = () => {
    dragStartYRef.current = null;
    setDragOffsetY(0);
  };

  const { answeredSlots, totalSlots } = countReadingV2AnsweredSlots(activeSectionInteractions, answers);
  const activeInteraction = activeSectionInteractions.find(
    (interaction) => interaction.interactionId === activeInteractionId,
  ) ?? activeSectionInteractions[0] ?? null;
  const isActiveFlagged = Boolean(activeInteraction && flaggedSet.has(activeInteraction.interactionId));
  const isHalfSnap = sheetSnap === 'half';

  const sheetDragStyle: CSSProperties | undefined = dragOffsetY > 0
    ? { transform: `translateY(${dragOffsetY}px)`, transition: 'none' }
    : undefined;

  return (
    <>
      <button
        className="reading-v2-runtime__sheet-backdrop"
        data-snap={sheetSnap}
        type="button"
        tabIndex={-1}
        aria-label="Close question sheet backdrop"
        onClick={onClose}
      />
      <aside
        ref={phoneQuestionSheetRef}
        className="reading-v2-runtime__bottom-sheet"
        data-snap={sheetSnap}
        data-dragging={dragOffsetY > 0 ? 'true' : 'false'}
        aria-label="Bottom-sheet question surface"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        style={sheetDragStyle}
      >
        <div
          className="reading-v2-runtime__sheet-drag-zone"
          data-testid="reading-v2-sheet-drag-zone"
          onTouchStart={handleDragTouchStart}
          onTouchMove={handleDragTouchMove}
          onTouchEnd={handleDragTouchEnd}
          onTouchCancel={handleDragTouchCancel}
        >
          <div className="reading-v2-runtime__sheet-handle" aria-hidden="true" />
          <header className="reading-v2-runtime__sheet-header">
            <div>
              <p>{getPassageLabel(activeSectionIndex)}</p>
              <h2>{getSectionRange(activeSectionTaskGroups)}</h2>
              <span>{answeredSlots}/{totalSlots} answered</span>
            </div>
            <div className="reading-v2-runtime__sheet-header-actions">
              <button
                className="reading-v2-runtime__sheet-snap-btn"
                type="button"
                aria-pressed={isHalfSnap}
                aria-label={isHalfSnap ? 'Expand questions to full height' : 'Peek passage in half-height view'}
                onClick={() => setSheetSnap((current) => (current === 'full' ? 'half' : 'full'))}
              >
                {isHalfSnap ? 'Full View' : 'Peek Passage'}
              </button>
              {onToggleFlagActive && activeInteraction ? (
                <button
                  className="reading-v2-runtime__sheet-flag-btn"
                  type="button"
                  aria-pressed={isActiveFlagged}
                  aria-label={isActiveFlagged ? 'Remove flag from current question' : 'Flag current question for review'}
                  onClick={onToggleFlagActive}
                >
                  {isActiveFlagged ? 'Flagged' : 'Flag'}
                </button>
              ) : null}
              <button
                ref={questionSheetCloseRef}
                className="reading-v2-runtime__link-button"
                type="button"
                onClick={onClose}
              >
                Close Questions
              </button>
            </div>
          </header>
        </div>
        <PassageTabs
          sections={sections}
          activeSectionId={activeSection.sectionId}
          getSectionProgress={getSectionProgress}
          onSelectSection={onSelectSection}
          variant="phone"
        />
        <div className="reading-v2-runtime__sheet-question-strip" aria-label="Phone question navigator">
          {activeSectionInteractions.flatMap((interaction) => {
            const numbers = getInteractionQuestionNumbers(interaction);
            const isMultiSlot = numbers.length > 1;
            const flagged = flaggedSet.has(interaction.interactionId);
            const isCurrent = interaction.interactionId === activeInteractionId;

            return numbers.map((questionNumber, slotIndex) => {
              const answered = isMultiSlot && interaction.responseShape.kind === 'multi-select'
                ? isInteractionSlotAnswered(interaction, answers[interaction.interactionId], slotIndex)
                : isInteractionComplete(interaction);

              return (
                <button
                  className="reading-v2-runtime__sheet-question-chip"
                  key={`${interaction.interactionId}-${slotIndex}`}
                  type="button"
                  aria-label={`Question ${questionNumber}${answered ? ', answered' : ''}${flagged ? ', flagged for review' : ''}`}
                  data-answered={answered ? 'true' : 'false'}
                  data-flagged={flagged ? 'true' : 'false'}
                  aria-pressed={isCurrent}
                  onClick={() => {
                    onSelectInteraction(interaction);
                    onAction?.('jumpToQuestion', { displayNumber: questionNumber });
                  }}
                >
                  <span>{questionNumber}</span>
                  {flagged ? <span className="reading-v2-runtime__flag-dot" aria-hidden="true" /> : null}
                </button>
              );
            });
          })}
        </div>
        {children}
      </aside>
    </>
  );
}
