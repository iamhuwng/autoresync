import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { clearCache, fetchWithCache } from '@/utils/errorHandling';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { toast } from '@/components/modern/ToastNotification';
import { resolveExternalAudioOrigin } from '@/services/externalAudioClient';
import {
  createTeacherOriginState,
  readTeacherOriginState,
} from '@/utils/teacherOriginState';
import {
  getTeacherSettingsFocusToken,
  isAlertPreferencesDeepLink,
  isExternalAudioDeepLink,
} from './teacher-profile/teacherProfileHelpers';
import { TeacherProfileView } from './TeacherProfileView';
import { StudentProfileView } from './StudentProfileView';

type NotificationPreferences = NonNullable<
  NonNullable<UserProfile['preferences']>['notifications']
>;

export function ProfilePage() {
  const { user, profile: authProfile, logout } = useAuth();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.profile);
  const location = useLocation();
  const { navigateTo } = useNavigation(
    authProfile?.role === 'super_admin' ? 'admin' : authProfile?.role === 'teacher' ? 'teacher' : 'student',
  );

  const audioOrigin =
    user && authProfile?.uid === user.uid
      ? resolveExternalAudioOrigin(authProfile)
      : null;
  const getAudioIdToken = useCallback(
    () => user?.getIdToken() ?? Promise.resolve(''),
    [user],
  );

  const originState = useMemo(
    () => readTeacherOriginState(location.state),
    [location.state],
  );
  const externalAudioDeepLink = useMemo(
    () => isExternalAudioDeepLink(location),
    [location],
  );
  const alertPreferencesDeepLink = useMemo(
    () => isAlertPreferencesDeepLink(location),
    [location],
  );
  const alertPreferencesFocusToken = useMemo(
    () => (alertPreferencesDeepLink ? getTeacherSettingsFocusToken(location) : undefined),
    [alertPreferencesDeepLink, location],
  );

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [hasPending, setHasPending] = useState(false);
  const [daysRemaining, setDaysRemaining] = useState<number | null>(null);
  const [deletionProcessing, setDeletionProcessing] = useState(false);

  const activeUidRef = useRef<string | undefined>(user?.uid);
  const loadRequestIdRef = useRef(0);
  const deletionRequestIdRef = useRef(0);
  activeUidRef.current = user?.uid;

  const validatedProfile =
    profile && user?.uid && (!profile.uid || profile.uid === user.uid)
      ? profile
      : null;

  const effectiveRole =
    authProfile?.uid === user?.uid ? authProfile?.role : validatedProfile?.role;
  const isTeacherSurface =
    effectiveRole === 'teacher'
    || effectiveRole === 'super_admin'
    || validatedProfile?.role === 'teacher'
    || validatedProfile?.role === 'super_admin';

  useEffect(() => {
    loadRequestIdRef.current += 1;
    deletionRequestIdRef.current += 1;
    setProfile(null);
    setLoadError(null);
    setHasPending(false);
    setDaysRemaining(null);
    setLoading(Boolean(user?.uid));
  }, [user?.uid]);

  const loadProfile = useCallback(
    async (forceRefresh = false) => {
      const targetUid = user?.uid;
      if (!targetUid) return;
      const requestId = ++loadRequestIdRef.current;
      setLoading(true);
      setLoadError(null);
      try {
        const data = await fetchWithCache(
          `profile-${targetUid}`,
          () => getProfile(targetUid),
          { ttl: 300000, forceRefresh },
        );
        if (
          requestId !== loadRequestIdRef.current
          || activeUidRef.current !== targetUid
        ) {
          return;
        }
        if (data && (!data.uid || data.uid === targetUid)) {
          setProfile(data);
        } else {
          setProfile(null);
          setLoadError('Profile record was not found.');
        }
      } catch (error) {
        if (
          requestId !== loadRequestIdRef.current
          || activeUidRef.current !== targetUid
        ) {
          return;
        }
        const message =
          'Failed to load profile. Please check your connection and try again.';
        setLoadError(message);
        toast.error(message);
        console.error('Failed to load profile:', error);
      } finally {
        if (
          requestId === loadRequestIdRef.current
          && activeUidRef.current === targetUid
        ) {
          setLoading(false);
        }
      }
    },
    [user?.uid],
  );

  const checkDeletionStatus = useCallback(async () => {
    const targetUid = user?.uid;
    if (!targetUid) return;
    const requestId = ++deletionRequestIdRef.current;
    try {
      const pending = await hasPendingDeletion(targetUid);
      if (
        requestId !== deletionRequestIdRef.current
        || activeUidRef.current !== targetUid
      ) {
        return;
      }
      setHasPending(pending);
      if (pending) {
        const days = await getDaysUntilDeletion(targetUid);
        if (
          requestId !== deletionRequestIdRef.current
          || activeUidRef.current !== targetUid
        ) {
          return;
        }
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

  const handleTeacherSave = useCallback(
    async (
      data: Partial<UserProfile>,
      successMessage = 'Profile updated.',
    ): Promise<boolean> => {
      if (!user?.uid) return false;
      setSaving(true);
      try {
        let lastError: unknown;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            await updateProfile(user.uid, data);
            lastError = undefined;
            break;
          } catch (error) {
            lastError = error;
          }
        }
        if (lastError) {
          throw lastError;
        }
        setProfile((current) => (current ? { ...current, ...data } : current));
        await loadProfile(true);
        toast.success(successMessage);
        return true;
      } catch (error) {
        console.error('Failed to update teacher profile:', error);
        toast.error('Could not save your changes. Please try again.');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [loadProfile, user?.uid],
  );

  const handleSaveAlertPreferences = useCallback(
    async (notifications: NotificationPreferences): Promise<void> => {
      if (!user?.uid) return;
      const nextPreferences = {
        ...(profile?.preferences || {}),
        notifications,
      };
      await updateProfile(user.uid, { preferences: nextPreferences });
      clearCache(`profile-${user.uid}`);
      setProfile((current) =>
        current
          ? {
              ...current,
              preferences: nextPreferences,
            }
          : current,
      );
    },
    [profile?.preferences, user?.uid],
  );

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

  const handleRequestDeletion = useCallback(async (): Promise<boolean> => {
    if (!user?.uid) return false;
    setDeletionProcessing(true);
    try {
      await requestDeletion(user.uid, 'User requested via profile page');
      toast.success(
        'Account deletion scheduled. You can cancel within 30 days.',
      );
      await checkDeletionStatus();
      return true;
    } catch (error) {
      console.error('Failed to request deletion:', error);
      toast.error('Failed to request account deletion. Please try again.');
      return false;
    } finally {
      setDeletionProcessing(false);
    }
  }, [checkDeletionStatus, user?.uid]);

  const handleCancelDeletion = useCallback(async (): Promise<void> => {
    if (!user?.uid) return;
    setDeletionProcessing(true);
    try {
      await cancelDeletion(user.uid);
      toast.success('Account deletion cancelled.');
      await checkDeletionStatus();
    } catch (error) {
      console.error('Failed to cancel deletion:', error);
      toast.error('Failed to cancel deletion. Please try again.');
    } finally {
      setDeletionProcessing(false);
    }
  }, [checkDeletionStatus, user?.uid]);

  const handleBackToOrigin = useCallback(() => {
    if (!originState) return;
    navigateTo(originState.originRoute, originState.originParams, {
      state: createTeacherOriginState(originState),
      userInitiated: true,
      reason: 'teacher_profile_back_to_origin',
    });
  }, [navigateTo, originState]);

  const handleTeacherLogout = useCallback(async () => {
    await logout();
    navigateTo('LOGIN_PAGE', undefined, {
      userInitiated: true,
      reason: 'teacher_logout',
      replace: true,
    });
  }, [logout, navigateTo]);

  if (isTeacherSurface) {
    return (
      <TeacherProfileView
        key={user?.uid ?? 'teacher-anon'}
        userId={user?.uid}
        userRole={
          effectiveRole === 'super_admin' || validatedProfile?.role === 'super_admin'
            ? 'super_admin'
            : 'teacher'
        }
        userDisplayName={
          validatedProfile?.displayName || user?.displayName || user?.email || undefined
        }
        userEmail={validatedProfile?.email || user?.email || undefined}
        userAvatarUrl={
          validatedProfile?.avatarUrl || validatedProfile?.photoURL || user?.photoURL || undefined
        }
        profile={validatedProfile}
        loading={loading}
        loadError={loadError}
        saving={saving}
        hasPendingDeletion={hasPending}
        daysRemaining={daysRemaining}
        deletionProcessing={deletionProcessing}
        audioOrigin={audioOrigin}
        initialTab={
          externalAudioDeepLink || alertPreferencesDeepLink ? 'settings' : 'profile'
        }
        focusExternalAudio={externalAudioDeepLink}
        focusAlertPreferences={alertPreferencesDeepLink}
        alertPreferencesFocusToken={alertPreferencesFocusToken}
        originState={originState}
        onBackToOrigin={originState ? handleBackToOrigin : undefined}
        onRetryLoad={() => {
          void loadProfile(true);
        }}
        onSave={handleTeacherSave}
        onSaveAlertPreferences={handleSaveAlertPreferences}
        onRequestDeletion={handleRequestDeletion}
        onCancelDeletion={handleCancelDeletion}
        onLogout={handleTeacherLogout}
        getAudioIdToken={getAudioIdToken}
        trackAction={trackAction}
      />
    );
  }

  const isConfirmedStudent =
    effectiveRole === 'student'
    || (!isTeacherSurface && validatedProfile?.role === 'student');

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
      key={user?.uid ?? 'student-anon'}
      userId={user?.uid}
      profile={validatedProfile}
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
