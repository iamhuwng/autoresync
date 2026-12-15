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
});
