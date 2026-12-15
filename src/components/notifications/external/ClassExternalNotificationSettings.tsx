import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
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

function useClassExternalSettings(classId: string, teacherId: string, defaultClassName: string) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connection, setConnection] = useState<GroupConnection | null>(null);
  const [destinationId, setDestinationId] = useState('');
  const [displayName, setDisplayName] = useState(defaultClassName);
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
      setDestinationId(nextConn?.destinationId ?? '');
      setDisplayName(nextConn?.displayName ?? defaultClassName);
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
  }, [classId, teacherId, defaultClassName]);

  useEffect(() => {
    void load();
    return () => { reqIdRef.current += 1; };
  }, [load]);

  return {
    loading,
    loadError,
    connection,
    setConnection,
    destinationId,
    setDestinationId,
    displayName,
    setDisplayName,
    preference,
    setPreference,
    emailFallbackConfigured,
    automatedRemindersConfigured,
    reload: () => void load(),
  };
}

function SettingsSwitchRow({
  label,
  description,
  checked,
  disabled,
  title,
  onChange,
}: {
  readonly label: string;
  readonly description?: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly title?: string;
  readonly onChange: (checked: boolean) => void;
}) {
  const inputId = useId();
  const descId = useId();

  return (
    <label
      htmlFor={inputId}
      className={`ext-notif-switch-row${disabled ? ' is-disabled' : ''}`}
      title={title}
    >
      <span className="ext-notif-switch-row__copy">
        <span className="ext-notif-switch-row__label">{label}</span>
        {description ? (
          <span id={descId} className="ext-notif-switch-row__desc">
            {description}
          </span>
        ) : null}
      </span>
      <span className="ext-notif-switch">
        <input
          id={inputId}
          type="checkbox"
          role="switch"
          className="ext-notif-switch__input"
          checked={checked}
          disabled={disabled}
          aria-describedby={description ? descId : undefined}
          onChange={(e) => onChange(e.currentTarget.checked)}
        />
        <span className="ext-notif-switch__track" aria-hidden="true">
          <span className="ext-notif-switch__thumb" />
        </span>
      </span>
    </label>
  );
}

function ClassZaloConnectionSection({
  className,
  connection,
  destinationId,
  displayName,
  saving,
  onDestinationChange,
  onDisplayNameChange,
  onSave,
  onRevoke,
}: {
  readonly className: string;
  readonly connection: GroupConnection | null;
  readonly destinationId: string;
  readonly displayName: string;
  readonly saving: boolean;
  readonly onDestinationChange: (value: string) => void;
  readonly onDisplayNameChange: (value: string) => void;
  readonly onSave: () => Promise<void>;
  readonly onRevoke: () => Promise<boolean>;
}) {
  const destInputId = useId();
  const labelInputId = useId();
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const status = connection
    ? isConnectionExpired(connection, Date.now()) ? 'expired' : connection.status
    : 'unlinked';
  const canDisconnect = status !== 'unlinked' && status !== 'revoked';

  return (
    <div className="ext-notif-cs__group" data-testid="class-zalo-connection-settings">
      <div className="ext-notif-cs__group-head">
        <div className="ext-notif-cs__group-titles">
          <h4 className="ext-notif-cs__subheading">Class Zalo Group Connection</h4>
          <span className="ext-notif-cs__meta">
            Reused across future homework for <strong>{className}</strong>
            {connection?.verifiedAt && status === 'verified'
              ? ` · Verified ${formatDeliveryTimestamp(connection.verifiedAt)}`
              : ''}
          </span>
        </div>
        <span
          className={`ext-notif-pill ext-notif-pill--${status} ext-notif-badge--dot`}
          data-testid="class-zalo-status-pill"
        >
          <span className="ext-notif-badge__dot" aria-hidden="true" />
          <span>{getConnectionStatusLabel(status)}</span>
        </span>
      </div>

      <div className="ext-notif-cs__field-grid">
        <div className="ext-notif-cs__field">
          <div className="ext-notif-cs__field-head">
            <span className="ext-notif-cs__label-wrap">
              <label htmlFor={destInputId} className="ext-notif-cs__label">
                Zalo group chat ID
              </label>
              <span className="ext-notif-cs__required" aria-hidden="true">*</span>
            </span>
          </div>
          <input
            id={destInputId}
            type="text"
            className="ext-notif-cs__input"
            placeholder="e.g. zgr-..."
            value={destinationId}
            onChange={(e) => onDestinationChange(e.target.value)}
            disabled={saving}
            aria-required="true"
          />
        </div>

        <div className="ext-notif-cs__field">
          <div className="ext-notif-cs__field-head">
            <label htmlFor={labelInputId} className="ext-notif-cs__label">Group label</label>
            <span className="ext-notif-cs__optional">Optional</span>
          </div>
          <input
            id={labelInputId}
            type="text"
            className="ext-notif-cs__input"
            placeholder="e.g. Class 10A Zalo"
            value={displayName}
            onChange={(e) => onDisplayNameChange(e.target.value)}
            disabled={saving}
          />
        </div>
      </div>

      <div className="ext-notif-cs__actions">
        {canDisconnect && !confirmRevoke ? (
          <button
            type="button"
            className="ext-notif-btn ext-notif-btn--ghost ext-notif-cs__danger-ghost"
            disabled={saving}
            onClick={() => setConfirmRevoke(true)}
          >
            Disconnect group
          </button>
        ) : null}
        <button
          type="button"
          className="ext-notif-btn ext-notif-btn--primary"
          disabled={saving}
          onClick={() => void onSave()}
        >
          {saving ? 'Saving...' : 'Save Zalo group'}
        </button>
      </div>

      {canDisconnect && confirmRevoke ? (
        <div
          className="ext-notif-notice ext-notif-notice--warning ext-notif-cs__confirm"
          role="group"
          aria-label="Confirm disconnect class Zalo group"
        >
          <p className="ext-notif-cs__confirm-copy">
            Disconnect this class&apos;s Zalo group? Future assignments will stop posting to this group until re-linked.
          </p>
          <div className="ext-notif-cs__actions">
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--ghost"
              disabled={saving}
              onClick={() => setConfirmRevoke(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--secondary"
              disabled={saving}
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
  const modeLabelId = useId();
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isEnabledMode = preference.deliveryMode !== 'none';

  const handleModeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (saving) return;
    const currentIndex = DELIVERY_MODES.findIndex((opt) => opt.value === preference.deliveryMode);
    let nextIndex = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1 + DELIVERY_MODES.length) % DELIVERY_MODES.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + DELIVERY_MODES.length) % DELIVERY_MODES.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = DELIVERY_MODES.length - 1;
    }
    if (nextIndex < 0) return;
    event.preventDefault();
    onChange({ ...preference, deliveryMode: DELIVERY_MODES[nextIndex].value });
    radioRefs.current[nextIndex]?.focus();
  };

  return (
    <div className="ext-notif-cs__group" data-testid="class-zalo-default-prefs">
      <div className="ext-notif-cs__group-head">
        <div className="ext-notif-cs__group-titles">
          <h4 className="ext-notif-cs__subheading">Default Homework Notification Plan</h4>
          <span className="ext-notif-cs__meta">Editable per assignment</span>
        </div>
      </div>

      <div className="ext-notif-cs__field">
        <div className="ext-notif-cs__field-head">
          <span id={modeLabelId} className="ext-notif-cs__label">Default delivery mode</span>
        </div>
        <div
          className="ext-notif-seg-ctrl"
          role="radiogroup"
          aria-labelledby={modeLabelId}
          aria-disabled={saving || undefined}
          onKeyDown={handleModeKeyDown}
        >
          {DELIVERY_MODES.map((opt, index) => {
            const active = preference.deliveryMode === opt.value;
            return (
              <button
                key={opt.value}
                ref={(el) => {
                  radioRefs.current[index] = el;
                }}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                disabled={saving}
                className={`ext-notif-seg-ctrl__opt${active ? ' is-active' : ''}`}
                onClick={() => onChange({ ...preference, deliveryMode: opt.value })}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {isEnabledMode ? (
        <div className="ext-notif-switch-list">
          <SettingsSwitchRow
            label="Send notification when homework is assigned"
            checked={preference.sendOnAssignment}
            disabled={saving}
            onChange={(checked) => onChange({ ...preference, sendOnAssignment: checked })}
          />
          <SettingsSwitchRow
            label={
              automatedRemindersConfigured
                ? 'Send 24-hour pre-deadline reminder'
                : 'Send 24-hour pre-deadline reminder (not enabled yet)'
            }
            description={
              automatedRemindersConfigured
                ? undefined
                : 'Automated 24-hour reminders are not enabled in this environment yet.'
            }
            title={
              !automatedRemindersConfigured
                ? 'Automated 24-hour reminders are not enabled in this environment yet.'
                : undefined
            }
            checked={automatedRemindersConfigured && preference.send24hReminder}
            disabled={saving || !automatedRemindersConfigured}
            onChange={(checked) => onChange({ ...preference, send24hReminder: checked })}
          />
          <SettingsSwitchRow
            label={
              emailFallbackConfigured
                ? 'Use verified email fallback for individual delivery'
                : 'Email fallback unavailable (not configured)'
            }
            description={
              emailFallbackConfigured
                ? undefined
                : 'Email fallback delivery is not configured in production yet.'
            }
            title={
              !emailFallbackConfigured
                ? 'Email fallback delivery is not configured in production yet.'
                : undefined
            }
            checked={emailFallbackConfigured && preference.emailFallbackEnabled}
            disabled={saving || !emailFallbackConfigured}
            onChange={(checked) => onChange({ ...preference, emailFallbackEnabled: checked })}
          />
        </div>
      ) : null}

      <div className="ext-notif-cs__actions">
        <button
          type="button"
          className="ext-notif-btn ext-notif-btn--secondary"
          disabled={saving}
          onClick={() => void onSave()}
        >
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
  const state = useClassExternalSettings(classId, teacherId, className);
  const [savingConn, setSavingConn] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const handleSaveConnection = async () => {
    const trimmedDest = state.destinationId.trim();
    if (!trimmedDest) {
      toast.error('Enter the Zalo group chat ID before saving.');
      return;
    }
    setSavingConn(true);
    trackAction('classExternalNotificationSaveConnection', { classId });
    try {
      const res = await externalNotificationClient.upsertConnection({
        targetKind: 'class',
        entityId: classId,
        destinationId: trimmedDest,
        displayName: state.displayName.trim() || className,
        status: 'verified',
      });
      if (!res.ok) {
        toast.error(res.error || 'Could not save class Zalo group connection.');
        return;
      }
      state.setConnection(res.connection as GroupConnection);
      toast.success(`Saved Zalo group connection for ${className}.`);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'Could not save class Zalo group connection.');
    } finally {
      setSavingConn(false);
    }
  };

  const handleRevokeConnection = async () => {
    setSavingConn(true);
    trackAction('classExternalNotificationRevokeConnection', { classId });
    try {
      const res = await externalNotificationClient.upsertConnection({
        targetKind: 'class',
        entityId: classId,
        destinationId: state.connection?.destinationId || '',
        displayName: state.connection?.displayName || className,
        status: 'revoked',
      });
      if (!res.ok) {
        toast.error(res.error || 'Could not disconnect class Zalo group.');
        return false;
      }
      state.setConnection(res.connection as GroupConnection);
      state.setDestinationId('');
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
      className="ext-notif-class-settings"
      aria-label="Class Zalo notification settings"
      data-testid="class-external-notification-settings"
    >
      <div className="ext-notif-cs__header">
        <h3 className="ext-notif-cs__title">Zalo Notifications</h3>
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
        <div className="ext-notif-cs__body">
          <ClassZaloConnectionSection
            className={className}
            connection={state.connection}
            destinationId={state.destinationId}
            displayName={state.displayName}
            saving={savingConn}
            onDestinationChange={state.setDestinationId}
            onDisplayNameChange={state.setDisplayName}
            onSave={handleSaveConnection}
            onRevoke={handleRevokeConnection}
          />
          <hr className="ext-notif-cs__divider" />
          <ClassDefaultPrefsSection
            preference={state.preference}
            saving={savingPrefs}
            emailFallbackConfigured={state.emailFallbackConfigured}
            automatedRemindersConfigured={state.automatedRemindersConfigured}
            onChange={state.setPreference}
            onSave={handleSaveDefaults}
          />
        </div>
      )}
    </section>
  );
}

export function ClassExternalNotificationSettings(props: ClassExternalNotificationSettingsProps) {
  if (!externalNotificationClient.isEnabled() || !props.classId || !props.teacherId) return null;
  return <ClassExternalNotificationSettingsInner {...props} />;
}
