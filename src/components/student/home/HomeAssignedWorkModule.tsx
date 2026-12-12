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
 * Presented as a tear-off "assignment ticket": a Due/overdue stub and an Upcoming stub
 * joined by a perforated separator with punched notches. Caught-up state collapses into a
 * single stamped "All clear" ticket.
 */
const ClockIcon: React.FC = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);

const CalendarIcon: React.FC = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4" y="5.5" width="16" height="14" rx="2" />
    <path d="M8 3.5v4M16 3.5v4M4 10h16" />
  </svg>
);

export const HomeAssignedWorkModule: React.FC<HomeAssignedWorkModuleProps> = ({
  isMobile = false,
  isLoading,
  error,
  summary,
  onRetry,
  onOpenHomeworkIntent,
}) => {
  const markVariant = isMobile ? 'underline' : 'ellipse';
  const hasDue = summary.dueTodayOrOverdueCount > 0;

  if (isLoading && summary.outstandingCount === 0) {
    return (
      <section className="student-home__section-editorial" aria-label="Assigned work" data-testid="home-assigned-work">
        <StudentMarkedHeading as="h2" marked markTone="honey" variant={markVariant}>
          Assigned work
        </StudentMarkedHeading>
        <StudentSectionState kind="loading" title="Loading assigned work" rows={2} />
      </section>
    );
  }

  if (error && summary.outstandingCount === 0) {
    return (
      <section className="student-home__section-editorial" aria-label="Assigned work" data-testid="home-assigned-work">
        <StudentMarkedHeading as="h2" marked markTone="honey" variant={markVariant}>
          Assigned work
        </StudentMarkedHeading>
        <StudentSectionState kind="error" message={error} onRetry={onRetry} />
      </section>
    );
  }

  return (
    <section className="student-home__section-editorial" aria-label="Assigned work" data-testid="home-assigned-work">
      <div className="student-home__section-head">
        <StudentMarkedHeading as="h2" marked markTone="honey" variant={markVariant}>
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
          className="student-home-ticket student-home-ticket--clear student-home-caught-line"
          onClick={() => onOpenHomeworkIntent('all')}
          data-testid="home-assigned-caught-up"
        >
          <span className="student-home-ticket__stamp" aria-hidden="true">All clear</span>
          <span className="student-home-ticket__clear-copy">No homework due · View Homework</span>
          <span className="student-home-ticket__go" aria-hidden="true">›</span>
        </button>
      ) : (
        <div className="student-home-ticket student-home-counts">
          <button
            type="button"
            className={`student-home-count-tile student-home-count-tile--due ${hasDue ? 'student-home-count-tile--has-due' : ''}`}
            onClick={() => onOpenHomeworkIntent('outstanding', 'due_today_or_overdue')}
            data-testid="home-assigned-due-tile"
          >
            <span className="student-home-count-tile__kicker">
              <ClockIcon />
              <span className="student-home-count-tile__label">Due / overdue</span>
            </span>
            <span className="student-home-count-tile__figure">
              <span className="student-home-count-tile__num student-home-count-tile__num--due">
                {summary.dueTodayOrOverdueCount}
              </span>
              <span className="student-home-count-tile__hint">
                {hasDue ? 'Start here' : 'Nothing late'}
              </span>
            </span>
          </button>

          <span className="student-home-ticket__perforation" aria-hidden="true" />

          <button
            type="button"
            className="student-home-count-tile student-home-count-tile--upcoming"
            onClick={() => onOpenHomeworkIntent('outstanding', 'upcoming')}
            data-testid="home-assigned-upcoming-tile"
          >
            <span className="student-home-count-tile__kicker">
              <CalendarIcon />
              <span className="student-home-count-tile__label">Upcoming</span>
            </span>
            <span className="student-home-count-tile__figure">
              <span className="student-home-count-tile__num">{summary.upcomingCount}</span>
              <span className="student-home-count-tile__hint">
                {summary.upcomingCount > 0 ? 'On the horizon' : 'None scheduled'}
              </span>
            </span>
          </button>
        </div>
      )}
    </section>
  );
};
