/**
 * Route Security Configuration
 *
 * Centralized security policy for all application routes, derived directly from
 * `ROUTE_MANIFEST` and `COMPAT_ROUTE_MANIFEST` in `src/constants/routeManifest.ts`.
 *
 * @security This file should be reviewed in any PR that modifies route security policies
 */

import {
  COMPAT_ROUTE_MANIFEST,
  ROUTE_MANIFEST,
  type RouteAccessLevel,
  type RouteManifestEntry,
  type UserRole,
} from '../constants/routeManifest.ts';

// =============================================================================
// TYPE DEFINITIONS
// =============================================================================

export type { UserRole, RouteAccessLevel };

export interface RouteSecurityConfig {
  path: string;
  accessLevel: RouteAccessLevel;
  allowedRoles: UserRole[];
  allowPostLoginRedirect?: boolean;
  requiresOwnership?: boolean; // For routes with :userId or similar params
  ownershipField?: string; // Field to check for ownership (e.g., 'studentId', 'teacherId')
  description?: string;
}

// =============================================================================
// SECURITY POLICY (DERIVED FROM ROUTE_MANIFEST + COMPAT_ROUTE_MANIFEST)
// =============================================================================

function buildRouteSecurityConfig(
  entries: readonly RouteManifestEntry[],
): Record<string, RouteSecurityConfig> {
  const configMap: Record<string, RouteSecurityConfig> = {};

  for (const entry of entries) {
    if (entry.roleScope === 'smoke') {
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(configMap, entry.path)) {
      throw new Error(`Duplicate route security path in manifest: ${entry.path}`);
    }

    const config: RouteSecurityConfig = {
      path: entry.path,
      accessLevel: entry.accessLevel,
      allowedRoles: [...entry.allowedRoles],
    };

    if (entry.allowPostLoginRedirect !== undefined) {
      config.allowPostLoginRedirect = entry.allowPostLoginRedirect;
    }
    if (entry.requiresOwnership !== undefined) {
      config.requiresOwnership = entry.requiresOwnership;
    }
    if (entry.ownershipField !== undefined) {
      config.ownershipField = entry.ownershipField;
    }
    if (entry.description !== undefined) {
      config.description = entry.description;
    }

    configMap[entry.path] = config;
  }

  return configMap;
}

const ALL_MANIFEST_ENTRIES: readonly RouteManifestEntry[] = [
  ...Object.values(ROUTE_MANIFEST),
  ...Object.values(COMPAT_ROUTE_MANIFEST),
];

export const ROUTE_SECURITY_CONFIG: Record<string, RouteSecurityConfig> =
  buildRouteSecurityConfig(ALL_MANIFEST_ENTRIES);

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Check if a role is allowed to access a route
 */
export const isRoleAllowed = (route: string, role: UserRole): boolean => {
  const config = ROUTE_SECURITY_CONFIG[route];
  if (!config) {
    console.warn(`[Security] Unknown route: ${route}`);
    return false;
  }
  return config.allowedRoles.includes(role);
};

export interface PostLoginRedirectLocation {
  pathname: string;
  search?: string;
  hash?: string;
}

const DISALLOWED_POST_LOGIN_PATHS = new Set([
  '/',
  '/login',
  '/access-denied',
  '/blocked',
]);

/**
 * Live-session runtime routes require the `sessionService.setPlayerData()` handshake
 * and pre-navigation active-session check (`navigation.md` Rules 2 & 4). Never
 * auto-redirect straight into them from LoginPage without running that handshake.
 */
const HANDSHAKE_REQUIRED_PATTERNS = new Set(
  ALL_MANIFEST_ENTRIES
    .filter((entry) => entry.requiresHandshake === true)
    .map((entry) => entry.path),
);

function matchesRoutePattern(pattern: string, pathname: string): boolean {
  const patternSegments = pattern.split('/').filter(Boolean);
  const pathSegments = pathname.split('/').filter(Boolean);
  if (patternSegments.length !== pathSegments.length) {
    return false;
  }
  for (let i = 0; i < patternSegments.length; i += 1) {
    const patternSeg = patternSegments[i];
    const pathSeg = pathSegments[i];
    if (patternSeg.startsWith(':')) {
      if (!pathSeg) return false;
      continue;
    }
    if (patternSeg !== pathSeg) {
      return false;
    }
  }
  return true;
}

function findMatchingRouteSecurityConfig(pathname: string): RouteSecurityConfig | null {
  const exact = ROUTE_SECURITY_CONFIG[pathname];
  if (exact) return exact;

  for (const config of Object.values(ROUTE_SECURITY_CONFIG)) {
    if (config.path.includes(':') && matchesRoutePattern(config.path, pathname)) {
      return config;
    }
  }
  return null;
}

/**
 * Validate and resolve a post-login redirect target (CJ-3).
 *
 * Accepts either a structured location `{ pathname, search, hash }` or a legacy string.
 * Rejects external/protocol-relative URLs, login/root/error routes, and routes not
 * explicitly allowed for the authenticated user's role in `ROUTE_SECURITY_CONFIG`.
 */
export const resolvePostLoginRedirectTarget = (
  from: PostLoginRedirectLocation | string | null | undefined,
  role: UserRole | string | null | undefined,
): string | null => {
  if (!from || !role) return null;

  let rawPathname = '';
  let rawSearch = '';
  let rawHash = '';

  if (typeof from === 'string') {
    const trimmed = from.trim();
    if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\') || /[\r\n]/.test(trimmed)) {
      return null;
    }
    try {
      const parsed = new URL(trimmed, 'http://localhost');
      if (parsed.origin !== 'http://localhost') return null;
      rawPathname = parsed.pathname;
      rawSearch = parsed.search;
      rawHash = parsed.hash;
    } catch {
      return null;
    }
  } else if (typeof from === 'object' && typeof from.pathname === 'string') {
    rawPathname = from.pathname.trim();
    rawSearch = typeof from.search === 'string' ? from.search : '';
    rawHash = typeof from.hash === 'string' ? from.hash : '';
  } else {
    return null;
  }

  if (
    !rawPathname.startsWith('/')
    || rawPathname.startsWith('//')
    || rawPathname.includes('\\')
    || /[\r\n]/.test(rawPathname)
    || /[\r\n]/.test(rawSearch)
    || /[\r\n]/.test(rawHash)
  ) {
    return null;
  }

  const normalizedSearch = rawSearch && !rawSearch.startsWith('?') ? `?${rawSearch}` : rawSearch;
  const normalizedHash = rawHash && !rawHash.startsWith('#') ? `#${rawHash}` : rawHash;
  const candidate = `${rawPathname}${normalizedSearch}${normalizedHash}`;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(candidate, 'http://localhost');
  } catch {
    return null;
  }

  if (parsedUrl.origin !== 'http://localhost') {
    return null;
  }

  const normalizedPathname = parsedUrl.pathname.length > 1
    ? parsedUrl.pathname.replace(/\/+$/, '')
    : parsedUrl.pathname;

  if (DISALLOWED_POST_LOGIN_PATHS.has(normalizedPathname)) {
    return null;
  }

  const matchedConfig = findMatchingRouteSecurityConfig(normalizedPathname);
  if (!matchedConfig || (matchedConfig.accessLevel === 'public' && !matchedConfig.allowPostLoginRedirect)) {
    return null;
  }

  if (HANDSHAKE_REQUIRED_PATTERNS.has(matchedConfig.path)) {
    return null;
  }

  if (!matchedConfig.allowedRoles.includes(role as UserRole)) {
    return null;
  }

  // AuthenticatedRoutes only mounts AdminRoleRoutes (plus shared /profile & /result/:resultId)
  // for super_admin, so never redirect super_admin to teacher routes such as /lobby.
  if (
    role === 'super_admin'
    && matchedConfig.path !== '/admin'
    && !matchedConfig.path.startsWith('/admin/')
    && matchedConfig.path !== '/profile'
    && matchedConfig.path !== '/result/:resultId'
  ) {
    return null;
  }

  return `${normalizedPathname}${parsedUrl.search}${parsedUrl.hash}`;
};

/**
 * Get allowed roles for a route
 */
export const getAllowedRoles = (route: string): UserRole[] => {
  return ROUTE_SECURITY_CONFIG[route]?.allowedRoles || [];
};

/**
 * Check if route requires ownership validation
 */
export const requiresOwnershipCheck = (route: string): boolean => {
  return ROUTE_SECURITY_CONFIG[route]?.requiresOwnership || false;
};

/**
 * Get all unprotected routes (for security audits)
 */
export const getUnprotectedRoutes = (): string[] => {
  return Object.entries(ROUTE_SECURITY_CONFIG)
    .filter(([_, config]) => config.accessLevel === 'public')
    .map(([path]) => path);
};

/**
 * Get routes with security warnings
 */
export const getSecurityWarnings = (): RouteSecurityConfig[] => {
  return Object.values(ROUTE_SECURITY_CONFIG)
    .filter(config => config.description?.includes('⚠️'));
};

/**
 * Validate route-role mapping against App.jsx routes
 * Call this during development to detect mismatches
 */
export const validateRouteSecurity = (
  appRoutes: Array<{ path: string; allowedRoles?: string[] }>
): { valid: boolean; errors: string[] } => {
  const errors: string[] = [];

  for (const appRoute of appRoutes) {
    const config = ROUTE_SECURITY_CONFIG[appRoute.path];

    if (!config) {
      errors.push(`Route ${appRoute.path} not in security config`);
      continue;
    }

    if (appRoute.allowedRoles) {
      const configRoles = new Set(config.allowedRoles);
      const appRoles = new Set(appRoute.allowedRoles);

      for (const role of appRoute.allowedRoles) {
        if (!configRoles.has(role as UserRole)) {
          errors.push(`Route ${appRoute.path}: App allows '${role}' but config doesn't`);
        }
      }

      for (const role of config.allowedRoles) {
        if (!appRoles.has(role)) {
          errors.push(`Route ${appRoute.path}: Config allows '${role}' but App doesn't`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
};

// =============================================================================
// SECURITY AUDIT HELPERS
// =============================================================================

/**
 * Print security summary to console (development only)
 */
export const printSecuritySummary = (): void => {
  if (process.env.NODE_ENV !== 'development') return;

  console.group('🔒 Route Security Summary');

  const publicRoutes = Object.entries(ROUTE_SECURITY_CONFIG)
    .filter(([_, c]) => c.accessLevel === 'public').length;
  const protectedRoutes = Object.entries(ROUTE_SECURITY_CONFIG)
    .filter(([_, c]) => c.accessLevel === 'role-restricted').length;
  const warningRoutes = getSecurityWarnings().length;

  console.log(`📊 Total Routes: ${Object.keys(ROUTE_SECURITY_CONFIG).length}`);
  console.log(`🌐 Public: ${publicRoutes}`);
  console.log(`🔐 Protected: ${protectedRoutes}`);
  console.log(`⚠️ Warnings: ${warningRoutes}`);

  if (warningRoutes > 0) {
    console.group('⚠️ Routes with Warnings:');
    getSecurityWarnings().forEach(r => console.log(`  - ${r.path}: ${r.description}`));
    console.groupEnd();
  }

  console.groupEnd();
};

export default ROUTE_SECURITY_CONFIG;
