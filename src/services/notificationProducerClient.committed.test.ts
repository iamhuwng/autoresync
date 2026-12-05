import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyCommittedEvent } from './notificationProducerClient';

const eventId = '00000000-0000-4000-8000-000000000123';
const foundation = vi.hoisted(() => ({
    actor: 'teacher-1',
    token: vi.fn(),
    get: vi.fn(),
    report: vi.fn(),
    restore: vi.fn(),
    writing: vi.fn(),
}));

vi.mock('firebase/auth', () => ({ getAuth: () => ({ currentUser: { uid: foundation.actor, getIdToken: foundation.token } }) }));
vi.mock('firebase/database', () => ({ ref: (_db: unknown, path?: string) => path || '', get: foundation.get }));
vi.mock('./firebase', () => ({ database: {} }));
vi.mock('./restoreGuard', () => ({ isRestoreInProgress: foundation.restore }));
vi.mock('./reportingService', () => ({ reportingService: { reportNotificationFailure: foundation.report } }));
vi.mock('./writingNotificationClient', () => ({ notifyWritingCommitted: foundation.writing }));

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VITE_HOMEWORK_NOTIFICATION_URL', 'https://notify.example');
    foundation.actor = 'teacher-1';
    foundation.token.mockResolvedValue('token');
    foundation.restore.mockResolvedValue(false);
    foundation.writing.mockResolvedValue({ status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0 });
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe('committed ordinary notifications routed through Worker /events', () => {
    it('routes result-completed including 167+ byte Listening solo result IDs through /events', async () => {
        foundation.actor = 'student-1';
        const listeningResultId = 'listening_solo__course_material__student1__material_cambridge_18_test_1__course_ielts_band_7__module_listening_section_4__attempt-2026-12-05T10%2E20%2E30Z-abcdef123456';
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response(JSON.stringify({ status: 'created' }), { status: 200 }),
        );

        await expect(notifyCommittedEvent({ eventKind: 'result-completed', resultId: listeningResultId }))
            .resolves.toEqual({ status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0 });

        expect(fetchMock).toHaveBeenCalledWith(
            'https://notify.example/events',
            expect.objectContaining({
                method: 'POST',
                headers: expect.objectContaining({ Authorization: 'Bearer token' }),
                body: JSON.stringify({ kind: 'result-completed', resultId: listeningResultId }),
            }),
        );
    });

    it('reports rejected result-completed delivery without rejecting caller', async () => {
        foundation.actor = 'student-1';
        vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response(JSON.stringify({ status: 'ordinary_denied' }), { status: 403 }),
        );

        await expect(notifyCommittedEvent({ eventKind: 'result-completed', resultId: 'result-1' }))
            .resolves.toMatchObject({ status: 'failed', failed: 1, code: 'ordinary_denied' });
        expect(foundation.report).toHaveBeenCalledWith(expect.objectContaining({
            action: 'notification_delivery_failed',
            route: 'firestore-do',
            failed: 1,
        }));
    });

    it('routes feedback-saved and result-reviewed through /events with identity-only payloads', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'created' }), { status: 200 }))
            .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'replayed' }), { status: 200 }));

        await expect(notifyCommittedEvent({ eventKind: 'feedback-saved', resultId: 'result-1', eventId }))
            .resolves.toEqual({ status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0 });
        await expect(notifyCommittedEvent({ eventKind: 'result-reviewed', resultId: 'result-1', eventId }))
            .resolves.toEqual({ status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0 });

        expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
            kind: 'feedback-saved',
            resultId: 'result-1',
            eventId,
        });
        expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
            kind: 'result-reviewed',
            resultId: 'result-1',
            eventId,
        });
    });

    it('coalesces an active feedback occurrence, rejects an actor change, and bounds timeout', async () => {
        vi.useFakeTimers();
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(new Promise(() => {}));
        const event = { eventKind: 'feedback-saved', resultId: 'result-1', eventId } as const;
        const pending = notifyCommittedEvent(event);
        expect(notifyCommittedEvent(event)).toBe(pending);
        await vi.advanceTimersByTimeAsync(0);
        foundation.actor = 'teacher-2';
        await expect(notifyCommittedEvent(event))
            .resolves.toMatchObject({ status: 'failed', unattempted: 1, code: 'notification_actor_changed' });
        await vi.advanceTimersByTimeAsync(15_000);
        await expect(pending).resolves.toMatchObject({ status: 'unknown', unknown: 1, code: 'notification_timeout' });
        expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('skips delivery during restore and rejects invalid identity before sending', async () => {
        const network = vi.spyOn(globalThis, 'fetch');
        foundation.restore.mockResolvedValueOnce(true);
        await expect(notifyCommittedEvent({ eventKind: 'result-reviewed', resultId: 'result-1', eventId }))
            .resolves.toMatchObject({ status: 'skipped', code: 'restore_in_progress' });
        await expect(notifyCommittedEvent({ eventKind: 'result-reviewed', resultId: 'result-1', eventId: '../x' }))
            .resolves.toMatchObject({ status: 'failed', unattempted: 1, code: 'notification_event_invalid' });
        expect(network).not.toHaveBeenCalled();
    });

    it('routes class-membership join-pending to /events and maps paired outcomes', async () => {
        foundation.actor = 'student-1';
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response(JSON.stringify({
                status: 'created',
                outcomes: [
                    { recipient: 'student', status: 'created' },
                    { recipient: 'teacher', status: 'created' },
                ],
            }), { status: 200 }),
        );

        const result = await notifyCommittedEvent({
            eventKind: 'class-membership',
            action: 'join-pending',
            classId: 'class-1',
            studentId: 'student-1',
            occurredAt: 1765000000000,
        });

        expect(result).toMatchObject({ status: 'written', delivered: 2, failed: 0, unknown: 0, unattempted: 0 });
        expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
            kind: 'class-membership',
            action: 'join-pending',
            classId: 'class-1',
            studentId: 'student-1',
            occurredAt: 1765000000000,
        });
    });

    it('maps partial paired outcomes on assignment-approved and reports delivery failure', async () => {
        foundation.actor = 'admin-1';
        vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response(JSON.stringify({
                status: 'partial',
                outcomes: [
                    { recipient: 'teacher', status: 'created' },
                    { recipient: 'student', status: 'unknown' },
                ],
            }), { status: 503 }),
        );

        const result = await notifyCommittedEvent({
            eventKind: 'assignment-approved',
            requestId: 'req-1',
            occurredAt: 1765000000000,
        });

        expect(result).toMatchObject({ status: 'unknown', delivered: 1, failed: 0, unknown: 1, unattempted: 0 });
        expect(foundation.report).toHaveBeenCalledWith(expect.objectContaining({
            action: 'approveStudentRequest',
            route: 'firestore-do',
            delivered: 1,
            unknown: 1,
        }));
    });

    it('routes course-type-decided through /events with identity-only payload', async () => {
        foundation.actor = 'admin-1';
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response(JSON.stringify({ status: 'created' }), { status: 200 }),
        );

        const result = await notifyCommittedEvent({
            eventKind: 'course-type-decided',
            requestId: 'ct-1',
            decision: 'rejected',
            occurredAt: 1765000000000,
        });

        expect(result).toEqual({ status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0 });
        expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
            kind: 'course-type-decided',
            requestId: 'ct-1',
            decision: 'rejected',
            occurredAt: 1765000000000,
        });
    });
});
