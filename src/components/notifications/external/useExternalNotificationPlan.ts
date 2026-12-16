import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  DEFAULT_CLASS_OR_GROUP_PREFERENCE,
  DEFAULT_INDIVIDUAL_PREFERENCE,
  externalNotificationClient,
  resolveNotificationPlan,
  type ClientGroupEntityKind,
  type ClientReadinessRequest,
  type HomeworkFlowKind,
  type HomeworkNotificationEventKind,
  type NotificationAudience,
  type NotificationAudienceInput,
  type NotificationPlanOverride,
  type NotificationPreference,
  type ReadinessReport,
  type ResolvedNotificationPlan,
} from '@/services/externalNotifications';
import { buildAudienceSignature, getAudienceEntityIdentity } from './externalNotificationUiHelpers';

export interface UseExternalNotificationPlanInput {
  readonly teacherId: string;
  readonly audience: NotificationAudienceInput | null;
  readonly homeworkFlow: HomeworkFlowKind;
  readonly eventKind?: HomeworkNotificationEventKind;
  readonly defaultDeliveryMode?: NotificationPreference['deliveryMode'];
  readonly dueAt?: number | string | null;
  readonly finalDueAt?: number | string | null;
  readonly scheduledAvailableFrom?: number;
  readonly initialPlan?: ResolvedNotificationPlan | null;
  readonly onPlanChange?: (plan: ResolvedNotificationPlan | null) => void;
}

function useTeacherDefaultPreference(
  teacherId: string,
  kind?: ClientGroupEntityKind,
  entityId?: string,
) {
  const key = kind && entityId && teacherId ? `${teacherId}:${kind}:${entityId}` : null;
  const [saved, setSaved] = useState<{
    key: string;
    preference: NotificationPreference | null;
  } | null>(null);

  useEffect(() => {
    if (!key || !kind || !entityId) return;
    let cancelled = false;
    void externalNotificationClient.getTeacherPreference(teacherId, kind, entityId)
      .catch(() => null)
      .then((preference) => {
        if (!cancelled) setSaved({ key, preference });
      });
    return () => { cancelled = true; };
  }, [key, teacherId, kind, entityId]);

  return {
    preference: key && saved?.key === key ? saved.preference : null,
    loading: Boolean(key && saved?.key !== key),
  };
}

interface ReadinessResult {
  readonly key: string;
  readonly report?: ReadinessReport;
  readonly emailFallbackConfigured?: boolean;
  readonly automatedRemindersConfigured?: boolean;
  readonly error?: string;
}

function useServerReadinessCheck(
  request: ClientReadinessRequest | null,
  audienceKey: string,
  refresh: number,
) {
  const requestJson = request ? JSON.stringify(request) : null;
  const key = requestJson === null ? null : JSON.stringify([audienceKey, refresh, requestJson]);
  const [result, setResult] = useState<ReadinessResult | null>(null);
  const [authority, setAuthority] = useState<{
    audienceKey: string;
    plan: ResolvedNotificationPlan;
    emailFallbackConfigured: boolean;
    automatedRemindersConfigured: boolean;
  } | null>(null);

  useEffect(() => {
    if (!key || !requestJson) return;
    let cancelled = false;
    const payload: ClientReadinessRequest = JSON.parse(requestJson);
    const fail = (error: string) => {
      if (!cancelled) setResult({ key, error });
    };

    void externalNotificationClient.checkReadiness(payload)
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          fail(res.error || 'Could not check notification readiness.');
          return;
        }
        const emailFallbackConfigured = res.emailFallbackConfigured === true;
        const automatedRemindersConfigured = res.automatedRemindersConfigured === true;
        setResult({
          key,
          report: res.readiness,
          emailFallbackConfigured,
          automatedRemindersConfigured,
        });
        setAuthority({
          audienceKey,
          plan: res.plan,
          emailFallbackConfigured,
          automatedRemindersConfigured,
        });
      })
      .catch((error: unknown) => fail(
        error instanceof Error ? error.message : 'Could not reach external notification service.',
      ));

    return () => { cancelled = true; };
  }, [key, requestJson, audienceKey]);

  const currentResult = key && result?.key === key ? result : null;
  const currentAuthority = authority?.audienceKey === audienceKey ? authority : null;
  return {
    readiness: currentResult?.report ?? null,
    readinessLoading: Boolean(key && !currentResult),
    readinessError: currentResult?.error ?? null,
    serverPlan: currentAuthority?.plan ?? null,
    emailFallbackConfigured: currentAuthority?.emailFallbackConfigured ?? false,
    automatedRemindersConfigured: currentAuthority?.automatedRemindersConfigured ?? false,
  };
}

function getInitialOverrides(plan?: ResolvedNotificationPlan | null): NotificationPlanOverride {
  if (!plan) return {};
  return {
    deliveryMode: plan.effectiveDeliveryMode,
    ...(plan.effectiveDeliveryMode !== 'none' ? {
      emailFallbackEnabled: plan.emailFallbackEnabled,
      sendOnAssignment: plan.sendOnAssignment,
      send24hReminder: plan.send24hReminder ||
        plan.reminderDisabledReason === 'no_deadline' ||
        plan.reminderDisabledReason === 'less_than_24h_remaining',
    } : {}),
    customTemplate: plan.customTemplate,
  };
}

function getAudienceScope(audience: NotificationAudienceInput | null | undefined): string {
  const entity = getAudienceEntityIdentity(audience ?? null);
  return entity ? `${entity.kind}:${entity.entityId}` : audience?.kind ?? 'none';
}

function useScopedOverrides(key: string, initialPlan?: ResolvedNotificationPlan | null) {
  const [entry, setEntry] = useState<{
    key: string;
    overrides: NotificationPlanOverride;
  }>(() => ({
    key,
    overrides: getInitialOverrides(initialPlan),
  }));

  const overrides = entry.key === key ? entry.overrides : getInitialOverrides(initialPlan);
  if (entry.key !== key) setEntry({ key, overrides });

  return {
    overrides,
    update: (next: NotificationPlanOverride) => {
      setEntry((current) => ({
        key,
        overrides: { ...(current.key === key ? current.overrides : overrides), ...next },
      }));
    },
  };
}

function getAuthorizedAudience(
  local: NotificationAudience,
  serverPlan: ResolvedNotificationPlan | null,
): NotificationAudience {
  if (local.kind === 'saved_group' && serverPlan?.audience.kind === 'saved_group') {
    return {
      ...local,
      persistedStudentIds: serverPlan.audience.persistedStudentIds,
      detachedFromZaloGroup: local.detachedFromZaloGroup || serverPlan.savedGroupDetached,
    };
  }
  if (local.kind === 'class' && serverPlan?.audience.kind === 'class') {
    return { ...local, studentIds: serverPlan.audience.studentIds };
  }
  return local;
}

export function useExternalNotificationPlan(input: UseExternalNotificationPlanInput) {
  const isCourseUnsupported = input.audience?.kind === 'course';
  const audience = input.audience?.kind === 'course' ? null : input.audience;
  const entity = getAudienceEntityIdentity(audience);
  const audienceKey = `${input.teacherId}:${input.homeworkFlow}:${buildAudienceSignature(audience)}`;
  const scope = getAudienceScope(audience);
  const initialPlan = scope === getAudienceScope(input.initialPlan?.audience) ? input.initialPlan : null;
  const choices = useScopedOverrides(`${input.teacherId}:${scope}`, initialPlan);
  const defaults = useTeacherDefaultPreference(input.teacherId, entity?.kind, entity?.entityId);
  const [readinessTick, setReadinessTick] = useState(0);
  const intended = {
    ...(audience?.kind === 'students' ? DEFAULT_INDIVIDUAL_PREFERENCE : DEFAULT_CLASS_OR_GROUP_PREFERENCE),
    ...defaults.preference,
    ...choices.overrides,
    ...(input.eventKind === 'homework_updated' && choices.overrides.deliveryMode === undefined
      ? { deliveryMode: input.defaultDeliveryMode ?? 'none' }
      : {}),
  };
  const context = {
    eventKind: input.eventKind ?? 'homework_assigned',
    homeworkFlow: input.homeworkFlow,
    dueAt: input.dueAt,
    finalDueAt: input.finalDueAt,
    scheduledAvailableFrom: input.scheduledAvailableFrom,
  };
  const planning = { ...context, overrides: intended, now: Date.now() };
  const localPlan = audience ? resolveNotificationPlan({ ...planning, audience }) : null;
  const readiness = useServerReadinessCheck(
    audience && localPlan && localPlan.effectiveDeliveryMode !== 'none'
      ? {
          ...context,
          audience,
          overrides: {
            deliveryMode: localPlan.effectiveDeliveryMode,
            emailFallbackEnabled: intended.emailFallbackEnabled,
            sendOnAssignment: intended.sendOnAssignment,
            send24hReminder: intended.send24hReminder,
          },
        }
      : null,
    audienceKey,
    readinessTick,
  );
  // Apply server-owned membership and runtime capabilities to the current inputs.
  const basePlan = audience && readiness.serverPlan
    ? resolveNotificationPlan({ ...planning, audience: getAuthorizedAudience(audience, readiness.serverPlan) })
    : localPlan;
  const plan = basePlan
    ? {
        ...basePlan,
        ...(readiness.emailFallbackConfigured ? {} : { emailFallbackEnabled: false }),
        ...(readiness.automatedRemindersConfigured ? {} : { send24hReminder: false }),
      }
    : null;

  const onPlanChange = useRef(input.onPlanChange);
  useLayoutEffect(() => {
    onPlanChange.current = input.onPlanChange;
  }, [input.onPlanChange]);
  useLayoutEffect(() => {
    onPlanChange.current?.(plan);
  }, [plan]);

  return {
    isCourseUnsupported,
    plan,
    preferenceLoading: defaults.loading,
    readiness: readiness.readiness,
    readinessLoading: readiness.readinessLoading,
    readinessError: readiness.readinessError,
    emailFallbackConfigured: readiness.emailFallbackConfigured,
    automatedRemindersConfigured: readiness.automatedRemindersConfigured,
    updateDeliveryMode: (deliveryMode: NotificationPreference['deliveryMode']) => choices.update({ deliveryMode }),
    updateEmailFallback: (emailFallbackEnabled: boolean) => choices.update({ emailFallbackEnabled }),
    updateSendOnAssignment: (sendOnAssignment: boolean) => choices.update({ sendOnAssignment }),
    updateSend24hReminder: (send24hReminder: boolean) => choices.update({ send24hReminder }),
    updateCustomTemplate: (customTemplate: string | undefined) => choices.update({ customTemplate }),
    refreshReadiness: () => setReadinessTick((tick) => tick + 1),
  };
}
