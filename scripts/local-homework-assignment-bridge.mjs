import crypto from 'node:crypto';
import {
  assertZaloDisposableProject,
  zaloDisposableDatabaseUrl,
  zaloDisposableFirebaseProject,
} from './zalo-disposable-config.mjs';

const SUPPORTED_KINDS = new Set(['thcs_test', 'ielts_writing']);
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/u;

function toFirestoreValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.filter((v) => v !== undefined).map(toFirestoreValue) } };
  }
  if (typeof value === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function normalizeMillis(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function inferMaterialMeta(contentRef, testDoc) {
  const kind = contentRef.contentKind;
  const title = String(
    contentRef.title || testDoc?.metadata?.title || testDoc?.title || 'Untitled Homework',
  ).trim();
  return kind === 'thcs_test'
    ? { materialTitle: title, materialType: 'thcs-test', materialSkill: 'reading' }
    : { materialTitle: title, materialType: 'test', materialSkill: 'writing' };
}

function makeJsonResponse(status, body, corsHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders },
  });
}

async function readDisposableRtdb(databaseUrl, accessToken, path, fetchImpl) {
  const res = await fetchImpl(`${databaseUrl}/${path}.json`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    redirect: 'error',
  });
  if (!res.ok) throw new Error(`RTDB read ${path} failed (${res.status}).`);
  return res.json();
}

function activeClassStudents(classRecord) {
  return Object.entries(classRecord.students ?? {}).flatMap(([key, student]) => {
    if (!student || typeof student !== 'object' || (student.status !== undefined && student.status !== 'active')) return [];
    const uid = student.uid || key;
    return SAFE_ID.test(key) && typeof uid === 'string' && SAFE_ID.test(uid) ? [[key, uid]] : [];
  });
}

async function readAuthorizedStudentIds(caller, { databaseUrl, accessToken, fetchImpl }) {
  const [classes, assignments] = await Promise.all([
    readDisposableRtdb(databaseUrl, accessToken, 'classes', fetchImpl),
    readDisposableRtdb(databaseUrl, accessToken, 'student_teacher_assignments', fetchImpl),
  ]);
  const ids = new Map();
  for (const cls of Object.values(classes ?? {})) {
    if ((cls?.createdBy || cls?.teacherId) !== caller.uid) continue;
    for (const [key, uid] of activeClassStudents(cls)) {
      ids.set(key, uid);
      ids.set(uid, uid);
    }
  }
  for (const link of Object.values(assignments ?? {})) {
    if (link?.teacherId === caller.uid && link.status === 'active' && typeof link.studentId === 'string' && SAFE_ID.test(link.studentId)) {
      if (!ids.has(link.studentId)) ids.set(link.studentId, link.studentId);
    }
  }
  return ids;
}

async function resolveTarget(target, caller, deps) {
  if (!target || (target.type !== 'class' && target.type !== 'students')) {
    return { error: { status: 400, reasonCode: 'TARGET_NOT_ALLOWED', message: 'Select a valid class or student target.' } };
  }
  if (target.type === 'class') {
    const classId = String(target.classId ?? '').trim();
    if (!SAFE_ID.test(classId)) return { error: { status: 400, reasonCode: 'TARGET_NOT_ALLOWED', message: 'A valid class ID is required.' } };
    const cls = await readDisposableRtdb(deps.databaseUrl, deps.accessToken, `classes/${encodeURIComponent(classId)}`, deps.fetchImpl);
    if (!cls || typeof cls !== 'object') {
      return { error: { status: 404, reasonCode: 'TARGET_NOT_ALLOWED', message: 'Class not found.' } };
    }
    const owner = String(cls.createdBy || cls.teacherId || '').trim();
    if (caller.role !== 'super_admin' && owner !== caller.uid) {
      return { error: { status: 403, reasonCode: 'TEACHER_NOT_ALLOWED', message: 'You do not own this class.' } };
    }
    const activeIds = [...new Set(activeClassStudents(cls).map(([, uid]) => uid))];
    return {
      target: { type: 'class', classId, className: String(target.className || cls.name || classId) },
      studentIds: activeIds,
    };
  }
  const requested = Array.isArray(target.studentIds) ? target.studentIds : [];
  if (requested.length === 0 || requested.some((id) => typeof id !== 'string' || !SAFE_ID.test(id.trim()))) {
    return { error: { status: 400, reasonCode: 'TARGET_NOT_ALLOWED', message: 'Select valid student IDs.' } };
  }
  const allowed = caller.role === 'super_admin' ? null : await readAuthorizedStudentIds(caller, deps);
  const students = new Map();
  for (const [index, rawId] of requested.entries()) {
    const id = rawId.trim();
    const uid = allowed ? allowed.get(id) : id;
    if (!uid) {
      return { error: { status: 403, reasonCode: 'TARGET_NOT_ALLOWED', message: 'You cannot assign to one or more of these students.' } };
    }
    const name = target.studentNames?.[index];
    if (!students.has(uid)) students.set(uid, typeof name === 'string' ? name : '');
  }
  const studentIds = [...students.keys()];
  return {
    target: {
      type: 'students',
      studentIds,
      ...(Array.isArray(target.studentNames) ? { studentNames: [...students.values()] } : {}),
    },
    studentIds,
  };
}

function writingPayload(testDoc, homework) {
  const { id, createdBy, materialId, materialTitle, target } = homework;
  const { description, duration, format } = testDoc.metadata;
  return {
    id: materialId, type: 'IELTS', testType: 'IELTS', skill: 'Writing', title: materialTitle,
    metadata: { title: materialTitle, description, duration, format },
    tasks: testDoc.tasks.map((task) => ({
      taskNumber: task.taskNumber,
      taskType: task.taskType,
      promptText: task.promptText,
      promptImageUrl: task.promptImageUrl,
      promptImageCaption: task.promptImageCaption,
      wordMinimum: task.wordMinimum,
      recommendedTimeMinutes: task.recommendedTimeMinutes,
    })),
    homeworkId: id,
    teacherId: createdBy,
    targetType: target.type,
    ...(target.type === 'class' ? { classId: target.classId } : {}),
  };
}

function assignmentAccessUpdates(testDoc, homework, studentIds) {
  const { id, materialId, studentSafeTestPayloadPath, target } = homework;
  if (studentSafeTestPayloadPath) {
    return {
      [studentSafeTestPayloadPath]: writingPayload(testDoc, homework),
      ...(target.type === 'students' ? {
        [`homework_student_safe_test_access/${id}`]: Object.fromEntries(studentIds.map((uid) => [uid, true])),
      } : {}),
    };
  }
  return Object.fromEntries(studentIds.map((uid) => [`homework_test_access/${materialId}/${uid}/${id}`, true]));
}

async function patchAssignmentAccess({ databaseUrl, accessToken, fetchImpl }, updates) {
  if (Object.keys(updates).length === 0) return;
  const response = await fetchImpl(`${databaseUrl}/.json`, {
    method: 'PATCH', redirect: 'error',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  if (!response.ok) throw new Error(`RTDB homework access write failed (${response.status}).`);
}

export function createLocalHomeworkAssignmentHandler(options) {
  const projectId = assertZaloDisposableProject(
    options.projectId || zaloDisposableFirebaseProject,
    'local-homework-assignment-bridge projectId',
  );
  const { databaseUrl = zaloDisposableDatabaseUrl } = options;
  if (databaseUrl !== zaloDisposableDatabaseUrl) {
    throw new Error('Local homework assignment bridge requires the exact disposable RTDB URL.');
  }
  const fetchImpl = options.fetchImpl || fetch;
  const nowFn = options.now || (() => Date.now());

  return async function handleLocalHomeworkAssignment(request, corsHeaders) {
    const caller = await options.authenticate(request);
    if (!caller) {
      return makeJsonResponse(401, { error: 'Unauthorized', reasonCode: 'INVALID_ASSIGNMENT_REQUEST' }, corsHeaders);
    }
    if (caller.role !== 'teacher' && caller.role !== 'super_admin') {
      return makeJsonResponse(403, { error: 'Teacher role is required.', reasonCode: 'TEACHER_NOT_ALLOWED' }, corsHeaders);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return makeJsonResponse(400, { error: 'Invalid JSON body.', reasonCode: 'INVALID_ASSIGNMENT_REQUEST' }, corsHeaders);
    }
    const contentRef = body?.contentRef;
    if (!SUPPORTED_KINDS.has(contentRef?.contentKind)) {
      return makeJsonResponse(400, {
        error: 'The local Zalo pilot bridge supports IELTS Writing and THCS assignments only.',
        reasonCode: 'UNSUPPORTED_CONTENT_KIND',
      }, corsHeaders);
    }
    const contentId = typeof contentRef.contentId === 'string' ? contentRef.contentId.trim() : '';
    if (!SAFE_ID.test(contentId)) {
      return makeJsonResponse(400, { error: 'A valid material ID is required.', reasonCode: 'INVALID_ASSIGNMENT_REQUEST' }, corsHeaders);
    }

    const now = nowFn();
    const availableFrom = normalizeMillis(body.availableFrom, now);
    const dueDate = normalizeMillis(body.dueDate, NaN);
    if (!Number.isFinite(dueDate)) {
      return makeJsonResponse(400, { error: 'Missing due date.', reasonCode: 'INVALID_ASSIGNMENT_REQUEST' }, corsHeaders);
    }

    const accessToken = await options.getAccessToken();
    const rtdb = { databaseUrl, accessToken, fetchImpl };
    const resolvedTarget = await resolveTarget(body.target, caller, rtdb);
    if (resolvedTarget.error) {
      return makeJsonResponse(resolvedTarget.error.status, resolvedTarget.error, corsHeaders);
    }

    const testDoc = await readDisposableRtdb(databaseUrl, accessToken, `tests/${encodeURIComponent(contentId)}`, fetchImpl);
    if (!testDoc || typeof testDoc !== 'object') {
      return makeJsonResponse(404, { error: 'Material not found.', reasonCode: 'CONTENT_NOT_FOUND' }, corsHeaders);
    }
    const ownsTest = [testDoc.ownerId, testDoc.createdBy, testDoc.teacherId, testDoc.userId].includes(caller.uid);
    if (caller.role !== 'super_admin' && testDoc.isPublic !== true && !ownsTest) {
      return makeJsonResponse(403, { error: 'You cannot assign this material.', reasonCode: 'TEACHER_NOT_ALLOWED' }, corsHeaders);
    }
    const isWriting = contentRef.contentKind === 'ielts_writing';
    const kindMatches = isWriting ? String(testDoc.skill).toLowerCase() === 'writing' : testDoc.testType === 'THCS-THPT';
    if (!kindMatches) {
      return makeJsonResponse(400, { error: 'Homework content kind does not match the material.', reasonCode: 'UNSUPPORTED_CONTENT_KIND' }, corsHeaders);
    }
    const launchable = isWriting
      ? testDoc.metadata?.format && Array.isArray(testDoc.tasks) && testDoc.tasks.length > 0
        && testDoc.tasks.every((task) => task?.promptText)
      : Number.isFinite(testDoc.publishedAt);
    if (!launchable) {
      return makeJsonResponse(400, { error: 'Assign a complete published test.', reasonCode: 'CONTENT_NOT_ASSIGNABLE' }, corsHeaders);
    }

    const meta = inferMaterialMeta(contentRef, testDoc);
    const assignmentId = `homework-${crypto.randomUUID()}`;
    const status = availableFrom > now ? 'scheduled' : dueDate < now ? 'past_due' : 'active';
    const homeworkDoc = {
      id: assignmentId,
      createdBy: caller.uid,
      createdAt: now,
      updatedAt: now,
      materialId: contentId,
      materialTitle: meta.materialTitle,
      materialType: meta.materialType,
      materialSkill: meta.materialSkill,
      contentRef,
      target: resolvedTarget.target,
      scheduling: { availableFrom, dueDate },
      config: body.config && typeof body.config === 'object' ? body.config : {},
      visibility: { showTimer: true, showAttempts: true, showDueDate: true, showQuestionCount: true, showDuration: true },
      status,
      tags: Array.isArray(body.tags) ? body.tags : [],
      archived: false,
      studentOverrides: {},
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : meta.materialTitle,
      description: typeof body.instructions === 'string' ? body.instructions : '',
      stats: { totalAssigned: resolvedTarget.studentIds.length, started: 0, submitted: 0, lateSubmissions: 0 },
      ...(isWriting ? { studentSafeTestPayloadPath: `homework_student_safe_tests/${assignmentId}` } : {}),
      ...(meta.materialType === 'thcs-test' && body.thcsConfig ? { thcsConfig: body.thcsConfig } : {}),
      ...(body.antiCheatConfig ? { antiCheatConfig: body.antiCheatConfig } : {}),
    };

    const updates = assignmentAccessUpdates(testDoc, homeworkDoc, resolvedTarget.studentIds);
    try {
      await patchAssignmentAccess(rtdb, updates);
    } catch (error) {
      return makeJsonResponse(502, { error: error.message, reasonCode: 'INVALID_ASSIGNMENT_REQUEST' }, corsHeaders);
    }

    const fsUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/homework_assignments?documentId=${encodeURIComponent(assignmentId)}`;
    const fsRes = await fetchImpl(fsUrl, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'x-goog-user-project': projectId,
      },
      body: JSON.stringify({ fields: toFirestoreValue(homeworkDoc).mapValue.fields }),
    });
    if (!fsRes.ok) {
      if (fsRes.status >= 400 && fsRes.status < 500 && fsRes.status !== 408) {
        const cleanup = Object.fromEntries(Object.keys(updates).map((key) => [key, null]));
        await patchAssignmentAccess(rtdb, cleanup).catch((error) => console.warn('Could not remove unused homework access:', error.message));
      }
      const detail = await fsRes.text().catch(() => '');
      return makeJsonResponse(502, {
        error: `Could not create disposable homework assignment (${fsRes.status}): ${detail.slice(0, 180)}`,
        reasonCode: 'INVALID_ASSIGNMENT_REQUEST',
      }, corsHeaders);
    }

    // Best-effort in-app notification baseline for assigned students.
    await Promise.all(resolvedTarget.studentIds.map(async (studentId) => {
      const notifId = `hw_${assignmentId}`;
      await fetchImpl(`${databaseUrl}/notifications/${encodeURIComponent(studentId)}/${encodeURIComponent(notifId)}.json`, {
        method: 'PUT',
        redirect: 'error',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: notifId,
          type: 'info',
          title: 'New Homework Assigned',
          message: `New homework: ${homeworkDoc.title}`,
          read: false,
          createdAt: now,
          link: `/student/homework/${assignmentId}`,
        }),
      }).then((response) => {
        if (!response.ok) throw new Error(`RTDB returned HTTP ${response.status}.`);
      }).catch((error) => console.warn('Could not write local homework notification:', error.message));
    }));

    return makeJsonResponse(201, {
      assignmentId,
      contentRef,
      materialTitle: meta.materialTitle,
      materialType: meta.materialType,
      totalAssigned: resolvedTarget.studentIds.length,
    }, corsHeaders);
  };
}
