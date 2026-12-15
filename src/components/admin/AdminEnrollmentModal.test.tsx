import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

vi.mock('./admin-warm-matte.css', () => ({}));
vi.mock('../assignment/AssignmentModals.css', () => ({}));

const mockGetAllUsersSecure = vi.fn();
const mockEnrollStudentInCourse = vi.fn();

vi.mock('../../services/userService', () => ({
    getAllUsersSecure: (...args: unknown[]) => mockGetAllUsersSecure(...args),
}));

vi.mock('../../services/enrollmentManager', () => ({
    enrollStudentInCourse: (...args: unknown[]) => mockEnrollStudentInCourse(...args),
}));

vi.mock('../../hooks/useSecureService', () => ({
    useSecureService: () => ({
        authContext: {
            userId: 'admin-1',
            userRole: 'super_admin',
            activeRole: 'super_admin',
            roles: ['super_admin'],
            isActive: true,
        },
        loading: false,
        error: null,
        isAuthenticated: true,
        userRole: 'super_admin',
        userId: 'admin-1',
    }),
}));

import { AdminEnrollmentModal } from './AdminEnrollmentModal';
import { ToastContainer, toast } from '../modern/ToastNotification';
import type { Course } from '../../types/course.types';

const courseA: Course = {
    id: 'course-a',
    name: 'IELTS Intensive',
    description: 'Intensive course',
    createdBy: 'admin-1',
    createdAt: 1700000000000,
    isActive: true,
};

const courseB: Course = {
    id: 'course-b',
    name: 'TOEIC Mastery',
    description: 'Mastery course',
    createdBy: 'admin-1',
    createdAt: 1700000001000,
    isActive: true,
};

const baseUsers = [
    { uid: 'student-1', displayName: 'Alice Johnson', email: 'alice@example.com', role: 'student' },
    { uid: 'student-2', displayName: 'Bob Smith', email: 'bob@example.com', role: 'student' },
    { uid: 'teacher-1', displayName: 'Prof Teacher', email: 'teacher@example.com', role: 'teacher' },
];

describe('AdminEnrollmentModal', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        toast.clear();
    });

    afterEach(() => {
        cleanup();
        toast.clear();
    });

    const renderModal = (props: React.ComponentProps<typeof AdminEnrollmentModal>) =>
        render(
            <>
                <AdminEnrollmentModal {...props} />
                <ToastContainer />
            </>
        );

    it('resets selected students, search text, and error state when course changes while open', async () => {
        mockGetAllUsersSecure.mockResolvedValue(baseUsers);
        mockEnrollStudentInCourse.mockResolvedValue({
            success: false,
            error: 'Already enrolled',
        });

        const onClose = vi.fn();
        const onSuccess = vi.fn();

        const { rerender } = renderModal({
            opened: true,
            onClose,
            course: courseA,
            onSuccess,
        });

        // Wait for students to load (non-students filtered out)
        const aliceCheckbox = await screen.findByRole('checkbox', { name: /Alice Johnson/i });
        expect(screen.queryByRole('checkbox', { name: /Prof Teacher/i })).not.toBeInTheDocument();

        // Filter search, select Alice, and trigger an enrollment error
        const searchInput = screen.getByRole('searchbox', { name: /Select Students/i });
        fireEvent.change(searchInput, { target: { value: 'Alice' } });
        fireEvent.click(aliceCheckbox);

        expect(screen.getByText('1 selected')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Enroll 1 student\(s\)/i }));

        await waitFor(() => {
            expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
        });
        expect(screen.getAllByText('Failed to enroll 1 student(s)').length).toBeGreaterThan(0);

        toast.clear();

        // Switch course while modal stays open
        rerender(
            <>
                <AdminEnrollmentModal
                    opened={true}
                    onClose={onClose}
                    course={courseB}
                    onSuccess={onSuccess}
                />
                <ToastContainer />
            </>
        );

        await waitFor(() => {
            expect(mockGetAllUsersSecure).toHaveBeenCalledTimes(2);
        });

        expect(screen.getByRole('heading', { name: /TOEIC Mastery/i })).toBeInTheDocument();
        expect(screen.getByRole('searchbox', { name: /Select Students/i })).toHaveValue('');
        expect(screen.queryByText('1 selected')).not.toBeInTheDocument();
        expect(screen.queryByText('Failed to enroll 1 student(s)')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Enroll 0 student\(s\)/i })).toBeDisabled();
        expect(await screen.findByRole('checkbox', { name: /Alice Johnson/i })).not.toBeChecked();
        expect(screen.getByRole('checkbox', { name: /Bob Smith/i })).not.toBeChecked();
    });

    it('guards against stale async load races when course switches rapidly', async () => {
        const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        try {
            let resolveCourseA!: (users: typeof baseUsers) => void;
            let rejectCourseA!: (err: Error) => void;
            const courseAPromise = new Promise<typeof baseUsers>((resolve, reject) => {
                resolveCourseA = resolve;
                rejectCourseA = reject;
            });

            const courseBUsers = [
                {
                    uid: 'student-b',
                    displayName: 'Clara Fresh',
                    email: 'clara@example.com',
                    role: 'student',
                },
            ];

            mockGetAllUsersSecure
                .mockImplementationOnce(() => courseAPromise)
                .mockResolvedValueOnce(courseBUsers);

            const { rerender } = renderModal({
                opened: true,
                onClose: vi.fn(),
                course: courseA,
                onSuccess: vi.fn(),
            });

            // Switch to Course B before Course A load completes
            rerender(
                <>
                    <AdminEnrollmentModal
                        opened={true}
                        onClose={vi.fn()}
                        course={courseB}
                        onSuccess={vi.fn()}
                    />
                    <ToastContainer />
                </>
            );

            // Course B finishes loading first
            expect(await screen.findByRole('checkbox', { name: /Clara Fresh/i })).toBeInTheDocument();

            // Now stale Course A promise rejects late — must NOT overwrite Course B state or toast error
            rejectCourseA(new Error('Stale network failure'));
            void resolveCourseA;

            await waitFor(() => {
                expect(screen.getByRole('checkbox', { name: /Clara Fresh/i })).toBeInTheDocument();
            });
            expect(screen.queryByRole('alert')).not.toBeInTheDocument();
            expect(screen.queryByText('Failed to load students')).not.toBeInTheDocument();
        } finally {
            consoleErrorSpy.mockRestore();
        }
    });

    it('drops stale late-resolving student lists after switching course', async () => {
        let resolveCourseA!: (users: typeof baseUsers) => void;
        const courseAPromise = new Promise<typeof baseUsers>((resolve) => {
            resolveCourseA = resolve;
        });

        const courseBUsers = [
            {
                uid: 'student-b',
                displayName: 'Clara Fresh',
                email: 'clara@example.com',
                role: 'student',
            },
        ];

        mockGetAllUsersSecure
            .mockImplementationOnce(() => courseAPromise)
            .mockResolvedValueOnce(courseBUsers);

        const { rerender } = renderModal({
            opened: true,
            onClose: vi.fn(),
            course: courseA,
            onSuccess: vi.fn(),
        });

        rerender(
            <>
                <AdminEnrollmentModal
                    opened={true}
                    onClose={vi.fn()}
                    course={courseB}
                    onSuccess={vi.fn()}
                />
                <ToastContainer />
            </>
        );

        expect(await screen.findByRole('checkbox', { name: /Clara Fresh/i })).toBeInTheDocument();

        // Stale Course A request resolves late with old student list — must be ignored
        resolveCourseA(baseUsers);

        await waitFor(() => {
            expect(screen.getByRole('checkbox', { name: /Clara Fresh/i })).toBeInTheDocument();
        });
        expect(screen.queryByRole('checkbox', { name: /Alice Johnson/i })).not.toBeInTheDocument();
    });

    it('enrolls selected students into the active course and announces success', async () => {
        mockGetAllUsersSecure.mockResolvedValue(baseUsers);
        mockEnrollStudentInCourse.mockResolvedValue({ success: true });

        const onClose = vi.fn();
        const onSuccess = vi.fn();

        renderModal({
            opened: true,
            onClose,
            course: courseA,
            onSuccess,
        });

        fireEvent.click(await screen.findByRole('checkbox', { name: /Bob Smith/i }));
        fireEvent.click(screen.getByRole('button', { name: /Enroll 1 student\(s\)/i }));

        await waitFor(() => {
            expect(mockEnrollStudentInCourse).toHaveBeenCalledWith(
                'student-2',
                'course-a',
                'individual'
            );
            expect(onSuccess).toHaveBeenCalledTimes(1);
            expect(onClose).toHaveBeenCalledTimes(1);
        });
        expect(
            await screen.findByText('Enrolled 1 student(s) in "IELTS Intensive".')
        ).toBeInTheDocument();
    });
});
