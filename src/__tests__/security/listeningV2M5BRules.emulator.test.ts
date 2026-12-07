/**
 * Firebase RTDB Emulator security-rules test suite for Listening V2 Milestone 5B:
 * - Validated Course Placement Provenance (`course_materials/$materialId/.validate`)
 *   including No Unvalidated Promotion Guard & trusted `publicAudioEligible`
 * - `auth.token.lcs` `op: 'm5_start'` (all 3 restore flag shapes, singleton lock,
 *   pinned & unpinned legacy Master version checks, atomic mutual exclusion with
 *   `m4_submit` on `course_draft_claims`, commit-time first-attempt invariant)
 * - `auth.token.lcs` `op: 'm5_submit'` (atomic result + 4 indexes + pin completion
 *   + clearing `course_active_attempts`, while preserving M4 `m4_submit`)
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

function studentLcsDb(studentId: string, lcs: Record<string, unknown>) {
  const flat: Record<string, unknown> = { lcs_until: Date.now() + 60_000 };
  for (const [k, v] of Object.entries(lcs)) {
    if (v !== undefined) flat[`lcs_${k}`] = v;
  }
  return testEnv.authenticatedContext(studentId, flat).database();
}

async function seedBase(extra?: Record<string, unknown>) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.database();
    await db.ref('/').set({
      users: {
        'teacher-1': { role: 'teacher', status: 'active' },
        'teacher-2': { role: 'teacher', status: 'active' },
        'student-1': { role: 'student', status: 'active' },
      },
      courses: {
        'course-1': { ownerId: 'teacher-1', name: 'Course 1' },
      },
      course_modules: {
        'mod-1': { courseId: 'course-1', name: 'Module 1' },
      },
      course_enrollments: {
        'enr-1': { studentId: 'student-1', courseId: 'course-1', status: 'active', expiresAt: 0 },
      },
      listening_v2: {
        material_metadata: {
          lisv2_master_1: {
            engine: 'listening-v2',
            testId: 'lisv2_master_1',
            ownerId: 'teacher-1',
            title: 'Master 1',
            materialKind: 'listening-v2-full-test',
            state: 'published',
            visibility: 'private',
            latestVersionId: 'v1',
            latestVersionNumber: 1,
            updatedAt: 1000,
          },
          lisv2_master_archived: {
            engine: 'listening-v2',
            testId: 'lisv2_master_archived',
            ownerId: 'teacher-1',
            title: 'Archived Master',
            materialKind: 'listening-v2-full-test',
            state: 'archived',
            visibility: 'private',
            latestVersionId: 'v_arch',
            latestVersionNumber: 1,
            updatedAt: 1000,
          },
        },
        versions: {
          v1: {
            versionId: 'v1',
            versionNumber: 1,
            testId: 'lisv2_master_1',
            ownerId: 'teacher-1',
            materialKind: 'listening-v2-full-test',
            publishedVisibility: 'private',
            publishedAt: 1000,
            document: { engine: 'listening-v2', documentId: 'doc-1' },
          },
          v_arch: {
            versionId: 'v_arch',
            versionNumber: 1,
            testId: 'lisv2_master_archived',
            ownerId: 'teacher-1',
            materialKind: 'listening-v2-full-test',
            publishedVisibility: 'private',
            publishedAt: 1000,
            document: { engine: 'listening-v2', documentId: 'doc-arch' },
          },
        },
      },
      course_materials: {
        'pl-pinned': {
          id: 'pl-pinned',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          materialKind: 'listening-v2-full-test',
          snapshotVersionId: 'v1',
          titleSnapshot: 'Master 1',
          placementPinRuleVersion: 2,
          publicAudioEligible: false,
          isCopy: false,
          order: 1,
        },
        'pl-legacy-unpinned': {
          id: 'pl-legacy-unpinned',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          isCopy: false,
          order: 2,
        },
        'pl-legacy-archived': {
          id: 'pl-legacy-archived',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_archived',
          isCopy: false,
          order: 3,
        },
      },
      ...(extra ?? {}),
    });
  });
}

describe('Listening V2 M5B RTDB Security Rules (Emulator)', () => {
  beforeAll(async () => {
    if (!process.env.FIREBASE_DATABASE_EMULATOR_HOST) {
      throw new Error('FIREBASE_DATABASE_EMULATOR_HOST is required to run RTDB rules tests.');
    }
    const [host, rawPort] = process.env.FIREBASE_DATABASE_EMULATOR_HOST.split(':');
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-luyentap-m5b-rules',
      database: {
        host,
        port: Number(rawPort ?? 9000),
        rules: readFileSync('database.rules.json', 'utf8'),
      },
    });
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearDatabase();
    await seedBase();
  });

  it('validates M5 Course placements, blocks forged publicAudioEligible, and enforces No Unvalidated Promotion', async () => {
    const teacherDb = testEnv.authenticatedContext('teacher-1').database();

    // Valid new M5 Master placement
    await assertSucceeds(
      teacherDb.ref('course_materials/pl-new-ok').set({
        id: 'pl-new-ok',
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        materialKind: 'listening-v2-full-test',
        snapshotVersionId: 'v1',
        titleSnapshot: 'Master 1',
        placementPinRuleVersion: 2,
        publicAudioEligible: false,
        isCopy: false,
        order: 10,
      }),
    );

    // Forged publicAudioEligible: true on a private material -> DENIED
    await assertFails(
      teacherDb.ref('course_materials/pl-forged-pub').set({
        id: 'pl-forged-pub',
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        materialKind: 'listening-v2-full-test',
        snapshotVersionId: 'v1',
        titleSnapshot: 'Master 1',
        placementPinRuleVersion: 2,
        publicAudioEligible: true,
        isCopy: false,
        order: 11,
      }),
    );

    // First-time promotion of legacy archived Master to placementPinRuleVersion: 2 -> DENIED (fails full adoption!)
    await assertFails(
      teacherDb.ref('course_materials/pl-legacy-archived').set({
        id: 'pl-legacy-archived',
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_archived',
        materialKind: 'listening-v2-full-test',
        snapshotVersionId: 'v_arch',
        titleSnapshot: 'Archived Master',
        placementPinRuleVersion: 2,
        publicAudioEligible: false,
        isCopy: false,
        order: 3,
      }),
    );

    // Fix #2: Another teacher (teacher-2) CANNOT delete or replace teacher-1's validated Master placement
    const teacher2Db = testEnv.authenticatedContext('teacher-2').database();
    await assertFails(teacher2Db.ref('course_materials/pl-pinned').remove());
    await assertFails(
      teacher2Db.ref('course_materials/pl-pinned').set({
        id: 'pl-pinned',
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'other_non_lisv2',
        isCopy: false,
        order: 99,
      }),
    );

    // Fix #10: Order-only edit on validated placement succeeds even after material becomes public
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('listening_v2/material_metadata/lisv2_master_1/visibility').set('public');
    });
    await assertSucceeds(teacherDb.ref('course_materials/pl-pinned/order').set(42));
  });

  it('blocks client-authored Listening V2 Part results without lcs claim and blocks incomplete m5_submit commits', async () => {
    // Fix #1: Ordinary student token cannot forge a test_results row for a Listening V2 material
    const ordinaryStudentDb = testEnv.authenticatedContext('student-1').database();
    await assertFails(
      ordinaryStudentDb.ref('test_results/forged_lisv2_res').set({
        resultId: 'forged_lisv2_res',
        studentId: 'student-1',
        testId: 'lisv2_master_1',
        deliveryEngine: 'listening-v2',
        testSkill: 'Reading',
        submittedAt: 5000,
        createdAt: 5000,
      }),
    );

    // Seed active attempt for Fix #5 partial m5_submit test
    const startDb = studentLcsDb('student-1', {
      op: 'm5_start',
      pid: 'pl-pinned',
      sid: 'student-1',
      attId: 'att-partial',
      ver: 'v1',
      enrId: 'enr-1',
    });
    await assertSucceeds(
      startDb.ref('/').update({
        'listening_v2/course_active_attempts/pl-pinned/student-1': {
          attemptId: 'att-partial',
          versionId: 'v1',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
        },
        'listening_v2/course_attempt_pins/pl-pinned/student-1/att-partial': {
          attemptId: 'att-partial',
          versionId: 'v1',
          placementId: 'pl-pinned',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          publicAudioEligible: false,
          startedAt: 5000,
          status: 'in_progress',
        },
      }),
    );

    // Fix #5: Omitting test_results_by_course or courseAttemptId is DENIED
    const submitDb = studentLcsDb('student-1', {
      op: 'm5_submit',
      pid: 'pl-pinned',
      sid: 'student-1',
      attId: 'att-partial',
      resId: 'res-partial',
      enrId: 'enr-1',
    });
    await assertFails(
      submitDb.ref('/').update({
        'test_results/res-partial': {
          resultId: 'res-partial',
          studentId: 'student-1',
          testId: 'lisv2_master_1',
          deliveryEngine: 'listening-v2',
          testSkill: 'Listening',
          courseId: 'course-1',
          moduleId: 'mod-1',
          sessionCode: 'att-partial',
          teacherId: 'teacher-1',
          listeningContext: { mode: 'course_material', placementId: 'pl-pinned', versionId: 'v1', courseAttemptId: 'att-partial' },
        },
        'test_results_by_student/student-1/res-partial': { resultId: 'res-partial', sessionCode: 'att-partial', testId: 'lisv2_master_1', percentage: 100, submittedAt: 5200 },
        'test_results_by_session/att-partial/res-partial': { resultId: 'res-partial', studentId: 'student-1', studentName: 'Student One', percentage: 100, submittedAt: 5200 },
        'teacher_result_keys/teacher-1/res-partial': true,
        'listening_v2/course_attempt_pins/pl-pinned/student-1/att-partial': {
          attemptId: 'att-partial',
          versionId: 'v1',
          placementId: 'pl-pinned',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          publicAudioEligible: false,
          startedAt: 5000,
          status: 'completed',
          resultId: 'res-partial',
          completedAt: 5200,
        },
        'listening_v2/course_active_attempts/pl-pinned/student-1': null,
      }),
    );
  });

  it('enforces m5_start atomically, blocks all 3 restore_in_progress shapes, and enforces mutual exclusion + first-attempt invariant', async () => {
    // All 3 restore flag shapes block m5_start
    for (const shape of [true, { active: true }, { inProgress: true }]) {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.database().ref('system_flags/restore_in_progress').set(shape);
      });
      const db = studentLcsDb('student-1', {
        op: 'm5_start',
        pid: 'pl-pinned',
        sid: 'student-1',
        attId: 'att-restore',
        ver: 'v1',
        enrId: 'enr-1',
      });
      await assertFails(
        db.ref('/').update({
          'listening_v2/course_active_attempts/pl-pinned/student-1': {
            attemptId: 'att-restore',
            versionId: 'v1',
            courseId: 'course-1',
            moduleId: 'mod-1',
            materialId: 'lisv2_master_1',
          },
          'listening_v2/course_attempt_pins/pl-pinned/student-1/att-restore': {
            attemptId: 'att-restore',
            versionId: 'v1',
            placementId: 'pl-pinned',
            courseId: 'course-1',
            moduleId: 'mod-1',
            materialId: 'lisv2_master_1',
            publicAudioEligible: false,
            startedAt: 5000,
            status: 'in_progress',
          },
        }),
      );
    }

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('system_flags/restore_in_progress').set(null);
    });

    // Revoked enrollment blocks m5_start atomically at commit time
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('course_enrollments/enr-1/status').set('revoked');
    });
    const revokedStartDb = studentLcsDb('student-1', {
      op: 'm5_start',
      pid: 'pl-pinned',
      sid: 'student-1',
      attId: 'att-revoked',
      ver: 'v1',
      enrId: 'enr-1',
    });
    await assertFails(
      revokedStartDb.ref('/').update({
        'listening_v2/course_active_attempts/pl-pinned/student-1': {
          attemptId: 'att-revoked',
          versionId: 'v1',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
        },
        'listening_v2/course_attempt_pins/pl-pinned/student-1/att-revoked': {
          attemptId: 'att-revoked',
          versionId: 'v1',
          placementId: 'pl-pinned',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          publicAudioEligible: false,
          startedAt: 5000,
          status: 'in_progress',
        },
      }),
    );
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('course_enrollments/enr-1/status').set('active');
    });

    // (c) First-attempt M5 start WITH M4 draft attachment succeeds atomically
    const startDb = studentLcsDb('student-1', {
      op: 'm5_start',
      pid: 'pl-pinned',
      sid: 'student-1',
      attId: 'att-1',
      ver: 'v1',
      enrId: 'enr-1',
      subId: 'sub-m4-1',
    });
    await assertSucceeds(
      startDb.ref('/').update({
        'listening_v2/course_active_attempts/pl-pinned/student-1': {
          attemptId: 'att-1',
          versionId: 'v1',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
        },
        'listening_v2/course_attempt_pins/pl-pinned/student-1/att-1': {
          attemptId: 'att-1',
          versionId: 'v1',
          placementId: 'pl-pinned',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          publicAudioEligible: false,
          attachedM4DraftSubmissionId: 'sub-m4-1',
          startedAt: 5000,
          status: 'in_progress',
        },
        'listening_v2/course_draft_claims/pl-pinned/student-1/sub-m4-1': {
          kind: 'm5_attached',
          attemptId: 'att-1',
          versionId: 'v1',
          attachedAt: 5000,
        },
      }),
    );

    // (c) Racing M4 submit on same sub-m4-1 -> DENIED!
    const m4Db = studentLcsDb('student-1', {
      op: 'm4_submit',
      pid: 'pl-pinned',
      sid: 'student-1',
      subId: 'sub-m4-1',
      resId: 'res-m4-dup',
    });
    await assertFails(
      m4Db.ref('/').update({
        'test_results/res-m4-dup': {
          resultId: 'res-m4-dup',
          studentId: 'student-1',
          testId: 'lisv2_master_1',
          deliveryEngine: 'listening-v2',
          testSkill: 'Listening',
          courseId: 'course-1',
          moduleId: 'mod-1',
          sessionCode: 'sub-m4-1',
          teacherId: 'teacher-1',
          listeningContext: { mode: 'course_material', placementId: 'pl-pinned', versionId: 'v1', courseAttemptId: 'att-1' },
        },
        'listening_v2/course_draft_claims/pl-pinned/student-1/sub-m4-1': {
          kind: 'm4_submitted',
          resultId: 'res-m4-dup',
          versionId: 'v1',
          submittedAt: 5100,
        },
      }),
    );

    // Atomic m5_submit commits result + 4 indexes + pin completion + clears active lock
    const submitDb = studentLcsDb('student-1', {
      op: 'm5_submit',
      pid: 'pl-pinned',
      sid: 'student-1',
      attId: 'att-1',
      resId: 'res-m5-1',
      enrId: 'enr-1',
    });
    await assertSucceeds(
      submitDb.ref('/').update({
        'test_results/res-m5-1': {
          resultId: 'res-m5-1',
          studentId: 'student-1',
          testId: 'lisv2_master_1',
          deliveryEngine: 'listening-v2',
          testSkill: 'Listening',
          courseId: 'course-1',
          moduleId: 'mod-1',
          sessionCode: 'att-1',
          teacherId: 'teacher-1',
          listeningContext: { mode: 'course_material', placementId: 'pl-pinned', versionId: 'v1', courseAttemptId: 'att-1' },
        },
        'test_results_by_student/student-1/res-m5-1': { resultId: 'res-m5-1', sessionCode: 'att-1', testId: 'lisv2_master_1', percentage: 100, submittedAt: 5200 },
        'test_results_by_session/att-1/res-m5-1': { resultId: 'res-m5-1', studentId: 'student-1', studentName: 'Student One', percentage: 100, submittedAt: 5200 },
        'test_results_by_course/course-1/student-1/res-m5-1': { resultId: 'res-m5-1', studentId: 'student-1', studentName: 'Student One', percentage: 100, submittedAt: 5200 },
        'teacher_result_keys/teacher-1/res-m5-1': true,
        'listening_v2/course_attempt_pins/pl-pinned/student-1/att-1': {
          attemptId: 'att-1',
          versionId: 'v1',
          placementId: 'pl-pinned',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          publicAudioEligible: false,
          attachedM4DraftSubmissionId: 'sub-m4-1',
          startedAt: 5000,
          status: 'completed',
          resultId: 'res-m5-1',
          completedAt: 5200,
        },
        'listening_v2/course_active_attempts/pl-pinned/student-1': null,
      }),
    );

    // (h) Delayed-start retake trying to attach an M4 draft after att-1 completed -> DENIED by commit-time first-attempt invariant!
    const delayedDb = studentLcsDb('student-1', {
      op: 'm5_start',
      pid: 'pl-pinned',
      sid: 'student-1',
      attId: 'att-2',
      ver: 'v1',
      enrId: 'enr-1',
      subId: 'sub-m4-late',
    });
    await assertFails(
      delayedDb.ref('/').update({
        'listening_v2/course_active_attempts/pl-pinned/student-1': {
          attemptId: 'att-2',
          versionId: 'v1',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
        },
        'listening_v2/course_attempt_pins/pl-pinned/student-1/att-2': {
          attemptId: 'att-2',
          versionId: 'v1',
          placementId: 'pl-pinned',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          publicAudioEligible: false,
          attachedM4DraftSubmissionId: 'sub-m4-late',
          startedAt: 6000,
          status: 'in_progress',
        },
        'listening_v2/course_draft_claims/pl-pinned/student-1/sub-m4-late': {
          kind: 'm5_attached',
          attemptId: 'att-2',
          versionId: 'v1',
          attachedAt: 6000,
        },
      }),
    );

    // Retake WITHOUT subId succeeds!
    const retakeDb = studentLcsDb('student-1', {
      op: 'm5_start',
      pid: 'pl-pinned',
      sid: 'student-1',
      attId: 'att-2',
      ver: 'v1',
      enrId: 'enr-1',
    });
    await assertSucceeds(
      retakeDb.ref('/').update({
        'listening_v2/course_active_attempts/pl-pinned/student-1': {
          attemptId: 'att-2',
          versionId: 'v1',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
        },
        'listening_v2/course_attempt_pins/pl-pinned/student-1/att-2': {
          attemptId: 'att-2',
          versionId: 'v1',
          placementId: 'pl-pinned',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          publicAudioEligible: false,
          startedAt: 6000,
          status: 'in_progress',
        },
      }),
    );
  });

  it('(g) rejects m5_start on unpinned legacy Master if latestVersionId changed mid-flight', async () => {
    const staleDb = studentLcsDb('student-1', {
      op: 'm5_start',
      pid: 'pl-legacy-unpinned',
      sid: 'student-1',
      attId: 'att-stale',
      ver: 'v_wrong',
      enrId: 'enr-1',
    });
    await assertFails(
      staleDb.ref('/').update({
        'listening_v2/course_active_attempts/pl-legacy-unpinned/student-1': {
          attemptId: 'att-stale',
          versionId: 'v_wrong',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
        },
        'listening_v2/course_attempt_pins/pl-legacy-unpinned/student-1/att-stale': {
          attemptId: 'att-stale',
          versionId: 'v_wrong',
          placementId: 'pl-legacy-unpinned',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          publicAudioEligible: false,
          startedAt: 5000,
          status: 'in_progress',
        },
      }),
    );
  });
});
