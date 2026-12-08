import type {
    ConnectionStatus, DeliveryOutcomeRecord, ExternalNotificationDispatchResult, ExternalNotificationEventKind,
    HomeworkFlowKind, NotificationAudienceInput, NotificationPlanOverride, NotificationPrivacyClass, ReminderStudentState,
    ResolvedNotificationPlan, TeacherFailureAlert,
} from './types';

export type ClientGroupEntityKind = 'class' | 'saved_group';

export interface ClientDisconnectGroupConnectionInput {
    readonly targetKind: ClientGroupEntityKind;
    readonly entityId: string;
    readonly teacherBotConnectionId?: string;
    readonly status?: 'revoked' | 'unlinked';
}

export interface ClientDisconnectStudentConnectionInput {
    readonly targetKind: 'student';
    readonly studentId: string;
    readonly teacherBotConnectionId?: string;
    readonly status?: 'revoked' | 'unlinked';
}

export type ClientDisconnectConnectionInput =
    | ClientDisconnectGroupConnectionInput
    | ClientDisconnectStudentConnectionInput;

export type ClientTeacherBotState = 'pending_webhook' | 'active' | 'revoked';
export type ClientTeacherBotWebhookState = 'unregistered' | 'verified' | 'error' | 'deleted';
export type ClientTeacherBotHealth = 'healthy' | 'invalid_token' | 'webhook_error' | 'unavailable';

export interface ClientTeacherBotStatus {
    readonly connectionId: string;
    readonly teacherId: string;
    readonly providerBotId: string;
    readonly botDisplayName: string;
    readonly botUsername?: string;
    readonly botLink?: string;
    readonly accountType?: string;
    readonly state: ClientTeacherBotState;
    readonly webhookState: ClientTeacherBotWebhookState;
    readonly health: ClientTeacherBotHealth;
    readonly createdAt: number;
    readonly updatedAt: number;
    readonly checkedAt: number;
    readonly lastSuccessfulAt?: number;
    readonly revokedAt?: number;
    readonly revokedBy?: string;
    readonly webhookCleanupError?: string;
}

export interface ClientConnectTeacherBotInput {
    readonly botToken: string;
    readonly botLink?: string;
}

export interface ClientRotateTeacherBotTokenInput {
    readonly botToken: string;
}

export type ClientLinkTargetType = 'class_group' | 'saved_group' | 'student_dm';
export type ClientLinkSessionStatus =
    | 'pending_message'
    | 'awaiting_confirmation'
    | 'confirmed'
    | 'expired'
    | 'cancelled';

export interface ClientIssueLinkCodeInput {
    readonly targetType: ClientLinkTargetType;
    readonly targetId?: string;
    readonly teacherId?: string;
    readonly displayName?: string;
}

export interface ClientIssuedLinkCode {
    readonly codeSessionId: string;
    readonly displayCode: string;
    readonly expiresAt: number;
    readonly botDisplayName: string;
    readonly botLink?: string;
    readonly targetType: ClientLinkTargetType;
    readonly targetId: string;
    readonly teacherBotConnectionId: string;
}

export interface ClientLinkCodeSession {
    readonly codeSessionId: string;
    readonly targetType: ClientLinkTargetType;
    readonly targetId: string;
    readonly teacherBotConnectionId: string;
    readonly status: ClientLinkSessionStatus;
    readonly expiresAt: number;
    readonly botDisplayName: string;
    readonly botLink?: string;
    readonly capturedAt?: number;
    readonly receiptSentAt?: number;
    readonly confirmedAt?: number;
    readonly candidateLabel?: string;
}

export interface ClientStudentTeacherLink {
    readonly teacherId: string;
    readonly teacherDisplayName?: string;
    readonly classNames: readonly string[];
    readonly currentlyEnrolled: boolean;
    readonly teacherBotConnectionId?: string;
    readonly botDisplayName?: string;
    readonly botLink?: string;
    readonly botConnected: boolean;
    readonly status: ConnectionStatus;
    readonly destinationRevision?: number;
    readonly confirmedByStudentAt?: number;
    readonly updatedAt?: number;
}

export interface ClientReadinessRequest {
    readonly eventKind: ExternalNotificationEventKind;
    readonly audience: NotificationAudienceInput;
    readonly homeworkFlow?: HomeworkFlowKind;
    readonly privacyClass?: NotificationPrivacyClass;
    readonly overrides?: NotificationPlanOverride;
    readonly dueAt?: number | string | null;
    readonly finalDueAt?: number | string | null;
    readonly scheduledAvailableFrom?: number;
}

export interface ClientDeliveryRun {
    readonly runId: string;
    readonly eventId: string;
    readonly eventKind: ExternalNotificationEventKind;
    readonly runType: 'assignment' | 'deadline_reminder';
    readonly homeworkId: string;
    readonly homeworkTitle: string;
    readonly teacherId: string;
    readonly plan: ResolvedNotificationPlan;
    readonly outcomes: readonly DeliveryOutcomeRecord[];
    readonly summary: ExternalNotificationDispatchResult['summary'];
    readonly createdAt: number;
    readonly updatedAt: number;
}

export interface ClientDispatchResponse extends ExternalNotificationDispatchResult {
    readonly runId?: string;
    readonly teacherFailureAlert?: TeacherFailureAlert | null;
    readonly degraded?: boolean;
    readonly error?: string;
    readonly code?: string;
}

export interface ClientEvaluateRemindersRequest extends ClientReadinessRequest {
    readonly homeworkId: string;
    readonly homeworkTitle: string;
    readonly homeworkLifecycle: {
        readonly archived?: boolean;
        readonly deleted?: boolean;
        readonly status?: string;
    };
    readonly students: readonly Omit<ReminderStudentState, 'profile'>[];
    readonly reminderWindowMs?: number;
}

export interface CreateExternalNotificationClientOptions {
    readonly enabled?: boolean;
    readonly workerUrl?: string;
    readonly timeoutMs?: number;
    readonly getIdToken?: () => Promise<string | null>;
    readonly checkRestoreInProgress?: () => Promise<boolean>;
    readonly fetchImpl?: typeof fetch;
}

export interface ExternalNotificationCapabilities {
    readonly emailFallbackConfigured: boolean;
    readonly automatedRemindersConfigured: boolean;
    readonly byoTeacherBotMode?: boolean;
}

export type ClientLookupFailure = {
    readonly status: 'disabled' | 'offline' | 'denied' | 'error';
    readonly error: string;
    readonly code?: string;
};

export type ClientLookupResult<T> =
    | { readonly status: 'ok'; readonly data: T; readonly capabilities?: ExternalNotificationCapabilities }
    | { readonly status: 'empty'; readonly capabilities?: ExternalNotificationCapabilities }
    | ClientLookupFailure;
