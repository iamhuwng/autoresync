import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { studentResumeService } from '../services/studentResume.service';
import {
  STUDENT_HOME_PAGE_LOAD_NONCE,
  buildIntentionalHomeVisitState,
  type ResumeBootstrapLocationState,
} from './studentHomeVisitState';

export { STUDENT_HOME_PAGE_LOAD_NONCE, buildIntentionalHomeVisitState };

const STUDENT_RESUME_ENTRY_PATHS = new Set(['/student', '/student/dashboard']);

// Per-page-load guard: resets automatically on browser reload (cold-start recovery works),
// while preventing repeated auto-redirects during in-app SPA navigation (HM-9).
const bootstrappedUsersInPageLoad = new Set<string>();

export function resetStudentResumeBootstrapForTests(): void {
  bootstrappedUsersInPageLoad.clear();
}

export default function StudentResumeBootstrap() {
  const location = useLocation();
  const { user, loading } = useAuth();
  const { navigateTo } = useNavigation('student');
  const [checking, setChecking] = useState(true);

  const locationState = (location.state as ResumeBootstrapLocationState | null) ?? null;
  const isIntentionalHomeVisit =
    locationState?.intentionalHomeVisit === true
    && (!locationState.homeVisitNonce || locationState.homeVisitNonce === STUDENT_HOME_PAGE_LOAD_NONCE);

  useEffect(() => {
    if (loading) {
      return;
    }

    if (!user?.uid || !STUDENT_RESUME_ENTRY_PATHS.has(location.pathname)) {
      setChecking(false);
      return;
    }

    if (isIntentionalHomeVisit || bootstrappedUsersInPageLoad.has(user.uid)) {
      bootstrappedUsersInPageLoad.add(user.uid);
      setChecking(false);
      return;
    }

    let cancelled = false;

    void (async () => {
      try {
        const resumeTarget = await studentResumeService.resolveResume(user.uid);
        if (cancelled) return;
        bootstrappedUsersInPageLoad.add(user.uid);
        if (resumeTarget) {
          navigateTo(resumeTarget.route, resumeTarget.params, {
            replace: true,
            state: resumeTarget.state,
            reason: 'student_activity_resume',
          });
          return;
        }
      } catch (error) {
        if (!cancelled) {
          bootstrappedUsersInPageLoad.add(user.uid);
        }
        console.warn('[StudentResumeBootstrap] Failed to resolve student resume:', error);
      }

      if (!cancelled) {
        setChecking(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isIntentionalHomeVisit, loading, location.pathname, navigateTo, user?.uid]);

  if (loading || (checking && STUDENT_RESUME_ENTRY_PATHS.has(location.pathname))) {
    return null;
  }

  return null;
}
