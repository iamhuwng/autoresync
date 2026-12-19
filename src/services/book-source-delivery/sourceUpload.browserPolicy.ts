export interface BookSourceBrowserPolicyEnv {
  readonly VITE_BOOK_SOURCE_CONTROL_WORKER_URL?: string;
  readonly VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL?: string;
  readonly VITE_BOOK_SOURCE_B2_UPLOAD_ORIGIN?: string;
  readonly VITE_SENTRY_DSN?: string;
  readonly VITE_STUDENT_AGENDA_WORKER_URL?: string;
  readonly VITE_TEACHER_SCHEDULE_WORKER_URL?: string;
  readonly VITE_RESULT_HANDLE_WORKER_URL?: string;
  readonly VITE_THCS_GEMMA_WORKER_URL?: string;
  readonly VITE_R2_PUBLIC_ORIGIN?: string;
  readonly VITE_BACKUP_WORKER_URL?: string;
  readonly VITE_FIREBASE_MEASUREMENT_ID?: string;
}

const GA4_ORIGINS = [
  'https://www.google-analytics.com',
  'https://region1.google-analytics.com',
  'https://analytics.google.com',
  'https://region1.analytics.google.com',
  'https://www.googletagmanager.com',
] as const;

const OPTIONAL_ORIGIN_KEYS = [
  'VITE_STUDENT_AGENDA_WORKER_URL',
  'VITE_TEACHER_SCHEDULE_WORKER_URL',
  'VITE_RESULT_HANDLE_WORKER_URL',
  'VITE_THCS_GEMMA_WORKER_URL',
  'VITE_R2_PUBLIC_ORIGIN',
  'VITE_BACKUP_WORKER_URL',
] as const;

const BASE_CONNECT_SRC = [
  "connect-src 'self'",
  'https://*.googleapis.com',
  'https://*.firebaseio.com',
  'wss://*.firebaseio.com',
  'https://*.firebasedatabase.app',
  'wss://*.firebasedatabase.app',
  'https://*.firebaseapp.com',
  'https://*.google.com',
  'https://*.gstatic.com',
] as const;

const hasWildcardHost = (hostname: string): boolean => (
  hostname.includes('*') || /%2a/iu.test(hostname)
);

const exactHttpsOrigin = (value: string | undefined, label: string): string | null => {
  const candidate = value?.trim();
  if (!candidate) return null;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error(`${label} must be an exact HTTPS origin.`);
  }
  if (
    url.protocol !== 'https:'
    || url.hostname === ''
    || hasWildcardHost(url.hostname)
    || url.username !== ''
    || url.password !== ''
    || url.pathname !== '/'
    || url.search !== ''
    || url.hash !== ''
  ) {
    throw new Error(`${label} must be an exact HTTPS origin.`);
  }
  return url.origin;
};

const optionalHttpsOrigin = (value: string | undefined, label: string): string | null => {
  const candidate = value?.trim();
  if (!candidate) return null;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error(`${label} must be a valid HTTPS URL.`);
  }
  if (
    url.protocol !== 'https:'
    || url.hostname === ''
    || hasWildcardHost(url.hostname)
    || url.username !== ''
    || url.password !== ''
    || url.search !== ''
    || url.hash !== ''
  ) {
    throw new Error(`${label} must be a valid HTTPS URL without credentials or query parameters.`);
  }
  return url.origin;
};

const sentryDsnOrigin = (value: string | undefined): string | null => {
  const candidate = value?.trim();
  if (!candidate) return null;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error('VITE_SENTRY_DSN must be a valid HTTPS URL.');
  }
  if (
    url.protocol !== 'https:'
    || url.hostname === ''
    || hasWildcardHost(url.hostname)
  ) {
    throw new Error('VITE_SENTRY_DSN must be a valid HTTPS URL.');
  }
  return url.origin;
};

export const createBookSourcePreviewCsp = (
  env: BookSourceBrowserPolicyEnv,
): string | undefined => {
  const controlOrigin = exactHttpsOrigin(
    env.VITE_BOOK_SOURCE_CONTROL_WORKER_URL,
    'VITE_BOOK_SOURCE_CONTROL_WORKER_URL',
  );
  const reconciliationOrigin = exactHttpsOrigin(
    env.VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL,
    'VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL',
  );
  const b2Origin = exactHttpsOrigin(
    env.VITE_BOOK_SOURCE_B2_UPLOAD_ORIGIN,
    'VITE_BOOK_SOURCE_B2_UPLOAD_ORIGIN',
  );
  if (!controlOrigin && !b2Origin && !reconciliationOrigin) return undefined;
  if (!controlOrigin || !reconciliationOrigin || !b2Origin) {
    throw new Error(
      'Book Source preview CSP requires control Worker, reconciliation Worker, and B2 origins.',
    );
  }

  const extraOrigins: string[] = [controlOrigin, reconciliationOrigin, b2Origin];
  const sentryOrigin = sentryDsnOrigin(env.VITE_SENTRY_DSN);
  if (sentryOrigin) extraOrigins.push(sentryOrigin);

  for (const key of OPTIONAL_ORIGIN_KEYS) {
    const origin = optionalHttpsOrigin(env[key], key);
    if (origin) extraOrigins.push(origin);
  }

  if (env.VITE_FIREBASE_MEASUREMENT_ID?.trim()) {
    extraOrigins.push(...GA4_ORIGINS);
  }

  const directives: string[] = [...BASE_CONNECT_SRC];
  const seen = new Set<string>(BASE_CONNECT_SRC);
  for (const origin of extraOrigins) {
    if (!seen.has(origin)) {
      seen.add(origin);
      directives.push(origin);
    }
  }
  return directives.join(' ');
};
