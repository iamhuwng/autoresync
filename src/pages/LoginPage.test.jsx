import { render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import LoginPage, {
  canUseDevQuickLogin,
  preloadLoginDestination,
  preparePostLoginNavigation,
} from './LoginPage';

const mockNavigate = vi.fn();
const mockLogin = vi.fn();
const mockLoginWithEmail = vi.fn();
const mockLoginWithStudentId = vi.fn();
const mockRegisterWithEmail = vi.fn();
const mockCompleteGoogleRegistration = vi.fn();
const mockSendPasswordReset = vi.fn();
const mockLogout = vi.fn();
const mockUseAuth = vi.fn();
const mockTrackAction = vi.fn();
const {
  mockToastError,
  mockToastSuccess,
  mockAdminDashboardImport,
} = vi.hoisted(() => ({
  mockToastError: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockAdminDashboardImport: vi.fn(),
}));

vi.mock('../services/firebaseCore', () => ({
  auth: {},
  database: {},
}));

vi.mock('../services/reportingService', () => ({
  reportingService: {
    initCore: vi.fn(),
    initAuthenticated: vi.fn(),
  },
}));

vi.mock('../services/auditService', () => ({
  logSecurityEvent: { accessDenied: vi.fn() },
}));

vi.mock('../routes/AuthenticatedChrome.tsx', () => ({
  default: ({ children }) => children,
}));

vi.mock('../pages/AdminDashboardPage.tsx', () => {
  mockAdminDashboardImport();
  return {
    default: () => <div>Admin Dashboard Mock</div>,
  };
});

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock('../hooks/useAuth', () => ({ useAuth: () => mockUseAuth() }));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../components/modern', async () => {
  const actual = await vi.importActual('../components/modern');
  return {
    ...actual,
    toast: { ...actual.toast, error: mockToastError, success: mockToastSuccess },
  };
});

function renderPage() {
  return render(
    <BrowserRouter>
      <LoginPage />
    </BrowserRouter>
  );
}

describe('LoginPage', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mockUseAuth.mockReturnValue({
      user: null,
      profile: null,
      loading: false,
      login: mockLogin,
      loginWithEmail: mockLoginWithEmail,
      loginWithStudentId: mockLoginWithStudentId,
      registerWithEmail: mockRegisterWithEmail,
      completeGoogleRegistration: mockCompleteGoogleRegistration,
      sendPasswordReset: mockSendPasswordReset,
      logout: mockLogout,
    });
  });

  it('renders Google and email-or-student-ID login', () => {
    renderPage();

    expect(screen.getByRole('heading', { name: /welcome/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign in with google/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/email or student id/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password$/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /forgot password/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create a student account/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /show dev quick login/i })).toBeInTheDocument();
  });

  it('calls Google login and tracks the Google method', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /sign in with google/i }));

    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockTrackAction).toHaveBeenCalledWith('login', { method: 'google' });
  });

  it('waits for the observed Google session before opening student registration', async () => {
    const account = { uid: 'new-google', email: 'new.google@example.com', providerData: [{ providerId: 'google.com' }] };
    mockLogin.mockResolvedValueOnce({ needsStudentRegistration: true, user: account });
    const user = userEvent.setup();
    const { rerender } = renderPage();
    await user.click(screen.getByRole('button', { name: /sign in with google/i }));
    expect(screen.queryByRole('heading', { name: /create your account/i })).not.toBeInTheDocument();

    mockUseAuth.mockReturnValue({ ...mockUseAuth(), user: account });
    rerender(<BrowserRouter><LoginPage /></BrowserRouter>);
    expect(screen.getByRole('heading', { name: /create your account/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toHaveValue('new.google@example.com');
    expect(screen.getByLabelText(/email address/i)).toHaveAttribute('readonly');
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('resumes the registration form for an authenticated Google account without a profile', async () => {
    sessionStorage.setItem('google-registration-draft:google-resume-1', JSON.stringify({
      firstName: 'Saved', familyName: 'Student', studentId: 'saved-7', password: 'password123', confirmPassword: 'password123',
    }));
    mockUseAuth.mockReturnValue({
      user: { uid: 'google-resume-1', email: 'resume.google@example.com', providerData: [{ providerId: 'google.com' }] },
      profile: null,
      loading: false,
      login: mockLogin,
      loginWithEmail: mockLoginWithEmail,
      loginWithStudentId: mockLoginWithStudentId,
      registerWithEmail: mockRegisterWithEmail,
      completeGoogleRegistration: mockCompleteGoogleRegistration,
      sendPasswordReset: mockSendPasswordReset,
      logout: mockLogout,
    });
    renderPage();
    expect(await screen.findByRole('heading', { name: /create your account/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toHaveValue('resume.google@example.com');
    expect(screen.getByLabelText(/email address/i)).toHaveAttribute('readonly');
    expect(await screen.findByLabelText(/first name/i)).toHaveValue('Saved');
    expect(screen.getByLabelText(/student id \/ username/i)).toHaveValue('saved-7');
    expect(screen.getByLabelText(/^password$/i)).toHaveValue('');
    expect(screen.getByLabelText(/confirm password/i)).toHaveValue('');
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('completes a new Google account through the student registration submit path', async () => {
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: { uid: 'new-google', email: 'new.google@example.com', providerData: [{ providerId: 'google.com' }] },
    });
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText(/first name/i), 'New');
    await user.type(screen.getByLabelText(/last name/i), 'Google');
    await user.type(screen.getByLabelText(/student id \/ username/i), 'new-google-7');
    await user.type(screen.getByLabelText(/^password$/i), 'password123');
    await user.type(screen.getByLabelText(/confirm password/i), 'password123');
    const draft = JSON.parse(sessionStorage.getItem('google-registration-draft:new-google'));
    expect(draft).toEqual({ firstName: 'New', familyName: 'Google', studentId: 'new-google-7' });
    await user.click(screen.getByRole('button', { name: /create student account/i }));
    await waitFor(() => expect(mockCompleteGoogleRegistration).toHaveBeenCalledWith({
      studentId: 'new-google-7', password: 'password123', firstName: 'New', familyName: 'Google',
    }));
    expect(mockRegisterWithEmail).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('prevents duplicate Google popup requests while sign-in is already in flight', async () => {
    let resolveLogin;
    mockLogin.mockImplementationOnce(() => new Promise((resolve) => {
      resolveLogin = resolve;
    }));

    const user = userEvent.setup();
    renderPage();

    const button = screen.getByRole('button', { name: /sign in with google/i });
    await user.click(button);
    expect(button).toBeDisabled();

    await user.click(button);
    expect(mockLogin).toHaveBeenCalledTimes(1);

    resolveLogin();
    await waitFor(() => expect(button).not.toBeDisabled());
  });

  it('uses email/password when the login identifier is an email address', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/email or student id/i), 'student@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'password123');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(mockLoginWithEmail).toHaveBeenCalledWith('student@example.com', 'password123');
    expect(mockLoginWithStudentId).not.toHaveBeenCalled();
    expect(mockTrackAction).toHaveBeenCalledWith('login', { method: 'email' });
  });

  it('uses the secure student-ID login path for a non-email identifier', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/email or student id/i), 'STU-2048');
    await user.type(screen.getByLabelText(/^password$/i), 'password123');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(mockLoginWithStudentId).toHaveBeenCalledWith('STU-2048', 'password123');
    expect(mockLoginWithEmail).not.toHaveBeenCalled();
    expect(mockTrackAction).toHaveBeenCalledWith('login', { method: 'student_id' });
  });

  it('maps the local teacher ID fixture to the seeded teacher account', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/email or student id/i), 'teacher');
    await user.type(screen.getByLabelText(/^password$/i), 'teacher');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(mockLoginWithEmail).toHaveBeenCalledWith('teacher@test.com', 'teacher');
    expect(mockLoginWithStudentId).not.toHaveBeenCalled();
    expect(mockTrackAction).toHaveBeenCalledWith('login', { method: 'dev_id' });
  });

  it('lets users reveal the login password with an accessible toggle', async () => {
    const user = userEvent.setup();
    renderPage();

    const password = screen.getByLabelText(/^password$/i);
    expect(password).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));

    expect(password).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
    expect(mockTrackAction).toHaveBeenCalledWith('togglePasswordVisibility', { field: 'login', visible: true });
  });

  it('creates student accounts with a chosen student ID and no role selector', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /create a student account/i }));
    expect(screen.getByRole('heading', { name: /create your account/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/role/i)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/first name/i), 'New');
    await user.type(screen.getByLabelText(/last name/i), 'Student');
    await user.type(screen.getByLabelText(/student id \/ username/i), 'new-student-7');
    await user.type(screen.getByLabelText(/email address/i), 'new.student@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'password123');
    await user.type(screen.getByLabelText(/confirm password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /create student account/i }));

    await waitFor(() => {
      expect(mockRegisterWithEmail).toHaveBeenCalledWith(
        'new.student@example.com',
        'password123',
        'New Student',
        'new-student-7',
      );
    });
    expect(mockTrackAction).toHaveBeenCalledWith('register', { method: 'email_password', role: 'student' });
    expect(mockToastSuccess).toHaveBeenCalledWith(expect.stringContaining('new-student-7'));
  });

  it('rejects mismatched registration passwords before creating an account', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /create a student account/i }));
    await user.type(screen.getByLabelText(/first name/i), 'New');
    await user.type(screen.getByLabelText(/last name/i), 'Student');
    await user.type(screen.getByLabelText(/student id \/ username/i), 'new-student-8');
    await user.type(screen.getByLabelText(/email address/i), 'new.student@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'password123');
    await user.type(screen.getByLabelText(/confirm password/i), 'different123');
    await user.click(screen.getByRole('button', { name: /create student account/i }));

    expect(mockRegisterWithEmail).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith('Registration failed: the passwords do not match.');
  });

  it('rejects an invalid registration email before contacting the Worker', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /create a student account/i }));
    await user.type(screen.getByLabelText(/first name/i), 'New');
    await user.type(screen.getByLabelText(/last name/i), 'Student');
    await user.type(screen.getByLabelText(/student id \/ username/i), 'new-student-9');
    await user.type(screen.getByLabelText(/email address/i), 'invalid-email');
    await user.type(screen.getByLabelText(/^password$/i), 'password123');
    await user.type(screen.getByLabelText(/confirm password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /create student account/i }));

    expect(mockRegisterWithEmail).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith('Registration failed: enter a valid email address.');
  });

  it('announces Worker registration failures while retaining registration observability', async () => {
    mockRegisterWithEmail.mockRejectedValueOnce({ code: 'auth/student-id-unavailable' });
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /create a student account/i }));
    await user.type(screen.getByLabelText(/first name/i), 'New');
    await user.type(screen.getByLabelText(/last name/i), 'Student');
    await user.type(screen.getByLabelText(/student id \/ username/i), 'taken-student-7');
    await user.type(screen.getByLabelText(/email address/i), 'new.student@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'password123');
    await user.type(screen.getByLabelText(/confirm password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /create student account/i }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(
      'Registration failed: That student ID is already in use. Please choose another.',
    ));
    expect(mockTrackAction).toHaveBeenCalledWith('register', { method: 'email_password', role: 'student' });
  });

  it('rejects a password outside the Worker-supported length before creating an account', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /create a student account/i }));
    await user.type(screen.getByLabelText(/first name/i), 'New');
    await user.type(screen.getByLabelText(/last name/i), 'Student');
    await user.type(screen.getByLabelText(/student id \/ username/i), 'short-password-7');
    await user.type(screen.getByLabelText(/email address/i), 'new.student@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'short');
    await user.type(screen.getByLabelText(/confirm password/i), 'short');
    await user.click(screen.getByRole('button', { name: /create student account/i }));

    expect(mockRegisterWithEmail).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith('Registration failed: choose a password with 6–128 characters.');
  });

  it('sends password reset requests using the account email', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /forgot password/i }));
    expect(screen.getByRole('heading', { name: /reset password/i })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/account email/i), 'student@example.com');
    await user.click(screen.getByRole('button', { name: /send password reset email/i }));

    expect(mockSendPasswordReset).toHaveBeenCalledWith('student@example.com');
    expect(mockTrackAction).toHaveBeenCalledWith('resetPassword', { method: 'email' });
    expect(mockToastSuccess).toHaveBeenCalledWith(expect.stringContaining('If an account exists'));
  });

  it('reveals dev quick-login actions from the settings icon', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /show dev quick login/i }));

    expect(screen.getByRole('button', { name: /^teacher$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^teacher 2$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^student$/i })).toBeInTheDocument();
    expect(mockTrackAction).toHaveBeenCalledWith('toggleDevQuickLogin', { visible: true });
  });

  it('keeps the existing teacher and student developer login credentials', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /show dev quick login/i }));
    await user.click(screen.getByRole('button', { name: /^teacher$/i }));
    expect(mockLoginWithEmail).toHaveBeenCalledWith('teacher@test.com', 'teacher');

    await user.click(screen.getByRole('button', { name: /^student$/i }));
    expect(mockLoginWithEmail).toHaveBeenCalledWith('student@test.com', 'student');
  });

  it('redirects teachers to Home', async () => {
    mockUseAuth.mockReturnValueOnce({
      user: { uid: 'teacher-1' }, profile: { role: 'teacher' }, loading: false,
      login: mockLogin, loginWithEmail: mockLoginWithEmail, loginWithStudentId: mockLoginWithStudentId,
      registerWithEmail: mockRegisterWithEmail, sendPasswordReset: mockSendPasswordReset,
    });
    renderPage();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/teacher/home', { replace: true }));
  });

  it.each([
    ['teacher', '/teacher/grading?source=home#queue'],
    ['student', '/student'],
  ])('resolves direct grading intent for the %s role', (role, destination) => {
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: { uid: 'signed-in-user' },
      profile: { role, status: 'active' },
    });
    render(
      <MemoryRouter initialEntries={[{
        pathname: '/login',
        state: { from: { pathname: '/teacher/grading', search: '?source=home', hash: '#queue' } },
      }]}>
        <LoginPage />
      </MemoryRouter>,
    );

    expect(mockNavigate).toHaveBeenCalledWith(destination, { replace: true });
  });

  it('redirects students to the student dashboard', async () => {
    mockUseAuth.mockReturnValueOnce({
      user: { uid: 'student-1' }, profile: { role: 'student' }, loading: false,
      login: mockLogin, loginWithEmail: mockLoginWithEmail, loginWithStudentId: mockLoginWithStudentId,
      registerWithEmail: mockRegisterWithEmail, sendPasswordReset: mockSendPasswordReset,
    });
    renderPage();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/student', { replace: true }));
  });

  it('redirects super admins to the admin dashboard', async () => {
    mockUseAuth.mockReturnValueOnce({
      user: { uid: 'admin-1' }, profile: { role: 'super_admin' }, loading: false,
      login: mockLogin, loginWithEmail: mockLoginWithEmail, loginWithStudentId: mockLoginWithStudentId,
      registerWithEmail: mockRegisterWithEmail, sendPasswordReset: mockSendPasswordReset,
    });
    renderPage();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/admin/dashboard', { replace: true }));
  });

  it('shows the loading state while auth is initializing', () => {
    mockUseAuth.mockReturnValueOnce({
      user: null, profile: null, loading: true, login: mockLogin,
      loginWithEmail: mockLoginWithEmail, loginWithStudentId: mockLoginWithStudentId,
      registerWithEmail: mockRegisterWithEmail, sendPasswordReset: mockSendPasswordReset,
    });
    renderPage();
    expect(screen.getByText(/loading\.\.\./i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign in with google/i })).not.toBeInTheDocument();
  });

  it('shows a readable error message when Google login fails', async () => {
    const user = userEvent.setup();
    mockLogin.mockRejectedValueOnce({ code: 'auth/popup-blocked' });
    renderPage();
    await user.click(screen.getByRole('button', { name: /sign in with google/i }));
    await waitFor(() => expect(screen.getByText(/sign-in popup was blocked/i)).toBeInTheDocument());
  });

  it('allows Dev Quick Login strictly on localhost for spare/development modes and never on deployed or production origins', () => {
    expect(canUseDevQuickLogin('spare', 'localhost')).toBe(true);
    expect(canUseDevQuickLogin('development', 'localhost')).toBe(true);
    expect(canUseDevQuickLogin('test', 'luyentap-pdf-qa-20261021.web.app')).toBe(true);
    expect(canUseDevQuickLogin('spare', 'luyentap-pdf-qa-20261021.web.app')).toBe(false);
    expect(canUseDevQuickLogin('spare', '127.0.0.1')).toBe(false);
    expect(canUseDevQuickLogin('production', 'kahut1.web.app')).toBe(false);
    expect(canUseDevQuickLogin('production', 'localhost')).toBe(false);
  });

  it('renders Dev Quick Login in spare mode on localhost and hides it in production mode', () => {
    vi.stubEnv('MODE', 'spare');
    const spareRender = renderPage();
    expect(screen.getByRole('button', { name: /show dev quick login/i })).toBeInTheDocument();
    spareRender.unmount();

    vi.stubEnv('MODE', 'production');
    renderPage();
    expect(screen.queryByRole('button', { name: /show dev quick login/i })).not.toBeInTheDocument();
  });

  it('honors a validated same-origin student redirect target with query params and hash after login (CJ-3)', () => {
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: { uid: 'stu-1', email: 'student@test.com' },
      profile: { role: 'student', status: 'active' },
      loading: false,
    });

    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/',
            state: {
              from: {
                pathname: '/student/academic-record',
                search: '?result=res-99',
                hash: '#overview',
              },
            },
          },
        ]}
      >
        <LoginPage />
      </MemoryRouter>,
    );

    expect(mockNavigate).toHaveBeenCalledWith(
      '/student/academic-record?result=res-99#overview',
      { replace: true },
    );
  });

  it('rejects external and unauthorized redirect targets and falls back to the student home route (CJ-3)', () => {
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: { uid: 'stu-1', email: 'student@test.com' },
      profile: { role: 'student', status: 'active' },
      loading: false,
    });

    const first = render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/',
            state: { from: 'https://evil.example.com/phish' },
          },
        ]}
      >
        <LoginPage />
      </MemoryRouter>,
    );
    expect(mockNavigate).toHaveBeenCalledWith('/student', { replace: true });
    first.unmount();

    mockNavigate.mockClear();

    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/',
            state: { from: { pathname: '/admin/dashboard', search: '' } },
          },
        ]}
      >
        <LoginPage />
      </MemoryRouter>,
    );
    expect(mockNavigate).toHaveBeenCalledWith('/student', { replace: true });
  });

  it('rejects live-session runtime targets lacking handshake and allows /student/results/:sessionCode (CJ-3)', () => {
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: { uid: 'stu-1', email: 'student@test.com' },
      profile: { role: 'student', status: 'active' },
      loading: false,
    });

    const first = render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/',
            state: { from: { pathname: '/student-test/ABC123', search: '' } },
          },
        ]}
      >
        <LoginPage />
      </MemoryRouter>,
    );
    expect(mockNavigate).toHaveBeenCalledWith('/student', { replace: true });
    first.unmount();

    mockNavigate.mockClear();

    const second = render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/',
            state: { from: { pathname: '/student/results/ABC123', search: '' } },
          },
        ]}
      >
        <LoginPage />
      </MemoryRouter>,
    );
    expect(mockNavigate).toHaveBeenCalledWith('/student/results/ABC123', { replace: true });
    second.unmount();

    mockNavigate.mockClear();
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: { uid: 'admin-1', email: 'admin@test.com' },
      profile: { role: 'super_admin', status: 'active' },
      loading: false,
    });

    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/',
            state: { from: { pathname: '/lobby', search: '' } },
          },
        ]}
      >
        <LoginPage />
      </MemoryRouter>,
    );
    expect(mockNavigate).toHaveBeenCalledWith('/admin/dashboard', { replace: true });
  });

  it('keeps the login form and "Signing in..." state intact during an active email/password submit transition without flashing "Redirecting..."', async () => {
    let resolveEmailLogin;
    mockLoginWithEmail.mockImplementationOnce(() => new Promise((resolve) => {
      resolveEmailLogin = resolve;
    }));

    const user = userEvent.setup();
    const { rerender } = renderPage();

    await user.type(screen.getByLabelText(/email or student id/i), 'student@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'password123');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(screen.getByRole('button', { name: /^signing in\.\.\.$/i })).toBeDisabled();
    expect(screen.queryByText(/redirecting\.\.\./i)).not.toBeInTheDocument();

    // AuthContext emits user & profile while transitioning (stub non-test mode so navigate waits for preload)
    vi.stubEnv('MODE', 'development');
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: { uid: 'stu-1', email: 'student@example.com' },
      profile: { role: 'student', status: 'active' },
      loading: false,
    });
    rerender(<BrowserRouter><LoginPage /></BrowserRouter>);

    // Even after the login promise settles in finally, the form stays intact and disabled (no Redirecting... collapse).
    resolveEmailLogin();
    await waitFor(() => {
      expect(screen.getByLabelText(/email or student id/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^signing in\.\.\.$/i })).toBeDisabled();
      expect(screen.queryByText(/redirecting\.\.\./i)).not.toBeInTheDocument();
    });
  });

  it('clears pending submit state and shows an error when email/password login fails', async () => {
    mockLoginWithEmail.mockRejectedValueOnce({ code: 'auth/invalid-credential' });

    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/email or student id/i), 'student@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'wrong-pass');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/do not match/i);
    });
    expect(screen.getByRole('button', { name: /^sign in$/i })).not.toBeDisabled();
    expect(screen.queryByText(/redirecting\.\.\./i)).not.toBeInTheDocument();
  });

  it('shows "Redirecting..." instead of the empty login form for an already-authenticated visitor', () => {
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: { uid: 'existing-student', email: 'student@test.com' },
      profile: { role: 'student', status: 'active' },
      loading: false,
    });

    renderPage();

    expect(screen.getByText(/redirecting\.\.\./i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/email or student id/i)).not.toBeInTheDocument();
  });

  it('preparePostLoginNavigation awaits preload before navigating inside transition', async () => {
    let resolvePreload;
    const preload = vi.fn(() => new Promise((resolve) => {
      resolvePreload = resolve;
    }));
    const navigateSpy = vi.fn();
    const transitionSpy = vi.fn((cb) => cb());

    const task = preparePostLoginNavigation({
      role: 'student',
      destination: '/student',
      navigate: navigateSpy,
      preload,
      timeoutMs: 2000,
      transition: transitionSpy,
    });

    expect(preload).toHaveBeenCalledWith('student', '/student');
    expect(navigateSpy).not.toHaveBeenCalled();

    resolvePreload();
    await expect(task.promise).resolves.toBe(true);
    expect(transitionSpy).toHaveBeenCalledTimes(1);
    expect(navigateSpy).toHaveBeenCalledWith('/student', { replace: true });
  });

  it('preparePostLoginNavigation falls through after timeout on a stalled preload', async () => {
    vi.useFakeTimers();
    try {
      const stalledPreload = vi.fn(() => new Promise(() => {}));
      const navigateSpy = vi.fn();
      const transitionSpy = vi.fn((cb) => cb());

      const task = preparePostLoginNavigation({
        role: 'teacher',
        destination: '/teacher/home',
        navigate: navigateSpy,
        preload: stalledPreload,
        timeoutMs: 1500,
        transition: transitionSpy,
      });

      await vi.advanceTimersByTimeAsync(1499);
      expect(navigateSpy).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      await expect(task.promise).resolves.toBe(true);
      expect(transitionSpy).toHaveBeenCalledTimes(1);
      expect(navigateSpy).toHaveBeenCalledWith('/teacher/home', { replace: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('preparePostLoginNavigation navigates gracefully when preload rejects', async () => {
    const failingPreload = vi.fn().mockRejectedValue(new Error('Chunk fetch failed'));
    const navigateSpy = vi.fn();
    const transitionSpy = vi.fn((cb) => cb());

    const task = preparePostLoginNavigation({
      role: 'student',
      destination: '/student/courses',
      navigate: navigateSpy,
      preload: failingPreload,
      timeoutMs: 2000,
      transition: transitionSpy,
    });

    await expect(task.promise).resolves.toBe(true);
    expect(transitionSpy).toHaveBeenCalledTimes(1);
    expect(navigateSpy).toHaveBeenCalledWith('/student/courses', { replace: true });
  });

  it('preparePostLoginNavigation respects cancellation and skips stale navigation', async () => {
    let resolvePreload;
    const preload = vi.fn(() => new Promise((resolve) => {
      resolvePreload = resolve;
    }));
    const navigateSpy = vi.fn();
    const transitionSpy = vi.fn((cb) => cb());

    const task = preparePostLoginNavigation({
      role: 'student',
      destination: '/student',
      navigate: navigateSpy,
      preload,
      timeoutMs: 2000,
      transition: transitionSpy,
    });

    task.cancel();
    resolvePreload();

    await expect(task.promise).resolves.toBe(false);
    expect(transitionSpy).not.toHaveBeenCalled();
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('preloads admin routes including AdminDashboardPage for super_admin', async () => {
    await preloadLoginDestination('super_admin', '/admin/dashboard');
    expect(mockAdminDashboardImport).toHaveBeenCalledTimes(1);
  });

  it('holds disabled "Signing in..." state without flashing "Redirecting..." when loginWithEmail resolves before AuthContext delivers user', async () => {
    mockLoginWithEmail.mockResolvedValueOnce({
      user: { uid: 'stu-race-1', email: 'student@example.com' },
    });

    const user = userEvent.setup();
    const { rerender } = renderPage();

    await user.type(screen.getByLabelText(/email or student id/i), 'student@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'password123');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    // loginWithEmail already resolved with { user }, while AuthContext user is still null:
    // the button must remain disabled ("Signing in...") instead of flickering back to "Sign in".
    await waitFor(() => {
      expect(mockLoginWithEmail).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole('button', { name: /^signing in\.\.\.$/i })).toBeDisabled();
    expect(screen.queryByText(/redirecting\.\.\./i)).not.toBeInTheDocument();

    // When AuthContext subsequently emits user & profile, the form still must NOT collapse to "Redirecting...".
    vi.stubEnv('MODE', 'development');
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: { uid: 'stu-race-1', email: 'student@example.com' },
      profile: { role: 'student', status: 'active' },
      loading: false,
    });
    rerender(<BrowserRouter><LoginPage /></BrowserRouter>);

    expect(screen.getByLabelText(/email or student id/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^signing in\.\.\.$/i })).toBeDisabled();
    expect(screen.queryByText(/redirecting\.\.\./i)).not.toBeInTheDocument();
  });

  it('does not re-trigger post-login navigation when profile emits a fresh object reference with the same role (e.g. lastLoginAt update)', () => {
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: { uid: 'teacher-1', email: 'teacher@test.com' },
      profile: { role: 'teacher', status: 'active', lastLoginAt: 1000 },
      loading: false,
    });

    const { rerender } = renderPage();
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('/teacher/home', { replace: true });

    // Simulate RTDB onValue firing a new profile object when lastLoginAt updates
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: { uid: 'teacher-1', email: 'teacher@test.com' },
      profile: { role: 'teacher', status: 'active', lastLoginAt: 2000 },
      loading: false,
    });
    rerender(<BrowserRouter><LoginPage /></BrowserRouter>);

    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it('lets a new Google user sign out and switch accounts during registration', async () => {
    const account = {
      uid: 'wrong-google-1',
      email: 'wrong.google@example.com',
      providerData: [{ providerId: 'google.com' }],
    };
    sessionStorage.setItem('google-registration-draft:wrong-google-1', JSON.stringify({
      firstName: 'Wrong',
      familyName: 'Account',
      studentId: 'wrong-7',
    }));
    mockLogout.mockResolvedValueOnce(undefined);
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: account,
      profile: null,
      loading: false,
      logout: mockLogout,
    });

    const user = userEvent.setup();
    const { rerender } = renderPage();

    expect(await screen.findByRole('heading', { name: /create your account/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /back to sign in/i })).not.toBeInTheDocument();

    const switchButton = screen.getByRole('button', { name: /use a different account/i });
    await user.click(switchButton);

    await waitFor(() => expect(mockLogout).toHaveBeenCalledTimes(1));
    expect(mockTrackAction).toHaveBeenCalledWith('returnToLogin', { from: 'google_registration' });
    expect(sessionStorage.getItem('google-registration-draft:wrong-google-1')).toBeNull();

    // AuthContext clears user after sign-out; login view remains active without bouncing back to registration
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: null,
      profile: null,
      loading: false,
      logout: mockLogout,
    });
    rerender(<BrowserRouter><LoginPage /></BrowserRouter>);

    expect(screen.getByRole('heading', { name: /welcome/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign in with google/i })).toBeInTheDocument();
  });

  it('preserves registration state and shows an alert if signing out to switch Google accounts fails', async () => {
    const account = {
      uid: 'wrong-google-2',
      email: 'wrong2.google@example.com',
      providerData: [{ providerId: 'google.com' }],
    };
    sessionStorage.setItem('google-registration-draft:wrong-google-2', JSON.stringify({
      firstName: 'Keep',
      familyName: 'Draft',
      studentId: 'keep-7',
    }));
    mockLogout.mockRejectedValueOnce({ code: 'auth/network-request-failed' });
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      user: account,
      profile: null,
      loading: false,
      logout: mockLogout,
    });

    const user = userEvent.setup();
    renderPage();

    const switchButton = await screen.findByRole('button', { name: /use a different account/i });
    await user.click(switchButton);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/network error/i);
    });
    expect(screen.getByRole('heading', { name: /create your account/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /use a different account/i })).not.toBeDisabled();
    expect(sessionStorage.getItem('google-registration-draft:wrong-google-2')).not.toBeNull();
  });
});
