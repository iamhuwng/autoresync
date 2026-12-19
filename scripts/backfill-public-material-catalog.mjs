#!/usr/bin/env node
// Audit by default (100% parity check between public tests/ and material_catalog/material_summary_indexes/v1/by_visibility/public).
// To backfill missing/drifted entries idempotently, pass --project PROJECT --apply --confirm-project PROJECT.
// Exit 0 = 100% parity verified, 2 = missing/drifted entries remain, 1 = usage/transport/consistency failure.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ORIGINS = new Map([
  ['luyentap-pdf-qa-20261021', 'https://luyentap-pdf-qa-20261021-default-rtdb.asia-southeast1.firebasedatabase.app'],
  ['temp-a1437', 'https://temp-a1437-default-rtdb.firebaseio.com'],
]);
const PUBLIC_INDEX_PATH = 'material_catalog/material_summary_indexes/v1/by_visibility/public';
const FORBIDDEN_KEY_FIELDS = new Set([
  'correctAnswer',
  'correctAnswers',
  'modelAnswer',
  'modelAnswers',
  'rubricNotes',
  'explanation',
  'sections',
  'questions',
  'tasks',
]);
const SAFE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;

class CatalogBackfillError extends Error {}

function check(condition, message) {
  if (!condition) throw new CatalogBackfillError(message);
}

export function parseArgs(argv) {
  const options = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    check(
      ['--project', '--confirm-project', '--apply', '--dry-run'].includes(key) && !options.has(key),
      `Unknown or repeated option: ${String(key)}`,
    );
    options.set(key, key === '--project' || key === '--confirm-project' ? argv[++i] : true);
  }
  const project = options.get('--project');
  const apply = options.has('--apply');
  check(ORIGINS.has(project), 'Explicit supported --project required');
  check(
    apply
      ? !options.has('--dry-run') && options.get('--confirm-project') === project
      : !options.has('--confirm-project'),
    'Apply requires --apply --confirm-project matching --project',
  );
  return { project, apply };
}

function activeToken() {
  const opts = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 30000 };
  const output = process.platform === 'win32'
    ? execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', '& gcloud.cmd auth print-access-token --quiet; exit $LASTEXITCODE'],
      opts,
    )
    : execFileSync('gcloud', ['auth', 'print-access-token', '--quiet'], opts);
  check(/^\S+$/u.test(output.trim()), 'No active gcloud token');
  return output.trim();
}

function toIsoTimestamp(value) {
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return new Date(value).toISOString();
  return '1970-01-01T00:00:00.000Z';
}

export function buildPublicMaterialSummary(testId, test) {
  if (!test || typeof test !== 'object' || test.isPublic !== true) return null;
  if (!SAFE_KEY_PATTERN.test(testId)) return null;

  const rawSkill = String(test.skillType ?? test.skill ?? '').trim().toLowerCase();
  const isReadingV2 = test.deliveryEngine === 'reading-v2' || test.testType === 'ReadingV2';
  const isListeningV2 = test.engine === 'listening-v2'
    || test.materialKind === 'listening-v2-full-test'
    || test.materialKind === 'listening-v2-part';
  const isThcs = test.testType === 'THCS-THPT' || test.type === 'THCS-THPT';

  // Retired Reading V1 tests are intentionally excluded from public catalog parity.
  if (!isThcs && !isReadingV2 && rawSkill === 'reading') {
    return null;
  }
  if (isReadingV2 || isListeningV2) {
    // Reading V2 & Listening V2 manage their own published summary lifecycles via dedicated metadata roots.
    return null;
  }

  const producerId = isThcs
    ? 'thcs-thpt'
    : rawSkill === 'writing'
      ? 'writing'
      : rawSkill === 'listening'
        ? 'listening'
        : 'generic-test';
  const materialKind = isThcs
    ? 'thcs-thpt-test'
    : rawSkill === 'writing'
      ? 'writing-prompt'
      : rawSkill === 'listening'
        ? 'listening-part'
        : 'full-test';
  const skillId = isThcs ? 'thcs' : (rawSkill || 'listening');
  const primaryTestTypeId = isThcs ? 'thcs-thpt' : 'ielts';
  const metadata = test.metadata && typeof test.metadata === 'object' ? test.metadata : {};
  const title = String(test.title || metadata.title || 'Untitled Test').trim() || 'Untitled Test';
  const ownerId = String(test.ownerId || test.createdBy || 'system').trim() || 'system';
  const durationMinutes = Number(test.duration ?? metadata.duration);
  const questionCount = Number(test.questionCount ?? metadata.questionCount ?? 0);
  const tags = Array.isArray(metadata.tags)
    ? metadata.tags.filter((tag) => typeof tag === 'string' && tag.trim()).map((tag) => tag.trim())
    : [];

  const summary = {
    schemaVersion: 1,
    materialId: testId,
    producerId,
    materialKind,
    surfaceFamily: 'assessment',
    ownerId,
    title,
    ...(typeof metadata.description === 'string' && metadata.description.trim()
      ? { description: metadata.description.trim() }
      : {}),
    visibility: 'public',
    lifecycleState: 'active',
    skillId,
    primaryTestTypeId,
    testTypeIds: [primaryTestTypeId],
    testTypeMembership: { [primaryTestTypeId]: true },
    tags,
    questionCount: Number.isFinite(questionCount) && questionCount >= 0 ? Math.floor(questionCount) : 0,
    ...(Number.isFinite(durationMinutes) && durationMinutes > 0 ? { durationMinutes: Math.floor(durationMinutes) } : {}),
    updatedAt: toIsoTimestamp(test.updatedAt ?? test.publishedAt ?? test.createdAt),
    ...(isThcs && Number.isFinite(Number(metadata.gradeLevel ?? metadata.grade))
      ? { gradeLevel: Number(metadata.gradeLevel ?? metadata.grade) }
      : {}),
    ...(isThcs && typeof metadata.examType === 'string' && metadata.examType.trim()
      ? { examType: metadata.examType.trim() }
      : {}),
  };

  return summary;
}

export function hasForbiddenAnswerKeyField(record) {
  if (!record || typeof record !== 'object') return false;
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_KEY_FIELDS.has(key)) return true;
  }
  return false;
}

export function diffPublicMaterialCatalog(publicTestsMap, existingCatalogMap) {
  const expected = new Map();
  for (const [testId, rawTest] of Object.entries(publicTestsMap ?? {})) {
    const summary = buildPublicMaterialSummary(testId, rawTest);
    if (summary) expected.set(testId, summary);
  }

  const missingIds = [];
  const driftedIds = [];
  const patchUpdates = {};

  for (const [materialId, desired] of expected.entries()) {
    const current = existingCatalogMap?.[materialId];
    if (!current || typeof current !== 'object') {
      missingIds.push(materialId);
      patchUpdates[materialId] = desired;
      continue;
    }
    const drifted = current.visibility !== 'public'
      || current.lifecycleState !== 'active'
      || current.title !== desired.title
      || current.producerId !== desired.producerId
      || current.materialKind !== desired.materialKind
      || current.skillId !== desired.skillId
      || hasForbiddenAnswerKeyField(current);
    if (drifted) {
      driftedIds.push(materialId);
      patchUpdates[materialId] = desired;
    }
  }

  const totalExpected = expected.size;
  const matched = totalExpected - missingIds.length - driftedIds.length;
  const parityPercent = totalExpected === 0 ? 100 : Math.round((matched / totalExpected) * 10000) / 100;

  return {
    totalExpected,
    matched,
    missingIds,
    driftedIds,
    parityPercent,
    patchUpdates,
  };
}

export async function runBackfillPublicMaterialCatalog({
  project,
  apply = false,
  token,
  fetchImpl = globalThis.fetch,
}) {
  check(ORIGINS.has(project), `Unsupported project: ${String(project)}`);
  const baseUrl = ORIGINS.get(project);
  const authToken = token || activeToken();

  const rtdbRequest = async (pathWithQuery, init = {}) => {
    const res = await fetchImpl(`${baseUrl}/${pathWithQuery}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      ...init,
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
    check(res.ok, `RTDB request failed (${res.status}) for ${pathWithQuery}`);
    return res.json();
  };

  const readFence = async (expectedEpoch) => {
    const [epoch, lock] = await Promise.all([
      rtdbRequest('system_flags/restore_epoch.json'),
      rtdbRequest('system_flags/restore_in_progress.json'),
    ]);
    check(lock === false || lock === null, 'Restore lock active or invalid');
    check(epoch === null || (Number.isSafeInteger(epoch) && epoch >= 0), 'Invalid restore epoch');
    check(expectedEpoch === undefined || expectedEpoch === epoch, 'Restore epoch changed mid-run');
    return epoch;
  };

  const epochBefore = await readFence();
  const [publicTests, existingCatalog] = await Promise.all([
    rtdbRequest('tests.json?orderBy=%22isPublic%22&equalTo=true'),
    rtdbRequest(`${PUBLIC_INDEX_PATH}.json`),
  ]);

  const report = diffPublicMaterialCatalog(publicTests ?? {}, existingCatalog ?? {});
  const pendingWrites = Object.keys(report.patchUpdates).length;

  if (!apply || pendingWrites === 0) {
    return {
      mode: apply ? 'apply' : 'dry-run',
      project,
      appliedCount: 0,
      ...report,
      exitCode: pendingWrites === 0 ? 0 : 2,
    };
  }

  await readFence(epochBefore);
  await rtdbRequest(`${PUBLIC_INDEX_PATH}.json`, {
    method: 'PATCH',
    body: JSON.stringify(report.patchUpdates),
  });
  await readFence(epochBefore);

  const afterCatalog = await rtdbRequest(`${PUBLIC_INDEX_PATH}.json`);
  const verified = diffPublicMaterialCatalog(publicTests ?? {}, afterCatalog ?? {});
  const remaining = verified.missingIds.length + verified.driftedIds.length;

  return {
    mode: 'apply',
    project,
    appliedCount: pendingWrites,
    ...verified,
    exitCode: remaining === 0 ? 0 : 2,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = await runBackfillPublicMaterialCatalog(args);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
