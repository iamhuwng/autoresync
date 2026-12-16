import React from 'react';
import type { RouteObject } from 'react-router-dom';
import { lazyWithRetry } from '../utils/lazyWithRetry.ts';
import PrivateRoute from '../components/PrivateRoute.jsx';
import type { FeatureId } from '../config/featureRegistry.ts';
import { withTrackedRoute } from './routeHelpers.tsx';

const AdminMigrationPage = lazyWithRetry(() => import('../pages/AdminMigrationPage.tsx'));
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

export async function preloadAdminRoute(pathname?: string): Promise<void> {
  const normalized = normalizeAdminPathname(pathname);
  let target: { preload?: () => Promise<unknown> } = AdminDashboardPage;

  if (!normalized || normalized === '/admin/dashboard') {
    target = AdminDashboardPage;
  } else if (normalized === '/admin/users') {
    target = AdminUserManagementPage;
  } else if (normalized === '/admin/courses') {
    target = AdminCoursesPage;
  } else if (normalized === '/admin/classes') {
    target = AdminClassesPage;
  } else if (normalized === '/admin/materials') {
    target = AdminMaterialsPage;
  } else if (normalized === '/admin/sessions') {
    target = AdminSessionsPage;
  } else if (normalized === '/admin/settings') {
    target = AdminSettingsPage;
  } else if (normalized === '/admin/backup') {
    target = AdminBackupPage;
  } else if (normalized === '/admin/reports') {
    target = AdminReportsPage;
  } else if (normalized === '/admin/migration') {
    target = AdminMigrationPage;
  }

  await Promise.resolve(target.preload?.()).catch(() => {});
}

function asAdminPage(children: React.ReactNode, featureName?: FeatureId) {
  return (
    <PrivateRoute allowedRoles={['super_admin']}>
      {withTrackedRoute(children, featureName)}
    </PrivateRoute>
  );
}

export const adminRoutes: RouteObject[] = [
  {
    path: '/admin/dashboard',
    element: asAdminPage(<AdminDashboardPage />),
  },
  {
    path: '/admin/materials',
    element: asAdminPage(<AdminMaterialsPage />),
  },
  {
    path: '/admin/sessions',
    element: asAdminPage(<AdminSessionsPage />),
  },
  {
    path: '/admin/users',
    element: asAdminPage(<AdminUserManagementPage />),
  },
  {
    path: '/admin/migration',
    element: asAdminPage(<AdminMigrationPage />),
  },
  {
    path: '/admin/courses',
    element: asAdminPage(<AdminCoursesPage />),
  },
  {
    path: '/admin/classes',
    element: asAdminPage(<AdminClassesPage />),
  },
  {
    path: '/admin/settings',
    element: asAdminPage(<AdminSettingsPage />),
  },
  {
    path: '/admin/backup',
    element: asAdminPage(<AdminBackupPage />),
  },
  {
    path: '/admin/reports',
    element: asAdminPage(<AdminReportsPage />),
  },
];
