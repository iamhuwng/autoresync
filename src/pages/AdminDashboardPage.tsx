import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, ref } from 'firebase/database';
import {
    IconActivityHeartbeat,
    IconArrowRight,
    IconBroadcast,
    IconCheck,
    IconClipboardCheck,
    IconDatabase,
    IconEye,
    IconPlayerStop,
    IconRefresh,
    IconShieldExclamation,
    IconX,
} from '@tabler/icons-react';
import {
    AdminContextualInspector,
    AdminLedgerTable,
    AdminPageHeader,
    AdminRowActionMenu,
    AdminRowActions,
    AdminRowQuickButton,
    AdminStateBlock,
    AdminStatusPill,
    type AdminRowActionItem,
    type AdminStatusTone,
} from '../components/admin/shell';
import { toast } from '../components/modern/ToastNotification';
import { ROUTES } from '../constants/routes';
import { useOptionalAdminShell } from '../context/AdminShellContext';
import { useAuth } from '../hooks/useAuth';
import { useSecureService } from '../hooks/useSecureService';
import { cancelDeletion, type DeletedUser } from '../services/accountDeletionService';
import {
    approveStudentRequest,
    denyStudentRequest,
    getAllAssignmentRequests,
} from '../services/assignmentManager';
import { getRecentAuditLogs, logAuditEvent } from '../services/auditService';
import {
    approveCourseType,
    getPendingTypeRequests,
    rejectCourseType,
} from '../services/courseTypeService';
// @ts-ignore - sessionManager.js does not declare TypeScript types
import { endSession } from '../services/sessionManager.js';
import { database } from '../services/firebase';
import type { AssignmentRequest } from '../types/assignment.types';
import type { AuditLogEntry } from '../types/security.types';
import '../styles/admin-workspace.css';
import '../components/admin/admin-warm-matte.css';

type QueueCategory =
    | 'all'
    | 'book_review'
    | 'student_request'
    | 'course_type'
    | 'deletion'
    | 'visibility'
    | 'session';

interface ActionQueueItem {
    id: string;
    category: Exclude<QueueCategory, 'all'>;
    title: string;
    subtitle: string;
    timestamp: number;
    statusLabel: string;
    statusTone: AdminStatusTone;
    targetRoute: string;
    rawId: string;
    metadata: Record<string, string>;
}

interface DashboardCounts {
    bookReviews: number;
    studentRequests: number;
    courseTypeRequests: number;
    pendingDeletions: number;
    unresolvedVisibility: number;
    activeSessions: number;
    expiredUnclosedSessions: number;
}

const ICT_TIMEZONE = 'Asia/Ho_Chi_Minh';
const SESSION_STALE_THRESHOLD_MS = 6 * 60 * 60 * 1000;

const QUEUE_FILTERS: ReadonlyArray<{ id: QueueCategory; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'book_review', label: 'Book Reviews' },
    { id: 'student_request', label: 'Requests' },
    { id: 'course_type', label: 'Course Types' },
    { id: 'deletion', label: 'Deletions' },
    { id: 'visibility', label: 'Visibility' },
    { id: 'session', label: 'Sessions' },
];

function formatIctTimestamp(value: number | string | undefined | null): string {
    if (value === undefined || value === null || value === '') {
        return 'Unknown';
    }
    const date = typeof value === 'number' ? new Date(value) : new Date(value);
    if (Number.isNaN(date.getTime())) {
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
    }).format(date);
}

function resolvePipelineTone(state: string | undefined): AdminStatusTone {
    switch (state) {
        case 'healthy':
            return 'healthy';
        case 'degraded':
            return 'warning';
        case 'reporting_unavailable':
            return 'danger';
        case 'no_telemetry':
        default:
            return 'neutral';
    }
}

function normalizeTimestampMs(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === 'string') {
        const parsed = Date.parse(value);
        if (Number.isFinite(parsed)) {
            return parsed;
        }
    }
    return 0;
}

function isSessionExpiredUnclosed(session: Record<string, unknown>, now: number): boolean {
    const status = String(session.status ?? '').toLowerCase();
    if (status === 'completed' || status === 'ended' || status === 'closed' || status === 'archived') {
        return false;
    }
    const expiresAt = normalizeTimestampMs(session.expiresAt);
    if (expiresAt > 0 && expiresAt < now) {
        return true;
    }
    const lastActivity =
        normalizeTimestampMs(session.updatedAt) ||
        normalizeTimestampMs(session.startedAt) ||
        normalizeTimestampMs(session.createdAt);
    return lastActivity > 0 && now - lastActivity > SESSION_STALE_THRESHOLD_MS;
}

function isSessionLive(session: Record<string, unknown>): boolean {
    const status = String(session.status ?? '').toLowerCase();
    return status === 'active' || status === 'waiting' || status === 'in-progress' || status === 'in_progress';
}

export const AdminDashboardPage: React.FC = () => {
    const navigate = useNavigate();
    const adminShell = useOptionalAdminShell();
    const setShellBadges = adminShell?.setBadges;
    const { user } = useAuth();
    const { authContext } = useSecureService();

    const [loading, setLoading] = useState(true);
    const [lastUpdatedAt, setLastUpdatedAt] = useState<number>(Date.now());
    const [failedSources, setFailedSources] = useState<string[]>([]);
    const [queueItems, setQueueItems] = useState<ActionQueueItem[]>([]);
    const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
    const [activeFilter, setActiveFilter] = useState<QueueCategory>('all');
    const [selectedItem, setSelectedItem] = useState<ActionQueueItem | null>(null);
    const [triageBusy, setTriageBusy] = useState(false);
    const [counts, setCounts] = useState<DashboardCounts>({
        bookReviews: 0,
        studentRequests: 0,
        courseTypeRequests: 0,
        pendingDeletions: 0,
        unresolvedVisibility: 0,
        activeSessions: 0,
        expiredUnclosedSessions: 0,
    });

    const pipelineHealth = adminShell?.pipelineHealth ?? {
        state: 'no_telemetry' as const,
        label: 'No telemetry',
    };

    const loadDashboard = useCallback(async () => {
        setLoading(true);
        const now = Date.now();

        const sourceLabels = [
            'Student requests',
            'Course type requests',
            'Public book reviews',
            'Unresolved result visibility',
            'Scheduled deletions',
            'Live game sessions',
            'Recent audit activity',
        ];

        const settled = await Promise.allSettled([
            getAllAssignmentRequests(),
            getPendingTypeRequests(),
            get(ref(database, 'material_catalog/book_indexes/by_visibility/public-library-pending-review')),
            get(ref(database, 'reports/result_visibility/unresolved')),
            get(ref(database, 'deleted_users')),
            get(ref(database, 'game_sessions')),
            getRecentAuditLogs(8),
        ]);

        const nextFailed: string[] = [];
        const nextQueue: ActionQueueItem[] = [];
        const nextCounts: DashboardCounts = {
            bookReviews: 0,
            studentRequests: 0,
            courseTypeRequests: 0,
            pendingDeletions: 0,
            unresolvedVisibility: 0,
            activeSessions: 0,
            expiredUnclosedSessions: 0,
        };

        // 0: Student assignment requests
        if (settled[0].status === 'fulfilled') {
            const requests = (settled[0].value as AssignmentRequest[]).filter(
                (req) => req.status === 'pending'
            );
            nextCounts.studentRequests = requests.length;
            requests.forEach((req) => {
                nextQueue.push({
                    id: `student_request:${req.id}`,
                    category: 'student_request',
                    title: req.studentEmail || 'Student assignment request',
                    subtitle: `Requested by teacher ${req.teacherId}`,
                    timestamp: normalizeTimestampMs(req.requestedAt),
                    statusLabel: 'Pending request',
                    statusTone: 'warning',
                    targetRoute: `${ROUTES.ADMIN_PEOPLE}?tab=requests`,
                    rawId: req.id,
                    metadata: {
                        'Request ID': req.id,
                        'Student Email': req.studentEmail || 'Unknown',
                        'Teacher UID': req.teacherId,
                        'Submitted (ICT)': formatIctTimestamp(req.requestedAt),
                    },
                });
            });
        } else {
            nextFailed.push(sourceLabels[0]);
        }

        // 1: Course type requests
        if (settled[1].status === 'fulfilled') {
            const pendingTypes = settled[1].value.filter((item) => item.status === 'pending');
            nextCounts.courseTypeRequests = pendingTypes.length;
            pendingTypes.forEach((item) => {
                nextQueue.push({
                    id: `course_type:${item.id}`,
                    category: 'course_type',
                    title: item.name,
                    subtitle: `Course type requested by ${item.requestedBy}`,
                    timestamp: normalizeTimestampMs(item.requestedAt),
                    statusLabel: 'Pending taxonomy',
                    statusTone: 'info',
                    targetRoute: `${ROUTES.ADMIN_MATERIALS}?tab=taxonomy`,
                    rawId: item.id,
                    metadata: {
                        'Request ID': item.id,
                        'Proposed Name': item.name,
                        'Requested By': item.requestedBy,
                        'Requested (ICT)': formatIctTimestamp(item.requestedAt),
                    },
                });
            });
        } else {
            nextFailed.push(sourceLabels[1]);
        }

        // 2: Public book reviews
        if (settled[2].status === 'fulfilled') {
            const snap = settled[2].value;
            const raw = snap.exists() ? (snap.val() as Record<string, Record<string, unknown>>) : {};
            const entries = Object.entries(raw || {});
            nextCounts.bookReviews = entries.length;
            entries.forEach(([bookId, record]) => {
                const title = String(record?.title ?? record?.name ?? bookId);
                const owner = String(record?.ownerId ?? record?.createdBy ?? 'Unknown author');
                const ts = normalizeTimestampMs(record?.submittedAt ?? record?.updatedAt ?? record?.createdAt);
                nextQueue.push({
                    id: `book_review:${bookId}`,
                    category: 'book_review',
                    title,
                    subtitle: `Public book review · ${owner}`,
                    timestamp: ts,
                    statusLabel: 'Pending review',
                    statusTone: 'warning',
                    targetRoute: `${ROUTES.ADMIN_MATERIALS}?tab=reviews`,
                    rawId: bookId,
                    metadata: {
                        'Book ID': bookId,
                        Title: title,
                        Owner: owner,
                        'Submitted (ICT)': formatIctTimestamp(ts),
                    },
                });
            });
        } else {
            nextFailed.push(sourceLabels[2]);
        }

        // 3: Unresolved result visibility
        if (settled[3].status === 'fulfilled') {
            const snap = settled[3].value;
            const raw = snap.exists() ? (snap.val() as Record<string, Record<string, unknown>>) : {};
            const entries = Object.entries(raw || {});
            nextCounts.unresolvedVisibility = entries.length;
            entries.forEach(([resultId, entry]) => {
                const studentId = String(entry?.studentId ?? 'Unknown student');
                const clue = String(entry?.strongestKnownSourceClue ?? 'Ownership unresolved');
                const ts = normalizeTimestampMs(entry?.updatedAt ?? entry?.createdAt);
                nextQueue.push({
                    id: `visibility:${resultId}`,
                    category: 'visibility',
                    title: `Result ${resultId}`,
                    subtitle: `Student ${studentId} · ${clue}`,
                    timestamp: ts,
                    statusLabel: 'Unresolved visibility',
                    statusTone: 'danger',
                    targetRoute: `${ROUTES.ADMIN_HEALTH}?tab=integrity`,
                    rawId: resultId,
                    metadata: {
                        'Result ID': resultId,
                        'Student UID': studentId,
                        'Source Clue': clue,
                        'Updated (ICT)': formatIctTimestamp(ts),
                    },
                });
            });
        } else {
            nextFailed.push(sourceLabels[3]);
        }

        // 4: Scheduled account deletions
        if (settled[4].status === 'fulfilled') {
            const snap = settled[4].value;
            const raw = snap.exists() ? (snap.val() as Record<string, DeletedUser>) : {};
            const pendingDeletions = Object.entries(raw || {})
                .map(([key, value]) => ({ ...value, userId: value?.userId || key }))
                .filter((record) => record.status === 'pending');
            nextCounts.pendingDeletions = pendingDeletions.length;
            pendingDeletions.forEach((record) => {
                nextQueue.push({
                    id: `deletion:${record.userId}`,
                    category: 'deletion',
                    title: record.email || record.userId,
                    subtitle: `Scheduled deletion · grace ends ${formatIctTimestamp(record.scheduledDeletionAt)}`,
                    timestamp: normalizeTimestampMs(record.requestedAt),
                    statusLabel: 'Grace period',
                    statusTone: 'danger',
                    targetRoute: `${ROUTES.ADMIN_PEOPLE}?tab=deletions`,
                    rawId: record.userId,
                    metadata: {
                        'User UID': record.userId,
                        Email: record.email || 'Unknown',
                        'Requested (ICT)': formatIctTimestamp(record.requestedAt),
                        'Scheduled Purge (ICT)': formatIctTimestamp(record.scheduledDeletionAt),
                    },
                });
            });
        } else {
            nextFailed.push(sourceLabels[4]);
        }

        // 5: Game sessions (active + expired-unclosed)
        if (settled[5].status === 'fulfilled') {
            const snap = settled[5].value;
            const raw = snap.exists() ? (snap.val() as Record<string, Record<string, unknown>>) : {};
            Object.entries(raw || {}).forEach(([sessionId, session]) => {
                if (!session || typeof session !== 'object') return;
                const expiredUnclosed = isSessionExpiredUnclosed(session, now);
                const live = isSessionLive(session);
                if (expiredUnclosed) {
                    nextCounts.expiredUnclosedSessions += 1;
                    const code = String(session.sessionCode ?? session.code ?? sessionId);
                    const ts = normalizeTimestampMs(session.updatedAt ?? session.createdAt);
                    nextQueue.push({
                        id: `session:${sessionId}`,
                        category: 'session',
                        title: `Session ${code}`,
                        subtitle: 'Expired unclosed session requires closure',
                        timestamp: ts,
                        statusLabel: 'Expired unclosed',
                        statusTone: 'warning',
                        targetRoute: ROUTES.ADMIN_SESSIONS,
                        rawId: sessionId,
                        metadata: {
                            'Session ID': sessionId,
                            Code: code,
                            Status: String(session.status ?? 'unknown'),
                            'Last Activity (ICT)': formatIctTimestamp(ts),
                        },
                    });
                } else if (live) {
                    nextCounts.activeSessions += 1;
                }
            });
        } else {
            nextFailed.push(sourceLabels[5]);
        }

        // 6: Recent audit logs
        if (settled[6].status === 'fulfilled') {
            setAuditEntries(settled[6].value);
        } else {
            nextFailed.push(sourceLabels[6]);
            setAuditEntries([]);
        }

        nextQueue.sort((a, b) => b.timestamp - a.timestamp);
        setCounts(nextCounts);
        setQueueItems(nextQueue);
        setFailedSources(nextFailed);
        setLastUpdatedAt(Date.now());
        setLoading(false);

        setShellBadges?.({
            operations: nextQueue.length,
            people: nextCounts.studentRequests + nextCounts.pendingDeletions,
            materials: nextCounts.bookReviews + nextCounts.courseTypeRequests,
            sessions: nextCounts.activeSessions + nextCounts.expiredUnclosedSessions,
        });
    }, [setShellBadges]);

    useEffect(() => {
        void loadDashboard();
    }, [loadDashboard]);

    const filteredQueue = useMemo(() => {
        if (activeFilter === 'all') {
            return queueItems;
        }
        return queueItems.filter((item) => item.category === activeFilter);
    }, [activeFilter, queueItems]);

    const categoryCounts = useMemo(() => {
        const map: Record<QueueCategory, number> = {
            all: queueItems.length,
            book_review: 0,
            student_request: 0,
            course_type: 0,
            deletion: 0,
            visibility: 0,
            session: 0,
        };
        queueItems.forEach((item) => {
            map[item.category] += 1;
        });
        return map;
    }, [queueItems]);

    const handleApproveStudentRequest = async (item: ActionQueueItem) => {
        if (!user?.uid) {
            toast.error('Administrator session required to approve requests.');
            return;
        }
        setTriageBusy(true);
        try {
            const result = await approveStudentRequest(item.rawId, user.uid);
            if (!result.success) {
                throw new Error(result.error || 'Could not approve request.');
            }
            logAuditEvent(
                {
                    action: 'UPDATE',
                    target: 'student_request',
                    targetId: item.rawId,
                    details: { status: 'approved', source: 'operations_hub' },
                },
                authContext
            );
            toast.success(`Approved assignment request for ${item.title}.`);
            setSelectedItem(null);
            await loadDashboard();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to approve request.');
        } finally {
            setTriageBusy(false);
        }
    };

    const handleDenyStudentRequest = async (item: ActionQueueItem) => {
        if (!user?.uid) {
            toast.error('Administrator session required to deny requests.');
            return;
        }
        setTriageBusy(true);
        try {
            const result = await denyStudentRequest(item.rawId, user.uid);
            if (!result.success) {
                throw new Error(result.error || 'Could not deny request.');
            }
            logAuditEvent(
                {
                    action: 'UPDATE',
                    target: 'student_request',
                    targetId: item.rawId,
                    details: { status: 'denied', source: 'operations_hub' },
                },
                authContext
            );
            toast.info(`Denied assignment request for ${item.title}.`);
            setSelectedItem(null);
            await loadDashboard();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to deny request.');
        } finally {
            setTriageBusy(false);
        }
    };

    const handleCancelScheduledDeletion = async (item: ActionQueueItem) => {
        setTriageBusy(true);
        try {
            await cancelDeletion(item.rawId);
            logAuditEvent(
                {
                    action: 'UPDATE',
                    target: 'account_deletion',
                    targetId: item.rawId,
                    details: { status: 'cancelled', source: 'operations_hub' },
                },
                authContext
            );
            toast.success(`Cancelled scheduled deletion for ${item.title}.`);
            setSelectedItem(null);
            await loadDashboard();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to cancel deletion.');
        } finally {
            setTriageBusy(false);
        }
    };

    const handleApproveCourseTypeRequest = async (item: ActionQueueItem) => {
        setTriageBusy(true);
        try {
            await approveCourseType(item.rawId);
            logAuditEvent(
                {
                    action: 'STATUS_CHANGE',
                    target: 'course_type_request',
                    targetId: item.rawId,
                    details: { decision: 'approve', source: 'operations_hub' },
                },
                authContext
            );
            toast.success(`Approved course type "${item.title}".`);
            setSelectedItem(null);
            await loadDashboard();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to approve course type.');
        } finally {
            setTriageBusy(false);
        }
    };

    const handleRejectCourseTypeRequest = async (item: ActionQueueItem) => {
        setTriageBusy(true);
        try {
            await rejectCourseType(item.rawId);
            logAuditEvent(
                {
                    action: 'STATUS_CHANGE',
                    target: 'course_type_request',
                    targetId: item.rawId,
                    details: { decision: 'reject', source: 'operations_hub' },
                },
                authContext
            );
            toast.info(`Rejected course type "${item.title}".`);
            setSelectedItem(null);
            await loadDashboard();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to reject course type.');
        } finally {
            setTriageBusy(false);
        }
    };

    const handleCloseExpiredSession = async (item: ActionQueueItem) => {
        const sessionCode = item.metadata.Code || item.rawId;
        setTriageBusy(true);
        try {
            await endSession(sessionCode);
            logAuditEvent(
                {
                    action: 'STATUS_CHANGE',
                    target: 'live_session',
                    targetId: sessionCode,
                    details: { operation: 'close_expired_session', source: 'operations_hub' },
                },
                authContext
            );
            toast.success(`Closed expired session ${sessionCode}.`);
            setSelectedItem(null);
            await loadDashboard();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to close session.');
        } finally {
            setTriageBusy(false);
        }
    };

    const pendingReviewsAndRequests =
        counts.bookReviews + counts.studentRequests + counts.courseTypeRequests;
    const integrityAndDeletions = counts.unresolvedVisibility + counts.pendingDeletions;
    const totalSessionsAttention = counts.activeSessions + counts.expiredUnclosedSessions;

    const reviewsTarget =
        counts.bookReviews > 0
            ? `${ROUTES.ADMIN_MATERIALS}?tab=reviews`
            : `${ROUTES.ADMIN_PEOPLE}?tab=requests`;

    const integrityTarget =
        counts.unresolvedVisibility > 0
            ? `${ROUTES.ADMIN_HEALTH}?tab=integrity`
            : `${ROUTES.ADMIN_PEOPLE}?tab=deletions`;

    const pipelineTone = resolvePipelineTone(pipelineHealth.state);

    return (
        <div className="admin-workspace-stage">
            <AdminPageHeader
                title="Operations"
                meta={
                    <span className="admin-tabular-nums">
                        Updated {formatIctTimestamp(lastUpdatedAt)} ICT
                    </span>
                }
                actions={
                    <button
                        type="button"
                        className="admin-wm-btn"
                        onClick={() => void loadDashboard()}
                        disabled={loading}
                    >
                        <IconRefresh size={15} stroke={1.85} aria-hidden="true" />
                        <span>Refresh</span>
                    </button>
                }
            />

            {failedSources.length > 0 && (
                <AdminStateBlock
                    variant="partial"
                    title="Some live signals could not be loaded"
                    detail={`Unavailable sources: ${failedSources.join(', ')}. Counts reflect loaded sources only.`}
                    onRetry={() => void loadDashboard()}
                />
            )}

            {/* 4-Pillar Live Platform Pulse Strip */}
            <section
                className="admin-pulse-strip"
                aria-label="Live platform pulse"
                style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                    gap: '12px',
                }}
            >
                <button
                    type="button"
                    className="admin-sheet"
                    onClick={() => navigate(ROUTES.ADMIN_HEALTH)}
                    style={{
                        textAlign: 'left',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                    }}
                >
                    <div className="admin-wm-group admin-wm-group--between">
                        <span className="admin-wm-muted">Observability Pipeline</span>
                        <IconActivityHeartbeat size={16} stroke={1.8} aria-hidden="true" />
                    </div>
                    <div>
                        <AdminStatusPill tone={pipelineTone} label={pipelineHealth.label} />
                    </div>
                    <span className="admin-wm-dim">Health &amp; Audit</span>
                </button>

                <button
                    type="button"
                    className="admin-sheet"
                    onClick={() => navigate(reviewsTarget)}
                    style={{
                        textAlign: 'left',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                    }}
                >
                    <div className="admin-wm-group admin-wm-group--between">
                        <span className="admin-wm-muted">Pending Reviews &amp; Requests</span>
                        <IconClipboardCheck size={16} stroke={1.8} aria-hidden="true" />
                    </div>
                    <div className="admin-wm-group" style={{ gap: '8px' }}>
                        <strong className="admin-tabular-nums" style={{ fontSize: '1.375rem' }}>
                            {pendingReviewsAndRequests}
                        </strong>
                        <AdminStatusPill
                            tone={pendingReviewsAndRequests > 0 ? 'warning' : 'neutral'}
                            label={`${counts.bookReviews} books · ${counts.studentRequests} requests`}
                        />
                    </div>
                    <span className="admin-wm-dim">{counts.courseTypeRequests} course types pending</span>
                </button>

                <button
                    type="button"
                    className="admin-sheet"
                    onClick={() => navigate(integrityTarget)}
                    style={{
                        textAlign: 'left',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                    }}
                >
                    <div className="admin-wm-group admin-wm-group--between">
                        <span className="admin-wm-muted">Integrity &amp; Deletions</span>
                        <IconShieldExclamation size={16} stroke={1.8} aria-hidden="true" />
                    </div>
                    <div className="admin-wm-group" style={{ gap: '8px' }}>
                        <strong className="admin-tabular-nums" style={{ fontSize: '1.375rem' }}>
                            {integrityAndDeletions}
                        </strong>
                        <AdminStatusPill
                            tone={integrityAndDeletions > 0 ? 'danger' : 'neutral'}
                            label={`${counts.unresolvedVisibility} visibility · ${counts.pendingDeletions} deletions`}
                        />
                    </div>
                    <span className="admin-wm-dim">Ownership &amp; grace queue</span>
                </button>

                <div
                    className="admin-sheet"
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                    }}
                >
                    <button
                        type="button"
                        onClick={() => navigate(ROUTES.ADMIN_SESSIONS)}
                        style={{
                            border: 0,
                            background: 'transparent',
                            padding: 0,
                            textAlign: 'left',
                            cursor: 'pointer',
                            color: 'inherit',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px',
                        }}
                    >
                        <div className="admin-wm-group admin-wm-group--between">
                            <span className="admin-wm-muted">Live Sessions &amp; Recovery</span>
                            <IconBroadcast size={16} stroke={1.8} aria-hidden="true" />
                        </div>
                        <div className="admin-wm-group" style={{ gap: '8px' }}>
                            <strong className="admin-tabular-nums" style={{ fontSize: '1.375rem' }}>
                                {totalSessionsAttention}
                            </strong>
                            <AdminStatusPill
                                tone={counts.expiredUnclosedSessions > 0 ? 'warning' : 'neutral'}
                                label={`${counts.activeSessions} live · ${counts.expiredUnclosedSessions} unclosed`}
                            />
                        </div>
                    </button>
                    <div className="admin-wm-group admin-wm-group--between">
                        <button
                            type="button"
                            className="admin-entity-link"
                            onClick={() => navigate(ROUTES.ADMIN_SESSIONS)}
                        >
                            <span>Open Live Sessions</span>
                            <IconArrowRight size={13} stroke={1.9} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className="admin-entity-link"
                            onClick={() => navigate(ROUTES.ADMIN_BACKUP)}
                        >
                            <IconDatabase size={13} stroke={1.9} aria-hidden="true" />
                            <span>Backup</span>
                        </button>
                    </div>
                </div>
            </section>

            {/* Unified Action Queue */}
            <section className="admin-sheet admin-wm-stack" aria-labelledby="ops-action-queue-heading">
                <div className="admin-wm-group admin-wm-group--between">
                    <h2 id="ops-action-queue-heading" className="admin-wm-section-title">
                        Action Queue
                    </h2>
                    <span className="admin-wm-dim admin-tabular-nums">
                        {filteredQueue.length} of {queueItems.length} items
                    </span>
                </div>

                <div className="admin-chip-row" role="group" aria-label="Filter action queue">
                    {QUEUE_FILTERS.map((filter) => (
                        <button
                            key={filter.id}
                            type="button"
                            className="admin-chip"
                            aria-pressed={activeFilter === filter.id}
                            onClick={() => setActiveFilter(filter.id)}
                        >
                            <span>{filter.label}</span>
                            <span className="admin-tabular-nums">{categoryCounts[filter.id]}</span>
                        </button>
                    ))}
                </div>

                {loading && queueItems.length === 0 ? (
                    <AdminStateBlock variant="loading" title="Loading live queue" compact />
                ) : filteredQueue.length === 0 ? (
                    <AdminStateBlock
                        variant="empty"
                        title="No pending items in this queue"
                        compact
                    />
                ) : (
                    <AdminLedgerTable label="Operations action queue">
                        <table>
                            <thead>
                                <tr>
                                    <th>Item</th>
                                    <th>Status</th>
                                    <th>Recorded (ICT)</th>
                                    <th>Action</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredQueue.map((item) => (
                                    <tr key={item.id}>
                                        <td>
                                            <button
                                                type="button"
                                                className="admin-entity-link"
                                                onClick={() => setSelectedItem(item)}
                                            >
                                                {item.title}
                                            </button>
                                            <div className="admin-wm-dim">{item.subtitle}</div>
                                        </td>
                                        <td>
                                            <AdminStatusPill tone={item.statusTone} label={item.statusLabel} />
                                        </td>
                                        <td className="admin-tabular-nums">
                                            {formatIctTimestamp(item.timestamp)}
                                        </td>
                                        <td style={{ textAlign: 'right' }}>
                                            <AdminRowActions>
                                                {item.category === 'student_request' && (
                                                    <>
                                                        <AdminRowQuickButton
                                                            label="Approve"
                                                            tone="accent"
                                                            icon={<IconCheck size={14} stroke={2} aria-hidden="true" />}
                                                            disabled={triageBusy}
                                                            onClick={() => void handleApproveStudentRequest(item)}
                                                        />
                                                        <AdminRowQuickButton
                                                            label="Deny"
                                                            tone="danger"
                                                            icon={<IconX size={14} stroke={2} aria-hidden="true" />}
                                                            disabled={triageBusy}
                                                            onClick={() => void handleDenyStudentRequest(item)}
                                                        />
                                                    </>
                                                )}
                                                {item.category === 'course_type' && (
                                                    <>
                                                        <AdminRowQuickButton
                                                            label="Approve"
                                                            tone="accent"
                                                            icon={<IconCheck size={14} stroke={2} aria-hidden="true" />}
                                                            disabled={triageBusy}
                                                            onClick={() => void handleApproveCourseTypeRequest(item)}
                                                        />
                                                        <AdminRowQuickButton
                                                            label="Reject"
                                                            tone="danger"
                                                            icon={<IconX size={14} stroke={2} aria-hidden="true" />}
                                                            disabled={triageBusy}
                                                            onClick={() => void handleRejectCourseTypeRequest(item)}
                                                        />
                                                    </>
                                                )}
                                                {item.category === 'session' && (
                                                    <AdminRowQuickButton
                                                        label="Close"
                                                        tone="danger"
                                                        icon={<IconPlayerStop size={14} stroke={2} aria-hidden="true" />}
                                                        disabled={triageBusy}
                                                        onClick={() => void handleCloseExpiredSession(item)}
                                                    />
                                                )}
                                                {item.category === 'deletion' && (
                                                    <AdminRowQuickButton
                                                        label="Cancel Deletion"
                                                        tone="accent"
                                                        disabled={triageBusy}
                                                        onClick={() => void handleCancelScheduledDeletion(item)}
                                                    />
                                                )}
                                                {(item.category === 'book_review' || item.category === 'visibility') && (
                                                    <AdminRowQuickButton
                                                        label="Inspect"
                                                        tone="accent"
                                                        icon={<IconEye size={14} stroke={1.9} aria-hidden="true" />}
                                                        onClick={() => setSelectedItem(item)}
                                                    />
                                                )}
                                                <AdminRowActionMenu
                                                    label={`More actions for ${item.title}`}
                                                    items={(
                                                        [
                                                            {
                                                                id: 'inspect',
                                                                label: 'Inspect details',
                                                                icon: <IconEye size={15} stroke={1.85} />,
                                                                onSelect: () => setSelectedItem(item),
                                                            },
                                                            {
                                                                id: 'open-workspace',
                                                                label: 'Open workspace',
                                                                icon: <IconArrowRight size={15} stroke={1.85} />,
                                                                onSelect: () => navigate(item.targetRoute),
                                                            },
                                                        ] satisfies AdminRowActionItem[]
                                                    )}
                                                />
                                            </AdminRowActions>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </AdminLedgerTable>
                )}
            </section>

            {/* Recent Audit Activity */}
            <section className="admin-sheet admin-wm-stack" aria-labelledby="ops-audit-heading">
                <div className="admin-wm-group admin-wm-group--between">
                    <h2 id="ops-audit-heading" className="admin-wm-section-title">
                        Recent Audit Activity
                    </h2>
                    <button
                        type="button"
                        className="admin-entity-link"
                        onClick={() => navigate(`${ROUTES.ADMIN_HEALTH}?tab=audit`)}
                    >
                        <span>Full Audit Trail</span>
                        <IconArrowRight size={14} stroke={1.85} aria-hidden="true" />
                    </button>
                </div>

                {loading && auditEntries.length === 0 ? (
                    <AdminStateBlock variant="loading" title="Loading audit trail" compact />
                ) : auditEntries.length === 0 ? (
                    <AdminStateBlock variant="empty" title="No audit events recorded yet" compact />
                ) : (
                    <AdminLedgerTable label="Recent audit activity">
                        <table>
                            <thead>
                                <tr>
                                    <th>Time (ICT)</th>
                                    <th>Action</th>
                                    <th>Target</th>
                                    <th>Actor</th>
                                </tr>
                            </thead>
                            <tbody>
                                {auditEntries.map((entry) => (
                                    <tr key={entry.id}>
                                        <td className="admin-tabular-nums">
                                            {formatIctTimestamp(entry.timestamp)}
                                        </td>
                                        <td>
                                            <AdminStatusPill
                                                tone={
                                                    entry.action === 'DELETE' || entry.action === 'ACCESS_DENIED'
                                                        ? 'danger'
                                                        : entry.action === 'ROLE_CHANGE' || entry.action === 'STATUS_CHANGE'
                                                            ? 'warning'
                                                            : 'neutral'
                                                }
                                                label={entry.action}
                                            />
                                        </td>
                                        <td>
                                            <span>{entry.target}</span>
                                            {entry.targetId ? (
                                                <span className="admin-wm-dim"> · {entry.targetId}</span>
                                            ) : null}
                                        </td>
                                        <td>
                                            {entry.userId && entry.userId !== 'anonymous' ? (
                                                <button
                                                    type="button"
                                                    className="admin-entity-link"
                                                    onClick={() =>
                                                        navigate(
                                                            `${ROUTES.ADMIN_PEOPLE}?inspect=${encodeURIComponent(entry.userId)}`
                                                        )
                                                    }
                                                >
                                                    {entry.userId}
                                                </button>
                                            ) : (
                                                <span className="admin-wm-dim">anonymous</span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </AdminLedgerTable>
                )}
            </section>

            {/* Inline Contextual Triage Inspector */}
            <AdminContextualInspector
                open={Boolean(selectedItem)}
                title={selectedItem?.title ?? 'Queue Item'}
                subtitle={selectedItem?.subtitle}
                onClose={() => setSelectedItem(null)}
                footer={
                    selectedItem ? (
                        <div className="admin-decision-group">
                            {selectedItem.category === 'student_request' && (
                                <>
                                    <button
                                        type="button"
                                        className="admin-wm-btn admin-wm-btn--primary"
                                        disabled={triageBusy}
                                        onClick={() => void handleApproveStudentRequest(selectedItem)}
                                    >
                                        <IconCheck size={15} stroke={1.9} aria-hidden="true" />
                                        <span>Approve</span>
                                    </button>
                                    <button
                                        type="button"
                                        className="admin-wm-btn admin-wm-btn--danger"
                                        disabled={triageBusy}
                                        onClick={() => void handleDenyStudentRequest(selectedItem)}
                                    >
                                        <IconX size={15} stroke={1.9} aria-hidden="true" />
                                        <span>Deny</span>
                                    </button>
                                </>
                            )}
                            {selectedItem.category === 'deletion' && (
                                <button
                                    type="button"
                                    className="admin-wm-btn admin-wm-btn--primary"
                                    disabled={triageBusy}
                                    onClick={() => void handleCancelScheduledDeletion(selectedItem)}
                                >
                                    <span>Cancel Scheduled Deletion</span>
                                </button>
                            )}
                            <button
                                type="button"
                                className="admin-wm-btn"
                                disabled={triageBusy}
                                onClick={() => {
                                    const destination = selectedItem.targetRoute;
                                    setSelectedItem(null);
                                    navigate(destination);
                                }}
                            >
                                <span>Open Workspace</span>
                                <IconArrowRight size={14} stroke={1.85} aria-hidden="true" />
                            </button>
                        </div>
                    ) : undefined
                }
            >
                {selectedItem && (
                    <div className="admin-wm-stack">
                        <div>
                            <AdminStatusPill
                                tone={selectedItem.statusTone}
                                label={selectedItem.statusLabel}
                            />
                        </div>
                        <dl className="admin-kv-grid">
                            {Object.entries(selectedItem.metadata).map(([label, value]) => (
                                <div key={label}>
                                    <dt>{label}</dt>
                                    <dd>{value}</dd>
                                </div>
                            ))}
                        </dl>
                    </div>
                )}
            </AdminContextualInspector>
        </div>
    );
};

export default AdminDashboardPage;
