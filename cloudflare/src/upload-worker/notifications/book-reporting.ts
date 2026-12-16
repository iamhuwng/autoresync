import type { NotificationFailureReport } from '../../../../src/services/reportingService.ts';
import type { RepositoryEnv } from '../listening-authoring/rtdb.ts';

/** Emits a scrubbed structured JSON log for notification delivery failures without writing to RTDB. */
export const reportBookNotificationFailure = async (input: {
  readonly env?: RepositoryEnv;
  readonly actorId?: string;
  readonly token?: string;
  readonly report: NotificationFailureReport;
  readonly fetchImpl?: typeof fetch;
}): Promise<void> => {
  const { report } = input;
  // Raw actorId is intentionally omitted from Worker logs until Phase 2A adds server-salted HMAC actorHash.
  console.error(JSON.stringify({
    category: 'notification_failure',
    service: 'book-homework-worker',
    feature: report.feature,
    action: report.action,
    code: report.code,
    status: report.status,
    timestamp: new Date().toISOString(),
  }));
};
