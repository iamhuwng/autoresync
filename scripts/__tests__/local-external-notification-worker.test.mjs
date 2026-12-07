import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyFirebaseIdToken } from '../local-external-notification-worker.mjs';
import { zaloDisposableFirebaseProject as project } from '../zalo-disposable-config.mjs';

test('local Worker verifies the disposable project token and looks up its exact Auth user with OAuth', async () => {
  const calls = [];
  const user = await verifyFirebaseIdToken('mock-id-token', async () => 'mock-oauth-token', {
    verifyToken: async (token, env) => {
      assert.equal(token, 'mock-id-token');
      assert.equal(env.FIREBASE_PROJECT_ID, project);
      return { valid: true, uid: 'student-1' };
    },
    fetchImpl: async (url, options) => {
      calls.push(url);
      assert.equal(options.headers.Authorization, 'Bearer mock-oauth-token');
      if (calls.length === 1) {
        assert.equal(url, `https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:lookup`);
        assert.equal(options.headers['x-goog-user-project'], project);
        assert.deepEqual(JSON.parse(options.body), { idToken: 'mock-id-token' });
        return Response.json({ users: [{ localId: 'student-1', email: 'student@example.test' }] });
      }
      assert.match(url, /\/users\/student-1\/role\.json$/u);
      return Response.json('student');
    },
  });
  assert.deepEqual(user, { uid: 'student-1', role: 'student', email: 'student@example.test' });
  assert.equal(calls.length, 2);
});

test('local Worker rejects invalid token claims, mismatched Auth users and disabled accounts before role reads', async () => {
  for (const candidate of [
    { identity: { valid: false }, users: [], lookups: 0 },
    { identity: { valid: true, uid: 'student-1' }, users: [{ localId: 'other' }], lookups: 1 },
    { identity: { valid: true, uid: 'student-1' }, users: [{ localId: 'student-1', disabled: true }], lookups: 1 },
  ]) {
    let lookups = 0;
    const user = await verifyFirebaseIdToken('mock-id-token', async () => 'mock-oauth-token', {
      verifyToken: async () => candidate.identity,
      fetchImpl: async () => {
        lookups += 1;
        return Response.json({ users: candidate.users });
      },
    });
    assert.equal(user, null);
    assert.equal(lookups, candidate.lookups);
  }
});
