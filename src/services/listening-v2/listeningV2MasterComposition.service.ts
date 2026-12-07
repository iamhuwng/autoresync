import { get, limitToLast, orderByChild, query, ref } from 'firebase/database';
import { database } from '../firebase';
import type { ListeningV2Document, ListeningV2Part, ListeningV2PartNumber } from '../../types/listeningV2.types';
import { createBlankListeningV2Document } from '../../components/listening-v2/studio/listeningV2StudioFactories';
import {
  listMaterialSummaryPage,
  type MaterialSummary,
} from '../materialCatalog/materialSummaryPort.service';
import { deriveListeningV2Numbers } from './listeningV2Numbering.service';
import {
  clearListeningV2PartSlot,
  insertLibraryPartIntoSlot,
} from './listeningV2PartAssembly.service';
import {
  extractListeningV2PartPackage,
  listeningV2PartContentFingerprint,
  type ListeningV2PartRef,
} from './listeningV2PartPackages.service';
import {
  getListeningV2Draft,
  getListeningV2MaterialMetadata,
  getListeningV2PublishedVersion,
  publishListeningV2Draft,
  resyncListeningV2MasterDraft,
  saveListeningV2Draft,
  type ListeningV2DraftRecord,
  type ListeningV2MaterialMetadata,
  type ListeningV2PublishedVersionRecord,
  type ListeningV2Visibility,
  type PublishListeningV2Result,
} from './listeningV2Repository.service';
import {
  diagnoseListeningV2PartReference,
  type ListeningV2SlotDiagnostic,
  type SlotDiagnosticsReaders,
} from './listeningV2SlotDiagnostics.service';

export interface ListeningV2MasterPartRef {
  readonly slot: ListeningV2PartNumber;
  readonly partMaterialId: string;
  readonly versionId: string;
  readonly versionNumber?: number;
  readonly title: string;
  readonly ownerId?: string;
  readonly visibility?: 'private' | 'public';
  readonly archivedFromVisibility?: ListeningV2Visibility;
  readonly state?: string;
  readonly ieltsPartType?: ListeningV2PartNumber;
  readonly questionCount: number;
  readonly hasAudio: boolean;
  readonly latestVersionId?: string;
  readonly latestVersionNumber?: number;
  readonly diagnostic?: ListeningV2SlotDiagnostic | null;
}

export interface ListeningV2MasterCompositionRecord {
  readonly masterId: string;
  readonly mode: 'published' | 'draft';
  readonly ownerId: string;
  readonly title: string;
  readonly durationMinutes: number;
  readonly visibility: ListeningV2Visibility;
  readonly publishedVersionId?: string;
  readonly publishedVersionNumber?: number;
  readonly draftRevision?: number;
  readonly savedDraft?: ListeningV2DraftRecord;
  readonly draftStatus?: 'ready' | 'diverged' | 'missing' | 'conflict';
  readonly publishedParts?: readonly ListeningV2MasterPartRef[];
  readonly publishedDocument?: ListeningV2Document;
  readonly draftBasePartRefs?: readonly ListeningV2PartRef[];
  readonly baseDocument: ListeningV2Document | null;
  readonly basePartRefs?: readonly ListeningV2PartRef[];
  readonly parts: readonly ListeningV2MasterPartRef[];
  readonly compositionLoadState: 'loading' | 'ready' | 'missing-composition' | 'load-failed';
  readonly compositionLoadError?: string;
}

export interface SelectableListeningV2Part {
  readonly partMaterialId: string;
  readonly versionId: string;
  readonly versionNumber?: number;
  readonly title: string;
  readonly ownerId: string;
  readonly visibility: ListeningV2Visibility;
  readonly ieltsPartType?: ListeningV2PartNumber;
  readonly sourceOrderDisplay?: string;
  readonly questionCount: number;
  readonly durationMinutes?: number;
}

export interface MasterCompositionReaders {
  readonly readMetadata?: (id: string) => Promise<ListeningV2MaterialMetadata | null>;
  readonly readDraft?: (id: string) => Promise<ListeningV2DraftRecord | null>;
  readonly readPublishedVersion?: (versionId: string) => Promise<ListeningV2PublishedVersionRecord | null>;
  readonly diagnosticsReaders?: SlotDiagnosticsReaders;
}

function parseVersionNumberFromId(versionId: string | undefined): number | undefined {
  if (!versionId) return undefined;
  const match = /_v(\d+)$/u.exec(versionId.trim());
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parsePartNumberDisplay(sourceOrderDisplay: string | undefined): ListeningV2PartNumber | undefined {
  const match = /^Part\s+([1-4])$/iu.exec(sourceOrderDisplay?.trim() ?? '');
  return match ? (Number(match[1]) as ListeningV2PartNumber) : undefined;
}

function partHasAudio(part: ListeningV2Part | undefined): boolean {
  if (!part?.audio) return false;
  return Boolean(
    part.audio.assetId?.trim() ||
    part.audio.externalAudio?.assetId?.trim() ||
    part.audio.audioUrl?.trim() || part.audio.streamUrl?.trim(),
  );
}

function getVersionRefs(version: ListeningV2PublishedVersionRecord | null): readonly ListeningV2PartRef[] {
  return version ? [...(version.partRefs ?? buildWorkingPartRefs(version.document, null))].sort((a, b) => a.slot - b.slot) : [];
}

function buildWorkingPartRefs(
  document: ListeningV2Document,
  base: ListeningV2PublishedVersionRecord | null,
): readonly ListeningV2PartRef[] {
  return document.parts.filter((part) => part.taskGroupIds.length > 0 || part.libraryPin).map((part) => {
    const slot = part.partNumber;
    if (part.libraryPin) return { slot, partMaterialId: part.libraryPin.partMaterialId, versionId: part.libraryPin.versionId };
    const ref = base?.partRefs?.find((entry) => entry.slot === slot);
    const publishedPart = base?.document.parts.find((entry) => entry.partNumber === slot);
    if (base && ref && publishedPart && listeningV2PartContentFingerprint(
      extractListeningV2PartPackage(document, part, ref.partMaterialId),
    ) === listeningV2PartContentFingerprint(
      extractListeningV2PartPackage(base.document, publishedPart, ref.partMaterialId),
    )) {
      return ref;
    }
    return { slot, partMaterialId: part.partId, versionId: '' };
  });
}

function diagnoseMasterPart(
  partRef: ListeningV2PartRef, part: ListeningV2Part | undefined, ownerId: string,
  retainedRefs: readonly ListeningV2PartRef[], readers?: SlotDiagnosticsReaders,
): Promise<ListeningV2SlotDiagnostic | null> {
  const externalAssetId = part?.audio?.externalAudio?.assetId;
  return diagnoseListeningV2PartReference({
    slot: partRef.slot,
    partMaterialId: partRef.partMaterialId,
    pinnedVersionId: partRef.versionId,
    partAudioAssetId: externalAssetId ?? part?.audio?.assetId,
    isExternalB2: Boolean(externalAssetId),
    retainedByMaster: retainedRefs.some((ref) => ref.partMaterialId === partRef.partMaterialId && ref.versionId === partRef.versionId),
    ownerId,
    readers,
  });
}

async function hydratePartRefsWithMetadata(input: {
  readonly refs: readonly ListeningV2PartRef[];
  readonly document: ListeningV2Document;
  readonly ownerId: string;
  readonly readMetadata: (id: string) => Promise<ListeningV2MaterialMetadata | null>;
  readonly diagnosticsReaders?: SlotDiagnosticsReaders;
  readonly retainedRefs?: readonly ListeningV2PartRef[];
}): Promise<readonly ListeningV2MasterPartRef[]> {
  const { refs, document, ownerId, readMetadata, diagnosticsReaders, retainedRefs = [] } = input;
  const numbering = deriveListeningV2Numbers(document);

  return Promise.all(refs.map(async (entry) => {
    const slotPart = document.parts.find((p) => p.partNumber === entry.slot);
    const [meta, diagnostic] = entry.versionId ? await Promise.all([
      readMetadata(entry.partMaterialId).catch(() => null),
      diagnoseMasterPart(entry, slotPart, ownerId, retainedRefs, diagnosticsReaders),
    ]) : [null, {
      ...entry, pinnedVersionId: '', state: 'missing-version' as const, title: slotPart?.title ?? 'Unlinked Part',
      isOwned: false, playable: false, message: 'This draft slot has no matching library version. Replace or remove it.',
    }];
    const partNumbering = slotPart ? numbering.byPartId[slotPart.partId] : undefined;
    const versionNumber =
      slotPart?.libraryPin?.versionNumber ??
      (meta?.latestVersionId === entry.versionId ? meta.latestVersionNumber : undefined) ??
      parseVersionNumberFromId(entry.versionId);

    return {
      slot: entry.slot,
      partMaterialId: entry.partMaterialId,
      versionId: entry.versionId,
      ...(versionNumber !== undefined ? { versionNumber } : {}),
      title: meta?.title || slotPart?.title?.trim() || diagnostic?.title || `Listening Part ${entry.slot}`,
      ...(meta?.ownerId ? { ownerId: meta.ownerId } : {}),
      ...(meta?.visibility ? { visibility: meta.visibility } : {}),
      ...(meta?.archivedFromVisibility ? { archivedFromVisibility: meta.archivedFromVisibility } : {}),
      ...(meta?.state ? { state: meta.state } : {}),
      ieltsPartType: meta?.ieltsPartType ?? entry.slot,
      questionCount: partNumbering?.count ?? meta?.totalQuestions ?? 0,
      hasAudio: partHasAudio(slotPart),
      ...(meta?.latestVersionId ? { latestVersionId: meta.latestVersionId } : {}),
      ...(meta?.latestVersionNumber !== undefined ? { latestVersionNumber: meta.latestVersionNumber } : {}),
      diagnostic,
    };
  }));
}

export async function loadListeningV2MasterComposition(input: {
  readonly masterId: string;
  readonly ownerId: string;
  readonly modeHint?: 'published' | 'draft';
  readonly readers?: MasterCompositionReaders;
}): Promise<ListeningV2MasterCompositionRecord> {
  const { masterId, ownerId, modeHint } = input;
  const readMetadata = input.readers?.readMetadata ?? getListeningV2MaterialMetadata;
  const readDraft = input.readers?.readDraft ?? getListeningV2Draft;
  const readPublishedVersion = input.readers?.readPublishedVersion ?? getListeningV2PublishedVersion;

  let mode = modeHint ?? 'draft';
  const empty = {
    masterId, ownerId, title: 'Untitled Listening Test', durationMinutes: 30,
    visibility: 'private' as const, baseDocument: null, parts: [],
  };
  try {
    const [meta, draft] = await Promise.all([readMetadata(masterId), readDraft(masterId)]);
    if ((meta && (meta.ownerId !== ownerId || meta.state === 'archived' || meta.materialKind === 'listening-v2-part')) ||
        (draft && draft.ownerId !== ownerId)) {
      throw new Error('This Listening V2 Master is unavailable for editing.');
    }
    const latestId = meta?.latestVersionId ?? draft?.publishedVersionId;
    mode = latestId || meta?.state === 'published' ? 'published' : mode;
    const published = latestId ? await readPublishedVersion(latestId) : null;
    if ((mode === 'published' && !published) || (!draft && !published)) {
      return {
        ...empty, mode, compositionLoadState: 'missing-composition',
        compositionLoadError: mode === 'published'
          ? 'Published Master version snapshot could not be loaded.'
          : 'Master draft could not be found.',
      };
    }

    const diverged = Boolean(published && draft &&
      (draft.publishedVersionId !== published.versionId || draft.publishedVersionNumber !== published.versionNumber));
    const draftBase = diverged && draft?.publishedVersionId
      ? await readPublishedVersion(draft.publishedVersionId)
      : published;
    const publishedRefs = getVersionRefs(published);
    const document = draft?.document ?? published!.document;
    const justPublished = !diverged && published?.publishedFromRevision !== undefined &&
      draft?.revision === published.publishedFromRevision + 1;
    const usePublishedSlots = !draft || justPublished;
    const refs = usePublishedSlots ? publishedRefs : buildWorkingPartRefs(document, draftBase);
    const partsDocument = usePublishedSlots ? published!.document : document;
    const hydrate = (partRefs: readonly ListeningV2PartRef[], source: ListeningV2Document) => hydratePartRefsWithMetadata({
      refs: partRefs, document: source, readMetadata, ownerId,
      diagnosticsReaders: input.readers?.diagnosticsReaders, retainedRefs: publishedRefs,
    });
    const [parts, publishedParts] = await Promise.all([
      hydrate(refs, partsDocument),
      published ? hydrate(publishedRefs, published.document) : Promise.resolve([]),
    ]);

    return {
      masterId, mode, ownerId,
      title: document.title,
      durationMinutes: document.durationMinutes,
      visibility: draft?.pendingVisibility ?? meta?.visibility ?? published?.publishedVisibility ?? 'private',
      publishedVersionId: published?.versionId,
      publishedVersionNumber: published?.versionNumber,
      publishedParts,
      publishedDocument: published?.document,
      draftBasePartRefs: getVersionRefs(draftBase),
      draftRevision: draft?.revision,
      savedDraft: draft ?? undefined,
      draftStatus: diverged ? 'diverged' : draft ? 'ready' : 'missing',
      baseDocument: partsDocument,
      basePartRefs: refs,
      parts,
      compositionLoadState: 'ready',
    };
  } catch (error) {
    return {
      ...empty, mode, compositionLoadState: 'load-failed',
      compositionLoadError: error instanceof Error ? error.message : 'Failed to load Listening V2 Master composition.',
    };
  }
}

function findReusableSliceInBaseDocument(
  baseDocument: ListeningV2Document | null,
  basePartRefs: readonly ListeningV2PartRef[] | undefined,
  partRef: ListeningV2MasterPartRef,
): ListeningV2Part | null {
  if (!baseDocument) return null;

  const byPin = baseDocument.parts.find(
    (part) =>
      part.libraryPin?.partMaterialId === partRef.partMaterialId &&
      part.libraryPin?.versionId === partRef.versionId &&
      part.taskGroupIds.length > 0,
  );
  if (byPin) return byPin;

  const refMatch = basePartRefs?.find(
    (entry) => entry.partMaterialId === partRef.partMaterialId && entry.versionId === partRef.versionId,
  );
  if (refMatch) {
    const slotPart = baseDocument.parts.find(
      (part) => part.partNumber === refMatch.slot && part.taskGroupIds.length > 0,
    );
    if (slotPart) return slotPart;
  }

  return null;
}

export async function refreshListeningV2MasterPart(
  master: ListeningV2MasterCompositionRecord,
  partRef: ListeningV2MasterPartRef,
  requireVersion = false,
): Promise<ListeningV2MasterPartRef> {
  if (!partRef.versionId) return partRef;
  const [version, meta] = await Promise.all([
    getListeningV2PublishedVersion(partRef.versionId).catch(() => null),
    getListeningV2MaterialMetadata(partRef.partMaterialId).catch(() => null),
  ]);
  if (requireVersion && (!version || version.testId !== partRef.partMaterialId || version.materialKind !== 'listening-v2-part')) {
    throw new Error(`Could not load the selected version of "${partRef.title}". Refresh the Part list and try again.`);
  }
  const retainedRefs = master.publishedParts ?? [];
  const part = version?.document.parts[0]
    ?? findReusableSliceInBaseDocument(master.baseDocument, master.basePartRefs, partRef)
    ?? findReusableSliceInBaseDocument(master.publishedDocument ?? null, retainedRefs, partRef)
    ?? undefined;
  const diagnostic = await diagnoseMasterPart(partRef, part, master.ownerId, retainedRefs);
  return {
    ...partRef,
    title: meta?.title ?? partRef.title,
    ownerId: meta?.ownerId,
    visibility: meta?.visibility,
    archivedFromVisibility: meta?.archivedFromVisibility,
    state: meta?.state,
    versionNumber: version?.versionNumber ?? partRef.versionNumber,
    latestVersionId: meta?.latestVersionId,
    latestVersionNumber: meta?.latestVersionNumber,
    ieltsPartType: version?.document.ieltsPartType ?? meta?.ieltsPartType ?? partRef.ieltsPartType,
    questionCount: version ? deriveListeningV2Numbers(version.document).totalQuestions : partRef.questionCount,
    hasAudio: part ? partHasAudio(part) : partRef.hasAudio,
    diagnostic,
  };
}

export function validateListeningV2MasterFields(title: string, durationMinutes: number, partCount: number) {
  return {
    title: title.trim() ? '' : 'Enter a Master title.',
    duration: Number.isInteger(durationMinutes) && durationMinutes >= 5 && durationMinutes <= 180
      ? '' : 'Enter a whole number from 5 to 180 minutes.',
    parts: partCount >= 2 && partCount <= 4 ? '' : 'A Listening V2 Master Test requires 2 to 4 Listening Parts.',
  };
}

export function canCloneMasterPart(part: ListeningV2MasterPartRef, ownerId: string): boolean {
  return Boolean(part.ownerId && part.ownerId !== ownerId && part.state === 'published' &&
    part.visibility === 'public' && part.latestVersionId === part.versionId);
}

export async function rebuildListeningV2MasterDocument(input: {
  readonly baseDocument: ListeningV2Document | null;
  readonly basePartRefs?: readonly ListeningV2PartRef[];
  readonly publishedDocument?: ListeningV2Document;
  readonly publishedPartRefs?: readonly ListeningV2PartRef[];
  readonly title: string;
  readonly durationMinutes: number;
  readonly parts: readonly ListeningV2MasterPartRef[];
  readonly readPartVersion?: (versionId: string) => Promise<ListeningV2PublishedVersionRecord | null>;
}): Promise<ListeningV2Document> {
  const { baseDocument, basePartRefs, title, durationMinutes, parts } = input;
  const readPartVersion = input.readPartVersion ?? getListeningV2PublishedVersion;

  const validation = validateListeningV2MasterFields(title, durationMinutes, parts.length);
  const error = validation.title || validation.duration || validation.parts;
  if (error) throw new Error(error);
  if (new Set(parts.map((part) => part.partMaterialId)).size !== parts.length) {
    throw new Error('Each Master slot needs a different Listening Part.');
  }
  const trimmedTitle = title.trim();
  const blank = createBlankListeningV2Document(trimmedTitle);
  let nextDoc: ListeningV2Document = {
    ...blank,
    ...(baseDocument?.documentId ? { documentId: baseDocument.documentId } : {}),
    description: baseDocument?.description ?? blank.description,
    difficulty: baseDocument?.difficulty ?? blank.difficulty,
    tags: baseDocument?.tags ? [...baseDocument.tags] : blank.tags,
    ...(baseDocument?.targetBand !== undefined ? { targetBand: baseDocument.targetBand } : {}),
    durationMinutes,
  };

  for (let index = 0; index < parts.length; index += 1) {
    const partRef = parts[index]!;
    const slot = (index + 1) as ListeningV2PartNumber;
    const record = partRef.versionId ? await readPartVersion(partRef.versionId).catch(() => null) : null;
    const versionRecord = record?.testId === partRef.partMaterialId ? record : null;

    let partPackageDoc: ListeningV2Document | null = versionRecord?.document ?? null;
    if (!partPackageDoc) {
      const publishedDoc = input.publishedDocument ?? null;
      const carriedPart = findReusableSliceInBaseDocument(baseDocument, basePartRefs, partRef);
      const publishedPart = findReusableSliceInBaseDocument(publishedDoc, input.publishedPartRefs, partRef);
      const source = carriedPart ? baseDocument : publishedDoc;
      const slice = carriedPart ?? publishedPart;
      if (partRef.versionId && slice && source) {
        partPackageDoc = extractListeningV2PartPackage(source, slice, partRef.partMaterialId, {
          ...(partRef.ieltsPartType ? { ieltsPartType: partRef.ieltsPartType } : {}),
        });
      }
    }

    if (!partPackageDoc) {
      throw new Error(`Could not load Listening Part "${partRef.title}" (${partRef.versionId}).`);
    }

    const versionNumber = versionRecord?.versionNumber ?? partRef.versionNumber ?? parseVersionNumberFromId(partRef.versionId) ?? 1;
    nextDoc = insertLibraryPartIntoSlot(nextDoc, slot, partPackageDoc, {
      partMaterialId: partRef.partMaterialId,
      versionId: partRef.versionId,
      versionNumber,
    });
  }

  for (let slot = parts.length + 1; slot <= 4; slot += 1) {
    nextDoc = clearListeningV2PartSlot(nextDoc, slot as ListeningV2PartNumber);
  }

  return nextDoc;
}

interface MasterDraftChanges {
  readonly masterId: string;
  readonly ownerId: string;
  readonly expectedRevision?: number;
  readonly baseDocument: ListeningV2Document | null;
  readonly basePartRefs?: readonly ListeningV2PartRef[];
  readonly publishedDocument?: ListeningV2Document;
  readonly publishedPartRefs?: readonly ListeningV2PartRef[];
  readonly visibility?: ListeningV2Visibility;
  readonly title: string;
  readonly durationMinutes: number;
  readonly parts: readonly ListeningV2MasterPartRef[];
  readonly readPartVersion?: (versionId: string) => Promise<ListeningV2PublishedVersionRecord | null>;
  readonly readDraft?: (id: string) => Promise<ListeningV2DraftRecord | null>;
  readonly saveDraft?: typeof saveListeningV2Draft;
}

export async function saveListeningV2MasterCompositionDraft(input: MasterDraftChanges): Promise<{
  readonly draft: ListeningV2DraftRecord; readonly document: ListeningV2Document;
}> {
  const document = await rebuildListeningV2MasterDocument(input);

  let expectedRevision = input.expectedRevision;
  if (expectedRevision === undefined) {
    const readDraftFn = input.readDraft ?? getListeningV2Draft;
    const currentDraft = await readDraftFn(input.masterId);
    if (!currentDraft) {
      throw new Error('Listening V2 Master draft is unavailable.');
    }
    expectedRevision = currentDraft.revision;
  }

  const saveDraftFn = input.saveDraft ?? saveListeningV2Draft;
  const draft = await saveDraftFn({
    testId: input.masterId,
    ownerId: input.ownerId,
    expectedRevision,
    document,
    compositionMode: 'collection',
    pendingVisibility: input.visibility,
  });

  return { draft, document };
}

export async function publishListeningV2MasterComposition(input: MasterDraftChanges & {
  readonly visibility: ListeningV2Visibility;
  readonly committedDraft?: ListeningV2DraftRecord;
  readonly onDraftSaved?: (saved: ListeningV2DraftRecord) => void;
  readonly publishDraft?: typeof publishListeningV2Draft;
}): Promise<{
  readonly draft: ListeningV2DraftRecord;
  readonly document: ListeningV2Document;
  readonly result: PublishListeningV2Result;
}> {
  const validation = validateListeningV2MasterFields(input.title, input.durationMinutes, input.parts.length);
  const error = validation.title || validation.duration || validation.parts;
  if (error) throw new Error(error);
  const draft = input.committedDraft ?? (await saveListeningV2MasterCompositionDraft(input)).draft;
  input.onDraftSaved?.(draft);

  const publishDraftFn = input.publishDraft ?? publishListeningV2Draft;
  const result = await publishDraftFn({
    testId: input.masterId,
    ownerId: input.ownerId,
    expectedRevision: draft.revision,
    visibility: input.visibility,
    publishDerivedPartsPublic: false,
  });

  return { draft, document: draft.document, result };
}

export async function rebaseListeningV2MasterComposition(
  master: ListeningV2MasterCompositionRecord, input: MasterDraftChanges,
) {
  if (!master.publishedVersionId || !master.publishedVersionNumber) {
    throw new Error('The latest published Master version is unavailable.');
  }
  const parts = input.parts.map((part) => {
    const previous = master.draftBasePartRefs?.find((ref) => ref.partMaterialId === part.partMaterialId);
    const latest = master.publishedParts?.find((ref) => ref.partMaterialId === part.partMaterialId);
    return previous?.versionId === part.versionId && latest ? { ...latest, slot: part.slot } : part;
  });
  const document = await rebuildListeningV2MasterDocument({ ...input, parts });
  const draft = await resyncListeningV2MasterDraft({
    masterId: master.masterId,
    ownerId: input.ownerId,
    expectedRevision: master.draftRevision,
    nextDraft: {
      testId: master.masterId, ownerId: input.ownerId, updatedAt: 0, revision: 0, document,
      compositionMode: 'collection', pendingVisibility: input.visibility,
      publishedVersionId: master.publishedVersionId, publishedVersionNumber: master.publishedVersionNumber,
    },
  });
  return { draft, parts };
}

function toSelectablePart(summary: MaterialSummary): SelectableListeningV2Part | null {
  if (
    summary.lifecycleState !== 'active' ||
    summary.materialKind !== 'listening-v2-part' ||
    !summary.sourceSnapshotVersionId
  ) {
    return null;
  }
  const ieltsPartType = parsePartNumberDisplay(summary.sourceOrderDisplay);
  return {
    partMaterialId: summary.materialId,
    versionId: summary.sourceSnapshotVersionId,
    versionNumber: parseVersionNumberFromId(summary.sourceSnapshotVersionId),
    title: summary.title,
    ownerId: summary.ownerId,
    visibility: summary.visibility,
    ...(ieltsPartType ? { ieltsPartType } : {}),
    ...(summary.sourceOrderDisplay ? { sourceOrderDisplay: summary.sourceOrderDisplay } : {}),
    questionCount: summary.questionCount ?? 0,
    ...(summary.durationMinutes !== undefined ? { durationMinutes: summary.durationMinutes } : {}),
  };
}

export async function listSelectableListeningV2Parts(input: {
  readonly ownerId: string;
  readonly limit?: number;
  readonly readSummaryPage?: (path: string, limit: number) => Promise<unknown>;
}): Promise<readonly SelectableListeningV2Part[]> {
  const { ownerId } = input;
  const limit = Math.min(100, Math.max(1, Math.round(input.limit ?? 100)));
  const readPage = input.readSummaryPage ?? (async (path: string, pageLimit: number) => {
    const snap = await get(query(ref(database, path), orderByChild('updatedAt'), limitToLast(pageLimit)));
    return snap.val();
  });

  const [ownedPage, publicPage] = await Promise.all([
    ownerId
      ? listMaterialSummaryPage(
          { scope: 'owned', ownerId, surfaceFamily: 'listening-part', materialKind: 'listening-v2-part' },
          { readPage },
          { limit },
        ).catch(() => ({ rows: [] as MaterialSummary[] }))
      : Promise.resolve({ rows: [] as MaterialSummary[] }),
    listMaterialSummaryPage(
      { scope: 'public', surfaceFamily: 'listening-part', materialKind: 'listening-v2-part' },
      { readPage },
      { limit },
    ).catch(() => ({ rows: [] as MaterialSummary[] })),
  ]);

  const deduped = new Map<string, SelectableListeningV2Part>();
  for (const row of [...ownedPage.rows, ...publicPage.rows]) {
    const selectable = toSelectablePart(row);
    if (!selectable) continue;
    if (!deduped.has(selectable.partMaterialId)) {
      deduped.set(selectable.partMaterialId, selectable);
    }
  }

  return [...deduped.values()];
}
