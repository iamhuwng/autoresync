import type {
    ConnectionStatus, ContactDetail, DeliveryOutcomeRecord, ExternalNotificationDispatchResult, ExternalNotificationEventKind,
    HomeworkFlowKind, NotificationAudienceInput, NotificationPlanOverride, NotificationPrivacyClass, ReminderStudentState,
    ResolvedNotificationPlan, TeacherFailureAlert,
} from './types';

export type ClientGroupEntityKind = 'class' | 'saved_group';

export interface ClientUpsertGroupConnectionInput {
    readonly targetKind: ClientGroupEntityKind;
    readonly entityId: string;
    readonly destinationId: string;
    readonly status: ConnectionStatus;
    readonly displayName?: string;
    readonly expiresAt?: number;
}

export interface ClientUpsertStudentConnectionInput {
    readonly targetKind: 'student';
    readonly studentId: string;
    readonly destinationId?: string;
    readonly status: ConnectionStatus;
    readonly contactDetail?: ContactDetail;
    readonly confirmedByStudentAt?: number;
    readonly expiresAt?: number;
}

export type ClientUpsertConnectionInput =
    | ClientUpsertGroupConnectionInput
    | ClientUpsertStudentConnectionInput;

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
    readonly runType: 'assignment' | 'deadline_reminder' | 'update';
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
