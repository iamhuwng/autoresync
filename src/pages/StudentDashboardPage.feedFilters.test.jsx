import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import StudentDashboardPage from './StudentDashboardPage';
import { NotificationBell } from '../components/notifications/NotificationBell';

const {
    navigateToMock,
    trackActionMock,
    markNotificationAsReadMock,
    subscribeToNotificationsMock,
    getStudentResultsMock,
    resolveDestinationMock,
} = vi.hoisted(() => ({
    navigateToMock: vi.fn(),
    trackActionMock: vi.fn(),
    markNotificationAsReadMock: vi.fn(),
    subscribeToNotificationsMock: vi.fn(),
    getStudentResultsMock: vi.fn(),
    resolveDestinationMock: vi.fn(),
}));

vi.mock('../services/notificationDestinationResolver', () => ({
    resolveNotificationDestination: (...args) => resolveDestinationMock(...args),
}));
vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'student-123', email: 'student@test.com', displayName: 'Test Student' },
        profile: { displayName: 'Test Student' },
    }),
}));
vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({ currentPath: '/student/dashboard', navigateTo: navigateToMock }),
}));
vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: trackActionMock }),
}));
vi.mock('../core/platform', () => ({
    useScreenSize: () => ({ isMobile: false, isStudentDesktop: true, width: 1366, height: 768 }),
    storage: {
        get: vi.fn().mockResolvedValue(null),
        set: vi.fn().mockResolvedValue(undefined),
        remove: vi.fn().mockResolvedValue(undefined),
        keys: vi.fn().mockResolvedValue([]),
    },
}));
vi.mock('../context/StudentShellDataContext', () => ({
    useResolvedStudentShellData: () => ({
        enrolledClasses: [],
        classLiveSessions: [],
        homeworkItems: [],
        notStarted: [],
        sortedAssignments: [],
        completed: [],
        isHomeworkLoading: false,
        homeworkError: null,
        refreshClasses: vi.fn(),
        refreshHomeworkData: vi.fn(),
    }),
}));
vi.mock('../services/testResults.service', () => ({
    getStudentResults: (...args) => getStudentResultsMock(...args),
}));
vi.mock('../services/notificationService', () => ({
    subscribeToNotifications: (...args) => subscribeToNotificationsMock(...args),
    getPaginatedUserNotifications: vi.fn().mockResolvedValue({ notifications: [], hasMore: false }),
    markNotificationAsRead: (...args) => markNotificationAsReadMock(...args),
    markAllNotificationsAsRead: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock('../services/classManager', () => ({ enrollStudent: vi.fn() }));
vi.mock('../services/sessionService', () => ({ sessionService: { setPlayerData: vi.fn() } }));
vi.mock('../services/firebase', () => ({ auth: { currentUser: null }, database: {}, firestore: null }));
vi.mock('../hooks/solo/useSoloAutoSave', () => ({ cleanupExpiredProgress: vi.fn() }));
vi.mock('../components/layout/StudentLayout', () => ({
    StudentLayout: ({ children }) => <div>{children}</div>,
}));
vi.mock('../components/results/DeferredResultSlidePanel', () => ({
    DeferredResultSlidePanel: ({ resultId }) => (
        resultId ? <div data-testid="result-slide-panel" data-result-id={resultId} /> : null
    ),
}));

const LISTENING_RESULT_ID = 'listening_solo__course_material__student-123__material_cambridge_18_test_1__course_ielts_band_7__module_listening_section_4__attempt-2026-12-05T10%2E20%2E30Z-abcdef123456';

const WORKER_NOTIFICATIONS = [
    {
        id: 'n-hw',
        type: 'homework_reminder',
        title: 'Homework reminder',
        message: 'Your teacher reminded you to complete "Unit 4 Reading".',
        link: '/student/homework/hw-1',
        createdAt: Date.now() - 1000,
        read: false,
    },
    {
        id: 'n-test',
        type: 'success',
        title: 'Test Complete',
        message: 'You completed "Cambridge 18 Test 1". View your result.',
        link: `/result/${LISTENING_RESULT_ID}`,
        createdAt: Date.now() - 2000,
        read: false,
    },
    {
        id: 'n-class',
        type: 'info',
        title: 'Class request approved',
        message: 'Your request to join "IELTS Band 7" was approved.',
        link: '/student/dashboard',
        createdAt: Date.now() - 3000,
        read: false,
    },
    {
        id: 'n-teacher',
        type: 'info',
        title: 'New Teacher Assigned',
        message: 'Ms. Lan has been assigned as your teacher.',
        link: '/student/dashboard',
        createdAt: Date.now() - 4000,
        read: false,
    },
];

describe('StudentDashboardPage & NotificationBell regression (PRD 0064 SH-4, HM-8)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        markNotificationAsReadMock.mockResolvedValue({ success: true });
        subscribeToNotificationsMock.mockImplementation((_uid, callback) => {
            callback(WORKER_NOTIFICATIONS);
            return () => {};
        });
        resolveDestinationMock.mockImplementation(async notification => {
            if (notification.link === `/result/${LISTENING_RESULT_ID}`) {
                return { status: 'allowed', destination: 'RESULT_DETAIL', params: { resultId: LISTENING_RESULT_ID } };
            }
            return { status: 'allowed', destination: 'STUDENT_DASHBOARD', params: {} };
        });
        getStudentResultsMock.mockResolvedValue([
            {
                id: LISTENING_RESULT_ID,
                resultId: LISTENING_RESULT_ID,
                testTitle: 'Cambridge 18 Test 1',
                testType: 'ielts',
                testSkill: 'listening',
                bandScore: 7.5,
                submittedAt: Date.now() - 2000,
            },
        ]);
    });

    it('opens DeferredResultSlidePanel for 167+ byte Listening solo result IDs from Home Review & improve', async () => {
        render(<StudentDashboardPage />);

        const openResultBtn = await screen.findByTestId('home-review-open-result-btn');
        fireEvent.click(openResultBtn);

        await waitFor(() => {
            const panel = screen.getByTestId('result-slide-panel');
            expect(panel.getAttribute('data-result-id')).toBe(LISTENING_RESULT_ID);
        });
    });

    it('renders metadata-free Worker notices across Homework, Tests, and Classes in the shell NotificationBell inbox and resolves 167+ byte result links', async () => {
        render(<NotificationBell userId="student-123" role="student" />);

        fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));

        expect(await screen.findByText(/Unit 4 Reading/u)).toBeTruthy();
        expect(screen.getByText(/Cambridge 18 Test 1/u)).toBeTruthy();
        expect(screen.getByText(/IELTS Band 7/u)).toBeTruthy();
        expect(screen.getByText(/Ms\. Lan/u)).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: /Open notification: Test Complete/i }));

        await waitFor(() => {
            expect(markNotificationAsReadMock).toHaveBeenCalledWith('student-123', 'n-test');
            expect(resolveDestinationMock).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'n-test', link: `/result/${LISTENING_RESULT_ID}` }),
                expect.objectContaining({ role: 'student', userId: 'student-123' }),
            );
            expect(navigateToMock).toHaveBeenCalledWith(
                'RESULT_DETAIL',
                { resultId: encodeURIComponent(LISTENING_RESULT_ID) },
                expect.anything(),
            );
        });
    });
});
