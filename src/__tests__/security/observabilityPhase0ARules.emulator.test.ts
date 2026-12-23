// @vitest-environment node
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

const PROJECT_ID = 'demo-observability-phase0a-rules';
const TEST_DATE = '2026-12-16';
const SERVER_TIMESTAMP = { '.sv': 'timestamp' } as const;

const STUDENT_UID = 'student-obs-1';
const TEACHER_UID = 'teacher-obs-1';
const ADMIN_UID = 'admin-obs-1';
const GUEST_UID = 'guest-obs-1';
const NEW_STUDENT_UID = 'new-student-obs-1';
const PROBE_STUDENT_UID = 'probe-student-obs-1';

let testEnv: RulesTestEnvironment;

function buildValidErrorPayload(userId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: 'err-uuid-1',
    timestamp: 1765862400000,
    feature: 'student-practice',
    severity: 'error',
    message: 'Failed to load practice session',
    stack: 'Error: Failed to load practice session\n    at PracticePage.tsx:42',
    page: '/student/practice/mat-1',
    userId,
    userRole: 'student',
    browser: 'Mozilla/5.0 Chrome/131.0',
    screenSize: '1440x900',
    isBoundary: false,
    duplicateCount: 1,
    contextData: {
      materialId: 'mat-1',
      routeParams: { materialId: 'mat-1' },
    },
    breadcrumbs: [{ type: 'navigation', message: '/student/dashboard -> /student/practice/mat-1' }],
    ...overrides,
  };
}

function buildBaseAuditPayload(userId: string, overrides: Record<string, unknown> = {}) {
  return {
    action: 'LOGIN',
    userId,
    userRole: 'student',
    target: 'session',
    targetId: userId,
    timestamp: '2026-12-16T01:30:00.000Z',
    serverTime: SERVER_TIMESTAMP,
    details: {
      activeRole: 'student',
    },
    ...overrides,
  };
}

describe('Phase 0A observability & RTDB rules hardening', () => {
  if (!hasDatabaseEmulator) {
    it('requires the RTDB emulator when this test is selected', () => {
      throw new Error(
        'FIREBASE_DATABASE_EMULATOR_HOST is required; run this test through Firebase emulators:exec.',
      );
    });
  }

  describeEmulator('database.rules.json emulator enforcement', () => {
    beforeAll(async () => {
      const emulatorAddress = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
      if (!emulatorAddress) {
        throw new Error('FIREBASE_DATABASE_EMULATOR_HOST is required.');
      }
      const [host, portText] = emulatorAddress.split(':');
      testEnv = await initializeTestEnvironment({
        projectId: PROJECT_ID,
        database: {
          host,
          port: Number(portText),
          rules: readFileSync('database.rules.json', 'utf8'),
        },
      });
    }, 30000);

    beforeEach(async () => {
      await testEnv.clearDatabase();
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.database().ref().set({
          users: {
            [STUDENT_UID]: { uid: STUDENT_UID, role: 'student', status: 'active' },
            [TEACHER_UID]: { uid: TEACHER_UID, role: 'teacher', status: 'active' },
            [ADMIN_UID]: { uid: ADMIN_UID, role: 'super_admin', status: 'active' },
            [GUEST_UID]: { uid: GUEST_UID, role: 'guest', status: 'active' },
            [PROBE_STUDENT_UID]: {
              uid: PROBE_STUDENT_UID,
              role: 'student',
              status: 'active',
              isSyntheticProbe: true,
            },
          },
          audit_logs: {
            existing_audit_1: {
              action: 'LOGIN',
              userId: STUDENT_UID,
              userRole: 'student',
              target: 'session',
              targetId: STUDENT_UID,
              timestamp: '2026-12-16T00:00:00.000Z',
              serverTime: 1765843200000,
              details: { activeRole: 'student' },
            },
          },
          reports: {
            errors: {
              [TEST_DATE]: {
                existing_err_1: buildValidErrorPayload(STUDENT_UID, { id: 'existing_err_1' }),
              },
            },
            events: {
              [TEST_DATE]: {
                legacy_evt_1: {
                  type: 'pageView',
                  feature: 'student-dashboard',
                  timestamp: 1765843200000,
                },
              },
            },
            synthetic_status: {
              lastRunAt: 1765843200000,
              status: 'ok',
              checksPassed: 4,
            },
            config: {
              mode: 'errors-only',
              categories: {
                errors: true,
                events: false,
                performance: false,
                diagnostics: false,
              },
            },
          },
          reading_v2: {
            attempts: {
              attempt_target: {
                attemptId: 'attempt_target',
                studentId: PROBE_STUDENT_UID,
                materialId: 'mat-reading-1',
                sessionCode: 'SESS-01',
              },
              attempt_other: {
                attemptId: 'attempt_other',
                studentId: STUDENT_UID,
                materialId: 'mat-reading-2',
                sessionCode: 'SESS-02',
              },
            },
          },
        });
      });
    }, 30000);

    afterAll(async () => {
      await testEnv?.cleanup();
    });

    it('denies ancestor set() and remove() on audit_logs for authenticated students, teachers, and admins', async () => {
      const studentDb = testEnv.authenticatedContext(STUDENT_UID).database();
      const teacherDb = testEnv.authenticatedContext(TEACHER_UID).database();
      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();

      await assertFails(
        studentDb.ref('audit_logs').set({
          wiped: buildBaseAuditPayload(STUDENT_UID),
        }),
      );
      await assertFails(studentDb.ref('audit_logs').remove());

      await assertFails(
        teacherDb.ref('audit_logs').set({
          wiped: buildBaseAuditPayload(TEACHER_UID, { userRole: 'teacher' }),
        }),
      );
      await assertFails(teacherDb.ref('audit_logs').remove());

      await assertFails(adminDb.ref('audit_logs').remove());

      const existing = await assertSucceeds(adminDb.ref('audit_logs/existing_audit_1').get());
      expect(existing.val()).toMatchObject({ action: 'LOGIN', userId: STUDENT_UID });
    });

    it('denies ancestor set() and remove() on reports/errors/$date', async () => {
      const studentDb = testEnv.authenticatedContext(STUDENT_UID).database();
      const teacherDb = testEnv.authenticatedContext(TEACHER_UID).database();
      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();

      await assertFails(
        studentDb.ref(`reports/errors/${TEST_DATE}`).set({
          wiped: buildValidErrorPayload(STUDENT_UID),
        }),
      );
      await assertFails(studentDb.ref(`reports/errors/${TEST_DATE}`).remove());

      await assertFails(
        teacherDb.ref(`reports/errors/${TEST_DATE}`).set({
          wiped: buildValidErrorPayload(TEACHER_UID, { userRole: 'teacher' }),
        }),
      );
      await assertFails(teacherDb.ref(`reports/errors/${TEST_DATE}`).remove());
      await assertFails(adminDb.ref(`reports/errors/${TEST_DATE}`).remove());

      const existing = await assertSucceeds(
        adminDb.ref(`reports/errors/${TEST_DATE}/existing_err_1`).get(),
      );
      expect(existing.val()).toMatchObject({ id: 'existing_err_1', userId: STUDENT_UID });
    });

    it('denies all client writes to reports/events/$date/$eventId across student, teacher, and super_admin while preserving super_admin read', async () => {
      const studentDb = testEnv.authenticatedContext(STUDENT_UID).database();
      const teacherDb = testEnv.authenticatedContext(TEACHER_UID).database();
      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();

      const eventPayload = {
        type: 'action',
        feature: 'student-dashboard',
        action: 'click',
        timestamp: 1765862400000,
      };

      await assertFails(studentDb.ref(`reports/events/${TEST_DATE}/evt_s1`).set(eventPayload));
      await assertFails(teacherDb.ref(`reports/events/${TEST_DATE}/evt_t1`).set(eventPayload));
      await assertFails(adminDb.ref(`reports/events/${TEST_DATE}/evt_a1`).set(eventPayload));
      await assertFails(adminDb.ref(`reports/events/${TEST_DATE}/legacy_evt_1`).remove());

      await assertFails(studentDb.ref(`reports/events/${TEST_DATE}`).get());
      await assertFails(teacherDb.ref(`reports/events/${TEST_DATE}`).get());
      const adminSnap = await assertSucceeds(adminDb.ref(`reports/events/${TEST_DATE}`).get());
      expect(adminSnap.val()?.legacy_evt_1?.type).toBe('pageView');
    });

    it('enforces append-only, auth.uid binding, and non-guest guard on reports/errors/$date/$errorId and audit_logs/$auditId', async () => {
      const studentDb = testEnv.authenticatedContext(STUDENT_UID).database();
      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();
      const guestDb = testEnv.authenticatedContext(GUEST_UID).database();
      const anonDb = testEnv.unauthenticatedContext().database();

      // reports/errors/$date/$errorId: valid initial write succeeds
      const newErrorRef = studentDb.ref(`reports/errors/${TEST_DATE}/err_append_1`);
      await assertSucceeds(newErrorRef.set(buildValidErrorPayload(STUDENT_UID)));

      // Overwrite, update, and delete are denied (even for super_admin)
      await assertFails(
        newErrorRef.set(buildValidErrorPayload(STUDENT_UID, { message: 'Tampered' })),
      );
      await assertFails(newErrorRef.update({ duplicateCount: 99 }));
      await assertFails(newErrorRef.remove());
      await assertFails(adminDb.ref(`reports/errors/${TEST_DATE}/err_append_1`).remove());

      // Forged userId !== auth.uid is denied
      await assertFails(
        studentDb
          .ref(`reports/errors/${TEST_DATE}/err_forged_uid`)
          .set(buildValidErrorPayload(TEACHER_UID)),
      );

      // Guest and unauthenticated writes are denied
      await assertFails(
        guestDb
          .ref(`reports/errors/${TEST_DATE}/err_guest`)
          .set(buildValidErrorPayload(GUEST_UID, { userRole: 'guest' })),
      );
      await assertFails(
        anonDb
          .ref(`reports/errors/${TEST_DATE}/err_anon`)
          .set(buildValidErrorPayload('pre-auth')),
      );

      // audit_logs/$auditId: valid initial write succeeds
      const newAuditRef = studentDb.ref('audit_logs/audit_append_1');
      await assertSucceeds(newAuditRef.set(buildBaseAuditPayload(STUDENT_UID)));

      // Overwrite, update, and delete are denied (even for super_admin)
      await assertFails(
        newAuditRef.set(buildBaseAuditPayload(STUDENT_UID, { action: 'TAMPERED' })),
      );
      await assertFails(newAuditRef.update({ action: 'TAMPERED' }));
      await assertFails(newAuditRef.remove());
      await assertFails(adminDb.ref('audit_logs/audit_append_1').remove());

      // Forged userId !== auth.uid and unauthenticated writes are denied
      await assertFails(
        studentDb.ref('audit_logs/audit_forged_uid').set(buildBaseAuditPayload(TEACHER_UID)),
      );
      await assertFails(
        anonDb.ref('audit_logs/audit_anon').set(buildBaseAuditPayload('anonymous')),
      );

      const savedAudit = await assertSucceeds(adminDb.ref('audit_logs/audit_append_1').get());
      expect(typeof savedAudit.val()?.serverTime).toBe('number');
    });

    it('rejects PII fields, invalid values, and unknown top-level keys on audit_logs and reports/errors', async () => {
      const studentDb = testEnv.authenticatedContext(STUDENT_UID).database();

      // audit_logs/$auditId rejections
      await assertFails(
        studentDb
          .ref('audit_logs/audit_top_email')
          .set(buildBaseAuditPayload(STUDENT_UID, { email: 'student@example.com' })),
      );
      await assertFails(
        studentDb.ref('audit_logs/audit_details_email').set(
          buildBaseAuditPayload(STUDENT_UID, {
            details: { activeRole: 'student', email: 'student@example.com' },
          }),
        ),
      );
      await assertFails(
        studentDb.ref('audit_logs/audit_details_username').set(
          buildBaseAuditPayload(STUDENT_UID, {
            details: { activeRole: 'student', userName: 'Nguyen Van A' },
          }),
        ),
      );
      await assertFails(
        studentDb.ref('audit_logs/audit_details_studentname').set(
          buildBaseAuditPayload(STUDENT_UID, {
            details: { activeRole: 'student', studentName: 'Nguyen Van A' },
          }),
        ),
      );
      await assertFails(
        studentDb
          .ref('audit_logs/audit_unknown_key')
          .set(buildBaseAuditPayload(STUDENT_UID, { unexpectedField: 'smuggled' })),
      );

      // reports/errors/$date/$errorId rejections
      await assertFails(
        studentDb
          .ref(`reports/errors/${TEST_DATE}/err_username`)
          .set(buildValidErrorPayload(STUDENT_UID, { userName: 'Nguyen Van A' })),
      );
      await assertFails(
        studentDb
          .ref(`reports/errors/${TEST_DATE}/err_search_params_top`)
          .set(buildValidErrorPayload(STUDENT_UID, { searchParams: { token: 'secret' } })),
      );
      await assertFails(
        studentDb.ref(`reports/errors/${TEST_DATE}/err_search_params_nested`).set(
          buildValidErrorPayload(STUDENT_UID, {
            contextData: { searchParams: { token: 'secret' } },
          }),
        ),
      );
      await assertFails(
        studentDb.ref(`reports/errors/${TEST_DATE}/err_diagnostic_url`).set(
          buildValidErrorPayload(STUDENT_UID, {
            diagnosticUrl: 'https://r2.example.com/diagnostics/bundle.json',
          }),
        ),
      );
      await assertFails(
        studentDb
          .ref(`reports/errors/${TEST_DATE}/err_unknown_key`)
          .set(buildValidErrorPayload(STUDENT_UID, { secretDump: 'not-allowed' })),
      );
      await assertFails(
        studentDb
          .ref(`reports/errors/${TEST_DATE}/err_bad_severity`)
          .set(buildValidErrorPayload(STUDENT_UID, { severity: 'info' })),
      );
      await assertFails(
        studentDb
          .ref(`reports/errors/${TEST_DATE}/err_long_message`)
          .set(buildValidErrorPayload(STUDENT_UID, { message: 'x'.repeat(1001) })),
      );

      // Verify none of the rejected keys were persisted
      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();
      const rejectedAuditSnap = await assertSucceeds(
        adminDb.ref('audit_logs/audit_details_email').get(),
      );
      expect(rejectedAuditSnap.exists()).toBe(false);
    });

    it('permits all 5 legitimate auditService.ts caller payload shapes', async () => {
      const studentDb = testEnv.authenticatedContext(STUDENT_UID).database();
      const teacherDb = testEnv.authenticatedContext(TEACHER_UID).database();
      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();

      // 1. PrivateRoute: ACCESS_DENIED
      await assertSucceeds(
        studentDb.ref('audit_logs').push({
          action: 'ACCESS_DENIED',
          userId: STUDENT_UID,
          userRole: 'student',
          target: 'route',
          targetId: '/teacher/dashboard',
          timestamp: '2026-12-16T01:31:00.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: { reason: 'role', userRole: 'student', activeRole: 'student' },
        }),
      );

      // 2. AuthContext: LOGIN (without email), LOGOUT, ROLE_SWITCH
      await assertSucceeds(
        studentDb.ref('audit_logs').push({
          action: 'LOGIN',
          userId: STUDENT_UID,
          userRole: 'student',
          target: 'session',
          targetId: STUDENT_UID,
          timestamp: '2026-12-16T01:31:01.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: { activeRole: 'student' },
        }),
      );
      await assertSucceeds(
        studentDb.ref('audit_logs').push({
          action: 'LOGOUT',
          userId: STUDENT_UID,
          userRole: 'student',
          target: 'session',
          targetId: STUDENT_UID,
          timestamp: '2026-12-16T01:31:02.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: { reason: 'manual', activeRole: 'student' },
        }),
      );
      await assertSucceeds(
        teacherDb.ref('audit_logs').push({
          action: 'ROLE_SWITCH',
          userId: TEACHER_UID,
          userRole: 'teacher',
          target: 'user',
          targetId: TEACHER_UID,
          timestamp: '2026-12-16T01:31:03.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: { oldRole: 'teacher', newRole: 'student', activeRole: 'student' },
        }),
      );

      // 3. assignmentManager: CREATE & DELETE
      await assertSucceeds(
        teacherDb.ref('audit_logs').push({
          action: 'CREATE',
          userId: TEACHER_UID,
          userRole: 'teacher',
          target: 'assignment',
          targetId: 'assign-101',
          timestamp: '2026-12-16T01:31:04.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: {
            studentId: STUDENT_UID,
            teacherId: TEACHER_UID,
            assignedBy: TEACHER_UID,
            courseIds: ['course-1'],
          },
        }),
      );
      await assertSucceeds(
        teacherDb.ref('audit_logs').push({
          action: 'DELETE',
          userId: TEACHER_UID,
          userRole: 'teacher',
          target: 'assignment',
          targetId: 'assign-101',
          timestamp: '2026-12-16T01:31:05.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: {
            studentId: STUDENT_UID,
            teacherId: TEACHER_UID,
            performedBy: TEACHER_UID,
            reason: 'Completed term',
          },
        }),
      );

      // 4. courseManager: CREATE, UPDATE, DELETE
      await assertSucceeds(
        teacherDb.ref('audit_logs').push({
          action: 'CREATE',
          userId: TEACHER_UID,
          userRole: 'teacher',
          target: 'course',
          targetId: 'course-202',
          timestamp: '2026-12-16T01:31:06.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: {
            name: 'IELTS Band 7',
            type: 'ielts',
            ownerId: TEACHER_UID,
            code: 'IELTS7',
          },
        }),
      );
      await assertSucceeds(
        teacherDb.ref('audit_logs').push({
          action: 'UPDATE',
          userId: TEACHER_UID,
          userRole: 'teacher',
          target: 'course',
          targetId: 'course-202',
          timestamp: '2026-12-16T01:31:07.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: { fields: ['name', 'description'] },
        }),
      );
      await assertSucceeds(
        teacherDb.ref('audit_logs').push({
          action: 'DELETE',
          userId: TEACHER_UID,
          userRole: 'teacher',
          target: 'course',
          targetId: 'course-202',
          timestamp: '2026-12-16T01:31:08.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: {
            action: 'hard_delete',
            modulesDeleted: 2,
            materialsDeleted: 6,
          },
        }),
      );

      // 5. userService: ROLE_CHANGE, STATUS_CHANGE, DELETE
      await assertSucceeds(
        adminDb.ref('audit_logs').push({
          action: 'ROLE_CHANGE',
          userId: ADMIN_UID,
          userRole: 'super_admin',
          target: 'user',
          targetId: STUDENT_UID,
          timestamp: '2026-12-16T01:31:09.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: {
            oldRole: 'student',
            newRole: 'teacher',
            changedBy: ADMIN_UID,
            activeRole: 'super_admin',
          },
        }),
      );
      await assertSucceeds(
        adminDb.ref('audit_logs').push({
          action: 'STATUS_CHANGE',
          userId: ADMIN_UID,
          userRole: 'super_admin',
          target: 'user',
          targetId: STUDENT_UID,
          timestamp: '2026-12-16T01:31:10.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: {
            oldStatus: 'active',
            newStatus: 'blocked',
            reason: 'Policy check',
            changedBy: ADMIN_UID,
            activeRole: 'super_admin',
          },
        }),
      );
      await assertSucceeds(
        adminDb.ref('audit_logs').push({
          action: 'DELETE',
          userId: ADMIN_UID,
          userRole: 'super_admin',
          target: 'user',
          targetId: STUDENT_UID,
          timestamp: '2026-12-16T01:31:11.000Z',
          serverTime: SERVER_TIMESTAMP,
          details: { action: 'profile_deleted', activeRole: 'super_admin' },
        }),
      );

      const allAudits = await assertSucceeds(adminDb.ref('audit_logs').get());
      expect(Object.keys(allAudits.val() || {}).length).toBe(13); // 1 seeded + 12 caller payloads
    });

    it('restricts /reports/synthetic_status reads to super_admin and denies all client writes', async () => {
      const studentDb = testEnv.authenticatedContext(STUDENT_UID).database();
      const teacherDb = testEnv.authenticatedContext(TEACHER_UID).database();
      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();
      const anonDb = testEnv.unauthenticatedContext().database();

      const adminSnap = await assertSucceeds(adminDb.ref('reports/synthetic_status').get());
      expect(adminSnap.val()).toMatchObject({ status: 'ok', checksPassed: 4 });

      await assertFails(studentDb.ref('reports/synthetic_status').get());
      await assertFails(teacherDb.ref('reports/synthetic_status').get());
      await assertFails(anonDb.ref('reports/synthetic_status').get());

      await assertFails(
        studentDb.ref('reports/synthetic_status').set({ status: 'forged', lastRunAt: 1 }),
      );
      await assertFails(
        teacherDb.ref('reports/synthetic_status').set({ status: 'forged', lastRunAt: 1 }),
      );
      await assertFails(
        adminDb.ref('reports/synthetic_status').set({ status: 'forged', lastRunAt: 1 }),
      );
      await assertFails(adminDb.ref('reports/synthetic_status/status').set('degraded'));
    });

    it('enforces dual isSyntheticProbe protection on self-signup and field updates while allowing super_admin and normal student signup', async () => {
      const newStudentDb = testEnv.authenticatedContext(NEW_STUDENT_UID).database();
      const existingStudentDb = testEnv.authenticatedContext(STUDENT_UID).database();
      const probeStudentDb = testEnv.authenticatedContext(PROBE_STUDENT_UID).database();
      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();

      // 1. Initial self-registration with isSyntheticProbe: true is denied
      await assertFails(
        newStudentDb.ref(`users/${NEW_STUDENT_UID}`).set({
          uid: NEW_STUDENT_UID,
          role: 'student',
          status: 'active',
          isSyntheticProbe: true,
        }),
      );

      // 2. Normal student self-registration without isSyntheticProbe still succeeds
      await assertSucceeds(
        newStudentDb.ref(`users/${NEW_STUDENT_UID}`).set({
          uid: NEW_STUDENT_UID,
          role: 'student',
          status: 'active',
        }),
      );

      // 3. Field-level self-write & update & remove of isSyntheticProbe are denied
      await assertFails(
        existingStudentDb.ref(`users/${STUDENT_UID}/isSyntheticProbe`).set(true),
      );
      await assertFails(
        existingStudentDb.ref(`users/${STUDENT_UID}`).update({ isSyntheticProbe: true }),
      );
      await assertFails(
        probeStudentDb.ref(`users/${PROBE_STUDENT_UID}/isSyntheticProbe`).remove(),
      );

      // Normal self field update still succeeds
      await assertSucceeds(
        existingStudentDb.ref(`users/${STUDENT_UID}/displayName`).set('Regular Student'),
      );

      // 4. super_admin can set and update isSyntheticProbe
      await assertSucceeds(
        adminDb.ref(`users/${NEW_STUDENT_UID}/isSyntheticProbe`).set(true),
      );
      const updatedUser = await assertSucceeds(
        adminDb.ref(`users/${NEW_STUDENT_UID}`).get(),
      );
      expect(updatedUser.val()).toMatchObject({
        role: 'student',
        status: 'active',
        isSyntheticProbe: true,
      });
    });

    it('prevents forged /users/$uid/uid on both self-signup and field updates while allowing valid self-signup and profile updates', async () => {
      const forgedCreateUid = 'student-forged-uid-create';
      const omitUidCreateUid = 'student-omit-uid-create';
      const forgedCreateDb = testEnv.authenticatedContext(forgedCreateUid).database();
      const omitUidCreateDb = testEnv.authenticatedContext(omitUidCreateUid).database();
      const existingStudentDb = testEnv.authenticatedContext(STUDENT_UID).database();
      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();

      // 1. Self-registration with mismatched uid is denied
      await assertFails(
        forgedCreateDb.ref(`users/${forgedCreateUid}`).set({
          uid: 'victim-other-uid',
          role: 'student',
          status: 'active',
        }),
      );

      // 2. Self-registration with matching uid or omitted uid succeeds
      await assertSucceeds(
        forgedCreateDb.ref(`users/${forgedCreateUid}`).set({
          uid: forgedCreateUid,
          role: 'student',
          status: 'active',
        }),
      );
      await assertSucceeds(
        omitUidCreateDb.ref(`users/${omitUidCreateUid}`).set({
          role: 'student',
          status: 'active',
        }),
      );

      // 3. Field-level self-write, update, and remove of uid are denied
      await assertFails(
        existingStudentDb.ref(`users/${STUDENT_UID}/uid`).set('victim-other-uid'),
      );
      await assertFails(
        existingStudentDb.ref(`users/${STUDENT_UID}`).update({ uid: 'victim-other-uid' }),
      );
      await assertFails(
        existingStudentDb.ref(`users/${STUDENT_UID}/uid`).remove(),
      );

      // 4. Legitimate profile update still succeeds
      await assertSucceeds(
        existingStudentDb.ref(`users/${STUDENT_UID}/displayName`).set('Verified Student'),
      );

      // 5. super_admin retains write authority for matching uid
      await assertSucceeds(
        adminDb.ref(`users/${STUDENT_UID}/uid`).set(STUDENT_UID),
      );
      await assertFails(
        adminDb.ref(`users/${STUDENT_UID}/uid`).set('victim-other-uid'),
      );
    });

    it('blocks browser super_admin clients from promoting super_admin or mutating any super_admin account while preserving student <-> teacher transitions and hard delete', async () => {
      const OTHER_ADMIN_UID = 'obs-other-super-admin';
      const DISPOSABLE_STUDENT_UID = 'obs-disposable-student';
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.database().ref(`users/${OTHER_ADMIN_UID}`).set({
          uid: OTHER_ADMIN_UID,
          role: 'super_admin',
          status: 'active',
        });
        await ctx.database().ref(`users/${DISPOSABLE_STUDENT_UID}`).set({
          uid: DISPOSABLE_STUDENT_UID,
          role: 'student',
          status: 'active',
        });
      });

      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();

      // Cannot promote anyone to super_admin via role or roles (including scalar roles)
      await assertFails(adminDb.ref(`users/${DISPOSABLE_STUDENT_UID}/role`).set('super_admin'));
      await assertFails(adminDb.ref(`users/${DISPOSABLE_STUDENT_UID}/roles`).set(['super_admin']));
      await assertFails(adminDb.ref(`users/${DISPOSABLE_STUDENT_UID}/roles`).set({ evil: 'super_admin' }));
      await assertFails(adminDb.ref(`users/${DISPOSABLE_STUDENT_UID}/roles`).set('super_admin'));

      // Cannot demote/block/delete self or another super_admin, nor mutate/unmark a synthetic probe
      await assertFails(adminDb.ref(`users/${ADMIN_UID}/role`).set('student'));
      await assertFails(adminDb.ref(`users/${ADMIN_UID}/status`).set('blocked'));
      await assertFails(adminDb.ref(`users/${ADMIN_UID}/deletionRequested`).set(true));
      await assertFails(adminDb.ref(`users/${ADMIN_UID}`).remove());
      await assertFails(adminDb.ref(`deleted_users/${ADMIN_UID}`).set({ status: 'pending' }));
      await assertFails(adminDb.ref(`users/${OTHER_ADMIN_UID}/role`).set('teacher'));
      await assertFails(adminDb.ref(`users/${OTHER_ADMIN_UID}/status`).set('blocked'));
      await assertFails(adminDb.ref(`users/${OTHER_ADMIN_UID}`).remove());
      await assertFails(adminDb.ref(`deleted_users/${OTHER_ADMIN_UID}`).set({ status: 'pending' }));
      await assertFails(adminDb.ref(`users/${PROBE_STUDENT_UID}/isSyntheticProbe`).set(false));
      await assertFails(adminDb.ref(`users/${PROBE_STUDENT_UID}/isSyntheticProbe`).remove());
      await assertFails(adminDb.ref(`users/${PROBE_STUDENT_UID}/role`).set('teacher'));
      await assertFails(adminDb.ref(`users/${PROBE_STUDENT_UID}/status`).set('blocked'));
      await assertFails(adminDb.ref(`users/${PROBE_STUDENT_UID}`).remove());
      await assertFails(adminDb.ref(`deleted_users/${PROBE_STUDENT_UID}`).set({ status: 'pending' }));

      // Self-service writes cannot forge block metadata or set forceReauth=true (neither on signup nor update)
      const forgedSignupUid = 'obs-forged-lifecycle-signup';
      const forgedSignupDb = testEnv.authenticatedContext(forgedSignupUid).database();
      await assertFails(forgedSignupDb.ref(`users/${forgedSignupUid}`).set({
        uid: forgedSignupUid,
        role: 'student',
        status: 'active',
        forceReauth: true,
      }));
      await assertFails(forgedSignupDb.ref(`users/${forgedSignupUid}`).set({
        uid: forgedSignupUid,
        role: 'student',
        status: 'active',
        blockedAt: Date.now(),
      }));
      await assertFails(forgedSignupDb.ref(`users/${forgedSignupUid}`).set({
        uid: forgedSignupUid,
        role: 'student',
        status: 'active',
        upgradedFromInvite: true,
      }));
      await assertSucceeds(forgedSignupDb.ref(`users/${forgedSignupUid}`).set({
        uid: forgedSignupUid,
        role: 'student',
        status: 'active',
        forceReauth: false,
      }));

      const studentDb = testEnv.authenticatedContext(DISPOSABLE_STUDENT_UID).database();
      await assertFails(studentDb.ref(`users/${DISPOSABLE_STUDENT_UID}/blockedAt`).set(Date.now()));
      await assertFails(studentDb.ref(`users/${DISPOSABLE_STUDENT_UID}/forceReauth`).set(true));

      // Can transition student <-> teacher, block/unblock, schedule deletion, and hard-delete disposable non-probe accounts
      await assertSucceeds(adminDb.ref(`users/${DISPOSABLE_STUDENT_UID}`).update({
        role: 'teacher',
        forceReauth: true,
        roleUpdatedAt: Date.now(),
      }));
      await assertSucceeds(adminDb.ref(`users/${DISPOSABLE_STUDENT_UID}`).update({
        role: 'student',
        forceReauth: true,
        roleUpdatedAt: Date.now(),
      }));
      await assertSucceeds(adminDb.ref(`users/${DISPOSABLE_STUDENT_UID}`).update({
        status: 'blocked',
        forceReauth: true,
      }));
      await assertSucceeds(adminDb.ref(`users/${DISPOSABLE_STUDENT_UID}`).update({
        status: 'active',
        forceReauth: false,
      }));
      await assertSucceeds(adminDb.ref(`deleted_users/${DISPOSABLE_STUDENT_UID}`).set({ status: 'pending' }));
      await assertSucceeds(adminDb.ref(`users/${DISPOSABLE_STUDENT_UID}`).remove());
    });

    it('allows super_admin writes and authenticated reads on /reports/config while denying non-admin writes', async () => {
      const studentDb = testEnv.authenticatedContext(STUDENT_UID).database();
      const teacherDb = testEnv.authenticatedContext(TEACHER_UID).database();
      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();
      const anonDb = testEnv.unauthenticatedContext().database();

      // Authenticated reads succeed
      const studentConfig = await assertSucceeds(studentDb.ref('reports/config/mode').get());
      expect(studentConfig.val()).toBe('errors-only');
      await assertSucceeds(teacherDb.ref('reports/config').get());
      await assertFails(anonDb.ref('reports/config').get());

      // Non-admin writes are denied
      await assertFails(studentDb.ref('reports/config/mode').set('off'));
      await assertFails(teacherDb.ref('reports/config/mode').set('off'));
      await assertFails(
        teacherDb.ref('reports/config').set({
          mode: 'off',
          categories: { errors: false, events: false, performance: false, diagnostics: false },
        }),
      );

      // super_admin writes succeed
      await assertSucceeds(adminDb.ref('reports/config/mode').set('off'));
      const afterWrite = await assertSucceeds(studentDb.ref('reports/config/mode').get());
      expect(afterWrite.val()).toBe('off');
    });

    it('supports indexed orderByChild(studentId) queries at reading_v2/attempts for super_admin', async () => {
      const adminDb = testEnv.authenticatedContext(ADMIN_UID).database();
      const snap = await assertSucceeds(
        adminDb
          .ref('reading_v2/attempts')
          .orderByChild('studentId')
          .equalTo(PROBE_STUDENT_UID)
          .get(),
      );
      expect(Object.keys(snap.val() || {})).toEqual(['attempt_target']);
    });
  });
});
