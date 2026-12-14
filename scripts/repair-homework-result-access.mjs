#!/usr/bin/env node
/**
 * Auditable Systemic Homework Result Access Repair
 *
 * Verifies every submitted homework submission against canonical Firestore
 * assignments/submissions (+ writing_submissions for Writing) and RTDB
 * users/classes/test_results before preparing minimal, create-only/idempotent
 * authorization repairs:
 *   1. Writing homework -> creates verified schemaVersion 2 receipt under
 *      `result_notification_authority/{resultId}` (never overwrites existing).
 *   2. Non-Writing, non-Listening-engine homework -> ensures canonical
 *      `visibility` + `context.assignment.homeworkId` / `context.source`
 *      binding and backfills `teacher_result_keys/{ownerTeacherId}/{resultId}`.
 *
 * Dry-run by default. Pass `--apply` to execute writes.
 * Production (`temp-a1437`) writes additionally require `--confirm-prod-repair`.
 * Never mutates scores, answers, essays, or student/test identities.
 */

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SPARE_PROJECT = 'luyentap-pdf-qa-20261021';
const PROD_PROJECT = 'temp-a1437';
const DEFAULT_CUTOFF = '2026-10-02T02:22:09.862Z';

function dbOriginFor(project) {
  if (project === SPARE_PROJECT) return `https://${SPARE_PROJECT}-default-rtdb.asia-southeast1.firebasedatabase.app`;
  if (project === PROD_PROJECT) return `https://${PROD_PROJECT}-default-rtdb.firebaseio.com`;
  throw new Error(`Unsupported Firebase project: ${project}`);
}

export function parseArgs(argv) {
  let project = SPARE_PROJECT;
  let apply = false;
  let confirmProdRepair = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--project') {
      project = argv[++i];
      if (!project) throw new Error('Missing value for --project');
    } else if (arg === '--apply') {
      apply = true;
    } else if (arg === '--confirm-prod-repair') {
      confirmProdRepair = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (apply && project === PROD_PROJECT && !confirmProdRepair) {
    throw new Error('Refusing production repair without explicit --confirm-prod-repair.');
  }
  return { project, apply, confirmProdRepair };
}

function getAccessToken() {
  const output = process.platform === 'win32'
    ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "& gcloud.cmd 'auth' 'print-access-token'"], { encoding: 'utf8', windowsHide: true })
    : execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8', windowsHide: true });
  return output.trim();
}

function unwrapFirestoreValue(v) {
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(unwrapFirestoreValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = unwrapFirestoreValue(val);
    return out;
  }
  return v;
}

async function listCollection(token, project, collection) {
  const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  const docs = [];
  let pageToken = '';
  do {
    const url = `${base}/${collection}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, 'x-goog-user-project': project },
    });
    if (!res.ok) throw new Error(`Firestore ${collection} HTTP ${res.status}: ${await res.text()}`);
    const body = await res.json();
    for (const d of body.documents || []) {
      const id = d.name.split('/').pop();
      const obj = { id };
      for (const [k, v] of Object.entries(d.fields || {})) obj[k] = unwrapFirestoreValue(v);
      docs.push(obj);
    }
    pageToken = body.nextPageToken || '';
  } while (pageToken);
  return docs;
}

async function getActiveRulesetName(token, project) {
  const res = await fetch(`https://firebaserules.googleapis.com/v1/projects/${project}/releases/cloud.firestore`, {
    headers: { Authorization: `Bearer ${token}`, 'x-goog-user-project': project },
  });
  if (!res.ok) return `projects/${project}/rulesets/unknown`;
  const body = await res.json();
  return typeof body.rulesetName === 'string' ? body.rulesetName : `projects/${project}/rulesets/unknown`;
}

async function rtdbGet(token, origin, path) {
  const res = await fetch(`${origin}${path}.json`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`RTDB GET ${path} HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function rtdbPatch(token, origin, path, payload) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const res = await fetch(`${origin}${normalizedPath}.json`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`RTDB PATCH ${normalizedPath} HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function rtdbPutCreateOnly(token, origin, path, payload) {
  const res = await fetch(`${origin}${path}.json`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'if-match': 'null_etag',
    },
    body: JSON.stringify(payload),
  });
  if (res.status === 412) return 'already_exists';
  if (!res.ok) throw new Error(`RTDB PUT ${path} HTTP ${res.status}: ${await res.text()}`);
  return 'created';
}

function isStudentTargetedByHomework(hw, studentId, classes, groups) {
  const target = hw.target;
  if (!target || typeof target !== 'object') return false;
  if (target.type === 'students') {
    return Array.isArray(target.studentIds) && target.studentIds.includes(studentId);
  }
  if (target.type === 'class') {
    const cls = classes?.[target.classId];
    if (!cls) return false;
    return cls.createdBy === hw.createdBy && Boolean(cls.students?.[studentId]);
  }
  if (target.type === 'group') {
    const grp = groups.get(target.groupId);
    if (grp) return grp.teacherId === hw.createdBy && Array.isArray(grp.studentIds) && grp.studentIds.includes(studentId);
    return Array.isArray(target.studentIds) && target.studentIds.includes(studentId);
  }
  return false;
}

export function planRepairs({
  homeworks,
  submissions,
  writingSubmissions,
  groups,
  users,
  classes,
  testResults,
  teacherKeys,
  authorities,
  rulesetName,
}) {
  const hwMap = new Map(homeworks.map(h => [h.id, h]));
  const writingMap = new Map(writingSubmissions.map(w => [w.id, w]));
  const groupMap = new Map(groups.map(g => [g.id, g]));

  const plan = {
    writingReceipts: [],
    nonWritingKeyAndMetaRepairs: [],
    alreadyAuthorized: [],
    skipped: [],
  };

  for (const sub of submissions) {
    if (!sub.resultId) continue;
    const hw = hwMap.get(sub.homeworkId);
    if (!hw) {
      plan.skipped.push({ resultId: sub.resultId, homeworkId: sub.homeworkId, reason: 'homework_missing' });
      continue;
    }
    const resultId = sub.resultId;
    const result = testResults?.[resultId];
    if (!result) {
      plan.skipped.push({ resultId, homeworkId: hw.id, reason: 'test_result_missing' });
      continue;
    }
    const owner = hw.createdBy;
    const studentId = sub.studentId;
    if (!owner || users?.[owner]?.role !== 'teacher') {
      plan.skipped.push({ resultId, homeworkId: hw.id, reason: `owner_not_teacher:${owner}` });
      continue;
    }
    if (!studentId || users?.[studentId]?.role !== 'student') {
      plan.skipped.push({ resultId, homeworkId: hw.id, reason: `student_role_mismatch:${studentId}` });
      continue;
    }
    if (result.studentId !== studentId || result.resultId !== resultId) {
      plan.skipped.push({ resultId, homeworkId: hw.id, reason: 'result_identity_mismatch' });
      continue;
    }
    if (result.teacherId && result.teacherId !== owner) {
      plan.skipped.push({ resultId, homeworkId: hw.id, reason: `result_teacher_conflict:${result.teacherId}!==${owner}` });
      continue;
    }
    if (!isStudentTargetedByHomework(hw, studentId, classes, groupMap)) {
      // Allow historical records where the student left the class/target ONLY if submission.teacherId matches owner
      if (sub.teacherId !== owner) {
        plan.skipped.push({ resultId, homeworkId: hw.id, reason: 'student_not_in_target_and_submission_teacher_mismatch' });
        continue;
      }
    }

    // Case 1: Writing Homework -> requires schemaVersion 2 receipt in result_notification_authority
    if (result.testSkill === 'writing') {
      const existingAuth = authorities?.[resultId];
      if (existingAuth?.schemaVersion === 2 && existingAuth.ownerTeacherId === owner) {
        plan.alreadyAuthorized.push({ resultId, homeworkId: hw.id, kind: 'writing_v2' });
        continue;
      }
      if (existingAuth) {
        plan.skipped.push({ resultId, homeworkId: hw.id, reason: `existing_authority_conflict:v${existingAuth.schemaVersion}` });
        continue;
      }
      const writing = writingMap.get(resultId);
      const testId = result.testId || writing?.testMeta?.testId || hw.materialId;
      const submittedAt = Number.isSafeInteger(result.submittedAt) ? result.submittedAt : sub.submittedAt;
      const writingSubmittedAt = Number.isSafeInteger(result.createdAt) ? result.createdAt : submittedAt;
      const homeworkSubmittedAt = Number.isSafeInteger(sub.submittedAt) ? sub.submittedAt : submittedAt;

      // Check every leaf required by database.rules.json Writing v2 rule
      const ctx = result.context || {};
      const src = ctx.source || {};
      const hasForbiddenContext = Boolean(
        result.sessionCode || result.classId || result.courseId || result.moduleId
        || ctx.sessionCode || ctx.classId || ctx.courseId || src.classId || src.courseId
      );
      if (hasForbiddenContext) {
        plan.skipped.push({ resultId, homeworkId: hw.id, reason: 'writing_has_cross_context_fields' });
        continue;
      }

      const resultContextPatches = {};
      if (result.testType !== 'homework') resultContextPatches[`test_results/${resultId}/testType`] = 'homework';
      if (result.isGuest !== false) resultContextPatches[`test_results/${resultId}/isGuest`] = false;
      if (result.writingData?.submissionId !== resultId) resultContextPatches[`test_results/${resultId}/writingData/submissionId`] = resultId;
      if (ctx.type !== 'homework') resultContextPatches[`test_results/${resultId}/context/type`] = 'homework';
      if (src.type !== 'homework') resultContextPatches[`test_results/${resultId}/context/source/type`] = 'homework';
      if (src.id !== hw.id) resultContextPatches[`test_results/${resultId}/context/source/id`] = hw.id;
      if (src.submissionId !== resultId) resultContextPatches[`test_results/${resultId}/context/source/submissionId`] = resultId;
      if (ctx.assignment?.homeworkId !== hw.id) resultContextPatches[`test_results/${resultId}/context/assignment/homeworkId`] = hw.id;

      const receipt = {
        schemaVersion: 2,
        resultId,
        studentId,
        ownerTeacherId: owner,
        contextType: 'homework',
        homeworkId: hw.id,
        homeworkSubmissionId: sub.id,
        testId,
        writingSubmittedAt,
        homeworkSubmittedAt,
        submittedAt,
        sourceRulesetName: rulesetName,
        sourceRulesCutoff: DEFAULT_CUTOFF,
      };
      plan.writingReceipts.push({
        resultId,
        homeworkId: hw.id,
        title: hw.title || hw.materialTitle,
        owner,
        receipt,
        resultContextPatches,
      });
      continue;
    }

    // Case 2: Listening engine homework (schemaVersion 4) — already handled by upload-worker
    if (result.deliveryEngine === 'listening') {
      const existingAuth = authorities?.[resultId];
      if (existingAuth?.schemaVersion === 4 && existingAuth.ownerTeacherId === owner) {
        plan.alreadyAuthorized.push({ resultId, homeworkId: hw.id, kind: 'listening_v4' });
      } else {
        plan.skipped.push({ resultId, homeworkId: hw.id, reason: 'listening_engine_missing_v4_authority' });
      }
      continue;
    }

    // Case 3: Non-writing, non-listening-engine homework (Reading V2, THCS, Quiz, IELTS Reading, legacy Listening solo)
    const existingAuth = authorities?.[resultId];
    if (existingAuth?.schemaVersion === 3 && existingAuth.ownerTeacherId === owner && result.thcsData) {
      plan.alreadyAuthorized.push({ resultId, homeworkId: hw.id, kind: 'thcs_v3' });
      continue;
    }
    const vis = result.visibility || {};
    const ctx = result.context || {};
    const src = ctx.source || {};
    const alreadyReadableByKey = (
      vis.ownershipResolved === true
      && vis.visibilityOwnerTeacherId === owner
      && vis.contextType === 'homework'
      && vis.sourceType === 'homework'
      && vis.homeworkId === hw.id
      && vis.sourceId === hw.id
      && ctx.type === 'homework'
      && ctx.assignment?.homeworkId === hw.id
      && src.type === 'homework'
      && src.id === hw.id
      && teacherKeys?.[owner]?.[resultId] === true
    );
    if (alreadyReadableByKey) {
      plan.alreadyAuthorized.push({ resultId, homeworkId: hw.id, kind: 'non_writing_key' });
      continue;
    }

    const patches = {};
    if (teacherKeys?.[owner]?.[resultId] !== true) {
      patches[`teacher_result_keys/${owner}/${resultId}`] = true;
    }
    const needsVisRepair = !(
      vis.ownershipResolved === true
      && vis.visibilityOwnerTeacherId === owner
      && vis.contextType === 'homework'
      && vis.sourceType === 'homework'
      && vis.homeworkId === hw.id
      && vis.sourceId === hw.id
    );
    if (needsVisRepair) {
      patches[`test_results/${resultId}/visibility`] = {
        ...vis,
        contextType: 'homework',
        sourceType: 'homework',
        sourceId: hw.id,
        homeworkId: hw.id,
        ownershipResolved: true,
        visibilityOwnerTeacherId: owner,
        ownerResolutionSource: 'homework.createdBy',
        unresolvedReason: null,
        sourceNameSnapshot: vis.sourceNameSnapshot || hw.title || hw.materialTitle || result.testTitle || 'Homework',
      };
      patches[`reports/result_visibility/unresolved/${resultId}`] = null;
    }
    if (ctx.type !== 'homework') patches[`test_results/${resultId}/context/type`] = 'homework';
    if (ctx.assignment?.homeworkId !== hw.id) patches[`test_results/${resultId}/context/assignment/homeworkId`] = hw.id;
    if (src.type !== 'homework') patches[`test_results/${resultId}/context/source/type`] = 'homework';
    if (src.id !== hw.id) patches[`test_results/${resultId}/context/source/id`] = hw.id;

    plan.nonWritingKeyAndMetaRepairs.push({
      resultId,
      homeworkId: hw.id,
      title: hw.title || hw.materialTitle,
      materialType: hw.materialType,
      owner,
      keyOnly: !needsVisRepair && Object.keys(patches).length === 1,
      patches,
    });
  }

  return plan;
}

async function main() {
  const { project, apply } = parseArgs(process.argv.slice(2));
  const origin = dbOriginFor(project);
  const token = getAccessToken();

  const restoring = await rtdbGet(token, origin, '/system_flags/restore_in_progress');
  if (restoring === true) {
    throw new Error('Aborting: system_flags/restore_in_progress is active.');
  }

  const [
    homeworks,
    submissions,
    writingSubmissions,
    groups,
    users,
    classes,
    testResults,
    teacherKeys,
    authorities,
    rulesetName,
  ] = await Promise.all([
    listCollection(token, project, 'homework_assignments'),
    listCollection(token, project, 'homework_submissions'),
    listCollection(token, project, 'writing_submissions'),
    listCollection(token, project, 'student_groups'),
    rtdbGet(token, origin, '/users'),
    rtdbGet(token, origin, '/classes'),
    rtdbGet(token, origin, '/test_results'),
    rtdbGet(token, origin, '/teacher_result_keys'),
    rtdbGet(token, origin, '/result_notification_authority'),
    getActiveRulesetName(token, project),
  ]);

  const plan = planRepairs({
    homeworks,
    submissions,
    writingSubmissions,
    groups,
    users,
    classes,
    testResults,
    teacherKeys,
    authorities,
    rulesetName,
  });

  const keyOnlyCount = plan.nonWritingKeyAndMetaRepairs.filter(r => r.keyOnly).length;
  const metaAndKeyCount = plan.nonWritingKeyAndMetaRepairs.length - keyOnlyCount;

  console.log(JSON.stringify({
    project,
    mode: apply ? 'APPLY' : 'DRY_RUN',
    rulesetName,
    summary: {
      alreadyAuthorized: plan.alreadyAuthorized.length,
      writingReceiptsToCreate: plan.writingReceipts.length,
      nonWritingKeyOnlyBackfills: keyOnlyCount,
      nonWritingMetaAndKeyRepairs: metaAndKeyCount,
      skipped: plan.skipped.length,
    },
    skippedDetails: plan.skipped,
  }, null, 2));

  if (!apply) {
    console.log('\nDry-run complete. Re-run with --apply to execute these repairs.');
    return;
  }

  let writingCreated = 0;
  let writingAlreadyExists = 0;
  for (const item of plan.writingReceipts) {
    if (Object.keys(item.resultContextPatches).length > 0) {
      await rtdbPatch(token, origin, '', item.resultContextPatches);
    }
    const status = await rtdbPutCreateOnly(token, origin, `/result_notification_authority/${item.resultId}`, item.receipt);
    if (status === 'created') writingCreated += 1;
    else writingAlreadyExists += 1;
  }

  const combinedNonWritingPatches = {};
  for (const item of plan.nonWritingKeyAndMetaRepairs) {
    Object.assign(combinedNonWritingPatches, item.patches);
  }
  if (Object.keys(combinedNonWritingPatches).length > 0) {
    await rtdbPatch(token, origin, '', combinedNonWritingPatches);
  }

  console.log(JSON.stringify({
    applied: true,
    project,
    writingCreated,
    writingAlreadyExists,
    nonWritingRecordsRepaired: plan.nonWritingKeyAndMetaRepairs.length,
    nonWritingPathsPatched: Object.keys(combinedNonWritingPatches).length,
  }, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
