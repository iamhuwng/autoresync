import React, { Suspense } from 'react';
import { useRoutes } from 'react-router-dom';
import { studentRoutes } from './studentRoutes.tsx';

export { preloadStudentRoute } from './studentRoutes.tsx';

const StudentRouteLoadingFallback: React.FC = () => (
  <div
    role="status"
    aria-label="Loading student workspace"
    style={{
      minHeight: '100dvh',
      background: '#FAF8F1',
      padding: '124px clamp(16px, 2.6vw, 36px) 56px',
    }}
  >
    <div
      style={{
        maxWidth: 960,
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 20,
      }}
    >
      <div
        style={{
          width: '38%',
          minWidth: 180,
          height: 28,
          borderRadius: 10,
          background: '#EDE8DC',
        }}
      />
      <div
        style={{
          width: '100%',
          height: 140,
          borderRadius: 16,
          background: '#F4EFE4',
          border: '1px solid #E8E2D4',
        }}
      />
      <div
        style={{
          width: '100%',
          height: 96,
          borderRadius: 16,
          background: '#F4EFE4',
          border: '1px solid #E8E2D4',
        }}
      />
    </div>
  </div>
);

export default function StudentRoleRoutes() {
  const routes = useRoutes(studentRoutes);
  return <Suspense fallback={<StudentRouteLoadingFallback />}>{routes}</Suspense>;
}
