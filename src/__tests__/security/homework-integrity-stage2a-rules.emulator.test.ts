import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';

const PROJECT_ID = 'demo-luyentap-local';

function emulatorHost(envVar: string): { host: string; port: number } {
  const match = /^(localhost|127\.0\.0\.1):(\d+)$/u.exec(process.env[envVar] ?? '');
  if (!match) throw new Error(`Requires ${envVar}`);
  return { host: match[1], port: Number(match[2]) };
}

let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  const fs = emulatorHost('FIRESTORE_EMULATOR_HOST');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { ...fs, rules: readFileSync('firestore.rules', 'utf8') },
  });
}, 60_000);

afterAll(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const fs = ctx.firestore();
    await fs.doc('homework_assignments/hw-1').set({
      id: 'hw-1',
      createdBy: 'teacher-1',
      materialId: 'reading-1',
      materialType: 'test',
      integrityMode: 'monitored',
      target: { type: 'students', studentIds: ['student-1'] },
      scheduling: { dueDate: 9_999_999_999_999 },
      config: { maxAttempts: 2, lateSubmissionAllowed: false, feedbackTiming: 'immediate' },
    });
    await fs.doc('homework_submissions/hw_att_1').set({
      id: 'hw_att_1',
      homeworkId: 'hw-1',
      studentId: 'student-1',
      teacherId: 'teacher-1',
      status: 'submitted',
    });
    await fs.doc('homework_integrity_reports/hw_att_1').set({
      attemptId: 'hw_att_1',
      homeworkId: 'hw-1',
      studentId: 'student-1',
      teacherId: 'teacher-1',
      sealed: true,
    });
    await fs.doc('homework_integrity_timelines/hw_att_1').set({
      attemptId: 'hw_att_1',
      teacherId: 'teacher-1',
      events: [],
    });
    await fs.doc('homework_assignment_student_stats/hw-1_student-1').set({
      homeworkId: 'hw-1',
      studentId: 'student-1',
    });
    await fs.doc('homework_start_idempotency/op-1').set({
      homeworkId: 'hw-1',
      studentId: 'student-1',
    });
  });
});

describe('Checked-in firestore.rules Stage 2a additive Integrity v2 boundaries', () => {
  it('allows owning teacher to read reports/timelines and blocks students, peer teachers, and all client writes', async () => {
    const teacher1 = testEnv.authenticatedContext('teacher-1').firestore();
    const teacher2 = testEnv.authenticatedContext('teacher-2').firestore();
    const student1 = testEnv.authenticatedContext('student-1').firestore();
    const unauth = testEnv.unauthenticatedContext().firestore();

    // Owning teacher can get & scoped-list reports, read missing report cleanly (exists: false), and get timeline
    await assertSucceeds(teacher1.doc('homework_integrity_reports/hw_att_1').get());
    const missingReport = await assertSucceeds(teacher1.doc('homework_integrity_reports/nonexistent_attempt').get());
    expect(missingReport.exists).toBe(false);
    await assertFails(unauth.doc('homework_integrity_reports/nonexistent_attempt').get());
    await assertSucceeds(
      teacher1
        .collection('homework_integrity_reports')
        .where('homeworkId', '==', 'hw-1')
        .where('teacherId', '==', 'teacher-1')
        .get(),
    );
    await assertSucceeds(teacher1.doc('homework_integrity_timelines/hw_att_1').get());

    // Student & peer teacher are denied on reports and timelines
    await assertFails(student1.doc('homework_integrity_reports/hw_att_1').get());
    await assertFails(teacher2.doc('homework_integrity_reports/hw_att_1').get());
    await assertFails(student1.doc('homework_integrity_timelines/hw_att_1').get());
    await assertFails(teacher2.doc('homework_integrity_timelines/hw_att_1').get());
    await assertFails(teacher1.collection('homework_integrity_timelines').get());

    // Zero client writes to reports or timelines
    await assertFails(teacher1.doc('homework_integrity_reports/hw_att_1').update({ sealed: false }));
    await assertFails(student1.doc('homework_integrity_timelines/hw_att_1').update({ events: [] }));
  });

  it('denies all client access to internal stats and idempotency collections (even missing gets)', async () => {
    const teacher1 = testEnv.authenticatedContext('teacher-1').firestore();
    const student1 = testEnv.authenticatedContext('student-1').firestore();

    await assertFails(teacher1.doc('homework_assignment_student_stats/hw-1_student-1').get());
    await assertFails(teacher1.doc('homework_assignment_student_stats/missing-doc').get());
    await assertFails(student1.doc('homework_start_idempotency/op-1').get());
    await assertFails(student1.doc('homework_start_idempotency/missing-doc').get());
  });

  it('enforces ID-bound teacher ownership on accommodations and assignment-owner checks on overrides', async () => {
    const teacher1 = testEnv.authenticatedContext('teacher-1').firestore();
    const teacher2 = testEnv.authenticatedContext('teacher-2').firestore();
    const student1 = testEnv.authenticatedContext('student-1').firestore();

    // Accommodations: owning teacher can read missing ID-bound doc and CRUD it; others denied
    await assertSucceeds(teacher1.doc('teacher_student_accommodations/teacher-1_student-1').get());
    await assertSucceeds(teacher1.doc('teacher_student_accommodations/teacher-1_student-1').set({
      teacherId: 'teacher-1',
      studentId: 'student-1',
      active: true,
      scope: 'all-monitored-homework',
      updatedAt: 1_700_000_000_000,
    }));
    await assertFails(student1.doc('teacher_student_accommodations/teacher-1_student-1').get());
    await assertFails(teacher2.doc('teacher_student_accommodations/teacher-1_student-1').get());
    await assertFails(teacher1.doc('teacher_student_accommodations/wrong-id').set({
      teacherId: 'teacher-1',
      studentId: 'student-1',
      active: true,
    }));

    // Overrides: missing-doc get succeeds with exists: false for authenticated teacher (denied for unauth);
    // assignment owner can write ID-bound override and list; peer teacher & student denied on existing doc
    const unauth = testEnv.unauthenticatedContext().firestore();
    const missingOverride = await assertSucceeds(teacher1.doc('homework_integrity_overrides/hw-1_student-1').get());
    expect(missingOverride.exists).toBe(false);
    await assertFails(unauth.doc('homework_integrity_overrides/hw-1_student-1').get());
    await assertSucceeds(teacher1.doc('homework_integrity_overrides/hw-1_student-1').set({
      homeworkId: 'hw-1',
      studentId: 'student-1',
      teacherId: 'teacher-1',
      mode: 'open',
      accommodated: true,
      updatedAt: 1_700_000_000_000,
    }));
    await assertSucceeds(teacher1.doc('homework_integrity_overrides/hw-1_student-1').get());
    await assertFails(teacher2.doc('homework_integrity_overrides/hw-1_student-1').get());
    await assertSucceeds(
      teacher1
        .collection('homework_integrity_overrides')
        .where('homeworkId', '==', 'hw-1')
        .where('teacherId', '==', 'teacher-1')
        .get(),
    );
    await assertFails(teacher2.doc('homework_integrity_overrides/hw-1_student-2').set({
      homeworkId: 'hw-1',
      studentId: 'student-2',
      teacherId: 'teacher-2',
      mode: 'open',
      accommodated: true,
    }));
    await assertFails(student1.doc('homework_integrity_overrides/hw-1_student-1').get());
  });

  it('rejects exam or invalid integrityMode on homework_assignments while keeping pre-v2 missing field valid', async () => {
    const teacher1 = testEnv.authenticatedContext('teacher-1').firestore();

    await assertFails(teacher1.doc('homework_assignments/hw-1').update({ integrityMode: 'exam' }));
    await assertSucceeds(teacher1.doc('homework_assignments/hw-1').update({ integrityMode: 'open' }));
    await assertSucceeds(teacher1.doc('homework_assignments/hw-legacy').set({
      id: 'hw-legacy',
      createdBy: 'teacher-1',
      materialId: 'reading-1',
      materialType: 'test',
      target: { type: 'students', studentIds: ['student-1'] },
      scheduling: { dueDate: 9_999_999_999_999 },
      config: { maxAttempts: 1, lateSubmissionAllowed: false, feedbackTiming: 'immediate' },
    }));
  });
});
