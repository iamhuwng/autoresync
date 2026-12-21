import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

const hasDatabaseEmulator = Boolean(process.env.FIREBASE_DATABASE_EMULATOR_HOST);
const hasFirestoreEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const describeDatabaseEmulator = hasDatabaseEmulator ? describe : describe.skip;
const describeFirestoreEmulator = hasFirestoreEmulator ? describe : describe.skip;
const DATABASE_RULES = readFileSync('database.rules.json', 'utf8');
const FIRESTORE_RULES = readFileSync('firestore.rules', 'utf8');

const RETIRED_RTDB_ROOTS = [
  'game_sessions',
  'quizzes',
  'owner_session_index',
  'owner_session_migrations',
  'teacher_sessions',
  'guest_results',
  'session_test_payloads',
  'session_notification_intents',
  'results',
] as const;

const RETIRED_CLASS_FIELDS = [
  'activeSessions',
  'assignments',
  'activeAssignmentId',
] as const;

const RETIRED_FIRESTORE_COLLECTIONS = [
  'sessions',
  'game_sessions',
  'results',
] as const;

let dbEnv: RulesTestEnvironment | undefined;
let fsEnv: RulesTestEnvironment | undefined;

describe('R9 retired Quiz and Live Session security lock rules', () => {
  it('locks all retired RTDB roots, class fields, and strips class_session clauses while preserving Reading V2 projections', () => {
    const parsed = JSON.parse(DATABASE_RULES) as { rules: Record<string, any> };

    for (const root of RETIRED_RTDB_ROOTS) {
      expect(parsed.rules[root], `Expected ${root} lock rule`).toEqual({
        '.read': false,
        '.write': false,
      });
    }

    for (const field of RETIRED_CLASS_FIELDS) {
      expect(parsed.rules.classes?.$classId?.[field], `Expected classes/$classId/${field} lock rule`).toEqual({
        '.write': false,
        '.validate': '!newData.exists()',
      });
    }

    expect(parsed.rules.reading_v2?.projections?.session_test_payloads).toBeDefined();
    expect(DATABASE_RULES).not.toContain("'class_session'");
    expect(DATABASE_RULES).not.toContain("root.child('game_sessions')");
  });

  describeDatabaseEmulator('RTDB emulator enforcement', () => {
    beforeAll(async () => {
      dbEnv = await initializeTestEnvironment({
        projectId: 'demo-r9-retired-rtdb-lock',
        database: { rules: DATABASE_RULES },
      });
    }, 30000);

    beforeEach(async () => {
      await dbEnv!.clearDatabase();
      await dbEnv!.withSecurityRulesDisabled(async (context) => {
        const db = context.database();
        const seed: Record<string, unknown> = {
          'users/teacher-1/role': 'teacher',
          'users/student-1/role': 'student',
          'users/student-2/role': 'student',
          'users/admin-1/role': 'super_admin',
          'classes/class-1': {
            id: 'class-1',
            classCode: 'class-1',
            name: 'Surviving Class',
            createdBy: 'teacher-1',
            status: 'active',
            students: { 'student-1': { id: 'student-1', uid: 'student-1', name: 'S1', status: 'active' } },
            stats: { totalStudents: 1, activeStudents: 1 },
          },
          'teacher_schedules/teacher-1/classes/class-1': {
            classId: 'class-1',
            slots: [{ slotId: 'slot-1', weekdays: [1, 3], startMinute: 540, durationMinutes: 90 }],
          },
          'class_attendance/class-1/occ-1': {
            occurrenceId: 'occ-1',
            status: 'scheduled',
            records: { 'student-1': { status: 'present' } },
          },
          'reading_v2/projections/session_test_payloads/proj-1': {
            ownerId: 'teacher-1',
            deliveryEngine: 'reading-v2',
            projectionKind: 'student-safe',
          },
        };
        for (const root of RETIRED_RTDB_ROOTS) {
          seed[`${root}/legacy-1`] = { legacy: true };
        }
        await db.ref().update(seed);
      });
    });

    it('denies non-admin reads and all client writes on every retired RTDB root', async () => {
      const nonAdminActors = [
        dbEnv!.unauthenticatedContext().database(),
        dbEnv!.authenticatedContext('student-1').database(),
        dbEnv!.authenticatedContext('teacher-1').database(),
      ];
      const adminDb = dbEnv!.authenticatedContext('admin-1').database();

      for (const root of RETIRED_RTDB_ROOTS) {
        for (const db of nonAdminActors) {
          await assertFails(db.ref(`${root}/legacy-1`).once('value'));
          await assertFails(db.ref(`${root}/new-1`).set({ created: true }));
          await assertFails(db.ref(`${root}/legacy-1`).remove());
        }
        // RTDB root .read grants super_admin forensic read access, while .write: false blocks all mutations.
        await assertFails(adminDb.ref(`${root}/new-1`).set({ created: true }));
        await assertFails(adminDb.ref(`${root}/legacy-1`).remove());
      }
    });

    it('blocks retired classes/$classId fields on both direct updates and class creation while preserving class creation, roster approval, schedule, and attendance reads', async () => {
      const teacher = dbEnv!.authenticatedContext('teacher-1').database();
      const student2 = dbEnv!.authenticatedContext('student-2').database();
      const admin = dbEnv!.authenticatedContext('admin-1').database();

      for (const field of RETIRED_CLASS_FIELDS) {
        await assertFails(teacher.ref(`classes/class-1/${field}`).set({ retired: true }));
        await assertFails(admin.ref(`classes/class-1/${field}`).set({ retired: true }));
        await assertFails(teacher.ref(`classes/class-bad-${field}`).set({
          name: 'Bad Class',
          createdBy: 'teacher-1',
          status: 'active',
          [field]: { retired: true },
        }));
      }

      // Surviving class creation matching classManager.ts payload (no retired assignments field)
      const now = Date.now();
      await assertSucceeds(teacher.ref('classes/class-clean').set({
        id: 'class-clean',
        classCode: 'class-clean',
        name: 'Clean Class',
        status: 'active',
        mode: 'class',
        createdBy: 'teacher-1',
        createdAt: now,
        updatedAt: now,
        settings: { allowLateJoin: true, requireEmail: false, autoArchiveDays: 30, maxStudents: 100 },
        stats: { totalStudents: 0, activeStudents: 0, totalAssignments: 0, completedAssignments: 0 },
      }));

      // Surviving student self-join (pending_approval) + teacher roster approval
      await assertSucceeds(student2.ref('classes/class-clean/students/student-2').set({
        id: 'student-2',
        uid: 'student-2',
        name: 'Student Two',
        status: 'pending_approval',
        joinedAt: now,
        lastActiveAt: now,
        isOnline: true,
      }));
      await assertSucceeds(teacher.ref().update({
        'classes/class-clean/students/student-2/status': 'active',
        'classes/class-clean/students/student-2/approvedAt': now + 1,
        'classes/class-clean/students/student-2/approvedBy': 'teacher-1',
        'classes/class-clean/stats/totalStudents': 1,
        'classes/class-clean/stats/activeStudents': 1,
        'classes/class-clean/stats/lastSeatStudentId': 'student-2',
      }));

      // Surviving schedule and attendance reads remain accessible to owning teacher
      await assertSucceeds(teacher.ref('teacher_schedules/teacher-1/classes/class-1').once('value'));
      await assertSucceeds(teacher.ref('class_attendance/class-1/occ-1').once('value'));
      await assertSucceeds(teacher.ref('classes/class-1/name').set('Updated Surviving Class'));
    });

    it('preserves surviving reading_v2/projections/session_test_payloads reads', async () => {
      const student = dbEnv!.authenticatedContext('student-1').database();
      const teacher = dbEnv!.authenticatedContext('teacher-1').database();

      await assertSucceeds(student.ref('reading_v2/projections/session_test_payloads/proj-1').once('value'));
      await assertSucceeds(teacher.ref('reading_v2/projections/session_test_payloads/proj-1').once('value'));
    });
  });

  describeFirestoreEmulator('Firestore emulator enforcement', () => {
    beforeAll(async () => {
      fsEnv = await initializeTestEnvironment({
        projectId: 'demo-r9-retired-firestore-lock',
        firestore: { rules: FIRESTORE_RULES },
      });
    }, 30000);

    beforeEach(async () => {
      await fsEnv!.clearFirestore();
      await fsEnv!.withSecurityRulesDisabled(async (context) => {
        const fs = context.firestore();
        for (const col of RETIRED_FIRESTORE_COLLECTIONS) {
          await fs.doc(`${col}/legacy-1`).set({ legacy: true });
        }
        await fs.doc('writing_submissions/existing-live').set({
          id: 'existing-live',
          studentId: 'student-1',
          submittedAt: 1_700_000_000_000,
          markingStatus: 'pending-review',
          context: {
            type: 'live-session',
            sessionCode: 'LIVE123',
            assigningTeacherId: 'teacher-1',
            selectedTeacherId: 'teacher-1',
          },
        });
        await fs.doc('writing_submissions/existing-hw').set({
          id: 'existing-hw',
          studentId: 'student-1',
          submittedAt: 1_700_000_000_000,
          markingStatus: 'pending-review',
          context: {
            type: 'homework',
            homeworkId: 'hw-1',
            assigningTeacherId: 'teacher-1',
          },
        });
      });
    });

    it('denies all client reads and writes on retired Firestore collections', async () => {
      const actors = [
        fsEnv!.unauthenticatedContext().firestore(),
        fsEnv!.authenticatedContext('student-1').firestore(),
        fsEnv!.authenticatedContext('teacher-1').firestore(),
        fsEnv!.authenticatedContext('admin-1', { role: 'super_admin' }).firestore(),
      ];

      for (const col of RETIRED_FIRESTORE_COLLECTIONS) {
        for (const fs of actors) {
          await assertFails(fs.doc(`${col}/legacy-1`).get());
          await assertFails(fs.doc(`${col}/new-1`).set({ created: true }));
          await assertFails(fs.doc(`${col}/legacy-1`).delete());
        }
      }
    });

    it('denies live-session writing_submissions get, create, and update while preserving homework and solo-practice flows', async () => {
      const student = fsEnv!.authenticatedContext('student-1').firestore();
      const teacher = fsEnv!.authenticatedContext('teacher-1').firestore();

      // Existing live-session doc cannot be fetched directly or mutated by student or teacher
      await assertFails(student.doc('writing_submissions/existing-live').get());
      await assertFails(teacher.doc('writing_submissions/existing-live').get());
      await assertFails(student.doc('writing_submissions/existing-live').update({ markingStatus: 'graded' }));
      await assertFails(teacher.doc('writing_submissions/existing-live').update({
        markingStatus: 'graded',
        grading: { teacherId: 'teacher-1' },
      }));

      // New live-session creates are denied
      await assertFails(student.doc('writing_submissions/live-1').set({
        id: 'live-1',
        studentId: 'student-1',
        context: { type: 'live-session', sessionCode: 'LIVE123' },
        submittedAt: Date.now(),
      }));

      // Surviving homework & solo-practice flows remain allowed
      await assertSucceeds(student.doc('writing_submissions/existing-hw').get());
      await assertSucceeds(teacher.doc('writing_submissions/existing-hw').get());
      await assertSucceeds(teacher.doc('writing_submissions/existing-hw').update({
        markingStatus: 'graded',
        grading: { teacherId: 'teacher-1' },
      }));
      await assertSucceeds(
        teacher.collection('writing_submissions')
          .where('context.assigningTeacherId', '==', 'teacher-1')
          .where('markingStatus', '==', 'pending-review')
          .get(),
      );
      await assertSucceeds(student.doc('writing_submissions/solo-1').set({
        id: 'solo-1',
        studentId: 'student-1',
        context: { type: 'solo-practice' },
        submittedAt: Date.now(),
      }));
      // Stage 3.2 keeps Homework Writing submission creation under Worker authority.
      await assertFails(student.doc('writing_submissions/hw-1').set({
        id: 'hw-1',
        studentId: 'student-1',
        context: { type: 'homework', homeworkId: 'hw-assignment-1' },
        submittedAt: Date.now(),
      }));
    });
  });
});

afterAll(async () => {
  await dbEnv?.cleanup();
  await fsEnv?.cleanup();
});
