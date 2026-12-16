import { describe, expect, it } from 'vitest';
import {
    ExternalNotificationPolicyError,
    TWENTY_FOUR_HOURS_MS,
    resolveNotificationPlan,
    resolveSavedGroupAudience,
    type SavedGroupAudience,
} from '../index';

const NOW = Date.UTC(2026, 11, 7, 10, 0, 0);
const IN_48H = NOW + 48 * 60 * 60 * 1000;
const IN_12H = NOW + 12 * 60 * 60 * 1000;

describe('resolveSavedGroupAudience', () => {
    it('keeps linked Zalo group attached when selected students match persisted set', () => {
        const audience: SavedGroupAudience = {
            kind: 'saved_group',
            groupId: 'sg-1',
            groupName: 'Advanced Readers',
            persistedStudentIds: ['s2', 's1', 's3'],
            selectedStudentIds: ['s1', 's3', 's2'],
        };
        const result = resolveSavedGroupAudience(audience);
        expect(result.detached).toBe(false);
        expect(result.forcedDeliveryMode).toBeUndefined();
    });

    it('detaches linked Zalo group and forces individual delivery when a student is removed or added', () => {
        const removed = resolveSavedGroupAudience({
            kind: 'saved_group',
            groupId: 'sg-1',
            groupName: 'Advanced Readers',
            persistedStudentIds: ['s1', 's2', 's3'],
            selectedStudentIds: ['s1', 's2'],
        });
        expect(removed.detached).toBe(true);
        expect(removed.removedStudentIds).toEqual(['s3']);
        expect(removed.forcedDeliveryMode).toBe('individual');

        const added = resolveSavedGroupAudience({
            kind: 'saved_group',
            groupId: 'sg-1',
            groupName: 'Advanced Readers',
            persistedStudentIds: ['s1', 's2'],
            selectedStudentIds: ['s1', 's2', 's4'],
        });
        expect(added.detached).toBe(true);
        expect(added.addedStudentIds).toEqual(['s4']);
        expect(added.forcedDeliveryMode).toBe('individual');
    });
});

describe('resolveNotificationPlan privacy and targets', () => {
    it('disables deadline reminders for homework updates without a disabled reason', () => {
        const plan = resolveNotificationPlan({
            eventKind: 'homework_updated',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
            overrides: { deliveryMode: 'group', send24hReminder: true },
            dueAt: IN_48H,
            now: NOW,
        });
        expect(plan.send24hReminder).toBe(false);
        expect(plan.reminderDisabledReason).toBeUndefined();
    });

    it('keeps homework updates opt-in by default despite saved assignment preferences', () => {
        const plan = resolveNotificationPlan({
            eventKind: 'homework_updated',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
            teacherDefaults: { deliveryMode: 'group', sendOnAssignment: true },
            now: NOW,
        });
        expect(plan.effectiveDeliveryMode).toBe('group');
        // The panel supplies the update-specific default of none when no explicit update choice exists.
        expect(resolveNotificationPlan({
            eventKind: 'homework_updated',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
            overrides: { deliveryMode: 'none' },
            teacherDefaults: { deliveryMode: 'group' },
            now: NOW,
        }).effectiveDeliveryMode).toBe('none');
    });

    it('rejects course homework targets explicitly', () => {
        expect(() =>
            resolveNotificationPlan({
                eventKind: 'homework_assigned',
                audience: { kind: 'course', courseId: 'course-1', courseName: 'IELTS Core' },
                dueAt: IN_48H,
                now: NOW,
            }),
        ).toThrowError(ExternalNotificationPolicyError);
    });

    it('forces individual delivery for private_only events and selected-student audiences', () => {
        const privateEvent = resolveNotificationPlan({
            eventKind: 'feedback_released',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1', 's2'] },
            teacherDefaults: { deliveryMode: 'group' },
            dueAt: IN_48H,
            now: NOW,
        });
        expect(privateEvent.privacyClass).toBe('private_only');
        expect(privateEvent.effectiveDeliveryMode).toBe('individual');
        expect(privateEvent.emailFallbackEnabled).toBe(true);

        const selectedStudents = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'students', studentIds: ['s1'] },
            overrides: { deliveryMode: 'both' },
            dueAt: IN_48H,
            now: NOW,
        });
        expect(selectedStudents.effectiveDeliveryMode).toBe('individual');
        expect(selectedStudents.isDualSend).toBe(false);
        expect(selectedStudents.groupVisibilityNoticeRequired).toBe(false);
    });

    it('detaches modified saved groups and supports intentional dual-send on classes', () => {
        const detached = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: {
                kind: 'saved_group',
                groupId: 'sg-1',
                groupName: 'Speaking Club',
                persistedStudentIds: ['s1', 's2'],
                selectedStudentIds: ['s1'],
            },
            teacherDefaults: { deliveryMode: 'group' },
            dueAt: IN_48H,
            now: NOW,
        });
        expect(detached.savedGroupDetached).toBe(true);
        expect(detached.effectiveDeliveryMode).toBe('individual');

        const both = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1', 's2'] },
            overrides: { deliveryMode: 'both', emailFallbackEnabled: true },
            dueAt: IN_48H,
            now: NOW,
        });
        expect(both.isDualSend).toBe(true);
        expect(both.notifyTeacherOnGroupFailure).toBe(true);
        expect(both.groupVisibilityNoticeRequired).toBe(true);
    });
});

describe('resolveNotificationPlan deadlines and fallback toggles', () => {
    it('uses finalDueAt for Book Homework and dueAt for Standard/THCS Homework', () => {
        const bookPlan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            homeworkFlow: 'book',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
            dueAt: IN_12H,
            finalDueAt: IN_48H,
            now: NOW,
        });
        expect(bookPlan.effectiveDeadlineAt).toBe(IN_48H);
        expect(bookPlan.send24hReminder).toBe(true);

        const thcsPlan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            homeworkFlow: 'thcs',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
            dueAt: IN_12H,
            finalDueAt: IN_48H,
            now: NOW,
        });
        expect(thcsPlan.effectiveDeadlineAt).toBe(IN_12H);
        expect(thcsPlan.send24hReminder).toBe(false);
        expect(thcsPlan.reminderDisabledReason).toBe('less_than_24h_remaining');
    });

    it('auto-disables 24h reminder on missing deadline or short scheduled window', () => {
        const noDeadline = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
            dueAt: null,
            now: NOW,
        });
        expect(noDeadline.reminderDisabledReason).toBe('no_deadline');

        const shortWindow = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
            scheduledAvailableFrom: IN_48H - (TWENTY_FOUR_HOURS_MS - 60_000),
            dueAt: IN_48H,
            now: NOW,
        });
        expect(shortWindow.reminderDisabledReason).toBe('less_than_24h_remaining');
    });

    it('disables fallback on intentional skip and alerts teacher on group-only plans', () => {
        const skipped = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'students', studentIds: ['s1'] },
            overrides: { deliveryMode: 'none', emailFallbackEnabled: true },
            dueAt: IN_48H,
            now: NOW,
        });
        expect(skipped.emailFallbackEnabled).toBe(false);
        expect(skipped.send24hReminder).toBe(false);

        const groupOnly = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
            overrides: { deliveryMode: 'group', emailFallbackEnabled: true },
            dueAt: IN_48H,
            now: NOW,
        });
        expect(groupOnly.emailFallbackEnabled).toBe(false);
        expect(groupOnly.notifyTeacherOnGroupFailure).toBe(true);
    });

    it('parses Book Homework ISO string finalDueAt deadlines', () => {
        const isoDue = new Date(IN_48H).toISOString();
        const bookPlan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            homeworkFlow: 'book',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
            finalDueAt: isoDue,
            now: NOW,
        });
        expect(bookPlan.effectiveDeadlineAt).toBe(IN_48H);
        expect(bookPlan.send24hReminder).toBe(true);
    });
});
