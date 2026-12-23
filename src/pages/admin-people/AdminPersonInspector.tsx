import React, { useEffect, useState } from 'react';
import { get, ref } from 'firebase/database';
import {
    IconBan,
    IconCheck,
    IconCopy,
    IconSchool,
    IconTrash,
    IconUserCheck,
    IconUserMinus,
    IconUserPlus,
} from '@tabler/icons-react';
import {
    AdminContextualInspector,
    AdminDangerConfirmDialog,
    AdminStatusPill,
    type AdminStatusTone,
} from '../../components/admin/shell';
import { toast } from '../../components/modern/ToastNotification';
import { useClipboard } from '../../core/platform';
import { useAuth } from '../../hooks/useAuth';
import { useSecureService } from '../../hooks/useSecureService';
import { requestDeletion } from '../../services/accountDeletionService';
import { createAssignment, removeAssignment } from '../../services/assignmentManager';
import { logAuditEvent } from '../../services/auditService';
import { enrollStudent, getClasses } from '../../services/classManager';
import { database } from '../../services/firebase';
import {
    updateUserProfileSecure,
    updateUserRole,
    type AssignableUserRole,
    type UserProfile,
} from '../../services/userService';
import type { StudentTeacherAssignment } from '../../types/assignment.types';
import type { ClassSummary } from '../../types/class.types';
import '../../styles/admin-workspace.css';
import '../../components/admin/admin-warm-matte.css';

export interface AdminPersonInspectorProps {
    readonly person: UserProfile | null;
    readonly open: boolean;
    readonly onClose: () => void;
    readonly teachers: readonly UserProfile[];
    readonly studentAssignments: readonly StudentTeacherAssignment[];
    readonly initialStudentId?: string | null;
    readonly onPersonMutated: () => Promise<void>;
    readonly onAssignmentsMutated: () => Promise<void>;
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

function getStatusPillMeta(status: UserProfile['status']): { tone: AdminStatusTone; label: string } {
    if (status === 'blocked') {
        return { tone: 'danger', label: 'Blocked' };
    }
    return { tone: 'healthy', label: 'Active' };
}

export const AdminPersonInspector: React.FC<AdminPersonInspectorProps> = ({
    person,
    open,
    onClose,
    teachers,
    studentAssignments,
    initialStudentId = null,
    onPersonMutated,
    onAssignmentsMutated,
}) => {
    const { user } = useAuth();
    const { authContext } = useSecureService();
    const { writeText } = useClipboard();

    const [displayName, setDisplayName] = useState('');
    const [selectedRole, setSelectedRole] = useState<AssignableUserRole>('student');
    const [studentId, setStudentId] = useState<string | null>(initialStudentId);
    const [uidCopied, setUidCopied] = useState(false);

    const [profileBusy, setProfileBusy] = useState(false);
    const [roleConfirmOpen, setRoleConfirmOpen] = useState(false);
    const [blockDialogOpen, setBlockDialogOpen] = useState(false);
    const [blockBusy, setBlockBusy] = useState(false);

    const [selectedTeacherId, setSelectedTeacherId] = useState('');
    const [assignmentBusy, setAssignmentBusy] = useState(false);

    const [classes, setClasses] = useState<ClassSummary[]>([]);
    const [classesLoaded, setClassesLoaded] = useState(false);
    const [selectedClassId, setSelectedClassId] = useState('');
    const [classBusy, setClassBusy] = useState(false);

    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [deleteBusy, setDeleteBusy] = useState(false);

    useEffect(() => {
        if (!person) return;
        setDisplayName(person.displayName || '');
        setSelectedRole(person.role === 'teacher' ? 'teacher' : 'student');
        setRoleConfirmOpen(false);
        setSelectedTeacherId('');
        setSelectedClassId('');
        setStudentId(initialStudentId);
    }, [person, initialStudentId]);

    useEffect(() => {
        if (!open || !person?.uid) return;
        let cancelled = false;
        void get(ref(database, `student_identifiers/${person.uid}`))
            .then((snapshot) => {
                if (cancelled) return;
                if (!snapshot.exists()) {
                    setStudentId(null);
                    return;
                }
                const val = snapshot.val();
                if (typeof val === 'string' && val.trim()) {
                    setStudentId(val.trim());
                } else if (val && typeof val === 'object' && typeof val.studentId === 'string') {
                    setStudentId(val.studentId.trim() || null);
                } else {
                    setStudentId(null);
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setStudentId(initialStudentId);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [open, person?.uid, initialStudentId]);

    useEffect(() => {
        if (!open || person?.role !== 'student' || classesLoaded) return;
        let cancelled = false;
        void getClasses()
            .then((list) => {
                if (cancelled) return;
                setClasses(list.filter((item) => item.status === 'active'));
                setClassesLoaded(true);
            })
            .catch(() => {
                if (!cancelled) {
                    setClasses([]);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [open, person?.role, classesLoaded]);

    if (!person) {
        return null;
    }

    const currentAdminUid = user?.uid || authContext?.userId || '';
    const isBlocked = person.status === 'blocked';
    const isSyntheticProbe = person.isSyntheticProbe === true;
    const isSelf = Boolean(currentAdminUid && person.uid === currentAdminUid);
    const isSuperAdminAccount = person.role === 'super_admin';
    const isAccountLifecycleLocked = isSyntheticProbe || isSelf || isSuperAdminAccount;
    const roleMeta = getRolePillMeta(person.role);
    const statusMeta = getStatusPillMeta(person.status);
    const confirmationTarget = person.email || person.uid;

    const handleCopyUid = async () => {
        const copied = await writeText(person.uid);
        if (!copied) {
            toast.error('Clipboard access is unavailable.');
            return;
        }
        setUidCopied(true);
        toast.success('Copied user UID.');
        window.setTimeout(() => setUidCopied(false), 1800);
    };

    const commitProfileAndRoleChanges = async () => {
        const trimmedName = displayName.trim();
        const nameChanged = trimmedName !== (person.displayName || '').trim();
        const roleChanged = !isAccountLifecycleLocked && selectedRole !== person.role;
        if (!nameChanged && !roleChanged) {
            setRoleConfirmOpen(false);
            return;
        }

        setProfileBusy(true);
        try {
            if (roleChanged) {
                await updateUserRole(person.uid, selectedRole, authContext);
            }
            if (nameChanged) {
                await updateUserProfileSecure(
                    person.uid,
                    { displayName: trimmedName },
                    false
                );
                logAuditEvent(
                    {
                        action: 'UPDATE',
                        target: 'user',
                        targetId: person.uid,
                        details: { displayName: trimmedName },
                    },
                    authContext
                );
            }
            toast.success(`Updated account settings for ${trimmedName || person.email}.`);
            setRoleConfirmOpen(false);
            await onPersonMutated();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to update account.');
        } finally {
            setProfileBusy(false);
        }
    };

    const handleSaveProfileAndRole = async (event: React.FormEvent) => {
        event.preventDefault();
        const trimmedName = displayName.trim();
        const nameChanged = trimmedName !== (person.displayName || '').trim();
        const roleChanged = !isAccountLifecycleLocked && selectedRole !== person.role;
        if (!nameChanged && !roleChanged) {
            return;
        }

        if (roleChanged) {
            setRoleConfirmOpen(true);
            return;
        }

        await commitProfileAndRoleChanges();
    };

    const handleConfirmToggleBlock = async () => {
        if (isAccountLifecycleLocked) {
            toast.error(
                isSelf
                    ? 'You cannot block or unblock your own administrator account.'
                    : isSuperAdminAccount
                      ? 'Super Admin accounts can only be modified via Firebase Admin.'
                      : 'Synthetic probe accounts cannot be blocked from People & Access.'
            );
            setBlockDialogOpen(false);
            return;
        }
        const nextStatus: 'active' | 'blocked' = isBlocked ? 'active' : 'blocked';
        setBlockBusy(true);
        try {
            await updateUserProfileSecure(
                person.uid,
                { status: nextStatus },
                nextStatus === 'blocked'
            );
            logAuditEvent(
                {
                    action: 'STATUS_CHANGE',
                    target: 'user',
                    targetId: person.uid,
                    details: {
                        oldStatus: person.status || 'active',
                        newStatus: nextStatus,
                    },
                },
                authContext
            );
            toast.success(
                nextStatus === 'blocked'
                    ? `Blocked ${person.email || person.uid}.`
                    : `Unblocked ${person.email || person.uid}.`
            );
            setBlockDialogOpen(false);
            await onPersonMutated();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to update account status.');
        } finally {
            setBlockBusy(false);
        }
    };

    const handleAssignTeacher = async () => {
        if (isSyntheticProbe) {
            toast.error('Synthetic probe accounts cannot be assigned to teachers.');
            return;
        }
        if (!selectedTeacherId) return;
        const adminUid = user?.uid || authContext?.userId;
        if (!adminUid) {
            toast.error('Administrator identity is required to assign a teacher.');
            return;
        }
        setAssignmentBusy(true);
        try {
            const result = await createAssignment(person.uid, selectedTeacherId, adminUid);
            if (!result.success) {
                throw new Error(result.error || 'Could not assign teacher.');
            }
            logAuditEvent(
                {
                    action: 'CREATE',
                    target: 'assignment',
                    targetId: result.assignmentId || `${selectedTeacherId}:${person.uid}`,
                    details: { studentId: person.uid, teacherId: selectedTeacherId },
                },
                authContext
            );
            toast.success('Assigned teacher oversight.');
            setSelectedTeacherId('');
            await onAssignmentsMutated();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to assign teacher.');
        } finally {
            setAssignmentBusy(false);
        }
    };

    const handleReleaseAssignment = async (assignment: StudentTeacherAssignment) => {
        if (isSyntheticProbe) {
            toast.error('Synthetic probe account assignments are locked.');
            return;
        }
        setAssignmentBusy(true);
        try {
            const result = await removeAssignment(assignment.id, 'Released by administrator');
            if (!result.success) {
                throw new Error(result.error || 'Could not release assignment.');
            }
            logAuditEvent(
                {
                    action: 'DELETE',
                    target: 'assignment',
                    targetId: assignment.id,
                    details: { studentId: assignment.studentId, teacherId: assignment.teacherId },
                },
                authContext
            );
            toast.info('Released teacher oversight.');
            await onAssignmentsMutated();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to release assignment.');
        } finally {
            setAssignmentBusy(false);
        }
    };

    const handleAddToClass = async () => {
        if (isSyntheticProbe) {
            toast.error('Synthetic probe accounts cannot be enrolled in classes.');
            return;
        }
        if (!selectedClassId) return;
        setClassBusy(true);
        try {
            const result = await enrollStudent(
                selectedClassId,
                person.uid,
                person.displayName || person.email || person.uid,
                person.email,
                { approvalMode: 'active' }
            );
            if (!result.success) {
                throw new Error(result.error || 'Could not add student to class.');
            }
            logAuditEvent(
                {
                    action: 'CREATE',
                    target: 'class_enrollment',
                    targetId: `${selectedClassId}:${person.uid}`,
                    details: { classId: selectedClassId, studentId: person.uid, approvalMode: 'active' },
                },
                authContext
            );
            toast.success('Added student to class.');
            setSelectedClassId('');
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to add student to class.');
        } finally {
            setClassBusy(false);
        }
    };

    const handleScheduleDeletion = async () => {
        if (isAccountLifecycleLocked) {
            toast.error(
                isSelf
                    ? 'You cannot schedule deletion for your own administrator account.'
                    : isSuperAdminAccount
                      ? 'Super Admin accounts cannot be scheduled for deletion from People & Access.'
                      : 'Synthetic probe accounts cannot be scheduled for deletion.'
            );
            setDeleteDialogOpen(false);
            return;
        }
        setDeleteBusy(true);
        try {
            await requestDeletion(person.uid, 'Scheduled by administrator');
            logAuditEvent(
                {
                    action: 'UPDATE',
                    target: 'account_deletion',
                    targetId: person.uid,
                    details: { status: 'pending', gracePeriodDays: 30 },
                },
                authContext
            );
            toast.warning(
                `Scheduled account deletion for ${person.email || person.uid} (30-day grace period).`
            );
            setDeleteDialogOpen(false);
            await onPersonMutated();
            onClose();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to schedule deletion.');
        } finally {
            setDeleteBusy(false);
        }
    };

    const teacherNameById = new Map(
        teachers.map((teacher) => [teacher.uid, teacher.displayName || teacher.email || teacher.uid])
    );

    const assignedTeacherIds = new Set(studentAssignments.map((a) => a.teacherId));
    const availableTeachers = teachers.filter((t) => !assignedTeacherIds.has(t.uid));

    return (
        <>
            <AdminContextualInspector
                open={open}
                title={person.displayName || person.email || person.uid}
                subtitle={person.email}
                onClose={onClose}
            >
                <div className="admin-wm-stack admin-wm-stack--lg">
                    {/* Identity & Status */}
                    <section className="admin-wm-stack">
                        <div className="admin-wm-group" style={{ gap: '8px' }}>
                            <AdminStatusPill tone={roleMeta.tone} label={roleMeta.label} />
                            <AdminStatusPill tone={statusMeta.tone} label={statusMeta.label} />
                            {isSyntheticProbe && (
                                <AdminStatusPill tone="info" label="Synthetic Probe" />
                            )}
                        </div>
                        {isSyntheticProbe && (
                            <p
                                className="admin-wm-muted"
                                role="status"
                                data-testid="synthetic-probe-guard-notice"
                                style={{ margin: 0 }}
                            >
                                Managed observability probe account (<code>isSyntheticProbe: true</code>). Role changes, teacher/class linking, blocking, and deletion are locked to protect live Check 2/3 monitoring.
                            </p>
                        )}
                        {!isSyntheticProbe && isSelf && (
                            <p
                                className="admin-wm-muted"
                                role="status"
                                data-testid="self-account-guard-notice"
                                style={{ margin: 0 }}
                            >
                                Signed-in administrator account. Role changes, blocking, and deletion are locked to prevent self-lockout.
                            </p>
                        )}
                        {!isSyntheticProbe && !isSelf && isSuperAdminAccount && (
                            <p
                                className="admin-wm-muted"
                                role="status"
                                data-testid="super-admin-guard-notice"
                                style={{ margin: 0 }}
                            >
                                Super Admin account. Role changes, blocking, and deletion are managed via Firebase Admin only.
                            </p>
                        )}

                        <dl className="admin-kv-grid">
                            <div>
                                <dt>UID</dt>
                                <dd>
                                    <div className="admin-wm-group admin-wm-group--nowrap" style={{ gap: '6px' }}>
                                        <code style={{ fontFamily: 'var(--admin-mono)', fontSize: '0.8125rem' }}>
                                            {person.uid}
                                        </code>
                                        <button
                                            type="button"
                                            className="admin-wm-icon-btn"
                                            aria-label={`Copy UID ${person.uid}`}
                                            onClick={() => void handleCopyUid()}
                                        >
                                            {uidCopied ? (
                                                <IconCheck size={15} stroke={1.9} aria-hidden="true" />
                                            ) : (
                                                <IconCopy size={15} stroke={1.9} aria-hidden="true" />
                                            )}
                                        </button>
                                    </div>
                                </dd>
                            </div>
                            <div>
                                <dt>Student ID</dt>
                                <dd className="admin-tabular-nums">
                                    {studentId ? <code>{studentId}</code> : '—'}
                                </dd>
                            </div>
                        </dl>
                    </section>

                    <hr className="admin-wm-divider" />

                    {/* Inline Profile & Role Editor */}
                    <form className="admin-wm-stack" onSubmit={(event) => void handleSaveProfileAndRole(event)}>
                        <h3 className="admin-wm-section-title">Profile &amp; Role</h3>
                        <div className="admin-wm-field">
                            <label htmlFor="inspector-display-name" className="admin-wm-label">
                                Display Name
                            </label>
                            <input
                                id="inspector-display-name"
                                type="text"
                                className="admin-wm-input"
                                value={displayName}
                                onChange={(event) => setDisplayName(event.target.value)}
                                disabled={profileBusy}
                            />
                        </div>

                        <div className="admin-wm-field">
                            <label htmlFor="inspector-role-select" className="admin-wm-label">
                                Role
                            </label>
                            {isSuperAdminAccount ? (
                                <p
                                    id="inspector-role-select"
                                    className="admin-wm-muted"
                                    data-testid="super-admin-role-readonly"
                                    style={{ margin: 0 }}
                                >
                                    Super Admin — Managed via Firebase Admin
                                </p>
                            ) : (
                                <select
                                    id="inspector-role-select"
                                    aria-label="Role"
                                    className="admin-wm-select"
                                    value={selectedRole}
                                    onChange={(event) =>
                                        setSelectedRole(event.target.value as AssignableUserRole)
                                    }
                                    disabled={profileBusy || isAccountLifecycleLocked}
                                >
                                    <option value="student">Student</option>
                                    <option value="teacher">Teacher</option>
                                </select>
                            )}
                        </div>

                        <div className="admin-wm-group">
                            <button
                                type="submit"
                                className="admin-wm-btn admin-wm-btn--primary"
                                disabled={
                                    profileBusy ||
                                    (displayName.trim() === (person.displayName || '').trim() &&
                                        (isAccountLifecycleLocked || selectedRole === person.role))
                                }
                            >
                                <span>{profileBusy ? 'Saving...' : 'Save Changes'}</span>
                            </button>
                        </div>
                    </form>

                    {/* Teacher Oversight & Add to Class (Students — locked for synthetic probes) */}
                    {person.role === 'student' && !isSyntheticProbe && (
                        <>
                            <hr className="admin-wm-divider" />
                            <section className="admin-wm-stack">
                                <h3 className="admin-wm-section-title">Teacher Oversight</h3>
                                {studentAssignments.length === 0 ? (
                                    <p className="admin-wm-muted" style={{ margin: 0 }}>
                                        No assigned teachers.
                                    </p>
                                ) : (
                                    <ul
                                        style={{
                                            listStyle: 'none',
                                            margin: 0,
                                            padding: 0,
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: '8px',
                                        }}
                                    >
                                        {studentAssignments.map((assignment) => (
                                            <li
                                                key={assignment.id}
                                                className="admin-wm-group admin-wm-group--between"
                                            >
                                                <span>
                                                    {teacherNameById.get(assignment.teacherId) ||
                                                        assignment.teacherId}
                                                </span>
                                                <button
                                                    type="button"
                                                    className="admin-wm-btn admin-wm-btn--sm"
                                                    disabled={assignmentBusy}
                                                    onClick={() => void handleReleaseAssignment(assignment)}
                                                >
                                                    <IconUserMinus size={14} stroke={1.85} aria-hidden="true" />
                                                    <span>Release</span>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}

                                <div className="admin-wm-group">
                                    <select
                                        aria-label="Assign teacher"
                                        className="admin-wm-select"
                                        style={{ flex: 1, minWidth: '160px' }}
                                        value={selectedTeacherId}
                                        onChange={(event) => setSelectedTeacherId(event.target.value)}
                                        disabled={assignmentBusy || availableTeachers.length === 0}
                                    >
                                        <option value="">Select teacher...</option>
                                        {availableTeachers.map((teacher) => (
                                            <option key={teacher.uid} value={teacher.uid}>
                                                {teacher.displayName || teacher.email}
                                            </option>
                                        ))}
                                    </select>
                                    <button
                                        type="button"
                                        className="admin-wm-btn admin-wm-btn--soft"
                                        disabled={!selectedTeacherId || assignmentBusy}
                                        onClick={() => void handleAssignTeacher()}
                                    >
                                        <IconUserPlus size={15} stroke={1.85} aria-hidden="true" />
                                        <span>Assign</span>
                                    </button>
                                </div>
                            </section>

                            <hr className="admin-wm-divider" />
                            <section className="admin-wm-stack">
                                <h3 className="admin-wm-section-title">Add to Class</h3>
                                <div className="admin-wm-group">
                                    <select
                                        aria-label="Select class"
                                        className="admin-wm-select"
                                        style={{ flex: 1, minWidth: '160px' }}
                                        value={selectedClassId}
                                        onChange={(event) => setSelectedClassId(event.target.value)}
                                        disabled={classBusy || classes.length === 0}
                                    >
                                        <option value="">
                                            {classes.length === 0
                                                ? 'No active classes'
                                                : 'Select active class...'}
                                        </option>
                                        {classes.map((cls) => (
                                            <option key={cls.id} value={cls.id}>
                                                {cls.name} ({cls.classCode})
                                            </option>
                                        ))}
                                    </select>
                                    <button
                                        type="button"
                                        className="admin-wm-btn admin-wm-btn--soft"
                                        disabled={!selectedClassId || classBusy}
                                        onClick={() => void handleAddToClass()}
                                    >
                                        <IconSchool size={15} stroke={1.85} aria-hidden="true" />
                                        <span>Add to Class</span>
                                    </button>
                                </div>
                            </section>
                        </>
                    )}

                    <hr className="admin-wm-divider" />

                    {/* Access & Lifecycle Controls */}
                    <section className="admin-wm-stack">
                        <h3 className="admin-wm-section-title">Account Access</h3>
                        <div className="admin-decision-group">
                            <button
                                type="button"
                                className={
                                    isBlocked
                                        ? 'admin-wm-btn admin-wm-btn--primary'
                                        : 'admin-wm-btn admin-wm-btn--danger'
                                }
                                disabled={isAccountLifecycleLocked}
                                onClick={() => setBlockDialogOpen(true)}
                            >
                                {isBlocked ? (
                                    <IconUserCheck size={15} stroke={1.85} aria-hidden="true" />
                                ) : (
                                    <IconBan size={15} stroke={1.85} aria-hidden="true" />
                                )}
                                <span>{isBlocked ? 'Unblock Account' : 'Block Account'}</span>
                            </button>

                            <button
                                type="button"
                                className="admin-wm-btn admin-wm-btn--danger"
                                disabled={isAccountLifecycleLocked}
                                onClick={() => setDeleteDialogOpen(true)}
                            >
                                <IconTrash size={15} stroke={1.85} aria-hidden="true" />
                                <span>Schedule Account Deletion</span>
                            </button>
                        </div>
                    </section>
                </div>
            </AdminContextualInspector>

            {/* Tier-1 Role Change Confirmation */}
            <AdminDangerConfirmDialog
                opened={roleConfirmOpen}
                onClose={() => setRoleConfirmOpen(false)}
                onConfirm={commitProfileAndRoleChanges}
                tier="standard"
                title="Confirm Role Change"
                description={`Updates the account role for ${person.email || person.uid}.`}
                impactItems={[
                    { label: 'Account', value: person.email || person.uid },
                    { label: 'Current Role', value: roleMeta.label },
                    {
                        label: 'Next Role',
                        value: getRolePillMeta(selectedRole).label,
                        tone: selectedRole === 'teacher' ? 'warning' : 'neutral',
                    },
                ]}
                safetyNotice="Forces re-authentication on active sessions for this account and records an audit entry. Super Admin privileges are managed via Firebase Admin only."
                confirmLabel="Confirm Role Change"
                tone="warning"
                busy={profileBusy}
                busyMessage="Updating account role..."
            />

            {/* Tier-1 Block / Unblock Confirmation */}
            <AdminDangerConfirmDialog
                opened={blockDialogOpen}
                onClose={() => setBlockDialogOpen(false)}
                onConfirm={handleConfirmToggleBlock}
                tier="standard"
                title={isBlocked ? 'Unblock Account' : 'Block Account'}
                description={
                    isBlocked
                        ? `Restores access for ${person.email || person.uid}. This change is recorded in the audit log.`
                        : `Immediately blocks ${person.email || person.uid} and forces re-authentication on active sessions.`
                }
                impactItems={[
                    { label: 'Account', value: person.email || person.uid },
                    {
                        label: 'Next Status',
                        value: isBlocked ? 'Active' : 'Blocked',
                        tone: isBlocked ? 'success' : 'danger',
                    },
                ]}
                confirmLabel={isBlocked ? 'Unblock Account' : 'Block Account'}
                tone={isBlocked ? 'primary' : 'danger'}
                busy={blockBusy}
                busyMessage={isBlocked ? 'Unblocking account...' : 'Blocking account...'}
            />

            {/* Tier-2 Schedule Account Deletion Confirmation */}
            <AdminDangerConfirmDialog
                opened={deleteDialogOpen}
                onClose={() => setDeleteDialogOpen(false)}
                onConfirm={handleScheduleDeletion}
                tier="high-impact"
                title="Schedule Account Deletion"
                description="Places this account into the 30-day deletion grace period under deleted_users. Permanent RTDB removal remains a separate Tier-2 action."
                impactItems={[
                    { label: 'Account', value: confirmationTarget, tone: 'danger' },
                    { label: 'Grace Period', value: '30 days', tone: 'warning' },
                ]}
                safetyNotice="You can cancel the scheduled deletion at any time during the 30-day grace window from the Deletions tab."
                confirmationPhrase={`SCHEDULE DELETE ${confirmationTarget}`}
                confirmLabel="Schedule Deletion"
                busy={deleteBusy}
                busyMessage="Scheduling account deletion..."
            />
        </>
    );
};
