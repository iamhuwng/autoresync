import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AcademicRecordPage } from './AcademicRecordPage';
import { ResultHandleClientError } from '../services/resultHandleClient';

const {
  mockResolveResultHandle,
  mockMintResultHandle,
  mockToastError,
  slidePanelSpy,
} = vi.hoisted(() => ({
  mockResolveResultHandle: vi.fn(),
  mockMintResultHandle: vi.fn(),
  mockToastError: vi.fn(),
  slidePanelSpy: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ user: { uid: 'student-1' }, profile: { role: 'student' } }),
}));

vi.mock('../hooks/useAppNavigate', () => ({
  useAppNavigate: () => ({ navigateTo: vi.fn(), goBack: vi.fn() }),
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

vi.mock('../hooks/useAIStatus', () => ({
  useAIStatus: () => [{ maintenance: false, loaded: true }],
}));

vi.mock('@/core/platform', () => ({
  useScreenSize: () => ({ isMobile: false }),
}));

vi.mock('../services/studentViewState.service', () => ({
  loadStudentViewState: vi.fn(async () => null),
  saveStudentViewState: vi.fn(async () => {}),
}));

vi.mock('../services/progressiveFeedback.service', () => ({
  getProgressiveFeedback: vi.fn(async () => null),
  refreshProgressiveFeedback: vi.fn(async () => null),
}));

vi.mock('@/services/academicRecordService', () => ({
  getLatestResultPerTest: (items: unknown[]) => items,
  getThcsProgress: vi.fn(async () => null),
  isPermissionDeniedError: () => false,
}));

vi.mock('../services/academicRecordBookResults.service', () => ({
  deriveAcademicRecordBookResults: () => [],
}));

vi.mock('../components/student/academic-record', () => ({
  ACADEMIC_RECORD_PERIOD_OPTIONS: [{ value: 'all', label: 'All Time' }],
  AcademicRecordBooksLens: () => null,
  AcademicRecordCourseLens: () => null,
  AcademicRecordIeltsLens: () => null,
  AcademicRecordOverview: () => <div data-testid="overview" />,
  AcademicRecordThcsLens: () => null,
  ProgressiveFeedbackOverlay: () => null,
  academicRecordFeedbackCache: new Map(),
  academicRecordResultsCache: new Map(),
  academicRecordThcsCache: new Map(),
  clearAcademicRecordCachesForStudent: vi.fn(),
  buildAcademicActivity: () => [],
  buildAcademicProgramTrends: () => [],
  computeOverviewMetrics: () => ({}),
  fetchAcademicRecordResults: vi.fn(async () => []),
  filterAuthorizedAcademicResults: () => ({
    visibleResults: [],
    lockedResultIds: new Set<string>(),
    releasedResultIds: new Set<string>(),
  }),
  getAcademicRecordResultsCacheKey: (uid: string, period: string) => `${uid}:${period}`,
  getAcademicBookKey: () => '',
  getIeltsSkill: () => null,
  preloadAcademicRecordPageData: vi.fn(),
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

vi.mock('../components/ai/AIMaintenanceBanner', () => ({
  default: () => null,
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
      <div data-testid="deferred-slide-panel">
        <span data-testid="panel-result-id">{props.resultId}</span>
        <button type="button" onClick={() => props.onAttemptSelect?.('raw-attempt-2')}>
          Switch Attempt
        </button>
      </div>
    );
  },
}));

const SearchEcho: React.FC = () => {
  const location = useLocation();
  return <div data-testid="current-search">{location.search}</div>;
};

const HANDLE_1 = `rh1_k1_${'1'.repeat(56)}`;
const HANDLE_2 = `rh1_k1_${'2'.repeat(56)}`;

describe('AcademicRecordPage opaque handle dual-read and attempt switching', () => {
  beforeEach(() => {
    mockResolveResultHandle.mockReset();
    mockMintResultHandle.mockReset();
    mockToastError.mockReset();
    slidePanelSpy.mockReset();
  });

  const renderPage = (initialUrl: string) =>
    render(
      <MemoryRouter initialEntries={[initialUrl]}>
        <Routes>
          <Route
            path="/student/academic-record"
            element={(
              <>
                <AcademicRecordPage />
                <SearchEcho />
              </>
            )}
          />
        </Routes>
      </MemoryRouter>,
    );

  it('shows resolving guard before mounting DeferredResultSlidePanel and preserves opaque handles across attempt switch', async () => {
    let resolvePending!: (value: { kind: 'rtdb_result'; resultId: string }) => void;
    mockResolveResultHandle.mockImplementationOnce(
      () => new Promise((resolve) => { resolvePending = resolve; }),
    );
    mockResolveResultHandle.mockResolvedValue({ kind: 'rtdb_result', resultId: 'raw-attempt-2' });
    mockMintResultHandle.mockResolvedValue(HANDLE_2);

    renderPage(`/student/academic-record?result=${HANDLE_1}`);

    // While resolving: loading guard shown and DeferredResultSlidePanel is NOT mounted yet!
    expect(screen.getByTestId('academic-record-handle-resolving')).toBeTruthy();
    expect(screen.queryByTestId('deferred-slide-panel')).toBeNull();
    expect(slidePanelSpy).not.toHaveBeenCalled();

    // Resolve handle -> DeferredResultSlidePanel receives decrypted raw-attempt-1
    resolvePending({ kind: 'rtdb_result', resultId: 'raw-attempt-1' });
    await waitFor(() => {
      expect(screen.getByTestId('panel-result-id').textContent).toBe('raw-attempt-1');
    });

    // Switch attempt -> mints HANDLE_2 and updates ?result=HANDLE_2 (never raw-attempt-2!)
    fireEvent.click(screen.getByText('Switch Attempt'));
    await waitFor(() => {
      expect(screen.getByTestId('current-search').textContent).toBe(`?result=${HANDLE_2}`);
    });
    expect(mockMintResultHandle).toHaveBeenCalledWith({ kind: 'rtdb_result', resultId: 'raw-attempt-2' });
  });

  it('fails closed with error toast and never overwrites opaque ?result= with raw ID when attempt mint fails', async () => {
    mockResolveResultHandle.mockResolvedValue({ kind: 'rtdb_result', resultId: 'raw-attempt-1' });
    mockMintResultHandle.mockRejectedValue(new ResultHandleClientError('server_unavailable', 503));

    renderPage(`/student/academic-record?result=${HANDLE_1}`);
    await waitFor(() => expect(screen.getByTestId('panel-result-id').textContent).toBe('raw-attempt-1'));

    fireEvent.click(screen.getByText('Switch Attempt'));
    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect(screen.getByTestId('current-search').textContent).toBe(`?result=${HANDLE_1}`);
  });

  it('renders fail-closed error dialog when opaque handle resolution returns 403', async () => {
    mockResolveResultHandle.mockRejectedValue(new ResultHandleClientError('forbidden', 403));

    renderPage(`/student/academic-record?result=${HANDLE_1}`);
    await waitFor(() => {
      expect(screen.getByTestId('academic-record-handle-error').textContent).toContain(
        'You do not have access to this result.',
      );
    });
    expect(screen.queryByTestId('deferred-slide-panel')).toBeNull();
  });
});
