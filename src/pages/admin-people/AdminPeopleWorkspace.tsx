import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { get, ref } from 'firebase/database';
import {
    IconInbox,
    IconMail,
    IconRefresh,
    IconSearch,
    IconTrash,
    IconUsers,
} from '@tabler/icons-react';
import {
    AdminLedgerTable,
    AdminPageHeader,
    AdminStateBlock,
    AdminStatusPill,
    AdminUnderlineTabs,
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
import { createAssignment, removeAssignment } from '../../services/assignmentManager';
import { logAuditEvent } from '../../services/auditService';
import { database } from '../../services/firebase';
import type { UserProfile } from '../../services/userService';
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

    const activeTab = parseTabParam(searchParams.get('tab'));
    const inspectUid = searchParams.get('inspect');

    const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedUids, setSelectedUids] = useState<string[]>([]);
    const [studentIdsByUid, setStudentIdsByUid] = useState<Record<string, string>>({});
    const [pendingDeletionsCount, setPendingDeletionsCount] = useState<number>(0);

    const [bulkAssignDialogOpen, setBulkAssignDialogOpen] = useState(false);
    const [bulkTeacherId, setBulkTeacherId] = useState('');
    const [bulkBusy, setBulkBusy] = useState(false);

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

    // Load student_identifiers/{uid} for visible students cleanly
    useEffect(() => {
        const studentUids = userManagement.users
            .filter((u) => u.role === 'student' && !(u.uid in studentIdsByUid))
            .slice(0, 60)
            .map((u) => u.uid);

        if (studentUids.length === 0) return;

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
    }, [userManagement.users, studentIdsByUid]);

    const pendingRequestsCount = useMemo(
        () => studentRequests.requests.filter((r) => r.status === 'pending').length,
        [studentRequests.requests]
    );

    useEffect(() => {
        adminShell?.setBadges({
            people: pendingRequestsCount + pendingDeletionsCount,
        });
    }, [adminShell, pendingRequestsCount, pendingDeletionsCount]);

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
                if (person.role !== 'student' || person.isSyntheticProbe) {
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
                if (usersByUid.get(uid)?.isSyntheticProbe) {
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
                                                        tone={person.status === 'blocked' ? 'danger' : 'healthy'}
                                                        label={person.status === 'blocked' ? 'Blocked' : 'Active'}
                                                    />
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
                                tone: 'danger',
                                disabled: bulkBusy,
                                onClick: () => void handleBulkReleaseAssignments(),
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

            {/* Bulk Assign Teacher Dialog */}
            <NativeDialog
                opened={bulkAssignDialogOpen}
                onClose={() => setBulkAssignDialogOpen(false)}
                title="Assign Teacher"
                size="sm"
                busy={bulkBusy}
                footer={
                    <div className="admin-wm-group admin-wm-group--end">
                        <button
                            type="button"
                            className="admin-wm-btn"
                            disabled={bulkBusy}
                            onClick={() => setBulkAssignDialogOpen(false)}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="admin-wm-btn admin-wm-btn--primary"
                            disabled={!bulkTeacherId || bulkBusy}
                            onClick={() => void handleBulkAssignTeacher()}
                        >
                            {bulkBusy ? 'Assigning...' : 'Assign Selected'}
                        </button>
                    </div>
                }
            >
                <div className="admin-wm-stack">
                    <p className="admin-wm-muted" style={{ margin: 0 }}>
                        Assign a teacher to {activeSelectedUids.length} selected{' '}
                        {activeSelectedUids.length === 1 ? 'account' : 'accounts'} (non-student
                        and synthetic probe accounts are skipped).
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
        </div>
    );
};
