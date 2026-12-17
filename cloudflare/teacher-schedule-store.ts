import { token } from './notification-firestore-auth.ts';
import {
  normalizeClassStatus,
  type ClassTerm,
  type ScheduleSummary,
} from '../src/types/class.types.ts';
import type { ScheduleTarget, TeacherScheduleEvent } from '../src/services/teacherSchedule.domain.ts';

export interface ScheduleEnv {
  FIREBASE_DB_URL: string;
  FIREBASE_PROJECT_ID: string;
  TEACHER_SCHEDULE_SERVICE_IDENTITY?: string;
  TEACHER_SCHEDULE_GOOGLE_SA_KEY?: string;
  LOCAL_EMULATOR_AUTH?: string;
  FIREBASE_FIRESTORE_EMULATOR_HOST?: string;
}

export type Audience = { target: ScheduleTarget; members: string[] };
export type Profile = {
  role: string;
  status?: string;
  deletionRequested?: boolean;
  displayName?: string;
  preferences?: { notifications?: { teacherAlerts?: boolean } };
};
export type Calendar = Record<string, TeacherScheduleEvent>;

export interface ClassroomStudentRecord {
  id?: string;
  uid?: string;
  name: string;
  email?: string;
  status?: 'pending_approval' | 'active' | 'removed';
  joinedAt?: number;
  lastActiveAt?: number;
  isOnline?: boolean;
}

export interface ClassroomRecord {
  id?: string;
  classCode?: string;
  name?: string;
  description?: string;
  createdBy?: string;
  status?: string;
  mode?: string;
  createdAt?: number;
  updatedAt?: number;
  expiresAt?: number;
  term?: ClassTerm;
  scheduleSummary?: ScheduleSummary;
  scheduleRevision?: number;
  pausedAtMs?: number | null;
  archivedAtMs?: number | null;
  reusedFromClassId?: string;
  students?: Record<string, ClassroomStudentRecord>;
  assignments?: Record<string, unknown>;
  settings?: {
    allowLateJoin?: boolean;
    requireEmail?: boolean;
    allowSelfStudy?: boolean;
    autoArchiveDays?: number;
    maxStudents?: number;
  };
  stats?: {
    totalStudents?: number;
    activeStudents?: number;
    totalAssignments?: number;
    completedAssignments?: number;
  };
  _reservedByOperationId?: string;
  _reservedAtMs?: number;
}

export interface ClassCourseLinkRecord {
  id: string;
  classId: string;
  courseId: string;
  originalCourseId: string;
  linkedAt?: number;
  expiresAt: number;
  isAutoEnroll?: boolean;
}

export interface ClassCourseEnrollmentRecord {
  id: string;
  studentId: string;
  courseId: string;
  sourceClassId?: string;
  enrollmentType?: string;
  status?: string;
  expiresAt?: number;
}

export interface RestoreFence {
  restoring: boolean;
  epoch: number;
}

export interface ClassRosterMember {
  id: string;
  name: string;
  joinedAt?: number;
}

export interface ClassRosterResult {
  classData: ClassroomRecord;
  members: ClassRosterMember[];
  memberIds: string[];
}

export interface StudentMemberships {
  classIds: string[];
  assignedTeacherIds: string[];
  savedGroups: Array<{ id: string; teacherId: string; label?: string }>;
}

export interface SubrequestBudget {
  readonly used: number;
  readonly limit: number;
  setLimit: (limit: number) => void;
  consume: (count?: number) => void;
  remaining: () => number;
}

export class BudgetExceededError extends Error {
  readonly code = 'BUDGET_EXCEEDED' as const;
  readonly used: number;
  readonly limit: number;

  constructor(used: number, limit: number) {
    super(`Subrequest budget exceeded (${used}/${limit}).`);
    this.name = 'BudgetExceededError';
    this.used = used;
    this.limit = limit;
  }
}

export const DEFAULT_SUBREQUEST_LIMIT = 35;

export const PROTECTED_FIREBASE_PROJECTS = new Set([
  'temp-a1437',
  'luyentap-pdf-qa-20261021',
]);

const LOOPBACK_HOST_PATTERN = /^(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$/u;

export const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(id);

export const active = (p?: Profile | null) =>
  Boolean(p && !p.deletionRequested && (p.status === undefined || p.status === 'active'));

export const isReservedStub = (cls: ClassroomRecord | null | undefined): boolean =>
  Boolean(cls && typeof cls._reservedByOperationId === 'string' && cls._reservedByOperationId.length > 0);

function isLoopbackHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:') return false;
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '::1' || parsed.hostname === '[::1]';
  } catch {
    return false;
  }
}

export function isLocalEmulatorMode(env: ScheduleEnv): boolean {
  return env.LOCAL_EMULATOR_AUTH === 'true' || Boolean(env.FIREBASE_FIRESTORE_EMULATOR_HOST);
}

export function assertEmulatorSafeConfig(env: ScheduleEnv): void {
  const projectId = typeof env.FIREBASE_PROJECT_ID === 'string' ? env.FIREBASE_PROJECT_ID.trim() : '';
  if (env.LOCAL_EMULATOR_AUTH !== 'true') {
    throw new Error('emulator_auth_disabled');
  }
  if (!projectId || PROTECTED_FIREBASE_PROJECTS.has(projectId)) {
    throw new Error(`emulator_protected_project:${projectId || 'missing'}`);
  }
  if (!isLoopbackHttpUrl(env.FIREBASE_DB_URL)) {
    throw new Error('emulator_non_loopback_rtdb');
  }
  const firestoreHost = typeof env.FIREBASE_FIRESTORE_EMULATOR_HOST === 'string'
    ? env.FIREBASE_FIRESTORE_EMULATOR_HOST.trim()
    : '';
  if (!firestoreHost || !LOOPBACK_HOST_PATTERN.test(firestoreHost)) {
    throw new Error('emulator_non_loopback_firestore');
  }
}

type Assignment = { teacherId: string; studentId: string; status: string };
type GroupDoc = {
  name: string;
  fields: {
    teacherId?: { stringValue: string };
    name?: { stringValue: string };
    studentIds?: { arrayValue?: { values?: { stringValue: string }[] } };
  };
};

function parseRestoreFlag(flag: unknown): boolean {
  if (flag === undefined || flag === null || flag === false) return false;
  if (typeof flag === 'object' && flag !== null && (flag as { active?: unknown }).active === false) {
    return false;
  }
  return true;
}

export function createFirebaseTeacherScheduleStore(
  env: ScheduleEnv,
  fetcher: typeof fetch = fetch,
  options: { subrequestLimit?: number } = {},
) {
  const emulatorMode = isLocalEmulatorMode(env);
  if (emulatorMode) {
    assertEmulatorSafeConfig(env);
  }

  const base = env.FIREBASE_DB_URL.replace(/\/$/u, '');
  let usedSubrequests = 0;
  let subrequestLimit = options.subrequestLimit ?? DEFAULT_SUBREQUEST_LIMIT;

  const budget: SubrequestBudget = {
    get used() {
      return usedSubrequests;
    },
    get limit() {
      return subrequestLimit;
    },
    setLimit(next: number) {
      subrequestLimit = next;
    },
    consume(count = 1) {
      if (usedSubrequests + count > subrequestLimit) {
        throw new BudgetExceededError(usedSubrequests + count, subrequestLimit);
      }
      usedSubrequests += count;
    },
    remaining() {
      return Math.max(0, subrequestLimit - usedSubrequests);
    },
  };

  const meteredFetch: typeof fetch = (input, init) => {
    budget.consume(1);
    return fetcher(input, init);
  };

  // Request-scoped caches (cleared automatically on writes)
  const profileCache = new Map<string, Promise<Profile | null>>();
  const classCache = new Map<string, Promise<ClassroomRecord | null>>();
  const teacherClassesCache = new Map<string, Promise<Record<string, ClassroomRecord>>>();
  const audienceCache = new Map<string, Promise<Audience[]>>();

  function clearMutableCaches(): void {
    classCache.clear();
    teacherClassesCache.clear();
    audienceCache.clear();
  }

  function buildRtdbUrl(path: string, query = ''): string {
    const cleanPath = path.replace(/^\/+/u, '');
    const suffix = cleanPath ? `/${cleanPath}.json` : '/.json';
    const url = new URL(base + suffix);
    if (query) {
      const incoming = new URLSearchParams(query.startsWith('?') ? query.slice(1) : query);
      for (const [k, v] of incoming.entries()) {
        url.searchParams.set(k, v);
      }
    }
    if (emulatorMode) {
      if (!url.searchParams.has('ns')) {
        url.searchParams.set('ns', env.FIREBASE_PROJECT_ID);
      }
      if (!url.searchParams.has('access_token')) {
        url.searchParams.set('access_token', 'owner');
      }
    }
    return url.toString();
  }

  function buildFirestoreRunQueryUrl(): string {
    if (emulatorMode) {
      return `http://${env.FIREBASE_FIRESTORE_EMULATOR_HOST}/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`;
    }
    return `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`;
  }

  const headers = async (): Promise<Record<string, string>> => {
    if (emulatorMode) {
      return { Authorization: 'Bearer owner' };
    }
    return {
      Authorization: 'Bearer ' + await token({
        FIREBASE_PROJECT_ID: env.FIREBASE_PROJECT_ID,
        FIREBASE_DB_URL: base,
        NOTIFICATION_COMMAND_SERVICE_IDENTITY: env.TEACHER_SCHEDULE_SERVICE_IDENTITY ?? '',
        NOTIFICATION_COMMAND_GOOGLE_SA_KEY: env.TEACHER_SCHEDULE_GOOGLE_SA_KEY ?? '',
      }, meteredFetch, null),
    };
  };

  async function get(path: string, query = '', versioned = false) {
    const authHeaders = await headers();
    const response = await meteredFetch(buildRtdbUrl(path, query), {
      headers: { ...authHeaders, ...(versioned ? { 'X-Firebase-ETag': 'true' } : {}) },
    });
    if (!response.ok) throw Error('schedule_read');
    return response;
  }

  async function read<T>(path: string, query = ''): Promise<T> {
    return (await get(path, query)).json() as Promise<T>;
  }

  async function readVersioned<T>(path: string): Promise<{ value: T; etag: string }> {
    const response = await get(path, '', true);
    const etag = response.headers.get('etag');
    if (!etag) throw Error('schedule_version');
    return { value: (await response.json()) as T, etag };
  }

  async function put(path: string, value: unknown, etag?: string): Promise<boolean> {
    const authHeaders = await headers();
    const response = await meteredFetch(buildRtdbUrl(path), {
      method: 'PUT',
      body: JSON.stringify(value),
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
        ...(etag ? { 'If-Match': etag } : {}),
      },
    });
    if (response.status === 412) return false;
    if (!response.ok) throw Error('schedule_write');
    clearMutableCaches();
    return true;
  }

  async function putIfAbsent(path: string, value: unknown): Promise<boolean> {
    return put(path, value, 'null_etag');
  }

  async function deletePath(path: string): Promise<boolean> {
    return put(path, null);
  }

  async function patch(rootUpdates: Record<string, unknown>): Promise<boolean> {
    if (Object.keys(rootUpdates).length === 0) return true;
    const authHeaders = await headers();
    const response = await meteredFetch(buildRtdbUrl(''), {
      method: 'PATCH',
      body: JSON.stringify(rootUpdates),
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
    });
    if (!response.ok) throw Error('schedule_write');
    clearMutableCaches();
    return true;
  }

  function profile(uid: string): Promise<Profile | null> {
    const cached = profileCache.get(uid);
    if (cached) return cached;
    const pending = read<Profile | null>('users/' + uid);
    profileCache.set(uid, pending);
    return pending;
  }

  function readClass(classId: string): Promise<ClassroomRecord | null> {
    const cached = classCache.get(classId);
    if (cached) return cached;
    const pending = read<ClassroomRecord | null>('classes/' + classId);
    classCache.set(classId, pending);
    return pending;
  }

  function readClassesByTeacher(uid: string): Promise<Record<string, ClassroomRecord>> {
    const cached = teacherClassesCache.get(uid);
    if (cached) return cached;
    const query = '?' + new URLSearchParams({ orderBy: JSON.stringify('createdBy'), equalTo: JSON.stringify(uid) });
    const pending = read<Record<string, ClassroomRecord> | null>('classes', query).then((raw) => {
      const map: Record<string, ClassroomRecord> = {};
      for (const [id, cls] of Object.entries(raw ?? {})) {
        if (!cls || typeof cls !== 'object') continue;
        map[id] = cls;
        if (!classCache.has(id)) {
          classCache.set(id, Promise.resolve(cls));
        }
      }
      return map;
    });
    teacherClassesCache.set(uid, pending);
    return pending;
  }

  async function readRestoreFence(): Promise<RestoreFence> {
    const flags = await read<{ restore_in_progress?: unknown; restore_epoch?: unknown } | null>('system_flags');
    const restoring = parseRestoreFlag(flags?.restore_in_progress);
    const rawEpoch = flags?.restore_epoch;
    const epoch = typeof rawEpoch === 'number' && Number.isFinite(rawEpoch) ? rawEpoch : 0;
    return { restoring, epoch };
  }

  async function classRoster(classId: string): Promise<ClassRosterResult | null> {
    const cls = await readClass(classId);
    if (!cls || isReservedStub(cls)) return null;
    const normalizedStatus = normalizeClassStatus(cls.status, Boolean(cls.term));
    if (!['active', 'completed', 'paused'].includes(normalizedStatus)) {
      return null;
    }
    const membersById = new Map<string, ClassRosterMember>();
    for (const [key, row] of Object.entries(cls.students ?? {})) {
      if (!row || typeof row !== 'object') continue;
      if (row.status !== undefined && row.status !== 'active') continue;
      const sid = row.uid || row.id || key;
      if (!validId(sid) || membersById.has(sid)) continue;
      membersById.set(sid, {
        id: sid,
        name: typeof row.name === 'string' && row.name.trim() ? row.name.trim() : sid,
        ...(typeof row.joinedAt === 'number' && Number.isFinite(row.joinedAt) ? { joinedAt: row.joinedAt } : {}),
      });
    }
    const members = [...membersById.values()];
    return {
      classData: cls,
      members,
      memberIds: members.map((m) => m.id),
    };
  }

  async function readClassCourseLinks(classId: string): Promise<ClassCourseLinkRecord[]> {
    const query = '?' + new URLSearchParams({ orderBy: JSON.stringify('classId'), equalTo: JSON.stringify(classId) });
    const raw = await read<Record<string, Partial<ClassCourseLinkRecord>> | null>('class_course_links', query);
    const links: ClassCourseLinkRecord[] = [];
    for (const [key, item] of Object.entries(raw ?? {})) {
      if (!item || typeof item !== 'object' || item.classId !== classId) continue;
      if (typeof item.courseId !== 'string' || !item.courseId) continue;
      links.push({
        id: typeof item.id === 'string' && item.id ? item.id : key,
        classId,
        courseId: item.courseId,
        originalCourseId: typeof item.originalCourseId === 'string' ? item.originalCourseId : '',
        ...(typeof item.linkedAt === 'number' ? { linkedAt: item.linkedAt } : {}),
        expiresAt: typeof item.expiresAt === 'number' && Number.isFinite(item.expiresAt) ? item.expiresAt : 0,
        ...(typeof item.isAutoEnroll === 'boolean' ? { isAutoEnroll: item.isAutoEnroll } : {}),
      });
    }
    return links;
  }

  async function readClassCourseEnrollments(
    classId: string,
    courseIds?: string[],
  ): Promise<ClassCourseEnrollmentRecord[]> {
    const targetCourseIds = courseIds
      ? [...new Set(courseIds.filter(Boolean))]
      : [...new Set((await readClassCourseLinks(classId)).map((l) => l.courseId).filter(Boolean))];
    if (targetCourseIds.length === 0) return [];

    const chunks = await Promise.all(
      targetCourseIds.map(async (courseId) => {
        const query = '?' + new URLSearchParams({ orderBy: JSON.stringify('courseId'), equalTo: JSON.stringify(courseId) });
        const raw = await read<Record<string, Partial<ClassCourseEnrollmentRecord>> | null>('course_enrollments', query);
        const rows: ClassCourseEnrollmentRecord[] = [];
        for (const [key, item] of Object.entries(raw ?? {})) {
          if (!item || typeof item !== 'object') continue;
          if (item.sourceClassId !== classId || item.courseId !== courseId) continue;
          rows.push({
            id: typeof item.id === 'string' && item.id ? item.id : key,
            studentId: typeof item.studentId === 'string' ? item.studentId : '',
            courseId,
            sourceClassId: item.sourceClassId,
            ...(typeof item.enrollmentType === 'string' ? { enrollmentType: item.enrollmentType } : {}),
            ...(typeof item.status === 'string' ? { status: item.status } : {}),
            ...(typeof item.expiresAt === 'number' ? { expiresAt: item.expiresAt } : {}),
          });
        }
        return rows;
      }),
    );
    return chunks.flat();
  }

  async function studentMemberships(studentUid: string): Promise<StudentMemberships> {
    const assignmentQuery = '?' + new URLSearchParams({
      orderBy: JSON.stringify('studentId'),
      equalTo: JSON.stringify(studentUid),
    });
    const authHeaders = await headers();
    const [studentClasses, assignments, groupResponse] = await Promise.all([
      read<Record<string, { status?: string; joinedAt?: number } | boolean> | null>('student_classes/' + studentUid),
      read<Record<string, Assignment> | null>('student_teacher_assignments', assignmentQuery),
      meteredFetch(buildFirestoreRunQueryUrl(), {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'student_groups' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'studentIds' },
                op: 'ARRAY_CONTAINS',
                value: { stringValue: studentUid },
              },
            },
          },
        }),
      }),
    ]);
    if (!groupResponse.ok) throw Error('schedule_groups');

    const classIds: string[] = [];
    for (const [classId, row] of Object.entries(studentClasses ?? {})) {
      if (!validId(classId)) continue;
      if (row === true) {
        classIds.push(classId);
      } else if (row && typeof row === 'object' && (row.status === undefined || row.status === 'active')) {
        classIds.push(classId);
      }
    }

    const assignedTeacherIds = new Set<string>();
    for (const row of Object.values(assignments ?? {})) {
      if (row && row.studentId === studentUid && row.status === 'active' && validId(row.teacherId)) {
        assignedTeacherIds.add(row.teacherId);
      }
    }

    const savedGroups: Array<{ id: string; teacherId: string; label?: string }> = [];
    for (const { document } of (await groupResponse.json()) as { document?: GroupDoc }[]) {
      const teacherId = document?.fields.teacherId?.stringValue;
      const id = document?.name.split('/').pop();
      if (!validId(teacherId) || !validId(id)) continue;
      savedGroups.push({
        id,
        teacherId,
        ...(document?.fields.name?.stringValue ? { label: document.fields.name.stringValue } : {}),
      });
    }

    return {
      classIds,
      assignedTeacherIds: [...assignedTeacherIds],
      savedGroups,
    };
  }

  function audiences(uid: string, names = false): Promise<Audience[]> {
    const cacheKey = `${uid}:${names ? '1' : '0'}`;
    const cached = audienceCache.get(cacheKey);
    if (cached) return cached;

    const pending = (async () => {
      const query = (field: string) =>
        '?' + new URLSearchParams({ orderBy: JSON.stringify(field), equalTo: JSON.stringify(uid) });
      const authHeaders = await headers();
      const [classes, assignments, response] = await Promise.all([
        readClassesByTeacher(uid),
        read<Record<string, Assignment> | null>('student_teacher_assignments', query('teacherId')),
        meteredFetch(buildFirestoreRunQueryUrl(), {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'student_groups' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'teacherId' },
                  op: 'EQUAL',
                  value: { stringValue: uid },
                },
              },
            },
          }),
        }),
      ]);
      if (!response.ok) throw Error('schedule_groups');

      const result: Audience[] = [];
      const students = new Map<string, string>();
      for (const [id, cls] of Object.entries(classes ?? {})) {
        if (isReservedStub(cls)) continue;
        if (cls.createdBy !== uid || cls.status !== 'active') continue;
        const members = new Set<string>();
        for (const [key, row] of Object.entries(cls.students ?? {})) {
          if (!row || typeof row !== 'object') continue;
          const sid = row.uid || key;
          if (!validId(sid) || (row.status !== undefined && row.status !== 'active')) continue;
          members.add(sid);
          students.set(sid, row.name);
        }
        result.push({ target: { kind: 'class', id, label: cls.name || id }, members: [...members] });
      }
      for (const row of Object.values(assignments ?? {})) {
        if (!row || row.teacherId !== uid || row.status !== 'active' || !validId(row.studentId) || students.has(row.studentId)) {
          continue;
        }
        const student = names ? await profile(row.studentId) : null;
        if (names && (!active(student) || student?.role !== 'student')) continue;
        students.set(row.studentId, student?.displayName || 'Student');
      }
      for (const { document } of (await response.json()) as { document?: GroupDoc }[]) {
        if (document?.fields.teacherId?.stringValue !== uid) continue;
        const id = document.name.split('/').pop();
        if (!validId(id)) continue;
        const members = (document.fields.studentIds?.arrayValue?.values ?? [])
          .map((v) => v.stringValue)
          .filter((sid) => students.has(sid));
        result.push({
          target: { kind: 'saved_group', id, label: document.fields.name?.stringValue },
          members: [...new Set(members)],
        });
      }
      for (const [id, label] of students) {
        result.push({ target: { kind: 'student', id, label }, members: [id] });
      }
      return result;
    })();

    audienceCache.set(cacheKey, pending);
    return pending;
  }

  return {
    budget,
    setSubrequestLimit: (limit: number) => budget.setLimit(limit),
    profile,
    audiences,
    read,
    readVersioned,
    put,
    putIfAbsent,
    deletePath,
    patch,
    readRestoreFence,
    readClass,
    readClassesByTeacher,
    classRoster,
    readClassCourseLinks,
    readClassCourseEnrollments,
    studentMemberships,
    async snapshot(uid: string) {
      const response = await get('teacher_schedules/events/' + uid, '', true);
      const etag = response.headers.get('etag');
      if (!etag) throw Error('schedule_version');
      return { events: ((await response.json()) as Calendar | null) ?? {}, etag };
    },
    async all() {
      return (await read<Record<string, Calendar> | null>('teacher_schedules/events')) ?? {};
    },
  };
}

export type ScheduleStore = ReturnType<typeof createFirebaseTeacherScheduleStore>;
