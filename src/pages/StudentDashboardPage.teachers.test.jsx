import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { BrowserRouter } from 'react-router-dom';
import { ToastContainer } from '../components/modern/ToastNotification';
import StudentDashboardPage from './StudentDashboardPage';
import * as studentShellHooks from '../hooks/useStudentShellData';
import * as platformHooks from '../core/platform';
import * as testResultsService from '../services/testResults.service';
import { sessionService } from '../services/sessionService';
import { storage } from '../core/platform/storage';
import {
  resetStudentHomeLayoutPreferenceCacheForTest,
  saveStudentHomeLayoutPreference,
} from '../services/studentHomeLayoutPreference.service';

const { mockNavigateTo, mockRefreshClasses, mockRefreshHomeworkData, mockGetDocs } = vi.hoisted(() => ({
  mockNavigateTo: vi.fn(),
  mockRefreshClasses: vi.fn(),
  mockRefreshHomeworkData: vi.fn(),
  mockGetDocs: vi.fn(),
}));

const renderWithProviders = (ui) => render(
  <BrowserRouter>
    {ui}
    <ToastContainer />
  </BrowserRouter>,
);

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      uid: 'student-123',
      email: 'student@test.com',
      displayName: 'Test Student',
    },
    profile: {
      displayName: 'Test Student',
      avatarUrl: null,
    },
  }),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({
    currentPath: '/student/dashboard',
    navigateTo: mockNavigateTo,
  }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({
    trackAction: vi.fn(),
  }),
}));

vi.mock('../core/platform', async () => {
  const actual = await vi.importActual('../core/platform');
  return {
    ...actual,
    useScreenSize: vi.fn(),
    useDocumentTitle: vi.fn(),
  };
});

vi.mock('../hooks/useStudentShellData', () => ({
  useStudentShellData: vi.fn(),
}));

vi.mock('../context/StudentShellDataContext', () => ({
  useResolvedStudentShellData: () => studentShellHooks.useStudentShellData(),
  useStudentShellDataContext: () => studentShellHooks.useStudentShellData(),
}));

vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }) => <div data-testid="student-layout-mock">{children}</div>,
}));

vi.mock('../components/results/DeferredResultSlidePanel', () => ({
  DeferredResultSlidePanel: ({ resultId, onClose }) => (
    <div data-testid="result-slide-panel" data-result-id={resultId}>
      <button onClick={onClose}>Close Panel</button>
    </div>
  ),
}));

vi.mock('../services/firebase', () => ({
  auth: { currentUser: null },
  database: {},
  firestore: {},
  db: {},
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  getDocs: (...args) => mockGetDocs(...args),
}));

vi.mock('../services/testResults.service', () => ({
  getStudentResults: vi.fn(),
}));

vi.mock('../services/sessionService', () => ({
  sessionService: {
    setPlayerData: vi.fn(),
  },
}));

vi.mock('../services/liveSessionVerification', () => ({
  verifyLiveSessionActive: vi.fn().mockResolvedValue({ active: true }),
}));

vi.mock('../hooks/solo/useSoloAutoSave', () => ({
  cleanupExpiredProgress: vi.fn(),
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
  refreshClasses: mockRefreshClasses,
  refreshHomeworkData: mockRefreshHomeworkData,
  ...overrides,
});

describe('StudentDashboardPage (PRD 0064 Home)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await storage.clear();
    resetStudentHomeLayoutPreferenceCacheForTest();
    vi.mocked(platformHooks.useScreenSize).mockReturnValue({
      isMobile: false,
      isTablet: false,
      isDesktop: true,
      isStudentDesktop: true,
      width: 1280,
      height: 800,
    });
    mockRefreshClasses.mockResolvedValue(undefined);
    mockRefreshHomeworkData.mockResolvedValue(undefined);
    mockGetDocs.mockResolvedValue({ docs: [] });
    vi.mocked(testResultsService.getStudentResults).mockResolvedValue([]);
    studentShellHooks.useStudentShellData.mockReturnValue(makeShellData());
  });

  it('renders Beside-agenda desktop Home with caught-up states and no Create Event button (HM-1, HM-2, HM-6, PR-4)', async () => {
    await saveStudentHomeLayoutPreference('beside', 'student-123');
    renderWithProviders(<StudentDashboardPage />);

    await waitFor(() => {
      expect(screen.getByTestId('home-desktop-beside-agenda')).toBeInTheDocument();
      expect(screen.getByTestId('home-attention-caught-up')).toBeInTheDocument();
      expect(screen.getByTestId('home-assigned-caught-up')).toHaveTextContent('No homework due · View Homework');
      expect(screen.getByTestId('home-independent-learning')).toBeInTheDocument();
      expect(screen.getByTestId('home-review-improve')).toBeInTheDocument();
    });

    // PR-4: no nonfunctional Create Event button
    expect(screen.queryByRole('button', { name: /create event|add event|\+ study/i })).not.toBeInTheDocument();
  });

  it('renders Above-agenda desktop Home with flanking flourishes when selected, and supports Random default per visit', async () => {
    await saveStudentHomeLayoutPreference('above', 'student-123');
    const { unmount } = renderWithProviders(<StudentDashboardPage />);

    await waitFor(() => {
      expect(screen.getByTestId('home-desktop-above-agenda')).toBeInTheDocument();
      expect(screen.getByTestId('home-attention-flourish-left')).toBeInTheDocument();
      expect(screen.getByTestId('home-attention-flourish-right')).toBeInTheDocument();
      expect(screen.getByTestId('home-attention-pyramid')).toHaveAttribute('data-layout-mode', 'above');
    });

    unmount();

    // Default 'random' resolves cleanly to 'above' when random roll >= 0.5 and 'beside' when < 0.5
    await storage.clear();
    resetStudentHomeLayoutPreferenceCacheForTest();
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.8);
    const second = renderWithProviders(<StudentDashboardPage />);
    await waitFor(() => {
      expect(screen.getByTestId('home-desktop-above-agenda')).toBeInTheDocument();
    });
    second.unmount();

    randomSpy.mockReturnValue(0.2);
    renderWithProviders(<StudentDashboardPage />);
    await waitFor(() => {
      expect(screen.getByTestId('home-desktop-beside-agenda')).toBeInTheDocument();
      expect(screen.queryByTestId('home-attention-flourish-left')).not.toBeInTheDocument();
    });
    randomSpy.mockRestore();
  });

  it('ranks live sessions first in Attention pyramid, supports multi-live discovery, and preserves setPlayerData handshake (HM-3, HM-4)', async () => {
    studentShellHooks.useStudentShellData.mockReturnValue(
      makeShellData({
        classLiveSessions: [
          {
            code: 'LIVE1',
            classId: 'cls-1',
            className: 'IELTS Class',
            createdAt: Date.now(),
            mode: 'test',
            status: 'in-progress',
            title: 'Live IELTS Reading',
          },
          {
            code: 'LIVE2',
            classId: 'cls-2',
            className: 'THCS Class',
            createdAt: Date.now() - 1000,
            mode: 'test',
            status: 'waiting',
            title: 'Live Grammar Drill',
          },
        ],
      }),
    );

    renderWithProviders(<StudentDashboardPage />);

    expect(await screen.findByTestId('home-multi-live-trigger')).toHaveTextContent('2 live sessions active');
    const firstItem = screen.getByTestId('home-attention-item-0');
    expect(firstItem).toHaveTextContent('Live IELTS Reading');

    fireEvent.click(firstItem);
    await waitFor(() => {
      expect(sessionService.setPlayerData).toHaveBeenCalledWith('student-123', 'Test Student', 'LIVE1');
      expect(mockNavigateTo).toHaveBeenCalledWith(
        'STUDENT_WAITING',
        { gameSessionId: 'LIVE1' },
        { reason: 'home_attention_live_join' },
      );
    });
  });

  it('orders phone Home situationally: Attention first when overdue/live, Today first otherwise (HM-5)', async () => {
    vi.mocked(platformHooks.useScreenSize).mockReturnValue({
      isMobile: true,
      isTablet: false,
      isDesktop: false,
      isStudentDesktop: false,
      width: 375,
      height: 812,
    });

    const { rerender } = renderWithProviders(<StudentDashboardPage />);
    expect(screen.getByTestId('home-mobile-situational-stack')).toHaveAttribute('data-order', 'today-first');

    studentShellHooks.useStudentShellData.mockReturnValue(
      makeShellData({
        homeworkItems: [
          {
            status: 'overdue',
            isOverdue: true,
            canSubmit: true,
            canViewFeedback: false,
            effectiveDueDate: Date.now() - 3600_000,
            homework: {
              id: 'hw-overdue',
              title: 'Overdue Essay',
              status: 'active',
              scheduling: { dueDate: Date.now() - 3600_000 },
              config: { lateSubmissionAllowed: true },
              target: { className: 'IELTS Class' },
            },
          },
        ],
      }),
    );

    rerender(
      <BrowserRouter>
        <StudentDashboardPage />
        <ToastContainer />
      </BrowserRouter>,
    );

    expect(screen.getByTestId('home-mobile-situational-stack')).toHaveAttribute('data-order', 'attention-first');
  });

  it('shows accurate Assigned Work counts and navigates to Homework with explicit intent (HM-6)', async () => {
    const now = Date.now();
    studentShellHooks.useStudentShellData.mockReturnValue(
      makeShellData({
        homeworkItems: [
          {
            status: 'overdue',
            isOverdue: true,
            canSubmit: true,
            canViewFeedback: false,
            effectiveDueDate: now - 3600_000,
            homework: {
              id: 'hw-1',
              title: 'Overdue Task',
              status: 'active',
              scheduling: { dueDate: now - 3600_000 },
              config: { lateSubmissionAllowed: true },
            },
          },
          {
            status: 'not_started',
            isOverdue: false,
            canSubmit: true,
            canViewFeedback: false,
            effectiveDueDate: now + 3 * 86_400_000,
            homework: {
              id: 'hw-2',
              title: 'Next Week Task',
              status: 'active',
              scheduling: { dueDate: now + 3 * 86_400_000 },
              config: { lateSubmissionAllowed: false },
            },
          },
        ],
      }),
    );

    renderWithProviders(<StudentDashboardPage />);

    const dueTile = await screen.findByTestId('home-assigned-due-tile');
    const upcomingTile = screen.getByTestId('home-assigned-upcoming-tile');
    expect(dueTile).toHaveTextContent('1');
    expect(upcomingTile).toHaveTextContent('1');

    fireEvent.click(dueTile);
    expect(mockNavigateTo).toHaveBeenCalledWith('STUDENT_HOMEWORK', undefined, {
      reason: 'home_assigned_work_filter',
      state: {
        intent: {
          view: 'outstanding',
          deadline: 'due_today_or_overdue',
        },
      },
    });
  });

  it('shows Independent learning Q42 switcher for real saved sessions and Review & Improve native scales with program switcher (HM-7, HM-8)', async () => {
    await storage.set('solo_progress_v2__self_study__student-123__mat-1', {
      studentId: 'student-123',
      materialId: 'mat-1',
      materialTitle: 'Cambridge 18 Reading 1',
      answers: { 1: 'A', 2: 'B' },
      totalQuestions: 10,
      lastSavedAt: Date.now() - 1000,
    });
    await storage.set('solo_progress_v2__self_study__student-123__mat-2', {
      studentId: 'student-123',
      materialId: 'mat-2',
      materialTitle: 'THCS Unit 4 Practice',
      answers: { 1: 'C' },
      totalQuestions: 5,
      lastSavedAt: Date.now() - 5000,
    });

    vi.mocked(testResultsService.getStudentResults).mockResolvedValue([
      {
        resultId: 'res-ielts-2',
        testTitle: 'IELTS Listening Test 2',
        testType: 'ielts',
        testSkill: 'listening',
        bandScore: 7.5,
        submittedAt: Date.now() - 1000,
      },
      {
        resultId: 'res-ielts-1',
        testTitle: 'IELTS Listening Test 1',
        testType: 'ielts',
        testSkill: 'listening',
        bandScore: 7.0,
        submittedAt: Date.now() - 86_400_000,
      },
      {
        resultId: 'res-thcs-1',
        testTitle: 'Midterm Grade 9',
        testType: 'thcs-thpt',
        totalScore: 8.5,
        maxScore: 10,
        submittedAt: Date.now() - 2000,
      },
    ]);

    renderWithProviders(<StudentDashboardPage />);

    // Independent learning switcher
    expect(await screen.findByText('Cambridge 18 Reading 1')).toBeInTheDocument();
    expect(screen.getByTestId('home-independent-switcher')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next unfinished activity' }));
    expect(screen.getByText('THCS Unit 4 Practice')).toBeInTheDocument();

    // Review & improve native scale + program switcher
    expect(await screen.findByTestId('home-review-native-score')).toHaveTextContent('Band 7.5');
    expect(screen.getByText('+0.5 band vs previous')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'THCS-THPT' }));
    expect(screen.getByTestId('home-review-native-score')).toHaveTextContent('8.5/10');

    fireEvent.click(screen.getByTestId('home-review-open-result-btn'));
    expect(screen.getByTestId('result-slide-panel')).toHaveAttribute('data-result-id', 'res-thcs-1');
  });
});
