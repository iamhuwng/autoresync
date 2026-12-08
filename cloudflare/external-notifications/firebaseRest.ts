import {
    assertRuntimeDatabaseUrl,
    assertRuntimeProject,
    type ExternalNotificationRuntimeMode,
} from './allowlist';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import type { TeacherBellNotification } from './storeTypes';

export interface CreateFirebaseRtdbStoreOptions {
    readonly projectId: string;
    readonly databaseUrl: string;
    readonly runtimeMode?: ExternalNotificationRuntimeMode;
    readonly getAccessToken: () => Promise<string>;
    readonly fetchImpl?: typeof fetch;
}

type FirestoreCollection = 'homework_assignments' | 'student_groups';

export function createFirebaseRest(options: CreateFirebaseRtdbStoreOptions) {
    const runtimeMode = options.runtimeMode ?? 'disposable-spare';
    const label = runtimeMode === 'production' ? 'Firebase' : 'Disposable Firebase';
    const projectId = assertRuntimeProject(options.projectId, runtimeMode, 'ExternalNotificationStore Firebase project');
    const databaseUrl = assertRuntimeDatabaseUrl(options.databaseUrl, runtimeMode);
    const fetchImpl: typeof fetch =
        options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

    async function request(url: string, init: RequestInit, quotaProject = false) {
        try {
            const headers = new Headers(init.headers);
            headers.set('Authorization', `Bearer ${await options.getAccessToken()}`);
            if (quotaProject && runtimeMode !== 'production') headers.set('x-goog-user-project', projectId);
            return await fetchImpl(url, { ...init, headers, redirect: 'manual' });
        } catch {
            throw new ServiceHttpError(503, 'UPSTREAM_LOOKUP_FAILED', `${label} is temporarily unavailable.`);
        }
    }

    function rtdbUrl(path: string, write = false) {
        const url = new URL(`/${path}.json`, databaseUrl);
        if (path.includes('..') || path.includes('?') || path.includes('#') ||
            url.origin !== databaseUrl || (write && !url.pathname.startsWith('/external_notifications/'))) {
            throw new Error('Invalid external notification database path.');
        }
        return url.href;
    }

    async function readJson<T>(response: Response): Promise<T | null> {
        if (response.status === 404) return null;
        if (response.ok) {
            try {
                return (await response.json()) as T | null;
            } catch {
                // An invalid upstream response is an outage for the caller.
            }
        }
        throw new ServiceHttpError(503, 'UPSTREAM_LOOKUP_FAILED', `${label} lookup failed.`);
    }

    async function putRtdbRecord(url: string, data: unknown, etag?: string): Promise<boolean> {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (etag) headers['If-Match'] = etag;
        const response = await request(url, { method: 'PUT', headers, body: JSON.stringify(data) });
        if (response.ok) return true;
        if (etag && response.status === 412) return false;
        throw new ServiceHttpError(503, 'UPSTREAM_WRITE_FAILED', `${label} write failed.`);
    }

    return {
        async rtdbGet<T>(path: string): Promise<T | null> {
            return readJson<T>(await request(rtdbUrl(path), { method: 'GET' }));
        },

        async rtdbQueryByChild<T>(path: string, childKey: string, equalToValue: string): Promise<T | null> {
            const url = new URL(rtdbUrl(path));
            url.searchParams.set('orderBy', JSON.stringify(childKey));
            url.searchParams.set('equalTo', JSON.stringify(equalToValue));
            return readJson<T>(await request(url.href, { method: 'GET' }));
        },

        async readWithEtag<T>(path: string) {
            const response = await request(rtdbUrl(path), { headers: { 'X-Firebase-ETag': 'true' } });
            const data = await readJson<T>(response);
            const etag = response.headers.get('etag') ?? (data === null ? 'null_etag' : null);
            if (!etag) throw new ServiceHttpError(503, 'UPSTREAM_LOOKUP_FAILED', 'Firebase revision is unavailable.');
            return { data, etag };
        },

        async rtdbPut(path: string, data: unknown, etag?: string) {
            return putRtdbRecord(rtdbUrl(path, true), data, etag);
        },

        async writeTeacherBellNotification(teacherId: string, notificationId: string, record: TeacherBellNotification) {
            const owner = assertSafeId(teacherId, 'teacherId');
            const id = assertSafeId(notificationId, 'notificationId');
            await putRtdbRecord(rtdbUrl(`notifications/${owner}/${id}`), record, 'null_etag');
        },

        async readDocument(collection: FirestoreCollection, id: string, fields: readonly string[]) {
            const projectPath = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
            const url = new URL(`${projectPath}/${collection}/${id}`);
            for (const field of fields) url.searchParams.append('mask.fieldPaths', field);
            const doc = await readJson<{ fields?: Record<string, unknown> }>(
                await request(url.href, { method: 'GET' }, true),
            );
            return doc === null ? null : doc.fields ?? {};
        },

        async lookupAuthUser(studentId: string) {
            const url = `https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:lookup`;
            const result = await readJson<{ users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }> }>(
                await request(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ localId: [studentId] }),
                }, true),
            );
            return result?.users?.find(user => user.localId === studentId) ?? null;
        },
    };
}

export type FirebaseRest = ReturnType<typeof createFirebaseRest>;
