/* Filter menu interaction pattern adapted from @tavrixui/filter-menu (MIT, Florian Höller / adfects). */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';
import { IconAdjustmentsHorizontal, IconChevronDown, IconCheck, IconX } from '@tabler/icons-react';
import { matchPath, useLocation } from 'react-router-dom';
import { useNavigation } from '../../hooks/useNavigation';
import { ROUTES } from '../../constants/routes';
import { createTeacherOriginState, readTeacherOriginState } from '../../utils/teacherOriginState';
import type { TeacherHeaderProps } from './TeacherHeader';
import type { TeacherSearchGroup, TeacherSearchKind, TeacherSearchResult } from '../../services/teacherGlobalSearch.service';
import {
  EMPTY_SEARCH_FILTERS,
  groupDisplayedSearchRows,
  searchFilterSources,
  searchFilterTypes,
  searchRowKey,
  SearchRows,
  useSearchResults,
  type TeacherSearchFilterSelection,
} from './TeacherSearchResults';

export interface TeacherQuickFinderActions {
  getRowCount: () => number;
  openRowAt: (index: number) => void;
  submitAll: () => void;
  isFilterOpen: () => boolean;
  closeFilter: () => void;
}

type Props = Pick<TeacherHeaderProps, 'workspaceRoute' | 'pageTitle' | 'beforeNavigate'> & {
  anchor: HTMLElement | null;
  panelId: string;
  listboxId: string;
  query: string;
  filters: TeacherSearchFilterSelection;
  onFiltersChange: (next: TeacherSearchFilterSelection) => void;
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onActiveOptionIdChange: (optionId: string | undefined) => void;
  actionsRef: MutableRefObject<TeacherQuickFinderActions | null>;
  dismiss: (restoreFocus?: boolean) => void;
};

type FilterGroupId = 'types' | 'sources';

interface FilterGroupConfig {
  readonly id: FilterGroupId;
  readonly label: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
}

const FILTER_GROUPS: readonly FilterGroupConfig[] = [
  {
    id: 'types',
    label: 'Type',
    options: searchFilterTypes.map(item => ({ id: item, label: item })),
  },
  {
    id: 'sources',
    label: 'Source',
    options: searchFilterSources.map(item => ({ id: item, label: item })),
  },
];

type FilterRow =
  | { kind: 'group'; group: FilterGroupConfig; gi: number }
  | { kind: 'option'; group: FilterGroupConfig; option: { readonly id: string; readonly label: string }; gi: number; oi: number };

export function resolveTeacherSearchParentOrigin(locationState: unknown) {
  const current = readTeacherOriginState(locationState);
  if (current?.originRoute !== 'TEACHER_SEARCH') return current;
  return readTeacherOriginState({ teacherOrigin: parseOrigin(current.filters?.parent) });
}

export default function TeacherQuickFinder({
  anchor,
  panelId,
  listboxId,
  query,
  filters,
  onFiltersChange,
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
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const filterListRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const rowIdPrefix = `${uid}-opt`;
  const filterPanelId = `${uid}-filter-menu`;

  const [filterOpen, setFilterOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Set<FilterGroupId>>(() => new Set<FilterGroupId>(['types']));
  const [filterFocusKey, setFilterFocusKey] = useState<string | null>(null);

  const search = useSearchResults(query, 'All', filters);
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
    if (!activeOptionId) return;
    const node = document.getElementById(activeOptionId);
    node?.scrollIntoView?.({ block: 'nearest' });
  }, [activeOptionId]);

  useLayoutEffect(() => {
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
  }, [anchor, filterOpen]);

  const activeChips = useMemo(() => {
    const chips: { key: string; groupId: FilterGroupId; optionId: string; label: string }[] = [];
    for (const type of filters.types) {
      chips.push({ key: `types:${type}`, groupId: 'types', optionId: type, label: type });
    }
    for (const source of filters.sources) {
      chips.push({ key: `sources:${source}`, groupId: 'sources', optionId: source, label: source });
    }
    return chips;
  }, [filters]);

  const toggleFilterOption = (groupId: FilterGroupId, optionId: string) => {
    if (groupId === 'types') {
      const target = optionId as TeacherSearchKind;
      const nextTypes = filters.types.includes(target)
        ? filters.types.filter(item => item !== target)
        : [...filters.types, target];
      onFiltersChange({ ...filters, types: nextTypes });
      search.trackAction('filterResults', { kind: nextTypes.length === 1 ? nextTypes[0] : nextTypes.length === 0 ? 'All' : nextTypes.join(',') });
      return;
    }
    const target = optionId as TeacherSearchGroup;
    const nextSources = filters.sources.includes(target)
      ? filters.sources.filter(item => item !== target)
      : [...filters.sources, target];
    onFiltersChange({ ...filters, sources: nextSources });
    search.trackAction('filterResults', { source: nextSources.join(',') || 'All' });
  };

  const clearAllFilters = () => {
    if (!activeChips.length) return;
    onFiltersChange(EMPTY_SEARCH_FILTERS);
    search.trackAction('filterResults', { kind: 'All' });
  };

  const toggleGroup = (groupId: FilterGroupId) => {
    setOpenGroups(prev => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const filterRows: FilterRow[] = useMemo(
    () => FILTER_GROUPS.flatMap((group, gi) => [
      { kind: 'group', group, gi } as FilterRow,
      ...(openGroups.has(group.id)
        ? group.options.map((option, oi) => ({ kind: 'option', group, option, gi, oi }) as FilterRow)
        : []),
    ]),
    [openGroups],
  );

  const keyOfFilterRow = (row: FilterRow) => (row.kind === 'group' ? `g:${row.gi}` : `o:${row.gi}:${row.oi}`);

  const moveFilterFocus = (key: string) => {
    setFilterFocusKey(key);
    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(key) : key;
    filterListRef.current?.querySelector<HTMLElement>(`[data-key="${escaped}"]`)?.focus();
  };

  const handleFilterMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      setFilterOpen(false);
      filterTriggerRef.current?.focus();
      return;
    }
    const targetKey = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-key]')?.dataset.key ?? filterFocusKey;
    const idx = filterRows.findIndex(row => keyOfFilterRow(row) === targetKey);
    const current = filterRows[idx];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const targetIndex = idx < 0
        ? 0
        : Math.max(0, Math.min(filterRows.length - 1, idx + (event.key === 'ArrowDown' ? 1 : -1)));
      const next = filterRows[targetIndex] ?? filterRows[0];
      if (next) moveFilterFocus(keyOfFilterRow(next));
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const target = filterRows[event.key === 'Home' ? 0 : filterRows.length - 1];
      if (target) moveFilterFocus(keyOfFilterRow(target));
    } else if (current && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      const groupId = current.group.id;
      if (event.key === 'ArrowRight' && !openGroups.has(groupId)) {
        toggleGroup(groupId);
      } else if (event.key === 'ArrowLeft') {
        if (openGroups.has(groupId)) toggleGroup(groupId);
        moveFilterFocus(`g:${current.gi}`);
      }
    } else if (current && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      if (current.kind === 'group') toggleGroup(current.group.id);
      else toggleFilterOption(current.group.id, current.option.id);
    }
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
    isFilterOpen: () => filterOpen,
    closeFilter: () => {
      setFilterOpen(false);
      filterTriggerRef.current?.focus();
    },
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
          if (filterOpen) {
            setFilterOpen(false);
            filterTriggerRef.current?.focus();
          } else {
            dismiss(true);
          }
        }
      }}
    >
      <div className="teacher-search-filter-bar">
        <div className="teacher-search-filter-controls">
          <button
            ref={filterTriggerRef}
            type="button"
            className="teacher-search-filter-trigger"
            aria-expanded={filterOpen}
            aria-controls={filterPanelId}
            data-active={activeChips.length > 0 ? 'true' : undefined}
            onClick={() => setFilterOpen(prev => !prev)}
          >
            <IconAdjustmentsHorizontal size={14} stroke={1.9} aria-hidden="true" />
            <span>Filter</span>
            {activeChips.length > 0 && (
              <span className="teacher-search-filter-badge" aria-label={`${activeChips.length} active`}>
                {activeChips.length}
              </span>
            )}
          </button>

          {activeChips.map(chip => (
            <span key={chip.key} className="teacher-search-filter-chip">
              <span className="teacher-search-filter-chip-label" title={chip.label}>{chip.label}</span>
              <button
                type="button"
                className="teacher-search-filter-chip-x"
                aria-label={`Remove ${chip.label} filter`}
                onClick={() => toggleFilterOption(chip.groupId, chip.optionId)}
              >
                <IconX size={11} stroke={2.1} aria-hidden="true" />
              </button>
            </span>
          ))}

          {activeChips.length > 0 && (
            <button
              type="button"
              className="teacher-search-filter-clear"
              onClick={clearAllFilters}
            >
              Clear
            </button>
          )}
        </div>

        <p className="teacher-global-search-count" role="status">
          {search.count}
          {search.results.length > 5 && ' · Top 5 shown'}
        </p>
      </div>

      {filterOpen && (
        <div
          id={filterPanelId}
          className="teacher-search-fmc"
          role="region"
          aria-label="Filter results"
          onKeyDown={handleFilterMenuKeyDown}
        >
          <div className="teacher-search-fmc-head">
            <span className="teacher-search-fmc-title">Filter results</span>
            <button
              type="button"
              className="teacher-search-fmc-clear"
              disabled={activeChips.length === 0}
              onClick={clearAllFilters}
            >
              Clear all
            </button>
          </div>
          <div className="teacher-search-fmc-groups" ref={filterListRef}>
            {FILTER_GROUPS.map((group, gi) => {
              const isOpen = openGroups.has(group.id);
              const pickedValues: readonly string[] = group.id === 'types' ? filters.types : filters.sources;
              const pickedCount = pickedValues.length;
              const gKey = `g:${gi}`;
              return (
                <section
                  key={group.id}
                  className="teacher-search-fmc-group"
                  data-open={isOpen ? 'true' : undefined}
                >
                  <button
                    type="button"
                    className="teacher-search-fmc-group-head"
                    data-key={gKey}
                    tabIndex={filterFocusKey === gKey || (filterFocusKey === null && gi === 0) ? 0 : -1}
                    aria-expanded={isOpen}
                    aria-controls={`${uid}-fg-${gi}`}
                    onFocus={() => setFilterFocusKey(gKey)}
                    onClick={() => toggleGroup(group.id)}
                  >
                    <IconChevronDown size={13} stroke={2} className="teacher-search-fmc-chevron" aria-hidden="true" />
                    <span className="teacher-search-fmc-group-label">{group.label}</span>
                    <span className="teacher-search-fmc-group-count">{group.options.length}</span>
                    {pickedCount > 0 && (
                      <span className="teacher-search-fmc-group-picked">
                        {`${pickedCount} filter${pickedCount === 1 ? '' : 's'}`}
                      </span>
                    )}
                  </button>
                  {isOpen && (
                    <div
                      id={`${uid}-fg-${gi}`}
                      className="teacher-search-fmc-options"
                      role="group"
                      aria-label={group.label}
                    >
                      {group.options.map((option, oi) => {
                        const oKey = `o:${gi}:${oi}`;
                        const checked = pickedValues.includes(option.id);
                        return (
                          <button
                            key={option.id}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            className="teacher-search-fmc-option"
                            data-key={oKey}
                            tabIndex={filterFocusKey === oKey ? 0 : -1}
                            onFocus={() => setFilterFocusKey(oKey)}
                            onClick={() => toggleFilterOption(group.id, option.id)}
                          >
                            <span className="teacher-search-fmc-box" aria-hidden="true">
                              {checked && <IconCheck size={11} stroke={2.6} />}
                            </span>
                            <span className="teacher-search-fmc-option-label">{option.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
          <div className="teacher-search-fmc-hints" aria-hidden="true">
            <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
            <span><kbd>Space</kbd> Toggle</span>
            <span><kbd>Esc</kbd> Close</span>
          </div>
        </div>
      )}

      <SearchRows
        search={search}
        limit={5}
        open={row => void go(row)}
        activeRowKey={activeRowKey}
        rowIdPrefix={rowIdPrefix}
        listboxId={listboxId}
        onHoverRow={key => {
          const idx = orderedRows.findIndex(item => searchRowKey(item) === key);
          if (idx >= 0) onActiveIndexChange(idx);
        }}
      />

      <button
        type="button"
        className="teacher-global-search-view-all"
        onClick={() => void go()}
      >
        View all results →
      </button>
    </div>
  );
}

function parseOrigin(value?: string) {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return null; }
}
