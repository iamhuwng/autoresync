import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, GoogleAuthProvider } from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase, onValue, ref } from 'firebase/database';
import { acceptanceFirebaseBoundary } from './acceptanceFirebaseBoundary.mjs';
import { selectFirebaseRuntimeConfig } from './firebaseRuntimeConfig.js';

export const isTestEnvironment = import.meta.env.MODE === 'test';
export const isSpareDevelopment = import.meta.env.MODE === 'spare';
export const isZaloDisposableSpareDevelopment = import.meta.env.MODE === 'zalo-spare';
export const shouldLogFirebaseBootstrap = import.meta.env.DEV && !isTestEnvironment;
// Acceptance builds may target disposable emulators while remaining production-like.
export const acceptanceEmulatorPorts = acceptanceFirebaseBoundary(import.meta.env);
export const isAcceptanceEmulatorBuild = acceptanceEmulatorPorts !== null;
export const isLocalDevelopment = import.meta.env.DEV && !isTestEnvironment && !isAcceptanceEmulatorBuild && !isSpareDevelopment && !isZaloDisposableSpareDevelopment;
const localProjectId = 'demo-luyentap-local';
const localDatabaseUrl = 'http://localhost:9000?ns=demo-luyentap-local';
const localWorkerOrigin = 'http://localhost:8787';
const localHomeworkWorkerOrigin = 'http://localhost:8788';
const localAiWorkerOrigin = 'http://localhost:8789';
const localNotificationWorkerOrigin = 'http://localhost:8790';
const localEndpointValues = new Set([localWorkerOrigin, localHomeworkWorkerOrigin, localAiWorkerOrigin, localNotificationWorkerOrigin, 'http://localhost:5001']);
const localWorkerKeys = [
  'VITE_BACKUP_WORKER_URL', 'VITE_BOOK_ACTIVITY_AUTHORING_WORKER_URL',
  'VITE_BOOK_ASSEMBLY_WORKER_URL', 'VITE_BOOK_DELIVERY_WORKER_URL',
  'VITE_BOOK_EVALUATION_WORKER_URL', 'VITE_BOOK_HOMEWORK_WORKER_URL',
  'VITE_BOOK_INTEGRITY_REPORT_WORKER_URL', 'VITE_BOOK_RESULT_WORKER_URL',
  'VITE_BOOK_RUNTIME_WORKER_URL', 'VITE_BOOK_SOURCE_CONTROL_WORKER_URL',
  'VITE_BOOK_SUBMISSION_WORKER_URL',
  'VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL', 'VITE_BOOK_SUCCESSOR_WORKER_URL',
  'VITE_COURSE_ENROLLMENT_APPROVAL_URL', 'VITE_HOMEWORK_NOTIFICATION_URL',
  'VITE_HOMEWORK_RESULT_AUTHORITY_URL', 'VITE_LISTENING_AUTHORING_WORKER_URL',
  'VITE_LISTENING_LIVE_DELIVERY_WORKER_URL', 'VITE_LISTENING_RESULT_REVIEW_DELIVERY_WORKER_URL',
  'VITE_LISTENING_SOLO_DELIVERY_WORKER_URL', 'VITE_LISTENING_UPLOAD_SESSION_WORKER_URL',
  'VITE_NOTIFICATION_COMMAND_WORKER_URL', 'VITE_R2_UPLOAD_WORKER_URL',
  'VITE_WRITING_NOTIFICATION_URL',
];

const productionFirebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const qualificationFirebaseConfig = {
  hostingSite: import.meta.env.VITE_FIREBASE_QUALIFICATION_HOSTING_SITE,
  apiKey: import.meta.env.VITE_FIREBASE_QUALIFICATION_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_QUALIFICATION_AUTH_DOMAIN,
  databaseURL: import.meta.env.VITE_FIREBASE_QUALIFICATION_DATABASE_URL,
  projectId: import.meta.env.VITE_FIREBASE_QUALIFICATION_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_QUALIFICATION_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_QUALIFICATION_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_QUALIFICATION_APP_ID,
};

if (isSpareDevelopment && (
  import.meta.env.VITE_SPARE_ENV_VALIDATED !== 'true'
  || productionFirebaseConfig.projectId !== 'luyentap-pdf-qa-20261021'
)) {
  throw new Error('[Firebase] Start spare development with npm run dev.');
}

if (isZaloDisposableSpareDevelopment && (
  import.meta.env.VITE_ZALO_DISPOSABLE_ENV_VALIDATED !== 'true'
  || productionFirebaseConfig.projectId === 'temp-a1437'
  || productionFirebaseConfig.projectId === 'luyentap-pdf-qa-20261021'
  || productionFirebaseConfig.projectId !== 'luyentap-zalo-qa-20261207'
)) {
  throw new Error('[Firebase] Start Zalo disposable spare development with npm run dev:zalo.');
}

export const firebaseRuntime = selectFirebaseRuntimeConfig({
  hostname: typeof window === 'undefined' ? '' : window.location?.hostname || '',
  production: productionFirebaseConfig,
  qualification: qualificationFirebaseConfig,
});
export const firebaseConfig = firebaseRuntime.config;
export const firebaseRuntimeEnvironment = firebaseRuntime.environment;

const missingFirebaseConfigKeys = Object.entries(firebaseConfig)
  .filter(([, value]) => !value || !String(value).trim())
  .map(([key]) => key);

if (missingFirebaseConfigKeys.length > 0) {
  throw new Error(
    '[Firebase] Missing web config: '
    + missingFirebaseConfigKeys.join(', ')
    + '. This build was created without the required VITE_FIREBASE_* environment variables.'
  );
}

if (isLocalDevelopment && import.meta.env.VITE_FIREBASE_LOCAL_ONLY !== 'true') {
  throw new Error(
    '[Firebase] Local development requires VITE_FIREBASE_LOCAL_ONLY=true.'
  );
}

if (isLocalDevelopment && (
  firebaseConfig.authDomain !== 'localhost'
  || firebaseConfig.databaseURL !== localDatabaseUrl
  || firebaseConfig.projectId !== localProjectId
  || firebaseConfig.storageBucket !== `${localProjectId}.appspot.com`
)) {
  throw new Error(
    '[Firebase] Local development must use the demo-luyentap-local Firebase config and localhost Realtime Database.'
  );
}

if (isLocalDevelopment && import.meta.env.VITE_LOCAL_DEV_BOOTSTRAP !== 'true') {
  throw new Error(
    '[Firebase] Use npm run dev:emulators to start the isolated local Worker endpoints.'
  );
}

if (isLocalDevelopment) {
  if (import.meta.env.VITE_THCS_GEMMA_WORKER_URL && import.meta.env.VITE_THCS_GEMMA_WORKER_URL !== localAiWorkerOrigin) {
    throw new Error('[Firebase] Local AI requires an isolated gateway runtime; live gateway configuration is forbidden.');
  }
  if (import.meta.env.VITE_BOOK_SOURCE_B2_UPLOAD_ORIGIN !== 'https://s3.us-west-004.backblazeb2.com') {
    throw new Error('[Firebase] Local Book uploads require the configured Backblaze origin.');
  }
  const nonLocalWorkerKeys = localWorkerKeys.filter((key) => !localEndpointValues.has(import.meta.env[key]));
  if (nonLocalWorkerKeys.length > 0) {
    throw new Error(
      `[Firebase] Local development worker endpoints must use ${localWorkerOrigin}: ${nonLocalWorkerKeys.join(', ')}.`
    );
  }
}

if (shouldLogFirebaseBootstrap) {
  console.log('[Firebase] Initializing Firebase...');
  console.log('[Firebase] Config check:');
  console.log('   - apiKey:', firebaseConfig.apiKey ? 'present' : 'missing');
  console.log('   - authDomain:', firebaseConfig.authDomain ? 'present' : 'missing');
  console.log('   - databaseURL:', firebaseConfig.databaseURL ?? 'missing');
  console.log('   - projectId:', firebaseConfig.projectId ?? 'missing');
}

export const app = initializeApp(firebaseConfig);

if (shouldLogFirebaseBootstrap) {
  console.log('[Firebase] App initialized:', app.name);
}

export const database = getDatabase(app);

const databaseEmulatorHost = import.meta.env.VITE_FIREBASE_DATABASE_EMULATOR_HOST;

if (isLocalDevelopment && !databaseEmulatorHost) {
  throw new Error(
    '[Firebase] Local development requires VITE_FIREBASE_DATABASE_EMULATOR_HOST.'
  );
}

export const parseEmulatorHost = (rawValue, expectedPort, label, strictLocal = isLocalDevelopment) => {
  const match = /^([^:]+):(\d+)$/u.exec(String(rawValue || ''));
  const port = Number(match?.[2]);
  if (!match || !Number.isInteger(port) || port <= 0 || (strictLocal && (match[1] !== 'localhost' || port !== expectedPort))) {
    throw new Error(
      `[Firebase] Invalid ${label}. Expected ${strictLocal ? `localhost:${expectedPort}` : 'host:port'}.`
    );
  }
  return { host: match[1], port };
};

if (databaseEmulatorHost && (import.meta.env.DEV || isTestEnvironment || isAcceptanceEmulatorBuild)) {
  const { host, port } = parseEmulatorHost(databaseEmulatorHost, 9000, 'VITE_FIREBASE_DATABASE_EMULATOR_HOST');
  if (host && port) {
    connectDatabaseEmulator(database, host, port);

    if (shouldLogFirebaseBootstrap) {
      console.log(`[Firebase] Database emulator connected at ${host}:${port}`);
    }
  }
}

if (shouldLogFirebaseBootstrap) {
  console.log('[Firebase] Database instance created');

  const connectedRef = ref(database, '.info/connected');
  onValue(connectedRef, (snap) => {
    console.log(
      snap.val() === true
        ? '[Firebase] Connected to Realtime Database'
        : '[Firebase] Disconnected from Realtime Database'
    );
  });
}

const RTDB_WARMUP_TIMEOUT_MS = 15_000;
let rtdbWarmupState = 'idle'; // 'idle' | 'pending' | 'connected'

/**
 * Pre-warms the Realtime Database WebSocket connection during login so the
 * handshake overlaps with Firebase Auth HTTP latency in production builds.
 * Safe no-op in test/dev (dev already listens to `.info/connected`) or when
 * already in flight / connected.
 */
export const warmRealtimeDatabaseConnection = () => {
  if (isTestEnvironment || shouldLogFirebaseBootstrap || rtdbWarmupState !== 'idle') {
    return;
  }

  rtdbWarmupState = 'pending';
  let unsubscribe = null;
  let settled = false;
  let timeoutId = null;

  const cleanup = (nextState) => {
    if (settled) return;
    settled = true;
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    rtdbWarmupState = nextState;
    if (typeof unsubscribe === 'function') {
      const stop = unsubscribe;
      unsubscribe = null;
      try {
        stop();
      } catch {
        // Ignore unsubscribe failures during teardown.
      }
    }
  };

  try {
    unsubscribe = onValue(
      ref(database, '.info/connected'),
      (snap) => {
        if (snap?.val?.() === true) {
          cleanup('connected');
        }
      },
      () => {
        cleanup('idle');
      },
    );

    if (settled) {
      if (typeof unsubscribe === 'function') {
        const stop = unsubscribe;
        unsubscribe = null;
        try {
          stop();
        } catch {
          // Ignore unsubscribe failures during teardown.
        }
      }
      return;
    }

    timeoutId = setTimeout(() => {
      cleanup('idle');
    }, RTDB_WARMUP_TIMEOUT_MS);
  } catch {
    cleanup('idle');
  }
};

export const auth = getAuth(app);

const authEmulatorHost = import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_HOST;

if (isLocalDevelopment && !authEmulatorHost) {
  throw new Error(
    '[Firebase] Local development requires VITE_FIREBASE_AUTH_EMULATOR_HOST.'
  );
}

if (authEmulatorHost && (import.meta.env.DEV || isTestEnvironment || isAcceptanceEmulatorBuild)) {
  const { host, port } = parseEmulatorHost(authEmulatorHost, 9099, 'VITE_FIREBASE_AUTH_EMULATOR_HOST');
  if (host && port) {
    connectAuthEmulator(auth, `http://${host}:${port}`, { disableWarnings: true });

    if (shouldLogFirebaseBootstrap) {
      console.log(`[Firebase] Auth emulator connected at ${host}:${port}`);
    }
  }
}

export const googleProvider = new GoogleAuthProvider();

googleProvider.setCustomParameters({
  prompt: 'consent',
});
