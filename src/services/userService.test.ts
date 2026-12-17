import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGet, mockRef, mockQuery, mockOrderByChild, mockEqualTo } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockRef: vi.fn((_db: unknown, path: string) => ({ path })),
  mockQuery: vi.fn((target: unknown, ...constraints: unknown[]) => ({ target, constraints })),
  mockOrderByChild: vi.fn((field: string) => ({ orderByChild: field })),
  mockEqualTo: vi.fn((value: string) => ({ equalTo: value })),
}));

vi.mock('firebase/database', () => ({
  ref: mockRef,
  get: mockGet,
  set: vi.fn(),
  update: vi.fn(),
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
  logSecurityEvent: vi.fn(),
}));

import {
  getAllUsers,
  getAllUsersSecure,
  getUserByEmail,
  getUserById,
  getUsersByRole,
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
