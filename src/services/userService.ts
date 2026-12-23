import { ref, get, set, update, remove, query, orderByChild, equalTo } from 'firebase/database';
import { database } from './firebase';
import { SecurityAuthContext } from '../types/security.types';
import { validateAdminAccess, validateTeacherAccess, assertAccess } from './securityMiddleware';
import { getAssignmentsByTeacher } from './assignmentManager';
import { logDelete, logSecurityEvent } from './auditService';

export type AssignableUserRole = 'student' | 'teacher';

export interface UserProfile {
    uid: string;
    email: string;
    displayName: string;
    role: 'student' | 'teacher' | 'super_admin';
    status?: 'active' | 'blocked';
    isSyntheticProbe?: boolean;
    studentGroup?: string; // For categorization
    createdAt?: number;
    lastLoginAt?: number;
    photoURL?: string;
    preferences?: {
        notifications?: {
            emailResults?: boolean;
            weeklyReport?: boolean;
            teacherAlerts?: boolean;
        };
    };
    [key: string]: any;
}

/**
 * @deprecated Use getAllUsersSecure() which requires admin auth context
 * This function is kept for backward compatibility but should be migrated
 */
export const getAllUsers = async (): Promise<UserProfile[]> => {
    console.warn('[Security] getAllUsers() called without auth context. Migrate to getAllUsersSecure()');
    const usersRef = ref(database, 'users');
    const snapshot = await get(usersRef);

    if (snapshot.exists()) {
        const data = snapshot.val();
        // Map Firebase keys (UIDs) into user objects; RTDB key is always authoritative
        return Object.entries(data).map(([key, value]: [string, any]) => ({
            ...value,
            uid: key
        }));
    }
    return [];
};

/**
 * Get all users (super_admin only)
 * PRD-0016 Task 3.11: Requires admin auth context
 * 
 * @param authContext - Security context from useSecureService
 * @throws Error if not super_admin
 */
export const getAllUsersSecure = async (
    authContext: SecurityAuthContext | null
): Promise<UserProfile[]> => {
    // Validate admin access
    const validation = validateAdminAccess(authContext);
    assertAccess(validation);

    const usersRef = ref(database, 'users');
    const snapshot = await get(usersRef);

    if (snapshot.exists()) {
        const data = snapshot.val();
        // Map Firebase keys (UIDs) into user objects; RTDB key is always authoritative
        return Object.entries(data).map(([key, value]: [string, any]) => ({
            ...value,
            uid: key
        }));
    }
    return [];
};

/**
 * Get students assigned to a specific teacher
 * PRD-0016 Task 3.12: Role-appropriate alternative to getAllUsers
 * 
 * @param authContext - Security context from useSecureService
 * @param teacherId - Optional teacher ID (defaults to current user)
 * @returns Students assigned to the teacher
 */
export const getTeacherStudents = async (
    authContext: SecurityAuthContext | null,
    teacherId?: string
): Promise<UserProfile[]> => {
    // Validate teacher access
    const validation = validateTeacherAccess(authContext);
    assertAccess(validation);

    // Use provided teacherId or current user
    const targetTeacherId = teacherId || authContext!.userId;

    // Get assignments for this teacher
    const assignments = await getAssignmentsByTeacher(targetTeacherId);
    // A student can hold more than one active assignment row for the same
    // teacher; de-duplicate so each student renders exactly once.
    const studentIds = Array.from(new Set(
        assignments.map(a => a.studentId).filter((id): id is string => Boolean(id))
    ));

    if (studentIds.length === 0) {
        return [];
    }

    // Fetch student profiles in parallel (previously one sequential round-trip
    // per student, which dominated the Students page load time).
    const profiles = await Promise.all(studentIds.map(async (studentId) => {
        try {
            return await getUserById(studentId);
        } catch (error) {
            console.error(`[getTeacherStudents] Failed to load profile ${studentId}:`, error);
            return null;
        }
    }));

    return profiles.filter((profile): profile is UserProfile => profile !== null);
};

export const getUsersByRole = async (role: string): Promise<UserProfile[]> => {
    const usersRef = ref(database, 'users');
    const roleQuery = query(usersRef, orderByChild('role'), equalTo(role));
    const snapshot = await get(roleQuery);

    if (snapshot.exists()) {
        const data = snapshot.val();
        // Map Firebase keys (UIDs) into user objects; RTDB key is always authoritative
        return Object.entries(data).map(([key, value]: [string, any]) => ({
            ...value,
            uid: key
        }));
    }
    return [];
};

export const getUserByEmail = async (email: string): Promise<UserProfile | null> => {
    const trimmed = (email || '').trim();
    if (!trimmed) {
        return null;
    }

    const normalized = trimmed.toLowerCase();
    const candidates = normalized === trimmed ? [normalized] : [normalized, trimmed];
    const usersRef = ref(database, 'users');

    for (const candidate of candidates) {
        const emailQuery = query(usersRef, orderByChild('email'), equalTo(candidate));
        const snapshot = await get(emailQuery);

        if (snapshot.exists()) {
            const data = snapshot.val();
            // Return the first match with uid included (emails should be unique)
            const entries = Object.entries(data);
            if (entries.length > 0) {
                const [key, value] = entries[0] as [string, any];
                return { ...value, uid: key };
            }
        }
    }

    // Super admins can resolve legacy mixed-case user profiles when exact
    // RTDB indexed lookup misses after request emails are canonicalized.
    try {
        const allUsersSnapshot = await get(usersRef);
        if (allUsersSnapshot.exists()) {
            const data = allUsersSnapshot.val() as Record<string, any>;
            const matched = Object.entries(data).find(
                ([, value]) =>
                    typeof value?.email === 'string' &&
                    value.email.trim().toLowerCase() === normalized
            );
            if (matched) {
                const [key, value] = matched;
                return { ...value, uid: key };
            }
        }
    } catch {
        // Non-super-admin callers do not have root `/users` read access.
    }

    return null;
};

export const getUserById = async (uid: string): Promise<UserProfile | null> => {
    const userRef = ref(database, `users/${uid}`);
    const snapshot = await get(userRef);

    if (snapshot.exists()) {
        const data = snapshot.val();
        // Path UID key is always authoritative over any stored uid field
        return { ...data, uid };
    }
    return null;
};

/**
 * Update user profile
 * Note: For role/status changes, use updateUserProfileSecure() or updateUserRole()
 */
export const updateUserProfile = async (uid: string, updates: Partial<UserProfile>): Promise<void> => {
    const userRef = ref(database, `users/${uid}`);
    await update(userRef, updates);
};

/**
 * Update user profile with forceReauth for sensitive changes
 * PRD-0016 Task 5.5: Set forceReauth on role change
 * 
 * @param uid - User ID to update
 * @param updates - Profile updates
 * @param triggersReauth - Whether to force re-authentication
 */
export const updateUserProfileSecure = async (
    uid: string,
    updates: Partial<UserProfile>,
    triggersReauth: boolean = false
): Promise<void> => {
    const userRef = ref(database, `users/${uid}`);

    const isBlockingStatusChange = updates.status !== undefined && updates.status !== 'active';
    const isUnblockingStatusChange = updates.status === 'active' && !updates.role && !triggersReauth;
    const shouldForceReauth = Boolean(updates.role) || isBlockingStatusChange || triggersReauth;

    // Set forceReauth only when blocking, changing role, or explicitly requested; clear on unblock.
    const finalUpdates = {
        ...updates,
        ...(shouldForceReauth
            ? { forceReauth: true }
            : isUnblockingStatusChange
                ? { forceReauth: false }
                : {})
    };

    await update(userRef, finalUpdates);
    console.log(`[Security] Updated user ${uid}`, { updates, forceReauth: shouldForceReauth });
};

/**
 * Update user role with forced re-authentication
 * PRD-0016 Task 5.5: Always sets forceReauth on role change
 * Task 6.5: Audit logging for role changes
 * Governance: Only student <-> teacher transitions are allowed from client admin workflows;
 * super_admin privileges are managed out-of-band via Firebase Admin.
 */
export const updateUserRole = async (
    uid: string,
    newRole: AssignableUserRole,
    authContext?: SecurityAuthContext | null
): Promise<void> => {
    const validation = validateAdminAccess(authContext ?? null);
    assertAccess(validation);

    if (newRole !== 'student' && newRole !== 'teacher') {
        throw new Error('Super Admin privileges can only be managed via Firebase Admin.');
    }

    if (authContext?.userId && uid === authContext.userId) {
        throw new Error('Administrators cannot change their own account role.');
    }

    // Get old role for guard checks and audit log
    const oldProfile = await getUserById(uid);
    if (oldProfile?.role === 'super_admin') {
        throw new Error('Super Admin accounts can only be modified via Firebase Admin.');
    }
    if (oldProfile?.isSyntheticProbe === true) {
        throw new Error('Synthetic probe account roles are locked.');
    }
    const oldRole = oldProfile?.role || 'unknown';

    const userRef = ref(database, `users/${uid}`);
    await update(userRef, {
        role: newRole,
        forceReauth: true,
        roleUpdatedAt: Date.now()
    });

    // Log role change event (single canonical ROLE_CHANGE audit record)
    if (authContext) {
        logSecurityEvent.roleChange(authContext, uid, oldRole as any, newRole);
    }

    console.log(`[Security] Updated user ${uid} role to ${newRole}, forceReauth set`);
};

/**
 * Delete user profile
 * Task 6.5: Audit logging for deletions
 */
export const deleteUserProfile = async (
    uid: string,
    authContext?: SecurityAuthContext | null
): Promise<void> => {
    const userRef = ref(database, `users/${uid}`);
    await remove(userRef);

    // Log deletion event (Task 6.5)
    if (authContext) {
        logDelete(authContext, 'user', uid, { action: 'profile_deleted' });
    }
};

/**
 * Toggle user status (active/blocked)
 * PRD-0016 Task 5.6: Sets forceReauth when blocking user
 * Task 6.5: Audit logging for status changes
 */
export const toggleUserStatus = async (
    uid: string,
    currentStatus: string,
    authContext?: SecurityAuthContext | null
): Promise<void> => {
    const newStatus = currentStatus === 'blocked' ? 'active' : 'blocked';
    const userRef = ref(database, `users/${uid}`);

    // Set forceReauth when blocking to trigger immediate logout
    await update(userRef, {
        status: newStatus,
        forceReauth: newStatus === 'blocked', // Only force reauth when blocking
        statusUpdatedAt: Date.now()
    });

    // Log status change event (Task 6.5)
    if (authContext) {
        logSecurityEvent.statusChange(authContext, uid, currentStatus, newStatus);
    }

    console.log(`[Security] Toggled user ${uid} status to ${newStatus}`);
};

/**
 * Block a user with immediate session termination
 * PRD-0016 Task 5.6, 5.7: Blocking triggers forceReauth for immediate logout
 * Task 6.5: Audit logging for blocks
 */
export const blockUser = async (
    uid: string,
    reason?: string,
    authContext?: SecurityAuthContext | null
): Promise<void> => {
    const userRef = ref(database, `users/${uid}`);
    await update(userRef, {
        status: 'blocked',
        forceReauth: true, // Trigger immediate logout
        blockedAt: Date.now(),
        blockedReason: reason || 'Blocked by administrator'
    });

    // Log block event (Task 6.5)
    if (authContext) {
        logSecurityEvent.statusChange(authContext, uid, 'active', 'blocked', reason);
    }

    console.log(`[Security] Blocked user ${uid}`);
};

/**
 * Unblock a user
 * Task 6.5: Audit logging for unblocks
 */
export const unblockUser = async (
    uid: string,
    authContext?: SecurityAuthContext | null
): Promise<void> => {
    const userRef = ref(database, `users/${uid}`);
    await update(userRef, {
        status: 'active',
        forceReauth: false,
        unblockedAt: Date.now()
    });

    // Log unblock event (Task 6.5)
    if (authContext) {
        logSecurityEvent.statusChange(authContext, uid, 'blocked', 'active', 'User unblocked');
    }

    console.log(`[Security] Unblocked user ${uid}`);
};

export const updateUserGroup = async (uid: string, group: string): Promise<void> => {
    await updateUserProfile(uid, { studentGroup: group });
};

/**
 * Read a teacher's Done student classification map (`teacher_student_done/{teacherId}`).
 * Done is a teaching-engagement classification only; it never mutates assignments or enrollments.
 */
export const getTeacherDoneStudents = async (teacherId: string): Promise<Record<string, number>> => {
    if (!teacherId) return {};
    const snapshot = await get(ref(database, `teacher_student_done/${teacherId}`));
    if (!snapshot.exists()) return {};
    const raw = snapshot.val();
    if (!raw || typeof raw !== 'object') return {};
    const result: Record<string, number> = {};
    for (const [studentId, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!studentId) continue;
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
            result[studentId] = value;
        }
    }
    return result;
};

/**
 * Persist a teacher's Done student classification map under `teacher_student_done/{teacherId}`.
 */
export const setTeacherDoneStudents = async (
    teacherId: string,
    doneMap: Record<string, number>
): Promise<void> => {
    if (!teacherId) {
        throw new Error('Teacher ID is required.');
    }
    const payload = Object.keys(doneMap).length > 0 ? doneMap : null;
    await set(ref(database, `teacher_student_done/${teacherId}`), payload);
};

