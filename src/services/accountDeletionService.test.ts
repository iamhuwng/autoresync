/**
 * Unit Tests for Account Deletion Service
 * PRD-0015: Phase 9 & 10 - GDPR Compliance Testing
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    requestDeletion,
    cancelDeletion,
    hardDelete,
    getDeletedUsers,
    getPendingDeletions,
    scheduledHardDelete,
    hasPendingDeletion,
    getDaysUntilDeletion,
    DeletedUser
} from './accountDeletionService';
import { ref, get, update } from 'firebase/database';

const mockIsRestoreInProgress = vi.fn(() => false);

// Mock Firebase
vi.mock('./firebase', () => ({
    database: {}
}));

vi.mock('./restoreGuard', () => ({
    withRestoreGuard:
        <T,>(_name: string, fallback: T) =>
        <Args extends unknown[]>(fn: (...args: Args) => Promise<T>) =>
        async (...args: Args): Promise<T> => {
            if (mockIsRestoreInProgress()) return fallback;
            return fn(...args);
        },
}));

vi.mock('firebase/database', () => ({
    ref: vi.fn(),
    get: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    query: vi.fn(),
    orderByChild: vi.fn(),
    equalTo: vi.fn()
}));

describe('Account Deletion Service', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockIsRestoreInProgress.mockReturnValue(false);
        (ref as any).mockImplementation((_db: unknown, path?: string) => ({ path: path ?? '' }));
        (update as any).mockResolvedValue(undefined);
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    describe('requestDeletion', () => {
        it('should create deletion request with grace period', async () => {
            const now = Date.now();
            vi.setSystemTime(now);

            const mockUser = {
                userId: 'user-123',
                email: 'test@example.com',
                displayName: 'Test User'
            };

            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => mockUser
            });

            await requestDeletion('user-123', 'User requested deletion');

            // Check deletion record was created
            expect(update).toHaveBeenCalledTimes(2);

            // First call should be to deleted_users
            const deletionCall = (update as any).mock.calls[0];
            const deletionData = deletionCall[1];

            expect(deletionData.userId).toBe('user-123');
            expect(deletionData.status).toBe('pending');
            expect(deletionData.requestedAt).toBe(now);
            expect(deletionData.scheduledDeletionAt).toBe(now + 30 * 24 * 60 * 60 * 1000);
            expect(deletionData.reason).toBe('User requested deletion');

            // Second call should mark user
            const userCall = (update as any).mock.calls[1];
            const userData = userCall[1];

            expect(userData.deletionRequested).toBe(true);
            expect(userData.deletionRequestedAt).toBe(now);
        });

        it('should throw error if user not found', async () => {
            (get as any).mockResolvedValue({
                exists: () => false,
                val: () => null
            });

            await expect(requestDeletion('non-existent'))
                .rejects.toThrow('User not found');
        });

        it('should throw error if userId is missing', async () => {
            await expect(requestDeletion(''))
                .rejects.toThrow('User ID is required');
        });
    });

    describe('cancelDeletion', () => {
        it('should cancel pending deletion', async () => {
            const mockUser = {
                userId: 'user-123',
                email: 'test@example.com',
                deletionRequested: true,
                deletionRequestedAt: Date.now(),
                scheduledDeletionAt: Date.now() + 1000000
            };

            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => mockUser
            });

            await cancelDeletion('user-123');

            expect(update).toHaveBeenCalledTimes(2);

            // Verify user flags removed
            const userCall = (update as any).mock.calls[0];
            const userData = userCall[1];

            expect(userData.deletionRequested).toBe(false);
            expect(userData.deletionRequestedAt).toBeNull();
            expect(userData.scheduledDeletionAt).toBeNull();

            // Verify deletion record updated
            const deletionCall = (update as any).mock.calls[1];
            const deletionData = deletionCall[1];

            expect(deletionData.status).toBe('cancelled');
            expect(deletionData.cancelledAt).toBeDefined();
        });

        it('should throw error if no deletion request found', async () => {
            const mockUser = {
                userId: 'user-123',
                deletionRequested: false
            };

            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => mockUser
            });

            await expect(cancelDeletion('user-123'))
                .rejects.toThrow('No deletion request found for this user');
        });
    });

    describe('hardDelete', () => {
        it('should permanently delete all user data in a single atomic multi-location update', async () => {
            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => ({
                    'res-1': { resultId: 'res-1' },
                    'res-2': { resultId: 'res-2' },
                }),
            });

            await hardDelete('user-123', 'admin-1');

            // Should commit user, test_results_by_student children, academic_records,
            // user_badges, notifications, and deleted_users completion atomically
            expect(update).toHaveBeenCalledTimes(1);

            const updateCall = (update as any).mock.calls[0];
            const payload = updateCall[1];

            expect(payload['users/user-123']).toBeNull();
            expect(payload['test_results_by_student/user-123/res-1']).toBeNull();
            expect(payload['test_results_by_student/user-123/res-2']).toBeNull();
            expect(payload['academic_records/user-123']).toBeNull();
            expect(payload['user_badges/user-123']).toBeNull();
            expect(payload['notifications/user-123']).toBeNull();
            expect(payload['deleted_users/user-123/status']).toBe('completed');
            expect(payload['deleted_users/user-123/completedBy']).toBe('admin-1');
            expect(payload['deleted_users/user-123/completedAt']).toBeDefined();
        });

        it('should throw error if userId missing', async () => {
            await expect(hardDelete('', 'admin-1'))
                .rejects.toThrow('User ID is required');
        });

        it('should throw error if adminId missing', async () => {
            await expect(hardDelete('user-123', ''))
                .rejects.toThrow('Admin ID is required');
        });

        it('should block self-deletion by an administrator', async () => {
            await expect(hardDelete('admin-1', 'admin-1'))
                .rejects.toThrow('Administrators cannot hard-delete their own account.');
            expect(update).not.toHaveBeenCalled();
        });

        it('should block hard delete while restore is in progress', async () => {
            mockIsRestoreInProgress.mockReturnValue(true);
            await expect(hardDelete('user-123', 'admin-1'))
                .rejects.toThrow(/restore is in progress/i);
            expect(update).not.toHaveBeenCalled();
        });

        it('should block requestDeletion and hardDelete for managed synthetic probe accounts', async () => {
            (get as any).mockResolvedValueOnce({
                exists: () => true,
                val: () => ({
                    email: 'synthetic-probe@hocthem.net',
                    displayName: 'Synthetic Probe',
                    isSyntheticProbe: true,
                }),
            });

            await expect(requestDeletion('probe-1', 'accidental'))
                .rejects.toThrow('Synthetic probe accounts cannot be scheduled for deletion.');
            expect(update).not.toHaveBeenCalled();

            (get as any)
                .mockResolvedValueOnce({
                    exists: () => true,
                    val: () => true,
                })
                .mockResolvedValueOnce({
                    exists: () => false,
                    val: () => null,
                });

            await expect(hardDelete('probe-1', 'admin-1'))
                .rejects.toThrow('Synthetic probe accounts cannot be hard-deleted.');
            expect(update).not.toHaveBeenCalled();
        });
    });

    describe('getDeletedUsers', () => {
        it('should return all deleted users sorted by date', async () => {
            const mockUsers = {
                'user-1': {
                    userId: 'user-1',
                    requestedAt: 1000,
                    status: 'pending'
                },
                'user-2': {
                    userId: 'user-2',
                    requestedAt: 2000,
                    status: 'cancelled'
                },
                'user-3': {
                    userId: 'user-3',
                    requestedAt: 1500,
                    status: 'pending'
                }
            };

            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => mockUsers
            });

            const result = await getDeletedUsers();

            expect(result).toHaveLength(3);
            // Should be sorted newest first
            expect(result[0].requestedAt).toBe(2000);
            expect(result[1].requestedAt).toBe(1500);
            expect(result[2].requestedAt).toBe(1000);
        });

        it('should return empty array if no deleted users', async () => {
            (get as any).mockResolvedValue({
                exists: () => false,
                val: () => null
            });

            const result = await getDeletedUsers();
            expect(result).toEqual([]);
        });
    });

    describe('getPendingDeletions', () => {
        it('should return only pending deletions', async () => {
            const mockUsers = {
                'user-1': {
                    userId: 'user-1',
                    requestedAt: 1000,
                    status: 'pending'
                },
                'user-2': {
                    userId: 'user-2',
                    requestedAt: 2000,
                    status: 'cancelled'
                },
                'user-3': {
                    userId: 'user-3',
                    requestedAt: 1500,
                    status: 'completed'
                },
                'user-4': {
                    userId: 'user-4',
                    requestedAt: 3000,
                    status: 'pending'
                }
            };

            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => mockUsers
            });

            const result = await getPendingDeletions();

            expect(result).toHaveLength(2);
            expect(result.every(u => u.status === 'pending')).toBe(true);
        });
    });

    describe('scheduledHardDelete', () => {
        it('should process expired deletions only', async () => {
            const now = Date.now();
            vi.setSystemTime(now);

            const mockUsers = {
                'user-1': {
                    userId: 'user-1',
                    scheduledDeletionAt: now - 1000, // Expired
                    status: 'pending'
                },
                'user-2': {
                    userId: 'user-2',
                    scheduledDeletionAt: now + 100000, // Not expired
                    status: 'pending'
                },
                'user-3': {
                    userId: 'user-3',
                    scheduledDeletionAt: now - 5000, // Expired
                    status: 'pending'
                }
            };

            (get as any).mockImplementation(async (targetRef: { path?: string }) => {
                if (targetRef?.path === 'deleted_users') {
                    return {
                        exists: () => true,
                        val: () => mockUsers
                    };
                }
                return { exists: () => false, val: () => null };
            });

            const result = await scheduledHardDelete('system');

            // Should process 2 expired users
            expect(result.processed).toBe(2);
            expect(result.failed).toBe(0);

            // One atomic multi-location update per expired user
            expect(update).toHaveBeenCalledTimes(2);
        });

        it('should handle deletion failures gracefully', async () => {
            const now = Date.now();
            vi.setSystemTime(now);

            const mockUsers = {
                'user-1': {
                    userId: 'user-1',
                    scheduledDeletionAt: now - 1000,
                    status: 'pending'
                }
            };

            (get as any).mockImplementation(async (targetRef: { path?: string }) => {
                if (targetRef?.path === 'deleted_users') {
                    return {
                        exists: () => true,
                        val: () => mockUsers
                    };
                }
                return { exists: () => false, val: () => null };
            });

            // Mock atomic update to fail
            (update as any).mockRejectedValue(new Error('Database error'));

            const result = await scheduledHardDelete('system');

            expect(result.processed).toBe(0);
            expect(result.failed).toBe(1);
        });
    });

    describe('hasPendingDeletion', () => {
        it('should return true if deletion is pending', async () => {
            const mockUser = {
                deletionRequested: true
            };

            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => mockUser
            });

            const result = await hasPendingDeletion('user-123');
            expect(result).toBe(true);
        });

        it('should return false if no deletion pending', async () => {
            const mockUser = {
                deletionRequested: false
            };

            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => mockUser
            });

            const result = await hasPendingDeletion('user-123');
            expect(result).toBe(false);
        });

        it('should return false if user not found', async () => {
            (get as any).mockResolvedValue({
                exists: () => false,
                val: () => null
            });

            const result = await hasPendingDeletion('user-123');
            expect(result).toBe(false);
        });
    });

    describe('getDaysUntilDeletion', () => {
        it('should return correct days remaining', async () => {
            const now = Date.now();
            vi.setSystemTime(now);

            const fiveDaysInMs = 5 * 24 * 60 * 60 * 1000;

            const mockUser = {
                deletionRequested: true,
                scheduledDeletionAt: now + fiveDaysInMs
            };

            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => mockUser
            });

            const result = await getDaysUntilDeletion('user-123');
            expect(result).toBe(5);
        });

        it('should return 0 if deletion time passed', async () => {
            const now = Date.now();
            vi.setSystemTime(now);

            const mockUser = {
                deletionRequested: true,
                scheduledDeletionAt: now - 1000
            };

            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => mockUser
            });

            const result = await getDaysUntilDeletion('user-123');
            expect(result).toBe(0);
        });

        it('should return null if no deletion pending', async () => {
            const mockUser = {
                deletionRequested: false
            };

            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => mockUser
            });

            const result = await getDaysUntilDeletion('user-123');
            expect(result).toBeNull();
        });

        it('should round up to next day', async () => {
            const now = Date.now();
            vi.setSystemTime(now);

            // 2.5 days should round up to 3
            const twoDaysAndHalfMs = 2.5 * 24 * 60 * 60 * 1000;

            const mockUser = {
                deletionRequested: true,
                scheduledDeletionAt: now + twoDaysAndHalfMs
            };

            (get as any).mockResolvedValue({
                exists: () => true,
                val: () => mockUser
            });

            const result = await getDaysUntilDeletion('user-123');
            expect(result).toBe(3);
        });
    });
});
