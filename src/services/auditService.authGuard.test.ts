import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SecurityAuthContext } from '../types/security.types';

const { mockPush, mockRef, mockAuth } = vi.hoisted(() => ({
  mockPush: vi.fn().mockResolvedValue({ key: 'mock-log-id' }),
  mockRef: vi.fn().mockReturnValue({ path: 'audit_logs' }),
  mockAuth: { currentUser: { uid: 'teacher-1' } as { uid: string } | null },
}));

vi.mock('firebase/database', () => ({
  ref: mockRef,
  push: mockPush,
  get: vi.fn(),
  query: vi.fn().mockReturnValue({}),
  orderByChild: vi.fn().mockReturnValue({}),
  limitToLast: vi.fn().mockReturnValue({}),
  startAt: vi.fn().mockReturnValue({}),
  endAt: vi.fn().mockReturnValue({}),
  serverTimestamp: vi.fn(() => 1234567890),
}));

vi.mock('./firebaseCore', () => ({
  auth: mockAuth,
  database: {},
}));

import { logAuditEvent, logSecurityEvent } from './auditService';

const teacherContext: SecurityAuthContext = {
  userId: 'teacher-1',
  userRole: 'teacher',
  activeRole: 'teacher',
  roles: ['teacher'],
  isActive: true,
};

describe('auditService auth-state guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth.currentUser = { uid: 'teacher-1' };
  });

  it('skips RTDB audit writes when auth.currentUser is null (e.g. post-logout or login page)', async () => {
    mockAuth.currentUser = null;

    logSecurityEvent.logout('teacher-1', 'teacher', 'manual');
    logSecurityEvent.accessDenied(undefined, undefined, '/lobby', 'unauthenticated');
    logAuditEvent({ action: 'LOGIN', target: 'session', targetId: 'teacher-1' }, teacherContext);
    await Promise.resolve();
    await Promise.resolve();

    expect(mockPush).not.toHaveBeenCalled();
  });

  it('writes sanitized audit entries without undefined detail values when authenticated', async () => {
    logAuditEvent(
      {
        action: 'UPDATE',
        target: 'book',
        targetId: 'book-1',
        details: { kept: 'yes', omitted: undefined },
      },
      { ...teacherContext, activeRole: undefined },
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(mockPush).toHaveBeenCalledTimes(1);
    const payload = mockPush.mock.calls[0]?.[1] as { details: Record<string, unknown> };
    expect(payload.details).toEqual({ kept: 'yes' });
    expect('omitted' in payload.details).toBe(false);
    expect('activeRole' in payload.details).toBe(false);
  });

  it('omits email from logSecurityEvent.login and strips forbidden PII keys defensively from audit details', async () => {
    logSecurityEvent.login('teacher-1', 'teacher');
    logAuditEvent(
      {
        action: 'UPDATE',
        target: 'user',
        targetId: 'student-9',
        details: {
          email: 'student9@school.edu',
          userName: 'Student Nine',
          studentName: 'Student Nine',
          nested: {
            email: 'nested@school.edu',
            studentName: 'Nested Student',
            keptFlag: true,
          },
          reason: 'manual_sync',
        },
      },
      teacherContext,
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(mockPush).toHaveBeenCalledTimes(2);

    const loginPayload = mockPush.mock.calls[0]?.[1] as {
      action: string;
      userId: string;
      userRole: string;
      details: Record<string, unknown>;
    };
    expect(loginPayload.action).toBe('LOGIN');
    expect(loginPayload.userId).toBe('teacher-1');
    expect(loginPayload.userRole).toBe('teacher');
    expect('email' in loginPayload.details).toBe(false);
    expect(loginPayload.details).toEqual({ activeRole: 'teacher' });

    const updatePayload = mockPush.mock.calls[1]?.[1] as { details: Record<string, unknown> };
    expect('email' in updatePayload.details).toBe(false);
    expect('userName' in updatePayload.details).toBe(false);
    expect('studentName' in updatePayload.details).toBe(false);
    expect(updatePayload.details).toEqual({
      reason: 'manual_sync',
      activeRole: 'teacher',
      nested: { keptFlag: true },
    });
  });

  it('records normalized userId, userRole, activeRole, and changedBy for logSecurityEvent.roleChange', async () => {
    const switchedContext: SecurityAuthContext = {
      userId: 'admin-1',
      userRole: 'teacher',
      activeRole: 'teacher',
      roles: ['super_admin', 'teacher', 'student'],
      isActive: true,
    };

    logSecurityEvent.roleChange(switchedContext, 'admin-1', 'super_admin', 'teacher');
    await Promise.resolve();
    await Promise.resolve();

    expect(mockPush).toHaveBeenCalledTimes(1);
    const payload = mockPush.mock.calls[0]?.[1] as {
      action: string;
      userId: string;
      userRole: string;
      details: Record<string, unknown>;
    };
    expect(payload).toMatchObject({
      action: 'ROLE_CHANGE',
      userId: 'admin-1',
      userRole: 'teacher',
      details: {
        oldRole: 'super_admin',
        newRole: 'teacher',
        changedBy: 'admin-1',
        activeRole: 'teacher',
      },
    });
  });
});
