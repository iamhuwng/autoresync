import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeworkAssignment } from '../../../../types/homework.types';
import { ByClassStudentWorkspace } from '../ByClassStudentWorkspace';
import { TodayCalendarWorkspace } from '../TodayCalendarWorkspace';
import { dayKeyToUtcNoon, type AssignmentMetrics } from '../homeworkCalendarUtils';
import type { ClassRosterHealthRow } from '../useHomeworkHydration';

const mockRefetch = vi.fn().mockResolvedValue(undefined);
const mockRosterHealthState: {
    rows: ClassRosterHealthRow[];
    loading: boolean;
    error: string | null;
    hydratedAssignmentCount: number;
    totalAssignmentCount: number;
} = {
    rows: [],
    loading: false,
    error: null,
    hydratedAssignmentCount: 2,
    totalAssignmentCount: 2,
};

vi.mock('../useHomeworkHydration', () => ({
    useClassRosterHealth: () => ({
        students: [],
        rows: mockRosterHealthState.rows,
        loading: mockRosterHealthState.loading,
        error: mockRosterHealthState.error,
        hydratedAssignmentCount: mockRosterHealthState.hydratedAssignmentCount,
        totalAssignmentCount: mockRosterHealthState.totalAssignmentCount,
        refetch: mockRefetch,
    }),
    useClassDirectoryRosterSearch: () => ({
        studentsByClassId: new Map(),
        loading: false,
        failedCount: 0,
        retry: vi.fn(),
    }),
}));

vi.mock('../../../../core/platform', () => ({
    useScreenSize: () => ({ width: 1280, height: 800 }),
}));

function makeHomework(overrides: Partial<HomeworkAssignment> = {}): HomeworkAssignment {
    const dueDate = dayKeyToUtcNoon('2026-12-16').getTime() + 4 * 60 * 60 * 1000;
    return {
        id: 'hw-1',
        createdBy: 'teacher-1',
        createdAt: dueDate - 3 * 24 * 60 * 60 * 1000,
        updatedAt: dueDate - 2 * 24 * 60 * 60 * 1000,
        materialId: 'mat-1',
        materialTitle: 'Unit 4 Reading',
        title: 'Unit 4 Reading',
        materialType: 'reading',
        target: {
            type: 'class',
            classId: 'class-7a',
            className: 'Grade 7A',
        },
        scheduling: {
            availableFrom: dueDate - 3 * 24 * 60 * 60 * 1000,
            dueDate,
        },
        config: {
            timerMinutes: 30,
            maxAttempts: 2,
            feedbackTiming: 'after_completion',
            lateSubmissionAllowed: true,
        },
        visibility: {
            showAttempts: true,
            showDueDate: true,
            showDuration: true,
            showQuestionCount: true,
            showTimer: true,
        },
        status: 'active',
        stats: {
            totalAssigned: 10,
            started: 6,
            submitted: 4,
            lateSubmissions: 0,
        },
        ...overrides,
    };
}

function makeMetrics(overrides: Partial<AssignmentMetrics> = {}): AssignmentMetrics {
    return {
        totalAssigned: 10,
        uniqueSubmitted: 4,
        inProgress: 2,
        pendingReview: 1,
        notStarted: 4,
        exempted: 0,
        lateCount: 0,
        completionRate: 40,
        averageScore: 82,
        highestScore: 95,
        lowestScore: 68,
        hydrated: true,
        ...overrides,
    };
}

describe('Homework Workspace Polish (Annotations 1, 8, 9)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockRosterHealthState.rows = [
            {
                studentId: 'stu-an',
                studentName: 'Nguyen Van An',
                studentEmail: 'an@student.test',
                assignedCount: 3,
                completedCount: 2,
                inProgressCount: 0,
                overdueCount: 1,
                averageScore: 76,
                lastSubmittedAt: 1000,
            },
            {
                studentId: 'stu-binh',
                studentName: 'Tran Thi Binh',
                studentEmail: 'binh@student.test',
                assignedCount: 3,
                completedCount: 3,
                inProgressCount: 0,
                overdueCount: 0,
                averageScore: 92,
                lastSubmittedAt: 2000,
            },
        ];
        mockRosterHealthState.loading = false;
        mockRosterHealthState.error = null;
        mockRosterHealthState.hydratedAssignmentCount = 2;
        mockRosterHealthState.totalAssignmentCount = 2;
    });

    describe('TodayCalendarWorkspace silent paper sheet & floating action dock (Option D)', () => {
        it('renders quiet silent rows at rest, lifts selected row into a card with floating dock actions, supports multi-select & Escape clear, and preserves disclosure', () => {
            const todayKey = '2026-12-16';
            const todayDueMs = dayKeyToUtcNoon(todayKey).getTime() + 6 * 60 * 60 * 1000;
            const pastDueMs = dayKeyToUtcNoon('2026-12-10').getTime();

            const dueTodayHw = makeHomework({
                id: 'hw-due-today',
                title: 'Grammar Practice Today',
                scheduling: { availableFrom: pastDueMs, dueDate: todayDueMs },
                status: 'active',
            });

            const overdueAssignments = Array.from({ length: 6 }, (_, index) =>
                makeHomework({
                    id: `hw-overdue-${index + 1}`,
                    title: `Overdue Essay ${index + 1}`,
                    scheduling: {
                        availableFrom: pastDueMs - 2 * 24 * 60 * 60 * 1000,
                        dueDate: pastDueMs - (6 - index) * 60 * 60 * 1000,
                    },
                    status: 'past_due',
                    stats: {
                        totalAssigned: 5,
                        started: 3,
                        submitted: 3,
                        lateSubmissions: 1,
                    },
                }),
            );

            const metricsByHomeworkId = new Map<string, AssignmentMetrics>();
            metricsByHomeworkId.set(dueTodayHw.id, makeMetrics());
            overdueAssignments.forEach((hw) => {
                metricsByHomeworkId.set(
                    hw.id,
                    makeMetrics({
                        totalAssigned: 5,
                        uniqueSubmitted: 3,
                        inProgress: 1,
                        pendingReview: 0,
                        notStarted: 1,
                        averageScore: 84,
                        highestScore: 92,
                        lowestScore: 74,
                    }),
                );
            });

            const onOpenDetail = vi.fn();
            const onQuickExtend = vi.fn();
            const onQuickRemind = vi.fn();
            const onBatchExtend = vi.fn();
            const onBatchRemind = vi.fn();

            const { container } = render(
                <TodayCalendarWorkspace
                    assignments={[dueTodayHw, ...overdueAssignments]}
                    selectedDayKey={todayKey}
                    todayDayKey={todayKey}
                    metricsByHomeworkId={metricsByHomeworkId}
                    hydratingIds={new Set()}
                    remindingHomeworkId={null}
                    onSelectDay={vi.fn()}
                    onOpenDetail={onOpenDetail}
                    onQuickExtend={onQuickExtend}
                    onQuickRemind={onQuickRemind}
                    onBatchExtend={onBatchExtend}
                    onBatchRemind={onBatchRemind}
                    onCreateHomework={vi.fn()}
                />,
            );

            expect(screen.getByTestId('hw-agenda-section-due')).toBeTruthy();
            const overdueSection = screen.getByTestId('hw-agenda-section-overdue');
            expect(overdueSection).toBeTruthy();

            // First 5 overdue items visible before expanding disclosure
            expect(within(overdueSection).getByTestId('hw-day-row-hw-overdue-1')).toBeTruthy();
            expect(within(overdueSection).queryByTestId('hw-day-row-hw-overdue-6')).toBeNull();

            // Uses quiet silent paper rows instead of chunky pill chips or per-row button walls
            expect(container.querySelector('.hw-agenda-due-badge')).toBeNull();
            expect(container.querySelector('.hw-recipient-chip')).toBeNull();
            expect(container.querySelector('.hw-material-tag')).toBeNull();
            expect(container.querySelector('.hw-score-chip')).toBeNull();
            expect(overdueSection.querySelector('.hw-status-ink')).not.toBeNull();
            expect(overdueSection.querySelector('.hw-recipient-inline')).not.toBeNull();
            expect(screen.queryByTestId('hw-day-action-dock')).toBeNull();

            // Row testids & progressbar ARIA intact at rest with zero per-row Remind/Extend/Open buttons
            const firstOverdueRow = within(overdueSection).getByTestId('hw-day-row-hw-overdue-1');
            expect(firstOverdueRow.getAttribute('data-selected')).toBe('false');
            expect(within(firstOverdueRow).getByTestId('hw-ratio-hw-overdue-1').textContent).toBe('3 / 5');
            expect(within(firstOverdueRow).queryByRole('button', { name: /Remind|Extend|Open/i })).toBeNull();
            expect(within(firstOverdueRow).queryByTestId('hw-score-hw-overdue-1')).toBeNull();

            const progressBar = within(firstOverdueRow).getByRole('progressbar', {
                name: 'Submission progress for Overdue Essay 1',
            });
            expect(progressBar.getAttribute('aria-valuenow')).toBe('3');
            expect(progressBar.getAttribute('aria-valuemax')).toBe('5');

            // Clicking the title trigger still jumps directly to detail without lifting the row
            fireEvent.click(within(firstOverdueRow).getByRole('button', { name: 'Overdue Essay 1' }));
            expect(onOpenDetail).toHaveBeenCalledWith(overdueAssignments[0]);
            expect(screen.queryByTestId('hw-day-action-dock')).toBeNull();

            // Clicking the row body lifts it, reveals progressive details/score, and opens the floating dock
            fireEvent.click(firstOverdueRow);
            expect(firstOverdueRow.getAttribute('data-selected')).toBe('true');
            expect(within(firstOverdueRow).getByTestId('hw-day-details-hw-overdue-1')).toBeTruthy();
            expect(within(firstOverdueRow).getByTestId('hw-score-hw-overdue-1').textContent).toContain('84%');

            const dock = screen.getByTestId('hw-day-action-dock');
            expect(dock.getAttribute('role')).toBe('toolbar');
            expect(within(dock).getByText('1 selected')).toBeTruthy();

            fireEvent.click(within(dock).getByRole('button', { name: 'Remind (2)' }));
            expect(onQuickRemind).toHaveBeenCalledWith(overdueAssignments[0]);

            fireEvent.click(within(dock).getByRole('button', { name: 'Extend' }));
            expect(onQuickExtend).toHaveBeenCalledWith(overdueAssignments[0]);

            fireEvent.click(within(dock).getByRole('button', { name: 'Open detail' }));
            expect(onOpenDetail).toHaveBeenLastCalledWith(overdueAssignments[0]);

            // Toggling the pie-ring button on a second row enters multi-select batch dock mode
            const secondOverdueRow = within(overdueSection).getByTestId('hw-day-row-hw-overdue-2');
            fireEvent.click(within(secondOverdueRow).getByRole('button', { name: 'Select Overdue Essay 2' }));
            expect(secondOverdueRow.getAttribute('data-selected')).toBe('true');
            expect(within(dock).getByText('2 selected')).toBeTruthy();

            fireEvent.click(within(dock).getByRole('button', { name: 'Remind (4)' }));
            expect(onBatchRemind).toHaveBeenCalledWith([overdueAssignments[0], overdueAssignments[1]]);

            fireEvent.click(within(dock).getByRole('button', { name: 'Extend (2)' }));
            expect(onBatchExtend).toHaveBeenCalledWith([overdueAssignments[0], overdueAssignments[1]]);

            // Escape clears selection and dismisses the floating dock
            fireEvent.keyDown(document, { key: 'Escape' });
            expect(screen.queryByTestId('hw-day-action-dock')).toBeNull();
            expect(firstOverdueRow.getAttribute('data-selected')).toBe('false');
            expect(secondOverdueRow.getAttribute('data-selected')).toBe('false');

            // Disclosure reveals remaining overdue items and collapses cleanly (pruning hidden selections)
            const expandBtn = within(overdueSection).getByRole('button', {
                name: 'Show 1 more overdue assignments',
            });
            expect(expandBtn.getAttribute('aria-expanded')).toBe('false');
            fireEvent.click(expandBtn);

            const sixthRow = within(overdueSection).getByTestId('hw-day-row-hw-overdue-6');
            expect(sixthRow).toBeTruthy();
            fireEvent.click(sixthRow);
            expect(screen.getByTestId('hw-day-action-dock')).toBeTruthy();

            const collapseBtn = within(overdueSection).getByRole('button', { name: 'Show fewer overdue' });
            expect(collapseBtn.getAttribute('aria-expanded')).toBe('true');
            fireEvent.click(collapseBtn);
            expect(within(overdueSection).queryByTestId('hw-day-row-hw-overdue-6')).toBeNull();
            expect(screen.queryByTestId('hw-day-action-dock')).toBeNull();

            // Re-expanding must NOT resurrect pruned selection from before collapse
            fireEvent.click(within(overdueSection).getByRole('button', { name: 'Show 1 more overdue assignments' }));
            expect(within(overdueSection).getByTestId('hw-day-row-hw-overdue-6').getAttribute('data-selected')).toBe('false');
            expect(screen.queryByTestId('hw-day-action-dock')).toBeNull();
        });
    });

    describe('ByClassStudentWorkspace 2-column layout & roster clickability (Annotations 8 & 9)', () => {
        it('renders Class Assignments and Student Roster simultaneously without mode tabs or Inspect button column', () => {
            const classHw = makeHomework({
                id: 'hw-class-1',
                title: 'Essay Draft 1',
                target: { type: 'class', classId: 'class-7a', className: 'Grade 7A' },
            });

            const onSelectStudent = vi.fn();
            const onOpenDetail = vi.fn();

            const { container } = render(
                <ByClassStudentWorkspace
                    assignments={[classHw]}
                    selectedClass={{ classId: 'class-7a', className: 'Grade 7A' }}
                    inspectedStudentId="stu-an"
                    metricsByHomeworkId={new Map([[classHw.id, makeMetrics()]])}
                    onSelectClass={vi.fn()}
                    onSelectStudent={onSelectStudent}
                    onOpenDetail={onOpenDetail}
                    onCreateHomework={vi.fn()}
                />,
            );

            // No segmented class view mode tabs
            expect(container.querySelector('[aria-label="Class view mode"]')).toBeNull();

            // Both panels render side-by-side simultaneously
            const assignmentsPanel = screen.getByTestId('hw-class-assignments-panel');
            const rosterPanel = screen.getByTestId('hw-class-roster-panel');
            expect(assignmentsPanel).toBeTruthy();
            expect(rosterPanel).toBeTruthy();

            // Left panel keeps assignments table and Open Detail action
            const assignmentsTable = within(assignmentsPanel).getByTestId('hw-class-assignments-table');
            expect(within(assignmentsTable).getByText('Essay Draft 1')).toBeTruthy();
            fireEvent.click(within(assignmentsTable).getByRole('button', { name: 'Open Detail' }));
            expect(onOpenDetail).toHaveBeenCalledWith(classHw);

            // Refresh button lives in roster panel
            fireEvent.click(within(rosterPanel).getByRole('button', { name: 'Refresh class roster' }));
            expect(mockRefetch).toHaveBeenCalledTimes(1);

            // Roster table has exactly 4 header columns and zero Inspect buttons
            const rosterTable = within(rosterPanel).getByTestId('hw-class-roster-table');
            const headers = within(rosterTable).getAllByRole('columnheader');
            expect(headers.map((th) => th.textContent)).toEqual(['Student', 'Completed', 'Overdue', 'Avg Score']);
            expect(within(rosterTable).queryByRole('button', { name: /Inspect/i })).toBeNull();

            // Inspected student row reflects selected state & aria-pressed on native button
            const anRow = within(rosterTable).getByTestId('hw-roster-student-stu-an');
            expect(anRow.className).toContain('is-selected');
            const anButton = within(anRow).getByRole('button', { name: 'Nguyen Van An' });
            expect(anButton.getAttribute('aria-pressed')).toBe('true');

            // Clicking native button triggers onSelectStudent once (no double-fire from row click)
            fireEvent.click(anButton);
            expect(onSelectStudent).toHaveBeenCalledTimes(1);
            expect(onSelectStudent).toHaveBeenLastCalledWith({
                studentId: 'stu-an',
                studentName: 'Nguyen Van An',
                classId: 'class-7a',
                className: 'Grade 7A',
            });

            // Clicking anywhere else on another row also triggers onSelectStudent
            const binhRow = within(rosterTable).getByTestId('hw-roster-student-stu-binh');
            const binhButton = within(binhRow).getByRole('button', { name: 'Tran Thi Binh' });
            expect(binhButton.getAttribute('aria-pressed')).toBe('false');
            fireEvent.click(binhRow);
            expect(onSelectStudent).toHaveBeenCalledTimes(2);
            expect(onSelectStudent).toHaveBeenLastCalledWith({
                studentId: 'stu-binh',
                studentName: 'Tran Thi Binh',
                classId: 'class-7a',
                className: 'Grade 7A',
            });
        });

        it('renders clean empty state with Assign homework CTA when selected class has no assignments', () => {
            const onCreateHomework = vi.fn();

            render(
                <ByClassStudentWorkspace
                    assignments={[]}
                    selectedClass={{ classId: 'class-empty', className: 'Grade 8B' }}
                    inspectedStudentId={null}
                    metricsByHomeworkId={new Map()}
                    onSelectClass={vi.fn()}
                    onSelectStudent={vi.fn()}
                    onOpenDetail={vi.fn()}
                    onCreateHomework={onCreateHomework}
                />,
            );

            const assignmentsPanel = screen.getByTestId('hw-class-assignments-panel');
            expect(within(assignmentsPanel).getByText('No assignments in this class yet')).toBeTruthy();
            fireEvent.click(within(assignmentsPanel).getByRole('button', { name: 'Assign homework' }));
            expect(onCreateHomework).toHaveBeenCalledTimes(1);
            expect(screen.getByTestId('hw-class-roster-panel')).toBeTruthy();
        });
    });
});
