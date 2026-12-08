/**
 * Zalo Bot API Delivery Adapter
 *
 * Calls `https://bot-api.zaloplatforms.com/bot<TOKEN>/sendMessage` and `getMe`.
 * - Always redacts bot token from all errors and logs.
 * - Always enforces deny-by-default pilot destination allowlist matching kind.
 * - Reports truthful API acceptance (`accepted` with `providerMessageId`) vs
 *   `failed` — never claiming recipient read or delivery proof.
 */

import {
    type ExternalNotificationRuntimeMode,
    type PilotDestinationAllowlist,
    isPilotDestinationAllowed,
    isValidProductionZaloChatId,
    validatePilotAllowlist,
} from './allowlist';
import type { ZaloTextStyleRun } from '../../src/services/externalNotifications/richText';

export const ZALO_BOT_API_BASE = 'https://bot-api.zaloplatforms.com';
export const ZALO_MAX_TEXT_LENGTH = 2000;

export type ZaloSendKind = 'zalo-user' | 'zalo-group';

export interface ZaloSendInput {
    readonly kind: ZaloSendKind;
    readonly chatId: string;
    readonly text: string;
    readonly textStyles?: readonly ZaloTextStyleRun[];
}

export type ZaloSendResult =
    | {
          readonly status: 'accepted';
          readonly providerMessageId?: string;
          readonly acceptedAt?: number;
      }
    | {
          readonly status: 'failed';
          readonly errorCode: string | number;
          readonly message: string;
      };

export interface ZaloGetMeResult {
    readonly ok: boolean;
    readonly bot?: Record<string, unknown>;
    readonly error?: string;
}

export interface ZaloWebhookInfo {
    readonly url?: string;
    readonly updatedAt?: number;
    readonly raw?: Record<string, unknown>;
}

export type ZaloWebhookInfoResult =
    | { readonly ok: true; readonly webhook: ZaloWebhookInfo }
    | { readonly ok: false; readonly errorCode: string | number; readonly error: string };

export interface ZaloSetWebhookInput {
    readonly url: string;
    readonly secretToken: string;
}

export type ZaloWebhookMutationResult =
    | { readonly ok: true; readonly raw?: Record<string, unknown> }
    | { readonly ok: false; readonly errorCode: string | number; readonly error: string };

export interface ZaloDeliveryAdapter {
    isConfigured(): boolean;
    isDestinationAllowed(kind: ZaloSendKind, chatId: string): boolean;
    getMe(): Promise<ZaloGetMeResult>;
    getWebhookInfo(): Promise<ZaloWebhookInfoResult>;
    setWebhook(input: ZaloSetWebhookInput): Promise<ZaloWebhookMutationResult>;
    deleteWebhook(): Promise<ZaloWebhookMutationResult>;
    sendMessage(input: ZaloSendInput): Promise<ZaloSendResult>;
}

export interface CreateZaloDeliveryAdapterOptions {
    readonly token?: string | null;
    readonly runtimeMode?: ExternalNotificationRuntimeMode;
    readonly allowlist?: PilotDestinationAllowlist;
    readonly fetchImpl?: typeof fetch;
    readonly apiBase?: string;
}

export function redactZaloSecrets(
    value: unknown,
    secrets: readonly (string | null | undefined)[],
): string {
    let out = String(value ?? '');
    for (const secret of secrets) {
        if (secret) {
            out = out.split(secret).join('<redacted>');
        }
    }
    return out;
}

export function redactZaloToken(value: unknown, token: string | null | undefined): string {
    return redactZaloSecrets(value, [token]);
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function validateHttpsWebhookUrl(rawUrl: string): string | null {
    const trimmed = String(rawUrl ?? '').trim();
    if (!trimmed || trimmed.length > 2048) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

type ZaloBotApiMethod = 'getMe' | 'getWebhookInfo' | 'setWebhook' | 'deleteWebhook' | 'sendMessage';

async function callBotApi(
    fetchImpl: typeof fetch,
    apiBase: string,
    token: string,
    method: ZaloBotApiMethod,
    body: Record<string, unknown>,
    extraSecrets: readonly (string | null | undefined)[] = [],
): Promise<
    | { readonly ok: true; readonly result: Record<string, unknown> | null }
    | { readonly ok: false; readonly errorCode: string | number; readonly message: string }
> {
    if (!token) {
        return {
            ok: false,
            errorCode: 'BOT_UNCONFIGURED',
            message: 'Zalo Bot token is not configured in this local worker.',
        };
    }

    const secrets = [token, ...extraSecrets];
    let response: Response;
    try {
        response = await fetchImpl(`${apiBase}/bot${token}/${method}`, {
            method: 'POST',
            redirect: 'manual',
            signal: method === 'setWebhook' ? AbortSignal.timeout(15_000) : undefined,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
    } catch (error) {
        const rawMessage = error instanceof Error ? error.message : String(error);
        return {
            ok: false,
            errorCode: 'NETWORK_ERROR',
            message: `Zalo Bot ${method} request failed: ${redactZaloSecrets(rawMessage, secrets)}`,
        };
    }

    let payload: Record<string, unknown> | null = null;
    try {
        payload = asRecord(await response.json());
    } catch {
        payload = null;
    }

    if (!response.ok || payload?.ok !== true) {
        const rawCode =
            typeof payload?.error_code === 'number'
                ? payload.error_code
                : typeof payload?.error_code === 'string'
                  ? redactZaloSecrets(payload.error_code, secrets).slice(0, 64)
                  : response.status;
        const detail = payload ? JSON.stringify(payload) : `HTTP ${response.status}`;
        return {
            ok: false,
            errorCode: rawCode,
            message: `Zalo Bot ${method} rejected (${rawCode}): ${redactZaloSecrets(detail, secrets)}`,
        };
    }

    return { ok: true, result: asRecord(payload.result) };
}

export function createZaloDeliveryAdapter(
    options: CreateZaloDeliveryAdapterOptions,
): ZaloDeliveryAdapter {
    const runtimeMode = options.runtimeMode ?? 'disposable-spare';
    const allowlist = runtimeMode === 'production'
        ? null
        : validatePilotAllowlist(options.allowlist as PilotDestinationAllowlist);
    const token = String(options.token ?? '').trim();
    const fetchImpl: typeof fetch =
        options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    const apiBase = (options.apiBase ?? ZALO_BOT_API_BASE).replace(/\/+$/, '');
    const isDestinationAllowed = (kind: ZaloSendKind, chatId: string) =>
        allowlist ? isPilotDestinationAllowed(kind, chatId, allowlist) : isValidProductionZaloChatId(chatId);

    return {
        isConfigured: () => Boolean(token),
        isDestinationAllowed,

        async getMe(): Promise<ZaloGetMeResult> {
            const res = await callBotApi(fetchImpl, apiBase, token, 'getMe', {});
            if (!res.ok) {
                return { ok: false, error: res.message };
            }
            return { ok: true, bot: res.result ?? undefined };
        },

        async getWebhookInfo(): Promise<ZaloWebhookInfoResult> {
            const res = await callBotApi(fetchImpl, apiBase, token, 'getWebhookInfo', {});
            if (!res.ok) {
                return { ok: false, errorCode: res.errorCode, error: res.message };
            }
            const rawUrl = typeof res.result?.url === 'string' ? res.result.url.trim() : '';
            const updatedAt =
                typeof res.result?.updated_at === 'number' && Number.isFinite(res.result.updated_at)
                    ? res.result.updated_at
                    : undefined;
            return {
                ok: true,
                webhook: {
                    url: rawUrl || undefined,
                    updatedAt,
                    raw: res.result ?? undefined,
                },
            };
        },

        async setWebhook(input: ZaloSetWebhookInput): Promise<ZaloWebhookMutationResult> {
            const normalizedUrl = validateHttpsWebhookUrl(input.url);
            if (!normalizedUrl) {
                return {
                    ok: false,
                    errorCode: 'INVALID_WEBHOOK_URL',
                    error: 'Webhook URL must be a valid https:// URL without embedded credentials.',
                };
            }
            const secretToken = String(input.secretToken ?? '').trim();
            if (secretToken.length < 8 || secretToken.length > 256) {
                return {
                    ok: false,
                    errorCode: 'INVALID_WEBHOOK_SECRET',
                    error: 'Webhook secret token must be 8-256 characters.',
                };
            }
            const res = await callBotApi(
                fetchImpl,
                apiBase,
                token,
                'setWebhook',
                { url: normalizedUrl, secret_token: secretToken },
                [secretToken],
            );
            if (!res.ok) {
                return { ok: false, errorCode: res.errorCode, error: res.message };
            }
            return { ok: true, raw: res.result ?? undefined };
        },

        async deleteWebhook(): Promise<ZaloWebhookMutationResult> {
            const res = await callBotApi(fetchImpl, apiBase, token, 'deleteWebhook', {});
            if (!res.ok) {
                return { ok: false, errorCode: res.errorCode, error: res.message };
            }
            return { ok: true, raw: res.result ?? undefined };
        },

        async sendMessage(input: ZaloSendInput): Promise<ZaloSendResult> {
            const chatId = String(input.chatId ?? '').trim();
            const text = String(input.text ?? '');

            if (!chatId) {
                return {
                    status: 'failed',
                    errorCode: 'INVALID_CHAT_ID',
                    message: 'Zalo chat ID is required.',
                };
            }
            if (text.length < 1 || text.length > ZALO_MAX_TEXT_LENGTH) {
                return {
                    status: 'failed',
                    errorCode: 'INVALID_TEXT_LENGTH',
                    message: `Zalo message text must be 1-${ZALO_MAX_TEXT_LENGTH} characters.`,
                };
            }
            if (!isDestinationAllowed(input.kind, chatId)) {
                return {
                    status: 'failed',
                    errorCode: 'ALLOWLIST_DENIED',
                    message: `Pilot destination denied by allowlist (${input.kind}).`,
                };
            }

            const body: Record<string, unknown> = { chat_id: chatId, text };
            if (input.textStyles && input.textStyles.length > 0) {
                body.text_styles = input.textStyles;
            }
            const res = await callBotApi(fetchImpl, apiBase, token, 'sendMessage', body);
            if (!res.ok) {
                return {
                    status: 'failed',
                    errorCode: res.errorCode,
                    message: res.message,
                };
            }

            const messageId =
                typeof res.result?.message_id === 'string' || typeof res.result?.message_id === 'number'
                    ? String(res.result.message_id)
                    : undefined;
            const acceptedAt =
                typeof res.result?.date === 'number' && Number.isFinite(res.result.date)
                    ? res.result.date
                    : undefined;

            return {
                status: 'accepted',
                providerMessageId: messageId,
                acceptedAt,
            };
        },
    };
}
