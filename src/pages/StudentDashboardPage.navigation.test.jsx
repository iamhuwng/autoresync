import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import StudentDashboardPage from './StudentDashboardPage';

const {
    navigateToMock,
    trackActionMock,
    getStudentResultsMock,
    useScreenSizeMock,
    useResolvedStudentShellDataMock,
    cleanupExpiredProgressMock,
    setPlayerDataMock,
    useStudentAgendaMock,
} = vi.hoisted(() => ({
    navigateToMock: vi.fn(),
    trackActionMock: vi.fn(),
    getStudentResultsMock: vi.fn(),
    useScreenSizeMock: vi.fn(),
    useResolvedStudentShellDataMock: vi.fn(),
    cleanupExpiredProgressMock: vi.fn(),
    setPlayerDataMock: vi.fn(),
    useStudentAgendaMock: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: {
            uid: 'student-123',
            email: 'student@test.com',
            displayName: 'Test Student',
        },
        profile: { displayName: 'Test Student' },
    }),
}));

vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({
        navigateTo: navigateToMock,
    }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({
        trackAction: trackActionMock,
    }),
}));

vi.mock('../core/platform', () => ({
    useScreenSize: () => useScreenSizeMock(),
    storage: {
        get: vi.fn().mockResolvedValue(null),
        set: vi.fn().mockResolvedValue(undefined),
        remove: vi.fn().mockResolvedValue(undefined),
        keys: vi.fn().mockResolvedValue([]),
    },
}));

vi.mock('../context/StudentShellDataContext', () => ({
    useResolvedStudentShellData: () => useResolvedStudentShellDataMock(),
}));

vi.mock('../hooks/useStudentAgenda', () => ({
    useStudentAgenda: (...args) => useStudentAgendaMock(...args),
}));

vi.mock('../services/testResults.service', () => ({
    getStudentResults: (...args) => getStudentResultsMock(...args),
}));

vi.mock('../services/sessionService', () => ({
    sessionService: {
        setPlayerData: (...args) => setPlayerDataMock(...args),
    },
}));

vi.mock('../services/liveSessionVerification', () => ({
    verifyLiveSessionActive: vi.fn().mockResolvedValue({ active: true }),
}));

vi.mock('../services/firebase', () => ({
    firestore: null,
    database: {},
}));

vi.mock('../hooks/solo/useSoloAutoSave', () => ({
    cleanupExpiredProgress: (...args) => cleanupExpiredProgressMock(...args),
}));

vi.mock('../components/layout/StudentLayout', () => ({
    StudentLayout: ({ children }) => <div data-testid="student-layout">{children}</div>,
}));

vi.mock('../components/results/DeferredResultSlidePanel', () => ({
    DeferredResultSlidePanel: () => null,
}));

const makeShellData = (overrides = {}) => ({
    enrolledClasses: [],
    classLiveSessions: [],
    homeworkItems: [],
    sortedAssignments: [],
    isHomeworkLoading: false,
    homeworkError: null,
    refreshClasses: vi.fn(),
    refreshHomeworkData: vi.fn(),
    ...overrides,
});

describe('StudentDashboardPage navigation portability (PRD 0064 Home)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useScreenSizeMock.mockReturnValue({ isMobile: false, isStudentDesktop: true, width: 1280, height: 800 });
        useResolvedStudentShellDataMock.mockReturnValue(makeShellData());
        getStudentResultsMock.mockResolvedValue([]);
        useStudentAgendaMock.mockReturnValue({
            capability: { agendaAvailable: false, remindersEnabled: false },
            capabilityChecked: true,
            agenda: {
                studentId: 'student-123',
                events: [],
                occurrences: [],
                obligationReminders: [],
                reminderPreferences: {
                    enabled: false,
                    personalEventLeadMinutes: 15,
                    academicObligationLeadMinutes: 60,
                    updatedAtMs: 0,
                },
                version: 0,
                updatedAtMs: 0,
            },
            isLoading: false,
            error: null,
            accessRevoked: false,
            refresh: vi.fn(),
        });
    });

    it('routes the Academic Record CTA through useNavigation', async () => {
        render(<StudentDashboardPage />);

        const recordButtons = await screen.findAllByRole('button', { name: /Academic Record/i });
        fireEvent.click(recordButtons[0]);

        expect(navigateToMock).toHaveBeenCalledWith(
            'STUDENT_ACADEMIC_RECORD',
            undefined,
            expect.objectContaining({ reason: 'home_open_academic_record' }),
        );
    });

    it('routes the quiet caught-up Assigned Work CTA to Homework', async () => {
        render(<StudentDashboardPage />);

        fireEvent.click(await screen.findByRole('button', { name: /View Homework/i }));

        expect(navigateToMock).toHaveBeenCalledWith(
            'STUDENT_HOMEWORK',
            undefined,
            expect.objectContaining({ reason: 'home_assigned_work_filter' }),
        );
    });

    it('routes live session join through setPlayerData before STUDENT_WAITING', async () => {
        useResolvedStudentShellDataMock.mockReturnValue(
            makeShellData({
                classLiveSessions: [
                    {
                        code: 'LIVE42',
                        title: 'IELTS Reading Live',
                        classId: 'cls-1',
                        className: 'IELTS 7A',
                        createdAt: Date.now(),
                    },
                ],
            }),
        );

        render(<StudentDashboardPage />);

        fireEvent.click(await screen.findByTestId('home-attention-item-0'));

        await waitFor(() => {
            expect(setPlayerDataMock).toHaveBeenCalledWith('student-123', 'Test Student', 'LIVE42');
            expect(navigateToMock).toHaveBeenCalledWith(
                'STUDENT_WAITING',
                { gameSessionId: 'LIVE42' },
                expect.objectContaining({ reason: 'home_attention_live_join' }),
            );
        });
    });

    it('orders mobile situational Home Today-first when caught up and Attention-first when live', async () => {
        useScreenSizeMock.mockReturnValue({ isMobile: true, isStudentDesktop: false, width: 375, height: 812 });

        const { rerender } = render(<StudentDashboardPage />);
        expect(screen.getByTestId('home-mobile-situational-stack')).toHaveAttribute('data-order', 'today-first');

        useResolvedStudentShellDataMock.mockReturnValue(
            makeShellData({
                classLiveSessions: [
                    { code: 'LIVE99', title: 'Listening Live', classId: 'cls-1', className: 'IELTS', createdAt: Date.now() },
                ],
            }),
        );
        rerender(<StudentDashboardPage />);
        expect(screen.getByTestId('home-mobile-situational-stack')).toHaveAttribute('data-order', 'attention-first');
    });

    it('gates Home + Study quick-add on agendaAvailable and renders personal occurrences when enabled (HM-2, PR-4)', async () => {
        const { unmount } = render(<StudentDashboardPage />);
        expect(screen.queryByTestId('home-agenda-quick-add-btn')).not.toBeInTheDocument();
        unmount();

        const todayVn = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
        useStudentAgendaMock.mockReturnValue({
            capability: { agendaAvailable: true, remindersEnabled: true },
            capabilityChecked: true,
            agenda: {
                studentId: 'student-123',
                events: [
                    {
                        eventId: 'evt-home-1',
                        studentId: 'student-123',
                        title: 'Independent Listening practice',
                        eventType: 'study',
                        timeZone: 'Asia/Ho_Chi_Minh',
                        localDate: todayVn,
                        startMinute: 960,
                        durationMinutes: 30,
                        recurrence: { frequency: 'none' },
                        reminderLeadMinutes: 15,
                        canceled: false,
                        createdAtMs: 1,
                        updatedAtMs: 1,
                    },
                ],
                occurrences: [
                    {
                        occurrenceId: `evt-home-1__${todayVn}`,
                        eventId: 'evt-home-1',
                        studentId: 'student-123',
                        occurrenceIndex: 0,
                        title: 'Independent Listening practice',
                        eventType: 'study',
                        timeZone: 'Asia/Ho_Chi_Minh',
                        localDate: todayVn,
                        startMinute: 960,
                        durationMinutes: 30,
                        startAtMs: Date.now() + 3600_000,
                        endAtMs: Date.now() + 5400_000,
                        status: 'planned',
                        reminderLeadMinutes: 15,
                        canceled: false,
                        createdAtMs: 1,
                        updatedAtMs: 1,
                    },
                ],
                obligationReminders: [],
                reminderPreferences: {
                    enabled: true,
                    personalEventLeadMinutes: 15,
                    academicObligationLeadMinutes: 60,
                    updatedAtMs: 1,
                },
                version: 1,
                updatedAtMs: 1,
            },
            isLoading: false,
            error: null,
            accessRevoked: false,
            refresh: vi.fn(),
        });

        render(<StudentDashboardPage />);
        expect(screen.getByText('Independent Listening practice')).toBeInTheDocument();
        const addBtn = screen.getByTestId('home-agenda-quick-add-btn');
        fireEvent.click(addBtn);
        expect(screen.getByTestId('personal-event-form-sheet')).toBeInTheDocument();
    });
});
