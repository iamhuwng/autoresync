/**
 * Production Cloudflare Worker Entrypoint — External Notifications (Zalo)
 *
 * Deployed as `luyentap-external-notifications` (`cloudflare/wrangler.external-notifications.jsonc`).
 * - Verifies Firebase Auth Bearer JWTs against `temp-a1437` JWKS.
 * - Resolves caller role & active status authoritatively from RTDB `/users/{uid}`.
 * - Uses least-privilege Google Service Account OAuth2 tokens (`jose`) for RTDB, Firestore, and Auth lookups.
 * - Operates in BYO Teacher Zalo Bot mode using an isolated Zalo credential-store RTDB project.
 */

import { importPKCS8, SignJWT } from 'jose';
import { createFirebaseVerifier } from './src/upload-worker/firebase-verification.js';
import {
    PRODUCTION_APP_ORIGIN,
    PRODUCTION_FIREBASE_PROJECT_ID,
    PRODUCTION_RTDB_ORIGIN,
    assertProductionDatabaseUrl,
    assertProductionProject,
    createExternalNotificationHttpHandler,
    createExternalNotificationService,
    createFirebaseRtdbExternalNotificationStore,
    createProductionEmailFallbackAdapter,
    createZaloCredentialStore,
    ServiceHttpError,
    type AuthenticatedCaller,
    type CallerRole,
    type ZaloCredentialStore,
} from './external-notifications';

export interface ExternalNotificationsWorkerEnv {
    readonly EXTERNAL_NOTIFICATIONS_ENV: string;
    readonly FIREBASE_PROJECT_ID: string;
    readonly FIREBASE_DB_URL: string;
    readonly APP_BASE_URL?: string;
    readonly EXTERNAL_NOTIFICATIONS_SERVICE_IDENTITY: string;
    readonly EXTERNAL_NOTIFICATIONS_GOOGLE_SA_KEY: string;
    readonly ZALO_CREDENTIAL_ENVIRONMENT?: string;
    readonly ZALO_CREDENTIAL_STORE_PROJECT_ID?: string;
    readonly ZALO_CREDENTIAL_STORE_DATABASE_URL?: string;
    readonly ZALO_CREDENTIAL_STORE_SERVICE_ACCOUNT?: string;
    readonly ZALO_BOT_ENCRYPTION_KEYRING?: string;
    readonly ZALO_WEBHOOK_BASE_URL?: string;
}

export const PRODUCTION_ALLOWED_ORIGIN_PATTERN =
    /^https:\/\/(?:hocthem\.net|(?:www|app|kahoot|portal)\.hocthem\.net|mstu\.work|(?:app|kahoot|portal)\.mstu\.work|kahut1\.(?:web\.app|firebaseapp\.com)|temp-a1437\.(?:web\.app|firebaseapp\.com))$/u;

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const OAUTH_SCOPES = [
    'https://www.googleapis.com/auth/firebase.database',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/datastore',
    'https://www.googleapis.com/auth/identitytoolkit',
].join(' ');

interface ServiceAccountKey {
    readonly client_email?: string;
    readonly private_key?: string;
}

let cachedKeyJson = '';
let cachedPrivateKey: Awaited<ReturnType<typeof importPKCS8>> | undefined;
let cachedAccessToken: { readonly value: string; readonly expiresAt: number } | undefined;

export function clearExternalNotificationsTokenCache(): void {
    cachedKeyJson = '';
    cachedPrivateKey = undefined;
    cachedAccessToken = undefined;
}

async function mintGoogleAccessToken(
    env: ExternalNotificationsWorkerEnv,
    fetchImpl: typeof fetch,
): Promise<string> {
    if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 30_000) {
        return cachedAccessToken.value;
    }

    const keyJson = String(env.EXTERNAL_NOTIFICATIONS_GOOGLE_SA_KEY ?? '').trim();
    const expectedIdentity = String(env.EXTERNAL_NOTIFICATIONS_SERVICE_IDENTITY ?? '').trim();
    if (!keyJson || !expectedIdentity) {
        throw new Error('Missing external notifications service account configuration.');
    }

    let parsed: ServiceAccountKey;
    try {
        parsed = JSON.parse(keyJson) as ServiceAccountKey;
    } catch {
        throw new Error('Invalid external notifications service account JSON.');
    }

    if (!parsed.private_key || parsed.client_email !== expectedIdentity) {
        throw new Error('Service account key does not match EXTERNAL_NOTIFICATIONS_SERVICE_IDENTITY.');
    }

    if (cachedKeyJson !== keyJson || !cachedPrivateKey) {
        cachedPrivateKey = await importPKCS8(parsed.private_key, 'RS256');
        cachedKeyJson = keyJson;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const assertion = await new SignJWT({ scope: OAUTH_SCOPES })
        .setProtectedHeader({ alg: 'RS256' })
        .setIssuer(parsed.client_email)
        .setSubject(parsed.client_email)
        .setAudience(OAUTH_TOKEN_URL)
        .setIssuedAt(nowSec)
        .setExpirationTime(nowSec + 3600)
        .sign(cachedPrivateKey);

    const response = await fetchImpl(OAUTH_TOKEN_URL, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion,
        }),
    });

    if (!response.ok) {
        throw new Error(`Google OAuth token exchange failed (HTTP ${response.status}).`);
    }

    const payload = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof payload.access_token !== 'string' || !payload.access_token) {
        throw new Error('Google OAuth response omitted access_token.');
    }

    const expiresInSec = typeof payload.expires_in === 'number' && Number.isFinite(payload.expires_in)
        ? payload.expires_in
        : 3600;
    cachedAccessToken = {
        value: payload.access_token,
        expiresAt: Date.now() + expiresInSec * 1000,
    };
    return cachedAccessToken.value;
}

function normalizeCallerRole(value: unknown): CallerRole | null {
    if (value === 'teacher' || value === 'student' || value === 'super_admin' || value === 'admin') {
        return value;
    }
    return null;
}

function resolveAppOrigin(raw: string | undefined): string {
    const candidate = String(raw ?? PRODUCTION_APP_ORIGIN).trim().replace(/\/+$/, '');
    const parsed = new URL(candidate);
    if (!PRODUCTION_ALLOWED_ORIGIN_PATTERN.test(parsed.origin)) {
        throw new Error(`Refusing APP_BASE_URL "${candidate}". Production requires an approved production origin.`);
    }
    return parsed.origin;
}

export interface CreateExternalNotificationsWorkerOptions {
    readonly fetchImpl?: typeof fetch;
    readonly getAccessToken?: (env: ExternalNotificationsWorkerEnv) => Promise<string>;
    readonly credentialStore?: ZaloCredentialStore;
    readonly verifyAuthHeader?: (
        authHeader: string | null,
        env: ExternalNotificationsWorkerEnv,
    ) => Promise<{ valid: boolean; uid?: string; email?: string; reason?: string }>;
    readonly now?: () => number;
}

function createLazyCredentialStore(
    env: ExternalNotificationsWorkerEnv,
    fetchImpl: typeof fetch,
): ZaloCredentialStore {
    let instance: ZaloCredentialStore | undefined;
    const getStore = () => (instance ??= createZaloCredentialStore(env, fetchImpl));
    return {
        readOwner: (teacherId) => getStore().readOwner(teacherId),
        replaceOwner: (teacherId, previous, next) => getStore().replaceOwner(teacherId, previous, next),
        readBotIdClaim: (providerBotId) => getStore().readBotIdClaim(providerBotId),
        reserveBotId: (claim) => getStore().reserveBotId(claim),
        releaseBotIdClaim: (providerBotId, expectedConnectionId) =>
            getStore().releaseBotIdClaim(providerBotId, expectedConnectionId),
        readConnectionIndex: (connectionId) => getStore().readConnectionIndex(connectionId),
        writeConnectionIndex: (record) => getStore().writeConnectionIndex(record),
        sealBotToken: (input) => getStore().sealBotToken(input),
        openBotToken: (input) => getStore().openBotToken(input),
    };
}

export function createExternalNotificationsWorkerHandler(
    options: CreateExternalNotificationsWorkerOptions = {},
) {
    const fetchImpl: typeof fetch =
        options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    const defaultVerifier = createFirebaseVerifier();

    return async function handleWorkerRequest(
        request: Request,
        env: ExternalNotificationsWorkerEnv,
    ): Promise<Response> {
        if (String(env.EXTERNAL_NOTIFICATIONS_ENV ?? '').trim() !== 'production') {
            return new Response(
                JSON.stringify({ status: 'error', code: 'MISCONFIGURED', error: 'Worker requires EXTERNAL_NOTIFICATIONS_ENV=production.' }),
                { status: 500, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
            );
        }

        const projectId = assertProductionProject(
            env.FIREBASE_PROJECT_ID || PRODUCTION_FIREBASE_PROJECT_ID,
            'ExternalNotificationsWorker FIREBASE_PROJECT_ID',
        );
        const databaseUrl = assertProductionDatabaseUrl(env.FIREBASE_DB_URL || PRODUCTION_RTDB_ORIGIN);
        const appOrigin = resolveAppOrigin(env.APP_BASE_URL);

        const getAccessToken = () =>
            options.getAccessToken
                ? options.getAccessToken(env)
                : mintGoogleAccessToken(env, fetchImpl);

        const store = createFirebaseRtdbExternalNotificationStore({
            projectId,
            databaseUrl,
            runtimeMode: 'production',
            getAccessToken,
            fetchImpl,
        });

        const credentialStore =
            options.credentialStore ?? createLazyCredentialStore(env, fetchImpl);
        const webhookBaseUrl = String(
            env.ZALO_WEBHOOK_BASE_URL ?? 'https://notifications.hocthem.net',
        ).trim().replace(/\/+$/u, '');

        const emailAdapter = createProductionEmailFallbackAdapter();

        const service = createExternalNotificationService({
            store,
            credentialStore,
            webhookBaseUrl,
            runtimeMode: 'production',
            fetchImpl,
            emailAdapter,
            appOrigin,
            automatedRemindersConfigured: false,
            now: options.now,
        });

        const verifyAuth =
            options.verifyAuthHeader ??
            ((authHeader: string | null, workerEnv: ExternalNotificationsWorkerEnv) =>
                defaultVerifier.verifyAuthorizationHeader(authHeader, workerEnv));

        const authenticate = async (req: Request): Promise<AuthenticatedCaller | null> => {
            const verified = await verifyAuth(req.headers.get('Authorization'), env);
            if (!verified.valid) {
                if (verified.reason === 'jwks_unavailable') {
                    throw new ServiceHttpError(
                        503,
                        'AUTH_JWKS_UNAVAILABLE',
                        'Authentication verification service is temporarily unavailable.',
                    );
                }
                return null;
            }
            if (!verified.uid) return null;

            let accessToken: string;
            try {
                accessToken = await getAccessToken();
            } catch {
                throw new ServiceHttpError(
                    503,
                    'AUTH_OAUTH_UNAVAILABLE',
                    'Authentication service is temporarily unavailable.',
                );
            }

            const userUrl = new URL(`/users/${encodeURIComponent(verified.uid)}.json`, databaseUrl);
            let userResp: Response;
            try {
                userResp = await fetchImpl(userUrl.href, {
                    method: 'GET',
                    redirect: 'manual',
                    headers: { Authorization: `Bearer ${accessToken}` },
                });
            } catch {
                throw new ServiceHttpError(
                    503,
                    'AUTH_PROFILE_LOOKUP_FAILED',
                    'Authentication profile lookup is temporarily unavailable.',
                );
            }
            if (!userResp.ok) {
                throw new ServiceHttpError(
                    503,
                    'AUTH_PROFILE_LOOKUP_FAILED',
                    'Authentication profile lookup is temporarily unavailable.',
                );
            }

            let userRecord: {
                role?: unknown;
                status?: unknown;
                email?: unknown;
            } | null;
            try {
                userRecord = (await userResp.json()) as {
                    role?: unknown;
                    status?: unknown;
                    email?: unknown;
                } | null;
            } catch {
                throw new ServiceHttpError(
                    503,
                    'AUTH_PROFILE_LOOKUP_FAILED',
                    'Authentication profile lookup is temporarily unavailable.',
                );
            }
            if (!userRecord || typeof userRecord !== 'object') return null;
            if (typeof userRecord.status === 'string' && userRecord.status !== 'active') return null;

            const role = normalizeCallerRole(userRecord.role);
            if (!role) return null;

            return {
                uid: verified.uid,
                role,
                email:
                    typeof userRecord.email === 'string' && userRecord.email.trim()
                        ? userRecord.email.trim()
                        : verified.email,
            };
        };

        const httpHandler = createExternalNotificationHttpHandler({
            service,
            authenticate,
            allowedOriginPattern: PRODUCTION_ALLOWED_ORIGIN_PATTERN,
            projectId,
        });

        return httpHandler(request);
    };
}

const defaultHandler = createExternalNotificationsWorkerHandler();

export default {
    fetch(request: Request, env: ExternalNotificationsWorkerEnv): Promise<Response> {
        return defaultHandler(request, env);
    },
};
