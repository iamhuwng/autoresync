import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  DEFAULT_CLASS_OR_GROUP_PREFERENCE,
  externalNotificationClient,
  isConnectionExpired,
  type ExternalDeliveryMode,
  type GroupConnection,
  type NotificationPreference,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import {
  formatDeliveryTimestamp,
  getConnectionStatusLabel,
} from './externalNotificationUiHelpers';
import { GroupLinkCodeFlow } from './GroupLinkCodeFlow';
import './ExternalNotificationPanel.css';

export interface ClassExternalNotificationSettingsProps {
  readonly classId: string;
  readonly className: string;
  readonly teacherId: string;
}

const DELIVERY_MODES: readonly { value: ExternalDeliveryMode; label: string }[] = [
  { value: 'group', label: 'Zalo group' },
  { value: 'individual', label: 'Individual students' },
  { value: 'both', label: 'Both (group + individual)' },
  { value: 'none', label: 'Do not send externally' },
];

function useClassExternalSettings(classId: string, teacherId: string) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connection, setConnection] = useState<GroupConnection | null>(null);
  const [preference, setPreference] = useState<NotificationPreference>(DEFAULT_CLASS_OR_GROUP_PREFERENCE);
  const [emailFallbackConfigured, setEmailFallbackConfigured] = useState(false);
  const [automatedRemindersConfigured, setAutomatedRemindersConfigured] = useState(false);
  const reqIdRef = useRef(0);

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const [connRes, prefRes] = await Promise.all([
        externalNotificationClient.getConnectionResult('class', classId),
        externalNotificationClient.getTeacherPreferenceResult(teacherId, 'class', classId),
      ]);
      if (reqId !== reqIdRef.current) return;
      for (const result of [connRes, prefRes]) {
        if (result.status !== 'ok' && result.status !== 'empty') {
          setLoadError(result.error);
          return;
        }
      }
      const nextConn = connRes.status === 'ok' ? (connRes.data as GroupConnection) : null;
      setConnection(nextConn);
      setPreference(prefRes.status === 'ok' ? prefRes.data : DEFAULT_CLASS_OR_GROUP_PREFERENCE);
      if (prefRes.status === 'ok' || prefRes.status === 'empty') {
        setEmailFallbackConfigured(prefRes.capabilities?.emailFallbackConfigured === true);
        setAutomatedRemindersConfigured(prefRes.capabilities?.automatedRemindersConfigured === true);
      }
    } catch (err) {
      if (reqId !== reqIdRef.current) return;
      setLoadError(err instanceof Error && err.message ? err.message : 'Could not load class Zalo settings.');
    } finally {
      if (reqId === reqIdRef.current) setLoading(false);
    }
  }, [classId, teacherId]);

  useEffect(() => {
    void load();
    return () => { reqIdRef.current += 1; };
  }, [load]);

  return {
    loading,
    loadError,
    connection,
    setConnection,
    preference,
    setPreference,
    emailFallbackConfigured,
    automatedRemindersConfigured,
    reload: () => void load(),
  };
}

function ClassZaloConnectionSection({
  classId,
  className,
  connection,
  saving,
  onLinked,
  onRevoke,
}: {
  readonly classId: string;
  readonly className: string;
  readonly connection: GroupConnection | null;
  readonly saving: boolean;
  readonly onLinked: (connection: GroupConnection) => void;
  readonly onRevoke: () => Promise<boolean>;
}) {
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [linkFlowBusy, setLinkFlowBusy] = useState(false);
  const status = connection
    ? isConnectionExpired(connection, Date.now()) ? 'expired' : connection.status
    : 'unlinked';
  const canDisconnect = status !== 'unlinked' && status !== 'revoked';
  const mutationLocked = saving || linkFlowBusy;

  return (
    <div className="ext-notif-preview__box" data-testid="class-zalo-connection-settings">
      <div className="ext-notif-panel__header">
        <strong>Class Zalo Group Connection</strong>
        <span className={`ext-notif-pill ext-notif-pill--${status}`} data-testid="class-zalo-status-pill">
          {getConnectionStatusLabel(status)}
        </span>
      </div>
      <p className="ext-notif-muted">
        Link this class&apos;s Zalo group once with a one-time code. Every future homework assignment for class{' '}
        <strong>{classId}</strong> will automatically reuse this connection.
      </p>
      {connection?.displayName && status === 'verified' ? (
        <p className="ext-notif-muted">
          <strong>Linked group:</strong> {connection.displayName}
        </p>
      ) : null}
      {connection?.verifiedAt && status === 'verified' ? (
        <p className="ext-notif-muted">Verified: {formatDeliveryTimestamp(connection.verifiedAt)}</p>
      ) : null}

      <GroupLinkCodeFlow
        key={`class:${classId}`}
        targetKind="class"
        entityId={classId}
        defaultDisplayName={connection?.displayName || className}
        trackingFeatureId={FEATURE_IDS.classes}
        disabled={saving}
        onBusyChange={setLinkFlowBusy}
        onLinked={onLinked}
      />

      {canDisconnect && !confirmRevoke ? (
        <div className="ext-notif-repair__actions">
          <button
            type="button"
            className="ext-notif-btn ext-notif-btn--ghost"
            disabled={mutationLocked}
            onClick={() => setConfirmRevoke(true)}
          >
            Disconnect group
          </button>
        </div>
      ) : null}

      {canDisconnect && confirmRevoke ? (
        <div className="ext-notif-notice ext-notif-notice--warning" role="group" aria-label="Confirm disconnect class Zalo group">
          <p className="ext-notif-muted" style={{ marginBottom: '0.5rem' }}>
            Disconnect this class&apos;s Zalo group? Future assignments will stop posting to this group until re-linked.
          </p>
          <div className="ext-notif-repair__actions">
            <button type="button" className="ext-notif-btn ext-notif-btn--ghost" disabled={mutationLocked} onClick={() => setConfirmRevoke(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--secondary"
              disabled={mutationLocked}
              onClick={async () => {
                if (await onRevoke()) setConfirmRevoke(false);
              }}
            >
              Confirm disconnect
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ClassDefaultPrefsSection({
  preference,
  saving,
  emailFallbackConfigured,
  automatedRemindersConfigured,
  onChange,
  onSave,
}: {
  readonly preference: NotificationPreference;
  readonly saving: boolean;
  readonly emailFallbackConfigured: boolean;
  readonly automatedRemindersConfigured: boolean;
  readonly onChange: (next: NotificationPreference) => void;
  readonly onSave: () => Promise<void>;
}) {
  const modeId = useId();
  const isEnabledMode = preference.deliveryMode !== 'none';

  return (
    <div className="ext-notif-preview__box" data-testid="class-zalo-default-prefs">
      <strong>Default Homework Notification Plan</strong>
      <p className="ext-notif-muted">
        Preselected automatically whenever you assign homework to this class (still editable per assignment).
      </p>

      <div className="ext-notif-field">
        <label htmlFor={modeId} className="ext-notif-label">Default delivery mode</label>
        <select
          id={modeId}
          className="ext-notif-input"
          value={preference.deliveryMode}
          disabled={saving}
          onChange={(e) => onChange({ ...preference, deliveryMode: e.target.value as ExternalDeliveryMode })}
        >
          {DELIVERY_MODES.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>

      {isEnabledMode ? (
        <div className="ext-notif-options">
          <label className="ext-notif-check-row">
            <input
              type="checkbox"
              checked={preference.sendOnAssignment}
              disabled={saving}
              onChange={(e) => onChange({ ...preference, sendOnAssignment: e.currentTarget.checked })}
            />
            <span>Send notification when homework is assigned</span>
          </label>
          <label
            className={`ext-notif-check-row${!automatedRemindersConfigured ? ' is-disabled' : ''}`}
            title={!automatedRemindersConfigured ? 'Automated 24-hour reminders are not enabled in this environment yet.' : undefined}
          >
            <input
              type="checkbox"
              checked={automatedRemindersConfigured && preference.send24hReminder}
              disabled={saving || !automatedRemindersConfigured}
              onChange={(e) => onChange({ ...preference, send24hReminder: e.currentTarget.checked })}
            />
            <span>
              {automatedRemindersConfigured
                ? 'Send 24-hour pre-deadline reminder'
                : 'Send 24-hour pre-deadline reminder (not enabled yet)'}
            </span>
          </label>
          <label
            className={`ext-notif-check-row${!emailFallbackConfigured ? ' is-disabled' : ''}`}
            title={!emailFallbackConfigured ? 'Email fallback delivery is not configured in production yet.' : undefined}
          >
            <input
              type="checkbox"
              checked={emailFallbackConfigured && preference.emailFallbackEnabled}
              disabled={saving || !emailFallbackConfigured}
              onChange={(e) => onChange({ ...preference, emailFallbackEnabled: e.currentTarget.checked })}
            />
            <span>
              {emailFallbackConfigured
                ? 'Use verified email fallback for individual delivery'
                : 'Email fallback unavailable (not configured)'}
            </span>
          </label>
        </div>
      ) : null}

      <div className="ext-notif-repair__actions">
        <button type="button" className="ext-notif-btn ext-notif-btn--secondary" disabled={saving} onClick={() => void onSave()}>
          {saving ? 'Saving defaults...' : 'Save class defaults'}
        </button>
      </div>
    </div>
  );
}

function ClassExternalNotificationSettingsInner({
  classId,
  className,
  teacherId,
}: ClassExternalNotificationSettingsProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.classes, { trackPageView: false });
  const state = useClassExternalSettings(classId, teacherId);
  const [savingConn, setSavingConn] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const handleGroupLinked = (connection: GroupConnection) => {
    state.setConnection(connection);
  };

  const handleRevokeConnection = async () => {
    setSavingConn(true);
    trackAction('classExternalNotificationRevokeConnection', { classId });
    try {
      const res = await externalNotificationClient.disconnectConnection({
        targetKind: 'class',
        entityId: classId,
        ...(state.connection?.teacherBotConnectionId
          ? { teacherBotConnectionId: state.connection.teacherBotConnectionId }
          : {}),
        status: 'revoked',
      });
      if (!res.ok) {
        toast.error(res.error || 'Could not disconnect class Zalo group.');
        return false;
      }
      state.setConnection(res.connection as GroupConnection);
      toast.success(`Disconnected Zalo group for ${className}.`);
      return true;
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'Could not disconnect class Zalo group.');
      return false;
    } finally {
      setSavingConn(false);
    }
  };

  const handleSaveDefaults = async () => {
    setSavingPrefs(true);
    trackAction('classExternalNotificationSaveDefaults', { classId, deliveryMode: state.preference.deliveryMode });
    try {
      const res = await externalNotificationClient.saveTeacherPreference({
        teacherId,
        entityKind: 'class',
        entityId: classId,
        preference: {
          ...state.preference,
          ...(state.automatedRemindersConfigured ? {} : { send24hReminder: false }),
          ...(state.emailFallbackConfigured ? {} : { emailFallbackEnabled: false }),
        },
      });
      if (!res.ok) {
        toast.error(res.error || 'Could not save default notification preferences.');
        return;
      }
      state.setPreference(res.preference);
      toast.success(`Saved default notification settings for ${className}.`);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'Could not save default notification preferences.');
    } finally {
      setSavingPrefs(false);
    }
  };

  return (
    <section
      className="ext-notif-panel"
      aria-label="Class Zalo notification settings"
      data-testid="class-external-notification-settings"
    >
      <div className="ext-notif-panel__header">
        <h3 className="ext-notif-panel__title">Zalo Notifications</h3>
      </div>

      {state.loading ? (
        <p role="status" className="ext-notif-muted">Loading class Zalo settings...</p>
      ) : state.loadError ? (
        <div role="alert" className="ext-notif-notice ext-notif-notice--warning">
          <div className="ext-notif-readiness__error-row">
            <span>{state.loadError}</span>
            <button type="button" className="ext-notif-btn ext-notif-btn--ghost" onClick={state.reload}>Retry</button>
          </div>
        </div>
      ) : (
        <>
          <ClassZaloConnectionSection
            classId={classId}
            className={className}
            connection={state.connection}
            saving={savingConn}
            onLinked={handleGroupLinked}
            onRevoke={handleRevokeConnection}
          />
          <ClassDefaultPrefsSection
            preference={state.preference}
            saving={savingPrefs}
            emailFallbackConfigured={state.emailFallbackConfigured}
            automatedRemindersConfigured={state.automatedRemindersConfigured}
            onChange={state.setPreference}
            onSave={handleSaveDefaults}
          />
        </>
      )}
    </section>
  );
}

export function ClassExternalNotificationSettings(props: ClassExternalNotificationSettingsProps) {
  if (!externalNotificationClient.isEnabled() || !props.classId || !props.teacherId) return null;
  return <ClassExternalNotificationSettingsInner {...props} />;
}
