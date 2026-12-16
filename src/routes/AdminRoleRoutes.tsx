import React from 'react';
import { useRoutes } from 'react-router-dom';
import { adminRoutes } from './adminRoutes.tsx';
import AdminShellRoute from './AdminShellRoute.tsx';

export { preloadAdminRoute } from './adminRoutes.tsx';

export default function AdminRoleRoutes() {
  return useRoutes([
    {
      element: <AdminShellRoute />,
      children: adminRoutes,
    },
  ]);
}
