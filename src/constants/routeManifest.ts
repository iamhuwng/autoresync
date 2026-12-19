/**
 * Single Declarative Route Manifest
 *
 * Canonical source of truth for application route paths, role scopes,
 * security policies, and feature ownership.
 *
 * Pure zero-DOM leaf module loadable natively by Vite, tsc, Cloudflare Workers,
 * ESLint, and Node 24. Do NOT import React, DOM globals, Firebase, import.meta,
 * or src/config/featureRegistry here.
 */

import { FEATURE_IDS, type FeatureId } from './featureIds.ts';

export type RouteRoleScope = 'public' | 'shared' | 'admin' | 'teacher' | 'student' | 'smoke';
export type UserRole = 'student' | 'teacher' | 'super_admin' | 'guest';
export type RouteAccessLevel = 'public' | 'authenticated' | 'role-restricted';

export interface RouteManifestEntry<P extends string = string> {
  readonly path: P;
  readonly roleScope: RouteRoleScope;
  readonly accessLevel: RouteAccessLevel;
  readonly allowedRoles: readonly UserRole[];
  readonly featureId: FeatureId | null;
  readonly allowPostLoginRedirect?: boolean;
  readonly requiresOwnership?: boolean;
  readonly ownershipField?: string;
  readonly description: string;
}

export interface NonManifestSmokeRouteEntry {
  readonly path: `/__smoke/${string}`;
  readonly featureId: FeatureId | null;
}

export const ROUTE_MANIFEST = {
  // Authentication & Public
  LOGIN: {
    path: '/',
    roleScope: 'public',
    accessLevel: 'public',
    allowedRoles: ['guest', 'student', 'teacher', 'super_admin'],
    featureId: FEATURE_IDS.authentication,
    description: 'Login page',
  },
  LOGIN_PAGE: {
    path: '/login',
    roleScope: 'public',
    accessLevel: 'public',
    allowedRoles: ['guest', 'student', 'teacher', 'super_admin'],
    featureId: FEATURE_IDS.authentication,
    description: 'Canonical login route',
  },
  ACCESS_DENIED: {
    path: '/access-denied',
    roleScope: 'public',
    accessLevel: 'public',
    allowedRoles: ['guest', 'student', 'teacher', 'super_admin'],
    featureId: FEATURE_IDS.authentication,
    description: 'Access denied notice',
  },
  BLOCKED: {
    path: '/blocked',
    roleScope: 'public',
    accessLevel: 'public',
    allowedRoles: ['guest', 'student', 'teacher', 'super_admin'],
    featureId: FEATURE_IDS.authentication,
    description: 'Blocked account notice',
  },
  GUEST_JOIN: {
    path: '/guest-join',
    roleScope: 'public',
    accessLevel: 'public',
    allowedRoles: ['guest'],
    featureId: FEATURE_IDS.authentication,
    description: 'Guest session join',
  },
  GUEST_RESULTS: {
    path: '/guest-results',
    roleScope: 'public',
    accessLevel: 'public',
    allowedRoles: ['guest'],
    featureId: FEATURE_IDS.results,
    description: 'Guest results view',
  },
  TEACHER_INVITE: {
    path: '/teacher-invite',
    roleScope: 'public',
    accessLevel: 'public',
    allowedRoles: ['guest', 'student'],
    featureId: FEATURE_IDS.authentication,
    allowPostLoginRedirect: true,
    description: 'Teacher invitation landing',
  },
  PROFILE: {
    path: '/profile',
    roleScope: 'shared',
    accessLevel: 'authenticated',
    allowedRoles: ['student', 'teacher', 'super_admin'],
    featureId: FEATURE_IDS.profile,
    description: 'Profile view/edit',
  },

  // Teacher Routes
  TEACHER_HOME: {
    path: '/teacher/home',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.teacherHome,
    description: 'Teacher operational Home',
  },
  TEACHER_SEARCH: {
    path: '/teacher/search',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher'],
    featureId: FEATURE_IDS.teacherSearch,
    description: 'Teacher global search workspace',
  },
  TEACHER_SCHEDULE: {
    path: '/teacher/schedule',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.teacherSchedule,
    description: 'Teacher scheduled events and recurring series',
  },
  TEACHER_MATERIALS: {
    path: '/teacher/materials',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.testCreation,
    description: 'Teacher materials library and workspace',
  },
  TEACHER_LOBBY: {
    path: '/teacher-lobby/:sessionCode',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.testCreation,
    description: 'Teacher session lobby',
  },
  TEACHER_TEST_MONITOR: {
    path: '/teacher-test/:sessionCode',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.liveSessions,
    description: 'Teacher test monitor',
  },
  TEACHER_TEST_RESULTS: {
    path: '/teacher-test-results/:sessionCode',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.results,
    description: 'Teacher test results view',
  },
  TEACHER_RESULTS_DASHBOARD: {
    path: '/teacher/results',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.results,
    description: 'Teacher results dashboard',
  },
  TEACHER_QUIZ: {
    path: '/teacher-quiz/:gameSessionId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.liveSessions,
    description: 'Teacher quiz control',
  },
  TEACHER_FEEDBACK: {
    path: '/teacher-feedback/:gameSessionId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.feedback,
    description: 'Teacher feedback management',
  },
  TEACHER_RESULTS: {
    path: '/teacher-results/:gameSessionId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.results,
    description: 'Teacher quiz results',
  },
  TEACHER_WAITING: {
    path: '/teacher-wait/:gameSessionId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.liveSessions,
    description: 'Teacher waiting room',
  },
  TEACHER_CLASSES: {
    path: '/teacher/classes',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.classes,
    description: 'Teacher class management',
  },
  TEACHER_CLASS_DETAIL: {
    path: '/teacher/classes/:classId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.classes,
    description: 'Class detail page',
  },
  TEACHER_COURSES: {
    path: '/teacher/courses',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.courses,
    description: 'Teacher course management',
  },
  TEACHER_COURSE_DETAIL: {
    path: '/teacher/courses/:courseId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.courses,
    description: 'Course detail page',
  },
  MATERIAL_PROFILE: {
    path: '/material/:materialId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.materials,
    description: 'Material profile page',
  },
  TEACHER_STUDENT_HISTORY: {
    path: '/teacher/student/:studentId/history',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.results,
    requiresOwnership: true,
    ownershipField: 'studentId',
    description: 'Student history (should verify assignment)',
  },

  // Student Routes
  STUDENT_DASHBOARD: {
    path: '/student/dashboard',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.studentDashboard,
    description: 'Student main dashboard',
  },
  STUDENT_COURSES: {
    path: '/student/courses',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.courses,
    description: 'Student enrolled courses',
  },
  STUDENT_COURSE_DETAIL: {
    path: '/student/courses/:courseId',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.courses,
    description: 'Student course detail',
  },
  STUDENT_COURSE_CATALOG: {
    path: '/student/courses/catalog',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.courses,
    description: 'Course catalog for enrollment',
  },
  STUDENT_CLASS_DETAIL: {
    path: '/student/classes/:classId',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.classes,
    description: 'Student class detail',
  },
  STUDENT_WAITING: {
    path: '/student-wait/:gameSessionId',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.liveSessions,
    description: 'Retired student live-session waiting room notice',
  },
  STUDENT_TEST: {
    path: '/student-test/:sessionCode',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.testTaking,
    description: 'Retired student live-session test notice',
  },
  STUDENT_TEST_RESULTS: {
    path: '/student/results/:sessionCode',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.results,
    description: 'Student test results',
  },
  SUBMISSION_COMPLETE: {
    path: '/submission-complete',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.results,
    description: 'Post-submission confirmation screen',
  },
  STUDENT_QUIZ: {
    path: '/student-quiz/:gameSessionId',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.testTaking,
    description: 'Student quiz page',
  },
  STUDENT_FEEDBACK: {
    path: '/student-feedback/:gameSessionId',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.feedback,
    description: 'Student feedback page',
  },
  STUDENT_RESULTS: {
    path: '/student-results/:gameSessionId',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.results,
    description: 'Student results page',
  },

  // Admin Routes (Super Admin Only)
  ADMIN_OVERVIEW: {
    path: '/admin/overview',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Admin operations overview',
  },
  ADMIN_PEOPLE: {
    path: '/admin/people',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'People and access administration',
  },
  ADMIN_ACADEMICS: {
    path: '/admin/academics',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Classes and courses administration',
  },
  ADMIN_HEALTH: {
    path: '/admin/health',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Health and audit administration',
  },
  ADMIN_MATERIALS: {
    path: '/admin/materials',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Materials management',
  },
  ADMIN_SESSIONS: {
    path: '/admin/sessions',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Session management',
  },
  ADMIN_COURSES: {
    path: '/admin/courses',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Course management',
  },
  ADMIN_SETTINGS: {
    path: '/admin/settings',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Admin settings',
  },
  ADMIN_BACKUP: {
    path: '/admin/backup',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Backup & disaster recovery (PRD-0026)',
  },

  // Teacher Routes - Student Management
  TEACHER_STUDENTS: {
    path: '/teacher/students',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher'],
    featureId: FEATURE_IDS.teacherStudents,
    description: 'Teacher student management (filtered to assigned students)',
  },

  // Teacher Routes - Homework (PRD-0016)
  TEACHER_HOMEWORK: {
    path: '/teacher/homework',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher'],
    featureId: FEATURE_IDS.homework,
    description: 'Teacher homework management dashboard',
  },
  TEACHER_HOMEWORK_DETAIL: {
    path: '/teacher/homework/:homeworkId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher'],
    featureId: FEATURE_IDS.homework,
    requiresOwnership: true,
    ownershipField: 'homeworkId',
    description: 'Homework detail (should verify teacher owns this homework)',
  },
  TEACHER_HOMEWORK_STUDENT: {
    path: '/teacher/homework/student/:studentId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher'],
    featureId: FEATURE_IDS.homework,
    requiresOwnership: true,
    ownershipField: 'studentId',
    description: 'Teacher homework student profile (should verify assignment)',
  },

  // Teacher Routes - Test Creation (PRD-0020)
  TEACHER_READING_V2_CREATE: {
    path: '/teacher/reading-v2/create',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.readingV2Studio,
    description: 'Reading V2 Studio create route',
  },
  TEACHER_READING_V2_IMPORT: {
    path: '/teacher/reading-v2/import',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.readingV2Studio,
    description: 'Reading V2 Studio import route',
  },
  TEACHER_READING_V2_DRAFT: {
    path: '/teacher/reading-v2/drafts/:draftId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.readingV2Studio,
    description: 'Reading V2 Studio draft editor',
  },
  TEACHER_READING_V2_REVISE: {
    path: '/teacher/reading-v2/materials/:materialId/revise',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.readingV2Studio,
    description: 'Reading V2 Studio material revision editor',
  },
  TEACHER_LISTENING_V2_CREATE: {
    path: '/teacher/listening-v2/create',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.listeningV2Studio,
    description: 'Listening V2 Studio — create new draft',
  },
  TEACHER_LISTENING_V2_DRAFT: {
    path: '/teacher/listening-v2/drafts/:testId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.listeningV2Studio,
    description: 'Listening V2 Studio — edit draft',
  },
  TEACHER_LISTENING_V2_REVISE: {
    path: '/teacher/listening-v2/materials/:testId/revise',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.listeningV2Studio,
    description: 'Listening V2 Studio — revise published material',
  },
  TEACHER_MATERIAL_BOOK: {
    path: '/teacher/materials/books/:bookId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.bookAuthoring,
    description: 'Compatibility redirect to Teacher Materials Book editor modal',
  },

  // Teacher Routes - THCS-THPT Test Editor (PRD-0027)
  TEACHER_THCS_CREATE: {
    path: '/teacher/thcs-test/create',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.testCreation,
    description: 'THCS-THPT test editor — create new (PRD-0027)',
  },
  TEACHER_THCS_EDIT: {
    path: '/teacher/thcs-test/edit/:draftId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.testCreation,
    description: 'THCS-THPT test editor — edit existing draft (PRD-0027)',
  },

  // Teacher Routes - THCS Grading Tab (PRD-0028)
  TEACHER_GRADING: {
    path: '/teacher/grading',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.grading,
    description: 'Teacher grading workspace',
  },

  // Teacher Routes - IELTS Writing (PRD-0030)
  TEACHER_WRITING_CREATE: {
    path: '/teacher/writing-test/create',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.testCreation,
    description: 'IELTS Writing test builder — create new (PRD-0030)',
  },
  TEACHER_WRITING_EDIT: {
    path: '/teacher/writing-test/edit/:draftId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.testCreation,
    description: 'IELTS Writing test builder — edit existing draft (PRD-0030)',
  },
  TEACHER_GRADING_DETAIL: {
    path: '/teacher/grading/writing/:submissionId',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.grading,
    description: 'IELTS Writing grading detail (PRD-0030)',
  },

  SESSIONS: {
    path: '/sessions',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.sessions,
    description: 'Session management',
  },

  CREATE_TEST: {
    path: '/create-test',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.testCreation,
    description: 'Test builder',
  },

  // Student Routes - Homework & Library (PRD-0016 & PRD-0064)
  STUDENT_AGENDA: {
    path: '/student/agenda',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.studentAgenda,
    description: 'Student personal agenda and homework deadlines',
  },
  STUDENT_HOMEWORK: {
    path: '/student/homework',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.homework,
    description: 'Student homework list',
  },
  STUDENT_HOMEWORK_DETAIL: {
    path: '/student/homework/:homeworkId',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.homework,
    requiresOwnership: true,
    ownershipField: 'homeworkId',
    description: 'Homework detail (should verify student is assigned this homework)',
  },
  STUDENT_LIBRARY: {
    path: '/student/library',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.materials,
    description: 'Student material library for self-study',
  },
  STUDENT_LIBRARY_BOOKS: {
    path: '/student/library/books',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.materials,
    description: 'Student all books catalogue',
  },
  STUDENT_ACADEMIC_RECORD: {
    path: '/student/academic-record',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.academicRecords,
    description: 'Academic record page',
  },
  STUDENT_ACADEMIC_RECORD_HISTORY: {
    path: '/student/academic-record/history',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.academicRecords,
    description: 'Student academic record result history',
  },
  STUDENT_SETTINGS: {
    path: '/student/settings',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.studentSettings,
    description: 'Student account and notification settings',
  },
  STUDENT_PRACTICE: {
    path: '/student/practice/:materialId',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.testTaking,
    description: 'Solo practice page for self-study or course material (PRD-0025)',
  },

  // Dev/Test Smoke Routes exposed in ROUTES
  BOOK_RUNTIME_SMOKE: {
    path: '/__smoke/book-runtime',
    roleScope: 'smoke',
    accessLevel: 'public',
    allowedRoles: ['guest', 'student', 'teacher', 'super_admin'],
    featureId: FEATURE_IDS.testTaking,
    description: 'Dev/test smoke harness for Book runtime shell',
  },
  BOOK_HOMEWORK_COMPLETION_SMOKE: {
    path: '/__smoke/book-homework-completion',
    roleScope: 'smoke',
    accessLevel: 'public',
    allowedRoles: ['guest', 'student', 'teacher', 'super_admin'],
    featureId: FEATURE_IDS.homework,
    description: 'Dev/test smoke harness for Book homework completion',
  },
  BOOK_ACTIVITY_EVALUATION_SMOKE: {
    path: '/__smoke/book-activity-evaluation',
    roleScope: 'smoke',
    accessLevel: 'public',
    allowedRoles: ['guest', 'student', 'teacher', 'super_admin'],
    featureId: null,
    description: 'Dev/test smoke harness for Book activity evaluation',
  },

  // Shared Authenticated Routes
  RESULT_DETAIL: {
    path: '/result/:resultId',
    roleScope: 'shared',
    accessLevel: 'role-restricted',
    allowedRoles: ['student', 'teacher', 'super_admin'],
    featureId: FEATURE_IDS.results,
    requiresOwnership: true,
    ownershipField: 'resultId',
    description: 'Result detail (needs ownership check)',
  },
  MATERIAL_UNAVAILABLE: {
    path: '/material-unavailable/:materialId',
    roleScope: 'shared',
    accessLevel: 'authenticated',
    allowedRoles: ['student', 'teacher', 'super_admin'],
    featureId: FEATURE_IDS.materials,
    description: 'Retired or purged material unavailable notice',
  },
} as const satisfies Record<string, RouteManifestEntry>;

export type ManifestRouteName = keyof typeof ROUTE_MANIFEST;

export interface LegacyRedirectEntry<
  From extends string = string,
  To extends ManifestRouteName = ManifestRouteName,
> {
  readonly from: From;
  readonly to: To;
  readonly roleScope: 'public' | 'admin' | 'teacher' | 'student';
  readonly accessLevel: RouteAccessLevel;
  readonly allowedRoles: readonly UserRole[];
  readonly featureId: FeatureId;
  readonly defaultQuery?: Readonly<Record<string, string>>;
  readonly defaultState?: Readonly<Record<string, unknown>>;
  readonly description: string;
}

/**
 * Isolated declarative legacy redirect table.
 *
 * Every entry maps a retired historical URL directly to a canonical
 * `ROUTE_MANIFEST` entry (zero redirect chains) and is projected into
 * `ALL_MANIFEST_ENTRIES`, `ROUTE_TOP_LEVEL_SEGMENTS`, feature ownership, and
 * `ROUTE_SECURITY_CONFIG` while staying strictly excluded from canonical `ROUTES`.
 */
export const LEGACY_REDIRECTS = {
  // Admin (6)
  ADMIN_ROOT: {
    from: '/admin',
    to: 'ADMIN_OVERVIEW',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Legacy admin root redirect to overview',
  },
  ADMIN_DASHBOARD: {
    from: '/admin/dashboard',
    to: 'ADMIN_OVERVIEW',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Legacy admin dashboard redirect to overview',
  },
  ADMIN_USERS: {
    from: '/admin/users',
    to: 'ADMIN_PEOPLE',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Legacy admin users redirect to people workspace',
  },
  ADMIN_CLASSES: {
    from: '/admin/classes',
    to: 'ADMIN_ACADEMICS',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Legacy admin classes redirect to academics workspace',
  },
  ADMIN_REPORTS: {
    from: '/admin/reports',
    to: 'ADMIN_HEALTH',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    description: 'Legacy admin reports redirect to health workspace',
  },
  ADMIN_MIGRATION: {
    from: '/admin/migration',
    to: 'ADMIN_SETTINGS',
    roleScope: 'admin',
    accessLevel: 'role-restricted',
    allowedRoles: ['super_admin'],
    featureId: FEATURE_IDS.adminPanel,
    defaultQuery: { tab: 'maintenance' },
    description: 'Legacy admin migration redirect to settings maintenance tab',
  },

  // Teacher (3)
  LOBBY: {
    from: '/lobby',
    to: 'TEACHER_MATERIALS',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.testCreation,
    description: 'Legacy teacher lobby redirect to materials workspace',
  },
  TEACHER_TEST_CREATE: {
    from: '/teacher/test/create',
    to: 'TEACHER_MATERIALS',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.testCreation,
    defaultState: { openCreateModal: true },
    description: 'Legacy teacher test creation redirect to materials modal',
  },
  TEACHER_GRADING_QUEUE: {
    from: '/teacher/grading/writing',
    to: 'TEACHER_GRADING',
    roleScope: 'teacher',
    accessLevel: 'role-restricted',
    allowedRoles: ['teacher', 'super_admin'],
    featureId: FEATURE_IDS.grading,
    defaultState: { tab: 'writing' },
    description: 'Legacy writing grading queue redirect to grading workspace writing tab',
  },

  // Student (3)
  STUDENT_ROOT: {
    from: '/student',
    to: 'STUDENT_DASHBOARD',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.studentDashboard,
    description: 'Legacy student root redirect to student dashboard',
  },
  STUDENT_SOLO_TEST: {
    from: '/student/solo-test/:materialId',
    to: 'STUDENT_PRACTICE',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.testTaking,
    description: 'Legacy solo test redirect to student practice runtime',
  },
  STUDENT_LEGACY_TEST_RESULTS: {
    from: '/student-test-results/:sessionCode',
    to: 'STUDENT_TEST_RESULTS',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.results,
    description: 'Legacy flat student test results redirect to nested results route',
  },
} as const satisfies Record<string, LegacyRedirectEntry>;

export type LegacyRedirectName = keyof typeof LEGACY_REDIRECTS;

/**
 * Project a `LegacyRedirectEntry` to the standard `RouteManifestEntry` shape
 * (`from` -> `path`) for unified security, ESLint, and feature ownership derivation.
 */
export function toLegacyManifestEntry(entry: LegacyRedirectEntry): RouteManifestEntry {
  return {
    path: entry.from,
    roleScope: entry.roleScope,
    accessLevel: entry.accessLevel,
    allowedRoles: entry.allowedRoles,
    featureId: entry.featureId,
    description: entry.description,
  };
}

/**
 * Mounted compatibility / alias routes that intentionally remain mounted
 * without adding duplicate canonical `ROUTES` constants.
 */
export const COMPAT_ROUTE_MANIFEST = {
  STUDENT_HOMEWORK_TEST: {
    path: '/student/homework/:homeworkId/test',
    roleScope: 'student',
    accessLevel: 'role-restricted',
    allowedRoles: ['student'],
    featureId: FEATURE_IDS.testTaking,
    requiresOwnership: true,
    ownershipField: 'homeworkId',
    description: 'Student homework test runtime',
  },
} as const satisfies Record<string, RouteManifestEntry>;

/**
 * Dev/test-only `/__smoke/*` routes mounted by `createPublicRoutes(true)`
 * that are intentionally not part of canonical `ROUTES`.
 */
export const NON_MANIFEST_SMOKE_ROUTES: readonly NonManifestSmokeRouteEntry[] = [
  { path: '/__smoke/book-editor', featureId: FEATURE_IDS.testCreation },
  { path: '/__smoke/book-assembly', featureId: FEATURE_IDS.bookAuthoring },
  { path: '/__smoke/book-assembly-mapping-revision', featureId: FEATURE_IDS.bookAuthoring },
  { path: '/__smoke/book-assembly-activity-revision', featureId: FEATURE_IDS.bookAuthoring },
  { path: '/__smoke/book-homework-preview', featureId: FEATURE_IDS.homework },
  { path: '/__smoke/book-assembly-successor', featureId: null },
  { path: '/__smoke/book-viewer', featureId: null },
  { path: '/__smoke/reading-v2-studio', featureId: null },
  { path: '/__smoke/reading-v2-vertical-loop', featureId: null },
] as const;

export const ALL_MANIFEST_ENTRIES: readonly RouteManifestEntry[] = [
  ...Object.values(ROUTE_MANIFEST),
  ...Object.values(COMPAT_ROUTE_MANIFEST),
  ...Object.values(LEGACY_REDIRECTS).map(toLegacyManifestEntry),
];

/**
 * Unique first path segments across all non-root, non-smoke routes.
 * Consumed by ESLint (`no-hardcoded-route-path`) so route detection stays
 * monotonically synchronized with the manifest.
 */
export const ROUTE_TOP_LEVEL_SEGMENTS: readonly string[] = Array.from(
  new Set(
    ALL_MANIFEST_ENTRIES
      .map((entry) => entry.path)
      .filter((routePath) => routePath !== '/' && !routePath.startsWith('/__smoke/'))
      .map((routePath) => routePath.split('/').filter(Boolean)[0])
      .filter((segment): segment is string => Boolean(segment) && !segment.startsWith(':')),
  ),
);

/**
 * Derive all manifest, compat, and registered smoke paths owned by a FeatureId.
 */
export function getManifestRoutesForFeature(featureId: FeatureId): string[] {
  const routes: string[] = [];
  for (const entry of ALL_MANIFEST_ENTRIES) {
    if (entry.featureId === featureId) {
      routes.push(entry.path);
    }
  }
  for (const smokeEntry of NON_MANIFEST_SMOKE_ROUTES) {
    if (smokeEntry.featureId === featureId) {
      routes.push(smokeEntry.path);
    }
  }
  return routes;
}
