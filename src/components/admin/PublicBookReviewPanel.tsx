import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconCheck, IconRefresh } from '@tabler/icons-react';
import {
    approvePublicBook,
    listPublicBookReviewQueue,
    PublicBookReadinessRefreshError,
    rejectPublicBookReview,
    returnPublicBookToPrivate,
    type MaterialBookListRow,
    type MaterialBooksRepository,
} from '../../services/materialCatalog/materialBooks.service';
import type { MaterialBookValidationContext } from '../../services/materialCatalog/bookValidation.service';
import { logAuditEvent } from '../../services/auditService';
import { useSecureService } from '../../hooks/useSecureService';
import { ROUTES } from '../../constants/routes';
import type { UserProfile } from '../../types/user.types';
import {
    AdminContextualInspector,
    AdminLedgerTable,
    AdminStateBlock,
    AdminStatusPill,
    type AdminStatusTone,
} from './shell';
import { toast } from '../modern/ToastNotification';
import './admin-warm-matte.css';

export type PublicBookReviewDecision = 'approve' | 'reject' | 'returnPrivate';

export interface PublicBookReviewPanelProps {
    readonly context: MaterialBookValidationContext;
    readonly repository: MaterialBooksRepository;
    readonly usersById?: ReadonlyMap<string, UserProfile>;
    readonly inspectBookId?: string | null;
    readonly onInspectBookChange?: (bookId: string | null) => void;
    readonly onQueueCountChange?: (count: number) => void;
    readonly onTrackAction?: (actionName: string, metadata?: Record<string, unknown>) => void;
}

const ICT_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
});

function formatIctIso(value?: string): string {
    if (!value) return 'Unknown';
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) return value;
    return `${ICT_DATETIME_FORMATTER.format(new Date(parsed))} ICT`;
}

function getReviewStatusTone(visibility: MaterialBookListRow['visibility']): AdminStatusTone {
    switch (visibility) {
        case 'public-library-pending-review':
            return 'warning';
        case 'public-library-published':
            return 'healthy';
        case 'public-library-rejected':
            return 'danger';
        default:
            return 'neutral';
    }
}

function formatReviewVisibility(visibility: MaterialBookListRow['visibility']): string {
    switch (visibility) {
        case 'public-library-pending-review':
            return 'Pending review';
        case 'public-library-published':
            return 'Published';
        case 'public-library-rejected':
            return 'Rejected';
        case 'private':
        default:
            return 'Private';
    }
}

export const PublicBookReviewPanel: React.FC<PublicBookReviewPanelProps> = ({
    context,
    repository,
    usersById,
    inspectBookId,
    onInspectBookChange,
    onQueueCountChange,
    onTrackAction,
}) => {
    const navigate = useNavigate();
    const { authContext } = useSecureService();
    const decisionSelectId = useId();
    const reasonInputId = useId();

    const [rows, setRows] = useState<readonly MaterialBookListRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
    const [decision, setDecision] = useState<PublicBookReviewDecision>('approve');
    const [reason, setReason] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [refreshingReadiness, setRefreshingReadiness] = useState(false);

    const activeSelectedId = inspectBookId !== undefined ? inspectBookId : internalSelectedId;

    const selectBook = useCallback(
        (bookId: string | null) => {
            if (onInspectBookChange) {
                onInspectBookChange(bookId);
            } else {
                setInternalSelectedId(bookId);
            }
            setDecision('approve');
            setReason('');
        },
        [onInspectBookChange]
    );

    const loadQueue = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const queue = await listPublicBookReviewQueue({ repository });
            setRows(queue);
            onQueueCountChange?.(queue.length);
        } catch (err) {
            const message =
                err instanceof Error ? err.message : 'Failed to load public book review queue.';
            setError(message);
        } finally {
            setLoading(false);
        }
    }, [onQueueCountChange, repository]);

    useEffect(() => {
        void loadQueue();
    }, [loadQueue]);

    const selectedRow = useMemo(() => {
        if (!activeSelectedId) return null;
        return rows.find((row) => row.bookId === activeSelectedId || row.id === activeSelectedId) ?? null;
    }, [activeSelectedId, rows]);

    const resolveTeacherName = useCallback(
        (ownerId: string): string => {
            if (!ownerId) return 'Unknown teacher';
            const user = usersById?.get(ownerId);
            if (!user) return ownerId;
            return user.displayName?.trim() || user.email?.trim() || ownerId;
        },
        [usersById]
    );

    const handleRefreshReadiness = useCallback(async () => {
        if (!selectedRow) return;
        if (!repository.refreshPublicReadiness) {
            toast.info('Public Library readiness refresh is not configured in this environment.');
            return;
        }
        setRefreshingReadiness(true);
        try {
            await repository.refreshPublicReadiness(selectedRow.bookId);
            onTrackAction?.('refreshPublicBookReadiness', { bookId: selectedRow.bookId });
            toast.success('Public Library readiness refreshed.');
            await loadQueue();
        } catch (err) {
            const message =
                err instanceof Error ? err.message : 'Could not refresh Public Library readiness.';
            toast.error(message);
        } finally {
            setRefreshingReadiness(false);
        }
    }, [loadQueue, onTrackAction, repository, selectedRow]);

    const handleSubmitDecision = useCallback(async () => {
        if (!selectedRow) return;
        const trimmedReason = reason.trim();
        if (!trimmedReason) {
            toast.error('Please enter a review reason before submitting.');
            return;
        }

        setSubmitting(true);
        try {
            if (decision === 'approve') {
                await approvePublicBook(selectedRow.bookId, repository, context, {
                    reason: trimmedReason,
                });
                onTrackAction?.('approvePublicBookReview', { bookId: selectedRow.bookId });
                logAuditEvent(
                    {
                        action: 'STATUS_CHANGE',
                        target: 'public_book_review',
                        targetId: selectedRow.bookId,
                        details: {
                            decision: 'approve',
                            reason: trimmedReason,
                            ownerId: selectedRow.ownerId,
                        },
                    },
                    authContext
                );
                toast.success(`Approved "${selectedRow.title}" for the Public Library.`);
            } else if (decision === 'reject') {
                await rejectPublicBookReview(selectedRow.bookId, trimmedReason, repository, context);
                onTrackAction?.('rejectPublicBookReview', { bookId: selectedRow.bookId });
                logAuditEvent(
                    {
                        action: 'STATUS_CHANGE',
                        target: 'public_book_review',
                        targetId: selectedRow.bookId,
                        details: {
                            decision: 'reject',
                            reason: trimmedReason,
                            ownerId: selectedRow.ownerId,
                        },
                    },
                    authContext
                );
                toast.success(`Rejected "${selectedRow.title}".`);
            } else {
                await returnPublicBookToPrivate(
                    selectedRow.bookId,
                    trimmedReason,
                    repository,
                    context
                );
                onTrackAction?.('returnPublicBookToPrivate', { bookId: selectedRow.bookId });
                logAuditEvent(
                    {
                        action: 'STATUS_CHANGE',
                        target: 'public_book_review',
                        targetId: selectedRow.bookId,
                        details: {
                            decision: 'returnPrivate',
                            reason: trimmedReason,
                            ownerId: selectedRow.ownerId,
                        },
                    },
                    authContext
                );
                toast.success(`Returned "${selectedRow.title}" to private visibility.`);
            }

            selectBook(null);
            await loadQueue();
        } catch (err) {
            if (err instanceof PublicBookReadinessRefreshError) {
                logAuditEvent(
                    {
                        action: 'STATUS_CHANGE',
                        target: 'public_book_review',
                        targetId: selectedRow.bookId,
                        details: {
                            decision: 'approve',
                            readinessRefreshFailed: true,
                            reason: trimmedReason,
                        },
                    },
                    authContext
                );
                toast.warning(err.message);
                await loadQueue();
            } else {
                const message =
                    err instanceof Error ? err.message : 'Public Book review action failed.';
                toast.error(message);
            }
        } finally {
            setSubmitting(false);
        }
    }, [
        authContext,
        context,
        decision,
        loadQueue,
        onTrackAction,
        reason,
        repository,
        selectBook,
        selectedRow,
    ]);

    return (
        <div className="admin-wm-stack">
            <div className="admin-wm-group admin-wm-group--between">
                <span className="admin-wm-muted admin-tabular-nums">
                    {rows.length} pending review {rows.length === 1 ? 'book' : 'books'}
                </span>
                <button
                    type="button"
                    className="admin-wm-btn admin-wm-btn--sm"
                    onClick={() => void loadQueue()}
                    disabled={loading}
                >
                    <IconRefresh size={15} stroke={1.8} aria-hidden="true" />
                    <span>Refresh queue</span>
                </button>
            </div>

            {error ? (
                <AdminStateBlock
                    variant="error"
                    title={error}
                    actionLabel="Retry"
                    onRetry={() => void loadQueue()}
                />
            ) : loading ? (
                <AdminStateBlock variant="loading" title="Loading public book review queue..." />
            ) : rows.length === 0 ? (
                <AdminStateBlock variant="empty" title="No public book reviews pending." />
            ) : (
                <AdminLedgerTable label="Public book review queue">
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">Book</th>
                                <th scope="col">Teacher</th>
                                <th scope="col">Status</th>
                                <th scope="col">Updated (ICT)</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => {
                                const isSelected =
                                    selectedRow?.bookId === row.bookId ||
                                    selectedRow?.id === row.id;
                                return (
                                    <tr
                                        key={row.bookId}
                                        tabIndex={0}
                                        aria-selected={isSelected}
                                        onClick={() => selectBook(row.bookId)}
                                        onKeyDown={(event) => {
                                            if (event.key === 'Enter' || event.key === ' ') {
                                                event.preventDefault();
                                                selectBook(row.bookId);
                                            }
                                        }}
                                        style={{
                                            cursor: 'pointer',
                                            background: isSelected
                                                ? 'var(--admin-accent-soft)'
                                                : undefined,
                                        }}
                                    >
                                        <td>
                                            <div style={{ fontWeight: 600 }}>{row.title}</div>
                                            {row.subtitle && (
                                                <div className="admin-wm-dim">{row.subtitle}</div>
                                            )}
                                        </td>
                                        <td>{resolveTeacherName(row.ownerId)}</td>
                                        <td>
                                            <AdminStatusPill
                                                tone={getReviewStatusTone(row.visibility)}
                                                label={formatReviewVisibility(row.visibility)}
                                            />
                                        </td>
                                        <td className="admin-tabular-nums">
                                            {formatIctIso(row.updatedAt)}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </AdminLedgerTable>
            )}

            <AdminContextualInspector
                open={Boolean(selectedRow)}
                title={selectedRow?.title ?? 'Book review'}
                subtitle={selectedRow ? `Book ID ${selectedRow.bookId}` : undefined}
                onClose={() => selectBook(null)}
                footer={
                    selectedRow ? (
                        <div className="admin-wm-group admin-wm-group--between">
                            <button
                                type="button"
                                className="admin-wm-btn"
                                onClick={() => void handleRefreshReadiness()}
                                disabled={refreshingReadiness || submitting}
                            >
                                <IconRefresh size={15} stroke={1.8} aria-hidden="true" />
                                <span>
                                    {refreshingReadiness ? 'Refreshing...' : 'Refresh readiness'}
                                </span>
                            </button>
                            <button
                                type="button"
                                className="admin-wm-btn admin-wm-btn--primary"
                                onClick={() => void handleSubmitDecision()}
                                disabled={submitting || !reason.trim()}
                            >
                                <IconCheck size={15} stroke={1.8} aria-hidden="true" />
                                <span>{submitting ? 'Submitting...' : 'Submit decision'}</span>
                            </button>
                        </div>
                    ) : undefined
                }
            >
                {selectedRow && (
                    <div className="admin-wm-stack">
                        <div className="admin-wm-group">
                            <AdminStatusPill
                                tone={getReviewStatusTone(selectedRow.visibility)}
                                label={formatReviewVisibility(selectedRow.visibility)}
                            />
                            <AdminStatusPill
                                tone={selectedRow.status === 'ready' ? 'healthy' : 'warning'}
                                label={selectedRow.status === 'ready' ? 'Ready' : selectedRow.status}
                            />
                        </div>

                        <dl className="admin-kv-grid">
                            <div>
                                <dt>Teacher</dt>
                                <dd>
                                    <button
                                        type="button"
                                        className="admin-entity-link"
                                        onClick={() =>
                                            navigate(
                                                `${ROUTES.ADMIN_PEOPLE}?inspect=${encodeURIComponent(
                                                    selectedRow.ownerId
                                                )}`
                                            )
                                        }
                                    >
                                        {resolveTeacherName(selectedRow.ownerId)}
                                    </button>
                                </dd>
                            </div>
                            <div>
                                <dt>Book Mode</dt>
                                <dd>{selectedRow.bookMode}</dd>
                            </div>
                            <div>
                                <dt>Authors</dt>
                                <dd>
                                    {selectedRow.authors.length > 0
                                        ? selectedRow.authors.join(', ')
                                        : 'Not listed'}
                                </dd>
                            </div>
                            <div>
                                <dt>Updated (ICT)</dt>
                                <dd className="admin-tabular-nums">
                                    {formatIctIso(selectedRow.updatedAt)}
                                </dd>
                            </div>
                            <div>
                                <dt>Test Types</dt>
                                <dd>
                                    {selectedRow.testTypes.length > 0
                                        ? selectedRow.testTypes.map((t) => t.shortLabel || t.label).join(', ')
                                        : 'None'}
                                </dd>
                            </div>
                            {selectedRow.hasBrokenRefs && (
                                <div>
                                    <dt>Integrity</dt>
                                    <dd>
                                        <AdminStatusPill
                                            tone="danger"
                                            label={`${selectedRow.brokenRefCount ?? 1} broken reference(s)`}
                                        />
                                    </dd>
                                </div>
                            )}
                        </dl>

                        <hr className="admin-wm-divider" />

                        <div className="admin-wm-field">
                            <label htmlFor={decisionSelectId} className="admin-wm-label">
                                Review Decision
                            </label>
                            <select
                                id={decisionSelectId}
                                className="admin-wm-select"
                                value={decision}
                                disabled={submitting}
                                onChange={(event) =>
                                    setDecision(event.currentTarget.value as PublicBookReviewDecision)
                                }
                            >
                                <option value="approve">Approve</option>
                                <option value="reject">Reject</option>
                                <option value="returnPrivate">Return to Private</option>
                            </select>
                        </div>

                        <div className="admin-wm-field">
                            <label htmlFor={reasonInputId} className="admin-wm-label">
                                Review Reason
                            </label>
                            <textarea
                                id={reasonInputId}
                                className="admin-wm-textarea"
                                rows={4}
                                value={reason}
                                disabled={submitting}
                                placeholder="Enter moderation notes for the teacher..."
                                onChange={(event) => setReason(event.currentTarget.value)}
                            />
                        </div>
                    </div>
                )}
            </AdminContextualInspector>
        </div>
    );
};

export default PublicBookReviewPanel;
