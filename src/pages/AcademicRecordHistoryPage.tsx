import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { useOpaqueResultNavigation } from '../hooks/useOpaqueResultNavigation';
import { isOpaqueResultHandle } from '../constants/resultHandleCodec';
import { resolveResultHandle, ResultHandleClientError } from '../services/resultHandleClient';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useResolvedStudentHomeworkList } from '../context/StudentShellDataContext';
import { FEATURE_IDS } from '../config/featureRegistry';
import { StudentLayout } from '../components/layout/StudentLayout';
import { StudentMarkedHeading, StudentOverlaySurface, StudentSectionState } from '../components/student/ui';
import { DeferredResultSlidePanel } from '../components/results/DeferredResultSlidePanel';
import { useScreenSize } from '@/core/platform';
import { toast } from '../components/modern';
import { deriveAcademicRecordBookResults } from '../services/academicRecordBookResults.service';
import type { EnhancedTestResultRecord } from '@/types/results.types';
import {
  loadStudentViewState,
  saveStudentViewState,
} from '../services/studentViewState.service';
import { isPermissionDeniedError } from '@/services/academicRecordService';
import {
  ACADEMIC_RECORD_PERIOD_OPTIONS,
  AcademicRecordMonthRows,
  AcademicRecordPaper,
  AcademicRecordSplit,
  IELTS_SKILL_META,
  academicRecordResultsCache,
  buildMonthGroupedHistoryItems,
  clearAcademicRecordCachesForStudent,
  fetchAcademicRecordResults,
  filterAuthorizedAcademicResults,
  getAcademicRecordResultsCacheKey,
  type AcademicHistoryEntry,
  type AcademicRecordPeriod,
  type AcademicRecordTrackFilter,
  type IeltsSkillFilter,
} from '../components/student/academic-record';
import { useAcademicRecordSheet } from '../components/student/academic-record/useAcademicRecordSheet';
import '../components/student/academic-record/studentAcademicRecord.css';

const TRACK_OPTIONS: ReadonlyArray<{ readonly value: AcademicRecordTrackFilter; readonly label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'ielts', label: 'IELTS' },
  { value: 'thcs', label: 'THCS' },
  { value: 'books', label: 'Books' },
];

/**
 * Shared `/student/academic-record/history` route (PRD 0064 SH-10, AR-6, AR-7).
 *
 * Month-grouped chronological history combining canonical student results and
 * authorized Book Activity results with track/skill/period filters, fail-closed
 * homework release checks, and preserved filter/scroll return position.
 */
export default function AcademicRecordHistoryPage() {
  const { user } = useAuth();
  const { navigateTo } = useAppNavigate();
  const { openResultDetail, runWithOpaqueHandle } = useOpaqueResultNavigation();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.academicRecords);
  const {
    homeworkItems,
    isLoading: isHomeworkLoading,
    error: homeworkError,
  } = useResolvedStudentHomeworkList(user?.uid || '');
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const returnState = location.state as { recordReturn?: { source: string; position?: number } } | null;
  const { isMobile } = useScreenSize();
  const [filtersSheetOpen, setFiltersSheetOpen] = useState(false);
  const filtersTriggerRef = useRef<HTMLButtonElement>(null);

  const rawSelectedResultParam = searchParams.get('result');
  const isSelectedResultOpaque = isOpaqueResultHandle(rawSelectedResultParam);
  const [resolvedOpaqueResult, setResolvedOpaqueResult] = useState<{
    readonly handle: string;
    readonly uid: string;
    readonly resultId: string | null;
    readonly error: string | null;
  } | null>(null);

  useEffect(() => {
    if (!isSelectedResultOpaque || !rawSelectedResultParam || !user?.uid) {
      return undefined;
    }
    let active = true;
    const controller = new AbortController();
    const uid = user.uid;
    void resolveResultHandle(rawSelectedResultParam, { signal: controller.signal })
      .then((target) => {
        if (!active) return;
        if (target.kind === 'rtdb_result') {
          setResolvedOpaqueResult({
            handle: rawSelectedResultParam,
            uid,
            resultId: target.resultId,
            error: null,
          });
        } else {
          setResolvedOpaqueResult({
            handle: rawSelectedResultParam,
            uid,
            resultId: null,
            error: 'This Activity result opens on its dedicated result page.',
          });
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        const message = err instanceof ResultHandleClientError
          ? err.code === 'forbidden' || err.code === 'unauthorized'
            ? 'You do not have access to this result.'
            : err.code === 'not_found'
              ? 'This result is no longer available.'
              : 'Could not open this result right now. Please try again.'
          : 'Could not open this result right now. Please try again.';
        setResolvedOpaqueResult({
          handle: rawSelectedResultParam,
          uid,
          resultId: null,
          error: message,
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [isSelectedResultOpaque, rawSelectedResultParam, user?.uid]);

  const opaqueResolutionMatches = isSelectedResultOpaque
    && Boolean(user?.uid)
    && resolvedOpaqueResult !== null
    && resolvedOpaqueResult.handle === rawSelectedResultParam
    && resolvedOpaqueResult.uid === user?.uid;
  const isResolvingHandle = isSelectedResultOpaque && Boolean(user?.uid) && !opaqueResolutionMatches;
  const opaqueHandleError = opaqueResolutionMatches ? resolvedOpaqueResult.error : null;
  const selectedResultId = isSelectedResultOpaque
    ? (opaqueResolutionMatches ? resolvedOpaqueResult.resultId : null)
    : rawSelectedResultParam;

  const [entryFilters] = useState<{ pending: boolean; period: AcademicRecordPeriod | null }>(() => {
    const period = searchParams.get('period');
    return {
      pending: searchParams.get('status') === 'pending',
      period: period === 'quarter' || period === 'year' || period === 'all' ? period : null,
    };
  });
  const [dateRange, setDateRange] = useState<AcademicRecordPeriod>(entryFilters.period ?? 'all');
  const [trackFilter, setTrackFilter] = useState<AcademicRecordTrackFilter>('all');
  const [skillFilter, setSkillFilter] = useState<IeltsSkillFilter>('all');
  const [status, setStatus] = useState<'all' | 'pending'>(entryFilters.pending ? 'pending' : 'all');
  const [query, setQuery] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<string | null>(null);
  const searchChanged = useRef(false);
  const [viewStateHydrated, setViewStateHydrated] = useState(false);

  const initialCache = user?.uid
    ? academicRecordResultsCache.get(getAcademicRecordResultsCacheKey(user.uid, 'all')) ?? null
    : null;
  const [results, setResults] = useState<EnhancedTestResultRecord[]>(() => initialCache ?? []);
  const [loading, setLoading] = useState(() => Boolean(user?.uid) && !initialCache);
  const [error, setError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);

  const [pendingScrollY, setPendingScrollY] = useState<number | null>(null);
  const hasRestoredScrollRef = useRef(false);
  const fetchRequestIdRef = useRef(0);
  const { ref: sheetRef, getPosition: getSheetPosition, restore: restoreSheet } =
    useAcademicRecordSheet('history', !loading || results.length > 0);

  // Restore lightweight history filters & scroll position (CJ-6, AR-7)
  useEffect(() => {
    if (!user?.uid) {
      setViewStateHydrated(true);
      return;
    }

    let cancelled = false;
    void loadStudentViewState(user.uid, 'academic-record-history')
      .then((stored) => {
        if (cancelled || !stored) return;
        // A pending shortcut starts with the same scope as the Overview count.
        // Restore search and scroll on revisits within that same filtered view.
        if (entryFilters.pending && returnState?.recordReturn?.source === 'pending') return;
        if (!entryFilters.period && (stored.period === 'quarter' || stored.period === 'year' || stored.period === 'all')) {
          setDateRange(stored.period);
        }
        const storedTrack = stored.filters?.track;
        if (storedTrack === 'all' || storedTrack === 'ielts' || storedTrack === 'thcs' || storedTrack === 'books') {
          setTrackFilter(storedTrack);
        }
        const storedSkill = stored.filters?.skill;
        if (
          storedSkill === 'all'
          || storedSkill === 'reading'
          || storedSkill === 'listening'
          || storedSkill === 'writing'
          || storedSkill === 'speaking'
        ) {
          setSkillFilter(storedSkill);
        }
        if (typeof stored.scrollY === 'number' && stored.scrollY > 0) {
          setPendingScrollY(stored.scrollY);
        }
        if (typeof stored.query === 'string') setQuery(stored.query);
        if (!entryFilters.pending && (stored.filters?.status === 'pending' || stored.filters?.status === 'all')) {
          setStatus(stored.filters.status);
        }
      })
      .finally(() => {
        if (!cancelled) setViewStateHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, [entryFilters, returnState?.recordReturn?.source, user?.uid]);

  useEffect(() => {
    if (!user?.uid || !viewStateHydrated) return;
    void saveStudentViewState(user.uid, 'academic-record-history', {
      period: dateRange,
      query,
      scrollY: getSheetPosition(),
      filters: {
        track: trackFilter,
        skill: skillFilter,
        status,
      },
    });
  }, [dateRange, getSheetPosition, query, skillFilter, status, trackFilter, user?.uid, viewStateHydrated]);

  const fetchResults = useCallback(async () => {
    if (!user?.uid) return;

    const requestId = ++fetchRequestIdRef.current;
    const cacheKey = getAcademicRecordResultsCacheKey(user.uid, dateRange);
    const cached = academicRecordResultsCache.get(cacheKey) ?? null;
    if (cached) {
      setResults(cached);
    } else {
      setResults([]);
    }

    setLoading(!cached);
    setError(null);

    try {
      const fetched = await fetchAcademicRecordResults(user.uid, dateRange);
      academicRecordResultsCache.set(cacheKey, fetched);
      if (requestId !== fetchRequestIdRef.current) return;
      setAccessDenied(false);
      setResults(fetched);
    } catch (err) {
      if (requestId !== fetchRequestIdRef.current) return;
      console.error('Error fetching result history:', err);
      if (isPermissionDeniedError(err)) {
        clearAcademicRecordCachesForStudent(user.uid);
        setResults([]);
        setAccessDenied(true);
        setError('You no longer have permission to view this result history.');
      } else {
        setAccessDenied(false);
        setError(
          cached && cached.length > 0
            ? 'Could not refresh your latest history. Showing cached records.'
            : 'Failed to load your result history. Please try again.',
        );
      }
    } finally {
      if (requestId === fetchRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [dateRange, user?.uid]);

  useEffect(() => {
    if (!user?.uid) {
      setResults([]);
      setLoading(false);
      setError(null);
      return;
    }

    const cached = academicRecordResultsCache.get(
      getAcademicRecordResultsCacheKey(user.uid, dateRange),
    );
    if (cached) {
      setResults(cached);
      setLoading(false);
    }

    void fetchResults();
  }, [dateRange, fetchResults, user?.uid]);

  // Restore scroll position once both data and saved view state are ready
  useLayoutEffect(() => {
    if (loading || hasRestoredScrollRef.current || pendingScrollY === null) return;
    hasRestoredScrollRef.current = true;
    restoreSheet(pendingScrollY);
  }, [loading, pendingScrollY, restoreSheet]);

  const persistCurrentScroll = useCallback(() => {
    if (!user?.uid) return;
    void saveStudentViewState(user.uid, 'academic-record-history', {
      period: dateRange,
      scrollY: getSheetPosition(),
      query,
      filters: {
        track: trackFilter,
        skill: skillFilter,
        status,
      },
    });
  }, [dateRange, getSheetPosition, query, skillFilter, status, trackFilter, user?.uid]);

  const homeworkReleaseReady = !isHomeworkLoading && !homeworkError;
  const { visibleResults, lockedResultIds, releasedResultIds } = useMemo(
    () => filterAuthorizedAcademicResults(results, homeworkItems, isHomeworkLoading, homeworkError),
    [homeworkError, homeworkItems, isHomeworkLoading, results],
  );

  const bookActivityResults = useMemo(
    () => deriveAcademicRecordBookResults({
      studentId: user?.uid || '',
      homeworkItems,
      dateRange: dateRange === 'year' ? '12m' : dateRange,
    }),
    [dateRange, homeworkItems, user?.uid],
  );

  const monthGroups = useMemo(
    () => buildMonthGroupedHistoryItems({
      results: visibleResults,
      bookRows: bookActivityResults,
      track: trackFilter,
      skill: skillFilter,
      query,
      status,
    }),
    [bookActivityResults, query, skillFilter, status, trackFilter, visibleResults],
  );

  const totalCount = useMemo(
    () => monthGroups.reduce((sum, group) => sum + group.entries.length, 0),
    [monthGroups],
  );

  const handleOpenEntry = useCallback(
    (entry: AcademicHistoryEntry) => {
      if (entry.kind === 'book') {
        if (entry.bookRow.resultHandle) {
          void openResultDetail(
            entry.bookRow.resultHandle,
            {
              state: {
                returnContext: {
                  route: 'STUDENT_ACADEMIC_RECORD_HISTORY',
                  originLabel: 'Result History',
                },
              },
            },
            {
              onBeforeNavigate: () => {
                persistCurrentScroll();
                trackAction('openBookActivityResult', {
                  homeworkId: entry.bookRow.homeworkId,
                  activityId: entry.bookRow.activityId,
                  source: 'result_history',
                });
              },
            },
          );
          return;
        }
        persistCurrentScroll();
        trackAction('openBookActivityResult', {
          homeworkId: entry.bookRow.homeworkId,
          activityId: entry.bookRow.activityId,
          source: 'result_history',
        });
        navigateTo('STUDENT_HOMEWORK_DETAIL', { homeworkId: entry.bookRow.homeworkId });
        return;
      }

      if (lockedResultIds.has(entry.resultId)) {
        toast.info('This homework result will be available once your teacher releases feedback.');
        return;
      }

      void runWithOpaqueHandle(entry.resultId, (handle) => {
        persistCurrentScroll();
        setSelectedEntry(entry.resultId);
        setSearchParams((previous) => {
          const next = new URLSearchParams(previous);
          next.set('result', handle);
          return next;
        }, { state: location.state });
        trackAction('openSlidePanel', { resultId: entry.resultId, source: 'result_history' });
      });
    },
    [location.state, lockedResultIds, navigateTo, openResultDetail, persistCurrentScroll, runWithOpaqueHandle, setSearchParams, trackAction],
  );

  const handleAttemptSelect = useCallback(
    (nextResultId: string) => {
      if (lockedResultIds.has(nextResultId)) return;
      void runWithOpaqueHandle(
        nextResultId,
        (nextHandle) => {
          setSearchParams((previous) => {
            const next = new URLSearchParams(previous);
            next.set('result', nextHandle);
            return next;
          }, { replace: true, state: location.state });
          trackAction('selectAttempt', { resultId: nextResultId, surface: 'result_history' });
        },
        {
          forceMint: isSelectedResultOpaque,
          errorMessage: 'Could not open that attempt right now. Please try again.',
        },
      );
    },
    [isSelectedResultOpaque, location.state, lockedResultIds, runWithOpaqueHandle, setSearchParams, trackAction],
  );

  const handleClosePanel = useCallback(() => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete('result');
      return next;
    }, { replace: true, state: location.state });
    trackAction('closeSlidePanel', { source: 'result_history' });
  }, [location.state, setSearchParams, trackAction]);

  // Allow `?result=<id>` (including locked homework IDs) to open ResultSlidePanel so the
  // fail-closed warm restricted-homework notice + Close button renders cleanly (RP-8, Q185).
  const canOpenSelectedResult = Boolean(selectedResultId) && !isResolvingHandle && !opaqueHandleError && !accessDenied;

  const changeFilter = (filter: string, value?: string) => {
    restoreSheet(0);
    trackAction('filterAcademicRecord', { surface: 'history', filter, value });
  };
  const changeTrack = (track: AcademicRecordTrackFilter) => {
    changeFilter('track', track);
    setTrackFilter(track);
    if (track !== 'ielts') setSkillFilter('all');
  };
  const changePeriod = (period: AcademicRecordPeriod) => {
    changeFilter('period', period);
    setDateRange(period);
    if (searchParams.has('period')) {
      const next = new URLSearchParams(searchParams);
      next.set('period', period);
      setSearchParams(next, { replace: true, state: location.state });
    }
  };
  const changeStatus = (value: 'all' | 'pending') => {
    changeFilter('status', value);
    setStatus(value);
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value === 'pending') next.set('status', value);
      else next.delete('status');
      return next;
    }, { replace: true, state: location.state });
  };
  const jumpToMonth = (key: string) => {
    const heading = sheetRef.current?.ownerDocument.getElementById(`history-month-${key}`);
    const group = heading?.parentElement;
    if (!heading || !group || !sheetRef.current) return;
    trackAction('jumpToRecordMonth');
    if (getComputedStyle(sheetRef.current).overflowY === 'auto') {
      const position = group.getBoundingClientRect().top - sheetRef.current.getBoundingClientRect().top;
      restoreSheet(Math.max(0, sheetRef.current.scrollTop + position - sheetRef.current.clientTop));
    } else {
      group.scrollIntoView({ block: 'start' });
    }
    heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
  };

  const statusFilters = (
    <div className="student-rec__chip-row" role="group" aria-label="Filter history by status">
      <button type="button" className="student-rec__filter-chip" aria-pressed={status === 'all'} onClick={() => changeStatus('all')}>All statuses</button>
      <button type="button" className="student-rec__filter-chip" data-tone="pending" aria-pressed={status === 'pending'} onClick={() => changeStatus('pending')}>Awaiting grading</button>
    </div>
  );

  return (
    <StudentLayout mobileTitle="Result History">
      <div className="student-rec student-rec--history">
        <header className="student-rec__history-heading">
          <div className="student-rec__history-title">
            <StudentMarkedHeading as="h1">Result history</StudentMarkedHeading>
          </div>
        </header>

        <AcademicRecordSplit label="History filters" filters={
          <div className="student-rec__history-anchor">
            <button type="button" className="student-rec__quiet-link student-rec__history-back" onClick={() => {
              persistCurrentScroll();
              trackAction('openAcademicRecordFromHistory');
              navigateTo(
                'STUDENT_ACADEMIC_RECORD',
                undefined,
                returnState?.recordReturn ? { state: returnState } : undefined,
              );
            }}>‹ Academic Record</button>
            <label className="student-rec__history-search">
              <span className="sr-only">Search records</span>
              <input type="search" placeholder="Search records" value={query} maxLength={200}
                onChange={(event) => {
                  searchChanged.current = true;
                  restoreSheet(0);
                  setQuery(event.target.value);
                }}
                onBlur={() => {
                  if (!searchChanged.current) return;
                  searchChanged.current = false;
                  trackAction('filterAcademicRecord', { surface: 'history', filter: 'search', active: Boolean(query.trim()) });
                }}
              />
            </label>

            {isMobile ? (
              <div className="student-rec__history-mobile-bar">
                <label className="student-rec__period-select-wrap">
                  <span className="sr-only">Filter history by time period</span>
                  <select className="student-rec__period-select" value={dateRange} onChange={(event) => changePeriod(event.target.value as AcademicRecordPeriod)}>
                    {ACADEMIC_RECORD_PERIOD_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <button ref={filtersTriggerRef} type="button" className="student-rec__filters-btn" data-testid="history-mobile-filters-btn"
                  aria-haspopup="dialog" aria-expanded={filtersSheetOpen}
                  onClick={() => {
                    trackAction('toggleRecordControls', { control: 'historyFilters', open: true });
                    setFiltersSheetOpen(true);
                  }}>
                  Filters{trackFilter !== 'all' || skillFilter !== 'all' || status !== 'all' ? ' · Active' : ''}
                </button>
              </div>
            ) : (
              <>
                <div className="student-rec__filter-group">
                  <span className="student-rec__anchor-label">Program</span>
                  <div className="student-rec__chip-row" role="group" aria-label="Filter by track">
                    {TRACK_OPTIONS.map(({ value, label }) => (
                      <button type="button" key={value} className="student-rec__filter-chip" aria-pressed={trackFilter === value}
                        onClick={() => changeTrack(value)} data-testid={`history-track-${value}`}>{label}</button>
                    ))}
                  </div>
                </div>

                {trackFilter === 'ielts' && (
                  <div className="student-rec__filter-group">
                    <span className="student-rec__anchor-label">IELTS skill</span>
                    <div className="student-rec__chip-row" role="group" aria-label="Filter by IELTS skill">
                      {[{ skill: 'all' as const, label: 'All skills' }, ...IELTS_SKILL_META].map(({ skill, label }) => (
                        <button type="button" key={skill} className="student-rec__filter-chip" aria-pressed={skillFilter === skill}
                          data-testid={`history-skill-${skill}`} onClick={() => {
                            changeFilter('skill', skill);
                            setSkillFilter(skill);
                          }}>{label}</button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="student-rec__filter-group">
                  <span className="student-rec__anchor-label">Period</span>
                  <div className="student-rec__chip-row" role="group" aria-label="Filter history by time period">
                    {ACADEMIC_RECORD_PERIOD_OPTIONS.map(({ value, label }) => (
                      <button type="button" key={value} className="student-rec__filter-chip" aria-pressed={dateRange === value} onClick={() => changePeriod(value)}>{label}</button>
                    ))}
                  </div>
                </div>

                <div className="student-rec__filter-group">
                  <span className="student-rec__anchor-label">Status</span>
                  {statusFilters}
                </div>

                {monthGroups.length > 1 && (
                  <div className="student-rec__filter-group student-rec__month-jump">
                    <span className="student-rec__anchor-label">Jump to</span>
                    <nav className="student-rec__month-nav" aria-label="Jump to month">
                      {monthGroups.map(({ monthKey, monthLabel, entries }) => (
                        <button
                          type="button"
                          key={monthKey}
                          className="student-rec__month-nav-btn"
                          onClick={() => jumpToMonth(monthKey)}
                        >
                          <span>{monthLabel}</span>
                          <small>{entries.length}</small>
                        </button>
                      ))}
                    </nav>
                  </div>
                )}
              </>
            )}
          </div>
        }>
          <AcademicRecordPaper title="Full history" count={totalCount} sheetRef={sheetRef}>
            {accessDenied ? (
              <StudentSectionState kind="error" title="Access unavailable" message={error || 'You no longer have permission to view this result history.'} />
            ) : (
              <>
                {error && <StudentSectionState kind="error" title="Could not load result history" message={error} onRetry={() => {
                  trackAction('retryAcademicRecord', { surface: 'history' });
                  void fetchResults();
                }} />}
                {loading && totalCount === 0 ? (
                  <StudentSectionState kind="loading" title="Loading your result history…" />
                ) : (
                  <AcademicRecordMonthRows groups={monthGroups} prefix="history" selectedId={selectedEntry ?? selectedResultId}
                    onOpen={handleOpenEntry} emptyTitle="No recorded results in this view"
                    emptyMessage="Try changing your search or filters." />
                )}
              </>
            )}
          </AcademicRecordPaper>
        </AcademicRecordSplit>
      </div>

      <StudentOverlaySurface
        open={isMobile && filtersSheetOpen}
        onClose={() => setFiltersSheetOpen(false)}
        variant="bottom-sheet"
        title="History filters"
        returnFocusTo={filtersTriggerRef}
        testId="history-filters-sheet"
        footer={
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
            <button
              type="button"
              className="student-btn student-btn--primary"
              style={{ width: '100%' }}
              onClick={() => {
                trackAction('toggleRecordControls', { control: 'historyFilters', open: false });
                setFiltersSheetOpen(false);
              }}
            >
              Show {totalCount} {totalCount === 1 ? 'result' : 'results'}
            </button>
            <button
              type="button"
              className="student-rec__quiet-link"
              style={{ justifyContent: 'center', width: '100%' }}
              onClick={() => {
                setTrackFilter('all');
                setSkillFilter('all');
                setQuery('');
                changeStatus('all');
              }}
            >
              Clear filters
            </button>
          </div>
        }
      >
        <div className="student-rec__sheet-fields">
          <label className="student-rec__sheet-field">
            <span>Track</span>
            <select
              value={trackFilter}
              onChange={(event) => changeTrack(event.target.value as AcademicRecordTrackFilter)}
            >
              {TRACK_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="student-rec__sheet-field">
            <span>Skill</span>
            <select
              value={skillFilter}
              disabled={trackFilter !== 'ielts' && trackFilter !== 'all'}
              onChange={(event) => {
                const nextSkill = event.target.value as IeltsSkillFilter;
                changeFilter('skill', nextSkill);
                if (nextSkill !== 'all') setTrackFilter('ielts');
                setSkillFilter(nextSkill);
              }}
            >
              <option value="all">All skills</option>
              {IELTS_SKILL_META.map((meta) => (
                <option key={meta.skill} value={meta.skill}>
                  {meta.label}
                </option>
              ))}
            </select>
          </label>
          {statusFilters}
        </div>
      </StudentOverlaySurface>

      {isResolvingHandle && !accessDenied && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Loading test result details"
          data-testid="academic-record-history-handle-resolving"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(15, 23, 42, 0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
          }}
        >
          <div style={{ background: '#ffffff', borderRadius: '12px', padding: '24px 32px', fontWeight: 600 }}>
            Loading result details…
          </div>
        </div>
      )}

      {!isResolvingHandle && opaqueHandleError && !accessDenied && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Result unavailable"
          data-testid="academic-record-history-handle-error"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(15, 23, 42, 0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
          }}
        >
          <div style={{ background: '#ffffff', borderRadius: '12px', padding: '24px 32px', maxWidth: '420px', textAlign: 'center' }}>
            <p style={{ marginBottom: '16px', fontWeight: 600 }}>{opaqueHandleError}</p>
            <button
              type="button"
              onClick={handleClosePanel}
              style={{ minHeight: 44, minWidth: 88, padding: '0.5rem 1.25rem', borderRadius: '8px', cursor: 'pointer' }}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {canOpenSelectedResult && selectedResultId && (
        <DeferredResultSlidePanel
          resultId={selectedResultId}
          onClose={handleClosePanel}
          onAttemptSelect={handleAttemptSelect}
          lockedResultIds={lockedResultIds}
          releasedResultIds={releasedResultIds}
          homeworkReleaseReady={homeworkReleaseReady}
          presentation="student"
        />
      )}
    </StudentLayout>
  );
}
