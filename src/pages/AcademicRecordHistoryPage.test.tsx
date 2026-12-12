import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import AcademicRecordHistoryPage from './AcademicRecordHistoryPage';
import { resetAcademicRecordCachesForTests } from '../components/student/academic-record';

const {
  mockResults,
  navigateToMock,
  trackActionMock,
  useResolvedStudentHomeworkListMock,
  getFilteredResultsMock,
} = vi.hoisted(() => ({
  mockResults: [
    {
      resultId: 'res-reading-dec',
      testId: 't-read',
      testTitle: 'Cambridge 18 Reading Test 2',
      testType: 'reading',
      testSkill: 'reading',
      percentage: 75,
      bandScore: 6.5,
      submittedAt: Date.UTC(2026, 11, 8),
      questionResults: [],
    },
    {
      resultId: 'res-locked-hw',
      testId: 't-locked',
      testTitle: 'Locked Homework Reading',
      testType: 'reading',
      testSkill: 'reading',
      percentage: 95,
      bandScore: 8.5,
      submittedAt: Date.UTC(2026, 11, 9),
      context: { type: 'homework' },
      questionResults: [],
    },
    {
      resultId: 'res-thcs-nov',
      testId: 't-thcs',
      testTitle: 'English 8 Unit 4',
      testType: 'THCS-THPT',
      testSkill: 'mixed',
      percentage: 85,
      submittedAt: Date.UTC(2026, 10, 15),
      thcsData: { scaledScore: 8.5, gradeLevel: 8, examType: 'unit_test' },
      questionResults: [],
    },
  ] as any[],
  navigateToMock: vi.fn(),
  trackActionMock: vi.fn(),
  useResolvedStudentHomeworkListMock: vi.fn(),
  getFilteredResultsMock: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'stu-1' },
    profile: { role: 'student', displayName: 'Minh Anh' },
    loading: false,
  }),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: navigateToMock }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: trackActionMock }),
}));

vi.mock('@/core/platform', () => ({
  useScreenSize: () => ({ isMobile: false, width: 1366, height: 768 }),
}));

vi.mock('../context/StudentShellDataContext', () => ({
  useResolvedStudentHomeworkList: (...args: unknown[]) => useResolvedStudentHomeworkListMock(...args),
}));

vi.mock('@/services/academicRecordService', () => ({
  getFilteredResults: (...args: unknown[]) => getFilteredResultsMock(...args),
  getThcsProgress: vi.fn().mockResolvedValue(null),
  isPermissionDeniedError: (err: unknown) => {
    if (!err || typeof err !== 'object') return false;
    const rec = err as { code?: string; isPermissionDenied?: boolean; message?: string };
    return (
      rec.isPermissionDenied === true
      || rec.code === 'PERMISSION_DENIED'
      || rec.code === 'permission-denied'
      || Boolean(rec.message && /permission[_ -]?denied/i.test(rec.message))
    );
  },
}));

vi.mock('@/services/progressiveFeedback.service', () => ({
  getProgressiveFeedback: vi.fn().mockResolvedValue(null),
}));

vi.mock('../services/studentViewState.service', () => ({
  loadStudentViewState: vi.fn().mockResolvedValue(null),
  saveStudentViewState: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => (
    <div className="student-view-root student-workspace-shell">{children}</div>
  ),
}));

vi.mock('../components/results/DeferredResultSlidePanel', () => ({
  DeferredResultSlidePanel: ({
    resultId,
    onClose,
    onAttemptSelect,
    lockedResultIds,
  }: {
    resultId: string;
    onClose: () => void;
    onAttemptSelect?: (nextId: string) => void;
    lockedResultIds?: ReadonlySet<string>;
  }) => (
    <div data-testid="mock-slide-panel">
      <span data-testid="panel-result-id">{resultId}</span>
      <span data-testid="panel-has-locked">{String(lockedResultIds?.has('res-locked-hw') ?? false)}</span>
      <button type="button" onClick={() => onAttemptSelect?.('res-reading-dec-v2')}>
        Switch Attempt
      </button>
      <button type="button" onClick={onClose}>
        Close Panel
      </button>
    </div>
  ),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

describe('AcademicRecordHistoryPage (PRD 0064 Task 4.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetAcademicRecordCachesForTests();
    getFilteredResultsMock.mockResolvedValue(mockResults);
    useResolvedStudentHomeworkListMock.mockReturnValue({
      homeworkItems: [
        {
          homework: { id: 'hw-locked-1' },
          canViewFeedback: false,
          latestSubmission: { resultId: 'res-locked-hw' },
          allSubmissions: [{ resultId: 'res-locked-hw' }],
        },
      ],
      isLoading: false,
      error: null,
    });
  });

  it('renders month-grouped history, hides locked homework results, and syncs ?result= on open/attempt-switch/close', async () => {
    render(
      <MemoryRouter initialEntries={['/student/academic-record/history']}>
        <Routes>
          <Route
            path="/student/academic-record/history"
            element={
              <>
                <AcademicRecordHistoryPage />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('history-month-2026-12')).toBeInTheDocument();
    expect(screen.getByTestId('history-month-2026-11')).toBeInTheDocument();
    expect(screen.getByText('Cambridge 18 Reading Test 2')).toBeInTheDocument();
    expect(screen.getByText('English 8 Unit 4')).toBeInTheDocument();
    // Locked homework score must not leak
    expect(screen.queryByText('Locked Homework Reading')).not.toBeInTheDocument();

    // Open a row -> ?result= synced and lockedResultIds forwarded
    fireEvent.click(screen.getByTestId('history-row-res:res-reading-dec'));
    expect(await screen.findByTestId('panel-result-id')).toHaveTextContent('res-reading-dec');
    expect(screen.getByTestId('panel-has-locked')).toHaveTextContent('true');
    expect(screen.getByTestId('location-search')).toHaveTextContent('?result=res-reading-dec');

    // Attempt switch -> ?result= updates cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Switch Attempt' }));
    await waitFor(() => {
      expect(screen.getByTestId('location-search')).toHaveTextContent('?result=res-reading-dec-v2');
    });

    // Close -> clears ?result=
    fireEvent.click(screen.getByRole('button', { name: 'Close Panel' }));
    await waitFor(() => {
      expect(screen.queryByTestId('mock-slide-panel')).not.toBeInTheDocument();
      expect(screen.getByTestId('location-search')).toHaveTextContent('');
    });
  });

  it('filters by track (THCS / IELTS) and IELTS skill', async () => {
    render(
      <MemoryRouter initialEntries={['/student/academic-record/history']}>
        <Routes>
          <Route path="/student/academic-record/history" element={<AcademicRecordHistoryPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByText('Cambridge 18 Reading Test 2');

    fireEvent.click(screen.getByTestId('history-track-thcs'));
    expect(screen.queryByText('Cambridge 18 Reading Test 2')).not.toBeInTheDocument();
    expect(screen.getByText('English 8 Unit 4')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('history-track-ielts'));
    expect(screen.getByText('Cambridge 18 Reading Test 2')).toBeInTheDocument();
    expect(screen.queryByText('English 8 Unit 4')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('history-skill-writing'));
    expect(screen.queryByText('Cambridge 18 Reading Test 2')).not.toBeInTheDocument();
    expect(screen.getByText('No recorded results in this view')).toBeInTheDocument();
  });

  it('clears cached history rows fail-closed on PERMISSION_DENIED and preserves them + Retry on transient errors (#2)', async () => {
    const first = render(
      <MemoryRouter initialEntries={['/student/academic-record/history']}>
        <Routes>
          <Route path="/student/academic-record/history" element={<AcademicRecordHistoryPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Cambridge 18 Reading Test 2')).toBeInTheDocument();
    first.unmount();

    getFilteredResultsMock.mockRejectedValueOnce(new Error('Network down'));
    const transient = render(
      <MemoryRouter initialEntries={['/student/academic-record/history']}>
        <Routes>
          <Route path="/student/academic-record/history" element={<AcademicRecordHistoryPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Could not load result history/i)).toBeInTheDocument();
    expect(screen.getByText('Cambridge 18 Reading Test 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try again|Retry/i })).toBeInTheDocument();
    transient.unmount();

    getFilteredResultsMock.mockRejectedValueOnce(
      Object.assign(new Error('PERMISSION_DENIED'), { code: 'PERMISSION_DENIED', isPermissionDenied: true }),
    );
    render(
      <MemoryRouter initialEntries={['/student/academic-record/history']}>
        <Routes>
          <Route path="/student/academic-record/history" element={<AcademicRecordHistoryPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Access unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Cambridge 18 Reading Test 2')).not.toBeInTheDocument();
  });
});
