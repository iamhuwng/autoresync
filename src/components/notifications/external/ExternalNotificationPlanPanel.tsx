import { useEffect, useId, useRef, useState } from 'react';
import {
  externalNotificationClient,
  type ExternalDeliveryMode,
  type HomeworkFlowKind,
  type HomeworkNotificationEventKind,
  type NotificationAudienceInput,
  type ReadinessReport,
  type ResolvedNotificationPlan,
} from '@/services/externalNotifications';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import { useExternalNotificationPlan } from './useExternalNotificationPlan';
import { ExternalNotificationReadinessSection } from './ExternalNotificationReadinessSection';
import { ExternalNotificationPreview } from './ExternalNotificationPreview';
import './ExternalNotificationPanel.css';

export interface ExternalNotificationPlanPanelProps {
  readonly teacherId: string;
  readonly audience: NotificationAudienceInput | null;
  readonly homeworkFlow: HomeworkFlowKind;
  readonly eventKind?: HomeworkNotificationEventKind;
  readonly defaultDeliveryMode?: ExternalDeliveryMode;
  readonly panelTitle?: string;
  readonly changeSummary?: string;
  readonly disabled?: boolean;
  readonly homeworkTitle: string;
  readonly dueAt?: number | string | null;
  readonly finalDueAt?: number | string | null;
  readonly scheduledAvailableFrom?: number;
  readonly initialPlan?: ResolvedNotificationPlan | null;
  readonly onPlanChange?: (plan: ResolvedNotificationPlan | null) => void;
}

const DELIVERY_MODE_OPTIONS: readonly {
  readonly value: ExternalDeliveryMode;
  readonly label: string;
}[] = [
  { value: 'group', label: 'Zalo group' },
  { value: 'individual', label: 'Individual' },
  { value: 'both', label: 'Group + Individual' },
  { value: 'none', label: 'Do not send' },
];

function getReminderDisabledMessage(
  reason: ResolvedNotificationPlan['reminderDisabledReason'],
): string | null {
  if (reason === 'no_deadline') return 'Add a due date to enable the 24-hour reminder.';
  if (reason === 'less_than_24h_remaining') return 'Unavailable when due in less than 24 hours.';
  return null;
}

function resolveStatusIndicator(params: {
  readonly plan: ResolvedNotificationPlan;
  readonly readiness: ReadinessReport | null;
  readonly readinessLoading: boolean;
  readonly readinessError: string | null;
  readonly hasAttention: boolean;
}): { readonly tone: 'ready' | 'attention' | 'muted'; readonly title: string; readonly isReady: boolean } {
  const { plan, readiness, readinessLoading, readinessError, hasAttention } = params;
  if (plan.effectiveDeliveryMode === 'none') {
    return { tone: 'muted', title: 'External notifications disabled for this assignment', isReady: false };
  }
  if (plan.savedGroupDetached) {
    return { tone: 'attention', title: plan.savedGroupDetachmentReason || 'Saved group detached', isReady: false };
  }
  if (readinessError) {
    return { tone: 'attention', title: readinessError, isReady: false };
  }
  if (readinessLoading) {
    return { tone: 'muted', title: 'Checking destination readiness...', isReady: false };
  }
  if (readiness) {
    return {
      tone: hasAttention ? 'attention' : 'ready',
      title: readiness.compactSummary,
      isReady: !hasAttention && readiness.ready,
    };
  }
  return { tone: 'muted', title: 'Notification status pending', isReady: false };
}

function DeliveryOptionsControls({
  plan,
  eventKind,
  homeworkFlow,
  disabled = false,
  emailFallbackConfigured,
  automatedRemindersConfigured,
  onEmailFallbackChange,
  onSendOnAssignmentChange,
  onSend24hReminderChange,
}: {
  readonly plan: ResolvedNotificationPlan;
  readonly eventKind?: HomeworkNotificationEventKind;
  readonly homeworkFlow: HomeworkFlowKind;
  readonly disabled?: boolean;
  readonly emailFallbackConfigured: boolean;
  readonly automatedRemindersConfigured: boolean;
  readonly onEmailFallbackChange: (enabled: boolean) => void;
  readonly onSendOnAssignmentChange: (enabled: boolean) => void;
  readonly onSend24hReminderChange: (enabled: boolean) => void;
}) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework, { trackPageView: false });
  const showsEmailFallback =
    plan.effectiveDeliveryMode === 'individual' || plan.effectiveDeliveryMode === 'both';
  const reminderAutoDisabled =
    !automatedRemindersConfigured ||
    plan.reminderDisabledReason === 'no_deadline' ||
    plan.reminderDisabledReason === 'less_than_24h_remaining';
  const reminderDisabledMsg = !automatedRemindersConfigured
    ? 'Automated 24-hour reminders are not enabled in this environment yet.'
    : getReminderDisabledMessage(plan.reminderDisabledReason);

  return (
    <div className="ext-notif-tray__checks">
      <label className={`ext-notif-sd-check${disabled ? ' is-disabled' : ''}`}>
        <input
          type="checkbox"
          checked={plan.sendOnAssignment}
          disabled={disabled}
          onChange={(event) => {
            const next = event.currentTarget.checked;
            onSendOnAssignmentChange(next);
            trackAction('externalNotificationTimingChanged', {
              homeworkFlow,
              field: 'sendOnAssignment',
              enabled: next,
            });
          }}
        />
        <span>{eventKind === 'homework_updated' ? 'Notify recipients when saved' : 'Send notification when assigned'}</span>
      </label>

      {eventKind !== 'homework_updated' ? <label
        className={`ext-notif-sd-check${reminderAutoDisabled ? ' is-disabled' : ''}`}
        title={reminderDisabledMsg ?? undefined}
      >
        <input
          type="checkbox"
          checked={automatedRemindersConfigured && plan.send24hReminder}
          disabled={disabled || reminderAutoDisabled}
          onChange={(event) => {
            const next = event.currentTarget.checked;
            onSend24hReminderChange(next);
            trackAction('externalNotificationTimingChanged', {
              homeworkFlow,
              field: 'send24hReminder',
              enabled: next,
            });
          }}
        />
        <span>
          {automatedRemindersConfigured
            ? 'Send 24-hour deadline reminder'
            : 'Send 24-hour deadline reminder (not enabled yet)'}
        </span>
      </label> : null}

      {showsEmailFallback ? (
        <label
          className={`ext-notif-sd-check${disabled || !emailFallbackConfigured ? ' is-disabled' : ''}`}
          title={!emailFallbackConfigured ? 'Email fallback delivery is not configured in production yet.' : undefined}
        >
          <input
            type="checkbox"
            checked={emailFallbackConfigured && plan.emailFallbackEnabled}
            disabled={disabled || !emailFallbackConfigured}
            onChange={(event) => {
              const next = event.currentTarget.checked;
              onEmailFallbackChange(next);
              trackAction('externalNotificationFallbackToggled', { homeworkFlow, enabled: next });
            }}
          />
          <span>
            {emailFallbackConfigured
              ? "Use verified email fallback if a student's Zalo is unavailable"
              : 'Email fallback unavailable (not configured)'}
          </span>
        </label>
      ) : null}
    </div>
  );
}

function DeliveryModeSegmented({
  plan,
  homeworkFlow,
  disabled: allDisabled = false,
  onChange,
}: {
  readonly plan: ResolvedNotificationPlan;
  readonly homeworkFlow: HomeworkFlowKind;
  readonly disabled?: boolean;
  readonly onChange: (mode: ExternalDeliveryMode) => void;
}) {
  const groupName = useId();
  const groupDisallowed =
    plan.audience.kind === 'students' || plan.savedGroupDetached || plan.privacyClass === 'private_only';
  return (
    <div
      className="ext-notif-seg"
      role="radiogroup"
      aria-label="External delivery mode"
    >
      {DELIVERY_MODE_OPTIONS.map((option) => {
        const disabled = allDisabled || (groupDisallowed && (option.value === 'group' || option.value === 'both'));
        const checked = plan.effectiveDeliveryMode === option.value;
        return (
          <label
            key={option.value}
            className={`ext-notif-seg__item${checked ? ' is-on' : ''}${disabled ? ' is-disabled' : ''}`}
          >
            <input
              type="radio"
              name={`ext-notif-mode-${homeworkFlow}-${groupName}`}
              value={option.value}
              checked={checked}
              disabled={disabled}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        );
      })}
    </div>
  );
}

function UnavailablePlanPanel({
  message,
  panelTitle,
  tone = 'muted',
}: {
  readonly message: string;
  readonly panelTitle?: string;
  readonly tone?: 'muted' | 'attention';
}) {
  const [open, setOpen] = useState(tone === 'attention');
  const bodyId = useId();
  return (
    <section className="ext-notif-disclosure" aria-label="External notifications">
      <div className="ext-notif-bar">
        <button
          type="button"
          className={`ext-notif-bar__toggle${open ? ' is-open' : ''}`}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <span className="hw-sd-opt__title">{panelTitle ?? 'Notifications'}</span>
        </button>
        <div className="ext-notif-bar__right">
          <span
            className={`ext-notif-disclosure__dot ext-notif-disclosure__dot--${tone}`}
            title={message}
            aria-label={message}
          />
        </div>
      </div>
      {open ? (
        <div id={bodyId} className="hw-sd-opt__body ext-notif-tray__body">
          <p className="ext-notif-muted">{message}</p>
        </div>
      ) : null}
    </section>
  );
}

function ExternalNotificationPlanPanelInner(props: ExternalNotificationPlanPanelProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework, { trackPageView: false });
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const bodyId = useId();
  const rootRef = useRef<HTMLElement>(null);
  const scrollTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
  }, []);

  const state = useExternalNotificationPlan({
    teacherId: props.teacherId,
    audience: props.audience,
    homeworkFlow: props.homeworkFlow,
    eventKind: props.eventKind,
    defaultDeliveryMode: props.defaultDeliveryMode,
    dueAt: props.dueAt,
    finalDueAt: props.finalDueAt,
    scheduledAvailableFrom: props.scheduledAvailableFrom,
    initialPlan: props.initialPlan,
    onPlanChange: props.onPlanChange,
  });

  if (state.isCourseUnsupported) {
    return (
      <UnavailablePlanPanel
        tone="attention"
        panelTitle={props.panelTitle}
        message="Course-level targets are not supported for external homework notifications. Target a class, saved student group, or individual students."
      />
    );
  }
  if (!props.audience || !state.plan) {
    return (
      <UnavailablePlanPanel
        panelTitle={props.panelTitle}
        message="Select a class or student to configure Zalo and email fallback notifications."
      />
    );
  }
  const { plan } = state;
  const actionableWarnings = (state.readiness?.warnings ?? []).filter(
    (w) => w.code !== 'group_visibility_notice',
  );
  const hasAttention =
    plan.effectiveDeliveryMode !== 'none' &&
    Boolean(
      plan.savedGroupDetached ||
      state.readinessError ||
      (state.readiness && (!state.readiness.ready || actionableWarnings.length > 0)),
    );
  if (expanded === null && hasAttention) setExpanded(true);
  const isOpen = expanded ?? hasAttention;
  const indicator = resolveStatusIndicator({
    plan,
    readiness: state.readiness,
    readinessLoading: state.readinessLoading,
    readinessError: state.readinessError,
    hasAttention,
  });

  const handleToggleOpen = () => {
    const nextOpen = !isOpen;
    setExpanded(nextOpen);
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
    if (nextOpen) {
      const prefersReducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const scrollBar = () => {
        scrollTimerRef.current = null;
        rootRef.current?.scrollIntoView?.({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'nearest',
        });
      };
      if (prefersReducedMotion) {
        scrollBar();
      } else {
        scrollTimerRef.current = window.setTimeout(scrollBar, 120);
      }
    }
  };

  return (
    <section
      ref={rootRef}
      className="ext-notif-disclosure"
      aria-label="External notifications"
      data-testid="external-notification-panel"
    >
      <div className="ext-notif-bar">
        <button
          type="button"
          className={`ext-notif-bar__toggle${isOpen ? ' is-open' : ''}`}
          aria-expanded={isOpen}
          aria-controls={bodyId}
          onClick={handleToggleOpen}
        >
          <span className="hw-sd-opt__title">{props.panelTitle ?? 'Notifications'}</span>
        </button>

        <div className="ext-notif-bar__right">
          <span
            className="ext-notif-status-indicator"
            role="status"
            title={indicator.title}
            data-testid={indicator.isReady ? 'readiness-compact-ready' : 'readiness-status-dot'}
          >
            <span
              className={`ext-notif-disclosure__dot ext-notif-disclosure__dot--${indicator.tone}`}
              aria-hidden="true"
            />
            <span className="hw-sr-only">{indicator.title}</span>
          </span>

          <DeliveryModeSegmented
            plan={plan}
            homeworkFlow={props.homeworkFlow}
            disabled={props.disabled}
            onChange={(deliveryMode) => {
              state.updateDeliveryMode(deliveryMode);
              trackAction('externalNotificationModeChanged', {
                homeworkFlow: props.homeworkFlow,
                deliveryMode,
              });
            }}
          />
        </div>
      </div>

      {isOpen ? (
        <div id={bodyId} className="hw-sd-opt__body ext-notif-tray__body">
          {plan.savedGroupDetached && plan.savedGroupDetachmentReason ? (
            <div
              role="status"
              className="ext-notif-notice ext-notif-notice--warning"
              data-testid="saved-group-detachment-banner"
            >
              {plan.savedGroupDetachmentReason}
            </div>
          ) : null}

          {plan.effectiveDeliveryMode !== 'none' ? (
            <>
              <div className="ext-notif-tray__options-row">
                <DeliveryOptionsControls
                  plan={plan}
                  eventKind={props.eventKind}
                  homeworkFlow={props.homeworkFlow}
                  disabled={props.disabled}
                  emailFallbackConfigured={state.emailFallbackConfigured}
                  automatedRemindersConfigured={state.automatedRemindersConfigured}
                  onEmailFallbackChange={state.updateEmailFallback}
                  onSendOnAssignmentChange={state.updateSendOnAssignment}
                  onSend24hReminderChange={state.updateSend24hReminder}
                />

                <div className="ext-notif-tray__options-actions">
                  {state.preferenceLoading ? (
                    <span className="ext-notif-inline-note">Loading defaults…</span>
                  ) : null}
                  <ExternalNotificationPreview
                    plan={plan}
                    homeworkTitle={props.homeworkTitle}
                    customTemplate={plan.customTemplate}
                    onCustomTemplateChange={state.updateCustomTemplate}
                    changeSummary={props.changeSummary}
                    onTemplateEdited={() =>
                      trackAction('externalNotificationTemplateEdited', {
                        homeworkFlow: props.homeworkFlow,
                      })
                    }
                  />
                </div>
              </div>

              <ExternalNotificationReadinessSection
                audience={props.audience}
                plan={plan}
                readiness={state.readiness}
                loading={state.readinessLoading}
                error={state.readinessError}
                hideReadyState
                onRetry={() => {
                  trackAction('externalNotificationReadinessRetried', {
                    homeworkFlow: props.homeworkFlow,
                  });
                  state.refreshReadiness();
                }}
                onRepaired={state.refreshReadiness}
              />
            </>
          ) : (
            <div className="ext-notif-tray__options-row">
              <p className="ext-notif-muted">
                {props.eventKind === 'homework_updated'
                  ? 'No update notification will be sent until you select a delivery mode.'
                  : 'External Zalo/email notifications will be skipped; the homework assignment will still be saved normally.'}
              </p>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

export function ExternalNotificationPlanPanel(props: ExternalNotificationPlanPanelProps) {
  if (!externalNotificationClient.isEnabled()) {
    return null;
  }
  return <ExternalNotificationPlanPanelInner {...props} />;
}
