import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { get, ref, remove, set, update } from 'firebase/database';

const dir = path.dirname(fileURLToPath(import.meta.url));
const rulesJson = readFileSync(path.resolve(dir, '../../database.rules.json'), 'utf8');

const emulatorHost = process.env.FIREBASE_DATABASE_EMULATOR_HOST ?? '127.0.0.1:9000';
const [host, portText] = emulatorHost.split(':');
const port = Number(portText || 9000);

let testEnv: RulesTestEnvironment;

describe('Firebase RTDB Emulator — student_agenda live security rules proof (Rule 15 & P1 #6)', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-student-agenda-rules',
      database: {
        host,
        port,
        rules: rulesJson,
      },
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearDatabase();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.database();
      await set(ref(db, 'users'), {
        'student-a': { role: 'student', status: 'active' },
        'student-b': { role: 'student', status: 'active' },
        'teacher-1': { role: 'teacher', status: 'active' },
        'admin-1': { role: 'super_admin', status: 'active' },
        'student-deleting': { role: 'student', status: 'active', deletionRequested: true },
      });
      await set(ref(db, 'deleted_users/student-deleting'), { status: 'pending' });
      await set(ref(db, 'student_agenda/student-a'), {
        schemaVersion: 1,
        studentId: 'student-a',
        version: 1,
        _meta: { mirrorRevisionToken: 'rev_1_1000', version: 1, updatedAtMs: 1000 },
        events: { 'evt-1': { eventId: 'evt-1', title: 'Reading Block' } },
        occurrences: { 'evt-1__2026-12-10': { occurrenceId: 'evt-1__2026-12-10', status: 'planned' } },
      });
      await set(ref(db, 'student_agenda/student-deleting'), {
        schemaVersion: 1,
        studentId: 'student-deleting',
        version: 1,
      });
    });
  });

  it('allows owner read and denies cross-student, teacher, unauthenticated, and root reads', async () => {
    const ownerDb = testEnv.authenticatedContext('student-a').database();
    const otherDb = testEnv.authenticatedContext('student-b').database();
    const teacherDb = testEnv.authenticatedContext('teacher-1').database();
    const adminDb = testEnv.authenticatedContext('admin-1').database();
    const unauthDb = testEnv.unauthenticatedContext().database();

    const snap = await assertSucceeds(get(ref(ownerDb, 'student_agenda/student-a')));
    expect(snap.val()?.events?.['evt-1']?.title).toBe('Reading Block');
    await assertSucceeds(get(ref(ownerDb, 'student_agenda/student-a/events')));

    await assertFails(get(ref(ownerDb, 'student_agenda')));
    await assertFails(get(ref(otherDb, 'student_agenda/student-a')));
    await assertFails(get(ref(otherDb, 'student_agenda/student-a/events')));
    await assertFails(get(ref(teacherDb, 'student_agenda/student-a')));
    await assertFails(get(ref(unauthDb, 'student_agenda/student-a')));
    await assertFails(get(ref(unauthDb, 'student_agenda')));

    // Documented root `.read` inheritance (database.rules.json:3): super_admin can read globally
    await assertSucceeds(get(ref(adminDb, 'student_agenda/student-a')));
  });

  it('denies ALL client create/update/delete at root, student scope, and child paths for every role including super_admin', async () => {
    const contexts = [
      testEnv.authenticatedContext('student-a').database(),
      testEnv.authenticatedContext('student-b').database(),
      testEnv.authenticatedContext('teacher-1').database(),
      testEnv.authenticatedContext('admin-1').database(),
      testEnv.unauthenticatedContext().database(),
    ];

    for (const db of contexts) {
      await assertFails(set(ref(db, 'student_agenda/student-a'), { version: 99 }));
      await assertFails(update(ref(db, 'student_agenda/student-a'), { version: 99 }));
      await assertFails(remove(ref(db, 'student_agenda/student-a')));
      await assertFails(remove(ref(db, 'student_agenda/student-deleting')));
      await assertFails(set(ref(db, 'student_agenda/student-a/events/evt-evil'), { title: 'Injected' }));
      await assertFails(update(ref(db, 'student_agenda/student-a/occurrences/evt-1__2026-12-10'), { status: 'done' }));
      await assertFails(remove(ref(db, 'student_agenda/student-a/events/evt-1')));
      await assertFails(set(ref(db, 'student_agenda/student-a/_meta/mirrorRevisionToken'), 'forged'));
      await assertFails(update(ref(db, 'student_agenda'), { 'student-a': { version: 99 } }));
    }
  });
});
