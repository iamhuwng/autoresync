import { useEffect, useRef, useState } from 'react';
import {
  externalNotificationClient,
  type ClientStudentTeacherLink,
  type ConnectionStatus,
  type StudentPrivateConnection,
} from '@/services/externalNotifications';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import {
  formatDeliveryTimestamp,
  getConnectionStatusLabel,
  STUDENT_EXTERNAL_NOTIFICATIONS_SECTION_ID,
} from './externalNotificationUiHelpers';
import { StudentDmLinkFlow } from './StudentDmLinkFlow';
import {
  useStudentExternalNotifications,
  type StudentPrefsFormState,
} from './useStudentExternalNotifications';
import './ExternalNotificationPanel.css';
import './StudentExternalNotificationCard.css';

export interface StudentExternalNotificationCardProps {
  readonly studentId: string;
}

function StudentTeacherLinkRow({
  row,
  disconnecting,
  onLinked,
  onDisconnect,
}: {
  readonly row: ClientStudentTeacherLink;
  readonly disconnecting: boolean;
  readonly onLinked: (teacherId: string, connection: StudentPrivateConnection) => void;
  readonly onDisconnect: (teacherBotConnectionId: string, teacherLabel: string) => Promise<boolean>;
}) {
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const [flowBusy, setFlowBusy] = useState(false);

  const effectiveStatus: ConnectionStatus = row.status ?? 'unlinked';
  const teacherLabel =
    row.teacherDisplayName ||
    row.botDisplayName ||
    (row.currentlyEnrolled === false ? 'Former teacher' : 'Teacher');
  const canLink = row.botConnected && row.currentlyEnrolled && effectiveStatus !== 'verified';
  const effectiveFlowBusy = canLink && flowBusy;
  const canDisconnect =
    Boolean(row.teacherBotConnectionId) &&
    (effectiveStatus === 'verified' ||
      effectiveStatus === 'pending_confirmation' ||
      effectiveStatus === 'expired');

  useEffect(() => {
    if (!canDisconnect || effectiveFlowBusy) {
      setConfirmingRevoke(false);
    }
  }, [canDisconnect, effectiveFlowBusy]);

  return (
    <article
      className="stu-ext-teacher-row"
      data-testid={`student-teacher-link-row-${row.teacherId}`}
      data-bot-connection-id={row.teacherBotConnectionId ?? undefined}
    >
      <div className="stu-ext-status-row">
        <div className="stu-ext-teacher-title-group">
          <strong className="stu-ext-teacher-name">{teacherLabel}</strong>
          {row.currentlyEnrolled === false ? (
            <span className="stu-ext-badge stu-ext-badge--past">Past enrollment</span>
          ) : null}
        </div>
        <span
          className={`ext-notif-pill ext-notif-pill--${effectiveStatus}`}
          data-testid={`student-teacher-status-${row.teacherId}`}
        >
          {getConnectionStatusLabel(effectiveStatus)}
        </span>
      </div>

      <div className="stu-ext-status-meta">
        {row.currentlyEnrolled && row.classNames.length > 0 ? (
          <div className="stu-ext-muted">Classes: {row.classNames.join(', ')}</div>
        ) : null}
        {row.botConnected && row.botDisplayName ? (
          <div className="stu-ext-muted">Zalo Bot: {row.botDisplayName}</div>
        ) : null}
        {effectiveStatus === 'verified' && row.confirmedByStudentAt ? (
          <div className="stu-ext-muted">
            Confirmed on {formatDeliveryTimestamp(row.confirmedByStudentAt)}
          </div>
        ) : null}
      </div>

      {!row.botConnected ? (
        <p className="stu-ext-muted">
          This teacher has not connected a Zalo Bot yet. In-app notifications remain active.
        </p>
      ) : null}

      {canLink ? (
        <StudentDmLinkFlow
          teacherId={row.teacherId}
          teacherLabel={teacherLabel}
          botDisplayName={row.botDisplayName}
          botLink={row.botLink}
          teacherBotConnectionId={row.teacherBotConnectionId}
          initialStatus={effectiveStatus}
          disabled={disconnecting}
          onBusyChange={setFlowBusy}
          onLinked={(connection) => onLinked(row.teacherId, connection)}
        />
      ) : null}

      {canDisconnect && row.teacherBotConnectionId ? (
        confirmingRevoke ? (
          <div
            className="stu-ext-confirm-box"
            role="group"
            aria-label={`Confirm disconnect Zalo for ${teacherLabel}`}
          >
            <p className="stu-ext-confirm-text">
              Disconnect private Zalo notifications for {teacherLabel}? You will stop receiving
              private Zalo notifications from this teacher until you link again.
            </p>
            <div className="stu-ext-actions">
              <button
                type="button"
                className="stu-ext-btn stu-ext-btn--outline"
                disabled={disconnecting || effectiveFlowBusy}
                onClick={() => setConfirmingRevoke(false)}
              >
                Keep connected
              </button>
              <button
                type="button"
                className="stu-ext-btn stu-ext-btn--danger"
                disabled={disconnecting || effectiveFlowBusy}
                onClick={async () => {
                  const ok = await onDisconnect(row.teacherBotConnectionId!, teacherLabel);
                  if (ok) setConfirmingRevoke(false);
                }}
              >
                {disconnecting ? 'Disconnecting...' : 'Confirm disconnect'}
              </button>
            </div>
          </div>
        ) : (
          <div className="stu-ext-actions">
            <button
              type="button"
              className="stu-ext-btn stu-ext-btn--outline"
              disabled={disconnecting || effectiveFlowBusy}
              onClick={() => setConfirmingRevoke(true)}
            >
              Disconnect Zalo
            </button>
          </div>
        )
      ) : null}
    </article>
  );
}

function StudentTeacherLinksSection({
  links,
  disconnectingBotIds,
  onLinked,
  onDisconnect,
}: {
  readonly links: readonly ClientStudentTeacherLink[];
  readonly disconnectingBotIds: ReadonlySet<string>;
  readonly onLinked: (teacherId: string, connection: StudentPrivateConnection) => void;
  readonly onDisconnect: (teacherBotConnectionId: string, teacherLabel: string) => Promise<boolean>;
}) {
  return (
    <div className="stu-ext-status-box" data-testid="student-teacher-links-section">
      <div className="stu-ext-form__title">Private Zalo Connections by Teacher</div>
      <p className="stu-ext-muted">
        Linking once with a teacher covers all classes taught by that teacher. Private homework
        notices, reminders, and future grade updates are sent only to your confirmed private chat
        — never to a class group.
      </p>

      {links.length === 0 ? (
        <p className="stu-ext-muted" data-testid="student-teacher-links-empty">
          Once you join a class whose teacher has enabled Zalo notifications, you can link private
          Zalo messages here.
        </p>
      ) : (
        <div className="stu-ext-teacher-list">
          {links.map((row) => (
            <StudentTeacherLinkRow
              key={
                row.teacherBotConnectionId
                  ? `${row.teacherId}:${row.teacherBotConnectionId}`
                  : `${row.teacherId}:${row.currentlyEnrolled ? 'current' : 'past'}`
              }
              row={row}
              disconnecting={
                Boolean(row.teacherBotConnectionId) &&
                disconnectingBotIds.has(row.teacherBotConnectionId!)
              }
              onLinked={onLinked}
              onDisconnect={onDisconnect}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function StudentPreferencesForm({
  initialPrefs,
  saving,
  onSave,
}: {
  readonly initialPrefs: StudentPrefsFormState;
  readonly saving: boolean;
  readonly onSave: (next: StudentPrefsFormState) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<StudentPrefsFormState>(initialPrefs);
  const { zaloOptOut, emailOptOut, muted } = initialPrefs;
  useEffect(() => {
    setDraft({ zaloOptOut, emailOptOut, muted });
  }, [zaloOptOut, emailOptOut, muted]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    await onSave(draft);
  };

  return (
    <form className="stu-ext-form" onSubmit={(e) => void handleSubmit(e)}>
      <div className="stu-ext-form__title">Personal opt-out &amp; mute settings</div>
      <p className="stu-ext-muted">
        Opting out or muting stops external Zalo and email notifications. Standard in-app LuyenTap
        homework notifications always remain active.
      </p>

      <label className="stu-ext-check-label">
        <input
          type="checkbox"
          checked={draft.zaloOptOut}
          onChange={(e) => {
            const checked = e.currentTarget.checked;
            setDraft((prev) => ({ ...prev, zaloOptOut: checked }));
          }}
          disabled={saving}
        />
        <span>Opt out of private Zalo notifications</span>
      </label>

      <label className="stu-ext-check-label">
        <input
          type="checkbox"
          checked={draft.emailOptOut}
          onChange={(e) => {
            const checked = e.currentTarget.checked;
            setDraft((prev) => ({ ...prev, emailOptOut: checked }));
          }}
          disabled={saving}
        />
        <span>Opt out of email fallback notifications</span>
      </label>

      <label className="stu-ext-check-label">
        <input
          type="checkbox"
          checked={draft.muted}
          onChange={(e) => {
            const checked = e.currentTarget.checked;
            setDraft((prev) => ({ ...prev, muted: checked }));
          }}
          disabled={saving}
        />
        <span>Mute all external notifications (Zalo and email)</span>
      </label>

      <div className="stu-ext-actions">
        <button type="submit" className="stu-ext-btn stu-ext-btn--primary" disabled={saving}>
          {saving ? 'Saving...' : 'Save notification preferences'}
        </button>
      </div>
    </form>
  );
}

function StudentSettingsLoadError({
  error,
  denied,
  section,
  onRetry,
}: {
  readonly error: string;
  readonly denied: boolean;
  readonly section?: string;
  readonly onRetry: () => void;
}) {
  return (
    <div role="alert" className={`ext-notif-notice ext-notif-notice--${denied ? 'error' : 'warning'}`}>
      <div className="stu-ext-error-row">
        <span>
          {section ? `${section}: ` : ''}
          {denied ? 'Access denied: ' : ''}
          {error}
        </span>
        <button type="button" className="stu-ext-btn stu-ext-btn--outline" onClick={onRetry}>
          Retry
        </button>
      </div>
    </div>
  );
}

function StudentExternalNotificationCardInner({ studentId }: StudentExternalNotificationCardProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.profile, { trackPageView: false });
  const state = useStudentExternalNotifications(studentId);
  const { links, preferences, retryLinks, retryPreferences } = state;
  const sectionRef = useRef<HTMLElement>(null);

  const retry = (section: 'links' | 'preferences' | 'all') => {
    trackAction('studentExternalNotificationReload', { section });
    if (section !== 'preferences') retryLinks();
    if (section !== 'links') retryPreferences();
  };

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.location.hash === `#${STUDENT_EXTERNAL_NOTIFICATIONS_SECTION_ID}`
    ) {
      sectionRef.current?.scrollIntoView?.();
      sectionRef.current?.focus({ preventScroll: true });
    }
  }, []);

  return (
    <section
      ref={sectionRef}
      id={STUDENT_EXTERNAL_NOTIFICATIONS_SECTION_ID}
      tabIndex={-1}
      className="stu-ext-notif-card"
      aria-label="External notifications and Zalo consent"
      data-testid="student-external-notification-card"
    >
      <div className="stu-ext-header">
        <h4 className="stu-ext-section-label">External Notifications (Zalo &amp; Email)</h4>
      </div>
      {links.status === 'denied' && preferences.status === 'denied' ? (
        <StudentSettingsLoadError error={links.error} denied onRetry={() => retry('all')} />
      ) : (
        <div className="stu-ext-stack">
          {links.status === 'loading' ? (
            <p role="status" className="stu-ext-muted">Loading private Zalo connections...</p>
          ) : links.status === 'ready' ? (
            <StudentTeacherLinksSection
              links={links.data}
              disconnectingBotIds={state.disconnectingBotIds}
              onLinked={state.markTeacherLinked}
              onDisconnect={async (teacherBotConnectionId, teacherLabel) => {
                trackAction('studentExternalNotificationRevoke', { teacherBotConnectionId });
                return state.disconnectTeacherLink(teacherBotConnectionId, teacherLabel);
              }}
            />
          ) : (
            <StudentSettingsLoadError
              section="Private Zalo connections"
              error={links.error}
              denied={links.status === 'denied'}
              onRetry={() => retry('links')}
            />
          )}
          {preferences.status === 'loading' ? (
            <p role="status" className="stu-ext-muted">Loading personal notification preferences...</p>
          ) : preferences.status === 'ready' ? (
            <StudentPreferencesForm
              initialPrefs={state.prefs}
              saving={state.savingPrefs}
              onSave={async (next) => {
                trackAction('studentExternalNotificationSavePreferences', {
                  zaloOptOut: next.zaloOptOut,
                  emailOptOut: next.emailOptOut,
                  muted: next.muted,
                });
                return state.savePreferences(next);
              }}
            />
          ) : (
            <StudentSettingsLoadError
              section="Personal opt-out & mute settings"
              error={preferences.error}
              denied={preferences.status === 'denied'}
              onRetry={() => retry('preferences')}
            />
          )}
        </div>
      )}
    </section>
  );
}

export function StudentExternalNotificationCard(props: StudentExternalNotificationCardProps) {
  if (!externalNotificationClient.isEnabled() || !props.studentId) return null;
  return <StudentExternalNotificationCardInner {...props} />;
}
