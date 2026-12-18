import React, { useEffect, useRef } from 'react';
import type { RouteName } from '../../../constants/routes';
import { AppLink, isPlainLeftClick } from '../../navigation/AppLink';
import { buildIntentionalHomeVisitState } from '../../../routes/studentHomeVisitState';

export interface StudentMobileChromeProps {
  dockOpen: boolean;
  onToggleDock: () => void;
  onCloseDock: () => void;
  onOpenSearch: () => void;
  onOpenAvatar: () => void;
  onOpenMore: () => void;
  onTrackRouteJump: (route: RouteName) => void;
  currentPath: string;
  unreadCount: number;
  avatarInitials: string;
  avatarSrc: string | null;
  formattedDate: string;
  hamburgerTriggerRef: React.RefObject<HTMLButtonElement | null>;
  avatarTriggerRef: React.RefObject<HTMLButtonElement | null>;
}

const DOCK_INACTIVITY_MS = 5000;
const DOCK_SCROLL_DISMISS_PX = 24;

/**
 * Compact phone header & temporary bottom navigation dock (SH-3, SH-4, SH-5).
 *
 * - Header: top-left bordered rounded-square hamburger (sage wash when open),
 *   editorial wordmark & formatted date, top-right bordered rounded-square Search
 *   & circular sage Avatar (with unread dot). Strictly NO third header icon.
 * - Temporary bottom dock: Home, Homework, Library, Records, More with crisp line SVG icons above labels.
 *   Never permanently docked, never shifts content, fades after ~5s inactivity (pausing on focus),
 *   dismisses on vertical scroll >= 24px, destination selection, hamburger toggle, or Escape;
 *   `inert` when closed.
 */
export const StudentMobileChrome: React.FC<StudentMobileChromeProps> = ({
  dockOpen,
  onToggleDock,
  onCloseDock,
  onOpenSearch,
  onOpenAvatar,
  onOpenMore,
  onTrackRouteJump,
  currentPath,
  unreadCount,
  avatarInitials,
  avatarSrc,
  formattedDate,
  hamburgerTriggerRef,
  avatarTriggerRef,
}) => {
  const dockRef = useRef<HTMLElement>(null);
  const focusInsideDockRef = useRef(false);
  const inactivityTimerRef = useRef<number | null>(null);
  const openScrollYRef = useRef(0);

  // Enforce `inert` when dock is closed so closed links are unreachable (SH-5)
  useEffect(() => {
    const el = dockRef.current as (HTMLElement & { inert?: boolean }) | null;
    if (!el) return;
    if (!dockOpen && document.activeElement instanceof HTMLElement && el.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    el.inert = !dockOpen;
    if (!dockOpen) {
      el.setAttribute('inert', '');
    } else {
      el.removeAttribute('inert');
    }
  }, [dockOpen]);

  // Inactivity timer (~5s, pausing while keyboard focus is inside dock)
  useEffect(() => {
    const clearTimer = () => {
      if (inactivityTimerRef.current !== null) {
        window.clearTimeout(inactivityTimerRef.current);
        inactivityTimerRef.current = null;
      }
    };

    if (!dockOpen) {
      clearTimer();
      focusInsideDockRef.current = false;
      return;
    }

    const scheduleClose = () => {
      clearTimer();
      if (focusInsideDockRef.current) return;
      inactivityTimerRef.current = window.setTimeout(() => {
        onCloseDock();
      }, DOCK_INACTIVITY_MS);
    };

    scheduleClose();

    return () => {
      clearTimer();
    };
  }, [dockOpen, onCloseDock]);

  // Dismiss on vertical scroll >= 24px or Escape (SH-5)
  useEffect(() => {
    if (!dockOpen) return;

    openScrollYRef.current = typeof window !== 'undefined' ? window.scrollY : 0;

    const handleScroll = () => {
      const delta = Math.abs(window.scrollY - openScrollYRef.current);
      if (delta >= DOCK_SCROLL_DISMISS_PX) {
        const activeInsideDock =
          focusInsideDockRef.current ||
          (document.activeElement instanceof Node && Boolean(dockRef.current?.contains(document.activeElement)));
        if (activeInsideDock) {
          return;
        }
        onCloseDock();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const activeInsideDock =
          document.activeElement instanceof Node && Boolean(dockRef.current?.contains(document.activeElement));
        onCloseDock();
        if (activeInsideDock && hamburgerTriggerRef.current?.isConnected) {
          hamburgerTriggerRef.current.focus();
        }
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('scroll', handleScroll);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [dockOpen, onCloseDock, hamburgerTriggerRef]);

  const handleDockFocus = () => {
    focusInsideDockRef.current = true;
    if (inactivityTimerRef.current !== null) {
      window.clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }
  };

  const handleDockBlur = (event: React.FocusEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return;
    }
    focusInsideDockRef.current = false;
    if (dockOpen) {
      inactivityTimerRef.current = window.setTimeout(() => {
        onCloseDock();
      }, DOCK_INACTIVITY_MS);
    }
  };

  const handleDockLinkClick = (
    event: React.MouseEvent<HTMLAnchorElement>,
    route: RouteName,
  ) => {
    if (!isPlainLeftClick(event)) return;
    onCloseDock();
    onTrackRouteJump(route);
  };

  const isHome = currentPath === '/student' || currentPath === '/student/dashboard';
  const isHomework = currentPath.startsWith('/student/homework');
  const isLibrary = currentPath.startsWith('/student/library');
  const isRecords = currentPath.startsWith('/student/academic-record');

  return (
    <>
      <header className="student-mobile-header" data-testid="student-mobile-header">
        <button
          ref={hamburgerTriggerRef}
          type="button"
          className={`student-mobile-trigger ${dockOpen ? 'student-mobile-trigger--open' : ''}`}
          onClick={onToggleDock}
          aria-label="Toggle navigation"
          aria-expanded={dockOpen}
          aria-controls="student-mobile-dock"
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
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>

        <div className="student-mobile-header__brand">
          <span className="student-mobile-header__wordmark">LuyenTap</span>
          <span className="student-mobile-header__date">{formattedDate}</span>
        </div>

        <div className="student-mobile-header__actions">
          <button
            type="button"
            className="student-mobile-trigger"
            onClick={onOpenSearch}
            aria-label="Search workspace"
          >
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="m16 16 4 4" />
            </svg>
          </button>

          <button
            ref={avatarTriggerRef}
            type="button"
            className="student-mobile-avatar-btn"
            onClick={onOpenAvatar}
            aria-label={unreadCount > 0 ? `Account menu (${unreadCount} unread notifications)` : 'Account menu'}
          >
            <span className="student-mobile-avatar-btn__inner" aria-hidden="true">
              {avatarSrc ? <img src={avatarSrc} alt="" /> : avatarInitials}
            </span>
            {unreadCount > 0 && (
              <span
                className="student-avatar-unread-dot"
                data-testid="student-avatar-unread-dot"
                aria-hidden="true"
              />
            )}
          </button>
        </div>
      </header>

      <nav
        id="student-mobile-dock"
        ref={dockRef}
        aria-label="Student navigation"
        aria-hidden={!dockOpen}
        data-testid="student-mobile-dock"
        className={`student-mobile-dock ${dockOpen ? 'student-mobile-dock--open' : ''}`}
        onFocus={handleDockFocus}
        onBlur={handleDockBlur}
      >
        <AppLink
          to="STUDENT_DASHBOARD"
          state={buildIntentionalHomeVisitState()}
          className={`student-mobile-dock__btn ${isHome ? 'student-mobile-dock__btn--active' : ''}`}
          aria-current={isHome ? 'page' : undefined}
          onClick={(event) => handleDockLinkClick(event, 'STUDENT_DASHBOARD')}
        >
          <svg
            className="student-mobile-dock__icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z" />
          </svg>
          <span>Home</span>
        </AppLink>

        <AppLink
          to="STUDENT_HOMEWORK"
          className={`student-mobile-dock__btn ${isHomework ? 'student-mobile-dock__btn--active' : ''}`}
          aria-current={isHomework ? 'page' : undefined}
          onClick={(event) => handleDockLinkClick(event, 'STUDENT_HOMEWORK')}
        >
          <svg
            className="student-mobile-dock__icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="5" y="4" width="14" height="16" rx="2" />
            <path d="M9 8h6M9 12h6M9 16h3" />
          </svg>
          <span>Homework</span>
        </AppLink>

        <AppLink
          to="STUDENT_LIBRARY"
          className={`student-mobile-dock__btn ${isLibrary ? 'student-mobile-dock__btn--active' : ''}`}
          aria-current={isLibrary ? 'page' : undefined}
          onClick={(event) => handleDockLinkClick(event, 'STUDENT_LIBRARY')}
        >
          <svg
            className="student-mobile-dock__icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 5h3v14H5zM10 5h3v14h-3zM15.5 5.5 18.5 5l2.5 13.5-3 .5z" />
          </svg>
          <span>Library</span>
        </AppLink>

        <AppLink
          to="STUDENT_ACADEMIC_RECORD"
          className={`student-mobile-dock__btn ${isRecords ? 'student-mobile-dock__btn--active' : ''}`}
          aria-current={isRecords ? 'page' : undefined}
          onClick={(event) => handleDockLinkClick(event, 'STUDENT_ACADEMIC_RECORD')}
        >
          <svg
            className="student-mobile-dock__icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 19h16M5 5v14M8 14l3.5-3.5 3 2.5L19 8" />
          </svg>
          <span>Records</span>
        </AppLink>

        <button
          type="button"
          className="student-mobile-dock__btn"
          onClick={() => {
            onCloseDock();
            onOpenMore();
          }}
        >
          <svg
            className="student-mobile-dock__icon"
            viewBox="0 0 24 24"
            fill="currentColor"
            stroke="none"
            aria-hidden="true"
          >
            <circle cx="6" cy="12" r="1.6" />
            <circle cx="12" cy="12" r="1.6" />
            <circle cx="18" cy="12" r="1.6" />
          </svg>
          <span>More</span>
        </button>
      </nav>
    </>
  );
};
