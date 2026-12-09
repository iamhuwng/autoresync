import { useEffect, useId, useRef, useState } from 'react';
import {
  externalNotificationClient,
  isConnectionExpired,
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
import {
  useStudentExternalNotifications,
  type StudentPrefsFormState,
} from './useStudentExternalNotifications';
import './ExternalNotificationPanel.css';
import './StudentExternalNotificationCard.css';

export interface StudentExternalNotificationCardProps {
  readonly studentId: string;
}

function StudentConnectionStatusBox({
  connection,
  saving,
  onRevoke,
}: {
  readonly connection: StudentPrivateConnection | null;
  readonly saving: boolean;
  readonly onRevoke: () => Promise<boolean>;
}) {
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const status: ConnectionStatus = isConnectionExpired(connection ?? undefined, Date.now())
    ? 'expired'
    : connection?.status ?? 'unlinked';
  const canDisconnect = status === 'verified' || status === 'pending_confirmation' || status === 'expired';
  return (
    <div className="stu-ext-status-box" data-testid="student-zalo-status-box">
      <div className="stu-ext-status-row">
        <span className="stu-ext-label-caps">Private Zalo Status</span>
        <span className={`ext-notif-pill ext-notif-pill--${status}`} data-testid="student-zalo-status-badge">
          {getConnectionStatusLabel(status)}
        </span>
      </div>
      {status === 'verified' && connection?.destinationId ? (
        <div className="stu-ext-status-meta">
          <div><strong>Connected destination:</strong> {connection.destinationId}</div>
          {connection.confirmedByStudentAt ? (
            <div className="stu-ext-muted">Confirmed on {formatDeliveryTimestamp(connection.confirmedByStudentAt)}</div>
          ) : null}
        </div>
      ) : null}
      <p className="stu-ext-muted">
        Each student account supports one private Zalo destination. Private homework notices, reminders, and future grade updates are sent only to your confirmed destination — never to a class group.
      </p>

      {canDisconnect ? (
        confirmingRevoke ? (
          <div className="stu-ext-confirm-box" role="group" aria-label="Confirm disconnect Zalo">
            <p className="stu-ext-confirm-text">
              Disconnect your private Zalo destination? You will stop receiving private Zalo
              notifications until you confirm a connection again.
            </p>
            <div className="stu-ext-actions">
              <button
                type="button"
                className="stu-ext-btn stu-ext-btn--outline"
                disabled={saving}
                onClick={() => setConfirmingRevoke(false)}
              >Keep connected</button>
              <button
                type="button"
                className="stu-ext-btn stu-ext-btn--danger"
                disabled={saving}
                onClick={async () => {
                  const ok = await onRevoke();
                  if (ok) setConfirmingRevoke(false);
                }}
              >
                {saving ? 'Disconnecting...' : 'Confirm disconnect'}
              </button>
            </div>
          </div>
        ) : (
          <div className="stu-ext-actions">
            <button
              type="button"
              className="stu-ext-btn stu-ext-btn--outline"
              disabled={saving}
              onClick={() => setConfirmingRevoke(true)}
            >Disconnect Zalo</button>
          </div>
        )
      ) : null}
    </div>
  );
}

function StudentConsentForm({
  saving,
  onConfirm,
}: {
  readonly saving: boolean;
  readonly onConfirm: (
    destinationId: string,
  ) => Promise<{ ok: boolean; error?: string; code?: string }>;
}) {
  const inputId = useId();
  const [destinationId, setDestinationId] = useState('');
  const [consented, setConsented] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pilotDeniedHint, setPilotDeniedHint] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setPilotDeniedHint(false);

    if (!consented) {
      setFormError('Please confirm your consent checkbox before linking your private Zalo destination.');
      return;
    }
    if (!destinationId.trim()) {
      setFormError('Enter your Zalo chat destination ID from the LuyenTap Zalo Bot.');
      return;
    }

    const res = await onConfirm(destinationId);
    if (!res.ok) {
      setFormError(res.error || 'Could not confirm your private Zalo connection.');
      if (res.code === 'PILOT_DESTINATION_DENIED') {
        setPilotDeniedHint(true);
      }
      return;
    }
    setDestinationId('');
    setConsented(false);
  };

  return (
    <form className="stu-ext-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
      <div className="stu-ext-form__title">Connect &amp; confirm private Zalo</div>
      <p className="stu-ext-muted">
        Start a private chat with the official LuyenTap Zalo Bot, copy your Zalo chat destination ID, and confirm below.
      </p>
      <div className="stu-ext-field">
        <label htmlFor={inputId} className="stu-ext-label-caps">Private Zalo chat ID</label>
        <input
          id={inputId}
          type="text"
          className="stu-ext-input"
          placeholder="e.g. zalo-user-123"
          value={destinationId}
          onChange={(e) => {
            setDestinationId(e.target.value);
            if (formError) setFormError(null);
          }}
          disabled={saving}
        />
      </div>
      <label className="stu-ext-check-label">
        <input
          type="checkbox"
          checked={consented}
          onChange={(e) => {
            setConsented(e.currentTarget.checked);
            if (formError) setFormError(null);
          }}
          disabled={saving}
        />
        <span>I confirm this private Zalo chat belongs to me and consent to receiving LuyenTap notifications here.</span>
      </label>
      {formError ? (
        <div role="alert" className="ext-notif-notice ext-notif-notice--error">
          <div>{formError}</div>
          {pilotDeniedHint ? (
            <div className="stu-ext-hint-extra">
              During the controlled pilot, ask your teacher to add this test Zalo destination to the pilot allowlist before retrying.
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="stu-ext-actions">
        <button type="submit" className="stu-ext-btn stu-ext-btn--primary" disabled={saving}>
          {saving ? 'Confirming...' : 'Confirm private Zalo'}
        </button>
      </div>
    </form>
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

function StudentExternalNotificationCardInner({ studentId }: StudentExternalNotificationCardProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.studentSettings, { trackPageView: false });
  const state = useStudentExternalNotifications(studentId);
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === `#${STUDENT_EXTERNAL_NOTIFICATIONS_SECTION_ID}`) {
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
      <div className="stu-ext-header"><h4 className="stu-ext-section-label">External Notifications (Zalo &amp; Email)</h4></div>
      {state.loading ? (
        <p role="status" className="stu-ext-muted">Loading external notification settings...</p>
      ) : state.loadError ? (
        <div role="alert" className={`ext-notif-notice ext-notif-notice--${state.accessDenied ? 'error' : 'warning'}`}>
          <div className="stu-ext-error-row">
            <span>{state.accessDenied ? 'Access denied: ' : ''}{state.loadError}</span>
            <button
              type="button"
              className="stu-ext-btn stu-ext-btn--outline"
              onClick={() => {
                trackAction('studentExternalNotificationReload');
                state.reload();
              }}
            >
              Retry
            </button>
          </div>
        </div>
      ) : (
        <div className="stu-ext-stack">
          <StudentConnectionStatusBox
            connection={state.connection}
            saving={state.savingConnection}
            onRevoke={async () => {
              trackAction('studentExternalNotificationRevoke');
              return state.revokeConnection();
            }}
          />
          <StudentConsentForm
            saving={state.savingConnection}
            onConfirm={async (destinationId) => {
              trackAction('studentExternalNotificationConfirm');
              return state.confirmConnection(destinationId);
            }}
          />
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
        </div>
      )}
    </section>
  );
}

export function StudentExternalNotificationCard(props: StudentExternalNotificationCardProps) {
  if (!externalNotificationClient.isEnabled() || !props.studentId) return null;
  return <StudentExternalNotificationCardInner {...props} />;
}
