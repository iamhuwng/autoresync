/**
 * Typed Telemetry Adapter — Canonical Action Catalog, Envelope, Sentry Metric Alert
 * Emission, Notification/Error Reporting & Safe X-Request-Id Correlation.
 *
 * Plan v8 Phase 2A:
 * - Zero writes to legacy RTDB `/reports/errors` (all client error/warning telemetry
 *   routes exclusively through `sentryClient.ts` with PII/secret scrubbing).
 * - Strictly <= 30 canonical actions covering all 7 critical journeys.
 * - Fail-closed `X-Request-Id` attachment: explicitly exempts the 4 non-deployable
 *   `luyentap-notification-firestore-qa.iamhuwng.workers.dev` proxy URLs so browser
 *   callers never trigger a CORS preflight failure.
 */

import type { FeatureId } from '../config/featureRegistry';
import {
  captureSentryException,
  captureSentryMessage,
  resolveSentryConfig,
} from './sentryClient';
import {
  isForbiddenTelemetryKey,
  parameterizeRoutePath,
  redactTelemetryString,
} from './telemetryRedaction';

export const MAX_CANONICAL_TELEMETRY_ACTIONS = 30;
export const MAX_TELEMETRY_ATTRIBUTE_KEYS = 10;
export const MAX_TELEMETRY_STRING_LENGTH = 128;

export const CANONICAL_TELEMETRY_ACTIONS = [
  'shell_bootstrap',
  'auth_login',
  'test_launch',
  'answer_save',
  'attempt_submit',
  'result_readback',
  'notification_dispatch',
  'notification_destination_failed',
  'notification_service_error',
  'attempt_submit_retry',
  'result_visibility_blocked',
] as const;

export type CanonicalTelemetryAction = (typeof CANONICAL_TELEMETRY_ACTIONS)[number];

export type TelemetryOutcome =
  | 'requested'
  | 'started'
  | 'success'
  | 'blocked'
  | 'cancelled'
  | 'failure';

export type TelemetryService = 'web-client' | 'worker';

export type TelemetrySurface = 'student' | 'teacher' | 'admin' | 'public' | 'unknown';

export type TelemetryActorRole =
  | 'student'
  | 'teacher'
  | 'admin'
  | 'super_admin'
  | 'guest'
  | 'unknown';

export type AttemptSubmitEngine =
  | 'reading-v2'
  | 'listening-v2'
  | 'book-activity'
  | 'thcs-thpt'
  | 'writing';

export type TelemetryAttributePrimitive = string | number | boolean;

/**
 * Compile-time and runtime per-action allowlisted attribute keys.
 * Every emitted event is additionally capped at `MAX_TELEMETRY_ATTRIBUTE_KEYS` (10),
 * restricted to primitive `string | number | boolean` values, max 128 chars per string,
 * and scrubbed through `telemetryRedaction.ts`.
 */
export const TELEMETRY_ACTION_ATTRIBUTE_ALLOWLIST = {
  shell_bootstrap: ['route', 'coldStart', 'authState', 'mode', 'reason', 'code'],
  auth_login: ['provider', 'method', 'route', 'reason', 'code', 'status'],
  test_launch: ['engine', 'surface', 'route', 'reason', 'code', 'status', 'questionCount'],
  answer_save: ['engine', 'surface', 'retryCount', 'clientRevision', 'code', 'status', 'reason'],
  attempt_submit: [
    'engine',
    'surface',
    'code',
    'status',
    'retryCount',
    'answerCount',
    'reason',
    'operationKind',
    'httpStatus',
    'resultStatus',
  ],
  attempt_submit_retry: ['engine', 'surface', 'retryCount', 'code', 'status', 'reason'],
  result_readback: ['engine', 'surface', 'route', 'resultCount', 'code', 'status', 'reason'],
  result_visibility_blocked: ['engine', 'surface', 'reason', 'code', 'status'],
  notification_dispatch: [
    'eventId',
    'eventAction',
    'route',
    'status',
    'code',
    'recipientCount',
    'delivered',
    'failed',
    'unknown',
    'unattempted',
    'occurredAt',
    'source',
    'operation',
    'destination',
  ],
  notification_destination_failed: ['source', 'destination', 'reason', 'code', 'status'],
  notification_service_error: ['source', 'operation', 'reason', 'code', 'status'],
} as const satisfies Record<CanonicalTelemetryAction, readonly string[]>;

export type TelemetryActionAllowedKey<A extends CanonicalTelemetryAction> =
  (typeof TELEMETRY_ACTION_ATTRIBUTE_ALLOWLIST)[A][number];

export type TelemetryActionAttributes<A extends CanonicalTelemetryAction> = Partial<
  Record<TelemetryActionAllowedKey<A>, TelemetryAttributePrimitive>
>;

export interface TelemetryEventV1<A extends CanonicalTelemetryAction = CanonicalTelemetryAction> {
  readonly eventId: string;
  readonly schemaVersion: 1;
  readonly occurredAt: string;
  readonly environment: string;
  readonly release: string;
  readonly service: TelemetryService;
  readonly surface: TelemetrySurface;
  readonly feature: FeatureId;
  readonly action: A;
  readonly outcome: TelemetryOutcome;
  readonly durationMs?: number;
  readonly requestId: string;
  readonly cfRay?: string;
  readonly actorRole: TelemetryActorRole;
  readonly attributes: TelemetryActionAttributes<A>;
}

export interface BuildTelemetryEventInput<A extends CanonicalTelemetryAction> {
  readonly feature: FeatureId;
  readonly action: A;
  readonly outcome: TelemetryOutcome;
  readonly requestId?: string;
  readonly durationMs?: number;
  readonly cfRay?: string;
  readonly service?: TelemetryService;
  readonly surface?: TelemetrySurface;
  readonly actorRole?: TelemetryActorRole;
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly occurredAtMs?: number;
}

export interface AttemptSubmitStartedInput {
  readonly engine: AttemptSubmitEngine;
  readonly feature: FeatureId;
  readonly requestId?: string;
  readonly surface?: TelemetrySurface;
  readonly actorRole?: TelemetryActorRole;
  readonly attributes?: Readonly<Record<string, TelemetryAttributePrimitive>>;
}

export interface AttemptSubmitSuccessInput {
  readonly engine: AttemptSubmitEngine;
  readonly feature: FeatureId;
  readonly requestId?: string;
  readonly durationMs?: number;
  readonly cfRay?: string;
  readonly surface?: TelemetrySurface;
  readonly actorRole?: TelemetryActorRole;
  readonly attributes?: Readonly<Record<string, TelemetryAttributePrimitive>>;
}

export interface AttemptSubmitFailureInput {
  readonly engine: AttemptSubmitEngine;
  readonly feature: FeatureId;
  readonly requestId?: string;
  readonly error?: unknown;
  readonly code?: string;
  readonly status?: number;
  readonly durationMs?: number;
  readonly cfRay?: string;
  readonly surface?: TelemetrySurface;
  readonly actorRole?: TelemetryActorRole;
  readonly attributes?: Readonly<Record<string, TelemetryAttributePrimitive>>;
}

export interface NotificationFailureTelemetryInput {
  readonly eventId: string;
  readonly feature: FeatureId;
  readonly action: string;
  readonly route: 'rtdb' | 'firestore-do';
  readonly status: 'failed' | 'unknown';
  readonly code: string;
  readonly occurredAt: number;
  readonly attemptedAt: number;
  readonly recipientCount: number;
  readonly delivered: number;
  readonly failed: number;
  readonly unknown: number;
  readonly unattempted: number;
  readonly requestId?: string;
  readonly error?: unknown;
}

export interface RecordTelemetryErrorOptions {
  readonly requestId?: string;
  readonly surface?: TelemetrySurface;
  readonly actorRole?: TelemetryActorRole;
  readonly cfRay?: string;
}

/**
 * Production proxy hostnames that MUST NEVER receive the custom `X-Request-Id`
 * browser header because they are non-deployable and reject it in CORS preflight
 * (`scripts/deploy-live.mjs:29-35`: `VITE_HOMEWORK_NOTIFICATION_URL`,
 * `VITE_WRITING_NOTIFICATION_URL`, `VITE_HOMEWORK_RESULT_AUTHORITY_URL`,
 * `VITE_COURSE_ENROLLMENT_APPROVAL_URL`).
 */
export const REQUEST_ID_EXEMPT_HOSTNAMES: ReadonlySet<string> = new Set([
  'luyentap-notification-firestore-qa.iamhuwng.workers.dev',
]);

const CORRELATED_WORKER_PREFIXES: readonly string[] = [
  'r2-backup-worker',
  'r2-upload-signer',
  'luyentap-book-pdf-prod',
  'luyentap-book-pdf-spare',
  'luyentap-notification-command',
  'luyentap-qualification-upload-signer',
  'luyentap-result-handles',
];

const ROUTE_LIKE_ATTRIBUTE_KEYS: ReadonlySet<string> = new Set([
  'route',
  'page',
  'url',
  'path',
]);

const ACTION_ALLOWLIST_SETS: ReadonlyMap<CanonicalTelemetryAction, ReadonlySet<string>> = new Map(
  CANONICAL_TELEMETRY_ACTIONS.map((action) => [
    action,
    new Set<string>(TELEMETRY_ACTION_ATTRIBUTE_ALLOWLIST[action]),
  ]),
);

const MAX_ACTIVE_ATTEMPTS = 64;
const activeAttemptStarts = new Map<string, { readonly startedAtMs: number; readonly engine: AttemptSubmitEngine }>();

const SAFE_PREFIX_RE = /[^A-Za-z0-9_-]/gu;
const SAFE_HEADER_VALUE_RE = /[^A-Za-z0-9_.:-]/gu;

function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Generates a clean URL/header-safe request correlation identifier.
 */
export function createTelemetryRequestId(prefix?: string): string {
  const uuid = generateUuidV4();
  if (!prefix) {
    return uuid;
  }
  const cleanPrefix = prefix.trim().replace(SAFE_PREFIX_RE, '').slice(0, 24);
  return cleanPrefix ? `${cleanPrefix}-${uuid}`.slice(0, 64) : uuid;
}

function sanitizeRequestId(rawRequestId?: string, fallbackPrefix?: string): string {
  if (typeof rawRequestId === 'string') {
    const cleaned = rawRequestId.trim().replace(SAFE_HEADER_VALUE_RE, '').slice(0, 128);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  return createTelemetryRequestId(fallbackPrefix);
}

/**
 * Determines whether browser callers may safely attach `X-Request-Id` to `targetUrl`.
 *
 * - Explicitly returns `false` for `luyentap-notification-firestore-qa.iamhuwng.workers.dev`
 *   (all 4 non-deployable production proxy URLs).
 * - Returns `true` for allowlisted core Workers (`r2-backup-worker`, `r2-upload-signer`,
 *   `luyentap-book-pdf-prod`, `luyentap-notification-command`,
 *   `luyentap-qualification-upload-signer`) and `localhost` / `127.0.0.1` dev Workers.
 * - Fails closed (`false`) for malformed or non-allowlisted origins.
 */
export function shouldAttachRequestIdHeader(targetUrl: string): boolean {
  if (typeof targetUrl !== 'string' || !targetUrl.trim()) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(targetUrl.trim());
  } catch {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (REQUEST_ID_EXEMPT_HOSTNAMES.has(hostname)) {
    return false;
  }

  if (
    (parsed.protocol === 'http:' || parsed.protocol === 'https:')
    && (hostname === 'localhost' || hostname === '127.0.0.1')
  ) {
    return true;
  }

  if (parsed.protocol !== 'https:' || !hostname.endsWith('.workers.dev')) {
    return false;
  }

  const workerName = hostname.split('.')[0] ?? '';
  return CORRELATED_WORKER_PREFIXES.some(
    (prefix) => workerName === prefix || workerName.startsWith(`${prefix}-`),
  );
}

function normalizeHeadersToRecord(baseHeaders?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  if (!baseHeaders) {
    return result;
  }
  if (baseHeaders instanceof Headers) {
    baseHeaders.forEach((value, key) => {
      result[key] = value;
    });
    return result;
  }
  if (Array.isArray(baseHeaders)) {
    for (const [key, value] of baseHeaders) {
      result[key] = value;
    }
    return result;
  }
  for (const [key, value] of Object.entries(baseHeaders)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Returns a fresh headers record with `'X-Request-Id'` attached ONLY when
 * `shouldAttachRequestIdHeader(targetUrl)` is `true`. Strips any existing
 * `X-Request-Id` header when targeting exempt proxy origins.
 */
export function withCorrelatedRequestHeaders(
  targetUrl: string,
  baseHeaders: HeadersInit = {},
  requestId?: string,
): Record<string, string> {
  const headers = normalizeHeadersToRecord(baseHeaders);
  if (!shouldAttachRequestIdHeader(targetUrl)) {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'x-request-id') {
        delete headers[key];
      }
    }
    return headers;
  }

  headers['X-Request-Id'] = sanitizeRequestId(requestId);
  return headers;
}

function isErrorLike(value: unknown): value is Error {
  if (value instanceof Error) {
    return true;
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const candidate = value as { name?: unknown; message?: unknown; stack?: unknown };
    return (
      typeof candidate.message === 'string'
      && (typeof candidate.name === 'string' || typeof candidate.stack === 'string')
    );
  }
  return false;
}

function clampNonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.min(Math.floor(value), 1_000_000_000_000);
}

function sanitizeDurationMs(durationMs: unknown): number | undefined {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return undefined;
  }
  return Math.round(durationMs);
}

function sanitizeCodeToken(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const scrubbed = redactTelemetryString(raw.trim(), { maxLength: MAX_TELEMETRY_STRING_LENGTH });
  const cleaned = scrubbed.replace(/[^A-Za-z0-9_.:-]/gu, '_').slice(0, MAX_TELEMETRY_STRING_LENGTH);
  return cleaned.length > 0 ? cleaned : undefined;
}

function resolveRuntimeMetadata(): { readonly environment: string; readonly release: string } {
  const config = resolveSentryConfig();
  return {
    environment: config.environment || 'unknown',
    release: config.release || 'unversioned',
  };
}

function resolveSurfaceFromLocation(): TelemetrySurface {
  if (typeof window === 'undefined' || !window.location?.pathname) {
    return 'unknown';
  }
  const pathname = window.location.pathname.toLowerCase();
  if (pathname.startsWith('/admin')) return 'admin';
  if (pathname.startsWith('/teacher') || pathname === '/lobby' || pathname.startsWith('/create-test')) {
    return 'teacher';
  }
  if (pathname.startsWith('/student') || pathname.startsWith('/result')) {
    return 'student';
  }
  if (pathname === '/' || pathname.startsWith('/login') || pathname.startsWith('/guest')) {
    return 'public';
  }
  return 'unknown';
}

/**
 * Runtime enforcement of the per-action attribute allowlist, 10-key cap,
 * primitive-only constraint, 128-char string limit, and PII/secret scrubbing.
 */
export function scrubTelemetryAttributes<A extends CanonicalTelemetryAction>(
  action: A,
  rawAttributes?: Readonly<Record<string, unknown>> | null,
): TelemetryActionAttributes<A> {
  if (!rawAttributes || typeof rawAttributes !== 'object' || Array.isArray(rawAttributes)) {
    return {};
  }

  const allowlist = ACTION_ALLOWLIST_SETS.get(action);
  if (!allowlist) {
    return {};
  }
  const scrubbed: Record<string, TelemetryAttributePrimitive> = {};
  let kept = 0;

  for (const [key, value] of Object.entries(rawAttributes)) {
    if (kept >= MAX_TELEMETRY_ATTRIBUTE_KEYS) {
      break;
    }
    if (!allowlist.has(key) || isForbiddenTelemetryKey(key)) {
      continue;
    }
    if (typeof value === 'boolean') {
      scrubbed[key] = value;
      kept += 1;
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) {
        scrubbed[key] = value;
        kept += 1;
      }
    } else if (typeof value === 'string') {
      const cleaned = ROUTE_LIKE_ATTRIBUTE_KEYS.has(key) && value.startsWith('/')
        ? parameterizeRoutePath(value, MAX_TELEMETRY_STRING_LENGTH)
        : redactTelemetryString(value, { maxLength: MAX_TELEMETRY_STRING_LENGTH });
      scrubbed[key] = cleaned;
      kept += 1;
    }
  }

  return scrubbed as TelemetryActionAttributes<A>;
}

/**
 * Constructs a validated, redacted `TelemetryEventV1` envelope.
 */
export function buildTelemetryEventV1<A extends CanonicalTelemetryAction>(
  input: BuildTelemetryEventInput<A>,
): TelemetryEventV1<A> {
  const { environment, release } = resolveRuntimeMetadata();
  const occurredAtMs =
    typeof input.occurredAtMs === 'number' && Number.isFinite(input.occurredAtMs)
      ? input.occurredAtMs
      : Date.now();
  const durationMs = sanitizeDurationMs(input.durationMs);
  const cfRay =
    typeof input.cfRay === 'string' && input.cfRay.trim().length > 0
      ? sanitizeRequestId(input.cfRay)
      : undefined;

  return {
    eventId: createTelemetryRequestId('evt'),
    schemaVersion: 1,
    occurredAt: new Date(occurredAtMs).toISOString(),
    environment,
    release,
    service: input.service ?? 'web-client',
    surface: input.surface ?? resolveSurfaceFromLocation(),
    feature: input.feature,
    action: input.action,
    outcome: input.outcome,
    ...(durationMs !== undefined ? { durationMs } : {}),
    requestId: sanitizeRequestId(input.requestId),
    ...(cfRay ? { cfRay } : {}),
    actorRole: input.actorRole ?? 'unknown',
    attributes: scrubTelemetryAttributes(input.action, input.attributes),
  };
}

function trackAttemptStart(requestId: string, engine: AttemptSubmitEngine): void {
  if (activeAttemptStarts.size >= MAX_ACTIVE_ATTEMPTS) {
    const oldestKey = activeAttemptStarts.keys().next().value;
    if (oldestKey !== undefined) {
      activeAttemptStarts.delete(oldestKey);
    }
  }
  activeAttemptStarts.set(requestId, { startedAtMs: Date.now(), engine });
}

function consumeAttemptDurationMs(requestId: string, explicitDurationMs?: number): number | undefined {
  const tracked = activeAttemptStarts.get(requestId);
  if (tracked) {
    activeAttemptStarts.delete(requestId);
  }
  const explicit = sanitizeDurationMs(explicitDurationMs);
  if (explicit !== undefined) {
    return explicit;
  }
  if (!tracked) {
    return undefined;
  }
  return Math.max(0, Date.now() - tracked.startedAtMs);
}

/**
 * Pairs the start of a student attempt submit with its correlation `requestId`.
 */
export function recordAttemptSubmitStarted(
  input: AttemptSubmitStartedInput,
): TelemetryEventV1<'attempt_submit'> {
  const requestId = sanitizeRequestId(input.requestId, input.engine);
  trackAttemptStart(requestId, input.engine);
  return buildTelemetryEventV1({
    feature: input.feature,
    action: 'attempt_submit',
    outcome: 'started',
    requestId,
    surface: input.surface,
    actorRole: input.actorRole,
    attributes: {
      ...input.attributes,
      engine: input.engine,
    },
  });
}

/**
 * Closes a paired student attempt submit on success and computes duration.
 */
export function recordAttemptSubmitSuccess(
  input: AttemptSubmitSuccessInput,
): TelemetryEventV1<'attempt_submit'> {
  const requestId = sanitizeRequestId(input.requestId, input.engine);
  const durationMs = consumeAttemptDurationMs(requestId, input.durationMs);
  return buildTelemetryEventV1({
    feature: input.feature,
    action: 'attempt_submit',
    outcome: 'success',
    requestId,
    durationMs,
    cfRay: input.cfRay,
    surface: input.surface,
    actorRole: input.actorRole,
    attributes: {
      ...input.attributes,
      engine: input.engine,
    },
  });
}

/**
 * Emits a Sentry Metric Alert-compatible `attempt_submit` failure event.
 *
 * Exact Sentry Metric Alert contract (Phase 3A):
 * - Tags: `{ action: 'attempt_submit', outcome: 'failure', engine }`
 * - Error-like failures -> `captureSentryException(error, { tags, extra })`
 * - Non-Error failures -> `captureSentryMessage('attempt_submit_failure', { level: 'error', tags, extra })`
 */
export function recordAttemptSubmitFailure(
  input: AttemptSubmitFailureInput,
): TelemetryEventV1<'attempt_submit'> {
  const requestId = sanitizeRequestId(input.requestId, input.engine);
  const durationMs = consumeAttemptDurationMs(requestId, input.durationMs);
  const safeCode = sanitizeCodeToken(input.code);
  const safeStatus =
    typeof input.status === 'number' && Number.isFinite(input.status)
      ? Math.trunc(input.status)
      : undefined;

  const scrubbedAttributes = scrubTelemetryAttributes('attempt_submit', {
    ...input.attributes,
    engine: input.engine,
    ...(safeCode !== undefined ? { code: safeCode } : {}),
    ...(safeStatus !== undefined ? { status: safeStatus } : {}),
  });

  const event = buildTelemetryEventV1({
    feature: input.feature,
    action: 'attempt_submit',
    outcome: 'failure',
    requestId,
    durationMs,
    cfRay: input.cfRay,
    surface: input.surface,
    actorRole: input.actorRole,
    attributes: scrubbedAttributes,
  });

  const tags: Record<string, string> = {
    action: 'attempt_submit',
    outcome: 'failure',
    engine: input.engine,
  };

  const extra: Record<string, TelemetryAttributePrimitive> = {
    ...scrubbedAttributes,
    feature: input.feature,
    requestId,
    ...(safeCode !== undefined ? { code: safeCode } : {}),
    ...(safeStatus !== undefined ? { status: safeStatus } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
  };

  try {
    if (isErrorLike(input.error)) {
      captureSentryException(input.error, { tags, extra });
    } else {
      captureSentryMessage('attempt_submit_failure', {
        level: 'error',
        tags,
        extra,
      });
    }
  } catch {
    // Telemetry emission must never disrupt student submission error handling.
  }

  return event;
}

/**
 * Routes notification delivery failures exclusively to Sentry (warning level)
 * with scrubbed allowlisted attributes — zero writes to RTDB `/reports/errors`.
 */
export function recordNotificationFailure(
  input: NotificationFailureTelemetryInput,
): TelemetryEventV1<'notification_dispatch'> {
  const requestId = sanitizeRequestId(input.requestId, 'notif');
  const safeCode = sanitizeCodeToken(input.code) ?? 'notification_delivery_failed';
  const safeEventAction = sanitizeCodeToken(input.action) ?? 'notification_delivery_failed';

  const scrubbedAttributes = scrubTelemetryAttributes('notification_dispatch', {
    eventId: String(input.eventId || ''),
    eventAction: safeEventAction,
    status: input.status === 'unknown' ? 'unknown' : 'failed',
    code: safeCode,
    recipientCount: clampNonNegativeInt(input.recipientCount),
    delivered: clampNonNegativeInt(input.delivered),
    failed: clampNonNegativeInt(input.failed),
    unknown: clampNonNegativeInt(input.unknown),
    unattempted: clampNonNegativeInt(input.unattempted),
    occurredAt: clampNonNegativeInt(input.occurredAt),
  });

  const event = buildTelemetryEventV1({
    feature: input.feature,
    action: 'notification_dispatch',
    outcome: 'failure',
    requestId,
    attributes: scrubbedAttributes,
  });

  const tags: Record<string, string> = {
    action: 'notification_dispatch',
    outcome: 'failure',
    route: input.route,
    feature: input.feature,
  };

  const extra: Record<string, TelemetryAttributePrimitive> = {
    ...scrubbedAttributes,
    requestId,
  };

  try {
    if (isErrorLike(input.error)) {
      captureSentryException(input.error, {
        level: 'warning',
        tags,
        extra,
      });
    } else {
      captureSentryMessage(`notification_failure:${input.feature}:${safeCode}`, {
        level: 'warning',
        tags,
        extra,
      });
    }
  } catch {
    // Telemetry emission must never reverse product commit outcomes.
  }

  return event;
}

/**
 * Routes non-fatal scrubbed client errors exclusively to Sentry — zero writes to `/reports/errors`.
 */
export function recordTelemetryError<A extends CanonicalTelemetryAction>(
  action: A,
  feature: FeatureId,
  error: unknown,
  attributes?: Readonly<Record<string, TelemetryAttributePrimitive>>,
  options?: RecordTelemetryErrorOptions,
): TelemetryEventV1<A> {
  const requestId = sanitizeRequestId(options?.requestId);
  const scrubbedAttributes = scrubTelemetryAttributes(action, attributes);
  const event = buildTelemetryEventV1({
    feature,
    action,
    outcome: 'failure',
    requestId,
    cfRay: options?.cfRay,
    surface: options?.surface,
    actorRole: options?.actorRole,
    attributes: scrubbedAttributes,
  });

  const normalizedError = isErrorLike(error)
    ? error
    : new Error(redactTelemetryString(String(error ?? 'Unknown error'), { maxLength: 500 }));

  const tags: Record<string, string> = {
    action,
    outcome: 'failure',
    feature,
  };

  const extra: Record<string, TelemetryAttributePrimitive> = {
    ...scrubbedAttributes,
    requestId,
  };

  try {
    captureSentryException(normalizedError, { tags, extra });
  } catch {
    // Telemetry emission must never disrupt caller control flow.
  }

  return event;
}

/**
 * Reset in-memory correlation state between unit tests.
 */
export function __resetTelemetryAdapterForTests(): void {
  activeAttemptStarts.clear();
}

export const telemetryAdapter = {
  createRequestId: createTelemetryRequestId,
  shouldAttachRequestIdHeader,
  withCorrelatedRequestHeaders,
  scrubAttributes: scrubTelemetryAttributes,
  buildEvent: buildTelemetryEventV1,
  recordAttemptSubmitStarted,
  recordAttemptSubmitSuccess,
  recordAttemptSubmitFailure,
  recordNotificationFailure,
  recordTelemetryError,
} as const;
