import { describe, expect, it } from 'vitest';
import { exportPKCS8, generateKeyPair } from 'jose';
import {
    createZaloCredentialStore,
    createZaloDeliveryAdapter,
    createZaloEnvelopeCipher,
    evaluateSlidingWindowRateLimit,
    extractLinkCodeFromMessage,
    formatLinkCode,
    generateLinkCode,
    generateWebhookSecret,
    hashLinkCode,
    hashWebhookSecret,
    LINK_CODE_ALPHABET,
    LINK_CODE_TTL_MS,
    normalizeLinkCodeInput,
    parseZaloKeyring,
    verifyWebhookSecret,
    ZaloCredentialStoreError,
    type TeacherBotOwnerRecord,
    type ZaloCredentialStoreEnv,
} from '../external-notifications/index';

const KEY_V1 = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE='; // 32 bytes of 0x01
const KEY_V2 = 'AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI='; // 32 bytes of 0x02

const makeKeyringJson = (environment: 'local' | 'qualification' | 'production', active = 'v1') =>
    JSON.stringify({
        environment,
        active,
        keys: { v1: KEY_V1, v2: KEY_V2 },
    });

async function makeServiceAccountJson(projectId: string): Promise<string> {
    const { privateKey } = await generateKeyPair('RS256', { extractable: true });
    const pem = await exportPKCS8(privateKey);
    return JSON.stringify({
        project_id: projectId,
        client_email: `external-zalo-worker@${projectId}.iam.gserviceaccount.com`,
        private_key: pem,
    });
}

describe('Zalo BYO credential envelope encryption & webhook secret hashing', () => {
    it('seals and opens bot tokens and supports keyring rotation', async () => {
        const keyringV1 = parseZaloKeyring(makeKeyringJson('production', 'v1'), 'production');
        const cipherV1 = createZaloEnvelopeCipher({
            environment: 'production',
            storeOrigin: 'https://luyentap-zalo-prod-default-rtdb.firebaseio.com',
            keyring: keyringV1,
        });

        const token = '32747877185603815:SecretBotTokenValue123456';
        const envelope = await cipherV1.seal({
            teacherId: 'teacher_1',
            connectionId: 'botconn_1',
            providerBotId: '32747877185603815',
            botToken: token,
        });
        expect(envelope.version).toBe('v1');
        expect(JSON.stringify(envelope)).not.toContain(token);

        const keyringV2 = parseZaloKeyring(makeKeyringJson('production', 'v2'), 'production');
        const cipherV2 = createZaloEnvelopeCipher({
            environment: 'production',
            storeOrigin: 'https://luyentap-zalo-prod-default-rtdb.firebaseio.com',
            keyring: keyringV2,
        });
        const opened = await cipherV2.open({
            teacherId: 'teacher_1',
            connectionId: 'botconn_1',
            providerBotId: '32747877185603815',
            envelope,
        });
        expect(opened).toBe(token);
    });

    it('rejects AAD tampering on teacherId, connectionId, providerBotId, and storeOrigin', async () => {
        const keyring = parseZaloKeyring(makeKeyringJson('production', 'v1'), 'production');
        const cipher = createZaloEnvelopeCipher({
            environment: 'production',
            storeOrigin: 'https://luyentap-zalo-prod-default-rtdb.firebaseio.com',
            keyring,
        });
        const envelope = await cipher.seal({
            teacherId: 'teacher_1',
            connectionId: 'botconn_1',
            providerBotId: 'bot_123',
            botToken: '123456789:ValidBotTokenPayload',
        });

        await expect(
            cipher.open({ teacherId: 'teacher_2', connectionId: 'botconn_1', providerBotId: 'bot_123', envelope }),
        ).rejects.toThrow(ZaloCredentialStoreError);
        await expect(
            cipher.open({ teacherId: 'teacher_1', connectionId: 'botconn_2', providerBotId: 'bot_123', envelope }),
        ).rejects.toThrow(ZaloCredentialStoreError);
        await expect(
            cipher.open({ teacherId: 'teacher_1', connectionId: 'botconn_1', providerBotId: 'bot_999', envelope }),
        ).rejects.toThrow(ZaloCredentialStoreError);

        const otherOriginCipher = createZaloEnvelopeCipher({
            environment: 'production',
            storeOrigin: 'https://other-zalo-prod-default-rtdb.firebaseio.com',
            keyring,
        });
        await expect(
            otherOriginCipher.open({
                teacherId: 'teacher_1',
                connectionId: 'botconn_1',
                providerBotId: 'bot_123',
                envelope,
            }),
        ).rejects.toThrow(ZaloCredentialStoreError);
    });

    it('hashes webhook secrets with domain separation and verifies in constant time', async () => {
        const secret = generateWebhookSecret();
        expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/u);
        const scope = { connectionId: 'botconn_1', providerBotId: '32747877185603815' };
        const hash = await hashWebhookSecret(secret, scope);
        expect(hash).toMatch(/^[0-9a-f]{64}$/u);
        expect(hash).not.toContain(secret);

        expect(await verifyWebhookSecret(secret, hash, scope)).toBe(true);
        expect(await verifyWebhookSecret(`${secret}x`, hash, scope)).toBe(false);
        expect(
            await verifyWebhookSecret(secret, hash, { connectionId: 'botconn_2', providerBotId: '32747877185603815' }),
        ).toBe(false);
        expect(await verifyWebhookSecret('', hash, scope)).toBe(false);
        expect(await verifyWebhookSecret(secret, 'not-a-hex-digest', scope)).toBe(false);
    });
});

describe('Dedicated Zalo credential store boundary and atomic RTDB operations', () => {
    it('fails closed if credential store collides with primary app RTDB or has wrong suffix/identity', async () => {
        const saProd = await makeServiceAccountJson('luyentap-zalo-prod');
        const baseEnv: ZaloCredentialStoreEnv = {
            ZALO_CREDENTIAL_ENVIRONMENT: 'production',
            FIREBASE_PROJECT_ID: 'temp-a1437',
            FIREBASE_DB_URL: 'https://temp-a1437-default-rtdb.firebaseio.com',
            ZALO_CREDENTIAL_STORE_PROJECT_ID: 'luyentap-zalo-prod',
            ZALO_CREDENTIAL_STORE_DATABASE_URL: 'https://luyentap-zalo-prod-default-rtdb.firebaseio.com',
            ZALO_CREDENTIAL_STORE_SERVICE_ACCOUNT: saProd,
            ZALO_BOT_ENCRYPTION_KEYRING: makeKeyringJson('production'),
        };

        // Valid config succeeds
        expect(() => createZaloCredentialStore(baseEnv)).not.toThrow();

        // Same project / DB as app fails closed
        expect(() =>
            createZaloCredentialStore({
                ...baseEnv,
                ZALO_CREDENTIAL_STORE_PROJECT_ID: 'temp-a1437',
                ZALO_CREDENTIAL_STORE_DATABASE_URL: 'https://temp-a1437-default-rtdb.firebaseio.com',
            }),
        ).toThrow(ZaloCredentialStoreError);

        // Wrong suffix (audio store) fails closed
        expect(() =>
            createZaloCredentialStore({
                ...baseEnv,
                ZALO_CREDENTIAL_STORE_PROJECT_ID: 'luyentap-audio-prod',
                ZALO_CREDENTIAL_STORE_DATABASE_URL: 'https://luyentap-audio-prod-default-rtdb.firebaseio.com',
            }),
        ).toThrow(ZaloCredentialStoreError);

        // Mismatched keyring environment fails closed
        expect(() =>
            createZaloCredentialStore({
                ...baseEnv,
                ZALO_BOT_ENCRYPTION_KEYRING: makeKeyringJson('qualification'),
            }),
        ).toThrow(ZaloCredentialStoreError);
    });

    it('enforces ETag optimistic concurrency, atomic bot-id claims, and connection index round-trip', async () => {
        const saProd = await makeServiceAccountJson('luyentap-zalo-prod');
        const db = new Map<string, { value: unknown; etag: string }>();
        let etagSeq = 1;
        const nextEtag = () => `etag-${etagSeq++}`;
        const observedRedirects: string[] = [];

        const fakeFetch: typeof fetch = async (input, init) => {
            const url = String(input);
            observedRedirects.push(String(init?.redirect ?? 'unset'));
            if (url === 'https://oauth2.googleapis.com/token') {
                return new Response(JSON.stringify({ access_token: 'fake-access-token' }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            const parsed = new URL(url);
            const path = parsed.pathname.replace(/^\/|\.json$/gu, '');
            const method = (init?.method ?? 'GET').toUpperCase();
            const headers = new Headers(init?.headers);
            expect(headers.get('Authorization')).toBe('Bearer fake-access-token');

            if (method === 'GET') {
                const entry = db.get(path);
                return new Response(JSON.stringify(entry ? entry.value : null), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json', ETag: entry ? entry.etag : 'null_etag' },
                });
            }
            if (method === 'PUT') {
                const ifMatch = headers.get('If-Match');
                const existing = db.get(path);
                const currentEtag = existing ? existing.etag : 'null_etag';
                if (ifMatch && ifMatch !== currentEtag) {
                    return new Response('Precondition Failed', { status: 412 });
                }
                const etag = nextEtag();
                db.set(path, { value: JSON.parse(String(init?.body ?? 'null')), etag });
                return new Response(String(init?.body ?? 'null'), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json', ETag: etag },
                });
            }
            if (method === 'DELETE') {
                const ifMatch = headers.get('If-Match');
                const existing = db.get(path);
                const currentEtag = existing ? existing.etag : 'null_etag';
                if (ifMatch && ifMatch !== currentEtag) {
                    return new Response('Precondition Failed', { status: 412 });
                }
                db.delete(path);
                return new Response('null', { status: 200 });
            }
            return new Response('Method Not Allowed', { status: 405 });
        };

        const store = createZaloCredentialStore(
            {
                ZALO_CREDENTIAL_ENVIRONMENT: 'production',
                FIREBASE_PROJECT_ID: 'temp-a1437',
                FIREBASE_DB_URL: 'https://temp-a1437-default-rtdb.firebaseio.com',
                ZALO_CREDENTIAL_STORE_PROJECT_ID: 'luyentap-zalo-prod',
                ZALO_CREDENTIAL_STORE_DATABASE_URL: 'https://luyentap-zalo-prod-default-rtdb.firebaseio.com',
                ZALO_CREDENTIAL_STORE_SERVICE_ACCOUNT: saProd,
                ZALO_BOT_ENCRYPTION_KEYRING: makeKeyringJson('production'),
            },
            fakeFetch,
        );

        // Atomic bot ID reservation blocks duplicate claims across teachers
        const reserved1 = await store.reserveBotId({
            providerBotId: 'bot_42',
            teacherId: 'teacher_a',
            connectionId: 'conn_a',
            reservedAt: 1000,
        });
        expect(reserved1).toBe(true);
        const reserved2 = await store.reserveBotId({
            providerBotId: 'bot_42',
            teacherId: 'teacher_b',
            connectionId: 'conn_b',
            reservedAt: 1001,
        });
        expect(reserved2).toBe(false);

        // Owner ETag concurrency
        const snap1 = await store.readOwner('teacher_a');
        expect(snap1.value).toEqual({ generation: 0 });

        const envelope = await store.sealBotToken({
            teacherId: 'teacher_a',
            connectionId: 'conn_a',
            providerBotId: 'bot_42',
            botToken: '42:TeacherABotTokenSecretValue',
        });
        const secretHash = await hashWebhookSecret(generateWebhookSecret(), {
            connectionId: 'conn_a',
            providerBotId: 'bot_42',
        });

        const nextOwner: TeacherBotOwnerRecord = {
            generation: 1,
            activeConnectionId: 'conn_a',
            connections: {
                conn_a: {
                    connectionId: 'conn_a',
                    teacherId: 'teacher_a',
                    providerBotId: 'bot_42',
                    botDisplayName: 'Bot Co Lan',
                    state: 'active',
                    webhookUrl: 'https://notifications.hocthem.net/zalo/webhook/conn_a',
                    webhookState: 'verified',
                    webhookSecretHash: secretHash,
                    envelope,
                    health: 'healthy',
                    createdAt: 1000,
                    updatedAt: 1000,
                    checkedAt: 1000,
                },
            },
        };
        await store.replaceOwner('teacher_a', snap1, nextOwner);

        // Stale snapshot fails with generation conflict
        await expect(store.replaceOwner('teacher_a', snap1, nextOwner)).rejects.toThrow(ZaloCredentialStoreError);

        // Read back & decrypt
        const snap2 = await store.readOwner('teacher_a');
        expect(snap2.value.activeConnectionId).toBe('conn_a');
        const activeConn = snap2.value.connections?.conn_a;
        expect(activeConn?.state).toBe('active');
        if (activeConn && activeConn.state === 'active') {
            expect(
                await store.openBotToken({
                    teacherId: 'teacher_a',
                    connectionId: 'conn_a',
                    providerBotId: 'bot_42',
                    envelope: activeConn.envelope,
                }),
            ).toBe('42:TeacherABotTokenSecretValue');
        }

        // Connection index round-trip
        await store.writeConnectionIndex({
            connectionId: 'conn_a',
            teacherId: 'teacher_a',
            providerBotId: 'bot_42',
            state: 'active',
            updatedAt: 1000,
        });
        expect(await store.readConnectionIndex('conn_a')).toEqual({
            connectionId: 'conn_a',
            teacherId: 'teacher_a',
            providerBotId: 'bot_42',
            state: 'active',
            updatedAt: 1000,
        });

        // Wrong connection cannot release another owner's bot claim
        expect(await store.releaseBotIdClaim('bot_42', 'conn_wrong')).toBe(false);
        expect(await store.releaseBotIdClaim('bot_42', 'conn_a')).toBe(true);
        expect((await store.readBotIdClaim('bot_42')).value).toBeNull();

        // Every fetch used redirect: 'manual' (workerd compatible)
        expect(observedRedirects.every((r) => r === 'manual')).toBe(true);
    });
});

describe('Link code generation, extraction, hashing, and sliding-window rate limiting', () => {
    it('generates 12-char Crockford Base32 codes with 5-minute TTL', () => {
        const generated = generateLinkCode(10_000);
        expect(generated.displayCode).toMatch(/^HT-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/u);
        expect(generated.canonicalCode).toHaveLength(14);
        expect(generated.expiresAt).toBe(10_000 + LINK_CODE_TTL_MS);
        for (const ch of generated.canonicalCode.slice(2)) {
            expect(LINK_CODE_ALPHABET).toContain(ch);
        }
        expect(formatLinkCode(generated.canonicalCode)).toBe(generated.displayCode);
    });

    it('normalizes confusable characters and extracts codes from DM or group @mention messages', () => {
        expect(normalizeLinkCodeInput('ht-iloo-2345-6789')).toBe('HT110023456789');
        expect(normalizeLinkCodeInput('HT-1234')).toBeNull(); // old 4-char format rejected
        expect(normalizeLinkCodeInput('HT-UUUU-2345-6789')).toBeNull(); // 'U' excluded from Crockford

        expect(extractLinkCodeFromMessage('HT-9K2M-4P7Q-8R3V')).toBe('HT9K2M4P7Q8R3V');
        expect(extractLinkCodeFromMessage('@BotCoLan HT-9K2M-4P7Q-8R3V xin chao')).toBe('HT9K2M4P7Q8R3V');
        expect(extractLinkCodeFromMessage('@BotCoLan ht 9k2m 4p7q 8r3v')).toBe('HT9K2M4P7Q8R3V');
        // Ambiguous message with two distinct codes is rejected
        expect(extractLinkCodeFromMessage('HT-9K2M-4P7Q-8R3V vs HT-2A3B-4C5D-6E7F')).toBeNull();
        // Same code repeated twice is unambiguous
        expect(extractLinkCodeFromMessage('HT-9K2M-4P7Q-8R3V (HT9K2M4P7Q8R3V)')).toBe('HT9K2M4P7Q8R3V');
    });

    it('hashes link codes with connectionId + targetType domain separation', async () => {
        const h1 = await hashLinkCode('HT-9K2M-4P7Q-8R3V', { connectionId: 'conn_1', targetType: 'class_group' });
        const h2 = await hashLinkCode('HT9K2M4P7Q8R3V', { connectionId: 'conn_1', targetType: 'class_group' });
        const h3 = await hashLinkCode('HT-9K2M-4P7Q-8R3V', { connectionId: 'conn_1', targetType: 'student_dm' });
        const h4 = await hashLinkCode('HT-9K2M-4P7Q-8R3V', { connectionId: 'conn_2', targetType: 'class_group' });
        expect(h1).toBe(h2);
        expect(h1).not.toBe(h3);
        expect(h1).not.toBe(h4);
    });

    it('enforces sliding-window rate limits per sender/bot without locking out after expiry', () => {
        const r1 = evaluateSlidingWindowRateLimit(null, { nowMs: 1000, windowMs: 60_000, maxAttempts: 2 });
        expect(r1.allowed).toBe(true);
        const r2 = evaluateSlidingWindowRateLimit(r1.nextState, { nowMs: 2000, windowMs: 60_000, maxAttempts: 2 });
        expect(r2.allowed).toBe(true);
        const r3 = evaluateSlidingWindowRateLimit(r2.nextState, { nowMs: 3000, windowMs: 60_000, maxAttempts: 2 });
        expect(r3.allowed).toBe(false);
        expect(r3.retryAfterMs).toBe(58_000);
        // Once oldest entry ages out of the window, next attempt succeeds
        const r4 = evaluateSlidingWindowRateLimit(r3.nextState, { nowMs: 61_001, windowMs: 60_000, maxAttempts: 2 });
        expect(r4.allowed).toBe(true);
    });
});

describe('ZaloDeliveryAdapter webhook lifecycle methods', () => {
    it('calls getWebhookInfo, setWebhook, and deleteWebhook with redirect: manual and redacts both token and secret', async () => {
        const token = '99999:SuperSecretBotToken';
        const secret = 'SuperSecretWebhookHeaderToken123';
        const calls: Array<{ url: string; body: unknown; redirect: unknown }> = [];
        const responses = [
            new Response(JSON.stringify({ ok: true, result: { url: 'https://notifications.hocthem.net/zalo/webhook/c1', updated_at: 123 } }), { status: 200 }),
            new Response(JSON.stringify({ ok: true, result: { url: 'https://notifications.hocthem.net/zalo/webhook/c1' } }), { status: 200 }),
            new Response(JSON.stringify({ ok: false, error_code: 400, description: `bad ${token} and ${secret}` }), { status: 200 }),
            new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 }),
        ];

        const adapter = createZaloDeliveryAdapter({
            runtimeMode: 'production',
            token,
            fetchImpl: async (url, init) => {
                calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')), redirect: init?.redirect });
                return responses.shift()!;
            },
        });

        const info = await adapter.getWebhookInfo();
        expect(info.ok).toBe(true);
        if (info.ok) {
            expect(info.webhook.url).toBe('https://notifications.hocthem.net/zalo/webhook/c1');
            expect(info.webhook.updatedAt).toBe(123);
        }

        const setOk = await adapter.setWebhook({
            url: 'https://notifications.hocthem.net/zalo/webhook/c1',
            secretToken: secret,
        });
        expect(setOk.ok).toBe(true);
        expect(calls[1].body).toEqual({
            url: 'https://notifications.hocthem.net/zalo/webhook/c1',
            secret_token: secret,
        });

        const setFail = await adapter.setWebhook({
            url: 'https://notifications.hocthem.net/zalo/webhook/c1',
            secretToken: secret,
        });
        expect(setFail.ok).toBe(false);
        if (!setFail.ok) {
            expect(setFail.error).not.toContain(token);
            expect(setFail.error).not.toContain(secret);
        }

        const delOk = await adapter.deleteWebhook();
        expect(delOk.ok).toBe(true);
        expect(calls.every((c) => c.redirect === 'manual')).toBe(true);

        // Non-HTTPS URL rejected before network call
        const badUrl = await adapter.setWebhook({ url: 'http://insecure.example/hook', secretToken: secret });
        expect(badUrl.ok).toBe(false);
        expect(calls).toHaveLength(4);
    });
});
