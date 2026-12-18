import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TeacherSearchPage from './TeacherSearchPage';
import { createTeacherOriginState, readTeacherOriginState } from '../utils/teacherOriginState';
import type { TeacherSearchResult } from '../services/teacherGlobalSearch.service';

const mockTrackAction = vi.fn();
const mockUseSearchResults = vi.fn();

vi.mock('../components/teacher-ui', () => ({
  WorkspaceLedgerLayout: ({
    children,
    viewportRef,
  }: {
    children: React.ReactNode;
    viewportRef?: React.RefObject<HTMLDivElement | null>;
  }) => (
    <div ref={viewportRef} data-testid="workspace-ledger-layout">
      {children}
    </div>
  ),
}));

vi.mock('../components/navigation/TeacherSearchResults', () => ({
  kinds: ['All', 'Materials', 'Homework', 'Classes', 'Courses', 'Students'] as const,
  searchFilterTypes: ['Materials', 'Homework', 'Classes', 'Courses', 'Students'] as const,
  searchFilterSources: ['Your work', 'Public Library'] as const,
  useSearchResults: (...args: unknown[]) => mockUseSearchResults(...args),
  SearchRows: ({
    search,
    open,
  }: {
    search: { results: TeacherSearchResult[] };
    open: (row: TeacherSearchResult) => void;
  }) => (
    <div data-testid="search-rows">
      {search.results.map((row) => (
        <button key={`${row.kind}:${row.id}`} type="button" onClick={() => open(row)}>
          {row.title}
        </button>
      ))}
    </div>
  ),
}));

function LocationProbe() {
  const location = useLocation();
  const origin = readTeacherOriginState(location.state);
  return (
    <div data-testid="location-probe">
      <span data-testid="loc-path">{location.pathname}</span>
      <span data-testid="loc-search">{location.search}</span>
      <span data-testid="loc-origin">{origin?.originRoute ?? 'none'}</span>
      <span data-testid="loc-origin-search">{origin?.search ?? ''}</span>
      <span data-testid="loc-limit">{String((location.state as { searchLimit?: number } | null)?.searchLimit ?? '')}</span>
      <span data-testid="loc-scroll">{String((location.state as { searchScroll?: number } | null)?.searchScroll ?? '')}</span>
    </div>
  );
}

const SAMPLE_RESULT: TeacherSearchResult = {
  id: 'cls-42',
  kind: 'Classes',
  group: 'Your work',
  title: 'IELTS Reading 6.5',
  context: 'Active class',
  destination: {
    route: 'TEACHER_CLASS_DETAIL',
    params: { classId: 'cls-42' },
  },
};

describe('TeacherSearchPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseSearchResults.mockReturnValue({
      results: [SAMPLE_RESULT],
      typeCounts: { All: 1, Materials: 0, Homework: 0, Classes: 1, Courses: 0, Students: 0 },
      count: '1 match',
      trackAction: mockTrackAction,
      pending: false,
      warning: '',
      retry: vi.fn(),
    });
  });

  it('parses URL filters via useRouteQuery, clears stale types on single-type click, and clears q cleanly', () => {
    render(
      <MemoryRouter initialEntries={['/teacher/search?q=grammar&types=Materials,Homework&source=Your+work']}>
        <Routes>
          <Route
            path="/teacher/search"
            element={
              <>
                <TeacherSearchPage />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Search workspace')).toHaveValue('grammar');
    expect(mockUseSearchResults).toHaveBeenLastCalledWith('grammar', 'All', {
      types: ['Materials', 'Homework'],
      sources: ['Your work'],
    });

    // Clicking a single type filter sets ?type=Homework and clears ?types=...
    fireEvent.click(screen.getByRole('button', { name: 'Homework' }));
    expect(screen.getByTestId('loc-search')).toHaveTextContent('?q=grammar&type=Homework&source=Your+work');

    // Clearing the input removes ?q while preserving active type/source filters
    fireEvent.change(screen.getByLabelText('Search workspace'), { target: { value: '' } });
    expect(screen.getByLabelText('Search workspace')).toHaveValue('');
    expect(screen.getByTestId('loc-search')).toHaveTextContent('?type=Homework&source=Your+work');
  });

  it('hydrates restored TeacherOriginState once per location.key and does not re-trigger when input is cleared', () => {
    const parentOrigin = {
      originRoute: 'TEACHER_CLASSES' as const,
      originLabel: 'Classes',
    };
    const restoredState = createTeacherOriginState({
      originRoute: 'TEACHER_SEARCH',
      originLabel: 'Search',
      search: 'listening',
      tab: 'Homework',
      filters: {
        limit: '50',
        source: 'Your work',
        parent: JSON.stringify(parentOrigin),
      },
      scrollTop: 180,
    });

    render(
      <MemoryRouter initialEntries={[{ pathname: '/teacher/search', state: restoredState }]}>
        <Routes>
          <Route
            path="/teacher/search"
            element={
              <>
                <TeacherSearchPage />
                <LocationProbe />
              </>
            }
          />
          <Route path="/teacher/classes" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('loc-search')).toHaveTextContent('?q=listening&type=Homework&source=Your+work');
    expect(screen.getByTestId('loc-origin')).toHaveTextContent('TEACHER_CLASSES');
    expect(screen.getByTestId('loc-limit')).toHaveTextContent('50');
    expect(screen.getByTestId('loc-scroll')).toHaveTextContent('180');
    expect(screen.getByRole('button', { name: /Back to Classes/i })).toBeInTheDocument();

    // Clearing input after restoration must keep q empty instead of re-hydrating 'listening'
    fireEvent.change(screen.getByLabelText('Search workspace'), { target: { value: '' } });
    expect(screen.getByLabelText('Search workspace')).toHaveValue('');
    expect(screen.getByTestId('loc-search')).toHaveTextContent('?type=Homework&source=Your+work');

    // Back navigates to parent originRoute
    fireEvent.click(screen.getByRole('button', { name: /Back to Classes/i }));
    expect(screen.getByTestId('loc-path')).toHaveTextContent('/teacher/classes');
  });

  it('opens a result row via useAppNavigate with createTeacherOriginState intact', () => {
    render(
      <MemoryRouter initialEntries={['/teacher/search?q=ielts&type=Classes']}>
        <Routes>
          <Route path="/teacher/search" element={<TeacherSearchPage />} />
          <Route path="/teacher/classes/:classId" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'IELTS Reading 6.5' }));
    expect(screen.getByTestId('loc-path')).toHaveTextContent('/teacher/classes/cls-42');
    expect(screen.getByTestId('loc-origin')).toHaveTextContent('TEACHER_SEARCH');
    expect(screen.getByTestId('loc-origin-search')).toHaveTextContent('ielts');
  });
});
