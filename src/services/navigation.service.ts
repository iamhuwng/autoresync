/**
 * Navigation Service
 * Centralized navigation control with loop detection and debugging
 * 
 * Key Features:
 * - Singleton pattern ensures single source of truth
 * - Loop detection prevents infinite navigation cycles
 * - Debug logging for troubleshooting
 * - Session state handling
 * - Role-based navigation guards
 * 
 * Usage:
 *   const nav = NavigationService.getInstance();
 *   nav.navigateTo('STUDENT_TEST', { sessionCode: 'ABC123' }, { reason: 'test_started' });
 */

import { NavigateFunction } from 'react-router-dom';
import { buildRoute, RouteParams, RouteName } from '../constants/routes';
import type {
  NavigationContext,
  NavigationState,
  UserRole,
  SessionStatus,
  NavigationOptions,
  NavigationResult,
  NavigationRecord
} from '../types/navigation.types';

/**
 * @deprecated For ordinary UI links and component navigation, prefer `<AppLink>`
 * (`src/components/navigation/AppLink.tsx`) or `useAppNavigate()` (`src/hooks/useAppNavigate.ts`).
 * `NavigationService` remains reserved for legacy callers and active test-taking / live-session
 * state-machine guards (`ListeningTestPage` `handleSessionChange`, `StudentLayout` handshake).
 */
class NavigationService {
  private static instance: NavigationService;
  private navigateFunction: NavigateFunction | null = null;

  private context: NavigationContext = {
    currentState: 'login',
    role: 'student',
    isNavigating: false,
  };

  private navigationStack: NavigationRecord[] = [];
  private debugMode = false;
  private maxStackSize = 10;
  private loopDetectionWindow = 3; // Check last 3 navigations for rapid loops
  private loopWindowMs = 1500; // Only treat rapid automated redirects within 1.5s as a loop

  // Pending navigation to retry when current navigation completes
  private pendingNavigation: {
    destination: RouteName;
    params?: RouteParams;
    options?: NavigationOptions;
    retryCount: number;
  } | null = null;
  private maxRetries = 3;
  private retryDelay = 150; // ms between retries
  private lockTimerId: ReturnType<typeof setTimeout> | null = null;
  private retryTimerId: ReturnType<typeof setTimeout> | null = null;
  private syncedLocation: { pathname: string; search: string; hash: string } | null = null;
  private windowUrlAtSync: string | null = null;
  private activeConsumers = new Set<object>();

  private constructor() {
    // Private constructor for singleton
  }

  /**
   * Register a React hook consumer token for router location synchronization.
   */
  registerConsumer(token: object): void {
    this.activeConsumers.add(token);
  }

  /**
   * Unregister a React hook consumer token; clears syncedLocation when no consumers remain.
   */
  unregisterConsumer(token: object): void {
    this.activeConsumers.delete(token);
    if (this.activeConsumers.size === 0) {
      this.syncedLocation = null;
      this.windowUrlAtSync = null;
    }
  }

  private readWindowUrl(): string {
    if (typeof window === 'undefined' || !window.location) {
      return '/';
    }
    return `${window.location.pathname || '/'}${window.location.search || ''}${window.location.hash || ''}`;
  }

  /**
   * Synchronize current React Router location (pathname, search, hash).
   */
  syncLocation(location: { pathname?: string; search?: string; hash?: string } | null): void {
    if (!location) {
      this.syncedLocation = null;
      this.windowUrlAtSync = null;
      return;
    }
    this.syncedLocation = {
      pathname: location.pathname ?? '/',
      search: location.search ?? '',
      hash: location.hash ?? '',
    };
    this.windowUrlAtSync = this.readWindowUrl();
  }

  private getCurrentUrl(): string {
    const currentWindowUrl = this.readWindowUrl();
    if (!this.syncedLocation) {
      return currentWindowUrl;
    }
    // During an in-flight BrowserRouter startTransition / Suspense navigation,
    // window.location advances immediately while committed useLocation() stays on
    // the previous route. Prefer the newer browser URL so cancelling back to the
    // previous route is never swallowed as already_at_destination.
    if (this.windowUrlAtSync !== null && currentWindowUrl !== this.windowUrlAtSync) {
      return currentWindowUrl;
    }
    return `${this.syncedLocation.pathname}${this.syncedLocation.search}${this.syncedLocation.hash}`;
  }

  private clearLockTimer(): void {
    if (this.lockTimerId !== null) {
      clearTimeout(this.lockTimerId);
      this.lockTimerId = null;
    }
  }

  private clearRetryTimer(): void {
    if (this.retryTimerId !== null) {
      clearTimeout(this.retryTimerId);
      this.retryTimerId = null;
    }
  }

  private clearPendingNavigation(): void {
    this.pendingNavigation = null;
    this.clearRetryTimer();
  }

  /**
   * Get singleton instance
   */
  static getInstance(): NavigationService {
    if (!NavigationService.instance) {
      NavigationService.instance = new NavigationService();
    }
    return NavigationService.instance;
  }

  /**
   * Initialize service with React Router's navigate function
   * Must be called before using navigation
   */
  initialize(navigate: NavigateFunction, role: UserRole): void {
    this.navigateFunction = navigate;
    this.context.role = role;
    this.log('🚀 Navigation Service Initialized', { role, path: window.location.pathname });
  }

  /**
   * Central navigation method
   * All navigation should go through this method
   */
  navigateTo(
    destination: RouteName,
    params?: RouteParams,
    options?: NavigationOptions
  ): NavigationResult {
    const basePath = buildRoute(destination, params);

    if (typeof basePath !== 'string' || basePath.length === 0) {
      this.log('❌ Invalid destination route', { destination, params });
      return { success: false, reason: 'invalid_route' };
    }

    if (/\/:[A-Za-z0-9_]+(?=\/|\?|#|$)/.test(basePath)) {
      if (import.meta.env.DEV || import.meta.env.MODE === 'test') {
        console.error('[NavigationService] Blocked navigation with unresolved route params:', {
          destination,
          params,
          basePath,
        });
      }
      return { success: false, reason: 'missing_route_params' };
    }

    const normalizedSearch = options?.search
      ? (options.search.startsWith('?') ? options.search : `?${options.search}`)
      : '';

    let to = normalizedSearch ? `${basePath}${normalizedSearch}` : basePath;
    if (options?.query) {
      const searchParams = new URLSearchParams();
      for (const [key, val] of Object.entries(options.query)) {
        if (val === undefined || val === null) continue;
        const strVal = String(val);
        if (strVal.length > 0) {
          searchParams.set(key, strVal);
        }
      }
      const queryString = searchParams.toString();
      if (queryString) {
        to = `${to}${to.includes('?') ? '&' : '?'}${queryString}`;
      }
    }

    if (typeof options?.hash === 'string' && options.hash.length > 0) {
      if (/[\r\n]/.test(options.hash)) {
        return { success: false, reason: 'invalid_route' };
      }
      const normalizedHash = options.hash.replace(/^#/, '');
      if (normalizedHash.length > 0) {
        to = `${to}#${normalizedHash}`;
      }
    }

    // Guard: Check if already navigating (explicit user clicks always win)
    if (this.context.isNavigating && !options?.force && !options?.userInitiated) {
      this.log('⚠️ Navigation blocked - already navigating', { destination });

      // For session status changes, queue for retry instead of just failing
      const isSessionCritical = options?.reason?.startsWith('test_') ||
        options?.reason?.startsWith('session_');

      if (isSessionCritical) {
        this.log('📋 Queueing critical navigation for retry', { destination, reason: options?.reason });
        this.pendingNavigation = {
          destination,
          params,
          options: { ...options, force: true }, // Force on retry
          retryCount: 0
        };
        // Schedule retry (replaces any prior retry timer)
        this.scheduleRetry();
      }

      return { success: false, blocked: true, reason: 'already_navigating' };
    }

    const from = this.getCurrentUrl();

    // Guard: Check if already at destination
    if (from === to && !options?.force) {
      this.log('ℹ️ Already at destination', { from, to });
      // Clear pending if we've reached destination
      if (this.pendingNavigation?.destination === destination) {
        this.clearPendingNavigation();
      }
      return { success: true, destination: to, reason: 'already_at_destination' };
    }

    // Guard: Check for programmatic navigation loops (never block explicit user clicks)
    const loopDetected = !options?.userInitiated && this.isNavigationLoop(from, to);
    if (loopDetected) {
      console.warn('[NavigationService] Blocked rapid navigation loop:', {
        from,
        to,
        reason: options?.reason,
      });
      this.log('🔴 Navigation loop detected!', {
        from,
        to,
        recentStack: this.navigationStack.slice(-5),
        reason: options?.reason
      });
      return { success: false, blocked: true, reason: 'loop_detected' };
    }

    // Guard: Verify router navigate function before engaging lock
    if (!this.navigateFunction) {
      this.log('❌ Navigate function not initialized');
      return { success: false, reason: 'not_initialized' };
    }

    // Execute navigation
    try {
      this.clearLockTimer();
      this.clearPendingNavigation();
      this.context.isNavigating = true;

      // Record navigation
      const record: NavigationRecord = {
        from,
        to,
        timestamp: Date.now(),
        reason: options?.reason || 'programmatic',
      };

      this.context.lastNavigation = record;
      this.navigationStack.push(record);

      // Trim stack to max size
      if (this.navigationStack.length > this.maxStackSize) {
        this.navigationStack.shift();
      }

      this.log('➡️ Navigating', { from, to, reason: options?.reason });

      // Immediate navigation - pass params as state unless caller explicitly sets options.state (including null)
      const nextState = options && 'state' in options ? options.state : params;
      this.navigateFunction(to, { replace: options?.replace, state: nextState });

      return { success: true, destination: to };
    } finally {
      // Reset navigating flag after a short delay to prevent race conditions with rapid Firebase updates
      this.lockTimerId = setTimeout(() => {
        this.lockTimerId = null;
        this.context.isNavigating = false;
        // Process any pending navigation after flag is reset
        this.processPendingNavigation();
      }, 300);
    }
  }

  /**
   * Schedule a retry for pending navigation
   */
  private scheduleRetry(): void {
    this.clearRetryTimer();
    this.retryTimerId = setTimeout(() => {
      this.retryTimerId = null;
      this.processPendingNavigation();
    }, this.retryDelay);
  }

  /**
   * Process any pending navigation
   */
  private processPendingNavigation(): void {
    if (this.pendingNavigation && !this.context.isNavigating) {
      const pending = this.pendingNavigation;

      if (pending.retryCount >= this.maxRetries) {
        this.log('❌ Max retries reached for navigation', { destination: pending.destination });
        this.clearPendingNavigation();
        return;
      }

      this.log('🔄 Retrying queued navigation', {
        destination: pending.destination,
        attempt: pending.retryCount + 1
      });

      pending.retryCount++;
      this.navigateTo(pending.destination, pending.params, pending.options);
    }
  }

  /**
   * Handle session status changes
   * Central handler for Firebase session updates
   */
  handleSessionStateChange(
    status: SessionStatus,
    sessionCode?: string
  ): void {
    this.log('📊 Session state changed', { status, sessionCode, role: this.context.role });

    switch (status) {
      case 'waiting':
        // Session waiting - route students to waiting room
        if (this.context.role === 'student') {
          this.navigateTo('STUDENT_WAITING',
            { gameSessionId: sessionCode },
            { reason: 'session_status_waiting' }
          );
        }
        break;

      case 'in-progress':
        // Test started - handled by specific components
        this.log('ℹ️ Session in progress - component will handle navigation');
        break;

      case 'completed':
        // Session ended - return to login
        this.navigateTo('LOGIN',
          {},
          { reason: 'session_completed', replace: true }
        );
        break;

      case 'expired':
        // Session expired - return to login
        this.navigateTo('LOGIN',
          {},
          { reason: 'session_expired', replace: true }
        );
        break;

      case 'feedback':
        // Retired legacy feedback status - route students to notice page
        if (this.context.role === 'student') {
          this.navigateTo('STUDENT_FEEDBACK',
            { gameSessionId: sessionCode },
            { reason: 'session_status_feedback' }
          );
        }
        break;

      case 'results':
        // Retired legacy results status - route students to notice page
        if (this.context.role === 'student') {
          this.navigateTo('STUDENT_RESULTS',
            { gameSessionId: sessionCode },
            { reason: 'session_status_results' }
          );
        }
        break;
    }
  }

  /**
   * Detect rapid automated navigation loops
   * Checks recent navigation history within the short loop window so normal
   * user journeys (such as A → B → C → A studio create → draft → exit) are never blocked.
   */
  private isNavigationLoop(from: string, to: string): boolean {
    if (this.navigationStack.length < 2) {
      return false; // Not enough history to detect loop
    }

    const now = Date.now();
    const recent = this.navigationStack
      .slice(-this.loopDetectionWindow)
      .filter((record) => now - record.timestamp <= this.loopWindowMs);

    if (recent.length < 2) {
      return false;
    }

    // Check for rapid A→B→A→B ping-pong bounce loop
    const lastTwo = recent.slice(-2);
    if (
      lastTwo[0]?.from === from &&
      lastTwo[0]?.to === to &&
      lastTwo[1]?.from === to &&
      lastTwo[1]?.to === from
    ) {
      return true;
    }

    // Check for repeated identical edge within the rapid window
    const pathPairs = recent.map(r => `${r.from}→${r.to}`);
    const currentPair = `${from}→${to}`;

    const occurrences = pathPairs.filter(pair => pair === currentPair).length;
    if (occurrences >= 2) {
      return true; // Same navigation happened multiple times rapidly
    }

    return false;
  }

  /**
   * Update current navigation state
   */
  updateState(state: NavigationState): void {
    this.context.currentState = state;
    this.log('📍 State updated', { state });
  }

  /**
   * Clear navigation history
   * Useful for testing or after major state changes
   */
  clearHistory(): void {
    this.navigationStack = [];
    this.log('🗑️ Navigation history cleared');
  }

  /**
   * Get current navigation context
   * Useful for debugging
   */
  getContext(): NavigationContext {
    return { ...this.context };
  }

  /**
   * Get navigation history
   * Returns copy of navigation stack
   */
  getHistory(): NavigationRecord[] {
    return [...this.navigationStack];
  }

  /**
   * Enable/disable debug logging
   */
  setDebugMode(enabled: boolean): void {
    this.debugMode = enabled;
    this.log('🐛 Debug mode', { enabled });
  }

  /**
   * Internal logging helper
   */
  private log(message: string, data?: any): void {
    if (this.debugMode) {
      const timestamp = new Date().toISOString().split('T')[1]?.split('.')[0] || '00:00:00';
      console.log(`[NAV ${timestamp}] ${message}`, data || '');
    }
  }

  /**
   * Reset service to initial state
   * Useful for testing
   */
  reset(): void {
    this.clearLockTimer();
    this.clearPendingNavigation();
    this.syncedLocation = null;
    this.windowUrlAtSync = null;
    this.activeConsumers.clear();
    this.context = {
      currentState: 'login',
      role: 'student',
      isNavigating: false,
    };
    this.navigationStack = [];
    this.navigateFunction = null;
    this.log('🔄 Service reset');
  }
}

// Export singleton instance
export const navigationService = NavigationService.getInstance();

// Export class for testing
export { NavigationService };
