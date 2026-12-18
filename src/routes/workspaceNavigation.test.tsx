import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { Link, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';
import { navigationService } from '../services/navigation.service';
import { TeacherWorkspaceShell } from '../components/teacher-ui/TeacherWorkspaceShell';
import { preloadTeacherRoute } from './teacherRoutes';
import { preloadAdminRoute } from './adminRoutes';

const { session, cold, courses, students, homework, users, material, historyPage, book, flags } = vi.hoisted(() => {
  function pendingPage() {
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    return { ready, release, requested: vi.fn() };
  }
  return {
    session: { user: { uid: 'test' }, profile: { role: 'teacher' }, loading: false },
    cold: pendingPage(),
    courses: pendingPage(),
    students: pendingPage(),
    homework: pendingPage(),
    users: pendingPage(),
    material: vi.fn(),
    historyPage: vi.fn(),
    book: vi.fn(),
    flags: { book: false },
  };
});

vi.mock('../hooks/useAuth', () => ({ useAuth: () => session }));
vi.mock('../hooks/useFeatureTracking', () => ({ useFeatureTracking: () => ({ trackAction: vi.fn() }) }));
vi.mock('../hooks/useBreadcrumbs', () => ({ initBreadcrumbs: vi.fn() }));
vi.mock('../services/auditService', () => ({ logSecurityEvent: {} }));
vi.mock('../services/firebaseCore', () => ({ auth: {}, database: {} }));
vi.mock('../components/navigation/TeacherGlobalSearch', () => ({ TeacherGlobalSearch: () => null }));
vi.mock('../services/reportingService', () => ({
  reportingService: { initCore: vi.fn(), initAuthenticated: vi.fn() },
}));
vi.mock('../components/RestoreBanner', () => ({ default: () => null }));
vi.mock('../components/notifications/NotificationBell', () => ({ NotificationBell: () => null }));
vi.mock('../components/modals/ConfirmDialog', () => ({ ConfirmDialog: () => null }));
vi.mock('../components/admin/shell', () => ({ AdminQuickFinder: () => null }));
vi.mock('../context/AdminShellContext', () => ({
  AdminShellProvider: ({ children }: { children: React.ReactNode }) => children,
  useAdminShell: () => ({
    sidebarCollapsed: false, setPageTitle: vi.fn(), badges: {},
    pipelineHealth: { state: 'healthy', label: 'Healthy' },
  }),
}));
vi.mock('../pages/AdminDashboardPage', () => ({ default: () => <div>Overview ready</div> }));

vi.mock('../pages/TeacherHomePage', () => ({
  default: function Home() {
    const navigate = useNavigate();
    return (
      <TeacherWorkspaceShell route="TEACHER_HOME" pageTitle="Home">
        <Link to="/teacher/courses">Open courses</Link>
        <button onClick={() => navigate('/teacher/classes')}>View classes</button>
      </TeacherWorkspaceShell>
    );
  },
}));
vi.mock('../pages/TeacherSchedulePage', async () => {
  cold.requested();
  await cold.ready;
  return { default: () => <div>Schedule ready</div> };
});
vi.mock('../pages/TeacherCoursesPage', async () => {
  courses.requested();
  await courses.ready;
  return { default: () => <div>Course list</div> };
});
vi.mock('../pages/TeacherStudentsPage', async () => {
  students.requested();
  await students.ready;
  return { default: () => <div>Students ready</div> };
});
vi.mock('../pages/TeacherHomeworkListPage', async () => {
  homework.requested();
  await homework.ready;
  return { default: () => <div>Homework ready</div> };
});
vi.mock('../pages/TeacherClassesPage', () => ({ default: () => <div>Classes ready</div> }));
vi.mock('../pages/TeacherLobbyPage.jsx', () => ({
  default: function MockTeacherLobbyPage() {
    const state = window.history.state?.usr;
    return <div data-testid="teacher-lobby" data-open-create={String(Boolean(state?.openCreateModal))}>Lobby ready</div>;
  },
}));
vi.mock('../pages/AdminUserManagementPage', async () => {
  users.requested();
  await users.ready;
  return { default: () => <div>User list</div> };
});
vi.mock('../pages/AdminClassesPage', () => ({ default: () => <div>Admin classes ready</div> }));
vi.mock('../config/readingV2FeatureFlags', () => ({
  isMaterialBookEditorEnabled: () => flags.book,
  isReadingV2TeacherRouteExposureAllowed: () => false,
}));
vi.mock('../pages/MaterialProfilePage', () => { material(); return { default: () => null }; });
vi.mock('../pages/TeacherStudentHistoryPage', () => { historyPage(); return { default: () => null }; });
vi.mock('../components/books/BookEditorPage', () => { book(); return { default: () => null }; });

afterEach(() => {
  navigationService.reset();
  window.history.replaceState(null, '', '/');
});

describe('workspace navigation with slow route modules', () => {
  it('keeps a single fallback throughout a cold teacher route, including the page import', async () => {
    session.profile.role = 'teacher';
    window.history.replaceState(null, '', '/teacher/schedule');
    render(<App />);
    const first = document.querySelector('.vanilla-loader');
    expect(first).toBeVisible();
    await vi.waitFor(() => expect(cold.requested).toHaveBeenCalled());
    await act(async () => {
      await import('./TeacherRoleRoutes');
    });
    expect(screen.queryByText(/Loading workspace/)).toBeNull();
    expect(first).toBeVisible();
    await act(async () => {
      cold.release();
      await preloadTeacherRoute('/teacher/schedule');
    });
    expect(await screen.findByText('Schedule ready')).toBeVisible();
    expect(first).not.toBeInTheDocument();
  });

  it('retains the teacher page for Link navigation and lets useNavigate supersede it', async () => {
    session.profile.role = 'teacher';
    window.history.replaceState(null, '', '/teacher/home');
    render(<App />);
    const link = await screen.findByRole('link', { name: 'Open courses' });
    fireEvent.click(link);
    expect(location.pathname).toBe('/teacher/courses');
    await vi.waitFor(() => expect(courses.requested).toHaveBeenCalled());
    expect(link).toBeVisible();
    expect(screen.queryByLabelText('Loading page')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'View classes' }));
    expect(await screen.findByText('Classes ready')).toBeVisible();
    await act(async () => {
      courses.release();
      await preloadTeacherRoute('/teacher/courses');
    });
    expect(location.pathname).toBe('/teacher/classes');
    expect(screen.getByText('Classes ready')).toBeVisible();
  });

  it.each(['Home', 'Back'])('respects %s during a pending teacher menu navigation', async action => {
    session.profile.role = 'teacher';
    window.history.replaceState(null, '', '/teacher/home');
    render(<App />);
    const link = await screen.findByRole('link', { name: 'Open courses' });
    const clickMenu = async (name: string) => {
      fireEvent.click(screen.getByLabelText('Open teacher navigation'));
      const menu = screen.getByRole('navigation', { name: 'Teacher workspaces' });
      await act(async () => {
        fireEvent.click(within(menu).getByRole('button', { name }));
      });
    };
    const page = action === 'Home' ? students : homework;
    const target = action === 'Home' ? '/teacher/students' : '/teacher/homework';
    await clickMenu(action === 'Home' ? 'Students' : 'Homework');
    await vi.waitFor(() => expect(page.requested).toHaveBeenCalled());
    expect(location.pathname).toBe(target);
    expect(link).toBeVisible();

    if (action === 'Home') {
      await clickMenu('Home');
    } else {
      await act(async () => {
        const popped = new Promise(resolve => window.addEventListener('popstate', resolve, { once: true }));
        window.history.back();
        await popped;
      });
    }
    await vi.waitFor(() => expect(location.pathname).toBe('/teacher/home'));
    await act(async () => {
      page.release();
      await preloadTeacherRoute(target);
    });
    expect(location.pathname).toBe('/teacher/home');
    expect(link).toBeVisible();
  });

  it('accepts consecutive admin sidebar clicks without waiting for the first import', async () => {
    session.profile.role = 'super_admin';
    window.history.replaceState(null, '', '/admin/dashboard');
    render(<App />);
    const sidebar = await screen.findByLabelText('Admin sidebar');
    fireEvent.click(within(sidebar).getByRole('button', { name: 'People & Access' }));
    expect(location.pathname).toBe('/admin/people');
    await vi.waitFor(() => expect(users.requested).toHaveBeenCalled());
    expect(sidebar).toBeVisible();
    expect(screen.queryByLabelText('Loading page')).toBeNull();

    fireEvent.click(within(sidebar).getByRole('button', { name: 'Classes & Courses' }));
    expect(location.pathname).toBe('/admin/academics');
    expect(await screen.findByText('Admin classes ready')).toBeVisible();
    await act(async () => {
      users.release();
      await preloadAdminRoute('/admin/people');
    });
    expect(location.pathname).toBe('/admin/academics');
    expect(screen.getByText('Admin classes ready')).toBeVisible();
  });

  it('warms deep links for material, student history and the enabled book editor at login', async () => {
    await preloadTeacherRoute('/material/m1/?tab=details#title');
    await preloadTeacherRoute('/teacher/student/s1/history');
    expect(material).toHaveBeenCalledOnce();
    expect(historyPage).toHaveBeenCalledOnce();
    await preloadTeacherRoute('/teacher/materials/books/b1');
    expect(book).not.toHaveBeenCalled();
    flags.book = true;
    await preloadTeacherRoute('/teacher/materials/books/b1');
    expect(book).toHaveBeenCalledOnce();
  });

  it('redirects unmatched teacher paths and disabled Reading V2 routes to /teacher/home', async () => {
    session.profile.role = 'teacher';
    window.history.replaceState(null, '', '/teacher/unknown-path');
    const first = render(<App />);
    expect(await screen.findByRole('link', { name: 'Open courses' })).toBeVisible();
    expect(location.pathname).toBe('/teacher/home');
    first.unmount();

    window.history.replaceState(null, '', '/teacher/reading-v2/create');
    render(<App />);
    expect(await screen.findByRole('link', { name: 'Open courses' })).toBeVisible();
    expect(location.pathname).toBe('/teacher/home');
  });

  it('redirects /teacher/test/create to /lobby with openCreateModal state', async () => {
    session.profile.role = 'teacher';
    window.history.replaceState(null, '', '/teacher/test/create');
    render(<App />);
    const lobby = await screen.findByTestId('teacher-lobby');
    expect(lobby).toBeVisible();
    expect(location.pathname).toBe('/lobby');
    expect(lobby).toHaveAttribute('data-open-create', 'true');
  });
});
