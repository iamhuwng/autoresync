import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const minimatch = require('superstatic/node_modules/minimatch');
const { convertConfig } = require('firebase-tools/lib/deploy/hosting/convertConfig');

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const firebaseConfig = JSON.parse(fs.readFileSync(path.join(repoRoot, 'firebase.json'), 'utf8'));
const hostingEntry = (Array.isArray(firebaseConfig.hosting)
  ? firebaseConfig.hosting
  : [firebaseConfig.hosting]).find((entry) => entry?.target === 'kahut1');

function posixSlash(pattern) {
  if (pattern.startsWith('!')) {
    return `!${posixSlash(pattern.slice(1))}`;
  }
  return pattern.startsWith('/') ? pattern : `/${pattern}`;
}

function resolveHeaders(urlPath) {
  const result = {};
  for (const rule of hostingEntry.headers || []) {
    if (minimatch(urlPath, posixSlash(rule.source))) {
      for (const header of rule.headers || []) {
        result[header.key.toLowerCase()] = header.value;
      }
    }
  }
  return result;
}

function resolveRewrite(urlPath) {
  for (const rule of hostingEntry.rewrites || []) {
    if (minimatch(urlPath, posixSlash(rule.source))) {
      return rule.destination ?? null;
    }
  }
  return null;
}

test('firebase.json Hosting config converts cleanly for Firebase Hosting REST API', async () => {
  assert.ok(hostingEntry, 'hosting target kahut1 must exist');
  assert.equal(hostingEntry.public, 'dist');

  const converted = await convertConfig(
    { projectId: 'temp-a1437' },
    { functions: {} },
    { config: { ...hostingEntry, site: 'kahut1' }, version: 'projects/temp-a1437/sites/kahut1/versions/test' },
  );

  assert.equal(converted.rewrites.length, 1);
  assert.equal(converted.rewrites[0].glob, '!/@(assets|fonts)/**');
  assert.equal(converted.rewrites[0].path, '/index.html');
  assert.ok(Array.isArray(converted.headers) && converted.headers.length >= 6);
});

test('firebase.json removes HTTP 200 missing-asset rewrites and excludes /assets/** and /fonts/** from SPA fallback', () => {
  const rewritesJson = JSON.stringify(hostingEntry.rewrites || []);
  assert.doesNotMatch(rewritesJson, /__asset_missing__/u);

  // Missing Vite chunks, test-type SVGs, and fonts must NOT rewrite to /index.html.
  for (const assetPath of [
    '/assets/index-OLD12345.js',
    '/assets/pdf.worker.min-OLD12345.mjs',
    '/assets/TeacherLobbyPage-OLD12345.css',
    '/assets/material-test-types/missing.svg',
    '/fonts/fredoka/missing.woff2',
  ]) {
    assert.equal(resolveRewrite(assetPath), null, `${assetPath} must not rewrite to /index.html`);
  }

  // Real SPA routes still rewrite to /index.html.
  for (const spaRoute of [
    '/',
    '/login',
    '/lobby',
    '/student/home',
    '/teacher/courses/course-1',
    '/assets-overview',
    '/fonts-guide',
  ]) {
    assert.equal(resolveRewrite(spaRoute), '/index.html', `${spaRoute} must rewrite to /index.html`);
  }
});

test('firebase.json enforces tiered Cache-Control without marking unhashed files immutable', () => {
  // Tier 1: HTML & SPA routes revalidate every load.
  for (const htmlPath of ['/', '/index.html', '/lobby', '/student/home']) {
    const headers = resolveHeaders(htmlPath);
    assert.equal(headers['cache-control'], 'no-cache, must-revalidate', `${htmlPath} cache policy`);
  }

  // Tier 2: Flat Vite content-hashed JS/MJS/CSS bundles cache immutably for 1 year.
  for (const jsPath of ['/assets/index-DbsaWopI.js', '/assets/pdf.worker.min-qwK7q_zL.mjs']) {
    const headers = resolveHeaders(jsPath);
    assert.equal(headers['cache-control'], 'public, max-age=31536000, immutable', `${jsPath} cache policy`);
    assert.equal(headers['content-type'], 'application/javascript; charset=utf-8', `${jsPath} content-type`);
  }

  const cssHeaders = resolveHeaders('/assets/TeacherRoleRoutes-CWxT3AEc.css');
  assert.equal(cssHeaders['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(cssHeaders['content-type'], 'text/css; charset=utf-8');

  // Tier 3: Unhashed static assets use 24h + 7d SWR and NEVER immutable.
  for (const staticPath of [
    '/assets/material-test-types/ielts.svg',
    '/assets/material-test-types/thcs.svg',
    '/fonts/fredoka/fredoka-latin.woff2',
    '/fonts/fredoka/fredoka-latin-ext.woff2',
    '/vite.svg',
    '/plant-cell.png',
  ]) {
    const headers = resolveHeaders(staticPath);
    assert.equal(
      headers['cache-control'],
      'public, max-age=86400, stale-while-revalidate=604800',
      `${staticPath} cache policy`,
    );
    assert.doesNotMatch(headers['cache-control'], /immutable/iu, `${staticPath} must not be immutable`);
  }

  // Tier 4: Release manifest and 404.html are strictly no-store.
  const manifestHeaders = resolveHeaders('/.well-known/luyentap-release.json');
  assert.equal(manifestHeaders['cache-control'], 'no-store');

  const notFoundHeaders = resolveHeaders('/404.html');
  assert.equal(notFoundHeaders['cache-control'], 'no-store');
  assert.equal(notFoundHeaders['content-type'], 'text/html; charset=utf-8');

  // 404.html header rule must appear last so it overrides earlier headers on 404 responses.
  const lastHeaderRule = hostingEntry.headers.at(-1);
  assert.equal(lastHeaderRule?.source, '404.html');
});

test('public/ removes obsolete reload scripts and leaked non-prod files while shipping a static 404.html', () => {
  for (const removedPath of [
    'public/__asset_missing__.js',
    'public/__asset_missing__.css',
    'public/__prd0055-task8-local/section-1.wav',
    'public/__prd0055-task8-local/section-2.wav',
    'public/__prd0055-task8-local',
    'public/AUDIO_FILES_NEEDED.md',
  ]) {
    assert.equal(
      fs.existsSync(path.join(repoRoot, removedPath)),
      false,
      `${removedPath} must be removed from public/`,
    );
  }

  const notFoundHtml = fs.readFileSync(path.join(repoRoot, 'public/404.html'), 'utf8');
  assert.match(notFoundHtml, /<!doctype html>/iu);
  assert.match(notFoundHtml, /404/u);
  assert.doesNotMatch(notFoundHtml, /<script\b/iu, '404.html must not auto-redirect or execute scripts');

  // Confirm Task 8 local Playwright spec fulfills both WAV URLs in-memory and does not rely on public/.
  const task8Spec = fs.readFileSync(path.join(repoRoot, 'e2e/prd0055-task8-live-local.spec.ts'), 'utf8');
  assert.match(task8Spec, /context\.route\(['"]\*\*\/__prd0055-task8-local\/section-1\.wav['"]/u);
  assert.match(task8Spec, /context\.route\(['"]\*\*\/__prd0055-task8-local\/section-2\.wav['"]/u);
});
