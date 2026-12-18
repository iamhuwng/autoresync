import { useEffect, useRef } from 'react';
import { IconArrowLeft, IconSearch } from '@tabler/icons-react';
import { useLocation } from 'react-router-dom';
import { WorkspaceLedgerLayout } from '../components/teacher-ui';
import {
  parseTeacherSearchSources,
  parseTeacherSearchTypes,
} from '../constants/routeQuerySchemas';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { useRouteQuery } from '../hooks/useRouteQuery';
import { createTeacherOriginState, readTeacherOriginState } from '../utils/teacherOriginState';
import {
  kinds,
  searchFilterSources,
  SearchRows,
  useSearchResults,
  type Kind,
  type TeacherSearchFilterSelection,
} from '../components/navigation/TeacherSearchResults';
import type { TeacherSearchGroup, TeacherSearchKind, TeacherSearchResult } from '../services/teacherGlobalSearch.service';
import './TeacherSearchPage.css';

export default function TeacherSearchPage() {
  const location = useLocation();
  const [searchQuery, setSearchQuery] = useRouteQuery('TEACHER_SEARCH');
  const { navigateTo } = useAppNavigate();
  const origin = readTeacherOriginState(location.state);
  const restored = origin?.originRoute === 'TEACHER_SEARCH' ? origin : null;
  const query = searchQuery.q || restored?.search || '';
  const multiTypes =
    searchQuery.types.length > 0
      ? searchQuery.types
      : parseTeacherSearchTypes(restored?.filters?.types);
  const sources =
    searchQuery.source.length > 0
      ? searchQuery.source
      : parseTeacherSearchSources(restored?.filters?.source);
  const rawType = searchQuery.type ?? restored?.tab;
  const kind: Kind =
    multiTypes.length === 0
      ? (kinds.find((k) => k === rawType) ?? 'All')
      : (multiTypes.length === 1 ? multiTypes[0] : 'All');
  const activeFilters: TeacherSearchFilterSelection | undefined =
    multiTypes.length > 0 || sources.length > 0
      ? {
          types: multiTypes.length > 0 ? [...multiTypes] : (kind !== 'All' ? [kind] : []),
          sources: [...sources],
        }
      : undefined;
  const limit = Number(location.state?.searchLimit ?? restored?.filters?.limit) || 25;
  const search = useSearchResults(query, kind, activeFilters);
  const viewport = useRef<HTMLDivElement>(null);
  const parent = restored
    ? readTeacherOriginState({ teacherOrigin: restored.filters?.parent ? parseParent(restored.filters.parent) : null })
    : origin;
  const lastRestoredKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!restored || lastRestoredKeyRef.current === location.key) return;
    lastRestoredKeyRef.current = location.key;
    setSearchQuery(
      {
        q: query || undefined,
        type: multiTypes.length <= 1 && kind !== 'All' ? kind : undefined,
        types: multiTypes.length > 1 ? multiTypes : undefined,
        source: sources.length > 0 ? sources : undefined,
      },
      {
        replace: true,
        preserveUnknown: false,
        state: {
          ...location.state,
          teacherOrigin: parent,
          searchLimit: limit,
          searchScroll: restored.scrollTop,
        },
      },
    );
  }, [restored, location.key]);
  useEffect(() => {
    if (!search.pending && viewport.current) viewport.current.scrollTop = location.state?.searchScroll ?? 0;
  }, [search.pending, location.key]);

  function update(
    q: string,
    type: Kind,
    rows = 25,
    scroll = 0,
    nextMultiTypes: readonly TeacherSearchKind[] = [],
    nextSources: readonly TeacherSearchGroup[] = sources,
  ) {
    setSearchQuery(
      {
        q: q || undefined,
        type: nextMultiTypes.length <= 1 && type !== 'All' ? type : undefined,
        types: nextMultiTypes.length > 1 ? nextMultiTypes : undefined,
        source: nextSources.length > 0 ? nextSources : undefined,
      },
      {
        replace: true,
        preserveUnknown: false,
        state: { ...location.state, searchLimit: rows, searchScroll: scroll },
      },
    );
  }
  function open(row: TeacherSearchResult) {
    const scrollTop = viewport.current?.scrollTop ?? 0;
    const state = createTeacherOriginState({
      originRoute: 'TEACHER_SEARCH',
      originLabel: 'Search',
      search: query,
      tab: kind,
      filters: {
        limit: String(limit),
        parent: JSON.stringify(parent),
        ...(multiTypes.length > 1 ? { types: multiTypes.join(',') } : {}),
        ...(sources.length > 0 ? { source: sources.join(',') } : {}),
      },
      scrollTop,
    });
    navigateTo(row.destination.route, row.destination.params, {
      state: { ...location.state, ...state },
    });
  }
  return <WorkspaceLedgerLayout route="TEACHER_SEARCH" pageTitle="Search" viewportRef={viewport} mainClassName="teacher-search-page">
    <div className="teacher-search-masthead">
      <button className="teacher-search-back" type="button" onClick={() => {
        search.trackAction('backToWorkspace');
        navigateTo(parent?.originRoute ?? 'TEACHER_HOME', parent?.originParams, {
          state: { ...location.state, teacherOrigin: parent },
        });
      }}><IconArrowLeft size={16}/>Back to {parent?.originLabel || 'Home'}</button>
      <span role="status">{search.count}</span>
    </div>
    <div className="teacher-search-controls">
      <label htmlFor="teacher-search-input"><IconSearch size={18} aria-hidden="true"/></label>
      <input id="teacher-search-input" aria-label="Search workspace" type="search" value={query} onChange={e=>update(e.target.value,kind,25,0,multiTypes,sources)} placeholder="Title, name, code or keyword"/>
      <div className="teacher-search-filters" role="group" aria-label="Result type">{kinds.map(option=>
        <button type="button" key={option} aria-pressed={multiTypes.length > 1 ? multiTypes.includes(option as TeacherSearchKind) : kind===option} onClick={()=>{search.trackAction('filterResults',{kind:option});update(query,option,25,0,[],sources);}}>{option}</button>)}</div>
      {sources.length > 0 && (
        <div className="teacher-search-filters" role="group" aria-label="Result source">
          {searchFilterSources.map((src) => {
            const active = sources.includes(src);
            return (
              <button
                type="button"
                key={src}
                aria-pressed={active}
                onClick={() => {
                  const nextSources = active ? sources.filter((item) => item !== src) : [...sources, src];
                  update(query, kind, 25, 0, multiTypes, nextSources);
                }}
              >
                {src}
              </button>
            );
          })}
        </div>
      )}
    </div>
    <SearchRows search={search} limit={limit} open={open}/>
    {search.results.length>limit && <button type="button" className="teacher-search-load-more" onClick={()=>{
      search.trackAction('loadMoreResults');update(query,kind,limit+25,viewport.current?.scrollTop,multiTypes,sources);
    }}>Load more</button>}
  </WorkspaceLedgerLayout>;
}

function parseParent(value:string): unknown {
  try { return JSON.parse(value); } catch { return null; }
}
