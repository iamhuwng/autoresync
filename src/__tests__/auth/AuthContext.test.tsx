import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider } from '../../contexts/AuthContext';
import { useAuth } from '../../hooks/useAuth';
import * as firebaseAuth from 'firebase/auth';
import * as firebaseDatabase from 'firebase/database';

import * as auditService from '../../services/auditService';

// Mock Firebase modules
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: vi.fn(),
  signInWithPopup: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  signInWithCustomToken: vi.fn(),
  signOut: vi.fn(),
  sendEmailVerification: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  updatePassword: vi.fn(),
  updateProfile: vi.fn(),
  reauthenticateWithPopup: vi.fn(),
}));
vi.mock('firebase/database');
vi.mock('../../services/auditService', () => ({
  logSecurityEvent: { login: vi.fn(), logout: vi.fn(), roleChange: vi.fn() },
}));
const mockFirebaseCore = vi.hoisted((): Record<string, unknown> => ({
  auth: {},
  app: {},
  database: {},
  googleProvider: {},
  isLocalDevelopment: false,
}));
vi.mock('../../services/firebaseCore', () => mockFirebaseCore);

// Test component to access auth context
const TestComponent = () => {
  const { user, profile, loading, login, loginWithEmail, loginWithStudentId, registerWithEmail, sendPasswordReset, setupStudentCredentials, completeGoogleRegistration, logout, switchRole } = useAuth();
  
  return (
    <div>
      <div data-testid="loading">{loading ? 'loading' : 'ready'}</div>
      <div data-testid="user">{user ? user.email : 'no-user'}</div>
      <div data-testid="profile">{profile ? profile.role : 'no-profile'}</div>
      <button onClick={login} data-testid="login-btn">Login</button>
      <button onClick={() => loginWithEmail('student@test.com', 'student')} data-testid="email-login-btn">Email login</button>
      <button onClick={() => loginWithEmail('unverified@student.test', 'password123').catch(() => {})} data-testid="unverified-login-btn">Unverified login</button>
      <button onClick={() => loginWithStudentId('student-7', 'password123')} data-testid="student-id-login-btn">Student ID login</button>
      <button onClick={() => registerWithEmail('new@student.test', 'password123', 'New Student', 'new-student-7')} data-testid="register-btn">Register</button>
      <button onClick={() => sendPasswordReset('student@test.com')} data-testid="reset-btn">Reset password</button>
      <button onClick={() => setupStudentCredentials({ studentId: 'DIFFERENT-ID', password: 'password123', firstName: 'QA', familyName: 'Student' }).catch(() => {})} data-testid="setup-btn">Set up credentials</button>
      <button onClick={() => completeGoogleRegistration({ studentId: 'google-7', password: 'password123', firstName: 'Google', familyName: 'Student' }).catch(() => {})} data-testid="google-complete-btn">Complete Google registration</button>
      <button onClick={() => switchRole('teacher')} data-testid="switch-role-teacher-btn">Switch role</button>
      <button onClick={logout} data-testid="logout-btn">Logout</button>
    </div>
  );
};

describe('AuthContext', () => {
  let mockOnAuthStateChanged: any;
  let mockOnValue: any;
  let mockSignInWithEmailAndPassword: any;
  let mockSignInWithCustomToken: any;
  let mockSendEmailVerification: any;
  let mockSendPasswordResetEmail: any;
  let mockSignOut: any;
  let mockReauthenticateWithPopup: any;
  let mockSet: any;
  let mockRemove: any;
  let mockGet: any;
  
  beforeEach(() => {
    // Reset all mocks
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    delete (mockFirebaseCore.auth as Record<string, unknown>).currentUser;
    
    // Mock Firebase Auth functions
    mockOnAuthStateChanged = vi.fn((auth, callback) => {
      // Immediately call with null user (logged out state)
      callback(null);
      return vi.fn(); // Return unsubscribe function
    });
    
    mockSignInWithEmailAndPassword = vi.fn();
    mockSignInWithCustomToken = vi.fn();
    mockSendEmailVerification = vi.fn().mockResolvedValue(undefined);
    mockSendPasswordResetEmail = vi.fn().mockResolvedValue(undefined);
    mockSignOut = vi.fn();
    mockReauthenticateWithPopup = vi.fn().mockResolvedValue(undefined);
    
    vi.mocked(firebaseAuth.onAuthStateChanged).mockImplementation(mockOnAuthStateChanged);
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockImplementation(mockSignInWithEmailAndPassword);
    vi.mocked(firebaseAuth.signInWithCustomToken).mockImplementation(mockSignInWithCustomToken);
    vi.mocked(firebaseAuth.sendEmailVerification).mockImplementation(mockSendEmailVerification);
    vi.mocked(firebaseAuth.sendPasswordResetEmail).mockImplementation(mockSendPasswordResetEmail);
    vi.mocked(firebaseAuth.signOut).mockImplementation(mockSignOut);
    vi.mocked(firebaseAuth.reauthenticateWithPopup).mockImplementation(mockReauthenticateWithPopup);
    
    // Mock Firebase Database functions
    mockOnValue = vi.fn();
    mockSet = vi.fn().mockResolvedValue(undefined);
    mockRemove = vi.fn().mockResolvedValue(undefined);
    mockGet = vi.fn();
    
    vi.mocked(firebaseDatabase.ref).mockReturnValue({} as any);
    vi.mocked(firebaseDatabase.onValue).mockImplementation(mockOnValue);
    vi.mocked(firebaseDatabase.set).mockImplementation(mockSet);
    vi.mocked(firebaseDatabase.remove).mockImplementation(mockRemove);
    vi.mocked(firebaseDatabase.get).mockImplementation(mockGet);
    vi.mocked(firebaseDatabase.serverTimestamp).mockReturnValue({} as any);
  });
  
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('should initialize with loading state', async () => {
    // Mock onAuthStateChanged to not call callback immediately
    let authCallback: any;
    mockOnAuthStateChanged.mockImplementation((auth, callback) => {
      authCallback = callback;
      // Don't call callback immediately - simulates loading
      return vi.fn();
    });
    
    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );
    
    // While auth is unresolved, the provider withholds children entirely.
    expect(screen.queryByTestId('loading')).not.toBeInTheDocument();
    
    // Now resolve auth state
    await waitFor(() => {
      if (authCallback) authCallback(null);
    });
    
    // After auth resolves, should be ready
    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('ready');
    });
  });

  it.each(['teacher', 'student'])('waits for the returning Google %s profile before exposing the session', async (role) => {
    let authChanged: (user: unknown) => void = () => {};
    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      authChanged = callback;
      callback(null);
      return vi.fn();
    });
    mockOnValue.mockReturnValue(vi.fn());
    render(<AuthProvider><TestComponent /></AuthProvider>);

    await act(async () => {
      authChanged({
        uid: 'returning-google',
        email: 'returning@example.test',
        emailVerified: true,
        providerData: [{ providerId: 'google.com' }],
      });
    });
    expect(screen.getByTestId('user')).toHaveTextContent('no-user');
    expect(screen.getByTestId('profile')).toHaveTextContent('no-profile');

    const resolveProfile = mockOnValue.mock.calls[1][1];
    await act(async () => {
      resolveProfile({ val: () => ({ role, status: 'active' }) });
    });
    expect(screen.getByTestId('user')).toHaveTextContent('returning@example.test');
    expect(screen.getByTestId('profile')).toHaveTextContent(role);
  });

  it('defers first-time Google profile creation until student registration is completed', async () => {
    const mockUser = {
      uid: 'test-uid-123',
      emailVerified: true,
      email: 'student@test.com',
      displayName: 'Test Student',
      photoURL: 'https://example.com/photo.jpg'
    };
    
    // Mock successful login
    vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue({ user: mockUser } as firebaseAuth.UserCredential);
    
    // Mock get to return no existing profile
    mockGet.mockResolvedValue({
      exists: () => false,
      val: () => null
    });
    
    // Mock onValue to call callback with null (no profile)
    mockOnValue.mockImplementation((ref, callback) => {
      callback({
        exists: () => false,
        val: () => null
      });
      return vi.fn();
    });
    
    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );
    
    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('ready');
    });
    
    // Trigger login
    const loginBtn = screen.getByTestId('login-btn');
    await act(async () => {
      loginBtn.click();
    });
    
    await waitFor(() => {
      expect(firebaseAuth.signInWithPopup).toHaveBeenCalled();
    });
    
    expect(mockSet).not.toHaveBeenCalled();
  });

  it('supports email/password sign-in and creates a safe student profile when one is missing', async () => {
    const mockUser = {
      uid: 'email-student-uid',
      emailVerified: true,
      email: 'student@test.com',
      displayName: 'Email Student',
      photoURL: null,
    };
    mockSignInWithEmailAndPassword.mockResolvedValue({ user: mockUser });
    mockGet.mockResolvedValue({ exists: () => false, val: () => null });
    mockOnValue.mockImplementation((ref, callback) => {
      callback({ exists: () => false, val: () => null });
      return vi.fn();
    });

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));

    await act(async () => screen.getByTestId('email-login-btn').click());

    expect(mockSignInWithEmailAndPassword).toHaveBeenCalledWith({}, 'student@test.com', 'student');
    expect(mockSet).toHaveBeenCalledWith({}, expect.objectContaining({ role: 'student', status: 'active' }));
  });

  it('keeps an unfinished Google account in registration when it signs in with email and password', async () => {
    mockSignInWithEmailAndPassword.mockResolvedValue({
      user: {
        uid: 'unfinished-google-uid',
        email: 'student@test.com',
        emailVerified: true,
        providerData: [{ providerId: 'google.com' }, { providerId: 'password' }],
      },
    });
    mockGet.mockResolvedValue({ exists: () => false, val: () => null });

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));
    await act(async () => screen.getByTestId('email-login-btn').click());

    expect(mockGet).toHaveBeenCalledOnce();
    expect(mockSet).not.toHaveBeenCalled();
  });

  it('uses a Firebase custom token for student-ID sign-in without returning the email to the browser', async () => {
    const mockUser = {
      uid: 'student-id-uid',
      emailVerified: true,
      email: 'student@test.com',
      displayName: 'Student',
      photoURL: null,
      getIdToken: vi.fn().mockResolvedValue('firebase-id-token'),
    };
    mockSignInWithCustomToken.mockResolvedValue({ user: mockUser });
    mockGet.mockResolvedValue({
      exists: () => true,
      val: () => ({ uid: mockUser.uid, email: mockUser.email, role: 'student', status: 'active' }),
    });
    mockOnValue.mockImplementation((ref, callback) => {
      callback({ exists: () => true, val: () => ({ uid: mockUser.uid, email: mockUser.email, role: 'student', status: 'active' }) });
      return vi.fn();
    });
    vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'https://student-auth.example');
    const mockFetch = vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).endsWith('/auth/student/login')
        ? { customToken: 'one-time-custom-token' }
        : { studentId: 'student-7' },
    }));
    vi.stubGlobal('fetch', mockFetch);

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));
    await act(async () => screen.getByTestId('student-id-login-btn').click());

    expect(mockSignInWithCustomToken).toHaveBeenCalledWith({}, 'one-time-custom-token');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith('https://student-auth.example/auth/student/login', expect.any(Object));
  });

  it('skips the ensure-id Worker call on email login when student_identifiers already exists', async () => {
    const mockUser = {
      uid: 'returning-student-uid',
      emailVerified: true,
      email: 'student@test.com',
      displayName: 'Returning Student',
      photoURL: null,
      getIdToken: vi.fn().mockResolvedValue('firebase-id-token'),
    };
    mockSignInWithEmailAndPassword.mockResolvedValue({ user: mockUser });
    mockGet
      .mockResolvedValueOnce({
        exists: () => true,
        val: () => ({ uid: mockUser.uid, email: mockUser.email, role: 'student', status: 'active' }),
      })
      .mockResolvedValueOnce({
        exists: () => true,
        val: () => ({ studentId: 'STU-EXISTING' }),
      });
    mockOnValue.mockImplementation((_ref, callback) => {
      callback({ exists: () => true, val: () => ({ uid: mockUser.uid, email: mockUser.email, role: 'student', status: 'active' }) });
      return vi.fn();
    });
    vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'https://student-auth.example');
    const mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));
    await act(async () => screen.getByTestId('email-login-btn').click());

    expect(mockSignInWithEmailAndPassword).toHaveBeenCalledWith({}, 'student@test.com', 'student');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('ignores stale ensure-id results if the user signs out before the background check resolves', async () => {
    const mockUser = {
      uid: 'stale-student-uid',
      emailVerified: true,
      email: 'student@test.com',
      displayName: 'Stale Student',
      photoURL: null,
      getIdToken: vi.fn().mockResolvedValue('firebase-id-token'),
    };
    let resolveIdentifierRead: (value: unknown) => void = () => {};
    mockSignInWithEmailAndPassword.mockResolvedValue({ user: mockUser });
    mockGet
      .mockResolvedValueOnce({
        exists: () => true,
        val: () => ({ uid: mockUser.uid, email: mockUser.email, role: 'student', status: 'active' }),
      })
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveIdentifierRead = resolve;
      }));
    mockOnValue.mockImplementation((_ref, callback) => {
      callback({ exists: () => true, val: () => ({ uid: mockUser.uid, email: mockUser.email, role: 'student', status: 'active' }) });
      return vi.fn();
    });
    vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'https://student-auth.example');
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ studentId: 'STU-STALE' }),
    });
    vi.stubGlobal('fetch', mockFetch);

    const StudentIdProbe = () => {
      const { studentId } = useAuth();
      return <div data-testid="student-id">{studentId ?? 'none'}</div>;
    };

    render(<AuthProvider><TestComponent /><StudentIdProbe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));
    await act(async () => screen.getByTestId('email-login-btn').click());
    await act(async () => screen.getByTestId('logout-btn').click());

    await act(async () => {
      resolveIdentifierRead({ exists: () => true, val: () => ({ studentId: 'STU-STALE' }) });
      await Promise.resolve();
    });

    expect(screen.getByTestId('student-id')).toHaveTextContent('none');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('ignores stale ensure-id results that resolve while firebaseSignOut is still in flight', async () => {
    const mockUser = {
      uid: 'mid-logout-student-uid',
      emailVerified: true,
      email: 'student@test.com',
      displayName: 'Mid Logout Student',
      photoURL: null,
      getIdToken: vi.fn().mockResolvedValue('firebase-id-token'),
    };
    let resolveIdentifierRead: (value: unknown) => void = () => {};
    let resolveSignOut: () => void = () => {};
    mockSignInWithEmailAndPassword.mockResolvedValue({ user: mockUser });
    mockSignOut.mockImplementationOnce(() => new Promise<void>((resolve) => {
      resolveSignOut = resolve;
    }));
    mockGet
      .mockResolvedValueOnce({
        exists: () => true,
        val: () => ({ uid: mockUser.uid, email: mockUser.email, role: 'student', status: 'active' }),
      })
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveIdentifierRead = resolve;
      }));
    mockOnValue.mockImplementation((_ref, callback) => {
      callback({ exists: () => true, val: () => ({ uid: mockUser.uid, email: mockUser.email, role: 'student', status: 'active' }) });
      return vi.fn();
    });
    vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'https://student-auth.example');
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ studentId: 'STU-MID-LOGOUT' }),
    });
    vi.stubGlobal('fetch', mockFetch);

    const StudentIdProbe = () => {
      const { studentId } = useAuth();
      return <div data-testid="student-id">{studentId ?? 'none'}</div>;
    };

    render(<AuthProvider><TestComponent /><StudentIdProbe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));
    await act(async () => screen.getByTestId('email-login-btn').click());

    // Start logout without resolving firebaseSignOut yet
    act(() => {
      screen.getByTestId('logout-btn').click();
    });

    // Resolve background identifier read while sign-out is still pending
    await act(async () => {
      resolveIdentifierRead({ exists: () => true, val: () => ({ studentId: 'STU-MID-LOGOUT' }) });
      await Promise.resolve();
    });

    expect(screen.getByTestId('student-id')).toHaveTextContent('none');
    expect(mockFetch).not.toHaveBeenCalled();

    await act(async () => {
      resolveSignOut();
      await Promise.resolve();
    });
    expect(screen.getByTestId('student-id')).toHaveTextContent('none');
  });

  it('rejects changing an assigned ID before updating the password', async () => {
    const { auth } = await import('../../services/firebaseCore');
    Object.assign(auth, { currentUser: { uid: 'google-student', getIdToken: vi.fn() } });
    mockGet.mockResolvedValue({ val: () => ({ studentId: 'STU-ASSIGNED' }) });
    try {
      render(<AuthProvider><TestComponent /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));
      await act(async () => screen.getByTestId('setup-btn').click());
      expect(mockGet).toHaveBeenCalled();
      expect(firebaseAuth.updatePassword).not.toHaveBeenCalled();
    } finally {
      delete (auth as unknown as { currentUser?: unknown }).currentUser;
    }
  });

  it('reauthenticates and sets Google credentials before requesting profile creation from the Worker', async () => {
    const mockUser = {
      uid: 'google-new-uid', email: 'google-new@example.com', emailVerified: true,
      photoURL: null, getIdToken: vi.fn().mockResolvedValue('token'), reload: vi.fn().mockResolvedValue(undefined),
    };
    const { auth, googleProvider } = await import('../../services/firebaseCore');
    Object.assign(auth, { currentUser: mockUser });
    vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'https://student-auth.example');
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ studentId: 'google-7' }),
    });
    vi.stubGlobal('fetch', mockFetch);
    mockGet.mockResolvedValue({ exists: () => false, val: () => null });
    mockOnValue.mockImplementation((_ref, callback) => {
      callback({ exists: () => false, val: () => null });
      return vi.fn();
    });
    vi.mocked(firebaseAuth.updatePassword)
      .mockRejectedValueOnce(Object.assign(new Error('recent login required'), { code: 'auth/requires-recent-login' }))
      .mockResolvedValueOnce(undefined);

    try {
      render(<AuthProvider><TestComponent /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));
      await act(async () => screen.getByTestId('google-complete-btn').click());

      expect(mockReauthenticateWithPopup).toHaveBeenCalledWith(mockUser, googleProvider);
      expect(firebaseAuth.updatePassword).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.invocationCallOrder[0]).toBeGreaterThan(firebaseAuth.updatePassword.mock.invocationCallOrder.at(-1)!);
      expect(mockFetch).toHaveBeenCalledWith('https://student-auth.example/auth/student/ensure-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
        body: JSON.stringify({
          studentId: 'google-7',
          firstName: 'Google',
          familyName: 'Student',
          displayName: 'Google Student',
          registerGoogle: true,
        }),
      });
      expect(mockSet).not.toHaveBeenCalled();
    } finally {
      delete (auth as unknown as { currentUser?: unknown }).currentUser;
    }
  });

  it('uses Firebase password-reset email without requiring a Cloud Function', async () => {
    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));
    await act(async () => screen.getByTestId('reset-btn').click());

    expect(mockSendPasswordResetEmail).toHaveBeenCalledWith({}, 'student@test.com', {
      url: `${window.location.origin}/login`,
      handleCodeInApp: false,
    });
  });

  it('withholds unverified auth state and profile listeners while verification is pending, including restored sessions', async () => {
    const unverifiedUser = {
      uid: 'unverified-uid', email: 'unverified@student.test', emailVerified: false,
      getIdToken: vi.fn(),
    };
    let authCallback: (user: unknown) => void;
    let finishVerification: () => void;
    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      authCallback = callback;
      callback(unverifiedUser);
      return vi.fn();
    });
    mockSignInWithEmailAndPassword.mockImplementation(async () => {
      authCallback(unverifiedUser);
      return { user: unverifiedUser };
    });
    mockSendEmailVerification.mockImplementation(() => new Promise<void>(resolve => { finishVerification = resolve; }));
    mockOnValue.mockImplementation((_ref, callback) => {
      callback({ val: () => ({ role: 'student', status: 'active' }) });
      return vi.fn();
    });
    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));
    expect(screen.getByTestId('user').textContent).toBe('no-user');
    expect(screen.getByTestId('profile').textContent).toBe('no-profile');
    expect(mockOnValue).not.toHaveBeenCalled();
    await act(async () => screen.getByTestId('unverified-login-btn').click());
    expect(mockSendEmailVerification).toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(screen.getByTestId('user').textContent).toBe('no-user');
    expect(screen.getByTestId('profile').textContent).toBe('no-profile');
    expect(mockOnValue).not.toHaveBeenCalled();
    await act(async () => finishVerification());
    expect(mockSignOut).toHaveBeenCalled();
    await act(async () => authCallback({ ...unverifiedUser, emailVerified: true }));
    expect(screen.getByTestId('user').textContent).toBe(unverifiedUser.email);
    expect(screen.getByTestId('profile').textContent).toBe('student');
  });

  it('sends verification and blocks unverified password accounts', async () => {
    mockSignInWithEmailAndPassword.mockResolvedValue({
      user: {
        uid: 'unverified-uid',
        email: 'unverified@student.test',
        emailVerified: false,
        getIdToken: vi.fn(),
      },
    });

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));
    await act(async () => screen.getByTestId('unverified-login-btn').click());

    expect(mockSendEmailVerification).toHaveBeenCalledWith(expect.objectContaining({ email: 'unverified@student.test' }), {
      url: `${window.location.origin}/login`,
      handleCodeInApp: false,
    });
    expect(mockSignOut).toHaveBeenCalled();
  });

  it('does not grant super admin from a public environment variable', async () => {
    const superAdminEmail = 'admin@example.com';
    
    // Mock environment variable
    vi.stubEnv('VITE_SUPER_ADMIN_EMAIL', superAdminEmail);
    
    const mockUser = {
      uid: 'admin-uid',
      emailVerified: true,
      email: superAdminEmail,
      displayName: 'Super Admin',
      photoURL: null
    };
    
    // Mock onAuthStateChanged to call with admin user
    mockOnAuthStateChanged.mockImplementation((auth, callback) => {
      callback(mockUser);
      return vi.fn();
    });
    
    // Mock onValue to return no existing profile
    mockOnValue.mockImplementation((ref, callback) => {
      callback({
        exists: () => false,
        val: () => null
      });
      return vi.fn();
    });
    
    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );
    
    await waitFor(() => expect(screen.getByTestId('profile').textContent).toBe('no-profile'));
    expect(mockSet).not.toHaveBeenCalled();
    
    vi.unstubAllEnvs();
  });

  it('should clear user state on logout', async () => {
    const mockUser = {
      uid: 'test-uid',
      emailVerified: true,
      email: 'test@example.com',
      displayName: 'Test User',
      photoURL: null
    };
    
    // Start with logged in user
    mockOnAuthStateChanged.mockImplementation((auth, callback) => {
      callback(mockUser);
      return vi.fn();
    });
    
    mockOnValue.mockImplementation((ref, callback) => {
      callback({
        exists: () => true,
        val: () => ({
          uid: 'test-uid',
          email: 'test@example.com',
          role: 'student',
          status: 'active'
        })
      });
      return vi.fn();
    });
    
    const { rerender } = render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );
    
    await waitFor(() => {
      expect(screen.getByTestId('user').textContent).toBe('test@example.com');
    });
    
    // Mock logout
    mockSignOut.mockResolvedValue(undefined);
    
    // Update mock to return null after logout
    mockOnAuthStateChanged.mockImplementation((auth, callback) => {
      callback(null);
      return vi.fn();
    });
    
    const logoutBtn = screen.getByTestId('logout-btn');
    await act(async () => {
      logoutBtn.click();
    });
    
    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalled();
    });
    
    // Rerender to trigger state update
    rerender(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );
    
    await waitFor(() => {
      expect(screen.getByTestId('user').textContent).toBe('no-user');
    });
  });

  it('should update profile when RTDB changes', async () => {
    const mockUser = {
      uid: 'test-uid',
      emailVerified: true,
      email: 'test@example.com',
      displayName: 'Test User',
      photoURL: null
    };
    
    let profileCallback: any;
    
    mockOnAuthStateChanged.mockImplementation((auth, callback) => {
      callback(mockUser);
      return vi.fn();
    });
    
    mockOnValue.mockImplementation((ref, callback) => {
      profileCallback = callback;
      // Initial profile
      callback({
        exists: () => true,
        val: () => ({
          uid: 'test-uid',
          email: 'test@example.com',
          role: 'student',
          status: 'active'
        })
      });
      return vi.fn();
    });
    
    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );
    
    await waitFor(() => {
      expect(screen.getByTestId('profile').textContent).toBe('student');
    });
    
    // Simulate profile update in RTDB
    await act(async () => {
      profileCallback({
        exists: () => true,
        val: () => ({
          uid: 'test-uid',
          email: 'test@example.com',
          role: 'teacher',
          status: 'active',
          invitedBy: 'admin-uid'
        })
      });
    });
    
    await waitFor(() => {
      expect(screen.getByTestId('profile').textContent).toBe('teacher');
    });
  });

  it('pre-warms the RTDB connection before auth and Worker calls across all login and registration entrypoints', async () => {
    const warmSpy = vi.fn();
    mockFirebaseCore.warmRealtimeDatabaseConnection = warmSpy;

    const mockUser = {
      uid: 'prewarm-uid',
      emailVerified: true,
      email: 'student@test.com',
      displayName: 'Student',
      photoURL: null,
      getIdToken: vi.fn().mockResolvedValue('token'),
    };

    vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue({ user: mockUser } as unknown as firebaseAuth.UserCredential);
    mockSignInWithEmailAndPassword.mockResolvedValue({ user: mockUser });
    mockSignInWithCustomToken.mockResolvedValue({ user: mockUser });
    mockGet.mockResolvedValue({
      exists: () => true,
      val: () => ({ uid: mockUser.uid, email: mockUser.email, role: 'student', status: 'active' }),
    });
    vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'https://student-auth.example');
    const mockFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ customToken: 'custom-token' }),
    }));
    vi.stubGlobal('fetch', mockFetch);

    try {
      render(<AuthProvider><TestComponent /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));

      // 1. Google login
      await act(async () => screen.getByTestId('login-btn').click());
      expect(warmSpy).toHaveBeenCalledTimes(1);
      expect(warmSpy.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(firebaseAuth.signInWithPopup).mock.invocationCallOrder[0],
      );

      // 2. Email login
      await act(async () => screen.getByTestId('email-login-btn').click());
      expect(warmSpy).toHaveBeenCalledTimes(2);
      expect(warmSpy.mock.invocationCallOrder[1]).toBeLessThan(
        mockSignInWithEmailAndPassword.mock.invocationCallOrder[0],
      );

      // 3. Student ID login (must fire before Worker fetch)
      mockFetch.mockClear();
      await act(async () => screen.getByTestId('student-id-login-btn').click());
      expect(warmSpy).toHaveBeenCalledTimes(3);
      expect(warmSpy.mock.invocationCallOrder[2]).toBeLessThan(
        mockFetch.mock.invocationCallOrder[0],
      );

      // 4. Student registration (must fire before Worker fetch)
      mockFetch.mockClear();
      await act(async () => screen.getByTestId('register-btn').click());
      expect(warmSpy).toHaveBeenCalledTimes(4);
      expect(warmSpy.mock.invocationCallOrder[3]).toBeLessThan(
        mockFetch.mock.invocationCallOrder[0],
      );
    } finally {
      delete mockFirebaseCore.warmRealtimeDatabaseConnection;
    }
  });

  it('completes registration cleanly when partial firebaseCore mocks omit warmRealtimeDatabaseConnection', async () => {
    delete mockFirebaseCore.warmRealtimeDatabaseConnection;
    const mockUser = {
      uid: 'partial-mock-uid',
      emailVerified: true,
      email: 'new@student.test',
      displayName: 'New Student',
      photoURL: null,
    };
    mockSignInWithCustomToken.mockResolvedValue({ user: mockUser });
    mockGet.mockResolvedValue({
      exists: () => true,
      val: () => ({ uid: mockUser.uid, email: mockUser.email, role: 'student', status: 'active' }),
    });
    vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'https://student-auth.example');
    const mockFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ customToken: 'reg-token' }),
    }));
    vi.stubGlobal('fetch', mockFetch);

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));

    await act(async () => screen.getByTestId('register-btn').click());
    expect(mockFetch).toHaveBeenCalledWith('https://student-auth.example/auth/student/register', expect.any(Object));
    expect(mockSignInWithCustomToken).toHaveBeenCalledWith({}, 'reg-token');
  });

  it('logs login security audit without passing email for regular users', async () => {
    const mockUser = {
      uid: 'regular-student-uid',
      emailVerified: true,
      email: 'student@test.com',
      displayName: 'Regular Student',
      photoURL: null,
    };
    mockSignInWithEmailAndPassword.mockResolvedValue({ user: mockUser });
    mockGet.mockResolvedValue({
      exists: () => true,
      val: () => ({ uid: mockUser.uid, email: mockUser.email, role: 'student', status: 'active' }),
    });

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));

    await act(async () => screen.getByTestId('email-login-btn').click());

    await waitFor(() => {
      expect(auditService.logSecurityEvent.login).toHaveBeenCalledTimes(1);
    });
    expect(auditService.logSecurityEvent.login).toHaveBeenCalledWith('regular-student-uid', 'student');
    expect(vi.mocked(auditService.logSecurityEvent.login).mock.calls[0]).toHaveLength(2);
  });

  it('suppresses login and logout security audit events for synthetic probe accounts', async () => {
    const probeUser = {
      uid: 'synthetic-probe-uid',
      emailVerified: true,
      email: 'probe@synthetic.test',
      displayName: 'Synthetic Probe',
      photoURL: null,
    };
    const probeProfile = {
      uid: probeUser.uid,
      email: probeUser.email,
      role: 'teacher',
      status: 'active',
      isSyntheticProbe: true,
    };

    mockSignInWithEmailAndPassword.mockResolvedValue({ user: probeUser });
    mockGet.mockResolvedValue({
      exists: () => true,
      val: () => probeProfile,
    });
    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      callback(probeUser);
      return vi.fn();
    });
    mockOnValue.mockImplementation((_ref, callback) => {
      callback({ exists: () => true, val: () => probeProfile });
      return vi.fn();
    });
    mockSignOut.mockResolvedValue(undefined);

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('profile').textContent).toBe('teacher'));

    await act(async () => screen.getByTestId('email-login-btn').click());
    await act(async () => screen.getByTestId('logout-btn').click());
    await Promise.resolve();
    await Promise.resolve();

    expect(auditService.logSecurityEvent.login).not.toHaveBeenCalled();
    expect(auditService.logSecurityEvent.logout).not.toHaveBeenCalled();
  });

  it('passes a normalized SecurityAuthContext to logSecurityEvent.roleChange on switchRole', async () => {
    const adminUser = {
      uid: 'super-admin-uid',
      emailVerified: true,
      email: 'admin@school.test',
      displayName: 'Super Admin',
      photoURL: null,
    };
    const adminProfile = {
      uid: adminUser.uid,
      email: adminUser.email,
      role: 'super_admin',
      status: 'active',
    };

    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      callback(adminUser);
      return vi.fn();
    });
    mockOnValue.mockImplementation((_ref, callback) => {
      callback({ exists: () => true, val: () => adminProfile });
      return vi.fn();
    });

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('profile').textContent).toBe('super_admin'));

    await act(async () => screen.getByTestId('switch-role-teacher-btn').click());

    await waitFor(() => {
      expect(auditService.logSecurityEvent.roleChange).toHaveBeenCalledTimes(1);
    });
    expect(auditService.logSecurityEvent.roleChange).toHaveBeenCalledWith(
      {
        userId: 'super-admin-uid',
        userRole: 'teacher',
        activeRole: 'teacher',
        roles: ['super_admin', 'teacher', 'student'],
        isActive: true,
      },
      'super-admin-uid',
      'super_admin',
      'teacher',
    );
  });

  it('removes forceReauth and signs out when forceReauth triggers for the active account', async () => {
    const teacherUser = {
      uid: 'teacher-uid-1',
      emailVerified: true,
      email: 'teacher@school.test',
      displayName: 'Teacher One',
      photoURL: null,
    };
    (mockFirebaseCore.auth as Record<string, unknown>).currentUser = teacherUser;

    let profileCallback: ((snap: { val: () => unknown }) => void) | null = null;
    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      callback(teacherUser);
      return vi.fn();
    });
    mockOnValue.mockImplementation((_ref, callback) => {
      profileCallback = callback;
      callback({ val: () => ({ uid: teacherUser.uid, role: 'teacher', status: 'active' }) });
      return vi.fn();
    });
    mockSignOut.mockResolvedValue(undefined);

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('profile').textContent).toBe('teacher'));

    await act(async () => {
      await profileCallback?.({
        val: () => ({ uid: teacherUser.uid, role: 'student', status: 'active', forceReauth: true }),
      });
    });

    expect(mockRemove).toHaveBeenCalledTimes(1);
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('luyentap:auth:active_uid')).toBeNull();
  });

  it('detaches stale tab listeners on cross-tab account switch and never signs out the newer admin session', async () => {
    const teacherUser = {
      uid: 'teacher-uid-stale',
      emailVerified: true,
      email: 'teacher@school.test',
      displayName: 'Stale Teacher',
      photoURL: null,
    };
    (mockFirebaseCore.auth as Record<string, unknown>).currentUser = teacherUser;

    const profileUnsubscribe = vi.fn();
    let profileCallback: ((snap: { val: () => unknown }) => void) | null = null;
    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      callback(teacherUser);
      return vi.fn();
    });
    let onValueCall = 0;
    mockOnValue.mockImplementation((_ref, callback) => {
      onValueCall += 1;
      if (onValueCall === 2) {
        profileCallback = callback;
        callback({ val: () => ({ uid: teacherUser.uid, role: 'teacher', status: 'active' }) });
        return profileUnsubscribe;
      }
      return vi.fn();
    });

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('profile').textContent).toBe('teacher'));

    // Another tab signs in as super_admin on the same origin.
    localStorage.setItem('luyentap:auth:active_uid', 'admin-uid-active');
    await act(async () => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'luyentap:auth:active_uid',
          newValue: 'admin-uid-active',
        }),
      );
    });

    expect(profileUnsubscribe).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('user').textContent).toBe('no-user');

    // Even if a late forceReauth snapshot fires on the old callback, it must NOT remove forceReauth or sign out.
    await act(async () => {
      await profileCallback?.({
        val: () => ({ uid: teacherUser.uid, role: 'student', status: 'active', forceReauth: true }),
      });
    });

    expect(mockRemove).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(localStorage.getItem('luyentap:auth:active_uid')).toBe('admin-uid-active');
  });

  it('aborts forceReauth sign-out without removing forceReauth when the origin marker already belongs to another account', async () => {
    const teacherUser = {
      uid: 'teacher-uid-frozen',
      emailVerified: true,
      email: 'teacher@school.test',
      displayName: 'Frozen Tab Teacher',
      photoURL: null,
    };
    (mockFirebaseCore.auth as Record<string, unknown>).currentUser = teacherUser;

    let profileCallback: ((snap: { val: () => unknown }) => void) | null = null;
    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      callback(teacherUser);
      return vi.fn();
    });
    let onValueCall = 0;
    mockOnValue.mockImplementation((_ref, callback) => {
      onValueCall += 1;
      if (onValueCall === 2) {
        profileCallback = callback;
        callback({ val: () => ({ uid: teacherUser.uid, role: 'teacher', status: 'active' }) });
      }
      return vi.fn();
    });

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('profile').textContent).toBe('teacher'));

    // Simulate a frozen tab that missed the storage event, but localStorage already holds the newer admin UID.
    localStorage.setItem('luyentap:auth:active_uid', 'admin-uid-active');

    await act(async () => {
      await profileCallback?.({
        val: () => ({ uid: teacherUser.uid, role: 'student', status: 'active', forceReauth: true }),
      });
    });

    expect(mockRemove).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(localStorage.getItem('luyentap:auth:active_uid')).toBe('admin-uid-active');
  });

  it('aborts firebaseSignOut if auth.currentUser switches while forceReauth removal is awaiting', async () => {
    const teacherUser = {
      uid: 'teacher-uid-race',
      emailVerified: true,
      email: 'teacher@school.test',
      displayName: 'Race Teacher',
      photoURL: null,
    };
    (mockFirebaseCore.auth as Record<string, unknown>).currentUser = teacherUser;

    let resolveRemove: (() => void) | null = null;
    mockRemove.mockImplementation(
      () => new Promise<void>((resolve) => { resolveRemove = resolve; }),
    );

    let profileCallback: ((snap: { val: () => unknown }) => Promise<void>) | null = null;
    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      callback(teacherUser);
      return vi.fn();
    });
    let onValueCall = 0;
    mockOnValue.mockImplementation((_ref, callback) => {
      onValueCall += 1;
      if (onValueCall === 2) {
        profileCallback = callback;
        callback({ val: () => ({ uid: teacherUser.uid, role: 'teacher', status: 'active' }) });
      }
      return vi.fn();
    });

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('profile').textContent).toBe('teacher'));

    const pendingForceLogout = profileCallback?.({
      val: () => ({ uid: teacherUser.uid, role: 'student', status: 'active', forceReauth: true }),
    });

    // Switch auth.currentUser to super_admin before remove() resolves.
    (mockFirebaseCore.auth as Record<string, unknown>).currentUser = { uid: 'admin-uid-new' };

    await act(async () => {
      resolveRemove?.();
      await pendingForceLogout;
    });

    expect(mockRemove).toHaveBeenCalledTimes(1);
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('ignores stale cross-tab storage messages older than the active origin marker', async () => {
    const adminUser = {
      uid: 'admin-uid-current',
      emailVerified: true,
      email: 'admin@school.test',
      displayName: 'Current Admin',
      photoURL: null,
    };
    (mockFirebaseCore.auth as Record<string, unknown>).currentUser = adminUser;

    const profileUnsubscribe = vi.fn();
    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      callback(adminUser);
      return vi.fn();
    });
    let onValueCall = 0;
    mockOnValue.mockImplementation((_ref, callback) => {
      onValueCall += 1;
      if (onValueCall === 2) {
        callback({ val: () => ({ uid: adminUser.uid, role: 'super_admin', status: 'active' }) });
        return profileUnsubscribe;
      }
      return vi.fn();
    });

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('profile').textContent).toBe('super_admin'));

    // Dispatch a delayed/older message from another tab while localStorage still names admin-uid-current.
    await act(async () => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'luyentap:auth:active_uid',
          newValue: 'teacher-uid-old',
        }),
      );
    });

    expect(profileUnsubscribe).not.toHaveBeenCalled();
    expect(screen.getByTestId('profile').textContent).toBe('super_admin');
  });

  it('does not let an in-flight force-logout from account A suppress force-logout for newly active account B', async () => {
    const userA = {
      uid: 'user-a',
      emailVerified: true,
      email: 'a@school.test',
      displayName: 'User A',
      photoURL: null,
    };
    const userB = {
      uid: 'user-b',
      emailVerified: true,
      email: 'b@school.test',
      displayName: 'User B',
      photoURL: null,
    };

    let authChanged: ((user: unknown) => void) | null = null;
    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      authChanged = callback;
      (mockFirebaseCore.auth as Record<string, unknown>).currentUser = userA;
      callback(userA);
      return vi.fn();
    });

    const profileCallbacks: Array<(snap: { val: () => unknown }) => Promise<void>> = [];
    let onValueCall = 0;
    mockOnValue.mockImplementation((_ref, callback) => {
      onValueCall += 1;
      if (onValueCall % 2 === 0) {
        profileCallbacks.push(callback);
        const uid = profileCallbacks.length === 1 ? userA.uid : userB.uid;
        callback({ val: () => ({ uid, role: 'teacher', status: 'active' }) });
      }
      return vi.fn();
    });

    let resolveRemoveA: (() => void) | null = null;
    mockRemove
      .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveRemoveA = resolve; }))
      .mockResolvedValueOnce(undefined);
    mockSignOut.mockResolvedValue(undefined);

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('a@school.test'));

    // Start forceReauth on user A; remove() stays pending.
    const pendingForceA = profileCallbacks[0]({
      val: () => ({ uid: userA.uid, role: 'student', status: 'active', forceReauth: true }),
    });

    // Switch to user B while A's remove() is still in flight.
    await act(async () => {
      (mockFirebaseCore.auth as Record<string, unknown>).currentUser = userB;
      authChanged?.(userB);
    });
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('b@school.test'));

    // User B receives forceReauth while A is still unresolved -> must NOT be suppressed!
    await act(async () => {
      await profileCallbacks[1]({
        val: () => ({ uid: userB.uid, role: 'student', status: 'active', forceReauth: true }),
      });
    });

    expect(mockSignOut).toHaveBeenCalledTimes(1);

    // Resolving A afterward must not trigger a second sign-out.
    await act(async () => {
      resolveRemoveA?.();
      await pendingForceA;
    });
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  it('prevents a stale finalizeAuthenticatedLogin from overwriting the marker or signing out a newer account', async () => {
    const blockedStudent = {
      uid: 'blocked-student-a',
      emailVerified: true,
      email: 'student@test.com',
      displayName: 'Blocked Student',
      photoURL: null,
    };
    const newerAdmin = {
      uid: 'admin-b',
      emailVerified: true,
      email: 'admin@school.test',
      displayName: 'Admin B',
      photoURL: null,
    };

    let authChanged: ((user: unknown) => void) | null = null;
    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      authChanged = callback;
      callback(null);
      return vi.fn();
    });
    mockOnValue.mockImplementation((_ref, callback) => {
      callback({ val: () => ({ uid: newerAdmin.uid, role: 'super_admin', status: 'active' }) });
      return vi.fn();
    });

    let resolveProfileGet: ((snap: unknown) => void) | null = null;
    mockSignInWithEmailAndPassword.mockResolvedValue({ user: blockedStudent });
    mockGet.mockImplementationOnce(
      () => new Promise((resolve) => { resolveProfileGet = resolve; }),
    );

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));

    (mockFirebaseCore.auth as Record<string, unknown>).currentUser = blockedStudent;
    await act(async () => {
      screen.getByTestId('email-login-btn').click();
    });

    // Wait for get(userRef) to start, then switch active auth to newerAdmin before get() resolves.
    await waitFor(() => expect(resolveProfileGet).not.toBeNull());
    await act(async () => {
      (mockFirebaseCore.auth as Record<string, unknown>).currentUser = newerAdmin;
      authChanged?.(newerAdmin);
    });
    await waitFor(() => expect(screen.getByTestId('profile').textContent).toBe('super_admin'));

    // Now resolve the stale blocked-student profile read (handle expected auth/user-disabled rejection).
    await act(async () => {
      resolveProfileGet?.({
        exists: () => true,
        val: () => ({ uid: blockedStudent.uid, role: 'student', status: 'blocked' }),
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockSignOut).not.toHaveBeenCalled();
    expect(localStorage.getItem('luyentap:auth:active_uid')).toBe(newerAdmin.uid);
  });

  it('does not let an unverified fresh-tab login sign out a newer cross-tab admin session while verification email is pending', async () => {
    const unverifiedUser = {
      uid: 'unverified-student',
      emailVerified: false,
      email: 'unverified@student.test',
      displayName: 'Unverified',
      photoURL: null,
    };

    let resolveVerification: (() => void) | null = null;
    mockSignInWithEmailAndPassword.mockResolvedValue({ user: unverifiedUser });
    mockSendEmailVerification.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveVerification = resolve; }),
    );

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('ready'));

    (mockFirebaseCore.auth as Record<string, unknown>).currentUser = unverifiedUser;
    await act(async () => {
      screen.getByTestId('unverified-login-btn').click();
    });
    await waitFor(() => expect(resolveVerification).not.toBeNull());

    // Another tab signs in as super_admin on this origin while sendEmailVerification is pending.
    localStorage.setItem('luyentap:auth:active_uid', 'admin-fresh-other-tab');

    await act(async () => {
      resolveVerification?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockSignOut).not.toHaveBeenCalled();
    expect(localStorage.getItem('luyentap:auth:active_uid')).toBe('admin-fresh-other-tab');
  });

  it('does not deactivate a newly re-authenticated A session when an older A force-logout resolves after A -> B -> A', async () => {
    const userA = {
      uid: 'user-a-cycle',
      emailVerified: true,
      email: 'a@school.test',
      displayName: 'User A',
      photoURL: null,
    };
    const userB = {
      uid: 'user-b-cycle',
      emailVerified: true,
      email: 'b@school.test',
      displayName: 'User B',
      photoURL: null,
    };

    let authChanged: ((user: unknown) => void) | null = null;
    mockOnAuthStateChanged.mockImplementation((_auth, callback) => {
      authChanged = callback;
      (mockFirebaseCore.auth as Record<string, unknown>).currentUser = userA;
      callback(userA);
      return vi.fn();
    });

    const profileCallbacks: Array<(snap: { val: () => unknown }) => Promise<void>> = [];
    const profileUnsubs: Array<ReturnType<typeof vi.fn>> = [];
    let onValueCall = 0;
    mockOnValue.mockImplementation((_ref, callback) => {
      onValueCall += 1;
      if (onValueCall % 2 === 0) {
        profileCallbacks.push(callback);
        const unsub = vi.fn();
        profileUnsubs.push(unsub);
        const uid = profileCallbacks.length === 2 ? userB.uid : userA.uid;
        callback({ val: () => ({ uid, role: 'teacher', status: 'active' }) });
        return unsub;
      }
      return vi.fn();
    });

    let resolveRemoveA1: (() => void) | null = null;
    mockRemove.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveRemoveA1 = resolve; }),
    );

    render(<AuthProvider><TestComponent /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('a@school.test'));

    // Start force-logout on A (session 1); remove() stays pending.
    const pendingForceA1 = profileCallbacks[0]({
      val: () => ({ uid: userA.uid, role: 'student', status: 'active', forceReauth: true }),
    });

    // Switch A -> B -> A before A (session 1)'s remove() resolves.
    await act(async () => {
      (mockFirebaseCore.auth as Record<string, unknown>).currentUser = userB;
      authChanged?.(userB);
    });
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('b@school.test'));

    await act(async () => {
      (mockFirebaseCore.auth as Record<string, unknown>).currentUser = userA;
      authChanged?.(userA);
    });
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('a@school.test'));

    // Resolve stale A (session 1) removal -> must NOT sign out or detach the new A (session 3) listener!
    await act(async () => {
      resolveRemoveA1?.();
      await pendingForceA1;
    });

    expect(mockSignOut).not.toHaveBeenCalled();
    expect(profileUnsubs[2]).not.toHaveBeenCalled();
    expect(screen.getByTestId('user').textContent).toBe('a@school.test');
  });
});
