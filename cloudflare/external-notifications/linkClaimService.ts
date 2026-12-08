/**
 * 2-Step Code-Based Destination Linking & Inbound Webhook Claim Service
 *
 * Flow:
 * 1. Authenticated teacher (class_group / saved_group) or enrolled student
 *    (student_dm) issues a 12-char Base32 one-time link code (5-min TTL, max 1
 *    active code per target).
 * 2. User sends that code to the teacher's BYO Zalo Bot (DM or group).
 * 3. Inbound webhook verifies `X-Bot-Api-Secret-Token` BEFORE parsing bounded
 *    JSON, deduplicates `(providerBotId, messageId)`, applies per-bot +
 *    per-sender sliding-window rate limits, captures candidate `chatId`
 *    server-side, transitions session to `awaiting_confirmation`, and posts a
 *    generic receipt into that Zalo chat.
 * 4. Authenticated owner confirms in LuyenTap -> activates bot-scoped
 *    connection with incremented `destinationRevision` (student consent never
 *    bypassable by `super_admin`). Raw `chatId` is NEVER returned to the browser.
 */

import {
    evaluateSlidingWindowRateLimit,
    extractLinkCodeFromMessage,
    generateLinkCode,
    hashLinkCode,
    LINK_CODE_TTL_MS,
    type LinkTargetType,
} from './linkCodeCrypto';
import {
    assertEntityAccess,
    recordAdminConnectionNotice,
    sanitizeGroupConnection,
    sanitizeStudentConnection,
} from './connectionService';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import { defaultGenerateId, isSuperAdmin, normalizeSortedMemberIds } from './serviceHelpers';
import type {
    AuthenticatedCaller,
    ExternalNotificationStore,
    GroupEntityKind,
    LinkSessionStatus,
    StoredGroupConnection,
    StoredLinkSession,
    StoredStudentConnection,
} from './storeTypes';
import type { TeacherBotService, WebhookBotLookup } from './teacherBotService';
import { verifyWebhookSecret } from './zaloCredentialStore';
import { MAX_ZALO_WEBHOOK_BODY_BYTES, parseZaloWebhookUpdate } from './zaloWebhookParser';

const textEncoder = new TextEncoder();

const BOT_RATE_LIMIT_WINDOW_MS = 60_000;
const BOT_RATE_LIMIT_MAX = 60;
const SENDER_RATE_LIMIT_WINDOW_MS = 60_000;
const SENDER_RATE_LIMIT_MAX = 10;

export interface IssueLinkCodeInput {
    readonly targetType: LinkTargetType;
    readonly targetId?: string;
    readonly teacherId?: string;
    readonly displayName?: string;
}

export interface IssuedLinkCodeResponse {
    readonly codeSessionId: string;
    readonly displayCode: string;
    readonly expiresAt: number;
    readonly botDisplayName: string;
    readonly botLink?: string;
    readonly targetType: LinkTargetType;
    readonly targetId: string;
    readonly teacherBotConnectionId: string;
}

export interface SanitizedLinkSessionView {
    readonly codeSessionId: string;
    readonly targetType: LinkTargetType;
    readonly targetId: string;
    readonly teacherBotConnectionId: string;
    readonly status: LinkSessionStatus;
    readonly expiresAt: number;
    readonly botDisplayName: string;
    readonly botLink?: string;
    readonly capturedAt?: number;
    readonly receiptSentAt?: number;
    readonly confirmedAt?: number;
    readonly candidateLabel?: string;
}

export interface WebhookHandleResult {
    readonly status: number;
    readonly body: Record<string, unknown>;
}

export interface LinkClaimServiceDeps {
    readonly store: ExternalNotificationStore;
    readonly teacherBotService: TeacherBotService;
    readonly nowFn?: () => number;
    readonly genId?: (prefix: string) => string;
}

async function sha256SafeKey(prefix: string, raw: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(raw));
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    return `${prefix}_${hex.slice(0, 40)}`;
}

async function authenticateWebhook(
    connection: WebhookBotLookup['connection'],
    secretHeader: string | null,
): Promise<'probe' | 'active' | 'denied'> {
    const scope = { connectionId: connection.connectionId, providerBotId: connection.providerBotId };
    if (await verifyWebhookSecret(secretHeader, connection.pendingRotation?.webhookSecretHash, scope)) {
        return 'probe';
    }
    if (!await verifyWebhookSecret(secretHeader, connection.webhookSecretHash, scope)) {
        return 'denied';
    }
    return connection.state === 'pending_webhook' ? 'probe' : 'active';
}

function effectiveSessionStatus(session: StoredLinkSession, now: number): LinkSessionStatus {
    if (
        (session.status === 'pending_message' || session.status === 'awaiting_confirmation') &&
        now > session.expiresAt
    ) {
        return 'expired';
    }
    return session.status;
}

export function sanitizeLinkSession(
    session: StoredLinkSession,
    now: number,
): SanitizedLinkSessionView {
    const status = effectiveSessionStatus(session, now);
    const candidateLabel =
        session.capturedAt !== undefined
            ? session.targetType === 'student_dm'
                ? session.capturedFromDisplayName || 'Private Zalo chat'
                : session.capturedFromDisplayName
                  ? `Group message received from ${session.capturedFromDisplayName}`
                  : 'Group message received'
            : undefined;
    return {
        codeSessionId: session.codeSessionId,
        targetType: session.targetType,
        targetId: session.targetId,
        teacherBotConnectionId: session.teacherBotConnectionId,
        status,
        expiresAt: session.expiresAt,
        botDisplayName: session.botDisplayName,
        ...(session.botLink ? { botLink: session.botLink } : {}),
        ...(session.capturedAt !== undefined ? { capturedAt: session.capturedAt } : {}),
        ...(session.receiptSentAt !== undefined ? { receiptSentAt: session.receiptSentAt } : {}),
        ...(session.confirmedAt !== undefined ? { confirmedAt: session.confirmedAt } : {}),
        ...(candidateLabel ? { candidateLabel } : {}),
    };
}

export function createLinkClaimService(deps: LinkClaimServiceDeps) {
    const { store, teacherBotService } = deps;
    const nowFn = deps.nowFn ?? Date.now;
    const genId = deps.genId ?? defaultGenerateId;

    async function assertNotRestoring(): Promise<void> {
        if (await store.isRestoreInProgress()) {
            throw new ServiceHttpError(
                503,
                'RESTORE_IN_PROGRESS',
                'Zalo destination linking is paused during database restore.',
            );
        }
    }

    async function verifyStudentEnrolledWithTeacher(studentId: string, teacherId: string): Promise<boolean> {
        if (store.readStudentTeachers) {
            const teachers = await store.readStudentTeachers(studentId);
            return teachers.some((t) => t.teacherId === teacherId);
        }
        if (store.readTeacherStudentIds) {
            const students = await store.readTeacherStudentIds(teacherId);
            return Array.isArray(students) && students.includes(studentId);
        }
        return false;
    }

    return {
        async issueLinkCode(
            caller: AuthenticatedCaller,
            input: IssueLinkCodeInput,
        ): Promise<IssuedLinkCodeResponse> {
            await assertNotRestoring();
            const { targetType } = input;
            if (targetType !== 'class_group' && targetType !== 'saved_group' && targetType !== 'student_dm') {
                throw new ServiceHttpError(
                    400,
                    'INVALID_TARGET_TYPE',
                    'targetType must be class_group, saved_group, or student_dm.',
                );
            }

            let teacherId: string;
            let targetId: string;
            let ownerUid: string;

            if (targetType === 'student_dm') {
                if (caller.role !== 'student') {
                    throw new ServiceHttpError(
                        403,
                        'FORBIDDEN_STUDENT_CONSENT_BYPASS',
                        'Only a student may issue a private Zalo DM link code.',
                    );
                }
                teacherId = assertSafeId(input.teacherId, 'teacherId');
                const enrolled = await verifyStudentEnrolledWithTeacher(caller.uid, teacherId);
                if (!enrolled) {
                    throw new ServiceHttpError(
                        403,
                        'STUDENT_NOT_ENROLLED',
                        'You must be enrolled in an active class taught by this teacher to link private Zalo notifications.',
                    );
                }
                targetId = assertSafeId(caller.uid, 'studentId');
                ownerUid = targetId;
            } else {
                const entityKind: GroupEntityKind = targetType === 'class_group' ? 'class' : 'saved_group';
                targetId = assertSafeId(input.targetId, 'targetId');
                teacherId = await assertEntityAccess(store, caller, entityKind, targetId);
                ownerUid = caller.uid;
            }

            const bot = await teacherBotService.getActiveTeacherBotMetadata(teacherId);
            if (!bot) {
                throw new ServiceHttpError(
                    409,
                    'TEACHER_BOT_REQUIRED',
                    'Connect an active teacher Zalo Bot before issuing a link code.',
                );
            }

            const now = nowFn();
            const priorSessionId = await store.getActiveTargetLinkSessionId(
                bot.connectionId,
                targetType,
                targetId,
            );
            if (priorSessionId) {
                const prior = await store.getLinkSession(priorSessionId);
                if (
                    prior &&
                    (prior.status === 'pending_message' || prior.status === 'awaiting_confirmation')
                ) {
                    const { captureClaimId: _removedClaim, ...cancelled } = prior;
                    await store.saveLinkSession({
                        ...cancelled,
                        status: 'cancelled',
                        updatedAt: now,
                    });
                    await store.setLinkSessionIdByHash(bot.connectionId, prior.codeHash, null);
                }
            }

            const generated = generateLinkCode(now, LINK_CODE_TTL_MS);
            const codeHash = await hashLinkCode(generated.canonicalCode, {
                connectionId: bot.connectionId,
                targetType,
            });
            const codeSessionId = genId('lcode');
            const displayName =
                typeof input.displayName === 'string' && input.displayName.trim()
                    ? input.displayName.trim().slice(0, 120)
                    : undefined;

            const session: StoredLinkSession = {
                codeSessionId,
                teacherId,
                teacherBotConnectionId: bot.connectionId,
                targetType,
                targetId,
                ownerUid,
                codeHash,
                status: 'pending_message',
                ...(displayName ? { displayName } : {}),
                botDisplayName: bot.botDisplayName,
                ...(bot.botLink ? { botLink: bot.botLink } : {}),
                createdAt: now,
                expiresAt: generated.expiresAt,
                updatedAt: now,
            };

            await store.saveLinkSession(session);
            await store.setActiveTargetLinkSessionId(bot.connectionId, targetType, targetId, codeSessionId);
            await store.setLinkSessionIdByHash(bot.connectionId, codeHash, codeSessionId);

            return {
                codeSessionId,
                displayCode: generated.displayCode,
                expiresAt: generated.expiresAt,
                botDisplayName: bot.botDisplayName,
                ...(bot.botLink ? { botLink: bot.botLink } : {}),
                targetType,
                targetId,
                teacherBotConnectionId: bot.connectionId,
            };
        },

        async getLinkCodeSession(
            caller: AuthenticatedCaller,
            codeSessionIdRaw: string,
        ): Promise<SanitizedLinkSessionView> {
            const codeSessionId = assertSafeId(codeSessionIdRaw, 'codeSessionId');
            const session = await store.getLinkSession(codeSessionId);
            if (!session) {
                throw new ServiceHttpError(404, 'LINK_SESSION_NOT_FOUND', 'Link code session not found.');
            }
            if (session.ownerUid !== caller.uid && !isSuperAdmin(caller)) {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'You do not have access to this link code session.');
            }
            return sanitizeLinkSession(session, nowFn());
        },

        async confirmLinkCodeSession(caller: AuthenticatedCaller, codeSessionIdRaw: string) {
            await assertNotRestoring();
            const codeSessionId = assertSafeId(codeSessionIdRaw, 'codeSessionId');
            const session = await store.getLinkSession(codeSessionId);
            if (!session) {
                throw new ServiceHttpError(404, 'LINK_SESSION_NOT_FOUND', 'Link code session not found.');
            }

            if (session.targetType === 'student_dm') {
                if (caller.uid !== session.ownerUid || caller.role !== 'student') {
                    throw new ServiceHttpError(
                        403,
                        'FORBIDDEN_STUDENT_CONSENT_BYPASS',
                        'Only the student may confirm their own private Zalo connection.',
                    );
                }
            } else if (session.ownerUid !== caller.uid && !isSuperAdmin(caller)) {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'You do not have access to confirm this link session.');
            }

            const now = nowFn();
            const status = effectiveSessionStatus(session, now);
            if (status === 'expired') {
                throw new ServiceHttpError(409, 'LINK_SESSION_EXPIRED', 'This link code has expired. Generate a new code.');
            }
            if (status === 'pending_message') {
                throw new ServiceHttpError(
                    409,
                    'LINK_SESSION_NOT_CAPTURED',
                    'Send the link code to your Zalo Bot before confirming.',
                );
            }
            if (status !== 'awaiting_confirmation' || !session.capturedChatId) {
                throw new ServiceHttpError(
                    409,
                    'LINK_SESSION_INVALID_STATE',
                    'This link code session can no longer be confirmed.',
                );
            }

            const activeBot = await teacherBotService.getActiveTeacherBotMetadata(session.teacherId);
            if (!activeBot || activeBot.connectionId !== session.teacherBotConnectionId) {
                throw new ServiceHttpError(
                    409,
                    'BOT_CONNECTION_CHANGED',
                    'The teacher Zalo Bot changed or was disconnected. Generate a new link code.',
                );
            }

            const auditId = genId('audit');
            if (session.targetType === 'student_dm') {
                const existing = await store.getStudentConnection(
                    session.teacherBotConnectionId,
                    session.targetId,
                );
                const nextRevision = (existing?.destinationRevision ?? 0) + 1;
                const record: StoredStudentConnection = {
                    studentId: session.targetId,
                    teacherId: session.teacherId,
                    teacherBotConnectionId: session.teacherBotConnectionId,
                    destinationRevision: nextRevision,
                    destinationId: session.capturedChatId,
                    status: 'verified',
                    confirmedByStudentAt: now,
                    updatedAt: now,
                    updatedBy: caller.uid,
                };
                await store.saveStudentConnection(session.teacherBotConnectionId, session.targetId, record);

                const confirmedSession: StoredLinkSession = {
                    ...session,
                    status: 'confirmed',
                    confirmedAt: now,
                    updatedAt: now,
                };
                await store.saveLinkSession(confirmedSession);
                await store.setLinkSessionIdByHash(session.teacherBotConnectionId, session.codeHash, null);
                await store.setActiveTargetLinkSessionId(
                    session.teacherBotConnectionId,
                    session.targetType,
                    session.targetId,
                    null,
                );
                await store.appendAudit(auditId, {
                    auditId,
                    action: 'student_connection_verified_via_code',
                    actorUid: caller.uid,
                    actorRole: caller.role,
                    targetType: 'student_connection',
                    targetId: `${session.teacherBotConnectionId}:${session.targetId}`,
                    ownerTeacherId: session.teacherId,
                    details: {
                        teacherBotConnectionId: session.teacherBotConnectionId,
                        destinationRevision: nextRevision,
                    },
                    createdAt: now,
                });

                return {
                    session: sanitizeLinkSession(confirmedSession, now),
                    connection: sanitizeStudentConnection(record),
                    auditId,
                };
            }

            const entityKind: GroupEntityKind =
                session.targetType === 'class_group' ? 'class' : 'saved_group';
            const verifiedMemberIds =
                entityKind === 'saved_group'
                    ? await store.readSavedGroupStudentIds(session.targetId)
                    : null;
            if (entityKind === 'saved_group' && verifiedMemberIds === null) {
                throw new ServiceHttpError(
                    409,
                    'SAVED_GROUP_ROSTER_UNAVAILABLE',
                    'Saved group membership must be readable before confirming its Zalo group connection.',
                );
            }

            const existing = await store.getGroupConnection(
                session.teacherBotConnectionId,
                entityKind,
                session.targetId,
            );
            const nextRevision = (existing?.destinationRevision ?? 0) + 1;
            const record: StoredGroupConnection = {
                entityKind,
                entityId: session.targetId,
                ownerTeacherId: session.teacherId,
                teacherBotConnectionId: session.teacherBotConnectionId,
                destinationRevision: nextRevision,
                destinationId: session.capturedChatId,
                status: 'verified',
                ...(session.displayName ? { displayName: session.displayName } : {}),
                ...(verifiedMemberIds ? { verifiedMemberIds: normalizeSortedMemberIds(verifiedMemberIds) } : {}),
                linkedByTeacherId: session.teacherId,
                verifiedAt: now,
                updatedAt: now,
                updatedBy: caller.uid,
            };
            await store.saveGroupConnection(session.teacherBotConnectionId, entityKind, session.targetId, record);

            const confirmedSession: StoredLinkSession = {
                ...session,
                status: 'confirmed',
                confirmedAt: now,
                updatedAt: now,
            };
            await store.saveLinkSession(confirmedSession);
            await store.setLinkSessionIdByHash(session.teacherBotConnectionId, session.codeHash, null);
            await store.setActiveTargetLinkSessionId(
                session.teacherBotConnectionId,
                session.targetType,
                session.targetId,
                null,
            );
            await store.appendAudit(auditId, {
                auditId,
                action: 'group_connection_verified_via_code',
                actorUid: caller.uid,
                actorRole: caller.role,
                targetType: 'group_connection',
                targetId: `${session.teacherBotConnectionId}:${entityKind}_${session.targetId}`,
                ownerTeacherId: session.teacherId,
                details: {
                    teacherBotConnectionId: session.teacherBotConnectionId,
                    destinationRevision: nextRevision,
                },
                createdAt: now,
            });

            const notice = isSuperAdmin(caller) && session.teacherId !== caller.uid
                ? await recordAdminConnectionNotice(store, record, auditId)
                : undefined;
            return {
                session: sanitizeLinkSession(confirmedSession, now),
                connection: sanitizeGroupConnection(record),
                auditId,
                ...(notice ? { teacherNoticeStatus: notice.teacherNoticeStatus } : {}),
            };
        },

        async cancelLinkCodeSession(
            caller: AuthenticatedCaller,
            codeSessionIdRaw: string,
        ): Promise<SanitizedLinkSessionView> {
            await assertNotRestoring();
            const codeSessionId = assertSafeId(codeSessionIdRaw, 'codeSessionId');
            const session = await store.getLinkSession(codeSessionId);
            if (!session) {
                throw new ServiceHttpError(404, 'LINK_SESSION_NOT_FOUND', 'Link code session not found.');
            }
            if (session.ownerUid !== caller.uid && !isSuperAdmin(caller)) {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'You do not have access to cancel this link session.');
            }
            if (session.status === 'confirmed') {
                throw new ServiceHttpError(
                    409,
                    'LINK_SESSION_ALREADY_CONFIRMED',
                    'Confirmed link sessions cannot be cancelled.',
                );
            }
            const now = nowFn();
            const { captureClaimId: _removedClaim, ...releasedSession } = session;
            const cancelled: StoredLinkSession = {
                ...releasedSession,
                status: 'cancelled',
                updatedAt: now,
            };
            await store.saveLinkSession(cancelled);
            await store.setLinkSessionIdByHash(session.teacherBotConnectionId, session.codeHash, null);
            const activeId = await store.getActiveTargetLinkSessionId(
                session.teacherBotConnectionId,
                session.targetType,
                session.targetId,
            );
            if (activeId === codeSessionId) {
                await store.setActiveTargetLinkSessionId(
                    session.teacherBotConnectionId,
                    session.targetType,
                    session.targetId,
                    null,
                );
            }
            return sanitizeLinkSession(cancelled, now);
        },

        async verifyZaloWebhookAuth(
            connectionIdRaw: string,
            secretHeader: string | null,
        ): Promise<{ readonly ok: true; readonly pendingProbe: boolean } | { readonly ok: false; readonly status: number; readonly code: string }> {
            let connectionId: string;
            try {
                connectionId = assertSafeId(connectionIdRaw, 'connectionId');
            } catch {
                return { ok: false, status: 404, code: 'BOT_CONNECTION_NOT_FOUND' };
            }
            const lookup = await teacherBotService.getActiveBotByConnectionId(connectionId);
            if (!lookup) {
                return { ok: false, status: 404, code: 'BOT_CONNECTION_NOT_FOUND' };
            }
            const auth = await authenticateWebhook(lookup.connection, secretHeader);
            if (auth === 'denied') {
                return { ok: false, status: 401, code: 'INVALID_WEBHOOK_SECRET' };
            }
            return { ok: true, pendingProbe: auth === 'probe' };
        },

        async handleZaloWebhook(
            connectionIdRaw: string,
            secretHeader: string | null,
            rawBodyText: string,
        ): Promise<WebhookHandleResult> {
            let connectionId: string;
            try {
                connectionId = assertSafeId(connectionIdRaw, 'connectionId');
            } catch {
                return { status: 404, body: { ok: false, code: 'BOT_CONNECTION_NOT_FOUND' } };
            }

            const lookup = await teacherBotService.getActiveBotByConnectionId(connectionId);
            if (!lookup) {
                return { status: 404, body: { ok: false, code: 'BOT_CONNECTION_NOT_FOUND' } };
            }

            // Authenticate webhook secret via constant-time hash comparison BEFORE parsing JSON.
            const auth = await authenticateWebhook(lookup.connection, secretHeader);
            if (auth === 'denied') {
                return { status: 401, body: { ok: false, code: 'INVALID_WEBHOOK_SECRET' } };
            }

            if (auth === 'probe') {
                return { status: 200, body: { ok: true, probe: true } };
            }

            if (textEncoder.encode(rawBodyText).byteLength > MAX_ZALO_WEBHOOK_BODY_BYTES) {
                return { status: 413, body: { ok: false, code: 'BODY_TOO_LARGE' } };
            }

            if (await store.isRestoreInProgress()) {
                return { status: 503, body: { ok: false, code: 'RESTORE_IN_PROGRESS' } };
            }

            const parsed = parseZaloWebhookUpdate(rawBodyText);
            if (parsed.kind === 'invalid_json') {
                return { status: 400, body: { ok: false, code: 'INVALID_JSON' } };
            }
            if (parsed.kind === 'ignored') {
                return { status: 200, body: { ok: true, ignored: true } };
            }

            const now = nowFn();

            // Apply per-bot and per-sender sliding-window rate limits (never locking out the code itself).
            const botBucketKey = await sha256SafeKey('rlb', connectionId);
            const senderBucketKey = await sha256SafeKey(
                'rls',
                `${connectionId}:${parsed.fromId || parsed.chatId}`,
            );
            const [botState, senderState] = await Promise.all([
                store.getRateLimitState(botBucketKey),
                store.getRateLimitState(senderBucketKey),
            ]);
            const botEval = evaluateSlidingWindowRateLimit(botState, {
                nowMs: now,
                windowMs: BOT_RATE_LIMIT_WINDOW_MS,
                maxAttempts: BOT_RATE_LIMIT_MAX,
            });
            const senderEval = evaluateSlidingWindowRateLimit(senderState, {
                nowMs: now,
                windowMs: SENDER_RATE_LIMIT_WINDOW_MS,
                maxAttempts: SENDER_RATE_LIMIT_MAX,
            });
            if (!botEval.allowed || !senderEval.allowed) {
                return { status: 429, body: { ok: false, code: 'RATE_LIMITED' } };
            }
            await Promise.all([
                store.saveRateLimitState(botBucketKey, botEval.nextState),
                store.saveRateLimitState(senderBucketKey, senderEval.nextState),
            ]);

            const canonicalCode = extractLinkCodeFromMessage(parsed.text);
            if (!canonicalCode) {
                return { status: 200, body: { ok: true, ignored: true } };
            }

            const candidateTypes: readonly LinkTargetType[] =
                parsed.chatType === 'PRIVATE' ? ['student_dm'] : ['class_group', 'saved_group'];

            let matchedSession: StoredLinkSession | null = null;
            for (const targetType of candidateTypes) {
                const codeHash = await hashLinkCode(canonicalCode, { connectionId, targetType });
                const sessionId = await store.getLinkSessionIdByHash(connectionId, codeHash);
                if (!sessionId) continue;
                const session = await store.getLinkSession(sessionId);
                if (
                    session &&
                    session.status === 'pending_message' &&
                    now <= session.expiresAt &&
                    session.teacherBotConnectionId === connectionId &&
                    session.targetType === targetType
                ) {
                    matchedSession = session;
                    break;
                }
            }

            if (!matchedSession) {
                // Check if this messageId was already processed as a duplicate before ignoring.
                const dedupeKeyCheck = await sha256SafeKey(
                    'whd',
                    `${lookup.connection.providerBotId}:${parsed.messageId}`,
                );
                const dupCheck = await store.claimWebhookMessage(dedupeKeyCheck, {
                    providerBotId: lookup.connection.providerBotId,
                    messageId: parsed.messageId,
                    connectionId,
                    receivedAt: now,
                });
                if (!dupCheck) {
                    return { status: 200, body: { ok: true, duplicate: true } };
                }
                return { status: 200, body: { ok: true, ignored: true } };
            }

            // Reserve the session before any provider side effect. The ETag also fences cancellation.
            const captureClaimId = genId('capture');
            const claimedSession = { ...matchedSession, captureClaimId };
            if (!await store.replacePendingLinkCapture(undefined, claimedSession)) {
                return { status: 200, body: { ok: true, duplicate: true } };
            }
            const capturedAt = nowFn();
            if (capturedAt > claimedSession.expiresAt) {
                await store.replacePendingLinkCapture(captureClaimId, matchedSession);
                return { status: 200, body: { ok: true, ignored: true } };
            }

            const receiptText =
                matchedSession.targetType === 'student_dm'
                    ? 'LuyenTap received your private link code. Return to LuyenTap and tap "Turn on private Zalo notifications" to confirm.'
                    : 'LuyenTap received your group link code. Return to LuyenTap and confirm that this receipt appeared in the intended group.';
            const sendKind = parsed.chatType === 'PRIVATE' ? 'zalo-user' : 'zalo-group';
            let receiptSentAt: number | undefined;
            try {
                const adapter = await lookup.openAdapter();
                const receiptRes = await adapter.sendMessage({
                    kind: sendKind,
                    chatId: parsed.chatId,
                    text: receiptText,
                });
                if (receiptRes.status === 'accepted') {
                    receiptSentAt = nowFn();
                }
            } catch {
                receiptSentAt = undefined;
            }

            // Group sessions require a delivered receipt so the teacher can verify the intended group.
            if (matchedSession.targetType !== 'student_dm' && receiptSentAt === undefined) {
                await store.replacePendingLinkCapture(captureClaimId, matchedSession);
                return { status: 200, body: { ok: true, ignored: true, receiptFailed: true } };
            }

            const completedAt = nowFn();
            if (completedAt > matchedSession.expiresAt) {
                await store.replacePendingLinkCapture(captureClaimId, matchedSession);
                return { status: 200, body: { ok: true, ignored: true } };
            }

            const awaitingSession: StoredLinkSession = {
                ...matchedSession,
                status: 'awaiting_confirmation',
                capturedChatId: parsed.chatId,
                capturedChatType: parsed.chatType,
                capturedFromId: parsed.fromId,
                ...(parsed.fromDisplayName ? { capturedFromDisplayName: parsed.fromDisplayName } : {}),
                capturedMessageId: parsed.messageId,
                capturedAt,
                ...(receiptSentAt !== undefined ? { receiptSentAt } : {}),
                updatedAt: completedAt,
            };
            if (!await store.replacePendingLinkCapture(captureClaimId, awaitingSession)) {
                return { status: 200, body: { ok: true, ignored: true } };
            }
            await store.setLinkSessionIdByHash(connectionId, matchedSession.codeHash, null);

            // Record dedupe AFTER capture succeeds so a transient RTDB failure does not permanently drop redeliveries.
            const dedupeKey = await sha256SafeKey(
                'whd',
                `${lookup.connection.providerBotId}:${parsed.messageId}`,
            );
            await store.claimWebhookMessage(dedupeKey, {
                providerBotId: lookup.connection.providerBotId,
                messageId: parsed.messageId,
                connectionId,
                receivedAt: now,
            }).catch(() => false);

            return {
                status: 200,
                body: { ok: true, matched: true, codeSessionId: matchedSession.codeSessionId },
            };
        },
    };
}

export type LinkClaimService = ReturnType<typeof createLinkClaimService>;
