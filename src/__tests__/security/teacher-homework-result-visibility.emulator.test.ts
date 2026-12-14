// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

let environment: RulesTestEnvironment;
const resultId = 'reading-v2-result-homework';
const result = {
  resultId,
  studentId: 'student',
  teacherId: 'teacher',
  testId: 'reading-passage-set:homework-1',
  testType: 'ielts-reading-v2',
  testSkill: 'reading',
  deliveryEngine: 'reading-v2',
  sessionCode: 'reading-v2',
  createdAt: 1000,
  submittedAt: 1000,
  context: {
    type: 'homework',
    source: { type: 'homework', id: 'homework-1' },
    assignment: { homeworkId: 'homework-1' },
  },
  visibility: {
    contextType: 'homework',
    sourceType: 'homework',
    sourceId: 'homework-1',
    homeworkId: 'homework-1',
    ownershipResolved: true,
    visibilityOwnerTeacherId: 'teacher',
  },
};

beforeAll(async () => {
  if (!process.env.FIREBASE_DATABASE_EMULATOR_HOST) {
    throw Error('An isolated RTDB emulator namespace is required');
  }

  const [host, port] = process.env.FIREBASE_DATABASE_EMULATOR_HOST.split(':');
  environment = await initializeTestEnvironment({
    projectId: 'demo-teacher-homework-result-visibility',
    database: {
      host,
      port: Number(port),
      rules: readFileSync('database.rules.json', 'utf8'),
    },
  });

  await environment.withSecurityRulesDisabled(async (context) => {
    await context.database().ref().set({
      users: {
        student: { role: 'student' },
        teacher: { role: 'teacher' },
        foreign: { role: 'teacher' },
      },
      test_results: { [resultId]: result },
      teacher_result_keys: { teacher: { [resultId]: true } },
    });
  });
});

afterAll(async () => {
  await environment?.clearDatabase();
  await environment?.cleanup();
});

it('allows the assigning teacher to read resolved homework results for non-Writing tests', async () => {
  const teacher = environment.authenticatedContext('teacher').database();
  const foreign = environment.authenticatedContext('foreign').database();

  expect((await assertSucceeds(teacher.ref(`test_results/${resultId}`).get())).val()).toEqual(result);
  await assertFails(foreign.ref(`test_results/${resultId}`).get());
});

it('keeps unresolved homework results private', async () => {
  const unresolvedId = `${resultId}-unresolved`;
  await environment.withSecurityRulesDisabled(async (context) => {
    await context.database().ref(`test_results/${unresolvedId}`).set({
      ...result,
      resultId: unresolvedId,
      visibility: { ...result.visibility, ownershipResolved: false, visibilityOwnerTeacherId: null },
    });
  });

  await assertFails(
    environment.authenticatedContext('teacher').database().ref(`test_results/${unresolvedId}`).get(),
  );
});

it('allows only the assigned teacher to read schemaVersion 5 studentPrivateHomework results and denies cross-teacher or tampered reads', async () => {
  const v5Id = 'solo-private-homework-v5';
  const v5Result = {
    resultId: v5Id,
    studentId: 'student',
    testId: 'ielts-reading-1',
    testType: 'IELTS',
    testSkill: 'Reading',
    isGuest: false,
    sessionCode: 'listening_solo__homework__student__ielts-reading-1__homework-2__sub-v5__submit',
    createdAt: 2000,
    submittedAt: 1900,
    context: {
      type: 'homework',
      source: { type: 'homework', id: 'homework-2', submissionId: 'sub-v5' },
      assignment: { homeworkId: 'homework-2' },
    },
    visibility: {
      contextType: 'homework',
      sourceType: 'homework',
      sourceId: 'homework-2',
      homeworkId: 'homework-2',
      ownershipResolved: false,
    },
  };
  const v5Receipt = {
    schemaVersion: 5,
    materialType: 'quiz',
    contextType: 'homework',
    resultId: v5Id,
    studentId: 'student',
    ownerTeacherId: 'teacher',
    homeworkId: 'homework-2',
    homeworkSubmissionId: 'sub-v5',
    testId: 'ielts-reading-1',
    submittedAt: 1900,
    createdAt: 2000,
    homeworkSubmittedAt: 2100,
    sourceRulesCutoff: '2026-10-02T02:22:09.862Z',
  };

  const teacher = environment.authenticatedContext('teacher').database();
  const foreign = environment.authenticatedContext('foreign').database();
  const student = environment.authenticatedContext('student').database();

  // Seed private result WITHOUT receipt first -> teacher must be denied
  await environment.withSecurityRulesDisabled(async (context) => {
    await context.database().ref(`test_results/${v5Id}`).set(v5Result);
  });
  await assertFails(teacher.ref(`test_results/${v5Id}`).get());
  await assertFails(foreign.ref(`test_results/${v5Id}`).get());

  // Neither student nor teacher may forge a v5 receipt directly from client
  await assertFails(student.ref(`result_notification_authority/${v5Id}`).set(v5Receipt));
  await assertFails(teacher.ref(`result_notification_authority/${v5Id}`).set(v5Receipt));

  // Server writes verified v5 receipt -> assigned teacher succeeds, unrelated teacher still denied
  await environment.withSecurityRulesDisabled(async (context) => {
    await context.database().ref(`result_notification_authority/${v5Id}`).set(v5Receipt);
  });
  expect((await assertSucceeds(teacher.ref(`test_results/${v5Id}`).get())).val()).toEqual(v5Result);
  await assertFails(foreign.ref(`test_results/${v5Id}`).get());

  // Negative checks: writing skill, listening engine, submission mismatch, or cross-context field under v5 -> denied
  const invalidVariants = [
    { suffix: 'writing', patch: { testSkill: 'writing' } },
    { suffix: 'listening', patch: { deliveryEngine: 'listening' } },
    { suffix: 'cross-class', patch: { classId: 'class-1' } },
    { suffix: 'teacher-field', patch: { teacherId: 'teacher' } },
    {
      suffix: 'sub-mismatch',
      patch: {
        context: {
          type: 'homework',
          source: { type: 'homework', id: 'homework-2', submissionId: 'other-sub' },
          assignment: { homeworkId: 'homework-2' },
        },
      },
    },
  ];
  for (const variant of invalidVariants) {
    const id = `${v5Id}-${variant.suffix}`;
    await environment.withSecurityRulesDisabled(async (context) => {
      await context.database().ref(`test_results/${id}`).set({ ...v5Result, resultId: id, ...variant.patch });
      await context.database().ref(`result_notification_authority/${id}`).set({ ...v5Receipt, resultId: id });
    });
    await assertFails(teacher.ref(`test_results/${id}`).get());
  }
});
