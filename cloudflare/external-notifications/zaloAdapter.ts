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

export interface ZaloDeliveryAdapter {
    isConfigured(): boolean;
    isDestinationAllowed(kind: ZaloSendKind, chatId: string): boolean;
    getMe(): Promise<ZaloGetMeResult>;
    sendMessage(input: ZaloSendInput): Promise<ZaloSendResult>;
}

export interface CreateZaloDeliveryAdapterOptions {
    readonly token?: string | null;
    readonly runtimeMode?: ExternalNotificationRuntimeMode;
    readonly allowlist?: PilotDestinationAllowlist;
    readonly fetchImpl?: typeof fetch;
    readonly apiBase?: string;
}

export function redactZaloToken(value: unknown, token: string | null | undefined): string {
    const raw = String(value ?? '');
    if (!token) return raw;
    return raw.split(token).join('<redacted>');
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

async function callBotApi(
    fetchImpl: typeof fetch,
    apiBase: string,
    token: string,
    method: 'getMe' | 'sendMessage',
    body: Record<string, unknown>,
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

    let response: Response;
    try {
        response = await fetchImpl(`${apiBase}/bot${token}/${method}`, {
            method: 'POST',
            redirect: 'manual',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
    } catch (error) {
        const rawMessage = error instanceof Error ? error.message : String(error);
        return {
            ok: false,
            errorCode: 'NETWORK_ERROR',
            message: `Zalo Bot ${method} request failed: ${redactZaloToken(rawMessage, token)}`,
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
                  ? redactZaloToken(payload.error_code, token).slice(0, 64)
                  : response.status;
        const detail = payload ? JSON.stringify(payload) : `HTTP ${response.status}`;
        return {
            ok: false,
            errorCode: rawCode,
            message: `Zalo Bot ${method} rejected (${rawCode}): ${redactZaloToken(detail, token)}`,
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
