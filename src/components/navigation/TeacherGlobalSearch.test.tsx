import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { TeacherGlobalSearch } from './TeacherGlobalSearch';
import type { TeacherSearchIndex, TeacherSearchResult } from '../../services/teacherGlobalSearch.service';

const mocks = vi.hoisted(() => ({
  navigateTo: vi.fn(),
  useRealNavigate: false,
  trackAction: vi.fn(),
  loadIndex: vi.fn(),
  snapshot: null as TeacherSearchIndex | undefined | null,
}));

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'teacher-1' },
    primaryRole: 'teacher',
    activeRole: 'teacher',
    isActive: true,
    loading: false,
  }),
}));

vi.mock('../../hooks/useAppNavigate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useAppNavigate')>();
  return {
    ...actual,
    useAppNavigate: () => {
      const realNav = actual.useAppNavigate();
      return mocks.useRealNavigate
        ? realNav
        : { navigateTo: mocks.navigateTo, goBack: vi.fn() };
    },
  };
});

vi.mock('../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({
    trackAction: mocks.trackAction,
  }),
}));

vi.mock('../../services/teacherGlobalSearch.service', async () => {
  const actual = await vi.importActual<typeof import('../../services/teacherGlobalSearch.service')>(
    '../../services/teacherGlobalSearch.service',
  );
  return {
    ...actual,
    loadTeacherGlobalSearchIndex: (...args: unknown[]) => mocks.loadIndex(...args),
    getTeacherSearchSnapshot: () => mocks.snapshot ?? undefined,
    subscribeTeacherSearch: () => () => {},
    clearTeacherGlobalSearchCache: vi.fn(),
  };
});

const SAMPLE_RESULTS: readonly TeacherSearchResult[] = [
  {
    id: 'hw-1',
    kind: 'Homework',
    group: 'Your work',
    title: '[G9] ĐỀ KIỂM TRA GIỮA HỌC KÌ - TEST 3',
    context: 'Grade 9 — Intensive',
    updatedAt: 500,
    destination: { route: 'TEACHER_HOMEWORK_DETAIL', params: { homeworkId: 'hw-1' } },
    searchText: '[g9] de kiem tra giua hoc ki - test 3 grade 9 intensive',
    primary: ['[g9] de kiem tra giua hoc ki - test 3'],
  },
  {
    id: 'stu-1',
    kind: 'Students',
    group: 'Your work',
    title: 'Nguyễn Minh Anh',
    context: 'Grade 9 — Intensive',
    updatedAt: 400,
    destination: { route: 'TEACHER_STUDENT_HISTORY', params: { studentId: 'stu-1' } },
    searchText: 'nguyen minh anh grade 9 intensive',
    primary: ['nguyen minh anh'],
  },
  {
    id: 'mat-pub-1',
    kind: 'Materials',
    group: 'Public Library',
    title: 'Cambridge IELTS 18 Reading Passage 3',
    context: 'reading · reading passage',
    updatedAt: 300,
    public: true,
    destination: { route: 'MATERIAL_PROFILE', params: { materialId: 'mat-pub-1' } },
    searchText: 'cambridge ielts 18 reading passage 3',
    primary: ['cambridge ielts 18 reading passage 3'],
  },
];

function renderSearch(props: Partial<Parameters<typeof TeacherGlobalSearch>[0]> = {}) {
  return render(
    <MemoryRouter>
      <TeacherGlobalSearch workspaceRoute="TEACHER_HOME" pageTitle="Teacher Home" {...props} />
    </MemoryRouter>,
  );
}

describe('TeacherGlobalSearch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useRealNavigate = false;
    mocks.snapshot = {
      results: SAMPLE_RESULTS,
      unavailableSources: [],
      deniedSources: [],
      loadedAt: Date.now(),
    };
    mocks.loadIndex.mockResolvedValue(mocks.snapshot);
  });

  it('renders the fused-pill silhouette with concave fillet and inert/hidden collapsed tray', () => {
    const { container } = renderSearch();
    const union = container.querySelector('.teacher-search-union');
    const fillet = container.querySelector('.teacher-search-fillet');
    const trayWrap = container.querySelector('.teacher-search-tray-wrap');
    const trayInner = container.querySelector('.teacher-search-tray-inner') as HTMLElement;
    const input = screen.getByRole('combobox', { name: 'Search workspace' });

    expect(union).toHaveAttribute('data-open', 'false');
    expect(fillet).toBeInTheDocument();
    expect(trayWrap).toBeInTheDocument();
    expect(trayInner).toHaveAttribute('hidden');
    expect(trayInner).toHaveAttribute('inert');
    expect(input).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens via Ctrl+K and /, and dismisses on Escape or outside pointerdown with inert/hidden sync', async () => {
    const { container } = renderSearch();
    const input = screen.getByRole('combobox', { name: 'Search workspace' });
    const trayInner = container.querySelector('.teacher-search-tray-inner') as HTMLElement;

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(trayInner).not.toHaveAttribute('hidden');
    expect(trayInner).not.toHaveAttribute('inert');

    await screen.findByRole('listbox', { name: 'Search results' });

    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => {
      expect(input).toHaveAttribute('aria-expanded', 'false');
      expect(trayInner).toHaveAttribute('hidden');
      expect(trayInner).toHaveAttribute('inert');
    });

    // '/' opens when not in an editable target
    fireEvent.keyDown(document.body, { key: '/' });
    expect(input).toHaveAttribute('aria-expanded', 'true');

    // Outside click closes
    fireEvent.pointerDown(document.body);
    await waitFor(() => {
      expect(input).toHaveAttribute('aria-expanded', 'false');
      expect(trayInner).toHaveAttribute('hidden');
    });
  });

  it('supports compact single-row type & source filters and contextual reset button', async () => {
    renderSearch();
    const input = screen.getByRole('combobox', { name: 'Search workspace' });
    fireEvent.focus(input);

    const typeGroup = await screen.findByRole('group', { name: 'Filter by type' });
    const sourceGroup = screen.getByRole('group', { name: 'Filter by source' });
    const listbox = screen.getByRole('listbox', { name: 'Search results' });

    expect(within(listbox).getAllByRole('option')).toHaveLength(3);

    // Select Homework type pill
    const hwPill = within(typeGroup).getByRole('button', { name: /^Homework/i });
    fireEvent.click(hwPill);
    expect(hwPill).toHaveAttribute('aria-pressed', 'true');
    expect(within(listbox).getAllByRole('option')).toHaveLength(1);
    expect(within(listbox).getByText(/ĐỀ KIỂM TRA GIỮA HỌC KÌ/)).toBeInTheDocument();

    // Clicking active type pill returns to All
    fireEvent.click(hwPill);
    expect(within(typeGroup).getByRole('button', { name: /^All/i })).toHaveAttribute('aria-pressed', 'true');
    expect(within(listbox).getAllByRole('option')).toHaveLength(3);

    // Filter source to Public
    fireEvent.click(within(sourceGroup).getByRole('button', { name: 'Public' }));
    expect(within(listbox).getAllByRole('option')).toHaveLength(1);
    expect(within(listbox).getByText(/Cambridge IELTS 18/)).toBeInTheDocument();

    // Contextual reset restores All
    const resetBtn = screen.getByRole('button', { name: 'Reset active filters' });
    expect(resetBtn).not.toHaveAttribute('hidden');
    fireEvent.click(resetBtn);
    expect(within(listbox).getAllByRole('option')).toHaveLength(3);
  });

  it('highlights diacritic-folded Vietnamese matches and supports ArrowDown/Enter + View all results URL wiring', async () => {
    const beforeNavigate = vi.fn().mockResolvedValue(true);
    renderSearch({ beforeNavigate });
    const input = screen.getByRole('combobox', { name: 'Search workspace' });
    fireEvent.focus(input);
    await screen.findByRole('listbox', { name: 'Search results' });

    fireEvent.change(input, { target: { value: 'de kiem' } });
    const listbox = screen.getByRole('listbox', { name: 'Search results' });
    const mark = listbox.querySelector('mark');
    expect(mark?.textContent).toBe('ĐỀ KIỂM');

    // ArrowDown highlights first option and updates aria-activedescendant
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const option = within(listbox).getByRole('option');
    expect(option).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', option.id);

    // Enter navigates to the active row
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(beforeNavigate).toHaveBeenCalledTimes(1);
      expect(mocks.navigateTo).toHaveBeenCalledWith(
        'TEACHER_HOMEWORK_DETAIL',
        { homeworkId: 'hw-1' },
        expect.objectContaining({
          state: expect.objectContaining({
            teacherOrigin: expect.objectContaining({ originRoute: 'TEACHER_HOME' }),
          }),
        }),
      );
    });

    // Re-open, filter by Homework + My, and click View all results
    mocks.navigateTo.mockClear();
    fireEvent.focus(input);
    const typeGroup = await screen.findByRole('group', { name: 'Filter by type' });
    const sourceGroup = screen.getByRole('group', { name: 'Filter by source' });
    fireEvent.click(within(typeGroup).getByRole('button', { name: /^Homework/i }));
    fireEvent.click(within(sourceGroup).getByRole('button', { name: 'My' }));
    fireEvent.click(screen.getByRole('button', { name: /View all results/i }));

    await waitFor(() => {
      expect(mocks.navigateTo).toHaveBeenCalledWith(
        'TEACHER_SEARCH',
        undefined,
        expect.objectContaining({
          query: expect.objectContaining({
            q: 'de kiem',
            type: 'Homework',
            source: ['Your work'],
          }),
        }),
      );
    });
  });

  it('serializes real /teacher/search query URL end-to-end through unmocked useAppNavigate and MemoryRouter', async () => {
    mocks.useRealNavigate = true;

    const LocationProbe = () => {
      const location = useLocation();
      return <div data-testid="real-location">{`${location.pathname}${location.search}`}</div>;
    };

    render(
      <MemoryRouter initialEntries={['/teacher/home']}>
        <TeacherGlobalSearch workspaceRoute="TEACHER_HOME" pageTitle="Teacher Home" />
        <LocationProbe />
      </MemoryRouter>,
    );

    const input = screen.getByRole('combobox', { name: 'Search workspace' });
    fireEvent.focus(input);
    const typeGroup = await screen.findByRole('group', { name: 'Filter by type' });
    const sourceGroup = screen.getByRole('group', { name: 'Filter by source' });

    fireEvent.change(input, { target: { value: 'de kiem' } });
    fireEvent.click(within(typeGroup).getByRole('button', { name: /^Homework/i }));
    fireEvent.click(within(sourceGroup).getByRole('button', { name: 'My' }));
    fireEvent.click(screen.getByRole('button', { name: /View all results/i }));

    await waitFor(() => {
      expect(screen.getByTestId('real-location')).toHaveTextContent(
        '/teacher/search?q=de+kiem&type=Homework&source=Your+work',
      );
    });
  });
});
