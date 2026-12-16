import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportBookNotificationFailure } from '../src/upload-worker/notifications/book-reporting.ts';

describe('reportBookNotificationFailure', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs a scrubbed structured JSON failure record with zero network or RTDB calls', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new Error('fetchImpl must never be called');
    });
    const globalFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('globalThis.fetch must never be called');
    });
    const readDatabaseValue = vi.fn(async () => {
      throw new Error('readDatabaseValue must never be called');
    });

    const secretToken = 'eyJhbGciOiJSUzI1NiJ9.super-secret-actor-token.signature';
    await reportBookNotificationFailure({
      env: {
        FIREBASE_DB_URL: 'https://temp-a1437-default-rtdb.firebaseio.com',
        readDatabaseValue,
      },
      actorId: 'teacher-uid-42',
      token: secretToken,
      fetchImpl,
      report: {
        eventId: 'op-461',
        feature: 'homework',
        action: 'assignHomework',
        route: 'rtdb',
        status: 'failed',
        code: 'notification_delivery_timeout',
        occurredAt: 1_770_000_000_000,
        attemptedAt: 1_770_000_000_500,
        recipientCount: 12,
        delivered: 0,
        failed: 12,
        unknown: 0,
        unattempted: 0,
      },
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(globalFetchSpy).not.toHaveBeenCalled();
    expect(readDatabaseValue).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);

    const rawLine = errorSpy.mock.calls[0]?.[0];
    expect(typeof rawLine).toBe('string');
    expect(rawLine).not.toContain(secretToken);
    expect(rawLine).not.toContain('teacher-uid-42');
    expect(rawLine).not.toContain('actorId');
    expect(rawLine).not.toContain('userName');
    expect(rawLine).not.toContain('diagnosticUrl');
    expect(rawLine).not.toContain('reports/errors');

    const parsed = JSON.parse(String(rawLine)) as Record<string, unknown>;
    expect(parsed).toEqual({
      category: 'notification_failure',
      service: 'book-homework-worker',
      feature: 'homework',
      action: 'assignHomework',
      code: 'notification_delivery_timeout',
      status: 'failed',
      timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u),
    });
    expect(Object.keys(parsed).sort()).toEqual([
      'action',
      'category',
      'code',
      'feature',
      'service',
      'status',
      'timestamp',
    ]);
  });

  it('resolves cleanly for unknown delivery status even when env and token are omitted', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const globalFetchSpy = vi.spyOn(globalThis, 'fetch');

    await reportBookNotificationFailure({
      actorId: 'teacher-uid-99',
      report: {
        eventId: 'op-462',
        feature: 'homework',
        action: 'assignHomework',
        route: 'firestore-do',
        status: 'unknown',
        code: 'book_notification_delivery_unknown',
        occurredAt: 1_770_000_001_000,
        attemptedAt: 1_770_000_001_250,
        recipientCount: 3,
        delivered: 0,
        failed: 0,
        unknown: 3,
        unattempted: 0,
      },
    });

    expect(globalFetchSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(errorSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(parsed.category).toBe('notification_failure');
    expect(parsed.status).toBe('unknown');
    expect(parsed.code).toBe('book_notification_delivery_unknown');
    expect(parsed.actorId).toBeUndefined();
  });
});
