import { describe, expect, it, vi } from 'vitest';
import { createRemoteJWKSet, SignJWT } from 'jose';
import {
    clearExternalNotificationsTokenCache,
    createExternalNotificationsWorkerHandler,
    type ExternalNotificationsWorkerEnv,
} from '../external-notifications-worker';
import { createFirebaseVerifier } from '../src/upload-worker/firebase-verification.js';
import {
    PRODUCTION_APP_ORIGIN,
    PRODUCTION_FIREBASE_PROJECT_ID,
    PRODUCTION_RTDB_ORIGIN,
    createProductionEmailFallbackAdapter,
    createZaloDeliveryAdapter,
} from '../external-notifications';
import { buildHomeworkAppUrl } from '../../src/services/externalNotifications/templates';
import { createMemoryCredentialStore, seedActiveTeacherBot } from './external-notifications.testHelpers';

const PROD_ENV: ExternalNotificationsWorkerEnv = {
    EXTERNAL_NOTIFICATIONS_ENV: 'production',
    FIREBASE_PROJECT_ID: PRODUCTION_FIREBASE_PROJECT_ID,
    FIREBASE_DB_URL: PRODUCTION_RTDB_ORIGIN,
    APP_BASE_URL: 'https://hocthem.net',
    EXTERNAL_NOTIFICATIONS_SERVICE_IDENTITY:
        'external-notifications-runtime@temp-a1437.iam.gserviceaccount.com',
    EXTERNAL_NOTIFICATIONS_GOOGLE_SA_KEY: '{}',
    ZALO_CREDENTIAL_ENVIRONMENT: 'production',
    ZALO_CREDENTIAL_STORE_PROJECT_ID: 'luyentap-zalo-prod',
    ZALO_CREDENTIAL_STORE_DATABASE_URL:
        'https://luyentap-zalo-prod-default-rtdb.asia-southeast1.firebasedatabase.app',
    ZALO_WEBHOOK_BASE_URL: 'https://notifications.hocthem.net',
};

describe('Production external-notifications Cloudflare Worker', () => {
    it('serves /health with production project and CORS for hocthem.net and kahut1 origins', async () => {
        const handler = createExternalNotificationsWorkerHandler({
            fetchImpl: vi.fn() as unknown as typeof fetch,
            getAccessToken: async () => 'sa-token',
            verifyAuthHeader: async () => ({ valid: false }),
        });

        for (const origin of ['https://hocthem.net', 'https://www.hocthem.net', 'https://kahut1.web.app', 'https://mstu.work', 'https://temp-a1437.web.app', 'https://temp-a1437.firebaseapp.com']) {
            expect(buildHomeworkAppUrl('hw-origin-check', origin)).toBe(`${origin}/student/homework/hw-origin-check`);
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
                mode: 'byo_teacher_bot',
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
        const credStore = createMemoryCredentialStore();
        const bot = await seedActiveTeacherBot(credStore, {
            teacherId: 'teacher-1',
            connectionId: 'zbot_prod1',
            now: 1_765_000_000_000,
        });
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
                expect(new Headers(init?.headers).get('x-goog-user-project')).toBeNull();
                return new Response(
                    JSON.stringify({
                        fields: {
                            teacherId: { stringValue: 'teacher-1' },
                            createdAt: { integerValue: '1765000000000' },
                            target: {
                                mapValue: {
                                    fields: {
                                        type: { stringValue: 'class' },
                                        classId: { stringValue: 'cls-1' },
                                    },
                                },
                            },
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
            if (url.includes(`/external_notifications/connections/groups/${bot.connectionId}/class_cls-1.json`)) {
                return new Response(
                    JSON.stringify({
                        entityKind: 'class',
                        entityId: 'cls-1',
                        ownerTeacherId: 'teacher-1',
                        teacherBotConnectionId: bot.connectionId,
                        destinationRevision: 1,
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
            credentialStore: credStore,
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

    it('invokes default globalThis.fetch with globalThis receiver and redirect=manual across real OAuth minting, RTDB, and Zalo', async () => {
        clearExternalNotificationsTokenCache();
        const keyPair = await crypto.subtle.generateKey(
            { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
            true,
            ['sign', 'verify'],
        );
        const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
        const base64 = Buffer.from(pkcs8).toString('base64').replace(/(.{64})/gu, '$1\n');
        const saJson = JSON.stringify({
            client_email: PROD_ENV.EXTERNAL_NOTIFICATIONS_SERVICE_IDENTITY,
            private_key: `-----BEGIN PRIVATE KEY-----\n${base64}\n-----END PRIVATE KEY-----\n`,
        });

        const originalFetch = globalThis.fetch;
        const calledUrls: string[] = [];

        globalThis.fetch = async function strictWorkerdFetch(
            this: unknown,
            input: RequestInfo | URL,
            init?: RequestInit,
        ): Promise<Response> {
            if (this !== globalThis) {
                throw new TypeError('Illegal invocation');
            }
            if (init?.redirect === 'error') {
                throw new TypeError('The "fetch_redirect_error" compatibility flag is required for redirect: "error"');
            }
            expect(init?.redirect).toBe('manual');
            const url = String(input);
            calledUrls.push(url);
            if (url === 'https://oauth2.googleapis.com/token') {
                return new Response(
                    JSON.stringify({ access_token: 'minted-sa-token', expires_in: 3600 }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } },
                );
            }
            if (url.includes('/users/teacher-1.json')) {
                expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer minted-sa-token');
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
            const credStore = createMemoryCredentialStore();
            const handler = createExternalNotificationsWorkerHandler({
                credentialStore: credStore,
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
                { ...PROD_ENV, EXTERNAL_NOTIFICATIONS_GOOGLE_SA_KEY: saJson },
            );

            expect(res.status).toBe(200);
            expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://hocthem.net');
            expect(calledUrls).toContain('https://oauth2.googleapis.com/token');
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
            clearExternalNotificationsTokenCache();
        }
    });

    it('returns 503 with fixed diagnostic codes when OAuth or RTDB profile lookup fails upstream', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const oauthFailedHandler = createExternalNotificationsWorkerHandler({
                fetchImpl: vi.fn() as unknown as typeof fetch,
                getAccessToken: async () => {
                    throw new Error('secret-token-or-uid-should-never-be-logged');
                },
                verifyAuthHeader: async () => ({ valid: true, uid: 'teacher-secret-uid' }),
            });
            const oauthRes = await oauthFailedHandler(
                new Request(
                    'https://luyentap-external-notifications.iamhuwng.workers.dev/external-notifications/connections?entityKind=class&entityId=Z25QKA',
                    { headers: { Authorization: 'Bearer valid-jwt', Origin: 'https://hocthem.net' } },
                ),
                PROD_ENV,
            );
            expect(oauthRes.status).toBe(503);
            expect(oauthRes.headers.get('Access-Control-Allow-Origin')).toBe('https://hocthem.net');
            expect(await oauthRes.json()).toMatchObject({ status: 'error', code: 'AUTH_OAUTH_UNAVAILABLE' });

            const rtdbRedirectHandler = createExternalNotificationsWorkerHandler({
                fetchImpl: vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'https://evil.example' } })) as unknown as typeof fetch,
                getAccessToken: async () => 'sa-token',
                verifyAuthHeader: async () => ({ valid: true, uid: 'teacher-secret-uid' }),
            });
            const rtdbRes = await rtdbRedirectHandler(
                new Request(
                    'https://luyentap-external-notifications.iamhuwng.workers.dev/external-notifications/connections?entityKind=class&entityId=Z25QKA',
                    { headers: { Authorization: 'Bearer valid-jwt', Origin: 'https://hocthem.net' } },
                ),
                PROD_ENV,
            );
            expect(rtdbRes.status).toBe(503);
            expect(rtdbRes.headers.get('Access-Control-Allow-Origin')).toBe('https://hocthem.net');
            expect(await rtdbRes.json()).toMatchObject({ status: 'error', code: 'AUTH_PROFILE_LOOKUP_FAILED' });

            const loggedArgs = errorSpy.mock.calls.flat().map(String);
            expect(loggedArgs).toContain('AUTH_OAUTH_UNAVAILABLE');
            expect(loggedArgs).toContain('AUTH_PROFILE_LOOKUP_FAILED');
            expect(loggedArgs.join(' ')).not.toContain('secret-token-or-uid-should-never-be-logged');
            expect(loggedArgs.join(' ')).not.toContain('teacher-secret-uid');
        } finally {
            errorSpy.mockRestore();
        }
    });

    it('returns 503 AUTH_JWKS_UNAVAILABLE when Google JWKS fails, scopes student readiness to teacher classes, and reports unconfigured email fallback honestly', async () => {
        // 1. Real createFirebaseVerifier + jose JWKS 503 outage -> 503 AUTH_JWKS_UNAVAILABLE with CORS headers (not 401)
        const keyPair = await crypto.subtle.generateKey(
            { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
            true,
            ['sign', 'verify'],
        );
        const signedJwt = await new SignJWT({})
            .setProtectedHeader({ alg: 'RS256', kid: 'outage-kid' })
            .setSubject('teacher-1')
            .setIssuer('https://securetoken.google.com/temp-a1437')
            .setAudience('temp-a1437')
            .setIssuedAt()
            .setExpirationTime('1h')
            .sign(keyPair.privateKey);
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async () => new Response('upstream unavailable', { status: 503 })) as typeof fetch;
        try {
            const realVerifier = createFirebaseVerifier({
                jwks: createRemoteJWKSet(new URL('https://jwks-outage.example.test/keys')),
            });
            const jwksDownHandler = createExternalNotificationsWorkerHandler({
                fetchImpl: vi.fn() as unknown as typeof fetch,
                getAccessToken: async () => 'sa-token',
                verifyAuthHeader: (authHeader, env) => realVerifier.verifyAuthorizationHeader(authHeader, env),
            });
            const jwksRes = await jwksDownHandler(
                new Request(
                    'https://luyentap-external-notifications.iamhuwng.workers.dev/external-notifications/connections?entityKind=class&entityId=Z25QKA',
                    { headers: { Authorization: `Bearer ${signedJwt}`, Origin: 'https://hocthem.net' } },
                ),
                PROD_ENV,
            );
            expect(jwksRes.status).toBe(503);
            expect(jwksRes.headers.get('Access-Control-Allow-Origin')).toBe('https://hocthem.net');
            expect(await jwksRes.json()).toMatchObject({ status: 'error', code: 'AUTH_JWKS_UNAVAILABLE' });
        } finally {
            globalThis.fetch = originalFetch;
        }

        // 2. Readiness rejects unrelated studentIds and never counts unconfigured production email fallback as reachable
        const requestedPaths: string[] = [];
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const url = new URL(String(input));
            requestedPaths.push(url.pathname);
            if (url.pathname === '/users/teacher-1.json') {
                return Response.json({ role: 'teacher', status: 'active', email: 'teacher@hocthem.net' });
            }
            if (url.pathname === '/classes.json') {
                return Response.json({
                    cls1: { createdBy: 'teacher-1', status: 'active', students: { s1: { uid: 's1', status: 'active' } } },
                });
            }
            return Response.json(null);
        });
        const prodHandler = createExternalNotificationsWorkerHandler({
            fetchImpl: fetchMock as unknown as typeof fetch,
            credentialStore: createMemoryCredentialStore(),
            getAccessToken: async () => 'sa-token',
            verifyAuthHeader: async () => ({ valid: true, uid: 'teacher-1' }),
        });

        const forbiddenReadiness = await prodHandler(
            new Request(
                'https://luyentap-external-notifications.iamhuwng.workers.dev/external-notifications/readiness',
                {
                    method: 'POST',
                    headers: { Authorization: 'Bearer valid-jwt', 'Content-Type': 'application/json', Origin: 'https://hocthem.net' },
                    body: JSON.stringify({
                        eventKind: 'homework_assigned',
                        audience: { kind: 'students', studentIds: ['unrelated-student'] },
                        overrides: { deliveryMode: 'individual', emailFallbackEnabled: true },
                    }),
                },
            ),
            PROD_ENV,
        );
        expect(forbiddenReadiness.status).toBe(403);
        expect(await forbiddenReadiness.json()).toMatchObject({ code: 'UNAUTHORIZED_RECIPIENTS' });
        expect(requestedPaths.some(p => p.includes('unrelated-student'))).toBe(false);

        const allowedReadiness = await prodHandler(
            new Request(
                'https://luyentap-external-notifications.iamhuwng.workers.dev/external-notifications/readiness',
                {
                    method: 'POST',
                    headers: { Authorization: 'Bearer valid-jwt', 'Content-Type': 'application/json', Origin: 'https://hocthem.net' },
                    body: JSON.stringify({
                        eventKind: 'homework_assigned',
                        audience: { kind: 'students', studentIds: ['s1'] },
                        overrides: { deliveryMode: 'individual', emailFallbackEnabled: true },
                    }),
                },
            ),
            PROD_ENV,
        );
        expect(allowedReadiness.status).toBe(200);
        const body = await allowedReadiness.json() as {
            emailFallbackConfigured: boolean;
            automatedRemindersConfigured: boolean;
            plan: { emailFallbackEnabled: boolean };
            readiness: { emailFallbackCount: number; unreachableCount: number };
        };
        expect(body.emailFallbackConfigured).toBe(false);
        expect(body.automatedRemindersConfigured).toBe(false);
        expect(body.plan.emailFallbackEnabled).toBe(false);
        expect(body.readiness.emailFallbackCount).toBe(0);
        expect(body.readiness.unreachableCount).toBe(1);
        expect(requestedPaths.some(p => p.includes('accounts:lookup'))).toBe(false);
    });
});
