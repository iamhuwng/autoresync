/**
 * Shared External Notification Policy Engine
 *
 * Owns audience safety, saved-group detachment, delivery-mode resolution,
 * runtime email fallback policy, and re-exports readiness and deadline reminder
 * evaluation across all homework flows and future events.
 */

import type {
    DestinationKind,
    ExternalDeliveryMode,
    ExternalNotificationEventKind,
    HomeworkFlowKind,
    NotificationAudience,
    NotificationAudienceInput,
    NotificationPlanOverride,
    NotificationPreference,
    NotificationPrivacyClass,
    ResolvedNotificationPlan,
    SavedGroupAudience,
    SavedGroupResolution,
    StudentRecipientProfile,
} from './types';
import {
    TWENTY_FOUR_HOURS_MS,
    hasUsableVerifiedEmail,
} from './policyHelpers';

export {
    TWENTY_FOUR_HOURS_MS,
    isConnectionExpired,
    isGroupConnectionUsable,
    isPrivateConnectionUsable,
    isStudentMuted,
} from './policyHelpers';
export {
    evaluateReadiness,
    type EvaluateReadinessInput,
} from './readinessPolicy';
export {
    evaluateDeadlineReminder,
    type EvaluateDeadlineReminderInput,
} from './reminderPolicy';

export const DEFAULT_CLASS_OR_GROUP_PREFERENCE: NotificationPreference = {
    deliveryMode: 'group',
    emailFallbackEnabled: true,
    sendOnAssignment: true,
    send24hReminder: true,
};

export const DEFAULT_INDIVIDUAL_PREFERENCE: NotificationPreference = {
    deliveryMode: 'individual',
    emailFallbackEnabled: true,
    sendOnAssignment: true,
    send24hReminder: true,
};

const PRIVATE_ONLY_EVENTS: ReadonlySet<ExternalNotificationEventKind> = new Set([
    'course_fee',
    'grade_released',
    'feedback_released',
]);

export class ExternalNotificationPolicyError extends Error {
    readonly code: 'COURSE_TARGET_UNSUPPORTED' | 'INVALID_AUDIENCE';

    constructor(code: 'COURSE_TARGET_UNSUPPORTED' | 'INVALID_AUDIENCE', message: string) {
        super(message);
        this.name = 'ExternalNotificationPolicyError';
        this.code = code;
    }
}

function uniqueSorted(ids: readonly string[]): string[] {
    return Array.from(new Set(ids.filter(id => id.trim().length > 0))).sort();
}

/**
 * Compares selected students against a saved student group's persisted
 * membership. Adding or removing any student immediately detaches the linked
 * Zalo group and forces individual delivery so excluded students are never notified.
 */
export function resolveSavedGroupAudience(audience: SavedGroupAudience): SavedGroupResolution {
    const persisted = uniqueSorted(audience.persistedStudentIds);
    const selected = uniqueSorted(audience.selectedStudentIds);
    const persistedSet = new Set(persisted);
    const selectedSet = new Set(selected);

    const addedStudentIds = selected.filter(id => !persistedSet.has(id));
    const removedStudentIds = persisted.filter(id => !selectedSet.has(id));
    const membershipChanged = addedStudentIds.length > 0 || removedStudentIds.length > 0;

    if (membershipChanged || audience.detachedFromZaloGroup) {
        const explanation =
            audience.detachmentReason ??
            `Saved group "${audience.groupName}" membership was modified for this assignment. Its linked Zalo group was detached and delivery switched to individual destinations so excluded students are not notified.`;

        return {
            audience: {
                ...audience,
                persistedStudentIds: persisted,
                selectedStudentIds: selected,
                detachedFromZaloGroup: true,
                detachmentReason: explanation,
            },
            detached: true,
            addedStudentIds,
            removedStudentIds,
            forcedDeliveryMode: 'individual',
            explanation,
        };
    }

    return {
        audience: {
            ...audience,
            persistedStudentIds: persisted,
            selectedStudentIds: selected,
            detachedFromZaloGroup: false,
        },
        detached: false,
        addedStudentIds: [],
        removedStudentIds: [],
    };
}

export interface ResolveNotificationPlanInput {
    readonly eventKind: ExternalNotificationEventKind;
    readonly audience: NotificationAudienceInput;
    readonly homeworkFlow?: HomeworkFlowKind;
    readonly privacyClass?: NotificationPrivacyClass;
    readonly teacherDefaults?: Partial<NotificationPreference>;
    readonly overrides?: NotificationPlanOverride;
    readonly dueAt?: number | string | null;
    readonly finalDueAt?: number | string | null;
    readonly scheduledAvailableFrom?: number;
    readonly assignedAt?: number;
    readonly now: number;
}

export function parseTimestampMs(raw: number | string | null | undefined): number | null {
    if (typeof raw === 'number') {
        return Number.isFinite(raw) && raw > 0 ? raw : null;
    }
    if (typeof raw === 'string' && raw.trim().length > 0) {
        const parsed = Date.parse(raw.trim());
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }
    return null;
}

export function resolveEffectiveDeadline(input: {
    readonly homeworkFlow?: HomeworkFlowKind;
    readonly dueAt?: number | string | null;
    readonly finalDueAt?: number | string | null;
}): number | null {
    const raw = input.homeworkFlow === 'book' ? input.finalDueAt : input.dueAt;
    return parseTimestampMs(raw);
}

export function resolveNotificationPlan(
    input: ResolveNotificationPlanInput,
): ResolvedNotificationPlan {
    if (input.audience.kind === 'course') {
        throw new ExternalNotificationPolicyError(
            'COURSE_TARGET_UNSUPPORTED',
            'Course-level homework notification targets are not supported. Target a class, saved student group, or individual students.',
        );
    }

    let resolvedAudience: NotificationAudience = input.audience;
    let savedGroupDetached = false;
    let savedGroupDetachmentReason: string | undefined;

    if (input.audience.kind === 'saved_group') {
        const resolution = resolveSavedGroupAudience(input.audience);
        resolvedAudience = resolution.audience;
        savedGroupDetached = resolution.detached;
        savedGroupDetachmentReason = resolution.explanation;
    }

    const privacyClass: NotificationPrivacyClass =
        input.privacyClass === 'private_only' ||
        PRIVATE_ONLY_EVENTS.has(input.eventKind) ||
        resolvedAudience.kind === 'students'
            ? 'private_only'
            : 'group_safe';

    const baseDefaults =
        resolvedAudience.kind === 'students'
            ? DEFAULT_INDIVIDUAL_PREFERENCE
            : DEFAULT_CLASS_OR_GROUP_PREFERENCE;

    const merged: NotificationPreference = {
        ...baseDefaults,
        ...input.teacherDefaults,
        ...input.overrides,
    };

    let effectiveDeliveryMode: ExternalDeliveryMode = merged.deliveryMode;
    const mustAvoidGroup =
        privacyClass === 'private_only' ||
        resolvedAudience.kind === 'students' ||
        savedGroupDetached;

    if (mustAvoidGroup && (effectiveDeliveryMode === 'group' || effectiveDeliveryMode === 'both')) {
        effectiveDeliveryMode = 'individual';
    }

    const usesIndividual = effectiveDeliveryMode === 'individual' || effectiveDeliveryMode === 'both';
    const usesGroup = effectiveDeliveryMode === 'group' || effectiveDeliveryMode === 'both';

    const emailFallbackEnabled = usesIndividual ? merged.emailFallbackEnabled : false;
    const effectiveDeadlineAt = resolveEffectiveDeadline({
        homeworkFlow: input.homeworkFlow,
        dueAt: input.dueAt,
        finalDueAt: input.finalDueAt,
    });

    const assignedAt = input.assignedAt ?? input.now;
    const referenceTime = Math.max(assignedAt, input.scheduledAvailableFrom ?? assignedAt);
    let send24hReminder = merged.send24hReminder;
    let reminderDisabledReason: ResolvedNotificationPlan['reminderDisabledReason'];

    if (input.eventKind === 'homework_updated') {
        send24hReminder = false;
        reminderDisabledReason = undefined;
    } else if (effectiveDeliveryMode === 'none') {
        send24hReminder = false;
        reminderDisabledReason = 'delivery_mode_none';
    } else if (!merged.send24hReminder) {
        send24hReminder = false;
        reminderDisabledReason = 'disabled_by_teacher';
    } else if (effectiveDeadlineAt === null) {
        send24hReminder = false;
        reminderDisabledReason = 'no_deadline';
    } else if (effectiveDeadlineAt - referenceTime < TWENTY_FOUR_HOURS_MS) {
        send24hReminder = false;
        reminderDisabledReason = 'less_than_24h_remaining';
    }

    return {
        eventKind: input.eventKind,
        privacyClass,
        audience: resolvedAudience,
        effectiveDeliveryMode,
        emailFallbackEnabled,
        sendOnAssignment: effectiveDeliveryMode === 'none' ? false : merged.sendOnAssignment,
        send24hReminder,
        reminderDisabledReason,
        effectiveDeadlineAt,
        assignmentReferenceAt: referenceTime,
        scheduledAvailableFrom: input.scheduledAvailableFrom,
        notifyTeacherOnGroupFailure: usesGroup,
        isDualSend: effectiveDeliveryMode === 'both',
        groupVisibilityNoticeRequired: usesGroup,
        savedGroupDetached,
        savedGroupDetachmentReason,
        customTemplate: merged.customTemplate,
    };
}

export interface RuntimeFallbackDecision {
    readonly shouldFallbackToEmail: boolean;
    readonly emailAddress?: string;
    readonly notifyTeacher: boolean;
    readonly reason: string;
}

/**
 * Resolves what happens when a runtime Zalo send fails.
 * - Intentional skip (`none`) never triggers email fallback.
 * - Group-only failure never surprise-emails the class; alerts the teacher instead.
 * - Individual failure falls back to verified email if enabled and not opted out.
 */
export function resolveRuntimeEmailFallback(input: {
    readonly deliveryMode: ExternalDeliveryMode;
    readonly emailFallbackEnabled: boolean;
    readonly destinationKind: DestinationKind;
    readonly student?: StudentRecipientProfile;
    readonly now: number;
}): RuntimeFallbackDecision {
    if (input.deliveryMode === 'none') {
        return {
            shouldFallbackToEmail: false,
            notifyTeacher: false,
            reason: 'Teacher intentionally skipped external notifications.',
        };
    }

    if (input.destinationKind === 'zalo_group') {
        return {
            shouldFallbackToEmail: false,
            notifyTeacher: true,
            reason: 'Group delivery failed; notify teacher instead of mass-emailing the class.',
        };
    }

    if (input.destinationKind === 'zalo_private' && input.student) {
        if (!input.emailFallbackEnabled) {
            return {
                shouldFallbackToEmail: false,
                notifyTeacher: true,
                reason: 'Email fallback is disabled for this assignment.',
            };
        }
        if (hasUsableVerifiedEmail(input.student, input.now)) {
            return {
                shouldFallbackToEmail: true,
                emailAddress: input.student.verifiedEmail!.trim(),
                notifyTeacher: false,
                reason: 'Falling back to student verified email after runtime Zalo failure.',
            };
        }
        return {
            shouldFallbackToEmail: false,
            notifyTeacher: true,
            reason: 'Student has no eligible verified email for fallback.',
        };
    }

    return {
        shouldFallbackToEmail: false,
        notifyTeacher: true,
        reason: 'Destination is not eligible for email fallback.',
    };
}
