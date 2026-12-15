import React from 'react';
import { useRoutes } from 'react-router-dom';
import { teacherRoutes } from './teacherRoutes.tsx';
import TeacherShellRoute from './TeacherShellRoute.tsx';

export { preloadTeacherRoute } from './teacherRoutes.tsx';

export default function TeacherRoleRoutes() {
  return useRoutes([
    {
      element: <TeacherShellRoute />,
      children: teacherRoutes,
    },
  ]);
}
