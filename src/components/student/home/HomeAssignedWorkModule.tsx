import React from 'react';
import { StudentMarkedHeading, StudentSectionState } from '../ui';
import type { HomeAssignedWorkSummary } from './homeSelectors';

export interface HomeAssignedWorkModuleProps {
  isMobile?: boolean;
  isLoading: boolean;
  error: string | null;
  summary: HomeAssignedWorkSummary;
  onRetry: () => void;
  onOpenHomeworkIntent: (
    view: 'outstanding' | 'todo' | 'in_progress' | 'all',
    deadline?: 'due_today_or_overdue' | 'upcoming',
  ) => void;
}

/**
 * Assigned work module (HM-6, Q171, Q174b).
 * Desktop: borderless editorial strip directly on paper canvas with thin top/bottom hairline rules
 * and a single vertical divider (approved-1366x768.png).
 * Phone: warm-tinted split two-column bar (navigation-open-375.png).
 */
export const HomeAssignedWorkModule: React.FC<HomeAssignedWorkModuleProps> = ({
  isMobile = false,
  isLoading,
  error,
  summary,
  onRetry,
  onOpenHomeworkIntent,
}) => {
  const markVariant = isMobile ? 'underline' : 'ellipse';

  if (isLoading && summary.outstandingCount === 0) {
    return (
      <section className="student-home__section-editorial" aria-label="Assigned work" data-testid="home-assigned-work">
        <StudentMarkedHeading as="h2" marked markTone="lavender" variant={markVariant}>
          Assigned work
        </StudentMarkedHeading>
        <StudentSectionState kind="loading" title="Loading assigned work" rows={2} />
      </section>
    );
  }

  if (error && summary.outstandingCount === 0) {
    return (
      <section className="student-home__section-editorial" aria-label="Assigned work" data-testid="home-assigned-work">
        <StudentMarkedHeading as="h2" marked markTone="lavender" variant={markVariant}>
          Assigned work
        </StudentMarkedHeading>
        <StudentSectionState kind="error" message={error} onRetry={onRetry} />
      </section>
    );
  }

  return (
    <section className="student-home__section-editorial" aria-label="Assigned work" data-testid="home-assigned-work">
      <div className="student-home__section-head">
        <StudentMarkedHeading as="h2" marked markTone="lavender" variant={markVariant}>
          Assigned work
        </StudentMarkedHeading>
        {summary.outstandingCount > 0 && (
          <button
            type="button"
            className="student-home__quiet-link"
            onClick={() => onOpenHomeworkIntent('outstanding')}
            aria-label="View Homework"
          >
            {isMobile ? (
              <>Homework <span aria-hidden="true">›</span></>
            ) : (
              <>All <span aria-hidden="true">↗</span></>
            )}
          </button>
        )}
      </div>

      {summary.outstandingCount === 0 ? (
        <button
          type="button"
          className="student-home-caught-line"
          onClick={() => onOpenHomeworkIntent('all')}
          data-testid="home-assigned-caught-up"
        >
          <span>No homework due · View Homework</span>
          <span aria-hidden="true">›</span>
        </button>
      ) : (
        <div className="student-home-counts">
          <button
            type="button"
            className={`student-home-count-tile student-home-count-tile--due ${summary.dueTodayOrOverdueCount > 0 ? 'student-home-count-tile--has-due' : ''}`}
            onClick={() => onOpenHomeworkIntent('outstanding', 'due_today_or_overdue')}
            data-testid="home-assigned-due-tile"
          >
            <span className="student-home-count-tile__num student-home-count-tile__num--due">
              {summary.dueTodayOrOverdueCount}
            </span>
            <span className="student-home-count-tile__label">
              Due / overdue
            </span>
          </button>

          <button
            type="button"
            className="student-home-count-tile student-home-count-tile--upcoming"
            onClick={() => onOpenHomeworkIntent('outstanding', 'upcoming')}
            data-testid="home-assigned-upcoming-tile"
          >
            <span className="student-home-count-tile__num">{summary.upcomingCount}</span>
            <span className="student-home-count-tile__label">Upcoming</span>
          </button>
        </div>
      )}
    </section>
  );
};
