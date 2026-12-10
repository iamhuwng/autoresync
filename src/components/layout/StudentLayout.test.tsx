import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor, within, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { StudentLayout } from './StudentLayout';
import * as platformHooks from '../../core/platform';
import * as studentShellHooks from '../../hooks/useStudentShellData';
import * as classManager from '../../services/classManager';

const { mockNavigateTo, mockLogout, mockToastSuccess, mockToastError, mockOpenInbox, mockCurrentPath, mockAuthUser, mockAuthProfile } = vi.hoisted(() => ({
  mockNavigateTo: vi.fn(),
  mockLogout: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
  mockOpenInbox: vi.fn(),
  mockCurrentPath: { value: '/student/dashboard' },
  mockAuthUser: {
    uid: 'student-1',
    email: 'student@test.com',
    displayName: 'Student One',
    photoURL: undefined as string | undefined,
  },
  mockAuthProfile: {
    displayName: 'Student One',
    email: 'student@test.com',
    role: 'student',
    avatarUrl: undefined as string | null | undefined,
    photoURL: undefined as string | null | undefined,
  },
}));

vi.mock('../../core/platform', async () => {
  const actual = await vi.importActual<typeof import('../../core/platform')>('../../core/platform');
  return {
    ...actual,
    useScreenSize: vi.fn(),
    useDocumentTitle: vi.fn(),
  };
});

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    user: mockAuthUser,
    profile: mockAuthProfile,
    logout: mockLogout,
  }),
}));

vi.mock('../../hooks/useNavigation', () => ({
  useNavigation: () => ({
    currentPath: mockCurrentPath.value,
    navigateTo: mockNavigateTo,
  }),
}));

vi.mock('../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({
    trackAction: vi.fn(),
  }),
}));

vi.mock('../../hooks/useStudentShellData', () => ({
  useStudentShellData: vi.fn(),
}));

vi.mock('../../context/StudentShellDataContext', () => ({
  useStudentShellDataContext: () => null,
}));

vi.mock('../../services/classManager', () => ({
  enrollStudent: vi.fn(),
}));

const { mockSetPlayerData } = vi.hoisted(() => ({
  mockSetPlayerData: vi.fn(),
}));

vi.mock('../../services/sessionService', () => ({
  sessionService: {
    setPlayerData: mockSetPlayerData,
  },
}));

vi.mock('../../services/liveSessionVerification', () => ({
  verifyLiveSessionActive: vi.fn().mockResolvedValue({ active: true }),
}));

vi.mock('../modern', () => ({
  toast: {
    success: mockToastSuccess,
    error: mockToastError,
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('../notifications/NotificationBell', () => ({
  NotificationBell: ({
    ref,
    hideTrigger,
    onNavigateToSettings,
    onUnreadCountChange,
  }: {
    ref?: React.Ref<{ openInbox: () => void; openHistory: () => void }>;
    hideTrigger?: boolean;
    onNavigateToSettings?: () => void;
    onUnreadCountChange?: (count: number) => void;
  }) => {
    if (ref && typeof ref === 'object' && 'current' in ref) {
      (ref as React.MutableRefObject<{ openInbox: () => void; openHistory: () => void } | null>).current = {
        openInbox: mockOpenInbox,
        openHistory: mockOpenInbox,
      };
    }
    return (
      <div data-testid="mock-notification-bell" data-hide-trigger={String(Boolean(hideTrigger))}>
        {!hideTrigger && <button type="button" aria-label="Notifications">Bell</button>}
        <button type="button" onClick={() => onUnreadCountChange?.(3)}>
          Simulate Unread
        </button>
        <button type="button" onClick={() => onNavigateToSettings?.()}>
          Notification Settings
        </button>
      </div>
    );
  },
}));

const makeShellData = (overrides = {}) => ({
  enrolledClasses: [],
  classLiveSessions: [],
  homeworkItems: [],
  notStarted: [],
  inProgress: [],
  completed: [],
  overdue: [],
  sortedAssignments: [],
  isHomeworkLoading: false,
  homeworkError: null,
  isClassesLoading: false,
  refreshClasses: vi.fn().mockResolvedValue(undefined),
  refreshHomeworkData: vi.fn().mockResolvedValue(undefined),
  ...overrides,
});

describe('StudentLayout (PRD 0064 adaptable shell)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCurrentPath.value = '/student/dashboard';
    vi.mocked(platformHooks.useScreenSize).mockReturnValue({
      isMobile: false,
      isTablet: false,
      isDesktop: true,
      isStudentDesktop: true,
      width: 1280,
      height: 800,
    });
    vi.mocked(studentShellHooks.useStudentShellData).mockReturnValue(makeShellData());
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  });

  it('renders desktop floating controls (nav, avatar, inline Join Class, Search pill, Bell) without permanent sidebar/right rail', () => {
    render(
      <StudentLayout
        mobileTitle="Home"
        shellData={makeShellData({
          enrolledClasses: [
            { id: 'cls-1', name: 'IELTS Class A', classCode: 'AB12', studentCount: 12, activeAssignments: 2 },
          ],
        })}
      >
        <div>Main Content</div>
      </StudentLayout>,
    );

    expect(screen.getByTestId('student-desktop-bar')).toBeInTheDocument();
    expect(screen.queryByTestId('student-layout-right-rail')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search workspace' })).toBeInTheDocument();
    expect(screen.queryByText(/Ctrl\s*K/i)).not.toBeInTheDocument();

    // Open navigation overlay and verify right-side cascading Classes popover (main menu stays open on left)
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    expect(screen.getByTestId('student-desktop-nav-overlay')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Agenda' })).toBeInTheDocument();
    expect(screen.queryByText(/^My Classes$/i)).not.toBeInTheDocument();

    const classesBtn = screen.getByTestId('student-desktop-nav-classes-btn');
    expect(classesBtn).toHaveTextContent('Classes');
    expect(classesBtn).toHaveTextContent('1');
    classesBtn.focus();
    fireEvent.click(classesBtn);

    // Main nav stays open on left while secondary Classes popover opens to the right
    expect(screen.getByRole('menuitem', { name: 'Agenda' })).toBeInTheDocument();
    const flyout = screen.getByTestId('student-desktop-classes-flyout');
    expect(flyout).toBeInTheDocument();
    const classItem = within(flyout).getByRole('menuitem', { name: /IELTS Class A/i });
    expect(document.activeElement).toBe(classItem);

    // Popovers are anchored to the measured control card: nav sits just below it and the
    // Classes flyout cascades from the nav panel's top edge (jsdom has no layout, so assert alignment).
    const reopenedClassItem = classItem;
    expect(screen.getByTestId('student-desktop-classes-flyout').style.top)
      .toBe(screen.getByTestId('student-desktop-nav-overlay').style.top);

    // Pressing ArrowLeft closes ONLY the right flyout and restores focus to Classes button in left nav
    fireEvent.keyDown(reopenedClassItem, { key: 'ArrowLeft' });
    expect(screen.queryByTestId('student-desktop-classes-flyout')).not.toBeInTheDocument();
    expect(screen.getByTestId('student-desktop-nav-overlay')).toBeInTheDocument();
    expect(document.activeElement).toBe(classesBtn);

    // Re-open right Classes popover and navigate to Class Detail
    fireEvent.click(classesBtn);
    fireEvent.click(within(screen.getByTestId('student-desktop-classes-flyout')).getByRole('menuitem', { name: /IELTS Class A/i }));
    expect(mockNavigateTo).toHaveBeenCalledWith(
      'STUDENT_CLASS_DETAIL',
      { classId: 'cls-1' },
      { reason: 'student_shell_student_class_detail', userInitiated: true },
    );
  });

  it('submits desktop inline Join Class directly and announces via shared toast', async () => {
    vi.mocked(classManager.enrollStudent).mockResolvedValue({ success: true } as never);
    const refreshClasses = vi.fn().mockResolvedValue(undefined);

    render(
      <StudentLayout mobileTitle="Home" shellData={makeShellData({ refreshClasses })}>
        <div>Main Content</div>
      </StudentLayout>,
    );

    fireEvent.change(screen.getByLabelText('Class code'), { target: { value: 'abc123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join class' }));

    await waitFor(() => {
      expect(classManager.enrollStudent).toHaveBeenCalledWith(
        'ABC123',
        'student-1',
        'Student One',
        'student@test.com',
      );
    });
    expect(mockToastSuccess).toHaveBeenCalledWith(
      'Join request sent for ABC123. Waiting for teacher approval.',
    );
    expect(refreshClasses).toHaveBeenCalled();
  });

  it('uses provided shellData without instantiating a duplicate shell loader', () => {
    render(
      <StudentLayout mobileTitle="Home" shellData={makeShellData()}>
        <div>Main Content</div>
      </StudentLayout>,
    );

    expect(studentShellHooks.useStudentShellData).toHaveBeenCalledWith({ enabled: false });
  });

  it('routes NotificationBell settings action to /student/settings', () => {
    render(
      <StudentLayout mobileTitle="Home" shellData={makeShellData()}>
        <div>Main Content</div>
      </StudentLayout>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Notification Settings' }));
    expect(mockNavigateTo).toHaveBeenCalledWith('STUDENT_SETTINGS', undefined, {
      reason: 'student_notifications_settings',
    });
  });

  it('renders compact phone header (hamburger, Search, Avatar with unread dot — no 3rd icon) and temporary bottom dock lifecycle', () => {
    vi.useFakeTimers();
    vi.mocked(platformHooks.useScreenSize).mockReturnValue({
      isMobile: true,
      isTablet: false,
      isDesktop: false,
      isStudentDesktop: false,
      width: 375,
      height: 812,
    });

    render(
      <StudentLayout mobileTitle="Home" shellData={makeShellData()}>
        <div>Main Content</div>
      </StudentLayout>,
    );

    expect(screen.getByTestId('student-mobile-header')).toBeInTheDocument();
    expect(screen.getByTestId('mock-notification-bell')).toHaveAttribute('data-hide-trigger', 'true');

    // Simulate unread notifications -> unread dot appears on Avatar
    fireEvent.click(screen.getByRole('button', { name: 'Simulate Unread' }));
    expect(screen.getByTestId('student-avatar-unread-dot')).toBeInTheDocument();

    // Dock starts closed and inert
    const dock = screen.getByTestId('student-mobile-dock');
    expect(dock).toHaveAttribute('aria-hidden', 'true');

    // Toggle dock open
    fireEvent.click(screen.getByRole('button', { name: 'Toggle navigation' }));
    expect(dock).toHaveAttribute('aria-hidden', 'false');

    // Auto-closes after 5s inactivity
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(dock).toHaveAttribute('aria-hidden', 'true');

    // Open Avatar sheet -> Notifications is first row and opens shared inbox
    fireEvent.click(screen.getByRole('button', { name: /Account menu/i }));
    const avatarSheet = screen.getByTestId('student-mobile-avatar-sheet');
    expect(avatarSheet).toBeInTheDocument();
    fireEvent.click(within(avatarSheet).getByRole('button', { name: /^Notifications/i }));
    expect(mockOpenInbox).toHaveBeenCalledTimes(1);
  });

  it('suppresses student-shell-live-bar on Home and preserves Live Now join on non-Home routes', async () => {
    const liveSessionData = makeShellData({
      classLiveSessions: [
        {
          code: 'LIVE99',
          classId: 'cls-1',
          className: 'IELTS Class A',
          createdAt: Date.now(),
          mode: 'test',
          status: 'waiting',
          title: 'Live Reading Drill',
        },
      ],
    });

    const { rerender } = render(
      <StudentLayout mobileTitle="Home" shellData={liveSessionData}>
        <div>Main Content</div>
      </StudentLayout>,
    );

    expect(screen.queryByTestId('student-shell-live-bar')).not.toBeInTheDocument();

    mockCurrentPath.value = '/student/homework';
    rerender(
      <StudentLayout mobileTitle="Homework" shellData={liveSessionData}>
        <div>Homework Content</div>
      </StudentLayout>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Join Live Reading Drill' }));
    await waitFor(() => {
      expect(mockSetPlayerData).toHaveBeenCalledWith('student-1', 'Student One', 'LIVE99');
      expect(mockNavigateTo).toHaveBeenCalledWith(
        'STUDENT_WAITING',
        { gameSessionId: 'LIVE99' },
        { reason: 'student_shell_live_join' },
      );
    });
  });

  it('minimizes only top-left card on cumulative 4px wheel ticks while keeping Search & Bell visible, and opens Search on Ctrl+K (#9, #10)', async () => {
    const onOpenSearch = vi.fn();
    render(
      <StudentLayout mobileTitle="Home" onOpenSearch={onOpenSearch}>
        <div style={{ height: 1200 }}>Tall Content</div>
      </StudentLayout>,
    );

    // Simulate 8 smooth 4px wheel ticks (cumulative travel = 32px >= 28px)
    for (let step = 1; step <= 8; step += 1) {
      Object.defineProperty(window, 'scrollY', { value: step * 4, configurable: true });
      fireEvent.scroll(window);
    }

    expect(screen.getByTestId('student-desktop-bar-minimized')).toBeInTheDocument();
    // Search pill and NotificationBell remain visible & reachable
    expect(screen.getByRole('button', { name: 'Search workspace' })).toBeVisible();
    expect(screen.getByTestId('mock-notification-bell')).toBeVisible();

    // Global Ctrl+K shortcut opens Search
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it('passes intentionalHomeVisit when navigating to Home from shell navigation', () => {
    mockCurrentPath.value = '/student/homework';
    render(
      <StudentLayout mobileTitle="Homework" shellData={makeShellData()}>
        <div>Homework Content</div>
      </StudentLayout>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Home' }));
    expect(mockNavigateTo).toHaveBeenCalledWith(
      'STUDENT_DASHBOARD',
      undefined,
      {
        reason: 'student_shell_student_dashboard',
        userInitiated: true,
        state: expect.objectContaining({ intentionalHomeVisit: true }),
      },
    );
  });

  it('does not fall back to Auth user.photoURL when profile.photoURL was explicitly removed', () => {
    mockAuthUser.photoURL = 'https://google.example/old-photo.jpg';
    mockAuthProfile.avatarUrl = null;
    mockAuthProfile.photoURL = '';
    try {
      render(
        <StudentLayout mobileTitle="Home" shellData={makeShellData()}>
          <div>Home Content</div>
        </StudentLayout>,
      );

      expect(screen.queryByRole('img', { name: /Student One/i })).not.toBeInTheDocument();
      expect(document.querySelector('img[src="https://google.example/old-photo.jpg"]')).toBeNull();
    } finally {
      mockAuthUser.photoURL = undefined;
      mockAuthProfile.avatarUrl = undefined;
      mockAuthProfile.photoURL = undefined;
    }
  });
});
