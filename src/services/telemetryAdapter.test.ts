import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaptureContext } from '@sentry/react';
import { FEATURE_IDS } from '../config/featureRegistry';
import { REDACTED_EMAIL, REDACTED_TOKEN } from './telemetryRedaction';
import {
  __resetSentryClientForTests,
  initSentry,
  type SentryInitOptions,
  type SentrySdkLike,
} from './sentryClient';
import { reportingService } from './reportingService';
import {
  __resetTelemetryAdapterForTests,
  buildTelemetryEventV1,
  CANONICAL_TELEMETRY_ACTIONS,
  createTelemetryRequestId,
  MAX_CANONICAL_TELEMETRY_ACTIONS,
  MAX_TELEMETRY_ATTRIBUTE_KEYS,
  MAX_TELEMETRY_STRING_LENGTH,
  recordAttemptSubmitFailure,
  recordAttemptSubmitStarted,
  recordAttemptSubmitSuccess,
  recordNotificationFailure,
  recordTelemetryError,
  scrubTelemetryAttributes,
  shouldAttachRequestIdHeader,
  telemetryAdapter,
  withCorrelatedRequestHeaders,
} from './telemetryAdapter';
import { submitReadingV2RuntimeAttempt } from './reading-v2/readingV2RuntimeSubmission.service';
import {
  BookRuntimeClientError,
  createBookRuntimeClient,
} from './book-activity/activityRuntime.browser';
import { createTrustedNotification } from './notificationProducerClient';

interface FakeSentryRecorder {
  readonly sdk: SentrySdkLike;
  readonly initOptions: SentryInitOptions[];
  readonly exceptions: Array<{ error: unknown; context?: CaptureContext }>;
  readonly messages: Array<{ message: string; context?: CaptureContext | string }>;
}

function createFakeSentryRecorder(): FakeSentryRecorder {
  const initOptions: SentryInitOptions[] = [];
  const exceptions: Array<{ error: unknown; context?: CaptureContext }> = [];
  const messages: Array<{ message: string; context?: CaptureContext | string }> = [];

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
    setUser() {},
    setTag() {},
    browserTracingIntegration() {
      return { name: 'BrowserTracing' };
    },
  };

  return { sdk, initOptions, exceptions, messages };
}

const VALID_HTTPS_DSN = 'https://abc123@o450000.ingest.de.sentry.io/123456';

async function initFakeSentry(): Promise<FakeSentryRecorder> {
  const recorder = createFakeSentryRecorder();
  const initialized = await initSentry({
    env: {
      MODE: 'production',
      DEV: false,
      VITE_SENTRY_DSN: VALID_HTTPS_DSN,
      VITE_APP_ENV: 'production',
      VITE_RELEASE_SHA: 'sha-test-2a',
    },
    loadSdk: async () => recorder.sdk,
  });
  expect(initialized).toBe(true);
  return recorder;
}

const SAMPLE_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEyMyJ9.signaturepayload123456';

describe('telemetryAdapter', () => {
  beforeEach(() => {
    __resetSentryClientForTests();
    __resetTelemetryAdapterForTests();
  });

  afterEach(() => {
    __resetSentryClientForTests();
    __resetTelemetryAdapterForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('defines <= 30 unique canonical telemetry actions covering all 7 critical journeys', () => {
    expect(CANONICAL_TELEMETRY_ACTIONS.length).toBeGreaterThanOrEqual(7);
    expect(CANONICAL_TELEMETRY_ACTIONS.length).toBeLessThanOrEqual(MAX_CANONICAL_TELEMETRY_ACTIONS);
    expect(new Set(CANONICAL_TELEMETRY_ACTIONS).size).toBe(CANONICAL_TELEMETRY_ACTIONS.length);

    for (const journey of [
      'shell_bootstrap',
      'auth_login',
      'test_launch',
      'answer_save',
      'attempt_submit',
      'result_readback',
      'notification_dispatch',
    ] as const) {
      expect(CANONICAL_TELEMETRY_ACTIONS).toContain(journey);
    }
  });

  it('enforces per-action attribute allowlist, max 10 keys, primitive values, 128-char cap, and PII redaction', () => {
    const scrubbed = scrubTelemetryAttributes('notification_dispatch', {
      eventId: `evt for student@school.edu ${SAMPLE_JWT} ${'x'.repeat(200)}`,
      eventAction: 'saveFeedback',
      route: '/student/homework/hw-42?token=secret123#top',
      status: 'failed',
      code: 'http_503',
      recipientCount: 3,
      delivered: 0,
      failed: 3,
      unknown: 0,
      unattempted: 0,
      occurredAt: 1700000000000,
      source: 'overflow-11th-key',
      // Forbidden & non-allowlisted keys
      email: 'student@school.edu',
      studentName: 'Nguyen Van A',
      answers: { q1: 'A' },
      arbitraryUnknownKey: 'dropped',
      nestedObject: { illegal: true },
    });

    expect(Object.keys(scrubbed).length).toBeLessThanOrEqual(MAX_TELEMETRY_ATTRIBUTE_KEYS);
    expect(scrubbed).not.toHaveProperty('email');
    expect(scrubbed).not.toHaveProperty('studentName');
    expect(scrubbed).not.toHaveProperty('answers');
    expect(scrubbed).not.toHaveProperty('arbitraryUnknownKey');
    expect(scrubbed).not.toHaveProperty('nestedObject');
    // 11th+ allowlisted keys are dropped by the 10-key cap
    expect(scrubbed).not.toHaveProperty('source');

    expect(typeof scrubbed.eventId).toBe('string');
    expect((scrubbed.eventId as string).length).toBeLessThanOrEqual(MAX_TELEMETRY_STRING_LENGTH);
    expect(scrubbed.eventId).toContain(REDACTED_EMAIL);
    expect(scrubbed.eventId).toContain(REDACTED_TOKEN);
    expect(scrubbed.eventId).not.toContain('student@school.edu');
    expect(scrubbed.eventId).not.toContain(SAMPLE_JWT);
    expect(scrubbed.route).toBe('/student/homework/:id');

    // Non-primitive and non-finite numeric values are stripped even for allowlisted keys
    const stripped = scrubTelemetryAttributes('attempt_submit', {
      engine: 'reading-v2',
      status: Number.NaN,
      answerCount: Number.POSITIVE_INFINITY,
      reason: { nested: 'object' },
      code: ['array'],
      retryCount: 2,
    });
    expect(stripped).toEqual({ engine: 'reading-v2', retryCount: 2 });
  });

  it('builds TelemetryEventV1 envelopes and pairs attempt submit start/success by requestId', () => {
    const reqId = createTelemetryRequestId('reading-v2');
    expect(reqId).toMatch(/^reading-v2-[0-9a-f-]+$/iu);

    const started = recordAttemptSubmitStarted({
      engine: 'reading-v2',
      feature: FEATURE_IDS.testTaking,
      requestId: reqId,
      surface: 'student',
      actorRole: 'student',
      attributes: { answerCount: 13 },
    });
    expect(started.schemaVersion).toBe(1);
    expect(started.action).toBe('attempt_submit');
    expect(started.outcome).toBe('started');
    expect(started.requestId).toBe(reqId);
    expect(started.feature).toBe(FEATURE_IDS.testTaking);
    expect(started.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);
    expect(started.attributes).toEqual({ engine: 'reading-v2', answerCount: 13 });

    const succeeded = recordAttemptSubmitSuccess({
      engine: 'reading-v2',
      feature: FEATURE_IDS.testTaking,
      requestId: reqId,
      surface: 'student',
      actorRole: 'student',
    });
    expect(succeeded.outcome).toBe('success');
    expect(succeeded.requestId).toBe(reqId);
    expect(typeof succeeded.durationMs).toBe('number');
    expect(succeeded.durationMs).toBeGreaterThanOrEqual(0);

    const manual = buildTelemetryEventV1({
      feature: FEATURE_IDS.authentication,
      action: 'auth_login',
      outcome: 'blocked',
      cfRay: '8f1234567890abcd-SGN',
      attributes: { reason: 'rate_limited', email: 'leak@school.edu' },
    });
    expect(manual.cfRay).toBe('8f1234567890abcd-SGN');
    expect(manual.attributes).toEqual({ reason: 'rate_limited' });
  });

  it('emits exact Phase 3A Sentry Metric Alert tags for BOTH Error and non-Error attempt_submit failures', async () => {
    const recorder = await initFakeSentry();
    const reportErrorSpy = vi.spyOn(reportingService, 'reportError');
    const reportNotifSpy = vi.spyOn(reportingService, 'reportNotificationFailure');

    const errorInstance = new Error('Reading V2 worker returned 503');
    const errorRequestId = createTelemetryRequestId('reading-v2');
    recordAttemptSubmitStarted({
      engine: 'reading-v2',
      feature: FEATURE_IDS.testTaking,
      requestId: errorRequestId,
    });

    const errEvent = recordAttemptSubmitFailure({
      engine: 'reading-v2',
      feature: FEATURE_IDS.testTaking,
      requestId: errorRequestId,
      error: errorInstance,
      code: 'http_503',
      status: 503,
      durationMs: 412,
      attributes: {
        surface: 'homework',
        answerCount: 10,
      },
    });

    expect(errEvent.outcome).toBe('failure');
    expect(recorder.exceptions).toHaveLength(1);
    expect(recorder.exceptions[0]?.error).toBe(errorInstance);
    expect(recorder.exceptions[0]?.context).toMatchObject({
      tags: {
        action: 'attempt_submit',
        outcome: 'failure',
        engine: 'reading-v2',
      },
      extra: {
        requestId: errorRequestId,
        code: 'http_503',
        status: 503,
        durationMs: 412,
        engine: 'reading-v2',
        surface: 'homework',
        answerCount: 10,
        feature: FEATURE_IDS.testTaking,
      },
    });
    expect(Object.keys((recorder.exceptions[0]?.context as { tags?: Record<string, unknown> })?.tags ?? {}))
      .toEqual(['action', 'outcome', 'engine']);

    // Non-Error failure path -> captureSentryMessage('attempt_submit_failure', ...)
    const msgRequestId = createTelemetryRequestId('book-activity');
    recordAttemptSubmitFailure({
      engine: 'book-activity',
      feature: FEATURE_IDS.testTaking,
      requestId: msgRequestId,
      error: 'server_unavailable',
      code: 'server_unavailable',
      status: 502,
      durationMs: 185,
      attributes: {
        operationKind: 'submit',
      },
    });

    expect(recorder.messages).toHaveLength(1);
    expect(recorder.messages[0]?.message).toBe('attempt_submit_failure');
    expect(recorder.messages[0]?.context).toMatchObject({
      level: 'error',
      tags: {
        action: 'attempt_submit',
        outcome: 'failure',
        engine: 'book-activity',
      },
      extra: {
        requestId: msgRequestId,
        code: 'server_unavailable',
        status: 502,
        durationMs: 185,
        engine: 'book-activity',
        operationKind: 'submit',
        feature: FEATURE_IDS.testTaking,
      },
    });
    expect(Object.keys((recorder.messages[0]?.context as { tags?: Record<string, unknown> })?.tags ?? {}))
      .toEqual(['action', 'outcome', 'engine']);

    // Zero legacy RTDB /reports/errors writes
    expect(reportErrorSpy).not.toHaveBeenCalled();
    expect(reportNotifSpy).not.toHaveBeenCalled();
  });

  it('attaches X-Request-Id for allowlisted core Workers and EXPLICITLY omits it for all 4 luyentap-notification-firestore-qa proxy URLs', () => {
    const coreWorkerUrls = [
      'https://r2-backup-worker.iamhuwng.workers.dev/api/reading-v2/submit',
      'https://r2-upload-signer.iamhuwng.workers.dev/book-runtime/commands',
      'https://luyentap-book-pdf-prod.iamhuwng.workers.dev/book-runtime/commands',
      'https://luyentap-notification-command.iamhuwng.workers.dev/book-notifications/commands',
      'https://luyentap-qualification-upload-signer.iamhuwng.workers.dev/book-runtime/commands',
      'http://localhost:8787/book-runtime/commands',
      'http://127.0.0.1:5001/temp-a1437/us-central1/readingV2Submit',
    ];

    for (const url of coreWorkerUrls) {
      expect(shouldAttachRequestIdHeader(url)).toBe(true);
      const base = { Authorization: 'Bearer tok-1', 'Content-Type': 'application/json' };
      const headers = withCorrelatedRequestHeaders(url, base, 'req-core-123');
      expect(headers).toEqual({
        Authorization: 'Bearer tok-1',
        'Content-Type': 'application/json',
        'X-Request-Id': 'req-core-123',
      });
      // Must not mutate base headers
      expect(base).not.toHaveProperty('X-Request-Id');
    }

    // All 4 non-deployable production proxy URLs from scripts/deploy-live.mjs:29-35
    const exemptProxyUrls = [
      // VITE_HOMEWORK_NOTIFICATION_URL
      'https://luyentap-notification-firestore-qa.iamhuwng.workers.dev/',
      'https://luyentap-notification-firestore-qa.iamhuwng.workers.dev/events',
      // VITE_WRITING_NOTIFICATION_URL
      'https://luyentap-notification-firestore-qa.iamhuwng.workers.dev',
      // VITE_HOMEWORK_RESULT_AUTHORITY_URL
      'https://luyentap-notification-firestore-qa.iamhuwng.workers.dev/homework-result-authority',
      // VITE_COURSE_ENROLLMENT_APPROVAL_URL
      'https://luyentap-notification-firestore-qa.iamhuwng.workers.dev/course-enrollment-approval',
    ];

    for (const url of exemptProxyUrls) {
      expect(shouldAttachRequestIdHeader(url)).toBe(false);
      const headers = withCorrelatedRequestHeaders(
        url,
        {
          Authorization: 'Bearer tok-1',
          'Content-Type': 'application/json',
          'X-Request-Id': 'must-be-stripped',
        },
        'req-should-not-attach',
      );
      expect(headers).toEqual({
        Authorization: 'Bearer tok-1',
        'Content-Type': 'application/json',
      });
      expect(headers).not.toHaveProperty('X-Request-Id');
      expect(headers).not.toHaveProperty('x-request-id');
    }

    // Fail-closed for unknown external or malformed URLs
    expect(shouldAttachRequestIdHeader('https://example.com/api')).toBe(false);
    expect(shouldAttachRequestIdHeader('not-a-valid-url')).toBe(false);
    expect(shouldAttachRequestIdHeader('')).toBe(false);
  });

  it('routes recordNotificationFailure and recordTelemetryError to Sentry with zero /reports/errors writes', async () => {
    const recorder = await initFakeSentry();
    const reportErrorSpy = vi.spyOn(reportingService, 'reportError');
    const reportNotifSpy = vi.spyOn(reportingService, 'reportNotificationFailure');

    recordNotificationFailure({
      eventId: 'ordinary_homework_submitted_sub-1',
      feature: FEATURE_IDS.homework,
      action: 'notification_delivery_failed',
      route: 'firestore-do',
      status: 'unknown',
      code: 'homework_notification_timeout',
      occurredAt: 1700000000000,
      attemptedAt: 1700000005000,
      recipientCount: 1,
      delivered: 0,
      failed: 0,
      unknown: 1,
      unattempted: 0,
    });

    expect(recorder.messages).toHaveLength(1);
    expect(recorder.messages[0]?.message).toBe(
      'notification_failure:homework:homework_notification_timeout',
    );
    expect(recorder.messages[0]?.context).toMatchObject({
      level: 'warning',
      tags: {
        action: 'notification_dispatch',
        outcome: 'failure',
        route: 'firestore-do',
        feature: FEATURE_IDS.homework,
      },
      extra: {
        eventId: 'ordinary_homework_submitted_sub-1',
        eventAction: 'notification_delivery_failed',
        status: 'unknown',
        code: 'homework_notification_timeout',
        recipientCount: 1,
        unknown: 1,
      },
    });

    const inboxError = new Error('permission-denied for student@school.edu');
    recordTelemetryError(
      'notification_dispatch',
      FEATURE_IDS.notifications,
      inboxError,
      {
        source: 'notification_inbox',
        operation: 'load_history',
      },
    );

    expect(recorder.exceptions).toHaveLength(1);
    expect(recorder.exceptions[0]?.error).toBe(inboxError);
    expect(recorder.exceptions[0]?.context).toMatchObject({
      tags: {
        action: 'notification_dispatch',
        outcome: 'failure',
        feature: FEATURE_IDS.notifications,
      },
      extra: {
        source: 'notification_inbox',
        operation: 'load_history',
      },
    });

    expect(reportErrorSpy).not.toHaveBeenCalled();
    expect(reportNotifSpy).not.toHaveBeenCalled();
  });

  it('wires X-Request-Id and attempt_submit failure telemetry in readingV2RuntimeSubmission while skipping 4xx and offline rejections', async () => {
    const recorder = await initFakeSentry();
    const payload = {
      projectionId: 'student-safe:mat-1:snap-1',
      sourceSnapshotVersionId: 'snap-1',
      materialId: 'mat-1',
      answers: [
        { interactionId: 'i-1', taskGroupId: 'tg-1', visibleNumber: 1, value: 'A' },
      ],
    };

    // 1. 503 failure to core Worker -> attaches X-Request-Id and emits Sentry attempt_submit failure
    const fetch503 = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: async () => JSON.stringify({ code: 'upstream_overloaded', message: 'Service overloaded' }),
    });
    await expect(
      submitReadingV2RuntimeAttempt({
        payload,
        context: { surface: 'homework', homeworkId: 'hw-1' },
        endpoint: 'https://r2-backup-worker.iamhuwng.workers.dev/api/reading-v2/submit',
        getIdToken: async () => 'token-1',
        fetchImpl: fetch503 as unknown as typeof fetch,
      }),
    ).rejects.toThrow('Service overloaded');

    const sentHeaders = fetch503.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(sentHeaders['X-Request-Id']).toMatch(/^reading-v2-/u);
    expect(recorder.exceptions).toHaveLength(1);
    expect(recorder.exceptions[0]?.context).toMatchObject({
      tags: {
        action: 'attempt_submit',
        outcome: 'failure',
        engine: 'reading-v2',
      },
      extra: {
        requestId: sentHeaders['X-Request-Id'],
        code: 'upstream_overloaded',
        status: 503,
      },
    });

    // 2. 409 validation/duplicate rejection -> does NOT emit Sentry attempt_submit failure
    const fetch409 = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      text: async () => JSON.stringify({ message: 'Duplicate submission' }),
    });
    await expect(
      submitReadingV2RuntimeAttempt({
        payload,
        context: { surface: 'homework', homeworkId: 'hw-1' },
        endpoint: 'https://r2-backup-worker.iamhuwng.workers.dev/api/reading-v2/submit',
        getIdToken: async () => 'token-1',
        fetchImpl: fetch409 as unknown as typeof fetch,
      }),
    ).rejects.toThrow('Duplicate submission');
    expect(recorder.exceptions).toHaveLength(1);

    // 3. Pre-send offline transport failure -> does NOT emit Sentry attempt_submit failure
    vi.stubGlobal('navigator', { onLine: false });
    const fetchOffline = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(
      submitReadingV2RuntimeAttempt({
        payload,
        context: { surface: 'homework', homeworkId: 'hw-1' },
        endpoint: 'https://r2-backup-worker.iamhuwng.workers.dev/api/reading-v2/submit',
        getIdToken: async () => 'token-1',
        fetchImpl: fetchOffline as unknown as typeof fetch,
      }),
    ).rejects.toThrow('Failed to fetch');
    expect(recorder.exceptions).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it('wires X-Request-Id and attempt_submit failure telemetry in activityRuntime.browser while skipping 4xx lock rejections', async () => {
    const recorder = await initFakeSentry();
    const submitInput = {
      bindingId: 'binding-1',
      bindingRevision: 1,
      contextId: 'ctx-1',
      placementId: 'place-1',
      activityId: 'act-1',
      activityVersion: 1,
      interactionId: 'int-1',
      operationId: '00000000-0000-4000-8000-000000000011',
      draftOperationId: '00000000-0000-4000-8000-000000000012',
      clientRevision: 0,
      response: { selected: 'A' },
    };

    // 1. Draft flush succeeds, submit command returns 503 -> attaches X-Request-Id and emits Sentry failure
    const fetch503 = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'accepted',
            receipt: {
              operationId: submitInput.draftOperationId,
              status: 'accepted',
              bindingId: submitInput.bindingId,
              draftRevision: 1,
              createdAt: '2026-12-16T00:00:00.000Z',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'internal_error' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    const client = createBookRuntimeClient({
      baseUrl: 'https://r2-upload-signer.iamhuwng.workers.dev',
      getIdToken: async () => 'token-1',
      fetchImpl: fetch503 as unknown as typeof fetch,
    });

    await expect(client.submitActivity(submitInput)).rejects.toBeInstanceOf(BookRuntimeClientError);
    const submitCallHeaders = fetch503.mock.calls[1]?.[1]?.headers as Record<string, string>;
    expect(submitCallHeaders['X-Request-Id']).toMatch(/^book-submit-/u);
    expect(recorder.exceptions).toHaveLength(1);
    expect(recorder.exceptions[0]?.context).toMatchObject({
      tags: {
        action: 'attempt_submit',
        outcome: 'failure',
        engine: 'book-activity',
      },
      extra: {
        requestId: submitCallHeaders['X-Request-Id'],
        code: 'server_unavailable',
        status: 503,
      },
    });

    // 2. 409 lock/conflict rejection -> does NOT emit Sentry attempt_submit failure
    const fetch409 = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'conflict', currentRevision: 2 }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const conflictClient = createBookRuntimeClient({
      baseUrl: 'https://luyentap-book-pdf-prod.iamhuwng.workers.dev',
      getIdToken: async () => 'token-1',
      fetchImpl: fetch409 as unknown as typeof fetch,
    });
    await expect(conflictClient.submitActivity(submitInput)).rejects.toMatchObject({
      code: 'conflict',
      status: 409,
    });
    expect(recorder.exceptions).toHaveLength(1);
  });

  it('attaches X-Request-Id on luyentap-notification-command and omits it on luyentap-notification-firestore-qa in notificationProducerClient', async () => {
    const commandFetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { operationId: string };
      return new Response(
        JSON.stringify({
          status: 'created',
          operationId: parsed.operationId,
          notificationId: 'notif-1',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const commandResult = await createTrustedNotification(
      {
        producerFamily: 'homework',
        authorityRecordId: 'hw-1',
        recipientId: 'student-1',
        operationKey: 'op-1',
        type: 'info',
        title: 'Homework',
        message: 'Submitted',
      },
      {
        workerOrigin: 'https://luyentap-notification-command.iamhuwng.workers.dev',
        getIdToken: async () => 'token-1',
        fetchImpl: commandFetch as unknown as typeof fetch,
      },
    );
    expect(commandResult).toEqual({ success: true, notificationId: 'notif-1' });
    const commandHeaders = commandFetch.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(commandHeaders['X-Request-Id']).toMatch(/^notif-/u);

    const proxyFetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { operationId: string };
      return new Response(
        JSON.stringify({
          status: 'created',
          operationId: parsed.operationId,
          notificationId: 'notif-2',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const proxyResult = await createTrustedNotification(
      {
        producerFamily: 'homework',
        authorityRecordId: 'hw-1',
        recipientId: 'student-1',
        operationKey: 'op-2',
        type: 'info',
        title: 'Homework',
        message: 'Submitted',
      },
      {
        workerOrigin: 'https://luyentap-notification-firestore-qa.iamhuwng.workers.dev',
        getIdToken: async () => 'token-1',
        fetchImpl: proxyFetch as unknown as typeof fetch,
      },
    );
    expect(proxyResult).toEqual({ success: true, notificationId: 'notif-2' });
    const proxyHeaders = proxyFetch.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(proxyHeaders).not.toHaveProperty('X-Request-Id');
    expect(proxyHeaders).not.toHaveProperty('x-request-id');

    // Sanity check facade methods are bound
    expect(telemetryAdapter.createRequestId).toBe(createTelemetryRequestId);
    expect(telemetryAdapter.shouldAttachRequestIdHeader).toBe(shouldAttachRequestIdHeader);
    expect(telemetryAdapter.withCorrelatedRequestHeaders).toBe(withCorrelatedRequestHeaders);
  });
});
