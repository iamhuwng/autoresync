import React from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router-dom';
import { lazyWithRetry } from '../utils/lazyWithRetry.ts';
import PrivateRoute from '../components/PrivateRoute.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { FEATURE_IDS, type FeatureId } from '../config/featureRegistry.ts';
import { LEGACY_REDIRECTS } from '../constants/routeManifest.ts';
import { ROUTES } from '../constants/routes.ts';
import LegacyRedirectRoute from './LegacyRedirectRoute.tsx';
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

  if (
    !normalized
    || normalized === ROUTES.ADMIN_OVERVIEW
    || normalized === LEGACY_REDIRECTS.ADMIN_ROOT.from
    || normalized === LEGACY_REDIRECTS.ADMIN_DASHBOARD.from
  ) {
    target = AdminDashboardPage;
  } else if (
    normalized === ROUTES.ADMIN_PEOPLE
    || normalized === LEGACY_REDIRECTS.ADMIN_USERS.from
  ) {
    target = AdminUserManagementPage;
  } else if (
    normalized === ROUTES.ADMIN_ACADEMICS
    || normalized === LEGACY_REDIRECTS.ADMIN_CLASSES.from
  ) {
    target = AdminClassesPage;
  } else if (normalized === ROUTES.ADMIN_COURSES) {
    target = AdminCoursesPage;
  } else if (normalized === ROUTES.ADMIN_MATERIALS) {
    target = AdminMaterialsPage;
  } else if (normalized === ROUTES.ADMIN_SESSIONS) {
    target = AdminSessionsPage;
  } else if (
    normalized === ROUTES.ADMIN_HEALTH
    || normalized === LEGACY_REDIRECTS.ADMIN_REPORTS.from
  ) {
    target = AdminReportsPage;
  } else if (normalized === ROUTES.ADMIN_BACKUP) {
    target = AdminBackupPage;
  } else if (
    normalized === ROUTES.ADMIN_SETTINGS
    || normalized === LEGACY_REDIRECTS.ADMIN_MIGRATION.from
  ) {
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
    path: LEGACY_REDIRECTS.ADMIN_ROOT.from,
    element: asAdminPage(<LegacyRedirectRoute entry={LEGACY_REDIRECTS.ADMIN_ROOT} />),
  },
  {
    path: ROUTES.ADMIN_OVERVIEW,
    element: asAdminPage(<AdminDashboardPage />),
  },
  {
    path: LEGACY_REDIRECTS.ADMIN_DASHBOARD.from,
    element: asAdminPage(<LegacyRedirectRoute entry={LEGACY_REDIRECTS.ADMIN_DASHBOARD} />),
  },
  {
    path: ROUTES.ADMIN_PEOPLE,
    element: asAdminPage(<AdminUserManagementPage />),
  },
  {
    path: LEGACY_REDIRECTS.ADMIN_USERS.from,
    element: asAdminPage(<LegacyRedirectRoute entry={LEGACY_REDIRECTS.ADMIN_USERS} />),
  },
  {
    path: ROUTES.ADMIN_ACADEMICS,
    element: asAdminPage(<AdminClassesPage />),
  },
  {
    path: LEGACY_REDIRECTS.ADMIN_CLASSES.from,
    element: asAdminPage(<LegacyRedirectRoute entry={LEGACY_REDIRECTS.ADMIN_CLASSES} />),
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
    path: LEGACY_REDIRECTS.ADMIN_REPORTS.from,
    element: asAdminPage(<LegacyRedirectRoute entry={LEGACY_REDIRECTS.ADMIN_REPORTS} />),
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
    path: LEGACY_REDIRECTS.ADMIN_MIGRATION.from,
    element: asAdminPage(<LegacyRedirectRoute entry={LEGACY_REDIRECTS.ADMIN_MIGRATION} />),
  },
  {
    path: '*',
    element: asAdminPage(<Navigate to={ROUTES.ADMIN_OVERVIEW} replace />),
  },
];
