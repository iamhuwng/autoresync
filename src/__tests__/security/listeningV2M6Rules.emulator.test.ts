/**
 * Firebase RTDB Emulator security-rules test suite for Listening V2 Milestone 6:
 * - `auth.token.lp` `op: 'upgrade_ref'` (with & without `draftRev`, `fromVer` & `latestVersionNumber + 1` fences)
 * - Book 13-field whitelist compliance on Listening Part ref upgrades
 * - Course placement pin upgrade (`v1 -> v2`) preserving existing active `course_attempt_pins`
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

let testEnv: RulesTestEnvironment;

function teacherLpDb(teacherId: string, lp: Record<string, unknown>) {
  const flat: Record<string, unknown> = { lp_until: Date.now() + 60_000 };
  for (const [k, v] of Object.entries(lp)) {
    if (v !== undefined) flat[`lp_${k}`] = v;
  }
  return testEnv.authenticatedContext(teacherId, flat).database();
}

function teacherDb(teacherId: string) {
  return testEnv.authenticatedContext(teacherId).database();
}

async function seedM6Base() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.database();
    await db.ref('/').set({
      users: {
        'teacher-1': { role: 'teacher', status: 'active' },
        'student-1': { role: 'student', status: 'active' },
      },
      courses: {
        'course-1': { ownerId: 'teacher-1', name: 'Course 1' },
      },
      course_modules: {
        'mod-1': { courseId: 'course-1', name: 'Module 1' },
      },
      course_materials: {
        'pl-1': {
          id: 'pl-1',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'part_1',
          materialKind: 'listening-v2-part',
          snapshotVersionId: 'part_1_v1',
          titleSnapshot: 'Part 1 v1',
          isCopy: false,
          placementPinRuleVersion: 2,
          publicAudioEligible: false,
          order: 0,
          createdAt: 1000,
          updatedAt: 1000,
        },
      },
      material_catalog: {
        books: {
          'book-1': {
            bookId: 'book-1',
            ownerId: 'teacher-1',
            bookMode: 'materials',
            title: 'Listening Book 1',
            status: 'active',
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
          },
        },
        book_nodes: {
          'book-1': {
            'node-1': {
              nodeId: 'node-1',
              bookId: 'book-1',
              type: 'section',
              title: 'Unit 1',
              order: 0,
              createdAt: '2026-01-01',
              updatedAt: '2026-01-01',
              materialRefs: [
                {
                  refId: 'ref-1',
                  materialId: 'part_1',
                  materialKind: 'listening-v2-part',
                  snapshotVersionId: 'part_1_v1',
                  titleSnapshot: 'Part 1 v1',
                  availability: 'available',
                  updateState: 'current',
                  order: 0,
                  addedAt: '2026-01-01',
                  addedBy: 'teacher-1',
                },
              ],
            },
          },
        },
      },
      listening_v2: {
        material_metadata: {
          master_1: {
            engine: 'listening-v2',
            testId: 'master_1',
            ownerId: 'teacher-1',
            title: 'Master 1',
            materialKind: 'listening-v2-full-test',
            state: 'published',
            visibility: 'private',
            latestVersionId: 'master_1_v1',
            latestVersionNumber: 1,
            partRefSummary: { '1': { partMaterialId: 'part_1', versionId: 'part_1_v1' } },
            updatedAt: 1000,
          },
          part_1: {
            engine: 'listening-v2',
            testId: 'part_1',
            ownerId: 'teacher-1',
            title: 'Part 1 v2',
            materialKind: 'listening-v2-part',
            state: 'published',
            visibility: 'private',
            latestVersionId: 'part_1_v2',
            latestVersionNumber: 2,
            updatedAt: 2000,
          },
        },
        drafts: {
          master_1: {
            testId: 'master_1',
            ownerId: 'teacher-1',
            revision: 3,
            publishedVersionId: 'master_1_v1',
            publishedVersionNumber: 1,
            document: { documentId: 'master_1', title: 'Master 1', parts: [{ partId: 'p1', partNumber: 1 }] },
            updatedAt: 1000,
          },
        },
        versions: {
          master_1_v1: {
            versionId: 'master_1_v1',
            versionNumber: 1,
            testId: 'master_1',
            ownerId: 'teacher-1',
            publishedAt: 1000,
            materialKind: 'listening-v2-full-test',
            document: { documentId: 'master_1', title: 'Master 1', parts: [{ partId: 'p1', partNumber: 1 }] },
          },
          part_1_v1: {
            versionId: 'part_1_v1',
            versionNumber: 1,
            testId: 'part_1',
            ownerId: 'teacher-1',
            publishedAt: 1000,
            materialKind: 'listening-v2-part',
            document: { documentId: 'part_1', title: 'Part 1 v1', parts: [{ partId: 'p1', partNumber: 1 }] },
          },
          part_1_v2: {
            versionId: 'part_1_v2',
            versionNumber: 2,
            testId: 'part_1',
            ownerId: 'teacher-1',
            publishedAt: 2000,
            materialKind: 'listening-v2-part',
            document: { documentId: 'part_1', title: 'Part 1 v2', parts: [{ partId: 'p1', partNumber: 1 }] },
          },
        },
        projections: {
          student_safe: {
            part_1_v1: {
              projectionKind: 'student',
              engine: 'listening-v2',
              schemaVersion: 1,
              documentId: 'part_1',
              testId: 'part_1',
              versionId: 'part_1_v1',
              materialKind: 'listening-v2-part',
              parts: [{ partId: 'p1', partNumber: 1 }],
              taskGroups: {},
              interactions: {},
              numbering: { totalQuestions: 1 },
            },
            part_1_v2: {
              projectionKind: 'student',
              engine: 'listening-v2',
              schemaVersion: 1,
              documentId: 'part_1',
              testId: 'part_1',
              versionId: 'part_1_v2',
              materialKind: 'listening-v2-part',
              parts: [{ partId: 'p1', partNumber: 1 }],
              taskGroups: {},
              interactions: {},
              numbering: { totalQuestions: 1 },
            },
          },
        },
        course_attempt_pins: {
          'pl-1': {
            'student-1': {
              'att-1': {
                attemptId: 'att-1',
                versionId: 'part_1_v1',
                placementId: 'pl-1',
                courseId: 'course-1',
                moduleId: 'mod-1',
                materialId: 'part_1',
                publicAudioEligible: false,
                startedAt: 1500,
                status: 'in_progress',
              },
            },
          },
        },
      },
    });
  });
}

describe('Listening V2 M6 RTDB Emulator Rules', () => {
  beforeAll(async () => {
    const rules = readFileSync('database.rules.json', 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-luyentap-m6-rules',
      database: {
        host: '127.0.0.1',
        port: 9000,
        rules,
      },
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  beforeEach(async () => {
    await seedM6Base();
  });

  function buildUpgradePatch(includeDraft: boolean) {
    const patch: Record<string, unknown> = {
      'listening_v2/versions/master_1_upgrade_v2': {
        versionId: 'master_1_upgrade_v2',
        versionNumber: 2,
        testId: 'master_1',
        ownerId: 'teacher-1',
        publishedAt: 3000,
        materialKind: 'listening-v2-full-test',
        publishedVisibility: 'private',
        document: { documentId: 'master_1', title: 'Master 1', parts: [{ partId: 'p1', partNumber: 1 }] },
        partRefs: [{ slot: 1, partMaterialId: 'part_1', versionId: 'part_1_v2' }],
      },
      'listening_v2/version_index/master_1/master_1_upgrade_v2': {
        versionId: 'master_1_upgrade_v2',
        versionNumber: 2,
        testId: 'master_1',
        ownerId: 'teacher-1',
        publishedAt: 3000,
      },
      'listening_v2/projections/student_safe/master_1_upgrade_v2': {
        projectionKind: 'student',
        engine: 'listening-v2',
        schemaVersion: 1,
        documentId: 'master_1',
        testId: 'master_1',
        versionId: 'master_1_upgrade_v2',
        materialKind: 'listening-v2-full-test',
        parts: [{ partId: 'p1', partNumber: 1 }],
        taskGroups: { g1: { taskGroupId: 'g1' } },
        interactions: { i1: { interactionId: 'i1' } },
        numbering: { totalQuestions: 1 },
      },
      'listening_v2/material_metadata/master_1': {
        engine: 'listening-v2',
        testId: 'master_1',
        ownerId: 'teacher-1',
        title: 'Master 1',
        materialKind: 'listening-v2-full-test',
        state: 'published',
        visibility: 'private',
        latestVersionId: 'master_1_upgrade_v2',
        latestVersionNumber: 2,
        partRefSummary: { '1': { partMaterialId: 'part_1', versionId: 'part_1_v2' } },
        updatedAt: 3000,
      },
    };
    if (includeDraft) {
      patch['listening_v2/drafts/master_1'] = {
        testId: 'master_1',
        ownerId: 'teacher-1',
        revision: 4,
        publishedVersionId: 'master_1_upgrade_v2',
        publishedVersionNumber: 2,
        document: { documentId: 'master_1', title: 'Master 1', parts: [{ partId: 'p1', partNumber: 1 }] },
        updatedAt: 3000,
      };
    }
    return patch;
  }

  it('allows lp.op=upgrade_ref with draftRev for clean draft and without draftRev for dirty draft', async () => {
    const dbWithDraft = teacherLpDb('teacher-1', {
      op: 'upgrade_ref',
      id: 'master_1',
      fromVer: 'master_1_v1',
      toVer: 'master_1_upgrade_v2',
      draftRev: 3,
    });
    await assertSucceeds(dbWithDraft.ref('/').update(buildUpgradePatch(true)));

    await seedM6Base();
    const dbDirty = teacherLpDb('teacher-1', {
      op: 'upgrade_ref',
      id: 'master_1',
      fromVer: 'master_1_v1',
      toVer: 'master_1_upgrade_v2',
    });
    await assertSucceeds(dbDirty.ref('/').update(buildUpgradePatch(false)));
  });

  it('rejects lp.op=upgrade_ref when fromVer does not match live latestVersionId or visibility changes concurrently', async () => {
    const dbStale = teacherLpDb('teacher-1', {
      op: 'upgrade_ref',
      id: 'master_1',
      fromVer: 'master_1_v0',
      toVer: 'master_1_upgrade_v2',
    });
    await assertFails(dbStale.ref('/').update(buildUpgradePatch(false)));

    const patchWithVisibilityFlip = buildUpgradePatch(false);
    (patchWithVisibilityFlip['listening_v2/material_metadata/master_1'] as Record<string, unknown>).visibility = 'public';
    const dbFlip = teacherLpDb('teacher-1', {
      op: 'upgrade_ref',
      id: 'master_1',
      fromVer: 'master_1_v1',
      toVer: 'master_1_upgrade_v2',
    });
    await assertFails(dbFlip.ref('/').update(patchWithVisibilityFlip));
  });

  it('enforces Book 13-field whitelist when updating Listening Part Book ref', async () => {
    const db = teacherDb('teacher-1');
    await assertSucceeds(
      db.ref('material_catalog/book_nodes/book-1/node-1/materialRefs/0').set({
        refId: 'ref-1',
        materialId: 'part_1',
        materialKind: 'listening-v2-part',
        snapshotVersionId: 'part_1_v2',
        titleSnapshot: 'Part 1 v2',
        availability: 'available',
        updateState: 'current',
        order: 0,
        addedAt: '2026-01-01',
        addedBy: 'teacher-1',
      }),
    );

    await assertFails(
      db.ref('material_catalog/book_nodes/book-1/node-1/materialRefs/0').set({
        refId: 'ref-1',
        materialId: 'part_1',
        materialKind: 'listening-v2-part',
        snapshotVersionId: 'part_1_v2',
        titleSnapshot: 'Part 1 v2',
        availability: 'available',
        updateState: 'current',
        order: 0,
        addedAt: '2026-01-01',
        addedBy: 'teacher-1',
        unlistedField: 'blocked',
      }),
    );
  });

  it('allows Course placement pin upgrade v1 -> v2 without disturbing active course_attempt_pins', async () => {
    const db = teacherDb('teacher-1');
    await assertSucceeds(
      db.ref('course_materials/pl-1').update({
        snapshotVersionId: 'part_1_v2',
        titleSnapshot: 'Part 1 v2',
        placementPinRuleVersion: 2,
        publicAudioEligible: false,
        updatedAt: 3500,
      }),
    );
  });
});
