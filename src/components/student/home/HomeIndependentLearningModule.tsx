import React, { useState } from 'react';
import { StudentMarkedHeading } from '../ui';
import type { HomeUnfinishedActivity } from './homeSelectors';

export interface HomeIndependentLearningModuleProps {
  isMobile?: boolean;
  activities: HomeUnfinishedActivity[];
  error?: string | null;
  onRetry?: () => void;
  onResumeActivity: (activity: HomeUnfinishedActivity) => void;
  onOpenLibrary: () => void;
}

const RING_CIRCUMFERENCE = 131.95; // 2 * PI * 21

/**
 * Independent learning module (HM-7, Q42, Q46, Round 13).
 * Rendered as a closed "book" panel: a stitched sage spine on the left, stacked
 * page-edge lines on the right, a circular progress ring tile for the active
 * session, a compact manual switcher (`< • • • > 1/N`), and an `Explore Library`
 * call to action. Empty state shows a small illustrated shelf.
 */
export const HomeIndependentLearningModule: React.FC<HomeIndependentLearningModuleProps> = ({
  isMobile = false,
  activities,
  error = null,
  onRetry,
  onResumeActivity,
  onOpenLibrary,
}) => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const safeIndex = activities.length > 0 ? Math.min(selectedIndex, activities.length - 1) : 0;
  const active = activities[safeIndex] ?? null;
  const markVariant = isMobile ? 'underline' : 'ellipse';

  const hasKnownPercent = typeof active?.percentComplete === 'number';
  const percent = hasKnownPercent
    ? Math.max(0, Math.min(100, Math.round(active.percentComplete as number)))
    : null;
  const strokeDash = percent !== null
    ? `${((percent / 100) * RING_CIRCUMFERENCE).toFixed(2)} ${RING_CIRCUMFERENCE}`
    : undefined;

  return (
    <section
      className="student-home__section-editorial"
      aria-label="Independent learning"
      data-testid="home-independent-learning"
    >
      <div className="student-home__section-head">
        <StudentMarkedHeading as="h2" marked markTone="sage" variant={markVariant}>
          Independent learning
        </StudentMarkedHeading>
        <button
          type="button"
          className="student-home__quiet-link"
          onClick={onOpenLibrary}
          aria-label="Browse Library"
        >
          Library <span aria-hidden="true">{isMobile ? '›' : '↗'}</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '8px 12px',
            marginBottom: 10,
            borderRadius: 10,
            background: '#FBF3EE',
            border: '1px solid #E5CFC3',
            fontSize: '0.82rem',
            color: '#6E3524',
          }}
        >
          <span>{error}</span>
          {onRetry && (
            <button
              type="button"
              className="student-home__quiet-link"
              onClick={onRetry}
            >
              Retry
            </button>
          )}
        </div>
      )}

      <div className="student-home-shelf">
      <span className="student-home-shelf__spine" aria-hidden="true" />
      {!active ? (
        <div className="student-home-independent__empty">
          <span className="student-home-shelf__books" aria-hidden="true">
            <svg width="58" height="46" viewBox="0 0 58 46" fill="none">
              <rect x="4" y="8" width="9" height="36" rx="1.5" fill="#DCE5D5" stroke="#6C8464" strokeWidth="1.3" />
              <rect x="15" y="4" width="8" height="40" rx="1.5" fill="#F3E7DD" stroke="#9A6C4F" strokeWidth="1.3" />
              <path d="M17.5 10h3M17.5 13h3" stroke="#9A6C4F" strokeWidth="1.1" strokeLinecap="round" />
              <rect x="25" y="12" width="9" height="32" rx="1.5" fill="#EAE6F3" stroke="#7A6F8E" strokeWidth="1.3" />
              <rect x="38" y="9" width="9" height="36" rx="1.5" transform="rotate(14 38 9)" fill="#F3ECDC" stroke="#8E7440" strokeWidth="1.3" />
              <path d="M2 45h54" stroke="#858074" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          </span>
          <p className="student-home__empty-inline">
            No unfinished self-study sessions saved.
          </p>
          <button
            type="button"
            className="student-home-library-entry"
            onClick={onOpenLibrary}
            data-testid="home-open-library-btn"
          >
            <span className="student-home-library-entry__icon" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 6v14M12 6c-3-3-6-3-9-1v14c3-2 6-2 9 1 3-3 6-3 9-1V5c-3-2-6-2-9 1z" />
              </svg>
            </span>
            <span>Explore Library</span>
            <span className="student-home-library-entry__arrow" aria-hidden="true">↗</span>
          </button>
        </div>
      ) : (
        <div className="student-home-independent__stack">
          <button
            type="button"
            className="student-home-resume-tile"
            onClick={() => onResumeActivity(active)}
            data-testid="home-resume-activity-btn"
          >
            <span className="student-home-resume-tile__medallion">
              <svg className="student-home-resume-tile__ring" viewBox="0 0 52 52" aria-hidden="true">
                <circle
                  cx="26"
                  cy="26"
                  r="21"
                  fill="none"
                  stroke="#D9DED0"
                  strokeWidth="3.2"
                  strokeDasharray={!hasKnownPercent ? '5 4' : undefined}
                />
                {hasKnownPercent && strokeDash && (
                  <circle
                    cx="26"
                    cy="26"
                    r="21"
                    fill="none"
                    stroke="#79936B"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeDasharray={strokeDash}
                    transform="rotate(-90 26 26)"
                  />
                )}
                {isMobile && hasKnownPercent && percent !== null ? (
                  <text x="26" y="30" fontSize="11" fontWeight="600" fill="#4C6547" textAnchor="middle">
                    {percent}%
                  </text>
                ) : (
                  <path
                    d="M19 26v-3a7 7 0 0 1 14 0v3M19 24h3v8h-3a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2zm14 0h-3v8h3a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2z"
                    fill="none"
                    stroke="#65815A"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                )}
              </svg>
              {!isMobile && (
                <span className="student-home-resume-tile__ring-label">
                  {active.progressLabel}
                </span>
              )}
            </span>

            <span className="student-home-resume-tile__body">
              <span className="student-home-resume-tile__kicker">In progress</span>
              <span className="student-home-resume-tile__title">{active.title}</span>
              <span className="student-home-resume-tile__action">
                {isMobile ? active.progressLabel : 'Resume practice →'}
              </span>
            </span>

            <span className="student-home-resume-tile__chev" aria-hidden="true">›</span>
          </button>

          {activities.length > 1 && (
            <div
              className="student-home-resume-switcher"
              role="group"
              aria-label="Switch unfinished activity"
              data-testid="home-independent-switcher"
            >
              <button
                type="button"
                className="student-home-resume-switcher__step"
                aria-label="Previous unfinished activity"
                onClick={() =>
                  setSelectedIndex((prev) => (prev - 1 + activities.length) % activities.length)
                }
              >
                ‹
              </button>
              {activities.map((item, idx) => (
                <button
                  key={item.materialId}
                  type="button"
                  className={`student-home-resume-switcher__dot ${idx === safeIndex ? 'student-home-resume-switcher__dot--active' : ''}`}
                  aria-label={`Show ${item.title}`}
                  aria-pressed={idx === safeIndex}
                  onClick={() => setSelectedIndex(idx)}
                >
                  <span aria-hidden="true" />
                </button>
              ))}
              <button
                type="button"
                className="student-home-resume-switcher__step"
                aria-label="Next unfinished activity"
                onClick={() => setSelectedIndex((prev) => (prev + 1) % activities.length)}
              >
                ›
              </button>
              <span className="student-home-resume-switcher__pos">
                {safeIndex + 1}/{activities.length}
              </span>
            </div>
          )}

          {!isMobile && (
            <button
              type="button"
              className="student-home-library-entry"
              onClick={onOpenLibrary}
            >
              <span className="student-home-library-entry__icon" aria-hidden="true">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 6v14M12 6c-3-3-6-3-9-1v14c3-2 6-2 9 1 3-3 6-3 9-1V5c-3-2-6-2-9 1z" />
                </svg>
              </span>
              <span>Explore Library</span>
              <span className="student-home-library-entry__arrow" aria-hidden="true">↗</span>
            </button>
          )}
        </div>
      )}
      </div>
    </section>
  );
};
