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

    describe('TodayCalendarWorkspace overdue hairline ledger (Annotation 1)', () => {
        it('renders overdue section with hairline metadata, testids, progressbar ARIA, actions, and disclosure', () => {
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
                    onCreateHomework={vi.fn()}
                />,
            );

            expect(screen.getByTestId('hw-agenda-section-due')).toBeTruthy();
            const overdueSection = screen.getByTestId('hw-agenda-section-overdue');
            expect(overdueSection).toBeTruthy();

            // First 5 overdue items visible before expanding disclosure
            expect(within(overdueSection).getByTestId('hw-day-row-hw-overdue-1')).toBeTruthy();
            expect(within(overdueSection).queryByTestId('hw-day-row-hw-overdue-6')).toBeNull();

            // Uses quiet hairline inline metadata instead of chunky pill chips
            expect(container.querySelector('.hw-agenda-due-badge')).toBeNull();
            expect(container.querySelector('.hw-recipient-chip')).toBeNull();
            expect(container.querySelector('.hw-material-tag')).toBeNull();
            expect(container.querySelector('.hw-score-chip')).toBeNull();
            expect(overdueSection.querySelector('.hw-status-ink')).not.toBeNull();
            expect(overdueSection.querySelector('.hw-recipient-inline')).not.toBeNull();
            expect(overdueSection.querySelector('.hw-score-whisper')).not.toBeNull();

            // Row testids, progressbar ARIA, and action callbacks intact
            const firstOverdueRow = within(overdueSection).getByTestId('hw-day-row-hw-overdue-1');
            expect(within(firstOverdueRow).getByTestId('hw-ratio-hw-overdue-1').textContent).toBe('3 / 5');
            expect(within(firstOverdueRow).getByTestId('hw-score-hw-overdue-1').textContent).toContain('84%');

            const progressBar = within(firstOverdueRow).getByRole('progressbar', {
                name: 'Submission progress for Overdue Essay 1',
            });
            expect(progressBar.getAttribute('aria-valuenow')).toBe('3');
            expect(progressBar.getAttribute('aria-valuemax')).toBe('5');

            fireEvent.click(within(firstOverdueRow).getByRole('button', { name: 'Remind (2)' }));
            expect(onQuickRemind).toHaveBeenCalledWith(overdueAssignments[0]);

            fireEvent.click(within(firstOverdueRow).getByRole('button', { name: 'Extend' }));
            expect(onQuickExtend).toHaveBeenCalledWith(overdueAssignments[0]);

            fireEvent.click(within(firstOverdueRow).getByRole('button', { name: 'Open' }));
            expect(onOpenDetail).toHaveBeenCalledWith(overdueAssignments[0]);

            // Disclosure reveals remaining overdue items and collapses cleanly
            const expandBtn = within(overdueSection).getByRole('button', {
                name: 'Show 1 more overdue assignments',
            });
            expect(expandBtn.getAttribute('aria-expanded')).toBe('false');
            fireEvent.click(expandBtn);

            expect(within(overdueSection).getByTestId('hw-day-row-hw-overdue-6')).toBeTruthy();
            const collapseBtn = within(overdueSection).getByRole('button', { name: 'Show fewer overdue' });
            expect(collapseBtn.getAttribute('aria-expanded')).toBe('true');
            fireEvent.click(collapseBtn);
            expect(within(overdueSection).queryByTestId('hw-day-row-hw-overdue-6')).toBeNull();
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
