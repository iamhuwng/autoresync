import { LISTENING_V2_ENGINE } from '../../types/listeningV2Taxonomy';
import type {
  ListeningV2Document,
  ListeningV2PartNumber,
  ListeningV2PublishedMaterialKind,
} from '../../types/listeningV2.types';
import { deriveListeningV2Numbers } from './listeningV2Numbering.service';
import {
  buildCanonicalDerivedPartTitle,
  extractListeningV2PartPackage,
  listeningV2PartContentFingerprint,
  normalizeStandaloneListeningV2PartDocument,
  type ListeningV2PartRef,
} from './listeningV2PartPackages.service';
import { validateListeningV2VisualUrls } from './listeningV2PartAssembly.service';
import { buildListeningV2StudentProjection } from './listeningV2Projection.service';
import { validateListeningV2Document } from './listeningV2Validation.service';
import { createListeningV2PartSummary } from '../materialCatalog/listeningV2PartSummary.service';
import { buildMaterialSummaryUpdatePayload } from '../materialCatalog/materialSummaryPort.service';
import {
  LISTENING_V2_PATHS,
  ListeningV2PublishBlockedError,
  type ListeningV2DraftRecord,
  type ListeningV2MaterialMetadata,
  type ListeningV2PartRefSummary,
  type ListeningV2PublishedVersionRecord,
  type ListeningV2PublishSummaryItem,
  type ListeningV2RtdbAdapter,
  type ListeningV2VersionIndexEntry,
  type ListeningV2Visibility,
  type PublishListeningV2Result,
} from './listeningV2Publish.types';

export function stripUndefinedDeep<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Monotonically tracks every versionId that has ever been public on this material.
 * Preserves prior public evidence whenever a currently-public latestVersionId is superseded,
 * made private, or archived.
 */
export function mergeEverPublicVersionIds(
  previousMeta: Pick<ListeningV2MaterialMetadata, 'visibility' | 'latestVersionId' | 'everPublicVersionIds'> | null | undefined,
  nextVersionId?: string,
  nextVisibility?: ListeningV2Visibility,
): Readonly<Record<string, true>> | undefined {
  const next: Record<string, true> = { ...(previousMeta?.everPublicVersionIds ?? {}) };
  if (previousMeta?.visibility === 'public' && previousMeta.latestVersionId) {
    next[previousMeta.latestVersionId] = true;
  }
  if (nextVisibility === 'public' && nextVersionId) {
    next[nextVersionId] = true;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/** Pre-M4 published Masters may omit `materialKind`; treat them as `'listening-v2-full-test'`. */
export function resolvePublishedListeningV2Kind(
  metadata: ListeningV2MaterialMetadata | null | undefined,
): ListeningV2PublishedMaterialKind | null {
  if (!metadata || metadata.state === 'draft') return null;
  return metadata.materialKind === 'listening-v2-part'
    ? 'listening-v2-part'
    : 'listening-v2-full-test';
}

export function buildPartRefSummary(
  refs: readonly ListeningV2PartRef[],
): ListeningV2PartRefSummary {
  const summary: Partial<Record<'1' | '2' | '3' | '4', { partMaterialId: string; versionId: string }>> = {};
  for (const ref of refs) {
    const slotKey = String(ref.slot) as '1' | '2' | '3' | '4';
    summary[slotKey] = { partMaterialId: ref.partMaterialId, versionId: ref.versionId };
  }
  return summary;
}

export function countPopulatedListeningV2Parts(doc: ListeningV2Document): number {
  const numbering = deriveListeningV2Numbers(doc);
  return doc.parts.filter((part) => (numbering.byPartId[part.partId]?.count ?? 0) > 0).length;
}

export interface ListeningV2PublishPreview {
  readonly materialKind: ListeningV2PublishedMaterialKind;
  readonly items: readonly ListeningV2PublishSummaryItem[];
  readonly newPartCount: number;
  readonly reusedPartCount: number;
  readonly revisedPartCount: number;
  readonly hasSlotGaps: boolean;
}

export function previewListeningV2PublishPlan(input: {
  readonly doc: ListeningV2Document;
  readonly isPublishedMaster: boolean;
  readonly isStandalonePart: boolean;
  readonly existingPartRefs?: readonly ListeningV2PartRef[];
}): ListeningV2PublishPreview {
  const { doc, isPublishedMaster, isStandalonePart, existingPartRefs } = input;
  const numbering = deriveListeningV2Numbers(doc);
  const populated = doc.parts.filter((p) => (numbering.byPartId[p.partId]?.count ?? 0) > 0);
  const targetKind: ListeningV2PublishedMaterialKind =
    isStandalonePart || (!isPublishedMaster && populated.length === 1)
      ? 'listening-v2-part'
      : 'listening-v2-full-test';

  if (targetKind === 'listening-v2-part') {
    const sole = populated[0] ?? doc.parts[0];
    return {
      materialKind: targetKind,
      items: [{
        slot: sole.partNumber,
        action: isStandalonePart ? 'revised' : 'new',
        canonicalTitle: doc.title.trim() || 'Untitled Listening Part',
      }],
      newPartCount: isStandalonePart ? 0 : 1,
      reusedPartCount: 0,
      revisedPartCount: isStandalonePart ? 1 : 0,
      hasSlotGaps: false,
    };
  }

  const refBySlot = new Map(existingPartRefs?.map((r) => [r.slot, r]));
  const items: ListeningV2PublishSummaryItem[] = populated.map((part) => {
    const existingRef = refBySlot.get(part.partNumber);
    const isReused = Boolean(part.libraryPin);
    const action: ListeningV2PublishSummaryItem['action'] = isReused
      ? 'reused'
      : existingRef
        ? 'revised'
        : 'new';
    return {
      slot: part.partNumber,
      action,
      canonicalTitle: buildCanonicalDerivedPartTitle(doc.title, part.partNumber, part.title),
    };
  });
  const slotNumbers = populated.map((part) => part.partNumber);
  const hasSlotGaps = slotNumbers.some((slot, idx) => slot !== idx + 1);
  return {
    materialKind: targetKind,
    items,
    newPartCount: items.filter((i) => i.action === 'new').length,
    reusedPartCount: items.filter((i) => i.action === 'reused').length,
    revisedPartCount: items.filter((i) => i.action === 'revised').length,
    hasSlotGaps,
  };
}

export async function publishFirstTimeStandalonePartFromStore(input: {
  readonly draft: ListeningV2DraftRecord;
  readonly visibility: ListeningV2Visibility;
  readonly adapter: ListeningV2RtdbAdapter;
  readonly now: number;
  readonly readVersion: (versionId: string) => Promise<ListeningV2PublishedVersionRecord | null>;
}): Promise<{ updates: Record<string, unknown>; result: PublishListeningV2Result }> {
  const { draft, visibility, adapter, now, readVersion } = input;
  const { testId, ownerId } = draft;
  const numbering = deriveListeningV2Numbers(draft.document);
  const solePart = draft.document.parts.find((p) => (numbering.byPartId[p.partId]?.count ?? 0) > 0);
  if (!solePart) {
    throw new ListeningV2PublishBlockedError([{
      code: 'no-questions',
      severity: 'publish-blocker',
      message: 'Add at least one question before publishing.',
    }]);
  }

  if (solePart.libraryPin) {
    const [pinnedMeta, pinnedVersion] = await Promise.all([
      adapter.read<ListeningV2MaterialMetadata>(LISTENING_V2_PATHS.materialMetadata(solePart.libraryPin.partMaterialId)),
      readVersion(solePart.libraryPin.versionId),
    ]);
    if (pinnedMeta?.materialKind === 'listening-v2-part' && pinnedVersion) {
      const candidate = extractListeningV2PartPackage(draft.document, solePart, testId);
      if (listeningV2PartContentFingerprint(pinnedVersion.document) === listeningV2PartContentFingerprint(candidate)) {
        throw new ListeningV2PublishBlockedError([{
          code: 'STANDALONE_LIBRARY_DUPLICATE',
          severity: 'publish-blocker',
          partNumber: solePart.partNumber,
          message: `This slot is an unchanged copy of "${pinnedMeta.title}". Open the existing Part or edit it before publishing.`,
        }]);
      }
    }
  }

  const normalizedDoc = normalizeStandaloneListeningV2PartDocument(draft.document, testId, { isFirstPublish: true });
  const validation = validateListeningV2Document(normalizedDoc, { isStandalonePart: true });
  const visualBlockers = validateListeningV2VisualUrls(normalizedDoc);
  const allBlockers = [...validation.blockers, ...visualBlockers];
  if (allBlockers.length > 0) throw new ListeningV2PublishBlockedError(allBlockers);

  const ieltsPartType: ListeningV2PartNumber = normalizedDoc.ieltsPartType ?? solePart.partNumber;
  const versionId = `${testId}_revision_${draft.revision}`;
  const version: ListeningV2PublishedVersionRecord = stripUndefinedDeep({
    versionId,
    versionNumber: 1,
    testId,
    ownerId,
    publishedAt: now,
    materialKind: 'listening-v2-part',
    publishedFromRevision: draft.revision,
    publishedVisibility: visibility,
    document: normalizedDoc,
  });
  const versionIndexEntry: ListeningV2VersionIndexEntry = stripUndefinedDeep({
    versionId,
    versionNumber: 1,
    testId,
    ownerId,
    publishedAt: now,
  });
  const projection = stripUndefinedDeep(
    buildListeningV2StudentProjection(normalizedDoc, {
      testId,
      versionId,
      materialKind: 'listening-v2-part',
      ieltsPartType,
      includeTranscript: false,
    }),
  );
  const everPublicVersionIds = mergeEverPublicVersionIds(null, versionId, visibility);
  const metadata: ListeningV2MaterialMetadata = stripUndefinedDeep({
    engine: LISTENING_V2_ENGINE,
    materialKind: 'listening-v2-part',
    ieltsPartType,
    titleSource: 'custom',
    testId,
    ownerId,
    title: normalizedDoc.title,
    description: normalizedDoc.description,
    difficulty: normalizedDoc.difficulty,
    tags: normalizedDoc.tags,
    visibility,
    state: 'published',
    latestVersionId: versionId,
    latestVersionNumber: 1,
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
    publishedVersionNumber: 1,
    updatedAt: now,
  });
  const summary = createListeningV2PartSummary(metadata, projection);
  const updates = stripUndefinedDeep({
    [LISTENING_V2_PATHS.version(versionId)]: version,
    [LISTENING_V2_PATHS.versionIndexEntry(testId, versionId)]: versionIndexEntry,
    [LISTENING_V2_PATHS.studentProjection(versionId)]: projection,
    [LISTENING_V2_PATHS.materialMetadata(testId)]: metadata,
    [LISTENING_V2_PATHS.draft(testId)]: updatedDraft,
    ...buildMaterialSummaryUpdatePayload(summary, null),
  });
  return { updates, result: { materialKind: 'listening-v2-part', version, projection, metadata } };
}
