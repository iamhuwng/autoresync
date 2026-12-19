import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { useRouteQuery } from '../hooks/useRouteQuery';
import {
  redeemTeacherInvite,
  TEACHER_INVITE_PERMISSION_DENIED_MESSAGE,
} from '../services/invitationService';
import { ROUTES } from '../constants/routes';
import { normalizeTeacherInviteCode } from '../constants/teacherInviteCode';
import { isPermissionDeniedError } from '../utils/rtdbAccessLost';
import { clearAcademicRecordCachesForStudent } from '../components/student/academic-record/academicRecordCache';
import { clearStudentAgendaCache } from '../services/studentAgenda.service';
import { clearStudentMaterialSearchCache } from '../services/studentMaterialSearch.service';
import { Card, CardBody, Button, Input } from '../components/modern';
import { IconArrowLeft } from '@tabler/icons-react';

type InviteFallbackRoute =
  | 'STUDENT_DASHBOARD'
  | 'TEACHER_HOME'
  | 'ADMIN_OVERVIEW'
  | 'LOGIN_PAGE';

function getRoleFallbackRoute(role?: string): InviteFallbackRoute {
  switch (role) {
    case 'student':
      return 'STUDENT_DASHBOARD';
    case 'teacher':
      return 'TEACHER_HOME';
    case 'super_admin':
      return 'ADMIN_OVERVIEW';
    default:
      return 'LOGIN_PAGE';
  }
}

const TeacherInvitePage: React.FC = () => {
  const { navigateTo } = useAppNavigate();
  const location = useLocation();
  const [inviteQuery] = useRouteQuery('TEACHER_INVITE');
  const { user, profile, loading } = useAuth();
  const [inviteCode, setInviteCode] = useState<string>(() => inviteQuery.normalizedCode);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteSuccess, setInviteSuccess] = useState<boolean>(false);
  const [processingInvite, setProcessingInvite] = useState<boolean>(false);
  const redirectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (inviteQuery.normalizedCode) {
      setInviteCode((current) => current || inviteQuery.normalizedCode);
    }
  }, [inviteQuery.normalizedCode]);

  useEffect(() => () => {
    if (redirectTimerRef.current !== null) {
      window.clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
  }, []);

  const handleSignInClick = () => {
    const validCode = normalizeTeacherInviteCode(inviteCode) ?? '';
    const normalizedFromSearch = validCode
      ? `?code=${encodeURIComponent(validCode)}`
      : location.search;

    navigateTo('LOGIN_PAGE', undefined, {
      query: validCode ? { invite: validCode } : undefined,
      state: {
        from: {
          pathname: location.pathname,
          search: normalizedFromSearch,
          hash: location.hash,
        },
      },
    });
  };

  const handleBack = () => {
    navigateTo(getRoleFallbackRoute(profile?.role));
  };

  const handleRedeemInvite = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (!user || !profile) {
      setInviteError('Please sign in first');
      return;
    }

    const normalizedCode = inviteCode.trim().toUpperCase();
    if (!normalizedCode) {
      setInviteError('Please enter an invitation code');
      return;
    }

    setInviteError(null);
    setProcessingInvite(true);

    try {
      const result = await redeemTeacherInvite(normalizedCode, user.uid);

      if (result.success) {
        clearAcademicRecordCachesForStudent(user.uid);
        clearStudentAgendaCache(user.uid);
        clearStudentMaterialSearchCache(user.uid);
        setInviteSuccess(true);
        setInviteCode('');
        if (typeof user.getIdToken === 'function') {
          await user.getIdToken(true).catch(() => undefined);
        }
        if (redirectTimerRef.current !== null) {
          window.clearTimeout(redirectTimerRef.current);
        }
        redirectTimerRef.current = window.setTimeout(() => {
          redirectTimerRef.current = null;
          window.location.assign(ROUTES.TEACHER_HOME);
        }, 2000);
      } else if (result.code === 'PERMISSION_DENIED' || isPermissionDeniedError(result.error)) {
        setInviteError(result.error || TEACHER_INVITE_PERMISSION_DENIED_MESSAGE);
      } else {
        setInviteError(result.error || 'Failed to redeem invitation code');
      }
    } catch (error) {
      console.error('Invite redemption error:', error);
      if (isPermissionDeniedError(error)) {
        setInviteError(TEACHER_INVITE_PERMISSION_DENIED_MESSAGE);
      } else {
        setInviteError('An error occurred while redeeming the code');
      }
    } finally {
      setProcessingInvite(false);
    }
  };

  // Show loading state while auth is loading
  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem', background: 'linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%)' }}>
        <Card variant="glass">
          <CardBody>
            <div style={{ textAlign: 'center', padding: '2rem' }}>
              <p style={{ margin: 0, color: '#334155', fontSize: '1rem', fontWeight: 600 }}>Loading...</p>
            </div>
          </CardBody>
        </Card>
      </div>
    );
  }

  // Check success before role checks so AuthContext live role flip doesn't flash Access Denied
  if (inviteSuccess) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem', background: 'linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%)' }}>
        <Card variant="glass">
          <CardBody>
            <div style={{ padding: '1rem', borderRadius: '0.9rem', background: 'rgba(240, 253, 244, 0.95)', border: '1px solid rgba(34, 197, 94, 0.2)', color: '#166534' }}>
              <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Success!</div>
              <div>You've been upgraded to a teacher account! Redirecting to your dashboard...</div>
            </div>
          </CardBody>
        </Card>
      </div>
    );
  }

  // Redirect if not a student
  if (profile && profile.role !== 'student') {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem', background: 'linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%)' }}>
        <Card variant="glass">
          <CardBody>
            <div style={{ padding: '1rem', borderRadius: '0.9rem', background: 'rgba(254, 249, 195, 0.8)', border: '1px solid rgba(234, 179, 8, 0.22)', color: '#854d0e' }}>
              <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Access Denied</div>
              <div>This page is only available for student accounts. You are currently logged in as a {profile.role}.</div>
            </div>
            <Button
              variant="primary"
              style={{ marginTop: '1rem' }}
              onClick={handleBack}
            >
              <IconArrowLeft size={16} style={{ marginRight: '0.5rem' }} />
              Go Back
            </Button>
          </CardBody>
        </Card>
      </div>
    );
  }

  // Require both Firebase Auth user and completed profile before allowing redemption
  if (!user || !profile) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem', background: 'linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%)' }}>
        <Card variant="glass">
          <CardBody>
            <div style={{ padding: '1rem', borderRadius: '0.9rem', background: 'rgba(254, 242, 242, 0.95)', border: '1px solid rgba(239, 68, 68, 0.18)', color: '#991b1b' }}>
              <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Not Signed In</div>
              <div>Please sign in to redeem a teacher invitation code.</div>
            </div>
            <Button
              variant="primary"
              style={{ marginTop: '1rem' }}
              onClick={handleSignInClick}
            >
              Sign In
            </Button>
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem', background: 'linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%)' }}>
      <Card variant="glass">
        <CardBody>
          <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
            <h1 style={{ margin: 0, fontSize: '1.8rem', fontWeight: 800, color: '#0f172a' }}>
              Become a Teacher
            </h1>
            <p style={{ margin: '0.75rem 0 0', color: '#64748b', lineHeight: 1.6 }}>
              Have a teacher invitation code? Enter it below to upgrade your account.
            </p>
          </div>

          <form onSubmit={handleRedeemInvite}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {inviteError && (
                <div style={{ padding: '1rem', borderRadius: '0.9rem', background: 'rgba(254, 242, 242, 0.95)', border: '1px solid rgba(239, 68, 68, 0.18)', color: '#991b1b', position: 'relative' }}>
                  <button
                    type="button"
                    aria-label="Dismiss invite error"
                    onClick={() => setInviteError(null)}
                    style={{ position: 'absolute', top: '0.75rem', right: '0.8rem', border: 'none', background: 'transparent', color: '#991b1b', cursor: 'pointer', fontSize: '1rem' }}
                  >
                    x
                  </button>
                  <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Error</div>
                  <div>{inviteError}</div>
                </div>
              )}

              <Input
                label="Invitation Code"
                placeholder="ABC123"
                value={inviteCode}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setInviteCode(e.target.value.toUpperCase())}
                disabled={processingInvite}
                style={{ textTransform: 'uppercase', letterSpacing: '0.1em' }}
                required
              />

              <Button
                type="submit"
                variant="primary"
                size="lg"
                fullWidth
                loading={processingInvite}
                disabled={!inviteCode.trim() || processingInvite}
              >
                {processingInvite ? 'Redeeming...' : 'Redeem Code'}
              </Button>

              <Button
                variant="glass"
                size="sm"
                onClick={handleBack}
              >
                <IconArrowLeft size={16} style={{ marginRight: '0.5rem' }} />
                Back to Dashboard
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>
    </div>
  );
};

export default TeacherInvitePage;
