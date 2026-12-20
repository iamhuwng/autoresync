import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

const hasDatabaseEmulator = Boolean(process.env.FIREBASE_DATABASE_EMULATOR_HOST);
const describeEmulator = hasDatabaseEmulator ? describe : describe.skip;
const DATABASE_RULES = readFileSync('database.rules.json', 'utf8');
let testEnv: RulesTestEnvironment;

const activeClass = {
  name: 'Surviving Class',
  createdBy: 'teacher-1',
  courseId: 'course-1',
  status: 'active',
  students: {
    'student-1': { status: 'active' },
  },
};

const privateTest = {
  id: 'test-1',
  title: 'Supported test',
  ownerId: 'teacher-1',
  createdBy: 'teacher-1',
  isPublic: false,
  authoringVersioning: {
    frozen: false,
  },
};

const readingV2Material = {
  materialId: 'reading-v2-1',
  ownerId: 'teacher-1',
  deliveryEngine: 'reading-v2',
  title: 'Reading V2 material',
  publishedSnapshotVersionId: 'snapshot-1',
  state: 'published',
};

const retainedResult = {
  resultId: 'result-1',
  studentId: 'student-1',
  testId: 'test-1',
  testTitle: 'Retained result',
  questionResults: {
    1: {
      question: 'Saved question',
      studentAnswer: 'A',
      correctAnswer: 'A',
      isCorrect: true,
    },
  },
  visibility: {
    ownershipResolved: true,
    visibilityOwnerTeacherId: 'teacher-1',
    contextType: 'course_material',
    sourceType: 'class',
    sourceId: 'class-1',
    classId: 'class-1',
    courseId: 'course-1',
  },
  submittedAt: 1_700_000_010_000,
};

describe('retired material RTDB rules', () => {
  it('locks retired Quiz and Live Session rules while preserving protected result and Reading V2 rules', () => {
    const rules = JSON.parse(DATABASE_RULES) as { rules: Record<string, any> };

    expect(rules.rules['.write']).toBe(false);
    expect(rules.rules.quizzes?.['.read']).toBe(false);
    expect(rules.rules.quizzes?.['.write']).toBe(false);
    expect(rules.rules.game_sessions?.['.read']).toBe(false);
    expect(rules.rules.game_sessions?.['.write']).toBe(false);
    expect(rules.rules.tests?.$testId?.['.read']).toContain("data.child('ownerId').val() === auth.uid");
    expect(rules.rules.reading_v2?.material_metadata?.$materialId?.['.validate']).toContain(
      "newData.child('deliveryEngine').val() === 'reading-v2'",
    );
    expect(rules.rules.test_results?.$resultId?.['.read']).toContain(
      "data.child('studentId').val() === auth.uid",
    );
  });

  describeEmulator('emulator enforcement', () => {
    beforeAll(async () => {
      testEnv = await initializeTestEnvironment({
        projectId: 'demo-retired-material-rules',
        database: { rules: DATABASE_RULES },
      });
    }, 30000);

    beforeEach(async () => {
      await testEnv.clearDatabase();
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const db = context.database();
        await db.ref().update({
          'users/teacher-1/role': 'teacher',
          'users/teacher-2/role': 'teacher',
          'users/student-1/role': 'student',
          'users/admin-1/role': 'super_admin',
          'tests/test-1': privateTest,
          'reading_v2/material_metadata/reading-v2-1': readingV2Material,
          'test_results/result-1': retainedResult,
          'test_results_by_student/student-1/result-1': {
            resultId: 'result-1',
            submittedAt: retainedResult.submittedAt,
          },
          'classes/class-1': activeClass,
          'game_sessions/TEST123': { sessionCode: 'TEST123' },
        });
      });
    });

    it('denies retired /quizzes client reads and writes', async () => {
      const teacher = testEnv.authenticatedContext('teacher-1').database();
      const student = testEnv.authenticatedContext('student-1').database();

      await assertFails(teacher.ref('quizzes/quiz-1').once('value'));
      await assertFails(student.ref('quizzes/quiz-1').once('value'));
      await assertFails(teacher.ref('quizzes/quiz-1').set({
        id: 'quiz-1',
        title: 'Retired quiz',
      }));
      await assertFails(student.ref('quizzes/quiz-1').set({
        id: 'quiz-1',
        title: 'Retired quiz',
      }));
    });

    it('keeps supported /tests ownership rules intact', async () => {
      const owner = testEnv.authenticatedContext('teacher-1').database();
      const otherTeacher = testEnv.authenticatedContext('teacher-2').database();
      const admin = testEnv.authenticatedContext('admin-1').database();

      await assertSucceeds(owner.ref('tests/test-1').once('value'));
      await assertSucceeds(admin.ref('tests/test-1').once('value'));
      await assertFails(otherTeacher.ref('tests/test-1').once('value'));
      await assertSucceeds(owner.ref('tests/test-new').set({
        ...privateTest,
        id: 'test-new',
      }));
      await assertFails(otherTeacher.ref('tests/test-1').update({
        title: 'Cross-owner edit',
      }));
    });

    it('keeps Reading V2 paths protected and writable by the owner/admin only', async () => {
      const owner = testEnv.authenticatedContext('teacher-1').database();
      const otherTeacher = testEnv.authenticatedContext('teacher-2').database();
      const admin = testEnv.authenticatedContext('admin-1').database();

      await assertSucceeds(owner.ref('reading_v2/material_metadata/reading-v2-1').once('value'));
      await assertSucceeds(admin.ref('reading_v2/material_metadata/reading-v2-1').once('value'));
      await assertFails(otherTeacher.ref('reading_v2/material_metadata/reading-v2-1').once('value'));
      await assertSucceeds(owner.ref('reading_v2/drafts/draft-new').set({
        draftId: 'draft-new',
        ownerId: 'teacher-1',
        document: {
          documentId: 'doc-new',
          deliveryEngine: 'reading-v2',
          plane: 'canonical',
          schemaVersion: 1,
          title: 'Reading V2 draft',
        },
        revision: 1,
        lastOperationId: 'op-1',
        state: 'draft',
        createdAt: '2026-04-25T00:00:00.000Z',
        updatedAt: '2026-04-25T00:00:00.000Z',
      }));
      await assertFails(otherTeacher.ref('reading_v2/drafts/draft-new').once('value'));
      await assertFails(owner.ref('reading_v2/material_metadata/reading-v2-bad').set({
        ...readingV2Material,
        materialId: 'reading-v2-bad',
        deliveryEngine: 'reading-v1',
      }));
    });

    it('keeps retained academic result reads available through saved result and index records', async () => {
      const student = testEnv.authenticatedContext('student-1').database();
      const owner = testEnv.authenticatedContext('teacher-1').database();
      const otherTeacher = testEnv.authenticatedContext('teacher-2').database();
      const admin = testEnv.authenticatedContext('admin-1').database();

      await assertSucceeds(student.ref('test_results/result-1').once('value'));
      await assertSucceeds(owner.ref('test_results/result-1').once('value'));
      await assertSucceeds(admin.ref('test_results/result-1').once('value'));
      await assertFails(otherTeacher.ref('test_results/result-1').once('value'));
      await assertSucceeds(student.ref('test_results_by_student/student-1/result-1').once('value'));
      await assertFails(otherTeacher.ref('test_results_by_student/student-1/result-1').once('value'));
    });

    it('denies non-admin reads and all client writes to retired /game_sessions', async () => {
      const teacher = testEnv.authenticatedContext('teacher-1').database();
      const student = testEnv.authenticatedContext('student-1').database();
      const admin = testEnv.authenticatedContext('admin-1').database();

      await assertFails(teacher.ref('game_sessions/TEST123').once('value'));
      await assertFails(student.ref('game_sessions/TEST123').once('value'));
      await assertFails(teacher.ref('game_sessions/TESTNEW').set({
        sessionCode: 'TESTNEW',
        testId: 'test-new',
      }));
      await assertFails(student.ref('game_sessions/TESTNEW').set({
        sessionCode: 'TESTNEW',
        testId: 'test-new',
      }));
      await assertFails(admin.ref('game_sessions/TESTNEW').set({
        sessionCode: 'TESTNEW',
        testId: 'test-new',
      }));
      await assertFails(admin.ref('game_sessions/TEST123').remove());
    });
  });
});

afterAll(async () => {
  await testEnv?.cleanup();
});
