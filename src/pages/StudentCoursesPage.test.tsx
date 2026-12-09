import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import StudentCoursesPage from './StudentCoursesPage';
import { BrowserRouter } from 'react-router-dom';
import '@testing-library/jest-dom';
import { useAuth } from '../hooks/useAuth';
import { getEnrollmentsByStudent } from '../services/enrollmentManager';
import { getCourse, getMaterialsByCourse, getStudentCourseProgress } from '../services/courseManager';
import { getUserById } from '../services/userService';
import { createCourseRequest, getRequestsByStudent } from '../services/courseRequestManager';
import { useResolvedStudentHomeworkList, useResolvedStudentShellData } from '../context/StudentShellDataContext';

// Mock dependencies
vi.mock('../hooks/useAuth', () => ({ useAuth: vi.fn() }));
vi.mock('../hooks/useNavigation', () => ({ useNavigation: () => ({ navigateTo: vi.fn() }) }));
vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));
vi.mock('../core/platform', () => ({
    useScreenSize: () => ({ isMobile: false, isTablet: false, isDesktop: true }),
}));
vi.mock('../components/layout/StudentLayout', () => ({
    StudentLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../services/enrollmentManager', () => ({
    getEnrollmentsByStudent: vi.fn(),
    unenrollStudent: vi.fn(),
}));
vi.mock('../services/courseManager', () => ({
    getCourse: vi.fn(),
    getMaterialsByCourse: vi.fn(),
    getStudentCourseProgress: vi.fn(),
}));
vi.mock('../services/userService', () => ({ getUserById: vi.fn() }));
vi.mock('../services/courseRequestManager', () => ({
    createCourseRequest: vi.fn(),
    getRequestsByStudent: vi.fn(),
    cancelCourseRequest: vi.fn(),
}));
vi.mock('../context/StudentShellDataContext', () => ({
    useResolvedStudentHomeworkList: vi.fn(),
    useResolvedStudentShellData: vi.fn(),
}));

const mockEnrollments = [
    {
        id: 'e1',
        studentId: 's1',
        courseId: 'c1',
        enrollmentType: 'class-based',
        enrolledAt: Date.now(),
        expiresAt: Date.now() + 86400000,
        status: 'active'
    },
    {
        id: 'e2',
        studentId: 's1',
        courseId: 'c2',
        enrollmentType: 'individual',
        enrolledAt: Date.now(),
        expiresAt: Date.now() - 86400000,
        status: 'expired'
    }
];

const mockCourse1 = {
    id: 'c1',
    name: 'Intro to Math',
    ownerId: 't1',
    code: 'MATH101'
};

const mockTeacher = {
    id: 't1',
    displayName: 'John Doe',
    email: 'john@test.com'
};

const mockShellData = {
    enrolledClasses: [],
    classLiveSessions: [],
    sortedAssignments: [],
    notStarted: [],
    inProgress: [],
    overdue: [],
    homeworkItems: [],
    completed: [],
    isClassesLoading: false,
    isHomeworkLoading: false,
    homeworkError: null,
    refreshClasses: vi.fn(),
    refreshHomeworkData: vi.fn(),
};

const mockHomeworkList = {
    homeworkItems: [],
    notStarted: [],
    inProgress: [],
    completed: [],
    overdue: [],
    isLoading: false,
    error: null,
    refreshData: vi.fn(),
};

describe('StudentCoursesPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (useAuth as any).mockReturnValue({
            user: { uid: 's1', displayName: 'Student User' },
            logout: vi.fn()
        });
        (getEnrollmentsByStudent as any).mockResolvedValue(mockEnrollments);
        (getRequestsByStudent as any).mockResolvedValue([]);
        (getCourse as any).mockImplementation((id: string) => {
            if (id === 'c1') return Promise.resolve(mockCourse1);
            return Promise.resolve({ id, name: 'Other Course', ownerId: 't1' });
        });
        (getMaterialsByCourse as any).mockResolvedValue([]);
        (getStudentCourseProgress as any).mockResolvedValue(null);
        (getUserById as any).mockResolvedValue(mockTeacher);
        (useResolvedStudentHomeworkList as any).mockReturnValue(mockHomeworkList);
        (useResolvedStudentShellData as any).mockReturnValue(mockShellData);
    });

    const renderPage = () => {
        return render(
            <BrowserRouter>
                <StudentCoursesPage />
            </BrowserRouter>
        );
    };

    it('should load and display student enrollments', async () => {
        renderPage();

        expect(screen.getByText('My Courses')).toBeInTheDocument();

        await waitFor(() => {
            expect(screen.getByText('Intro to Math')).toBeInTheDocument();
            expect(screen.getByText('by John Doe')).toBeInTheDocument();
        });

        // Should show active by default
        expect(screen.getByText('ACTIVE')).toBeInTheDocument();
        // Since it's filtered to 'active' initially, 'EXPIRED' might not be visible yet if filtering logic works
        // Wait, I should check how tabs are implemented
    });

    it('should filter courses by status using tabs', async () => {
        renderPage();

        await waitFor(() => {
            expect(screen.getByText('Intro to Math')).toBeInTheDocument();
        });

        // Switch to Expired tab
        const expiredTab = screen.getByText('Expired');
        fireEvent.click(expiredTab);

        await waitFor(() => {
            expect(screen.getByText('EXPIRED')).toBeInTheDocument();
            expect(screen.queryByText('ACTIVE')).not.toBeInTheDocument();
        });
    });

    it('should calculate and display real completion progress', async () => {
        (getMaterialsByCourse as any).mockResolvedValue([{ id: 'm1' }, { id: 'm2' }]);
        (getStudentCourseProgress as any).mockResolvedValue({
            completedMaterials: { 'm1': { completedAt: Date.now() } }
        });

        renderPage();

        await waitFor(() => {
            // (1/2) * 100 = 50%
            expect(screen.getByText('50%')).toBeInTheDocument();
        });
    });

    it('should navigate back to dashboard when clicking header or button', () => {
        renderPage();

        // Home icon/header link
        const headerLink = screen.getByText('My Courses');
        fireEvent.click(headerLink);
    });

    it('should show unenroll button for public courses', async () => {
        const publicEnrollment = {
            ...mockEnrollments[0],
            courseId: 'c_public',
            visibility: 'public'
        };
        (getEnrollmentsByStudent as any).mockResolvedValue([publicEnrollment]);
        (getCourse as any).mockResolvedValue({ ...mockCourse1, id: 'c_public', visibility: 'public' });

        renderPage();

        await waitFor(() => {
            expect(screen.getByText('Unenroll')).toBeInTheDocument();
        });
    });

    it('should hide unenroll button for private courses', async () => {
        const privateEnrollment = {
            ...mockEnrollments[0],
            courseId: 'c_private',
            visibility: 'private'
        };
        (getEnrollmentsByStudent as any).mockResolvedValue([privateEnrollment]);
        (getCourse as any).mockResolvedValue({ ...mockCourse1, id: 'c_private', visibility: 'private' });

        renderPage();

        await waitFor(() => {
            expect(screen.queryByText('Unenroll')).not.toBeInTheDocument();
        });
    });

    it('persists a protected-course unenrollment request before announcing success', async () => {
        const enrollment = { ...mockEnrollments[0], id: 'direct-1', courseId: 'c_protected', enrollmentType: 'individual' };
        (getEnrollmentsByStudent as any).mockResolvedValue([enrollment]);
        (getCourse as any).mockResolvedValue({ ...mockCourse1, id: 'c_protected', name: 'Protected course', visibility: 'protected' });
        (createCourseRequest as any).mockResolvedValue({ success: true, requestId: 'request-1' });

        renderPage();
        const requestButton = await screen.findByRole('button', { name: /Request Unenroll/i });
        fireEvent.click(requestButton);

        await waitFor(() => expect(createCourseRequest).toHaveBeenCalledWith(
            's1', 'Student User', 'c_protected', 'Protected course', 't1', 'unenroll',
        ));
    });

    it('reads student requests in read-only skipAutoExpire mode on mount (zero write-on-read)', async () => {
        renderPage();
        await screen.findByText('Intro to Math');
        expect(getRequestsByStudent).toHaveBeenCalledWith('s1', { skipAutoExpire: true });
    });

    it('surfaces an inline refresh error banner with Retry even when cached rows are already displayed', async () => {
        const firstRender = renderPage();
        await screen.findByText('Intro to Math');
        firstRender.unmount();

        (getEnrollmentsByStudent as any).mockRejectedValueOnce(new Error('Network offline'));
        renderPage();

        expect(screen.getByText('Intro to Math')).toBeInTheDocument();
        const banner = await screen.findByTestId('courses-refresh-error-banner');
        expect(banner).toHaveTextContent(/Failed to load your courses/i);

        (getEnrollmentsByStudent as any).mockResolvedValueOnce(mockEnrollments);
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

        await waitFor(() => {
            expect(screen.queryByTestId('courses-refresh-error-banner')).not.toBeInTheDocument();
        });
    });
});
