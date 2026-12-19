import test from 'node:test';
import assert from 'node:assert/strict';
import { args, run } from '../purge-integrity-timelines.mjs';

const PROJECT = 'luyentap-pdf-qa-20261021';
const DOC_PREFIX = `projects/${PROJECT}/databases/(default)/documents`;

test('requires an allowlisted project and defaults to dry-run', () => {
  assert.equal(args(['--project', 'temp-a1437']).apply, false);
  assert.throws(() => args(['--project', 'prod']), /supported/);
  assert.throws(() => args(['--project', 'temp-a1437', '--apply']), /confirm-project/);
  assert.throws(() => args(['--project', 'temp-a1437', '--confirm-project', 'temp-a1437']), /only valid with --apply/);
});

test('dry-run compares expireAt directly against --now, masks reads, checks restore fence, and never writes', async () => {
  const calls = [];
  const result = await run(['--project', PROJECT, '--now', '2026-12-18T00:00:00Z'], {
    getToken: async () => 'fake',
    fetchImpl: async (url, init) => {
      const href = String(url);
      calls.push({ url: href, method: init.method });
      if (href.endsWith('/restore_epoch.json')) return { ok: true, async json() { return 3; } };
      if (href.endsWith('/restore_in_progress.json')) return { ok: true, async json() { return false; } };
      if (href.includes('/homework_integrity_timelines')) {
        return {
          ok: true,
          async json() {
            return {
              documents: [
                // Already expired by 1 day (startedAt + 90d <= now)
                { name: `${DOC_PREFIX}/homework_integrity_timelines/exp-1`, fields: { expireAt: { timestampValue: '2026-12-17T00:00:00Z' } } },
                // Still active (expires tomorrow)
                { name: `${DOC_PREFIX}/homework_integrity_timelines/live-1`, fields: { expireAt: { timestampValue: '2026-12-19T00:00:00Z' } } },
              ],
            };
          },
        };
      }
      return {
        ok: true,
        async json() {
          return {
            documents: [
              { name: `${DOC_PREFIX}/homework_start_idempotency/idem-1`, fields: { expireAt: { timestampValue: '2026-12-18T00:00:00Z' } } },
            ],
          };
        },
      };
    },
  });

  assert.equal(result.status, 'DRY_RUN');
  assert.equal(result.collections.homework_integrity_timelines.scanned, 2);
  assert.equal(result.collections.homework_integrity_timelines.expired, 1);
  assert.equal(result.collections.homework_integrity_timelines.deleted, 0);
  assert.equal(result.collections.homework_start_idempotency.expired, 1);
  assert.ok(calls.every((call) => call.method === 'GET'));
  assert.ok(calls.some((call) => call.url.includes('mask.fieldPaths=expireAt')));
});

test('apply deletes expired documents in paginated :commit batches and aborts when restore_in_progress is true', async () => {
  const commits = [];
  const applied = await run(
    ['--project', PROJECT, '--now', '2026-12-18T00:00:00Z', '--apply', '--confirm-project', PROJECT],
    {
      getToken: async () => 'fake',
      fetchImpl: async (url, init) => {
        const href = String(url);
        if (href.endsWith('/restore_epoch.json')) return { ok: true, async json() { return 5; } };
        if (href.endsWith('/restore_in_progress.json')) return { ok: true, async json() { return false; } };
        if (href.endsWith(':commit')) {
          commits.push(JSON.parse(init.body));
          return { ok: true, async json() { return { writeResults: [] }; } };
        }
        if (href.includes('/homework_integrity_timelines')) {
          return {
            ok: true,
            async json() {
              return {
                documents: [
                  { name: `${DOC_PREFIX}/homework_integrity_timelines/exp-1`, fields: { expireAt: { timestampValue: '2026-12-10T00:00:00Z' } } },
                ],
              };
            },
          };
        }
        return { ok: true, async json() { return { documents: [] }; } };
      },
    },
  );
  assert.equal(applied.status, 'APPLIED');
  assert.equal(applied.collections.homework_integrity_timelines.deleted, 1);
  assert.deepEqual(commits, [
    { writes: [{ delete: `${DOC_PREFIX}/homework_integrity_timelines/exp-1` }] },
  ]);

  await assert.rejects(
    run(['--project', PROJECT, '--apply', '--confirm-project', PROJECT], {
      getToken: async () => 'fake',
      fetchImpl: async (url) => {
        const href = String(url);
        if (href.endsWith('/restore_epoch.json')) return { ok: true, async json() { return 5; } };
        if (href.endsWith('/restore_in_progress.json')) return { ok: true, async json() { return true; } };
        throw new Error('should not query firestore while restoring');
      },
    }),
    /Restore lock active/,
  );
});
