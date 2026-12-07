import { getAuth } from 'firebase/auth';
import { equalTo, get, onValue, orderByChild, query, ref, runTransaction, set, type DatabaseReference } from 'firebase/database';
import { collection, getDocs, query as fsQuery, where } from 'firebase/firestore';
import { database, firestore } from '../firebase';
import { LISTENING_V2_CLIENT_VERSION } from './listeningV2CoursePlacement.service';
import {
  getListeningV2MaterialMetadata,
  getListeningV2PublishedVersion,
  type ListeningV2MaterialMetadata,
} from './listeningV2Repository.service';
import type { ListeningV2PartNumber } from '../../types/listeningV2.types';
import type { MaterialBookMaterialRef, MaterialBookNode } from '../../types/materialCatalog.types';

export interface OutdatedMasterReferenceTarget {
  readonly kind: 'master'; readonly id: string; readonly masterId: string; readonly title: string;
  readonly expectedMasterVersionId: string; readonly slot: ListeningV2PartNumber; readonly oldPartVersionId: string;
}

export interface OutdatedBookReferenceTarget {
  readonly kind: 'book'; readonly id: string; readonly bookId: string; readonly bookTitle: string;
  readonly nodeId: string; readonly nodeTitle: string; readonly refId: string;
  readonly oldPartVersionId: string; readonly expectedNodeUpdatedAt?: string | number;
}

export interface OutdatedCourseReferenceTarget {
  readonly kind: 'course'; readonly id: string; readonly placementId: string; readonly courseId: string;
  readonly courseTitle: string; readonly moduleId: string; readonly oldPartVersionId: string;
}

export interface OutdatedHomeworkReferenceTarget {
  readonly kind: 'homework'; readonly id: string; readonly assignmentId: string; readonly title: string;
  readonly oldPartVersionId: string; readonly totalAssigned: number;
}

export type OutdatedListeningPartReferenceTarget =
  | OutdatedMasterReferenceTarget
  | OutdatedBookReferenceTarget
  | OutdatedCourseReferenceTarget
  | OutdatedHomeworkReferenceTarget;

export interface ListeningPartReferenceExclusions {
  readonly startedHomework: readonly { readonly assignmentId: string; readonly title: string; readonly startedCount: number }[];
  readonly nonOwnedNote: string;
  readonly historicalResultsNote: string;
}

export interface ListeningPartReferenceDiscoveryResult {
  readonly partMaterialId: string;
  readonly newVersionId: string;
  readonly newVersionNumber: number;
  readonly newTitle: string;
  readonly targets: readonly OutdatedListeningPartReferenceTarget[];
  readonly exclusions: ListeningPartReferenceExclusions;
}

export interface ReferenceUpdateTargetOutcome {
  readonly targetId: string;
  readonly kind: OutdatedListeningPartReferenceTarget['kind'];
  readonly label: string;
  readonly status: 'updated' | 'conflicted' | 'skipped';
  readonly detail?: string;
  readonly draftRebaseRequired?: boolean;
}

export interface ListeningV2ReferenceUpdateDeps {
  readonly uploadWorkerBaseUrl?: string;
  readonly backupWorkerBaseUrl?: string;
  readonly getIdToken?: () => Promise<string>;
  readonly fetchImpl?: typeof fetch;
  readonly readOwnedMasters?: (ownerId: string) => Promise<Record<string, ListeningV2MaterialMetadata>>;
  readonly readOwnedBookIndex?: (ownerId: string) => Promise<Record<string, { title?: string; status?: string }>>;
  readonly readBookNodes?: (bookId: string) => Promise<Record<string, MaterialBookNode>>;
  readonly readOwnedCourses?: (ownerId: string) => Promise<Record<string, { title?: string; name?: string; status?: string }>>;
  readonly readCourseMaterials?: (courseId: string) => Promise<Record<string, Record<string, unknown>>>;
  readonly readOwnedHomework?: (ownerId: string, materialId: string) => Promise<readonly Record<string, unknown>[]>;
  readonly commitBookNodeRef?: (input: {
    bookId: string;
    nodeId: string;
    refId: string;
    partMaterialId: string;
    oldVersionId: string;
    newVersionId: string;
    newTitle: string;
    expectedNodeUpdatedAt?: string | number;
  }) => Promise<'updated' | 'conflicted'>;
  readonly commitCoursePlacement?: (input: {
    placementId: string;
    partMaterialId: string;
    oldVersionId: string;
    newVersionId: string;
    newTitle: string;
    publicAudioEligible: boolean;
  }) => Promise<'updated' | 'conflicted'>;
  readonly resolvePublicAudioEligible?: (partMaterialId: string, versionId: string) => Promise<boolean>;
}

const BOOK_REF_WHITELIST_KEYS = new Set<string>([
  'refId',
  'materialId',
  'materialKind',
  'snapshotVersionId',
  'titleSnapshot',
  'testTypeIdsSnapshot',
  'visibilitySnapshot',
  'availability',
  'updateState',
  'ownerIdSnapshot',
  'order',
  'addedAt',
  'addedBy',
]);

function getDefaultUploadWorkerBaseUrl(): string {
  return (import.meta.env.VITE_R2_UPLOAD_WORKER_URL || import.meta.env.VITE_UPLOAD_WORKER_URL || '').replace(/\/+$/u, '');
}

function getDefaultBackupWorkerBaseUrl(): string {
  return (import.meta.env.VITE_BACKUP_WORKER_URL || '').replace(/\/+$/u, '');
}

async function getDefaultIdToken(): Promise<string> {
  const user = getAuth().currentUser;
  if (!user) throw new Error('Teacher authentication is required.');
  return user.getIdToken();
}

export function sanitizeWhitelistedBookRef(
  existing: MaterialBookMaterialRef,
  updates: { readonly snapshotVersionId: string; readonly titleSnapshot: string; readonly updateState: 'current' },
): MaterialBookMaterialRef {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(existing)) {
    if (BOOK_REF_WHITELIST_KEYS.has(key) && value !== undefined) {
      clean[key] = value;
    }
  }
  clean.snapshotVersionId = updates.snapshotVersionId;
  clean.titleSnapshot = updates.titleSnapshot;
  clean.updateState = updates.updateState;
  return clean as unknown as MaterialBookMaterialRef;
}

async function runConditionedRtdbTransaction<T>(
  targetRef: DatabaseReference,
  updater: (current: T | null) => T | undefined,
): Promise<boolean> {
  // Warm RTDB sync tree so runTransaction never aborts on a spurious cold-cache null.
  let unsubscribe: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      unsubscribe = onValue(
        targetRef,
        () => {
          if (!settled) { settled = true; resolve(); }
        },
        (err) => {
          if (!settled) { settled = true; reject(err); }
        },
      );
    });
    const result = await runTransaction(targetRef, updater as (current: unknown) => unknown);
    return result.committed;
  } finally {
    unsubscribe?.();
  }
}

async function defaultCommitBookNodeRef(input: {
  bookId: string;
  nodeId: string;
  refId: string;
  partMaterialId: string;
  oldVersionId: string;
  newVersionId: string;
  newTitle: string;
  expectedNodeUpdatedAt?: string | number;
}): Promise<'updated' | 'conflicted'> {
  const nextUpdatedAt = new Date().toISOString();
  const nodeRef = ref(database, `material_catalog/book_nodes/${input.bookId}/${input.nodeId}`);
  const committed = await runConditionedRtdbTransaction<MaterialBookNode>(nodeRef, (current) => {
    if (!current || !Array.isArray(current.materialRefs)) return undefined;
    if (input.expectedNodeUpdatedAt !== undefined && current.updatedAt !== input.expectedNodeUpdatedAt) {
      return undefined;
    }
    const idx = current.materialRefs.findIndex(
      (r) =>
        r?.refId === input.refId &&
        r.materialId === input.partMaterialId &&
        r.snapshotVersionId === input.oldVersionId,
    );
    if (idx === -1) return undefined;
    const nextRefs = [...current.materialRefs];
    nextRefs[idx] = sanitizeWhitelistedBookRef(nextRefs[idx]!, {
      snapshotVersionId: input.newVersionId,
      titleSnapshot: input.newTitle,
      updateState: 'current',
    });
    return {
      ...current,
      materialRefs: nextRefs,
      updatedAt: nextUpdatedAt,
    };
  });
  if (!committed) return 'conflicted';
  // Bump Book metadata updatedAt so any already-open BookEditorWorkspace detects the revision conflict.
  await set(ref(database, `material_catalog/books/${input.bookId}/updatedAt`), nextUpdatedAt);
  return 'updated';
}

async function defaultCommitCoursePlacement(input: {
  placementId: string;
  partMaterialId: string;
  oldVersionId: string;
  newVersionId: string;
  newTitle: string;
  publicAudioEligible: boolean;
}): Promise<'updated' | 'conflicted'> {
  const placementRef = ref(database, `course_materials/${input.placementId}`);
  const committed = await runConditionedRtdbTransaction<Record<string, unknown>>(placementRef, (current) => {
    if (!current || current.materialId !== input.partMaterialId || current.snapshotVersionId !== input.oldVersionId) {
      return undefined;
    }
    return {
      ...current,
      snapshotVersionId: input.newVersionId,
      titleSnapshot: input.newTitle,
      placementPinRuleVersion: 2,
      publicAudioEligible: input.publicAudioEligible,
      updatedAt: Date.now(),
    };
  });
  return committed ? 'updated' : 'conflicted';
}

async function defaultResolvePublicAudioEligible(partMaterialId: string, versionId: string): Promise<boolean> {
  const [meta, version] = await Promise.all([
    getListeningV2MaterialMetadata(partMaterialId),
    getListeningV2PublishedVersion(versionId),
  ]);
  if (!meta) return false;
  return (
    version?.publishedVisibility === 'public' ||
    meta.everPublicVersionIds?.[versionId] === true ||
    (meta.latestVersionId === versionId && meta.visibility === 'public')
  );
}

export async function discoverOutdatedListeningPartReferences(
  input: {
    readonly ownerId: string;
    readonly partMaterialId: string;
    readonly newVersionId: string;
    readonly newVersionNumber: number;
    readonly newTitle: string;
  },
  deps?: ListeningV2ReferenceUpdateDeps,
): Promise<ListeningPartReferenceDiscoveryResult> {
  const { ownerId, partMaterialId, newVersionId, newVersionNumber, newTitle } = input;
  const readOwnedMasters = deps?.readOwnedMasters ?? (async (uid: string) => {
    const snap = await get(query(ref(database, 'listening_v2/material_metadata'), orderByChild('ownerId'), equalTo(uid)));
    return (snap.val() ?? {}) as Record<string, ListeningV2MaterialMetadata>;
  });
  const readOwnedBookIndex = deps?.readOwnedBookIndex ?? (async (uid: string) => {
    const snap = await get(ref(database, `material_catalog/book_indexes/by_owner/${uid}`));
    return (snap.val() ?? {}) as Record<string, { title?: string; status?: string }>;
  });
  const readBookNodes = deps?.readBookNodes ?? (async (bookId: string) => {
    const snap = await get(ref(database, `material_catalog/book_nodes/${bookId}`));
    return (snap.val() ?? {}) as Record<string, MaterialBookNode>;
  });
  const readOwnedCourses = deps?.readOwnedCourses ?? (async (uid: string) => {
    const snap = await get(query(ref(database, 'courses'), orderByChild('ownerId'), equalTo(uid)));
    return (snap.val() ?? {}) as Record<string, { title?: string; name?: string; status?: string }>;
  });
  const readCourseMaterials = deps?.readCourseMaterials ?? (async (courseId: string) => {
    const snap = await get(query(ref(database, 'course_materials'), orderByChild('courseId'), equalTo(courseId)));
    return (snap.val() ?? {}) as Record<string, Record<string, unknown>>;
  });
  const readOwnedHomework = deps?.readOwnedHomework ?? (async (uid: string, matId: string): Promise<readonly Record<string, unknown>[]> => {
    const q = fsQuery(
      collection(firestore, 'homework_assignments'),
      where('createdBy', '==', uid),
      where('materialId', '==', matId),
    );
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => ({ id: docSnap.id, ...(docSnap.data() as Record<string, unknown>) }));
  });

  const [mastersMap, bookIndex, coursesMap, hwList] = await Promise.all([
    readOwnedMasters(ownerId).catch(() => ({} as Record<string, ListeningV2MaterialMetadata>)),
    readOwnedBookIndex(ownerId).catch(() => ({} as Record<string, { title?: string; status?: string }>)),
    readOwnedCourses(ownerId).catch(() => ({} as Record<string, { title?: string; name?: string; status?: string }>)),
    readOwnedHomework(ownerId, partMaterialId).catch(() => [] as readonly Record<string, unknown>[]),
  ]);

  const targets: OutdatedListeningPartReferenceTarget[] = [
    ...collectOutdatedMasterTargets(mastersMap, partMaterialId, newVersionId),
    ...(await collectOutdatedBookTargets(bookIndex, readBookNodes, partMaterialId, newVersionId)),
    ...(await collectOutdatedCourseTargets(coursesMap, readCourseMaterials, partMaterialId, newVersionId)),
  ];
  const { eligibleHomework, startedHomework } = partitionHomeworkTargets(hwList, newVersionId);
  targets.push(...eligibleHomework);

  return {
    partMaterialId,
    newVersionId,
    newVersionNumber,
    newTitle,
    targets,
    exclusions: {
      startedHomework,
      nonOwnedNote: 'References owned by other teachers remain pinned to their chosen version.',
      historicalResultsNote: 'Submitted student results and in-flight course attempts stay pinned to their original version.',
    },
  };
}

function collectOutdatedMasterTargets(
  mastersMap: Record<string, ListeningV2MaterialMetadata>,
  partMaterialId: string,
  newVersionId: string,
): OutdatedMasterReferenceTarget[] {
  const out: OutdatedMasterReferenceTarget[] = [];
  for (const [masterId, meta] of Object.entries(mastersMap)) {
    if (!meta || meta.state !== 'published' || meta.materialKind === 'listening-v2-part' || !meta.latestVersionId || !meta.partRefSummary) continue;
    for (const [slotKey, entry] of Object.entries(meta.partRefSummary)) {
      const slot = Number(slotKey) as ListeningV2PartNumber;
      if (entry?.partMaterialId === partMaterialId && entry.versionId && entry.versionId !== newVersionId) {
        out.push({
          kind: 'master', id: `master:${masterId}:${slot}`, masterId,
          title: meta.title || 'Untitled Listening Test',
          expectedMasterVersionId: meta.latestVersionId, slot, oldPartVersionId: entry.versionId,
        });
      }
    }
  }
  return out;
}

async function collectOutdatedBookTargets(
  bookIndex: Record<string, { title?: string; status?: string }>,
  readBookNodes: (bookId: string) => Promise<Record<string, MaterialBookNode>>,
  partMaterialId: string,
  newVersionId: string,
): Promise<OutdatedBookReferenceTarget[]> {
  const out: OutdatedBookReferenceTarget[] = [];
  await Promise.all(Object.entries(bookIndex).map(async ([bookId, book]) => {
    if (!book || book.status === 'archived') return;
    const nodes = await readBookNodes(bookId).catch(() => ({} as Record<string, MaterialBookNode>));
    for (const [nodeId, node] of Object.entries(nodes)) {
      for (const item of node?.materialRefs ?? []) {
        if (item?.materialId === partMaterialId && item.snapshotVersionId && item.snapshotVersionId !== newVersionId) {
          out.push({
            kind: 'book', id: `book:${bookId}:${nodeId}:${item.refId}`, bookId,
            bookTitle: book.title || 'Untitled Book', nodeId, nodeTitle: node.title || 'Untitled Section',
            refId: item.refId, oldPartVersionId: item.snapshotVersionId, expectedNodeUpdatedAt: node.updatedAt,
          });
        }
      }
    }
  }));
  return out;
}

async function collectOutdatedCourseTargets(
  coursesMap: Record<string, { title?: string; name?: string; status?: string }>,
  readCourseMaterials: (courseId: string) => Promise<Record<string, Record<string, unknown>>>,
  partMaterialId: string,
  newVersionId: string,
): Promise<OutdatedCourseReferenceTarget[]> {
  const out: OutdatedCourseReferenceTarget[] = [];
  await Promise.all(Object.entries(coursesMap).map(async ([courseId, course]) => {
    if (!course || course.status === 'archived') return;
    const mats = await readCourseMaterials(courseId).catch(() => ({} as Record<string, Record<string, unknown>>));
    for (const [placementId, mat] of Object.entries(mats)) {
      if (mat?.materialId === partMaterialId && typeof mat.snapshotVersionId === 'string' && mat.snapshotVersionId !== newVersionId) {
        out.push({
          kind: 'course', id: `course:${placementId}`, placementId, courseId,
          courseTitle: course.title || course.name || 'Untitled Course',
          moduleId: String(mat.moduleId ?? ''), oldPartVersionId: mat.snapshotVersionId,
        });
      }
    }
  }));
  return out;
}

function partitionHomeworkTargets(hwList: readonly Record<string, unknown>[], newVersionId: string) {
  const eligibleHomework: OutdatedHomeworkReferenceTarget[] = [];
  const startedHomework: Array<{ assignmentId: string; title: string; startedCount: number }> = [];
  for (const hw of hwList) {
    if (hw.archived === true) continue;
    const contentRef = (hw.contentRef ?? {}) as Record<string, unknown>;
    if (contentRef.source !== 'listening-v2' || typeof contentRef.version !== 'string' || contentRef.version === newVersionId) continue;
    const stats = (hw.stats ?? {}) as Record<string, unknown>;
    const started = Number(stats.started ?? 0);
    const assignmentId = String(hw.id ?? '');
    const title = String(hw.title || hw.materialTitle || 'Listening Homework');
    if (started > 0) startedHomework.push({ assignmentId, title, startedCount: started });
    else if (assignmentId) {
      eligibleHomework.push({
        kind: 'homework', id: `homework:${assignmentId}`, assignmentId, title,
        oldPartVersionId: contentRef.version, totalAssigned: Number(stats.totalAssigned ?? 0),
      });
    }
  }
  return { eligibleHomework, startedHomework };
}

async function applyMasterTarget(input: {
  target: OutdatedMasterReferenceTarget; partMaterialId: string; newVersionId: string;
  uploadBase: string; token: () => Promise<string>; fetchImpl: typeof fetch;
}): Promise<ReferenceUpdateTargetOutcome> {
  const { target, partMaterialId, newVersionId, uploadBase, token, fetchImpl } = input;
  const label = `${target.title} (Part ${target.slot})`;
  if (!uploadBase) return { targetId: target.id, kind: 'master', label, status: 'skipped', detail: 'Upload Worker unavailable.' };
  try {
    const res = await fetchImpl(`${uploadBase}/api/listening-v2/upgrade-part-reference`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await token()}`,
        'Content-Type': 'application/json',
        'X-Listening-V2-Client-Version': LISTENING_V2_CLIENT_VERSION,
      },
      body: JSON.stringify({
        masterId: target.masterId, expectedMasterVersionId: target.expectedMasterVersionId,
        slot: target.slot, partMaterialId, oldPartVersionId: target.oldPartVersionId, newPartVersionId: newVersionId,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok && data.ok === true) {
      const draftRebaseRequired = ((data.result ?? {}) as Record<string, unknown>).draftRebaseRequired === true;
      return {
        targetId: target.id, kind: 'master', label, status: 'updated', draftRebaseRequired,
        detail: draftRebaseRequired
          ? 'Published test updated; Studio draft had unsaved edits and was preserved for rebase.'
          : 'Published test and Studio draft updated.',
      };
    }
    return {
      targetId: target.id, kind: 'master', label,
      status: res.status === 409 ? 'conflicted' : 'skipped',
      detail: typeof data.message === 'string' ? data.message : (res.status === 409 ? 'Master changed concurrently.' : `Failed (${res.status}).`),
    };
  } catch (err) {
    return { targetId: target.id, kind: 'master', label, status: 'skipped', detail: err instanceof Error ? err.message : 'Request failed.' };
  }
}

async function applyHomeworkTarget(input: {
  target: OutdatedHomeworkReferenceTarget; newVersionId: string;
  backupBase: string; token: () => Promise<string>; fetchImpl: typeof fetch;
}): Promise<ReferenceUpdateTargetOutcome> {
  const { target, newVersionId, backupBase, token, fetchImpl } = input;
  const label = target.title;
  if (!backupBase) return { targetId: target.id, kind: 'homework', label, status: 'skipped', detail: 'Homework Worker unavailable.' };
  try {
    const res = await fetchImpl(`${backupBase}/api/homework/refresh-listening-v2-version`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        assignmentId: target.assignmentId,
        expectedOldVersionId: target.oldPartVersionId,
        newVersionId,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok && data.ok === true) {
      return { targetId: target.id, kind: 'homework', label, status: 'updated', detail: 'Unstarted homework refreshed.' };
    }
    return {
      targetId: target.id, kind: 'homework', label,
      status: res.status === 409 ? 'conflicted' : 'skipped',
      detail: typeof data.message === 'string' ? data.message : (res.status === 409 ? 'A student started this homework.' : `Failed (${res.status}).`),
    };
  } catch (err) {
    return { targetId: target.id, kind: 'homework', label, status: 'skipped', detail: err instanceof Error ? err.message : 'Homework refresh failed.' };
  }
}

export async function applyListeningPartReferenceUpdates(
  input: {
    readonly partMaterialId: string;
    readonly newVersionId: string;
    readonly newTitle: string;
    readonly selectedTargets: readonly OutdatedListeningPartReferenceTarget[];
  },
  deps?: ListeningV2ReferenceUpdateDeps,
): Promise<readonly ReferenceUpdateTargetOutcome[]> {
  const { partMaterialId, newVersionId, newTitle, selectedTargets } = input;
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const getIdToken = deps?.getIdToken ?? getDefaultIdToken;
  const uploadBase = (deps?.uploadWorkerBaseUrl ?? getDefaultUploadWorkerBaseUrl()).replace(/\/+$/u, '');
  const backupBase = (deps?.backupWorkerBaseUrl ?? getDefaultBackupWorkerBaseUrl()).replace(/\/+$/u, '');
  const commitBookNodeRef = deps?.commitBookNodeRef ?? defaultCommitBookNodeRef;
  const commitCoursePlacement = deps?.commitCoursePlacement ?? defaultCommitCoursePlacement;
  const resolvePublicAudioEligible = deps?.resolvePublicAudioEligible ?? defaultResolvePublicAudioEligible;

  let cachedToken: string | null = null;
  const token = async () => {
    cachedToken ??= await getIdToken();
    return cachedToken;
  };
  let cachedPublicEligible: boolean | null = null;
  const isPublicEligible = async () => {
    if (cachedPublicEligible === null) {
      cachedPublicEligible = await resolvePublicAudioEligible(partMaterialId, newVersionId);
    }
    return cachedPublicEligible;
  };

  const outcomes: ReferenceUpdateTargetOutcome[] = [];
  for (const target of selectedTargets) {
    if (target.kind === 'master') {
      outcomes.push(await applyMasterTarget({ target, partMaterialId, newVersionId, uploadBase, token, fetchImpl }));
    } else if (target.kind === 'book') {
      const label = `${target.bookTitle} · ${target.nodeTitle}`;
      try {
        const status = await commitBookNodeRef({
          bookId: target.bookId,
          nodeId: target.nodeId,
          refId: target.refId,
          partMaterialId,
          oldVersionId: target.oldPartVersionId,
          newVersionId,
          newTitle,
          expectedNodeUpdatedAt: target.expectedNodeUpdatedAt,
        });
        outcomes.push({
          targetId: target.id,
          kind: 'book',
          label,
          status,
          detail: status === 'conflicted' ? 'Book section changed concurrently.' : 'Book reference updated.',
        });
      } catch (err) {
        outcomes.push({
          targetId: target.id,
          kind: 'book',
          label,
          status: 'skipped',
          detail: err instanceof Error ? err.message : 'Book update failed.',
        });
      }
    } else if (target.kind === 'course') {
      const label = target.courseTitle;
      try {
        const status = await commitCoursePlacement({
          placementId: target.placementId,
          partMaterialId,
          oldVersionId: target.oldPartVersionId,
          newVersionId,
          newTitle,
          publicAudioEligible: await isPublicEligible(),
        });
        outcomes.push({
          targetId: target.id,
          kind: 'course',
          label,
          status,
          detail: status === 'conflicted'
            ? 'Course placement changed concurrently.'
            : 'Course placement updated (active attempts stay on their pinned version).',
        });
      } catch (err) {
        outcomes.push({
          targetId: target.id,
          kind: 'course',
          label,
          status: 'skipped',
          detail: err instanceof Error ? err.message : 'Course update failed.',
        });
      }
    } else {
      outcomes.push(await applyHomeworkTarget({ target, newVersionId, backupBase, token, fetchImpl }));
    }
  }
  return outcomes;
}
