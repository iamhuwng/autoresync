import React from 'react';
import { BrowserRouter, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppNavigate } from './useAppNavigate';
import type { RouteName } from '../constants/routes';

const mockNavigateSpy = vi.fn();
let interceptNavigate = false;

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => {
      const realNavigate = actual.useNavigate();
      return (...args: unknown[]) => {
        mockNavigateSpy(...args);
        if (!interceptNavigate) {
          return (realNavigate as (...a: unknown[]) => unknown)(...args);
        }
        return undefined;
      };
    },
  };
});

describe('useAppNavigate', () => {
  const originalHistoryState = window.history.state;
  const originalPathname = window.location.pathname;

  beforeEach(() => {
    vi.clearAllMocks();
    interceptNavigate = false;
  });

  afterEach(() => {
    window.history.replaceState(originalHistoryState, '', originalPathname || '/');
  });

  it('dispatches 1-arg navigate(to) when no replace/state options are passed, and 2-arg when provided (preserving state: null)', () => {
    interceptNavigate = true;
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={['/']}>{children}</MemoryRouter>
    );

    const { result } = renderHook(() => useAppNavigate(), { wrapper });

    act(() => {
      const r1 = result.current.navigateTo('STUDENT_DASHBOARD');
      expect(r1).toEqual({ success: true, to: '/student/dashboard' });
    });
    expect(mockNavigateSpy).toHaveBeenLastCalledWith('/student/dashboard');
    expect(mockNavigateSpy.mock.calls.at(-1)?.length).toBe(1);

    act(() => {
      const r2 = result.current.navigateTo('LOGIN_PAGE', undefined, {
        query: { invite: 'ABC123' },
        state: null,
      });
      expect(r2).toEqual({ success: true, to: '/login?invite=ABC123' });
    });
    expect(mockNavigateSpy).toHaveBeenLastCalledWith('/login?invite=ABC123', { state: null });

    act(() => {
      const r3 = result.current.navigateTo('TEACHER_SEARCH', undefined, {
        query: { q: 'grammar', types: ['Materials', 'Homework'] },
        replace: true,
      });
      expect(r3).toEqual({ success: true, to: '/teacher/search?q=grammar&types=Materials%2CHomework' });
    });
    expect(mockNavigateSpy).toHaveBeenLastCalledWith(
      '/teacher/search?q=grammar&types=Materials%2CHomework',
      { replace: true },
    );
  });

  it('fails closed without calling navigate on missing params or unknown route names', () => {
    interceptNavigate = true;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={['/']}>{children}</MemoryRouter>
    );

    try {
      const { result } = renderHook(() => useAppNavigate(), { wrapper });
      const dynRoute: RouteName = 'STUDENT_TEST_RESULTS';
      const badRoute = 'NO_SUCH_ROUTE' as RouteName;

      expect(result.current.navigateTo(dynRoute, {})).toEqual({
        success: false,
        reason: 'missing_route_params',
      });
      expect(result.current.navigateTo(badRoute)).toEqual({
        success: false,
        reason: 'invalid_route',
      });
      expect(result.current.navigateTo('PROFILE', undefined, { hash: 'bad\nhash' })).toEqual({
        success: false,
        reason: 'invalid_route',
      });
      expect(result.current.goBack(dynRoute, {})).toEqual({
        success: false,
        reason: 'missing_route_params',
      });
      expect(mockNavigateSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('supports native same-URL intent handoffs with fresh location.key without force', () => {
    function Probe() {
      const { navigateTo } = useAppNavigate();
      const location = useLocation();
      return (
        <div>
          <span data-testid="loc-key">{location.key}</span>
          <span data-testid="loc-state">{JSON.stringify(location.state)}</span>
          <button
            type="button"
            onClick={() => navigateTo('TEACHER_HOME', undefined, { state: { intent: 'open-create' } })}
          >
            Trigger Intent
          </button>
        </div>
      );
    }

    render(
      <MemoryRouter initialEntries={['/teacher/home']}>
        <Routes>
          <Route path="/teacher/home" element={<Probe />} />
        </Routes>
      </MemoryRouter>,
    );

    const firstKey = screen.getByTestId('loc-key').textContent;
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Intent' }));
    const secondKey = screen.getByTestId('loc-key').textContent;

    expect(secondKey).not.toBe(firstKey);
    expect(JSON.parse(screen.getByTestId('loc-state').textContent || 'null')).toEqual({
      intent: 'open-create',
    });
  });

  it('isolates MemoryRouter goBack from stale BrowserRouter window.history.state contamination', () => {
    interceptNavigate = true;
    // Simulate stale BrowserRouter state left in jsdom window.history from a previous test
    window.history.replaceState({ idx: 5, key: 'stale-browser-key', usr: null }, '', '/stale');

    const coldWrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={['/access-denied']}>{children}</MemoryRouter>
    );
    const { result: coldResult } = renderHook(() => useAppNavigate(), { wrapper: coldWrapper });

    act(() => {
      const res = coldResult.current.goBack('STUDENT_DASHBOARD');
      expect(res).toEqual({ success: true, to: '/student/dashboard' });
    });
    // Must ignore stale idx: 5 because key !== location.key ('default')
    expect(mockNavigateSpy).toHaveBeenLastCalledWith('/student/dashboard', { replace: true });

    mockNavigateSpy.mockClear();

    const multiWrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter
        initialEntries={['/student/dashboard', { pathname: '/access-denied', key: 'mem-2' }]}
        initialIndex={1}
      >
        {children}
      </MemoryRouter>
    );
    const { result: multiResult } = renderHook(() => useAppNavigate(), { wrapper: multiWrapper });

    act(() => {
      const res = multiResult.current.goBack('STUDENT_DASHBOARD');
      expect(res).toEqual({ success: true, reason: 'history_back' });
    });
    expect(mockNavigateSpy).toHaveBeenLastCalledWith(-1);
  });

  it('respects BrowserRouter history.state.idx when history.state.key matches location.key', () => {
    interceptNavigate = true;
    window.history.replaceState({ idx: 2, key: 'default', usr: null }, '', '/access-denied');

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <BrowserRouter>{children}</BrowserRouter>
    );
    const { result } = renderHook(() => useAppNavigate(), { wrapper });

    act(() => {
      const res = result.current.goBack('STUDENT_DASHBOARD');
      expect(res).toEqual({ success: true, reason: 'history_back' });
    });
    expect(mockNavigateSpy).toHaveBeenLastCalledWith(-1);
  });
});
