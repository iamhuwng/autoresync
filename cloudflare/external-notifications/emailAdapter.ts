/**
 * Email Fallback Adapter (Local Pilot Outbox)
 *
 * Hard-gated by `PilotDestinationAllowlist` (blocking `@test.com` and
 * `student@test.com`), persists accepted fallback emails under
 * `external_notifications/pilot_email_outbox/{outboxId}`, and reports
 * truthful `accepted` vs `failed` outcomes without swallowing persistence errors.
 */

import {
    type PilotDestinationAllowlist,
    isBlockedSyntheticEmail,
    isPilotDestinationAllowed,
    validatePilotAllowlist,
} from './allowlist';

export interface PilotEmailOutboxRecord {
    readonly outboxId: string;
    readonly to: string;
    readonly subject: string;
    readonly body: string;
    readonly homeworkId: string;
    readonly runId: string;
    readonly studentId: string;
    readonly status: 'accepted';
    readonly createdAt: number;
}

export interface EmailFallbackSendInput {
    readonly to: string;
    readonly subject: string;
    readonly body: string;
    readonly homeworkId: string;
    readonly runId: string;
    readonly studentId: string;
    readonly requestedAt: number;
}

export type EmailFallbackSendResult =
    | {
          readonly status: 'accepted';
          readonly outboxId: string;
          readonly acceptedAt: number;
      }
    | {
          readonly status: 'failed';
          readonly errorCode: string;
          readonly message: string;
      };

export interface EmailFallbackAdapter {
    isConfigured?(): boolean;
    sendFallbackEmail(input: EmailFallbackSendInput): Promise<EmailFallbackSendResult>;
}

export interface CreatePilotEmailAdapterOptions {
    readonly allowlist: PilotDestinationAllowlist;
    readonly writeOutbox: (outboxId: string, record: PilotEmailOutboxRecord) => Promise<void>;
    readonly generateId?: () => string;
}

function defaultGenerateOutboxId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `email_${crypto.randomUUID().replace(/-/g, '')}`;
    }
    return `email_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createPilotEmailAdapter(
    options: CreatePilotEmailAdapterOptions,
): EmailFallbackAdapter {
    const allowlist = validatePilotAllowlist(options.allowlist);
    const generateId = options.generateId ?? defaultGenerateOutboxId;

    return {
        isConfigured: () => true,
        async sendFallbackEmail(input: EmailFallbackSendInput): Promise<EmailFallbackSendResult> {
            const to = String(input.to ?? '').trim().toLowerCase();
            if (!to) {
                return {
                    status: 'failed',
                    errorCode: 'INVALID_EMAIL',
                    message: 'Recipient email address is required.',
                };
            }
            if (!isPilotDestinationAllowed('email', to, allowlist)) {
                return {
                    status: 'failed',
                    errorCode: 'EMAIL_ALLOWLIST_DENIED',
                    message: 'Email destination is denied by the pilot destination allowlist.',
                };
            }
            const body = String(input.body ?? '').trim();
            if (!body) {
                return {
                    status: 'failed',
                    errorCode: 'EMPTY_EMAIL_BODY',
                    message: 'Fallback email body cannot be empty.',
                };
            }

            const outboxId = generateId();
            const createdAt = Number.isFinite(input.requestedAt) ? input.requestedAt : Date.now();
            const record: PilotEmailOutboxRecord = {
                outboxId,
                to,
                subject: String(input.subject ?? 'LuyenTap Homework Notification').trim(),
                body,
                homeworkId: input.homeworkId,
                runId: input.runId,
                studentId: input.studentId,
                status: 'accepted',
                createdAt,
            };

            try {
                await options.writeOutbox(outboxId, record);
            } catch (error) {
                return {
                    status: 'failed',
                    errorCode: 'OUTBOX_WRITE_FAILED',
                    message:
                        error instanceof Error
                            ? `Failed to persist pilot fallback email: ${error.message}`
                            : 'Failed to persist pilot fallback email.',
                };
            }

            return {
                status: 'accepted',
                outboxId,
                acceptedAt: createdAt,
            };
        },
    };
}

export function createProductionEmailFallbackAdapter(): EmailFallbackAdapter {
    return {
        isConfigured: () => false,
        async sendFallbackEmail(input: EmailFallbackSendInput): Promise<EmailFallbackSendResult> {
            const to = String(input.to ?? '').trim().toLowerCase();
            if (!to || isBlockedSyntheticEmail(to)) {
                return {
                    status: 'failed',
                    errorCode: 'INVALID_EMAIL',
                    message: 'Recipient email address is invalid or blocked.',
                };
            }
            return {
                status: 'failed',
                errorCode: 'EMAIL_PROVIDER_UNCONFIGURED',
                message: 'Email fallback delivery is not configured in production yet.',
            };
        },
    };
}
