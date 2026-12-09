import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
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
  AcademicRecordResultRow,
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
  const { navigateTo } = useNavigation('student');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.academicRecords);
  const {
    homeworkItems,
    isLoading: isHomeworkLoading,
    error: homeworkError,
  } = useResolvedStudentHomeworkList(user?.uid || '');
  const [searchParams, setSearchParams] = useSearchParams();
  const { isMobile } = useScreenSize();
  const [filtersSheetOpen, setFiltersSheetOpen] = useState(false);
  const filtersTriggerRef = useRef<HTMLButtonElement>(null);

  const selectedResultId = searchParams.get('result');

  const [dateRange, setDateRange] = useState<AcademicRecordPeriod>('all');
  const [trackFilter, setTrackFilter] = useState<AcademicRecordTrackFilter>('all');
  const [skillFilter, setSkillFilter] = useState<IeltsSkillFilter>('all');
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
        if (stored.period === 'quarter' || stored.period === 'year' || stored.period === 'all') {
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
      })
      .finally(() => {
        if (!cancelled) setViewStateHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid || !viewStateHydrated) return;
    void saveStudentViewState(user.uid, 'academic-record-history', {
      period: dateRange,
      filters: {
        track: trackFilter,
        skill: skillFilter,
      },
    });
  }, [dateRange, skillFilter, trackFilter, user?.uid, viewStateHydrated]);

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
  useEffect(() => {
    if (loading || hasRestoredScrollRef.current || pendingScrollY === null) return;
    hasRestoredScrollRef.current = true;
    const targetY = pendingScrollY;
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: targetY, behavior: 'auto' });
    }
  }, [loading, pendingScrollY]);

  const persistCurrentScroll = useCallback(() => {
    if (!user?.uid) return;
    const currentY = typeof window !== 'undefined' ? Math.max(0, Math.round(window.scrollY || 0)) : 0;
    void saveStudentViewState(user.uid, 'academic-record-history', {
      period: dateRange,
      scrollY: currentY,
      filters: {
        track: trackFilter,
        skill: skillFilter,
      },
    });
  }, [dateRange, skillFilter, trackFilter, user?.uid]);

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
    }),
    [bookActivityResults, skillFilter, trackFilter, visibleResults],
  );

  const totalCount = useMemo(
    () => monthGroups.reduce((sum, group) => sum + group.entries.length, 0),
    [monthGroups],
  );

  const activePeriodLabel =
    ACADEMIC_RECORD_PERIOD_OPTIONS.find((opt) => opt.value === dateRange)?.label ?? 'All Time';

  const handleOpenEntry = useCallback(
    (entry: AcademicHistoryEntry) => {
      persistCurrentScroll();
      if (entry.kind === 'book') {
        trackAction('openBookActivityResult', {
          homeworkId: entry.bookRow.homeworkId,
          activityId: entry.bookRow.activityId,
          source: 'result_history',
        });
        if (entry.bookRow.resultHandle) {
          navigateTo('RESULT_DETAIL', { resultId: entry.bookRow.resultHandle }, {
            reason: 'student_history_book_activity_result',
            state: {
              returnContext: {
                route: 'STUDENT_ACADEMIC_RECORD_HISTORY',
                originLabel: 'Result History',
              },
            },
          });
          return;
        }
        navigateTo('STUDENT_HOMEWORK_DETAIL', { homeworkId: entry.bookRow.homeworkId }, {
          reason: 'student_history_book_activity_homework',
        });
        return;
      }

      if (lockedResultIds.has(entry.resultId)) {
        toast.info('This homework result will be available once your teacher releases feedback.');
        return;
      }

      setSearchParams({ result: entry.resultId });
      trackAction('openSlidePanel', { resultId: entry.resultId, source: 'result_history' });
    },
    [lockedResultIds, navigateTo, persistCurrentScroll, setSearchParams, trackAction],
  );

  const handleAttemptSelect = useCallback(
    (nextResultId: string) => {
      if (lockedResultIds.has(nextResultId)) return;
      setSearchParams({ result: nextResultId }, { replace: true });
      trackAction('selectAttempt', { resultId: nextResultId, surface: 'result_history' });
    },
    [lockedResultIds, setSearchParams, trackAction],
  );

  const handleClosePanel = useCallback(() => {
    setSearchParams({}, { replace: true });
    trackAction('closeSlidePanel', { source: 'result_history' });
  }, [setSearchParams, trackAction]);

  // Allow `?result=<id>` (including locked homework IDs) to open ResultSlidePanel so the
  // fail-closed warm restricted-homework notice + Close button renders cleanly (RP-8, Q185).
  const canOpenSelectedResult = Boolean(selectedResultId) && !accessDenied;

  return (
    <StudentLayout mobileTitle="Result History">
      <div className="student-rec">
        <button
          type="button"
          className="student-rec__quiet-link student-rec__history-back"
          onClick={() => {
            trackAction('openAcademicRecordFromHistory');
            navigateTo('STUDENT_ACADEMIC_RECORD', undefined, {
              reason: 'history_back_to_academic_record',
            });
          }}
        >
          ‹ Academic Record
        </button>

        <header style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <StudentMarkedHeading as="h1" style={{ fontSize: '1.85rem' }}>
            Result history
          </StudentMarkedHeading>
          <p className="student-rec__scope-note" style={{ margin: 0 }}>
            {totalCount} {totalCount === 1 ? 'record' : 'records'} · {activePeriodLabel}
          </p>
        </header>

        {isMobile ? (
          <div className="student-rec__history-mobile-bar">
            <label className="student-rec__period-select-wrap">
              <span className="sr-only">Filter history by time period</span>
              <select
                className="student-rec__period-select"
                value={dateRange}
                onChange={(event) => setDateRange(event.target.value as AcademicRecordPeriod)}
                aria-label="Filter history by time period"
              >
                {ACADEMIC_RECORD_PERIOD_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <button
              ref={filtersTriggerRef}
              type="button"
              className="student-rec__filters-btn"
              onClick={() => setFiltersSheetOpen(true)}
              data-testid="history-mobile-filters-btn"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="4" x2="20" y1="6" y2="6" />
                <line x1="4" x2="20" y1="12" y2="12" />
                <line x1="4" x2="20" y1="18" y2="18" />
                <circle cx="9" cy="6" r="2" fill="currentColor" />
                <circle cx="15" cy="12" r="2" fill="currentColor" />
                <circle cx="11" cy="18" r="2" fill="currentColor" />
              </svg>
              <span>
                Filters{trackFilter !== 'all' || skillFilter !== 'all' ? ' · Active' : ''}
              </span>
            </button>
          </div>
        ) : (
          <>
            <div className="student-rec__history-controls">
              <div className="student-rec__chip-row" role="group" aria-label="Filter by track">
                {TRACK_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className="student-rec__filter-chip"
                    aria-pressed={trackFilter === opt.value}
                    onClick={() => {
                      setTrackFilter(opt.value);
                      if (opt.value !== 'ielts') {
                        setSkillFilter('all');
                      }
                    }}
                    data-testid={`history-track-${opt.value}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="student-rec__period" role="group" aria-label="Filter history by time period">
                {ACADEMIC_RECORD_PERIOD_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="student-rec__period-btn"
                    aria-pressed={dateRange === option.value}
                    onClick={() => setDateRange(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            {trackFilter === 'ielts' && (
              <div className="student-rec__chip-row" role="group" aria-label="Filter by IELTS skill">
                <button
                  type="button"
                  className="student-rec__filter-chip"
                  aria-pressed={skillFilter === 'all'}
                  onClick={() => setSkillFilter('all')}
                >
                  All skills
                </button>
                {IELTS_SKILL_META.map((meta) => (
                  <button
                    key={meta.skill}
                    type="button"
                    className="student-rec__filter-chip"
                    aria-pressed={skillFilter === meta.skill}
                    onClick={() => setSkillFilter(meta.skill)}
                    data-testid={`history-skill-${meta.skill}`}
                  >
                    {meta.label}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {accessDenied ? (
          <StudentSectionState
            kind="error"
            title="Access unavailable"
            message={error || 'You no longer have permission to view this result history.'}
          />
        ) : (
          <>
            {error && (
              <StudentSectionState
                kind="error"
                title="Could not load result history"
                message={error}
                onRetry={() => void fetchResults()}
              />
            )}

            {loading && totalCount === 0 ? (
              <StudentSectionState kind="loading" title="Loading your result history…" />
            ) : monthGroups.length === 0 ? (
              <StudentSectionState
                kind="empty"
                title="No recorded results in this view"
                message="Try widening the time period or switching the track filter."
              />
            ) : (
              monthGroups.map((group) => (
                <section
                  key={group.monthKey}
                  className="student-rec__month-group"
                  aria-labelledby={`history-month-${group.monthKey}`}
                  data-testid={`history-month-${group.monthKey}`}
                >
                  <h2 id={`history-month-${group.monthKey}`} className="student-rec__month-label">
                    {group.monthLabel}
                  </h2>
                  <div className="student-rec__month-card">
                    {group.entries.map((entry) => (
                      <AcademicRecordResultRow
                        key={entry.id}
                        title={entry.title}
                        subtitle={entry.subtitle}
                        sigil={entry.sigil}
                        sigilTone={entry.sigilTone}
                        score={entry.score}
                        showUnit
                        iconMode="icon"
                        onClick={() => handleOpenEntry(entry)}
                        testId={`history-row-${entry.id}`}
                      />
                    ))}
                  </div>
                </section>
              ))
            )}
          </>
        )}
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
              onClick={() => setFiltersSheetOpen(false)}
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
              onChange={(event) => {
                const nextTrack = event.target.value as AcademicRecordTrackFilter;
                setTrackFilter(nextTrack);
                if (nextTrack !== 'ielts') setSkillFilter('all');
              }}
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
        </div>
      </StudentOverlaySurface>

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
