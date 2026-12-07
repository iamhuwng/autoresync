import { LISTENING_V2_ENGINE } from '../../types/listeningV2Taxonomy';
import { deriveListeningV2Numbers, formatQuestionRange } from './listeningV2Numbering.service';
import {
  hydrateListeningV2Document,
  hydrateListeningV2StudentProjection,
} from './listeningV2Hydration';
import { createLegacyTestMaterialSummary } from '../materialCatalog/legacyTestMaterialSummary.service';
import { buildMaterialSummaryUpdatePayload } from '../materialCatalog/materialSummaryPort.service';
import {
  createListeningV2PartSummary,
  hasPinnedListeningV2PartProjection,
} from '../materialCatalog/listeningV2PartSummary.service';
import {
  buildCanonicalDerivedPartTitle,
  composeListeningV2PublishedPackage,
  extractListeningV2PartPackage,
  listeningV2PartContentFingerprint,
} from './listeningV2PartPackages.service';
import {
  validateListeningV2CrossPartAssembly,
  validateListeningV2VisualUrls,
} from './listeningV2PartAssembly.service';
import {
  buildListeningV2StudentProjection,
  type ListeningV2StudentProjection,
} from './listeningV2Projection.service';
import { validateListeningV2Document } from './listeningV2Validation.service';
import {
  buildPartRefSummary,
  mergeEverPublicVersionIds,
  publishFirstTimeStandalonePartFromStore,
  resolvePublishedListeningV2Kind,
  stripUndefinedDeep,
} from './listeningV2PublishHelpers';
import {
  LISTENING_V2_PATHS,
  ListeningV2PartRevisionConflictError,
  ListeningV2PublishBlockedError,
  ListeningV2RevisionConflictError,
  type ListeningV2CatalogBridgeRecord,
  type ListeningV2DraftRecord,
  type ListeningV2MaterialMetadata,
  type ListeningV2PublishedVersionRecord,
  type ListeningV2RtdbAdapter,
  type ListeningV2VersionIndexEntry,
  type ListeningV2Visibility,
  type PublishListeningV2DraftInput,
  type PublishListeningV2Result,
} from './listeningV2Publish.types';

export * from './listeningV2Publish.types';
export {
  buildPartRefSummary,
  countPopulatedListeningV2Parts,
  mergeEverPublicVersionIds,
  previewListeningV2PublishPlan,
  resolvePublishedListeningV2Kind,
  stripUndefinedDeep,
} from './listeningV2PublishHelpers';

export async function getListeningV2Draft(
  testId: string,
  adapter: ListeningV2RtdbAdapter,
): Promise<ListeningV2DraftRecord | null> {
  const raw = await adapter.read<ListeningV2DraftRecord>(LISTENING_V2_PATHS.draft(testId));
  if (!raw || !raw.document) return null;
  return {
    ...raw,
    document: hydrateListeningV2Document(raw.document),
  };
}

async function planListeningV2PartPublishes(
  draft: ListeningV2DraftRecord,
  adapter: ListeningV2RtdbAdapter,
  now: number,
  masterVisibility: ListeningV2Visibility,
  publishDerivedPartsPublic: boolean,
) {
  const { testId, ownerId } = draft;
  const numbering = deriveListeningV2Numbers(draft.document);
  const publishedBase = draft.publishedVersionId
    ? await getListeningV2PublishedVersion(draft.publishedVersionId, adapter)
    : null;
  if (draft.publishedVersionId && (!publishedBase || publishedBase.testId !== testId || publishedBase.ownerId !== ownerId)) {
    throw new Error('The previous Listening full-test version is unavailable.');
  }
  const basePins = new Map(publishedBase?.partRefs?.map((part) => [part.partMaterialId, part.versionId]));
  const ownedMetadata = adapter.queryByChildEqual
    ? await adapter.queryByChildEqual<ListeningV2MaterialMetadata>(LISTENING_V2_PATHS.materialMetadataRoot(), 'ownerId', ownerId)
    : undefined;
  const readOwnedPartMetadata: ReadPartMetadata = (id) => ownedMetadata !== undefined
    ? Promise.resolve(ownedMetadata?.[id] ?? null)
    : adapter.read<ListeningV2MaterialMetadata>(LISTENING_V2_PATHS.materialMetadata(id));
  const readAnyPartMetadata: ReadPartMetadata = async (id) => {
    if (ownedMetadata && id in ownedMetadata) return ownedMetadata[id] ?? null;
    return adapter.read<ListeningV2MaterialMetadata>(LISTENING_V2_PATHS.materialMetadata(id));
  };
  const sourceIds = draft.document.parts.map((part) => part.partId);
  const slots = draft.document.parts.map((part) => part.partNumber);
  if (sourceIds.some((id) => !id.trim()) || new Set(sourceIds).size !== 4 ||
      slots.some((slot, index) => slot !== index + 1)) {
    throw new Error('Listening publication requires four ordered slots with distinct source Part IDs.');
  }
  const parts = await planPopulatedParts({
    draft, adapter, now, basePins, readOwnedPartMetadata, readAnyPartMetadata, numbering,
    masterVisibility, publishDerivedPartsPublic,
  });
  return { parts, basePins, readPartMetadata: readOwnedPartMetadata };
}

type ReadPartMetadata = (id: string) => Promise<ListeningV2MaterialMetadata | null>;

async function tryReuseLibraryPin(
  draft: ListeningV2DraftRecord,
  part: ListeningV2DraftRecord['document']['parts'][number],
  basePins: ReadonlyMap<string, string>,
  readPartMetadata: ReadPartMetadata,
  adapter: ListeningV2RtdbAdapter,
) {
  if (!part.libraryPin) return null;
  const pinnedMeta = await readPartMetadata(part.libraryPin.partMaterialId);
  const pinnedVersion = await getListeningV2PublishedVersion(part.libraryPin.versionId, adapter);
  const carriedForwardFromBase = basePins.get(part.libraryPin.partMaterialId) === part.libraryPin.versionId;
  const allowed = pinnedMeta?.materialKind === 'listening-v2-part' && (
    carriedForwardFromBase ||
    (pinnedMeta.state === 'published' && (
      pinnedMeta.ownerId === draft.ownerId ||
      (pinnedMeta.visibility === 'public' && pinnedMeta.latestVersionId === part.libraryPin.versionId)
    ))
  );
  if (!allowed || pinnedVersion?.materialKind !== 'listening-v2-part' ||
      pinnedVersion.testId !== part.libraryPin.partMaterialId) return null;
  const candidateDoc = extractListeningV2PartPackage(draft.document, part, part.libraryPin.partMaterialId);
  if (listeningV2PartContentFingerprint(pinnedVersion.document) !== listeningV2PartContentFingerprint(candidateDoc)) {
    return null;
  }
  return {
    ref: { slot: part.partNumber, partMaterialId: part.libraryPin.partMaterialId, versionId: pinnedVersion.versionId },
    document: candidateDoc,
    updates: {},
  };
}

function buildNewDerivedPartPlan(input: {
  draft: ListeningV2DraftRecord;
  part: ListeningV2DraftRecord['document']['parts'][number];
  partMaterialId: string;
  document: ListeningV2DraftRecord['document'];
  previous: ListeningV2MaterialMetadata | null;
  previousVersion: ListeningV2PublishedVersionRecord | null;
  titleSource: 'derived' | 'custom';
  sourceQuestionRange?: string;
  masterVisibility: ListeningV2Visibility;
  publishDerivedPartsPublic: boolean;
  now: number;
}) {
  const {
    draft, part, partMaterialId, document, previous, previousVersion,
    titleSource, sourceQuestionRange, masterVisibility, publishDerivedPartsPublic, now,
  } = input;
  const { testId, ownerId } = draft;
  const metadataPath = LISTENING_V2_PATHS.materialMetadata(partMaterialId);
  const partVersionId = `${partMaterialId}_revision_${draft.revision}`;
  const versionNumber = (previousVersion?.versionNumber ?? 0) + 1;
  const partVisibility: ListeningV2Visibility = previous
    ? previous.visibility
    : (masterVisibility === 'public' && publishDerivedPartsPublic ? 'public' : 'private');
  const everPublicVersionIds = mergeEverPublicVersionIds(previous, partVersionId, partVisibility);
  const indexEntry = { versionId: partVersionId, versionNumber, testId: partMaterialId, ownerId, publishedAt: now };
  const projection = buildListeningV2StudentProjection(document, {
    testId: partMaterialId,
    versionId: partVersionId,
    materialKind: 'listening-v2-part',
    ieltsPartType: part.partNumber,
    includeTranscript: false,
  });
  const metadata: ListeningV2MaterialMetadata = {
    engine: LISTENING_V2_ENGINE,
    materialKind: 'listening-v2-part',
    ieltsPartType: part.partNumber,
    titleSource,
    sourceFullTestId: testId,
    sourceFullTestTitle: draft.document.title,
    sourceSlot: part.partNumber,
    ...(sourceQuestionRange ? { sourceQuestionRange } : {}),
    testId: partMaterialId,
    ownerId,
    title: document.title,
    description: document.description,
    difficulty: document.difficulty,
    tags: document.tags,
    visibility: partVisibility,
    state: 'published',
    latestVersionId: partVersionId,
    latestVersionNumber: versionNumber,
    totalQuestions: projection.totalQuestions,
    durationMinutes: document.durationMinutes,
    ...(everPublicVersionIds ? { everPublicVersionIds } : {}),
    updatedAt: now,
  };
  const updates = stripUndefinedDeep({
    [LISTENING_V2_PATHS.version(partVersionId)]: {
      ...indexEntry,
      materialKind: 'listening-v2-part',
      publishedVisibility: partVisibility,
      document,
    },
    [LISTENING_V2_PATHS.versionIndexEntry(partMaterialId, partVersionId)]: indexEntry,
    [LISTENING_V2_PATHS.studentProjection(partVersionId)]: projection,
    [metadataPath]: metadata,
    ...buildMaterialSummaryUpdatePayload(
      createListeningV2PartSummary(metadata, projection),
      previous && createListeningV2PartSummary(previous, null),
    ),
  });
  return { ref: { slot: part.partNumber, partMaterialId, versionId: partVersionId }, document, updates };
}

async function planSinglePopulatedPart(input: {
  draft: ListeningV2DraftRecord;
  part: ListeningV2DraftRecord['document']['parts'][number];
  adapter: ListeningV2RtdbAdapter;
  now: number;
  basePins: ReadonlyMap<string, string>;
  readOwnedPartMetadata: ReadPartMetadata;
  readAnyPartMetadata: ReadPartMetadata;
  sourceQuestionRange?: string;
  masterVisibility: ListeningV2Visibility;
  publishDerivedPartsPublic: boolean;
}) {
  const {
    draft, part, adapter, now, basePins, readOwnedPartMetadata, readAnyPartMetadata,
    sourceQuestionRange, masterVisibility, publishDerivedPartsPublic,
  } = input;
  const { testId, ownerId } = draft;
  const reused = await tryReuseLibraryPin(draft, part, basePins, readAnyPartMetadata, adapter);
  if (reused) return reused;
  const sourceKey = encodeURIComponent(part.partId).replace(/[.!~*'()_]/gu, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  const partMaterialId = `${testId}_part_${sourceKey}`;
  const metadataPath = LISTENING_V2_PATHS.materialMetadata(partMaterialId);
  const previous = await readOwnedPartMetadata(partMaterialId);
  if (previous && (previous.materialKind !== 'listening-v2-part' ||
      previous.ownerId !== ownerId || previous.sourceFullTestId !== testId)) {
    throw new Error(`Listening Part "${partMaterialId}" has conflicting metadata.`);
  }
  const titleSource = previous?.titleSource ?? 'derived';
  const canonicalTitle = titleSource === 'custom' && previous?.title
    ? previous.title
    : buildCanonicalDerivedPartTitle(draft.document.title, part.partNumber, part.title);
  const document = extractListeningV2PartPackage(draft.document, part, partMaterialId, {
    canonicalTitle,
    ieltsPartType: part.partNumber,
  });
  const report = validateListeningV2Document(document, { isStandalonePart: true });
  const visualBlockers = validateListeningV2VisualUrls(document);
  const partBlockers = [...report.blockers, ...visualBlockers];
  if (partBlockers.length > 0) throw new ListeningV2PublishBlockedError(partBlockers);

  const candidateFingerprint = listeningV2PartContentFingerprint(document);
  const basePin = basePins.get(partMaterialId);
  if (basePin) {
    const basePinVersion = await getListeningV2PublishedVersion(basePin, adapter);
    if (basePinVersion &&
        listeningV2PartContentFingerprint(basePinVersion.document) === candidateFingerprint &&
        (previous?.latestVersionId !== basePin || previous?.state === 'archived')) {
      return { ref: { slot: part.partNumber, partMaterialId, versionId: basePin }, document, updates: {} };
    }
  }
  if (previous?.state === 'archived') {
    throw new ListeningV2PublishBlockedError([{
      code: 'ARCHIVED_PART_EDITED',
      severity: 'publish-blocker',
      partNumber: part.partNumber,
      message: `Part ${part.partNumber} ("${previous.title}") was archived. Keep it unchanged or replace it using Insert from Library before publishing.`,
    }]);
  }
  const explicitlyUpgraded = part.libraryPin?.partMaterialId === partMaterialId &&
    part.libraryPin.versionId === previous?.latestVersionId;
  if (basePin && previous?.latestVersionId !== basePin && !explicitlyUpgraded) {
    throw new ListeningV2PartRevisionConflictError(partMaterialId);
  }
  const previousVersion = previous?.latestVersionId
    ? await getListeningV2PublishedVersion(previous.latestVersionId, adapter)
    : null;
  if (previous && (!previousVersion || previousVersion.testId !== partMaterialId ||
      previousVersion.ownerId !== ownerId || previousVersion.versionNumber !== previous.latestVersionNumber)) {
    throw new Error(`Listening Part "${partMaterialId}" has a missing or invalid published version.`);
  }
  if (previous && previousVersion &&
      listeningV2PartContentFingerprint(previousVersion.document) === candidateFingerprint) {
    // Master rename or slot move changing a derived Part's canonical title emits a lightweight new Part version.
    if (titleSource === 'derived' && previousVersion.document.title !== canonicalTitle) {
      return buildNewDerivedPartPlan({
        draft, part, partMaterialId, document, previous, previousVersion,
        titleSource, sourceQuestionRange, masterVisibility, publishDerivedPartsPublic, now,
      });
    }
    const currentProjection = await getListeningV2StudentProjection(previousVersion.versionId, adapter);
    const ready = hasPinnedListeningV2PartProjection(previous, currentProjection);
    if (currentProjection && !ready) throw new Error('The pinned Listening Part projection has conflicting identity.');
    const updates: Record<string, unknown> = {};
    const provenanceChanged =
      previous.sourceSlot !== part.partNumber ||
      previous.sourceFullTestTitle !== draft.document.title ||
      previous.sourceQuestionRange !== sourceQuestionRange ||
      previous.ieltsPartType !== part.partNumber;
    if (!ready || provenanceChanged) {
      const projection = currentProjection ?? buildListeningV2StudentProjection(previousVersion.document, {
        testId: partMaterialId,
        versionId: previousVersion.versionId,
        materialKind: 'listening-v2-part',
        ieltsPartType: part.partNumber,
        includeTranscript: false,
      });
      const next: ListeningV2MaterialMetadata = stripUndefinedDeep({
        ...previous,
        ieltsPartType: part.partNumber,
        sourceFullTestTitle: draft.document.title,
        sourceSlot: part.partNumber,
        ...(sourceQuestionRange ? { sourceQuestionRange } : {}),
        updatedAt: now,
      });
      if (!currentProjection) {
        updates[LISTENING_V2_PATHS.studentProjection(previousVersion.versionId)] = stripUndefinedDeep(projection);
      }
      updates[metadataPath] = next;
      Object.assign(updates, buildMaterialSummaryUpdatePayload(
        createListeningV2PartSummary(next, projection),
        createListeningV2PartSummary(previous, currentProjection),
      ));
    }
    return { ref: { slot: part.partNumber, partMaterialId, versionId: previousVersion.versionId }, document, updates };
  }
  return buildNewDerivedPartPlan({
    draft, part, partMaterialId, document, previous, previousVersion,
    titleSource, sourceQuestionRange, masterVisibility, publishDerivedPartsPublic, now,
  });
}

async function planPopulatedParts(input: {
  draft: ListeningV2DraftRecord;
  adapter: ListeningV2RtdbAdapter;
  now: number;
  basePins: ReadonlyMap<string, string>;
  readOwnedPartMetadata: ReadPartMetadata;
  readAnyPartMetadata: ReadPartMetadata;
  numbering: ReturnType<typeof deriveListeningV2Numbers>;
  masterVisibility: ListeningV2Visibility;
  publishDerivedPartsPublic: boolean;
}) {
  const {
    draft, adapter, now, basePins, readOwnedPartMetadata, readAnyPartMetadata,
    numbering, masterVisibility, publishDerivedPartsPublic,
  } = input;
  return Promise.all(draft.document.parts
    .filter((part) => (numbering.byPartId[part.partId]?.count ?? 0) > 0)
    .map((part) => planSinglePopulatedPart({
      draft,
      part,
      adapter,
      now,
      basePins,
      readOwnedPartMetadata,
      readAnyPartMetadata,
      sourceQuestionRange: (() => {
        const range = numbering.byPartId[part.partId];
        return range && range.start !== null && range.end !== null
          ? formatQuestionRange(range.start, range.end)
          : undefined;
      })(),
      masterVisibility,
      publishDerivedPartsPublic,
    })));
}

type PlannedParts = Awaited<ReturnType<typeof planPopulatedParts>>;

async function planRemovedListeningV2Parts(
  parts: PlannedParts,
  basePins: ReadonlyMap<string, string>,
  readPartMetadata: ReadPartMetadata,
  adapter: ListeningV2RtdbAdapter,
  now: number,
) {
  const activePartIds = new Set(parts.map(({ ref }) => ref.partMaterialId));
  return Promise.all(
    [...basePins.keys()].filter((id) => !activePartIds.has(id)).map(async (id) => {
      const previous = await readPartMetadata(id);
      if (!previous || previous.sourceSlot === undefined || !previous.latestVersionId) return {};
      const projection = await getListeningV2StudentProjection(previous.latestVersionId, adapter);
      const { sourceSlot: _oldSlot, ...metadata } = previous;
      const next = { ...metadata, updatedAt: now };
      return {
        [LISTENING_V2_PATHS.materialMetadata(id)]: next,
        ...buildMaterialSummaryUpdatePayload(
          createListeningV2PartSummary(next, projection), createListeningV2PartSummary(previous, projection),
        ),
      };
    }),
  );
}

async function buildFullTestPublishPayload(
  draft: ListeningV2DraftRecord,
  existingMeta: ListeningV2MaterialMetadata | null,
  parts: PlannedParts,
  visibility: ListeningV2Visibility,
  adapter: ListeningV2RtdbAdapter,
  now: number,
) {
  const { testId, ownerId } = draft;
  const nextVersionNumber = Math.max(draft.publishedVersionNumber ?? 0, existingMeta?.latestVersionNumber ?? 0) + 1;
  const versionId = `${testId}_revision_${draft.revision}`;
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
    revision: draft.revision + 1,
    updatedAt: now,
    publishedVersionId: versionId,
    publishedVersionNumber: nextVersionNumber,
  });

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

export async function publishListeningV2FromStore(
  input: PublishListeningV2DraftInput,
  adapter: ListeningV2RtdbAdapter,
): Promise<PublishListeningV2Result> {
  const visibility = input.visibility ?? 'private';
  const [draft, existingMeta] = await Promise.all([
    getListeningV2Draft(input.testId, adapter),
    getListeningV2MaterialMetadata(input.testId, adapter),
  ]);
  if (!draft || draft.ownerId !== input.ownerId) throw new Error('Listening V2 draft is unavailable.');

  const readCommittedPublish = async (current: ListeningV2DraftRecord): Promise<PublishListeningV2Result> => {
    const versionId = current.publishedVersionId;
    if (current.revision === input.expectedRevision + 1 && versionId) {
      const [version, projection, metadata, catalogBridge] = await Promise.all([
        getListeningV2PublishedVersion(versionId, adapter),
        getListeningV2StudentProjection(versionId, adapter),
        getListeningV2MaterialMetadata(input.testId, adapter),
        adapter.read<ListeningV2CatalogBridgeRecord>(LISTENING_V2_PATHS.catalogBridge(input.testId)),
      ]);
      const isPart = metadata?.materialKind === 'listening-v2-part';
      if (version?.publishedFromRevision === input.expectedRevision && version.publishedVisibility === visibility &&
          projection && metadata?.state === 'published' && metadata.latestVersionId === versionId &&
          (isPart || catalogBridge?.listeningV2VersionId === versionId)) {
        return {
          materialKind: isPart ? 'listening-v2-part' : 'listening-v2-full-test',
          version,
          projection,
          metadata,
          ...(catalogBridge && !isPart ? { catalogBridge } : {}),
        };
      }
    }
    throw new ListeningV2RevisionConflictError(input.expectedRevision, current.revision, current);
  };
  if (draft.revision !== input.expectedRevision) return readCommittedPublish(draft);
  const recoverConcurrentPublish = async (error: unknown): Promise<PublishListeningV2Result> => {
    const current = await getListeningV2Draft(input.testId, adapter).catch(() => null);
    if (current?.ownerId === draft.ownerId && current.revision !== draft.revision) return readCommittedPublish(current);
    throw error;
  };

  const existingPublishedKind = resolvePublishedListeningV2Kind(existingMeta);
  const numbering = deriveListeningV2Numbers(draft.document);
  const populatedCount = draft.document.parts.filter((p) => (numbering.byPartId[p.partId]?.count ?? 0) > 0).length;
  const now = Date.now();

  if (existingPublishedKind === null && populatedCount === 1) {
    try {
      const { updates, result } = await publishFirstTimeStandalonePartFromStore({
        draft,
        visibility,
        adapter,
        now,
        readVersion: (versionId) => getListeningV2PublishedVersion(versionId, adapter),
      });
      await adapter.patch(updates);
      return result;
    } catch (error) {
      return recoverConcurrentPublish(error);
    }
  }

  if (existingPublishedKind === 'listening-v2-full-test' && populatedCount < 2) {
    throw new ListeningV2PublishBlockedError([{
      code: 'MASTER_MIN_PARTS_REQUIRED',
      severity: 'publish-blocker',
      message: 'Published Listening full tests require at least 2 populated Parts.',
    }]);
  }

  const validation = validateListeningV2Document(draft.document);
  const assemblyIssues = validateListeningV2CrossPartAssembly(draft.document);
  const allBlockers = [...validation.blockers, ...assemblyIssues.filter((i) => i.severity === 'publish-blocker')];
  if (allBlockers.length > 0) {
    throw new ListeningV2PublishBlockedError(allBlockers);
  }

  try {
    const { parts, basePins, readPartMetadata } = await planListeningV2PartPublishes(
      draft,
      adapter,
      now,
      visibility,
      input.publishDerivedPartsPublic === true,
    );
    const removed = await planRemovedListeningV2Parts(parts, basePins, readPartMetadata, adapter, now);
    const { updates, result } = await buildFullTestPublishPayload(draft, existingMeta, parts, visibility, adapter, now);
    // RTDB checks the draft revision as part of the atomic patch.
    await adapter.patch({ ...updates, ...Object.assign({}, ...removed) });
    return result;
  } catch (error) {
    return recoverConcurrentPublish(error);
  }
}

export async function getListeningV2PublishedVersion(
  versionId: string,
  adapter: ListeningV2RtdbAdapter,
): Promise<ListeningV2PublishedVersionRecord | null> {
  const raw = await adapter.read<ListeningV2PublishedVersionRecord>(LISTENING_V2_PATHS.version(versionId));
  if (!raw || !raw.document) return null;
  return {
    ...raw,
    document: hydrateListeningV2Document(raw.document),
  };
}

export async function getListeningV2MaterialMetadata(
  testId: string,
  adapter: ListeningV2RtdbAdapter,
): Promise<ListeningV2MaterialMetadata | null> {
  return adapter.read<ListeningV2MaterialMetadata>(LISTENING_V2_PATHS.materialMetadata(testId));
}

export async function getListeningV2StudentProjection(
  versionId: string,
  adapter: ListeningV2RtdbAdapter,
): Promise<ListeningV2StudentProjection | null> {
  const raw = await adapter.read<ListeningV2StudentProjection>(
    LISTENING_V2_PATHS.studentProjection(versionId),
  );
  if (!raw) return null;
  return hydrateListeningV2StudentProjection(raw);
}

