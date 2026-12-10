import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StudentOverlaySurface } from '../../student/ui';
import { GlobalSearchOverlay } from '../../student/GlobalSearchOverlay';
import type { RouteName, RouteParams } from '../../../constants/routes';
import type { NavigationOptions } from '../../../types/navigation.types';
import type { ClassSummary } from '../../../types/class.types';
import type { StudentHomeworkItem } from '../../../hooks/useHomeworkSubmission';
import type { StudentShellLiveSession } from '../../../hooks/useStudentShellData';

export interface StudentShellOverlaysProps {
  isMobile: boolean;
  studentId: string;
  currentPath: string;
  navOpen: boolean;
  onCloseNav: () => void;
  avatarOpen: boolean;
  onCloseAvatar: () => void;
  moreOpen: boolean;
  onCloseMore: () => void;
  searchOpen: boolean;
  onCloseSearch: () => void;
  enrolledClasses: ClassSummary[];
  classLiveSessions: StudentShellLiveSession[];
  homeworkItems: StudentHomeworkItem[];
  homeworkReleaseReady?: boolean;
  unreadCount: number;
  joinCode: string;
  onJoinCodeChange: (value: string) => void;
  onJoinClassSubmit: (event: React.FormEvent) => void;
  isJoiningClass: boolean;
  onNavigateRoute: (route: RouteName, params?: RouteParams, options?: NavigationOptions) => void;
  onJoinLiveSession: (session: StudentShellLiveSession) => void;
  onOpenNotifications: () => void;
  onSignOut: () => void;
  navTriggerRef: React.RefObject<HTMLButtonElement | null>;
  mobileMenuTriggerRef: React.RefObject<HTMLButtonElement | null>;
  avatarTriggerRef: React.RefObject<HTMLButtonElement | null>;
}

const DESKTOP_NAV_WIDTH = 256;
const DESKTOP_POPOVER_GAP = 10;
const DESKTOP_CLASSES_FLYOUT_SELECTORS = ['[data-testid="student-desktop-classes-flyout"]'] as const;
const DESKTOP_NAV_OVERLAY_SELECTORS = ['[data-testid="student-desktop-nav-overlay"]'] as const;

const DESKTOP_NAV_ITEMS: Array<{ label: string; route: RouteName; matchPrefix: string }> = [
  { label: 'Home', route: 'STUDENT_DASHBOARD', matchPrefix: '/student/dashboard' },
  { label: 'Homework', route: 'STUDENT_HOMEWORK', matchPrefix: '/student/homework' },
  { label: 'Library', route: 'STUDENT_LIBRARY', matchPrefix: '/student/library' },
  { label: 'Academic Record', route: 'STUDENT_ACADEMIC_RECORD', matchPrefix: '/student/academic-record' },
  { label: 'Agenda', route: 'STUDENT_AGENDA', matchPrefix: '/student/agenda' },
  { label: 'Courses', route: 'STUDENT_COURSES', matchPrefix: '/student/courses' },
];

export const StudentShellOverlays: React.FC<StudentShellOverlaysProps> = ({
  isMobile,
  studentId,
  currentPath,
  navOpen,
  onCloseNav,
  avatarOpen,
  onCloseAvatar,
  moreOpen,
  onCloseMore,
  searchOpen,
  onCloseSearch,
  enrolledClasses,
  classLiveSessions,
  homeworkItems,
  homeworkReleaseReady = true,
  unreadCount,
  joinCode,
  onJoinCodeChange,
  onJoinClassSubmit,
  isJoiningClass,
  onNavigateRoute,
  onJoinLiveSession,
  onOpenNotifications,
  onSignOut,
  navTriggerRef,
  mobileMenuTriggerRef,
  avatarTriggerRef,
}) => {
  const [desktopClassesOpen, setDesktopClassesOpen] = useState(false);
  const [mobileClassesOpen, setMobileClassesOpen] = useState(false);
  // Measured from the floating control card so the nav popover always sits just below it
  // (the card grows/shrinks with its join-code row) and the Classes flyout cascades from the
  // nav panel's top-right edge, instead of using hard-coded pixel offsets.
  const [desktopAnchor, setDesktopAnchor] = useState({ top: 118, left: 30 });

  const desktopClassesBtnRef = useRef<HTMLButtonElement | null>(null);
  const mobileClassesBtnRef = useRef<HTMLButtonElement | null>(null);
  const mobileClassesBackBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevMobileClassesOpenRef = useRef(false);

  useEffect(() => {
    if (!navOpen) {
      setDesktopClassesOpen(false);
    }
  }, [navOpen]);

  useLayoutEffect(() => {
    if (!navOpen) return;
    const measure = () => {
      const trigger = navTriggerRef.current;
      const card = trigger?.closest('.student-float-card') ?? trigger;
      if (!card) return;
      const cardRect = card.getBoundingClientRect();
      const navTop = Math.round(cardRect.bottom + DESKTOP_POPOVER_GAP);
      const navLeft = Math.round(cardRect.left);
      setDesktopAnchor((prev) => (prev.top === navTop && prev.left === navLeft ? prev : { top: navTop, left: navLeft }));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [navOpen, navTriggerRef]);

  useEffect(() => {
    if (!moreOpen) {
      setMobileClassesOpen(false);
      prevMobileClassesOpenRef.current = false;
    }
  }, [moreOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const prev = prevMobileClassesOpenRef.current;
    prevMobileClassesOpenRef.current = mobileClassesOpen;
    if (prev === mobileClassesOpen) return;
    if (mobileClassesOpen) {
      mobileClassesBackBtnRef.current?.focus();
    } else {
      mobileClassesBtnRef.current?.focus();
    }
  }, [mobileClassesOpen, moreOpen]);

  const liveClassIds = useMemo(
    () => new Set(classLiveSessions.map((session) => session.classId).filter(Boolean)),
    [classLiveSessions],
  );

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'),
    );
    if (items.length === 0) return;
    event.preventDefault();
    const currentIndex = items.findIndex((el) => el === document.activeElement);
    let nextIndex = 0;
    if (event.key === 'ArrowDown') {
      nextIndex = currentIndex >= 0 ? (currentIndex + 1) % items.length : 0;
    } else if (event.key === 'ArrowUp') {
      nextIndex = currentIndex > 0 ? currentIndex - 1 : items.length - 1;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = items.length - 1;
    }
    items[nextIndex]?.focus();
  };

  return (
    <>
      {/* Desktop Navigation Overlay */}
      {!isMobile && (
        <>
          <StudentOverlaySurface
            open={navOpen}
            onClose={onCloseNav}
            variant="popover"
            ariaLabel="Navigation"
            returnFocusTo={navTriggerRef}
            ignoreOutsideSelectors={DESKTOP_CLASSES_FLYOUT_SELECTORS}
            testId="student-desktop-nav-overlay"
            surfaceStyle={{
              position: 'fixed',
              top: desktopAnchor.top,
              left: desktopAnchor.left,
              width: DESKTOP_NAV_WIDTH,
              maxHeight: `calc(100dvh - ${desktopAnchor.top}px - 12px)`,
            }}
          >
            <div className="student-menu-list" role="menu" onKeyDown={handleMenuKeyDown}>
              {DESKTOP_NAV_ITEMS.map((item) => {
                const isActive =
                  item.route === 'STUDENT_DASHBOARD'
                    ? currentPath === '/student' || currentPath === '/student/dashboard'
                    : currentPath.startsWith(item.matchPrefix);
                return (
                  <button
                    key={item.route}
                    type="button"
                    role="menuitem"
                    className={`student-menu-row ${isActive ? 'student-menu-row--active' : ''}`}
                    onClick={() => {
                      setDesktopClassesOpen(false);
                      onCloseNav();
                      onNavigateRoute(item.route);
                    }}
                  >
                    <span>{item.label}</span>
                  </button>
                );
              })}

              {enrolledClasses.length > 0 && (
                <>
                  <div className="student-menu-divider" role="separator" />
                  <button
                    ref={desktopClassesBtnRef}
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={desktopClassesOpen}
                    aria-controls="student-desktop-classes-menu"
                    className={`student-menu-row ${desktopClassesOpen || currentPath.startsWith('/student/classes/') ? 'student-menu-row--active' : ''}`}
                    onClick={() => setDesktopClassesOpen((prev) => !prev)}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowRight') {
                        event.preventDefault();
                        setDesktopClassesOpen(true);
                      }
                    }}
                    data-testid="student-desktop-nav-classes-btn"
                  >
                    <span>Classes</span>
                    <span className="student-menu-row__trailing">
                      <span className="student-menu-count">{enrolledClasses.length}</span>
                      <span className="student-menu-chev" aria-hidden="true">›</span>
                    </span>
                  </button>
                </>
              )}

              {classLiveSessions.length > 0 && (
                <>
                  <div className="student-menu-divider" role="separator" />
                  <div className="student-menu-section-label">Live Now</div>
                  {classLiveSessions.map((session) => (
                    <button
                      key={session.code}
                      type="button"
                      role="menuitem"
                      className="student-menu-row student-menu-row--active"
                      onClick={() => {
                        setDesktopClassesOpen(false);
                        onCloseNav();
                        onJoinLiveSession(session);
                      }}
                    >
                      <span className="student-menu-row__label">{session.title}</span>
                      <span className="student-menu-badge">Join</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          </StudentOverlaySurface>

          {/* Secondary cascading Classes popover opening cleanly to the right */}
          {enrolledClasses.length > 0 && (
            <StudentOverlaySurface
              open={navOpen && desktopClassesOpen}
              onClose={() => setDesktopClassesOpen(false)}
              variant="popover"
              title="Classes"
              ariaLabel="Classes"
              returnFocusTo={desktopClassesBtnRef}
              ignoreOutsideSelectors={DESKTOP_NAV_OVERLAY_SELECTORS}
              testId="student-desktop-classes-flyout"
              surfaceStyle={{
                position: 'fixed',
                top: desktopAnchor.top,
                left: desktopAnchor.left + DESKTOP_NAV_WIDTH + DESKTOP_POPOVER_GAP,
                width: `min(296px, calc(100vw - ${desktopAnchor.left + DESKTOP_NAV_WIDTH + DESKTOP_POPOVER_GAP + 12}px))`,
                maxHeight: `calc(100dvh - ${desktopAnchor.top}px - 12px)`,
                zIndex: 1160,
              }}
            >
              <div
                id="student-desktop-classes-menu"
                className="student-menu-list"
                role="menu"
                aria-label="Classes"
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft') {
                    event.preventDefault();
                    setDesktopClassesOpen(false);
                    return;
                  }
                  handleMenuKeyDown(event);
                }}
              >
                {enrolledClasses.map((cls) => {
                  const isLive = liveClassIds.has(cls.id);
                  const isActiveClass = currentPath === `/student/classes/${cls.id}`;
                  return (
                    <button
                      key={cls.id}
                      type="button"
                      role="menuitem"
                      className={`student-menu-row student-menu-row--class ${isActiveClass ? 'student-menu-row--active' : ''}`}
                      onClick={() => {
                        setDesktopClassesOpen(false);
                        onCloseNav();
                        onNavigateRoute('STUDENT_CLASS_DETAIL', { classId: cls.id });
                      }}
                    >
                      <span className="student-menu-row__copy">
                        <span className="student-menu-row__label">
                          {cls.name || cls.classCode || 'Class'}
                        </span>
                        {cls.classCode && (
                          <span className="student-menu-row__sub">Code {cls.classCode}</span>
                        )}
                      </span>
                      {isLive ? (
                        <span className="student-menu-badge">Live</span>
                      ) : (
                        <span className="student-menu-chev" aria-hidden="true">›</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </StudentOverlaySurface>
          )}
        </>
      )}

      {/* Desktop Avatar Personal Menu */}
      {!isMobile && (
        <StudentOverlaySurface
          open={avatarOpen}
          onClose={onCloseAvatar}
          variant="popover"
          ariaLabel="Account menu"
          returnFocusTo={avatarTriggerRef}
          testId="student-desktop-avatar-menu"
          surfaceStyle={{ position: 'fixed', top: 102, left: 68, width: 220 }}
        >
          <div className="student-menu-list" role="menu" onKeyDown={handleMenuKeyDown}>
            <button
              type="button"
              role="menuitem"
              className="student-menu-row"
              onClick={() => {
                onCloseAvatar();
                onNavigateRoute('PROFILE');
              }}
            >
              <span>Profile</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="student-menu-row"
              onClick={() => {
                onCloseAvatar();
                onNavigateRoute('STUDENT_SETTINGS');
              }}
            >
              <span>Settings</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="student-menu-row student-menu-row--danger"
              onClick={() => {
                onCloseAvatar();
                onSignOut();
              }}
            >
              <span>Sign out</span>
            </button>
          </div>
        </StudentOverlaySurface>
      )}

      {/* Phone More Bottom Sheet (SH-6, more-375.png) */}
      {isMobile && (
        <StudentOverlaySurface
          open={moreOpen}
          onClose={onCloseMore}
          variant="bottom-sheet"
          title={mobileClassesOpen ? 'Classes' : 'More'}
          returnFocusTo={mobileMenuTriggerRef}
          testId="student-mobile-more-sheet"
        >
          {mobileClassesOpen ? (
            <div
              className="student-menu-list"
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft') {
                  event.preventDefault();
                  setMobileClassesOpen(false);
                }
              }}
            >
              <button
                ref={mobileClassesBackBtnRef}
                type="button"
                className="student-menu-back"
                onClick={() => setMobileClassesOpen(false)}
              >
                <span aria-hidden="true">‹</span> Back to More
              </button>
              <div className="student-menu-divider" role="separator" />
              {enrolledClasses.length === 0 ? (
                <p className="student-menu-empty">
                  You are not enrolled in any classes yet. Enter a class code from More to join one.
                </p>
              ) : (
                enrolledClasses.map((cls) => (
                  <button
                    key={cls.id}
                    type="button"
                    className="student-menu-row student-menu-row--editorial"
                    onClick={() => {
                      onCloseMore();
                      onNavigateRoute('STUDENT_CLASS_DETAIL', { classId: cls.id });
                    }}
                  >
                    <span className="student-menu-row__copy">
                      <span className="student-menu-row__label">
                        {cls.name || cls.classCode || 'Class'}
                      </span>
                      {cls.classCode && (
                        <span className="student-menu-row__sub">Class code {cls.classCode}</span>
                      )}
                    </span>
                    <span className="student-menu-chev" aria-hidden="true">›</span>
                  </button>
                ))
              )}
            </div>
          ) : (
            <div className="student-menu-list">
              {classLiveSessions.length > 0 && (
                <>
                  <div className="student-menu-section-label">Live Now</div>
                  {classLiveSessions.map((session) => (
                    <button
                      key={session.code}
                      type="button"
                      className="student-menu-row student-menu-row--active"
                      onClick={() => {
                        onCloseMore();
                        onJoinLiveSession(session);
                      }}
                    >
                      <span className="student-menu-row__label">{session.title}</span>
                      <span className="student-menu-badge">Join</span>
                    </button>
                  ))}
                  <div className="student-menu-divider" role="separator" />
                </>
              )}
              <button
                type="button"
                className="student-menu-row student-menu-row--editorial"
                onClick={() => {
                  onCloseMore();
                  onNavigateRoute('STUDENT_AGENDA');
                }}
              >
                <span className="student-menu-row__copy">
                  <span className="student-menu-row__label">Your agenda</span>
                  <span className="student-menu-row__sub">Personal events and homework deadlines</span>
                </span>
                <span className="student-menu-chev" aria-hidden="true">›</span>
              </button>

              {enrolledClasses.length > 0 && (
                <button
                  ref={mobileClassesBtnRef}
                  type="button"
                  className="student-menu-row student-menu-row--editorial"
                  onClick={() => setMobileClassesOpen(true)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowRight') {
                      event.preventDefault();
                      setMobileClassesOpen(true);
                    }
                  }}
                  data-testid="student-mobile-more-classes-btn"
                >
                  <span className="student-menu-row__copy">
                    <span className="student-menu-row__label">Classes</span>
                    <span className="student-menu-row__sub">
                      {enrolledClasses.length === 1
                        ? '1 enrolled class'
                        : `${enrolledClasses.length} enrolled classes`}
                    </span>
                  </span>
                  <span className="student-menu-chev" aria-hidden="true">›</span>
                </button>
              )}

              <button
                type="button"
                className="student-menu-row student-menu-row--editorial"
                onClick={() => {
                  onCloseMore();
                  onNavigateRoute('STUDENT_COURSES');
                }}
              >
                <span className="student-menu-row__copy">
                  <span className="student-menu-row__label">Courses</span>
                  <span className="student-menu-row__sub">Course structure and progress</span>
                </span>
                <span className="student-menu-chev" aria-hidden="true">›</span>
              </button>

              <div className="student-menu-join-block">
                <div className="student-menu-row__copy">
                  <span className="student-menu-row__label">Join a class</span>
                  <span className="student-menu-row__sub">Enter a class code from your teacher</span>
                </div>
                <form
                  onSubmit={onJoinClassSubmit}
                  style={{ display: 'flex', gap: 8, paddingTop: 8 }}
                >
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(event) => onJoinCodeChange(event.target.value)}
                    placeholder="Enter class code"
                    aria-label="Class code"
                    disabled={isJoiningClass}
                    style={{
                      flex: 1,
                      minHeight: 44,
                      padding: '0 12px',
                      borderRadius: 'var(--student-radius-sm)',
                      border: '1px solid var(--student-border-control)',
                      background: 'var(--student-paper)',
                      color: 'var(--student-ink)',
                      fontSize: '0.9rem',
                    }}
                  />
                  <button
                    type="submit"
                    className="student-btn student-btn--primary"
                    disabled={isJoiningClass || !joinCode.trim()}
                  >
                    {isJoiningClass ? 'Joining...' : 'Join'}
                  </button>
                </form>
              </div>
            </div>
          )}
        </StudentOverlaySurface>
      )}

      {/* Phone Avatar Bottom Sheet (SH-6, NT-1) */}
      {isMobile && (
        <StudentOverlaySurface
          open={avatarOpen}
          onClose={onCloseAvatar}
          variant="bottom-sheet"
          title="Account"
          returnFocusTo={avatarTriggerRef}
          testId="student-mobile-avatar-sheet"
        >
          <div className="student-menu-list">
            <button
              type="button"
              className="student-menu-row"
              onClick={() => {
                onCloseAvatar();
                onOpenNotifications();
              }}
            >
              <span>Notifications</span>
              {unreadCount > 0 && (
                <span className="student-menu-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>
              )}
            </button>
            <button
              type="button"
              className="student-menu-row"
              onClick={() => {
                onCloseAvatar();
                onNavigateRoute('PROFILE');
              }}
            >
              <span>Profile</span>
            </button>
            <button
              type="button"
              className="student-menu-row"
              onClick={() => {
                onCloseAvatar();
                onNavigateRoute('STUDENT_SETTINGS');
              }}
            >
              <span>Settings</span>
            </button>
            <button
              type="button"
              className="student-menu-row student-menu-row--danger"
              onClick={() => {
                onCloseAvatar();
                onSignOut();
              }}
            >
              <span>Sign out</span>
            </button>
          </div>
        </StudentOverlaySurface>
      )}

      {/* Global Search Overlay (PRD 0064 Phase 3, GS-1..GS-3) */}
      <GlobalSearchOverlay
        open={searchOpen}
        isMobile={isMobile}
        studentId={studentId}
        onClose={onCloseSearch}
        enrolledClasses={enrolledClasses}
        homeworkItems={homeworkItems}
        homeworkReleaseReady={homeworkReleaseReady}
        onNavigateRoute={onNavigateRoute}
      />
    </>
  );
};
