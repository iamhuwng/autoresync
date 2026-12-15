import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TeacherHomePage from './TeacherHomePage';
import {
    formatMonthHeading,
    getFirstOfVietnamMonth,
    getTodayVietnamKey,
    shiftVietnamMonth,
} from '../components/teacher-schedule/scheduleUtils';
import { addVietnamDays } from '../services/teacherSchedule.service';

const mocks = vi.hoisted(() => ({
    auth: {
        user: { uid: 'teacher-a', displayName: 'Teacher A' },
        profile: { role: 'teacher', displayName: 'Teacher A' },
        logout: vi.fn(),
    },
    navigate: vi.fn(),
    track: vi.fn(),
    classes: vi.fn(),
    getClass: vi.fn(),
    approveClassStudent: vi.fn(),
    rejectClassStudent: vi.fn(),
    writing: vi.fn(),
    homework: vi.fn(),
    teacherResults: vi.fn(),
    drafts: {
        drafts: [] as any[],
        loading: false,
        error: null as string | null,
        refreshDrafts: vi.fn(),
    },
    draftsReader: vi.fn(),
    schedule: vi.fn(),
    createSchedule: vi.fn(),
    updateSchedule: vi.fn(),
    toastSuccess: vi.fn(),
    toastWarning: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({ useAuth: () => mocks.auth }));
vi.mock('../hooks/useNavigation', () => ({ useNavigation: () => ({ navigateTo: mocks.navigate }) }));
vi.mock('../hooks/useFeatureTracking', () => ({ useFeatureTracking: () => ({ trackAction: mocks.track }) }));
vi.mock('../hooks/thcs/useTeacherDrafts', () => ({ useTeacherDrafts: mocks.draftsReader }));
vi.mock('../services/classManager', () => ({
    getTeacherClassesWithMembers: mocks.classes,
    getClass: mocks.getClass,
    approveClassStudent: mocks.approveClassStudent,
    rejectClassStudent: mocks.rejectClassStudent,
}));
vi.mock('../services/writingSubmissionService', () => ({ getPendingSubmissions: mocks.writing }));
vi.mock('../services/homeworkManager', () => ({ getHomeworkByTeacher: mocks.homework }));
vi.mock('../services/testResults.service', () => ({ getTeacherResults: mocks.teacherResults }));
vi.mock('../services/teacherSchedule.service', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../services/teacherSchedule.service')>();
    return {
        ...actual,
        fetchTeacherSchedule: mocks.schedule,
        createTeacherScheduleEvent: mocks.createSchedule,
        updateTeacherScheduleEvent: mocks.updateSchedule,
    };
});
vi.mock('../components/navigation', () => ({
    TeacherHeader: ({ pageTitle }: any) => <header><h1>{pageTitle}</h1></header>,
}));
vi.mock('../components/navigation/TeacherHeader', () => ({
    TeacherHeader: ({ pageTitle }: any) => <header><h1>{pageTitle}</h1></header>,
}));
vi.mock('../components/modern/ToastNotification', () => ({
    toast: {
        success: mocks.toastSuccess,
        warning: mocks.toastWarning,
        error: mocks.toastError,
    },
}));

describe('Teacher Home — Tactile Desk (Proposal 1)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.auth.user = { uid: 'teacher-a', displayName: 'Teacher A' };
        mocks.auth.profile = { role: 'teacher', displayName: 'Teacher A' };
        mocks.classes.mockResolvedValue([]);
        mocks.getClass.mockResolvedValue(null);
        mocks.approveClassStudent.mockResolvedValue({ success: true });
        mocks.rejectClassStudent.mockResolvedValue({ success: true });
        mocks.writing.mockResolvedValue({ success: true, data: [] });
        mocks.homework.mockResolvedValue([]);
        mocks.teacherResults.mockResolvedValue([]);
        mocks.drafts.drafts = [];
        mocks.drafts.loading = false;
        mocks.drafts.error = null;
        mocks.draftsReader.mockReturnValue(mocks.drafts);
        mocks.schedule.mockResolvedValue({
            teacherId: 'teacher-a',
            events: [],
            occurrences: [],
            targets: [{ kind: 'private' }, { kind: 'class', id: 'cls-1', label: 'Class 8A' }],
            updatedAtMs: 0,
        });
    });

    it('renders the interactive month calendar with prev/next month controls, day selection, and + Event modal trigger', async () => {
        const todayKey = getTodayVietnamKey();
        const currentAnchor = getFirstOfVietnamMonth(todayKey);
        const nextAnchor = shiftVietnamMonth(currentAnchor, 1);

        mocks.createSchedule.mockResolvedValue({
            event: {
                eventId: 'ev-new',
                teacherId: 'teacher-a',
                title: 'Speaking Review',
                localDate: todayKey,
                startMinute: 540,
                durationMinutes: 60,
                target: { kind: 'class', id: 'cls-1', label: 'Class 8A' },
                recurrence: { frequency: 'none' },
                canceled: false,
                notifyStudents: true,
                createdAtMs: 1,
                updatedAtMs: 1,
            },
        });

        render(<TeacherHomePage />);

        const calendar = await screen.findByRole('region', { name: 'Teaching calendar' });
        expect(within(calendar).getByRole('heading', { name: formatMonthHeading(currentAnchor) })).toBeInTheDocument();

        // Full Mon-Sun headers present
        const headers = within(calendar).getAllByRole('columnheader');
        expect(headers.map((h) => h.textContent)).toEqual(['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);

        // Navigate to next month and back
        fireEvent.click(within(calendar).getByRole('button', { name: 'Next month' }));
        expect(within(calendar).getByRole('heading', { name: formatMonthHeading(nextAnchor) })).toBeInTheDocument();
        fireEvent.click(within(calendar).getByRole('button', { name: 'Previous month' }));
        expect(within(calendar).getByRole('heading', { name: formatMonthHeading(currentAnchor) })).toBeInTheDocument();

        // Full schedule button navigates with TeacherOriginState
        fireEvent.click(within(calendar).getByRole('button', { name: 'Open full schedule' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith(
            'TEACHER_SCHEDULE',
            undefined,
            expect.objectContaining({
                state: expect.objectContaining({
                    teacherOrigin: { originRoute: 'TEACHER_HOME', originLabel: 'Home' },
                }),
            }),
        );

        // + Event opens shared ScheduleEventModal directly on Home
        mocks.navigate.mockClear();
        fireEvent.click(within(calendar).getByRole('button', { name: 'Add event' }));
        expect(mocks.navigate).not.toHaveBeenCalled();
        expect(screen.getByRole('heading', { name: 'New scheduled event' })).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Event title'), { target: { value: 'Speaking Review' } });
        fireEvent.change(screen.getByLabelText('Audience'), { target: { value: 'class:cls-1' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save event' }));

        await waitFor(() => {
            expect(mocks.createSchedule).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Speaking Review',
                    localDate: todayKey,
                    target: { kind: 'class', id: 'cls-1', label: 'Class 8A' },
                }),
            );
            expect(mocks.schedule).toHaveBeenCalledTimes(2);
        });
    });

    it('rotates Fanning Schedule Deck cards on click, syncs selected day, opens Edit/Class/Homework, and shows honest empty state', async () => {
        const todayKey = getTodayVietnamKey();
        const tomorrowKey = addVietnamDays(todayKey, 1);
        const now = Date.now();
        const ev1 = {
            eventId: 'ev-1',
            teacherId: 'teacher-a',
            title: 'Small Kids — Speaking',
            localDate: todayKey,
            startMinute: 1110,
            durationMinutes: 90,
            target: { kind: 'class' as const, id: 'cls-1', label: 'Small Kids' },
            recurrence: { frequency: 'none' as const },
            canceled: false,
            notifyStudents: true,
            createdAtMs: 1,
            updatedAtMs: 1,
        };
        const ev2 = {
            eventId: 'ev-2',
            teacherId: 'teacher-a',
            title: 'Listening Club',
            localDate: tomorrowKey,
            startMinute: 600,
            durationMinutes: 60,
            target: { kind: 'private' as const },
            recurrence: { frequency: 'none' as const },
            canceled: false,
            notifyStudents: false,
            createdAtMs: 2,
            updatedAtMs: 2,
        };

        mocks.schedule.mockResolvedValue({
            teacherId: 'teacher-a',
            events: [ev1, ev2],
            occurrences: [
                {
                    occurrenceId: `ev-1__${todayKey}`,
                    eventId: 'ev-1',
                    teacherId: 'teacher-a',
                    title: 'Small Kids — Speaking',
                    localDate: todayKey,
                    startMinute: 1110,
                    durationMinutes: 90,
                    startAtMs: now + 3_600_000,
                    endAtMs: now + 9_000_000,
                    target: { kind: 'class', id: 'cls-1', label: 'Small Kids' },
                    isPast: false,
                },
                {
                    occurrenceId: `ev-2__${tomorrowKey}`,
                    eventId: 'ev-2',
                    teacherId: 'teacher-a',
                    title: 'Listening Club',
                    localDate: tomorrowKey,
                    startMinute: 600,
                    durationMinutes: 60,
                    startAtMs: now + 86_400_000,
                    endAtMs: now + 90_000_000,
                    target: { kind: 'private' },
                    isPast: false,
                },
            ],
            targets: [{ kind: 'private' }, { kind: 'class', id: 'cls-1', label: 'Small Kids' }],
            updatedAtMs: 2,
        });

        const view = render(<TeacherHomePage />);
        await screen.findByText('Small Kids — Speaking');

        // Front card opens class detail
        fireEvent.click(screen.getByRole('button', { name: 'Open Class → — Small Kids — Speaking' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith(
            'TEACHER_CLASS_DETAIL',
            { classId: 'cls-1' },
            expect.objectContaining({
                state: expect.objectContaining({
                    teacherOrigin: { originRoute: 'TEACHER_HOME', originLabel: 'Home' },
                }),
            }),
        );

        // Clicking peeking back card rotates Listening Club to front (data-pos="0")
        fireEvent.click(screen.getByRole('button', { name: 'Show Listening Club' }));
        const listeningArticle = screen.getByRole('heading', { name: 'Listening Club' }).closest('article');
        expect(listeningArticle).toHaveAttribute('data-pos', '0');

        // Front card Edit event opens ScheduleEventModal in edit mode
        fireEvent.click(screen.getByRole('button', { name: 'Edit event — Listening Club' }));
        expect(screen.getByRole('heading', { name: 'Edit scheduled event' })).toBeInTheDocument();
        expect(screen.getByLabelText('Event title')).toHaveValue('Listening Club');

        // Honest empty state when teacher has 0 events/deadlines
        view.unmount();
        mocks.schedule.mockResolvedValue({
            teacherId: 'teacher-a',
            events: [],
            occurrences: [],
            targets: [{ kind: 'private' }],
            updatedAtMs: 0,
        });
        render(<TeacherHomePage />);
        await screen.findByText('Nothing scheduled yet.');
        expect(screen.getAllByRole('button', { name: /add event/i }).length).toBeGreaterThanOrEqual(1);
    });

    it('renders live Decision Inbox join requests, writing essays, and overdue homework with inline approve/decline, fold, and retry', async () => {
        const now = Date.now();
        mocks.classes.mockResolvedValue([
            {
                id: 'cls-1',
                name: 'Small Kids',
                classCode: 'DEG8PE',
                status: 'active',
                studentIds: ['s1', 's2'],
                pendingRequestCount: 2,
                createdAt: 1,
                studentCount: 2,
                activeAssignments: 0,
                completedAssignments: 0,
            },
        ]);
        mocks.getClass.mockResolvedValue({
            id: 'cls-1',
            name: 'Small Kids',
            classCode: 'DEG8PE',
            status: 'active',
            createdBy: 'teacher-a',
            settings: { maxStudents: 5 },
            students: {
                s1: { id: 's1', name: 'Existing 1', status: 'active', joinedAt: 1 },
                s2: { id: 's2', name: 'Existing 2', status: 'active', joinedAt: 2 },
                'stu-join-1': { id: 'stu-join-1', name: 'Ph Mai Ng', status: 'pending_approval', joinedAt: now - 600_000 },
                'stu-join-2': { id: 'stu-join-2', name: 'Minh Khang', status: 'pending_approval', joinedAt: now - 900_000 },
            },
        });
        mocks.writing.mockResolvedValue({
            success: true,
            data: [
                {
                    id: 'sub-1',
                    markingStatus: 'pending-review',
                    submittedAt: now - 3 * 86_400_000,
                    testMeta: { testTitle: 'Urban transport' },
                    context: { classId: 'cls-1', className: 'Small Kids' },
                    studentName: 'Đức Anh Vũ',
                },
            ],
        });
        mocks.homework.mockResolvedValue([
            {
                id: 'hw-1',
                createdBy: 'teacher-a',
                title: 'Reading Lesson 6',
                status: 'active',
                archived: false,
                target: { type: 'class', classId: 'cls-1', className: 'Small Kids' },
                scheduling: { dueDate: now - 2 * 86_400_000 },
                stats: { totalAssigned: 5, submitted: 0 },
            },
        ]);

        render(<TeacherHomePage />);

        const inbox = await screen.findByRole('region', { name: 'Decision Inbox' });
        await within(inbox).findByText('Ph Mai Ng requested to join Small Kids');
        expect(within(inbox).getByText('4 open')).toBeInTheDocument();

        // Approve calls canonical approveClassStudent and emits shared toast
        fireEvent.click(within(inbox).getByRole('button', { name: 'Approve Ph Mai Ng for Small Kids' }));
        await waitFor(() => {
            expect(mocks.approveClassStudent).toHaveBeenCalledWith('cls-1', 'stu-join-1', 'teacher-a');
            expect(mocks.toastSuccess).toHaveBeenCalledWith('Approved Ph Mai Ng for Small Kids.');
        });
        expect(within(inbox).getByText('Approved · added to Small Kids')).toBeInTheDocument();

        // Decline calls canonical rejectClassStudent and emits shared toast
        fireEvent.click(within(inbox).getByRole('button', { name: 'Decline Minh Khang for Small Kids' }));
        await waitFor(() => {
            expect(mocks.rejectClassStudent).toHaveBeenCalledWith('cls-1', 'stu-join-2');
            expect(mocks.toastWarning).toHaveBeenCalledWith("Declined Minh Khang's join request for Small Kids.");
        });

        // Grade → navigates directly to TEACHER_GRADING_DETAIL with submissionId + TeacherOriginState
        fireEvent.click(within(inbox).getByRole('button', { name: 'Grade Đức Anh Vũ · Urban transport' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith(
            'TEACHER_GRADING_DETAIL',
            { submissionId: 'sub-1' },
            expect.objectContaining({
                state: expect.objectContaining({
                    teacherOrigin: { originRoute: 'TEACHER_HOME', originLabel: 'Home' },
                }),
            }),
        );

        // Inspect → navigates directly to TEACHER_HOMEWORK_DETAIL with homeworkId + TeacherOriginState
        fireEvent.click(within(inbox).getByRole('button', { name: 'Inspect Reading Lesson 6' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith(
            'TEACHER_HOMEWORK_DETAIL',
            { homeworkId: 'hw-1' },
            expect.objectContaining({
                state: expect.objectContaining({
                    teacherOrigin: { originRoute: 'TEACHER_HOME', originLabel: 'Home' },
                }),
            }),
        );

        // Later defers item for this session and decrements open count
        fireEvent.click(within(inbox).getByRole('button', { name: 'Defer Reading Lesson 6' }));
        expect(within(inbox).getByText('Skipped for later')).toBeInTheDocument();
    });

    it('retains healthy Decision Inbox sources when one fails and retries cleanly', async () => {
        mocks.writing.mockResolvedValue({ success: false, error: 'offline' });
        mocks.homework.mockResolvedValue([
            {
                id: 'hw-1',
                createdBy: 'teacher-a',
                title: 'Listening 3',
                status: 'active',
                archived: false,
                target: { type: 'class', classId: 'cls-1', className: 'Class 8A' },
                scheduling: { dueDate: Date.now() - 86_400_000 },
                stats: { totalAssigned: 2, submitted: 0 },
            },
        ]);

        render(<TeacherHomePage />);

        await screen.findByText('Writing unavailable.');
        expect(screen.getByText('Class 8A · Listening 3 (0/2)')).toBeInTheDocument();
        expect(screen.queryByText('All caught up')).not.toBeInTheDocument();

        mocks.writing.mockResolvedValue({ success: true, data: [] });
        fireEvent.click(screen.getByRole('button', { name: 'Retry attention' }));
        await waitFor(() => expect(screen.queryByText('Writing unavailable.')).not.toBeInTheDocument());
        expect(screen.getByText('Class 8A · Listening 3 (0/2)')).toBeInTheDocument();
    });

    it('renders all 3 Pocket Folders (Drafts, Recent Results, Active Classes) with real sheets, keyboard navigation, and empty/error states', async () => {
        mocks.drafts.drafts = [
            { id: 'reading-v2', draftKind: 'reading-v2-composition', title: 'Ignored master' },
            { id: 'w-1', draftKind: 'writing', metadata: { title: 'IELTS Task 1: Ethanol' } },
            { id: 't-1', draftKind: 'thcs', metadata: { title: 'G11 - Unit - Practice 1' } },
            { id: 't-2', draftKind: 'thcs', metadata: { title: 'G10 - Unit 4' } },
            { id: 'w-2', draftKind: 'writing', metadata: { title: 'Fourth draft beyond top 3' } },
        ];
        mocks.teacherResults.mockResolvedValue([
            {
                resultId: 'res-1',
                studentName: 'Nhi Yenn',
                testTitle: 'Cam 14 Reading',
                totalScore: 34,
                maxScore: 40,
                percentage: 85,
                bandScore: 0,
                submittedAt: 300,
                createdAt: 300,
            },
            {
                resultId: 'res-2',
                studentName: 'BẢO Vũ',
                testTitle: 'G10 Unit 4 P1',
                totalScore: 0,
                maxScore: 0,
                percentage: 88,
                bandScore: 0,
                submittedAt: 200,
                createdAt: 200,
            },
        ]);
        mocks.classes.mockResolvedValue([
            { id: 'cls-1', name: 'Small Kids', status: 'active', studentIds: ['s1', 's2', 's3'], classCode: 'DEG8PE', pendingRequestCount: 0 },
            { id: 'cls-arch', name: 'Archived class', status: 'archived', studentIds: [], classCode: 'OLD', pendingRequestCount: 0 },
        ]);

        render(<TeacherHomePage />);

        // Folder 1: Drafts (shows top 3 sheets + total count 4)
        const draftsFolder = await screen.findByRole('region', { name: 'Drafts folder' });
        expect(within(draftsFolder).getByText('4')).toBeInTheDocument();
        expect(within(draftsFolder).queryByText('Ignored master')).not.toBeInTheDocument();
        expect(within(draftsFolder).queryByText('Fourth draft beyond top 3')).not.toBeInTheDocument();

        const writingSheet = within(draftsFolder).getByRole('button', { name: 'Resume IELTS Task 1: Ethanol' });
        fireEvent.click(writingSheet);
        expect(mocks.navigate).toHaveBeenLastCalledWith(
            'TEACHER_WRITING_EDIT',
            { draftId: 'w-1' },
            expect.objectContaining({
                state: expect.objectContaining({
                    teacherOrigin: { originRoute: 'TEACHER_HOME', originLabel: 'Home' },
                }),
            }),
        );

        fireEvent.click(within(draftsFolder).getByRole('button', { name: 'Open Materials drafts' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith(
            'LOBBY',
            undefined,
            expect.objectContaining({
                state: expect.objectContaining({ tab: 'drafts' }),
            }),
        );

        // Folder 2: Recent Results (real teacher results + RESULT_DETAIL navigation + Grading pocket)
        const resultsFolder = screen.getByRole('region', { name: 'Recent Results folder' });
        await within(resultsFolder).findByText('34/40');
        expect(within(resultsFolder).getByText('88%')).toBeInTheDocument();
        fireEvent.click(within(resultsFolder).getByRole('button', { name: 'Open result Nhi Yenn — Cam 14 Reading (34/40)' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith(
            'RESULT_DETAIL',
            { resultId: 'res-1' },
            expect.objectContaining({
                state: expect.objectContaining({
                    teacherOrigin: { originRoute: 'TEACHER_HOME', originLabel: 'Home' },
                }),
            }),
        );

        fireEvent.click(within(resultsFolder).getByRole('button', { name: 'Open Grading workspace' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith('TEACHER_GRADING', undefined, expect.anything());

        // Folder 3: Active Classes (excludes archived + TEACHER_CLASS_DETAIL + TEACHER_CLASSES pocket)
        const classesFolder = screen.getByRole('region', { name: 'Active Classes folder' });
        expect(within(classesFolder).queryByText(/Archived class/)).not.toBeInTheDocument();
        fireEvent.click(within(classesFolder).getByRole('button', { name: 'Open Small Kids' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith(
            'TEACHER_CLASS_DETAIL',
            { classId: 'cls-1' },
            expect.objectContaining({
                state: expect.objectContaining({
                    teacherOrigin: { originRoute: 'TEACHER_HOME', originLabel: 'Home' },
                }),
            }),
        );
        fireEvent.click(within(classesFolder).getByRole('button', { name: 'Open all classes' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith('TEACHER_CLASSES', undefined, expect.anything());

        // Keyboard accessibility check: no nested interactive buttons inside any folder
        for (const folder of [draftsFolder, resultsFolder, classesFolder]) {
            const buttons = within(folder).getAllByRole('button');
            for (const btn of buttons) {
                expect(btn.parentElement?.closest('button')).toBeNull();
            }
        }
    });

    it('fails closed on Recent Results permission errors and ignores stale responses across account switch', async () => {
        let resolveOldResults!: (rows: any[]) => void;
        mocks.teacherResults.mockImplementationOnce(
            () => new Promise((resolve) => { resolveOldResults = resolve; }),
        );
        mocks.teacherResults.mockRejectedValueOnce(new Error('PERMISSION_DENIED'));

        const view = render(<TeacherHomePage />);
        mocks.auth.user = { uid: 'teacher-b', displayName: 'Teacher B' };
        mocks.auth.profile = { role: 'teacher', displayName: 'Teacher B' };
        view.rerender(<TeacherHomePage />);

        await screen.findByText('Recent results could not be loaded.');
        await act(async () => {
            resolveOldResults([
                {
                    resultId: 'old-res',
                    studentName: 'Leaked Student',
                    testTitle: 'Private Test',
                    percentage: 95,
                    submittedAt: 100,
                    createdAt: 100,
                },
            ]);
        });
        expect(screen.queryByText(/Leaked Student/)).not.toBeInTheDocument();

        // Retry recovers cleanly
        mocks.teacherResults.mockResolvedValueOnce([]);
        const resultsFolder = screen.getByRole('region', { name: 'Recent Results folder' });
        fireEvent.click(within(resultsFolder).getByRole('button', { name: 'Try again' }));
        await within(resultsFolder).findByText('No recent student results yet.');
    });

    it('switches compact Home views without reloading data', async () => {
        mocks.classes.mockResolvedValue([
            { id: 'class-1', name: 'Evening class', status: 'active', studentIds: [], classCode: 'EVEN', pendingRequestCount: 0 },
        ]);
        render(<TeacherHomePage />);
        await screen.findByRole('button', { name: 'Open Evening class' });

        fireEvent.click(screen.getByRole('button', { name: 'Your work', hidden: true }));
        expect(document.querySelector('.teacher-home-layout')).toHaveAttribute('data-home-view', 'work');
        expect(mocks.track).toHaveBeenCalledWith('switchHomeView', { view: 'work' });

        fireEvent.click(screen.getByRole('button', { name: 'Overview', hidden: true }));
        expect(document.querySelector('.teacher-home-layout')).toHaveAttribute('data-home-view', 'overview');
        expect(mocks.classes).toHaveBeenCalledTimes(1);
    });
});
