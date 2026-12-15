import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeworkAssignment, HomeworkSubmission } from '../types/homework.types';
import type { UseHomeworkListReturn } from '../hooks/useHomeworkList';
import { TeacherHomeworkListPage } from './TeacherHomeworkListPage';
import {
    computeTruthfulAssignmentMetrics,
    getHumanStudentAssignmentStatus,
    toVietnamDayKey,
} from './teacher-homework/workspace/homeworkCalendarUtils';

const {
    mockArchiveHomework,
    mockBulkCloseHomework,
    mockBulkExtendDeadlines,
    mockClearSubsumedOverrides,
    mockCloseAllPastDueHomework,
    mockDuplicateHomework,
    mockExtendDeadline,
    mockGetHomeworkSubmissions,
    mockGetStudentSubmissions,
    mockGetTeacherBookHomeworkProgress,
    mockLogout,
    mockNavigateTo,
    mockPermanentlyDeleteHomework,
    mockRecordManualHomeworkReminder,
    mockRefetch,
    mockResetStudentHomework,
    mockRestoreHomework,
    mockTrackAction,
    mockUpdateStudentOverride,
    mockUseClassRoster,
    useHomeworkListMock,
    useHomeworkTagsMock,
    mockToast,
} = vi.hoisted(() => ({
    mockArchiveHomework: vi.fn(async () => undefined),
    mockBulkCloseHomework: vi.fn(async () => ({ success: 1, failed: 0, total: 1, results: [] })),
    mockBulkExtendDeadlines: vi.fn(async () => ({ success: 1, failed: 0, total: 1, results: [] })),
    mockClearSubsumedOverrides: vi.fn(async () => undefined),
    mockCloseAllPastDueHomework: vi.fn(async () => ({ success: 1, failed: 0 })),
    mockDuplicateHomework: vi.fn(async () => 'hw-copy'),
    mockExtendDeadline: vi.fn(async () => undefined),
    mockGetHomeworkSubmissions: vi.fn(async (): Promise<HomeworkSubmission[]> => []),
    mockGetStudentSubmissions: vi.fn(async (): Promise<HomeworkSubmission[]> => []),
    mockGetTeacherBookHomeworkProgress: vi.fn(async () => null),
    mockLogout: vi.fn(async () => undefined),
    mockNavigateTo: vi.fn(),
    mockPermanentlyDeleteHomework: vi.fn(async () => undefined),
    mockRecordManualHomeworkReminder: vi.fn(async () => undefined),
    mockRefetch: vi.fn(async () => undefined),
    mockResetStudentHomework: vi.fn(async () => ({
        submissionsDeleted: 1,
        resultsDeleted: 1,
        resultCleanupComplete: true,
    })),
    mockRestoreHomework: vi.fn(async () => undefined),
    mockTrackAction: vi.fn(),
    mockUpdateStudentOverride: vi.fn(async () => undefined),
    mockUseClassRoster: vi.fn(() => ({
        students: [
            { uid: 'stu-1', name: 'Nguyen Minh Anh', email: 'anh@example.com' },
            { uid: 'stu-2', name: 'Tran Gia Huy', email: 'huy@example.com' },
            { uid: 'stu-3', name: 'Le Thao Vy', email: 'vy@example.com' },
        ],
        roster: [],
        rosterMap: {},
        loading: false,
        error: null,
        refetch: vi.fn(async () => undefined),
    })),
    useHomeworkListMock: vi.fn(),
    useHomeworkTagsMock: vi.fn(() => ({
        tags: [
            { id: 'ielts', label: 'IELTS', color: '#3f6a58' },
            { id: 'reading', label: 'Reading', color: '#64748b' },
        ],
        loading: false,
    })),
    mockToast: {
        success: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        warning: vi.fn(),
    },
}));

vi.mock('firebase/database', () => ({
    ref: vi.fn((_db: unknown, path: string) => ({ path })),
    get: vi.fn(async () => ({
        exists: () => true,
        val: () => ({
            'stu-1': { uid: 'stu-1', name: 'Nguyen Minh Anh' },
            'stu-2': { uid: 'stu-2', name: 'Tran Gia Huy' },
            'stu-3': { uid: 'stu-3', name: 'Le Thao Vy' },
        }),
    })),
}));

vi.mock('../services/firebase', () => ({
    database: {},
}));

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'teacher-123', displayName: 'Teacher Example', email: 'teacher@example.com' },
        profile: { role: 'teacher', displayName: 'Teacher Example', email: 'teacher@example.com' },
        logout: mockLogout,
    }),
}));

vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../core/platform', () => ({
    useScreenSize: () => ({ isMobile: false, isTablet: false, isDesktop: true, width: 1440, height: 900 }),
}));

vi.mock('../hooks/useHomeworkList', () => ({
    useHomeworkList: (options: unknown) => useHomeworkListMock(options),
}));

vi.mock('../hooks/useHomeworkTags', () => ({
    useHomeworkTags: () => useHomeworkTagsMock(),
}));

vi.mock('../hooks/useClassRoster', () => ({
    useClassRoster: (classId?: string) => mockUseClassRoster(classId),
}));

vi.mock('../services/homeworkManager', async () => {
    const actual = await vi.importActual<typeof import('../services/homeworkManager')>('../services/homeworkManager');
    return {
        ...actual,
        archiveHomework: mockArchiveHomework,
        clearSubsumedOverrides: mockClearSubsumedOverrides,
        duplicateHomework: mockDuplicateHomework,
        extendDeadline: mockExtendDeadline,
        permanentlyDeleteHomework: mockPermanentlyDeleteHomework,
        recordManualHomeworkReminder: mockRecordManualHomeworkReminder,
        restoreHomework: mockRestoreHomework,
        updateStudentOverride: mockUpdateStudentOverride,
    };
});

vi.mock('../services/homeworkBulkOperations', () => ({
    bulkCloseHomework: mockBulkCloseHomework,
    bulkExtendDeadlines: mockBulkExtendDeadlines,
    closeAllPastDueHomework: mockCloseAllPastDueHomework,
}));

vi.mock('../services/homeworkSubmissionService', () => ({
    getHomeworkSubmissions: mockGetHomeworkSubmissions,
    getStudentSubmissions: mockGetStudentSubmissions,
    getTeacherBookHomeworkProgress: mockGetTeacherBookHomeworkProgress,
    resetStudentHomework: mockResetStudentHomework,
}));

vi.mock('../services/notificationProducerClient', () => ({
    notifyCommittedEvent: vi.fn(async () => ({ status: 'written' })),
}));

vi.mock('../components/modern/ToastNotification', () => ({
    toast: mockToast,
}));

vi.mock('../components/teacher-ui/TeacherWorkspaceShell', () => ({
    TeacherWorkspaceShell: ({ children }: { children: React.ReactNode }) => (
        <div className="teacher-workspace-viewport">{children}</div>
    ),
}));

vi.mock('../components/homework', () => ({
    HomeworkAssignmentFlow: ({ intent }: { intent: unknown }) =>
        intent ? <div data-testid="hw-create-flow">Create homework modal</div> : null,
    HomeworkEditModal: ({ homework, isOpen }: { homework: HomeworkAssignment | null; isOpen: boolean }) =>
        isOpen ? <div data-testid="hw-edit-modal">Edit {homework?.id}</div> : null,
    BulkExtendModal: ({ isOpen, selectedCount }: { isOpen: boolean; selectedCount: number }) =>
        isOpen ? <div data-testid="hw-bulk-extend-modal">Bulk extend {selectedCount}</div> : null,
}));

vi.mock('../components/results/ResultDetailModal', () => ({
    ResultDetailModal: ({
        opened,
        resultId,
        studentName,
        homeworkTitle,
        onClose,
    }: {
        opened: boolean;
        resultId: string;
        studentName?: string;
        homeworkTitle?: string;
        onClose: () => void;
    }) =>
        opened ? (
            <div data-testid="mock-result-detail-modal">
                <span>{resultId}</span>
                <span>{studentName}</span>
                <span>{homeworkTitle}</span>
                <button type="button" onClick={onClose}>Close Review</button>
            </div>
        ) : null,
}));

function makeHomework(overrides: Partial<HomeworkAssignment> = {}): HomeworkAssignment {
    const now = Date.now();
    const dueToday = new Date(`${toVietnamDayKey(now)}T23:59:00+07:00`).getTime();
    return {
        id: 'hw-1',
        createdBy: 'teacher-123',
        createdAt: now - 3 * 24 * 60 * 60 * 1000,
        updatedAt: now - 60 * 60 * 1000,
        materialId: 'mat-1',
        materialTitle: 'IELTS Reading Passage 2',
        materialType: 'reading-passage',
        materialSkill: 'reading',
        title: 'IELTS Reading Passage 2 — Microclimates',
        target: { type: 'class', classId: 'class-70', className: 'IELTS 7.0 Evening' },
        scheduling: {
            availableFrom: now - 2 * 24 * 60 * 60 * 1000,
            dueDate: dueToday,
        },
        config: {
            timerMinutes: 20,
            maxAttempts: 2,
            feedbackTiming: 'never',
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
        tags: ['reading'],
        studentOverrides: {},
        stats: {
            totalAssigned: 1,
            started: 7,
            submitted: 7,
            lateSubmissions: 0,
            completionRate: 700,
        },
        ...overrides,
    };
}

function makeBookHomework(id = 'book-hw-1'): HomeworkAssignment {
    const now = Date.now();
    return {
        schemaVersion: 1,
        assignmentKind: 'book_homework_compatibility',
        id,
        createdBy: 'teacher-123',
        createdAt: now - 3 * 24 * 60 * 60 * 1000,
        updatedAt: now - 60 * 60 * 1000,
        materialId: 'book-19',
        materialTitle: 'Cambridge 19 Unit 4 Book',
        materialType: 'book',
        materialSkill: 'mixed',
        title: 'Cambridge 19 Unit 4 Book',
        target: { type: 'students', studentIds: ['stu-1', 'stu-2'] },
        scheduling: { dueDate: now + 2 * 24 * 60 * 60 * 1000 },
        config: {
            timerMinutes: null,
            maxAttempts: null,
            feedbackTiming: 'never',
            lateSubmissionAllowed: false,
        },
        visibility: {
            showTimer: false,
            showAttempts: false,
            showDueDate: true,
            showQuestionCount: false,
            showDuration: false,
        },
        archived: false,
        tags: [],
        bookHomeworkCompatibility: {
            schemaVersion: 1,
            assignmentId: id,
            sourceSagaRevision: 1,
            sourceFingerprint: 'fp-1',
        },
    } as unknown as HomeworkAssignment;
}

function mockListHook(items: HomeworkAssignment[], overrides: Partial<UseHomeworkListReturn> = {}) {
    useHomeworkListMock.mockReturnValue({
        homework: items,
        filteredHomework: items,
        loading: false,
        error: null,
        refetch: mockRefetch,
        filterByStatus: vi.fn(),
        loadMore: vi.fn(async () => undefined),
        hasMore: false,
        sort: 'dueDate_asc',
        setSort: vi.fn(),
        tagFilter: null,
        setTagFilter: vi.fn(),
        totalLoaded: items.length,
        statusCounts: { draft: 0, scheduled: 0, active: items.length, past_due: 0, closed: 0 },
        ...overrides,
    });
}

describe('TeacherHomeworkListPage — UX-First Reimagination', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('renders Today & This Week by default, hydrates bounded scores, and eliminates impossible 7 / 1 ratios', async () => {
        const hw = makeHomework();
        mockListHook([hw]);
        mockGetHomeworkSubmissions.mockResolvedValue([
            // Multi-attempt student should count as 1 unique submitted student, never 2!
            {
                id: 'sub-1a',
                homeworkId: 'hw-1',
                studentId: 'stu-1',
                studentName: 'Nguyen Minh Anh',
                attemptNumber: 1,
                startedAt: Date.now() - 5000,
                submittedAt: Date.now() - 4000,
                isLate: false,
                status: 'submitted',
                percentage: 70,
                resultId: 'res-1a',
            },
            {
                id: 'sub-1b',
                homeworkId: 'hw-1',
                studentId: 'stu-1',
                studentName: 'Nguyen Minh Anh',
                attemptNumber: 2,
                startedAt: Date.now() - 3000,
                submittedAt: Date.now() - 2000,
                isLate: false,
                status: 'submitted',
                percentage: 95,
                resultId: 'res-1b',
            },
            {
                id: 'sub-2',
                homeworkId: 'hw-1',
                studentId: 'stu-2',
                studentName: 'Tran Gia Huy',
                attemptNumber: 1,
                startedAt: Date.now() - 2500,
                submittedAt: Date.now() - 1500,
                isLate: false,
                status: 'submitted',
                percentage: 55,
                resultId: 'res-2',
            },
            {
                id: 'sub-3',
                homeworkId: 'hw-1',
                studentId: 'stu-3',
                studentName: 'Le Thao Vy',
                attemptNumber: 1,
                startedAt: Date.now() - 1000,
                isLate: false,
                status: 'in_progress',
            },
        ]);

        render(
            <MemoryRouter>
                <TeacherHomeworkListPage />
            </MemoryRouter>,
        );

        expect(screen.getByTestId('hw-today-workspace')).toBeInTheDocument();
        expect(screen.getByText('IELTS Reading Passage 2 — Microclimates')).toBeInTheDocument();
        expect(screen.getByText('IELTS 7.0 Evening')).toBeInTheDocument();

        // Hydrated ratio is truthful 2 / 3 (unique submitted / live roster), NEVER 7 / 1!
        await waitFor(() => {
            expect(screen.getByTestId('hw-ratio-hw-1')).toHaveTextContent('2 / 3');
        });
        expect(screen.queryByText('7 / 1')).not.toBeInTheDocument();
        // Avg (95 + 55)/2 = 75%, range 55–95%
        expect(screen.getByTestId('hw-score-hw-1')).toHaveTextContent('Avg 75%');
        expect(screen.getByTestId('hw-score-hw-1')).toHaveTextContent('55–95%');
        expect(screen.getByText(/1 in progress/)).toBeInTheDocument();
    });

    it('renders All Homework with Assigned To recipient column, Book isolation, and bulk dock selection', async () => {
        const hw = makeHomework();
        const bookHw = makeBookHomework();
        mockListHook([hw, bookHw]);

        render(
            <MemoryRouter>
                <TeacherHomeworkListPage />
            </MemoryRouter>,
        );

        fireEvent.click(screen.getByRole('tab', { name: /All Homework/i }));

        expect(screen.getByTestId('hw-all-catalog')).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: 'Assigned To' })).toBeInTheDocument();
        expect(screen.getByTestId('book-homework-card-book-hw-1')).toBeInTheDocument();

        // Selecting legacy homework opens TeacherBulkDock; Book homework has no selection button
        const selectBtn = screen.getByRole('button', { name: /Select IELTS Reading Passage 2/i });
        fireEvent.click(selectBtn);

        expect(screen.getByRole('region', { name: /Selected homework bulk actions/i })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Select Cambridge 19 Unit 4 Book/i })).not.toBeInTheDocument();

        // Open anchored FilterMenu popover and close with Escape
        const filterBtn = screen.getByRole('button', { name: /Filters/i });
        fireEvent.click(filterBtn);
        expect(screen.getByRole('dialog', { name: /Filter homework/i })).toBeInTheDocument();
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => {
            expect(screen.queryByRole('dialog', { name: /Filter homework/i })).not.toBeInTheDocument();
        });
    });

    it('opens By Class roster, loads student-truthful inspector (zero raw past_due, hides FAB), and launches ResultDetailModal', async () => {
        const pastDueHw = makeHomework({
            id: 'hw-overdue',
            title: 'Midterm Grammar Check',
            status: 'past_due',
            scheduling: { dueDate: Date.now() - 2 * 24 * 60 * 60 * 1000 },
        });
        const submittedHw = makeHomework({
            id: 'hw-done',
            title: 'Reading Passage 2',
        });
        mockListHook([submittedHw, pastDueHw]);

        mockGetHomeworkSubmissions.mockResolvedValue([]);
        mockGetStudentSubmissions.mockResolvedValue([
            {
                id: 'sub-done-1',
                homeworkId: 'hw-done',
                studentId: 'stu-1',
                studentName: 'Nguyen Minh Anh',
                attemptNumber: 1,
                startedAt: Date.now() - 5000,
                submittedAt: Date.now() - 3000,
                isLate: false,
                status: 'submitted',
                percentage: 88,
                resultId: 'res-stu-1',
            },
        ]);

        render(
            <MemoryRouter>
                <TeacherHomeworkListPage />
            </MemoryRouter>,
        );

        // FAB is visible before inspector opens
        expect(screen.getByRole('button', { name: /Assign Homework/i })).toBeInTheDocument();

        // Third tab reads "By Class" (never "By Class / Student")
        expect(screen.queryByRole('tab', { name: /By Class \/ Student/i })).not.toBeInTheDocument();
        const byClassTab = screen.getByRole('tab', { name: /^By Class\b/i });
        expect(byClassTab).toHaveTextContent('By Class');

        fireEvent.click(byClassTab);
        fireEvent.click(screen.getByTestId('hw-class-card-class-70'));

        // Multi-student full-width roster renders
        await waitFor(() => {
            expect(screen.getByTestId('hw-class-roster-table')).toBeInTheDocument();
        });
        expect(screen.getByTestId('hw-roster-student-stu-1')).toBeInTheDocument();
        expect(screen.getByTestId('hw-roster-student-stu-2')).toBeInTheDocument();
        expect(screen.getByTestId('hw-roster-student-stu-3')).toBeInTheDocument();

        // Click student -> opens student-centric inspector & hides FAB
        fireEvent.click(screen.getByTestId('hw-roster-student-stu-1'));

        await waitFor(() => {
            expect(screen.getByTestId('hw-student-inspector-body')).toBeInTheDocument();
        });
        expect(screen.queryByRole('button', { name: /Assign Homework/i })).not.toBeInTheDocument();

        const inspector = screen.getByTestId('hw-student-inspector-body');
        expect(within(inspector).getByText('Submitted')).toBeInTheDocument();
        expect(within(inspector).getByText('Not Started · Late')).toBeInTheDocument();
        expect(inspector.textContent).not.toContain('past_due');
        // Zero class-wide Edit/Archive buttons inside Student Inspector
        expect(within(inspector).queryByRole('button', { name: /Archive/i })).not.toBeInTheDocument();
        expect(within(inspector).queryByRole('button', { name: /Edit settings/i })).not.toBeInTheDocument();

        // Unsubmitted homework renders a non-navigating heading + explicit Class view button (no surprise detour)
        const overdueCard = within(inspector).getByTestId('hw-inspector-item-hw-overdue');
        expect(within(overdueCard).queryByRole('button', { name: 'Midterm Grammar Check' })).not.toBeInTheDocument();
        expect(within(overdueCard).getByRole('heading', { name: 'Midterm Grammar Check' })).toBeInTheDocument();
        expect(within(overdueCard).getByRole('button', { name: /Open class assignment Midterm Grammar Check/i })).toBeInTheDocument();

        // Clicking the submitted homework title directly launches ResultDetailModal (1 click, zero detail-page hop)
        fireEvent.click(within(inspector).getByRole('button', { name: 'Reading Passage 2' }));
        expect(screen.getByTestId('mock-result-detail-modal')).toHaveTextContent('res-stu-1');
    });

    it('computes pure timezone & truthful ratio invariants cleanly', () => {
        // 2026-12-14 23:30 UTC+7 = 2026-12-14 16:30 UTC -> still 2026-12-14 in Asia/Ho_Chi_Minh
        const vnLateNight = Date.UTC(2026, 11, 14, 16, 30, 0);
        expect(toVietnamDayKey(vnLateNight)).toBe('2026-12-14');
        // 2026-12-15 00:30 UTC+7 = 2026-12-14 17:30 UTC -> rolls to 2026-12-15 in Asia/Ho_Chi_Minh
        const vnAfterMidnight = Date.UTC(2026, 11, 14, 17, 30, 0);
        expect(toVietnamDayKey(vnAfterMidnight)).toBe('2026-12-15');

        const hw = makeHomework({
            status: 'past_due',
            scheduling: { dueDate: Date.now() - 10_000 },
            studentOverrides: { 'stu-exempt': { exempted: true } },
            stats: { totalAssigned: 1, started: 9, submitted: 7, lateSubmissions: 0, completionRate: 700 },
        });
        const metrics = computeTruthfulAssignmentMetrics(
            hw,
            [
                { id: '1', homeworkId: hw.id, studentId: 's1', attemptNumber: 1, startedAt: 1, submittedAt: 2, isLate: false, status: 'submitted', percentage: 60 },
                { id: '2', homeworkId: hw.id, studentId: 's1', attemptNumber: 2, startedAt: 3, submittedAt: 4, isLate: false, status: 'submitted', percentage: 90 },
                { id: '3', homeworkId: hw.id, studentId: 'stu-exempt', attemptNumber: 1, startedAt: 1, submittedAt: 2, isLate: false, status: 'submitted', percentage: 0 },
            ],
            ['s1', 's2', 'stu-exempt'],
        );
        expect(metrics.uniqueSubmitted).toBe(1);
        expect(metrics.totalAssigned).toBe(2);
        expect(metrics.notStarted).toBe(1);
        expect(metrics.exempted).toBe(1);
        // Exempted student's 0% score must NOT contaminate average/low
        expect(metrics.averageScore).toBe(90);
        expect(metrics.highestScore).toBe(90);
        expect(metrics.lowestScore).toBe(90);

        const humanStatus = getHumanStudentAssignmentStatus(hw, null, 's2', Date.now());
        expect(humanStatus.label).toBe('Not Started · Late');
        expect(humanStatus.label).not.toContain('past_due');
    });

    it.each([
        ['auto-graded', 1],
        ['partially-graded', 1],
        ['fully-graded', 0],
    ] as const)('counts THCS manual review for %s submissions', (gradingStatus, expected) => {
        const hw = makeHomework({ materialType: 'thcs-test' });
        const metrics = computeTruthfulAssignmentMetrics(hw, [{
            id: '1', homeworkId: hw.id, studentId: 's1', attemptNumber: 1,
            startedAt: 1, submittedAt: 2, isLate: false, status: 'submitted',
            thcsData: { gradingStatus, rawScore: 0, scaledScore: 0, totalPoints: 1, sectionResults: [], questionResults: [] },
        }], ['s1']);
        expect(metrics.pendingReview).toBe(expected);
    });

    it('supports keyboard hover-card preview on assignment titles', async () => {
        vi.useFakeTimers();
        const hw = makeHomework();
        mockListHook([hw]);

        render(
            <MemoryRouter>
                <TeacherHomeworkListPage />
            </MemoryRouter>,
        );

        const titleBtn = screen.getByRole('button', { name: 'IELTS Reading Passage 2 — Microclimates' });
        fireEvent.focus(titleBtn);

        await act(async () => {
            vi.advanceTimersByTime(200);
        });

        const tooltip = screen.getByRole('tooltip');
        expect(tooltip).toHaveTextContent('IELTS 7.0 Evening');
        expect(tooltip).toHaveTextContent('Student view: answers hidden');
    });

    it('hides default Direct Student Assignments list in By Class tab but surfaces matching students on search to inspect', async () => {
        const classHw = makeHomework({
            id: 'hw-class-1',
            title: 'Class Reading Drill',
            target: { type: 'class', classId: 'class-70', className: 'IELTS 7.0 Evening' },
        });
        const directHw = makeHomework({
            id: 'hw-direct-1',
            title: 'Direct Writing Task 2',
            status: 'past_due',
            scheduling: { dueDate: Date.now() - 2 * 24 * 60 * 60 * 1000 },
            target: {
                type: 'students',
                studentIds: ['stu-direct-9'],
                studentNames: ['Yen Chi'],
            },
        });
        mockListHook([classHw, directHw]);
        mockGetStudentSubmissions.mockResolvedValue([]);

        render(
            <MemoryRouter>
                <TeacherHomeworkListPage />
            </MemoryRouter>,
        );

        // Tab label is "By Class" and does NOT include "/ Student"
        const byClassTab = screen.getByRole('tab', { name: /^By Class\b/i });
        expect(byClassTab.textContent).not.toContain('Student');
        fireEvent.click(byClassTab);

        // Default view (empty search): Classes shown, Direct Student Assignments / Individual students NOT rendered
        expect(screen.getByRole('region', { name: 'Classes' })).toBeInTheDocument();
        expect(screen.queryByText('Direct Student Assignments')).not.toBeInTheDocument();
        expect(screen.queryByRole('region', { name: 'Individual students' })).not.toBeInTheDocument();
        expect(screen.queryByText('Yen Chi')).not.toBeInTheDocument();

        // Typing a direct student's name surfaces them under Matching Students and opens StudentHomeworkInspector
        const searchInput = screen.getByPlaceholderText('Search classes or students...');
        fireEvent.change(searchInput, { target: { value: 'Yen Chi' } });

        const directMatch = await screen.findByTestId('hw-search-student-stu-direct-9');
        expect(within(directMatch).getByText('Yen Chi')).toBeInTheDocument();
        expect(within(directMatch).getByText('Inspect')).toBeInTheDocument();

        fireEvent.click(directMatch);
        await waitFor(() => {
            expect(screen.getByTestId('hw-student-inspector-body')).toBeInTheDocument();
        });
        expect(screen.getByText('Direct Writing Task 2')).toBeInTheDocument();

        // Searching for an enrolled class roster student also finds them and allows inspecting their work
        fireEvent.change(searchInput, { target: { value: 'Nguyen Minh Anh' } });
        const rosterMatch = await screen.findByTestId('hw-search-student-stu-1');
        expect(within(rosterMatch).getByText('Nguyen Minh Anh')).toBeInTheDocument();
        expect(within(rosterMatch).getByText(/IELTS 7\.0 Evening/)).toBeInTheDocument();

        // Clearing search removes the Matching Students section again
        fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        expect(screen.queryByRole('region', { name: 'Matching students' })).not.toBeInTheDocument();
        expect(screen.queryByText('Direct Student Assignments')).not.toBeInTheDocument();
    });

    it('renders distinct Due Today vs Overdue sections, recipient/status cues, progressbar, and working Remind/Extend/Open actions in Focus sheet', async () => {
        const now = Date.now();
        const dueTodayHw = makeHomework({
            id: 'hw-due-today',
            title: 'Reading Passage 3 — Urban Forests',
            materialType: 'reading-passage',
            target: { type: 'class', classId: 'class-70', className: 'DD-IELTS-1' },
            stats: { totalAssigned: 3, started: 2, submitted: 1, lateSubmissions: 0, completionRate: 33 },
        });
        const overdueStudentHw = makeHomework({
            id: 'hw-overdue-student',
            title: '[THCS] Test 9',
            materialType: 'thcs-test',
            status: 'past_due',
            scheduling: { dueDate: now - 3 * 24 * 60 * 60 * 1000 },
            target: { type: 'students', studentIds: ['stu-9'], studentNames: ['Nhi Yenn'] },
            stats: { totalAssigned: 1, started: 1, submitted: 0, lateSubmissions: 0, completionRate: 0 },
        });
        mockListHook([dueTodayHw, overdueStudentHw]);
        mockGetHomeworkSubmissions.mockImplementation(async (homeworkId: string) => {
            if (homeworkId === 'hw-due-today') {
                return [
                    {
                        id: 'sub-t1',
                        homeworkId: 'hw-due-today',
                        studentId: 'stu-1',
                        attemptNumber: 1,
                        startedAt: now - 3000,
                        submittedAt: now - 1000,
                        isLate: false,
                        status: 'submitted',
                        percentage: 90,
                    },
                ];
            }
            return [
                {
                    id: 'sub-o1',
                    homeworkId: 'hw-overdue-student',
                    studentId: 'stu-9',
                    attemptNumber: 1,
                    startedAt: now - 5000,
                    isLate: false,
                    status: 'in_progress',
                },
            ];
        });

        render(
            <MemoryRouter>
                <TeacherHomeworkListPage />
            </MemoryRouter>,
        );

        const focusSheet = screen.getByRole('region', { name: 'Selected day homework focus' });
        expect(within(focusSheet).getByTestId('hw-day-due-summary')).toHaveTextContent('1due today');
        expect(within(focusSheet).getByTestId('hw-day-overdue-summary')).toHaveTextContent('1overdue');

        const dueSection = within(focusSheet).getByTestId('hw-agenda-section-due');
        const overdueSection = within(focusSheet).getByTestId('hw-agenda-section-overdue');
        expect(within(dueSection).getByText('Due today')).toBeInTheDocument();
        expect(within(overdueSection).getByText('Carrying overdue work')).toBeInTheDocument();

        const dueRow = within(dueSection).getByTestId('hw-day-row-hw-due-today');
        const overdueRow = within(overdueSection).getByTestId('hw-day-row-hw-overdue-student');
        expect(dueRow.className).toContain('hw-agenda-item--soon');
        expect(overdueRow.className).toContain('hw-agenda-item--overdue');

        // Distinct class vs student recipient badges & material tags
        expect(within(dueRow).getByText('DD-IELTS-1')).toBeInTheDocument();
        expect(within(dueRow).getByText('Reading Passage')).toBeInTheDocument();
        expect(within(overdueRow).getByText('Nhi Yenn')).toBeInTheDocument();
        expect(within(overdueRow).getByText('THCS Test')).toBeInTheDocument();

        // Accessible progressbar reflects hydrated metrics
        await waitFor(() => {
            const bar = within(dueRow).getByRole('progressbar');
            expect(bar).toHaveAttribute('aria-valuenow', '1');
            expect(bar).toHaveAttribute('aria-valuemax', '3');
        });

        // Remind action invokes reminder handler (shows unavailability toast when env URL unset)
        fireEvent.click(within(overdueRow).getByRole('button', { name: /Remind \(1\)/i }));
        expect(mockToast.error).toHaveBeenCalledWith(
            'Reminder delivery is unavailable. No reminder requests were recorded.',
        );

        // Extend action opens the deadline extend dialog
        fireEvent.click(within(overdueRow).getByRole('button', { name: 'Extend' }));
        expect(screen.getByText('Extend homework deadline')).toBeInTheDocument();

        // Open action navigates to homework detail
        fireEvent.click(within(dueRow).getByRole('button', { name: 'Open' }));
        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_HOMEWORK_DETAIL',
            { homeworkId: 'hw-due-today' },
            expect.objectContaining({ reason: 'teacher_open_homework_detail' }),
        );
    });
});
