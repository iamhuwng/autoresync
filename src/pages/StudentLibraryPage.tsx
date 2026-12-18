import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMaterialLibrary, preloadMaterialLibraryData } from '../hooks/useMaterialLibrary';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { useScreenSize } from '../core/platform';
import { clearSoloProgress } from '../hooks/solo/useSoloAutoSave';
import { SoloResumeModal } from '../components/test/SoloResumeModal';
import type { SoloSessionProgress } from '../types/practice.types';
import type {
  StudentMaterialSearchItem,
  StudentMaterialSearchSort,
} from '../services/studentMaterialSearch.service';
import { StudentLayout } from '../components/layout/StudentLayout';
import { StudentMarkedHeading, StudentSectionState, useScrollFade } from '../components/student/ui';
import {
  LibraryBookCard,
  LibraryFilterOverlay,
  LibraryMaterialPreviewOverlay,
  LibraryResultRow,
  MATERIAL_FAMILY_QUICK_FILTERS,
  SORT_OPTIONS,
  buildActiveFilterChips,
  buildPublicBookLaunchTarget,
  countActiveFacetSelections,
} from '../components/student/library';
import { useLibraryWorkspaceMotion } from '../components/student/library/useLibraryWorkspaceMotion';
import '../components/student/library/studentLibrary.css';

function areKindListsEqual(a: readonly string[] | undefined, b: readonly string[]): boolean {
  const listA = a ?? [];
  if (listA.length !== b.length) return false;
  return b.every((item) => listA.includes(item));
}

export const StudentLibraryPage: React.FC = () => {
  const { user } = useAuth();
  const { navigateTo } = useNavigation('student');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.materials);
  const { isMobile } = useScreenSize();
  const location = useLocation();

  const studentId = user?.uid || '';

  const incomingIntent = useMemo(() => {
    const params = new URLSearchParams(location.search);
    const urlQuery = params.get('q');
    const stateObj = (location.state as { intent?: string; query?: string } | null) ?? null;
    if (urlQuery !== null) {
      return { hasExplicit: true, query: urlQuery };
    }
    if (stateObj?.intent && typeof stateObj.query === 'string') {
      return { hasExplicit: true, query: stateObj.query };
    }
    return { hasExplicit: false, query: '' };
  }, [location.search, location.state]);

  const {
    status,
    isLoading,
    error,
    isBrowseMode,
    setBrowseMode,
    searchQuery,
    setSearchQuery,
    commitSearchQuery,
    relaxationHints,
    facets,
    toggleFacet,
    setMaterialKinds,
    clearFacetsOnly,
    clearAll,
    sort,
    setSort,
    authorizedCatalogItems,
    visibleItems,
    totalMatches,
    hasMore,
    showMore,
    availableFacetCounts,
    continueItems,
    recentItems,
    bookshelfItems,
    exploreItems,
    restoredScrollY,
    saveScrollPosition,
    retry,
  } = useMaterialLibrary({
    studentId,
    initialQuery: incomingIntent.query,
    hasExplicitIncomingIntent: incomingIntent.hasExplicit,
    incomingIntentKey: location.key,
  });

  const [filterOpen, setFilterOpen] = useState(false);
  const [previewItem, setPreviewItem] = useState<StudentMaterialSearchItem | null>(null);

  const [resumeModalOpen, setResumeModalOpen] = useState(false);
  const [pendingMaterial, setPendingMaterial] = useState<{ id: string; title: string; questionCount: number } | null>(null);
  const [pendingProgress, setPendingProgress] = useState<SoloSessionProgress | null>(null);

  const filterBtnRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchConsoleRef = useRef<HTMLDivElement>(null);
  const resultsPaneRef = useRef<HTMLDivElement>(null);
  const restoringInputFocusRef = useRef(false);
  const browseScrollRef = useRef(0);
  const resultsScrollRef = useRef({ pane: 0, page: 0 });
  const workspaceTransitionPendingRef = useRef(false);
  const familyScrollRef = useRef<HTMLDivElement | null>(null);
  const hasRestoredScrollRef = useRef(false);
  const handledPreviewIdRef = useRef<string | null>(null);
  const familyScrollFade = useScrollFade(familyScrollRef, [isMobile]);
  const { capture: captureWorkspaceMotion, play: playWorkspaceMotion, finish: finishWorkspaceMotion } =
    useLibraryWorkspaceMotion(searchConsoleRef, resultsPaneRef);

  // Close open previews immediately if access is revoked or the previewed item is unpublished (LB-6)
  useEffect(() => {
    if (status === 'access_revoked') {
      setPreviewItem(null);
      setResumeModalOpen(false);
    }
  }, [status]);

  useEffect(() => {
    if (!previewItem || isLoading) {
      return;
    }
    const stillAuthorized = authorizedCatalogItems.some(
      (item) => item.materialId === previewItem.materialId && item.materialKind === previewItem.materialKind,
    );
    if (!stillAuthorized) {
      setPreviewItem(null);
      setResumeModalOpen(false);
    }
  }, [authorizedCatalogItems, isLoading, previewItem]);

  // Open requested material preview when arriving from Global Search (`?preview=<materialId>&previewKind=<kind>`)
  useEffect(() => {
    const params = new URLSearchParams(location.search || '');
    const navState = location.state as { materialId?: string; materialKind?: string } | null;
    const requestedPreviewId =
      params.get('preview')
      || navState?.materialId
      || null;
    const requestedPreviewKind =
      params.get('previewKind')
      || navState?.materialKind
      || null;
    if (!requestedPreviewId) {
      return;
    }
    const dedupeKey = `${location.key}:${requestedPreviewKind ?? '*'}:${requestedPreviewId}`;
    if (dedupeKey === handledPreviewIdRef.current) {
      return;
    }
    const match =
      (requestedPreviewKind
        ? authorizedCatalogItems.find(
            (item) =>
              (item.materialId === requestedPreviewId || item.id === requestedPreviewId)
              && item.materialKind === requestedPreviewKind,
          )
        : undefined)
      ?? authorizedCatalogItems.find(
        (item) => item.materialId === requestedPreviewId || item.id === requestedPreviewId,
      );
    if (match) {
      handledPreviewIdRef.current = dedupeKey;
      setPreviewItem(match);
    }
  }, [authorizedCatalogItems, location.key, location.search, location.state]);

  useLayoutEffect(() => {
    if (!workspaceTransitionPendingRef.current) return;
    workspaceTransitionPendingRef.current = false;

    const pane = resultsPaneRef.current;
    if (pane && !isBrowseMode) pane.scrollTop = resultsScrollRef.current.pane;
    const scrollY = isBrowseMode ? browseScrollRef.current : resultsScrollRef.current.page;
    if (window.scrollY !== scrollY) {
      window.scrollTo({ top: scrollY, behavior: 'instant' });
    }

    playWorkspaceMotion(!isBrowseMode);
  }, [isBrowseMode, playWorkspaceMotion]);

  // Restore scroll position once when returning to Library (LB-10)
  useEffect(() => {
    if (
      hasRestoredScrollRef.current
      || restoredScrollY === null
      || restoredScrollY <= 0
      || isLoading
      || typeof window === 'undefined'
    ) {
      return;
    }
    hasRestoredScrollRef.current = true;
    const pane = resultsPaneRef.current;
    if (!isBrowseMode && pane && pane.scrollHeight > pane.clientHeight) {
      pane.scrollTop = restoredScrollY;
    } else {
      window.scrollTo({ top: restoredScrollY, behavior: 'auto' });
    }
  }, [restoredScrollY, isLoading, isBrowseMode]);

  const activeFilterCount = countActiveFacetSelections(facets);
  const activeFilterChips = useMemo(() => buildActiveFilterChips(facets), [facets]);

  const buildReturnContext = () => {
    if (typeof window !== 'undefined') {
      saveScrollPosition(resultsPaneRef.current?.scrollTop || window.scrollY);
    }
    // Omit `?q=` on returnContext so returning from practice restores full remembered view state
    // (query, filters, sort, loaded extent, scroll) via studentViewState.service.ts (LB-10),
    // while fresh Global Search handoffs with `?q=` still override remembered state (CJ-2).
    return {
      route: 'STUDENT_LIBRARY' as const,
      search: '',
      originLabel: 'Library',
    };
  };

  const navigateToLibraryPractice = (
    materialId: string,
    title: string,
    resumeFrom?: SoloSessionProgress,
    materialKind?: StudentMaterialSearchItem['materialKind'],
  ) => {
    const returnContext = buildReturnContext();
    navigateTo(
      'STUDENT_PRACTICE',
      { materialId },
      {
        reason: resumeFrom ? 'student_library_resume_practice' : 'student_library_start_practice',
        state: {
          context: { type: 'self_study', source: { type: 'library', id: materialId, name: title } },
          returnContext,
          ...(materialKind === 'listening-v2-part'
            ? { listeningPart: { materialKind: 'listening-v2-part' } }
            : {}),
          ...(resumeFrom ? { resumeFrom } : {}),
        },
      },
    );
  };

  const handleStartPracticeFromPreview = (
    item: StudentMaterialSearchItem,
    savedProgress: SoloSessionProgress | null,
  ) => {
    trackAction('startLibraryPractice', { materialId: item.materialId, hasSavedProgress: Boolean(savedProgress) });
    setPreviewItem(null);
    if (savedProgress) {
      setPendingMaterial({ id: item.materialId, title: item.title, questionCount: item.questionCount ?? 0 });
      setPendingProgress(savedProgress);
      setResumeModalOpen(true);
      return;
    }
    navigateToLibraryPractice(item.materialId, item.title, undefined, item.materialKind);
  };

  const handleOpenBookFromPreview = (item: StudentMaterialSearchItem) => {
    trackAction('openPublicBook', { bookId: item.materialId });
    setPreviewItem(null);
    const returnContext = buildReturnContext();
    const target = buildPublicBookLaunchTarget(item.materialId);
    navigateTo(
      'STUDENT_PRACTICE',
      { materialId: target.materialId },
      {
        query: target.query,
        reason: 'student_library_public_book_open',
        state: { returnContext },
      },
    );
  };

  const handleResumeContinueCard = (materialId: string) => {
    trackAction('resumeLibraryContinue', { materialId });
    const matched = authorizedCatalogItems.find(
      (item) => item.materialId === materialId || item.id === materialId,
    );
    if (matched) {
      setPreviewItem(matched);
    }
  };

  const resetResultsScroll = () => {
    resultsScrollRef.current = { pane: 0, page: 0 };
    if (resultsPaneRef.current) resultsPaneRef.current.scrollTop = 0;
  };

  const prepareWorkspaceTransition = useCallback(() => {
    captureWorkspaceMotion();
    workspaceTransitionPendingRef.current = true;
  }, [captureWorkspaceMotion]);

  const openSearchWorkspace = () => {
    if (!isBrowseMode) return;
    browseScrollRef.current = window.scrollY;
    prepareWorkspaceTransition();
    setBrowseMode(false);
  };

  const returnToBrowse = useCallback(() => {
    if (isBrowseMode) return;
    resultsScrollRef.current = {
      pane: resultsPaneRef.current?.scrollTop ?? 0,
      page: window.scrollY,
    };
    prepareWorkspaceTransition();
    commitSearchQuery('');
    setBrowseMode(true);
    trackAction('returnToLibraryBrowse');
  }, [commitSearchQuery, isBrowseMode, prepareWorkspaceTransition, setBrowseMode, trackAction]);

  useEffect(() => {
    const input = searchInputRef.current;
    if (!input || isBrowseMode || filterOpen || previewItem || resumeModalOpen) return;

    const page = input.ownerDocument;
    const dismissEmptySearch = (event: MouseEvent) => {
      if (input.value.trim()) return;
      // Clear search removes its button during the click. Use the original event path.
      const path = event.composedPath();
      const console = searchConsoleRef.current;
      if (console && path.includes(console)) return;

      const target = event.target;
      const pane = resultsPaneRef.current;
      if (pane && path.includes(pane) && target instanceof Element && target.closest('button, a, select')) return;

      returnToBrowse();
    };

    page.addEventListener('click', dismissEmptySearch);
    return () => page.removeEventListener('click', dismissEmptySearch);
  }, [
    filterOpen, isBrowseMode, previewItem, resumeModalOpen, returnToBrowse,
  ]);

  const restoreInputFocus = () => {
    restoringInputFocusRef.current = true;
    searchInputRef.current?.focus({ preventScroll: true });
    restoringInputFocusRef.current = false;
  };

  const openOnInputFocus = () => {
    if (!isBrowseMode || restoringInputFocusRef.current) return;
    openSearchWorkspace();
    trackAction('openLibrarySearchOnFocus');
  };

  const submitSearch = () => {
    openSearchWorkspace();
    commitSearchQuery();
    trackAction('submitLibrarySearch', { queryLength: searchQuery.trim().length });
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      returnToBrowse();
      return;
    }
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submitSearch();
    }
  };

  return (
    <StudentLayout mobileTitle="Library">
      <div className="student-lib" data-search-workspace={!isBrowseMode} data-testid="student-library-page">
        <header className="student-lib__header">
          <StudentMarkedHeading
            as="h1"
            marked
            markTone="lavender"
            variant="ellipse"
            className="student-lib__title"
          >
            Library
          </StudentMarkedHeading>
          {isBrowseMode && <p className="student-lib__subtitle">Find something worth learning.</p>}
          {!isBrowseMode && (
            <button
              type="button"
              className="student-lib__back-link"
              onClick={() => {
                returnToBrowse();
                restoreInputFocus();
              }}
            >
              <span aria-hidden="true">←</span> Back to browse
            </button>
          )}
        </header>

        {/* Unified elevated search-first console (LB-1, LB-4, LB-6, discovery-1366x768.png) */}
        <section className="student-lib__console-anchor" aria-label="Search library">
          <div className="student-lib__console" ref={searchConsoleRef}>
          <form
            className="student-lib__search-field"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              submitSearch();
              restoreInputFocus();
            }}
          >
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="student-lib__search-icon"
            >
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="m16 16 4 4" />
            </svg>
            <input
              ref={searchInputRef}
              type="search"
              name="q"
              enterKeyHint="search"
              autoComplete="off"
              className="student-lib__search-input"
              placeholder="Find a book, test, topic or unit..."
              aria-label="Search library materials"
              value={searchQuery}
              onFocus={openOnInputFocus}
              onClick={openOnInputFocus}
              onChange={(event) => {
                resetResultsScroll();
                openSearchWorkspace();
                setSearchQuery(event.target.value);
              }}
              onKeyDown={handleSearchKeyDown}
              data-testid="library-search-input"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                className="student-lib__clear-btn"
                aria-label="Clear search"
                onClick={() => {
                  trackAction('clearLibraryQuery');
                  resetResultsScroll();
                  commitSearchQuery('');
                  restoreInputFocus();
                }}
              >
                ×
              </button>
            )}
            <button
              type="submit"
              className="student-lib__submit-btn"
              aria-label="Search materials"
            >
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12h14m-6-6 6 6-6 6" />
              </svg>
            </button>
          </form>

          {/* Hairline-separated category tabs + quiet Filters button inside the same console */}
          <div className="student-lib__browse-line">
            <div
              ref={familyScrollRef}
              className="student-scroll-fade"
              data-fade-left={familyScrollFade.fadeLeft ? 'true' : 'false'}
              data-fade-right={familyScrollFade.fadeRight ? 'true' : 'false'}
              style={{ flexGrow: 1, minWidth: 0 }}
            >
              <div className="student-lib__family-row" role="group" aria-label="Material types">
                {MATERIAL_FAMILY_QUICK_FILTERS.map((family) => {
                  const isActive =
                    family.id === 'all'
                      ? (facets.materialKinds?.length ?? 0) === 0
                      : areKindListsEqual(facets.materialKinds, family.materialKinds);
                  return (
                    <button
                      key={family.id}
                      type="button"
                      aria-pressed={isActive}
                      className={`student-lib__family-pill ${isActive ? 'student-lib__family-pill--active' : ''}`}
                      onClick={() => {
                        trackAction('selectLibraryFamily', { family: family.id });
                        resetResultsScroll();
                        if (family.id !== 'all' || !isBrowseMode) openSearchWorkspace();
                        setMaterialKinds(family.materialKinds);
                      }}
                    >
                      {family.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              ref={filterBtnRef}
              type="button"
              className={`student-lib__filter-btn ${activeFilterCount > 0 ? 'student-lib__filter-btn--active' : ''}`}
              aria-expanded={filterOpen}
              onClick={() => {
                // Let the desktop popover measure the settled filter button.
                finishWorkspaceMotion();
                if (isBrowseMode) setBrowseMode(true);
                trackAction('toggleLibraryFilters', { open: !filterOpen });
                setFilterOpen((prev) => !prev);
              }}
              data-testid="library-filters-trigger"
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 7h16M4 17h16" />
                <circle cx="9" cy="7" r="2.2" />
                <circle cx="15" cy="17" r="2.2" />
              </svg>
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="student-lib__filter-count">{activeFilterCount}</span>
              )}
            </button>
          </div>

          {/* Removable active filter chips (LB-4) */}
          {activeFilterChips.length > 0 && (
            <div className="student-lib__active-chips" data-testid="library-active-chips">
              {activeFilterChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  className="student-lib__chip"
                  aria-label={`Remove ${chip.label} filter`}
                  onClick={() => toggleFacet(chip.group, chip.value as never)}
                >
                  <span>{chip.label}</span>
                  <span aria-hidden="true">×</span>
                </button>
              ))}
              <button
                type="button"
                className="student-lib__clear-chips-btn"
                onClick={clearFacetsOnly}
              >
                Clear filters
              </button>
            </div>
          )}
          </div>
        </section>

        <div className="student-lib__content" ref={resultsPaneRef}
          role={!isBrowseMode ? 'region' : undefined}
          aria-label={!isBrowseMode ? 'Library results' : undefined}
          tabIndex={!isBrowseMode ? 0 : undefined}
        >
        {/* Distinct status states (LB-6, CJ-5) */}
        {status === 'loading' && (
          <StudentSectionState kind="loading" title="Loading Library" rows={4} />
        )}

        {status === 'access_revoked' && (
          <StudentSectionState
            kind="error"
            title="Library access unavailable"
            message={error || 'Your Library access could not be verified. Please sign in again.'}
            onRetry={() => void retry()}
          />
        )}

        {status === 'error' && (
          <StudentSectionState
            kind="error"
            title="Could not load Library"
            message={error || 'Unable to load Library materials right now. Please try again.'}
            onRetry={() => void retry()}
          />
        )}

        {error && status !== 'error' && status !== 'access_revoked' && (
          <div
            role="alert"
            data-testid="library-partial-error-banner"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '10px 14px',
              marginBottom: 14,
              borderRadius: 12,
              background: '#FBF3EE',
              border: '1px solid #E5CFC3',
              fontSize: '0.84rem',
              color: '#6E3524',
            }}
          >
            <span>{error}</span>
            <button type="button" className="student-btn" onClick={() => void retry()}>
              Retry
            </button>
          </div>
        )}

        {status === 'empty_catalogue' && (
          <StudentSectionState
            kind="empty"
            title="No public materials yet"
            message="Authorized public practice materials and study books will appear here once published."
          />
        )}

        {/* BROWSE MODE (empty query & no active filters) — LB-1, LB-8 */}
        {status !== 'loading'
          && status !== 'error'
          && status !== 'access_revoked'
          && status !== 'empty_catalogue'
          && isBrowseMode && (
            <>
              {(continueItems.length > 0 || exploreItems.length > 0) && (
                <div className="student-lib__feature-grid">
                  {continueItems.length > 0 && (
                    <section className="student-lib__section" aria-labelledby="lib-continue-heading">
                      <div className="student-lib__section-head">
                        <h2 id="lib-continue-heading" className="student-heading-section student-lib__zone-title">
                          Continue learning
                        </h2>
                      </div>
                      <div className="student-lib__continue-list" data-testid="library-continue-section">
                        {continueItems.slice(0, 2).map((entry) => {
                          const hasPercent = typeof entry.percentComplete === 'number';
                          const clampedPct = hasPercent
                            ? Math.max(0, Math.min(100, Math.round(entry.percentComplete as number)))
                            : null;
                          const ringCirc = 163.36;
                          const ringDash = clampedPct !== null
                            ? `${((clampedPct / 100) * ringCirc).toFixed(2)} ${ringCirc}`
                            : undefined;
                          return (
                          <button
                            key={entry.id}
                            type="button"
                            className="student-lib__resume-ticket"
                            onClick={() => handleResumeContinueCard(entry.materialId)}
                          >
                            <span className="student-lib__resume-ring">
                              <svg viewBox="0 0 64 64" aria-hidden="true">
                                <circle
                                  cx="32"
                                  cy="32"
                                  r="26"
                                  stroke="#CDD7C4"
                                  strokeWidth="4"
                                  strokeDasharray={!hasPercent ? '6 5' : undefined}
                                  fill="none"
                                />
                                {hasPercent && ringDash && (
                                  <circle
                                    cx="32"
                                    cy="32"
                                    r="26"
                                    stroke="#7A9670"
                                    strokeWidth="4"
                                    strokeLinecap="round"
                                    strokeDasharray={ringDash}
                                    transform="rotate(-90 32 32)"
                                    fill="none"
                                  />
                                )}
                                <path
                                  d="M23 34v-4a9 9 0 0 1 18 0v4m-18-2h4v8h-4zm18 0h-4v8h4z"
                                  fill="none"
                                  stroke="#627F57"
                                  strokeWidth="1.6"
                                />
                              </svg>
                              <small>{entry.progressLabel}</small>
                            </span>
                            <span className="student-lib__resume-body">
                              <small>IN PROGRESS</small>
                              <strong>{entry.title}</strong>
                              <span>Resume practice →</span>
                            </span>
                          </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {exploreItems.length > 0 && (
                    <section className="student-lib__section" aria-labelledby="lib-recommend-heading">
                      <div className="student-lib__section-head">
                        <h2 id="lib-recommend-heading" className="student-heading-section student-lib__zone-title">
                          Try something new
                        </h2>
                      </div>
                      <button
                        type="button"
                        className="student-lib__recommend-ticket"
                        onClick={() => setPreviewItem(exploreItems[0])}
                      >
                        <span className="student-lib__paper-icon" aria-hidden="true">
                          <svg viewBox="0 0 24 24">
                            <path d="M5 19h14M5 15l10-10 4 4-10 10-4 1z" />
                          </svg>
                        </span>
                        <span className="student-lib__recommend-body">
                          <strong>{exploreItems[0].title}</strong>
                          <small>{exploreItems[0].examType ? `${exploreItems[0].examType.toUpperCase()} · ` : ''}{exploreItems[0].skillId || 'Practice'}</small>
                          <span className="student-lib__recommend-reason">Suggested next</span>
                        </span>
                        <span aria-hidden="true" className="student-lib__recommend-arrow">↗</span>
                      </button>
                    </section>
                  )}
                </div>
              )}

              {recentItems.length > 0 && (
                <section className="student-lib__section" aria-labelledby="lib-recent-heading">
                  <div className="student-lib__section-head">
                    <h2 id="lib-recent-heading" className="student-heading-section student-lib__zone-title">
                      Recent
                    </h2>
                  </div>
                  <div className="student-lib__list" data-testid="library-recent-section">
                    {recentItems.map((item) => (
                      <LibraryResultRow key={item.id} item={item} onSelect={setPreviewItem} />
                    ))}
                  </div>
                </section>
              )}

              {bookshelfItems.length > 0 && (
                <section className="student-lib__section" aria-labelledby="lib-bookshelf-heading">
                  <div className="student-lib__section-head">
                    <h2 id="lib-bookshelf-heading" className="student-heading-section student-lib__zone-title">
                      Bookshelf
                    </h2>
                    <button
                      type="button"
                      className="student-lib__section-link"
                      data-testid="library-all-books-link"
                      onClick={() => {
                        trackAction('openAllBooksFromLibrary');
                        navigateTo('STUDENT_LIBRARY_BOOKS', undefined, {
                          reason: 'library_bookshelf_all_books',
                        });
                      }}
                    >
                      All books <span aria-hidden="true">↗</span>
                    </button>
                  </div>
                  <div className="student-lib__bookshelf" data-testid="library-bookshelf-section">
                    {bookshelfItems.map((book) => (
                      <LibraryBookCard key={book.id} book={book} onSelect={setPreviewItem} />
                    ))}
                  </div>
                </section>
              )}

              {exploreItems.length > 0 && (
                <section className="student-lib__section" aria-labelledby="lib-explore-heading">
                  <div className="student-lib__section-head">
                    <h2 id="lib-explore-heading" className="student-heading-section student-lib__zone-title">
                      Explore practice
                    </h2>
                  </div>
                  <div className="student-lib__list" data-testid="library-explore-section">
                    {exploreItems.map((item) => (
                      <LibraryResultRow key={item.id} item={item} onSelect={setPreviewItem} />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}

        {/* SEARCH / FILTER RESULTS MODE (replaces browse sections on the same page) — LB-1, LB-5, LB-6 */}
        {status !== 'loading'
          && status !== 'error'
          && status !== 'access_revoked'
          && status !== 'empty_catalogue'
          && !isBrowseMode && (
            <section className="student-lib__section" aria-label="Search results" data-testid="library-results-section">
              <div className="student-lib__results-bar">
                <span role="status" className="student-muted-on-paper" style={{ fontSize: '0.88rem', fontWeight: 600 }}>
                  {totalMatches} {totalMatches === 1 ? 'material' : 'materials'} found
                </span>

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.84rem' }}>
                  <span className="student-muted-on-paper">Sort</span>
                  <select
                    className="student-lib__sort-select"
                    aria-label="Sort library results"
                    value={sort}
                    onChange={(event) => {
                      const next = event.target.value as StudentMaterialSearchSort;
                      trackAction('changeLibrarySort', { sort: next });
                      resetResultsScroll();
                      setSort(next);
                    }}
                    data-testid="library-sort-select"
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {status === 'no_results' ? (
                <StudentSectionState
                  kind="empty"
                  title="No matching materials"
                  message={
                    relaxationHints[0]
                    || 'Try adjusting your search keywords or relaxing active filters.'
                  }
                  action={
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          className="student-btn"
                          onClick={clearFacetsOnly}
                        >
                          Clear filters
                        </button>
                      )}
                      <button
                        type="button"
                        className="student-btn student-btn--primary"
                        onClick={() => {
                          trackAction('resetLibrarySearch');
                          resetResultsScroll();
                          clearAll();
                          restoreInputFocus();
                        }}
                      >
                        Reset search
                      </button>
                    </div>
                  }
                />
              ) : (
                <>
                  <div className="student-lib__list">
                    {visibleItems.map((item) => (
                      <LibraryResultRow key={item.id} item={item} onSelect={setPreviewItem} />
                    ))}
                  </div>

                  {hasMore && (
                    <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 8 }}>
                      <button
                        type="button"
                        className="student-btn"
                        data-testid="library-show-more"
                        onClick={() => {
                          trackAction('loadMoreLibraryResults', { currentCount: visibleItems.length });
                          showMore();
                        }}
                      >
                        Show more ({totalMatches - visibleItems.length} remaining)
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      </div>

      <LibraryFilterOverlay
        open={filterOpen}
        isMobile={isMobile}
        onClose={() => {
          setFilterOpen(false);
          if (activeFilterCount > 0) openSearchWorkspace();
        }}
        facets={facets}
        availableCounts={availableFacetCounts}
        totalMatches={totalMatches}
        onToggleExamType={(val) => toggleFacet('examTypes', val)}
        onToggleSkill={(val) => toggleFacet('skillIds', val)}
        onToggleMaterialKind={(val) => toggleFacet('materialKinds', val)}
        onToggleGradeLevel={(val) => toggleFacet('gradeLevels', val)}
        onResetFilters={clearFacetsOnly}
        returnFocusTo={filterBtnRef}
      />

      <LibraryMaterialPreviewOverlay
        item={previewItem}
        studentId={studentId}
        isMobile={isMobile}
        onClose={() => setPreviewItem(null)}
        onStartPractice={handleStartPracticeFromPreview}
        onOpenBook={handleOpenBookFromPreview}
      />

      {pendingProgress && pendingMaterial && (
        <SoloResumeModal
          opened={resumeModalOpen}
          onClose={() => setResumeModalOpen(false)}
          savedProgress={pendingProgress}
          totalQuestions={pendingMaterial.questionCount}
          onResume={() => {
            setResumeModalOpen(false);
            navigateToLibraryPractice(pendingMaterial.id, pendingMaterial.title, pendingProgress);
          }}
          onStartNew={async () => {
            setResumeModalOpen(false);
            await clearSoloProgress(pendingMaterial.id, studentId, { mode: 'self_study' });
            navigateToLibraryPractice(pendingMaterial.id, pendingMaterial.title);
          }}
        />
      )}
    </StudentLayout>
  );
};

export const preloadStudentLibraryPageData = preloadMaterialLibraryData;
export default StudentLibraryPage;
