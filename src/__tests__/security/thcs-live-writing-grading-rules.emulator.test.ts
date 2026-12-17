import { afterAll, beforeEach, describe, expect, it } from 'vitest';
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

const SESSION_CODE = 'THCSLIVE1';
const TEST_ID = 'thcs-test-1';

describe('THCS live-session writing grading RTDB rules', () => {
  it('restricts game_sessions/$sessionCode/results/$studentId/questionResults/$qNum writes to the owning teacher', () => {
    const parsed = JSON.parse(DATABASE_RULES) as { rules: Record<string, any> };
    const qRule = parsed.rules.game_sessions?.$sessionCode?.results?.$studentId?.questionResults?.$questionNumber;
    expect(qRule).toBeDefined();
    expect(qRule['.write']).toContain("role').val() === 'teacher'");
    expect(qRule['.validate']).toContain("gradingTier').val() === 'teacher-graded'");
    expect(parsed.rules.game_sessions?.$sessionCode?.results?.['.write']).toBeUndefined();
    expect(parsed.rules.game_sessions?.$sessionCode?.results?.$studentId?.['.write']).toBeUndefined();
  });

  describeEmulator('emulator enforcement', () => {
    beforeEach(async () => {
      testEnv = await initializeTestEnvironment({
        projectId: 'demo-thcs-live-writing-rules',
        database: { rules: DATABASE_RULES },
      });
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const db = context.database();
        await db.ref('users/teacher-1/role').set('teacher');
        await db.ref('users/teacher-2/role').set('teacher');
        await db.ref('users/student-1/role').set('student');
        await db.ref('users/student-2/role').set('student');
        await db.ref(`tests/${TEST_ID}`).set({
          id: TEST_ID,
          testType: 'THCS-THPT',
          title: 'THCS Midterm',
        });
        await db.ref(`game_sessions/${SESSION_CODE}`).set({
          sessionCode: SESSION_CODE,
          status: 'in-progress',
          expiresAt: Date.now() + 60 * 60 * 1000,
          testId: TEST_ID,
          createdAt: 1_700_000_000_000,
          createdByUserId: 'teacher-1',
          players: {
            'student-1': { joinedAt: 1_700_000_000_001, isConnected: true },
          },
          results: {
            'student-1': {
              studentId: 'student-1',
              testId: TEST_ID,
              totalPoints: 0,
              maxPoints: 2,
              scaledScore: 0,
              gradingStatus: 'auto-graded',
              questionResults: {
                1: {
                  questionNumber: 1,
                  studentAnswer: 'She is pretty.',
                  pointsMax: 2,
                  pointsEarned: 0,
                  isCorrect: false,
                  writingResult: {
                    studentAnswer: 'She is pretty.',
                    modelAnswers: ['She is very pretty.'],
                    gradingTier: 'pending',
                  },
                },
              },
            },
          },
        });
      });
    });

    afterAll(async () => {
      await testEnv?.cleanup();
    });

    it('blocks students from forging or mutating their own live-session writing scores or totals', async () => {
      const studentDb = testEnv.authenticatedContext('student-1').database();
      const otherStudentDb = testEnv.authenticatedContext('student-2').database();

      // Direct questionResult score forgery attempt by owning student
      await assertFails(
        studentDb.ref(`game_sessions/${SESSION_CODE}/results/student-1/questionResults/1`).update({
          pointsEarned: 2,
          isCorrect: true,
          writingResult: {
            studentAnswer: 'She is pretty.',
            modelAnswers: ['She is very pretty.'],
            gradingTier: 'auto-correct',
            aiScore: 100,
          },
        }),
      );

      // Summary total/scaledScore forgery attempt by owning student
      await assertFails(
        studentDb.ref(`game_sessions/${SESSION_CODE}/results/student-1`).update({
          totalPoints: 2,
          scaledScore: 10,
          gradingStatus: 'fully-graded',
        }),
      );

      // Cross-student forgery attempt
      await assertFails(
        otherStudentDb.ref(`game_sessions/${SESSION_CODE}/results/student-1/questionResults/1`).update({
          pointsEarned: 2,
          isCorrect: true,
        }),
      );
    });

    it('allows only the session-owning teacher to record valid bounded teacher-graded writing scores', async () => {
      const ownerTeacherDb = testEnv.authenticatedContext('teacher-1').database();
      const otherTeacherDb = testEnv.authenticatedContext('teacher-2').database();
      const eventId = '11111111-1111-4111-8111-111111111111';

      // Non-owning teacher is denied
      await assertFails(
        otherTeacherDb.ref(`game_sessions/${SESSION_CODE}/results/student-1/questionResults/1`).update({
          pointsEarned: 2,
          isCorrect: true,
          writingResult: {
            studentAnswer: 'She is pretty.',
            modelAnswers: ['She is very pretty.'],
            gradingTier: 'teacher-graded',
            teacherGradeEventId: eventId,
            teacherGradedBy: 'teacher-2',
            teacherGradedAt: Date.now(),
            teacherScore: 2,
          },
        }),
      );

      // Out-of-bounds score (> pointsMax) is denied even for owning teacher
      await assertFails(
        ownerTeacherDb.ref(`game_sessions/${SESSION_CODE}/results/student-1/questionResults/1`).update({
          pointsEarned: 5,
          isCorrect: true,
          writingResult: {
            studentAnswer: 'She is pretty.',
            modelAnswers: ['She is very pretty.'],
            gradingTier: 'teacher-graded',
            teacherGradeEventId: eventId,
            teacherGradedBy: 'teacher-1',
            teacherGradedAt: Date.now(),
            teacherScore: 5,
          },
        }),
      );

      // Valid bounded teacher grade succeeds for owning teacher
      await assertSucceeds(
        ownerTeacherDb.ref(`game_sessions/${SESSION_CODE}/results/student-1/questionResults/1`).update({
          pointsEarned: 2,
          isCorrect: true,
          writingResult: {
            studentAnswer: 'She is pretty.',
            modelAnswers: ['She is very pretty.'],
            gradingTier: 'teacher-graded',
            teacherGradeEventId: eventId,
            teacherGradedBy: 'teacher-1',
            teacherGradedAt: Date.now(),
            teacherScore: 2,
            teacherFeedback: 'Good paraphrase.',
          },
        }),
      );
    });
  });
});
