import React, { useCallback, useEffect, useState } from 'react';
import { get, ref } from 'firebase/database';
import { IconAlertTriangle, IconRotateClockwise, IconTrash } from '@tabler/icons-react';
import {
    AdminDangerConfirmDialog,
    AdminLedgerTable,
    AdminStateBlock,
    AdminStatusPill,
    type AdminStatusTone,
} from '../../components/admin/shell';
import { toast } from '../../components/modern/ToastNotification';
import { useAuth } from '../../hooks/useAuth';
import { useSecureService } from '../../hooks/useSecureService';
import {
    cancelDeletion,
    hardDelete,
    type DeletedUser,
} from '../../services/accountDeletionService';
import { logAuditEvent } from '../../services/auditService';
import { database } from '../../services/firebase';
import '../../styles/admin-workspace.css';
import '../../components/admin/admin-warm-matte.css';

export interface AdminDeletionsTabProps {
    readonly onPendingCountChange?: (count: number) => void;
}

const ICT_TIMEZONE = 'Asia/Ho_Chi_Minh';
const DAY_MS = 24 * 60 * 60 * 1000;

function formatIctTimestamp(value: number | undefined): string {
    if (!value || !Number.isFinite(value)) {
        return 'Unknown';
    }
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: ICT_TIMEZONE,
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(new Date(value));
}

function formatGraceCountdown(scheduledDeletionAt: number): string {
    const remainingMs = scheduledDeletionAt - Date.now();
    if (remainingMs <= 0) {
        return 'Grace period elapsed';
    }
    const days = Math.ceil(remainingMs / DAY_MS);
    return `${days} ${days === 1 ? 'day' : 'days'} remaining`;
}

function getStatusPillMeta(status: DeletedUser['status']): {
    tone: AdminStatusTone;
    label: string;
} {
    switch (status) {
        case 'pending':
            return { tone: 'warning', label: 'Pending' };
        case 'cancelled':
            return { tone: 'neutral', label: 'Cancelled' };
        case 'completed':
            return { tone: 'danger', label: 'Completed' };
        default:
            return { tone: 'neutral', label: String(status) };
    }
}

export const AdminDeletionsTab: React.FC<AdminDeletionsTabProps> = ({
    onPendingCountChange,
}) => {
    const { user } = useAuth();
    const { authContext } = useSecureService();

    const [rows, setRows] = useState<DeletedUser[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [selectedForPurge, setSelectedForPurge] = useState<DeletedUser | null>(null);
    const [actionBusy, setActionBusy] = useState(false);

    const loadDeletions = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const snapshot = await get(ref(database, 'deleted_users'));
            if (!snapshot.exists()) {
                setRows([]);
                onPendingCountChange?.(0);
                return;
            }
            const raw = snapshot.val() as Record<string, DeletedUser>;
            const list = Object.entries(raw || {})
                .map(([key, value]) => ({
                    ...value,
                    userId: value?.userId || key,
                }))
                .sort((a, b) => (b.requestedAt || 0) - (a.requestedAt || 0));

            setRows(list);
            onPendingCountChange?.(list.filter((row) => row.status === 'pending').length);
        } catch (err) {
            const message =
                err instanceof Error ? err.message : 'Could not load scheduled deletions.';
            setError(message);
        } finally {
            setLoading(false);
        }
    }, [onPendingCountChange]);

    useEffect(() => {
        void loadDeletions();
    }, [loadDeletions]);

    const handleCancelDeletion = async (record: DeletedUser) => {
        setActionBusy(true);
        try {
            await cancelDeletion(record.userId);
            logAuditEvent(
                {
                    action: 'UPDATE',
                    target: 'account_deletion',
                    targetId: record.userId,
                    details: { status: 'cancelled', email: record.email },
                },
                authContext
            );
            toast.success(`Cancelled scheduled deletion for ${record.email || record.userId}.`);
            await loadDeletions();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to cancel scheduled deletion.');
        } finally {
            setActionBusy(false);
        }
    };

    const handleConfirmHardDelete = async () => {
        if (!selectedForPurge) return;
        const adminId = user?.uid || authContext?.userId;
        if (!adminId) {
            toast.error('Administrator identity is required to execute RTDB hard delete.');
            return;
        }
        setActionBusy(true);
        try {
            await hardDelete(selectedForPurge.userId, adminId);
            logAuditEvent(
                {
                    action: 'DELETE',
                    target: 'account_deletion',
                    targetId: selectedForPurge.userId,
                    details: {
                        scope: 'client_rtdb',
                        email: selectedForPurge.email,
                    },
                },
                authContext
            );
            toast.success(
                `Executed RTDB hard delete for ${selectedForPurge.email || selectedForPurge.userId}.`
            );
            setSelectedForPurge(null);
            await loadDeletions();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to execute RTDB hard delete.');
        } finally {
            setActionBusy(false);
        }
    };

    const confirmationTarget = selectedForPurge
        ? selectedForPurge.email || selectedForPurge.userId
        : '';

    return (
        <section className="admin-wm-stack" aria-label="Scheduled account deletions">
            <div className="admin-wm-alert admin-wm-alert--warning" role="note">
                <div className="admin-wm-group" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                    <IconAlertTriangle
                        size={18}
                        stroke={1.85}
                        style={{ flexShrink: 0, marginTop: '2px' }}
                        aria-hidden="true"
                    />
                    <div>
                        <div className="admin-wm-alert-title">Client RTDB Purge Scope</div>
                        <span>
                            Client <code>accountDeletionService</code> removes RTDB{' '}
                            <code>users</code>, <code>test_results_by_student</code>,{' '}
                            <code>academic_records</code>, <code>user_badges</code>, and{' '}
                            <code>notifications</code>. Firebase Auth, Firestore homework/submissions,
                            and Cloudflare Worker Durable Objects remain outside client purge scope.
                        </span>
                    </div>
                </div>
            </div>

            {loading ? (
                <AdminStateBlock variant="loading" title="Loading deletion records" />
            ) : error ? (
                <AdminStateBlock
                    variant="error"
                    title="Could not load scheduled deletions"
                    detail={error}
                    onRetry={() => void loadDeletions()}
                />
            ) : rows.length === 0 ? (
                <AdminStateBlock
                    variant="empty"
                    title="No scheduled account deletions"
                    detail="Accounts placed into the 30-day grace period will appear here."
                />
            ) : (
                <AdminLedgerTable label="Scheduled account deletions">
                    <table>
                        <thead>
                            <tr>
                                <th>Account</th>
                                <th>Status</th>
                                <th>Requested (ICT)</th>
                                <th>Grace Period (ICT)</th>
                                <th>Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => {
                                const statusMeta = getStatusPillMeta(row.status);
                                const isPending = row.status === 'pending';
                                return (
                                    <tr key={row.userId}>
                                        <td>
                                            <div>{row.displayName || row.email || row.userId}</div>
                                            <div className="admin-wm-dim">
                                                {row.email || row.userId}
                                            </div>
                                        </td>
                                        <td>
                                            <AdminStatusPill
                                                tone={statusMeta.tone}
                                                label={statusMeta.label}
                                            />
                                        </td>
                                        <td className="admin-tabular-nums">
                                            {formatIctTimestamp(row.requestedAt)}
                                        </td>
                                        <td className="admin-tabular-nums">
                                            <div>{formatIctTimestamp(row.scheduledDeletionAt)}</div>
                                            {isPending && (
                                                <div className="admin-wm-dim">
                                                    {formatGraceCountdown(row.scheduledDeletionAt)}
                                                </div>
                                            )}
                                        </td>
                                        <td>
                                            {isPending ? (
                                                <div className="admin-wm-group" style={{ gap: '8px' }}>
                                                    <button
                                                        type="button"
                                                        className="admin-wm-btn admin-wm-btn--sm"
                                                        disabled={actionBusy}
                                                        onClick={() => void handleCancelDeletion(row)}
                                                    >
                                                        <IconRotateClockwise
                                                            size={14}
                                                            stroke={1.85}
                                                            aria-hidden="true"
                                                        />
                                                        <span>Cancel Deletion</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="admin-wm-btn admin-wm-btn--danger admin-wm-btn--sm"
                                                        disabled={actionBusy}
                                                        onClick={() => setSelectedForPurge(row)}
                                                    >
                                                        <IconTrash
                                                            size={14}
                                                            stroke={1.85}
                                                            aria-hidden="true"
                                                        />
                                                        <span>Execute RTDB Hard Delete</span>
                                                    </button>
                                                </div>
                                            ) : (
                                                <span className="admin-wm-dim">—</span>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </AdminLedgerTable>
            )}

            <AdminDangerConfirmDialog
                opened={Boolean(selectedForPurge)}
                onClose={() => setSelectedForPurge(null)}
                onConfirm={handleConfirmHardDelete}
                tier="high-impact"
                title="Execute RTDB Hard Delete"
                description="Permanently removes this user's RTDB profile, test results, academic records, badges, and notifications. This cannot be undone."
                impactItems={
                    selectedForPurge
                        ? [
                              {
                                  label: 'Account',
                                  value: selectedForPurge.email || selectedForPurge.userId,
                                  tone: 'danger',
                              },
                              {
                                  label: 'User UID',
                                  value: selectedForPurge.userId,
                              },
                              {
                                  label: 'Purge Scope',
                                  value: 'Client RTDB nodes only',
                                  tone: 'warning',
                              },
                          ]
                        : undefined
                }
                safetyNotice="Firebase Auth accounts, Firestore homework/submissions, and Worker Durable Objects are not deleted by this action."
                confirmationPhrase={selectedForPurge ? `DELETE ${confirmationTarget}` : undefined}
                confirmLabel="Execute RTDB Hard Delete"
                busy={actionBusy}
                busyMessage="Executing RTDB hard delete..."
            />
        </section>
    );
};
