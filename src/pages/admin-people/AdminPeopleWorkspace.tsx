import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { get, ref } from 'firebase/database';
import {
    IconBan,
    IconCopy,
    IconEye,
    IconInbox,
    IconMail,
    IconRefresh,
    IconSearch,
    IconShieldCheck,
    IconTrash,
    IconUserCheck,
    IconUserPlus,
    IconUsers,
} from '@tabler/icons-react';
import {
    AdminDangerConfirmDialog,
    AdminLedgerTable,
    AdminPageHeader,
    AdminRowActionMenu,
    AdminRowActions,
    AdminRowQuickButton,
    AdminStateBlock,
    AdminStatusPill,
    AdminUnderlineTabs,
    type AdminRowActionItem,
    type AdminStatusTone,
    type AdminUnderlineTabItem,
} from '../../components/admin/shell';
import { InvitationsPanel, type Invitation } from '../../components/admin/InvitationsPanel';
import { RequestsPanel, type StudentRequest } from '../../components/admin/RequestsPanel';
import { NativeDialog } from '../../components/assignment/NativeDialog';
import { toast } from '../../components/modern/ToastNotification';
import { TeacherBulkDock } from '../../components/teacher-ui/TeacherBulkDock';
import { useOptionalAdminShell } from '../../context/AdminShellContext';
import { useAssignments, useInvitations, useStudentRequests, useUserManagement } from '../../hooks/admin';
import { useAuth } from '../../hooks/useAuth';
import { useSecureService } from '../../hooks/useSecureService';
import { requestDeletion } from '../../services/accountDeletionService';
import { createAssignment, removeAssignment } from '../../services/assignmentManager';
import { logAuditEvent } from '../../services/auditService';
import { database } from '../../services/firebase';
import {
    updateUserProfileSecure,
    updateUserRole,
    type AssignableUserRole,
    type UserProfile,
} from '../../services/userService';
import { AdminDeletionsTab } from './AdminDeletionsTab';
import { AdminPersonInspector } from './AdminPersonInspector';
import '../../styles/admin-workspace.css';
import '../../components/admin/admin-warm-matte.css';

type PeopleTabId = 'directory' | 'requests' | 'invitations' | 'deletions';
type RoleFilter = 'all' | 'student' | 'teacher' | 'super_admin' | 'blocked';

const VALID_TABS: readonly PeopleTabId[] = ['directory', 'requests', 'invitations', 'deletions'];

const ROLE_FILTERS: ReadonlyArray<{ id: RoleFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'student', label: 'Students' },
    { id: 'teacher', label: 'Teachers' },
    { id: 'super_admin', label: 'Super Admins' },
    { id: 'blocked', label: 'Blocked' },
];

function parseTabParam(raw: string | null): PeopleTabId {
    if (raw && (VALID_TABS as readonly string[]).includes(raw)) {
        return raw as PeopleTabId;
    }
    return 'directory';
}

function getRolePillMeta(role: UserProfile['role']): { tone: AdminStatusTone; label: string } {
    switch (role) {
        case 'super_admin':
            return { tone: 'info', label: 'Super Admin' };
        case 'teacher':
            return { tone: 'healthy', label: 'Teacher' };
        case 'student':
        default:
            return { tone: 'neutral', label: 'Student' };
    }
}

export const AdminPeopleWorkspace: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const { user } = useAuth();
    const { authContext } = useSecureService();
    const adminShell = useOptionalAdminShell();
    const setShellBadges = adminShell?.setBadges;

    const activeTab = parseTabParam(searchParams.get('tab'));
    const inspectUid = searchParams.get('inspect');

    const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedUids, setSelectedUids] = useState<string[]>([]);
    const [studentIdsByUid, setStudentIdsByUid] = useState<Record<string, string>>({});
    const loadedStudentIdUidsRef = useRef<Set<string>>(new Set());
    const [pendingDeletionsCount, setPendingDeletionsCount] = useState<number>(0);

    const [bulkAssignDialogOpen, setBulkAssignDialogOpen] = useState(false);
    const [bulkTeacherId, setBulkTeacherId] = useState('');
    const [bulkBusy, setBulkBusy] = useState(false);

    // Quick inline row modals (assign, role change, block/unblock, schedule deletion, bulk status)
    const [quickAssignTarget, setQuickAssignTarget] = useState<UserProfile | null>(null);
    const [quickRoleTarget, setQuickRoleTarget] = useState<UserProfile | null>(null);
    const [quickRoleValue, setQuickRoleValue] = useState<AssignableUserRole>('student');
    const [quickStatusTarget, setQuickStatusTarget] = useState<{
        readonly targets: readonly UserProfile[];
        readonly nextStatus: 'active' | 'blocked';
    } | null>(null);
    const [quickDeleteTarget, setQuickDeleteTarget] = useState<UserProfile | null>(null);
    const [quickActionBusy, setQuickActionBusy] = useState(false);

    const assignments = useAssignments();
    const userManagement = useUserManagement({
        activeTab: 'students',
        assignmentsByStudent: assignments.assignmentsByStudent,
        filterByTeacherId: null,
    });
    const studentRequests = useStudentRequests();
    const invitationsHook = useInvitations(user?.uid || authContext?.userId);

    const loadAllData = useCallback(async () => {
        await Promise.allSettled([
            userManagement.loadUsers(),
            assignments.loadAssignments({ force: true }),
            studentRequests.loadRequests(),
            invitationsHook.loadInvitations(),
            get(ref(database, 'deleted_users')).then((snap) => {
                if (!snap.exists()) {
                    setPendingDeletionsCount(0);
                    return;
                }
                const raw = snap.val() as Record<string, { status?: string }>;
                const pending = Object.values(raw || {}).filter((item) => item?.status === 'pending').length;
                setPendingDeletionsCount(pending);
            }),
        ]);
    }, [
        userManagement.loadUsers,
        assignments.loadAssignments,
        studentRequests.loadRequests,
        invitationsHook.loadInvitations,
    ]);

    useEffect(() => {
        void loadAllData();
    }, [loadAllData]);

    // Load student_identifiers/{uid} (RTDB rule is per-$uid) once per student using a ref guard
    useEffect(() => {
        const studentUids = userManagement.users
            .filter((u) => u.role === 'student' && !loadedStudentIdUidsRef.current.has(u.uid))
            .slice(0, 60)
            .map((u) => u.uid);

        if (studentUids.length === 0) return;
        studentUids.forEach((uid) => loadedStudentIdUidsRef.current.add(uid));

        let cancelled = false;
        void Promise.allSettled(
            studentUids.map(async (uid) => {
                const snap = await get(ref(database, `student_identifiers/${uid}`));
                if (!snap.exists()) return [uid, ''] as const;
                const val = snap.val();
                const id =
                    typeof val === 'string'
                        ? val.trim()
                        : typeof val?.studentId === 'string'
                            ? val.studentId.trim()
                            : '';
                return [uid, id] as const;
            })
        ).then((results) => {
            if (cancelled) return;
            const nextPatch: Record<string, string> = {};
            results.forEach((res) => {
                if (res.status === 'fulfilled') {
                    const [uid, id] = res.value;
                    nextPatch[uid] = id;
                }
            });
            if (Object.keys(nextPatch).length > 0) {
                setStudentIdsByUid((current) => ({ ...current, ...nextPatch }));
            }
        });

        return () => {
            cancelled = true;
        };
    }, [userManagement.users]);

    const pendingRequestsCount = useMemo(
        () => studentRequests.requests.filter((r) => r.status === 'pending').length,
        [studentRequests.requests]
    );

    useEffect(() => {
        setShellBadges?.({
            people: pendingRequestsCount + pendingDeletionsCount,
        });
    }, [setShellBadges, pendingRequestsCount, pendingDeletionsCount]);

    const teachers = useMemo(
        () =>
            userManagement.users.filter(
                (u) => u.role === 'teacher' || u.role === 'super_admin'
            ),
        [userManagement.users]
    );

    const teacherNameById = useMemo(
        () =>
            new Map(
                teachers.map((t) => [t.uid, t.displayName || t.email || t.uid])
            ),
        [teachers]
    );

    const directoryUsers = useMemo(() => {
        let list = userManagement.users;
        if (roleFilter === 'blocked') {
            list = list.filter((u) => u.status === 'blocked');
        } else if (roleFilter !== 'all') {
            list = list.filter((u) => u.role === roleFilter);
        }

        const needle = searchQuery.trim().toLowerCase();
        if (needle) {
            list = list.filter((u) => {
                const sid = (studentIdsByUid[u.uid] || '').toLowerCase();
                return (
                    (u.displayName || '').toLowerCase().includes(needle) ||
                    (u.email || '').toLowerCase().includes(needle) ||
                    u.uid.toLowerCase().includes(needle) ||
                    sid.includes(needle)
                );
            });
        }
        return list;
    }, [userManagement.users, roleFilter, searchQuery, studentIdsByUid]);

    const inspectedPerson = useMemo(() => {
        if (!inspectUid) return null;
        return userManagement.users.find((u) => u.uid === inspectUid) || null;
    }, [inspectUid, userManagement.users]);

    const handleTabChange = (nextTab: PeopleTabId) => {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.set('tab', nextTab);
        setSearchParams(nextParams);
    };

    const handleOpenInspector = (uid: string) => {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.set('inspect', uid);
        setSearchParams(nextParams);
    };

    const handleCloseInspector = () => {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('inspect');
        setSearchParams(nextParams);
    };

    const visibleUidSet = useMemo(
        () => new Set(directoryUsers.map((u) => u.uid)),
        [directoryUsers]
    );

    const activeSelectedUids = useMemo(
        () => selectedUids.filter((uid) => visibleUidSet.has(uid)),
        [selectedUids, visibleUidSet]
    );

    const allVisibleSelected =
        directoryUsers.length > 0 && activeSelectedUids.length === directoryUsers.length;

    const toggleSelectAll = () => {
        if (allVisibleSelected) {
            setSelectedUids([]);
        } else {
            setSelectedUids(directoryUsers.map((u) => u.uid));
        }
    };

    const toggleSelectRow = (uid: string) => {
        setSelectedUids((current) =>
            current.includes(uid) ? current.filter((item) => item !== uid) : [...current, uid]
        );
    };

    const handleBulkAssignTeacher = async () => {
        if (!bulkTeacherId || activeSelectedUids.length === 0) return;
        const adminUid = user?.uid || authContext?.userId;
        if (!adminUid) {
            toast.error('Administrator identity is required for bulk assignment.');
            return;
        }
        setBulkBusy(true);
        let assigned = 0;
        let skipped = 0;
        let failed = 0;
        try {
            const selectedUsers = directoryUsers.filter((u) => activeSelectedUids.includes(u.uid));
            for (const person of selectedUsers) {
                if (
                    person.role !== 'student' ||
                    person.isSyntheticProbe ||
                    person.uid === adminUid
                ) {
                    skipped += 1;
                    continue;
                }
                const result = await createAssignment(person.uid, bulkTeacherId, adminUid);
                if (result.success) {
                    assigned += 1;
                    logAuditEvent(
                        {
                            action: 'CREATE',
                            target: 'assignment',
                            targetId: result.assignmentId || `${bulkTeacherId}:${person.uid}`,
                            details: {
                                studentId: person.uid,
                                teacherId: bulkTeacherId,
                                bulk: true,
                            },
                        },
                        authContext
                    );
                } else if (result.error?.toLowerCase().includes('already exists')) {
                    skipped += 1;
                } else {
                    failed += 1;
                }
            }
            await assignments.loadAssignments({ force: true });
            setBulkAssignDialogOpen(false);
            setBulkTeacherId('');
            setSelectedUids([]);

            if (failed > 0) {
                toast.warning(
                    `Bulk assignment partial: ${assigned} assigned, ${skipped} skipped, ${failed} failed.`
                );
            } else {
                toast.success(
                    `Assigned ${assigned} ${assigned === 1 ? 'student' : 'students'}${skipped > 0 ? ` (${skipped} skipped)` : ''}.`
                );
            }
        } finally {
            setBulkBusy(false);
        }
    };

    const handleBulkReleaseAssignments = async () => {
        if (activeSelectedUids.length === 0) return;
        setBulkBusy(true);
        let released = 0;
        let failed = 0;
        try {
            const usersByUid = new Map(directoryUsers.map((u) => [u.uid, u]));
            for (const uid of activeSelectedUids) {
                const candidate = usersByUid.get(uid);
                if (
                    uid === currentAdminUid ||
                    candidate?.isSyntheticProbe ||
                    candidate?.role === 'super_admin'
                ) {
                    continue;
                }
                const studentLinks = assignments.assignmentsByStudent[uid] || [];
                for (const link of studentLinks) {
                    const result = await removeAssignment(link.id, 'Bulk release by administrator');
                    if (result.success) {
                        released += 1;
                        logAuditEvent(
                            {
                                action: 'DELETE',
                                target: 'assignment',
                                targetId: link.id,
                                details: {
                                    studentId: link.studentId,
                                    teacherId: link.teacherId,
                                    bulk: true,
                                },
                            },
                            authContext
                        );
                    } else {
                        failed += 1;
                    }
                }
            }
            await assignments.loadAssignments({ force: true });
            setSelectedUids([]);

            if (released === 0 && failed === 0) {
                toast.info('No active teacher assignments found for selected accounts.');
            } else if (failed > 0) {
                toast.warning(`Released ${released} assignments; ${failed} failed.`);
            } else {
                toast.success(`Released ${released} teacher ${released === 1 ? 'assignment' : 'assignments'}.`);
            }
        } finally {
            setBulkBusy(false);
        }
    };

    const currentAdminUid = user?.uid || authContext?.userId || '';

    const handleConfirmQuickStatus = async () => {
        if (!quickStatusTarget) return;
        const { targets, nextStatus } = quickStatusTarget;
        setQuickActionBusy(true);
        let updated = 0;
        let skipped = 0;
        let failed = 0;
        try {
            for (const target of targets) {
                if (
                    target.isSyntheticProbe ||
                    target.uid === currentAdminUid ||
                    target.role === 'super_admin'
                ) {
                    skipped += 1;
                    continue;
                }
                if ((target.status === 'blocked' ? 'blocked' : 'active') === nextStatus) {
                    skipped += 1;
                    continue;
                }
                try {
                    await updateUserProfileSecure(
                        target.uid,
                        { status: nextStatus },
                        nextStatus === 'blocked'
                    );
                    logAuditEvent(
                        {
                            action: 'STATUS_CHANGE',
                            target: 'user',
                            targetId: target.uid,
                            details: {
                                oldStatus: target.status || 'active',
                                newStatus: nextStatus,
                                bulk: targets.length > 1,
                            },
                        },
                        authContext
                    );
                    updated += 1;
                } catch {
                    failed += 1;
                }
            }
            setQuickStatusTarget(null);
            setSelectedUids([]);
            await userManagement.loadUsers();

            const verb = nextStatus === 'blocked' ? 'Blocked' : 'Unblocked';
            if (failed > 0) {
                toast.warning(`${verb} ${updated} account(s); ${skipped} skipped, ${failed} failed.`);
            } else if (updated === 0) {
                toast.info(`No eligible accounts changed (${skipped} skipped).`);
            } else {
                toast.success(
                    `${verb} ${updated} ${updated === 1 ? 'account' : 'accounts'}${skipped > 0 ? ` (${skipped} skipped)` : ''}.`
                );
            }
        } finally {
            setQuickActionBusy(false);
        }
    };

    const handleConfirmQuickRole = async () => {
        if (!quickRoleTarget) return;
        if (
            quickRoleTarget.isSyntheticProbe ||
            quickRoleTarget.uid === currentAdminUid ||
            quickRoleTarget.role === 'super_admin'
        ) {
            toast.error('This account role is locked.');
            setQuickRoleTarget(null);
            return;
        }
        if (quickRoleValue === quickRoleTarget.role) {
            setQuickRoleTarget(null);
            return;
        }
        setQuickActionBusy(true);
        try {
            await updateUserRole(quickRoleTarget.uid, quickRoleValue, authContext);
            toast.success(
                `Updated role for ${quickRoleTarget.displayName || quickRoleTarget.email} to ${quickRoleValue}.`
            );
            setQuickRoleTarget(null);
            await userManagement.loadUsers();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to update user role.');
        } finally {
            setQuickActionBusy(false);
        }
    };

    const handleConfirmQuickDelete = async () => {
        if (!quickDeleteTarget) return;
        if (
            quickDeleteTarget.isSyntheticProbe ||
            quickDeleteTarget.uid === currentAdminUid ||
            quickDeleteTarget.role === 'super_admin'
        ) {
            toast.error('This account cannot be scheduled for deletion.');
            setQuickDeleteTarget(null);
            return;
        }
        setQuickActionBusy(true);
        try {
            await requestDeletion(quickDeleteTarget.uid, 'Scheduled by administrator');
            logAuditEvent(
                {
                    action: 'UPDATE',
                    target: 'account_deletion',
                    targetId: quickDeleteTarget.uid,
                    details: { status: 'pending', gracePeriodDays: 30 },
                },
                authContext
            );
            toast.warning(
                `Scheduled account deletion for ${quickDeleteTarget.email || quickDeleteTarget.uid} (30-day grace period).`
            );
            setQuickDeleteTarget(null);
            await loadAllData();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to schedule deletion.');
        } finally {
            setQuickActionBusy(false);
        }
    };

    const handleConfirmQuickAssignSingle = async () => {
        if (!quickAssignTarget || !bulkTeacherId) return;
        if (!currentAdminUid) {
            toast.error('Administrator identity is required to assign a teacher.');
            return;
        }
        setBulkBusy(true);
        try {
            const result = await createAssignment(quickAssignTarget.uid, bulkTeacherId, currentAdminUid);
            if (!result.success) {
                throw new Error(result.error || 'Could not assign teacher.');
            }
            logAuditEvent(
                {
                    action: 'CREATE',
                    target: 'assignment',
                    targetId: result.assignmentId || `${bulkTeacherId}:${quickAssignTarget.uid}`,
                    details: { studentId: quickAssignTarget.uid, teacherId: bulkTeacherId },
                },
                authContext
            );
            toast.success(`Assigned teacher to ${quickAssignTarget.displayName || quickAssignTarget.email}.`);
            setQuickAssignTarget(null);
            setBulkTeacherId('');
            await assignments.loadAssignments({ force: true });
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to assign teacher.');
        } finally {
            setBulkBusy(false);
        }
    };

    const handleCopyUserUid = async (uid: string) => {
        try {
            await navigator.clipboard.writeText(uid);
            toast.success('Copied user UID.');
        } catch {
            toast.error('Clipboard access is unavailable.');
        }
    };

    const handleApproveRequest = async (requestId: string) => {
        const adminUid = user?.uid || authContext?.userId;
        if (!adminUid) {
            toast.error('Administrator identity is required to approve requests.');
            return;
        }
        try {
            await studentRequests.approveRequest(requestId, adminUid);
            logAuditEvent(
                {
                    action: 'UPDATE',
                    target: 'student_request',
                    targetId: requestId,
                    details: { status: 'approved' },
                },
                authContext
            );
            toast.success('Approved student assignment request.');
            await assignments.loadAssignments({ force: true });
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to approve request.');
        }
    };

    const handleDenyRequest = async (requestId: string) => {
        const adminUid = user?.uid || authContext?.userId;
        if (!adminUid) {
            toast.error('Administrator identity is required to deny requests.');
            return;
        }
        try {
            await studentRequests.denyRequest(requestId, adminUid);
            logAuditEvent(
                {
                    action: 'UPDATE',
                    target: 'student_request',
                    targetId: requestId,
                    details: { status: 'denied' },
                },
                authContext
            );
            toast.info('Denied student assignment request.');
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to deny request.');
        }
    };

    const handleGenerateInvite = async (expiresInDays: number = 7) => {
        const generate = invitationsHook.generateInvite as unknown as (
            days: number
        ) => Promise<{ success: boolean; inviteCode?: string; error?: string }>;
        const result = await generate(expiresInDays);
        if (result.success) {
            toast.success(`Generated teacher invitation ${result.inviteCode || ''}.`);
        } else {
            toast.error(result.error || 'Failed to generate invitation.');
        }
    };

    const handleRevokeInvite = async (code: string) => {
        try {
            await invitationsHook.revokeInvite(code);
            logAuditEvent(
                {
                    action: 'UPDATE',
                    target: 'invitation',
                    targetId: code,
                    details: { status: 'revoked' },
                },
                authContext
            );
            toast.info(`Revoked invitation ${code}.`);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to revoke invitation.');
        }
    };

    const normalizedInvitations: Invitation[] = useMemo(
        () =>
            invitationsHook.invitations.map((item) => {
                const raw = item as unknown as Record<string, unknown>;
                const code = String(raw.code ?? item.inviteCode ?? item.id ?? '');
                const status = (raw.status ?? 'active') as Invitation['status'];
                return {
                    code,
                    status,
                    createdAt: Number(raw.createdAt ?? 0),
                    expiresAt: Number(raw.expiresAt ?? 0),
                    usedAt: typeof raw.redeemedAt === 'number' ? raw.redeemedAt : undefined,
                    usedBy: typeof raw.redeemedBy === 'string' ? raw.redeemedBy : undefined,
                };
            }),
        [invitationsHook.invitations]
    );

    const normalizedRequests: StudentRequest[] = useMemo(
        () =>
            studentRequests.requests.map((req) => ({
                id: req.id,
                teacherId: req.teacherId,
                studentEmail: req.studentEmail,
                status: req.status,
                createdAt: req.requestedAt,
                approvedAt: req.status === 'approved' ? req.respondedAt : undefined,
                approvedBy: req.status === 'approved' ? req.respondedBy : undefined,
                deniedAt: req.status === 'denied' ? req.respondedAt : undefined,
                deniedBy: req.status === 'denied' ? req.respondedBy : undefined,
            })),
        [studentRequests.requests]
    );

    const tabItems: AdminUnderlineTabItem<PeopleTabId>[] = [
        {
            id: 'directory',
            label: 'Directory',
            icon: <IconUsers size={16} stroke={1.8} aria-hidden="true" />,
            count: userManagement.users.length,
        },
        {
            id: 'requests',
            label: 'Requests',
            icon: <IconInbox size={16} stroke={1.8} aria-hidden="true" />,
            count: pendingRequestsCount,
        },
        {
            id: 'invitations',
            label: 'Invitations',
            icon: <IconMail size={16} stroke={1.8} aria-hidden="true" />,
            count: normalizedInvitations.filter((inv) => inv.status === 'active').length,
        },
        {
            id: 'deletions',
            label: 'Deletions',
            icon: <IconTrash size={16} stroke={1.8} aria-hidden="true" />,
            count: pendingDeletionsCount,
        },
    ];

    return (
        <div className="admin-workspace-stage">
            <AdminPageHeader
                title="People & Access"
                meta={
                    <span className="admin-tabular-nums">
                        {userManagement.users.length} accounts
                    </span>
                }
                actions={
                    <button
                        type="button"
                        className="admin-wm-btn"
                        onClick={() => void loadAllData()}
                        disabled={userManagement.loading}
                    >
                        <IconRefresh size={15} stroke={1.85} aria-hidden="true" />
                        <span>Refresh</span>
                    </button>
                }
            />

            <AdminUnderlineTabs
                items={tabItems}
                activeId={activeTab}
                onChange={handleTabChange}
                ariaLabel="People and access sections"
            />

            {activeTab === 'directory' && (
                <section className="admin-wm-stack" aria-label="User directory">
                    <div className="admin-sheet admin-wm-stack">
                        <div className="admin-wm-group admin-wm-group--between">
                            <div className="admin-chip-row" role="group" aria-label="Filter by role">
                                {ROLE_FILTERS.map((filter) => (
                                    <button
                                        key={filter.id}
                                        type="button"
                                        className="admin-chip"
                                        aria-pressed={roleFilter === filter.id}
                                        onClick={() => setRoleFilter(filter.id)}
                                    >
                                        {filter.label}
                                    </button>
                                ))}
                            </div>

                            <div className="admin-wm-input-wrap" style={{ minWidth: '240px', flex: '0 1 320px' }}>
                                <span className="admin-wm-input-icon" aria-hidden="true">
                                    <IconSearch size={15} stroke={1.85} />
                                </span>
                                <input
                                    type="search"
                                    aria-label="Search accounts"
                                    placeholder="Search name, email, UID, or Student ID..."
                                    className="admin-wm-input admin-wm-input--with-icon"
                                    value={searchQuery}
                                    onChange={(event) => setSearchQuery(event.target.value)}
                                />
                            </div>
                        </div>
                    </div>

                    {userManagement.error ? (
                        <AdminStateBlock
                            variant="error"
                            title="Could not load accounts"
                            detail={userManagement.error}
                            onRetry={() => void userManagement.loadUsers()}
                        />
                    ) : userManagement.loading && userManagement.users.length === 0 ? (
                        <AdminStateBlock variant="loading" title="Loading accounts" />
                    ) : directoryUsers.length === 0 ? (
                        <AdminStateBlock
                            variant="empty"
                            title="No accounts match your filter"
                        />
                    ) : (
                        <AdminLedgerTable label="Accounts directory">
                            <table>
                                <thead>
                                    <tr>
                                        <th style={{ width: '40px' }}>
                                            <input
                                                type="checkbox"
                                                aria-label="Select all visible accounts"
                                                checked={allVisibleSelected}
                                                onChange={toggleSelectAll}
                                            />
                                        </th>
                                        <th>Account</th>
                                        <th>Role</th>
                                        <th>Student ID</th>
                                        <th>Teacher Oversight</th>
                                        <th>Status</th>
                                        <th style={{ textAlign: 'right' }}>Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {directoryUsers.map((person) => {
                                        const roleMeta = getRolePillMeta(person.role);
                                        const personAssignments =
                                            assignments.assignmentsByStudent[person.uid] || [];
                                        const assignedTeachers = personAssignments.map(
                                            (a) => teacherNameById.get(a.teacherId) || a.teacherId
                                        );
                                        const isChecked = activeSelectedUids.includes(person.uid);
                                        const sid = studentIdsByUid[person.uid];
                                        const isBlocked = person.status === 'blocked';
                                        const isLocked =
                                            person.isSyntheticProbe === true ||
                                            person.uid === currentAdminUid ||
                                            person.role === 'super_admin';

                                        const rowMenuItems: AdminRowActionItem[] = [
                                            {
                                                id: 'inspect',
                                                label: 'Inspect & Edit',
                                                icon: <IconEye size={15} stroke={1.85} />,
                                                onSelect: () => handleOpenInspector(person.uid),
                                            },
                                            {
                                                id: 'role',
                                                label: 'Change Role',
                                                icon: <IconShieldCheck size={15} stroke={1.85} />,
                                                disabled: isLocked,
                                                onSelect: () => {
                                                    setQuickRoleTarget(person);
                                                    setQuickRoleValue(
                                                        person.role === 'teacher' ? 'student' : 'teacher'
                                                    );
                                                },
                                            },
                                            {
                                                id: 'copy-uid',
                                                label: 'Copy UID',
                                                icon: <IconCopy size={15} stroke={1.85} />,
                                                onSelect: () => void handleCopyUserUid(person.uid),
                                            },
                                            {
                                                id: 'delete',
                                                label: 'Schedule Deletion',
                                                icon: <IconTrash size={15} stroke={1.85} />,
                                                tone: 'danger',
                                                dividerBefore: true,
                                                disabled: isLocked,
                                                onSelect: () => setQuickDeleteTarget(person),
                                            },
                                        ];

                                        return (
                                            <tr key={person.uid}>
                                                <td>
                                                    <input
                                                        type="checkbox"
                                                        aria-label={`Select ${person.displayName || person.email}`}
                                                        checked={isChecked}
                                                        onChange={() => toggleSelectRow(person.uid)}
                                                    />
                                                </td>
                                                <td>
                                                    <button
                                                        type="button"
                                                        className="admin-entity-link"
                                                        onClick={() => handleOpenInspector(person.uid)}
                                                    >
                                                        {person.displayName || person.email || person.uid}
                                                    </button>
                                                    <div className="admin-wm-dim">{person.email}</div>
                                                </td>
                                                <td>
                                                    <div className="admin-wm-group" style={{ gap: '6px' }}>
                                                        <AdminStatusPill
                                                            tone={roleMeta.tone}
                                                            label={roleMeta.label}
                                                        />
                                                        {person.isSyntheticProbe && (
                                                            <AdminStatusPill
                                                                tone="info"
                                                                label="Synthetic Probe"
                                                            />
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="admin-tabular-nums">
                                                    {sid ? <code>{sid}</code> : <span className="admin-wm-dim">—</span>}
                                                </td>
                                                <td>
                                                    {person.role === 'student' ? (
                                                        assignedTeachers.length > 0 ? (
                                                            <span>{assignedTeachers.join(', ')}</span>
                                                        ) : (
                                                            <span className="admin-wm-dim">Unassigned</span>
                                                        )
                                                    ) : (
                                                        <span className="admin-wm-dim">—</span>
                                                    )}
                                                </td>
                                                <td>
                                                    <AdminStatusPill
                                                        tone={isBlocked ? 'danger' : 'healthy'}
                                                        label={isBlocked ? 'Blocked' : 'Active'}
                                                    />
                                                </td>
                                                <td style={{ textAlign: 'right' }}>
                                                    <AdminRowActions>
                                                        {person.role === 'student' && !person.isSyntheticProbe && (
                                                            <AdminRowQuickButton
                                                                label="Assign"
                                                                tone="accent"
                                                                icon={<IconUserPlus size={14} stroke={1.9} aria-hidden="true" />}
                                                                onClick={() => {
                                                                    setBulkTeacherId('');
                                                                    setQuickAssignTarget(person);
                                                                }}
                                                            />
                                                        )}
                                                        <AdminRowQuickButton
                                                            label={isBlocked ? 'Unblock' : 'Block'}
                                                            tone={isBlocked ? 'accent' : 'danger'}
                                                            icon={
                                                                isBlocked ? (
                                                                    <IconUserCheck size={14} stroke={1.9} aria-hidden="true" />
                                                                ) : (
                                                                    <IconBan size={14} stroke={1.9} aria-hidden="true" />
                                                                )
                                                            }
                                                            disabled={isLocked}
                                                            onClick={() =>
                                                                setQuickStatusTarget({
                                                                    targets: [person],
                                                                    nextStatus: isBlocked ? 'active' : 'blocked',
                                                                })
                                                            }
                                                        />
                                                        <AdminRowActionMenu
                                                            label={`More actions for ${person.displayName || person.email}`}
                                                            items={rowMenuItems}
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

                    <TeacherBulkDock
                        selectedCount={activeSelectedUids.length}
                        itemLabelSingular="account"
                        itemLabelPlural="accounts"
                        onClear={() => setSelectedUids([])}
                        actions={[
                            {
                                id: 'assign-teacher',
                                label: 'Assign Teacher',
                                tone: 'primary',
                                disabled: bulkBusy,
                                onClick: () => setBulkAssignDialogOpen(true),
                            },
                            {
                                id: 'release-assignment',
                                label: 'Release Assignment',
                                disabled: bulkBusy,
                                onClick: () => void handleBulkReleaseAssignments(),
                            },
                            {
                                id: 'bulk-block',
                                label: 'Block Selected',
                                tone: 'danger',
                                disabled: bulkBusy || quickActionBusy,
                                onClick: () =>
                                    setQuickStatusTarget({
                                        targets: directoryUsers.filter((u) =>
                                            activeSelectedUids.includes(u.uid)
                                        ),
                                        nextStatus: 'blocked',
                                    }),
                            },
                            {
                                id: 'bulk-unblock',
                                label: 'Unblock Selected',
                                disabled: bulkBusy || quickActionBusy,
                                onClick: () =>
                                    setQuickStatusTarget({
                                        targets: directoryUsers.filter((u) =>
                                            activeSelectedUids.includes(u.uid)
                                        ),
                                        nextStatus: 'active',
                                    }),
                            },
                        ]}
                    />
                </section>
            )}

            {activeTab === 'requests' && (
                <RequestsPanel
                    requests={normalizedRequests}
                    users={userManagement.users}
                    loading={studentRequests.loading}
                    onApprove={handleApproveRequest}
                    onDeny={handleDenyRequest}
                />
            )}

            {activeTab === 'invitations' && (
                <InvitationsPanel
                    invitations={normalizedInvitations}
                    loading={invitationsHook.loading}
                    onGenerate={handleGenerateInvite}
                    onRevoke={handleRevokeInvite}
                />
            )}

            {activeTab === 'deletions' && (
                <AdminDeletionsTab onPendingCountChange={setPendingDeletionsCount} />
            )}

            {/* Contextual Person Inspector */}
            <AdminPersonInspector
                person={inspectedPerson}
                open={Boolean(inspectedPerson)}
                onClose={handleCloseInspector}
                teachers={teachers}
                studentAssignments={
                    inspectedPerson
                        ? assignments.assignmentsByStudent[inspectedPerson.uid] || []
                        : []
                }
                initialStudentId={
                    inspectedPerson ? studentIdsByUid[inspectedPerson.uid] || null : null
                }
                onPersonMutated={userManagement.loadUsers}
                onAssignmentsMutated={() => assignments.loadAssignments({ force: true })}
            />

            {/* Bulk or Quick Single Assign Teacher Dialog */}
            <NativeDialog
                opened={bulkAssignDialogOpen || Boolean(quickAssignTarget)}
                onClose={() => {
                    setBulkAssignDialogOpen(false);
                    setQuickAssignTarget(null);
                }}
                title={
                    quickAssignTarget
                        ? `Assign Teacher to ${quickAssignTarget.displayName || quickAssignTarget.email}`
                        : 'Assign Teacher'
                }
                size="sm"
                busy={bulkBusy}
                footer={
                    <div className="admin-wm-group admin-wm-group--end">
                        <button
                            type="button"
                            className="admin-wm-btn"
                            disabled={bulkBusy}
                            onClick={() => {
                                setBulkAssignDialogOpen(false);
                                setQuickAssignTarget(null);
                            }}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="admin-wm-btn admin-wm-btn--primary"
                            disabled={!bulkTeacherId || bulkBusy}
                            onClick={() =>
                                void (quickAssignTarget
                                    ? handleConfirmQuickAssignSingle()
                                    : handleBulkAssignTeacher())
                            }
                        >
                            {bulkBusy
                                ? 'Assigning...'
                                : quickAssignTarget
                                  ? 'Assign Teacher'
                                  : 'Assign Selected'}
                        </button>
                    </div>
                }
            >
                <div className="admin-wm-stack">
                    <p className="admin-wm-muted" style={{ margin: 0 }}>
                        {quickAssignTarget
                            ? `Assign a teacher to ${quickAssignTarget.displayName || quickAssignTarget.email}.`
                            : `Assign a teacher to ${activeSelectedUids.length} selected ${activeSelectedUids.length === 1 ? 'account' : 'accounts'} (non-student and synthetic probe accounts are skipped).`}
                    </p>
                    <div className="admin-wm-field">
                        <label htmlFor="bulk-teacher-select" className="admin-wm-label">
                            Teacher
                        </label>
                        <select
                            id="bulk-teacher-select"
                            className="admin-wm-select"
                            value={bulkTeacherId}
                            onChange={(event) => setBulkTeacherId(event.target.value)}
                            disabled={bulkBusy}
                        >
                            <option value="">Select teacher...</option>
                            {teachers.map((teacher) => (
                                <option key={teacher.uid} value={teacher.uid}>
                                    {teacher.displayName || teacher.email}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>
            </NativeDialog>

            {/* Tier-1 Quick Change Role Confirmation */}
            <AdminDangerConfirmDialog
                opened={Boolean(quickRoleTarget)}
                onClose={() => setQuickRoleTarget(null)}
                onConfirm={handleConfirmQuickRole}
                tier="standard"
                title={
                    quickRoleTarget
                        ? `Change Role — ${quickRoleTarget.displayName || quickRoleTarget.email}`
                        : 'Change Role'
                }
                description={
                    <div className="admin-wm-stack">
                        <p className="admin-wm-muted" style={{ margin: 0 }}>
                            Select the target role for this account. Only Student and Teacher roles can be assigned from Admin.
                        </p>
                        <div className="admin-wm-field">
                            <label htmlFor="quick-role-select" className="admin-wm-label">
                                Account Role
                            </label>
                            <select
                                id="quick-role-select"
                                className="admin-wm-select"
                                value={quickRoleValue}
                                onChange={(event) =>
                                    setQuickRoleValue(event.target.value as AssignableUserRole)
                                }
                                disabled={quickActionBusy}
                            >
                                <option value="student">Student</option>
                                <option value="teacher">Teacher</option>
                            </select>
                        </div>
                    </div>
                }
                impactItems={
                    quickRoleTarget
                        ? [
                              {
                                  label: 'Account',
                                  value: quickRoleTarget.email || quickRoleTarget.uid,
                              },
                              {
                                  label: 'Current Role',
                                  value: getRolePillMeta(quickRoleTarget.role).label,
                              },
                              {
                                  label: 'Next Role',
                                  value: getRolePillMeta(quickRoleValue).label,
                                  tone: quickRoleValue === 'teacher' ? 'warning' : 'neutral',
                              },
                          ]
                        : undefined
                }
                safetyNotice="Forces re-authentication on active sessions for this account and records an audit entry. Super Admin privileges are managed via Firebase Admin only."
                confirmLabel="Save Role"
                confirmDisabled={
                    !quickRoleTarget || quickRoleValue === quickRoleTarget.role
                }
                tone="warning"
                busy={quickActionBusy}
                busyMessage="Updating account role..."
            />

            {/* Quick Single / Bulk Block & Unblock Confirmation */}
            <AdminDangerConfirmDialog
                opened={Boolean(quickStatusTarget)}
                onClose={() => setQuickStatusTarget(null)}
                onConfirm={handleConfirmQuickStatus}
                tier="standard"
                title={
                    quickStatusTarget?.nextStatus === 'blocked'
                        ? quickStatusTarget.targets.length > 1
                            ? `Block ${quickStatusTarget.targets.length} selected accounts`
                            : `Block ${quickStatusTarget.targets[0]?.email || quickStatusTarget.targets[0]?.uid}`
                        : (quickStatusTarget?.targets.length ?? 0) > 1
                          ? `Unblock ${quickStatusTarget?.targets.length} selected accounts`
                          : `Unblock ${quickStatusTarget?.targets[0]?.email || quickStatusTarget?.targets[0]?.uid}`
                }
                description={
                    quickStatusTarget?.nextStatus === 'blocked'
                        ? 'Blocks access immediately and records an audit entry for each updated account. Self and synthetic probe accounts are skipped.'
                        : 'Restores active access and records an audit entry for each updated account.'
                }
                impactItems={
                    quickStatusTarget
                        ? [
                              {
                                  label: 'Selected Accounts',
                                  value: String(quickStatusTarget.targets.length),
                                  tone:
                                      quickStatusTarget.nextStatus === 'blocked'
                                          ? 'danger'
                                          : 'success',
                              },
                              {
                                  label: 'Next Status',
                                  value:
                                      quickStatusTarget.nextStatus === 'blocked'
                                          ? 'Blocked'
                                          : 'Active',
                                  tone:
                                      quickStatusTarget.nextStatus === 'blocked'
                                          ? 'danger'
                                          : 'success',
                              },
                          ]
                        : undefined
                }
                confirmLabel={
                    quickStatusTarget?.nextStatus === 'blocked'
                        ? 'Block Account(s)'
                        : 'Unblock Account(s)'
                }
                tone={quickStatusTarget?.nextStatus === 'blocked' ? 'danger' : 'primary'}
                busy={quickActionBusy}
                busyMessage="Updating account status..."
            />

            {/* Quick Row Schedule Deletion Confirmation */}
            <AdminDangerConfirmDialog
                opened={Boolean(quickDeleteTarget)}
                onClose={() => setQuickDeleteTarget(null)}
                onConfirm={handleConfirmQuickDelete}
                tier="high-impact"
                title="Schedule Account Deletion"
                description="Places this account into the 30-day deletion grace period under deleted_users. Permanent RTDB removal remains a separate Tier-2 action."
                impactItems={
                    quickDeleteTarget
                        ? [
                              {
                                  label: 'Account',
                                  value: quickDeleteTarget.email || quickDeleteTarget.uid,
                                  tone: 'danger',
                              },
                              { label: 'Grace Period', value: '30 days', tone: 'warning' },
                          ]
                        : undefined
                }
                safetyNotice="You can cancel the scheduled deletion at any time during the 30-day grace window from the Deletions tab."
                confirmationPhrase={
                    quickDeleteTarget
                        ? `SCHEDULE DELETE ${quickDeleteTarget.email || quickDeleteTarget.uid}`
                        : ''
                }
                confirmLabel="Schedule Deletion"
                busy={quickActionBusy}
                busyMessage="Scheduling account deletion..."
            />
        </div>
    );
};
