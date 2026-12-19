import React, { Suspense, useEffect } from 'react';
import { MemoryRouter, Outlet, Route, Routes, useLocation, useRoutes } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { authState, shellMounts } = vi.hoisted(() => ({
  authState: {
    user: { uid: 'student-1' } as { uid: string } | null,
    profile: { role: 'student', status: 'active' } as { role: string; status?: string } | null,
    loading: false,
  },
  shellMounts: { count: 0 },
}));

vi.mock('../hooks/useAuth', () => ({ useAuth: () => authState }));
vi.mock('../services/auditService', () => ({
  logSecurityEvent: { accessDenied: vi.fn() },
}));
vi.mock('./routeHelpers.tsx', () => ({
  withTrackedRoute: (children: React.ReactNode) => children,
}));
vi.mock('../components/ErrorBoundary.tsx', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('./StudentShellRoute.tsx', () => ({
  default: function MockStudentShellRoute() {
    useEffect(() => {
      shellMounts.count += 1;
    }, []);
    return (
      <div data-testid="student-shell">
        <Outlet />
      </div>
    );
  },
}));
vi.mock('../pages/StudentDashboardPage.jsx', () => ({
  default: () => <div data-testid="student-dashboard">Student Dashboard</div>,
}));
vi.mock('../pages/StudentPracticePage.tsx', () => ({
  default: () => <div data-testid="student-practice">Student Practice</div>,
}));
vi.mock('./AuthenticatedChrome.tsx', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../services/firebaseCore', () => ({ auth: {}, database: {} }));
vi.mock('../services/reportingService', () => ({
  reportingService: { initCore: vi.fn(), initAuthenticated: vi.fn() },
}));
vi.mock('../core/platform/hooks/useDeferredIdleTask.ts', () => ({
  useDeferredIdleTask: vi.fn(),
}));
vi.mock('./StudentRoleRoutes.tsx', async () => {
  const { studentRoutes } = await import('./studentRoutes.tsx');
  return {
    default: function RealStudentRoleRoutes() {
      return useRoutes(studentRoutes);
    },
  };
});

import { studentRoutes } from './studentRoutes.tsx';
import AuthenticatedRoutes from './AuthenticatedRoutes.tsx';

function LocationProbe({ label }: { label: string }) {
  const location = useLocation();
  return (
    <div data-testid={label}>
      <span data-testid={`${label}-path`}>{location.pathname}</span>
      <span data-testid={`${label}-state`}>{JSON.stringify(location.state ?? null)}</span>
    </div>
  );
}

function StandaloneStudentRoutesHarness() {
  const element = useRoutes(studentRoutes);
  return (
    <>
      {element}
      <LocationProbe label="current-location" />
    </>
  );
}

function renderStandalone(initialPath: string) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Suspense fallback={<div>Loading...</div>}>
        <Routes>
          <Route path="/" element={<LocationProbe label="login-landing" />} />
          <Route path="/blocked" element={<LocationProbe label="blocked-landing" />} />
          <Route path="/access-denied" element={<LocationProbe label="denied-landing" />} />
          <Route path="*" element={<StandaloneStudentRoutesHarness />} />
        </Routes>
      </Suspense>
    </MemoryRouter>,
  );
}

describe('studentRoutes catch-all containment and precedence', () => {
  beforeEach(() => {
    shellMounts.count = 0;
    authState.user = { uid: 'student-1' };
    authState.profile = { role: 'student', status: 'active' };
    authState.loading = false;
  });

  it('redirects /student/unknown to /student/dashboard without remounting StudentShellRoute', async () => {
    renderStandalone('/student/unknown');

    expect(await screen.findByTestId('student-dashboard')).toBeInTheDocument();
    expect(screen.getByTestId('student-shell')).toBeInTheDocument();
    expect(screen.getByTestId('current-location-path')).toHaveTextContent('/student/dashboard');
    expect(shellMounts.count).toBe(1);
  });

  it('redirects non-student unknown paths (/unknown, /teacher/home) to /student/dashboard', async () => {
    const first = renderStandalone('/unknown');
    expect(await screen.findByTestId('student-dashboard')).toBeInTheDocument();
    expect(screen.getByTestId('current-location-path')).toHaveTextContent('/student/dashboard');
    first.unmount();

    renderStandalone('/teacher/home');
    expect(await screen.findByTestId('student-dashboard')).toBeInTheDocument();
    expect(screen.getByTestId('current-location-path')).toHaveTextContent('/student/dashboard');
  });

  it('keeps /student/practice/:materialId and legacy /student/solo-test/:materialId redirect unshadowed outside the shell', async () => {
    const first = renderStandalone('/student/practice/book-1');
    expect(await screen.findByTestId('student-practice')).toBeInTheDocument();
    expect(screen.queryByTestId('student-shell')).not.toBeInTheDocument();
    expect(screen.getByTestId('current-location-path')).toHaveTextContent('/student/practice/book-1');
    first.unmount();

    renderStandalone('/student/solo-test/mat-1');
    expect(await screen.findByTestId('student-practice')).toBeInTheDocument();
    expect(screen.queryByTestId('student-shell')).not.toBeInTheDocument();
    expect(screen.getByTestId('current-location-path')).toHaveTextContent('/student/practice/mat-1');
  });

  it('sends blocked students hitting /student/unknown straight to /blocked preserving original state.from', async () => {
    authState.profile = { role: 'student', status: 'blocked' };

    renderStandalone('/student/unknown');

    expect(await screen.findByTestId('blocked-landing')).toBeInTheDocument();
    expect(screen.getByTestId('blocked-landing-path')).toHaveTextContent('/blocked');
    expect(JSON.parse(screen.getByTestId('blocked-landing-state').textContent || 'null')).toEqual({
      from: '/student/unknown',
      reason: 'blocked',
    });
  });

  it('preserves original state.from.pathname for unauthenticated visitors standalone and under AuthenticatedRoutes', async () => {
    authState.user = null;
    authState.profile = null;

    const standalone = renderStandalone('/student/unknown?tab=1');
    expect(await screen.findByTestId('login-landing')).toBeInTheDocument();
    expect(JSON.parse(screen.getByTestId('login-landing-state').textContent || 'null')).toEqual({
      from: {
        pathname: '/student/unknown',
        search: '?tab=1',
        hash: '',
      },
    });
    standalone.unmount();

    render(
      <MemoryRouter initialEntries={['/student/unknown?tab=2']}>
        <Suspense fallback={<div>Loading...</div>}>
          <Routes>
            <Route path="/" element={<LocationProbe label="auth-login-landing" />} />
            <Route path="*" element={<AuthenticatedRoutes />} />
          </Routes>
        </Suspense>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-login-landing')).toBeInTheDocument();
    });
    expect(JSON.parse(screen.getByTestId('auth-login-landing-state').textContent || 'null')).toEqual({
      from: {
        pathname: '/student/unknown',
        search: '?tab=2',
        hash: '',
      },
    });
  });
});
