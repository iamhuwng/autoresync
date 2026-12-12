import { useState, type RefObject } from 'react';
import type { ReadingV2MobileUtilityPanel } from '../ReadingV2MobileUtilities';
import type { ReadingV2RuntimeAction } from '../readingV2Runtime.types';

interface ReadingV2RuntimeHeaderProps {
  readonly isMobile: boolean;
  readonly candidateLabel?: string;
  readonly testTitle?: string;
  readonly headerTimerLabel: string;
  readonly exactTimerLabel: string;
  readonly isTimerCountdownActive: boolean;
  readonly hideTimer: boolean;
  readonly isTimerWarning: boolean;
  readonly isTimerUrgent: boolean;
  readonly isTimerLow: boolean;
  readonly canSubmit: boolean;
  readonly manualSubmitDisabled: boolean;
  readonly answeredCount: number;
  readonly totalInteractions: number;
  readonly notesCount?: number;
  readonly isNotesOpen?: boolean;
  readonly isMobileOverflowOpen: boolean;
  readonly mobileOverflowButtonRef: RefObject<HTMLButtonElement | null>;
  readonly mobileMenuFirstItemRef: RefObject<HTMLButtonElement | null>;
  readonly notesButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly helpButtonRef: RefObject<HTMLButtonElement | null>;
  readonly optionsButtonRef: RefObject<HTMLButtonElement | null>;
  readonly exitButtonRef: RefObject<HTMLButtonElement | null>;
  readonly onOpenNotes?: () => void;
  readonly onOpenHelp: () => void;
  readonly onOpenOptions: () => void;
  readonly onOpenExit?: () => void;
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
  candidateLabel,
  testTitle,
  headerTimerLabel,
  exactTimerLabel,
  isTimerCountdownActive,
  hideTimer,
  isTimerWarning,
  isTimerUrgent,
  isTimerLow,
  canSubmit,
  manualSubmitDisabled,
  answeredCount,
  totalInteractions,
  notesCount = 0,
  isNotesOpen = false,
  isMobileOverflowOpen,
  mobileOverflowButtonRef,
  mobileMenuFirstItemRef,
  notesButtonRef,
  helpButtonRef,
  optionsButtonRef,
  exitButtonRef,
  onOpenNotes,
  onOpenHelp,
  onOpenOptions,
  onOpenExit,
  onOpenReviewSummary,
  onToggleMobileOverflow,
  onCloseMobileOverflow,
  onOpenMobileUtility,
  onAction,
}: ReadingV2RuntimeHeaderProps) {
  const [isTimerHovered, setIsTimerHovered] = useState(false);
  const [isTimerFocused, setIsTimerFocused] = useState(false);

  const revealExactTimer = isTimerHovered || isTimerFocused;
  const isTimerHidden = hideTimer && isTimerCountdownActive;
  const displayedTimerText = isTimerHidden
    ? 'Timer hidden'
    : revealExactTimer && isTimerCountdownActive
      ? exactTimerLabel
      : headerTimerLabel;
  const displayCandidate = candidateLabel?.trim() || 'Student';

  const timerProps = {
    'data-testid': 'reading-v2-timer',
    'data-low': isTimerLow ? 'true' : 'false',
    'data-warning': isTimerWarning ? 'true' : 'false',
    'data-urgent': isTimerUrgent ? 'true' : 'false',
    'data-hidden': isTimerHidden ? 'true' : 'false',
    tabIndex: isTimerCountdownActive && !isTimerHidden ? 0 : undefined,
    title: isTimerCountdownActive && !isTimerHidden ? `Exact time remaining: ${exactTimerLabel}` : undefined,
    'aria-label': isTimerHidden ? 'Timer hidden' : `Time remaining: ${displayedTimerText}`,
    onMouseEnter: () => setIsTimerHovered(true),
    onMouseLeave: () => setIsTimerHovered(false),
    onFocus: () => setIsTimerFocused(true),
    onBlur: () => setIsTimerFocused(false),
  };

  const exitButton = onOpenExit ? (
    <button
      ref={exitButtonRef}
      className="reading-v2-runtime__exit-button"
      type="button"
      aria-label="Exit Reading test"
      title="Exit Reading test"
      onClick={onOpenExit}
    >
      {isMobile ? (
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M5 5l10 10" />
          <path d="M15 5L5 15" />
        </svg>
      ) : (
        <span>Exit</span>
      )}
    </button>
  ) : null;

  if (isMobile) {
    return (
      <header className="reading-v2-runtime__mobile-header" aria-label="Student Reading runtime header">
        <div className="reading-v2-runtime__mobile-timer" {...timerProps}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 4v4l3 2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <span>{displayedTimerText}</span>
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
          {notesCount > 0 ? (
            <span
              className="reading-v2-runtime__mobile-overflow-dot"
              data-testid="reading-v2-mobile-notes-dot"
              aria-hidden="true"
            />
          ) : null}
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
            <p className="reading-v2-runtime__mobile-candidate">{displayCandidate}</p>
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
            {onOpenNotes ? (
              <button
                className="reading-v2-runtime__mobile-menu-action"
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseMobileOverflow();
                  onOpenNotes();
                }}
              >
                {notesCount > 0 ? `Notes (${notesCount})` : 'Notes'}
              </button>
            ) : null}
            <button
              className="reading-v2-runtime__mobile-menu-action"
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseMobileOverflow();
                onOpenOptions();
              }}
            >
              Options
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
            <button
              className="reading-v2-runtime__mobile-menu-action"
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseMobileOverflow();
                onOpenHelp();
              }}
            >
              Help
            </button>
            {!canSubmit ? <p>Submission is not available for this Reading V2 launch yet.</p> : null}
          </div>
        ) : null}
      </header>
    );
  }

  return (
    <header className="reading-v2-runtime__topbar" aria-label="Student Reading runtime header">
      <div className="reading-v2-runtime__brand">
        <strong>IELTS</strong>
        <p
          className="reading-v2-runtime__candidate"
          data-testid="reading-v2-candidate"
          title={`Test taker ID: ${displayCandidate}`}
          aria-label={`Test taker ID: ${displayCandidate}`}
          tabIndex={0}
        >
          Test taker ID: <strong>{displayCandidate}</strong>
        </p>
        {testTitle ? (
          <span className="reading-v2-runtime__brand-title" title={testTitle}>
            {testTitle}
          </span>
        ) : null}
      </div>

      <div className="reading-v2-runtime__test-meta">
        <div className="reading-v2-runtime__timer" {...timerProps}>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="6.75" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 4.25v4l2.75 1.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <span>{displayedTimerText}</span>
        </div>
      </div>

      <div className="reading-v2-runtime__desktop-header-status">
        {!canSubmit ? (
          <p className="reading-v2-runtime__status" role="status">
            Submission is not available for this Reading V2 launch yet.
          </p>
        ) : null}
        {onOpenNotes ? (
          <button
            ref={notesButtonRef}
            className="reading-v2-runtime__header-tool reading-v2-runtime__notes-trigger"
            type="button"
            aria-label={notesCount > 0 ? `Notes (${notesCount})` : 'Notes'}
            aria-pressed={isNotesOpen}
            onClick={onOpenNotes}
          >
            <span>Notes</span>
            {notesCount > 0 ? (
              <span className="reading-v2-runtime__notes-count-badge" data-testid="reading-v2-notes-count">
                {notesCount}
              </span>
            ) : null}
          </button>
        ) : null}
        <button
          ref={helpButtonRef}
          className="reading-v2-runtime__header-tool"
          type="button"
          aria-label="Help"
          onClick={onOpenHelp}
        >
          Help
        </button>
        <button
          ref={optionsButtonRef}
          className="reading-v2-runtime__header-tool"
          type="button"
          aria-label="Options"
          onClick={onOpenOptions}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
            <path d="M2.5 4h11" />
            <path d="M2.5 8h11" />
            <path d="M2.5 12h11" />
          </svg>
          <span>Options</span>
        </button>
        {exitButton}
      </div>
    </header>
  );
}
