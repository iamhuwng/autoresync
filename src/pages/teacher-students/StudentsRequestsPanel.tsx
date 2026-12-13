import React, { useMemo } from 'react';
import { IconRefresh } from '@tabler/icons-react';
import { TeacherStateBlock } from '../../components/teacher-ui';
import type { AssignmentRequest } from '../../types/assignment.types';
import type { UserProfile } from '../../services/userService';
import { formatShortDate } from './studentPresentation';

export interface StudentsRequestsPanelProps {
    readonly requests: AssignmentRequest[];
    readonly studentsByEmail: Map<string, UserProfile>;
    readonly error: string | null;
    readonly syncing: boolean;
    readonly onSync: () => void;
    readonly onRetryRequests: () => void;
    readonly onOpenRequestModal: (prefillEmail?: string) => void;
    readonly onViewApprovedStudent: (student: UserProfile) => void;
}

const STATUS_LABELS: Record<AssignmentRequest['status'], string> = {
    pending: 'Pending',
    approved: 'Approved',
    denied: 'Denied',
    expired: 'Expired',
};

export const StudentsRequestsPanel: React.FC<StudentsRequestsPanelProps> = ({
    requests,
    studentsByEmail,
    error,
    syncing,
    onSync,
    onRetryRequests,
    onOpenRequestModal,
    onViewApprovedStudent,
}) => {
    const { pending, history } = useMemo(() => {
        const nextPending: AssignmentRequest[] = [];
        const nextHistory: AssignmentRequest[] = [];
        requests.forEach((req) => {
            if (req.status === 'pending') {
                nextPending.push(req);
            } else {
                nextHistory.push(req);
            }
        });
        return { pending: nextPending, history: nextHistory };
    }, [requests]);

    return (
        <section className="ts-requests-panel" aria-label="My Requests">
            <div className="ts-requests-head">
                <div className="ts-requests-head__copy">
                    <h2>My Requests</h2>
                    <span className="ts-count-pill">
                        {pending.length} pending
                    </span>
                </div>
                <button
                    type="button"
                    className="ts-tool-btn"
                    onClick={onSync}
                    disabled={syncing}
                >
                    <IconRefresh
                        size={14}
                        stroke={1.8}
                        aria-hidden="true"
                        className={syncing ? 'ts-spin' : undefined}
                    />
                    <span>{syncing ? 'Syncing...' : 'Sync'}</span>
                </button>
            </div>

            {error && (
                <div className="ts-recovery-stack">
                    <TeacherStateBlock
                        variant="error"
                        title={error}
                        actionLabel="Retry requests"
                        onAction={onRetryRequests}
                        compact
                    />
                </div>
            )}

            {requests.length === 0 ? (
                error ? null : (
                    <TeacherStateBlock
                        variant="empty"
                        title="No student requests yet"
                        detail="Request access to an existing student by email to add them to your roster."
                        actionLabel="Request Student"
                        onAction={() => onOpenRequestModal()}
                    />
                )
            ) : (
                <div className="ts-requests-sections">
                    {pending.length > 0 && (
                        <div className="ts-request-section">
                            <h3 className="ts-request-section__title">
                                Pending <span className="ts-count-pill">{pending.length}</span>
                            </h3>
                            <div className="ts-request-list">
                                {pending.map((request) => (
                                    <article key={request.id} className="ts-request-row">
                                        <div className="ts-request-row__student">
                                            <strong>{request.studentEmail}</strong>
                                            <small>Requested {formatShortDate(request.requestedAt)}</small>
                                        </div>
                                        <div className="ts-request-row__detail">
                                            <span>Awaiting administrator approval</span>
                                        </div>
                                        <span className="ts-request-status ts-request-status--pending">
                                            {STATUS_LABELS[request.status]}
                                        </span>
                                        <div className="ts-request-row__actions">
                                            <span className="ts-request-caption">Open</span>
                                        </div>
                                    </article>
                                ))}
                            </div>
                        </div>
                    )}

                    {history.length > 0 && (
                        <div className="ts-request-section">
                            <h3 className="ts-request-section__title">History</h3>
                            <div className="ts-request-list">
                                {history.map((request) => {
                                    const matchedStudent = request.status === 'approved'
                                        ? studentsByEmail.get(request.studentEmail.trim().toLowerCase())
                                        : undefined;
                                    const canRetry = request.status === 'denied' || request.status === 'expired';

                                    return (
                                        <article key={request.id} className="ts-request-row">
                                            <div className="ts-request-row__student">
                                                <strong>{request.studentEmail}</strong>
                                                <small>
                                                    Requested {formatShortDate(request.requestedAt)}
                                                    {request.respondedAt
                                                        ? ` · Updated ${formatShortDate(request.respondedAt)}`
                                                        : ''}
                                                </small>
                                            </div>
                                            <div className="ts-request-row__detail">
                                                <span>
                                                    {request.denialReason
                                                        ? request.denialReason
                                                        : request.status === 'approved'
                                                            ? 'Student added to your oversight roster'
                                                            : request.status === 'expired'
                                                                ? 'Request expired before review'
                                                                : 'Request was not approved'}
                                                </span>
                                            </div>
                                            <span className={`ts-request-status ts-request-status--${request.status}`}>
                                                {STATUS_LABELS[request.status]}
                                            </span>
                                            <div className="ts-request-row__actions">
                                                {canRetry ? (
                                                    <button
                                                        type="button"
                                                        className="ts-request-action-btn is-retry"
                                                        onClick={() => onOpenRequestModal(request.studentEmail)}
                                                    >
                                                        Request again
                                                    </button>
                                                ) : matchedStudent ? (
                                                    <button
                                                        type="button"
                                                        className="ts-request-action-btn"
                                                        onClick={() => onViewApprovedStudent(matchedStudent)}
                                                    >
                                                        View student
                                                    </button>
                                                ) : (
                                                    <span className="ts-request-caption">Closed</span>
                                                )}
                                            </div>
                                        </article>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </section>
    );
};
