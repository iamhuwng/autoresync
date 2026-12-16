/**
 * Breadcrumb Tracker — Captures last 10 user actions for debugging context
 * PRD-0037 / Phase 0A Privacy & Redaction Hardening
 *
 * This is NOT a React hook — it's a plain TypeScript module.
 * Filename kept as useBreadcrumbs.ts for consistency with the PRD naming.
 *
 * Privacy invariants:
 * - Navigation breadcrumbs emit parameterized route templates only (no query/hash/IDs/PII)
 * - Click & submit breadcrumbs emit element role and `data-testid` only (never raw DOM text)
 * - Direct `addBreadcrumb` calls scrub emails, tokens, query strings, and freeform DOM text
 */

import {
  extractSafeElementDescriptor,
  redactBreadcrumbTarget,
} from '../services/telemetryRedaction';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface BreadcrumbEntry {
  type: 'navigation' | 'click' | 'submit';
  target: string;
  timestamp: number;
  timeSincePageLoad: number;
}

// ─── State ──────────────────────────────────────────────────────────────────

const MAX_BREADCRUMBS = 10;
let breadcrumbs: BreadcrumbEntry[] = [];
let lastPageLoadTime: number = Date.now();
let isInitialized = false;

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Initialize breadcrumb tracking.
 * Call once at app startup. Sets up delegated event listeners on document.body.
 */
export function initBreadcrumbs(): void {
  if (isInitialized) return;
  isInitialized = true;
  lastPageLoadTime = Date.now();

  // Delegated click listener on document.body — emits role + data-testid ONLY (never raw DOM text)
  document.body.addEventListener('click', (event) => {
    try {
      const target = event.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;

      const trackable = target.closest('button, a, [role], [data-testid]');
      if (!trackable) return;

      addBreadcrumb('click', extractSafeElementDescriptor(trackable));
    } catch {
      // Silently fail — breadcrumbs are non-critical
    }
  });

  // Delegated submit listener on document.body — emits form role + data-testid ONLY
  document.body.addEventListener('submit', (event) => {
    try {
      const form = event.target as HTMLFormElement | null;
      if (!form || form.tagName !== 'FORM') return;

      addBreadcrumb('submit', extractSafeElementDescriptor(form));
    } catch {
      // Silently fail
    }
  });
}

/**
 * Add a sanitized breadcrumb entry to the circular buffer.
 */
export function addBreadcrumb(type: BreadcrumbEntry['type'], target: string): void {
  const safeTarget = redactBreadcrumbTarget(type, target);
  const entry: BreadcrumbEntry = {
    type,
    target: safeTarget,
    timestamp: Date.now(),
    timeSincePageLoad: Date.now() - lastPageLoadTime,
  };

  breadcrumbs.push(entry);

  // Circular buffer: remove oldest when exceeding max
  if (breadcrumbs.length > MAX_BREADCRUMBS) {
    breadcrumbs.shift();
  }
}

/**
 * Record a navigation event using a parameterized route template and reset page load timer.
 */
export function addNavigationBreadcrumb(url: string): void {
  addBreadcrumb('navigation', url);
  lastPageLoadTime = Date.now();
}

/**
 * Get a copy of the current breadcrumb buffer.
 */
export function getBreadcrumbs(): BreadcrumbEntry[] {
  return [...breadcrumbs];
}
