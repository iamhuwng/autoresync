import type { ListeningV2Document } from '../../types/listeningV2.types';
import { LISTENING_V2_ENGINE } from '../../types/listeningV2Taxonomy';
import { createLegacyTestMaterialSummary } from '../materialCatalog/legacyTestMaterialSummary.service';
import { buildMaterialSummaryUpdatePayload } from '../materialCatalog/materialSummaryPort.service';
import { composeListeningV2PublishedPackage, type ListeningV2PartRef } from './listeningV2PartPackages.service';
import { validateListeningV2CrossPartAssembly } from './listeningV2PartAssembly.service';
import { buildListeningV2StudentProjection } from './listeningV2Projection.service';
import { validateListeningV2Document } from './listeningV2Validation.service';
import { buildPartRefSummary, mergeEverPublicVersionIds, stripUndefinedDeep } from './listeningV2PublishHelpers';
import {
  LISTENING_V2_PATHS,
  ListeningV2PublishBlockedError,
  type ListeningV2CatalogBridgeRecord,
  type ListeningV2DraftRecord,
  type ListeningV2MaterialMetadata,
  type ListeningV2PublishedVersionRecord,
  type ListeningV2RtdbAdapter,
  type ListeningV2VersionIndexEntry,
  type ListeningV2Visibility,
} from './listeningV2Publish.types';

interface PlannedPart {
  readonly ref: ListeningV2PartRef;
  readonly document: ListeningV2Document;
  readonly updates: Record<string, unknown>;
}

function buildFullTestRecords(
  draft: ListeningV2DraftRecord,
  existingMeta: ListeningV2MaterialMetadata | null,
  parts: readonly PlannedPart[],
  visibility: ListeningV2Visibility,
  now: number,
) {
  const { testId, ownerId } = draft;
  const nextVersionNumber = Math.max(draft.publishedVersionNumber ?? 0, existingMeta?.latestVersionNumber ?? 0) + 1;
  // A recovered working draft may reuse an earlier revision number.
  const versionId = draft.compositionMode === 'collection'
    ? `${testId}_collection_v${nextVersionNumber}_revision_${draft.revision}`
    : `${testId}_revision_${draft.revision}`;
  const document = composeListeningV2PublishedPackage(
    draft.document, new Map(parts.map(({ ref, document }) => [ref.slot, document])),
  );
  const composedValidation = validateListeningV2Document(document);
  const composedAssembly = validateListeningV2CrossPartAssembly(document)
    .filter((issue) => issue.severity === 'publish-blocker');
  const composedBlockers = [...composedValidation.blockers, ...composedAssembly];
  if (composedBlockers.length > 0) throw new ListeningV2PublishBlockedError(composedBlockers);

  const partRefs = parts.map(({ ref }) => ref);
  const version: ListeningV2PublishedVersionRecord = stripUndefinedDeep({
    versionId,
    versionNumber: nextVersionNumber,
    testId: testId,
    ownerId,
    publishedAt: now,
    document,
    materialKind: 'listening-v2-full-test',
    partRefs,
    publishedFromRevision: draft.revision,
    publishedVisibility: visibility,
  });

  const versionIndexEntry: ListeningV2VersionIndexEntry = stripUndefinedDeep({
    versionId,
    versionNumber: nextVersionNumber,
    testId: testId,
    ownerId,
    publishedAt: now,
  });

  const projection = stripUndefinedDeep(
    buildListeningV2StudentProjection(document, {
      testId: testId,
      versionId,
      materialKind: 'listening-v2-full-test',
      includeTranscript: false,
    }),
  );

  const everPublicVersionIds = mergeEverPublicVersionIds(existingMeta, versionId, visibility);
  const metadata: ListeningV2MaterialMetadata = stripUndefinedDeep({
    engine: LISTENING_V2_ENGINE,
    materialKind: 'listening-v2-full-test',
    partRefSummary: buildPartRefSummary(partRefs),
    testId: testId,
    ownerId,
    title: draft.document.title,
    description: draft.document.description,
    difficulty: draft.document.difficulty,
    tags: draft.document.tags,
    visibility,
    state: 'published',
    latestVersionId: versionId,
    latestVersionNumber: nextVersionNumber,
    totalQuestions: projection.totalQuestions,
    durationMinutes: draft.document.durationMinutes,
    ...(everPublicVersionIds ? { everPublicVersionIds } : {}),
    updatedAt: now,
  });

  // Student-safe catalog discovery bridge under tests/{testId} — strictly ZERO answer keys!
  const catalogBridge: ListeningV2CatalogBridgeRecord = stripUndefinedDeep({
    id: testId,
    engine: LISTENING_V2_ENGINE,
    skill: 'Listening',
    type: 'ielts',
    testType: 'IELTS',
    materialKind: 'listening-v2-full-test',
    title: draft.document.title,
    description: draft.document.description,
    difficulty: draft.document.difficulty,
    tags: draft.document.tags,
    duration: draft.document.durationMinutes,
    totalQuestions: projection.totalQuestions,
    questionCount: projection.totalQuestions,
    listeningV2VersionId: versionId,
    listeningV2VersionNumber: nextVersionNumber,
    ownerId,
    createdBy: ownerId,
    visibility,
    isPublic: visibility === 'public',
    isPublished: true,
    updatedAt: now,
  });

  const updatedDraft: ListeningV2DraftRecord = stripUndefinedDeep({
    ...draft,
    pendingVisibility: undefined,
    revision: draft.revision + 1,
    updatedAt: now,
    publishedVersionId: versionId,
    publishedVersionNumber: nextVersionNumber,
  });

  return { version, versionId, projection, metadata, catalogBridge, updatedDraft, versionIndexEntry };
}

export async function buildFullTestPublishPayload(
  draft: ListeningV2DraftRecord,
  existingMeta: ListeningV2MaterialMetadata | null,
  parts: readonly PlannedPart[],
  visibility: ListeningV2Visibility,
  adapter: ListeningV2RtdbAdapter,
  now: number,
) {
  const { testId, ownerId } = draft;
  const { version, versionId, projection, metadata, catalogBridge, updatedDraft, versionIndexEntry } =
    buildFullTestRecords(draft, existingMeta, parts, visibility, now);
  const existingBridge = await adapter.read<Record<string, unknown>>(
    LISTENING_V2_PATHS.catalogBridge(testId),
  );
  const nextSummary = createLegacyTestMaterialSummary(testId, {
    ...catalogBridge,
    questionCount: projection.totalQuestions,
    publishedSnapshotVersionId: versionId,
    metadata: { tags: draft.document.tags },
  });
  const previousSummary =
    existingBridge && existingBridge.title && (existingBridge.ownerId || existingBridge.createdBy)
      ? createLegacyTestMaterialSummary(testId, existingBridge)
      : null;

  const updates = {
      ...Object.assign({}, ...parts.map((part) => part.updates)),
      [LISTENING_V2_PATHS.version(versionId)]: version,
      [LISTENING_V2_PATHS.versionIndexEntry(testId, versionId)]: versionIndexEntry,
      [LISTENING_V2_PATHS.studentProjection(versionId)]: projection,
      [LISTENING_V2_PATHS.materialMetadata(testId)]: metadata,
      [LISTENING_V2_PATHS.draft(testId)]: updatedDraft,
      [LISTENING_V2_PATHS.catalogBridge(testId)]: catalogBridge,
      ...buildMaterialSummaryUpdatePayload(nextSummary, previousSummary),
    };
  return {
    updates,
    result: {
      materialKind: 'listening-v2-full-test' as const,
      version,
      projection,
      metadata,
      catalogBridge,
    },
  };
}
