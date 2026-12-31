import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { get, ref, remove, set, type Database } from 'firebase/database';

const activeDatabase = vi.hoisted(() => ({ current: null as unknown as Database }));

vi.mock('./firebase', () => ({
    get database() {
        return activeDatabase.current;
    },
}));

vi.mock('./restoreGuard', () => ({
    withRestoreGuard:
        (_name: string, _fallback: unknown) =>
            (fn: (...args: unknown[]) => Promise<unknown>) =>
                fn,
}));

import {
    acquireWritingGradingLock,
    getWritingGradingLock,
    releaseWritingGradingLock,
    renewWritingGradingLock,
} from './writingGradingLockService';

const describeEmulator = process.env.FIREBASE_DATABASE_EMULATOR_HOST ? describe : describe.skip;
const dir = path.dirname(fileURLToPath(import.meta.url));
const rules = readFileSync(path.resolve(dir, '../../database.rules.json'), 'utf8');
const [host, portText] = (process.env.FIREBASE_DATABASE_EMULATOR_HOST ?? '127.0.0.1:9000').split(':');

let testEnv: RulesTestEnvironment;

describeEmulator('writingGradingLockService (RTDB emulator)', () => {
    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: 'demo-writing-grading-lock-service',
            database: { host, port: Number(portText || 9000), rules },
        });
        await testEnv.withSecurityRulesDisabled(async (context) => {
            const db = context.database() as unknown as Database;
            await set(ref(db, 'users/teacher-1'), { role: 'teacher', status: 'active' });
            await set(ref(db, 'users/teacher-2'), { role: 'teacher', status: 'active' });
        });
    });

    beforeEach(async () => {
        await testEnv.withSecurityRulesDisabled(async (context) => {
            const db = context.database() as unknown as Database;
            await remove(ref(db, 'writing_grading_locks'));
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    it('renews an acquired lock even with a cold local RTDB cache (no active onValue listener)', async () => {
        activeDatabase.current = testEnv.authenticatedContext('teacher-1').database() as unknown as Database;

        const acquired = await acquireWritingGradingLock({
            submissionId: 'sub-renew-1',
            teacherId: 'teacher-1',
            teacherName: 'Teacher One',
            sessionId: 'sess-1',
        });
        expect(acquired.success).toBe(true);
        expect(acquired.lock?.sessionId).toBe('sess-1');

        const renewed = await renewWritingGradingLock('sub-renew-1', 'teacher-1', 'sess-1');
        expect(renewed.success).toBe(true);
        expect(renewed.error).toBeUndefined();
        expect(renewed.lock?.teacherId).toBe('teacher-1');
        expect(renewed.lock?.sessionId).toBe('sess-1');
        expect(renewed.lock?.teacherName).toBe('Teacher One');
    });

    it('re-establishes an uncontested lock on renew if onDisconnect removed it after a transient drop', async () => {
        activeDatabase.current = testEnv.authenticatedContext('teacher-1').database() as unknown as Database;

        const acquired = await acquireWritingGradingLock({
            submissionId: 'sub-drop-1',
            teacherId: 'teacher-1',
            teacherName: 'Teacher One',
            sessionId: 'sess-1',
        });
        expect(acquired.success).toBe(true);

        // Simulate Firebase RTDB server executing onDisconnect().remove() on a brief WebSocket drop
        await testEnv.withSecurityRulesDisabled(async (context) => {
            const db = context.database() as unknown as Database;
            await remove(ref(db, 'writing_grading_locks/sub-drop-1'));
        });

        const renewed = await renewWritingGradingLock('sub-drop-1', 'teacher-1', 'sess-1');
        expect(renewed.success).toBe(true);
        expect(renewed.lock?.teacherId).toBe('teacher-1');
        expect(renewed.lock?.sessionId).toBe('sess-1');

        const stored = await getWritingGradingLock('sub-drop-1');
        expect(stored?.sessionId).toBe('sess-1');
    });

    it('does not overwrite another teacher active lock on acquire, renew, or release', async () => {
        activeDatabase.current = testEnv.authenticatedContext('teacher-1').database() as unknown as Database;
        const acquired = await acquireWritingGradingLock({
            submissionId: 'sub-conflict-1',
            teacherId: 'teacher-1',
            teacherName: 'Teacher One',
            sessionId: 'sess-1',
        });
        expect(acquired.success).toBe(true);

        // Switch to teacher-2 (cold local cache on teacher-2's client)
        activeDatabase.current = testEnv.authenticatedContext('teacher-2').database() as unknown as Database;

        const acquireAttempt = await acquireWritingGradingLock({
            submissionId: 'sub-conflict-1',
            teacherId: 'teacher-2',
            teacherName: 'Teacher Two',
            sessionId: 'sess-2',
            forceSameTeacherTakeover: true,
        });
        expect(acquireAttempt.success).toBe(false);
        expect(acquireAttempt.conflict?.teacherId).toBe('teacher-1');

        const renewAttempt = await renewWritingGradingLock('sub-conflict-1', 'teacher-2', 'sess-2');
        expect(renewAttempt.success).toBe(false);
        expect(renewAttempt.error).toContain('another session');

        const releaseAttempt = await releaseWritingGradingLock('sub-conflict-1', 'teacher-2', 'sess-2');
        expect(releaseAttempt.success).toBe(false);

        // Verify teacher-1's lock is still intact
        await testEnv.withSecurityRulesDisabled(async (context) => {
            const db = context.database() as unknown as Database;
            const snap = await get(ref(db, 'writing_grading_locks/sub-conflict-1'));
            expect(snap.val()?.teacherId).toBe('teacher-1');
            expect(snap.val()?.sessionId).toBe('sess-1');
        });
    });

    it('rejects renewing an older tab session after the same teacher took over in a new tab', async () => {
        activeDatabase.current = testEnv.authenticatedContext('teacher-1').database() as unknown as Database;

        await acquireWritingGradingLock({
            submissionId: 'sub-tab-1',
            teacherId: 'teacher-1',
            teacherName: 'Teacher One',
            sessionId: 'sess-tab-1',
        });

        const takeover = await acquireWritingGradingLock({
            submissionId: 'sub-tab-1',
            teacherId: 'teacher-1',
            teacherName: 'Teacher One',
            sessionId: 'sess-tab-2',
            forceSameTeacherTakeover: true,
        });
        expect(takeover.success).toBe(true);
        expect(takeover.lock?.sessionId).toBe('sess-tab-2');

        const staleRenew = await renewWritingGradingLock('sub-tab-1', 'teacher-1', 'sess-tab-1');
        expect(staleRenew.success).toBe(false);
        expect(staleRenew.error).toContain('another session');

        const stored = await getWritingGradingLock('sub-tab-1');
        expect(stored?.sessionId).toBe('sess-tab-2');
    });

    it('releases own lock cleanly with a cold cache', async () => {
        activeDatabase.current = testEnv.authenticatedContext('teacher-1').database() as unknown as Database;

        await acquireWritingGradingLock({
            submissionId: 'sub-release-1',
            teacherId: 'teacher-1',
            teacherName: 'Teacher One',
            sessionId: 'sess-1',
        });

        const released = await releaseWritingGradingLock('sub-release-1', 'teacher-1', 'sess-1');
        expect(released.success).toBe(true);

        const stored = await getWritingGradingLock('sub-release-1');
        expect(stored).toBeNull();
    });
});
