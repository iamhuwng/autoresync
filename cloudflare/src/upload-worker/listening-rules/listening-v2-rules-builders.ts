/**
 * Listening V2 RTDB subtree rule builders (`listening_v2/*` & archive index).
 * Consumed by `listening-v2-rules-composer.ts`.
 */

export type JsonRecord = Record<string, unknown>;

export const IS_TEACHER = "root.child('users').child(auth.uid).child('role').val() === 'teacher'";
export const IS_STUDENT = "root.child('users').child(auth.uid).child('role').val() === 'student'";
export const IS_SUPER_ADMIN = "root.child('users').child(auth.uid).child('role').val() === 'super_admin'";

export const LP_VERSION_WRITER_OPS =
  "(auth.token.lp.op === 'publish' || auth.token.lp.op === 'upgrade_ref' || auth.token.lp.op === 'clone')";

export const LP_ALL_OPS =
  "(auth.token.lp.op === 'publish' || auth.token.lp.op === 'archive' || auth.token.lp.op === 'restore' || auth.token.lp.op === 'upgrade_ref' || auth.token.lp.op === 'clone')";

export function buildForeignAssetAuth(
  versionExpr: string,
  assetIdExpr: string,
  assetOwnerExpr: string,
  isCommittedMediaRootPrefix: string,
): string {
  const pinExpr = `${versionExpr}.child('partAssetPins').child(${assetIdExpr}).val()`;
  const masterIdExpr = `${versionExpr}.child('testId').val()`;
  const firstTimePublicPin =
    `root.child('listening_v2/versions').child(${pinExpr}).child('materialKind').val() === 'listening-v2-part'`
    + ` && root.child('listening_v2/versions').child(${pinExpr}).child('ownerId').val() === ${assetOwnerExpr}`
    + ` && root.child('listening_v2/material_metadata').child(root.child('listening_v2/versions').child(${pinExpr}).child('testId').val()).child('visibility').val() === 'public'`
    + ` && root.child('listening_v2/material_metadata').child(root.child('listening_v2/versions').child(${pinExpr}).child('testId').val()).child('state').val() === 'published'`
    + ` && root.child('listening_v2/material_metadata').child(root.child('listening_v2/versions').child(${pinExpr}).child('testId').val()).child('latestVersionId').val() === ${pinExpr}`
    + ` && root.child('media_assets').child(${assetIdExpr}).child('references/versions').child(${pinExpr}).val() === true`;

  const carryForwardPin =
    `${pinExpr} === root.child('listening_v2/material_metadata').child(${masterIdExpr}).child('latestVersionId').val()`
    + ` && root.child('listening_v2/versions').child(${pinExpr}).child('testId').val() === ${masterIdExpr}`
    + ` && root.child('listening_v2/versions').child(${pinExpr}).child('assetIds').child(${assetIdExpr}).val() === true`
    + ` && root.child('media_assets').child(${assetIdExpr}).child('references/versions').child(${pinExpr}).val() === true`;

  return (
    `(${assetOwnerExpr} === auth.uid || (`
    + `${versionExpr}.child('materialKind').val() === 'listening-v2-full-test'`
    + ` && ${versionExpr}.child('partAssetPins').child(${assetIdExpr}).isString()`
    + ` && ((${firstTimePublicPin}) || (${carryForwardPin}))))`
    + ` && ${isCommittedMediaRootPrefix}.child('canonicalAssetId').val() === ${assetIdExpr}`
    + ` && ${isCommittedMediaRootPrefix}.child('state').val() === 'committed'`
    + ` && !${isCommittedMediaRootPrefix}.child('replacement').exists()`
  );
}

function buildListeningV2DraftsRules(): JsonRecord {
  const metaExpr = "root.child('listening_v2/material_metadata').child($testId)";
  const newDraftCreate =
    "!data.exists() && newData.child('revision').val() === 1"
    + " && ((!newData.child('publishedVersionId').exists() && !newData.child('publishedVersionNumber').exists())"
    + ` || (${metaExpr}.child('ownerId').val() === newData.child('ownerId').val()`
    + ` && ${metaExpr}.child('state').val() === 'published'`
    + ` && newData.child('publishedVersionId').val() === ${metaExpr}.child('latestVersionId').val()`
    + ` && newData.child('publishedVersionNumber').val() === ${metaExpr}.child('latestVersionNumber').val()))`;

  const autosaveUnchanged =
    "newData.child('publishedVersionId').val() === data.child('publishedVersionId').val()"
    + " && newData.child('publishedVersionNumber').val() === data.child('publishedVersionNumber').val()";

  const resyncToLatest =
    `${metaExpr}.child('state').val() === 'published'`
    + ` && newData.child('publishedVersionId').val() === ${metaExpr}.child('latestVersionId').val()`
    + ` && newData.child('publishedVersionNumber').val() === ${metaExpr}.child('latestVersionNumber').val()`;

  const publishAdvance =
    "auth != null && auth.token.lp.op === 'publish' && auth.token.lp.id === $testId && auth.token.lp.until >= now"
    + " && newData.child('publishedVersionId').isString()"
    + " && ((!data.child('publishedVersionNumber').exists() && newData.child('publishedVersionNumber').val() === 1) || newData.child('publishedVersionNumber').val() === data.child('publishedVersionNumber').val() + 1)"
    + " && !root.child('listening_v2/versions').child(newData.child('publishedVersionId').val()).exists()"
    + " && newData.parent().parent().child('versions').child(newData.child('publishedVersionId').val()).child('publishedFromRevision').val() === data.child('revision').val()"
    + " && newData.parent().parent().child('versions').child(newData.child('publishedVersionId').val()).child('testId').val() === $testId"
    + " && newData.parent().parent().child('versions').child(newData.child('publishedVersionId').val()).child('ownerId').val() === newData.child('ownerId').val()"
    + " && newData.parent().parent().child('versions').child(newData.child('publishedVersionId').val()).child('versionNumber').val() === newData.child('publishedVersionNumber').val()";

  const upgradeRefAdvance =
    "auth != null && auth.token.lp.op === 'upgrade_ref' && auth.token.lp.id === $testId && auth.token.lp.draftRev != null && auth.token.lp.until >= now"
    + " && newData.child('publishedVersionId').val() === auth.token.lp.toVer"
    + " && newData.child('publishedVersionNumber').val() === data.child('publishedVersionNumber').val() + 1";

  return {
    $testId: {
      '.read': `auth != null && (${IS_SUPER_ADMIN} || (${IS_TEACHER} && (!data.exists() || data.child('ownerId').val() === auth.uid)))`,
      '.write':
        `auth != null && (${IS_SUPER_ADMIN} || (${IS_TEACHER} && ((!data.exists() && newData.child('ownerId').val() === auth.uid) || (data.exists() && data.child('ownerId').val() === auth.uid && ((!newData.exists() && !data.child('publishedVersionId').exists()) || newData.child('ownerId').val() === auth.uid)))))`,
      '.validate':
        "!newData.exists() || (newData.hasChildren(['testId', 'ownerId', 'revision', 'document', 'updatedAt'])"
        + " && newData.child('testId').val() === $testId && newData.child('revision').isNumber()"
        + ` && ((${newDraftCreate}) || (data.exists() && newData.child('revision').val() === data.child('revision').val() + 1`
        + ` && ((${autosaveUnchanged}) || (${resyncToLatest}) || (${publishAdvance}) || (${upgradeRefAdvance})))))`,
    },
  };
}

function buildListeningV2VersionsRules(): JsonRecord {
  const lv2Root = 'newData.parent().parent()';
  const postMeta = `${lv2Root}.child('material_metadata').child(newData.child('testId').val())`;
  const kindMatchesMeta =
    "((newData.child('materialKind').val() === 'listening-v2-part'"
    + ` && ${postMeta}.child('materialKind').val() === 'listening-v2-part')`
    + " || (newData.child('materialKind').val() === 'listening-v2-full-test'"
    + ` && ${postMeta}.child('materialKind').val() === 'listening-v2-full-test'))`
    + ` && ${postMeta}.child('ownerId').val() === newData.child('ownerId').val()`;

  const lpBinding =
    "(auth.token.lp.op === 'publish' && ("
    + `(newData.child('testId').val() === auth.token.lp.id && ${lv2Root}.child('drafts').child(auth.token.lp.id).child('publishedVersionId').val() === $versionId)`
    + ` || (newData.child('materialKind').val() === 'listening-v2-part' && ${postMeta}.child('sourceFullTestId').val() === auth.token.lp.id && ${postMeta}.child('latestVersionId').val() === $versionId)))`
    + ` || (auth.token.lp.op === 'upgrade_ref' && newData.child('testId').val() === auth.token.lp.id && $versionId === auth.token.lp.toVer && newData.child('materialKind').val() === 'listening-v2-full-test' && ${postMeta}.child('latestVersionId').val() === $versionId)`
    + ` || (auth.token.lp.op === 'clone' && newData.child('testId').val() === auth.token.lp.id && $versionId === auth.token.lp.toVer && newData.child('materialKind').val() === 'listening-v2-part' && ${postMeta}.child('latestVersionId').val() === $versionId)`;

  const partNewRoot = 'newData.parent().parent().parent().parent().parent().parent()';
  const partVerExpr = 'newData.parent().parent().parent()';
  const r2AssetExpr = "newData.child('audio/assetId').val()";
  const b2AssetExpr = "newData.child('audio/externalAudio/assetId').val()";
  const r2Media = `${partNewRoot}.child('media_assets').child(${r2AssetExpr})`;
  const b2Media = `${partNewRoot}.child('media_assets').child(${b2AssetExpr})`;

  const r2Branch =
    `!newData.child('audio/externalAudio').exists() && newData.child('audio/assetId').isString()`
    + ` && ${buildForeignAssetAuth(partVerExpr, r2AssetExpr, `${r2Media}.child('ownerId').val()`, r2Media)}`
    + ` && ${r2Media}.child('references/versions').child($versionId).val() === true`
    + ` && ${partVerExpr}.child('assetIds').child(${r2AssetExpr}).val() === true`;

  const b2Branch =
    `newData.child('audio/externalAudio/assetId').isString()`
    + ` && ${buildForeignAssetAuth(partVerExpr, b2AssetExpr, `${b2Media}.child('ownerId').val()`, b2Media)}`
    + ` && ${b2Media}.child('references/versions').child($versionId).val() === true`
    + ` && ${partVerExpr}.child('assetIds').child(${b2AssetExpr}).val() === true`
    + ` && (!newData.child('audio/assetId').exists() || newData.child('audio/assetId').val() === ${b2AssetExpr})`;

  const refVer = 'newData.parent().parent()';
  const refLv2 = 'newData.parent().parent().parent().parent()';
  const partId = "newData.child('partMaterialId').val()";
  const partVerId = "newData.child('versionId').val()";
  const masterId = `${refVer}.child('testId').val()`;
  const carryForwardPartRefSlots = (['1', '2', '3', '4'] as const)
    .map(
      (slot) =>
        `(root.child('listening_v2/material_metadata').child(${masterId}).child('partRefSummary/${slot}/partMaterialId').val() === ${partId}`
        + ` && root.child('listening_v2/material_metadata').child(${masterId}).child('partRefSummary/${slot}/versionId').val() === ${partVerId})`,
    )
    .join(' || ');

  const partRefValidate =
    `${refVer}.child('materialKind').val() === 'listening-v2-full-test'`
    + " && (newData.child('slot').val() === 1 || newData.child('slot').val() === 2 || newData.child('slot').val() === 3 || newData.child('slot').val() === 4)"
    + " && newData.child('partMaterialId').isString() && newData.child('versionId').isString()"
    + ` && ${refLv2}.child('versions').child(${partVerId}).child('materialKind').val() === 'listening-v2-part'`
    + ` && ${refLv2}.child('versions').child(${partVerId}).child('testId').val() === ${partId}`
    + ` && ${refLv2}.child('material_metadata').child(${partId}).child('materialKind').val() === 'listening-v2-part'`
    + ` && ((${refLv2}.child('versions').child(${partVerId}).child('ownerId').val() === ${refVer}.child('ownerId').val()`
    + ` && ${refLv2}.child('material_metadata').child(${partId}).child('state').val() === 'published')`
    + ` || (${refLv2}.child('material_metadata').child(${partId}).child('visibility').val() === 'public'`
    + ` && ${refLv2}.child('material_metadata').child(${partId}).child('state').val() === 'published'`
    + ` && ${refLv2}.child('material_metadata').child(${partId}).child('latestVersionId').val() === ${partVerId})`
    + ` || (${carryForwardPartRefSlots}))`;

  return {
    $versionId: {
      '.read':
        `auth != null && (${IS_SUPER_ADMIN} || (${IS_TEACHER} && (data.child('ownerId').val() === auth.uid || (data.child('materialKind').val() === 'listening-v2-part' && root.child('listening_v2/material_metadata').child(data.child('testId').val()).child('visibility').val() === 'public' && root.child('listening_v2/material_metadata').child(data.child('testId').val()).child('state').val() === 'published' && root.child('listening_v2/material_metadata').child(data.child('testId').val()).child('latestVersionId').val() === $versionId))))`,
      '.write':
        `auth != null && !data.exists() && newData.exists() && (${IS_SUPER_ADMIN} || (${IS_TEACHER} && newData.child('ownerId').val() === auth.uid && auth.token.lp.id != null && auth.token.lp.until >= now && ${LP_VERSION_WRITER_OPS}))`,
      '.validate':
        "newData.hasChildren(['versionId', 'versionNumber', 'testId', 'ownerId', 'publishedAt', 'document', 'materialKind'])"
        + " && newData.child('versionId').val() === $versionId"
        + " && newData.child('versionNumber').isNumber() && newData.child('versionNumber').val() >= 1"
        + " && newData.child('testId').isString()"
        + " && (!newData.child('publishedVisibility').exists() || newData.child('publishedVisibility').val() === 'private' || newData.child('publishedVisibility').val() === 'public')"
        + ` && ${kindMatchesMeta}`
        + ` && (${IS_SUPER_ADMIN} || (auth != null && auth.token.lp.id != null && auth.token.lp.until >= now && newData.child('ownerId').val() === auth.uid && (${lpBinding})))`
        + ` && (!newData.child('assetIds').exists() || ${IS_SUPER_ADMIN} || (auth != null && auth.token.lp.id != null && auth.token.lp.until >= now && ${LP_VERSION_WRITER_OPS}))`
        + ` && (!newData.child('partAssetPins').exists() || ${IS_SUPER_ADMIN} || (auth != null && auth.token.lp.id != null && auth.token.lp.until >= now && ${LP_VERSION_WRITER_OPS}))`,
      document: {
        parts: {
          $slot: {
            '.validate':
              "(!newData.child('audio/assetId').exists() && !newData.child('audio/externalAudio').exists())"
              + ` || (auth != null && auth.token.lp.id != null && auth.token.lp.until >= now && ${LP_VERSION_WRITER_OPS}`
              + ` && ((${r2Branch}) || (${b2Branch})))`,
          },
        },
      },
      partRefs: {
        $refIndex: {
          '.validate': partRefValidate,
        },
      },
      '.indexOn': ['testId'],
    },
  };
}

function buildListeningV2MetadataRules(): JsonRecord {
  const lv2Root = 'newData.parent().parent()';
  const latestVer = `${lv2Root}.child('versions').child(newData.child('latestVersionId').val())`;

  const lpWriteAllowed =
    "auth.token.lp.id != null && auth.token.lp.until >= now && newData.exists()"
    + " && newData.child('ownerId').val() === auth.uid"
    + " && (!data.exists() || data.child('ownerId').val() === auth.uid)"
    + ` && ${LP_ALL_OPS}`
    + " && (auth.token.lp.id === $testId"
    + " || (auth.token.lp.op === 'publish' && newData.child('materialKind').val() === 'listening-v2-part' && newData.child('sourceFullTestId').val() === auth.token.lp.id)"
    + " || (auth.token.lp.op === 'archive' && data.child('materialKind').val() === 'listening-v2-part' && data.child('sourceFullTestId').val() === auth.token.lp.id && data.child('ownerId').val() === auth.uid))";

  const clientDraftWrite =
    "((!data.exists() && newData.exists() && newData.child('ownerId').val() === auth.uid && newData.child('state').val() === 'draft' && !newData.child('latestVersionId').exists())"
    + " || (data.exists() && newData.exists() && data.child('ownerId').val() === auth.uid && newData.child('ownerId').val() === auth.uid && data.child('state').val() === 'draft' && newData.child('state').val() === 'draft' && !data.child('latestVersionId').exists() && !newData.child('latestVersionId').exists())"
    + " || (data.exists() && !newData.exists() && data.child('ownerId').val() === auth.uid && data.child('state').val() === 'draft' && !data.child('latestVersionId').exists()))";

  const stateTransitionValid =
    "(newData.child('state').val() === 'draft' && (!data.exists() || data.child('state').val() === 'draft'))"
    + " || (newData.child('state').val() === 'published' && (!data.exists() || data.child('state').val() === 'draft' || data.child('state').val() === 'published'"
    + ` || (data.child('state').val() === 'archived' && data.child('materialKind').val() === 'listening-v2-part' && (${IS_SUPER_ADMIN} || (auth != null && auth.token.lp.op === 'restore' && auth.token.lp.id === $testId && auth.token.lp.until >= now)))))`
    + ` || (newData.child('state').val() === 'archived' && data.exists() && data.child('state').val() === 'published' && (${IS_SUPER_ADMIN} || (auth != null && auth.token.lp.op === 'archive' && auth.token.lp.until >= now && (auth.token.lp.id === $testId || (data.child('materialKind').val() === 'listening-v2-part' && data.child('sourceFullTestId').val() === auth.token.lp.id)))))`;

  const immutableKindCheck =
    "(newData.child('state').val() === 'draft' && (!newData.child('materialKind').exists() || newData.child('materialKind').val() === 'listening-v2-draft' || newData.child('materialKind').val() === 'listening-v2-full-test'))"
    + " || (newData.child('state').val() !== 'draft'"
    + " && (newData.child('materialKind').val() === 'listening-v2-part' || newData.child('materialKind').val() === 'listening-v2-full-test')"
    + " && (!data.exists() || data.child('state').val() === 'draft'"
    + " || (data.child('materialKind').exists() && newData.child('materialKind').val() === data.child('materialKind').val())"
    + " || (!data.child('materialKind').exists() && newData.child('materialKind').val() === 'listening-v2-full-test')))";

  const everPublicCheck =
    "(!newData.child('latestVersionId').isString() || newData.child('visibility').val() !== 'public' || newData.child('everPublicVersionIds').child(newData.child('latestVersionId').val()).val() === true)"
    + " && (!data.exists() || !data.child('latestVersionId').isString() || data.child('visibility').val() !== 'public' || newData.child('everPublicVersionIds').child(data.child('latestVersionId').val()).val() === true)"
    + " && (!data.exists() || !data.child('latestVersionId').isString() || data.child('everPublicVersionIds').child(data.child('latestVersionId').val()).val() !== true || newData.child('everPublicVersionIds').child(data.child('latestVersionId').val()).val() === true)";

  const partChecks =
    "newData.child('materialKind').val() === 'listening-v2-part'"
    + " && newData.child('state').val() !== 'draft'"
    + " && (!newData.child('sourceFullTestId').exists() || (newData.child('sourceFullTestId').isString()"
    + " && (root.child('listening_v2/drafts').child(newData.child('sourceFullTestId').val()).child('ownerId').val() === newData.child('ownerId').val()"
    + " || (root.child('listening_v2/material_metadata').child(newData.child('sourceFullTestId').val()).child('ownerId').val() === newData.child('ownerId').val()"
    + " && root.child('listening_v2/material_metadata').child(newData.child('sourceFullTestId').val()).child('materialKind').val() !== 'listening-v2-part'))))"
    + " && (!data.exists() || data.child('state').val() === 'draft' || newData.child('sourceFullTestId').val() === data.child('sourceFullTestId').val())"
    + " && (!newData.child('sourceSlot').exists() || newData.child('sourceSlot').val() === 1 || newData.child('sourceSlot').val() === 2 || newData.child('sourceSlot').val() === 3 || newData.child('sourceSlot').val() === 4)"
    + " && (!newData.child('ieltsPartType').exists() || newData.child('ieltsPartType').val() === 1 || newData.child('ieltsPartType').val() === 2 || newData.child('ieltsPartType').val() === 3 || newData.child('ieltsPartType').val() === 4)"
    + " && !newData.child('partRefSummary').exists()"
    + " && newData.child('latestVersionId').isString()"
    + ` && ${latestVer}.child('materialKind').val() === 'listening-v2-part'`
    + ` && ${latestVer}.child('testId').val() === $testId`
    + ` && ${latestVer}.child('ownerId').val() === newData.child('ownerId').val()`
    + ` && ${latestVer}.child('versionNumber').val() === newData.child('latestVersionNumber').val()`
    + " && (((!data.exists() || !data.child('latestVersionNumber').exists()) && newData.child('latestVersionNumber').val() === 1)"
    + " || newData.child('latestVersionNumber').val() === data.child('latestVersionNumber').val() + 1"
    + " || (newData.child('latestVersionId').val() === data.child('latestVersionId').val() && newData.child('latestVersionNumber').val() === data.child('latestVersionNumber').val()))";

  const fullTestOrDraftChecks =
    "newData.child('materialKind').val() !== 'listening-v2-part'"
    + " && (newData.child('state').val() === 'draft' || ("
    + "newData.child('materialKind').val() === 'listening-v2-full-test'"
    + " && newData.child('latestVersionId').isString()"
    + ` && (!${latestVer}.child('materialKind').exists() || ${latestVer}.child('materialKind').val() === 'listening-v2-full-test')`
    + ` && ${latestVer}.child('testId').val() === $testId`
    + ` && ${latestVer}.child('ownerId').val() === newData.child('ownerId').val()`
    + ` && ${latestVer}.child('versionNumber').val() === newData.child('latestVersionNumber').val()`
    + " && (((!data.exists() || !data.child('latestVersionNumber').exists()) && newData.child('latestVersionNumber').val() === 1)"
    + " || newData.child('latestVersionNumber').val() === data.child('latestVersionNumber').val() + 1"
    + " || (newData.child('latestVersionId').val() === data.child('latestVersionId').val() && newData.child('latestVersionNumber').val() === data.child('latestVersionNumber').val()))))";

  return {
    '.read': `auth != null && (${IS_SUPER_ADMIN} || (query.orderByChild === 'ownerId' && query.equalTo === auth.uid) || (query.orderByChild === 'visibility' && query.equalTo === 'public'))`,
    '.indexOn': ['ownerId', 'visibility', 'state'],
    $testId: {
      '.read': `auth != null && ((!data.exists() && root.child('listening_v2/drafts').child($testId).child('ownerId').val() === auth.uid) || (data.child('visibility').val() === 'public' && data.child('state').val() === 'published') || data.child('ownerId').val() === auth.uid || ${IS_SUPER_ADMIN})`,
      '.write': `auth != null && (${IS_SUPER_ADMIN} || (${IS_TEACHER} && ((${lpWriteAllowed}) || (${clientDraftWrite}))))`,
      '.validate':
        "!newData.exists() || (newData.hasChildren(['engine', 'testId', 'ownerId', 'title', 'visibility', 'state', 'updatedAt'])"
        + " && newData.child('engine').val() === 'listening-v2'"
        + " && newData.child('testId').val() === $testId"
        + " && (newData.child('visibility').val() === 'private' || newData.child('visibility').val() === 'public')"
        + " && (newData.child('state').val() === 'draft' || newData.child('state').val() === 'published' || newData.child('state').val() === 'archived')"
        + ` && (${stateTransitionValid})`
        + ` && (${immutableKindCheck})`
        + ` && ${everPublicCheck}`
        + ` && ((${partChecks}) || (${fullTestOrDraftChecks})))`,
      visibility: {
        '.write': `auth != null && ${IS_TEACHER} && data.parent().exists() && data.parent().child('ownerId').val() === auth.uid && data.parent().child('state').val() === 'published' && (newData.val() === 'private' || newData.val() === 'public')`,
      },
      updatedAt: {
        '.write': `auth != null && ${IS_TEACHER} && data.parent().exists() && data.parent().child('ownerId').val() === auth.uid && data.parent().child('state').val() === 'published' && newData.isNumber()`,
      },
      everPublicVersionIds: {
        $verId: {
          '.write':
            `auth != null && ${IS_TEACHER} && (!data.exists() || data.val() === true) && newData.val() === true`
            + " && data.parent().parent().exists() && data.parent().parent().child('ownerId').val() === auth.uid"
            + " && data.parent().parent().child('state').val() === 'published'"
            + " && $verId === data.parent().parent().child('latestVersionId').val()"
            + " && (newData.parent().parent().child('visibility').val() === 'public' || data.parent().parent().child('visibility').val() === 'public')",
          '.validate':
            "newData.val() === true && (data.exists()"
            + " || ($verId === newData.parent().parent().child('latestVersionId').val()"
            + " && (newData.parent().parent().child('visibility').val() === 'public' || root.child('listening_v2/material_metadata').child($testId).child('visibility').val() === 'public'))"
            + ` || ${IS_SUPER_ADMIN})`,
        },
      },
      partRefSummary: {
        $slotKey: {
          '.validate':
            "($slotKey === '1' || $slotKey === '2' || $slotKey === '3' || $slotKey === '4')"
            + " && newData.hasChildren(['partMaterialId', 'versionId'])"
            + " && newData.child('partMaterialId').isString() && newData.child('versionId').isString()",
        },
      },
    },
  };
}

export function buildListeningV2Tree(): JsonRecord {
  return {
    '.read': false,
    '.write': false,
    drafts: buildListeningV2DraftsRules(),
    versions: buildListeningV2VersionsRules(),
    version_index: {
      $testId: {
        '.read': `auth != null && (${IS_SUPER_ADMIN} || root.child('listening_v2').child('drafts').child($testId).child('ownerId').val() === auth.uid || root.child('listening_v2').child('material_metadata').child($testId).child('ownerId').val() === auth.uid)`,
        $versionId: {
          '.write': `auth != null && !data.exists() && newData.exists() && (${IS_SUPER_ADMIN} || (${IS_TEACHER} && newData.child('ownerId').val() === auth.uid && auth.token.lp.id != null && auth.token.lp.until >= now && ${LP_VERSION_WRITER_OPS}))`,
          '.validate':
            "newData.hasChildren(['versionId', 'versionNumber', 'testId', 'ownerId', 'publishedAt'])"
            + ` && newData.child('testId').val() === $testId && (auth.uid === newData.child('ownerId').val() || ${IS_SUPER_ADMIN})`
            + " && newData.child('versionId').val() === $versionId && newData.child('versionNumber').isNumber() && newData.child('versionNumber').val() >= 1"
            + " && newData.parent().parent().parent().child('versions').child($versionId).child('testId').val() === $testId"
            + " && newData.parent().parent().parent().child('versions').child($versionId).child('ownerId').val() === newData.child('ownerId').val()"
            + " && newData.parent().parent().parent().child('versions').child($versionId).child('versionNumber').val() === newData.child('versionNumber').val()"
            + " && (newData.parent().parent().parent().child('drafts').child($testId).child('ownerId').val() === newData.child('ownerId').val() || newData.parent().parent().parent().child('material_metadata').child($testId).child('ownerId').val() === newData.child('ownerId').val())",
        },
      },
    },
    projections: {
      student_safe: {
        $versionId: {
          '.read':
            `auth != null && root.child('listening_v2/versions').child($versionId).child('testId').isString()`
            + " && ((root.child('listening_v2/versions').child($versionId).child('materialKind').val() !== 'listening-v2-part' && root.child('listening_v2/material_metadata').child(root.child('listening_v2/versions').child($versionId).child('testId').val()).child('materialKind').val() !== 'listening-v2-part')"
            + " || (root.child('listening_v2/versions').child($versionId).child('materialKind').val() === 'listening-v2-part' && root.child('listening_v2/material_metadata').child(root.child('listening_v2/versions').child($versionId).child('testId').val()).child('visibility').val() === 'public' && root.child('listening_v2/material_metadata').child(root.child('listening_v2/versions').child($versionId).child('testId').val()).child('state').val() === 'published' && root.child('listening_v2/material_metadata').child(root.child('listening_v2/versions').child($versionId).child('testId').val()).child('latestVersionId').val() === $versionId && data.child('testId').val() === root.child('listening_v2/versions').child($versionId).child('testId').val() && data.child('versionId').val() === $versionId)"
            + ` || root.child('listening_v2/versions').child($versionId).child('ownerId').val() === auth.uid || ${IS_SUPER_ADMIN})`,
          '.write':
            `auth != null && !data.exists() && newData.exists() && newData.parent().parent().parent().child('versions').child($versionId).exists() && (${IS_SUPER_ADMIN} || (${IS_TEACHER} && newData.parent().parent().parent().child('versions').child($versionId).child('ownerId').val() === auth.uid && auth.token.lp.id != null && auth.token.lp.until >= now && ${LP_VERSION_WRITER_OPS}))`,
          '.validate':
            "newData.hasChildren(['projectionKind', 'engine', 'schemaVersion', 'documentId', 'parts', 'taskGroups', 'interactions', 'numbering'])"
            + " && newData.child('engine').val() === 'listening-v2' && !newData.child('answerKeys').exists() && !newData.child('scoringRule').exists()"
            + " && newData.child('projectionKind').val() === 'student' && newData.child('versionId').val() === $versionId"
            + " && newData.child('testId').isString() && newData.child('testId').val() === newData.parent().parent().parent().child('versions').child($versionId).child('testId').val()"
            + " && newData.child('documentId').val() === newData.parent().parent().parent().child('versions').child($versionId).child('document/documentId').val()"
            + " && (!newData.child('materialKind').exists() || newData.child('materialKind').val() === newData.parent().parent().parent().child('versions').child($versionId).child('materialKind').val())",
          parts: {
            $slot: {
              '.validate':
                "!newData.child('audio/externalAudio').exists() && (!newData.child('audio/assetId').exists()"
                + ` || (auth != null && auth.token.lp.id != null && auth.token.lp.until >= now && ${LP_VERSION_WRITER_OPS}`
                + " && newData.child('audio/assetId').isString()"
                + " && newData.parent().parent().parent().parent().parent().parent().child('media_assets').child(newData.child('audio/assetId').val()).child('references/versions').child($versionId).val() === true))",
            },
          },
          interactions: {
            $interactionId: {
              '.validate':
                "!newData.child('scoringRule').exists() && !newData.child('acceptedAnswers').exists() && !newData.child('acceptedAnswerGroups').exists()",
            },
          },
        },
      },
    },
    material_metadata: buildListeningV2MetadataRules(),
    course_draft_claims: {
      '.read': false,
      '.write': false,
      $placementId: {
        $studentId: {
          $draftSubmissionId: {
            '.read': false,
            '.write':
              `auth != null && auth.token.lcs.until >= now && auth.uid === auth.token.lcs.sid && ${IS_STUDENT}`
              + " && auth.token.lcs.pid === $placementId && auth.token.lcs.sid === $studentId && auth.token.lcs.subId === $draftSubmissionId"
              + " && !data.exists() && newData.exists()"
              + " && ((auth.token.lcs.op === 'm4_submit' && !root.child('test_results').child(auth.token.lcs.resId).exists())"
              + " || (auth.token.lcs.op === 'm5_start' && !root.child('listening_v2/course_active_attempts').child($placementId).child($studentId).exists() && !root.child('listening_v2/course_attempt_pins').child($placementId).child($studentId).exists()))",
            '.validate':
              "(auth.token.lcs.op === 'm4_submit' && newData.hasChildren(['kind', 'resultId', 'versionId', 'submittedAt'])"
              + " && newData.child('kind').val() === 'm4_submitted'"
              + " && newData.child('resultId').val() === auth.token.lcs.resId"
              + " && newData.child('versionId').isString() && newData.child('submittedAt').isNumber())"
              + " || (auth.token.lcs.op === 'm5_start' && newData.hasChildren(['kind', 'attemptId', 'versionId', 'attachedAt'])"
              + " && newData.child('kind').val() === 'm5_attached'"
              + " && newData.child('attemptId').val() === auth.token.lcs.attId"
              + " && newData.child('versionId').val() === auth.token.lcs.ver"
              + " && newData.child('attachedAt').isNumber())",
          },
        },
      },
    },
    course_active_attempts: {
      '.read': false,
      '.write': false,
      $placementId: {
        $studentId: {
          '.read': false,
          '.write':
            `auth != null && auth.token.lcs.until >= now && auth.uid === auth.token.lcs.sid && ${IS_STUDENT}`
            + " && auth.token.lcs.pid === $placementId && auth.token.lcs.sid === $studentId"
            + " && ((auth.token.lcs.op === 'm5_start' && !data.exists() && newData.exists())"
            + " || (auth.token.lcs.op === 'm5_submit' && data.exists() && data.child('attemptId').val() === auth.token.lcs.attId && !newData.exists()))",
          '.validate':
            "!newData.exists() || (newData.hasChildren(['attemptId', 'versionId', 'courseId', 'moduleId', 'materialId'])"
            + " && newData.child('attemptId').val() === auth.token.lcs.attId"
            + " && newData.child('versionId').val() === auth.token.lcs.ver"
            + " && newData.child('courseId').isString() && newData.child('moduleId').isString() && newData.child('materialId').isString())",
        },
      },
    },
    course_attempt_pins: {
      '.read': false,
      '.write': false,
      $placementId: {
        $studentId: {
          $attemptId: {
            '.read': false,
            '.write':
              `auth != null && auth.token.lcs.until >= now && auth.uid === auth.token.lcs.sid && ${IS_STUDENT}`
              + " && auth.token.lcs.pid === $placementId && auth.token.lcs.sid === $studentId && auth.token.lcs.attId === $attemptId && newData.exists()"
              + " && ((auth.token.lcs.op === 'm5_start' && !data.exists())"
              + " || (auth.token.lcs.op === 'm5_submit' && data.exists() && data.child('status').val() === 'in_progress'))",
            '.validate':
              "(!data.exists() && auth.token.lcs.op === 'm5_start'"
              + " && newData.hasChildren(['attemptId', 'versionId', 'placementId', 'courseId', 'moduleId', 'materialId', 'publicAudioEligible', 'startedAt', 'status'])"
              + " && newData.child('attemptId').val() === $attemptId"
              + " && newData.child('versionId').val() === auth.token.lcs.ver"
              + " && newData.child('placementId').val() === $placementId"
              + " && newData.child('courseId').isString() && newData.child('moduleId').isString() && newData.child('materialId').isString()"
              + " && newData.child('publicAudioEligible').isBoolean() && newData.child('startedAt').isNumber()"
              + " && newData.child('status').val() === 'in_progress'"
              + " && !newData.child('resultId').exists() && !newData.child('completedAt').exists()"
              + " && ((auth.token.lcs.subId == null && !newData.child('attachedM4DraftSubmissionId').exists())"
              + " || (auth.token.lcs.subId != null && newData.child('attachedM4DraftSubmissionId').val() === auth.token.lcs.subId)))"
              + " || (data.exists() && auth.token.lcs.op === 'm5_submit'"
              + " && data.child('status').val() === 'in_progress'"
              + " && newData.child('status').val() === 'completed'"
              + " && newData.child('resultId').val() === auth.token.lcs.resId"
              + " && newData.child('completedAt').isNumber()"
              + " && newData.child('attemptId').val() === data.child('attemptId').val()"
              + " && newData.child('versionId').val() === data.child('versionId').val()"
              + " && newData.child('placementId').val() === data.child('placementId').val()"
              + " && newData.child('courseId').val() === data.child('courseId').val()"
              + " && newData.child('moduleId').val() === data.child('moduleId').val()"
              + " && newData.child('materialId').val() === data.child('materialId').val()"
              + " && newData.child('publicAudioEligible').val() === data.child('publicAudioEligible').val()"
              + " && newData.child('startedAt').val() === data.child('startedAt').val()"
              + " && newData.child('attachedM4DraftSubmissionId').val() === data.child('attachedM4DraftSubmissionId').val())",
          },
        },
      },
    },
  };
}

export function buildListeningV2ArchiveIndexRules(): JsonRecord {
  return {
    '.indexOn': ['archivedAt'],
    '.read': `auth != null && ((${IS_TEACHER} && $ownerId === auth.uid) || ${IS_SUPER_ADMIN})`,
    $materialId: {
      '.read': `auth != null && ((${IS_TEACHER} && $ownerId === auth.uid) || ${IS_SUPER_ADMIN})`,
      '.write':
        `auth != null && (${IS_SUPER_ADMIN} || (${IS_TEACHER} && $ownerId === auth.uid && auth.token.lp.id != null && auth.token.lp.until >= now`
        + " && ((newData.exists() && auth.token.lp.op === 'archive' && newData.child('ownerId').val() === $ownerId && (auth.token.lp.id === $materialId || root.child('listening_v2/material_metadata').child($materialId).child('sourceFullTestId').val() === auth.token.lp.id))"
        + " || (!newData.exists() && data.child('ownerId').val() === $ownerId && auth.token.lp.op === 'restore' && auth.token.lp.id === $materialId))))",
      '.validate':
        "!newData.exists() || (newData.hasChildren(['materialId', 'ownerId', 'title', 'visibility', 'archivedAt', 'archivedBy', 'currentVersionId', 'questionCount'])"
        + " && newData.child('materialId').val() === $materialId && newData.child('ownerId').val() === $ownerId"
        + " && newData.child('title').isString()"
        + " && (newData.child('visibility').val() === 'private' || newData.child('visibility').val() === 'public')"
        + " && newData.child('archivedAt').isString() && newData.child('archivedBy').isString()"
        + " && newData.child('currentVersionId').isString() && newData.child('questionCount').isNumber()"
        + " && !newData.child('document').exists() && !newData.child('answerKeys').exists() && !newData.child('scoringRule').exists())",
    },
  };
}
