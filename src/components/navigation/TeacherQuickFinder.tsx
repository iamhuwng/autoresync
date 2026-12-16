import { useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { IconX } from '@tabler/icons-react';
import { matchPath, useLocation } from 'react-router-dom';
import { useNavigation } from '../../hooks/useNavigation';
import { ROUTES } from '../../constants/routes';
import { createTeacherOriginState, readTeacherOriginState } from '../../utils/teacherOriginState';
import type { TeacherHeaderProps } from './TeacherHeader';
import type { TeacherSearchGroup, TeacherSearchKind, TeacherSearchResult } from '../../services/teacherGlobalSearch.service';
import {
  EMPTY_SEARCH_FILTERS,
  groupDisplayedSearchRows,
  searchRowKey,
  SearchRows,
  useSearchResults,
  type Kind,
  type TeacherSearchFilterSelection,
} from './TeacherSearchResults';

export interface TeacherQuickFinderActions {
  getRowCount: () => number;
  openRowAt: (index: number) => void;
  submitAll: () => void;
}

type Props = Pick<TeacherHeaderProps, 'workspaceRoute' | 'pageTitle' | 'beforeNavigate'> & {
  open: boolean;
  anchor: HTMLElement | null;
  panelId: string;
  listboxId: string;
  query: string;
  filters: TeacherSearchFilterSelection;
  onFiltersChange: (next: TeacherSearchFilterSelection) => void;
  onResetAll: () => void;
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onActiveOptionIdChange: (optionId: string | undefined) => void;
  actionsRef: MutableRefObject<TeacherQuickFinderActions | null>;
  dismiss: (restoreFocus?: boolean) => void;
};

const COMPACT_TYPE_PILLS: readonly Kind[] = ['All', 'Students', 'Classes', 'Courses', 'Materials', 'Homework'];

type SourceOption = {
  readonly id: 'all' | 'my' | 'public';
  readonly label: string;
  readonly value: readonly TeacherSearchGroup[];
};

const SOURCE_OPTIONS: readonly SourceOption[] = [
  { id: 'all', label: 'All', value: [] },
  { id: 'my', label: 'My', value: ['Your work'] },
  { id: 'public', label: 'Public', value: ['Public Library'] },
];

export function resolveTeacherSearchParentOrigin(locationState: unknown) {
  const current = readTeacherOriginState(locationState);
  if (current?.originRoute !== 'TEACHER_SEARCH') return current;
  return readTeacherOriginState({ teacherOrigin: parseOrigin(current.filters?.parent) });
}

export default function TeacherQuickFinder({
  open,
  anchor,
  panelId,
  listboxId,
  query,
  filters,
  onFiltersChange,
  onResetAll,
  activeIndex,
  onActiveIndexChange,
  onActiveOptionIdChange,
  actionsRef,
  dismiss,
  workspaceRoute = 'TEACHER_HOME',
  pageTitle,
  beforeNavigate,
}: Props) {
  const location = useLocation();
  const { navigateTo } = useNavigation('teacher');
  const panelRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const rowIdPrefix = `${uid}-opt`;
  const deferredQuery = useDeferredValue(query);

  const search = useSearchResults(deferredQuery, 'All', filters);
  const { orderedRows } = useMemo(() => groupDisplayedSearchRows(search.results, 5), [search.results]);

  const clampedIndex = activeIndex >= 0 && activeIndex < orderedRows.length ? activeIndex : -1;
  const activeRow = clampedIndex >= 0 ? orderedRows[clampedIndex] : undefined;
  const activeRowKey = activeRow ? searchRowKey(activeRow) : undefined;
  const activeOptionId = activeRowKey
    ? `${rowIdPrefix}-${activeRowKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`
    : undefined;

  useEffect(() => {
    onActiveOptionIdChange(activeOptionId);
  }, [activeOptionId, onActiveOptionIdChange]);

  useEffect(() => {
    if (!open || !activeOptionId) return;
    const node = document.getElementById(activeOptionId);
    node?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeOptionId]);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    function syncMetrics() {
      if (!panel) return;
      const rect = panel.getBoundingClientRect();
      if (rect.top > 0) {
        panel.style.setProperty('--search-top', `${Math.round(rect.top)}px`);
      }
    }
    syncMetrics();
    window.addEventListener('resize', syncMetrics);
    return () => { window.removeEventListener('resize', syncMetrics); };
  }, [open, anchor]);

  const activeType: Kind = filters.types.length === 1 ? filters.types[0] : 'All';
  const activeSourceId: SourceOption['id'] =
    filters.sources.length === 1
      ? filters.sources[0] === 'Your work'
        ? 'my'
        : 'public'
      : 'all';
  const hasActiveFilters = filters.types.length > 0 || filters.sources.length > 0;

  const selectType = (kind: Kind) => {
    if (kind === 'All' || (filters.types.length === 1 && filters.types[0] === kind)) {
      onFiltersChange({ ...filters, types: [] });
      search.trackAction('filterResults', { kind: 'All' });
      return;
    }
    const target = kind as TeacherSearchKind;
    onFiltersChange({ ...filters, types: [target] });
    search.trackAction('filterResults', { kind: target });
  };

  const selectSource = (option: SourceOption) => {
    onFiltersChange({ ...filters, sources: option.value });
    search.trackAction('filterResults', { source: option.value.join(',') || 'All' });
  };

  const resetFilters = () => {
    if (!hasActiveFilters) return;
    onFiltersChange(EMPTY_SEARCH_FILTERS);
    search.trackAction('filterResults', { kind: 'All' });
  };

  async function go(row?: TeacherSearchResult) {
    const previous = readTeacherOriginState(location.state);
    const parentOrigin = workspaceRoute === 'TEACHER_SEARCH'
      ? resolveTeacherSearchParentOrigin(location.state)
      : previous;
    const params = matchPath(ROUTES[workspaceRoute], location.pathname)?.params;
    const currentParams = new URLSearchParams(location.search);
    const currentQuery = currentParams.get('q') || undefined;
    const currentKind = currentParams.get('type') || undefined;
    const ownState = workspaceRoute === 'TEACHER_SEARCH'
      ? {
          originRoute: 'TEACHER_SEARCH' as const,
          originLabel: 'Search',
          search: currentQuery,
          tab: currentKind,
          filters: { limit: String(location.state?.searchLimit ?? 25), parent: JSON.stringify(parentOrigin) },
        }
      : previous?.originRoute === workspaceRoute ? previous : undefined;
    const main = anchor?.closest('.teacher-workspace-layout')?.querySelector('main');
    const directory = workspaceRoute === 'TEACHER_CLASSES' || workspaceRoute === 'TEACHER_COURSES';
    const directoryState = directory && main ? {
      search: main.querySelector<HTMLInputElement>('input[type="search"]')?.value,
      tab: main.querySelector('[role="tab"][aria-selected="true"] span')?.textContent?.trim().toLowerCase(),
      filters: {
        sort: main.querySelector<HTMLSelectElement>('select[aria-label^="Sort "]')?.value ?? 'newest',
        type: main.querySelector<HTMLSelectElement>('select[aria-label="Filter by course type"]')?.value ?? '',
      },
    } : {};
    const state = createTeacherOriginState({
      ...ownState,
      ...directoryState,
      originRoute: workspaceRoute,
      originParams: params,
      originLabel: workspaceRoute === 'TEACHER_HOME' ? 'Home' : pageTitle,
      scrollTop: anchor?.closest('.teacher-workspace-viewport')?.scrollTop,
    });
    dismiss(false);
    if (beforeNavigate && !(await beforeNavigate())) return;
    const singleKind = filters.types.length === 1 ? filters.types[0] : 'All';
    const serializedTypes = filters.types.length > 1 ? filters.types.join(',') : undefined;
    const serializedSources = filters.sources.length > 0 ? filters.sources.join(',') : undefined;
    const options = { force: true, userInitiated: true, reason: 'teacher_search', state: { ...location.state, ...state } };
    if (row) {
      navigateTo(row.destination.route, row.destination.params, options);
    } else {
      search.trackAction('openFullResults', { kind: singleKind });
      navigateTo('TEACHER_SEARCH', undefined, {
        ...options,
        state: workspaceRoute === 'TEACHER_SEARCH'
          ? { ...location.state, searchScroll: 0, searchLimit: 25 }
          : options.state,
        query: {
          q: query || undefined,
          type: singleKind === 'All' ? undefined : singleKind,
          types: serializedTypes,
          source: serializedSources,
        },
      });
    }
  }

  actionsRef.current = {
    getRowCount: () => orderedRows.length,
    openRowAt: (index: number) => {
      const target = orderedRows[index];
      if (target) {
        search.trackAction('openResult', { kind: target.kind });
        void go(target);
      }
    },
    submitAll: () => { void go(); },
  };

  useEffect(() => () => {
    actionsRef.current = null;
  }, [actionsRef]);

  return (
    <div
      ref={panelRef}
      id={panelId}
      className="teacher-global-search-panel"
      role="region"
      aria-label="Search workspace results"
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          dismiss(true);
        }
      }}
    >
      <div className="teacher-search-filter-bar">
        <div className="teacher-search-filter-pills" role="group" aria-label="Filter by type">
          {COMPACT_TYPE_PILLS.map(kind => {
            const pressed = activeType === kind;
            return (
              <button
                key={kind}
                type="button"
                className="teacher-search-type-pill"
                aria-pressed={pressed}
                onClick={() => selectType(kind)}
              >
                <span>{kind}</span>
                {pressed && !search.pending && (
                  <span className="teacher-search-type-pill-count" aria-hidden="true">
                    {search.typeCounts[kind]}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <span className="teacher-search-filter-sep" aria-hidden="true" />

        <div className="teacher-search-source-seg" role="group" aria-label="Filter by source">
          {SOURCE_OPTIONS.map(option => (
            <button
              key={option.id}
              type="button"
              className="teacher-search-source-btn"
              aria-pressed={activeSourceId === option.id}
              onClick={() => selectSource(option)}
            >
              {option.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="teacher-search-filter-reset"
          aria-label="Reset active filters"
          title="Reset filters"
          hidden={!hasActiveFilters}
          onClick={resetFilters}
        >
          <IconX size={12} stroke={2.2} aria-hidden="true" />
        </button>
      </div>

      <SearchRows
        search={search}
        limit={5}
        query={query}
        onReset={query.trim().length > 0 || hasActiveFilters ? onResetAll : undefined}
        open={row => void go(row)}
        activeRowKey={activeRowKey}
        rowIdPrefix={rowIdPrefix}
        listboxId={listboxId}
        onHoverRow={key => {
          const idx = orderedRows.findIndex(item => searchRowKey(item) === key);
          if (idx >= 0) onActiveIndexChange(idx);
        }}
      />

      <div className="teacher-search-footer">
        <div className="teacher-search-footer-meta">
          <span className="teacher-global-search-count" role="status">
            {search.count}
            {search.results.length > 5 && ' · Top 5'}
          </span>
          <span className="teacher-search-kbd-hints" aria-hidden="true">
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            <kbd>↵</kbd>
            <kbd>Esc</kbd>
          </span>
        </div>
        <button
          type="button"
          className="teacher-global-search-view-all"
          onClick={() => void go()}
        >
          View all results →
        </button>
      </div>
    </div>
  );
}

function parseOrigin(value?: string) {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return null; }
}
