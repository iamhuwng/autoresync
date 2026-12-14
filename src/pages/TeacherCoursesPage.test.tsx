import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import TeacherCoursesPage from './TeacherCoursesPage';
import { useAuth } from '../hooks/useAuth';
import {
    getCoursesByOwner,
    getAllCourses,
    getCourseTypes,
    archiveCourse,
    restoreCourse,
    hardDeleteCourse,
} from '../services/courseManager';
import type { Course } from '../types/course.types';
import { ToastContainer, toast } from '../components/modern/ToastNotification';

const mockNavigateTo = vi.fn();
const mockTrackAction = vi.fn();
const mockWriteText = vi.fn();

vi.mock('../services/firebase', () => ({
    database: {},
    auth: {},
    storage: {},
}));

vi.mock('../services/courseManager', () => ({
    getCoursesByOwner: vi.fn(),
    getAllCourses: vi.fn(),
    getCourseTypes: vi.fn(() => Promise.resolve([])),
    createCourse: vi.fn(),
    updateCourse: vi.fn(),
    archiveCourse: vi.fn(),
    restoreCourse: vi.fn(),
    hardDeleteCourse: vi.fn(),
    generateCourseCode: vi.fn(() => 'IELTS-TEST'),
    validateCourseCode: vi.fn(() => Promise.resolve(true)),
    requestCourseType: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
    useAuth: vi.fn(),
}));

vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../core/platform/hooks/useClipboard', () => ({
    useClipboard: () => ({ writeText: mockWriteText }),
}));

vi.mock('../components/course/CourseCreateModal', () => ({
    CourseCreateModal: ({ opened, courseToEdit, onClose }: any) =>
        opened ? (
            <div data-testid="course-create-modal">
                <span>{courseToEdit ? `Edit ${courseToEdit.name}` : 'Create Course Modal'}</span>
                <button type="button" onClick={onClose}>
                    Close Modal
                </button>
            </div>
        ) : null,
}));

vi.mock('../components/teacher-ui', async (importOriginal) => {
    const actual: any = await importOriginal();
    return {
        ...actual,
        WorkspaceLedgerLayout: ({
            pageTitle,
            topContext,
            tabs,
            toolbar,
            children,
        }: any) => (
            <div>
                <h1>{pageTitle}</h1>
                {topContext}
                {tabs}
                {toolbar}
                {children}
            </div>
        ),
    };
});

describe('TeacherCoursesPage', () => {
    const mockUser = { uid: 'teacher-1' };
    const mockCourses: Course[] = [
        {
            id: 'c1',
            name: 'IELTS Basic',
            ownerId: 'teacher-1',
            code: 'IELTS-01',
            type: 'IELTS',
            visibility: 'public',
            duration: { value: 3, unit: 'months' },
            createdAt: 1700000100000,
            updatedAt: 1700000100000,
            archivedAt: null,
            hardDeleteAt: null,
        },
        {
            id: 'c2',
            name: 'TOEIC Advanced',
            ownerId: 'teacher-1',
            code: 'TOEIC-02',
            type: 'TOEIC',
            visibility: 'private',
            duration: { value: 6, unit: 'months' },
            createdAt: 1700000200000,
            updatedAt: 1700000200000,
            archivedAt: null,
            hardDeleteAt: null,
        },
        {
            id: 'c3',
            name: 'Archived Course',
            ownerId: 'teacher-1',
            code: 'ARCH-03',
            type: 'IELTS',
            visibility: 'protected',
            duration: { value: 1, unit: 'years' },
            createdAt: 1700000300000,
            updatedAt: 1700000300000,
            archivedAt: 1700000400000,
            hardDeleteAt: Date.now() + 5 * 86_400_000,
        },
    ];

    const renderPage = () =>
        render(
            <>
                <ToastContainer />
                <MemoryRouter>
                    <TeacherCoursesPage />
                </MemoryRouter>
            </>,
        );

    beforeEach(() => {
        vi.clearAllMocks();
        toast.clear();
        (useAuth as any).mockReturnValue({
            user: mockUser,
            profile: { role: 'teacher' },
            loading: false,
        });
        (getCoursesByOwner as any).mockResolvedValue(mockCourses);
        (getAllCourses as any).mockResolvedValue(mockCourses);
        (getCourseTypes as any).mockResolvedValue([]);
        mockWriteText.mockResolvedValue(true);
    });

    it('renders active courses ledger and metrics by default', async () => {
        renderPage();

        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'IELTS Basic' })).toBeInTheDocument();
        });
        expect(screen.getByRole('button', { name: 'TOEIC Advanced' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Archived Course' })).not.toBeInTheDocument();
        expect(screen.getByTestId('metric-active-courses')).toHaveTextContent('2');
        expect(screen.getByTestId('metric-discoverable-courses')).toHaveTextContent('1');
        expect(screen.getByTestId('metric-archived-courses')).toHaveTextContent('1');
    });

    it('uses getAllCourses for super_admin role', async () => {
        (useAuth as any).mockReturnValue({
            user: { uid: 'admin-1' },
            profile: { role: 'super_admin' },
            loading: false,
        });
        renderPage();

        await waitFor(() => {
            expect(getAllCourses).toHaveBeenCalledTimes(1);
        });
        expect(getCoursesByOwner).not.toHaveBeenCalled();
    });

    it('filters courses by search term and course type', async () => {
        renderPage();
        await screen.findByRole('button', { name: 'IELTS Basic' });

        fireEvent.change(screen.getByPlaceholderText('Search courses by name or code...'), {
            target: { value: 'TOEIC' },
        });
        expect(screen.queryByRole('button', { name: 'IELTS Basic' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'TOEIC Advanced' })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        fireEvent.change(screen.getByLabelText('Filter by course type'), {
            target: { value: 'IELTS' },
        });
        expect(screen.getByRole('button', { name: 'IELTS Basic' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'TOEIC Advanced' })).not.toBeInTheDocument();
    });

    it('switches to Archived tab, restores, and permanently deletes via TeacherConfirmDialog', async () => {
        (restoreCourse as any).mockResolvedValue({ success: true });
        (hardDeleteCourse as any).mockResolvedValue({ success: true });
        renderPage();
        await screen.findByRole('button', { name: 'IELTS Basic' });

        fireEvent.click(screen.getByRole('tab', { name: /Archived/i }));
        expect(screen.getByRole('button', { name: 'Archived Course' })).toBeInTheDocument();
        expect(screen.getByText(/Deletes in 5 days/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Restore Archived Course' }));
        await waitFor(() => {
            expect(restoreCourse).toHaveBeenCalledWith('c3');
        });

        fireEvent.click(screen.getByRole('button', { name: 'Delete Archived Course permanently' }));
        const confirmDelete = await screen.findByRole('button', { name: 'Delete Permanently' });
        fireEvent.click(confirmDelete);
        await waitFor(() => {
            expect(hardDeleteCourse).toHaveBeenCalledWith('c3');
        });
    });

    it('archives active course via TeacherConfirmDialog without window.confirm', async () => {
        const confirmSpy = vi.spyOn(window, 'confirm');
        (archiveCourse as any).mockResolvedValue({ success: true });
        renderPage();
        await screen.findByRole('button', { name: 'IELTS Basic' });

        fireEvent.click(screen.getByRole('button', { name: 'Archive IELTS Basic' }));
        expect(confirmSpy).not.toHaveBeenCalled();

        const confirmArchive = await screen.findByRole('button', { name: 'Archive Course' });
        fireEvent.click(confirmArchive);

        await waitFor(() => {
            expect(archiveCourse).toHaveBeenCalledWith('c1');
        });
    });

    it('navigates to course detail with TeacherOriginState and copies course code', async () => {
        renderPage();
        await screen.findByRole('button', { name: 'IELTS Basic' });

        fireEvent.click(screen.getByRole('button', { name: 'Copy course code IELTS-01' }));
        await waitFor(() => {
            expect(mockWriteText).toHaveBeenCalledWith('IELTS-01');
        });

        fireEvent.click(screen.getByRole('button', { name: 'IELTS Basic' }));
        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_COURSE_DETAIL',
            { courseId: 'c1' },
            expect.objectContaining({
                reason: 'open_course_detail',
                state: expect.objectContaining({
                    teacherOrigin: expect.objectContaining({
                        originRoute: 'TEACHER_COURSES',
                    }),
                }),
            }),
        );
    });
});
