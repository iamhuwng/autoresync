import { describe, expect, it, vi } from 'vitest';
import {
    ZALO_DISPOSABLE_PROJECT_ID, assertDisposableProject, createExternalNotificationHttpHandler,
    createExternalNotificationService, createFirebaseRtdbExternalNotificationStore, createPilotEmailAdapter,
    createZaloDeliveryAdapter, redactZaloToken, type PilotEmailOutboxRecord,
} from '../external-notifications/index';
import {
    createMemoryCredentialStore, createMemoryStore, OTHER_TEACHER, STUDENT_1, TEACHER, TEST_ALLOWLIST,
    TEST_WEBHOOK_BASE_URL,
} from './external-notifications.testHelpers';

describe('External Notification Engine — Project & Allowlist Safety', () => {
    it('hard-refuses production and shared spare projects in store and project guard', () => {
        expect(() => assertDisposableProject('temp-a1437')).toThrow(/forbidden/i);
        expect(() => assertDisposableProject('luyentap-pdf-qa-20261021')).toThrow(/forbidden/i);
        expect(() =>
            createFirebaseRtdbExternalNotificationStore({
                projectId: 'temp-a1437',
                databaseUrl: 'https://temp-a1437-default-rtdb.firebaseio.com',
                getAccessToken: async () => 'tok',
            }),
        ).toThrow(/forbidden/i);
        expect(() =>
            createFirebaseRtdbExternalNotificationStore({
                projectId: ZALO_DISPOSABLE_PROJECT_ID,
                databaseUrl: 'https://luyentap-pdf-qa-20261021-default-rtdb.firebaseio.com',
                getAccessToken: async () => 'tok',
            }),
        ).toThrow(/forbidden/i);
    });

    it('enforces deny-by-default Zalo allowlist and redacts bot token on errors', async () => {
        const secretToken = '123456:SUPER_SECRET_BOT_TOKEN';
        const mockFetch = vi.fn(async () => {
            throw new Error(`connect ECONNREFUSED https://bot-api.zaloplatforms.com/bot${secretToken}/sendMessage`);
        });
        const adapter = createZaloDeliveryAdapter({
            token: secretToken,
            allowlist: TEST_ALLOWLIST,
            fetchImpl: mockFetch as unknown as typeof fetch,
        });

        const denied = await adapter.sendMessage({
            kind: 'zalo-user',
            chatId: 'not-allowlisted-user',
            text: 'Hello',
        });
        expect(denied.status).toBe('failed');
        expect(denied.status === 'failed' && denied.errorCode).toBe('ALLOWLIST_DENIED');
        expect(mockFetch).not.toHaveBeenCalled();

        const netFail = await adapter.sendMessage({
            kind: 'zalo-user',
            chatId: 'zalo-stu-1',
            text: 'Hello',
        });
        expect(netFail.status).toBe('failed');
        if (netFail.status === 'failed') {
            expect(netFail.message).not.toContain(secretToken);
            expect(netFail.message).toContain('<redacted>');
        }
        expect(redactZaloToken(`url/bot${secretToken}/getMe`, secretToken)).toBe('url/bot<redacted>/getMe');
    });

    it('blocks @test.com and student@test.com in pilot email adapter and reports outbox write failures truthfully', async () => {
        const outbox: PilotEmailOutboxRecord[] = [];
        const adapter = createPilotEmailAdapter({
            allowlist: TEST_ALLOWLIST,
            writeOutbox: async (_id, rec) => {
                outbox.push(rec);
            },
        });

        const blocked = await adapter.sendFallbackEmail({
            to: 'student@test.com',
            subject: 'HW',
            body: 'Body',
            homeworkId: 'hw-1',
            runId: 'run-1',
            studentId: 'stu-1',
            requestedAt: 1000,
        });
        expect(blocked.status).toBe('failed');
        expect(blocked.status === 'failed' && blocked.errorCode).toBe('EMAIL_ALLOWLIST_DENIED');
        expect(outbox).toHaveLength(0);

        const failingAdapter = createPilotEmailAdapter({
            allowlist: TEST_ALLOWLIST,
            writeOutbox: async () => {
                throw new Error('RTDB unavailable');
            },
        });
        const failedWrite = await failingAdapter.sendFallbackEmail({
            to: 'sky4@hocthem.net',
            subject: 'HW',
            body: 'Body',
            homeworkId: 'hw-1',
            runId: 'run-1',
            studentId: 'stu-1',
            requestedAt: 1000,
        });
        expect(failedWrite.status).toBe('failed');
        expect(failedWrite.status === 'failed' && failedWrite.errorCode).toBe('OUTBOX_WRITE_FAILED');
    });
});

describe('External Notification HTTP routing', () => {
    it('enforces HTTP auth (401), CORS (5193 allowed, 5173 rejected), and 501 for unknown routes', async () => {
        const mem = createMemoryStore();
        const service = createExternalNotificationService({
            store: mem.store,
            credentialStore: createMemoryCredentialStore(),
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'disposable-spare',
            allowlist: TEST_ALLOWLIST,
            emailAdapter: createPilotEmailAdapter({
                allowlist: TEST_ALLOWLIST,
                writeOutbox: (id, rec) => mem.store.writePilotEmailOutbox(id, rec),
            }),
        });
        const handler = createExternalNotificationHttpHandler({
            service,
            authenticate: async () => null,
        });

        const healthAllowed = await handler(
            new Request('http://localhost:8791/health', { headers: { Origin: 'http://localhost:5193' } }),
        );
        expect(healthAllowed.status).toBe(200);
        expect(healthAllowed.headers.get('access-control-allow-origin')).toBe('http://localhost:5193');

        const healthRejected = await handler(
            new Request('http://localhost:8791/health', { headers: { Origin: 'http://localhost:5173' } }),
        );
        expect(healthRejected.status).toBe(200);
        expect(healthRejected.headers.get('access-control-allow-origin')).toBeNull();

        const unauth = await handler(
            new Request('http://localhost:8791/external-notifications/deliveries/hw1'),
        );
        expect(unauth.status).toBe(401);

        const unknown = await handler(new Request('http://localhost:8791/unknown-route'));
        expect(unknown.status).toBe(501);
        expect(await unknown.json()).toMatchObject({ status: 'disabled_in_zalo_isolation' });
    });
});

it('rejects malformed nested IDs and sanitizes unexpected errors', async () => {
    const mem = createMemoryStore();
    const studentLookup = vi.spyOn(mem.store, 'getStudentConnection');
    const service = createExternalNotificationService({
        store: mem.store,
        credentialStore: createMemoryCredentialStore(),
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
        emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
    });
    const handler = createExternalNotificationHttpHandler({ service, authenticate: async () => TEACHER });
    const invalid = await handler(new Request('http://localhost:8791/external-notifications/readiness', {
        method: 'POST',
        body: JSON.stringify({ eventKind: 'homework_assigned', audience: { kind: 'students', studentIds: ['bad/id'] } }),
    }));
    expect(invalid.status).toBe(400);
    expect(studentLookup).not.toHaveBeenCalled();

    vi.spyOn(mem.store, 'readHomeworkOwner').mockRejectedValueOnce(new Error('Sensitive internal exception'));
    const failed = await handler(new Request('http://localhost:8791/external-notifications/deliveries/hw1'));
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ status: 'error', code: 'INTERNAL_ERROR', error: 'Unexpected server error.' });
});

it('rejects foreign teacher preference access and raw destination ID linking', async () => {
    const mem = createMemoryStore({ entityOwners: { class_cls1: OTHER_TEACHER.uid } });
    const service = createExternalNotificationService({
        store: mem.store,
        credentialStore: createMemoryCredentialStore(),
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
        emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
    });
    const query = { teacherId: TEACHER.uid, entityKind: 'class' as const, entityId: 'cls1' };
    await expect(service.getTeacherPreference(TEACHER, query)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.saveTeacherPreference(TEACHER, {
        ...query, preference: { deliveryMode: 'group', emailFallbackEnabled: false, sendOnAssignment: true, send24hReminder: true },
    })).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.upsertConnection(STUDENT_1, {
        targetKind: 'student', studentId: STUDENT_1.uid, status: 'verified', destinationId: 'blocked-user',
    })).rejects.toMatchObject({ code: 'RAW_DESTINATION_ID_DISALLOWED' });
    expect(await mem.store.listStudentConnections(STUDENT_1.uid)).toEqual([]);
});
