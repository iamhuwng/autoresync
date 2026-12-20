import { pathToFileURL } from 'node:url';
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  PRODUCTION_FIREBASE_PROJECT,
  resolveDatabaseUrl,
  resolveGoogleAccessToken,
} from './purge-rtdb-retention.mjs';

export const RETIRED_RTDB_ROOTS = Object.freeze([
  'game_sessions',
  'quizzes',
  'owner_session_index',
  'owner_session_migrations',
  'teacher_sessions',
  'guest_results',
  'session_test_payloads',
  'session_notification_intents',
  'results',
]);

export const RETIRED_CLASS_FIELDS = Object.freeze([
  'activeSessions',
  'assignments',
  'activeAssignmentId',
]);

export const RETIRED_FIRESTORE_COLLECTIONS = Object.freeze([
  'sessions',
  'game_sessions',
  'results',
]);

const SURVIVING_CONTEXT_TYPES = new Set([
  'homework',
  'course_material',
  'course-material',
  'solo_practice',
  'solo-practice',
  'self_study',
  'self-study',
  'book',
  'book_activity',
]);

const RETIRED_CONTEXT_TYPES = new Set([
  'class_session',
  'live-session',
  'live_session',
  'session',
]);

export function parseR9PurgeArgs(argv = []) {
  let project = null;
  let apply = false;
  let confirmProductionPurge = false;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--project') {
      project = argv[++i];
      if (!project || project.startsWith('--')) throw new Error('Missing value for --project.');
    } else if (arg === '--dry-run') {
      apply = false;
    } else if (arg === '--apply') {
      apply = true;
    } else if (arg === '--confirm-production-purge') {
      confirmProductionPurge = true;
    } else if (arg === '--json') {
      json = true;
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  if (!project) {
    throw new Error('Missing required --project flag.');
  }

  return {
    project,
    dryRun: !apply,
    apply,
    confirmProductionPurge,
    json,
  };
}

export function assertR9PurgeSafety(options) {
  const databaseUrl = resolveDatabaseUrl(options.project);
  if (options.apply && options.project === PRODUCTION_FIREBASE_PROJECT && !options.confirmProductionPurge) {
    throw new Error(
      `Refusing live R9 purge on production project ${PRODUCTION_FIREBASE_PROJECT} without --confirm-production-purge (default is --dry-run).`,
    );
  }
  return databaseUrl;
}

/**
 * Fail-closed classifier for RTDB test_results/{resultId}.
 * Returns { retired: true, reason } ONLY when the record is unambiguously a retired
 * Quiz, Live Session, or Guest result. Surviving Homework, Course, Solo (including
 * UUID solo_practice rows), Book, Reading V2, Listening, Writing, THCS, and any
 * ambiguous records return { retired: false }.
 */
export function classifyTestResultForR9Purge(resultId, record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { retired: false, reason: 'invalid-or-empty' };
  }

  const contextType = typeof record.context?.type === 'string' ? record.context.type : '';
  const visibilityContextType = typeof record.visibility?.contextType === 'string' ? record.visibility.contextType : '';
  const visibilitySourceType = typeof record.visibility?.sourceType === 'string' ? record.visibility.sourceType : '';
  const testType = typeof record.testType === 'string' ? record.testType.toLowerCase() : '';

  if (record.isGuest === true) {
    return { retired: true, reason: 'guest-result' };
  }
  if (testType === 'quiz') {
    return { retired: true, reason: 'retired-quiz-testType' };
  }

  if (SURVIVING_CONTEXT_TYPES.has(contextType) || SURVIVING_CONTEXT_TYPES.has(visibilityContextType)) {
    return { retired: false, reason: `surviving-context:${contextType || visibilityContextType}` };
  }

  if (RETIRED_CONTEXT_TYPES.has(contextType)) {
    return { retired: true, reason: `retired-context:${contextType}` };
  }
  if (RETIRED_CONTEXT_TYPES.has(visibilityContextType)) {
    return { retired: true, reason: `retired-visibility-context:${visibilityContextType}` };
  }
  if (visibilitySourceType === 'session') {
    return { retired: true, reason: 'retired-visibility-source:session' };
  }

  // Legacy records without explicit context/visibility that carry a short live-session code
  // (e.g., 6-char uppercase alphanumeric live session code) and have no homework/course/solo markers
  const sessionCode = typeof record.sessionCode === 'string' ? record.sessionCode : '';
  const hasSurvivingMarker = Boolean(
    record.homeworkId
    || record.context?.homeworkId
    || record.context?.assignment?.homeworkId
    || record.courseId
    || record.context?.courseId
    || record.listeningContext?.mode
    || record.deliveryEngine === 'reading-v2'
    || record.deliveryEngine === 'book-activity'
    || record.deliveryEngine === 'thcs-course'
    || sessionCode.startsWith('homework_practice_')
    || sessionCode.startsWith('course_practice_')
    || sessionCode.startsWith('solo_')
    || sessionCode === 'reading-v2',
  );
  if (!hasSurvivingMarker && /^[A-Z0-9]{6}$/u.test(sessionCode)) {
    return { retired: true, reason: 'legacy-6char-live-session-code' };
  }

  return { retired: false, reason: 'surviving-default' };
}

function createRtdbClient({ databaseUrl, token, fetchImpl, readOnly, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS }) {
  const expectedOrigin = new URL(databaseUrl).origin;
  let writes = 0;

  async function request(pathWithQuery, { method = 'GET', body } = {}) {
    if (readOnly && method !== 'GET') {
      throw new Error(`Refusing non-GET RTDB operation (${method}) in dry-run mode.`);
    }
    const url = new URL(pathWithQuery, `${databaseUrl}/`);
    if (url.origin !== expectedOrigin) {
      throw new Error('Refusing RTDB request outside validated database origin.');
    }
    const headers = {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    };
    const res = await fetchImpl(url.toString(), {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`RTDB ${method} ${url.pathname} failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
    }
    if (method !== 'GET') writes += 1;
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  return {
    get: (p) => request(p, { method: 'GET' }),
    delete: (p) => request(p, { method: 'DELETE' }),
    patch: (p, body) => request(p, { method: 'PATCH', body }),
    getWrites: () => writes,
  };
}

function createFirestoreClient({ project, token, fetchImpl, readOnly, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS }) {
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  const expectedPrefix = `projects/${project}/databases/(default)/documents/`;
  let writes = 0;

  async function listCollection(collectionName) {
    const docs = [];
    let pageToken = '';
    while (true) {
      const query = new URLSearchParams({ pageSize: '500' });
      if (pageToken) query.set('pageToken', pageToken);
      const url = `${baseUrl}/${encodeURIComponent(collectionName)}?${query.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Firestore list ${collectionName} failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
      }
      const data = await res.json();
      if (Array.isArray(data.documents)) {
        docs.push(...data.documents);
      }
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    return docs;
  }

  async function deleteDocument(documentName) {
    if (readOnly) {
      throw new Error('Refusing Firestore DELETE in dry-run mode.');
    }
    if (typeof documentName !== 'string' || !documentName.startsWith(expectedPrefix)) {
      throw new Error(`Refusing Firestore DELETE outside expected project path: ${documentName}`);
    }
    const url = `https://firestore.googleapis.com/v1/${documentName}`;
    const res = await fetchImpl(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Firestore DELETE ${documentName} failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
    }
    writes += 1;
  }

  return {
    listCollection,
    deleteDocument,
    getWrites: () => writes,
  };
}

function countShallowKeys(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 0;
  return Object.keys(value).length;
}

function getFirestoreContextType(doc) {
  return doc?.fields?.context?.mapValue?.fields?.type?.stringValue ?? null;
}

export function planIndexDeletions(indexTrees, retiredResultIds) {
  const paths = [];
  const countsByIndex = {};

  // 2-level indexes: {parentKey}/{resultId}
  for (const treeName of [
    'test_results_by_student',
    'test_results_by_teacher',
    'test_results_by_session',
    'teacher_result_keys',
    'test_results_solo_practice_by_student',
  ]) {
    let count = 0;
    const tree = indexTrees[treeName];
    if (tree && typeof tree === 'object') {
      for (const [parentKey, rows] of Object.entries(tree)) {
        if (!rows || typeof rows !== 'object') continue;
        for (const resultId of Object.keys(rows)) {
          if (retiredResultIds.has(resultId)) {
            paths.push(`${treeName}/${parentKey}/${resultId}`);
            count += 1;
          }
        }
      }
    }
    countsByIndex[treeName] = count;
  }

  // 3-level indexes: {scopeId}/{studentId}/{resultId}
  for (const treeName of ['test_results_by_class', 'test_results_by_course']) {
    let count = 0;
    const tree = indexTrees[treeName];
    if (tree && typeof tree === 'object') {
      for (const [scopeId, students] of Object.entries(tree)) {
        if (!students || typeof students !== 'object') continue;
        for (const [studentId, rows] of Object.entries(students)) {
          if (!rows || typeof rows !== 'object') continue;
          for (const resultId of Object.keys(rows)) {
            if (retiredResultIds.has(resultId)) {
              paths.push(`${treeName}/${scopeId}/${studentId}/${resultId}`);
              count += 1;
            }
          }
        }
      }
    }
    countsByIndex[treeName] = count;
  }

  return { paths, countsByIndex };
}

async function inspectProjectState({ rtdb, firestore }) {
  // 1. Retired RTDB roots
  const rtdbRoots = {};
  for (const root of RETIRED_RTDB_ROOTS) {
    const shallow = await rtdb.get(`/${root}.json?shallow=true`);
    rtdbRoots[root] = {
      exists: shallow !== null,
      topLevelKeyCount: countShallowKeys(shallow),
    };
  }

  // Surviving Reading V2 projection guard
  const readingV2Projections = await rtdb.get('/reading_v2/projections/session_test_payloads.json?shallow=true');
  const survivingReadingV2SessionPayloads = countShallowKeys(readingV2Projections);

  // 2. Classes retired fields
  const classesShallow = await rtdb.get('/classes.json?shallow=true');
  const classIds = classesShallow && typeof classesShallow === 'object' ? Object.keys(classesShallow) : [];
  const retiredClassFieldPaths = [];
  for (const classId of classIds) {
    for (const field of RETIRED_CLASS_FIELDS) {
      const val = await rtdb.get(`/classes/${encodeURIComponent(classId)}/${field}.json?shallow=true`);
      if (val !== null) {
        retiredClassFieldPaths.push(`classes/${classId}/${field}`);
      }
    }
  }

  // 3. Row-classified test_results & indexes
  const testResults = (await rtdb.get('/test_results.json')) || {};
  const retiredResultIds = new Set();
  const retiredReasons = {};
  const survivingReasons = {};
  for (const [resultId, record] of Object.entries(testResults)) {
    const classification = classifyTestResultForR9Purge(resultId, record);
    if (classification.retired) {
      retiredResultIds.add(resultId);
      retiredReasons[classification.reason] = (retiredReasons[classification.reason] || 0) + 1;
    } else {
      survivingReasons[classification.reason] = (survivingReasons[classification.reason] || 0) + 1;
    }
  }

  const indexTreeNames = [
    'test_results_by_student',
    'test_results_by_teacher',
    'test_results_by_session',
    'teacher_result_keys',
    'test_results_solo_practice_by_student',
    'test_results_by_class',
    'test_results_by_course',
  ];
  const indexTrees = {};
  for (const name of indexTreeNames) {
    indexTrees[name] = (await rtdb.get(`/${name}.json`)) || {};
  }
  const indexPlan = planIndexDeletions(indexTrees, retiredResultIds);

  // Also summarize surviving test_results_by_session top-level keys for audit visibility
  let survivingSessionIndexRows = 0;
  for (const rows of Object.values(indexTrees.test_results_by_session || {})) {
    if (!rows || typeof rows !== 'object') continue;
    for (const resultId of Object.keys(rows)) {
      if (!retiredResultIds.has(resultId)) survivingSessionIndexRows += 1;
    }
  }

  // 4. Firestore retired collections & writing_submissions
  const firestoreRetiredDocs = {};
  for (const col of RETIRED_FIRESTORE_COLLECTIONS) {
    const docs = await firestore.listCollection(col);
    firestoreRetiredDocs[col] = docs.map((d) => d.name);
  }

  const writingDocs = await firestore.listCollection('writing_submissions');
  const retiredWritingDocNames = [];
  const survivingWritingByType = {};
  for (const doc of writingDocs) {
    const ctxType = getFirestoreContextType(doc);
    if (ctxType === 'live-session') {
      retiredWritingDocNames.push(doc.name);
    } else {
      const key = ctxType ?? '(missing)';
      survivingWritingByType[key] = (survivingWritingByType[key] || 0) + 1;
    }
  }

  return {
    rtdb: {
      roots: rtdbRoots,
      survivingReadingV2SessionPayloads,
      totalClassesScanned: classIds.length,
      retiredClassFieldPaths,
      testResultsTotal: Object.keys(testResults).length,
      retiredResultIds: [...retiredResultIds],
      retiredResultCount: retiredResultIds.size,
      survivingResultCount: Object.keys(testResults).length - retiredResultIds.size,
      retiredReasons,
      survivingReasons,
      retiredIndexPaths: indexPlan.paths,
      retiredIndexCounts: indexPlan.countsByIndex,
      survivingSessionIndexRows,
    },
    firestore: {
      retiredCollectionDocNames: firestoreRetiredDocs,
      retiredCollectionCounts: Object.fromEntries(
        Object.entries(firestoreRetiredDocs).map(([col, names]) => [col, names.length]),
      ),
      writingSubmissionsTotal: writingDocs.length,
      retiredWritingDocNames,
      retiredWritingCount: retiredWritingDocNames.length,
      survivingWritingCount: writingDocs.length - retiredWritingDocNames.length,
      survivingWritingByType,
    },
  };
}

async function applyMultiPathNulls(rtdb, paths, chunkSize = 200) {
  let deleted = 0;
  for (let i = 0; i < paths.length; i += chunkSize) {
    const chunk = paths.slice(i, i + chunkSize);
    const payload = Object.fromEntries(chunk.map((p) => [p, null]));
    await rtdb.patch('/.json', payload);
    deleted += chunk.length;
  }
  return deleted;
}

export async function runR9Purge(options, deps = {}) {
  const databaseUrl = assertR9PurgeSafety(options);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getAccessToken = deps.getAccessToken ?? (() => resolveGoogleAccessToken());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;

  const token = String(await getAccessToken()).trim();
  if (!token) throw new Error('Google OAuth access token is unavailable.');

  const rtdb = createRtdbClient({ databaseUrl, token, fetchImpl, readOnly: options.dryRun, timeoutMs });
  const firestore = createFirestoreClient({ project: options.project, token, fetchImpl, readOnly: options.dryRun, timeoutMs });

  const before = await inspectProjectState({ rtdb, firestore });

  if (options.dryRun) {
    return {
      status: 'DRY_RUN',
      project: options.project,
      databaseUrl,
      before,
      writes: { rtdb: rtdb.getWrites(), firestore: firestore.getWrites() },
    };
  }

  // Apply Phase 4 purges strictly within allowlisted paths
  const deletedRoots = [];
  for (const root of RETIRED_RTDB_ROOTS) {
    if (before.rtdb.roots[root].exists) {
      await rtdb.delete(`/${root}.json`);
      deletedRoots.push(root);
    }
  }

  const deletedClassFieldCount = await applyMultiPathNulls(rtdb, before.rtdb.retiredClassFieldPaths);
  const resultAndIndexNullPaths = [
    ...before.rtdb.retiredResultIds.map((id) => `test_results/${id}`),
    ...before.rtdb.retiredIndexPaths,
  ];
  const deletedResultAndIndexPathCount = await applyMultiPathNulls(rtdb, resultAndIndexNullPaths);

  let deletedFirestoreDocs = 0;
  for (const col of RETIRED_FIRESTORE_COLLECTIONS) {
    for (const docName of before.firestore.retiredCollectionDocNames[col]) {
      await firestore.deleteDocument(docName);
      deletedFirestoreDocs += 1;
    }
  }
  for (const docName of before.firestore.retiredWritingDocNames) {
    await firestore.deleteDocument(docName);
    deletedFirestoreDocs += 1;
  }

  // Fresh read-only readback verification
  const readOnlyRtdb = createRtdbClient({ databaseUrl, token, fetchImpl, readOnly: true, timeoutMs });
  const readOnlyFs = createFirestoreClient({ project: options.project, token, fetchImpl, readOnly: true, timeoutMs });
  const after = await inspectProjectState({ rtdb: readOnlyRtdb, firestore: readOnlyFs });

  const residualRetiredRoots = RETIRED_RTDB_ROOTS.filter((root) => after.rtdb.roots[root].exists);
  const residualFirestoreCols = RETIRED_FIRESTORE_COLLECTIONS.filter(
    (col) => after.firestore.retiredCollectionCounts[col] > 0,
  );
  const readbackOk = (
    residualRetiredRoots.length === 0
    && after.rtdb.retiredClassFieldPaths.length === 0
    && after.rtdb.retiredResultCount === 0
    && after.rtdb.retiredIndexPaths.length === 0
    && after.rtdb.survivingReadingV2SessionPayloads === before.rtdb.survivingReadingV2SessionPayloads
    && after.rtdb.survivingResultCount === before.rtdb.survivingResultCount
    && residualFirestoreCols.length === 0
    && after.firestore.retiredWritingCount === 0
    && after.firestore.survivingWritingCount === before.firestore.survivingWritingCount
  );

  if (!readbackOk) {
    throw new Error(`Post-purge readback verification failed: ${JSON.stringify({
      residualRetiredRoots,
      residualClassFields: after.rtdb.retiredClassFieldPaths.length,
      residualRetiredResults: after.rtdb.retiredResultCount,
      residualRetiredIndexes: after.rtdb.retiredIndexPaths.length,
      beforeReadingV2: before.rtdb.survivingReadingV2SessionPayloads,
      afterReadingV2: after.rtdb.survivingReadingV2SessionPayloads,
      beforeSurvivingResults: before.rtdb.survivingResultCount,
      afterSurvivingResults: after.rtdb.survivingResultCount,
      residualFirestoreCols,
      residualWritingLive: after.firestore.retiredWritingCount,
      beforeSurvivingWriting: before.firestore.survivingWritingCount,
      afterSurvivingWriting: after.firestore.survivingWritingCount,
    })}`);
  }

  return {
    status: 'PURGED_AND_VERIFIED',
    project: options.project,
    databaseUrl,
    deleted: {
      rtdbRoots: deletedRoots,
      rtdbClassFields: deletedClassFieldCount,
      rtdbResultAndIndexPaths: deletedResultAndIndexPathCount,
      firestoreDocs: deletedFirestoreDocs,
    },
    before,
    after,
    writes: { rtdb: rtdb.getWrites(), firestore: firestore.getWrites() },
  };
}

async function main() {
  const options = parseR9PurgeArgs(process.argv.slice(2));
  const summary = await runR9Purge(options);
  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`status: ${summary.status}`);
    console.log(`project: ${summary.project}`);
    console.log(`rtdb retired roots: ${JSON.stringify(summary.before.rtdb.roots)}`);
    console.log(`rtdb surviving reading_v2/projections/session_test_payloads: ${summary.before.rtdb.survivingReadingV2SessionPayloads}`);
    console.log(`rtdb classes retired fields: ${summary.before.rtdb.retiredClassFieldPaths.length}`);
    console.log(`rtdb test_results retired=${summary.before.rtdb.retiredResultCount}, surviving=${summary.before.rtdb.survivingResultCount}, retiredReasons=${JSON.stringify(summary.before.rtdb.retiredReasons)}`);
    console.log(`rtdb retired index counts: ${JSON.stringify(summary.before.rtdb.retiredIndexCounts)}, survivingSessionIndexRows=${summary.before.rtdb.survivingSessionIndexRows}`);
    console.log(`firestore retired collections: ${JSON.stringify(summary.before.firestore.retiredCollectionCounts)}`);
    console.log(`firestore writing_submissions retired(live-session)=${summary.before.firestore.retiredWritingCount}, surviving=${summary.before.firestore.survivingWritingCount}, survivingByType=${JSON.stringify(summary.before.firestore.survivingWritingByType)}`);
    if (summary.after) {
      console.log(`post-purge readback: VERIFIED (survivingResults=${summary.after.rtdb.survivingResultCount}, survivingReadingV2=${summary.after.rtdb.survivingReadingV2SessionPayloads}, survivingWriting=${summary.after.firestore.survivingWritingCount})`);
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
