import { expect, it, vi } from 'vitest';
import {
    createFirebaseRtdbExternalNotificationStore,
    PRODUCTION_FIREBASE_PROJECT_ID,
    PRODUCTION_RTDB_ORIGIN,
    ZALO_DISPOSABLE_PROJECT_ID,
} from '../external-notifications/index';

const project = ZALO_DISPOSABLE_PROJECT_ID;
const databaseUrl = `https://${project}-default-rtdb.asia-southeast1.firebasedatabase.app`;

function makeStore(respond: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => respond(new URL(String(input)), init));
    const store = createFirebaseRtdbExternalNotificationStore({
        projectId: project, databaseUrl, fetchImpl, getAccessToken: async () => 'test-access-token',
    });
    return { store, fetchImpl };
}

it('inserts a teacher inbox record conditionally so a repeat cannot reset the read state', async () => {
    const record = {
        id: 'audit-1', type: 'warning', title: 'Zalo group connection updated',
        message: 'An administrator revoked the connection.', read: false, createdAt: 5000, link: '/profile',
    } as const;
    let stored: { read: boolean } | undefined;
    const { store } = makeStore((url, init) => {
        expect(url.pathname).toBe('/notifications/teacher-1/audit-1.json');
        expect(init?.method).toBe('PUT');
        expect(new Headers(init?.headers).get('If-Match')).toBe('null_etag');
        if (stored) return new Response(null, { status: 412 });
        stored = JSON.parse(String(init?.body));
        return Response.json(stored);
    });
    await store.writeTeacherBellNotification?.('teacher-1', record.id, record);
    expect(stored).toEqual(record);
    if (!stored) throw new Error('Teacher notification was not written');
    stored.read = true;
    await store.writeTeacherBellNotification?.('teacher-1', record.id, record);
    expect(stored.read).toBe(true);
});

it('reads the canonical homework owner and assignment time using the disposable quota project', async () => {
    const { store, fetchImpl } = makeStore((url, init) => {
        expect(url.pathname).toContain(`/projects/${project}/databases/(default)/documents/homework_assignments/hw1`);
        expect(new Headers(init?.headers).get('x-goog-user-project')).toBe(project);
        return Response.json({ fields: {
            createdBy: { stringValue: 'teacher-1' },
            createdAt: { integerValue: '1600000000000' },
            scheduling: { mapValue: { fields: { availableFrom: { timestampValue: '2026-12-01T00:00:00Z' } } } },
        } });
    });
    await expect(store.readHomework('hw1')).resolves.toEqual({
        ownerTeacherId: 'teacher-1', assignedAt: 1_600_000_000_000, scheduledAvailableFrom: Date.UTC(2026, 11, 1), dueAt: null,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it('falls back on missing homework only, and never looks up delivery runs for ownership', async () => {
    const paths: string[] = [];
    const { store } = makeStore(url => {
        paths.push(url.pathname);
        if (url.hostname === 'firestore.googleapis.com') return new Response(null, { status: 404 });
        if (url.pathname === '/thcs_homework/hw1.json') return Response.json({ teacherId: 'teacher-2' });
        return Response.json(null);
    });
    await expect(store.readHomeworkOwner('hw1')).resolves.toBe('teacher-2');
    await expect(store.readHomeworkOwner('deleted')).resolves.toBeNull();
    expect(paths).toContain('/homework/deleted.json');
    expect(paths).toContain('/thcs_homework/deleted.json');
    expect(paths).not.toContainEqual(expect.stringContaining('/external_notifications/'));
});

it('returns a clean 503 on upstream authorization and transport failures', async () => {
    const rejected = makeStore(() => new Response('private error body', { status: 403 }));
    await expect(rejected.store.readHomeworkOwner('hw1')).rejects.toMatchObject({ statusCode: 503, code: 'UPSTREAM_LOOKUP_FAILED' });
    expect(rejected.fetchImpl).toHaveBeenCalledTimes(1);
    const offline = makeStore(() => { throw new Error('private transport configuration'); });
    await expect(offline.store.readEntityOwner('class', 'cls1')).rejects.toMatchObject({ statusCode: 503, code: 'UPSTREAM_LOOKUP_FAILED' });
});

it('takes canonical class and saved-group ownership ahead of connection history and reads saved membership', async () => {
    const { store, fetchImpl } = makeStore(url => {
        if (url.pathname === '/classes/cls1.json') return Response.json({ createdBy: 'teacher-2' });
        if (url.pathname.endsWith('/student_groups/grp1')) return Response.json({ fields: {
            teacherId: { stringValue: 'teacher-2' },
            studentIds: { arrayValue: { values: [{ stringValue: 'stu-1' }, { stringValue: 'stu-2' }] } },
        } });
        throw new Error('Unexpected request');
    });
    await expect(store.readEntityOwner('class', 'cls1')).resolves.toBe('teacher-2');
    await expect(store.readEntityOwner('saved_group', 'grp1')).resolves.toBe('teacher-2');
    await expect(store.readSavedGroupStudentIds('grp1')).resolves.toEqual(['stu-1', 'stu-2']);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
});

it('reads only active class members and treats absent, deleted, or archived class rosters as empty', async () => {
    const { store } = makeStore(url => {
        if (url.pathname === '/classes/empty/students.json' || url.pathname === '/classes/empty/status.json') return Response.json(null);
        if (url.pathname === '/classes/deleted/status.json') return Response.json('deleted');
        if (url.pathname === '/classes/deleted/students.json') return Response.json({ 'row-1': { uid: 'ghost-student', status: 'active' } });
        if (url.pathname === '/classes/archived/status.json') return Response.json('archived');
        if (url.pathname === '/classes/archived/students.json') return Response.json({ 'row-1': { uid: 'old-student', status: 'active' } });
        if (url.pathname === '/classes/malformed/status.json') return Response.json(123);
        if (url.pathname === '/classes/malformed/students.json') return Response.json({ 'row-1': { uid: 'bad-status-student', status: 'active' } });
        if (url.pathname === '/classes/cls1/status.json') return Response.json('active');
        expect(url.pathname).toBe('/classes/cls1/students.json');
        return Response.json({
            'row-1': { uid: 'active-student', status: 'active' },
            'row-2': { uid: 'pending-student', status: 'pending_approval' },
            'row-3': { uid: 'removed-student', status: 'removed' },
            'legacy-student': { name: 'Legacy active student' },
        });
    });
    await expect(store.readClassStudentIds('cls1')).resolves.toEqual(['active-student', 'legacy-student']);
    await expect(store.readClassStudentIds('empty')).resolves.toEqual([]);
    await expect(store.readClassStudentIds('deleted')).resolves.toEqual([]);
    await expect(store.readClassStudentIds('archived')).resolves.toEqual([]);
    await expect(store.readClassStudentIds('malformed')).resolves.toEqual([]);
});

it.each([true, false])('uses Auth verified email (emailVerified=%s) when the server-owned record is absent', async verified => {
    const { store } = makeStore((url, init) => {
        if (url.pathname.startsWith('/users/')) return Response.json({
            displayName: 'Student', email: 'untrusted@test.com', emailVerified: true,
        });
        if (url.pathname.startsWith('/external_notifications/verified_emails/')) return Response.json(null);
        expect(url.pathname).toBe(`/v1/projects/${project}/accounts:lookup`);
        expect(new Headers(init?.headers).get('x-goog-user-project')).toBe(project);
        expect(JSON.parse(String(init?.body))).toEqual({ localId: ['stu-1'] });
        return Response.json({ users: [{ localId: 'stu-1', email: 'verified@example.test', emailVerified: verified }] });
    });
    await expect(store.readStudentUserInfo('stu-1')).resolves.toEqual({
        displayName: 'Student', verifiedEmail: verified ? 'verified@example.test' : undefined,
    });
});

it('prefers the server-owned verified email and skips the Auth lookup when available', async () => {
    const { store, fetchImpl } = makeStore(url => Response.json(url.pathname.startsWith('/users/')
        ? { displayName: 'Student' } : { email: 'server@example.test' }));
    await expect(store.readStudentUserInfo('stu-1')).resolves.toEqual({
        displayName: 'Student', verifiedEmail: 'server@example.test',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
});

it('omits x-goog-user-project in production service-account mode, uses redirect manual, and parses Firestore homework target', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(init?.redirect).toBe('manual');
        expect(new Headers(init?.headers).get('x-goog-user-project')).toBeNull();
        const url = new URL(String(input));
        if (url.pathname.endsWith('/homework_assignments/hw-prod')) {
            return Response.json({
                fields: {
                    createdBy: { stringValue: 'teacher-1' },
                    createdAt: { integerValue: '1700000000000' },
                    target: {
                        mapValue: {
                            fields: {
                                type: { stringValue: 'group' },
                                groupId: { stringValue: 'grp-1' },
                                studentIds: { arrayValue: { values: [{ stringValue: 'stu-1' }, { stringValue: 'stu-2' }] } },
                            },
                        },
                    },
                },
            });
        }
        if (url.pathname.endsWith('/accounts:lookup')) {
            return Response.json({ users: [{ localId: 'stu-1', email: 's1@example.com', emailVerified: true }] });
        }
        return Response.json(null);
    });

    const prodStore = createFirebaseRtdbExternalNotificationStore({
        projectId: PRODUCTION_FIREBASE_PROJECT_ID,
        databaseUrl: PRODUCTION_RTDB_ORIGIN,
        runtimeMode: 'production',
        fetchImpl,
        getAccessToken: async () => 'sa-prod-token',
    });

    await expect(prodStore.readHomework('hw-prod')).resolves.toEqual({
        ownerTeacherId: 'teacher-1',
        assignedAt: 1_700_000_000_000,
        scheduledAvailableFrom: undefined,
        dueAt: null,
        target: { type: 'group', groupId: 'grp-1', studentIds: ['stu-1', 'stu-2'] },
    });
    await expect(prodStore.readStudentUserInfo('stu-1')).resolves.toEqual({
        displayName: undefined,
        verifiedEmail: 's1@example.com',
    });
});

it('detects Book Homework compatibility projections and resolves teacher student IDs via indexed RTDB query', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/homework_assignments/hw-book')) {
            return Response.json({
                fields: {
                    createdBy: { stringValue: 'teacher-1' },
                    createdAt: { integerValue: '1700000000000' },
                    assignmentKind: { stringValue: 'book_homework_compatibility' },
                    materialType: { stringValue: 'book' },
                    target: {
                        mapValue: {
                            fields: {
                                type: { stringValue: 'students' },
                                studentIds: { arrayValue: { values: [{ stringValue: 'stu-1' }] } },
                            },
                        },
                    },
                },
            });
        }
        if (url.pathname === '/classes.json') {
            expect(url.searchParams.get('orderBy')).toBe('"createdBy"');
            expect(url.searchParams.get('equalTo')).toBe('"teacher-1"');
            return Response.json({
                cls1: { createdBy: 'teacher-1', status: 'active', students: { r1: { uid: 'stu-1', status: 'active' }, r2: { uid: 'stu-removed', status: 'removed' } } },
                clsDeleted: { createdBy: 'teacher-1', status: 'deleted', students: { r3: { uid: 'stu-del', status: 'active' } } },
            });
        }
        return Response.json(null);
    });

    const prodStore = createFirebaseRtdbExternalNotificationStore({
        projectId: PRODUCTION_FIREBASE_PROJECT_ID,
        databaseUrl: PRODUCTION_RTDB_ORIGIN,
        runtimeMode: 'production',
        fetchImpl,
        getAccessToken: async () => 'sa-prod-token',
    });

    await expect(prodStore.readHomework('hw-book')).resolves.toMatchObject({
        ownerTeacherId: 'teacher-1',
        isBookHomework: true,
        target: { type: 'students', studentIds: ['stu-1'] },
    });
    await expect(prodStore.readTeacherStudentIds?.('teacher-1')).resolves.toEqual(['stu-1']);
});
