import { useLayoutEffect, useRef, useState } from 'react';
import { IconX } from '@tabler/icons-react';
import { matchPath, useLocation } from 'react-router-dom';
import { useNavigation } from '../../hooks/useNavigation';
import { ROUTES } from '../../constants/routes';
import { createTeacherOriginState, readTeacherOriginState } from '../../utils/teacherOriginState';
import type { TeacherHeaderProps } from './TeacherHeader';
import type { TeacherSearchResult } from '../../services/teacherGlobalSearch.service';
import { kinds, SearchRows, useSearchResults, type Kind } from './TeacherSearchResults';

type Props = Pick<TeacherHeaderProps,'workspaceRoute'|'pageTitle'|'beforeNavigate'> & {
  anchor: HTMLButtonElement; dismiss: ()=>void;
};

export function resolveTeacherSearchParentOrigin(locationState: unknown) {
  const current = readTeacherOriginState(locationState);
  if (current?.originRoute !== 'TEACHER_SEARCH') return current;
  return readTeacherOriginState({ teacherOrigin: parseOrigin(current.filters?.parent) });
}

export default function TeacherQuickFinder({anchor,dismiss,workspaceRoute='TEACHER_HOME',pageTitle,beforeNavigate}:Props) {
  const location = useLocation();
  const {navigateTo} = useNavigation('teacher');
  const dialog = useRef<HTMLDialogElement>(null);
  const composing = useRef(false);
  const [query,setQuery] = useState('');
  const [kind,setKind] = useState<Kind>('All');
  const search = useSearchResults(query,kind);
  useLayoutEffect(()=>{
    const panel = dialog.current!;
    function position(){
      const rect = anchor.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const half = Math.min(280,width/2-12);
      const floating = anchor.closest('header')?.querySelector('.teacher-workspace-floating')?.getBoundingClientRect();
      const center = Math.max(half+12,Math.min(width-half-12,rect.left+rect.width/2));
      const top = Math.max(rect.bottom, floating && center+half >= floating.left ? floating.bottom : 0)+8;
      panel.style.left = center+'px';
      panel.style.top = top+'px';
      panel.style.setProperty('--search-top',top+'px');
    }
    position();
    panel.showModal();
    panel.querySelector('input')?.focus();
    window.addEventListener('resize',position);
    return ()=>{window.removeEventListener('resize',position); panel.close();};
  },[anchor]);

  async function go(row?:TeacherSearchResult) {
    const previous = readTeacherOriginState(location.state);
    const parentOrigin = workspaceRoute === 'TEACHER_SEARCH'
      ? resolveTeacherSearchParentOrigin(location.state)
      : previous;
    const params = matchPath(ROUTES[workspaceRoute],location.pathname)?.params;
    const currentParams = new URLSearchParams(location.search);
    const currentQuery = currentParams.get('q') || undefined;
    const currentKind = currentParams.get('type') || undefined;
    const ownState = workspaceRoute === 'TEACHER_SEARCH'
      ? { originRoute: 'TEACHER_SEARCH' as const, originLabel: 'Search', search: currentQuery,
          tab: currentKind, filters: { limit: String(location.state?.searchLimit ?? 25), parent: JSON.stringify(parentOrigin) } }
      : previous?.originRoute === workspaceRoute ? previous : undefined;
    // These directories keep their current selection locally until a row opens.
    const main = anchor.closest('.teacher-workspace-layout')?.querySelector('main');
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
      ...ownState, ...directoryState, originRoute:workspaceRoute, originParams:params,
      originLabel:workspaceRoute === 'TEACHER_HOME' ? 'Home' : pageTitle,
      scrollTop: anchor.closest('.teacher-workspace-viewport')?.scrollTop,
    });
    dismiss();
    if (beforeNavigate && !(await beforeNavigate())) return;
    const options = {force:true,userInitiated:true,reason:'teacher_search',state:{...location.state,...state}};
    if (row) navigateTo(row.destination.route,row.destination.params,options);
    else {
      search.trackAction('openFullResults',{kind});
      navigateTo('TEACHER_SEARCH',undefined,{...options, state:workspaceRoute==='TEACHER_SEARCH'?{...location.state,searchScroll:0,searchLimit:25}:options.state,
        query:{q:query||undefined,type:kind==='All'?undefined:kind}});
    }
  }
  return <dialog ref={dialog} className="teacher-global-search-panel" aria-labelledby="teacher-search-heading"
    onKeyDown={event=>{if(event.key==='Escape' && !event.nativeEvent.isComposing){event.preventDefault();event.stopPropagation();dismiss();}}}
    onCancel={event=>{event.preventDefault(); dismiss();}}
    onClick={event=>{
      if(event.target!==event.currentTarget) return;
      const box=event.currentTarget.getBoundingClientRect();
      if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom) dismiss();
    }}>
    <div className="teacher-global-search-head"><h2 id="teacher-search-heading">Search workspace</h2>
      <button type="button" className="teacher-global-search-close" onClick={dismiss} aria-label="Close search"><IconX size={18}/></button></div>
    <form id="teacher-finder" onSubmit={event=>{event.preventDefault(); if(!composing.current) void go();}}>
      <label htmlFor="teacher-global-search-input">Find a material, assignment, class, course or student</label>
      <div className="teacher-global-search-input-row"><input id="teacher-global-search-input" type="search" value={query}
        onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}}
        onKeyDown={e=>{if(e.key==='Enter' && (e.nativeEvent.isComposing || e.keyCode===229)) e.preventDefault();}}
        onChange={event=>setQuery(event.target.value)} placeholder="Title, name, code or keyword" autoComplete="off"/></div>
    </form>
    <div className="teacher-global-search-kinds" role="group" aria-label="Result type">{kinds.map(option=>
      <button key={option} type="button" aria-pressed={kind===option} onClick={()=>{setKind(option);search.trackAction('filterResults',{kind:option});}}>{option}</button>)}</div>
    <p className="teacher-global-search-count" role="status">{search.count}{search.results.length>5 && ' · Top 5 shown'}</p>
    <SearchRows search={search} limit={5} open={go}/>
    <button type="submit" form="teacher-finder" className="teacher-global-search-view-all">View all results →</button>
  </dialog>;
}

function parseOrigin(value?: string) {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return null; }
}

