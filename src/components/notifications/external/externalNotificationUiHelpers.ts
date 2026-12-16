import {
  DEFAULT_ALLOWED_APP_ORIGINS,
  buildHomeworkAppUrl,
  externalNotificationClient,
  type AssignmentNotificationSummaryStatus,
  type ClientDispatchResponse,
  type ClientGroupEntityKind,
  type ConnectionStatus,
  type DeliveryOutcomeStatus,
  type DestinationKind,
  type ExternalDeliveryMode,
  type HomeworkFlowKind,
  type HomeworkNotificationEventKind,
  type NotificationAudience,
  type NotificationAudienceInput,
  type ResolvedNotificationPlan,
  type TemplateScope,
  type TemplateValues,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { ROUTES } from '@/constants/routes';

export interface ActiveSavedGroupContext {
  readonly id: string;
  readonly name: string;
  readonly persistedStudentIds: readonly string[];
}

export interface BuildAudienceParams {
  readonly targetType: 'class' | 'students' | 'course';
  readonly selectedClass?: {
    readonly id: string;
    readonly name?: string;
    readonly studentIds?: readonly string[];
  } | null;
  readonly selectedStudents?: readonly string[];
  readonly activeSavedGroup?: ActiveSavedGroupContext | null;
  readonly courseTarget?: { readonly id: string; readonly name?: string } | null;
}

export function buildNotificationAudience(
  params: BuildAudienceParams,
): NotificationAudienceInput | null {
  if (params.targetType === 'course' && params.courseTarget?.id) {
    return {
      kind: 'course',
      courseId: params.courseTarget.id,
      courseName: params.courseTarget.name,
    };
  }

  if (params.targetType === 'class' && params.selectedClass?.id) {
    return {
      kind: 'class',
      classId: params.selectedClass.id,
      className: params.selectedClass.name,
      studentIds: params.selectedClass.studentIds ?? [],
    };
  }

  if (params.targetType === 'students') {
    const selectedIds = params.selectedStudents ?? [];
    if (params.activeSavedGroup) {
      return {
        kind: 'saved_group',
        groupId: params.activeSavedGroup.id,
        groupName: params.activeSavedGroup.name,
        persistedStudentIds: params.activeSavedGroup.persistedStudentIds,
        selectedStudentIds: selectedIds,
      };
    }
    if (selectedIds.length > 0) {
      return {
        kind: 'students',
        studentIds: selectedIds,
      };
    }
  }

  return null;
}

export function getAudienceEntityIdentity(
  audience: NotificationAudienceInput | null,
): { kind: ClientGroupEntityKind; entityId: string } | null {
  if (!audience) return null;
  if (audience.kind === 'class') return { kind: 'class', entityId: audience.classId };
  if (audience.kind === 'saved_group') return { kind: 'saved_group', entityId: audience.groupId };
  return null;
}

export function buildAudienceSignature(audience: NotificationAudienceInput | null): string {
  return JSON.stringify(audience);
}

export function resolveSafeHomeworkLink(homeworkId: string): string {
  const safeId = homeworkId.trim() || 'preview-assignment';
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : undefined;

  if (origin) {
    try {
      return buildHomeworkAppUrl(safeId, origin);
    } catch {
      // Fall back to relative authenticated route when dev/test origin is outside allowlist.
    }
  }
  return buildHomeworkAppUrl(safeId);
}

export const STUDENT_EXTERNAL_NOTIFICATIONS_SECTION_ID = 'external-notifications';

/**
 * Builds a standard role-authenticated URL to the student's Settings External Notifications card.
 * Never includes pre-authenticated tokens or student-identifying query parameters.
 */
export function resolveSafeStudentSetupUrl(): string {
  const pathWithHash = `${ROUTES.STUDENT_SETTINGS}#${STUDENT_EXTERNAL_NOTIFICATIONS_SECTION_ID}`;
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin.trim().replace(/\/+$/, '')
      : '';
  if (
    origin &&
    DEFAULT_ALLOWED_APP_ORIGINS.some((allowed) => allowed.toLowerCase() === origin.toLowerCase())
  ) {
    return `${origin}${pathWithHash}`;
  }
  return `https://hocthem.net${pathWithHash}`;
}

export function getConnectionStatusLabel(status: ConnectionStatus): string {
  switch (status) {
    case 'verified':
      return 'Verified';
    case 'pending_confirmation':
      return 'Pending confirmation';
    case 'expired':
      return 'Expired';
    case 'revoked':
      return 'Disconnected';
    case 'unlinked':
      return 'Not connected';
  }
}

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';

export function formatExternalDueDate(dueMs: number | null | undefined): string {
  if (!dueMs || !Number.isFinite(dueMs)) {
    return 'No deadline';
  }
  return new Date(dueMs).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: VIETNAM_TIMEZONE,
  });
}

export function formatDeliveryTimestamp(timestampMs?: number | null): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) {
    return '—';
  }
  return new Date(timestampMs).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: VIETNAM_TIMEZONE,
  });
}

export function getTemplateScopeForAudience(
  audience: NotificationAudience,
  deliveryMode: ExternalDeliveryMode,
): TemplateScope {
  if (deliveryMode === 'individual' || deliveryMode === 'none') {
    return 'individual';
  }
  if (audience.kind === 'class') {
    return 'group_class';
  }
  if (audience.kind === 'saved_group') {
    return 'group_saved';
  }
  return 'individual';
}

export function buildTemplateValuesForPlan(params: {
  readonly homeworkId?: string;
  readonly homeworkTitle: string;
  readonly audience: NotificationAudience;
  readonly effectiveDeadlineAt: number | null;
  readonly changeSummary?: string;
}): TemplateValues {
  return {
    className: params.audience.kind === 'class' ? params.audience.className || params.audience.classId : undefined,
    groupName: params.audience.kind === 'saved_group' ? params.audience.groupName : undefined,
    homeworkTitle: params.homeworkTitle.trim() || 'Untitled Homework',
    dueDate: formatExternalDueDate(params.effectiveDeadlineAt),
    homeworkLink: resolveSafeHomeworkLink(params.homeworkId || 'preview-assignment'),
    changeSummary: params.changeSummary,
  };
}

export function getSummaryStatusLabel(status: AssignmentNotificationSummaryStatus): string {
  switch (status) {
    case 'completed':
      return 'Completed';
    case 'partial':
      return 'Partial';
    case 'skipped':
      return 'Skipped';
    case 'failed':
      return 'Failed';
  }
}

export function getOutcomeStatusLabel(status: DeliveryOutcomeStatus): string {
  switch (status) {
    case 'accepted':
      return 'Accepted';
    case 'fallback_email':
      return 'Email fallback';
    case 'skipped':
      return 'Skipped';
    case 'failed':
      return 'Failed';
    case 'unavailable':
      return 'Unavailable';
    case 'opted_out':
      return 'Opted out';
  }
}

export function getDestinationKindLabel(kind: DestinationKind): string {
  switch (kind) {
    case 'zalo_group':
      return 'Zalo group';
    case 'zalo_private':
      return 'Zalo private';
    case 'email_fallback':
      return 'Email fallback';
  }
}

export function announceExternalDispatchResult(
  result: ClientDispatchResponse,
  eventKind: HomeworkNotificationEventKind = 'homework_assigned',
): void {
  const { status, truthfulNote } = result.summary;
  const subject = eventKind === 'homework_updated' ? 'Homework update notification' : 'External notification';
  if (status === 'completed') {
    toast.success(`${subject} accepted: ${truthfulNote}`);
    return;
  }
  if (status === 'partial') {
    toast.warning(`${subject} partially accepted: ${truthfulNote}`);
    return;
  }
  if (status === 'failed') {
    toast.warning(
      `${eventKind === 'homework_updated' ? 'Homework saved' : 'Homework assigned'}, but ${subject.toLowerCase()} failed: ${result.error || truthfulNote}`,
    );
    return;
  }
  if (result.degraded || result.error) {
    toast.info(`${subject} skipped: ${result.error || truthfulNote}`);
  }
}

export interface SafeExternalDispatchInput {
  readonly homeworkId: string;
  readonly homeworkTitle: string;
  readonly plan: ResolvedNotificationPlan | null;
  readonly homeworkFlow?: HomeworkFlowKind;
  readonly eventKind?: HomeworkNotificationEventKind;
  readonly eventId?: string;
  readonly runType?: 'assignment' | 'deadline_reminder' | 'update';
  readonly changeSummary?: string;
}

const SCHEDULED_NOTIFICATION_MESSAGE =
  'Homework scheduled — automated release-time Zalo notifications are not enabled yet.';
const SCHEDULED_UPDATE_NOTIFICATION_MESSAGE =
  'Homework saved — update notifications cannot be sent before the scheduled start time.';

/**
 * Dispatches external notifications after homework creation succeeds.
 * Guarantees external errors/offline states NEVER throw, fail, or duplicate homework creation.
 */
export async function dispatchExternalNotificationSafely(
  input: SafeExternalDispatchInput,
): Promise<ClientDispatchResponse | null> {
  if (!externalNotificationClient.isEnabled() || !input.plan) {
    return null;
  }
  if (input.plan.effectiveDeliveryMode === 'none') {
    return null;
  }
  if (!input.plan.sendOnAssignment && !input.plan.send24hReminder) {
    return null;
  }
  const eventKind: HomeworkNotificationEventKind = input.eventKind ?? (
    input.plan.eventKind === 'homework_updated' ||
    input.plan.eventKind === 'homework_deadline_reminder'
      ? input.plan.eventKind
      : 'homework_assigned'
  );
  const scheduledMsg = eventKind === 'homework_updated'
    ? SCHEDULED_UPDATE_NOTIFICATION_MESSAGE
    : SCHEDULED_NOTIFICATION_MESSAGE;
  if (input.plan.scheduledAvailableFrom !== undefined && Date.now() < input.plan.scheduledAvailableFrom) {
    toast.info(scheduledMsg);
    return null;
  }
  try {
    const templateValues = buildTemplateValuesForPlan({
      homeworkId: input.homeworkId,
      homeworkTitle: input.homeworkTitle,
      audience: input.plan.audience,
      effectiveDeadlineAt: input.plan.effectiveDeadlineAt,
      changeSummary: input.changeSummary,
    });
    const result = await externalNotificationClient.dispatch({
      eventId: (input.eventId ?? (eventKind === 'homework_updated'
        ? `hw-update_${input.homeworkId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
        : `hw-assign_${input.homeworkId}`)).slice(0, 128),
      eventKind,
      entityId: input.homeworkId,
      homeworkTitle: input.homeworkTitle,
      plan: input.plan,
      homeworkFlow: input.homeworkFlow,
      recipients: [],
      requestedAt: Date.now(),
      templateValues,
      ...(input.runType ? { runType: input.runType } : {}),
    });
    if (result.code === 'NOT_YET_AVAILABLE') toast.info(scheduledMsg);
    else announceExternalDispatchResult(result, eventKind);
    return result;
  } catch (err) {
    const reason =
      err instanceof Error && err.message
        ? err.message
        : 'External notification service is currently unavailable.';
    toast.warning(
      `${eventKind === 'homework_updated' ? 'Homework saved' : 'Homework assigned'}, but external notification could not be sent: ${reason}`,
    );
    return null;
  }
}
