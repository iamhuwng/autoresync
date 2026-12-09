import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import type { StudentHomeworkItem } from '../hooks/useHomeworkSubmission';
import type { HomeworkSubmission } from '../types/homework.types';
import { useAuth } from '../hooks/useAuth';
import {
  createSubmission,
  getStudentSubmissionsForHomework,
  HomeworkSubmissionError,
} from '../services/homeworkSubmissionService';
import { loadStudentViewState, saveStudentViewState } from '../services/studentViewState.service';
import { StudentLayout } from '../components/layout/StudentLayout';
import { toast } from '../components/modern';
import { DeferredResultSlidePanel } from '../components/results/DeferredResultSlidePanel';
import { buildReleasedHomeworkResultIds } from '../components/student/home/homeSelectors';
import { StudentMarkedHeading, StudentSectionState, useScrollFade } from '../components/student/ui';
import { useResolvedStudentHomeworkList } from '../context/StudentShellDataContext';
import { useNavigation } from '../hooks/useNavigation';
import { useScreenSize } from '../core/platform';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useStudentAgenda } from '../hooks/useStudentAgenda';
import { FEATURE_IDS } from '../config/featureRegistry';
import { isBookHomeworkCompatibilityProjection } from '../services/book-homework/bookHomeworkCompatibilityProjection.service';
import {
  HOMEWORK_TABS,
  HomeworkFilterOverlay,
  HomeworkInspectOverlay,
  HomeworkTimelineRow,
  buildHomeworkTimelineGroups,
  filterHomeworkItems,
  getHomeworkLifecycleMeta,
  getHomeworkTargetLabel,
  getMaterialFamilyLabel,
  normalizeMaterialFamily,
  type HomeworkDeadlineFilter,
  type HomeworkTimelineView,
} from '../components/student/homework';
import '../components/student/homework/studentHomework.css';

interface HomeworkNavigationIntent {
  view?: HomeworkTimelineView;
  deadline?: HomeworkDeadlineFilter;
  homeworkId?: string;
  query?: string;
}

interface HomeworkLocationState {
  intent?: HomeworkNavigationIntent;
}

const VALID_VIEWS = new Set<HomeworkTimelineView>([
  'outstanding',
  'todo',
  'in_progress',
  'awaiting_grading',
  'graded',
  'all',
]);

const VALID_DEADLINES = new Set<HomeworkDeadlineFilter>([
  'all',
  'due_today_or_overdue',
  'upcoming',
  'this_week',
]);

export const StudentHomeworkListPage: React.FC = () => {
  const location = useLocation();
  const { homeworkId: routeHomeworkId } = useParams<{ homeworkId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { navigateTo } = useNavigation('student');
  const { isMobile } = useScreenSize();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework);

  const studentId = user?.uid || '';
  const incomingIntent = useMemo<HomeworkNavigationIntent | undefined>(() => {
    const stateIntent = (location.state as HomeworkLocationState | null)?.intent;
    const params = new URLSearchParams(location.search || '');
    const qView = params.get('view');
    const qDeadline = params.get('deadline');
    const qHomeworkId = params.get('homeworkId') || routeHomeworkId || undefined;
    const qSearch = params.get('q');

    const hasUrlIntent = Boolean(qView || qDeadline || qHomeworkId || qSearch);
    if (!stateIntent && !hasUrlIntent) return undefined;

    return {
      view: (qView && VALID_VIEWS.has(qView as HomeworkTimelineView) ? (qView as HomeworkTimelineView) : stateIntent?.view),
      deadline: (qDeadline && VALID_DEADLINES.has(qDeadline as HomeworkDeadlineFilter) ? (qDeadline as HomeworkDeadlineFilter) : stateIntent?.deadline),
      homeworkId: qHomeworkId || stateIntent?.homeworkId,
      query: qSearch !== null ? qSearch : stateIntent?.query,
    };
  }, [location.search, location.state, routeHomeworkId]);

  const {
    homeworkItems,
    isLoading,
    error,
    refreshData,
  } = useResolvedStudentHomeworkList(studentId);

  const {
    capability: agendaCapability,
    agenda: personalAgenda,
    refresh: refreshPersonalAgenda,
  } = useStudentAgenda(studentId);

  const [activeView, setActiveView] = useState<HomeworkTimelineView>(
    incomingIntent?.view && VALID_VIEWS.has(incomingIntent.view) ? incomingIntent.view : 'outstanding',
  );
  const [classOrCourse, setClassOrCourse] = useState<string>('all');
  const [materialType, setMaterialType] = useState<string>('all');
  const [deadline, setDeadline] = useState<HomeworkDeadlineFilter>(
    incomingIntent?.deadline && VALID_DEADLINES.has(incomingIntent.deadline)
      ? incomingIntent.deadline
      : 'all',
  );
  const [searchQuery, setSearchQuery] = useState<string>(incomingIntent?.query ?? '');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [viewStateHydrated, setViewStateHydrated] = useState(false);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [inspectedHomeworkId, setInspectedHomeworkId] = useState<string | null>(
    incomingIntent?.homeworkId ?? null,
  );
  const [inspectedAttemptId, setInspectedAttemptId] = useState<string | null>(null);
  const [dismissedMissingHomeworkId, setDismissedMissingHomeworkId] = useState<string | null>(null);
  const urlResultId = searchParams.get('result');
  const [localResultId, setLocalResultId] = useState<string | null>(urlResultId);
  const selectedResultId = urlResultId ?? localResultId;
  const [isLaunching, setIsLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const filterButtonRef = useRef<HTMLButtonElement | null>(null);
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollRestoreRef = useRef<number | null>(null);
  const pendingFocusHomeworkIdRef = useRef<string | null>(null);
  const lastFocusedHomeworkIdRef = useRef<string | null>(null);
  const latestScrollYRef = useRef<number>(0);
  const launchOperationRef = useRef<{ homeworkId: string; operationId: string } | null>(null);

  const tabsScrollFade = useScrollFade(tabsScrollRef, [isMobile, homeworkItems.length]);

  useEffect(() => {
    setLocalResultId(urlResultId);
  }, [urlResultId]);

  const openResultPanel = useCallback(
    (resultId: string) => {
      setLocalResultId(resultId);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('result', resultId);
          return next;
        },
        { replace: false },
      );
    },
    [setSearchParams],
  );

  const closeResultPanel = useCallback(() => {
    setLocalResultId(null);
    if (searchParams.has('result')) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('result');
          return next;
        },
        { replace: true },
      );
    }
  }, [searchParams, setSearchParams]);

  // Restore remembered view state (HW-9, CJ-6); explicit incoming intent ALWAYS overrides (CJ-2).
  useEffect(() => {
    if (!studentId) {
      setViewStateHydrated(true);
      return undefined;
    }

    let cancelled = false;
    void (async () => {
      try {
        if (!incomingIntent) {
          const saved = await loadStudentViewState(studentId, 'homework');
          if (!cancelled && saved) {
            if (saved.lens && VALID_VIEWS.has(saved.lens as HomeworkTimelineView)) {
              setActiveView(saved.lens as HomeworkTimelineView);
            }
            if (typeof saved.query === 'string') {
              setSearchQuery(saved.query);
            }
            if (saved.filters) {
              if (typeof saved.filters.classOrCourse === 'string') {
                setClassOrCourse(saved.filters.classOrCourse);
              }
              if (typeof saved.filters.materialType === 'string') {
                setMaterialType(saved.filters.materialType);
              }
              if (
                typeof saved.filters.deadline === 'string'
                && VALID_DEADLINES.has(saved.filters.deadline as HomeworkDeadlineFilter)
              ) {
                setDeadline(saved.filters.deadline as HomeworkDeadlineFilter);
              }
            }
            if (Array.isArray(saved.expandedGroups)) {
              const restored: Record<string, boolean> = {};
              for (const token of saved.expandedGroups) {
                if (token.endsWith(':closed')) {
                  restored[token.slice(0, -':closed'.length)] = false;
                } else if (token.endsWith(':open')) {
                  restored[token.slice(0, -':open'.length)] = true;
                } else {
                  restored[token] = true;
                }
              }
              setExpandedGroups(restored);
            }
            if (typeof saved.scrollY === 'number' && saved.scrollY > 0) {
              pendingScrollRestoreRef.current = saved.scrollY;
            }
            if (typeof saved.filters?.focusedHomeworkId === 'string' && saved.filters.focusedHomeworkId) {
              pendingFocusHomeworkIdRef.current = saved.filters.focusedHomeworkId;
              lastFocusedHomeworkIdRef.current = saved.filters.focusedHomeworkId;
            }
          }
        }
      } finally {
        if (!cancelled) {
          setViewStateHydrated(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [incomingIntent, studentId]);

  // Apply explicit incoming intent whenever navigation state changes & reset conflicting earlier filters (CJ-2, HW-9)
  useEffect(() => {
    if (!incomingIntent) return;
    setClassOrCourse('all');
    setMaterialType('all');
    setActiveView(
      incomingIntent.view && VALID_VIEWS.has(incomingIntent.view) ? incomingIntent.view : 'outstanding',
    );
    setDeadline(
      incomingIntent.deadline && VALID_DEADLINES.has(incomingIntent.deadline)
        ? incomingIntent.deadline
        : 'all',
    );
    setSearchQuery(typeof incomingIntent.query === 'string' ? incomingIntent.query : '');
    if (incomingIntent.homeworkId) {
      setDismissedMissingHomeworkId(null);
      setInspectedHomeworkId(incomingIntent.homeworkId);
    }
  }, [incomingIntent]);

  // Restore scroll position and last focused row after timeline items have rendered (HW-9)
  useEffect(() => {
    if (!viewStateHydrated || isLoading) return;
    if (pendingScrollRestoreRef.current !== null && typeof window !== 'undefined') {
      window.scrollTo?.(0, pendingScrollRestoreRef.current);
      pendingScrollRestoreRef.current = null;
    }
    if (pendingFocusHomeworkIdRef.current && !inspectedHomeworkId && typeof document !== 'undefined') {
      const targetId = pendingFocusHomeworkIdRef.current;
      pendingFocusHomeworkIdRef.current = null;
      const rowBtn = document.querySelector<HTMLElement>(
        `[data-testid="homework-row-${targetId}"] button`,
      );
      rowBtn?.focus?.();
    }
  }, [homeworkItems.length, inspectedHomeworkId, isLoading, viewStateHydrated]);

  // Persist lightweight view state (HW-9, CJ-6 — zero sensitive academic fields)
  const persistViewState = useCallback(() => {
    if (!studentId || !viewStateHydrated) return;
    const groupTokens = Object.entries(expandedGroups).map(
      ([key, isOpen]) => `${key}:${isOpen ? 'open' : 'closed'}`,
    );

    void saveStudentViewState(studentId, 'homework', {
      lens: activeView,
      query: searchQuery,
      filters: {
        classOrCourse,
        materialType,
        deadline,
        ...(lastFocusedHomeworkIdRef.current ? { focusedHomeworkId: lastFocusedHomeworkIdRef.current } : {}),
      },
      expandedGroups: groupTokens,
      scrollY: latestScrollYRef.current,
    });
  }, [activeView, classOrCourse, deadline, expandedGroups, materialType, searchQuery, studentId, viewStateHydrated]);

  useEffect(() => {
    persistViewState();
  }, [persistViewState]);

  useEffect(() => {
    if (!studentId || !viewStateHydrated || typeof window === 'undefined') return undefined;
    let timer: number | null = null;
    const handleScroll = () => {
      latestScrollYRef.current = window.scrollY || 0;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        persistViewState();
      }, 200);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (timer !== null) window.clearTimeout(timer);
      latestScrollYRef.current = window.scrollY || latestScrollYRef.current;
      persistViewState();
    };
  }, [persistViewState, studentId, viewStateHydrated]);

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of homeworkItems) {
      const label = getHomeworkTargetLabel(item.homework.target);
      if (label) set.add(label);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [homeworkItems]);

  const materialOptions = useMemo(() => {
    const families = new Set<string>();
    for (const item of homeworkItems) {
      families.add(normalizeMaterialFamily(item));
    }
    return Array.from(families)
      .sort()
      .map((value) => ({ value, label: getMaterialFamilyLabel(value) }));
  }, [homeworkItems]);

  const filteredItems = useMemo(
    () =>
      filterHomeworkItems(
        homeworkItems,
        {
          view: activeView,
          classOrCourse,
          materialType,
          deadline,
          query: searchQuery,
        },
        studentId,
      ),
    [activeView, classOrCourse, deadline, homeworkItems, materialType, searchQuery, studentId],
  );

  const timelineGroups = useMemo(
    () => buildHomeworkTimelineGroups(filteredItems, activeView, studentId),
    [activeView, filteredItems, studentId],
  );

  const outstandingCount = useMemo(
    () =>
      homeworkItems.filter((item) => getHomeworkLifecycleMeta(item, studentId).isOutstanding).length,
    [homeworkItems, studentId],
  );

  const inspectedItem = useMemo(
    () => homeworkItems.find((item) => item.homework.id === inspectedHomeworkId) ?? null,
    [homeworkItems, inspectedHomeworkId],
  );

  const releasedHomeworkResultIds = useMemo(
    () => buildReleasedHomeworkResultIds(homeworkItems),
    [homeworkItems],
  );

  const handleInspect = useCallback((item: StudentHomeworkItem, attemptId?: string) => {
    setLaunchError(null);
    lastFocusedHomeworkIdRef.current = item.homework.id;
    setInspectedHomeworkId(item.homework.id);
    setInspectedAttemptId(attemptId ?? null);
  }, []);

  const handleOpenAttemptResult = useCallback(
    (item: StudentHomeworkItem, submission: HomeworkSubmission) => {
      if (!submission.resultId || !item.canViewFeedback) {
        setInspectedHomeworkId(item.homework.id);
        return;
      }
      trackAction('viewHomeworkResult', {
        homeworkId: item.homework.id,
        resultId: submission.resultId,
        source: 'homework_timeline',
      });
      setInspectedHomeworkId(null);
      setInspectedAttemptId(null);
      openResultPanel(submission.resultId);
    },
    [openResultPanel, trackAction],
  );

  const handleOpenFullDetail = useCallback(
    (item: StudentHomeworkItem) => {
      const homeworkId = item.homework.id;
      const homeworkCandidate: unknown = item.homework;
      if (isBookHomeworkCompatibilityProjection(homeworkCandidate)) {
        trackAction('bookHomeworkStudentDetailOpened', {
          homeworkId,
          source: 'student_homework_list',
        });
      }
      setInspectedHomeworkId(null);
      navigateTo(
        'STUDENT_HOMEWORK_DETAIL',
        { homeworkId },
        {
          reason: 'student_homework_detail_from_list',
          state: {
            fullDetail: true,
            returnContext: {
              route: 'STUDENT_HOMEWORK',
              originLabel: 'Homework',
            },
          },
        },
      );
    },
    [navigateTo, trackAction],
  );

  /**
   * Explicit launch from inspect overlay with safe retry reconciliation (HW-3, HW-4, NT-3).
   * Reconciles any existing active `in_progress` submission before calling `createSubmission`
   * so retries after uncertain network outcomes never create duplicate attempts.
   */
  const handleLaunchHomework = useCallback(
    async (item: StudentHomeworkItem) => {
      if (!studentId || isLaunching) return;

      const { homework, latestSubmission } = item;

      if (isBookHomeworkCompatibilityProjection(homework)) {
        handleOpenFullDetail(item);
        return;
      }

      if (!homework.materialId) {
        toast.error('This homework has no test material linked. Please contact your teacher.');
        return;
      }

      const navigateToPractice = (submission: HomeworkSubmission, isResume: boolean) => {
        trackAction(isResume ? 'continueHomework' : 'startHomework', {
          homeworkId: homework.id,
          submissionId: submission.id,
        });
        setInspectedHomeworkId(null);
        navigateTo(
          'STUDENT_PRACTICE',
          { materialId: homework.materialId },
          {
            reason: isResume ? 'student_homework_continue' : 'student_homework_start',
            state: {
              isHomework: true,
              homeworkId: homework.id,
              submissionId: submission.id,
              teacherId: homework.createdBy,
              dueDate: homework.scheduling?.dueDate,
              lateSubmissionAllowed: homework.config?.lateSubmissionAllowed ?? false,
              timerMinutes: homework.config?.timerMinutes,
              maxAttempts: homework.config?.maxAttempts,
              startedAt: submission.startedAt,
              returnContext: {
                route: 'STUDENT_HOMEWORK',
                originLabel: 'Homework',
              },
            },
          },
        );
      };

      // Resume known in-progress submission directly without creating another attempt
      if (latestSubmission?.status === 'in_progress' && latestSubmission.id) {
        navigateToPractice(latestSubmission, true);
        return;
      }

      setIsLaunching(true);
      setLaunchError(null);

      try {
        // Stable per-launch operationId across retries (HW-4, PR-2)
        if (!launchOperationRef.current || launchOperationRef.current.homeworkId !== homework.id) {
          const opId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `hw-launch-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
          launchOperationRef.current = { homeworkId: homework.id, operationId: opId };
        }
        const operationId = launchOperationRef.current.operationId;

        // Safe retry reconciliation (HW-4): fail closed if reconciliation read fails — never blindly duplicate
        let existingSubmissions: HomeworkSubmission[] = [];
        try {
          existingSubmissions = await getStudentSubmissionsForHomework(homework.id, studentId);
        } catch {
          const message = 'Could not verify existing attempts due to a connection issue. Retry safely without duplicating your attempt.';
          setLaunchError(message);
          toast.error(message);
          return;
        }

        const matchedByOp = existingSubmissions.find(
          (sub) => (sub as HomeworkSubmission & { operationId?: string }).operationId === operationId,
        );
        if (matchedByOp) {
          launchOperationRef.current = null;
          if (matchedByOp.status === 'in_progress') {
            toast.info('Resuming your active attempt.');
            navigateToPractice(matchedByOp, true);
          } else {
            toast.info('That attempt was already recorded.');
            void refreshData();
          }
          return;
        }

        const activeInProgress = existingSubmissions.find((sub) => sub.status === 'in_progress');
        if (activeInProgress) {
          launchOperationRef.current = null;
          toast.info('Resuming your active attempt.');
          navigateToPractice(activeInProgress, true);
          return;
        }

        const created = await createSubmission(
          homework.id,
          studentId,
          user?.displayName || 'Student',
          { operationId },
        );
        launchOperationRef.current = null;
        navigateToPractice(created, false);
      } catch (err) {
        console.error('[StudentHomeworkListPage] Failed to start homework:', err);
        if (err instanceof HomeworkSubmissionError && err.code !== 'UNKNOWN') {
          toast.error(err.message);
          setLaunchError(null);
        } else {
          const message = 'Could not confirm homework start due to a connection issue. Retry safely without duplicating your attempt.';
          setLaunchError(message);
          toast.error(message);
        }
      } finally {
        setIsLaunching(false);
      }
    },
    [handleOpenFullDetail, isLaunching, navigateTo, studentId, trackAction, user?.displayName],
  );

  const activeFilterCount =
    (classOrCourse !== 'all' ? 1 : 0)
    + (materialType !== 'all' ? 1 : 0)
    + (deadline !== 'all' ? 1 : 0);

  return (
    <StudentLayout mobileTitle="Homework">
      <div className="student-hw" data-testid="student-homework-timeline">
        <header className="student-hw__header">
          {isMobile ? (
            <div className="student-hw__header-mobile">
              <h1 className="student-heading-display student-hw__title-mobile">Homework</h1>
              <p className="student-muted-on-paper student-hw__subtitle">
                {outstandingCount === 0
                  ? 'All caught up on assigned work.'
                  : `${outstandingCount} ${outstandingCount === 1 ? 'assignment' : 'assignments'} outstanding`}
              </p>
            </div>
          ) : (
            <StudentMarkedHeading
              as="h1"
              marked
              markTone="lavender"
              variant="ellipse"
              className="student-hw__title-desktop"
            >
              Homework
            </StudentMarkedHeading>
          )}
        </header>

        <div className="student-hw__toolbar">
          <div className="student-hw__toolbar-row">
            <div
              ref={tabsScrollRef}
              className="student-scroll-fade student-hw__tabs-wrap"
              data-testid="homework-tabs-scroll-fade"
              data-fade-left={tabsScrollFade.fadeLeft ? 'true' : 'false'}
              data-fade-right={tabsScrollFade.fadeRight ? 'true' : 'false'}
            >
              <div className="student-hw__tabs" role="tablist" aria-label="Homework views">
                {HOMEWORK_TABS.map((tab) => {
                  const isSelected = activeView === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      className={`student-hw__tab ${isSelected ? 'student-hw__tab--active' : ''}`}
                      onClick={() => {
                        trackAction('filterHomeworkList', { tab: tab.key });
                        setActiveView(tab.key);
                      }}
                    >
                      <span>{tab.label}</span>
                      {tab.key === 'outstanding' && outstandingCount > 0 && (
                        <span className="student-hw__tab-count" aria-hidden="true">{outstandingCount}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="student-hw__controls">
              <input
                type="search"
                className="student-hw__search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Find homework"
                aria-label="Search homework"
              />
              <button
                ref={filterButtonRef}
                type="button"
                className="student-hw__filter-btn"
                onClick={() => setFiltersOpen((open) => !open)}
                aria-expanded={filtersOpen}
                data-testid="homework-filter-trigger"
              >
                <svg
                  width="14"
                  height="14"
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
                <span>Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
              </button>
            </div>
          </div>

          {!isLoading
            && !error
            && inspectedHomeworkId
            && !inspectedItem
            && dismissedMissingHomeworkId !== inspectedHomeworkId && (
              <div
                className="student-section-state"
                role="status"
                data-testid="homework-missing-target-notice"
                style={{
                  marginTop: 12,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span>Assignment not found or no longer available.</span>
                <button
                  type="button"
                  className="student-btn"
                  onClick={() => {
                    setDismissedMissingHomeworkId(inspectedHomeworkId);
                    setInspectedHomeworkId(null);
                    if (routeHomeworkId) {
                      navigateTo('STUDENT_HOMEWORK', undefined, { replace: true, reason: 'dismiss_missing_homework' });
                    }
                  }}
                >
                  Dismiss
                </button>
              </div>
            )}

          {activeFilterCount > 0 && (
            <div className="student-hw__chips" aria-label="Active filters">
              {classOrCourse !== 'all' && (
                <button
                  type="button"
                  className="student-hw__chip"
                  onClick={() => setClassOrCourse('all')}
                >
                  {classOrCourse} ×
                </button>
              )}
              {materialType !== 'all' && (
                <button
                  type="button"
                  className="student-hw__chip"
                  onClick={() => setMaterialType('all')}
                >
                  {getMaterialFamilyLabel(materialType)} ×
                </button>
              )}
              {deadline !== 'all' && (
                <button
                  type="button"
                  className="student-hw__chip"
                  onClick={() => setDeadline('all')}
                >
                  {deadline.replace(/_/g, ' ')} ×
                </button>
              )}
            </div>
          )}
        </div>

        {isLoading && homeworkItems.length === 0 ? (
          <StudentSectionState kind="loading" title="Loading homework" rows={4} />
        ) : error && homeworkItems.length === 0 ? (
          <StudentSectionState
            kind="error"
            title="Could not load homework"
            message={error}
            onRetry={() => {
              trackAction('refreshHomeworkList', { source: 'error_state' });
              void refreshData();
            }}
          />
        ) : (
          <>
            {error && (
              <StudentSectionState
                kind="error"
                message={error}
                onRetry={() => {
                  trackAction('refreshHomeworkList', { source: 'stale_content_error' });
                  void refreshData();
                }}
              />
            )}

            {timelineGroups.length === 0 ? (
              <StudentSectionState
                kind="empty"
                title="No homework in this view"
                message={
                  activeView === 'outstanding'
                    ? 'You have no outstanding assignments matching these filters.'
                    : 'Try clearing a filter or switching to All.'
                }
                action={
                  activeFilterCount > 0 || searchQuery.trim() ? (
                    <button
                      type="button"
                      className="student-btn"
                      onClick={() => {
                        setClassOrCourse('all');
                        setMaterialType('all');
                        setDeadline('all');
                        setSearchQuery('');
                      }}
                    >
                      Clear filters
                    </button>
                  ) : null
                }
              />
            ) : (
              <div className="student-hw__timeline">
                {timelineGroups.map((group) => {
                  const isExpanded =
                    expandedGroups[group.key] !== undefined
                      ? expandedGroups[group.key]
                      : group.defaultExpanded;
                  const isUrgentGroup = group.key === 'overdue' || group.key === 'today';
                  return (
                    <section
                      key={group.key}
                      className={`student-hw__group ${isUrgentGroup ? 'student-hw__group--urgent' : ''}`}
                      aria-label={group.label}
                      data-testid={`homework-group-${group.key}`}
                    >
                      <div className="student-hw__group-margin">
                        <button
                          type="button"
                          className="student-hw__group-toggle"
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedGroups((prev) => ({
                              ...prev,
                              [group.key]: !isExpanded,
                            }))
                          }
                        >
                          <span className="student-hw__group-title">{group.label}</span>
                          {!isExpanded && (
                            <span className="student-hw__group-count">
                              {group.items.length} ▸
                            </span>
                          )}
                        </button>
                      </div>

                      <div className="student-hw__group-content">
                        {isExpanded ? (
                          <div className="student-hw__list">
                            {group.items.map((item) => (
                              <HomeworkTimelineRow
                                key={item.homework.id}
                                item={item}
                                studentId={studentId}
                                isMobile={isMobile}
                                isSelected={inspectedHomeworkId === item.homework.id}
                                onInspect={handleInspect}
                                onOpenAttemptResult={handleOpenAttemptResult}
                              />
                            ))}
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="student-hw__collapsed-summary"
                            onClick={() =>
                              setExpandedGroups((prev) => ({
                                ...prev,
                                [group.key]: true,
                              }))
                            }
                          >
                            <span aria-hidden="true">›</span>
                            <span>
                              {group.items.length} {group.items.length === 1 ? 'assignment' : 'assignments'}
                            </span>
                          </button>
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      <HomeworkFilterOverlay
        open={filtersOpen}
        isMobile={isMobile}
        onClose={() => setFiltersOpen(false)}
        classOptions={classOptions}
        materialOptions={materialOptions}
        classOrCourse={classOrCourse}
        materialType={materialType}
        deadline={deadline}
        onChangeClassOrCourse={setClassOrCourse}
        onChangeMaterialType={setMaterialType}
        onChangeDeadline={setDeadline}
        onResetFilters={() => {
          setClassOrCourse('all');
          setMaterialType('all');
          setDeadline('all');
        }}
        returnFocusTo={filterButtonRef}
        matchedCount={filteredItems.length}
      />

      <HomeworkInspectOverlay
        item={inspectedItem}
        selectedAttemptId={inspectedAttemptId}
        studentId={studentId}
        isMobile={isMobile}
        isLaunching={isLaunching}
        launchError={launchError}
        onClose={() => {
          setLaunchError(null);
          launchOperationRef.current = null;
          setInspectedHomeworkId(null);
          setInspectedAttemptId(null);
          if (routeHomeworkId) {
            navigateTo('STUDENT_HOMEWORK', undefined, { replace: true, reason: 'close_homework_deep_link_inspect' });
          }
        }}
        onLaunch={(item) => {
          void handleLaunchHomework(item);
        }}
        onOpenFullDetail={handleOpenFullDetail}
        onOpenAttemptResult={handleOpenAttemptResult}
        remindersEnabled={agendaCapability.remindersEnabled}
        currentObligationReminder={
          inspectedItem
            ? personalAgenda.obligationReminders.find((r) => r.homeworkId === inspectedItem.homework.id) ?? null
            : null
        }
        onReminderSaved={() => {
          void refreshPersonalAgenda();
        }}
        onTrackReminderAction={(metadata) => trackAction('updateHomeworkStudyReminder', metadata)}
      />

      {selectedResultId && (
        <DeferredResultSlidePanel
          resultId={selectedResultId}
          presentation="student"
          releasedResultIds={releasedHomeworkResultIds}
          homeworkReleaseReady={!isLoading && !error}
          onClose={() => {
            trackAction('closeHomeworkResult', { resultId: selectedResultId });
            closeResultPanel();
          }}
        />
      )}
    </StudentLayout>
  );
};

export default StudentHomeworkListPage;
