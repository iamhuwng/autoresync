/**
 * Migration Script: Add Ownership Fields
 *
 * Migrates legacy tests and classes that are missing canonical ownership fields:
 * - Tests: backfills `ownerId` (preserving valid `createdBy` UIDs first; only
 *   falling back to `targetOwnerUid` for unowned/placeholder records) and
 *   defaults missing `isPublic` to `false` (fail-closed private).
 * - Classes: backfills `createdBy` (preserving valid `ownerId` / `teacherId`
 *   UIDs first; only falling back to `targetOwnerUid` for unowned/placeholder
 *   records).
 */

import { ref, get, update } from 'firebase/database';
import { database } from '../firebase';
import type { TestData } from '../testStorage';
import { withRestoreGuard } from '../restoreGuard';

export interface MigrationResult {
  success: boolean;
  testsUpdated: number;
  classesUpdated: number;
  errors: string[];
}

export interface OwnershipMigrationDryRun {
  testsToMigrate: number;
  classesToMigrate: number;
  testsUsingFallbackOwner: number;
  classesUsingFallbackOwner: number;
}

const LEGACY_PLACEHOLDER_OWNERS = new Set([
  '',
  'teacher-default',
  'admin-teacher',
  'unknown',
  'legacy-admin',
]);

function isValidExistingUid(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length > 10 && !LEGACY_PLACEHOLDER_OWNERS.has(trimmed);
}

function resolveExistingClassOwner(classData: Record<string, unknown>): string | null {
  if (isValidExistingUid(classData.createdBy)) return classData.createdBy.trim();
  if (isValidExistingUid(classData.ownerId)) return classData.ownerId.trim();
  if (isValidExistingUid(classData.teacherId)) return classData.teacherId.trim();
  return null;
}

function resolveExistingTestOwner(test: Record<string, unknown>): string | null {
  if (isValidExistingUid(test.ownerId)) return test.ownerId.trim();
  if (isValidExistingUid(test.createdBy)) return test.createdBy.trim();
  return null;
}

/**
 * Migrate all tests to include canonical ownership and fail-closed visibility fields
 */
async function migrateTests(targetOwnerUid: string): Promise<{ updated: number; errors: string[] }> {
  const errors: string[] = [];
  let updated = 0;

  try {
    const testsRef = ref(database, 'tests');
    const snapshot = await get(testsRef);

    if (!snapshot.exists()) {
      return { updated: 0, errors: [] };
    }

    const tests = snapshot.val() as Record<string, Record<string, unknown>>;
    const testIds = Object.keys(tests);

    for (const testId of testIds) {
      const test = tests[testId];
      if (!test || typeof test !== 'object') continue;

      const hasValidOwner = isValidExistingUid(test.ownerId);
      const hasExplicitVisibility = typeof test.isPublic === 'boolean';

      if (hasValidOwner && hasExplicitVisibility) {
        continue;
      }

      try {
        const updates: Partial<TestData> = {};

        if (!hasValidOwner) {
          const existingOwner = resolveExistingTestOwner(test);
          updates.ownerId = existingOwner ?? targetOwnerUid;
        }

        // Fail-closed: never auto-publish legacy tests with missing visibility
        if (!hasExplicitVisibility) {
          updates.isPublic = false;
        }

        const testRef = ref(database, `tests/${testId}`);
        await update(testRef, updates);
        updated++;
      } catch (error) {
        const errorMsg = `Failed to migrate test ${testId}: ${error instanceof Error ? error.message : 'Unknown error'}`;
        console.error(`❌ ${errorMsg}`);
        errors.push(errorMsg);
      }
    }

    return { updated, errors };
  } catch (error) {
    const errorMsg = `Failed to fetch tests: ${error instanceof Error ? error.message : 'Unknown error'}`;
    console.error(`❌ ${errorMsg}`);
    return { updated, errors: [errorMsg, ...errors] };
  }
}

/**
 * Migrate classes missing a valid `createdBy` UID without stripping existing teacher ownership
 */
async function migrateClasses(targetOwnerUid: string): Promise<{ updated: number; errors: string[] }> {
  const errors: string[] = [];
  let updated = 0;

  try {
    const classesRef = ref(database, 'classes');
    const snapshot = await get(classesRef);

    if (!snapshot.exists()) {
      return { updated: 0, errors: [] };
    }

    const classes = snapshot.val() as Record<string, Record<string, unknown>>;
    const classIds = Object.keys(classes);

    for (const classId of classIds) {
      const classData = classes[classId];
      if (!classData || typeof classData !== 'object') continue;

      // Skip classes that already have a valid authenticated UID in createdBy
      if (isValidExistingUid(classData.createdBy)) {
        continue;
      }

      try {
        // Preserve existing verified teacher ownership from ownerId/teacherId before falling back
        const resolvedOwner = resolveExistingClassOwner(classData) ?? targetOwnerUid;
        const updates = { createdBy: resolvedOwner };

        const classRef = ref(database, `classes/${classId}`);
        await update(classRef, updates);
        updated++;
      } catch (error) {
        const errorMsg = `Failed to migrate class ${classId}: ${error instanceof Error ? error.message : 'Unknown error'}`;
        console.error(`❌ ${errorMsg}`);
        errors.push(errorMsg);
      }
    }

    return { updated, errors };
  } catch (error) {
    const errorMsg = `Failed to fetch classes: ${error instanceof Error ? error.message : 'Unknown error'}`;
    console.error(`❌ ${errorMsg}`);
    return { updated, errors: [errorMsg, ...errors] };
  }
}

/**
 * Run the complete ownership migration
 */
export async function runOwnershipMigration(targetOwnerUid: string): Promise<MigrationResult> {
  if (!isValidExistingUid(targetOwnerUid)) {
    throw new Error('A verified targetOwnerUid is required.');
  }

  const normalizedTargetUid = targetOwnerUid.trim();
  const testResults = await migrateTests(normalizedTargetUid);
  const classResults = await migrateClasses(normalizedTargetUid);

  return {
    success: testResults.errors.length === 0 && classResults.errors.length === 0,
    testsUpdated: testResults.updated,
    classesUpdated: classResults.updated,
    errors: [...testResults.errors, ...classResults.errors],
  };
}

/** Execute the ownership migration behind the restore guard. */
export const runOwnershipMigrationGuarded = withRestoreGuard<MigrationResult>(
  'ownership-migration',
  { success: false, testsUpdated: 0, classesUpdated: 0, errors: ['Blocked while restore is in progress.'] },
)(runOwnershipMigration);

/**
 * Dry run - check what would be migrated without making changes
 */
export async function dryRunOwnershipMigration(): Promise<OwnershipMigrationDryRun> {
  let testsToMigrate = 0;
  let classesToMigrate = 0;
  let testsUsingFallbackOwner = 0;
  let classesUsingFallbackOwner = 0;

  const testsRef = ref(database, 'tests');
  const testsSnapshot = await get(testsRef);

  if (testsSnapshot.exists()) {
    const tests = testsSnapshot.val() as Record<string, Record<string, unknown>>;
    for (const test of Object.values(tests)) {
      if (!test || typeof test !== 'object') continue;
      const hasValidOwner = isValidExistingUid(test.ownerId);
      const hasExplicitVisibility = typeof test.isPublic === 'boolean';
      if (!hasValidOwner || !hasExplicitVisibility) {
        testsToMigrate++;
        if (!hasValidOwner && !resolveExistingTestOwner(test)) {
          testsUsingFallbackOwner++;
        }
      }
    }
  }

  const classesRef = ref(database, 'classes');
  const classesSnapshot = await get(classesRef);

  if (classesSnapshot.exists()) {
    const classes = classesSnapshot.val() as Record<string, Record<string, unknown>>;
    for (const classData of Object.values(classes)) {
      if (!classData || typeof classData !== 'object') continue;
      if (!isValidExistingUid(classData.createdBy)) {
        classesToMigrate++;
        if (!resolveExistingClassOwner(classData)) {
          classesUsingFallbackOwner++;
        }
      }
    }
  }

  return {
    testsToMigrate,
    classesToMigrate,
    testsUsingFallbackOwner,
    classesUsingFallbackOwner,
  };
}
