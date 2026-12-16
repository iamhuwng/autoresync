import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
    dryRunOwnershipMigration,
    runOwnershipMigration,
} from './addOwnershipFields';

const mockGet = vi.fn();
const mockUpdate = vi.fn();

vi.mock('firebase/database', () => ({
    ref: (_db: unknown, path: string) => ({ path }),
    get: (...args: unknown[]) => mockGet(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
}));

vi.mock('../firebase', () => ({
    database: { __mock: true },
}));

describe('addOwnershipFields migration', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUpdate.mockResolvedValue(undefined);

        mockGet.mockImplementation(async (targetRef: { path: string }) => {
            if (targetRef.path === 'tests') {
                return {
                    exists: () => true,
                    val: () => ({
                        'test-missing-vis': {
                            title: 'Unclassified Exam',
                            createdBy: 'teacher-real-uid-001',
                        },
                        'test-unowned': {
                            title: 'Orphan Legacy Exam',
                            createdBy: 'admin-teacher',
                        },
                        'test-already-public': {
                            title: 'Already Verified Public',
                            ownerId: 'teacher-real-uid-002',
                            isPublic: true,
                        },
                    }),
                };
            }

            if (targetRef.path === 'classes') {
                return {
                    exists: () => true,
                    val: () => ({
                        'class-with-teacherId': {
                            name: 'Active Teacher Class',
                            createdBy: 'admin-teacher',
                            teacherId: 'teacher-real-uid-003',
                        },
                        'class-truly-unowned': {
                            name: 'Orphan Legacy Class',
                            createdBy: 'unknown',
                        },
                        'class-valid': {
                            name: 'Valid Class',
                            createdBy: 'teacher-real-uid-004',
                        },
                    }),
                };
            }

            return { exists: () => false, val: () => null };
        });
    });

    it('defaults missing isPublic to false (fail-closed) and preserves existing teacher ownership on tests and classes', async () => {
        const result = await runOwnershipMigration('super-admin-uid-999');

        expect(result.success).toBe(true);
        expect(result.testsUpdated).toBe(2);
        expect(result.classesUpdated).toBe(2);

        // Test with real createdBy preserves teacher UID and sets isPublic: false (never true!)
        expect(mockUpdate).toHaveBeenCalledWith(
            { path: 'tests/test-missing-vis' },
            { ownerId: 'teacher-real-uid-001', isPublic: false }
        );

        // Unowned test falls back to targetOwnerUid and sets isPublic: false
        expect(mockUpdate).toHaveBeenCalledWith(
            { path: 'tests/test-unowned' },
            { ownerId: 'super-admin-uid-999', isPublic: false }
        );

        // Class with placeholder createdBy but valid teacherId preserves teacherId instead of reassigning
        expect(mockUpdate).toHaveBeenCalledWith(
            { path: 'classes/class-with-teacherId' },
            { createdBy: 'teacher-real-uid-003' }
        );

        // Only genuinely unowned class uses fallback targetOwnerUid
        expect(mockUpdate).toHaveBeenCalledWith(
            { path: 'classes/class-truly-unowned' },
            { createdBy: 'super-admin-uid-999' }
        );
    });

    it('reports accurate dry-run counts including unowned fallback breakdown', async () => {
        const summary = await dryRunOwnershipMigration();
        expect(summary).toEqual({
            testsToMigrate: 2,
            classesToMigrate: 2,
            testsUsingFallbackOwner: 1,
            classesUsingFallbackOwner: 1,
        });
    });

    it('rejects short or placeholder targetOwnerUid values', async () => {
        await expect(runOwnershipMigration('legacy-admin')).rejects.toThrow(
            /verified targetOwnerUid/i
        );
    });
});
