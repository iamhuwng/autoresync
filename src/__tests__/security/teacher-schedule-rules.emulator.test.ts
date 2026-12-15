import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { get, ref, set } from 'firebase/database';

const dir = path.dirname(fileURLToPath(import.meta.url));
const rules = readFileSync(path.resolve(dir, '../../../database.rules.json'), 'utf8');
const [host, portText] = (process.env.FIREBASE_DATABASE_EMULATOR_HOST ?? '127.0.0.1:9000').split(':');
let testEnv: RulesTestEnvironment;

describe('Teacher schedule RTDB boundary', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-teacher-schedule-rules',
      database: { host, port: Number(portText || 9000), rules },
    });
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await set(ref(context.database(), 'users/teacher-a'), { role: 'teacher', status: 'active' });
      await set(ref(context.database(), 'users/teacher-b'), { role: 'teacher', status: 'active' });
      await set(ref(context.database(), 'users/admin'), { role: 'super_admin', status: 'active' });
      await set(ref(context.database(), 'teacher_schedules/teacher-a/event-1'), { title: 'Algebra review' });
    });
  });

  afterAll(async () => testEnv.cleanup());

  it('allows a teacher to read their own schedule record', async () => {
    const context = testEnv.authenticatedContext('teacher-a');
    await assertSucceeds(get(ref(context.database(), 'teacher_schedules/teacher-a/event-1')));
  });

  it('denies cross-teacher and student reads', async () => {
    await assertFails(get(ref(testEnv.authenticatedContext('teacher-b').database(), 'teacher_schedules/teacher-a/event-1')));
    await assertFails(get(ref(testEnv.authenticatedContext('student').database(), 'teacher_schedules/teacher-a/event-1')));
  });

  it('denies browser writes and allows admin read access', async () => {
    await assertFails(set(ref(testEnv.authenticatedContext('teacher-a').database(), 'teacher_schedules/teacher-a/event-2'), { title: 'Blocked' }));
    await assertFails(set(ref(testEnv.authenticatedContext('student').database(), 'teacher_schedules/teacher-a/event-3'), { title: 'Blocked' }));
    await assertSucceeds(get(ref(testEnv.authenticatedContext('admin').database(), 'teacher_schedules/teacher-a/event-1')));
  });
});
