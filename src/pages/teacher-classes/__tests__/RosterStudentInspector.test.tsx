import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestResultRecord } from '../../../services/testResults.service';
import type { ClassStudent } from '../../../types/class.types';
import type { AttendanceClassLedger } from '../../../types/classAttendance.types';
import type { HomeworkAssignment, HomeworkSubmission } from '../../../types/homework.types';
import { ClassRosterTab, formatClassTenure } from '../ClassRosterTab';
import {
    RosterStudentInspector,
    clearRosterStudentInspectorCache,
} from '../RosterStudentInspector';

const mockGetTeacherStudentResults = vi.fn();
const mockGetUserById = vi.fn();
const mockGetHomeworkByClass = vi.fn();
const mockGetStudentSubmissions = vi.fn();
const mockGetClassStudentNotes = vi.fn();
const mockSaveClassStudentNote = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('../../../services/testResults.service', () => ({
    getTeacherStudentResults: (...args: unknown[]) => mockGetTeacherStudentResults(...args),
}));

vi.mock('../../../services/userService', () => ({
    getUserById: (...args: unknown[]) => mockGetUserById(...args),
}));

vi.mock('../../../services/homeworkManager', () => ({
    getHomeworkByClass: (...args: unknown[]) => mockGetHomeworkByClass(...args),
}));

vi.mock('../../../services/homeworkSubmissionService', () => ({
    getStudentSubmissions: (...args: unknown[]) => mockGetStudentSubmissions(...args),
}));

vi.mock('../../../services/teacherStudentNotes.service', () => ({
    TEACHER_STUDENT_NOTE_MAX_LENGTH: 1000,
    getClassStudentNotes: (...args: unknown[]) => mockGetClassStudentNotes(...args),
    saveClassStudentNote: (...args: unknown[]) => mockSaveClassStudentNote(...args),
}));

vi.mock('../../../components/teacher-ui', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../components/teacher-ui')>();
    return {
        ...actual,
        toast: {
            ...actual.toast,
            success: (...args: unknown[]) => mockToastSuccess(...args),
            error: (...args: unknown[]) => mockToastError(...args),
        },
    };
});

function makeStudent(id: string, name: string, overrides: Partial<ClassStudent> = {}): ClassStudent {
    return {
        id,
        uid: id,
        name,
        email: `${id}@example.com`,
        joinedAt: Date.UTC(2026, 11, 1, 5, 0, 0),
        lastActiveAt: Date.UTC(2026, 11, 16, 10, 0, 0),
        isOnline: true,
        status: 'active',
        ...overrides,
    };
}

function makeResult(
    resultId: string,
    overrides: Partial<TestResultRecord> = {},
): TestResultRecord {
    return {
        resultId,
        sessionCode: 'HW-1',
        testId: `test-${resultId}`,
        studentId: 'stu-1',
        studentName: 'Student One',
        totalScore: 32,
        maxScore: 40,
        percentage: 80,
        bandScore: 0,
        questionResults: [],
        correct: 32,
        incorrect: 8,
        partialCredit: 0,
        totalQuestions: 40,
        submittedAt: Date.UTC(2026, 11, 15, 8, 0, 0),
        timeElapsed: 1800,
        testDuration: 60,
        createdAt: Date.UTC(2026, 11, 15, 8, 0, 0),
        testTitle: `Practice ${resultId}`,
        testType: 'ielts',
        testSkill: 'reading',
        markingStatus: 'auto-marked',
        visibility: {
            contextType: 'homework',
            ownershipResolved: true,
            visibilityOwnerTeacherId: 'teacher-1',
            sourceType: 'homework',
            sourceId: 'hw-1',
            sourceNameSnapshot: 'Homework 1',
            sourceDeleted: false,
            sourceArchived: false,
            classId: 'IELTS1',
        },
        ...overrides,
    } as TestResultRecord;
}

function makeHomework(id: string, overrides: Partial<HomeworkAssignment> = {}): HomeworkAssignment {
    return {
        id,
        createdBy: 'teacher-1',
        createdAt: Date.UTC(2026, 11, 1, 0, 0, 0),
        updatedAt: Date.UTC(2026, 11, 1, 0, 0, 0),
        materialId: `mat-${id}`,
        materialTitle: `Homework ${id}`,
        materialType: 'test',
        materialSkill: 'reading',
        target: { type: 'class', classId: 'IELTS1' },
        scheduling: { dueDate: Date.UTC(2026, 11, 20, 12, 0, 0) },
        config: {
            timerMinutes: null,
            maxAttempts: null,
            feedbackTiming: 'after_completion',
            lateSubmissionAllowed: true,
        },
        visibility: {
            showTimer: true,
            showAttempts: true,
            showDueDate: true,
            showQuestionCount: true,
            showDuration: true,
        },
        status: 'active',
        archived: false,
        stats: { totalAssigned: 2, started: 1, submitted: 1, lateSubmissions: 0 },
        ...overrides,
    };
}

function makeSubmission(
    homeworkId: string,
    overrides: Partial<HomeworkSubmission> = {},
): HomeworkSubmission {
    return {
        id: `sub-${homeworkId}`,
        homeworkId,
        studentId: 'stu-1',
        attemptNumber: 1,
        startedAt: Date.UTC(2026, 11, 10, 8, 0, 0),
        submittedAt: Date.UTC(2026, 11, 10, 8, 30, 0),
        isLate: false,
        status: 'submitted',
        ...overrides,
    };
}

const sampleLedger: AttendanceClassLedger = {
    classId: 'IELTS1',
    className: 'IELTS 1',
    sessions: [
        {
            occurrenceId: 'occ-1',
            eventId: 'evt-1',
            localDate: '2026-12-10',
            startMinute: 1080,
            durationMinutes: 90,
            startAtMs: Date.UTC(2026, 11, 10, 11, 0, 0),
            endAtMs: Date.UTC(2026, 11, 10, 12, 30, 0),
            title: 'IELTS 1',
            isPast: true,
            occurrenceKind: 'regular',
            canceled: false,
            rollCallTaken: true,
            roster: [{ id: 'stu-1', name: 'Student One' }],
            records: {
                'stu-1': { status: 'present', updatedAtMs: 1, updatedBy: 'teacher-1' },
            },
            includeLateJoinerIds: [],
            updatedAtMs: 1,
            updatedBy: 'teacher-1',
        },
        {
            occurrenceId: 'occ-2',
            eventId: 'evt-1',
            localDate: '2026-12-14',
            startMinute: 1080,
            durationMinutes: 90,
            startAtMs: Date.UTC(2026, 11, 14, 11, 0, 0),
            endAtMs: Date.UTC(2026, 11, 14, 12, 30, 0),
            title: 'IELTS 1',
            isPast: true,
            occurrenceKind: 'regular',
            canceled: false,
            rollCallTaken: true,
            roster: [{ id: 'stu-1', name: 'Student One' }],
            records: {
                'stu-1': { status: 'late', updatedAtMs: 1, updatedBy: 'teacher-1' },
            },
            includeLateJoinerIds: [],
            updatedAtMs: 1,
            updatedBy: 'teacher-1',
        },
        {
            occurrenceId: 'occ-3',
            eventId: 'evt-1',
            localDate: '2026-12-16',
            startMinute: 1080,
            durationMinutes: 90,
            startAtMs: Date.UTC(2026, 11, 16, 11, 0, 0),
            endAtMs: Date.UTC(2026, 11, 16, 12, 30, 0),
            title: 'IELTS 1',
            isPast: true,
            occurrenceKind: 'regular',
            canceled: false,
            rollCallTaken: true,
            roster: [{ id: 'stu-1', name: 'Student One' }],
            records: {
                'stu-1': { status: 'absent', updatedAtMs: 1, updatedBy: 'teacher-1' },
            },
            includeLateJoinerIds: [],
            updatedAtMs: 1,
            updatedBy: 'teacher-1',
        },
    ],
    students: [
        {
            studentId: 'stu-1',
            name: 'Student One',
            isFormer: false,
            recordsByOccurrenceId: {
                'occ-1': { status: 'present', updatedAtMs: 1, updatedBy: 'teacher-1' },
                'occ-2': { status: 'late', updatedAtMs: 1, updatedBy: 'teacher-1' },
                'occ-3': { status: 'absent', updatedAtMs: 1, updatedBy: 'teacher-1' },
            },
            stats: {
                present: 1,
                late: 1,
                absent: 1,
                excused: 0,
                attendedTotal: 2,
                countedTotal: 3,
                totalMarked: 3,
                rate: 2 / 3,
                ratePercent: 67,
                rateLabel: '67% (2/3)',
            },
        },
    ],
    summary: {
        present: 1,
        late: 1,
        absent: 1,
        excused: 0,
        attendedTotal: 2,
        countedTotal: 3,
        totalMarked: 3,
        rate: 2 / 3,
        ratePercent: 67,
        rateLabel: '67% (2/3)',
    },
    lessonNotes: {},
    updatedAtMs: 1,
};

describe('RosterStudentInspector & ClassRosterTab integration (Phase 3 P3-B)', () => {
    beforeEach(() => {
        clearRosterStudentInspectorCache();
        mockGetTeacherStudentResults.mockReset();
        mockGetUserById.mockReset();
        mockGetHomeworkByClass.mockReset();
        mockGetStudentSubmissions.mockReset();
        mockGetClassStudentNotes.mockReset();
        mockSaveClassStudentNote.mockReset();
        mockToastSuccess.mockReset();
        mockToastError.mockReset();

        mockGetUserById.mockResolvedValue(null);
        mockGetHomeworkByClass.mockResolvedValue([]);
        mockGetStudentSubmissions.mockResolvedValue([]);
        mockGetClassStudentNotes.mockResolvedValue({});
    });

    it('renders compact profile details, 4C Homework KPI with overdue count, unified attendance ring + pulse, header History button, and strict visibility analytics', async () => {
        const nowMs = Date.UTC(2026, 11, 17, 8, 0, 0);

        mockGetUserById.mockResolvedValue({
            uid: 'stu-1',
            email: 'stu-1@example.com',
            displayName: 'Student One',
            role: 'student',
            profile: {
                firstName: 'An',
                familyName: 'Nguyen',
                school: 'Le Hong Phong High School',
                dateOfBirth: '14/05/2009',
                phone: { countryCode: '+84', number: '912345678' },
                address: {
                    street: '235 Nguyen Van Cu',
                    city: 'District 5',
                    province: 'Ho Chi Minh City',
                    country: 'Vietnam',
                },
            },
        });

        const hwDone = makeHomework('hw-1', { scheduling: { dueDate: nowMs - 86_400_000 } });
        const hwOverdue = makeHomework('hw-2', { scheduling: { dueDate: nowMs - 3_600_000 } });
        const hwUpcoming = makeHomework('hw-3', { scheduling: { dueDate: nowMs + 86_400_000 * 3 } });
        const hwDraft = makeHomework('hw-draft', { status: 'draft' });
        const hwArchived = makeHomework('hw-archived', { archived: true });

        mockGetStudentSubmissions.mockResolvedValue([
            makeSubmission('hw-1', { status: 'graded' }),
            makeSubmission('hw-2', { status: 'submitted', attemptsNullified: true }), // nullified does NOT count
        ]);

        const gradedReading = makeResult('res-1', {
            testTitle: 'Reading Passage 1',
            testSkill: 'reading',
            percentage: 70,
            submittedAt: Date.UTC(2026, 11, 10, 8, 0, 0),
        });
        const gradedListening = makeResult('res-2', {
            testTitle: 'Listening Test 2',
            testSkill: 'listening',
            percentage: 90,
            submittedAt: Date.UTC(2026, 11, 14, 8, 0, 0),
        });
        const ungradedWriting = makeResult('res-3', {
            testTitle: 'Writing Task 2 Essay',
            testSkill: 'writing',
            percentage: 0,
            maxScore: 0,
            bandScore: 0,
            markingStatus: 'pending-review',
            submittedAt: Date.UTC(2026, 11, 16, 8, 0, 0),
        });
        const soloPractice = makeResult('res-solo', {
            testTitle: 'Solo Warmup',
            testSkill: 'reading',
            percentage: 10,
            submittedAt: Date.UTC(2026, 11, 12, 8, 0, 0),
            context: { type: 'solo_practice', selectedTeacherId: 'teacher-1', classId: 'IELTS1' } as TestResultRecord['context'],
            visibility: {
                contextType: 'solo_practice',
                ownershipResolved: true,
                visibilityOwnerTeacherId: 'teacher-1',
                sourceType: 'class',
                sourceId: 'IELTS1',
                sourceNameSnapshot: 'IELTS 1',
                sourceDeleted: false,
                sourceArchived: false,
                classId: 'IELTS1',
            },
        });
        const otherTeacherResult = makeResult('res-other', {
            testTitle: 'Secret Other Class Test',
            percentage: 5,
            visibility: {
                contextType: 'homework',
                ownershipResolved: true,
                visibilityOwnerTeacherId: 'teacher-other',
                sourceType: 'homework',
                sourceId: 'hw-other',
                sourceNameSnapshot: 'Other',
                sourceDeleted: false,
                sourceArchived: false,
            },
        });

        mockGetTeacherStudentResults.mockResolvedValue([
            gradedReading,
            gradedListening,
            ungradedWriting,
            soloPractice,
            otherTeacherResult,
        ]);

        const onOpenResult = vi.fn();
        const onViewStudentHistory = vi.fn();

        const { container } = render(
            <RosterStudentInspector
                student={makeStudent('stu-1', 'Student One')}
                teacherId="teacher-1"
                classId="IELTS1"
                classCode="IELTS1"
                attendanceLedger={sampleLedger}
                classHomework={[hwDone, hwOverdue, hwUpcoming, hwDraft, hwArchived]}
                onClose={vi.fn()}
                onViewStudentHistory={onViewStudentHistory}
                onOpenResult={onOpenResult}
                nowMs={nowMs}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('rsi-kpi-grid')).toBeTruthy();
        });

        // No bulky footer anymore; History action lives in header
        expect(container.querySelector('.rsi-footer')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'View full history' }));
        expect(onViewStudentHistory).toHaveBeenCalledTimes(1);

        // Email remains calmly accessible in header metadata
        const headerMeta = container.querySelector('.rsi-header__meta');
        expect(headerMeta).toBeTruthy();
        expect(within(headerMeta as HTMLElement).getByText('stu-1@example.com').getAttribute('title')).toBe(
            'stu-1@example.com',
        );
        expect(within(headerMeta as HTMLElement).getByText(/Joined/i)).toBeTruthy();

        // Exact 5-field Personal Information Strip populated from users/{uid}
        await waitFor(() => {
            const profileGrid = screen.getByTestId('rsi-profile-details');
            const labels = Array.from(profileGrid.querySelectorAll('dt')).map((dt) => dt.textContent);
            expect(labels).toEqual(['Full Name', 'Age', 'Phone', 'School', 'Address']);

            expect(within(profileGrid).getByText('An Nguyen')).toBeTruthy();
            const ageValue = within(profileGrid).getByText(/^\d+ yrs$/);
            expect(ageValue.getAttribute('title')).toBe('14/05/2009');
            expect(within(profileGrid).getByText('+84 912345678')).toBeTruthy();
            expect(within(profileGrid).getByText('Le Hong Phong High School')).toBeTruthy();
            expect(within(profileGrid).getByText('District 5, Ho Chi Minh City')).toBeTruthy();

            // Street/country noise omitted and Address spans 2 columns
            expect(within(profileGrid).queryByText(/235 Nguyen Van Cu/)).toBeNull();
            expect(
                profileGrid.querySelector('[data-profile-field="address"]')?.classList.contains('is-wide'),
            ).toBe(true);

            // Redundant Class and Email rows are NOT rendered in rsi-profile-details
            expect(within(profileGrid).queryByText('Class')).toBeNull();
            expect(within(profileGrid).queryByText('IELTS1')).toBeNull();
            expect(within(profileGrid).queryByText('Email')).toBeNull();
            expect(within(profileGrid).queryByText('stu-1@example.com')).toBeNull();
        });

        // Unauthorized result must never render
        expect(screen.queryByText('Secret Other Class Test')).toBeNull();

        // Ungraded spotlight renders with clickable Grade action
        const spotlight = screen.getByTestId('rsi-ungraded-spotlight');
        expect(within(spotlight).getByText('1 ungraded submission')).toBeTruthy();
        fireEvent.click(within(spotlight).getByRole('button', { name: /Grade/i }));
        expect(onOpenResult).toHaveBeenCalledWith(ungradedWriting);

        // Compact 3-Metric Hairline Strip: Score (80%, +20%), Work (4), Homework 4C (1 / 3, 1 overdue)
        const kpis = screen.getByTestId('rsi-kpi-grid');
        expect(within(kpis).getByText('80%')).toBeTruthy();
        expect(within(kpis).getByText('+20%')).toBeTruthy();
        expect(within(kpis).getByText('1 / 3')).toBeTruthy();
        expect(within(kpis).getByText('1 overdue')).toBeTruthy();
        // Attendance moved OUT of KPI grid
        expect(within(kpis).queryByText('Attendance')).toBeNull();

        // Unified Attendance section has circular ring + breakdown + pulse strip side-by-side
        const attendanceSection = screen.getByTestId('rsi-attendance-pulse');
        expect(within(attendanceSection).getByTestId('rsi-attendance-ring').textContent).toBe('67%');
        expect(within(attendanceSection).getByText('1P · 1L · 1A')).toBeTruthy();

        // Interactive sparkline updates readout when focusing earlier point
        const trajectorySection = screen.getByTestId('rsi-trajectory-section');
        expect(screen.getByTestId('rsi-sparkline-readout').textContent).toContain('Listening Test 2');
        fireEvent.focus(within(trajectorySection).getByRole('button', { name: /Reading Passage 1/i }));
        expect(screen.getByTestId('rsi-sparkline-readout').textContent).toContain('Reading Passage 1');
        expect(screen.getByTestId('rsi-skills-section')).toBeTruthy();

        // Did NOT call getHomeworkByClass because classHomework prop was supplied
        expect(mockGetHomeworkByClass).not.toHaveBeenCalled();
    });

    it('renders calm Not set placeholders for unset personal fields while keeping email in header metadata', async () => {
        mockGetTeacherStudentResults.mockResolvedValue([]);
        mockGetUserById.mockResolvedValue({
            uid: 'stu-bare',
            email: 'sky4@hocthem.net',
            displayName: '',
            role: 'student',
            profile: {},
        });

        const { container } = render(
            <RosterStudentInspector
                student={makeStudent('stu-bare', 'Sky Four', { email: 'sky4@hocthem.net' })}
                teacherId="teacher-1"
                classId="IELTS1"
                classCode="IELTS1"
                onClose={vi.fn()}
                onViewStudentHistory={vi.fn()}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('rsi-kpi-grid')).toBeTruthy();
        });

        // Header metadata still shows email calmly
        const headerMeta = container.querySelector('.rsi-header__meta');
        expect(headerMeta).toBeTruthy();
        expect(within(headerMeta as HTMLElement).getByText('sky4@hocthem.net')).toBeTruthy();

        // All 5 fields always render in consistent order with Not set for missing items
        const profileGrid = screen.getByTestId('rsi-profile-details');
        const labels = Array.from(profileGrid.querySelectorAll('dt')).map((dt) => dt.textContent);
        expect(labels).toEqual(['Full Name', 'Age', 'Phone', 'School', 'Address']);

        // Full Name falls back to student.name; remaining 4 fields show muted Not set
        expect(within(profileGrid).getByText('Sky Four')).toBeTruthy();
        const emptyValues = Array.from(profileGrid.querySelectorAll('dd.is-empty'));
        expect(emptyValues).toHaveLength(4);
        for (const el of emptyValues) {
            expect(el.textContent).toBe('Not set');
        }

        expect(within(profileGrid).queryByText('Class')).toBeNull();
        expect(within(profileGrid).queryByText('Email')).toBeNull();
        expect(within(profileGrid).queryByText('sky4@hocthem.net')).toBeNull();
    });

    it('falls back to getHomeworkByClass when classHomework prop is omitted and shows All done when complete', async () => {
        const nowMs = Date.UTC(2026, 11, 17, 8, 0, 0);
        mockGetTeacherStudentResults.mockResolvedValue([]);
        mockGetHomeworkByClass.mockResolvedValue([makeHomework('hw-a'), makeHomework('hw-b')]);
        mockGetStudentSubmissions.mockResolvedValue([
            makeSubmission('hw-a', { status: 'submitted' }),
            makeSubmission('hw-b', { status: 'graded' }),
        ]);

        render(
            <RosterStudentInspector
                student={makeStudent('stu-1', 'Student One')}
                teacherId="teacher-1"
                classId="IELTS1"
                onClose={vi.fn()}
                onViewStudentHistory={vi.fn()}
                nowMs={nowMs}
            />,
        );

        await waitFor(() => {
            const hwTile = screen.getByTestId('rsi-kpi-homework');
            expect(within(hwTile).getByText('2 / 2')).toBeTruthy();
            expect(within(hwTile).getByText('All done')).toBeTruthy();
        });
        expect(mockGetHomeworkByClass).toHaveBeenCalledWith('IELTS1');
    });

    it('guards against stale async responses when switching students rapidly', async () => {
        let resolveStudentOne!: (value: TestResultRecord[]) => void;
        const slowPromise = new Promise<TestResultRecord[]>((resolve) => {
            resolveStudentOne = resolve;
        });

        mockGetTeacherStudentResults
            .mockImplementationOnce(() => slowPromise)
            .mockResolvedValueOnce([
                makeResult('res-b', {
                    studentId: 'stu-2',
                    studentName: 'Student Two',
                    testTitle: 'Student Two Essay',
                    percentage: 95,
                }),
            ]);

        const studentOne = makeStudent('stu-1', 'Student One');
        const studentTwo = makeStudent('stu-2', 'Student Two');

        const { rerender } = render(
            <RosterStudentInspector
                student={studentOne}
                teacherId="teacher-1"
                onClose={vi.fn()}
                onViewStudentHistory={vi.fn()}
            />,
        );

        rerender(
            <RosterStudentInspector
                student={studentTwo}
                teacherId="teacher-1"
                onClose={vi.fn()}
                onViewStudentHistory={vi.fn()}
            />,
        );

        await waitFor(() => {
            expect(screen.getByText('Student Two Essay')).toBeTruthy();
        });

        resolveStudentOne([
            makeResult('res-a', {
                studentId: 'stu-1',
                studentName: 'Student One',
                testTitle: 'Stale Student One Work',
                percentage: 40,
            }),
        ]);

        await new Promise((r) => setTimeout(r, 20));
        expect(screen.queryByText('Stale Student One Work')).toBeNull();
        expect(screen.getByText('Student Two Essay')).toBeTruthy();
    });

    it('renders revamped roster columns (In Class tenure, proportional Attend. donut, Note popover), opens RIGHT-column inspector, and saves/clears private notes without toggling inspector', async () => {
        const nowMs = Date.UTC(2026, 11, 17, 8, 0, 0);
        mockGetTeacherStudentResults.mockResolvedValue([]);
        mockGetClassStudentNotes.mockResolvedValue({
            'stu-1': {
                text: 'Strong vocabulary, practice timing.',
                updatedAtMs: nowMs - 10_000,
                updatedBy: 'teacher-1',
            },
        });
        mockSaveClassStudentNote.mockImplementation(async ({ text, teacherId }: { text: string; teacherId: string }) => {
            const trimmed = text.trim();
            if (!trimmed) return null;
            return { text: trimmed, updatedAtMs: nowMs, updatedBy: teacherId };
        });

        const studentOne = makeStudent('stu-1', 'Student One', {
            joinedAt: nowMs - 9 * 86_400_000,
        });
        const studentTwo = makeStudent('stu-2', 'Student Two', {
            joinedAt: nowMs - 65 * 86_400_000,
        });
        const onViewStudentHistory = vi.fn();

        const { rerender } = render(
            <ClassRosterTab
                classId="IELTS1"
                className="IELTS Speaking Morning"
                teacherId="teacher-1"
                classCode="IELTS1"
                pendingStudents={[]}
                activeStudents={[studentOne, studentTwo]}
                attendanceLedger={sampleLedger}
                nowMs={nowMs}
                approvingStudentId={null}
                rejectingStudentId={null}
                removingStudentId={null}
                onApproveStudent={vi.fn()}
                onRequestRejectStudent={vi.fn()}
                onRequestRemoveStudent={vi.fn()}
                onViewStudentHistory={onViewStudentHistory}
                onCopyClassCode={vi.fn()}
            />,
        );

        // Presence & Last Active columns are gone; In Class, Attend., Note, Actions exist
        expect(screen.queryByText('Presence')).toBeNull();
        expect(screen.queryByText('Last Active')).toBeNull();
        expect(screen.getByText('In Class')).toBeTruthy();
        expect(screen.getByText('Attend.')).toBeTruthy();
        expect(screen.getByText('Note')).toBeTruthy();

        // Tenure formatting
        expect(screen.getByText('9 days')).toBeTruthy();
        expect(screen.getByText('2 mo')).toBeTruthy();

        // Multi-segment attendance donut: Student One has 67% with 3 colored segments; Student Two unmarked —
        const donuts = screen.getAllByTestId('roster-attendance-donut');
        expect(donuts[0].textContent).toContain('67%');
        expect(donuts[0].querySelectorAll('[data-segment]').length).toBe(3);
        expect(donuts[1].textContent).toContain('—');

        // Existing note loads with sage indicator (data-has-note="true")
        await waitFor(() => {
            const editNoteBtn = screen.getByRole('button', { name: 'Edit private note for Student One' });
            expect(editNoteBtn.getAttribute('data-has-note')).toBe('true');
        });

        // Clicking Note opens anchored popover WITHOUT opening the student inspector
        fireEvent.click(screen.getByRole('button', { name: 'Edit private note for Student One' }));
        const popover = screen.getByTestId('tc-note-popover');
        expect(within(popover).getByText('Teacher-only')).toBeTruthy();
        expect(screen.queryByTestId('roster-student-inspector')).toBeNull();

        // Edit and save private note
        const textarea = within(popover).getByRole('textbox', { name: 'Private note text for Student One' });
        fireEvent.change(textarea, { target: { value: 'Target Band 7.5 by Jan' } });
        fireEvent.click(within(popover).getByRole('button', { name: 'Save' }));

        await waitFor(() => {
            expect(mockSaveClassStudentNote).toHaveBeenCalledWith({
                teacherId: 'teacher-1',
                classId: 'IELTS1',
                studentId: 'stu-1',
                text: 'Target Band 7.5 by Jan',
            });
        });
        expect(mockToastSuccess).toHaveBeenCalledWith('Private note saved');
        expect(screen.queryByTestId('tc-note-popover')).toBeNull();

        // Open Student One -> inspector mounts on RIGHT column (lastElementChild is <aside>)
        fireEvent.click(screen.getByRole('button', { name: /^Student One/i }));
        await waitFor(() => {
            expect(screen.getByTestId('roster-student-inspector')).toBeTruthy();
        });
        const split = screen.getByTestId('class-roster-split');
        expect(split.firstElementChild?.classList.contains('tc-roster-split__table')).toBe(true);
        expect(split.lastElementChild?.tagName.toLowerCase()).toBe('aside');

        // Open Note popover while inspector is open -> Escape closes popover FIRST, keeping inspector open
        fireEvent.click(screen.getByRole('button', { name: 'Edit private note for Student One' }));
        expect(screen.getByTestId('tc-note-popover')).toBeTruthy();
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(screen.queryByTestId('tc-note-popover')).toBeNull();
        expect(screen.getByTestId('roster-student-inspector')).toBeTruthy();

        // Second Escape closes inspector
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(screen.queryByTestId('roster-student-inspector')).toBeNull();

        // Open again, then remove selected student -> auto-closes
        fireEvent.click(screen.getByRole('button', { name: /^Student One/i }));
        await waitFor(() => {
            expect(screen.getByTestId('roster-student-inspector')).toBeTruthy();
        });
        rerender(
            <ClassRosterTab
                classId="IELTS1"
                className="IELTS Speaking Morning"
                teacherId="teacher-1"
                classCode="IELTS1"
                pendingStudents={[]}
                activeStudents={[studentTwo]}
                attendanceLedger={sampleLedger}
                nowMs={nowMs}
                approvingStudentId={null}
                rejectingStudentId={null}
                removingStudentId={null}
                onApproveStudent={vi.fn()}
                onRequestRejectStudent={vi.fn()}
                onRequestRemoveStudent={vi.fn()}
                onViewStudentHistory={onViewStudentHistory}
                onCopyClassCode={vi.fn()}
            />,
        );
        expect(screen.queryByTestId('roster-student-inspector')).toBeNull();
    });

    it('formats class tenure accurately across Today, days, months, and years', () => {
        const now = Date.UTC(2026, 11, 17, 12, 0, 0);
        const day = 86_400_000;
        expect(formatClassTenure(undefined, now)).toBe('—');
        expect(formatClassTenure(now - 3_600_000, now)).toBe('Today');
        expect(formatClassTenure(now - 1 * day, now)).toBe('1 day');
        expect(formatClassTenure(now - 9 * day, now)).toBe('9 days');
        expect(formatClassTenure(now - 65 * day, now)).toBe('2 mo');
        expect(formatClassTenure(now - 365 * day, now)).toBe('1 yr');
        expect(formatClassTenure(now - 430 * day, now)).toBe('1 yr 2 mo');
    });

    it('scopes results strictly to classId by default, supports All my work toggle, and clears cached data on permission loss', async () => {
        const ielts1Result = makeResult('res-c1', {
            testTitle: 'IELTS 1 Mock Test',
            percentage: 86,
            classId: 'IELTS1',
            visibility: {
                contextType: 'homework',
                ownershipResolved: true,
                visibilityOwnerTeacherId: 'teacher-1',
                sourceType: 'homework',
                sourceId: 'hw-1',
                sourceNameSnapshot: 'HW 1',
                sourceDeleted: false,
                sourceArchived: false,
                classId: 'IELTS1',
            },
        });
        const ielts2Result = makeResult('res-c2', {
            testTitle: 'Other Class Listening',
            percentage: 42,
            classId: 'IELTS2',
            visibility: {
                contextType: 'homework',
                ownershipResolved: true,
                visibilityOwnerTeacherId: 'teacher-1',
                sourceType: 'homework',
                sourceId: 'hw-2',
                sourceNameSnapshot: 'HW 2',
                sourceDeleted: false,
                sourceArchived: false,
                classId: 'IELTS2',
            },
        });

        mockGetTeacherStudentResults.mockResolvedValueOnce([ielts1Result, ielts2Result]);

        const { unmount } = render(
            <RosterStudentInspector
                student={makeStudent('stu-1', 'Student One')}
                teacherId="teacher-1"
                classId="IELTS1"
                attendanceLedger={sampleLedger}
                onClose={vi.fn()}
                onViewStudentHistory={vi.fn()}
            />,
        );

        await waitFor(() => {
            expect(screen.getByText('IELTS 1 Mock Test')).toBeTruthy();
        });
        expect(screen.queryByText('Other Class Listening')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /All my work \(2\)/i }));
        expect(screen.getByText('Other Class Listening')).toBeTruthy();

        unmount();

        const deniedError = Object.assign(new Error('permission_denied'), {
            code: 'PERMISSION_DENIED',
        });
        mockGetTeacherStudentResults.mockRejectedValueOnce(deniedError);

        render(
            <RosterStudentInspector
                student={makeStudent('stu-1', 'Student One')}
                teacherId="teacher-1"
                classId="IELTS1"
                attendanceLedger={sampleLedger}
                onClose={vi.fn()}
                onViewStudentHistory={vi.fn()}
            />,
        );

        await waitFor(() => {
            expect(
                screen.getByText(/You no longer have access to this student’s records/i),
            ).toBeTruthy();
        });
        expect(screen.queryByText('IELTS 1 Mock Test')).toBeNull();
    });
});
