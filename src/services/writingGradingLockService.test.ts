import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get, onDisconnect, onValue, runTransaction } from 'firebase/database';
import {
    acquireWritingGradingLock,
    cancelWritingGradingLockDisconnect,
    releaseWritingGradingLock,
    renewWritingGradingLock,
    subscribeWritingGradingLock,
    type WritingGradingLock,
} from './writingGradingLockService';

const { mockDisconnectRemove, mockDisconnectCancel, mockUnsubscribe } = vi.hoisted(() => ({
    mockDisconnectRemove: vi.fn(),
    mockDisconnectCancel: vi.fn(),
    mockUnsubscribe: vi.fn(),
}));

vi.mock('./firebase', () => ({
    database: {},
}));

vi.mock('firebase/database', () => ({
    ref: vi.fn((_db: unknown, path?: string) => path ?? '__root__'),
    get: vi.fn(),
    onValue: vi.fn(),
    runTransaction: vi.fn(),
    onDisconnect: vi.fn(() => ({
        remove: mockDisconnectRemove,
        cancel: mockDisconnectCancel,
    })),
}));

vi.mock('./restoreGuard', () => ({
    withRestoreGuard:
        (_name: string, _fallback: unknown) =>
            (fn: (...args: any[]) => Promise<any>) =>
                fn,
}));

describe('writingGradingLockService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDisconnectRemove.mockResolvedValue(undefined);
        mockDisconnectCancel.mockResolvedValue(undefined);
        (onValue as any).mockImplementation((_ref: string, cb: (snap: { exists: () => boolean; val: () => unknown }) => void) => {
            cb({ exists: () => false, val: () => null });
            return mockUnsubscribe;
        });
    });

    it('strips undefined teacherName, primes RTDB cache with onValue, and registers onDisconnect removal on acquire', async () => {
        let written: WritingGradingLock | null | undefined;
        (runTransaction as any).mockImplementation(async (_ref: string, updater: (cur: any) => any) => {
            written = updater(null);
            return {
                committed: written !== undefined,
                snapshot: {
                    exists: () => written != null,
                    val: () => written ?? null,
                },
            };
        });

        const res = await acquireWritingGradingLock({
            submissionId: 'sub-1',
            teacherId: 'teacher-1',
            teacherName: undefined,
            sessionId: 'sess-a',
        });

        expect(res.success).toBe(true);
        expect(written).toBeDefined();
        expect('teacherName' in (written as Record<string, unknown>)).toBe(false);
        expect(onValue).toHaveBeenCalledWith('writing_grading_locks/sub-1', expect.any(Function), expect.any(Function));
        expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
        expect(onDisconnect).toHaveBeenCalledWith('writing_grading_locks/sub-1');
        expect(mockDisconnectRemove).toHaveBeenCalledTimes(1);
    });

    it('aborts transaction (returns undefined) when another teacher holds an active lock', async () => {
        const existingLock: WritingGradingLock = {
            submissionId: 'sub-1',
            teacherId: 'teacher-2',
            teacherName: 'Other Teacher',
            sessionId: 'sess-other',
            heartbeatAt: Date.now(),
            expiresAt: Date.now() + 60_000,
        };
        let returnedByUpdater: unknown = 'NOT_CALLED';
        (runTransaction as any).mockImplementation(async (_ref: string, updater: (cur: any) => any) => {
            returnedByUpdater = updater(existingLock);
            return {
                committed: returnedByUpdater !== undefined,
                snapshot: {
                    exists: () => true,
                    val: () => existingLock,
                },
            };
        });

        const res = await acquireWritingGradingLock({
            submissionId: 'sub-1',
            teacherId: 'teacher-1',
            sessionId: 'sess-a',
            forceSameTeacherTakeover: true, // must still never override ANOTHER teacher!
        });

        expect(returnedByUpdater).toBeUndefined();
        expect(res.success).toBe(false);
        expect(res.conflict?.teacherId).toBe('teacher-2');
        expect(mockDisconnectRemove).not.toHaveBeenCalled();
    });

    it('allows forceSameTeacherTakeover when the same teacher holds a lock in another tab', async () => {
        const ownOtherTabLock: WritingGradingLock = {
            submissionId: 'sub-1',
            teacherId: 'teacher-1',
            sessionId: 'sess-old-tab',
            heartbeatAt: Date.now(),
            expiresAt: Date.now() + 60_000,
        };
        (runTransaction as any).mockImplementation(async (_ref: string, updater: (cur: any) => any) => {
            const next = updater(ownOtherTabLock);
            return {
                committed: next !== undefined,
                snapshot: {
                    exists: () => next != null,
                    val: () => next ?? ownOtherTabLock,
                },
            };
        });

        const res = await acquireWritingGradingLock({
            submissionId: 'sub-1',
            teacherId: 'teacher-1',
            teacherName: 'Teacher One',
            sessionId: 'sess-new-tab',
            forceSameTeacherTakeover: true,
        });

        expect(res.success).toBe(true);
        expect(res.lock?.sessionId).toBe('sess-new-tab');
    });

    it('keeps onValue listener active while renewing and re-establishes an uncontested null lock after disconnect', async () => {
        const callOrder: string[] = [];
        const trackedUnsub = vi.fn(() => {
            callOrder.push('unsub');
        });
        (onValue as any).mockImplementation((_ref: string, cb: (snap: { exists: () => boolean; val: () => unknown }) => void) => {
            callOrder.push('onValue');
            queueMicrotask(() => {
                cb({ exists: () => false, val: () => null });
            });
            return trackedUnsub;
        });
        (runTransaction as any).mockImplementation(async (_ref: string, updater: (cur: any) => any) => {
            callOrder.push('runTransaction');
            // Simulate RTDB passing null (either cold cache pass or cleared by onDisconnect)
            const next = updater(null);
            return {
                committed: next !== undefined,
                snapshot: {
                    exists: () => next != null,
                    val: () => next ?? null,
                },
            };
        });

        const res = await renewWritingGradingLock('sub-1', 'teacher-1', 'sess-1', 'Teacher One');

        expect(res.success).toBe(true);
        expect(res.lock?.teacherId).toBe('teacher-1');
        expect(res.lock?.sessionId).toBe('sess-1');
        expect(res.lock?.teacherName).toBe('Teacher One');
        expect(callOrder).toEqual(['onValue', 'runTransaction', 'unsub']);
        expect(mockDisconnectRemove).toHaveBeenCalledTimes(1);
    });

    it('uses runTransaction atomically for renew and release without touching foreign locks', async () => {
        const foreignLock: WritingGradingLock = {
            submissionId: 'sub-1',
            teacherId: 'teacher-2',
            sessionId: 'sess-2',
            heartbeatAt: Date.now(),
            expiresAt: Date.now() + 60_000,
        };
        (runTransaction as any).mockImplementation(async (_ref: string, updater: (cur: any) => any) => {
            // Simulate RTDB optimistic null pass followed by real server state retry
            const pass1 = updater(null);
            if (pass1 === undefined) {
                return {
                    committed: false,
                    snapshot: { exists: () => false, val: () => null },
                };
            }
            const pass2 = updater(foreignLock);
            return {
                committed: pass2 !== undefined,
                snapshot: {
                    exists: () => true,
                    val: () => foreignLock,
                },
            };
        });

        const renewRes = await renewWritingGradingLock('sub-1', 'teacher-1', 'sess-1');
        expect(renewRes.success).toBe(false);
        expect(renewRes.conflict?.teacherId).toBe('teacher-2');
        expect(renewRes.error).toContain('another session');
        expect(mockDisconnectCancel).toHaveBeenCalledTimes(1);

        const releaseRes = await releaseWritingGradingLock('sub-1', 'teacher-1', 'sess-1');
        expect(releaseRes.success).toBe(false);
        expect(get).not.toHaveBeenCalled();
    });

    it('serializes release after an in-flight renew so renew cannot resurrect a released lock', async () => {
        let serverState: WritingGradingLock | null = {
            submissionId: 'sub-serial',
            teacherId: 'teacher-1',
            sessionId: 'sess-1',
            heartbeatAt: Date.now(),
            expiresAt: Date.now() + 60_000,
        };
        let releaseFirstRenew!: () => void;
        let markRenewEntered!: () => void;
        const renewEntered = new Promise<void>((resolve) => {
            markRenewEntered = resolve;
        });
        let callCount = 0;

        (runTransaction as any).mockImplementation(async (_ref: string, updater: (cur: any) => any) => {
            callCount += 1;
            if (callCount === 1) {
                await new Promise<void>((resolve) => {
                    releaseFirstRenew = resolve;
                    markRenewEntered();
                });
            }
            const next = updater(serverState);
            if (next !== undefined) {
                serverState = next;
            }
            return {
                committed: next !== undefined,
                snapshot: {
                    exists: () => serverState != null,
                    val: () => serverState,
                },
            };
        });

        const renewPromise = renewWritingGradingLock('sub-serial', 'teacher-1', 'sess-1');
        const releasePromise = releaseWritingGradingLock('sub-serial', 'teacher-1', 'sess-1');

        await renewEntered;
        releaseFirstRenew();

        const [renewRes, releaseRes] = await Promise.all([renewPromise, releasePromise]);
        expect(renewRes.success).toBe(true);
        expect(releaseRes.success).toBe(true);
        expect(serverState).toBeNull();
    });

    it('subscribes to live lock updates and cancels disconnect handler on demand', async () => {
        const liveLock: WritingGradingLock = {
            submissionId: 'sub-live',
            teacherId: 'teacher-2',
            sessionId: 'sess-2',
            heartbeatAt: Date.now(),
            expiresAt: Date.now() + 60_000,
        };
        (onValue as any).mockImplementation((_ref: string, cb: (snap: { exists: () => boolean; val: () => unknown }) => void) => {
            cb({ exists: () => true, val: () => liveLock });
            return mockUnsubscribe;
        });

        const received: Array<WritingGradingLock | null> = [];
        const unsub = subscribeWritingGradingLock('sub-live', (lock) => received.push(lock));
        expect(received).toEqual([liveLock]);
        unsub();
        expect(mockUnsubscribe).toHaveBeenCalledTimes(1);

        await cancelWritingGradingLockDisconnect('sub-live');
        expect(mockDisconnectCancel).toHaveBeenCalledTimes(1);
    });
});
