import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CaptureContext } from '@sentry/react';
import {
  REDACTED_EMAIL,
  REDACTED_NAME,
  REDACTED_SECRET,
  REDACTED_TOKEN,
} from './telemetryRedaction';
import {
  __resetSentryClientForTests,
  captureSentryException,
  captureSentryMessage,
  createSentryReactErrorHandler,
  getSentryTelemetryMode,
  initSentry,
  isSentryEnabled,
  resolveSentryConfig,
  scrubSentryBreadcrumb,
  scrubSentryEvent,
  scrubSentryTransaction,
  setSentryTelemetryMode,
  setSentryUserContext,
  type SentryBreadcrumbLike,
  type SentryEventLike,
  type SentryInitOptions,
  type SentrySdkLike,
} from './sentryClient';

interface FakeSentryRecorder {
  readonly sdk: SentrySdkLike;
  readonly initOptions: SentryInitOptions[];
  readonly exceptions: Array<{ error: unknown; context?: CaptureContext }>;
  readonly messages: Array<{ message: string; context?: CaptureContext | string }>;
  readonly userUpdates: Array<{ id?: string } | null>;
  readonly tags: Record<string, string | number | boolean | null | undefined>;
}

function createFakeSentryRecorder(): FakeSentryRecorder {
  const initOptions: SentryInitOptions[] = [];
  const exceptions: Array<{ error: unknown; context?: CaptureContext }> = [];
  const messages: Array<{ message: string; context?: CaptureContext | string }> = [];
  const userUpdates: Array<{ id?: string } | null> = [];
  const tags: Record<string, string | number | boolean | null | undefined> = {};

  const sdk: SentrySdkLike = {
    init(options) {
      initOptions.push(options);
      return {};
    },
    captureException(exception, hint) {
      exceptions.push({ error: exception, context: hint });
      return `evt-${exceptions.length}`;
    },
    captureMessage(message, captureContext) {
      messages.push({ message, context: captureContext });
      return `msg-${messages.length}`;
    },
    setUser(user) {
      userUpdates.push(user ? { ...user } : null);
    },
    setTag(key, value) {
      tags[key] = value;
    },
    browserTracingIntegration() {
      return { name: 'BrowserTracing' };
    },
  };

  return { sdk, initOptions, exceptions, messages, userUpdates, tags };
}

const VALID_HTTPS_DSN = 'https://abc123@o450000.ingest.de.sentry.io/123456';

const VALID_ACCEPTANCE_ENV = {
  MODE: 'acceptance',
  DEV: false,
  VITE_SENTRY_DSN: VALID_HTTPS_DSN,
  VITE_FIREBASE_ACCEPTANCE_EMULATORS: 'true',
  VITE_FIREBASE_PROJECT_ID: 'demo-luyentap-acceptance',
  VITE_FIREBASE_DATABASE_URL: 'http://localhost:19000?ns=demo-luyentap-acceptance',
  VITE_FIREBASE_AUTH_EMULATOR_HOST: 'localhost:19099',
  VITE_FIREBASE_DATABASE_EMULATOR_HOST: 'localhost:19000',
  VITE_FIREBASE_FIRESTORE_EMULATOR_HOST: 'localhost:19080',
  VITE_R2_UPLOAD_WORKER_URL: 'http://localhost:19087',
};

describe('sentryClient', () => {
  beforeEach(() => {
    __resetSentryClientForTests();
  });

  afterEach(() => {
    __resetSentryClientForTests();
  });

  it('hard-disables Sentry in test, local dev, zalo-spare, acceptance, and missing/non-HTTPS DSN environments', () => {
    expect(
      resolveSentryConfig({ MODE: 'test', DEV: false, VITE_SENTRY_DSN: VALID_HTTPS_DSN }),
    ).toMatchObject({ enabled: false, dsn: null });

    expect(
      resolveSentryConfig({ MODE: 'development', DEV: true, VITE_SENTRY_DSN: VALID_HTTPS_DSN }),
    ).toMatchObject({ enabled: false, dsn: null });

    expect(
      resolveSentryConfig({ MODE: 'production', DEV: true, VITE_SENTRY_DSN: VALID_HTTPS_DSN }),
    ).toMatchObject({ enabled: false, dsn: null });

    expect(
      resolveSentryConfig({ MODE: 'zalo-spare', DEV: false, VITE_SENTRY_DSN: VALID_HTTPS_DSN }),
    ).toMatchObject({ enabled: false, dsn: null });

    expect(resolveSentryConfig(VALID_ACCEPTANCE_ENV)).toMatchObject({
      enabled: false,
      dsn: null,
      disabledReason: 'acceptance-boundary',
    });

    // Incomplete acceptance env fails closed without throwing
    expect(
      resolveSentryConfig({ MODE: 'acceptance', DEV: false, VITE_SENTRY_DSN: VALID_HTTPS_DSN }),
    ).toMatchObject({
      enabled: false,
      dsn: null,
      disabledReason: 'acceptance-boundary',
    });

    expect(
      resolveSentryConfig({ MODE: 'production', DEV: false, VITE_SENTRY_DSN: '' }),
    ).toMatchObject({ enabled: false, dsn: null, disabledReason: 'missing-or-invalid-dsn' });

    expect(
      resolveSentryConfig({
        MODE: 'production',
        DEV: false,
        VITE_SENTRY_DSN: 'http://insecure@example.com/1',
      }),
    ).toMatchObject({ enabled: false, dsn: null, disabledReason: 'missing-or-invalid-dsn' });

    expect(
      resolveSentryConfig({
        MODE: 'spare',
        DEV: false,
        VITE_SENTRY_DSN: 'not-a-url',
      }),
    ).toMatchObject({ enabled: false, dsn: null, disabledReason: 'missing-or-invalid-dsn' });
  });

  it('enables Sentry only in spare and production with a valid HTTPS DSN and resolves environment and release', () => {
    expect(
      resolveSentryConfig({
        MODE: 'spare',
        DEV: true,
        VITE_SENTRY_DSN: `  ${VALID_HTTPS_DSN}  `,
        VITE_RELEASE_SHA: 'sha-spare-01',
      }),
    ).toEqual({
      enabled: true,
      dsn: VALID_HTTPS_DSN,
      environment: 'spare',
      release: 'sha-spare-01',
    });

    expect(
      resolveSentryConfig({
        MODE: 'production',
        DEV: false,
        VITE_SENTRY_DSN: VALID_HTTPS_DSN,
        VITE_APP_ENV: 'prod-eu',
        VITE_RELEASE_SHA: 'sha-prod-99',
      }),
    ).toEqual({
      enabled: true,
      dsn: VALID_HTTPS_DSN,
      environment: 'prod-eu',
      release: 'sha-prod-99',
    });

    expect(
      resolveSentryConfig({
        MODE: 'production',
        DEV: false,
        VITE_SENTRY_DSN: VALID_HTTPS_DSN,
      }),
    ).toEqual({
      enabled: true,
      dsn: VALID_HTTPS_DSN,
      environment: 'production',
    });
  });

  it('performs zero loader or SDK calls when disabled', async () => {
    let loaderInvocations = 0;
    const recorder = createFakeSentryRecorder();

    const initialized = await initSentry({
      env: { MODE: 'test', DEV: false, VITE_SENTRY_DSN: VALID_HTTPS_DSN },
      loadSdk: async () => {
        loaderInvocations += 1;
        return recorder.sdk;
      },
    });

    expect(initialized).toBe(false);
    expect(isSentryEnabled()).toBe(false);
    expect(loaderInvocations).toBe(0);
    expect(recorder.initOptions).toHaveLength(0);

    createSentryReactErrorHandler('uncaught')(new Error('should not send'), {
      componentStack: '\n at App',
    });
    captureSentryException(new Error('also ignored'));
    captureSentryMessage('ignored message');

    expect(recorder.exceptions).toHaveLength(0);
    expect(recorder.messages).toHaveLength(0);
  });

  it('initializes with strict privacy defaults, dynamic tracesSampler, early error buffering, and kill switch', async () => {
    const recorder = createFakeSentryRecorder();
    let resolveLoader: ((sdk: SentrySdkLike) => void) | null = null;
    let loaderInvocations = 0;

    const initTask = initSentry({
      env: {
        MODE: 'production',
        DEV: false,
        VITE_SENTRY_DSN: VALID_HTTPS_DSN,
        VITE_RELEASE_SHA: 'rel-1234',
      },
      loadSdk: () => {
        loaderInvocations += 1;
        return new Promise<SentrySdkLike>((resolve) => {
          resolveLoader = resolve;
        });
      },
    });

    // Idempotent second call reuses in-flight promise
    const secondInitTask = initSentry({
      env: { MODE: 'production', DEV: false, VITE_SENTRY_DSN: VALID_HTTPS_DSN },
    });
    expect(secondInitTask).toBe(initTask);
    expect(loaderInvocations).toBe(1);
    expect(isSentryEnabled()).toBe(true);
    expect(getSentryTelemetryMode()).toBe('errors-only');

    // Pre-auth startup crash occurs BEFORE lazy @sentry/react chunk finishes loading
    const bootError = new Error('Pre-auth boot crash');
    const uncaughtHandler = createSentryReactErrorHandler('uncaught');
    uncaughtHandler(bootError, { componentStack: '\n    at LoginPage\n    at App' });

    expect(recorder.exceptions).toHaveLength(0);

    // Resolve lazy chunk load -> initializes SDK and flushes buffered error
    resolveLoader!(recorder.sdk);
    const ready = await initTask;

    expect(ready).toBe(true);
    expect(recorder.initOptions).toHaveLength(1);

    const initOpts = recorder.initOptions[0]!;
    expect(initOpts.dsn).toBe(VALID_HTTPS_DSN);
    expect(initOpts.environment).toBe('production');
    expect(initOpts.release).toBe('rel-1234');
    expect(initOpts.sendDefaultPii).toBe(false);
    expect(initOpts.dataCollection).toMatchObject({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    });
    expect(initOpts.replaysSessionSampleRate).toBe(0);
    expect(initOpts.replaysOnErrorSampleRate).toBe(0);

    // BrowserSession must be removed (M1) and BrowserTracing included (M2)
    expect(typeof initOpts.integrations).toBe('function');
    const resolvedIntegrations = (
      initOpts.integrations as (defaults: Array<{ name: string }>) => Array<{ name: string }>
    )([{ name: 'GlobalHandlers' }, { name: 'BrowserSession' }, { name: 'Dedupe' }]);
    expect(resolvedIntegrations.map((i) => i.name)).toEqual([
      'GlobalHandlers',
      'Dedupe',
      'BrowserTracing',
    ]);

    // Buffered pre-auth error flushed with componentStack and reactErrorKind
    expect(recorder.exceptions).toHaveLength(1);
    expect(recorder.exceptions[0]?.error).toBe(bootError);
    expect(recorder.exceptions[0]?.context).toMatchObject({
      tags: { react_error_kind: 'uncaught' },
      extra: {
        reactErrorKind: 'uncaught',
        componentStack: '\n    at LoginPage\n    at App',
      },
    });

    // Dynamic tracesSampler reacts live to mode switches
    const tracesSampler = initOpts.tracesSampler as (ctx: Record<string, unknown>) => number;
    expect(tracesSampler({})).toBe(0);

    setSentryTelemetryMode('full');
    expect(getSentryTelemetryMode()).toBe('full');
    expect(tracesSampler({})).toBe(0.05);

    // Kill switch ('off') drops beforeSend events, zeroes tracesSampler, and suppresses new captures
    setSentryTelemetryMode('off');
    expect(getSentryTelemetryMode()).toBe('off');
    expect(tracesSampler({})).toBe(0);

    const beforeSend = initOpts.beforeSend as (
      event: SentryEventLike,
      hint: Record<string, unknown>,
    ) => SentryEventLike | null;
    expect(beforeSend({ message: 'should drop' } as SentryEventLike, {})).toBeNull();

    createSentryReactErrorHandler('caught')(new Error('dropped while off'), {
      componentStack: '\n at Route',
    });
    captureSentryMessage('dropped message');
    expect(recorder.exceptions).toHaveLength(1);
    expect(recorder.messages).toHaveLength(0);

    // Re-enabling errors-only resumes error capture while keeping traces at 0
    setSentryTelemetryMode('errors-only');
    expect(tracesSampler({})).toBe(0);
    const allowedEvent = beforeSend({ message: 'recovered event' } as SentryEventLike, {});
    expect(allowedEvent?.message).toBe('recovered event');
  });

  it('syncs opaque UID and role only to Sentry scope and clears user for guest or sign-out', async () => {
    const recorder = createFakeSentryRecorder();
    await initSentry({
      env: { MODE: 'spare', DEV: true, VITE_SENTRY_DSN: VALID_HTTPS_DSN },
      loadSdk: async () => recorder.sdk,
    });

    setSentryUserContext('uid-student-42', 'student', ['Nguyen Van An']);
    expect(recorder.userUpdates.at(-1)).toEqual({ id: 'uid-student-42' });
    expect(recorder.tags.user_role).toBe('student');

    // Known name is stripped in beforeSend even though it was never attached to Sentry user
    const beforeSend = recorder.initOptions[0]!.beforeSend as (
      event: SentryEventLike,
      hint: Record<string, unknown>,
    ) => SentryEventLike | null;
    const scrubbed = beforeSend(
      {
        message: 'Failed saving attempt for Nguyen Van An',
        user: {
          id: 'uid-student-42',
          email: 'an@school.edu.vn',
          username: 'Nguyen Van An',
          ip_address: '203.0.113.42',
        },
      } as SentryEventLike,
      {},
    );
    expect(scrubbed?.user).toEqual({ id: 'uid-student-42' });
    expect(scrubbed?.message).toContain(REDACTED_NAME);
    expect(scrubbed?.message).not.toContain('Nguyen Van An');

    // Guest clears Sentry user
    setSentryUserContext('guest-session-1', 'guest', ['Guest Kid']);
    expect(recorder.userUpdates.at(-1)).toBeNull();

    // Sign-out clears Sentry user and in-memory knownNames
    setSentryUserContext(null, null, []);
    expect(recorder.userUpdates.at(-1)).toBeNull();
    expect(recorder.tags.user_role).toBeUndefined();
  });

  it('scrubs PII, tokens, query strings, request headers/cookies, forbidden keys, raw DOM text, and route IDs', () => {
    const fakeJwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1MSJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';

    const rawEvent = {
      message: `Crash for Tran Thi Binh (binh@school.edu.vn) with Bearer ${fakeJwt} at https://kahut1.web.app/student-test/ROOM99?token=leak#top`,
      transaction: '/teacher/courses/course-42?tab=roster',
      user: {
        id: 'uid-77',
        email: 'binh@school.edu.vn',
        username: 'Tran Thi Binh',
        ip_address: '198.51.100.7',
      },
      request: {
        method: 'POST',
        url: 'https://kahut1.web.app/student-test/ABC123?email=binh@school.edu.vn&token=secret#frag',
        query_string: 'email=binh@school.edu.vn&token=secret',
        headers: {
          Authorization: `Bearer ${fakeJwt}`,
          Cookie: 'session=abc',
        },
        cookies: { session: 'abc' },
      },
      exception: {
        values: [
          {
            type: 'Error',
            value: `Token ${fakeJwt} failed for Tran Thi Binh <binh@school.edu.vn>`,
          },
        ],
      },
      extra: {
        operation: 'submit_writing',
        answers: { q1: 'secret answer' },
        essay: 'Long student essay text',
        prompt: 'Hidden prompt',
        userName: 'Tran Thi Binh',
        studentName: 'Tran Thi Binh',
        email: 'binh@school.edu.vn',
        searchParams: { token: 'secret' },
        diagnosticUrl: 'https://worker.example/diag/1',
        note: 'See /teacher/homework/hw-88?token=leak for Tran Thi Binh',
      },
      contexts: {
        attempt: {
          status: 'failed',
          answers: ['A', 'B'],
          essay: 'My essay',
          owner: 'binh@school.edu.vn',
        },
      },
      breadcrumbs: [
        {
          category: 'ui.click',
          type: 'ui',
          message: 'button > "Submit essay for Tran Thi Binh (binh@school.edu.vn)"',
        },
        {
          category: 'ui.click',
          type: 'ui',
          message: 'button[data-testid="submit-attempt-btn"]',
        },
        {
          category: 'navigation',
          type: 'navigation',
          message: '/student-test/ROOM42?token=abc',
          data: {
            from: '/teacher/courses/course-10?tab=students',
            to: '/teacher/homework/hw-77/edit?secret=1',
          },
        },
        {
          category: 'fetch',
          type: 'http',
          message: `POST https://api.example.com/courses/42?token=secret Bearer ${fakeJwt}`,
          data: {
            url: 'https://kahut1.web.app/courses/course-99?token=abc',
            headers: { Authorization: `Bearer ${fakeJwt}` },
            cookies: 'sid=123',
            status_code: 500,
          },
        },
      ],
    } as unknown as SentryEventLike;

    const scrubbed = scrubSentryEvent(rawEvent, ['Tran Thi Binh']);

    // User: opaque ID only
    expect(scrubbed.user).toEqual({ id: 'uid-77' });
    expect('email' in (scrubbed.user ?? {})).toBe(false);
    expect('username' in (scrubbed.user ?? {})).toBe(false);
    expect('ip_address' in (scrubbed.user ?? {})).toBe(false);

    // Request: query_string, headers, cookies stripped; url parameterized
    expect(scrubbed.request?.url).toBe('/student-test/:id');
    expect('query_string' in (scrubbed.request ?? {})).toBe(false);
    expect('headers' in (scrubbed.request ?? {})).toBe(false);
    expect('cookies' in (scrubbed.request ?? {})).toBe(false);
    expect(scrubbed.transaction).toBe('/teacher/courses/:id');

    // Message & exception scrubbed
    expect(scrubbed.message).not.toContain('Tran Thi Binh');
    expect(scrubbed.message).not.toContain('binh@school.edu.vn');
    expect(scrubbed.message).not.toContain(fakeJwt);
    expect(scrubbed.message).not.toContain('?token=leak');
    expect(scrubbed.message).toContain(REDACTED_NAME);
    expect(scrubbed.message).toContain(REDACTED_EMAIL);
    expect(scrubbed.message).toContain(`Bearer ${REDACTED_SECRET}`);

    const exValue = scrubbed.exception?.values?.[0]?.value ?? '';
    expect(exValue).toContain(REDACTED_TOKEN);
    expect(exValue).toContain(REDACTED_NAME);
    expect(exValue).toContain(REDACTED_EMAIL);
    expect(exValue).not.toContain(fakeJwt);

    // Extra & contexts: forbidden keys stripped, safe keys preserved
    expect(scrubbed.extra).toEqual({
      operation: 'submit_writing',
      note: `See /teacher/homework/hw-88 for ${REDACTED_NAME}`,
    });
    expect(scrubbed.contexts?.attempt).toEqual({
      status: 'failed',
      owner: REDACTED_EMAIL,
    });

    // Breadcrumbs scrubbed
    const crumbs = scrubbed.breadcrumbs ?? [];
    expect(crumbs).toHaveLength(4);
    expect(crumbs[0]?.message).toBe('element');
    expect(crumbs[1]?.message).toBe('button[data-testid="submit-attempt-btn"]');
    expect(crumbs[2]?.message).toBe('/student-test/:id');
    expect(crumbs[2]?.data).toEqual({
      from: '/teacher/courses/:id',
      to: '/teacher/homework/:id/edit',
    });
    expect(crumbs[3]?.message).not.toContain(fakeJwt);
    expect(crumbs[3]?.message).not.toContain('?token=secret');
    expect(crumbs[3]?.data).toEqual({
      url: '/courses/:id',
      status_code: 500,
    });

    // Standalone scrubSentryBreadcrumb also handles ui.submit raw text
    const submitCrumb = scrubSentryBreadcrumb(
      {
        category: 'ui.submit',
        type: 'ui',
        message: 'Submit form for Tran Thi Binh',
      } as SentryBreadcrumbLike,
      ['Tran Thi Binh'],
    );
    expect(submitCrumb.message).toBe('form');
  });

  it('preserves JS asset filenames in stack frames when user display name overlaps asset path (L2)', () => {
    const rawEvent = {
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'Crash for Main User',
            stacktrace: {
              frames: [
                {
                  filename: 'https://kahut1.web.app/assets/main-AbC123.js?v=1',
                  abs_path: 'https://kahut1.web.app/assets/main-AbC123.js?token=secret',
                },
              ],
            },
          },
        ],
      },
    } as unknown as SentryEventLike;

    const scrubbed = scrubSentryEvent(rawEvent, ['main']);
    const frame = scrubbed.exception?.values?.[0]?.stacktrace?.frames?.[0];
    expect(frame?.filename).toBe('https://kahut1.web.app/assets/main-AbC123.js');
    expect(frame?.abs_path).toBe('https://kahut1.web.app/assets/main-AbC123.js');
  });

  it('invokes fallback error callback and logs diagnostics when Sentry is disabled (H1/M4)', () => {
    const fallbackCalls: Array<{ message: string; kind: string; componentStack?: string | null }> = [];
    const logged: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };

    try {
      const caughtHandler = createSentryReactErrorHandler('caught', {
        onFallbackError: (err, info) => {
          fallbackCalls.push({
            message: err.message,
            kind: info.reactErrorKind,
            componentStack: info.componentStack,
          });
        },
      });
      const recoverableHandler = createSentryReactErrorHandler('recoverable', {
        onFallbackError: (err, info) => {
          fallbackCalls.push({ message: err.message, kind: info.reactErrorKind });
        },
      });

      caughtHandler(new Error('Pre-Decree13 crash'), { componentStack: '\n at TeacherHome' });
      recoverableHandler(new Error('Hydration hiccup'), { componentStack: '\n at Root' });
    } finally {
      console.error = originalError;
    }

    expect(logged).toHaveLength(2);
    expect(fallbackCalls).toEqual([
      {
        message: 'Pre-Decree13 crash',
        kind: 'caught',
        componentStack: '\n at TeacherHome',
      },
    ]);
  });

  it('scrubs performance transactions and drops them outside full mode via beforeSendTransaction', async () => {
    const recorder = createFakeSentryRecorder();
    await initSentry({
      env: { MODE: 'production', DEV: false, VITE_SENTRY_DSN: VALID_HTTPS_DSN },
      loadSdk: async () => recorder.sdk,
    });

    const beforeSendTransaction = recorder.initOptions[0]?.beforeSendTransaction as (
      event: Record<string, unknown>,
      hint: Record<string, unknown>,
    ) => Record<string, unknown> | null;
    expect(typeof beforeSendTransaction).toBe('function');

    const rawTx = {
      transaction: '/student-test/SESSION_99?token=secret',
      spans: [
        {
          description: 'GET https://kahut1.web.app/courses/course-42?token=abc for Tran Thi Binh',
          data: {
            url: 'https://kahut1.web.app/teacher/homework/hw-77?email=kid@school.edu',
            'http.url': 'https://api.example.com/student-test/ABC123?secret=1',
            headers: { Authorization: 'Bearer secret-token' },
          },
        },
      ],
    };

    // Dropped in errors-only and off
    expect(beforeSendTransaction(rawTx, {})).toBeNull();
    setSentryTelemetryMode('off');
    expect(beforeSendTransaction(rawTx, {})).toBeNull();

    // Scrubbed in full mode
    setSentryTelemetryMode('full');
    const scrubbed = scrubSentryTransaction(rawTx, ['Tran Thi Binh']);
    expect(scrubbed.transaction).toBe('/student-test/:id');
    const span = (scrubbed.spans as Array<Record<string, unknown>>)[0]!;
    expect(String(span.description)).not.toContain('Tran Thi Binh');
    expect(String(span.description)).not.toContain('?token=abc');
    expect(span.data).toEqual({
      url: '/teacher/homework/:id',
      'http.url': '/student-test/:id',
    });
  });

  it('initializes against the real @sentry/react SDK without throwing when using a no-op transport', async () => {
    const realSentry = await import('@sentry/react');
    const capturedOptions: SentryInitOptions[] = [];

    const initialized = await initSentry({
      env: {
        MODE: 'production',
        DEV: false,
        VITE_APP_ENV: 'production',
        VITE_RELEASE_SHA: '6d5b421b2432260680da4a0753ea27d6d1a020d5',
        VITE_SENTRY_DSN: VALID_HTTPS_DSN,
      },
      loadSdk: async () => ({
        init(options) {
          capturedOptions.push(options);
          // Validate real @sentry/react option handling with a 0-network dummy transport
          return realSentry.init({
            ...options,
            transport: () => ({
              send: async () => ({ statusCode: 200 }),
              flush: async () => true,
            }),
          });
        },
        captureException: realSentry.captureException,
        captureMessage: realSentry.captureMessage,
        setUser: realSentry.setUser,
        setTag: realSentry.setTag,
        browserTracingIntegration: realSentry.browserTracingIntegration,
      }),
    });

    expect(initialized).toBe(true);
    expect(isSentryEnabled()).toBe(true);
    expect(capturedOptions).toHaveLength(1);
    expect(capturedOptions[0]?.dsn).toBe(VALID_HTTPS_DSN);
    expect(capturedOptions[0]?.environment).toBe('production');
    expect(capturedOptions[0]?.release).toBe('6d5b421b2432260680da4a0753ea27d6d1a020d5');
    expect(capturedOptions[0]?.traceLifecycle).toBe('static');
  });
});
