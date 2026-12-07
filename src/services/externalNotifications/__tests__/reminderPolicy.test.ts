import { describe, expect, it } from 'vitest';
import {
    TWENTY_FOUR_HOURS_MS,
    evaluateDeadlineReminder,
    resolveNotificationPlan,
    type GroupConnection,
    type ReminderStudentState,
} from '../index';

const ASSIGNED_AT = Date.UTC(2026, 11, 5, 10, 0, 0);
const DUE_AT = Date.UTC(2026, 11, 8, 10, 0, 0);
const REMINDER_TIME = DUE_AT - TWENTY_FOUR_HOURS_MS;

const VERIFIED_GROUP: GroupConnection = {
    destinationId: 'zalo-grp-1',
    status: 'verified',
    displayName: 'Class 9A',
};

function makeReminderStudent(
    studentId: string,
    overrides: Partial<ReminderStudentState> = {},
): ReminderStudentState {
    return {
        studentId,
        membershipStatus: 'active',
        exempted: false,
        submissionStatus: 'not_started',
        profile: {
            studentId,
            privateConnection: {
                destinationId: `zalo-u-${studentId}`,
                status: 'verified',
                confirmedByStudentAt: ASSIGNED_AT,
            },
            verifiedEmail: `${studentId}@pilot.example`,
        },
        ...overrides,
    };
}

describe('evaluateDeadlineReminder lifecycle and audience eligibility', () => {
    it('cancels reminders when homework is archived, deleted, or closed', () => {
        const plan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
            dueAt: DUE_AT,
            now: ASSIGNED_AT,
        });

        for (const lifecycle of [{ archived: true }, { deleted: true }, { status: 'closed' }]) {
            const res = evaluateDeadlineReminder({
                plan,
                homeworkLifecycle: lifecycle,
                students: [makeReminderStudent('s1')],
                groupConnection: VERIFIED_GROUP,
                now: REMINDER_TIME,
            });
            expect(res.cancelledReason).toBe('homework_inactive');
            expect(res.shouldSendGroup).toBe(false);
        }
    });

    it('uses live active class membership and never notifies unassigned students on empty selected audience', () => {
        const classPlan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1', 's2', 's3', 's4'] },
            overrides: { deliveryMode: 'individual' },
            dueAt: DUE_AT,
            now: ASSIGNED_AT,
        });

        const classRes = evaluateDeadlineReminder({
            plan: classPlan,
            homeworkLifecycle: { status: 'active' },
            students: [
                makeReminderStudent('s1', { membershipStatus: 'active' }),
                makeReminderStudent('s2', { membershipStatus: 'pending_approval' }),
                makeReminderStudent('s3', { membershipStatus: 'removed' }),
                makeReminderStudent('s4', { exempted: true }),
                makeReminderStudent('s5', { membershipStatus: 'active' }),
            ],
            now: REMINDER_TIME,
        });
        expect(classRes.eligibleStudentIds).toEqual(['s1', 's5']);

        const emptySelectedPlan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'students', studentIds: [] },
            dueAt: DUE_AT,
            now: ASSIGNED_AT,
        });
        const emptyRes = evaluateDeadlineReminder({
            plan: emptySelectedPlan,
            homeworkLifecycle: { status: 'active' },
            students: [makeReminderStudent('s1')],
            now: REMINDER_TIME,
        });
        expect(emptyRes.eligibleStudentIds).toEqual([]);
        expect(emptyRes.individualActions).toEqual([]);
    });
});

describe('evaluateDeadlineReminder delivery modes and extensions', () => {
    it('sends group reminder while >= 1 due student is unsubmitted and skips when all submitted', () => {
        const plan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1', 's2'] },
            overrides: { deliveryMode: 'group' },
            dueAt: DUE_AT,
            now: ASSIGNED_AT,
        });

        const withUnsubmitted = evaluateDeadlineReminder({
            plan,
            homeworkLifecycle: { status: 'active' },
            students: [
                makeReminderStudent('s1', { submissionStatus: 'submitted' }),
                makeReminderStudent('s2', { submissionStatus: 'in_progress' }),
            ],
            groupConnection: VERIFIED_GROUP,
            now: REMINDER_TIME,
        });
        expect(withUnsubmitted.shouldSendGroup).toBe(true);

        const allSubmitted = evaluateDeadlineReminder({
            plan,
            homeworkLifecycle: { status: 'active' },
            students: [
                makeReminderStudent('s1', { submissionStatus: 'submitted' }),
                makeReminderStudent('s2', { submissionStatus: 'graded' }),
            ],
            groupConnection: VERIFIED_GROUP,
            now: REMINDER_TIME,
        });
        expect(allSubmitted.shouldSendGroup).toBe(false);
        expect(allSubmitted.groupSkipReason).toBe('all_eligible_submitted');
    });

    it('applies group + individual rules on "both" and falls back when private connection lacks confirmation', () => {
        const plan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1', 's2', 's3', 's4'] },
            overrides: { deliveryMode: 'both', emailFallbackEnabled: true },
            dueAt: DUE_AT,
            now: ASSIGNED_AT,
        });

        const res = evaluateDeadlineReminder({
            plan,
            homeworkLifecycle: { status: 'active' },
            students: [
                makeReminderStudent('s1', { submissionStatus: 'submitted' }),
                makeReminderStudent('s2', { submissionStatus: 'not_started' }),
                makeReminderStudent('s3', {
                    submissionStatus: 'in_progress',
                    profile: {
                        studentId: 's3',
                        privateConnection: { status: 'verified' }, // missing destinationId + confirmedByStudentAt
                        verifiedEmail: 's3@pilot.example',
                    },
                }),
                makeReminderStudent('s4', {
                    submissionStatus: 'not_started',
                    profile: {
                        studentId: 's4',
                        privateConnection: {
                            destinationId: 'zalo-u-s4',
                            status: 'verified',
                            confirmedByStudentAt: ASSIGNED_AT,
                        },
                        preferences: { zaloOptOut: true },
                    },
                }),
            ],
            groupConnection: VERIFIED_GROUP,
            now: REMINDER_TIME,
        });

        expect(res.shouldSendGroup).toBe(true);
        expect(res.individualActions).toEqual([
            expect.objectContaining({ studentId: 's2', action: 'zalo_private' }),
            expect.objectContaining({
                studentId: 's3',
                action: 'email_fallback',
                emailAddress: 's3@pilot.example',
            }),
            expect.objectContaining({ studentId: 's4', action: 'opted_out' }),
        ]);
    });

    it('supports per-student extensions even when base deadline was < 24h away, and skips group if only extended student remains', () => {
        const shortBaseDue = ASSIGNED_AT + 12 * 60 * 60 * 1000;
        const extendedDue = ASSIGNED_AT + 72 * 60 * 60 * 1000;
        const plan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'students', studentIds: ['s1', 's2'] },
            dueAt: shortBaseDue,
            now: ASSIGNED_AT,
        });
        expect(plan.send24hReminder).toBe(false);

        const atExtendedWindow = evaluateDeadlineReminder({
            plan,
            homeworkLifecycle: { status: 'active' },
            students: [
                makeReminderStudent('s1', { submissionStatus: 'submitted' }),
                makeReminderStudent('s2', { customDueAt: extendedDue }),
            ],
            now: extendedDue - TWENTY_FOUR_HOURS_MS,
        });
        expect(atExtendedWindow.individualActions).toEqual([
            expect.objectContaining({ studentId: 's2', action: 'zalo_private' }),
        ]);

        const groupPlan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1', 's2'] },
            overrides: { deliveryMode: 'group' },
            dueAt: DUE_AT,
            now: ASSIGNED_AT,
        });
        const onlyExtendedLeft = evaluateDeadlineReminder({
            plan: groupPlan,
            homeworkLifecycle: { status: 'active' },
            students: [
                makeReminderStudent('s1', { submissionStatus: 'submitted' }),
                makeReminderStudent('s2', { customDueAt: DUE_AT + 48 * 60 * 60 * 1000 }),
            ],
            groupConnection: VERIFIED_GROUP,
            now: REMINDER_TIME,
        });
        expect(onlyExtendedLeft.shouldSendGroup).toBe(false);
        expect(onlyExtendedLeft.groupSkipReason).toBe('outside_reminder_window');
    });

    it('fails closed on missing class membership, deduplicates students, rejects mismatched profile, and skips <24h extensions', () => {
        const plan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1', 's2', 's3'] },
            overrides: { deliveryMode: 'individual', emailFallbackEnabled: false },
            dueAt: ASSIGNED_AT + 12 * 60 * 60 * 1000,
            now: ASSIGNED_AT,
        });

        const evaluation = evaluateDeadlineReminder({
            plan,
            homeworkLifecycle: { status: 'active' },
            students: [
                makeReminderStudent('s1', { membershipStatus: undefined, customDueAt: DUE_AT }),
                makeReminderStudent('s2', { membershipStatus: 'active', submissionStatus: 'not_started', customDueAt: DUE_AT }),
                makeReminderStudent('s2', { membershipStatus: 'active', submissionStatus: 'submitted', customDueAt: DUE_AT }),
                makeReminderStudent('s3', {
                    membershipStatus: 'active',
                    customDueAt: DUE_AT,
                    profile: { ...makeReminderStudent('other').profile },
                }),
                makeReminderStudent('s4', {
                    membershipStatus: 'active',
                    customDueAt: ASSIGNED_AT + 18 * 60 * 60 * 1000,
                }),
            ],
            now: REMINDER_TIME,
        });

        expect(evaluation.eligibleStudentIds).not.toContain('s1');
        expect(evaluation.eligibleUnsubmittedStudentIds).not.toContain('s2');
        expect(evaluation.individualActions).toEqual([
            expect.objectContaining({ studentId: 's3', action: 'unavailable' }),
        ]);
    });
});
