import React, { useEffect, useMemo, useState } from 'react';
import type { MaterialSummary } from '../../../services/materialCatalog/materialSummaryPort.service';
import { listeningV2AssignmentIntent } from '../../../services/listening-v2/listeningV2AssignmentIntent';
import type { ArchivedListeningPartRow } from '../../../services/listening-v2/listeningV2ArchiveClient';
import { HomeworkAssignmentFlow } from '../../homework/HomeworkAssignmentFlow';
import { Button, Card } from '../../modern';
import MaterialListView from '../../modern/MaterialListView';
import MaterialPagination from '../../modern/MaterialPagination';
import SearchFilterBar from '../../modern/SearchFilterBar';
import { ListeningV2PreviewOverlay } from '../studio/ListeningV2PreviewOverlay';
import {
  ListeningPartArchiveModal,
  ListeningPartRestoreModal,
  ListeningPartsBulkToolbar,
} from './ListeningPartModals';
import { buildActiveListeningPartRow, buildArchivedListeningPartRow } from './ListeningPartsRowBuilder';
import {
  useListeningPartsActions,
  useListeningPartsData,
  type ListeningPartScope,
} from './useListeningPartsPanel';
import { FEATURE_IDS } from '../../../config/featureRegistry';
import { useFeatureTracking } from '../../../hooks/useFeatureTracking';
import { prefetchListeningV2Studio } from '../../../utils/prefetchListeningV2Studio';

type PartFilterKey = 'all' | 'Part 1' | 'Part 2' | 'Part 3' | 'Part 4';

const PART_FILTER_CHIPS: readonly { key: PartFilterKey; label: string }[] = [
  { key: 'all', label: 'All Parts' },
  { key: 'Part 1', label: 'Part 1' },
  { key: 'Part 2', label: 'Part 2' },
  { key: 'Part 3', label: 'Part 3' },
  { key: 'Part 4', label: 'Part 4' },
];

function ListeningPartsHeaderToolbar(props: {
  onSelect?: (row: MaterialSummary) => void;
  search: string;
  onSearchChange: (value: string) => void;
  scope: ListeningPartScope;
  onScopeChange: (next: ListeningPartScope) => void;
  partFilter: PartFilterKey;
  onPartFilterChange: (next: PartFilterKey) => void;
  testTypeId: string | null;
  onCreateNew: () => void;
}) {
  const {
    onSelect, search, onSearchChange, scope, onScopeChange,
    partFilter, onPartFilterChange, testTypeId, onCreateNew,
  } = props;

  const chips = (
    <div
      style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.6rem' }}
      role="group"
      aria-label="Filter Listening Parts by IELTS Part"
    >
      {PART_FILTER_CHIPS.map((chip) => (
        <button
          key={chip.key}
          type="button"
          className={`material-list-row__action ${partFilter === chip.key ? 'material-list-row__action--primary' : 'material-list-row__action--secondary'}`}
          aria-pressed={partFilter === chip.key}
          onClick={() => onPartFilterChange(chip.key)}
        >
          {chip.label}
        </button>
      ))}
    </div>
  );

  if (onSelect) {
    return (
      <div className="mb-3">
        <input
          type="search"
          aria-label="Search Listening Parts"
          placeholder="Search Listening Parts..."
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '8px', border: '1px solid #cbd5e1' }}
        />
        {chips}
      </div>
    );
  }

  return (
    <Card variant="glass" hover={false} className="teacher-materials-search-card">
      <div className="teacher-materials-search-card__body">
        <SearchFilterBar
          searchTerm={search}
          onSearchChange={onSearchChange}
          contentFilter="listening-part"
          showCreateButton
          createLabel="+ New Listening Part"
          onCreateNew={onCreateNew}
          visibilityScope={scope}
          onVisibilityScopeChange={(next: ListeningPartScope) => onScopeChange(next)}
          visibilityLabel="Listening Parts scope"
          visibilityScopeOptions={[
            { value: 'private', label: 'My Parts' },
            { value: 'public', label: 'Public' },
            { value: 'archived', label: 'Archive' },
          ]}
          activeTestTypeId={testTypeId}
        />
        {chips}
      </div>
    </Card>
  );
}

function ListeningPartsOverlays(props: {
  ownerId: string;
  actions: ReturnType<typeof useListeningPartsActions>;
  onClearSelection: () => void;
}) {
  const { ownerId, actions, onClearSelection } = props;
  return (
    <>
      <ListeningV2PreviewOverlay
        open={Boolean(actions.previewTarget)}
        publishedTarget={actions.previewTarget}
        onClose={() => actions.setPreviewTarget(null)}
      />
      <ListeningPartArchiveModal
        open={actions.archiveTargets.length > 0}
        targets={actions.archiveTargets}
        ownerId={ownerId}
        submitting={actions.archivingBatch}
        onConfirm={() => { void actions.handleConfirmArchive(); }}
        onClose={() => actions.setArchiveTargets([])}
      />
      <ListeningPartRestoreModal
        open={Boolean(actions.restoreTarget)}
        title={actions.restoreTarget?.title ?? ''}
        defaultVisibility={actions.restoreTarget?.archivedFromVisibility ?? actions.restoreTarget?.visibility ?? 'private'}
        submitting={Boolean(actions.restoreTarget && actions.busyMaterialId === actions.restoreTarget.materialId)}
        onConfirm={(vis) => { void actions.handleConfirmRestore(vis); }}
        onClose={() => actions.setRestoreTarget(null)}
      />
      <HomeworkAssignmentFlow
        intent={actions.hwIntent}
        onFinish={(result) => {
          actions.setHwIntent(null);
          if (result.status === 'committed') onClearSelection();
        }}
      />
    </>
  );
}

function buildPanelListRows(params: {
  ownerId: string;
  scope: ListeningPartScope;
  visibleActiveRows: readonly MaterialSummary[];
  visibleArchivedRows: readonly ArchivedListeningPartRow[];
  selectedIds: readonly string[];
  setSelectedIds: React.Dispatch<React.SetStateAction<readonly string[]>>;
  onSelect?: (row: MaterialSummary) => void;
  actions: ReturnType<typeof useListeningPartsActions>;
  trackAction: (action: string, meta?: Record<string, unknown>) => void;
}) {
  const { ownerId, scope, visibleActiveRows, visibleArchivedRows, selectedIds, setSelectedIds, onSelect, actions, trackAction } = params;
  if (scope === 'archived') {
    return visibleArchivedRows.map((row) => buildArchivedListeningPartRow(row, {
      busyMaterialId: actions.busyMaterialId,
      onPreview: (target) => {
        trackAction('teacher_materials_listening_part_preview', { materialId: target.materialId, scope: 'archived' });
        actions.setPreviewTarget({ testId: target.materialId, versionId: target.versionId, title: target.title });
      },
      onRestore: (target) => actions.setRestoreTarget(target),
    }));
  }
  return visibleActiveRows.map((row) => buildActiveListeningPartRow(row, {
    ownerId,
    busyMaterialId: actions.busyMaterialId,
    onSelect,
    selected: selectedIds.includes(row.materialId),
    onToggleSelect: (id) => setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])),
    onPreview: (target) => {
      trackAction('teacher_materials_listening_part_preview', { materialId: target.materialId, scope });
      actions.setPreviewTarget({ testId: target.materialId, versionId: target.versionId, title: target.title });
    },
    onEdit: (target) => {
      trackAction('teacher_materials_listening_part_edit', { materialId: target.materialId });
      actions.navigateTo('TEACHER_LISTENING_V2_DRAFT', { testId: target.materialId }, { reason: 'listening_part_edit' });
    },
    onArchive: (target) => actions.setArchiveTargets([{ materialId: target.materialId, title: target.title }]),
    onAssign: (target) => {
      if (onSelect) { onSelect(target); return; }
      trackAction('teacher_materials_listening_part_assign', { materialId: target.materialId });
      actions.setHwIntent(listeningV2AssignmentIntent({
        id: target.materialId, version: target.sourceSnapshotVersionId!, title: target.title,
      }));
    },
    onToggleVisibility: (target) => { void actions.handleToggleVisibility(target); },
    onClone: !onSelect ? (target) => { void actions.handleClonePart(target); } : undefined,
  }));
}

export default function ListeningPartsPanel({
  ownerId,
  testTypeId = null,
  onSelect,
  onOpenMasterDraftModal,
}: {
  ownerId?: string;
  testTypeId?: string | null;
  onSelect?: (row: MaterialSummary) => void;
  onOpenMasterDraftModal?: (testId: string) => void;
}) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);
  const [scope, setScope] = useState<ListeningPartScope>('private');
  const [search, setSearch] = useState('');
  const [partFilter, setPartFilter] = useState<PartFilterKey>('all');
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);

  const data = useListeningPartsData(ownerId ?? '', scope, testTypeId);

  const visibleActiveRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.rows.filter((row) =>
      (partFilter === 'all' || row.sourceOrderDisplay === partFilter) &&
      (!q || row.title.toLowerCase().includes(q)));
  }, [data.rows, search, partFilter]);

  const visibleArchivedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.archivedRows.filter((row) =>
      (partFilter === 'all' || row.sourceOrderDisplay === partFilter) &&
      (!q || row.title.toLowerCase().includes(q)));
  }, [data.archivedRows, search, partFilter]);

  useEffect(() => {
    if (onSelect || scope === 'archived') { setSelectedIds([]); return; }
    const visibleSet = new Set(visibleActiveRows.map((r) => r.materialId));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => visibleSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [onSelect, scope, visibleActiveRows]);

  const visibleById = useMemo(
    () => new Map(visibleActiveRows.map((r) => [r.materialId, r])),
    [visibleActiveRows],
  );
  const selectedRows = useMemo(
    () => selectedIds.map((id) => visibleById.get(id)).filter((r): r is MaterialSummary => Boolean(r)),
    [selectedIds, visibleById],
  );
  const assignableSelected = selectedRows.filter((r) => Boolean(r.hasStudentSafeProjection && r.sourceSnapshotVersionId));
  const ownedActiveSelected = selectedRows.filter((r) => r.ownerId === ownerId);

  const actions = useListeningPartsActions({
    ownerId: ownerId ?? '', scope, selectedRows, assignableSelected, ownedActiveSelected,
    setRows: data.setRows, setArchivedRows: data.setArchivedRows, setSelectedIds, onOpenMasterDraftModal, trackAction,
  });

  if (!ownerId) return null;

  const listRows = buildPanelListRows({
    ownerId, scope, visibleActiveRows, visibleArchivedRows, selectedIds, setSelectedIds, onSelect, actions, trackAction,
  });

  return (
    <div
      data-testid="listening-parts-panel"
      onMouseEnter={prefetchListeningV2Studio}
      onFocus={prefetchListeningV2Studio}
    >
      <ListeningPartsHeaderToolbar
        onSelect={onSelect}
        search={search}
        onSearchChange={setSearch}
        scope={scope}
        onScopeChange={(next) => {
          setScope(next);
          setSelectedIds([]);
          trackAction('teacher_materials_listening_part_scope_changed', { scope: next });
        }}
        partFilter={partFilter}
        onPartFilterChange={setPartFilter}
        testTypeId={testTypeId}
        onCreateNew={() => {
          trackAction('teacher_materials_listening_part_create_new', { source: 'listening_parts_tab' });
          actions.navigateTo('TEACHER_LISTENING_V2_CREATE', {}, { query: { intent: 'part' }, reason: 'create_listening_part' });
        }}
      />
      {!onSelect && scope !== 'archived' && selectedIds.length > 0 && (
        <ListeningPartsBulkToolbar
          selectedCount={selectedIds.length}
          selectedRowsCount={selectedRows.length}
          assignableCount={assignableSelected.length}
          ownedActiveCount={ownedActiveSelected.length}
          creatingFullTest={actions.creatingFullTest}
          onAssign={actions.handleBulkAssign}
          onCreateFullTest={() => { void actions.handleBulkCreateFullTest(); }}
          onArchive={() => { void actions.handleBulkArchive(); }}
        />
      )}

      {data.failed && (
        <div role="alert" style={{ padding: '1rem', color: '#b91c1c' }}>
          Could not load Listening Parts.{' '}
          <Button variant="secondary" size="sm" onClick={() => data.reload()}>Retry</Button>
        </div>
      )}

      {!data.failed && !data.loading && listRows.length === 0 && (
        <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>
          {scope === 'archived' ? 'No archived Listening Parts found.' : 'No Listening Parts found in this view.'}
        </div>
      )}

      {listRows.length > 0 && <MaterialListView rows={listRows} />}

      {scope !== 'archived' && data.cursor && (
        <MaterialPagination hasMore={Boolean(data.cursor)} loading={data.loading} onLoadMore={() => data.reload(data.cursor)} />
      )}

      {!onSelect && (
        <ListeningPartsOverlays ownerId={ownerId} actions={actions} onClearSelection={() => setSelectedIds([])} />
      )}
    </div>
  );
}
