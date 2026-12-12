import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { StudentLibraryPage } from './StudentLibraryPage';
import * as searchService from '../services/studentMaterialSearch.service';
import * as discoveryService from '../services/materialDiscoveryService';
import * as homeSelectors from '../components/student/home/homeSelectors';
import * as viewStateService from '../services/studentViewState.service';
import * as platformHooks from '../core/platform';

const { mockNavigateTo } = vi.hoisted(() => ({
  mockNavigateTo: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'student-1', email: 'student@test.com', displayName: 'Student One' },
    profile: { displayName: 'Student One', role: 'student' },
  }),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({
    currentPath: '/student/library',
    navigateTo: mockNavigateTo,
  }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({
    trackAction: vi.fn(),
  }),
}));

vi.mock('../core/platform', async () => {
  const actual = await vi.importActual<typeof import('../core/platform')>('../core/platform');
  return {
    ...actual,
    useScreenSize: vi.fn(),
    useDocumentTitle: vi.fn(),
  };
});

vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => (
    <div className="student-view-root student-workspace-shell">{children}</div>
  ),
}));

vi.mock('../services/studentMaterialSearch.service', async () => {
  const actual = await vi.importActual<typeof import('../services/studentMaterialSearch.service')>(
    '../services/studentMaterialSearch.service',
  );
  return {
    ...actual,
    loadAuthorizedStudentCatalogue: vi.fn(),
  };
});

vi.mock('../services/materialDiscoveryService', () => ({
  getRecommendedMaterials: vi.fn(),
  getLibraryMaterials: vi.fn().mockResolvedValue([]),
  enrichWithStudentHistory: vi.fn().mockResolvedValue([]),
}));

vi.mock('../services/soloProgress.service', () => ({
  readSoloProgress: vi.fn().mockResolvedValue({ progress: null, matchedKey: null }),
}));

vi.mock('../hooks/solo/useSoloAutoSave', () => ({
  clearSoloProgress: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../components/student/home/homeSelectors', () => ({
  loadUnfinishedIndependentActivities: vi.fn(),
}));

vi.mock('../services/studentViewState.service', () => ({
  loadStudentViewState: vi.fn(),
  saveStudentViewState: vi.fn().mockResolvedValue(undefined),
}));

const SAMPLE_CATALOGUE: searchService.StudentMaterialSearchItem[] = [
  {
    id: 'cam18-r2',
    materialId: 'cam18-r2',
    materialKind: 'full-test',
    sourceKind: 'material_summary',
    title: 'Cambridge IELTS 18 Reading Test 2',
    description: 'Academic reading test covering Stonehenge and AI.',
    skillId: 'reading',
    examType: 'ielts',
    tags: ['ielts', 'cambridge'],
    questionCount: 40,
    durationMinutes: 60,
    updatedAt: '2026-11-28T09:00:00.000Z',
    studentHistory: { attemptCount: 2, bestScore: 85, lastPracticed: 1733600000000 },
  },
  {
    id: 'thcs-g9-midterm',
    materialId: 'thcs-g9-midterm',
    materialKind: 'thcs-thpt-test',
    sourceKind: 'material_summary',
    title: 'Đề thi giữa kỳ Tiếng Anh lớp 9 — Unit 1-3',
    skillId: 'grammar',
    examType: 'thcs',
    gradeLevel: 9,
    tags: ['thcs', 'lop-9'],
    questionCount: 40,
    durationMinutes: 45,
    updatedAt: '2026-11-23T09:00:00.000Z',
  },
  {
    id: 'book-cam18',
    materialId: 'book-cam18',
    materialKind: 'book',
    sourceKind: 'public_book_readiness',
    title: 'Cambridge IELTS 18 Academic Student Book',
    tags: [],
    physicalPageCount: 144,
    updatedAt: '2026-11-18T09:00:00.000Z',
  },
];

describe('StudentLibraryPage (PRD 0064 Task 3.3, LB-1..LB-10)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(platformHooks.useScreenSize).mockReturnValue({
      isMobile: false,
      isTablet: false,
      isDesktop: true,
      isStudentDesktop: true,
      width: 1366,
      height: 768,
    });
    vi.mocked(searchService.loadAuthorizedStudentCatalogue).mockResolvedValue(SAMPLE_CATALOGUE);
    vi.mocked(homeSelectors.loadUnfinishedIndependentActivities).mockResolvedValue([
      {
        id: 'solo:cam18-r2',
        materialId: 'cam18-r2',
        title: 'Cambridge IELTS 18 Reading Test 2',
        progressLabel: '12 of 40 answered',
        percentComplete: 30,
        lastSavedAt: 1733700000000,
      },
    ]);
    vi.mocked(discoveryService.getRecommendedMaterials).mockResolvedValue([
      { id: 'thcs-g9-midterm', title: 'Đề thi giữa kỳ Tiếng Anh lớp 9 — Unit 1-3' } as never,
    ]);
    vi.mocked(viewStateService.loadStudentViewState).mockResolvedValue(null);
  });

  it('renders browse mode sections (Continue learning, Recent, Bookshelf -> All Books, Explore)', async () => {
    render(
      <MemoryRouter initialEntries={['/student/library']}>
        <StudentLibraryPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('library-continue-section')).toBeInTheDocument();
    });

    expect(screen.getByTestId('library-recent-section')).toBeInTheDocument();
    expect(screen.getByTestId('library-bookshelf-section')).toBeInTheDocument();
    expect(screen.getByTestId('library-explore-section')).toBeInTheDocument();
    expect(searchService.loadAuthorizedStudentCatalogue).toHaveBeenCalledWith(
      'student-1',
      expect.objectContaining({ forceRefresh: true }),
    );
    expect(discoveryService.getRecommendedMaterials).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('library-all-books-link'));
    expect(mockNavigateTo).toHaveBeenCalledWith(
      'STUDENT_LIBRARY_BOOKS',
      undefined,
      expect.objectContaining({ reason: 'library_bookshelf_all_books' }),
    );
  });

  it('switches to results mode on search, opens preview before launching Practice, and passes returnContext', async () => {
    render(
      <MemoryRouter initialEntries={['/student/library']}>
        <StudentLibraryPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('library-bookshelf-section')).toBeInTheDocument();
    });

    const input = screen.getByTestId('library-search-input');
    fireEvent.change(input, { target: { value: 'de thi lop 9' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByTestId('library-results-section')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('library-bookshelf-section')).not.toBeInTheDocument();

    // Tapping row opens preview — does NOT auto-start test
    fireEvent.click(screen.getByTestId('library-row-thcs-g9-midterm'));
    expect(mockNavigateTo).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.getByTestId('library-material-preview')).toBeInTheDocument();
    });

    const cta = screen.getByTestId('library-preview-primary-cta');
    await waitFor(() => expect(cta).not.toBeDisabled());
    fireEvent.click(cta);

    expect(mockNavigateTo).toHaveBeenCalledWith(
      'STUDENT_PRACTICE',
      { materialId: 'thcs-g9-midterm' },
      expect.objectContaining({
        state: expect.objectContaining({
          returnContext: expect.objectContaining({
            route: 'STUDENT_LIBRARY',
          }),
        }),
      }),
    );
  });

  it('opens Filters overlay with live result count and supports removable active filter chips', async () => {
    render(
      <MemoryRouter initialEntries={['/student/library']}>
        <StudentLibraryPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('library-filters-trigger')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('library-filters-trigger'));
    const overlay = screen.getByTestId('library-filter-overlay');
    expect(overlay).toBeInTheDocument();

    fireEvent.click(within(overlay).getByRole('button', { name: /^THCS\s*\(1\)$/i }));
    expect(screen.getByTestId('library-filter-apply')).toHaveTextContent('Show 1 result');

    fireEvent.click(screen.getByTestId('library-filter-apply'));
    expect(screen.getByTestId('library-active-chips')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Remove THCS filter/i }));
    await waitFor(() => {
      expect(screen.queryByTestId('library-active-chips')).not.toBeInTheDocument();
    });
  });

  it('honors incoming ?q= URL parameter overriding remembered view state (CJ-2)', async () => {
    vi.mocked(viewStateService.loadStudentViewState).mockResolvedValue({
      query: 'old remembered query',
      sort: 'title_asc',
      lens: 'browse',
    });

    render(
      <MemoryRouter initialEntries={['/student/library?q=cam18']}>
        <StudentLibraryPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('library-search-input')).toHaveValue('cam18');
    });
    expect(screen.getByTestId('library-row-cam18-r2')).toBeInTheDocument();
  });

  it('keeps an explicit exit path and dismisses empty search on an outside click', async () => {
    const student = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/student/library']}>
        <StudentLibraryPage />
      </MemoryRouter>,
    );

    await screen.findByTestId('library-bookshelf-section');
    const input = screen.getByTestId('library-search-input');
    const heading = screen.getByRole('heading', { name: 'Library', level: 1 });
    await student.click(input);
    expect(await screen.findByTestId('library-results-section')).toBeInTheDocument();

    await student.click(input);
    expect(screen.getByTestId('library-results-section')).toBeInTheDocument();
    await student.click(heading);
    expect(screen.queryByTestId('library-results-section')).not.toBeInTheDocument();

    await student.type(input, 'cam18');
    expect(input).toHaveValue('cam18');
    expect(await screen.findByTestId('library-row-cam18-r2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to browse' })).toBeInTheDocument();
    await student.click(screen.getByRole('button', { name: 'Back to browse' }));
    expect(screen.queryByTestId('library-results-section')).not.toBeInTheDocument();
    expect(input).toHaveFocus();

    await student.type(input, 'cam18');
    expect(await screen.findByTestId('library-row-cam18-r2')).toBeInTheDocument();
    await student.keyboard('{Escape}');
    expect(screen.queryByTestId('library-results-section')).not.toBeInTheDocument();

    await student.click(input);
    await student.type(input, 'cam18');
    await student.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByTestId('library-results-section')).toBeInTheDocument();
    await student.click(heading);
    expect(screen.queryByTestId('library-results-section')).not.toBeInTheDocument();
  });

  it('restores the search workspace when the saved search has an empty query', async () => {
    vi.mocked(viewStateService.loadStudentViewState).mockResolvedValue({
      query: '',
      lens: 'search',
    });
    render(
      <MemoryRouter initialEntries={['/student/library']}>
        <StudentLibraryPage />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('library-results-section')).toBeInTheDocument();
    expect(screen.getByTestId('library-search-input')).toHaveValue('');
  });
});
