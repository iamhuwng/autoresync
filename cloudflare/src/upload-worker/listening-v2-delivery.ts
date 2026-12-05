import { authorizeListeningHomework, createOwnerListeningPreviewUrl, readListeningDatabaseValue,
  ListeningDeliveryWorkerError, type ListeningDeliveryWorkerEnv } from './listening-delivery.ts';
import { readListeningCourseAccess } from './listening-course-access.ts';
import {
  assertCurrentCourseAccessForPin,
  COURSE_SESSION_RELOAD_CODE,
  COURSE_SESSION_RELOAD_MESSAGE,
  deriveTrustedCoursePublicAudioEligible,
  emitLegacyCourseTelemetry,
  isCourseAttemptPinsRequired,
} from './listening-v2-course-start.ts';
import { assertListeningPhysicalAsset } from './listening-authoring/audio-replacement.ts';
import { createAudioCredentialStore } from './external-audio/credential-store.ts';
import { createExternalAudioConnections } from './external-audio/connections.ts';
import { BackblazeAudioSource } from './external-audio/b2-source.ts';
import {
  externalAudioDraftsEnabled,
  externalAudioPrivateHomeworkEnabled,
  externalAudioPublicListeningEnabled,
  readDraftAudioAsset,
} from './external-audio/draft-assets.ts';
import { resolveExternalAudioProxyConfig } from './external-audio/proxy.ts';
import { readJson, record } from './external-audio/protocol.ts';

const key = (value: unknown): value is string => typeof value === 'string' && value.length <= 700 &&
  /^(?:[A-Za-z0-9_-]|%[0-9A-F]{2})+$/u.test(value);
const deny = (): never => { throw new ListeningDeliveryWorkerError('delivery_not_authorized', 403); };
type Env = ListeningDeliveryWorkerEnv;

function parseScope(body: Record<string, unknown>, studentId: string) {
  const { testId, versionId, mode, homeworkId, submissionId, courseId, moduleId, placementId, courseAttemptId, partId } = body;
  if (!key(testId) || !key(versionId) || (partId !== undefined && !key(partId)) ||
    (placementId !== undefined && !key(placementId)) ||
    (courseAttemptId !== undefined && !key(courseAttemptId)) ||
    Object.keys(body).some((field) => !['testId', 'versionId', 'mode', 'homeworkId', 'submissionId', 'courseId', 'moduleId', 'placementId', 'courseAttemptId', 'partId'].includes(field))) return deny();
  if (mode === 'homework' && key(homeworkId) && key(submissionId) && !courseId && !moduleId && !placementId && !courseAttemptId) {
    return { testId, versionId, studentId, mode, homeworkId, submissionId } as const;
  }
  if (mode === 'course_material' && key(courseId) && key(moduleId) && !homeworkId && !submissionId) {
    return {
      testId, versionId, studentId, mode, courseId, moduleId,
      ...(placementId ? { placementId } : {}),
      ...(courseAttemptId ? { courseAttemptId } : {}),
    } as const;
  }
  if (mode === 'self_study' && !courseId && !moduleId && !placementId && !courseAttemptId && !homeworkId && !submissionId) {
    return { testId, versionId, studentId, mode } as const;
  }
  if (mode === 'teacher_preview' && !courseId && !moduleId && !placementId && !courseAttemptId && !homeworkId && !submissionId) {
    return { testId, versionId, studentId, mode } as const;
  }
  return deny();
}

async function authorizeListeningV2Launch(
  env: Env, request: Request, scope: ReturnType<typeof parseScope>, authorization: string | null, now: number,
) {
  const read = (path: string, query?: Parameters<typeof readListeningDatabaseValue>[2]) => readListeningDatabaseValue(env, path, query);
  const [rawVersion, rawMeta, rawUser] = await Promise.all([
    read(`listening_v2/versions/${scope.versionId}`), read(`listening_v2/material_metadata/${scope.testId}`),
    read(`users/${scope.studentId}`),
  ]);
  const version = record(rawVersion);
  const metadata = record(rawMeta);
  const user = record(rawUser);
  const document = record(version.document);
  const inactiveUser = user.disabled === true || user.forceReauth === true ||
    ['blocked', 'disabled', 'inactive', 'suspended'].includes(String(user.status));
  if (inactiveUser || version.testId !== scope.testId || version.versionId !== scope.versionId ||
      !key(version.ownerId) || document.engine !== 'listening-v2') return deny();
  if (scope.mode === 'teacher_preview') {
    const isTeacher = user.role === 'teacher' || user.role === 'super_admin';
    if (!isTeacher || metadata.ownerId !== version.ownerId) return deny();
    const isOwnedOrAdmin = metadata.ownerId === scope.studentId || user.role === 'super_admin';
    const ownedAllowed = isOwnedOrAdmin && (metadata.state === 'published' || metadata.state === 'archived');
    const publicLatestAllowed = metadata.state === 'published' && metadata.visibility === 'public' &&
      metadata.latestVersionId === scope.versionId;
    if (!ownedAllowed && !publicLatestAllowed) return deny();
    return {
      version, document, metadata, ownerId: version.ownerId,
      publicEligible: isVersionPublicAudioEligible(version, metadata, scope.versionId),
    };
  }
  if (user.role !== 'student') return deny();
  if (scope.mode === 'homework') {
    const { homework } = await authorizeListeningHomework({ env, scope, authorization, now });
    if (record(homework.contentRef).source !== 'listening-v2') return deny();
    return {
      version, document, metadata, ownerId: version.ownerId,
      publicEligible: isVersionPublicAudioEligible(version, metadata, scope.versionId),
    };
  }
  if (metadata.ownerId !== version.ownerId) return deny();
  if (scope.mode === 'self_study') {
    if (metadata.state !== 'published' || metadata.visibility !== 'public' || metadata.latestVersionId !== scope.versionId) return deny();
    return {
      version, document, metadata, ownerId: version.ownerId,
      publicEligible: isVersionPublicAudioEligible(version, metadata, scope.versionId),
    };
  }
  // mode === 'course_material'
  if (scope.courseAttemptId || isCourseAttemptPinsRequired(env)) {
    if (!scope.courseAttemptId || !scope.placementId) {
      throw new ListeningDeliveryWorkerError(COURSE_SESSION_RELOAD_CODE, 409, COURSE_SESSION_RELOAD_MESSAGE);
    }
    const [rawPin, rawActive] = await Promise.all([
      read(`listening_v2/course_attempt_pins/${scope.placementId}/${scope.studentId}/${scope.courseAttemptId}`),
      read(`listening_v2/course_active_attempts/${scope.placementId}/${scope.studentId}`),
    ]);
    const pin = record(rawPin);
    const active = record(rawActive);
    if (
      pin.status !== 'in_progress' ||
      pin.attemptId !== scope.courseAttemptId ||
      pin.placementId !== scope.placementId ||
      pin.courseId !== scope.courseId ||
      pin.moduleId !== scope.moduleId ||
      pin.materialId !== scope.testId ||
      pin.versionId !== scope.versionId ||
      active.attemptId !== scope.courseAttemptId
    ) {
      return deny();
    }
    await assertCurrentCourseAccessForPin({
      read,
      courseId: scope.courseId,
      moduleId: scope.moduleId,
      materialId: scope.testId,
      studentId: scope.studentId,
      now,
    });
    return {
      version, document, metadata, ownerId: version.ownerId,
      publicEligible: pin.publicAudioEligible === true || isVersionPublicAudioEligible(version, metadata, scope.versionId),
    };
  }

  emitLegacyCourseTelemetry(
    'legacy_course_audio_without_pin',
    {
      studentId: scope.studentId,
      testId: scope.testId,
      versionId: scope.versionId,
      courseId: scope.courseId,
      moduleId: scope.moduleId,
      placementId: scope.placementId ?? null,
      clientVersion: request.headers.get('X-Listening-V2-Client-Version') ?? 'pre-m4',
    },
    env,
  );
  const course = await readListeningCourseAccess(read, scope, scope.studentId, version.ownerId, now, { listeningV2: true });
  if (!course) return deny();
  return {
    version, document, metadata, ownerId: version.ownerId,
    publicEligible: deriveTrustedCoursePublicAudioEligible({
      placement: course.placement,
      version,
      metadata,
      versionId: scope.versionId,
    }),
  };
}

function isVersionPublicAudioEligible(
  version: Record<string, unknown>,
  metadata: Record<string, unknown>,
  versionId: string,
): boolean {
  if (version.publishedVisibility === 'public') return true;
  if (record(metadata.everPublicVersionIds)[versionId] === true) return true;
  if (metadata.latestVersionId === versionId) {
    if (metadata.visibility === 'public') return true;
    if (metadata.state === 'archived' && metadata.archivedFromVisibility === 'public') return true;
  }
  return false;
}

function externalAudioAllowedForSurface(
  env: Env,
  request: Request,
  mode: ReturnType<typeof parseScope>['mode'],
  publicEligible: boolean,
): boolean {
  if (mode === 'self_study') return externalAudioPublicListeningEnabled(env, request);
  if (mode === 'teacher_preview') {
    if (publicEligible) {
      return externalAudioPublicListeningEnabled(env, request) ||
        externalAudioPrivateHomeworkEnabled(env, request) ||
        externalAudioDraftsEnabled(env, request);
    }
    return externalAudioPrivateHomeworkEnabled(env, request) || externalAudioDraftsEnabled(env, request);
  }
  if (publicEligible) {
    return externalAudioPublicListeningEnabled(env, request) || externalAudioPrivateHomeworkEnabled(env, request);
  }
  return externalAudioPrivateHomeworkEnabled(env, request);
}

async function resolveAuthorizedAssetOwner(input: {
  env: Env;
  ownerId: string;
  masterTestId: string;
  assetId: string;
  assetOwnerId: unknown;
  partNumber: unknown;
  partRefs: unknown;
  partAssetPins: unknown;
  refs: Record<string, unknown>;
}): Promise<string | null> {
  const { env, ownerId, masterTestId, assetId, assetOwnerId, partNumber, partRefs, partAssetPins, refs } = input;
  if (assetOwnerId === ownerId) return ownerId;
  if (!key(assetOwnerId)) return null;
  if (Array.isArray(partRefs)) {
    const slotRef = partRefs.map(record).find((entry) => entry.slot === partNumber);
    if (slotRef && key(slotRef.versionId) && key(slotRef.partMaterialId)) {
      const pinVersion = record(await readListeningDatabaseValue(env, `listening_v2/versions/${slotRef.versionId}`));
      if (pinVersion.materialKind === 'listening-v2-part' && pinVersion.testId === slotRef.partMaterialId &&
          pinVersion.ownerId === assetOwnerId && refs[slotRef.versionId] === true) {
        return assetOwnerId;
      }
    }
  }
  const pinnedVerId = record(partAssetPins)[assetId];
  if (key(pinnedVerId) && refs[pinnedVerId] === true) {
    const pinVersion = record(await readListeningDatabaseValue(env, `listening_v2/versions/${pinnedVerId}`));
    const validPartPin = pinVersion.materialKind === 'listening-v2-part' && pinVersion.ownerId === assetOwnerId;
    const validCarriedMasterPin = pinVersion.testId === masterTestId && record(pinVersion.assetIds)[assetId] === true;
    if (validPartPin || validCarriedMasterPin) {
      return assetOwnerId;
    }
  }
  return null;
}

async function issuePartRecording(input: {
  env: Env; request: Request; ownerId: string; testId: string; versionId: string; partId: string; parts: unknown;
  partRefs: unknown; partAssetPins: unknown; now: number; mode: ReturnType<typeof parseScope>['mode']; publicEligible: boolean;
}) {
  const { env, request, ownerId, testId, versionId, partId, parts, partRefs, partAssetPins, now, mode, publicEligible } = input;
  const matches = Array.isArray(parts) ? parts.filter((part) => record(part).partId === partId) : [];
  if (matches.length !== 1) return deny();
  const matchedPart = record(matches[0]);
  const audio = record(matchedPart.audio);
  const external = record(audio.externalAudio);
  const assetId = external.assetId ?? audio.assetId;
  if (!key(assetId)) return deny();
  const asset = record(await readListeningDatabaseValue(env, `media_assets/${assetId}`));
  const refs = record(record(asset.references).versions);
  const authorizedOwnerId = await resolveAuthorizedAssetOwner({
    env, ownerId, masterTestId: testId, assetId, assetOwnerId: asset.ownerId, partNumber: matchedPart.partNumber, partRefs, partAssetPins, refs,
  });
  if (!authorizedOwnerId || asset.assetId !== assetId || asset.canonicalAssetId !== assetId ||
      asset.state !== 'committed' || asset.replacement || refs[versionId] !== true) return deny();
  if (asset.storageProvider === 'b2') {
    if (external.assetId !== assetId || !key(asset.sectionId) || !key(asset.sourceDraftId) ||
        !externalAudioAllowedForSurface(env, request, mode, publicEligible)) return deny();
    const store = createAudioCredentialStore(env);
    const pinned = await readDraftAudioAsset(store, authorizedOwnerId, {
      testType: 'ielts-listening', draftId: asset.sourceDraftId, sectionId: asset.sectionId,
    }, assetId);
    if (pinned.sizeBytes !== asset.sizeBytes || pinned.contentType !== asset.contentType) return deny();
    const signed = await createExternalAudioConnections({
      store, source: new BackblazeAudioSource(), now: () => now, proxy: resolveExternalAudioProxyConfig(env),
    }).signPlayback(pinned, 120);
    const refreshAfter = typeof signed.expiresAt === 'number'
      ? Math.max(now, Math.min(signed.expiresAt - 20_000, now + Math.floor((signed.expiresAt - now) * 0.75)))
      : undefined;
    return refreshAfter !== undefined ? { ...signed, refreshAfter } : signed;
  }
  if (external.assetId !== undefined) return deny();
  assertListeningPhysicalAsset(asset, assetId, authorizedOwnerId);
  const expiresAt = now + 60 * 60 * 1000;
  const refreshAfter = now + 50 * 60 * 1000;
  const url = await createOwnerListeningPreviewUrl(env, {
    assetId, durableKey: asset.durableKey, contentType: asset.contentType, expiresAt,
  }, request.url);
  return { url, expiresAt, refreshAfter };
}

export async function deliverListeningV2({ request, env, uid, now }: {
  request: Request; env: Env; uid: string; now: () => number;
}) {
  try {
    const body = record(await readJson(request, 4096, 'invalid_request'));
    const scope = parseScope(body, uid);
    const timestamp = now();
    const { version, document, ownerId, publicEligible } = await authorizeListeningV2Launch(
      env, request, scope, request.headers.get('Authorization'), timestamp,
    );
    const delivery = typeof body.partId === 'string'
      ? await issuePartRecording({
        env, request, ownerId, testId: scope.testId, versionId: scope.versionId, partId: body.partId,
        parts: document.parts, partRefs: version.partRefs, partAssetPins: version.partAssetPins, now: timestamp, mode: scope.mode, publicEligible,
      })
      : { projection: await readListeningDatabaseValue(env, `listening_v2/projections/student_safe/${scope.versionId}`) };
    if ('projection' in delivery) {
      const projection = record(delivery.projection);
      if (projection.engine !== 'listening-v2' || projection.projectionKind !== 'student' ||
          projection.testId !== scope.testId || projection.versionId !== scope.versionId) return deny();
    }
    return { body: delivery, init: { status: 200, headers: { 'Cache-Control': 'private, no-store' } } };
  } catch (error) {
    if (error instanceof ListeningDeliveryWorkerError && error.statusCode === 409) {
      return {
        body: { error: error.code, message: error.message },
        init: { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
      };
    }
    const status = error instanceof ListeningDeliveryWorkerError ? error.statusCode : 503;
    return { body: { error: 'listening_v2_delivery_unavailable' }, init: { status } };
  }
}
