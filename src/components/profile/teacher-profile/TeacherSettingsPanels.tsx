import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IconAlertTriangle,
  IconBell,
  IconChevronRight,
  IconCloud,
  IconMessageCircle,
  IconPin,
  IconTrash,
} from '@tabler/icons-react';
import { NativeDialog } from '@/components/assignment/NativeDialog';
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
  TEACHER_EXTERNAL_AUDIO_SECTION_ID,
  type TeacherSettingsModalRequest,
} from './teacherProfileHelpers';

type NotificationPreferences = NonNullable<
  NonNullable<UserProfile['preferences']>['notifications']
>;

type ActiveSettingsModal =
  | 'external-audio'
  | 'alerts'
  | 'zalo'
  | 'deletion-status'
  | null;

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
  requestedModal?: TeacherSettingsModalRequest | null;
  onConsumeModalRequest?: (token: number) => void;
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
  requestedModal = null,
  onConsumeModalRequest,
}: TeacherSettingsPanelsProps) {
  const [alerts, setAlerts] = useState(() =>
    resolveNotificationPreferences(profile),
  );
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [audioBusy, setAudioBusy] = useState(false);
  const [activeModal, setActiveModal] = useState<ActiveSettingsModal>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const audioRowRef = useRef<HTMLButtonElement | null>(null);
  const alertsRowRef = useRef<HTMLButtonElement | null>(null);
  const zaloRowRef = useRef<HTMLButtonElement | null>(null);
  const pinsRowRef = useRef<HTMLButtonElement | null>(null);
  const deletionRowRef = useRef<HTMLButtonElement | null>(null);
  const lastInvokerRef = useRef<HTMLButtonElement | null>(null);
  const lastConsumedTokenRef = useRef<number | null>(null);
  const externalAudioTrackedOpenRef = useRef(false);
  const wasAnyModalOpenRef = useRef(false);

  const hasAudio = Boolean(userId && audioOrigin);
  const showZaloPanel = externalNotificationClient.isEnabled();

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

  const openModal = useCallback(
    (
      modal: Exclude<ActiveSettingsModal, null>,
      invoker: HTMLButtonElement | null,
    ) => {
      if (modal === 'external-audio' && !hasAudio) return;
      if (modal === 'zalo' && !showZaloPanel) return;

      setConfirmDelete(false);
      if (materials.preferencesOpen) {
        materials.cancelPreferences();
      }

      if (
        modal !== 'external-audio' &&
        externalAudioTrackedOpenRef.current
      ) {
        externalAudioTrackedOpenRef.current = false;
        trackAction('externalAudioClose');
      }

      lastInvokerRef.current = invoker;
      setActiveModal(modal);

      if (
        modal === 'external-audio' &&
        !externalAudioTrackedOpenRef.current
      ) {
        externalAudioTrackedOpenRef.current = true;
        trackAction('externalAudioOpen');
      }
    },
    [hasAudio, materials, showZaloPanel, trackAction],
  );

  const closeActiveModal = useCallback(() => {
    if (externalAudioTrackedOpenRef.current) {
      externalAudioTrackedOpenRef.current = false;
      trackAction('externalAudioClose');
    }
    setActiveModal(null);
  }, [trackAction]);

  useEffect(
    () => () => {
      if (externalAudioTrackedOpenRef.current) {
        externalAudioTrackedOpenRef.current = false;
        trackAction('externalAudioClose');
      }
    },
    [trackAction],
  );

  useEffect(() => {
    if (!requestedModal) return;
    if (lastConsumedTokenRef.current === requestedModal.token) return;
    lastConsumedTokenRef.current = requestedModal.token;

    if (requestedModal.modal === 'external-audio') {
      if (hasAudio) {
        openModal('external-audio', audioRowRef.current);
      }
    } else if (requestedModal.modal === 'alerts') {
      openModal('alerts', alertsRowRef.current);
    }

    onConsumeModalRequest?.(requestedModal.token);
  }, [hasAudio, onConsumeModalRequest, openModal, requestedModal]);

  useEffect(() => {
    if (activeModal === 'deletion-status' && !hasPendingDeletion) {
      setActiveModal(null);
    }
  }, [activeModal, hasPendingDeletion]);

  const isAnyModalOpen =
    activeModal !== null || confirmDelete || materials.preferencesOpen;

  useEffect(() => {
    if (wasAnyModalOpenRef.current && !isAnyModalOpen) {
      const target = lastInvokerRef.current;
      lastInvokerRef.current = null;
      if (target && target.isConnected) {
        target.focus({ preventScroll: true });
      }
    }
    wasAnyModalOpenRef.current = isAnyModalOpen;
  }, [isAnyModalOpen]);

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

  const enabledAlertCount = ALERT_PREFERENCE_ROWS.filter(
    (item) => alerts[item.key],
  ).length;

  const displayedPinIds =
    materials.pinnedTestTypeIds && materials.pinnedTestTypeIds.length > 0
      ? materials.pinnedTestTypeIds
      : materials.testTypeConfigs.slice(0, 4).map((item) => item.testTypeId);

  const deletionCountdownLabel =
    daysRemaining !== null ? `${daysRemaining} days remaining` : 'Pending removal';

  return (
    <div className="teacher-settings-panels">
      <section
        className="teacher-profile-panel teacher-settings-menu-panel"
        aria-label="Settings options"
      >
        <ul className="teacher-settings-menu" role="list">
          {hasAudio && (
            <li className="teacher-settings-menu-item">
              <button
                ref={audioRowRef}
                id={TEACHER_EXTERNAL_AUDIO_SECTION_ID}
                type="button"
                className="teacher-settings-menu-row"
                aria-haspopup="dialog"
                onClick={() => openModal('external-audio', audioRowRef.current)}
              >
                <span
                  className="teacher-settings-menu-icon teacher-settings-menu-icon--sage"
                  aria-hidden="true"
                >
                  <IconCloud size={18} stroke={1.8} />
                </span>
                <span className="teacher-settings-menu-copy">
                  <span className="teacher-settings-menu-title-row">
                    <span className="teacher-settings-menu-title">
                      External audio storage
                    </span>
                    <span className="teacher-profile-pill teacher-profile-pill--muted">
                      B2
                    </span>
                  </span>
                  <span className="teacher-settings-menu-summary">
                    Backblaze B2 audio buckets
                  </span>
                </span>
                <span className="teacher-settings-menu-chevron" aria-hidden="true">
                  <IconChevronRight size={17} stroke={1.8} />
                </span>
              </button>
            </li>
          )}

          <li className="teacher-settings-menu-item">
            <button
              ref={alertsRowRef}
              id={TEACHER_ALERT_PREFERENCES_SECTION_ID}
              type="button"
              className="teacher-settings-menu-row"
              aria-haspopup="dialog"
              onClick={() => openModal('alerts', alertsRowRef.current)}
            >
              <span
                className="teacher-settings-menu-icon teacher-settings-menu-icon--sage"
                aria-hidden="true"
              >
                <IconBell size={18} stroke={1.8} />
              </span>
              <span className="teacher-settings-menu-copy">
                <span className="teacher-settings-menu-title-row">
                  <span className="teacher-settings-menu-title">
                    Notification &amp; alert preferences
                  </span>
                </span>
                <span className="teacher-settings-menu-summary teacher-profile-tnum">
                  {enabledAlertCount} of {ALERT_PREFERENCE_ROWS.length} enabled
                </span>
              </span>
              <span className="teacher-settings-menu-chevron" aria-hidden="true">
                <IconChevronRight size={17} stroke={1.8} />
              </span>
            </button>
          </li>

          {showZaloPanel && (
            <li className="teacher-settings-menu-item">
              <button
                ref={zaloRowRef}
                type="button"
                className="teacher-settings-menu-row"
                aria-haspopup="dialog"
                onClick={() => openModal('zalo', zaloRowRef.current)}
              >
                <span
                  className="teacher-settings-menu-icon teacher-settings-menu-icon--warm"
                  aria-hidden="true"
                >
                  <IconMessageCircle size={18} stroke={1.8} />
                </span>
                <span className="teacher-settings-menu-copy">
                  <span className="teacher-settings-menu-title-row">
                    <span className="teacher-settings-menu-title">
                      Zalo &amp; external notifications
                    </span>
                  </span>
                  <span className="teacher-settings-menu-summary">
                    {userRole === 'super_admin'
                      ? 'External connection governance'
                      : 'Class & saved group connections'}
                  </span>
                </span>
                <span className="teacher-settings-menu-chevron" aria-hidden="true">
                  <IconChevronRight size={17} stroke={1.8} />
                </span>
              </button>
            </li>
          )}

          {userId && (
            <li className="teacher-settings-menu-item">
              <button
                ref={pinsRowRef}
                type="button"
                className="teacher-settings-menu-row"
                aria-haspopup="dialog"
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  lastInvokerRef.current = pinsRowRef.current;
                  materials.openPreferences();
                }}
              >
                <span
                  className="teacher-settings-menu-icon teacher-settings-menu-icon--sage"
                  aria-hidden="true"
                >
                  <IconPin size={18} stroke={1.8} />
                </span>
                <span className="teacher-settings-menu-copy">
                  <span className="teacher-settings-menu-title-row">
                    <span className="teacher-settings-menu-title">
                      Pinned Test Types
                    </span>
                    <span className="teacher-profile-pill teacher-profile-pill--muted teacher-profile-tnum">
                      {displayedPinIds.length} pinned
                    </span>
                  </span>
                  <span
                    className="teacher-settings-menu-chips"
                    aria-label="Currently pinned Test Types"
                  >
                    {displayedPinIds.map((id) => {
                      const label =
                        materials.testTypeConfigs.find(
                          (item) => item.testTypeId === id,
                        )?.label || id;
                      return (
                        <span className="teacher-settings-menu-chip" key={id}>
                          {label}
                        </span>
                      );
                    })}
                  </span>
                </span>
                <span className="teacher-settings-menu-chevron" aria-hidden="true">
                  <IconChevronRight size={17} stroke={1.8} />
                </span>
              </button>
            </li>
          )}

          <li className="teacher-settings-menu-item teacher-settings-menu-item--danger">
            <button
              ref={deletionRowRef}
              type="button"
              className="teacher-settings-menu-row teacher-settings-menu-row--danger"
              aria-haspopup="dialog"
              disabled={deletionProcessing}
              onClick={() => {
                if (hasPendingDeletion) {
                  openModal('deletion-status', deletionRowRef.current);
                } else {
                  lastInvokerRef.current = deletionRowRef.current;
                  setConfirmDelete(true);
                }
              }}
            >
              <span
                className="teacher-settings-menu-icon teacher-settings-menu-icon--danger"
                aria-hidden="true"
              >
                {hasPendingDeletion ? (
                  <IconAlertTriangle size={18} stroke={1.8} />
                ) : (
                  <IconTrash size={18} stroke={1.8} />
                )}
              </span>
              <span className="teacher-settings-menu-copy">
                <span className="teacher-settings-menu-title-row">
                  <span className="teacher-settings-menu-title">
                    {hasPendingDeletion
                      ? 'Account deletion scheduled'
                      : 'Delete account'}
                  </span>
                  {hasPendingDeletion && (
                    <span className="teacher-profile-pill teacher-profile-pill--danger teacher-profile-tnum">
                      {deletionCountdownLabel}
                    </span>
                  )}
                </span>
                <span className="teacher-settings-menu-summary">
                  {hasPendingDeletion
                    ? 'Cancel scheduled removal'
                    : '30-day grace period'}
                </span>
              </span>
              <span className="teacher-settings-menu-chevron" aria-hidden="true">
                <IconChevronRight size={17} stroke={1.8} />
              </span>
            </button>
          </li>
        </ul>
      </section>

      {hasAudio && audioOrigin && (
        <NativeDialog
          opened={activeModal === 'external-audio'}
          onClose={closeActiveModal}
          title="External audio storage"
          size="lg"
          busy={audioBusy}
          icon={
            <span
              className="assignment-dialog__icon-badge assignment-dialog__icon-badge--sage"
              aria-hidden="true"
            >
              <IconCloud size={16} stroke={1.8} />
            </span>
          }
          className="teacher-modal-dialog teacher-profile-dialog teacher-settings-dialog teacher-settings-dialog--audio"
          footerEndAligned
          footer={
            <button
              type="button"
              className="teacher-profile-btn"
              disabled={audioBusy}
              onClick={closeActiveModal}
            >
              Close
            </button>
          }
        >
          <div className="teacher-settings-audio-body">
            <ExternalAudioStorage
              key={userId}
              origin={audioOrigin}
              getIdToken={getAudioIdToken}
              track={trackAction}
              collapsible={false}
              defaultOpen
              onBusyChange={setAudioBusy}
            />
          </div>
        </NativeDialog>
      )}

      <NativeDialog
        opened={activeModal === 'alerts'}
        onClose={closeActiveModal}
        title="Notification & alert preferences"
        size="md"
        busy={savingAlerts}
        icon={
          <span
            className="assignment-dialog__icon-badge assignment-dialog__icon-badge--sage"
            aria-hidden="true"
          >
            <IconBell size={16} stroke={1.8} />
          </span>
        }
        className="teacher-modal-dialog teacher-profile-dialog teacher-settings-dialog"
        footerEndAligned
        footer={
          <button
            type="button"
            className="teacher-profile-btn teacher-profile-btn--primary"
            disabled={savingAlerts}
            onClick={closeActiveModal}
          >
            Done
          </button>
        }
      >
        <div
          className="teacher-toggle-list"
          data-testid="teacher-alert-preferences-list"
        >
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
      </NativeDialog>

      {showZaloPanel && (
        <NativeDialog
          opened={activeModal === 'zalo'}
          onClose={closeActiveModal}
          title="Zalo & external notifications"
          size="md"
          icon={
            <span
              className="assignment-dialog__icon-badge assignment-dialog__icon-badge--warm"
              aria-hidden="true"
            >
              <IconMessageCircle size={16} stroke={1.8} />
            </span>
          }
          className="teacher-modal-dialog teacher-profile-dialog teacher-settings-dialog teacher-settings-dialog--zalo"
          footerEndAligned
          footer={
            <button
              type="button"
              className="teacher-profile-btn"
              onClick={closeActiveModal}
            >
              Close
            </button>
          }
        >
          <div className="teacher-settings-zalo-body">
            <ExternalConnectionManagePanel mode={userRole} />
          </div>
        </NativeDialog>
      )}

      {userId && (
        <TestTypePreferenceModal
          opened={materials.preferencesOpen}
          testTypes={materials.testTypeConfigs}
          pinnedTestTypeIds={materials.pinnedTestTypeIds}
          waitingForPins={!materials.pinsReady}
          pinReadFailed={materials.pinReadFailed}
          onCancel={materials.cancelPreferences}
          onSave={materials.savePreferences}
        />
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

      <NativeDialog
        opened={activeModal === 'deletion-status' && hasPendingDeletion}
        onClose={closeActiveModal}
        title="Account deletion scheduled"
        size="sm"
        busy={deletionProcessing}
        icon={
          <span
            className="assignment-dialog__icon-badge assignment-dialog__icon-badge--danger"
            aria-hidden="true"
          >
            <IconAlertTriangle size={16} stroke={1.8} />
          </span>
        }
        className="teacher-modal-dialog teacher-profile-dialog teacher-settings-dialog"
        footerEndAligned
        footer={
          <>
            <button
              type="button"
              className="teacher-profile-btn"
              disabled={deletionProcessing}
              onClick={closeActiveModal}
            >
              Close
            </button>
            <button
              type="button"
              className="teacher-profile-btn teacher-profile-btn--primary"
              disabled={deletionProcessing}
              onClick={() => void onCancelDeletion()}
            >
              {deletionProcessing ? 'Cancelling...' : 'Cancel deletion'}
            </button>
          </>
        }
      >
        <div className="teacher-settings-deletion-status">
          <div className="teacher-settings-deletion-banner" role="status">
            <strong className="teacher-profile-tnum">
              {deletionCountdownLabel}
            </strong>
            <span>
              Your teacher account is scheduled for permanent removal after the
              30-day grace period. Cancelling restores full account status
              immediately.
            </span>
          </div>
        </div>
      </NativeDialog>
    </div>
  );
}
