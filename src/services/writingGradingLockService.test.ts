import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get, onDisconnect, runTransaction } from 'firebase/database';
import {
    acquireWritingGradingLock,
    releaseWritingGradingLock,
    renewWritingGradingLock,
    type WritingGradingLock,
} from './writingGradingLockService';

const { mockDisconnectRemove, mockDisconnectCancel } = vi.hoisted(() => ({
    mockDisconnectRemove: vi.fn(),
    mockDisconnectCancel: vi.fn(),
}));

vi.mock('./firebase', () => ({
    database: {},
}));

vi.mock('firebase/database', () => ({
    ref: vi.fn((_db: unknown, path?: string) => path ?? '__root__'),
    get: vi.fn(),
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
    });

    it('strips undefined teacherName and registers onDisconnect removal on acquire', async () => {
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

    it('uses runTransaction atomically for renew and release without touching foreign locks', async () => {
        const foreignLock: WritingGradingLock = {
            submissionId: 'sub-1',
            teacherId: 'teacher-2',
            sessionId: 'sess-2',
            heartbeatAt: Date.now(),
            expiresAt: Date.now() + 60_000,
        };
        (runTransaction as any).mockImplementation(async (_ref: string, updater: (cur: any) => any) => {
            const next = updater(foreignLock);
            return {
                committed: next !== undefined,
                snapshot: {
                    exists: () => true,
                    val: () => foreignLock,
                },
            };
        });

        const renewRes = await renewWritingGradingLock('sub-1', 'teacher-1', 'sess-1');
        expect(renewRes.success).toBe(false);
        expect(mockDisconnectCancel).toHaveBeenCalledTimes(1);

        const releaseRes = await releaseWritingGradingLock('sub-1', 'teacher-1', 'sess-1');
        expect(releaseRes.success).toBe(false);
        expect(get).not.toHaveBeenCalled();
    });
});
