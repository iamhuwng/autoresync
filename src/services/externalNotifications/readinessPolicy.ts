/**
 * External Notification Readiness Evaluation
 *
 * Inspects group connections, student verified private Zalo connections,
 * verified email fallback eligibility, and opt-out/mute states to produce
 * either a compact ready confirmation or structured warnings.
 */

import type {
    GroupConnection,
    NotificationAudience,
    ReadinessReport,
    ReadinessWarning,
    ResolvedNotificationPlan,
    StudentRecipientProfile,
} from './types';
import {
    hasUsableVerifiedEmail,
    isConnectionExpired,
    isGroupConnectionUsable,
    isPrivateConnectionUsable,
    isStudentMuted,
} from './policyHelpers';

export interface EvaluateReadinessInput {
    readonly plan: ResolvedNotificationPlan;
    readonly groupConnection?: GroupConnection;
    readonly students: readonly StudentRecipientProfile[];
    readonly now: number;
}

function getPlannedStudentIds(audience: NotificationAudience): readonly string[] {
    const raw =
        audience.kind === 'saved_group' ? audience.selectedStudentIds : audience.studentIds;
    return Array.from(new Set(raw.filter(id => id.trim().length > 0)));
}

function buildCompactSummary(
    plan: ResolvedNotificationPlan,
    ready: boolean,
    warnings: readonly ReadinessWarning[],
    groupConnection: GroupConnection | undefined,
    readyPrivateCount: number,
    emailFallbackCount: number,
): string {
    if (!ready) {
        const warningCount = warnings.filter(w => w.severity !== 'info').length;
        return `${warningCount} destination warning(s) need review before sending.`;
    }
    const groupLabel = groupConnection?.displayName || 'Zalo group';
    if (plan.effectiveDeliveryMode === 'group') {
        return `Ready: ${groupLabel}`;
    }
    if (plan.effectiveDeliveryMode === 'both') {
        const individualPart =
            emailFallbackCount > 0
                ? `${readyPrivateCount} Zalo + ${emailFallbackCount} email fallback`
                : `${readyPrivateCount} individual destination(s)`;
        return `Ready: ${groupLabel} + ${individualPart}`;
    }
    if (emailFallbackCount > 0) {
        return `Ready: ${readyPrivateCount} Zalo + ${emailFallbackCount} email fallback`;
    }
    return `Ready: ${readyPrivateCount} individual destination(s)`;
}

function evaluateIndividualStudentsReadiness(
    plan: ResolvedNotificationPlan,
    students: readonly StudentRecipientProfile[],
    now: number,
    warnings: ReadinessWarning[],
): {
    readyPrivateCount: number;
    emailFallbackCount: number;
    optedOutCount: number;
    unreachableCount: number;
} {
    const plannedIds = getPlannedStudentIds(plan.audience);
    const profileById = new Map<string, StudentRecipientProfile>();
    for (const profile of students) {
        profileById.set(profile.studentId, profile);
    }

    if (plannedIds.length === 0) {
        warnings.push({
            code: 'no_reachable_destination',
            severity: 'warning',
            message: 'No students are selected in this audience.',
            studentIds: [],
        });
        return {
            readyPrivateCount: 0,
            emailFallbackCount: 0,
            optedOutCount: 0,
            unreachableCount: 0,
        };
    }

    let readyPrivateCount = 0;
    let emailFallbackCount = 0;
    const unconfirmedStudentIds: string[] = [];
    const optedOutStudentIds: string[] = [];
    const unreachableStudentIds: string[] = [];

    for (const studentId of plannedIds) {
        const student = profileById.get(studentId);
        if (!student) {
            unreachableStudentIds.push(studentId);
            continue;
        }

        const muted = isStudentMuted(student.preferences, now);
        if (muted) {
            optedOutStudentIds.push(student.studentId);
            continue;
        }
        const zaloOptedOut = Boolean(student.preferences?.zaloOptOut);
        if (zaloOptedOut) {
            if (plan.emailFallbackEnabled && hasUsableVerifiedEmail(student, now)) {
                emailFallbackCount += 1;
            } else {
                optedOutStudentIds.push(student.studentId);
            }
            continue;
        }
        if (isPrivateConnectionUsable(student.privateConnection, now)) {
            readyPrivateCount += 1;
            continue;
        }
        if (
            student.privateConnection?.status === 'pending_confirmation' ||
            (student.privateConnection?.status === 'verified' &&
                !student.privateConnection.confirmedByStudentAt)
        ) {
            unconfirmedStudentIds.push(student.studentId);
        }
        if (plan.emailFallbackEnabled && hasUsableVerifiedEmail(student, now)) {
            emailFallbackCount += 1;
        } else {
            unreachableStudentIds.push(student.studentId);
        }
    }

    if (unconfirmedStudentIds.length > 0) {
        warnings.push({
            code: 'unconfirmed_student',
            severity: 'warning',
            message: `${unconfirmedStudentIds.length} student(s) have not yet confirmed their private Zalo connection.`,
            studentIds: unconfirmedStudentIds,
        });
    }
    if (optedOutStudentIds.length > 0) {
        warnings.push({
            code: 'student_opted_out',
            severity: 'warning',
            message: `${optedOutStudentIds.length} student(s) opted out of or muted external Zalo notifications.`,
            studentIds: optedOutStudentIds,
        });
    }
    if (unreachableStudentIds.length > 0) {
        warnings.push({
            code: 'no_reachable_destination',
            severity: 'warning',
            message: `${unreachableStudentIds.length} student(s) have no reachable Zalo or verified email destination.`,
            studentIds: unreachableStudentIds,
        });
    }

    return {
        readyPrivateCount,
        emailFallbackCount,
        optedOutCount: optedOutStudentIds.length,
        unreachableCount: unreachableStudentIds.length,
    };
}

export function evaluateReadiness(input: EvaluateReadinessInput): ReadinessReport {
    const { plan, groupConnection, students, now } = input;
    const warnings: ReadinessWarning[] = [];

    if (plan.savedGroupDetached && plan.savedGroupDetachmentReason) {
        warnings.push({
            code: 'saved_group_detached',
            severity: 'warning',
            message: plan.savedGroupDetachmentReason,
        });
    }

    if (plan.effectiveDeliveryMode === 'none') {
        return {
            ready: warnings.every(w => w.severity === 'info'),
            compactSummary: 'External notifications skipped for this assignment.',
            warnings,
            groupReady: false,
            readyPrivateCount: 0,
            emailFallbackCount: 0,
            optedOutCount: 0,
            unreachableCount: 0,
            requiresGroupVisibilityNotice: false,
        };
    }

    let groupReady = false;
    if (plan.groupVisibilityNoticeRequired) {
        warnings.push({
            code: 'group_visibility_notice',
            severity: 'info',
            message: 'Group messages are visible to everyone currently in that Zalo chat.',
            destinationId: groupConnection?.destinationId,
        });

        if (isGroupConnectionUsable(groupConnection, now)) {
            groupReady = true;
        } else if (isConnectionExpired(groupConnection, now)) {
            warnings.push({
                code: 'expired_group_connection',
                severity: 'warning',
                message: 'The linked Zalo group connection has expired and needs repair.',
                destinationId: groupConnection?.destinationId,
            });
        } else {
            warnings.push({
                code: 'missing_group_connection',
                severity: 'warning',
                message: 'No verified Zalo group connection is linked to this audience.',
                destinationId: groupConnection?.destinationId,
            });
        }
    }

    const usesIndividual =
        plan.effectiveDeliveryMode === 'individual' || plan.effectiveDeliveryMode === 'both';
    const individualCounts = usesIndividual
        ? evaluateIndividualStudentsReadiness(plan, students, now, warnings)
        : { readyPrivateCount: 0, emailFallbackCount: 0, optedOutCount: 0, unreachableCount: 0 };

    const ready = warnings.every(w => w.severity === 'info');
    return {
        ready,
        compactSummary: buildCompactSummary(
            plan,
            ready,
            warnings,
            groupConnection,
            individualCounts.readyPrivateCount,
            individualCounts.emailFallbackCount,
        ),
        warnings,
        groupReady,
        readyPrivateCount: individualCounts.readyPrivateCount,
        emailFallbackCount: individualCounts.emailFallbackCount,
        optedOutCount: individualCounts.optedOutCount,
        unreachableCount: individualCounts.unreachableCount,
        requiresGroupVisibilityNotice: plan.groupVisibilityNoticeRequired,
    };
}
