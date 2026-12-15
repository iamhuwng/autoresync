import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

vi.mock('./admin-warm-matte.css', () => ({}));

import { AdminCourseManagement } from './AdminCourseManagement';
import { ToastContainer, toast } from '../modern/ToastNotification';
import type { Course } from '../../types/course.types';

const mockNavigateTo = vi.fn();
const mockGetAllCourses = vi.fn();
const mockArchiveCourse = vi.fn();
const mockHardDeleteCourse = vi.fn();
const mockRestoreCourse = vi.fn();
const mockGetAllUsersSecure = vi.fn();
const mockGetEnrollmentsByCourse = vi.fn();
const mockEnrollStudentInCourse = vi.fn();

vi.mock('../../hooks/useNavigation', () => ({
    useNavigation: () => ({
        navigateTo: mockNavigateTo,
    }),
}));

vi.mock('../../hooks/useSecureService', () => ({
    useSecureService: () => ({
        authContext: { uid: 'admin-1', role: 'super_admin' },
    }),
}));

vi.mock('../../services/courseManager', () => ({
    getAllCourses: (...args: unknown[]) => mockGetAllCourses(...args),
    archiveCourse: (...args: unknown[]) => mockArchiveCourse(...args),
    hardDeleteCourse: (...args: unknown[]) => mockHardDeleteCourse(...args),
    restoreCourse: (...args: unknown[]) => mockRestoreCourse(...args),
}));

vi.mock('../../services/userService', () => ({
    getAllUsersSecure: (...args: unknown[]) => mockGetAllUsersSecure(...args),
}));

vi.mock('../../services/enrollmentManager', () => ({
    getEnrollmentsByCourse: (...args: unknown[]) => mockGetEnrollmentsByCourse(...args),
    enrollStudentInCourse: (...args: unknown[]) => mockEnrollStudentInCourse(...args),
}));

const activeCourse: Course = {
    id: 'course-active-1',
    name: 'IELTS Reading Intensive',
    code: 'IELTS-2026-01',
    type: 'IELTS',
    ownerId: 'teacher-1',
    visibility: 'private',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    archivedAt: null,
    hardDeleteAt: null,
};

const archivedCourse: Course = {
    id: 'course-archived-1',
    name: 'Legacy Grammar Course',
    code: 'GRAM-2025-09',
    type: 'General',
    ownerId: 'teacher-1',
    visibility: 'private',
    createdAt: 1690000000000,
    updatedAt: 1695000000000,
    archivedAt: 1695000000000,
    hardDeleteAt: 1697592000000,
};

const mockUsers = [
    { uid: 'teacher-1', displayName: 'Ms. Lan', email: 'lan@school.edu', role: 'teacher' },
    { uid: 'student-1', displayName: 'Minh Nguyen', email: 'minh@student.edu', role: 'student' },
    { uid: 'student-2', displayName: 'An Tran', email: 'an@student.edu', role: 'student' },
];

describe('AdminCourseManagement', () => {
    let confirmSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.clearAllMocks();
        toast.clear();
        confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => {
            throw new Error('window.confirm must not be called');
        });

        mockGetAllCourses.mockResolvedValue([activeCourse, archivedCourse]);
        mockGetAllUsersSecure.mockResolvedValue(mockUsers);
        mockGetEnrollmentsByCourse.mockResolvedValue([]);
    });

    afterEach(() => {
        cleanup();
        toast.clear();
        confirmSpy.mockRestore();
    });

    const renderSubject = () =>
        render(
            <>
                <AdminCourseManagement currentUserId="admin-1" />
                <ToastContainer />
            </>
        );

    it('shows error toast when hardDeleteCourse returns { success: false, error } and uses native confirm dialog without window.confirm', async () => {
        mockHardDeleteCourse.mockResolvedValue({ success: false, error: 'Permission denied' });

        renderSubject();

        await screen.findByText('IELTS Reading Intensive');

        // Switch status filter to archived courses
        fireEvent.change(screen.getByLabelText('Filter by status'), {
            target: { value: 'archived' },
        });

        await screen.findByText('Legacy Grammar Course');

        // Open row action menu
        fireEvent.click(screen.getByRole('button', { name: /More actions for Legacy Grammar Course/i }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Delete Permanently/i }));

        // Native confirm dialog appears (and window.confirm was never called)
        expect(confirmSpy).not.toHaveBeenCalled();
        const dialog = document.querySelector('dialog');
        expect(dialog).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Delete Course Permanently' })).toBeInTheDocument();

        // Confirm permanent deletion
        fireEvent.click(within(dialog as HTMLElement).getByRole('button', { name: 'Delete Permanently' }));

        await waitFor(() => {
            expect(mockHardDeleteCourse).toHaveBeenCalledWith('course-archived-1');
        });

        const alertToast = await screen.findByRole('alert');
        expect(alertToast).toHaveTextContent('Permission denied');
        expect(confirmSpy).not.toHaveBeenCalled();
    });

    it('shows error toast when restoreCourse returns { success: false, error }', async () => {
        mockRestoreCourse.mockResolvedValue({ success: false, error: 'Restore failed' });

        renderSubject();

        await screen.findByText('IELTS Reading Intensive');

        fireEvent.change(screen.getByLabelText('Filter by status'), {
            target: { value: 'archived' },
        });
        await screen.findByText('Legacy Grammar Course');

        fireEvent.click(screen.getByRole('button', { name: /More actions for Legacy Grammar Course/i }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Restore Course/i }));

        await waitFor(() => {
            expect(mockRestoreCourse).toHaveBeenCalledWith('course-archived-1');
        });

        const alertToast = await screen.findByRole('alert');
        expect(alertToast).toHaveTextContent('Restore failed');
    });

    it('archives an active course via native confirm dialog, reloads data, and announces success toast', async () => {
        mockArchiveCourse.mockResolvedValue({ success: true });

        renderSubject();

        await screen.findByText('IELTS Reading Intensive');
        expect(mockGetAllCourses).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole('button', { name: /More actions for IELTS Reading Intensive/i }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Archive Course/i }));

        expect(confirmSpy).not.toHaveBeenCalled();
        const dialog = document.querySelector('dialog');
        expect(dialog).toBeInTheDocument();

        fireEvent.click(within(dialog as HTMLElement).getByRole('button', { name: 'Archive Course' }));

        await waitFor(() => {
            expect(mockArchiveCourse).toHaveBeenCalledWith('course-active-1');
        });

        await waitFor(() => {
            expect(mockGetAllCourses).toHaveBeenCalledTimes(2);
        });

        const statusToast = await screen.findByRole('status');
        expect(statusToast).toHaveTextContent('Archived "IELTS Reading Intensive".');
    });

    it('restores and hard-deletes archived courses on success, reloading data and announcing via toast.success', async () => {
        mockRestoreCourse.mockResolvedValue({ success: true });
        mockHardDeleteCourse.mockResolvedValue({ success: true });

        renderSubject();

        await screen.findByText('IELTS Reading Intensive');

        fireEvent.change(screen.getByLabelText('Filter by status'), {
            target: { value: 'archived' },
        });
        await screen.findByText('Legacy Grammar Course');

        // Restore success
        fireEvent.click(screen.getByRole('button', { name: /More actions for Legacy Grammar Course/i }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Restore Course/i }));

        await waitFor(() => {
            expect(mockRestoreCourse).toHaveBeenCalledWith('course-archived-1');
            expect(mockGetAllCourses).toHaveBeenCalledTimes(2);
        });

        expect(await screen.findByText('Restored "Legacy Grammar Course".')).toBeInTheDocument();

        // Hard delete success
        fireEvent.click(screen.getByRole('button', { name: /More actions for Legacy Grammar Course/i }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Delete Permanently/i }));

        const dialog = document.querySelector('dialog');
        expect(dialog).toBeInTheDocument();
        fireEvent.click(within(dialog as HTMLElement).getByRole('button', { name: 'Delete Permanently' }));

        await waitFor(() => {
            expect(mockHardDeleteCourse).toHaveBeenCalledWith('course-archived-1');
            expect(mockGetAllCourses).toHaveBeenCalledTimes(3);
        });

        expect(await screen.findByText('Permanently deleted "Legacy Grammar Course".')).toBeInTheDocument();
    });

    it('closes the row action menu on Escape and restores focus to the trigger button', async () => {
        renderSubject();

        await screen.findByText('IELTS Reading Intensive');

        const trigger = screen.getByRole('button', {
            name: /More actions for IELTS Reading Intensive/i,
        });
        fireEvent.click(trigger);

        expect(trigger).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('menu')).toBeInTheDocument();

        fireEvent.keyDown(document, { key: 'Escape' });

        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
        expect(document.activeElement).toBe(trigger);
    });

    it('opens AdminEnrollmentModal, filters students, enrolls selected student, and announces success', async () => {
        mockEnrollStudentInCourse.mockResolvedValue({ success: true });

        renderSubject();

        await screen.findByText('IELTS Reading Intensive');

        fireEvent.click(screen.getByRole('button', { name: /More actions for IELTS Reading Intensive/i }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Enroll Students/i }));

        const dialog = await waitFor(() => {
            const el = document.querySelector('dialog');
            expect(el).toBeInTheDocument();
            return el as HTMLElement;
        });

        // Wait for students checklist to populate
        await within(dialog).findByText('Minh Nguyen');
        expect(within(dialog).getByText('An Tran')).toBeInTheDocument();

        // Search filter
        const searchInput = within(dialog).getByLabelText('Select Students');
        fireEvent.change(searchInput, { target: { value: 'Minh' } });
        expect(within(dialog).getByText('Minh Nguyen')).toBeInTheDocument();
        expect(within(dialog).queryByText('An Tran')).not.toBeInTheDocument();

        // Check student and submit
        const checkbox = within(dialog).getByRole('checkbox');
        fireEvent.click(checkbox);

        const enrollButton = within(dialog).getByRole('button', { name: 'Enroll 1 student(s)' });
        fireEvent.click(enrollButton);

        await waitFor(() => {
            expect(mockEnrollStudentInCourse).toHaveBeenCalledWith(
                'student-1',
                'course-active-1',
                'individual'
            );
        });

        expect(
            await screen.findByText('Enrolled 1 student(s) in "IELTS Reading Intensive".')
        ).toBeInTheDocument();
    });
});
