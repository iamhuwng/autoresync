import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudentGroupSelector } from './StudentGroupSelector';

const mockGetGroupsByTeacher = vi.fn();
const mockCreateGroup = vi.fn();

vi.mock('../../services/studentGroupService', () => ({
  getGroupsByTeacher: (...args: unknown[]) => mockGetGroupsByTeacher(...args),
  createGroup: (...args: unknown[]) => mockCreateGroup(...args),
}));

vi.mock('../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));

vi.mock('../modern/ToastNotification', () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

const STUDENTS = [
  { id: 's1', name: 'Nguyen Minh Anh', email: 'minhanh@school.edu' },
  { id: 's2', name: 'Tran Bao Long', email: 'baolong@school.edu' },
  { id: 's3', name: 'Pham Thu Ha', email: 'thuha@school.edu' },
];

function InlineHarness() {
  const [selected, setSelected] = useState<string[]>([]);
  return (
    <div>
      <StudentGroupSelector
        inline
        autoFocusSearch
        teacherId="teacher-1"
        availableStudents={STUDENTS}
        selectedStudentIds={selected}
        onSelectionChange={setSelected}
      />
      <output data-testid="selected-ids">{selected.join(',')}</output>
    </div>
  );
}

describe('StudentGroupSelector (inline Split Desk mode)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetGroupsByTeacher.mockResolvedValue([
      { id: 'g1', teacherId: 'teacher-1', name: 'High Achievers', studentIds: ['s1', 's3'] },
    ]);
    mockCreateGroup.mockResolvedValue('g2');
  });

  it('auto-focuses the search input immediately without a nested dialog and updates selection live', async () => {
    render(<InlineHarness />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const searchInput = screen.getByLabelText('Search students');
    expect(searchInput).toHaveFocus();

    fireEvent.change(searchInput, { target: { value: 'bao' } });
    expect(screen.getByText('Tran Bao Long')).toBeInTheDocument();
    expect(screen.queryByText('Nguyen Minh Anh')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Tran Bao Long'));
    expect(screen.getByTestId('selected-ids')).toHaveTextContent('s2');

    // Clear search and apply a saved group in one click
    fireEvent.change(searchInput, { target: { value: '' } });
    const groupBtn = await screen.findByRole('button', { name: /High Achievers/i });
    fireEvent.click(groupBtn);
    expect(screen.getByTestId('selected-ids')).toHaveTextContent('s1,s3');

    // Save current selection as a new group inline
    fireEvent.click(screen.getByRole('button', { name: '+ Save group' }));
    fireEvent.change(screen.getByPlaceholderText('Group name...'), {
      target: { value: 'Weekend Cohort' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mockCreateGroup).toHaveBeenCalledWith('teacher-1', 'Weekend Cohort', ['s1', 's3']);
    });
  });

  it('keeps the inline search input focused and typeable while rosters are still loading', () => {
    render(
      <StudentGroupSelector
        inline
        autoFocusSearch
        studentsLoading
        teacherId="teacher-1"
        availableStudents={[]}
        selectedStudentIds={[]}
        onSelectionChange={vi.fn()}
      />,
    );

    const searchInput = screen.getByLabelText('Search students');
    expect(searchInput).not.toBeDisabled();
    expect(searchInput).toHaveFocus();

    fireEvent.change(searchInput, { target: { value: 'minh' } });
    expect(searchInput).toHaveValue('minh');
    expect(screen.getByText('Loading class rosters...')).toBeInTheDocument();
  });

  it('prevents Enter in search from submitting an enclosing form and deduplicates rapid group saves', async () => {
    const onFormSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    let resolveCreate: (id: string) => void = () => undefined;
    mockCreateGroup.mockImplementationOnce(
      () => new Promise<string>((resolve) => {
        resolveCreate = resolve;
      }),
    );

    render(
      <form onSubmit={onFormSubmit}>
        <StudentGroupSelector
          inline
          teacherId="teacher-1"
          availableStudents={STUDENTS}
          selectedStudentIds={['s1']}
          onSelectionChange={vi.fn()}
        />
        <button type="submit">Assign Homework</button>
      </form>,
    );

    const searchInput = screen.getByLabelText('Search students');
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    searchInput.dispatchEvent(enterEvent);
    expect(enterEvent.defaultPrevented).toBe(true);
    expect(onFormSubmit).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole('button', { name: '+ Save group' }));
    const groupInput = screen.getByPlaceholderText('Group name...');
    fireEvent.change(groupInput, { target: { value: 'Double Enter Group' } });
    fireEvent.keyDown(groupInput, { key: 'Enter' });
    fireEvent.keyDown(groupInput, { key: 'Enter' });
    expect(mockCreateGroup).toHaveBeenCalledTimes(1);

    resolveCreate('g-new');
    await waitFor(() => expect(screen.queryByPlaceholderText('Group name...')).not.toBeInTheDocument());
  });

  it('clears previous teacher groups and ignores stale responses when teacherId changes', async () => {
    let resolveFirst: (value: unknown) => void = () => undefined;
    mockGetGroupsByTeacher
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveFirst = resolve;
        }),
      )
      .mockResolvedValueOnce([
        { id: 'g-t2', teacherId: 'teacher-2', name: 'Teacher 2 Group', studentIds: ['s2'] },
      ]);

    const { rerender } = render(
      <StudentGroupSelector
        inline
        teacherId="teacher-1"
        availableStudents={STUDENTS}
        selectedStudentIds={[]}
        onSelectionChange={vi.fn()}
      />,
    );

    rerender(
      <StudentGroupSelector
        inline
        teacherId="teacher-2"
        availableStudents={STUDENTS}
        selectedStudentIds={[]}
        onSelectionChange={vi.fn()}
      />,
    );

    expect(await screen.findByRole('button', { name: /Teacher 2 Group/i })).toBeInTheDocument();

    resolveFirst([
      { id: 'g-t1', teacherId: 'teacher-1', name: 'Stale Teacher 1 Group', studentIds: ['s1'] },
    ]);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Stale Teacher 1 Group/i })).not.toBeInTheDocument();
    });
  });
});
