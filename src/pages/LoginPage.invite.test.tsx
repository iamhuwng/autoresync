import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROUTES } from '../constants/routes';

const { authState, loginMock, completeGoogleRegistrationMock } = vi.hoisted(() => ({
  authState: {
    user: null as { uid: string; email?: string; providerData?: Array<{ providerId: string }> } | null,
    profile: null as { role: string } | null,
    loading: false,
  },
  loginMock: vi.fn(),
  completeGoogleRegistrationMock: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    ...authState,
    login: loginMock,
    loginWithEmail: vi.fn(),
    loginWithStudentId: vi.fn(),
    registerWithEmail: vi.fn(),
    completeGoogleRegistration: completeGoogleRegistrationMock,
    sendPasswordReset: vi.fn(),
    logout: vi.fn(),
  }),
}));
vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));
vi.mock('../routes/PublicRoutes', () => ({
  preloadAuthenticatedRoutes: vi.fn(),
}));
vi.mock('../core/platform/storage', () => ({
  sessionStore: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
  },
}));

import LoginPage, { getPostLoginDestination } from './LoginPage';

function DestinationProbe() {
  const loc = useLocation();
  return (
    <div data-testid="dest-probe">
      {loc.pathname}
      {loc.search}
    </div>
  );
}

describe('LoginPage canonical defaults & invite preservation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.user = null;
    authState.profile = null;
    authState.loading = false;
  });

  it('uses canonical role default destinations', () => {
    expect(getPostLoginDestination('super_admin')).toBe(ROUTES.ADMIN_OVERVIEW);
    expect(getPostLoginDestination('teacher')).toBe(ROUTES.TEACHER_HOME);
    expect(getPostLoginDestination('student')).toBe(ROUTES.STUDENT_DASHBOARD);
  });

  it('preserves ?invite=ABC123 across the full Google needsStudentRegistration flow to /teacher-invite?code=ABC123', async () => {
    loginMock.mockResolvedValueOnce({ needsStudentRegistration: true });
    completeGoogleRegistrationMock.mockResolvedValueOnce(undefined);

    const view = render(
      <MemoryRouter initialEntries={['/login?invite=abc123']}>
        <Routes>
          <Route path={ROUTES.LOGIN_PAGE} element={<LoginPage />} />
          <Route path={ROUTES.TEACHER_INVITE} element={<DestinationProbe />} />
          <Route path={ROUTES.STUDENT_DASHBOARD} element={<DestinationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /continue with google|sign in with google/i }));
    });
    expect(loginMock).toHaveBeenCalledTimes(1);

    // Firebase authenticates Google user with no RTDB profile yet -> switches to registration view
    authState.user = {
      uid: 'google-student-1',
      email: 'new.student@example.com',
      providerData: [{ providerId: 'google.com' }],
    };
    authState.profile = null;

    view.rerender(
      <MemoryRouter initialEntries={['/login?invite=abc123']}>
        <Routes>
          <Route path={ROUTES.LOGIN_PAGE} element={<LoginPage />} />
          <Route path={ROUTES.TEACHER_INVITE} element={<DestinationProbe />} />
          <Route path={ROUTES.STUDENT_DASHBOARD} element={<DestinationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    // Registration completed -> profile arrives as student
    authState.profile = { role: 'student' };
    view.rerender(
      <MemoryRouter initialEntries={['/login?invite=abc123']}>
        <Routes>
          <Route path={ROUTES.LOGIN_PAGE} element={<LoginPage />} />
          <Route path={ROUTES.TEACHER_INVITE} element={<DestinationProbe />} />
          <Route path={ROUTES.STUDENT_DASHBOARD} element={<DestinationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('dest-probe')).toHaveTextContent('/teacher-invite?code=ABC123');
    });
  });
});
