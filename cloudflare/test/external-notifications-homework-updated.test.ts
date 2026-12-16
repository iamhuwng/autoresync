import { describe, expect, it, vi } from 'vitest';
import {
    createExternalNotificationService,
    createPilotEmailAdapter,
    createZaloDeliveryAdapter,
} from '../external-notifications/index';
import { renderMessages } from '../external-notifications/dispatchService';
import { resolveNotificationPlan } from '../../src/services/externalNotifications';
import { createMemoryStore, TEACHER, TEST_ALLOWLIST } from './external-notifications.testHelpers';

function buildOkZaloFetch(sentPayloads: Array<{ chat_id?: string; text?: string }>) {
    return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        sentPayloads.push(body);
        return new Response(JSON.stringify({ ok: true, result: { message_id: `msg_${sentPayloads.length}` } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        });
    });
}

describe('homework_updated external notifications Worker service', () => {
    it.each(['group_class', 'group_saved', 'individual'] as const)(
        'sanitizes and caps changeSummary for %s delivery',
        (scope) => {
            const audience = scope === 'group_class'
                ? { kind: 'class' as const, classId: 'cls1', className: 'Class 1', studentIds: ['stu-1'] }
                : scope === 'group_saved'
                    ? { kind: 'saved_group' as const, groupId: 'grp1', groupName: 'Group 1', persistedStudentIds: ['stu-1'], selectedStudentIds: ['stu-1'] }
                    : { kind: 'students' as const, studentIds: ['stu-1'] };
            const plan = resolveNotificationPlan({
                eventKind: 'homework_updated',
                audience,
                overrides: { deliveryMode: scope === 'individual' ? 'individual' : 'group' },
                now: Date.now(),
            });
            const summary = `Due date\u0000   changed\n${'x'.repeat(400)}`;
            const rendered = renderMessages(
                plan,
                { homeworkTitle: 'Reading', templateValues: { changeSummary: summary } },
                'hw-update',
                'https://kahut1.web.app',
            );
            const text = scope === 'individual' ? rendered.renderedIndividualMessage : rendered.renderedGroupMessage;
            expect(text).toBeDefined();
            expect(text).toContain('Changes: Due date changed');
            expect(text).not.toMatch(/[\u0000-\u001F]/u);
            expect(text!.length).toBeLessThanOrEqual(2000);
            expect(text).not.toContain('x'.repeat(290));
        },
    );

    it('dispatches homework_updated with runType=update, persists capped changeSummary, supports replay idempotency and distinct edit runs', async () => {
        const sentPayloads: Array<{ chat_id?: string; text?: string }> = [];
        const mem = createMemoryStore({
            entityOwners: { class_cls1: TEACHER.uid },
            homeworkOwners: { hw1: TEACHER.uid },
            homeworkTargets: { hw1: { type: 'class', classId: 'cls1' } },
            classStudents: { cls1: ['stu-1'] },
            homeworkTimes: { hw1: { assignedAt: 1_000, dueAt: 100_000 } },
        });
        await mem.store.saveGroupConnection('class', 'cls1', {
            entityKind: 'class',
            entityId: 'cls1',
            ownerTeacherId: TEACHER.uid,
            destinationId: 'zgr-class-1',
            status: 'verified',
            updatedAt: 1_000,
            updatedBy: TEACHER.uid,
        });
        const service = createExternalNotificationService({
            store: mem.store,
            zaloAdapter: createZaloDeliveryAdapter({
                token: 'tok',
                allowlist: TEST_ALLOWLIST,
                fetchImpl: buildOkZaloFetch(sentPayloads) as typeof fetch,
            }),
            emailAdapter: createPilotEmailAdapter({
                allowlist: TEST_ALLOWLIST,
                writeOutbox: mem.store.writePilotEmailOutbox,
            }),
            now: () => 5_000,
        });

        const baseInput = {
            eventKind: 'homework_updated' as const,
            runType: 'update' as const,
            homeworkId: 'hw1',
            homeworkTitle: 'Midterm Reading',
            audience: { kind: 'class' as const, classId: 'cls1', className: 'Grade 9A', studentIds: ['stu-1'] },
            overrides: { deliveryMode: 'group' as const, sendOnAssignment: true },
            templateValues: { changeSummary: `Due date: May 1; ${'a'.repeat(350)}` },
        };

        const first = await service.dispatch(TEACHER, { ...baseInput, eventId: 'hw-update_hw1_1' });
        expect(first.summary.status).toBe('completed');
        expect(sentPayloads).toHaveLength(1);
        expect(sentPayloads[0]?.text).toContain('Homework updated for Grade 9A');
        expect(sentPayloads[0]?.text).toContain('Changes: Due date: May 1;');

        const storedRun = await mem.store.getDeliveryRun('hw1', 'hw-update_hw1_1');
        expect(storedRun?.runType).toBe('update');
        expect(storedRun?.templateValues?.changeSummary?.length).toBeLessThanOrEqual(280);

        // Replay with identical eventId is idempotent (no duplicate Zalo send)
        const replay = await service.dispatch(TEACHER, { ...baseInput, eventId: 'hw-update_hw1_1' });
        expect(replay.summary.status).toBe('completed');
        expect(sentPayloads).toHaveLength(1);

        // Second edit with distinct eventId sends a new update run
        const second = await service.dispatch(TEACHER, {
            ...baseInput,
            eventId: 'hw-update_hw1_2',
            templateValues: { changeSummary: 'Time limit: 45 min' },
        });
        expect(second.summary.status).toBe('completed');
        expect(sentPayloads).toHaveLength(2);
        expect(sentPayloads[1]?.text).toContain('Changes: Time limit: 45 min.');
    });

    it('rejects mismatched runType, skips when sendOnAssignment=false, blocks scheduled early dispatch, and rejects unauthorized audience', async () => {
        const sentPayloads: Array<{ chat_id?: string; text?: string }> = [];
        const mem = createMemoryStore({
            entityOwners: { class_cls1: TEACHER.uid, class_other: 'teacher-2' },
            homeworkOwners: { hwActive: TEACHER.uid, hwFuture: TEACHER.uid },
            homeworkTargets: {
                hwActive: { type: 'class', classId: 'cls1' },
                hwFuture: { type: 'class', classId: 'cls1' },
            },
            classStudents: { cls1: ['stu-1'] },
            homeworkTimes: {
                hwActive: { assignedAt: 1_000, dueAt: 100_000 },
                hwFuture: { assignedAt: 1_000, scheduledAvailableFrom: 50_000, dueAt: 100_000 },
            },
        });
        await mem.store.saveGroupConnection('class', 'cls1', {
            entityKind: 'class',
            entityId: 'cls1',
            ownerTeacherId: TEACHER.uid,
            destinationId: 'zgr-class-1',
            status: 'verified',
            updatedAt: 1_000,
            updatedBy: TEACHER.uid,
        });
        const service = createExternalNotificationService({
            store: mem.store,
            zaloAdapter: createZaloDeliveryAdapter({
                token: 'tok',
                allowlist: TEST_ALLOWLIST,
                fetchImpl: buildOkZaloFetch(sentPayloads) as typeof fetch,
            }),
            emailAdapter: createPilotEmailAdapter({
                allowlist: TEST_ALLOWLIST,
                writeOutbox: mem.store.writePilotEmailOutbox,
            }),
            now: () => 5_000,
        });

        // 1. Mismatched runType -> 400 INVALID_RUN_TYPE
        await expect(
            service.dispatch(TEACHER, {
                eventId: 'hw-update_bad_type',
                eventKind: 'homework_updated',
                runType: 'assignment',
                homeworkId: 'hwActive',
                homeworkTitle: 'Active HW',
                audience: { kind: 'class', classId: 'cls1', className: 'Grade 9A', studentIds: ['stu-1'] },
                overrides: { deliveryMode: 'group', sendOnAssignment: true },
            }),
        ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_RUN_TYPE' });

        // 2. sendOnAssignment: false -> skipped with 0 sends
        const skipped = await service.dispatch(TEACHER, {
            eventId: 'hw-update_skip_1',
            eventKind: 'homework_updated',
            runType: 'update',
            homeworkId: 'hwActive',
            homeworkTitle: 'Active HW',
            audience: { kind: 'class', classId: 'cls1', className: 'Grade 9A', studentIds: ['stu-1'] },
            overrides: { deliveryMode: 'group', sendOnAssignment: false },
            templateValues: { changeSummary: 'Title updated' },
        });
        expect(skipped.summary.status).toBe('skipped');
        expect(sentPayloads).toHaveLength(0);

        // 3. Scheduled homework not yet available -> 409 NOT_YET_AVAILABLE
        await expect(
            service.dispatch(TEACHER, {
                eventId: 'hw-update_future_1',
                eventKind: 'homework_updated',
                runType: 'update',
                homeworkId: 'hwFuture',
                homeworkTitle: 'Future HW',
                audience: { kind: 'class', classId: 'cls1', className: 'Grade 9A', studentIds: ['stu-1'] },
                overrides: { deliveryMode: 'group', sendOnAssignment: true },
                templateValues: { changeSummary: 'Due date extended' },
            }),
        ).rejects.toMatchObject({ statusCode: 409, code: 'NOT_YET_AVAILABLE' });

        // 4. Unauthorized audience mismatch -> 403
        await expect(
            service.dispatch(TEACHER, {
                eventId: 'hw-update_unauth_1',
                eventKind: 'homework_updated',
                runType: 'update',
                homeworkId: 'hwActive',
                homeworkTitle: 'Active HW',
                audience: { kind: 'students', studentIds: ['stu-unauthorized'] },
                overrides: { deliveryMode: 'individual', sendOnAssignment: true },
            }),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(sentPayloads).toHaveLength(0);
    });

    it('preserves stored changeSummary when retrying a failed homework_updated delivery run', async () => {
        let shouldFail = true;
        const sentPayloads: Array<{ chat_id?: string; text?: string }> = [];
        const flakyFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
            const body = init?.body ? JSON.parse(String(init.body)) : {};
            if (shouldFail) {
                return new Response(JSON.stringify({ ok: false, error_code: 503, description: 'Temporary outage' }), {
                    status: 503,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            sentPayloads.push(body);
            return new Response(JSON.stringify({ ok: true, result: { message_id: 'msg_retry_ok' } }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        });

        const mem = createMemoryStore({
            entityOwners: { class_cls1: TEACHER.uid },
            homeworkOwners: { hw1: TEACHER.uid },
            homeworkTargets: { hw1: { type: 'class', classId: 'cls1' } },
            classStudents: { cls1: ['stu-1'] },
            homeworkTimes: { hw1: { assignedAt: 1_000, dueAt: 100_000 } },
        });
        await mem.store.saveGroupConnection('class', 'cls1', {
            entityKind: 'class',
            entityId: 'cls1',
            ownerTeacherId: TEACHER.uid,
            destinationId: 'zgr-class-1',
            status: 'verified',
            updatedAt: 1_000,
            updatedBy: TEACHER.uid,
        });
        const service = createExternalNotificationService({
            store: mem.store,
            zaloAdapter: createZaloDeliveryAdapter({
                token: 'tok',
                allowlist: TEST_ALLOWLIST,
                fetchImpl: flakyFetch as typeof fetch,
            }),
            emailAdapter: createPilotEmailAdapter({
                allowlist: TEST_ALLOWLIST,
                writeOutbox: mem.store.writePilotEmailOutbox,
            }),
            now: () => 5_000,
        });

        const failed = await service.dispatch(TEACHER, {
            eventId: 'hw-update_retry_1',
            eventKind: 'homework_updated',
            runType: 'update',
            homeworkId: 'hw1',
            homeworkTitle: 'Unit 6 Grammar',
            audience: { kind: 'class', classId: 'cls1', className: 'Grade 9A', studentIds: ['stu-1'] },
            overrides: { deliveryMode: 'group', sendOnAssignment: true },
            templateValues: { changeSummary: 'Due date: May 5; Max attempts: 2' },
        });
        expect(failed.summary.status).toBe('failed');
        expect(failed.teacherFailureAlert?.title).toBe('Homework update notification delivery issue');

        shouldFail = false;
        const retried = await service.retryRun(TEACHER, { homeworkId: 'hw1', runId: 'hw-update_retry_1' });
        expect(retried.summary.status).toBe('completed');
        expect(sentPayloads).toHaveLength(1);
        expect(sentPayloads[0]?.text).toContain('Changes: Due date: May 5; Max attempts: 2.');
    });
});
