import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-ai-key-authority',
    database: { rules: readFileSync(join(process.cwd(), 'database.rules.json'), 'utf8') },
    firestore: { rules: readFileSync(join(process.cwd(), 'firestore.rules'), 'utf8') },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    await context.database().ref('users/new-user').remove();
    await context.database().ref('users/admin/role').set('super_admin');
    await context.database().ref('users/other-admin').set({ role: 'super_admin', status: 'active' });
    await context.firestore().doc('settings/api_keys').set({ legacy: true });
  });
});

afterAll(async () => { await env?.cleanup(); });

it('prevents creating or promoting super_admin from browser clients while allowing student <-> teacher transitions', async () => {
  const user = env.authenticatedContext('new-user').database();
  const admin = env.authenticatedContext('admin').database();
  await assertFails(user.ref('users/new-user').set({ role: 'super_admin' }));
  await assertSucceeds(user.ref('users/new-user').set({ role: 'student', status: 'active' }));
  await assertFails(user.ref('users/new-user/role').set('super_admin'));
  await assertFails(user.ref('users/new-user').set({ role: 'super_admin' }));
  // Browser super_admin clients can assign student <-> teacher, but never mint super_admin or mutate any super_admin account.
  await assertFails(admin.ref('users/new-user/role').set('super_admin'));
  await assertFails(admin.ref('users/new-user/roles').set(['super_admin']));
  await assertFails(admin.ref('users/admin/role').set('student'));
  await assertFails(admin.ref('users/admin/status').set('blocked'));
  await assertFails(admin.ref('users/other-admin/role').set('teacher'));
  await assertFails(admin.ref('users/other-admin/status').set('blocked'));
  await assertFails(admin.ref('users/other-admin').remove());
  await assertSucceeds(admin.ref('users/new-user/role').set('teacher'));
  await assertSucceeds(admin.ref('users/new-user/role').set('student'));
  await assertSucceeds(admin.ref('users/new-user').remove());
});

it('denies browser reads and writes of the retired Firestore key document', async () => {
  const firestore = env.authenticatedContext('admin').firestore();
  await assertFails(firestore.doc('settings/api_keys').get());
  await assertFails(firestore.doc('settings/api_keys').set({ legacy: false }));
  await env.withSecurityRulesDisabled(async (context) => {
    expect((await context.firestore().doc('settings/api_keys').get()).exists).toBe(true);
  });
});
