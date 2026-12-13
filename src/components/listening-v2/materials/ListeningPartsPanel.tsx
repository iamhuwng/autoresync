import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MaterialSummary } from '../../../services/materialCatalog/materialSummaryPort.service';
import { listeningV2AssignmentIntent } from '../../../services/listening-v2/listeningV2AssignmentIntent';
import type { ArchivedListeningPartRow } from '../../../services/listening-v2/listeningV2ArchiveClient';
import { HomeworkAssignmentFlow } from '../../homework/HomeworkAssignmentFlow';
import { Card } from '../../modern';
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

function filterListeningParts<Row extends { title: string; sourceOrderDisplay?: string | null }>(
  rows: readonly Row[], search: string, partFilter: PartFilterKey,
) {
  const query = search.trim().toLowerCase();
  return rows.filter((row) =>
    (partFilter === 'all' || row.sourceOrderDisplay === partFilter)
    && (!query || row.title.toLowerCase().includes(query)));
}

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
      className="listening-part-filter-chips"
      role="group"
      aria-label="Filter Listening Parts by IELTS Part"
    >
      {PART_FILTER_CHIPS.map((chip) => (
        <button
          key={chip.key}
          type="button"
          className={`listening-part-filter-chip${partFilter === chip.key ? ' listening-part-filter-chip--active' : ''}`}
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
    <div className="teacher-materials-controls">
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

function ListeningPartsStatusView({
  loading, failed, isEmpty, scope, onRetry,
}: {
  loading: boolean;
  failed: boolean;
  isEmpty: boolean;
  scope: ListeningPartScope;
  onRetry: () => void;
}) {
  if (loading && isEmpty && !failed) {
    return (
      <div className="materials-collection-loading" role="status">
        <span className="materials-collection-loading__spinner" aria-hidden="true" />
        <span>Loading Listening Parts...</span>
      </div>
    );
  }
  if (failed) {
    return (
      <Card variant="glass" className="materials-collection-message">
        <h3 className="materials-collection-message__title is-error" role="alert">Could not load Listening Parts.</h3>
        <p>Please try again in a moment.</p>
        <button type="button" onClick={onRetry}>Retry</button>
      </Card>
    );
  }
  if (!loading && isEmpty) {
    return (
      <Card variant="glass" className="materials-collection-message">
        <h3 className="materials-collection-message__title">
          {scope === 'archived' ? 'No archived Listening Parts found.' : 'No Listening Parts found in this view.'}
        </h3>
        <p>{scope === 'archived' ? 'Archived Listening Parts will appear here.' : 'Try another search, part filter, or scope.'}</p>
      </Card>
    );
  }
  return null;
}

interface ListeningPartsExtendedState {
  hasLoadedMore: boolean;
  loadingMore: boolean;
  collapseToFirstPage: () => void;
}

function useSyncListeningExtendedState(
  onExtendedStateChange: ((state: ListeningPartsExtendedState) => void) | undefined,
  state: ListeningPartsExtendedState,
) {
  const { hasLoadedMore, loadingMore, collapseToFirstPage } = state;
  const callbackRef = useRef(onExtendedStateChange);
  callbackRef.current = onExtendedStateChange;

  useEffect(() => {
    callbackRef.current?.({ hasLoadedMore, loadingMore, collapseToFirstPage });
  }, [collapseToFirstPage, hasLoadedMore, loadingMore]);

  useEffect(() => () => {
    callbackRef.current?.({ hasLoadedMore: false, loadingMore: false, collapseToFirstPage: () => {} });
  }, []);
}

interface ListeningPartsPanelProps {
  ownerId?: string;
  testTypeId?: string | null;
  onSelect?: (row: MaterialSummary) => void;
  onOpenMasterDraftModal?: (testId: string) => void;
  getScrollRoot?: () => HTMLElement | null;
  onLoadMore?: (source: 'scroll' | 'wheel') => void;
  onExtendedStateChange?: (state: ListeningPartsExtendedState) => void;
}

export default function ListeningPartsPanel({
  ownerId, testTypeId = null, onSelect, onOpenMasterDraftModal, getScrollRoot, onLoadMore, onExtendedStateChange,
}: ListeningPartsPanelProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);
  const [scope, setScope] = useState<ListeningPartScope>('private');
  const [search, setSearch] = useState('');
  const [partFilter, setPartFilter] = useState<PartFilterKey>('all');
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const panelRef = useRef<HTMLDivElement>(null);

  const data = useListeningPartsData(ownerId ?? '', scope, testTypeId);
  useSyncListeningExtendedState(onExtendedStateChange, {
    hasLoadedMore: data.hasLoadedMore,
    loadingMore: data.loading && data.rows.length > 0,
    collapseToFirstPage: data.collapseToFirstPage,
  });

  const visibleActiveRows = useMemo(
    () => filterListeningParts(data.rows, search, partFilter),
    [data.rows, search, partFilter],
  );
  const visibleArchivedRows = useMemo(
    () => filterListeningParts(data.archivedRows, search, partFilter),
    [data.archivedRows, search, partFilter],
  );

  useEffect(() => {
    if (onSelect || scope === 'archived') { setSelectedIds([]); return; }
    const visibleSet = new Set(visibleActiveRows.map((r) => r.materialId));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => visibleSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [onSelect, scope, visibleActiveRows]);

  const visibleById = new Map(visibleActiveRows.map((row) => [row.materialId, row]));
  const selectedRows = selectedIds.map((id) => visibleById.get(id)).filter((row) => row !== undefined);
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

  const clearSelection = () => {
    const selectedRow = panelRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"].material-list-row__title');
    trackAction('teacher_materials_selection_cleared', { tab: 'listening-part' });
    setSelectedIds([]);
    selectedRow?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={panelRef}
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
      <ListeningPartsStatusView
        loading={data.loading}
        failed={data.failed}
        isEmpty={listRows.length === 0}
        scope={scope}
        onRetry={() => data.reload()}
      />

      {listRows.length > 0 && (
        <MaterialListView rows={listRows} actionLayout={onSelect ? 'inline' : 'ledger'} showLoadedCount={false} />
      )}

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
          onClear={clearSelection}
        />
      )}

      {scope !== 'archived' && data.cursor && (
        <MaterialPagination count={listRows.length} hasMore={Boolean(data.cursor)} loading={data.loading}
          scopeKey={`${ownerId}:${scope}:${testTypeId ?? ''}`} getScrollRoot={getScrollRoot}
          onLoadMore={(source: 'scroll' | 'wheel') => {
            onLoadMore?.(source);
            data.reload(data.cursor);
          }} />
      )}

      {!onSelect && (
        <ListeningPartsOverlays ownerId={ownerId} actions={actions} onClearSelection={() => setSelectedIds([])} />
      )}
    </div>
  );
}
