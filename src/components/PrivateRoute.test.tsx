import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import '@testing-library/jest-dom';
import PrivateRoute from './PrivateRoute.jsx';

const mockUseAuth = vi.fn();

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../services/auditService', () => ({
  logSecurityEvent: {
    accessDenied: vi.fn(),
  },
}));

function LocationStateEcho() {
  const location = useLocation();
  return <pre data-testid="login-state">{JSON.stringify(location.state)}</pre>;
}

describe('PrivateRoute (CJ-3 signed-out continuation)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('preserves full pathname, search query, and hash when redirecting unauthenticated users', () => {
    mockUseAuth.mockReturnValue({
      user: null,
      profile: null,
      loading: false,
    });

    render(
      <MemoryRouter initialEntries={['/student/academic-record?result=res-42&attempt=2#review']}>
        <Routes>
          <Route path="/" element={<LocationStateEcho />} />
          <Route
            path="/student/academic-record"
            element={
              <PrivateRoute allowedRoles={['student']}>
                <div>Protected Content</div>
              </PrivateRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    const state = JSON.parse(screen.getByTestId('login-state').textContent || '{}');
    expect(state).toEqual({
      from: {
        pathname: '/student/academic-record',
        search: '?result=res-42&attempt=2',
        hash: '#review',
      },
    });
  });

  it('renders protected children when user and role are authorized', () => {
    mockUseAuth.mockReturnValue({
      user: { uid: 'stu-1' },
      profile: { role: 'student', status: 'active' },
      loading: false,
    });

    render(
      <MemoryRouter initialEntries={['/student/agenda']}>
        <Routes>
          <Route
            path="/student/agenda"
            element={
              <PrivateRoute allowedRoles={['student']}>
                <div>Agenda Workspace</div>
              </PrivateRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Agenda Workspace')).toBeInTheDocument();
  });
});
