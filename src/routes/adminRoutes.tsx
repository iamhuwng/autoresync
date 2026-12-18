import React from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router-dom';
import { lazyWithRetry } from '../utils/lazyWithRetry.ts';
import PrivateRoute from '../components/PrivateRoute.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { FEATURE_IDS, type FeatureId } from '../config/featureRegistry.ts';
import { ROUTES } from '../constants/routes.ts';
import { withTrackedRoute } from './routeHelpers.tsx';

const AdminDashboardPage = lazyWithRetry(() => import('../pages/AdminDashboardPage.tsx'));
const AdminMaterialsPage = lazyWithRetry(() => import('../pages/AdminMaterialsPage.tsx'));
const AdminSessionsPage = lazyWithRetry(() => import('../pages/AdminSessionsPage.tsx'));
const AdminCoursesPage = lazyWithRetry(() => import('../pages/AdminCoursesPage.tsx'));
const AdminClassesPage = lazyWithRetry(() => import('../pages/AdminClassesPage.tsx'));
const AdminSettingsPage = lazyWithRetry(() => import('../pages/AdminSettingsPage.tsx'));
const AdminBackupPage = lazyWithRetry(() => import('../pages/AdminBackupPage.tsx'));
const AdminReportsPage = lazyWithRetry(() => import('../pages/AdminReportsPage.tsx'));
const AdminUserManagementPage = lazyWithRetry(() => import('../pages/AdminUserManagementPage.jsx'));

function normalizeAdminPathname(raw?: string | null): string {
  if (!raw) return '';
  const withoutHash = raw.split('#')[0] ?? '';
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  if (withoutQuery.length > 1) {
    return withoutQuery.replace(/\/+$/, '');
  }
  return withoutQuery;
}

function RouteErrorBoundary({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  return <ErrorBoundary resetKey={location.key}>{children}</ErrorBoundary>;
}

export async function preloadAdminRoute(pathname?: string): Promise<void> {
  const normalized = normalizeAdminPathname(pathname);
  let target: { preload?: () => Promise<unknown> } = AdminDashboardPage;

  if (!normalized || normalized === ROUTES.ADMIN_OVERVIEW || normalized === ROUTES.ADMIN_DASHBOARD) {
    target = AdminDashboardPage;
  } else if (normalized === ROUTES.ADMIN_PEOPLE || normalized === ROUTES.ADMIN_USERS) {
    target = AdminUserManagementPage;
  } else if (normalized === ROUTES.ADMIN_ACADEMICS || normalized === ROUTES.ADMIN_CLASSES) {
    target = AdminClassesPage;
  } else if (normalized === ROUTES.ADMIN_COURSES) {
    target = AdminCoursesPage;
  } else if (normalized === ROUTES.ADMIN_MATERIALS) {
    target = AdminMaterialsPage;
  } else if (normalized === ROUTES.ADMIN_SESSIONS) {
    target = AdminSessionsPage;
  } else if (normalized === ROUTES.ADMIN_HEALTH || normalized === ROUTES.ADMIN_REPORTS) {
    target = AdminReportsPage;
  } else if (normalized === ROUTES.ADMIN_BACKUP) {
    target = AdminBackupPage;
  } else if (normalized === ROUTES.ADMIN_SETTINGS || normalized === ROUTES.ADMIN_MIGRATION) {
    target = AdminSettingsPage;
  }

  await Promise.resolve(target.preload?.()).catch(() => {});
}

function asAdminPage(children: React.ReactNode, featureName: FeatureId = FEATURE_IDS.adminPanel) {
  return (
    <PrivateRoute allowedRoles={['super_admin']}>
      <RouteErrorBoundary>
        {withTrackedRoute(children, featureName)}
      </RouteErrorBoundary>
    </PrivateRoute>
  );
}

export const adminRoutes: RouteObject[] = [
  {
    path: '/admin',
    element: <Navigate to={ROUTES.ADMIN_OVERVIEW} replace />,
  },
  {
    path: ROUTES.ADMIN_OVERVIEW,
    element: asAdminPage(<AdminDashboardPage />),
  },
  {
    path: ROUTES.ADMIN_DASHBOARD,
    element: asAdminPage(<AdminDashboardPage />),
  },
  {
    path: ROUTES.ADMIN_PEOPLE,
    element: asAdminPage(<AdminUserManagementPage />),
  },
  {
    path: ROUTES.ADMIN_USERS,
    element: asAdminPage(<AdminUserManagementPage />),
  },
  {
    path: ROUTES.ADMIN_ACADEMICS,
    element: asAdminPage(<AdminClassesPage />),
  },
  {
    path: ROUTES.ADMIN_CLASSES,
    element: asAdminPage(<AdminClassesPage />),
  },
  {
    path: ROUTES.ADMIN_COURSES,
    element: asAdminPage(<AdminCoursesPage />),
  },
  {
    path: ROUTES.ADMIN_MATERIALS,
    element: asAdminPage(<AdminMaterialsPage />),
  },
  {
    path: ROUTES.ADMIN_SESSIONS,
    element: asAdminPage(<AdminSessionsPage />),
  },
  {
    path: ROUTES.ADMIN_HEALTH,
    element: asAdminPage(<AdminReportsPage />),
  },
  {
    path: ROUTES.ADMIN_REPORTS,
    element: asAdminPage(<AdminReportsPage />),
  },
  {
    path: ROUTES.ADMIN_BACKUP,
    element: asAdminPage(<AdminBackupPage />),
  },
  {
    path: ROUTES.ADMIN_SETTINGS,
    element: asAdminPage(<AdminSettingsPage />),
  },
  {
    path: ROUTES.ADMIN_MIGRATION,
    element: <Navigate to={`${ROUTES.ADMIN_SETTINGS}?tab=maintenance`} replace />,
  },
  {
    path: '*',
    element: asAdminPage(<Navigate to={ROUTES.ADMIN_OVERVIEW} replace />),
  },
];
