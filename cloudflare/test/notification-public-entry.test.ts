import { describe, expect, it, vi } from 'vitest';
import activeBundleSource from '../notification-release/notification-command-active.mjs?raw';
import entryBundleSource from '../notification-release/notification-command-entry.js?raw';
import worker from '../notification-command-worker.js';
import activeWorker from '../notification-release/notification-command-entry.js';

describe('qualified notification public entry', () => {
  it('forwards guarded migrated routes to the fixed bridge', async () => {
    const stub = { fetch: vi.fn(async () => Response.json({ status: 'created' })) };
    const env = { NOTIFICATION_BRIDGE_OBJECT: { idFromName: vi.fn(() => 'fixed-id'), get: vi.fn(() => stub) } };
    for (const path of ['/events', '/homework-result-authority', '/course-enrollment-approval']) {
      const request = new Request(`https://worker.test${path}`, { method: 'POST', headers: {
        Authorization: 'Bearer token', 'Content-Type': 'application/json',
      }, body: '{}' });
      expect((await (await worker.fetch(request, env)).json()).status).toBe('created');
      expect(env.NOTIFICATION_BRIDGE_OBJECT.idFromName).toHaveBeenLastCalledWith('firestore-bridge');
      expect(stub.fetch).toHaveBeenLastCalledWith(request);
    }
  });

  it('rejects invalid requests before using the bridge and serves preflight', async () => {
    const get = vi.fn();
    const env = { NOTIFICATION_BRIDGE_OBJECT: { idFromName: vi.fn(), get } };
    for (const [suffix, headers, expected] of [
      ['?extra=1', {}, 404],
      ['', { Origin: 'https://untrusted.test' }, 403],
      ['', {}, 401],
      ['', { Authorization: 'Bearer token' }, 400],
      ['', { Authorization: 'Bearer token', 'Content-Type': 'application/json', 'Content-Length': '513' }, 413],
    ] as const) {
      expect((await worker.fetch(new Request(`https://worker.test/events${suffix}`, {
        method: 'POST', headers, body: '{}',
      }), env)).status).toBe(expected);
    }
    const preflight = await worker.fetch(new Request('https://worker.test/events', {
      method: 'OPTIONS', headers: { Origin: 'http://localhost:5173' },
    }), env);
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(get).not.toHaveBeenCalled();
  });

  it('delegates existing excluded routes unchanged and retires ordinary endpoints, session-notifications, manual-grade-sessions, and cron', async () => {
    const fetch = vi.spyOn(activeWorker, 'fetch');
    for (const path of ['/book-notifications/commands', '/writing-notifications/actions']) {
      const request = new Request(`https://worker.test${path}`, { method: 'POST' });
      const env = { NOTIFICATION_RETRY_BATCH: 'class-homework' };
      const response = await worker.fetch(request, env);
      expect(fetch).toHaveBeenLastCalledWith(request, env);
      expect(response.status).toBe(path === '/book-notifications/commands' ? 401 : 503);
    }
    for (const path of ['/session-notifications/action', '/grading-notifications/manual', '/class-notifications/actions', '/deadline-notifications/actions', '/notifications/committed', '/writing-product']) {
      expect((await worker.fetch(new Request(`https://worker.test${path}`, { method: 'POST' }), {})).status).toBe(404);
    }
    expect(worker).not.toHaveProperty('scheduled');
    fetch.mockRestore();
  });

  it('allows https://hocthem.net CORS preflight across all active notification routes and rejects untrusted origins', async () => {
    const activePaths = [
      '/book-notifications/commands',
      '/writing-notifications/actions',
    ];
    for (const path of activePaths) {
      const allowed = await activeWorker.fetch(new Request(`https://worker.test${path}`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://hocthem.net',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type',
        },
      }), {});
      expect(allowed.status, `${path} should allow https://hocthem.net`).toBe(204);
      expect(allowed.headers.get('Access-Control-Allow-Origin'), `${path} ACAO`).toBe('https://hocthem.net');

      const denied = await activeWorker.fetch(new Request(`https://worker.test${path}`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://untrusted.test' },
      }), {});
      expect(denied.status, `${path} should deny untrusted origin`).toBe(403);
    }

    for (const path of ['/events', '/homework-result-authority', '/course-enrollment-approval']) {
      const allowed = await worker.fetch(new Request(`https://worker.test${path}`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://hocthem.net',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type',
        },
      }), { NOTIFICATION_BRIDGE_OBJECT: { idFromName: vi.fn(), get: vi.fn() } });
      expect(allowed.status, `${path} should allow https://hocthem.net`).toBe(204);
      expect(allowed.headers.get('Access-Control-Allow-Origin'), `${path} ACAO`).toBe('https://hocthem.net');
    }
  });

  it('contains zero retired Quiz or Live Session route or RTDB tokens in checked-in notification release bundles', () => {
    const forbiddenTokens = [
      'TEACHER_LOBBY',
      'TEACHER_QUIZ',
      'STUDENT_QUIZ',
      'ADMIN_SESSIONS',
      'TEACHER_TEST_MONITOR',
      'TEACHER_TEST_RESULTS',
      'STUDENT_TEST_RESULTS',
      'STUDENT_TEST',
      'STUDENT_WAITING',
      '/teacher-quiz',
      '/student-quiz',
      '/teacher-lobby',
      '/student-test',
      '/student-wait',
      '/admin/sessions',
      'game_sessions',
      'session_notification_intents',
      '/session-notifications',
      '/grading-notifications',
    ];
    for (const [label, source] of [
      ['notification-command-active.mjs', activeBundleSource],
      ['notification-command-entry.js', entryBundleSource],
    ] as const) {
      for (const token of forbiddenTokens) {
        expect(source.includes(token), `Retired token "${token}" found in ${label}`).toBe(false);
      }
    }
  });
});
