/**
 * useMaterialLibrary Hook (PRD 0064 — Phase 3, Task 3.3)
 *
 * Connects StudentLibraryPage to the shared `studentMaterialSearch.service.ts` contract
 * with monotonic request-ID guards, fail-closed access revocation, browse-mode datasets,
 * bounded "Show more" paging, and session view-state restoration (`LB-1`–`LB-10`).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MaterialCatalogMaterialKind } from '../types/materialCatalog.types';
import type { LibraryMaterial } from '../types/solo.types';
import {
  clearStudentMaterialSearchCache,
  isAccessRevokedError,
  loadAuthorizedStudentCatalogue,
  searchAuthorizedMaterials,
  type StudentMaterialFacetCounts,
  type StudentMaterialSearchFacets,
  type StudentMaterialSearchItem,
  type StudentMaterialSearchSort,
  type StudentMaterialSearchStatus,
} from '../services/studentMaterialSearch.service';
import { enrichWithStudentHistory, getLibraryMaterials } from '../services/materialDiscoveryService';
import {
  loadStudentViewState,
  saveStudentViewState,
} from '../services/studentViewState.service';
import {
  loadUnfinishedIndependentActivities,
  type HomeUnfinishedActivity,
} from '../components/student/home/homeSelectors';

const DEFAULT_PAGE_STEP = 12;
const RECOMMENDATION_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function selectRecommendedMaterialIds(
  catalogue: readonly StudentMaterialSearchItem[],
  now = Date.now(),
): readonly string[] {
  const sevenDaysAgo = now - RECOMMENDATION_AGE_MS;
  return catalogue
    .filter((item) => {
      const history = item.studentHistory;
      if (!history) return true;
      if (typeof history.bestScore === 'number' && history.bestScore < 70) return true;
      return typeof history.lastPracticed === 'number' && history.lastPracticed < sevenDaysAgo;
    })
    .slice(0, 10)
    .map((item) => item.materialId);
}

export async function preloadMaterialLibraryData(
  studentId: string,
): Promise<readonly StudentMaterialSearchItem[] | null> {
  if (!studentId.trim()) return null;
  try {
    return await loadAuthorizedStudentCatalogue(studentId);
  } catch {
    return null;
  }
}

export interface UseMaterialLibraryOptions {
  studentId: string;
  initialQuery?: string;
  hasExplicitIncomingIntent?: boolean;
  incomingIntentKey?: string;
  pageStep?: number;
}

export interface UseMaterialLibraryReturn {
  // Catalogue & search status
  status: StudentMaterialSearchStatus;
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
  isBrowseMode: boolean;
  setBrowseMode: (browse: boolean) => void;

  // Query
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  commitSearchQuery: (query?: string) => void;
  relaxationHints: readonly string[];

  // Facets & sort
  facets: StudentMaterialSearchFacets;
  toggleFacet: <K extends keyof StudentMaterialSearchFacets>(
    group: K,
    value: NonNullable<StudentMaterialSearchFacets[K]>[number],
  ) => void;
  setMaterialKinds: (kinds: readonly MaterialCatalogMaterialKind[]) => void;
  clearFacetsOnly: () => void;
  clearAll: () => void;
  sort: StudentMaterialSearchSort;
  setSort: (sort: StudentMaterialSearchSort) => void;

  // Results & bounded show-more
  authorizedCatalogItems: readonly StudentMaterialSearchItem[];
  allMatchedItems: readonly StudentMaterialSearchItem[];
  visibleItems: readonly StudentMaterialSearchItem[];
  totalMatches: number;
  hasMore: boolean;
  showMore: () => void;
  facetCounts: StudentMaterialFacetCounts;
  availableFacetCounts: Omit<StudentMaterialFacetCounts, 'totalMatches'>;

  // Browse-mode sections (LB-1, LB-8)
  continueItems: readonly HomeUnfinishedActivity[];
  recentItems: readonly StudentMaterialSearchItem[];
  bookshelfItems: readonly StudentMaterialSearchItem[];
  exploreItems: readonly StudentMaterialSearchItem[];

  // View-state & scroll restoration
  restoredScrollY: number | null;
  saveScrollPosition: (scrollY: number) => void;

  // Actions
  retry: () => Promise<void>;
}

function toggleArrayValue<T>(list: readonly T[] | undefined, value: T): T[] {
  const current = list ?? [];
  return current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
}

function hasAnyFacet(facets: StudentMaterialSearchFacets): boolean {
  return Boolean(
    (facets.skillIds && facets.skillIds.length > 0)
    || (facets.examTypes && facets.examTypes.length > 0)
    || (facets.materialKinds && facets.materialKinds.length > 0)
    || (facets.gradeLevels && facets.gradeLevels.length > 0),
  );
}

function parseRestoredFacets(
  rawFilters: Record<string, string | string[] | boolean> | undefined,
): StudentMaterialSearchFacets {
  if (!rawFilters) return {};
  const toStrings = (val: unknown): string[] | undefined =>
    Array.isArray(val) ? val.filter((v): v is string => typeof v === 'string') : undefined;
  const rawGrades = toStrings(rawFilters.gradeLevels);
  const gradeLevels = rawGrades
    ? rawGrades.map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : undefined;

  return {
    skillIds: toStrings(rawFilters.skillIds),
    examTypes: toStrings(rawFilters.examTypes),
    materialKinds: toStrings(rawFilters.materialKinds) as MaterialCatalogMaterialKind[] | undefined,
    gradeLevels,
  };
}

export function useMaterialLibrary({
  studentId,
  initialQuery = '',
  hasExplicitIncomingIntent = false,
  incomingIntentKey = '',
  pageStep = DEFAULT_PAGE_STEP,
}: UseMaterialLibraryOptions): UseMaterialLibraryReturn {
  const [catalogue, setCatalogue] = useState<readonly StudentMaterialSearchItem[]>([]);
  const [continueItems, setContinueItems] = useState<readonly HomeUnfinishedActivity[]>([]);
  const [recommendedIds, setRecommendedIds] = useState<readonly string[]>([]);

  const [searchQuery, setSearchQueryState] = useState(initialQuery);
  const [committedQuery, setCommittedQuery] = useState(initialQuery);
  const [workspaceView, setWorkspaceView] = useState<{ key: string; browse: boolean } | null>(null);
  const [facets, setFacets] = useState<StudentMaterialSearchFacets>({});
  const [sort, setSortState] = useState<StudentMaterialSearchSort>('best_match');
  const [loadedCount, setLoadedCount] = useState(pageStep);

  const [isLoading, setIsLoading] = useState(Boolean(studentId));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accessRevoked, setAccessRevoked] = useState(false);

  const [restoredScrollY, setRestoredScrollY] = useState<number | null>(null);
  const [viewStateReady, setViewStateReady] = useState(false);

  const requestIdRef = useRef(0);
  const scrollYRef = useRef(0);

  // Sync explicit incoming URL query (`?q=`) overriding remembered state & stale filters (CJ-2)
  useEffect(() => {
    if (hasExplicitIncomingIntent) {
      setSearchQueryState(initialQuery);
      setCommittedQuery(initialQuery);
      setFacets({});
      setLoadedCount(pageStep);
    }
  }, [hasExplicitIncomingIntent, initialQuery, incomingIntentKey, pageStep]);

  // Restore saved view state on mount when no explicit incoming intent overrides it (LB-10, CJ-2)
  useEffect(() => {
    let cancelled = false;

    if (!studentId.trim() || hasExplicitIncomingIntent) {
      setViewStateReady(true);
      return;
    }

    loadStudentViewState(studentId, 'library')
      .then((saved) => {
        if (cancelled) return;
        if (saved) {
          if (saved.lens === 'browse' || saved.lens === 'search') {
            setWorkspaceView({ key: incomingIntentKey, browse: saved.lens === 'browse' });
          }
          if (typeof saved.query === 'string') {
            setSearchQueryState(saved.query);
            setCommittedQuery(saved.query);
          }
          if (saved.filters) {
            setFacets(parseRestoredFacets(saved.filters));
          }
          if (
            saved.sort === 'best_match'
            || saved.sort === 'recently_practiced'
            || saved.sort === 'title_asc'
            || saved.sort === 'shortest_first'
          ) {
            setSortState(saved.sort);
          }
          if (typeof saved.loadedCount === 'number' && saved.loadedCount >= pageStep) {
            setLoadedCount(saved.loadedCount);
          }
          if (typeof saved.scrollY === 'number' && saved.scrollY > 0) {
            setRestoredScrollY(saved.scrollY);
            scrollYRef.current = saved.scrollY;
          }
        }
      })
      .catch(() => {
        // Ignore storage read errors
      })
      .finally(() => {
        if (!cancelled) setViewStateReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [studentId, hasExplicitIncomingIntent, incomingIntentKey, pageStep]);

  const isBrowseMode = workspaceView?.key === incomingIntentKey
    ? workspaceView.browse
    : committedQuery.trim().length === 0 && !hasAnyFacet(facets);

  const setBrowseMode = useCallback(
    (browse: boolean) => setWorkspaceView({ key: incomingIntentKey, browse }),
    [incomingIntentKey],
  );

  // Keep a draft on the browse surface. Once search is open, keep results live.
  useEffect(() => {
    if (isBrowseMode || searchQuery === committedQuery) return;
    const timer = setTimeout(() => setCommittedQuery(searchQuery), 120);
    return () => clearTimeout(timer);
  }, [committedQuery, isBrowseMode, searchQuery]);

  // Persist lightweight view state (LB-10, CJ-6)
  useEffect(() => {
    if (!viewStateReady || !studentId.trim()) return;
    void saveStudentViewState(studentId, 'library', {
      lens: isBrowseMode ? 'browse' : 'search',
      query: committedQuery,
      filters: {
        skillIds: [...(facets.skillIds ?? [])],
        examTypes: [...(facets.examTypes ?? [])],
        materialKinds: [...(facets.materialKinds ?? [])],
        gradeLevels: (facets.gradeLevels ?? []).map(String),
      },
      sort,
      loadedCount,
      scrollY: scrollYRef.current,
    });
  }, [viewStateReady, studentId, isBrowseMode, committedQuery, facets, sort, loadedCount]);

  const fetchCatalogue = useCallback(
    async (forceRefresh = false) => {
      const trimmedId = studentId.trim();
      const requestId = ++requestIdRef.current;

      if (!trimmedId) {
        setCatalogue([]);
        setContinueItems([]);
        setRecommendedIds([]);
        setLoadError(null);
        setAccessRevoked(false);
        setIsLoading(false);
        setIsRefreshing(false);
        return;
      }

      if (catalogue.length > 0 && !forceRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setLoadError(null);
      setAccessRevoked(false);

      try {
        let partialWarning: string | null = null;
        const [authorizedItems, unfinished] = await Promise.all([
          loadAuthorizedStudentCatalogue(trimmedId, {
            forceRefresh,
            onPartialError: (msg) => {
              partialWarning = msg;
            },
          }),
          loadUnfinishedIndependentActivities(trimmedId).catch(() => []),
        ]);

        // Monotonic request-ID guard: discard stale response
        if (requestId !== requestIdRef.current) return;

        // Intersect local Continue learning drafts against currently authorized catalogue (LB-2, LB-6)
        const authorizedIds = new Set(authorizedItems.map((entry) => entry.materialId));
        const authorizedContinue = unfinished.filter((entry) => authorizedIds.has(entry.materialId));

        setCatalogue(authorizedItems);
        setContinueItems(authorizedContinue);
        setRecommendedIds(selectRecommendedMaterialIds(authorizedItems));
        if (partialWarning) {
          setLoadError(partialWarning);
        }
      } catch (err) {
        if (requestId !== requestIdRef.current) return;

        if (isAccessRevokedError(err)) {
          clearStudentMaterialSearchCache(trimmedId);
          setCatalogue([]);
          setContinueItems([]);
          setRecommendedIds([]);
          setAccessRevoked(true);
          setLoadError('Your Library access could not be verified. Please sign in again.');
        } else {
          setLoadError(
            err instanceof Error && err.message
              ? err.message
              : 'Unable to load Library materials right now. Please try again.',
          );
        }
      } finally {
        if (requestId === requestIdRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [studentId, catalogue.length],
  );

  useEffect(() => {
    // Each route mount rechecks authorization so unpublished materials do not survive
    // an in-app navigation away and back while the tab remains visible.
    void fetchCatalogue(true);
    return () => {
      requestIdRef.current += 1;
    };
  }, [studentId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Revalidate authorized catalogue on focus/visibility return and periodic cadence so unpublished materials disappear promptly (LB-6)
  useEffect(() => {
    if (!studentId.trim() || typeof document === 'undefined') {
      return undefined;
    }
    let lastRevalidateAt = Date.now();
    const triggerRevalidate = () => {
      const now = Date.now();
      if (now - lastRevalidateAt < 1500) return;
      lastRevalidateAt = now;
      void fetchCatalogue(true);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerRevalidate();
      }
    };
    const handleFocus = () => {
      triggerRevalidate();
    };
    const intervalId = typeof window !== 'undefined'
      ? window.setInterval(() => {
          if (document.visibilityState === 'visible') {
            triggerRevalidate();
          }
        }, 30_000)
      : null;
    document.addEventListener('visibilitychange', handleVisibility);
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocus);
    }
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleFocus);
      }
      if (intervalId !== null && typeof window !== 'undefined') {
        window.clearInterval(intervalId);
      }
    };
  }, [studentId, fetchCatalogue]);

  const searchResult = useMemo(() => {
    if (accessRevoked) {
      return {
        requestId: requestIdRef.current,
        status: 'access_revoked' as const,
        items: [] as readonly StudentMaterialSearchItem[],
        totalMatches: 0,
        facetCounts: {
          totalMatches: 0,
          bySkill: {},
          byExamType: {},
          byMaterialKind: {},
          byGradeLevel: {},
        },
        availableFacetCounts: {
          bySkill: {},
          byExamType: {},
          byMaterialKind: {},
          byGradeLevel: {},
        },
        suggestions: [] as readonly string[],
        relaxationHints: [] as readonly string[],
      };
    }

    return searchAuthorizedMaterials(catalogue, {
      query: committedQuery,
      facets,
      sort,
      requestId: requestIdRef.current,
    });
  }, [accessRevoked, catalogue, committedQuery, facets, sort]);

  const status: StudentMaterialSearchStatus = useMemo(() => {
    if (accessRevoked) return 'access_revoked';
    if (loadError && catalogue.length === 0) return 'error';
    if (isLoading && catalogue.length === 0) return 'loading';
    return searchResult.status;
  }, [accessRevoked, loadError, isLoading, catalogue.length, searchResult.status]);

  const visibleItems = useMemo(
    () => searchResult.items.slice(0, loadedCount),
    [searchResult.items, loadedCount],
  );

  const recentItems = useMemo(
    () =>
      catalogue
        .filter((item) => Boolean(item.studentHistory?.lastPracticed))
        .sort((a, b) => (b.studentHistory?.lastPracticed ?? 0) - (a.studentHistory?.lastPracticed ?? 0))
        .slice(0, 6),
    [catalogue],
  );

  const bookshelfItems = useMemo(
    () => catalogue.filter((item) => item.materialKind === 'book').slice(0, 8),
    [catalogue],
  );

  // Explore strictly backed by existing recommendation service filtered to authorized catalogue (LB-1)
  const exploreItems = useMemo(() => {
    if (recommendedIds.length === 0) return [];
    const byId = new Map(catalogue.map((item) => [item.materialId, item]));
    const resolved: StudentMaterialSearchItem[] = [];
    const seen = new Set<string>();
    for (const id of recommendedIds) {
      const match = byId.get(id);
      if (!match || seen.has(match.id)) continue;
      seen.add(match.id);
      resolved.push(match);
      if (resolved.length >= 6) break;
    }
    return resolved;
  }, [catalogue, recommendedIds]);

  const setSearchQuery = useCallback((query: string) => {
    setSearchQueryState(query);
    setLoadedCount(pageStep);
  }, [pageStep]);

  const commitSearchQuery = useCallback((overrideQuery?: string) => {
    const next = overrideQuery !== undefined ? overrideQuery : searchQuery;
    setSearchQueryState(next);
    setCommittedQuery(next);
    setLoadedCount(pageStep);
  }, [searchQuery, pageStep]);

  const toggleFacet = useCallback(
    <K extends keyof StudentMaterialSearchFacets>(
      group: K,
      value: NonNullable<StudentMaterialSearchFacets[K]>[number],
    ) => {
      setFacets((prev) => ({
        ...prev,
        [group]: toggleArrayValue(prev[group] as readonly unknown[] | undefined, value),
      }));
      setLoadedCount(pageStep);
    },
    [pageStep],
  );

  const setMaterialKinds = useCallback(
    (kinds: readonly MaterialCatalogMaterialKind[]) => {
      setFacets((prev) => ({
        ...prev,
        materialKinds: [...kinds],
      }));
      setLoadedCount(pageStep);
    },
    [pageStep],
  );

  const clearFacetsOnly = useCallback(() => {
    setFacets({});
    setLoadedCount(pageStep);
  }, [pageStep]);

  const clearAll = useCallback(() => {
    setSearchQueryState('');
    setCommittedQuery('');
    setFacets({});
    setSortState('best_match');
    setLoadedCount(pageStep);
  }, [pageStep]);

  const setSort = useCallback((nextSort: StudentMaterialSearchSort) => {
    setSortState(nextSort);
  }, []);

  const showMore = useCallback(() => {
    setLoadedCount((prev) => prev + pageStep);
  }, [pageStep]);

  const saveScrollPosition = useCallback(
    (scrollY: number) => {
      scrollYRef.current = Math.max(0, Math.round(scrollY));
      if (!viewStateReady || !studentId.trim()) return;
      void saveStudentViewState(studentId, 'library', {
        lens: isBrowseMode ? 'browse' : 'search',
        query: committedQuery,
        filters: {
          skillIds: [...(facets.skillIds ?? [])],
          examTypes: [...(facets.examTypes ?? [])],
          materialKinds: [...(facets.materialKinds ?? [])],
          gradeLevels: (facets.gradeLevels ?? []).map(String),
        },
        sort,
        loadedCount,
        scrollY: scrollYRef.current,
      });
    },
    [viewStateReady, studentId, isBrowseMode, committedQuery, facets, sort, loadedCount],
  );

  const retry = useCallback(async () => {
    await fetchCatalogue(true);
  }, [fetchCatalogue]);

  return {
    status,
    isLoading,
    isRefreshing,
    error: loadError,
    isBrowseMode,
    setBrowseMode,
    searchQuery,
    setSearchQuery,
    commitSearchQuery,
    relaxationHints: searchResult.relaxationHints,
    facets,
    toggleFacet,
    setMaterialKinds,
    clearFacetsOnly,
    clearAll,
    sort,
    setSort,
    authorizedCatalogItems: catalogue,
    allMatchedItems: searchResult.items,
    visibleItems,
    totalMatches: searchResult.totalMatches,
    hasMore: visibleItems.length < searchResult.totalMatches,
    showMore,
    facetCounts: searchResult.facetCounts,
    availableFacetCounts: searchResult.availableFacetCounts,
    continueItems,
    recentItems,
    bookshelfItems,
    exploreItems,
    restoredScrollY,
    saveScrollPosition,
    retry,
  };
}

/**
 * Preserved legacy detail hook for any direct consumers.
 */
export function useMaterialDetail(materialId: string, studentId: string) {
  const [material, setMaterial] = useState<LibraryMaterial | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchMaterial = async () => {
      setIsLoading(true);
      setError(null);

      try {
        const allMaterials = await getLibraryMaterials({});
        const foundMaterial = allMaterials.find((m) => m.id === materialId);

        if (!foundMaterial) {
          throw new Error('Material not found');
        }

        const [enrichedMaterial] = await enrichWithStudentHistory([foundMaterial], studentId);
        setMaterial(enrichedMaterial || null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fetch material');
        setMaterial(null);
      } finally {
        setIsLoading(false);
      }
    };

    if (materialId && studentId) {
      void fetchMaterial();
    }
  }, [materialId, studentId]);

  return { material, isLoading, error };
}
