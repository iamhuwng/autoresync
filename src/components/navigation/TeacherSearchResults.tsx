import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import {
  loadTeacherGlobalSearchIndex,
  rankTeacherSearchResults,
  clearTeacherGlobalSearchCache,
  getTeacherSearchSnapshot,
  subscribeTeacherSearch,
  type TeacherSearchGroup,
  type TeacherSearchKind,
  type TeacherSearchResult,
} from '../../services/teacherGlobalSearch.service';

export const kinds = ['All', 'Materials', 'Homework', 'Classes', 'Courses', 'Students'] as const;
export type Kind = TeacherSearchKind | 'All';

export const searchFilterTypes: readonly TeacherSearchKind[] = ['Materials', 'Homework', 'Classes', 'Courses', 'Students'];
export const searchFilterSources: readonly TeacherSearchGroup[] = ['Your work', 'Public Library'];

export interface TeacherSearchFilterSelection {
  readonly types: readonly TeacherSearchKind[];
  readonly sources: readonly TeacherSearchGroup[];
}

export const EMPTY_SEARCH_FILTERS: TeacherSearchFilterSelection = {
  types: [],
  sources: [],
};

const normalizeFold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();

export function highlightSearchMatch(text: string, query?: string): ReactNode {
  const trimmed = query?.trim();
  if (!trimmed || !text) return text;
  const normQuery = normalizeFold(trimmed);
  if (!normQuery) return text;

  let normText = '';
  const map: { start: number; end: number }[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const folded = normalizeFold(ch);
    if (!folded) {
      if (map.length > 0) map[map.length - 1].end = i + 1;
      continue;
    }
    for (let j = 0; j < folded.length; j += 1) {
      normText += folded[j];
      map.push({ start: i, end: i + 1 });
    }
  }

  const matchIdx = normText.indexOf(normQuery);
  if (matchIdx === -1) return text;
  const start = map[matchIdx]?.start ?? 0;
  const end = map[matchIdx + normQuery.length - 1]?.end ?? text.length;

  return (
    <>
      {start > 0 ? text.slice(0, start) : null}
      <mark>{text.slice(start, end)}</mark>
      {end < text.length ? text.slice(end) : null}
    </>
  );
}

export function searchRowKey(row: Pick<TeacherSearchResult, 'kind' | 'id'>): string {
  return `${row.kind}:${row.id}`;
}

export function groupDisplayedSearchRows(results: readonly TeacherSearchResult[], limit: number) {
  const quick = limit === 5;
  const shown = results.slice(0, limit);
  const groups: { group: TeacherSearchGroup; rows: TeacherSearchResult[] }[] = [];
  const orderedRows: TeacherSearchResult[] = [];
  for (const group of searchFilterSources) {
    const rows = shown.filter(row => row.group === group);
    if (!rows.length) continue;
    const ordered = quick
      ? [...new Set(rows.map(row => row.kind))].flatMap(type => rows.filter(row => row.kind === type))
      : rows;
    groups.push({ group, rows: ordered });
    orderedRows.push(...ordered);
  }
  return { groups, orderedRows, shownCount: shown.length };
}

export function useSearchResults(query: string, kind: Kind, filters?: TeacherSearchFilterSelection) {
  const { user, primaryRole, activeRole, isActive, loading: authLoading } = useAuth();
  const uid = !authLoading && isActive && primaryRole === 'teacher' && activeRole === 'teacher' ? user?.uid : undefined;
  const { trackAction } = useFeatureTracking(FEATURE_IDS.teacherSearch, { trackPageView: false });
  const [attempt, setAttempt] = useState(0);
  // A finder retry can revoke rows in the underlying results page too.
  const current = useSyncExternalStore(subscribeTeacherSearch, () => getTeacherSearchSnapshot(uid));
  const [snapshot, setSnapshot] = useState<{ uid: string; attempt: number }>();
  useEffect(() => {
    if (!uid) {
      if (!authLoading) clearTeacherGlobalSearchCache();
      setSnapshot(undefined);
      return;
    }
    let active = true;
    loadTeacherGlobalSearchIndex(uid, { userId: uid, userRole: 'teacher', activeRole: 'teacher', roles: ['teacher'], isActive }, attempt > 0)
      .catch(() => undefined)
      .then(() => { if (active) setSnapshot({ uid, attempt }); });
    return () => { active = false; };
  }, [uid, primaryRole, activeRole, isActive, authLoading, attempt]);
  const pending = authLoading || (uid && (snapshot?.uid !== uid || snapshot?.attempt !== attempt));
  const index = uid && !pending ? current : undefined;
  const sourceFiltered = useMemo(() => {
    const ranked = rankTeacherSearchResults(index?.results ?? [], query, filters ? 'All' : kind);
    if (!filters || !filters.sources.length) return ranked;
    return ranked.filter(row => filters.sources.includes(row.group));
  }, [index, query, kind, filters]);
  const typeCounts = useMemo(() => {
    const counts: Record<Kind, number> = {
      All: sourceFiltered.length,
      Materials: 0,
      Homework: 0,
      Classes: 0,
      Courses: 0,
      Students: 0,
    };
    for (const row of sourceFiltered) {
      counts[row.kind] += 1;
    }
    return counts;
  }, [sourceFiltered]);
  const results = useMemo(() => {
    if (!filters || !filters.types.length) return sourceFiltered;
    return sourceFiltered.filter(row => filters.types.includes(row.kind));
  }, [sourceFiltered, filters]);
  const denied = index?.deniedSources ?? [];
  const failed = index?.unavailableSources.filter(source => !denied.includes(source)) ?? [];
  const warning = pending ? '' : !uid ? 'Search requires an active teacher account.' : !index ? 'Search could not load.' :
    [denied.length ? 'Access lost for ' + denied.join(', ') + '.' : '',
      failed.length ? 'Could not refresh ' + failed.join(', ') + '. Results may be incomplete.' : ''].filter(Boolean).join(' ');
  const count = pending ? 'Searching your workspace…' : warning && !results.length ? 'Search unavailable' :
    results.length + (results.length === 1 ? ' match' : ' matches') + (warning ? ' available' : '');
  return {
    results,
    typeCounts,
    count,
    trackAction,
    pending,
    warning,
    retry: () => { trackAction('retrySearch'); setAttempt(n => n + 1); },
  };
}

export function SearchRows({
  search,
  limit,
  open,
  activeRowKey,
  rowIdPrefix,
  listboxId,
  onHoverRow,
  query,
  onReset,
}: {
  search: ReturnType<typeof useSearchResults>;
  limit: number;
  open: (row: TeacherSearchResult) => void;
  activeRowKey?: string;
  rowIdPrefix?: string;
  listboxId?: string;
  onHoverRow?: (rowKey: string) => void;
  query?: string;
  onReset?: () => void;
}) {
  const { results, pending, warning, retry } = search;
  const quick = limit === 5;
  const { groups, shownCount } = useMemo(() => groupDisplayedSearchRows(results, limit), [results, limit]);
  const useListbox = quick && Boolean(listboxId);
  const trimmedQuery = query?.trim();

  return (
    <div
      id={listboxId}
      role={useListbox ? 'listbox' : undefined}
      aria-label={useListbox ? 'Search results' : undefined}
      className={quick ? 'teacher-global-search-results' : 'teacher-search-groups'}
    >
      {warning && (
        <div className={quick ? 'teacher-global-search-warning' : 'teacher-search-state teacher-search-warning'} role="alert">
          <span>{warning}</span> <button type="button" onClick={retry}>Retry</button>
        </div>
      )}
      {pending && !shownCount && (
        <div className="teacher-search-loading" aria-hidden="true">
          <div className="teacher-search-skeleton-row"><span className="teacher-search-skeleton-badge" /><div className="teacher-search-skeleton-lines"><span /><span /></div></div>
          <div className="teacher-search-skeleton-row"><span className="teacher-search-skeleton-badge" /><div className="teacher-search-skeleton-lines"><span /><span /></div></div>
          <div className="teacher-search-skeleton-row"><span className="teacher-search-skeleton-badge" /><div className="teacher-search-skeleton-lines"><span /><span /></div></div>
        </div>
      )}
      {!pending && !warning && !shownCount && (
        quick ? (
          <div className="teacher-search-empty-state">
            <p className="teacher-search-empty-title">
              {trimmedQuery ? `No matches for "${trimmedQuery}"` : 'No matches'}
            </p>
            <p className="teacher-search-empty-sub">Try a different name, code, or filter.</p>
            {onReset && (
              <button type="button" className="teacher-search-empty-reset" onClick={onReset}>
                Reset search
              </button>
            )}
          </div>
        ) : (
          <p className="teacher-search-empty">No matches. Try a different name, code or filter.</p>
        )
      )}
      {groups.map(({ group, rows }) => (
        <section
          key={group}
          data-group={group === 'Your work' ? 'your-work' : 'public-library'}
          role={useListbox ? 'group' : undefined}
          aria-label={useListbox ? group : undefined}
        >
          <div className="teacher-search-group-head">
            <h3>{group}</h3>
            <span className="teacher-search-group-count" aria-hidden="true">{rows.length}</span>
          </div>
          <ul role={useListbox ? 'presentation' : undefined}>
            {rows.map(row => {
              const key = searchRowKey(row);
              const isActive = activeRowKey === key;
              const optionId = rowIdPrefix ? `${rowIdPrefix}-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}` : undefined;
              return (
                <li key={key} role={useListbox ? 'presentation' : undefined}>
                  <button
                    id={optionId}
                    type="button"
                    role={useListbox ? 'option' : undefined}
                    aria-selected={useListbox ? isActive : undefined}
                    data-active={isActive ? 'true' : undefined}
                    onMouseEnter={onHoverRow ? () => onHoverRow(key) : undefined}
                    onClick={() => {
                      search.trackAction('openResult', { kind: row.kind });
                      open(row);
                    }}
                  >
                    <b data-kind={row.kind.toLowerCase()}>{row.kind}</b>
                    <div>
                      <strong>{quick ? highlightSearchMatch(row.title, trimmedQuery) : row.title}</strong>
                      {row.context && <span>{quick ? highlightSearchMatch(row.context, trimmedQuery) : row.context}</span>}
                    </div>
                    {row.public && group === 'Your work' && <em>Public</em>}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
