import { describe, expect, it, vi } from 'vitest';
import {
    createExternalNotificationsWorkerHandler,
    type ExternalNotificationsWorkerEnv,
} from '../external-notifications-worker';
import {
    PRODUCTION_APP_ORIGIN,
    PRODUCTION_FIREBASE_PROJECT_ID,
    PRODUCTION_RTDB_ORIGIN,
    createProductionEmailFallbackAdapter,
    createZaloDeliveryAdapter,
} from '../external-notifications';

const PROD_ENV: ExternalNotificationsWorkerEnv = {
    EXTERNAL_NOTIFICATIONS_ENV: 'production',
    FIREBASE_PROJECT_ID: PRODUCTION_FIREBASE_PROJECT_ID,
    FIREBASE_DB_URL: PRODUCTION_RTDB_ORIGIN,
    APP_BASE_URL: 'https://hocthem.net',
    EXTERNAL_NOTIFICATIONS_SERVICE_IDENTITY:
        'external-notifications-runtime@temp-a1437.iam.gserviceaccount.com',
    EXTERNAL_NOTIFICATIONS_GOOGLE_SA_KEY: '{}',
    ZALO_BOT_TOKEN: 'prod-secret-token-123',
};

describe('Production external-notifications Cloudflare Worker', () => {
    it('serves /health with production project and CORS for hocthem.net and kahut1 origins', async () => {
        const handler = createExternalNotificationsWorkerHandler({
            fetchImpl: vi.fn() as unknown as typeof fetch,
            getAccessToken: async () => 'sa-token',
            verifyAuthHeader: async () => ({ valid: false }),
        });

        for (const origin of ['https://hocthem.net', 'https://www.hocthem.net', 'https://kahut1.web.app', 'https://mstu.work']) {
            const healthRes = await handler(
                new Request('https://luyentap-external-notifications.iamhuwng.workers.dev/health', {
                    method: 'GET',
                    headers: { Origin: origin },
                }),
                PROD_ENV,
            );
            expect(healthRes.status).toBe(200);
            expect(healthRes.headers.get('Access-Control-Allow-Origin')).toBe(origin);
            expect(await healthRes.json()).toEqual({
                status: 'ok',
                service: 'external-notifications',
                project: 'temp-a1437',
                zaloConfigured: true,
            });

            const optionsRes = await handler(
                new Request(
                    'https://luyentap-external-notifications.iamhuwng.workers.dev/external-notifications/connections?entityKind=class&entityId=Z25QKA',
                    {
                        method: 'OPTIONS',
                        headers: { Origin: origin },
                    },
                ),
                PROD_ENV,
            );
            expect(optionsRes.status).toBe(204);
            expect(optionsRes.headers.get('Access-Control-Allow-Origin')).toBe(origin);
        }

        for (const blockedOrigin of ['http://localhost:5193', 'https://evil.hocthem.net.example.com']) {
            const blockedOriginRes = await handler(
                new Request('https://luyentap-external-notifications.iamhuwng.workers.dev/health', {
                    method: 'GET',
                    headers: { Origin: blockedOrigin },
                }),
                PROD_ENV,
            );
            expect(blockedOriginRes.headers.get('Access-Control-Allow-Origin')).toBeNull();
        }
    });

    it('rejects non-production env and rejects disabled users on authenticated routes', async () => {
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const url = String(input);
            if (url.includes('/users/disabled-teacher.json')) {
                return new Response(
                    JSON.stringify({ role: 'teacher', status: 'disabled', email: 't@school.edu' }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } },
                );
            }
            return new Response('null', { status: 200 });
        });

        const handler = createExternalNotificationsWorkerHandler({
            fetchImpl: fetchMock as unknown as typeof fetch,
            getAccessToken: async () => 'sa-token',
            verifyAuthHeader: async () => ({ valid: true, uid: 'disabled-teacher' }),
        });

        const misconfigured = await handler(
            new Request('https://luyentap-external-notifications.iamhuwng.workers.dev/health'),
            { ...PROD_ENV, EXTERNAL_NOTIFICATIONS_ENV: 'disposable-spare' },
        );
        expect(misconfigured.status).toBe(500);

        const denied = await handler(
            new Request(
                'https://luyentap-external-notifications.iamhuwng.workers.dev/external-notifications/connections?entityKind=class&entityId=cls-1',
                { headers: { Authorization: 'Bearer valid-jwt' } },
            ),
            PROD_ENV,
        );
        expect(denied.status).toBe(401);
    });

    it('sends production Zalo messages with kahut1.web.app homework URLs and rejects synthetic emails', async () => {
        const zaloPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
        const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            if (url.startsWith('https://bot-api.zaloplatforms.com/')) {
                zaloPayloads.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
                return new Response(
                    JSON.stringify({ ok: true, result: { message_id: 'msg-prod-1', date: 1_765_000_000_000 } }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } },
                );
            }
            if (url.includes('/users/teacher-1.json')) {
                return new Response(
                    JSON.stringify({ role: 'teacher', status: 'active', email: 'teacher@school.edu' }),
                    { status: 200 },
                );
            }
            if (url.includes('/documents/homework_assignments/hw-prod-1')) {
                return new Response(
                    JSON.stringify({
                        fields: {
                            teacherId: { stringValue: 'teacher-1' },
                            createdAt: { integerValue: '1765000000000' },
                        },
                    }),
                    { status: 200 },
                );
            }
            if (url.includes('/classes/cls-1.json')) {
                return new Response(JSON.stringify({ teacherId: 'teacher-1', name: 'IELTS 7.0' }), { status: 200 });
            }
            if (url.includes('/classes/cls-1/students.json')) {
                return new Response(JSON.stringify({ s1: { uid: 's1', status: 'active' } }), { status: 200 });
            }
            if (url.includes('/external_notifications/connections/groups/class_cls-1.json')) {
                return new Response(
                    JSON.stringify({
                        entityKind: 'class',
                        entityId: 'cls-1',
                        ownerTeacherId: 'teacher-1',
                        destinationId: 'zgr-prodgroup12345',
                        status: 'verified',
                        displayName: 'IELTS 7.0 Zalo',
                    }),
                    { status: 200 },
                );
            }
            if (init?.method === 'PUT') {
                return new Response(JSON.stringify({}), { status: 200 });
            }
            return new Response('null', { status: 200, headers: { etag: 'null_etag' } });
        });

        const handler = createExternalNotificationsWorkerHandler({
            fetchImpl: fetchMock as unknown as typeof fetch,
            getAccessToken: async () => 'sa-token',
            verifyAuthHeader: async () => ({ valid: true, uid: 'teacher-1' }),
            now: () => 1_765_000_000_000,
        });

        const dispatchRes = await handler(
            new Request(
                'https://luyentap-external-notifications.iamhuwng.workers.dev/external-notifications/dispatch',
                {
                    method: 'POST',
                    headers: {
                        Authorization: 'Bearer valid-jwt',
                        'Content-Type': 'application/json',
                        Origin: 'https://kahut1.web.app',
                    },
                    body: JSON.stringify({
                        eventId: 'evt-prod-1',
                        eventKind: 'homework_assigned',
                        homeworkId: 'hw-prod-1',
                        homeworkTitle: 'IELTS Essay Task 2',
                        homeworkFlow: 'standard',
                        audience: { kind: 'class', classId: 'cls-1', className: 'IELTS 7.0', studentIds: ['s1'] },
                        overrides: { deliveryMode: 'group', sendOnAssignment: true },
                    }),
                },
            ),
            PROD_ENV,
        );

        expect(dispatchRes.status).toBe(200);
        expect(zaloPayloads).toHaveLength(1);
        expect(zaloPayloads[0].body.chat_id).toBe('zgr-prodgroup12345');
        expect(String(zaloPayloads[0].body.text)).toContain('https://hocthem.net/student/homework/hw-prod-1');
        expect(String(zaloPayloads[0].body.text)).not.toContain('luyentap-zalo-qa');
        expect(PRODUCTION_APP_ORIGIN).toBe('https://kahut1.web.app');

        const zaloAdapter = createZaloDeliveryAdapter({ runtimeMode: 'production', token: 'tok' });
        expect(zaloAdapter.isDestinationAllowed('zalo-group', 'zgr-prodgroup12345')).toBe(true);
        expect(zaloAdapter.isDestinationAllowed('zalo-group', '../bad')).toBe(false);

        const emailAdapter = createProductionEmailFallbackAdapter();
        const blocked = await emailAdapter.sendFallbackEmail({
            to: 'student@test.com',
            subject: 'Homework',
            body: 'Hello',
            homeworkId: 'hw-1',
            runId: 'run-1',
            studentId: 's1',
            requestedAt: 1,
        });
        expect(blocked).toMatchObject({ status: 'failed', errorCode: 'INVALID_EMAIL' });
        const unconfigured = await emailAdapter.sendFallbackEmail({
            to: 'real.student@gmail.com',
            subject: 'Homework',
            body: 'Hello',
            homeworkId: 'hw-1',
            runId: 'run-1',
            studentId: 's1',
            requestedAt: 1,
        });
        expect(unconfigured).toMatchObject({ status: 'failed', errorCode: 'EMAIL_PROVIDER_UNCONFIGURED' });
    });

    it('invokes default globalThis.fetch with globalThis receiver (prevents workerd Illegal invocation 401)', async () => {
        const originalFetch = globalThis.fetch;
        const calledUrls: string[] = [];

        globalThis.fetch = async function strictWorkerdFetch(
            this: unknown,
            input: RequestInfo | URL,
        ): Promise<Response> {
            if (this !== globalThis) {
                throw new TypeError('Illegal invocation');
            }
            const url = String(input);
            calledUrls.push(url);
            if (url.includes('/users/teacher-1.json')) {
                return new Response(
                    JSON.stringify({ role: 'teacher', status: 'active', email: 'teacher@school.edu' }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } },
                );
            }
            if (url.includes('/classes/Z25QKA.json')) {
                return new Response(
                    JSON.stringify({ teacherId: 'teacher-1', name: 'TEST' }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } },
                );
            }
            if (url.startsWith('https://bot-api.zaloplatforms.com/')) {
                return new Response(
                    JSON.stringify({ ok: true, result: { message_id: 'msg-receiver-ok', date: 1_765_000_000_000 } }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } },
                );
            }
            return new Response('null', { status: 200, headers: { 'Content-Type': 'application/json' } });
        } as typeof fetch;

        try {
            const handler = createExternalNotificationsWorkerHandler({
                getAccessToken: async () => 'sa-token',
                verifyAuthHeader: async () => ({ valid: true, uid: 'teacher-1' }),
            });

            const res = await handler(
                new Request(
                    'https://luyentap-external-notifications.iamhuwng.workers.dev/external-notifications/connections?entityKind=class&entityId=Z25QKA',
                    {
                        method: 'GET',
                        headers: {
                            Authorization: 'Bearer valid-jwt',
                            Origin: 'https://hocthem.net',
                        },
                    },
                ),
                PROD_ENV,
            );

            expect(res.status).toBe(200);
            expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://hocthem.net');
            expect(calledUrls.some((u) => u.includes('/users/teacher-1.json'))).toBe(true);
            expect(calledUrls.some((u) => u.includes('/classes/Z25QKA.json'))).toBe(true);

            const zaloAdapter = createZaloDeliveryAdapter({ runtimeMode: 'production', token: 'tok' });
            const sendResult = await zaloAdapter.sendMessage({
                kind: 'zalo-group',
                chatId: 'zgr-prodgroup12345',
                text: 'Test message',
            });
            expect(sendResult).toMatchObject({ status: 'accepted', providerMessageId: 'msg-receiver-ok' });
        } finally {
            globalThis.fetch = originalFetch;
        }
    });
});
