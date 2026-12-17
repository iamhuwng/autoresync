import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClassSession } from '../../types/class.types';
import type { AttendanceClassLedger } from '../../types/classAttendance.types';
import {
    ClassScheduleWorkerError,
    type ClassScheduleDetailResponse,
} from '../../services/classScheduleAttendance.service';
import { ClassScheduleAttendanceTab } from './ClassScheduleAttendanceTab';
import { ClassTestsTab } from './ClassTestsTab';

const {
    mockWorkerConfigured,
    mockGetClassScheduleDetail,
    mockGetClassAttendance,
    mockSaveClassAttendance,
    mockSaveClassLessonNote,
    mockRunClassException,
    mockUpdateClassSchedule,
} = vi.hoisted(() => ({
    mockWorkerConfigured: vi.fn(() => true),
    mockGetClassScheduleDetail: vi.fn(),
    mockGetClassAttendance: vi.fn(),
    mockSaveClassAttendance: vi.fn(),
    mockSaveClassLessonNote: vi.fn(),
    mockRunClassException: vi.fn(),
    mockUpdateClassSchedule: vi.fn(),
}));

vi.mock('../../services/teacherSchedule.service', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../services/teacherSchedule.service')>();
    return {
        ...actual,
        isTeacherScheduleWorkerConfigured: mockWorkerConfigured,
    };
});

vi.mock('../../services/classScheduleAttendance.service', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../services/classScheduleAttendance.service')>();
    return {
        ...actual,
        getClassScheduleDetail: mockGetClassScheduleDetail,
        getClassAttendance: mockGetClassAttendance,
        saveClassAttendance: mockSaveClassAttendance,
        saveClassLessonNote: mockSaveClassLessonNote,
        runClassException: mockRunClassException,
        updateClassSchedule: mockUpdateClassSchedule,
    };
});

vi.mock('../../components/teacher-ui', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../components/teacher-ui')>();
    return {
        ...actual,
        toast: {
            success: vi.fn(),
            warning: vi.fn(),
            error: vi.fn(),
            info: vi.fn(),
        },
    };
});

const NOW_MS = new Date('2026-12-17T10:00:00+07:00').getTime();

const SAMPLE_CLASS: ClassSession = {
    id: 'cls-1',
    classCode: 'IELTS6',
    name: 'IELTS 6.5 Evening',
    status: 'active',
    mode: 'class',
    createdBy: 'teacher-1',
    createdAt: new Date('2026-12-01T00:00:00+07:00').getTime(),
    updatedAt: NOW_MS,
    term: {
        startDate: '2026-12-01',
        endDate: '2027-02-28',
        endAtMs: new Date('2027-02-28T23:59:59.999+07:00').getTime(),
        plannedSessionCount: 38,
    },
    scheduleSummary: {
        label: 'Mon, Wed, Fri · 18:00–19:30',
        slotCount: 1,
        weekdays: [1, 3, 5],
        updatedAtMs: NOW_MS,
    },
    scheduleRevision: 2,
    students: {
        s1: {
            id: 's1',
            uid: 's1',
            name: 'An Nguyen',
            status: 'active',
            joinedAt: new Date('2026-12-01T00:00:00+07:00').getTime(),
            lastActiveAt: NOW_MS,
            isOnline: false,
            assignments: {},
        },
        s2: {
            id: 's2',
            uid: 's2',
            name: 'Binh Tran',
            status: 'active',
            joinedAt: new Date('2026-12-01T00:00:00+07:00').getTime(),
            lastActiveAt: NOW_MS,
            isOnline: false,
            assignments: {},
        },
        s3: {
            id: 's3',
            uid: 's3',
            name: 'Chi Le',
            status: 'active',
            joinedAt: new Date('2026-12-16T00:00:00+07:00').getTime(),
            lastActiveAt: NOW_MS,
            isOnline: false,
            assignments: {},
        },
    },
    assignments: {},
    settings: { allowLateJoin: true, requireEmail: false, maxStudents: 25 },
    stats: { totalStudents: 3, activeStudents: 3, totalAssignments: 0, completedAssignments: 0 },
};

const SAMPLE_DETAIL: ClassScheduleDetailResponse = {
    classId: 'cls-1',
    classCode: 'IELTS6',
    name: 'IELTS 6.5 Evening',
    ownerUid: 'teacher-1',
    status: 'active',
    effectiveStatus: 'active',
    term: SAMPLE_CLASS.term!,
    scheduleSummary: SAMPLE_CLASS.scheduleSummary!,
    scheduleRevision: 2,
    pausedAtMs: null,
    archivedAtMs: null,
    reusedFromClassId: null,
    slots: [{ slotId: 'slot-1', weekdays: [1, 3, 5], startMinute: 1080, durationMinutes: 90 }],
    events: [
        {
            eventId: 'cls_cls-1_slot-1_20261201',
            teacherId: 'teacher-1',
            title: 'IELTS 6.5 Evening',
            localDate: '2026-12-01',
            startMinute: 1080,
            durationMinutes: 90,
            target: { kind: 'class', id: 'cls-1', label: 'IELTS 6.5 Evening' },
            recurrence: { frequency: 'weekdays', weekdays: [1, 3, 5], endDate: '2027-02-28' },
            canceled: false,
            notifyStudents: true,
            classSchedule: { classId: 'cls-1', slotId: 'slot-1', occurrenceKind: 'regular' },
            createdAtMs: NOW_MS,
            updatedAtMs: NOW_MS,
        },
    ],
    occurrences: [],
    linkedOriginalCourseIds: [],
    linkedCourses: [],
    enrolledStudentUids: ['s1', 's2', 's3'],
    updatedAtMs: NOW_MS,
};

const SAMPLE_LEDGER: AttendanceClassLedger = {
    classId: 'cls-1',
    className: 'IELTS 6.5 Evening',
    sessions: [
        {
            occurrenceId: 'occ-past',
            eventId: 'cls_cls-1_slot-1_20261201',
            localDate: '2026-12-14',
            startMinute: 1080,
            durationMinutes: 90,
            startAtMs: new Date('2026-12-14T18:00:00+07:00').getTime(),
            endAtMs: new Date('2026-12-14T19:30:00+07:00').getTime(),
            title: 'IELTS 6.5 Evening',
            isPast: true,
            occurrenceKind: 'regular',
            canceled: false,
            rollCallTaken: true,
            roster: [
                { id: 's1', name: 'An Nguyen' },
                { id: 's2', name: 'Binh Tran' },
            ],
            records: {
                s1: { status: 'present', updatedAtMs: NOW_MS, updatedBy: 'teacher-1' },
                s2: { status: 'absent', updatedAtMs: NOW_MS, updatedBy: 'teacher-1' },
            },
            includeLateJoinerIds: [],
            updatedAtMs: NOW_MS,
            updatedBy: 'teacher-1',
            lessonNote: null,
        },
        {
            occurrenceId: 'occ-upcoming',
            eventId: 'cls_cls-1_slot-1_20261201',
            localDate: '2026-12-18',
            startMinute: 1080,
            durationMinutes: 90,
            startAtMs: new Date('2026-12-18T18:00:00+07:00').getTime(),
            endAtMs: new Date('2026-12-18T19:30:00+07:00').getTime(),
            title: 'IELTS 6.5 Evening',
            isPast: false,
            occurrenceKind: 'regular',
            canceled: false,
            rollCallTaken: false,
            roster: [
                { id: 's1', name: 'An Nguyen' },
                { id: 's2', name: 'Binh Tran' },
                { id: 's3', name: 'Chi Le' },
            ],
            records: {},
            includeLateJoinerIds: [],
            updatedAtMs: null,
            updatedBy: null,
            lessonNote: null,
        },
    ],
    students: [
        {
            studentId: 's1',
            name: 'An Nguyen',
            isFormer: false,
            recordsByOccurrenceId: {
                'occ-past': { status: 'present', updatedAtMs: NOW_MS, updatedBy: 'teacher-1' },
                'occ-upcoming': null,
            },
            stats: {
                present: 1,
                late: 0,
                absent: 0,
                excused: 0,
                attendedTotal: 1,
                countedTotal: 1,
                totalMarked: 1,
                rate: 1,
                ratePercent: 100,
                rateLabel: '100% (1/1)',
            },
        },
        {
            studentId: 's2',
            name: 'Binh Tran',
            isFormer: false,
            recordsByOccurrenceId: {
                'occ-past': { status: 'absent', updatedAtMs: NOW_MS, updatedBy: 'teacher-1' },
                'occ-upcoming': null,
            },
            stats: {
                present: 0,
                late: 0,
                absent: 1,
                excused: 0,
                attendedTotal: 0,
                countedTotal: 1,
                totalMarked: 1,
                rate: 0,
                ratePercent: 0,
                rateLabel: '0% (0/1)',
            },
        },
    ],
    summary: {
        present: 1,
        late: 0,
        absent: 1,
        excused: 0,
        attendedTotal: 1,
        countedTotal: 2,
        totalMarked: 2,
        rate: 0.5,
        ratePercent: 50,
        rateLabel: '50% (1/2)',
    },
    lessonNotes: {},
    updatedAtMs: NOW_MS,
};

beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open');
    });
    mockWorkerConfigured.mockReturnValue(true);
    mockGetClassScheduleDetail.mockResolvedValue(SAMPLE_DETAIL);
    mockGetClassAttendance.mockResolvedValue(SAMPLE_LEDGER);
    mockSaveClassAttendance.mockReset();
    mockSaveClassLessonNote.mockReset();
    mockRunClassException.mockReset();
    mockUpdateClassSchedule.mockReset();
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('ClassScheduleAttendanceTab', () => {
    it('renders calm unavailable notice without calling Worker when unconfigured', () => {
        mockWorkerConfigured.mockReturnValue(false);

        render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId={null}
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        expect(screen.getByTestId('csa-unavailable')).toBeTruthy();
        expect(mockGetClassScheduleDetail).not.toHaveBeenCalled();
        expect(mockGetClassAttendance).not.toHaveBeenCalled();
    });

    it('supports Mark all Present, late-joiner inclusion, sticky dirty Save bar, and reports dirty state', async () => {
        const onDirtyChange = vi.fn();
        mockSaveClassAttendance.mockResolvedValue({
            classId: 'cls-1',
            occurrenceId: 'occ-past',
            attendance: {
                occurrenceId: 'occ-past',
                classId: 'cls-1',
                records: {},
                rollCallTaken: true,
                rosterSnapshot: [],
                updatedAtMs: NOW_MS + 1000,
                updatedBy: 'teacher-1',
            },
            overwroteStaleHistory: false,
        });

        render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId="occ-past"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={onDirtyChange}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-roster-list')).toBeTruthy();
        });

        // Quiet staged "+ Include later-enrolled student (1)" for Chi Le
        expect(screen.getByTestId('csa-late-joiners').textContent).toContain(
            '+ Include later-enrolled student (1)',
        );
        fireEvent.click(screen.getByText('+ Include later-enrolled student (1)'));
        fireEvent.click(screen.getByRole('button', { name: 'Include' }));

        // Mark all Present makes roll-call dirty and displays sticky save bar
        fireEvent.click(screen.getByTestId('csa-mark-all-present'));
        expect(screen.getByTestId('csa-sticky-save-bar')).toBeTruthy();
        expect(onDirtyChange).toHaveBeenLastCalledWith(true);

        fireEvent.click(screen.getByTestId('csa-save-rollcall-btn'));
        await waitFor(() => {
            expect(mockSaveClassAttendance).toHaveBeenCalledWith(
                'cls-1',
                'occ-past',
                expect.objectContaining({
                    rollCallTaken: true,
                    includeLateJoinerIds: ['s3'],
                    records: expect.objectContaining({
                        s1: { status: 'present' },
                        s2: { status: 'present' },
                        s3: { status: 'present' },
                    }),
                }),
            );
        });
    });

    it('disables Mark all Present on upcoming sessions and allows Excused pre-marking only', async () => {
        render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId="occ-upcoming"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-upcoming-hint')).toBeTruthy();
        });

        const markAllBtn = screen.getByTestId('csa-mark-all-present') as HTMLButtonElement;
        expect(markAllBtn.disabled).toBe(true);

        const row = screen.getByTestId('csa-student-row-s1');
        const presentBtn = row.querySelector('button.is-present') as HTMLButtonElement;
        const excusedBtn = row.querySelector('button.is-excused') as HTMLButtonElement;
        expect(presentBtn.disabled).toBe(true);
        expect(excusedBtn.disabled).toBe(false);

        fireEvent.click(excusedBtn);
        expect(excusedBtn.getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByTestId('csa-sticky-save-bar')).toBeTruthy();
    });

    it('keeps Roll-call free of exception chrome, opens Timetable weekly session popover for Day off (notify OFF on past, 409 alert), and renders paused Timetable dock + Attendance ledger', async () => {
        mockRunClassException.mockRejectedValueOnce(
            new ClassScheduleWorkerError({
                message: 'Cannot mark a session as day off after attendance has been recorded.',
                status: 409,
                code: 'SESSION_HAS_ATTENDANCE',
            }),
        );

        const { rerender } = render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId="occ-past"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-roster-list')).toBeTruthy();
        });

        // Clean separation: Roll-call has NO ⋯ exception menu and NO Add session button
        expect(screen.queryByTestId('csa-session-menu-trigger')).toBeNull();
        expect(screen.queryByTestId('csa-session-menu-popover')).toBeNull();
        expect(screen.queryByTestId('csa-add-session-btn')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Add session' })).toBeNull();

        // Switch to Timetable to manage dated session exceptions directly from the Weekly Calendar
        rerender(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="timetable"
                selectedOccurrenceId="occ-past"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        const pastBlock = screen.getByTestId('csa-week-session-occ-past');
        expect(pastBlock.getAttribute('aria-expanded')).toBe('false');
        fireEvent.click(pastBlock);

        expect(pastBlock.getAttribute('aria-expanded')).toBe('true');
        const popover = screen.getByTestId('csa-week-session-popover');
        expect(popover).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Reschedule…' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Mark Day off…' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Take Roll-call' })).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Mark Day off…' }));
        expect(screen.queryByTestId('csa-week-session-popover')).toBeNull();

        const notifyToggle = screen.getByLabelText('Notify students in app') as HTMLInputElement;
        expect(notifyToggle.checked).toBe(false);

        fireEvent.click(screen.getByRole('button', { name: 'Confirm Day off' }));
        await waitFor(() => {
            expect(screen.getByRole('alert').textContent).toContain(
                'Cannot mark a session as day off after attendance has been recorded.',
            );
        });

        // Close Day-off dialog before testing paused Timetable dock
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        // Timetable view stays enabled on paused classes so conflicts can be resolved
        rerender(
            <ClassScheduleAttendanceTab
                classData={{ ...SAMPLE_CLASS, status: 'paused' }}
                effectiveStatus="paused"
                view="timetable"
                selectedOccurrenceId="occ-past"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );
        expect(screen.getByTestId('csa-timetable-view')).toBeTruthy();
        expect(screen.getByTestId('csa-timetable-dock')).toBeTruthy();
        // Unchanged timetable hides delta pill and keeps Update timetable disabled
        expect(screen.queryByTestId('td-change-summary')).toBeNull();
        expect((screen.getByTestId('csa-save-timetable-btn') as HTMLButtonElement).disabled).toBe(true);

        // Editing a weekday reveals compact delta pill and enables Update timetable on paused classes
        fireEvent.click(screen.getByRole('button', { name: 'Tuesday' }));
        const deltaPill = screen.getByTestId('td-change-summary');
        expect(deltaPill.textContent).toMatch(/^\+\d+ sessions · \d+ total$/);
        expect((screen.getByTestId('csa-save-timetable-btn') as HTMLButtonElement).disabled).toBe(false);

        // Attendance ledger renders upfront rate and Export CSV button
        rerender(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="attendance"
                selectedOccurrenceId="occ-past"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );
        expect(screen.getByTestId('csa-attendance-view')).toBeTruthy();
        expect(screen.getByTestId('csa-ledger-rate').textContent).toBe('50% (1/2)');
        expect(screen.getByTestId('csa-export-csv-btn')).toBeTruthy();
    });

    it('wires SessionLessonNoteToggle into the session header slot and syncs ledger note immediately without full reload', async () => {
        const savedNote = {
            occurrenceId: 'occ-past',
            classId: 'cls-1',
            text: 'Reviewed Task 2 essay structure',
            updatedAtMs: NOW_MS + 500,
            updatedBy: 'teacher-1',
        };
        mockSaveClassLessonNote.mockResolvedValueOnce({
            classId: 'cls-1',
            occurrenceId: 'occ-past',
            lessonNote: savedNote,
        });

        const { rerender } = render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId="occ-past"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('session-lesson-note-trigger')).toBeTruthy();
        });

        // Initial load called getClassAttendance once
        expect(mockGetClassAttendance).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole('button', { name: '+ Add lesson note' }));
        fireEvent.change(screen.getByTestId('session-lesson-note-input'), {
            target: { value: 'Reviewed Task 2 essay structure' },
        });
        fireEvent.click(screen.getByTestId('session-lesson-note-save'));

        await waitFor(() => {
            expect(screen.getByTestId('session-lesson-note-text').textContent).toBe(
                'Reviewed Task 2 essay structure',
            );
        });

        // Ledger updated in memory without re-fetching
        expect(mockGetClassAttendance).toHaveBeenCalledTimes(1);

        // Switching to another session and back preserves the in-memory saved note
        rerender(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId="occ-upcoming"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );
        expect(screen.getByRole('button', { name: '+ Add lesson note' })).toBeTruthy();

        rerender(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId="occ-past"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );
        expect(screen.getByTestId('session-lesson-note-text').textContent).toBe(
            'Reviewed Task 2 essay structure',
        );
    });

    it('fetches schedule and attendance only once when nowMs prop is omitted (no render-time Date.now loop)', async () => {
        render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId="occ-past"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-roster-list')).toBeTruthy();
        });

        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(mockGetClassScheduleDetail).toHaveBeenCalledTimes(1);
        expect(mockGetClassAttendance).toHaveBeenCalledTimes(1);
    });

    it('omits .csa-timetable-intro bloat, renders Add another time labels, and derives session count from actual events', async () => {
        // Deliberately pass a stale plannedSessionCount (35) while detail.events actually has 38 regular sessions
        mockGetClassScheduleDetail.mockResolvedValueOnce({
            ...SAMPLE_DETAIL,
            term: {
                ...SAMPLE_DETAIL.term!,
                plannedSessionCount: 35,
            },
        });

        const { container } = render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="timetable"
                selectedOccurrenceId={null}
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-timetable-view')).toBeTruthy();
        });

        // Intro heading/prose bloat is completely removed
        expect(container.querySelector('.csa-timetable-intro')).toBeNull();
        expect(screen.queryByRole('heading', { name: 'Weekly timetable' })).toBeNull();
        expect(screen.getByText('Weekly meeting times')).toBeTruthy();
        expect(
            screen.getByText(/Add another time if this class meets at different hours on other days/i),
        ).toBeTruthy();

        // Derived from detail.events (38) instead of stale plannedSessionCount (35)
        expect(screen.getByTestId('csa-term-session-count').textContent).toContain('38 planned sessions');

        // Unchanged state hides td-change-summary and disables Update timetable
        expect(screen.queryByTestId('td-change-summary')).toBeNull();
        expect((screen.getByTestId('csa-save-timetable-btn') as HTMLButtonElement).disabled).toBe(true);

        // Clicking Add another time reveals Time 1 / Time 2 headers and marks timetable dirty
        fireEvent.click(screen.getByRole('button', { name: 'Add another time' }));
        expect(screen.getByText('Time 1')).toBeTruthy();
        expect(screen.getByText('Time 2')).toBeTruthy();
        expect(screen.getByTestId('td-change-summary')).toBeTruthy();
        expect((screen.getByTestId('csa-save-timetable-btn') as HTMLButtonElement).disabled).toBe(false);
    });

    it('falls back to term.plannedSessionCount when detail.events is empty and keeps legacy bootstrap save enabled', async () => {
        mockGetClassScheduleDetail.mockResolvedValueOnce({
            ...SAMPLE_DETAIL,
            term: null,
            slots: [],
            events: [],
        });

        render(
            <ClassScheduleAttendanceTab
                classData={{ ...SAMPLE_CLASS, term: undefined }}
                effectiveStatus="active"
                view="timetable"
                selectedOccurrenceId={null}
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-timetable-view')).toBeTruthy();
        });

        expect(screen.getByTestId('td-change-summary')).toBeTruthy();
        const saveBtn = screen.getByTestId('csa-save-timetable-btn') as HTMLButtonElement;
        expect(saveBtn.textContent).toBe('Save timetable');
        expect(saveBtn.disabled).toBe(false);
    });

    it('excludes canceled regular day-off occurrences from planned session count and notes days off separately', async () => {
        const baseEvent = SAMPLE_DETAIL.events[0];
        mockGetClassScheduleDetail.mockResolvedValueOnce({
            ...SAMPLE_DETAIL,
            events: [
                {
                    ...baseEvent,
                    exceptions: {
                        '2026-12-18': {
                            kind: 'off',
                            canceled: true,
                            reason: 'Holiday',
                            originalDate: '2026-12-18',
                        },
                    },
                },
            ],
        });

        render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="timetable"
                selectedOccurrenceId={null}
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-timetable-view')).toBeTruthy();
        });

        const countText = screen.getByTestId('csa-term-session-count').textContent ?? '';
        expect(countText).toContain('37 planned sessions');
        expect(countText).toContain('1 day off');
    });

    it('renders Roll-call Mini Month Calendar with month navigation, multi-session day switcher, clickable day-off dates, and quick-jump chips', async () => {
        const onRequestOccurrenceChange = vi.fn();
        const richLedger: AttendanceClassLedger = {
            ...SAMPLE_LEDGER,
            sessions: [
                SAMPLE_LEDGER.sessions[0], // 2026-12-14 Regular Taken
                {
                    occurrenceId: 'occ-dec16-extra',
                    eventId: 'cls_cls-1_extra_1',
                    localDate: '2026-12-16',
                    startMinute: 540,
                    durationMinutes: 90,
                    startAtMs: new Date('2026-12-16T09:00:00+07:00').getTime(),
                    endAtMs: new Date('2026-12-16T10:30:00+07:00').getTime(),
                    title: 'Speaking Workshop',
                    isPast: true,
                    occurrenceKind: 'extra',
                    canceled: false,
                    rollCallTaken: true,
                    roster: [
                        { id: 's1', name: 'An Nguyen' },
                        { id: 's2', name: 'Binh Tran' },
                    ],
                    records: {
                        s1: { status: 'present', updatedAtMs: NOW_MS, updatedBy: 'teacher-1' },
                        s2: { status: 'present', updatedAtMs: NOW_MS, updatedBy: 'teacher-1' },
                    },
                    includeLateJoinerIds: [],
                    updatedAtMs: NOW_MS,
                    updatedBy: 'teacher-1',
                    lessonNote: null,
                },
                {
                    occurrenceId: 'occ-dec16-reg',
                    eventId: 'cls_cls-1_slot-1_20261201',
                    localDate: '2026-12-16',
                    startMinute: 1080,
                    durationMinutes: 90,
                    startAtMs: new Date('2026-12-16T18:00:00+07:00').getTime(),
                    endAtMs: new Date('2026-12-16T19:30:00+07:00').getTime(),
                    title: 'IELTS 6.5 Evening',
                    isPast: true,
                    occurrenceKind: 'regular',
                    canceled: false,
                    rollCallTaken: false,
                    roster: [
                        { id: 's1', name: 'An Nguyen' },
                        { id: 's2', name: 'Binh Tran' },
                    ],
                    records: {},
                    includeLateJoinerIds: [],
                    updatedAtMs: null,
                    updatedBy: null,
                    lessonNote: null,
                },
                {
                    occurrenceId: 'occ-dec18-off',
                    eventId: 'cls_cls-1_slot-1_20261201',
                    localDate: '2026-12-18',
                    startMinute: 1080,
                    durationMinutes: 90,
                    startAtMs: new Date('2026-12-18T18:00:00+07:00').getTime(),
                    endAtMs: new Date('2026-12-18T19:30:00+07:00').getTime(),
                    title: 'IELTS 6.5 Evening',
                    isPast: false,
                    occurrenceKind: 'regular',
                    canceled: true,
                    exceptionKind: 'off',
                    exceptionReason: 'Holiday',
                    rollCallTaken: false,
                    roster: [],
                    records: {},
                    includeLateJoinerIds: [],
                    updatedAtMs: null,
                    updatedBy: null,
                    lessonNote: null,
                },
                {
                    occurrenceId: 'occ-jan04',
                    eventId: 'cls_cls-1_slot-1_20261201',
                    localDate: '2027-01-04',
                    startMinute: 1080,
                    durationMinutes: 90,
                    startAtMs: new Date('2027-01-04T18:00:00+07:00').getTime(),
                    endAtMs: new Date('2027-01-04T19:30:00+07:00').getTime(),
                    title: 'IELTS 6.5 Evening',
                    isPast: false,
                    occurrenceKind: 'regular',
                    canceled: false,
                    rollCallTaken: false,
                    roster: [],
                    records: {},
                    includeLateJoinerIds: [],
                    updatedAtMs: null,
                    updatedBy: null,
                    lessonNote: null,
                },
            ],
        };
        mockGetClassAttendance.mockResolvedValueOnce(richLedger);

        const { rerender } = render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId="occ-dec16-extra"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={onRequestOccurrenceChange}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-mini-calendar')).toBeTruthy();
        });

        expect(screen.getByTestId('csa-cal-month-label').textContent).toBe('December 2026');

        // Multi-session day switcher renders both Dec 16 sessions and fires onRequestOccurrenceChange
        expect(screen.getByTestId('csa-day-sessions')).toBeTruthy();
        fireEvent.click(screen.getByTestId('csa-day-pill-occ-dec16-reg'));
        expect(onRequestOccurrenceChange).toHaveBeenCalledWith('occ-dec16-reg');

        // Canceled day-off date (Dec 18) has .is-off class and remains clickable
        const offDayBtn = screen.getByTestId('csa-cal-day-2026-12-18');
        expect(offDayBtn.classList.contains('is-off')).toBe(true);
        fireEvent.click(offDayBtn);
        expect(onRequestOccurrenceChange).toHaveBeenCalledWith('occ-dec18-off');

        // Next unmarked (1) chip jumps to earliest unmarked past/today session (occ-dec16-reg)
        const unmarkedBtn = screen.getByTestId('csa-jump-unmarked');
        expect(unmarkedBtn.textContent).toBe('Next unmarked (1)');
        fireEvent.click(unmarkedBtn);
        expect(onRequestOccurrenceChange).toHaveBeenLastCalledWith('occ-dec16-reg');

        // Month navigation lets user browse freely without snapping back
        fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
        expect(screen.getByTestId('csa-cal-month-label').textContent).toBe('January 2027');
        expect(screen.getByTestId('csa-cal-day-2027-01-04')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
        expect(screen.getByTestId('csa-cal-month-label').textContent).toBe('December 2026');

        // Auto-syncs displayed month when selectedOccurrenceId moves to January 2027
        rerender(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId="occ-jan04"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={onRequestOccurrenceChange}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );
        expect(screen.getByTestId('csa-cal-month-label').textContent).toBe('January 2027');
    });

    it('renders Timetable Term Progress Ribbon, live Mon-Sun weekly grid with current-week extra blocks, and compact 1-letter weekday chips', async () => {
        mockGetClassAttendance.mockResolvedValueOnce({
            ...SAMPLE_LEDGER,
            sessions: [
                ...SAMPLE_LEDGER.sessions,
                {
                    occurrenceId: 'occ-dec16-extra',
                    eventId: 'cls_cls-1_extra_1',
                    localDate: '2026-12-16', // Wednesday in the current week (Mon Dec 14 - Sun Dec 20)
                    startMinute: 540,
                    durationMinutes: 90,
                    startAtMs: new Date('2026-12-16T09:00:00+07:00').getTime(),
                    endAtMs: new Date('2026-12-16T10:30:00+07:00').getTime(),
                    title: 'Speaking Workshop',
                    isPast: true,
                    occurrenceKind: 'extra',
                    canceled: false,
                    rollCallTaken: true,
                    roster: [],
                    records: {},
                    includeLateJoinerIds: [],
                    updatedAtMs: NOW_MS,
                    updatedBy: 'teacher-1',
                    lessonNote: null,
                },
            ],
        });

        render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="timetable"
                selectedOccurrenceId={null}
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-weekly-grid')).toBeTruthy();
        });

        // Term Progress Ribbon shows progress bar and done/left summary
        expect(screen.getByTestId('csa-term-ribbon')).toBeTruthy();
        const progressEl = screen.getByTestId('csa-term-progress') as HTMLProgressElement;
        expect(progressEl.max).toBe(38);
        expect(progressEl.value).toBe(7);
        expect(screen.getByTestId('csa-term-session-count').textContent).toContain('7 of 38 planned sessions done');
        expect(screen.getByTestId('csa-term-session-count').textContent).toContain('73 days left');

        // Compact 1-letter weekday chips keep full accessible names & titles
        const tueBtn = screen.getByRole('button', { name: 'Tuesday' });
        expect(tueBtn.textContent).toBe('T');
        expect(tueBtn.getAttribute('title')).toBe('Tuesday');

        // Weekly grid initially shows Mon/Wed/Fri regular blocks + Wed current-week Extra block, and empty Tue
        expect(screen.getByTestId('csa-week-col-2').textContent).toContain('—');
        const wedCol = screen.getByTestId('csa-week-col-3');
        expect(wedCol.textContent).toContain('09:00 – 10:30');
        expect(wedCol.textContent).toContain('Extra · 90m');
        expect(wedCol.textContent).toContain('18:00 – 19:30');
        expect(wedCol.textContent).toContain('Regular · 90m');

        // Toggling Tuesday updates the weekly grid live
        fireEvent.click(tueBtn);
        expect(screen.getByTestId('csa-week-col-2').textContent).toContain('18:00 – 19:30');
        expect(screen.getByTestId('csa-week-col-2').textContent).toContain('Regular · 90m');
    });

    it('maps Sunday Extra sessions and Sunday regular slots to the Sun column (Astra P1 regression)', async () => {
        mockGetClassAttendance.mockResolvedValueOnce({
            ...SAMPLE_LEDGER,
            sessions: [
                ...SAMPLE_LEDGER.sessions,
                {
                    occurrenceId: 'occ-dec20-sun-extra',
                    eventId: 'cls_cls-1_extra_sun',
                    localDate: '2026-12-20', // Sunday in the current week (Mon Dec 14 - Sun Dec 20)
                    startMinute: 600,
                    durationMinutes: 60,
                    startAtMs: new Date('2026-12-20T10:00:00+07:00').getTime(),
                    endAtMs: new Date('2026-12-20T11:00:00+07:00').getTime(),
                    title: 'Sunday Speaking Clinic',
                    isPast: false,
                    occurrenceKind: 'extra',
                    canceled: false,
                    rollCallTaken: false,
                    roster: [],
                    records: {},
                    includeLateJoinerIds: [],
                    updatedAtMs: NOW_MS,
                    updatedBy: 'teacher-1',
                    lessonNote: null,
                },
            ],
        });

        render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="timetable"
                selectedOccurrenceId={null}
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-week-col-0')).toBeTruthy();
        });

        // Sunday Extra session appears in Sun column (day = 0)
        const sunCol = screen.getByTestId('csa-week-col-0');
        expect(sunCol.textContent).toContain('Sun');
        expect(sunCol.textContent).toContain('10:00 – 11:00');
        expect(sunCol.textContent).toContain('Extra · 60m');

        // Toggling Sunday regular weekday also renders the regular block in the same Sun column
        fireEvent.click(screen.getByRole('button', { name: 'Sunday' }));
        expect(sunCol.textContent).toContain('18:00 – 19:30');
        expect(sunCol.textContent).toContain('Regular · 90m');
    });

    it('supports selection-based Timetable Bulk Actions (duration, room/link, guarded delete) and footer Reset edits', async () => {
        render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="timetable"
                selectedOccurrenceId={null}
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('tc-schedule-slot-0')).toBeTruthy();
        });

        // Selection rail and bulk bar are hidden when only 1 time group exists
        expect(screen.queryByTestId('tc-slot-deck-rail')).toBeNull();
        expect(screen.queryByTestId('tc-slot-bulk-bar')).toBeNull();

        // Duplicate twice to create 3 time groups; selection rail appears, bulk bar stays hidden while 0 selected
        fireEvent.click(screen.getByRole('button', { name: 'Duplicate time 1' }));
        fireEvent.click(screen.getByRole('button', { name: 'Duplicate time 2' }));
        expect(screen.getByTestId('tc-schedule-slot-1')).toBeTruthy();
        expect(screen.getByTestId('tc-schedule-slot-2')).toBeTruthy();
        expect(screen.getByTestId('tc-slot-deck-rail').textContent).toContain('Select times to bulk edit');
        expect(screen.queryByTestId('tc-slot-bulk-bar')).toBeNull();

        // Select Time 1 and Time 2 (leaving Time 3 unselected)
        fireEvent.click(screen.getByTestId('tc-slot-select-0'));
        fireEvent.click(screen.getByTestId('tc-slot-select-1'));

        const selectAllCheckbox = screen.getByTestId('tc-slot-select-all') as HTMLInputElement;
        expect(selectAllCheckbox.indeterminate).toBe(true);
        expect(screen.getByTestId('tc-slot-deck-rail').textContent).toContain('2 of 3 selected');
        expect(screen.getByTestId('tc-slot-bulk-bar')).toBeTruthy();

        // Bulk Duration updates ONLY selected slots (Time 1 & Time 2 -> 120 min, Time 3 stays 90 min)
        fireEvent.change(screen.getByTestId('tc-bulk-duration-select'), { target: { value: '120' } });
        expect((screen.getByTestId('tc-schedule-slot-0').querySelector('select') as HTMLSelectElement).value).toBe('120');
        expect((screen.getByTestId('tc-schedule-slot-1').querySelector('select') as HTMLSelectElement).value).toBe('120');
        expect((screen.getByTestId('tc-schedule-slot-2').querySelector('select') as HTMLSelectElement).value).toBe('90');

        // Bulk Room / Link applies ONLY to selected slots (Time 1 & Time 2), leaving Time 3 untouched
        fireEvent.click(screen.getByTestId('tc-bulk-room-toggle'));
        const bulkDrawer = screen.getByTestId('tc-bulk-room-drawer');
        fireEvent.change(bulkDrawer.querySelector('input[type="text"]') as HTMLInputElement, {
            target: { value: 'Room 305' },
        });
        fireEvent.change(bulkDrawer.querySelector('input[type="url"]') as HTMLInputElement, {
            target: { value: 'https://meet.google.com/abc-defg-hij' },
        });
        fireEvent.click(screen.getByTestId('tc-bulk-room-apply'));

        expect(screen.queryByTestId('tc-bulk-room-drawer')).toBeNull();
        expect(screen.getByTestId('tc-schedule-slot-0').querySelector('.tc-slot-meta-toggle')?.textContent).toContain('Room 305');
        expect(screen.getByTestId('tc-schedule-slot-1').querySelector('.tc-slot-meta-toggle')?.textContent).toContain('Room 305');
        expect(screen.getByTestId('tc-schedule-slot-2').querySelector('.tc-slot-meta-toggle')?.textContent).toContain('Room / Link');

        // Selecting all 3 blocks Bulk Delete via aria-disabled="true" so >= 1 meeting time always remains
        fireEvent.click(selectAllCheckbox);
        expect(selectAllCheckbox.checked).toBe(true);
        const bulkDeleteBtn = screen.getByTestId('tc-bulk-delete');
        expect(bulkDeleteBtn.getAttribute('aria-disabled')).toBe('true');
        fireEvent.click(bulkDeleteBtn);
        expect(screen.getByTestId('tc-schedule-slot-2')).toBeTruthy();

        // Unselect Time 3 -> deleting selected removes ONLY Time 1 & Time 2, keeping untouched Time 3 (90 min)
        fireEvent.click(screen.getByTestId('tc-slot-select-2'));
        expect(bulkDeleteBtn.getAttribute('aria-disabled')).toBeNull();
        fireEvent.click(bulkDeleteBtn);
        expect(screen.queryByTestId('tc-schedule-slot-1')).toBeNull();
        expect(screen.queryByTestId('tc-slot-bulk-bar')).toBeNull();
        expect((screen.getByTestId('tc-schedule-slot-0').querySelector('select') as HTMLSelectElement).value).toBe('90');

        // Reset edits renders inside the unified timetable action dock and restores baseline cleanly
        const resetBtn = screen.getByTestId('tc-bulk-reset-edits');
        expect(resetBtn.closest('.csa-timetable-dock')).toBeTruthy();
        fireEvent.click(resetBtn);
        expect(screen.queryByTestId('tc-schedule-slot-1')).toBeNull();
        expect((screen.getByTestId('tc-schedule-slot-0').querySelector('select') as HTMLSelectElement).value).toBe('90');
        expect((screen.getByTestId('csa-save-timetable-btn') as HTMLButtonElement).disabled).toBe(true);
    });

    it('supports interactive Weekly Calendar navigation, per-day + prefill, Take Roll-call jump, Day-off popover, and unified Action Dock date picker', async () => {
        const onRequestViewChange = vi.fn();
        const onRequestOccurrenceChange = vi.fn();

        mockGetClassAttendance.mockResolvedValueOnce({
            ...SAMPLE_LEDGER,
            sessions: [
                SAMPLE_LEDGER.sessions[0], // Mon 2026-12-14 Regular (rollCallTaken)
                {
                    ...SAMPLE_LEDGER.sessions[1], // Fri 2026-12-18 Day off
                    occurrenceId: 'occ-dec18-off',
                    canceled: true,
                    exceptionKind: 'off',
                    exceptionReason: 'Holiday',
                },
            ],
        });

        render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="timetable"
                selectedOccurrenceId={null}
                onRequestViewChange={onRequestViewChange}
                onRequestOccurrenceChange={onRequestOccurrenceChange}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-week-range-label')).toBeTruthy();
        });

        // Week navigation header: bold date range, Next/Prev stepping, and quiet This week jump chip
        expect(screen.getByTestId('csa-week-range-label').textContent).toBe('14 – 20 Dec 2026');
        expect(screen.queryByTestId('csa-week-this-week')).toBeNull();
        expect(screen.getByTestId('csa-add-session-btn')).toBeTruthy();

        // Today column (Thu 17 Dec) carries .is-today highlight
        expect(screen.getByTestId('csa-week-col-4').classList.contains('is-today')).toBe(true);

        fireEvent.click(screen.getByTestId('csa-week-next'));
        expect(screen.getByTestId('csa-week-range-label').textContent).toBe('21 – 27 Dec 2026');
        expect(screen.getByTestId('csa-week-this-week')).toBeTruthy();

        fireEvent.click(screen.getByTestId('csa-week-this-week'));
        expect(screen.getByTestId('csa-week-range-label').textContent).toBe('14 – 20 Dec 2026');
        expect(screen.queryByTestId('csa-week-this-week')).toBeNull();

        // Per-day + button opens Add Extra / Make-up dialog pre-filled with that exact date
        fireEvent.click(screen.getByTestId('csa-week-col-add-2026-12-15'));
        const adhocDateInput = screen.getByLabelText('Date') as HTMLInputElement;
        expect(adhocDateInput.value).toBe('2026-12-15');
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        // Day-off block opens popover with Restore Day off & Schedule Make-up…, and Escape dismisses it
        const offBlock = screen.getByTestId('csa-week-session-occ-dec18-off');
        expect(offBlock.classList.contains('is-off')).toBe(true);
        fireEvent.click(offBlock);
        expect(screen.getByRole('button', { name: 'Restore Day off' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Schedule Make-up…' })).toBeTruthy();
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(screen.queryByTestId('csa-week-session-popover')).toBeNull();

        // Regular session popover -> Take Roll-call → switches cleanly to Roll-call on that exact occurrenceId
        fireEvent.click(screen.getByTestId('csa-week-session-occ-past'));
        fireEvent.click(screen.getByRole('button', { name: 'Take Roll-call' }));
        expect(screen.queryByTestId('csa-week-session-popover')).toBeNull();
        expect(onRequestOccurrenceChange).toHaveBeenCalledWith('occ-past');
        expect(onRequestViewChange).toHaveBeenCalledWith('roll-call');

        // Unified Action Dock: From Today (17 Dec) pill opens TavrixUI calendar popover with term bounds
        const dateTrigger = screen.getByTestId('csa-effective-date-trigger');
        expect(dateTrigger.textContent).toContain('From Today (17 Dec)');
        fireEvent.click(dateTrigger);
        expect(screen.getByTestId('csa-effective-date-popover')).toBeTruthy();

        // Dates outside term (before Dec 1, 2026) are disabled
        const beforeTermDay = screen.getByTestId('csa-eff-cal-day-2026-11-30') as HTMLButtonElement;
        expect(beforeTermDay.disabled).toBe(true);

        // Picking Dec 21 updates the pill, closes popover, marks dirty, and reveals Reset edits + delta pill
        fireEvent.click(screen.getByTestId('csa-eff-cal-day-2026-12-21'));
        expect(screen.queryByTestId('csa-effective-date-popover')).toBeNull();
        expect(dateTrigger.textContent).toContain('From 21 Dec');
        expect(screen.getByTestId('td-change-summary').textContent).toContain('38 sessions');
        expect(screen.getByTestId('tc-bulk-reset-edits')).toBeTruthy();
        expect((screen.getByTestId('csa-save-timetable-btn') as HTMLButtonElement).disabled).toBe(false);

        // Reset edits restores From Today (17 Dec) and hides delta pill
        fireEvent.click(screen.getByTestId('tc-bulk-reset-edits'));
        expect(dateTrigger.textContent).toContain('From Today (17 Dec)');
        expect(screen.queryByTestId('td-change-summary')).toBeNull();
        expect((screen.getByTestId('csa-save-timetable-btn') as HTMLButtonElement).disabled).toBe(true);
    });

    it('opens Roll-call Mini Calendar context menu via right-click on regular, day-off, empty dates, and multi-session pills with keyboard navigation', async () => {
        const onRequestOccurrenceChange = vi.fn();
        const richLedger: AttendanceClassLedger = {
            ...SAMPLE_LEDGER,
            sessions: [
                SAMPLE_LEDGER.sessions[0], // 2026-12-14 Regular
                {
                    occurrenceId: 'occ-dec16-extra',
                    eventId: 'cls_cls-1_extra_1',
                    localDate: '2026-12-16',
                    startMinute: 540,
                    durationMinutes: 90,
                    startAtMs: new Date('2026-12-16T09:00:00+07:00').getTime(),
                    endAtMs: new Date('2026-12-16T10:30:00+07:00').getTime(),
                    title: 'Speaking Workshop',
                    isPast: true,
                    occurrenceKind: 'extra',
                    canceled: false,
                    rollCallTaken: false,
                    roster: [],
                    records: {},
                    includeLateJoinerIds: [],
                    updatedAtMs: null,
                    updatedBy: null,
                    lessonNote: null,
                },
                {
                    occurrenceId: 'occ-dec16-reg',
                    eventId: 'cls_cls-1_slot-1_20261201',
                    localDate: '2026-12-16',
                    startMinute: 1080,
                    durationMinutes: 90,
                    startAtMs: new Date('2026-12-16T18:00:00+07:00').getTime(),
                    endAtMs: new Date('2026-12-16T19:30:00+07:00').getTime(),
                    title: 'IELTS 6.5 Evening',
                    isPast: true,
                    occurrenceKind: 'regular',
                    canceled: false,
                    rollCallTaken: false,
                    roster: [],
                    records: {},
                    includeLateJoinerIds: [],
                    updatedAtMs: null,
                    updatedBy: null,
                    lessonNote: null,
                },
                {
                    occurrenceId: 'occ-dec18-off',
                    eventId: 'cls_cls-1_slot-1_20261201',
                    localDate: '2026-12-18',
                    startMinute: 1080,
                    durationMinutes: 90,
                    startAtMs: new Date('2026-12-18T18:00:00+07:00').getTime(),
                    endAtMs: new Date('2026-12-18T19:30:00+07:00').getTime(),
                    title: 'IELTS 6.5 Evening',
                    isPast: false,
                    occurrenceKind: 'regular',
                    canceled: true,
                    exceptionKind: 'off',
                    exceptionReason: 'Holiday',
                    rollCallTaken: false,
                    roster: [],
                    records: {},
                    includeLateJoinerIds: [],
                    updatedAtMs: null,
                    updatedBy: null,
                    lessonNote: null,
                },
            ],
        };
        mockGetClassAttendance.mockResolvedValueOnce(richLedger);

        render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId="occ-dec16-reg"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={onRequestOccurrenceChange}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-mini-calendar')).toBeTruthy();
        });

        // 1. Right-click Regular date (Dec 14, not currently selected) -> Reschedule, Mark Day off, Open in Roll-call, Add session
        const dec14Btn = screen.getByTestId('csa-cal-day-2026-12-14');
        fireEvent.contextMenu(dec14Btn, { clientX: 140, clientY: 220 });
        const menu = screen.getByTestId('csa-cal-context-menu');
        expect(menu).toBeTruthy();
        expect(screen.getByRole('menuitem', { name: 'Reschedule…' })).toBeTruthy();
        expect(screen.getByRole('menuitem', { name: 'Mark Day off…' })).toBeTruthy();
        expect(screen.getByRole('menuitem', { name: 'Open in Roll-call' })).toBeTruthy();
        expect(screen.getByRole('menuitem', { name: 'Add session on this date…' })).toBeTruthy();

        // ArrowDown moves focus across items in unsupported-focusgroup fallback; Escape closes cleanly
        const rescheduleItem = screen.getByRole('menuitem', { name: 'Reschedule…' });
        rescheduleItem.focus();
        fireEvent.keyDown(rescheduleItem, { key: 'ArrowDown' });
        expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Mark Day off…' }));
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(screen.queryByTestId('csa-cal-context-menu')).toBeNull();

        // 2. Right-click Day-off date (Dec 18) -> Restore Day off, Schedule Make-up…, Add session on this date…
        fireEvent.contextMenu(screen.getByTestId('csa-cal-day-2026-12-18'), { clientX: 200, clientY: 220 });
        expect(screen.getByRole('menuitem', { name: 'Restore Day off' })).toBeTruthy();
        expect(screen.getByRole('menuitem', { name: 'Schedule Make-up…' })).toBeTruthy();
        fireEvent.keyDown(window, { key: 'Escape' });

        // 3. Right-click empty date (Dec 17) -> Add session on this date… pre-fills 2026-12-17
        fireEvent.contextMenu(screen.getByTestId('csa-cal-empty-2026-12-17'), { clientX: 180, clientY: 220 });
        fireEvent.click(screen.getByRole('menuitem', { name: 'Add session on this date…' }));
        expect(screen.queryByTestId('csa-cal-context-menu')).toBeNull();
        expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe('2026-12-17');
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        // 4. Right-click multi-session switcher pill (Extra session) -> Cancel session…, Reschedule…, Open in Roll-call
        fireEvent.contextMenu(screen.getByTestId('csa-day-pill-occ-dec16-extra'), { clientX: 160, clientY: 360 });
        expect(screen.getByRole('menuitem', { name: 'Cancel session…' })).toBeTruthy();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Open in Roll-call' }));
        expect(onRequestOccurrenceChange).toHaveBeenCalledWith('occ-dec16-extra');
    });

    it('opens Mini Calendar context menu when holding right-click and blocks context menu for archived classes', async () => {
        const { rerender } = render(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="active"
                view="roll-call"
                selectedOccurrenceId="occ-past"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('csa-mini-calendar')).toBeTruthy();
        });

        const dec14Btn = screen.getByTestId('csa-cal-day-2026-12-14');
        fireEvent.pointerDown(dec14Btn, { button: 2, clientX: 150, clientY: 210, pointerType: 'mouse', isPrimary: true });

        await waitFor(
            () => {
                expect(screen.getByTestId('csa-cal-context-menu')).toBeTruthy();
            },
            { timeout: 1200 },
        );

        // Releasing right mouse button + browser contextmenu event does not close or crash the open menu
        fireEvent.pointerUp(dec14Btn, { button: 2, clientX: 150, clientY: 210, pointerType: 'mouse' });
        fireEvent.contextMenu(dec14Btn, { clientX: 150, clientY: 210 });
        expect(screen.getByTestId('csa-cal-context-menu')).toBeTruthy();

        // Archived class closes & disables the context menu
        rerender(
            <ClassScheduleAttendanceTab
                classData={SAMPLE_CLASS}
                effectiveStatus="archived"
                view="roll-call"
                selectedOccurrenceId="occ-past"
                onRequestViewChange={vi.fn()}
                onRequestOccurrenceChange={vi.fn()}
                onDirtyChange={vi.fn()}
                nowMs={NOW_MS}
            />,
        );
        expect(screen.queryByTestId('csa-cal-context-menu')).toBeNull();
        fireEvent.contextMenu(screen.getByTestId('csa-cal-day-2026-12-14'), { clientX: 150, clientY: 210 });
        expect(screen.queryByTestId('csa-cal-context-menu')).toBeNull();
    });

    it('renders ClassTestsTab honest under-construction placeholder with optional Open Materials action', () => {
        const onAssignNewTest = vi.fn();
        const { rerender } = render(
            <ClassTestsTab
                assignments={[]}
                onAssignNewTest={onAssignNewTest}
                onViewResults={vi.fn()}
            />,
        );

        expect(screen.getByText('Class Tests — Under construction')).toBeTruthy();
        expect(
            screen.getByText(/We're redesigning this space for live in-class test runs and class scoreboards/i),
        ).toBeTruthy();

        const openMaterialsBtn = screen.getByRole('button', { name: 'Open Materials' });
        fireEvent.click(openMaterialsBtn);
        expect(onAssignNewTest).toHaveBeenCalledTimes(1);

        rerender(
            <ClassTestsTab
                assignments={[]}
                readOnly
                onAssignNewTest={onAssignNewTest}
                onViewResults={vi.fn()}
            />,
        );
        expect(screen.queryByRole('button', { name: 'Open Materials' })).toBeNull();
    });
});
