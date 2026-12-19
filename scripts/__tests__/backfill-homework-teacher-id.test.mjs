import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../backfill-homework-teacher-id.mjs';

const project = 'temp-a1437';
const dry = ['--project', project];
const apply = [...dry, '--apply', '--confirm-project', project];
const prefix = `projects/${project}/databases/(default)/documents/`;
const str = stringValue => ({ stringValue });
const doc = (collection, id, fields) => ({ name: prefix + collection + '/' + id, updateTime: 'v1', fields });
const assignment = (id, owner) => doc('homework_assignments', id, { createdBy: str(owner), id: str('ignored') });
const attempt = (id, hw, teacher) => doc('homework_submissions', id, {
  homeworkId: str(hw), id: str('decoy'), ...(teacher ? { teacherId: str(teacher) } : {}),
});

function fixture({ drift, lock, changedEpoch, duplicateToken, stale, oversized } = {}) {
  const assignments = [assignment('private-hw', 'private-owner')];
  const submissions = [attempt('private-a', 'private-hw'), attempt('private-b', 'private-hw', 'incorrect')];
  if (oversized) for (let i = 0; i < 199; i++) submissions.push(attempt(String(i), 'private-hw'));
  const posts = [];
  let fences = 0;
  async function fetchImpl(href, init) {
    const url = new URL(href);
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer fake');
    const response = data => ({ ok: true, json: async () => structuredClone(data) });
    if (url.pathname.endsWith('/restore_epoch.json')) return response(changedEpoch && ++fences === 3 ? 2 : 1);
    if (url.pathname.endsWith('/restore_in_progress.json')) return response(Boolean(lock && posts.length));
    assert.equal(url.origin, 'https://firestore.googleapis.com');
    if (init.method === 'GET') {
      const mask = url.searchParams.getAll('mask.fieldPaths');
      if (url.pathname.endsWith('/homework_assignments')) {
        assert.deepEqual(mask, ['createdBy', 'id']);
        return response({ documents: assignments });
      }
      assert.deepEqual(mask, ['homeworkId', 'teacherId']);
      if (!url.searchParams.has('pageToken') || duplicateToken) {
        return response({ documents: duplicateToken ? [] : submissions.slice(0, 1), nextPageToken: 'a&b' });
      }
      assert.equal(url.searchParams.get('pageToken'), 'a&b');
      return response({ documents: submissions.slice(1) });
    }
    const op = url.pathname.split(':').pop();
    posts.push(op);
    const body = JSON.parse(init.body);
    if (op === 'beginTransaction') return response({ transaction: 'tx' });
    assert.equal(body.transaction, 'tx');
    if (op === 'rollback') return response({});
    if (op === 'batchGet') {
      const docs = [assignments[0], ...submissions.slice(0, 2)];
      assert.deepEqual(body.documents.sort(), docs.map(d => d.name).sort());
      return response(docs.map(d => ({ found: d.name.endsWith('/' + drift) ? { ...d, updateTime: 'v2' } : d })));
    }
    assert.equal(op, 'commit');
    assert.equal(body.writes.length, 2);
    for (const [i, write] of body.writes.entries()) {
      assert.deepEqual(write, {
        update: { name: submissions[i].name, fields: { teacherId: str('private-owner') } },
        updateMask: { fieldPaths: ['teacherId'] },
        currentDocument: { updateTime: 'v1' },
      });
      if (!stale) submissions[i].fields.teacherId = str('private-owner');
    }
    return response({ writeResults: body.writes.map(() => ({})) });
  }
  return { posts, assignments, submissions, deps: { getToken: () => 'fake', fetchImpl } };
}

test('requires explicit project and matching opt-in before requesting credentials', async () => {
  for (const args of [[], [...dry, '--only-verifiable'], [...dry, '--apply'], [...dry, '--bad'], [...apply, '--dry-run'],
    [...apply, '--apply'], [...dry, '--project', project], ['--project', 'invalid'],
    [...dry, '--apply', '--confirm-project', 'luyentap-pdf-qa-20261021']]) {
    let called = false;
    await assert.rejects(run(args, { getToken: () => { called = true; throw Error(); } }));
    assert.equal(called, false);
  }
});

test('masked paginated dry run reports only aggregate counts and blocks unsafe apply', async () => {
  const f = fixture();
  f.assignments.push(assignment('bad-owner', ' '));
  f.submissions.push(attempt('c', 'private-hw', 'private-owner'), attempt('d', 'bad-owner'),
    attempt('e', 'absent'), attempt('f', 'invalid/path'));
  for (const args of [dry, apply]) {
    const { report, exitCode } = await run(args, f.deps);
    assert.equal(exitCode, 2);
    assert.deepEqual(report.before, {
      assignments: 2, submissions: 6, correct: 1, missing: 1, mismatch: 1,
      invalidAssignmentOwner: 1, orphan: 1, ambiguous: 1, unresolved: 5,
      missingTeacherIdTotal: 4, malformedTeacherIdTotal: 0,
      orphanWithTeacherId: 0, orphanWithoutTeacherId: 1, orphanMalformedTeacherId: 0,
      distinctMissingParents: 1, missingParentsWithUniqueEmbeddedId: 0,
    });
    assert.doesNotMatch(JSON.stringify(report), /private|incorrect|decoy|fake/u);
  }
  assert.deepEqual(f.posts, []);
});

test('atomic teacherId-only writes are re-audited and idempotent', async () => {
  const f = fixture();
  const first = await run(apply, f.deps);
  assert.equal(first.exitCode, 0);
  assert.equal(first.report.after.correct, 2);
  assert.equal(first.report.written, 2);
  assert.equal((await run(apply, f.deps)).report.written, 0);
  assert.deepEqual(f.posts, ['beginTransaction', 'batchGet', 'commit']);
});

test('unverified repairs and oversized plans stay nonzero', async () => {
  const stale = fixture({ stale: true });
  assert.equal((await run(apply, stale.deps)).exitCode, 2);
  const oversized = fixture({ oversized: true });
  assert.equal((await run(apply, oversized.deps)).exitCode, 2);
  assert.deepEqual(oversized.posts, []);
});

for (const options of [{ drift: 'private-hw' }, { drift: 'private-b' }, { lock: true }, { changedEpoch: true }]) {
  test('rolls back on conflict ' + JSON.stringify(options), async () => {
    const f = fixture(options);
    await assert.rejects(run(apply, f.deps), /changed|Restore lock/u);
    assert.deepEqual(f.posts, ['beginTransaction', 'batchGet', 'rollback']);
  });
}

test('rejects repeated pagination tokens and never exposes raw HTTP failure bodies', async () => {
  await assert.rejects(run(dry, fixture({ duplicateToken: true }).deps), /pagination/u);
  await assert.rejects(run(dry, {
    getToken: () => 'fake', fetchImpl: async () => ({ ok: false, status: 403, text: () => 'private' }),
  }), { message: 'Remote request failed (HTTP 403)' });
});

test('confirmed only-verifiable repairs canonical rows and leaves all orphan variants unresolved', async () => {
  const f = fixture();
  f.assignments[0].fields.id = str('missing-unique');
  f.assignments.push(assignment('unrelated-1', 'teacher'), assignment('unrelated-2', 'teacher'));
  f.submissions[1].fields.teacherId = { integerValue: '42' };
  f.submissions.push(attempt('c', 'missing-unique', 'known'), attempt('d', 'missing-unique'),
    attempt('e', 'ignored', ' '), attempt('f', 'ignored'));
  f.submissions[5].fields.teacherId = { nullValue: null };
  const untouched = structuredClone(f.submissions.slice(2));
  const { report, exitCode } = await run([...apply, '--only-verifiable'], f.deps);
  assert.equal(exitCode, 2);
  assert.equal(report.written, 2);
  assert.equal(report.before.malformedTeacherIdTotal, 2);
  assert.equal(report.before.missingTeacherIdTotal, 3);
  assert.equal(report.after.correct, 2);
  assert.equal(report.after.unresolved, 4);
  assert.equal(report.after.orphanWithTeacherId, 1);
  assert.equal(report.after.orphanWithoutTeacherId, 2);
  assert.equal(report.after.orphanMalformedTeacherId, 1);
  assert.equal(report.after.distinctMissingParents, 2);
  assert.equal(report.after.missingParentsWithUniqueEmbeddedId, 1);
  assert.deepEqual(f.submissions.slice(2), untouched);
  assert.doesNotMatch(JSON.stringify(report), /missing-unique|ignored|known/u);
  const again = await run([...apply, '--only-verifiable'], f.deps);
  assert.equal(again.exitCode, 2);
  assert.equal(again.report.written, 0);
  assert.deepEqual(f.posts, ['beginTransaction', 'batchGet', 'commit']);
});
