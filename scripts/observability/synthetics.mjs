#!/usr/bin/env node

/**
 * LuyenTap Phase 3A Executable Synthetic Probes (Checks 1a, 1b, 2, 3)
 *
 * Usage:
 *   node scripts/observability/synthetics.mjs --check 1a|1b|1|2|3 [options]
 *
 * Options:
 *   --check <1a|1b|1|2|3>       Probe check to execute (default: 1)
 *   --origin <url>              Target origin (default: https://kahut1.web.app)
 *   --expected-project <id>     Expected Firebase project in release manifest (default: temp-a1437)
 *   --timeout-ms <ms>           Timeout in milliseconds (default: 5000 for 1a/1b, 15000 for 2, 20000 for 3)
 *   --material-id <id>          Canonical Reading V2 fixture material ID for Check 2/3
 *   --synthetic-uid <uid>       Dedicated synthetic probe student UID for Check 3 cleanup
 *   --database-url <url>        RTDB base URL (default: https://temp-a1437-default-rtdb.firebaseio.com)
 *   --submit-url <url>          Reading V2 submit worker URL
 *   --check-id <id>             Logical check ID written to /reports/synthetic_status/{check2,check3}
 */

import crypto from 'node:crypto';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

export const CANONICAL_PROD_ORIGIN = 'https://kahut1.web.app';
export const DEFAULT_EXPECTED_PROJECT = 'temp-a1437';
export const DEFAULT_DATABASE_URL = 'https://temp-a1437-default-rtdb.firebaseio.com';
export const DEFAULT_READING_V2_SUBMIT_URL = 'https://r2-backup-worker.iamhuwng.workers.dev/api/reading-v2/submit';
export const BLOCKED_ANALYTICS_HOSTS = Object.freeze([
  'googletagmanager.com',
  'google-analytics.com',
  'analytics.google.com',
]);

const SHA1_HEX_RE = /^[0-9a-f]{40}$/u;
const SAFE_SEGMENT_FORBIDDEN_RE = /[\/\\.#$[\]?\s\u0000-\u001f]/u;
const ALLOWED_STATUS_KEYS = new Set(['check2', 'check3']);

function normalizeOrigin(origin) {
  if (typeof origin !== 'string' || !origin.trim()) {
    throw new Error('Origin must be a non-empty URL string.');
  }
  const parsed = new URL(origin.trim());
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported origin protocol "${parsed.protocol}".`);
  }
  return parsed.origin;
}

function normalizeDatabaseUrl(databaseUrl) {
  if (typeof databaseUrl !== 'string' || !databaseUrl.trim()) {
    throw new Error('databaseUrl must be a non-empty HTTPS URL.');
  }
  const parsed = new URL(databaseUrl.trim());
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported databaseUrl protocol "${parsed.protocol}".`);
  }
  return parsed.origin;
}

function assertSafePathSegment(value, fieldName) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Invalid ${fieldName}: expected a non-empty string.`);
  }
  if (value.includes('..') || SAFE_SEGMENT_FORBIDDEN_RE.test(value)) {
    throw new Error(`Invalid ${fieldName}: contains forbidden path characters or whitespace.`);
  }
  return value;
}

function assertNonEmptyToken(accessToken) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) {
    throw new Error('accessToken is required for authenticated RTDB requests.');
  }
  return accessToken.trim();
}

export function decodeFirebaseIdTokenUid(idToken) {
  if (typeof idToken !== 'string' || !idToken.trim()) {
    throw new Error('Invalid Firebase ID token: expected a non-empty JWT string.');
  }
  const parts = idToken.trim().split('.');
  if (parts.length !== 3 || !parts[1]) {
    throw new Error('Invalid Firebase ID token: expected a 3-segment JWT.');
  }
  let payload;
  try {
    const decoded = Buffer.from(parts[1], 'base64url').toString('utf8');
    payload = JSON.parse(decoded);
  } catch {
    throw new Error('Invalid Firebase ID token: payload is not valid base64url JSON.');
  }
  const uid =
    typeof payload?.user_id === 'string' && payload.user_id.trim()
      ? payload.user_id.trim()
      : typeof payload?.sub === 'string' && payload.sub.trim()
        ? payload.sub.trim()
        : null;
  if (!uid) {
    throw new Error('Invalid Firebase ID token: missing user_id/sub claim.');
  }
  return uid;
}

function parseEpochMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

export async function sweepRecentSyntheticOrphans({
  databaseUrl,
  accessToken,
  syntheticUid,
  materialId,
  sinceMs,
  timeoutMs = 10_000,
  fetchImpl = fetch,
} = {}) {
  const safeUid = assertSafePathSegment(syntheticUid, 'syntheticUid');
  const baseUrl = normalizeDatabaseUrl(databaseUrl);
  const token = assertNonEmptyToken(accessToken);
  const cutoffMs = typeof sinceMs === 'number' && Number.isFinite(sinceMs) ? sinceMs - 5_000 : 0;

  const encodedEqualTo = encodeURIComponent(JSON.stringify(safeUid));
  const [resultsRes, attemptsRes] = await Promise.all([
    fetchImpl(`${baseUrl}/test_results.json?orderBy=%22studentId%22&equalTo=${encodedEqualTo}`, {
      method: 'GET',
      redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    }),
    fetchImpl(`${baseUrl}/reading_v2/attempts.json?orderBy=%22studentId%22&equalTo=${encodedEqualTo}`, {
      method: 'GET',
      redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    }),
  ]);

  if (!resultsRes.ok) {
    const detail = await resultsRes.text().catch(() => '');
    throw new Error(`Synthetic orphan sweep failed querying test_results (HTTP ${resultsRes.status}): ${detail.slice(0, 200)}`);
  }
  if (!attemptsRes.ok) {
    const detail = await attemptsRes.text().catch(() => '');
    throw new Error(`Synthetic orphan sweep failed querying reading_v2/attempts (HTTP ${attemptsRes.status}): ${detail.slice(0, 200)}`);
  }

  const [resultsData, attemptsData] = await Promise.all([
    resultsRes.json().catch(() => null),
    attemptsRes.json().catch(() => null),
  ]);

  const sweepPatch = {};
  const sweptResultIds = [];
  const sweptAttemptIds = [];
  const readbackPaths = [];

  if (resultsData && typeof resultsData === 'object') {
    for (const [rid, row] of Object.entries(resultsData)) {
      if (!row || typeof row !== 'object') continue;
      if (row.studentId !== safeUid) continue;
      if (row.sessionCode !== 'reading-v2') continue;
      if (row.visibility?.contextType !== 'solo_practice') continue;
      if (row.visibility?.visibilityOwnerTeacherId !== null && row.visibility?.visibilityOwnerTeacherId !== undefined) {
        continue;
      }
      if (materialId && row.testId && row.testId !== materialId) continue;
      const ts = parseEpochMs(row.submittedAt) ?? parseEpochMs(row.createdAt);
      if (ts !== null && ts < cutoffMs) continue;

      const safeRid = assertSafePathSegment(rid, 'resultId');
      sweptResultIds.push(safeRid);
      sweepPatch[`test_results/${safeRid}`] = null;
      sweepPatch[`reading_v2/results/${safeRid}`] = null;
      sweepPatch[`reading_v2/review_indexes/${safeRid}`] = null;
      sweepPatch[`test_results_by_session/reading-v2/${safeRid}`] = null;
      sweepPatch[`test_results_by_student/${safeUid}/${safeRid}`] = null;
      sweepPatch[`test_results_solo_practice_by_student/${safeUid}/${safeRid}`] = null;
      readbackPaths.push(
        `test_results/${safeRid}.json`,
        `test_results_by_student/${safeUid}/${safeRid}.json`,
        `test_results_by_session/reading-v2/${safeRid}.json`,
      );
    }
  }

  if (attemptsData && typeof attemptsData === 'object') {
    for (const [aid, row] of Object.entries(attemptsData)) {
      if (!row || typeof row !== 'object') continue;
      if (row.studentId !== safeUid) continue;
      if (row.sessionCode) continue;
      if (row.context?.mode !== 'solo-practice') continue;
      if (materialId && row.materialId && row.materialId !== materialId) continue;

      const safeAid = assertSafePathSegment(aid, 'attemptId');
      sweptAttemptIds.push(safeAid);
      sweepPatch[`reading_v2/attempts/${safeAid}`] = null;
      readbackPaths.push(`reading_v2/attempts/${safeAid}.json`);
    }
  }

  const nulledPaths = Object.keys(sweepPatch);
  if (nulledPaths.length > 0) {
    const patchRes = await fetchImpl(`${baseUrl}/.json`, {
      method: 'PATCH',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(sweepPatch),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!patchRes.ok) {
      const detail = await patchRes.text().catch(() => '');
      throw new Error(`Synthetic orphan sweep PATCH failed (HTTP ${patchRes.status}): ${detail.slice(0, 200)}`);
    }

    const remaining = [];
    for (const relPath of readbackPaths) {
      const verifyRes = await fetchImpl(`${baseUrl}/${relPath}`, {
        method: 'GET',
        redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!verifyRes.ok) {
        const detail = await verifyRes.text().catch(() => '');
        throw new Error(`Synthetic orphan sweep readback failed for ${relPath} (HTTP ${verifyRes.status}): ${detail.slice(0, 200)}`);
      }
      const text = await verifyRes.text();
      const parsed = text.trim() ? JSON.parse(text) : null;
      if (parsed !== null) {
        remaining.push(relPath);
      }
    }
    if (remaining.length > 0) {
      throw new Error(`Synthetic orphan sweep failed: records remain at ${remaining.join(', ')}.`);
    }
  }

  return {
    ok: true,
    sweptResultIds,
    sweptAttemptIds,
    nulledPaths,
    orphanCount: 0,
  };
}

export function shouldAbortAnalyticsRequest(url) {
  if (typeof url !== 'string' || !url.trim()) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  return BLOCKED_ANALYTICS_HOSTS.some(
    (blocked) => hostname === blocked || hostname.endsWith(`.${blocked}`),
  );
}

export async function runCheck1a({
  origin = CANONICAL_PROD_ORIGIN,
  timeoutMs = 5000,
  fetchImpl = fetch,
} = {}) {
  const normalizedOrigin = normalizeOrigin(origin);
  const url = `${normalizedOrigin}/`;
  const startedAt = performance.now();

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      headers: { Accept: 'text/html' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.text();
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));

    if (response.status !== 200) {
      return {
        check: 'check1a',
        ok: false,
        status: response.status,
        durationMs,
        url,
        error: `Expected HTTP 200 from ${url}, received ${response.status}.`,
      };
    }

    if (!body.includes('<div id="root">')) {
      return {
        check: 'check1a',
        ok: false,
        status: response.status,
        durationMs,
        url,
        error: 'Response HTML did not contain required <div id="root"> shell marker.',
      };
    }

    return {
      check: 'check1a',
      ok: true,
      status: response.status,
      durationMs,
      url,
    };
  } catch (err) {
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    return {
      check: 'check1a',
      ok: false,
      status: 0,
      durationMs,
      url,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runCheck1b({
  origin = CANONICAL_PROD_ORIGIN,
  expectedProject = DEFAULT_EXPECTED_PROJECT,
  timeoutMs = 5000,
  fetchImpl = fetch,
} = {}) {
  const normalizedOrigin = normalizeOrigin(origin);
  const url = `${normalizedOrigin}/.well-known/luyentap-release.json`;
  const startedAt = performance.now();

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));

    if (response.status !== 200) {
      return {
        check: 'check1b',
        ok: false,
        status: response.status,
        durationMs,
        url,
        error: `Expected HTTP 200 from ${url}, received ${response.status}.`,
      };
    }

    let manifest;
    try {
      manifest = JSON.parse(text);
    } catch {
      return {
        check: 'check1b',
        ok: false,
        status: response.status,
        durationMs,
        url,
        error: 'Release manifest response is not valid JSON.',
      };
    }

    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      return {
        check: 'check1b',
        ok: false,
        status: response.status,
        durationMs,
        url,
        error: 'Release manifest JSON must be an object.',
      };
    }

    if (manifest.schemaVersion !== 1) {
      return {
        check: 'check1b',
        ok: false,
        status: response.status,
        durationMs,
        url,
        error: `Expected manifest schemaVersion === 1, received ${JSON.stringify(manifest.schemaVersion)}.`,
      };
    }

    if (manifest.project !== expectedProject) {
      return {
        check: 'check1b',
        ok: false,
        status: response.status,
        durationMs,
        url,
        error: `Expected manifest project "${expectedProject}", received ${JSON.stringify(manifest.project)}.`,
      };
    }

    if (typeof manifest.revision !== 'string' || !SHA1_HEX_RE.test(manifest.revision)) {
      return {
        check: 'check1b',
        ok: false,
        status: response.status,
        durationMs,
        url,
        error: `Expected 40-hex lowercase revision, received ${JSON.stringify(manifest.revision)}.`,
      };
    }

    return {
      check: 'check1b',
      ok: true,
      status: response.status,
      durationMs,
      url,
      revision: manifest.revision,
    };
  } catch (err) {
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    return {
      check: 'check1b',
      ok: false,
      status: 0,
      durationMs,
      url,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function buildSoloPracticeCleanupPatch({
  resultId,
  attemptId,
  syntheticUid,
  sessionCode,
  contextType,
} = {}) {
  if (contextType !== 'solo_practice') {
    throw new Error(
      `Refusing synthetic cleanup: contextType must be "solo_practice", received ${JSON.stringify(contextType)}.`,
    );
  }
  if (sessionCode !== 'reading-v2') {
    throw new Error(
      `Refusing synthetic cleanup: sessionCode must be "reading-v2", received ${JSON.stringify(sessionCode)}.`,
    );
  }

  const safeResultId = assertSafePathSegment(resultId, 'resultId');
  const safeAttemptId = assertSafePathSegment(attemptId, 'attemptId');
  const safeUid = assertSafePathSegment(syntheticUid, 'syntheticUid');

  return {
    [`test_results/${safeResultId}`]: null,
    [`reading_v2/attempts/${safeAttemptId}`]: null,
    [`reading_v2/results/${safeResultId}`]: null,
    [`reading_v2/review_indexes/${safeResultId}`]: null,
    [`test_results_by_session/reading-v2/${safeResultId}`]: null,
    [`test_results_by_student/${safeUid}/${safeResultId}`]: null,
    [`test_results_solo_practice_by_student/${safeUid}/${safeResultId}`]: null,
  };
}

export async function writeSyntheticStatus({
  databaseUrl,
  accessToken,
  checkKey,
  status,
  checkId,
  checkedAt = Date.now(),
  durationMs,
  requestId,
  cleanupVerified,
  timeoutMs = 10_000,
  fetchImpl = fetch,
} = {}) {
  if (!ALLOWED_STATUS_KEYS.has(checkKey)) {
    throw new Error(
      `Invalid checkKey ${JSON.stringify(checkKey)}: expected strictly "check2" or "check3".`,
    );
  }
  const baseUrl = normalizeDatabaseUrl(databaseUrl);
  const token = assertNonEmptyToken(accessToken);

  if (typeof status !== 'string' || !status.trim()) {
    throw new Error('status must be a non-empty string.');
  }
  if (typeof checkedAt !== 'number' || !Number.isFinite(checkedAt)) {
    throw new Error('checkedAt must be a finite epoch millisecond number.');
  }

  const payload = {
    checkedAt,
    status,
    checkId: typeof checkId === 'string' && checkId.trim() ? checkId.trim() : checkKey,
    durationMs: typeof durationMs === 'number' && Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0,
    requestId: typeof requestId === 'string' && requestId.trim() ? requestId.trim() : crypto.randomUUID(),
    ...(cleanupVerified !== undefined ? { cleanupVerified: Boolean(cleanupVerified) } : {}),
  };

  const targetUrl = `${baseUrl}/reports/synthetic_status/${checkKey}.json`;
  const response = await fetchImpl(targetUrl, {
    method: 'PUT',
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      `Failed to write /reports/synthetic_status/${checkKey} (HTTP ${response.status}): ${detail.slice(0, 200)}`,
    );
  }

  return {
    ok: true,
    path: `/reports/synthetic_status/${checkKey}`,
    payload,
  };
}

export async function executeSoloPracticeCleanupAndVerify({
  databaseUrl,
  accessToken,
  resultId,
  attemptId,
  syntheticUid,
  sessionCode,
  contextType,
  timeoutMs = 10_000,
  fetchImpl = fetch,
} = {}) {
  const patch = buildSoloPracticeCleanupPatch({
    resultId,
    attemptId,
    syntheticUid,
    sessionCode,
    contextType,
  });
  const baseUrl = normalizeDatabaseUrl(databaseUrl);
  const token = assertNonEmptyToken(accessToken);

  const patchResponse = await fetchImpl(`${baseUrl}/.json`, {
    method: 'PATCH',
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(patch),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!patchResponse.ok) {
    const detail = await patchResponse.text().catch(() => '');
    throw new Error(
      `Synthetic 7-path cleanup PATCH failed (HTTP ${patchResponse.status}): ${detail.slice(0, 200)}`,
    );
  }

  const readbackPaths = [
    `test_results_by_student/${syntheticUid}/${resultId}.json`,
    `test_results_by_session/reading-v2/${resultId}.json`,
    `reading_v2/attempts/${attemptId}.json`,
  ];

  const orphanedPaths = [];
  for (const relPath of readbackPaths) {
    const readResponse = await fetchImpl(`${baseUrl}/${relPath}`, {
      method: 'GET',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!readResponse.ok) {
      const detail = await readResponse.text().catch(() => '');
      throw new Error(
        `Synthetic cleanup readback failed for ${relPath} (HTTP ${readResponse.status}): ${detail.slice(0, 200)}`,
      );
    }

    const bodyText = await readResponse.text();
    const parsed = bodyText.trim() ? JSON.parse(bodyText) : null;
    if (parsed !== null) {
      orphanedPaths.push(relPath);
    }
  }

  if (orphanedPaths.length > 0) {
    throw new Error(
      `Synthetic cleanup verification failed: orphaned records remain at ${orphanedPaths.join(', ')}.`,
    );
  }

  return {
    ok: true,
    nulledPaths: Object.keys(patch),
    verifiedNullPaths: readbackPaths,
    orphanCount: 0,
  };
}

async function loadPlaywright(playwrightImpl) {
  if (playwrightImpl) {
    return playwrightImpl;
  }
  try {
    return await import('playwright');
  } catch {
    return await import('@playwright/test');
  }
}

async function installAnalyticsAbortRoute(page) {
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (shouldAbortAnalyticsRequest(url)) {
      await route.abort();
      return;
    }
    await route.continue();
  });
}

async function signInSyntheticStudent(page, { origin, email, password, timeoutMs }) {
  await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  await page.locator('#login-identifier').waitFor({ state: 'visible', timeout: timeoutMs });
  await page.locator('#login-identifier').fill(email);
  await page.locator('#login-password').fill(password);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: timeoutMs }),
    page.locator('form button[type="submit"]').first().click(),
  ]);
}

async function waitForPracticeInteractiveRender(page, { origin, materialId, timeoutMs }) {
  const targetUrl = `${origin}/student/practice/${encodeURIComponent(materialId)}`;
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  await page.waitForFunction(
    () => {
      const root = document.getElementById('root');
      if (!root) return false;
      const onLogin = window.location.pathname.startsWith('/login');
      if (onLogin) return false;
      const interactive = root.querySelector('button, input, textarea, [role="radio"], [role="textbox"]');
      const textLen = (root.textContent || '').trim().length;
      return Boolean(interactive) && textLen > 20;
    },
    undefined,
    { timeout: timeoutMs },
  );
  return targetUrl;
}

export async function runCheck2({
  origin = CANONICAL_PROD_ORIGIN,
  email,
  password,
  materialId,
  timeoutMs = 15_000,
  databaseUrl,
  accessToken,
  checkId = 'check2',
  requestId = `synth-check2-${crypto.randomUUID()}`,
  fetchImpl = fetch,
  playwrightImpl,
} = {}) {
  const normalizedOrigin = normalizeOrigin(origin);
  if (!email || !password || !materialId) {
    throw new Error(
      'Check 2 requires synthetic student credentials and fixture config (SYNTHETIC_STUDENT_EMAIL, SYNTHETIC_STUDENT_PASSWORD, SYNTHETIC_MATERIAL_ID).',
    );
  }

  const startedAt = performance.now();
  const pw = await loadPlaywright(playwrightImpl);
  const browser = await pw.chromium.launch({ headless: true });

  let ok = false;
  let errorMessage;
  let targetUrl = `${normalizedOrigin}/student/practice/${encodeURIComponent(materialId)}`;

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await installAnalyticsAbortRoute(page);

    await signInSyntheticStudent(page, {
      origin: normalizedOrigin,
      email,
      password,
      timeoutMs,
    });
    targetUrl = await waitForPracticeInteractiveRender(page, {
      origin: normalizedOrigin,
      materialId,
      timeoutMs,
    });
    ok = true;
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : String(err);
  } finally {
    await browser.close().catch(() => {});
  }

  const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
  let statusWritten = false;
  if (databaseUrl && accessToken) {
    await writeSyntheticStatus({
      databaseUrl,
      accessToken,
      checkKey: 'check2',
      status: ok ? 'passing' : 'failing',
      checkId,
      checkedAt: Date.now(),
      durationMs,
      requestId,
      fetchImpl,
    });
    statusWritten = true;
  }

  return {
    check: 'check2',
    ok,
    durationMs,
    requestId,
    url: targetUrl,
    statusWritten,
    ...(errorMessage ? { error: errorMessage } : {}),
  };
}

async function extractFirebaseIdTokenFromPage(page) {
  return page.evaluate(async () => {
    const readFromIndexedDb = () =>
      new Promise((resolve) => {
        if (!window.indexedDB) {
          resolve(null);
          return;
        }
        const openReq = window.indexedDB.open('firebaseLocalStorageDb');
        openReq.onerror = () => resolve(null);
        openReq.onsuccess = () => {
          try {
            const db = openReq.result;
            if (!db.objectStoreNames.contains('firebaseLocalStorage')) {
              db.close();
              resolve(null);
              return;
            }
            const tx = db.transaction('firebaseLocalStorage', 'readonly');
            const store = tx.objectStore('firebaseLocalStorage');
            const getAllReq = store.getAll();
            getAllReq.onerror = () => {
              db.close();
              resolve(null);
            };
            getAllReq.onsuccess = () => {
              const rows = Array.isArray(getAllReq.result) ? getAllReq.result : [];
              db.close();
              for (const row of rows) {
                const token = row?.value?.stsTokenManager?.accessToken;
                if (typeof token === 'string' && token.length > 20) {
                  resolve(token);
                  return;
                }
              }
              resolve(null);
            };
          } catch {
            resolve(null);
          }
        };
      });

    return readFromIndexedDb();
  });
}

export async function runCheck3({
  origin = CANONICAL_PROD_ORIGIN,
  email,
  password,
  materialId,
  syntheticUid,
  projectionId,
  sourceSnapshotVersionId,
  submitUrl = DEFAULT_READING_V2_SUBMIT_URL,
  timeoutMs = 20_000,
  databaseUrl,
  accessToken,
  checkId = 'check3',
  requestId = `synth-check3-${crypto.randomUUID()}`,
  fetchImpl = fetch,
  playwrightImpl,
} = {}) {
  const normalizedOrigin = normalizeOrigin(origin);
  if (!email || !password || !materialId || !syntheticUid) {
    throw new Error(
      'Check 3 requires synthetic student credentials and fixture config (SYNTHETIC_STUDENT_EMAIL, SYNTHETIC_STUDENT_PASSWORD, SYNTHETIC_MATERIAL_ID, SYNTHETIC_PROBE_UID).',
    );
  }
  if (!databaseUrl || !accessToken) {
    throw new Error(
      'Check 3 requires authenticated RTDB cleanup access (databaseUrl and GOOGLE_OAUTH_ACCESS_TOKEN) so synthetic solo_practice records are never orphaned.',
    );
  }

  assertSafePathSegment(syntheticUid, 'syntheticUid');
  const normalizedDbUrl = normalizeDatabaseUrl(databaseUrl);
  const adminToken = assertNonEmptyToken(accessToken);

  const startedAt = performance.now();
  const pw = await loadPlaywright(playwrightImpl);
  const browser = await pw.chromium.launch({ headless: true });

  let ok = false;
  let cleanupVerified = false;
  let errorMessage;
  let resultId = null;
  let attemptId = null;
  let submitAttempted = false;
  let submitStartedAtMs = 0;

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await installAnalyticsAbortRoute(page);

    await signInSyntheticStudent(page, {
      origin: normalizedOrigin,
      email,
      password,
      timeoutMs,
    });
    await waitForPracticeInteractiveRender(page, {
      origin: normalizedOrigin,
      materialId,
      timeoutMs,
    });

    const studentIdToken = await extractFirebaseIdTokenFromPage(page);
    if (!studentIdToken) {
      throw new Error('Could not obtain synthetic student Firebase ID token from authenticated browser session.');
    }
    const tokenUid = decodeFirebaseIdTokenUid(studentIdToken);
    if (tokenUid !== syntheticUid) {
      throw new Error(
        `Synthetic probe UID mismatch: authenticated token UID "${tokenUid}" does not match configured syntheticUid "${syntheticUid}".`,
      );
    }

    let resolvedProjectionId = projectionId;
    let resolvedSnapshotVersionId = sourceSnapshotVersionId;
    if (!resolvedProjectionId || !resolvedSnapshotVersionId) {
      const matRes = await fetchImpl(
        `${normalizedDbUrl}/reading_v2/material_metadata/${encodeURIComponent(materialId)}.json`,
        {
          method: 'GET',
          redirect: 'error',
          headers: { Authorization: `Bearer ${adminToken}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (matRes.ok) {
        const matData = await matRes.json().catch(() => null);
        resolvedSnapshotVersionId =
          resolvedSnapshotVersionId ||
          matData?.publishedSnapshotVersionId ||
          matData?.currentVersionId ||
          matData?.currentSnapshotVersionId ||
          matData?.latestSnapshotVersionId;
        resolvedProjectionId =
          resolvedProjectionId ||
          (resolvedSnapshotVersionId ? `student-safe:${materialId}:${resolvedSnapshotVersionId}` : undefined);
      }
    }

    if (!resolvedProjectionId || !resolvedSnapshotVersionId) {
      throw new Error(
        'Check 3 requires Reading V2 projectionId and sourceSnapshotVersionId (set SYNTHETIC_PROJECTION_ID / SYNTHETIC_SNAPSHOT_VERSION_ID or ensure reading_v2/material_metadata/{materialId} has currentVersionId/publishedSnapshotVersionId).',
      );
    }

    submitAttempted = true;
    submitStartedAtMs = Date.now();
    const submitResponse = await fetchImpl(submitUrl, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${studentIdToken}`,
        'Content-Type': 'application/json',
        Origin: normalizedOrigin,
        'X-Request-Id': requestId,
      },
      body: JSON.stringify({
        deliveryEngine: 'reading-v2',
        projectionId: resolvedProjectionId,
        sourceSnapshotVersionId: resolvedSnapshotVersionId,
        materialId,
        answers: [],
        context: {
          surface: 'solo-practice',
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const submitBody = await submitResponse.json().catch(() => null);
    if (!submitResponse.ok) {
      throw new Error(
        `Reading V2 submit failed (HTTP ${submitResponse.status}): ${JSON.stringify(submitBody).slice(0, 200)}`,
      );
    }

    resultId = submitBody?.resultId ?? null;
    attemptId = submitBody?.attemptId ?? null;
    if (!resultId || !attemptId) {
      throw new Error('Reading V2 submit response missing resultId or attemptId.');
    }

    const readbackRes = await fetchImpl(
      `${normalizedDbUrl}/test_results_by_student/${encodeURIComponent(syntheticUid)}/${encodeURIComponent(resultId)}.json`,
      {
        method: 'GET',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    const readbackData = readbackRes.ok ? await readbackRes.json().catch(() => null) : null;
    if (!readbackRes.ok || readbackData === null) {
      throw new Error(`Reading V2 submit readback missing for resultId=${resultId}.`);
    }

    ok = true;
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : String(err);
  } finally {
    await browser.close().catch(() => {});

    if (resultId && attemptId) {
      try {
        await executeSoloPracticeCleanupAndVerify({
          databaseUrl: normalizedDbUrl,
          accessToken: adminToken,
          resultId,
          attemptId,
          syntheticUid,
          sessionCode: 'reading-v2',
          contextType: 'solo_practice',
          fetchImpl,
        });
        cleanupVerified = true;
      } catch (cleanupErr) {
        ok = false;
        cleanupVerified = false;
        const cleanupMsg = cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr);
        errorMessage = errorMessage ? `${errorMessage}; cleanup error: ${cleanupMsg}` : cleanupMsg;
      }
    } else if (submitAttempted) {
      try {
        await sweepRecentSyntheticOrphans({
          databaseUrl: normalizedDbUrl,
          accessToken: adminToken,
          syntheticUid,
          materialId,
          sinceMs: submitStartedAtMs,
          timeoutMs,
          fetchImpl,
        });
        cleanupVerified = true;
      } catch (sweepErr) {
        ok = false;
        cleanupVerified = false;
        const sweepMsg = sweepErr instanceof Error ? sweepErr.message : String(sweepErr);
        errorMessage = errorMessage ? `${errorMessage}; orphan sweep error: ${sweepMsg}` : sweepMsg;
      }
    }
  }

  const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
  await writeSyntheticStatus({
    databaseUrl: normalizedDbUrl,
    accessToken: adminToken,
    checkKey: 'check3',
    status: ok && cleanupVerified ? 'passing' : 'failing',
    checkId,
    checkedAt: Date.now(),
    durationMs,
    requestId,
    cleanupVerified,
    fetchImpl,
  });

  return {
    check: 'check3',
    ok: ok && cleanupVerified,
    durationMs,
    requestId,
    cleanupVerified,
    statusWritten: true,
    ...(errorMessage ? { error: errorMessage } : {}),
  };
}

export function parseSyntheticsArgs(argv = []) {
  const opts = {
    check: '1',
    origin: CANONICAL_PROD_ORIGIN,
    expectedProject: DEFAULT_EXPECTED_PROJECT,
    timeoutMs: undefined,
    materialId: undefined,
    syntheticUid: undefined,
    databaseUrl: undefined,
    submitUrl: undefined,
    checkId: undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check' && argv[i + 1]) {
      opts.check = argv[++i];
    } else if (arg === '--origin' && argv[i + 1]) {
      opts.origin = argv[++i];
    } else if (arg === '--expected-project' && argv[i + 1]) {
      opts.expectedProject = argv[++i];
    } else if (arg === '--timeout-ms' && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error('--timeout-ms must be a positive number.');
      }
      opts.timeoutMs = parsed;
    } else if (arg === '--material-id' && argv[i + 1]) {
      opts.materialId = argv[++i];
    } else if (arg === '--synthetic-uid' && argv[i + 1]) {
      opts.syntheticUid = argv[++i];
    } else if (arg === '--database-url' && argv[i + 1]) {
      opts.databaseUrl = argv[++i];
    } else if (arg === '--submit-url' && argv[i + 1]) {
      opts.submitUrl = argv[++i];
    } else if (arg === '--check-id' && argv[i + 1]) {
      opts.checkId = argv[++i];
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  if (!['1a', '1b', '1', '2', '3'].includes(opts.check)) {
    throw new Error(`Unsupported --check "${opts.check}". Expected one of: 1a, 1b, 1, 2, 3.`);
  }

  return opts;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const opts = parseSyntheticsArgs(argv);
  let result;

  if (opts.check === '1a') {
    result = await runCheck1a({
      origin: opts.origin,
      timeoutMs: opts.timeoutMs ?? 5000,
    });
  } else if (opts.check === '1b') {
    result = await runCheck1b({
      origin: opts.origin,
      expectedProject: opts.expectedProject,
      timeoutMs: opts.timeoutMs ?? 5000,
    });
  } else if (opts.check === '1') {
    const [check1a, check1b] = await Promise.all([
      runCheck1a({ origin: opts.origin, timeoutMs: opts.timeoutMs ?? 5000 }),
      runCheck1b({
        origin: opts.origin,
        expectedProject: opts.expectedProject,
        timeoutMs: opts.timeoutMs ?? 5000,
      }),
    ]);
    result = {
      check: 'check1',
      ok: check1a.ok && check1b.ok,
      origin: normalizeOrigin(opts.origin),
      checks: [check1a, check1b],
    };
  } else if (opts.check === '2') {
    result = await runCheck2({
      origin: opts.origin,
      email: env.SYNTHETIC_STUDENT_EMAIL,
      password: env.SYNTHETIC_STUDENT_PASSWORD,
      materialId: opts.materialId ?? env.SYNTHETIC_MATERIAL_ID,
      timeoutMs: opts.timeoutMs ?? 15_000,
      databaseUrl: opts.databaseUrl ?? env.FIREBASE_DATABASE_URL ?? DEFAULT_DATABASE_URL,
      accessToken: env.GOOGLE_OAUTH_ACCESS_TOKEN,
      checkId: opts.checkId ?? env.SYNTHETIC_CHECK2_ID ?? 'check2',
    });
  } else {
    result = await runCheck3({
      origin: opts.origin,
      email: env.SYNTHETIC_STUDENT_EMAIL,
      password: env.SYNTHETIC_STUDENT_PASSWORD,
      materialId: opts.materialId ?? env.SYNTHETIC_MATERIAL_ID,
      syntheticUid: opts.syntheticUid ?? env.SYNTHETIC_PROBE_UID,
      projectionId: env.SYNTHETIC_PROJECTION_ID,
      sourceSnapshotVersionId: env.SYNTHETIC_SNAPSHOT_VERSION_ID,
      submitUrl: opts.submitUrl ?? env.READING_V2_SUBMIT_URL ?? DEFAULT_READING_V2_SUBMIT_URL,
      timeoutMs: opts.timeoutMs ?? 20_000,
      databaseUrl: opts.databaseUrl ?? env.FIREBASE_DATABASE_URL ?? DEFAULT_DATABASE_URL,
      accessToken: env.GOOGLE_OAUTH_ACCESS_TOKEN,
      checkId: opts.checkId ?? env.SYNTHETIC_CHECK3_ID ?? 'check3',
    });
  }

  console.log(JSON.stringify(result, null, 2));
  return result;
}

const isCliEntry =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isCliEntry) {
  main()
    .then((result) => {
      process.exitCode = result.ok ? 0 : 1;
    })
    .catch((err) => {
      console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
      process.exitCode = 1;
    });
}
