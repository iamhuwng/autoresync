import { spareFeatureFlags } from './spare-dev-config.mjs';

export const zaloDisposableFirebaseProject = 'luyentap-zalo-qa-20261207';
export const zaloForbiddenFirebaseProjects = Object.freeze([
  'temp-a1437',
  'luyentap-pdf-qa-20261021',
]);
export const zaloDisposableDatabaseUrl = `https://${zaloDisposableFirebaseProject}-default-rtdb.asia-southeast1.firebasedatabase.app`;
export const zaloNotificationWorkerOrigin = 'http://localhost:8791';
export const zaloIsolatedWorkerEnvKeys = Object.freeze([
  'VITE_BACKUP_WORKER_URL',
  'VITE_BOOK_ACTIVITY_AUTHORING_WORKER_URL',
  'VITE_BOOK_ASSEMBLY_WORKER_URL',
  'VITE_BOOK_DELIVERY_WORKER_URL',
  'VITE_BOOK_EVALUATION_WORKER_URL',
  'VITE_BOOK_HOMEWORK_WORKER_URL',
  'VITE_BOOK_INTEGRITY_REPORT_WORKER_URL',
  'VITE_BOOK_RESULT_WORKER_URL',
  'VITE_BOOK_RUNTIME_WORKER_URL',
  'VITE_BOOK_SOURCE_CONTROL_WORKER_URL',
  'VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL',
  'VITE_BOOK_SUBMISSION_WORKER_URL',
  'VITE_BOOK_SUCCESSOR_WORKER_URL',
  'VITE_COURSE_ENROLLMENT_APPROVAL_URL',
  'VITE_EXTERNAL_NOTIFICATION_WORKER_URL',
  'VITE_HOMEWORK_NOTIFICATION_URL',
  'VITE_HOMEWORK_RESULT_AUTHORITY_URL',
  'VITE_LISTENING_AUTHORING_WORKER_URL',
  'VITE_LISTENING_LIVE_DELIVERY_WORKER_URL',
  'VITE_LISTENING_RESULT_REVIEW_DELIVERY_WORKER_URL',
  'VITE_LISTENING_SOLO_DELIVERY_WORKER_URL',
  'VITE_LISTENING_UPLOAD_SESSION_WORKER_URL',
  'VITE_NOTIFICATION_COMMAND_WORKER_URL',
  'VITE_R2_UPLOAD_WORKER_URL',
  'VITE_THCS_GEMMA_WORKER_URL',
  'VITE_WRITING_NOTIFICATION_URL',
]);

export const ZALO_AUTO_PORT_MIN = 5193;
export const ZALO_AUTO_PORT_MAX = 5196;
export const ZALO_AUTO_PORT_POOL = Object.freeze(
  Array.from({ length: ZALO_AUTO_PORT_MAX - ZALO_AUTO_PORT_MIN + 1 }, (_, index) => ZALO_AUTO_PORT_MIN + index),
);

export const zaloDisposableBrowserConfig = Object.freeze({
  apiKey: 'AIzaSyCdqR__cqq8l6n46xP-NB_HdEouNgeBbS0',
  authDomain: `${zaloDisposableFirebaseProject}.firebaseapp.com`,
  databaseURL: zaloDisposableDatabaseUrl,
  projectId: zaloDisposableFirebaseProject,
  storageBucket: `${zaloDisposableFirebaseProject}.firebasestorage.app`,
  messagingSenderId: '379867597601',
  appId: '1:379867597601:web:8e1a11d2d662abab558c60',
});

export const zaloDisposableFeatureFlags = Object.freeze({
  ...spareFeatureFlags,
  VITE_EXTERNAL_NOTIFICATIONS_ENABLED: 'true',
});

const firebaseKeys = {
  apiKey: 'API_KEY',
  authDomain: 'AUTH_DOMAIN',
  databaseURL: 'DATABASE_URL',
  projectId: 'PROJECT_ID',
  storageBucket: 'STORAGE_BUCKET',
  messagingSenderId: 'MESSAGING_SENDER_ID',
  appId: 'APP_ID',
};

export function assertZaloDisposableProject(projectId, context = 'Zalo disposable target') {
  const normalized = String(projectId ?? '').trim();
  if (!normalized) {
    throw new Error(`${context} requires a Firebase project ID.`);
  }
  if (zaloForbiddenFirebaseProjects.includes(normalized)) {
    throw new Error(`Refusing ${context} ${normalized}. Production and shared spare projects are forbidden; only ${zaloDisposableFirebaseProject} is allowed.`);
  }
  if (normalized !== zaloDisposableFirebaseProject) {
    throw new Error(`Refusing ${context} ${normalized}. Only disposable project ${zaloDisposableFirebaseProject} is allowed.`);
  }
  return normalized;
}

export function zaloDisposableDevelopmentEnv(browserConfig = zaloDisposableBrowserConfig, inherited = process.env) {
  assertZaloDisposableProject(browserConfig?.projectId, 'Zalo disposable browser config project');
  if (
    browserConfig.authDomain !== `${zaloDisposableFirebaseProject}.firebaseapp.com`
    || browserConfig.databaseURL !== zaloDisposableDatabaseUrl
    || browserConfig.storageBucket !== `${zaloDisposableFirebaseProject}.firebasestorage.app`
    || Object.keys(firebaseKeys).some(key => typeof browserConfig[key] !== 'string' || !browserConfig[key].trim())
  ) {
    throw new Error('The Zalo disposable Firebase configuration is incomplete or mismatched.');
  }
  const env = Object.fromEntries(Object.entries(inherited).filter(([key]) => !/^VITE_/iu.test(key)));
  for (const [key, suffix] of Object.entries(firebaseKeys)) {
    env[`VITE_FIREBASE_${suffix}`] = browserConfig[key];
  }
  return {
    ...env,
    ...zaloDisposableFeatureFlags,
    VITE_ZALO_DISPOSABLE_ENV_VALIDATED: 'true',
    ...Object.fromEntries(zaloIsolatedWorkerEnvKeys.map(key => [key, zaloNotificationWorkerOrigin])),
  };
}
