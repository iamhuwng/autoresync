import { get, onDisconnect, onValue, ref, runTransaction, type DatabaseReference } from 'firebase/database';
import { database } from './firebase';
import { withRestoreGuard } from './restoreGuard';

const LOCK_ROOT = 'writing_grading_locks';
const LOCK_CACHE_PRIME_TIMEOUT_MS = 10_000;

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

const submissionOpQueues = new Map<string, Promise<unknown>>();

function enqueueSubmissionLockOp<T>(submissionId: string, operation: () => Promise<T>): Promise<T> {
    const previous = submissionOpQueues.get(submissionId) ?? Promise.resolve();
    const next = previous.then(operation, operation);
    const cleanup = next.then(() => undefined, () => undefined);
    submissionOpQueues.set(submissionId, cleanup);
    void cleanup.finally(() => {
        if (submissionOpQueues.get(submissionId) === cleanup) {
            submissionOpQueues.delete(submissionId);
        }
    });
    return next;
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

export async function cancelWritingGradingLockDisconnect(submissionId: string): Promise<void> {
    try {
        if (typeof onDisconnect === 'function') {
            await onDisconnect(getLockRef(submissionId)).cancel();
        }
    } catch {
        // Non-fatal in mocked or offline environments.
    }
}

/**
 * Firebase RTDB `runTransaction` runs its updater immediately against the local
 * sync cache before fetching from the server. When no `onValue` listener is active
 * on the lock path, the initial callback receives `null`, and returning `undefined`
 * aborts the transaction locally without ever contacting the server.
 *
 * Holding a live `onValue` watch until the first server snapshot arrives (and while
 * `runTransaction` executes) guarantees the updater sees authoritative server state.
 */
async function primeLockCache(lockRef: DatabaseReference): Promise<() => void> {
    if (typeof onValue !== 'function') {
        return () => undefined;
    }

    return new Promise<() => void>((resolve, reject) => {
        let settled = false;
        let failed = false;
        let unsubscribe: (() => void) | null = null;

        const cleanup = () => {
            unsubscribe?.();
            unsubscribe = null;
        };

        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                failed = true;
                cleanup();
                reject(new Error('Timed out reading grading lock state'));
            }
        }, LOCK_CACHE_PRIME_TIMEOUT_MS);

        const unsub = onValue(
            lockRef,
            () => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve(cleanup);
                }
            },
            (error) => {
                if (!settled) {
                    settled = true;
                    failed = true;
                    clearTimeout(timer);
                    cleanup();
                    reject(error);
                }
            },
        );

        unsubscribe = unsub;
        if (failed) {
            cleanup();
        }
    });
}

async function runPrimedLockTransaction(
    lockRef: DatabaseReference,
    updater: (currentLock: WritingGradingLock | null) => WritingGradingLock | null | undefined,
) {
    const releaseWatch = await primeLockCache(lockRef);
    try {
        return await runTransaction(lockRef, updater);
    } finally {
        releaseWatch();
    }
}

export function subscribeWritingGradingLock(
    submissionId: string,
    onChange: (lock: WritingGradingLock | null) => void,
    onError?: (error: Error) => void,
): () => void {
    if (typeof onValue !== 'function') {
        return () => undefined;
    }

    return onValue(
        getLockRef(submissionId),
        (snapshot) => {
            onChange(snapshot.exists() ? (snapshot.val() as WritingGradingLock) : null);
        },
        (error) => {
            onError?.(error);
        },
    );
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
)(async (input: AcquireWritingGradingLockInput) => enqueueSubmissionLockOp(input.submissionId, async () => {
    const now = Date.now();
    let conflict: WritingGradingLock | null = null;
    const nextLock = buildLock(input, now);

    const result = await runPrimedLockTransaction(getLockRef(input.submissionId), (currentLock: WritingGradingLock | null) => {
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
}));

export const renewWritingGradingLock = withRestoreGuard<{
    success: boolean;
    lock?: WritingGradingLock;
    conflict?: WritingGradingLock | null;
    error?: string;
}>(
    'WritingGradingLockRenew',
    { success: false, error: 'Blocked by restore guard' }
)(async (
    submissionId: string,
    teacherId: string,
    sessionId: string,
    teacherName?: string
) => enqueueSubmissionLockOp(submissionId, async () => {
    const now = Date.now();
    let failureReason: string | null = null;
    let conflict: WritingGradingLock | null = null;
    const fallbackLock = buildLock({ submissionId, teacherId, teacherName, sessionId }, now);

    const result = await runPrimedLockTransaction(getLockRef(submissionId), (currentLock: WritingGradingLock | null) => {
        if (!currentLock) {
            // Re-establish our own uncontested lock if RTDB cleared it via onDisconnect()
            // during a transient WebSocket drop and no other session claimed it.
            failureReason = null;
            conflict = null;
            return fallbackLock;
        }
        if (currentLock.teacherId !== teacherId || currentLock.sessionId !== sessionId) {
            failureReason = 'Cannot renew another session lock';
            conflict = currentLock;
            return undefined;
        }
        failureReason = null;
        conflict = null;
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
        await cancelWritingGradingLockDisconnect(submissionId);
        return {
            success: false,
            conflict: conflict || (renewed && (renewed.teacherId !== teacherId || renewed.sessionId !== sessionId) ? renewed : null),
            error: failureReason || 'Unable to renew grading lock',
        };
    }

    // Re-arm disconnect cleanup in case a previous reconnect or transient failure cleared it.
    await attachDisconnectRemoval(submissionId);

    return {
        success: true,
        lock: renewed,
    };
}));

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
) => enqueueSubmissionLockOp(submissionId, async () => {
    await cancelWritingGradingLockDisconnect(submissionId);

    let foreignOwner = false;
    let lockExisted = false;

    const result = await runPrimedLockTransaction(getLockRef(submissionId), (currentLock: WritingGradingLock | null) => {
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
}));

const writingGradingLockService = {
    WRITING_GRADING_LOCK_HEARTBEAT_MS,
    WRITING_GRADING_LOCK_TTL_MS,
    subscribeWritingGradingLock,
    cancelWritingGradingLockDisconnect,
    getWritingGradingLock,
    acquireWritingGradingLock,
    renewWritingGradingLock,
    releaseWritingGradingLock,
};

export default writingGradingLockService;
