import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createUploadWorker } from '../worker.js';
import { createFirebaseVerifier } from '../src/upload-worker/firebase-verification.js';

const BASE_URL = 'https://r2-upload-signer.test';
const APPROVED_ORIGINS = [
  'https://kahut1.web.app',
  'https://hocthem.net',
  'http://localhost:5173',
  'http://localhost:5174',
];
const UNAPPROVED_ORIGIN = 'https://attacker.example';
const ALLOWED_CORS_METHODS = 'OPTIONS, POST, PUT';
const ALLOWED_CORS_HEADERS = 'Authorization, Content-Type, Content-Length, Idempotency-Key, X-Listening-V2-Client-Version, X-Upload-Size, X-Request-Id';
const tokenUidMap = {
  'valid-owner-a-token': 'owner-a',
  'valid-owner-b-token': 'owner-b',
  'valid-owner-c-token': 'owner-c',
};
const testEnv = () => ({
  R2_BUCKET: env.R2_BUCKET,
  PUBLIC_URL: env.PUBLIC_URL,
  FIREBASE_PROJECT_ID: env.FIREBASE_PROJECT_ID,
  UPLOAD_GRANT_SECRET: env.UPLOAD_GRANT_SECRET,
  UPLOAD_RATE_LIMITER: env.UPLOAD_RATE_LIMITER,
  UPLOAD_GRANT_REPLAY_LEDGER: { consume: async () => ({ consumed: true }) },
});
const FIXED_NONCE = '00112233445566778899aabbccddeeff';
const createTestWorker = () =>
  createUploadWorker({
    nonceGenerator: () => FIXED_NONCE,
    firebaseVerifier: createFirebaseVerifier({
      verifyToken: async (token) => {
        const uid = tokenUidMap[token];
        return uid ? { valid: true, uid } : { valid: false, reason: 'invalid_token' };
      },
    }),
  });
const fetchWorker = (path, init = {}) =>
  createTestWorker().fetch(new Request(`${BASE_URL}${path}`, init), testEnv());
const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const preflight = (origin, method = 'POST', headers = ALLOWED_CORS_HEADERS) =>
  fetchWorker('/upload/authorize', {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': method,
      'Access-Control-Request-Headers': headers,
    },
  });

const authorizePath = (params) => {
  const search = new URLSearchParams({
    contentType: 'application/octet-stream',
    sizeBytes: '0',
    ...params,
  });
  return `/?${search.toString()}`;
};

describe('r2-upload-signer native R2 harness', () => {
  it('injects the test-only upload grant secret and uses the production custom media domain', () => {
    expect(env.UPLOAD_GRANT_SECRET).toBe('TEST_ONLY_NOT_A_SECRET');
    expect(env.PUBLIC_URL).toBe('https://media.hocthem.net');
  });

  it('provides a usable local rate-limit binding', async () => {
    const rateLimiter = env.UPLOAD_RATE_LIMITER;

    expect(rateLimiter).toBeDefined();
    if (!rateLimiter) return;
    expect(typeof rateLimiter.limit).toBe('function');

    await expect(
      rateLimiter.limit({ key: 'task-2.3-harness' }),
    ).resolves.toEqual({ success: true });
  });

  it('missing auth denied before upload or move R2 access', async () => {
    const missingUploadKey = 'temp/audio/owner-a/harness-missing-auth.txt';
    const sourceKey = 'temp/audio/owner-a/harness-missing-auth-move.txt';
    const destKey = 'audio/owner-a/harness-missing-auth-move.txt';
    await env.R2_BUCKET.put(sourceKey, 'fixture');

    const missingUpload = await fetchWorker(`/?key=${encodeURIComponent(missingUploadKey)}`, {
      method: 'PUT',
      body: new Uint8Array(),
    });
    const missingMove = await fetchWorker('/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceKey, destKey }),
    });

    expect(missingUpload.status).toBe(401);
    expect(missingMove.status).toBe(401);
    expect(await env.R2_BUCKET.get(missingUploadKey)).toBeNull();
    expect(await env.R2_BUCKET.get(sourceKey)).not.toBeNull();
    expect(await env.R2_BUCKET.get(destKey)).toBeNull();
  });

  it('never returns wildcard CORS on representative responses', async () => {
    const responses = [
      await preflight(APPROVED_ORIGINS[0]),
      await preflight(UNAPPROVED_ORIGIN),
      await fetchWorker('/?operationKind=test_audio_temp&fileName=no-auth.txt', {
        method: 'POST',
        headers: { Origin: APPROVED_ORIGINS[1] },
      }),
      await fetchWorker('/?operationKind=test_audio_temp&fileName=cli.txt', {
        method: 'POST',
        headers: bearer('valid-owner-a-token'),
      }),
    ];

    for (const response of responses) {
      expect(response.headers.get('Access-Control-Allow-Origin')).not.toBe('*');
    }
  });

  it.each(APPROVED_ORIGINS)('echoes approved origin %s exactly', async (origin) => {
    const response = await preflight(origin);

    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe(
      ALLOWED_CORS_METHODS,
    );
    expect(response.headers.get('Access-Control-Allow-Headers')).toBe(
      ALLOWED_CORS_HEADERS,
    );
  });

  it('denies unapproved origin preflight', async () => {
    const response = await preflight(UNAPPROVED_ORIGIN);

    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('denies unsupported preflight methods fail closed', async () => {
    const response = await preflight(APPROVED_ORIGINS[1], 'DELETE');

    expect([403, 405]).toContain(response.status);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('denies unapproved actual POST before auth and R2 access', async () => {
    const calls = [];
    const worker = createUploadWorker({
      nonceGenerator: () => FIXED_NONCE,
      firebaseVerifier: createFirebaseVerifier({
        verifyToken: async () => {
          calls.push(['auth']);
          return { valid: true, uid: 'owner-a' };
        },
      }),
    });
    const fakeEnv = {
      ...testEnv(),
      R2_BUCKET: {
        get: async (...args) => calls.push(['get', ...args]),
        put: async (...args) => calls.push(['put', ...args]),
        delete: async (...args) => calls.push(['delete', ...args]),
      },
    };

    const response = await worker.fetch(
      new Request(`${BASE_URL}/?operationKind=test_audio_temp&fileName=blocked.txt`, {
        method: 'POST',
        headers: {
          ...bearer('valid-owner-a-token'),
          Origin: UNAPPROVED_ORIGIN,
        },
      }),
      fakeEnv,
    );

    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('denies unapproved actual PUT before auth and R2 access', async () => {
    const calls = [];
    const worker = createUploadWorker({
      nonceGenerator: () => FIXED_NONCE,
      firebaseVerifier: createFirebaseVerifier({
        verifyToken: async () => {
          calls.push(['auth']);
          return { valid: true, uid: 'owner-a' };
        },
      }),
    });
    const fakeEnv = {
      ...testEnv(),
      R2_BUCKET: {
        get: async (...args) => calls.push(['get', ...args]),
        put: async (...args) => calls.push(['put', ...args]),
        delete: async (...args) => calls.push(['delete', ...args]),
      },
    };

    const response = await worker.fetch(
      new Request(
        `${BASE_URL}/?key=${encodeURIComponent(
          `temp/audio/owner-a/${FIXED_NONCE}-blocked.txt`,
        )}`,
        {
          method: 'PUT',
          headers: {
            ...bearer('valid-owner-a-token'),
            Origin: UNAPPROVED_ORIGIN,
          },
          body: new Uint8Array(),
        },
      ),
      fakeEnv,
    );

    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('preserves no-Origin non-browser compatibility without wildcard CORS', async () => {
    const response = await fetchWorker(
      authorizePath({ operationKind: 'test_audio_temp', fileName: 'cli.txt' }),
      {
        method: 'POST',
        headers: bearer('valid-owner-a-token'),
      },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('returns the validated localhost transport URL through remote dev proxying', async () => {
    const response = await fetchWorker('/upload/authorize', {
      method: 'POST',
      headers: {
        ...bearer('valid-owner-a-token'),
        Origin: 'http://localhost:5173',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        operationKind: 'test_audio_temp',
        fileName: 'remote-dev.mp3',
        contentType: 'audio/mpeg',
        sizeBytes: 5,
        uploadTransportOrigin: 'http://localhost:8787',
      }),
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.uploadUrl).toMatch(/^http:\/\/localhost:8787\/upload\?grant=/);
  });

  it('accepts signed localhost upload size when remote dev forwarding omits Content-Length', async () => {
    const authorizeResponse = await fetchWorker('/upload/authorize', {
      method: 'POST',
      headers: {
        ...bearer('valid-owner-a-token'),
        Origin: 'http://localhost:5173',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        operationKind: 'test_audio_temp',
        fileName: 'chunked-remote-dev.mp3',
        contentType: 'audio/mpeg',
        sizeBytes: 5,
        uploadTransportOrigin: 'http://localhost:8787',
      }),
    });
    const authorizeBody = await authorizeResponse.json();
    const uploadPath = new URL(authorizeBody.uploadUrl);
    const uploadResponse = await fetchWorker(`${uploadPath.pathname}${uploadPath.search}`, {
      method: 'PUT',
      headers: {
        ...bearer('valid-owner-a-token'),
        Origin: 'http://localhost:5173',
        'Content-Type': 'audio/mpeg',
        'X-Upload-Size': '5',
      },
      body: new Uint8Array([1, 2, 3, 4, 5]),
    });

    expect(uploadResponse.status).toBe(200);
  });

  it.each([
    ['non-loopback transport', 'https://attacker.example', 'http://localhost:5173', 400],
    ['unapproved caller origin', 'http://localhost:8787', 'https://attacker.example', 403],
  ])('rejects %s', async (_label, uploadTransportOrigin, origin, expectedStatus) => {
    const response = await fetchWorker('/upload/authorize', {
      method: 'POST',
      headers: {
        ...bearer('valid-owner-a-token'),
        Origin: origin,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        operationKind: 'test_audio_temp',
        fileName: 'blocked.mp3',
        contentType: 'audio/mpeg',
        sizeBytes: 5,
        uploadTransportOrigin,
      }),
    });

    expect(response.status).toBe(expectedStatus);
  });

  it.each([
    ['invalid auth denied', 'not-a-firebase-token'],
    ['expired Firebase token denied', 'firebase.expired.signature'],
    ['wrong Firebase audience denied', 'firebase.wrong-audience.signature'],
  ])('%s', async (_name, token) => {
    const uploadKey = `temp/audio/owner-a/harness-${token.replaceAll('.', '-')}.txt`;
    const response = await fetchWorker(`/?key=${encodeURIComponent(uploadKey)}`, {
      method: 'PUT',
      headers: bearer(token),
      body: new Uint8Array(),
    });

    expect(response.status).toBe(401);
    expect(await env.R2_BUCKET.get(uploadKey)).toBeNull();
  });

  it('uploads through the Worker entrypoint using authenticated same-owner scope', async () => {
    const authorizeResponse = await fetchWorker(
      authorizePath({
        operationKind: 'test_audio_temp',
        fileName: 'harness-smoke.txt',
      }),
      { method: 'POST', headers: bearer('valid-owner-a-token') },
    );

    expect(authorizeResponse.status).toBe(200);
    const authorizeBody = await authorizeResponse.json();
    expect(authorizeBody).toMatchObject({
      key: `temp/audio/owner-a/${FIXED_NONCE}-harness-smoke.txt`,
    });
    expect(authorizeBody.uploadUrl).toContain('/upload?grant=');
    expect(authorizeBody.uploadUrl).not.toContain('key=');
    expect(authorizeBody.moveGrant).toEqual(expect.any(String));

    const uploadResponse = await fetchWorker(new URL(authorizeBody.uploadUrl).pathname + new URL(authorizeBody.uploadUrl).search, {
      method: 'PUT',
      headers: {
        ...bearer('valid-owner-a-token'),
        'Content-Type': 'application/octet-stream',
        'Content-Length': '0',
      },
      body: new Uint8Array(),
    });

    expect(uploadResponse.status).toBe(200);
    const storedObject = await env.R2_BUCKET.get(
      `temp/audio/owner-a/${FIXED_NONCE}-harness-smoke.txt`,
    );
    expect(storedObject).not.toBeNull();
    expect(storedObject?.httpMetadata?.contentType).toBe(
      'application/octet-stream',
    );
    expect(storedObject?.httpMetadata?.cacheControl).toBe('public, max-age=300');
  });

  it('canonicalizes a legacy temp hint with verified uid and generated nonce', async () => {
    const response = await fetchWorker(
      authorizePath({ filename: 'temp/audio/Legacy Name.MP3' }),
      { method: 'POST', headers: bearer('valid-owner-a-token') },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      key: `temp/audio/owner-a/${FIXED_NONCE}-legacy-name.mp3`,
    });
  });

  it('rejects cross-owner upload and move requests without mutating R2', async () => {
    const authorizeKey = 'temp/audio/owner-b/harness-cross-owner-authorize.txt';
    const uploadKey = `temp/audio/owner-b/${FIXED_NONCE}-harness-cross-owner.txt`;
    const sourceKey = `temp/audio/owner-b/${FIXED_NONCE}-harness-cross-owner-move.txt`;
    const destKey = `audio/owner-b/${FIXED_NONCE}-harness-cross-owner-move.txt`;
    await env.R2_BUCKET.put(sourceKey, 'fixture');

    const authorizeResponse = await fetchWorker(
      authorizePath({ filename: authorizeKey, ownerId: 'owner-b' }),
      {
        method: 'POST',
        headers: bearer('valid-owner-a-token'),
      },
    );
    const uploadResponse = await fetchWorker(`/?key=${encodeURIComponent(uploadKey)}`, {
      method: 'PUT',
      headers: bearer('valid-owner-a-token'),
      body: new Uint8Array(),
    });
    const moveResponse = await fetchWorker('/move', {
      method: 'POST',
      headers: {
        ...bearer('valid-owner-a-token'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sourceKey,
        destKey,
        ownerId: 'owner-b',
        uid: 'owner-b',
        email: 'owner-b@example.test',
        role: 'teacher',
      }),
    });

    expect(authorizeResponse.status).toBe(403);
    expect([403, 405]).toContain(uploadResponse.status);
    expect([400, 403]).toContain(moveResponse.status);
    expect(await env.R2_BUCKET.get(uploadKey)).toBeNull();
    expect(await env.R2_BUCKET.get(sourceKey)).not.toBeNull();
    expect(await env.R2_BUCKET.get(destKey)).toBeNull();
  });

  it('copies an owned draft image and reuses it after the temporary source expires', async () => {
    const sourceKey = `temp/images/owner-a/${FIXED_NONCE}-draft-image.png`;
    const destKey = sourceKey.slice('temp/'.length);
    const promote = (token, body = { sourceKey }) => fetchWorker('/thcs/draft-images/promote', {
      method: 'POST',
      headers: { ...bearer(token), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect((await promote('valid-owner-a-token')).status).toBe(404);
    await env.R2_BUCKET.put(sourceKey, 'fixture image', {
      httpMetadata: { contentType: 'image/png', cacheControl: 'public, max-age=300' },
    });
    expect((await promote('invalid-token')).status).toBe(401);
    expect((await promote('valid-owner-b-token')).status).toBe(403);
    expect((await promote('valid-owner-a-token', { sourceKey, destKey: 'images/unrelated.png' })).status).toBe(400);
    expect((await promote('valid-owner-a-token', { sourceKey: sourceKey.replace('/images/', '/audio/') })).status).toBe(400);
    expect(await env.R2_BUCKET.head(destKey)).toBeNull();

    const first = await promote('valid-owner-a-token');
    expect(first.status).toBe(200);
    const result = await first.json();
    expect(result).toEqual({ success: true, newKey: destKey, newUrl: `${env.PUBLIC_URL}/${destKey}` });
    const copied = await env.R2_BUCKET.get(destKey);
    expect(copied.httpMetadata.contentType).toBe('image/png');
    expect(copied.httpMetadata.cacheControl).toBe('public, max-age=31536000, immutable');
    expect(await copied.text()).toBe('fixture image');
    expect(await (await env.R2_BUCKET.get(sourceKey)).text()).toBe('fixture image');
    await env.R2_BUCKET.delete(sourceKey);

    const retry = await promote('valid-owner-a-token');
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(result);
    expect((await env.R2_BUCKET.head(destKey)).version).toBe(copied.version);
  });

  it('moves an uploaded object through authenticated same-owner scope', async () => {
    const sourceKey = `temp/audio/owner-a/${FIXED_NONCE}-harness-move.txt`;
    const destKey = `audio/owner-a/${FIXED_NONCE}-harness-move.txt`;
    const authorizeResponse = await fetchWorker(
      authorizePath({
        operationKind: 'test_audio_temp',
        fileName: 'harness-move.txt',
      }),
      { method: 'POST', headers: bearer('valid-owner-a-token') },
    );
    const authorizeBody = await authorizeResponse.json();
    await fetchWorker(
      new URL(authorizeBody.uploadUrl).pathname + new URL(authorizeBody.uploadUrl).search,
      {
        method: 'PUT',
        headers: {
          ...bearer('valid-owner-a-token'),
          'Content-Type': 'application/octet-stream',
          'Content-Length': '0',
        },
        body: new Uint8Array(),
      },
    );

    const moveResponse = await fetchWorker('/move', {
      method: 'POST',
      headers: {
        ...bearer('valid-owner-a-token'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        moveGrant: authorizeBody.moveGrant,
        sourceKey,
        destKey,
      }),
    });

    expect(moveResponse.status).toBe(200);
    const moveBody = await moveResponse.json();
    expect(moveBody.success).toBe(true);
    expect(moveBody.newUrl).toBe(`${env.PUBLIC_URL}/${destKey}`);
    expect(await env.R2_BUCKET.get(sourceKey)).toBeNull();
    const movedObject = await env.R2_BUCKET.get(destKey);
    expect(movedObject).not.toBeNull();
    expect(movedObject?.httpMetadata?.contentType).toBe('application/octet-stream');
    expect(movedObject?.httpMetadata?.cacheControl).toBe('public, max-age=31536000, immutable');
  });

  it('sets mutability-safe cacheControl for singleton avatars and immutable cacheControl for direct durable uploads', async () => {
    const uploadDirect = async ({ operationKind, fileName, contentType, bytes }) => {
      const authRes = await fetchWorker('/upload/authorize', {
        method: 'POST',
        headers: {
          ...bearer('valid-owner-c-token'),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          operationKind,
          fileName,
          contentType,
          sizeBytes: bytes.byteLength,
        }),
      });
      expect(authRes.status).toBe(200);
      const authBody = await authRes.json();
      expect(authBody.publicUrl).toBe(`https://media.hocthem.net/${authBody.key}`);
      const uploadPath = new URL(authBody.uploadUrl);
      const putRes = await fetchWorker(`${uploadPath.pathname}${uploadPath.search}`, {
        method: 'PUT',
        headers: {
          ...bearer('valid-owner-c-token'),
          'Content-Type': contentType,
          'Content-Length': String(bytes.byteLength),
        },
        body: bytes,
      });
      expect(putRes.status).toBe(200);
      const putBody = await putRes.json();
      expect(putBody.url).toBe(`https://media.hocthem.net/${authBody.key}`);
      return authBody.key;
    };

    const avatarKey = await uploadDirect({
      operationKind: 'avatar_permanent',
      fileName: 'profile.png',
      contentType: 'image/png',
      bytes: new Uint8Array([1, 2, 3]),
    });
    expect(avatarKey).toBe('avatars/owner-c/avatar');
    const avatarObj = await env.R2_BUCKET.get(avatarKey);
    expect(avatarObj?.httpMetadata?.contentType).toBe('image/png');
    expect(avatarObj?.httpMetadata?.cacheControl).toBe('public, max-age=300, must-revalidate');

    // Overwriting the mutable singleton avatar must keep must-revalidate (never immutable).
    await uploadDirect({
      operationKind: 'avatar_permanent',
      fileName: 'profile-v2.webp',
      contentType: 'image/webp',
      bytes: new Uint8Array([4, 5, 6, 7]),
    });
    const replacedAvatarObj = await env.R2_BUCKET.get(avatarKey);
    expect(replacedAvatarObj?.httpMetadata?.contentType).toBe('image/webp');
    expect(replacedAvatarObj?.httpMetadata?.cacheControl).toBe('public, max-age=300, must-revalidate');

    const bookCoverKey = await uploadDirect({
      operationKind: 'book_cover_permanent',
      fileName: 'cover.png',
      contentType: 'image/png',
      bytes: new Uint8Array([8, 9]),
    });
    expect(bookCoverKey).toBe(`book-covers/owner-c/${FIXED_NONCE}-cover.png`);
    const bookCoverObj = await env.R2_BUCKET.get(bookCoverKey);
    expect(bookCoverObj?.httpMetadata?.contentType).toBe('image/png');
    expect(bookCoverObj?.httpMetadata?.cacheControl).toBe('public, max-age=31536000, immutable');

    const announcementKey = await uploadDirect({
      operationKind: 'announcement_attachment_permanent',
      fileName: 'flyer.pdf',
      contentType: 'application/pdf',
      bytes: new Uint8Array([10, 11, 12]),
    });
    expect(announcementKey).toBe(`announcements/owner-c/${FIXED_NONCE}-flyer.pdf`);
    const announcementObj = await env.R2_BUCKET.get(announcementKey);
    expect(announcementObj?.httpMetadata?.contentType).toBe('application/pdf');
    expect(announcementObj?.httpMetadata?.cacheControl).toBe('public, max-age=31536000, immutable');
  });

  it('rejects invalid path requests before any R2 access', async () => {
    const calls = [];
    const worker = createUploadWorker({
      nonceGenerator: () => FIXED_NONCE,
      firebaseVerifier: createFirebaseVerifier({
        verifyToken: async () => ({ valid: true, uid: 'owner-a' }),
      }),
    });
    const fakeEnv = {
      ...testEnv(),
      R2_BUCKET: {
        get: async (...args) => calls.push(['get', ...args]),
        put: async (...args) => calls.push(['put', ...args]),
        delete: async (...args) => calls.push(['delete', ...args]),
      },
    };

    const response = await worker.fetch(
      new Request(
        `${BASE_URL}${authorizePath({
          operationKind: 'test_audio_temp',
          fileName: '../private.mp3',
        })}`,
        { method: 'POST', headers: bearer('valid-owner-a-token') },
      ),
      fakeEnv,
    );

    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('rejects cross-prefix and noncanonical movement before R2 access', async () => {
    const calls = [];
    const worker = createUploadWorker({
      nonceGenerator: () => FIXED_NONCE,
      firebaseVerifier: createFirebaseVerifier({
        verifyToken: async () => ({ valid: true, uid: 'owner-a' }),
      }),
    });
    const fakeEnv = {
      ...testEnv(),
      R2_BUCKET: {
        get: async (...args) => calls.push(['get', ...args]),
        put: async (...args) => calls.push(['put', ...args]),
        delete: async (...args) => calls.push(['delete', ...args]),
      },
    };
    const sourceKey = `temp/audio/owner-a/${FIXED_NONCE}-move.mp3`;

    const response = await worker.fetch(
      new Request(`${BASE_URL}/move`, {
        method: 'POST',
        headers: {
          ...bearer('valid-owner-a-token'),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sourceKey,
          destKey: `images/owner-a/${FIXED_NONCE}-move.mp3`,
        }),
      }),
      fakeEnv,
    );

    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('rejects existing move destination without overwriting or deleting source', async () => {
    const sourceKey = `temp/images/owner-a/${FIXED_NONCE}-existing.png`;
    const destKey = `images/owner-a/${FIXED_NONCE}-existing.png`;
    const authorizeBody = await (
      await fetchWorker(
        authorizePath({
          operationKind: 'test_image_temp',
          fileName: 'existing.png',
        }),
        { method: 'POST', headers: bearer('valid-owner-a-token') },
      )
    ).json();
    await env.R2_BUCKET.put(sourceKey, 'source');
    await env.R2_BUCKET.put(destKey, 'existing-destination');

    const response = await fetchWorker('/move', {
      method: 'POST',
      headers: {
        ...bearer('valid-owner-a-token'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ moveGrant: authorizeBody.moveGrant, sourceKey, destKey }),
    });

    expect(response.status).toBe(409);
    expect(await (await env.R2_BUCKET.get(sourceKey)).text()).toBe('source');
    expect(await (await env.R2_BUCKET.get(destKey)).text()).toBe(
      'existing-destination',
    );
  });

  it('exposes an injectable Firebase verification seam for later auth tests', async () => {
    const verifier = createFirebaseVerifier({
      verifyToken: async () => ({ uid: 'test-uid' }),
    });

    await expect(verifier.verifyToken()).resolves.toEqual({
      uid: 'test-uid',
    });
  });
});
