import { useCallback, useEffect, useRef, useState, type UIEvent } from 'react';
import { toast } from '../modern/ToastNotification';
import {
    IconArrowLeft,
    IconInfoCircle,
    IconCheck,
    IconAlertTriangle,
    IconX,
    IconChecklist,
    IconSettings,
    IconHistory,
    IconMessageCircle,
    IconClock,
    IconChevronRight,
} from '@tabler/icons-react';
import type { Notification } from '../../types/notification.types';
import { parseNotificationMetadata } from '../../services/notificationMetadata';
import type { NotificationDestinationResolution } from '../../services/notificationDestinationResolver';
import './NotificationPanel.css';

export type NotificationInboxFilter = 'all' | 'unread';

interface NotificationPanelProps {
    notifications: Notification[];
    title?: string;
    loading?: boolean;
    loadingMore?: boolean;
    error?: string;
    filterMode?: NotificationInboxFilter;
    onFilterChange?: (filter: NotificationInboxFilter) => void;
    onRetry?: () => void;
    onLoadMore?: () => void;
    onBack?: () => void;
    onMarkAsRead: (id: string) => void | Promise<void>;
    onMarkAllRead: () => void | Promise<void>;
    onOpenNotification?: (notification: Notification) => Promise<NotificationDestinationResolution>;
    onSeeAll?: () => void;
    onClose?: () => void;
    onOpenSettings?: () => void;
}

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';

export function formatNotificationTimestamp(createdAt: number): { short: string; full: string } {
    if (!Number.isFinite(createdAt)) {
        return { short: '—', full: '' };
    }
    const date = new Date(createdAt);
    if (Number.isNaN(date.getTime())) {
        return { short: '—', full: '' };
    }
    try {
        const short = new Intl.DateTimeFormat('en-GB', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            timeZone: VIETNAM_TIMEZONE,
        }).format(date);
        const full = `${new Intl.DateTimeFormat('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            timeZone: VIETNAM_TIMEZONE,
        }).format(date)} (GMT+7)`;
        return { short, full };
    } catch {
        const fallback = date.toLocaleString();
        return { short: fallback, full: fallback };
    }
}

const blockedMessage = (reason: Extract<NotificationDestinationResolution, { status: 'blocked' }>['reason']) => {
    switch (reason) {
        case 'stale-destination': return 'This notification is no longer available.';
        case 'unauthorized':
        case 'unauthenticated': return 'This notification is not available for the current account.';
        default: return 'This notification cannot be opened safely.';
    }
};

const NotificationItem = ({
    notification,
    onMarkAsRead,
    onOpenNotification,
    onBlocked,
    onClose,
}: {
    notification: Notification;
    onMarkAsRead: (id: string) => void | Promise<void>;
    onOpenNotification?: (notification: Notification) => Promise<NotificationDestinationResolution>;
    onBlocked: (reason: Extract<NotificationDestinationResolution, { status: 'blocked' }>['reason']) => void;
    onClose?: () => void;
}) => {
    const hasDestination = Boolean(notification.link)
        || parseNotificationMetadata(notification.metadata).kind === 'book';
    const timestamp = formatNotificationTimestamp(notification.createdAt);

    const getIcon = () => {
        switch (notification.type) {
            case 'success': return <IconCheck size={15} stroke={2} aria-hidden="true" />;
            case 'warning': return <IconAlertTriangle size={15} stroke={1.9} aria-hidden="true" />;
            case 'error': return <IconX size={15} stroke={2} aria-hidden="true" />;
            case 'feedback': return <IconMessageCircle size={15} stroke={1.9} aria-hidden="true" />;
            case 'homework_reminder': return <IconClock size={15} stroke={1.9} aria-hidden="true" />;
            case 'info': default: return <IconInfoCircle size={15} stroke={1.9} aria-hidden="true" />;
        }
    };

    const handleClick = async () => {
        if (!notification.read) {
            await onMarkAsRead(notification.id);
        }
        if (!hasDestination || !onOpenNotification) return;

        const resolution = await onOpenNotification(notification);
        if (resolution.status === 'blocked') {
            onBlocked(resolution.reason);
            return;
        }

        onClose?.();
    };

    return (
        <div
            onClick={() => { void handleClick(); }}
            onKeyDown={(event) => {
                if ((event.key !== 'Enter' && event.key !== ' ')) return;
                event.preventDefault();
                void handleClick();
            }}
            role="button"
            tabIndex={0}
            aria-label={`${hasDestination ? 'Open' : 'Read'} notification: ${notification.title}`}
            className={[
                'notification-item',
                notification.read ? '' : 'notification-item--unread',
                hasDestination ? 'notification-item--actionable' : '',
            ].filter(Boolean).join(' ')}
        >
            <div className={`notification-item-icon notification-item-icon--${notification.type || 'info'}`}>
                {getIcon()}
            </div>
            <div className="notification-item-body">
                <div className="notification-item-top">
                    <div className="notification-item-title">{notification.title}</div>
                    {!notification.read && <div className="notification-item-unread-dot" aria-hidden="true" />}
                </div>
                <div className="notification-item-message">{notification.message}</div>
                <div className="notification-item-meta">
                    <time
                        className="notification-item-time"
                        dateTime={Number.isFinite(notification.createdAt) ? new Date(notification.createdAt).toISOString() : undefined}
                        title={timestamp.full || undefined}
                    >
                        {timestamp.short}
                    </time>
                    {hasDestination && (
                        <span className="notification-item-chevron" aria-hidden="true">
                            <IconChevronRight size={13} stroke={2} />
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
};

export function NotificationPanel({
    notifications,
    title = 'Notifications',
    loading = false,
    loadingMore,
    error,
    filterMode,
    onFilterChange,
    onRetry,
    onLoadMore,
    onBack,
    onMarkAsRead,
    onMarkAllRead,
    onOpenNotification,
    onSeeAll,
    onClose,
    onOpenSettings,
}: NotificationPanelProps) {
    const [localFilter, setLocalFilter] = useState<NotificationInboxFilter>('all');
    const activeFilter = filterMode ?? localFilter;
    const setFilter = (next: NotificationInboxFilter) => {
        if (onFilterChange) {
            onFilterChange(next);
        } else {
            setLocalFilter(next);
        }
    };

    const unreadCount = notifications.filter(n => !n.read).length;
    const displayList = activeFilter === 'unread'
        ? notifications.filter(n => !n.read)
        : notifications;
    const isUnreadEmpty = activeFilter === 'unread' && notifications.length > 0 && displayList.length === 0;
    const shouldAutoFetchUnread = isUnreadEmpty && Boolean(onLoadMore) && !error;
    const isFetchingMore = loadingMore ?? (loading && (displayList.length > 0 || isUnreadEmpty) && Boolean(onLoadMore));
    const isInitialLoading = loading && !isFetchingMore;
    const canAutoLoadMore = Boolean(onLoadMore) && displayList.length > 0 && !error;
    const hasFooterActions = Boolean(onSeeAll || onBack || onClose);

    const listRef = useRef<HTMLDivElement>(null);
    const sentinelRef = useRef<HTMLDivElement>(null);
    const onLoadMoreRef = useRef(onLoadMore);
    onLoadMoreRef.current = onLoadMore;
    const loadingRef = useRef(loading);
    loadingRef.current = loading;
    const requestedLoadCountRef = useRef<number | null>(null);
    const prevLoadingRef = useRef(loading);

    useEffect(() => {
        requestedLoadCountRef.current = null;
    }, [notifications.length, title, activeFilter]);

    useEffect(() => {
        if (prevLoadingRef.current && !loading) {
            requestedLoadCountRef.current = null;
        }
        prevLoadingRef.current = loading;
    }, [loading]);

    const triggerLoadMore = useCallback(() => {
        const loadMore = onLoadMoreRef.current;
        if (!loadMore || loadingRef.current) return;
        if (requestedLoadCountRef.current === notifications.length) return;
        requestedLoadCountRef.current = notifications.length;
        loadMore();
    }, [notifications.length]);

    useEffect(() => {
        if (!shouldAutoFetchUnread || loading) return;
        triggerLoadMore();
    }, [shouldAutoFetchUnread, loading, triggerLoadMore]);

    useEffect(() => {
        if (!canAutoLoadMore || typeof IntersectionObserver === 'undefined') return;
        const sentinel = sentinelRef.current;
        const root = listRef.current;
        if (!sentinel || !root) return;

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some(entry => entry.isIntersecting)) {
                    triggerLoadMore();
                }
            },
            {
                root,
                rootMargin: '0px 0px 72px 0px',
            },
        );

        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [canAutoLoadMore, triggerLoadMore]);

    const handleListScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
        if (!canAutoLoadMore) return;
        const target = event.currentTarget;
        if (target.scrollHeight <= target.clientHeight) return;
        const distanceFromBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
        if (distanceFromBottom <= 72) {
            triggerLoadMore();
        }
    }, [canAutoLoadMore, triggerLoadMore]);

    return (
        <div className="notification-panel-root">
            <div className="notification-panel-header">
                <div className="notification-panel-header-top">
                    <div className="notification-panel-header-main">
                        <div className="notification-panel-title">{title}</div>
                        {notifications.length > 0 && (
                            <div className="notification-panel-seg" role="tablist" aria-label="Filter notifications">
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeFilter === 'all'}
                                    className={`notification-panel-seg-btn ${activeFilter === 'all' ? 'is-active' : ''}`.trim()}
                                    onClick={() => setFilter('all')}
                                >
                                    All
                                </button>
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeFilter === 'unread'}
                                    className={`notification-panel-seg-btn ${activeFilter === 'unread' ? 'is-active' : ''}`.trim()}
                                    onClick={() => setFilter('unread')}
                                >
                                    <span>Unread</span>
                                    {unreadCount > 0 && (
                                        <span className="notification-panel-seg-count" aria-hidden="true">
                                            {unreadCount}
                                        </span>
                                    )}
                                </button>
                            </div>
                        )}
                    </div>
                    {(unreadCount > 0 || onOpenSettings) && (
                        <div className="notification-panel-actions">
                            {unreadCount > 0 && (
                                <span className="notification-panel-icon-wrap">
                                    <button
                                        type="button"
                                        className="notification-panel-mark-all"
                                        onClick={onMarkAllRead}
                                        aria-label="Mark displayed read"
                                    >
                                        <IconChecklist size={16} stroke={1.85} aria-hidden="true" />
                                    </button>
                                    <span
                                        className="notification-panel-tooltip notification-panel-tooltip--below-end"
                                        role="tooltip"
                                    >
                                        Mark displayed read
                                    </span>
                                </span>
                            )}
                            {onOpenSettings && (
                                <span className="notification-panel-icon-wrap">
                                    <button
                                        type="button"
                                        className="notification-panel-settings-btn"
                                        onClick={onOpenSettings}
                                        aria-label="Notification settings"
                                    >
                                        <IconSettings size={16} stroke={1.85} aria-hidden="true" />
                                    </button>
                                    <span
                                        className="notification-panel-tooltip notification-panel-tooltip--below-end"
                                        role="tooltip"
                                    >
                                        Notification settings
                                    </span>
                                </span>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {error && (
                <div role="alert" className="notification-panel-banner notification-panel-banner--error">
                    <span>{error}</span>
                    {onRetry && (
                        <button type="button" className="notification-panel-retry-btn" onClick={onRetry}>
                            Retry
                        </button>
                    )}
                </div>
            )}
            {isInitialLoading && (
                <div role="status" className="notification-panel-banner notification-panel-banner--loading">
                    Loading notification history…
                </div>
            )}

            <div
                ref={listRef}
                className="notification-panel-list"
                onScroll={handleListScroll}
            >
                {displayList.length === 0 && !loading && !shouldAutoFetchUnread && !error ? (
                    <div className="notification-panel-empty">
                        <div className="notification-panel-empty-icon" aria-hidden="true">
                            <IconCheck size={20} stroke={2} />
                        </div>
                        {isUnreadEmpty ? (
                            <>
                                <div className="notification-panel-empty-title">All caught up</div>
                                <div className="notification-panel-empty-text">No unread notifications right now.</div>
                                <button
                                    type="button"
                                    className="notification-panel-empty-action"
                                    onClick={() => setFilter('all')}
                                >
                                    Show all notifications
                                </button>
                            </>
                        ) : (
                            <div className="notification-panel-empty-text">No notifications yet</div>
                        )}
                    </div>
                ) : (
                    <div>
                        {displayList.map(notification => (
                            <NotificationItem
                                key={notification.id}
                                notification={notification}
                                onMarkAsRead={onMarkAsRead}
                                onOpenNotification={onOpenNotification}
                                onBlocked={(reason) => toast.warning(blockedMessage(reason))}
                                onClose={onClose}
                            />
                        ))}
                        {isFetchingMore && (
                            <div role="status" className="notification-panel-load-more-status">
                                <span className="notification-panel-spinner" aria-hidden="true" />
                                <span>Loading more…</span>
                            </div>
                        )}
                        {canAutoLoadMore && (
                            <div
                                ref={sentinelRef}
                                className="notification-panel-sentinel"
                                data-testid="notification-load-more-sentinel"
                                aria-hidden="true"
                            />
                        )}
                    </div>
                )}
            </div>

            {hasFooterActions && (
                <div className="notification-panel-footer">
                    <div className="notification-panel-footer-start">
                        {onSeeAll && (
                            <span className="notification-panel-icon-wrap">
                                <button
                                    type="button"
                                    className="notification-panel-footer-icon-btn notification-panel-footer-icon-btn--primary"
                                    disabled={loading}
                                    onClick={onSeeAll}
                                    aria-label="View notification history"
                                >
                                    <IconHistory size={16} stroke={1.85} aria-hidden="true" />
                                </button>
                                <span
                                    className="notification-panel-tooltip notification-panel-tooltip--above-start"
                                    role="tooltip"
                                >
                                    View notification history
                                </span>
                            </span>
                        )}
                        {onBack && (
                            <span className="notification-panel-icon-wrap">
                                <button
                                    type="button"
                                    className="notification-panel-footer-icon-btn notification-panel-footer-icon-btn--primary"
                                    onClick={onBack}
                                    aria-label="Back to latest notifications"
                                >
                                    <IconArrowLeft size={16} stroke={1.85} aria-hidden="true" />
                                </button>
                                <span
                                    className="notification-panel-tooltip notification-panel-tooltip--above-start"
                                    role="tooltip"
                                >
                                    Back to latest notifications
                                </span>
                            </span>
                        )}
                    </div>
                    {onClose && (
                        <span className="notification-panel-icon-wrap notification-panel-footer-end">
                            <button
                                type="button"
                                className="notification-panel-footer-icon-btn notification-panel-footer-icon-btn--quiet"
                                onClick={onClose}
                                aria-label="Close notifications"
                            >
                                <IconX size={16} stroke={1.9} aria-hidden="true" />
                            </button>
                            <span
                                className="notification-panel-tooltip notification-panel-tooltip--above-end"
                                role="tooltip"
                            >
                                Close notifications
                            </span>
                        </span>
                    )}
                </div>
            )}
        </div>
    );
}

export default NotificationPanel;
