import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { IconSearch, IconX } from '@tabler/icons-react';
import { useLocation } from 'react-router-dom';
import type { TeacherHeaderProps } from './TeacherHeader';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { useNavigation } from '../../hooks/useNavigation';
import { EMPTY_SEARCH_FILTERS, type TeacherSearchFilterSelection } from './TeacherSearchResults';
import type { TeacherQuickFinderActions } from './TeacherQuickFinder';
import './TeacherGlobalSearch.css';

const Finder = lazy(() => import('./TeacherQuickFinder'));

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function TeacherGlobalSearch(props: Pick<TeacherHeaderProps, 'workspaceRoute' | 'pageTitle' | 'beforeNavigate'>) {
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const trayWrapRef = useRef<HTMLDivElement>(null);
  const trayInnerRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<TeacherQuickFinderActions | null>(null);
  const composingRef = useRef(false);
  const suppressNextFocusOpenRef = useRef(false);
  const openRef = useRef(false);
  const location = useLocation();
  const { navigateTo } = useNavigation('teacher');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.teacherSearch, { trackPageView: false });

  const panelId = useId();
  const listboxId = `${panelId}-listbox`;

  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [trayHidden, setTrayHidden] = useState(true);
  const [anchorEl, setAnchorEl] = useState<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<TeacherSearchFilterSelection>(EMPTY_SEARCH_FILTERS);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [activeOptionId, setActiveOptionId] = useState<string | undefined>(undefined);

  openRef.current = open;

  const openPanel = useCallback(() => {
    const root = rootRef.current;
    const header = root?.closest('header');
    if (header) {
      header.dataset.collapsed = 'false';
      header.querySelectorAll<HTMLElement>('[popover]').forEach(panel => panel.hidePopover?.());
      header.querySelectorAll('details[open]').forEach(panel => panel.removeAttribute('open'));
      header.querySelector<HTMLButtonElement>('.notification-bell-container button[aria-expanded="true"]')?.click();
    }
    setAnchorEl(root);
    setHasOpened(true);
    setTrayHidden(false);
    setOpen(prev => {
      if (!prev) trackAction('openQuickFinder');
      return true;
    });
  }, [trackAction]);

  const closePanel = useCallback((restoreFocus = false) => {
    const trayInner = trayInnerRef.current;
    if (trayInner && document.activeElement instanceof HTMLElement && trayInner.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    setOpen(prev => {
      if (prev) trackAction('closeQuickFinder');
      return false;
    });
    setActiveIndex(-1);
    setActiveOptionId(undefined);
    if (restoreFocus && inputRef.current && document.activeElement !== inputRef.current) {
      suppressNextFocusOpenRef.current = true;
      inputRef.current.focus();
    }
  }, [trackAction]);

  // Synchronize inert & hidden after CSS collapse transition finishes
  useEffect(() => {
    const trayInner = trayInnerRef.current;
    const trayWrap = trayWrapRef.current;
    if (!trayInner) return;

    if (open) {
      trayInner.removeAttribute('inert');
      setTrayHidden(false);
      return;
    }

    if (document.activeElement instanceof HTMLElement && trayInner.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    trayInner.setAttribute('inert', '');

    let cancelled = false;
    const transitions = typeof trayWrap?.getAnimations === 'function'
      ? trayWrap.getAnimations().filter(
          animation => typeof CSSTransition !== 'undefined' && animation instanceof CSSTransition,
        )
      : [];

    if (transitions.length === 0) {
      setTrayHidden(true);
      return;
    }

    void Promise.allSettled(transitions.map(transition => transition.finished)).then(() => {
      if (!cancelled && !openRef.current) {
        setTrayHidden(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [open]);

  // Reset open state on navigation
  useEffect(() => {
    setOpen(false);
    setActiveIndex(-1);
    setActiveOptionId(undefined);
  }, [location.key]);

  // Global Ctrl+K / Cmd+K and '/' shortcuts focus the inline search input directly
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;

      const isModK = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k';
      const isSlash =
        event.key === '/'
        && !event.ctrlKey
        && !event.metaKey
        && !event.altKey
        && !isEditableEventTarget(event.target);

      if (!isModK && !isSlash) return;

      event.preventDefault();
      const header = rootRef.current?.closest('header');
      if (header) header.dataset.collapsed = 'false';
      openPanel();
      inputRef.current?.focus();
      if (isModK) inputRef.current?.select();
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [openPanel]);

  // Dismiss on outside pointerdown or focus moving outside the search container
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      closePanel(false);
    }
    function handleFocusIn(event: FocusEvent) {
      const target = event.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      closePanel(false);
    }
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('focusin', handleFocusIn);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('focusin', handleFocusIn);
    };
  }, [open, closePanel]);

  const handleFallbackSubmit = async () => {
    closePanel(false);
    if (props.beforeNavigate && !(await props.beforeNavigate())) return;
    const singleKind = filters.types.length === 1 ? filters.types[0] : 'All';
    const serializedTypes = filters.types.length > 1 ? filters.types.join(',') : undefined;
    const serializedSources = filters.sources.length > 0 ? filters.sources.join(',') : undefined;
    trackAction('openFullResults', { kind: singleKind });
    navigateTo('TEACHER_SEARCH', undefined, {
      force: true,
      userInitiated: true,
      reason: 'teacher_search',
      query: {
        q: query || undefined,
        type: singleKind === 'All' ? undefined : singleKind,
        types: serializedTypes,
        source: serializedSources,
      },
    });
  };

  const handleSubmit = () => {
    if (actionsRef.current) {
      actionsRef.current.submitAll();
    } else {
      void handleFallbackSubmit();
    }
  };

  const handleResetAll = useCallback(() => {
    setQuery('');
    setFilters(EMPTY_SEARCH_FILTERS);
    setActiveIndex(-1);
    inputRef.current?.focus();
  }, []);

  return (
    <div
      ref={rootRef}
      className="teacher-workspace-search-root"
      data-search-open={open ? 'true' : 'false'}
    >
      <div className="teacher-search-union" data-open={open ? 'true' : 'false'}>
        <form
          className="teacher-workspace-search-field"
          role="search"
          onSubmit={event => {
            event.preventDefault();
            if (composingRef.current) return;
            if (activeIndex >= 0 && actionsRef.current) {
              actionsRef.current.openRowAt(activeIndex);
            } else {
              handleSubmit();
            }
          }}
        >
          <label htmlFor="teacher-global-search-input" className="teacher-workspace-search-sr-only">
            Search workspace
          </label>
          <IconSearch size={14} stroke={1.9} aria-hidden="true" className="teacher-workspace-search-icon" />
          <input
            ref={inputRef}
            id="teacher-global-search-input"
            type="search"
            role="combobox"
            className="teacher-workspace-search-input"
            value={query}
            placeholder="Search"
            autoComplete="off"
            spellCheck={false}
            aria-label="Search workspace"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listboxId : undefined}
            aria-activedescendant={open ? activeOptionId : undefined}
            aria-keyshortcuts="Control+k Meta+k /"
            onFocus={() => {
              if (suppressNextFocusOpenRef.current) {
                suppressNextFocusOpenRef.current = false;
                return;
              }
              openPanel();
            }}
            onClick={openPanel}
            onCompositionStart={() => { composingRef.current = true; }}
            onCompositionEnd={() => { composingRef.current = false; }}
            onChange={event => {
              setQuery(event.target.value);
              setActiveIndex(-1);
              if (!open) openPanel();
            }}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                if (event.nativeEvent.isComposing) return;
                if (open) {
                  event.preventDefault();
                  event.stopPropagation();
                  closePanel(true);
                }
                return;
              }
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                if (!open) {
                  openPanel();
                  return;
                }
                const total = actionsRef.current?.getRowCount() ?? 0;
                if (total > 0) {
                  setActiveIndex(prev => (prev < total - 1 ? prev + 1 : 0));
                }
                return;
              }
              if (event.key === 'ArrowUp') {
                if (!open) return;
                event.preventDefault();
                const total = actionsRef.current?.getRowCount() ?? 0;
                if (total > 0) {
                  setActiveIndex(prev => (prev <= 0 ? total - 1 : prev - 1));
                }
                return;
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                if (event.nativeEvent.isComposing || event.keyCode === 229 || composingRef.current) {
                  return;
                }
                if (activeIndex >= 0 && actionsRef.current) {
                  actionsRef.current.openRowAt(activeIndex);
                } else {
                  handleSubmit();
                }
              }
            }}
          />
          {query.length > 0 ? (
            <button
              type="button"
              className="teacher-workspace-search-clear"
              aria-label="Clear search"
              onClick={() => {
                setQuery('');
                setActiveIndex(-1);
                inputRef.current?.focus();
              }}
            >
              <IconX size={13} stroke={2} aria-hidden="true" />
            </button>
          ) : (
            <kbd className="teacher-workspace-search-kbd" aria-hidden="true" hidden={open}>
              ⌘K
            </kbd>
          )}
          <button type="submit" className="teacher-workspace-search-sr-only" tabIndex={-1}>
            Submit search
          </button>

          <svg
            className="teacher-search-fillet"
            viewBox="0 0 12 12"
            fill="none"
            aria-hidden="true"
          >
            <path d="M-1 0 L-1 13 L13 13 L12 11.5 A11.5 11.5 0 0 1 0.5 0 Z" fill="var(--teacher-surface, #FFFEFA)" />
            <path d="M0.5 -0.5 A12 12 0 0 0 12.5 11.5" stroke="rgba(63, 106, 88, 0.42)" strokeWidth="1" />
          </svg>
        </form>

        <div ref={trayWrapRef} className="teacher-search-tray-wrap">
          <div ref={trayInnerRef} className="teacher-search-tray-inner" hidden={trayHidden}>
            {hasOpened && (
              <Suspense
                fallback={
                  <div className="teacher-global-search-panel teacher-global-search-panel--loading" role="status">
                    Searching your workspace…
                  </div>
                }
              >
                <Finder
                  {...props}
                  open={open}
                  anchor={anchorEl}
                  panelId={panelId}
                  listboxId={listboxId}
                  query={query}
                  filters={filters}
                  onFiltersChange={next => {
                    setFilters(next);
                    setActiveIndex(-1);
                  }}
                  onResetAll={handleResetAll}
                  activeIndex={activeIndex}
                  onActiveIndexChange={setActiveIndex}
                  onActiveOptionIdChange={setActiveOptionId}
                  actionsRef={actionsRef}
                  dismiss={closePanel}
                />
              </Suspense>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
