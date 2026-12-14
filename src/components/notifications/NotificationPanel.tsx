import { useState } from 'react';
import { toast } from '../modern/ToastNotification';
import {
    IconInfoCircle,
    IconCheck,
    IconAlertTriangle,
    IconX,
    IconChecklist,
    IconSettings,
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

    return (
        <div className="notification-panel-root">
            <div className="notification-panel-header">
                <div className="notification-panel-header-top">
                    <div className="notification-panel-title">{title}</div>
                    <div className="notification-panel-actions">
                        {unreadCount > 0 && (
                            <button
                                type="button"
                                className="notification-panel-mark-all"
                                onClick={onMarkAllRead}
                            >
                                <IconChecklist size={14} aria-hidden="true" />
                                <span>Mark displayed read</span>
                            </button>
                        )}
                        {onOpenSettings && (
                            <button
                                type="button"
                                className="notification-panel-settings-btn"
                                onClick={onOpenSettings}
                                aria-label="Notification settings"
                            >
                                <IconSettings size={16} stroke={1.85} aria-hidden="true" />
                            </button>
                        )}
                    </div>
                </div>

                {notifications.length > 0 && (
                    <div className="notification-panel-triage">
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
                        <span className="notification-panel-tz" aria-hidden="true">GMT+7</span>
                    </div>
                )}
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
            {loading && (
                <div role="status" className="notification-panel-banner notification-panel-banner--loading">
                    Loading notification history…
                </div>
            )}

            <div className="notification-panel-list">
                {displayList.length === 0 && !loading && !error ? (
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
                    </div>
                )}
            </div>

            <div className="notification-panel-footer">
                {onLoadMore && (
                    <button
                        type="button"
                        className="notification-panel-footer-btn"
                        disabled={loading}
                        onClick={onLoadMore}
                    >
                        {title === 'Notification history' ? 'Load 20 more' : 'Load 10 more'}
                    </button>
                )}
                {onSeeAll && (
                    <button
                        type="button"
                        className="notification-panel-footer-btn notification-panel-footer-btn--primary"
                        disabled={loading}
                        onClick={onSeeAll}
                    >
                        View notification history
                    </button>
                )}
                {onBack && (
                    <button
                        type="button"
                        className="notification-panel-footer-btn notification-panel-footer-btn--primary"
                        onClick={onBack}
                    >
                        Back to latest notifications
                    </button>
                )}
                {onClose && (
                    <button
                        type="button"
                        className="notification-panel-footer-btn notification-panel-footer-btn--quiet"
                        onClick={onClose}
                    >
                        Close notifications
                    </button>
                )}
            </div>
        </div>
    );
}

export default NotificationPanel;
