/**
 * Deadline Reminder Evaluation Policy
 *
 * Evaluates 24-hour pre-deadline reminders with live class eligibility,
 * saved-group/selected-student membership, archive/delete cancellation,
 * per-student deadline extensions, group generic reminders, and individual
 * unsubmitted-only filtering.
 */

import type {
    DeadlineReminderEvaluation,
    GroupConnection,
    NotificationAudience,
    ReminderIndividualAction,
    ReminderStudentState,
    ResolvedNotificationPlan,
} from './types';
import {
    TWENTY_FOUR_HOURS_MS,
    hasUsableVerifiedEmail,
    isConnectionExpired,
    isGroupConnectionUsable,
    isPrivateConnectionUsable,
    isStudentMuted,
} from './policyHelpers';

export interface EvaluateDeadlineReminderInput {
    readonly plan: ResolvedNotificationPlan;
    readonly homeworkLifecycle: {
        readonly archived?: boolean;
        readonly deleted?: boolean;
        readonly status?: string;
    };
    readonly students: readonly ReminderStudentState[];
    readonly groupConnection?: GroupConnection;
    readonly now: number;
    readonly reminderWindowMs?: number;
}

function isStudentEligibleForReminder(
    audience: NotificationAudience,
    student: ReminderStudentState,
): boolean {
    if (student.exempted) return false;
    if (student.membershipStatus === 'removed') return false;

    if (audience.kind === 'class') {
        return student.membershipStatus === 'active';
    }

    const assignedSet = new Set(
        audience.kind === 'saved_group' ? audience.selectedStudentIds : audience.studentIds,
    );
    return assignedSet.has(student.studentId);
}

function deduplicateStudentStates(
    students: readonly ReminderStudentState[],
): ReminderStudentState[] {
    const byId = new Map<string, ReminderStudentState>();
    for (const row of students) {
        const key = row.studentId.trim();
        if (!key) continue;
        const existing = byId.get(key);
        if (!existing) {
            byId.set(key, row);
            continue;
        }
        // Defensively prefer terminal/exclusion states so stale duplicate rows cannot cause extra sends.
        const isSubmitted = (s: ReminderStudentState) =>
            s.submissionStatus === 'submitted' || s.submissionStatus === 'graded';
        const isExcluded = (s: ReminderStudentState) =>
            Boolean(s.exempted) || s.membershipStatus === 'removed';
        if (isExcluded(row) || (!isExcluded(existing) && isSubmitted(row) && !isSubmitted(existing))) {
            byId.set(key, row);
        }
    }
    return Array.from(byId.values());
}

function evaluateIndividualStudentReminder(
    student: ReminderStudentState,
    effectiveDueAt: number,
    now: number,
    windowMs: number,
    emailFallbackEnabled: boolean,
): ReminderIndividualAction {
    const scheduledReminderAt = effectiveDueAt - windowMs;
    if (now < scheduledReminderAt) {
        return {
            studentId: student.studentId,
            action: 'deferred',
            effectiveDueAt,
            scheduledReminderAt,
            reason: 'Reminder deferred until 24 hours before student deadline.',
        };
    }

    if (student.profile.studentId !== student.studentId) {
        return {
            studentId: student.studentId,
            action: 'unavailable',
            effectiveDueAt,
            scheduledReminderAt,
            reason: 'Recipient profile does not match target student identity.',
        };
    }

    const prefs = student.profile.preferences;
    if (isStudentMuted(prefs, now)) {
        return {
            studentId: student.studentId,
            action: 'opted_out',
            effectiveDueAt,
            scheduledReminderAt,
            reason: 'Student muted external notifications.',
        };
    }

    if (prefs?.zaloOptOut) {
        if (emailFallbackEnabled && hasUsableVerifiedEmail(student.profile, now)) {
            return {
                studentId: student.studentId,
                action: 'email_fallback',
                emailAddress: student.profile.verifiedEmail!.trim(),
                effectiveDueAt,
                scheduledReminderAt,
                reason: 'Student opted out of Zalo; using verified email fallback.',
            };
        }
        return {
            studentId: student.studentId,
            action: 'opted_out',
            effectiveDueAt,
            scheduledReminderAt,
            reason: 'Student opted out of external Zalo notifications.',
        };
    }

    if (isPrivateConnectionUsable(student.profile.privateConnection, now)) {
        return {
            studentId: student.studentId,
            action: 'zalo_private',
            destinationId: student.profile.privateConnection!.destinationId,
            effectiveDueAt,
            scheduledReminderAt,
        };
    }

    if (emailFallbackEnabled && hasUsableVerifiedEmail(student.profile, now)) {
        return {
            studentId: student.studentId,
            action: 'email_fallback',
            emailAddress: student.profile.verifiedEmail!.trim(),
            effectiveDueAt,
            scheduledReminderAt,
            reason: 'Private Zalo connection unavailable; using verified email fallback.',
        };
    }

    return {
        studentId: student.studentId,
        action: 'unavailable',
        effectiveDueAt,
        scheduledReminderAt,
        reason: 'No reachable Zalo or verified email destination.',
    };
}

function evaluateGroupReminder(
    plan: ResolvedNotificationPlan,
    eligibleUnsubmitted: readonly ReminderStudentState[],
    groupConnection: GroupConnection | undefined,
    now: number,
    windowMs: number,
) {
    let shouldSendGroup = false;
    let groupStatus: DeadlineReminderEvaluation['groupStatus'];
    let groupSkipReason: DeadlineReminderEvaluation['groupSkipReason'];
    let notifyTeacherOnGroupFailure = false;

    const baseDeadline = plan.effectiveDeadlineAt;
    const baseInWindow =
        plan.send24hReminder &&
        baseDeadline !== null &&
        now >= baseDeadline - windowMs &&
        now < baseDeadline;

    const baseWindowUnsubmitted = eligibleUnsubmitted.filter(student => {
        const effectiveDueAt = student.customDueAt ?? baseDeadline;
        return (
            effectiveDueAt !== null &&
            now >= effectiveDueAt - windowMs &&
            now < effectiveDueAt
        );
    });

    if (eligibleUnsubmitted.length === 0) {
        groupStatus = 'skip';
        groupSkipReason = 'all_eligible_submitted';
    } else if (!baseInWindow || baseWindowUnsubmitted.length === 0) {
        groupStatus = 'skip';
        groupSkipReason = 'outside_reminder_window';
    } else if (isGroupConnectionUsable(groupConnection, now)) {
        shouldSendGroup = true;
        groupStatus = 'send';
    } else {
        groupStatus = 'unavailable';
        groupSkipReason = isConnectionExpired(groupConnection, now)
            ? 'expired_group_connection'
            : 'missing_group_connection';
        notifyTeacherOnGroupFailure = true;
    }

    return { shouldSendGroup, groupStatus, groupSkipReason, notifyTeacherOnGroupFailure };
}

export function evaluateDeadlineReminder(
    input: EvaluateDeadlineReminderInput,
): DeadlineReminderEvaluation {
    const { plan, homeworkLifecycle, students, groupConnection, now } = input;
    const windowMs = input.reminderWindowMs ?? TWENTY_FOUR_HOURS_MS;

    if (
        homeworkLifecycle.archived ||
        homeworkLifecycle.deleted ||
        homeworkLifecycle.status === 'closed'
    ) {
        return {
            cancelledReason: 'homework_inactive',
            eligibleStudentIds: [],
            eligibleUnsubmittedStudentIds: [],
            shouldSendGroup: false,
            groupStatus: 'skip',
            groupSkipReason: 'homework_inactive',
            notifyTeacherOnGroupFailure: false,
            individualActions: [],
        };
    }

    const explicitlyDisabled =
        plan.effectiveDeliveryMode === 'none' ||
        plan.reminderDisabledReason === 'disabled_by_teacher' ||
        plan.reminderDisabledReason === 'delivery_mode_none';

    const dedupedStudents = deduplicateStudentStates(students);
    const eligible = dedupedStudents.filter(s => isStudentEligibleForReminder(plan.audience, s));
    const eligibleUnsubmitted = eligible.filter(
        s => s.submissionStatus !== 'submitted' && s.submissionStatus !== 'graded',
    );
    const referenceTime = plan.assignmentReferenceAt;
    const isEligibleExtendedDeadline = (customDueAt: number | undefined): boolean =>
        typeof customDueAt === 'number' &&
        Number.isFinite(customDueAt) &&
        customDueAt > now &&
        customDueAt - referenceTime >= windowMs;

    const hasExtendedStudentDeadline = eligibleUnsubmitted.some(s =>
        isEligibleExtendedDeadline(s.customDueAt),
    );

    if (explicitlyDisabled || (!plan.send24hReminder && !hasExtendedStudentDeadline)) {
        return {
            cancelledReason: 'reminder_disabled',
            eligibleStudentIds: [],
            eligibleUnsubmittedStudentIds: [],
            shouldSendGroup: false,
            groupStatus: 'skip',
            groupSkipReason: 'reminder_disabled',
            notifyTeacherOnGroupFailure: false,
            individualActions: [],
        };
    }

    const usesGroup = plan.effectiveDeliveryMode === 'group' || plan.effectiveDeliveryMode === 'both';
    const usesIndividual =
        plan.effectiveDeliveryMode === 'individual' || plan.effectiveDeliveryMode === 'both';

    const group = usesGroup ? evaluateGroupReminder(plan, eligibleUnsubmitted, groupConnection, now, windowMs) : {
        shouldSendGroup: false, groupStatus: 'not_applicable' as const, notifyTeacherOnGroupFailure: false,
    };

    const individualActions: ReminderIndividualAction[] = [];
    if (usesIndividual) {
        for (const student of eligibleUnsubmitted) {
            const effectiveDueAt = student.customDueAt ?? plan.effectiveDeadlineAt;
            if (effectiveDueAt === null || now >= effectiveDueAt) {
                continue;
            }
            if (effectiveDueAt - referenceTime < windowMs) {
                continue;
            }
            if (!plan.send24hReminder && student.customDueAt === undefined) {
                continue;
            }
            individualActions.push(
                evaluateIndividualStudentReminder(
                    student,
                    effectiveDueAt,
                    now,
                    windowMs,
                    plan.emailFallbackEnabled,
                ),
            );
        }
    }

    return {
        eligibleStudentIds: eligible.map(s => s.studentId),
        eligibleUnsubmittedStudentIds: eligibleUnsubmitted.map(s => s.studentId),
        ...group,
        individualActions,
    };
}
