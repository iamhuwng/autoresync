import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import NotificationPanel, { formatNotificationTimestamp } from './NotificationPanel';
import { toast } from '../modern/ToastNotification';
vi.mock('../modern/ToastNotification', () => ({ toast: { warning: vi.fn() } }));
import type { Notification } from '../../types/notification.types';

const OriginalIntersectionObserver = globalThis.IntersectionObserver;

const notification: Notification = {
    id: 'notification-1',
    type: 'info',
    title: 'Open book',
    message: 'A book changed',
    read: false,
    createdAt: Date.UTC(2026, 11, 14, 13, 45, 0),
    link: '/student/dashboard',
};

describe('NotificationPanel', () => {
    afterEach(() => {
        globalThis.IntersectionObserver = OriginalIntersectionObserver;
    });

    it('delegates legacy destination resolution before closing', async () => {
        const onMarkAsRead = vi.fn().mockResolvedValue(undefined);
        const onOpenNotification = vi.fn().mockResolvedValue({
            status: 'allowed' as const,
            destination: 'STUDENT_DASHBOARD' as const,
            params: {},
        });
        const onClose = vi.fn();

        render(
            <NotificationPanel
                notifications={[notification]}
                onMarkAsRead={onMarkAsRead}
                onMarkAllRead={vi.fn()}
                onOpenNotification={onOpenNotification}
                onClose={onClose}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Open notification: Open book' }));

        await waitFor(() => {
            expect(onMarkAsRead).toHaveBeenCalledWith('notification-1');
            expect(onOpenNotification).toHaveBeenCalledWith(notification);
            expect(onClose).toHaveBeenCalledTimes(1);
        });
    });

    it('keeps stale destinations open and announces the blocked result', async () => {
        const onClose = vi.fn();

        render(
            <NotificationPanel
                notifications={[notification]}
                onMarkAsRead={vi.fn()}
                onMarkAllRead={vi.fn()}
                onOpenNotification={vi.fn().mockResolvedValue({
                    status: 'blocked' as const,
                    reason: 'stale-destination' as const,
                })}
                onClose={onClose}
            />,
        );

        fireEvent.keyDown(screen.getByRole('button', { name: 'Open notification: Open book' }), { key: 'Enter' });

        await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('This notification is no longer available.'));
        expect(onClose).not.toHaveBeenCalled();
    });

    it('uses the parent-owned notification history action and renders single-line icon footer with tooltips', () => {
        const onSeeAll = vi.fn();
        const onClose = vi.fn();

        const { container } = render(
            <NotificationPanel
                notifications={[]}
                onMarkAsRead={vi.fn()}
                onMarkAllRead={vi.fn()}
                onSeeAll={onSeeAll}
                onClose={onClose}
            />,
        );

        const footer = container.querySelector('.notification-panel-footer') as HTMLElement;
        expect(footer).toBeInTheDocument();

        const historyBtn = within(footer).getByRole('button', { name: 'View notification history' });
        const closeBtn = within(footer).getByRole('button', { name: 'Close notifications' });
        expect(historyBtn).toHaveClass('notification-panel-footer-icon-btn');
        expect(closeBtn).toHaveClass('notification-panel-footer-icon-btn');
        expect(historyBtn.textContent).toBe('');
        expect(closeBtn.textContent).toBe('');

        const tooltips = within(footer).getAllByRole('tooltip', { hidden: true });
        expect(tooltips.map(el => el.textContent)).toEqual([
            'View notification history',
            'Close notifications',
        ]);

        fireEvent.click(historyBtn);
        expect(onSeeAll).toHaveBeenCalledTimes(1);

        fireEvent.click(closeBtn);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('renders Back to latest notifications icon button with tooltip in history mode', () => {
        const onBack = vi.fn();
        const onClose = vi.fn();

        const { container } = render(
            <NotificationPanel
                title="Notification history"
                notifications={[notification]}
                onMarkAsRead={vi.fn()}
                onMarkAllRead={vi.fn()}
                onBack={onBack}
                onClose={onClose}
            />,
        );

        const footer = container.querySelector('.notification-panel-footer') as HTMLElement;
        const backBtn = within(footer).getByRole('button', { name: 'Back to latest notifications' });
        expect(backBtn.textContent).toBe('');
        expect(within(footer).getAllByRole('tooltip', { hidden: true }).map(el => el.textContent)).toEqual([
            'Back to latest notifications',
            'Close notifications',
        ]);

        fireEvent.click(backBtn);
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('places All | Unread filter in the header row next to the title and omits GMT+7 triage badge', () => {
        const { container } = render(
            <NotificationPanel
                notifications={[notification]}
                onMarkAsRead={vi.fn()}
                onMarkAllRead={vi.fn()}
                onOpenSettings={vi.fn()}
            />,
        );

        const headerTop = container.querySelector('.notification-panel-header-top') as HTMLElement;
        expect(headerTop).toBeInTheDocument();
        expect(within(headerTop).getByText('Notifications')).toBeInTheDocument();
        expect(within(headerTop).getByRole('tablist', { name: 'Filter notifications' })).toBeInTheDocument();
        expect(within(headerTop).getByRole('button', { name: 'Mark displayed read' })).toBeInTheDocument();
        expect(within(headerTop).getByRole('button', { name: 'Notification settings' })).toBeInTheDocument();

        expect(container.querySelector('.notification-panel-triage')).not.toBeInTheDocument();
        expect(container.querySelector('.notification-panel-tz')).not.toBeInTheDocument();
        expect(screen.queryByText('GMT+7')).not.toBeInTheDocument();

        // Explicit Asia/Ho_Chi_Minh timestamp formatting remains intact (13:45 UTC === 20:45 GMT+7)
        expect(screen.getByText(/20:45/)).toBeInTheDocument();
        expect(formatNotificationTimestamp(notification.createdAt).short).toContain('20:45');
    });

    it('removes manual Load 10 more button and auto-loads when bottom sentinel intersects without duplicate calls', () => {
        const onLoadMore = vi.fn();
        let observerCallback: IntersectionObserverCallback | null = null;

        globalThis.IntersectionObserver = class MockIntersectionObserver {
            constructor(cb: IntersectionObserverCallback) {
                observerCallback = cb;
            }
            observe = vi.fn();
            disconnect = vi.fn();
            unobserve = vi.fn();
            takeRecords = vi.fn(() => []);
            root = null;
            rootMargin = '';
            thresholds = [];
        } as unknown as typeof IntersectionObserver;

        const { rerender } = render(
            <NotificationPanel
                notifications={[notification]}
                onMarkAsRead={vi.fn()}
                onMarkAllRead={vi.fn()}
                onLoadMore={onLoadMore}
            />,
        );

        expect(screen.queryByRole('button', { name: /Load 10 more|Load 20 more/i })).not.toBeInTheDocument();
        expect(screen.getByTestId('notification-load-more-sentinel')).toBeInTheDocument();
        expect(observerCallback).not.toBeNull();

        act(() => {
            observerCallback!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
        });
        expect(onLoadMore).toHaveBeenCalledTimes(1);

        // Duplicate intersection before count changes must not fire a concurrent duplicate call
        act(() => {
            observerCallback!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
        });
        expect(onLoadMore).toHaveBeenCalledTimes(1);

        // While loading is true, compact bottom loading cue shows and further intersections stay guarded
        rerender(
            <NotificationPanel
                notifications={[notification]}
                loading
                loadingMore
                onMarkAsRead={vi.fn()}
                onMarkAllRead={vi.fn()}
                onLoadMore={onLoadMore}
            />,
        );
        expect(screen.getByRole('status')).toHaveTextContent('Loading more…');
        act(() => {
            observerCallback!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
        });
        expect(onLoadMore).toHaveBeenCalledTimes(1);

        // Once more items arrive and loading finishes, sentinel can trigger the next page
        rerender(
            <NotificationPanel
                notifications={[notification, { ...notification, id: 'notification-2', title: 'Second notice' }]}
                loading={false}
                loadingMore={false}
                onMarkAsRead={vi.fn()}
                onMarkAllRead={vi.fn()}
                onLoadMore={onLoadMore}
            />,
        );
        expect(screen.queryByText('Loading more…')).not.toBeInTheDocument();
        act(() => {
            observerCallback!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
        });
        expect(onLoadMore).toHaveBeenCalledTimes(2);
    });

    it('auto-loads when scrolling near the bottom of the list and ignores mid-list scrolls', () => {
        const onLoadMore = vi.fn();
        const { container } = render(
            <NotificationPanel
                notifications={[notification]}
                onMarkAsRead={vi.fn()}
                onMarkAllRead={vi.fn()}
                onLoadMore={onLoadMore}
            />,
        );

        const list = container.querySelector('.notification-panel-list') as HTMLDivElement;
        Object.defineProperty(list, 'scrollHeight', { value: 900, configurable: true });
        Object.defineProperty(list, 'clientHeight', { value: 380, configurable: true });

        // Far from bottom (distance = 900 - 100 - 380 = 420 > 72)
        Object.defineProperty(list, 'scrollTop', { value: 100, configurable: true });
        fireEvent.scroll(list);
        expect(onLoadMore).not.toHaveBeenCalled();

        // Near bottom (distance = 900 - 480 - 380 = 40 <= 72)
        Object.defineProperty(list, 'scrollTop', { value: 480, configurable: true });
        fireEvent.scroll(list);
        expect(onLoadMore).toHaveBeenCalledTimes(1);
    });
});
