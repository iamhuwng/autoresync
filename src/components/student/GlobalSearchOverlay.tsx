import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StudentOverlaySurface } from './ui';
import type { RouteName, RouteParams } from '../../constants/routes';
import type { AppNavigateOptions } from '../../hooks/useAppNavigate';
import { useOpaqueResultHandle } from '../../hooks/useOpaqueResultNavigation';
import type { ClassSummary } from '../../types/class.types';
import type { StudentHomeworkItem } from '../../hooks/useHomeworkSubmission';
import {
  clearStudentMaterialSearchCache,
  isAccessRevokedError,
  loadAuthorizedStudentCatalogue,
  normalizeSearchText,
  searchAuthorizedMaterials,
  type StudentMaterialSearchItem,
} from '../../services/studentMaterialSearch.service';
import { formatMaterialKindLabel } from './library/libraryLabels';

interface GlobalSearchResultLike {
  resultId?: string;
  id?: string;
  testId?: string;
  testTitle?: string;
  testType?: string;
  testSkill?: string;
  percentage?: number;
  bandScore?: number;
  submittedAt?: number;
  createdAt?: number;
  bookId?: string;
  activityId?: string;
  feedbackReleased?: boolean;
  markingStatus?: string;
  homeworkId?: string;
  context?: { type?: string; homeworkId?: string };
}

const SEARCH_RESULTS_CACHE_TTL_MS = 60_000;

function buildLockedHomeworkResultIds(
  homeworkItems: readonly StudentHomeworkItem[],
): Set<string> {
  const locked = new Set<string>();
  for (const item of homeworkItems) {
    if (item.canViewFeedback) continue;
    if (item.latestSubmission?.resultId) {
      locked.add(item.latestSubmission.resultId);
    }
    if (Array.isArray(item.allSubmissions)) {
      for (const sub of item.allSubmissions) {
        if (sub.resultId) locked.add(sub.resultId);
      }
    }
  }
  return locked;
}

function buildReleasedHomeworkResultIds(
  homeworkItems: readonly StudentHomeworkItem[],
): Set<string> {
  const released = new Set<string>();
  for (const item of homeworkItems) {
    if (!item.canViewFeedback) continue;
    if (item.latestSubmission?.resultId) {
      released.add(item.latestSubmission.resultId);
    }
    if (Array.isArray(item.allSubmissions)) {
      for (const sub of item.allSubmissions) {
        if (sub.resultId) released.add(sub.resultId);
      }
    }
  }
  return released;
}

export interface GlobalSearchOverlayProps {
  open: boolean;
  isMobile: boolean;
  studentId: string;
  onClose: () => void;
  enrolledClasses: readonly ClassSummary[];
  homeworkItems: readonly StudentHomeworkItem[];
  homeworkReleaseReady?: boolean;
  onNavigateRoute: (
    route: RouteName,
    params?: RouteParams,
    options?: AppNavigateOptions,
  ) => void;
}

interface EnrolledCourseHit {
  readonly courseId: string;
  readonly title: string;
}

interface PermittedRecordHit {
  readonly resultId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly submittedAt: number;
  readonly isBookActivity: boolean;
}

const QUICK_JUMP_PAGES: ReadonlyArray<{
  readonly label: string;
  readonly route: RouteName;
  readonly keywords: string;
}> = [
  { label: 'Home', route: 'STUDENT_DASHBOARD', keywords: 'home dashboard today attention' },
  { label: 'Homework', route: 'STUDENT_HOMEWORK', keywords: 'homework assignments due tasks' },
  { label: 'Library', route: 'STUDENT_LIBRARY', keywords: 'library practice materials tests' },
  { label: 'All Books', route: 'STUDENT_LIBRARY_BOOKS', keywords: 'all books bookshelf pdf reader' },
  { label: 'Academic Record', route: 'STUDENT_ACADEMIC_RECORD', keywords: 'records scores history ielts thcs' },
  { label: 'Agenda', route: 'STUDENT_AGENDA', keywords: 'agenda schedule calendar deadlines' },
  { label: 'Courses', route: 'STUDENT_COURSES', keywords: 'courses modules learning' },
  { label: 'Profile', route: 'PROFILE', keywords: 'profile identity badges' },
  { label: 'Settings', route: 'STUDENT_SETTINGS', keywords: 'settings account notifications' },
];

function isPermittedRecordSummary(
  result: GlobalSearchResultLike,
  lockedResultIds: ReadonlySet<string>,
  releasedHomeworkResultIds: ReadonlySet<string>,
  homeworkReleaseReady: boolean,
): boolean {
  const resultId = result.resultId || result.id;
  if (!resultId) return false;
  if (lockedResultIds.has(resultId)) return false;
  if ((result as { feedbackReleased?: boolean }).feedbackReleased === false) return false;

  const markingStatus = String((result as { markingStatus?: string }).markingStatus || '').toLowerCase();
  if (
    markingStatus === 'pending-review'
    || markingStatus === 'pending_review'
    || markingStatus === 'ungraded'
    || markingStatus === 'awaiting-grading'
  ) {
    return false;
  }

  // Fail closed on homework-origin results unless positively confirmed released (HW-8, GS-3)
  const resultCtx = result as { context?: { type?: string; homeworkId?: string }; homeworkId?: string };
  const isHomeworkResult =
    resultCtx.context?.type === 'homework'
    || Boolean(resultCtx.context?.homeworkId || resultCtx.homeworkId);
  if (isHomeworkResult) {
    if (!homeworkReleaseReady) return false;
    if (!releasedHomeworkResultIds.has(resultId)) return false;
  }

  return true;
}

function formatRecordSubtitle(result: GlobalSearchResultLike): string {
  const parts: string[] = [];
  if (typeof result.bandScore === 'number' && result.bandScore > 0) {
    parts.push(`Band ${result.bandScore.toFixed(1)}`);
  } else if (typeof result.percentage === 'number') {
    parts.push(`${Math.round(result.percentage)}%`);
  }
  const timestamp = result.submittedAt || result.createdAt;
  if (timestamp) {
    parts.push(
      new Date(timestamp).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      }),
    );
  }
  return parts.join(' · ') || 'Recorded result';
}

function matchesNormalizedQuery(haystack: string, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const normHaystack = normalizeSearchText(haystack);
  return normalizedQuery.split(/\s+/).every((token) => normHaystack.includes(token));
}

/**
 * Lightweight Cross-Domain Global Search Overlay (PRD 0064 GS-1..GS-3).
 *
 * - Empty query: concise page shortcuts (including All Books), enrolled classes & authorized recents.
 * - Active query: grouped hits across Pages, Homework, Classes & Courses,
 *   Library materials (via shared `studentMaterialSearch.service.ts` + "See all in Library" handoff),
 *   and permitted Academic Record summaries (fail-closed on HW-8 release lock).
 * - Selecting any hit navigates contextually — NEVER auto-starts a test or timer.
 * - Partial provider errors stay isolated; access revocation clears stale results immediately.
 */
export const GlobalSearchOverlay: React.FC<GlobalSearchOverlayProps> = ({
  open,
  isMobile,
  studentId,
  onClose,
  enrolledClasses,
  homeworkItems,
  homeworkReleaseReady = true,
  onNavigateRoute,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const { runWithOpaqueHandle, cancelInFlight } = useOpaqueResultHandle();
  const [catalogue, setCatalogue] = useState<readonly StudentMaterialSearchItem[]>([]);
  const [courses, setCourses] = useState<readonly EnrolledCourseHit[]>([]);
  const [rawResults, setRawResults] = useState<readonly GlobalSearchResultLike[]>([]);

  const [materialsError, setMaterialsError] = useState<string | null>(null);
  const [coursesError, setCoursesError] = useState<string | null>(null);
  const [recordsError, setRecordsError] = useState<string | null>(null);
  const [isLoadingProviders, setIsLoadingProviders] = useState(false);
  const [accessRevoked, setAccessRevoked] = useState(false);

  const loadGenRef = useRef(0);
  const resultsCacheRef = useRef<{ studentId: string; items: GlobalSearchResultLike[]; cachedAt: number } | null>(null);

  const failClosed = useCallback(() => {
    loadGenRef.current += 1;
    clearStudentMaterialSearchCache(studentId);
    resultsCacheRef.current = null;
    setCatalogue([]);
    setCourses([]);
    setRawResults([]);
    setMaterialsError(null);
    setCoursesError(null);
    setRecordsError(null);
    setIsLoadingProviders(false);
    setAccessRevoked(true);
  }, [studentId]);

  const loadProviders = useCallback(async () => {
    const trimmedId = studentId.trim();
    const gen = ++loadGenRef.current;

    if (!trimmedId) {
      failClosed();
      return;
    }

    setMaterialsError(null);
    setCoursesError(null);
    setRecordsError(null);
    setCourses([]);
    setIsLoadingProviders(true);

    const materialsPromise = loadAuthorizedStudentCatalogue(trimmedId, {
      forceRefresh: true,
      onPartialError: (msg) => {
        if (gen === loadGenRef.current) {
          setMaterialsError(msg);
        }
      },
    })
      .then((items) => {
        if (gen !== loadGenRef.current) return;
        setAccessRevoked(false);
        setCatalogue(items);
      })
      .catch((err) => {
        if (gen !== loadGenRef.current) return;
        if (isAccessRevokedError(err)) {
          failClosed();
          return;
        }
        setMaterialsError('Library search is temporarily unavailable.');
      });

    const coursesPromise = Promise.all([
      import('../../services/enrollmentManager'),
      import('../../services/courseManager'),
    ])
      .then(async ([{ getEnrollmentsByStudent }, { getCourse }]) => {
        const enrollments = await getEnrollmentsByStudent(trimmedId, {
          studentClasses: [...enrolledClasses],
        });
        const nowMs = Date.now();
        const activeEnrollments = enrollments.filter((enrollment) => {
          const status = (enrollment as { status?: string }).status;
          if (status && status !== 'active' && status !== 'enrolled') return false;
          const expiresAt = (enrollment as { expiresAt?: number }).expiresAt;
          if (typeof expiresAt === 'number' && expiresAt > 0 && expiresAt < nowMs) return false;
          return true;
        });
        let failedCourseReads = 0;
        const settled = await Promise.allSettled(
          activeEnrollments.map(async (enrollment) => {
            const course = await getCourse(enrollment.courseId);
            if (!course) return null;
            const courseMeta = course as { status?: string; archived?: boolean; archivedAt?: unknown };
            if (
              courseMeta.status === 'archived'
              || courseMeta.status === 'deleted'
              || courseMeta.archived === true
              || Boolean(courseMeta.archivedAt)
            ) {
              return null;
            }
            const courseTitle = course.name || (course as { title?: string }).title || 'Course';
            return { courseId: enrollment.courseId, title: courseTitle };
          }),
        );
        const healthyCourses: EnrolledCourseHit[] = [];
        for (const outcome of settled) {
          if (outcome.status === 'fulfilled') {
            if (outcome.value) healthyCourses.push(outcome.value);
          } else {
            failedCourseReads += 1;
          }
        }
        if (gen !== loadGenRef.current) return;
        setCourses(healthyCourses);
        if (failedCourseReads > 0) {
          setCoursesError('Some enrolled courses could not be refreshed right now.');
        }
      })
      .catch((err) => {
        if (gen !== loadGenRef.current) return;
        if (isAccessRevokedError(err)) {
          failClosed();
          return;
        }
        setCoursesError('Enrolled courses could not be searched right now.');
      });

    const cachedResults =
      resultsCacheRef.current && resultsCacheRef.current.studentId === trimmedId
        ? resultsCacheRef.current
        : null;
    const recordsPromise = cachedResults && Date.now() - cachedResults.cachedAt < SEARCH_RESULTS_CACHE_TTL_MS
      ? Promise.resolve(cachedResults.items).then((results) => {
          if (gen !== loadGenRef.current) return;
          setRawResults(results);
        })
      : import('../../services/testResults.service')
          .then(({ getStudentResults: getCanonicalStudentResults }) =>
            getCanonicalStudentResults(trimmedId),
          )
          .then((results) => {
            if (gen !== loadGenRef.current) return;
            const list = results as GlobalSearchResultLike[];
            resultsCacheRef.current = { studentId: trimmedId, items: list, cachedAt: Date.now() };
            setRawResults(list);
          })
          .catch((err) => {
            if (gen !== loadGenRef.current) return;
            if (isAccessRevokedError(err)) {
              failClosed();
              return;
            }
            setRecordsError('Academic Record summaries could not be searched right now.');
          });

    await Promise.all([materialsPromise, coursesPromise, recordsPromise]);
    if (gen === loadGenRef.current) {
      setIsLoadingProviders(false);
    }
  }, [studentId, enrolledClasses, failClosed]);

  useEffect(() => {
    if (!open) return;
    if (!studentId.trim()) {
      failClosed();
      return;
    }
    void loadProviders();
    return () => {
      loadGenRef.current += 1;
    };
  }, [open, studentId, loadProviders, failClosed]);

  const trimmedQuery = searchQuery.trim();
  const normalizedQuery = useMemo(() => normalizeSearchText(trimmedQuery), [trimmedQuery]);
  const isEmptyQuery = normalizedQuery.length === 0;

  const matchingPages = useMemo(() => {
    if (isEmptyQuery) return QUICK_JUMP_PAGES.slice(0, 7);
    return QUICK_JUMP_PAGES.filter((page) =>
      matchesNormalizedQuery(`${page.label} ${page.keywords}`, normalizedQuery),
    );
  }, [isEmptyQuery, normalizedQuery]);

  const matchingClasses = useMemo(() => {
    if (accessRevoked) return [];
    if (isEmptyQuery) return enrolledClasses.slice(0, 4);
    return enrolledClasses
      .filter((cls) =>
        matchesNormalizedQuery(`${cls.name || ''} ${cls.classCode || ''}`, normalizedQuery),
      )
      .slice(0, 4);
  }, [accessRevoked, enrolledClasses, isEmptyQuery, normalizedQuery]);

  const matchingCourses = useMemo(() => {
    if (accessRevoked || isEmptyQuery) return [];
    return courses
      .filter((course) => matchesNormalizedQuery(course.title, normalizedQuery))
      .slice(0, 4);
  }, [accessRevoked, courses, isEmptyQuery, normalizedQuery]);

  const matchingHomework = useMemo(() => {
    if (accessRevoked || isEmptyQuery) return [];
    return homeworkItems
      .filter((item) =>
        matchesNormalizedQuery(
          `${item.homework?.title || ''} ${item.homework?.materialTitle || ''}`,
          normalizedQuery,
        ),
      )
      .slice(0, 5);
  }, [accessRevoked, homeworkItems, isEmptyQuery, normalizedQuery]);

  const recentMaterials = useMemo(() => {
    if (accessRevoked || !isEmptyQuery) return [];
    return catalogue
      .filter((item) => Boolean(item.studentHistory?.lastPracticed))
      .sort((a, b) => (b.studentHistory?.lastPracticed ?? 0) - (a.studentHistory?.lastPracticed ?? 0))
      .slice(0, 4);
  }, [accessRevoked, catalogue, isEmptyQuery]);

  const materialSearchResult = useMemo(() => {
    if (accessRevoked || isEmptyQuery) {
      return { items: [] as readonly StudentMaterialSearchItem[], totalMatches: 0 };
    }
    return searchAuthorizedMaterials(catalogue, { query: trimmedQuery, sort: 'best_match' });
  }, [accessRevoked, catalogue, isEmptyQuery, trimmedQuery]);

  const matchingMaterials = materialSearchResult.items.slice(0, 5);

  const matchingRecords = useMemo(() => {
    if (accessRevoked || isEmptyQuery) return [];
    const lockedIds = buildLockedHomeworkResultIds(homeworkItems);
    const releasedIds = buildReleasedHomeworkResultIds(homeworkItems);

    const hits: PermittedRecordHit[] = [];
    for (const res of rawResults) {
      if (!isPermittedRecordSummary(res, lockedIds, releasedIds, homeworkReleaseReady)) {
        continue;
      }
      const title = res.testTitle || 'Completed assessment';
      if (!matchesNormalizedQuery(`${title} ${res.testSkill || ''} ${res.testType || ''}`, normalizedQuery)) {
        continue;
      }
      const resultId = res.resultId || res.id || '';
      if (!resultId) continue;
      hits.push({
        resultId,
        title,
        subtitle: formatRecordSubtitle(res),
        submittedAt: res.submittedAt || res.createdAt || 0,
        isBookActivity: Boolean(res.bookId || res.activityId),
      });
    }

    return hits.sort((a, b) => b.submittedAt - a.submittedAt).slice(0, 4);
  }, [accessRevoked, homeworkItems, homeworkReleaseReady, isEmptyQuery, normalizedQuery, rawResults]);

  const handleClose = () => {
    cancelInFlight();
    setSearchQuery('');
    onClose();
  };

  useEffect(() => {
    if (!open) {
      cancelInFlight();
    }
  }, [cancelInFlight, open]);

  const navigateAndClose = (
    route: RouteName,
    params?: RouteParams,
    options?: AppNavigateOptions,
  ) => {
    setSearchQuery('');
    onClose();
    onNavigateRoute(route, params, options);
  };

  const hasAnyActiveHit =
    matchingPages.length > 0
    || matchingHomework.length > 0
    || matchingClasses.length > 0
    || matchingCourses.length > 0
    || matchingMaterials.length > 0
    || matchingRecords.length > 0;

  const showSeeAllLibraryFooter =
    !isEmptyQuery && !accessRevoked && !materialsError && matchingMaterials.length > 0;

  return (
    <StudentOverlaySurface
      open={open}
      onClose={handleClose}
      variant={isMobile ? 'bottom-sheet' : 'dialog'}
      title="Search workspace"
      testId="student-shell-search-overlay"
      footer={
        showSeeAllLibraryFooter ? (
          <button
            type="button"
            className="student-menu-row student-menu-row--active"
            data-testid="global-search-see-all-library"
            onClick={() =>
              navigateAndClose('STUDENT_LIBRARY', undefined, {
                query: { q: trimmedQuery },
                state: { intent: 'global_search_handoff', query: trimmedQuery },
              })
            }
          >
            <span>
              See all in Library ({materialSearchResult.totalMatches})
            </span>
            <span aria-hidden="true">→</span>
          </button>
        ) : undefined
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <input
          type="search"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder="Find pages, homework, classes, materials, or records..."
          aria-label="Search student workspace"
          data-testid="global-search-input"
          style={{
            width: '100%',
            minHeight: 46,
            padding: '0 14px',
            borderRadius: 12,
            border: '1.5px solid var(--student-border-quiet)',
            background: '#FAF8F2',
            color: 'var(--student-ink)',
            fontSize: '0.95rem',
          }}
        />

        {accessRevoked ? (
          <div
            role="alert"
            data-testid="global-search-access-revoked"
            style={{
              padding: 12,
              borderRadius: 'var(--student-radius-sm)',
              background: 'var(--student-error-surface)',
              color: 'var(--student-error-ink)',
              fontSize: '0.86rem',
            }}
          >
            Your session access could not be verified. Sign in again to search your workspace.
          </div>
        ) : (
          <div className="student-menu-list" data-testid="global-search-results">
            {/* Pages */}
            {matchingPages.length > 0 && (
              <>
                <div className="student-menu-section-label">Pages</div>
                {matchingPages.map((page) => (
                  <button
                    key={page.route}
                    type="button"
                    className="student-menu-row"
                    onClick={() => navigateAndClose(page.route)}
                  >
                    <span>{page.label}</span>
                    <span style={{ color: '#858576' }} aria-hidden="true">›</span>
                  </button>
                ))}
              </>
            )}

            {/* Empty-query Authorized Recents */}
            {isEmptyQuery && recentMaterials.length > 0 && (
              <>
                <div className="student-menu-section-label">Recent in Library</div>
                {recentMaterials.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="student-menu-row"
                    onClick={() =>
                      navigateAndClose('STUDENT_LIBRARY', undefined, {
                        query: { q: item.title },
                        state: { intent: 'global_search_recent', query: item.title },
                      })
                    }
                  >
                    <span>{item.title}</span>
                    <span style={{ fontSize: '0.76rem', color: 'var(--student-ink-secondary)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {formatMaterialKindLabel(item.materialKind)}
                      <span aria-hidden="true">›</span>
                    </span>
                  </button>
                ))}
              </>
            )}

            {/* Homework (own assignments) */}
            {matchingHomework.length > 0 && (
              <>
                <div className="student-menu-section-label">Homework</div>
                {matchingHomework.map((item) => (
                  <button
                    key={item.homework.id}
                    type="button"
                    className="student-menu-row"
                    onClick={() =>
                      navigateAndClose('STUDENT_HOMEWORK_DETAIL', { homeworkId: item.homework.id })
                    }
                  >
                    <span>{item.homework.title || item.homework.materialTitle || 'Homework'}</span>
                    <span style={{ color: '#858576' }} aria-hidden="true">›</span>
                  </button>
                ))}
              </>
            )}

            {/* Classes & Courses (enrolled only) */}
            {(matchingClasses.length > 0 || matchingCourses.length > 0 || coursesError) && (
              <>
                <div className="student-menu-section-label">Classes &amp; Courses</div>
                {matchingClasses.map((cls) => (
                  <button
                    key={`class:${cls.id}`}
                    type="button"
                    className="student-menu-row"
                    onClick={() => navigateAndClose('STUDENT_CLASS_DETAIL', { classId: cls.id })}
                  >
                    <span>{cls.name || cls.classCode || 'Class'}</span>
                    <span style={{ fontSize: '0.76rem', color: 'var(--student-ink-secondary)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      Class <span aria-hidden="true">›</span>
                    </span>
                  </button>
                ))}
                {matchingCourses.map((course) => (
                  <button
                    key={`course:${course.courseId}`}
                    type="button"
                    className="student-menu-row"
                    onClick={() =>
                      navigateAndClose('STUDENT_COURSE_DETAIL', { courseId: course.courseId })
                    }
                  >
                    <span>{course.title}</span>
                    <span style={{ fontSize: '0.76rem', color: 'var(--student-ink-secondary)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      Course <span aria-hidden="true">›</span>
                    </span>
                  </button>
                ))}
                {coursesError && !isEmptyQuery && (
                  <p role="alert" className="student-muted-on-surface" style={{ margin: '4px 10px', fontSize: '0.8rem' }}>
                    {coursesError}
                  </p>
                )}
              </>
            )}

            {/* Library Materials via shared search contract + explicit Library handoff (GS-2) */}
            {!isEmptyQuery && (matchingMaterials.length > 0 || materialsError) && (
              <>
                <div className="student-menu-section-label">Library materials</div>
                {materialsError ? (
                  <div role="alert" style={{ padding: '6px 10px', fontSize: '0.82rem', color: 'var(--student-error-ink)' }}>
                    {materialsError}{' '}
                    <button
                      type="button"
                      className="student-btn student-btn--ghost"
                      style={{ minHeight: 32, padding: '0 8px', fontSize: '0.8rem' }}
                      onClick={() => void loadProviders()}
                    >
                      Retry
                    </button>
                  </div>
                ) : (
                  <>
                    {matchingMaterials.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="student-menu-row"
                        onClick={() =>
                          navigateAndClose('STUDENT_LIBRARY', undefined, {
                            query: {
                              q: item.title,
                              preview: item.materialId,
                              previewKind: item.materialKind,
                            },
                            state: {
                              intent: 'global_search_material',
                              query: item.title,
                              materialId: item.materialId,
                              materialKind: item.materialKind,
                            },
                          })
                        }
                      >
                        <span>{item.title}</span>
                        <span
                          style={{
                            fontSize: '0.76rem',
                            color: 'var(--student-ink-secondary)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                          }}
                        >
                          {formatMaterialKindLabel(item.materialKind)}
                          <span aria-hidden="true">›</span>
                        </span>
                      </button>
                    ))}
                  </>
                )}
              </>
            )}

            {/* Permitted Academic Record summaries (HW-8 fail-closed) */}
            {!isEmptyQuery && (matchingRecords.length > 0 || recordsError) && (
              <>
                <div className="student-menu-section-label">Academic Record</div>
                {recordsError ? (
                  <p role="alert" className="student-muted-on-surface" style={{ margin: '4px 10px', fontSize: '0.8rem' }}>
                    {recordsError}
                  </p>
                ) : (
                  matchingRecords.map((record) => (
                    <button
                      key={record.resultId}
                      type="button"
                      className="student-menu-row"
                      onClick={() => {
                        void runWithOpaqueHandle(record.resultId, (handle) => {
                          if (record.isBookActivity) {
                            navigateAndClose('RESULT_DETAIL', { resultId: handle });
                          } else {
                            navigateAndClose('STUDENT_ACADEMIC_RECORD', undefined, {
                              query: { result: handle },
                            });
                          }
                        });
                      }}
                    >
                      <span>{record.title}</span>
                      <span style={{ fontSize: '0.76rem', color: 'var(--student-ink-secondary)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {record.subtitle} <span aria-hidden="true">›</span>
                      </span>
                    </button>
                  ))
                )}
              </>
            )}

            {!isEmptyQuery && !hasAnyActiveHit && isLoadingProviders && (
              <p className="student-muted-on-surface" role="status" style={{ margin: '8px 10px', fontSize: '0.875rem' }}>
                Searching...
              </p>
            )}

            {!isEmptyQuery && !hasAnyActiveHit && !isLoadingProviders && !materialsError && !coursesError && !recordsError && (
              <p className="student-muted-on-surface" style={{ margin: '8px 10px', fontSize: '0.875rem' }}>
                No matching pages, homework, classes, materials, or records found.
              </p>
            )}
          </div>
        )}
      </div>
    </StudentOverlaySurface>
  );
};
