/**
 * ReportingService - Core singleton for production error reporting.
 * PRD-0037 / Phase 0A Privacy & Redaction Hardening
 *
 * The reporting system must never throw errors that affect the host application.
 */

import type { Analytics } from 'firebase/analytics';
import type { Auth, User } from 'firebase/auth';
import type { Database } from 'firebase/database';
import { resolveFeatureFromRoute, validateFeatureId } from '../config/featureRegistry';
import { getBreadcrumbs, type BreadcrumbEntry } from '../hooks/useBreadcrumbs';
import {
  parameterizeRoutePath,
  redactBreadcrumbTarget,
  redactTelemetryObject,
  redactTelemetryString,
} from './telemetryRedaction';
import {
  isSentryEnabled,
  onSentryUnavailable,
  setSentryTelemetryMode,
  setSentryUserContext,
} from './sentryClient';

export const LEGACY_DIAGNOSTIC_STORAGE_KEY = 'diagnostic_logs';

export const ALLOWED_ERROR_RECORD_KEYS = [
  'id',
  'timestamp',
  'feature',
  'severity',
  'message',
  'stack',
  'page',
  'userId',
  'userRole',
  'browser',
  'screenSize',
  'isBoundary',
  'contextData',
  'breadcrumbs',
  'componentStack',
  'duplicateCount',
] as const;

interface QueuedErrorEvent {
  type: 'error';
  data: ErrorRecord;
  databasePath?: string;
}

interface ErrorRecord {
  id: string;
  timestamp: number;
  feature: string;
  severity: 'crash' | 'error' | 'warning';
  message: string;
  stack: string;
  page: string;
  userId: string;
  userRole: string;
  browser: string;
  screenSize: string;
  isBoundary: boolean;
  contextData: Record<string, unknown>;
  breadcrumbs: BreadcrumbEntry[];
  componentStack: string | null;
  duplicateCount: number;
}

interface ReportingConfig {
  mode: 'full' | 'errors-only' | 'off';
  categories: {
    errors: boolean;
    events: boolean;
    performance: boolean;
    diagnostics: boolean;
  };
}

interface RateLimitEntry {
  count: number;
  firstId: string;
  resetTimer: ReturnType<typeof setTimeout>;
}

async function loadReportingRuntime() {
  const [authModule, databaseModule, analyticsModule, firebaseModule] = await Promise.all([
    import('firebase/auth'),
    import('firebase/database'),
    import('firebase/analytics'),
    import('./firebase'),
  ]);

  const analytics = 'analytics' in firebaseModule
    ? ((firebaseModule as { analytics?: Analytics | null }).analytics ?? null)
    : null;

  return {
    onAuthStateChanged: authModule.onAuthStateChanged,
    onValue: databaseModule.onValue,
    push: databaseModule.push,
    ref: databaseModule.ref,
    set: databaseModule.set,
    update: databaseModule.update,
    logEvent: analyticsModule.logEvent,
    analytics,
  };
}

type ReportingRuntime = Awaited<ReturnType<typeof loadReportingRuntime>>;

export interface NotificationFailureReport {
  readonly eventId: string;
  readonly feature: string;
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
}

const sanitizeFirebaseValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((entry) => (
      entry === undefined ? null : sanitizeFirebaseValue(entry)
    ));
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, sanitizeFirebaseValue(entry)]),
    );
  }

  return value;
};

const sanitizeBreadcrumbsForRecord = (entries: unknown): BreadcrumbEntry[] => {
  if (!Array.isArray(entries)) {
    return [];
  }

  const sanitized: BreadcrumbEntry[] = [];
  for (const raw of entries.slice(-10)) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<BreadcrumbEntry>;
    const type: BreadcrumbEntry['type'] =
      item.type === 'navigation' || item.type === 'click' || item.type === 'submit'
        ? item.type
        : 'click';

    sanitized.push({
      type,
      target: redactBreadcrumbTarget(type, typeof item.target === 'string' ? item.target : ''),
      timestamp: typeof item.timestamp === 'number' && Number.isFinite(item.timestamp) ? item.timestamp : Date.now(),
      timeSincePageLoad:
        typeof item.timeSincePageLoad === 'number' && Number.isFinite(item.timeSincePageLoad)
          ? Math.max(0, item.timeSincePageLoad)
          : 0,
    });
  }

  return sanitized;
};

const buildAllowlistedErrorRecord = (
  record: ErrorRecord,
  knownNames: ReadonlyArray<string | null | undefined>,
): ErrorRecord => {
  const redactionOpts = { knownNames };
  const safeSeverity: ErrorRecord['severity'] =
    record.severity === 'crash' || record.severity === 'error' || record.severity === 'warning'
      ? record.severity
      : 'error';

  const safeComponentStack =
    typeof record.componentStack === 'string' && record.componentStack.length > 0
      ? redactTelemetryString(record.componentStack, { ...redactionOpts, maxLength: 8000 })
      : null;

  return {
    id: String(record.id || '').slice(0, 128),
    timestamp: Number.isFinite(record.timestamp) ? record.timestamp : Date.now(),
    feature: redactTelemetryString(String(record.feature || 'unregistered'), {
      ...redactionOpts,
      maxLength: 100,
    }) || 'unregistered',
    severity: safeSeverity,
    message: redactTelemetryString(String(record.message || 'Unknown error'), {
      ...redactionOpts,
      maxLength: 1000,
    }) || 'Unknown error',
    stack: redactTelemetryString(String(record.stack || ''), {
      ...redactionOpts,
      maxLength: 8000,
    }),
    page: parameterizeRoutePath(String(record.page || '/'), 300),
    userId: String(record.userId || 'pre-auth').slice(0, 128),
    userRole: String(record.userRole || 'unknown').slice(0, 40),
    browser: redactTelemetryString(String(record.browser || 'unknown'), {
      ...redactionOpts,
      maxLength: 120,
    }),
    screenSize: String(record.screenSize || 'unknown').slice(0, 40),
    isBoundary: Boolean(record.isBoundary),
    contextData: redactTelemetryObject(record.contextData, redactionOpts),
    breadcrumbs: sanitizeBreadcrumbsForRecord(record.breadcrumbs),
    componentStack: safeComponentStack,
    duplicateCount:
      Number.isSafeInteger(record.duplicateCount) && record.duplicateCount >= 1
        ? record.duplicateCount
        : 1,
  };
};

export class ReportingService {
  private static instance: ReportingService;

  private auth: Auth | null = null;
  private database: Database | null = null;
  private runtime: ReportingRuntime | null = null;
  private runtimePromise: Promise<ReportingRuntime> | null = null;
  private authenticatedInitPromise: Promise<void> | null = null;
  private currentUser: User | null = null;
  private currentUserRole = 'unknown';
  private isCoreInitialized = false;
  private isInitialized = false;

  private authUnsubscribe: (() => void) | null = null;
  private roleUnsubscribe: (() => void) | null = null;
  private modeUnsubscribe: (() => void) | null = null;
  private beforeUnloadHandler: (() => void) | null = null;
  private windowErrorHandler: ((event: ErrorEvent) => void) | null = null;
  private unhandledRejectionHandler: ((event: PromiseRejectionEvent) => void) | null = null;
  private sentryUnavailableUnsubscribe: (() => void) | null = null;

  private eventQueue: QueuedErrorEvent[] = [];
  private _flushIntervalId: ReturnType<typeof setInterval> | null = null;

  private currentMode: 'full' | 'errors-only' | 'off' = 'errors-only';

  private circuitState: 'closed' | 'open' | 'half-open' = 'closed';
  private failureCount = 0;
  private circuitOpenedAt: number | null = null;
  private static readonly CIRCUIT_COOLDOWN_MS = 5 * 60 * 1000;

  private rateLimitMap: Map<string, RateLimitEntry> = new Map();

  private sessionEventCount = 0;
  private static readonly SESSION_QUOTA = 500;
  private quotaWarned = false;

  private constructor() {}

  static getInstance(): ReportingService {
    if (!ReportingService.instance) {
      ReportingService.instance = new ReportingService();
    }
    return ReportingService.instance;
  }

  private async getRuntime(): Promise<ReportingRuntime> {
    if (this.runtime) {
      return this.runtime;
    }

    if (!this.runtimePromise) {
      this.runtimePromise = loadReportingRuntime()
        .then((runtime) => {
          this.runtime = runtime;
          return runtime;
        })
        .catch((error) => {
          this.runtimePromise = null;
          throw error;
        });
    }

    return this.runtimePromise;
  }

  private getKnownUserNames(): string[] {
    const displayName = this.currentUser?.displayName?.trim();
    return displayName ? [displayName] : [];
  }

  private getAuthenticatedUid(): string | null {
    if (this.currentUserRole === 'guest') {
      return null;
    }
    if (this.auth !== null) {
      if (!this.currentUser || !this.auth.currentUser) {
        return null;
      }
      const uid = this.currentUser.uid || this.auth.currentUser.uid;
      return uid && uid !== 'guest' ? uid : null;
    }
    const uid = this.currentUser?.uid || null;
    return uid && uid !== 'guest' ? uid : null;
  }

  private hasAuthenticatedRtdbSession(): boolean {
    return this.getAuthenticatedUid() !== null;
  }

  private findQueuedErrorEvent(errorId: string): QueuedErrorEvent | undefined {
    return this.eventQueue.find(
      (event) => event.type === 'error' && event.data.id === errorId,
    );
  }

  private patchQueuedErrorDuplicateCount(errorId: string, duplicateCount: number): void {
    const pendingEvent = this.findQueuedErrorEvent(errorId);
    if (pendingEvent) {
      pendingEvent.data.duplicateCount = duplicateCount;
    }
  }

  private detachConfigListeners(): void {
    this.modeUnsubscribe?.();
    this.modeUnsubscribe = null;
  }

  private clearLegacyDiagnosticStorage(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(LEGACY_DIAGNOSTIC_STORAGE_KEY);
      }
    } catch {
      // Ignore storage restrictions (e.g. private browsing / quota restrictions)
    }
  }

  private applyTelemetryMode(mode: 'full' | 'errors-only' | 'off'): void {
    const previousMode = this.currentMode;
    this.currentMode = mode;
    if (mode === 'off' && previousMode !== 'off') {
      this.eventQueue = [];
    }
    setSentryTelemetryMode(mode);
  }

  private syncSentryUserContext(): void {
    const uid = this.currentUser?.uid ?? null;
    if (!uid || uid === 'guest' || this.currentUserRole === 'guest') {
      setSentryUserContext(
        null,
        this.currentUserRole === 'guest' ? 'guest' : null,
        this.getKnownUserNames(),
      );
      return;
    }

    setSentryUserContext(uid, this.currentUserRole, this.getKnownUserNames());
  }

  private detachGlobalFallbackHandlers(): void {
    if (typeof window === 'undefined') {
      return;
    }
    if (this.windowErrorHandler) {
      window.removeEventListener('error', this.windowErrorHandler);
      this.windowErrorHandler = null;
    }
    if (this.unhandledRejectionHandler) {
      window.removeEventListener('unhandledrejection', this.unhandledRejectionHandler);
      this.unhandledRejectionHandler = null;
    }
  }

  private setupGlobalFallbackHandlers(): void {
    if (typeof window === 'undefined' || isSentryEnabled()) {
      return;
    }
    this.detachGlobalFallbackHandlers();

    this.windowErrorHandler = (event: ErrorEvent) => {
      if (isSentryEnabled()) return;
      try {
        const err =
          event.error instanceof Error
            ? event.error
            : new Error(String(event.message || 'Window error'));
        this.reportError(err, {
          source: event.filename,
          lineno: event.lineno,
          colno: event.colno,
        });
      } catch (handlerError) {
        console.warn('[ReportingService] window error fallback failed:', handlerError);
      }
    };

    this.unhandledRejectionHandler = (event: PromiseRejectionEvent) => {
      if (isSentryEnabled()) return;
      try {
        const err =
          event.reason instanceof Error
            ? event.reason
            : new Error(String(event.reason ?? 'Unhandled promise rejection'));
        this.reportError(err, { type: 'unhandledPromiseRejection' });
      } catch (handlerError) {
        console.warn('[ReportingService] unhandledrejection fallback failed:', handlerError);
      }
    };

    window.addEventListener('error', this.windowErrorHandler);
    window.addEventListener('unhandledrejection', this.unhandledRejectionHandler);
  }

  initCore(): void {
    try {
      if (this.isCoreInitialized) {
        return;
      }

      this.clearLegacyDiagnosticStorage();
      this.setupGlobalFallbackHandlers();
      this.sentryUnavailableUnsubscribe?.();
      this.sentryUnavailableUnsubscribe = onSentryUnavailable(() => {
        this.setupGlobalFallbackHandlers();
      });

      if (typeof window !== 'undefined') {
        this.beforeUnloadHandler = () => {
          this.flush();
        };
        window.addEventListener('beforeunload', this.beforeUnloadHandler);
      }

      this.isCoreInitialized = true;
    } catch (e) {
      console.warn('[ReportingService] Core init error:', e);
    }
  }

  async initAuthenticated(auth: Auth, database: Database): Promise<void> {
    if (this.isInitialized) {
      return;
    }

    if (this.authenticatedInitPromise) {
      return this.authenticatedInitPromise;
    }

    this.authenticatedInitPromise = this.initAuthenticatedInternal(auth, database)
      .finally(() => {
        this.authenticatedInitPromise = null;
      });

    return this.authenticatedInitPromise;
  }

  private async initAuthenticatedInternal(auth: Auth, database: Database): Promise<void> {
    try {
      this.initCore();

      const runtime = await this.getRuntime();
      this.auth = auth;
      this.database = database;
      this.currentUser = auth?.currentUser ?? null;
      this.syncSentryUserContext();

      this.authUnsubscribe?.();
      this.roleUnsubscribe?.();
      this.roleUnsubscribe = null;
      this.detachConfigListeners();

      const attachAuthenticatedListeners = (user: User) => {
        const roleRef = runtime.ref(database, `users/${user.uid}/role`);
        this.roleUnsubscribe = runtime.onValue(
          roleRef,
          (snapshot) => {
            this.currentUserRole = snapshot.val() || 'unknown';
            this.syncSentryUserContext();
          },
          () => {
            this.currentUserRole = 'unknown';
            this.syncSentryUserContext();
          },
        );

        const modeRef = runtime.ref(database, '/reports/config/mode');
        this.modeUnsubscribe = runtime.onValue(
          modeRef,
          (snapshot) => {
            const value = snapshot.val();
            if (value === 'full' || value === 'errors-only' || value === 'off') {
              this.applyTelemetryMode(value);
            } else {
              this.applyTelemetryMode('errors-only');
            }
          },
          () => {
            this.applyTelemetryMode('errors-only');
          },
        );
      };

      this.authUnsubscribe = runtime.onAuthStateChanged(auth, (user) => {
        try {
          this.currentUser = user;
          this.currentUserRole = 'unknown';
          this.roleUnsubscribe?.();
          this.roleUnsubscribe = null;
          this.detachConfigListeners();

          if (user) {
            this.syncSentryUserContext();
            attachAuthenticatedListeners(user);
            this.flush();
          } else {
            this.applyTelemetryMode('errors-only');
            this.syncSentryUserContext();
          }
        } catch (e) {
          console.warn('[ReportingService] Auth state handler error:', e);
        }
      });

      if (!this._flushIntervalId) {
        this._flushIntervalId = setInterval(() => {
          this.flush();
        }, 5000);
      }

      this.isInitialized = true;
      if (this.hasAuthenticatedRtdbSession()) {
        this.flush();
      }
      console.log('[ReportingService] Authenticated reporting initialized');
    } catch (e) {
      console.warn('[ReportingService] Authenticated init error:', e);
    }
  }

  reportError(error: Error, context?: Record<string, unknown>): void {
    try {
      if (this.currentMode === 'off') return;

      const userId = this.currentUser?.uid || 'pre-auth';
      if (userId === 'guest' || this.currentUserRole === 'guest') {
        console.warn('[ReportingService] Skipping error report for guest user');
        return;
      }

      const rawPathname = typeof window === 'undefined' ? '/' : window.location.pathname;
      const parameterizedPage = parameterizeRoutePath(rawPathname, 300);
      const knownNames = this.getKnownUserNames();
      const contextData = this.extractContextData(context, knownNames);
      const severity: 'crash' | 'error' | 'warning' =
        context?.isBoundary ? 'crash' : 'error';

      const redactedMessage = redactTelemetryString(error.message || 'Unknown error', {
        knownNames,
        maxLength: 1000,
      });

      const signature = `${redactedMessage}::${parameterizedPage}`;
      const rateLimitEntry = this.rateLimitMap.get(signature);

      const errorId =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : Date.now().toString(36) + Math.random().toString(36).substring(2);

      const todayDate = new Date().toISOString().split('T')[0];
      const pathPrefix = `/reports/errors/${todayDate}`;
      let errorRecordPath: string | undefined;

      if (this.runtime && this.database) {
        const pushKey = this.runtime.push(this.runtime.ref(this.database, pathPrefix)).key;
        if (pushKey) {
          errorRecordPath = `${pathPrefix}/${pushKey}`;
        }
      }

      if (rateLimitEntry) {
        rateLimitEntry.count += 1;
        if (rateLimitEntry.count >= 5) {
          this.patchQueuedErrorDuplicateCount(rateLimitEntry.firstId, rateLimitEntry.count);
          return;
        }
      }

      const errorRecord = buildAllowlistedErrorRecord(
        {
          id: errorId,
          timestamp: Date.now(),
          feature: resolveFeatureFromRoute(rawPathname) || 'unregistered',
          severity,
          message: redactedMessage,
          stack: error.stack || '',
          page: parameterizedPage,
          userId,
          userRole: this.currentUserRole,
          browser: typeof navigator === 'undefined' ? 'unknown' : navigator.userAgent,
          screenSize:
            typeof window === 'undefined'
              ? 'unknown'
              : `${window.innerWidth}x${window.innerHeight}`,
          isBoundary: Boolean(context?.isBoundary),
          contextData,
          breadcrumbs: getBreadcrumbs(),
          componentStack:
            typeof context?.componentStack === 'string' ? context.componentStack : null,
          duplicateCount: 1,
        },
        knownNames,
      );

      if (!rateLimitEntry) {
        const resetTimer = setTimeout(() => {
          this.rateLimitMap.delete(signature);
        }, 60000);

        this.rateLimitMap.set(signature, {
          count: 1,
          firstId: errorId,
          resetTimer,
        });
      }

      this.enqueue({
        type: 'error',
        data: errorRecord,
        databasePath: errorRecordPath,
      });
    } catch (e) {
      console.warn('[ReportingService] reportError internal error:', e);
    }
  }

  reportNotificationFailure(input: NotificationFailureReport): void {
    try {
      if (this.currentMode === 'off') return;
      const userId = this.currentUser?.uid || 'pre-auth';
      if (userId === 'guest' || this.currentUserRole === 'guest') return;

      const knownNames = this.getKnownUserNames();
      const feature = redactTelemetryString(String(input.feature), { knownNames, maxLength: 80 });
      const action = redactTelemetryString(String(input.action), { knownNames, maxLength: 80 });
      const code = String(input.code || 'notification_delivery_failed')
        .replace(/[^A-Za-z0-9_.:-]/gu, '_')
        .slice(0, 80);
      const message = `notification_failure:${feature}:${action}:${code}`;
      const rawPathname = typeof window === 'undefined' ? '/unknown' : window.location.pathname;
      const parameterizedPage = parameterizeRoutePath(rawPathname, 300);
      const signature = `${message}::${parameterizedPage}`;
      const existing = this.rateLimitMap.get(signature);
      if (existing) {
        existing.count += 1;
        if (existing.count >= 5) {
          this.patchQueuedErrorDuplicateCount(existing.firstId, existing.count);
          return;
        }
      }

      const count = (value: number): number =>
        Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 1_000_000) : 0;

      const contextData = redactTelemetryObject(
        {
          eventId: String(input.eventId).slice(0, 220),
          action,
          route: input.route,
          status: input.status,
          code,
          occurredAt: Number.isSafeInteger(input.occurredAt) ? input.occurredAt : 0,
          attemptedAt: Number.isSafeInteger(input.attemptedAt) ? input.attemptedAt : Date.now(),
          recipientCount: count(input.recipientCount),
          delivered: count(input.delivered),
          failed: count(input.failed),
          unknown: count(input.unknown),
          unattempted: count(input.unattempted),
        },
        { knownNames },
      );

      if (new TextEncoder().encode(JSON.stringify(contextData)).byteLength > 1024) return;

      const errorId =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : Date.now().toString(36) + Math.random().toString(36).substring(2);
      const todayDate = new Date().toISOString().split('T')[0];
      const pathPrefix = `/reports/errors/${todayDate}`;
      let errorRecordPath: string | undefined;
      if (this.runtime && this.database) {
        const pushKey = this.runtime.push(this.runtime.ref(this.database, pathPrefix)).key;
        if (pushKey) errorRecordPath = `${pathPrefix}/${pushKey}`;
      }

      if (!existing) {
        this.rateLimitMap.set(signature, {
          count: 1,
          firstId: errorId,
          resetTimer: setTimeout(() => this.rateLimitMap.delete(signature), 60000),
        });
      }

      const errorRecord = buildAllowlistedErrorRecord(
        {
          id: errorId,
          timestamp: Date.now(),
          feature,
          severity: 'warning',
          message: message.slice(0, 1000),
          stack: '',
          page: parameterizedPage,
          userId,
          userRole: this.currentUserRole,
          browser: typeof navigator === 'undefined' ? 'unknown' : navigator.userAgent,
          screenSize:
            typeof window === 'undefined'
              ? 'unknown'
              : `${window.innerWidth}x${window.innerHeight}`,
          isBoundary: false,
          contextData,
          breadcrumbs: [],
          componentStack: null,
          duplicateCount: 1,
        },
        knownNames,
      );

      this.enqueue({
        type: 'error',
        data: errorRecord,
        databasePath: errorRecordPath,
      });
    } catch (e) {
      console.warn('[ReportingService] Notification failure report skipped:', e);
    }
  }

  /**
   * Browser action events are intentionally not queued or written to RTDB `/reports/events`.
   * Preserved as a safe no-op boundary for existing callers while validating feature IDs in dev.
   */
  trackAction(
    feature: string,
    _action: string,
    _metadata?: Record<string, unknown>,
  ): void {
    try {
      if (import.meta.env.DEV && feature !== 'unregistered') {
        validateFeatureId(feature);
      }
    } catch (e) {
      console.warn('[ReportingService] trackAction internal error:', e);
    }
  }

  /**
   * Browser page views are intentionally not queued or written to RTDB `/reports/events`.
   * Navigation breadcrumbs remain in-memory only via `useBreadcrumbs`.
   */
  trackPageView(feature: string, _page: string): void {
    try {
      if (import.meta.env.DEV && feature !== 'unregistered') {
        validateFeatureId(feature);
      }
    } catch (e) {
      console.warn('[ReportingService] trackPageView internal error:', e);
    }
  }

  getConfig(): ReportingConfig {
    try {
      return {
        mode: this.currentMode,
        categories: {
          errors: this.currentMode !== 'off',
          events: false,
          performance: false,
          diagnostics: false,
        },
      };
    } catch (e) {
      console.warn('[ReportingService] getConfig internal error:', e);
      return {
        mode: 'errors-only',
        categories: {
          errors: true,
          events: false,
          performance: false,
          diagnostics: false,
        },
      };
    }
  }

  setMode(mode: 'full' | 'errors-only' | 'off'): void {
    void this.setModeAsync(mode);
  }

  private async setModeAsync(mode: 'full' | 'errors-only' | 'off'): Promise<void> {
    try {
      if (!this.database) return;

      const runtime = await this.getRuntime();
      await runtime.set(runtime.ref(this.database, '/reports/config/mode'), mode);
    } catch (e) {
      console.warn('[ReportingService] setMode internal error:', e);
    }
  }

  private enqueue(event: QueuedErrorEvent): void {
    try {
      this.sessionEventCount += 1;

      if (this.sessionEventCount > ReportingService.SESSION_QUOTA) {
        if (!this.quotaWarned) {
          console.warn(
            '[ReportingService] Session quota reached (500 events) - continuing error reporting only',
          );
          this.quotaWarned = true;
        }
      }

      this.eventQueue.push(event);
      if (this.eventQueue.length > 100) {
        this.eventQueue.shift();
      }

      if (this.eventQueue.length >= 10) {
        this.flush();
      }
    } catch (e) {
      console.warn('[ReportingService] enqueue internal error:', e);
    }
  }

  flush(): void {
    void this.flushInternal();
  }

  private async flushInternal(): Promise<void> {
    try {
      if (!this.database || this.eventQueue.length === 0) return;

      if (!this.runtime) {
        return;
      }

      if (this.currentMode === 'off') {
        this.eventQueue = [];
        return;
      }

      const authenticatedUid = this.getAuthenticatedUid();
      if (!authenticatedUid) {
        // Drop any pre-auth / unauthenticated error records so they cannot reject an atomic batch.
        this.eventQueue = this.eventQueue.filter(
          (event) =>
            event.type === 'error'
            && Boolean(event.data.userId)
            && event.data.userId !== 'pre-auth',
        );
        return;
      }

      const events = [...this.eventQueue];
      this.eventQueue = [];

      if (this.circuitState === 'open') {
        const elapsed = Date.now() - (this.circuitOpenedAt || 0);
        if (elapsed < ReportingService.CIRCUIT_COOLDOWN_MS) {
          this.sendAnalyticsOnly(events);
          return;
        }

        this.circuitState = 'half-open';
      }

      const todayDate = new Date().toISOString().split('T')[0];
      const knownNames = this.getKnownUserNames();
      const updates: Record<string, unknown> = {};
      const flushedEvents: QueuedErrorEvent[] = [];

      for (const event of events) {
        // Never write anything other than /reports/errors/*
        if (event.type !== 'error') {
          continue;
        }

        const record = event.data;
        if (!record.userId || record.userId === 'pre-auth') {
          record.userId = authenticatedUid;
        } else if (record.userId !== authenticatedUid) {
          // Drop stale records owned by a different UID so atomic update satisfies userId === auth.uid
          continue;
        }

        const pathPrefix = `/reports/errors/${todayDate}`;
        let databasePath = event.databasePath;
        if (!databasePath || !databasePath.startsWith('/reports/errors/')) {
          const pushKey = this.runtime.push(this.runtime.ref(this.database, pathPrefix)).key;
          if (!pushKey) {
            continue;
          }
          databasePath = `${pathPrefix}/${pushKey}`;
          event.databasePath = databasePath;
        }

        const sanitizedRecord = buildAllowlistedErrorRecord(record, knownNames);
        updates[databasePath] = sanitizeFirebaseValue(sanitizedRecord);
        flushedEvents.push({ ...event, data: sanitizedRecord });
      }

      if (Object.keys(updates).length === 0) return;

      this.runtime.update(this.runtime.ref(this.database), updates)
        .then(() => {
          if (this.circuitState === 'half-open') {
            this.circuitState = 'closed';
            this.failureCount = 0;
            console.log('[ReportingService] Circuit breaker CLOSED - writes resumed');
          }

          this.sendAnalyticsEvents(flushedEvents);
        })
        .catch((err: unknown) => {
          console.warn('[ReportingService] RTDB flush failed:', err);
          this.failureCount += 1;

          if (this.circuitState === 'half-open') {
            this.circuitState = 'open';
            this.circuitOpenedAt = Date.now();
          } else if (this.failureCount >= 3) {
            this.circuitState = 'open';
            this.circuitOpenedAt = Date.now();
            console.warn(
              '[ReportingService] Circuit breaker OPEN - pausing for 5 minutes',
            );
          }

          this.sendAnalyticsOnly(flushedEvents);
        });
    } catch (e) {
      console.warn('[ReportingService] flush internal error:', e);
    }
  }

  private sendAnalyticsEvents(events: QueuedErrorEvent[]): void {
    try {
      if (this.currentMode === 'off' || !this.runtime?.analytics) return;

      for (const event of events) {
        try {
          if (event.type === 'error') {
            this.runtime.logEvent(this.runtime.analytics, 'error_occurred', {
              feature: String(event.data.feature || ''),
              severity: String(event.data.severity || ''),
              error_code: String(event.data.message || '').substring(0, 40),
            });
          }
        } catch {
          // Analytics failures should never block anything.
        }
      }
    } catch (e) {
      console.warn('[ReportingService] Analytics error:', e);
    }
  }

  private sendAnalyticsOnly(events: QueuedErrorEvent[]): void {
    try {
      if (events.length > 0) {
        this.sendAnalyticsEvents(events);
      }
    } catch (e) {
      console.warn('[ReportingService] sendAnalyticsOnly error:', e);
    }
  }

  private extractContextData(
    userContext: Record<string, unknown> | undefined,
    knownNames: ReadonlyArray<string | null | undefined>,
  ): Record<string, unknown> {
    try {
      const pathname = typeof window === 'undefined' ? '/' : window.location.pathname;
      const urlParams: Record<string, string> = {};

      const paramPatterns: [RegExp, string][] = [
        [/\/student-test\/([^/]+)/, 'sessionCode'],
        [/\/teacher\/homework\/([^/]+)/, 'homeworkId'],
        [/\/teacher\/courses\/([^/]+)/, 'courseId'],
        [/\/teacher\/thcs-test\/edit\/([^/]+)/, 'draftId'],
        [/\/teacher\/classes\/([^/]+)/, 'classId'],
        [/\/student\/courses\/([^/]+)/, 'courseId'],
        [/\/student\/practice\/([^/]+)/, 'materialId'],
        [/\/teacher-quiz\/([^/]+)/, 'gameSessionId'],
        [/\/student-quiz\/([^/]+)/, 'gameSessionId'],
      ];

      for (const [pattern, paramName] of paramPatterns) {
        const match = pathname.match(pattern);
        if (match && match[1]) {
          urlParams[paramName] = match[1];
        }
      }

      const rawContext: Record<string, unknown> = {
        ...urlParams,
        ...(userContext || {}),
      };

      if (Object.keys(urlParams).length > 0) {
        rawContext.routeParams = { ...urlParams };
      }

      return redactTelemetryObject(rawContext, { knownNames });
    } catch {
      return redactTelemetryObject(userContext || {}, { knownNames });
    }
  }
}

export const reportingService = ReportingService.getInstance();
export type { ErrorRecord, ReportingConfig };
