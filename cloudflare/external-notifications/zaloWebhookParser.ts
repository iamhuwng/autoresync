/**
 * Isolated Zalo Bot Webhook Payload Parser
 *
 * Keeps raw Zalo webhook callback JSON parsing in a single small module so
 * Gate 0 live-capture schema adjustments require editing only this file.
 *
 * Accepts ONLY human text events (`message.text.received`, `from.is_bot !== true`).
 * All non-text, bot-echo, or unsupported payloads return `{ kind: 'ignored' }`.
 */

export const MAX_ZALO_WEBHOOK_BODY_BYTES = 32 * 1024;

export type ZaloWebhookChatType = 'PRIVATE' | 'GROUP';

export interface ParsedZaloTextMessageEvent {
    readonly kind: 'text_message';
    readonly eventName: 'message.text.received';
    readonly messageId: string;
    readonly chatId: string;
    readonly chatType: ZaloWebhookChatType;
    readonly fromId: string;
    readonly fromDisplayName?: string;
    readonly text: string;
    readonly date?: number;
}

export type ParsedZaloWebhookEvent =
    | ParsedZaloTextMessageEvent
    | { readonly kind: 'ignored'; readonly reason: string }
    | { readonly kind: 'invalid_json' };

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function nonEmptyString(value: unknown): string | undefined {
    if (typeof value === 'string' && value.trim().length > 0) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return undefined;
}

function normalizeChatType(value: unknown): ZaloWebhookChatType | null {
    const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
    if (raw === 'PRIVATE') return 'PRIVATE';
    if (raw === 'GROUP') return 'GROUP';
    return null;
}

/**
 * Parse a raw Zalo Bot webhook JSON string (already verified for size & secret).
 */
export function parseZaloWebhookUpdate(rawBody: string): ParsedZaloWebhookEvent {
    let parsed: unknown;
    try {
        parsed = JSON.parse(rawBody);
    } catch {
        return { kind: 'invalid_json' };
    }

    const root = asRecord(parsed);
    if (!root) return { kind: 'invalid_json' };

    // Support both top-level `{ event_name, message }` and `{ result: { event_name, message } }` shapes.
    const envelope = asRecord(root.result) && !root.event_name ? asRecord(root.result)! : root;
    const eventName = nonEmptyString(envelope.event_name);
    if (eventName !== 'message.text.received') {
        return { kind: 'ignored', reason: 'unsupported_event' };
    }

    const message = asRecord(envelope.message);
    if (!message) {
        return { kind: 'ignored', reason: 'missing_message' };
    }

    const from = asRecord(message.from);
    if (!from) {
        return { kind: 'ignored', reason: 'missing_sender' };
    }
    if (from.is_bot === true) {
        return { kind: 'ignored', reason: 'bot_originated' };
    }

    const chat = asRecord(message.chat);
    if (!chat) {
        return { kind: 'ignored', reason: 'missing_chat' };
    }

    const chatId = nonEmptyString(chat.id);
    const chatType = normalizeChatType(chat.chat_type);
    const fromId = nonEmptyString(from.id);
    const messageId = nonEmptyString(message.message_id ?? message.msg_id);
    const text = typeof message.text === 'string' ? message.text : '';

    if (!chatId || !chatType || !fromId || !messageId || !text.trim()) {
        return { kind: 'ignored', reason: 'incomplete_text_message' };
    }

    const fromDisplayName = nonEmptyString(from.display_name ?? from.name)?.slice(0, 120);
    const date =
        typeof message.date === 'number' && Number.isFinite(message.date)
            ? message.date
            : undefined;

    return {
        kind: 'text_message',
        eventName: 'message.text.received',
        messageId,
        chatId,
        chatType,
        fromId,
        ...(fromDisplayName ? { fromDisplayName } : {}),
        text,
        ...(date !== undefined ? { date } : {}),
    };
}
