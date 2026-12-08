import {
    isGroupConnectionUsable, isPrivateConnectionUsable, isStudentMuted, resolveRuntimeEmailFallback,
} from '../../src/services/externalNotifications/policy';
import { hasUsableVerifiedEmail } from '../../src/services/externalNotifications/policyHelpers';
import type {
    DeliveryOutcomeRecord, ResolvedNotificationPlan, StudentRecipientProfile,
} from '../../src/services/externalNotifications/types';
import type { ZaloTextStyleRun } from '../../src/services/externalNotifications/richText';
import type { EmailFallbackAdapter } from './emailAdapter';
import type { StoredGroupConnection } from './storeTypes';
import type { ZaloDeliveryAdapter } from './zaloAdapter';

export interface ExecuteGroupTargetInput {
    readonly zaloAdapter: ZaloDeliveryAdapter | null;
    readonly plan: ResolvedNotificationPlan;
    readonly groupConnection: StoredGroupConnection | null;
    readonly message: string;
    readonly textStyles?: readonly ZaloTextStyleRun[];
    readonly now: number;
    readonly destinationKey: string;
}

export async function executeGroupDeliveryTarget(
    input: ExecuteGroupTargetInput,
): Promise<DeliveryOutcomeRecord> {
    const { zaloAdapter, plan, groupConnection, message, textStyles, now, destinationKey } = input;

    if (!zaloAdapter) {
        return {
            destinationKey,
            destinationKind: 'zalo_group',
            status: 'unavailable',
            reason: 'Teacher Zalo Bot is not connected.',
            attemptedAt: now,
        };
    }

    if (!groupConnection || !isGroupConnectionUsable(groupConnection, now) || !groupConnection.destinationId) {
        return {
            destinationKey,
            destinationKind: 'zalo_group',
            status: 'unavailable',
            reason: 'No usable verified Zalo group connection is linked.',
            attemptedAt: now,
        };
    }

    const sendResult = await zaloAdapter.sendMessage({
        kind: 'zalo-group',
        chatId: groupConnection.destinationId,
        text: message,
        ...(textStyles && textStyles.length > 0 ? { textStyles } : {}),
    });
    if (sendResult.status === 'accepted') {
        return {
            destinationKey,
            destinationKind: 'zalo_group',
            status: 'accepted',
            attemptedAt: now,
            providerMessageId: sendResult.providerMessageId,
        };
    }

    const fallback = resolveRuntimeEmailFallback({
        deliveryMode: plan.effectiveDeliveryMode,
        emailFallbackEnabled: plan.emailFallbackEnabled,
        destinationKind: 'zalo_group',
        now,
    });

    return {
        destinationKey,
        destinationKind: 'zalo_group',
        status: 'failed',
        reason: `${sendResult.message} (${fallback.reason})`,
        attemptedAt: now,
    };
}

async function sendEmail(
    input: ExecuteStudentTargetInput,
    subject: string,
    emailAddress: string,
    reason: string,
): Promise<DeliveryOutcomeRecord> {
    const { emailAdapter, student, homeworkId, runId, message, now, destinationKey } = input;
    const emailResult = await emailAdapter.sendFallbackEmail({
        to: emailAddress,
        subject,
        body: message,
        homeworkId,
        runId,
        studentId: student.studentId,
        requestedAt: now,
    });
    if (emailResult.status === 'accepted') {
        return {
            destinationKey,
            destinationKind: 'email_fallback',
            destinationId: emailAddress,
            studentId: student.studentId,
            status: 'fallback_email',
            reason: `${reason} Email queued in pilot email outbox.`,
            attemptedAt: now,
            providerMessageId: emailResult.outboxId,
        };
    }
    return {
        destinationKey,
        destinationKind: 'email_fallback',
        destinationId: emailAddress,
        studentId: student.studentId,
        status: 'failed',
        reason: emailResult.message,
        attemptedAt: now,
    };
}

export interface ExecuteStudentTargetInput {
    readonly zaloAdapter: ZaloDeliveryAdapter | null;
    readonly emailAdapter: EmailFallbackAdapter;
    readonly plan: ResolvedNotificationPlan;
    readonly student: StudentRecipientProfile;
    readonly homeworkId: string;
    readonly homeworkTitle: string;
    readonly runId: string;
    readonly message: string;
    readonly textStyles?: readonly ZaloTextStyleRun[];
    readonly now: number;
    readonly destinationKey: string;
}

export async function executeStudentDeliveryTarget(
    input: ExecuteStudentTargetInput,
): Promise<DeliveryOutcomeRecord> {
    const { zaloAdapter, plan, student, homeworkId, homeworkTitle, message, textStyles, now, destinationKey } = input;
    const subject = `LuyenTap Homework: ${homeworkTitle || homeworkId}`;

    if (isStudentMuted(student.preferences, now)) {
        return {
            destinationKey,
            destinationKind: 'zalo_private',
            studentId: student.studentId,
            status: 'opted_out',
            reason: 'Student muted external notifications.',
            attemptedAt: now,
        };
    }

    if (student.preferences?.zaloOptOut) {
        if (plan.emailFallbackEnabled && hasUsableVerifiedEmail(student, now)) {
            return sendEmail(
                input, subject,
                student.verifiedEmail!.trim(),
                'Student opted out of Zalo; used verified email fallback.',
            );
        }
        return {
            destinationKey,
            destinationKind: 'zalo_private',
            studentId: student.studentId,
            status: 'opted_out',
            reason: 'Student opted out of external Zalo notifications.',
            attemptedAt: now,
        };
    }

    if (zaloAdapter && isPrivateConnectionUsable(student.privateConnection, now)) {
        const chatId = student.privateConnection!.destinationId!;
        const zaloResult = await zaloAdapter.sendMessage({
            kind: 'zalo-user',
            chatId,
            text: message,
            ...(textStyles && textStyles.length > 0 ? { textStyles } : {}),
        });
        if (zaloResult.status === 'accepted') {
            return {
                destinationKey,
                destinationKind: 'zalo_private',
                studentId: student.studentId,
                status: 'accepted',
                attemptedAt: now,
                providerMessageId: zaloResult.providerMessageId,
            };
        }

        const fallback = resolveRuntimeEmailFallback({
            deliveryMode: plan.effectiveDeliveryMode,
            emailFallbackEnabled: plan.emailFallbackEnabled,
            destinationKind: 'zalo_private',
            student,
            now,
        });
        if (fallback.shouldFallbackToEmail && fallback.emailAddress) {
            return sendEmail(
                input, subject,
                fallback.emailAddress,
                `Zalo send failed (${zaloResult.errorCode}); fell back to verified email.`,
            );
        }
        return {
            destinationKey,
            destinationKind: 'zalo_private',
            studentId: student.studentId,
            status: 'failed',
            reason: zaloResult.message,
            attemptedAt: now,
        };
    }

    if (plan.emailFallbackEnabled && hasUsableVerifiedEmail(student, now)) {
        return sendEmail(
            input, subject,
            student.verifiedEmail!.trim(),
            zaloAdapter
                ? 'Private Zalo connection unavailable; used verified email fallback.'
                : 'Teacher Zalo Bot not connected; used verified email fallback.',
        );
    }

    return {
        destinationKey,
        destinationKind: 'zalo_private',
        studentId: student.studentId,
        status: 'unavailable',
        reason: zaloAdapter
            ? 'No reachable verified Zalo connection or verified email.'
            : 'Teacher Zalo Bot is not connected and no verified email fallback is available.',
        attemptedAt: now,
    };
}
