/**
 * Canonical Feature Identifiers
 *
 * Pure zero-DOM leaf module loadable natively by Vite, tsc, Cloudflare Workers,
 * ESLint, and Node 24 without pulling in feature metadata or runtime helpers.
 */

export const FEATURE_IDS = {
  authentication: 'authentication',
  aiOperations: 'aiOperations',
  feedback: 'feedback',
  notifications: 'notifications',
  profile: 'profile',
  adminPanel: 'adminPanel',
  antiCheat: 'antiCheat',
  classes: 'classes',
  courses: 'courses',
  liveSessions: 'liveSessions',
  sessions: 'sessions',
  grading: 'grading',
  homework: 'homework',
  materials: 'materials',
  readingV2Studio: 'readingV2Studio',
  listeningV2Studio: 'listeningV2Studio',
  bookAuthoring: 'bookAuthoring',
  results: 'results',
  academicRecords: 'academicRecords',
  studentAgenda: 'studentAgenda',
  studentDashboard: 'studentDashboard',
  studentSettings: 'studentSettings',
  teacherStudents: 'teacherStudents',
  teacherHome: 'teacherHome',
  teacherSearch: 'teacherSearch',
  teacherSchedule: 'teacherSchedule',
  testTaking: 'testTaking',
  testCreation: 'testCreation',
} as const;

export type FeatureId = (typeof FEATURE_IDS)[keyof typeof FEATURE_IDS];
