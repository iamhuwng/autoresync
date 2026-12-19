import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import AcademicRecordHistoryPage from './AcademicRecordHistoryPage';
import { createBookResultRouteHandle } from '../services/bookResult.browser';
import { ResultHandleClientError } from '../services/resultHandleClient';

const {
  mockResolveResultHandle,
  mockMintResultHandle,
  mockToastError,
  mockNavigateTo,
  slidePanelSpy,
} = vi.hoisted(() => ({
  mockResolveResultHandle: vi.fn(),
  mockMintResultHandle: vi.fn(),
  mockToastError: vi.fn(),
  mockNavigateTo: vi.fn(),
  slidePanelSpy: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ user: { uid: 'student-1' }, profile: { role: 'student' } }),
}));

vi.mock('../hooks/useAppNavigate', () => ({
  useAppNavigate: () => ({ navigateTo: mockNavigateTo, goBack: vi.fn() }),
}));

vi.mock('../context/StudentShellDataContext', () => ({
  useResolvedStudentHomeworkList: () => ({
    homeworkItems: [],
    isLoading: false,
    error: null,
  }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));

vi.mock('@/core/platform', () => ({
  useScreenSize: () => ({ isMobile: false }),
}));

vi.mock('../services/studentViewState.service', () => ({
  loadStudentViewState: vi.fn(async () => null),
  saveStudentViewState: vi.fn(async () => {}),
}));

vi.mock('@/services/academicRecordService', () => ({
  isPermissionDeniedError: () => false,
}));

vi.mock('../services/academicRecordBookResults.service', () => ({
  deriveAcademicRecordBookResults: () => [],
}));

const BOOK_HANDLE = createBookResultRouteHandle({
  bookId: 'book-1',
  studentId: 'student-1',
  groupKey: 'g_activity_1',
  homeworkId: 'hw-1',
});

vi.mock('../components/student/academic-record', () => ({
  ACADEMIC_RECORD_PERIOD_OPTIONS: [{ value: 'all', label: 'All Time' }],
  IELTS_SKILL_META: [],
  AcademicRecordPaper: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AcademicRecordSplit: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AcademicRecordMonthRows: (props: {
    onOpen: (entry: unknown) => void;
  }) => (
    <div data-testid="history-rows">
      <button
        type="button"
        onClick={() => props.onOpen({ kind: 'assessment', resultId: 'raw-history-1' })}
      >
        Open History Row
      </button>
      <button
        type="button"
        onClick={() => props.onOpen({
          kind: 'book',
          bookRow: {
            homeworkId: 'hw-1',
            activityId: 'act-1',
            resultHandle: BOOK_HANDLE,
          },
        })}
      >
        Open History Book
      </button>
    </div>
  ),
  academicRecordResultsCache: new Map(),
  buildMonthGroupedHistoryItems: () => [{
    key: '2026-12',
    label: 'December 2026',
    entries: [{ kind: 'assessment', resultId: 'raw-history-1' }],
  }],
  clearAcademicRecordCachesForStudent: vi.fn(),
  fetchAcademicRecordResults: vi.fn(async () => []),
  filterAuthorizedAcademicResults: () => ({
    visibleResults: [],
    lockedResultIds: new Set<string>(),
    releasedResultIds: new Set<string>(),
  }),
  getAcademicRecordResultsCacheKey: (uid: string, period: string) => `${uid}:${period}`,
}));

vi.mock('../components/student/academic-record/useAcademicRecordSheet', () => ({
  useAcademicRecordSheet: () => ({
    ref: { current: null },
    getPosition: () => 0,
    restore: vi.fn(),
  }),
}));

vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('../components/student/ui', () => ({
  StudentMarkedHeading: ({ children }: { children: React.ReactNode }) => <h1>{children}</h1>,
  StudentOverlaySurface: () => null,
  StudentSectionState: () => null,
}));

vi.mock('../components/modern', () => ({
  toast: {
    info: vi.fn(),
    warning: vi.fn(),
    success: vi.fn(),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

vi.mock('../services/resultHandleClient', async () => {
  const actual = await vi.importActual<typeof import('../services/resultHandleClient')>('../services/resultHandleClient');
  return {
    ...actual,
    resolveResultHandle: (...args: unknown[]) => mockResolveResultHandle(...args),
    mintResultHandle: (...args: unknown[]) => mockMintResultHandle(...args),
  };
});

vi.mock('../components/results/DeferredResultSlidePanel', () => ({
  DeferredResultSlidePanel: (props: {
    resultId: string;
    onAttemptSelect?: (id: string) => void;
    onClose: () => void;
  }) => {
    slidePanelSpy(props.resultId);
    return (
      <div data-testid="history-slide-panel">
        <span data-testid="history-panel-result-id">{props.resultId}</span>
        <button type="button" onClick={() => props.onAttemptSelect?.('raw-history-2')}>
          Switch History Attempt
        </button>
      </div>
    );
  },
}));

const SearchEcho: React.FC = () => {
  const location = useLocation();
  return <div data-testid="history-search">{location.search}</div>;
};

const HANDLE_1 = `rh1_k1_${'a'.repeat(56)}`;
const HANDLE_2 = `rh1_k1_${'b'.repeat(56)}`;

describe('AcademicRecordHistoryPage opaque handle dual-read and fail-closed cutover', () => {
  beforeEach(() => {
    mockResolveResultHandle.mockReset();
    mockMintResultHandle.mockReset();
    mockToastError.mockReset();
    mockNavigateTo.mockReset();
    slidePanelSpy.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const renderPage = (initialUrl: string) =>
    render(
      <MemoryRouter initialEntries={[initialUrl]}>
        <Routes>
          <Route
            path="/student/academic-record/history"
            element={(
              <>
                <AcademicRecordHistoryPage />
                <SearchEcho />
              </>
            )}
          />
        </Routes>
      </MemoryRouter>,
    );

  it('resolves ?result=rh1_ with loading guard and preserves opaque handles across attempt switch', async () => {
    let resolvePending!: (value: { kind: 'rtdb_result'; resultId: string }) => void;
    mockResolveResultHandle.mockImplementationOnce(
      () => new Promise((resolve) => { resolvePending = resolve; }),
    );
    mockResolveResultHandle.mockResolvedValue({ kind: 'rtdb_result', resultId: 'raw-history-2' });
    mockMintResultHandle.mockResolvedValue(HANDLE_2);

    renderPage(`/student/academic-record/history?result=${HANDLE_1}`);

    expect(screen.getByTestId('academic-record-history-handle-resolving')).toBeTruthy();
    expect(screen.queryByTestId('history-slide-panel')).toBeNull();

    resolvePending({ kind: 'rtdb_result', resultId: 'raw-history-1' });
    await waitFor(() => {
      expect(screen.getByTestId('history-panel-result-id').textContent).toBe('raw-history-1');
    });

    fireEvent.click(screen.getByText('Switch History Attempt'));
    await waitFor(() => {
      expect(screen.getByTestId('history-search').textContent).toBe(`?result=${HANDLE_2}`);
    });
  });

  it('mints rh1_ on history row and book click and fails closed on 403', async () => {
    vi.stubEnv('VITE_RESULT_HANDLE_WORKER_URL', 'https://luyentap-result-handles-spare.iamhuwng.workers.dev');
    mockMintResultHandle.mockResolvedValueOnce(HANDLE_1);
    mockResolveResultHandle.mockResolvedValue({ kind: 'rtdb_result', resultId: 'raw-history-1' });

    renderPage('/student/academic-record/history');

    fireEvent.click(screen.getByText('Open History Row'));
    await waitFor(() => {
      expect(screen.getByTestId('history-search').textContent).toBe(`?result=${HANDLE_1}`);
    });

    mockMintResultHandle.mockRejectedValueOnce(new ResultHandleClientError('forbidden', 403));
    fireEvent.click(screen.getByText('Open History Book'));
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith('You do not have access to open this result.');
    });
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });
});
