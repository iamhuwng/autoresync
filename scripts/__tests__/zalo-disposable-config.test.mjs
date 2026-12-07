import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertZaloDisposableProject,
  ZALO_AUTO_PORT_MAX,
  ZALO_AUTO_PORT_MIN,
  ZALO_AUTO_PORT_POOL,
  zaloDisposableBrowserConfig,
  zaloDisposableDatabaseUrl,
  zaloDisposableDevelopmentEnv,
  zaloDisposableFeatureFlags,
  zaloDisposableFirebaseProject,
  zaloForbiddenFirebaseProjects,
  zaloIsolatedWorkerEnvKeys,
  zaloNotificationWorkerOrigin,
} from '../zalo-disposable-config.mjs';

test('zalo disposable config targets the disposable project, isolated ports, and local notification worker', () => {
  assert.equal(zaloDisposableFirebaseProject, 'luyentap-zalo-qa-20261207');
  assert.deepEqual(zaloForbiddenFirebaseProjects, ['temp-a1437', 'luyentap-pdf-qa-20261021']);
  assert.equal(ZALO_AUTO_PORT_MIN, 5193);
  assert.equal(ZALO_AUTO_PORT_MAX, 5196);
  assert.deepEqual(ZALO_AUTO_PORT_POOL, [5193, 5194, 5195, 5196]);
  assert.equal(zaloNotificationWorkerOrigin, 'http://localhost:8791');
  assert.equal(zaloDisposableFeatureFlags.VITE_EXTERNAL_NOTIFICATIONS_ENABLED, 'true');
});

test('zaloDisposableDevelopmentEnv strips ambient VITE_ vars and injects disposable project + local worker', () => {
  const env = zaloDisposableDevelopmentEnv(zaloDisposableBrowserConfig, {
    PATH: 'native',
    VITE_FIREBASE_PROJECT_ID: 'temp-a1437',
    vite_homework_notification_url: 'https://production.invalid',
    VITE_FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099',
  });
  assert.equal(env.PATH, 'native');
  assert.equal(env.VITE_FIREBASE_PROJECT_ID, zaloDisposableFirebaseProject);
  assert.equal(env.VITE_FIREBASE_DATABASE_URL, zaloDisposableDatabaseUrl);
  assert.equal(env.VITE_ZALO_DISPOSABLE_ENV_VALIDATED, 'true');
  assert.equal(env.VITE_EXTERNAL_NOTIFICATIONS_ENABLED, 'true');
  assert.equal(env.VITE_NOTIFICATION_COMMAND_WORKER_URL, 'http://localhost:8791');
  assert.equal(env.VITE_HOMEWORK_NOTIFICATION_URL, 'http://localhost:8791');
  assert.equal(env.VITE_WRITING_NOTIFICATION_URL, 'http://localhost:8791');
  assert.equal(env.VITE_EXTERNAL_NOTIFICATION_WORKER_URL, 'http://localhost:8791');
  assert.equal(env.VITE_R2_UPLOAD_WORKER_URL, 'http://localhost:8791');
  assert.equal(env.VITE_BOOK_HOMEWORK_WORKER_URL, 'http://localhost:8791');
  assert.ok(zaloIsolatedWorkerEnvKeys.every(key => env[key] === 'http://localhost:8791'));
  assert.equal(env.vite_homework_notification_url, undefined);
  assert.equal(env.VITE_FIREBASE_AUTH_EMULATOR_HOST, undefined);
});

test('zalo disposable guards hard-refuse production, shared spare, and mismatched configs', () => {
  assert.equal(assertZaloDisposableProject(zaloDisposableFirebaseProject), zaloDisposableFirebaseProject);
  assert.throws(() => assertZaloDisposableProject('temp-a1437'), /forbidden/u);
  assert.throws(() => assertZaloDisposableProject('luyentap-pdf-qa-20261021'), /forbidden/u);
  assert.throws(() => assertZaloDisposableProject('some-other-project'), /Only disposable project/u);

  for (const override of [
    { projectId: 'temp-a1437' },
    { projectId: 'luyentap-pdf-qa-20261021' },
    { authDomain: 'luyentap-pdf-qa-20261021.firebaseapp.com' },
    { databaseURL: 'https://luyentap-pdf-qa-20261021-default-rtdb.asia-southeast1.firebasedatabase.app' },
    { storageBucket: 'temp-a1437.appspot.com' },
    { appId: '' },
  ]) {
    assert.throws(() => zaloDisposableDevelopmentEnv({ ...zaloDisposableBrowserConfig, ...override }));
  }
});
