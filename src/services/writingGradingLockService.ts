import { get, onDisconnect, ref, runTransaction } from 'firebase/database';
import { database } from './firebase';
import { withRestoreGuard } from './restoreGuard';

const LOCK_ROOT = 'writing_grading_locks';

export const WRITING_GRADING_LOCK_HEARTBEAT_MS = 30_000;
export const WRITING_GRADING_LOCK_TTL_MS = 10 * 60 * 1000;

export interface WritingGradingLock {
    submissionId: string;
    teacherId: string;
    teacherName?: string;
    sessionId: string;
    heartbeatAt: number;
    expiresAt: number;
}

interface AcquireWritingGradingLockInput {
    submissionId: string;
    teacherId: string;
    teacherName?: string;
    sessionId: string;
    /**
     * Allows taking over an active lock ONLY when it belongs to the SAME teacher
     * (for example, after refreshing a tab or switching devices).
     * Never overrides another teacher's unexpired lock.
     */
    forceSameTeacherTakeover?: boolean;
}

function getLockRef(submissionId: string) {
    return ref(database, `${LOCK_ROOT}/${submissionId}`);
}

function buildLock(
    input: AcquireWritingGradingLockInput,
    now: number
): WritingGradingLock {
    const lock: WritingGradingLock = {
        submissionId: input.submissionId,
        teacherId: input.teacherId,
        sessionId: input.sessionId,
        heartbeatAt: now,
        expiresAt: now + WRITING_GRADING_LOCK_TTL_MS,
    };
    const trimmedName = typeof input.teacherName === 'string' ? input.teacherName.trim() : '';
    if (trimmedName) {
        lock.teacherName = trimmedName;
    }
    return lock;
}

async function attachDisconnectRemoval(submissionId: string): Promise<void> {
    try {
        if (typeof onDisconnect === 'function') {
            await onDisconnect(getLockRef(submissionId)).remove();
        }
    } catch {
        // Non-fatal in mocked or offline environments.
    }
}

async function cancelDisconnectRemoval(submissionId: string): Promise<void> {
    try {
        if (typeof onDisconnect === 'function') {
            await onDisconnect(getLockRef(submissionId)).cancel();
        }
    } catch {
        // Non-fatal in mocked or offline environments.
    }
}

export async function getWritingGradingLock(
    submissionId: string
): Promise<WritingGradingLock | null> {
    const snap = await get(getLockRef(submissionId));
    return snap.exists() ? (snap.val() as WritingGradingLock) : null;
}

export const acquireWritingGradingLock = withRestoreGuard<{
    success: boolean;
    lock?: WritingGradingLock;
    conflict?: WritingGradingLock | null;
    error?: string;
}>(
    'WritingGradingLockAcquire',
    { success: false, error: 'Blocked by restore guard' }
)(async (input: AcquireWritingGradingLockInput) => {
    const now = Date.now();
    let conflict: WritingGradingLock | null = null;
    const nextLock = buildLock(input, now);

    const result = await runTransaction(getLockRef(input.submissionId), (currentLock: WritingGradingLock | null) => {
        const isExpired = !currentLock || typeof currentLock.expiresAt !== 'number' || currentLock.expiresAt <= now;
        const ownedBySameSession = currentLock?.teacherId === input.teacherId && currentLock?.sessionId === input.sessionId;
        const canTakeOverOwnOtherTab = Boolean(
            input.forceSameTeacherTakeover
            && currentLock?.teacherId === input.teacherId
        );

        if (isExpired || ownedBySameSession || canTakeOverOwnOtherTab) {
            conflict = null;
            return nextLock;
        }

        conflict = currentLock;
        // Abort the transaction cleanly instead of rewriting another session's lock.
        return undefined;
    });

    const currentLock = result.snapshot.exists()
        ? (result.snapshot.val() as WritingGradingLock)
        : null;

    if (!result.committed || currentLock?.teacherId !== input.teacherId || currentLock.sessionId !== input.sessionId) {
        const activeConflict = conflict || currentLock;
        return {
            success: false,
            conflict: activeConflict,
            error: activeConflict?.teacherId === input.teacherId
                ? 'This submission is already open in another tab or device'
                : activeConflict
                    ? 'This submission is already locked by another teacher'
                    : 'Unable to acquire grading lock',
        };
    }

    await attachDisconnectRemoval(input.submissionId);

    return {
        success: true,
        lock: currentLock,
    };
});

export const renewWritingGradingLock = withRestoreGuard<{
    success: boolean;
    lock?: WritingGradingLock;
    error?: string;
}>(
    'WritingGradingLockRenew',
    { success: false, error: 'Blocked by restore guard' }
)(async (
    submissionId: string,
    teacherId: string,
    sessionId: string
) => {
    const now = Date.now();
    let failureReason: string | null = null;

    const result = await runTransaction(getLockRef(submissionId), (currentLock: WritingGradingLock | null) => {
        if (!currentLock) {
            failureReason = 'Lock not found';
            return undefined;
        }
        if (currentLock.teacherId !== teacherId || currentLock.sessionId !== sessionId) {
            failureReason = 'Cannot renew another session lock';
            return undefined;
        }
        failureReason = null;
        return {
            ...currentLock,
            heartbeatAt: now,
            expiresAt: now + WRITING_GRADING_LOCK_TTL_MS,
        };
    });

    const renewed = result.snapshot.exists()
        ? (result.snapshot.val() as WritingGradingLock)
        : null;

    if (!result.committed || !renewed || renewed.teacherId !== teacherId || renewed.sessionId !== sessionId) {
        await cancelDisconnectRemoval(submissionId);
        return {
            success: false,
            error: failureReason || 'Unable to renew grading lock',
        };
    }

    return {
        success: true,
        lock: renewed,
    };
});

export const releaseWritingGradingLock = withRestoreGuard<{
    success: boolean;
    error?: string;
}>(
    'WritingGradingLockRelease',
    { success: false, error: 'Blocked by restore guard' }
)(async (
    submissionId: string,
    teacherId: string,
    sessionId: string
) => {
    await cancelDisconnectRemoval(submissionId);

    let foreignOwner = false;
    let lockExisted = false;

    const result = await runTransaction(getLockRef(submissionId), (currentLock: WritingGradingLock | null) => {
        if (!currentLock) {
            lockExisted = false;
            return null;
        }
        lockExisted = true;
        if (currentLock.teacherId !== teacherId || currentLock.sessionId !== sessionId) {
            foreignOwner = true;
            return undefined;
        }
        foreignOwner = false;
        return null;
    });

    if (foreignOwner) {
        return { success: false, error: 'Cannot release another teacher lock' };
    }

    if (!lockExisted || result.committed) {
        return { success: true };
    }

    return { success: false, error: 'Unable to release grading lock' };
});

const writingGradingLockService = {
    WRITING_GRADING_LOCK_HEARTBEAT_MS,
    WRITING_GRADING_LOCK_TTL_MS,
    getWritingGradingLock,
    acquireWritingGradingLock,
    renewWritingGradingLock,
    releaseWritingGradingLock,
};

export default writingGradingLockService;
