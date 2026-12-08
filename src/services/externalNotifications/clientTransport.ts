import type { ClientLookupFailure, CreateExternalNotificationClientOptions } from './clientTypes';

const DEFAULT_CLIENT_TIMEOUT_MS = 10_000;
const PRODUCTION_FIREBASE_PROJECT_ID = 'temp-a1437';
export const PRODUCTION_EXTERNAL_NOTIFICATION_WORKER_URL =
    'https://luyentap-external-notifications.iamhuwng.workers.dev';

function isProductionDefaultEnabled(): boolean {
    return (
        import.meta.env.MODE === 'production' &&
        import.meta.env.VITE_FIREBASE_PROJECT_ID === PRODUCTION_FIREBASE_PROJECT_ID &&
        import.meta.env.VITE_EXTERNAL_NOTIFICATIONS_ENABLED !== 'false'
    );
}

async function defaultGetIdToken(): Promise<string | null> {
    const { auth } = await import('../firebase');
    const currentUser = auth?.currentUser;
    if (!currentUser || typeof currentUser.getIdToken !== 'function') return null;
    return currentUser.getIdToken();
}

async function defaultCheckRestoreInProgress(): Promise<boolean> {
    const { isRestoreInProgress } = await import('../restoreGuard');
    return isRestoreInProgress();
}

export function createClientTransport(
    options: CreateExternalNotificationClientOptions = {},
) {
    const isEnabled = (): boolean => {
        if (options.enabled !== undefined) return options.enabled;
        if (import.meta.env.VITE_EXTERNAL_NOTIFICATIONS_ENABLED === 'true') return true;
        if (import.meta.env.VITE_EXTERNAL_NOTIFICATIONS_ENABLED === 'false') return false;
        return isProductionDefaultEnabled();
    };

    const getWorkerBaseUrl = (): string => {
        const raw =
            options.workerUrl ??
            import.meta.env.VITE_EXTERNAL_NOTIFICATION_WORKER_URL ??
            (isProductionDefaultEnabled() ? PRODUCTION_EXTERNAL_NOTIFICATION_WORKER_URL : '');
        return String(raw).trim().replace(/\/+$/, '');
    };

    const getIdToken = options.getIdToken ?? defaultGetIdToken;
    const checkRestore = options.checkRestoreInProgress ?? defaultCheckRestoreInProgress;
    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? DEFAULT_CLIENT_TIMEOUT_MS;

    async function safeIsRestoring(): Promise<{ ok: true; restoring: boolean } | { ok: false; error: string }> {
        try {
            return { ok: true, restoring: await checkRestore() };
        } catch (error) {
            return {
                ok: false,
                error:
                    error instanceof Error
                        ? `Failed to verify restore guard state: ${error.message}`
                        : 'Failed to verify restore guard state.',
            };
        }
    }

    async function requestJson<T>(
        method: 'GET' | 'POST' | 'PUT' | 'DELETE',
        path: string,
        body?: unknown,
    ): Promise<{ ok: true; data: T } | ({ ok: false } & ClientLookupFailure)> {
        if (!isEnabled()) {
            return { ok: false, status: 'disabled', error: 'External notifications feature flag is disabled.' };
        }
        const baseUrl = getWorkerBaseUrl();
        if (!baseUrl) {
            return { ok: false, status: 'error', error: 'External notification worker URL is not configured.' };
        }
        let token: string | null;
        try {
            token = await getIdToken();
        } catch (error) {
            return {
                ok: false,
                status: 'error',
                error: error instanceof Error ? error.message : 'Failed to obtain auth token.',
            };
        }
        if (!token) {
            return { ok: false, status: 'denied', error: 'Authenticated user session is required.' };
        }

        try {
            const response = await fetchImpl(`${baseUrl}${path}`, {
                method,
                signal: timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined,
                headers: {
                    Authorization: `Bearer ${token}`,
                    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
                },
                ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok) {
                const msg =
                    (payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
                        ? payload.error
                        : null) || `External notification worker returned HTTP ${response.status}.`;
                const code = payload && typeof payload === 'object' && typeof payload.code === 'string'
                    ? { code: payload.code }
                    : {};
                return { ok: false, error: msg, status: [401, 403].includes(response.status) ? 'denied' : 'error', ...code };
            }
            if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
                return { ok: false, status: 'error', error: 'External notification worker returned malformed JSON.' };
            }
            return { ok: true, data: payload as T };
        } catch (error) {
            return {
                ok: false,
                status: 'offline',
                error:
                    error instanceof Error
                        ? `External notification worker unreachable: ${error.message}`
                        : 'External notification worker unreachable.',
            };
        }
    }

    return { isEnabled, safeIsRestoring, requestJson };
}

export type ClientTransport = ReturnType<typeof createClientTransport>;
