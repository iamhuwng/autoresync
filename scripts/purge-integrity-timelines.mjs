#!/usr/bin/env node
// Audit/dry-run by default. To purge expired documents, pass:
//   --project PROJECT --apply --confirm-project PROJECT
// Checks RTDB system_flags/restore_in_progress & restore_epoch before reading and before every commit.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ORIGINS = new Map([
  ['temp-a1437', 'https://temp-a1437-default-rtdb.firebaseio.com'],
  ['luyentap-pdf-qa-20261021', 'https://luyentap-pdf-qa-20261021-default-rtdb.asia-southeast1.firebasedatabase.app'],
]);
const COLLECTIONS = Object.freeze(['homework_integrity_timelines', 'homework_start_idempotency']);
const MAX_BATCH_WRITES = 500;
const MAX_SCANNED_PER_COLLECTION = 100_000;

function fail(message) {
  throw new Error(message);
}

function args(argv) {
  let project = null;
  let apply = false;
  let confirm = null;
  let now = Date.now();
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--project') project = argv[++i];
    else if (flag === '--apply') apply = true;
    else if (flag === '--confirm-project') confirm = argv[++i];
    else if (flag === '--now') now = Date.parse(argv[++i]);
    else if (flag === '--json') json = true;
    else fail(`Unknown argument: ${flag}`);
  }
  if (!ORIGINS.has(project)) fail('Explicit supported --project required.');
  if (!Number.isFinite(now)) fail('Invalid --now timestamp.');
  if (apply && confirm !== project) fail('--apply requires --confirm-project matching --project.');
  if (!apply && confirm !== null) fail('--confirm-project is only valid with --apply.');
  return { project, apply, now, json };
}

function token() {
  const out = process.platform === 'win32'
    ? execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', '& gcloud.cmd auth print-access-token --quiet; exit $LASTEXITCODE'],
      { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    )
    : execFileSync('gcloud', ['auth', 'print-access-token', '--quiet'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  if (!/^\S+$/u.test(out.trim())) fail('No active gcloud token.');
  return out.trim();
}

async function run(argv = process.argv.slice(2), deps = {}) {
  const options = args(argv);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? token;
  const accessToken = await getToken();
  const root = `projects/${options.project}/databases/(default)/documents`;
  const firestoreBase = `https://firestore.googleapis.com/v1/${root}`;
  const rtdbBase = ORIGINS.get(options.project);

  const request = async (url, method = 'GET', body) => {
    const response = await fetchImpl(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'x-goog-user-project': options.project,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) fail(`Remote request failed (HTTP ${Number(response.status)}).`);
    return response.json();
  };

  const fence = async (expectedEpoch) => {
    const [epoch, restoring] = await Promise.all([
      request(`${rtdbBase}/system_flags/restore_epoch.json`),
      request(`${rtdbBase}/system_flags/restore_in_progress.json`),
    ]);
    if (restoring !== false && restoring !== null) fail('Restore lock active or invalid.');
    if (epoch !== null && (!Number.isSafeInteger(epoch) || epoch < 0)) fail('Invalid restore epoch.');
    if (expectedEpoch !== undefined && epoch !== expectedEpoch) fail('Restore epoch changed.');
    return epoch;
  };

  const epoch = await fence();
  const results = {};

  for (const collection of COLLECTIONS) {
    let pageToken = '';
    const seenTokens = new Set();
    let scanned = 0;
    let expired = 0;
    let deleted = 0;
    const pendingDeletes = [];

    const flushDeletes = async () => {
      if (!options.apply || pendingDeletes.length === 0) return;
      while (pendingDeletes.length > 0) {
        const chunk = pendingDeletes.splice(0, MAX_BATCH_WRITES);
        await fence(epoch);
        await request(`${firestoreBase}:commit`, 'POST', {
          writes: chunk.map((name) => ({ delete: name })),
        });
        deleted += chunk.length;
      }
    };

    for (;;) {
      const url = new URL(`${firestoreBase}/${collection}`);
      url.searchParams.set('pageSize', String(MAX_BATCH_WRITES));
      url.searchParams.append('mask.fieldPaths', 'expireAt');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const page = await request(url.href);
      const docs = Array.isArray(page?.documents) ? page.documents : [];
      const expectedPrefix = `${root}/${collection}/`;

      for (const doc of docs) {
        scanned += 1;
        if (scanned > MAX_SCANNED_PER_COLLECTION) fail('Pagination ceiling exceeded.');
        const value = doc?.fields?.expireAt?.timestampValue;
        const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
        // expireAt stores the expiration deadline itself (e.g. startedAt + 90d, createdAt + 24h).
        if (Number.isFinite(parsed) && parsed <= options.now) {
          expired += 1;
          if (options.apply) {
            if (typeof doc?.name !== 'string' || !doc.name.startsWith(expectedPrefix)) {
              fail('Invalid Firestore document name in expiry scan.');
            }
            pendingDeletes.push(doc.name);
            if (pendingDeletes.length >= MAX_BATCH_WRITES) {
              await flushDeletes();
            }
          }
        }
      }

      const next = page?.nextPageToken;
      if (!next) break;
      if (typeof next !== 'string' || seenTokens.has(next)) fail('Invalid pagination token.');
      seenTokens.add(next);
      pageToken = next;
    }

    await flushDeletes();
    results[collection] = {
      scanned,
      expired,
      deleted,
      cutoff: new Date(options.now).toISOString(),
    };
  }

  await fence(epoch);
  return {
    status: options.apply ? 'APPLIED' : 'DRY_RUN',
    project: options.project,
    now: new Date(options.now).toISOString(),
    collections: results,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  run().then((result) => {
    console.log(JSON.stringify(result));
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : 'Purge failed.');
    process.exitCode = 1;
  });
}

export { args, run };
