import type { TemplateValues } from '../../src/services/externalNotifications/templates';
import type {
    AssignmentNotificationSummary, DeliveryOutcomeRecord, ExternalNotificationEventKind, HomeworkFlowKind,
    NotificationAudienceInput, NotificationPlanOverride, NotificationPrivacyClass, ReminderStudentState, TeacherFailureAlert,
} from '../../src/services/externalNotifications/types';
import type { EmailFallbackAdapter } from './emailAdapter';
import type { ExternalNotificationStore } from './storeTypes';
import type { ZaloDeliveryAdapter } from './zaloAdapter';

export interface CheckReadinessServiceInput {
    readonly eventKind: ExternalNotificationEventKind;
    readonly audience: NotificationAudienceInput;
    readonly homeworkFlow?: HomeworkFlowKind;
    readonly privacyClass?: NotificationPrivacyClass;
    readonly overrides?: NotificationPlanOverride;
    readonly dueAt?: number | string | null;
    readonly finalDueAt?: number | string | null;
    readonly scheduledAvailableFrom?: number;
}

export interface DispatchServiceInput extends Omit<CheckReadinessServiceInput, 'overrides'> {
    readonly overrides?: Omit<NotificationPlanOverride, 'customTemplate'> & {
        /** Explicitly use the built-in template instead of the saved group default. */
        readonly customTemplate?: string | null;
    };
    readonly eventId: string;
    readonly homeworkId: string;
    readonly homeworkTitle: string;
    readonly runType?: 'assignment' | 'deadline_reminder' | 'update';
    readonly templateValues?: TemplateValues;
}

export interface EvaluateRemindersServiceInput extends CheckReadinessServiceInput {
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

export interface DispatchServiceResult {
    readonly runId: string;
    readonly outcomes: readonly DeliveryOutcomeRecord[];
    readonly summary: AssignmentNotificationSummary;
    readonly teacherFailureAlert: TeacherFailureAlert | null;
}

export interface CreateExternalNotificationServiceOptions {
    readonly store: ExternalNotificationStore;
    readonly zaloAdapter: ZaloDeliveryAdapter;
    readonly emailAdapter: EmailFallbackAdapter;
    readonly appOrigin?: string;
    readonly automatedRemindersConfigured?: boolean;
    readonly now?: () => number;
    readonly generateId?: (prefix: string) => string;
}
