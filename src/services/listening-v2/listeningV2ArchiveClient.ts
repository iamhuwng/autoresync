import { getAuth } from 'firebase/auth';
import { equalTo, get, orderByChild, query, ref } from 'firebase/database';
import { database } from '../firebase';
import {
  createListeningV2Draft,
  getListeningV2MaterialMetadata,
  getListeningV2PublishedVersion,
  type ListeningV2MaterialMetadata,
} from './listeningV2Repository.service';
import { LISTENING_V2_PATHS } from './listeningV2Publish.types';
import { LISTENING_V2_CLIENT_VERSION } from './listeningV2CoursePlacement.service';
import { createBlankListeningV2Document } from '../../components/listening-v2/studio/listeningV2StudioFactories';
import { insertLibraryPartIntoSlot } from './listeningV2PartAssembly.service';
import type {
  ListeningV2PartNumber,
} from '../../types/listeningV2.types';
import type { MaterialSummary } from '../materialCatalog/materialSummaryPort.service';

export interface ArchivedListeningPartRow {
  readonly materialId: string;
  readonly ownerId: string;
  readonly title: string;
  readonly visibility: 'private' | 'public';
  readonly archivedFromVisibility?: 'private' | 'public';
  readonly archivedAt: string;
  readonly archivedBy: string;
  readonly currentVersionId: string;
  readonly questionCount: number;
  readonly sourceFullTestId?: string;
  readonly sourceFullTestTitle?: string;
  readonly sourceOrderDisplay?: string;
  readonly ieltsPartType?: ListeningV2PartNumber;
  readonly sourceQuestionRange?: string;
}

export interface ListeningPartWhereUsedSummary {
  readonly masters: readonly { readonly id: string; readonly title: string }[];
  readonly books: readonly { readonly id: string; readonly title: string }[];
  readonly courses: readonly { readonly id: string; readonly title: string }[];
  readonly totalCount: number;
}

export interface ListeningMasterPartInspection {
  readonly ownedDerivedParts: readonly {
    readonly partMaterialId: string;
    readonly title: string;
    readonly slot?: number;
    readonly ieltsPartType?: ListeningV2PartNumber;
  }[];
  readonly reusedLibraryParts: readonly {
    readonly partMaterialId: string;
    readonly title: string;
    readonly slot?: number;
    readonly ownerId?: string;
  }[];
}

function getWorkerBaseUrl(): string {
  return (import.meta.env.VITE_R2_UPLOAD_WORKER_URL || import.meta.env.VITE_UPLOAD_WORKER_URL || '').replace(/\/+$/u, '');
}

async function postListeningV2Worker<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const base = getWorkerBaseUrl();
  const user = getAuth().currentUser;
  if (!base || !user) {
    throw new Error('Listening V2 lifecycle Worker is unavailable.');
  }
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await user.getIdToken()}`,
      'Content-Type': 'application/json',
      'X-Listening-V2-Client-Version': LISTENING_V2_CLIENT_VERSION,
    },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || data.ok !== true) {
    const msg = typeof data.message === 'string' && data.message.trim()
      ? data.message
      : `Listening V2 request failed (${response.status}).`;
    throw new Error(msg);
  }
  return data as T;
}

export async function archiveListeningV2MaterialViaWorker(input: {
  readonly materialId: string;
  readonly includeDerivedParts?: boolean;
}): Promise<{
  readonly materialId: string;
  readonly materialKind: 'listening-v2-part' | 'listening-v2-full-test';
  readonly archivedAt: string;
  readonly archivedDerivedPartIds: readonly string[];
}> {
  return postListeningV2Worker('/api/listening-v2/archive', {
    materialId: input.materialId,
    ...(input.includeDerivedParts !== undefined ? { includeDerivedParts: input.includeDerivedParts } : {}),
  });
}

export async function restoreListeningV2PartViaWorker(input: {
  readonly materialId: string;
  readonly visibility: 'private' | 'public';
}): Promise<{
  readonly materialId: string;
  readonly visibility: 'private' | 'public';
  readonly summary: MaterialSummary;
}> {
  return postListeningV2Worker('/api/listening-v2/restore', {
    materialId: input.materialId,
    visibility: input.visibility,
  });
}

export async function listArchivedListeningV2Parts(ownerId: string): Promise<ArchivedListeningPartRow[]> {
  if (!ownerId) return [];
  const path = `material_catalog/material_archive_indexes/by_owner/${ownerId}/listening-v2-part`;
  const snap = await get(query(ref(database, path), orderByChild('archivedAt')));
  const raw = snap.val() as Record<string, ArchivedListeningPartRow> | null;
  if (!raw || typeof raw !== 'object') return [];
  return Object.values(raw)
    .filter((row): row is ArchivedListeningPartRow => Boolean(row && typeof row.materialId === 'string'))
    .sort((a, b) => String(b.archivedAt ?? '').localeCompare(String(a.archivedAt ?? '')));
}

export async function findListeningV2PartWhereUsed(
  partMaterialId: string,
  ownerId: string,
): Promise<ListeningPartWhereUsedSummary> {
  if (!partMaterialId || !ownerId) {
    return { masters: [], books: [], courses: [], totalCount: 0 };
  }
  const [metaSnap, bookIndexSnap, coursesSnap] = await Promise.all([
    get(query(ref(database, 'listening_v2/material_metadata'), orderByChild('ownerId'), equalTo(ownerId))),
    get(ref(database, `material_catalog/book_indexes/by_owner/${ownerId}`)),
    get(query(ref(database, 'courses'), orderByChild('ownerId'), equalTo(ownerId))),
  ]);

  const masters: Array<{ id: string; title: string }> = [];
  const metaMap = (metaSnap?.val() ?? {}) as Record<string, ListeningV2MaterialMetadata>;
  for (const [id, meta] of Object.entries(metaMap)) {
    if (!meta || meta.state !== 'published' || meta.materialKind === 'listening-v2-part') continue;
    const refSummary = meta.partRefSummary;
    if (refSummary && Object.values(refSummary).some((entry) => entry?.partMaterialId === partMaterialId)) {
      masters.push({ id, title: meta.title || 'Untitled Listening Test' });
    }
  }

  const books: Array<{ id: string; title: string }> = [];
  const bookIndex = (bookIndexSnap?.val() ?? {}) as Record<string, { title?: string; status?: string }>;
  await Promise.all(Object.entries(bookIndex).map(async ([bookId, book]) => {
    if (!book || book.status === 'archived') return;
    const nodesSnap = await get(ref(database, `material_catalog/book_nodes/${bookId}`));
    const nodes = (nodesSnap?.val() ?? {}) as Record<string, { materialRefs?: Array<{ materialId?: string }> }>;
    const usesPart = Object.values(nodes).some((node) =>
      Array.isArray(node?.materialRefs) && node.materialRefs.some((r) => r?.materialId === partMaterialId),
    );
    if (usesPart) books.push({ id: bookId, title: book.title || 'Untitled Book' });
  }));

  const courses: Array<{ id: string; title: string }> = [];
  const coursesMap = (coursesSnap?.val() ?? {}) as Record<string, { title?: string; name?: string; status?: string }>;
  await Promise.all(Object.entries(coursesMap).map(async ([courseId, course]) => {
    if (!course || course.status === 'archived') return;
    const matSnap = await get(query(ref(database, 'course_materials'), orderByChild('courseId'), equalTo(courseId)));
    const mats = (matSnap?.val() ?? {}) as Record<string, { materialId?: string }>;
    const usesPart = Object.values(mats).some((m) => m?.materialId === partMaterialId);
    if (usesPart) courses.push({ id: courseId, title: course.title || course.name || 'Untitled Course' });
  }));

  return {
    masters,
    books,
    courses,
    totalCount: masters.length + books.length + courses.length,
  };
}

export async function inspectListeningV2MasterParts(
  masterId: string,
  ownerId: string,
): Promise<ListeningMasterPartInspection> {
  const masterMeta = await getListeningV2MaterialMetadata(masterId);
  const slotByPartId = new Map<string, number>();
  if (masterMeta?.partRefSummary) {
    for (const [slotKey, entry] of Object.entries(masterMeta.partRefSummary)) {
      if (entry?.partMaterialId) slotByPartId.set(entry.partMaterialId, Number(slotKey));
    }
  }
  if (slotByPartId.size === 0 && masterMeta?.latestVersionId) {
    const version = await getListeningV2PublishedVersion(masterMeta.latestVersionId).catch(() => null);
    for (const entry of version?.partRefs ?? []) {
      slotByPartId.set(entry.partMaterialId, entry.slot);
    }
  }
  const ownedMetaSnap = await get(
    query(ref(database, 'listening_v2/material_metadata'), orderByChild('ownerId'), equalTo(ownerId)),
  ).catch(() => null);
  const ownedMetaMap = (ownedMetaSnap?.val() ?? {}) as Record<string, ListeningV2MaterialMetadata>;
  for (const [id, meta] of Object.entries(ownedMetaMap)) {
    if (meta?.materialKind === 'listening-v2-part' && meta.sourceFullTestId === masterId && meta.state === 'published') {
      if (!slotByPartId.has(id)) slotByPartId.set(id, meta.sourceSlot ?? 0);
    }
  }

  const ownedDerivedParts: Array<{ partMaterialId: string; title: string; slot?: number; ieltsPartType?: ListeningV2PartNumber }> = [];
  const reusedLibraryParts: Array<{ partMaterialId: string; title: string; slot?: number; ownerId?: string }> = [];

  await Promise.all([...slotByPartId.entries()].map(async ([partId, slot]) => {
    const partMeta = ownedMetaMap[partId] ?? await getListeningV2MaterialMetadata(partId).catch(() => null);
    if (!partMeta) return;
    if (
      partMeta.materialKind === 'listening-v2-part' &&
      partMeta.sourceFullTestId === masterId &&
      partMeta.ownerId === ownerId &&
      partMeta.state === 'published'
    ) {
      ownedDerivedParts.push({
        partMaterialId: partId,
        title: partMeta.title,
        slot: slot || partMeta.sourceSlot,
        ieltsPartType: partMeta.ieltsPartType,
      });
    } else if (partMeta.materialKind === 'listening-v2-part') {
      reusedLibraryParts.push({
        partMaterialId: partId,
        title: partMeta.title,
        slot: slot || undefined,
        ownerId: partMeta.ownerId,
      });
    }
  }));

  ownedDerivedParts.sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99));
  reusedLibraryParts.sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99));
  return { ownedDerivedParts, reusedLibraryParts };
}

function parsePartOrder(sourceOrderDisplay?: string): ListeningV2PartNumber | undefined {
  const match = /^Part\s+([1-4])$/i.exec(sourceOrderDisplay ?? '');
  return match ? (Number(match[1]) as ListeningV2PartNumber) : undefined;
}

export async function createMasterDraftFromSelectedParts(input: {
  readonly ownerId: string;
  readonly parts: readonly {
    readonly partMaterialId: string;
    readonly versionId: string;
    readonly title: string;
    readonly sourceOrderDisplay?: string;
    readonly ieltsPartType?: ListeningV2PartNumber;
  }[];
}): Promise<string> {
  if (input.parts.length < 2 || input.parts.length > 4) {
    throw new Error('Select 2 to 4 active Listening Parts to create a Full Test.');
  }
  const resolvedTypes = input.parts.map((p) => p.ieltsPartType ?? parsePartOrder(p.sourceOrderDisplay));
  const allDistinctTypes = resolvedTypes.every((t) => t !== undefined) && new Set(resolvedTypes).size === input.parts.length;
  const ordered = allDistinctTypes
    ? [...input.parts].sort((a, b) => (a.ieltsPartType ?? parsePartOrder(a.sourceOrderDisplay) ?? 9) - (b.ieltsPartType ?? parsePartOrder(b.sourceOrderDisplay) ?? 9))
    : [...input.parts];

  const versions = await Promise.all(ordered.map(async (item) => {
    const version = await getListeningV2PublishedVersion(item.versionId);
    if (!version) throw new Error(`Could not load published version for "${item.title}".`);
    return { item, version };
  }));

  const blank = createBlankListeningV2Document(`Untitled Listening Test (${versions.length} Parts)`);
  let nextDoc = {
    ...blank,
    durationMinutes: versions.length === 4 ? 30 : Math.max(10, versions.length * 8),
  };
  versions.forEach(({ item, version }, index) => {
    const slot = (index + 1) as ListeningV2PartNumber;
    nextDoc = insertLibraryPartIntoSlot(nextDoc, slot, version.document, {
      partMaterialId: item.partMaterialId,
      versionId: version.versionId,
      versionNumber: version.versionNumber,
    });
  });

  const draft = await createListeningV2Draft({
    ownerId: input.ownerId,
    document: nextDoc,
    compositionMode: 'collection',
  });
  return draft.testId;
}

export async function createMasterDraftFromSinglePart(input: {
  readonly ownerId: string;
  readonly partMaterialId: string;
  readonly versionId: string;
  readonly ieltsPartType?: ListeningV2PartNumber;
}): Promise<string> {
  const version = await getListeningV2PublishedVersion(input.versionId);
  if (!version) throw new Error('Could not load published Listening Part version.');
  const targetSlot: ListeningV2PartNumber = input.ieltsPartType ?? version.document.ieltsPartType ?? 1;
  const blank = createBlankListeningV2Document('Untitled Listening Test');
  const nextDoc = insertLibraryPartIntoSlot(blank, targetSlot, version.document, {
    partMaterialId: input.partMaterialId,
    versionId: version.versionId,
    versionNumber: version.versionNumber,
  });
  const draft = await createListeningV2Draft({
    ownerId: input.ownerId,
    document: nextDoc,
  });
  return draft.testId;
}

export { LISTENING_V2_PATHS };
