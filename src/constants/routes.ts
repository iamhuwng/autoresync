/**
 * Central Route Definitions
 * Single source of truth derived from `ROUTE_MANIFEST`
 *
 * Usage:
 *   import { ROUTES, buildRoute } from '@/constants/routes';
 *   const path = buildRoute('STUDENT_PRACTICE', { materialId: 'mat-123' });
 */

import {
  COMPAT_ROUTE_MANIFEST,
  LEGACY_REDIRECTS,
  ROUTE_MANIFEST,
} from './routeManifest.ts';

// Type-safe route names and path literals derived from the manifest
export type RouteName = keyof typeof ROUTE_MANIFEST;
export type RoutePath<R extends RouteName> = (typeof ROUTE_MANIFEST)[R]['path'];

export const ROUTES = Object.fromEntries(
  Object.entries(ROUTE_MANIFEST).map(([key, entry]) => [key, entry.path]),
) as { readonly [K in RouteName]: (typeof ROUTE_MANIFEST)[K]['path'] };

/**
 * Mounted compatibility / alias route templates that intentionally stay mounted
 * without adding duplicate canonical `ROUTES` constants.
 */
export const COMPAT_ROUTE_PATHS: readonly string[] = Object.values(COMPAT_ROUTE_MANIFEST).map(
  (entry) => entry.path,
);

/**
 * Retired historical route templates handled exclusively by `LEGACY_REDIRECTS`
 * and `<LegacyRedirectRoute />`. Excluded from canonical `ROUTES`.
 */
export const LEGACY_REDIRECT_PATHS: readonly string[] = Object.values(LEGACY_REDIRECTS).map(
  (entry) => entry.from,
);

// Route parameters interface (dynamic / wide RouteName callers & extractParams return shape)
export interface RouteParams {
  sessionCode?: string;
  gameSessionId?: string;
  testId?: string;
  id?: string;
  classId?: string;
  studentId?: string;
  teacherId?: string; // For filtering students by teacher
  courseId?: string;
  // PRD-0016: Homework & Solo Study
  homeworkId?: string;
  materialId?: string;
  resultId?: string;
  // PRD-0022: Draft Management
  draftId?: string;
  // PRD-0030: IELTS Writing
  submissionId?: string;
  bookId?: string;
}

export type RouteQueryValue = string | number | boolean | null | undefined;

export interface BuildRouteOptions {
  query?: Record<string, RouteQueryValue>;
  hash?: string;
  strict?: boolean;
}

export type ExtractRouteParamNames<Path extends string> =
  Path extends `${string}:${infer Param}/${infer Rest}`
    ? Param | ExtractRouteParamNames<`/${Rest}`>
    : Path extends `${string}:${infer Param}`
      ? Param
      : never;

export type BuildRouteArgs<R extends RouteName> =
  [RouteName] extends [R]
    ? [params?: RouteParams, options?: BuildRouteOptions]
    : [ExtractRouteParamNames<RoutePath<R>>] extends [never]
      ? [params?: Record<string, never>, options?: BuildRouteOptions]
      : [
          params: { readonly [K in ExtractRouteParamNames<RoutePath<R>>]: string },
          options?: BuildRouteOptions,
        ];

const UNRESOLVED_PARAM_PATTERN = /\/:[A-Za-z0-9_]+(?=\/|\?|#|$)/;

/**
 * Build a route path with single-pass URI-encoded parameters and optional query/hash.
 * @param route - Route name from ROUTES constant
 * @param args - Required route parameters (for parameterized routes) and optional build options
 * @returns Complete route path with parameters injected
 *
 * @example
 * buildRoute('STUDENT_PRACTICE', { materialId: 'mat-123' })
 * // Returns: '/student/practice/mat-123'
 */
export function buildRoute<R extends RouteName>(route: R, ...args: BuildRouteArgs<R>): string;
export function buildRoute(
  route: RouteName,
  params?: RouteParams,
  options?: BuildRouteOptions,
): string {
  const template: string | undefined = ROUTES[route];
  if (typeof template !== 'string' || template.length === 0) {
    if (options?.strict === true) {
      throw new Error(`Unknown route name: ${String(route)}`);
    }
    return '';
  }

  const basePath = template.replace(/:([A-Za-z0-9_]+)/g, (match, key: string) => {
    if (!params) return match;
    const value = params[key as keyof RouteParams];
    if (value === undefined || value === null || String(value).trim() === '') return match;
    return encodeURIComponent(String(value));
  });

  if (options?.strict === true && UNRESOLVED_PARAM_PATTERN.test(basePath)) {
    throw new Error(`Missing required route params for ${route}: ${basePath}`);
  }

  let path = basePath;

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
      path = `${path}${path.includes('?') ? '&' : '?'}${queryString}`;
    }
  }

  if (typeof options?.hash === 'string' && options.hash.length > 0) {
    if (/[\r\n]/.test(options.hash)) {
      throw new Error('Route hash must not contain line breaks');
    }
    const normalizedHash = options.hash.replace(/^#/, '');
    if (normalizedHash.length > 0) {
      path = `${path}#${normalizedHash}`;
    }
  }

  return path;
}

/**
 * Extract parameters from a concrete path against an arbitrary route template.
 */
export const extractParamsFromTemplate = (
  template: string,
  path: string,
): RouteParams | null => {
  const templateParts = template.split('/');
  const pathParts = path.split('/');

  if (templateParts.length !== pathParts.length) {
    return null;
  }

  const params: RouteParams = {};

  for (let i = 0; i < templateParts.length; i++) {
    const templatePart = templateParts[i];
    const pathPart = pathParts[i];

    if (templatePart === '' && pathPart === '') continue;
    if (!templatePart || !pathPart) return null;
    if (pathPart.includes('?') || pathPart.includes('#')) return null;

    if (templatePart.startsWith(':')) {
      const paramName = templatePart.slice(1) as keyof RouteParams;
      params[paramName] = pathPart;
    } else if (templatePart !== pathPart) {
      return null;
    }
  }

  return params;
};

/**
 * Extract parameters from a route path
 * @param route - Route name
 * @param path - Actual path to extract from
 * @returns Extracted parameters or null if no match
 *
 * @example
 * extractParams('STUDENT_PRACTICE', '/student/practice/mat-123')
 * // Returns: { materialId: 'mat-123' }
 */
export const extractParams = (
  route: RouteName,
  path: string
): RouteParams | null => {
  return extractParamsFromTemplate(ROUTES[route], path);
};

/**
 * Check if a path matches a route pattern
 * @param route - Route name to check against
 * @param path - Path to validate
 * @returns True if path matches route pattern
 */
export const matchesRoute = (route: RouteName, path: string): boolean => {
  return extractParams(route, path) !== null;
};
