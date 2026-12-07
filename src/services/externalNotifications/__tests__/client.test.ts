import { expect, it, vi } from 'vitest';
import {
    createExternalNotificationClient,
    resolveNotificationPlan,
} from '../index';

const BASE_NOW = 1_750_000_000_000;

function buildSampleDispatchRequest() {
    const plan = resolveNotificationPlan({
        eventKind: 'homework_assigned',
        audience: { kind: 'students', studentIds: ['stu-1'] },
        now: BASE_NOW,
    });
    return {
        eventId: 'ev-1',
        eventKind: 'homework_assigned' as const,
        entityId: 'hw-1',
        homeworkTitle: 'Unit 1 Reading',
        plan,
        renderedIndividualMessage: 'New homework assigned.',
        recipients: [],
        requestedAt: BASE_NOW,
    };
}

it('short-circuits cleanly when feature flag is OFF without calling fetch', async () => {
    const mockFetch = vi.fn();
    const client = createExternalNotificationClient({
        enabled: false,
        workerUrl: 'http://localhost:8791',
        getIdToken: async () => 'id-token',
        checkRestoreInProgress: async () => false,
        fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(client.isEnabled()).toBe(false);
    const dispatchRes = await client.dispatch(buildSampleDispatchRequest());
    expect(dispatchRes.degraded).toBe(true);
    expect(dispatchRes.summary.status).toBe('skipped');
    expect(await client.getDeliveries('hw-1')).toEqual([]);
    expect(await client.checkConnection('student', 'stu-1')).toBe('unlinked');
    expect(mockFetch).not.toHaveBeenCalled();
});

it('blocks dispatch and retry when database restore is in progress', async () => {
    const mockFetch = vi.fn();
    const client = createExternalNotificationClient({
        enabled: true,
        workerUrl: 'http://localhost:8791',
        getIdToken: async () => 'id-token',
        checkRestoreInProgress: async () => true,
        fetchImpl: mockFetch as unknown as typeof fetch,
    });

    const dispatchRes = await client.dispatch(buildSampleDispatchRequest());
    expect(dispatchRes.degraded).toBe(true);
    expect(dispatchRes.summary.status).toBe('skipped');
    expect(dispatchRes.error).toMatch(/restore/i);

    const retryRes = await client.retryRun('hw-1', 'ev-1');
    expect(retryRes.degraded).toBe(true);
    expect(retryRes.summary.status).toBe('skipped');
    expect(mockFetch).not.toHaveBeenCalled();
});

it('degrades gracefully when worker is offline without throwing', async () => {
    const mockFetch = vi.fn(async () => {
        throw new Error('Failed to fetch');
    });
    const client = createExternalNotificationClient({
        enabled: true,
        workerUrl: 'http://localhost:8791',
        getIdToken: async () => 'id-token',
        checkRestoreInProgress: async () => false,
        fetchImpl: mockFetch as unknown as typeof fetch,
    });

    const dispatchRes = await client.dispatch(buildSampleDispatchRequest());
    expect(dispatchRes.degraded).toBe(true);
    expect(dispatchRes.summary.status).toBe('failed');
    expect(dispatchRes.error).toMatch(/unreachable/i);

    const readinessRes = await client.checkReadiness({
        eventKind: 'homework_assigned',
        audience: { kind: 'students', studentIds: ['stu-1'] },
    });
    expect(readinessRes.ok).toBe(false);
    expect(readinessRes.error).toMatch(/unreachable/i);
});

it('degrades gracefully on restore-check rejection and malformed 200 JSON payloads', async () => {
    const clientRestoreFail = createExternalNotificationClient({
        enabled: true,
        workerUrl: 'http://localhost:8791',
        getIdToken: async () => 'id-token',
        checkRestoreInProgress: async () => {
            throw new Error('RTDB offline');
        },
        fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    const r1 = await clientRestoreFail.dispatch(buildSampleDispatchRequest());
    expect(r1.degraded).toBe(true);
    expect(r1.summary.status).toBe('failed');
    expect(r1.error).toMatch(/restore guard/i);

    const clientBadJson = createExternalNotificationClient({
        enabled: true,
        workerUrl: 'http://localhost:8791',
        getIdToken: async () => 'id-token',
        checkRestoreInProgress: async () => false,
        fetchImpl: vi.fn(async () => new Response('{"unexpected":true}', { status: 200 })) as unknown as typeof fetch,
    });
    const r2 = await clientBadJson.dispatch(buildSampleDispatchRequest());
    expect(r2.degraded).toBe(true);
    expect(r2.summary.status).toBe('failed');
    expect(r2.error).toMatch(/invalid dispatch payload/i);
});

it('sends Authorization Bearer token and returns parsed responses on success', async () => {
    const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
        expect(init?.headers).toMatchObject({ Authorization: 'Bearer firebase-jwt-123' });
        if (url.endsWith('/external-notifications/dispatch')) {
            return new Response(
                JSON.stringify({
                    runId: 'ev-1',
                    outcomes: [
                        {
                            destinationKey: 'student:stu-1',
                            destinationKind: 'zalo_private',
                            studentId: 'stu-1',
                            status: 'accepted',
                            attemptedAt: BASE_NOW,
                            providerMessageId: 'zalo-msg-99',
                        },
                    ],
                    summary: {
                        status: 'completed',
                        totalTargets: 1,
                        counts: {
                            accepted: 1,
                            fallback_email: 0,
                            skipped: 0,
                            failed: 0,
                            unavailable: 0,
                            opted_out: 0,
                        },
                        hasRetryableTargets: false,
                        truthfulNote: '1 accepted by external API.',
                    },
                    teacherFailureAlert: null,
                }),
                { status: 200 },
            );
        }
        if (url.includes('/external-notifications/connections?')) {
            return new Response(
                JSON.stringify({
                    connection: {
                        destinationId: 'zgr-class-1',
                        status: 'verified',
                    },
                }),
                { status: 200 },
            );
        }
        return new Response(JSON.stringify({ runs: [] }), { status: 200 });
    });

    const client = createExternalNotificationClient({
        enabled: true,
        workerUrl: 'http://localhost:8791/',
        getIdToken: async () => 'firebase-jwt-123',
        checkRestoreInProgress: async () => false,
        fetchImpl: mockFetch as unknown as typeof fetch,
    });

    const res = await client.dispatch(buildSampleDispatchRequest());
    expect(res.degraded).toBeUndefined();
    expect(res.summary.status).toBe('completed');
    expect(res.outcomes[0].providerMessageId).toBe('zalo-msg-99');

    const status = await client.checkConnection('class', 'cls-1');
    expect(status).toBe('verified');
});

it.each([401, 403])('returns denied for HTTP %s and keeps legacy getters safe', async status => {
    const client = createExternalNotificationClient({
        enabled: true, workerUrl: 'http://localhost:8791', getIdToken: async () => 'fake-token',
        fetchImpl: async () => Response.json({ error: 'Access denied' }, { status }),
    });
    await expect(client.getConnectionResult('student', 'stu-1')).resolves.toEqual({ status: 'denied', error: 'Access denied' });
    await expect(client.getDeliveriesResult('hw-1')).resolves.toEqual({ status: 'denied', error: 'Access denied' });
    await expect(client.getStudentPreferenceResult('stu-1')).resolves.toMatchObject({ status: 'denied', error: 'Access denied' });
    await expect(client.getStudentPreference('stu-1')).resolves.toBeNull();
    await expect(client.getTeacherPreferenceResult('teacher-1', 'class', 'class-1')).resolves.toEqual({ status: 'denied', error: 'Access denied' });
    await expect(client.getTeacherPreference('teacher-1', 'class', 'class-1')).resolves.toBeNull();
    await expect(client.getConnection('student', 'stu-1')).resolves.toBeNull();
    await expect(client.getDeliveries('hw-1')).resolves.toEqual([]);
});

it('preserves teacher preference lookup errors and returns saved class defaults', async () => {
    const preference = { deliveryMode: 'both', sendOnAssignment: false, send24hReminder: true, emailFallbackEnabled: false };
    const fetchImpl = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ preference: null }))
        .mockRejectedValueOnce(new Error('Worker offline'))
        .mockResolvedValueOnce(Response.json({ error: 'Server error', code: 'INTERNAL_ERROR' }, { status: 500 }))
        .mockResolvedValueOnce(Response.json({ preference }));
    const client = createExternalNotificationClient({
        enabled: true, workerUrl: 'http://localhost:8791', getIdToken: async () => 'tok', fetchImpl,
    });
    const lookup = () => client.getTeacherPreferenceResult('teacher-1', 'class', 'class-1');
    await expect(lookup()).resolves.toEqual({ status: 'empty' });
    await expect(lookup()).resolves.toMatchObject({ status: 'offline' });
    await expect(lookup()).resolves.toMatchObject({ status: 'error', code: 'INTERNAL_ERROR' });
    await expect(lookup()).resolves.toEqual({ status: 'ok', data: preference });
});

it('distinguishes absent preferences from transport and Worker failures', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ preference: null }))
        .mockRejectedValueOnce(new Error('Worker offline'))
        .mockResolvedValueOnce(Response.json({ error: 'Server error', code: 'INTERNAL_ERROR' }, { status: 500 }))
        .mockResolvedValueOnce(Response.json({ preference: { zaloOptOut: true } }));
    const client = createExternalNotificationClient({
        enabled: true, workerUrl: 'http://localhost:8791', getIdToken: async () => 'tok', fetchImpl,
    });
    await expect(client.getStudentPreferenceResult('stu-1')).resolves.toEqual({ status: 'empty' });
    await expect(client.getStudentPreferenceResult('stu-1')).resolves.toMatchObject({ status: 'offline' });
    await expect(client.getStudentPreferenceResult('stu-1')).resolves.toMatchObject({ status: 'error', code: 'INTERNAL_ERROR' });
    await expect(client.getStudentPreferenceResult('stu-1')).resolves.toEqual({ status: 'ok', data: { zaloOptOut: true } });
});

it('distinguishes disabled, offline, malformed, and empty lookup responses', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const options = { workerUrl: 'http://localhost:8791', getIdToken: async () => 'fake-token', fetchImpl };
    const disabled = createExternalNotificationClient({ ...options, enabled: false });
    const active = createExternalNotificationClient({ ...options, enabled: true });
    await expect(disabled.getDeliveriesResult('hw-1')).resolves.toMatchObject({ status: 'disabled' });
    expect(fetchImpl).not.toHaveBeenCalled();

    fetchImpl.mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(Response.json({}))
        .mockResolvedValueOnce(Response.json({ connection: null }))
        .mockResolvedValueOnce(Response.json({ runs: [] }));
    await expect(active.getConnectionResult('student', 'stu-1')).resolves.toMatchObject({ status: 'offline' });
    await expect(active.getDeliveriesResult('hw-1')).resolves.toMatchObject({ status: 'error' });
    await expect(active.getConnectionResult('student', 'stu-1')).resolves.toEqual({ status: 'empty' });
    await expect(active.getDeliveriesResult('hw-1')).resolves.toEqual({ status: 'empty' });
});
