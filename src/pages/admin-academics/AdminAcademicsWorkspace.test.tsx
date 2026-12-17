import React from 'react';
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AdminAcademicsWorkspace } from './AdminAcademicsWorkspace';

const mockGet = vi.fn();
const mockRef = vi.fn((_db: unknown, path: string) => ({ path }));
const mockGetAllCourses = vi.fn();
const mockArchiveCourse = vi.fn();
const mockRestoreCourse = vi.fn();
const mockHardDeleteCourse = vi.fn();
const mockDeleteClass = vi.fn();
const mockIsWorkerConfigured = vi.fn().mockReturnValue(true);
const mockRunClassLifecycle = vi.fn();
const mockGetAllUsersSecure = vi.fn();
const mockLogAuditEvent = vi.fn();

vi.mock('firebase/database', () => ({
    get: (...args: unknown[]) => mockGet(...args),
    ref: (...args: unknown[]) => mockRef(...(args as [unknown, string])),
}));

vi.mock('../../services/firebase', () => ({
    database: { __mock: true },
}));

vi.mock('../../services/courseManager', () => ({
    getAllCourses: () => mockGetAllCourses(),
    archiveCourse: (...args: unknown[]) => mockArchiveCourse(...args),
    restoreCourse: (...args: unknown[]) => mockRestoreCourse(...args),
    hardDeleteCourse: (...args: unknown[]) => mockHardDeleteCourse(...args),
}));

vi.mock('../../services/classManager', () => ({
    deleteClass: (...args: unknown[]) => mockDeleteClass(...args),
}));

vi.mock('../../services/teacherSchedule.service', () => ({
    isTeacherScheduleWorkerConfigured: () => mockIsWorkerConfigured(),
}));

vi.mock('../../services/classScheduleAttendance.service', () => ({
    createOperationId: () => 'op_admin_del_1',
    runClassLifecycle: (...args: unknown[]) => mockRunClassLifecycle(...args),
}));

vi.mock('../../services/userService', () => ({
    getAllUsersSecure: (...args: unknown[]) => mockGetAllUsersSecure(...args),
}));

vi.mock('../../services/auditService', () => ({
    logAuditEvent: (...args: unknown[]) => mockLogAuditEvent(...args),
}));

vi.mock('../../services/restoreGuard', () => ({
    withRestoreGuard: () => <TArgs extends unknown[], TReturn>(
        fn: (...args: TArgs) => Promise<TReturn>
    ) => fn,
}));

vi.mock('../../hooks/useSecureService', () => ({
    useSecureService: () => ({
        authContext: { userId: 'admin-1', role: 'super_admin' },
    }),
}));

vi.mock('../../components/admin/AdminEnrollmentModal', () => ({
    AdminEnrollmentModal: ({ opened }: { opened: boolean }) =>
        opened ? <div data-testid="mock-enrollment-modal">Enrollment Modal</div> : null,
}));

vi.mock('../../components/modern/ToastNotification', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
        info: vi.fn(),
    },
}));

beforeAll(() => {
    if (!HTMLDialogElement.prototype.showModal) {
        HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
            this.setAttribute('open', '');
        };
    }
    if (!HTMLDialogElement.prototype.close) {
        HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
            this.removeAttribute('open');
        };
    }
    if (!HTMLElement.prototype.scrollIntoView) {
        HTMLElement.prototype.scrollIntoView = vi.fn();
    }
});

describe('AdminAcademicsWorkspace', () => {
    beforeEach(() => {
        vi.clearAllMocks();

        mockGet.mockImplementation(async (targetRef: { path: string }) => {
            if (targetRef.path === 'classes') {
                return {
                    val: () => ({
                        'class-1': {
                            name: 'IELTS Morning A1',
                            classCode: 'CLS101',
                            createdBy: 'teacher-1',
                            status: 'active',
                            courseId: 'course-1',
                            createdAt: 1730000000000,
                            students: {
                                s1: { id: 's1', name: 'An', status: 'active' },
                                s2: { id: 's2', name: 'Binh', status: 'active' },
                                s3: { id: 's3', name: 'Chi', status: 'pending_approval' },
                            },
                        },
                        'class-2': {
                            name: 'Archived Grammar',
                            classCode: 'CLS202',
                            createdBy: 'teacher-1',
                            status: 'archived',
                            createdAt: 1720000000000,
                            students: {},
                        },
                    }),
                };
            }

            if (targetRef.path === 'course_enrollments') {
                return {
                    val: () => ({
                        e1: { courseId: 'course-1', studentId: 's1', status: 'active' },
                        e2: { courseId: 'course-1', studentId: 's2', status: 'active' },
                        e3: { courseId: 'course-1', studentId: 's3', status: 'dropped' },
                        e4: { courseId: 'course-2', studentId: 's4', status: 'active' },
                    }),
                };
            }

            if (targetRef.path === 'course_modules') {
                return {
                    val: () => ({
                        m1: { courseId: 'course-1', name: 'Module 1' },
                        m2: { courseId: 'course-1', name: 'Module 2' },
                    }),
                };
            }

            return { val: () => null };
        });

        mockGetAllCourses.mockResolvedValue([
            {
                id: 'course-1',
                name: 'IELTS Mastery',
                code: 'IELTS-2026',
                type: 'IELTS',
                ownerId: 'teacher-1',
                visibility: 'public',
                duration: { value: 3, unit: 'months' },
                createdAt: 1730000000000,
                archivedAt: null,
                hardDeleteAt: null,
            },
            {
                id: 'course-2',
                name: 'THCS Foundation',
                code: 'THCS-2026',
                type: 'THCS',
                ownerId: 'teacher-2',
                visibility: 'private',
                duration: { value: 6, unit: 'months' },
                createdAt: 1725000000000,
                archivedAt: 1731000000000,
                hardDeleteAt: 1733592000000,
            },
        ]);

        mockGetAllUsersSecure.mockResolvedValue([
            { uid: 'teacher-1', displayName: 'Ms. Linh', email: 'linh@school.edu', role: 'teacher' },
            { uid: 'teacher-2', displayName: 'Mr. Minh', email: 'minh@school.edu', role: 'teacher' },
        ]);

        mockHardDeleteCourse.mockResolvedValue({ success: true });
        mockDeleteClass.mockResolvedValue(true);
        mockIsWorkerConfigured.mockReturnValue(true);
        mockRunClassLifecycle.mockResolvedValue({
            classId: 'class-term',
            action: 'delete',
            status: 'deleted',
            updatedAtMs: Date.now(),
        });
    });

    it('renders Classes and Courses tabs and aggregates enrollment counts in a single batched read', async () => {
        render(
            <MemoryRouter initialEntries={['/admin/academics?tab=classes']}>
                <AdminAcademicsWorkspace defaultTab="classes" />
            </MemoryRouter>
        );

        expect(await screen.findByText('IELTS Morning A1')).toBeInTheDocument();
        expect(screen.getAllByText('Ms. Linh').length).toBeGreaterThan(0);

        fireEvent.click(screen.getByRole('tab', { name: /Courses/i }));

        expect(await screen.findByText('IELTS Mastery')).toBeInTheDocument();
        const courseRow = screen.getByText('IELTS Mastery').closest('tr');
        expect(courseRow).not.toBeNull();
        expect(within(courseRow as HTMLElement).getByText('2')).toBeInTheDocument();

        const enrollmentReads = mockRef.mock.calls.filter(
            ([, path]) => path === 'course_enrollments'
        );
        expect(enrollmentReads).toHaveLength(1);
    });

    it('opens the Contextual Inspector automatically from ?inspect=<id> and enforces Tier-2 phrase for permanent course delete', async () => {
        render(
            <MemoryRouter initialEntries={['/admin/academics?tab=courses&inspect=course-1']}>
                <AdminAcademicsWorkspace defaultTab="courses" />
            </MemoryRouter>
        );

        const inspector = await screen.findByRole('dialog', { name: 'IELTS Mastery' });
        expect(within(inspector).getByText('Ms. Linh')).toBeInTheDocument();
        expect(within(inspector).getByText('3 months')).toBeInTheDocument();

        fireEvent.click(within(inspector).getByRole('button', { name: /Permanent Hard Delete/i }));

        const confirmButton = await screen.findByRole('button', { name: 'Delete permanently' });
        expect(confirmButton).toBeDisabled();

        const phraseInput = screen.getByPlaceholderText('DELETE IELTS Mastery');
        fireEvent.change(phraseInput, { target: { value: 'DELETE WRONG' } });
        expect(confirmButton).toBeDisabled();

        fireEvent.change(phraseInput, { target: { value: 'DELETE IELTS Mastery' } });
        expect(confirmButton).toBeEnabled();

        fireEvent.click(confirmButton);

        await waitFor(() => {
            expect(mockHardDeleteCourse).toHaveBeenCalledWith('course-1');
        });
        expect(mockLogAuditEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'DELETE',
                target: 'course',
                targetId: 'course-1',
            }),
            expect.objectContaining({ userId: 'admin-1' })
        );
    });

    it('opens enrollment modal from a course row inline button and runs audited bulk Archive Selected from TeacherBulkDock', async () => {
        mockArchiveCourse.mockResolvedValue({ success: true });

        render(
            <MemoryRouter initialEntries={['/admin/academics?tab=courses']}>
                <AdminAcademicsWorkspace defaultTab="courses" />
            </MemoryRouter>
        );

        const courseTitle = await screen.findByText('IELTS Mastery');
        const courseRow = courseTitle.closest('tr')!;

        // 1-click inline Enroll button opens modal directly without opening inspector
        fireEvent.click(
            within(courseRow).getByRole('button', { name: 'Enroll student in IELTS Mastery' })
        );
        expect(await screen.findByTestId('mock-enrollment-modal')).toBeInTheDocument();

        // Bulk Archive Selected via TeacherBulkDock
        fireEvent.click(screen.getByLabelText('Select course IELTS Mastery'));
        const bulkDock = screen.getByRole('region', { name: 'Bulk course actions' });
        fireEvent.click(within(bulkDock).getByRole('button', { name: /Archive Selected \(1\)/i }));

        fireEvent.click(await screen.findByRole('button', { name: 'Archive 1 course' }));

        await waitFor(() => {
            expect(mockArchiveCourse).toHaveBeenCalledWith('course-1');
        });
        expect(mockLogAuditEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'STATUS_CHANGE',
                target: 'course',
                targetId: 'bulk_archive',
            }),
            expect.objectContaining({ userId: 'admin-1' })
        );
    });

    it('filters paused & completed term classes via shared normalizer and routes term-managed soft-delete through Worker lifecycle', async () => {
        mockGet.mockImplementation(async (targetRef: { path: string }) => {
            if (targetRef.path === 'classes') {
                return {
                    val: () => ({
                        'class-term-done': {
                            name: 'Spring Term Completed',
                            classCode: 'TERM99',
                            createdBy: 'teacher-1',
                            status: 'completed',
                            term: {
                                startDate: '2026-01-01',
                                endDate: '2026-03-01',
                                endAtMs: Date.now() - 10_000,
                                plannedSessionCount: 24,
                            },
                            createdAt: 1732000000000,
                            students: {},
                        },
                        'class-legacy-done': {
                            name: 'Legacy Completed Row',
                            classCode: 'LEG88',
                            createdBy: 'teacher-1',
                            status: 'completed',
                            createdAt: 1731000000000,
                            students: {},
                        },
                        'class-paused': {
                            name: 'Evening Paused Class',
                            classCode: 'PAUS77',
                            createdBy: 'teacher-1',
                            status: 'paused',
                            createdAt: 1730000000000,
                            students: {},
                        },
                    }),
                };
            }
            return { val: () => null };
        });

        render(
            <MemoryRouter initialEntries={['/admin/academics?tab=classes']}>
                <AdminAcademicsWorkspace defaultTab="classes" />
            </MemoryRouter>
        );

        expect(await screen.findByText('Spring Term Completed')).toBeInTheDocument();

        // Filter by Completed: includes term-managed completed, excludes legacy completed (normalized to Archived)
        fireEvent.click(screen.getByRole('button', { name: 'Completed' }));
        expect(screen.getByText('Spring Term Completed')).toBeInTheDocument();
        expect(screen.queryByText('Legacy Completed Row')).toBeNull();

        // Filter by Paused
        fireEvent.click(screen.getByRole('button', { name: 'Paused' }));
        expect(screen.getByText('Evening Paused Class')).toBeInTheDocument();
        expect(screen.queryByText('Spring Term Completed')).toBeNull();

        // Switch back to Completed and soft-delete term-managed class via Worker lifecycle
        fireEvent.click(screen.getByRole('button', { name: 'Completed' }));
        const termRow = screen.getByText('Spring Term Completed').closest('tr')!;
        fireEvent.click(within(termRow).getByRole('button', { name: 'Soft-delete class Spring Term Completed' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Soft-delete class' }));

        await waitFor(() => {
            expect(mockRunClassLifecycle).toHaveBeenCalledWith(
                'class-term-done',
                expect.objectContaining({ action: 'delete' }),
            );
        });
        expect(mockDeleteClass).not.toHaveBeenCalled();
    });
});
