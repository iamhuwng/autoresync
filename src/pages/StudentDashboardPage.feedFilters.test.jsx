import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import StudentDashboardPage from './StudentDashboardPage';

const {
    navigateToMock,
    trackActionMock,
    markNotificationAsReadMock,
    getNotificationsMock,
    getStudentResultsMock,
    resolveDestinationMock,
} = vi.hoisted(() => ({
    navigateToMock: vi.fn(),
    trackActionMock: vi.fn(),
    markNotificationAsReadMock: vi.fn(),
    getNotificationsMock: vi.fn(),
    getStudentResultsMock: vi.fn(),
    resolveDestinationMock: vi.fn(),
}));

vi.mock('../services/notificationDestinationResolver', () => ({
    resolveNotificationDestination: (...args) => resolveDestinationMock(...args),
}));
vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'student-123', email: 'student@test.com', displayName: 'Test Student' },
        profile: {},
    }),
}));
vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({ currentPath: '/student/dashboard', navigateTo: navigateToMock }),
}));
vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: trackActionMock }),
}));
vi.mock('../hooks/useMediaQuery', () => ({
    useMediaQuery: () => false,
}));
vi.mock('../context/StudentShellDataContext', () => ({
    useResolvedStudentShellData: () => ({
        enrolledClasses: [],
        classLiveSessions: [],
        notStarted: [],
        sortedAssignments: [],
        completed: [],
        refreshClasses: vi.fn(),
        refreshHomeworkData: vi.fn(),
    }),
}));
vi.mock('../services/testResults.service', () => ({
    getStudentResults: (...args) => getStudentResultsMock(...args),
}));
vi.mock('../services/notificationService', () => ({
    getPaginatedUserNotifications: (...args) => getNotificationsMock(...args),
    markNotificationAsRead: (...args) => markNotificationAsReadMock(...args),
    subscribeToNewNotifications: () => () => {},
}));
vi.mock('../services/classManager', () => ({ enrollStudent: vi.fn() }));
vi.mock('../services/sessionService', () => ({ sessionService: { setPlayerData: vi.fn() } }));
vi.mock('../services/firebase', () => ({ database: {} }));
vi.mock('firebase/database', () => ({ ref: vi.fn(), get: vi.fn() }));
vi.mock('../hooks/solo/useSoloAutoSave', () => ({ cleanupExpiredProgress: vi.fn() }));
vi.mock('../components/layout/StudentLayout', () => ({
    StudentLayout: ({ children }) => <div>{children}</div>,
}));
vi.mock('../components/layout/StudentSidebar', () => ({
    StudentSidebar: () => <div />,
}));
vi.mock('../components/dashboard/PendingReviewsWidget', () => ({
    __esModule: true,
    default: () => <div />,
}));
vi.mock('../components/results/DeferredResultSlidePanel', () => ({
    DeferredResultSlidePanel: ({ resultId }) => (
        resultId ? <div data-testid="result-slide-panel" data-result-id={resultId} /> : null
    ),
}));
vi.mock('../components/dashboard/StudentDashboardFeedView', () => ({
    __esModule: true,
    default: ({ filterTabs = [], activeFilter, onFilterChange, feedRows = [] }) => (
        <div>
            <div data-testid="active-filter">{activeFilter}</div>
            {filterTabs.map(tab => (
                <button key={tab.key} type="button" onClick={() => onFilterChange(tab.key)}>
                    Filter:{tab.label}
                </button>
            ))}
            {feedRows.map(row => (
                <button key={row.id} type="button" onClick={row.onPress} data-kind={row.kind} data-eyebrow={row.eyebrow}>
                    {row.title} | {row.body}
                </button>
            ))}
        </div>
    ),
}));

const LISTENING_RESULT_ID = 'listening_solo__course_material__student-123__material_cambridge_18_test_1__course_ielts_band_7__module_listening_section_4__attempt-2026-12-05T10%2E20%2E30Z-abcdef123456';

describe('StudentDashboardPage metadata-free feed classification and slide panel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getStudentResultsMock.mockResolvedValue([]);
        markNotificationAsReadMock.mockResolvedValue({ success: true });
        resolveDestinationMock.mockImplementation(async notification => {
            if (notification.link === `/result/${LISTENING_RESULT_ID}`) {
                return { status: 'allowed', destination: 'RESULT_DETAIL', params: { resultId: LISTENING_RESULT_ID } };
            }
            return { status: 'allowed', destination: 'STUDENT_DASHBOARD', params: {} };
        });
        getNotificationsMock.mockResolvedValue({
            notifications: [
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
            ],
            hasMore: false,
            cursor: undefined,
        });
    });

    it('classifies metadata-free Worker notices across Homework, Tests, and Classes tabs and opens the result slide panel for 167+ byte Listening solo IDs', async () => {
        render(<StudentDashboardPage />);

        await waitFor(() => {
            expect(screen.getByText(/Unit 4 Reading/u)).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Filter:Homework'));
        expect(screen.getByText(/Unit 4 Reading/u)).toBeTruthy();
        expect(screen.queryByText(/Cambridge 18 Test 1/u)).toBeNull();
        expect(screen.queryByText(/IELTS Band 7/u)).toBeNull();

        fireEvent.click(screen.getByText('Filter:Classes'));
        expect(screen.getByText(/IELTS Band 7/u)).toBeTruthy();
        expect(screen.queryByText(/Ms\. Lan/u)).toBeNull();
        expect(screen.queryByText(/Unit 4 Reading/u)).toBeNull();

        fireEvent.click(screen.getByText('Filter:Tests'));
        const testRow = screen.getByText(/Cambridge 18 Test 1/u);
        expect(testRow).toBeTruthy();
        expect(screen.queryByText(/Unit 4 Reading/u)).toBeNull();

        fireEvent.click(testRow);
        await waitFor(() => {
            const panel = screen.getByTestId('result-slide-panel');
            expect(panel.getAttribute('data-result-id')).toBe(LISTENING_RESULT_ID);
        });
    });
});
