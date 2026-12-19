#!/usr/bin/env node
// Audit by default. To repair, pass --project PROJECT --apply --confirm-project PROJECT.
// --only-verifiable with confirmed apply skips unresolved parents and still exits 2 if any remain.
// Exit 0 = verified, 2 = unresolved, 1 = usage/transport/consistency failure.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const origins = new Map([
  ['luyentap-pdf-qa-20261021', 'https://luyentap-pdf-qa-20261021-default-rtdb.asia-southeast1.firebasedatabase.app'],
  ['temp-a1437', 'https://temp-a1437-default-rtdb.firebaseio.com'],
]);
const maxWrites = 200; // One atomic commit. Never write a partial batch.
class AuditError extends Error {}
function check(condition, message) {
  if (!condition) throw new AuditError(message);
}

function parseArgs(argv) {
  const options = new Map();
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    check(['--project', '--confirm-project', '--apply', '--dry-run', '--only-verifiable'].includes(key) && !options.has(key),
      'Unknown or repeated option');
    options.set(key, key === '--project' || key === '--confirm-project' ? argv[++i] : true);
  }
  const project = options.get('--project');
  const apply = options.has('--apply');
  check(origins.has(project), 'Explicit supported --project required');
  check(apply ? !options.has('--dry-run') && options.get('--confirm-project') === project
    : !options.has('--confirm-project'), 'Apply requires --apply --confirm-project matching --project');
  const onlyVerifiable = options.has('--only-verifiable');
  check(!onlyVerifiable || apply, '--only-verifiable requires confirmed apply');
  return { project, apply, onlyVerifiable };
}

function activeToken() {
  const opts = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 30000 };
  const output = process.platform === 'win32'
    ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "& gcloud.cmd auth print-access-token --quiet; exit $LASTEXITCODE"], opts)
    : execFileSync('gcloud', ['auth', 'print-access-token', '--quiet'], opts);
  check(/^\S+$/u.test(output.trim()), 'No active gcloud token');
  return output.trim();
}

function transport(project, token, fetchImpl) {
  const root = `projects/${project}/databases/(default)/documents`;
  const base = `https://firestore.googleapis.com/v1/${root}`;
  async function request(url, body) {
    const res = await fetchImpl(url, {
      redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${token}`, 'x-goog-user-project': project, 'Content-Type': 'application/json' },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
    });
    check(res.ok, `Remote request failed (HTTP ${Number(res.status)})`);
    return res.json();
  }
  async function fence(expected) {
    const flags = origins.get(project) + '/system_flags/';
    const [epoch, lock] = await Promise.all([
      request(flags + 'restore_epoch.json'), request(flags + 'restore_in_progress.json'),
    ]);
    check(lock === false || lock === null, 'Restore lock active or invalid');
    check(epoch === null || (Number.isSafeInteger(epoch) && epoch >= 0), 'Invalid restore epoch');
    check(expected === undefined || expected === epoch, 'Restore epoch changed');
    return epoch;
  }
  async function list(collection, fields) {
    const docs = new Map();
    const tokens = new Set();
    const url = new URL(base + '/' + collection);
    url.searchParams.set('pageSize', '300');
    for (const field of fields) url.searchParams.append('mask.fieldPaths', field);
    const prefix = root + '/' + collection + '/';
    for (;;) {
      const page = await request(url.href);
      check(page && typeof page === 'object' && !Array.isArray(page) && !page.error
        && (page.documents === undefined || Array.isArray(page.documents)), 'Invalid Firestore page');
      for (const doc of page.documents ?? []) {
        check(typeof doc?.name === 'string' && doc.name.startsWith(prefix) && typeof doc.updateTime === 'string'
          && doc.updateTime.length > 0, 'Invalid Firestore document');
        const id = doc.name.slice(prefix.length);
        check(id && !id.includes('/') && !docs.has(id), 'Invalid or repeated document identity');
        docs.set(id, doc);
      }
      const next = page.nextPageToken;
      if (next === undefined || next === '') return docs;
      check(typeof next === 'string' && !tokens.has(next) && tokens.size < 10000, 'Invalid pagination');
      tokens.add(next);
      url.searchParams.set('pageToken', next);
    }
  }
  return { fence, list, post: (operation, body) => request(base + ':' + operation, body) };
}

const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(id);
async function audit(api) {
  const assignments = await api.list('homework_assignments', ['createdBy', 'id']);
  const submissions = await api.list('homework_submissions', ['homeworkId', 'teacherId']);
  // Embedded IDs are diagnostic only. They never participate in owner resolution.
  const embeddedIds = new Map();
  for (const assignment of assignments.values()) {
    const id = assignment.fields?.id?.stringValue;
    if (validId(id)) embeddedIds.set(id, (embeddedIds.get(id) ?? 0) + 1);
  }
  const missingParents = new Set();
  const counts = {
    assignments: assignments.size, submissions: submissions.size,
    correct: 0, missing: 0, mismatch: 0, invalidAssignmentOwner: 0, orphan: 0, ambiguous: 0,
    missingTeacherIdTotal: 0, malformedTeacherIdTotal: 0,
    orphanWithTeacherId: 0, orphanWithoutTeacherId: 0, orphanMalformedTeacherId: 0,
    distinctMissingParents: 0, missingParentsWithUniqueEmbeddedId: 0,
  };
  const repairs = [];
  for (const submission of submissions.values()) {
    const homeworkId = submission.fields?.homeworkId?.stringValue;
    const assignment = assignments.get(homeworkId);
    const owner = assignment?.fields?.createdBy?.stringValue;
    const teacher = submission.fields?.teacherId;
    const missing = teacher == null || Object.hasOwn(teacher, 'nullValue') || teacher.stringValue === '';
    const malformed = !missing && !validId(teacher.stringValue);
    if (missing) counts.missingTeacherIdTotal++;
    if (malformed) counts.malformedTeacherIdTotal++;
    if (!validId(homeworkId)) counts.ambiguous++;
    else if (!assignment) {
      counts.orphan++;
      missingParents.add(homeworkId);
      if (missing) counts.orphanWithoutTeacherId++;
      else if (malformed) counts.orphanMalformedTeacherId++;
      else counts.orphanWithTeacherId++;
    } else if (!validId(owner)) counts.invalidAssignmentOwner++;
    else if (teacher?.stringValue === owner) counts.correct++;
    else {
      if (missing) counts.missing++;
      else counts.mismatch++;
      repairs.push({ submission, assignment, owner });
    }
  }
  counts.distinctMissingParents = missingParents.size;
  counts.missingParentsWithUniqueEmbeddedId = [...missingParents].filter(id => embeddedIds.get(id) === 1).length;
  counts.unresolved = counts.submissions - counts.correct;
  return { counts, repairs };
}

async function commit(api, repairs, epoch) {
  const expected = new Map();
  const writes = repairs.map(({ submission, assignment, owner }) => {
    expected.set(submission.name, submission.updateTime);
    expected.set(assignment.name, assignment.updateTime);
    return {
      update: { name: submission.name, fields: { teacherId: { stringValue: owner } } },
      updateMask: { fieldPaths: ['teacherId'] },
      currentDocument: { updateTime: submission.updateTime },
    };
  });
  const { transaction } = await api.post('beginTransaction', { options: { readWrite: {} } });
  check(typeof transaction === 'string' && transaction, 'No transaction');
  let committed = false;
  try {
    // Read both documents inside the transaction. Reject drift since the dry plan.
    const rows = await api.post('batchGet', {
      documents: [...expected.keys()], transaction, mask: { fieldPaths: ['createdBy', 'homeworkId', 'teacherId'] },
    });
    check(Array.isArray(rows), 'Invalid transaction response');
    for (const { found } of rows) {
      check(found && expected.has(found.name) && expected.get(found.name) === found.updateTime,
        'Assignment or submission changed');
      expected.delete(found.name);
    }
    check(!expected.size, 'Incomplete transaction read');
    // Restore flags are RTDB-only. Fence immediately before the Firestore commit.
    await api.fence(epoch);
    const result = await api.post('commit', { transaction, writes });
    committed = true;
    check(result?.writeResults?.length === writes.length, 'Unverified commit');
  } finally {
    if (!committed) await api.post('rollback', { transaction }).catch(() => {});
  }
}

export async function run(argv, { getToken = activeToken, fetchImpl = fetch } = {}) {
  const { project, apply, onlyVerifiable } = parseArgs(argv);
  const api = transport(project, getToken(), fetchImpl);
  const epoch = await api.fence();
  const { counts, repairs } = await audit(api);
  await api.fence(epoch);
  const report = { project, mode: apply ? 'apply' : 'dry-run', onlyVerifiable, before: counts, written: 0 };
  if (apply && counts.unresolved) {
    if (!repairs.length || (!onlyVerifiable && repairs.length !== counts.unresolved)) report.blocked = 'Unresolved assignment references or owners';
    else if (repairs.length > maxWrites) report.blocked = 'Atomic repair limit exceeded';
    else {
      await commit(api, repairs, epoch);
      report.written = repairs.length;
      report.after = (await audit(api)).counts;
      await api.fence(epoch);
    }
  }
  return { report, exitCode: (report.after ?? counts).unresolved ? 2 : 0 };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  run(process.argv.slice(2)).then(({ report, exitCode }) => {
    console.log(JSON.stringify(report));
    process.exitCode = exitCode;
  }).catch(error => {
    // Do not print raw response bodies, CLI stderr, document names or request URLs.
    console.error(error instanceof AuditError ? error.message : 'Audit failed. Check access and rerun the dry-run.');
    process.exitCode = 1;
  });
}
