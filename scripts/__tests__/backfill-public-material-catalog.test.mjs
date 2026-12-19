import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicMaterialSummary,
  diffPublicMaterialCatalog,
  hasForbiddenAnswerKeyField,
  parseArgs,
  runBackfillPublicMaterialCatalog,
} from '../backfill-public-material-catalog.mjs';

test('parseArgs requires explicit supported project and matching --confirm-project on --apply', () => {
  assert.deepEqual(
    parseArgs(['--project', 'luyentap-pdf-qa-20261021']),
    { project: 'luyentap-pdf-qa-20261021', apply: false },
  );
  assert.deepEqual(
    parseArgs(['--project', 'luyentap-pdf-qa-20261021', '--apply', '--confirm-project', 'luyentap-pdf-qa-20261021']),
    { project: 'luyentap-pdf-qa-20261021', apply: true },
  );
  assert.throws(() => parseArgs(['--project', 'luyentap-pdf-qa-20261021', '--apply']), /confirm-project/u);
  assert.throws(() => parseArgs(['--project', 'unknown-proj']), /Explicit supported --project/u);
});

test('buildPublicMaterialSummary strips all answer-key fields and excludes retired Reading V1', () => {
  const thcs = buildPublicMaterialSummary('thcs-pub-1', {
    id: 'thcs-pub-1',
    isPublic: true,
    testType: 'THCS-THPT',
    ownerId: 'teacher-1',
    metadata: { title: 'Grade 9 Midterm', duration: 45, gradeLevel: 9, tags: ['midterm'] },
    sections: [{ questions: [{ correctAnswer: 'B', explanation: 'Secret' }] }],
  });
  assert.equal(thcs.producerId, 'thcs-thpt');
  assert.equal(thcs.materialKind, 'thcs-thpt-test');
  assert.equal(thcs.skillId, 'thcs');
  assert.equal(thcs.gradeLevel, 9);
  assert.equal(hasForbiddenAnswerKeyField(thcs), false);
  assert.equal('sections' in thcs, false);

  const retiredReadingV1 = buildPublicMaterialSummary('reading-old-1', {
    id: 'reading-old-1',
    isPublic: true,
    skill: 'Reading',
    title: 'Old Reading V1',
  });
  assert.equal(retiredReadingV1, null);

  const listeningV2 = buildPublicMaterialSummary('lisv2_test_1', {
    id: 'lisv2_test_1',
    isPublic: true,
    engine: 'listening-v2',
    materialKind: 'listening-v2-full-test',
    skill: 'Listening',
    title: 'Listening V2 Full Test',
  });
  assert.equal(listeningV2, null);
});

test('runBackfillPublicMaterialCatalog audits parity in dry-run and reaches 100% idempotent parity on apply', async () => {
  const db = {
    system_flags: { restore_epoch: 3, restore_in_progress: false },
    tests: {
      'thcs-1': {
        id: 'thcs-1',
        isPublic: true,
        testType: 'THCS-THPT',
        ownerId: 'teacher-1',
        metadata: { title: 'THCS Public 1', duration: 45 },
        sections: [{ questions: [{ correctAnswer: 'A' }] }],
      },
      'writing-1': {
        id: 'writing-1',
        isPublic: true,
        skill: 'Writing',
        ownerId: 'teacher-2',
        title: 'Writing Public 1',
        tasks: [{ modelAnswer: 'Secret model' }],
      },
    },
    catalog: {
      'writing-1': {
        schemaVersion: 1,
        materialId: 'writing-1',
        producerId: 'writing',
        materialKind: 'writing-prompt',
        visibility: 'public',
        lifecycleState: 'active',
        skillId: 'writing',
        title: 'Stale Title',
      },
    },
  };

  let patchCalls = 0;
  const fetchMock = async (url, init = {}) => {
    const href = String(url);
    if (href.includes('system_flags/restore_epoch.json')) return Response.json(db.system_flags.restore_epoch);
    if (href.includes('system_flags/restore_in_progress.json')) return Response.json(db.system_flags.restore_in_progress);
    if (href.includes('tests.json?orderBy=%22isPublic%22&equalTo=true')) return Response.json(db.tests);
    if (href.includes('by_visibility/public.json')) {
      if (init.method === 'PATCH') {
        patchCalls += 1;
        const body = JSON.parse(String(init.body));
        Object.assign(db.catalog, body);
        return Response.json(body);
      }
      return Response.json(db.catalog);
    }
    return new Response('Not found', { status: 404 });
  };

  const dryRun = await runBackfillPublicMaterialCatalog({
    project: 'luyentap-pdf-qa-20261021',
    apply: false,
    token: 'test-token',
    fetchImpl: fetchMock,
  });
  assert.equal(dryRun.exitCode, 2);
  assert.deepEqual(dryRun.missingIds, ['thcs-1']);
  assert.deepEqual(dryRun.driftedIds, ['writing-1']);
  assert.equal(patchCalls, 0);

  const applied = await runBackfillPublicMaterialCatalog({
    project: 'luyentap-pdf-qa-20261021',
    apply: true,
    token: 'test-token',
    fetchImpl: fetchMock,
  });
  assert.equal(applied.exitCode, 0);
  assert.equal(applied.parityPercent, 100);
  assert.equal(applied.appliedCount, 2);
  assert.equal(patchCalls, 1);

  // Second run is strictly idempotent (0 writes, 100% parity)
  const rerun = await runBackfillPublicMaterialCatalog({
    project: 'luyentap-pdf-qa-20261021',
    apply: true,
    token: 'test-token',
    fetchImpl: fetchMock,
  });
  assert.equal(rerun.exitCode, 0);
  assert.equal(rerun.appliedCount, 0);
  assert.equal(patchCalls, 1);

  const checkDiff = diffPublicMaterialCatalog(db.tests, db.catalog);
  assert.equal(checkDiff.parityPercent, 100);
});
