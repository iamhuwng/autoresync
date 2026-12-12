import React, { useState } from 'react';
import { StudentMarkedHeading, StudentSectionState } from '../ui';
import type { HomeReviewProgramEntry } from './homeSelectors';

export interface HomeReviewImproveModuleProps {
  isMobile?: boolean;
  isLoading: boolean;
  error: string | null;
  programs: HomeReviewProgramEntry[];
  onRetry: () => void;
  onOpenResult: (resultId: string) => void;
  onOpenAcademicRecord: () => void;
}

/**
 * Full-width Review & improve "marked paper" band (HM-8, Q37, Q41): ruled notebook lines with a
 * left margin rule, the score shown as a circled teacher's mark, and program switching as
 * folder index tabs along the top edge.
 * Displays the most recent relevant result in its native scale (never blended across unlike scales),
 * opens that exact attempt, provides a program switcher for mixed-program students,
 * and shows trend cues only when comparable history exists.
 */
export const HomeReviewImproveModule: React.FC<HomeReviewImproveModuleProps> = ({
  isMobile = false,
  isLoading,
  error,
  programs,
  onRetry,
  onOpenResult,
  onOpenAcademicRecord,
}) => {
  const [selectedProgramKey, setSelectedProgramKey] = useState<string | null>(null);
  const markVariant = isMobile ? 'underline' : 'ellipse';

  const activeProgram =
    programs.find((entry) => entry.programKey === selectedProgramKey) ?? programs[0] ?? null;

  if (isLoading && programs.length === 0) {
    return (
      <section className="student-home-review-band" aria-label="Review and improve" data-testid="home-review-improve">
        <div className="student-home-review-band__head">
          <StudentMarkedHeading as="h2" marked markTone="apricot" variant={markVariant}>
            Review &amp; improve
          </StudentMarkedHeading>
        </div>
        <StudentSectionState kind="loading" title="Loading recent results" rows={2} />
      </section>
    );
  }

  if (error && programs.length === 0) {
    return (
      <section className="student-home-review-band" aria-label="Review and improve" data-testid="home-review-improve">
        <div className="student-home-review-band__head">
          <StudentMarkedHeading as="h2" marked markTone="apricot" variant={markVariant}>
            Review &amp; improve
          </StudentMarkedHeading>
        </div>
        <StudentSectionState kind="error" message={error} onRetry={onRetry} />
      </section>
    );
  }

  return (
    <section
      className="student-home-review-band"
      aria-label="Review and improve"
      data-testid="home-review-improve"
    >
      <div className="student-home-review-band__head">
        <StudentMarkedHeading as="h2" marked markTone="apricot" variant={markVariant}>
          Review &amp; improve
        </StudentMarkedHeading>

        <button
          type="button"
          className="student-home__quiet-link student-home-review-band__record-link"
          onClick={onOpenAcademicRecord}
          aria-label="Academic Record"
        >
          {isMobile ? (
            <>Records <span aria-hidden="true">›</span></>
          ) : (
            <>Academic Record <span aria-hidden="true">↗</span></>
          )}
        </button>
      </div>

      <div
        className={`student-home-review-band__sheet ${programs.length > 1 ? 'student-home-review-band__sheet--tabbed' : ''}`}
      >
        {error && programs.length > 0 && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '6px 12px',
              marginBottom: 8,
              borderRadius: 10,
              background: '#FBF3EE',
              border: '1px solid #E5CFC3',
              fontSize: '0.8rem',
              color: '#6E3524',
            }}
          >
            <span>{error}</span>
            <button type="button" className="student-home__quiet-link" onClick={onRetry}>
              Retry
            </button>
          </div>
        )}
        {!activeProgram ? (
          <p className="student-home__empty-inline">
            Complete a homework assignment or practice test to see your latest result and feedback here.
          </p>
        ) : (
          <>
            {programs.length > 1 && (
              <div role="tablist" aria-label="Learning program" className="student-home-review-tabs">
                {programs.map((program) => {
                  const isSelected = activeProgram.programKey === program.programKey;
                  return (
                    <button
                      key={program.programKey}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      className={`student-home-review-tab ${isSelected ? 'student-home-review-tab--active' : ''}`}
                      onClick={() => setSelectedProgramKey(program.programKey)}
                    >
                      {program.programLabel}
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              className="student-home-review-cue"
              onClick={() => onOpenResult(activeProgram.latestResultId)}
              data-testid="home-review-open-result-btn"
            >
              <span className="student-home-review-cue__icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 5h14v11h-7l-5 4v-4H5z" />
                  <path d="M9 9h6M9 12h4" />
                </svg>
              </span>
              <span className="student-home-review-cue__copy">
                <span className="student-home-review-cue__kicker">Latest result</span>
                <span className="student-home-review-cue__title">
                  {activeProgram.testTitle}
                </span>
                <span className="student-home-review-cue__meta">
                  <span>{activeProgram.programLabel}</span>
                  {activeProgram.trendLabel && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>{activeProgram.trendLabel}</span>
                    </>
                  )}
                </span>
              </span>
              <span className="student-home-review-cue__mark">
                <svg className="student-home-review-cue__mark-ring" viewBox="0 0 120 56" preserveAspectRatio="none" aria-hidden="true" focusable="false">
                  <path
                    d="M30 6 C8 10 2 30 16 44 C34 58 92 56 110 40 C124 26 112 6 84 4 C64 2 44 3 26 9"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                <span
                  className="student-home-review-cue__score"
                  data-testid="home-review-native-score"
                >
                  {activeProgram.nativeScoreLabel}
                </span>
              </span>
              <span className="student-home-review-cue__chev" aria-hidden="true">›</span>
            </button>

          </>
        )}
      </div>

    </section>
  );
};
