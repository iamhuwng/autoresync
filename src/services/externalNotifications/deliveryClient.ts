import { summarizeDeliveryOutcomes } from './outcomes';
import type { TemplateValues } from './templates';
import type { ExternalNotificationDispatchRequest, ExternalNotificationRetryRequest } from './types';
import type { ClientDispatchResponse } from './clientTypes';
import type { ClientTransport } from './clientTransport';

function isValidDispatchPayload(value: unknown): value is ClientDispatchResponse {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const obj = value as Record<string, unknown>;
    return (
        Array.isArray(obj.outcomes) &&
        Boolean(obj.summary) &&
        typeof obj.summary === 'object' &&
        typeof (obj.summary as Record<string, unknown>).status === 'string'
    );
}

function buildDegradedResult(reason: string, status: 'skipped' | 'failed', code?: string): ClientDispatchResponse {
    const baseSummary = summarizeDeliveryOutcomes([]);
    return {
        outcomes: [],
        summary: {
            ...baseSummary,
            status,
            truthfulNote: reason,
        },
        teacherFailureAlert: null,
        degraded: true,
        error: reason,
        ...(code ? { code } : {}),
    };
}

export function createDeliveryClient({ isEnabled, safeIsRestoring, requestJson }: ClientTransport) {
    async function retryRun(homeworkId: string, runId: string): Promise<ClientDispatchResponse> {
        if (!isEnabled()) {
            return buildDegradedResult('External notifications are disabled.', 'skipped');
        }
        const restoreCheck = await safeIsRestoring();
        if (!restoreCheck.ok) {
            return buildDegradedResult(restoreCheck.error, 'failed');
        }
        if (restoreCheck.restoring) {
            return buildDegradedResult(
                'External notification retry skipped because a database restore is in progress.',
                'skipped',
            );
        }
        const res = await requestJson<unknown>(
            'POST',
            '/external-notifications/retry',
            { homeworkId, runId },
        );
        if (!res.ok) {
            return buildDegradedResult(res.error, 'failed');
        }
        if (!isValidDispatchPayload(res.data)) {
            return buildDegradedResult(
                'External notification worker returned an invalid retry payload.',
                'failed',
            );
        }
        return res.data;
    }

    return {
        async dispatch(
            request: ExternalNotificationDispatchRequest & {
                readonly homeworkTitle?: string;
                readonly templateValues?: TemplateValues;
            },
        ): Promise<ClientDispatchResponse> {
            if (!isEnabled()) {
                return buildDegradedResult(
                    'External notifications are disabled; homework assignment succeeded with in-app notification.',
                    'skipped',
                );
            }
            const restoreCheck = await safeIsRestoring();
            if (!restoreCheck.ok) {
                return buildDegradedResult(restoreCheck.error, 'failed');
            }
            if (restoreCheck.restoring) {
                return buildDegradedResult(
                    'External notification dispatch skipped because a database restore is in progress.',
                    'skipped',
                );
            }

            const res = await requestJson<unknown>(
                'POST',
                '/external-notifications/dispatch',
                {
                    eventId: request.eventId,
                    eventKind: request.eventKind,
                    homeworkId: request.entityId,
                    homeworkTitle: request.homeworkTitle ?? request.entityId,
                    homeworkFlow: request.homeworkFlow,
                    audience: request.plan.audience,
                    privacyClass: request.plan.privacyClass,
                    overrides: {
                        deliveryMode: request.plan.effectiveDeliveryMode,
                        emailFallbackEnabled: request.plan.emailFallbackEnabled,
                        sendOnAssignment: request.plan.sendOnAssignment,
                        send24hReminder: request.plan.send24hReminder,
                        customTemplate: request.plan.customTemplate ?? null,
                    },
                    ...(request.homeworkFlow === 'book'
                        ? { finalDueAt: request.plan.effectiveDeadlineAt }
                        : { dueAt: request.plan.effectiveDeadlineAt }),
                    scheduledAvailableFrom: request.plan.scheduledAvailableFrom,
                    ...(request.runType ? { runType: request.runType } : {}),
                    templateValues: request.templateValues,
                },
            );
            if (!res.ok) {
                return buildDegradedResult(res.error, 'failed', res.code);
            }
            if (!isValidDispatchPayload(res.data)) {
                return buildDegradedResult(
                    'External notification worker returned an invalid dispatch payload.',
                    'failed',
                );
            }
            return res.data;
        },

        async retry(request: ExternalNotificationRetryRequest): Promise<ClientDispatchResponse> {
            return retryRun(request.entityId, request.eventId);
        },

        retryRun,
    };
}
