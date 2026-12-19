import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { useOpaqueResultNavigation } from '../hooks/useOpaqueResultNavigation';
import { useResolvedStudentHomeworkList } from '../context/StudentShellDataContext';
import {
  deriveAcademicRecordBookResults,
  type AcademicRecordBookResultRow,
} from '../services/academicRecordBookResults.service';
import {
  getLatestResultPerTest,
  getThcsProgress,
  isPermissionDeniedError,
  type ThcsProgressData,
} from '@/services/academicRecordService';
import type { RouteName, RouteParams } from '../constants/routes';
import { isOpaqueResultHandle } from '../constants/resultHandleCodec';
import {
  resolveResultHandle,
  ResultHandleClientError,
} from '../services/resultHandleClient';
import type { EnhancedTestResultRecord } from '@/types/results.types';
import type { ProgressiveFeedbackRecord } from '@/types/academicRecord.types';
import { StudentLayout } from '../components/layout/StudentLayout';
import { StudentMarkedHeading, StudentOverlaySurface, StudentSectionState } from '../components/student/ui';
import { toast } from '../components/modern';
import {
  getProgressiveFeedback,
  refreshProgressiveFeedback,
} from '../services/progressiveFeedback.service';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { DeferredResultSlidePanel } from '../components/results/DeferredResultSlidePanel';
import AIMaintenanceBanner from '../components/ai/AIMaintenanceBanner';
import { useAIStatus } from '../hooks/useAIStatus';
import { useScreenSize } from '@/core/platform';
import {
  loadStudentViewState,
  saveStudentViewState,
} from '../services/studentViewState.service';
import {
  ACADEMIC_RECORD_PERIOD_OPTIONS,
  AcademicRecordBooksLens,
  AcademicRecordCourseLens,
  AcademicRecordIeltsLens,
  AcademicRecordOverview,
  AcademicRecordThcsLens,
  ProgressiveFeedbackOverlay,
  academicRecordFeedbackCache,
  academicRecordResultsCache,
  academicRecordThcsCache,
  clearAcademicRecordCachesForStudent,
  buildAcademicActivity,
  buildAcademicProgramTrends,
  computeOverviewMetrics,
  fetchAcademicRecordResults,
  filterAuthorizedAcademicResults,
  getAcademicRecordResultsCacheKey,
  getAcademicBookKey,
  getIeltsSkill,
  preloadAcademicRecordPageData,
  type AcademicRecordPeriod,
  type AcademicBookStatus,
  type IeltsSkillFilter,
} from '../components/student/academic-record';
import { useAcademicRecordSheet } from '../components/student/academic-record/useAcademicRecordSheet';
import '../components/student/academic-record/studentAcademicRecord.css';

export { preloadAcademicRecordPageData };

type AcademicRecordLens = 'overview' | 'thcs' | 'ielts' | 'course' | 'books';

const PRIMARY_LENSES: ReadonlyArray<{ readonly value: Exclude<AcademicRecordLens, 'course'>; readonly label: string }> = [
  { value: 'overview', label: 'Overview' },
  { value: 'thcs', label: 'THCS' },
  { value: 'ielts', label: 'IELTS' },
  { value: 'books', label: 'Book activities' },
];

const LENS_TITLES: Record<AcademicRecordLens, string> = {
  overview: 'Academic Record',
  thcs: 'THCS Progress',
  ielts: 'IELTS Progress',
  course: 'By Course',
  books: 'Book Activities',
};

interface AcademicRecordReturnContext {
  readonly route?: RouteName;
  readonly params?: RouteParams;
  readonly path?: string;
}

const ALLOWED_RETURN_ROUTES = new Set<RouteName>([
  'STUDENT_DASHBOARD',
  'STUDENT_HOMEWORK',
  'STUDENT_HOMEWORK_DETAIL',
  'STUDENT_LIBRARY',
  'STUDENT_LIBRARY_BOOKS',
  'STUDENT_ACADEMIC_RECORD_HISTORY',
  'STUDENT_COURSES',
  'STUDENT_COURSE_DETAIL',
  'STUDENT_CLASS_DETAIL',
  'STUDENT_AGENDA',
]);

function resolveValidatedReturnDestination(
  rawReturnContext: unknown,
): { route: RouteName; params?: RouteParams } | null {
  if (!rawReturnContext) return null;

  if (typeof rawReturnContext === 'object') {
    const ctx = rawReturnContext as AcademicRecordReturnContext;
    if (ctx.route && ALLOWED_RETURN_ROUTES.has(ctx.route)) {
      return { route: ctx.route, params: ctx.params };
    }
    if (typeof ctx.path === 'string') {
      return resolveReturnRouteFromPath(ctx.path);
    }
    return null;
  }

  if (typeof rawReturnContext === 'string') {
    return resolveReturnRouteFromPath(rawReturnContext);
  }

  return null;
}

function resolveReturnRouteFromPath(path: string): { route: RouteName; params?: RouteParams } | null {
  const cleanPath = path.split('?')[0]?.trim() ?? '';
  if (!cleanPath.startsWith('/student') || cleanPath.includes('..') || cleanPath.includes('\\')) {
    return null;
  }
  if (cleanPath === '/student' || cleanPath === '/student/dashboard') {
    return { route: 'STUDENT_DASHBOARD' };
  }
  if (cleanPath === '/student/library') return { route: 'STUDENT_LIBRARY' };
  if (cleanPath === '/student/library/books') return { route: 'STUDENT_LIBRARY_BOOKS' };
  if (cleanPath === '/student/homework') return { route: 'STUDENT_HOMEWORK' };
  if (cleanPath === '/student/academic-record/history') return { route: 'STUDENT_ACADEMIC_RECORD_HISTORY' };
  if (cleanPath === '/student/courses') return { route: 'STUDENT_COURSES' };
  if (cleanPath === '/student/agenda') return { route: 'STUDENT_AGENDA' };

  const hwMatch = /^\/student\/homework\/([^/]+)$/.exec(cleanPath);
  if (hwMatch?.[1]) return { route: 'STUDENT_HOMEWORK_DETAIL', params: { homeworkId: hwMatch[1] } };
  const courseMatch = /^\/student\/courses\/([^/]+)$/.exec(cleanPath);
  if (courseMatch?.[1]) return { route: 'STUDENT_COURSE_DETAIL', params: { courseId: courseMatch[1] } };
  const classMatch = /^\/student\/classes\/([^/]+)$/.exec(cleanPath);
  if (classMatch?.[1]) return { route: 'STUDENT_CLASS_DETAIL', params: { classId: classMatch[1] } };

  return null;
}

/**
 * Student Academic Record host page (PRD 0064 AR-1..AR-8).
 *
 * Data-loading contract (`documentation/rules/student-data-loading.md`):
 * - Canonical Book Homework & release-lock owner: `StudentShellDataContext` (`useResolvedStudentHomeworkList`).
 * - Page host owns base results, THCS progress, and Progressive Feedback via shared module caches
 *   (stale-while-revalidate; zero duplicate fetches on lens switch; zero write-on-read).
 * - Full result detail loads strictly on demand via `DeferredResultSlidePanel`.
 */
export const AcademicRecordPage: React.FC = () => {
  const { user } = useAuth();
  const { navigateTo } = useAppNavigate();
  const { openResultDetail, runWithOpaqueHandle } = useOpaqueResultNavigation();
  const {
    homeworkItems,
    isLoading: isHomeworkLoading,
    error: homeworkError,
  } = useResolvedStudentHomeworkList(user?.uid || '');
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.academicRecords);
  const [{ maintenance: aiMaintenance, loaded: aiStatusLoaded }] = useAIStatus();
  const { isMobile } = useScreenSize();

  const initialResultsCache = user?.uid
    ? academicRecordResultsCache.get(getAcademicRecordResultsCacheKey(user.uid, 'all')) ?? null
    : null;
  const initialFeedbackCache = user?.uid && academicRecordFeedbackCache.has(user.uid)
    ? academicRecordFeedbackCache.get(user.uid) ?? null
    : null;
  const initialThcsCache = user?.uid && academicRecordThcsCache.has(user.uid)
    ? academicRecordThcsCache.get(user.uid) ?? null
    : null;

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

  const [results, setResults] = useState<EnhancedTestResultRecord[]>(() => initialResultsCache ?? []);
  const [allTimeResults, setAllTimeResults] = useState<EnhancedTestResultRecord[]>(() => initialResultsCache ?? []);
  const [loading, setLoading] = useState(() => Boolean(user?.uid) && !initialResultsCache);
  const [error, setError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [progressiveFeedback, setProgressiveFeedback] = useState<ProgressiveFeedbackRecord | null>(
    () => initialFeedbackCache,
  );
  const [progressiveFeedbackLoading, setProgressiveFeedbackLoading] = useState(
    () => Boolean(user?.uid) && !(user?.uid && academicRecordFeedbackCache.has(user.uid)),
  );
  const [progressiveFeedbackError, setProgressiveFeedbackError] = useState<string | null>(null);
  const [thcsProgress, setThcsProgress] = useState<ThcsProgressData | null>(() => initialThcsCache);
  const [thcsLoading, setThcsLoading] = useState(
    () => Boolean(user?.uid) && !(user?.uid && academicRecordThcsCache.has(user.uid)),
  );
  const [thcsError, setThcsError] = useState<string | null>(null);

  const [dateRange, setDateRange] = useState<AcademicRecordPeriod>('all');
  const [activeLens, setActiveLens] = useState<AcademicRecordLens>('overview');
  const [selectedIeltsSkill, setSelectedIeltsSkill] = useState<IeltsSkillFilter>('all');
  const [selectedBook, setSelectedBook] = useState('');
  const [bookStatus, setBookStatus] = useState<AcademicBookStatus>('all');
  const [selectedCourse, setSelectedCourse] = useState('');
  const [lastResults, setLastResults] = useState<Partial<Record<AcademicRecordLens, string>>>({});
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [periodSheetOpen, setPeriodSheetOpen] = useState(false);
  const [feedbackOverlayOpen, setFeedbackOverlayOpen] = useState(false);
  const [viewStateHydrated, setViewStateHydrated] = useState(false);
  const [returnScroll, setReturnScroll] = useState<number | null>(null);

  const moreAnchorRef = useRef<HTMLDivElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const periodTriggerRef = useRef<HTMLButtonElement>(null);
  const feedbackTriggerRef = useRef<HTMLButtonElement>(null);
  const periodButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const fetchRequestIdRef = useRef(0);
  const historyTriggerRef = useRef<HTMLButtonElement>(null);
  const pendingTriggerRef = useRef<HTMLButtonElement>(null);
  const booksTriggerRef = useRef<HTMLButtonElement>(null);
  const bookPreviewTriggerRef = useRef<HTMLButtonElement>(null);
  const bookShortcutUsed = useRef<'all' | 'preview' | null>(null);
  const lensButtons = useRef<Partial<Record<AcademicRecordLens, HTMLButtonElement | null>>>({});
  const historyReturnHandled = useRef(false);
  const { ref: sheetRef, getPosition: getSheetPosition, restore: restoreSheet } =
    useAcademicRecordSheet(activeLens, !loading || results.length > 0);
  const resetRecordsView = Boolean((location.state as { resetRecordsView?: boolean } | null)?.resetRecordsView);

  // Restore lightweight view state (lens, period, skill) — explicit URL/state overrides (CJ-2, CJ-6)
  useEffect(() => {
    if (!user?.uid) {
      setViewStateHydrated(true);
      return;
    }

    let cancelled = false;
    void loadStudentViewState(user.uid, 'academic-record')
      .then((stored) => {
        if (cancelled || !stored) return;
        if (resetRecordsView) return;

        if (
          stored.lens === 'overview'
          || stored.lens === 'thcs'
          || stored.lens === 'ielts'
          || stored.lens === 'course'
          || stored.lens === 'books'
        ) {
          setActiveLens(stored.lens);
        }
        if (stored.period === 'quarter' || stored.period === 'year' || stored.period === 'all') {
          setDateRange(stored.period);
        }
        const storedSkill = stored.filters?.skill;
        if (
          storedSkill === 'all'
          || storedSkill === 'reading'
          || storedSkill === 'listening'
          || storedSkill === 'writing'
          || storedSkill === 'speaking'
        ) {
          setSelectedIeltsSkill(storedSkill);
        }
        if (typeof stored.filters?.book === 'string') setSelectedBook(stored.filters.book);
        if (stored.filters?.bookStatus === 'graded' || stored.filters?.bookStatus === 'pending' || stored.filters?.bookStatus === 'all') {
          setBookStatus(stored.filters.bookStatus);
        }
        if (typeof stored.filters?.course === 'string') setSelectedCourse(stored.filters.course);
        if (typeof stored.scrollY === 'number') setReturnScroll(stored.scrollY);
      })
      .finally(() => {
        if (!cancelled) setViewStateHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, [resetRecordsView, user?.uid]);

  useLayoutEffect(() => {
    if (returnScroll === null || loading || !sheetRef.current) return;
    restoreSheet(returnScroll);
    setReturnScroll(null);
  }, [loading, restoreSheet, returnScroll, sheetRef]);

  const persistView = useCallback(() => {
    if (!user?.uid || !viewStateHydrated) return;
    void saveStudentViewState(user.uid, 'academic-record', {
      lens: activeLens,
      period: dateRange,
      scrollY: getSheetPosition(),
      filters: { skill: selectedIeltsSkill, book: selectedBook, bookStatus, course: selectedCourse },
    });
  }, [activeLens, bookStatus, dateRange, getSheetPosition, selectedBook, selectedCourse, selectedIeltsSkill, user?.uid, viewStateHydrated]);
  useEffect(persistView, [persistView]);

  // Close "More" popover on outside click or Escape (TavrixUI Popover interaction contract)
  useEffect(() => {
    if (!moreMenuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (moreAnchorRef.current && !moreAnchorRef.current.contains(event.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMoreMenuOpen(false);
        moreTriggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [moreMenuOpen]);

  // Fetch base results (stale-while-revalidate via module cache + monotonic stale-request guard)
  const fetchResults = useCallback(async () => {
    if (!user?.uid) return;

    const requestId = ++fetchRequestIdRef.current;
    const cacheKey = getAcademicRecordResultsCacheKey(user.uid, dateRange);
    const cachedResults = academicRecordResultsCache.get(cacheKey) ?? null;

    if (cachedResults) {
      setResults(cachedResults);
    } else {
      setResults([]);
    }

    setLoading(!cachedResults);
    setError(null);

    try {
      const fetchedResults = await fetchAcademicRecordResults(user.uid, dateRange);
      academicRecordResultsCache.set(cacheKey, fetchedResults);
      if (requestId !== fetchRequestIdRef.current) return;
      setAccessDenied(false);
      setResults(fetchedResults);
      if (dateRange === 'all') {
        setAllTimeResults(fetchedResults);
      }
    } catch (err) {
      if (requestId !== fetchRequestIdRef.current) return;
      console.error('Error fetching academic records:', err);
      if (isPermissionDeniedError(err)) {
        clearAcademicRecordCachesForStudent(user.uid);
        setResults([]);
        setAllTimeResults([]);
        setThcsProgress(null);
        setProgressiveFeedback(null);
        setFeedbackOverlayOpen(false);
        setAccessDenied(true);
        setError('You no longer have permission to view these academic records.');
      } else {
        setAccessDenied(false);
        setError(
          cachedResults && cachedResults.length > 0
            ? 'Could not refresh your latest academic records. Showing cached records.'
            : 'Failed to load your academic records. Please try again.',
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

    const cachedResults = academicRecordResultsCache.get(
      getAcademicRecordResultsCacheKey(user.uid, dateRange),
    );
    if (cachedResults) {
      setResults(cachedResults);
      setLoading(false);
    }

    void fetchResults();
  }, [dateRange, fetchResults, user?.uid]);

  // Keep an all-time result snapshot available so Progressive Feedback authorization stays
  // period-independent when the student switches to Last 3 Months or Last 12 Months (Q90, AR-8).
  useEffect(() => {
    if (!user?.uid || dateRange === 'all' || accessDenied) return;
    const allKey = getAcademicRecordResultsCacheKey(user.uid, 'all');
    const cachedAll = academicRecordResultsCache.get(allKey);
    if (cachedAll) {
      setAllTimeResults(cachedAll);
      return;
    }

    let cancelled = false;
    void fetchAcademicRecordResults(user.uid, 'all')
      .then((fetchedAll) => {
        academicRecordResultsCache.set(allKey, fetchedAll);
        if (!cancelled) {
          setAllTimeResults(fetchedAll);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (isPermissionDeniedError(err)) {
          clearAcademicRecordCachesForStudent(user.uid);
          setResults([]);
          setAllTimeResults([]);
          setThcsProgress(null);
          setProgressiveFeedback(null);
          setFeedbackOverlayOpen(false);
          setAccessDenied(true);
          setError('You no longer have permission to view these academic records.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessDenied, dateRange, user?.uid]);

  // Fetch THCS progress (stale-while-revalidate + section-owned error/retry, Q186)
  const loadThcsProgress = useCallback(async () => {
    if (!user?.uid) {
      setThcsProgress(null);
      setThcsLoading(false);
      setThcsError(null);
      return;
    }

    const hasCached = academicRecordThcsCache.has(user.uid);
    if (hasCached) {
      setThcsProgress(academicRecordThcsCache.get(user.uid) ?? null);
    }
    setThcsLoading(!hasCached);
    setThcsError(null);

    try {
      const nextProgress = await getThcsProgress(user.uid);
      setThcsProgress(nextProgress);
      academicRecordThcsCache.set(user.uid, nextProgress);
    } catch (err) {
      console.error('Failed to load THCS progress:', err);
      if (isPermissionDeniedError(err)) {
        academicRecordThcsCache.delete(user.uid);
        setThcsProgress(null);
        setThcsError('You do not have permission to view THCS progress right now.');
      } else {
        setThcsError('Could not load THCS progress. Please try again.');
      }
    } finally {
      setThcsLoading(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    void loadThcsProgress();
  }, [loadThcsProgress]);

  // Fail-closed homework release filtering (HW-8, CJ-5)
  const homeworkReleaseReady = !isHomeworkLoading && !homeworkError;
  const { visibleResults, lockedResultIds, releasedResultIds } = useMemo(
    () => filterAuthorizedAcademicResults(results, homeworkItems, isHomeworkLoading, homeworkError),
    [homeworkError, homeworkItems, isHomeworkLoading, results],
  );
  const visibleResultIdSet = useMemo(
    () => new Set(visibleResults.map((item) => item.resultId)),
    [visibleResults],
  );
  const isResultAllowedForProgressiveFeedback = useCallback(
    (item: EnhancedTestResultRecord): boolean => {
      if (!homeworkReleaseReady) return false;
      if (lockedResultIds.has(item.resultId)) return false;
      const isHomeworkResult =
        item.context?.type === 'homework'
        || Boolean((item as { homeworkId?: string }).homeworkId)
        || Boolean((item as { sessionId?: string }).sessionId?.startsWith('hw_'));
      if (isHomeworkResult) {
        return releasedResultIds.has(item.resultId);
      }
      return true;
    },
    [homeworkReleaseReady, lockedResultIds, releasedResultIds],
  );
  const hasLockedThcsHomework = useMemo(() => {
    if (!homeworkReleaseReady) return true;
    return homeworkItems.some((item) => {
      if (item.canViewFeedback) return false;
      const hw = item.homework as { materialType?: string; testType?: string };
      const kind = `${hw.materialType ?? ''} ${hw.testType ?? ''}`.toLowerCase();
      return kind.includes('thcs') || kind.includes('thpt');
    });
  }, [homeworkItems, homeworkReleaseReady]);

  // Fetch Progressive Feedback (preserving existing generation window & cooldown + section-owned retry)
  const loadProgressiveFeedback = useCallback(async () => {
    if (!user?.uid) {
      setProgressiveFeedback(null);
      setProgressiveFeedbackLoading(false);
      setProgressiveFeedbackError(null);
      return;
    }

    const hasCached = academicRecordFeedbackCache.has(user.uid);
    if (hasCached) {
      setProgressiveFeedback(academicRecordFeedbackCache.get(user.uid) ?? null);
    }
    setProgressiveFeedbackLoading(!hasCached);
    setProgressiveFeedbackError(null);

    try {
      const existing = await getProgressiveFeedback(user.uid);
      setProgressiveFeedback(existing);
      academicRecordFeedbackCache.set(user.uid, existing);

      const shouldRefresh =
        !existing
        || !existing.nextScheduledRefreshAt
        || Date.now() >= existing.nextScheduledRefreshAt;

      if (shouldRefresh && homeworkReleaseReady) {
        const refreshed = await refreshProgressiveFeedback(user.uid, {
          allowedResultFilter: isResultAllowedForProgressiveFeedback,
        });
        if (refreshed) {
          setProgressiveFeedback(refreshed);
          academicRecordFeedbackCache.set(user.uid, refreshed);
        }
      }
    } catch (err) {
      console.error('Failed to load progressive feedback:', err);
      if (isPermissionDeniedError(err)) {
        academicRecordFeedbackCache.delete(user.uid);
        setProgressiveFeedback(null);
        setProgressiveFeedbackError('You do not have permission to view progressive feedback.');
      } else {
        setProgressiveFeedbackError('Could not load progressive feedback right now.');
      }
    } finally {
      setProgressiveFeedbackLoading(false);
    }
  }, [homeworkReleaseReady, isResultAllowedForProgressiveFeedback, user?.uid]);

  useEffect(() => {
    void loadProgressiveFeedback();
  }, [loadProgressiveFeedback]);

  // Handle incoming router state
  useEffect(() => {
    const state = location.state as { resultId?: string; showResult?: boolean; resetRecordsView?: boolean; returnContext?: unknown } | null;
    if (state?.resultId && state?.showResult) {
      void runWithOpaqueHandle(state.resultId, (handle) => {
        setSearchParams(
          { result: handle },
          {
            replace: true,
            ...(state.returnContext ? { state: { returnContext: state.returnContext } } : {}),
          },
        );
      });
    }
    if (state?.resetRecordsView) {
      setSearchParams({}, { replace: true });
      setActiveLens('overview');
    }
  }, [location.state, runWithOpaqueHandle, setSearchParams]);

  // Period-independent all-time authorized IDs so switching to Last 3 Months never suppresses
  // valid Progressive Feedback while locked or unconfirmed homework IDs still fail closed (Q90, AR-8, HW-8).
  const allTimeAuthorizedResultIdSet = useMemo(() => {
    const ids = new Set<string>();
    for (const item of allTimeResults) {
      if (item?.resultId && isResultAllowedForProgressiveFeedback(item)) {
        ids.add(item.resultId);
      }
    }
    for (const item of visibleResults) {
      if (item?.resultId) {
        ids.add(item.resultId);
      }
    }
    return ids;
  }, [allTimeResults, isResultAllowedForProgressiveFeedback, visibleResults]);

  // Suppress Progressive Feedback unless release policy is ready and every source result is authorized (HW-8)
  const progressiveFeedbackContainsLocked = useMemo(() => {
    if (!progressiveFeedback) return false;
    if (!homeworkReleaseReady) return true;
    const basedOn = progressiveFeedback.basedOnResultIds ?? [];
    if (basedOn.length === 0) return false;
    return basedOn.some(
      (id) => lockedResultIds.has(id) || (!releasedResultIds.has(id) && !allTimeAuthorizedResultIdSet.has(id)),
    );
  }, [allTimeAuthorizedResultIdSet, homeworkReleaseReady, lockedResultIds, progressiveFeedback, releasedResultIds]);
  const visibleProgressiveFeedback = progressiveFeedbackContainsLocked ? null : progressiveFeedback;

  const latestResults = useMemo(() => getLatestResultPerTest(visibleResults), [visibleResults]);

  const overviewMetrics = useMemo(
    () => computeOverviewMetrics(visibleResults, latestResults),
    [latestResults, visibleResults],
  );
  const academicActivity = useMemo(() => buildAcademicActivity(
    filterAuthorizedAcademicResults(allTimeResults, homeworkItems, isHomeworkLoading, homeworkError).visibleResults,
    new Date(),
  ), [allTimeResults, homeworkItems, isHomeworkLoading, homeworkError]);
  const programTrends = useMemo(() => buildAcademicProgramTrends(visibleResults), [visibleResults]);

  const ieltsResults = useMemo(
    () => latestResults.filter((result) => getIeltsSkill(result) !== null),
    [latestResults],
  );

  const bookActivityResults = useMemo<readonly AcademicRecordBookResultRow[]>(
    () => deriveAcademicRecordBookResults({
      studentId: user?.uid || '',
      homeworkItems,
      dateRange: dateRange === 'year' ? '12m' : dateRange,
    }),
    [dateRange, homeworkItems, user?.uid],
  );

  const handleOpenResult = useCallback(
    (resultId: string) => {
      if (lockedResultIds.has(resultId)) {
        toast.info('This homework result will be available once your teacher releases feedback.');
        return;
      }
      void runWithOpaqueHandle(resultId, (handle) => {
        setLastResults((previous) => ({ ...previous, [activeLens]: resultId }));
        setSearchParams({ result: handle });
        trackAction('openSlidePanel', { resultId });
      });
    },
    [activeLens, lockedResultIds, runWithOpaqueHandle, setSearchParams, trackAction],
  );

  const handleAttemptSelect = useCallback(
    (nextResultId: string) => {
      if (lockedResultIds.has(nextResultId)) return;
      void runWithOpaqueHandle(
        nextResultId,
        (nextHandle) => {
          setSearchParams({ result: nextHandle }, { replace: true });
          trackAction('selectAttempt', { resultId: nextResultId, surface: 'academic_record' });
        },
        {
          forceMint: isSelectedResultOpaque,
          errorMessage: 'Could not open that attempt right now. Please try again.',
        },
      );
    },
    [isSelectedResultOpaque, lockedResultIds, runWithOpaqueHandle, setSearchParams, trackAction],
  );

  const validatedReturnDestination = useMemo(() => {
    const navState = location.state as { returnContext?: unknown } | null;
    return resolveValidatedReturnDestination(navState?.returnContext);
  }, [location.state]);

  const handleClosePanel = useCallback(() => {
    trackAction('closeSlidePanel');
    if (validatedReturnDestination) {
      navigateTo(validatedReturnDestination.route, validatedReturnDestination.params, {
        replace: true,
      });
      return;
    }
    setSearchParams({}, { replace: true });
  }, [navigateTo, setSearchParams, trackAction, validatedReturnDestination]);

  const handleOpenBookActivityResult = useCallback(
    (row: AcademicRecordBookResultRow) => {
      if (row.resultHandle) {
        void openResultDetail(
          row.resultHandle,
          {
            state: {
              returnContext: {
                route: 'STUDENT_ACADEMIC_RECORD',
                originLabel: 'Academic Record',
              },
            },
          },
          {
            onBeforeNavigate: () => {
              persistView();
              trackAction('openBookActivityResult', {
                homeworkId: row.homeworkId,
                activityId: row.activityId,
              });
            },
          },
        );
        return;
      }
      persistView();
      trackAction('openBookActivityResult', {
        homeworkId: row.homeworkId,
        activityId: row.activityId,
      });
      navigateTo('STUDENT_HOMEWORK_DETAIL', { homeworkId: row.homeworkId });
    },
    [navigateTo, openResultDetail, persistView, trackAction],
  );

  const handleOpenHistory = (source: 'recent' | 'pending' | 'more') => {
    persistView();
    trackAction('openRecordHistory', { source });
    navigateTo('STUDENT_ACADEMIC_RECORD_HISTORY', undefined, {
      ...(source === 'pending' ? { query: { status: 'pending', period: dateRange } } : {}),
      state: { recordReturn: { source, position: getSheetPosition() } },
    });
  };

  const historyReturn = (location.state as {
    recordReturn?: { source: 'recent' | 'pending' | 'more'; position?: number };
  } | null)?.recordReturn;
  useLayoutEffect(() => {
    if (!historyReturn || historyReturnHandled.current || loading || !viewStateHydrated) return;
    const target = historyReturn.source === 'more' ? moreTriggerRef
      : historyReturn.source === 'pending' ? pendingTriggerRef : historyTriggerRef;
    if (target.current) {
      restoreSheet(historyReturn.position ?? 0);
      target.current.focus({ preventScroll: true });
      historyReturnHandled.current = true;
    }
  }, [historyReturn, loading, restoreSheet, viewStateHydrated]);

  useLayoutEffect(() => {
    if (activeLens === 'overview' && bookShortcutUsed.current) {
      const source = bookShortcutUsed.current === 'preview' ? bookPreviewTriggerRef.current : null;
      (source ?? booksTriggerRef.current)?.focus({ preventScroll: true });
      bookShortcutUsed.current = null;
    }
  }, [activeLens]);

  const handleFilter = (filter: string, value: string) => {
    restoreSheet(0);
    trackAction('filterAcademicRecord', { filter, value: filter === 'book' || filter === 'course' ? undefined : value });
  };

  const handlePeriodChange = (period: AcademicRecordPeriod) => {
    handleFilter('period', period);
    setDateRange(period);
  };

  const handleSelectLens = useCallback(
    (lens: AcademicRecordLens) => {
      if (lens === 'course' && moreMenuOpen) moreTriggerRef.current?.focus({ preventScroll: true });
      setActiveLens(lens);
      setMoreMenuOpen(false);
      trackAction('switchResultTab', { tab: lens, surface: 'main_view' });
    },
    [moreMenuOpen, trackAction],
  );

  const handleRefreshProgressiveFeedback = useCallback(async () => {
    if (!user?.uid) return;

    if (aiStatusLoaded && aiMaintenance) {
      trackAction('retryAiFeedback', { source: 'academic_record', outcome: 'blocked_maintenance' });
      toast.warning('AI feedback is currently in maintenance. Please try again later.');
      return;
    }

    try {
      trackAction('retryAiFeedback', { source: 'academic_record', outcome: 'manual_refresh' });
      setProgressiveFeedbackLoading(true);
      const refreshed = await refreshProgressiveFeedback(user.uid, {
        manual: true,
        force: true,
        allowedResultFilter: isResultAllowedForProgressiveFeedback,
      });
      setProgressiveFeedback(refreshed);
      academicRecordFeedbackCache.set(user.uid, refreshed);
      toast.success('Progressive feedback updated.');
    } catch (err) {
      console.error('Failed to manually refresh progressive feedback:', err);
      toast.error('Could not refresh progressive feedback right now.');
    } finally {
      setProgressiveFeedbackLoading(false);
    }
  }, [aiMaintenance, aiStatusLoaded, trackAction, user?.uid]);

  const handlePeriodKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = ACADEMIC_RECORD_PERIOD_OPTIONS.length;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % count;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + count) % count;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = count - 1;
    if (nextIndex !== null) {
      event.preventDefault();
      const nextOption = ACADEMIC_RECORD_PERIOD_OPTIONS[nextIndex];
      if (nextOption) {
        handlePeriodChange(nextOption.value);
        periodButtonRefs.current[nextIndex]?.focus();
      }
    }
  };

  const canManualRefresh = Boolean(progressiveFeedback)
    && (!progressiveFeedback?.nextEligibleManualRefreshAt || Date.now() >= progressiveFeedback.nextEligibleManualRefreshAt);
  const isProgressiveFeedbackRefreshDisabled =
    !canManualRefresh
    || progressiveFeedbackLoading
    || (aiStatusLoaded && aiMaintenance);
  const progressiveFeedbackRefreshTitle = aiStatusLoaded && aiMaintenance
    ? 'AI system is in maintenance while all available API keys cool down.'
    : canManualRefresh
      ? 'Refresh progressive feedback now'
      : 'Manual refresh becomes available 24 hours after the last manual refresh';

  const moreButtonLabel = activeLens === 'course' ? 'By course' : 'More';

  const periodScopeNote = dateRange === 'quarter'
    ? 'Showing recorded assessments from the last 90 days.'
    : dateRange === 'year'
      ? 'Showing recorded assessments from the last 12 months.'
      : '';

  const activePeriodLabel =
    ACADEMIC_RECORD_PERIOD_OPTIONS.find((opt) => opt.value === dateRange)?.label ?? 'All Time';

  // Allow `?result=<id>` (including locked homework IDs) to open ResultSlidePanel so the
  // fail-closed warm restricted-homework notice + Close button renders cleanly (RP-8, Q185).
  // Wait for opaque `rh1_...` handles to finish resolving before mounting DeferredResultSlidePanel.
  const canOpenSelectedResult = Boolean(selectedResultId) && !isResolvingHandle && !accessDenied;

  return (
    <StudentLayout mobileTitle={LENS_TITLES[activeLens]}>
      <div className="student-rec">
        <header className="student-rec__heading">
          <StudentMarkedHeading as="h1" marked markTone="lavender">
            Academic Record
          </StudentMarkedHeading>
        </header>

        <div className="student-rec__toolbar">
          <div className="student-rec__nav-group">
            <div className="student-rec__nav-wrap student-scroll-fade">
              <nav className="student-rec__nav" aria-label="Academic record lenses">
                {PRIMARY_LENSES.map((lens) => (
                  <button
                    key={lens.value}
                    ref={(node) => { lensButtons.current[lens.value] = node; }}
                    type="button"
                    className="student-rec__lens-btn"
                    aria-pressed={activeLens === lens.value}
                    onClick={() => handleSelectLens(lens.value)}
                  >
                    {lens.label}
                  </button>
                ))}
              </nav>
            </div>

            <div className="student-rec__more-anchor" ref={moreAnchorRef}>
              <button
                ref={moreTriggerRef}
                type="button"
                className="student-rec__lens-btn"
                data-active={activeLens === 'course' ? 'true' : 'false'}
                aria-expanded={moreMenuOpen}
                aria-haspopup={isMobile ? 'dialog' : undefined}
                aria-controls={moreMenuOpen && !isMobile ? 'academic-record-more-options' : undefined}
                onClick={() => {
                  trackAction('toggleRecordControls', { control: 'more', open: !moreMenuOpen });
                  setMoreMenuOpen(!moreMenuOpen);
                }}
                data-testid="academic-record-more-btn"
              >
                {moreButtonLabel}
                <span aria-hidden="true">⌄</span>
              </button>

              {!isMobile && moreMenuOpen && (
                <div
                  className="student-rec__more-popover"
                  id="academic-record-more-options"
                  role="group"
                  aria-label="More record lenses"
                >
                  <button
                    type="button"
                    className="student-rec__more-option"
                    aria-current={activeLens === 'course' ? 'true' : undefined}
                    onClick={() => handleSelectLens('course')}
                  >
                    <span>By course</span>
                    <span aria-hidden="true">›</span>
                  </button>
                  <button
                    type="button"
                    className="student-rec__more-option"
                    onClick={() => handleOpenHistory('more')}
                  >
                    <span>Full history</span>
                    <span aria-hidden="true">›</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {isMobile ? (
            <button
              ref={periodTriggerRef}
              type="button"
              className="student-rec__period-trigger"
              aria-haspopup="dialog"
              aria-expanded={periodSheetOpen}
              onClick={() => {
                trackAction('toggleRecordControls', { control: 'period', open: true });
                setPeriodSheetOpen(true);
              }}
              data-testid="academic-record-period-trigger"
            >
              <span>{activePeriodLabel}</span>
              <span aria-hidden="true">⌄</span>
            </button>
          ) : (
            <div
              className="student-rec__period"
              role="group"
              aria-label="Filter by time period"
            >
              {ACADEMIC_RECORD_PERIOD_OPTIONS.map((option, index) => (
                <button
                  key={option.value}
                  ref={(node) => {
                    periodButtonRefs.current[index] = node;
                  }}
                  type="button"
                  className="student-rec__period-btn"
                  aria-pressed={dateRange === option.value}
                  onClick={() => handlePeriodChange(option.value)}
                  onKeyDown={(event) => handlePeriodKeyDown(event, index)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {periodScopeNote && (
          <p className="sr-only" role="status">
            {periodScopeNote}
          </p>
        )}

        {activeLens === 'overview' && <AIMaintenanceBanner className="student-rec__maintenance" style={{ padding: '0.45rem 0.75rem', gap: '0.6rem', marginBottom: 0 }} />}

        {accessDenied ? (
          <StudentSectionState
            kind="error"
            title="Access unavailable"
            message={error || 'You no longer have permission to view these academic records.'}
          />
        ) : (
          <>
            {error && (
              <StudentSectionState
                kind="error"
                title="Could not load academic records"
                message={error}
                onRetry={() => {
                  trackAction('retryAcademicRecord', { surface: 'overview' });
                  void fetchResults();
                }}
              />
            )}

            {loading && visibleResults.length === 0 ? (
              <StudentSectionState kind="loading" title="Loading your academic records…" />
            ) : (
              <>
                {activeLens === 'overview' && (
                  <AcademicRecordOverview
                    metrics={overviewMetrics}
                    activity={academicActivity}
                    trends={programTrends}
                    latestResults={latestResults}
                    bookActivityResults={bookActivityResults}
                    progressiveFeedback={visibleProgressiveFeedback}
                    progressiveFeedbackLoading={progressiveFeedbackLoading}
                    progressiveFeedbackError={progressiveFeedbackError}
                    onRetryProgressiveFeedback={() => {
                      trackAction('retryAiFeedback', { source: 'academic_record', outcome: 'retry_load' });
                      void loadProgressiveFeedback();
                    }}
                    onOpenResult={handleOpenResult}
                    onOpenBookActivity={handleOpenBookActivityResult}
                    onOpenHistory={handleOpenHistory}
                    onOpenBookLens={(row) => {
                      bookShortcutUsed.current = row ? 'preview' : 'all';
                      if (row) {
                        setSelectedBook(getAcademicBookKey(row));
                        setBookStatus('all');
                      }
                      trackAction('openRecordShortcut', { target: row ? 'book' : 'books' });
                      lensButtons.current.books?.focus();
                      handleSelectLens('books');
                    }}
                    onOpenTrend={(key) => {
                      trackAction('openRecordShortcut', { target: key });
                      if (key !== 'thcs') setSelectedIeltsSkill(key);
                      const next = key === 'thcs' ? 'thcs' : 'ielts';
                      lensButtons.current[next]?.focus();
                      handleSelectLens(next);
                    }}
                    onOpenFullFeedback={() => {
                      setFeedbackOverlayOpen(true);
                      trackAction('viewFeedback', { source: 'progressive_feedback_overlay' });
                    }}
                    feedbackTriggerRef={feedbackTriggerRef}
                    historyTriggerRef={historyTriggerRef}
                    pendingTriggerRef={pendingTriggerRef}
                    booksTriggerRef={booksTriggerRef}
                    bookPreviewTriggerRef={bookPreviewTriggerRef}
                    sheetRef={sheetRef}
                    selectedId={lastResults.overview ?? selectedResultId}
                  />
                )}

                {activeLens === 'thcs' && (
                  <AcademicRecordThcsLens
                    thcsProgress={thcsProgress}
                    thcsLoading={thcsLoading}
                    thcsError={thcsError}
                    onRetryThcs={() => {
                      trackAction('retryAcademicRecord', { surface: 'thcs' });
                      void loadThcsProgress();
                    }}
                    allRawResults={results}
                    allAuthorizedResults={visibleResults}
                    lockedResultIds={lockedResultIds}
                    hasAnyLockedThcsHomework={hasLockedThcsHomework}
                    onOpenResult={handleOpenResult}
                    sheetRef={sheetRef}
                    selectedId={lastResults.thcs ?? selectedResultId}
                    onToggleSkills={(expanded) => trackAction('toggleRecordControls', { control: 'thcsSkills', open: expanded })}
                  />
                )}

                {activeLens === 'ielts' && (
                  <AcademicRecordIeltsLens
                    results={ieltsResults}
                    attempts={visibleResults}
                    trends={programTrends}
                    selectedSkill={selectedIeltsSkill}
                    onSelectSkill={(skill) => {
                      handleFilter('skill', skill);
                      setSelectedIeltsSkill(skill);
                    }}
                    onOpenResult={handleOpenResult}
                    sheetRef={sheetRef}
                    selectedId={lastResults.ielts ?? selectedResultId}
                  />
                )}

                {activeLens === 'course' && (
                  <AcademicRecordCourseLens
                    results={latestResults}
                    selectedCourse={selectedCourse}
                    onSelectCourse={(key) => {
                      handleFilter('course', key);
                      setSelectedCourse(key);
                    }}
                    onOpenResult={handleOpenResult}
                    sheetRef={sheetRef}
                    selectedId={lastResults.course ?? selectedResultId}
                  />
                )}

                {activeLens === 'books' && (
                  <AcademicRecordBooksLens
                    bookActivityResults={bookActivityResults}
                    onOpenBookActivity={handleOpenBookActivityResult}
                    selectedBook={selectedBook}
                    onSelectBook={(key) => {
                      handleFilter('book', key);
                      setSelectedBook(key);
                    }}
                    status={bookStatus}
                    onSelectStatus={(status) => {
                      handleFilter('bookStatus', status);
                      setBookStatus(status);
                    }}
                    sheetRef={sheetRef}
                  />
                )}
              </>
            )}
          </>
        )}
      </div>

      <StudentOverlaySurface
        open={isMobile && periodSheetOpen}
        onClose={() => setPeriodSheetOpen(false)}
        variant="bottom-sheet"
        title="Period"
        returnFocusTo={periodTriggerRef}
        testId="academic-record-period-sheet"
      >
        <div className="student-rec__more-sheet-list" role="radiogroup" aria-label="Filter by time period">
          {ACADEMIC_RECORD_PERIOD_OPTIONS.map((option) => {
            const isActive = dateRange === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={isActive}
                className={`student-rec__period-sheet-row ${isActive ? 'student-rec__period-sheet-row--active' : ''}`}
                onClick={() => {
                  handlePeriodChange(option.value);
                  setPeriodSheetOpen(false);
                }}
                data-testid={`academic-record-period-option-${option.value}`}
              >
                <span>{option.label}</span>
                {isActive && (
                  <span className="student-rec__period-check" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </StudentOverlaySurface>

      <StudentOverlaySurface
        open={isMobile && moreMenuOpen}
        onClose={() => setMoreMenuOpen(false)}
        variant="bottom-sheet"
        title="More records"
        returnFocusTo={moreTriggerRef}
        testId="academic-record-more-sheet"
      >
        <div className="student-rec__more-sheet-list">
          <button
            type="button"
            className="student-rec__more-sheet-row"
            aria-current={activeLens === 'course' ? 'true' : undefined}
            onClick={() => handleSelectLens('course')}
          >
            <span>
              <strong>By course</strong>
              <small>Progress in your enrolled courses</small>
            </span>
            <span aria-hidden="true">›</span>
          </button>
          <button
            type="button"
            className="student-rec__more-sheet-row"
            onClick={() => handleOpenHistory('more')}
          >
            <span>
              <strong>Full history</strong>
              <small>Search and filter all your recorded results</small>
            </span>
            <span aria-hidden="true">›</span>
          </button>
        </div>
      </StudentOverlaySurface>

      <ProgressiveFeedbackOverlay
        open={feedbackOverlayOpen}
        isMobile={isMobile}
        feedback={visibleProgressiveFeedback}
        loading={progressiveFeedbackLoading}
        refreshDisabled={isProgressiveFeedbackRefreshDisabled || progressiveFeedbackContainsLocked}
        refreshTitle={progressiveFeedbackRefreshTitle}
        onRefresh={() => void handleRefreshProgressiveFeedback()}
        onClose={() => setFeedbackOverlayOpen(false)}
        returnFocusTo={feedbackTriggerRef}
      />

      {isResolvingHandle && !accessDenied && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Loading test result details"
          data-testid="academic-record-handle-resolving"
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
          data-testid="academic-record-handle-error"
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
};

export default AcademicRecordPage;
