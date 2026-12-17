import React, { Suspense } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const pendingRoute = vi.hoisted(() => new Promise<never>(() => {}));

vi.mock('./studentRoutes.tsx', () => {
  function PendingRoute() {
    throw pendingRoute;
  }

  return {
    studentRoutes: [
      {
        path: '/student',
        element: React.createElement(PendingRoute),
      },
    ],
    preloadStudentRoute: vi.fn(),
  };
});

import StudentRoleRoutes from './StudentRoleRoutes';

describe('StudentRoleRoutes', () => {
  it('leaves route loading to the app-level boundary', () => {
    render(
      <MemoryRouter initialEntries={['/student']}>
        <Suspense fallback={<div data-testid="app-route-loading">Loading route</div>}>
          <StudentRoleRoutes />
        </Suspense>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('app-route-loading')).toBeInTheDocument();
    expect(screen.queryByLabelText('Loading student workspace')).not.toBeInTheDocument();
  });
});
