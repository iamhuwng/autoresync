import { expect, it, vi } from 'vitest';
import { createExternalNotificationService, createPilotEmailAdapter } from '../external-notifications/index';
import {
    createMemoryCredentialStore, createMemoryStore, seedActiveTeacherBot, TEACHER,
    TEST_ALLOWLIST, TEST_WEBHOOK_BASE_URL,
} from './external-notifications.testHelpers';

async function fixture(studentIds: string[]) {
    const mem = createMemoryStore({
        homeworkOwners: { hw1: TEACHER.uid },
        homeworkTargets: { hw1: { type: 'students', studentIds } },
    });
    const credStore = createMemoryCredentialStore();
    const bot = await seedActiveTeacherBot(credStore, { teacherId: TEACHER.uid, now: 1000 });
    const fetchImpl = vi.fn(async () => Response.json({ ok: false, error_code: 400 }));
    const service = createExternalNotificationService({
        store: mem.store, now: () => 1000,
        credentialStore: credStore,
        webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
        runtimeMode: 'disposable-spare',
        allowlist: TEST_ALLOWLIST,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
    });
    for (const studentId of studentIds) {
        await mem.store.saveStudentConnection(bot.connectionId, studentId, {
            studentId, teacherId: TEACHER.uid, teacherBotConnectionId: bot.connectionId, destinationRevision: 1,
            destinationId: `zalo-${studentId}`, status: 'verified',
            confirmedByStudentAt: 1, updatedAt: 1, updatedBy: studentId,
        });
    }
    return { mem, service, fetchImpl, botConnId: bot.connectionId, input: {
        eventId: 'event1', eventKind: 'homework_assigned' as const,
        homeworkId: 'hw1', homeworkTitle: 'Homework',
        audience: { kind: 'students' as const, studentIds }, overrides: { emailFallbackEnabled: false },
    } };
}

it('keeps opted-out and unavailable initial outcomes immutable on replay', async () => {
    const { mem, service, fetchImpl, botConnId, input } = await fixture(['stu-1', 'stu-2']);
    await mem.store.saveStudentPreference('stu-1', { zaloOptOut: true });
    const second = await mem.store.getStudentConnection(botConnId, 'stu-2');
    await mem.store.saveStudentConnection(botConnId, 'stu-2', { ...second!, status: 'unlinked' });
    const original = await service.dispatch(TEACHER, input);
    expect(original.outcomes.map(outcome => outcome.status)).toEqual(['opted_out', 'unavailable']);
    await mem.store.saveStudentPreference('stu-1', { zaloOptOut: false });
    await mem.store.saveStudentConnection(botConnId, 'stu-2', second!);
    const replay = await service.dispatch(TEACHER, input);
    expect(replay.outcomes).toEqual(original.outcomes);
    expect(await mem.store.listDeliveryOutcomes('hw1', 'event1')).toHaveLength(2);
    expect(fetchImpl).not.toHaveBeenCalled();
});

it('merges newer logged outcomes before choosing retry targets and attempt numbers', async () => {
    const { mem, service, fetchImpl, input } = await fixture(['stu-1', 'stu-2']);
    await service.dispatch(TEACHER, input);
    const originalRun = await mem.store.getDeliveryRun('hw1', 'event1');
    const [first, second] = originalRun!.outcomes;
    await mem.store.appendDeliveryOutcome('hw1', 'event1', 'student:stu-1:2', {
        ...first, status: 'accepted', attemptNumber: 2, attemptedAt: 1001,
    });
    await mem.store.appendDeliveryOutcome('hw1', 'event1', 'student:stu-2:2', {
        ...second, attemptNumber: 2, attemptedAt: 1001,
    });
    fetchImpl.mockClear().mockResolvedValue(Response.json({ ok: true, result: { message_id: 'mock' } }));
    const result = await service.retryRun(TEACHER, { homeworkId: 'hw1', runId: 'event1' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect([...mem.claims.keys()]).toContain('attempt:hw1:event1:student:stu-2:3');
    expect(result.summary.counts.accepted).toBe(2);
});

it('leaves the completed snapshot intact when a replay changes choices to a deliberate skip', async () => {
    const { mem, service, fetchImpl, input } = await fixture(['stu-1']);
    fetchImpl.mockResolvedValue(Response.json({ ok: true, result: { message_id: 'mock' } }));
    await service.dispatch(TEACHER, input);
    const replay = await service.dispatch(TEACHER, { ...input, overrides: { deliveryMode: 'none' } });
    expect(replay.summary.status).toBe('completed');
    expect((await mem.store.getDeliveryRun('hw1', 'event1'))?.summary.status).toBe('completed');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it('a concurrent replay without a claim cannot save over the sending request', async () => {
    const { mem, service, fetchImpl, input } = await fixture(['stu-1']);
    let signalSend: () => void = () => {};
    let completeSend: (response: Response) => void = () => {};
    const sendStarted = new Promise<void>(resolve => { signalSend = resolve; });
    const providerResponse = new Promise<Response>(resolve => { completeSend = resolve; });
    fetchImpl.mockImplementationOnce(async () => {
        signalSend();
        return providerResponse;
    });
    const save = vi.spyOn(mem.store, 'saveDeliveryRun');
    const sending = service.dispatch(TEACHER, input);
    await sendStarted;
    await service.dispatch(TEACHER, input);
    expect(save).not.toHaveBeenCalled();
    completeSend(Response.json({ ok: true, result: { message_id: 'mock' } }));
    await sending;
    expect((await mem.store.getDeliveryRun('hw1', 'event1'))?.summary.status).toBe('completed');
    expect(save).toHaveBeenCalledTimes(1);
});
