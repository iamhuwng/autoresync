import React from 'react';
import { Navigate, type RouteObject } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { COMPAT_ROUTE_PATHS, ROUTES } from '../constants/routes';
import { ROUTE_SECURITY_CONFIG, type UserRole } from '../config/routeSecurity';
import { resolveFeatureFromRoute } from '../config/featureRegistry';
import { createPublicRoutes } from './PublicRoutes';
import { createAuthenticatedRoutes } from './AuthenticatedRoutes';
import { adminRoutes } from './adminRoutes';
import { createTeacherRoutes } from './teacherRoutes';
import { studentRoutes } from './studentRoutes';

interface FlattenedRouteEntry {
  path: string;
  wildcardScope?: string;
  redirectTargets: string[];
}

function normalizePath(p: string): string {
  const collapsed = p.replace(/\/+/g, '/');
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;
}

function joinRoutePath(parent: string, child?: string): string {
  if (!child) return normalizePath(parent || '/');
  if (child.startsWith('/')) return normalizePath(child);
  return normalizePath(parent && parent !== '/' ? `${parent}/${child}` : `/${child}`);
}

function extractNavigateTargets(node: React.ReactNode, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    node.forEach((child) => extractNavigateTargets(child, out));
    return out;
  }
  if (!React.isValidElement(node)) return out;
  if (node.type === Navigate) {
    const to = (node.props as { to?: string | { pathname?: string } }).to;
    const raw = typeof to === 'string' ? to : to?.pathname;
    if (typeof raw === 'string') {
      const pathname = new URL(raw, 'http://localhost').pathname;
      out.push(normalizePath(pathname));
    }
  }
  const children = (node.props as { children?: React.ReactNode }).children;
  if (children !== undefined) extractNavigateTargets(children, out);
  return out;
}

function flattenRouteObjects(
  routes: RouteObject[],
  parentPath = '',
  result = { paths: [] as FlattenedRouteEntry[], wildcards: [] as FlattenedRouteEntry[] },
) {
  for (const route of routes) {
    if (route.path === '*') {
      const scope = parentPath && parentPath !== '/' ? `${normalizePath(parentPath)}/*` : '*';
      result.wildcards.push({
        path: scope,
        wildcardScope: scope,
        redirectTargets: extractNavigateTargets(route.element),
      });
      continue;
    }
    if (route.index) {
      result.paths.push({
        path: normalizePath(parentPath || '/'),
        redirectTargets: extractNavigateTargets(route.element),
      });
      continue;
    }
    const current = route.path ? joinRoutePath(parentPath, route.path) : parentPath;
    if (route.children?.length) {
      flattenRouteObjects(route.children, current, result);
    } else if (current) {
      result.paths.push({
        path: current,
        redirectTargets: extractNavigateTargets(route.element),
      });
    }
  }
  return result;
}

describe('route manifest bidirectional parity', () => {
  const publicFlat = flattenRouteObjects(createPublicRoutes(false));
  const authFlat = flattenRouteObjects(createAuthenticatedRoutes());
  const adminFlat = flattenRouteObjects(adminRoutes);
  const teacherEnabledFlat = flattenRouteObjects(
    createTeacherRoutes({ exposeReadingV2StudioRoutes: true, exposeMaterialBookEditorRoutes: true }),
  );
  const teacherDisabledFlat = flattenRouteObjects(
    createTeacherRoutes({ exposeReadingV2StudioRoutes: false, exposeMaterialBookEditorRoutes: false }),
  );
  const studentFlat = flattenRouteObjects(studentRoutes);

  const mountedPaths = new Set<string>([
    ...publicFlat.paths.map((e) => e.path),
    ...authFlat.paths.map((e) => e.path),
    ...adminFlat.paths.map((e) => e.path),
    ...teacherEnabledFlat.paths.map((e) => e.path),
    ...studentFlat.paths.map((e) => e.path),
  ]);

  const declaredRoutePaths = new Set<string>([
    ...Object.values(ROUTES),
    ...COMPAT_ROUTE_PATHS,
  ]);

  it('invariant 1: every non-smoke path in ROUTES is mounted in the real route tree (zero ghost routes)', () => {
    const unmounted = Object.entries(ROUTES)
      .filter(([, path]) => !path.startsWith('/__smoke/'))
      .filter(([, path]) => !mountedPaths.has(path))
      .map(([name, path]) => `${name} (${path})`);

    expect(unmounted).toEqual([]);
  });

  it('invariant 2: every mounted path is registered in ROUTES or COMPAT_ROUTE_PATHS', () => {
    const unregistered = Array.from(mountedPaths).filter((path) => !declaredRoutePaths.has(path));
    expect(unregistered).toEqual([]);
  });

  it('invariant 3: every mounted path has a ROUTE_SECURITY_CONFIG policy and resolves to a FeatureId', () => {
    const missingSecurity = Array.from(mountedPaths).filter((path) => !ROUTE_SECURITY_CONFIG[path]);
    expect(missingSecurity).toEqual([]);

    const missingFeature = Array.from(mountedPaths).filter((path) => {
      const concrete = path.replace(/:[^/]+/g, 'sample-id');
      return resolveFeatureFromRoute(concrete) === null;
    });
    expect(missingFeature).toEqual([]);
  });

  it('invariant 4: every key in ROUTE_SECURITY_CONFIG is mounted in the real route tree (zero orphan policies)', () => {
    const orphans = Object.keys(ROUTE_SECURITY_CONFIG).filter((path) => !mountedPaths.has(path));
    expect(orphans).toEqual([]);
  });

  it('invariant 5: role catch-alls and explicit <Navigate> targets exist and permit the owning role', () => {
    expect(adminFlat.wildcards).toEqual([
      { path: '*', wildcardScope: '*', redirectTargets: [ROUTES.ADMIN_OVERVIEW] },
    ]);

    expect(teacherEnabledFlat.wildcards).toEqual([
      { path: '*', wildcardScope: '*', redirectTargets: [ROUTES.TEACHER_HOME] },
    ]);
    expect(teacherDisabledFlat.wildcards).toEqual([
      { path: '*', wildcardScope: '*', redirectTargets: [ROUTES.TEACHER_HOME] },
    ]);

    expect(studentFlat.wildcards).toEqual([
      { path: '/student/*', wildcardScope: '/student/*', redirectTargets: [ROUTES.STUDENT_DASHBOARD] },
      { path: '*', wildcardScope: '*', redirectTargets: [ROUTES.STUDENT_DASHBOARD] },
    ]);

    const roleTrees: Array<{ name: string; role: UserRole; entries: FlattenedRouteEntry[] }> = [
      { name: 'adminRoutes', role: 'super_admin', entries: [...adminFlat.paths, ...adminFlat.wildcards] },
      { name: 'teacherRoutes(enabled)', role: 'teacher', entries: [...teacherEnabledFlat.paths, ...teacherEnabledFlat.wildcards] },
      { name: 'teacherRoutes(disabled)', role: 'teacher', entries: [...teacherDisabledFlat.paths, ...teacherDisabledFlat.wildcards] },
      { name: 'studentRoutes', role: 'student', entries: [...studentFlat.paths, ...studentFlat.wildcards] },
    ];

    for (const tree of roleTrees) {
      const redirects = tree.entries.filter((entry) => entry.redirectTargets.length > 0);
      expect(redirects.length).toBeGreaterThan(0);

      for (const entry of redirects) {
        for (const target of entry.redirectTargets) {
          expect(mountedPaths.has(target), `${tree.name} redirect ${entry.path} -> ${target} must be mounted`).toBe(true);
          const policy = ROUTE_SECURITY_CONFIG[target];
          expect(policy, `${tree.name} redirect target ${target} must have security policy`).toBeDefined();
          expect(
            policy?.allowedRoles.includes(tree.role),
            `${tree.name} redirect ${entry.path} -> ${target} must allow role ${tree.role}`,
          ).toBe(true);
        }
      }
    }
  });
});
