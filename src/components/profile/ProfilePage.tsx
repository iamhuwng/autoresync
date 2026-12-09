import { useCallback, useEffect, useState, useRef } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ROUTES } from '@/constants/routes';
import { STUDENT_EXTERNAL_NOTIFICATIONS_SECTION_ID } from '@/components/notifications/external/externalNotificationUiHelpers';
import { getProfile, updateProfile } from '@/services/profileService';
import { useAuth } from '@/contexts/AuthContext';
import { useNavigation } from '@/hooks/useNavigation';
import type { UserProfile } from '@/types/user.types';
import {
  cancelDeletion,
  getDaysUntilDeletion,
  hasPendingDeletion,
  requestDeletion,
} from '@/services/accountDeletionService';
import {
  fetchWithCache,
  retryWithFeedback,
  showErrorToast,
  showSuccessToast,
} from '@/utils/errorHandling';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { toast } from '@/components/modern/ToastNotification';
import { resolveExternalAudioOrigin } from '@/services/externalAudioClient';
import { TeacherProfileView } from './TeacherProfileView';
import { StudentProfileView } from './StudentProfileView';

function SvgTrash({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  );
}

function SvgAlertTriangle({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

const teacherDialogStyles: Record<string, React.CSSProperties> = {
  dialog: {
    border: 'none',
    borderRadius: 16,
    padding: '28px 24px',
    maxWidth: 480,
    width: '90%',
    boxShadow: '0 8px 32px rgba(0,0,0,0.12)',
  },
  dialogTitle: {
    margin: 0,
    fontSize: '1.125rem',
    fontWeight: 700,
    color: '#2b3437',
  },
  outlineButton: {
    backgroundColor: 'transparent',
    color: '#586064',
    borderRadius: 4,
    padding: '10px 16px',
    fontWeight: 700,
    border: '1px solid #abb3b7',
    cursor: 'pointer',
    fontSize: '0.6875rem',
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  dangerButton: {
    backgroundColor: '#fff2f2',
    color: '#9e3f4e',
    borderRadius: 4,
    padding: '10px 16px',
    fontWeight: 600,
    border: '1px solid rgba(158, 63, 78, 0.20)',
    cursor: 'pointer',
    fontSize: '0.6875rem',
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
};

export function ProfilePage() {
  const { user, profile: authProfile, logout } = useAuth();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.profile);
  const audioOrigin = user && authProfile?.uid === user.uid ? resolveExternalAudioOrigin(authProfile) : null;
  const getAudioIdToken = useCallback(() => user?.getIdToken() ?? Promise.resolve(''), [user]);
  const { navigateTo } = useNavigation(
    authProfile?.role === 'teacher' || authProfile?.role === 'super_admin' ? 'teacher' : 'student',
  );
  const location = useLocation();

  const wantsExternalAudioTab = (loc: ReturnType<typeof useLocation>) => {
    const state = loc.state as { section?: string } | null | undefined;
    if (state?.section === 'external-audio') return true;
    if (loc.hash === '#external-audio') return true;
    return new URLSearchParams(loc.search).get('tab') === 'external-audio';
  };

  const [activeSection, setActiveSection] = useState<'profile' | 'external-audio'>(() =>
    wantsExternalAudioTab(location) ? 'external-audio' : 'profile',
  );

  useEffect(() => {
    if (wantsExternalAudioTab(location)) {
      setActiveSection('external-audio');
    }
  }, [location]);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hasPending, setHasPending] = useState(false);
  const [daysRemaining, setDaysRemaining] = useState<number | null>(null);
  const [deletionModalOpen, setDeletionModalOpen] = useState(false);
  const [deletionProcessing, setDeletionProcessing] = useState(false);

  const dialogRef = useRef<HTMLDialogElement>(null);

  const effectiveRole = authProfile?.uid === user?.uid ? authProfile?.role : profile?.role;
  const isTeacherSurface =
    effectiveRole === 'teacher'
    || effectiveRole === 'super_admin'
    || profile?.role === 'teacher'
    || profile?.role === 'super_admin';

  const loadProfile = useCallback(async (forceRefresh = false) => {
    if (!user?.uid) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchWithCache(
        `profile-${user.uid}`,
        () => getProfile(user.uid),
        { ttl: 300000, forceRefresh },
      );
      if (data) {
        setProfile(data);
      } else {
        setLoadError('Profile record was not found.');
      }
    } catch (error) {
      setLoadError('Failed to load profile. Please check your connection and try again.');
      showErrorToast('Failed to load profile', 'Please check your connection and try again');
      console.error('Failed to load profile:', error);
    } finally {
      setLoading(false);
    }
  }, [user?.uid]);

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
    if (!user?.uid) return;
    void loadProfile();
  }, [loadProfile, user?.uid]);

  useEffect(() => {
    if (!user?.uid || !isTeacherSurface) return;
    void checkDeletionStatus();
  }, [checkDeletionStatus, isTeacherSurface, user?.uid]);

  useEffect(() => {
    if (!isTeacherSurface) return;
    if (deletionModalOpen) {
      dialogRef.current?.showModal();
    } else {
      dialogRef.current?.close();
    }
  }, [deletionModalOpen, isTeacherSurface]);

  const handleTeacherSave = async (data: Partial<UserProfile>) => {
    if (!user?.uid) return;
    setSaving(true);
    try {
      await retryWithFeedback(
        () => updateProfile(user.uid, data),
        'Save Profile',
        { maxAttempts: 3, delayMs: 1000 },
      );
      await loadProfile(true);
      setEditMode(false);
      showSuccessToast('Profile saved', 'Your changes have been saved successfully');
    } catch (error) {
      console.error('Failed to update profile:', error);
    } finally {
      setSaving(false);
    }
  };

  const handleStudentSaveFields = async (
    fields: Partial<UserProfile>,
    successMessage: string,
  ): Promise<boolean> => {
    if (!user?.uid) return false;
    setSaving(true);
    try {
      await updateProfile(user.uid, fields);
      setProfile((prev) => (prev ? { ...prev, ...fields } : prev));
      await loadProfile(true);
      toast.success(successMessage);
      return true;
    } catch (error) {
      console.error('Failed to update student profile:', error);
      toast.error('Could not save your changes. Please try again.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleRequestDeletion = async () => {
    if (!user?.uid) return;
    setDeletionProcessing(true);
    try {
      await requestDeletion(user.uid, 'User requested via profile page');
      showSuccessToast(
        'Deletion Requested',
        'Your account will be permanently deleted in 30 days. You can cancel this at any time.',
      );
      setDeletionModalOpen(false);
      await checkDeletionStatus();
    } catch (error) {
      console.error('Failed to request deletion:', error);
      showErrorToast('Error', 'Failed to request account deletion. Please try again.');
    } finally {
      setDeletionProcessing(false);
    }
  };

  const handleCancelDeletion = async () => {
    if (!user?.uid) return;
    setDeletionProcessing(true);
    try {
      await cancelDeletion(user.uid);
      showSuccessToast('Deletion Cancelled', 'Your account deletion has been cancelled.');
      await checkDeletionStatus();
    } catch (error) {
      console.error('Failed to cancel deletion:', error);
      showErrorToast('Error', 'Failed to cancel deletion. Please try again.');
    } finally {
      setDeletionProcessing(false);
    }
  };

  if (isTeacherSurface) {
    const deletionDialog = (
      <dialog
        ref={dialogRef}
        onClose={() => setDeletionModalOpen(false)}
        style={teacherDialogStyles.dialog}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h3 style={teacherDialogStyles.dialogTitle}>Delete Account</h3>
          <div
            style={{
              background: '#fff2f2',
              borderRadius: 8,
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              color: '#9e3f4e',
              fontSize: '0.875rem',
            }}
          >
            <SvgAlertTriangle size={20} />
            <span>
              Your account will be scheduled for permanent deletion in 30 days.
              During this period, you can cancel the deletion.
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginTop: 8 }}>
            <button
              type="button"
              style={teacherDialogStyles.outlineButton}
              onClick={() => setDeletionModalOpen(false)}
              disabled={deletionProcessing}
            >
              Cancel
            </button>
            <button
              type="button"
              style={teacherDialogStyles.dangerButton}
              onClick={handleRequestDeletion}
              disabled={deletionProcessing}
            >
              <SvgTrash size={16} /> Confirm Deletion
            </button>
          </div>
        </div>
      </dialog>
    );

    return (
      <>
        <TeacherProfileView
          userId={user?.uid}
          userRole={effectiveRole === 'super_admin' || profile?.role === 'super_admin' ? 'super_admin' : 'teacher'}
          userDisplayName={profile?.displayName || user?.displayName || user?.email || undefined}
          userEmail={profile?.email || user?.email || undefined}
          userAvatarUrl={profile?.avatarUrl || profile?.photoURL || user?.photoURL || undefined}
          profile={profile}
          loading={loading}
          editMode={editMode}
          saving={saving}
          hasPendingDeletion={hasPending}
          daysRemaining={daysRemaining}
          deletionProcessing={deletionProcessing}
          audioOrigin={audioOrigin}
          activeSection={activeSection}
          onSelectSection={(next) => {
            if (next === 'external-audio' && activeSection !== 'external-audio') {
              trackAction('externalAudioOpen');
            } else if (next === 'profile' && activeSection === 'external-audio') {
              trackAction('externalAudioClose');
            }
            setActiveSection(next);
          }}
          onEditStart={() => setEditMode(true)}
          onEditCancel={() => setEditMode(false)}
          onSave={handleTeacherSave}
          onOpenDeletionModal={() => setDeletionModalOpen(true)}
          onCancelDeletion={handleCancelDeletion}
          onLogout={async () => {
            await logout();
            navigateTo('LOGIN', {}, { reason: 'teacher_logout', replace: true });
          }}
          getAudioIdToken={getAudioIdToken}
          trackAction={trackAction}
        />
        {deletionDialog}
      </>
    );
  }

  const isConfirmedStudent =
    effectiveRole === 'student' || (!isTeacherSurface && profile?.role === 'student');

  if (
    isConfirmedStudent
    && location.hash === `#${STUDENT_EXTERNAL_NOTIFICATIONS_SECTION_ID}`
  ) {
    return (
      <Navigate
        to={`${ROUTES.STUDENT_SETTINGS}#${STUDENT_EXTERNAL_NOTIFICATIONS_SECTION_ID}`}
        replace
      />
    );
  }

  return (
    <StudentProfileView
      userId={user?.uid}
      profile={profile}
      loading={loading}
      loadError={loadError}
      saving={saving}
      onRetryLoad={() => {
        void loadProfile(true);
      }}
      onSaveFields={handleStudentSaveFields}
      trackAction={trackAction}
    />
  );
}

export default ProfilePage;
