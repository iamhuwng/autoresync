import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const PRODUCTION_FIREBASE_PROJECT = 'temp-a1437';
export const SPARE_FIREBASE_PROJECT = 'luyentap-pdf-qa-20261021';
export const PROJECT_DATABASE_URLS = Object.freeze({
  [PRODUCTION_FIREBASE_PROJECT]: 'https://temp-a1437-default-rtdb.firebaseio.com',
  [SPARE_FIREBASE_PROJECT]: 'https://luyentap-pdf-qa-20261021-default-rtdb.asia-southeast1.firebasedatabase.app',
});

export const DEFAULT_ERRORS_RETENTION_DAYS = 30;
export const DEFAULT_AUDIT_RETENTION_DAYS = 365;
export const DEFAULT_SYNTHETIC_MAX_AGE_MINUTES = 60;
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const DEFAULT_AUDIT_BATCH_SIZE = 500;
export const DEFAULT_AUDIT_MAX_BATCHES = 20;
export const DEFAULT_AUDIT_SCAN_PAGE_SIZE = 500;
export const DEFAULT_AUDIT_SCAN_MAX_PAGES = 200;

const DATE_BUCKET_RE = /^\d{4}-\d{2}-\d{2}$/u;
const INVALID_RTDB_KEY_RE = /[/.#$[\]?\s]/u;
const ALLOWED_SYNTHETIC_ROOT_PREFIXES = Object.freeze([
  'test_results/',
  'reading_v2/results/',
  'reading_v2/review_indexes/',
  'test_results_by_session/',
  'test_results_by_student/',
  'test_results_solo_practice_by_student/',
  'reading_v2/attempts/',
]);
const FORBIDDEN_SYNTHETIC_ROOT_PREFIXES = Object.freeze([
  'game_sessions/',
  'teacher_result_keys/',
  'test_results_by_course/',
  'test_results_by_class/',
]);

function parsePositiveInteger(raw, flagName) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    throw new Error(`Missing value for ${flagName}.`);
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${flagName} must be a positive integer.`);
  }
  return value;
}

export function resolveDatabaseUrl(project) {
  if (typeof project !== 'string' || !Object.prototype.hasOwnProperty.call(PROJECT_DATABASE_URLS, project)) {
    throw new Error(
      `Unsupported --project "${project ?? ''}". Expected one of: ${Object.keys(PROJECT_DATABASE_URLS).join(', ')}.`,
    );
  }
  return PROJECT_DATABASE_URLS[project];
}

export function parseTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function computeRetentionCutoffs({
  now = new Date(),
  errorsRetentionDays = DEFAULT_ERRORS_RETENTION_DAYS,
  auditRetentionDays = DEFAULT_AUDIT_RETENTION_DAYS,
  syntheticMaxAgeMinutes = DEFAULT_SYNTHETIC_MAX_AGE_MINUTES,
} = {}) {
  const nowDate = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) {
    throw new Error('Invalid --now timestamp; expected a valid ISO-8601 date string.');
  }
  const nowMs = nowDate.getTime();
  const errorsCutoffMs = nowMs - errorsRetentionDays * 24 * 60 * 60 * 1000;
  const auditCutoffMs = nowMs - auditRetentionDays * 24 * 60 * 60 * 1000;
  const syntheticCutoffMs = nowMs - syntheticMaxAgeMinutes * 60 * 1000;

  return {
    nowIso: nowDate.toISOString(),
    nowMs,
    errorsDateCutoff: new Date(errorsCutoffMs).toISOString().slice(0, 10),
    auditCutoffIso: new Date(auditCutoffMs).toISOString(),
    auditCutoffMs,
    syntheticCutoffIso: new Date(syntheticCutoffMs).toISOString(),
    syntheticCutoffMs,
  };
}

export function parsePurgeArgs(argv = []) {
  let project = null;
  let dryRun = false;
  let snapshotCounts = false;
  let scrubAuditEmails = false;
  let syntheticUid = null;
  let confirmProductionPurge = false;
  let now = null;
  let errorsRetentionDays = DEFAULT_ERRORS_RETENTION_DAYS;
  let auditRetentionDays = DEFAULT_AUDIT_RETENTION_DAYS;
  let syntheticMaxAgeMinutes = DEFAULT_SYNTHETIC_MAX_AGE_MINUTES;
  let json = false;

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--project') {
      project = argv[++index];
      if (!project || project.startsWith('--')) throw new Error('Missing value for --project.');
    } else if (flag === '--dry-run') {
      dryRun = true;
    } else if (flag === '--snapshot-counts') {
      snapshotCounts = true;
    } else if (flag === '--scrub-audit-emails') {
      scrubAuditEmails = true;
    } else if (flag === '--synthetic-uid') {
      syntheticUid = argv[++index];
      if (!syntheticUid || syntheticUid.startsWith('--')) throw new Error('Missing value for --synthetic-uid.');
    } else if (flag === '--confirm-production-purge') {
      confirmProductionPurge = true;
    } else if (flag === '--now') {
      now = argv[++index];
      if (!now || now.startsWith('--')) throw new Error('Missing value for --now.');
    } else if (flag === '--errors-retention-days') {
      errorsRetentionDays = parsePositiveInteger(argv[++index], '--errors-retention-days');
    } else if (flag === '--audit-retention-days') {
      auditRetentionDays = parsePositiveInteger(argv[++index], '--audit-retention-days');
    } else if (flag === '--synthetic-max-age-minutes') {
      syntheticMaxAgeMinutes = parsePositiveInteger(argv[++index], '--synthetic-max-age-minutes');
    } else if (flag === '--json') {
      json = true;
    } else {
      throw new Error(`Unknown argument: ${flag}`);
    }
  }

  if (!project) {
    throw new Error(`--project is required (${Object.keys(PROJECT_DATABASE_URLS).join(' | ')}).`);
  }
  const databaseUrl = resolveDatabaseUrl(project);

  if (syntheticUid !== null) {
    const trimmed = syntheticUid.trim();
    if (!trimmed || INVALID_RTDB_KEY_RE.test(trimmed)) {
      throw new Error('Invalid --synthetic-uid value.');
    }
    syntheticUid = trimmed;
  }

  if (now !== null) {
    const parsed = new Date(now);
    if (!Number.isFinite(parsed.getTime())) {
      throw new Error('Invalid --now timestamp; expected a valid ISO-8601 date string.');
    }
  }

  return {
    project,
    databaseUrl,
    dryRun,
    snapshotCounts,
    scrubAuditEmails,
    syntheticUid,
    confirmProductionPurge,
    now,
    errorsRetentionDays,
    auditRetentionDays,
    syntheticMaxAgeMinutes,
    json,
  };
}

export function assertPurgeSafety(options) {
  const databaseUrl = resolveDatabaseUrl(options.project);
  const readOnly = options.dryRun === true || options.snapshotCounts === true;
  if (options.project === PRODUCTION_FIREBASE_PROJECT && !readOnly && options.confirmProductionPurge !== true) {
    throw new Error(
      `Refusing live retention purge on production project ${PRODUCTION_FIREBASE_PROJECT} without --confirm-production-purge (or use --dry-run / --snapshot-counts).`,
    );
  }
  if (options.syntheticUid !== undefined && options.syntheticUid !== null) {
    if (typeof options.syntheticUid !== 'string' || !options.syntheticUid.trim() || INVALID_RTDB_KEY_RE.test(options.syntheticUid.trim())) {
      throw new Error('Invalid syntheticUid value.');
    }
  }
  return databaseUrl;
}

export function resolveGoogleAccessToken({
  env = process.env,
  exec = execFileSync,
  platform = process.platform,
} = {}) {
  const envToken = env?.GOOGLE_OAUTH_ACCESS_TOKEN?.trim();
  if (envToken) {
    return envToken;
  }
  if (env?.GITHUB_ACTIONS === 'true') {
    throw new Error('GOOGLE_OAUTH_ACCESS_TOKEN is required when running in GitHub Actions.');
  }
  const commandEnv = { ...env, CLOUDSDK_CORE_CHECK_GCE_METADATA: 'false' };
  const output = platform === 'win32'
    ? exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "& gcloud.cmd 'auth' 'print-access-token'"], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30_000,
      env: commandEnv,
    })
    : exec('gcloud', ['auth', 'print-access-token'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30_000,
      env: commandEnv,
    });
  const token = String(output ?? '').trim();
  if (!token) {
    throw new Error('Google OAuth access token is unavailable from gcloud auth print-access-token.');
  }
  return token;
}

function sanitizePathForError(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return 'rtdb-request';
  }
}

function createRtdbClient({ databaseUrl, token, fetchImpl, readOnly, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS }) {
  const expectedOrigin = new URL(databaseUrl).origin;
  let writesPerformed = 0;

  async function request(pathWithQuery, { method = 'GET', body } = {}) {
    if (readOnly && method !== 'GET') {
      throw new Error(`Refusing non-GET RTDB operation (${method}) while running in read-only mode.`);
    }
    const url = new URL(pathWithQuery, `${databaseUrl}/`);
    if (url.origin !== expectedOrigin) {
      throw new Error('Refusing RTDB request outside the validated database origin.');
    }
    const headers = {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    };
    const signal = AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await fetchImpl(url.toString(), {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal,
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new Error(`RTDB ${method} timed out after ${timeoutMs}ms: ${sanitizePathForError(url)}`, { cause: error });
      }
      throw error;
    }
    if (response.url) {
      const responseOrigin = new URL(response.url).origin;
      if (responseOrigin !== expectedOrigin) {
        throw new Error(`Refusing redirected RTDB response from unexpected origin: ${sanitizePathForError(url)}`);
      }
    }
    const text = await response.text();
    if (!response.ok) {
      // Never include raw response payloads in errors in case a database record contained PII.
      throw new Error(`RTDB ${method} ${sanitizePathForError(url)} failed (HTTP ${response.status}).`);
    }
    if (method !== 'GET') {
      writesPerformed += 1;
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`RTDB ${method} ${sanitizePathForError(url)} returned invalid JSON.`);
    }
  }

  return {
    get: pathWithQuery => request(pathWithQuery, { method: 'GET' }),
    del: pathWithQuery => request(pathWithQuery, { method: 'DELETE' }),
    patch: (pathWithQuery, payload) => request(pathWithQuery, { method: 'PATCH', body: payload }),
    getWritesPerformed: () => writesPerformed,
  };
}

export function classifyErrorDateBuckets(shallowKeys, errorsDateCutoff) {
  const keys = shallowKeys && typeof shallowKeys === 'object' ? Object.keys(shallowKeys) : [];
  const expired = [];
  const retained = [];
  const ignoredNonDate = [];

  for (const key of keys) {
    if (!DATE_BUCKET_RE.test(key)) {
      ignoredNonDate.push(key);
    } else if (key < errorsDateCutoff) {
      expired.push(key);
    } else {
      retained.push(key);
    }
  }

  expired.sort();
  retained.sort();
  ignoredNonDate.sort();
  return { expired, retained, ignoredNonDate };
}

export function isAuditEntryExpired(entry, auditCutoffMs) {
  if (!entry || typeof entry !== 'object') return false;
  if (typeof entry.timestamp !== 'string' || !entry.timestamp.trim()) return false;
  const parsed = Date.parse(entry.timestamp);
  return Number.isFinite(parsed) && parsed < auditCutoffMs;
}

export function detectAuditEmailFields(entry) {
  if (!entry || typeof entry !== 'object') {
    return { hasDetailsEmail: false, hasTopLevelEmail: false };
  }
  const hasDetailsEmail = Boolean(
    entry.details
    && typeof entry.details === 'object'
    && !Array.isArray(entry.details)
    && Object.prototype.hasOwnProperty.call(entry.details, 'email'),
  );
  const hasTopLevelEmail = Object.prototype.hasOwnProperty.call(entry, 'email');
  return { hasDetailsEmail, hasTopLevelEmail };
}

async function scanAuditLogsByKey(client, {
  pageSize = DEFAULT_AUDIT_SCAN_PAGE_SIZE,
  maxPages = DEFAULT_AUDIT_SCAN_MAX_PAGES,
  onPage,
}) {
  let cursorKey = null;
  let pages = 0;
  let scannedEntries = 0;
  let truncated = false;

  while (pages < maxPages) {
    const query = cursorKey === null
      ? `/audit_logs.json?orderBy=%22%24key%22&limitToFirst=${pageSize}`
      : `/audit_logs.json?orderBy=%22%24key%22&startAt=${encodeURIComponent(JSON.stringify(cursorKey))}&limitToFirst=${pageSize + 1}`;
    const pageData = await client.get(query);
    if (!pageData || typeof pageData !== 'object') {
      break;
    }
    const sortedKeys = Object.keys(pageData).sort();
    if (sortedKeys.length === 0) {
      break;
    }
    const newEntries = [];
    for (const key of sortedKeys) {
      if (cursorKey !== null && key === cursorKey) continue;
      newEntries.push([key, pageData[key]]);
    }
    pages += 1;
    if (newEntries.length === 0) {
      break;
    }
    scannedEntries += newEntries.length;
    await onPage(newEntries);
    const nextCursor = newEntries[newEntries.length - 1][0];
    const expectedFullPage = cursorKey === null ? pageSize : pageSize + 1;
    if (sortedKeys.length < expectedFullPage) {
      break;
    }
    cursorKey = nextCursor;
    if (pages >= maxPages) {
      truncated = true;
    }
  }

  return { pages, scannedEntries, truncated };
}

async function purgeReportsEvents(client, { dryRun }) {
  const shallow = await client.get('/reports/events.json?shallow=true');
  const plannedKeyCount = shallow && typeof shallow === 'object' ? Object.keys(shallow).length : 0;
  let deleted = false;
  if (plannedKeyCount > 0 && !dryRun) {
    await client.del('/reports/events.json');
    deleted = true;
  }
  return { plannedKeyCount, deleted };
}

async function purgeReportsErrors(client, { errorsDateCutoff, dryRun }) {
  const shallow = await client.get('/reports/errors.json?shallow=true');
  const { expired, retained, ignoredNonDate } = classifyErrorDateBuckets(shallow, errorsDateCutoff);
  let deletedDateBucketCount = 0;
  if (expired.length > 0 && !dryRun) {
    const patchPayload = Object.fromEntries(expired.map(dateKey => [dateKey, null]));
    await client.patch('/reports/errors.json', patchPayload);
    deletedDateBucketCount = expired.length;
  }
  return {
    totalDateBuckets: expired.length + retained.length,
    expiredDateBucketCount: expired.length,
    expiredDateBuckets: expired,
    retainedDateBucketCount: retained.length,
    ignoredNonDateKeyCount: ignoredNonDate.length,
    deletedDateBucketCount,
  };
}

async function purgeAuditLogsRetention(client, {
  auditCutoffIso,
  auditCutoffMs,
  dryRun,
  batchSize = DEFAULT_AUDIT_BATCH_SIZE,
  maxBatches = DEFAULT_AUDIT_MAX_BATCHES,
}) {
  let batchesExecuted = 0;
  let matchedExpiredCount = 0;
  let deletedCount = 0;
  let reachedBatchLimit = false;
  const seenDryRunKeys = new Set();
  let dryRunStartAt = null;

  while (batchesExecuted < maxBatches) {
    const queryLimit = dryRun && dryRunStartAt !== null ? batchSize + 1 : batchSize;
    const params = [
      'orderBy=%22timestamp%22',
      ...(dryRun && dryRunStartAt !== null ? [`startAt=${encodeURIComponent(JSON.stringify(dryRunStartAt))}`] : []),
      `endAt=${encodeURIComponent(JSON.stringify(auditCutoffIso))}`,
      `limitToFirst=${queryLimit}`,
    ];
    const batchData = await client.get(`/audit_logs.json?${params.join('&')}`);
    if (!batchData || typeof batchData !== 'object') {
      break;
    }
    const entries = Object.entries(batchData);
    if (entries.length === 0) {
      break;
    }

    const expiredIds = [];
    let highestTimestamp = null;
    for (const [id, entry] of entries) {
      if (typeof entry?.timestamp === 'string' && (highestTimestamp === null || entry.timestamp > highestTimestamp)) {
        highestTimestamp = entry.timestamp;
      }
      if (!isAuditEntryExpired(entry, auditCutoffMs)) {
        continue;
      }
      if (dryRun) {
        if (seenDryRunKeys.has(id)) continue;
        seenDryRunKeys.add(id);
      }
      expiredIds.push(id);
    }

    if (expiredIds.length === 0) {
      break;
    }

    batchesExecuted += 1;
    matchedExpiredCount += expiredIds.length;

    if (!dryRun) {
      const patchPayload = Object.fromEntries(expiredIds.map(id => [id, null]));
      await client.patch('/audit_logs.json', patchPayload);
      deletedCount += expiredIds.length;
    }

    if (entries.length < queryLimit) {
      break;
    }
    if (dryRun) {
      if (highestTimestamp === null || highestTimestamp === dryRunStartAt) {
        reachedBatchLimit = true;
        break;
      }
      dryRunStartAt = highestTimestamp;
    }
    if (batchesExecuted >= maxBatches) {
      reachedBatchLimit = true;
    }
  }

  return {
    batchesExecuted,
    maxBatches,
    matchedExpiredCount,
    deletedCount,
    reachedBatchLimit,
  };
}

async function scrubAuditLogEmails(client, {
  dryRun,
  pageSize = DEFAULT_AUDIT_SCAN_PAGE_SIZE,
  maxPages = DEFAULT_AUDIT_SCAN_MAX_PAGES,
}) {
  let entriesWithEmail = 0;
  let detailsEmailFields = 0;
  let topLevelEmailFields = 0;
  let scrubbedFields = 0;
  let batchesExecuted = 0;

  const { scannedEntries, truncated } = await scanAuditLogsByKey(client, {
    pageSize,
    maxPages,
    onPage: async entries => {
      const patchPayload = {};
      for (const [id, entry] of entries) {
        const { hasDetailsEmail, hasTopLevelEmail } = detectAuditEmailFields(entry);
        if (!hasDetailsEmail && !hasTopLevelEmail) continue;
        entriesWithEmail += 1;
        if (hasDetailsEmail) {
          patchPayload[`${id}/details/email`] = null;
          detailsEmailFields += 1;
        }
        if (hasTopLevelEmail) {
          patchPayload[`${id}/email`] = null;
          topLevelEmailFields += 1;
        }
      }
      const fieldKeys = Object.keys(patchPayload);
      if (fieldKeys.length > 0 && !dryRun) {
        for (let offset = 0; offset < fieldKeys.length; offset += pageSize) {
          const chunkKeys = fieldKeys.slice(offset, offset + pageSize);
          const chunkPayload = Object.fromEntries(chunkKeys.map(key => [key, null]));
          await client.patch('/audit_logs.json', chunkPayload);
          batchesExecuted += 1;
          scrubbedFields += chunkKeys.length;
        }
      }
    },
  });

  return {
    enabled: true,
    scannedEntries,
    entriesWithEmail,
    detailsEmailFields,
    topLevelEmailFields,
    scrubbedFields,
    batchesExecuted,
    truncated,
  };
}

export function assertSyntheticResultIsSoloPractice(resultId, resultRecord, indexRow, syntheticUid) {
  const indexSession = indexRow?.sessionCode ?? null;
  if (indexSession && indexSession !== 'reading-v2') {
    throw new Error(
      `Aborting synthetic probe cleanup: student index row for result ${resultId} references non-solo sessionCode "${indexSession}".`,
    );
  }
  if (!resultRecord) {
    return indexSession || 'reading-v2';
  }
  if (typeof resultRecord !== 'object' || Array.isArray(resultRecord)) {
    throw new Error(`Aborting synthetic probe cleanup: test_results/${resultId} is not a valid object.`);
  }
  if (resultRecord.studentId !== undefined && resultRecord.studentId !== syntheticUid) {
    throw new Error(`Aborting synthetic probe cleanup: test_results/${resultId} belongs to a different studentId.`);
  }
  const sessionCode = resultRecord.sessionCode ?? indexSession ?? null;
  if (sessionCode && sessionCode !== 'reading-v2') {
    throw new Error(
      `Aborting synthetic probe cleanup: test_results/${resultId} references non-solo sessionCode "${sessionCode}".`,
    );
  }
  const visibility = resultRecord.visibility;
  if (!visibility || typeof visibility !== 'object' || visibility.contextType !== 'solo_practice') {
    throw new Error(
      `Aborting synthetic probe cleanup: test_results/${resultId} is not strictly visibility.contextType === 'solo_practice'.`,
    );
  }
  if (
    visibility.visibilityOwnerTeacherId
    || visibility.classId
    || visibility.courseId
    || visibility.homeworkId
    || (visibility.sessionCode && visibility.sessionCode !== 'reading-v2')
  ) {
    throw new Error(
      `Aborting synthetic probe cleanup: test_results/${resultId} has teacher, class, course, homework, or non-solo visibility metadata.`,
    );
  }
  if (resultRecord.classId || resultRecord.courseId || resultRecord.moduleId) {
    throw new Error(
      `Aborting synthetic probe cleanup: test_results/${resultId} references classId, courseId, or moduleId.`,
    );
  }
  const context = resultRecord.context;
  if (context && typeof context === 'object') {
    const allowedContextTypes = new Set(['solo_practice', 'solo-practice']);
    if (context.type && !allowedContextTypes.has(context.type)) {
      throw new Error(
        `Aborting synthetic probe cleanup: test_results/${resultId} has non-solo context.type "${context.type}".`,
      );
    }
    if (
      context.selectedTeacherId
      || context.classId
      || context.courseId
      || context.homeworkId
      || context.assignment
      || (context.sessionCode && context.sessionCode !== 'reading-v2')
    ) {
      throw new Error(
        `Aborting synthetic probe cleanup: test_results/${resultId} carries teacher/class/course/homework/session context.`,
      );
    }
  }
  return sessionCode || 'reading-v2';
}

export function assertSyntheticAttemptIsSoloPractice(attemptId, attemptRow, syntheticUid) {
  if (!attemptRow || typeof attemptRow !== 'object' || Array.isArray(attemptRow)) {
    throw new Error(`Aborting synthetic probe cleanup: reading_v2/attempts/${attemptId} is not a valid object.`);
  }
  if (attemptRow.studentId !== undefined && attemptRow.studentId !== syntheticUid) {
    throw new Error(`Aborting synthetic probe cleanup: reading_v2/attempts/${attemptId} belongs to a different studentId.`);
  }
  if (attemptRow.sessionCode) {
    throw new Error(
      `Aborting synthetic probe cleanup: reading_v2/attempts/${attemptId} references non-empty sessionCode "${attemptRow.sessionCode}".`,
    );
  }
  const context = attemptRow.context;
  if (
    !context
    || typeof context !== 'object'
    || context.mode !== 'solo-practice'
    || context.sessionCode
    || context.classId
    || context.courseId
    || context.homeworkId
    || context.selectedTeacherId
  ) {
    throw new Error(
      `Aborting synthetic probe cleanup: reading_v2/attempts/${attemptId} is not strictly solo-practice without teacher/session context.`,
    );
  }
}

function assertSyntheticRootPatchAllowlisted(rootPatch) {
  for (const pathKey of Object.keys(rootPatch)) {
    if (FORBIDDEN_SYNTHETIC_ROOT_PREFIXES.some(prefix => pathKey.startsWith(prefix))) {
      throw new Error(`Refusing synthetic cleanup write to forbidden RTDB path prefix: ${pathKey}`);
    }
    if (!ALLOWED_SYNTHETIC_ROOT_PREFIXES.some(prefix => pathKey.startsWith(prefix))) {
      throw new Error(`Refusing synthetic cleanup write to unapproved RTDB path: ${pathKey}`);
    }
  }
}

async function planSyntheticProbeCleanup(client, { syntheticUid, syntheticCutoffMs }) {
  const encodedUid = encodeURIComponent(syntheticUid);
  const [studentResults, attempts] = await Promise.all([
    client.get(`/test_results_by_student/${encodedUid}.json`),
    client.get(`/reading_v2/attempts.json?orderBy=%22studentId%22&equalTo=${encodeURIComponent(JSON.stringify(syntheticUid))}`),
  ]);

  const rootPatch = {};
  let staleResultCount = 0;
  let staleAttemptCount = 0;

  if (studentResults && typeof studentResults === 'object') {
    for (const [resultId, indexRow] of Object.entries(studentResults)) {
      let timestampMs = parseTimestampMs(indexRow?.submittedAt) ?? parseTimestampMs(indexRow?.createdAt);
      let resultRecord;
      if (timestampMs === null) {
        resultRecord = await client.get(`/test_results/${encodeURIComponent(resultId)}.json`);
        timestampMs = parseTimestampMs(resultRecord?.submittedAt) ?? parseTimestampMs(resultRecord?.createdAt);
      }
      if (timestampMs === null || timestampMs >= syntheticCutoffMs) {
        continue;
      }
      if (resultRecord === undefined) {
        resultRecord = await client.get(`/test_results/${encodeURIComponent(resultId)}.json`);
      }

      const effectiveSessionCode = assertSyntheticResultIsSoloPractice(resultId, resultRecord, indexRow, syntheticUid);
      if (resultRecord && typeof resultRecord.teacherId === 'string' && resultRecord.teacherId.trim()) {
        const teacherKey = await client.get(
          `/teacher_result_keys/${encodeURIComponent(resultRecord.teacherId.trim())}/${encodeURIComponent(resultId)}.json`,
        );
        if (teacherKey !== null) {
          throw new Error(
            `Aborting synthetic probe cleanup: test_results/${resultId} is linked in teacher_result_keys.`,
          );
        }
      }

      staleResultCount += 1;
      rootPatch[`test_results/${resultId}`] = null;
      rootPatch[`reading_v2/results/${resultId}`] = null;
      rootPatch[`reading_v2/review_indexes/${resultId}`] = null;
      rootPatch[`test_results_by_session/${effectiveSessionCode}/${resultId}`] = null;
      rootPatch[`test_results_by_student/${syntheticUid}/${resultId}`] = null;
      rootPatch[`test_results_solo_practice_by_student/${syntheticUid}/${resultId}`] = null;
    }
  }

  if (attempts && typeof attempts === 'object') {
    for (const [attemptId, attemptRow] of Object.entries(attempts)) {
      assertSyntheticAttemptIsSoloPractice(attemptId, attemptRow, syntheticUid);
      const attemptTs = parseTimestampMs(attemptRow?.submittedAt)
        ?? parseTimestampMs(attemptRow?.updatedAt)
        ?? parseTimestampMs(attemptRow?.createdAt);
      if (attemptTs === null || attemptTs >= syntheticCutoffMs) {
        continue;
      }
      staleAttemptCount += 1;
      rootPatch[`reading_v2/attempts/${attemptId}`] = null;
    }
  }

  const plannedPaths = Object.keys(rootPatch);
  assertSyntheticRootPatchAllowlisted(rootPatch);

  return {
    rootPatch,
    staleResultCount,
    staleAttemptCount,
    plannedNullPathCount: plannedPaths.length,
  };
}

async function applySyntheticProbeCleanup(client, plan, { dryRun }) {
  let nulledPathCount = 0;
  if (plan.plannedNullPathCount > 0 && !dryRun) {
    await client.patch('/.json', plan.rootPatch);
    nulledPathCount = plan.plannedNullPathCount;
  }

  return {
    enabled: true,
    staleResultCount: plan.staleResultCount,
    staleAttemptCount: plan.staleAttemptCount,
    plannedNullPathCount: plan.plannedNullPathCount,
    nulledPathCount,
  };
}

async function collectSnapshotCounts(client, {
  cutoffs,
  syntheticUid,
  auditScanPageSize,
  auditScanMaxPages,
}) {
  const [eventsShallow, errorsShallow] = await Promise.all([
    client.get('/reports/events.json?shallow=true'),
    client.get('/reports/errors.json?shallow=true'),
  ]);
  const eventsKeyCount = eventsShallow && typeof eventsShallow === 'object' ? Object.keys(eventsShallow).length : 0;
  const errorBuckets = classifyErrorDateBuckets(errorsShallow, cutoffs.errorsDateCutoff);

  let auditExpiredEntries = 0;
  let entriesWithDetailsEmail = 0;
  let entriesWithTopLevelEmail = 0;
  let entriesWithAnyEmail = 0;

  const auditScan = await scanAuditLogsByKey(client, {
    pageSize: auditScanPageSize,
    maxPages: auditScanMaxPages,
    onPage: entries => {
      for (const [, entry] of entries) {
        if (isAuditEntryExpired(entry, cutoffs.auditCutoffMs)) {
          auditExpiredEntries += 1;
        }
        const { hasDetailsEmail, hasTopLevelEmail } = detectAuditEmailFields(entry);
        if (hasDetailsEmail) entriesWithDetailsEmail += 1;
        if (hasTopLevelEmail) entriesWithTopLevelEmail += 1;
        if (hasDetailsEmail || hasTopLevelEmail) entriesWithAnyEmail += 1;
      }
    },
  });

  const syntheticCounts = {
    configured: Boolean(syntheticUid),
    studentResultKeys: 0,
    staleResultKeys: 0,
    attemptRows: 0,
    staleSoloAttemptRows: 0,
  };
  if (syntheticUid) {
    const encodedUid = encodeURIComponent(syntheticUid);
    const [studentResults, attempts] = await Promise.all([
      client.get(`/test_results_by_student/${encodedUid}.json`),
      client.get(`/reading_v2/attempts.json?orderBy=%22studentId%22&equalTo=${encodeURIComponent(JSON.stringify(syntheticUid))}`),
    ]);
    if (studentResults && typeof studentResults === 'object') {
      const rows = Object.values(studentResults);
      syntheticCounts.studentResultKeys = rows.length;
      syntheticCounts.staleResultKeys = rows.filter(row => {
        const ts = parseTimestampMs(row?.submittedAt) ?? parseTimestampMs(row?.createdAt);
        return ts !== null && ts < cutoffs.syntheticCutoffMs;
      }).length;
    }
    if (attempts && typeof attempts === 'object') {
      const rows = Object.values(attempts);
      syntheticCounts.attemptRows = rows.length;
      syntheticCounts.staleSoloAttemptRows = rows.filter(row => {
        const ts = parseTimestampMs(row?.submittedAt)
          ?? parseTimestampMs(row?.updatedAt)
          ?? parseTimestampMs(row?.createdAt);
        return ts !== null && ts < cutoffs.syntheticCutoffMs && !row?.sessionCode && row?.context?.mode === 'solo-practice';
      }).length;
    }
  }

  return {
    reportsEvents: {
      topLevelKeys: eventsKeyCount,
    },
    reportsErrors: {
      totalDateBuckets: errorBuckets.expired.length + errorBuckets.retained.length,
      expiredDateBuckets: errorBuckets.expired.length,
      retainedDateBuckets: errorBuckets.retained.length,
      ignoredNonDateKeys: errorBuckets.ignoredNonDate.length,
    },
    auditLogs: {
      totalEntries: auditScan.scannedEntries,
      expiredEntries: auditExpiredEntries,
      entriesWithDetailsEmail,
      entriesWithTopLevelEmail,
      entriesWithAnyEmail,
      truncated: auditScan.truncated,
    },
    syntheticProbe: syntheticCounts,
  };
}

export async function runRtdbRetentionPurge(options = {}, deps = {}) {
  const normalized = {
    project: options.project,
    dryRun: options.dryRun === true,
    snapshotCounts: options.snapshotCounts === true,
    scrubAuditEmails: options.scrubAuditEmails === true,
    syntheticUid: options.syntheticUid ?? null,
    confirmProductionPurge: options.confirmProductionPurge === true,
    now: options.now ?? null,
    errorsRetentionDays: options.errorsRetentionDays ?? DEFAULT_ERRORS_RETENTION_DAYS,
    auditRetentionDays: options.auditRetentionDays ?? DEFAULT_AUDIT_RETENTION_DAYS,
    syntheticMaxAgeMinutes: options.syntheticMaxAgeMinutes ?? DEFAULT_SYNTHETIC_MAX_AGE_MINUTES,
  };

  const databaseUrl = assertPurgeSafety(normalized);
  const cutoffs = computeRetentionCutoffs({
    now: normalized.now ?? new Date(),
    errorsRetentionDays: normalized.errorsRetentionDays,
    auditRetentionDays: normalized.auditRetentionDays,
    syntheticMaxAgeMinutes: normalized.syntheticMaxAgeMinutes,
  });

  const fetchImpl = deps.fetchImpl ?? fetch;
  const getAccessToken = deps.getAccessToken ?? (() => resolveGoogleAccessToken());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const auditBatchSize = deps.auditBatchSize ?? DEFAULT_AUDIT_BATCH_SIZE;
  const auditMaxBatches = deps.auditMaxBatches ?? DEFAULT_AUDIT_MAX_BATCHES;
  const auditScanPageSize = deps.auditScanPageSize ?? DEFAULT_AUDIT_SCAN_PAGE_SIZE;
  const auditScanMaxPages = deps.auditScanMaxPages ?? DEFAULT_AUDIT_SCAN_MAX_PAGES;

  const token = String(await getAccessToken()).trim();
  if (!token) {
    throw new Error('Google OAuth access token is unavailable.');
  }

  const readOnly = normalized.dryRun || normalized.snapshotCounts;
  const client = createRtdbClient({ databaseUrl, token, fetchImpl, readOnly, timeoutMs });

  if (normalized.snapshotCounts) {
    const counts = await collectSnapshotCounts(client, {
      cutoffs,
      syntheticUid: normalized.syntheticUid,
      auditScanPageSize,
      auditScanMaxPages,
    });
    return {
      status: 'SNAPSHOT_COUNTS',
      mode: 'snapshot-counts',
      project: normalized.project,
      databaseUrl,
      now: cutoffs.nowIso,
      cutoffs: {
        errorsDateCutoff: cutoffs.errorsDateCutoff,
        auditTimestampCutoff: cutoffs.auditCutoffIso,
        syntheticCutoffIso: cutoffs.syntheticCutoffIso,
      },
      counts,
      writesPerformed: client.getWritesPerformed(),
    };
  }

  // Pre-validate synthetic probe cleanup before performing any writes so any non-solo safety violation aborts with 0 writes.
  const syntheticPlan = normalized.syntheticUid
    ? await planSyntheticProbeCleanup(client, {
      syntheticUid: normalized.syntheticUid,
      syntheticCutoffMs: cutoffs.syntheticCutoffMs,
    })
    : null;

  const reportsEvents = await purgeReportsEvents(client, { dryRun: normalized.dryRun });
  const reportsErrors = await purgeReportsErrors(client, {
    errorsDateCutoff: cutoffs.errorsDateCutoff,
    dryRun: normalized.dryRun,
  });
  const auditLogsRetention = await purgeAuditLogsRetention(client, {
    auditCutoffIso: cutoffs.auditCutoffIso,
    auditCutoffMs: cutoffs.auditCutoffMs,
    dryRun: normalized.dryRun,
    batchSize: auditBatchSize,
    maxBatches: auditMaxBatches,
  });
  const auditLogsEmailScrub = normalized.scrubAuditEmails
    ? await scrubAuditLogEmails(client, {
      dryRun: normalized.dryRun,
      pageSize: auditScanPageSize,
      maxPages: auditScanMaxPages,
    })
    : {
      enabled: false,
      scannedEntries: 0,
      entriesWithEmail: 0,
      detailsEmailFields: 0,
      topLevelEmailFields: 0,
      scrubbedFields: 0,
      batchesExecuted: 0,
      truncated: false,
    };
  const syntheticProbeCleanup = syntheticPlan
    ? await applySyntheticProbeCleanup(client, syntheticPlan, { dryRun: normalized.dryRun })
    : {
      enabled: false,
      staleResultCount: 0,
      staleAttemptCount: 0,
      plannedNullPathCount: 0,
      nulledPathCount: 0,
    };

  return {
    status: normalized.dryRun ? 'DRY_RUN' : 'PURGED',
    dryRun: normalized.dryRun,
    project: normalized.project,
    databaseUrl,
    now: cutoffs.nowIso,
    cutoffs: {
      errorsDateCutoff: cutoffs.errorsDateCutoff,
      auditTimestampCutoff: cutoffs.auditCutoffIso,
      syntheticCutoffIso: cutoffs.syntheticCutoffIso,
    },
    steps: {
      reportsEvents,
      reportsErrors,
      auditLogsRetention,
      auditLogsEmailScrub,
      syntheticProbeCleanup,
    },
    writesPerformed: client.getWritesPerformed(),
  };
}

export function formatHumanSummary(result) {
  if (result.status === 'SNAPSHOT_COUNTS') {
    return JSON.stringify(result, null, 2);
  }
  const { steps } = result;
  return [
    `${result.status}: project=${result.project} now=${result.now} writes=${result.writesPerformed}`,
    `  (a) reports/events: keys=${steps.reportsEvents.plannedKeyCount} deleted=${steps.reportsEvents.deleted}`,
    `  (b) reports/errors: expired=${steps.reportsErrors.expiredDateBucketCount}/${steps.reportsErrors.totalDateBuckets} deleted=${steps.reportsErrors.deletedDateBucketCount} cutoff=${result.cutoffs.errorsDateCutoff}`,
    `  (c) audit_logs retention: matched=${steps.auditLogsRetention.matchedExpiredCount} deleted=${steps.auditLogsRetention.deletedCount} batches=${steps.auditLogsRetention.batchesExecuted}/${steps.auditLogsRetention.maxBatches} cutoff=${result.cutoffs.auditTimestampCutoff}`,
    `  (d) audit_logs email scrub: enabled=${steps.auditLogsEmailScrub.enabled} entriesWithEmail=${steps.auditLogsEmailScrub.entriesWithEmail} scrubbedFields=${steps.auditLogsEmailScrub.scrubbedFields}`,
    `  (e) synthetic probe cleanup: enabled=${steps.syntheticProbeCleanup.enabled} staleResults=${steps.syntheticProbeCleanup.staleResultCount} staleAttempts=${steps.syntheticProbeCleanup.staleAttemptCount} nulledPaths=${steps.syntheticProbeCleanup.nulledPathCount}`,
  ].join('\n');
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const options = parsePurgeArgs(argv);
  assertPurgeSafety(options);
  const result = await runRtdbRetentionPurge(options, deps);
  const log = deps.log ?? console.log;
  if (options.json || options.snapshotCounts) {
    log(JSON.stringify(result, null, options.json ? 0 : 2));
  } else {
    log(formatHumanSummary(result));
  }
  if (result.counts?.auditLogs?.truncated === true || result.steps?.auditLogsEmailScrub?.truncated === true) {
    throw new Error('Audit log scan truncated before completion; rerun or raise scan ceiling before trusting 0-email readback.');
  }
  return result;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
