import { afterEach, describe, expect, it, vi } from 'vitest';
import activeWorker, {
  FirebaseClassActionStorage,
  RetryFamilyGate,
  emitNotificationStructuredLog,
  extractRequestTrace,
  notificationCorrelationId,
  validState,
} from '../notification-release/notification-command-active.mjs';
import { NotificationBridgeObject } from '../notification-release/notification-command-entry.js';

interface RecordedRtdbCall {
  readonly op: 'readValue' | 'readWithEtag' | 'writeIfMatch';
  readonly path: string;
}

function createInMemoryRtdbClient(seed: Record<string, unknown> = {}) {
  const store = new Map<string, { data: unknown; etag: string }>();
  let version = 1;
  for (const [path, data] of Object.entries(seed)) {
    store.set(path, { data: structuredClone(data), etag: `etag-${version++}` });
  }
  const calls: RecordedRtdbCall[] = [];

  const client = {
    async readValue(path: string) {
      calls.push({ op: 'readValue', path });
      const entry = store.get(path);
      return entry ? structuredClone(entry.data) : null;
    },
    async readWithEtag(path: string) {
      calls.push({ op: 'readWithEtag', path });
      const entry = store.get(path);
      return entry
        ? { data: structuredClone(entry.data), etag: entry.etag }
        : { data: null, etag: 'null_etag' };
    },
    async writeIfMatch(path: string, data: unknown, etag: string) {
      calls.push({ op: 'writeIfMatch', path });
      const current = store.get(path);
      const currentEtag = current ? current.etag : 'null_etag';
      if (currentEtag !== etag) return false;
      store.set(path, { data: structuredClone(data), etag: `etag-${version++}` });
      return true;
    },
  };

  return { client, store, calls };
}

describe('notification-command RetryFamilyGate cutover & structured logging', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('recordTerminalFailure accepts structured correlation IDs, rejects malformed IDs, suppresses after 3 failures, and makes 0 reports/errors calls', async () => {
    const { client, store, calls } = createInMemoryRtdbClient();
    const gate = new RetryFamilyGate(client);

    await expect(gate.recordTerminalFailure('class-homework', 'act-bad', '../escape')).rejects.toThrow('notification_issue_path_invalid');
    await expect(gate.recordTerminalFailure('class-homework', 'act-bad', 'bad id with spaces')).rejects.toThrow('notification_issue_path_invalid');
    await expect(gate.recordTerminalFailure('class-homework', 'act-bad', '')).rejects.toThrow('notification_issue_path_invalid');
    await expect(gate.recordTerminalFailure('class-homework', 'act-bad', 'reports/errors/bad-date/issue-1')).rejects.toThrow('notification_issue_path_invalid');

    expect(await gate.isSuppressed('class-homework')).toBe(false);

    await gate.recordTerminalFailure('class-homework', 'act-1', 'notif:class-homework:act-1');
    expect(await gate.isSuppressed('class-homework')).toBe(false);

    // Duplicate actionId is idempotent and does not increment consecutiveFailures
    await gate.recordTerminalFailure('class-homework', 'act-1', 'notif:class-homework:act-1');
    expect((store.get('notification_retry_families/class-homework')?.data as Record<string, unknown>).consecutiveFailures).toBe(1);

    await gate.recordTerminalFailure('class-homework', 'act-2', 'notif:class-homework:act-2');
    expect(await gate.isSuppressed('class-homework')).toBe(false);

    await gate.recordTerminalFailure('class-homework', 'act-3', 'notif:class-homework:act-3');
    expect(await gate.isSuppressed('class-homework')).toBe(true);

    const saved = store.get('notification_retry_families/class-homework')?.data as Record<string, unknown>;
    expect(saved.consecutiveFailures).toBe(3);
    expect(saved.retrySuppressed).toBe(true);
    expect(saved.failedActionIds).toEqual(['act-1', 'act-2', 'act-3']);
    expect(saved.lastIssuePath).toBe('notif:class-homework:act-3');

    const legacyReportCalls = calls.filter((entry) => entry.path.includes('reports/errors'));
    expect(legacyReportCalls).toEqual([]);
  });

  it('validState accepts both legacy reports/errors paths and new structured correlation IDs while rejecting malformed values', () => {
    expect(validState({
      consecutiveFailures: 2,
      retrySuppressed: false,
      failedActionIds: ['a-1', 'a-2'],
      lastFailureAt: 1_770_000_000_000,
      lastIssuePath: 'reports/errors/2026-10-01/issue-1',
    })).toBe(true);

    expect(validState({
      consecutiveFailures: 3,
      retrySuppressed: true,
      failedActionIds: ['a-1', 'a-2', 'a-3'],
      lastFailureAt: 1_770_000_000_000,
      lastIssuePath: 'notif:class-homework:act-3',
    })).toBe(true);

    expect(validState({
      consecutiveFailures: 1,
      retrySuppressed: false,
      lastFailureAt: 1_770_000_000_000,
      lastIssuePath: 'reports/errors/not-a-date/issue-1',
    })).toBe(false);

    expect(validState({
      consecutiveFailures: 1,
      retrySuppressed: false,
      lastFailureAt: 1_770_000_000_000,
      lastIssuePath: 'bad/path/format',
    })).toBe(false);

    expect(validState({
      consecutiveFailures: 1,
      retrySuppressed: false,
      lastFailureAt: 1_770_000_000_000,
      lastIssuePath: 12345,
    })).toBe(false);
  });

  it('recordSuccess recovers both legacy reports/errors rows and structured correlation rows with structured recovery logs and 0 RTDB reports/errors calls', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const legacyFailureAt = 1_770_000_000_000;
    const structuredFailureAt = 1_770_000_010_000;

    const { client, store, calls } = createInMemoryRtdbClient({
      'notification_retry_families/homework-submitted': {
        consecutiveFailures: 2,
        retrySuppressed: false,
        failedActionIds: ['evt-1', 'evt-2'],
        lastFailureAt: legacyFailureAt,
        lastIssuePath: 'reports/errors/2026-10-01/issue-1',
      },
      'notification_retry_families/class-membership': {
        consecutiveFailures: 3,
        retrySuppressed: true,
        failedActionIds: ['act-1', 'act-2', 'act-3'],
        lastFailureAt: structuredFailureAt,
        lastIssuePath: 'notif:class-membership:act-3',
      },
    });
    const gate = new RetryFamilyGate(client);

    // Recovery timestamp earlier than failure does not clear state or emit recovery log
    await gate.recordSuccess('homework-submitted', legacyFailureAt - 100);
    expect(logSpy).not.toHaveBeenCalled();
    expect((store.get('notification_retry_families/homework-submitted')?.data as Record<string, unknown>).lastIssuePath)
      .toBe('reports/errors/2026-10-01/issue-1');

    // Recover legacy row
    const legacyRecoveredAt = legacyFailureAt + 5_000;
    await gate.recordSuccess('homework-submitted', legacyRecoveredAt);
    const recoveredLegacy = store.get('notification_retry_families/homework-submitted')?.data as Record<string, unknown>;
    expect(recoveredLegacy.consecutiveFailures).toBe(0);
    expect(recoveredLegacy.failedActionIds).toEqual([]);
    expect(recoveredLegacy.lastSuccessAt).toBe(legacyRecoveredAt);
    expect(recoveredLegacy.lastIssuePath).toBeUndefined();

    // Recover structured correlation row (even when suppressed)
    const structuredRecoveredAt = structuredFailureAt + 5_000;
    await gate.recordSuccess('class-membership', structuredRecoveredAt);
    const recoveredStructured = store.get('notification_retry_families/class-membership')?.data as Record<string, unknown>;
    expect(recoveredStructured.retrySuppressed).toBe(true);
    expect(recoveredStructured.lastSuccessAt).toBe(structuredRecoveredAt);
    expect(recoveredStructured.lastIssuePath).toBeUndefined();

    expect(logSpy).toHaveBeenCalledTimes(2);
    const firstRecovery = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(firstRecovery).toMatchObject({
      schemaVersion: 1,
      service: 'luyentap-notification-command',
      category: 'notification_recovery',
      family: 'homework-submitted',
      correlationId: 'reports/errors/2026-10-01/issue-1',
      outcome: 'recovered',
      recoveredAt: legacyRecoveredAt,
    });

    const secondRecovery = JSON.parse(String(logSpy.mock.calls[1]?.[0])) as Record<string, unknown>;
    expect(secondRecovery).toMatchObject({
      schemaVersion: 1,
      service: 'luyentap-notification-command',
      category: 'notification_recovery',
      family: 'class-membership',
      correlationId: 'notif:class-membership:act-3',
      outcome: 'recovered',
      recoveredAt: structuredRecoveredAt,
    });

    const legacyReportCalls = calls.filter((entry) => entry.path.includes('reports/errors'));
    expect(legacyReportCalls).toEqual([]);
  });

  it('decoupled reportFailure callers unconditionally emit scrubbed structured failure logs and advance RetryFamilyGate with 0 reports/errors RTDB calls', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client, calls } = createInMemoryRtdbClient();

    const storage = Object.create(FirebaseClassActionStorage.prototype) as {
      admin: typeof client;
      gate: InstanceType<typeof RetryFamilyGate>;
      reportFailure: (intent: Record<string, unknown>, failedRecipientCount: number, reasonCode: string) => Promise<void>;
    };
    storage.admin = client;
    storage.gate = new RetryFamilyGate(client);

    for (const actionId of ['act-101', 'act-102', 'act-103']) {
      await storage.reportFailure(
        {
          actionId,
          kind: 'join-pending',
          classId: 'cls-1',
          actorUid: 'secret-teacher-uid-999',
          studentId: 'secret-student-uid-888',
          teacherId: 'secret-teacher-uid-999',
          occurredAt: 1_770_000_000_000,
        },
        2,
        'inbox_conflict',
      );
    }

    expect(await storage.gate.isSuppressed('class-membership')).toBe(true);
    expect(errorSpy).toHaveBeenCalledTimes(3);

    for (let i = 0; i < 3; i += 1) {
      const rawLine = String(errorSpy.mock.calls[i]?.[0]);
      expect(rawLine).not.toContain('secret-teacher-uid-999');
      expect(rawLine).not.toContain('secret-student-uid-888');
      expect(rawLine).not.toContain('userName');
      expect(rawLine).not.toContain('reports/errors');
      const parsed = JSON.parse(rawLine) as Record<string, unknown>;
      expect(parsed).toMatchObject({
        schemaVersion: 1,
        service: 'luyentap-notification-command',
        category: 'notification_failure',
        family: 'class-membership',
        correlationId: notificationCorrelationId('class-membership', `act-10${i + 1}`),
        action: 'join-pending',
        outcome: 'failed',
        errorCode: 'inbox_conflict',
        details: {
          feature: 'classes',
          kind: 'join-pending',
          failedRecipientCount: 2,
        },
      });
    }

    expect(calls.filter((entry) => entry.path.includes('reports/errors'))).toEqual([]);
  });

  it('emitNotificationStructuredLog extracts sanitized X-Request-Id and cf-ray and strips forbidden PII/token details', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = new Request('https://worker.test/session-notifications/action', {
      headers: {
        'X-Request-Id': 'req-2026.12.16:trace_01',
        'cf-ray': '8f1234567890abcd-SGN',
      },
    });
    expect(extractRequestTrace(req)).toEqual({
      requestId: 'req-2026.12.16:trace_01',
      cfRay: '8f1234567890abcd-SGN',
    });

    const badReq = new Request('https://worker.test/session-notifications/action', {
      headers: {
        'X-Request-Id': 'bad header with spaces <script>',
      },
    });
    expect(extractRequestTrace(badReq).requestId).toBeNull();

    emitNotificationStructuredLog({
      request: req,
      category: 'notification_failure',
      family: 'session-notification',
      correlationId: 'notif:session-notification:evt-1',
      action: 'session_started',
      outcome: 'failed',
      errorCode: 'delivery_failed',
      details: {
        feature: 'sessions',
        failedRecipientCount: 4,
        actorId: 'raw-uid-leak',
        userName: 'Student Name',
        email: 'student@example.com',
        diagnosticUrl: 'https://secret.example/diag',
        authHeader: 'Bearer super-secret-jwt',
        safeNote: 'student@example.com',
      },
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const rawLine = String(errorSpy.mock.calls[0]?.[0]);
    expect(rawLine).not.toContain('raw-uid-leak');
    expect(rawLine).not.toContain('Student Name');
    expect(rawLine).not.toContain('student@example.com');
    expect(rawLine).not.toContain('diagnosticUrl');
    expect(rawLine).not.toContain('super-secret-jwt');

    const parsed = JSON.parse(rawLine) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      schemaVersion: 1,
      service: 'luyentap-notification-command',
      category: 'notification_failure',
      requestId: 'req-2026.12.16:trace_01',
      cfRay: '8f1234567890abcd-SGN',
      family: 'session-notification',
      correlationId: 'notif:session-notification:evt-1',
      details: {
        feature: 'sessions',
        failedRecipientCount: 4,
      },
    });
  });
});

describe('notification-command CORS X-Request-Id contract across active & entry modules', () => {
  it('allows X-Request-Id on OPTIONS preflight for /session-notifications/action and other active routes', async () => {
    const activeRoutes = [
      '/session-notifications/action',
      '/book-notifications/commands',
      '/writing-notifications/actions',
      '/grading-notifications/manual',
    ];
    for (const path of activeRoutes) {
      const response = await activeWorker.fetch(
        new Request(`https://worker.test${path}`, {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://kahut1.web.app',
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'authorization, content-type, x-request-id',
          },
        }),
        {},
      );
      expect(response.status, `${path} preflight status`).toBe(204);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://kahut1.web.app');
      const allowHeaders = response.headers.get('Access-Control-Allow-Headers') ?? '';
      expect(allowHeaders, `${path} ACAH`).toContain('X-Request-Id');
    }
  });

  it('allows X-Request-Id on /course-enrollment-approval OPTIONS preflight and writingDenied responses in notification-command-entry.js', async () => {
    const bridge = new NotificationBridgeObject({} as DurableObjectState, {});

    const approvalPreflight = await bridge.fetch(
      new Request('https://worker.test/course-enrollment-approval', {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://kahut1.web.app',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type, x-request-id',
        },
      }),
    );
    expect(approvalPreflight.status).toBe(204);
    expect(approvalPreflight.headers.get('Access-Control-Allow-Origin')).toBe('https://kahut1.web.app');
    expect(approvalPreflight.headers.get('Access-Control-Allow-Headers')).toContain('X-Request-Id');

    const writingDeniedResponse = await bridge.fetch(
      new Request('https://worker.test/writing-product', {
        method: 'POST',
        headers: {
          Origin: 'https://kahut1.web.app',
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-writing-denied-1',
        },
        body: JSON.stringify({ operation: 'list' }),
      }),
    );
    expect(writingDeniedResponse.status).toBe(403);
    expect(await writingDeniedResponse.json()).toEqual({ status: 'writing_access_denied' });
    expect(writingDeniedResponse.headers.get('Access-Control-Allow-Origin')).toBe('https://kahut1.web.app');
    expect(writingDeniedResponse.headers.get('Access-Control-Allow-Headers')).toContain('X-Request-Id');
  });
});
