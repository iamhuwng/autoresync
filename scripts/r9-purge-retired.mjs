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
]);

export const RETIRED_CLASS_FIELDS = Object.freeze([
  'activeSessions',
  'assignments',
  'activeAssignmentId',
]);

export const RETIRED_FIRESTORE_COLLECTIONS = Object.freeze([
  'sessions',
  'game_sessions',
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function parseCsvFlagValues(raw, flagName) {
  if (!raw || raw.startsWith('--')) {
    throw new Error(`Missing value for ${flagName}.`);
  }
  const values = raw
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  if (values.length === 0) {
    throw new Error(`${flagName} must include at least one non-empty identifier.`);
  }
  for (const val of values) {
    if (/[/*?#[\].]/.test(val)) {
      throw new Error(`Invalid identifier "${val}" in ${flagName}.`);
    }
  }
  return values;
}

export function parseR9PurgeArgs(argv = []) {
  let project = null;
  let apply = false;
  let confirmProductionPurge = false;
  let json = false;
  const retireSessionCodes = new Set();
  const preserveResultIds = new Set();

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
    } else if (arg === '--retire-session-codes') {
      for (const code of parseCsvFlagValues(argv[++i], '--retire-session-codes')) {
        retireSessionCodes.add(code);
      }
    } else if (arg.startsWith('--retire-session-codes=')) {
      for (const code of parseCsvFlagValues(arg.slice('--retire-session-codes='.length), '--retire-session-codes')) {
        retireSessionCodes.add(code);
      }
    } else if (arg === '--preserve-result-ids') {
      for (const id of parseCsvFlagValues(argv[++i], '--preserve-result-ids')) {
        preserveResultIds.add(id);
      }
    } else if (arg.startsWith('--preserve-result-ids=')) {
      for (const id of parseCsvFlagValues(arg.slice('--preserve-result-ids='.length), '--preserve-result-ids')) {
        preserveResultIds.add(id);
      }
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
    retireSessionCodes: [...retireSessionCodes],
    preserveResultIds: [...preserveResultIds],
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

function hasSurvivingResultMarker(record, sessionCode = '') {
  return Boolean(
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
    || sessionCode === 'reading-v2'
    || UUID_RE.test(sessionCode),
  );
}

/**
 * Strictly fail-closed 3-way classifier for RTDB test_results/{resultId}:
 * - 'retired': unambiguously Quiz, Guest, or Live Session (including legacy records
 *   whose sessionCode is proven to exist in `existingGameSessionCodes` or explicitly
 *   adjudicated via `adjudication.retireSessionCodes` with zero surviving markers).
 * - 'surviving': unambiguously Homework, Course, Solo (including UUID solo_practice
 *   and non-live `testType: "practice"` without sessionCode), Book, Reading V2,
 *   Listening non-live, Writing non-live, THCS non-live, or explicitly preserved via
 *   `adjudication.preserveResultIds`.
 * - 'ambiguous': anything else (including any unclassified 6-char code NOT proven in game_sessions).
 *   Ambiguous rows block --apply with 0 writes.
 */
export function classifyTestResultForR9Purge(
  resultId,
  record,
  existingGameSessionCodes = new Set(),
  adjudication = {},
) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { classification: 'ambiguous', retired: false, reason: 'invalid-or-empty' };
  }

  const contextType = typeof record.context?.type === 'string' ? record.context.type : '';
  const visibilityContextType = typeof record.visibility?.contextType === 'string' ? record.visibility.contextType : '';
  const visibilitySourceType = typeof record.visibility?.sourceType === 'string' ? record.visibility.sourceType : '';
  const testType = typeof record.testType === 'string' ? record.testType.toLowerCase() : '';
  const sessionCode = typeof record.sessionCode === 'string' ? record.sessionCode : '';
  const retireSessionCodes = adjudication.retireSessionCodes instanceof Set
    ? adjudication.retireSessionCodes
    : new Set(adjudication.retireSessionCodes || []);
  const preserveResultIds = adjudication.preserveResultIds instanceof Set
    ? adjudication.preserveResultIds
    : new Set(adjudication.preserveResultIds || []);

  if (record.isGuest === true) {
    return { classification: 'retired', retired: true, reason: 'guest-result' };
  }
  if (testType === 'quiz') {
    return { classification: 'retired', retired: true, reason: 'retired-quiz-testType' };
  }

  if (SURVIVING_CONTEXT_TYPES.has(contextType) || SURVIVING_CONTEXT_TYPES.has(visibilityContextType)) {
    return {
      classification: 'surviving',
      retired: false,
      reason: `surviving-context:${contextType || visibilityContextType}`,
    };
  }

  if (RETIRED_CONTEXT_TYPES.has(contextType)) {
    return { classification: 'retired', retired: true, reason: `retired-context:${contextType}` };
  }
  if (RETIRED_CONTEXT_TYPES.has(visibilityContextType)) {
    return {
      classification: 'retired',
      retired: true,
      reason: `retired-visibility-context:${visibilityContextType}`,
    };
  }
  if (visibilitySourceType === 'session') {
    return { classification: 'retired', retired: true, reason: 'retired-visibility-source:session' };
  }

  if (hasSurvivingResultMarker(record, sessionCode)) {
    return { classification: 'surviving', retired: false, reason: 'surviving-marker' };
  }

  if (testType === 'practice' && !sessionCode && Boolean(record.studentId) && Boolean(record.testId)) {
    return { classification: 'surviving', retired: false, reason: 'surviving-practice-no-session' };
  }

  if (sessionCode && existingGameSessionCodes.has(sessionCode)) {
    return { classification: 'retired', retired: true, reason: 'proven-game-session-key' };
  }

  // Explicit operator adjudication applies ONLY to records that would otherwise be ambiguous.
  if (preserveResultIds.has(resultId)) {
    return { classification: 'surviving', retired: false, reason: 'operator-preserved-result-id' };
  }
  if (sessionCode && retireSessionCodes.has(sessionCode)) {
    return { classification: 'retired', retired: true, reason: 'operator-retired-session-code' };
  }

  return {
    classification: 'ambiguous',
    retired: false,
    reason: sessionCode ? `unclassified-session-code:${sessionCode}` : 'unclassified-no-context',
  };
}

/**
 * Fail-closed classifier for generic RTDB `/results/{id}` and Firestore `results/{id}`.
 * Never deletes a generic `results` entry unless unambiguously proven retired Quiz/Guest/Live Session.
 */
export function classifyGenericResultEntry(id, record, existingGameSessionCodes = new Set()) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { classification: 'ambiguous', reason: 'invalid-record' };
  }
  if (hasSurvivingResultMarker(record, typeof record.sessionCode === 'string' ? record.sessionCode : '')) {
    return { classification: 'surviving', reason: 'surviving-marker' };
  }
  if (record.isGuest === true) {
    return { classification: 'retired', reason: 'guest-result' };
  }
  if (typeof record.quizId === 'string' && record.quizId.trim().length > 0) {
    return { classification: 'retired', reason: 'legacy-quiz-id' };
  }
  const sessionId = typeof record.sessionId === 'string' ? record.sessionId : (typeof record.sessionCode === 'string' ? record.sessionCode : '');
  if (sessionId && existingGameSessionCodes.has(sessionId)) {
    return { classification: 'retired', reason: 'proven-game-session-id' };
  }
  return { classification: 'ambiguous', reason: 'unclassified-generic-result' };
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

function decodeFirestoreFields(fields) {
  if (!fields || typeof fields !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if (!v || typeof v !== 'object') continue;
    if ('stringValue' in v) out[k] = v.stringValue;
    else if ('booleanValue' in v) out[k] = v.booleanValue;
    else if ('integerValue' in v) out[k] = Number(v.integerValue);
    else if ('doubleValue' in v) out[k] = Number(v.doubleValue);
    else if ('mapValue' in v) out[k] = decodeFirestoreFields(v.mapValue?.fields);
  }
  return out;
}

function getFirestoreContextType(doc) {
  return doc?.fields?.context?.mapValue?.fields?.type?.stringValue ?? null;
}

function isOrphanIndexRowRetired(treeName, parentKey, rowValue, existingGameSessionCodes) {
  if (treeName === 'test_results_by_session' && existingGameSessionCodes.has(parentKey)) {
    return true;
  }
  if (rowValue && typeof rowValue === 'object' && !Array.isArray(rowValue)) {
    if (rowValue.isGuest === true) return true;
    const ctx = typeof rowValue.context?.type === 'string' ? rowValue.context.type : '';
    const visCtx = typeof rowValue.visibility?.contextType === 'string' ? rowValue.visibility.contextType : '';
    if (RETIRED_CONTEXT_TYPES.has(ctx) || RETIRED_CONTEXT_TYPES.has(visCtx)) return true;
    if (typeof rowValue.sessionCode === 'string' && existingGameSessionCodes.has(rowValue.sessionCode)) {
      return true;
    }
  }
  return false;
}

export function planIndexDeletions(indexTrees, {
  retiredResultIds,
  survivingResultIds = new Set(),
  ambiguousResultIds = new Set(),
  existingGameSessionCodes = new Set(),
}) {
  const paths = [];
  const countsByIndex = {};
  const orphanRetiredPaths = [];
  const orphanAmbiguousPaths = [];
  let survivingIndexRows = 0;

  const inspectEntry = (treeName, fullPath, parentKey, resultId, rowValue) => {
    if (retiredResultIds.has(resultId)) {
      paths.push(fullPath);
      return true;
    }
    if (survivingResultIds.has(resultId) || ambiguousResultIds.has(resultId)) {
      survivingIndexRows += 1;
      return false;
    }
    if (isOrphanIndexRowRetired(treeName, parentKey, rowValue, existingGameSessionCodes)) {
      paths.push(fullPath);
      orphanRetiredPaths.push(fullPath);
      return true;
    }
    orphanAmbiguousPaths.push(fullPath);
    return false;
  };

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
        for (const [resultId, rowValue] of Object.entries(rows)) {
          if (inspectEntry(treeName, `${treeName}/${parentKey}/${resultId}`, parentKey, resultId, rowValue)) {
            count += 1;
          }
        }
      }
    }
    countsByIndex[treeName] = count;
  }

  for (const treeName of ['test_results_by_class', 'test_results_by_course']) {
    let count = 0;
    const tree = indexTrees[treeName];
    if (tree && typeof tree === 'object') {
      for (const [scopeId, students] of Object.entries(tree)) {
        if (!students || typeof students !== 'object') continue;
        for (const [studentId, rows] of Object.entries(students)) {
          if (!rows || typeof rows !== 'object') continue;
          for (const [resultId, rowValue] of Object.entries(rows)) {
            if (inspectEntry(treeName, `${treeName}/${scopeId}/${studentId}/${resultId}`, scopeId, resultId, rowValue)) {
              count += 1;
            }
          }
        }
      }
    }
    countsByIndex[treeName] = count;
  }

  return {
    paths,
    countsByIndex,
    orphanRetiredPaths,
    orphanAmbiguousPaths,
    survivingIndexRows,
  };
}

async function inspectProjectState({ rtdb, firestore, adjudication = {} }) {
  // 1. Retired RTDB roots (excluding generic `results`, which is classified separately)
  const rtdbRoots = {};
  let existingGameSessionCodes = new Set();
  for (const root of RETIRED_RTDB_ROOTS) {
    const shallow = await rtdb.get(`/${root}.json?shallow=true`);
    const keys = shallow && typeof shallow === 'object' ? Object.keys(shallow) : [];
    if (root === 'game_sessions') {
      existingGameSessionCodes = new Set(keys);
    }
    rtdbRoots[root] = {
      exists: shallow !== null,
      topLevelKeyCount: keys.length,
    };
  }

  // 2. Fail-closed generic RTDB `/results` classification
  const rtdbGenericRaw = await rtdb.get('/results.json');
  const rtdbGenericRetiredPaths = [];
  const rtdbGenericBlockedIds = [];
  if (rtdbGenericRaw && typeof rtdbGenericRaw === 'object' && !Array.isArray(rtdbGenericRaw)) {
    for (const [id, record] of Object.entries(rtdbGenericRaw)) {
      const cls = classifyGenericResultEntry(id, record, existingGameSessionCodes);
      if (cls.classification === 'retired') rtdbGenericRetiredPaths.push(`results/${id}`);
      else rtdbGenericBlockedIds.push({ id, classification: cls.classification, reason: cls.reason });
    }
  }

  // Surviving Reading V2 projection guard
  const readingV2Projections = await rtdb.get('/reading_v2/projections/session_test_payloads.json?shallow=true');
  const survivingReadingV2SessionPayloads = countShallowKeys(readingV2Projections);

  // 3. Classes retired fields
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

  const retireSessionCodes = new Set(adjudication.retireSessionCodes || []);
  const preserveResultIds = new Set(adjudication.preserveResultIds || []);
  const resolvedAdjudication = { retireSessionCodes, preserveResultIds };
  const provenOrAdjudicatedSessionCodes = new Set([...existingGameSessionCodes, ...retireSessionCodes]);

  // 4. Fail-closed 3-way classification of test_results & all 7 indexes
  const testResults = (await rtdb.get('/test_results.json')) || {};
  const retiredResultIds = new Set();
  const survivingResultIds = new Set();
  const ambiguousResultIds = new Set();
  const ambiguousResults = [];
  const retiredReasons = {};
  const survivingReasons = {};
  for (const [resultId, record] of Object.entries(testResults)) {
    const cls = classifyTestResultForR9Purge(resultId, record, existingGameSessionCodes, resolvedAdjudication);
    if (cls.classification === 'retired') {
      retiredResultIds.add(resultId);
      retiredReasons[cls.reason] = (retiredReasons[cls.reason] || 0) + 1;
    } else if (cls.classification === 'surviving') {
      survivingResultIds.add(resultId);
      survivingReasons[cls.reason] = (survivingReasons[cls.reason] || 0) + 1;
    } else {
      ambiguousResultIds.add(resultId);
      ambiguousResults.push({ resultId, reason: cls.reason });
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
  const indexPlan = planIndexDeletions(indexTrees, {
    retiredResultIds,
    survivingResultIds,
    ambiguousResultIds,
    existingGameSessionCodes: provenOrAdjudicatedSessionCodes,
  });

  // 5. Firestore retired collections + fail-closed generic `results` + `writing_submissions`
  const firestoreRetiredDocs = {};
  for (const col of RETIRED_FIRESTORE_COLLECTIONS) {
    const docs = await firestore.listCollection(col);
    firestoreRetiredDocs[col] = docs.map((d) => d.name);
  }

  const fsGenericDocs = await firestore.listCollection('results');
  const fsGenericRetiredDocNames = [];
  const fsGenericBlockedDocs = [];
  for (const doc of fsGenericDocs) {
    const id = doc.name.split('/').pop() || doc.name;
    const decoded = decodeFirestoreFields(doc.fields);
    const cls = classifyGenericResultEntry(id, decoded, existingGameSessionCodes);
    if (cls.classification === 'retired') fsGenericRetiredDocNames.push(doc.name);
    else fsGenericBlockedDocs.push({ name: doc.name, classification: cls.classification, reason: cls.reason });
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
      genericResults: {
        empty: rtdbGenericRaw === null,
        retiredPaths: rtdbGenericRetiredPaths,
        blockedEntries: rtdbGenericBlockedIds,
      },
      survivingReadingV2SessionPayloads,
      totalClassesScanned: classIds.length,
      retiredClassFieldPaths,
      testResultsTotal: Object.keys(testResults).length,
      retiredResultIds: [...retiredResultIds],
      retiredResultCount: retiredResultIds.size,
      survivingResultCount: survivingResultIds.size,
      ambiguousResultCount: ambiguousResultIds.size,
      ambiguousResults,
      retiredReasons,
      survivingReasons,
      retiredIndexPaths: indexPlan.paths,
      retiredIndexCounts: indexPlan.countsByIndex,
      orphanRetiredIndexCount: indexPlan.orphanRetiredPaths.length,
      orphanAmbiguousIndexCount: indexPlan.orphanAmbiguousPaths.length,
      orphanAmbiguousIndexSample: indexPlan.orphanAmbiguousPaths.slice(0, 20),
      survivingIndexRows: indexPlan.survivingIndexRows,
    },
    firestore: {
      retiredCollectionDocNames: firestoreRetiredDocs,
      retiredCollectionCounts: Object.fromEntries(
        Object.entries(firestoreRetiredDocs).map(([col, names]) => [col, names.length]),
      ),
      genericResults: {
        empty: fsGenericDocs.length === 0,
        retiredDocNames: fsGenericRetiredDocNames,
        blockedDocs: fsGenericBlockedDocs,
      },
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

  const adjudication = {
    retireSessionCodes: options.retireSessionCodes || [],
    preserveResultIds: options.preserveResultIds || [],
  };
  const before = await inspectProjectState({ rtdb, firestore, adjudication });

  if (options.dryRun) {
    return {
      status: 'DRY_RUN',
      project: options.project,
      databaseUrl,
      before,
      writes: { rtdb: rtdb.getWrites(), firestore: firestore.getWrites() },
    };
  }

  // Fail-closed pre-write gate: abort with 0 writes if ANY ambiguous test_results or unclassified generic results exist
  if (
    before.rtdb.ambiguousResultCount > 0
    || before.rtdb.genericResults.blockedEntries.length > 0
    || before.firestore.genericResults.blockedDocs.length > 0
  ) {
    throw new Error(`Refusing R9 purge (fail-closed, 0 writes performed): unclassified records detected: ${JSON.stringify({
      ambiguousTestResults: before.rtdb.ambiguousResults.slice(0, 20),
      blockedRtdbGenericResults: before.rtdb.genericResults.blockedEntries.slice(0, 20),
      blockedFirestoreGenericResults: before.firestore.genericResults.blockedDocs.slice(0, 20),
    })}`);
  }

  // Apply Phase 4 purges strictly within allowlisted and proven-retired paths
  const deletedRoots = [];
  for (const root of RETIRED_RTDB_ROOTS) {
    if (before.rtdb.roots[root].exists) {
      await rtdb.delete(`/${root}.json`);
      deletedRoots.push(root);
    }
  }

  const deletedGenericRtdbCount = await applyMultiPathNulls(rtdb, before.rtdb.genericResults.retiredPaths);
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
  for (const docName of before.firestore.genericResults.retiredDocNames) {
    await firestore.deleteDocument(docName);
    deletedFirestoreDocs += 1;
  }
  for (const docName of before.firestore.retiredWritingDocNames) {
    await firestore.deleteDocument(docName);
    deletedFirestoreDocs += 1;
  }

  // Fresh read-only readback verification
  const readOnlyRtdb = createRtdbClient({ databaseUrl, token, fetchImpl, readOnly: true, timeoutMs });
  const readOnlyFs = createFirestoreClient({ project: options.project, token, fetchImpl, readOnly: true, timeoutMs });
  const after = await inspectProjectState({ rtdb: readOnlyRtdb, firestore: readOnlyFs, adjudication });

  const residualRetiredRoots = RETIRED_RTDB_ROOTS.filter((root) => after.rtdb.roots[root].exists);
  const residualFirestoreCols = RETIRED_FIRESTORE_COLLECTIONS.filter(
    (col) => after.firestore.retiredCollectionCounts[col] > 0,
  );
  const readbackOk = (
    residualRetiredRoots.length === 0
    && after.rtdb.genericResults.retiredPaths.length === 0
    && after.rtdb.genericResults.blockedEntries.length === 0
    && after.rtdb.retiredClassFieldPaths.length === 0
    && after.rtdb.retiredResultCount === 0
    && after.rtdb.ambiguousResultCount === 0
    && after.rtdb.retiredIndexPaths.length === 0
    && after.rtdb.survivingReadingV2SessionPayloads === before.rtdb.survivingReadingV2SessionPayloads
    && after.rtdb.survivingResultCount === before.rtdb.survivingResultCount
    && residualFirestoreCols.length === 0
    && after.firestore.genericResults.retiredDocNames.length === 0
    && after.firestore.genericResults.blockedDocs.length === 0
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
      rtdbGenericResults: deletedGenericRtdbCount,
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
    console.log(`rtdb generic /results: empty=${summary.before.rtdb.genericResults.empty}, retired=${summary.before.rtdb.genericResults.retiredPaths.length}, blocked=${summary.before.rtdb.genericResults.blockedEntries.length}`);
    console.log(`rtdb surviving reading_v2/projections/session_test_payloads: ${summary.before.rtdb.survivingReadingV2SessionPayloads}`);
    console.log(`rtdb classes retired fields: ${summary.before.rtdb.retiredClassFieldPaths.length}`);
    console.log(`rtdb test_results retired=${summary.before.rtdb.retiredResultCount}, surviving=${summary.before.rtdb.survivingResultCount}, ambiguous=${summary.before.rtdb.ambiguousResultCount}, retiredReasons=${JSON.stringify(summary.before.rtdb.retiredReasons)}`);
    console.log(`rtdb retired index counts: ${JSON.stringify(summary.before.rtdb.retiredIndexCounts)}, orphanRetired=${summary.before.rtdb.orphanRetiredIndexCount}, orphanAmbiguous=${summary.before.rtdb.orphanAmbiguousIndexCount}`);
    console.log(`firestore retired collections: ${JSON.stringify(summary.before.firestore.retiredCollectionCounts)}`);
    console.log(`firestore generic results: empty=${summary.before.firestore.genericResults.empty}, retired=${summary.before.firestore.genericResults.retiredDocNames.length}, blocked=${summary.before.firestore.genericResults.blockedDocs.length}`);
    console.log(`firestore writing_submissions retired(live-session)=${summary.before.firestore.retiredWritingCount}, surviving=${summary.before.firestore.survivingWritingCount}, survivingByType=${JSON.stringify(summary.before.firestore.survivingWritingByType)}`);
    if (summary.after) {
      console.log(`post-purge readback: VERIFIED (survivingResults=${summary.after.rtdb.survivingResultCount}, survivingReadingV2=${summary.after.rtdb.survivingReadingV2SessionPayloads}, survivingWriting=${summary.after.firestore.survivingWritingCount}, orphanAmbiguousIndexes=${summary.after.rtdb.orphanAmbiguousIndexCount})`);
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
