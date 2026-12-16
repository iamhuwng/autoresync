import assert from 'node:assert/strict';
import test from 'node:test';
import worker, { isMissingAssetPath } from '../../cloudflare/web-static-fallback-worker.js';

test('returns 404 with Cache-Control: no-store for missing /assets/* and /fonts/* without invoking ASSETS', async () => {
  let assetCalls = 0;
  const env = {
    ASSETS: {
      async fetch() {
        assetCalls += 1;
        return new Response('should-not-run', { status: 200 });
      },
    },
  };

  for (const pathname of [
    '/assets/nonexistent-probe.js',
    '/assets/nonexistent-probe.css',
    '/assets/pdf.worker.min-stale.mjs',
    '/assets/material-test-types/missing.svg',
    '/assets/../assets/nonexistent.js',
    '/fonts/nonexistent.woff2',
  ]) {
    assert.equal(isMissingAssetPath(new URL(`https://hocthem.net${pathname}`).pathname), true);

    const getRes = await worker.fetch(
      new Request(`https://hocthem.net${pathname}`, { method: 'GET', headers: { 'Sec-Fetch-Mode': 'cors' } }),
      env,
    );
    assert.equal(getRes.status, 404, `GET ${pathname} must return 404`);
    assert.equal(getRes.headers.get('cache-control'), 'no-store');
    assert.equal(getRes.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(await getRes.text(), 'Not Found');

    const headRes = await worker.fetch(new Request(`https://hocthem.net${pathname}`, { method: 'HEAD' }), env);
    assert.equal(headRes.status, 404, `HEAD ${pathname} must return 404`);
    assert.equal(headRes.headers.get('cache-control'), 'no-store');
    assert.equal(headRes.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(await headRes.text(), '');
  }

  assert.equal(assetCalls, 0, 'Missing static assets must never invoke env.ASSETS.fetch');
});

test('serves /index.html with explicit Cache-Control: no-cache, must-revalidate for non-asset GET/HEAD requests', async () => {
  const seenRequests = [];
  const env = {
    ASSETS: {
      async fetch(req) {
        seenRequests.push({ url: req.url, method: req.method, accept: req.headers.get('accept') });
        if (req.headers.get('if-none-match') === '"etag-v1"') {
          return new Response(null, {
            status: 304,
            headers: { ETag: '"etag-v1"' },
          });
        }
        return new Response(req.method === 'HEAD' ? null : '<!doctype html><div id="root"></div>', {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            ETag: '"etag-v1"',
          },
        });
      },
    },
  };

  const getRes = await worker.fetch(
    new Request('https://hocthem.net/lobby?room=123', { method: 'GET', headers: { Accept: 'text/html' } }),
    env,
  );
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(getRes.headers.get('cache-control'), 'no-cache, must-revalidate');
  assert.equal(getRes.headers.get('etag'), '"etag-v1"');
  assert.equal(await getRes.text(), '<!doctype html><div id="root"></div>');
  assert.deepEqual(seenRequests[0], {
    url: 'https://hocthem.net/index.html',
    method: 'GET',
    accept: 'text/html',
  });

  const headRes = await worker.fetch(new Request('https://hocthem.net/student/home', { method: 'HEAD' }), env);
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get('cache-control'), 'no-cache, must-revalidate');
  assert.equal(await headRes.text(), '');
  assert.equal(seenRequests[1].method, 'HEAD');
  assert.equal(seenRequests[1].url, 'https://hocthem.net/index.html');

  const notModifiedRes = await worker.fetch(
    new Request('https://hocthem.net/lobby', { method: 'GET', headers: { 'If-None-Match': '"etag-v1"' } }),
    env,
  );
  assert.equal(notModifiedRes.status, 304);
  assert.equal(notModifiedRes.headers.get('cache-control'), 'no-cache, must-revalidate');
});

test('sets Cache-Control: no-store when /index.html fallback asset fetch is not OK', async () => {
  const env = {
    ASSETS: {
      async fetch() {
        return new Response('missing index', { status: 404, headers: { 'Content-Type': 'text/plain' } });
      },
    },
  };

  const res = await worker.fetch(new Request('https://hocthem.net/lobby', { method: 'GET' }), env);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('returns 405 Method Not Allowed with Allow: GET, HEAD and no-store for non-GET/HEAD requests', async () => {
  let assetCalls = 0;
  const env = {
    ASSETS: {
      async fetch() {
        assetCalls += 1;
        return new Response('ok');
      },
    },
  };

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    const res = await worker.fetch(new Request('https://hocthem.net/lobby', { method }), env);
    assert.equal(res.status, 405, `${method} must return 405`);
    assert.equal(res.headers.get('allow'), 'GET, HEAD');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(await res.text(), '');
  }

  assert.equal(assetCalls, 0);
});
