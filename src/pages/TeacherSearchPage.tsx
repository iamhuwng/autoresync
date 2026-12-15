import { useEffect, useRef } from 'react';
import { IconArrowLeft, IconSearch } from '@tabler/icons-react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { WorkspaceLedgerLayout, type TeacherBreadcrumbItem } from '../components/teacher-ui';
import { useNavigation } from '../hooks/useNavigation';
import { createTeacherOriginState, readTeacherOriginState } from '../utils/teacherOriginState';
import {
  kinds,
  searchFilterSources,
  searchFilterTypes,
  SearchRows,
  useSearchResults,
  type Kind,
  type TeacherSearchFilterSelection,
} from '../components/navigation/TeacherSearchResults';
import type { TeacherSearchGroup, TeacherSearchKind, TeacherSearchResult } from '../services/teacherGlobalSearch.service';
import './TeacherSearchPage.css';

const breadcrumbs: readonly TeacherBreadcrumbItem[] = [{ label: 'Home', route: 'TEACHER_HOME' }, { label: 'Search' }];

function parseMultiTypes(raw: string | null | undefined): TeacherSearchKind[] {
  if (!raw) return [];
  const valid = new Set<string>(searchFilterTypes);
  return raw.split(',').map((item) => item.trim()).filter((item): item is TeacherSearchKind => valid.has(item));
}

function parseSources(raw: string | null | undefined): TeacherSearchGroup[] {
  if (!raw) return [];
  const valid = new Set<string>(searchFilterSources);
  return raw.split(',').map((item) => item.trim()).filter((item): item is TeacherSearchGroup => valid.has(item));
}

export default function TeacherSearchPage() {
  const location = useLocation();
  const [params,setParams] = useSearchParams();
  const {navigateTo} = useNavigation('teacher');
  const origin = readTeacherOriginState(location.state);
  const restored = origin?.originRoute==='TEACHER_SEARCH' ? origin : null;
  const query = params.get('q') ?? restored?.search ?? '';
  const multiTypes = parseMultiTypes(params.get('types') ?? restored?.filters?.types);
  const sources = parseSources(params.get('source') ?? restored?.filters?.source);
  const kind = multiTypes.length === 0
    ? (kinds.find(k=>k===(params.get('type') ?? restored?.tab)) ?? 'All')
    : (multiTypes.length === 1 ? multiTypes[0] : 'All');
  const activeFilters: TeacherSearchFilterSelection | undefined =
    multiTypes.length > 0 || sources.length > 0
      ? { types: multiTypes.length > 0 ? multiTypes : (kind !== 'All' ? [kind] : []), sources }
      : undefined;
  const limit = Number(location.state?.searchLimit ?? restored?.filters?.limit) || 25;
  const search = useSearchResults(query, kind, activeFilters);
  const viewport = useRef<HTMLDivElement>(null);
  const parent = restored ? readTeacherOriginState({teacherOrigin:restored.filters?.parent ? parseParent(restored.filters.parent) : null}) : origin;
  useEffect(()=>{
    if (!restored) return;
    const next = new URLSearchParams();
    if (query) next.set('q',query);
    if (multiTypes.length > 1) next.set('types', multiTypes.join(','));
    else if (kind!=='All') next.set('type',kind);
    if (sources.length > 0) next.set('source', sources.join(','));
    setParams(next,{replace:true,state:{...location.state,teacherOrigin:parent,searchLimit:limit,searchScroll:restored.scrollTop}});
  },[restored]);
  useEffect(()=>{
    if (!search.pending && viewport.current) viewport.current.scrollTop = location.state?.searchScroll ?? 0;
  },[search.pending,location.key]);

  function update(q:string,type:Kind,rows=25,scroll=0,nextMultiTypes: readonly TeacherSearchKind[] = [], nextSources: readonly TeacherSearchGroup[] = sources) {
    const next = new URLSearchParams();
    if(q) next.set('q',q);
    if(nextMultiTypes.length > 1) next.set('types', nextMultiTypes.join(','));
    else if(type!=='All') next.set('type',type);
    if(nextSources.length > 0) next.set('source', nextSources.join(','));
    setParams(next,{replace:true,state:{...location.state,searchLimit:rows,searchScroll:scroll}});
  }
  function open(row:TeacherSearchResult) {
    const scrollTop = viewport.current?.scrollTop ?? 0;
    const state = createTeacherOriginState({originRoute:'TEACHER_SEARCH',originLabel:'Search',search:query,tab:kind,
      filters:{
        limit:String(limit),
        parent:JSON.stringify(parent),
        ...(multiTypes.length > 1 ? { types: multiTypes.join(',') } : {}),
        ...(sources.length > 0 ? { source: sources.join(',') } : {}),
      },scrollTop});
    navigateTo(row.destination.route,row.destination.params,{state:{...location.state,...state},force:true,userInitiated:true,reason:'teacher_search_result'});
  }
  return <WorkspaceLedgerLayout route="TEACHER_SEARCH" pageTitle="Search" breadcrumbs={breadcrumbs} viewportRef={viewport} mainClassName="teacher-search-page">
    <div className="teacher-search-masthead">
      <button className="teacher-search-back" type="button" onClick={()=>{
        search.trackAction('backToWorkspace');
        navigateTo(parent?.originRoute ?? 'TEACHER_HOME',parent?.originParams,{state:{...location.state,teacherOrigin:parent},force:true,userInitiated:true,reason:'teacher_search_back'});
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
