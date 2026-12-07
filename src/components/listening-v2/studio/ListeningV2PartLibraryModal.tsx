import React, { useEffect, useRef, useState } from 'react';
import { endBefore, get, limitToLast, orderByChild, query, ref } from 'firebase/database';
import { database } from '../../../services/firebase';
import {
  listMaterialSummaryPage,
  type MaterialSummary,
  type MaterialSummaryPageCursor,
} from '../../../services/materialCatalog/materialSummaryPort.service';
import {
  getListeningV2MaterialMetadata,
  getListeningV2PublishedVersion,
} from '../../../services/listening-v2/listeningV2Repository.service';
import type {
  ListeningV2Document,
  ListeningV2PartLibraryPin,
  ListeningV2PartNumber,
} from '../../../types/listeningV2.types';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';

const LIBRARY_PAGE_SIZE = 25;

const PART_FILTER_OPTIONS = [
  { key: 'all', label: 'All Parts' },
  { key: 'Part 1', label: 'Part 1' },
  { key: 'Part 2', label: 'Part 2' },
  { key: 'Part 3', label: 'Part 3' },
  { key: 'Part 4', label: 'Part 4' },
] as const;

type PartFilterKey = (typeof PART_FILTER_OPTIONS)[number]['key'];

async function fetchLibraryPartsPage(
  scope: 'owned' | 'public',
  ownerId: string,
  cursor?: MaterialSummaryPageCursor | null,
) {
  const pageQuery = scope === 'public'
    ? { scope: 'public' as const, surfaceFamily: 'listening-part' as const, materialKind: 'listening-v2-part' as const }
    : { scope: 'owned' as const, ownerId, surfaceFamily: 'listening-part' as const, materialKind: 'listening-v2-part' as const };
  return listMaterialSummaryPage(pageQuery, {
    readPage: async (path, limit, pageCursor) => {
      const target = ref(database, path);
      const q = pageCursor
        ? query(target, orderByChild('updatedAt'), endBefore(pageCursor.updatedAt, pageCursor.materialId), limitToLast(limit))
        : query(target, orderByChild('updatedAt'), limitToLast(limit));
      return (await get(q)).val();
    },
  }, { limit: LIBRARY_PAGE_SIZE, cursor: cursor ?? undefined });
}

function usePartLibraryLoader(open: boolean, ownerId: string, scope: 'owned' | 'public') {
  const [rows, setRows] = useState<readonly MaterialSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<MaterialSummaryPageCursor | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestGenRef = useRef(0);

  useEffect(() => {
    const gen = ++requestGenRef.current;
    if (!open || !ownerId) return;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setNextCursor(null);
    void fetchLibraryPartsPage(scope, ownerId)
      .then((page) => {
        if (requestGenRef.current !== gen) return;
        setRows(page.rows.filter((row) => row.lifecycleState === 'active' && Boolean(row.sourceSnapshotVersionId)));
        setNextCursor(page.hasMore ? page.cursor : null);
      })
      .catch(() => {
        if (requestGenRef.current !== gen) return;
        setRows([]);
        setNextCursor(null);
        setError('Could not load Listening Parts from the library.');
      })
      .finally(() => { if (requestGenRef.current === gen) setLoading(false); });
    return () => { requestGenRef.current += 1; };
  }, [open, ownerId, scope]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    const gen = requestGenRef.current;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await fetchLibraryPartsPage(scope, ownerId, nextCursor);
      if (requestGenRef.current !== gen) return;
      const activeRows = page.rows.filter((r) => r.lifecycleState === 'active' && Boolean(r.sourceSnapshotVersionId));
      setRows((prev) => [...prev, ...activeRows.filter((item) => !prev.some((p) => p.materialId === item.materialId))]);
      setNextCursor(page.hasMore ? page.cursor : null);
    } catch {
      if (requestGenRef.current === gen) setError('Could not load more Listening Parts.');
    } finally {
      if (requestGenRef.current === gen) setLoadingMore(false);
    }
  }

  return { rows, nextCursor, loading, loadingMore, error, setError, loadMore };
}

interface ListeningV2PartLibraryModalProps {
  readonly open: boolean;
  readonly ownerId: string;
  readonly targetSlot: ListeningV2PartNumber;
  readonly onClose: () => void;
  readonly onInsert: (partDoc: ListeningV2Document, pin: ListeningV2PartLibraryPin) => void;
}

function PartLibraryItem({ row, targetSlot, inserting, onSelect }: {
  row: MaterialSummary;
  targetSlot: ListeningV2PartNumber;
  inserting: boolean;
  onSelect: () => void;
}) {
  return (
    <li
      className="lisv2-studio-row lisv2-studio-subcard"
      style={{ justifyContent: 'space-between', overflowWrap: 'anywhere' }}
    >
      <div>
        <div style={{ fontWeight: 600 }}>{row.title}</div>
        <div style={{ fontSize: '0.82rem', color: 'var(--studio-muted)' }}>
          {row.sourceOrderDisplay ? `${row.sourceOrderDisplay} · ` : ''}
          {row.questionCount ?? 0} questions · {row.visibility === 'public' ? 'Public' : 'Private'}
        </div>
      </div>
      <button type="button" className="lisv2-studio-btn lisv2-studio-btn-primary" disabled={inserting} onClick={onSelect}>
        {inserting ? 'Inserting…' : `Use in Part ${targetSlot}`}
      </button>
    </li>
  );
}

function LibraryScopeBar({ scope, search, partFilter, onScopeChange, onSearchChange, onPartFilterChange }: {
  scope: 'owned' | 'public';
  search: string;
  partFilter: PartFilterKey;
  onScopeChange: (next: 'owned' | 'public') => void;
  onSearchChange: (next: string) => void;
  onPartFilterChange: (next: PartFilterKey) => void;
}) {
  return (
    <div style={{ display: 'grid', gap: '0.5rem', marginBottom: '0.75rem' }}>
      <div className="lisv2-studio-row">
        <button type="button" className={`lisv2-studio-btn ${scope === 'owned' ? 'lisv2-studio-btn-primary' : ''}`} onClick={() => onScopeChange('owned')}>
          My Parts
        </button>
        <button type="button" className={`lisv2-studio-btn ${scope === 'public' ? 'lisv2-studio-btn-primary' : ''}`} onClick={() => onScopeChange('public')}>
          Public Parts
        </button>
        <input
          type="search"
          className="lisv2-studio-input"
          aria-label="Search library Listening Parts"
          placeholder="Search Parts…"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          style={{ flex: '1 1 8rem', minInlineSize: '8rem' }}
        />
      </div>
      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }} role="group" aria-label="Filter by IELTS Part">
        {PART_FILTER_OPTIONS.map((opt) => (
          <button
            key={opt.key}
            type="button"
            className={`lisv2-studio-btn ${partFilter === opt.key ? 'lisv2-studio-btn-primary' : ''}`}
            aria-pressed={partFilter === opt.key}
            onClick={() => onPartFilterChange(opt.key)}
            style={{ fontSize: '0.8rem', padding: '0.25rem 0.6rem' }}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export const ListeningV2PartLibraryModal: React.FC<ListeningV2PartLibraryModalProps> = ({
  open, ownerId, targetSlot, onClose, onInsert,
}) => {
  const [scope, setScope] = useState<'owned' | 'public'>('owned');
  const [insertingId, setInsertingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [partFilter, setPartFilter] = useState<PartFilterKey>('all');
  const loader = usePartLibraryLoader(open, ownerId, scope);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: open, containerRef: dialogRef, onClose });

  if (!open) return null;

  const q = search.trim().toLowerCase();
  const filtered = loader.rows.filter((row) =>
    (partFilter === 'all' || row.sourceOrderDisplay === partFilter) &&
    (!q || row.title.toLowerCase().includes(q)));

  async function handleSelect(row: MaterialSummary) {
    if (!row.sourceSnapshotVersionId) return;
    setInsertingId(row.materialId);
    loader.setError(null);
    try {
      const liveMeta = await getListeningV2MaterialMetadata(row.materialId);
      const isOwned = liveMeta?.ownerId === ownerId;
      const isPublicLatest = liveMeta?.visibility === 'public' && liveMeta?.latestVersionId === row.sourceSnapshotVersionId;
      if (!liveMeta || liveMeta.materialKind !== 'listening-v2-part' || liveMeta.state !== 'published' || (!isOwned && !isPublicLatest)) {
        throw new Error('This Listening Part is archived or no longer available to insert.');
      }
      const version = await getListeningV2PublishedVersion(row.sourceSnapshotVersionId);
      if (!version) throw new Error('Published Part version could not be loaded.');
      onInsert(version.document, {
        partMaterialId: row.materialId,
        versionId: version.versionId,
        versionNumber: version.versionNumber,
      });
      onClose();
    } catch (err) {
      loader.setError(err instanceof Error ? err.message : 'Unable to insert Listening Part.');
    } finally {
      setInsertingId(null);
    }
  }

  return (
    <div className="lisv2-studio-backdrop" role="presentation" onClick={onClose}>
      <div
        ref={dialogRef}
        className="lisv2-studio-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Insert Listening Part into Part ${targetSlot}`}
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '38rem', width: '100%' }}
      >
        <div className="lisv2-studio-modal-header">
          <h2 style={{ margin: 0 }}>Insert Part from Library (Slot {targetSlot})</h2>
          <button type="button" className="lisv2-studio-btn" onClick={onClose}>Close</button>
        </div>
        <LibraryScopeBar
          scope={scope}
          search={search}
          partFilter={partFilter}
          onScopeChange={setScope}
          onSearchChange={setSearch}
          onPartFilterChange={setPartFilter}
        />
        {loader.error && <p role="alert" style={{ color: 'var(--studio-danger)', margin: '0.5rem 0' }}>{loader.error}</p>}
        {loader.loading && <p role="status" style={{ color: 'var(--studio-muted)' }}>Loading Listening Parts…</p>}
        {!loader.loading && !filtered.length && (
          <p style={{ color: 'var(--studio-muted)' }}>No active Listening Parts found in this scope.</p>
        )}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, maxHeight: '20rem', overflowY: 'auto', display: 'grid', gap: '0.5rem' }}>
          {filtered.map((row) => (
            <PartLibraryItem
              key={row.materialId}
              row={row}
              targetSlot={targetSlot}
              inserting={insertingId === row.materialId}
              onSelect={() => { void handleSelect(row); }}
            />
          ))}
        </ul>
        {loader.nextCursor && (
          <div style={{ marginTop: '0.75rem', display: 'flex', justifyContent: 'center' }}>
            <button type="button" className="lisv2-studio-btn" disabled={loader.loadingMore} onClick={() => { void loader.loadMore(); }}>
              {loader.loadingMore ? 'Loading more…' : 'Load more'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
