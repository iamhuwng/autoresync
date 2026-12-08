/**
 * Dedicated Zalo Bot Credential Store & Envelope Encryption
 *
 * Isolates encrypted teacher Zalo Bot tokens and webhook-secret digests in a
 * dedicated Firebase RTDB project per environment (`*-zalo-local`, `*-zalo-qa`,
 * `*-zalo-prod`) so primary app backups, restores, and spare sync never touch
 * bot credentials.
 *
 * Mirrors the security boundary established in
 * `cloudflare/src/upload-worker/external-audio/credential-store.ts`.
 */

import { importPKCS8, SignJWT } from 'jose';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const OAUTH_URL = 'https://oauth2.googleapis.com/token';
const FIREBASE_SCOPES =
    'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email';
const PRODUCTION_APP_PROJECT = 'temp-a1437';
const PRODUCTION_APP_DATABASE = `https://${PRODUCTION_APP_PROJECT}-default-rtdb.firebaseio.com`;
const SPARE_APP_PROJECT = 'luyentap-pdf-qa-20261021';
const SPARE_APP_DATABASE = `https://${SPARE_APP_PROJECT}-default-rtdb.asia-southeast1.firebasedatabase.app`;
const DISPOSABLE_ZALO_QA_APP_PROJECT = 'luyentap-zalo-qa-20261207';
const LOCAL_APP_PROJECT = 'demo-luyentap-local';

export const MAX_BOT_CONNECTIONS_PER_TEACHER = 32;

export type ZaloCredentialEnvironment = 'local' | 'qualification' | 'production';

export type ZaloCredentialStoreErrorCode =
    | 'ZALO_CREDENTIAL_STORE_UNAVAILABLE'
    | 'ZALO_CREDENTIAL_INVALID_REQUEST'
    | 'ZALO_CREDENTIAL_GENERATION_CONFLICT'
    | 'ZALO_BOT_ALREADY_CLAIMED';

export class ZaloCredentialStoreError extends Error {
    readonly code: ZaloCredentialStoreErrorCode;

    constructor(code: ZaloCredentialStoreErrorCode, message?: string) {
        super(message ?? code);
        this.name = 'ZALO_CREDENTIAL_STORE_ERROR';
        this.code = code;
    }
}

export interface ZaloCredentialStoreEnv {
    readonly ZALO_CREDENTIAL_ENVIRONMENT?: string;
    readonly ZALO_CREDENTIAL_STORE_PROJECT_ID?: string;
    readonly ZALO_CREDENTIAL_STORE_DATABASE_URL?: string;
    readonly ZALO_CREDENTIAL_STORE_SERVICE_ACCOUNT?: string;
    readonly ZALO_BOT_ENCRYPTION_KEYRING?: string;
    readonly FIREBASE_PROJECT_ID?: string;
    readonly FIREBASE_DB_URL?: string;
    readonly FIREBASE_DATABASE_EMULATOR_URL?: string;
}

export interface ZaloCredentialEnvelope {
    readonly version: string;
    readonly wrappedKey: string;
    readonly keyIv: string;
    readonly ciphertext: string;
    readonly dataIv: string;
}

export type TeacherBotLifecycleState = 'pending_webhook' | 'active' | 'revoked';
export type TeacherBotWebhookState = 'unregistered' | 'verified' | 'error' | 'deleted';
export type TeacherBotHealth = 'healthy' | 'invalid_token' | 'webhook_error' | 'unavailable';

export interface StoredTeacherBotMetadata {
    readonly connectionId: string;
    readonly teacherId: string;
    readonly providerBotId: string;
    readonly botDisplayName: string;
    readonly botUsername?: string;
    readonly botLink?: string;
    readonly accountType?: string;
    readonly webhookUrl?: string;
    readonly webhookState: TeacherBotWebhookState;
    readonly webhookSecretHash?: string;
    readonly health: TeacherBotHealth;
    readonly createdAt: number;
    readonly updatedAt: number;
    readonly checkedAt: number;
    readonly lastSuccessfulAt?: number;
    readonly revokedAt?: number;
    readonly revokedBy?: string;
    readonly webhookCleanupError?: string;
}

export type StoredTeacherBotConnection = StoredTeacherBotMetadata &
    (
        | {
              readonly state: 'pending_webhook' | 'active';
              readonly envelope: ZaloCredentialEnvelope;
              readonly webhookSecretHash: string;
              readonly pendingRotation?: {
                  readonly envelope: ZaloCredentialEnvelope;
                  readonly webhookSecretHash: string;
                  readonly inFlightUntil?: number;
              };
          }
        | {
              readonly state: 'revoked';
              readonly envelope?: never;
              readonly pendingRotation?: never;
              readonly disconnectCleanup?: { readonly pending: true; readonly envelope?: ZaloCredentialEnvelope };
          }
    );

export interface TeacherBotOwnerRecord {
    readonly generation: number;
    readonly activeConnectionId?: string;
    readonly connections?: Readonly<Record<string, StoredTeacherBotConnection>>;
}

export interface TeacherBotOwnerSnapshot {
    readonly value: TeacherBotOwnerRecord;
    readonly etag: string;
}

export interface BotIdClaimRecord {
    readonly providerBotId: string;
    readonly teacherId: string;
    readonly connectionId: string;
    readonly reservedAt: number;
}

export interface BotConnectionIndexRecord {
    readonly connectionId: string;
    readonly teacherId: string;
    readonly providerBotId: string;
    readonly state: TeacherBotLifecycleState;
    readonly updatedAt: number;
}

export interface ZaloBotSealInput {
    readonly teacherId: string;
    readonly connectionId: string;
    readonly providerBotId: string;
    readonly botToken: string;
}

export interface ZaloBotOpenInput {
    readonly teacherId: string;
    readonly connectionId: string;
    readonly providerBotId: string;
    readonly envelope: ZaloCredentialEnvelope;
}

export interface ZaloEnvelopeCipher {
    readonly activeVersion: string;
    seal(input: ZaloBotSealInput): Promise<ZaloCredentialEnvelope>;
    open(input: ZaloBotOpenInput): Promise<string>;
}

export interface ZaloCredentialStore {
    readOwner(teacherId: string): Promise<TeacherBotOwnerSnapshot>;
    replaceOwner(
        teacherId: string,
        previous: TeacherBotOwnerSnapshot,
        next: TeacherBotOwnerRecord,
    ): Promise<void>;
    readBotIdClaim(providerBotId: string): Promise<{ readonly value: BotIdClaimRecord | null; readonly etag: string }>;
    reserveBotId(claim: BotIdClaimRecord): Promise<boolean>;
    releaseBotIdClaim(providerBotId: string, expectedConnectionId: string): Promise<boolean>;
    readConnectionIndex(connectionId: string): Promise<BotConnectionIndexRecord | null>;
    writeConnectionIndex(record: BotConnectionIndexRecord): Promise<void>;
    sealBotToken(input: ZaloBotSealInput): Promise<ZaloCredentialEnvelope>;
    openBotToken(input: ZaloBotOpenInput): Promise<string>;
}

interface ValidatedKeyring {
    readonly environment: ZaloCredentialEnvironment;
    readonly activeVersion: string;
    readonly keys: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
}

interface ValidatedStoreConfig {
    readonly environment: ZaloCredentialEnvironment;
    readonly origin: string;
    readonly serviceEmail: string;
    readonly privateKey: string;
    readonly keyring: ValidatedKeyring;
}

const KEY_VERSION_RE = /^[A-Za-z0-9_-]{1,48}$/u;
const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/u;
const PROVIDER_BOT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/u;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/u;

function fail(code: ZaloCredentialStoreErrorCode, message?: string): never {
    throw new ZaloCredentialStoreError(code, message);
}

const asRecord = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }
    return value as Record<string, unknown>;
};

const decodeBase64 = (value: string): Uint8Array<ArrayBuffer> =>
    Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0));

const encodeBase64 = (value: ArrayBuffer | Uint8Array): string => {
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
};

const encodeBase64Url = (bytes: Uint8Array): string =>
    encodeBase64(bytes).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');

const toHex = (bytes: Uint8Array): string =>
    Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

const parseRootHttpsUrl = (value: string | undefined): URL | null => {
    if (!value || value.length > 2048) return null;
    try {
        const parsed = new URL(value);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
        if (parsed.pathname !== '/' && parsed.pathname !== '') return null;
        if (parsed.search || parsed.hash) return null;
        return parsed;
    } catch {
        return null;
    }
};

function parseJsonSetting(value: string | undefined): Record<string, unknown> {
    if (!value || value.length > 16_384) fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    try {
        return asRecord(JSON.parse(value));
    } catch {
        return fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }
}

async function readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
    const text = await response.text();
    if (textEncoder.encode(text).byteLength > maxBytes) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }
    try {
        return JSON.parse(text);
    } catch {
        return fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }
}

export function validZaloEnvelope(value: unknown): value is ZaloCredentialEnvelope {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const data = value as Record<string, unknown>;
    return (
        typeof data.version === 'string' &&
        KEY_VERSION_RE.test(data.version) &&
        typeof data.wrappedKey === 'string' &&
        data.wrappedKey.length === 64 &&
        typeof data.keyIv === 'string' &&
        data.keyIv.length === 16 &&
        typeof data.dataIv === 'string' &&
        data.dataIv.length === 16 &&
        typeof data.ciphertext === 'string' &&
        data.ciphertext.length > 0 &&
        data.ciphertext.length <= 2048
    );
}

export function parseZaloKeyring(
    rawKeyring: string | undefined,
    expectedEnvironment: ZaloCredentialEnvironment,
): ValidatedKeyring {
    const keyring = parseJsonSetting(rawKeyring);
    const activeVersion = keyring.active;
    if (
        keyring.environment !== expectedEnvironment ||
        typeof activeVersion !== 'string' ||
        !KEY_VERSION_RE.test(activeVersion)
    ) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }
    const keys = new Map<string, Uint8Array<ArrayBuffer>>();
    for (const [version, key] of Object.entries(asRecord(keyring.keys))) {
        if (!KEY_VERSION_RE.test(version) || typeof key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/u.test(key)) {
            fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
        }
        const bytes = decodeBase64(key);
        if (bytes.length !== 32 || encodeBase64(bytes) !== key) {
            fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
        }
        keys.set(version, bytes);
    }
    if (!keys.has(activeVersion)) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }
    return { environment: expectedEnvironment, activeVersion, keys };
}

export function createZaloEnvelopeCipher(options: {
    readonly environment: ZaloCredentialEnvironment;
    readonly storeOrigin: string;
    readonly keyring: ValidatedKeyring;
}): ZaloEnvelopeCipher {
    const { environment, storeOrigin, keyring } = options;

    const buildAad = (
        teacherId: string,
        connectionId: string,
        providerBotId: string,
        version: string,
        use: 'key' | 'data',
    ): Uint8Array<ArrayBuffer> =>
        textEncoder.encode(
            JSON.stringify([
                'external-zalo-bot-envelope-v1',
                environment,
                storeOrigin,
                version,
                use,
                teacherId,
                connectionId,
                providerBotId,
            ]),
        ) as Uint8Array<ArrayBuffer>;

    const importAesKey = (bytes: Uint8Array<ArrayBuffer>) =>
        crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);

    return {
        activeVersion: keyring.activeVersion,

        async seal(input: ZaloBotSealInput): Promise<ZaloCredentialEnvelope> {
            const botToken = String(input.botToken ?? '').trim();
            if (
                !SAFE_ID_RE.test(input.teacherId) ||
                !SAFE_ID_RE.test(input.connectionId) ||
                !PROVIDER_BOT_ID_RE.test(input.providerBotId) ||
                botToken.length < 16 ||
                botToken.length > 512
            ) {
                fail('ZALO_CREDENTIAL_INVALID_REQUEST');
            }
            const version = keyring.activeVersion;
            const wrappingBytes = keyring.keys.get(version);
            if (!wrappingBytes) fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');

            const keyIv = crypto.getRandomValues(new Uint8Array(12));
            const dataIv = crypto.getRandomValues(new Uint8Array(12));
            const dataKeyBytes = crypto.getRandomValues(new Uint8Array(32));

            const wrappedKey = await crypto.subtle.encrypt(
                {
                    name: 'AES-GCM',
                    iv: keyIv,
                    additionalData: buildAad(
                        input.teacherId,
                        input.connectionId,
                        input.providerBotId,
                        version,
                        'key',
                    ),
                },
                await importAesKey(wrappingBytes),
                dataKeyBytes,
            );
            const ciphertext = await crypto.subtle.encrypt(
                {
                    name: 'AES-GCM',
                    iv: dataIv,
                    additionalData: buildAad(
                        input.teacherId,
                        input.connectionId,
                        input.providerBotId,
                        version,
                        'data',
                    ),
                },
                await importAesKey(dataKeyBytes),
                textEncoder.encode(JSON.stringify({ botToken })),
            );

            return {
                version,
                wrappedKey: encodeBase64(wrappedKey),
                keyIv: encodeBase64(keyIv),
                ciphertext: encodeBase64(ciphertext),
                dataIv: encodeBase64(dataIv),
            };
        },

        async open(input: ZaloBotOpenInput): Promise<string> {
            const { teacherId, connectionId, providerBotId, envelope } = input;
            if (!validZaloEnvelope(envelope)) fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
            const wrappingBytes = keyring.keys.get(envelope.version);
            if (!wrappingBytes) fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');

            try {
                const rawDataKey = await crypto.subtle.decrypt(
                    {
                        name: 'AES-GCM',
                        iv: decodeBase64(envelope.keyIv),
                        additionalData: buildAad(
                            teacherId,
                            connectionId,
                            providerBotId,
                            envelope.version,
                            'key',
                        ),
                    },
                    await importAesKey(wrappingBytes),
                    decodeBase64(envelope.wrappedKey),
                );
                const plaintext = await crypto.subtle.decrypt(
                    {
                        name: 'AES-GCM',
                        iv: decodeBase64(envelope.dataIv),
                        additionalData: buildAad(
                            teacherId,
                            connectionId,
                            providerBotId,
                            envelope.version,
                            'data',
                        ),
                    },
                    await importAesKey(new Uint8Array(rawDataKey)),
                    decodeBase64(envelope.ciphertext),
                );
                const parsed = asRecord(JSON.parse(textDecoder.decode(plaintext)));
                if (typeof parsed.botToken !== 'string' || parsed.botToken.trim().length < 16) {
                    fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
                }
                return parsed.botToken;
            } catch {
                return fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
            }
        },
    };
}

/** Generate a 256-bit base64url secret token valid for Zalo `setWebhook` `secret_token`. */
export function generateWebhookSecret(): string {
    return encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** Domain-separated SHA-256 hex digest of a webhook secret. Plaintext is never persisted. */
export async function hashWebhookSecret(
    secret: string,
    scope: { readonly connectionId: string; readonly providerBotId: string },
): Promise<string> {
    const normalized = String(secret ?? '');
    if (!normalized || !SAFE_ID_RE.test(scope.connectionId) || !PROVIDER_BOT_ID_RE.test(scope.providerBotId)) {
        fail('ZALO_CREDENTIAL_INVALID_REQUEST');
    }
    const input = textEncoder.encode(
        `zalo-webhook-secret-v1:${scope.connectionId}:${scope.providerBotId}:${normalized}`,
    );
    const digest = await crypto.subtle.digest('SHA-256', input);
    return toHex(new Uint8Array(digest));
}

/** Constant-time verification of `X-Bot-Api-Secret-Token` against the persisted SHA-256 digest. */
export async function verifyWebhookSecret(
    presentedSecret: string | null | undefined,
    expectedDigestHex: string | null | undefined,
    scope: { readonly connectionId: string; readonly providerBotId: string },
): Promise<boolean> {
    if (!presentedSecret || !expectedDigestHex || !SHA256_HEX_RE.test(expectedDigestHex)) {
        return false;
    }
    const candidateHex = await hashWebhookSecret(presentedSecret, scope);
    if (candidateHex.length !== expectedDigestHex.length) return false;
    let diff = 0;
    for (let i = 0; i < candidateHex.length; i += 1) {
        diff |= candidateHex.charCodeAt(i) ^ expectedDigestHex.charCodeAt(i);
    }
    return diff === 0;
}

function validateStoreConfig(env: ZaloCredentialStoreEnv): ValidatedStoreConfig {
    const environment = env.ZALO_CREDENTIAL_ENVIRONMENT;
    if (environment !== 'local' && environment !== 'qualification' && environment !== 'production') {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }

    const appProject = env.FIREBASE_PROJECT_ID;
    const appOrigin = parseRootHttpsUrl(env.FIREBASE_DB_URL)?.origin;
    const usesProductionApp =
        environment === 'production' &&
        appProject === PRODUCTION_APP_PROJECT &&
        appOrigin === PRODUCTION_APP_DATABASE &&
        !env.FIREBASE_DATABASE_EMULATOR_URL;
    const usesQualificationApp =
        environment !== 'production' &&
        !env.FIREBASE_DATABASE_EMULATOR_URL &&
        ((appProject === SPARE_APP_PROJECT && appOrigin === SPARE_APP_DATABASE) ||
            (appProject === DISPOSABLE_ZALO_QA_APP_PROJECT && Boolean(appOrigin)));
    const usesLocalEmulatorApp =
        environment === 'local' &&
        appProject === LOCAL_APP_PROJECT &&
        /^http:\/\/localhost:[1-9][0-9]{1,4}\/?$/u.test(env.FIREBASE_DATABASE_EMULATOR_URL ?? '');

    if (!usesProductionApp && !usesQualificationApp && !usesLocalEmulatorApp) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }

    const storeProject = env.ZALO_CREDENTIAL_STORE_PROJECT_ID;
    const requiredSuffix =
        environment === 'local'
            ? '-zalo-local'
            : environment === 'qualification'
              ? '-zalo-qa'
              : '-zalo-prod';
    const storeUrl = parseRootHttpsUrl(env.ZALO_CREDENTIAL_STORE_DATABASE_URL);
    if (
        !storeProject ||
        !PROJECT_ID_RE.test(storeProject) ||
        !storeProject.endsWith(requiredSuffix) ||
        storeProject === appProject ||
        !storeUrl ||
        storeUrl.origin === appOrigin
    ) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }

    const [namespace, ...domain] = storeUrl.hostname.split('.');
    const regionalDatabase = /^[a-z][a-z0-9-]+\.firebasedatabase\.app$/u.test(domain.join('.'));
    if (
        namespace !== `${storeProject}-default-rtdb` ||
        (!regionalDatabase && domain.join('.') !== 'firebaseio.com')
    ) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }

    const serviceAccount = parseJsonSetting(env.ZALO_CREDENTIAL_STORE_SERVICE_ACCOUNT);
    const serviceEmail = `external-zalo-worker@${storeProject}.iam.gserviceaccount.com`;
    if (
        serviceAccount.project_id !== storeProject ||
        serviceAccount.client_email !== serviceEmail ||
        typeof serviceAccount.private_key !== 'string' ||
        !serviceAccount.private_key.startsWith('-----BEGIN PRIVATE KEY-----\n')
    ) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }

    const keyring = parseZaloKeyring(env.ZALO_BOT_ENCRYPTION_KEYRING, environment);

    return {
        environment,
        origin: storeUrl.origin,
        serviceEmail,
        privateKey: serviceAccount.private_key,
        keyring,
    };
}

function decodeOwnerRecord(teacherId: string, value: unknown): TeacherBotOwnerRecord {
    if (value === null) return { generation: 0 };
    const { generation, activeConnectionId, connections: rawConnections } = asRecord(value);
    if (
        typeof generation !== 'number' ||
        !Number.isSafeInteger(generation) ||
        generation < 1 ||
        (activeConnectionId !== undefined &&
            (typeof activeConnectionId !== 'string' || !SAFE_ID_RE.test(activeConnectionId))) ||
        (rawConnections !== undefined &&
            (!rawConnections || typeof rawConnections !== 'object' || Array.isArray(rawConnections)))
    ) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }
    const connections = rawConnections ? (rawConnections as Record<string, unknown>) : {};
    const entries = Object.entries(connections);
    if (entries.length > MAX_BOT_CONNECTIONS_PER_TEACHER) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }
    for (const [id, raw] of entries) {
        const rec = asRecord(raw);
        if (
            !SAFE_ID_RE.test(id) ||
            rec.connectionId !== id ||
            rec.teacherId !== teacherId ||
            typeof rec.providerBotId !== 'string' ||
            !PROVIDER_BOT_ID_RE.test(rec.providerBotId) ||
            typeof rec.botDisplayName !== 'string' ||
            rec.botDisplayName.trim().length === 0 ||
            typeof rec.createdAt !== 'number' ||
            typeof rec.updatedAt !== 'number' ||
            typeof rec.checkedAt !== 'number' ||
            (rec.state === 'active' && activeConnectionId !== id) ||
            (activeConnectionId === id && rec.state !== 'active')
        ) {
            fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
        }
        if (rec.state === 'revoked') {
            if (rec.envelope !== undefined || rec.pendingRotation !== undefined) {
                fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
            }
            if (rec.disconnectCleanup !== undefined) {
                const cleanup = asRecord(rec.disconnectCleanup);
                if (
                    cleanup.pending !== true ||
                    (cleanup.envelope !== undefined && !validZaloEnvelope(cleanup.envelope))
                ) {
                    fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
                }
            }
        } else if (rec.state === 'pending_webhook' || rec.state === 'active') {
            if (
                !validZaloEnvelope(rec.envelope) ||
                typeof rec.webhookSecretHash !== 'string' ||
                !SHA256_HEX_RE.test(rec.webhookSecretHash) ||
                rec.disconnectCleanup !== undefined
            ) {
                fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
            }
            if (rec.pendingRotation !== undefined) {
                const pending = asRecord(rec.pendingRotation);
                if (
                    rec.state !== 'active' ||
                    !validZaloEnvelope(pending.envelope) ||
                    typeof pending.webhookSecretHash !== 'string' ||
                    !SHA256_HEX_RE.test(pending.webhookSecretHash) ||
                    (pending.inFlightUntil !== undefined && !Number.isSafeInteger(pending.inFlightUntil))
                ) {
                    fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
                }
            }
        } else {
            fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
        }
    }
    if (activeConnectionId && !Object.hasOwn(connections, activeConnectionId)) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }
    return {
        generation,
        activeConnectionId: activeConnectionId as string | undefined,
        connections: connections as TeacherBotOwnerRecord['connections'],
    };
}

function decodeBotIdClaim(expectedBotId: string, value: unknown): BotIdClaimRecord | null {
    if (value === null) return null;
    const rec = asRecord(value);
    if (
        rec.providerBotId !== expectedBotId ||
        typeof rec.teacherId !== 'string' ||
        !SAFE_ID_RE.test(rec.teacherId) ||
        typeof rec.connectionId !== 'string' ||
        !SAFE_ID_RE.test(rec.connectionId) ||
        typeof rec.reservedAt !== 'number' ||
        !Number.isSafeInteger(rec.reservedAt)
    ) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }
    return {
        providerBotId: rec.providerBotId,
        teacherId: rec.teacherId,
        connectionId: rec.connectionId,
        reservedAt: rec.reservedAt,
    };
}

function decodeConnectionIndex(expectedConnectionId: string, value: unknown): BotConnectionIndexRecord | null {
    if (value === null) return null;
    const rec = asRecord(value);
    if (
        rec.connectionId !== expectedConnectionId ||
        typeof rec.teacherId !== 'string' ||
        !SAFE_ID_RE.test(rec.teacherId) ||
        typeof rec.providerBotId !== 'string' ||
        !PROVIDER_BOT_ID_RE.test(rec.providerBotId) ||
        (rec.state !== 'pending_webhook' && rec.state !== 'active' && rec.state !== 'revoked') ||
        typeof rec.updatedAt !== 'number' ||
        !Number.isSafeInteger(rec.updatedAt)
    ) {
        fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
    }
    return {
        connectionId: rec.connectionId,
        teacherId: rec.teacherId,
        providerBotId: rec.providerBotId,
        state: rec.state,
        updatedAt: rec.updatedAt,
    };
}

/**
 * Create a Worker-only Zalo Bot credential store backed by a dedicated
 * Firebase RTDB project. The primary app RTDB client and credentials are never
 * used to access this database.
 */
export function createZaloCredentialStore(
    env: ZaloCredentialStoreEnv,
    fetchImpl: typeof fetch = globalThis.fetch,
): ZaloCredentialStore {
    const config = validateStoreConfig(env);
    const cipher = createZaloEnvelopeCipher({
        environment: config.environment,
        storeOrigin: config.origin,
        keyring: config.keyring,
    });

    // Reuse an OAuth access token only within this Worker request.
    let cachedToken: Promise<string> | undefined;

    const getAccessToken = async (): Promise<string> => {
        const issuedAt = Math.floor(Date.now() / 1000);
        const assertion = await new SignJWT({ scope: FIREBASE_SCOPES })
            .setProtectedHeader({ alg: 'RS256' })
            .setIssuer(config.serviceEmail)
            .setAudience(OAUTH_URL)
            .setIssuedAt(issuedAt)
            .setExpirationTime(issuedAt + 300)
            .sign(await importPKCS8(config.privateKey, 'RS256'));

        const response = await fetchImpl.call(globalThis, OAUTH_URL, {
            method: 'POST',
            body: new URLSearchParams({
                grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                assertion,
            }),
            redirect: 'manual',
            signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) {
            await response.body?.cancel();
            fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
        }
        const parsed = asRecord(await readBoundedJson(response, 16_384));
        if (typeof parsed.access_token !== 'string' || !parsed.access_token) {
            fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
        }
        return parsed.access_token;
    };

    const rtdbRequest = async (path: string, init: RequestInit): Promise<Response> => {
        try {
            const bearer = await (cachedToken ??= getAccessToken());
            return await fetchImpl.call(globalThis, `${config.origin}/${path}.json`, {
                ...init,
                headers: {
                    ...init.headers,
                    Authorization: `Bearer ${bearer}`,
                    'Cache-Control': 'no-store',
                },
                redirect: 'manual',
                signal: AbortSignal.timeout(8000),
            });
        } catch (error) {
            if (error instanceof ZaloCredentialStoreError) throw error;
            return fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
        }
    };

    return {
        async readOwner(teacherId: string): Promise<TeacherBotOwnerSnapshot> {
            if (!SAFE_ID_RE.test(teacherId)) fail('ZALO_CREDENTIAL_INVALID_REQUEST');
            const response = await rtdbRequest(
                `zalo_bot_connections/${encodeURIComponent(teacherId)}`,
                { headers: { 'X-Firebase-ETag': 'true' } },
            );
            const etag = response.headers.get('ETag');
            if (!response.ok || !etag || etag === '*') {
                await response.body?.cancel();
                fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
            }
            const parsed = await readBoundedJson(response, 256_000);
            return { etag, value: decodeOwnerRecord(teacherId, parsed) };
        },

        async replaceOwner(
            teacherId: string,
            previous: TeacherBotOwnerSnapshot,
            next: TeacherBotOwnerRecord,
        ): Promise<void> {
            if (!SAFE_ID_RE.test(teacherId)) fail('ZALO_CREDENTIAL_INVALID_REQUEST');
            if (next.generation !== previous.value.generation + 1) {
                fail('ZALO_CREDENTIAL_GENERATION_CONFLICT');
            }
            const response = await rtdbRequest(
                `zalo_bot_connections/${encodeURIComponent(teacherId)}`,
                {
                    method: 'PUT',
                    headers: {
                        'If-Match': previous.etag,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(next),
                },
            );
            await response.body?.cancel();
            if (response.status === 412) fail('ZALO_CREDENTIAL_GENERATION_CONFLICT');
            if (!response.ok) fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
        },

        async readBotIdClaim(
            providerBotId: string,
        ): Promise<{ readonly value: BotIdClaimRecord | null; readonly etag: string }> {
            if (!PROVIDER_BOT_ID_RE.test(providerBotId)) fail('ZALO_CREDENTIAL_INVALID_REQUEST');
            const response = await rtdbRequest(
                `zalo_bot_id_claims/${encodeURIComponent(providerBotId)}`,
                { headers: { 'X-Firebase-ETag': 'true' } },
            );
            const etag = response.headers.get('ETag');
            if (!response.ok || !etag || etag === '*') {
                await response.body?.cancel();
                fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
            }
            const parsed = await readBoundedJson(response, 8192);
            return { etag, value: decodeBotIdClaim(providerBotId, parsed) };
        },

        async reserveBotId(claim: BotIdClaimRecord): Promise<boolean> {
            if (
                !PROVIDER_BOT_ID_RE.test(claim.providerBotId) ||
                !SAFE_ID_RE.test(claim.teacherId) ||
                !SAFE_ID_RE.test(claim.connectionId)
            ) {
                fail('ZALO_CREDENTIAL_INVALID_REQUEST');
            }
            const response = await rtdbRequest(
                `zalo_bot_id_claims/${encodeURIComponent(claim.providerBotId)}`,
                {
                    method: 'PUT',
                    headers: {
                        'If-Match': 'null_etag',
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(claim),
                },
            );
            await response.body?.cancel();
            if (response.status === 412) return false;
            if (!response.ok) fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
            return true;
        },

        async releaseBotIdClaim(providerBotId: string, expectedConnectionId: string): Promise<boolean> {
            if (!PROVIDER_BOT_ID_RE.test(providerBotId) || !SAFE_ID_RE.test(expectedConnectionId)) {
                fail('ZALO_CREDENTIAL_INVALID_REQUEST');
            }
            const current = await this.readBotIdClaim(providerBotId);
            if (!current.value || current.value.connectionId !== expectedConnectionId) {
                return false;
            }
            const response = await rtdbRequest(
                `zalo_bot_id_claims/${encodeURIComponent(providerBotId)}`,
                {
                    method: 'DELETE',
                    headers: { 'If-Match': current.etag },
                },
            );
            await response.body?.cancel();
            if (response.status === 412) return false;
            if (!response.ok) fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
            return true;
        },

        async readConnectionIndex(connectionId: string): Promise<BotConnectionIndexRecord | null> {
            if (!SAFE_ID_RE.test(connectionId)) fail('ZALO_CREDENTIAL_INVALID_REQUEST');
            const response = await rtdbRequest(
                `zalo_bot_connection_index/${encodeURIComponent(connectionId)}`,
                {},
            );
            if (!response.ok) {
                await response.body?.cancel();
                fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
            }
            const parsed = await readBoundedJson(response, 8192);
            return decodeConnectionIndex(connectionId, parsed);
        },

        async writeConnectionIndex(record: BotConnectionIndexRecord): Promise<void> {
            if (
                !SAFE_ID_RE.test(record.connectionId) ||
                !SAFE_ID_RE.test(record.teacherId) ||
                !PROVIDER_BOT_ID_RE.test(record.providerBotId)
            ) {
                fail('ZALO_CREDENTIAL_INVALID_REQUEST');
            }
            const response = await rtdbRequest(
                `zalo_bot_connection_index/${encodeURIComponent(record.connectionId)}`,
                {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(record),
                },
            );
            await response.body?.cancel();
            if (!response.ok) fail('ZALO_CREDENTIAL_STORE_UNAVAILABLE');
        },

        sealBotToken: (input) => cipher.seal(input),
        openBotToken: (input) => cipher.open(input),
    };
}
