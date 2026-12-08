import { expect, it, vi } from 'vitest';
import {
    createExternalNotificationHttpHandler,
    createExternalNotificationService, createPilotEmailAdapter,
} from '../external-notifications/index';
import {
    createMemoryCredentialStore, createMemoryStore, OTHER_TEACHER, seedActiveTeacherBot,
    STUDENT_1, SUPER_ADMIN, TEACHER, TEST_ALLOWLIST, TEST_WEBHOOK_BASE_URL,
} from './external-notifications.testHelpers';

it('forbids raw destination linking and super_admin student consent bypass, and audits admin group revokes with teacher notice', async () => {
    const mem = createMemoryStore({ entityOwners: { class_cls1: 'teacher-1' } });
    const credStore = createMemoryCredentialStore();
    await seedActiveTeacherBot(credStore, { teacherId: 'teacher-1', now: 5000 });
    const emailAdapter = createPilotEmailAdapter({
        allowlist: TEST_ALLOWLIST,
        writeOutbox: (id, rec) => mem.store.writePilotEmailOutbox(id, rec),
    });
    const service = createExternalNotificationService({
        store: mem.store,
        credentialStore: credStore,
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
        emailAdapter,
        now: () => 5000,
    });

    // Raw destination linking is disallowed for all roles
    await expect(
        service.upsertConnection(STUDENT_1, {
            targetKind: 'student',
            studentId: 'stu-1',
            destinationId: 'zalo-stu-1',
            status: 'verified',
        }),
    ).rejects.toMatchObject({ statusCode: 400, code: 'RAW_DESTINATION_ID_DISALLOWED' });

    // Non-student cannot issue student_dm link code
    for (const caller of [TEACHER, SUPER_ADMIN]) {
        await expect(service.issueLinkCode(caller, {
            targetType: 'student_dm', teacherId: TEACHER.uid,
        })).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN_STUDENT_CONSENT_BYPASS' });
    }

    // Other teacher cannot disconnect teacher-1's class connection
    await expect(
        service.disconnectConnection(OTHER_TEACHER, {
            targetKind: 'class',
            entityId: 'cls1',
            status: 'revoked',
        }),
    ).rejects.toMatchObject({ statusCode: 403 });

    // super_admin revoking teacher-1's class writes audit + owning teacher notice
    const adminEdit = await service.disconnectConnection(SUPER_ADMIN, {
        targetKind: 'class',
        entityId: 'cls1',
        status: 'revoked',
    });
    expect(adminEdit.teacherNotice).toBeDefined();
    expect(adminEdit.teacherNotice?.teacherId).toBe('teacher-1');
    expect(mem.audits.some((a) => a.actorUid === 'admin-1' && a.ownerTeacherId === 'teacher-1')).toBe(true);
});

it('reports bell write failure after an audited revoke and omits the notice for an admin-owned class', async () => {
    const mem = createMemoryStore({ entityOwners: { class_cls1: TEACHER.uid, class_adminClass: SUPER_ADMIN.uid } });
    const credStore = createMemoryCredentialStore();
    const bot1 = await seedActiveTeacherBot(credStore, { teacherId: TEACHER.uid, connectionId: 'zbot_t1', providerBotId: 'pbot-1' });
    const botAdmin = await seedActiveTeacherBot(credStore, { teacherId: SUPER_ADMIN.uid, connectionId: 'zbot_admin', providerBotId: 'pbot-admin' });
    const writeBell = vi.fn(async () => { throw new Error('RTDB unavailable'); });
    const service = createExternalNotificationService({
        store: { ...mem.store, writeTeacherBellNotification: writeBell },
        credentialStore: credStore,
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
        emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
    });
    const result = await service.disconnectConnection(SUPER_ADMIN, {
        targetKind: 'class', entityId: 'cls1', teacherBotConnectionId: bot1.connectionId, status: 'revoked',
    });
    expect(result.teacherNoticeStatus).toBe('failed');
    expect(result.teacherNotice).toBeUndefined();
    expect(await mem.store.getGroupConnection(bot1.connectionId, 'class', 'cls1')).toMatchObject({ status: 'revoked' });
    expect(mem.audits).toContainEqual(expect.objectContaining({ auditId: result.auditId, ownerTeacherId: TEACHER.uid }));

    const own = await service.disconnectConnection(SUPER_ADMIN, {
        targetKind: 'class', entityId: 'adminClass', teacherBotConnectionId: botAdmin.connectionId, status: 'revoked',
    });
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
    const credStore = createMemoryCredentialStore();
    const bot = await seedActiveTeacherBot(credStore, { teacherId: 'teacher-1', now: 1000 });
    await mem.store.saveStudentConnection(bot.connectionId, 'stu-1', {
        studentId: 'stu-1',
        teacherId: 'teacher-1',
        teacherBotConnectionId: bot.connectionId,
        destinationRevision: 1,
        destinationId: 'zalo-stu-1',
        status: 'verified',
        confirmedByStudentAt: 1000,
        updatedAt: 1000,
        updatedBy: 'stu-1',
    });
    await mem.store.saveStudentConnection(bot.connectionId, 'stu-2', {
        studentId: 'stu-2',
        teacherId: 'teacher-1',
        teacherBotConnectionId: bot.connectionId,
        destinationRevision: 1,
        destinationId: 'zalo-stu-2',
        status: 'verified',
        confirmedByStudentAt: 1000,
        updatedAt: 1000,
        updatedBy: 'stu-2',
    });
    await mem.store.saveGroupConnection(bot.connectionId, 'class', 'cls1', {
        entityKind: 'class',
        entityId: 'cls1',
        ownerTeacherId: 'teacher-1',
        teacherBotConnectionId: bot.connectionId,
        destinationRevision: 1,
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
        credentialStore: credStore,
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
        fetchImpl: mockFetch as unknown as typeof fetch,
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
    const credStore = createMemoryCredentialStore();
    const bot = await seedActiveTeacherBot(credStore, { teacherId: 'teacher-1', now: 1000 });
    await mem.store.saveStudentConnection(bot.connectionId, 'stu-1', {
        studentId: 'stu-1',
        teacherId: 'teacher-1',
        teacherBotConnectionId: bot.connectionId,
        destinationRevision: 1,
        destinationId: 'zalo-stu-1',
        status: 'verified',
        confirmedByStudentAt: 1000,
        updatedAt: 1000,
        updatedBy: 'stu-1',
    });
    await mem.store.saveStudentConnection(bot.connectionId, 'stu-2', {
        studentId: 'stu-2',
        teacherId: 'teacher-1',
        teacherBotConnectionId: bot.connectionId,
        destinationRevision: 1,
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
        credentialStore: credStore,
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
        fetchImpl: mockFetch as unknown as typeof fetch,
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
        credentialStore: createMemoryCredentialStore(),
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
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

it('enforces class ownership, Book Homework whole-class projection, saved-group member staleness, retry revalidation, and authoritative timing', async () => {
    const homeworkTargets: Record<string, { type: 'class'; classId: string } | { type: 'students'; studentIds: string[] }> = {
        hwOtherClass: { type: 'class', classId: 'clsOther' },
        hwBookClass: { type: 'students', studentIds: ['stu-1', 'stu-2'] },
        hwBookPartial: { type: 'students', studentIds: ['stu-1'] },
        hwScheduled: { type: 'students', studentIds: ['stu-1'] },
        hwReminder: { type: 'students', studentIds: ['stu-1'] },
        hwRetryAuth: { type: 'students', studentIds: ['stu-1', 'stu-2'] },
        hwSavedStale: { type: 'students', studentIds: ['stu-1'] },
    };
    const savedGroupStudents: Record<string, string[]> = { grp1: ['stu-1', 'stu-2'] };
    const mem = createMemoryStore({
        entityOwners: {
            class_cls1: TEACHER.uid,
            class_clsOther: OTHER_TEACHER.uid,
            saved_group_grp1: TEACHER.uid,
        },
        homeworkOwners: Object.fromEntries(Object.keys(homeworkTargets).map(id => [id, TEACHER.uid])),
        homeworkTargets,
        homeworkBookFlags: { hwBookClass: true, hwBookPartial: true },
        homeworkTimes: {
            hwScheduled: { assignedAt: 1_000, scheduledAvailableFrom: 50_000 },
            hwReminder: { assignedAt: 1_000, dueAt: 10_000 + 72 * 60 * 60 * 1000 },
        },
        classStudents: { cls1: ['stu-1', 'stu-2'], clsOther: ['stu-other'] },
        savedGroupStudents,
        teacherStudents: { [TEACHER.uid]: ['stu-1', 'stu-2'] },
    });

    const credStore = createMemoryCredentialStore();
    const bot = await seedActiveTeacherBot(credStore, { teacherId: TEACHER.uid, now: 1000 });
    await mem.store.saveStudentConnection(bot.connectionId, 'stu-1', {
        studentId: 'stu-1', teacherId: TEACHER.uid, teacherBotConnectionId: bot.connectionId,
        destinationRevision: 1, destinationId: 'zalo-stu-1', status: 'verified',
        confirmedByStudentAt: 1000, updatedAt: 1000, updatedBy: 'stu-1',
    });
    await mem.store.saveStudentConnection(bot.connectionId, 'stu-2', {
        studentId: 'stu-2', teacherId: TEACHER.uid, teacherBotConnectionId: bot.connectionId,
        destinationRevision: 1, destinationId: 'zalo-stu-2', status: 'verified',
        confirmedByStudentAt: 1000, updatedAt: 1000, updatedBy: 'stu-2',
    });
    await mem.store.saveGroupConnection(bot.connectionId, 'class', 'cls1', {
        entityKind: 'class', entityId: 'cls1', ownerTeacherId: TEACHER.uid,
        teacherBotConnectionId: bot.connectionId, destinationRevision: 1,
        destinationId: 'zgr-class-1', status: 'verified', updatedAt: 1000, updatedBy: TEACHER.uid,
    });

    let failStu2 = true;
    const sentChats: string[] = [];
    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        sentChats.push(body.chat_id);
        if (body.chat_id === 'zalo-stu-2' && failStu2) {
            return Response.json({ ok: false, error_code: 500 }, { status: 500 });
        }
        return Response.json({ ok: true, result: { message_id: `msg-${sentChats.length}` } });
    });

    const service = createExternalNotificationService({
        store: mem.store,
        credentialStore: credStore,
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
        fetchImpl: mockFetch as unknown as typeof fetch,
        emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
        now: () => 10_000,
    });

    // 1. Class homework pointing to another teacher's class cannot authorize private dispatch or reminder eval
    await expect(service.dispatch(TEACHER, {
        eventId: 'ev-other-class', eventKind: 'homework_assigned', homeworkId: 'hwOtherClass', homeworkTitle: 'Forged',
        audience: { kind: 'students', studentIds: ['stu-other'] },
    })).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

    // 2. Book Homework whole-class projection succeeds when every active class member is assigned, fails if partial
    const bookRes = await service.dispatch(TEACHER, {
        eventId: 'ev-book-class', eventKind: 'homework_assigned', homeworkId: 'hwBookClass', homeworkTitle: 'Book Ch 1',
        homeworkFlow: 'book', audience: { kind: 'class', classId: 'cls1', studentIds: [] },
        overrides: { deliveryMode: 'group' },
    });
    expect(bookRes.summary.status).toBe('completed');
    expect(sentChats).toContain('zgr-class-1');

    await expect(service.dispatch(TEACHER, {
        eventId: 'ev-book-partial', eventKind: 'homework_assigned', homeworkId: 'hwBookPartial', homeworkTitle: 'Partial Book',
        homeworkFlow: 'book', audience: { kind: 'class', classId: 'cls1', studentIds: [] },
        overrides: { deliveryMode: 'group' },
    })).rejects.toMatchObject({ statusCode: 403, code: 'UNAUTHORIZED_RECIPIENTS' });

    // 3. Authoritative scheduledAvailableFrom blocks dispatch even when caller omits scheduledAvailableFrom
    await expect(service.dispatch(TEACHER, {
        eventId: 'ev-sched-bypass', eventKind: 'homework_assigned', homeworkId: 'hwScheduled', homeworkTitle: 'Future',
        audience: { kind: 'students', studentIds: ['stu-1'] },
    })).rejects.toMatchObject({ statusCode: 409, code: 'NOT_YET_AVAILABLE' });

    // 4. Direct reminder dispatch outside the 24h window is rejected with 409 REMINDER_NOT_DUE (even if caller passes a closer dueAt)
    await expect(service.dispatch(TEACHER, {
        eventId: 'ev-rem-early', eventKind: 'homework_deadline_reminder', homeworkId: 'hwReminder', homeworkTitle: 'Far Due',
        audience: { kind: 'students', studentIds: ['stu-1'] },
        dueAt: 10_000 + 60 * 60 * 1000,
    })).rejects.toMatchObject({ statusCode: 409, code: 'REMINDER_NOT_DUE' });

    // 4b. Reminder dispatch with no committed homework deadline fails closed with 409 HOMEWORK_DEADLINE_UNKNOWN
    await expect(service.dispatch(TEACHER, {
        eventId: 'ev-rem-nodue', eventKind: 'homework_deadline_reminder', homeworkId: 'hwSavedStale', homeworkTitle: 'No Due',
        audience: { kind: 'students', studentIds: ['stu-1'] },
        dueAt: 10_000 + 60 * 60 * 1000,
    })).rejects.toMatchObject({ statusCode: 409, code: 'HOMEWORK_DEADLINE_UNKNOWN' });

    // 5. Saved-group connection records verifiedMemberIds; editing saved group detaches Zalo group delivery!
    await mem.store.saveGroupConnection(bot.connectionId, 'saved_group', 'grp1', {
        entityKind: 'saved_group', entityId: 'grp1', ownerTeacherId: TEACHER.uid,
        teacherBotConnectionId: bot.connectionId, destinationRevision: 1,
        destinationId: 'zgr-class-1', status: 'verified', verifiedMemberIds: ['stu-1', 'stu-2'],
        updatedAt: 1000, updatedBy: TEACHER.uid,
    });
    savedGroupStudents.grp1 = ['stu-1']; // stu-2 removed from Firestore saved group!
    sentChats.length = 0;
    const staleRes = await service.dispatch(TEACHER, {
        eventId: 'ev-stale-group', eventKind: 'homework_assigned', homeworkId: 'hwSavedStale', homeworkTitle: 'Edited Group',
        audience: {
            kind: 'saved_group', groupId: 'grp1', groupName: 'G1',
            persistedStudentIds: ['stu-1'], selectedStudentIds: ['stu-1'],
        },
        overrides: { deliveryMode: 'group' },
    });
    expect(staleRes.outcomes).toEqual([expect.objectContaining({ destinationKind: 'zalo_private', studentId: 'stu-1', status: 'accepted' })]);
    expect(sentChats).toEqual(['zalo-stu-1']);

    // 6. Retry revalidates pending recipients against current homework target
    await service.dispatch(TEACHER, {
        eventId: 'ev-retry-auth', eventKind: 'homework_assigned', homeworkId: 'hwRetryAuth', homeworkTitle: 'Retry Auth',
        audience: { kind: 'students', studentIds: ['stu-1', 'stu-2'] },
        overrides: { emailFallbackEnabled: false },
    });
    failStu2 = false;
    homeworkTargets.hwRetryAuth = { type: 'students', studentIds: ['stu-1'] }; // stu-2 removed from homework!
    await expect(service.retryRun(TEACHER, { homeworkId: 'hwRetryAuth', runId: 'ev-retry-auth' }))
        .rejects.toMatchObject({ statusCode: 403, code: 'UNAUTHORIZED_RECIPIENTS' });

    // 7. Non-finite scheduledAvailableFrom cannot bypass committed schedule
    await expect(service.dispatch(TEACHER, {
        eventId: 'ev-sched-nan', eventKind: 'homework_assigned', homeworkId: 'hwScheduled', homeworkTitle: 'NaN Bypass',
        audience: { kind: 'students', studentIds: ['stu-1'] },
        scheduledAvailableFrom: Number.NaN,
    })).rejects.toMatchObject({ statusCode: 409, code: 'NOT_YET_AVAILABLE' });

    // 8. Legacy saved-group connection without verifiedMemberIds snapshot forces detachment
    await mem.store.saveGroupConnection(bot.connectionId, 'saved_group', 'grp1', {
        entityKind: 'saved_group', entityId: 'grp1', ownerTeacherId: TEACHER.uid,
        teacherBotConnectionId: bot.connectionId, destinationRevision: 2,
        destinationId: 'zgr-class-1', status: 'verified', updatedAt: 1000, updatedBy: TEACHER.uid,
    });
    sentChats.length = 0;
    const legacyRes = await service.dispatch(TEACHER, {
        eventId: 'ev-legacy-nosnap', eventKind: 'homework_assigned', homeworkId: 'hwSavedStale', homeworkTitle: 'No Snapshot',
        audience: {
            kind: 'saved_group', groupId: 'grp1', groupName: 'G1',
            persistedStudentIds: ['stu-1'], selectedStudentIds: ['stu-1'],
        },
        overrides: { deliveryMode: 'group' },
    });
    expect(legacyRes.outcomes).toEqual([expect.objectContaining({ destinationKind: 'zalo_private', studentId: 'stu-1', status: 'accepted' })]);
    expect(sentChats).toEqual(['zalo-stu-1']);

    // 9. Explicit homework target containing a student outside the teacher's active classes is rejected
    homeworkTargets.hwRetryAuth = { type: 'students', studentIds: ['stu-outside-classes'] };
    await expect(service.dispatch(TEACHER, {
        eventId: 'ev-outside-class', eventKind: 'homework_assigned', homeworkId: 'hwRetryAuth', homeworkTitle: 'Outside',
        audience: { kind: 'students', studentIds: ['stu-outside-classes'] },
    })).rejects.toMatchObject({ statusCode: 403, code: 'UNAUTHORIZED_RECIPIENTS' });

    // 10. Delivered message uses committed homework.dueAt, preserves templateValues, refreshes pre-fix/removed/edited deadlines, and persists updated snapshot
    const baseNow = Date.UTC(2026, 11, 7, 12, 0, 0);
    const assignedAt = baseNow - 48 * 60 * 60 * 1000;
    const initialDueAt = baseNow + 12 * 60 * 60 * 1000;
    const updatedDueAt = baseNow + 18 * 60 * 60 * 1000;
    const deadlineTimes: Record<string, { assignedAt?: number; dueAt?: number | null }> = {
        hwDeadlineMsg: { assignedAt, dueAt: initialDueAt },
        hwRemovedDue: { assignedAt, dueAt: initialDueAt },
    };
    const dlMem = createMemoryStore({
        homeworkOwners: { hwDeadlineMsg: TEACHER.uid, hwRemovedDue: TEACHER.uid },
        homeworkTargets: {
            hwDeadlineMsg: { type: 'students', studentIds: ['stu-1'] },
            hwRemovedDue: { type: 'students', studentIds: ['stu-1'] },
        },
        homeworkTimes: deadlineTimes,
        teacherStudents: { [TEACHER.uid]: ['stu-1'] },
    });
    const dlCredStore = createMemoryCredentialStore();
    const dlBot = await seedActiveTeacherBot(dlCredStore, { teacherId: TEACHER.uid, now: baseNow });
    await dlMem.store.saveStudentConnection(dlBot.connectionId, 'stu-1', {
        studentId: 'stu-1', teacherId: TEACHER.uid, teacherBotConnectionId: dlBot.connectionId,
        destinationRevision: 1, destinationId: 'zalo-stu-1', status: 'verified',
        confirmedByStudentAt: 1000, updatedAt: 1000, updatedBy: 'stu-1',
    });
    const deliveredTexts: string[] = [];
    let failCount = 1;
    let dlNow = baseNow;
    const dlService = createExternalNotificationService({
        store: dlMem.store,
        credentialStore: dlCredStore,
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
        fetchImpl: (async (_u: RequestInfo | URL, init?: RequestInit) => {
            deliveredTexts.push(String(JSON.parse(String(init?.body ?? '{}')).text));
            if (failCount > 0) {
                failCount -= 1;
                return Response.json({ ok: false, error_code: 500 }, { status: 500 });
            }
            return Response.json({ ok: true, result: { message_id: `dl-msg-${deliveredTexts.length}` } });
        }) as typeof fetch,
        emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: dlMem.store.writePilotEmailOutbox }),
        now: () => dlNow,
    });
    await dlService.dispatch(TEACHER, {
        eventId: 'ev-dl-1', eventKind: 'homework_deadline_reminder', homeworkId: 'hwDeadlineMsg', homeworkTitle: 'Deadline HW',
        audience: { kind: 'students', studentIds: ['stu-1'] },
        overrides: { emailFallbackEnabled: false, customTemplate: '{{className}} due {{dueDate}} {{homeworkLink}}' },
        templateValues: { className: 'Math 101', dueDate: 'FAKE-YEAR-2099' },
    });
    expect(deliveredTexts[0]).toContain('Math 101');
    expect(deliveredTexts[0]).toContain(new Date(initialDueAt).toISOString());
    expect(deliveredTexts[0]).not.toContain('FAKE-YEAR-2099');

    // Simulate pre-fix stale stored text WITH UNCHANGED deadline -> retry still refreshes and persists updated snapshot
    const storedBeforeRetry = await dlMem.store.getDeliveryRun('hwDeadlineMsg', 'ev-dl-1');
    await dlMem.store.saveDeliveryRun({ ...storedBeforeRetry!, renderedIndividualMessage: 'Stale FAKE-YEAR-2099' });
    failCount = 1;
    dlNow = baseNow + 500;
    await dlService.retryRun(TEACHER, { homeworkId: 'hwDeadlineMsg', runId: 'ev-dl-1' });
    expect(deliveredTexts[1]).toContain('Math 101');
    expect(deliveredTexts[1]).toContain(new Date(initialDueAt).toISOString());
    expect(deliveredTexts[1]).not.toContain('FAKE-YEAR-2099');

    // Editing committed deadline before next retry -> refreshes text + persists updated snapshot
    deadlineTimes.hwDeadlineMsg = { assignedAt, dueAt: updatedDueAt };
    dlNow = baseNow + 1000;
    await dlService.retryRun(TEACHER, { homeworkId: 'hwDeadlineMsg', runId: 'ev-dl-1' });
    expect(deliveredTexts[2]).toContain('Math 101');
    expect(deliveredTexts[2]).toContain(new Date(updatedDueAt).toISOString());
    expect(deliveredTexts[2]).not.toContain(new Date(initialDueAt).toISOString());
    const savedAfterRetry = await dlMem.store.getDeliveryRun('hwDeadlineMsg', 'ev-dl-1');
    expect(savedAfterRetry?.plan.effectiveDeadlineAt).toBe(updatedDueAt);
    expect(savedAfterRetry?.renderedIndividualMessage).toContain(new Date(updatedDueAt).toISOString());

    // Pre-fix stored run missing templateValuesCaptured + templateValues fails explicitly (never drops {{className}} silently)
    const legacyBase = await dlMem.store.getDeliveryRun('hwDeadlineMsg', 'ev-dl-1');
    const { templateValues: _dropped, templateValuesCaptured: _droppedFlag, ...withoutTemplateValues } = legacyBase!;
    await dlMem.store.createDeliveryRun({
        ...withoutTemplateValues,
        runId: 'ev-dl-legacy-nosnap',
        eventId: 'ev-dl-legacy-nosnap',
        outcomes: [{
            destinationKey: 'student:stu-1',
            destinationKind: 'zalo_private',
            studentId: 'stu-1',
            status: 'failed',
            reason: 'Simulated legacy failure',
            attemptedAt: baseNow,
            attemptNumber: 1,
        }],
    });
    await expect(dlService.retryRun(TEACHER, { homeworkId: 'hwDeadlineMsg', runId: 'ev-dl-legacy-nosnap' }))
        .rejects.toMatchObject({ statusCode: 409, code: 'RUN_TEMPLATE_VALUES_UNAVAILABLE' });

    // Fresh individual assignment with {{className}} and empty/no className succeeds on fresh dispatch AND retry (never blocked by legacy guard)
    failCount = 1;
    await dlService.dispatch(TEACHER, {
        eventId: 'ev-dl-fresh-noclass', eventKind: 'homework_assigned', homeworkId: 'hwRemovedDue', homeworkTitle: 'Reading',
        audience: { kind: 'students', studentIds: ['stu-1'] },
        overrides: { emailFallbackEnabled: false, customTemplate: '{{className}} homework {{homeworkTitle}}' },
    });
    expect(deliveredTexts[deliveredTexts.length - 1]).toBe('homework Reading');
    dlNow = baseNow + 1500;
    await dlService.retryRun(TEACHER, { homeworkId: 'hwRemovedDue', runId: 'ev-dl-fresh-noclass' });
    expect(deliveredTexts[deliveredTexts.length - 1]).toBe('homework Reading');

    // Empty / whitespace stored templateValues.className falls back consistently to audience.className
    const clsMem = createMemoryStore({
        entityOwners: { class_cls1: TEACHER.uid },
        homeworkOwners: { hwClsFallback: TEACHER.uid },
        homeworkTargets: { hwClsFallback: { type: 'class', classId: 'cls1' } },
        homeworkTimes: { hwClsFallback: { assignedAt, dueAt: initialDueAt } },
        classStudents: { cls1: ['stu-1'] },
    });
    const clsCredStore = createMemoryCredentialStore();
    const clsBot = await seedActiveTeacherBot(clsCredStore, { teacherId: TEACHER.uid, now: baseNow });
    await clsMem.store.saveStudentConnection(clsBot.connectionId, 'stu-1', {
        studentId: 'stu-1', teacherId: TEACHER.uid, teacherBotConnectionId: clsBot.connectionId,
        destinationRevision: 1, destinationId: 'zalo-stu-1', status: 'verified',
        confirmedByStudentAt: 1000, updatedAt: 1000, updatedBy: 'stu-1',
    });
    const clsTexts: string[] = [];
    const clsService = createExternalNotificationService({
        store: clsMem.store,
        credentialStore: clsCredStore,
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
        fetchImpl: (async (_u: RequestInfo | URL, init?: RequestInit) => {
            clsTexts.push(String(JSON.parse(String(init?.body ?? '{}')).text));
            return Response.json({ ok: true, result: { message_id: 'cls-msg-1' } });
        }) as typeof fetch,
        emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: clsMem.store.writePilotEmailOutbox }),
        now: () => baseNow,
    });
    await clsService.dispatch(TEACHER, {
        eventId: 'ev-cls-whitespace', eventKind: 'homework_assigned', homeworkId: 'hwClsFallback', homeworkTitle: 'Reading',
        audience: { kind: 'class', classId: 'cls1', className: 'Math 101', studentIds: ['stu-1'] },
        overrides: { deliveryMode: 'individual', emailFallbackEnabled: false, customTemplate: '{{className}} homework {{homeworkTitle}}' },
        templateValues: { className: '   ' },
    });
    expect(clsTexts[0]).toBe('Math 101 homework Reading');

    // Assignment retry after committed deadline is removed (dueAt: null) -> refreshes to "No deadline"
    failCount = 1;
    await dlService.dispatch(TEACHER, {
        eventId: 'ev-dl-removed', eventKind: 'homework_assigned', homeworkId: 'hwRemovedDue', homeworkTitle: 'Removed Due HW',
        audience: { kind: 'students', studentIds: ['stu-1'] },
        overrides: { emailFallbackEnabled: false },
    });
    deadlineTimes.hwRemovedDue = { assignedAt, dueAt: null };
    dlNow = baseNow + 2000;
    await dlService.retryRun(TEACHER, { homeworkId: 'hwRemovedDue', runId: 'ev-dl-removed' });
    expect(deliveredTexts[deliveredTexts.length - 1]).toContain('No deadline');
    expect(deliveredTexts[deliveredTexts.length - 1]).not.toContain(new Date(initialDueAt).toISOString());
    const savedRemoved = await dlMem.store.getDeliveryRun('hwRemovedDue', 'ev-dl-removed');
    expect(savedRemoved?.plan.effectiveDeadlineAt).toBeNull();
    expect(savedRemoved?.renderedIndividualMessage).toContain('No deadline');
});
