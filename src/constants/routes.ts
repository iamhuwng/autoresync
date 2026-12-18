/**
 * Central Route Definitions
 * Single source of truth for all application routes
 *
 * Usage:
 *   import { ROUTES, buildRoute } from '@/constants/routes';
 *   const path = buildRoute('STUDENT_TEST', { sessionCode: 'ABC123' });
 */

export const ROUTES = {
  // Authentication
  LOGIN: '/',
  LOGIN_PAGE: '/login',
  ACCESS_DENIED: '/access-denied',
  BLOCKED: '/blocked',
  GUEST_JOIN: '/guest-join',
  GUEST_RESULTS: '/guest-results',
  TEACHER_INVITE: '/teacher-invite',
  PROFILE: '/profile',

  // Teacher Routes
  TEACHER_HOME: '/teacher/home',
  TEACHER_SEARCH: '/teacher/search',
  TEACHER_SCHEDULE: '/teacher/schedule',
  TEACHER_LOBBY: '/teacher-lobby/:sessionCode',
  TEACHER_TEST_MONITOR: '/teacher-test/:sessionCode',
  TEACHER_TEST_RESULTS: '/teacher-test-results/:sessionCode',
  TEACHER_RESULTS_DASHBOARD: '/teacher/results',
  TEACHER_QUIZ: '/teacher-quiz/:gameSessionId',
  TEACHER_FEEDBACK: '/teacher-feedback/:gameSessionId',
  TEACHER_RESULTS: '/teacher-results/:gameSessionId',
  TEACHER_WAITING: '/teacher-wait/:gameSessionId',
  TEACHER_CLASSES: '/teacher/classes',
  TEACHER_CLASS_DETAIL: '/teacher/classes/:classId',
  TEACHER_COURSES: '/teacher/courses',
  TEACHER_COURSE_DETAIL: '/teacher/courses/:courseId',
  MATERIAL_PROFILE: '/material/:materialId',
  TEACHER_STUDENT_HISTORY: '/teacher/student/:studentId/history',

  // Student Routes
  STUDENT_DASHBOARD: '/student/dashboard',
  STUDENT_COURSES: '/student/courses',
  STUDENT_COURSE_DETAIL: '/student/courses/:courseId',
  STUDENT_COURSE_CATALOG: '/student/courses/catalog',
  STUDENT_CLASS_DETAIL: '/student/classes/:classId',
  STUDENT_WAITING: '/student-wait/:gameSessionId',
  STUDENT_TEST: '/student-test/:sessionCode',
  STUDENT_TEST_RESULTS: '/student-test-results/:sessionCode',
  SUBMISSION_COMPLETE: '/submission-complete',
  STUDENT_QUIZ: '/student-quiz/:gameSessionId',
  STUDENT_FEEDBACK: '/student-feedback/:gameSessionId',
  STUDENT_RESULTS: '/student-results/:gameSessionId',

  // Admin Routes (Super Admin Only)
  ADMIN_OVERVIEW: '/admin/overview',
  ADMIN_PEOPLE: '/admin/people',
  ADMIN_ACADEMICS: '/admin/academics',
  ADMIN_HEALTH: '/admin/health',
  ADMIN_MIGRATION: '/admin/migration',
  ADMIN_DASHBOARD: '/admin/dashboard',
  ADMIN_MATERIALS: '/admin/materials',
  ADMIN_SESSIONS: '/admin/sessions',
  ADMIN_USERS: '/admin/users',
  ADMIN_COURSES: '/admin/courses',
  ADMIN_CLASSES: '/admin/classes',
  ADMIN_SETTINGS: '/admin/settings',
  ADMIN_BACKUP: '/admin/backup',
  ADMIN_REPORTS: '/admin/reports',

  // Teacher Routes - Student Management
  TEACHER_STUDENTS: '/teacher/students',

  // Teacher Routes - Homework (PRD-0016)
  TEACHER_HOMEWORK: '/teacher/homework',
  TEACHER_HOMEWORK_DETAIL: '/teacher/homework/:homeworkId',
  TEACHER_HOMEWORK_STUDENT: '/teacher/homework/student/:studentId',

  // Teacher Routes - Test Creation (PRD-0020)
  TEACHER_TEST_CREATE: '/teacher/test/create',
  TEACHER_READING_V2_CREATE: '/teacher/reading-v2/create',
  TEACHER_READING_V2_IMPORT: '/teacher/reading-v2/import',
  TEACHER_READING_V2_DRAFT: '/teacher/reading-v2/drafts/:draftId',
  TEACHER_READING_V2_REVISE: '/teacher/reading-v2/materials/:materialId/revise',
  TEACHER_LISTENING_V2_CREATE: '/teacher/listening-v2/create',
  TEACHER_LISTENING_V2_DRAFT: '/teacher/listening-v2/drafts/:testId',
  TEACHER_LISTENING_V2_REVISE: '/teacher/listening-v2/materials/:testId/revise',
  TEACHER_MATERIAL_BOOK: '/teacher/materials/books/:bookId',

  // Teacher Routes - THCS-THPT Test Editor (PRD-0027)
  TEACHER_THCS_CREATE: '/teacher/thcs-test/create',
  TEACHER_THCS_EDIT: '/teacher/thcs-test/edit/:draftId',

  // Teacher Routes - THCS Grading Tab (PRD-0028)
  TEACHER_GRADING: '/teacher/grading',

  // Teacher Routes - IELTS Writing (PRD-0030)
  TEACHER_WRITING_CREATE: '/teacher/writing-test/create',
  TEACHER_WRITING_EDIT: '/teacher/writing-test/edit/:draftId',
  TEACHER_GRADING_QUEUE: '/teacher/grading/writing',
  TEACHER_GRADING_DETAIL: '/teacher/grading/writing/:submissionId',

  SESSIONS: '/sessions',

  CREATE_TEST: '/create-test',

  // LOBBY route - used for "back to lobby" when no session is active
  LOBBY: '/lobby',

  // Student Routes - Homework & Library (PRD-0016 & PRD-0064)
  STUDENT_AGENDA: '/student/agenda',
  STUDENT_HOMEWORK: '/student/homework',
  STUDENT_HOMEWORK_DETAIL: '/student/homework/:homeworkId',
  STUDENT_LIBRARY: '/student/library',
  STUDENT_LIBRARY_BOOKS: '/student/library/books',
  STUDENT_ACADEMIC_RECORD: '/student/academic-record',
  STUDENT_ACADEMIC_RECORD_HISTORY: '/student/academic-record/history',
  STUDENT_SETTINGS: '/student/settings',
  STUDENT_PRACTICE: '/student/practice/:materialId',
  BOOK_RUNTIME_SMOKE: '/__smoke/book-runtime',
  BOOK_HOMEWORK_COMPLETION_SMOKE: '/__smoke/book-homework-completion',
  BOOK_ACTIVITY_EVALUATION_SMOKE: '/__smoke/book-activity-evaluation',
  RESULT_DETAIL: '/result/:resultId',
  MATERIAL_UNAVAILABLE: '/material-unavailable/:materialId',
} as const;

// Type-safe route names
export type RouteName = keyof typeof ROUTES;

/**
 * Mounted compatibility / alias route templates that intentionally stay mounted
 * without adding duplicate canonical `ROUTES` constants.
 */
export const COMPAT_ROUTE_PATHS = [
  '/admin',
  '/student',
  '/student/homework/:homeworkId/test',
  '/student/solo-test/:materialId',
  '/student/results/:sessionCode',
] as const;

// Route parameters interface
export interface RouteParams {
  sessionCode?: string;
  gameSessionId?: string;
  testId?: string;
  id?: string;
  classId?: string;
  studentId?: string;
  teacherId?: string; // For filtering students by teacher
  courseId?: string;
  // PRD-0016: Homework & Solo Study
  homeworkId?: string;
  materialId?: string;
  resultId?: string;
  // PRD-0022: Draft Management
  draftId?: string;
  // PRD-0030: IELTS Writing
  submissionId?: string;
  bookId?: string;
}

export type RouteQueryValue = string | number | boolean | null | undefined;

export interface BuildRouteOptions {
  query?: Record<string, RouteQueryValue>;
  hash?: string;
  strict?: boolean;
}

const UNRESOLVED_PARAM_PATTERN = /\/:[A-Za-z0-9_]+(?=\/|\?|#|$)/;

/**
 * Build a route path with single-pass URI-encoded parameters and optional query/hash.
 * @param route - Route name from ROUTES constant
 * @param params - Route parameters to inject
 * @param options - Optional query params, hash fragment, and strict unresolved-param check
 * @returns Complete route path with parameters injected
 *
 * @example
 * buildRoute('STUDENT_TEST', { sessionCode: 'ABC123' })
 * // Returns: '/student-test/ABC123'
 */
export const buildRoute = (
  route: RouteName,
  params?: RouteParams,
  options?: BuildRouteOptions,
): string => {
  const template: string | undefined = ROUTES[route];
  if (typeof template !== 'string' || template.length === 0) {
    return '';
  }

  const basePath = template.replace(/:([A-Za-z0-9_]+)/g, (match, key: string) => {
    if (!params) return match;
    const value = params[key as keyof RouteParams];
    if (value === undefined || value === null || String(value).trim() === '') return match;
    return encodeURIComponent(String(value));
  });

  if (options?.strict === true && UNRESOLVED_PARAM_PATTERN.test(basePath)) {
    throw new Error(`Missing required route params for ${route}: ${basePath}`);
  }

  let path = basePath;

  if (options?.query) {
    const searchParams = new URLSearchParams();
    for (const [key, val] of Object.entries(options.query)) {
      if (val === undefined || val === null) continue;
      const strVal = String(val);
      if (strVal.length > 0) {
        searchParams.set(key, strVal);
      }
    }
    const queryString = searchParams.toString();
    if (queryString) {
      path = `${path}${path.includes('?') ? '&' : '?'}${queryString}`;
    }
  }

  if (typeof options?.hash === 'string' && options.hash.length > 0) {
    if (/[\r\n]/.test(options.hash)) {
      throw new Error('Route hash must not contain line breaks');
    }
    const normalizedHash = options.hash.replace(/^#/, '');
    if (normalizedHash.length > 0) {
      path = `${path}#${normalizedHash}`;
    }
  }

  return path;
};

/**
 * Extract parameters from a route path
 * @param route - Route name
 * @param path - Actual path to extract from
 * @returns Extracted parameters or null if no match
 *
 * @example
 * extractParams('STUDENT_TEST', '/student-test/ABC123')
 * // Returns: { sessionCode: 'ABC123' }
 */
export const extractParams = (
  route: RouteName,
  path: string
): RouteParams | null => {
  const template = ROUTES[route];
  const templateParts = template.split('/');
  const pathParts = path.split('/');

  if (templateParts.length !== pathParts.length) {
    return null;
  }

  const params: RouteParams = {};

  for (let i = 0; i < templateParts.length; i++) {
    const templatePart = templateParts[i];
    const pathPart = pathParts[i];

    if (templatePart === '' && pathPart === '') continue;
    if (!templatePart || !pathPart) return null;
    if (pathPart.includes('?') || pathPart.includes('#')) return null;

    if (templatePart.startsWith(':')) {
      const paramName = templatePart.slice(1) as keyof RouteParams;
      params[paramName] = pathPart;
    } else if (templatePart !== pathPart) {
      return null;
    }
  }

  return params;
};

/**
 * Check if a path matches a route pattern
 * @param route - Route name to check against
 * @param path - Path to validate
 * @returns True if path matches route pattern
 */
export const matchesRoute = (route: RouteName, path: string): boolean => {
  return extractParams(route, path) !== null;
};
