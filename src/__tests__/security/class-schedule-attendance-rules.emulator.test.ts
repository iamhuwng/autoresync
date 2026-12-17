import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { get, ref, remove, set, update } from 'firebase/database';

const dir = path.dirname(fileURLToPath(import.meta.url));
const rules = readFileSync(path.resolve(dir, '../../../database.rules.json'), 'utf8');
const [host, portText] = (process.env.FIREBASE_DATABASE_EMULATOR_HOST ?? '127.0.0.1:10203').split(':');

let testEnv: RulesTestEnvironment;

const NOW = Date.now();
const PAST_END_AT = NOW - 60_000;
const FUTURE_END_AT = NOW + 86_400_000;

function makeClassCourseResult(resultId: string, classId: string, studentId: string, teacherId: string) {
  return {
    resultId,
    studentId,
    testId: 'writing-test-1',
    testType: 'writing',
    testSkill: 'writing',
    isGuest: false,
    score: 8,
    maxScore: 10,
    submittedAt: NOW - 10_000,
    createdAt: NOW - 10_000,
    visibility: {
      ownershipResolved: true,
      visibilityOwnerTeacherId: teacherId,
      contextType: 'course_material',
      sourceType: 'class',
      sourceId: classId,
      classId,
    },
  };
}

describe('Class Schedule & Attendance RTDB Security Rules', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-class-schedule-attendance-rules',
      database: { host, port: Number(portText || 10203), rules },
    });
    await testEnv.clearDatabase();

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.database();

      // Users
      await set(ref(db, 'users/teacher-a'), { role: 'teacher', status: 'active' });
      await set(ref(db, 'users/teacher-b'), { role: 'teacher', status: 'active' });
      await set(ref(db, 'users/admin-1'), { role: 'super_admin', status: 'active' });
      await set(ref(db, 'users/student-1'), { role: 'student', status: 'active' });
      await set(ref(db, 'users/student-2'), { role: 'student', status: 'active' });
      await set(ref(db, 'users/student-removed'), { role: 'student', status: 'active' });

      // 1. Active in-term class
      await set(ref(db, 'classes/CLS_ACTIVE_TERM'), {
        id: 'CLS_ACTIVE_TERM',
        classCode: 'CLS_ACTIVE_TERM',
        name: 'Active In-Term Class',
        createdBy: 'teacher-a',
        status: 'active',
        createdAt: NOW - 3_600_000,
        updatedAt: NOW - 3_600_000,
        term: {
          startDate: '2026-12-01',
          endDate: '2027-01-31',
          endAtMs: FUTURE_END_AT,
          plannedSessionCount: 16,
        },
        settings: { allowLateJoin: true, requireEmail: false, maxStudents: 20 },
        stats: { totalStudents: 1, activeStudents: 1, totalAssignments: 0, completedAssignments: 0 },
        students: {
          'student-1': {
            id: 'student-1',
            uid: 'student-1',
            name: 'Student One',
            status: 'pending_approval',
            joinedAt: NOW - 5_000,
            lastActiveAt: NOW - 5_000,
            isOnline: true,
          },
        },
      });
      await set(ref(db, 'student_classes/student-1/CLS_ACTIVE_TERM'), {
        joinedAt: NOW - 5_000,
        status: 'pending_approval',
      });

      // 2. Active class whose term has ALREADY expired (before cron transitions status)
      await set(ref(db, 'classes/CLS_EXPIRED_TERM'), {
        id: 'CLS_EXPIRED_TERM',
        classCode: 'CLS_EXPIRED_TERM',
        name: 'Expired Term Class',
        createdBy: 'teacher-a',
        status: 'active',
        createdAt: NOW - 86_400_000 * 30,
        updatedAt: NOW - 86_400_000,
        term: {
          startDate: '2026-11-01',
          endDate: '2026-12-01',
          endAtMs: PAST_END_AT,
          plannedSessionCount: 8,
        },
        settings: { allowLateJoin: true, requireEmail: false, maxStudents: 20 },
        stats: { totalStudents: 1, activeStudents: 1, totalAssignments: 0, completedAssignments: 0 },
        students: {
          'student-1': {
            id: 'student-1',
            uid: 'student-1',
            name: 'Student One',
            status: 'pending_approval',
            joinedAt: NOW - 5_000,
            lastActiveAt: NOW - 5_000,
            isOnline: true,
          },
        },
      });
      await set(ref(db, 'student_classes/student-1/CLS_EXPIRED_TERM'), {
        joinedAt: NOW - 5_000,
        status: 'pending_approval',
      });

      // 3. Legacy class WITHOUT term
      await set(ref(db, 'classes/CLS_LEGACY'), {
        id: 'CLS_LEGACY',
        classCode: 'CLS_LEGACY',
        name: 'Legacy Class',
        createdBy: 'teacher-a',
        status: 'active',
        createdAt: NOW - 86_400_000,
        updatedAt: NOW - 86_400_000,
      });

      // 4. Term-managed COMPLETED class (has term) with active student + removed student
      await set(ref(db, 'classes/CLS_COMPLETED_TERM'), {
        id: 'CLS_COMPLETED_TERM',
        classCode: 'CLS_COMPLETED_TERM',
        name: 'Completed Term Class',
        createdBy: 'teacher-a',
        status: 'completed',
        createdAt: NOW - 86_400_000 * 60,
        updatedAt: NOW - 86_400_000,
        term: {
          startDate: '2026-10-01',
          endDate: '2026-11-30',
          endAtMs: PAST_END_AT,
          plannedSessionCount: 16,
        },
        students: {
          'student-1': {
            id: 'student-1',
            uid: 'student-1',
            name: 'Active Student',
            status: 'active',
            joinedAt: NOW - 86_400_000 * 50,
            lastActiveAt: NOW - 86_400_000,
            isOnline: false,
          },
          'student-removed': {
            id: 'student-removed',
            uid: 'student-removed',
            name: 'Removed Student',
            status: 'removed',
            joinedAt: NOW - 86_400_000 * 50,
            lastActiveAt: NOW - 86_400_000 * 10,
            isOnline: false,
          },
        },
      });

      // 5. Legacy raw COMPLETED class WITHOUT term (must stay CLOSED!)
      await set(ref(db, 'classes/CLS_COMPLETED_LEGACY'), {
        id: 'CLS_COMPLETED_LEGACY',
        classCode: 'CLS_COMPLETED_LEGACY',
        name: 'Legacy Completed Class',
        createdBy: 'teacher-a',
        status: 'completed',
        createdAt: NOW - 86_400_000 * 90,
        updatedAt: NOW - 86_400_000 * 30,
        students: {
          'student-1': {
            id: 'student-1',
            uid: 'student-1',
            name: 'Active Student',
            status: 'active',
            joinedAt: NOW - 86_400_000 * 80,
            lastActiveAt: NOW - 86_400_000 * 30,
            isOnline: false,
          },
        },
      });

      // Seed test_results for completed-with-term (active & removed student) and completed-legacy
      await set(
        ref(db, 'test_results/res-completed-term-active'),
        makeClassCourseResult('res-completed-term-active', 'CLS_COMPLETED_TERM', 'student-1', 'teacher-a'),
      );
      await set(
        ref(db, 'test_results/res-completed-term-removed'),
        makeClassCourseResult('res-completed-term-removed', 'CLS_COMPLETED_TERM', 'student-removed', 'teacher-a'),
      );
      await set(
        ref(db, 'test_results/res-completed-legacy'),
        makeClassCourseResult('res-completed-legacy', 'CLS_COMPLETED_LEGACY', 'student-1', 'teacher-a'),
      );

      // Seed class_attendance
      await set(ref(db, 'class_attendance/CLS_ACTIVE_TERM/occ-1'), {
        occurrenceId: 'occ-1',
        classId: 'CLS_ACTIVE_TERM',
        rollCallTaken: true,
        records: {
          'student-1': { status: 'present', updatedAtMs: NOW - 1000, updatedBy: 'teacher-a' },
        },
        updatedAtMs: NOW - 1000,
        updatedBy: 'teacher-a',
      });

      // Seed Worker-only teacher_schedules internal subtrees
      await set(ref(db, 'teacher_schedules/lesson_notes/CLS_ACTIVE_TERM/occ-1'), {
        occurrenceId: 'occ-1',
        classId: 'CLS_ACTIVE_TERM',
        text: 'Cover chapter 4',
        updatedAtMs: NOW - 1000,
        updatedBy: 'teacher-a',
      });
      await set(ref(db, 'teacher_schedules/operations/teacher-a/op-1'), {
        operationId: 'op-1',
        phase: 'committed',
      });
      await set(ref(db, 'teacher_schedules/tick_cursor'), {
        nextIndex: 0,
        updatedAtMs: NOW - 1000,
      });
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  describe('Worker-owned class fields & ancestor create forgery protection', () => {
    const forbiddenFields: Array<[string, unknown]> = [
      ['term', { startDate: '2026-12-01', endDate: '2027-01-01', endAtMs: FUTURE_END_AT, plannedSessionCount: 8 }],
      ['scheduleSummary', { label: 'Mon, Wed 18:00', slotCount: 1, weekdays: [1, 3], updatedAtMs: NOW }],
      ['scheduleRevision', 1],
      ['pausedAtMs', NOW],
      ['archivedAtMs', NOW],
      ['reusedFromClassId', 'CLS_LEGACY'],
    ];

    for (const [fieldName, fieldValue] of forbiddenFields) {
      it(`denies forging ${fieldName} on class creation (!data.exists())`, async () => {
        const teacherDb = testEnv.authenticatedContext('teacher-a').database();
        await assertFails(
          set(ref(teacherDb, `classes/FORGED_${fieldName.toUpperCase()}`), {
            id: `FORGED_${fieldName.toUpperCase()}`,
            classCode: `FORGED_${fieldName.toUpperCase()}`,
            name: 'Forged Class',
            createdBy: 'teacher-a',
            status: 'active',
            createdAt: NOW,
            updatedAt: NOW,
            [fieldName]: fieldValue,
          }),
        );
      });
    }

    it('allows creating a clean legacy class with status active and no Worker-owned fields', async () => {
      const teacherDb = testEnv.authenticatedContext('teacher-a').database();
      await assertSucceeds(
        set(ref(teacherDb, 'classes/CLEAN_LEGACY_CREATE'), {
          id: 'CLEAN_LEGACY_CREATE',
          classCode: 'CLEAN_LEGACY_CREATE',
          name: 'Clean Legacy Class',
          createdBy: 'teacher-a',
          status: 'active',
          createdAt: NOW,
          updatedAt: NOW,
        }),
      );
    });

    it('denies creating a class with initial status other than active', async () => {
      const teacherDb = testEnv.authenticatedContext('teacher-a').database();
      await assertFails(
        set(ref(teacherDb, 'classes/BAD_INITIAL_STATUS'), {
          id: 'BAD_INITIAL_STATUS',
          classCode: 'BAD_INITIAL_STATUS',
          name: 'Bad Initial Status',
          createdBy: 'teacher-a',
          status: 'completed',
          createdAt: NOW,
          updatedAt: NOW,
        }),
      );
    });
  });

  describe('Term-managed status lock & narrow term/endAtMs read', () => {
    it('denies client status mutations on term-managed classes for both teacher and super_admin', async () => {
      const teacherDb = testEnv.authenticatedContext('teacher-a').database();
      const adminDb = testEnv.authenticatedContext('admin-1').database();

      await assertFails(set(ref(teacherDb, 'classes/CLS_ACTIVE_TERM/status'), 'paused'));
      await assertFails(set(ref(teacherDb, 'classes/CLS_ACTIVE_TERM/status'), 'archived'));
      await assertFails(set(ref(adminDb, 'classes/CLS_ACTIVE_TERM/status'), 'deleted'));
    });

    it('allows client status mutation on legacy classes without term', async () => {
      const teacherDb = testEnv.authenticatedContext('teacher-a').database();
      await assertSucceeds(set(ref(teacherDb, 'classes/CLS_LEGACY/status'), 'paused'));
      await assertSucceeds(set(ref(teacherDb, 'classes/CLS_LEGACY/status'), 'active'));
    });

    it('allows authenticated read of classes/$classId/term/endAtMs while denying full term read and any term write', async () => {
      const studentDb = testEnv.authenticatedContext('student-2').database();
      const teacherDb = testEnv.authenticatedContext('teacher-a').database();

      await assertSucceeds(get(ref(studentDb, 'classes/CLS_EXPIRED_TERM/term/endAtMs')));
      await assertFails(get(ref(studentDb, 'classes/CLS_EXPIRED_TERM/term')));
      await assertFails(set(ref(studentDb, 'classes/CLS_EXPIRED_TERM/term/endAtMs'), FUTURE_END_AT));
      await assertFails(set(ref(teacherDb, 'classes/CLS_EXPIRED_TERM/term/endAtMs'), FUTURE_END_AT));
    });
  });

  describe('Term-expiry guard on student self-join and notification-driven approve/direct-add', () => {
    it('denies student self-join on an expired term and allows it on an active in-term class', async () => {
      const student2Db = testEnv.authenticatedContext('student-2').database();
      const joinedAt = Date.now();
      const studentPayload = {
        id: 'student-2',
        uid: 'student-2',
        name: 'Student Two',
        status: 'pending_approval',
        joinedAt,
        lastActiveAt: joinedAt,
        isOnline: true,
      };
      const studentClassPayload = { joinedAt, status: 'pending_approval' };

      // Expired term: denied on both classes/$classId/students and student_classes
      await assertFails(set(ref(student2Db, 'classes/CLS_EXPIRED_TERM/students/student-2'), studentPayload));
      await assertFails(set(ref(student2Db, 'student_classes/student-2/CLS_EXPIRED_TERM'), studentClassPayload));

      // Active in-term class: allowed on both paths
      await assertSucceeds(
        update(ref(student2Db), {
          'classes/CLS_ACTIVE_TERM/students/student-2': studentPayload,
          'student_classes/student-2/CLS_ACTIVE_TERM': studentClassPayload,
        }),
      );
    });

    it('denies notification-driven approve on expired term (students, stats, student_classes) and allows it on active in-term class', async () => {
      const expiredActionToken = testEnv.authenticatedContext('notification-class-action:act-expired', {
        notificationClassAction: true,
        actionId: 'act-expired',
        actionKind: 'approve',
        actorUid: 'teacher-a',
        classId: 'CLS_EXPIRED_TERM',
        studentId: 'student-1',
      });
      const expiredDb = expiredActionToken.database();

      await assertFails(
        update(ref(expiredDb), {
          'classes/CLS_EXPIRED_TERM/students/student-1/status': 'active',
          'classes/CLS_EXPIRED_TERM/stats/totalStudents': 2,
          'classes/CLS_EXPIRED_TERM/stats/lastSeatStudentId': 'student-1',
          'student_classes/student-1/CLS_EXPIRED_TERM/status': 'active',
        }),
      );

      // Individually verify stats write is also blocked on expired term
      await assertFails(
        update(ref(expiredDb, 'classes/CLS_EXPIRED_TERM/stats'), {
          totalStudents: 1,
          lastSeatStudentId: 'student-1',
        }),
      );

      const activeActionToken = testEnv.authenticatedContext('notification-class-action:act-active', {
        notificationClassAction: true,
        actionId: 'act-active',
        actionKind: 'approve',
        actorUid: 'teacher-a',
        classId: 'CLS_ACTIVE_TERM',
        studentId: 'student-1',
      });
      const activeDb = activeActionToken.database();

      await assertSucceeds(
        update(ref(activeDb), {
          'classes/CLS_ACTIVE_TERM/students/student-1': {
            id: 'student-1',
            uid: 'student-1',
            name: 'Student One',
            status: 'active',
            joinedAt: NOW - 5_000,
            lastActiveAt: NOW - 5_000,
            isOnline: true,
          },
          'classes/CLS_ACTIVE_TERM/stats/totalStudents': 2,
          'classes/CLS_ACTIVE_TERM/stats/lastSeatStudentId': 'student-1',
          'student_classes/student-1/CLS_ACTIVE_TERM': {
            joinedAt: NOW - 5_000,
            status: 'active',
          },
        }),
      );
    });
  });

  describe('Rule 9: completed term-managed classes vs legacy raw completed & removed-student privacy', () => {
    it('allows teacher read, feedback, marking, bandScore, and index writes for active members of a term-managed completed class', async () => {
      const teacherDb = testEnv.authenticatedContext('teacher-a').database();
      const resId = 'res-completed-term-active';

      await assertSucceeds(get(ref(teacherDb, `test_results/${resId}`)));
      await assertSucceeds(set(ref(teacherDb, `test_results/${resId}/overallFeedback`), 'Great progress this term!'));
      await assertSucceeds(set(ref(teacherDb, `test_results/${resId}/markingStatus`), 'graded'));
      await assertSucceeds(set(ref(teacherDb, `test_results/${resId}/bandScore`), 7.5));
      await assertSucceeds(
        set(ref(teacherDb, `test_results_by_class/CLS_COMPLETED_TERM/student-1/${resId}`), {
          resultId: resId,
          studentId: 'student-1',
        }),
      );
      await assertSucceeds(
        set(ref(teacherDb, `test_results_by_student/student-1/${resId}`), {
          resultId: resId,
          studentId: 'student-1',
        }),
      );
      await assertSucceeds(set(ref(teacherDb, `teacher_result_keys/teacher-a/${resId}`), true));
      await assertSucceeds(get(ref(teacherDb, `teacher_result_keys/teacher-a/${resId}`)));
    });

    it('denies removed-student records even on a term-managed completed class', async () => {
      const teacherDb = testEnv.authenticatedContext('teacher-a').database();
      const resId = 'res-completed-term-removed';

      await assertFails(get(ref(teacherDb, `test_results/${resId}`)));
      await assertFails(set(ref(teacherDb, `test_results/${resId}/overallFeedback`), 'Should fail'));
      await assertFails(set(ref(teacherDb, `test_results/${resId}/markingStatus`), 'graded'));
      await assertFails(set(ref(teacherDb, `test_results/${resId}/bandScore`), 6.5));
      await assertFails(
        set(ref(teacherDb, `test_results_by_class/CLS_COMPLETED_TERM/student-removed/${resId}`), {
          resultId: resId,
          studentId: 'student-removed',
        }),
      );
      await assertFails(set(ref(teacherDb, `teacher_result_keys/teacher-a/${resId}`), true));
    });

    it('denies legacy raw completed classes WITHOUT term on test_results and teacher_result_keys', async () => {
      const teacherDb = testEnv.authenticatedContext('teacher-a').database();
      const resId = 'res-completed-legacy';

      await assertFails(get(ref(teacherDb, `test_results/${resId}`)));
      await assertFails(set(ref(teacherDb, `test_results/${resId}/overallFeedback`), 'Should fail'));
      await assertFails(set(ref(teacherDb, `test_results/${resId}/bandScore`), 7.0));
      await assertFails(
        set(ref(teacherDb, `test_results_by_class/CLS_COMPLETED_LEGACY/student-1/${resId}`), {
          resultId: resId,
          studentId: 'student-1',
        }),
      );
      await assertFails(set(ref(teacherDb, `teacher_result_keys/teacher-a/${resId}`), true));
    });
  });

  describe('class_attendance and teacher_schedules internal subtrees', () => {
    it('allows owner teacher and super_admin reads on class_attendance, denies other teachers/students, and denies all client writes', async () => {
      const ownerDb = testEnv.authenticatedContext('teacher-a').database();
      const otherTeacherDb = testEnv.authenticatedContext('teacher-b').database();
      const adminDb = testEnv.authenticatedContext('admin-1').database();
      const studentDb = testEnv.authenticatedContext('student-1').database();

      await assertSucceeds(get(ref(ownerDb, 'class_attendance/CLS_ACTIVE_TERM/occ-1')));
      await assertSucceeds(get(ref(adminDb, 'class_attendance/CLS_ACTIVE_TERM/occ-1')));

      await assertFails(get(ref(otherTeacherDb, 'class_attendance/CLS_ACTIVE_TERM/occ-1')));
      await assertFails(get(ref(studentDb, 'class_attendance/CLS_ACTIVE_TERM/occ-1')));
      await assertFails(get(ref(ownerDb, 'class_attendance')));

      await assertFails(set(ref(ownerDb, 'class_attendance/CLS_ACTIVE_TERM/occ-2'), { rollCallTaken: true }));
      await assertFails(set(ref(adminDb, 'class_attendance/CLS_ACTIVE_TERM/occ-2'), { rollCallTaken: true }));
      await assertFails(set(ref(studentDb, 'class_attendance/CLS_ACTIVE_TERM/occ-2'), { rollCallTaken: true }));
    });

    it('denies teacher, student, and matching-uid reads and denies all client writes (including super_admin) on teacher_schedules/lesson_notes, operations, and tick_cursor', async () => {
      const ownerDb = testEnv.authenticatedContext('teacher-a').database();
      const otherTeacherDb = testEnv.authenticatedContext('teacher-b').database();
      const studentDb = testEnv.authenticatedContext('student-1').database();
      const adminDb = testEnv.authenticatedContext('admin-1').database();
      const spoofedLessonNotesDb = testEnv.authenticatedContext('lesson_notes').database();
      const spoofedOperationsDb = testEnv.authenticatedContext('operations').database();
      const spoofedTickCursorDb = testEnv.authenticatedContext('tick_cursor').database();

      // Non-admin clients (including UIDs colliding with static keys) cannot read or write any internal subtree.
      for (const db of [ownerDb, otherTeacherDb, studentDb, spoofedLessonNotesDb, spoofedOperationsDb, spoofedTickCursorDb]) {
        await assertFails(get(ref(db, 'teacher_schedules/lesson_notes/CLS_ACTIVE_TERM/occ-1')));
        await assertFails(set(ref(db, 'teacher_schedules/lesson_notes/CLS_ACTIVE_TERM/occ-1'), { text: 'Hack' }));
        await assertFails(get(ref(db, 'teacher_schedules/operations/teacher-a/op-1')));
        await assertFails(set(ref(db, 'teacher_schedules/operations/teacher-a/op-2'), { phase: 'committed' }));
        await assertFails(get(ref(db, 'teacher_schedules/tick_cursor')));
        await assertFails(set(ref(db, 'teacher_schedules/tick_cursor'), { nextIndex: 99 }));
      }

      // super_admin has global root .read audit access in database.rules.json, but all client writes remain denied.
      await assertFails(set(ref(adminDb, 'teacher_schedules/lesson_notes/CLS_ACTIVE_TERM/occ-1'), { text: 'Hack' }));
      await assertFails(set(ref(adminDb, 'teacher_schedules/operations/teacher-a/op-2'), { phase: 'committed' }));
      await assertFails(set(ref(adminDb, 'teacher_schedules/tick_cursor'), { nextIndex: 99 }));
    });
  });

  describe('teacher_student_notes strictly teacher-private rules & restore guard', () => {
    it('allows owner teacher read/write/delete, denies other teachers and enrolled students, and blocks writes during restore_in_progress', async () => {
      const ownerDb = testEnv.authenticatedContext('teacher-a').database();
      const otherTeacherDb = testEnv.authenticatedContext('teacher-b').database();
      const studentDb = testEnv.authenticatedContext('student-1').database();
      const notePath = 'teacher_student_notes/teacher-a/CLS_ACTIVE_TERM/student-1';

      // Owner teacher can write & read their own class student note
      await assertSucceeds(
        set(ref(ownerDb, notePath), {
          text: 'Needs speaking Part 2 pacing support.',
          updatedAtMs: NOW,
          updatedBy: 'teacher-a',
        }),
      );
      await assertSucceeds(get(ref(ownerDb, notePath)));
      await assertSucceeds(get(ref(ownerDb, 'teacher_student_notes/teacher-a/CLS_ACTIVE_TERM')));

      // Validation rejects oversized notes (>1000 chars) and spoofed updatedBy
      await assertFails(
        set(ref(ownerDb, notePath), {
          text: 'a'.repeat(1001),
          updatedAtMs: NOW,
          updatedBy: 'teacher-a',
        }),
      );
      await assertFails(
        set(ref(ownerDb, notePath), {
          text: 'Spoofed author',
          updatedAtMs: NOW,
          updatedBy: 'teacher-b',
        }),
      );

      // Other teacher cannot read or write owner's notes, and cannot read/write notes under their own UID for a class they do not own
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await set(ref(context.database(), 'teacher_student_notes/teacher-b/CLS_ACTIVE_TERM/student-1'), {
          text: 'Seeded note under teacher-b for class owned by teacher-a',
          updatedAtMs: NOW,
          updatedBy: 'teacher-b',
        });
      });
      await assertFails(get(ref(otherTeacherDb, notePath)));
      await assertFails(get(ref(otherTeacherDb, 'teacher_student_notes/teacher-a')));
      await assertFails(get(ref(otherTeacherDb, 'teacher_student_notes/teacher-b')));
      await assertFails(get(ref(otherTeacherDb, 'teacher_student_notes/teacher-b/CLS_ACTIVE_TERM')));
      await assertFails(get(ref(otherTeacherDb, 'teacher_student_notes/teacher-b/CLS_ACTIVE_TERM/student-1')));
      await assertFails(
        set(ref(otherTeacherDb, notePath), {
          text: 'Tampered by other teacher',
          updatedAtMs: NOW,
          updatedBy: 'teacher-b',
        }),
      );
      await assertFails(
        set(ref(otherTeacherDb, 'teacher_student_notes/teacher-b/CLS_ACTIVE_TERM/student-1'), {
          text: 'Writing against class not owned by teacher-b',
          updatedAtMs: NOW,
          updatedBy: 'teacher-b',
        }),
      );

      // Enrolled student can NEVER read or write teacher-private notes
      await assertFails(get(ref(studentDb, notePath)));
      await assertFails(get(ref(studentDb, 'teacher_student_notes/teacher-a/CLS_ACTIVE_TERM')));
      await assertFails(
        set(ref(studentDb, notePath), {
          text: 'Student attempt',
          updatedAtMs: NOW,
          updatedBy: 'student-1',
        }),
      );

      // Restore guard: writes denied for ALL writers (including super_admin) when system_flags/restore_in_progress is true, { active: true }, or { inProgress: true }
      const adminDb = testEnv.authenticatedContext('admin-1').database();
      try {
        await testEnv.withSecurityRulesDisabled(async (context) => {
          await set(ref(context.database(), 'system_flags/restore_in_progress'), true);
        });
        await assertFails(
          set(ref(ownerDb, notePath), {
            text: 'Blocked during boolean restore flag',
            updatedAtMs: NOW + 1,
            updatedBy: 'teacher-a',
          }),
        );
        await assertFails(
          set(ref(adminDb, notePath), {
            text: 'Admin blocked during boolean restore flag',
            updatedAtMs: NOW + 1,
            updatedBy: 'admin-1',
          }),
        );

        await testEnv.withSecurityRulesDisabled(async (context) => {
          await set(ref(context.database(), 'system_flags/restore_in_progress'), { active: true, epoch: 1 });
        });
        await assertFails(
          set(ref(ownerDb, notePath), {
            text: 'Blocked during object restore flag',
            updatedAtMs: NOW + 2,
            updatedBy: 'teacher-a',
          }),
        );
        await assertFails(
          set(ref(adminDb, notePath), {
            text: 'Admin blocked during object restore flag',
            updatedAtMs: NOW + 2,
            updatedBy: 'admin-1',
          }),
        );

        await testEnv.withSecurityRulesDisabled(async (context) => {
          await set(ref(context.database(), 'system_flags/restore_in_progress'), { inProgress: true, epoch: 2 });
        });
        await assertFails(
          set(ref(ownerDb, notePath), {
            text: 'Blocked during inProgress restore flag',
            updatedAtMs: NOW + 3,
            updatedBy: 'teacher-a',
          }),
        );
        await assertFails(
          set(ref(adminDb, notePath), {
            text: 'Admin blocked during inProgress restore flag',
            updatedAtMs: NOW + 3,
            updatedBy: 'admin-1',
          }),
        );
      } finally {
        await testEnv.withSecurityRulesDisabled(async (context) => {
          await remove(ref(context.database(), 'system_flags/restore_in_progress'));
        });
      }

      // Owner teacher can delete (clear) their note once restore is not in progress
      await assertSucceeds(remove(ref(ownerDb, notePath)));
      // super_admin can write a valid leaf note once restore is not in progress (no ancestor bypass)
      await assertSucceeds(
        set(ref(adminDb, notePath), {
          text: 'Admin leaf write after restore',
          updatedAtMs: NOW + 3,
          updatedBy: 'admin-1',
        }),
      );
      await assertSucceeds(remove(ref(adminDb, notePath)));
    });
  });
});
