/**
 * Shared External Notification Domain Types
 *
 * Event-agnostic, provider-agnostic contracts for LuyenTap external
 * notifications (Zalo + email fallback). Follows GLOSSARY.md and
 * prd-zalo-notifications.md.
 */

import type { HomeworkSubmissionStatus } from '@/types/homework.types';

export type HomeworkNotificationEventKind =
    | 'homework_assigned'
    | 'homework_deadline_reminder';

export type FutureNotificationEventKind =
    | 'announcement'
    | 'lesson_published'
    | 'course_fee'
    | 'grade_released'
    | 'feedback_released';

export type ExternalNotificationEventKind =
    | HomeworkNotificationEventKind
    | FutureNotificationEventKind;

export type NotificationPrivacyClass = 'group_safe' | 'private_only';
export type ExternalDeliveryMode = 'group' | 'individual' | 'both' | 'none';
export type HomeworkFlowKind = 'standard' | 'thcs' | 'book';

// Audience model — course is explicitly excluded from NotificationAudience
export interface ClassAudience {
    readonly kind: 'class';
    readonly classId: string;
    readonly className?: string;
    readonly studentIds: readonly string[];
}

export interface SavedGroupAudience {
    readonly kind: 'saved_group';
    readonly groupId: string;
    readonly groupName: string;
    readonly persistedStudentIds: readonly string[];
    readonly selectedStudentIds: readonly string[];
    readonly detachedFromZaloGroup?: boolean;
    readonly detachmentReason?: string;
}

export interface StudentsAudience {
    readonly kind: 'students';
    readonly studentIds: readonly string[];
}

export type NotificationAudience =
    | ClassAudience
    | SavedGroupAudience
    | StudentsAudience;

/** Accepted only at validation boundaries so policy rejects course targets explicitly. */
export interface UnsupportedCourseAudience {
    readonly kind: 'course';
    readonly courseId: string;
    readonly courseName?: string;
}

export type NotificationAudienceInput =
    | NotificationAudience
    | UnsupportedCourseAudience;

// Connections & student consent
export type ConnectionStatus =
    | 'unlinked'
    | 'pending_confirmation'
    | 'verified'
    | 'expired'
    | 'revoked';

/** Entered contact info; never proof of a verified connection. */
export interface ContactDetail {
    readonly value: string;
    readonly label?: string;
    readonly enteredAt?: number;
}

export interface GroupConnection {
    readonly destinationId?: string;
    readonly teacherBotConnectionId?: string;
    readonly destinationRevision?: number;
    readonly status: ConnectionStatus;
    readonly displayName?: string;
    readonly linkedByTeacherId?: string;
    readonly verifiedAt?: number;
    readonly expiresAt?: number;
}

/** V1 supports at most one private destination slot per (teacherBot, student). */
export interface StudentPrivateConnection {
    readonly destinationId?: string;
    readonly teacherBotConnectionId?: string;
    readonly teacherId?: string;
    readonly destinationRevision?: number;
    readonly status: ConnectionStatus;
    readonly contactDetail?: ContactDetail;
    readonly confirmedByStudentAt?: number;
    readonly expiresAt?: number;
}

export interface StudentNotificationPreferences {
    readonly zaloOptOut?: boolean;
    readonly emailOptOut?: boolean;
    readonly mutedUntil?: number;
}

export interface StudentRecipientProfile {
    readonly studentId: string;
    readonly displayName?: string;
    readonly privateConnection?: StudentPrivateConnection;
    readonly verifiedEmail?: string;
    readonly unverifiedContactEmail?: string;
    readonly preferences?: StudentNotificationPreferences;
}

// Teacher defaults & resolved plan
export interface NotificationPreference {
    readonly deliveryMode: ExternalDeliveryMode;
    readonly emailFallbackEnabled: boolean;
    readonly sendOnAssignment: boolean;
    readonly send24hReminder: boolean;
    readonly customTemplate?: string;
}

export type NotificationPlanOverride = Partial<NotificationPreference>;

export type ReminderDisabledReason =
    | 'no_deadline'
    | 'less_than_24h_remaining'
    | 'delivery_mode_none'
    | 'disabled_by_teacher';

export interface SavedGroupResolution {
    readonly audience: SavedGroupAudience;
    readonly detached: boolean;
    readonly addedStudentIds: readonly string[];
    readonly removedStudentIds: readonly string[];
    readonly forcedDeliveryMode?: 'individual';
    readonly explanation?: string;
}

export interface ResolvedNotificationPlan {
    readonly eventKind: ExternalNotificationEventKind;
    readonly privacyClass: NotificationPrivacyClass;
    readonly audience: NotificationAudience;
    readonly effectiveDeliveryMode: ExternalDeliveryMode;
    readonly emailFallbackEnabled: boolean;
    readonly sendOnAssignment: boolean;
    readonly send24hReminder: boolean;
    readonly reminderDisabledReason?: ReminderDisabledReason;
    readonly effectiveDeadlineAt: number | null;
    readonly assignmentReferenceAt: number;
    readonly scheduledAvailableFrom?: number;
    readonly notifyTeacherOnGroupFailure: boolean;
    readonly isDualSend: boolean;
    readonly groupVisibilityNoticeRequired: boolean;
    readonly savedGroupDetached: boolean;
    readonly savedGroupDetachmentReason?: string;
    readonly customTemplate?: string;
}

// Readiness
export type ReadinessWarningCode =
    | 'missing_group_connection'
    | 'expired_group_connection'
    | 'unconfirmed_student'
    | 'student_opted_out'
    | 'no_reachable_destination'
    | 'teacher_bot_required'
    | 'zalo_unconfigured'
    | 'pilot_destination_denied'
    | 'saved_group_detached'
    | 'group_visibility_notice';

export interface ReadinessWarning {
    readonly code: ReadinessWarningCode;
    readonly severity: 'info' | 'warning' | 'blocking';
    readonly message: string;
    readonly studentIds?: readonly string[];
    readonly destinationId?: string;
}

export interface ReadinessReport {
    readonly ready: boolean;
    readonly compactSummary: string;
    readonly warnings: readonly ReadinessWarning[];
    readonly groupReady: boolean;
    readonly readyPrivateCount: number;
    readonly emailFallbackCount: number;
    readonly optedOutCount: number;
    readonly unreachableCount: number;
    readonly requiresGroupVisibilityNotice: boolean;
}

// Deadline reminders
export type StudentMembershipStatus = 'active' | 'pending_approval' | 'removed';

export interface ReminderStudentState {
    readonly studentId: string;
    readonly membershipStatus?: StudentMembershipStatus;
    readonly exempted?: boolean;
    readonly submissionStatus: HomeworkSubmissionStatus;
    readonly customDueAt?: number;
    readonly profile: StudentRecipientProfile;
}

export type ReminderIndividualDecisionKind =
    | 'zalo_private'
    | 'email_fallback'
    | 'opted_out'
    | 'unavailable'
    | 'deferred';

export interface ReminderIndividualAction {
    readonly studentId: string;
    readonly action: ReminderIndividualDecisionKind;
    readonly destinationId?: string;
    readonly emailAddress?: string;
    readonly effectiveDueAt: number;
    readonly scheduledReminderAt: number;
    readonly reason?: string;
}

export interface DeadlineReminderEvaluation {
    readonly cancelledReason?: 'homework_inactive' | 'reminder_disabled';
    readonly eligibleStudentIds: readonly string[];
    readonly eligibleUnsubmittedStudentIds: readonly string[];
    readonly shouldSendGroup: boolean;
    readonly groupStatus: 'send' | 'skip' | 'unavailable' | 'not_applicable';
    readonly groupSkipReason?:
        | 'all_eligible_submitted'
        | 'outside_reminder_window'
        | 'missing_group_connection'
        | 'expired_group_connection'
        | 'homework_inactive'
        | 'reminder_disabled';
    readonly notifyTeacherOnGroupFailure: boolean;
    readonly individualActions: readonly ReminderIndividualAction[];
}

// Canonical glossary outcomes & teacher failure alerts
export type AssignmentNotificationSummaryStatus =
    | 'completed'
    | 'partial'
    | 'skipped'
    | 'failed';

export type DeliveryOutcomeStatus =
    | 'accepted'
    | 'fallback_email'
    | 'skipped'
    | 'failed'
    | 'unavailable'
    | 'opted_out';

export type DestinationKind = 'zalo_group' | 'zalo_private' | 'email_fallback';

export interface DeliveryOutcomeRecord {
    readonly destinationKey: string;
    readonly destinationKind: DestinationKind;
    readonly destinationId?: string;
    readonly studentId?: string;
    readonly status: DeliveryOutcomeStatus;
    readonly reason?: string;
    readonly attemptedAt: number;
    readonly attemptNumber?: number;
    readonly providerMessageId?: string;
}

export interface AssignmentNotificationSummary {
    readonly status: AssignmentNotificationSummaryStatus;
    readonly totalTargets: number;
    readonly counts: Readonly<Record<DeliveryOutcomeStatus, number>>;
    readonly hasRetryableTargets: boolean;
    readonly truthfulNote: string;
}

export interface TeacherFailureAlert {
    readonly dedupeKey: string;
    readonly homeworkId: string;
    readonly runType: 'assignment' | 'deadline_reminder';
    readonly summaryStatus: 'partial' | 'failed';
    readonly title: string;
    readonly message: string;
    readonly link: string;
    readonly failedCount: number;
    readonly skippedCount: number;
    readonly unavailableCount: number;
}

// Shared Zalo-agnostic port for Slice 2/3
export interface ExternalNotificationDispatchRequest {
    readonly eventId: string;
    readonly eventKind: ExternalNotificationEventKind;
    readonly entityId: string;
    readonly plan: ResolvedNotificationPlan;
    readonly homeworkFlow?: HomeworkFlowKind;
    readonly renderedGroupMessage?: string;
    readonly renderedIndividualMessage?: string;
    readonly renderedIndividualMessagesByStudent?: Readonly<Record<string, string>>;
    readonly recipients: readonly StudentRecipientProfile[];
    readonly groupConnection?: GroupConnection;
    readonly requestedAt: number;
}

export interface ExternalNotificationRetryRequest {
    readonly eventId: string;
    readonly entityId: string;
    readonly retryTargets: readonly DeliveryOutcomeRecord[];
    readonly renderedGroupMessage?: string;
    readonly renderedIndividualMessage?: string;
    readonly requestedAt: number;
}

export interface ExternalNotificationDispatchResult {
    readonly outcomes: readonly DeliveryOutcomeRecord[];
    readonly summary: AssignmentNotificationSummary;
}

export interface ExternalNotificationPort {
    dispatch(
        request: ExternalNotificationDispatchRequest,
    ): Promise<ExternalNotificationDispatchResult>;
    retry(
        request: ExternalNotificationRetryRequest,
    ): Promise<ExternalNotificationDispatchResult>;
    checkConnection?(
        entityKind: 'class' | 'saved_group' | 'student',
        entityId: string,
    ): Promise<ConnectionStatus>;
}
