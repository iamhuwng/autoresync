import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { Navigate, type RouteObject } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { COMPAT_ROUTE_PATHS, LEGACY_REDIRECT_PATHS, ROUTES } from '../constants/routes';
import {
  COMPAT_ROUTE_MANIFEST,
  LEGACY_REDIRECTS,
  NON_MANIFEST_SMOKE_ROUTES,
  ROUTE_MANIFEST,
  type LegacyRedirectEntry,
} from '../constants/routeManifest';
import { ROUTE_SECURITY_CONFIG, type UserRole } from '../config/routeSecurity';
import { FEATURE_REGISTRY, resolveFeatureFromRoute, type FeatureId } from '../config/featureRegistry';
import { hasPermission } from '../config/roleHierarchy';
import type { UserRole as HierarchyRole } from '../types/security.types';
import PrivateRoute from '../components/PrivateRoute.jsx';
import LegacyRedirectRoute from './LegacyRedirectRoute';
import { createPublicRoutes } from './PublicRoutes';
import { createAuthenticatedRoutes } from './AuthenticatedRoutes';
import { adminRoutes } from './adminRoutes';
import { createTeacherRoutes } from './teacherRoutes';
import { studentRoutes } from './studentRoutes';

interface FlattenedRouteEntry {
  path: string;
  wildcardScope?: string;
  redirectTargets: string[];
  privateRouteGuards: HierarchyRole[][];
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
  } else if (node.type === LegacyRedirectRoute) {
    const entry = (node.props as { entry?: LegacyRedirectEntry }).entry;
    if (entry && Object.prototype.hasOwnProperty.call(ROUTES, entry.to)) {
      out.push(normalizePath(ROUTES[entry.to]));
    }
  }
  const children = (node.props as { children?: React.ReactNode }).children;
  if (children !== undefined) extractNavigateTargets(children, out);
  return out;
}

function extractPrivateRouteGuards(
  node: React.ReactNode,
  out: HierarchyRole[][] = [],
): HierarchyRole[][] {
  if (Array.isArray(node)) {
    node.forEach((child) => extractPrivateRouteGuards(child, out));
    return out;
  }
  if (!React.isValidElement(node)) return out;
  if (node.type === PrivateRoute) {
    const allowed = (node.props as { allowedRoles?: HierarchyRole[] }).allowedRoles ?? [];
    out.push([...allowed]);
  }
  const children = (node.props as { children?: React.ReactNode }).children;
  if (children !== undefined) extractPrivateRouteGuards(children, out);
  return out;
}

function flattenRouteObjects(
  routes: RouteObject[],
  parentPath = '',
  parentGuards: HierarchyRole[][] = [],
  result = { paths: [] as FlattenedRouteEntry[], wildcards: [] as FlattenedRouteEntry[] },
) {
  for (const route of routes) {
    const currentGuards = [...parentGuards, ...extractPrivateRouteGuards(route.element)];

    if (route.path === '*') {
      const scope = parentPath && parentPath !== '/' ? `${normalizePath(parentPath)}/*` : '*';
      result.wildcards.push({
        path: scope,
        wildcardScope: scope,
        redirectTargets: extractNavigateTargets(route.element),
        privateRouteGuards: currentGuards,
      });
      continue;
    }
    if (route.index) {
      result.paths.push({
        path: normalizePath(parentPath || '/'),
        redirectTargets: extractNavigateTargets(route.element),
        privateRouteGuards: currentGuards,
      });
      continue;
    }
    const current = route.path ? joinRoutePath(parentPath, route.path) : parentPath;
    if (route.children?.length) {
      flattenRouteObjects(route.children, current, currentGuards, result);
    } else if (current) {
      result.paths.push({
        path: current,
        redirectTargets: extractNavigateTargets(route.element),
        privateRouteGuards: currentGuards,
      });
    }
  }
  return result;
}

function findMatchingFeatures(concretePath: string): FeatureId[] {
  const matches = new Set<FeatureId>();
  const normalized = concretePath.length > 1 ? concretePath.replace(/\/+$/u, '') : concretePath || '/';
  for (const feature of FEATURE_REGISTRY) {
    for (const pattern of feature.routes) {
      const regex = new RegExp(`^${pattern.replace(/:[^/]+/g, '[^/]+')}$`);
      if (regex.test(normalized)) {
        matches.add(feature.id);
      }
    }
  }
  return Array.from(matches);
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('route manifest bidirectional parity', () => {
  const publicFlat = flattenRouteObjects(createPublicRoutes(false));
  const publicWithSmokeFlat = flattenRouteObjects(createPublicRoutes(true));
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
    ...teacherDisabledFlat.paths.map((e) => e.path),
    ...studentFlat.paths.map((e) => e.path),
  ]);

  const declaredRoutePaths = new Set<string>([
    ...Object.values(ROUTES),
    ...COMPAT_ROUTE_PATHS,
    ...LEGACY_REDIRECT_PATHS,
  ]);

  it('invariant 1: every non-smoke path in ROUTES is mounted in the real route tree (zero ghost routes)', () => {
    const unmounted = Object.entries(ROUTES)
      .filter(([, routePath]) => !routePath.startsWith('/__smoke/'))
      .filter(([, routePath]) => !mountedPaths.has(routePath))
      .map(([name, routePath]) => `${name} (${routePath})`);

    expect(unmounted).toEqual([]);
  });

  it('invariant 2: every mounted path (including teacherDisabledFlat) is registered in ROUTES, COMPAT_ROUTE_PATHS, or LEGACY_REDIRECT_PATHS', () => {
    const unregistered = Array.from(mountedPaths).filter((routePath) => !declaredRoutePaths.has(routePath));
    expect(unregistered).toEqual([]);

    const disabledOnlyUnregistered = teacherDisabledFlat.paths
      .map((entry) => entry.path)
      .filter((routePath) => !declaredRoutePaths.has(routePath));
    expect(disabledOnlyUnregistered).toEqual([]);
  });

  it('invariant 2b: createPublicRoutes(true) smoke routes match the finite 12-route manifest + NON_MANIFEST_SMOKE_ROUTES set', () => {
    const mountedSmokePaths = publicWithSmokeFlat.paths
      .map((entry) => entry.path)
      .filter((routePath) => routePath.startsWith('/__smoke/'))
      .sort();

    const registeredSmokePaths = [
      ...Object.values(ROUTE_MANIFEST)
        .filter((entry) => entry.roleScope === 'smoke')
        .map((entry) => entry.path),
      ...NON_MANIFEST_SMOKE_ROUTES.map((entry) => entry.path),
    ].sort();

    expect(registeredSmokePaths).toHaveLength(12);
    expect(mountedSmokePaths).toEqual(registeredSmokePaths);
  });

  it('invariant 3: every mounted path (including teacherDisabledFlat) has a ROUTE_SECURITY_CONFIG policy and resolves to a FeatureId', () => {
    const missingSecurity = Array.from(mountedPaths).filter((routePath) => !ROUTE_SECURITY_CONFIG[routePath]);
    expect(missingSecurity).toEqual([]);

    const missingFeature = Array.from(mountedPaths).filter((routePath) => {
      const concrete = routePath.replace(/:[^/]+/g, 'sample-id');
      return resolveFeatureFromRoute(concrete) === null;
    });
    expect(missingFeature).toEqual([]);

    for (const entry of teacherDisabledFlat.paths) {
      expect(ROUTE_SECURITY_CONFIG[entry.path], `teacherDisabledFlat missing policy for ${entry.path}`).toBeDefined();
      expect(
        resolveFeatureFromRoute(entry.path.replace(/:[^/]+/g, 'sample-id')),
        `teacherDisabledFlat missing feature for ${entry.path}`,
      ).not.toBeNull();
    }
  });

  it('invariant 4: every key in ROUTE_SECURITY_CONFIG is mounted in the real route tree (zero orphan policies)', () => {
    const orphans = Object.keys(ROUTE_SECURITY_CONFIG).filter((routePath) => !mountedPaths.has(routePath));
    expect(orphans).toEqual([]);
  });

  it('invariant 5: role catch-alls and explicit <Navigate> targets exist and permit the owning role', () => {
    expect(adminFlat.wildcards.map(({ path: p, wildcardScope, redirectTargets }) => ({ path: p, wildcardScope, redirectTargets }))).toEqual([
      { path: '*', wildcardScope: '*', redirectTargets: [ROUTES.ADMIN_OVERVIEW] },
    ]);

    expect(teacherEnabledFlat.wildcards.map(({ path: p, wildcardScope, redirectTargets }) => ({ path: p, wildcardScope, redirectTargets }))).toEqual([
      { path: '*', wildcardScope: '*', redirectTargets: [ROUTES.TEACHER_HOME] },
    ]);
    expect(teacherDisabledFlat.wildcards.map(({ path: p, wildcardScope, redirectTargets }) => ({ path: p, wildcardScope, redirectTargets }))).toEqual([
      { path: '*', wildcardScope: '*', redirectTargets: [ROUTES.TEACHER_HOME] },
    ]);

    expect(studentFlat.wildcards.map(({ path: p, wildcardScope, redirectTargets }) => ({ path: p, wildcardScope, redirectTargets }))).toEqual([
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

  it('invariant 6: RoleScopedRoutes ∩ <PrivateRoute> effective-role parity and non-escalation (zero privilege escalation)', () => {
    const authenticatedTrees: Array<{
      name: string;
      enclosingRoles: HierarchyRole[];
      entries: FlattenedRouteEntry[];
      forbidStudentOnInnerGuard?: boolean;
    }> = [
      { name: 'authRoutes', enclosingRoles: ['student', 'teacher', 'super_admin'], entries: authFlat.paths },
      { name: 'adminRoutes', enclosingRoles: ['super_admin'], entries: adminFlat.paths },
      {
        name: 'teacherRoutes(enabled)',
        enclosingRoles: ['teacher'],
        entries: teacherEnabledFlat.paths,
        forbidStudentOnInnerGuard: true,
      },
      {
        name: 'teacherRoutes(disabled)',
        enclosingRoles: ['teacher'],
        entries: teacherDisabledFlat.paths,
        forbidStudentOnInnerGuard: true,
      },
      { name: 'studentRoutes', enclosingRoles: ['student'], entries: studentFlat.paths },
    ];

    const effectiveRolesByPath = new Map<string, Set<HierarchyRole>>();

    for (const tree of authenticatedTrees) {
      for (const entry of tree.entries) {
        if (tree.forbidStudentOnInnerGuard) {
          expect(entry.privateRouteGuards.length, `${tree.name} ${entry.path} must have an inner <PrivateRoute>`).toBeGreaterThan(0);
          for (const guardRoles of entry.privateRouteGuards) {
            expect(
              hasPermission('student', guardRoles),
              `${tree.name} ${entry.path} inner <PrivateRoute> must never allow student`,
            ).toBe(false);
          }
        }

        const effectiveForMount = tree.enclosingRoles.filter((role) =>
          entry.privateRouteGuards.every((guardRoles) => hasPermission(role, guardRoles)),
        );

        expect(
          effectiveForMount.length,
          `${tree.name} ${entry.path} must be reachable by at least one role in its enclosing scope`,
        ).toBeGreaterThan(0);

        const roleSet = effectiveRolesByPath.get(entry.path) ?? new Set<HierarchyRole>();
        effectiveForMount.forEach((role) => roleSet.add(role));
        effectiveRolesByPath.set(entry.path, roleSet);
      }
    }

    for (const [routePath, effectiveRoles] of effectiveRolesByPath.entries()) {
      const policy = ROUTE_SECURITY_CONFIG[routePath];
      expect(policy, `Missing ROUTE_SECURITY_CONFIG for authenticated route ${routePath}`).toBeDefined();
      for (const role of effectiveRoles) {
        expect(
          policy.allowedRoles.includes(role),
          `Privilege escalation on ${routePath}: effective runtime allows '${role}' but ROUTE_SECURITY_CONFIG allows [${policy.allowedRoles.join(', ')}]`,
        ).toBe(true);
      }
    }
  });

  it('invariant 7: resolveFeatureFromRoute() has zero ambiguity across distinct features (including concrete static-vs-param overlaps)', () => {
    const allRegisteredEntries: Array<{ path: string; featureId: FeatureId | null }> = [
      ...Object.values(ROUTE_MANIFEST).map(({ path: p, featureId }) => ({ path: p, featureId })),
      ...Object.values(COMPAT_ROUTE_MANIFEST).map(({ path: p, featureId }) => ({ path: p, featureId })),
      ...Object.values(LEGACY_REDIRECTS).map(({ from, featureId }) => ({ path: from, featureId })),
      ...NON_MANIFEST_SMOKE_ROUTES.map(({ path: p, featureId }) => ({ path: p, featureId })),
    ];

    for (const entry of allRegisteredEntries) {
      const concrete = entry.path.replace(/:[^/]+/g, 'sample-id');
      const matchingFeatures = findMatchingFeatures(concrete);
      expect(
        matchingFeatures.length,
        `Ambiguous feature ownership for ${entry.path} (${concrete}): matched [${matchingFeatures.join(', ')}]`,
      ).toBeLessThanOrEqual(1);

      if (entry.featureId === null) {
        expect(resolveFeatureFromRoute(concrete)).toBeNull();
      } else {
        expect(matchingFeatures).toEqual([entry.featureId]);
        expect(resolveFeatureFromRoute(concrete)).toBe(entry.featureId);
      }
    }

    const staticVsParamSamples: Array<{ sample: string; expected: FeatureId }> = [
      { sample: '/student/courses/catalog', expected: 'courses' },
      { sample: '/student/library/books', expected: 'materials' },
      { sample: '/student/academic-record/history', expected: 'academicRecords' },
      { sample: '/teacher/homework/student/sample-id', expected: 'homework' },
      { sample: '/teacher/grading/writing', expected: 'grading' },
    ];

    for (const { sample, expected } of staticVsParamSamples) {
      expect(findMatchingFeatures(sample), `Static-vs-param collision on ${sample}`).toEqual([expected]);
      expect(resolveFeatureFromRoute(sample)).toBe(expected);
    }
  });

  it('invariant 8: Worker-shared constant leaves have zero React, DOM, Firebase, import.meta, or featureRegistry coupling', () => {
    const leafFiles = [
      'src/constants/featureIds.ts',
      'src/constants/resultHandleCodec.ts',
      'src/constants/routeManifest.ts',
      'src/constants/routes.ts',
      'src/constants/teacherInviteCode.ts',
    ];
    const forbiddenPatterns: Array<{ label: string; pattern: RegExp }> = [
      { label: 'react import', pattern: /['"]react(?:\/|['"])/ },
      { label: 'react-router-dom import', pattern: /['"]react-router-dom['"]/ },
      { label: 'firebase import', pattern: /['"]firebase(?:\/|['"])/ },
      { label: 'window global', pattern: /\bwindow\b/ },
      { label: 'document global', pattern: /\bdocument\b/ },
      { label: 'import.meta', pattern: /\bimport\.meta\b/ },
      { label: 'featureRegistry import', pattern: /featureRegistry/ },
    ];

    for (const relPath of leafFiles) {
      const fullPath = path.resolve(process.cwd(), relPath);
      const code = stripComments(fs.readFileSync(fullPath, 'utf8'));
      for (const { label, pattern } of forbiddenPatterns) {
        expect(pattern.test(code), `${relPath} must not reference ${label}`).toBe(false);
      }
    }
  });

  it('invariant 9: LEGACY_REDIRECTS are mounted, absent from canonical ROUTES, cycle-free, non-escalating, param-complete, and PrivateRoute-guarded', () => {
    const canonicalPaths = new Set<string>(Object.values(ROUTES));
    const legacyPathSet = new Set<string>(LEGACY_REDIRECT_PATHS);
    const extractParamNames = (template: string): string[] =>
      Array.from(template.matchAll(/:([A-Za-z0-9_]+)/g), (match) => match[1]);

    const allMountedEntries = [
      ...adminFlat.paths,
      ...teacherEnabledFlat.paths,
      ...studentFlat.paths,
    ];
    const guardsByPath = new Map<string, HierarchyRole[][]>();
    for (const entry of allMountedEntries) {
      const existing = guardsByPath.get(entry.path) ?? [];
      guardsByPath.set(entry.path, [...existing, ...entry.privateRouteGuards]);
    }

    const legacyEntries = Object.entries(LEGACY_REDIRECTS);
    expect(legacyEntries).toHaveLength(11);

    for (const [name, entry] of legacyEntries) {
      // Mounted in real route tree & excluded from canonical ROUTES
      expect(mountedPaths.has(entry.from), `LEGACY_REDIRECTS.${name} (${entry.from}) must be mounted`).toBe(true);
      expect(canonicalPaths.has(entry.from), `LEGACY_REDIRECTS.${name} (${entry.from}) must NOT be in canonical ROUTES`).toBe(false);

      // Target must be a canonical RouteName in ROUTE_MANIFEST (zero chains/cycles)
      expect(
        Object.prototype.hasOwnProperty.call(ROUTE_MANIFEST, entry.to),
        `LEGACY_REDIRECTS.${name} target ${entry.to} must exist in ROUTE_MANIFEST`,
      ).toBe(true);
      const targetEntry = ROUTE_MANIFEST[entry.to];
      expect(
        legacyPathSet.has(targetEntry.path),
        `LEGACY_REDIRECTS.${name} target ${targetEntry.path} must not be another legacy redirect`,
      ).toBe(false);
      expect(entry.from).not.toBe(targetEntry.path);

      // Allowed roles must be a subset of target's allowedRoles (zero privilege escalation)
      for (const role of entry.allowedRoles) {
        expect(
          targetEntry.allowedRoles.includes(role),
          `LEGACY_REDIRECTS.${name} allows '${role}' which is not permitted by target ${entry.to}`,
        ).toBe(true);
      }

      // Every :param required by target must exist in from
      const fromParams = new Set(extractParamNames(entry.from));
      for (const requiredParam of extractParamNames(targetEntry.path)) {
        expect(
          fromParams.has(requiredParam),
          `LEGACY_REDIRECTS.${name} (${entry.from}) missing required target param :${requiredParam} for ${targetEntry.path}`,
        ).toBe(true);
      }

      // Every legacy redirect must be guarded by <PrivateRoute>
      const guards = guardsByPath.get(entry.from) ?? [];
      expect(
        guards.length,
        `LEGACY_REDIRECTS.${name} (${entry.from}) must be wrapped in <PrivateRoute>`,
      ).toBeGreaterThan(0);
    }
  });
});
