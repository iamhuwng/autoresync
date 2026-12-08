/**
 * Teacher BYO Zalo Bot Lifecycle Service
 *
 * Manages per-teacher Zalo Bot onboarding, health recheck, token rotation,
 * and revocation against the isolated `ZaloCredentialStore`.
 *
 * Invariants:
 * - Never returns raw `botToken`, `envelope`, or `webhookSecret` to callers.
 * - Reserves `providerBotId` atomically before registering any webhook.
 * - Inspects `getWebhookInfo()` before `setWebhook()` and refuses to overwrite
 *   any foreign webhook URL (`409 FOREIGN_WEBHOOK_CONFIGURED`).
 * - Verifies webhook readback before activating; rolls back cleanly on failure.
 * - Revokes locally before calling `deleteWebhook()` only when the registered
 *   URL still belongs to this connection.
 */

import { ROUTES } from '../../src/constants/routes';
import type { ExternalNotificationRuntimeMode, PilotDestinationAllowlist } from './allowlist';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import { defaultGenerateId, isSuperAdmin } from './serviceHelpers';
import type { AuthenticatedCaller, ExternalNotificationStore } from './storeTypes';
import { createZaloDeliveryAdapter, type ZaloDeliveryAdapter } from './zaloAdapter';
import {
    generateWebhookSecret,
    hashWebhookSecret,
    MAX_BOT_CONNECTIONS_PER_TEACHER,
    type StoredTeacherBotConnection,
    type TeacherBotHealth,
    type TeacherBotLifecycleState,
    type TeacherBotOwnerRecord,
    type TeacherBotWebhookState,
    type ZaloCredentialStore,
} from './zaloCredentialStore';

export interface SanitizedTeacherBotStatus {
    readonly connectionId: string;
    readonly teacherId: string;
    readonly providerBotId: string;
    readonly botDisplayName: string;
    readonly botUsername?: string;
    readonly botLink?: string;
    readonly accountType?: string;
    readonly state: TeacherBotLifecycleState;
    readonly webhookState: TeacherBotWebhookState;
    readonly health: TeacherBotHealth;
    readonly createdAt: number;
    readonly updatedAt: number;
    readonly checkedAt: number;
    readonly lastSuccessfulAt?: number;
    readonly revokedAt?: number;
    readonly revokedBy?: string;
    readonly webhookCleanupError?: string;
}

export interface ConnectTeacherBotInput {
    readonly botToken: string;
    readonly botLink?: string;
}

export interface RotateTeacherBotTokenInput {
    readonly botToken: string;
}

export interface TeacherBotServiceDeps {
    readonly store: ExternalNotificationStore;
    readonly credentialStore: ZaloCredentialStore;
    readonly webhookBaseUrl: string;
    readonly runtimeMode?: ExternalNotificationRuntimeMode;
    readonly allowlist?: PilotDestinationAllowlist;
    readonly fetchImpl?: typeof fetch;
    readonly zaloApiBase?: string;
    readonly nowFn?: () => number;
    readonly genId?: (prefix: string) => string;
}

export interface ActiveTeacherBotRuntime {
    readonly connectionId: string;
    readonly teacherId: string;
    readonly providerBotId: string;
    readonly botDisplayName: string;
    readonly botLink?: string;
    readonly adapter: ZaloDeliveryAdapter;
}

export interface WebhookBotLookup {
    readonly connection: Extract<StoredTeacherBotConnection, { state: 'pending_webhook' | 'active' }>;
    readonly openAdapter: () => Promise<ZaloDeliveryAdapter>;
}

const PROVIDER_BOT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/u;
const ROTATION_LEASE_MS = 60_000;

export function sanitizeTeacherBotConnection(
    record: StoredTeacherBotConnection,
): SanitizedTeacherBotStatus {
    return {
        connectionId: record.connectionId,
        teacherId: record.teacherId,
        providerBotId: record.providerBotId,
        botDisplayName: record.botDisplayName,
        ...(record.botUsername ? { botUsername: record.botUsername } : {}),
        ...(record.botLink ? { botLink: record.botLink } : {}),
        ...(record.accountType ? { accountType: record.accountType } : {}),
        state: record.state,
        webhookState: record.webhookState,
        health: record.health,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        checkedAt: record.checkedAt,
        ...(record.lastSuccessfulAt !== undefined ? { lastSuccessfulAt: record.lastSuccessfulAt } : {}),
        ...(record.revokedAt !== undefined ? { revokedAt: record.revokedAt } : {}),
        ...(record.revokedBy ? { revokedBy: record.revokedBy } : {}),
        ...(record.webhookCleanupError ? { webhookCleanupError: record.webhookCleanupError } : {}),
    };
}

function normalizeBotToken(raw: unknown): string {
    const token = typeof raw === 'string' ? raw.trim() : '';
    if (token.length < 16 || token.length > 512) {
        throw new ServiceHttpError(400, 'INVALID_BOT_TOKEN', 'Zalo Bot token must be 16-512 characters.');
    }
    return token;
}

function normalizeOptionalBotLink(raw: unknown): string | undefined {
    if (raw === undefined || raw === null || raw === '') return undefined;
    if (typeof raw !== 'string') {
        throw new ServiceHttpError(400, 'INVALID_BOT_LINK', 'Bot link must be a valid https:// URL.');
    }
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (trimmed.length > 512) {
        throw new ServiceHttpError(400, 'INVALID_BOT_LINK', 'Bot link must be 512 characters or fewer.');
    }
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
            throw new Error('Invalid protocol');
        }
        return parsed.toString();
    } catch {
        throw new ServiceHttpError(400, 'INVALID_BOT_LINK', 'Bot link must be a valid https:// URL.');
    }
}

function buildWebhookUrl(baseUrl: string, connectionId: string): string {
    const normalized = String(baseUrl ?? '').trim().replace(/\/+$/u, '');
    try {
        const parsed = new URL(`${normalized}/zalo/webhook/${encodeURIComponent(connectionId)}`);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
            throw new Error('Non-HTTPS webhook base URL');
        }
        return parsed.toString();
    } catch {
        throw new ServiceHttpError(500, 'WEBHOOK_BASE_URL_INVALID', 'Webhook base URL is not configured as HTTPS.');
    }
}

function extractBotIdentity(bot: Record<string, unknown> | undefined): {
    readonly providerBotId: string;
    readonly botDisplayName: string;
    readonly botUsername?: string;
    readonly accountType?: string;
} {
    const rawId = bot?.id ?? bot?.bot_id;
    const providerBotId = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : '';
    if (!providerBotId || !PROVIDER_BOT_ID_RE.test(providerBotId)) {
        throw new ServiceHttpError(400, 'INVALID_BOT_TOKEN', 'Zalo Bot getMe response did not include a valid bot id.');
    }
    const displayCandidate = bot?.display_name ?? bot?.account_name ?? bot?.name ?? bot?.bot_name;
    const botDisplayName =
        typeof displayCandidate === 'string' && displayCandidate.trim()
            ? displayCandidate.trim().slice(0, 120)
            : `Zalo Bot ${providerBotId.slice(0, 12)}`;
    const botUsername =
        typeof bot?.username === 'string' && bot.username.trim() ? bot.username.trim().slice(0, 120) : undefined;
    const accountType =
        typeof bot?.account_type === 'string' && bot.account_type.trim()
            ? bot.account_type.trim().slice(0, 64)
            : undefined;
    return { providerBotId, botDisplayName, botUsername, accountType };
}

function assertWebhookProbeAccepted(raw: Record<string, unknown> | undefined): void {
    const verification = raw?.verification;
    if (verification && typeof verification === 'object' && 'ok' in verification && verification.ok === false) {
        throw new ServiceHttpError(502, 'WEBHOOK_VERIFICATION_FAILED', 'Zalo Bot webhook endpoint probe failed during registration.');
    }
}

function pruneRevokedConnections(
    existing: Readonly<Record<string, StoredTeacherBotConnection>> | undefined,
    keepLimit: number,
): Record<string, StoredTeacherBotConnection> {
    const entries = Object.entries(existing ?? {});
    if (entries.length < keepLimit) return { ...(existing ?? {}) };
    const retained = entries.filter(([, rec]) => rec.state !== 'revoked' || rec.disconnectCleanup);
    const revoked = entries
        .filter(([, rec]) => rec.state === 'revoked' && !rec.disconnectCleanup)
        .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
        .slice(0, Math.max(0, keepLimit - retained.length - 1));
    return Object.fromEntries([...retained, ...revoked]);
}

export function createTeacherBotService(deps: TeacherBotServiceDeps) {
    const { store, credentialStore, webhookBaseUrl } = deps;
    const nowFn = deps.nowFn ?? Date.now;
    const genId = deps.genId ?? defaultGenerateId;

    const createAdapter = (token: string): ZaloDeliveryAdapter =>
        createZaloDeliveryAdapter({
            token,
            runtimeMode: deps.runtimeMode ?? 'production',
            allowlist: deps.allowlist,
            fetchImpl: deps.fetchImpl,
            apiBase: deps.zaloApiBase,
        });

    async function assertNotRestoring(): Promise<void> {
        if (await store.isRestoreInProgress()) {
            throw new ServiceHttpError(
                503,
                'RESTORE_IN_PROGRESS',
                'Teacher Zalo Bot operations are paused during database restore.',
            );
        }
    }

    async function markPendingRevoked(
        teacherId: string,
        connectionId: string,
        providerBotId: string,
        now: number,
        errorMessage?: string,
    ): Promise<void> {
        try {
            const snap = await credentialStore.readOwner(teacherId);
            const existing = snap.value.connections?.[connectionId];
            if (existing && existing.state !== 'revoked') {
                const { envelope: _removed, webhookSecretHash: _removedHash, pendingRotation: _removedRotation, ...rest } = existing;
                const revoked: StoredTeacherBotConnection = {
                    ...rest,
                    state: 'revoked',
                    webhookState: 'error',
                    health: 'webhook_error',
                    updatedAt: now,
                    revokedAt: now,
                    revokedBy: teacherId,
                    ...(errorMessage ? { webhookCleanupError: errorMessage } : {}),
                };
                const next: TeacherBotOwnerRecord = {
                    generation: snap.value.generation + 1,
                    ...(snap.value.activeConnectionId && snap.value.activeConnectionId !== connectionId
                        ? { activeConnectionId: snap.value.activeConnectionId }
                        : {}),
                    connections: { ...(snap.value.connections ?? {}), [connectionId]: revoked },
                };
                await credentialStore.replaceOwner(teacherId, snap, next);
            }
            await credentialStore.writeConnectionIndex({
                connectionId,
                teacherId,
                providerBotId,
                state: 'revoked',
                updatedAt: now,
            });
        } catch {
            // Best-effort rollback; claim release still runs below.
        } finally {
            await credentialStore.releaseBotIdClaim(providerBotId, connectionId).catch(() => false);
        }
    }

    async function getActiveTeacherBotMetadata(teacherIdRaw: string): Promise<SanitizedTeacherBotStatus | null> {
        const teacherId = assertSafeId(teacherIdRaw, 'teacherId');
        const snap = await credentialStore.readOwner(teacherId);
        const activeId = snap.value.activeConnectionId;
        if (!activeId) return null;
        const conn = snap.value.connections?.[activeId];
        if (!conn || conn.state !== 'active') return null;
        return sanitizeTeacherBotConnection(conn);
    }

    async function getActiveTeacherBotAdapter(
        teacherIdRaw: string,
        expectedConnectionId?: string,
    ): Promise<ActiveTeacherBotRuntime | null> {
        const teacherId = assertSafeId(teacherIdRaw, 'teacherId');
        const snap = await credentialStore.readOwner(teacherId);
        const activeId = snap.value.activeConnectionId;
        if (!activeId) {
            if (expectedConnectionId) {
                throw new ServiceHttpError(
                    409,
                    'BOT_CONNECTION_CHANGED',
                    'The teacher Zalo Bot was disconnected since this delivery run was created.',
                );
            }
            return null;
        }
        if (expectedConnectionId && activeId !== expectedConnectionId) {
            throw new ServiceHttpError(
                409,
                'BOT_CONNECTION_CHANGED',
                'The teacher Zalo Bot changed since this delivery run was created.',
            );
        }
        const conn = snap.value.connections?.[activeId];
        if (!conn || conn.state !== 'active') return null;
        const token = await credentialStore.openBotToken({
            teacherId,
            connectionId: conn.connectionId,
            providerBotId: conn.providerBotId,
            envelope: conn.envelope,
        });
        return {
            connectionId: conn.connectionId,
            teacherId,
            providerBotId: conn.providerBotId,
            botDisplayName: conn.botDisplayName,
            botLink: conn.botLink,
            adapter: createAdapter(token),
        };
    }

    async function getActiveBotByConnectionId(connectionIdRaw: string): Promise<WebhookBotLookup | null> {
        const connectionId = assertSafeId(connectionIdRaw, 'connectionId');
        const index = await credentialStore.readConnectionIndex(connectionId);
        if (!index || (index.state !== 'active' && index.state !== 'pending_webhook')) return null;
        const snap = await credentialStore.readOwner(index.teacherId);
        const conn = snap.value.connections?.[connectionId];
        if (!conn || conn.state === 'revoked') return null;
        if (conn.state === 'active' && snap.value.activeConnectionId !== connectionId) {
            return null;
        }
        return {
            connection: conn,
            openAdapter: async () => {
                const token = await credentialStore.openBotToken({
                    teacherId: conn.teacherId,
                    connectionId: conn.connectionId,
                    providerBotId: conn.providerBotId,
                    envelope: conn.envelope,
                });
                return createAdapter(token);
            },
        };
    }

    return {
        getActiveTeacherBotMetadata,
        getActiveTeacherBotAdapter,
        getActiveBotByConnectionId,

        async getTeacherBotStatus(
            caller: AuthenticatedCaller,
            targetTeacherId?: string,
        ): Promise<SanitizedTeacherBotStatus | null> {
            const teacherId = assertSafeId(targetTeacherId ?? caller.uid, 'teacherId');
            if (teacherId !== caller.uid && !isSuperAdmin(caller)) {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'Cannot read another teacher Zalo Bot status.');
            }
            const snap = await credentialStore.readOwner(teacherId);
            const activeId = snap.value.activeConnectionId;
            if (activeId && snap.value.connections?.[activeId]) {
                return sanitizeTeacherBotConnection(snap.value.connections[activeId]);
            }
            const all = Object.values(snap.value.connections ?? {});
            if (all.length === 0) return null;
            const latest = all.sort((a, b) => b.updatedAt - a.updatedAt)[0];
            return sanitizeTeacherBotConnection(latest);
        },

        async connectTeacherBot(
            caller: AuthenticatedCaller,
            input: ConnectTeacherBotInput,
        ): Promise<SanitizedTeacherBotStatus> {
            if (caller.role !== 'teacher') {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'Only teachers may connect their own Zalo Bot.');
            }
            await assertNotRestoring();

            const teacherId = assertSafeId(caller.uid, 'teacherId');
            const botToken = normalizeBotToken(input.botToken);
            const botLink = normalizeOptionalBotLink(input.botLink);
            const adapter = createAdapter(botToken);
            const now = nowFn();

            const me = await adapter.getMe();
            if (!me.ok) {
                throw new ServiceHttpError(400, 'INVALID_BOT_TOKEN', me.error || 'Zalo Bot token validation failed.');
            }
            const identity = extractBotIdentity(me.bot);

            const ownerSnap = await credentialStore.readOwner(teacherId);
            if (ownerSnap.value.activeConnectionId) {
                throw new ServiceHttpError(
                    409,
                    'BOT_ALREADY_CONNECTED',
                    'Disconnect your current Zalo Bot before connecting a new one.',
                );
            }

            const baseConnections = pruneRevokedConnections(
                ownerSnap.value.connections,
                MAX_BOT_CONNECTIONS_PER_TEACHER,
            );
            if (Object.keys(baseConnections).length >= MAX_BOT_CONNECTIONS_PER_TEACHER) {
                throw new ServiceHttpError(409, 'BOT_CLEANUP_REQUIRED', 'Retry Zalo Bot disconnect to finish pending cleanup.');
            }
            const connectionId = genId('zbot');
            const webhookUrl = buildWebhookUrl(webhookBaseUrl, connectionId);

            const reserved = await credentialStore.reserveBotId({
                providerBotId: identity.providerBotId,
                teacherId,
                connectionId,
                reservedAt: now,
            });
            if (!reserved) {
                throw new ServiceHttpError(
                    409,
                    'BOT_ALREADY_CLAIMED',
                    'This Zalo Bot is already connected by another teacher.',
                );
            }

            let pendingPersisted = false;
            let webhookRegistered = false;
            try {
                const existingWebhook = await adapter.getWebhookInfo();
                if (!existingWebhook.ok) {
                    throw new ServiceHttpError(
                        502,
                        'WEBHOOK_CHECK_FAILED',
                        existingWebhook.error || 'Could not inspect existing Zalo webhook configuration.',
                    );
                }
                if (existingWebhook.webhook.url && existingWebhook.webhook.url !== webhookUrl) {
                    throw new ServiceHttpError(
                        409,
                        'FOREIGN_WEBHOOK_CONFIGURED',
                        'This Zalo Bot already has a different webhook configured. Remove it before connecting.',
                    );
                }

                const webhookSecret = generateWebhookSecret();
                const webhookSecretHash = await hashWebhookSecret(webhookSecret, {
                    connectionId,
                    providerBotId: identity.providerBotId,
                });
                const envelope = await credentialStore.sealBotToken({
                    teacherId,
                    connectionId,
                    providerBotId: identity.providerBotId,
                    botToken,
                });

                const pendingRecord: StoredTeacherBotConnection = {
                    connectionId,
                    teacherId,
                    providerBotId: identity.providerBotId,
                    botDisplayName: identity.botDisplayName,
                    ...(identity.botUsername ? { botUsername: identity.botUsername } : {}),
                    ...(botLink ? { botLink } : {}),
                    ...(identity.accountType ? { accountType: identity.accountType } : {}),
                    webhookUrl,
                    webhookState: 'unregistered',
                    webhookSecretHash,
                    health: 'healthy',
                    state: 'pending_webhook',
                    envelope,
                    createdAt: now,
                    updatedAt: now,
                    checkedAt: now,
                };
                await credentialStore.replaceOwner(teacherId, ownerSnap, {
                    generation: ownerSnap.value.generation + 1,
                    connections: { ...baseConnections, [connectionId]: pendingRecord },
                });
                await credentialStore.writeConnectionIndex({
                    connectionId,
                    teacherId,
                    providerBotId: identity.providerBotId,
                    state: 'pending_webhook',
                    updatedAt: now,
                });
                pendingPersisted = true;

                const setRes = await adapter.setWebhook({ url: webhookUrl, secretToken: webhookSecret });
                if (!setRes.ok) {
                    throw new ServiceHttpError(
                        502,
                        'WEBHOOK_REGISTRATION_FAILED',
                        setRes.error || 'Failed to register Zalo Bot webhook.',
                    );
                }
                webhookRegistered = true;

                assertWebhookProbeAccepted(setRes.raw);

                const readback = await adapter.getWebhookInfo();
                if (!readback.ok || readback.webhook.url !== webhookUrl) {
                    throw new ServiceHttpError(
                        502,
                        'WEBHOOK_VERIFICATION_FAILED',
                        'Zalo Bot webhook readback did not match the registered webhook URL.',
                    );
                }

                const activateSnap = await credentialStore.readOwner(teacherId);
                const activeRecord: StoredTeacherBotConnection = {
                    ...pendingRecord,
                    state: 'active',
                    webhookState: 'verified',
                    health: 'healthy',
                    updatedAt: now,
                    checkedAt: now,
                    lastSuccessfulAt: now,
                };
                await credentialStore.replaceOwner(teacherId, activateSnap, {
                    generation: activateSnap.value.generation + 1,
                    activeConnectionId: connectionId,
                    connections: { ...(activateSnap.value.connections ?? {}), [connectionId]: activeRecord },
                });
                await credentialStore.writeConnectionIndex({
                    connectionId,
                    teacherId,
                    providerBotId: identity.providerBotId,
                    state: 'active',
                    updatedAt: now,
                });

                const auditId = genId('audit');
                await store.appendAudit(auditId, {
                    auditId,
                    action: 'teacher_bot_connected',
                    actorUid: caller.uid,
                    actorRole: caller.role,
                    targetType: 'teacher_bot',
                    targetId: connectionId,
                    ownerTeacherId: teacherId,
                    details: { providerBotId: identity.providerBotId, botDisplayName: identity.botDisplayName },
                    createdAt: now,
                });

                return sanitizeTeacherBotConnection(activeRecord);
            } catch (error) {
                if (webhookRegistered) {
                    // Best-effort cleanup of the webhook we just registered so retry does not hit FOREIGN_WEBHOOK_CONFIGURED.
                    await adapter.deleteWebhook().catch(() => undefined);
                }
                if (pendingPersisted) {
                    await markPendingRevoked(teacherId, connectionId, identity.providerBotId, now);
                } else {
                    await credentialStore.releaseBotIdClaim(identity.providerBotId, connectionId).catch(() => false);
                }
                throw error;
            }
        },

        async recheckTeacherBot(caller: AuthenticatedCaller): Promise<SanitizedTeacherBotStatus> {
            if (caller.role !== 'teacher') {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'Only teachers may recheck their own Zalo Bot.');
            }
            const teacherId = assertSafeId(caller.uid, 'teacherId');
            const snap = await credentialStore.readOwner(teacherId);
            const activeId = snap.value.activeConnectionId;
            const existing = activeId ? snap.value.connections?.[activeId] : undefined;
            if (!existing || existing.state !== 'active') {
                throw new ServiceHttpError(404, 'TEACHER_BOT_NOT_CONNECTED', 'No active Zalo Bot is connected.');
            }

            if (existing.pendingRotation) {
                return sanitizeTeacherBotConnection(existing);
            }

            const now = nowFn();
            const token = await credentialStore.openBotToken({
                teacherId,
                connectionId: existing.connectionId,
                providerBotId: existing.providerBotId,
                envelope: existing.envelope,
            });
            const adapter = createAdapter(token);
            const [me, webhookInfo] = await Promise.all([adapter.getMe(), adapter.getWebhookInfo()]);

            const expectedUrl = existing.webhookUrl ?? buildWebhookUrl(webhookBaseUrl, existing.connectionId);
            const meOk = me.ok && String(me.bot?.id ?? me.bot?.bot_id ?? '').trim() === existing.providerBotId;
            const webhookOk = webhookInfo.ok && webhookInfo.webhook.url === expectedUrl;

            const health: TeacherBotHealth = !meOk
                ? 'invalid_token'
                : !webhookOk
                  ? 'webhook_error'
                  : 'healthy';
            const webhookState: TeacherBotWebhookState = webhookOk ? 'verified' : 'error';

            const updated: StoredTeacherBotConnection = {
                ...existing,
                health,
                webhookState,
                checkedAt: now,
                updatedAt: now,
                ...(meOk && webhookOk ? { lastSuccessfulAt: now } : {}),
            };
            await credentialStore.replaceOwner(teacherId, snap, {
                generation: snap.value.generation + 1,
                activeConnectionId: existing.connectionId,
                connections: { ...(snap.value.connections ?? {}), [existing.connectionId]: updated },
            });
            return sanitizeTeacherBotConnection(updated);
        },

        async rotateTeacherBotToken(
            caller: AuthenticatedCaller,
            input: RotateTeacherBotTokenInput,
        ): Promise<SanitizedTeacherBotStatus> {
            if (caller.role !== 'teacher') {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'Only teachers may rotate their own Zalo Bot token.');
            }
            await assertNotRestoring();

            const teacherId = assertSafeId(caller.uid, 'teacherId');
            const botToken = normalizeBotToken(input.botToken);
            const snap = await credentialStore.readOwner(teacherId);
            const activeId = snap.value.activeConnectionId;
            const existing = activeId ? snap.value.connections?.[activeId] : undefined;
            if (!existing || existing.state !== 'active') {
                throw new ServiceHttpError(404, 'TEACHER_BOT_NOT_CONNECTED', 'No active Zalo Bot is connected.');
            }

            const now = nowFn();
            if ((existing.pendingRotation?.inFlightUntil ?? 0) > now) {
                throw new ServiceHttpError(409, 'BOT_ROTATION_IN_PROGRESS', 'A Zalo Bot token rotation is already in progress.');
            }
            const adapter = createAdapter(botToken);
            const me = await adapter.getMe();
            if (!me.ok) {
                throw new ServiceHttpError(400, 'INVALID_BOT_TOKEN', me.error || 'Zalo Bot token validation failed.');
            }
            const identity = extractBotIdentity(me.bot);
            if (identity.providerBotId !== existing.providerBotId) {
                throw new ServiceHttpError(
                    409,
                    'BOT_IDENTITY_MISMATCH',
                    'The new token belongs to a different Zalo Bot. Disconnect the current bot before connecting a new one.',
                );
            }

            const webhookUrl = existing.webhookUrl ?? buildWebhookUrl(webhookBaseUrl, existing.connectionId);
            const existingWebhook = await adapter.getWebhookInfo();
            if (!existingWebhook.ok) {
                throw new ServiceHttpError(
                    502,
                    'WEBHOOK_CHECK_FAILED',
                    existingWebhook.error || 'Could not inspect existing Zalo webhook configuration.',
                );
            }
            if (existingWebhook.webhook.url && existingWebhook.webhook.url !== webhookUrl) {
                throw new ServiceHttpError(
                    409,
                    'FOREIGN_WEBHOOK_CONFIGURED',
                    'This Zalo Bot currently points to a different webhook URL. Remove it before rotating the token.',
                );
            }

            const webhookSecret = generateWebhookSecret();
            const webhookSecretHash = await hashWebhookSecret(webhookSecret, {
                connectionId: existing.connectionId,
                providerBotId: existing.providerBotId,
            });
            const envelope = await credentialStore.sealBotToken({
                teacherId,
                connectionId: existing.connectionId,
                providerBotId: existing.providerBotId,
                botToken,
            });

            const staged: StoredTeacherBotConnection = {
                ...existing,
                pendingRotation: { envelope, webhookSecretHash, inFlightUntil: nowFn() + ROTATION_LEASE_MS },
                webhookState: 'error',
                health: existing.health === 'invalid_token' ? 'invalid_token' : 'webhook_error',
                updatedAt: now,
            };
            await credentialStore.replaceOwner(teacherId, snap, {
                generation: snap.value.generation + 1,
                activeConnectionId: existing.connectionId,
                connections: { ...(snap.value.connections ?? {}), [existing.connectionId]: staged },
            });

            const updatePendingRotation = async (promote: boolean) => {
                const latest = await credentialStore.readOwner(teacherId);
                const current = latest.value.connections?.[existing.connectionId];
                if (
                    current?.state !== 'active' ||
                    current.pendingRotation?.webhookSecretHash !== webhookSecretHash
                ) {
                    throw new ServiceHttpError(409, 'BOT_CONNECTION_CHANGED', 'The bot connection changed during rotation.');
                }
                const { pendingRotation, ...base } = current;
                const checkedAt = nowFn();
                const updated: StoredTeacherBotConnection = promote
                    ? {
                          ...base,
                          botDisplayName: identity.botDisplayName,
                          ...(identity.botUsername ? { botUsername: identity.botUsername } : {}),
                          ...(identity.accountType ? { accountType: identity.accountType } : {}),
                          envelope,
                          webhookUrl,
                          webhookSecretHash,
                          webhookState: 'verified',
                          health: 'healthy',
                          updatedAt: checkedAt,
                          checkedAt,
                          lastSuccessfulAt: checkedAt,
                      }
                    : { ...base, pendingRotation: { envelope: pendingRotation.envelope, webhookSecretHash } };
                await credentialStore.replaceOwner(teacherId, latest, {
                    generation: latest.value.generation + 1,
                    activeConnectionId: existing.connectionId,
                    connections: { ...(latest.value.connections ?? {}), [existing.connectionId]: updated },
                });
                return updated;
            };

            let updated: StoredTeacherBotConnection;
            try {
                const setRes = await adapter.setWebhook({ url: webhookUrl, secretToken: webhookSecret });
                if (!setRes.ok) {
                    throw new ServiceHttpError(
                        502,
                        'WEBHOOK_REGISTRATION_FAILED',
                        setRes.error || 'Failed to re-register Zalo Bot webhook after token rotation.',
                    );
                }
                assertWebhookProbeAccepted(setRes.raw);
                const readback = await adapter.getWebhookInfo();
                if (!readback.ok || readback.webhook.url !== webhookUrl) {
                    throw new ServiceHttpError(
                        502,
                        'WEBHOOK_VERIFICATION_FAILED',
                        'Zalo Bot webhook readback failed after token rotation.',
                    );
                }
                updated = await updatePendingRotation(true);
            } catch (error) {
                await updatePendingRotation(false).catch(() => undefined);
                throw error;
            }

            const auditId = genId('audit');
            await store.appendAudit(auditId, {
                auditId,
                action: 'teacher_bot_token_rotated',
                actorUid: caller.uid,
                actorRole: caller.role,
                targetType: 'teacher_bot',
                targetId: existing.connectionId,
                ownerTeacherId: teacherId,
                details: { providerBotId: existing.providerBotId },
                createdAt: now,
            });

            return sanitizeTeacherBotConnection(updated);
        },

        async disconnectTeacherBot(
            caller: AuthenticatedCaller,
            targetTeacherId?: string,
        ): Promise<SanitizedTeacherBotStatus> {
            const teacherId = assertSafeId(targetTeacherId ?? caller.uid, 'teacherId');
            const isAdminRevoke = isSuperAdmin(caller) && teacherId !== caller.uid;
            if (teacherId !== caller.uid && !isSuperAdmin(caller)) {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'Cannot disconnect another teacher Zalo Bot.');
            }
            await assertNotRestoring();

            const snap = await credentialStore.readOwner(teacherId);
            const activeId = snap.value.activeConnectionId;
            const existing = activeId ? snap.value.connections?.[activeId] : undefined;
            let localRevoked = Object.values(snap.value.connections ?? {})
                .find((conn) => conn.state === 'revoked' && conn.disconnectCleanup);
            const now = nowFn();

            if (existing?.state === 'active') {
                const { envelope, webhookSecretHash: _removedHash, pendingRotation, ...meta } = existing;
                localRevoked = {
                    ...meta,
                    state: 'revoked',
                    webhookState: 'unregistered',
                    health: 'unavailable',
                    updatedAt: now,
                    revokedAt: now,
                    revokedBy: caller.uid,
                    disconnectCleanup: { pending: true, envelope: pendingRotation?.envelope ?? envelope },
                };
                await credentialStore.replaceOwner(teacherId, snap, {
                    generation: snap.value.generation + 1,
                    connections: { ...(snap.value.connections ?? {}), [existing.connectionId]: localRevoked },
                });
            }
            if (localRevoked?.state !== 'revoked') {
                throw new ServiceHttpError(404, 'TEACHER_BOT_NOT_CONNECTED', 'No active Zalo Bot is connected.');
            }

            const { connectionId, providerBotId } = localRevoked;
            let cleanupFailed = false;
            let cleanupEnvelope = localRevoked.disconnectCleanup?.envelope;
            let { webhookState, webhookCleanupError } = localRevoked;
            try {
                await credentialStore.writeConnectionIndex({
                    connectionId, teacherId, providerBotId, state: 'revoked', updatedAt: now,
                });
            } catch {
                cleanupFailed = true;
            }

            try {
                if (cleanupEnvelope) {
                    const plainToken = await credentialStore.openBotToken({
                        teacherId, connectionId, providerBotId, envelope: cleanupEnvelope,
                    }).catch(() => null);
                    if (!plainToken) {
                        webhookCleanupError = 'Bot token could not be decrypted for remote webhook cleanup.';
                    } else {
                        const expectedUrl = localRevoked.webhookUrl ?? buildWebhookUrl(webhookBaseUrl, connectionId);
                        const adapter = createAdapter(plainToken);
                        const info = await adapter.getWebhookInfo();
                        if (!info.ok) {
                            webhookCleanupError = info.error;
                        } else if (info.webhook.url === expectedUrl) {
                            const result = await adapter.deleteWebhook();
                            webhookCleanupError = result.ok ? undefined : result.error;
                        } else {
                            webhookCleanupError = undefined;
                        }
                        if (webhookCleanupError === undefined) cleanupEnvelope = undefined;
                    }
                    webhookState = webhookCleanupError === undefined ? 'deleted' : 'error';
                }
            } catch {
                webhookState = 'error';
                webhookCleanupError = 'Could not finish remote Zalo webhook cleanup.';
            } finally {
                try {
                    await credentialStore.releaseBotIdClaim(providerBotId, connectionId);
                } catch {
                    cleanupFailed = true;
                }
            }

            const {
                disconnectCleanup: _removedCleanup,
                webhookCleanupError: _removedError,
                ...revokedMeta
            } = localRevoked;
            const finalRevoked: StoredTeacherBotConnection = {
                ...revokedMeta,
                webhookState,
                ...(webhookCleanupError ? { webhookCleanupError } : {}),
                ...(cleanupFailed || cleanupEnvelope
                    ? { disconnectCleanup: { pending: true, ...(cleanupEnvelope ? { envelope: cleanupEnvelope } : {}) } }
                    : {}),
            };
            const postSnap = await credentialStore.readOwner(teacherId);
            await credentialStore.replaceOwner(teacherId, postSnap, {
                ...postSnap.value,
                generation: postSnap.value.generation + 1,
                connections: { ...(postSnap.value.connections ?? {}), [connectionId]: finalRevoked },
            });
            if (cleanupFailed) {
                throw new ServiceHttpError(503, 'BOT_DISCONNECT_INCOMPLETE', 'The bot was revoked. Retry disconnect to finish cleanup.');
            }

            const auditId = genId('audit');
            await store.appendAudit(auditId, {
                auditId,
                action: isAdminRevoke ? 'admin_teacher_bot_revoked' : 'teacher_bot_disconnected',
                actorUid: caller.uid,
                actorRole: caller.role,
                targetType: 'teacher_bot',
                targetId: connectionId,
                ownerTeacherId: teacherId,
                details: {
                    providerBotId,
                    webhookState,
                    ...(webhookCleanupError ? { webhookCleanupError } : {}),
                },
                createdAt: now,
            });

            if (isAdminRevoke && store.writeTeacherBellNotification) {
                await store.writeTeacherBellNotification(teacherId, auditId, {
                    id: auditId,
                    type: 'warning',
                    title: 'Zalo Bot disconnected by administrator',
                    message: `An administrator disconnected your Zalo Bot (${localRevoked.botDisplayName}).`,
                    read: false,
                    createdAt: now,
                    link: ROUTES.PROFILE,
                }).catch(() => undefined);
            }

            return sanitizeTeacherBotConnection(finalRevoked);
        },
    };
}

export type TeacherBotService = ReturnType<typeof createTeacherBotService>;
