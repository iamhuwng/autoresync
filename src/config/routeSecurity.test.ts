import { describe, expect, it } from 'vitest';
import { COMPAT_ROUTE_MANIFEST, ROUTE_MANIFEST } from '../constants/routeManifest';
import {
  ROUTE_SECURITY_CONFIG,
  getUnprotectedRoutes,
  resolvePostLoginRedirectTarget,
} from './routeSecurity';

describe('routeSecurity', () => {
  it('maintains /teacher-invite dual posture: public landing + student-only post-login redirect', () => {
    expect(ROUTE_SECURITY_CONFIG['/teacher-invite']?.accessLevel).toBe('public');
    expect(getUnprotectedRoutes()).toContain('/teacher-invite');

    expect(resolvePostLoginRedirectTarget('/teacher-invite?code=ABC123', 'student')).toBe(
      '/teacher-invite?code=ABC123',
    );
    expect(resolvePostLoginRedirectTarget('/teacher-invite?code=ABC123', 'teacher')).toBeNull();
    expect(resolvePostLoginRedirectTarget('/teacher-invite?code=ABC123', 'super_admin')).toBeNull();
  });

  it('permits super_admin redirect to /admin and /admin/* while rejecting teacher routes like /lobby', () => {
    expect(resolvePostLoginRedirectTarget('/admin', 'super_admin')).toBe('/admin');
    expect(resolvePostLoginRedirectTarget('/admin/people?inspect=u-1', 'super_admin')).toBe(
      '/admin/people?inspect=u-1',
    );
    expect(resolvePostLoginRedirectTarget('/profile#alerts', 'super_admin')).toBe('/profile#alerts');
    expect(resolvePostLoginRedirectTarget('/result/res-1', 'super_admin')).toBe('/result/res-1');
    expect(resolvePostLoginRedirectTarget('/lobby', 'super_admin')).toBeNull();
  });

  it('permits retired live-session notice routes for students only without requiring a live handshake', () => {
    expect(resolvePostLoginRedirectTarget('/student-test/ABC123', 'student')).toBe('/student-test/ABC123');
    expect(resolvePostLoginRedirectTarget('/student-wait/ABC123', 'student')).toBe('/student-wait/ABC123');
    expect(resolvePostLoginRedirectTarget('/student-test/ABC123', 'teacher')).toBeNull();
    expect(resolvePostLoginRedirectTarget('/student-wait/ABC123', 'super_admin')).toBeNull();
  });

  it('rejects open redirects, protocol-relative URLs, backslashes, CRLF, and login/error pages', () => {
    const blockedTargets = [
      'https://evil.example/steal',
      '//evil.example/steal',
      '/\\evil.example',
      '/student/dashboard\r\nSet-Cookie: x=1',
      '/',
      '/login',
      '/access-denied',
      '/blocked',
    ];
    for (const target of blockedTargets) {
      expect(resolvePostLoginRedirectTarget(target, 'student')).toBeNull();
    }
  });

  it('permits newly registered student homework test and solo-test compat routes for students only', () => {
    expect(resolvePostLoginRedirectTarget('/student/homework/hw-42/test', 'student')).toBe(
      '/student/homework/hw-42/test',
    );
    expect(resolvePostLoginRedirectTarget('/student/solo-test/mat-9?bookSurface=public', 'student')).toBe(
      '/student/solo-test/mat-9?bookSurface=public',
    );
    expect(resolvePostLoginRedirectTarget('/student/homework/hw-42/test', 'teacher')).toBeNull();
    expect(resolvePostLoginRedirectTarget('/student/solo-test/mat-9', 'teacher')).toBeNull();
  });

  it('derives every non-smoke manifest and compat entry 1:1 with cloned allowedRoles and unique paths', () => {
    const manifestEntries = [
      ...Object.values(ROUTE_MANIFEST),
      ...Object.values(COMPAT_ROUTE_MANIFEST),
    ];
    const nonSmokeEntries = manifestEntries.filter((entry) => entry.roleScope !== 'smoke');
    const smokeEntries = manifestEntries.filter((entry) => entry.roleScope === 'smoke');

    // No duplicate paths across ROUTE_MANIFEST + COMPAT_ROUTE_MANIFEST
    const allPaths = manifestEntries.map((entry) => entry.path);
    expect(new Set(allPaths).size).toBe(allPaths.length);

    // Exact 1:1 key set in ROUTE_SECURITY_CONFIG
    expect(Object.keys(ROUTE_SECURITY_CONFIG).sort()).toEqual(
      nonSmokeEntries.map((entry) => entry.path).sort(),
    );

    // Smoke routes stay excluded from ROUTE_SECURITY_CONFIG
    for (const smoke of smokeEntries) {
      expect(ROUTE_SECURITY_CONFIG[smoke.path]).toBeUndefined();
    }

    // Derived fields match 1:1 and allowedRoles is cloned (not aliased to manifest readonly tuple)
    for (const entry of nonSmokeEntries) {
      const derived = ROUTE_SECURITY_CONFIG[entry.path];
      expect(derived).toBeDefined();
      expect(derived.path).toBe(entry.path);
      expect(derived.accessLevel).toBe(entry.accessLevel);
      expect(derived.allowedRoles).toEqual([...entry.allowedRoles]);
      expect(derived.allowedRoles).not.toBe(entry.allowedRoles);
      expect(derived.allowPostLoginRedirect).toBe(entry.allowPostLoginRedirect);
      expect(derived.requiresOwnership).toBe(entry.requiresOwnership);
      expect(derived.ownershipField).toBe(entry.ownershipField);
      expect(derived.description).toBe(entry.description);
    }
  });
});
