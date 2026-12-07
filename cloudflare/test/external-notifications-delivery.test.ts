import { describe, expect, it, vi } from 'vitest';
import {
    ZALO_DISPOSABLE_PROJECT_ID, assertDisposableProject, createExternalNotificationHttpHandler,
    createExternalNotificationService, createFirebaseRtdbExternalNotificationStore, createPilotEmailAdapter,
    createZaloDeliveryAdapter, type StoredStudentConnection,
} from '../external-notifications/index';
import { createMemoryStore, OTHER_TEACHER, STUDENT_1, SUPER_ADMIN, TEACHER, TEST_ALLOWLIST } from './external-notifications.testHelpers';

it('forbids super_admin from force-confirming student consent and audits admin group edits with teacher notice', async () => {
    const mem = createMemoryStore({ entityOwners: { class_cls1: 'teacher-1' } });
    const zaloAdapter = createZaloDeliveryAdapter({ token: 'tok', allowlist: TEST_ALLOWLIST });
    const emailAdapter = createPilotEmailAdapter({
        allowlist: TEST_ALLOWLIST,
        writeOutbox: (id, rec) => mem.store.writePilotEmailOutbox(id, rec),
    });
    const service = createExternalNotificationService({
        store: mem.store,
        zaloAdapter,
        emailAdapter,
        now: () => 5000,
    });

    await expect(
        service.upsertConnection(SUPER_ADMIN, {
            targetKind: 'student',
            studentId: 'stu-1',
            destinationId: 'zalo-stu-1',
            status: 'verified',
            confirmedByStudentAt: 5000,
        }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN_STUDENT_CONSENT_BYPASS' });
    for (const caller of [TEACHER, SUPER_ADMIN]) {
        await expect(service.upsertConnection(caller, {
            targetKind: 'student', studentId: caller.uid, destinationId: 'zalo-stu-1', status: 'verified',
        })).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN_STUDENT_CONSENT_BYPASS' });
    }

    // Student self-confirms -> stamps confirmedByStudentAt
    const selfConfirm = await service.upsertConnection(STUDENT_1, {
        targetKind: 'student',
        studentId: 'stu-1',
        destinationId: 'zalo-stu-1',
        status: 'verified',
    });
    expect((selfConfirm.connection as StoredStudentConnection).confirmedByStudentAt).toBe(5000);

    // Other teacher cannot edit teacher-1's class connection
    await expect(
        service.upsertConnection(OTHER_TEACHER, {
            targetKind: 'class',
            entityId: 'cls1',
            destinationId: 'zgr-class-1',
            status: 'verified',
        }),
    ).rejects.toMatchObject({ statusCode: 403 });

    // super_admin editing teacher-1's class writes audit + owning teacher notice
    const adminEdit = await service.upsertConnection(SUPER_ADMIN, {
        targetKind: 'class',
        entityId: 'cls1',
        destinationId: 'zgr-class-1',
        status: 'revoked',
    });
    expect(adminEdit.teacherNotice).toBeDefined();
    expect(adminEdit.teacherNotice?.teacherId).toBe('teacher-1');
    expect(mem.audits.some((a) => a.actorUid === 'admin-1' && a.ownerTeacherId === 'teacher-1')).toBe(true);
});

it('reports bell write failure after an audited edit and omits the notice for an admin-owned class', async () => {
    const mem = createMemoryStore({ entityOwners: { class_cls1: TEACHER.uid, class_adminClass: SUPER_ADMIN.uid } });
    const writeBell = vi.fn(async () => { throw new Error('RTDB unavailable'); });
    const service = createExternalNotificationService({
        store: { ...mem.store, writeTeacherBellNotification: writeBell },
        zaloAdapter: createZaloDeliveryAdapter({ token: 'tok', allowlist: TEST_ALLOWLIST }),
        emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
    });
    const edit = { targetKind: 'class', destinationId: 'zgr-class-1', status: 'revoked' } as const;
    const result = await service.upsertConnection(SUPER_ADMIN, { ...edit, entityId: 'cls1' });
    expect(result.teacherNoticeStatus).toBe('failed');
    expect(result.teacherNotice).toBeUndefined();
    expect(await mem.store.getGroupConnection('class', 'cls1')).toMatchObject({ status: 'revoked' });
    expect(mem.audits).toContainEqual(expect.objectContaining({ auditId: result.auditId, ownerTeacherId: TEACHER.uid }));

    const own = await service.upsertConnection(SUPER_ADMIN, { ...edit, entityId: 'adminClass' });
    expect(own.teacherNoticeStatus).toBeUndefined();
    expect(writeBell).toHaveBeenCalledTimes(1);
});

it('handles Zalo success, runtime Zalo failure -> email fallback, group failure -> teacher alert (no mass email), and deliberate skip', async () => {
    const mem = createMemoryStore({
        entityOwners: { class_cls1: 'teacher-1' },
        homeworkOwners: { hw1: 'teacher-1', hw2: 'teacher-1', hw3: 'teacher-1' },
        homeworkTargets: {
            hw1: { type: 'students', studentIds: ['stu-1', 'stu-2'] },
            hw2: { type: 'class', classId: 'cls1' },
            hw3: { type: 'students', studentIds: ['stu-1'] },
        },
        users: {
            'stu-1': { displayName: 'Alice', verifiedEmail: 'sky4@hocthem.net' },
            'stu-2': { displayName: 'Bob', verifiedEmail: 'sky5@hocthem.net' },
        },
    });
    await mem.store.saveStudentConnection('stu-1', {
        studentId: 'stu-1',
        destinationId: 'zalo-stu-1',
        status: 'verified',
        confirmedByStudentAt: 1000,
        updatedAt: 1000,
        updatedBy: 'stu-1',
    });
    await mem.store.saveStudentConnection('stu-2', {
        studentId: 'stu-2',
        destinationId: 'zalo-stu-2',
        status: 'verified',
        confirmedByStudentAt: 1000,
        updatedAt: 1000,
        updatedBy: 'stu-2',
    });
    await mem.store.saveGroupConnection('class', 'cls1', {
        entityKind: 'class',
        entityId: 'cls1',
        ownerTeacherId: 'teacher-1',
        destinationId: 'zgr-class-1',
        status: 'verified',
        updatedAt: 1000,
        updatedBy: 'teacher-1',
    });

    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (body.chat_id === 'zalo-stu-1') {
            return new Response(
                JSON.stringify({ ok: true, result: { message_id: 'msg-1', date: 2000 } }),
                { status: 200 },
            );
        }
        return new Response(
            JSON.stringify({ ok: false, error_code: 422, description: 'Cannot reach chat' }),
            { status: 422 },
        );
    });

    const service = createExternalNotificationService({
        store: mem.store,
        zaloAdapter: createZaloDeliveryAdapter({
            token: 'bot-tok',
            allowlist: TEST_ALLOWLIST,
            fetchImpl: mockFetch as unknown as typeof fetch,
        }),
        emailAdapter: createPilotEmailAdapter({
            allowlist: TEST_ALLOWLIST,
            writeOutbox: (id, rec) => mem.store.writePilotEmailOutbox(id, rec),
        }),
        now: () => 2000,
    });

    // 1. Individual dispatch: stu-1 Zalo accepted, stu-2 Zalo 422 -> email fallback
    const res1 = await service.dispatch(TEACHER, {
        eventId: 'ev-1',
        eventKind: 'homework_assigned',
        homeworkId: 'hw1',
        homeworkTitle: 'Unit 1',
        audience: { kind: 'students', studentIds: ['stu-1', 'stu-2'] },
    });
    expect(res1.summary.status).toBe('completed');
    expect(res1.outcomes.find((o) => o.studentId === 'stu-1')?.status).toBe('accepted');
    expect(res1.outcomes.find((o) => o.studentId === 'stu-2')?.status).toBe('fallback_email');
    expect(mem.emailOutbox).toHaveLength(1);
    expect(mem.emailOutbox[0].to).toBe('sky5@hocthem.net');

    // 2. Group-only failure -> teacher failure alert, ZERO class mass-email
    const res2 = await service.dispatch(TEACHER, {
        eventId: 'ev-2',
        eventKind: 'homework_assigned',
        homeworkId: 'hw2',
        homeworkTitle: 'Unit 2',
        audience: { kind: 'class', classId: 'cls1', studentIds: ['stu-1', 'stu-2'] },
        overrides: { deliveryMode: 'group' },
    });
    expect(res2.summary.status).toBe('failed');
    expect(res2.teacherFailureAlert).not.toBeNull();
    expect(res2.teacherFailureAlert?.homeworkId).toBe('hw2');
    expect(mem.emailOutbox).toHaveLength(1); // still 1 — no class mass-email!

    // 3. Deliberate skip (`none`) -> NO Zalo, NO email fallback
    const fetchCountBefore = mockFetch.mock.calls.length;
    const res3 = await service.dispatch(TEACHER, {
        eventId: 'ev-3',
        eventKind: 'homework_assigned',
        homeworkId: 'hw3',
        homeworkTitle: 'Unit 3',
        audience: { kind: 'students', studentIds: ['stu-1'] },
        overrides: { deliveryMode: 'none' },
    });
    expect(res3.summary.status).toBe('skipped');
    expect(mockFetch.mock.calls.length).toBe(fetchCountBefore);
    expect(mem.emailOutbox).toHaveLength(1);
});

it('prevents double-send on concurrent dispatch and retries ONLY failed/skipped targets server-side', async () => {
    const mem = createMemoryStore({
        homeworkOwners: { hw1: 'teacher-1' },
        homeworkTargets: { hw1: { type: 'students', studentIds: ['stu-1', 'stu-2'] } },
        users: {
            'stu-1': { displayName: 'Alice' },
            'stu-2': { displayName: 'Bob' },
        },
    });
    await mem.store.saveStudentConnection('stu-1', {
        studentId: 'stu-1',
        destinationId: 'zalo-stu-1',
        status: 'verified',
        confirmedByStudentAt: 1000,
        updatedAt: 1000,
        updatedBy: 'stu-1',
    });
    await mem.store.saveStudentConnection('stu-2', {
        studentId: 'stu-2',
        destinationId: 'zalo-stu-2',
        status: 'verified',
        confirmedByStudentAt: 1000,
        updatedAt: 1000,
        updatedBy: 'stu-2',
    });

    let stu2ShouldSucceed = false;
    const sentChats: string[] = [];
    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        sentChats.push(body.chat_id);
        if (body.chat_id === 'zalo-stu-1' || stu2ShouldSucceed) {
            return new Response(
                JSON.stringify({ ok: true, result: { message_id: `m-${sentChats.length}` } }),
                { status: 200 },
            );
        }
        return new Response(JSON.stringify({ ok: false, error_code: 500 }), { status: 500 });
    });

    const service = createExternalNotificationService({
        store: mem.store,
        zaloAdapter: createZaloDeliveryAdapter({
            token: 'bot-tok',
            allowlist: TEST_ALLOWLIST,
            fetchImpl: mockFetch as unknown as typeof fetch,
        }),
        emailAdapter: createPilotEmailAdapter({
            allowlist: TEST_ALLOWLIST,
            writeOutbox: (id, rec) => mem.store.writePilotEmailOutbox(id, rec),
        }),
        now: () => 3000,
    });

    // Concurrent dispatch with same runId -> atomic claim prevents double-send!
    const dispatchPayload = {
        eventId: 'run-atomic-1',
        eventKind: 'homework_assigned' as const,
        homeworkId: 'hw1',
        homeworkTitle: 'Atomic HW',
        audience: { kind: 'students' as const, studentIds: ['stu-1', 'stu-2'] },
        overrides: { emailFallbackEnabled: false },
    };
    await Promise.all([
        service.dispatch(TEACHER, dispatchPayload),
        service.dispatch(TEACHER, dispatchPayload),
    ]);
    expect(sentChats.filter((c) => c === 'zalo-stu-1')).toHaveLength(1);
    expect(sentChats.filter((c) => c === 'zalo-stu-2')).toHaveLength(1);

    // Concurrent retry -> retries ONLY stu-2 once, never re-sends stu-1, and persisted run is completed!
    stu2ShouldSucceed = true;
    const [retryA, retryB] = await Promise.all([
        service.retryRun(TEACHER, { homeworkId: 'hw1', runId: 'run-atomic-1' }),
        service.retryRun(TEACHER, { homeworkId: 'hw1', runId: 'run-atomic-1' }),
    ]);
    expect(sentChats.filter((c) => c === 'zalo-stu-1')).toHaveLength(1);
    expect(sentChats.filter((c) => c === 'zalo-stu-2')).toHaveLength(2);
    expect(retryA.summary.status === 'completed' || retryB.summary.status === 'completed').toBe(true);

    const persistedRuns = await service.getDeliveries(TEACHER, 'hw1');
    expect(persistedRuns).toHaveLength(1);
    expect(persistedRuns[0].summary.status).toBe('completed');
    expect(persistedRuns[0].summary.counts.accepted).toBe(2);
});

it('fails closed on unknown ownership, blocks super_admin clearing student opt-out, and enforces timing + targetKind validation', async () => {
    const mem = createMemoryStore({
        entityOwners: { class_cls1: 'teacher-1', class_cls2: 'teacher-1', saved_group_grp1: 'teacher-1' },
        homeworkOwners: { hw1: 'teacher-1', hwClass: 'teacher-1', hwUntargeted: 'teacher-1' },
        homeworkTargets: {
            hw1: { type: 'students', studentIds: ['stu-1'] },
            hwClass: { type: 'class', classId: 'cls1' },
        },
        classStudents: { cls1: ['stu-1'], cls2: ['stu-2'] },
        savedGroupStudents: { grp1: ['stu-1', 'stu-2'] },
    });
    const service = createExternalNotificationService({
        store: mem.store,
        zaloAdapter: createZaloDeliveryAdapter({ token: 'tok', allowlist: TEST_ALLOWLIST }),
        emailAdapter: createPilotEmailAdapter({
            allowlist: TEST_ALLOWLIST,
            writeOutbox: (id, rec) => mem.store.writePilotEmailOutbox(id, rec),
        }),
        now: () => 10_000,
    });

    // Unknown homework owner fails closed for non-admin teacher
    await expect(
        service.getDeliveries(TEACHER, 'unknown-hw'),
    ).rejects.toMatchObject({ statusCode: 403, code: 'HOMEWORK_OWNERSHIP_UNKNOWN' });

    // super_admin cannot clear student opt-out preference
    await expect(
        service.saveStudentPreference(SUPER_ADMIN, 'stu-1', { zaloOptOut: false }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN_STUDENT_PREFERENCE_OVERRIDE' });

    // Early scheduled dispatch rejected with 409
    await expect(
        service.dispatch(TEACHER, {
            eventId: 'ev-early',
            eventKind: 'homework_assigned',
            homeworkId: 'hw1',
            homeworkTitle: 'Future HW',
            audience: { kind: 'students', studentIds: ['stu-1'] },
            scheduledAvailableFrom: 99_999,
        }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'NOT_YET_AVAILABLE' });

    // Unknown homework recipients fail closed
    await expect(
        service.dispatch(TEACHER, {
            eventId: 'ev-untargeted',
            eventKind: 'homework_assigned',
            homeworkId: 'hwUntargeted',
            homeworkTitle: 'Untargeted HW',
            audience: { kind: 'students', studentIds: ['stu-1'] },
        }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'HOMEWORK_AUDIENCE_UNKNOWN' });

    // Unassigned student IDs cannot receive direct or edited saved-group dispatches
    await expect(
        service.dispatch(TEACHER, {
            eventId: 'ev-unassigned-direct',
            eventKind: 'homework_assigned',
            homeworkId: 'hw1',
            homeworkTitle: 'Scoped HW',
            audience: { kind: 'students', studentIds: ['stu-1', 'stu-victim'] },
        }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'UNAUTHORIZED_RECIPIENTS' });

    await expect(
        service.dispatch(TEACHER, {
            eventId: 'ev-unassigned-group',
            eventKind: 'homework_assigned',
            homeworkId: 'hw1',
            homeworkTitle: 'Scoped HW',
            audience: {
                kind: 'saved_group',
                groupId: 'grp1',
                groupName: 'Group 1',
                persistedStudentIds: ['stu-1', 'stu-2'],
                selectedStudentIds: ['stu-1', 'stu-2'],
            },
        }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'UNAUTHORIZED_RECIPIENTS' });

    // Mismatched class audience rejected
    await expect(
        service.dispatch(TEACHER, {
            eventId: 'ev-wrong-class',
            eventKind: 'homework_assigned',
            homeworkId: 'hwClass',
            homeworkTitle: 'Class 1 HW',
            audience: { kind: 'class', classId: 'cls2', studentIds: ['stu-2'] },
        }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'HOMEWORK_AUDIENCE_MISMATCH' });

    // Reminder evaluation also rejects unassigned students
    await expect(
        service.evaluateReminders(TEACHER, {
            eventKind: 'homework_deadline_reminder',
            homeworkId: 'hw1',
            homeworkTitle: 'Scoped HW',
            audience: { kind: 'students', studentIds: ['stu-1'] },
            dueAt: 50_000,
            homeworkLifecycle: {},
            students: [
                { studentId: 'stu-1', membershipStatus: 'active', submissionStatus: 'not_started' },
                { studentId: 'stu-victim', membershipStatus: 'active', submissionStatus: 'not_started' },
            ],
        }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'UNAUTHORIZED_RECIPIENTS' });

    // Malformed targetKind rejected at HTTP layer before touching store
    const handler = createExternalNotificationHttpHandler({
        service,
        authenticate: async () => TEACHER,
    });
    const traversal = await handler(
        new Request('http://localhost:8791/external-notifications/connections', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                targetKind: '../../users',
                entityId: 'cls1',
                destinationId: 'zgr-class-1',
                status: 'verified',
            }),
        }),
    );
    expect(traversal.status).toBe(400);
    expect(await traversal.json()).toMatchObject({ code: 'INVALID_TARGET_KIND' });
});
