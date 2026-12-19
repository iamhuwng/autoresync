import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StudentLayout } from '../components/layout/StudentLayout';
import { StudentOverlaySurface } from '../components/student/ui';
import { useAuth } from '../hooks/useAuth';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { ROUTES } from '../constants/routes';
import { isPermissionDeniedError } from '../utils/rtdbAccessLost';
import { useClipboard, useScreenSize } from '../core/platform';
import { toast } from '../components/modern';
import { StudentExternalNotificationCard } from '../components/notifications/external';
import {
  redeemTeacherInvite,
  TEACHER_INVITE_PERMISSION_DENIED_MESSAGE,
} from '../services/invitationService';
import {
  cancelDeletion,
  getDaysUntilDeletion,
  hasPendingDeletion,
  requestDeletion,
} from '../services/accountDeletionService';
import { getProfile } from '../services/profileService';
import { fetchWithCache } from '../utils/errorHandling';
import { useStudentAgenda } from '../hooks/useStudentAgenda';
import {
  clearStudentAgendaCache,
  updateReminderPreferences,
  type ReminderLeadMinutes,
} from '../services/studentAgenda.service';
import { clearAcademicRecordCachesForStudent } from '../components/student/academic-record/academicRecordCache';
import { clearStudentMaterialSearchCache } from '../services/studentMaterialSearch.service';
import { REMINDER_LEAD_OPTIONS } from '../components/student/agenda/agendaUiModel';
import {
  DEFAULT_STUDENT_HOME_LAYOUT_PREFERENCE,
  STUDENT_HOME_LAYOUT_OPTIONS,
  getCachedStudentHomeLayoutPreference,
  loadStudentHomeLayoutPreference,
  saveStudentHomeLayoutPreference,
  type StudentHomeLayoutPreference,
} from '../services/studentHomeLayoutPreference.service';
import '../components/student/agenda/studentAgenda.css';

/**
 * Shared `/student/settings` route (PRD 0064 SH-10, ST-1–ST-5, NT-3, PR-4).
 *
 * Strict ST-2 group order:
 * 1. Sign-in (copyable Student ID, eligible Student login setup, Linked Google account)
 * 2. Teacher invitation (role upgrade, clearly distinct from Join Class)
 * 3. Notifications & reminders (live StudentExternalNotificationCard; study reminders hidden per ST-4/PR-4)
 * 4. Account (Sign out, Delete account last with explicit "DELETE" confirmation + 30-day grace/cancel)
 */
export default function StudentSettingsPage() {
  const { user, profile, studentId: authStudentId, setupStudentCredentials, logout } = useAuth();
  const { navigateTo } = useAppNavigate();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.studentSettings);
  const { writeText } = useClipboard();
  const { isMobile } = useScreenSize();
  const overlayVariant = isMobile ? 'bottom-sheet' : 'dialog';

  const studentId = authStudentId || profile?.studentId || '';
  const email = profile?.email || user?.email || '';
  const hasGoogleLinked = Boolean(
    user?.providerData?.some((provider) => provider.providerId === 'google.com'),
  );

  // Student login setup state (migrated from ProfilePage.tsx — ST-2, ST-5)
  const [credentialSetupOpen, setCredentialSetupOpen] = useState(false);
  const [credentialSetup, setCredentialSetup] = useState({
    firstName: '',
    familyName: '',
    studentId: '',
    password: '',
    confirmPassword: '',
  });
  const [credentialPasswordVisible, setCredentialPasswordVisible] = useState({
    password: false,
    confirmPassword: false,
  });
  const [credentialSetupError, setCredentialSetupError] = useState<string | null>(null);
  const [credentialSetupSaving, setCredentialSetupSaving] = useState(false);
  const [credentialsSavedFor, setCredentialsSavedFor] = useState<string | null>(null);
  const hasPassword =
    user?.providerData?.some((provider) => provider.providerId === 'password')
    || credentialsSavedFor === user?.uid;

  // Teacher invitation state (ST-2, ST-5)
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteCode, setInviteCode] = useState('');
  const [invitePending, setInvitePending] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteSuccess, setInviteSuccess] = useState(false);

  // Account deletion state (ST-3)
  const [hasPending, setHasPending] = useState(false);
  const [daysRemaining, setDaysRemaining] = useState<number | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletionProcessing, setDeletionProcessing] = useState(false);

  // Study reminder defaults (Stream P — ST-4 / PR-4 gated strictly on capability.remindersEnabled)
  const {
    capability: agendaCapability,
    agenda: personalAgenda,
    refresh: refreshPersonalAgenda,
  } = useStudentAgenda(user?.uid || '');
  const [reminderSaving, setReminderSaving] = useState(false);

  // Desktop Home layout preference ('random' default, 'beside', or 'above')
  const [homeLayoutPreference, setHomeLayoutPreference] = useState<StudentHomeLayoutPreference>(
    () => getCachedStudentHomeLayoutPreference(user?.uid) ?? DEFAULT_STUDENT_HOME_LAYOUT_PREFERENCE,
  );
  const [homeLayoutSaving, setHomeLayoutSaving] = useState(false);

  const credentialTriggerRef = useRef<HTMLButtonElement | null>(null);
  const inviteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);

  const checkDeletionStatus = useCallback(async () => {
    if (!user?.uid) return;
    try {
      const pending = await hasPendingDeletion(user.uid);
      setHasPending(pending);
      if (pending) {
        const days = await getDaysUntilDeletion(user.uid);
        setDaysRemaining(days);
      } else {
        setDaysRemaining(null);
      }
    } catch (error) {
      console.error('Failed to check deletion status:', error);
    }
  }, [user?.uid]);

  useEffect(() => {
    void checkDeletionStatus();
  }, [checkDeletionStatus]);

  useEffect(() => {
    let cancelled = false;
    loadStudentHomeLayoutPreference(user?.uid).then((preference) => {
      if (!cancelled) {
        setHomeLayoutPreference(preference);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  const handleSelectHomeLayoutPreference = async (mode: StudentHomeLayoutPreference) => {
    if (homeLayoutSaving || mode === homeLayoutPreference) return;
    setHomeLayoutSaving(true);
    try {
      const saved = await saveStudentHomeLayoutPreference(mode, user?.uid);
      setHomeLayoutPreference(saved);
      trackAction('updateHomeLayoutPreference', { mode: saved });
      const chosenOption = STUDENT_HOME_LAYOUT_OPTIONS.find((option) => option.value === saved);
      toast.success(
        saved === 'random'
          ? 'Home layout set to Surprise me (Random). Home will randomly alternate layouts.'
          : `Home layout set to ${chosenOption?.label ?? saved}.`,
      );
    } catch (error) {
      console.error('Failed to save Home layout preference:', error);
      toast.error('Could not save Home layout preference right now.');
    } finally {
      setHomeLayoutSaving(false);
    }
  };

  const handleCopyStudentId = async () => {
    if (!studentId) return;
    trackAction('copyStudentId');
    const copied = await writeText(studentId);
    if (copied) {
      toast.success('Student ID copied to clipboard.');
    } else {
      toast.error('Could not copy Student ID. Please copy it manually.');
    }
  };

  const handleOpenCredentialSetup = () => {
    trackAction('openCredentialSetup');
    setCredentialSetup({
      firstName: profile?.firstName || '',
      familyName: profile?.familyName || '',
      studentId: studentId || '',
      password: '',
      confirmPassword: '',
    });
    setCredentialPasswordVisible({ password: false, confirmPassword: false });
    setCredentialSetupError(null);
    setCredentialSetupOpen(true);
  };

  const handleCredentialSetupSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    trackAction('saveCredentialSetup');
    if (credentialSetup.password !== credentialSetup.confirmPassword) {
      setCredentialSetupError('Passwords do not match.');
      return;
    }
    setCredentialSetupSaving(true);
    setCredentialSetupError(null);
    try {
      await setupStudentCredentials(credentialSetup);
      setCredentialsSavedFor(user?.uid ?? null);
      setCredentialSetupOpen(false);
      if (user?.uid) {
        try {
          await fetchWithCache(
            `profile-${user.uid}`,
            () => getProfile(user.uid),
            { ttl: 300000, forceRefresh: true },
          );
        } catch {
          // Non-fatal profile cache refresh failure
        }
      }
      toast.success('Student login saved. You can now sign in with your student ID and password.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Please try again.';
      setCredentialSetupError(message);
      toast.error(`Could not save student login. ${message}`);
    } finally {
      setCredentialSetupSaving(false);
    }
  };

  const inviteRedirectTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (inviteRedirectTimerRef.current !== null) {
      window.clearTimeout(inviteRedirectTimerRef.current);
      inviteRedirectTimerRef.current = null;
    }
  }, []);

  const handleRedeemInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user?.uid) return;
    const normalized = inviteCode.trim().toUpperCase();
    if (!normalized) {
      setInviteError('Please enter an invitation code.');
      return;
    }
    setInviteError(null);
    setInvitePending(true);
    trackAction('redeemTeacherInvite', { outcome: 'attempt' });
    try {
      const result = await redeemTeacherInvite(normalized, user.uid);
      if (result.success) {
        clearAcademicRecordCachesForStudent(user.uid);
        clearStudentAgendaCache(user.uid);
        clearStudentMaterialSearchCache(user.uid);
        setInviteSuccess(true);
        setInviteCode('');
        if (typeof user.getIdToken === 'function') {
          await user.getIdToken(true).catch(() => undefined);
        }
        trackAction('redeemTeacherInvite', { outcome: 'success' });
        toast.success('Teacher invitation redeemed. Redirecting to teacher workspace...');
        if (inviteRedirectTimerRef.current !== null) {
          window.clearTimeout(inviteRedirectTimerRef.current);
        }
        inviteRedirectTimerRef.current = window.setTimeout(() => {
          inviteRedirectTimerRef.current = null;
          window.location.assign(ROUTES.TEACHER_HOME);
        }, 1500);
      } else {
        trackAction('redeemTeacherInvite', { outcome: 'failure' });
        const msg = result.code === 'PERMISSION_DENIED' || isPermissionDeniedError(result.error)
          ? (result.error || TEACHER_INVITE_PERMISSION_DENIED_MESSAGE)
          : (result.error || 'Could not redeem invitation code.');
        setInviteError(msg);
        toast.error(msg);
      }
    } catch (error) {
      trackAction('redeemTeacherInvite', { outcome: 'error' });
      const msg = isPermissionDeniedError(error)
        ? TEACHER_INVITE_PERMISSION_DENIED_MESSAGE
        : 'Could not redeem invitation code right now. Please try again.';
      setInviteError(msg);
      toast.error(msg);
    } finally {
      setInvitePending(false);
    }
  };

  const handleSignOut = async () => {
    trackAction('signOutFromSettings');
    try {
      await logout();
      navigateTo('LOGIN', undefined, { replace: true });
    } catch {
      toast.error('Could not sign out right now. Please try again.');
    }
  };

  const handleRequestDeletion = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user?.uid || deleteConfirmText.trim() !== 'DELETE') return;
    setDeletionProcessing(true);
    trackAction('requestAccountDeletion', { outcome: 'attempt' });
    try {
      await requestDeletion(user.uid, 'User requested via student settings');
      setDeleteModalOpen(false);
      setDeleteConfirmText('');
      await checkDeletionStatus();
      trackAction('requestAccountDeletion', { outcome: 'success' });
      toast.success('Account deletion scheduled. You can cancel within 30 days.');
    } catch (error) {
      console.error('Failed to request deletion:', error);
      trackAction('requestAccountDeletion', { outcome: 'error' });
      toast.error('Could not schedule account deletion. Please try again.');
    } finally {
      setDeletionProcessing(false);
    }
  };

  const handleCancelDeletion = async () => {
    if (!user?.uid) return;
    setDeletionProcessing(true);
    trackAction('cancelAccountDeletion', { outcome: 'attempt' });
    try {
      await cancelDeletion(user.uid);
      await checkDeletionStatus();
      trackAction('cancelAccountDeletion', { outcome: 'success' });
      toast.success('Account deletion cancelled. Your account remains active.');
    } catch (error) {
      console.error('Failed to cancel deletion:', error);
      trackAction('cancelAccountDeletion', { outcome: 'error' });
      toast.error('Could not cancel account deletion. Please try again.');
    } finally {
      setDeletionProcessing(false);
    }
  };

  const handleUpdateStudyReminderDefaults = async (patch: {
    enabled?: boolean;
    personalEventLeadMinutes?: ReminderLeadMinutes | null;
    academicObligationLeadMinutes?: ReminderLeadMinutes | null;
  }) => {
    if (!user?.uid || reminderSaving) return;
    setReminderSaving(true);
    try {
      await updateReminderPreferences(user.uid, patch);
      trackAction('updateStudyReminderDefaults', patch);
      toast.success('Study reminder defaults saved.');
      void refreshPersonalAgenda();
    } catch (error) {
      const msg =
        error instanceof Error && error.message
          ? error.message
          : 'Could not save study reminder defaults. Please try again.';
      toast.error(msg);
    } finally {
      setReminderSaving(false);
    }
  };

  const isDeleteConfirmed = deleteConfirmText.trim() === 'DELETE';

  return (
    <StudentLayout mobileTitle="Settings">
      <div className="student-settings">
        <header style={{ textAlign: 'center', marginBottom: 4 }}>
          <h1
            className="student-heading-display"
            style={{ fontSize: 'clamp(1.75rem, 2.8vw, 2.25rem)', color: 'var(--student-ink)' }}
          >
            Settings
          </h1>
        </header>

        {/* Scheduled deletion banner (ST-3) */}
        {hasPending ? (
          <section
            aria-label="Account deletion scheduled"
            className="student-settings__deletion-banner"
            data-testid="settings-deletion-scheduled-banner"
          >
            <div>
              <strong style={{ display: 'block', fontSize: '0.95rem', color: 'var(--student-apricot-ink)' }}>
                Account deletion scheduled
              </strong>
              <p style={{ margin: '6px 0 0', fontSize: '0.86rem', lineHeight: 1.5, color: 'var(--student-ink)' }}>
                Your account is scheduled for permanent deletion in{' '}
                <strong>
                  {daysRemaining ?? 30} day{(daysRemaining ?? 30) !== 1 ? 's' : ''}
                </strong>
                . You can keep using LuyenTap and cancel at any time during this 30-day window.
              </p>
            </div>
            <button
              type="button"
              className="student-btn"
              style={{ width: '100%' }}
              onClick={() => {
                void handleCancelDeletion();
              }}
              disabled={deletionProcessing}
            >
              {deletionProcessing ? 'Cancelling…' : 'Cancel deletion'}
            </button>
          </section>
        ) : null}

        {/* 1. Sign-in (ST-2) */}
        <section aria-label="Sign-in and security" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 className="student-heading-section" style={{ fontSize: '1.3rem', color: '#43563B' }}>
            Sign-in &amp; security
          </h2>

          <div className="student-settings__surface">
            <div className="student-settings__row">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.76rem', color: '#687660' }}>Student ID</div>
                <div
                  style={{
                    fontFamily: 'var(--student-font-mono)',
                    fontSize: '0.95rem',
                    fontWeight: 600,
                    color: '#475C3F',
                    marginTop: 2,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {studentId || 'Not assigned'}
                </div>
              </div>
              {studentId ? (
                <button
                  type="button"
                  onClick={() => {
                    void handleCopyStudentId();
                  }}
                  style={{
                    minHeight: 44,
                    minWidth: 44,
                    padding: '6px 14px',
                    borderRadius: 8,
                    border: '1px solid #D7DDCD',
                    background: 'transparent',
                    color: '#576E4D',
                    fontSize: '0.84rem',
                    fontWeight: 500,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  Copy <span aria-hidden="true">↗</span>
                </button>
              ) : null}
            </div>

            {!hasPassword ? (
              <button
                ref={credentialTriggerRef}
                type="button"
                className="student-settings__row student-settings__row--interactive student-settings__divider"
                onClick={handleOpenCredentialSetup}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.92rem', fontWeight: 550, color: '#475C3F' }}>
                    Set up student login
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#687660', marginTop: 3 }}>
                    {studentId
                      ? 'Add a password for your assigned ID'
                      : 'Choose a one-time student ID and password'}
                  </div>
                </div>
                <span style={{ color: '#687660', fontSize: '1.05rem', flexShrink: 0 }} aria-hidden="true">
                  ›
                </span>
              </button>
            ) : null}

            <div className="student-settings__row student-settings__divider">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.92rem', fontWeight: 550, color: '#475C3F' }}>
                  Linked Google account
                </div>
                <div
                  style={{
                    fontSize: '0.78rem',
                    color: '#687660',
                    marginTop: 3,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {hasGoogleLinked ? (email || 'Google account linked') : 'No Google account linked'}
                </div>
              </div>
              <span style={{ fontSize: '0.78rem', color: '#576E4D', whiteSpace: 'nowrap', flexShrink: 0 }}>
                {hasGoogleLinked ? '✓ Linked' : 'Not linked'}
              </span>
            </div>
          </div>
        </section>

        {/* 2. Teacher invitation (ST-2) */}
        <section aria-label="Teacher invitation" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 className="student-heading-section" style={{ fontSize: '1.3rem', color: '#43563B' }}>
            Teacher invitation
          </h2>

          <div className="student-settings__surface">
            <button
              ref={inviteTriggerRef}
              type="button"
              className="student-settings__row student-settings__row--interactive"
              onClick={() => {
                setInviteError(null);
                setInviteOpen(true);
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.92rem', fontWeight: 550, color: '#475C3F' }}>
                  Redeem teacher invitation
                </div>
                <div style={{ fontSize: '0.78rem', color: '#687660', marginTop: 3 }}>
                  Change account role · not a class code
                </div>
              </div>
              <span style={{ color: '#687660', fontSize: '1.05rem', flexShrink: 0 }} aria-hidden="true">
                ›
              </span>
            </button>
          </div>
        </section>

        {/* 3. Notifications & reminders (ST-2, ST-4, PR-4) */}
        <section aria-label="Notifications and reminders" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 className="student-heading-section" style={{ fontSize: '1.3rem', color: '#43563B' }}>
            Notifications &amp; reminders
          </h2>

          <div
            className="student-settings__surface"
            style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            {user?.uid ? (
              <StudentExternalNotificationCard key={user.uid} studentId={user.uid} />
            ) : null}

            {/* Stream P Study Reminder Defaults — strictly hidden when !remindersEnabled (PR-4, ST-4) */}
            {agendaCapability.remindersEnabled && user?.uid ? (
              <div
                className="student-settings__study-reminders"
                data-testid="settings-study-reminder-defaults"
              >
                <div>
                  <strong style={{ display: 'block', fontSize: '0.92rem', color: '#475C3F' }}>
                    Study reminder defaults
                  </strong>
                  <p className="student-muted-on-surface" style={{ margin: '3px 0 0', fontSize: '0.78rem', lineHeight: 1.45 }}>
                    Optional in-app study reminders only — distinct from teacher 24h deadline reminders. No push, email, or Zalo messages are sent for study reminders.
                  </p>
                </div>

                <label className="student-settings__toggle-row">
                  <span style={{ fontSize: '0.88rem', color: '#333C32', fontWeight: 500 }}>
                    Enable default in-app study reminders
                  </span>
                  <input
                    type="checkbox"
                    checked={personalAgenda.reminderPreferences.enabled}
                    disabled={reminderSaving}
                    onChange={(event) => {
                      void handleUpdateStudyReminderDefaults({ enabled: event.target.checked });
                    }}
                    data-testid="settings-study-reminders-enabled-toggle"
                  />
                </label>

                <div className="student-field">
                  <label htmlFor="settings-personal-event-lead" className="student-field__label">
                    Personal study events
                  </label>
                  <select
                    id="settings-personal-event-lead"
                    className="student-field__select"
                    value={
                      personalAgenda.reminderPreferences.personalEventLeadMinutes === null
                        ? 'none'
                        : String(personalAgenda.reminderPreferences.personalEventLeadMinutes)
                    }
                    disabled={reminderSaving}
                    onChange={(event) => {
                      const raw = event.target.value;
                      void handleUpdateStudyReminderDefaults({
                        personalEventLeadMinutes: raw === 'none' ? null : (Number(raw) as ReminderLeadMinutes),
                      });
                    }}
                  >
                    {REMINDER_LEAD_OPTIONS.map((opt) => (
                      <option
                        key={String(opt.value)}
                        value={opt.value === null ? 'none' : String(opt.value)}
                      >
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="student-field">
                  <label htmlFor="settings-obligation-lead" className="student-field__label">
                    Homework obligations
                  </label>
                  <select
                    id="settings-obligation-lead"
                    className="student-field__select"
                    value={
                      personalAgenda.reminderPreferences.academicObligationLeadMinutes === null
                        ? 'none'
                        : String(personalAgenda.reminderPreferences.academicObligationLeadMinutes)
                    }
                    disabled={reminderSaving}
                    onChange={(event) => {
                      const raw = event.target.value;
                      void handleUpdateStudyReminderDefaults({
                        academicObligationLeadMinutes: raw === 'none' ? null : (Number(raw) as ReminderLeadMinutes),
                      });
                    }}
                  >
                    {REMINDER_LEAD_OPTIONS.map((opt) => (
                      <option
                        key={String(opt.value)}
                        value={opt.value === null ? 'none' : String(opt.value)}
                      >
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}

            <p className="student-muted-on-surface" style={{ margin: 0, fontSize: '0.8rem', lineHeight: 1.5 }}>
              In-app updates appear in your notification inbox automatically.
            </p>
          </div>
        </section>

        {/* 4. Home layout (desktop layout preference — random default, Beside Agenda, or Above Agenda) */}
        <section aria-label="Home layout" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 className="student-heading-section" style={{ fontSize: '1.3rem', color: '#43563B' }}>
            Home layout
          </h2>

          <div
            className="student-settings__surface"
            style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <div
              role="radiogroup"
              aria-label="Desktop Home layout"
              className="student-settings__radio-group"
              data-testid="settings-home-layout-radiogroup"
            >
              {STUDENT_HOME_LAYOUT_OPTIONS.map((option) => {
                const isSelected = homeLayoutPreference === option.value;
                return (
                  <label
                    key={option.value}
                    className={
                      isSelected
                        ? 'student-settings__radio-option student-settings__radio-option--active'
                        : 'student-settings__radio-option'
                    }
                    data-testid={`settings-home-layout-option-${option.value}`}
                  >
                    <input
                      type="radio"
                      name="student-home-layout"
                      className="student-settings__radio-input"
                      value={option.value}
                      checked={isSelected}
                      disabled={homeLayoutSaving}
                      aria-labelledby={`home-layout-title-${option.value}`}
                      aria-describedby={`home-layout-desc-${option.value}`}
                      onChange={() => {
                        void handleSelectHomeLayoutPreference(option.value);
                      }}
                    />
                    <span className="student-settings__radio-copy">
                      <span
                        id={`home-layout-title-${option.value}`}
                        className="student-settings__radio-title"
                      >
                        {option.label}
                      </span>
                      <span
                        id={`home-layout-desc-${option.value}`}
                        className="student-settings__radio-desc"
                      >
                        {option.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>

            <p className="student-muted-on-surface" style={{ margin: 0, fontSize: '0.78rem', lineHeight: 1.48 }}>
              Applies to desktop screens (768px and wider). Phone view keeps situational ordering for live and urgent work.
            </p>
          </div>
        </section>

        {/* 5. Account (ST-2, ST-3) — Sign out then Delete account LAST */}
        <section aria-label="Account" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 className="student-heading-section" style={{ fontSize: '1.3rem', color: '#43563B' }}>
            Account
          </h2>

          <div className="student-settings__surface">
            <button
              type="button"
              className="student-settings__row student-settings__row--interactive"
              onClick={() => {
                void handleSignOut();
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.92rem', fontWeight: 550, color: '#475C3F' }}>
                  Sign out
                </div>
                <div style={{ fontSize: '0.78rem', color: '#687660', marginTop: 3 }}>
                  End this session on this device
                </div>
              </div>
              <span style={{ color: '#687660', fontSize: '1.05rem', flexShrink: 0 }} aria-hidden="true">
                ›
              </span>
            </button>

            {hasPending ? (
              <button
                type="button"
                className="student-settings__row student-settings__row--interactive student-settings__divider"
                onClick={() => {
                  void handleCancelDeletion();
                }}
                disabled={deletionProcessing}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.92rem', fontWeight: 550, color: '#9B5648' }}>
                    Cancel account deletion
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#687660', marginTop: 3 }}>
                    {daysRemaining ?? 30} day{(daysRemaining ?? 30) !== 1 ? 's' : ''} remaining · 30-day cancellation window
                  </div>
                </div>
                <span style={{ color: '#9B5648', fontSize: '1.05rem', flexShrink: 0 }} aria-hidden="true">
                  ›
                </span>
              </button>
            ) : (
              <button
                ref={deleteTriggerRef}
                type="button"
                className="student-settings__row student-settings__row--interactive student-settings__divider"
                onClick={() => {
                  trackAction('openDeleteAccountModal');
                  setDeleteConfirmText('');
                  setDeleteModalOpen(true);
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.92rem', fontWeight: 550, color: '#9B5648' }}>
                    Delete account
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#687660', marginTop: 3 }}>
                    Scheduled with a 30-day cancellation window
                  </div>
                </div>
                <span style={{ color: '#9B5648', fontSize: '1.05rem', flexShrink: 0 }} aria-hidden="true">
                  ›
                </span>
              </button>
            )}
          </div>
        </section>

        <div>
          <button
            type="button"
            onClick={() => {
              trackAction('openProfileFromSettings');
              navigateTo('PROFILE');
            }}
            className="student-profile__link"
            style={{ paddingLeft: 2 }}
          >
            ← Back to profile
          </button>
        </div>

        {/* ── Student Login Setup Overlay (ST-2, ST-5) ── */}
        <StudentOverlaySurface
          open={credentialSetupOpen}
          onClose={() => {
            if (credentialSetupSaving) return;
            trackAction('cancelCredentialSetup');
            setCredentialSetupOpen(false);
          }}
          variant={overlayVariant}
          title="Set up student login"
          description={
            studentId
              ? 'Your assigned student ID cannot be changed. Add a password to sign in with it; Google sign-in stays available.'
              : 'Your Google email is already connected. Choose your student ID and add a password.'
          }
          returnFocusTo={credentialTriggerRef}
          testId="settings-credential-setup-overlay"
          footer={
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="student-btn"
                style={{ flex: 1 }}
                onClick={() => {
                  trackAction('cancelCredentialSetup');
                  setCredentialSetupOpen(false);
                }}
                disabled={credentialSetupSaving}
              >
                Cancel
              </button>
              <button
                type="submit"
                form="student-credential-setup-form"
                className="student-btn student-btn--primary"
                style={{ flex: 1 }}
                disabled={credentialSetupSaving}
              >
                {credentialSetupSaving ? 'Saving…' : 'Save login'}
              </button>
            </div>
          }
        >
          <form
            id="student-credential-setup-form"
            onSubmit={(event) => {
              void handleCredentialSetupSubmit(event);
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            {(['firstName', 'familyName', 'studentId', 'password', 'confirmPassword'] as const).map((field) => {
              const passwordField = field === 'password' || field === 'confirmPassword' ? field : null;
              const isVisible = passwordField ? credentialPasswordVisible[passwordField] : false;
              const label =
                field === 'firstName'
                  ? 'First name'
                  : field === 'familyName'
                    ? 'Last name'
                    : field === 'studentId'
                      ? 'Student ID / Username'
                      : field === 'password'
                        ? 'Password'
                        : 'Confirm password';

              return (
                <div key={field} className="student-field">
                  <label htmlFor={`credential-${field}`} className="student-field__label">
                    {label}
                  </label>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input
                      id={`credential-${field}`}
                      name={field}
                      className="student-field__input"
                      required
                      minLength={passwordField ? 6 : field === 'studentId' ? 3 : 1}
                      maxLength={passwordField ? 128 : field === 'studentId' ? 32 : 50}
                      readOnly={field === 'studentId' && Boolean(studentId)}
                      type={passwordField && isVisible ? 'text' : passwordField ? 'password' : 'text'}
                      autoComplete={
                        passwordField
                          ? 'new-password'
                          : field === 'firstName'
                            ? 'given-name'
                            : field === 'familyName'
                              ? 'family-name'
                              : 'username'
                      }
                      placeholder={label}
                      value={credentialSetup[field]}
                      onChange={(event) =>
                        setCredentialSetup((current) => ({ ...current, [field]: event.target.value }))
                      }
                      disabled={credentialSetupSaving}
                    />
                    {passwordField ? (
                      <button
                        type="button"
                        className="student-btn"
                        aria-pressed={isVisible}
                        aria-label={
                          isVisible
                            ? `Hide ${field === 'password' ? 'password' : 'confirmation password'}`
                            : `Show ${field === 'password' ? 'password' : 'confirmation password'}`
                        }
                        onClick={() => {
                          trackAction('toggleCredentialPasswordVisibility', {
                            field: passwordField,
                            visible: !isVisible,
                          });
                          setCredentialPasswordVisible((current) => ({
                            ...current,
                            [passwordField]: !current[passwordField],
                          }));
                        }}
                      >
                        {isVisible ? 'Hide' : 'Show'}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}

            {credentialSetupError ? (
              <div
                role="alert"
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--student-error-surface)',
                  color: 'var(--student-error-ink)',
                  border: '1px solid var(--student-error-border)',
                  fontSize: '0.84rem',
                }}
              >
                {credentialSetupError}
              </div>
            ) : null}
          </form>
        </StudentOverlaySurface>

        {/* ── Teacher Invitation Overlay (ST-2, ST-5) ── */}
        <StudentOverlaySurface
          open={inviteOpen}
          onClose={() => {
            if (invitePending) return;
            setInviteOpen(false);
          }}
          variant={overlayVariant}
          title="Redeem teacher invitation"
          description="This invitation changes your student account to a teacher account. It is not a class enrollment code."
          returnFocusTo={inviteTriggerRef}
          testId="settings-teacher-invite-overlay"
          footer={
            inviteSuccess ? null : (
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="student-btn"
                  style={{ flex: 1 }}
                  onClick={() => setInviteOpen(false)}
                  disabled={invitePending}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="student-teacher-invite-form"
                  className="student-btn student-btn--primary"
                  style={{ flex: 1 }}
                  disabled={invitePending || !inviteCode.trim()}
                >
                  {invitePending ? 'Redeeming…' : 'Redeem code'}
                </button>
              </div>
            )
          }
        >
          {inviteSuccess ? (
            <div
              role="status"
              style={{
                padding: '12px 14px',
                borderRadius: 8,
                background: 'var(--student-status-graded-surface)',
                color: 'var(--student-status-graded-ink)',
                border: '1px solid var(--student-status-graded-border)',
                fontSize: '0.875rem',
                fontWeight: 600,
              }}
            >
              Account upgraded. Reloading…
            </div>
          ) : (
            <form
              id="student-teacher-invite-form"
              onSubmit={(event) => {
                void handleRedeemInvite(event);
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <div className="student-field">
                <label htmlFor="settings-teacher-invite-code" className="student-field__label">
                  Invitation code
                </label>
                <input
                  id="settings-teacher-invite-code"
                  type="text"
                  className="student-field__input"
                  value={inviteCode}
                  onChange={(event) => {
                    setInviteCode(event.target.value.toUpperCase());
                    if (inviteError) setInviteError(null);
                  }}
                  placeholder="Enter invitation code"
                  aria-label="Teacher invitation code"
                  disabled={invitePending}
                  required
                />
              </div>

              {inviteError ? (
                <div
                  role="alert"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--student-error-surface)',
                    color: 'var(--student-error-ink)',
                    border: '1px solid var(--student-error-border)',
                    fontSize: '0.84rem',
                  }}
                >
                  {inviteError}
                </div>
              ) : null}
            </form>
          )}
        </StudentOverlaySurface>

        {/* ── Delete Account Confirmation Overlay (ST-3) ── */}
        <StudentOverlaySurface
          open={deleteModalOpen}
          onClose={() => {
            if (deletionProcessing) return;
            setDeleteModalOpen(false);
          }}
          variant={overlayVariant}
          title="Delete your account?"
          returnFocusTo={deleteTriggerRef}
          testId="settings-delete-account-overlay"
          footer={
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button
                type="button"
                className="student-btn"
                style={{ width: '100%' }}
                onClick={() => setDeleteModalOpen(false)}
                disabled={deletionProcessing}
              >
                Keep my account
              </button>
              <button
                type="submit"
                form="student-delete-account-form"
                className="student-btn student-btn--danger"
                style={{ width: '100%' }}
                disabled={!isDeleteConfirmed || deletionProcessing}
              >
                {deletionProcessing ? 'Scheduling…' : 'Schedule deletion'}
              </button>
            </div>
          }
        >
          <form
            id="student-delete-account-form"
            onSubmit={(event) => {
              void handleRequestDeletion(event);
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55, color: 'var(--student-ink)' }}>
              Deletion is scheduled, not immediate. You have <strong>30 days</strong> to cancel.
              After that, your profile, results, attempts, achievements and agenda are permanently removed.
            </p>

            <div className="student-field">
              <label htmlFor="settings-delete-confirm-input" className="student-field__label">
                Type DELETE to confirm
              </label>
              <input
                id="settings-delete-confirm-input"
                type="text"
                className="student-field__input"
                value={deleteConfirmText}
                onChange={(event) => setDeleteConfirmText(event.target.value)}
                placeholder="DELETE"
                autoComplete="off"
                disabled={deletionProcessing}
              />
            </div>
          </form>
        </StudentOverlaySurface>
      </div>
    </StudentLayout>
  );
}
