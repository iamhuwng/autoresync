import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import StudentAllBooksPage from './StudentAllBooksPage';
import * as searchService from '../services/studentMaterialSearch.service';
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
    currentPath: '/student/library/books',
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
    clearStudentMaterialSearchCache: vi.fn(),
  };
});

vi.mock('../services/soloProgress.service', () => ({
  readSoloProgress: vi.fn().mockResolvedValue({ progress: null, matchedKey: null }),
}));

const BOOKS_CATALOGUE: searchService.StudentMaterialSearchItem[] = [
  {
    id: 'book-egiu-5th',
    materialId: 'book-egiu-5th',
    materialKind: 'book',
    sourceKind: 'material_summary',
    title: 'English Grammar in Use (5th Edition)',
    coverUrl: 'https://cdn.luyentap.example/covers/egiu-5th.jpg',
    physicalPageCount: 380,
    tags: ['grammar', 'book'],
    updatedAt: '2026-11-19T09:00:00.000Z',
  },
  {
    id: 'book-cam18-academic',
    materialId: 'book-cam18-academic',
    materialKind: 'book',
    sourceKind: 'public_book_readiness',
    title: 'Cambridge IELTS 18 Academic Student Book',
    physicalPageCount: 144,
    tags: [],
    updatedAt: '2026-11-18T09:00:00.000Z',
  },
  {
    id: 'cam18-r2',
    materialId: 'cam18-r2',
    materialKind: 'full-test',
    sourceKind: 'material_summary',
    title: 'Cambridge IELTS 18 Reading Test 2',
    tags: ['ielts'],
    updatedAt: '2026-11-28T09:00:00.000Z',
  },
];

describe('StudentAllBooksPage (PRD 0064 Task 3.4, LB-8..LB-9)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(platformHooks.useScreenSize).mockReturnValue({
      isMobile: true,
      isTablet: false,
      isDesktop: false,
      isStudentDesktop: false,
      width: 375,
      height: 812,
    });
    vi.mocked(searchService.loadAuthorizedStudentCatalogue).mockResolvedValue(BOOKS_CATALOGUE);
  });

  it('renders only authorized books with real coverUrl or editorial title-card fallback, and opens preview before reader launch', async () => {
    render(
      <MemoryRouter initialEntries={['/student/library/books']}>
        <StudentAllBooksPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('all-books-grid')).toBeInTheDocument();
    });

    expect(screen.getByTestId('library-book-card-book-egiu-5th')).toBeInTheDocument();
    expect(screen.getByTestId('library-book-card-book-cam18-academic')).toBeInTheDocument();
    // Non-book material must not appear in All Books
    expect(screen.queryByTestId('library-book-card-cam18-r2')).not.toBeInTheDocument();

    // Tapping book opens preview sheet (does NOT launch reader immediately)
    fireEvent.click(screen.getByTestId('library-book-card-book-cam18-academic'));
    expect(mockNavigateTo).not.toHaveBeenCalled();

    const openBtn = await screen.findByTestId('library-preview-primary-cta');
    expect(openBtn).toHaveTextContent('Open Book');
    fireEvent.click(openBtn);

    expect(mockNavigateTo).toHaveBeenCalledWith(
      'STUDENT_PRACTICE',
      { materialId: 'book-cam18-academic?bookSurface=public&bookId=book-cam18-academic' },
      expect.objectContaining({
        state: expect.objectContaining({
          returnContext: expect.objectContaining({
            route: 'STUDENT_LIBRARY_BOOKS',
          }),
        }),
      }),
    );
  });

  it('fails closed and clears cache on access revocation', async () => {
    vi.mocked(searchService.loadAuthorizedStudentCatalogue).mockRejectedValue(
      Object.assign(new Error('PERMISSION_DENIED'), { code: 'PERMISSION_DENIED' }),
    );

    render(
      <MemoryRouter initialEntries={['/student/library/books']}>
        <StudentAllBooksPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Books access unavailable')).toBeInTheDocument();
    });
    expect(searchService.clearStudentMaterialSearchCache).toHaveBeenCalledWith('student-1');
  });
});
