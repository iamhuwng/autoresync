import { afterEach, expect, it, vi } from 'vitest';
import { dispatchExternalNotificationSafely } from '../../src/components/notifications/external/externalNotificationUiHelpers';
import {
    createExternalNotificationClient, externalNotificationClient, resolveNotificationPlan,
} from '../../src/services/externalNotifications';
import {
    createExternalNotificationHttpHandler, createExternalNotificationService,
    createPilotEmailAdapter,
} from '../external-notifications/index';
import {
    createMemoryCredentialStore, createMemoryStore, seedActiveTeacherBot, STUDENT_1, TEACHER,
    TEST_ALLOWLIST, TEST_WEBHOOK_BASE_URL,
} from './external-notifications.testHelpers';

vi.mock('../../src/components/modern/ToastNotification', () => ({
    toast: { success: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

afterEach(() => vi.restoreAllMocks());

it('dispatches Book homework through the real HTTP handler using a safe ID and the authoritative class roster', async () => {
    const now = Date.now();
    const finalDueAt = now + 72 * 60 * 60 * 1000;
    const homeworkId = 'h'.repeat(128);
    const mem = createMemoryStore({
        entityOwners: { class_cls1: TEACHER.uid },
        homeworkOwners: { [homeworkId]: TEACHER.uid },
        homeworkTargets: { [homeworkId]: { type: 'class', classId: 'cls1' } },
        classStudents: { cls1: [STUDENT_1.uid] },
    });
    const credStore = createMemoryCredentialStore();
    const bot = await seedActiveTeacherBot(credStore, { teacherId: TEACHER.uid, now });
    const provider = vi.fn(async () => Response.json({ ok: true, result: { message_id: 'fake-message' } }));
    const service = createExternalNotificationService({
        store: mem.store,
        credentialStore: credStore,
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
        fetchImpl: provider as unknown as typeof fetch,
        emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
        now: () => now,
    });
    await mem.store.saveStudentConnection(bot.connectionId, STUDENT_1.uid, {
        studentId: STUDENT_1.uid, teacherId: TEACHER.uid, teacherBotConnectionId: bot.connectionId,
        destinationRevision: 1, destinationId: 'zalo-stu-1', status: 'verified',
        confirmedByStudentAt: now, updatedAt: now, updatedBy: STUDENT_1.uid,
    });
    await mem.store.saveGroupConnection(bot.connectionId, 'class', 'cls1', {
        entityKind: 'class', entityId: 'cls1', ownerTeacherId: TEACHER.uid,
        teacherBotConnectionId: bot.connectionId, destinationRevision: 1,
        destinationId: 'zgr-class-1', status: 'verified', verifiedAt: now,
        updatedAt: now, updatedBy: TEACHER.uid,
    });
    await service.saveTeacherPreference(TEACHER, {
        teacherId: TEACHER.uid, entityKind: 'class', entityId: 'cls1',
        preference: {
            deliveryMode: 'both', emailFallbackEnabled: true, sendOnAssignment: true, send24hReminder: true,
            customTemplate: 'Saved message: {{homeworkTitle}}',
        },
    });
    const handler = createExternalNotificationHttpHandler({ service, authenticate: async () => TEACHER });
    const handleRequest = vi.fn<typeof fetch>(async (input, init) => {
        const response = await handler(new Request(input, init));
        expect(response.status).toBe(200);
        return response;
    });
    const client = createExternalNotificationClient({
        enabled: true, workerUrl: 'http://localhost:8791', getIdToken: async () => 'fake-id-token',
        checkRestoreInProgress: async () => false, fetchImpl: handleRequest,
    });
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    vi.spyOn(externalNotificationClient, 'dispatch').mockImplementation(client.dispatch);

    const input = {
        eventKind: 'homework_assigned',
        audience: { kind: 'class', classId: 'cls1', className: 'Class One', studentIds: ['stale-student'] },
        homeworkFlow: 'book', finalDueAt, overrides: { deliveryMode: 'both' },
    } as const;
    const readiness = await client.checkReadiness(input);
    expect(readiness).toMatchObject({ ok: true, readiness: { readyPrivateCount: 1, groupReady: true } });

    const result = await dispatchExternalNotificationSafely({
        homeworkId, homeworkTitle: 'Book assignment', homeworkFlow: 'book',
        plan: resolveNotificationPlan({ ...input, now }),
    });
    expect(result?.runId).toMatch(/^[A-Za-z0-9_-]{1,128}$/u);
    const body = JSON.parse(String(handleRequest.mock.calls[1]?.[1]?.body));
    expect(body).toMatchObject({ eventId: result?.runId, homeworkId, homeworkFlow: 'book', finalDueAt });
    expect(body).not.toHaveProperty('dueAt');
    expect(result?.outcomes).toEqual(expect.arrayContaining([
        expect.objectContaining({ studentId: STUDENT_1.uid, status: 'accepted' }),
        expect.objectContaining({ destinationKind: 'zalo_group', status: 'accepted' }),
    ]));
    expect(provider).toHaveBeenCalledTimes(2);
    const [run] = await mem.store.listDeliveryRuns(homeworkId);
    expect(run.plan.effectiveDeadlineAt).toBe(finalDueAt);
    expect(run.plan.audience).toMatchObject({ studentIds: [STUDENT_1.uid] });
    expect(run.renderedGroupMessage).toContain('New homework for Class One: "Book assignment"');
    expect(run.renderedIndividualMessage).toContain('New homework assigned: "Book assignment"');
});
