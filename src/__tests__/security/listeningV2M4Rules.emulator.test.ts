import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

let environment: RulesTestEnvironment;
const NOW = Date.now();
const FUTURE_UNTIL = NOW + 120_000;

function validMinimalDoc(title = 'Test Title') {
  return {
    schemaVersion: 1,
    engine: 'listening-v2',
    documentId: 'doc-1',
    title,
    description: '',
    difficulty: 'Intermediate',
    durationMinutes: 30,
    tags: [],
    parts: [
      { partNumber: 1, partId: 'part-1', title: 'Part 1', taskGroupIds: [] },
      { partNumber: 2, partId: 'part-2', title: 'Part 2', taskGroupIds: [] },
      { partNumber: 3, partId: 'part-3', title: 'Part 3', taskGroupIds: [] },
      { partNumber: 4, partId: 'part-4', title: 'Part 4', taskGroupIds: [] },
    ],
    taskGroups: {},
    interactions: {},
    optionSets: {},
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe('Listening V2 M4 RTDB Security Rules (Emulator)', () => {
  beforeAll(async () => {
    if (!process.env.FIREBASE_DATABASE_EMULATOR_HOST) {
      throw new Error('FIREBASE_DATABASE_EMULATOR_HOST is required to run RTDB rules tests.');
    }
    environment = await initializeTestEnvironment({
      projectId: 'demo-luyentap-lisv2-m4-rules',
      database: { rules: readFileSync('database.rules.json', 'utf8') },
    });
  });

  beforeEach(async () => {
    await environment.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref().set({
        users: {
          'teacher-1': { role: 'teacher', status: 'active' },
          'teacher-2': { role: 'teacher', status: 'active' },
          'student-1': { role: 'student', status: 'active' },
          'student-2': { role: 'student', status: 'active' },
          'admin-1': { role: 'super_admin', status: 'active' },
        },
        courses: {
          'course-1': { ownerId: 'teacher-1', name: 'IELTS Listening' },
        },
        course_modules: {
          'mod-1': { courseId: 'course-1' },
        },
        listening_v2: {
          drafts: {
            master_legacy: {
              testId: 'master_legacy',
              ownerId: 'teacher-1',
              revision: 2,
              publishedVersionId: 'master_legacy_v1',
              publishedVersionNumber: 1,
              document: validMinimalDoc('Legacy Master'),
              updatedAt: NOW,
            },
          },
          versions: {
            master_legacy_v1: {
              versionId: 'master_legacy_v1',
              versionNumber: 1,
              testId: 'master_legacy',
              ownerId: 'teacher-1',
              publishedAt: NOW,
              publishedFromRevision: 1,
              document: validMinimalDoc('Legacy Master'),
              assetIds: { 'asset-foreign-1': true },
            },
            part_public_v1: {
              versionId: 'part_public_v1',
              versionNumber: 1,
              testId: 'part_public_1',
              ownerId: 'teacher-2',
              materialKind: 'listening-v2-part',
              publishedAt: NOW,
              document: validMinimalDoc('Foreign Part'),
              assetIds: { 'asset-foreign-1': true },
            },
          },
          material_metadata: {
            master_legacy: {
              engine: 'listening-v2',
              testId: 'master_legacy',
              ownerId: 'teacher-1',
              title: 'Legacy Master',
              visibility: 'public',
              state: 'published',
              latestVersionId: 'master_legacy_v1',
              latestVersionNumber: 1,
              partRefSummary: {
                1: { partMaterialId: 'part_public_1', versionId: 'part_public_v1' },
              },
              updatedAt: NOW,
            },
            part_public_1: {
              engine: 'listening-v2',
              testId: 'part_public_1',
              ownerId: 'teacher-2',
              materialKind: 'listening-v2-part',
              title: 'Foreign Part',
              visibility: 'private',
              state: 'archived',
              latestVersionId: 'part_public_v1',
              latestVersionNumber: 1,
              updatedAt: NOW,
            },
          },
        },
        media_assets: {
          'asset-foreign-1': {
            assetId: 'asset-foreign-1',
            canonicalAssetId: 'asset-foreign-1',
            ownerId: 'teacher-2',
            uploadSessionId: 'up-1',
            state: 'committed',
            tempKey: 'temp/listening/teacher-2/up-1/asset-foreign-1-a.mp3',
            durableKey: 'assessment-assets/listening/teacher-2/asset-foreign-1/a.mp3',
            contentType: 'audio/mpeg',
            sizeBytes: 1000,
            checksum: 'a'.repeat(64),
            checksumAlgorithm: 'sha256',
            createdAt: NOW,
            updatedAt: NOW,
            references: {
              versions: {
                part_public_v1: true,
                master_legacy_v1: true,
              },
            },
          },
        },
      });
    });
  });

  afterAll(async () => {
    await environment?.cleanup();
  });

  it('accepts teacher collection creation, pending visibility saves, and revision-one recovery under current rules', async () => {
    const db = environment.authenticatedContext('teacher-1').database();
    const document = validMinimalDoc('Collection draft');
    const ownerId = 'teacher-1';
    const testId = 'collection-draft';
    await assertSucceeds(db.ref().update({
      [`listening_v2/drafts/${testId}`]: { testId, ownerId, document, revision: 1, updatedAt: NOW, compositionMode: 'collection' },
      [`listening_v2/material_metadata/${testId}`]: {
        engine: 'listening-v2', testId, ownerId, title: document.title, materialKind: 'listening-v2-full-test',
        visibility: 'private', state: 'draft', updatedAt: NOW,
      },
    }));
    await assertSucceeds(db.ref(`listening_v2/drafts/${testId}`).update({ revision: 2, pendingVisibility: 'public' }));
    expect((await db.ref(`listening_v2/material_metadata/${testId}/visibility`).get()).val()).toBe('private');
    await assertSucceeds(db.ref('listening_v2/drafts/master_legacy').update({
      revision: 3, pendingVisibility: 'private', compositionMode: 'collection',
    }));
    await environment.withSecurityRulesDisabled(async (context) => {
      await context.database().ref('listening_v2/drafts/master_legacy').remove();
    });
    await assertSucceeds(db.ref('listening_v2/drafts/master_legacy').set({
      testId: 'master_legacy', ownerId, document, revision: 1, updatedAt: NOW,
      publishedVersionId: 'master_legacy_v1', publishedVersionNumber: 1,
      pendingVisibility: 'private', compositionMode: 'collection',
    }));
  });

  it('reserves placementPinRuleVersion on course_materials in M4', async () => {
    const teacherDb = environment.authenticatedContext('teacher-1').database();
    await assertFails(
      teacherDb.ref('course_materials/pl-spoof').set({
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'master_legacy',
        materialKind: 'listening-v2-full-test',
        placementPinRuleVersion: 2,
      }),
    );

    await assertSucceeds(
      teacherDb.ref('course_materials/pl-normal').set({
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'master_legacy',
        materialKind: 'listening-v2-full-test',
        snapshotVersionId: 'master_legacy_v1',
        titleSnapshot: 'Legacy Master',
        isCopy: false,
        placementPinRuleVersion: 2,
        publicAudioEligible: true,
      }),
    );
  });

  it('allows distinct student Course claim auth.token.lcs (op: m4_submit) on test_results + 4 indexes + write-once course_draft_claims without tripping teacher lp guard', async () => {
    const resultId = 'lisv2_result_m4_1';
    const placementId = 'pl-1';
    const subId = 'draft-sub-1';
    const studentCtx = environment.authenticatedContext('student-1', {
      lcs_op: 'm4_submit',
      lcs_pid: placementId,
      lcs_sid: 'student-1',
      lcs_subId: subId,
      lcs_resId: resultId,
      lcs_until: FUTURE_UNTIL,
    });
    const db = studentCtx.database();

    const atomicPatch = {
      [`test_results/${resultId}`]: {
        resultId,
        sessionCode: subId,
        testId: 'master_legacy',
        studentId: 'student-1',
        studentName: 'Student One',
        deliveryEngine: 'listening-v2',
        materialVersionId: 'master_legacy_v1',
        testSkill: 'Listening',
        teacherId: 'teacher-1',
        courseId: 'course-1',
        moduleId: 'mod-1',
        submittedAt: NOW,
        createdAt: NOW,
        listeningContext: {
          mode: 'course_material',
          versionId: 'master_legacy_v1',
          courseId: 'course-1',
          moduleId: 'mod-1',
          placementId,
        },
      },
      [`test_results_by_student/student-1/${resultId}`]: {
        resultId,
        sessionCode: subId,
        testId: 'master_legacy',
        percentage: 80,
        submittedAt: NOW,
      },
      [`test_results_by_session/${subId}/${resultId}`]: {
        resultId,
        studentId: 'student-1',
        studentName: 'Student One',
        percentage: 80,
        submittedAt: NOW,
      },
      [`test_results_by_course/course-1/student-1/${resultId}`]: {
        resultId,
        studentId: 'student-1',
        studentName: 'Student One',
        percentage: 80,
        submittedAt: NOW,
        moduleId: 'mod-1',
      },
      [`teacher_result_keys/teacher-1/${resultId}`]: true,
      [`listening_v2/course_draft_claims/${placementId}/student-1/${subId}`]: {
        kind: 'm4_submitted',
        resultId,
        versionId: 'master_legacy_v1',
        submittedAt: NOW,
      },
    };

    // First atomic commit succeeds!
    await assertSucceeds(db.ref().update(atomicPatch));

    // Duplicate commit with the same claim MUST fail (write-once !data.exists())!
    await assertFails(db.ref().update(atomicPatch));

    // Raw student without lcs claim cannot write to course_draft_claims or Listening test_results
    const rawStudentDb = environment.authenticatedContext('student-1').database();
    await assertFails(
      rawStudentDb.ref(`listening_v2/course_draft_claims/${placementId}/student-1/other-sub`).set({
        kind: 'm4_submitted',
        resultId: 'fake',
        versionId: 'v1',
        submittedAt: NOW,
      }),
    );
  });

  it('enforces immutable materialKind, legacy absent->full-test normalization, everPublicVersionIds on public->private toggle, and Gate 2 & 3 foreign carry-forward', async () => {
    const teacherDb = environment.authenticatedContext('teacher-1').database();

    // Owner visibility toggle public -> private WITHOUT stamping everPublicVersionIds/master_legacy_v1 MUST FAIL
    await assertFails(
      teacherDb.ref('listening_v2/material_metadata/master_legacy').update({
        visibility: 'private',
        updatedAt: NOW + 1,
      }),
    );

    // Owner visibility toggle public -> private WITH everPublicVersionIds/master_legacy_v1: true AND one-time absent->full-test normalization succeeds
    // Note: client visibility toggle requires materialKind unchanged; first normalize via super_admin backfill or publish.
    const adminDb = environment.authenticatedContext('admin-1').database();
    await assertSucceeds(
      adminDb.ref('listening_v2/material_metadata/master_legacy').update({
        materialKind: 'listening-v2-full-test',
        'everPublicVersionIds/master_legacy_v1': true,
      }),
    );

    // After normalization, mutating materialKind to listening-v2-part is FORBIDDEN even for admin
    await assertFails(
      adminDb.ref('listening_v2/material_metadata/master_legacy').update({
        materialKind: 'listening-v2-part',
      }),
    );

    // Owner client can now toggle visibility public -> private while preserving everPublicVersionIds
    await assertSucceeds(
      teacherDb.ref('listening_v2/material_metadata/master_legacy').update({
        visibility: 'private',
        'everPublicVersionIds/master_legacy_v1': true,
        updatedAt: NOW + 2,
      }),
    );

    // Raw teacher client CANNOT forge versions/ directly without auth.token.lp
    await assertFails(
      teacherDb.ref('listening_v2/versions/forged_v2').set({
        versionId: 'forged_v2',
        versionNumber: 2,
        testId: 'master_legacy',
        ownerId: 'teacher-1',
        materialKind: 'listening-v2-full-test',
        publishedAt: NOW + 5,
        document: validMinimalDoc('Forged'),
      }),
    );

    // Worker publish with lp.op === 'publish' carries forward privatized/archived foreign Part (Gate 2 partRefSummary + Gate 3 partAssetPins)!
    const publishDb = environment.authenticatedContext('teacher-1', {
      lp_op: 'publish',
      lp_id: 'master_legacy',
      lp_rev: 2,
      lp_until: FUTURE_UNTIL,
    }).database();

    const v2Doc = validMinimalDoc('Legacy Master v2');
    const v2DocWithForeignAudio = {
      ...v2Doc,
      parts: [
        { ...v2Doc.parts[0], audio: { assetId: 'asset-foreign-1', audioUrl: 'https://cdn.example/a.mp3' } },
        v2Doc.parts[1],
        v2Doc.parts[2],
        v2Doc.parts[3],
      ],
    };

    await assertSucceeds(
      publishDb.ref().update({
        'listening_v2/drafts/master_legacy': {
          testId: 'master_legacy',
          ownerId: 'teacher-1',
          revision: 3,
          publishedVersionId: 'master_legacy_v2',
          publishedVersionNumber: 2,
          document: v2DocWithForeignAudio,
          updatedAt: NOW + 10,
        },
        'listening_v2/versions/master_legacy_v2': {
          versionId: 'master_legacy_v2',
          versionNumber: 2,
          testId: 'master_legacy',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-full-test',
          publishedVisibility: 'private',
          publishedAt: NOW + 10,
          publishedFromRevision: 2,
          document: v2DocWithForeignAudio,
          assetIds: { 'asset-foreign-1': true },
          partAssetPins: { 'asset-foreign-1': 'master_legacy_v1' },
          partRefs: [{ slot: 1, partMaterialId: 'part_public_1', versionId: 'part_public_v1' }],
        },
        'listening_v2/material_metadata/master_legacy': {
          engine: 'listening-v2',
          testId: 'master_legacy',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-full-test',
          title: 'Legacy Master v2',
          visibility: 'private',
          state: 'published',
          latestVersionId: 'master_legacy_v2',
          latestVersionNumber: 2,
          everPublicVersionIds: { master_legacy_v1: true },
          partRefSummary: {
            1: { partMaterialId: 'part_public_1', versionId: 'part_public_v1' },
          },
          updatedAt: NOW + 10,
        },
        'media_assets/asset-foreign-1/references/versions/master_legacy_v2': true,
      }),
    );
  });

  it('enforces M5A lp.op archive/restore rules, ISO archivedAt archive index, and Book owner-branch archived guard (2143)', async () => {
    await environment.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref().update({
        'listening_v2/versions/owned_part_v1': {
          versionId: 'owned_part_v1',
          versionNumber: 1,
          testId: 'owned_part_1',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-part',
          publishedVisibility: 'public',
          publishedAt: NOW,
          document: validMinimalDoc('Owned Part 1'),
        },
        'listening_v2/projections/student_safe/owned_part_v1': {
          engine: 'listening-v2',
          projectionKind: 'student',
          schemaVersion: '2.0',
          documentId: 'owned_part_1',
          testId: 'owned_part_1',
          versionId: 'owned_part_v1',
          parts: [],
          taskGroups: {},
          interactions: {},
          numbering: { totalQuestions: 10 },
        },
        'listening_v2/material_metadata/owned_part_1': {
          engine: 'listening-v2',
          testId: 'owned_part_1',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-part',
          title: 'Owned Part 1',
          visibility: 'public',
          state: 'published',
          latestVersionId: 'owned_part_v1',
          latestVersionNumber: 1,
          everPublicVersionIds: { owned_part_v1: true },
          updatedAt: NOW,
        },
        'material_catalog/books/book-m5a': {
          bookId: 'book-m5a',
          bookMode: 'materials',
          ownerId: 'teacher-1',
          title: 'Book M5A',
          visibility: 'private',
          status: 'active',
          updatedAt: new Date(NOW).toISOString(),
        },
      });
    });

    const teacherDb = environment.authenticatedContext('teacher-1').database();

    // Raw teacher client CANNOT archive without lp.op === 'archive'
    await assertFails(
      teacherDb.ref('listening_v2/material_metadata/owned_part_1').update({
        state: 'archived',
        visibility: 'private',
        archivedFromVisibility: 'public',
      }),
    );

    // Worker archive with lp.op === 'archive' succeeds with archivedFromVisibility + ISO archivedAt archive index
    const archiveDb = environment.authenticatedContext('teacher-1', {
      lp_op: 'archive',
      lp_id: 'owned_part_1',
      lp_ver: 'owned_part_v1',
      lp_until: FUTURE_UNTIL,
    }).database();

    await assertSucceeds(
      archiveDb.ref().update({
        'listening_v2/material_metadata/owned_part_1': {
          engine: 'listening-v2',
          testId: 'owned_part_1',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-part',
          title: 'Owned Part 1',
          visibility: 'private',
          state: 'archived',
          archivedFromVisibility: 'public',
          archivedAt: '2026-12-05T05:00:00.000Z',
          archivedBy: 'teacher-1',
          latestVersionId: 'owned_part_v1',
          latestVersionNumber: 1,
          everPublicVersionIds: { owned_part_v1: true },
          updatedAt: NOW + 20,
        },
        'material_catalog/material_archive_indexes/by_owner/teacher-1/listening-v2-part/owned_part_1': {
          materialId: 'owned_part_1',
          ownerId: 'teacher-1',
          title: 'Owned Part 1',
          visibility: 'public',
          archivedFromVisibility: 'public',
          archivedAt: '2026-12-05T05:00:00.000Z',
          archivedBy: 'teacher-1',
          currentVersionId: 'owned_part_v1',
          questionCount: 10,
        },
      }),
    );

    // Book owner-branch archived guard (2143): adding a NEW Book ref to an archived owned Listening Part MUST FAIL
    await assertFails(
      teacherDb.ref('material_catalog/book_nodes/book-m5a/node-1').set({
        nodeId: 'node-1',
        bookId: 'book-m5a',
        type: 'section',
        title: 'Unit 1',
        order: 0,
        createdAt: '2026-12-05T05:00:00.000Z',
        updatedAt: '2026-12-05T05:00:00.000Z',
        materialRefs: [
          {
            refId: 'ref-archived-1',
            materialId: 'owned_part_1',
            materialKind: 'listening-v2-part',
            snapshotVersionId: 'owned_part_v1',
            titleSnapshot: 'Owned Part 1',
            availability: 'available',
            updateState: 'current',
            order: 0,
            addedAt: '2026-12-05T05:00:00.000Z',
            addedBy: 'teacher-1',
          },
        ],
      }),
    );

    // Worker restore with lp.op === 'restore' succeeds, clearing archivedFromVisibility and archive index
    const restoreDb = environment.authenticatedContext('teacher-1', {
      lp_op: 'restore',
      lp_id: 'owned_part_1',
      lp_ver: 'owned_part_v1',
      lp_until: FUTURE_UNTIL,
    }).database();

    await assertSucceeds(
      restoreDb.ref().update({
        'listening_v2/material_metadata/owned_part_1': {
          engine: 'listening-v2',
          testId: 'owned_part_1',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-part',
          title: 'Owned Part 1',
          visibility: 'private',
          state: 'published',
          latestVersionId: 'owned_part_v1',
          latestVersionNumber: 1,
          everPublicVersionIds: { owned_part_v1: true },
          updatedAt: NOW + 30,
        },
        'material_catalog/material_archive_indexes/by_owner/teacher-1/listening-v2-part/owned_part_1': null,
      }),
    );

    // Whole-record replacement of published material_metadata by ordinary teacher (without lp) MUST FAIL
    await assertFails(
      teacherDb.ref('listening_v2/material_metadata/owned_part_1').set({
        engine: 'listening-v2',
        testId: 'owned_part_1',
        ownerId: 'teacher-1',
        materialKind: 'listening-v2-part',
        title: 'Owned Part 1',
        visibility: 'private',
        state: 'published',
        latestVersionId: 'owned_part_v1',
        latestVersionNumber: 1,
        updatedAt: NOW + 35,
      }),
    );

    // Forging a historical everPublicVersionIds entry via leaf write MUST FAIL
    await assertFails(
      teacherDb.ref('listening_v2/material_metadata/owned_part_1/everPublicVersionIds/forged_v0').set(true),
    );

    // Book shift-safe preservation: seed an existing archived pin at slot 0 + an active published Part, then verify shifting ref-archived-0 to slot 1 SUCCEEDS while adding a second ref-archived-dup FAILS
    await environment.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref().update({
        'listening_v2/material_metadata/owned_part_1/state': 'archived',
        'listening_v2/versions/active_part_2_v1': {
          versionId: 'active_part_2_v1',
          versionNumber: 1,
          testId: 'active_part_2',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-part',
          publishedVisibility: 'private',
          publishedAt: NOW,
          document: validMinimalDoc('Active Part 2'),
        },
        'listening_v2/projections/student_safe/active_part_2_v1': {
          engine: 'listening-v2',
          projectionKind: 'student',
          schemaVersion: '2.0',
          documentId: 'active_part_2',
          testId: 'active_part_2',
          versionId: 'active_part_2_v1',
          parts: [],
          taskGroups: {},
          interactions: {},
          numbering: { totalQuestions: 10 },
        },
        'listening_v2/material_metadata/active_part_2': {
          engine: 'listening-v2',
          testId: 'active_part_2',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-part',
          title: 'Active Part 2',
          visibility: 'private',
          state: 'published',
          latestVersionId: 'active_part_2_v1',
          latestVersionNumber: 1,
          updatedAt: NOW,
        },
        'listening_v2/versions/archived_master_1_v1': {
          versionId: 'archived_master_1_v1',
          versionNumber: 1,
          testId: 'archived_master_1',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-full-test',
          publishedVisibility: 'private',
          publishedAt: NOW,
          document: validMinimalDoc('Archived Master 1'),
        },
        'listening_v2/material_metadata/archived_master_1': {
          engine: 'listening-v2',
          testId: 'archived_master_1',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-full-test',
          title: 'Archived Master 1',
          visibility: 'private',
          state: 'archived',
          archivedFromVisibility: 'private',
          latestVersionId: 'archived_master_1_v1',
          latestVersionNumber: 1,
          updatedAt: NOW,
        },
        'material_catalog/book_nodes/book-m5a/node-shift': {
          nodeId: 'node-shift',
          bookId: 'book-m5a',
          type: 'section',
          title: 'Unit Shift',
          order: 0,
          createdAt: '2026-12-05T05:00:00.000Z',
          updatedAt: '2026-12-05T05:00:00.000Z',
          materialRefs: [
            {
              refId: 'ref-archived-0',
              materialId: 'owned_part_1',
              materialKind: 'listening-v2-part',
              snapshotVersionId: 'owned_part_v1',
              titleSnapshot: 'Owned Part 1',
              availability: 'available',
              updateState: 'current',
              order: 0,
              addedAt: '2026-12-05T05:00:00.000Z',
              addedBy: 'teacher-1',
            },
          ],
        },
      });
    });

    const activeBookRef = {
      refId: 'ref-other-0',
      materialId: 'active_part_2',
      materialKind: 'listening-v2-part',
      snapshotVersionId: 'active_part_2_v1',
      titleSnapshot: 'Active Part 2',
      availability: 'available',
      updateState: 'current',
      order: 0,
      addedAt: '2026-12-05T05:05:00.000Z',
      addedBy: 'teacher-1',
    };
    const shiftedArchivedRef = {
      refId: 'ref-archived-0',
      materialId: 'owned_part_1',
      materialKind: 'listening-v2-part',
      snapshotVersionId: 'owned_part_v1',
      titleSnapshot: 'Owned Part 1',
      availability: 'available',
      updateState: 'current',
      order: 1,
      addedAt: '2026-12-05T05:00:00.000Z',
      addedBy: 'teacher-1',
    };

    // Legitimate index shift of existing ref-archived-0 from slot 0 -> slot 1 SUCCEEDS
    await assertSucceeds(
      teacherDb.ref('material_catalog/book_nodes/book-m5a/node-shift/materialRefs').set([
        activeBookRef,
        shiftedArchivedRef,
      ]),
    );

    // Adding a NEW ref with a different refId referencing the same archived Part MUST FAIL
    await assertFails(
      teacherDb.ref('material_catalog/book_nodes/book-m5a/node-shift/materialRefs').set([
        activeBookRef,
        shiftedArchivedRef,
        { ...shiftedArchivedRef, refId: 'ref-archived-dup', order: 2 },
      ]),
    );

    // Course Master archived guard: adding a NEW Course placement referencing an archived Listening V2 Master MUST FAIL
    await assertFails(
      teacherDb.ref('course_materials/pl-archived-master').set({
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'archived_master_1',
        materialKind: 'listening-v2-full-test',
        snapshotVersionId: 'archived_master_1_v1',
      }),
    );
  });
});
