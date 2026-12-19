import { requiredProductionModes } from './deploy-live.mjs';

export const spareFirebaseProject = 'luyentap-pdf-qa-20261021';
export const spareHostingOrigin = `https://${spareFirebaseProject}.web.app`;
export const spareUploadWorker = 'https://luyentap-qualification-upload-signer.iamhuwng.workers.dev';
export const spareAiGatewayWorker = 'https://thcs-gemma-qualification.iamhuwng.workers.dev';
export const spareMediaOrigin = 'https://pub-5cdccfd403e74446a08888b417cac680.r2.dev';
export const spareBookSourceB2UploadOrigin = 'https://axgsodluzsdz.compat.objectstorage.ap-singapore-1.oraclecloud.com';
export const spareFeatureFlags = Object.freeze({
  ...requiredProductionModes,
  VITE_HOMEWORK_SERVER_AUTHORITY: 'enabled',
  VITE_BOOK_ACTIVITY_CREATE_PRESENTATION: 'enabled',
  VITE_BOOK_ACTIVITY_PUBLISH_PRESENTATION: 'enabled',
  VITE_BOOK_ACTIVITY_ASSIGN_PLACE_PRESENTATION: 'enabled',
  VITE_BOOK_ACTIVITY_LAUNCH_DELIVERY_PRESENTATION: 'enabled',
  VITE_BOOK_ACTIVITY_MUTATION_PRESENTATION: 'enabled',
  VITE_BOOK_ACTIVITY_EVALUATION_PRESENTATION: 'enabled',
  VITE_BOOK_COURSE_PLACEMENT_PRESENTATION: 'enabled',
});

const metadataUrl = `${spareHostingOrigin}/__/firebase/init.json`;
const firebaseKeys = {
  apiKey: 'API_KEY',
  authDomain: 'AUTH_DOMAIN',
  databaseURL: 'DATABASE_URL',
  projectId: 'PROJECT_ID',
  storageBucket: 'STORAGE_BUCKET',
  messagingSenderId: 'MESSAGING_SENDER_ID',
  appId: 'APP_ID',
};

export function spareDevelopmentEnv(browserConfig, inherited = process.env) {
  if (
    browserConfig?.projectId !== spareFirebaseProject
    || browserConfig.authDomain !== `${spareFirebaseProject}.firebaseapp.com`
    || browserConfig.databaseURL !== `https://${spareFirebaseProject}-default-rtdb.asia-southeast1.firebasedatabase.app`
    || browserConfig.storageBucket !== `${spareFirebaseProject}.firebasestorage.app`
    || Object.keys(firebaseKeys).some(key => typeof browserConfig[key] !== 'string' || !browserConfig[key].trim())
  ) {
    throw new Error('The spare Firebase site did not return the expected browser configuration.');
  }
  const env = Object.fromEntries(Object.entries(inherited).filter(([key]) => !/^VITE_/iu.test(key)));
  for (const [key, suffix] of Object.entries(firebaseKeys)) {
    env[`VITE_FIREBASE_${suffix}`] = browserConfig[key];
  }
  const optionalObservabilityEnv = {};
  const sentryDsn = typeof inherited.VITE_SENTRY_DSN === 'string' ? inherited.VITE_SENTRY_DSN.trim() : '';
  if (sentryDsn) {
    let parsedDsn;
    try {
      parsedDsn = new URL(sentryDsn);
    } catch {
      throw new Error('VITE_SENTRY_DSN must be a valid HTTPS URL.');
    }
    if (
      parsedDsn.protocol !== 'https:'
      || !parsedDsn.hostname
      || parsedDsn.hostname.includes('*')
      || /%2a/iu.test(parsedDsn.hostname)
    ) {
      throw new Error('VITE_SENTRY_DSN must be a valid HTTPS URL.');
    }
    optionalObservabilityEnv.VITE_SENTRY_DSN = sentryDsn;
  }
  const releaseSha = typeof inherited.VITE_RELEASE_SHA === 'string' ? inherited.VITE_RELEASE_SHA.trim() : '';
  if (releaseSha) {
    optionalObservabilityEnv.VITE_RELEASE_SHA = releaseSha;
  }
  const homeworkAuthorityOverride = typeof inherited.LUYENTAP_SPARE_HOMEWORK_SERVER_AUTHORITY === 'string'
    ? inherited.LUYENTAP_SPARE_HOMEWORK_SERVER_AUTHORITY.trim().toLowerCase()
    : '';
  if (homeworkAuthorityOverride === 'disabled') {
    optionalObservabilityEnv.VITE_HOMEWORK_SERVER_AUTHORITY = 'disabled';
  }
  const flushIntervalRaw = typeof inherited.VITE_INTEGRITY_FLUSH_INTERVAL_MS === 'string'
    ? inherited.VITE_INTEGRITY_FLUSH_INTERVAL_MS.trim()
    : '';
  if (/^[1-9]\d{2,7}$/u.test(flushIntervalRaw)) {
    optionalObservabilityEnv.VITE_INTEGRITY_FLUSH_INTERVAL_MS = flushIntervalRaw;
  }
  return {
    ...env,
    ...spareFeatureFlags,
    ...optionalObservabilityEnv,
    VITE_SPARE_ENV_VALIDATED: 'true',
    VITE_R2_UPLOAD_WORKER_URL: spareUploadWorker,
    VITE_STUDENT_AGENDA_WORKER_URL: 'https://luyentap-student-agenda-spare.iamhuwng.workers.dev',
    VITE_TEACHER_SCHEDULE_WORKER_URL: 'https://luyentap-teacher-schedule-spare.iamhuwng.workers.dev',
    VITE_RESULT_HANDLE_WORKER_URL: 'https://luyentap-result-handles-spare.iamhuwng.workers.dev',
    VITE_THCS_GEMMA_WORKER_URL: spareAiGatewayWorker,
    VITE_LISTENING_AUTHORING_WORKER_URL: spareUploadWorker,
    VITE_LISTENING_UPLOAD_SESSION_WORKER_URL: spareUploadWorker,
    VITE_LISTENING_LIVE_DELIVERY_WORKER_URL: spareUploadWorker,
    VITE_LISTENING_SOLO_DELIVERY_WORKER_URL: spareUploadWorker,
    VITE_LISTENING_RESULT_REVIEW_DELIVERY_WORKER_URL: spareUploadWorker,
    VITE_BOOK_SOURCE_CONTROL_WORKER_URL: spareUploadWorker,
    // Placeholder pointing at qualification upload-signer for spare QA; interrupted-upload /reconcile recovery is deferred out of V1 spare QA.
    VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL: spareUploadWorker,
    VITE_BOOK_ASSEMBLY_WORKER_URL: spareUploadWorker,
    VITE_BOOK_ACTIVITY_AUTHORING_WORKER_URL: spareUploadWorker,
    VITE_BOOK_DELIVERY_WORKER_URL: spareUploadWorker,
    VITE_BOOK_HOMEWORK_WORKER_URL: spareUploadWorker,
    VITE_BOOK_RUNTIME_WORKER_URL: spareUploadWorker,
    VITE_BOOK_RESULT_WORKER_URL: spareUploadWorker,
    VITE_BOOK_EVALUATION_WORKER_URL: spareUploadWorker,
    VITE_BOOK_SUBMISSION_WORKER_URL: spareUploadWorker,
    VITE_BOOK_SOURCE_B2_UPLOAD_ORIGIN: spareBookSourceB2UploadOrigin,
    VITE_R2_PUBLIC_ORIGIN: spareMediaOrigin,
  };
}

export async function loadSpareDevelopmentEnv(inherited = process.env) {
  const response = await fetch(metadataUrl, { redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Could not load spare Firebase configuration (HTTP ${response.status}).`);
  return spareDevelopmentEnv(await response.json(), inherited);
}
