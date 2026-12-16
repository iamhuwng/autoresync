import { useCallback, useEffect, useRef, useState } from 'react';
import { endBefore, get, limitToLast, orderByChild, query, ref } from 'firebase/database';
import { database } from '../../../services/firebase';
import {
  listMaterialSummaryPage,
  type MaterialSummary,
  type MaterialSummaryPageCursor,
} from '../../../services/materialCatalog/materialSummaryPort.service';
import { listeningV2BatchAssignmentIntent } from '../../../services/listening-v2/listeningV2AssignmentIntent';
import { setListeningV2PartVisibility } from '../../../services/listening-v2/listeningV2Repository.service';
import {
  archiveListeningV2MaterialViaWorker,
  createMasterDraftFromSelectedParts,
  listArchivedListeningV2Parts,
  restoreListeningV2PartViaWorker,
  type ArchivedListeningPartRow,
} from '../../../services/listening-v2/listeningV2ArchiveClient';
import {
  ListeningV2CloneClientError,
  clonePublicListeningV2PartViaWorker,
} from '../../../services/listening-v2/listeningV2CloneClient';
import type { HomeworkAssignmentIntent } from '../../homework/HomeworkAssignmentFlow';
import { toast } from '../../modern';
import type { ListeningV2PublishedPreviewTarget } from '../studio/ListeningV2PreviewOverlay';
import { useNavigation } from '../../../hooks/useNavigation';
import { materialCatalogIds } from '../../../types/materialCatalog.types';

export type ListeningPartScope = 'private' | 'public' | 'archived';

const loadActivePage = (
  ownerId: string,
  scope: 'private' | 'public',
  testTypeId: string | null,
  cursor?: MaterialSummaryPageCursor,
) =>
  listMaterialSummaryPage({
    ...(scope === 'public' ? { scope: 'public' as const } : { scope: 'owned' as const, ownerId }),
    surfaceFamily: 'listening-part',
    materialKind: 'listening-v2-part',
    testTypeId: testTypeId ? materialCatalogIds.testTypeId(testTypeId) : undefined,
  }, {
    readPage: async (path, limit, before) => (await get(query(
      ref(database, path),
      orderByChild('updatedAt'),
      ...(before ? [endBefore(before.updatedAt, before.materialId)] : []),
      limitToLast(limit),
    ))).val(),
  }, { limit: 25, cursor: cursor ?? undefined });

export function useListeningPartsData(ownerId: string, scope: ListeningPartScope, testTypeId: string | null) {
  const [rows, setRows] = useState<readonly MaterialSummary[]>([]);
  const [archivedRows, setArchivedRows] = useState<readonly ArchivedListeningPartRow[]>([]);
  const [cursor, setCursor] = useState<MaterialSummaryPageCursor>();
  const [request, setRequest] = useState<{
    scope: ListeningPartScope;
    testTypeId: string | null;
    cursor?: MaterialSummaryPageCursor;
    nonce: number;
  }>({ scope, testTypeId, nonce: 0 });
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [hasLoadedMore, setHasLoadedMore] = useState(false);
  const requestVersion = useRef(0);
  const firstPageSnapshot = useRef<{
    scope: ListeningPartScope;
    testTypeId: string | null;
    rows: readonly MaterialSummary[];
    cursor?: MaterialSummaryPageCursor;
  } | null>(null);

  const effectiveCursor = request.scope === scope && request.testTypeId === testTypeId
    ? request.cursor
    : undefined;

  useEffect(() => {
    let current = true;
    const version = ++requestVersion.current;
    const isActive = () => current && version === requestVersion.current;
    setLoading(true);
    setFailed(false);
    if (!effectiveCursor) {
      firstPageSnapshot.current = null;
      setHasLoadedMore(false);
      setRows([]);
      setArchivedRows([]);
      setCursor(undefined);
    }
    if (scope === 'archived') {
      void listArchivedListeningV2Parts(ownerId)
        .then((items) => { if (isActive()) { setArchivedRows(items); setCursor(undefined); } })
        .catch(() => { if (isActive()) { setArchivedRows([]); setFailed(true); } })
        .finally(() => { if (isActive()) setLoading(false); });
      return () => { current = false; };
    }
    void loadActivePage(ownerId, scope, testTypeId, effectiveCursor)
      .then((page) => {
        if (!isActive()) return;
        const nextCursor = page.hasMore ? page.cursor ?? undefined : undefined;
        if (!effectiveCursor) {
          firstPageSnapshot.current = { scope, testTypeId, rows: page.rows, cursor: nextCursor };
          setHasLoadedMore(false);
        } else {
          setHasLoadedMore(true);
        }
        setRows((prev) => (effectiveCursor ? [...prev, ...page.rows] : page.rows));
        setCursor(nextCursor);
      })
      .catch(() => {
        if (!isActive()) return;
        if (!effectiveCursor) {
          setRows([]);
          setCursor(undefined);
        }
        setFailed(true);
      })
      .finally(() => { if (isActive()) setLoading(false); });
    return () => { current = false; };
  }, [ownerId, scope, testTypeId, effectiveCursor, request.nonce]);

  const reload = (nextCursor?: MaterialSummaryPageCursor) => {
    setLoading(true);
    setRequest((prev) => ({ scope, testTypeId, cursor: nextCursor, nonce: prev.nonce + 1 }));
  };

  const collapseToFirstPage = useCallback(() => {
    const first = firstPageSnapshot.current;
    if (!first || first.scope !== scope || first.testTypeId !== testTypeId) return;
    requestVersion.current += 1;
    setLoading(false);
    setHasLoadedMore(false);
    setRows((current) => {
      const currentById = new Map(current.map((item) => [item.materialId, item]));
      return first.rows
        .map((item) => currentById.get(item.materialId))
        .filter((item): item is MaterialSummary => Boolean(item));
    });
    setCursor(first.cursor);
  }, [scope, testTypeId]);

  const requestMatchesView = request.scope === scope && request.testTypeId === testTypeId;
  return { rows, setRows, archivedRows, setArchivedRows, cursor,
    loading: loading || !requestMatchesView,
    failed: requestMatchesView && !loading && failed, hasLoadedMore, reload, collapseToFirstPage };
}

function useListeningPartBulkActions(params: {
  ownerId: string;
  selectedRows: readonly MaterialSummary[];
  assignableSelected: readonly MaterialSummary[];
  ownedActiveSelected: readonly MaterialSummary[];
  setSelectedIds: React.Dispatch<React.SetStateAction<readonly string[]>>;
  setHwIntent: React.Dispatch<React.SetStateAction<HomeworkAssignmentIntent | null>>;
  setArchiveTargets: React.Dispatch<React.SetStateAction<readonly { materialId: string; title: string }[]>>;
  navigateTo: ReturnType<typeof useNavigation>['navigateTo'];
  onOpenMasterDraftModal?: (testId: string) => void;
  trackAction: (action: string, meta?: Record<string, unknown>) => void;
}) {
  const {
    ownerId, selectedRows, assignableSelected, ownedActiveSelected,
    setSelectedIds, setHwIntent, setArchiveTargets, navigateTo, onOpenMasterDraftModal, trackAction,
  } = params;
  const [creatingFullTest, setCreatingFullTest] = useState(false);

  const handleBulkAssign = () => {
    if (assignableSelected.length !== selectedRows.length || selectedRows.length === 0) return;
    trackAction('assignSelectedMaterials', { count: selectedRows.length, materialKind: 'listening-v2-part' });
    trackAction('assignSelectedListeningParts', { partIds: selectedRows.map((r) => r.materialId) });
    setHwIntent(listeningV2BatchAssignmentIntent(selectedRows.map((r) => ({
      id: r.materialId, version: r.sourceSnapshotVersionId!, title: r.title,
    }))));
  };

  const handleBulkCreateFullTest = async () => {
    if (selectedRows.length < 2 || selectedRows.length > 4 || creatingFullTest) return;
    setCreatingFullTest(true);
    try {
      const testId = await createMasterDraftFromSelectedParts({
        ownerId,
        parts: selectedRows.map((r) => ({
          partMaterialId: r.materialId, versionId: r.sourceSnapshotVersionId!,
          title: r.title, sourceOrderDisplay: r.sourceOrderDisplay,
        })),
      });
      trackAction('createListeningFullTestFromSelectedParts', {
        partIds: selectedRows.map((r) => r.materialId), testId,
      });
      toast.success(`Created draft Full Test from ${selectedRows.length} Listening Parts.`);
      setSelectedIds([]);
      if (onOpenMasterDraftModal) {
        onOpenMasterDraftModal(testId);
      } else {
        navigateTo('TEACHER_LISTENING_V2_DRAFT', { testId }, { reason: 'create_full_test_from_parts' });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create Full Test from selected Parts.');
    } finally {
      setCreatingFullTest(false);
    }
  };

  const handleBulkArchive = () => {
    if (ownedActiveSelected.length === 0) return;
    trackAction('archiveSelectedMaterials', { count: ownedActiveSelected.length, materialKind: 'listening-v2-part' });
    setArchiveTargets(ownedActiveSelected.map((r) => ({ materialId: r.materialId, title: r.title })));
  };

  return { creatingFullTest, handleBulkAssign, handleBulkCreateFullTest, handleBulkArchive };
}

async function executeArchivePartsBatch(params: {
  archiveTargets: readonly { materialId: string; title: string }[];
  setRows: React.Dispatch<React.SetStateAction<readonly MaterialSummary[]>>;
  setSelectedIds: React.Dispatch<React.SetStateAction<readonly string[]>>;
  trackAction: (action: string, meta?: Record<string, unknown>) => void;
}) {
  const { archiveTargets, setRows, setSelectedIds, trackAction } = params;
  const results = await Promise.allSettled(
    archiveTargets.map((target) => archiveListeningV2MaterialViaWorker({ materialId: target.materialId })),
  );
  const succeeded = archiveTargets.filter((_, idx) => results[idx].status === 'fulfilled');
  const archivedIds = new Set(succeeded.map((t) => t.materialId));
  if (archivedIds.size > 0) {
    succeeded.forEach((t) => trackAction('teacher_materials_listening_part_archived', { materialId: t.materialId }));
    setRows((prev) => prev.filter((entry) => !archivedIds.has(entry.materialId)));
    setSelectedIds((prev) => prev.filter((id) => !archivedIds.has(id)));
    toast.success(
      archiveTargets.length === 1
        ? `Archived "${succeeded[0].title}". Existing pinned assignments and tests remain playable.`
        : `Archived ${archivedIds.size} Listening ${archivedIds.size === 1 ? 'Part' : 'Parts'}. Existing pinned assignments and tests remain playable.`,
    );
  }
  if (archivedIds.size < archiveTargets.length) {
    toast.error(
      archiveTargets.length === 1
        ? `Could not archive "${archiveTargets[0].title}".`
        : 'Some selected Listening Parts could not be archived.',
    );
  }
}

export function useListeningPartsActions(params: {
  ownerId: string;
  scope: ListeningPartScope;
  selectedRows: readonly MaterialSummary[];
  assignableSelected: readonly MaterialSummary[];
  ownedActiveSelected: readonly MaterialSummary[];
  setRows: React.Dispatch<React.SetStateAction<readonly MaterialSummary[]>>;
  setArchivedRows: React.Dispatch<React.SetStateAction<readonly ArchivedListeningPartRow[]>>;
  setSelectedIds: React.Dispatch<React.SetStateAction<readonly string[]>>;
  onOpenMasterDraftModal?: (testId: string) => void;
  trackAction: (action: string, meta?: Record<string, unknown>) => void;
}) {
  const {
    ownerId, scope, selectedRows, assignableSelected, ownedActiveSelected,
    setRows, setArchivedRows, setSelectedIds, onOpenMasterDraftModal, trackAction,
  } = params;
  const { navigateTo } = useNavigation('teacher');
  const [busyMaterialId, setBusyMaterialId] = useState<string | null>(null);
  const [archivingBatch, setArchivingBatch] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<ListeningV2PublishedPreviewTarget | null>(null);
  const [archiveTargets, setArchiveTargets] = useState<readonly { materialId: string; title: string }[]>([]);
  const [restoreTarget, setRestoreTarget] = useState<ArchivedListeningPartRow | null>(null);
  const [hwIntent, setHwIntent] = useState<HomeworkAssignmentIntent | null>(null);
  const pendingCloneOpsRef = useRef<Map<string, string>>(new Map());

  const bulk = useListeningPartBulkActions({
    ownerId, selectedRows, assignableSelected, ownedActiveSelected,
    setSelectedIds, setHwIntent, setArchiveTargets, navigateTo, onOpenMasterDraftModal, trackAction,
  });

  const handleToggleVisibility = async (row: MaterialSummary) => {
    const nextVisibility = row.visibility === 'public' ? 'private' : 'public';
    setBusyMaterialId(row.materialId);
    try {
      const { summary } = await setListeningV2PartVisibility({
        partMaterialId: row.materialId, ownerId, visibility: nextVisibility,
      });
      trackAction('teacher_materials_listening_part_visibility_changed', {
        materialId: row.materialId, visibility: nextVisibility,
      });
      setRows((prev) => prev
        .map((entry) => (entry.materialId === row.materialId ? summary : entry))
        .filter((entry) => scope !== 'public' || entry.visibility === 'public'));
      toast.success(`Updated "${row.title}" to ${nextVisibility === 'public' ? 'Public' : 'Private'}.`);
    } catch {
      toast.error(`Could not update visibility for "${row.title}".`);
    } finally {
      setBusyMaterialId(null);
    }
  };

  const handleClonePart = async (row: MaterialSummary) => {
    if (!row.sourceSnapshotVersionId || busyMaterialId) return;
    const opKey = `${ownerId}::${row.materialId}::${row.sourceSnapshotVersionId}`;
    let operationId = pendingCloneOpsRef.current.get(opKey);
    if (!operationId) {
      operationId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `clone_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
      pendingCloneOpsRef.current.set(opKey, operationId);
    }
    setBusyMaterialId(row.materialId);
    try {
      const result = await clonePublicListeningV2PartViaWorker({
        sourcePartId: row.materialId, sourceVersionId: row.sourceSnapshotVersionId, operationId,
      });
      pendingCloneOpsRef.current.delete(opKey);
      trackAction('teacher_materials_listening_part_cloned', {
        sourcePartId: row.materialId, clonedPartId: result.partMaterialId, replayed: result.replayed,
      });
      toast.success(`Cloned "${row.title}" to My Parts as a private copy.`);
    } catch (err) {
      const isDefinitive4xx = err instanceof ListeningV2CloneClientError
        && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429;
      if (isDefinitive4xx) pendingCloneOpsRef.current.delete(opKey);
      toast.error(err instanceof Error ? err.message : `Could not clone "${row.title}".`);
    } finally {
      setBusyMaterialId(null);
    }
  };

  const handleConfirmArchive = async () => {
    if (archiveTargets.length === 0) return;
    setArchivingBatch(true);
    try {
      await executeArchivePartsBatch({ archiveTargets, setRows, setSelectedIds, trackAction });
      setArchiveTargets([]);
    } finally {
      setArchivingBatch(false);
    }
  };

  const handleConfirmRestore = async (visibility: 'private' | 'public') => {
    if (!restoreTarget) return;
    setBusyMaterialId(restoreTarget.materialId);
    try {
      await restoreListeningV2PartViaWorker({ materialId: restoreTarget.materialId, visibility });
      trackAction('teacher_materials_listening_part_restored', {
        materialId: restoreTarget.materialId, visibility,
      });
      setArchivedRows((prev) => prev.filter((entry) => entry.materialId !== restoreTarget.materialId));
      toast.success(`Restored "${restoreTarget.title}" as ${visibility === 'public' ? 'Public' : 'Private'}.`);
      setRestoreTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not restore "${restoreTarget.title}".`);
    } finally {
      setBusyMaterialId(null);
    }
  };

  return {
    navigateTo, busyMaterialId, archivingBatch, ...bulk,
    previewTarget, setPreviewTarget, archiveTargets, setArchiveTargets,
    restoreTarget, setRestoreTarget, hwIntent, setHwIntent,
    handleToggleVisibility, handleClonePart, handleConfirmArchive, handleConfirmRestore,
  };
}
