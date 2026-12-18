import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useAppNavigate, type AppNavigateOptions } from '../../hooks/useAppNavigate';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { useDocumentTitle, useScreenSize } from '../../core/platform';
import { useStudentShellDataContext } from '../../context/StudentShellDataContext';
import { useStudentShellData, type StudentShellLiveSession } from '../../hooks/useStudentShellData';
import type { StudentRightRailShellData } from './StudentRightRail';
import { enrollStudent } from '../../services/classManager';
import { sessionService } from '../../services/sessionService';
import { verifyLiveSessionActive } from '../../services/liveSessionVerification';
import { toast } from '../modern';
import {
  NotificationBell,
  type NotificationBellHandle,
} from '../notifications/NotificationBell';
import type { RouteName, RouteParams } from '../../constants/routes';
import { buildIntentionalHomeVisitState } from '../../routes/studentHomeVisitState';
import { StudentDesktopFloatingBar } from './student-shell/StudentDesktopFloatingBar';
import { StudentMobileChrome } from './student-shell/StudentMobileChrome';
import { StudentShellOverlays } from './student-shell/StudentShellOverlays';
import '../../styles/studentWorkspace.css';
import './student-shell/studentShell.css';

export interface StudentLayoutProps {
  children: React.ReactNode;
  /** Accepted for backward compatibility with unconverted pages; permanent sidebar is retired (SH-1). */
  sidebar?: React.ReactNode;
  /** Accepted for backward compatibility with unconverted pages; permanent right rail is retired (SH-1). */
  rightPanel?: React.ReactNode;
  shellData?: StudentRightRailShellData;
  mobileTitle: string;
  desktopDate?: string;
  mobileRightAction?: React.ReactNode;
  rightRailVariant?: 'default' | 'academic-record' | 'dashboard';
  /** Optional hook for Phase 3 GlobalSearchOverlay integration. */
  onOpenSearch?: () => void;
}

function getAvatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'S';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatShortToday(): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date());
}

/**
 * Single adaptable student workspace shell (PRD 0064 SH-1 to SH-9, NT-1).
 *
 * - Single canonical breakpoint at 768px via `useScreenSize()` (`< 768px` phone, `>= 768px` desktop).
 * - Desktop: floating top controls (nav + enrolled classes, avatar menu, inline Join Class),
 *   centred translucent sharp-text Search pill, and shared Notification Bell; minimizes on scroll down.
 * - Phone: compact header (hamburger, wordmark/date, Search, Avatar with unread dot),
 *   temporary bottom dock (~5s inactivity, scroll/Escape dismiss, inert when closed),
 *   and distinct More & Avatar bottom sheets.
 */
export const StudentLayout: React.FC<StudentLayoutProps> = ({
  children,
  shellData,
  mobileTitle,
  desktopDate,
  onOpenSearch,
}) => {
  const { user, profile, logout } = useAuth();
  const { pathname: currentPath } = useLocation();
  const { navigateTo } = useAppNavigate();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.studentDashboard);
  const { isMobile } = useScreenSize();
  useDocumentTitle(mobileTitle);

  const contextShellData = useStudentShellDataContext();
  const fallbackShellData = useStudentShellData({
    enabled: !shellData && !contextShellData,
  });
  const activeShellData = shellData ?? contextShellData ?? fallbackShellData;

  const enrolledClasses = activeShellData?.enrolledClasses ?? [];
  const classLiveSessions = activeShellData?.classLiveSessions ?? [];
  const homeworkItems = activeShellData?.sortedAssignments ?? [];
  const refreshClasses =
    activeShellData && 'refreshClasses' in activeShellData && typeof activeShellData.refreshClasses === 'function'
      ? activeShellData.refreshClasses
      : undefined;

  const [desktopMinimized, setDesktopMinimized] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [dockOpen, setDockOpen] = useState(false);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [joinCode, setJoinCode] = useState('');
  const [isJoiningClass, setIsJoiningClass] = useState(false);

  const navTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mobileMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const avatarTriggerRef = useRef<HTMLButtonElement | null>(null);
  const notificationBellRef = useRef<NotificationBellHandle | null>(null);
  const lastScrollYRef = useRef(0);
  const downwardTravelRef = useRef(0);

  const displayName = profile?.displayName || user?.displayName || 'Student';
  const email = profile?.email || user?.email || '';
  const avatarSrc = profile?.avatarUrl
    ? profile.avatarUrl
    : profile?.photoURL === ''
      ? null
      : profile?.photoURL || user?.photoURL || null;
  const avatarInitials = useMemo(() => getAvatarInitials(displayName), [displayName]);
  const formattedDate = useMemo(() => formatShortToday(), []);

  // Reset transient overlays cleanly when switching between phone and desktop
  useEffect(() => {
    setNavOpen(false);
    setAvatarOpen(false);
    setMoreOpen(false);
    setDockOpen(false);
    if (isMobile) {
      setDesktopMinimized(false);
    }
  }, [isMobile]);

  // Desktop cumulative downward scroll minimization -> compact top-left button (SH-2, Q4, Q5)
  useEffect(() => {
    if (isMobile || typeof window === 'undefined') return;
    lastScrollYRef.current = window.scrollY;
    downwardTravelRef.current = 0;

    const handleScroll = () => {
      const currentY = window.scrollY;
      const delta = currentY - lastScrollYRef.current;
      lastScrollYRef.current = currentY;

      if (navOpen || avatarOpen || searchOpen || notificationOpen) {
        return;
      }

      if (currentY <= 8 && delta <= 0) {
        downwardTravelRef.current = 0;
        setDesktopMinimized(false);
        return;
      }

      if (delta > 0) {
        downwardTravelRef.current += delta;
        if (downwardTravelRef.current >= 28 || currentY >= 56) {
          setDesktopMinimized(true);
        }
      } else if (delta < 0) {
        downwardTravelRef.current = 0;
        setDesktopMinimized(false);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [isMobile, navOpen, avatarOpen, searchOpen, notificationOpen]);

  const handleTrackRouteJump = useCallback(
    (route: RouteName) => {
      trackAction('shellQuickJump', { route });
    },
    [trackAction],
  );

  const handleNavigateRoute = useCallback(
    (route: RouteName, params?: RouteParams, options?: AppNavigateOptions) => {
      trackAction('shellQuickJump', { route });
      const nextOptions: AppNavigateOptions | undefined =
        route === 'STUDENT_DASHBOARD' && !(options && 'state' in options)
          ? { ...options, state: buildIntentionalHomeVisitState() }
          : options;
      navigateTo(route, params, nextOptions);
    },
    [navigateTo, trackAction],
  );

  const handleCloseNav = useCallback(() => setNavOpen(false), []);
  const handleCloseAvatar = useCallback(() => setAvatarOpen(false), []);
  const handleCloseMore = useCallback(() => setMoreOpen(false), []);
  const handleCloseSearch = useCallback(() => setSearchOpen(false), []);

  const handleNavigateToSettings = useCallback(() => {
    navigateTo('STUDENT_SETTINGS');
  }, [navigateTo]);

  const handleOpenSearch = useCallback(() => {
    trackAction('openShellSearch', { surface: isMobile ? 'phone' : 'desktop' });
    setNavOpen(false);
    setAvatarOpen(false);
    setMoreOpen(false);
    setDockOpen(false);
    if (onOpenSearch) {
      onOpenSearch();
      return;
    }
    setSearchOpen(true);
  }, [isMobile, onOpenSearch, trackAction]);

  const handleOpenSearchRef = useRef(handleOpenSearch);
  handleOpenSearchRef.current = handleOpenSearch;

  // Global Ctrl+K / Cmd+K shortcut opens Global Search (SH-2, Q7, NT-1)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        handleOpenSearchRef.current();
      }
    };
    document.addEventListener('keydown', handleGlobalKeyDown);
    return () => document.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  const handleJoinClassSubmit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const normalizedCode = joinCode.trim().toUpperCase();
      if (!normalizedCode || !user?.uid) {
        toast.error('Please enter a class code.');
        return;
      }

      setIsJoiningClass(true);
      trackAction('submitJoinClass', {
        outcome: 'attempt',
        source: isMobile ? 'phone_more_sheet' : 'desktop_inline_shell',
      });

      try {
        const result = await enrollStudent(normalizedCode, user.uid, displayName, email);
        if (!result.success) {
          trackAction('submitJoinClass', { outcome: 'failure', code: normalizedCode });
          toast.error(result.error || 'Could not join class. Check the code and try again.');
          return;
        }

        trackAction('submitJoinClass', {
          outcome: 'success',
          code: normalizedCode,
          approvalState: 'pending',
        });
        toast.success(`Join request sent for ${normalizedCode}. Waiting for teacher approval.`);
        setJoinCode('');
        setMoreOpen(false);
        await refreshClasses?.();
      } catch {
        trackAction('submitJoinClass', { outcome: 'error' });
        toast.error('Could not join the class right now. Please try again.');
      } finally {
        setIsJoiningClass(false);
      }
    },
    [displayName, email, isMobile, joinCode, refreshClasses, trackAction, user?.uid],
  );

  const handleSignOut = useCallback(async () => {
    trackAction('shellSignOut');
    try {
      await logout?.();
      navigateTo('LOGIN', undefined, { replace: true });
    } catch {
      toast.error('Could not sign out right now. Please try again.');
    }
  }, [logout, navigateTo, trackAction]);

  const handleOpenNotificationsFromPhone = useCallback(() => {
    notificationBellRef.current?.openInbox(avatarTriggerRef.current ?? undefined);
  }, []);

  const handleJoinLiveSession = useCallback(
    async (session: StudentShellLiveSession) => {
      if (!user?.uid) return;
      const check = await verifyLiveSessionActive(session.code);
      if (!check.active) {
        toast.info(
          check.reason === 'unavailable'
            ? 'Could not verify the live session right now. Please try again.'
            : 'This live session has already ended.',
        );
        return;
      }
      trackAction('joinLiveSession', { code: session.code, source: 'student_shell' });
      sessionService.setPlayerData(user.uid, displayName, session.code);
      navigateTo('STUDENT_WAITING', { gameSessionId: session.code });
    },
    [displayName, navigateTo, trackAction, user?.uid],
  );

  const sharedNotificationBell = user?.uid ? (
    <NotificationBell
      ref={notificationBellRef}
      userId={user.uid}
      role="student"
      hideTrigger={isMobile}
      onNavigateToSettings={handleNavigateToSettings}
      onUnreadCountChange={setUnreadCount}
      onOpenChange={setNotificationOpen}
    />
  ) : null;

  return (
    <div className="student-view-root student-workspace-shell" data-testid="student-layout-container">
      {!isMobile ? (
        <StudentDesktopFloatingBar
          minimized={desktopMinimized}
          onRestore={() => setDesktopMinimized(false)}
          navOpen={navOpen}
          onToggleNav={() => {
            trackAction('openShellNavigation', { nextOpen: !navOpen });
            setAvatarOpen(false);
            setNavOpen((open) => !open);
          }}
          avatarOpen={avatarOpen}
          onToggleAvatar={() => {
            trackAction('openShellAvatarSheet', { nextOpen: !avatarOpen, surface: 'desktop' });
            setNavOpen(false);
            setAvatarOpen((open) => !open);
          }}
          onOpenSearch={handleOpenSearch}
          joinCode={joinCode}
          onJoinCodeChange={setJoinCode}
          onJoinClassSubmit={(event) => {
            void handleJoinClassSubmit(event);
          }}
          isJoiningClass={isJoiningClass}
          displayName={displayName}
          avatarInitials={avatarInitials}
          avatarSrc={avatarSrc}
          desktopDate={desktopDate}
          notificationSlot={sharedNotificationBell}
          navTriggerRef={navTriggerRef}
          avatarTriggerRef={avatarTriggerRef}
        />
      ) : (
        <>
          <StudentMobileChrome
            dockOpen={dockOpen}
            onToggleDock={() => {
              trackAction('openShellNavigation', { nextOpen: !dockOpen, surface: 'phone' });
              setDockOpen((open) => !open);
            }}
            onCloseDock={() => setDockOpen(false)}
            onOpenSearch={handleOpenSearch}
            onOpenAvatar={() => {
              trackAction('openShellAvatarSheet', { surface: 'phone' });
              setDockOpen(false);
              setMoreOpen(false);
              setAvatarOpen(true);
            }}
            onOpenMore={() => {
              trackAction('openShellMoreSheet');
              setAvatarOpen(false);
              setMoreOpen(true);
            }}
            onTrackRouteJump={handleTrackRouteJump}
            currentPath={currentPath}
            unreadCount={unreadCount}
            avatarInitials={avatarInitials}
            avatarSrc={avatarSrc}
            formattedDate={formattedDate}
            hamburgerTriggerRef={mobileMenuTriggerRef}
            avatarTriggerRef={avatarTriggerRef}
          />
          {sharedNotificationBell}
        </>
      )}

      <StudentShellOverlays
        isMobile={isMobile}
        studentId={user?.uid || ''}
        currentPath={currentPath}
        navOpen={navOpen}
        onCloseNav={handleCloseNav}
        avatarOpen={avatarOpen}
        onCloseAvatar={handleCloseAvatar}
        moreOpen={moreOpen}
        onCloseMore={handleCloseMore}
        searchOpen={searchOpen}
        onCloseSearch={handleCloseSearch}
        enrolledClasses={enrolledClasses}
        classLiveSessions={classLiveSessions}
        homeworkItems={homeworkItems}
        homeworkReleaseReady={!(activeShellData && 'isHomeworkLoading' in activeShellData && activeShellData.isHomeworkLoading)}
        unreadCount={unreadCount}
        joinCode={joinCode}
        onJoinCodeChange={setJoinCode}
        onJoinClassSubmit={(event) => {
          void handleJoinClassSubmit(event);
        }}
        isJoiningClass={isJoiningClass}
        onNavigateRoute={handleNavigateRoute}
        onTrackRouteJump={handleTrackRouteJump}
        onJoinLiveSession={handleJoinLiveSession}
        onOpenNotifications={handleOpenNotificationsFromPhone}
        onSignOut={() => {
          void handleSignOut();
        }}
        navTriggerRef={navTriggerRef}
        mobileMenuTriggerRef={mobileMenuTriggerRef}
        avatarTriggerRef={avatarTriggerRef}
      />

      <main className="student-shell-main">
        {classLiveSessions.length > 0 && currentPath !== '/student' && currentPath !== '/student/dashboard' && (
          <div
            data-testid="student-shell-live-bar"
            role="region"
            aria-label="Active live sessions"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              marginBottom: 16,
              padding: '10px 14px',
              borderRadius: 'var(--student-radius-md)',
              background: 'var(--student-sage)',
              border: '1px solid var(--student-status-graded-border)',
            }}
          >
            <strong style={{ fontSize: '0.82rem', color: 'var(--student-ink-heading)' }}>
              Live Now
            </strong>
            {classLiveSessions.map((session) => (
              <button
                key={session.code}
                type="button"
                className="student-btn student-btn--primary"
                style={{ minHeight: 44, padding: '0 14px', fontSize: '0.84rem' }}
                onClick={() => {
                  void handleJoinLiveSession(session);
                }}
              >
                Join {session.title}
              </button>
            ))}
          </div>
        )}
        {children}
      </main>
    </div>
  );
};
