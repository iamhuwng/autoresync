import type {
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedTaskGroup,
} from '../../../../services/reading-v2/readingV2Projection.service';
import type { ReadingV2ProjectedSection } from '../readingV2Runtime.types';
import { getSectionRange } from '../readingV2RuntimeHelpers';

export interface RuntimeFooterNavProps {
  readonly sections: readonly ReadingV2ProjectedSection[];
  readonly activeSectionId: string;
  readonly activeInteractionId: string | null;
  readonly taskGroupsBySection: (section: ReadingV2ProjectedSection) => readonly ReadingV2ProjectedTaskGroup[];
  readonly isInteractionComplete: (interaction: ReadingV2ProjectedInteraction) => boolean;
  readonly canSubmit: boolean;
  readonly submitDisabled: boolean;
  readonly onSelectSection: (section: ReadingV2ProjectedSection) => void;
  readonly onSelectInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onSubmit: () => void;
}

export function RuntimeFooterNav({
  sections,
  activeSectionId,
  activeInteractionId,
  taskGroupsBySection,
  isInteractionComplete,
  canSubmit,
  submitDisabled,
  onSelectSection,
  onSelectInteraction,
  onSubmit,
}: RuntimeFooterNavProps) {
  return (
    <footer className="reading-v2-runtime__footer" aria-label="Reading footer navigator">
      <div className="reading-v2-runtime__footer-parts" aria-label="Passage navigator">
        {sections.map((section, index) => {
          const isActive = section.sectionId === activeSectionId;
          const sectionInteractions = taskGroupsBySection(section).flatMap((taskGroup) => taskGroup.interactions);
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
                {!isActive ? <small>({getSectionRange(taskGroupsBySection(section)).replace(/^Q/, '')})</small> : null}
              </button>
              {isActive ? (
                <div className="reading-v2-runtime__footer-questions" aria-label="Question navigator">
                  {sectionInteractions.map((interaction) => (
                    <button
                      className="reading-v2-runtime__footer-question"
                      key={interaction.interactionId}
                      type="button"
                      data-answered={isInteractionComplete(interaction) ? 'true' : 'false'}
                      aria-pressed={interaction.interactionId === activeInteractionId}
                      onClick={() => onSelectInteraction(interaction)}
                    >
                      {interaction.displayNumber}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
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
    </footer>
  );
}
