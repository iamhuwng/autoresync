import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

const hasDatabaseEmulator = Boolean(process.env.FIREBASE_DATABASE_EMULATOR_HOST);
const describeEmulator = hasDatabaseEmulator ? describe : describe.skip;

let testEnv: RulesTestEnvironment;

describe('Full candidate database.rules.json notifications lockdown', () => {
  if (!hasDatabaseEmulator) {
    it('requires the RTDB emulator when this test is selected', () => {
      throw new Error(
        'FIREBASE_DATABASE_EMULATOR_HOST is required; run this test through Firebase emulators:exec.',
      );
    });
  }

  describeEmulator('server-only content writes and universal recipient read: true', () => {
    beforeAll(async () => {
      testEnv = await initializeTestEnvironment({
        projectId: 'demo-notification-lockdown-20261205',
        database: { rules: readFileSync('database.rules.json', 'utf8') },
      });
    });

    beforeEach(async () => {
      await testEnv.clearDatabase();
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.database().ref().set({
          users: {
            student1: { role: 'student' },
            teacher1: { role: 'teacher' },
            admin1: { role: 'super_admin' },
            deletedUser: { role: 'student', deletionRequested: true },
          },
          deleted_users: {
            deletedUser: { status: 'pending' },
          },
          notifications: {
            student1: {
              // 1. Metadata-free Worker row (info)
              worker_info: {
                id: 'worker_info',
                type: 'info',
                title: 'Class request approved',
                message: 'Your request to join "IELTS Band 7" was approved.',
                link: '/student/dashboard',
                createdAt: 1765000000000,
                read: false,
              },
              // 2. Metadata-free Worker row (success)
              worker_success: {
                id: 'worker_success',
                type: 'success',
                title: 'Test Complete',
                message: 'You completed "Cambridge 18 Test 1". View your result.',
                link: '/result/listening_solo__course_material__student1__attempt-1',
                createdAt: 1765000001000,
                read: false,
              },
              // 3. Metadata-free Worker row (homework_reminder)
              worker_reminder: {
                id: 'worker_reminder',
                type: 'homework_reminder',
                title: 'Homework reminder',
                message: 'Your teacher reminded you to complete "Unit 4 Reading".',
                link: '/student/homework/hw1',
                createdAt: 1765000002000,
                read: false,
              },
              // 4. Book structured-metadata row
              book_row: {
                id: 'book_row',
                type: 'info',
                title: 'New Book homework',
                message: 'A Book homework assignment is ready.',
                link: '/student/homework/book-hw1',
                createdAt: 1765000003000,
                read: false,
                metadata: {
                  schemaVersion: 1,
                  kind: 'book',
                  contextType: 'book-homework',
                  contextId: 'book-hw1',
                },
              },
              // 5. Historical legacy row with metadata and omitted read leaf
              legacy_row: {
                id: 'legacy_row',
                type: 'info',
                title: 'Added to class',
                message: 'You were added to "Legacy Class".',
                link: '/student/dashboard',
                createdAt: 1765000004000,
                metadata: {
                  eventKind: 'ordinary-class',
                  action: 'direct-add',
                  classId: 'class1',
                  studentId: 'student1',
                  occurredAt: 1765000004000,
                },
              },
            },
            deletedUser: {
              pending_cleanup_row: {
                id: 'pending_cleanup_row',
                type: 'info',
                title: 'Notice',
                message: 'Cleanup target',
                link: '/student/dashboard',
                createdAt: 1765000000000,
                read: false,
              },
            },
          },
        });
      });
    });

    afterAll(async () => {
      await testEnv?.cleanup();
    });

    it('allows recipient to mark read: true on metadata-free Worker, Book, and legacy rows', async () => {
      const studentDb = testEnv.authenticatedContext('student1').database();

      for (const id of ['worker_info', 'worker_success', 'worker_reminder', 'book_row', 'legacy_row']) {
        await assertSucceeds(studentDb.ref(`notifications/student1/${id}/read`).set(true));
        expect((await studentDb.ref(`notifications/student1/${id}/read`).get()).val()).toBe(true);
        // Idempotent true -> true remains allowed
        await assertSucceeds(studentDb.ref(`notifications/student1/${id}/read`).set(true));
        // Unread revert or deletion is denied
        await assertFails(studentDb.ref(`notifications/student1/${id}/read`).set(false));
        await assertFails(studentDb.ref(`notifications/student1/${id}/read`).remove());
      }
    });

    it('denies all browser notification content creation and mutations across student, teacher, and super_admin', async () => {
      const studentDb = testEnv.authenticatedContext('student1').database();
      const teacherDb = testEnv.authenticatedContext('teacher1').database();
      const adminDb = testEnv.authenticatedContext('admin1').database();

      const forged = {
        id: 'forged_1',
        type: 'info',
        title: 'New class request',
        message: 'Minh Tran requested to join "IELTS Band 7".',
        link: '/teacher/classes/class1',
        createdAt: 1765000009000,
        read: false,
      };

      await assertFails(studentDb.ref('notifications/teacher1/forged_1').set(forged));
      await assertFails(teacherDb.ref('notifications/student1/forged_1').set(forged));
      await assertFails(adminDb.ref('notifications/student1/forged_1').set(forged));
      await assertFails(studentDb.ref('notifications/student1/worker_info/message').set('Tampered'));
      await assertFails(studentDb.ref('notifications/student1/worker_info/link').set('/teacher/dashboard'));
      await assertFails(teacherDb.ref('notifications/student1/worker_info/read').set(true));
    });

    it('retains super_admin full inbox deletion strictly for pending account deletion', async () => {
      const adminDb = testEnv.authenticatedContext('admin1').database();
      await assertSucceeds(adminDb.ref('notifications/deletedUser').remove());
      await assertFails(adminDb.ref('notifications/student1').remove());
    });
  });
});
