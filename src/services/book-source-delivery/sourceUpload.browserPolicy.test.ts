import { describe, expect, it } from 'vitest';
import {
  createBookSourcePreviewCsp,
  type BookSourceBrowserPolicyEnv,
} from './sourceUpload.browserPolicy';

const requiredBookSourceEnv: BookSourceBrowserPolicyEnv = {
  VITE_BOOK_SOURCE_CONTROL_WORKER_URL: 'https://book-control.example.workers.dev',
  VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL: 'https://book-reconcile.example.workers.dev',
  VITE_BOOK_SOURCE_B2_UPLOAD_ORIGIN: 'https://upload.example.oraclecloud.com',
};

describe('createBookSourcePreviewCsp', () => {
  it('returns undefined when none of the three required Book Source origins are configured', () => {
    expect(createBookSourcePreviewCsp({})).toBeUndefined();
    expect(
      createBookSourcePreviewCsp({
        VITE_SENTRY_DSN: 'https://public-key@o450.ingest.us.sentry.io/450123',
        VITE_FIREBASE_MEASUREMENT_ID: 'G-TEST1234',
      }),
    ).toBeUndefined();
  });

  it('throws when the three required Book Source origins are only partially configured', () => {
    expect(() =>
      createBookSourcePreviewCsp({
        VITE_BOOK_SOURCE_CONTROL_WORKER_URL: requiredBookSourceEnv.VITE_BOOK_SOURCE_CONTROL_WORKER_URL,
      }),
    ).toThrow(
      'Book Source preview CSP requires control Worker, reconciliation Worker, and B2 origins.',
    );

    expect(() =>
      createBookSourcePreviewCsp({
        VITE_BOOK_SOURCE_CONTROL_WORKER_URL: requiredBookSourceEnv.VITE_BOOK_SOURCE_CONTROL_WORKER_URL,
        VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL:
          requiredBookSourceEnv.VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL,
      }),
    ).toThrow(
      'Book Source preview CSP requires control Worker, reconciliation Worker, and B2 origins.',
    );
  });

  it('strips public key credentials and project path from VITE_SENTRY_DSN to emit only its exact origin', () => {
    const csp = createBookSourcePreviewCsp({
      ...requiredBookSourceEnv,
      VITE_SENTRY_DSN: 'https://abcdef123456@o450999.ingest.us.sentry.io/450888',
    });

    expect(csp).toBeDefined();
    const tokens = csp!.split(' ');
    expect(tokens).toContain('https://o450999.ingest.us.sentry.io');
    expect(csp).not.toContain('abcdef123456');
    expect(csp).not.toContain('/450888');
  });

  it('appends configured Worker and media origins while normalizing trailing slashes', () => {
    const csp = createBookSourcePreviewCsp({
      ...requiredBookSourceEnv,
      VITE_STUDENT_AGENDA_WORKER_URL: 'https://agenda.example.workers.dev/',
      VITE_TEACHER_SCHEDULE_WORKER_URL: 'https://schedule.example.workers.dev',
      VITE_THCS_GEMMA_WORKER_URL: 'https://gemma.example.workers.dev/',
      VITE_R2_PUBLIC_ORIGIN: 'https://media.example.r2.dev/',
      VITE_BACKUP_WORKER_URL: 'https://backup.example.workers.dev',
    });

    const tokens = csp!.split(' ');
    expect(tokens).toEqual([
      'connect-src',
      "'self'",
      'https://*.googleapis.com',
      'https://*.firebaseio.com',
      'wss://*.firebaseio.com',
      'https://*.firebasedatabase.app',
      'wss://*.firebasedatabase.app',
      'https://*.firebaseapp.com',
      'https://*.google.com',
      'https://*.gstatic.com',
      'https://book-control.example.workers.dev',
      'https://book-reconcile.example.workers.dev',
      'https://upload.example.oraclecloud.com',
      'https://agenda.example.workers.dev',
      'https://schedule.example.workers.dev',
      'https://gemma.example.workers.dev',
      'https://media.example.r2.dev',
      'https://backup.example.workers.dev',
    ]);
  });

  it('conditionally appends exact GA4 origins only when VITE_FIREBASE_MEASUREMENT_ID is non-empty', () => {
    const withoutGa4 = createBookSourcePreviewCsp({
      ...requiredBookSourceEnv,
      VITE_FIREBASE_MEASUREMENT_ID: '   ',
    });
    expect(withoutGa4).not.toContain('google-analytics.com');
    expect(withoutGa4).not.toContain('googletagmanager.com');

    const withGa4 = createBookSourcePreviewCsp({
      ...requiredBookSourceEnv,
      VITE_FIREBASE_MEASUREMENT_ID: 'G-ABCDEF1234',
    });
    const tokens = withGa4!.split(' ');
    expect(tokens.slice(-5)).toEqual([
      'https://www.google-analytics.com',
      'https://region1.google-analytics.com',
      'https://analytics.google.com',
      'https://region1.analytics.google.com',
      'https://www.googletagmanager.com',
    ]);
  });

  it('deduplicates repeated origins while preserving first-seen order', () => {
    const sharedWorker = 'https://shared-signer.example.workers.dev';
    const csp = createBookSourcePreviewCsp({
      VITE_BOOK_SOURCE_CONTROL_WORKER_URL: sharedWorker,
      VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL: `${sharedWorker}/`,
      VITE_BOOK_SOURCE_B2_UPLOAD_ORIGIN: 'https://upload.example.oraclecloud.com',
      VITE_STUDENT_AGENDA_WORKER_URL: sharedWorker,
      VITE_BACKUP_WORKER_URL: 'https://backup.example.workers.dev',
      VITE_R2_PUBLIC_ORIGIN: 'https://upload.example.oraclecloud.com/',
    });

    const tokens = csp!.split(' ');
    expect(tokens.filter((token) => token === sharedWorker)).toHaveLength(1);
    expect(tokens.filter((token) => token === 'https://upload.example.oraclecloud.com')).toHaveLength(1);
    expect(tokens.indexOf(sharedWorker)).toBeLessThan(
      tokens.indexOf('https://upload.example.oraclecloud.com'),
    );
    expect(tokens.indexOf('https://upload.example.oraclecloud.com')).toBeLessThan(
      tokens.indexOf('https://backup.example.workers.dev'),
    );
  });

  it('rejects non-HTTPS, wildcard, malformed, or query/credential-bearing Worker, media, and Sentry DSN values while reducing valid path-bearing optional Worker URLs to exact origins', () => {
    const withBasePath = createBookSourcePreviewCsp({
      ...requiredBookSourceEnv,
      VITE_TEACHER_SCHEDULE_WORKER_URL: 'https://schedule.example.workers.dev/api/v1',
    });
    expect(withBasePath!.split(' ')).toContain('https://schedule.example.workers.dev');
    expect(withBasePath).not.toContain('/api/v1');

    for (const badDsn of [
      'http://key@o450.ingest.us.sentry.io/123',
      'https://key@*.ingest.sentry.io/123',
      'https://key@%2a.ingest.sentry.io/123',
      'not-a-url',
    ]) {
      expect(() =>
        createBookSourcePreviewCsp({
          ...requiredBookSourceEnv,
          VITE_SENTRY_DSN: badDsn,
        }),
      ).toThrow(/VITE_SENTRY_DSN/u);
    }

    for (const [key, value] of [
      ['VITE_STUDENT_AGENDA_WORKER_URL', 'http://agenda.example.workers.dev'],
      ['VITE_TEACHER_SCHEDULE_WORKER_URL', 'https://user:pass@schedule.example.workers.dev'],
      ['VITE_THCS_GEMMA_WORKER_URL', 'https://gemma.example.workers.dev?x=1'],
      ['VITE_R2_PUBLIC_ORIGIN', 'https://*.r2.dev'],
      ['VITE_BACKUP_WORKER_URL', 'https://backup.example.workers.dev#frag'],
    ] as const) {
      expect(() =>
        createBookSourcePreviewCsp({
          ...requiredBookSourceEnv,
          [key]: value,
        }),
      ).toThrow(new RegExp(`${key} must be a valid HTTPS URL`, 'u'));
    }
  });
});
