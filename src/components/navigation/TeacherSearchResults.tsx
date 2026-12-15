import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { loadTeacherGlobalSearchIndex, rankTeacherSearchResults, clearTeacherGlobalSearchCache, getTeacherSearchSnapshot, subscribeTeacherSearch, type TeacherSearchKind, type TeacherSearchResult } from '../../services/teacherGlobalSearch.service';

export const kinds = ['All','Materials','Homework','Classes','Courses','Students'] as const;
export type Kind = TeacherSearchKind | 'All';

export function useSearchResults(query: string, kind: Kind) {
  const { user, primaryRole, activeRole, isActive, loading: authLoading } = useAuth();
  const uid = !authLoading && isActive && primaryRole === 'teacher' && activeRole === 'teacher' ? user?.uid : undefined;
  const { trackAction } = useFeatureTracking(FEATURE_IDS.teacherSearch, { trackPageView: false });
  const [attempt, setAttempt] = useState(0);
  // A finder retry can revoke rows in the underlying results page too.
  const current = useSyncExternalStore(subscribeTeacherSearch, () => getTeacherSearchSnapshot(uid));
  const [snapshot, setSnapshot] = useState<{uid:string; attempt:number}>();
  useEffect(() => {
    if (!uid) {
      if (!authLoading) clearTeacherGlobalSearchCache();
      setSnapshot(undefined);
      return;
    }
    let active = true;
    loadTeacherGlobalSearchIndex(uid, { userId: uid, userRole: 'teacher', activeRole: 'teacher', roles: ['teacher'], isActive }, attempt > 0)
      .catch(() => undefined)
      .then(() => { if (active) setSnapshot({uid, attempt}); });
    return () => { active = false; };
  }, [uid, primaryRole, activeRole, isActive, authLoading, attempt]);
  const pending = authLoading || (uid && (snapshot?.uid !== uid || snapshot?.attempt !== attempt));
  const index = uid && !pending ? current : undefined;
  const results = useMemo(() => rankTeacherSearchResults(index?.results ?? [], query, kind), [index, query, kind]);
  const denied = index?.deniedSources ?? [];
  const failed = index?.unavailableSources.filter(source => !denied.includes(source)) ?? [];
  const warning = pending ? '' : !uid ? 'Search requires an active teacher account.' : !index ? 'Search could not load.' :
    [denied.length ? 'Access lost for ' + denied.join(', ') + '.' : '',
     failed.length ? 'Could not refresh ' + failed.join(', ') + '. Results may be incomplete.' : ''].filter(Boolean).join(' ');
  const count = pending ? 'Searching your workspace…' : warning && !results.length ? 'Search unavailable' :
    results.length + (results.length === 1 ? ' match' : ' matches') + (warning ? ' available' : '');
  return { results, count, trackAction, pending, warning,
    retry: () => { trackAction('retrySearch'); setAttempt(n => n+1); } };
}

export function SearchRows({ search, limit, open }: {
  search: ReturnType<typeof useSearchResults>; limit: number; open: (row:TeacherSearchResult)=>void;
}) {
  const {results, pending, warning, retry} = search;
  const quick = limit === 5;
  const shown = results.slice(0,limit);
  return <div className={quick ? 'teacher-global-search-results' : 'teacher-search-groups'}>
    {warning && <div className={quick ? 'teacher-global-search-warning' : 'teacher-search-state teacher-search-warning'} role="alert">
      <span>{warning}</span> <button type="button" onClick={retry}>Retry</button></div>}
    {pending && !shown.length && <div className="teacher-search-loading" aria-hidden="true">
      <div className="teacher-search-skeleton-row"><span className="teacher-search-skeleton-badge"/><div className="teacher-search-skeleton-lines"><span/><span/></div></div>
      <div className="teacher-search-skeleton-row"><span className="teacher-search-skeleton-badge"/><div className="teacher-search-skeleton-lines"><span/><span/></div></div>
      <div className="teacher-search-skeleton-row"><span className="teacher-search-skeleton-badge"/><div className="teacher-search-skeleton-lines"><span/><span/></div></div>
    </div>}
    {!pending && !warning && !shown.length && <p className="teacher-search-empty">No matches. Try a different name, code or filter.</p>}
    {(['Your work','Public Library'] as const).map(group => {
      const rows = shown.filter(row => row.group === group);
      if (!rows.length) return null;
      const ordered = quick ? [...new Set(rows.map(row => row.kind))].flatMap(type => rows.filter(row => row.kind === type)) : rows;
      return <section key={group} data-group={group === 'Your work' ? 'your-work' : 'public-library'}>
        <div className="teacher-search-group-head"><h3>{group}</h3><span className="teacher-search-group-count" aria-hidden="true">{rows.length}</span></div>
        <ul>{ordered.map(row => <li key={row.kind + ':' + row.id}>
          <button type="button" onClick={() => { search.trackAction('openResult', {kind:row.kind}); open(row); }}>
            <b data-kind={row.kind.toLowerCase()}>{row.kind}</b><div><strong>{row.title}</strong>{row.context && <span>{row.context}</span>}</div>
            {row.public && group === 'Your work' && <em>Public</em>}
          </button>
        </li>)}</ul>
      </section>;
    })}
  </div>;
}
