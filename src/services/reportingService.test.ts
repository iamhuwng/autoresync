import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockAnalyticsInstance,
  mockLogEvent,
  mockRef,
  mockUpdate,
  mockPush,
  mockOnValue,
  mockSet,
  mockOnAuthStateChanged,
} = vi.hoisted(() => ({
  mockAnalyticsInstance: { app: 'mock-analytics' },
  mockLogEvent: vi.fn(),
  mockRef: vi.fn((database, path?: string) => ({ database, path })),
  mockUpdate: vi.fn(() => Promise.resolve()),
  mockPush: vi.fn(),
  mockOnValue: vi.fn(),
  mockSet: vi.fn(() => Promise.resolve()),
  mockOnAuthStateChanged: vi.fn(),
}));

vi.mock('firebase/analytics', () => ({
  logEvent: mockLogEvent,
}));

vi.mock('firebase/database', () => ({
  ref: mockRef,
  update: mockUpdate,
  push: mockPush,
  onValue: mockOnValue,
  set: mockSet,
}));

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: mockOnAuthStateChanged,
}));

vi.mock('./firebase', () => ({
  analytics: mockAnalyticsInstance,
}));

import {
  ALLOWED_ERROR_RECORD_KEYS,
  LEGACY_DIAGNOSTIC_STORAGE_KEY,
  ReportingService,
  reportingService,
  type ErrorRecord,
} from './reportingService';
import {
  __resetSentryClientForTests,
  getSentryTelemetryMode,
  initSentry,
  type SentrySdkLike,
} from './sentryClient';

function resetReportingServiceState() {
  const service = ReportingService.getInstance() as unknown as {
    auth: unknown;
    database: unknown;
    runtime: unknown;
    runtimePromise: Promise<unknown> | null;
    authenticatedInitPromise: Promise<void> | null;
    currentUser: unknown;
    currentUserRole: string;
    isCoreInitialized: boolean;
    isInitialized: boolean;
    authUnsubscribe: (() => void) | null;
    roleUnsubscribe: (() => void) | null;
    modeUnsubscribe: (() => void) | null;
    beforeUnloadHandler: (() => void) | null;
    windowErrorHandler: ((event: ErrorEvent) => void) | null;
    unhandledRejectionHandler: ((event: PromiseRejectionEvent) => void) | null;
    eventQueue: unknown[];
    _flushIntervalId: ReturnType<typeof setInterval> | null;
    currentMode: 'full' | 'errors-only' | 'off';
    circuitState: 'closed' | 'open' | 'half-open';
    failureCount: number;
    circuitOpenedAt: number | null;
    rateLimitMap: Map<string, { resetTimer: ReturnType<typeof setTimeout> }>;
    sessionEventCount: number;
    quotaWarned: boolean;
  };

  for (const entry of service.rateLimitMap.values()) {
    clearTimeout(entry.resetTimer);
  }

  if (service._flushIntervalId) {
    clearInterval(service._flushIntervalId);
  }

  service.auth = null;
  service.database = null;
  service.runtime = null;
  service.runtimePromise = null;
  service.authenticatedInitPromise = null;
  service.currentUser = null;
  service.currentUserRole = 'unknown';
  service.isCoreInitialized = false;
  service.isInitialized = false;
  service.authUnsubscribe = null;
  service.roleUnsubscribe = null;
  service.modeUnsubscribe = null;
  if (service.beforeUnloadHandler) {
    window.removeEventListener('beforeunload', service.beforeUnloadHandler);
  }
  service.beforeUnloadHandler = null;
  if (service.windowErrorHandler) {
    window.removeEventListener('error', service.windowErrorHandler);
  }
  service.windowErrorHandler = null;
  if (service.unhandledRejectionHandler) {
    window.removeEventListener('unhandledrejection', service.unhandledRejectionHandler);
  }
  service.unhandledRejectionHandler = null;
  service.eventQueue = [];
  service._flushIntervalId = null;
  service.currentMode = 'errors-only';
  service.circuitState = 'closed';
  service.failureCount = 0;
  service.circuitOpenedAt = null;
  service.rateLimitMap.clear();
  service.sessionEventCount = 0;
  service.quotaWarned = false;
}

function bindRuntimeMocks() {
  const service = ReportingService.getInstance() as unknown as {
    runtime: unknown;
  };

  service.runtime = {
    analytics: mockAnalyticsInstance,
    logEvent: mockLogEvent,
    onAuthStateChanged: mockOnAuthStateChanged,
    onValue: mockOnValue,
    push: mockPush,
    ref: mockRef,
    set: mockSet,
    update: mockUpdate,
  };
}

describe('ReportingService', () => {
  beforeEach(() => {
    let pushCounter = 0;

    resetReportingServiceState();
    __resetSentryClientForTests();
    vi.clearAllMocks();
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    window.history.replaceState({}, '', '/student-test/ABC123?token=secret123&email=kid@test.com');

    mockRef.mockImplementation((database, path?: string) => ({ database, path }));
    mockUpdate.mockImplementation(() => Promise.resolve());
    mockPush.mockImplementation(() => ({ key: `mock-key-${++pushCounter}` }));
    mockOnValue.mockImplementation(() => () => {});
    mockSet.mockImplementation(() => Promise.resolve());
    mockOnAuthStateChanged.mockImplementation(() => () => {});
    mockLogEvent.mockImplementation(() => {});
    bindRuntimeMocks();
  });

  afterEach(() => {
    resetReportingServiceState();
    __resetSentryClientForTests();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('returns the same instance from getInstance() and defaults mode to errors-only', () => {
    expect(ReportingService.getInstance()).toBe(ReportingService.getInstance());
    expect(ReportingService.getInstance()).toBe(reportingService);
    expect(reportingService.getConfig().mode).toBe('errors-only');
  });

  it('clears the legacy diagnostic_logs localStorage key once on initCore()', () => {
    localStorage.setItem(LEGACY_DIAGNOSTIC_STORAGE_KEY, JSON.stringify([{ message: 'stale-pii' }]));
    expect(localStorage.getItem(LEGACY_DIAGNOSTIC_STORAGE_KEY)).not.toBeNull();

    reportingService.initCore();

    expect(localStorage.getItem(LEGACY_DIAGNOSTIC_STORAGE_KEY)).toBeNull();
  });

  it('attaches fallback global error handlers ONLY when Sentry is disabled and omits them when Sentry is enabled (H1)', async () => {
    const addEventListenerSpy = vi.spyOn(window, 'addEventListener');
    const service = ReportingService.getInstance() as unknown as {
      eventQueue: Array<{ type: string; data: ErrorRecord }>;
    };

    // Case 1: Sentry disabled -> fallback handlers ARE attached so Production never goes blind
    reportingService.initCore();
    const disabledEvents = addEventListenerSpy.mock.calls.map(([eventName]) => eventName);
    expect(disabledEvents).toContain('beforeunload');
    expect(disabledEvents).toContain('error');
    expect(disabledEvents).toContain('unhandledrejection');

    const fallbackEvent = new ErrorEvent('error', { message: 'fallback boom', cancelable: true });
    fallbackEvent.preventDefault();
    window.dispatchEvent(fallbackEvent);
    expect(service.eventQueue).toHaveLength(1);
    expect(service.eventQueue[0]?.data.message).toBe('fallback boom');

    // Case 2: Sentry enabled -> ZERO duplicate error/unhandledrejection handlers attached
    resetReportingServiceState();
    addEventListenerSpy.mockClear();

    await initSentry({
      env: {
        MODE: 'spare',
        DEV: true,
        VITE_SENTRY_DSN: 'https://abc@o450000.ingest.de.sentry.io/42',
      },
      loadSdk: async () => ({
        init: () => ({}),
        captureException: () => 'e-1',
        captureMessage: () => 'm-1',
        setUser: () => {},
        setTag: () => {},
      }),
    });

    addEventListenerSpy.mockClear();
    reportingService.initCore();
    const enabledEvents = addEventListenerSpy.mock.calls.map(([eventName]) => eventName);
    expect(enabledEvents).toContain('beforeunload');
    expect(enabledEvents).not.toContain('error');
    expect(enabledEvents).not.toContain('unhandledrejection');
    const sentryOwnedEvent = new ErrorEvent('error', { message: 'sentry owns this', cancelable: true });
    sentryOwnedEvent.preventDefault();
    window.dispatchEvent(sentryOwnedEvent);
    expect(service.eventQueue).toHaveLength(0);
  });

  it('resets currentUserRole to unknown on a direct user-to-user auth switch before role snapshot arrives (L3)', async () => {
    const syncedRoles: Array<string | number | boolean | null | undefined> = [];
    await initSentry({
      env: {
        MODE: 'spare',
        DEV: true,
        VITE_SENTRY_DSN: 'https://abc@o450000.ingest.de.sentry.io/42',
      },
      loadSdk: async () => ({
        init: () => ({}),
        captureException: () => 'e-1',
        captureMessage: () => 'm-1',
        setUser: () => {},
        setTag: (key, value) => {
          if (key === 'user_role') syncedRoles.push(value);
        },
      }),
    });

    let authStateCallback: ((user: unknown) => void) | null = null;
    const roleCallbacks: Record<string, (snap: { val: () => unknown }) => void> = {};
    mockOnAuthStateChanged.mockImplementation((_auth, cb) => {
      authStateCallback = cb;
      return () => {};
    });
    mockOnValue.mockImplementation((target: { path?: string }, onData?: (snap: { val: () => unknown }) => void) => {
      if (target.path?.includes('/role') && onData) {
        roleCallbacks[target.path] = onData;
      }
      return () => {};
    });

    await reportingService.initAuthenticated({ currentUser: null } as never, { app: 'mock-db' } as never);
    authStateCallback?.({ uid: 'teacher-1' });
    roleCallbacks['users/teacher-1/role']?.({ val: () => 'teacher' });
    expect(syncedRoles[syncedRoles.length - 1]).toBe('teacher');

    // Direct switch to student-2 without intermediate null sign-out
    syncedRoles.length = 0;
    authStateCallback?.({ uid: 'student-2' });
    expect(syncedRoles[0]).toBe('unknown');

    roleCallbacks['users/student-2/role']?.({ val: () => 'student' });
    expect(syncedRoles[syncedRoles.length - 1]).toBe('student');
  });

  it('propagates /reports/config/mode changes and safe user scope to sentryClient', async () => {
    const userUpdates: Array<{ id?: string } | null> = [];
    const tags: Record<string, string | number | boolean | null | undefined> = {};
    const fakeSdk: SentrySdkLike = {
      init() {
        return {};
      },
      captureException() {
        return 'e-1';
      },
      captureMessage() {
        return 'm-1';
      },
      setUser(user) {
        userUpdates.push(user ? { ...user } : null);
      },
      setTag(key, value) {
        tags[key] = value;
      },
    };

    await initSentry({
      env: {
        MODE: 'spare',
        DEV: true,
        VITE_SENTRY_DSN: 'https://abc@o450000.ingest.de.sentry.io/42',
      },
      loadSdk: async () => fakeSdk,
    });

    let authStateCallback: ((user: unknown) => void) | null = null;
    let modeCallback: ((snap: { val: () => unknown }) => void) | null = null;
    let roleCallback: ((snap: { val: () => unknown }) => void) | null = null;

    mockOnAuthStateChanged.mockImplementation((_auth, cb) => {
      authStateCallback = cb;
      return () => {};
    });
    mockOnValue.mockImplementation(
      (target: { path?: string }, onData?: (snap: { val: () => unknown }) => void) => {
        if (target.path?.includes('/role')) {
          roleCallback = onData ?? null;
          onData?.({ val: () => 'teacher' });
        }
        if (target.path === '/reports/config/mode') {
          modeCallback = onData ?? null;
          onData?.({ val: () => 'full' });
        }
        return () => {};
      },
    );

    const fakeAuth = { currentUser: null as { uid: string; displayName?: string } | null };
    const fakeDb = { app: 'mock-db' };
    await reportingService.initAuthenticated(fakeAuth as never, fakeDb as never);

    const signedIn = { uid: 'teacher-55', displayName: 'Le Van Cuong' };
    fakeAuth.currentUser = signedIn;
    authStateCallback?.(signedIn);

    expect(getSentryTelemetryMode()).toBe('full');
    expect(userUpdates.at(-1)).toEqual({ id: 'teacher-55' });
    expect(tags.user_role).toBe('teacher');

    // Kill switch propagates immediately
    modeCallback?.({ val: () => 'off' });
    expect(getSentryTelemetryMode()).toBe('off');

    // Guest role clears Sentry user scope
    roleCallback?.({ val: () => 'guest' });
    expect(userUpdates.at(-1)).toBeNull();

    // Sign-out resets Sentry mode to errors-only and clears user scope
    fakeAuth.currentUser = null;
    authStateCallback?.(null);
    expect(getSentryTelemetryMode()).toBe('errors-only');
    expect(userUpdates.at(-1)).toBeNull();
  });

  it('stops trackAction and trackPageView from queuing or writing /reports/events/*', async () => {
    const service = ReportingService.getInstance() as unknown as {
      database: unknown;
      currentUser: unknown;
      currentMode: 'full' | 'errors-only' | 'off';
      eventQueue: unknown[];
      trackAction: (feature: string, action: string, metadata?: Record<string, unknown>) => void;
      trackPageView: (feature: string, page: string) => void;
      flush: () => void;
    };

    service.database = { app: 'mock-db' };
    service.currentUser = { uid: 'student-1', displayName: 'Student One' };
    service.currentMode = 'full';

    service.trackAction('testTaking', 'submitAnswer', { questionId: 'q-1' });
    service.trackPageView('testTaking', '/student-test/ABC123');

    expect(service.eventQueue).toHaveLength(0);

    service.flush();
    await Promise.resolve();
    await Promise.resolve();

    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('strips userName, diagnosticUrl, searchParams, emails, tokens, and answers from reportError and writes ONLY /reports/errors/*', async () => {
    const service = ReportingService.getInstance() as unknown as {
      database: unknown;
      currentUser: unknown;
      currentUserRole: string;
      reportError: (error: Error, context?: Record<string, unknown>) => void;
      flush: () => void;
    };

    service.database = { app: 'mock-db' };
    service.currentUser = { uid: 'student-42', displayName: 'Nguyen Van An' };
    service.currentUserRole = 'student';

    const fakeJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1MSJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    const err = new Error(
      `Save failed for Nguyen Van An (an@school.edu) with Bearer ${fakeJwt} at https://kahut1.web.app/student-test/ABC123?token=leak`,
    );
    service.reportError(err, {
      userName: 'Nguyen Van An',
      playerName: 'Nguyen Van An',
      studentName: 'Nguyen Van An',
      email: 'an@school.edu',
      diagnosticUrl: 'https://worker.example/api/diagnostic/1',
      searchParams: { token: 'leak' },
      answers: { q1: 'my answer' },
      essay: 'long student essay',
      prompt: 'writing prompt',
      responseText: 'raw answer',
      operation: 'save_attempt',
    });

    service.flush();
    await Promise.resolve();
    await Promise.resolve();

    expect(mockUpdate).toHaveBeenCalledTimes(1);
    const updates = mockUpdate.mock.calls[0]?.[1] as Record<string, ErrorRecord>;
    const paths = Object.keys(updates);
    expect(paths).toHaveLength(1);
    expect(paths[0]).toMatch(/^\/reports\/errors\/\d{4}-\d{2}-\d{2}\/mock-key-1$/);

    const written = updates[paths[0]!]!;
    const allowedSet = new Set<string>(ALLOWED_ERROR_RECORD_KEYS);
    for (const key of Object.keys(written)) {
      expect(allowedSet.has(key)).toBe(true);
    }

    expect('userName' in written).toBe(false);
    expect('diagnosticUrl' in written).toBe(false);
    expect('searchParams' in written).toBe(false);
    expect('searchParams' in written.contextData).toBe(false);
    expect('answers' in written.contextData).toBe(false);
    expect('essay' in written.contextData).toBe(false);
    expect('prompt' in written.contextData).toBe(false);
    expect('responseText' in written.contextData).toBe(false);
    expect('userName' in written.contextData).toBe(false);
    expect('playerName' in written.contextData).toBe(false);
    expect('studentName' in written.contextData).toBe(false);
    expect('email' in written.contextData).toBe(false);
    expect('diagnosticUrl' in written.contextData).toBe(false);
    expect(written.contextData.operation).toBe('save_attempt');

    expect(written.page).toBe('/student-test/:id');
    expect(written.userId).toBe('student-42');
    expect(written.message).not.toContain('Nguyen Van An');
    expect(written.message).not.toContain('an@school.edu');
    expect(written.message).not.toContain(fakeJwt);
    expect(written.message).not.toContain('?token=leak');
    expect(written.message.length).toBeLessThanOrEqual(1000);
    expect(written.stack.length).toBeLessThanOrEqual(8000);
    expect(written.browser.length).toBeLessThanOrEqual(120);
  });

  it('strips userName, diagnosticUrl, and searchParams from reportNotificationFailure while preserving bounded audience counts', async () => {
    const service = ReportingService.getInstance() as unknown as {
      database: unknown;
      currentUser: unknown;
      currentUserRole: string;
      reportNotificationFailure: typeof reportingService.reportNotificationFailure;
      flush: () => void;
    };

    service.database = { app: 'mock-db' };
    service.currentUser = { uid: 'teacher-7', displayName: 'Teacher Seven' };
    service.currentUserRole = 'teacher';

    service.reportNotificationFailure({
      eventId: 'ordinary_course_announcement_a',
      feature: 'courses',
      action: 'addAnnouncement',
      route: 'rtdb',
      status: 'failed',
      code: 'notification_event_budget',
      occurredAt: 1,
      attemptedAt: 2,
      recipientCount: 501,
      delivered: 500,
      failed: 0,
      unknown: 0,
      unattempted: 1,
    });

    service.flush();
    await Promise.resolve();
    await Promise.resolve();

    expect(mockUpdate).toHaveBeenCalledTimes(1);
    const updates = mockUpdate.mock.calls[0]?.[1] as Record<string, ErrorRecord>;
    const record = Object.values(updates)[0]!;

    expect(record.contextData).toMatchObject({
      recipientCount: 501,
      delivered: 500,
      unattempted: 1,
    });
    expect('userName' in record).toBe(false);
    expect('diagnosticUrl' in record).toBe(false);
    expect('searchParams' in record).toBe(false);
    expect('searchParams' in record.contextData).toBe(false);
    expect(record.page).toBe('/student-test/:id');
    expect(new TextEncoder().encode(JSON.stringify(record)).byteLength).toBeLessThanOrEqual(2048);
  });

  it('drops queued pre-auth error records when still unauthenticated and re-stamps them once signed in', async () => {
    const service = ReportingService.getInstance() as unknown as {
      database: unknown;
      auth: unknown;
      currentUser: unknown;
      eventQueue: Array<{ type: string; data: ErrorRecord }>;
      reportError: (error: Error) => void;
      flush: () => void;
    };

    service.database = { app: 'mock-db' };

    // 1. Report while unauthenticated -> queued as pre-auth
    service.reportError(new Error('boot failure 1'));
    expect(service.eventQueue).toHaveLength(1);
    expect(service.eventQueue[0]?.data.userId).toBe('pre-auth');

    // Flushing while still unauthenticated drops the pre-auth item rather than writing userId='pre-auth'
    service.flush();
    await Promise.resolve();
    await Promise.resolve();

    expect(mockUpdate).not.toHaveBeenCalled();
    expect(service.eventQueue).toHaveLength(0);

    // 2. Report another error pre-auth, then sign in BEFORE flush -> re-stamped with real auth.uid
    service.reportError(new Error('boot failure 2'));
    expect(service.eventQueue[0]?.data.userId).toBe('pre-auth');

    const signedIn = { uid: 'teacher-99', displayName: 'Teacher 99' };
    service.auth = { currentUser: signedIn };
    service.currentUser = signedIn;

    service.flush();
    await Promise.resolve();
    await Promise.resolve();

    expect(mockUpdate).toHaveBeenCalledTimes(1);
    const updates = mockUpdate.mock.calls[0]?.[1] as Record<string, ErrorRecord>;
    const record = Object.values(updates)[0]!;
    expect(record.userId).toBe('teacher-99');
  });

  it('never writes startup probe events or calls RTDB update() on duplicate errors', async () => {
    const service = ReportingService.getInstance();
    let authStateCallback: ((user: unknown) => void) | null = null;
    const unsubRole = vi.fn();
    const unsubMode = vi.fn();
    const subscribedPaths: string[] = [];

    mockOnAuthStateChanged.mockImplementation((_auth, cb) => {
      authStateCallback = cb;
      return () => {};
    });
    mockOnValue.mockImplementation((target: { path?: string }, onData?: (snap: { val: () => unknown }) => void) => {
      if (target.path) subscribedPaths.push(target.path);
      if (target.path?.includes('/role')) {
        onData?.({ val: () => 'teacher' });
        return unsubRole;
      }
      if (target.path === '/reports/config/mode') {
        // Simulate missing/null config -> stays errors-only
        onData?.({ val: () => null });
        return unsubMode;
      }
      return () => {};
    });

    const fakeAuth = { currentUser: null as { uid: string; displayName?: string } | null };
    const fakeDb = { app: 'mock-db' };

    await service.initAuthenticated(fakeAuth as never, fakeDb as never);
    await Promise.resolve();

    // Sign in: config listeners attach, ZERO canary set() writes!
    const signedInUser = { uid: 'teacher-1', displayName: 'Teacher One' };
    fakeAuth.currentUser = signedInUser;
    authStateCallback?.(signedInUser);
    await Promise.resolve();
    await Promise.resolve();

    expect(mockSet).not.toHaveBeenCalled();
    expect(service.getConfig().mode).toBe('errors-only');
    expect(subscribedPaths).not.toContain('/reports/config/categories');

    // Emit 6 identical errors after initial flush -> rate limit triggers, zero post-flush sync update()!
    const repeatedError = new Error('repeated failure');
    service.reportError(repeatedError);
    service.flush();
    await Promise.resolve();
    await Promise.resolve();
    expect(mockUpdate).toHaveBeenCalledTimes(1);

    mockUpdate.mockClear();
    for (let i = 0; i < 6; i += 1) {
      service.reportError(repeatedError);
    }
    // Rate-limited 5th/6th occurrences must NOT call runtime.update() on the already-persisted path
    expect(mockUpdate).not.toHaveBeenCalled();

    // Sign out: config/role listeners detach and mode resets to errors-only
    fakeAuth.currentUser = null;
    authStateCallback?.(null);
    expect(unsubRole).toHaveBeenCalledTimes(1);
    expect(unsubMode).toHaveBeenCalledTimes(1);
  });

  it('clears queued errors and falls back to analytics when the circuit is open or RTDB update fails', async () => {
    const service = ReportingService.getInstance() as unknown as {
      database: unknown;
      currentUser: unknown;
      eventQueue: unknown[];
      circuitState: 'closed' | 'open' | 'half-open';
      circuitOpenedAt: number | null;
      reportError: (error: Error) => void;
      flush: () => void;
    };

    service.database = { app: 'mock-db' };
    service.currentUser = { uid: 'student-1' };

    // Open circuit fallback
    service.reportError(new Error('circuit open error'));
    service.circuitState = 'open';
    service.circuitOpenedAt = Date.now();
    service.flush();
    await Promise.resolve();
    await Promise.resolve();

    expect(service.eventQueue).toHaveLength(0);
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockLogEvent).toHaveBeenCalledWith(
      mockAnalyticsInstance,
      'error_occurred',
      expect.objectContaining({ severity: 'error' }),
    );

    // RTDB failure fallback
    mockLogEvent.mockClear();
    service.circuitState = 'closed';
    mockUpdate.mockImplementationOnce(() => Promise.reject(new Error('db down')));
    service.reportError(new Error('db down error'));
    service.flush();
    await Promise.resolve();
    await Promise.resolve();

    expect(service.eventQueue).toHaveLength(0);
    expect(mockLogEvent).toHaveBeenCalledWith(
      mockAnalyticsInstance,
      'error_occurred',
      expect.objectContaining({ severity: 'error' }),
    );
  });

  it('skips error reporting and RTDB flush for guest role', async () => {
    const service = ReportingService.getInstance() as unknown as {
      auth: unknown;
      database: unknown;
      currentUser: unknown;
      currentUserRole: string;
      reportError: (error: Error) => void;
      flush: () => void;
    };

    const guestUser = { uid: 'guest-1' };
    service.auth = { currentUser: guestUser };
    service.database = { app: 'mock-db' };
    service.currentUser = guestUser;
    service.currentUserRole = 'guest';

    service.reportError(new Error('guest error'));
    service.flush();
    await Promise.resolve();
    await Promise.resolve();

    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
