import React from 'react';

export interface StudentDesktopFloatingBarProps {
  minimized: boolean;
  onRestore: () => void;
  navOpen: boolean;
  onToggleNav: () => void;
  avatarOpen: boolean;
  onToggleAvatar: () => void;
  onOpenSearch: () => void;
  joinCode: string;
  onJoinCodeChange: (value: string) => void;
  onJoinClassSubmit: (event: React.FormEvent) => void;
  isJoiningClass: boolean;
  displayName?: string;
  avatarInitials: string;
  avatarSrc: string | null;
  desktopDate?: string;
  notificationSlot: React.ReactNode;
  navTriggerRef: React.RefObject<HTMLButtonElement | null>;
  avatarTriggerRef: React.RefObject<HTMLButtonElement | null>;
}

/**
 * Desktop floating top controls bar (SH-2, Q5, Q154).
 *
 * - Top-left: compact 2-row rounded-rectangle card (17px radius)
 *   Row 1: hamburger nav trigger | thin vertical divider | sage avatar + display name + chevron
 *   Row 2: full-width quiet inline "Enter class code" input with subtle right-aligned arrow submit
 * - Top-center: compact frosted sharp-text Search pill (~168px resting -> ~210px hover/focus, no Ctrl K)
 * - Top-right: shared Notification Bell slot (persistently mounted even when minimized)
 * - Downward scroll minimizes to a single reachable floating icon; click or scroll-up restores
 */
export const StudentDesktopFloatingBar: React.FC<StudentDesktopFloatingBarProps> = ({
  minimized,
  onRestore,
  navOpen,
  onToggleNav,
  avatarOpen,
  onToggleAvatar,
  onOpenSearch,
  joinCode,
  onJoinCodeChange,
  onJoinClassSubmit,
  isJoiningClass,
  displayName = 'Student',
  avatarInitials,
  avatarSrc,
  desktopDate,
  notificationSlot,
  navTriggerRef,
  avatarTriggerRef,
}) => {
  return (
    <header
      className={`student-desktop-bar ${minimized ? 'student-desktop-bar--minimized' : ''}`}
      data-testid="student-desktop-bar"
      data-minimized={minimized ? 'true' : 'false'}
    >
      <div className="student-desktop-bar__left">
        {minimized ? (
          <div className="student-desktop-minimized-inline" data-testid="student-desktop-bar-minimized">
            <div className="student-float-pill student-float-pill--compact">
              <button
                type="button"
                className="student-icon-btn"
                onClick={onRestore}
                onFocus={onRestore}
                aria-label="Expand navigation"
                title="Expand navigation"
              >
                <svg
                  width="19"
                  height="19"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.65"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
            </div>
          </div>
        ) : (
          <div className="student-float-card">
            <button
              ref={navTriggerRef}
              type="button"
              className="student-float-card__nav-btn"
              onClick={onToggleNav}
              aria-label="Open navigation"
              aria-expanded={navOpen}
              aria-haspopup="menu"
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.65"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>

            <span className="student-float-card__split" aria-hidden="true" />

            <button
              ref={avatarTriggerRef}
              type="button"
              className="student-float-card__identity"
              onClick={onToggleAvatar}
              aria-label="Account menu"
              aria-expanded={avatarOpen}
              aria-haspopup="menu"
            >
              <span className="student-avatar-chip" aria-hidden="true">
                {avatarSrc ? <img src={avatarSrc} alt="" /> : avatarInitials}
              </span>
              <span className="student-float-card__name">{displayName}</span>
              <svg
                className="student-float-card__chevron"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m7 10 5 5 5-5" />
              </svg>
            </button>

            <form
              className="student-inline-join"
              onSubmit={onJoinClassSubmit}
              aria-label="Join a class"
            >
              <input
                type="text"
                className="student-inline-join__input"
                value={joinCode}
                onChange={(event) => onJoinCodeChange(event.target.value)}
                placeholder="Enter class code"
                aria-label="Class code"
                autoComplete="off"
                disabled={isJoiningClass}
              />
              <button
                type="submit"
                className="student-inline-join__submit"
                disabled={isJoiningClass || !joinCode.trim()}
                aria-label="Join class"
                title="Join class"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12h14m-6-6 6 6-6 6" />
                </svg>
              </button>
            </form>
          </div>
        )}
      </div>

        <div className="student-desktop-bar__center">
          <button
            type="button"
            className="student-search-pill"
            onClick={onOpenSearch}
            aria-label="Search workspace"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="m16 16 4 4" />
            </svg>
            <span>Search</span>
          </button>
        </div>

        <div className="student-desktop-bar__right">
          {desktopDate && (
            <p className="student-desktop-bar__date" data-testid="student-desktop-bar-date">
              {desktopDate}
            </p>
          )}
          <div className="student-float-pill student-float-pill--bell">{notificationSlot}</div>
        </div>
      </header>
  );
};
