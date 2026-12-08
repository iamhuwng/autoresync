import type { ReadingV2AutoSplitDuplicateWarning } from '../../../services/reading-v2/readingV2PublishPipeline.service';
import './ReadingV2DuplicateWarningPanel.css';

export interface ReadingV2DuplicateWarningPanelProps {
  readonly warnings: readonly ReadingV2AutoSplitDuplicateWarning[];
}

export const ReadingV2DuplicateWarningPanel = ({
  warnings,
}: ReadingV2DuplicateWarningPanelProps) => {
  const visibleWarnings = warnings.filter(
    (warning) => warning.result.shouldWarn && warning.result.matches.length > 0,
  );

  if (visibleWarnings.length === 0) {
    return null;
  }

  return (
    <section
      className="reading-v2-duplicate-warning"
      role="status"
      aria-label="Duplicate Reading Passage warning"
    >
      <div className="reading-v2-duplicate-warning__header">
        <h2>Similar Reading Passages Found</h2>
        <p>
          Non-blocking notice: publish succeeded, and these existing passages in your library closely match newly generated passages.
        </p>
      </div>
      {visibleWarnings.map((warning) => (
        <div key={warning.passageMaterialId} className="reading-v2-duplicate-warning__group">
          <span className="reading-v2-duplicate-warning__source">
            New passage {warning.passageMaterialId}
          </span>
          <ul>
            {warning.result.matches.map((match) => (
              <li key={match.materialId} data-testid={`duplicate-match-${match.materialId}`}>
                <div>
                  <strong>{match.title}</strong>
                  <span>{match.combinedSimilarityPercent}% similar</span>
                  <span>{match.state === 'archived' ? 'Archived' : 'Active'}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
};

export default ReadingV2DuplicateWarningPanel;
