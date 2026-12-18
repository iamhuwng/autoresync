import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudentLayout } from './StudentLayout';
import type { RouteName, RouteParams } from '../../constants/routes';
import type { AppNavigateOptions } from '../../hooks/useAppNavigate';
import { STUDENT_HOME_PAGE_LOAD_NONCE, type ResumeBootstrapLocationState } from '../../routes/studentHomeVisitState';

const mocks = vi.hoisted(() => ({
  isMobile: false,
  trackAction: vi.fn(),
  verifyLiveSessionActive: vi.fn(),
  setPlayerData: vi.fn(),
  logout: vi.fn(),
  capturedGlobalSearchOnNavigate: null as
    | ((route: RouteName, params?: RouteParams, options?: AppNavigateOptions) => void)
    | null,
}));

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'stu-1', displayName: 'An Nguyen', email: 'student@test.com' },
    profile: { displayName: 'An Nguyen', email: 'student@test.com', role: 'student' },
    logout: mocks.logout,
  }),
}));

vi.mock('../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({
    trackAction: mocks.trackAction,
  }),
}));

vi.mock('../../core/platform', () => ({
  useDocumentTitle: vi.fn(),
  useScreenSize: () => ({ isMobile: mocks.isMobile, width: mocks.isMobile ? 375 : 1280 }),
}));

vi.mock('../../context/StudentShellDataContext', () => ({
  useStudentShellDataContext: () => null,
}));

vi.mock('../../hooks/useStudentShellData', () => ({
  useStudentShellData: () => ({
    enrolledClasses: [
      { id: 'c1', name: 'IELTS Morning', classCode: 'CLS101' },
      { id: 'c2', name: 'IELTS Evening', classCode: 'CLS202' },
    ],
    classLiveSessions: [
      { code: 'LIVE77', title: 'Listening Live Quiz', classId: 'c1' },
    ],
    sortedAssignments: [],
  }),
}));

vi.mock('../../services/classManager', () => ({
  enrollStudent: vi.fn(),
}));

vi.mock('../../services/sessionService', () => ({
  sessionService: {
    setPlayerData: (...args: unknown[]) => mocks.setPlayerData(...args),
  },
}));

vi.mock('../../services/liveSessionVerification', () => ({
  verifyLiveSessionActive: (...args: unknown[]) => mocks.verifyLiveSessionActive(...args),
}));

vi.mock('../modern', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('../notifications/NotificationBell', () => ({
  NotificationBell: () => <button type="button" aria-label="Notifications">Bell</button>,
}));

vi.mock('../student/GlobalSearchOverlay', () => ({
  GlobalSearchOverlay: ({
    open,
    onClose,
    onNavigateRoute,
  }: {
    open: boolean;
    onClose: () => void;
    onNavigateRoute: (route: RouteName, params?: RouteParams, options?: AppNavigateOptions) => void;
  }) => {
    mocks.capturedGlobalSearchOnNavigate = onNavigateRoute;
    if (!open) return null;
    return (
      <div data-testid="mock-global-search-overlay">
        <button
          type="button"
          onClick={() => {
            onClose();
            onNavigateRoute('STUDENT_LIBRARY', undefined, {
              query: { q: 'Unit 2', preview: 'mat-9', previewKind: 'reading' },
              state: { intent: 'global_search_material', materialId: 'mat-9' },
            });
          }}
        >
          Trigger Library Handoff
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onNavigateRoute('STUDENT_DASHBOARD', undefined, { state: null });
          }}
        >
          Trigger Explicit Null Home State
        </button>
      </div>
    );
  },
}));

function LocationProbe() {
  const location = useLocation();
  const state = location.state as ResumeBootstrapLocationState | null;
  const isIntentionalHome =
    Boolean(state?.intentionalHomeVisit) && state?.homeVisitNonce === STUDENT_HOME_PAGE_LOAD_NONCE;
  return (
    <div data-testid="student-location-probe">
      <span data-testid="loc-full">{`${location.pathname}${location.search}`}</span>
      <span data-testid="loc-key">{location.key}</span>
      <span data-testid="loc-intentional-home">{String(isIntentionalHome)}</span>
      <span data-testid="loc-state-json">{JSON.stringify(location.state ?? null)}</span>
    </div>
  );
}

function renderLayout(initialEntry = '/student/homework') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <StudentLayout mobileTitle="Student Workspace">
        <div>Page body</div>
      </StudentLayout>
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe('StudentLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isMobile = false;
    mocks.capturedGlobalSearchOnNavigate = null;
    mocks.verifyLiveSessionActive.mockResolvedValue({ active: true });
  });

  it('renders real AppLink anchors across Desktop Nav, Classes flyout, and Account menu with WAI-ARIA Space/Enter/Arrow support', () => {
    renderLayout('/student/homework');

    // Open Desktop Nav
    const navTrigger = screen.getByRole('button', { name: 'Open navigation' });
    fireEvent.click(navTrigger);
    const navOverlay = screen.getByTestId('student-desktop-nav-overlay');
    const navMenu = within(navOverlay).getByRole('menu');

    const homeItem = within(navMenu).getByRole('menuitem', { name: 'Home' });
    const homeworkItem = within(navMenu).getByRole('menuitem', { name: 'Homework' });
    const libraryItem = within(navMenu).getByRole('menuitem', { name: 'Library' });
    expect(homeItem.tagName).toBe('A');
    expect(homeItem).toHaveAttribute('href', '/student/dashboard');
    expect(homeworkItem).toHaveAttribute('aria-current', 'page');
    expect(libraryItem).toHaveAttribute('href', '/student/library');

    // ArrowDown / ArrowUp / Home / End roving focus inside Desktop Nav menu
    homeItem.focus();
    fireEvent.keyDown(navMenu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(homeworkItem);
    fireEvent.keyDown(navMenu, { key: 'End' });
    expect(document.activeElement).not.toBe(homeItem);
    fireEvent.keyDown(navMenu, { key: 'Home' });
    expect(document.activeElement).toBe(homeItem);

    // Space key activates HTMLAnchorElement menuitem, prevents scroll, closes menu, and navigates with intentional home state
    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    fireEvent(homeItem, spaceEvent);
    expect(spaceEvent.defaultPrevented).toBe(true);
    expect(screen.queryByTestId('student-desktop-nav-overlay')).not.toBeInTheDocument();
    expect(screen.getByTestId('loc-full')).toHaveTextContent('/student/dashboard');
    expect(screen.getByTestId('loc-intentional-home')).toHaveTextContent('true');
    expect(mocks.trackAction).toHaveBeenCalledWith('shellQuickJump', { route: 'STUDENT_DASHBOARD' });
    expect(mocks.trackAction.mock.calls.filter(([name]) => name === 'shellQuickJump')).toHaveLength(1);

    // Desktop Classes flyout: Space activates class link
    fireEvent.click(navTrigger);
    fireEvent.click(screen.getByTestId('student-desktop-nav-classes-btn'));
    const classesFlyout = screen.getByTestId('student-desktop-classes-flyout');
    const class1Item = within(classesFlyout).getByRole('menuitem', { name: /IELTS Morning/i });
    expect(class1Item.tagName).toBe('A');
    expect(class1Item).toHaveAttribute('href', '/student/classes/c1');

    class1Item.focus();
    const flyoutSpace = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    fireEvent(class1Item, flyoutSpace);
    expect(flyoutSpace.defaultPrevented).toBe(true);
    expect(screen.queryByTestId('student-desktop-classes-flyout')).not.toBeInTheDocument();
    expect(screen.getByTestId('loc-full')).toHaveTextContent('/student/classes/c1');

    // Desktop Account menu: real links + Space activation
    const accountTrigger = screen.getByRole('button', { name: 'Account menu' });
    fireEvent.click(accountTrigger);
    const accountOverlay = screen.getByTestId('student-desktop-avatar-menu');
    const profileItem = within(accountOverlay).getByRole('menuitem', { name: 'Profile' });
    const settingsItem = within(accountOverlay).getByRole('menuitem', { name: 'Settings' });
    expect(profileItem.tagName).toBe('A');
    expect(profileItem).toHaveAttribute('href', '/profile');
    expect(settingsItem.tagName).toBe('A');
    expect(settingsItem).toHaveAttribute('href', '/student/settings');

    profileItem.focus();
    const accountSpace = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    fireEvent(profileItem, accountSpace);
    expect(accountSpace.defaultPrevented).toBe(true);
    expect(screen.getByTestId('loc-full')).toHaveTextContent('/profile');
  });

  it('restores focus on Escape, suppresses focus yank on navigation (including cascading classes flyout), and ignores cancelled/Ctrl clicks', () => {
    renderLayout('/student/classes/c1');

    const navTrigger = screen.getByRole('button', { name: 'Open navigation' });

    // 1. Escape restores focus to trigger
    fireEvent.click(navTrigger);
    expect(screen.getByTestId('student-desktop-nav-overlay')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('student-desktop-nav-overlay')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(navTrigger);

    // 2. Ctrl+click leaves menu open and does NOT fire shellQuickJump
    fireEvent.click(navTrigger);
    const libraryLink = within(screen.getByTestId('student-desktop-nav-overlay')).getByRole('menuitem', {
      name: 'Library',
    });
    mocks.trackAction.mockClear();
    fireEvent.click(libraryLink, { ctrlKey: true });
    expect(screen.getByTestId('student-desktop-nav-overlay')).toBeInTheDocument();
    expect(mocks.trackAction).not.toHaveBeenCalledWith('shellQuickJump', expect.anything());

    // 3. Cancelled / default-prevented click does NOT suppress subsequent Escape focus restoration
    const cancelOnce = (e: MouseEvent) => e.preventDefault();
    libraryLink.addEventListener('click', cancelOnce, { capture: true, once: true });
    fireEvent.click(libraryLink);
    expect(screen.getByTestId('student-desktop-nav-overlay')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('student-desktop-nav-overlay')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(navTrigger);

    // 4. Same-layout cascading Classes flyout link (/student/classes/c1 -> /student/classes/c2) suppresses focus yank
    fireEvent.click(navTrigger);
    fireEvent.click(screen.getByTestId('student-desktop-nav-classes-btn'));
    const class2Link = within(screen.getByTestId('student-desktop-classes-flyout')).getByRole('menuitem', {
      name: /IELTS Evening/i,
    });
    fireEvent.click(class2Link);
    expect(screen.getByTestId('loc-full')).toHaveTextContent('/student/classes/c2');
    expect(document.activeElement).not.toBe(navTrigger);

    // 5. Reopening menu resets focus suppression so Escape restores focus again
    fireEvent.click(navTrigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(navTrigger);
  });

  it('renders mobile bottom dock with inert DOM attribute reflection and real AppLink anchors in dock, More, and Avatar sheets', () => {
    mocks.isMobile = true;
    renderLayout('/student/homework');

    const dock = screen.getByTestId('student-mobile-dock');
    const toggleBtn = screen.getByRole('button', { name: 'Toggle navigation' });
    expect(dock).toHaveAttribute('inert');

    // Open dock -> inert removed, real AppLink anchors with href
    fireEvent.click(toggleBtn);
    expect(dock).not.toHaveAttribute('inert');
    const homeDockLink = within(dock).getByRole('link', { name: 'Home' });
    const hwDockLink = within(dock).getByRole('link', { name: 'Homework' });
    const libDockLink = within(dock).getByRole('link', { name: 'Library' });
    const recDockLink = within(dock).getByRole('link', { name: 'Records' });
    expect(homeDockLink).toHaveAttribute('href', '/student/dashboard');
    expect(hwDockLink).toHaveAttribute('aria-current', 'page');
    expect(libDockLink).toHaveAttribute('href', '/student/library');
    expect(recDockLink).toHaveAttribute('href', '/student/academic-record');

    // Clicking Home closes dock, tracks once, and attaches intentional home state
    fireEvent.click(homeDockLink);
    expect(dock).toHaveAttribute('inert');
    expect(screen.getByTestId('loc-full')).toHaveTextContent('/student/dashboard');
    expect(screen.getByTestId('loc-intentional-home')).toHaveTextContent('true');

    // Open More sheet -> Escape restores focus to toggleBtn
    fireEvent.click(toggleBtn);
    fireEvent.click(within(dock).getByRole('button', { name: 'More' }));
    const moreSheet = screen.getByTestId('student-mobile-more-sheet');
    expect(within(moreSheet).getByRole('link', { name: /Your agenda/i })).toHaveAttribute('href', '/student/agenda');
    expect(within(moreSheet).getByRole('link', { name: /Courses/i })).toHaveAttribute('href', '/student/courses');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(toggleBtn);

    // Open More -> Classes sub-view -> click real AppLink
    fireEvent.click(toggleBtn);
    fireEvent.click(within(dock).getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByTestId('student-mobile-more-classes-btn'));
    const mobileClassLink = within(screen.getByTestId('student-mobile-more-sheet')).getByRole('link', {
      name: /IELTS Morning/i,
    });
    expect(mobileClassLink).toHaveAttribute('href', '/student/classes/c1');
    fireEvent.click(mobileClassLink);
    expect(screen.getByTestId('loc-full')).toHaveTextContent('/student/classes/c1');
    expect(document.activeElement).not.toBe(toggleBtn);

    // Phone Avatar sheet links
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    const avatarSheet = screen.getByTestId('student-mobile-avatar-sheet');
    expect(within(avatarSheet).getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile');
    expect(within(avatarSheet).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/student/settings');
  });

  it('supports same-pathname Library GlobalSearch handoff, preserves explicit null state, and preserves Live Now handshake', async () => {
    renderLayout('/student/library');
    const initialKey = screen.getByTestId('loc-key').textContent;

    // Open GlobalSearch via Ctrl+K and trigger same-pathname Library handoff without force: true
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Library Handoff' }));
    expect(screen.getByTestId('loc-full')).toHaveTextContent('/student/library?q=Unit+2&preview=mat-9&previewKind=reading');
    expect(screen.getByTestId('loc-key').textContent).not.toBe(initialKey);
    expect(screen.getByTestId('loc-state-json')).toHaveTextContent('"materialId":"mat-9"');

    // Explicit state: null on STUDENT_DASHBOARD must be preserved (not overwritten with intentional home state)
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Explicit Null Home State' }));
    expect(screen.getByTestId('loc-full')).toHaveTextContent('/student/dashboard');
    expect(screen.getByTestId('loc-intentional-home')).toHaveTextContent('false');
    expect(screen.getByTestId('loc-state-json')).toHaveTextContent('null');

    // Live Now join from desktop nav preserves verifyLiveSessionActive + sessionService.setPlayerData
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    fireEvent.click(within(screen.getByTestId('student-desktop-nav-overlay')).getByRole('menuitem', {
      name: /Listening Live Quiz/i,
    }));

    await waitFor(() => {
      expect(mocks.verifyLiveSessionActive).toHaveBeenCalledWith('LIVE77');
      expect(mocks.setPlayerData).toHaveBeenCalledWith('stu-1', 'An Nguyen', 'LIVE77');
      expect(screen.getByTestId('loc-full')).toHaveTextContent('/student-wait/LIVE77');
    });
  });
});
