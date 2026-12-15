import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import '@testing-library/jest-dom';

import TeacherClassDetailPage from './TeacherClassDetailPage';
import {
    classManager,
    approveClassStudent,
    rejectClassStudent,
    removeStudentFromClass,
} from '../services/classManager';
import {
    getLinkedCourses,
    unlinkCourseFromClass,
    syncCourseWithOriginal,
} from '../services/enrollmentManager';
import { getCourse } from '../services/courseManager';
import {
    detectSyncUpdates,
    applySyncMaterials,
    applySyncNewModule,
} from '../services/courseSyncService';
import { useHomeworkList } from '../hooks/useHomeworkList';
import { externalNotificationClient } from '../services/externalNotifications';
import { toast } from '../components/modern/ToastNotification';
import { createTeacherOriginState } from '../utils/teacherOriginState';
import type { ClassSession } from '../types/class.types';

const mockNavigateTo = vi.fn();
const mockTrackAction = vi.fn();
const mockWriteText = vi.fn();
let subscribeCallback: ((data: ClassSession | null) => void) | null = null;

vi.mock('../services/classManager', () => ({
    classManager: {
        getClass: vi.fn(),
        subscribeToClass: vi.fn((_id: string, cb: (data: ClassSession | null) => void) => {
            subscribeCallback = cb;
            return () => {
                subscribeCallback = null;
            };
        }),
        updateClassStatus: vi.fn(),
        deleteClass: vi.fn(),
    },
    removeStudentFromClass: vi.fn(),
    approveClassStudent: vi.fn(),
    rejectClassStudent: vi.fn(),
}));

vi.mock('../services/enrollmentManager', () => ({
    getLinkedCourses: vi.fn(),
    unlinkCourseFromClass: vi.fn(),
    syncCourseWithOriginal: vi.fn(),
}));

vi.mock('../services/courseManager', () => ({
    getCourse: vi.fn(),
}));

vi.mock('../services/courseSyncService', () => ({
    detectSyncUpdates: vi.fn(),
    applySyncMaterials: vi.fn(),
    applySyncNewModule: vi.fn(),
}));

vi.mock('../hooks/useHomeworkList', () => ({
    useHomeworkList: vi.fn(),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));

vi.mock('../core/platform/hooks/useClipboard', () => ({
    useClipboard: () => ({ writeText: mockWriteText }),
}));

const mockAuthState = {
    user: { uid: 'teacher1', email: 'teacher@test.com' },
    profile: { role: 'teacher', displayName: 'Teacher Test', email: 'teacher@test.com' },
    loading: false,
    logout: vi.fn(),
};

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => mockAuthState,
}));

vi.mock('../services/externalNotifications', () => ({
    externalNotificationClient: {
        isEnabled: vi.fn(() => true),
    },
}));

vi.mock('../components/notifications/external', () => ({
    ClassExternalNotificationSettings: ({ className }: { className: string }) => (
        <div data-testid="zalo-settings">Zalo settings for {className}</div>
    ),
}));

vi.mock('../components/navigation', () => ({
    TeacherHeader: ({ pageTitle }: { pageTitle: string }) => <h1>{pageTitle}</h1>,
}));

vi.mock('../components/course/LinkCourseModal', () => ({
    LinkCourseModal: ({ opened }: { opened: boolean }) => (opened ? <div>Link course modal</div> : null),
}));

vi.mock('../components/course/ExtendCourseModal', () => ({
    ExtendCourseModal: ({ opened, classCourseId }: { opened: boolean; classCourseId: string | null }) =>
        opened ? <div>Extend modal for {classCourseId}</div> : null,
}));

vi.mock('../components/course/CourseCreateModal', () => ({
    CourseCreateModal: ({ opened, courseToEdit }: { opened: boolean; courseToEdit?: { name?: string } | null }) =>
        opened ? <div>Edit course modal for {courseToEdit?.name}</div> : null,
}));

vi.mock('../components/course/ModuleList', () => ({
    ModuleList: ({ courseId }: { courseId: string }) => <div>Module list for {courseId}</div>,
}));

vi.mock('../components/homework', () => ({
    HomeworkAssignmentFlow: ({ intent }: { intent: unknown }) =>
        intent ? <div>Create homework modal</div> : null,
}));

vi.mock('../components/modern/ToastNotification', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
        info: vi.fn(),
        show: vi.fn(),
    },
}));

const renderDetail = (classId = 'class1', state?: unknown) =>
    render(
        <MemoryRouter initialEntries={[{ pathname: `/teacher/classes/${classId}`, state }]}>
            <Routes>
                <Route path="/teacher/classes/:classId" element={<TeacherClassDetailPage />} />
            </Routes>
        </MemoryRouter>,
    );

describe('TeacherClassDetailPage', () => {
    const mockClass: ClassSession = {
        id: 'class1',
        name: 'Math Class',
        description: 'Core algebra cohort',
        classCode: 'MATH101',
        status: 'active',
        mode: 'class',
        createdBy: 'teacher1',
        createdAt: Date.UTC(2026, 10, 1, 8, 0),
        updatedAt: Date.UTC(2026, 10, 2, 8, 0),
        students: {
            'stu-pending': {
                id: 'stu-pending',
                uid: 'stu-pending',
                name: 'Minh Anh',
                email: 'anh@student.edu',
                status: 'pending_approval',
                joinedAt: Date.UTC(2026, 11, 14, 9, 0),
                lastActiveAt: Date.UTC(2026, 11, 14, 9, 0),
                isOnline: false,
                assignments: {},
            },
            'stu-active': {
                id: 'stu-active',
                uid: 'stu-active',
                name: 'Quoc Bao',
                email: 'bao@student.edu',
                status: 'active',
                joinedAt: Date.UTC(2026, 10, 14, 9, 0),
                lastActiveAt: Date.UTC(2026, 11, 14, 11, 20),
                isOnline: true,
                assignments: {},
            },
        },
        assignments: {
            'asg-1': {
                id: 'asg-1',
                testId: 't-1',
                testTitle: 'Midterm Diagnostic',
                testType: 'test',
                status: 'in_progress',
                maxAttempts: 1,
                showAnswers: false,
                showScores: true,
                assignedAt: Date.UTC(2026, 11, 10, 8, 0),
                assignedBy: 'teacher1',
                stats: { totalStudents: 10, started: 6, submitted: 4, graded: 2 },
            },
        },
        settings: {
            allowLateJoin: true,
            requireEmail: false,
            maxStudents: 40,
        },
        stats: {
            totalStudents: 1,
            activeStudents: 1,
            totalAssignments: 1,
            completedAssignments: 0,
        },
    };

    const mockCourseLink = {
        id: 'link1',
        classId: 'class1',
        courseId: 'copy1',
        linkedAt: Date.now(),
        expiresAt: Date.now() + 86400000 * 30,
    };

    const mockCourse = {
        id: 'copy1',
        name: 'Math Course',
        code: 'MATH-COURSE',
    };

    beforeEach(() => {
        vi.clearAllMocks();
        subscribeCallback = null;
        mockAuthState.user = { uid: 'teacher1', email: 'teacher@test.com' };
        mockAuthState.profile = { role: 'teacher', displayName: 'Teacher Test', email: 'teacher@test.com' };
        mockWriteText.mockResolvedValue(true);

        vi.mocked(classManager.getClass).mockResolvedValue(mockClass);
        vi.mocked(classManager.updateClassStatus).mockResolvedValue(true);
        vi.mocked(classManager.deleteClass).mockResolvedValue(true);
        vi.mocked(approveClassStudent).mockResolvedValue({ success: true });
        vi.mocked(rejectClassStudent).mockResolvedValue({ success: true });
        vi.mocked(removeStudentFromClass).mockResolvedValue({ success: true });
        vi.mocked(getLinkedCourses).mockResolvedValue([mockCourseLink as never]);
        vi.mocked(getCourse).mockResolvedValue(mockCourse as never);
        vi.mocked(unlinkCourseFromClass).mockResolvedValue({ success: true });
        vi.mocked(syncCourseWithOriginal).mockResolvedValue({ success: true } as never);
        vi.mocked(detectSyncUpdates).mockResolvedValue({
            moduleUpdates: [{ copyModuleId: 'm1', pendingMaterials: [{ materialId: 'mat1' }] }],
            newModules: [{ originalModuleId: 'm2' }],
        } as never);
        vi.mocked(applySyncMaterials).mockResolvedValue({ success: true, addedCount: 1 } as never);
        vi.mocked(applySyncNewModule).mockResolvedValue({ success: true } as never);
        vi.mocked(externalNotificationClient.isEnabled).mockReturnValue(true);

        vi.mocked(useHomeworkList).mockReturnValue({
            filteredHomework: [],
            loading: false,
            error: null,
            refetch: vi.fn(),
            statusCounts: {
                draft: 0,
                scheduled: 0,
                active: 0,
                past_due: 0,
                closed: 0,
            },
        } as never);
    });

    it('restores deterministic Back to Students origin when opened from Students page', async () => {
        const origin = createTeacherOriginState({
            originRoute: 'TEACHER_STUDENTS',
            originLabel: 'Students',
            tab: 'students',
            search: 'Minh',
        });

        renderDetail('class1', origin);

        await waitFor(() => expect(screen.getByRole('heading', { name: 'Math Class' })).toBeInTheDocument());

        const backBtn = screen.getByRole('button', { name: /Back to Students/i });
        fireEvent.click(backBtn);

        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_STUDENTS',
            undefined,
            expect.objectContaining({
                state: origin,
            }),
        );
    });

    it('enforces ownership on load and revokes access live if subscription changes owner', async () => {
        vi.mocked(classManager.getClass).mockResolvedValueOnce({
            ...mockClass,
            createdBy: 'other-teacher',
        });

        const { unmount } = renderDetail();
        await waitFor(() => expect(screen.getByText('Access denied')).toBeInTheDocument());
        unmount();

        // Now load owned class and revoke via subscription
        renderDetail();
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Math Class' })).toBeInTheDocument());

        act(() => {
            subscribeCallback?.({ ...mockClass, createdBy: 'other-teacher' });
        });
        await waitFor(() => expect(screen.getByText('Access denied')).toBeInTheDocument());
    });

    it('approves pending join request, rejects via confirmation, views student history, and removes active student', async () => {
        renderDetail();
        await waitFor(() => expect(screen.getByText('Minh Anh')).toBeInTheDocument());

        // Approve pending
        fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
        await waitFor(() => {
            expect(approveClassStudent).toHaveBeenCalledWith('class1', 'stu-pending', 'teacher1');
            expect(toast.success).toHaveBeenCalled();
        });

        // Reject pending via TeacherConfirmDialog
        fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
        const rejectDialog = screen.getByRole('dialog');
        fireEvent.click(within(rejectDialog).getByRole('button', { name: 'Reject Request' }));
        await waitFor(() => {
            expect(rejectClassStudent).toHaveBeenCalledWith('class1', 'stu-pending');
            expect(toast.warning).toHaveBeenCalled();
        });

        // View active student history with TeacherOriginState
        fireEvent.click(screen.getByRole('button', { name: 'History' }));
        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_STUDENT_HISTORY',
            { studentId: 'stu-active' },
            expect.objectContaining({
                state: expect.objectContaining({
                    teacherOrigin: expect.objectContaining({
                        originRoute: 'TEACHER_CLASS_DETAIL',
                        originLabel: 'Math Class',
                        originParams: { classId: 'class1' },
                    }),
                }),
            }),
        );

        // Remove active student via TeacherConfirmDialog
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
        const removeDialog = screen.getByRole('dialog');
        fireEvent.click(within(removeDialog).getByRole('button', { name: 'Remove Student' }));
        await waitFor(() => {
            expect(removeStudentFromClass).toHaveBeenCalledWith('class1', 'stu-active');
            expect(toast.success).toHaveBeenCalled();
        });
    });

    it('loads linked courses, expands ModuleList, syncs metadata + materials + new modules, opens Extend/Edit, and unlinks', async () => {
        renderDetail();
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Math Class' })).toBeInTheDocument());

        fireEvent.click(screen.getByRole('tab', { name: /Courses/i }));
        await waitFor(() => {
            expect(getLinkedCourses).toHaveBeenCalledWith('class1');
            expect(screen.getByText('Math Course')).toBeInTheDocument();
        });

        // Expand module list
        fireEvent.click(screen.getByText('Math Course'));
        expect(screen.getByText('Module list for copy1')).toBeInTheDocument();

        // Sync full course updates
        fireEvent.click(screen.getByRole('button', { name: 'Sync updates for Math Course' }));
        await waitFor(() => {
            expect(syncCourseWithOriginal).toHaveBeenCalledWith('link1');
            expect(detectSyncUpdates).toHaveBeenCalledWith('copy1');
            expect(applySyncMaterials).toHaveBeenCalledWith('copy1', 'm1', ['mat1']);
            expect(applySyncNewModule).toHaveBeenCalledWith('copy1', 'm2');
            expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('1 material and 1 module'));
        });

        // Extend & Edit triggers
        fireEvent.click(screen.getByRole('button', { name: 'Extend access for Math Course' }));
        expect(screen.getByText('Extend modal for link1')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Edit course details for Math Course' }));
        expect(screen.getByText('Edit course modal for Math Course')).toBeInTheDocument();

        // Unlink confirmation
        fireEvent.click(screen.getByRole('button', { name: 'Unlink Math Course' }));
        const unlinkDialog = screen.getByRole('dialog');
        fireEvent.click(within(unlinkDialog).getByRole('button', { name: 'Unlink Course' }));
        await waitFor(() => {
            expect(unlinkCourseFromClass).toHaveBeenCalledWith('class1', 'copy1');
        });
    });

    it('renders native homework ledger rows, opens locked assignment flow, and preserves class tests results route', async () => {
        vi.mocked(useHomeworkList).mockReturnValue({
            filteredHomework: [
                {
                    id: 'hw-1',
                    title: 'Essay Revision',
                    materialTitle: 'Essay Revision',
                    scheduling: { dueDate: Date.UTC(2026, 11, 20, 16, 0) },
                    status: 'active',
                    target: { type: 'class', classId: 'class1', className: 'Math Class' },
                    stats: { totalAssigned: 10, started: 4, submitted: 3, lateSubmissions: 0 },
                    materialType: 'test',
                    materialSkill: 'writing',
                },
            ],
            loading: false,
            error: null,
            refetch: vi.fn(),
            statusCounts: { draft: 0, scheduled: 0, active: 1, past_due: 0, closed: 0 },
        } as never);

        renderDetail();
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Math Class' })).toBeInTheDocument());

        fireEvent.click(screen.getByRole('tab', { name: /Homework/i }));
        await waitFor(() => expect(screen.getByText('Essay Revision')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: 'Essay Revision' }));
        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_HOMEWORK_DETAIL',
            { homeworkId: 'hw-1' },
            expect.objectContaining({ reason: 'teacher_open_class_homework_detail' }),
        );

        // Open locked HomeworkAssignmentFlow
        const assignButtons = screen.getAllByRole('button', { name: /Assign Homework/i });
        fireEvent.click(assignButtons[0]);
        expect(screen.getByText('Create homework modal')).toBeInTheDocument();

        // Class Tests tab preserves classData.id for View Results
        fireEvent.click(screen.getByRole('tab', { name: /Class Tests/i }));
        expect(screen.getByText('Midterm Diagnostic')).toBeInTheDocument();
        expect(screen.getByText('In progress')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /View Results/i }));
        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_TEST_RESULTS',
            { sessionCode: 'class1' },
            expect.objectContaining({
                reason: 'view_results_from_class',
                state: expect.objectContaining({
                    teacherOrigin: expect.objectContaining({
                        originRoute: 'TEACHER_CLASS_DETAIL',
                        originLabel: 'Math Class',
                        originParams: { classId: 'class1' },
                        tab: 'assignments',
                    }),
                }),
            }),
        );
    });

    it('renders inline Zalo settings and lifecycle controls inside Settings tab', async () => {
        renderDetail();
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Math Class' })).toBeInTheDocument());

        fireEvent.click(screen.getByRole('tab', { name: /Settings/i }));
        expect(screen.getByTestId('zalo-settings')).toHaveTextContent('Zalo settings for Math Class');

        fireEvent.click(screen.getByRole('button', { name: 'Pause Class' }));
        const pauseDialog = screen.getByRole('dialog');
        fireEvent.click(within(pauseDialog).getByRole('button', { name: 'Pause Class' }));

        await waitFor(() => {
            expect(classManager.updateClassStatus).toHaveBeenCalledWith('class1', 'paused');
        });
    });

    it('reports explicit error/warning toasts when course sync fails or partially fails', async () => {
        vi.mocked(syncCourseWithOriginal).mockResolvedValueOnce({
            success: false,
            error: 'Original course missing',
        } as never);

        renderDetail();
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Math Class' })).toBeInTheDocument());

        fireEvent.click(screen.getByRole('tab', { name: /Courses/i }));
        await waitFor(() => expect(screen.getByText('Math Course')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: 'Sync updates for Math Course' }));
        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Original course missing');
            expect(detectSyncUpdates).not.toHaveBeenCalled();
        });

        // Now succeed metadata but fail new module sync
        vi.mocked(applySyncNewModule).mockResolvedValueOnce({ success: false } as never);
        fireEvent.click(screen.getByRole('button', { name: 'Sync updates for Math Course' }));
        await waitFor(() => {
            expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('1 update failed'));
        });
    });

    it('treats archived classes as read-only while exposing Restore Class', async () => {
        vi.mocked(classManager.getClass).mockResolvedValueOnce({
            ...mockClass,
            status: 'archived',
        });

        renderDetail();
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Math Class' })).toBeInTheDocument());

        expect(screen.getByRole('button', { name: /Restore Class/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Remove' })).toBeDisabled();
    });

    it('disables owner-only pending join decisions when super_admin inspects another teacher class', async () => {
        mockAuthState.user = { uid: 'super-admin-1', email: 'admin@test.com' };
        mockAuthState.profile = { role: 'super_admin', displayName: 'Super Admin', email: 'admin@test.com' };

        renderDetail();
        await waitFor(() => expect(screen.getByText('Minh Anh')).toBeInTheDocument());

        expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
    });
});
