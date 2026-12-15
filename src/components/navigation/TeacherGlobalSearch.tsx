import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { IconSearch } from '@tabler/icons-react';
import { useLocation } from 'react-router-dom';
import type { TeacherHeaderProps } from './TeacherHeader';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import './TeacherGlobalSearch.css';

const Finder = lazy(() => import('./TeacherQuickFinder'));

export function TeacherGlobalSearch(props: Pick<TeacherHeaderProps,'workspaceRoute'|'pageTitle'|'beforeNavigate'>) {
  const trigger = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const [anchor,setAnchor] = useState<HTMLButtonElement|null>(null);
  const {trackAction} = useFeatureTracking(FEATURE_IDS.teacherSearch,{trackPageView:false});
  useEffect(() => { setAnchor(null); }, [location.key]);
  useEffect(() => {
    function shortcut(event:KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' || event.isComposing) return;
      if (anchor) { event.preventDefault(); document.getElementById('teacher-global-search-input')?.focus(); return; }
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      event.preventDefault();
      trigger.current?.click();
    }
    document.addEventListener('keydown',shortcut);
    return () => document.removeEventListener('keydown',shortcut);
  },[anchor]);
  return <>
    <button type="button" ref={trigger} className="teacher-workspace-search-pill" aria-label="Search workspace"
      aria-haspopup="dialog" aria-expanded={!!anchor} aria-keyshortcuts="Control+k Meta+k"
      onClick={event=>{
        const header = event.currentTarget.closest('header');
        if (header) {
          header.dataset.collapsed = 'false';
          header.querySelectorAll<HTMLElement>('[popover]').forEach(panel=>panel.hidePopover?.());
          header.querySelectorAll('details[open]').forEach(panel=>panel.removeAttribute('open'));
          header.querySelector<HTMLButtonElement>('.notification-bell-container button[aria-expanded="true"]')?.click();
        }
        trackAction('openQuickFinder');
        setAnchor(event.currentTarget);
      }}>
      <IconSearch size={16} aria-hidden="true"/><span>Search</span><small>Ctrl / ⌘ K</small>
    </button>
    {anchor && <Suspense fallback={<span role="status">Opening…</span>}>
      <Finder {...props} anchor={anchor} dismiss={()=>{setAnchor(null); anchor.focus(); trackAction('closeQuickFinder');}}/>
    </Suspense>}
  </>;
}
