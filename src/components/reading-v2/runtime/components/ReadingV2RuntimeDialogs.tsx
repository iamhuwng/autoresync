import type { ReactNode, RefObject } from 'react';
import type {
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedTaskGroup,
} from '../../../../services/reading-v2/readingV2Projection.service';
import type {
  ReadingV2ProjectedSection,
  ReadingV2RuntimeAction,
} from '../readingV2Runtime.types';
import {
  getPassageLabel,
  getSectionRange,
  RUNTIME_STATES,
} from '../readingV2RuntimeHelpers';
import { PassageTabs } from './ReadingV2PassagePane';

interface ReadingV2ReviewSummaryDialogProps {
  readonly sections: readonly ReadingV2ProjectedSection[];
  readonly answeredCount: number;
  readonly totalInteractions: number;
  readonly submitPhase: 'idle' | 'pending' | 'failure' | 'success';
  readonly canSubmit: boolean;
  readonly manualSubmitDisabled: boolean;
  readonly reviewBackButtonRef: RefObject<HTMLButtonElement | null>;
  readonly taskGroupsBySection: (section: ReadingV2ProjectedSection) => readonly ReadingV2ProjectedTaskGroup[];
  readonly isInteractionComplete: (interaction: ReadingV2ProjectedInteraction) => boolean;
  readonly onSelectInteractionFromReview: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onClose: () => void;
  readonly onConfirmSubmit: () => void;
}

export function ReadingV2ReviewSummaryDialog({
  sections,
  answeredCount,
  totalInteractions,
  submitPhase,
  canSubmit,
  manualSubmitDisabled,
  reviewBackButtonRef,
  taskGroupsBySection,
  isInteractionComplete,
  onSelectInteractionFromReview,
  onClose,
  onConfirmSubmit,
}: ReadingV2ReviewSummaryDialogProps) {
  return (
    <section
      className="reading-v2-runtime__review"
      aria-label="Pre-submit review summary"
      role="dialog"
      aria-modal="true"
    >
      <h2>Review Answers</h2>
      <p>
        Answered {answeredCount} of {totalInteractions}
      </p>
      <div className="reading-v2-runtime__review-sections">
        {sections.map((section, sectionIndex) => {
          const sectionGroups = taskGroupsBySection(section);
          const sectionInteractions = sectionGroups.flatMap((taskGroup) => taskGroup.interactions);
          const sectionAnswered = sectionInteractions.filter(isInteractionComplete).length;
          return (
            <section className="reading-v2-runtime__review-section" key={section.sectionId}>
              <h3>{getPassageLabel(sectionIndex)} <span>{sectionAnswered}/{sectionInteractions.length}</span></h3>
              <div className="reading-v2-runtime__review-chips">
                {sectionInteractions.map((interaction) => (
                  <button
                    key={interaction.interactionId}
                    type="button"
                    data-answered={isInteractionComplete(interaction) ? 'true' : 'false'}
                    onClick={() => onSelectInteractionFromReview(interaction)}
                  >
                    Q{interaction.displayNumber}
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>
      {submitPhase === 'failure' ? (
        <p role="alert">{RUNTIME_STATES['submit-failure'].message}</p>
      ) : null}
      <div className="reading-v2-runtime__review-actions">
        <button ref={reviewBackButtonRef} type="button" onClick={onClose}>Back to Test</button>
        <button
          type="button"
          disabled={!canSubmit || manualSubmitDisabled}
          onClick={onConfirmSubmit}
        >
          {submitPhase === 'pending' ? 'Submitting...' : 'Confirm Submit'}
        </button>
      </div>
    </section>
  );
}

interface ReadingV2PhoneQuestionSheetProps {
  readonly sections: readonly ReadingV2ProjectedSection[];
  readonly activeSection: ReadingV2ProjectedSection;
  readonly activeSectionIndex: number;
  readonly activeSectionTaskGroups: readonly ReadingV2ProjectedTaskGroup[];
  readonly activeSectionInteractions: readonly ReadingV2ProjectedInteraction[];
  readonly activeSectionAnsweredCount: number;
  readonly activeInteractionId: string | null;
  readonly phoneQuestionSheetRef: RefObject<HTMLElement | null>;
  readonly questionSheetCloseRef: RefObject<HTMLButtonElement | null>;
  readonly getSectionProgress: (section: ReadingV2ProjectedSection) => string;
  readonly isInteractionComplete: (interaction: ReadingV2ProjectedInteraction) => boolean;
  readonly onSelectSection: (section: ReadingV2ProjectedSection) => void;
  readonly onSelectInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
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
  activeSectionAnsweredCount,
  activeInteractionId,
  phoneQuestionSheetRef,
  questionSheetCloseRef,
  getSectionProgress,
  isInteractionComplete,
  onSelectSection,
  onSelectInteraction,
  onClose,
  onAction,
  children,
}: ReadingV2PhoneQuestionSheetProps) {
  return (
    <>
      <button
        className="reading-v2-runtime__sheet-backdrop"
        type="button"
        aria-label="Close question sheet backdrop"
        onClick={onClose}
      />
      <aside
        ref={phoneQuestionSheetRef}
        className="reading-v2-runtime__bottom-sheet"
        aria-label="Bottom-sheet question surface"
        role="dialog"
        aria-modal="true"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          }
        }}
      >
        <div className="reading-v2-runtime__sheet-handle" aria-hidden="true" />
        <header className="reading-v2-runtime__sheet-header">
          <div>
            <p>{getPassageLabel(activeSectionIndex)}</p>
            <h2>{getSectionRange(activeSectionTaskGroups)}</h2>
            <span>{activeSectionAnsweredCount}/{activeSectionInteractions.length} answered</span>
          </div>
          <button
            ref={questionSheetCloseRef}
            className="reading-v2-runtime__link-button"
            type="button"
            onClick={onClose}
          >
            Close Questions
          </button>
        </header>
        <PassageTabs
          sections={sections}
          activeSectionId={activeSection.sectionId}
          getSectionProgress={getSectionProgress}
          onSelectSection={onSelectSection}
          variant="phone"
        />
        <div className="reading-v2-runtime__sheet-question-strip" aria-label="Phone question navigator">
          {activeSectionInteractions.map((interaction) => (
            <button
              className="reading-v2-runtime__sheet-question-chip"
              key={interaction.interactionId}
              type="button"
              aria-label={`Question ${interaction.displayNumber}`}
              data-answered={isInteractionComplete(interaction) ? 'true' : 'false'}
              aria-pressed={interaction.interactionId === activeInteractionId}
              onClick={() => {
                onSelectInteraction(interaction);
                onAction?.('jumpToQuestion', { displayNumber: interaction.displayNumber });
              }}
            >
              {interaction.displayNumber}
            </button>
          ))}
        </div>
        {children}
      </aside>
    </>
  );
}
