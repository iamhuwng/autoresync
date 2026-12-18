import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navigationService } from '../services/navigation.service';
import { useNavigation } from './useNavigation';

const { mockNavigate, mockLocation } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockLocation: { pathname: '/', search: undefined as string | undefined, hash: undefined as string | undefined },
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => mockLocation,
}));

describe('useNavigation', () => {
  const setPath = (pathname: string, search?: string, hash?: string) => {
    mockLocation.pathname = pathname;
    mockLocation.search = search;
    mockLocation.hash = hash;
    Object.defineProperty(window, 'location', {
      value: { pathname, search: search ?? '', hash: hash ?? '' },
      writable: true,
      configurable: true,
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    mockNavigate.mockReset();
    navigationService.reset();
    navigationService.setDebugMode(false);
    setPath('/');
  });

  afterEach(() => {
    navigationService.reset();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('initializes the service with the requested role', () => {
    const { result, rerender } = renderHook(() => useNavigation('teacher'));
    rerender();

    expect(result.current.context.role).toBe('teacher');
    expect(navigationService.getContext().role).toBe('teacher');
  });

  it('returns the current path from the router location', () => {
    setPath('/admin/dashboard');

    const { result } = renderHook(() => useNavigation('admin'));

    expect(result.current.currentPath).toBe('/admin/dashboard');
  });

  it('delegates navigateTo to the navigation service', () => {
    const navigateSpy = vi
      .spyOn(navigationService, 'navigateTo')
      .mockReturnValue({ success: true, destination: '/sessions' });
    const { result } = renderHook(() => useNavigation());

    let response;
    act(() => {
      response = result.current.navigateTo('SESSIONS', {}, { reason: 'hook_test' });
    });

    expect(navigateSpy).toHaveBeenCalledWith('SESSIONS', {}, { reason: 'hook_test' });
    expect(response).toEqual({ success: true, destination: '/sessions' });
  });

  it.each([
    ['teacher', 'TEACHER_COURSES', '/teacher/courses'],
    ['admin', 'ADMIN_USERS', '/admin/users'],
    ['student', 'STUDENT_DASHBOARD', '/student/dashboard'],
  ] as const)('hands %s navigation to the router synchronously', (role, destination, path) => {
    const { result } = renderHook(() => useNavigation(role));
    const state = { origin: 'workspace' };

    act(() => {
      result.current.navigateTo(destination, {}, {
        reason: 'workspace_click', replace: true, state, search: '?tab=all', query: { q: 'a b' },
      });
    });

    expect(mockNavigate).toHaveBeenCalledWith(path + '?tab=all&q=a+b', { replace: true, state });
  });

  it('delegates session changes to the navigation service', () => {
    const sessionSpy = vi.spyOn(navigationService, 'handleSessionStateChange');
    const { result } = renderHook(() => useNavigation('student'));

    act(() => {
      result.current.handleSessionChange('waiting', 'SESSION_1');
    });

    expect(sessionSpy).toHaveBeenCalledWith('waiting', 'SESSION_1');
  });

  it('keeps its callbacks stable across rerenders', () => {
    const { result, rerender } = renderHook(() => useNavigation());
    const firstNavigate = result.current.navigateTo;
    const firstSessionHandler = result.current.handleSessionChange;

    rerender();

    expect(result.current.navigateTo).toBe(firstNavigate);
    expect(result.current.handleSessionChange).toBe(firstSessionHandler);
  });

  it('reads context and history snapshots on rerender', () => {
    const { result, rerender } = renderHook(() => useNavigation());
    vi.spyOn(navigationService, 'getHistory').mockReturnValue([
      {
        from: '/',
        to: '/sessions',
        reason: 'snapshot',
        timestamp: Date.now(),
      },
    ]);
    vi.spyOn(navigationService, 'getContext').mockReturnValue({
      currentState: 'in_test',
      role: 'student',
      isNavigating: true,
      lastNavigation: {
        from: '/',
        to: '/sessions',
        reason: 'snapshot',
        timestamp: Date.now(),
      },
    });

    rerender();

    expect(result.current.navigationHistory).toEqual([
      expect.objectContaining({
        to: '/sessions',
        reason: 'snapshot',
      }),
    ]);
    expect(result.current.context).toEqual(
      expect.objectContaining({
        currentState: 'in_test',
        isNavigating: true,
        lastNavigation: expect.objectContaining({
          to: '/sessions',
          reason: 'snapshot',
        }),
      })
    );
  });

  it('syncs React Router location (including hash) and tracks multiple consumers safely across unmounts and mid-mount reset()', () => {
    // window.location stays at '/' while React Router location updates to '/profile#alert-preferences'
    mockLocation.pathname = '/profile';
    mockLocation.search = '';
    mockLocation.hash = '#alert-preferences';

    const first = renderHook(() => useNavigation('student'));
    const second = renderHook(() => useNavigation('student'));

    // Unmounting first consumer must keep syncedLocation alive while second is mounted
    first.unmount();
    const deduped = second.result.current.navigateTo('PROFILE', {}, { hash: '#alert-preferences' });
    expect(deduped).toEqual({
      success: true,
      destination: '/profile#alert-preferences',
      reason: 'already_at_destination',
    });

    // Mid-mount reset() followed by a third mount must not be poisoned when second unmounts
    navigationService.reset();
    navigationService.initialize(mockNavigate, 'student');
    mockLocation.pathname = '/student/library';
    mockLocation.search = '?tab=books';
    mockLocation.hash = '';
    const third = renderHook(() => useNavigation('student'));
    second.unmount();

    const fromSynced = third.result.current.navigateTo('SESSIONS', {}, { reason: 'after_sync' });
    expect(fromSynced).toEqual({ success: true, destination: '/sessions' });
    expect(navigationService.getHistory().at(-1)?.from).toBe('/student/library?tab=books');

    // Final unmount clears syncedLocation so window.location fallback works again
    third.unmount();
    vi.advanceTimersByTime(300);
    setPath('/sessions');
    const fallbackDedupe = navigationService.navigateTo('SESSIONS', {});
    expect(fallbackDedupe).toEqual({
      success: true,
      destination: '/sessions',
      reason: 'already_at_destination',
    });
  });
});
