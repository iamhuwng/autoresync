import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGet, mockUpdate, mockRef, mockQuery, mockOrderByChild, mockEqualTo, mockRoleChangeLog } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockUpdate: vi.fn(),
  mockRef: vi.fn((_db: unknown, path: string) => ({ path })),
  mockQuery: vi.fn((target: unknown, ...constraints: unknown[]) => ({ target, constraints })),
  mockOrderByChild: vi.fn((field: string) => ({ orderByChild: field })),
  mockEqualTo: vi.fn((value: string) => ({ equalTo: value })),
  mockRoleChangeLog: vi.fn(),
}));

vi.mock('firebase/database', () => ({
  ref: mockRef,
  get: mockGet,
  set: vi.fn(),
  update: mockUpdate,
  remove: vi.fn(),
  query: mockQuery,
  orderByChild: mockOrderByChild,
  equalTo: mockEqualTo,
}));

vi.mock('./firebase', () => ({
  database: { name: 'mock-rtdb' },
}));

vi.mock('./assignmentManager', () => ({
  getAssignmentsByTeacher: vi.fn(async () => []),
}));

vi.mock('./auditService', () => ({
  logDelete: vi.fn(),
  logSecurityEvent: {
    roleChange: mockRoleChangeLog,
    statusChange: vi.fn(),
  },
}));

import {
  getAllUsers,
  getAllUsersSecure,
  getUserByEmail,
  getUserById,
  getUsersByRole,
  updateUserProfileSecure,
  updateUserRole,
} from './userService';

function snapshotOf(value: unknown) {
  return {
    exists: () => value !== null && value !== undefined,
    val: () => value,
  };
}

import type { SecurityAuthContext } from '../types/security.types';

const adminAuthContext: SecurityAuthContext = {
  userId: 'admin-1',
  userRole: 'super_admin',
  activeRole: 'super_admin',
  isActive: true,
};

describe('userService authoritative RTDB key uid normalization', () => {
  beforeEach(() => {
    mockGet.mockReset();
    vi.clearAllMocks();
  });

  it('ignores spoofed stored uid in getAllUsers', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockGet.mockResolvedValueOnce(
      snapshotOf({
        'attacker-uid': { uid: 'victim-uid', email: 'a@example.com', displayName: 'A', role: 'student' },
      }),
    );

    const users = await getAllUsers();
    expect(users).toHaveLength(1);
    expect(users[0].uid).toBe('attacker-uid');
    warnSpy.mockRestore();
  });

  it('ignores spoofed stored uid in getAllUsersSecure', async () => {
    mockGet.mockResolvedValueOnce(
      snapshotOf({
        'attacker-uid': { uid: 'victim-uid', email: 'a@example.com', displayName: 'A', role: 'teacher' },
      }),
    );

    const users = await getAllUsersSecure(adminAuthContext);
    expect(users).toHaveLength(1);
    expect(users[0].uid).toBe('attacker-uid');
  });

  it('ignores spoofed stored uid in getUsersByRole', async () => {
    mockGet.mockResolvedValueOnce(
      snapshotOf({
        'attacker-uid': { uid: 'victim-uid', email: 'a@example.com', displayName: 'A', role: 'student' },
      }),
    );

    const users = await getUsersByRole('student');
    expect(users).toHaveLength(1);
    expect(users[0].uid).toBe('attacker-uid');
  });

  it('ignores spoofed stored uid in getUserByEmail indexed lookup', async () => {
    mockGet.mockResolvedValueOnce(
      snapshotOf({
        'attacker-uid': { uid: 'victim-uid', email: 'a@example.com', displayName: 'A', role: 'student' },
      }),
    );

    const user = await getUserByEmail('a@example.com');
    expect(user?.uid).toBe('attacker-uid');
  });

  it('ignores spoofed stored uid in getUserByEmail super-admin full-scan fallback', async () => {
    mockGet
      .mockResolvedValueOnce(snapshotOf(null))
      .mockResolvedValueOnce(
        snapshotOf({
          'attacker-uid': { uid: 'victim-uid', email: 'MixedCase@Example.com', displayName: 'A', role: 'student' },
        }),
      );

    const user = await getUserByEmail('mixedcase@example.com');
    expect(user?.uid).toBe('attacker-uid');
  });

  it('ignores spoofed stored uid in getUserById and preserves path uid parameter', async () => {
    mockGet.mockResolvedValueOnce(
      snapshotOf({ uid: 'victim-uid', email: 'a@example.com', displayName: 'A', role: 'student' }),
    );

    const user = await getUserById('attacker-uid');
    expect(user?.uid).toBe('attacker-uid');
  });
});

describe('userService role and status security guards', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockUpdate.mockReset();
    mockRoleChangeLog.mockReset();
    vi.clearAllMocks();
  });

  it('rejects non-admin callers, super_admin promotion, self role change, and modifying existing super_admin accounts', async () => {
    const teacherContext: SecurityAuthContext = {
      userId: 'teacher-1',
      userRole: 'teacher',
      activeRole: 'teacher',
      isActive: true,
    };

    await expect(updateUserRole('stu-1', 'teacher', teacherContext)).rejects.toThrow();
    await expect(updateUserRole('stu-1', 'super_admin' as never, adminAuthContext)).rejects.toThrow(/Firebase Admin/i);
    await expect(updateUserRole('admin-1', 'student', adminAuthContext)).rejects.toThrow(/own account role/i);

    mockGet.mockResolvedValueOnce(
      snapshotOf({ uid: 'admin-2', email: 'admin2@example.com', role: 'super_admin', status: 'active' }),
    );
    await expect(updateUserRole('admin-2', 'teacher', adminAuthContext)).rejects.toThrow(/Firebase Admin/i);

    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockRoleChangeLog).not.toHaveBeenCalled();
  });

  it('updates student <-> teacher role with forceReauth and records one canonical ROLE_CHANGE audit event', async () => {
    mockGet.mockResolvedValueOnce(
      snapshotOf({ uid: 'teacher-1', email: 't@example.com', role: 'teacher', status: 'active' }),
    );
    mockUpdate.mockResolvedValueOnce(undefined);

    await updateUserRole('teacher-1', 'student', adminAuthContext);

    expect(mockUpdate).toHaveBeenCalledWith(
      { path: 'users/teacher-1' },
      expect.objectContaining({
        role: 'student',
        forceReauth: true,
        roleUpdatedAt: expect.any(Number),
      }),
    );
    expect(mockRoleChangeLog).toHaveBeenCalledTimes(1);
    expect(mockRoleChangeLog).toHaveBeenCalledWith(adminAuthContext, 'teacher-1', 'teacher', 'student');
  });

  it('sets forceReauth on block and clears forceReauth on unblock in updateUserProfileSecure', async () => {
    mockUpdate.mockResolvedValue(undefined);

    await updateUserProfileSecure('stu-1', { status: 'blocked' }, true);
    expect(mockUpdate).toHaveBeenLastCalledWith(
      { path: 'users/stu-1' },
      { status: 'blocked', forceReauth: true },
    );

    await updateUserProfileSecure('stu-1', { status: 'active' }, false);
    expect(mockUpdate).toHaveBeenLastCalledWith(
      { path: 'users/stu-1' },
      { status: 'active', forceReauth: false },
    );
  });
});
