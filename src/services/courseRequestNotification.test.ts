import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuth } from 'firebase/auth';
import { isRestoreInProgress } from './restoreGuard';
import { notifyCommittedEvent } from './notificationProducerClient';

vi.mock('firebase/auth', () => ({
    getAuth: vi.fn(() => ({ currentUser: { uid: 'teacher-1', getIdToken: vi.fn().mockResolvedValue('token') } })),
}));
vi.mock('firebase/database', () => ({
    get: vi.fn(),
    ref: vi.fn((_database, path) => path ?? '/'),
}));
vi.mock('./firebase', () => ({ database: {} }));
vi.mock('./restoreGuard', () => ({ isRestoreInProgress: vi.fn().mockResolvedValue(false) }));
vi.mock('./reportingService', () => ({ reportingService: { reportNotificationFailure: vi.fn() } }));

const event = {
    eventKind: 'course-request-decided' as const,
    requestId: 'request-1',
    decision: 'approved' as const,
    occurredAt: 1234,
};

describe('committed course request notification', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv('VITE_HOMEWORK_NOTIFICATION_URL', 'https://notify.example');
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it('routes approved course request decision through Worker /events', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response(JSON.stringify({ status: 'created' }), { status: 200 }),
        );
        const result = await notifyCommittedEvent(event);
        expect(result).toEqual({ status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0 });
        expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
            kind: 'course-request-decided',
            requestId: 'request-1',
            decision: 'approved',
            occurredAt: 1234,
        });
    });

    it('routes declined course request decision through Worker /events', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response(JSON.stringify({ status: 'replayed' }), { status: 200 }),
        );
        const result = await notifyCommittedEvent({ ...event, decision: 'denied' });
        expect(result).toEqual({ status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0 });
        expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
            kind: 'course-request-decided',
            requestId: 'request-1',
            decision: 'denied',
            occurredAt: 1234,
        });
    });

    it('skips during restore and blocks unauthenticated or invalid events before fetch', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch');
        vi.mocked(isRestoreInProgress).mockResolvedValueOnce(true);
        expect((await notifyCommittedEvent(event)).status).toBe('skipped');

        vi.mocked(getAuth).mockReturnValueOnce({ currentUser: null } as any);
        expect((await notifyCommittedEvent(event)).status).toBe('failed');

        expect((await notifyCommittedEvent({ ...event, requestId: '../bad' })).status).toBe('failed');
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
