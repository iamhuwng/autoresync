/**
 * External Notification Store Contracts & Persisted Record Types
 *
 * Domain records use additive `external_notifications/*` paths. Administrative
 * notices use the shared teacher inbox on the same disposable Firebase project.
 */

import type {
    AssignmentNotificationSummary,
    DeliveryOutcomeRecord,
    ExternalNotificationEventKind,
    GroupConnection,
    NotificationPreference,
    ResolvedNotificationPlan,
    StudentNotificationPreferences,
    StudentPrivateConnection,
    TeacherFailureAlert,
} from '../../src/services/externalNotifications/types';
import type { ZaloTextStyleRun } from '../../src/services/externalNotifications/richText';
import type { PilotEmailOutboxRecord } from './emailAdapter';
import type { LinkTargetType, RateLimitWindowState } from './linkCodeCrypto';
import type { Notification } from '../../src/types/notification.types';

export type CallerRole = 'teacher' | 'student' | 'super_admin' | string;

export interface AuthenticatedCaller {
    readonly uid: string;
    readonly role: CallerRole;
    readonly email?: string;
}

export type GroupEntityKind = 'class' | 'saved_group';

export interface StoredGroupConnection extends GroupConnection {
    readonly entityKind: GroupEntityKind;
    readonly entityId: string;
    readonly ownerTeacherId: string;
    readonly teacherBotConnectionId: string;
    readonly destinationRevision: number;
    readonly destinationId?: string;
    readonly verifiedMemberIds?: readonly string[];
    readonly updatedAt: number;
    readonly updatedBy: string;
}

export interface StoredStudentConnection extends StudentPrivateConnection {
    readonly studentId: string;
    readonly teacherBotConnectionId: string;
    readonly teacherId: string;
    readonly destinationRevision: number;
    readonly updatedAt: number;
    readonly updatedBy: string;
}

export type LinkSessionStatus =
    | 'pending_message'
    | 'awaiting_confirmation'
    | 'confirmed'
    | 'expired'
    | 'cancelled';

export interface StoredLinkSession {
    readonly codeSessionId: string;
    readonly teacherId: string;
    readonly teacherBotConnectionId: string;
    readonly targetType: LinkTargetType;
    readonly targetId: string;
    readonly ownerUid: string;
    readonly codeHash: string;
    readonly status: LinkSessionStatus;
    readonly captureClaimId?: string;
    readonly displayName?: string;
    readonly botDisplayName: string;
    readonly botLink?: string;
    readonly createdAt: number;
    readonly expiresAt: number;
    readonly updatedAt: number;
    readonly capturedChatId?: string;
    readonly capturedChatType?: 'PRIVATE' | 'GROUP';
    readonly capturedFromId?: string;
    readonly capturedFromDisplayName?: string;
    readonly capturedMessageId?: string;
    readonly capturedAt?: number;
    readonly receiptSentAt?: number;
    readonly confirmedAt?: number;
}

export interface StoredWebhookDedupeRecord {
    readonly providerBotId: string;
    readonly messageId: string;
    readonly connectionId: string;
    readonly receivedAt: number;
}

export interface StudentEnrolledTeacherInfo {
    readonly teacherId: string;
    readonly teacherDisplayName?: string;
    readonly classNames: readonly string[];
}

export interface StoredDeliveryRun {
    readonly runId: string;
    readonly eventId: string;
    readonly eventKind: ExternalNotificationEventKind;
    readonly runType: 'assignment' | 'deadline_reminder';
    readonly homeworkId: string;
    readonly homeworkTitle: string;
    readonly teacherId: string;
    readonly teacherBotConnectionId?: string | null;
    readonly pinnedGroupRevision?: number;
    readonly pinnedStudentRevisions?: Readonly<Record<string, number>>;
    readonly plan: ResolvedNotificationPlan;
    readonly renderedGroupMessage?: string;
    readonly renderedGroupStyles?: readonly ZaloTextStyleRun[];
    readonly renderedIndividualMessage?: string;
    readonly renderedIndividualStyles?: readonly ZaloTextStyleRun[];
    readonly renderedIndividualMessagesByStudent?: Readonly<Record<string, string>>;
    readonly templateValuesCaptured?: boolean;
    readonly templateValues?: {
        readonly className?: string;
        readonly groupName?: string;
        readonly homeworkTitle?: string;
    };
    readonly outcomes: readonly DeliveryOutcomeRecord[];
    readonly summary: AssignmentNotificationSummary;
    readonly createdAt: number;
    readonly updatedAt: number;
}

export interface StoredAuditRecord {
    readonly auditId: string;
    readonly action: string;
    readonly actorUid: string;
    readonly actorRole: string;
    readonly targetType: 'group_connection' | 'student_connection' | 'teacher_bot' | 'link_session';
    readonly targetId: string;
    readonly ownerTeacherId?: string;
    readonly details?: Readonly<Record<string, unknown>>;
    readonly createdAt: number;
}

export interface StoredAlertDedupeRecord {
    readonly dedupeKey: string;
    readonly kind: 'teacher_failure_alert' | 'admin_connection_change_notice';
    readonly teacherId: string;
    readonly alert?: TeacherFailureAlert;
    readonly message?: string;
    readonly actorUid?: string;
    readonly entityKind?: GroupEntityKind;
    readonly entityId?: string;
    readonly createdAt: number;
}

export interface StoredClaimRecord {
    readonly claimKey: string;
    readonly runId: string;
    readonly destinationKey: string;
    readonly claimedBy: string;
    readonly claimedAt: number;
}

export type TeacherBellNotification = Pick<Notification, 'id' | 'title' | 'message' | 'createdAt'> & {
    readonly type: 'warning';
    readonly read: false;
    readonly link: string;
};

export interface PersistedStudentUserInfo {
    readonly displayName?: string;
    readonly verifiedEmail?: string;
}

export type HomeworkAuthorityTarget =
    | { readonly type: 'class'; readonly classId: string }
    | { readonly type: 'group'; readonly groupId?: string; readonly studentIds: readonly string[] }
    | { readonly type: 'students'; readonly studentIds: readonly string[] };

export interface HomeworkAuthorityRecord {
    readonly ownerTeacherId?: string;
    readonly assignedAt?: number;
    readonly scheduledAvailableFrom?: number;
    readonly dueAt?: number | null;
    readonly target?: HomeworkAuthorityTarget;
    readonly isBookHomework?: boolean;
}

export interface ExternalNotificationStore {
    getGroupConnection(
        teacherBotConnectionId: string,
        entityKind: GroupEntityKind,
        entityId: string,
    ): Promise<StoredGroupConnection | null>;
    saveGroupConnection(
        teacherBotConnectionId: string,
        entityKind: GroupEntityKind,
        entityId: string,
        record: StoredGroupConnection,
    ): Promise<void>;

    getStudentConnection(
        teacherBotConnectionId: string,
        studentId: string,
    ): Promise<StoredStudentConnection | null>;
    listStudentConnections(studentId: string): Promise<StoredStudentConnection[]>;
    saveStudentConnection(
        teacherBotConnectionId: string,
        studentId: string,
        record: StoredStudentConnection,
    ): Promise<void>;

    getLinkSession(codeSessionId: string): Promise<StoredLinkSession | null>;
    saveLinkSession(session: StoredLinkSession): Promise<void>;
    replacePendingLinkCapture(
        expectedClaimId: string | undefined,
        session: StoredLinkSession,
    ): Promise<boolean>;
    getActiveTargetLinkSessionId(
        teacherBotConnectionId: string,
        targetType: LinkTargetType,
        targetId: string,
    ): Promise<string | null>;
    setActiveTargetLinkSessionId(
        teacherBotConnectionId: string,
        targetType: LinkTargetType,
        targetId: string,
        codeSessionId: string | null,
    ): Promise<void>;
    getLinkSessionIdByHash(teacherBotConnectionId: string, codeHash: string): Promise<string | null>;
    setLinkSessionIdByHash(
        teacherBotConnectionId: string,
        codeHash: string,
        codeSessionId: string | null,
    ): Promise<void>;

    /** Atomic webhook message deduplication (`If-Match: null_etag`). Returns `false` if duplicate. */
    claimWebhookMessage(dedupeKey: string, payload: StoredWebhookDedupeRecord): Promise<boolean>;

    getRateLimitState(bucketKey: string): Promise<RateLimitWindowState | null>;
    saveRateLimitState(bucketKey: string, state: RateLimitWindowState): Promise<void>;

    getTeacherPreference(
        teacherId: string,
        entityKind: GroupEntityKind,
        entityId: string,
    ): Promise<NotificationPreference | null>;
    saveTeacherPreference(
        teacherId: string,
        entityKind: GroupEntityKind,
        entityId: string,
        preference: NotificationPreference,
    ): Promise<void>;

    getStudentPreference(studentId: string): Promise<StudentNotificationPreferences | null>;
    saveStudentPreference(
        studentId: string,
        preference: StudentNotificationPreferences,
    ): Promise<void>;

    getDeliveryRun(homeworkId: string, runId: string): Promise<StoredDeliveryRun | null>;
    listDeliveryRuns(homeworkId: string): Promise<StoredDeliveryRun[]>;
    createDeliveryRun(run: StoredDeliveryRun): Promise<boolean>;
    saveDeliveryRun(run: StoredDeliveryRun): Promise<StoredDeliveryRun>;
    appendDeliveryOutcome(
        homeworkId: string,
        runId: string,
        outcomeKey: string,
        outcome: DeliveryOutcomeRecord,
    ): Promise<void>;
    listDeliveryOutcomes(homeworkId: string, runId: string): Promise<DeliveryOutcomeRecord[]>;

    /** Atomic claim-before-send (`If-Match: null_etag`). Returns `false` if already claimed. */
    claimDeliverySlot(claimKey: string, payload: StoredClaimRecord): Promise<boolean>;

    /** Atomic alert deduplication (`If-Match: null_etag`). Returns `false` if already emitted. */
    claimAlertDedupe(dedupeKey: string, payload: StoredAlertDedupeRecord): Promise<boolean>;

    appendAudit(auditId: string, record: StoredAuditRecord): Promise<void>;
    writeTeacherBellNotification?(teacherId: string, notificationId: string, record: TeacherBellNotification): Promise<void>;
    writePilotEmailOutbox(outboxId: string, record: PilotEmailOutboxRecord): Promise<void>;

    readEntityOwner(entityKind: GroupEntityKind, entityId: string): Promise<string | null>;
    readClassStudentIds(classId: string): Promise<readonly string[] | null>;
    readSavedGroupStudentIds(groupId: string): Promise<readonly string[] | null>;
    readTeacherStudentIds?(teacherId: string): Promise<readonly string[] | null>;
    readStudentTeachers?(studentId: string): Promise<readonly StudentEnrolledTeacherInfo[]>;
    readHomework(homeworkId: string): Promise<HomeworkAuthorityRecord | null>;
    readHomeworkOwner(homeworkId: string): Promise<string | null>;
    readStudentUserInfo(studentId: string): Promise<PersistedStudentUserInfo | null>;
    isRestoreInProgress(): Promise<boolean>;
}
