import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROUTES } from '../constants/routes';
import { TEACHER_INVITE_PERMISSION_DENIED_MESSAGE } from '../services/invitationService';

const {
  authState,
  redeemMock,
  clearAcademicRecordCachesMock,
  clearStudentAgendaCacheMock,
  clearStudentMaterialSearchCacheMock,
} = vi.hoisted(() => ({
  authState: {
    user: null as { uid: string; getIdToken?: ReturnType<typeof vi.fn> } | null,
    profile: null as { role: string } | null,
    loading: false,
  },
  redeemMock: vi.fn(),
  clearAcademicRecordCachesMock: vi.fn(),
  clearStudentAgendaCacheMock: vi.fn(),
  clearStudentMaterialSearchCacheMock: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({ useAuth: () => authState }));
vi.mock('../components/student/academic-record/academicRecordCache', () => ({
  clearAcademicRecordCachesForStudent: (...args: unknown[]) => clearAcademicRecordCachesMock(...args),
}));
vi.mock('../services/studentAgenda.service', () => ({
  clearStudentAgendaCache: (...args: unknown[]) => clearStudentAgendaCacheMock(...args),
}));
vi.mock('../services/studentMaterialSearch.service', () => ({
  clearStudentMaterialSearchCache: (...args: unknown[]) => clearStudentMaterialSearchCacheMock(...args),
}));
vi.mock('../services/invitationService', async () => {
  const actual = await vi.importActual<typeof import('../services/invitationService')>('../services/invitationService');
  return {
    ...actual,
    redeemTeacherInvite: (...args: unknown[]) => redeemMock(...args),
  };
});

import TeacherInvitePage from './TeacherInvitePage';

function LocationProbe({ id }: { id: string }) {
  const loc = useLocation();
  return (
    <div data-testid={id}>
      <span data-testid={`${id}-path`}>{loc.pathname}</span>
      <span data-testid={`${id}-search`}>{loc.search}</span>
      <span data-testid={`${id}-state`}>{JSON.stringify(loc.state ?? null)}</span>
    </div>
  );
}

function renderInvitePage(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path={ROUTES.TEACHER_INVITE} element={<TeacherInvitePage />} />
        <Route path={ROUTES.LOGIN_PAGE} element={<LocationProbe id="login-probe" />} />
        <Route path={ROUTES.STUDENT_DASHBOARD} element={<LocationProbe id="student-probe" />} />
        <Route path={ROUTES.TEACHER_HOME} element={<LocationProbe id="teacher-probe" />} />
        <Route path={ROUTES.ADMIN_OVERVIEW} element={<LocationProbe id="admin-probe" />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('TeacherInvitePage', () => {
  const assignMock = vi.fn();
  let originalLocation: Location;

  beforeEach(() => {
    vi.clearAllMocks();
    authState.user = null;
    authState.profile = null;
    authState.loading = false;
    originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, assign: assignMock },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it('pre-fills invite code from ?code= and legacy ?invite= and preserves canonicalized return target on Sign In', () => {
    renderInvitePage('/teacher-invite?invite=abc123');

    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    expect(screen.getByTestId('login-probe-path')).toHaveTextContent(ROUTES.LOGIN_PAGE);
    expect(screen.getByTestId('login-probe-search')).toHaveTextContent('?invite=ABC123');
    expect(JSON.parse(screen.getByTestId('login-probe-state').textContent || 'null')).toEqual({
      from: {
        pathname: ROUTES.TEACHER_INVITE,
        search: '?code=ABC123',
        hash: '',
      },
    });
  });

  it('gates mid-Google-registration users (user set, profile null) behind the sign-in screen', () => {
    authState.user = { uid: 'google-pending-1' };
    authState.profile = null;

    renderInvitePage('/teacher-invite?code=XYZ789');

    expect(screen.getByText('Not Signed In')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Redeem Code' })).not.toBeInTheDocument();
  });

  it('surfaces honest permission-denied messaging on both returned PERMISSION_DENIED and thrown permission errors', async () => {
    authState.user = { uid: 'student-1' };
    authState.profile = { role: 'student' };

    redeemMock.mockResolvedValueOnce({
      success: false,
      code: 'PERMISSION_DENIED',
      error: TEACHER_INVITE_PERMISSION_DENIED_MESSAGE,
    });

    renderInvitePage('/teacher-invite?code=ABC123');

    const input = screen.getByPlaceholderText('ABC123') as HTMLInputElement;
    expect(input.value).toBe('ABC123');

    fireEvent.click(screen.getByRole('button', { name: 'Redeem Code' }));
    expect(await screen.findByText(TEACHER_INVITE_PERMISSION_DENIED_MESSAGE)).toBeInTheDocument();

    redeemMock.mockRejectedValueOnce(Object.assign(new Error('Permission denied'), { code: 'PERMISSION_DENIED' }));
    fireEvent.click(screen.getByRole('button', { name: 'Redeem Code' }));
    await waitFor(() => {
      expect(screen.getByText(TEACHER_INVITE_PERMISSION_DENIED_MESSAGE)).toBeInTheDocument();
    });
  });

  it('refreshes ID token, clears student caches, keeps success UI visible across role flip, and redirects cleanly via location.assign', async () => {
    vi.useFakeTimers();
    const getIdTokenMock = vi.fn().mockResolvedValue('fresh-token');
    authState.user = { uid: 'student-1', getIdToken: getIdTokenMock };
    authState.profile = { role: 'student' };
    redeemMock.mockResolvedValueOnce({ success: true });

    const view = renderInvitePage('/teacher-invite?code=ABC123');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Redeem Code' }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getIdTokenMock).toHaveBeenCalledWith(true);
    expect(clearAcademicRecordCachesMock).toHaveBeenCalledWith('student-1');
    expect(clearStudentAgendaCacheMock).toHaveBeenCalledWith('student-1');
    expect(clearStudentMaterialSearchCacheMock).toHaveBeenCalledWith('student-1');
    expect(screen.getByText('Success!')).toBeInTheDocument();

    // Simulate live RTDB AuthContext role upgrade to teacher before redirect timer fires
    authState.profile = { role: 'teacher' };
    view.rerender(
      <MemoryRouter initialEntries={['/teacher-invite?code=ABC123']}>
        <Routes>
          <Route path={ROUTES.TEACHER_INVITE} element={<TeacherInvitePage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Success!')).toBeInTheDocument();
    expect(screen.queryByText('Access Denied')).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(assignMock).toHaveBeenCalledWith(ROUTES.TEACHER_HOME);
  });

  it('uses role-aware safe fallback on Go Back for non-student roles', () => {
    authState.user = { uid: 'teacher-1' };
    authState.profile = { role: 'teacher' };

    const teacherView = renderInvitePage('/teacher-invite');
    fireEvent.click(screen.getByRole('button', { name: /Go Back/i }));
    expect(screen.getByTestId('teacher-probe-path')).toHaveTextContent(ROUTES.TEACHER_HOME);
    teacherView.unmount();

    authState.user = { uid: 'admin-1' };
    authState.profile = { role: 'super_admin' };
    renderInvitePage('/teacher-invite');
    fireEvent.click(screen.getByRole('button', { name: /Go Back/i }));
    expect(screen.getByTestId('admin-probe-path')).toHaveTextContent(ROUTES.ADMIN_OVERVIEW);
  });
});
