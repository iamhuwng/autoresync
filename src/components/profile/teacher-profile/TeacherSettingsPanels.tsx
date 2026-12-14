import { useEffect, useState } from 'react';
import { ExternalAudioStorage } from '@/components/external-audio/ExternalAudioStorage';
import { ExternalConnectionManagePanel } from '@/components/notifications/external';
import { TeacherConfirmDialog } from '@/components/teacher-ui/TeacherConfirmDialog';
import TestTypePreferenceModal from '@/components/modern/TestTypePreferenceModal';
import { isTeacherMaterialsTestTypeBlocksEnabled } from '@/config/readingV2FeatureFlags';
import { useMaterialsTestTypes } from '@/pages/teacher-materials/useMaterialsTestTypes';
import { externalNotificationClient } from '@/services/externalNotifications';
import type { UserProfile } from '@/types/user.types';
import { toast } from '@/components/modern/ToastNotification';
import {
  resolveNotificationPreferences,
  TEACHER_ALERT_PREFERENCES_SECTION_ID,
} from './teacherProfileHelpers';

type NotificationPreferences = NonNullable<
  NonNullable<UserProfile['preferences']>['notifications']
>;

interface TeacherSettingsPanelsProps {
  profile: UserProfile;
  userId?: string;
  userRole: 'teacher' | 'super_admin';
  audioOrigin: string | null;
  getAudioIdToken: () => Promise<string>;
  trackAction: (action: string, metadata?: Record<string, unknown>) => void;
  onSaveAlertPreferences: (preferences: NotificationPreferences) => Promise<void>;
  hasPendingDeletion: boolean;
  daysRemaining: number | null;
  deletionProcessing: boolean;
  onRequestDeletion: () => Promise<boolean>;
  onCancelDeletion: () => Promise<void>;
}

const ALERT_PREFERENCE_ROWS = [
  {
    key: 'emailResults' as const,
    label: 'Assessment & result email alerts',
    detail:
      'Receive email alerts when student test results and submissions are recorded.',
  },
  {
    key: 'weeklyReport' as const,
    label: 'Weekly summary report',
    detail: 'Receive a weekly summary of class progress and activity.',
  },
  {
    key: 'teacherAlerts' as const,
    label: 'Workspace alerts',
    detail:
      'Receive immediate alerts for student requests and time-sensitive updates.',
  },
];

export function TeacherSettingsPanels({
  profile,
  userId,
  userRole,
  audioOrigin,
  getAudioIdToken,
  trackAction,
  onSaveAlertPreferences,
  hasPendingDeletion,
  daysRemaining,
  deletionProcessing,
  onRequestDeletion,
  onCancelDeletion,
}: TeacherSettingsPanelsProps) {
  const [alerts, setAlerts] = useState(() =>
    resolveNotificationPreferences(profile),
  );
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const emailResults = profile.preferences?.notifications?.emailResults;
  const weeklyReport = profile.preferences?.notifications?.weeklyReport;
  const teacherAlerts = profile.preferences?.notifications?.teacherAlerts;

  useEffect(() => {
    if (savingAlerts) return;
    setAlerts({
      emailResults: emailResults ?? true,
      weeklyReport: weeklyReport ?? true,
      teacherAlerts: teacherAlerts ?? true,
    });
  }, [emailResults, weeklyReport, teacherAlerts, savingAlerts]);

  const materials = useMaterialsTestTypes({
    teacherId: userId,
    role: userRole,
    liveConfigEnabled: isTeacherMaterialsTestTypeBlocksEnabled(),
    trackAction,
  });

  const handleToggleAlert = async (key: keyof typeof alerts) => {
    const previous = alerts;
    const next = { ...previous, [key]: !previous[key] };
    setAlerts(next);
    setSavingAlerts(true);
    try {
      await onSaveAlertPreferences(next);
      toast.success('Alert preferences saved.');
    } catch {
      setAlerts(previous);
      toast.error('Could not save alert preferences. Please try again.');
    } finally {
      setSavingAlerts(false);
    }
  };

  const displayedPinIds =
    materials.pinnedTestTypeIds && materials.pinnedTestTypeIds.length > 0
      ? materials.pinnedTestTypeIds
      : materials.testTypeConfigs.slice(0, 4).map((item) => item.testTypeId);

  const showZaloPanel = externalNotificationClient.isEnabled();

  return (
    <div className="teacher-settings-panels">
      {userId && audioOrigin && (
        <section
          className="teacher-profile-panel"
          id="external-audio"
          aria-labelledby="teacher-settings-audio-heading"
        >
          <div className="teacher-profile-panel-head">
            <h2 id="teacher-settings-audio-heading">External audio storage</h2>
          </div>
          <ExternalAudioStorage
            key={userId}
            origin={audioOrigin}
            getIdToken={getAudioIdToken}
            track={trackAction}
            collapsible={false}
            defaultOpen
          />
        </section>
      )}

      <section
        className="teacher-profile-panel"
        id={TEACHER_ALERT_PREFERENCES_SECTION_ID}
        tabIndex={-1}
        aria-labelledby="teacher-settings-alerts-heading"
      >
        <div className="teacher-profile-panel-head">
          <h2 id="teacher-settings-alerts-heading">Personal alert preferences</h2>
        </div>
        <div className="teacher-toggle-list">
          {ALERT_PREFERENCE_ROWS.map((item) => (
            <label className="teacher-toggle-row" key={item.key}>
              <span className="teacher-toggle-copy">
                <span className="teacher-toggle-title">{item.label}</span>
                <span className="teacher-toggle-detail">{item.detail}</span>
              </span>
              <input
                type="checkbox"
                className="teacher-toggle-switch"
                checked={alerts[item.key]}
                disabled={savingAlerts}
                onChange={() => void handleToggleAlert(item.key)}
              />
            </label>
          ))}
        </div>
      </section>

      {userId && (
        <section
          className="teacher-profile-panel"
          aria-labelledby="teacher-settings-pins-heading"
        >
          <div className="teacher-profile-panel-head">
            <h2 id="teacher-settings-pins-heading">Pinned Test Types</h2>
            <button
              type="button"
              className="teacher-profile-btn teacher-profile-btn--compact"
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true });
                materials.openPreferences();
              }}
            >
              Edit pinned Test Types
            </button>
          </div>
          <div
            className="teacher-profile-chips"
            aria-label="Currently pinned Test Types"
          >
            {displayedPinIds.map((id) => {
              const label =
                materials.testTypeConfigs.find((item) => item.testTypeId === id)
                  ?.label || id;
              return (
                <span className="teacher-profile-chip" key={id}>
                  {label}
                </span>
              );
            })}
          </div>
          <TestTypePreferenceModal
            opened={materials.preferencesOpen}
            testTypes={materials.testTypeConfigs}
            pinnedTestTypeIds={materials.pinnedTestTypeIds}
            waitingForPins={!materials.pinsReady}
            pinReadFailed={materials.pinReadFailed}
            onCancel={materials.cancelPreferences}
            onSave={materials.savePreferences}
          />
        </section>
      )}

      {showZaloPanel && (
        <section
          className="teacher-profile-panel teacher-profile-panel--embedded"
          aria-label="External notification connections"
        >
          <ExternalConnectionManagePanel mode={userRole} />
        </section>
      )}

      <section
        className="teacher-profile-danger"
        aria-label="Account deletion"
      >
        <div className="teacher-profile-danger-copy">
          <h3>
            {hasPendingDeletion
              ? 'Account deletion scheduled'
              : 'Delete teacher account'}
          </h3>
          <p>
            {hasPendingDeletion
              ? daysRemaining !== null
                ? `${daysRemaining} days remaining`
                : 'Pending removal'
              : '30-day grace period before permanent removal. You can cancel any time during the grace window.'}
          </p>
        </div>
        {hasPendingDeletion ? (
          <button
            type="button"
            className="teacher-profile-btn"
            disabled={deletionProcessing}
            onClick={() => void onCancelDeletion()}
          >
            Cancel deletion
          </button>
        ) : (
          <button
            type="button"
            className="teacher-profile-btn teacher-profile-btn--danger"
            disabled={deletionProcessing}
            onClick={() => setConfirmDelete(true)}
          >
            Delete account
          </button>
        )}

        <TeacherConfirmDialog
          open={confirmDelete}
          title="Schedule account deletion?"
          message="Your account will be scheduled for permanent removal after a 30-day grace period. You can cancel any time during this window."
          confirmLabel="Schedule deletion"
          cancelLabel="Keep account"
          tone="danger"
          busy={deletionProcessing}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={async () => {
            const ok = await onRequestDeletion();
            if (ok) {
              setConfirmDelete(false);
            }
          }}
        />
      </section>
    </div>
  );
}
