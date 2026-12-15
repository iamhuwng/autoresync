import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import StudentHomeworkProfile from './StudentHomeworkProfile';

const mocks = vi.hoisted(() => ({
  navigateTo: vi.fn(),
  useStudentHomework: vi.fn(),
}));

vi.mock('../hooks/useNavigation', () => ({ useNavigation: () => ({ navigateTo: mocks.navigateTo }) }));
vi.mock('../hooks/useStudentHomework', () => ({ useStudentHomework: mocks.useStudentHomework }));
vi.mock('../components/teacher-ui/TeacherPageArchetypes', () => ({
  RecordDetailLayout: ({ children, backLabel, onBack, masthead }: any) => (
    <main><button type="button" aria-label={backLabel} onClick={onBack}>Back</button>{masthead}{children}</main>
  ),
}));
vi.mock('../components/teacher-ui/TeacherMetricStrip', () => ({ TeacherMetricStrip: ({ items }: any) => <div>{items.map((item: any) => <span key={item.id}>{item.label}:{item.value}</span>)}</div> }));
vi.mock('../components/teacher-ui/TeacherStateBlock', () => ({ TeacherStateBlock: ({ title }: any) => <div role="status">{title}</div> }));

beforeEach(() => {
  mocks.navigateTo.mockReset();
  mocks.useStudentHomework.mockReturnValue({
    loading: false,
    error: null,
    hasMore: true,
    loadMore: vi.fn(),
    summary: { totalHomework: 1, completionRate: 100, avgScore: 0, lateCount: 0 },
    groups: [{
      homework: { id: 'hw-1', title: 'Zero score task', materialTitle: '', scheduling: { dueDate: Date.parse('2026-12-14T18:00:00Z') } },
      submissions: [{ id: 'sub-1', homeworkId: 'hw-1', studentId: 'student-1', studentName: 'Minh', status: 'graded', score: 0, submittedAt: Date.parse('2026-12-14T18:00:00Z'), attemptNumber: 1 }],
    }],
  });
});

it('renders the student name and preserves a zero score', () => {
  render(<MemoryRouter initialEntries={[{ pathname: '/teacher/homework/student/student-1' }]}><Routes><Route path="/teacher/homework/student/:studentId" element={<StudentHomeworkProfile />} /></Routes></MemoryRouter>);
  expect(screen.getByText("Minh's homework")).toBeInTheDocument();
  expect(screen.getByText('Average score:0%')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /zero score task/i }));
  expect(screen.getByText('Due Dec 15, 2026')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(mocks.useStudentHomework.mock.results[0].value.loadMore).toHaveBeenCalledOnce();
  expect(screen.getByText('Attempt #1')).toBeInTheDocument();
});

it('pops the parent origin when returning to the homework detail', () => {
  render(<MemoryRouter initialEntries={[{ pathname: '/teacher/homework/student/student-1', state: {
    teacherOrigin: {
      originRoute: 'TEACHER_HOMEWORK_DETAIL', originParams: { homeworkId: 'hw-1' }, originLabel: 'Assignment',
      parentOrigin: { originRoute: 'TEACHER_HOMEWORK', originLabel: 'Homework', filters: { tab: 'open' } },
    },
  } }]}><Routes><Route path="/teacher/homework/student/:studentId" element={<StudentHomeworkProfile />} /></Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: /back to assignment/i }));
  expect(mocks.navigateTo).toHaveBeenCalledWith('TEACHER_HOMEWORK_DETAIL', { homeworkId: 'hw-1' }, expect.objectContaining({
    state: { teacherOrigin: expect.objectContaining({ originRoute: 'TEACHER_HOMEWORK', filters: { tab: 'open' } }), inspectorStudentId: 'student-1' },
  }));
});
