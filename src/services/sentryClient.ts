/**
 * Client Sentry SDK Wrapper — Pre-Auth Boot, Environment Gating, Kill Switch & PII Redaction
 *
 * Dynamically imports `@sentry/react` ONLY when Sentry is explicitly enabled in `production`
 * or `spare` builds with a valid HTTPS DSN, keeping the root bundle lean and ensuring zero
 * SDK weight or network traffic in test, local dev, acceptance, or zalo-spare builds.
 */

import type {
  Breadcrumb,
  BrowserOptions,
  CaptureContext,
  ErrorEvent,
  SeverityLevel,
} from '@sentry/react';
import { acceptanceFirebaseBoundary } from './acceptanceFirebaseBoundary.mjs';
import {
  isForbiddenTelemetryKey,
  parameterizeRoutePath,
  redactBreadcrumbTarget,
  redactTelemetryObject,
  redactTelemetryString,
} from './telemetryRedaction';

export type SentryTelemetryMode = 'full' | 'errors-only' | 'off';
export type SentryReactErrorKind = 'uncaught' | 'caught' | 'recoverable';

export interface SentryEnvInput {
  readonly MODE?: string;
  readonly DEV?: boolean | string;
  readonly PROD?: boolean | string;
  readonly VITE_SENTRY_DSN?: string;
  readonly VITE_APP_ENV?: string;
  readonly VITE_RELEASE_SHA?: string;
  readonly [key: string]: unknown;
}

export interface ResolvedSentryConfig {
  readonly enabled: boolean;
  readonly dsn: string | null;
  readonly environment: string;
  readonly release?: string;
  readonly disabledReason?:
    | 'acceptance-boundary'
    | 'disabled-mode'
    | 'local-dev'
    | 'unsupported-mode'
    | 'missing-or-invalid-dsn'
    | 'init-failed';
}

export type SentryInitOptions = BrowserOptions & {
  sendDefaultPii?: boolean;
};

export interface SentrySdkLike {
  init(options: SentryInitOptions): unknown;
  captureException(exception: unknown, hint?: CaptureContext): string;
  captureMessage(message: string, captureContext?: CaptureContext | SeverityLevel): string;
  setUser(user: { id?: string } | null): void;
  setTag(key: string, value: string | number | boolean | null | undefined): void;
  browserTracingIntegration?: () => { name: string };
}

export interface SentryReactErrorFallbackInfo {
  readonly componentStack?: string | null;
  readonly reactErrorKind: SentryReactErrorKind;
}

export interface SentryReactErrorHandlerOptions {
  readonly onFallbackError?: (error: Error, info: SentryReactErrorFallbackInfo) => void;
}

export type SentrySdkLoader = () => Promise<SentrySdkLike>;

export interface InitSentryOptions {
  readonly env?: SentryEnvInput;
  readonly loadSdk?: SentrySdkLoader;
}

export interface SentryCaptureExceptionOptions {
  readonly componentStack?: string | null;
  readonly reactErrorKind?: SentryReactErrorKind;
  readonly tags?: Record<string, string | number | boolean>;
  readonly extra?: Record<string, unknown>;
  readonly level?: SeverityLevel;
}

export interface SentryCaptureMessageOptions {
  readonly level?: SeverityLevel;
  readonly tags?: Record<string, string | number | boolean>;
  readonly extra?: Record<string, unknown>;
}

export type SentryEventLike = ErrorEvent;
export type SentryBreadcrumbLike = Breadcrumb;

interface BufferedExceptionCapture {
  readonly kind: 'exception';
  readonly error: unknown;
  readonly options?: SentryCaptureExceptionOptions;
}

interface BufferedMessageCapture {
  readonly kind: 'message';
  readonly message: string;
  readonly options?: SentryCaptureMessageOptions;
}

type BufferedCapture = BufferedExceptionCapture | BufferedMessageCapture;

interface UserContextState {
  uid: string | null;
  role: string | null;
  knownNames: string[];
}

const MAX_EARLY_BUFFER_SIZE = 20;
const FULL_MODE_TRACES_SAMPLE_RATE = 0.05;
const MAX_COMPONENT_STACK_LENGTH = 8000;
const EXTRA_FORBIDDEN_SENTRY_KEYS: ReadonlySet<string> = new Set([
  'headers',
  'cookies',
  'cookie',
  'query_string',
  'querystring',
  'ip_address',
  'ipaddress',
  'body',
]);

let currentMode: SentryTelemetryMode = 'errors-only';
let activeConfig: ResolvedSentryConfig | null = null;
let sentrySdk: SentrySdkLike | null = null;
let initPromise: Promise<boolean> | null = null;
let isInitialized = false;
let earlyCaptureBuffer: BufferedCapture[] = [];
let detachEarlyWindowListeners: (() => void) | null = null;
const unavailableListeners = new Set<() => void>();
let userContext: UserContextState = {
  uid: null,
  role: null,
  knownNames: [],
};

function readImportMetaEnv(): SentryEnvInput {
  // Access import.meta.env properties directly (never alias `const meta = import.meta`)
  // so Vite statically replaces every key in production builds instead of emitting raw `import.meta.env`.
  return {
    MODE: import.meta.env.MODE,
    DEV: import.meta.env.DEV,
    PROD: import.meta.env.PROD,
    VITE_SENTRY_DSN: import.meta.env.VITE_SENTRY_DSN,
    VITE_APP_ENV: import.meta.env.VITE_APP_ENV,
    VITE_RELEASE_SHA: import.meta.env.VITE_RELEASE_SHA,
  };
}

function isValidHttpsDsn(rawDsn: unknown): rawDsn is string {
  if (typeof rawDsn !== 'string') {
    return false;
  }
  const trimmed = rawDsn.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function normalizeKnownNames(names?: ReadonlyArray<string | null | undefined>): string[] {
  if (!names || names.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of names) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (trimmed.length < 2) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push(trimmed);
    }
  }
  return normalized;
}

function isDisallowedSentryKey(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  return isForbiddenTelemetryKey(normalized) || EXTRA_FORBIDDEN_SENTRY_KEYS.has(normalized);
}

function scrubRecordForSentry(
  input: Record<string, unknown> | null | undefined,
  knownNames: ReadonlyArray<string | null | undefined>,
  maxLength = 1000,
): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }

  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || isDisallowedSentryKey(key)) {
      continue;
    }
    if (
      typeof value === 'string'
      && (key === 'url' || key === 'from' || key === 'to' || key === 'page' || key === 'route')
    ) {
      filtered[key] = parameterizeRoutePath(value, 300);
    } else if (typeof value === 'string' && key === 'componentStack') {
      filtered[key] = redactTelemetryString(value, {
        knownNames,
        maxLength: MAX_COMPONENT_STACK_LENGTH,
      });
    } else {
      filtered[key] = value;
    }
  }

  const scrubbed = redactTelemetryObject(filtered, { knownNames, maxLength });

  // Restore full scrubbed componentStack length if redactTelemetryObject capped it at maxLength
  if (typeof filtered.componentStack === 'string') {
    scrubbed.componentStack = filtered.componentStack;
  }

  return scrubbed;
}

/**
 * Pure environment gate determining whether Sentry is permitted to initialize.
 * Hard-disabled in test, local dev, zalo-spare, acceptance, or without a valid HTTPS DSN.
 */
export function resolveSentryConfig(env: SentryEnvInput = readImportMetaEnv()): ResolvedSentryConfig {
  const mode = typeof env.MODE === 'string' ? env.MODE.trim() : '';
  const isDev = env.DEV === true || env.DEV === 'true';

  let acceptanceActive = false;
  try {
    acceptanceActive = acceptanceFirebaseBoundary(env) !== null;
  } catch {
    acceptanceActive = true;
  }

  if (acceptanceActive || mode === 'acceptance') {
    return {
      enabled: false,
      dsn: null,
      environment: mode || 'acceptance',
      disabledReason: 'acceptance-boundary',
    };
  }

  if (mode === 'test' || mode === 'zalo-spare') {
    return {
      enabled: false,
      dsn: null,
      environment: mode,
      disabledReason: 'disabled-mode',
    };
  }

  if (isDev && mode !== 'spare') {
    return {
      enabled: false,
      dsn: null,
      environment: mode || 'development',
      disabledReason: 'local-dev',
    };
  }

  if (mode !== 'production' && mode !== 'spare') {
    return {
      enabled: false,
      dsn: null,
      environment: mode || 'unknown',
      disabledReason: 'unsupported-mode',
    };
  }

  if (!isValidHttpsDsn(env.VITE_SENTRY_DSN)) {
    return {
      enabled: false,
      dsn: null,
      environment: (typeof env.VITE_APP_ENV === 'string' && env.VITE_APP_ENV.trim()) || mode,
      disabledReason: 'missing-or-invalid-dsn',
    };
  }

  const resolvedEnv =
    (typeof env.VITE_APP_ENV === 'string' && env.VITE_APP_ENV.trim())
    || (mode === 'spare' ? 'spare' : 'production');
  const release =
    typeof env.VITE_RELEASE_SHA === 'string' && env.VITE_RELEASE_SHA.trim().length > 0
      ? env.VITE_RELEASE_SHA.trim()
      : undefined;

  return {
    enabled: true,
    dsn: env.VITE_SENTRY_DSN.trim(),
    environment: resolvedEnv,
    ...(release ? { release } : {}),
  };
}

/**
 * Scrub a single Sentry breadcrumb to remove emails, tokens, query strings,
 * raw DOM text, headers/cookies, forbidden keys, dynamic route IDs, and known names.
 */
export function scrubSentryBreadcrumb(
  breadcrumb: SentryBreadcrumbLike,
  knownNames: ReadonlyArray<string | null | undefined> = userContext.knownNames,
): SentryBreadcrumbLike {
  const scrubbed: SentryBreadcrumbLike = { ...breadcrumb };
  const category = typeof breadcrumb.category === 'string' ? breadcrumb.category.toLowerCase() : '';
  const type = typeof breadcrumb.type === 'string' ? breadcrumb.type.toLowerCase() : '';

  if (typeof breadcrumb.message === 'string') {
    if (type === 'navigation' || category === 'navigation') {
      scrubbed.message = redactBreadcrumbTarget('navigation', breadcrumb.message);
    } else if (type === 'ui' || category.startsWith('ui.')) {
      const uiKind = category.includes('submit') ? 'submit' : 'click';
      const cleaned = redactBreadcrumbTarget(uiKind, breadcrumb.message);
      scrubbed.message = redactTelemetryString(cleaned, { knownNames, maxLength: 120 });
    } else {
      scrubbed.message = redactTelemetryString(breadcrumb.message, {
        knownNames,
        maxLength: 500,
      });
    }
  }

  if (breadcrumb.data && typeof breadcrumb.data === 'object') {
    scrubbed.data = scrubRecordForSentry(
      breadcrumb.data as Record<string, unknown>,
      knownNames,
      500,
    );
  }

  return scrubbed;
}

/**
 * Scrub a Sentry ErrorEvent before transmission:
 * - Strips user.email, user.username, user.ip_address (retaining only opaque user.id if present)
 * - Strips request.query_string, request.headers, request.cookies and parameterizes request.url
 * - Scrubs message, logentry, exception.values[*].value, tags, extra, contexts, and breadcrumbs
 */
export function scrubSentryEvent(
  event: SentryEventLike,
  knownNames: ReadonlyArray<string | null | undefined> = userContext.knownNames,
): SentryEventLike {
  const scrubbed: SentryEventLike = { ...event };

  if (event.user && typeof event.user === 'object') {
    const rawId = typeof event.user.id === 'string' ? event.user.id.trim() : '';
    const safeId = rawId
      ? redactTelemetryString(rawId, { knownNames, maxLength: 128 })
      : '';
    if (safeId && safeId !== 'guest') {
      scrubbed.user = { id: safeId };
    } else {
      delete scrubbed.user;
    }
  }

  if (event.request && typeof event.request === 'object') {
    const nextRequest: NonNullable<SentryEventLike['request']> = {};
    if (typeof event.request.method === 'string') {
      nextRequest.method = event.request.method;
    }
    if (typeof event.request.url === 'string' && event.request.url.trim()) {
      nextRequest.url = parameterizeRoutePath(event.request.url, 300);
    }
    if (event.request.data !== undefined) {
      if (typeof event.request.data === 'string') {
        nextRequest.data = redactTelemetryString(event.request.data, {
          knownNames,
          maxLength: 500,
        });
      } else if (event.request.data && typeof event.request.data === 'object') {
        nextRequest.data = scrubRecordForSentry(
          event.request.data as Record<string, unknown>,
          knownNames,
          500,
        );
      }
    }
    scrubbed.request = nextRequest;
  }

  if (typeof event.message === 'string') {
    scrubbed.message = redactTelemetryString(event.message, {
      knownNames,
      maxLength: 1000,
    });
  }

  if (event.logentry && typeof event.logentry === 'object') {
    scrubbed.logentry = {
      ...event.logentry,
      ...(typeof event.logentry.message === 'string'
        ? {
            message: redactTelemetryString(event.logentry.message, {
              knownNames,
              maxLength: 1000,
            }),
          }
        : {}),
      ...(Array.isArray(event.logentry.params)
        ? {
            params: event.logentry.params.map((param) =>
              typeof param === 'string'
                ? redactTelemetryString(param, { knownNames, maxLength: 500 })
                : param,
            ),
          }
        : {}),
    };
  }

  if (typeof event.transaction === 'string' && event.transaction.trim()) {
    scrubbed.transaction = parameterizeRoutePath(event.transaction, 300);
  }

  if (event.exception && Array.isArray(event.exception.values)) {
    scrubbed.exception = {
      ...event.exception,
      values: event.exception.values.map((ex) => {
        const nextEx = { ...ex };
        if (typeof nextEx.value === 'string') {
          nextEx.value = redactTelemetryString(nextEx.value, {
            knownNames,
            maxLength: 1000,
          });
        }
        if (nextEx.stacktrace && Array.isArray(nextEx.stacktrace.frames)) {
          nextEx.stacktrace = {
            ...nextEx.stacktrace,
            frames: nextEx.stacktrace.frames.map((frame) => ({
              ...frame,
              ...(typeof frame.filename === 'string'
                ? { filename: redactTelemetryString(frame.filename, { maxLength: 500 }) }
                : {}),
              ...(typeof frame.abs_path === 'string'
                ? { abs_path: redactTelemetryString(frame.abs_path, { maxLength: 500 }) }
                : {}),
            })),
          };
        }
        return nextEx;
      }),
    };
  }

  if (event.tags && typeof event.tags === 'object') {
    const safeTags: NonNullable<SentryEventLike['tags']> = {};
    for (const [key, value] of Object.entries(event.tags)) {
      if (value === undefined || isDisallowedSentryKey(key)) {
        continue;
      }
      if (typeof value === 'string') {
        safeTags[key] =
          key === 'url' || key === 'page' || key === 'route'
            ? parameterizeRoutePath(value, 200)
            : redactTelemetryString(value, { knownNames, maxLength: 200 });
      } else {
        safeTags[key] = value;
      }
    }
    scrubbed.tags = safeTags;
  }

  if (event.extra && typeof event.extra === 'object') {
    scrubbed.extra = scrubRecordForSentry(
      event.extra as Record<string, unknown>,
      knownNames,
      1000,
    );
  }

  if (event.contexts && typeof event.contexts === 'object') {
    const safeContexts: NonNullable<SentryEventLike['contexts']> = {};
    for (const [contextKey, contextValue] of Object.entries(event.contexts)) {
      if (isDisallowedSentryKey(contextKey) || !contextValue || typeof contextValue !== 'object') {
        continue;
      }
      safeContexts[contextKey] = scrubRecordForSentry(
        contextValue as Record<string, unknown>,
        knownNames,
        1000,
      );
    }
    scrubbed.contexts = safeContexts;
  }

  if (Array.isArray(event.breadcrumbs)) {
    scrubbed.breadcrumbs = event.breadcrumbs.map((crumb) =>
      scrubSentryBreadcrumb(crumb, knownNames),
    );
  }

  return scrubbed;
}

function applyUserContextToSdk(sdk: SentrySdkLike): void {
  try {
    if (!userContext.uid || userContext.uid === 'guest' || userContext.role === 'guest') {
      sdk.setUser(null);
      sdk.setTag('user_role', userContext.role === 'guest' ? 'guest' : undefined);
      return;
    }

    sdk.setUser({ id: userContext.uid });
    if (userContext.role) {
      sdk.setTag('user_role', userContext.role);
    }
  } catch (error) {
    console.warn('[SentryClient] Failed to sync user context:', error);
  }
}

export function scrubSentryTransaction(
  event: Record<string, unknown>,
  knownNames: ReadonlyArray<string | null | undefined> = [],
): Record<string, unknown> {
  const scrubbed = scrubSentryEvent(
    event as unknown as SentryEventLike,
    knownNames,
  ) as unknown as Record<string, unknown>;

  if (Array.isArray(event.spans)) {
    scrubbed.spans = event.spans.map((rawSpan) => {
      if (!rawSpan || typeof rawSpan !== 'object') {
        return rawSpan;
      }
      const span = { ...(rawSpan as Record<string, unknown>) };
      if (typeof span.description === 'string') {
        span.description = redactTelemetryString(span.description, {
          knownNames,
          maxLength: 300,
        });
      }
      if (span.data && typeof span.data === 'object') {
        const nextData = scrubRecordForSentry(
          span.data as Record<string, unknown>,
          knownNames,
          500,
        );
        for (const urlKey of ['url', 'http.url', 'url.full']) {
          if (typeof nextData[urlKey] === 'string') {
            nextData[urlKey] = parameterizeRoutePath(nextData[urlKey] as string, 300);
          }
        }
        span.data = nextData;
      }
      return span;
    });
  }

  return scrubbed;
}

export function onSentryUnavailable(listener: () => void): () => void {
  unavailableListeners.add(listener);
  return () => {
    unavailableListeners.delete(listener);
  };
}

function buildCaptureContext(options?: {
  componentStack?: string | null;
  reactErrorKind?: SentryReactErrorKind;
  tags?: Record<string, string | number | boolean>;
  extra?: Record<string, unknown>;
  level?: SeverityLevel;
}): CaptureContext {
  const knownNames = userContext.knownNames;
  const tags: Record<string, string | number | boolean> = {};
  if (options?.tags) {
    for (const [key, value] of Object.entries(options.tags)) {
      if (isDisallowedSentryKey(key)) continue;
      tags[key] =
        typeof value === 'string'
          ? redactTelemetryString(value, { knownNames, maxLength: 200 })
          : value;
    }
  }
  if (options?.reactErrorKind) {
    tags.react_error_kind = options.reactErrorKind;
  }

  const scrubbedComponentStack =
    typeof options?.componentStack === 'string' && options.componentStack.trim().length > 0
      ? redactTelemetryString(options.componentStack, {
          knownNames,
          maxLength: MAX_COMPONENT_STACK_LENGTH,
        })
      : undefined;

  const extra = scrubRecordForSentry(options?.extra, knownNames, 1000);
  if (scrubbedComponentStack) {
    extra.componentStack = scrubbedComponentStack;
  }
  if (options?.reactErrorKind) {
    extra.reactErrorKind = options.reactErrorKind;
  }

  const context: CaptureContext = {};
  if (options?.level) {
    context.level = options.level;
  }
  if (Object.keys(tags).length > 0) {
    context.tags = tags;
  }
  if (Object.keys(extra).length > 0) {
    context.extra = extra;
  }
  if (scrubbedComponentStack || options?.reactErrorKind) {
    context.contexts = {
      react: {
        ...(scrubbedComponentStack ? { componentStack: scrubbedComponentStack } : {}),
        ...(options?.reactErrorKind ? { errorKind: options.reactErrorKind } : {}),
      },
    };
  }

  return context;
}

function dispatchExceptionToSdk(
  sdk: SentrySdkLike,
  error: unknown,
  options?: SentryCaptureExceptionOptions,
): void {
  const normalizedError =
    error instanceof Error
      ? error
      : new Error(
          redactTelemetryString(String(error ?? 'Unknown error'), {
            knownNames: userContext.knownNames,
            maxLength: 1000,
          }),
        );
  sdk.captureException(normalizedError, buildCaptureContext(options));
}

function dispatchMessageToSdk(
  sdk: SentrySdkLike,
  message: string,
  options?: SentryCaptureMessageOptions,
): void {
  const scrubbedMessage = redactTelemetryString(message, {
    knownNames: userContext.knownNames,
    maxLength: 1000,
  });
  sdk.captureMessage(scrubbedMessage, buildCaptureContext(options));
}

function flushEarlyCaptures(sdk: SentrySdkLike): void {
  const pending = earlyCaptureBuffer;
  earlyCaptureBuffer = [];

  if (currentMode === 'off' || pending.length === 0) {
    return;
  }

  for (const item of pending) {
    try {
      if (item.kind === 'exception') {
        dispatchExceptionToSdk(sdk, item.error, item.options);
      } else {
        dispatchMessageToSdk(sdk, item.message, item.options);
      }
    } catch (error) {
      console.warn('[SentryClient] Failed to flush buffered capture:', error);
    }
  }
}

/**
 * Idempotent pre-auth startup initializer.
 * Dynamically imports `@sentry/react` ONLY when environment gating allows it.
 */
export function initSentry(options?: InitSentryOptions): Promise<boolean> {
  if (initPromise) {
    return initPromise;
  }
  if (isInitialized) {
    return Promise.resolve(Boolean(activeConfig?.enabled && sentrySdk));
  }

  const config = resolveSentryConfig(options?.env);
  activeConfig = config;

  if (!config.enabled || !config.dsn) {
    earlyCaptureBuffer = [];
    isInitialized = true;
    return Promise.resolve(false);
  }

  const loadSdk: SentrySdkLoader =
    options?.loadSdk ?? (async () => (await import('@sentry/react')) as unknown as SentrySdkLike);

  // Capture non-React startup errors while the lazy @sentry/react chunk is loading,
  // then detach right before Sentry.init attaches its own GlobalHandlers integration.
  detachEarlyWindowListeners?.();
  detachEarlyWindowListeners = null;
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onEarlyWindowError = (event: WindowEventMap['error']) => {
      if (currentMode === 'off') return;
      const err =
        event.error instanceof Error
          ? event.error
          : new Error(String(event.message || 'Early window error'));
      captureSentryException(err, {
        tags: { earlyBootstrap: true },
        extra: {
          lineno: event.lineno,
          colno: event.colno,
        },
      });
    };
    const onEarlyUnhandledRejection = (event: PromiseRejectionEvent) => {
      if (currentMode === 'off') return;
      const err =
        event.reason instanceof Error
          ? event.reason
          : new Error(String(event.reason ?? 'Early unhandled promise rejection'));
      captureSentryException(err, {
        tags: { earlyBootstrap: true },
        extra: { type: 'unhandledPromiseRejection' },
      });
    };
    window.addEventListener('error', onEarlyWindowError);
    window.addEventListener('unhandledrejection', onEarlyUnhandledRejection);
    detachEarlyWindowListeners = () => {
      window.removeEventListener('error', onEarlyWindowError);
      window.removeEventListener('unhandledrejection', onEarlyUnhandledRejection);
    };
  }

  let pendingInit: Promise<boolean> | null = null;
  pendingInit = (async (): Promise<boolean> => {
    try {
      const sdk = await loadSdk();
      // Guard against test reset while dynamic import was in flight
      if (activeConfig !== config) {
        detachEarlyWindowListeners?.();
        detachEarlyWindowListeners = null;
        return false;
      }

      const sdkOptions: SentryInitOptions = {
        dsn: config.dsn!,
        environment: config.environment,
        ...(config.release ? { release: config.release } : {}),
        sendDefaultPii: false,
        dataCollection: {
          userInfo: false,
          cookies: false,
          httpHeaders: false,
          httpBodies: [],
          urlQueryParams: false,
          genAI: { inputs: false, outputs: false },
          mcp: { inputs: false, outputs: false },
          databaseQueryData: false,
          queues: false,
          stackFrameVariables: false,
        },
        replaysSessionSampleRate: 0,
        replaysOnErrorSampleRate: 0,
        traceLifecycle: 'static',
        tracesSampler: () => (currentMode === 'full' ? FULL_MODE_TRACES_SAMPLE_RATE : 0),
        integrations: (defaults) => {
          const withoutSession = defaults.filter(
            (integration) => integration?.name !== 'BrowserSession',
          );
          if (typeof sdk.browserTracingIntegration === 'function') {
            return [...withoutSession, sdk.browserTracingIntegration() as (typeof defaults)[number]];
          }
          return withoutSession;
        },
        beforeSend(event) {
          if (currentMode === 'off') {
            return null;
          }
          return scrubSentryEvent(event, userContext.knownNames);
        },
        beforeSendTransaction(event) {
          if (currentMode !== 'full') {
            return null;
          }
          return scrubSentryTransaction(
            event as unknown as Record<string, unknown>,
            userContext.knownNames,
          ) as unknown as typeof event;
        },
        beforeBreadcrumb(breadcrumb) {
          if (currentMode === 'off') {
            return null;
          }
          return scrubSentryBreadcrumb(breadcrumb, userContext.knownNames);
        },
      };

      // Detach temporary pre-SDK listeners right before Sentry registers GlobalHandlers.
      detachEarlyWindowListeners?.();
      detachEarlyWindowListeners = null;

      sdk.init(sdkOptions);

      sentrySdk = sdk;
      isInitialized = true;
      applyUserContextToSdk(sdk);
      flushEarlyCaptures(sdk);
      return true;
    } catch (error) {
      detachEarlyWindowListeners?.();
      detachEarlyWindowListeners = null;
      console.warn('[SentryClient] Initialization skipped:', error);
      earlyCaptureBuffer = [];
      sentrySdk = null;
      isInitialized = true;
      activeConfig = {
        ...config,
        enabled: false,
        disabledReason: 'init-failed',
      };
      for (const listener of unavailableListeners) {
        try {
          listener();
        } catch {
          // Listener errors must never disrupt boot
        }
      }
      return false;
    } finally {
      if (initPromise === pendingInit) {
        initPromise = null;
      }
    }
  })();

  initPromise = pendingInit;
  return pendingInit;
}

export function isSentryEnabled(): boolean {
  return Boolean(activeConfig?.enabled);
}

export function getSentryTelemetryMode(): SentryTelemetryMode {
  return currentMode;
}

/**
 * Live-switch telemetry mode synced from `/reports/config/mode`.
 * Immediately affects `beforeSend`, `tracesSampler`, and new captures without redeploy.
 */
export function setSentryTelemetryMode(mode: SentryTelemetryMode): void {
  if (mode !== 'full' && mode !== 'errors-only' && mode !== 'off') {
    currentMode = 'errors-only';
    return;
  }
  currentMode = mode;
  if (mode === 'off') {
    earlyCaptureBuffer = [];
  }
}

/**
 * Sync pseudonymous user scope (`{ id: uid }` + `user_role` tag) and in-memory redaction names.
 * Never transmits email, username, display name, or IP address to Sentry.
 */
export function setSentryUserContext(
  uid: string | null,
  role?: string | null,
  knownNames?: ReadonlyArray<string | null | undefined>,
): void {
  const normalizedUid = typeof uid === 'string' && uid.trim().length > 0 ? uid.trim() : null;
  const normalizedRole = typeof role === 'string' && role.trim().length > 0 ? role.trim() : null;
  const normalizedNames = normalizeKnownNames(knownNames);

  if (!normalizedUid || normalizedUid === 'guest' || normalizedRole === 'guest') {
    userContext = {
      uid: null,
      role: normalizedRole === 'guest' ? 'guest' : null,
      knownNames: normalizedUid ? normalizedNames : [],
    };
  } else {
    userContext = {
      uid: normalizedUid,
      role: normalizedRole,
      knownNames: normalizedNames,
    };
  }

  if (sentrySdk) {
    applyUserContextToSdk(sentrySdk);
  }
}

export function captureSentryException(
  error: unknown,
  options?: SentryCaptureExceptionOptions,
): void {
  try {
    if (!isSentryEnabled() || currentMode === 'off') {
      return;
    }

    if (!sentrySdk) {
      if (earlyCaptureBuffer.length < MAX_EARLY_BUFFER_SIZE) {
        earlyCaptureBuffer.push({ kind: 'exception', error, options });
      }
      return;
    }

    dispatchExceptionToSdk(sentrySdk, error, options);
  } catch (captureError) {
    console.warn('[SentryClient] captureSentryException failed:', captureError);
  }
}

export function captureSentryMessage(
  message: string,
  options?: SentryCaptureMessageOptions,
): void {
  try {
    if (!isSentryEnabled() || currentMode === 'off') {
      return;
    }

    if (!sentrySdk) {
      if (earlyCaptureBuffer.length < MAX_EARLY_BUFFER_SIZE) {
        earlyCaptureBuffer.push({ kind: 'message', message, options });
      }
      return;
    }

    dispatchMessageToSdk(sentrySdk, message, options);
  } catch (captureError) {
    console.warn('[SentryClient] captureSentryMessage failed:', captureError);
  }
}

/**
 * Creates a synchronous React 19 `createRoot` error handler (`onUncaughtError`, `onCaughtError`,
 * `onRecoverableError`). Buffers early startup crashes while the lazy Sentry chunk loads.
 *
 * When Sentry is disabled (e.g., Production pre-Decree-13 without `VITE_SENTRY_DSN`, local dev,
 * or test), preserves console diagnostics and invokes `options.onFallbackError` for `caught`
 * and `uncaught` errors so interim reporting never goes dark.
 */
export function createSentryReactErrorHandler(
  kind: SentryReactErrorKind,
  options?: SentryReactErrorHandlerOptions,
): (error: unknown, errorInfo?: { componentStack?: string | null }) => void {
  return (error, errorInfo) => {
    if (isSentryEnabled()) {
      if (currentMode === 'off') {
        if (kind !== 'recoverable') {
          console.error(`[React:${kind}]`, error, errorInfo?.componentStack ?? '');
        }
        return;
      }
      captureSentryException(error, {
        componentStack: errorInfo?.componentStack ?? undefined,
        reactErrorKind: kind,
      });
      return;
    }

    console.error(`[React:${kind}]`, error, errorInfo?.componentStack ?? '');
    if (kind !== 'recoverable' && options?.onFallbackError) {
      const normalizedError =
        error instanceof Error
          ? error
          : new Error(
              redactTelemetryString(String(error ?? 'Unknown error'), {
                knownNames: userContext.knownNames,
                maxLength: 1000,
              }),
            );
      try {
        options.onFallbackError(normalizedError, {
          componentStack: errorInfo?.componentStack ?? null,
          reactErrorKind: kind,
        });
      } catch (fallbackError) {
        console.warn('[SentryClient] React fallback error handler failed:', fallbackError);
      }
    }
  };
}

/**
 * Reset internal singleton state between unit tests.
 */
export function __resetSentryClientForTests(): void {
  detachEarlyWindowListeners?.();
  detachEarlyWindowListeners = null;
  unavailableListeners.clear();
  currentMode = 'errors-only';
  activeConfig = null;
  sentrySdk = null;
  initPromise = null;
  isInitialized = false;
  earlyCaptureBuffer = [];
  userContext = {
    uid: null,
    role: null,
    knownNames: [],
  };
}
