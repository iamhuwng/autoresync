import { useCallback, useEffect, useRef, useState } from 'react';
import type { UserProfile } from '@/types/user.types';
import { RecordDetailLayout } from '@/components/teacher-ui/TeacherPageArchetypes';
import { TeacherUnderlineTabs } from '@/components/teacher-ui/TeacherUnderlineTabs';
import { TeacherStateBlock } from '@/components/teacher-ui/TeacherStateBlock';
import { TeacherConfirmDialog } from '@/components/teacher-ui/TeacherConfirmDialog';
import {
  buildOriginBackLabel,
  type TeacherOriginState,
} from '@/utils/teacherOriginState';
import {
  formatAddress,
  getTeacherFullName,
  getTeacherInitials,
  TEACHER_ALERT_PREFERENCES_SECTION_ID,
} from './teacher-profile/teacherProfileHelpers';
import { TeacherEditDetailsDialog } from './teacher-profile/TeacherEditDetailsDialog';
import { TeacherAvatarDialog } from './teacher-profile/TeacherAvatarDialog';
import { TeacherSettingsPanels } from './teacher-profile/TeacherSettingsPanels';
import './TeacherProfileView.css';

type NotificationPreferences = NonNullable<
  NonNullable<UserProfile['preferences']>['notifications']
>;

export interface TeacherProfileViewProps {
  userId?: string;
  userRole: 'teacher' | 'super_admin';
  userDisplayName?: string;
  userEmail?: string;
  userAvatarUrl?: string;
  profile: UserProfile | null;
  loading: boolean;
  loadError?: string | null;
  saving: boolean;
  hasPendingDeletion: boolean;
  daysRemaining: number | null;
  deletionProcessing: boolean;
  audioOrigin: string | null;
  initialTab?: 'profile' | 'settings';
  focusExternalAudio?: boolean;
  focusAlertPreferences?: boolean;
  alertPreferencesFocusToken?: string;
  originState?: TeacherOriginState | null;
  onBackToOrigin?: () => void;
  onRetryLoad: () => void;
  onSave: (
    data: Partial<UserProfile>,
    successMessage?: string,
  ) => Promise<boolean>;
  onSaveAlertPreferences: (preferences: NotificationPreferences) => Promise<void>;
  onRequestDeletion: () => Promise<boolean>;
  onCancelDeletion: () => Promise<void>;
  onLogout: () => Promise<void>;
  getAudioIdToken: () => Promise<string>;
  trackAction: (action: string, metadata?: Record<string, unknown>) => void;
}

export function TeacherProfileView({
  userId,
  userRole,
  userDisplayName,
  userEmail,
  userAvatarUrl,
  profile,
  loading,
  loadError,
  saving,
  hasPendingDeletion,
  daysRemaining,
  deletionProcessing,
  audioOrigin,
  initialTab = 'profile',
  focusExternalAudio = false,
  focusAlertPreferences = false,
  alertPreferencesFocusToken,
  originState,
  onBackToOrigin,
  onRetryLoad,
  onSave,
  onSaveAlertPreferences,
  onRequestDeletion,
  onCancelDeletion,
  onLogout,
  getAudioIdToken,
  trackAction,
}: TeacherProfileViewProps) {
  const [activeTab, setActiveTab] = useState<'profile' | 'settings'>(initialTab);
  const [pendingScrollToAudio, setPendingScrollToAudio] = useState(focusExternalAudio);
  const [pendingFocusAlerts, setPendingFocusAlerts] = useState(focusAlertPreferences);
  const [editOpen, setEditOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [editDirty, setEditDirty] = useState(false);
  const [avatarDirty, setAvatarDirty] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);

  const guardResolveRef = useRef<((allow: boolean) => void) | null>(null);
  const hasAudio = Boolean(userId && audioOrigin);
  const hasUnsavedChanges = (editOpen && editDirty) || (avatarOpen && avatarDirty);

  useEffect(() => {
    if (!focusExternalAudio) return;
    setActiveTab('settings');
    setPendingScrollToAudio(true);
  }, [focusExternalAudio]);

  useEffect(() => {
    if (!focusAlertPreferences) return;
    setActiveTab('settings');
    setPendingFocusAlerts(true);
  }, [focusAlertPreferences, alertPreferencesFocusToken]);

  useEffect(() => {
    if (!pendingScrollToAudio || activeTab !== 'settings' || !hasAudio || loading || !profile) {
      return;
    }
    const target = document.getElementById('external-audio');
    if (target) {
      target.scrollIntoView?.({ block: 'start' });
      setPendingScrollToAudio(false);
    }
  }, [activeTab, hasAudio, loading, pendingScrollToAudio, profile]);

  useEffect(() => {
    if (!pendingFocusAlerts || activeTab !== 'settings' || loading || !profile) {
      return;
    }
    const target = document.getElementById(TEACHER_ALERT_PREFERENCES_SECTION_ID);
    if (target) {
      target.scrollIntoView?.({ block: 'start' });
      target.focus({ preventScroll: true });
      setPendingFocusAlerts(false);
    }
  }, [activeTab, loading, pendingFocusAlerts, profile]);

  useEffect(
    () => () => {
      guardResolveRef.current?.(false);
      guardResolveRef.current = null;
    },
    [],
  );

  const handleOpenEditDetails = useCallback(() => {
    trackAction('openIdentityEditor', { source: 'teacher_profile' });
    setEditOpen(true);
  }, [trackAction]);

  const handleOpenAvatarDialog = useCallback(() => {
    trackAction('openAvatarEditor', { source: 'teacher_profile' });
    setAvatarOpen(true);
  }, [trackAction]);

  const handleTabChange = useCallback(
    (nextTab: 'profile' | 'settings') => {
      if (nextTab === activeTab) return;
      if (nextTab === 'settings' && hasAudio) {
        trackAction('externalAudioOpen');
      } else if (nextTab === 'profile' && activeTab === 'settings' && hasAudio) {
        trackAction('externalAudioClose');
      }
      setActiveTab(nextTab);
    },
    [activeTab, hasAudio, trackAction],
  );

  const requestNavigationConfirmation = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        guardResolveRef.current = resolve;
        setDiscardOpen(true);
      }),
    [],
  );

  const handleCancelDiscard = useCallback(() => {
    setDiscardOpen(false);
    const resolve = guardResolveRef.current;
    guardResolveRef.current = null;
    resolve?.(false);
  }, []);

  const handleConfirmDiscard = useCallback(() => {
    setDiscardOpen(false);
    setEditDirty(false);
    setAvatarDirty(false);
    setEditOpen(false);
    setAvatarOpen(false);
    const resolve = guardResolveRef.current;
    guardResolveRef.current = null;
    resolve?.(true);
  }, []);

  const fullName = profile
    ? getTeacherFullName(profile, userDisplayName)
    : userDisplayName || 'Teacher';
  const email = profile?.email || userEmail || '';
  const avatarUrl = profile?.avatarUrl || profile?.photoURL || userAvatarUrl;
  const roleLabel = userRole === 'super_admin' ? 'Super Admin' : 'Teacher';
  const initials = getTeacherInitials(
    profile?.firstName,
    profile?.familyName,
    fullName,
  );
  const subtitleParts = [email, profile?.job || profile?.school].filter(Boolean);

  const body = loading ? (
    <TeacherStateBlock variant="loading" title="Loading profile..." />
  ) : loadError || !profile ? (
    <TeacherStateBlock
      variant="error"
      title="Could not load profile"
      detail={loadError ?? undefined}
      actionLabel="Retry"
      onAction={onRetryLoad}
    />
  ) : activeTab === 'settings' ? (
    <TeacherSettingsPanels
      profile={profile}
      userId={userId}
      userRole={userRole}
      audioOrigin={audioOrigin}
      getAudioIdToken={getAudioIdToken}
      trackAction={trackAction}
      onSaveAlertPreferences={onSaveAlertPreferences}
      hasPendingDeletion={hasPendingDeletion}
      daysRemaining={daysRemaining}
      deletionProcessing={deletionProcessing}
      onRequestDeletion={onRequestDeletion}
      onCancelDeletion={onCancelDeletion}
    />
  ) : (
    <section
      className="teacher-profile-panel"
      aria-labelledby="teacher-profile-details-heading"
    >
      <div className="teacher-profile-panel-head">
        <h2 id="teacher-profile-details-heading">Identity &amp; contact details</h2>
      </div>
      <dl className="teacher-profile-kv-list">
        <div className="teacher-profile-kv-row">
          <dt className="teacher-profile-kv-label">Full name</dt>
          <dd className="teacher-profile-kv-value">{fullName}</dd>
          <div className="teacher-profile-kv-action">
            <button
              type="button"
              className="teacher-profile-btn teacher-profile-btn--compact"
              onClick={handleOpenEditDetails}
            >
              Edit
            </button>
          </div>
        </div>
        <div className="teacher-profile-kv-row">
          <dt className="teacher-profile-kv-label">School / Organization</dt>
          <dd className="teacher-profile-kv-value">
            {profile.school || 'Not specified'}
          </dd>
          <div className="teacher-profile-kv-action" />
        </div>
        <div className="teacher-profile-kv-row">
          <dt className="teacher-profile-kv-label">Role / Title</dt>
          <dd className="teacher-profile-kv-value">
            {profile.job || 'Not specified'}
          </dd>
          <div className="teacher-profile-kv-action" />
        </div>
        <div className="teacher-profile-kv-row">
          <dt className="teacher-profile-kv-label">Email</dt>
          <dd className="teacher-profile-kv-value">{email || 'Not specified'}</dd>
          <div className="teacher-profile-kv-action">
            {email && (
              <span className="teacher-profile-pill teacher-profile-pill--muted">
                Sign-in
              </span>
            )}
          </div>
        </div>
        <div className="teacher-profile-kv-row">
          <dt className="teacher-profile-kv-label">Phone</dt>
          <dd className="teacher-profile-kv-value teacher-profile-tnum">
            {profile.phone?.number
              ? `${profile.phone.countryCode} ${profile.phone.number}`
              : 'Not specified'}
          </dd>
          <div className="teacher-profile-kv-action" />
        </div>
        <div className="teacher-profile-kv-row">
          <dt className="teacher-profile-kv-label">Date of birth</dt>
          <dd className="teacher-profile-kv-value teacher-profile-tnum">
            {profile.dateOfBirth || 'Not specified'}
          </dd>
          <div className="teacher-profile-kv-action" />
        </div>
        <div className="teacher-profile-kv-row">
          <dt className="teacher-profile-kv-label">Address</dt>
          <dd className="teacher-profile-kv-value">
            {formatAddress(profile.address) === '--'
              ? 'Not specified'
              : formatAddress(profile.address)}
          </dd>
          <div className="teacher-profile-kv-action" />
        </div>
      </dl>
    </section>
  );

  return (
    <>
      <RecordDetailLayout
        route="PROFILE"
        pageTitle="Profile & Settings"
        documentTitle="Profile & Settings"
        mainClassName="teacher-profile-main"
        breadcrumbs={[
          { label: 'Home', route: 'TEACHER_HOME' },
          { label: activeTab === 'settings' ? 'Settings' : 'Profile' },
        ]}
        layoutAttrs={{ 'data-testid': 'profile-teacher-shell' }}
        backLabel={
          originState ? buildOriginBackLabel(originState, 'Home') : undefined
        }
        onBack={originState ? onBackToOrigin : undefined}
        navigationGuard={
          hasUnsavedChanges ? requestNavigationConfirmation : null
        }
        onLogout={onLogout}
        masthead={
          profile ? (
            <div className="teacher-profile-masthead">
              <button
                type="button"
                className="teacher-profile-avatar"
                onClick={handleOpenAvatarDialog}
                aria-label="Change profile photo"
              >
                {avatarUrl ? (
                  <img src={avatarUrl} alt={fullName} />
                ) : (
                  <span aria-hidden="true">{initials}</span>
                )}
              </button>
              <div className="teacher-profile-identity-meta">
                <div className="teacher-profile-name-row">
                  <h2>{fullName}</h2>
                  <span className="teacher-profile-pill teacher-profile-pill--sage">
                    {roleLabel}
                  </span>
                </div>
                {subtitleParts.length > 0 && (
                  <p className="teacher-profile-subline">
                    {subtitleParts.join(' \u00b7 ')}
                  </p>
                )}
              </div>
            </div>
          ) : undefined
        }
        actions={
          profile ? (
            <>
              <button
                type="button"
                className="teacher-profile-btn"
                onClick={handleOpenAvatarDialog}
              >
                Change photo
              </button>
              <button
                type="button"
                className="teacher-profile-btn teacher-profile-btn--primary"
                onClick={handleOpenEditDetails}
              >
                Edit details
              </button>
            </>
          ) : undefined
        }
        tabs={
          <TeacherUnderlineTabs
            ariaLabel="Account sections"
            activeId={activeTab}
            onChange={handleTabChange}
            items={[
              { id: 'profile', label: 'Profile' },
              { id: 'settings', label: 'Settings' },
            ]}
          />
        }
      >
        {body}
      </RecordDetailLayout>

      {profile && (
        <TeacherEditDetailsDialog
          opened={editOpen}
          profile={profile}
          saving={saving}
          onClose={() => {
            setEditOpen(false);
            setEditDirty(false);
          }}
          onSave={onSave}
          onDirtyChange={setEditDirty}
          trackAction={trackAction}
        />
      )}

      {profile && (
        <TeacherAvatarDialog
          opened={avatarOpen}
          userId={userId}
          currentAvatarUrl={avatarUrl}
          initials={initials}
          saving={saving}
          onClose={() => {
            setAvatarOpen(false);
            setAvatarDirty(false);
          }}
          onSave={onSave}
          onDirtyChange={setAvatarDirty}
          trackAction={trackAction}
        />
      )}

      <TeacherConfirmDialog
        open={discardOpen}
        title="Discard unsaved changes?"
        message="You have unsaved profile changes. Leaving now will discard them."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        tone="danger"
        onCancel={handleCancelDiscard}
        onConfirm={handleConfirmDiscard}
      />
    </>
  );
}
