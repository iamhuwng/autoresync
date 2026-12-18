import { ROUTES, type RouteName } from '../constants/routes.ts';
import { FEATURE_IDS, type FeatureId } from './featureRegistry.ts';

export type AdminWorkspaceId = 'overview' | 'people' | 'academics' | 'materials' | 'sessions' | 'health' | 'backup' | 'settings';
export type AdminBadgeKey = 'operations' | 'people' | 'materials' | 'sessions';

export interface AdminNavItem {
  id: AdminWorkspaceId;
  label: string;
  routeName: RouteName;
  path: string;
  aliases: string[];
  badgeKey?: AdminBadgeKey;
}

export interface AdminNavGroup { id: string; label: string; items: AdminNavItem[]; }

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  { id: 'command', label: 'Command', items: [{ id: 'overview', label: 'Operations', routeName: 'ADMIN_OVERVIEW', path: ROUTES.ADMIN_OVERVIEW, aliases: ['/admin/dashboard'], badgeKey: 'operations' }] },
  { id: 'people-teaching', label: 'People & Teaching', items: [
    { id: 'people', label: 'People & Access', routeName: 'ADMIN_PEOPLE', path: ROUTES.ADMIN_PEOPLE, aliases: ['/admin/users'], badgeKey: 'people' },
    { id: 'academics', label: 'Classes & Courses', routeName: 'ADMIN_ACADEMICS', path: ROUTES.ADMIN_ACADEMICS, aliases: ['/admin/classes', '/admin/courses'] },
  ] },
  { id: 'content-delivery', label: 'Content & Delivery', items: [
    { id: 'materials', label: 'Materials & Reviews', routeName: 'ADMIN_MATERIALS', path: ROUTES.ADMIN_MATERIALS, aliases: [], badgeKey: 'materials' },
    { id: 'sessions', label: 'Live Sessions', routeName: 'ADMIN_SESSIONS', path: ROUTES.ADMIN_SESSIONS, aliases: [], badgeKey: 'sessions' },
  ] },
  { id: 'system-reliability', label: 'System & Reliability', items: [
    { id: 'health', label: 'Health & Audit', routeName: 'ADMIN_HEALTH', path: ROUTES.ADMIN_HEALTH, aliases: ['/admin/reports'] },
    { id: 'backup', label: 'Backup & Recovery', routeName: 'ADMIN_BACKUP', path: ROUTES.ADMIN_BACKUP, aliases: [] },
    { id: 'settings', label: 'Platform Config', routeName: 'ADMIN_SETTINGS', path: ROUTES.ADMIN_SETTINGS, aliases: ['/admin/migration'] },
  ] },
];

export function resolveAdminWorkspaceFromPath(pathname: string): AdminWorkspaceId {
  const path = String(pathname || '').split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/';
  for (const group of ADMIN_NAV_GROUPS) for (const item of group.items) {
    if (item.path === path || item.aliases.includes(path)) return item.id;
  }
  return 'overview';
}

export type AdminGovernancePosture = 'managed' | 'monitored' | 'teacher-owned' | 'student-owned' | 'cli-only' | 'retired';
export interface AdminDomainGovernanceEntry { posture: AdminGovernancePosture; workspace?: AdminWorkspaceId; backupCovered: boolean; summary: string; }

const managed = (workspace: AdminWorkspaceId, summary: string): AdminDomainGovernanceEntry => ({ posture: 'managed', workspace, backupCovered: true, summary });
const monitored = (workspace: AdminWorkspaceId, summary: string): AdminDomainGovernanceEntry => ({ posture: 'monitored', workspace, backupCovered: true, summary });

export const ADMIN_DOMAIN_CAPABILITY_REGISTRY: Record<FeatureId, AdminDomainGovernanceEntry> = {
  authentication: { posture: 'managed', backupCovered: false, summary: 'Authentication and access policy' },
  aiOperations: managed('settings', 'AI operations and provider controls'),
  feedback: { posture: 'teacher-owned', backupCovered: false, summary: 'Teacher feedback workflows' },
  notifications: monitored('health', 'Notification delivery monitoring'),
  profile: { posture: 'student-owned', backupCovered: false, summary: 'User profile preferences' },
  adminPanel: managed('overview', 'Super admin operational console'),
  antiCheat: monitored('health', 'Integrity and anti-cheat signals'),
  classes: managed('academics', 'Class administration'),
  courses: managed('academics', 'Course administration'),
  liveSessions: {
    posture: 'retired',
    workspace: 'sessions',
    backupCovered: true,
    summary: 'Retired live session runtime (historical records retained)',
  },
  sessions: {
    posture: 'retired',
    workspace: 'sessions',
    backupCovered: true,
    summary: 'Historical live session archive and cleanup (new live sessions paused)',
  },
  grading: { posture: 'teacher-owned', backupCovered: true, summary: 'Teacher grading workflows' },
  homework: { posture: 'teacher-owned', backupCovered: true, summary: 'Homework assignment workflows' },
  materials: managed('materials', 'Material catalog and reviews'),
  readingV2Studio: { posture: 'teacher-owned', backupCovered: true, summary: 'Reading authoring studio' },
  listeningV2Studio: { posture: 'teacher-owned', backupCovered: true, summary: 'Listening authoring studio' },
  bookAuthoring: managed('materials', 'Book authoring and publication'),
  results: monitored('health', 'Result visibility and reporting'),
  academicRecords: monitored('academics', 'Academic record visibility'),
  studentAgenda: { posture: 'student-owned', backupCovered: true, summary: 'Student agenda' },
  studentDashboard: { posture: 'student-owned', backupCovered: false, summary: 'Student dashboard experience' },
  studentSettings: { posture: 'student-owned', backupCovered: false, summary: 'Student settings' },
  teacherStudents: { posture: 'teacher-owned', backupCovered: true, summary: 'Teacher student roster' },
  teacherHome: { posture: 'teacher-owned', backupCovered: false, summary: 'Teacher home workspace' },
  teacherSearch: { posture: 'teacher-owned', backupCovered: false, summary: 'Teacher search' },
  teacherSchedule: { posture: 'teacher-owned', backupCovered: true, summary: 'Teacher scheduling' },
  testTaking: { posture: 'student-owned', backupCovered: true, summary: 'Test taking runtime' },
  testCreation: { posture: 'teacher-owned', backupCovered: true, summary: 'Test creation workflows' },
};

export type { FeatureId };
