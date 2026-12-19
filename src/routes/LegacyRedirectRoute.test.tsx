import React, { Suspense } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useParams, useRoutes } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_REDIRECTS } from '../constants/routeManifest';
import LegacyRedirectRoute from './LegacyRedirectRoute';

const { authState, resolveResumeMock } = vi.hoisted(() => ({
  authState: {
    user: { uid: 'user-1' } as { uid: string } | null,
    profile: { role: 'student', status: 'active' } as { role: string; status?: string } | null,
    loading: false,
  },
  resolveResumeMock: vi.fn(),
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
vi.mock('../services/studentResume.service', () => ({
  studentResumeService: {
    resolveResume: (...args: unknown[]) => resolveResumeMock(...args),
  },
}));
vi.mock('../context/StudentShellDataContext.tsx', () => ({
  StudentShellDataProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../pages/AdminDashboardPage.tsx', () => ({ default: () => <div data-testid="admin-overview">Admin Overview</div> }));
vi.mock('../pages/AdminUserManagementPage.jsx', () => ({ default: () => <div data-testid="admin-people">Admin People</div> }));
vi.mock('../pages/AdminClassesPage.tsx', () => ({ default: () => <div data-testid="admin-academics">Admin Academics</div> }));
vi.mock('../pages/AdminReportsPage.tsx', () => ({ default: () => <div data-testid="admin-health">Admin Health</div> }));
vi.mock('../pages/AdminSettingsPage.tsx', () => ({ default: () => <div data-testid="admin-settings">Admin Settings</div> }));
vi.mock('../pages/TeacherLobbyPage.jsx', () => ({ default: () => <div data-testid="teacher-materials">Teacher Materials</div> }));
vi.mock('../pages/TeacherGradingPage.tsx', () => ({ default: () => <div data-testid="teacher-grading">Teacher Grading</div> }));
vi.mock('../pages/StudentDashboardPage.jsx', () => ({ default: () => <div data-testid="student-dashboard">Student Dashboard</div> }));
vi.mock('../pages/StudentPracticePage.tsx', () => ({ default: () => <div data-testid="student-practice">Student Practice</div> }));
vi.mock('../pages/StudentTestResultsPage.tsx', () => ({ default: () => <div data-testid="student-results">Student Results</div> }));

import { adminRoutes } from './adminRoutes';
import { createTeacherRoutes } from './teacherRoutes';
import { studentRoutes } from './studentRoutes';
import {
  buildIntentionalHomeVisitState,
  resetStudentResumeBootstrapForTests,
} from './StudentResumeBootstrap';

function LocationProbe({ label }: { label: string }) {
  const location = useLocation();
  return (
    <div data-testid={label}>
      <span data-testid={`${label}-path`}>{location.pathname}</span>
      <span data-testid={`${label}-search`}>{location.search}</span>
      <span data-testid={`${label}-hash`}>{location.hash}</span>
      <span data-testid={`${label}-state`}>{JSON.stringify(location.state ?? null)}</span>
    </div>
  );
}

function RoutesHarness({ routes }: { routes: ReturnType<typeof createTeacherRoutes> }) {
  const element = useRoutes(routes);
  return (
    <>
      {element}
      <LocationProbe label="current" />
    </>
  );
}

function renderRoleTree(
  routes: ReturnType<typeof createTeacherRoutes>,
  initialEntry: string | { pathname: string; search?: string; hash?: string; state?: unknown },
) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Suspense fallback={<div>Loading...</div>}>
        <Routes>
          <Route path="/" element={<LocationProbe label="login" />} />
          <Route path="/blocked" element={<LocationProbe label="blocked" />} />
          <Route path="/access-denied" element={<LocationProbe label="denied" />} />
          <Route path="*" element={<RoutesHarness routes={routes} />} />
        </Routes>
      </Suspense>
    </MemoryRouter>,
  );
}

function ParamProbe({ label }: { label: string }) {
  const location = useLocation();
  const params = useParams();
  return (
    <div data-testid={label}>
      <span data-testid={`${label}-path`}>{location.pathname}</span>
      <span data-testid={`${label}-params`}>{JSON.stringify(params)}</span>
    </div>
  );
}

describe('LegacyRedirectRoute', () => {
  beforeEach(() => {
    resolveResumeMock.mockReset();
    resolveResumeMock.mockResolvedValue(null);
    resetStudentResumeBootstrapForTests();
    authState.user = { uid: 'user-1' };
    authState.profile = { role: 'student', status: 'active' };
    authState.loading = false;
  });

  it('merges defaultQuery with incoming search (incoming overrides default) while preserving multi-value params, hash, and merged state', async () => {
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/admin/migration',
            search: '?tag=alpha&tag=beta&tab=ai',
            hash: '#section-2',
            state: { customFlag: true },
          },
        ]}
      >
        <Routes>
          <Route
            path="/admin/migration"
            element={<LegacyRedirectRoute entry={LEGACY_REDIRECTS.ADMIN_MIGRATION} />}
          />
          <Route path="/admin/settings" element={<LocationProbe label="landed" />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('landed')).toBeInTheDocument();
    expect(screen.getByTestId('landed-path')).toHaveTextContent('/admin/settings');
    expect(screen.getByTestId('landed-search')).toHaveTextContent('?tag=alpha&tag=beta&tab=ai');
    expect(screen.getByTestId('landed-hash')).toHaveTextContent('#section-2');
    expect(JSON.parse(screen.getByTestId('landed-state').textContent || 'null')).toEqual({
      customFlag: true,
    });
  });

  it('applies defaultQuery when not present in incoming search and preserves extra incoming params', async () => {
    authState.profile = { role: 'super_admin', status: 'active' };
    renderRoleTree(adminRoutes, '/admin/migration?filter=active&filter=pending#top');

    expect(await screen.findByTestId('admin-settings')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/admin/settings');
    expect(screen.getByTestId('current-search')).toHaveTextContent('?tab=maintenance&filter=active&filter=pending');
    expect(screen.getByTestId('current-hash')).toHaveTextContent('#top');
  });

  it('redirects all Admin legacy routes to canonical destinations', async () => {
    authState.profile = { role: 'super_admin', status: 'active' };
    const cases: Array<[string, string, string]> = [
      ['/admin', '/admin/overview', 'admin-overview'],
      ['/admin/dashboard?from=bookmark', '/admin/overview', 'admin-overview'],
      ['/admin/users', '/admin/people', 'admin-people'],
      ['/admin/classes', '/admin/academics', 'admin-academics'],
      ['/admin/reports', '/admin/health', 'admin-health'],
    ];

    for (const [from, expectedPath, testId] of cases) {
      const view = renderRoleTree(adminRoutes, from);
      expect(await screen.findByTestId(testId)).toBeInTheDocument();
      expect(screen.getByTestId('current-path')).toHaveTextContent(expectedPath);
      view.unmount();
    }
  });

  it('redirects Teacher legacy routes (/lobby, /teacher/test/create, /teacher/grading/writing) with merged state', async () => {
    authState.profile = { role: 'teacher', status: 'active' };
    const teacherRoutes = createTeacherRoutes();

    const lobbyView = renderRoleTree(teacherRoutes, '/lobby?tab=drafts#list');
    expect(await screen.findByTestId('teacher-materials')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/teacher/materials');
    expect(screen.getByTestId('current-search')).toHaveTextContent('?tab=drafts');
    expect(screen.getByTestId('current-hash')).toHaveTextContent('#list');
    lobbyView.unmount();

    const createView = renderRoleTree(teacherRoutes, {
      pathname: '/teacher/test/create',
      search: '?skill=reading',
      state: { preselectedClassId: 'class-7' },
    });
    expect(await screen.findByTestId('teacher-materials')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/teacher/materials');
    expect(screen.getByTestId('current-search')).toHaveTextContent('?skill=reading');
    expect(JSON.parse(screen.getByTestId('current-state').textContent || 'null')).toEqual({
      openCreateModal: true,
      preselectedClassId: 'class-7',
    });
    createView.unmount();

    const gradingView = renderRoleTree(teacherRoutes, {
      pathname: '/teacher/grading/writing',
      state: { source: 'bookmark' },
    });
    expect(await screen.findByTestId('teacher-grading')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/teacher/grading');
    expect(JSON.parse(screen.getByTestId('current-state').textContent || 'null')).toEqual({
      tab: 'writing',
      source: 'bookmark',
    });
    gradingView.unmount();

    // Incoming state keys override defaultState keys
    const gradingOverrideView = renderRoleTree(teacherRoutes, {
      pathname: '/teacher/grading/writing',
      state: { tab: 'thcs' },
    });
    expect(await screen.findByTestId('teacher-grading')).toBeInTheDocument();
    expect(JSON.parse(screen.getByTestId('current-state').textContent || 'null')).toEqual({
      tab: 'thcs',
    });
    gradingOverrideView.unmount();
  });

  it('redirects /student to /student/dashboard preserving intentionalHomeVisit without triggering auto-resume', async () => {
    authState.profile = { role: 'student', status: 'active' };
    const intentionalState = buildIntentionalHomeVisitState();

    renderRoleTree(studentRoutes, {
      pathname: '/student',
      search: '?welcome=1',
      hash: '#agenda',
      state: intentionalState,
    });

    expect(await screen.findByTestId('student-dashboard')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/student/dashboard');
    expect(screen.getByTestId('current-search')).toHaveTextContent('?welcome=1');
    expect(screen.getByTestId('current-hash')).toHaveTextContent('#agenda');
    expect(JSON.parse(screen.getByTestId('current-state').textContent || 'null')).toEqual(intentionalState);
    expect(resolveResumeMock).not.toHaveBeenCalled();
  });

  it('runs StudentResumeBootstrap only once after /student redirects to /student/dashboard on cold visit', async () => {
    authState.profile = { role: 'student', status: 'active' };
    renderRoleTree(studentRoutes, '/student');

    expect(await screen.findByTestId('student-dashboard')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/student/dashboard');
    await waitFor(() => {
      expect(resolveResumeMock).toHaveBeenCalledTimes(1);
    });
  });

  it('redirects /student/solo-test/:materialId and /student-test-results/:sessionCode preserving params, search, hash, and state', async () => {
    authState.profile = { role: 'student', status: 'active' };

    const soloView = renderRoleTree(studentRoutes, {
      pathname: '/student/solo-test/mat-9',
      search: '?bookSurface=public&mode=timed',
      hash: '#part-2',
      state: { fromLibrary: true },
    });
    expect(await screen.findByTestId('student-practice')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/student/practice/mat-9');
    expect(screen.getByTestId('current-search')).toHaveTextContent('?bookSurface=public&mode=timed');
    expect(screen.getByTestId('current-hash')).toHaveTextContent('#part-2');
    expect(JSON.parse(screen.getByTestId('current-state').textContent || 'null')).toEqual({
      fromLibrary: true,
    });
    soloView.unmount();

    const resultsView = renderRoleTree(studentRoutes, {
      pathname: '/student-test-results/SESSION-42',
      search: '?review=answers',
      hash: '#q5',
      state: { source: 'notification' },
    });
    expect(await screen.findByTestId('student-results')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/student/results/SESSION-42');
    expect(screen.getByTestId('current-search')).toHaveTextContent('?review=answers');
    expect(screen.getByTestId('current-hash')).toHaveTextContent('#q5');
    expect(JSON.parse(screen.getByTestId('current-state').textContent || 'null')).toEqual({
      source: 'notification',
    });
    resultsView.unmount();
  });

  it('preserves percent-encoded route params without double-encoding across single-pass redirects', async () => {
    const cases: Array<{
      fromPattern: string;
      toPattern: string;
      entry: (typeof LEGACY_REDIRECTS)[keyof typeof LEGACY_REDIRECTS];
      initialUrl: string;
      expectedPathname: string;
      expectedParams: Record<string, string>;
    }> = [
      {
        fromPattern: '/student/solo-test/:materialId',
        toPattern: '/student/practice/:materialId',
        entry: LEGACY_REDIRECTS.STUDENT_SOLO_TEST,
        initialUrl: '/student/solo-test/a%2Fb',
        expectedPathname: '/student/practice/a%2Fb',
        expectedParams: { materialId: 'a/b' },
      },
      {
        fromPattern: '/student/solo-test/:materialId',
        toPattern: '/student/practice/:materialId',
        entry: LEGACY_REDIRECTS.STUDENT_SOLO_TEST,
        initialUrl: '/student/solo-test/a%2fb',
        expectedPathname: '/student/practice/a%2Fb',
        expectedParams: { materialId: 'a/b' },
      },
      {
        fromPattern: '/student/solo-test/:materialId',
        toPattern: '/student/practice/:materialId',
        entry: LEGACY_REDIRECTS.STUDENT_SOLO_TEST,
        initialUrl: '/student/solo-test/mat%20one',
        expectedPathname: '/student/practice/mat%20one',
        expectedParams: { materialId: 'mat one' },
      },
      {
        fromPattern: '/student/solo-test/:materialId',
        toPattern: '/student/practice/:materialId',
        entry: LEGACY_REDIRECTS.STUDENT_SOLO_TEST,
        initialUrl: '/student/solo-test/100%25',
        expectedPathname: '/student/practice/100%25',
        expectedParams: { materialId: '100%' },
      },
      {
        fromPattern: '/student-test-results/:sessionCode',
        toPattern: '/student/results/:sessionCode',
        entry: LEGACY_REDIRECTS.STUDENT_LEGACY_TEST_RESULTS,
        initialUrl: '/student-test-results/res%252E1',
        expectedPathname: '/student/results/res%252E1',
        expectedParams: { sessionCode: 'res%2E1' },
      },
      {
        fromPattern: '/student-test-results/:sessionCode',
        toPattern: '/student/results/:sessionCode',
        entry: LEGACY_REDIRECTS.STUDENT_LEGACY_TEST_RESULTS,
        initialUrl: '/student-test-results/res%2E1',
        expectedPathname: '/student/results/res.1',
        expectedParams: { sessionCode: 'res.1' },
      },
    ];

    for (const c of cases) {
      const view = render(
        <MemoryRouter initialEntries={[c.initialUrl]}>
          <Routes>
            <Route path={c.fromPattern} element={<LegacyRedirectRoute entry={c.entry} />} />
            <Route path={c.toPattern} element={<ParamProbe label="encoded-target" />} />
          </Routes>
        </MemoryRouter>,
      );

      expect(await screen.findByTestId('encoded-target')).toBeInTheDocument();
      expect(screen.getByTestId('encoded-target-path')).toHaveTextContent(c.expectedPathname);
      expect(JSON.parse(screen.getByTestId('encoded-target-params').textContent || '{}')).toEqual(
        c.expectedParams,
      );
      view.unmount();
    }
  });

  it('blocks unauthenticated visitors at PrivateRoute FIRST across Admin, Teacher, and Student legacy redirects, preserving original state.from', async () => {
    authState.user = null;
    authState.profile = null;
    const teacherRoutes = createTeacherRoutes();

    const cases: Array<[ReturnType<typeof createTeacherRoutes>, string, string, string, string]> = [
      [adminRoutes, '/admin?panel=1#top', '/admin', '?panel=1', '#top'],
      [adminRoutes, '/admin/migration?dryRun=true', '/admin/migration', '?dryRun=true', ''],
      [teacherRoutes, '/lobby?tab=drafts', '/lobby', '?tab=drafts', ''],
      [teacherRoutes, '/teacher/grading/writing#pending', '/teacher/grading/writing', '', '#pending'],
      [studentRoutes, '/student?ref=home', '/student', '?ref=home', ''],
      [studentRoutes, '/student/solo-test/mat-9?bookSurface=public', '/student/solo-test/mat-9', '?bookSurface=public', ''],
      [studentRoutes, '/student-test-results/S-1#summary', '/student-test-results/S-1', '', '#summary'],
    ];

    for (const [routes, initialUrl, expectedPathname, expectedSearch, expectedHash] of cases) {
      const view = renderRoleTree(routes, initialUrl);
      expect(await screen.findByTestId('login')).toBeInTheDocument();
      expect(screen.getByTestId('login-path')).toHaveTextContent('/');
      expect(JSON.parse(screen.getByTestId('login-state').textContent || 'null')).toEqual({
        from: {
          pathname: expectedPathname,
          search: expectedSearch,
          hash: expectedHash,
        },
      });
      view.unmount();
    }
  });

  it('sends blocked users straight to /blocked with original legacy pathname across Admin, Teacher, and Student redirects', async () => {
    const teacherRoutes = createTeacherRoutes();
    const cases: Array<[ReturnType<typeof createTeacherRoutes>, string, string]> = [
      [adminRoutes, 'super_admin', '/admin'],
      [adminRoutes, 'super_admin', '/admin/migration'],
      [teacherRoutes, 'teacher', '/lobby'],
      [teacherRoutes, 'teacher', '/teacher/test/create'],
      [studentRoutes, 'student', '/student'],
      [studentRoutes, 'student', '/student-test-results/S-9'],
    ];

    for (const [routes, role, initialPath] of cases) {
      authState.user = { uid: 'blocked-1' };
      authState.profile = { role, status: 'blocked' };

      const view = renderRoleTree(routes, initialPath);
      expect(await screen.findByTestId('blocked')).toBeInTheDocument();
      expect(screen.getByTestId('blocked-path')).toHaveTextContent('/blocked');
      expect(JSON.parse(screen.getByTestId('blocked-state').textContent || 'null')).toEqual({
        from: initialPath,
        reason: 'blocked',
      });
      view.unmount();
    }
  });
});
