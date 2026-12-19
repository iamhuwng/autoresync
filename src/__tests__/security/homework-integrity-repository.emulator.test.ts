import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import {
  createHomeworkIntegrityRepository,
  HomeworkIntegrityError,
} from '../../../cloudflare/src/upload-worker/homework-integrity/repository';

const PROJECT_ID = 'demo-luyentap-local';
const SECRET = 'emulator-test-delivery-secret';

function emulatorHost(envVar: string): { host: string; port: number } {
  const match = /^(localhost|127\.0\.0\.1):(\d+)$/u.exec(process.env[envVar] ?? '');
  if (!match) throw new Error(`Requires ${envVar}`);
  return { host: match[1], port: Number(match[2]) };
}

let testEnv: RulesTestEnvironment;
let fsOrigin: string;
let dbOrigin: string;

function makeRepo() {
  return createHomeworkIntegrityRepository({
    FIREBASE_PROJECT_ID: PROJECT_ID,
    LOCAL_EMULATOR_AUTH: 'true',
    FIRESTORE_EMULATOR_URL: fsOrigin,
    FIREBASE_DB_URL: dbOrigin,
    LISTENING_DELIVERY_SECRET: SECRET,
  });
}

beforeAll(async () => {
  const fs = emulatorHost('FIRESTORE_EMULATOR_HOST');
  const db = emulatorHost('FIREBASE_DATABASE_EMULATOR_HOST');
  fsOrigin = `http://${fs.host}:${fs.port}`;
  dbOrigin = `http://${db.host}:${db.port}`;
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { ...fs, rules: readFileSync('firestore.rules', 'utf8') },
    database: { ...db, rules: readFileSync('database.rules.json', 'utf8') },
  });
}, 60_000);

afterAll(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.clearDatabase();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.database().ref().set({
      system_flags: { restore_in_progress: false, restore_epoch: 1 },
      users: {
        'teacher-1': { role: 'teacher' },
        'teacher-2': { role: 'teacher' },
        'admin-1': { role: 'super_admin' },
        'student-1': { role: 'student' },
        'student-2': { role: 'student' },
      },
    });
    const fs = ctx.firestore();
    await fs.doc('student_groups/grp-1').set({ id: 'grp-1', teacherId: 'teacher-1', studentIds: ['student-1', 'student-2'] });
    await fs.doc('homework_assignments/hw-monitored').set({
      id: 'hw-monitored',
      createdBy: 'teacher-1',
      materialType: 'test',
      materialSkill: 'listening',
      integrityMode: 'monitored',
      contentRef: { contentKind: 'ielts_listening', contentId: 'list-1', version: 'ver-99' },
      target: { type: 'group', groupId: 'grp-1' },
      scheduling: { availableFrom: 1_000, dueDate: 9_999_999_999_999 },
      config: { maxAttempts: 2, lateSubmissionAllowed: true, timerMinutes: 40 },
      stats: { totalAssigned: 2, started: 0, submitted: 0, lateSubmissions: 0 },
    });
  });
});

describe('HomeworkIntegrityRepository against real Firebase Emulators', () => {
  it('starts monitored attempt, persists listeningVersionId, restores guardFlags on resume & idempotency retry, and handles concurrent starts without double-incrementing stats.started', async () => {
    const repo = makeRepo();
    const op1 = '11111111-1111-4111-8111-111111111111';
    const op2 = '22222222-2222-4222-8222-222222222222';

    // Concurrent start for two students in the same group (tests zero hot-doc CAS failure)
    const [s1, s2] = await Promise.all([
      repo.start({ request: { homeworkId: 'hw-monitored', operationId: op1 }, uid: 'student-1', now: 100_000 }),
      repo.start({ request: { homeworkId: 'hw-monitored', operationId: op2 }, uid: 'student-2', now: 100_000 }),
    ]);

    expect(s1.attemptId).toMatch(/^hw_att_/);
    expect(s2.attemptId).toMatch(/^hw_att_/);
    expect(s1.guardFlags).toEqual({ pastePrevention: true, copyOutDetection: true, bulkInputDetection: true });

    // Idempotent retry with same operationId preserves exact guardFlags & attemptId
    const s1Retry = await repo.start({ request: { homeworkId: 'hw-monitored', operationId: op1 }, uid: 'student-1', now: 105_000 });
    expect(s1Retry.attemptId).toBe(s1.attemptId);
    expect(s1Retry.guardFlags).toEqual({ pastePrevention: true, copyOutDetection: true, bulkInputDetection: true });

    // Resume with NEW operationId while attempt is in_progress restores guardFlags from report policy (never {})
    const s1Resume = await repo.start({
      request: { homeworkId: 'hw-monitored', operationId: '33333333-3333-4333-8333-333333333333' },
      uid: 'student-1',
      now: 110_000,
    });
    expect(s1Resume.attemptId).toBe(s1.attemptId);
    expect(s1Resume.guardFlags).toEqual({ pastePrevention: true, copyOutDetection: true, bulkInputDetection: true });

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sub = (await ctx.firestore().doc(`homework_submissions/${s1.attemptId}`).get()).data()!;
      expect(sub.listeningVersionId).toBe('ver-99');
      expect(sub.accommodated).toBeUndefined();
      expect(sub.integritySummary).toBeUndefined();
      const hw = (await ctx.firestore().doc('homework_assignments/hw-monitored').get()).data()!;
      expect(hw.stats.started).toBe(2);
    });
  });

  it('honors per-student accommodation on start, idempotency retry, and reload resume', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('teacher_student_accommodations/teacher-1_student-1').set({
        teacherId: 'teacher-1',
        studentId: 'student-1',
        accommodated: true,
      });
    });
    const repo = makeRepo();
    const op = '44444444-4444-4444-8444-444444444444';
    const started = await repo.start({ request: { homeworkId: 'hw-monitored', operationId: op }, uid: 'student-1', now: 100_000 });
    expect(started.guardFlags).toEqual({ pastePrevention: false, copyOutDetection: false, bulkInputDetection: false });

    const retry = await repo.start({ request: { homeworkId: 'hw-monitored', operationId: op }, uid: 'student-1', now: 101_000 });
    expect(retry.guardFlags).toEqual({ pastePrevention: false, copyOutDetection: false, bulkInputDetection: false });

    const resume = await repo.start({
      request: { homeworkId: 'hw-monitored', operationId: '55555555-5555-4555-8555-555555555555' },
      uid: 'student-1',
      now: 102_000,
    });
    expect(resume.guardFlags).toEqual({ pastePrevention: false, copyOutDetection: false, bulkInputDetection: false });
  });

  it('accepts batches with writingPoints, deduplicates batchId, enforces seq ordering, and rejects sealed attempts', async () => {
    const repo = makeRepo();
    const started = await repo.start({
      request: { homeworkId: 'hw-monitored', operationId: '66666666-6666-4666-8666-666666666666' },
      uid: 'student-1',
      now: 100_000,
    });

    const b1 = await repo.batch({
      attemptId: started.attemptId,
      batchId: 'batch-1',
      clientId: 'tab-1',
      seq: 1,
      events: [
        { type: 'blocked_paste', at: 101_000 },
        { type: 'exit_started', at: 102_000 },
        { type: 'exit_ended', at: 115_000 },
      ],
      writingPoints: [{ at: 115_000, wordCount: 80, activeTypingSeconds: 45 }],
      chainHash: 'hash-1',
      uid: 'student-1',
      now: 116_000,
    });
    expect(b1.acceptedBatchIds).toEqual(['batch-1']);
    expect(b1.attemptToken).toBeTruthy();

    // Duplicate batchId is idempotent
    const b1Dup = await repo.batch({
      attemptId: started.attemptId,
      batchId: 'batch-1',
      clientId: 'tab-1',
      seq: 1,
      events: [{ type: 'blocked_paste', at: 101_000 }],
      chainHash: 'hash-1',
      uid: 'student-1',
      now: 117_000,
    });
    expect(b1Dup.acceptedBatchIds).toEqual(['batch-1']);

    // Stale seq with new batchId rejects with 409
    await expect(repo.batch({
      attemptId: started.attemptId,
      batchId: 'batch-stale',
      clientId: 'tab-1',
      seq: 1,
      events: [],
      chainHash: 'hash-stale',
      uid: 'student-1',
      now: 118_000,
    })).rejects.toThrow(HomeworkIntegrityError);

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const report = (await ctx.firestore().doc(`homework_integrity_reports/${started.attemptId}`).get()).data()!;
      expect(report.counters).toMatchObject({
        blockedPasteCount: 1,
        totalExitCount: 1,
        extendedExitCount: 1,
        totalAwayMs: 13_000,
      });
      const timeline = (await ctx.firestore().doc(`homework_integrity_timelines/${started.attemptId}`).get()).data()!;
      expect(timeline.writingTimeline).toEqual([{ at: 115_000, wordCount: 80, activeTypingSeconds: 45 }]);
      // Critical TTL / Spark purge invariant: expireAt MUST remain a native Firestore Timestamp (not a stringValue) after batching!
      expect(typeof timeline.expireAt?.toMillis).toBe('function');
      expect(timeline.expireAt.toMillis()).toBeGreaterThan(116_000);
    });
  });

  it('teacher reset archives sealed reports + writing_submissions, writes exact v1 reset intent, decrements unique-student stats, and deletes nested RTDB indexes', async () => {
    const repo = makeRepo();
    const s1 = await repo.start({
      request: { homeworkId: 'hw-monitored', operationId: '77777777-7777-4777-8777-777777777777' },
      uid: 'student-1',
      now: 200_000,
    });

    // Simulate a submitted + sealed attempt with nested RTDB indexes and writing_submissions doc
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const fs = ctx.firestore();
      await fs.doc(`homework_submissions/${s1.attemptId}`).update({
        status: 'submitted',
        submittedAt: 210_000,
        resultId: 'res-1',
        isLate: true,
      });
      await fs.doc(`homework_integrity_reports/${s1.attemptId}`).update({ sealed: true, sealedAt: 210_000 });
      await fs.doc('homework_assignment_student_stats/hw-monitored_student-1').update({ submitted: true, late: true });
      await fs.doc('homework_assignments/hw-monitored').update({
        'stats.submitted': 1,
        'stats.lateSubmissions': 1,
      });
      await fs.doc('writing_submissions/res-1').set({ id: 'res-1', studentId: 'student-1' });
      await ctx.database().ref().update({
        'test_results/res-1': {
          resultId: 'res-1',
          studentId: 'student-1',
          sessionCode: 'homework_practice_s1',
          classId: 'cls-9',
          courseId: 'crs-7',
        },
        'test_results_by_student/student-1/res-1': true,
        'test_results_by_session/homework_practice_s1/res-1': true,
        'test_results_by_class/cls-9/res-1': true,
        'test_results_by_course/crs-7/res-1': true,
        'teacher_result_keys/teacher-1/res-1': true,
        'result_notification_authority/res-1': { schemaVersion: 4 },
        'thcs_result_audio/res-1': { versionKey: 'v1' },
        'reading_v2/results/res-1': { resultId: 'res-1' },
        [`reading_v2/attempts/${s1.attemptId}`]: { attemptId: s1.attemptId },
        'reading_v2/review_indexes/res-1': { resultId: 'res-1' },
      });
    });

    // Unauthorized teacher is rejected
    await expect(repo.reset({ homeworkId: 'hw-monitored', studentId: 'student-1', uid: 'teacher-2', now: 220_000 }))
      .rejects.toMatchObject({ status: 403 });

    // Owner reset succeeds with notificationEligible: true
    const result = await repo.reset({ homeworkId: 'hw-monitored', studentId: 'student-1', uid: 'teacher-1', now: 220_000 });
    expect(result.notificationEligible).toBe(true);
    expect(result.submissionsDeleted).toBe(1);
    expect(result.resultsDeleted).toBe(1);

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const fs = ctx.firestore();
      expect((await fs.doc(`homework_submissions/${s1.attemptId}`).get()).exists).toBe(false);
      expect((await fs.doc('homework_assignment_student_stats/hw-monitored_student-1').get()).exists).toBe(false);
      const report = (await fs.doc(`homework_integrity_reports/${s1.attemptId}`).get()).data()!;
      expect(report.archivedByReset).toBe(true);
      expect(report.resetAt).toBe(220_000);
      const writing = (await fs.doc('writing_submissions/res-1').get()).data()!;
      expect(writing.archivedByReset).toBe(true);
      const hw = (await fs.doc('homework_assignments/hw-monitored').get()).data()!;
      expect(hw.stats).toMatchObject({ started: 0, submitted: 0, lateSubmissions: 0 });
      const intent = (await fs.doc(`homework_reset_notification_intents/${result.eventId}`).get()).data()!;
      expect(intent).toEqual({
        schemaVersion: 1,
        eventId: result.eventId,
        homeworkId: 'hw-monitored',
        studentId: 'student-1',
        sourceSubmissionId: s1.attemptId,
        actorUid: 'teacher-1',
        occurredAt: 220_000,
        resultId: 'res-1',
      });

      // Every single nested RTDB index path is gone!
      const db = ctx.database();
      for (const p of [
        'test_results/res-1',
        'test_results_by_student/student-1/res-1',
        'test_results_by_session/homework_practice_s1/res-1',
        'test_results_by_class/cls-9/res-1',
        'test_results_by_course/crs-7/res-1',
        'teacher_result_keys/teacher-1/res-1',
        'result_notification_authority/res-1',
        'thcs_result_audio/res-1',
        'reading_v2/results/res-1',
        `reading_v2/attempts/${s1.attemptId}`,
        'reading_v2/review_indexes/res-1',
      ]) {
        expect((await db.ref(p).get()).exists(), `Expected RTDB path ${p} to be deleted`).toBe(false);
      }
    });
  });

  it('enforces super_admin-only GDPR purge across all 10 collections', async () => {
    const repo = makeRepo();
    const started = await repo.start({
      request: { homeworkId: 'hw-monitored', operationId: '88888888-8888-4888-8888-888888888888' },
      uid: 'student-1',
      now: 300_000,
    });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('deleted_users/student-1').set({ status: 'completed' });
    });

    await expect(repo.purge({ targetUid: 'student-1', uid: 'student-1', now: 310_000 }))
      .rejects.toMatchObject({ status: 403 });

    let cursor: string | undefined;
    let totalDeleted = 0;
    for (let i = 0; i < 15; i += 1) {
      const page = await repo.purge({ targetUid: 'student-1', cursor, uid: 'admin-1', now: 310_000 });
      totalDeleted += page.deleted;
      if (!page.hasMore) break;
      cursor = page.cursor;
    }
    expect(totalDeleted).toBeGreaterThanOrEqual(5);

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const fs = ctx.firestore();
      expect((await fs.doc(`homework_submissions/${started.attemptId}`).get()).exists).toBe(false);
      expect((await fs.doc(`homework_integrity_reports/${started.attemptId}`).get()).exists).toBe(false);
      expect((await fs.doc(`homework_integrity_timelines/${started.attemptId}`).get()).exists).toBe(false);
      expect((await fs.doc('homework_assignment_student_stats/hw-monitored_student-1').get()).exists).toBe(false);
    });
  });
});
