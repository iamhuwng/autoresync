import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NavigateFunction } from 'react-router-dom';
import { NavigationService } from './navigation.service';

describe('NavigationService', () => {
  let service: NavigationService;
  let mockNavigate: NavigateFunction;

  const setPath = (pathname: string, search = '', hash = '') => {
    Object.defineProperty(window, 'location', {
      value: { pathname, search, hash },
      writable: true,
      configurable: true,
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    setPath('/');

    service = NavigationService.getInstance();
    service.reset();

    mockNavigate = vi.fn() as unknown as NavigateFunction;
    service.initialize(mockNavigate, 'student');
    service.setDebugMode(false);
  });

  afterEach(() => {
    service.reset();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('initializes with the provided role and default state', () => {
    expect(service.getContext()).toMatchObject({
      role: 'student',
      currentState: 'login',
      isNavigating: false,
    });
  });

  it('does not emit navigation debug logs by default during initialize', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    service.reset();
    service.initialize(mockNavigate, 'student');

    expect(consoleSpy).not.toHaveBeenCalled();
  });

  it('navigates to a route and records history', () => {
    const result = service.navigateTo('SESSIONS', {}, { reason: 'user_click' });

    expect(result).toEqual({ success: true, destination: '/sessions' });
    expect(mockNavigate).toHaveBeenCalledWith('/sessions', {
      replace: undefined,
      state: {},
    });
    expect(service.getHistory()).toEqual([
      expect.objectContaining({
        from: '/',
        to: '/sessions',
        reason: 'user_click',
        timestamp: expect.any(Number),
      }),
    ]);
    expect(service.getContext().lastNavigation).toEqual(
      expect.objectContaining({
        to: '/sessions',
        reason: 'user_click',
      })
    );
  });

  it('blocks overlapping navigation unless forced', () => {
    service.navigateTo('SESSIONS', {}, { reason: 'first' });

    const blocked = service.navigateTo('LOGIN', {}, { reason: 'second' });
    const forced = service.navigateTo('LOGIN', {}, { reason: 'forced', force: true });

    expect(blocked).toEqual({
      success: false,
      blocked: true,
      reason: 'already_navigating',
    });
    expect(forced).toEqual({ success: true, destination: '/' });
  });

  it('returns already_at_destination when navigating to the current path', () => {
    setPath('/sessions');

    const result = service.navigateTo('SESSIONS', {}, { reason: 'noop' });

    expect(result).toEqual({
      success: true,
      destination: '/sessions',
      reason: 'already_at_destination',
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('queues session-critical navigation and retries it after the lock clears', () => {
    service.navigateTo('SESSIONS', {}, { reason: 'first' });
    setPath('/sessions');

    const blocked = service.navigateTo('LOGIN', {}, {
      reason: 'session_completed',
      replace: true,
    });

    expect(blocked).toEqual({
      success: false,
      blocked: true,
      reason: 'already_navigating',
    });

    vi.advanceTimersByTime(300);

    expect(mockNavigate).toHaveBeenNthCalledWith(2, '/', {
      replace: true,
      state: {},
    });
  });

  it('routes student session updates to the expected destinations', () => {
    service.handleSessionStateChange('waiting', 'ABC123');
    vi.advanceTimersByTime(300);
    setPath('/student-wait/ABC123');

    service.handleSessionStateChange('completed');

    expect(mockNavigate).toHaveBeenNthCalledWith(
      1,
      '/student-wait/ABC123',
      expect.objectContaining({
        state: { gameSessionId: 'ABC123' },
      })
    );
    expect(mockNavigate).toHaveBeenNthCalledWith(2, '/', {
      replace: true,
      state: {},
    });
  });

  it('does not redirect teachers on student-only session states', () => {
    service.reset();
    service.initialize(mockNavigate, 'teacher');
    service.setDebugMode(false);

    service.handleSessionStateChange('waiting', 'ABC123');

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('caps navigation history at ten records and can clear it', () => {
    for (let index = 0; index < 12; index += 1) {
      setPath(`/from-${index}`);
      service.navigateTo('SESSIONS', {}, { reason: `nav-${index}`, force: true });
    }

    const history = service.getHistory();

    expect(history).toHaveLength(10);
    expect(history[0]?.reason).toBe('nav-2');
    expect(history[9]?.reason).toBe('nav-11');

    service.clearHistory();

    expect(service.getHistory()).toEqual([]);
  });

  it('returns invalid_route for unknown destinations', () => {
    const result = service.navigateTo('INVALID_ROUTE' as never, {}, { reason: 'invalid' });

    expect(result).toEqual({ success: false, reason: 'invalid_route' });
  });

  it('blocks a repeated navigation pair once it appears twice in the loop window', () => {
    setPath('/repeat');
    service.navigateTo('SESSIONS', {}, { reason: 'first', force: true });
    setPath('/repeat');
    service.navigateTo('SESSIONS', {}, { reason: 'second', force: true });
    setPath('/repeat');

    const result = service.navigateTo('SESSIONS', {}, { reason: 'third', force: true });

    expect(result).toEqual({
      success: false,
      blocked: true,
      reason: 'loop_detected',
    });
  });

  it('never blocks explicit user-initiated navigation on loop or concurrency guards', () => {
    setPath('/student/dashboard');
    expect(service.navigateTo('STUDENT_ACADEMIC_RECORD', {}, { reason: 'student_shell_academic', userInitiated: true }).success).toBe(true);
    setPath('/student/academic-record');
    expect(service.navigateTo('STUDENT_HOMEWORK', {}, { reason: 'student_shell_homework', userInitiated: true }).success).toBe(true);
    setPath('/student/homework');
    expect(service.navigateTo('STUDENT_DASHBOARD', {}, { reason: 'student_shell_home', userInitiated: true }).success).toBe(true);
  });

  it('cancels pending lock and retry timers cleanly on reset()', () => {
    service.navigateTo('SESSIONS', {}, { reason: 'first' });
    setPath('/sessions');
    service.navigateTo('LOGIN', {}, { reason: 'session_completed', replace: true });
    expect(service.getContext().isNavigating).toBe(true);

    service.reset();
    expect(service.getContext().isNavigating).toBe(false);

    vi.advanceTimersByTime(1000);
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(service.getContext().isNavigating).toBe(false);
  });

  it('supersedes an existing lock timer on force/userInitiated navigation without premature unlock', () => {
    service.navigateTo('SESSIONS', {}, { reason: 'first' });
    vi.advanceTimersByTime(200);
    setPath('/sessions');

    service.navigateTo('LOGIN', {}, { reason: 'forced_override', force: true });
    vi.advanceTimersByTime(150);
    // Old 300ms timer would have fired at 300ms (100ms after override), must NOT unlock yet!
    expect(service.getContext().isNavigating).toBe(true);

    vi.advanceTimersByTime(150);
    expect(service.getContext().isNavigating).toBe(false);
  });

  it('does not schedule duplicate retries when repeated session-critical calls are blocked', () => {
    service.navigateTo('SESSIONS', {}, { reason: 'first' });
    setPath('/sessions');

    service.navigateTo('LOGIN', {}, { reason: 'session_expired', replace: true });
    service.navigateTo('TEACHER_HOME', {}, { reason: 'session_completed', replace: true });

    vi.advanceTimersByTime(300);
    expect(mockNavigate).toHaveBeenCalledTimes(2);
    expect(mockNavigate).toHaveBeenLastCalledWith('/teacher/home', { replace: true, state: {} });
  });

  it('tracks pathname, search, and hash transitions independently and supports hash dedupe', () => {
    setPath('/profile', '', '');
    const first = service.navigateTo('PROFILE', {}, { hash: 'alert-preferences', reason: 'open_prefs' });
    expect(first).toEqual({ success: true, destination: '/profile#alert-preferences' });
    expect(mockNavigate).toHaveBeenLastCalledWith('/profile#alert-preferences', { replace: undefined, state: {} });

    vi.advanceTimersByTime(300);
    setPath('/profile', '', '#alert-preferences');
    const repeat = service.navigateTo('PROFILE', {}, { hash: '#alert-preferences', reason: 'repeat_prefs' });
    expect(repeat).toEqual({
      success: true,
      destination: '/profile#alert-preferences',
      reason: 'already_at_destination',
    });

    const queryNav = service.navigateTo('PROFILE', {}, { query: { tab: 'alerts', page: 2 }, reason: 'query_change' });
    expect(queryNav).toEqual({ success: true, destination: '/profile?tab=alerts&page=2' });
  });

  it('fails closed on unresolved :param segments before search/query/hash and does not engage the 300ms lock', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = service.navigateTo(
      'STUDENT_TEST',
      {},
      { query: { foo: 'bar' }, hash: 'top', reason: 'broken_call' },
    );

    expect(result).toEqual({ success: false, reason: 'missing_route_params' });
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(service.getContext().isNavigating).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('does not engage the 300ms lock when uninitialized', () => {
    service.reset();
    const result = service.navigateTo('SESSIONS', {}, { reason: 'before_init' });
    expect(result).toEqual({ success: false, reason: 'not_initialized' });
    expect(service.getContext().isNavigating).toBe(false);
  });

  it('does not swallow navigating back to a previous route when BrowserRouter window.location moved ahead during a pending Suspense transition', () => {
    setPath('/teacher/home');
    service.syncLocation({ pathname: '/teacher/home', search: '', hash: '' });

    // Simulate React Router startTransition updating window.location before committed useLocation() catches up
    setPath('/teacher/students');
    const result = service.navigateTo('TEACHER_HOME', {}, { userInitiated: true, reason: 'cancel_pending' });

    expect(result).toEqual({ success: true, destination: '/teacher/home' });
    expect(mockNavigate).toHaveBeenCalledWith('/teacher/home', { replace: undefined, state: {} });
  });

  it('preserves explicit state: null instead of coalescing to params', () => {
    setPath('/lobby');
    const result = service.navigateTo('LOBBY', {}, { force: true, replace: true, state: null, reason: 'clear_state' });

    expect(result).toEqual({ success: true, destination: '/lobby' });
    expect(mockNavigate).toHaveBeenCalledWith('/lobby', { replace: true, state: null });
  });

  it('fails closed on empty-string route params with missing_route_params', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = service.navigateTo('STUDENT_TEST', { sessionCode: '   ' }, { reason: 'empty_param' });

    expect(result).toEqual({ success: false, reason: 'missing_route_params' });
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(service.getContext().isNavigating).toBe(false);
    errorSpy.mockRestore();
  });
});
