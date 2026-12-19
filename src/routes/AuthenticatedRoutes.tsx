import React from 'react';
import { Navigate, useRoutes, type RouteObject } from 'react-router-dom';
import { lazyWithRetry } from '../utils/lazyWithRetry.ts';
import { useAuth } from '../hooks/useAuth';
import { auth, database } from '../services/firebaseCore';
import { reportingService } from '../services/reportingService';
import { useDeferredIdleTask } from '../core/platform/hooks/useDeferredIdleTask.ts';
import PrivateRoute from '../components/PrivateRoute.jsx';
import type { FeatureId } from '../config/featureRegistry.ts';
import { LEGACY_REDIRECTS } from '../constants/routeManifest.ts';
import { ROUTES } from '../constants/routes.ts';
import AuthenticatedChrome from './AuthenticatedChrome.tsx';
import { withTrackedRoute } from './routeHelpers.tsx';

const ProfilePage = lazyWithRetry(() => import('../components/profile/ProfilePage.tsx'));
const StudentShellDataProvider = lazyWithRetry(() =>
  import('../context/StudentShellDataContext.tsx').then((mod) => ({
    default: mod.StudentShellDataProvider,
  }))
);
const ResultDetailPage = lazyWithRetry(() => import('../pages/ResultDetailPage.tsx'));
const AdminRoleRoutes = lazyWithRetry(() => import('./AdminRoleRoutes.tsx'));
const TeacherRoleRoutes = lazyWithRetry(() => import('./TeacherRoleRoutes.tsx'));
const StudentRoleRoutes = lazyWithRetry(() => import('./StudentRoleRoutes.tsx'));

function extractPathname(destination?: string | null): string {
  if (!destination) return '';
  const withoutHash = destination.split('#')[0] ?? '';
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  if (withoutQuery.length > 1) {
    return withoutQuery.replace(/\/+$/, '');
  }
  return withoutQuery;
}

export async function preloadAuthenticatedTarget(
  role?: string | null,
  destination?: string | null,
): Promise<void> {
  const pathname = extractPathname(destination);

  if (pathname === '/profile') {
    const tasks: Array<Promise<unknown>> = [
      Promise.resolve(ProfilePage.preload?.()).catch(() => {}),
    ];
    if (role === 'student') {
      tasks.push(Promise.resolve(StudentShellDataProvider.preload?.()).catch(() => {}));
    }
    await Promise.all(tasks);
    return;
  }

  if (/^\/result\/[^/]+$/.test(pathname)) {
    await Promise.resolve(ResultDetailPage.preload?.()).catch(() => {});
    return;
  }

  if (role === 'student') {
    const isDefaultStudentDashboard =
      !pathname
      || pathname === LEGACY_REDIRECTS.STUDENT_ROOT.from
      || pathname === ROUTES.STUDENT_DASHBOARD;
    const dashboardWarmup = isDefaultStudentDashboard
      ? import('../pages/StudentDashboardPage.jsx').catch(() => {})
      : null;

    const studentRoleMod = await Promise.resolve(StudentRoleRoutes.preload?.()).catch(() => undefined);
    await Promise.all([
      dashboardWarmup,
      Promise.resolve(studentRoleMod?.preloadStudentRoute?.(destination ?? pathname)).catch(() => {}),
    ]);
    return;
  }

  if (role === 'teacher') {
    const isDefaultTeacherHome = !pathname || pathname === '/teacher/home';
    const teacherHomeWarmup = isDefaultTeacherHome
      ? import('../pages/TeacherHomePage').catch(() => {})
      : null;

    const teacherRoleMod = await Promise.resolve(TeacherRoleRoutes.preload?.()).catch(() => undefined);
    await Promise.all([
      teacherHomeWarmup,
      Promise.resolve(teacherRoleMod?.preloadTeacherRoute?.(pathname)).catch(() => {}),
    ]);
    return;
  }

  if (role === 'super_admin') {
    const isDefaultAdminDashboard =
      !pathname
      || pathname === LEGACY_REDIRECTS.ADMIN_ROOT.from
      || pathname === ROUTES.ADMIN_OVERVIEW
      || pathname === LEGACY_REDIRECTS.ADMIN_DASHBOARD.from;
    const adminDashboardWarmup = isDefaultAdminDashboard
      ? import('../pages/AdminDashboardPage.tsx').catch(() => {})
      : null;

    const adminRoleMod = await Promise.resolve(AdminRoleRoutes.preload?.()).catch(() => undefined);
    await Promise.all([
      adminDashboardWarmup,
      Promise.resolve(adminRoleMod?.preloadAdminRoute?.(pathname)).catch(() => {}),
    ]);
  }
}

function RoleAwareProfileRoute() {
  const { profile } = useAuth();
  if (profile?.role === 'student') {
    return (
      <StudentShellDataProvider>
        <ProfilePage />
      </StudentShellDataProvider>
    );
  }
  return <ProfilePage />;
}

function asProtectedPage(
  children: React.ReactNode,
  featureName?: FeatureId,
  allowedRoles: string[] = []
) {
  return (
    <PrivateRoute allowedRoles={allowedRoles}>
      {withTrackedRoute(children, featureName)}
    </PrivateRoute>
  );
}

function RoleScopedRoutes() {
  const { profile } = useAuth();

  if (profile?.role === 'super_admin') {
    return <AdminRoleRoutes />;
  }

  if (profile?.role === 'teacher') {
    return <TeacherRoleRoutes />;
  }

  if (profile?.role === 'student') {
    return <StudentRoleRoutes />;
  }

  return <Navigate to={ROUTES.LOGIN} replace />;
}

export function createAuthenticatedRoutes(): RouteObject[] {
  return [
    {
      path: ROUTES.PROFILE,
      element: asProtectedPage(<RoleAwareProfileRoute />, 'profile'),
    },
    {
      path: ROUTES.RESULT_DETAIL,
      element: asProtectedPage(<ResultDetailPage />, 'results', ['student', 'teacher', 'super_admin']),
    },
    {
      path: '*',
      element: (
        <PrivateRoute>
          <RoleScopedRoutes />
        </PrivateRoute>
      ),
    },
  ];
}

export default function AuthenticatedRoutes() {
  const { user } = useAuth();

  useDeferredIdleTask(
    () => {
      if (!user?.uid) {
        return;
      }

      void reportingService.initAuthenticated(auth, database);
    },
    {
      enabled: Boolean(user?.uid),
      timeoutMs: 1500,
    }
  );

  const routedContent = useRoutes(createAuthenticatedRoutes());

  return (
    <AuthenticatedChrome>
      {routedContent}
    </AuthenticatedChrome>
  );
}
