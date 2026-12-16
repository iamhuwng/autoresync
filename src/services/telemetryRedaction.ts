/**
 * Shared Telemetry & Audit Redaction Utilities
 *
 * Pure functions used across reportingService, useBreadcrumbs, and auditService
 * to guarantee that PII, auth tokens, query strings, raw DOM text, dynamic IDs,
 * and student answer/essay payloads never leak into client telemetry or logs.
 */

import { ROUTES } from '../constants/routes';

export const REDACTED_EMAIL = '[REDACTED_EMAIL]';
export const REDACTED_TOKEN = '[REDACTED_TOKEN]';
export const REDACTED_NAME = '[REDACTED_NAME]';
export const REDACTED_SECRET = '[REDACTED]';
export const REDACTED_DOM_TEXT = '[REDACTED_DOM_TEXT]';

/**
 * Keys that must NEVER be emitted in client telemetry contextData or audit details.
 * Compared case-insensitively after trimming.
 */
export const FORBIDDEN_TELEMETRY_KEYS: ReadonlySet<string> = new Set([
  'answers',
  'answer',
  'responses',
  'responsetext',
  'essay',
  'essaytext',
  'submissiontext',
  'prompt',
  'username',
  'playername',
  'studentname',
  'teachername',
  'displayname',
  'fullname',
  'firstname',
  'lastname',
  'familyname',
  'email',
  'studentemail',
  'useremail',
  'teacheremail',
  'diagnosticurl',
  'searchparams',
  'querystring',
  'authorization',
  'idtoken',
  'accesstoken',
  'customtoken',
  'refreshtoken',
  'token',
  'password',
  'secret',
  'apikey',
  'api_key',
  'rawtext',
  'textcontent',
  'innertext',
]);

export interface TelemetryRedactionOptions {
  readonly maxLength?: number;
  readonly knownNames?: ReadonlyArray<string | null | undefined>;
  readonly maxDepth?: number;
  readonly maxArrayItems?: number;
  readonly maxKeys?: number;
}

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g;
const SECRET_KV_PATTERN = /\b(token|id_?token|access_?token|refresh_?token|api_?key|password|secret|authorization)\s*([=:])\s*(?!Bearer\b)([^\s,&;'"}\]]+)/gi;
const URL_WITH_QUERY_OR_HASH_PATTERN = /(https?:\/\/[^\s'"?#]+)[?#][^\s'"]*/gi;
const PATH_WITH_QUERY_OR_HASH_PATTERN = /(\/[A-Za-z0-9._~/%:-]*)[?#][A-Za-z0-9._~%!$&'()*+,;=:@/?#-]+/g;
const STANDALONE_QUERY_STRING_PATTERN = /\?[A-Za-z0-9_.-]+=[^\s'"]*/g;

const STATIC_ROUTE_KEYWORDS = new Set([
  'admin',
  'agenda',
  'backup',
  'books',
  'catalog',
  'classes',
  'courses',
  'create',
  'create-test',
  'dashboard',
  'drafts',
  'edit',
  'grading',
  'guest-join',
  'guest-results',
  'history',
  'home',
  'homework',
  'import',
  'library',
  'listening-v2',
  'lobby',
  'login',
  'material',
  'material-unavailable',
  'materials',
  'new',
  'practice',
  'profile',
  'reading-v2',
  'reports',
  'result',
  'results',
  'revise',
  'schedule',
  'search',
  'sessions',
  'settings',
  'solo-test',
  'student',
  'students',
  'submission-complete',
  'teacher',
  'test',
  'thcs-test',
  'users',
  'writing',
  'writing-test',
  '__smoke',
]);

const COLLECTION_PARENT_SEGMENTS = new Set([
  'books',
  'classes',
  'courses',
  'drafts',
  'homework',
  'material',
  'material-unavailable',
  'materials',
  'practice',
  'result',
  'results',
  'sessions',
  'solo-test',
  'student',
  'student-feedback',
  'student-quiz',
  'student-results',
  'student-test',
  'student-test-results',
  'student-wait',
  'students',
  'teacher-feedback',
  'teacher-lobby',
  'teacher-quiz',
  'teacher-results',
  'teacher-test',
  'teacher-test-results',
  'teacher-wait',
  'users',
  'writing',
]);

const EXTRA_KNOWN_ROUTE_TEMPLATES: readonly string[] = [
  '/student/solo-test/:materialId',
  '/student/homework/:homeworkId/test',
  '/student/results/:sessionCode',
  '/student',
];

interface ParsedRouteTemplate {
  readonly segments: readonly string[];
  readonly normalizedTemplate: string;
  readonly staticSegmentCount: number;
}

const KNOWN_ROUTE_TEMPLATES: readonly ParsedRouteTemplate[] = (() => {
  const rawTemplates = Array.from(
    new Set<string>([...Object.values(ROUTES), ...EXTRA_KNOWN_ROUTE_TEMPLATES]),
  );

  return rawTemplates
    .map((template) => {
      const cleaned = template.replace(/\/+$/u, '') || '/';
      const segments = cleaned === '/' ? [] : cleaned.slice(1).split('/');
      const normalizedSegments = segments.map((seg) => (seg.startsWith(':') ? ':id' : seg));
      const staticSegmentCount = segments.filter((seg) => !seg.startsWith(':')).length;
      return {
        segments,
        normalizedTemplate: normalizedSegments.length === 0 ? '/' : `/${normalizedSegments.join('/')}`,
        staticSegmentCount,
      };
    })
    .sort((a, b) => {
      if (b.staticSegmentCount !== a.staticSegmentCount) {
        return b.staticSegmentCount - a.staticSegmentCount;
      }
      return b.segments.length - a.segments.length;
    });
})();

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const looksLikeDynamicSegment = (segment: string, parentSegment?: string): boolean => {
  if (!segment || STATIC_ROUTE_KEYWORDS.has(segment.toLowerCase())) {
    return false;
  }
  if (segment === ':id' || segment.startsWith(':')) {
    return true;
  }
  if (parentSegment && COLLECTION_PARENT_SEGMENTS.has(parentSegment.toLowerCase())) {
    return true;
  }
  // UUID v4 or similar hex-dash identifiers
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(segment)) {
    return true;
  }
  // Numeric IDs
  if (/^\d+$/u.test(segment)) {
    return true;
  }
  // Firebase push keys / opaque IDs
  if (/^-[A-Za-z0-9_-]{8,}$/u.test(segment)) {
    return true;
  }
  // Long opaque alphanumeric tokens (>= 20 chars)
  if (/^[A-Za-z0-9_-]{20,}$/u.test(segment)) {
    return true;
  }
  // Mixed alphanumeric IDs containing digits (e.g. ABC123, course_42, draft-9)
  if (/(?=.*\d)[A-Za-z0-9_-]{4,}$/u.test(segment) && !segment.endsWith('-v2')) {
    return true;
  }
  return false;
};

/**
 * Check whether an object key is forbidden from telemetry or audit payloads.
 */
export function isForbiddenTelemetryKey(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  return FORBIDDEN_TELEMETRY_KEYS.has(normalized);
}

/**
 * Strip query string and hash from a URL or pathname string.
 */
export function stripQueryAndHash(rawUrlOrPath: string): string {
  const trimmed = String(rawUrlOrPath || '').trim();
  if (!trimmed) {
    return '';
  }

  let withoutHash = trimmed.split('#')[0] ?? '';
  withoutHash = withoutHash.split('?')[0] ?? '';
  return withoutHash;
}

/**
 * Parameterize dynamic route segments into canonical templates (e.g. `/teacher-test/:id`, `/courses/:id`)
 * while stripping origin, query strings, hashes, emails, and tokens.
 */
export function parameterizeRoutePath(rawUrlOrPath: string, maxLength = 300): string {
  const trimmed = String(rawUrlOrPath || '').trim();
  if (!trimmed) {
    return '/';
  }

  let pathname = stripQueryAndHash(trimmed);

  // Extract pathname if an origin/scheme was supplied
  if (/^https?:\/\//iu.test(pathname)) {
    try {
      pathname = new URL(trimmed).pathname;
    } catch {
      pathname = pathname.replace(/^https?:\/\/[^/]*/iu, '') || '/';
    }
  }

  if (!pathname.startsWith('/')) {
    pathname = `/${pathname}`;
  }

  // Collapse repeated slashes and strip trailing slash (except root)
  pathname = pathname.replace(/\/{2,}/g, '/');
  if (pathname.length > 1) {
    pathname = pathname.replace(/\/+$/u, '');
  }

  const segments = pathname === '/' ? [] : pathname.slice(1).split('/');
  if (segments.length === 0) {
    return '/';
  }

  // Match against known application route templates first (static segments win over params)
  for (const template of KNOWN_ROUTE_TEMPLATES) {
    if (template.segments.length !== segments.length) {
      continue;
    }

    let matched = true;
    for (let i = 0; i < template.segments.length; i += 1) {
      const tplSeg = template.segments[i];
      const pathSeg = segments[i];
      if (!tplSeg || !pathSeg) {
        matched = false;
        break;
      }
      if (!tplSeg.startsWith(':') && tplSeg !== pathSeg) {
        matched = false;
        break;
      }
    }

    if (matched) {
      return template.normalizedTemplate.slice(0, maxLength);
    }
  }

  // Fallback parameterization for dynamic segments outside ROUTES (e.g. `/courses/123`)
  const parameterized = segments.map((segment, index) => {
    const parent = index > 0 ? segments[index - 1] : undefined;
    if (
      EMAIL_PATTERN.test(segment)
      || JWT_PATTERN.test(segment)
      || looksLikeDynamicSegment(segment, parent)
    ) {
      EMAIL_PATTERN.lastIndex = 0;
      JWT_PATTERN.lastIndex = 0;
      return ':id';
    }
    EMAIL_PATTERN.lastIndex = 0;
    JWT_PATTERN.lastIndex = 0;
    return segment;
  });

  return `/${parameterized.join('/')}`.slice(0, maxLength);
}

/**
 * Scrub emails, Bearer/JWT tokens, secret key-value pairs, query strings/hashes,
 * and optional known user/student names from a string.
 */
export function redactTelemetryString(
  raw: string,
  options: TelemetryRedactionOptions = {},
): string {
  let result = String(raw ?? '');
  if (!result) {
    return '';
  }

  // 1. Strip query/hash from full URLs and path-like URLs
  result = result.replace(URL_WITH_QUERY_OR_HASH_PATTERN, '$1');
  result = result.replace(PATH_WITH_QUERY_OR_HASH_PATTERN, '$1');
  result = result.replace(STANDALONE_QUERY_STRING_PATTERN, '');

  // 2. Scrub Bearer tokens and JWTs
  result = result.replace(BEARER_PATTERN, `Bearer ${REDACTED_SECRET}`);
  result = result.replace(JWT_PATTERN, REDACTED_TOKEN);

  // 3. Scrub inline secret assignments (token=..., apiKey:..., password=...)
  result = result.replace(SECRET_KV_PATTERN, `$1$2${REDACTED_SECRET}`);

  // 4. Scrub email addresses
  result = result.replace(EMAIL_PATTERN, REDACTED_EMAIL);

  // 5. Scrub known student/user names when supplied
  if (options.knownNames && options.knownNames.length > 0) {
    const uniqueNames = Array.from(
      new Set(
        options.knownNames
          .filter((name): name is string => typeof name === 'string')
          .map((name) => name.trim())
          .filter((name) => name.length >= 2),
      ),
    ).sort((a, b) => b.length - a.length);

    for (const name of uniqueNames) {
      const nameRegex = new RegExp(escapeRegExp(name), 'gi');
      result = result.replace(nameRegex, REDACTED_NAME);
    }
  }

  if (typeof options.maxLength === 'number' && options.maxLength >= 0 && result.length > options.maxLength) {
    return result.slice(0, options.maxLength);
  }

  return result;
}

/**
 * Raw DOM text may contain student names, emails, or essay answers.
 * Never emit raw DOM text in telemetry.
 */
export function scrubRawDomText(_rawDomText: string): string {
  return REDACTED_DOM_TEXT;
}

const SAFE_TESTID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/u;
const SAFE_ROLE_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/u;
const SAFE_DESCRIPTOR_PATTERN = /^[a-z][a-z0-9_-]{0,31}(?:\[data-testid="[A-Za-z0-9_.:-]{1,64}"\])?$/u;
const SAFE_SLUG_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/u;

const resolveElementRole = (element: Element): string => {
  const explicitRole = element.getAttribute('role')?.trim().toLowerCase() ?? '';
  if (explicitRole && SAFE_ROLE_PATTERN.test(explicitRole)) {
    return explicitRole;
  }

  const tag = element.tagName.toLowerCase();
  if (tag === 'button') return 'button';
  if (tag === 'a') return 'link';
  if (tag === 'form') return 'form';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return 'textbox';
  return 'element';
};

/**
 * Build a privacy-safe breadcrumb descriptor for a DOM element using ONLY
 * its role and `data-testid` attribute — never `textContent`, `innerText`, or raw attributes.
 */
export function extractSafeElementDescriptor(element: Element): string {
  const role = resolveElementRole(element);
  const rawTestId = element.getAttribute('data-testid')?.trim() ?? '';

  if (rawTestId) {
    const scrubbedTestId = redactTelemetryString(rawTestId, { maxLength: 64 });
    if (
      SAFE_TESTID_PATTERN.test(scrubbedTestId)
      && !scrubbedTestId.includes(REDACTED_EMAIL)
      && !scrubbedTestId.includes(REDACTED_TOKEN)
    ) {
      return `${role}[data-testid="${scrubbedTestId}"]`;
    }
  }

  return role;
}

/**
 * Sanitize a breadcrumb target based on its event type.
 * - `navigation` -> parameterized route template (no query/hash/IDs/PII)
 * - `click` / `submit` -> safe role / `data-testid` / identifier token only (no raw DOM text, emails, or tokens)
 */
export function redactBreadcrumbTarget(
  type: 'navigation' | 'click' | 'submit',
  rawTarget: string,
): string {
  if (type === 'navigation') {
    return parameterizeRoutePath(rawTarget, 120);
  }

  const trimmed = String(rawTarget || '').trim();
  const fallback = type === 'submit' ? 'form' : 'element';
  if (!trimmed) {
    return fallback;
  }

  // Reject any target containing emails, Bearer/JWT tokens, or query strings
  if (
    EMAIL_PATTERN.test(trimmed)
    || BEARER_PATTERN.test(trimmed)
    || JWT_PATTERN.test(trimmed)
    || /[?#]/u.test(trimmed)
  ) {
    EMAIL_PATTERN.lastIndex = 0;
    BEARER_PATTERN.lastIndex = 0;
    JWT_PATTERN.lastIndex = 0;
    return fallback;
  }
  EMAIL_PATTERN.lastIndex = 0;
  BEARER_PATTERN.lastIndex = 0;
  JWT_PATTERN.lastIndex = 0;

  if (SAFE_DESCRIPTOR_PATTERN.test(trimmed)) {
    return trimmed;
  }

  if (SAFE_SLUG_PATTERN.test(trimmed)) {
    return trimmed;
  }

  // Freeform / raw DOM text with spaces or punctuation is never emitted
  return fallback;
}

/**
 * Recursively redact an arbitrary telemetry value:
 * - Strips forbidden PII / answer / secret keys from objects
 * - Strips `undefined` entries (RTDB rejects undefined)
 * - Scrubs strings for emails, Bearer/JWT tokens, query strings, and known names
 * - Bounds recursion depth, array length, object key count, and string lengths
 */
export function redactTelemetryValue(
  value: unknown,
  options: TelemetryRedactionOptions = {},
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  const maxDepth = options.maxDepth ?? 4;
  const maxArrayItems = options.maxArrayItems ?? 20;
  const maxKeys = options.maxKeys ?? 30;
  const maxStringLength = options.maxLength ?? 500;

  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === 'string') {
    return redactTelemetryString(value, {
      maxLength: maxStringLength,
      knownNames: options.knownNames,
    });
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value !== 'object') {
    return null;
  }

  if (depth >= maxDepth || seen.has(value)) {
    return '[TRUNCATED]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value
      .slice(0, maxArrayItems)
      .map((entry) => (
        entry === undefined
          ? null
          : redactTelemetryValue(entry, options, depth + 1, seen)
      ));
  }

  const output: Record<string, unknown> = {};
  let keptKeys = 0;

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (keptKeys >= maxKeys) {
      break;
    }
    if (entry === undefined || isForbiddenTelemetryKey(key)) {
      continue;
    }
    output[key] = redactTelemetryValue(entry, options, depth + 1, seen);
    keptKeys += 1;
  }

  return output;
}

/**
 * Redact a plain record object for safe inclusion in telemetry `contextData` or audit `details`.
 */
export function redactTelemetryObject(
  input: Record<string, unknown> | null | undefined,
  options: TelemetryRedactionOptions = {},
): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const redacted = redactTelemetryValue(input, options, 0, new WeakSet());
  return (redacted && typeof redacted === 'object' && !Array.isArray(redacted))
    ? (redacted as Record<string, unknown>)
    : {};
}
