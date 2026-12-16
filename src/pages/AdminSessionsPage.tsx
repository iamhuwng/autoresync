import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { get, ref } from 'firebase/database';
import {
    IconAlertTriangle,
    IconCircleCheck,
    IconClockPlus,
    IconCopy,
    IconEye,
    IconPlayerPlay,
    IconPlayerStop,
    IconRefresh,
    IconSearch,
    IconTrash,
    IconUser,
} from '@tabler/icons-react';
import { database } from '../services/firebase';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useSecureService } from '../hooks/useSecureService';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { ROUTES, type RouteName } from '../constants/routes';
import { getAllUsersSecure } from '../services/userService';
import { logAuditEvent } from '../services/auditService';
import {
    ACTIVE_SESSION_STATUSES,
    getEffectiveSessionStatus,
} from '../services/sessionLifecycle';
import {
    fetchAdminSessionsBounded,
    type TeacherSession,
} from '../services/sessionQuery';
// @ts-ignore - sessionManager.js does not declare TypeScript types
import {
    deleteSession,
    endSession,
    extendSession,
} from '../services/sessionManager.js';
import type { UserProfile } from '../types/user.types';
import { AdminLayout } from '../components/navigation';
import {
    AdminContextualInspector,
    AdminDangerConfirmDialog,
    AdminLedgerTable,
    AdminPageHeader,
    AdminRowActionMenu,
    AdminRowActions,
    AdminRowQuickButton,
    AdminStateBlock,
    AdminStatusPill,
    AdminUnderlineTabs,
    type AdminDangerImpactItem,
    type AdminRowActionItem,
    type AdminStatusTone,
} from '../components/admin/shell';
import { TeacherBulkDock } from '../components/teacher-ui/TeacherBulkDock';
import { toast } from '../components/modern/ToastNotification';
import '../components/admin/admin-warm-matte.css';

type SessionsTab = 'active' | 'expired' | 'completed';

interface SessionRow extends TeacherSession {
    readonly testTitle?: string;
    readonly materialTitle?: string;
    readonly testId?: string;
    readonly hostId?: string;
    readonly teacherId?: string;
    readonly createdBy?: string;
    readonly ownerId?: string;
    readonly classId?: string;
    readonly className?: string;
    readonly players?: Record<string, Record<string, unknown>>;
    readonly guests?: Record<string, Record<string, unknown>>;
    readonly playerCount?: number;
}

interface PlayerBreakdown {
    readonly total: number;
    readonly activeRegistered: number;
    readonly guests: number;
}

type SessionConfirmState =
    | { readonly kind: 'bulk-close-expired'; readonly targets: readonly SessionRow[] }
    | { readonly kind: 'bulk-close-selected'; readonly targets: readonly SessionRow[] }
    | { readonly kind: 'close-single'; readonly session: SessionRow }
    | { readonly kind: 'delete-single'; readonly session: SessionRow };

const PAGE_ROUTES: Readonly<Record<string, RouteName>> = {
    dashboard: 'ADMIN_DASHBOARD',
    materials: 'ADMIN_MATERIALS',
    users: 'ADMIN_USERS',
    courses: 'ADMIN_COURSES',
    classes: 'ADMIN_CLASSES',
    sessions: 'ADMIN_SESSIONS',
    settings: 'ADMIN_SETTINGS',
    backup: 'ADMIN_BACKUP',
    reports: 'ADMIN_REPORTS',
};

const ICT_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
});

function formatIctTimestamp(timestamp?: number): string {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
        return 'Not set';
    }
    return `${ICT_DATETIME_FORMATTER.format(new Date(timestamp))} ICT`;
}

function resolveSessionHostId(session: SessionRow): string {
    return (
        (typeof session.teacherId === 'string' && session.teacherId) ||
        (typeof session.createdBy === 'string' && session.createdBy) ||
        (typeof session.hostId === 'string' && session.hostId) ||
        (typeof session.ownerId === 'string' && session.ownerId) ||
        ''
    );
}

function resolveMaterialTitle(session: SessionRow): string {
    return (
        (typeof session.testTitle === 'string' && session.testTitle.trim()) ||
        (typeof session.materialTitle === 'string' && session.materialTitle.trim()) ||
        (typeof session.testId === 'string' && session.testId.trim()) ||
        'Untitled Material'
    );
}

function computePlayerBreakdown(session: SessionRow): PlayerBreakdown {
    const playersObj =
        session.players && typeof session.players === 'object' && !Array.isArray(session.players)
            ? session.players
            : {};
    const guestsObj =
        session.guests && typeof session.guests === 'object' && !Array.isArray(session.guests)
            ? session.guests
            : {};

    let activeRegistered = 0;
    let guestsFromPlayers = 0;

    for (const player of Object.values(playersObj)) {
        if (!player || typeof player !== 'object') continue;
        const isGuest =
            player.isGuest === true ||
            player.role === 'guest' ||
            (typeof player.id === 'string' && player.id.startsWith('guest_'));
        if (isGuest) {
            guestsFromPlayers += 1;
        } else {
            activeRegistered += 1;
        }
    }

    const explicitGuests = Object.keys(guestsObj).length;
    const guests = guestsFromPlayers + explicitGuests;
    const computedTotal = activeRegistered + guests;
    const total =
        computedTotal > 0
            ? computedTotal
            : typeof session.playerCount === 'number' && Number.isFinite(session.playerCount)
              ? session.playerCount
              : 0;

    return {
        total,
        activeRegistered: computedTotal > 0 ? activeRegistered : total,
        guests,
    };
}

function deriveStatusPresentation(derivedStatus?: string): {
    label: string;
    tone: AdminStatusTone;
} {
    switch (derivedStatus) {
        case 'in-progress':
            return { label: 'In Progress', tone: 'healthy' };
        case 'waiting':
            return { label: 'Waiting', tone: 'info' };
        case 'expired':
            return { label: 'Expired / Unclosed', tone: 'warning' };
        case 'completed':
        case 'results':
            return { label: 'Completed', tone: 'neutral' };
        default:
            return { label: derivedStatus || 'Unknown', tone: 'neutral' };
    }
}

const AdminSessionsPage: React.FC = () => {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { navigateTo } = useNavigation('admin');
    const { logout, profile, user } = useAuth();
    const { authContext } = useSecureService();
    const { trackAction } = useFeatureTracking(FEATURE_IDS.adminPanel);
    const authContextRef = useRef(authContext);
    authContextRef.current = authContext;

    const rawTab = searchParams.get('tab');
    const activeTab: SessionsTab =
        rawTab === 'active' || rawTab === 'expired' || rawTab === 'completed' ? rawTab : 'active';
    const inspectCode = searchParams.get('inspect') ?? '';

    const [sessions, setSessions] = useState<SessionRow[]>([]);
    const [serverTimeOffsetMs, setServerTimeOffsetMs] = useState(0);
    const [sessionLimit, setSessionLimit] = useState(100);
    const [hasMoreSessions, setHasMoreSessions] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [refreshKey, setRefreshKey] = useState(0);
    const [searchQuery, setSearchQuery] = useState('');

    const [usersById, setUsersById] = useState<Map<string, UserProfile>>(new Map());
    const [classesById, setClassesById] = useState<Map<string, string>>(new Map());

    const [confirmState, setConfirmState] = useState<SessionConfirmState | null>(null);
    const [actionBusy, setActionBusy] = useState(false);
    const [selectedSessionCodes, setSelectedSessionCodes] = useState<string[]>([]);

    useEffect(() => {
        let active = true;
        setLoading(true);
        setError(null);

        const loadBoundedSessions = async () => {
            try {
                const result = await fetchAdminSessionsBounded({ limit: sessionLimit });
                if (!active) return;
                setSessions(result.sessions as SessionRow[]);
                setServerTimeOffsetMs(result.serverTimeOffsetMs || 0);
                setHasMoreSessions(result.hasMore);
            } catch (err) {
                if (!active) return;
                setError(err instanceof Error ? err.message : 'Could not load live sessions.');
            } finally {
                if (active) {
                    setLoading(false);
                }
            }
        };

        void loadBoundedSessions();

        return () => {
            active = false;
        };
    }, [refreshKey, sessionLimit, user?.uid]);

    useEffect(() => {
        let active = true;
        const loadLookups = async () => {
            const [usersResult, classesResult] = await Promise.allSettled([
                getAllUsersSecure(authContextRef.current),
                get(ref(database, 'classes')),
            ]);

            if (!active) return;

            if (usersResult.status === 'fulfilled') {
                const map = new Map<string, UserProfile>();
                for (const item of usersResult.value) {
                    if (item?.uid) {
                        map.set(item.uid, item as UserProfile);
                    }
                }
                setUsersById(map);
            }

            if (classesResult.status === 'fulfilled') {
                const rawClasses = classesResult.value.val();
                const map = new Map<string, string>();
                if (rawClasses && typeof rawClasses === 'object' && !Array.isArray(rawClasses)) {
                    for (const [id, value] of Object.entries(
                        rawClasses as Record<string, Record<string, unknown>>
                    )) {
                        if (value && typeof value === 'object') {
                            const name =
                                (typeof value.name === 'string' && value.name.trim()) ||
                                (typeof value.className === 'string' && value.className.trim()) ||
                                id;
                            map.set(id, name);
                        }
                    }
                }
                setClassesById(map);
            }
        };
        void loadLookups();
        return () => {
            active = false;
        };
    }, []);

    const effectiveNow = Date.now() + serverTimeOffsetMs;

    const resolveHostLabel = useCallback(
        (hostId: string): string => {
            if (!hostId) return 'Unknown host';
            const found = usersById.get(hostId);
            if (!found) return hostId;
            return found.displayName?.trim() || found.email?.trim() || hostId;
        },
        [usersById]
    );

    const categorized = useMemo(() => {
        const activeList: SessionRow[] = [];
        const expiredList: SessionRow[] = [];
        const completedList: SessionRow[] = [];

        for (const session of sessions) {
            const derived = getEffectiveSessionStatus(session, effectiveNow);
            if (derived === 'expired') {
                expiredList.push(session);
            } else if (ACTIVE_SESSION_STATUSES.has(String(derived))) {
                activeList.push(session);
            } else {
                completedList.push(session);
            }
        }

        const byCreatedDesc = (a: SessionRow, b: SessionRow) =>
            (b.createdAt ?? 0) - (a.createdAt ?? 0);
        activeList.sort(byCreatedDesc);
        expiredList.sort(byCreatedDesc);
        completedList.sort(byCreatedDesc);

        return {
            active: activeList,
            expired: expiredList,
            completed: completedList,
        };
    }, [effectiveNow, sessions]);

    const visibleSessions = useMemo(() => {
        const source = categorized[activeTab];
        const query = searchQuery.trim().toLowerCase();
        if (!query) return source;
        return source.filter((session) => {
            const hostName = resolveHostLabel(resolveSessionHostId(session)).toLowerCase();
            const materialTitle = resolveMaterialTitle(session).toLowerCase();
            return (
                session.sessionCode.toLowerCase().includes(query) ||
                materialTitle.includes(query) ||
                hostName.includes(query)
            );
        });
    }, [activeTab, categorized, resolveHostLabel, searchQuery]);

    const inspectedSession = useMemo(() => {
        if (!inspectCode) return null;
        return sessions.find((session) => session.sessionCode === inspectCode) ?? null;
    }, [inspectCode, sessions]);

    const supportsBulkSelection = activeTab === 'active' || activeTab === 'expired';

    useEffect(() => {
        const validCodes = new Set(visibleSessions.map((session) => session.sessionCode));
        setSelectedSessionCodes((prev) =>
            prev.some((code) => !validCodes.has(code))
                ? prev.filter((code) => validCodes.has(code))
                : prev
        );
    }, [visibleSessions]);

    const selectedSessionCodeSet = useMemo(
        () => new Set(selectedSessionCodes),
        [selectedSessionCodes]
    );
    const selectedSessions = useMemo(
        () => visibleSessions.filter((session) => selectedSessionCodeSet.has(session.sessionCode)),
        [selectedSessionCodeSet, visibleSessions]
    );
    const allVisibleSessionsSelected =
        supportsBulkSelection &&
        visibleSessions.length > 0 &&
        visibleSessions.every((session) => selectedSessionCodeSet.has(session.sessionCode));

    const toggleSessionSelection = useCallback((sessionCode: string) => {
        setSelectedSessionCodes((prev) =>
            prev.includes(sessionCode)
                ? prev.filter((code) => code !== sessionCode)
                : [...prev, sessionCode]
        );
    }, []);

    const toggleSelectAllSessions = useCallback(() => {
        setSelectedSessionCodes((prev) => {
            const visibleCodes = visibleSessions.map((session) => session.sessionCode);
            const allSelected =
                visibleCodes.length > 0 && visibleCodes.every((code) => prev.includes(code));
            if (allSelected) {
                const visibleSet = new Set(visibleCodes);
                return prev.filter((code) => !visibleSet.has(code));
            }
            return Array.from(new Set([...prev, ...visibleCodes]));
        });
    }, [visibleSessions]);

    const handleCopySessionCode = useCallback(async (sessionCode: string) => {
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(sessionCode);
            }
            toast.success(`Copied session code ${sessionCode}.`);
        } catch {
            toast.error('Could not copy session code.');
        }
    }, []);

    const updateRouteState = useCallback(
        (nextTab: SessionsTab, nextInspect?: string | null) => {
            const next = new URLSearchParams(searchParams);
            next.set('tab', nextTab);
            if (nextInspect) {
                next.set('inspect', nextInspect);
            } else {
                next.delete('inspect');
            }
            setSearchParams(next, { replace: true });
        },
        [searchParams, setSearchParams]
    );

    const handleSidebarNavigate = (page: string) => {
        trackAction('navigateAdminSection', { page });
        const route = PAGE_ROUTES[page];
        if (route) {
            navigateTo(route, {}, { reason: `admin_nav_${page}` });
        }
    };

    const handleLogout = async () => {
        trackAction('adminLogout');
        await logout();
        navigateTo('LOGIN', {}, { reason: 'admin_logout', replace: true });
    };

    const handleExtendSession = async (session: SessionRow) => {
        setActionBusy(true);
        try {
            await extendSession(session.sessionCode, 24);
            logAuditEvent(
                {
                    action: 'UPDATE',
                    target: 'live_session',
                    targetId: session.sessionCode,
                    details: {
                        operation: 'extend_session',
                        additionalHours: 24,
                    },
                },
                authContextRef.current
            );
            toast.success(`Extended session ${session.sessionCode} by 24 hours.`);
            setRefreshKey((prev) => prev + 1);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not extend session.');
        } finally {
            setActionBusy(false);
        }
    };

    const handleBulkExtendSelected = async () => {
        if (selectedSessions.length === 0) return;
        setActionBusy(true);
        try {
            const results = await Promise.allSettled(
                selectedSessions.map((session) => extendSession(session.sessionCode, 24))
            );
            const extendedCount = results.filter((res) => res.status === 'fulfilled').length;
            const failedCount = results.length - extendedCount;

            logAuditEvent(
                {
                    action: 'UPDATE',
                    target: 'live_session',
                    targetId: 'bulk_extend_sessions',
                    details: {
                        operation: 'bulk_extend_sessions',
                        additionalHours: 24,
                        requestedCount: selectedSessions.length,
                        extendedCount,
                        failedCount,
                        sessionCodes: selectedSessions.map((s) => s.sessionCode),
                    },
                },
                authContextRef.current
            );

            if (failedCount === 0) {
                toast.success(
                    `Extended ${extendedCount} ${extendedCount === 1 ? 'session' : 'sessions'} by 24 hours.`
                );
            } else if (extendedCount > 0) {
                toast.warning(
                    `Extended ${extendedCount} session(s); ${failedCount} could not be extended.`
                );
            } else {
                toast.error('Could not extend selected sessions.');
            }
            setSelectedSessionCodes([]);
            setRefreshKey((prev) => prev + 1);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not extend selected sessions.');
        } finally {
            setActionBusy(false);
        }
    };

    const handleConfirmAction = async () => {
        if (!confirmState) return;
        setActionBusy(true);
        try {
            if (
                confirmState.kind === 'bulk-close-expired' ||
                confirmState.kind === 'bulk-close-selected'
            ) {
                const isExpiredBulk = confirmState.kind === 'bulk-close-expired';
                const targets = confirmState.targets;
                const results = await Promise.allSettled(
                    targets.map((session) => endSession(session.sessionCode))
                );
                const closedCount = results.filter((res) => res.status === 'fulfilled').length;
                const failedCount = results.length - closedCount;

                logAuditEvent(
                    {
                        action: 'STATUS_CHANGE',
                        target: 'live_session',
                        targetId: isExpiredBulk
                            ? 'bulk_expired_closure'
                            : 'bulk_selected_closure',
                        details: {
                            operation: isExpiredBulk
                                ? 'bulk_close_expired_sessions'
                                : 'bulk_close_selected_sessions',
                            requestedCount: targets.length,
                            closedCount,
                            failedCount,
                            sessionCodes: targets.map((s) => s.sessionCode),
                        },
                    },
                    authContextRef.current
                );

                const descriptor = isExpiredBulk ? 'expired ' : '';
                if (failedCount === 0) {
                    toast.success(
                        `Closed ${closedCount} ${descriptor}${closedCount === 1 ? 'session' : 'sessions'}.`
                    );
                } else if (closedCount > 0) {
                    toast.warning(
                        `Closed ${closedCount} ${descriptor}session(s); ${failedCount} could not be closed.`
                    );
                } else {
                    toast.error(`Could not close ${descriptor || 'selected '}sessions.`);
                }
                setSelectedSessionCodes([]);
                setConfirmState(null);
                setRefreshKey((prev) => prev + 1);
                return;
            }

            if (confirmState.kind === 'close-single') {
                const target = confirmState.session;
                await endSession(target.sessionCode);
                logAuditEvent(
                    {
                        action: 'STATUS_CHANGE',
                        target: 'live_session',
                        targetId: target.sessionCode,
                        details: {
                            operation: 'close_session',
                        },
                    },
                    authContextRef.current
                );
                toast.success(`Closed session ${target.sessionCode}.`);
                setConfirmState(null);
                setRefreshKey((prev) => prev + 1);
                return;
            }

            if (confirmState.kind === 'delete-single') {
                const target = confirmState.session;
                await deleteSession(target.sessionCode);
                logAuditEvent(
                    {
                        action: 'DELETE',
                        target: 'live_session',
                        targetId: target.sessionCode,
                        details: {
                            operation: 'delete_session',
                        },
                    },
                    authContextRef.current
                );
                toast.success(`Deleted session ${target.sessionCode}.`);
                setConfirmState(null);
                updateRouteState(activeTab, null);
                setRefreshKey((prev) => prev + 1);
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Session action failed.');
        } finally {
            setActionBusy(false);
        }
    };

    const dialogConfig = useMemo(() => {
        if (!confirmState) return null;

        if (confirmState.kind === 'bulk-close-expired') {
            const count = confirmState.targets.length;
            const impactItems: AdminDangerImpactItem[] = [
                {
                    label: 'Expired sessions',
                    value: String(count),
                    tone: 'warning',
                },
            ];
            return {
                tier: 'standard' as const,
                tone: 'warning' as const,
                title: `Close ${count} expired ${count === 1 ? 'session' : 'sessions'}`,
                description: (
                    <p style={{ margin: 0 }}>
                        Performs normal Session Closure for {count} expired{' '}
                        {count === 1 ? 'session' : 'sessions'} while retaining all completed
                        Academic Results.
                    </p>
                ),
                impactItems,
                safetyNotice: 'Audit log entry recorded for bulk session closure.',
                confirmLabel: 'Close all expired',
                confirmationPhrase: undefined,
            };
        }

        if (confirmState.kind === 'bulk-close-selected') {
            const count = confirmState.targets.length;
            const totalParticipants = confirmState.targets.reduce(
                (sum, session) => sum + computePlayerBreakdown(session).total,
                0
            );
            return {
                tier: 'standard' as const,
                tone: 'warning' as const,
                title: `Close ${count} selected ${count === 1 ? 'session' : 'sessions'}`,
                description: (
                    <p style={{ margin: 0 }}>
                        Performs normal Session Closure for {count} selected{' '}
                        {count === 1 ? 'session' : 'sessions'} while retaining all completed
                        Academic Results.
                    </p>
                ),
                impactItems: [
                    {
                        label: 'Selected sessions',
                        value: String(count),
                        tone: 'warning' as const,
                    },
                    {
                        label: 'Participants across rooms',
                        value: String(totalParticipants),
                        tone: totalParticipants > 0 ? ('warning' as const) : ('neutral' as const),
                    },
                ] satisfies AdminDangerImpactItem[],
                safetyNotice: 'Students will no longer be able to join closed session codes.',
                confirmLabel: `Close ${count} ${count === 1 ? 'session' : 'sessions'}`,
                confirmationPhrase: undefined,
            };
        }

        if (confirmState.kind === 'close-single') {
            const breakdown = computePlayerBreakdown(confirmState.session);
            return {
                tier: 'standard' as const,
                tone: 'warning' as const,
                title: `Close session ${confirmState.session.sessionCode}`,
                description: (
                    <p style={{ margin: 0 }}>
                        Performs normal Session Closure while retaining all completed Academic
                        Results.
                    </p>
                ),
                impactItems: [
                    {
                        label: 'Participants',
                        value: `${breakdown.total} (${breakdown.activeRegistered} active, ${breakdown.guests} guest)`,
                        tone: breakdown.total > 0 ? ('warning' as const) : ('neutral' as const),
                    },
                ] satisfies AdminDangerImpactItem[],
                safetyNotice: 'Students will no longer be able to join this session code.',
                confirmLabel: 'Close session',
                confirmationPhrase: undefined,
            };
        }

        return {
            tier: 'high-impact' as const,
            tone: 'danger' as const,
            title: `Delete session ${confirmState.session.sessionCode}`,
            description: (
                <p style={{ margin: 0 }}>
                    Permanently removes this live session record from RTDB. Completed Academic
                    Results already committed remain retained.
                </p>
            ),
            impactItems: [
                {
                    label: 'Session Code',
                    value: confirmState.session.sessionCode,
                    tone: 'danger' as const,
                },
            ],
            safetyNotice: 'This deletion cannot be undone.',
            confirmLabel: 'Delete session',
            confirmationPhrase: `DELETE ${confirmState.session.sessionCode}`,
        };
    }, [confirmState]);

    const inspectedBreakdown = inspectedSession ? computePlayerBreakdown(inspectedSession) : null;
    const inspectedDerivedStatus = inspectedSession
        ? getEffectiveSessionStatus(inspectedSession, effectiveNow)
        : undefined;
    const inspectedHostId = inspectedSession ? resolveSessionHostId(inspectedSession) : '';
    const inspectedClassName =
        inspectedSession?.className ||
        (inspectedSession?.classId ? classesById.get(inspectedSession.classId) : undefined);

    return (
        <AdminLayout
            pageTitle="Live Sessions"
            currentPage="sessions"
            onNavigate={handleSidebarNavigate}
            onLogout={() => {
                void handleLogout();
            }}
            userRole={profile?.role}
        >
            <div className="admin-workspace-stage">
                <AdminPageHeader
                    title="Live Sessions"
                    meta={
                        <span className="admin-tabular-nums">
                            {categorized.active.length} active · {categorized.expired.length} expired
                            · {categorized.completed.length} completed
                            {hasMoreSessions ? ` · bounded to latest ${sessionLimit} + open rooms` : ''}
                        </span>
                    }
                    actions={
                        <div className="admin-wm-group">
                            {hasMoreSessions && sessionLimit < 500 && (
                                <button
                                    type="button"
                                    className="admin-wm-btn admin-wm-btn--soft"
                                    disabled={loading}
                                    onClick={() =>
                                        setSessionLimit((prev) => Math.min(prev + 100, 500))
                                    }
                                >
                                    <span>Load older sessions</span>
                                </button>
                            )}
                            {categorized.expired.length > 0 && (
                                <button
                                    type="button"
                                    className="admin-wm-btn admin-wm-btn--danger"
                                    disabled={actionBusy}
                                    onClick={() =>
                                        setConfirmState({
                                            kind: 'bulk-close-expired',
                                            targets: categorized.expired,
                                        })
                                    }
                                >
                                    <IconPlayerStop size={16} stroke={1.8} aria-hidden="true" />
                                    <span>Close All Expired ({categorized.expired.length})</span>
                                </button>
                            )}
                            <button
                                type="button"
                                className="admin-wm-btn"
                                aria-label="Refresh live sessions"
                                onClick={() => setRefreshKey((prev) => prev + 1)}
                                disabled={loading}
                            >
                                <IconRefresh size={16} stroke={1.8} aria-hidden="true" />
                                <span>Refresh</span>
                            </button>
                        </div>
                    }
                />

                <AdminUnderlineTabs<SessionsTab>
                    ariaLabel="Live sessions status views"
                    activeId={activeTab}
                    onChange={(nextTab) => {
                        setSelectedSessionCodes([]);
                        updateRouteState(nextTab, null);
                    }}
                    items={[
                        {
                            id: 'active',
                            label: 'Active & Waiting',
                            icon: <IconPlayerPlay size={16} stroke={1.8} aria-hidden="true" />,
                            count: categorized.active.length,
                        },
                        {
                            id: 'expired',
                            label: 'Expired / Unclosed',
                            icon: <IconAlertTriangle size={16} stroke={1.8} aria-hidden="true" />,
                            count: categorized.expired.length,
                        },
                        {
                            id: 'completed',
                            label: 'Completed',
                            icon: <IconCircleCheck size={16} stroke={1.8} aria-hidden="true" />,
                            count: categorized.completed.length,
                        },
                    ]}
                />

                <div className="admin-sheet">
                    <div className="admin-wm-input-wrap">
                        <span className="admin-wm-input-icon" aria-hidden="true">
                            <IconSearch size={15} />
                        </span>
                        <input
                            type="search"
                            aria-label="Search live sessions"
                            className="admin-wm-input admin-wm-input--with-icon"
                            placeholder="Search session code, material, or host..."
                            value={searchQuery}
                            onChange={(event) => setSearchQuery(event.currentTarget.value)}
                        />
                    </div>
                </div>

                {error ? (
                    <AdminStateBlock
                        variant="error"
                        title={error}
                        actionLabel="Retry"
                        onRetry={() => setRefreshKey((prev) => prev + 1)}
                    />
                ) : loading ? (
                    <AdminStateBlock variant="loading" title="Loading live sessions..." />
                ) : visibleSessions.length === 0 ? (
                    <AdminStateBlock
                        variant="empty"
                        title="No sessions in this view."
                    />
                ) : (
                    <AdminLedgerTable label="Live sessions">
                        <table>
                            <thead>
                                <tr>
                                    {supportsBulkSelection && (
                                        <th scope="col" style={{ width: '40px' }}>
                                            <input
                                                type="checkbox"
                                                aria-label="Select all visible sessions"
                                                checked={allVisibleSessionsSelected}
                                                onChange={toggleSelectAllSessions}
                                            />
                                        </th>
                                    )}
                                    <th scope="col">Session Code</th>
                                    <th scope="col">Material</th>
                                    <th scope="col">Host</th>
                                    <th scope="col">Derived Status</th>
                                    <th scope="col">Participants</th>
                                    <th scope="col">Expires (ICT)</th>
                                    <th scope="col" style={{ textAlign: 'right' }}>
                                        Actions
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {visibleSessions.map((session) => {
                                    const derivedStatus = getEffectiveSessionStatus(
                                        session,
                                        effectiveNow
                                    );
                                    const statusInfo = deriveStatusPresentation(derivedStatus);
                                    const breakdown = computePlayerBreakdown(session);
                                    const hostId = resolveSessionHostId(session);
                                    const isSelected =
                                        inspectedSession?.sessionCode === session.sessionCode;
                                    const isChecked = selectedSessionCodeSet.has(
                                        session.sessionCode
                                    );
                                    const isCompleted =
                                        derivedStatus === 'completed' ||
                                        derivedStatus === 'results';

                                    const menuItems: AdminRowActionItem[] = [
                                        {
                                            id: 'inspect',
                                            label: 'Inspect Details',
                                            icon: <IconEye size={14} stroke={1.8} aria-hidden="true" />,
                                            onSelect: () =>
                                                updateRouteState(activeTab, session.sessionCode),
                                        },
                                        {
                                            id: 'copy-code',
                                            label: 'Copy Session Code',
                                            icon: <IconCopy size={14} stroke={1.8} aria-hidden="true" />,
                                            onSelect: () =>
                                                void handleCopySessionCode(session.sessionCode),
                                        },
                                        ...(hostId
                                            ? [
                                                  {
                                                      id: 'host',
                                                      label: 'View Host',
                                                      icon: (
                                                          <IconUser
                                                              size={14}
                                                              stroke={1.8}
                                                              aria-hidden="true"
                                                          />
                                                      ),
                                                      onSelect: () =>
                                                          navigate(
                                                              `${ROUTES.ADMIN_PEOPLE}?inspect=${encodeURIComponent(
                                                                  hostId
                                                              )}`
                                                          ),
                                                  },
                                              ]
                                            : []),
                                        {
                                            id: 'delete',
                                            label: 'Delete Record',
                                            icon: <IconTrash size={14} stroke={1.8} aria-hidden="true" />,
                                            tone: 'danger',
                                            dividerBefore: true,
                                            onSelect: () =>
                                                setConfirmState({
                                                    kind: 'delete-single',
                                                    session,
                                                }),
                                        },
                                    ];

                                    return (
                                        <tr
                                            key={session.sessionCode}
                                            tabIndex={0}
                                            aria-selected={isSelected}
                                            onClick={() =>
                                                updateRouteState(activeTab, session.sessionCode)
                                            }
                                            onKeyDown={(event) => {
                                                if (event.key === 'Enter' || event.key === ' ') {
                                                    event.preventDefault();
                                                    updateRouteState(
                                                        activeTab,
                                                        session.sessionCode
                                                    );
                                                }
                                            }}
                                            style={{
                                                cursor: 'pointer',
                                                background:
                                                    isSelected || isChecked
                                                        ? 'var(--admin-accent-soft)'
                                                        : undefined,
                                            }}
                                        >
                                            {supportsBulkSelection && (
                                                <td
                                                    onClick={(event) => event.stopPropagation()}
                                                    onKeyDown={(event) => event.stopPropagation()}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        aria-label={`Select session ${session.sessionCode}`}
                                                        checked={isChecked}
                                                        onChange={() =>
                                                            toggleSessionSelection(
                                                                session.sessionCode
                                                            )
                                                        }
                                                    />
                                                </td>
                                            )}
                                            <td
                                                className="admin-tabular-nums"
                                                style={{ fontWeight: 700 }}
                                            >
                                                {session.sessionCode}
                                            </td>
                                            <td>{resolveMaterialTitle(session)}</td>
                                            <td>{resolveHostLabel(hostId)}</td>
                                            <td>
                                                <AdminStatusPill
                                                    tone={statusInfo.tone}
                                                    label={statusInfo.label}
                                                />
                                            </td>
                                            <td className="admin-tabular-nums">
                                                {breakdown.total}
                                                {breakdown.guests > 0
                                                    ? ` (${breakdown.guests} guest)`
                                                    : ''}
                                            </td>
                                            <td className="admin-tabular-nums">
                                                {formatIctTimestamp(session.expiresAt)}
                                            </td>
                                            <td>
                                                <AdminRowActions>
                                                    {!isCompleted ? (
                                                        <>
                                                            <AdminRowQuickButton
                                                                label="Extend +24h"
                                                                ariaLabel={`Quick extend session ${session.sessionCode} by 24 hours`}
                                                                icon={
                                                                    <IconClockPlus
                                                                        size={14}
                                                                        stroke={1.8}
                                                                        aria-hidden="true"
                                                                    />
                                                                }
                                                                tone="accent"
                                                                disabled={actionBusy}
                                                                onClick={() =>
                                                                    void handleExtendSession(
                                                                        session
                                                                    )
                                                                }
                                                            />
                                                            <AdminRowQuickButton
                                                                label="Close"
                                                                ariaLabel={`Quick close session ${session.sessionCode}`}
                                                                icon={
                                                                    <IconPlayerStop
                                                                        size={14}
                                                                        stroke={1.8}
                                                                        aria-hidden="true"
                                                                    />
                                                                }
                                                                tone="danger"
                                                                disabled={actionBusy}
                                                                onClick={() =>
                                                                    setConfirmState({
                                                                        kind: 'close-single',
                                                                        session,
                                                                    })
                                                                }
                                                            />
                                                        </>
                                                    ) : (
                                                        <AdminRowQuickButton
                                                            label="Inspect"
                                                            ariaLabel={`Inspect session ${session.sessionCode}`}
                                                            icon={
                                                                <IconEye
                                                                    size={14}
                                                                    stroke={1.8}
                                                                    aria-hidden="true"
                                                                />
                                                            }
                                                            onClick={() =>
                                                                updateRouteState(
                                                                    activeTab,
                                                                    session.sessionCode
                                                                )
                                                            }
                                                        />
                                                    )}
                                                    <AdminRowActionMenu
                                                        label={`More actions for session ${session.sessionCode}`}
                                                        items={menuItems}
                                                        disabled={actionBusy}
                                                    />
                                                </AdminRowActions>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </AdminLedgerTable>
                )}

                {supportsBulkSelection && (
                    <TeacherBulkDock
                        selectedCount={selectedSessions.length}
                        itemLabelSingular="session"
                        itemLabelPlural="sessions"
                        ariaLabel="Bulk session actions"
                        onClear={() => setSelectedSessionCodes([])}
                        actions={[
                            {
                                id: 'bulk-extend-sessions',
                                label: `Extend Selected (+24h)`,
                                tone: 'primary',
                                disabled: actionBusy || selectedSessions.length === 0,
                                onClick: () => {
                                    void handleBulkExtendSelected();
                                },
                            },
                            {
                                id: 'bulk-close-sessions',
                                label: `Close Selected (${selectedSessions.length})`,
                                tone: 'danger',
                                disabled: actionBusy || selectedSessions.length === 0,
                                onClick: () =>
                                    setConfirmState({
                                        kind: 'bulk-close-selected',
                                        targets: selectedSessions,
                                    }),
                            },
                        ]}
                    />
                )}

                <AdminContextualInspector
                    open={Boolean(inspectedSession)}
                    title={
                        inspectedSession
                            ? `Session ${inspectedSession.sessionCode}`
                            : 'Session details'
                    }
                    subtitle={
                        inspectedSession ? resolveMaterialTitle(inspectedSession) : undefined
                    }
                    onClose={() => updateRouteState(activeTab, null)}
                    footer={
                        inspectedSession ? (
                            <div className="admin-wm-group admin-wm-group--between">
                                <div className="admin-wm-group">
                                    {inspectedDerivedStatus !== 'completed' &&
                                        inspectedDerivedStatus !== 'results' && (
                                            <button
                                                type="button"
                                                className="admin-wm-btn admin-wm-btn--soft"
                                                aria-label={`Extend session ${inspectedSession.sessionCode} by 24 hours`}
                                                disabled={actionBusy}
                                                onClick={() =>
                                                    void handleExtendSession(inspectedSession)
                                                }
                                            >
                                                <IconClockPlus
                                                    size={15}
                                                    stroke={1.8}
                                                    aria-hidden="true"
                                                />
                                                <span>Extend (+24h)</span>
                                            </button>
                                        )}
                                    {inspectedDerivedStatus !== 'completed' &&
                                        inspectedDerivedStatus !== 'results' && (
                                            <button
                                                type="button"
                                                className="admin-wm-btn"
                                                aria-label={`Close session ${inspectedSession.sessionCode}`}
                                                disabled={actionBusy}
                                                onClick={() =>
                                                    setConfirmState({
                                                        kind: 'close-single',
                                                        session: inspectedSession,
                                                    })
                                                }
                                            >
                                                <IconPlayerStop
                                                    size={15}
                                                    stroke={1.8}
                                                    aria-hidden="true"
                                                />
                                                <span>Close Session</span>
                                            </button>
                                        )}
                                </div>
                                <button
                                    type="button"
                                    className="admin-wm-btn admin-wm-btn--danger"
                                    aria-label={`Delete session ${inspectedSession.sessionCode}`}
                                    disabled={actionBusy}
                                    onClick={() =>
                                        setConfirmState({
                                            kind: 'delete-single',
                                            session: inspectedSession,
                                        })
                                    }
                                >
                                    <IconTrash size={15} stroke={1.8} aria-hidden="true" />
                                    <span>Delete Session</span>
                                </button>
                            </div>
                        ) : undefined
                    }
                >
                    {inspectedSession && inspectedBreakdown && (
                        <div className="admin-wm-stack">
                            <div className="admin-wm-group">
                                <AdminStatusPill
                                    tone={deriveStatusPresentation(inspectedDerivedStatus).tone}
                                    label={deriveStatusPresentation(inspectedDerivedStatus).label}
                                />
                            </div>

                            <dl className="admin-kv-grid">
                                <div>
                                    <dt>Host</dt>
                                    <dd>
                                        {inspectedHostId ? (
                                            <button
                                                type="button"
                                                className="admin-entity-link"
                                                onClick={() =>
                                                    navigate(
                                                        `${ROUTES.ADMIN_PEOPLE}?inspect=${encodeURIComponent(
                                                            inspectedHostId
                                                        )}`
                                                    )
                                                }
                                            >
                                                {resolveHostLabel(inspectedHostId)}
                                            </button>
                                        ) : (
                                            'Unknown host'
                                        )}
                                    </dd>
                                </div>
                                <div>
                                    <dt>Linked Class</dt>
                                    <dd>
                                        {inspectedSession.classId ? (
                                            <button
                                                type="button"
                                                className="admin-entity-link"
                                                onClick={() =>
                                                    navigate(
                                                        `${ROUTES.ADMIN_ACADEMICS}?tab=classes&inspect=${encodeURIComponent(
                                                            inspectedSession.classId as string
                                                        )}`
                                                    )
                                                }
                                            >
                                                {inspectedClassName || inspectedSession.classId}
                                            </button>
                                        ) : (
                                            'Standalone session'
                                        )}
                                    </dd>
                                </div>
                                <div>
                                    <dt>Active Players</dt>
                                    <dd className="admin-tabular-nums">
                                        {inspectedBreakdown.activeRegistered} registered
                                    </dd>
                                </div>
                                <div>
                                    <dt>Guest Players</dt>
                                    <dd className="admin-tabular-nums">
                                        {inspectedBreakdown.guests} guest
                                    </dd>
                                </div>
                                <div>
                                    <dt>Total Participants</dt>
                                    <dd className="admin-tabular-nums">
                                        {inspectedBreakdown.total}
                                    </dd>
                                </div>
                                <div>
                                    <dt>Expires (ICT)</dt>
                                    <dd className="admin-tabular-nums">
                                        {formatIctTimestamp(inspectedSession.expiresAt)}
                                    </dd>
                                </div>
                                <div>
                                    <dt>Created (ICT)</dt>
                                    <dd className="admin-tabular-nums">
                                        {formatIctTimestamp(inspectedSession.createdAt)}
                                    </dd>
                                </div>
                            </dl>
                        </div>
                    )}
                </AdminContextualInspector>

                {dialogConfig && (
                    <AdminDangerConfirmDialog
                        opened={Boolean(confirmState)}
                        onClose={() => {
                            if (!actionBusy) setConfirmState(null);
                        }}
                        onConfirm={handleConfirmAction}
                        tier={dialogConfig.tier}
                        tone={dialogConfig.tone}
                        title={dialogConfig.title}
                        description={dialogConfig.description}
                        impactItems={dialogConfig.impactItems}
                        safetyNotice={dialogConfig.safetyNotice}
                        confirmationPhrase={dialogConfig.confirmationPhrase}
                        confirmLabel={dialogConfig.confirmLabel}
                        busy={actionBusy}
                    />
                )}
            </div>
        </AdminLayout>
    );
};

export default AdminSessionsPage;
