import { describe, expect, it } from 'vitest';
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

  it('rejects live-session handshake routes from post-login redirects', () => {
    expect(resolvePostLoginRedirectTarget('/student-test/ABC123', 'student')).toBeNull();
    expect(resolvePostLoginRedirectTarget('/student-wait/ABC123', 'student')).toBeNull();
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
});
