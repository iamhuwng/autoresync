import { describe, expect, it, vi } from 'vitest';
import {
    ZALO_DISPOSABLE_PROJECT_ID, assertDisposableProject, createExternalNotificationHttpHandler,
    createExternalNotificationService, createFirebaseRtdbExternalNotificationStore, createPilotEmailAdapter,
    createZaloDeliveryAdapter, redactZaloToken,
} from '../external-notifications/index';
import { createMemoryStore, OTHER_TEACHER, STUDENT_1, SUPER_ADMIN, TEACHER, TEST_ALLOWLIST } from './external-notifications.testHelpers';

describe('External Notification planning', () => {
    it('evaluates reminders respecting live membership, extensions, and archive/delete cancellation', async () => {
        const baseNow = 10_000_000;
        const dueAt = baseNow + 12 * 60 * 60 * 1000; // 12h away (inside 24h window)
        const activeDueAt = baseNow + 36 * 60 * 60 * 1000;
        const extendedDueAt = baseNow + 48 * 60 * 60 * 1000; // 48h away (deferred)
        const homeworkTimes: Record<string, { assignedAt?: number; scheduledAvailableFrom?: number; dueAt?: number }> = {
            hw1: { assignedAt: 1, dueAt },
        };
        const mem = createMemoryStore({
            entityOwners: { class_cls1: 'teacher-1' },
            homeworkOwners: { hw1: 'teacher-1' },
            homeworkTargets: { hw1: { type: 'class', classId: 'cls1' } },
            homeworkTimes,
            users: {
                'stu-1': { displayName: 'Active Unsubmitted', verifiedEmail: 'sky4@hocthem.net' },
                'stu-2': { displayName: 'Extended Student', verifiedEmail: 'sky5@hocthem.net' },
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

        const service = createExternalNotificationService({
            store: mem.store,
            zaloAdapter: createZaloDeliveryAdapter({ token: 'tok', allowlist: TEST_ALLOWLIST }),
            emailAdapter: createPilotEmailAdapter({
                allowlist: TEST_ALLOWLIST,
                writeOutbox: (id, rec) => mem.store.writePilotEmailOutbox(id, rec),
            }),
            now: () => baseNow,
        });

        // Archived homework cancels reminders
        const archived = await service.evaluateReminders(TEACHER, {
            eventKind: 'homework_deadline_reminder',
            homeworkId: 'hw1',
            homeworkTitle: 'HW 1',
            audience: { kind: 'class', classId: 'cls1', studentIds: ['stu-1', 'stu-2'] },
            overrides: { deliveryMode: 'individual', send24hReminder: true },
            dueAt,
            homeworkLifecycle: { archived: true },
            students: [
                { studentId: 'stu-1', membershipStatus: 'active', submissionStatus: 'not_started' },
            ],
        });
        expect(archived.evaluation.cancelledReason).toBe('homework_inactive');

        // Active class homework with extension & pending_approval exclusion
        homeworkTimes.hw1 = { assignedAt: 1, dueAt: activeDueAt };
        const active = await service.evaluateReminders(TEACHER, {
            eventKind: 'homework_deadline_reminder',
            homeworkId: 'hw1',
            homeworkTitle: 'HW 1',
            audience: { kind: 'class', classId: 'cls1', studentIds: ['stu-1', 'stu-2', 'stu-pending'] },
            overrides: { deliveryMode: 'individual', send24hReminder: true },
            dueAt: activeDueAt,
            homeworkLifecycle: { archived: false, deleted: false },
            students: [
                { studentId: 'stu-1', membershipStatus: 'active', submissionStatus: 'not_started' },
                {
                    studentId: 'stu-2',
                    membershipStatus: 'active',
                    submissionStatus: 'not_started',
                    customDueAt: extendedDueAt,
                },
                { studentId: 'stu-pending', membershipStatus: 'pending_approval', submissionStatus: 'not_started' },
            ],
        });
        expect(active.evaluation.eligibleStudentIds).toEqual(['stu-1', 'stu-2']);
        expect(active.evaluation.individualActions.find((a) => a.studentId === 'stu-2')?.action).toBe('deferred');
    });
});

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const PRIVATE = {
    studentId: 'stu-1', destinationId: 'zalo-stu-1', status: 'verified' as const,
    updatedAt: 1, updatedBy: 'stu-1', confirmedByStudentAt: 1,
};

function makeService(mem: ReturnType<typeof createMemoryStore>, token = 'test-token') {
    const provider = vi.fn(async () => Response.json({ ok: true, result: { message_id: 'mock' } }));
    const service = createExternalNotificationService({
        store: mem.store, now: () => NOW,
        zaloAdapter: createZaloDeliveryAdapter({ token, allowlist: TEST_ALLOWLIST, fetchImpl: provider }),
        emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
    });
    return { service, provider };
}

it('uses canonical saved-group membership and renders the template with its own homework URL', async () => {
    const mem = createMemoryStore({
        entityOwners: { saved_group_group1: TEACHER.uid },
        savedGroupStudents: { group1: ['stu-1', 'stu-2'] },
        homeworkOwners: { hw1: TEACHER.uid },
        homeworkTargets: { hw1: { type: 'students', studentIds: ['stu-1'] } },
    });
    const { service, provider } = makeService(mem);
    await mem.store.saveStudentConnection('stu-1', PRIVATE);
    await service.upsertConnection(TEACHER, { targetKind: 'saved_group', entityId: 'group1', status: 'verified', destinationId: 'zgr-class-1' });
    const body = {
        eventId: 'assignment-1', eventKind: 'homework_assigned', homeworkId: 'hw1', homeworkTitle: 'A homework',
        audience: {
            kind: 'saved_group', groupId: 'group1', groupName: 'Saved',
            persistedStudentIds: ['stu-1'], selectedStudentIds: ['stu-1'],
        },
        overrides: { deliveryMode: 'both', customTemplate: 'Read {{homeworkTitle}} at {{homeworkLink}}' },
        renderedIndividualMessage: 'Discard this pre-rendered message',
        renderedGroupMessage: 'Discard this group message',
        templateValues: { homeworkLink: '/student/homework/wrong' },
    };
    const handler = createExternalNotificationHttpHandler({ service, authenticate: async () => TEACHER });
    const response = await handler(new Request('http://localhost:8791/external-notifications/dispatch', {
        method: 'POST', body: JSON.stringify(body),
    }));
    expect(response.status).toBe(200);
    expect(provider).toHaveBeenCalledTimes(1);
    const run = await mem.store.getDeliveryRun('hw1', 'assignment-1');
    expect(run?.plan).toMatchObject({ savedGroupDetached: true, effectiveDeliveryMode: 'individual' });
    expect(run?.renderedIndividualMessage).toBe('Read A homework at https://luyentap-zalo-qa-20261207.web.app/student/homework/hw1');
    const invalid = await handler(new Request('http://localhost:8791/external-notifications/dispatch', {
        method: 'POST', body: JSON.stringify({ ...body, eventId: 'invalid-template', overrides: { customTemplate: '{{unsupported}}' } }),
    }));
    expect(invalid.status).toBe(400);
    expect(provider).toHaveBeenCalledTimes(1);
});

it('rejects forbidden literal links and empty messages before updating group defaults', async () => {
    const mem = createMemoryStore({ entityOwners: { class_cls1: TEACHER.uid } });
    const { service } = makeService(mem);
    const handler = createExternalNotificationHttpHandler({ service, authenticate: async () => TEACHER });
    const save = (customTemplate: string) => handler(new Request('http://localhost:8791/external-notifications/preferences', {
        method: 'PUT',
        body: JSON.stringify({
            entityKind: 'class', entityId: 'cls1',
            preference: {
                deliveryMode: 'group', emailFallbackEnabled: false, sendOnAssignment: true, send24hReminder: true,
                customTemplate,
            },
        }),
    }));
    expect((await save('Read {{homeworkLink}}')).status).toBe(200);

    for (const [template, error] of [
        ['Read https://example.com', 'Message text must use {{homeworkLink}} for the homework link.'],
        ['Read ht<z st="b">tps://</z>example.com', 'Message text must use {{homeworkLink}} for the homework link.'],
        ['', 'Rendered notification message cannot be empty.'],
        ['<z-line st="lst_1"> </z-line>', 'Rendered notification message cannot be empty.'],
    ]) {
        const response = await save(template);
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ code: 'INVALID_TEMPLATE', error });
    }
    expect(await mem.store.getTeacherPreference(TEACHER.uid, 'class', 'cls1')).toMatchObject({
        customTemplate: 'Read {{homeworkLink}}',
    });
});

it('evaluates within the 24-hour window from committed timing and strips addresses from the HTTP preview', async () => {
    const dueAt = NOW + DAY - 1000;
    const mem = createMemoryStore({
        homeworkOwners: { hw1: TEACHER.uid },
        homeworkTargets: { hw1: { type: 'students', studentIds: ['stu-1', 'stu-2'] } },
        homeworkTimes: { hw1: { assignedAt: NOW - 2 * DAY, scheduledAvailableFrom: NOW - DAY, dueAt } },
        users: { 'stu-2': { verifiedEmail: 'sky5@hocthem.net' } },
    });
    const { service, provider } = makeService(mem);
    await mem.store.saveStudentConnection('stu-1', PRIVATE);
    const handler = createExternalNotificationHttpHandler({ service, authenticate: async () => TEACHER });
    const response = await handler(new Request('http://localhost:8791/external-notifications/reminders/evaluate', {
        method: 'POST',
        body: JSON.stringify({
            eventKind: 'homework_deadline_reminder', homeworkId: 'hw1',
            audience: { kind: 'students', studentIds: ['stu-1', 'stu-2'] }, dueAt,
            scheduledAvailableFrom: NOW + DAY,
            homeworkLifecycle: {},
            students: ['stu-1', 'stu-2'].map(studentId => ({ studentId, submissionStatus: 'not_started' })),
        }),
    }));
    expect(response.status).toBe(200);
    const { plan, evaluation } = await response.json();
    expect(plan.assignmentReferenceAt).toBe(NOW - DAY);
    expect(evaluation.individualActions).toMatchObject([
        { studentId: 'stu-1', action: 'zalo_private', effectiveDueAt: dueAt, scheduledReminderAt: NOW - 1000 },
        { studentId: 'stu-2', action: 'email_fallback', effectiveDueAt: dueAt, scheduledReminderAt: NOW - 1000 },
    ]);
    for (const action of evaluation.individualActions) {
        expect(action).not.toHaveProperty('destinationId');
        expect(action).not.toHaveProperty('emailAddress');
    }
    expect(provider).not.toHaveBeenCalled();
});

it('warns for missing Bot configuration and for non-allowlisted class and student destinations', async () => {
    const mem = createMemoryStore({ entityOwners: { class_cls1: TEACHER.uid } });
    const configured = makeService(mem);
    const saved = await configured.service.upsertConnection(TEACHER, {
        targetKind: 'class', entityId: 'cls1', status: 'verified', destinationId: TEST_ALLOWLIST.zaloGroupIdAllowlist[0],
    });
    await expect(configured.service.upsertConnection(TEACHER, {
        targetKind: 'class', entityId: 'cls1', status: 'verified', destinationId: 'blocked-group',
    })).rejects.toMatchObject({ statusCode: 400, code: 'PILOT_DESTINATION_DENIED' });
    expect(await mem.store.getGroupConnection('class', 'cls1')).toEqual(saved.connection);
    // Existing connections can become blocked when the pilot allowlist changes.
    const group = await mem.store.getGroupConnection('class', 'cls1');
    if (!group) throw new Error('Expected the saved group connection');
    await mem.store.saveGroupConnection('class', 'cls1', { ...group, destinationId: 'blocked-group' });
    await mem.store.saveStudentConnection('stu-1', { ...PRIVATE, destinationId: 'blocked-user' });
    const input = {
        eventKind: 'homework_assigned' as const,
        audience: { kind: 'class' as const, classId: 'cls1', studentIds: ['stu-1'] },
        overrides: { deliveryMode: 'both' as const },
    };
    const result = await configured.service.checkReadiness(TEACHER, input);
    expect(result).toMatchObject({ zaloConfigured: true, readiness: { ready: false, groupReady: false, readyPrivateCount: 0 } });
    expect(result.readiness.warnings.filter(w => w.code === 'pilot_destination_denied')).toHaveLength(2);
    const unconfigured = await makeService(mem, '').service.checkReadiness(TEACHER, input);
    expect(unconfigured).toMatchObject({ zaloConfigured: false, readiness: { ready: false } });
    expect(unconfigured.readiness.warnings[0].code).toBe('zalo_unconfigured');
    expect(configured.provider).not.toHaveBeenCalled();
});
