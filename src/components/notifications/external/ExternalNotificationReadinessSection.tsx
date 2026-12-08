import { useId, useState } from 'react';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { ROUTES } from '@/constants/routes';
import { useClipboard } from '@/core/platform/hooks/useClipboard';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import { toast } from '@/components/modern/ToastNotification';
import type {
  ExternalDeliveryMode,
  NotificationAudienceInput,
  ReadinessReport,
  ReadinessWarning,
  ResolvedNotificationPlan,
} from '@/services/externalNotifications';
import { GroupConnectionRepairForm } from './GroupConnectionRepairForm';
import { resolveSafeStudentSetupUrl } from './externalNotificationUiHelpers';

export interface ExternalNotificationReadinessSectionProps {
  readonly audience: NotificationAudienceInput;
  readonly plan: ResolvedNotificationPlan;
  readonly readiness: ReadinessReport | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly hideReadyState?: boolean;
  readonly onRetry: () => void;
  readonly onRepaired: () => void;
}

function getRepairTarget(
  audience: NotificationAudienceInput,
  plan: ResolvedNotificationPlan,
  warnings: readonly ReadinessWarning[],
): { kind: 'class' | 'saved_group'; entityId: string; displayName?: string } | null {
  if (plan.savedGroupDetached) return null;
  if (warnings.some((w) => w.code === 'teacher_bot_required')) return null;
  const needsGroupRepair = warnings.some(
    (w) => w.code === 'missing_group_connection' || w.code === 'expired_group_connection',
  );
  if (!needsGroupRepair) return null;
  if (audience.kind === 'class') {
    return { kind: 'class', entityId: audience.classId, displayName: audience.className };
  }
  if (audience.kind === 'saved_group') {
    return { kind: 'saved_group', entityId: audience.groupId, displayName: audience.groupName };
  }
  return null;
}

function StudentSetupInvite({ deliveryMode }: { readonly deliveryMode: ExternalDeliveryMode }) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework, { trackPageView: false });
  const { writeText } = useClipboard();
  const manualUrlId = useId();
  const [manualInviteUrl, setManualInviteUrl] = useState<string | null>(null);

  async function copyStudentSetupLink() {
    const setupUrl = resolveSafeStudentSetupUrl();
    const copied = await writeText(setupUrl).catch(() => false);
    trackAction('externalNotificationStudentInviteCopied', {
      deliveryMode,
      method: copied ? 'clipboard' : 'manual_fallback',
    });
    setManualInviteUrl(copied ? null : setupUrl);
    if (copied) {
      toast.success('Copied student Zalo setup link. Share it so students can confirm their private connection.');
    } else {
      toast.info('Copy the student Zalo setup link shown below.');
    }
  }

  return (
    <div className="ext-notif-repair-cta" data-testid="student-setup-invite-box">
      <button type="button" className="ext-notif-btn ext-notif-btn--secondary" onClick={() => void copyStudentSetupLink()}>
        Copy student setup link
      </button>
      {manualInviteUrl ? (
        <div className="ext-notif-field" style={{ marginTop: '0.5rem' }}>
          <label className="ext-notif-label" htmlFor={manualUrlId}>Student setup link (copy manually)</label>
          <input
            id={manualUrlId}
            type="text"
            readOnly
            className="ext-notif-input"
            value={manualInviteUrl}
            onFocus={(event) => event.currentTarget.select()}
          />
        </div>
      ) : null}
    </div>
  );
}

export function ExternalNotificationReadinessSection({
  audience,
  plan,
  readiness,
  loading,
  error,
  hideReadyState = false,
  onRetry,
  onRepaired,
}: ExternalNotificationReadinessSectionProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework, { trackPageView: false });
  const [warningsExpanded, setWarningsExpanded] = useState(true);
  const [showRepairForm, setShowRepairForm] = useState(false);

  const actionableWarnings = (readiness?.warnings ?? []).filter(
    (w) => w.code !== 'group_visibility_notice',
  );
  const teacherBotWarning = actionableWarnings.find((w) => w.code === 'teacher_bot_required') ?? null;
  const repairTarget = getRepairTarget(audience, plan, actionableWarnings);
  const showsStudentInvite =
    (plan.effectiveDeliveryMode === 'individual' || plan.effectiveDeliveryMode === 'both') &&
    actionableWarnings.some(
      (w) => w.code === 'unconfirmed_student' || w.code === 'no_reachable_destination',
    );

  const toggleRepairForm = (open: boolean) => {
    setShowRepairForm(open);
    trackAction('externalNotificationGroupRepairToggled', { open, entityKind: repairTarget?.kind });
  };

  if (hideReadyState && !error && (!readiness || (readiness.ready && actionableWarnings.length === 0))) {
    return null;
  }

  return (
    <div className="ext-notif-readiness" data-testid="external-notification-readiness">
      {loading ? (
        <div className="ext-notif-readiness__compact ext-notif-readiness__compact--loading">
          Checking destination readiness...
        </div>
      ) : error ? (
        <div role="alert" className="ext-notif-notice ext-notif-notice--warning">
          <div className="ext-notif-readiness__error-row">
            <span>{error}</span>
            <button type="button" className="ext-notif-btn ext-notif-btn--ghost" onClick={onRetry}>
              Retry check
            </button>
          </div>
        </div>
      ) : readiness ? (
        readiness.ready && actionableWarnings.length === 0 ? (
          <div
            role="status"
            className="ext-notif-readiness__compact ext-notif-readiness__compact--ready"
            data-testid="readiness-compact-ready"
          >
            <span className="ext-notif-dot ext-notif-dot--ready" aria-hidden="true" />
            <span>{readiness.compactSummary}</span>
          </div>
        ) : (
          <div className="ext-notif-warnings" data-testid="readiness-warnings-box">
            <div className="ext-notif-warnings__header">
              <span className="ext-notif-warnings__summary">{readiness.compactSummary}</span>
              <button
                type="button"
                className="ext-notif-link-btn"
                aria-expanded={warningsExpanded}
                onClick={() => {
                  setWarningsExpanded(!warningsExpanded);
                  trackAction('externalNotificationWarningsToggled', { expanded: !warningsExpanded });
                }}
              >
                {warningsExpanded
                  ? 'Hide details'
                  : `Show ${actionableWarnings.length} warning${actionableWarnings.length === 1 ? '' : 's'}`}
              </button>
            </div>

            {warningsExpanded ? (
              <div className="ext-notif-warnings__body">
                <ul className="ext-notif-warning-list">
                  {actionableWarnings.map((warning, idx) => (
                    <li
                      key={`${warning.code}-${idx}`}
                      className={`ext-notif-warning-item ext-notif-warning-item--${warning.severity}`}
                    >
                      {warning.message}
                    </li>
                  ))}
                </ul>

                {teacherBotWarning ? (
                  <div
                    className="ext-notif-notice ext-notif-notice--info"
                    role="note"
                    data-testid="teacher-bot-setup-callout"
                  >
                    <strong>Zalo setup required</strong>
                    <p className="ext-notif-muted" style={{ margin: '0.25rem 0 0.5rem' }}>
                      {teacherBotWarning.message} You can still assign homework normally without Zalo notifications.
                    </p>
                    <div className="ext-notif-repair__actions" style={{ flexWrap: 'wrap', justifyContent: 'flex-start' }}>
                      <a
                        href={ROUTES.PROFILE}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ext-notif-btn ext-notif-btn--secondary"
                        onClick={() => trackAction('externalNotificationOpenTeacherBotSetup')}
                      >
                        Open Profile to set up Zalo Bot
                      </a>
                      <button type="button" className="ext-notif-btn ext-notif-btn--secondary" onClick={onRetry}>
                        Recheck readiness
                      </button>
                    </div>
                  </div>
                ) : null}

                {repairTarget ? (
                  showRepairForm ? (
                    <GroupConnectionRepairForm
                      targetKind={repairTarget.kind}
                      entityId={repairTarget.entityId}
                      defaultDisplayName={repairTarget.displayName}
                      onCancel={() => toggleRepairForm(false)}
                      onRepaired={() => {
                        setShowRepairForm(false);
                        onRepaired();
                      }}
                    />
                  ) : (
                    <div className="ext-notif-repair-cta">
                      <p className="ext-notif-muted" style={{ marginBottom: '0.4rem' }}>
                        {repairTarget.kind === 'class'
                          ? 'Configure this once in Class Settings, or link it here to save it for all future assignments.'
                          : 'Link a Zalo group for this saved student group once to reuse it across future assignments.'}
                      </p>
                      <button
                        type="button"
                        className="ext-notif-btn ext-notif-btn--secondary"
                        onClick={() => toggleRepairForm(true)}
                      >
                        Connect Zalo group now
                      </button>
                    </div>
                  )
                ) : null}

                {showsStudentInvite ? <StudentSetupInvite deliveryMode={plan.effectiveDeliveryMode} /> : null}
              </div>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}
