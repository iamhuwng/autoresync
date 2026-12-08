import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createExternalNotificationClient } from '../../src/services/externalNotifications/client';
import {
    createExternalNotificationHttpHandler,
    createExternalNotificationService,
    createPilotEmailAdapter,
    parseZaloWebhookUpdate,
    type AuthenticatedCaller,
} from '../external-notifications/index';
import {
    createMemoryCredentialStore,
    createMemoryStore,
    OTHER_TEACHER,
    seedActiveTeacherBot,
    STUDENT_1,
    SUPER_ADMIN,
    TEACHER,
    TEST_ALLOWLIST,
    TEST_BOT_TOKEN_1,
    TEST_BOT_TOKEN_2,
    TEST_WEBHOOK_BASE_URL,
} from './external-notifications.testHelpers';

function makeZaloMock(config?: {
    botIdByToken?: Record<string, string>;
    existingWebhookUrl?: string;
    setWebhookFail?: boolean;
    readbackUrl?: string;
    deleteWebhookFail?: boolean;
    getMeFail?: boolean;
    verificationFailed?: boolean;
    sendReceiptFail?: boolean;
    onCall?: (method: string, body: Record<string, unknown>, token: string) => void | Promise<void>;
}) {
    const calls: Array<{ method: string; body: Record<string, unknown>; token: string }> = [];
    let currentWebhookUrl = config?.existingWebhookUrl ?? '';
    let capturedSecret = '';

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const match = /\/bot([^/]+)\/([A-Za-z]+)$/u.exec(url);
        if (!match) return Response.json({ ok: false, error_code: 404 }, { status: 404 });
        const [, token, method] = match;
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        calls.push({ method, body, token });
        await config?.onCall?.(method, body, token);

        if (method === 'getMe') {
            if (config?.getMeFail) {
                return Response.json({ ok: false, error_code: 401, description: 'Invalid token' }, { status: 401 });
            }
            const botId = config?.botIdByToken?.[token] ?? 'provider-bot-1';
            return Response.json({
                ok: true,
                result: { id: botId, display_name: `Bot ${botId}`, username: `u_${botId}`, account_type: 'BASIC' },
            });
        }
        if (method === 'getWebhookInfo') {
            const urlOut = config?.readbackUrl !== undefined && calls.some(c => c.method === 'setWebhook')
                ? config.readbackUrl
                : currentWebhookUrl;
            return Response.json({ ok: true, result: { url: urlOut } });
        }
        if (method === 'setWebhook') {
            if (config?.setWebhookFail) {
                return Response.json({ ok: false, error_code: 422, description: 'Webhook rejected' }, { status: 422 });
            }
            currentWebhookUrl = String(body.url ?? '');
            capturedSecret = String(body.secret_token ?? '');
            return Response.json({
                ok: true,
                result: { url: currentWebhookUrl, verification: { ok: !config?.verificationFailed } },
            });
        }
        if (method === 'deleteWebhook') {
            if (config?.deleteWebhookFail) {
                return Response.json({ ok: false, error_code: 500, description: 'Delete failed' }, { status: 500 });
            }
            currentWebhookUrl = '';
            return Response.json({ ok: true, result: {} });
        }
        if (method === 'sendMessage') {
            if (config?.sendReceiptFail) {
                return Response.json({ ok: false, error_code: 500, description: 'Send failed' }, { status: 500 });
            }
            return Response.json({ ok: true, result: { message_id: `sent-${calls.length}`, date: 1000 } });
        }
        return Response.json({ ok: false, error_code: 400 }, { status: 400 });
    });

    return {
        calls,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        getCapturedSecret: () => capturedSecret,
        setCurrentWebhookUrl: (nextUrl: string) => { currentWebhookUrl = nextUrl; },
    };
}

describe('BYO Teacher Zalo Bot Lifecycle', () => {
    it('connects, prevents bot collision, guards foreign webhooks, rolls back on failure, rechecks, rotates, and disconnects', async () => {
        const mem = createMemoryStore({ entityOwners: { class_cls1: TEACHER.uid } });
        const credStore = createMemoryCredentialStore();
        const zalo = makeZaloMock({
            botIdByToken: { [TEST_BOT_TOKEN_1]: 'bot-alpha', [TEST_BOT_TOKEN_2]: 'bot-beta' },
        });
        let now = 10_000;
        const service = createExternalNotificationService({
            store: mem.store,
            credentialStore: credStore,
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'production',
            fetchImpl: zalo.fetchImpl,
            emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
            now: () => now,
        });

        // 1. Restore fencing blocks connect
        mem.setRestoreInProgress(true);
        await expect(service.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 }))
            .rejects.toMatchObject({ statusCode: 503, code: 'RESTORE_IN_PROGRESS' });
        mem.setRestoreInProgress(false);

        // 2. Connect happy path — returns sanitized status (never token, envelope, or secret)
        const connected = await service.connectTeacherBot(TEACHER, {
            botToken: TEST_BOT_TOKEN_1,
            botLink: 'https://zalo.me/s/bot-alpha',
        });
        expect(connected).toMatchObject({
            teacherId: TEACHER.uid,
            providerBotId: 'bot-alpha',
            state: 'active',
            webhookState: 'verified',
            health: 'healthy',
            botLink: 'https://zalo.me/s/bot-alpha',
        });
        const serialized = JSON.stringify(connected);
        expect(serialized).not.toContain(TEST_BOT_TOKEN_1);
        expect(serialized).not.toContain(zalo.getCapturedSecret());
        expect(serialized).not.toContain('envelope');
        expect(serialized).not.toContain('webhookSecret');

        // 3. Second teacher cannot claim the same providerBotId (blocked BEFORE setWebhook)
        const callsBeforeCollision = zalo.calls.length;
        await expect(service.connectTeacherBot(OTHER_TEACHER, { botToken: TEST_BOT_TOKEN_1 }))
            .rejects.toMatchObject({ statusCode: 409, code: 'BOT_ALREADY_CLAIMED' });
        expect(zalo.calls.slice(callsBeforeCollision).some(c => c.method === 'setWebhook')).toBe(false);

        // 4. Recheck updates health & webhookState
        now = 20_000;
        const healthyCheck = await service.recheckTeacherBot(TEACHER);
        expect(healthyCheck).toMatchObject({ health: 'healthy', webhookState: 'verified', checkedAt: 20_000 });
        zalo.setCurrentWebhookUrl('https://hijacked.example/hook');
        const degradedCheck = await service.recheckTeacherBot(TEACHER);
        expect(degradedCheck).toMatchObject({ health: 'webhook_error', webhookState: 'error' });
        zalo.setCurrentWebhookUrl(`${TEST_WEBHOOK_BASE_URL}/zalo/webhook/${connected.connectionId}`);

        // 5. Rotate rejects foreign webhook, rejects switching to a different bot identity, succeeds for same bot
        zalo.setCurrentWebhookUrl('https://other-integration.example/hook');
        await expect(service.rotateTeacherBotToken(TEACHER, { botToken: TEST_BOT_TOKEN_1 }))
            .rejects.toMatchObject({ statusCode: 409, code: 'FOREIGN_WEBHOOK_CONFIGURED' });
        zalo.setCurrentWebhookUrl(`${TEST_WEBHOOK_BASE_URL}/zalo/webhook/${connected.connectionId}`);

        await expect(service.rotateTeacherBotToken(TEACHER, { botToken: TEST_BOT_TOKEN_2 }))
            .rejects.toMatchObject({ statusCode: 409, code: 'BOT_IDENTITY_MISMATCH' });
        const oldSecret = zalo.getCapturedSecret();
        const rotated = await service.rotateTeacherBotToken(TEACHER, { botToken: TEST_BOT_TOKEN_1 });
        expect(rotated).toMatchObject({ connectionId: connected.connectionId, state: 'active', webhookState: 'verified' });
        expect(zalo.getCapturedSecret()).not.toBe(oldSecret);

        // 6. super_admin disconnect revokes locally first, deletes matching webhook, releases claim, and notifies teacher
        const revoked = await service.disconnectTeacherBot(SUPER_ADMIN, TEACHER.uid);
        expect(revoked).toMatchObject({ state: 'revoked', webhookState: 'deleted', revokedBy: SUPER_ADMIN.uid });
        expect(zalo.calls.some(c => c.method === 'deleteWebhook')).toBe(true);
        expect((await credStore.readBotIdClaim('bot-alpha')).value).toBeNull();
        expect(Array.from(mem.teacherBellNotifications.values()).some(n => n.title.includes('disconnected'))).toBe(true);
    });

    it('refuses to overwrite a foreign webhook and rolls back cleanly on setWebhook failure', async () => {
        const mem = createMemoryStore();
        const credStore = createMemoryCredentialStore();

        const foreignZalo = makeZaloMock({
            botIdByToken: { [TEST_BOT_TOKEN_1]: 'bot-foreign' },
            existingWebhookUrl: 'https://other-app.example.com/hook',
        });
        const foreignService = createExternalNotificationService({
            store: mem.store,
            credentialStore: credStore,
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'production',
            fetchImpl: foreignZalo.fetchImpl,
            emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
        });
        await expect(foreignService.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 }))
            .rejects.toMatchObject({ statusCode: 409, code: 'FOREIGN_WEBHOOK_CONFIGURED' });
        expect(foreignZalo.calls.some(c => c.method === 'setWebhook')).toBe(false);
        expect((await credStore.readBotIdClaim('bot-foreign')).value).toBeNull();

        const failZalo = makeZaloMock({
            botIdByToken: { [TEST_BOT_TOKEN_1]: 'bot-fail' },
            setWebhookFail: true,
        });
        const failService = createExternalNotificationService({
            store: mem.store,
            credentialStore: credStore,
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'production',
            fetchImpl: failZalo.fetchImpl,
            emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
        });
        await expect(failService.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 }))
            .rejects.toMatchObject({ statusCode: 502, code: 'WEBHOOK_REGISTRATION_FAILED' });
        expect((await credStore.readBotIdClaim('bot-fail')).value).toBeNull();
        expect((await credStore.readOwner(TEACHER.uid)).value.activeConnectionId).toBeUndefined();
    });

    it('does not delete a foreign webhook on disconnect and surfaces deleteWebhook errors', async () => {
        const mem = createMemoryStore();
        const credStore = createMemoryCredentialStore();
        const bot = await seedActiveTeacherBot(credStore, { teacherId: TEACHER.uid });
        const zalo = makeZaloMock({ existingWebhookUrl: 'https://someone-else.example/hook' });
        const service = createExternalNotificationService({
            store: mem.store,
            credentialStore: credStore,
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'production',
            fetchImpl: zalo.fetchImpl,
            emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
        });

        const revoked = await service.disconnectTeacherBot(TEACHER);
        expect(revoked.state).toBe('revoked');
        expect(zalo.calls.some(c => c.method === 'deleteWebhook')).toBe(false);

        // Also verify deleteWebhook error is surfaced in webhookCleanupError while still revoking locally
        const bot2 = await seedActiveTeacherBot(credStore, {
            teacherId: OTHER_TEACHER.uid,
            connectionId: 'zbot_err',
            providerBotId: 'pbot-err',
        });
        const errZalo = makeZaloMock({
            existingWebhookUrl: `${TEST_WEBHOOK_BASE_URL}/zalo/webhook/${bot2.connectionId}`,
            deleteWebhookFail: true,
        });
        const errService = createExternalNotificationService({
            store: mem.store,
            credentialStore: credStore,
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'production',
            fetchImpl: errZalo.fetchImpl,
            emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
        });
        const revokedErr = await errService.disconnectTeacherBot(OTHER_TEACHER);
        expect(revokedErr.state).toBe('revoked');
        expect(revokedErr.webhookState).toBe('error');
        expect(revokedErr.webhookCleanupError).toBeTruthy();
        expect(bot.connectionId).not.toBe(bot2.connectionId);
    });
});

describe('Webhook Parser, 2-Step Link Claim Flow, Security Boundaries & Pinned Retries', () => {
    it('parses human text events and ignores bot-originated or non-text events safely', () => {
        expect(parseZaloWebhookUpdate('not-json')).toEqual({ kind: 'invalid_json' });
        expect(parseZaloWebhookUpdate(JSON.stringify({ event_name: 'user.followed' }))).toMatchObject({ kind: 'ignored' });
        expect(parseZaloWebhookUpdate(JSON.stringify({
            event_name: 'message.text.received',
            message: { message_id: 'm1', text: 'HT-1234-5678-9ABC', from: { id: 'b1', is_bot: true }, chat: { id: 'c1', chat_type: 'GROUP' } },
        }))).toMatchObject({ kind: 'ignored', reason: 'bot_originated' });
        expect(parseZaloWebhookUpdate(JSON.stringify({
            event_name: 'message.text.received',
            message: { message_id: 'm2', text: '@Bot HT-1234-5678-9ABC', from: { id: 'u1', display_name: 'Ms Lan', is_bot: false }, chat: { id: 'g1', chat_type: 'GROUP' }, date: 123 },
        }))).toEqual({
            kind: 'text_message',
            eventName: 'message.text.received',
            messageId: 'm2',
            chatId: 'g1',
            chatType: 'GROUP',
            fromId: 'u1',
            fromDisplayName: 'Ms Lan',
            text: '@Bot HT-1234-5678-9ABC',
            date: 123,
        });
    });

    it('authenticates webhook secret BEFORE JSON parsing, enforces body cap, dedupe, rate limits, and 2-step confirmation with zero raw chatId leakage', async () => {
        let now = 50_000;
        const mem = createMemoryStore({
            entityOwners: { class_cls1: TEACHER.uid },
            classStudents: { cls1: [STUDENT_1.uid] },
            studentTeachers: {
                [STUDENT_1.uid]: [{ teacherId: TEACHER.uid, teacherDisplayName: 'Ms Lan', classNames: ['IELTS 7.0'] }],
            },
        });
        const credStore = createMemoryCredentialStore();
        const bot = await seedActiveTeacherBot(credStore, { teacherId: TEACHER.uid, now });
        const zalo = makeZaloMock();
        const service = createExternalNotificationService({
            store: mem.store,
            credentialStore: credStore,
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'production',
            fetchImpl: zalo.fetchImpl,
            emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
            now: () => now,
        });

        const callers: Record<string, AuthenticatedCaller> = {
            teacher: TEACHER,
            student: STUDENT_1,
            admin: SUPER_ADMIN,
        };
        const handler = createExternalNotificationHttpHandler({
            service,
            authenticate: async (req) => callers[(req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')] ?? null,
        });

        // 1. Wrong secret with malformed JSON -> 401 BEFORE JSON parsing!
        const badSecretRes = await handler(new Request(`https://notifications.hocthem.net/zalo/webhook/${bot.connectionId}`, {
            method: 'POST',
            headers: { 'X-Bot-Api-Secret-Token': 'wrong-secret' },
            body: '{broken-json',
        }));
        expect(badSecretRes.status).toBe(401);
        expect(await badSecretRes.json()).toMatchObject({ code: 'INVALID_WEBHOOK_SECRET' });

        // 2. Oversized body (>32 KiB) -> 413
        const bigRes = await handler(new Request(`https://notifications.hocthem.net/zalo/webhook/${bot.connectionId}`, {
            method: 'POST',
            headers: { 'X-Bot-Api-Secret-Token': bot.webhookSecret },
            body: 'x'.repeat(33 * 1024),
        }));
        expect(bigRes.status).toBe(413);

        // 3. Issue class_group link code; issuing a second code cancels the first (max 1 active per target)
        const firstCode = await service.issueLinkCode(TEACHER, {
            targetType: 'class_group', targetId: 'cls1', displayName: 'IELTS 7.0 Group',
        });
        const secondCode = await service.issueLinkCode(TEACHER, {
            targetType: 'class_group', targetId: 'cls1', displayName: 'IELTS 7.0 Group',
        });
        expect((await service.getLinkCodeSession(TEACHER, firstCode.codeSessionId)).status).toBe('cancelled');

        // 4. Wrong chatType (PRIVATE) cannot match a class_group code
        const wrongTypeRes = await handler(new Request(`https://notifications.hocthem.net/zalo/webhook/${bot.connectionId}`, {
            method: 'POST',
            headers: { 'X-Bot-Api-Secret-Token': bot.webhookSecret },
            body: JSON.stringify({
                event_name: 'message.text.received',
                message: { message_id: 'm-priv', text: secondCode.displayCode, from: { id: 'u1', is_bot: false }, chat: { id: 'priv-1', chat_type: 'PRIVATE' } },
            }),
        }));
        expect(wrongTypeRes.status).toBe(200);
        expect(await wrongTypeRes.json()).toMatchObject({ ok: true, ignored: true });

        // 5. Per-sender spam hits 429 without locking out the code for a legitimate sender
        for (let i = 0; i < 10; i += 1) {
            await service.handleZaloWebhook(bot.connectionId, bot.webhookSecret, JSON.stringify({
                event_name: 'message.text.received',
                message: { message_id: `spam-${i}`, text: 'random spam', from: { id: 'spammer', is_bot: false }, chat: { id: 'g-spam', chat_type: 'GROUP' } },
            }));
        }
        const rateLimited = await service.handleZaloWebhook(bot.connectionId, bot.webhookSecret, JSON.stringify({
            event_name: 'message.text.received',
            message: { message_id: 'spam-11', text: secondCode.displayCode, from: { id: 'spammer', is_bot: false }, chat: { id: 'g-spam', chat_type: 'GROUP' } },
        }));
        expect(rateLimited.status).toBe(429);

        // 6. Legitimate GROUP message matches code, sends generic receipt, transitions to awaiting_confirmation
        const rawGroupChatId = 'zgr-secret-raw-chat-999';
        const matchRes = await handler(new Request(`https://notifications.hocthem.net/zalo/webhook/${bot.connectionId}`, {
            method: 'POST',
            headers: { 'X-Bot-Api-Secret-Token': bot.webhookSecret },
            body: JSON.stringify({
                event_name: 'message.text.received',
                message: { message_id: 'm-grp-1', text: `@Bot ${secondCode.displayCode}`, from: { id: 'teacher-zalo', display_name: 'Ms Lan', is_bot: false }, chat: { id: rawGroupChatId, chat_type: 'GROUP' } },
            }),
        }));
        expect(matchRes.status).toBe(200);
        expect(await matchRes.json()).toMatchObject({ ok: true, matched: true, codeSessionId: secondCode.codeSessionId });

        // Duplicate messageId is deduplicated
        const dupRes = await service.handleZaloWebhook(bot.connectionId, bot.webhookSecret, JSON.stringify({
            event_name: 'message.text.received',
            message: { message_id: 'm-grp-1', text: `@Bot ${secondCode.displayCode}`, from: { id: 'teacher-zalo', is_bot: false }, chat: { id: rawGroupChatId, chat_type: 'GROUP' } },
        }));
        expect(dupRes).toMatchObject({ status: 200, body: { ok: true, duplicate: true } });

        // Poll session — NEVER exposes raw chatId
        const polled = await service.getLinkCodeSession(TEACHER, secondCode.codeSessionId);
        expect(polled).toMatchObject({ status: 'awaiting_confirmation', candidateLabel: 'Group message received from Ms Lan' });
        expect(polled.receiptSentAt).toBe(now);
        expect(JSON.stringify(polled)).not.toContain(rawGroupChatId);

        // Confirm group link — activates connection with revision 1, zero raw chatId in response
        const confirmed = await service.confirmLinkCodeSession(TEACHER, secondCode.codeSessionId);
        expect(confirmed.connection).toMatchObject({ status: 'verified', destinationRevision: 1, teacherBotConnectionId: bot.connectionId });
        expect(JSON.stringify(confirmed)).not.toContain(rawGroupChatId);
        const fetchedConn = await service.getConnection(TEACHER, { entityKind: 'class', entityId: 'cls1' });
        expect(fetchedConn).toMatchObject({ status: 'verified', destinationRevision: 1 });
        expect(JSON.stringify(fetchedConn)).not.toContain(rawGroupChatId);

        // 7. Student DM flow: unenrolled student blocked; enrolled student succeeds; super_admin cannot force-confirm!
        const unenrolled: AuthenticatedCaller = { uid: 'stu-outsider', role: 'student' };
        await expect(service.issueLinkCode(unenrolled, { targetType: 'student_dm', teacherId: TEACHER.uid }))
            .rejects.toMatchObject({ statusCode: 403, code: 'STUDENT_NOT_ENROLLED' });

        const stuCode = await service.issueLinkCode(STUDENT_1, { targetType: 'student_dm', teacherId: TEACHER.uid });
        const rawStudentChatId = 'zusr-secret-student-777';
        await service.handleZaloWebhook(bot.connectionId, bot.webhookSecret, JSON.stringify({
            event_name: 'message.text.received',
            message: { message_id: 'm-stu-1', text: stuCode.displayCode, from: { id: 'stu-zalo', display_name: 'An', is_bot: false }, chat: { id: rawStudentChatId, chat_type: 'PRIVATE' } },
        }));

        await expect(service.confirmLinkCodeSession(SUPER_ADMIN, stuCode.codeSessionId))
            .rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN_STUDENT_CONSENT_BYPASS' });

        const stuConfirmed = await service.confirmLinkCodeSession(STUDENT_1, stuCode.codeSessionId);
        expect(stuConfirmed.connection).toMatchObject({ status: 'verified', destinationRevision: 1, confirmedByStudentAt: now });
        expect(JSON.stringify(stuConfirmed)).not.toContain(rawStudentChatId);

        // Student teacher links endpoint returns per-teacher rows without raw chatId
        const linksRes = await handler(new Request('https://notifications.hocthem.net/external-notifications/student-teacher-links', {
            headers: { Authorization: 'Bearer student' },
        }));
        expect(linksRes.status).toBe(200);
        const linksJson = await linksRes.json() as { links: Array<Record<string, unknown>> };
        expect(linksJson.links).toHaveLength(1);
        expect(linksJson.links[0]).toMatchObject({
            teacherId: TEACHER.uid,
            teacherDisplayName: 'Ms Lan',
            classNames: ['IELTS 7.0'],
            botConnected: true,
            status: 'verified',
        });
        expect(JSON.stringify(linksJson)).not.toContain(rawStudentChatId);
    });

    it('returns display names for historical student links without exposing teacher email or chat IDs', async () => {
        const mem = createMemoryStore({
            users: {
                [TEACHER.uid]: { displayName: 'Ms Lan', verifiedEmail: 'lan@example.com' },
                [OTHER_TEACHER.uid]: { displayName: 'Mr Minh' },
                'teacher-without-name': { displayName: 'teacher-without-name' },
            },
        });
        const names = vi.spyOn(mem.store, 'readStudentUserInfo');
        const service = createExternalNotificationService({
            store: mem.store,
            credentialStore: createMemoryCredentialStore(),
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
        });
        for (const [teacherId, botId] of [
            [TEACHER.uid, 'old-lan-bot'],
            [TEACHER.uid, 'older-lan-bot'],
            [OTHER_TEACHER.uid, 'old-minh-bot'],
            ['teacher-without-name', 'old-unnamed-bot'],
        ]) {
            await mem.store.saveStudentConnection(botId, STUDENT_1.uid, {
                studentId: STUDENT_1.uid,
                teacherId,
                teacherBotConnectionId: botId,
                destinationId: 'private-zalo-destination',
                destinationRevision: 1,
                status: 'verified',
                confirmedByStudentAt: 1000,
                updatedAt: 1000,
                updatedBy: STUDENT_1.uid,
            });
        }

        const rows = await service.listStudentTeacherLinks(STUDENT_1);
        expect(rows).toHaveLength(4);
        expect(Object.fromEntries(rows.map(row => [row.teacherBotConnectionId, row.teacherDisplayName]))).toEqual({
            'old-lan-bot': 'Ms Lan',
            'older-lan-bot': 'Ms Lan',
            'old-minh-bot': 'Mr Minh',
            'old-unnamed-bot': undefined,
        });
        expect(rows.every(row => !row.currentlyEnrolled && !row.botConnected)).toBe(true);
        expect(names).toHaveBeenCalledTimes(3);
        expect(JSON.stringify(rows)).not.toMatch(/lan@example\.com|private-zalo-destination/);
    });

    it('pins (teacherBotConnectionId, destinationRevision) on runs and refuses stale relink or bot change on retry', async () => {
        const mem = createMemoryStore({
            homeworkOwners: { hw1: TEACHER.uid },
            homeworkTargets: { hw1: { type: 'students', studentIds: ['stu-1'] } },
        });
        const credStore = createMemoryCredentialStore();
        const bot1 = await seedActiveTeacherBot(credStore, { teacherId: TEACHER.uid, connectionId: 'zbot_1', providerBotId: 'pbot-1' });
        await mem.store.saveStudentConnection(bot1.connectionId, 'stu-1', {
            studentId: 'stu-1', teacherId: TEACHER.uid, teacherBotConnectionId: bot1.connectionId,
            destinationRevision: 1, destinationId: 'zalo-stu-1', status: 'verified',
            confirmedByStudentAt: 1000, updatedAt: 1000, updatedBy: 'stu-1',
        });

        let shouldFail = true;
        const sentChats: string[] = [];
        const fetchImpl = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
            const body = JSON.parse(String(init?.body ?? '{}')) as { chat_id?: string };
            if (body.chat_id) sentChats.push(body.chat_id);
            if (shouldFail) return Response.json({ ok: false, error_code: 500 }, { status: 500 });
            return Response.json({ ok: true, result: { message_id: 'ok-1' } });
        });

        const service = createExternalNotificationService({
            store: mem.store,
            credentialStore: credStore,
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'disposable-spare',
            allowlist: TEST_ALLOWLIST,
            fetchImpl: fetchImpl as unknown as typeof fetch,
            emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
            now: () => 2000,
        });

        // Initial dispatch fails; run pins bot1 + destinationRevision 1
        const initial = await service.dispatch(TEACHER, {
            eventId: 'run-pin-1', eventKind: 'homework_assigned', homeworkId: 'hw1', homeworkTitle: 'HW 1',
            audience: { kind: 'students', studentIds: ['stu-1'] }, overrides: { emailFallbackEnabled: false },
        });
        expect(initial.summary.status).toBe('failed');
        expect(JSON.stringify(initial)).not.toContain('zalo-stu-1');

        const storedRun = await mem.store.getDeliveryRun('hw1', 'run-pin-1');
        expect(storedRun?.teacherBotConnectionId).toBe('zbot_1');
        expect(storedRun?.pinnedStudentRevisions).toEqual({ 'stu-1': 1 });

        // Student relinks to a DIFFERENT chat (revision 2) -> retry MUST NOT send to the new chat!
        shouldFail = false;
        await mem.store.saveStudentConnection(bot1.connectionId, 'stu-1', {
            studentId: 'stu-1', teacherId: TEACHER.uid, teacherBotConnectionId: bot1.connectionId,
            destinationRevision: 2, destinationId: 'zalo-stu-2', status: 'verified',
            confirmedByStudentAt: 2500, updatedAt: 2500, updatedBy: 'stu-1',
        });
        const retryRelinked = await service.retryRun(TEACHER, { homeworkId: 'hw1', runId: 'run-pin-1' });
        expect(sentChats).toEqual(['zalo-stu-1']); // Never sent to zalo-stu-2!
        expect(retryRelinked.outcomes.at(-1)).toMatchObject({ status: 'unavailable' });

        // If teacher switches bots -> retry fails explicitly with 409 BOT_CONNECTION_CHANGED
        await seedActiveTeacherBot(credStore, {
            teacherId: TEACHER.uid, connectionId: 'zbot_2', providerBotId: 'pbot-2',
        });
        await expect(service.retryRun(TEACHER, { homeworkId: 'hw1', runId: 'run-pin-1' }))
            .rejects.toMatchObject({ statusCode: 409, code: 'BOT_CONNECTION_CHANGED' });
    });

    it('keeps RTDB external_notifications/connections and linking nodes strictly Worker-only in database.rules.json', () => {
        const rulesPath = resolve(__dirname, '../../database.rules.json');
        const rules = JSON.parse(readFileSync(rulesPath, 'utf8')) as {
            rules: { external_notifications: Record<string, Record<string, unknown>> };
        };
        const ext = rules.rules.external_notifications;
        expect(ext.connections).toEqual({ '.read': false, '.write': false });
        expect(ext.link_sessions).toEqual({ '.read': false, '.write': false });
        expect(ext.webhook_dedupe).toEqual({ '.read': false, '.write': false });
        expect(ext.rate_limits).toEqual({ '.read': false, '.write': false });
    });

    it('accepts authenticated pending_webhook probes, cleans up failed readbacks, preserves cancellation during in-flight receipt, and blocks retry retargeting from unlinked (rev 0) to newly linked DM', async () => {
        const mem = createMemoryStore({
            entityOwners: { class_cls1: TEACHER.uid },
            homeworkOwners: { hwUnlinked: TEACHER.uid },
            homeworkTargets: { hwUnlinked: { type: 'students', studentIds: ['stu-1'] } },
            users: { 'stu-1': { displayName: 'An', verifiedEmail: 'sky4@hocthem.net' } },
        });
        const credStore = createMemoryCredentialStore();

        // 1. Failed readback cleans up remote webhook so next connect is not stranded as foreign
        const mismatchZalo = makeZaloMock({
            botIdByToken: { [TEST_BOT_TOKEN_1]: 'bot-readback' },
            readbackUrl: 'https://mismatch.example/hook',
        });
        const mismatchService = createExternalNotificationService({
            store: mem.store,
            credentialStore: credStore,
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'production',
            fetchImpl: mismatchZalo.fetchImpl,
            emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
        });
        await expect(mismatchService.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 }))
            .rejects.toMatchObject({ statusCode: 502, code: 'WEBHOOK_VERIFICATION_FAILED' });
        expect(mismatchZalo.calls.some(c => c.method === 'deleteWebhook')).toBe(true);

        // 2. Pending webhook probe returns 200 { ok: true, probe: true } during setWebhook
        let probeStatus = 0;
        let activeHandler: ((req: Request) => Promise<Response>) | null = null;
        const probeZalo = makeZaloMock({
            botIdByToken: { [TEST_BOT_TOKEN_1]: 'bot-probe' },
            onCall: async (method, body) => {
                if (method === 'setWebhook' && activeHandler) {
                    const probeRes = await activeHandler(new Request(String(body.url), {
                        method: 'POST',
                        headers: { 'X-Bot-Api-Secret-Token': String(body.secret_token) },
                        body: JSON.stringify({ event_name: 'webhook.verify' }),
                    }));
                    probeStatus = probeRes.status;
                }
            },
        });
        const probeService = createExternalNotificationService({
            store: mem.store,
            credentialStore: credStore,
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'disposable-spare',
            allowlist: TEST_ALLOWLIST,
            fetchImpl: probeZalo.fetchImpl,
            emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
        });
        activeHandler = createExternalNotificationHttpHandler({
            service: probeService,
            authenticate: async () => TEACHER,
        });
        const bot = await probeService.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 });
        expect(bot.state).toBe('active');
        expect(probeStatus).toBe(200);

        // 3. Group session with failed receipt stays pending_message (not confirmable)
        const failReceiptZalo = makeZaloMock({ sendReceiptFail: true });
        const failReceiptService = createExternalNotificationService({
            store: mem.store,
            credentialStore: credStore,
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'production',
            fetchImpl: failReceiptZalo.fetchImpl,
            emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
        });
        const grpCode = await failReceiptService.issueLinkCode(TEACHER, { targetType: 'class_group', targetId: 'cls1' });
        const grpWh = await failReceiptService.handleZaloWebhook(bot.connectionId, probeZalo.getCapturedSecret(), JSON.stringify({
            event_name: 'message.text.received',
            message: { message_id: 'm-fail-rcpt', text: grpCode.displayCode, from: { id: 'u1', is_bot: false }, chat: { id: 'g-1', chat_type: 'GROUP' } },
        }));
        expect(grpWh).toMatchObject({ status: 200, body: { ok: true, receiptFailed: true } });
        expect((await failReceiptService.getLinkCodeSession(TEACHER, grpCode.codeSessionId)).status).toBe('pending_message');

        // 4. Retry of a run created while student had NO Zalo link (rev 0) does NOT switch to newly linked Zalo DM
        let failEmail = true;
        const emailAdapter = createPilotEmailAdapter({
            allowlist: TEST_ALLOWLIST,
            writeOutbox: async (id, rec) => {
                if (failEmail) throw new Error('Outbox down');
                await mem.store.writePilotEmailOutbox(id, rec);
            },
        });
        const pinService = createExternalNotificationService({
            store: mem.store,
            credentialStore: credStore,
            webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
            runtimeMode: 'disposable-spare',
            allowlist: TEST_ALLOWLIST,
            fetchImpl: probeZalo.fetchImpl,
            emailAdapter,
        });
        const run0 = await pinService.dispatch(TEACHER, {
            eventId: 'run-rev0', eventKind: 'homework_assigned', homeworkId: 'hwUnlinked', homeworkTitle: 'HW Rev0',
            audience: { kind: 'students', studentIds: ['stu-1'] }, overrides: { emailFallbackEnabled: true },
        });
        expect(run0.outcomes[0]).toMatchObject({ destinationKind: 'email_fallback', status: 'failed' });
        const storedRev0 = await mem.store.getDeliveryRun('hwUnlinked', 'run-rev0');
        expect(storedRev0?.pinnedStudentRevisions).toEqual({ 'stu-1': 0 });

        // Student links Zalo AFTER run creation -> retry must retry email fallback, NOT switch to newly linked Zalo DM!
        await mem.store.saveStudentConnection(bot.connectionId, 'stu-1', {
            studentId: 'stu-1', teacherId: TEACHER.uid, teacherBotConnectionId: bot.connectionId,
            destinationRevision: 1, destinationId: 'zalo-stu-1', status: 'verified',
            confirmedByStudentAt: 5000, updatedAt: 5000, updatedBy: 'stu-1',
        });
        failEmail = false;
        const callsBeforeRetry = probeZalo.calls.filter(c => c.method === 'sendMessage').length;
        const retriedRev0 = await pinService.retryRun(TEACHER, { homeworkId: 'hwUnlinked', runId: 'run-rev0' });
        expect(probeZalo.calls.filter(c => c.method === 'sendMessage').length).toBe(callsBeforeRetry);
        expect(retriedRev0.outcomes.at(-1)).toMatchObject({ destinationKind: 'email_fallback', status: 'fallback_email' });
    });
});

function makeByoFixture(
    mem: ReturnType<typeof createMemoryStore>,
    credentialStore: ReturnType<typeof createMemoryCredentialStore>,
    zalo: ReturnType<typeof makeZaloMock>,
) {
    return createExternalNotificationService({
        store: mem.store,
        credentialStore,
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'production',
        fetchImpl: zalo.fetchImpl,
        emailAdapter: createPilotEmailAdapter({
            allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox,
        }),
    });
}

function groupMessage(text: string, chatId: string, messageId = chatId) {
    return JSON.stringify({
        event_name: 'message.text.received',
        message: { message_id: messageId, text, from: { id: 'sender-1' }, chat: { id: chatId, chat_type: 'GROUP' } },
    });
}

it('releases a failed group receipt claim and then sends only one receipt for overlapping callbacks', async () => {
    const mem = createMemoryStore({ entityOwners: { class_cls1: TEACHER.uid } });
    let enterReceipt!: () => void;
    let finishReceipt!: () => void;
    const receiptStarted = new Promise<void>(resolve => { enterReceipt = resolve; });
    const holdReceipt = new Promise<void>(resolve => { finishReceipt = resolve; });
    const config: NonNullable<Parameters<typeof makeZaloMock>[0]> = {
        sendReceiptFail: true,
        async onCall(method, body) {
            if (method === 'sendMessage' && body.chat_id === 'group-winner') {
                enterReceipt();
                await holdReceipt;
            }
        },
    };
    const zalo = makeZaloMock(config);
    const service = makeByoFixture(mem, createMemoryCredentialStore(), zalo);
    const bot = await service.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 });
    const code = await service.issueLinkCode(TEACHER, { targetType: 'class_group', targetId: 'cls1' });
    const sendCode = (chatId: string) => service.handleZaloWebhook(
        bot.connectionId, zalo.getCapturedSecret(), groupMessage(code.displayCode, chatId),
    );

    expect((await sendCode('group-receipt-failed')).body).toMatchObject({ receiptFailed: true });
    config.sendReceiptFail = false;
    const first = sendCode('group-winner');
    await receiptStarted;
    const competing = await sendCode('group-competitor');
    finishReceipt();

    expect(competing.body).toMatchObject({ duplicate: true });
    expect((await first).body).toMatchObject({ matched: true });
    expect(zalo.calls.filter(call => call.method === 'sendMessage').map(call => call.body.chat_id))
        .toEqual(['group-receipt-failed', 'group-winner']);
    await service.confirmLinkCodeSession(TEACHER, code.codeSessionId);
    expect((await mem.store.getGroupConnection(bot.connectionId, 'class', 'cls1'))?.destinationId).toBe('group-winner');
});

it('authenticates rotation probes, exposes failed verification, and promotes a later successful retry', async () => {
    const mem = createMemoryStore();
    const credentials = createMemoryCredentialStore();
    let handler!: (request: Request) => Promise<Response>;
    let cancelReadback = false;
    const config: NonNullable<Parameters<typeof makeZaloMock>[0]> = {
        async onCall(method, body) {
            if (method === 'getWebhookInfo' && cancelReadback) {
                cancelReadback = false;
                throw new Error('Simulated Zalo readback outage');
            }
            if (method === 'setWebhook') {
                const response = await handler(new Request(String(body.url), {
                    method: 'POST',
                    headers: { 'X-Bot-Api-Secret-Token': String(body.secret_token) },
                    body: 'provider probe',
                }));
                expect(response.status).toBe(200);
                expect(await response.json()).toEqual({ ok: true, probe: true });
            }
        },
    };
    const zalo = makeZaloMock(config);
    const service = makeByoFixture(mem, credentials, zalo);
    handler = createExternalNotificationHttpHandler({ service, authenticate: async () => TEACHER });
    const bot = await service.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 });
    const oldSecret = zalo.getCapturedSecret();
    config.verificationFailed = true;
    await expect(service.rotateTeacherBotToken(TEACHER, { botToken: TEST_BOT_TOKEN_2 }))
        .rejects.toMatchObject({ code: 'WEBHOOK_VERIFICATION_FAILED' });
    expect(await service.recheckTeacherBot(TEACHER)).toMatchObject({ health: 'webhook_error', webhookState: 'error' });
    expect(await service.handleZaloWebhook(bot.connectionId, zalo.getCapturedSecret(), 'provider probe'))
        .toEqual({ status: 200, body: { ok: true, probe: true } });

    config.verificationFailed = false;
    const checkBeforeReadback = config.onCall!;
    config.onCall = async (method, body, token) => {
        await checkBeforeReadback(method, body, token);
        if (method === 'setWebhook') cancelReadback = true;
    };
    await expect(service.rotateTeacherBotToken(TEACHER, { botToken: TEST_BOT_TOKEN_2 }))
        .rejects.toMatchObject({ code: 'WEBHOOK_VERIFICATION_FAILED' });
    expect(await service.recheckTeacherBot(TEACHER)).toMatchObject({ health: 'webhook_error' });

    config.onCall = checkBeforeReadback;
    const retry = await service.rotateTeacherBotToken(TEACHER, { botToken: TEST_BOT_TOKEN_2 });
    expect(retry).toMatchObject({ connectionId: bot.connectionId, health: 'healthy', webhookState: 'verified' });
    expect((await credentials.readOwner(TEACHER.uid)).value.connections?.[bot.connectionId]?.pendingRotation)
        .toBeUndefined();
    expect(await service.verifyZaloWebhookAuth(bot.connectionId, zalo.getCapturedSecret()))
        .toEqual({ ok: true, pendingProbe: false });
    expect(await service.verifyZaloWebhookAuth(bot.connectionId, oldSecret)).toMatchObject({ ok: false, status: 401 });
});

it('retries index and claim cleanup after a bot is already locally revoked', async () => {
    const mem = createMemoryStore();
    const credentials = createMemoryCredentialStore();
    const zalo = makeZaloMock();
    const service = makeByoFixture(mem, credentials, zalo);
    const bot = await service.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 });
    vi.spyOn(credentials, 'writeConnectionIndex').mockRejectedValueOnce(new Error('Index temporarily down'));
    const release = vi.spyOn(credentials, 'releaseBotIdClaim').mockRejectedValueOnce(new Error('Claim temporarily down'));

    await expect(service.disconnectTeacherBot(TEACHER)).rejects.toMatchObject({ code: 'BOT_DISCONNECT_INCOMPLETE' });
    expect(release).toHaveBeenCalledWith(bot.providerBotId, bot.connectionId);
    expect(await service.getTeacherBotStatus(TEACHER)).toMatchObject({ state: 'revoked' });
    expect(await service.verifyZaloWebhookAuth(bot.connectionId, zalo.getCapturedSecret())).toMatchObject({ status: 404 });

    expect(await service.disconnectTeacherBot(TEACHER)).toMatchObject({ state: 'revoked', webhookState: 'deleted' });
    expect(await credentials.readConnectionIndex(bot.connectionId)).toMatchObject({ state: 'revoked' });
    expect((await credentials.readBotIdClaim(bot.providerBotId)).value).toBeNull();
    expect(zalo.calls.filter(call => call.method === 'deleteWebhook')).toHaveLength(1);
    await expect(service.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 })).resolves.toMatchObject({ state: 'active' });
});

it('treats an invalid token as unavailable and preserves verified-email readiness', async () => {
    const mem = createMemoryStore({
        entityOwners: { class_cls1: TEACHER.uid },
        classStudents: { cls1: [STUDENT_1.uid] },
        users: { [STUDENT_1.uid]: { verifiedEmail: 'sky4@hocthem.net' } },
    });
    const config = { getMeFail: false };
    const zalo = makeZaloMock(config);
    const service = makeByoFixture(mem, createMemoryCredentialStore(), zalo);
    const bot = await service.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 });
    const code = await service.issueLinkCode(TEACHER, { targetType: 'class_group', targetId: 'cls1' });
    await service.handleZaloWebhook(bot.connectionId, zalo.getCapturedSecret(), groupMessage(code.displayCode, 'group-1'));
    await service.confirmLinkCodeSession(TEACHER, code.codeSessionId);
    const input = {
        eventKind: 'homework_assigned',
        audience: { kind: 'class', classId: 'cls1', studentIds: [STUDENT_1.uid] },
        overrides: { deliveryMode: 'both', emailFallbackEnabled: true },
    } as const;
    await expect(service.checkReadiness(TEACHER, input)).resolves.toMatchObject({
        zaloConfigured: true, readiness: { groupReady: true, emailFallbackCount: 1 },
    });

    zalo.setCurrentWebhookUrl('https://other.example/hook');
    await expect(service.recheckTeacherBot(TEACHER)).resolves.toMatchObject({ health: 'webhook_error' });
    await expect(service.checkReadiness(TEACHER, input)).resolves.toMatchObject({ readiness: { groupReady: true } });
    config.getMeFail = true;
    await expect(service.recheckTeacherBot(TEACHER)).resolves.toMatchObject({ health: 'invalid_token' });
    await expect(service.checkReadiness(TEACHER, input)).resolves.toMatchObject({
        teacherBotConnected: true,
        zaloConfigured: false,
        readiness: { ready: false, groupReady: false, readyPrivateCount: 0, emailFallbackCount: 1 },
    });
});

it('fences student and group disconnect and link cancellation during restore', async () => {
    const mem = createMemoryStore({ entityOwners: { class_cls1: TEACHER.uid } });
    const zalo = makeZaloMock();
    const service = makeByoFixture(mem, createMemoryCredentialStore(), zalo);
    const bot = await service.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 });
    const code = await service.issueLinkCode(TEACHER, { targetType: 'class_group', targetId: 'cls1' });
    mem.setRestoreInProgress(true);

    await expect(service.disconnectConnection(TEACHER, { targetKind: 'class', entityId: 'cls1' }))
        .rejects.toMatchObject({ code: 'RESTORE_IN_PROGRESS' });
    await expect(service.disconnectConnection(STUDENT_1, {
        targetKind: 'student', studentId: STUDENT_1.uid, teacherBotConnectionId: bot.connectionId,
    })).rejects.toMatchObject({ code: 'RESTORE_IN_PROGRESS' });
    await expect(service.cancelLinkCodeSession(TEACHER, code.codeSessionId))
        .rejects.toMatchObject({ code: 'RESTORE_IN_PROGRESS' });
    expect((await mem.store.getLinkSession(code.codeSessionId))?.status).toBe('pending_message');
});

it('notifies the owning teacher on an admin group confirmation and returns notice status through the client', async () => {
    const mem = createMemoryStore({ entityOwners: { class_cls1: TEACHER.uid } });
    const zalo = makeZaloMock();
    const service = makeByoFixture(mem, createMemoryCredentialStore(), zalo);
    const bot = await service.connectTeacherBot(TEACHER, { botToken: TEST_BOT_TOKEN_1 });
    const code = await service.issueLinkCode(TEACHER, { targetType: 'class_group', targetId: 'cls1' });
    await service.handleZaloWebhook(bot.connectionId, zalo.getCapturedSecret(), groupMessage(code.displayCode, 'group-1'));
    const handler = createExternalNotificationHttpHandler({ service, authenticate: async () => SUPER_ADMIN });
    const client = createExternalNotificationClient({
        enabled: true,
        workerUrl: TEST_WEBHOOK_BASE_URL,
        getIdToken: async () => 'fake-admin-token',
        fetchImpl: (input, init) => handler(new Request(input, init)),
    });
    await expect(client.confirmLinkCodeSession(code.codeSessionId)).resolves.toMatchObject({
        ok: true, teacherNoticeStatus: 'recorded', connection: { status: 'verified', ownerTeacherId: TEACHER.uid },
    });
    expect([...mem.teacherBellNotifications.entries()]).toEqual([
        [expect.stringContaining(TEACHER.uid), expect.objectContaining({ title: 'Zalo group connection updated' })],
    ]);
});
