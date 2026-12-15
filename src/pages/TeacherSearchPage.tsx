import { useEffect, useRef } from 'react';
import { IconArrowLeft, IconSearch } from '@tabler/icons-react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { WorkspaceLedgerLayout, type TeacherBreadcrumbItem } from '../components/teacher-ui';
import { useNavigation } from '../hooks/useNavigation';
import { createTeacherOriginState, readTeacherOriginState } from '../utils/teacherOriginState';
import { kinds, SearchRows, useSearchResults, type Kind } from '../components/navigation/TeacherSearchResults';
import type { TeacherSearchResult } from '../services/teacherGlobalSearch.service';
import './TeacherSearchPage.css';

const breadcrumbs: readonly TeacherBreadcrumbItem[] = [{ label: 'Home', route: 'TEACHER_HOME' }, { label: 'Search' }];

export default function TeacherSearchPage() {
  const location = useLocation();
  const [params,setParams] = useSearchParams();
  const {navigateTo} = useNavigation('teacher');
  const origin = readTeacherOriginState(location.state);
  const restored = origin?.originRoute==='TEACHER_SEARCH' ? origin : null;
  const query = params.get('q') ?? restored?.search ?? '';
  const kind = kinds.find(k=>k===(params.get('type') ?? restored?.tab)) ?? 'All';
  const limit = Number(location.state?.searchLimit ?? restored?.filters?.limit) || 25;
  const search = useSearchResults(query,kind);
  const viewport = useRef<HTMLDivElement>(null);
  const parent = restored ? readTeacherOriginState({teacherOrigin:restored.filters?.parent ? parseParent(restored.filters.parent) : null}) : origin;
  useEffect(()=>{
    if (!restored) return;
    const next = new URLSearchParams();
    if (query) next.set('q',query);
    if (kind!=='All') next.set('type',kind);
    setParams(next,{replace:true,state:{...location.state,teacherOrigin:parent,searchLimit:limit,searchScroll:restored.scrollTop}});
  },[restored]);
  useEffect(()=>{
    if (!search.pending && viewport.current) viewport.current.scrollTop = location.state?.searchScroll ?? 0;
  },[search.pending,location.key]);

  function update(q:string,type:Kind,rows=25,scroll=0) {
    const next = new URLSearchParams();
    if(q) next.set('q',q);
    if(type!=='All') next.set('type',type);
    setParams(next,{replace:true,state:{...location.state,searchLimit:rows,searchScroll:scroll}});
  }
  function open(row:TeacherSearchResult) {
    const scrollTop = viewport.current?.scrollTop ?? 0;
    const state = createTeacherOriginState({originRoute:'TEACHER_SEARCH',originLabel:'Search',search:query,tab:kind,
      filters:{limit:String(limit),parent:JSON.stringify(parent)},scrollTop});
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
      <input id="teacher-search-input" aria-label="Search workspace" type="search" value={query} onChange={e=>update(e.target.value,kind)} placeholder="Title, name, code or keyword"/>
      <div className="teacher-search-filters" role="group" aria-label="Result type">{kinds.map(option=>
        <button type="button" key={option} aria-pressed={kind===option} onClick={()=>{search.trackAction('filterResults',{kind:option});update(query,option);}}>{option}</button>)}</div>
    </div>
    <SearchRows search={search} limit={limit} open={open}/>
    {search.results.length>limit && <button type="button" className="teacher-search-load-more" onClick={()=>{
      search.trackAction('loadMoreResults');update(query,kind,limit+25,viewport.current?.scrollTop);
    }}>Load more</button>}
  </WorkspaceLedgerLayout>;
}

function parseParent(value:string): unknown {
  try { return JSON.parse(value); } catch { return null; }
}
