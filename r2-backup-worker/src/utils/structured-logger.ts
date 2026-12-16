const REQUEST_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/u;
const CF_RAY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;
const ACTOR_HASH_PATTERN = /^(?:hmac_[0-9a-f]{24}|ephemeral:[0-9a-f]{24})$/u;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]+/gu;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/giu;
const JWT_TOKEN_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/gu;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const SENSITIVE_QUERY_PARAM_RE = /([?&](?:auth|token|key|access_token|id_token|secret)=)[^&\s]+/giu;

const textEncoder = new TextEncoder();
const configuredKeyCache = new Map<string, Promise<CryptoKey>>();
let ephemeralKeyPromise: Promise<CryptoKey> | null = null;

export type WorkerLogOutcome = 'success' | 'failure' | 'rejected';

export interface RequestCorrelation {
    readonly requestId: string;
    readonly cfRay?: string;
}

export interface WorkerStructuredLogInput {
    readonly service: string;
    readonly environment?: string;
    readonly release?: string;
    readonly requestId: string;
    readonly cfRay?: string;
    readonly actorHash?: string;
    readonly action: string;
    readonly outcome: WorkerLogOutcome;
    readonly status: number;
    readonly durationMs: number;
    readonly errorCode?: string;
    readonly timestamp?: string;
}

export interface WorkerStructuredLogRecord {
    readonly schemaVersion: 1;
    readonly timestamp: string;
    readonly service: string;
    readonly environment: string;
    readonly release?: string;
    readonly requestId: string;
    readonly cfRay?: string;
    readonly actorHash?: string;
    readonly action: string;
    readonly outcome: WorkerLogOutcome;
    readonly status: number;
    readonly durationMs: number;
    readonly errorCode?: string;
}

export interface WorkerLogSink {
    log: (line: string) => void;
    error: (line: string) => void;
}

const bytesToHex = (bytes: Uint8Array): string =>
    Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const importHmacSigningKey = (keyBytes: Uint8Array): Promise<CryptoKey> =>
    crypto.subtle.importKey(
        'raw',
        keyBytes,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );

const getConfiguredHmacKey = (secret: string): Promise<CryptoKey> => {
    let cached = configuredKeyCache.get(secret);
    if (!cached) {
        if (configuredKeyCache.size >= 4) {
            configuredKeyCache.clear();
        }
        cached = importHmacSigningKey(textEncoder.encode(secret)).catch((error) => {
            configuredKeyCache.delete(secret);
            throw error;
        });
        configuredKeyCache.set(secret, cached);
    }
    return cached;
};

const getEphemeralHmacKey = (): Promise<CryptoKey> => {
    if (!ephemeralKeyPromise) {
        const randomBytes = crypto.getRandomValues(new Uint8Array(32));
        ephemeralKeyPromise = importHmacSigningKey(randomBytes).catch((error) => {
            ephemeralKeyPromise = null;
            throw error;
        });
    }
    return ephemeralKeyPromise;
};

export const scrubStructuredLogText = (
    value: unknown,
    maxLength = 160
): string | undefined => {
    if (typeof value !== 'string') return undefined;
    const cleaned = value
        .replace(CONTROL_CHARS_RE, ' ')
        .replace(BEARER_TOKEN_RE, 'Bearer [REDACTED]')
        .replace(JWT_TOKEN_RE, '[REDACTED_TOKEN]')
        .replace(EMAIL_RE, '[REDACTED_EMAIL]')
        .replace(SENSITIVE_QUERY_PARAM_RE, '$1[REDACTED]')
        .trim();
    if (!cleaned) return undefined;
    return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
};

const sanitizeActorHash = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return ACTOR_HASH_PATTERN.test(trimmed) ? trimmed : undefined;
};

export const getTelemetryHmacSecret = (env: unknown): string | undefined => {
    if (!env || typeof env !== 'object') return undefined;
    const secret = (env as Record<string, unknown>).TELEMETRY_HMAC_SECRET;
    return typeof secret === 'string' && secret.trim().length > 0 ? secret.trim() : undefined;
};

export const resolveWorkerEnvironment = (env: unknown): string => {
    if (!env || typeof env !== 'object') return 'unknown';
    const record = env as Record<string, unknown>;
    if (record.FIREBASE_PROJECT_ID === 'temp-a1437') return 'production';
    if (record.FIREBASE_PROJECT_ID === 'luyentap-pdf-qa-20261021') return 'spare';
    if (record.LOCAL_EMULATOR_AUTH === 'true') return 'local';
    const explicit = scrubStructuredLogText(record.ENVIRONMENT, 32);
    return explicit ?? 'unknown';
};

export const extractRequestCorrelation = (request: Request): RequestCorrelation => {
    const rawRequestId = request.headers.get('X-Request-Id')?.trim();
    const requestId = rawRequestId && REQUEST_ID_PATTERN.test(rawRequestId)
        ? rawRequestId
        : crypto.randomUUID();
    const rawCfRay = request.headers.get('cf-ray')?.trim();
    const cfRay = rawCfRay && CF_RAY_PATTERN.test(rawCfRay) ? rawCfRay : undefined;
    return cfRay ? { requestId, cfRay } : { requestId };
};

/**
 * Computes a server-side keyed HMAC-SHA256 actorHash for structured Worker logs.
 * Never returns raw UIDs and never falls back to unsalted hashes:
 * - When `hmacSecret` is configured (e.g., `env.TELEMETRY_HMAC_SECRET`), returns `hmac_<24 hex>`.
 * - When unset (local dev/tests), uses a per-isolate CSPRNG ephemeral HMAC key and returns `ephemeral:<24 hex>`.
 */
export const computeActorHash = async (
    uid: string | null | undefined,
    hmacSecret?: unknown
): Promise<string | undefined> => {
    if (typeof uid !== 'string') return undefined;
    const normalizedUid = uid.trim();
    if (!normalizedUid) return undefined;

    const configuredSecret = typeof hmacSecret === 'string' && hmacSecret.trim().length > 0
        ? hmacSecret.trim()
        : null;
    const key = configuredSecret
        ? await getConfiguredHmacKey(configuredSecret)
        : await getEphemeralHmacKey();
    const signature = await crypto.subtle.sign('HMAC', key, textEncoder.encode(normalizedUid));
    const digestHex = bytesToHex(new Uint8Array(signature)).slice(0, 24);
    return configuredSecret ? `hmac_${digestHex}` : `ephemeral:${digestHex}`;
};

export const emitWorkerStructuredLog = (
    entry: WorkerStructuredLogInput,
    sink: WorkerLogSink = console
): WorkerStructuredLogRecord => {
    const safeRequestId = REQUEST_ID_PATTERN.test(entry.requestId)
        ? entry.requestId
        : crypto.randomUUID();
    const safeCfRay = entry.cfRay && CF_RAY_PATTERN.test(entry.cfRay) ? entry.cfRay : undefined;
    const safeActorHash = sanitizeActorHash(entry.actorHash);
    const safeRelease = scrubStructuredLogText(entry.release, 64);
    const safeErrorCode = scrubStructuredLogText(entry.errorCode, 160);
    const safeDurationMs = Number.isFinite(entry.durationMs)
        ? Math.max(0, Math.round(entry.durationMs))
        : 0;
    const safeStatus = Number.isFinite(entry.status) ? Math.trunc(entry.status) : 0;

    const record: WorkerStructuredLogRecord = {
        schemaVersion: 1,
        timestamp: entry.timestamp ?? new Date().toISOString(),
        service: scrubStructuredLogText(entry.service, 64) ?? 'r2-backup-worker',
        environment: scrubStructuredLogText(entry.environment, 32) ?? 'unknown',
        ...(safeRelease ? { release: safeRelease } : {}),
        requestId: safeRequestId,
        ...(safeCfRay ? { cfRay: safeCfRay } : {}),
        ...(safeActorHash ? { actorHash: safeActorHash } : {}),
        action: scrubStructuredLogText(entry.action, 96) ?? 'unknown',
        outcome: entry.outcome,
        status: safeStatus,
        durationMs: safeDurationMs,
        ...(safeErrorCode ? { errorCode: safeErrorCode } : {}),
    };

    const line = JSON.stringify(record);
    if (record.outcome === 'failure') {
        sink.error(line);
    } else {
        sink.log(line);
    }
    return record;
};
