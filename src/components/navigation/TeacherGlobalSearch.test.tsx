import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeacherSearchIndex, TeacherSearchResult } from '../../services/teacherGlobalSearch.service';
import { TeacherGlobalSearch } from './TeacherGlobalSearch';

const navigateToMock = vi.fn();
const trackActionMock = vi.fn();

const MOCK_RESULTS: TeacherSearchResult[] = [
  {
    id: 'mat-1',
    kind: 'Materials',
    group: 'Your work',
    title: 'IELTS Cambridge 14 - Reading',
    context: 'reading · reading v2 full test',
    updatedAt: 500,
    public: true,
    destination: { route: 'MATERIAL_PROFILE', params: { materialId: 'mat-1' } },
    searchText: 'ielts cambridge 14 reading reading v2 full test',
    primary: ['ielts cambridge 14 - reading'],
  },
  {
    id: 'hw-1',
    kind: 'Homework',
    group: 'Your work',
    title: 'Grade 10 - Unit 4 - Practice 1',
    context: 'active',
    updatedAt: 400,
    destination: { route: 'TEACHER_HOMEWORK_DETAIL', params: { homeworkId: 'hw-1' } },
    searchText: 'grade 10 unit 4 practice 1 active',
    primary: ['grade 10 - unit 4 - practice 1'],
  },
  {
    id: 'stu-1',
    kind: 'Students',
    group: 'Your work',
    title: 'Nguyen Minh Anh',
    context: 'IELTS 6.5 Evening',
    updatedAt: 300,
    destination: { route: 'TEACHER_STUDENT_HISTORY', params: { studentId: 'stu-1' } },
    searchText: 'nguyen minh anh ielts 6.5 evening',
    primary: ['nguyen minh anh'],
  },
  {
    id: 'pub-1',
    kind: 'Materials',
    group: 'Public Library',
    title: 'Public IELTS Listening Pack',
    context: 'listening · listening v2 part',
    updatedAt: 200,
    public: true,
    destination: { route: 'MATERIAL_PROFILE', params: { materialId: 'pub-1' } },
    searchText: 'public ielts listening pack',
    primary: ['public ielts listening pack'],
  },
];

const MOCK_INDEX: TeacherSearchIndex = {
  results: MOCK_RESULTS,
  unavailableSources: [],
  deniedSources: [],
  loadedAt: Date.now(),
};

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'teacher-1' },
    primaryRole: 'teacher',
    activeRole: 'teacher',
    isActive: true,
    loading: false,
  }),
}));

vi.mock('../../hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: navigateToMock }),
}));

vi.mock('../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: trackActionMock }),
}));

vi.mock('../../services/teacherGlobalSearch.service', async importOriginal => {
  const actual = await importOriginal<typeof import('../../services/teacherGlobalSearch.service')>();
  return {
    ...actual,
    loadTeacherGlobalSearchIndex: vi.fn(async () => MOCK_INDEX),
    getTeacherSearchSnapshot: vi.fn(() => MOCK_INDEX),
    subscribeTeacherSearch: vi.fn(() => () => {}),
    clearTeacherGlobalSearchCache: vi.fn(),
  };
});

function renderSearch(props: Partial<Parameters<typeof TeacherGlobalSearch>[0]> = {}) {
  return render(
    <MemoryRouter initialEntries={['/teacher/home']}>
      <header className="teacher-workspace-header" data-collapsed="false">
        <TeacherGlobalSearch pageTitle="Home" workspaceRoute="TEACHER_HOME" {...props} />
        <button type="button">Outside Button</button>
      </header>
    </MemoryRouter>,
  );
}

describe('TeacherGlobalSearch direct-typing & TavrixUI filter menu', () => {
  beforeEach(() => {
    navigateToMock.mockReset();
    trackActionMock.mockReset();
  });

  it('allows typing directly into the header search input and shows non-modal adaptive results', async () => {
    renderSearch();

    const input = screen.getByRole('combobox', { name: 'Search workspace' });
    expect(document.querySelector('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();

    fireEvent.focus(input);
    const panel = await screen.findByRole('region', { name: 'Search workspace results' });
    expect(document.querySelector('dialog')).toBeNull();
    expect(await within(panel).findByText('4 matches')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'Practice 1' } });
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
    expect(within(panel).getByText('1 match')).toBeInTheDocument();
    expect(within(panel).getByRole('option', { name: /Grade 10 - Unit 4 - Practice 1/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
    expect(within(panel).getByText('4 matches')).toBeInTheDocument();
  });

  it('replaces the 6-pill row with the TavrixUI-adapted grouped Filter Menu, active chips, keyboard controls, and Clear', async () => {
    renderSearch();

    const input = screen.getByRole('combobox', { name: 'Search workspace' });
    fireEvent.focus(input);
    const panel = await screen.findByRole('region', { name: 'Search workspace results' });
    await within(panel).findByText('4 matches');

    // No giant 6-pill kind row
    expect(panel.querySelector('.teacher-global-search-kinds')).toBeNull();

    const filterBtn = within(panel).getByRole('button', { name: /^Filter/ });
    expect(filterBtn).toHaveAttribute('aria-expanded', 'false');

    // Open Filter Menu
    fireEvent.click(filterBtn);
    expect(filterBtn).toHaveAttribute('aria-expanded', 'true');
    const filterMenu = within(panel).getByRole('region', { name: 'Filter results' });

    // Type group is open by default; select Homework checkbox
    const homeworkBox = within(filterMenu).getByRole('checkbox', { name: 'Homework' });
    fireEvent.click(homeworkBox);
    expect(homeworkBox).toHaveAttribute('aria-checked', 'true');
    expect(within(panel).getByText('1 match')).toBeInTheDocument();
    expect(within(panel).getByRole('option', { name: /Grade 10 - Unit 4 - Practice 1/ })).toBeInTheDocument();

    // Active removable chip and Clear appear in the compact filter bar
    const removeChipBtn = within(panel).getByRole('button', { name: 'Remove Homework filter' });
    expect(removeChipBtn).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Clear' })).toBeInTheDocument();

    // Keyboard navigation inside Filter Menu: ArrowRight opens Source group, Escape closes Filter Menu & restores focus to Filter button
    const sourceHead = within(filterMenu).getByRole('button', { name: /Source/ });
    fireEvent.focus(sourceHead);
    fireEvent.keyDown(sourceHead, { key: 'ArrowRight' });
    expect(sourceHead).toHaveAttribute('aria-expanded', 'true');
    expect(within(filterMenu).getByRole('checkbox', { name: 'Public Library' })).toBeInTheDocument();

    fireEvent.keyDown(filterMenu, { key: 'Escape' });
    expect(within(panel).queryByRole('region', { name: 'Filter results' })).not.toBeInTheDocument();
    expect(filterBtn).toHaveFocus();
    // Outer search popover stays open after closing the Filter Menu
    expect(screen.getByRole('region', { name: 'Search workspace results' })).toBeInTheDocument();

    // Clear restores all matches
    fireEvent.click(within(panel).getByRole('button', { name: 'Clear' }));
    expect(within(panel).getByText('4 matches')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Remove Homework filter' })).not.toBeInTheDocument();
  });

  it('supports Ctrl+K on a collapsed header, ArrowDown/ArrowUp/Enter navigation, IME safety, Escape, and outside click', async () => {
    const { container } = renderSearch();
    const header = container.querySelector('header') as HTMLElement;
    header.dataset.collapsed = 'true';

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(header.dataset.collapsed).toBe('false');

    const input = screen.getByRole('combobox', { name: 'Search workspace' });
    expect(input).toHaveFocus();
    const panel = await screen.findByRole('region', { name: 'Search workspace results' });
    await within(panel).findByText('4 matches');

    // ArrowDown highlights first rendered option
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const options = within(panel).getAllByRole('option');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', options[0].id);

    // ArrowDown again moves to second option
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(options[1]).toHaveAttribute('aria-selected', 'true');

    // IME composition Enter (keyCode 229) must NOT navigate
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(navigateToMock).not.toHaveBeenCalled();

    // Normal Enter navigates to the highlighted option
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(navigateToMock).toHaveBeenCalledWith(
        'TEACHER_HOMEWORK_DETAIL',
        { homeworkId: 'hw-1' },
        expect.objectContaining({ force: true, reason: 'teacher_search' }),
      );
    });

    // Reopen and verify Escape from inside the popover closes it and restores focus to input without reopening
    fireEvent.click(input);
    const reopened = await screen.findByRole('region', { name: 'Search workspace results' });
    const viewAllBtn = within(reopened).getByRole('button', { name: /View all results/ });
    viewAllBtn.focus();
    fireEvent.keyDown(viewAllBtn, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Search workspace results' })).not.toBeInTheDocument();
    expect(input).toHaveFocus();

    // Reopen and verify outside pointerdown dismisses
    fireEvent.click(input);
    await screen.findByRole('region', { name: 'Search workspace results' });
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside Button' }));
    expect(screen.queryByRole('region', { name: 'Search workspace results' })).not.toBeInTheDocument();
  });

  it('respects beforeNavigate guard for View all results and preserves single-type query parameter', async () => {
    const beforeNavigate = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    renderSearch({ beforeNavigate });

    const input = screen.getByRole('combobox', { name: 'Search workspace' });
    fireEvent.focus(input);
    const panel = await screen.findByRole('region', { name: 'Search workspace results' });
    await within(panel).findByText('4 matches');

    fireEvent.change(input, { target: { value: 'IELTS' } });
    fireEvent.click(within(panel).getByRole('button', { name: /^Filter/ }));
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Materials' }));

    // First click blocked by guard
    fireEvent.click(within(panel).getByRole('button', { name: /View all results/ }));
    await waitFor(() => expect(beforeNavigate).toHaveBeenCalledTimes(1));
    expect(navigateToMock).not.toHaveBeenCalled();

    // Second click allowed
    fireEvent.click(input);
    const reopened = await screen.findByRole('region', { name: 'Search workspace results' });
    fireEvent.click(within(reopened).getByRole('button', { name: /View all results/ }));
    await waitFor(() => expect(navigateToMock).toHaveBeenCalledWith(
      'TEACHER_SEARCH',
      undefined,
      expect.objectContaining({
        force: true,
        query: { q: 'IELTS', type: 'Materials' },
      }),
    ));
  });
});
