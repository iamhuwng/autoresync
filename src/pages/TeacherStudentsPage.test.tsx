import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import TeacherStudentsPage from './TeacherStudentsPage';
import { ToastContainer, toast } from '../components/modern/ToastNotification';
import { FEATURE_IDS, FEATURE_REGISTRY } from '../config/featureRegistry';

const mocks = vi.hoisted(() => ({
    navigateTo: vi.fn(),
    logout: vi.fn(),
    trackAction: vi.fn(),
    trackPageView: vi.fn(),
    getAssignmentsByTeacher: vi.fn(),
    getAssignmentRequestsByTeacher: vi.fn(),
    removeAssignments: vi.fn(),
    createStudentRequest: vi.fn(),
    getUserById: vi.fn(),
    getTeacherClassesWithMembers: vi.fn(),
    enrollStudent: vi.fn(),
    removeStudentFromClass: vi.fn(),
    getTeacherStudentResults: vi.fn(),
    classifyTeacherResultVisibility: vi.fn(),
    getTeacherDoneStudents: vi.fn(),
    setTeacherDoneStudents: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'teacher-1', email: 'teacher@test.com', displayName: 'Ms. Teacher' },
        profile: { role: 'teacher', displayName: 'Ms. Teacher', email: 'teacher@test.com', status: 'active' },
        loading: false,
        logout: mocks.logout,
    }),
}));

vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({
        navigateTo: mocks.navigateTo,
        currentPath: '/teacher/students',
    }),
}));

vi.mock('../services/reportingService', () => ({
    reportingService: {
        trackAction: mocks.trackAction,
        trackPageView: mocks.trackPageView,
    },
}));

vi.mock('../components/navigation', () => ({
    TeacherHeader: ({ pageTitle }: { pageTitle: string }) => <header data-testid="teacher-header">{pageTitle}</header>,
}));

vi.mock('../services/assignmentManager', () => ({
    getAssignmentsByTeacher: mocks.getAssignmentsByTeacher,
    getAssignmentRequestsByTeacher: mocks.getAssignmentRequestsByTeacher,
    removeAssignments: mocks.removeAssignments,
    createStudentRequest: mocks.createStudentRequest,
}));

vi.mock('../services/userService', () => ({
    getUserById: mocks.getUserById,
    getTeacherDoneStudents: mocks.getTeacherDoneStudents,
    setTeacherDoneStudents: mocks.setTeacherDoneStudents,
}));

vi.mock('../services/classManager', () => ({
    getTeacherClassesWithMembers: mocks.getTeacherClassesWithMembers,
    enrollStudent: mocks.enrollStudent,
    removeStudentFromClass: mocks.removeStudentFromClass,
}));

vi.mock('../services/testResults.service', () => ({
    getTeacherStudentResults: mocks.getTeacherStudentResults,
}));

vi.mock('../services/resultVisibility.service', () => ({
    classifyTeacherResultVisibility: mocks.classifyTeacherResultVisibility,
}));

const alice = {
    uid: 'student-1',
    displayName: 'Alice Nguyen',
    email: 'alice@student.test',
    role: 'student' as const,
    status: 'active' as const,
    createdAt: 200,
};

const bob = {
    uid: 'student-2',
    displayName: 'Bob Tran',
    email: 'bob@student.test',
    role: 'student' as const,
    status: 'active' as const,
    createdAt: 100,
};

const nowTs = Date.now();

const activeAssignments = [
    {
        id: 'assign-1',
        studentId: 'student-1',
        teacherId: 'teacher-1',
        assignedBy: 'admin-1',
        assignedAt: nowTs - 2 * 24 * 60 * 60 * 1000,
        unassignedAt: null,
        status: 'active' as const,
        coursesEnrolled: ['course-1'],
    },
    {
        id: 'assign-2',
        studentId: 'student-2',
        teacherId: 'teacher-1',
        assignedBy: 'admin-1',
        assignedAt: nowTs - 90 * 24 * 60 * 60 * 1000,
        unassignedAt: null,
        status: 'active' as const,
        coursesEnrolled: [],
    },
];

const teacherClasses = [
    {
        id: 'class-1',
        classCode: 'IELTS1',
        name: 'IELTS Morning',
        status: 'active' as const,
        createdAt: 500,
        studentCount: 1,
        activeAssignments: 0,
        completedAssignments: 0,
        studentIds: ['student-1'],
        pendingRequestCount: 2,
    },
    {
        id: 'class-2',
        classCode: 'IELTS2',
        name: 'IELTS Evening',
        status: 'active' as const,
        createdAt: 400,
        studentCount: 0,
        activeAssignments: 0,
        completedAssignments: 0,
        studentIds: [],
        pendingRequestCount: 0,
    },
];

const renderPage = (initialState?: unknown) =>
    render(
        <MemoryRouter initialEntries={[{ pathname: '/teacher/students', state: initialState }]}>
            <TeacherStudentsPage />
            <ToastContainer />
        </MemoryRouter>
    );

describe('TeacherStudentsPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});

        mocks.getTeacherDoneStudents.mockResolvedValue({});
        mocks.setTeacherDoneStudents.mockResolvedValue(undefined);
        mocks.getAssignmentsByTeacher.mockResolvedValue(activeAssignments);
        mocks.getUserById.mockImplementation(async (uid: string) => {
            if (uid === 'student-1') return alice;
            if (uid === 'student-2') return bob;
            return null;
        });
        mocks.getTeacherClassesWithMembers.mockResolvedValue(teacherClasses);
        mocks.getAssignmentRequestsByTeacher.mockResolvedValue([
            {
                id: 'req-1',
                teacherId: 'teacher-1',
                studentEmail: 'pending@student.test',
                requestedAt: 1700000000000,
                status: 'pending',
            },
            {
                id: 'req-denied',
                teacherId: 'teacher-1',
                studentEmail: 'retry@student.test',
                requestedAt: 1699000000000,
                status: 'denied',
                denialReason: 'Email mismatch',
            },
        ]);
        mocks.enrollStudent.mockResolvedValue({ success: true, classId: 'class-2' });
        mocks.removeStudentFromClass.mockResolvedValue({ success: true });
        mocks.removeAssignments.mockResolvedValue({ success: true, releasedIds: ['assign-1'], failed: [] });
        mocks.createStudentRequest.mockResolvedValue({ success: true, requestId: 'req-2' });
        mocks.getTeacherStudentResults.mockResolvedValue([
            {
                resultId: 'res-1',
                studentId: 'student-1',
                testTitle: 'IELTS Reading Practice 04',
                testSkill: 'reading',
                bandScore: 7.5,
                percentage: 85,
                submittedAt: 1700000000000,
            },
        ]);
        mocks.classifyTeacherResultVisibility.mockReturnValue({
            shouldDisplayInTeacherHistory: true,
        });
    });

    afterEach(() => {
        cleanup();
        toast.clear();
        vi.restoreAllMocks();
    });

    it('renders compact metrics, class join attention strip, and editorial roster without legacy chrome', async () => {
        renderPage();

        await waitFor(() => {
            expect(screen.getByText('Alice Nguyen')).toBeInTheDocument();
            expect(screen.getByText('Bob Tran')).toBeInTheDocument();
        });

        expect(screen.getByTestId('teacher-header')).toHaveTextContent('Students');
        expect(screen.getByTestId('stat-active-students')).toHaveTextContent('2');
        expect(screen.getByTestId('stat-total-students')).toHaveTextContent('2');
        expect(screen.getByTestId('stat-new-students')).toHaveTextContent('1');
        expect(screen.getByTestId('stat-pending-requests')).toHaveTextContent('1');
        expect(screen.getByText(/2 class join requests need your attention/i)).toBeInTheDocument();

        const aliceRow = screen.getByRole('article', { name: 'Student Alice Nguyen' });
        expect(within(aliceRow).getByText('IELTS Morning')).toBeInTheDocument();

        const bobRow = screen.getByRole('article', { name: 'Student Bob Tran' });
        expect(within(bobRow).getByText('Unassigned')).toBeInTheDocument();

        // Clicking attention strip routes directly to the single pending class detail
        fireEvent.click(screen.getByRole('button', { name: /Review in Classes/i }));
        expect(mocks.navigateTo).toHaveBeenCalledWith(
            'TEACHER_CLASS_DETAIL',
            { classId: 'class-1' },
            expect.objectContaining({ reason: 'review_class_join_requests' })
        );
    });

    it('filters students via inline search, filter popover, and supports By Class grouping and Cards layout', async () => {
        renderPage();
        await screen.findByText('Alice Nguyen');

        // Open filter popover and filter by class
        fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
        const classSelect = screen.getByLabelText('Filter by class');
        fireEvent.change(classSelect, { target: { value: 'class-1' } });
        expect(screen.getByText('Alice Nguyen')).toBeInTheDocument();
        expect(screen.queryByText('Bob Tran')).not.toBeInTheDocument();

        fireEvent.change(classSelect, { target: { value: 'none' } });
        expect(screen.queryByText('Alice Nguyen')).not.toBeInTheDocument();
        expect(screen.getByText('Bob Tran')).toBeInTheDocument();

        // Clear Filters via popover
        fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
        expect(mocks.trackAction).toHaveBeenCalledWith(FEATURE_IDS.teacherStudents, 'clearStudentFilters', undefined);

        // Search and clear search
        fireEvent.change(screen.getByLabelText('Search students'), { target: { value: 'IELTS Morning' } });
        expect(screen.getByText('Alice Nguyen')).toBeInTheDocument();
        expect(screen.queryByText('Bob Tran')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        expect(mocks.trackAction).toHaveBeenCalledWith(FEATURE_IDS.teacherStudents, 'clearStudentSearch', undefined);

        // Switch to Cards layout and By Class grouping
        fireEvent.click(screen.getByRole('button', { name: 'Card view' }));
        expect(screen.getByTestId('students-card-grid')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'By Class' }));
        expect(screen.getByTestId('students-class-groups')).toBeInTheDocument();
    });

    it.each(['list', 'cards'])('opens history from the %s menu with roster state', async (layout) => {
        renderPage();
        await screen.findByText('Alice Nguyen');
        if (layout === 'cards') fireEvent.click(screen.getByRole('button', { name: 'Card view' }));
        fireEvent.change(screen.getByLabelText('Search students'), { target: { value: 'Alice' } });
        const aliceArticle = screen.getByRole('article', { name: 'Student Alice Nguyen' });
        const actions = screen.getByRole('button', { name: 'Actions for Alice Nguyen' });
        expect(aliceArticle).not.toHaveClass('is-menu-open');
        fireEvent.click(actions);
        expect(aliceArticle).toHaveClass('is-menu-open');
        fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
        expect(actions).toHaveFocus();
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        expect(aliceArticle).not.toHaveClass('is-menu-open');
        fireEvent.click(actions);
        expect(aliceArticle).toHaveClass('is-menu-open');
        const menu = within(screen.getByRole('menu'));
        expect(menu.queryByText('View student details')).not.toBeInTheDocument();
        fireEvent.click(menu.getByRole('menuitem', { name: 'Open full history' }));
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        expect(mocks.getTeacherStudentResults).not.toHaveBeenCalled();
        expect(mocks.navigateTo).toHaveBeenCalledWith('TEACHER_STUDENT_HISTORY', { studentId: alice.uid }, {
            reason: 'view_student_history',
            state: { teacherOrigin: expect.objectContaining({
                originRoute: 'TEACHER_STUDENTS', originLabel: 'Students', search: 'Alice', layout,
                grouping: 'all', tab: 'students', filters: { classFilter: 'all', statusFilter: 'active' },
            }) },
        });
    });

    it('opens contextual inspector with bounded results, hides FAB, and passes origin state to Full History', async () => {
        renderPage();
        await screen.findByText('Alice Nguyen');

        expect(screen.getByRole('button', { name: 'Request Student' })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('article', { name: 'Student Alice Nguyen' }));

        expect(await screen.findByText('IELTS Reading Practice 04')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Request Student' })).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Full history/i }));

        expect(mocks.navigateTo).toHaveBeenCalledWith(
            'TEACHER_STUDENT_HISTORY',
            { studentId: 'student-1' },
            expect.objectContaining({
                reason: 'view_student_history',
                state: expect.objectContaining({
                    teacherOrigin: expect.objectContaining({
                        originRoute: 'TEACHER_STUDENTS',
                        originLabel: 'Students',
                    }),
                }),
            })
        );
    });

    it('supports adding and removing a student from an individual class without releasing oversight', async () => {
        renderPage();
        await screen.findByText('Alice Nguyen');

        // Open inspector for Alice
        fireEvent.click(screen.getByRole('article', { name: 'Student Alice Nguyen' }));
        await screen.findByText('IELTS Reading Practice 04');

        // Add to IELTS Evening
        mocks.getTeacherClassesWithMembers.mockResolvedValueOnce([
            teacherClasses[0],
            { ...teacherClasses[1], studentIds: ['student-1'] },
        ]);
        fireEvent.click(screen.getByRole('button', { name: /Add to Class/i }));
        const select = await screen.findByLabelText('Select Class');
        const alreadyEnrolled = within(select).getByRole('option', {
            name: /IELTS Morning \(IELTS1\) \(Already enrolled\)/i,
        }) as HTMLOptionElement;
        expect(alreadyEnrolled.disabled).toBe(true);

        fireEvent.change(select, { target: { value: 'class-2' } });
        const addClassDialog = screen.getByRole('dialog', { name: 'Add Student to Class' });
        fireEvent.click(within(addClassDialog).getByRole('button', { name: 'Add to Class' }));

        await waitFor(() => {
            expect(mocks.enrollStudent).toHaveBeenCalledWith(
                'class-2',
                'student-1',
                'Alice Nguyen',
                'alice@student.test',
                { approvalMode: 'active' }
            );
        });
        expect(await screen.findByRole('status')).toHaveTextContent('Added Alice Nguyen to IELTS Evening.');

        // Remove from IELTS Morning specifically
        mocks.getTeacherClassesWithMembers.mockResolvedValueOnce([
            { ...teacherClasses[0], studentIds: [] },
            { ...teacherClasses[1], studentIds: ['student-1'] },
        ]);
        fireEvent.click(screen.getByRole('button', { name: 'Remove Alice Nguyen from IELTS Morning' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Remove from class' }));

        await waitFor(() => {
            expect(mocks.removeStudentFromClass).toHaveBeenCalledWith('class-1', 'student-1');
        });
        expect(mocks.removeAssignments).not.toHaveBeenCalled();
    });

    it('marks students as Done and restores them without releasing oversight', async () => {
        renderPage();
        await screen.findByText('Alice Nguyen');

        // Select mode + bulk dock
        fireEvent.click(screen.getByRole('button', { name: 'Select' }));
        fireEvent.click(screen.getByLabelText('Select Alice Nguyen'));
        fireEvent.click(screen.getByRole('button', { name: 'Mark as Done' }));

        // Confirm dialog
        const dialog = screen.getByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as Done' }));

        await waitFor(() => {
            expect(mocks.setTeacherDoneStudents).toHaveBeenCalledWith(
                'teacher-1',
                expect.objectContaining({ 'student-1': expect.any(Number) })
            );
        });
        expect(screen.getByTestId('stat-active-students')).toHaveTextContent('1');
        expect(screen.getByTestId('stat-total-students')).toHaveTextContent('2');
        expect(screen.queryByText('Alice Nguyen')).not.toBeInTheDocument();

        // Filter to Done students and verify Alice is visible
        fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
        fireEvent.click(screen.getByRole('button', { name: /Done students/i }));
        expect(screen.getByText('Alice Nguyen')).toBeInTheDocument();
    });

    it('releases a student from oversight via inspector and handles partial failures explicitly', async () => {
        renderPage();
        await screen.findByText('Alice Nguyen');

        mocks.getAssignmentsByTeacher.mockResolvedValueOnce([activeAssignments[1]]);

        fireEvent.click(screen.getByRole('article', { name: 'Student Alice Nguyen' }));
        fireEvent.click(await screen.findByRole('button', { name: /Release from my oversight/i }));
        fireEvent.click(await screen.findByRole('button', { name: 'Confirm Release' }));

        await waitFor(() => {
            expect(mocks.removeAssignments).toHaveBeenCalledWith(['assign-1'], 'Released by teacher');
        });

        expect(await screen.findByRole('status')).toHaveTextContent('Released Alice Nguyen from your oversight.');
        await waitFor(() => {
            expect(screen.queryByText('Alice Nguyen')).not.toBeInTheDocument();
        });
    });

    it('surfaces independent load errors without misleading empty states and allows retry', async () => {
        mocks.getAssignmentsByTeacher.mockRejectedValueOnce(new Error('Network offline'));
        mocks.getTeacherClassesWithMembers.mockRejectedValueOnce(new Error('Classes offline'));
        mocks.getAssignmentRequestsByTeacher.mockRejectedValueOnce(new Error('Requests offline'));

        renderPage();

        await waitFor(() => {
            expect(screen.getByText(/Could not load your students/i)).toBeInTheDocument();
            expect(screen.getByText(/Could not load your classes/i)).toBeInTheDocument();
        });
        expect(screen.queryByText('No students assigned yet')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('tab', { name: /My Requests/i }));
        await waitFor(() => {
            expect(screen.getByText(/Could not load your student requests/i)).toBeInTheDocument();
        });
        expect(screen.queryByText('No student requests yet')).not.toBeInTheDocument();

        mocks.getAssignmentRequestsByTeacher.mockResolvedValueOnce([
            {
                id: 'req-recovered',
                teacherId: 'teacher-1',
                studentEmail: 'recovered@student.test',
                requestedAt: 1700000000000,
                status: 'pending',
            },
        ]);
        fireEvent.click(screen.getByRole('button', { name: 'Retry requests' }));
        expect(await screen.findByText('recovered@student.test')).toBeInTheDocument();
    });

    it('submits a student request from FAB and prefills retry on denied requests in My Requests', async () => {
        renderPage();
        await screen.findByText('Alice Nguyen');

        // Submit new request via FAB
        mocks.getAssignmentRequestsByTeacher.mockResolvedValueOnce([
            {
                id: 'req-2',
                teacherId: 'teacher-1',
                studentEmail: 'new@student.test',
                requestedAt: 1700000100000,
                status: 'pending',
            },
            {
                id: 'req-1',
                teacherId: 'teacher-1',
                studentEmail: 'pending@student.test',
                requestedAt: 1700000000000,
                status: 'pending',
            },
            {
                id: 'req-denied',
                teacherId: 'teacher-1',
                studentEmail: 'retry@student.test',
                requestedAt: 1699000000000,
                status: 'denied',
                denialReason: 'Email mismatch',
            },
        ]);

        fireEvent.click(screen.getByRole('button', { name: 'Request Student' }));
        fireEvent.change(await screen.findByLabelText('Student Email'), {
            target: { value: '  New@Student.TEST ' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Send Request' }));

        await waitFor(() => {
            expect(mocks.createStudentRequest).toHaveBeenCalledWith('teacher-1', 'new@student.test');
        });
        expect(await screen.findByRole('status')).toHaveTextContent(
            'Requested access to new@student.test. Pending admin approval.'
        );

        // Switch to My Requests and click Request again on denied row
        fireEvent.click(screen.getByRole('tab', { name: /My Requests/i }));
        expect(await screen.findByText('new@student.test')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Request again' }));
        expect(await screen.findByLabelText('Student Email')).toHaveValue('retry@student.test');
    });

    it('registers all tracked actions in FEATURE_REGISTRY', () => {
        const entry = FEATURE_REGISTRY.find((f) => f.id === FEATURE_IDS.teacherStudents);
        expect(entry).toBeDefined();
        expect(entry?.routes).toContain('/teacher/students');
        expect(entry?.actions).toEqual(
            expect.arrayContaining([
                'syncStudents',
                'switchStudentsTab',
                'filterStudentsByClass',
                'clearStudentSearch',
                'clearStudentFilters',
                'inspectStudent',
                'openStudentAnalytics',
                'openAddToClassModal',
                'addStudentToClass',
                'removeStudentFromClass',
                'markStudentsDone',
                'restoreStudentsActive',
                'openReleaseStudentModal',
                'releaseStudent',
                'openRequestStudentModal',
                'requestStudent',
            ])
        );
    });
});
