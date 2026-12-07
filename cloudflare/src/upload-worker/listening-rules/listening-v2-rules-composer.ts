/**
 * Deterministic RTDB Security Rules Fragment Composer for Listening V2 (M4+).
 *
 * Composes all Listening V2 teacher lifecycle (`auth.token.lp`), student Course
 * submit (`auth.token.lcs`), media asset carry-forward, Course placement
 * reservation, archive index, and `listening_v2/*` rules deterministically onto
 * `database.rules.json` without stacking legacy `_part_` OR-branches.
 */

import {
  buildForeignAssetAuth,
  buildListeningV2ArchiveIndexRules,
  buildListeningV2Tree,
  IS_STUDENT,
  IS_SUPER_ADMIN,
  IS_TEACHER,
  LP_VERSION_WRITER_OPS,
  type JsonRecord,
} from './listening-v2-rules-builders.ts';

export const LISTENING_V2_RULES_COMPOSER_VERSION = 'lisv2-m5b-v1';

const NOT_RESTORING =
  "data.child('system_flags/restore_in_progress').val() !== true"
  + " && data.child('system_flags/restore_in_progress/active').val() !== true"
  + " && data.child('system_flags/restore_in_progress/inProgress').val() !== true";

const ACTIVE_USER_FLAGS =
  "root.child('users').child(auth.uid).child('forceReauth').val() !== true"
  + " && root.child('users').child(auth.uid).child('disabled').val() !== true"
  + " && root.child('users').child(auth.uid).child('status').val() !== 'blocked'"
  + " && root.child('users').child(auth.uid).child('status').val() !== 'disabled'"
  + " && root.child('users').child(auth.uid).child('status').val() !== 'inactive'"
  + " && root.child('users').child(auth.uid).child('status').val() !== 'suspended'";

const TEACHER_OR_ADMIN = `(${IS_TEACHER} || ${IS_SUPER_ADMIN})`;

const LCS_SUBMIT_CLAIM =
  `auth != null && auth.token.lcs_until >= now && auth.uid === auth.token.lcs_sid && ${IS_STUDENT} && auth.token.lcs_pid != null && auth.token.lcs_resId === $resultId && ((auth.token.lcs_op === 'm4_submit' && auth.token.lcs_subId != null) || (auth.token.lcs_op === 'm5_submit' && auth.token.lcs_attId != null))`;

export const LISV2_ROOT_LP_MARKER = ' && (auth == null || auth.token.lp_id == null || ';
export const LISV2_LCS_RESULT_MARKER = ' || (auth != null && auth.token.lcs_';
const LISV2_TEST_RESULT_GUARD_MARKER = " && newData.child('deliveryEngine').val() !== 'listening-v2'";
const LISV2_COURSE_MATERIAL_WRITE_MARKER = " && (data.child('materialKind').val() !== 'listening-v2-part'";

function buildRootLpGuard(): string {
  const publishOp =
    "auth.token.lp_op === 'publish'"
    + " && data.child('listening_v2/drafts').child(auth.token.lp_id).child('ownerId').val() === auth.uid"
    + " && data.child('listening_v2/drafts').child(auth.token.lp_id).child('revision').val() === auth.token.lp_rev"
    + " && newData.child('listening_v2/drafts').child(auth.token.lp_id).child('revision').val() === auth.token.lp_rev + 1"
    + " && newData.child('listening_v2/drafts').child(auth.token.lp_id).child('publishedVersionId').val() !== data.child('listening_v2/drafts').child(auth.token.lp_id).child('publishedVersionId').val()";

  const archiveOp =
    "auth.token.lp_op === 'archive' && auth.token.lp_ver != null"
    + " && data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('state').val() === 'published'"
    + " && data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionId').val() === auth.token.lp_ver"
    + ` && (data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('ownerId').val() === auth.uid || ${IS_SUPER_ADMIN})`
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('state').val() === 'archived'"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('visibility').val() === 'private'"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('archivedFromVisibility').val() === data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('visibility').val()"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionId').val() === auth.token.lp_ver";

  const restoreOp =
    "auth.token.lp_op === 'restore' && auth.token.lp_ver != null"
    + " && data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('materialKind').val() === 'listening-v2-part'"
    + " && data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('state').val() === 'archived'"
    + " && data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionId').val() === auth.token.lp_ver"
    + ` && (data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('ownerId').val() === auth.uid || ${IS_SUPER_ADMIN})`
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('state').val() === 'published'"
    + " && !newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('archivedFromVisibility').exists()"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionId').val() === auth.token.lp_ver"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionNumber').val() === data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionNumber').val()"
    + " && !newData.child('material_catalog/material_archive_indexes/by_owner').child(data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('ownerId').val()).child('listening-v2-part').child(auth.token.lp_id).exists()";

  const upgradeRefOp =
    "auth.token.lp_op === 'upgrade_ref' && auth.token.lp_fromVer != null && auth.token.lp_toVer != null"
    + " && (!data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('materialKind').exists() || data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('materialKind').val() === 'listening-v2-full-test')"
    + " && data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('state').val() === 'published'"
    + " && data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionId').val() === auth.token.lp_fromVer"
    + " && data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('ownerId').val() === auth.uid"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('visibility').val() === data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('visibility').val()"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionId').val() === auth.token.lp_toVer"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionNumber').val() === data.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionNumber').val() + 1"
    + " && (auth.token.lp_draftRev == null || (data.child('listening_v2/drafts').child(auth.token.lp_id).child('revision').val() === auth.token.lp_draftRev && newData.child('listening_v2/drafts').child(auth.token.lp_id).child('revision').val() === auth.token.lp_draftRev + 1 && newData.child('listening_v2/drafts').child(auth.token.lp_id).child('publishedVersionId').val() === auth.token.lp_toVer))";

  const cloneOp =
    "auth.token.lp_op === 'clone' && auth.token.lp_toVer != null && auth.token.lp_opId != null"
    + " && !data.child('listening_v2/material_metadata').child(auth.token.lp_id).exists()"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('materialKind').val() === 'listening-v2-part'"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('state').val() === 'published'"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('visibility').val() === 'private'"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionId').val() === auth.token.lp_toVer"
    + " && newData.child('listening_v2/material_metadata').child(auth.token.lp_id).child('latestVersionNumber').val() === 1";

  return (
    `(auth == null || auth.token.lp_id == null || (auth != null && auth.token.lp_id != null && auth.token.lp_until >= now`
    + ` && ${NOT_RESTORING} && ${TEACHER_OR_ADMIN} && ${ACTIVE_USER_FLAGS}`
    + ` && ((${publishOp}) || (${archiveOp}) || (${restoreOp}) || (${upgradeRefOp}) || (${cloneOp}))))`
  );
}

function buildRootLcsGuard(): string {
  const m4Submit =
    "auth.token.lcs_op === 'm4_submit'"
    + " && auth.token.lcs_until >= now && auth.uid === auth.token.lcs_sid"
    + " && auth.token.lcs_pid != null && auth.token.lcs_subId != null && auth.token.lcs_resId != null"
    + ` && ${NOT_RESTORING} && ${IS_STUDENT} && ${ACTIVE_USER_FLAGS}`
    + " && !data.child('test_results').child(auth.token.lcs_resId).exists()"
    + " && !data.child('listening_v2/course_draft_claims').child(auth.token.lcs_pid).child(auth.token.lcs_sid).child(auth.token.lcs_subId).exists()"
    + " && newData.child('test_results').child(auth.token.lcs_resId).exists()"
    + " && newData.child('listening_v2/course_draft_claims').child(auth.token.lcs_pid).child(auth.token.lcs_sid).child(auth.token.lcs_subId).child('kind').val() === 'm4_submitted'"
    + " && newData.child('listening_v2/course_draft_claims').child(auth.token.lcs_pid).child(auth.token.lcs_sid).child(auth.token.lcs_subId).child('resultId').val() === auth.token.lcs_resId";

  const pl = "data.child('course_materials').child(auth.token.lcs_pid)";
  const matId = `${pl}.child('materialId').val()`;
  const meta = `data.child('listening_v2/material_metadata').child(${matId})`;
  const activeNew = "newData.child('listening_v2/course_active_attempts').child(auth.token.lcs_pid).child(auth.token.lcs_sid)";
  const pinNew = "newData.child('listening_v2/course_attempt_pins').child(auth.token.lcs_pid).child(auth.token.lcs_sid).child(auth.token.lcs_attId)";
  const claimNew = "newData.child('listening_v2/course_draft_claims').child(auth.token.lcs_pid).child(auth.token.lcs_sid).child(auth.token.lcs_subId)";

  const m5StartVersionOk =
    `((${pl}.child('snapshotVersionId').isString() && ${pl}.child('snapshotVersionId').val() === auth.token.lcs_ver)`
    + ` || (!${pl}.child('snapshotVersionId').exists()`
    + ` && (!${meta}.child('materialKind').exists() || ${meta}.child('materialKind').val() === 'listening-v2-full-test')`
    + ` && ${meta}.child('state').val() === 'published'`
    + ` && ${meta}.child('latestVersionId').val() === auth.token.lcs_ver`
    + ` && (data.child('courses').child(${pl}.child('courseId').val()).child('ownerId').val() === ${meta}.child('ownerId').val() || ${meta}.child('visibility').val() === 'public')))`;

  const m5StartAttachOk =
    `((auth.token.lcs_subId == null && !${pinNew}.child('attachedM4DraftSubmissionId').exists())`
    + " || (auth.token.lcs_subId != null"
    + " && !data.child('listening_v2/course_attempt_pins').child(auth.token.lcs_pid).child(auth.token.lcs_sid).exists()"
    + " && !data.child('listening_v2/course_draft_claims').child(auth.token.lcs_pid).child(auth.token.lcs_sid).child(auth.token.lcs_subId).exists()"
    + ` && ${pinNew}.child('attachedM4DraftSubmissionId').val() === auth.token.lcs_subId`
    + ` && ${claimNew}.child('kind').val() === 'm5_attached'`
    + ` && ${claimNew}.child('attemptId').val() === auth.token.lcs_attId`
    + ` && ${claimNew}.child('versionId').val() === auth.token.lcs_ver))`;

  const buildActiveEnrollmentCheck = (courseIdExpr: string) =>
    "auth.token.lcs_enrId != null"
    + ` && !data.child('courses').child(${courseIdExpr}).child('archivedAt').exists()`
    + " && data.child('course_enrollments').child(auth.token.lcs_enrId).child('studentId').val() === auth.uid"
    + ` && data.child('course_enrollments').child(auth.token.lcs_enrId).child('courseId').val() === ${courseIdExpr}`
    + " && data.child('course_enrollments').child(auth.token.lcs_enrId).child('status').val() === 'active'"
    + " && (data.child('course_enrollments').child(auth.token.lcs_enrId).child('expiresAt').val() === 0 || data.child('course_enrollments').child(auth.token.lcs_enrId).child('expiresAt').val() > now)";

  const m5Start =
    "auth.token.lcs_op === 'm5_start'"
    + " && auth.token.lcs_until >= now && auth.uid === auth.token.lcs_sid"
    + " && auth.token.lcs_pid != null && auth.token.lcs_attId != null && auth.token.lcs_ver != null"
    + ` && ${NOT_RESTORING} && ${IS_STUDENT} && ${ACTIVE_USER_FLAGS}`
    + " && !data.child('listening_v2/course_active_attempts').child(auth.token.lcs_pid).child(auth.token.lcs_sid).exists()"
    + " && !data.child('listening_v2/course_attempt_pins').child(auth.token.lcs_pid).child(auth.token.lcs_sid).child(auth.token.lcs_attId).exists()"
    + ` && ${pl}.exists() && ${pl}.child('materialKind').val() !== 'book-delivery'`
    + ` && ${buildActiveEnrollmentCheck(`${pl}.child('courseId').val()`)}`
    + ` && ${activeNew}.child('attemptId').val() === auth.token.lcs_attId`
    + ` && ${activeNew}.child('versionId').val() === auth.token.lcs_ver`
    + ` && ${activeNew}.child('courseId').val() === ${pl}.child('courseId').val()`
    + ` && ${activeNew}.child('moduleId').val() === ${pl}.child('moduleId').val()`
    + ` && ${activeNew}.child('materialId').val() === ${matId}`
    + ` && ${pinNew}.child('attemptId').val() === auth.token.lcs_attId`
    + ` && ${pinNew}.child('versionId').val() === auth.token.lcs_ver`
    + ` && ${pinNew}.child('status').val() === 'in_progress'`
    + ` && ${pinNew}.child('courseId').val() === ${pl}.child('courseId').val()`
    + ` && ${pinNew}.child('moduleId').val() === ${pl}.child('moduleId').val()`
    + ` && ${pinNew}.child('materialId').val() === ${matId}`
    + ` && ${m5StartVersionOk} && ${m5StartAttachOk}`;

  const pinOld = "data.child('listening_v2/course_attempt_pins').child(auth.token.lcs_pid).child(auth.token.lcs_sid).child(auth.token.lcs_attId)";
  const m5Submit =
    "auth.token.lcs_op === 'm5_submit'"
    + " && auth.token.lcs_until >= now && auth.uid === auth.token.lcs_sid"
    + " && auth.token.lcs_pid != null && auth.token.lcs_attId != null && auth.token.lcs_resId != null"
    + ` && ${NOT_RESTORING} && ${IS_STUDENT} && ${ACTIVE_USER_FLAGS}`
    + ` && ${buildActiveEnrollmentCheck(`${pinOld}.child('courseId').val()`)}`
    + " && !data.child('test_results').child(auth.token.lcs_resId).exists()"
    + " && data.child('listening_v2/course_active_attempts').child(auth.token.lcs_pid).child(auth.token.lcs_sid).child('attemptId').val() === auth.token.lcs_attId"
    + ` && ${pinOld}.child('status').val() === 'in_progress'`
    + " && newData.child('test_results').child(auth.token.lcs_resId).exists()"
    + ` && newData.child('test_results').child(auth.token.lcs_resId).child('listeningContext/versionId').val() === ${pinOld}.child('versionId').val()`
    + ` && newData.child('test_results').child(auth.token.lcs_resId).child('listeningContext/courseAttemptId').val() === auth.token.lcs_attId`
    + ` && newData.child('test_results').child(auth.token.lcs_resId).child('testId').val() === ${pinOld}.child('materialId').val()`
    + ` && newData.child('test_results').child(auth.token.lcs_resId).child('courseId').val() === ${pinOld}.child('courseId').val()`
    + ` && newData.child('test_results').child(auth.token.lcs_resId).child('moduleId').val() === ${pinOld}.child('moduleId').val()`
    + " && newData.child('test_results_by_student').child(auth.token.lcs_sid).child(auth.token.lcs_resId).exists()"
    + " && newData.child('test_results_by_session').child(auth.token.lcs_attId).child(auth.token.lcs_resId).exists()"
    + ` && newData.child('test_results_by_course').child(${pinOld}.child('courseId').val()).child(auth.token.lcs_sid).child(auth.token.lcs_resId).exists()`
    + ` && newData.child('teacher_result_keys').child(data.child('courses').child(${pinOld}.child('courseId').val()).child('ownerId').val()).child(auth.token.lcs_resId).val() === true`
    + ` && ${pinNew}.child('status').val() === 'completed'`
    + ` && ${pinNew}.child('resultId').val() === auth.token.lcs_resId`
    + ` && !${activeNew}.exists()`;

  return `(auth == null || auth.token.lcs_op == null || (auth != null && ((${m4Submit}) || (${m5Start}) || (${m5Submit}))))`;
}

function buildMediaAssetWriteRule(): string {
  const publishB2 =
    "auth.token.lp_op === 'publish' && auth.token.lp_id != null && auth.token.lp_until >= now"
    + " && !data.exists() && newData.exists()"
    + " && newData.child('ownerId').val() === auth.uid"
    + " && newData.child('sourceDraftId').val() === auth.token.lp_id"
    + " && newData.child('testType').val() === 'listening-v2'"
    + " && newData.child('storageProvider').val() === 'b2'"
    + " && newData.parent().parent().child('listening_v2/versions').child(newData.parent().parent().child('listening_v2/drafts').child(auth.token.lp_id).child('publishedVersionId').val()).child('assetIds').child($assetId).val() === true"
    + " && newData.child('references/versions').child(newData.parent().parent().child('listening_v2/drafts').child(auth.token.lp_id).child('publishedVersionId').val()).val() === true"
    + " && !newData.child('replacement').exists() && !newData.child('references/tests').exists()";

  const cloneR2 =
    "auth.token.lp_op === 'clone' && auth.token.lp_id != null && auth.token.lp_toVer != null && auth.token.lp_until >= now"
    + " && !data.exists() && newData.exists()"
    + " && !root.child('listening_v2/material_metadata').child(auth.token.lp_id).exists()"
    + " && newData.child('ownerId').val() === auth.uid"
    + " && newData.child('canonicalAssetId').val() === $assetId"
    + " && newData.child('state').val() === 'committed'"
    + " && !newData.child('storageProvider').exists()"
    + " && newData.parent().parent().child('listening_v2/versions').child(auth.token.lp_toVer).child('assetIds').child($assetId).val() === true"
    + " && newData.child('references/versions').child(auth.token.lp_toVer).val() === true"
    + " && !newData.child('replacement').exists() && !newData.child('references/tests').exists()";

  return `auth != null && ((${publishB2}) || (${cloneR2}))`;
}

function buildMediaAssetVersionRefRules(): { '.write': string; '.validate': string } {
  const newRoot = 'newData.parent().parent().parent().parent().parent()';
  const versionExpr = `${newRoot}.child('listening_v2/versions').child($versionId)`;
  const assetRoot = "root.child('media_assets').child($assetId)";
  const assetAuth = buildForeignAssetAuth(
    versionExpr,
    '$assetId',
    `${assetRoot}.child('ownerId').val()`,
    assetRoot,
  );

  return {
    '.write':
      `auth != null && ${LP_VERSION_WRITER_OPS} && auth.token.lp_id != null && auth.token.lp_until >= now`
      + ` && !data.exists() && newData.val() === true && ${assetAuth}`,
    '.validate':
      `auth != null && ${LP_VERSION_WRITER_OPS} && auth.token.lp_id != null && auth.token.lp_until >= now`
      + ` && newData.val() === true`
      + ` && ${versionExpr}.child('ownerId').val() === auth.uid`
      + ` && ${versionExpr}.child('assetIds').child($assetId).val() === true`
      + ` && (${versionExpr}.child('testId').val() === auth.token.lp_id`
      + ` || (auth.token.lp_op === 'publish' && ${versionExpr}.child('materialKind').val() === 'listening-v2-part'`
      + ` && ${newRoot}.child('listening_v2/material_metadata').child(${versionExpr}.child('testId').val()).child('sourceFullTestId').val() === auth.token.lp_id))`,
  };
}

function buildCourseMaterialsValidateRule(): string {
  const meta = "root.child('listening_v2/material_metadata').child(newData.child('materialId').val())";
  const ver = "root.child('listening_v2/versions').child(newData.child('snapshotVersionId').val())";
  const isLisV2Target =
    `(newData.child('materialId').isString() && ${meta}.child('engine').val() === 'listening-v2')`
    + " || newData.child('materialKind').val() === 'listening-v2-part'"
    + " || newData.child('materialKind').val() === 'listening-v2-full-test'";

  const canonicalPublicAudioEligible =
    `(${ver}.child('publishedVisibility').val() === 'public'`
    + ` || ${meta}.child('everPublicVersionIds').child(newData.child('snapshotVersionId').val()).val() === true`
    + ` || (${meta}.child('latestVersionId').val() === newData.child('snapshotVersionId').val() && ${meta}.child('visibility').val() === 'public'))`;

  const kindMatchesMetaAndVer =
    `((newData.child('materialKind').val() === 'listening-v2-part' && ${meta}.child('materialKind').val() === 'listening-v2-part' && ${ver}.child('materialKind').val() === 'listening-v2-part')`
    + ` || (newData.child('materialKind').val() === 'listening-v2-full-test' && (!${meta}.child('materialKind').exists() || ${meta}.child('materialKind').val() === 'listening-v2-full-test') && (!${ver}.child('materialKind').exists() || ${ver}.child('materialKind').val() === 'listening-v2-full-test')))`;

  const existingValidatedUnchanged =
    "data.exists()"
    + ` && (data.child('placementPinRuleVersion').val() >= 2 || (data.child('materialKind').val() === 'listening-v2-part' && ${meta}.child('ownerId').val() === auth.uid))`
    + " && data.child('courseId').val() === newData.child('courseId').val()"
    + " && data.child('moduleId').val() === newData.child('moduleId').val()"
    + " && data.child('materialId').val() === newData.child('materialId').val()"
    + " && data.child('snapshotVersionId').val() === newData.child('snapshotVersionId').val()";

  const fullAdoptionCheck =
    `${meta}.child('state').val() === 'published'`
    + ` && (${meta}.child('ownerId').val() === auth.uid`
    + ` || (${meta}.child('visibility').val() === 'public' && ${meta}.child('latestVersionId').val() === newData.child('snapshotVersionId').val()))`;

  const legacyUnpinnedReorder =
    "data.exists() && !data.child('placementPinRuleVersion').exists() && !newData.child('placementPinRuleVersion').exists()"
    + " && !data.child('snapshotVersionId').exists() && !newData.child('snapshotVersionId').exists()"
    + " && data.child('courseId').val() === newData.child('courseId').val()"
    + " && data.child('moduleId').val() === newData.child('moduleId').val()"
    + " && data.child('materialId').val() === newData.child('materialId').val()"
    + ` && ${meta}.child('materialKind').val() !== 'listening-v2-part'`;

  const validatedLisV2Placement =
    "auth != null"
    + " && root.child('courses').child(newData.child('courseId').val()).child('ownerId').val() === auth.uid"
    + " && root.child('course_modules').child(newData.child('moduleId').val()).child('courseId').val() === newData.child('courseId').val()"
    + " && newData.child('isCopy').val() === false"
    + " && newData.child('titleSnapshot').isString()"
    + " && newData.child('snapshotVersionId').isString()"
    + " && newData.child('placementPinRuleVersion').val() === 2"
    + " && newData.child('publicAudioEligible').isBoolean()"
    + ` && (newData.child('publicAudioEligible').val() === ${canonicalPublicAudioEligible} || (${existingValidatedUnchanged} && newData.child('publicAudioEligible').val() === data.child('publicAudioEligible').val()))`
    + ` && ${kindMatchesMetaAndVer}`
    + ` && ${ver}.child('testId').val() === newData.child('materialId').val()`
    + ` && ${ver}.child('ownerId').val() === ${meta}.child('ownerId').val()`
    + ` && ((${existingValidatedUnchanged}) || (${fullAdoptionCheck}))`;

  return (
    `((!(${isLisV2Target}) && !newData.child('placementPinRuleVersion').exists())`
    + ` || ((${isLisV2Target}) && ((${validatedLisV2Placement}) || (${legacyUnpinnedReorder}))))`
  );
}

function buildTestsWriteListeningV2Branch(): string {
  const lpWrite =
    `${IS_TEACHER} && auth.token.lp_id === $testId && auth.token.lp_until >= now`
    + " && (auth.token.lp_op === 'publish' || auth.token.lp_op === 'archive' || auth.token.lp_op === 'upgrade_ref')"
    + " && newData.child('engine').val() === 'listening-v2'"
    + " && newData.child('ownerId').val() === auth.uid"
    + " && newData.child('listeningV2VersionId').isString()"
    + " && !newData.child('questions').exists() && !newData.child('interactions').exists() && !newData.child('document').exists() && !newData.child('scoringRule').exists()"
    + " && (!data.exists() || (data.child('engine').val() === 'listening-v2' && data.child('ownerId').val() === auth.uid))";

  const ownerVisibilityToggle =
    `${IS_TEACHER} && data.exists() && newData.exists()`
    + " && data.child('engine').val() === 'listening-v2' && newData.child('engine').val() === 'listening-v2'"
    + " && data.child('ownerId').val() === auth.uid && newData.child('ownerId').val() === auth.uid"
    + " && newData.child('listeningV2VersionId').val() === data.child('listeningV2VersionId').val()"
    + " && newData.child('isPublished').val() === data.child('isPublished').val()"
    + " && newData.child('title').val() === data.child('title').val()"
    + " && !newData.child('questions').exists() && !newData.child('interactions').exists() && !newData.child('document').exists() && !newData.child('scoringRule').exists()";

  return `auth != null && (${IS_SUPER_ADMIN} || (${lpWrite}) || (${ownerVisibilityToggle}))`;
}

function stripExistingSuffix(expr: string, marker: string): string {
  const index = expr.indexOf(marker);
  return index === -1 ? expr : expr.slice(0, index);
}

function wrapWithOrBranch(existingExpr: string, branchExpr: string): string {
  const stripped = stripExistingSuffix(existingExpr, LISV2_LCS_RESULT_MARKER);
  return `${stripped} || (${branchExpr})`;
}

export function hasBalancedParentheses(expression: string): boolean {
  let depth = 0;
  for (const ch of expression) {
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

export function composeListeningV2Rules<T extends { rules: JsonRecord }>(baseDocument: T): T {
  const next = JSON.parse(JSON.stringify(baseDocument)) as T;
  const rules = next.rules;

  const rootPrefix = stripExistingSuffix(String(rules['.validate'] ?? ''), LISV2_ROOT_LP_MARKER);
  rules['.validate'] = `${rootPrefix} && ${buildRootLpGuard()} && ${buildRootLcsGuard()}`;

  const mediaAsset = (rules.media_assets as JsonRecord).$assetId as JsonRecord;
  mediaAsset['.write'] = buildMediaAssetWriteRule();
  const versionRefs = ((mediaAsset.references as JsonRecord).versions as JsonRecord).$versionId as JsonRecord;
  const refRules = buildMediaAssetVersionRefRules();
  versionRefs['.write'] = refRules['.write'];
  versionRefs['.validate'] = refRules['.validate'];

  const courseMaterial = (rules.course_materials as JsonRecord).$materialId as JsonRecord;
  const rawCmWrite = String(courseMaterial['.write'] ?? '');
  const cmOwnerGuard =
    "((data.child('materialKind').val() !== 'listening-v2-part'"
    + " && data.child('materialKind').val() !== 'listening-v2-full-test'"
    + " && !data.child('placementPinRuleVersion').exists()"
    + " && (!data.child('materialId').isString() || root.child('listening_v2/material_metadata').child(data.child('materialId').val()).child('engine').val() !== 'listening-v2'))"
    + " || root.child('courses').child(data.child('courseId').val()).child('ownerId').val() === auth.uid)";
  if (rawCmWrite.includes(LISV2_COURSE_MATERIAL_WRITE_MARKER)) {
    const startIdx = rawCmWrite.indexOf(LISV2_COURSE_MATERIAL_WRITE_MARKER);
    const endToken = "=== auth.uid))";
    const endIdx = rawCmWrite.indexOf(endToken, startIdx);
    if (endIdx !== -1) {
      courseMaterial['.write'] =
        `${rawCmWrite.slice(0, startIdx)} && ${cmOwnerGuard})${rawCmWrite.slice(endIdx + endToken.length)}`;
    }
  }
  courseMaterial['.validate'] = buildCourseMaterialsValidateRule();

  const testRule = (rules.tests as JsonRecord).$testId as JsonRecord;
  const lisv2TestWriteMarker = " || (auth != null && (root.child('users').child(auth.uid).child('role').val() === 'super_admin' || (";
  const testWritePrefix = stripExistingSuffix(String(testRule['.write'] ?? ''), lisv2TestWriteMarker);
  testRule['.write'] = `${testWritePrefix} || (${buildTestsWriteListeningV2Branch()})`;

  const testResult = (rules.test_results as JsonRecord).$resultId as JsonRecord;
  const rawTestResultWrite = stripExistingSuffix(String(testResult['.write']), LISV2_LCS_RESULT_MARKER);
  const baseTestResultWrite = rawTestResultWrite.includes(LISV2_TEST_RESULT_GUARD_MARKER)
    ? rawTestResultWrite.slice(1, rawTestResultWrite.indexOf(LISV2_TEST_RESULT_GUARD_MARKER))
    : rawTestResultWrite;
  const guardedLegacyTestResultWrite =
    `(${baseTestResultWrite}`
    + `${LISV2_TEST_RESULT_GUARD_MARKER}`
    + " && (!newData.child('testId').isString() || !root.child('listening_v2/material_metadata').child(newData.child('testId').val()).exists())"
    + " && (!newData.child('materialVersionId').isString() || !root.child('listening_v2/versions').child(newData.child('materialVersionId').val()).exists()))";
  testResult['.write'] = wrapWithOrBranch(
    guardedLegacyTestResultWrite,
    `${LCS_SUBMIT_CLAIM} && !data.exists() && newData.exists() && newData.child('resultId').val() === $resultId && newData.child('studentId').val() === auth.uid && newData.child('deliveryEngine').val() === 'listening-v2' && newData.child('listeningContext/mode').val() === 'course_material' && newData.child('listeningContext/placementId').val() === auth.token.lcs_pid`,
  );
  testResult['.validate'] = wrapWithOrBranch(
    String(testResult['.validate']),
    `${LCS_SUBMIT_CLAIM} && !data.exists() && newData.exists() && newData.child('resultId').val() === $resultId && newData.child('studentId').val() === auth.uid && newData.child('deliveryEngine').val() === 'listening-v2' && newData.child('testSkill').val() === 'Listening' && newData.child('listeningContext/mode').val() === 'course_material' && newData.child('listeningContext/placementId').val() === auth.token.lcs_pid && newData.child('listeningContext/versionId').isString() && newData.child('courseId').isString() && newData.child('moduleId').isString()`,
  );

  const byStudent = ((rules.test_results_by_student as JsonRecord).$studentId as JsonRecord).$resultId as JsonRecord;
  byStudent['.write'] = wrapWithOrBranch(
    String(byStudent['.write']),
    `${LCS_SUBMIT_CLAIM} && $studentId === auth.uid && !data.exists() && newData.exists()`,
  );
  byStudent['.validate'] = wrapWithOrBranch(
    String(byStudent['.validate']),
    `${LCS_SUBMIT_CLAIM} && $studentId === auth.uid && !data.exists() && newData.child('resultId').val() === $resultId && newData.parent().parent().parent().child('test_results').child($resultId).child('studentId').val() === $studentId && newData.parent().parent().parent().child('test_results').child($resultId).child('deliveryEngine').val() === 'listening-v2'`,
  );

  const bySession = ((rules.test_results_by_session as JsonRecord).$sessionCode as JsonRecord).$resultId as JsonRecord;
  bySession['.write'] = wrapWithOrBranch(
    String(bySession['.write']),
    `${LCS_SUBMIT_CLAIM} && !data.exists() && newData.exists() && newData.parent().parent().parent().child('test_results').child($resultId).child('sessionCode').val() === $sessionCode`,
  );
  bySession['.validate'] = wrapWithOrBranch(
    String(bySession['.validate']),
    `${LCS_SUBMIT_CLAIM} && !data.exists() && newData.child('resultId').val() === $resultId && newData.child('studentId').val() === auth.uid && newData.parent().parent().parent().child('test_results').child($resultId).child('sessionCode').val() === $sessionCode && newData.parent().parent().parent().child('test_results').child($resultId).child('deliveryEngine').val() === 'listening-v2'`,
  );

  const byCourse = (((rules.test_results_by_course as JsonRecord).$courseId as JsonRecord).$studentId as JsonRecord).$resultId as JsonRecord;
  byCourse['.write'] = wrapWithOrBranch(
    String(byCourse['.write']),
    `${LCS_SUBMIT_CLAIM} && $studentId === auth.uid && !data.exists() && newData.exists() && newData.parent().parent().parent().parent().child('test_results').child($resultId).child('courseId').val() === $courseId`,
  );
  byCourse['.validate'] = wrapWithOrBranch(
    String(byCourse['.validate']),
    `${LCS_SUBMIT_CLAIM} && $studentId === auth.uid && !data.exists() && newData.child('resultId').val() === $resultId && newData.child('studentId').val() === $studentId && newData.parent().parent().parent().parent().child('test_results').child($resultId).child('courseId').val() === $courseId && newData.parent().parent().parent().parent().child('test_results').child($resultId).child('deliveryEngine').val() === 'listening-v2'`,
  );

  const teacherKeys = ((rules.teacher_result_keys as JsonRecord).$teacherId as JsonRecord).$resultId as JsonRecord;
  teacherKeys['.write'] = wrapWithOrBranch(
    String(teacherKeys['.write']),
    `${LCS_SUBMIT_CLAIM} && !data.exists() && newData.val() === true && newData.parent().parent().parent().child('test_results').child($resultId).child('teacherId').val() === $teacherId && root.child('courses').child(newData.parent().parent().parent().child('test_results').child($resultId).child('courseId').val()).child('ownerId').val() === $teacherId`,
  );
  teacherKeys['.validate'] = wrapWithOrBranch(
    String(teacherKeys['.validate']),
    `${LCS_SUBMIT_CLAIM} && !data.exists() && newData.val() === true && newData.parent().parent().parent().child('test_results').child($resultId).child('teacherId').val() === $teacherId && newData.parent().parent().parent().child('test_results').child($resultId).child('deliveryEngine').val() === 'listening-v2' && root.child('courses').child(newData.parent().parent().parent().child('test_results').child($resultId).child('courseId').val()).child('ownerId').val() === $teacherId`,
  );

  const archiveByOwner = (((rules.material_catalog as JsonRecord).material_archive_indexes as JsonRecord).by_owner as JsonRecord).$ownerId as JsonRecord;
  archiveByOwner['listening-v2-part'] = buildListeningV2ArchiveIndexRules();
  rules.listening_v2 = buildListeningV2Tree();

  return next;
}
