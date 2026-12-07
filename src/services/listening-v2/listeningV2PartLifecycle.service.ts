import { LISTENING_V2_ENGINE } from '../../types/listeningV2Taxonomy';
import { createListeningV2PartSummary } from '../materialCatalog/listeningV2PartSummary.service';
import {
  buildMaterialSummaryUpdatePayload,
  getMaterialSummaryRecordPath,
  type MaterialSummary,
} from '../materialCatalog/materialSummaryPort.service';
import {
  listeningV2PartContentFingerprint,
  normalizeStandaloneListeningV2PartDocument,
} from './listeningV2PartPackages.service';
import { validateListeningV2VisualUrls } from './listeningV2PartAssembly.service';
import { buildListeningV2StudentProjection } from './listeningV2Projection.service';
import { validateListeningV2Document } from './listeningV2Validation.service';
import {
  getListeningV2Draft,
  getListeningV2MaterialMetadata,
  getListeningV2PublishedVersion,
  getListeningV2StudentProjection,
  mergeEverPublicVersionIds,
  stripUndefinedDeep,
} from './listeningV2Publish.service';
import {
  LISTENING_V2_PATHS,
  ListeningV2PublishBlockedError,
  ListeningV2RevisionConflictError,
  type ListeningV2DraftRecord,
  type ListeningV2MaterialMetadata,
  type ListeningV2PublishedVersionRecord,
  type ListeningV2RtdbAdapter,
  type ListeningV2VersionIndexEntry,
  type ListeningV2Visibility,
  type PublishListeningV2DraftInput,
  type PublishListeningV2Result,
} from './listeningV2Publish.types';

export interface OpenListeningV2PartDraftInput {
  readonly partMaterialId: string;
  readonly ownerId: string;
  readonly adapter: ListeningV2RtdbAdapter;
}

export interface OpenListeningV2PartDraftResult {
  readonly draft: ListeningV2DraftRecord;
  readonly metadata: ListeningV2MaterialMetadata;
  readonly divergedLatestDraft?: ListeningV2DraftRecord;
}

export async function openOrCreateListeningV2PartDraftFromStore(
  input: OpenListeningV2PartDraftInput,
): Promise<OpenListeningV2PartDraftResult> {
  const { partMaterialId, ownerId, adapter } = input;
  const [existingDraft, metadata] = await Promise.all([
    getListeningV2Draft(partMaterialId, adapter),
    getListeningV2MaterialMetadata(partMaterialId, adapter),
  ]);
  if (!metadata || metadata.materialKind !== 'listening-v2-part' || metadata.ownerId !== ownerId) {
    throw new Error('Listening Part is unavailable or not owned by this teacher.');
  }
  if (metadata.state !== 'published' || !metadata.latestVersionId || !metadata.latestVersionNumber) {
    throw new Error('Only active published Listening Parts can be edited.');
  }
  if (existingDraft && existingDraft.ownerId === ownerId &&
      existingDraft.publishedVersionId === metadata.latestVersionId) {
    return { draft: existingDraft, metadata };
  }
  const latestVersion = await getListeningV2PublishedVersion(metadata.latestVersionId, adapter);
  if (!latestVersion || latestVersion.testId !== partMaterialId || latestVersion.ownerId !== ownerId) {
    throw new Error('Published Listening Part version could not be loaded.');
  }
  const now = Date.now();
  const nextDraft: ListeningV2DraftRecord = stripUndefinedDeep({
    ...(existingDraft && existingDraft.ownerId === ownerId ? existingDraft : {}),
    testId: partMaterialId,
    ownerId,
    revision: existingDraft && existingDraft.ownerId === ownerId ? existingDraft.revision + 1 : 1,
    document: latestVersion.document,
    publishedVersionId: metadata.latestVersionId,
    publishedVersionNumber: metadata.latestVersionNumber,
    updatedAt: now,
  });
  if (existingDraft && existingDraft.ownerId === ownerId) {
    const prevPinned = existingDraft.publishedVersionId
      ? await getListeningV2PublishedVersion(existingDraft.publishedVersionId, adapter)
      : null;
    const prevFingerprint = prevPinned ? listeningV2PartContentFingerprint(prevPinned.document) : '';
    const wrapperChanged = !prevPinned ||
      existingDraft.document.title !== prevPinned.document.title ||
      (existingDraft.document.targetBand ?? '') !== (prevPinned.document.targetBand ?? '') ||
      (existingDraft.document.ieltsPartType ?? metadata.ieltsPartType ?? 1) !==
        (prevPinned.document.ieltsPartType ?? metadata.ieltsPartType ?? 1) ||
      existingDraft.document.durationMinutes !== prevPinned.document.durationMinutes ||
      (existingDraft.document.description ?? '') !== (prevPinned.document.description ?? '') ||
      existingDraft.document.difficulty !== prevPinned.document.difficulty ||
      JSON.stringify(existingDraft.document.tags ?? []) !== JSON.stringify(prevPinned.document.tags ?? []);
    if (wrapperChanged || listeningV2PartContentFingerprint(existingDraft.document) !== prevFingerprint) {
      return { draft: existingDraft, metadata, divergedLatestDraft: nextDraft };
    }
  }
  try {
    await adapter.write(LISTENING_V2_PATHS.draft(partMaterialId), nextDraft);
    return { draft: nextDraft, metadata };
  } catch (error) {
    const raced = await getListeningV2Draft(partMaterialId, adapter).catch(() => null);
    if (raced && raced.ownerId === ownerId && raced.publishedVersionId === metadata.latestVersionId) {
      return { draft: raced, metadata };
    }
    throw error;
  }
}

export async function resyncListeningV2PartDraftInStore(input: {
  partMaterialId: string;
  ownerId: string;
  nextDraft: ListeningV2DraftRecord;
  adapter: ListeningV2RtdbAdapter;
}): Promise<ListeningV2DraftRecord> {
  const { partMaterialId, ownerId, nextDraft, adapter } = input;
  if (nextDraft.ownerId !== ownerId || nextDraft.testId !== partMaterialId) {
    throw new Error('Invalid Listening Part resync payload.');
  }
  const metadata = await getListeningV2MaterialMetadata(partMaterialId, adapter);
  if (!metadata || metadata.materialKind !== 'listening-v2-part' || metadata.ownerId !== ownerId) {
    throw new Error('Listening Part metadata is unavailable or not owned by this teacher.');
  }
  const payload = stripUndefinedDeep({ ...nextDraft, updatedAt: Date.now() });
  await adapter.write(LISTENING_V2_PATHS.draft(partMaterialId), payload);
  return payload;
}

export async function publishListeningV2PartFromStore(
  input: PublishListeningV2DraftInput,
  adapter: ListeningV2RtdbAdapter,
): Promise<PublishListeningV2Result> {
  const { testId: partMaterialId, ownerId, expectedRevision } = input;
  const [draft, previousMeta] = await Promise.all([
    getListeningV2Draft(partMaterialId, adapter),
    getListeningV2MaterialMetadata(partMaterialId, adapter),
  ]);
  if (!draft || draft.ownerId !== ownerId) throw new Error('Listening Part draft is unavailable.');
  if (!previousMeta || previousMeta.materialKind !== 'listening-v2-part' ||
      previousMeta.ownerId !== ownerId || previousMeta.state !== 'published') {
    throw new Error('Only active published Listening Parts can be republished.');
  }

  const readCommitted = async (current: ListeningV2DraftRecord): Promise<PublishListeningV2Result> => {
    const versionId = current.publishedVersionId;
    if (current.revision === expectedRevision + 1 && versionId) {
      const [version, projection, metadata] = await Promise.all([
        getListeningV2PublishedVersion(versionId, adapter),
        getListeningV2StudentProjection(versionId, adapter),
        getListeningV2MaterialMetadata(partMaterialId, adapter),
      ]);
      if (version?.publishedFromRevision === expectedRevision && projection &&
          metadata?.state === 'published' && metadata.latestVersionId === versionId) {
        return { materialKind: 'listening-v2-part', version, projection, metadata };
      }
    }
    throw new ListeningV2RevisionConflictError(expectedRevision, current.revision, current);
  };
  if (draft.revision !== expectedRevision) return readCommitted(draft);

  const normalizedDoc = normalizeStandaloneListeningV2PartDocument(draft.document, partMaterialId);
  const validation = validateListeningV2Document(normalizedDoc, { isStandalonePart: true });
  const visualBlockers = validateListeningV2VisualUrls(normalizedDoc);
  const allBlockers = [...validation.blockers, ...visualBlockers];
  if (allBlockers.length > 0) {
    throw new ListeningV2PublishBlockedError(allBlockers);
  }

  const now = Date.now();
  const visibility: ListeningV2Visibility = input.visibility ?? previousMeta.visibility;
  const nextVersionNumber = (previousMeta.latestVersionNumber ?? 0) + 1;
  const versionId = `${partMaterialId}_v${nextVersionNumber}_r${expectedRevision}`;
  const ieltsPartType = normalizedDoc.ieltsPartType ?? previousMeta.ieltsPartType ?? previousMeta.sourceSlot ?? 1;
  const titleSource = normalizedDoc.title !== previousMeta.title
    ? 'custom'
    : (previousMeta.titleSource ?? (previousMeta.sourceFullTestId ? 'derived' : 'custom'));
  const everPublicVersionIds = mergeEverPublicVersionIds(previousMeta, versionId, visibility);
  const version: ListeningV2PublishedVersionRecord = stripUndefinedDeep({
    versionId,
    versionNumber: nextVersionNumber,
    testId: partMaterialId,
    ownerId,
    publishedAt: now,
    materialKind: 'listening-v2-part',
    publishedFromRevision: expectedRevision,
    publishedVisibility: visibility,
    document: normalizedDoc,
  });
  const versionIndexEntry: ListeningV2VersionIndexEntry = stripUndefinedDeep({
    versionId,
    versionNumber: nextVersionNumber,
    testId: partMaterialId,
    ownerId,
    publishedAt: now,
  });
  const projection = stripUndefinedDeep(
    buildListeningV2StudentProjection(normalizedDoc, {
      testId: partMaterialId,
      versionId,
      materialKind: 'listening-v2-part',
      ieltsPartType,
      includeTranscript: false,
    }),
  );
  const metadata: ListeningV2MaterialMetadata = stripUndefinedDeep({
    engine: LISTENING_V2_ENGINE,
    materialKind: 'listening-v2-part',
    ieltsPartType,
    titleSource,
    ...(previousMeta.sourceFullTestId ? { sourceFullTestId: previousMeta.sourceFullTestId } : {}),
    ...(previousMeta.sourceFullTestTitle ? { sourceFullTestTitle: previousMeta.sourceFullTestTitle } : {}),
    ...(previousMeta.sourceSlot !== undefined ? { sourceSlot: previousMeta.sourceSlot } : {}),
    ...(previousMeta.sourceQuestionRange ? { sourceQuestionRange: previousMeta.sourceQuestionRange } : {}),
    testId: partMaterialId,
    ownerId,
    title: normalizedDoc.title,
    description: normalizedDoc.description,
    difficulty: normalizedDoc.difficulty,
    tags: normalizedDoc.tags,
    visibility,
    state: 'published',
    latestVersionId: versionId,
    latestVersionNumber: nextVersionNumber,
    totalQuestions: projection.totalQuestions,
    durationMinutes: normalizedDoc.durationMinutes,
    ...(everPublicVersionIds ? { everPublicVersionIds } : {}),
    updatedAt: now,
  });
  const updatedDraft: ListeningV2DraftRecord = stripUndefinedDeep({
    ...draft,
    document: normalizedDoc,
    revision: draft.revision + 1,
    publishedVersionId: versionId,
    publishedVersionNumber: nextVersionNumber,
    updatedAt: now,
  });
  const existingSummary = await adapter.read<MaterialSummary>(getMaterialSummaryRecordPath(partMaterialId));
  const previousSummary = existingSummary ?? createListeningV2PartSummary(previousMeta, null);
  const nextSummary = createListeningV2PartSummary(metadata, projection);

  try {
    await adapter.patch({
      [LISTENING_V2_PATHS.version(versionId)]: version,
      [LISTENING_V2_PATHS.versionIndexEntry(partMaterialId, versionId)]: versionIndexEntry,
      [LISTENING_V2_PATHS.studentProjection(versionId)]: projection,
      [LISTENING_V2_PATHS.materialMetadata(partMaterialId)]: metadata,
      [LISTENING_V2_PATHS.draft(partMaterialId)]: updatedDraft,
      ...buildMaterialSummaryUpdatePayload(nextSummary, previousSummary),
    });
    return { materialKind: 'listening-v2-part', version, projection, metadata };
  } catch (error) {
    const current = await getListeningV2Draft(partMaterialId, adapter).catch(() => null);
    if (current?.ownerId === ownerId && current.revision !== draft.revision) {
      return readCommitted(current);
    }
    throw error;
  }
}

export interface ArchiveListeningV2PartInput {
  readonly partMaterialId: string;
  readonly ownerId?: string;
  readonly adapter: ListeningV2RtdbAdapter;
}

export async function archiveListeningV2PartInStore(
  input: ArchiveListeningV2PartInput,
): Promise<{ metadata: ListeningV2MaterialMetadata; summary: MaterialSummary }> {
  const { partMaterialId, ownerId, adapter } = input;
  const meta = await getListeningV2MaterialMetadata(partMaterialId, adapter);
  if (!meta || meta.materialKind !== 'listening-v2-part' || !meta.latestVersionId) {
    throw new Error('Published Listening Part metadata is required to archive.');
  }
  if (ownerId && meta.ownerId !== ownerId) {
    throw new Error('Only the Part owner can archive this Listening Part.');
  }
  const now = Date.now();
  const [projection, existingSummary] = await Promise.all([
    getListeningV2StudentProjection(meta.latestVersionId, adapter),
    adapter.read<MaterialSummary>(getMaterialSummaryRecordPath(partMaterialId)),
  ]);
  const everPublicVersionIds = mergeEverPublicVersionIds(meta, meta.latestVersionId, 'private');
  const archivedMeta: ListeningV2MaterialMetadata = {
    ...meta,
    state: 'archived',
    visibility: 'private',
    archivedFromVisibility: meta.visibility,
    ...(everPublicVersionIds ? { everPublicVersionIds } : {}),
    updatedAt: now,
  };
  const previousSummary = existingSummary ?? createListeningV2PartSummary(meta, projection);
  const archivedSummary = createListeningV2PartSummary(archivedMeta, projection);
  await adapter.patch({
    [`${LISTENING_V2_PATHS.materialMetadata(partMaterialId)}/state`]: 'archived',
    [`${LISTENING_V2_PATHS.materialMetadata(partMaterialId)}/visibility`]: 'private',
    [`${LISTENING_V2_PATHS.materialMetadata(partMaterialId)}/archivedFromVisibility`]: meta.visibility,
    ...(meta.visibility === 'public'
      ? { [`${LISTENING_V2_PATHS.materialMetadata(partMaterialId)}/everPublicVersionIds/${meta.latestVersionId}`]: true }
      : {}),
    [`${LISTENING_V2_PATHS.materialMetadata(partMaterialId)}/updatedAt`]: now,
    ...buildMaterialSummaryUpdatePayload(archivedSummary, previousSummary),
  });
  return { metadata: archivedMeta, summary: archivedSummary };
}
