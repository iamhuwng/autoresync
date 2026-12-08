/**
 * Cryptographic One-Time Link Codes & Webhook Claim Rate-Limiting
 *
 * - 12-character Crockford Base32 codes (`HT-XXXX-XXXX-XXXX`, 60 bits entropy)
 *   generated from `crypto.getRandomValues` without modulo bias (`byte & 0x1f`).
 * - 5-minute TTL, 1 active code per target.
 * - Domain-separated SHA-256 code digest so plaintext codes do not need to be
 *   retained in logs or indexes.
 * - Per-bot and per-sender sliding-window rate-limit evaluation (never locking
 *   out a valid code via third-party spam).
 */

const textEncoder = new TextEncoder();

/** Crockford Base32 alphabet (32 unambiguous characters: excludes I, L, O, U). */
export const LINK_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const LINK_CODE_PREFIX = 'HT';
export const LINK_CODE_BODY_LENGTH = 12;
export const LINK_CODE_TTL_MS = 5 * 60 * 1000;

export type LinkTargetType = 'class_group' | 'saved_group' | 'student_dm';

export interface GeneratedLinkCode {
    /** Display-formatted code: `HT-XXXX-XXXX-XXXX`. */
    readonly displayCode: string;
    /** Canonical uppercase code without hyphens: `HTXXXXXXXXXXXX`. */
    readonly canonicalCode: string;
    readonly expiresAt: number;
}

const toHex = (bytes: Uint8Array): string =>
    Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** Normalize visually ambiguous Crockford characters (`I`/`L` -> `1`, `O` -> `0`). */
function normalizeCrockfordChars(raw: string): string {
    return raw
        .toUpperCase()
        .replace(/[IL]/gu, '1')
        .replace(/O/gu, '0');
}

/** Generate a 12-character Base32 link code (60 bits cryptographic entropy). */
export function generateLinkCode(nowMs: number = Date.now(), ttlMs: number = LINK_CODE_TTL_MS): GeneratedLinkCode {
    const randomBytes = crypto.getRandomValues(new Uint8Array(LINK_CODE_BODY_LENGTH));
    let body = '';
    for (let i = 0; i < LINK_CODE_BODY_LENGTH; i += 1) {
        // 32 is an exact power of 2, so masking the low 5 bits has zero modulo bias.
        body += LINK_CODE_ALPHABET[randomBytes[i] & 0x1f];
    }
    const displayCode = `${LINK_CODE_PREFIX}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
    const canonicalCode = `${LINK_CODE_PREFIX}${body}`;
    return {
        displayCode,
        canonicalCode,
        expiresAt: nowMs + ttlMs,
    };
}

/** Format a canonical `HTXXXXXXXXXXXX` code as `HT-XXXX-XXXX-XXXX`. */
export function formatLinkCode(canonicalCode: string): string | null {
    const normalized = normalizeLinkCodeInput(canonicalCode);
    if (!normalized) return null;
    const body = normalized.slice(LINK_CODE_PREFIX.length);
    return `${LINK_CODE_PREFIX}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

/** Normalize a direct code string into canonical `HTXXXXXXXXXXXX` or `null` if invalid. */
export function normalizeLinkCodeInput(raw: string | null | undefined): string | null {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return null;
    const compact = trimmed.toUpperCase().replace(/[\s-]+/gu, '');
    if (!compact.startsWith(LINK_CODE_PREFIX)) return null;
    const body = normalizeCrockfordChars(compact.slice(LINK_CODE_PREFIX.length));
    if (body.length !== LINK_CODE_BODY_LENGTH) return null;
    for (let i = 0; i < body.length; i += 1) {
        if (!LINK_CODE_ALPHABET.includes(body[i])) return null;
    }
    return `${LINK_CODE_PREFIX}${body}`;
}

const MESSAGE_CODE_CANDIDATE_RE =
    /(?:^|[^A-Za-z0-9])(HT(?:[\s-]?[0-9A-Za-z]{4}){3})(?=$|[^A-Za-z0-9])/giu;

/**
 * Extract a unique canonical link code from a Zalo DM or group `@Bot` message.
 * Returns `null` if no valid code is present or if multiple *different* codes
 * appear in the same message (ambiguous).
 */
export function extractLinkCodeFromMessage(text: string | null | undefined): string | null {
    const input = String(text ?? '');
    if (!input || input.length > 2000) return null;
    const found = new Set<string>();
    for (const match of input.matchAll(MESSAGE_CODE_CANDIDATE_RE)) {
        const canonical = normalizeLinkCodeInput(match[1]);
        if (canonical) {
            found.add(canonical);
            if (found.size > 1) return null;
        }
    }
    return found.size === 1 ? [...found][0] : null;
}

/** Compute a domain-separated SHA-256 hex digest for a canonical link code. */
export async function hashLinkCode(
    canonicalCode: string,
    scope: { readonly connectionId: string; readonly targetType: LinkTargetType },
): Promise<string> {
    const normalized = normalizeLinkCodeInput(canonicalCode);
    if (!normalized) {
        throw new Error('Invalid link code for hashing.');
    }
    const payload = textEncoder.encode(
        `zalo-link-code-v1:${scope.connectionId}:${scope.targetType}:${normalized}`,
    );
    const digest = await crypto.subtle.digest('SHA-256', payload);
    return toHex(new Uint8Array(digest));
}

export interface RateLimitWindowState {
    readonly timestamps: readonly number[];
}

export interface RateLimitEvaluation {
    readonly allowed: boolean;
    readonly nextState: RateLimitWindowState;
    readonly retryAfterMs: number;
}

/**
 * Evaluate a bounded sliding-window rate limit for a bot or sender key.
 * Keeps timestamps pruned to `[nowMs - windowMs, nowMs]` so state stays small.
 */
export function evaluateSlidingWindowRateLimit(
    current: RateLimitWindowState | null | undefined,
    options: {
        readonly nowMs: number;
        readonly windowMs: number;
        readonly maxAttempts: number;
    },
): RateLimitEvaluation {
    const { nowMs, windowMs, maxAttempts } = options;
    const cutoff = nowMs - windowMs;
    const active = (current?.timestamps ?? []).filter(
        (ts) => typeof ts === 'number' && Number.isFinite(ts) && ts > cutoff && ts <= nowMs,
    );
    if (active.length >= maxAttempts) {
        const oldest = Math.min(...active);
        return {
            allowed: false,
            nextState: { timestamps: active },
            retryAfterMs: Math.max(1, oldest + windowMs - nowMs),
        };
    }
    return {
        allowed: true,
        nextState: { timestamps: [...active, nowMs] },
        retryAfterMs: 0,
    };
}
