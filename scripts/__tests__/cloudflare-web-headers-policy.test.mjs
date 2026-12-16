import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertHostingArtifact,
  parseJsonc,
  validateCloudflareWebConfig,
  validateCloudflareWebStagingConfig,
  writeHostingManifest,
} from '../release-evidence.mjs';

const require = createRequire(import.meta.url);
const { convertConfig } = require('firebase-tools/lib/deploy/hosting/convertConfig');
const superstaticRedirects = require('superstatic/lib/middleware/redirects')();

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

/**
 * Parses Cloudflare `_headers` into ordered rules and evaluates them with the
 * exact `attachCustomHeaders` semantics from Cloudflare's workers-shared asset-worker:
 * - Rules apply top-to-bottom.
 * - `*` splat matches across `/` recursively.
 * - `! Header` deletes the header before applying new assignments in that block.
 * - Assigning a header already set by an earlier matching rule WITHOUT `! Header`
 *   appends a duplicate comma-joined value (which we detect and forbid).
 */
function parseCloudflareHeadersFile(source) {
  const rules = [];
  let current = null;
  for (const rawLine of source.split(/\r?\n/u)) {
    const line = rawLine.trimEnd();
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!/^\s/u.test(line)) {
      current = { pattern: line.trim(), unset: [], set: [] };
      rules.push(current);
      continue;
    }
    assert.ok(current, `Indented header directive without path rule: ${line}`);
    const directive = line.trim();
    if (directive.startsWith('!')) {
      const name = directive.slice(1).trim();
      assert.ok(name, `Empty header detach directive: ${line}`);
      current.unset.push(name);
    } else {
      const colon = directive.indexOf(':');
      assert.ok(colon > 0, `Invalid header line: ${line}`);
      current.set.push([directive.slice(0, colon).trim(), directive.slice(colon + 1).trim()]);
    }
  }
  return rules;
}

function compileCloudflareRuleRegex(pattern) {
  const escaped = pattern
    .split('*')
    .map(part => part.replace(/[/\\^$*+?.()|[\]{}]/gu, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}$`, 'u');
}

function evaluateCloudflareHeaders(rules, pathname) {
  const headers = new Headers();
  const seenKeys = new Set();
  const duplicateAppends = [];

  for (const rule of rules) {
    if (!compileCloudflareRuleRegex(rule.pattern).test(pathname)) continue;
    const detachedInBlock = new Set();
    for (const key of rule.unset) {
      headers.delete(key);
      detachedInBlock.add(key.toLowerCase());
    }
    for (const [key, value] of rule.set) {
      const lower = key.toLowerCase();
      if (seenKeys.has(lower)) {
        if (!detachedInBlock.has(lower)) {
          duplicateAppends.push({ pattern: rule.pattern, key, existing: headers.get(key), appended: value });
        }
        headers.append(key, value);
      } else {
        headers.set(key, value);
        seenKeys.add(lower);
      }
    }
  }

  return { headers, duplicateAppends };
}

test('cloudflare/wrangler.web.jsonc and web-staging.jsonc enforce assets-first fallback config without run_worker_first', () => {
  const prodConfig = parseJsonc(fs.readFileSync(path.join(repoRoot, 'cloudflare/wrangler.web.jsonc'), 'utf8'));
  validateCloudflareWebConfig(prodConfig);
  assert.equal(prodConfig.main, './web-static-fallback-worker.js');
  assert.equal(fs.existsSync(path.join(repoRoot, 'cloudflare', prodConfig.main)), true);
  assert.equal(prodConfig.assets.binding, 'ASSETS');
  assert.equal(prodConfig.assets.run_worker_first, undefined);
  assert.equal(prodConfig.assets.directory, '../dist');
  assert.equal(prodConfig.assets.html_handling, 'none');
  assert.equal(prodConfig.assets.not_found_handling, 'single-page-application');
  assert.equal(prodConfig.workers_dev, false);
  assert.equal(prodConfig.preview_urls, false);
  assert.deepEqual(prodConfig.routes, [{ pattern: 'hocthem.net', custom_domain: true }]);

  // Validation rejects any regression that drops the missing-asset 404 fallback, enables
  // run_worker_first compute billing on static hits, or misconfigures routing.
  for (const mutate of [
    cfg => { delete cfg.main; },
    cfg => { cfg.main = 'worker.js'; },
    cfg => { delete cfg.assets.binding; },
    cfg => { cfg.assets.binding = 'OTHER_ASSETS'; },
    cfg => { cfg.assets.run_worker_first = true; },
    cfg => { cfg.assets.run_worker_first = ['/assets/*']; },
    cfg => { cfg.assets.html_handling = 'auto-trailing-slash'; },
    cfg => { cfg.assets.not_found_handling = '404-page'; },
    cfg => { cfg.assets.directory = './dist'; },
    cfg => { cfg.workers_dev = true; },
    cfg => { cfg.preview_urls = true; },
    cfg => { cfg.routes = []; },
    cfg => { cfg.account_id = '0'.repeat(32); },
    cfg => { cfg.name = 'other-worker'; },
  ]) {
    const mutated = structuredClone(prodConfig);
    mutate(mutated);
    assert.throws(() => validateCloudflareWebConfig(mutated));
  }

  const stagingConfig = parseJsonc(fs.readFileSync(path.join(repoRoot, 'cloudflare/wrangler.web-staging.jsonc'), 'utf8'));
  validateCloudflareWebStagingConfig(stagingConfig);
  assert.equal(stagingConfig.name, 'luyentap-web-staging');
  assert.equal(stagingConfig.account_id, prodConfig.account_id);
  assert.equal(stagingConfig.main, './web-static-fallback-worker.js');
  assert.equal(stagingConfig.assets.binding, 'ASSETS');
  assert.equal(stagingConfig.assets.run_worker_first, undefined);
  assert.equal(stagingConfig.assets.directory, '../dist-spare');
  assert.equal(stagingConfig.assets.html_handling, 'none');
  assert.equal(stagingConfig.assets.not_found_handling, 'single-page-application');
  assert.equal(stagingConfig.workers_dev, false);
  assert.equal(stagingConfig.preview_urls, false);
  assert.deepEqual(stagingConfig.routes, [{ pattern: 'next.hocthem.net', custom_domain: true }]);

  // Staging must strictly refuse production dist/ or hocthem.net routing.
  for (const mutate of [
    cfg => { cfg.assets.directory = '../dist'; },
    cfg => { cfg.routes = [{ pattern: 'hocthem.net', custom_domain: true }]; },
    cfg => { cfg.assets.run_worker_first = true; },
    cfg => { delete cfg.main; },
  ]) {
    const mutated = structuredClone(stagingConfig);
    mutate(mutated);
    assert.throws(() => validateCloudflareWebStagingConfig(mutated));
  }
});

test('public/_headers enforces detached Cache-Control overrides, recursive /assets/material-test-types/* precedence, and versioned /assets/student-world/* immutability', () => {
  const source = fs.readFileSync(path.join(repoRoot, 'public/_headers'), 'utf8');
  const rules = parseCloudflareHeadersFile(source);

  assert.equal(rules[0]?.pattern, '/*');
  // Every rule after /* that sets Cache-Control MUST detach Cache-Control first.
  for (const rule of rules.slice(1)) {
    const setsCacheControl = rule.set.some(([k]) => k.toLowerCase() === 'cache-control');
    if (setsCacheControl) {
      assert.equal(
        rule.unset.some(k => k.toLowerCase() === 'cache-control'),
        true,
        `Rule ${rule.pattern} must emit "! Cache-Control" before setting Cache-Control`,
      );
    }
  }

  const assetsIdx = rules.findIndex(r => r.pattern === '/assets/*');
  const materialTypesIdx = rules.findIndex(r => r.pattern === '/assets/material-test-types/*');
  assert.ok(assetsIdx > 0 && materialTypesIdx > assetsIdx, '/assets/material-test-types/* must appear after /assets/*');

  const expectPolicy = (pathname, expectedCacheControl) => {
    const { headers, duplicateAppends } = evaluateCloudflareHeaders(rules, pathname);
    assert.deepEqual(duplicateAppends, [], `Duplicate Cache-Control append detected for ${pathname}`);
    assert.equal(headers.get('cache-control'), expectedCacheControl, `Unexpected Cache-Control for ${pathname}`);
  };

  // Tier 1: HTML & SPA routes revalidate every load.
  for (const htmlPath of ['/', '/index.html', '/login', '/lobby', '/student/home', '/teacher/courses/c-1']) {
    expectPolicy(htmlPath, 'no-cache, must-revalidate');
  }

  // Tier 2: Vite content-hashed chunks AND versioned 3D packs under /assets/student-world/* cache immutably for 1 year.
  for (const immutablePath of [
    '/assets/index-DbsaWopI.js',
    '/assets/pdf.worker.min-qwK7q_zL.mjs',
    '/assets/TeacherRoleRoutes-CWxT3AEc.css',
    '/assets/student-world/v1/campus.glb',
    '/assets/student-world/v1/manifest.json',
  ]) {
    expectPolicy(immutablePath, 'public, max-age=31536000, immutable');
  }

  // Tier 3: Unhashed static assets (including recursive override under /assets/material-test-types/*) NEVER cache immutably.
  for (const swrPath of [
    '/assets/material-test-types/ielts.svg',
    '/assets/material-test-types/thcs.svg',
    '/assets/material-test-types/cefr.svg',
    '/fonts/fredoka/fredoka-latin.woff2',
    '/fonts/fredoka/fredoka-latin-ext.woff2',
    '/vite.svg',
  ]) {
    expectPolicy(swrPath, 'public, max-age=86400, stale-while-revalidate=604800');
  }
  assert.doesNotMatch(source, /plant-cell\.png/u, 'public/_headers must not retain stale rules for deleted plant-cell.png');

  // Tier 4: Release manifest, spare preview identity, and 404.html are strictly no-store.
  expectPolicy('/.well-known/luyentap-release.json', 'no-store');
  expectPolicy('/__spare-preview-identity.json', 'no-store');
  expectPolicy('/404.html', 'no-store');
});

test('writeHostingManifest excludes /_headers while assertHostingArtifact accepts dist/_headers and rejects /_headers inside manifest.files', async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'cf-headers-manifest-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
  git('init', '-q');
  git('config', 'user.name', 'Headers Test');
  git('config', 'user.email', 'headers@example.invalid');
  await writeFile(path.join(cwd, '.gitignore'), 'dist/\n');
  await writeFile(path.join(cwd, 'index.html'), '<!doctype html><div id="root"></div>');
  git('add', '.');
  git('commit', '-qm', 'base');

  await mkdir(path.join(cwd, 'dist/assets'), { recursive: true });
  await writeFile(path.join(cwd, 'dist/index.html'), '<!doctype html><div id="root"></div>');
  await writeFile(path.join(cwd, 'dist/assets/index-abc.js'), 'console.log(1);');
  await writeFile(path.join(cwd, 'dist/_headers'), fs.readFileSync(path.join(repoRoot, 'public/_headers')));

  const manifest = await writeHostingManifest({ cwd, envFingerprint: 'a'.repeat(64) });
  assert.equal(manifest.site, 'luyentap-web-prod');
  assert.equal(manifest.project, 'temp-a1437');
  assert.deepEqual(manifest.files.map(file => file.path), ['/assets/index-abc.js', '/index.html']);
  assert.equal(manifest.files.some(file => file.path === '/_headers'), false, '/_headers must never be listed in public manifest.files');

  // assertHostingArtifact accepts dist/_headers as a deploy-time control file.
  await assertHostingArtifact(cwd, manifest);

  // A manifest that tries to include /_headers is rejected.
  const tamperedManifest = {
    ...manifest,
    files: [...manifest.files, { path: '/_headers', sha256: hash(fs.readFileSync(path.join(repoRoot, 'public/_headers'))) }],
  };
  await assert.rejects(() => assertHostingArtifact(cwd, tamperedManifest), /unsafe or duplicate manifest entry/u);
});

test('firebase.kahut1-redirect.json converts cleanly and performs path- and query-preserving 301 redirects to https://hocthem.net', async () => {
  const redirectConfig = JSON.parse(fs.readFileSync(path.join(repoRoot, 'firebase.kahut1-redirect.json'), 'utf8'));
  const entry = Array.isArray(redirectConfig.hosting) ? redirectConfig.hosting[0] : redirectConfig.hosting;
  assert.equal(entry.target, 'kahut1');
  assert.deepEqual(entry.ignore, ['**']);

  const converted = await convertConfig(
    { projectId: 'temp-a1437' },
    { functions: {} },
    { config: { ...entry, site: 'kahut1' }, version: 'projects/temp-a1437/sites/kahut1/versions/stage3' },
  );
  assert.equal(converted.redirects.length, 2);
  assert.equal(converted.redirects[0].statusCode, 301);
  assert.equal(converted.redirects[1].statusCode, 301);

  const cases = [
    ['/', 'https://hocthem.net/'],
    ['/?utm_source=bookmark', 'https://hocthem.net/?utm_source=bookmark'],
    ['/login', 'https://hocthem.net/login'],
    ['/student/home', 'https://hocthem.net/student/home'],
    ['/student/practice/mat-1?tab=2', 'https://hocthem.net/student/practice/mat-1?tab=2'],
    ['/assets/index-DbsaWopI.js', 'https://hocthem.net/assets/index-DbsaWopI.js'],
    ['/teacher/courses/course-1/', 'https://hocthem.net/teacher/courses/course-1/'],
  ];

  for (const [inputUrl, expectedDestination] of cases) {
    let outcome = null;
    superstaticRedirects(
      { url: inputUrl, superstatic: { redirects: entry.redirects } },
      { superstatic: { handle(result) { outcome = result; } } },
      () => { outcome = null; },
    );
    assert.deepEqual(
      outcome,
      { redirect: expectedDestination, status: 301 },
      `Expected 301 redirect for ${inputUrl}`,
    );
  }
});
