import type { RefObject } from 'react';
import type { ReadingV2MobileUtilityPanel } from '../ReadingV2MobileUtilities';
import type { ReadingV2RuntimeAction } from '../readingV2Runtime.types';

interface ReadingV2RuntimeHeaderProps {
  readonly isMobile: boolean;
  readonly headerTimerLabel: string;
  readonly isTimerLow: boolean;
  readonly canSubmit: boolean;
  readonly manualSubmitDisabled: boolean;
  readonly answeredCount: number;
  readonly totalInteractions: number;
  readonly isMobileOverflowOpen: boolean;
  readonly mobileOverflowButtonRef: RefObject<HTMLButtonElement | null>;
  readonly mobileMenuFirstItemRef: RefObject<HTMLButtonElement | null>;
  readonly onExit?: () => void;
  readonly onOpenReviewSummary: () => void;
  readonly onToggleMobileOverflow: () => void;
  readonly onCloseMobileOverflow: () => void;
  readonly onOpenMobileUtility: (panel: ReadingV2MobileUtilityPanel) => void;
  readonly onAction?: (
    action: ReadingV2RuntimeAction,
    metadata?: Readonly<Record<string, unknown>>,
  ) => void;
}

export function ReadingV2RuntimeHeader({
  isMobile,
  headerTimerLabel,
  isTimerLow,
  canSubmit,
  manualSubmitDisabled,
  answeredCount,
  totalInteractions,
  isMobileOverflowOpen,
  mobileOverflowButtonRef,
  mobileMenuFirstItemRef,
  onExit,
  onOpenReviewSummary,
  onToggleMobileOverflow,
  onCloseMobileOverflow,
  onOpenMobileUtility,
  onAction,
}: ReadingV2RuntimeHeaderProps) {
  const exitButton = onExit ? (
    <button
      className="reading-v2-runtime__exit-button"
      type="button"
      aria-label="Exit Reading test"
      title="Exit Reading test"
      onClick={onExit}
    >
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M5 5l10 10" />
        <path d="M15 5L5 15" />
      </svg>
    </button>
  ) : null;

  return (
    <>
      {isMobile ? (
        <header className="reading-v2-runtime__mobile-header" aria-label="Student Reading runtime header">
          <div
            className="reading-v2-runtime__mobile-timer"
            data-low={isTimerLow ? 'true' : 'false'}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
              <path d="M8 4v4l3 2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <span>{headerTimerLabel}</span>
          </div>
          <button
            className="reading-v2-runtime__mobile-submit"
            type="button"
            aria-label="Submit"
            disabled={!canSubmit || manualSubmitDisabled}
            onClick={onOpenReviewSummary}
          >
            Submit
          </button>
          <button
            ref={mobileOverflowButtonRef}
            className="reading-v2-runtime__mobile-overflow"
            type="button"
            aria-label="More options"
            aria-expanded={isMobileOverflowOpen}
            onClick={onToggleMobileOverflow}
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <circle cx="10" cy="4" r="1.5" />
              <circle cx="10" cy="10" r="1.5" />
              <circle cx="10" cy="16" r="1.5" />
            </svg>
          </button>
          {exitButton}
          {isMobileOverflowOpen ? (
            <div
              className="reading-v2-runtime__mobile-menu"
              role="menu"
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  onCloseMobileOverflow();
                  onAction?.('closeOverflowMenu', undefined);
                  mobileOverflowButtonRef.current?.focus();
                }
              }}
            >
              <p>{answeredCount} of {totalInteractions} answered</p>
              <button
                ref={mobileMenuFirstItemRef}
                className="reading-v2-runtime__mobile-menu-action"
                type="button"
                role="menuitem"
                onClick={onOpenReviewSummary}
              >
                Review answers
              </button>
              <button
                className="reading-v2-runtime__mobile-menu-action"
                type="button"
                role="menuitem"
                onClick={() => onOpenMobileUtility('text-size')}
              >
                Text size
              </button>
              <button
                className="reading-v2-runtime__mobile-menu-action"
                type="button"
                role="menuitem"
                onClick={() => onOpenMobileUtility('instructions')}
              >
                Instructions
              </button>
              {!canSubmit ? <p>Submission is not available for this Reading V2 launch yet.</p> : null}
            </div>
          ) : null}
        </header>
      ) : (
        <header className="reading-v2-runtime__topbar" aria-label="Student Reading runtime header">
          <div className="reading-v2-runtime__brand">
            <strong>IELTS</strong>
            <span aria-hidden="true" className="reading-v2-runtime__brand-divider" />
            <span>Reading Test</span>
          </div>
          <div className="reading-v2-runtime__test-meta">
            <p>
              Test taker ID: <strong>Student</strong>
            </p>
            <div
              className="reading-v2-runtime__timer"
              data-low={isTimerLow ? 'true' : 'false'}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
                <path d="M8 4v4l3 2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              <span>{headerTimerLabel}</span>
            </div>
          </div>
          <div className="reading-v2-runtime__desktop-header-status">
            {!canSubmit ? (
              <p className="reading-v2-runtime__status" role="status">Submission is not available for this Reading V2 launch yet.</p>
            ) : null}
            {exitButton}
          </div>
        </header>
      )}
    </>
  );
}
