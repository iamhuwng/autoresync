import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { NotificationBell } from './NotificationBell';
import * as notificationService from '../../services/notificationService';
import { toast } from '../modern/ToastNotification';
import { MemoryRouter } from 'react-router-dom';

function scrollNotificationListToBottom(container: HTMLElement) {
    const list = container.querySelector('.notification-panel-list') as HTMLDivElement;
    expect(list).toBeInTheDocument();
    Object.defineProperty(list, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(list, 'clientHeight', { value: 380, configurable: true });
    Object.defineProperty(list, 'scrollTop', { value: 600, configurable: true });
    fireEvent.scroll(list);
}

const { mockNavigateTo, mockResolveDestination } = vi.hoisted(() => ({
    mockNavigateTo: vi.fn(),
    mockResolveDestination: vi.fn(),
}));

// Mock dependencies
vi.mock('../../services/notificationService');
vi.mock('../../services/firebase', () => ({ auth: { currentUser: { displayName: 'Test Student' } } }));
vi.mock('../../services/sessionService', () => ({ sessionService: { setPlayerData: vi.fn() } }));
vi.mock('../../components/modern/ToastNotification', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../../hooks/useFeatureTracking', () => ({ useFeatureTracking: () => ({ trackAction: vi.fn() }) }));
vi.mock('./NotificationSettingsModal', () => ({ NotificationSettingsModal: () => null }));
vi.mock('../../services/notificationDestinationResolver', () => ({
    resolveNotificationDestination: mockResolveDestination,
}));
vi.mock('../../hooks/useNavigation', () => ({
    useNavigation: () => ({
        currentPath: '/lobby',
        navigateTo: mockNavigateTo,
    }),
}));

describe('NotificationBell', () => {
    const mockSubscribe = vi.fn();
    const mockMarkRead = vi.fn();
    const mockMarkAllRead = vi.fn();
    const renderBell = () => render(
        <MemoryRouter>
            <NotificationBell userId="user123" />
        </MemoryRouter>
    );

    beforeEach(() => {
        vi.clearAllMocks();
        mockMarkRead.mockResolvedValue({ success: true });
        mockMarkAllRead.mockResolvedValue({ success: true });
        mockResolveDestination.mockResolvedValue({
            status: 'allowed',
            destination: 'TEACHER_GRADING_DETAIL',
            params: { submissionId: '-submission-1' },
        });
        (notificationService.subscribeToNotifications as any).mockImplementation((userId: string, cb: any) => {
            mockSubscribe(userId, cb);
            return () => { }; // unsubscribe function
        });
        (notificationService.markNotificationAsRead as any).mockImplementation(mockMarkRead);
        (notificationService.markAllNotificationsAsRead as any).mockImplementation(mockMarkAllRead);
    });

    it.each(['student', 'teacher'] as const)('caps the %s bell at 30 via scroll auto-load and opens paged history beyond 30', async role => {
        const records = Array.from({ length: 45 }, (_, index) => ({ id: String(index), title: 'Notice ' + index, message: 'History', type: 'info', createdAt: 100 - index, read: false }));
        vi.mocked(notificationService.subscribeToNotifications).mockImplementation((_user, callback, limit = 10) => { callback(records.slice(0, limit + 1) as any); return () => {}; });
        vi.mocked(notificationService.getPaginatedUserNotifications).mockResolvedValueOnce({ notifications: records.slice(0, 20) as any, hasMore: true, cursor: { createdAt: 81, id: '19' } }).mockResolvedValueOnce({ notifications: records.slice(20, 40) as any, hasMore: true, cursor: { createdAt: 61, id: '39' } });
        const { container } = render(<MemoryRouter><NotificationBell userId="user123" role={role} /></MemoryRouter>);
        fireEvent.click(screen.getByLabelText('Notifications'));
        expect(screen.getAllByRole('button', { name: /^Read notification:/ })).toHaveLength(10);
        expect(screen.queryByRole('button', { name: /Load 10 more/i })).not.toBeInTheDocument();
        expect(screen.queryByText('GMT+7')).not.toBeInTheDocument();

        const headerTop = container.querySelector('.notification-panel-header-top') as HTMLElement;
        expect(within(headerTop).getByRole('tablist', { name: 'Filter notifications' })).toBeInTheDocument();

        scrollNotificationListToBottom(container);
        expect(screen.getAllByRole('button', { name: /^Read notification:/ })).toHaveLength(20);
        scrollNotificationListToBottom(container);
        expect(screen.getAllByRole('button', { name: /^Read notification:/ })).toHaveLength(30);
        expect(screen.queryByTestId('notification-load-more-sentinel')).not.toBeInTheDocument();
        expect(screen.getByRole('dialog', { name: 'Notifications' })).toHaveFocus();
        fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
        expect(screen.queryByRole('dialog', { name: 'Notifications' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByLabelText('Notifications'));
        fireEvent.click(screen.getByRole('button', { name: 'View notification history' }));
        await screen.findByText('Notification history');
        expect(screen.getAllByRole('button', { name: /^Read notification:/ })).toHaveLength(20);
        expect(screen.queryByRole('button', { name: /Load 20 more/i })).not.toBeInTheDocument();
        scrollNotificationListToBottom(container);
        await screen.findByText('Notice 39');
        expect(notificationService.getPaginatedUserNotifications).toHaveBeenLastCalledWith('user123', 20, { createdAt: 81, id: '19' });
        fireEvent.click(screen.getByRole('button', { name: 'Read notification: Notice 35' }));
        await waitFor(() => expect(mockMarkRead).toHaveBeenCalledWith('user123', '35'));
        fireEvent.click(screen.getByRole('button', { name: 'Mark displayed read' }));
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark displayed read' })).not.toBeInTheDocument());
        expect(screen.getByRole('dialog', { name: 'Notification history' })).toHaveFocus();
        fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
        expect(screen.queryByRole('dialog', { name: 'Notification history' })).not.toBeInTheDocument();
    });

    it('keeps the badge scoped to latest 10 when older unread notices expand to 20 and 30 via scroll auto-load', () => {
        const records = Array.from({ length: 31 }, (_, index) => ({ id: String(index), title: 'Notice ' + index, message: 'History', type: 'info', createdAt: 100 - index, read: index > 0 && index < 10 }));
        vi.mocked(notificationService.subscribeToNotifications).mockImplementation((_user, callback, limit = 10) => { callback(records.slice(0, limit + 1) as any); return () => {}; });
        const { container } = renderBell();
        const badge = () => screen.getByTitle('Unread among the latest 10 notifications');
        expect(badge()).toHaveTextContent('1');
        fireEvent.click(screen.getByLabelText('Notifications'));
        scrollNotificationListToBottom(container);
        expect(screen.getAllByRole('button', { name: /^Read notification:/ })).toHaveLength(20);
        expect(badge()).toHaveTextContent('1');
        scrollNotificationListToBottom(container);
        expect(screen.getAllByRole('button', { name: /^Read notification:/ })).toHaveLength(30);
        expect(badge()).toHaveTextContent('1');
    });

    it('renders bell icon', () => {
        renderBell();
        expect(screen.getByLabelText('Notifications')).toBeInTheDocument();
    });

    it('subscribes to notifications on mount', () => {
        renderBell();
        expect(mockSubscribe).toHaveBeenCalledWith('user123', expect.any(Function));
    });

    it('shows badge when unread notifications exist', () => {
        // Mock subscription callback to return unread notifications immediately
        (notificationService.subscribeToNotifications as any).mockImplementation((userId: string, cb: any) => {
            cb([
                { id: '1', read: false },
                { id: '2', read: false }
            ]);
            return () => { };
        });

        renderBell();
        // The unread badge wrapper should render the text content '2'
        expect(screen.getByText('2')).toBeInTheDocument();
    });

    it('opens panel on click', async () => {
        renderBell();
        const button = screen.getByLabelText('Notifications');
        fireEvent.click(button);
        // Expect empty panel content when no notifications are loaded.
        await waitFor(() => {
            expect(screen.getByText('No notifications yet')).toBeInTheDocument();
        });
    });

    it('passes explicit teacher role and opens the resolved destination', async () => {
        (notificationService.subscribeToNotifications as any).mockImplementation((_userId: string, cb: any) => {
            cb([{
                id: 'notification-1',
                type: 'info',
                title: 'New Writing Submission',
                message: 'Open grading',
                link: '/teacher/grading/writing/-submission-1',
                read: false,
                createdAt: 1,
            }]);
            return () => {};
        });

        render(
            <MemoryRouter>
                <NotificationBell userId="teacher-1" role="teacher" />
            </MemoryRouter>
        );
        fireEvent.click(screen.getByLabelText('Notifications'));
        fireEvent.click(await screen.findByRole('button', {
            name: 'Open notification: New Writing Submission',
        }));

        await waitFor(() => {
            expect(mockResolveDestination).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'notification-1' }),
                expect.objectContaining({
                    userId: 'teacher-1',
                    currentPath: '/lobby',
                    role: 'teacher',
                }),
            );
            expect(mockNavigateTo).toHaveBeenCalledWith(
                'TEACHER_GRADING_DETAIL',
                { submissionId: '-submission-1' },
                { reason: 'notification_open' },
            );
        });
    });

    it('keeps blocked destinations in place', async () => {
        mockResolveDestination.mockResolvedValue({
            status: 'blocked',
            reason: 'unauthorized',
        });
        (notificationService.subscribeToNotifications as any).mockImplementation((_userId: string, cb: any) => {
            cb([{
                id: 'notification-2',
                type: 'info',
                title: 'Book update',
                message: 'Unavailable fixture',
                metadata: {
                    schemaVersion: 1,
                    kind: 'book',
                    contextType: 'book',
                    contextId: 'book-1',
                    updateActionId: 'update-1',
                    checkpointAvailable: false,
                    deadlineClass: 'none',
                    actionClass: 'open',
                },
                read: false,
                createdAt: 1,
            }]);
            return () => {};
        });

        render(
            <MemoryRouter>
                <NotificationBell userId="student-1" role="student" />
            </MemoryRouter>
        );
        fireEvent.click(screen.getByLabelText('Notifications'));
        fireEvent.click(await screen.findByRole('button', {
            name: 'Open notification: Book update',
        }));

        await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('This notification is not available for the current account.'));
        expect(mockNavigateTo).not.toHaveBeenCalled();
    });

    it('percent-encodes literal %2E resultIds when navigating to RESULT_DETAIL', async () => {
        const encodedListeningId = 'listening_solo_student-1_cambridge18%2Ejson_1765000000000';
        mockResolveDestination.mockResolvedValue({
            status: 'allowed',
            destination: 'RESULT_DETAIL',
            params: { resultId: encodedListeningId },
        });
        (notificationService.subscribeToNotifications as any).mockImplementation((_userId: string, cb: any) => {
            cb([{
                id: 'ordinary_result_completed_1',
                type: 'success',
                title: 'Test Completed!',
                message: 'You completed "Cambridge 18 Listening". View your result.',
                link: `/result/${encodedListeningId}`,
                read: false,
                createdAt: 1,
            }]);
            return () => {};
        });

        render(
            <MemoryRouter>
                <NotificationBell userId="student-1" role="student" />
            </MemoryRouter>
        );
        fireEvent.click(screen.getByLabelText('Notifications'));
        fireEvent.click(await screen.findByRole('button', {
            name: 'Open notification: Test Completed!',
        }));

        await waitFor(() => {
            expect(mockNavigateTo).toHaveBeenCalledWith(
                'RESULT_DETAIL',
                { resultId: encodeURIComponent(encodedListeningId) },
                { reason: 'notification_open' },
            );
        });
    });

    it('supports Unread vs All triage, empty unread reset, and explicit Asia/Ho_Chi_Minh timestamps', async () => {
        // 2026-12-14T13:45:00Z === 2026-12-14 20:45 in Asia/Ho_Chi_Minh (GMT+7)
        const utcMs = Date.UTC(2026, 11, 14, 13, 45, 0);
        vi.mocked(notificationService.subscribeToNotifications).mockImplementation((_userId, cb) => {
            cb([
                {
                    id: 'u1',
                    type: 'homework_reminder',
                    title: 'Unread Reminder',
                    message: 'Due soon',
                    read: false,
                    createdAt: utcMs,
                },
                {
                    id: 'r1',
                    type: 'info',
                    title: 'Already Read Notice',
                    message: 'Old update',
                    read: true,
                    createdAt: utcMs - 3600_000,
                },
            ] as any);
            return () => {};
        });

        render(<MemoryRouter><NotificationBell userId="teacher-1" role="teacher" /></MemoryRouter>);
        fireEvent.click(screen.getByLabelText('Notifications'));

        expect(screen.getByText('Unread Reminder')).toBeInTheDocument();
        expect(screen.getByText('Already Read Notice')).toBeInTheDocument();
        expect(screen.getByText(/20:45/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('tab', { name: /Unread/i }));
        expect(screen.getByText('Unread Reminder')).toBeInTheDocument();
        expect(screen.queryByText('Already Read Notice')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Read notification: Unread Reminder' }));
        await waitFor(() => expect(screen.getByText('All caught up')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: 'Show all notifications' }));
        expect(screen.getByText('Already Read Notice')).toBeInTheDocument();
    });

    it('routes Settings click to onNavigateToSettings and closes the popover instead of opening legacy modal', () => {
        const onNavigateToSettings = vi.fn();
        render(
            <MemoryRouter>
                <NotificationBell
                    userId="teacher-1"
                    role="teacher"
                    onNavigateToSettings={onNavigateToSettings}
                />
            </MemoryRouter>,
        );

        fireEvent.click(screen.getByLabelText('Notifications'));
        fireEvent.click(screen.getByRole('button', { name: 'Notification settings' }));

        expect(onNavigateToSettings).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog', { name: 'Notifications' })).not.toBeInTheDocument();
    });

    it('offers recoverable Retry on subscription error and resets state on userId switch', () => {
        let attempts = 0;
        vi.mocked(notificationService.subscribeToNotifications).mockImplementation((_userId, cb, _limit, onError) => {
            attempts += 1;
            if (attempts === 1) {
                onError?.(new Error('PERMISSION_DENIED'));
            } else {
                cb([{ id: 'ok-1', type: 'info', title: 'Recovered Notice', message: 'Back online', read: false, createdAt: 1000 }] as any);
            }
            return () => {};
        });

        const { rerender } = render(
            <MemoryRouter>
                <NotificationBell userId="teacher-1" role="teacher" />
            </MemoryRouter>,
        );

        fireEvent.click(screen.getByLabelText('Notifications'));
        expect(screen.getByRole('alert')).toHaveTextContent('Could not load notifications.');
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        expect(screen.getByText('Recovered Notice')).toBeInTheDocument();

        rerender(
            <MemoryRouter>
                <NotificationBell userId="teacher-2" role="teacher" />
            </MemoryRouter>,
        );
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('renders single-line icon footer with tooltips and preserves NotificationBellHandle imperative API', async () => {
        const bellRef = { current: null as import('./NotificationBell').NotificationBellHandle | null };
        vi.mocked(notificationService.getPaginatedUserNotifications).mockResolvedValueOnce({
            notifications: [{ id: 'h1', type: 'info', title: 'Archived notice', message: 'Older', read: true, createdAt: 100 }] as any,
            hasMore: false,
            cursor: undefined,
        });

        const { container } = render(
            <MemoryRouter>
                <NotificationBell ref={bellRef} userId="teacher-1" role="teacher" />
            </MemoryRouter>,
        );

        expect(bellRef.current).not.toBeNull();
        fireEvent.click(screen.getByLabelText('Notifications'));

        const footer = container.querySelector('.notification-panel-footer') as HTMLElement;
        expect(footer).toBeInTheDocument();
        expect(within(footer).getByRole('button', { name: 'View notification history' })).toBeInTheDocument();
        expect(within(footer).getByRole('button', { name: 'Close notifications' })).toBeInTheDocument();
        expect(within(footer).getAllByRole('tooltip', { hidden: true }).map(el => el.textContent)).toEqual([
            'View notification history',
            'Close notifications',
        ]);

        fireEvent.click(within(footer).getByRole('button', { name: 'Close notifications' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        await act(async () => {
            bellRef.current!.openHistory();
        });
        await screen.findByText('Archived notice');
        const historyFooter = container.querySelector('.notification-panel-footer') as HTMLElement;
        expect(within(historyFooter).getByRole('button', { name: 'Back to latest notifications' })).toBeInTheDocument();
        expect(within(historyFooter).getAllByRole('tooltip', { hidden: true }).map(el => el.textContent)).toEqual([
            'Back to latest notifications',
            'Close notifications',
        ]);
    });
});
