import { LISTENING_V2_PATHS } from '../../../src/services/listening-v2/listeningV2Publish.types.ts';
import type { ListeningV2MaterialMetadata } from '../../../src/services/listening-v2/listeningV2Repository.service.ts';
import { createListeningV2PartSummary } from '../../../src/services/materialCatalog/listeningV2PartSummary.service.ts';
import {
  buildMaterialSummaryIndexCleanup,
  buildMaterialSummaryUpdatePayload,
  getMaterialSummaryRecordPath,
  type MaterialSummary,
} from '../../../src/services/materialCatalog/materialSummaryPort.service.ts';
import { ExternalAudioError, readJson, record } from './external-audio/protocol.ts';
import {
  FirebaseRtdbRestClient,
  mintListeningV2TeacherClaimToken,
  type RepositoryEnv,
} from './listening-authoring/rtdb.ts';

type Data = Record<string, unknown>;
type Env = RepositoryEnv;

const safeKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= 200 &&
  /^(?:[A-Za-z0-9_-]|%[0-9A-F]{2})+$/u.test(value) &&
  !['__proto__', 'constructor', 'prototype'].includes(value);

class ArchiveError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export function listeningV2PartArchiveIndexPath(ownerId: string, materialId: string): string {
  return `material_catalog/material_archive_indexes/by_owner/${ownerId}/listening-v2-part/${materialId}`;
}

async function assertActiveTeacherNotRestoring(
  read: FirebaseRtdbRestClient['readValue'],
  uid: string,
): Promise<{ isSuperAdmin: boolean }> {
  const [profile, restore] = await Promise.all([
    read(`users/${uid}`),
    read('system_flags/restore_in_progress'),
  ]);
  const user = record(profile);
  const role = String(user.role ?? '');
  if (
    !['teacher', 'super_admin'].includes(role) ||
    user.disabled === true ||
    user.forceReauth === true ||
    ['blocked', 'disabled', 'inactive', 'suspended'].includes(String(user.status ?? ''))
  ) {
    throw new ArchiveError(403, 'teacher_required', 'An active teacher account is required.');
  }
  if (restore === true || record(restore).active === true || record(restore).inProgress === true) {
    throw new ExternalAudioError('restore_in_progress');
  }
  return { isSuperAdmin: role === 'super_admin' };
}

function preserveEverPublicMap(
  meta: Data,
  latestVersionId: string,
  markPublic: boolean,
): Record<string, true> | undefined {
  const existing = record(meta.everPublicVersionIds);
  const next: Record<string, true> = {};
  for (const [k, v] of Object.entries(existing)) {
    if (v === true) next[k] = true;
  }
  if (markPublic) next[latestVersionId] = true;
  return Object.keys(next).length > 0 ? next : undefined;
}

function buildArchivedMetadataRecord(
  meta: Data,
  resolvedKind: 'listening-v2-part' | 'listening-v2-full-test',
  latestVersionId: string,
  archivedAtIso: string,
  actorUid: string,
  nowMs: number,
): Data {
  const fromVisibility = meta.visibility === 'public' ? 'public' : 'private';
  const everPublicVersionIds = preserveEverPublicMap(meta, latestVersionId, fromVisibility === 'public');
  return {
    ...meta,
    materialKind: resolvedKind,
    state: 'archived',
    visibility: 'private',
    archivedFromVisibility: fromVisibility,
    archivedAt: archivedAtIso,
    archivedBy: actorUid,
    ...(everPublicVersionIds ? { everPublicVersionIds } : {}),
    updatedAt: nowMs,
  };
}

function buildPartArchiveIndexRow(
  materialId: string,
  meta: Data,
  existingSummary: MaterialSummary | null,
  latestVersionId: string,
  archivedAtIso: string,
  actorUid: string,
): Data {
  const fromVisibility = meta.visibility === 'public' ? 'public' : 'private';
  const orderSlot = typeof meta.ieltsPartType === 'number'
    ? meta.ieltsPartType
    : (typeof meta.sourceSlot === 'number' ? meta.sourceSlot : undefined);
  return {
    materialId,
    ownerId: String(meta.ownerId),
    title: String(meta.title ?? existingSummary?.title ?? 'Untitled Listening Part'),
    visibility: fromVisibility,
    archivedFromVisibility: fromVisibility,
    archivedAt: archivedAtIso,
    archivedBy: actorUid,
    currentVersionId: latestVersionId,
    questionCount: Number(existingSummary?.questionCount ?? meta.totalQuestions ?? 0),
    ...(typeof meta.sourceFullTestId === 'string' ? { sourceFullTestId: meta.sourceFullTestId } : {}),
    ...(typeof meta.sourceFullTestTitle === 'string' ? { sourceFullTestTitle: meta.sourceFullTestTitle } : {}),
    ...(orderSlot !== undefined ? { ieltsPartType: orderSlot, sourceOrderDisplay: `Part ${orderSlot}` } : {}),
    ...(typeof meta.sourceQuestionRange === 'string' ? { sourceQuestionRange: meta.sourceQuestionRange } : {}),
  };
}

async function collectDerivedPartsToArchive(
  read: FirebaseRtdbRestClient['readValue'],
  masterId: string,
  ownerId: string,
  masterMeta: Data,
): Promise<Array<{ partId: string; meta: Data }>> {
  const candidateIds = new Set<string>();
  const refSummary = record(masterMeta.partRefSummary);
  for (const entry of Object.values(refSummary)) {
    const partId = record(entry).partMaterialId;
    if (safeKey(partId)) candidateIds.add(partId);
  }
  const latestVersionId = typeof masterMeta.latestVersionId === 'string' ? masterMeta.latestVersionId : null;
  if (latestVersionId && safeKey(latestVersionId)) {
    const version = record(await read(LISTENING_V2_PATHS.version(latestVersionId)));
    const refs = Array.isArray(version.partRefs) ? version.partRefs : [];
    for (const entry of refs) {
      const partId = record(entry).partMaterialId;
      if (safeKey(partId)) candidateIds.add(partId);
    }
  }
  const ownedMetaRaw = await read('listening_v2/material_metadata', {
    orderBy: 'ownerId',
    equalTo: ownerId,
  }).catch(() => null);
  for (const [id, value] of Object.entries(record(ownedMetaRaw))) {
    const entry = record(value);
    if (entry.sourceFullTestId === masterId && safeKey(id)) candidateIds.add(id);
  }
  const derived: Array<{ partId: string; meta: Data }> = [];
  await Promise.all([...candidateIds].map(async (partId) => {
    const partMeta = record(await read(LISTENING_V2_PATHS.materialMetadata(partId)));
    if (
      partMeta.engine === 'listening-v2' &&
      partMeta.materialKind === 'listening-v2-part' &&
      partMeta.sourceFullTestId === masterId &&
      partMeta.ownerId === ownerId &&
      partMeta.state === 'published' &&
      typeof partMeta.latestVersionId === 'string'
    ) {
      derived.push({ partId, meta: partMeta });
    }
  }));
  return derived;
}

function buildRemoveSummaryPatch(materialId: string, existingSummary: MaterialSummary | null): Data {
  if (!existingSummary) return {};
  const cleanup = buildMaterialSummaryIndexCleanup(existingSummary);
  return {
    [getMaterialSummaryRecordPath(materialId)]: null,
    ...Object.fromEntries(cleanup.map((w) => [w.path, w.value])),
  };
}

export function createListeningV2ArchiveWorkerHandler(deps?: {
  read?: FirebaseRtdbRestClient['readValue'];
  commit?: (updates: Data, claim: { op: 'archive'; id: string; ver: string }) => Promise<void>;
  fetchImpl?: typeof fetch;
}) {
  return async ({ request, env, uid, now }: { request: Request; env: Env; uid: string; now?: number | (() => number) }) => {
    try {
      const timestamp = typeof now === 'function' ? now() : (typeof now === 'number' ? now : Date.now());
      const body = record(await readJson(request, 2048, 'invalid_request'));
      const { materialId, includeDerivedParts } = body;
      if (
        !safeKey(uid) || !safeKey(materialId) ||
        (includeDerivedParts !== undefined && typeof includeDerivedParts !== 'boolean') ||
        Object.keys(body).some((k) => !['materialId', 'includeDerivedParts'].includes(k))
      ) {
        throw new ExternalAudioError('invalid_request');
      }
      const fetchImpl = deps?.fetchImpl ?? fetch;
      const rtdb = new FirebaseRtdbRestClient({ env, fetchImpl });
      const read = deps?.read ?? rtdb.readValue.bind(rtdb);
      const { isSuperAdmin } = await assertActiveTeacherNotRestoring(read, uid);

      const [rawMeta, rawSummary] = await Promise.all([
        read(LISTENING_V2_PATHS.materialMetadata(materialId)),
        read(getMaterialSummaryRecordPath(materialId)),
      ]);
      const meta = record(rawMeta);
      const latestVersionId = typeof meta.latestVersionId === 'string' ? meta.latestVersionId : '';
      if (meta.engine !== 'listening-v2' || meta.state !== 'published' || !safeKey(latestVersionId)) {
        throw new ArchiveError(409, 'material_not_archivable', 'Only published Listening V2 materials can be archived.');
      }
      if (meta.ownerId !== uid && !isSuperAdmin) {
        throw new ArchiveError(403, 'not_owner', 'Only the material owner can archive this Listening material.');
      }

      const resolvedKind = meta.materialKind === 'listening-v2-part'
        ? 'listening-v2-part'
        : 'listening-v2-full-test';
      const archivedAtIso = new Date(timestamp).toISOString();
      const existingSummary = rawSummary && typeof rawSummary === 'object' ? rawSummary as MaterialSummary : null;
      const updates: Data = {
        [LISTENING_V2_PATHS.materialMetadata(materialId)]: buildArchivedMetadataRecord(
          meta, resolvedKind, latestVersionId, archivedAtIso, uid, timestamp,
        ),
        ...buildRemoveSummaryPatch(materialId, existingSummary),
      };

      const archivedDerivedPartIds: string[] = [];
      if (resolvedKind === 'listening-v2-part') {
        updates[listeningV2PartArchiveIndexPath(String(meta.ownerId), materialId)] = buildPartArchiveIndexRow(
          materialId, meta, existingSummary, latestVersionId, archivedAtIso, uid,
        );
      } else {
        const rawBridge = await read(LISTENING_V2_PATHS.catalogBridge(materialId));
        const bridge = record(rawBridge);
        if (bridge.engine === 'listening-v2') {
          updates[LISTENING_V2_PATHS.catalogBridge(materialId)] = {
            ...bridge,
            isPublished: false,
            isPublic: false,
            visibility: 'private',
            updatedAt: timestamp,
          };
        }
        if (includeDerivedParts === true) {
          const derivedParts = await collectDerivedPartsToArchive(read, materialId, String(meta.ownerId), meta);
          await Promise.all(derivedParts.map(async ({ partId, meta: partMeta }) => {
            const partVerId = String(partMeta.latestVersionId);
            const partSummaryRaw = await read(getMaterialSummaryRecordPath(partId));
            const partSummary = partSummaryRaw && typeof partSummaryRaw === 'object'
              ? partSummaryRaw as MaterialSummary
              : null;
            updates[LISTENING_V2_PATHS.materialMetadata(partId)] = buildArchivedMetadataRecord(
              partMeta, 'listening-v2-part', partVerId, archivedAtIso, uid, timestamp,
            );
            if (partSummary) Object.assign(updates, buildRemoveSummaryPatch(partId, partSummary));
            updates[listeningV2PartArchiveIndexPath(String(partMeta.ownerId), partId)] = buildPartArchiveIndexRow(
              partId, partMeta, partSummary, partVerId, archivedAtIso, uid,
            );
            archivedDerivedPartIds.push(partId);
          }));
        }
      }

      const claim = { op: 'archive' as const, id: materialId, ver: latestVersionId };
      if (deps?.commit) {
        await deps.commit(updates, claim);
      } else {
        const token = await mintListeningV2TeacherClaimToken(env, uid, claim, fetchImpl);
        const client = new FirebaseRtdbRestClient({
          env, fetchImpl, firebaseAuthToken: true, getFirebaseAuthToken: async () => token,
        });
        await client.patchMultiLocation(Object.entries(updates).map(([path, value]) => ({ path, value })));
      }
      return {
        status: 200,
        payload: {
          ok: true,
          materialId,
          materialKind: resolvedKind,
          archivedAt: archivedAtIso,
          archivedDerivedPartIds,
        },
      };
    } catch (error) {
      if (error instanceof ArchiveError || error instanceof ExternalAudioError) {
        return { status: error.status, payload: { error: error.code, message: error.message } };
      }
      return { status: 503, payload: { error: 'archive_failed' } };
    }
  };
}

export function createListeningV2RestoreWorkerHandler(deps?: {
  read?: FirebaseRtdbRestClient['readValue'];
  commit?: (updates: Data, claim: { op: 'restore'; id: string; ver: string }) => Promise<void>;
  fetchImpl?: typeof fetch;
}) {
  return async ({ request, env, uid, now }: { request: Request; env: Env; uid: string; now?: number | (() => number) }) => {
    try {
      const timestamp = typeof now === 'function' ? now() : (typeof now === 'number' ? now : Date.now());
      const body = record(await readJson(request, 2048, 'invalid_request'));
      const { materialId, visibility } = body;
      if (
        !safeKey(uid) || !safeKey(materialId) ||
        (visibility !== 'private' && visibility !== 'public') ||
        Object.keys(body).some((k) => !['materialId', 'visibility'].includes(k))
      ) {
        throw new ExternalAudioError('invalid_request');
      }
      const fetchImpl = deps?.fetchImpl ?? fetch;
      const rtdb = new FirebaseRtdbRestClient({ env, fetchImpl });
      const read = deps?.read ?? rtdb.readValue.bind(rtdb);
      const { isSuperAdmin } = await assertActiveTeacherNotRestoring(read, uid);

      const rawMeta = await read(LISTENING_V2_PATHS.materialMetadata(materialId));
      const meta = record(rawMeta);
      const latestVersionId = typeof meta.latestVersionId === 'string' ? meta.latestVersionId : '';
      if (
        meta.engine !== 'listening-v2' ||
        meta.materialKind !== 'listening-v2-part' ||
        meta.state !== 'archived' ||
        !safeKey(latestVersionId)
      ) {
        throw new ArchiveError(409, 'part_not_restorable', 'Only archived Listening Parts can be restored.');
      }
      if (meta.ownerId !== uid && !isSuperAdmin) {
        throw new ArchiveError(403, 'not_owner', 'Only the Part owner can restore this Listening Part.');
      }

      const projection = await read(LISTENING_V2_PATHS.studentProjection(latestVersionId));
      const everPublicVersionIds = preserveEverPublicMap(meta, latestVersionId, visibility === 'public');
      const { archivedFromVisibility: _afv, archivedAt: _aa, archivedBy: _ab, ...restMeta } = meta;
      const nextMetadata = {
        ...restMeta,
        state: 'published',
        visibility,
        ...(everPublicVersionIds ? { everPublicVersionIds } : {}),
        updatedAt: timestamp,
      } as unknown as ListeningV2MaterialMetadata;

      const summary = createListeningV2PartSummary(nextMetadata, projection);
      const updates: Data = {
        [LISTENING_V2_PATHS.materialMetadata(materialId)]: nextMetadata,
        [listeningV2PartArchiveIndexPath(String(meta.ownerId), materialId)]: null,
        ...buildMaterialSummaryUpdatePayload(summary),
      };

      const claim = { op: 'restore' as const, id: materialId, ver: latestVersionId };
      if (deps?.commit) {
        await deps.commit(updates, claim);
      } else {
        const token = await mintListeningV2TeacherClaimToken(env, uid, claim, fetchImpl);
        const client = new FirebaseRtdbRestClient({
          env, fetchImpl, firebaseAuthToken: true, getFirebaseAuthToken: async () => token,
        });
        await client.patchMultiLocation(Object.entries(updates).map(([path, value]) => ({ path, value })));
      }
      return {
        status: 200,
        payload: { ok: true, materialId, visibility, summary },
      };
    } catch (error) {
      if (error instanceof ArchiveError || error instanceof ExternalAudioError) {
        return { status: error.status, payload: { error: error.code, message: error.message } };
      }
      return { status: 503, payload: { error: 'restore_failed' } };
    }
  };
}
