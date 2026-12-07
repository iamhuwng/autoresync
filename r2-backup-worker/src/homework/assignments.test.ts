import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerEnv } from '../types';
import { verifyFirebaseToken } from '../auth/firebase-auth';
import { getFirebaseAccessToken } from '../auth/google-oauth';
import { handleCreateHomeworkAssignment } from './assignments';

vi.mock('../auth/firebase-auth', async (importOriginal) => ({
    ...await importOriginal<typeof import('../auth/firebase-auth')>(),
    verifyFirebaseToken: vi.fn(),
}));

vi.mock('../auth/google-oauth', () => ({
    getFirebaseAccessToken: vi.fn(),
}));

const env = {
    FIREBASE_PROJECT_ID: 'temp-a1437',
    FIREBASE_DB_URL: 'https://db.example.test',
    GOOGLE_SA_KEY: '{}',
} as WorkerEnv;

const classRecord = {
    id: 'class-1',
    name: 'Class 1',
    teacherId: 'teacher-1',
    students: {
        'student-1': { uid: 'student-1', name: 'Student One' },
        'student-2': { uid: 'student-2', name: 'Student Two' },
    },
};

const baseConfig = {
    timerMinutes: null,
    maxAttempts: null,
    feedbackTiming: 'after_completion',
    lateSubmissionAllowed: false,
};

const assignmentBody = (overrides: Record<string, unknown> = {}) => ({
    contentRef: { contentKind: 'ielts_reading', contentId: 'ielts-reading-1' },
    target: { type: 'class', classId: 'class-1', className: 'Class 1' },
    config: baseConfig,
    dueDate: 1780000000000,
    availableFrom: 1779900000000,
    instructions: 'Read before Friday.',
    tags: ['practice'],
    ...overrides,
});

const requestFor = (body: unknown, auth = 'Bearer teacher-token') => new Request(
    'https://worker.example.test/api/homework/assignments',
    {
        method: 'POST',
        headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
    },
);

const requestWithoutAuth = (body: unknown) => new Request(
    'https://worker.example.test/api/homework/assignments',
    {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
    },
);

const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });

const makeTestRecord = (input: {
    id: string;
    skill: string;
    testType?: string;
    title?: string;
    status?: string;
    published?: boolean;
    isComplete?: boolean;
    ownerId?: string;
    isPublic?: boolean;
    deliveryProjectionReady?: boolean;
    omitDeliveryProjectionReady?: boolean;
}) => ({
    id: input.id,
    title: input.title ?? input.id,
    testType: input.testType ?? 'IELTS',
    skill: input.skill,
    status: input.status ?? 'published',
    published: input.published ?? true,
    isComplete: input.isComplete ?? true,
    ownerId: input.ownerId ?? 'teacher-1',
    isPublic: input.isPublic ?? false,
    solo_enabled: true,
    ...(!input.omitDeliveryProjectionReady ? { deliveryProjectionReady: input.deliveryProjectionReady ?? true } : {}),
    questionCount: 3,
    questions: [{ id: 'q1' }],
});

const makeFetchMock = (records: Map<string, unknown>, failures: { firestoreStatus?: number; grantStatus?: number } = {}) => {
    const firestoreWrites: unknown[] = [];
    const rtdbWrites: Array<{ path: string; body: unknown }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';

        if (url.hostname === 'db.example.test' || url.origin === 'http://localhost:9000') {
            const path = decodeURIComponent(url.pathname.replace(/^\//, '').replace(/\.json$/, ''));
            if (method === 'GET') {
                return json(records.has(path) ? records.get(path) : null);
            }
            if (method === 'PUT' || method === 'PATCH') {
                rtdbWrites.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
                if (path.startsWith('homework_test_access/') && failures.grantStatus) {
                    return json({ error: 'Grant write failed' }, failures.grantStatus);
                }
                return json({ ok: true });
            }
        }

        if (url.hostname === 'firestore.googleapis.com' || url.origin === 'http://localhost:8080') {
            expect(method).toBe('POST');
            firestoreWrites.push(init?.body ? JSON.parse(String(init.body)) : null);
            if (failures.firestoreStatus) {
                return json({ error: 'Assignment create failed' }, failures.firestoreStatus);
            }
            return json({
                name: 'projects/temp-a1437/databases/(default)/documents/homework_assignments/hw-1',
            });
        }

        throw new Error(`Unexpected fetch ${method} ${url.toString()}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return { fetchMock, firestoreWrites, rtdbWrites };
};

const okRecords = (contentRecord = makeTestRecord({ id: 'ielts-reading-1', skill: 'Reading' })) => new Map<string, unknown>([
    ['users/teacher-1', { role: 'teacher', uid: 'teacher-1' }],
    ['classes/class-1', classRecord],
    ['tests/ielts-reading-1', contentRecord],
    ['student_safe_tests/' + contentRecord.id, { id: contentRecord.id, title: contentRecord.title, testType: contentRecord.testType, skill: contentRecord.skill, questions: [{ id: 'q1' }] }],
]);

const recordsForTestContent = (contentRecord: ReturnType<typeof makeTestRecord>) => {
    const records = okRecords(contentRecord);
    records.delete('tests/ielts-reading-1');
    records.set('tests/' + contentRecord.id, contentRecord);
    return records;
};

const firestoreFields = (write: unknown): Record<string, any> =>
    ((write as { fields?: Record<string, any> })?.fields ?? {});

const nativeListeningRecords = () => new Map<string, any>([
    ['users/teacher-1', { role: 'teacher' }],
    ['classes/class-1', classRecord],
    ['tests/native-listening', { versionId: 'version-1' }],
    ['listening_authoring/versions/version-1', {
        recordType: 'published-version', versionId: 'version-1', testId: 'native-listening', ownerId: 'teacher-1',
        document: { title: 'Canonical Listening', skill: 'listening', isPublic: false, audioSections: [{ assetId: 'asset-1' }] },
        archive: { state: 'active' }, compatibility: { frozenLegacyVersion1: false }, assetIds: { 'asset-1': true },
    }],
    ['media_assets/asset-1', {
        assetId: 'asset-1', ownerId: 'teacher-1', state: 'committed',
        durableKey: 'assessment-assets/listening/teacher-1/asset-1.mp3',
        references: { versions: { 'version-1': true } },
    }],
]);

const nativeListeningBody = (version?: string) => assignmentBody({
    contentRef: { contentKind: 'ielts_listening', contentId: 'native-listening', ...(version ? { version } : {}) },
});

describe('homework assignment Worker route', () => {
    beforeEach(() => {
        vi.mocked(verifyFirebaseToken).mockResolvedValue({
            valid: true,
            uid: 'teacher-1',
            name: 'Teacher One',
            email: 'teacher@example.test',
        });
        vi.mocked(getFirebaseAccessToken).mockResolvedValue('google-token');
    });

    it('pins canonical native Listening and atomically retains audio with server-only recipient grants', async () => {
        const { rtdbWrites, firestoreWrites } = makeFetchMock(nativeListeningRecords());
        const response = await handleCreateHomeworkAssignment(requestFor(nativeListeningBody()), env);
        const body = await response.json() as any;
        expect(response.status).toBe(201);
        expect(body.contentRef).toEqual({ contentKind: 'ielts_listening', contentId: 'native-listening', version: 'version-1', title: 'Canonical Listening' });
        const assignmentId = body.assignmentId;
        expect(rtdbWrites).toEqual([{ path: '', body: {
            ['media_assets/asset-1/references/assignments/' + assignmentId]: true,
            ...Object.fromEntries(['student-1', 'student-2'].map(studentId => [
                'homework_test_access/native-listening/' + studentId + '/' + assignmentId,
                { contentKind: 'ielts_listening', versionId: 'version-1', teacherId: 'teacher-1', assetIds: ['asset-1'], createdAt: expect.any(Number) },
            ])),
        } }]);
        expect(firestoreFields(firestoreWrites[0]).contentRef.mapValue.fields.version.stringValue).toBe('version-1');
    });

    it('retains an opaque B2 asset for an owner’s private local Listening homework', async () => {
        const records = nativeListeningRecords();
        records.set('classes', { 'class-1': classRecord });
        Object.assign(records.get('tests/native-listening'), { ownerId: 'teacher-1' });
        const version = records.get('listening_authoring/versions/version-1');
        version.sourceDraftId = 'draft-1';
        version.document.type = 'IELTS';
        version.document.audioSections = [{ number: 1, externalAudio: { assetId: 'asset-1', scope: 'section' } }];
        records.set('media_assets/asset-1', {
            assetId: 'asset-1', canonicalAssetId: 'asset-1', ownerId: 'teacher-1', state: 'committed',
            storageProvider: 'b2', sourceDraftId: 'draft-1', sectionNumber: 1,
            references: { versions: { 'version-1': true }, tests: { 'native-listening': true } },
        });
        const fixture = makeFetchMock(records);
        const local = { ...env, EXTERNAL_AUDIO_PRIVATE_HOMEWORK_ENABLED: 'enabled', LOCAL_EMULATOR_AUTH: 'true',
            FIREBASE_PROJECT_ID: 'demo-luyentap-local', FIREBASE_DB_URL: 'http://localhost:9000?ns=demo-luyentap-local',
            FIRESTORE_EMULATOR_HOST: 'localhost:8080' };
        expect((await handleCreateHomeworkAssignment(requestFor(nativeListeningBody()), env)).status).toBe(400);
        expect(fixture.rtdbWrites).toEqual([]);
        const individual = assignmentBody({ ...nativeListeningBody(),
            target: { type: 'students', studentIds: ['student-1'], studentNames: ['Student One'] } });
        const response = await handleCreateHomeworkAssignment(requestFor(individual), local);
        expect(response.status).toBe(201);
        const { assignmentId } = await response.json() as { assignmentId: string };
        expect(fixture.rtdbWrites[0].body).toMatchObject({
            [`media_assets/asset-1/references/assignments/${assignmentId}`]: true,
            [`homework_test_access/native-listening/student-1/${assignmentId}`]: { assetIds: ['asset-1'], versionId: 'version-1' },
        });
        expect(JSON.stringify(fixture.firestoreWrites)).not.toContain('storageProvider');
        expect(firestoreFields(fixture.firestoreWrites[0]).privateListeningPlayback).toEqual({ booleanValue: true });
        version.document.isPublic = true;
        expect((await handleCreateHomeworkAssignment(requestFor(nativeListeningBody()), local)).status).toBe(400);
        expect(fixture.rtdbWrites).toHaveLength(1);
    });

    it('retains the publisher’s public B2 pin under a different assigning teacher’s recipient grant', async () => {
        const records = nativeListeningRecords();
        records.set('classes', { 'class-1': classRecord });
        Object.assign(records.get('tests/native-listening'), {
            ownerId: 'publisher', isPublic: true, isPublished: true, state: 'active',
        });
        const version = records.get('listening_authoring/versions/version-1');
        Object.assign(version, { ownerId: 'publisher', sourceDraftId: 'draft-1' });
        Object.assign(version.document, { type: 'IELTS', isPublic: true,
            audioSections: [{ number: 1, externalAudio: { scope: 'section', assetId: 'asset-1' } }] });
        const asset = records.get('media_assets/asset-1');
        Object.assign(asset, { ownerId: 'publisher', storageProvider: 'b2', sourceDraftId: 'draft-1',
            canonicalAssetId: 'asset-1', sectionNumber: 1 });
        asset.references.tests = { 'native-listening': true };
        const fixture = makeFetchMock(records);
        const local = { ...env, EXTERNAL_AUDIO_PUBLIC_LISTENING_ENABLED: 'enabled', LOCAL_EMULATOR_AUTH: 'true',
            FIREBASE_PROJECT_ID: 'demo-luyentap-local', FIREBASE_DB_URL: 'http://localhost:9000?ns=demo-luyentap-local',
            FIRESTORE_EMULATOR_HOST: 'localhost:8080' };
        const classAssignment = await handleCreateHomeworkAssignment(requestFor(nativeListeningBody()), local);
        expect(classAssignment.status).toBe(403);
        expect(await classAssignment.json()).toMatchObject({
            reasonCode: 'TARGET_NOT_ALLOWED',
            message: 'Select individual students for homework with external audio.',
        });
        expect(fixture.rtdbWrites).toEqual([]);
        const individual = assignmentBody({ ...nativeListeningBody(),
            target: { type: 'students', studentIds: ['student-1'], studentNames: ['Student One'] } });
        const response = await handleCreateHomeworkAssignment(requestFor(individual), local);
        expect(response.status).toBe(201);
        const { assignmentId } = await response.json() as { assignmentId: string };
        expect(fixture.rtdbWrites[0].body).toMatchObject({
            [`media_assets/asset-1/references/assignments/${assignmentId}`]: true,
            [`homework_test_access/native-listening/student-1/${assignmentId}`]: {
                teacherId: 'teacher-1', assetIds: ['asset-1'], versionId: 'version-1',
            },
        });
        expect(firestoreFields(fixture.firestoreWrites[0]).privateListeningPlayback).toEqual({ booleanValue: true });
        expect((await handleCreateHomeworkAssignment(requestFor(individual), {
            ...local, EXTERNAL_AUDIO_PUBLIC_LISTENING_ENABLED: 'disabled',
        })).status).toBe(400);
        version.document.isPublic = false;
        expect((await handleCreateHomeworkAssignment(requestFor(individual), local)).status).toBe(403);
        expect(fixture.rtdbWrites).toHaveLength(1);
    });

    it.each(['version-mismatch', 'archived', 'foreign-owner', 'uncommitted', 'missing-version-reference', 'missing-audio'])
    ('rejects native Listening %s before writing authority', async (failure) => {
        const records = nativeListeningRecords();
        const version = records.get('listening_authoring/versions/version-1');
        const asset = records.get('media_assets/asset-1');
        if (failure === 'archived') version.archive.state = 'archived';
        if (failure === 'foreign-owner') { version.ownerId = 'teacher-2'; asset.ownerId = 'teacher-2'; }
        if (failure === 'uncommitted') asset.state = 'uploaded';
        if (failure === 'missing-version-reference') asset.references.versions = {};
        if (failure === 'missing-audio') version.document.audioSections = [{}];
        const { rtdbWrites, firestoreWrites } = makeFetchMock(records);
        const response = await handleCreateHomeworkAssignment(requestFor(nativeListeningBody(failure === 'version-mismatch' ? 'forged-version' : undefined)), env);
        expect(response.status).toBe(failure === 'foreign-owner' ? 403 : 400);
        expect(rtdbWrites).toEqual([]);
        expect(firestoreWrites).toEqual([]);
    });

    it('preserves native retention when the Firestore create response fails', async () => {
        const { rtdbWrites } = makeFetchMock(nativeListeningRecords(), { firestoreStatus: 500 });
        const response = await handleCreateHomeworkAssignment(requestFor(nativeListeningBody()), env);
        expect(response.status).toBe(500);
        expect(rtdbWrites).toHaveLength(1);
        expect(rtdbWrites[0].path).toBe('');
        expect(Object.values(rtdbWrites[0].body as any)).not.toContain(null);
    });

    it('rejects missing auth with a stable reason code', async () => {
        vi.mocked(verifyFirebaseToken).mockResolvedValue({ valid: false, error: 'missing token' });
        makeFetchMock(new Map());

        const response = await handleCreateHomeworkAssignment(requestWithoutAuth(assignmentBody()), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(401);
        expect(body.reasonCode).toBe('INVALID_ASSIGNMENT_REQUEST');
        expect(verifyFirebaseToken).toHaveBeenCalledWith(null, env);
    });

    it('rejects invalid auth with a stable reason code', async () => {
        vi.mocked(verifyFirebaseToken).mockResolvedValue({ valid: false, error: 'bad token' });
        makeFetchMock(new Map());

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody(), 'Bearer bad-token'), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(401);
        expect(body.reasonCode).toBe('INVALID_ASSIGNMENT_REQUEST');
        expect(verifyFirebaseToken).toHaveBeenCalledWith('Bearer bad-token', env);
    });

    it('rejects non-teacher roles', async () => {
        makeFetchMock(new Map([
            ['users/teacher-1', { role: 'student' }],
        ]));

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody()), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(403);
        expect(body.reasonCode).toBe('TEACHER_NOT_ALLOWED');
    });

    it.each([
        [{ role: 'student' }, classRecord, 'TEACHER_NOT_ALLOWED'],
        [{ role: 'teacher' }, { ...classRecord, teacherId: 'another-teacher' }, 'TARGET_NOT_ALLOWED'],
    ])('uses local RTDB role and ownership rather than promoting the caller', async (user, assignedClass, reasonCode) => {
        const localEnv = {
            ...env,
            LOCAL_EMULATOR_AUTH: 'true',
            FIREBASE_PROJECT_ID: 'demo-luyentap-local',
            FIREBASE_DB_URL: 'http://localhost:9000?ns=demo-luyentap-local',
            FIRESTORE_EMULATOR_HOST: 'localhost:8080',
        };
        const records = okRecords();
        records.set('users/teacher-1', user);
        records.set('classes/class-1', assignedClass);
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const url = new URL(String(input));
            expect(url.origin).toBe('http://localhost:9000');
            expect(url.searchParams.get('access_token')).toBe('owner');
            const path = decodeURIComponent(url.pathname.replace(/^\//, '').replace(/\.json$/, ''));
            return json(records.get(path) ?? null);
        });
        vi.stubGlobal('fetch', fetchMock);
        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody()), localEnv);
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ reasonCode });
    });

    it('rejects a teacher assigning to an unauthorized class', async () => {
        makeFetchMock(new Map([
            ['users/teacher-1', { role: 'teacher' }],
            ['classes/class-1', { ...classRecord, teacherId: 'teacher-2' }],
        ]));

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody()), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(403);
        expect(body.reasonCode).toBe('TARGET_NOT_ALLOWED');
    });

    it('accepts direct student targets through active teacher-student assignments', async () => {
        const record = makeTestRecord({ id: 'ielts-writing-1', skill: 'Writing', title: 'IELTS Writing' });
        const records = recordsForTestContent(record);
        records.set('classes', {});
        records.set('student_teacher_links/teacher-1', { 'student-linked': true });
        records.set('student_teacher_assignments', {
            'assign-linked': {
                id: 'assign-linked',
                teacherId: 'teacher-1',
                studentId: 'student-linked',
                status: 'active',
            },
        });
        const { firestoreWrites, rtdbWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'ielts_writing', contentId: 'ielts-writing-1' },
            target: { type: 'students', studentIds: ['student-linked'] },
        })), env);
        const body = await response.json() as Record<string, unknown>;
        const assignmentId = String(body.assignmentId);

        expect(response.status).toBe(201);
        expect(body.assignmentId).toBeTruthy();
        expect(JSON.stringify(firestoreWrites[0])).toContain('student-linked');
        expect(rtdbWrites).toContainEqual({
            path: 'homework_student_safe_test_access/' + assignmentId,
            body: { 'student-linked': true },
        });
    });

    it('rejects direct student targets when only a stale student_teacher_links entry remains after release', async () => {
        const record = makeTestRecord({ id: 'ielts-writing-1', skill: 'Writing', title: 'IELTS Writing' });
        const records = recordsForTestContent(record);
        records.set('classes', {});
        records.set('student_teacher_links/teacher-1', { 'student-released': true });
        records.set('student_teacher_assignments', {
            'assign-released': {
                id: 'assign-released',
                teacherId: 'teacher-1',
                studentId: 'student-released',
                status: 'removed',
            },
        });
        makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'ielts_writing', contentId: 'ielts-writing-1' },
            target: { type: 'students', studentIds: ['student-released'] },
        })), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(403);
        expect(body.reasonCode).toBe('TARGET_NOT_ALLOWED');
    });

    it('deduplicates direct target aliases with aligned names and UID access grants', async () => {
        const records = recordsForTestContent(makeTestRecord({ id: 'writing-1', skill: 'Writing' }));
        records.set('classes/class-1', {
            ...classRecord,
            students: { 'member-key': { uid: 'student-uid', name: 'Student' }, 'student-2': { uid: 'student-2' } },
        });
        records.set('classes', {
            'class-1': {
                ...classRecord,
                students: { 'member-key': { uid: 'student-uid', name: 'Student' }, 'student-2': { uid: 'student-2' } },
            },
        });
        records.set('student_teacher_links/teacher-1', {});
        records.set('student_teacher_assignments', {});
        const { firestoreWrites, rtdbWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'ielts_writing', contentId: 'writing-1' },
            target: {
                type: 'students',
                studentIds: [' member-key ', 'student-uid', '', 'student-2'],
                studentNames: ['Student', 'Duplicate Student', 'Blank target', 'Student Two'],
            },
        })), env);
        const body = await response.json() as { assignmentId: string; totalAssigned: number };
        const target = firestoreFields(firestoreWrites[0]).target.mapValue.fields;

        expect(response.status).toBe(201);
        expect(body.totalAssigned).toBe(2);
        expect(target.studentIds.arrayValue.values).toEqual([
            { stringValue: 'student-uid' }, { stringValue: 'student-2' },
        ]);
        expect(target.studentNames.arrayValue.values).toEqual([
            { stringValue: 'Student' }, { stringValue: 'Student Two' },
        ]);
        expect(rtdbWrites).toContainEqual({
            path: 'homework_student_safe_test_access/' + body.assignmentId,
            body: { 'student-uid': true, 'student-2': true },
        });
    });

    it('accepts direct student targets through active assignment records', async () => {
        const records = okRecords();
        records.set('classes', {});
        records.set('student_teacher_links/teacher-1', {});
        records.set('student_teacher_assignments', {
            assignment1: {
                studentId: 'student-assigned',
                teacherId: 'teacher-1',
                status: 'active',
            },
        });
        const { firestoreWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            target: { type: 'students', studentIds: ['student-assigned'] },
        })), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(201);
        expect(body.assignmentId).toBeTruthy();
        expect(JSON.stringify(firestoreWrites[0])).toContain('student-assigned');
    });

    it('keeps guest member IDs when their optional Firebase UID is blank', async () => {
        const records = recordsForTestContent(makeTestRecord({ id: 'writing-1', skill: 'Writing' }));
        records.set('classes', {
            'class-1': { ...classRecord, students: { 'guest-member': { uid: '  ', name: 'Guest' } } },
        });
        const { firestoreWrites, rtdbWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'ielts_writing', contentId: 'writing-1' },
            target: { type: 'students', studentIds: ['guest-member'] },
        })), env);

        expect(response.status).toBe(201);
        const target = firestoreFields(firestoreWrites[0]).target.mapValue.fields;
        expect(target.studentIds.arrayValue.values).toEqual([{ stringValue: 'guest-member' }]);
        expect(target.studentNames).toBeUndefined();
        expect(rtdbWrites).toContainEqual({
            path: expect.stringMatching(/^homework_student_safe_test_access\//),
            body: { 'guest-member': true },
        });
    });

    it('preserves the admin direct-ID scope while deduplicating matching names', async () => {
        const records = okRecords();
        records.set('users/teacher-1', { role: 'super_admin' });
        const { firestoreWrites, fetchMock } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            target: {
                type: 'students',
                studentIds: ['student-1', 'student-1', 'student-2'],
                studentNames: ['One', 'Duplicate', 'Two'],
            },
        })), env);

        expect(response.status).toBe(201);
        const target = firestoreFields(firestoreWrites[0]).target.mapValue.fields;
        expect(target.studentIds.arrayValue.values).toEqual([
            { stringValue: 'student-1' }, { stringValue: 'student-2' },
        ]);
        expect(target.studentNames.arrayValue.values).toEqual([{ stringValue: 'One' }, { stringValue: 'Two' }]);
        expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/classes.json'))).toBe(false);
    });

    it('rejects direct student targets without class membership or active teacher-student assignment', async () => {
        const records = okRecords();
        records.set('classes', {});
        records.set('student_teacher_links/teacher-1', {});
        records.set('student_teacher_assignments', {
            assignment1: {
                studentId: 'student-other',
                teacherId: 'teacher-2',
                status: 'active',
            },
        });
        makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            target: { type: 'students', studentIds: ['student-not-allowed'] },
        })), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(403);
        expect(body.reasonCode).toBe('TARGET_NOT_ALLOWED');
    });

    it('grants private THCS class recipients and UID aliases without replacing previous assignment grants', async () => {
        const records = recordsForTestContent(makeTestRecord({ id: 'thcs-1', skill: 'Reading', testType: 'THCS-THPT' }));
        records.set('classes/class-1', {
            ...classRecord,
            students: { 'student-1': { uid: 'student-1' }, 'member-key': { uid: 'student-2' } },
        });
        records.set('homework_test_access/thcs-1', { 'student-1': { 'earlier-homework': true } });
        const { fetchMock, rtdbWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'thcs_test', contentId: 'thcs-1' },
        })), env);
        const { assignmentId } = await response.json() as { assignmentId: string };

        expect(response.status).toBe(201);
        expect(rtdbWrites).toEqual([{
            path: 'homework_test_access/thcs-1',
            body: {
                [`student-1/${assignmentId}`]: true,
                [`member-key/${assignmentId}`]: true,
                [`student-2/${assignmentId}`]: true,
            },
        }]);
        expect(fetchMock).toHaveBeenCalledWith('https://db.example.test/homework_test_access/thcs-1.json', expect.objectContaining({ method: 'PATCH' }));
    });

    it('grants only deduplicated validated direct THCS recipients', async () => {
        const records = recordsForTestContent(makeTestRecord({ id: 'thcs-1', skill: 'Reading', testType: 'THCS-THPT' }));
        records.set('classes', {});
        records.set('student_teacher_links/teacher-1', { 'student-linked': true });
        records.set('student_teacher_assignments', {
            'assign-linked': {
                id: 'assign-linked',
                teacherId: 'teacher-1',
                studentId: 'student-linked',
                status: 'active',
            },
        });
        const { rtdbWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'thcs_test', contentId: 'thcs-1' },
            target: { type: 'students', studentIds: ['student-linked', 'student-linked'] },
        })), env);
        const { assignmentId } = await response.json() as { assignmentId: string };

        expect(response.status).toBe(201);
        expect(rtdbWrites).toEqual([{
            path: 'homework_test_access/thcs-1',
            body: { [`student-linked/${assignmentId}`]: true },
        }]);
    });

    it('accepts the current external THCS version only in local QA and stores the canonical version with Homework', async () => {
        const records = recordsForTestContent({
            ...makeTestRecord({ id: 'thcs-1', skill: 'Reading', testType: 'THCS-THPT' }),
            externalAudioVersionId: 'thcs-version-published',
        });
        const { rtdbWrites, firestoreWrites } = makeFetchMock(records);
        const input = assignmentBody({ contentRef: { contentKind: 'thcs_test', contentId: 'thcs-1', version: 'browser-value' } });
        expect((await handleCreateHomeworkAssignment(requestFor(input), env)).status).toBe(400);
        expect(rtdbWrites).toEqual([]);
        const local = { ...env, EXTERNAL_AUDIO_THCS_ENABLED: 'enabled', LOCAL_EMULATOR_AUTH: 'true',
            FIREBASE_PROJECT_ID: 'demo-luyentap-local', FIREBASE_DB_URL: 'http://localhost:9000?ns=demo-luyentap-local',
            FIRESTORE_EMULATOR_HOST: 'localhost:8080' };
        const response = await handleCreateHomeworkAssignment(requestFor(input), local);
        expect(response.status).toBe(201);
        expect(firestoreFields(firestoreWrites[0]).contentRef.mapValue.fields.version.stringValue).toBe('thcs-version-published');
        expect(rtdbWrites[0].path).toBe('homework_test_access/thcs-1');
    });

    it('does not grant THCS access for an unauthorized target', async () => {
        const records = recordsForTestContent(makeTestRecord({ id: 'thcs-1', skill: 'Reading', testType: 'THCS-THPT' }));
        records.set('classes', {});
        const { rtdbWrites, firestoreWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'thcs_test', contentId: 'thcs-1' },
            target: { type: 'students', studentIds: ['unrelated-student'] },
        })), env);

        expect(response.status).toBe(403);
        expect(rtdbWrites).toEqual([]);
        expect(firestoreWrites).toEqual([]);
    });

    it('rolls back only the new THCS assignment grants when Firestore creation fails', async () => {
        const records = recordsForTestContent(makeTestRecord({ id: 'thcs-1', skill: 'Reading', testType: 'THCS-THPT' }));
        const { fetchMock, rtdbWrites, firestoreWrites } = makeFetchMock(records, { firestoreStatus: 500 });

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'thcs_test', contentId: 'thcs-1' },
        })), env);
        const assignmentId = String(firestoreFields(firestoreWrites[0]).id.stringValue);

        expect(response.status).toBe(500);
        expect(rtdbWrites).toEqual([
            { path: 'homework_test_access/thcs-1', body: { [`student-1/${assignmentId}`]: true, [`student-2/${assignmentId}`]: true } },
            { path: 'homework_test_access/thcs-1', body: { [`student-1/${assignmentId}`]: null, [`student-2/${assignmentId}`]: null } },
        ]);
        expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/homework_test_access/')).map(([, init]) => init?.method)).toEqual(['PATCH', 'PATCH']);
    });

    it('does not create a THCS assignment when its grant write fails', async () => {
        const records = recordsForTestContent(makeTestRecord({ id: 'thcs-1', skill: 'Reading', testType: 'THCS-THPT' }));
        const { rtdbWrites, firestoreWrites } = makeFetchMock(records, { grantStatus: 403 });

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'thcs_test', contentId: 'thcs-1' },
        })), env);

        expect(response.status).toBe(500);
        expect(rtdbWrites).toHaveLength(1);
        expect(firestoreWrites).toEqual([]);
    });

    it.each([
        ['missing content', new Map<string, unknown>([['users/teacher-1', { role: 'teacher' }], ['classes/class-1', classRecord]]), 'CONTENT_NOT_FOUND'],
        ['draft content', okRecords(makeTestRecord({ id: 'ielts-reading-1', skill: 'Reading', status: 'draft' })), 'CONTENT_DRAFT'],
        ['unpublished content', okRecords(makeTestRecord({ id: 'ielts-reading-1', skill: 'Reading', published: false })), 'CONTENT_UNPUBLISHED'],
        ['unsafe delivery projection', okRecords(makeTestRecord({ id: 'ielts-reading-1', skill: 'Reading', deliveryProjectionReady: false })), 'CONTENT_NOT_ASSIGNABLE'],
        ['missing delivery projection marker', okRecords(makeTestRecord({ id: 'ielts-reading-1', skill: 'Reading', omitDeliveryProjectionReady: true })), 'CONTENT_NOT_ASSIGNABLE'],
    ])('rejects %s', async (_label, records, reasonCode) => {
        makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody()), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBeGreaterThanOrEqual(400);
        expect(body.reasonCode).toBe(reasonCode);
    });

    it('rejects IELTS Reading content when the legacy student-safe projection is missing', async () => {
        const records = okRecords(makeTestRecord({ id: 'ielts-reading-1', skill: 'Reading', deliveryProjectionReady: true }));
        records.delete('student_safe_tests/ielts-reading-1');
        makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody()), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(400);
        expect(body.reasonCode).toBe('CONTENT_NOT_ASSIGNABLE');
    });

    it.each([
        ['IELTS Reading', 'ielts_reading', 'ielts-reading-1', 'Reading'],
        ['IELTS Listening', 'ielts_listening', 'ielts-listening-1', 'Listening'],
    ])('rejects %s when deliveryProjectionReady is missing', async (_label, contentKind, contentId, skill) => {
        const record = makeTestRecord({
            id: contentId,
            skill,
            omitDeliveryProjectionReady: true,
        });
        makeFetchMock(recordsForTestContent(record));

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind, contentId },
        })), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(400);
        expect(body.reasonCode).toBe('CONTENT_NOT_ASSIGNABLE');
    });

    it.each([
        ['IELTS Reading', 'ielts_reading', 'ielts-reading-1', 'Reading'],
        ['IELTS Listening', 'ielts_listening', 'ielts-listening-1', 'Listening'],
    ])('rejects %s when the legacy student-safe projection is missing', async (_label, contentKind, contentId, skill) => {
        const record = makeTestRecord({
            id: contentId,
            skill,
            deliveryProjectionReady: true,
        });
        const records = recordsForTestContent(record);
        records.delete('student_safe_tests/' + contentId);
        makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind, contentId },
        })), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(400);
        expect(body.reasonCode).toBe('CONTENT_NOT_ASSIGNABLE');
    });

    it.each([
        ['projection type', 'student_safe_tests', { testType: undefined }],
        ['projection skill', 'student_safe_tests', { skill: 'Reading' }],
        ['projection questions', 'student_safe_tests', { questions: [] }],
        ['canonical questions', 'tests', { questions: [] }],
    ])('rejects invalid legacy Listening %s before creating homework', async (_label, collection, updates) => {
        const id = 'legacy-listening';
        const records = recordsForTestContent(makeTestRecord({ id, skill: 'Listening' }));
        records.set(`${collection}/${id}`, { ...records.get(`${collection}/${id}`) as object, ...updates });
        const { firestoreWrites, rtdbWrites } = makeFetchMock(records);
        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'ielts_listening', contentId: id },
        })), env);
        expect(response.status).toBe(400);
        expect((await response.json()).reasonCode).toBe('CONTENT_NOT_ASSIGNABLE');
        expect(firestoreWrites).toEqual([]);
        expect(rtdbWrites).toEqual([]);
    });

    it('accepts the type discriminator for both legacy Listening runtime records', async () => {
        const id = 'legacy-listening';
        const records = recordsForTestContent(makeTestRecord({ id, skill: 'Listening' }));
        for (const collection of ['tests', 'student_safe_tests']) {
            const record = records.get(`${collection}/${id}`) as Record<string, unknown>;
            delete record.testType;
            record.type = 'IELTS';
        }
        makeFetchMock(records);
        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'ielts_listening', contentId: id },
        })), env);
        expect(response.status).toBe(201);
    });

    it('rejects whole-book content kind with a stable whole-book reason', async () => {
        makeFetchMock(okRecords());

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'book', contentId: 'book-1' },
        })), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(400);
        expect(body.reasonCode).toBe('WHOLE_BOOK_ASSIGNMENT_NOT_SUPPORTED');
    });

    it('rejects a Mode 2 Book payload before legacy Firebase reads or writes', async () => {
        const { fetchMock } = makeFetchMock(new Map());

        const response = await handleCreateHomeworkAssignment(requestFor({
            assignmentKind: 'book_activity_bundle',
            bookManifest: { manifestVersionId: 'manifest-1' },
            target: { type: 'students', studentIds: ['student-1'] },
        }), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(400);
        expect(body.reasonCode).toBe('WHOLE_BOOK_ASSIGNMENT_NOT_SUPPORTED');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects unsupported content kind', async () => {
        makeFetchMock(okRecords());

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'future_kind', contentId: 'future-1' },
        })), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(400);
        expect(body.reasonCode).toBe('UNSUPPORTED_CONTENT_KIND');
    });

    it.each([
        ['thcs_test', { contentKind: 'thcs_test', contentId: 'thcs-1' }, makeTestRecord({ id: 'thcs-1', skill: 'Reading', testType: 'THCS-THPT', title: 'Grade 10' }), 'thcs-test'],
        ['ielts_reading', { contentKind: 'ielts_reading', contentId: 'ielts-reading-1' }, makeTestRecord({ id: 'ielts-reading-1', skill: 'Reading', title: 'IELTS Reading' }), 'test'],
        ['ielts_listening', { contentKind: 'ielts_listening', contentId: 'ielts-listening-1' }, makeTestRecord({ id: 'ielts-listening-1', skill: 'Listening', title: 'IELTS Listening' }), 'test'],
        ['ielts_writing', { contentKind: 'ielts_writing', contentId: 'ielts-writing-1' }, makeTestRecord({ id: 'ielts-writing-1', skill: 'Writing', title: 'IELTS Writing' }), 'test'],
    ])('accepts %s and writes normalized contentRef', async (_label, contentRef, record, expectedMaterialType) => {
        const records = okRecords(record);
        records.delete('tests/ielts-reading-1');
        records.set(`tests/${contentRef.contentId}`, record);
        const { firestoreWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({ contentRef })), env);
        const body = await response.json() as Record<string, unknown>;
        const fields = firestoreFields(firestoreWrites[0]);
        const contentRefFields = fields.contentRef.mapValue.fields;

        expect(response.status).toBe(201);
        expect(body.assignmentId).toBeTruthy();
        expect(body.contentRef).toMatchObject(contentRef);
        expect(fields.createdBy.stringValue).toBe('teacher-1');
        expect(fields.materialId.stringValue).toBe(contentRef.contentId);
        expect(fields.materialTitle.stringValue).toBe(record.title);
        expect(fields.materialType.stringValue).toBe(expectedMaterialType);
        expect(fields.materialSkill.stringValue).toBe(String(record.skill).toLowerCase());
        expect(fields.target.mapValue.fields.classId.stringValue).toBe('class-1');
        expect(fields.stats.mapValue.fields.totalAssigned.integerValue).toBe('2');
        expect(contentRefFields.contentKind.stringValue).toBe(contentRef.contentKind);
        expect(contentRefFields.contentId.stringValue).toBe(contentRef.contentId);
    });

    it('writes a homework-scoped IELTS Writing projection without teacher-only feedback fields', async () => {
        const record = {
            ...makeTestRecord({ id: 'ielts-writing-1', skill: 'Writing', title: 'IELTS Writing' }),
            tasks: [{
                taskNumber: 2,
                promptText: 'Discuss both views.',
                modelAnswer: 'Teacher model answer',
                rubricNotes: { TA: 'Teacher-only note' },
            }],
        };
        const records = recordsForTestContent(record);
        const { firestoreWrites, rtdbWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'ielts_writing', contentId: 'ielts-writing-1' },
        })), env);
        const body = await response.json() as Record<string, unknown>;
        const assignmentId = String(body.assignmentId);
        const fields = firestoreFields(firestoreWrites[0]);

        expect(response.status).toBe(201);
        expect(fields.studentSafeTestPayloadPath.stringValue).toBe('homework_student_safe_tests/' + assignmentId);
        expect(rtdbWrites).not.toContainEqual(expect.objectContaining({
            path: 'student_safe_tests/ielts-writing-1',
        }));
        expect(rtdbWrites).toContainEqual({
            path: 'homework_student_safe_tests/' + assignmentId,
            body: expect.objectContaining({
                id: 'ielts-writing-1',
                skill: 'Writing',
                teacherId: 'teacher-1',
                targetType: 'class',
                classId: 'class-1',
                tasks: [{
                    taskNumber: 2,
                    promptText: 'Discuss both views.',
                }],
            }),
        });
        expect(rtdbWrites).not.toContainEqual(expect.objectContaining({
            path: 'homework_student_safe_test_access/' + assignmentId,
        }));
        expect(JSON.stringify(rtdbWrites)).not.toContain('Teacher model answer');
        expect(JSON.stringify(rtdbWrites)).not.toContain('Teacher-only note');
    });

    it('accepts Reading Passage content only when snapshot and student-safe projection exist', async () => {
        const records = new Map<string, unknown>([
            ['users/teacher-1', { role: 'teacher' }],
            ['classes/class-1', classRecord],
            ['reading_v2/material_metadata/passage-1', {
                materialId: 'passage-1',
                ownerId: 'teacher-1',
                title: 'Passage 1',
                state: 'published',
                visibility: 'private',
                publishedSnapshotVersionId: 'snapshot-1',
            }],
            ['reading_v2/published_snapshots/passage-1/snapshot-1', {
                materialId: 'passage-1',
                snapshotVersionId: 'snapshot-1',
                ownerId: 'teacher-1',
                publishedAt: '2026-06-01T00:00:00.000Z',
                questionCount: 2,
            }],
            ['reading_v2/projections/student_safe_tests/passage-1:snapshot-1', {
                deliveryEngine: 'reading-v2',
                plane: 'projection',
                projectionKind: 'student-safe',
                sourceSnapshotVersionId: 'snapshot-1',
                content: { title: 'Passage 1' },
            }],
        ]);
        const { firestoreWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: { contentKind: 'reading_passage', contentId: 'passage-1', version: 'snapshot-1' },
        })), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(201);
        expect(body.contentRef).toMatchObject({ contentKind: 'reading_passage', contentId: 'passage-1', version: 'snapshot-1' });
        expect(JSON.stringify(firestoreWrites[0])).toContain('readingPassageSnapshot');
    });

    it('normalizes misclassified Reading V2 passage refs from canonical metadata', async () => {
        const records = new Map<string, unknown>([
            ['users/teacher-1', { role: 'teacher' }],
            ['classes/class-1', classRecord],
            ['reading_v2/material_metadata/passage-misclassified', {
                materialId: 'passage-misclassified',
                materialKind: 'reading-passage',
                deliveryEngine: 'reading-v2',
                ownerId: 'teacher-1',
                title: 'Canonical Reading Passage',
                state: 'published',
                visibility: 'private',
                publishedSnapshotVersionId: 'snapshot-passage',
            }],
            ['reading_v2/published_snapshots/passage-misclassified/snapshot-passage', {
                materialId: 'passage-misclassified',
                snapshotVersionId: 'snapshot-passage',
                ownerId: 'teacher-1',
                publishedAt: '2026-09-18T00:00:00.000Z',
                questionCount: 14,
            }],
            ['reading_v2/projections/student_safe_tests/passage-misclassified:snapshot-passage', {
                deliveryEngine: 'reading-v2',
                plane: 'projection',
                projectionKind: 'student-safe',
                sourceSnapshotVersionId: 'snapshot-passage',
                content: { title: 'Canonical Reading Passage' },
            }],
        ]);
        const { firestoreWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: {
                contentKind: 'ielts_reading',
                contentId: 'passage-misclassified',
                version: 'snapshot-passage',
                source: 'reading-v2',
            },
        })), env);
        const body = await response.json() as Record<string, unknown>;
        const firestoreBody = JSON.stringify(firestoreWrites[0]);

        expect(response.status).toBe(201);
        expect(body.contentRef).toMatchObject({
            contentKind: 'reading_passage',
            contentId: 'passage-misclassified',
            version: 'snapshot-passage',
            source: 'reading-v2',
        });
        expect(firestoreBody).toContain('reading-passage');
        expect(firestoreBody).toContain('readingPassageSnapshot');
        expect(firestoreBody).not.toContain('readingV2AssignmentPayloadPath');
    });

    it('accepts Reading V2 full tests and writes a frozen assignment payload', async () => {
        const records = new Map<string, unknown>([
            ['users/teacher-1', { role: 'teacher' }],
            ['classes/class-1', classRecord],
            ['reading_v2/material_metadata/master-1', {
                materialId: 'master-1',
                materialKind: 'reading-v2-full-test-composition',
                deliveryEngine: 'reading-v2',
                ownerId: 'teacher-1',
                title: 'Reading V2 Master',
                state: 'published',
                visibility: 'private',
                compositionId: 'composition-1',
                publishedSnapshotVersionId: 'composition-version-1',
            }],
            ['reading_v2/full_test_composition_versions/composition-1/composition-version-1', {
                compositionId: 'composition-1',
                testMaterialId: 'master-1',
                ownerId: 'teacher-1',
                title: 'Reading V2 Master',
                state: 'published',
                visibility: 'private',
                publishedVersionId: 'composition-version-1',
                passageRefs: [{
                    passageMaterialId: 'passage-1',
                    snapshotVersionId: 'snapshot-1',
                    order: 1,
                    titleSnapshot: 'Passage 1',
                    questionCountSnapshot: 13,
                    testTypeIdsSnapshot: ['ielts'],
                    source: { sourceOrderDisplay: 'Passage 1', sourceFullTestTitle: 'Practice Test' },
                }],
            }],
            ['reading_v2/full_test_compositions/composition-1', null],
            ['reading_v2/projections/student_safe_tests/master-1:composition-version-1', {
                deliveryEngine: 'reading-v2',
                plane: 'projection',
                projectionId: 'projection-master-1',
                ownerId: 'teacher-1',
                materialId: 'master-1',
                sourceSnapshotVersionId: 'composition-version-1',
                projectionKind: 'student-safe',
                generatedAt: '2026-06-01T00:00:00.000Z',
                runtimeContract: 'student-runtime',
                content: {
                    title: 'Reading V2 Master',
                    materialId: 'master-1',
                    sections: [],
                    stimuli: [],
                    anchors: [],
                    taskGroups: [],
                    optionSets: [],
                },
            }],
        ]);
        const { firestoreWrites, rtdbWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: {
                contentKind: 'ielts_reading',
                contentId: 'master-1',
                version: 'composition-version-1',
                source: 'reading-v2',
            },
        })), env);
        const body = await response.json() as Record<string, unknown>;
        const firestoreBody = JSON.stringify(firestoreWrites[0]);

        expect(response.status).toBe(201);
        expect(body.contentRef).toMatchObject({
            contentKind: 'ielts_reading',
            contentId: 'master-1',
            version: 'composition-version-1',
            source: 'reading-v2',
        });
        expect(rtdbWrites[0]?.path).toMatch(/^reading_v2\/projections\/assignment_payloads\/homework-/);
        expect(rtdbWrites[0]?.path).toContain(':composition-version-1');
        expect(JSON.stringify(rtdbWrites[0]?.body)).toContain('assignmentManifest');
        expect(firestoreBody).toContain('reading-passage-set');
        expect(firestoreBody).toContain('readingV2AssignmentPayloadPath');
        expect(firestoreBody).toContain('contentRef');
    });

    it('rejects Reading V2 full tests without a student-safe projection', async () => {
        const records = new Map<string, unknown>([
            ['users/teacher-1', { role: 'teacher' }],
            ['classes/class-1', classRecord],
            ['reading_v2/material_metadata/master-1', {
                materialKind: 'reading-v2-full-test-composition',
                ownerId: 'teacher-1',
                title: 'Reading V2 Master',
                state: 'published',
                compositionId: 'composition-1',
                publishedSnapshotVersionId: 'composition-version-1',
            }],
            ['reading_v2/full_test_composition_versions/composition-1/composition-version-1', {
                compositionId: 'composition-1',
                ownerId: 'teacher-1',
                title: 'Reading V2 Master',
                state: 'published',
                publishedVersionId: 'composition-version-1',
                passageRefs: [{
                    passageMaterialId: 'passage-1',
                    snapshotVersionId: 'snapshot-1',
                    order: 1,
                    titleSnapshot: 'Passage 1',
                    questionCountSnapshot: 13,
                    testTypeIdsSnapshot: ['ielts'],
                }],
            }],
            ['reading_v2/full_test_compositions/composition-1', null],
        ]);
        makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: {
                contentKind: 'ielts_reading',
                contentId: 'master-1',
                version: 'composition-version-1',
                source: 'reading-v2',
            },
        })), env);
        const body = await response.json() as Record<string, unknown>;

        expect(response.status).toBe(400);
        expect(body.reasonCode).toBe('CONTENT_NOT_ASSIGNABLE');
    });

    it('rejects foreign Homework assignment of a historical Listening Part version after a newer version becomes public', async () => {
        const partId = 'other-full_part_part-1';
        const records = new Map<string, unknown>([
            ['users/teacher-1', { role: 'teacher' }],
            ['classes/class-1', classRecord],
            [`listening_v2/material_metadata/${partId}`, {
                engine: 'listening-v2',
                materialKind: 'listening-v2-part',
                testId: partId,
                ownerId: 'teacher-2',
                title: 'Foreign Public Part',
                state: 'published',
                visibility: 'public',
                latestVersionId: `${partId}_v2`,
                latestVersionNumber: 2,
            }],
            [`listening_v2/versions/${partId}_v1`, {
                versionId: `${partId}_v1`,
                versionNumber: 1,
                testId: partId,
                ownerId: 'teacher-2',
                materialKind: 'listening-v2-part',
                document: { engine: 'listening-v2', parts: [] },
            }],
            [`listening_v2/projections/student_safe/${partId}_v1`, {
                engine: 'listening-v2',
                testId: partId,
                versionId: `${partId}_v1`,
            }],
            [`listening_v2/versions/${partId}_v2`, {
                versionId: `${partId}_v2`,
                versionNumber: 2,
                testId: partId,
                ownerId: 'teacher-2',
                materialKind: 'listening-v2-part',
                document: { engine: 'listening-v2', parts: [] },
            }],
            [`listening_v2/projections/student_safe/${partId}_v2`, {
                engine: 'listening-v2',
                testId: partId,
                versionId: `${partId}_v2`,
            }],
        ]);
        makeFetchMock(records);

        const historicalResponse = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: {
                contentKind: 'ielts_listening',
                contentId: partId,
                version: `${partId}_v1`,
                source: 'listening-v2',
            },
        })), env);
        const historicalBody = await historicalResponse.json() as Record<string, unknown>;
        expect(historicalResponse.status).toBe(400);
        expect(historicalBody.reasonCode).toBe('CONTENT_NOT_ASSIGNABLE');

        const latestResponse = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: {
                contentKind: 'ielts_listening',
                contentId: partId,
                version: `${partId}_v2`,
                source: 'listening-v2',
            },
        })), env);
        expect(latestResponse.status).toBe(201);
    });

    it('collects both R2 assetId and B2 externalAudio.assetId into Listening V2 Homework grants', async () => {
        const masterId = 'lisv2-mixed-assets';
        const versionId = `${masterId}_revision_1`;
        const records = new Map<string, unknown>([
            ['users/teacher-1', { role: 'teacher' }],
            ['classes/class-1', classRecord],
            [`listening_v2/material_metadata/${masterId}`, {
                engine: 'listening-v2',
                materialKind: 'listening-v2-full-test',
                testId: masterId,
                ownerId: 'teacher-1',
                title: 'Mixed Audio Master',
                state: 'published',
                visibility: 'private',
                latestVersionId: versionId,
                latestVersionNumber: 1,
            }],
            [`listening_v2/versions/${versionId}`, {
                versionId,
                versionNumber: 1,
                testId: masterId,
                ownerId: 'teacher-1',
                materialKind: 'listening-v2-full-test',
                document: {
                    engine: 'listening-v2',
                    parts: [
                        { partId: 'p1', audio: { assetId: 'r2-asset-1' } },
                        { partId: 'p2', audio: { externalAudio: { assetId: 'b2-asset-2' } } },
                    ],
                },
            }],
            [`listening_v2/projections/student_safe/${versionId}`, {
                engine: 'listening-v2',
                testId: masterId,
                versionId,
            }],
        ]);
        const { rtdbWrites } = makeFetchMock(records);

        const response = await handleCreateHomeworkAssignment(requestFor(assignmentBody({
            contentRef: {
                contentKind: 'ielts_listening',
                contentId: masterId,
                version: versionId,
                source: 'listening-v2',
            },
        })), env);
        expect(response.status).toBe(201);
        const body = await response.json() as { assignmentId: string };
        const patchBody = rtdbWrites.find((w) => w.path === '')?.body as Record<string, any>;
        expect(patchBody).toBeTruthy();
        expect(patchBody[`media_assets/r2-asset-1/references/assignments/${body.assignmentId}`]).toBe(true);
        expect(patchBody[`media_assets/b2-asset-2/references/assignments/${body.assignmentId}`]).toBe(true);
        const grantKey = Object.keys(patchBody).find((k) => k.startsWith(`homework_test_access/${masterId}/`));
        expect(grantKey).toBeTruthy();
        expect(patchBody[grantKey!]).toMatchObject({
            versionId,
            assetIds: ['r2-asset-1', 'b2-asset-2'],
        });
    });
});
