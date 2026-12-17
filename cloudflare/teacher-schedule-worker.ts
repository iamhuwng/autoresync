import {
  getEffectiveClassStatus,
  isTermAwareActiveOrCompleted,
  normalizeClassStatus,
  type ClassScheduleSlot,
  type ClassStatus,
  type ClassTerm,
  type ScheduleSummary,
} from '../src/types/class.types.ts';
import type {
  AttendanceStatus,
  ClassAttendance,
  LessonNote,
  OperationPhase,
  ScheduleExceptionAction,
} from '../src/types/classAttendance.types.ts';
import {
  addVietnamDays,
  buildScheduleOccurrences,
  canonicalJsonStringify,
  diffVietnamDays,
  findTeacherOverlap,
  intervalsOverlap,
  isValidVietnamDateKey,
  SCHEDULE_RECURRENCE_SCOPES,
  vietnamDateKeyFromMs,
  type ScheduleRecurrence,
  type ScheduleTarget,
  type TeacherScheduleEvent,
  type TeacherScheduleOccurrence,
} from '../src/services/teacherSchedule.domain.ts';
import {
  buildClassScheduleEvents,
  buildClassScheduleSummary,
  extractActiveSlotsFromClassEvents,
  planClassTermExtension,
  planClassTimetableUpdate,
  planLifecyclePauseRestoreOffExceptions,
  validateClassTermAndSlots,
  validateExceptionOperation,
  type ClassTermPresetInput,
  type PairedMakeupInput,
} from '../src/services/classSchedule.domain.ts';
import {
  buildClassAttendanceLedger,
  buildStudentMyAttendance,
  filterRosterJoinedBeforeSession,
  stripHistorySentinel,
  validateAttendanceWrite,
  type AttendanceRecordDraftInput,
} from '../src/services/classAttendance.domain.ts';
import { buildCanonicalNotification, SAFE_ID_PATTERN } from '../src/services/notificationTemplates.ts';
import { buildRoute } from '../src/constants/routes.ts';
import { createFirebaseVerifier } from './src/upload-worker/firebase-verification.js';
import {
  active,
  BudgetExceededError,
  createFirebaseTeacherScheduleStore,
  isReservedStub,
  validId,
  type Audience,
  type Calendar,
  type ClassCourseEnrollmentRecord,
  type ClassCourseLinkRecord,
  type ClassroomRecord,
  type RestoreFence,
  type ScheduleEnv,
  type ScheduleStore,
} from './teacher-schedule-store.ts';

export interface TeacherScheduleWorkerEnv extends ScheduleEnv {
  SCHEDULE_STORE?: ScheduleStore;
  verifyTeacherToken?: (token: string) => Promise<{ uid: string } | null>;
  generateClassCode?: () => string;
}

export interface ScheduleOperationMigrationPlan {
  classId: string;
  expectedScheduleRevision: number;
  nextEventIds: string[];
  copiedAttendanceKeys: string[];
  copiedReminderKeys: string[];
  finalizePatch: Record<string, unknown>;
  response: Record<string, unknown>;
}

export interface ScheduleOperationReceipt {
  operationId: string;
  ownerUid: string;
  kind: string;
  payloadHash: string;
  phase: OperationPhase;
  classId?: string;
  classCode?: string;
  eventIds?: string[];
  expectedScheduleRevision?: number;
  migrationPlan?: ScheduleOperationMigrationPlan;
  response?: Record<string, unknown>;
  responseStatus?: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface NotifyManyResult {
  notifiedCount: number;
  skippedCount: number;
  deferredCount: number;
}

export interface StudentConflictItem {
  studentIds: string[];
  classOccurrenceId: string;
  otherOccurrenceId: string;
  otherTeacherId: string;
  otherTeacherName: string;
  otherTitle: string;
  localDate: string;
  startAtMs: number;
  endAtMs: number;
}

const verifier = createFirebaseVerifier();

const STANDARD_SUBREQUEST_LIMIT = 35;
const COMPACT_SUBREQUEST_LIMIT = 20;
const RESERVED_STUB_TTL_MS = 5 * 60 * 1000;
const MIGRATING_RECEIPT_TTL_MS = 2 * 60 * 1000;
const HISTORY_RETENTION_DAYS = 365;
const MAX_CLASS_CODE_RETRIES = 10;
const CLASS_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CLASS_CODE_PATTERN = /^[A-Za-z0-9_-]{4,32}$/u;

const json = (data: unknown, status = 200) => Response.json(data, { status });
const error = (status: number, code: string, message: string, extra?: Record<string, unknown>) =>
  json({ code, message, ...(extra ?? {}) }, status);
const invalid = (message = 'Check the title, dates, repeat rule and time.') =>
  error(400, 'INVALID_EVENT', message);
const stale = () => error(409, 'STALE_EVENT', 'The schedule changed. Refresh and try again.');
const staleOperation = (message = 'The class schedule changed. Refresh and try again.') =>
  error(409, 'STALE_OPERATION', message);
const denied = (message = 'This schedule or audience is unavailable.') =>
  error(403, 'FORBIDDEN', message);
const restoringError = () =>
  error(503, 'RESTORING', 'Schedule changes are temporarily paused during maintenance.');

const validDate = (s: string) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(s) && isValidVietnamDateKey(s);
const sameTarget = (a: ScheduleTarget, b: ScheduleTarget) =>
  a.kind !== 'private' && b.kind === a.kind && a.id === b.id;
const overlaps = (a: TeacherScheduleOccurrence, b: TeacherScheduleOccurrence) =>
  intervalsOverlap(a.startAtMs, a.endAtMs, b.startAtMs, b.endAtMs);
const membersOf = (rows: Audience[], target: ScheduleTarget) =>
  rows.find((r) => sameTarget(r.target, target))?.members ?? [];

const historyPath = (id: string) => 'teacher_schedules/history/' + id;
const leadsPath = (uid: string) => 'teacher_schedules/reminders/' + uid;
const operationPath = (ownerUid: string, operationId: string) =>
  `teacher_schedules/operations/${ownerUid}/${operationId}`;
const lessonNotesClassPath = (classId: string) => `teacher_schedules/lesson_notes/${classId}`;

type Leads = Record<string, number | false>;

function lead(leads: Leads | null | undefined, id: string): number | null {
  const value = leads?.[id];
  return value === false ? null : value ?? 15;
}

function defaultGenerateClassCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += CLASS_CODE_ALPHABET.charAt(bytes[i] % CLASS_CODE_ALPHABET.length);
  }
  return code;
}

async function computePayloadHash(value: unknown): Promise<string> {
  const encoded = new TextEncoder().encode(canonicalJsonStringify(value));
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function setStoreBudgetLimit(db: ScheduleStore, limit: number): void {
  const effectiveLimit = db.budget ? Math.min(db.budget.limit, limit) : limit;
  if (typeof db.setSubrequestLimit === 'function') {
    db.setSubrequestLimit(effectiveLimit);
  } else if (db.budget && typeof db.budget.setLimit === 'function') {
    db.budget.setLimit(effectiveLimit);
  }
}

function remainingBudget(db: ScheduleStore): number {
  if (db.budget && typeof db.budget.remaining === 'function') {
    return db.budget.remaining();
  }
  return 100;
}

function ensureBudgetBeforeWrite(db: ScheduleStore, needed: number): void {
  if (db.budget && db.budget.remaining() < needed) {
    throw new BudgetExceededError(db.budget.used + needed, db.budget.limit);
  }
}

async function patchRoot(db: ScheduleStore, updates: Record<string, unknown>): Promise<boolean> {
  const entries = Object.entries(updates);
  if (entries.length === 0) return true;
  if (typeof db.patch === 'function') {
    return db.patch(updates);
  }
  for (const [path, value] of entries) {
    if (path.startsWith('notifications/')) {
      await db.put(path, value, 'null_etag');
    } else {
      await db.put(path, value);
    }
  }
  return true;
}

async function putIfAbsent(db: ScheduleStore, path: string, value: unknown): Promise<boolean> {
  if (typeof db.putIfAbsent === 'function') {
    return db.putIfAbsent(path, value);
  }
  return db.put(path, value, 'null_etag');
}

async function deletePath(db: ScheduleStore, path: string): Promise<boolean> {
  if (typeof db.deletePath === 'function') {
    return db.deletePath(path);
  }
  return db.put(path, null);
}

async function readRestoreFence(db: ScheduleStore): Promise<RestoreFence> {
  if (typeof db.readRestoreFence === 'function') {
    return db.readRestoreFence();
  }
  const flag = await db.read<{ active?: boolean } | boolean | null>('system_flags/restore_in_progress');
  const restoring = !(
    flag === null
    || flag === undefined
    || flag === false
    || (typeof flag === 'object' && flag.active === false)
  );
  const rawEpoch = await db.read<unknown>('system_flags/restore_epoch').catch(() => 0);
  const epoch = typeof rawEpoch === 'number' && Number.isFinite(rawEpoch) ? rawEpoch : 0;
  return { restoring, epoch };
}

async function readClass(db: ScheduleStore, classId: string): Promise<ClassroomRecord | null> {
  if (typeof db.readClass === 'function') {
    return db.readClass(classId);
  }
  return db.read<ClassroomRecord | null>('classes/' + classId);
}

async function readClassesByTeacher(
  db: ScheduleStore,
  uid: string,
): Promise<Record<string, ClassroomRecord> | null> {
  if (typeof db.readClassesByTeacher === 'function') {
    return db.readClassesByTeacher(uid);
  }
  return null;
}

async function readClassCourseLinks(
  db: ScheduleStore,
  classId: string,
): Promise<ClassCourseLinkRecord[]> {
  if (typeof db.readClassCourseLinks === 'function') {
    return db.readClassCourseLinks(classId);
  }
  return [];
}

async function readClassCourseEnrollments(
  db: ScheduleStore,
  classId: string,
  courseIds?: string[],
): Promise<ClassCourseEnrollmentRecord[]> {
  if (typeof db.readClassCourseEnrollments === 'function') {
    return db.readClassCourseEnrollments(classId, courseIds);
  }
  return [];
}

function getActiveClassStudentIds(cls: ClassroomRecord | null | undefined): string[] {
  if (!cls || isReservedStub(cls)) return [];
  const ids = new Set<string>();
  for (const [key, row] of Object.entries(cls.students ?? {})) {
    if (!row || typeof row !== 'object') continue;
    if (row.status !== undefined && row.status !== 'active') continue;
    const sid = row.uid || row.id || key;
    if (validId(sid)) ids.add(sid);
  }
  return [...ids];
}

function getAllClassStudentIdsForCleanup(cls: ClassroomRecord | null | undefined): string[] {
  if (!cls) return [];
  const ids = new Set<string>();
  for (const [key, row] of Object.entries(cls.students ?? {})) {
    if (validId(key)) ids.add(key);
    if (row && typeof row === 'object') {
      if (validId(row.uid)) ids.add(row.uid);
      if (validId(row.id)) ids.add(row.id);
    }
  }
  return [...ids];
}

function isActiveEnrolledStudent(cls: ClassroomRecord, studentUid: string): boolean {
  const direct = cls.students?.[studentUid];
  if (direct && typeof direct === 'object') {
    return direct.status === undefined || direct.status === 'active';
  }
  for (const row of Object.values(cls.students ?? {})) {
    if (!row || typeof row !== 'object') continue;
    if ((row.uid === studentUid || row.id === studentUid) && (row.status === undefined || row.status === 'active')) {
      return true;
    }
  }
  return false;
}

function recurrence(rule: ScheduleRecurrence | undefined, date: string): ScheduleRecurrence | null {
  if (rule === undefined || rule?.frequency === 'none') return { frequency: 'none' };
  if (!rule || !['weekly', 'daily', 'weekdays'].includes(rule.frequency)) return null;
  const { frequency, weekdays, maxOccurrences, endDate } = rule;
  const result: ScheduleRecurrence = { frequency };
  if (frequency === 'weekdays') {
    if (
      !Array.isArray(weekdays)
      || !weekdays.length
      || weekdays.length > 7
      || weekdays.some((n) => !Number.isInteger(n) || n < 0 || n > 6)
    ) {
      return null;
    }
    result.weekdays = weekdays;
  }
  if (maxOccurrences !== undefined && Number.isInteger(maxOccurrences) && maxOccurrences >= 2 && maxOccurrences <= 180 && !endDate) {
    result.maxOccurrences = maxOccurrences;
  } else if (endDate && validDate(endDate) && endDate >= date && !maxOccurrences) {
    result.endDate = endDate;
  } else {
    return null;
  }
  return result;
}

async function* assigned(db: ScheduleStore, now: number, exclude?: string) {
  for (const [uid, calendar] of Object.entries(await db.all())) {
    if (uid === exclude || !validId(uid)) continue;
    const events = Object.values(calendar ?? {}).filter((e) => e && e.teacherId === uid && e.target.kind !== 'private');
    if (!events.length) continue;
    const teacher = await db.profile(uid);
    const rows = active(teacher) && ['teacher', 'super_admin'].includes(teacher!.role) ? await db.audiences(uid) : [];
    for (const item of buildScheduleOccurrences(events, now)) {
      if (item.canceled) continue;
      yield { item: { ...item, teacherName: teacher?.displayName || 'Teacher' }, members: membersOf(rows, item.target) };
    }
  }
}

async function projection(db: ScheduleStore, uid: string, now: number): Promise<TeacherScheduleOccurrence[]> {
  // Fast student-centric O(1) path when store supports studentMemberships
  if (typeof db.studentMemberships === 'function') {
    const [memberships, history, leads] = await Promise.all([
      db.studentMemberships(uid),
      db.read<Record<string, unknown> | null>('teacher_schedules/history'),
      db.read<Leads | null>(leadsPath(uid)),
    ]);

    const activeClassIds = new Set<string>();
    const teacherIds = new Set<string>(memberships.assignedTeacherIds);
    const teacherStudentAccess = new Set<string>(memberships.assignedTeacherIds);
    const savedGroupKeys = new Set<string>();

    for (const group of memberships.savedGroups) {
      teacherIds.add(group.teacherId);
      savedGroupKeys.add(`${group.teacherId}:${group.id}`);
    }

    const classRecords = await Promise.all(
      memberships.classIds.map(async (classId) => ({ classId, cls: await readClass(db, classId) })),
    );
    for (const { classId, cls } of classRecords) {
      if (!cls || isReservedStub(cls)) continue;
      if (validId(cls.createdBy)) {
        teacherIds.add(cls.createdBy);
      }
      if (!isActiveEnrolledStudent(cls, uid)) continue;
      const effectiveStatus = getEffectiveClassStatus(cls, now);
      if (effectiveStatus === 'active') {
        activeClassIds.add(classId);
        if (validId(cls.createdBy)) {
          teacherStudentAccess.add(cls.createdBy);
        }
      }
    }

    const teacherCalendars = new Map<string, Calendar>();
    const teacherProfiles = new Map<string, { displayName?: string; allowed: boolean }>();

    await Promise.all(
      [...teacherIds].map(async (teacherUid) => {
        const [profile, calendar] = await Promise.all([
          db.profile(teacherUid),
          db.read<Calendar | null>('teacher_schedules/events/' + teacherUid),
        ]);
        const allowed = Boolean(active(profile) && ['teacher', 'super_admin'].includes(profile!.role));
        teacherProfiles.set(teacherUid, { displayName: profile?.displayName, allowed });
        if (calendar) teacherCalendars.set(teacherUid, calendar);
      }),
    );

    // Determine if student has past history entries belonging to an unloaded (former) teacher
    const studentHistoryOccIds = new Set<string>();
    for (const [occId, rawIds] of Object.entries(history ?? {})) {
      if (stripHistorySentinel(rawIds).includes(uid)) {
        studentHistoryOccIds.add(occId);
      }
    }

    const seenEventIds = new Set<string>();
    for (const calendar of teacherCalendars.values()) {
      for (const eventId of Object.keys(calendar)) {
        seenEventIds.add(eventId);
      }
    }

    let needsFormerTeacherScan = false;
    for (const occId of studentHistoryOccIds) {
      const splitIndex = occId.lastIndexOf('__');
      const eventId = splitIndex > 0 ? occId.slice(0, splitIndex) : '';
      if (eventId && !seenEventIds.has(eventId)) {
        needsFormerTeacherScan = true;
        break;
      }
    }

    if (needsFormerTeacherScan) {
      const allCalendars = await db.all();
      for (const [tUid, calendar] of Object.entries(allCalendars)) {
        if (!validId(tUid) || teacherCalendars.has(tUid)) continue;
        const hasRelevant = Object.keys(calendar ?? {}).some((evId) =>
          [...studentHistoryOccIds].some((occId) => occId.startsWith(`${evId}__`)),
        );
        if (!hasRelevant) continue;
        teacherCalendars.set(tUid, calendar);
        if (!teacherProfiles.has(tUid)) {
          const prof = await db.profile(tUid);
          teacherProfiles.set(tUid, {
            displayName: prof?.displayName,
            allowed: Boolean(active(prof) && ['teacher', 'super_admin'].includes(prof!.role)),
          });
        }
      }
    }

    const visible: TeacherScheduleOccurrence[] = [];
    for (const [tUid, calendar] of teacherCalendars.entries()) {
      const teacherMeta = teacherProfiles.get(tUid);
      const events = Object.values(calendar ?? {}).filter(
        (e) => e && e.teacherId === tUid && !e.canceled && e.target.kind !== 'private',
      );
      if (!events.length) continue;

      for (const item of buildScheduleOccurrences(events, now)) {
        if (item.canceled) continue;
        if (item.isPast) {
          if (!studentHistoryOccIds.has(item.occurrenceId)) continue;
        } else {
          if (!teacherMeta?.allowed) continue;
          if (item.target.kind === 'class') {
            if (!activeClassIds.has(item.target.id)) continue;
          } else if (item.target.kind === 'student') {
            if (item.target.id !== uid || !teacherStudentAccess.has(tUid)) continue;
          } else if (item.target.kind === 'saved_group') {
            if (!teacherStudentAccess.has(tUid) || !savedGroupKeys.has(`${tUid}:${item.target.id}`)) continue;
          } else {
            continue;
          }
        }
        visible.push({
          ...item,
          teacherName: teacherMeta?.displayName || 'Teacher',
          reminderLeadMinutes: lead(leads, item.occurrenceId),
        });
      }
    }

    return visible.map((item) => {
      const conflict = visible.find((other) => other.teacherId !== item.teacherId && overlaps(other, item));
      return { ...item, conflictTeacherName: conflict?.teacherName, conflictTitle: conflict?.title };
    });
  }

  // Fallback path for minimal test mocks without studentMemberships
  const history = await db.read<Record<string, unknown> | null>('teacher_schedules/history');
  const leads = await db.read<Leads | null>(leadsPath(uid));
  const visible: TeacherScheduleOccurrence[] = [];
  for await (const { item, members } of assigned(db, now)) {
    const allowed = item.isPast ? stripHistorySentinel(history?.[item.occurrenceId]) : members;
    if (!allowed.includes(uid)) continue;
    visible.push({ ...item, reminderLeadMinutes: lead(leads, item.occurrenceId) });
  }
  return visible.map((item) => {
    const conflict = visible.find((other) => other.teacherId !== item.teacherId && overlaps(other, item));
    return { ...item, conflictTeacherName: conflict?.teacherName, conflictTitle: conflict?.title };
  });
}

async function buildNotificationId(
  occurrenceId: string,
  action: 'created' | 'updated' | 'canceled' | 'reminder',
  time: number,
): Promise<string> {
  const raw = `ts_${occurrenceId}_${action}_${time}`;
  if (raw.length <= 128 && SAFE_ID_PATTERN.test(raw)) {
    return raw;
  }
  const digest = (await computePayloadHash(raw)).slice(0, 32);
  return `ts_${digest}_${action}_${time}`;
}

async function notifyMany(
  db: ScheduleStore,
  studentIds: string[],
  plans: Array<{
    item: TeacherScheduleOccurrence;
    action: 'created' | 'updated' | 'canceled' | 'reminder';
    time: number;
  }>,
  options: { patchTarget?: Record<string, unknown>; reserveSubrequests?: number } = {},
): Promise<NotifyManyResult> {
  const uniqueStudents = [...new Set(studentIds.filter((id) => validId(id)))];
  if (uniqueStudents.length === 0 || plans.length === 0) {
    return { notifiedCount: 0, skippedCount: 0, deferredCount: 0 };
  }

  const reserve = options.reserveSubrequests ?? (options.patchTarget ? 2 : 3);
  const staged: Record<string, unknown> = {};
  let notifiedCount = 0;
  let skippedCount = 0;
  let deferredCount = 0;

  for (const studentUid of uniqueStudents) {
    if (remainingBudget(db) <= reserve) {
      deferredCount += plans.length;
      continue;
    }
    const student = await db.profile(studentUid);
    if (!active(student) || student?.role !== 'student' || student.preferences?.notifications?.teacherAlerts === false) {
      skippedCount += plans.length;
      continue;
    }
    for (const plan of plans) {
      const id = await buildNotificationId(plan.item.occurrenceId, plan.action, plan.time);
      const notice = buildCanonicalNotification({
        id,
        createdAt: plan.time,
        link: buildRoute('STUDENT_AGENDA'),
        template: {
          kind: 'teacher-schedule',
          action: plan.action,
          eventTitle: plan.item.title,
          startAtMs: plan.item.startAtMs,
        },
      });
      if (!notice) {
        skippedCount += 1;
        continue;
      }
      staged[`notifications/${studentUid}/${id}`] = notice;
      notifiedCount += 1;
    }
  }

  if (options.patchTarget) {
    Object.assign(options.patchTarget, staged);
  } else if (Object.keys(staged).length > 0) {
    await patchRoot(db, staged);
  }

  return { notifiedCount, skippedCount, deferredCount };
}

function filterActiveTeacherEventsForOverlap(
  events: TeacherScheduleEvent[],
  classesMap: Record<string, ClassroomRecord> | null,
  now: number,
  excludeClassId?: string,
): TeacherScheduleEvent[] {
  return events.filter((event) => {
    if (!event || event.canceled) return false;
    const classId = event.classSchedule?.classId;
    if (excludeClassId && classId === excludeClassId) return false;
    if (classId && classesMap) {
      const cls = classesMap[classId];
      if (cls) {
        if (isReservedStub(cls)) return false;
        const effective = getEffectiveClassStatus(cls, now);
        if (effective !== 'active') return false;
      }
    }
    return true;
  });
}

async function findCrossTeacherStudentConflicts(params: {
  db: ScheduleStore;
  ownerUid: string;
  proposedOccurrences: TeacherScheduleOccurrence[];
  memberSet: Set<string>;
  now: number;
  stopAtFirst: boolean;
  allEvents?: Record<string, Calendar>;
}): Promise<StudentConflictItem[]> {
  const { db, ownerUid, proposedOccurrences, memberSet, now, stopAtFirst } = params;
  const upcomingProposed = proposedOccurrences.filter((o) => !o.isPast && !o.canceled);
  if (upcomingProposed.length === 0 || memberSet.size === 0) return [];

  const allEvents = params.allEvents ?? (await db.all());

  // Phase 1: Pure in-memory time-overlap pre-filter across all other teachers (0 subrequests)
  const collidingTeachers: Array<{
    otherUid: string;
    pairs: Array<{ prop: TeacherScheduleOccurrence; otherOcc: TeacherScheduleOccurrence }>;
  }> = [];

  for (const [otherUid, calendar] of Object.entries(allEvents)) {
    if (otherUid === ownerUid || !validId(otherUid)) continue;
    const otherEvents = Object.values(calendar ?? {}).filter(
      (e) => e && e.teacherId === otherUid && !e.canceled && e.target?.kind !== 'private',
    );
    if (!otherEvents.length) continue;

    const otherOccs = buildScheduleOccurrences(otherEvents, now).filter((o) => !o.isPast && !o.canceled);
    if (!otherOccs.length) continue;

    const pairs: Array<{ prop: TeacherScheduleOccurrence; otherOcc: TeacherScheduleOccurrence }> = [];
    for (const prop of upcomingProposed) {
      for (const otherOcc of otherOccs) {
        if (overlaps(prop, otherOcc)) {
          pairs.push({ prop, otherOcc });
        }
      }
    }
    if (pairs.length > 0) {
      collidingTeachers.push({ otherUid, pairs });
    }
  }

  // Phase 2: Load profile() & audiences() ONLY for teachers whose events actually time-overlap
  const conflicts: StudentConflictItem[] = [];
  for (const { otherUid, pairs } of collidingTeachers) {
    const teacher = await db.profile(otherUid);
    if (!active(teacher) || !['teacher', 'super_admin'].includes(teacher!.role)) continue;
    const rows = await db.audiences(otherUid);

    for (const { prop, otherOcc } of pairs) {
      const otherMembers = membersOf(rows, otherOcc.target);
      const shared = otherMembers.filter((id) => memberSet.has(id));
      if (shared.length > 0) {
        conflicts.push({
          studentIds: shared,
          classOccurrenceId: prop.occurrenceId,
          otherOccurrenceId: otherOcc.occurrenceId,
          otherTeacherId: otherUid,
          otherTeacherName: teacher?.displayName || 'Teacher',
          otherTitle: otherOcc.title,
          localDate: otherOcc.localDate,
          startAtMs: otherOcc.startAtMs,
          endAtMs: otherOcc.endAtMs,
        });
        if (stopAtFirst) return conflicts;
      }
    }
  }

  return conflicts;
}

async function resolveClassAndAuthorizeOwner(params: {
  db: ScheduleStore;
  classId: string;
  actorUid: string;
  actorRole: string;
  suppliedOwnerUid?: string | null;
}): Promise<
  | { ok: true; cls: ClassroomRecord; ownerUid: string }
  | { ok: false; response: Response }
> {
  if (!validId(params.classId)) {
    return { ok: false, response: error(400, 'INVALID_CLASS_ID', 'Invalid class ID.') };
  }
  const cls = await readClass(params.db, params.classId);
  if (!cls || isReservedStub(cls)) {
    return { ok: false, response: error(404, 'CLASS_NOT_FOUND', 'Class not found.') };
  }
  const ownerUid = cls.createdBy;
  if (!validId(ownerUid)) {
    return { ok: false, response: denied() };
  }
  if (params.suppliedOwnerUid && params.suppliedOwnerUid !== ownerUid) {
    return {
      ok: false,
      response: error(400, 'INVALID_OWNER', 'Supplied ownerUid does not match the class owner.'),
    };
  }
  if (params.actorUid !== ownerUid && params.actorRole !== 'super_admin') {
    return { ok: false, response: denied() };
  }
  return { ok: true, cls, ownerUid };
}

// Bounded round-robin cron tick (<= 35 subrequests/tick, per-teacher fault isolation)
export async function tick(db: ScheduleStore, now: number): Promise<void> {
  setStoreBudgetLimit(db, STANDARD_SUBREQUEST_LIMIT);
  const fence1 = await readRestoreFence(db);
  if (fence1.restoring) return;

  const hasPatch = typeof db.patch === 'function';
  const cursor = hasPatch
    ? await db.read<{ teacherIndex?: number; updatedAtMs?: number } | null>('teacher_schedules/tick_cursor')
    : null;
  const allEvents = await db.all();
  const history = (await db.read<Record<string, unknown> | null>('teacher_schedules/history')) ?? {};
  const leads = (await db.read<Record<string, Leads> | null>('teacher_schedules/reminders')) ?? {};

  const teacherUids = Object.keys(allEvents)
    .filter((uid) => validId(uid))
    .sort();

  const tickPatch: Record<string, unknown> = {};
  const todayKey = vietnamDateKeyFromMs(now);
  let nextTeacherIndex = 0;

  if (teacherUids.length > 0) {
    const startIdx = typeof cursor?.teacherIndex === 'number' && Number.isInteger(cursor.teacherIndex) && cursor.teacherIndex >= 0
      ? cursor.teacherIndex % teacherUids.length
      : 0;
    let processed = 0;

    for (let offset = 0; offset < teacherUids.length; offset += 1) {
      // Reserve subrequests for final restore-fence recheck + final single root patch
      if (remainingBudget(db) < 7) break;

      const idx = (startIdx + offset) % teacherUids.length;
      const teacherUid = teacherUids[idx];
      processed += 1;

      try {
        const calendar = allEvents[teacherUid] ?? {};
        const events = Object.values(calendar).filter((e) => e && e.teacherId === teacherUid);
        const teacher = await db.profile(teacherUid);
        if (!active(teacher) || !['teacher', 'super_admin'].includes(teacher!.role)) {
          continue;
        }

        const rows = await db.audiences(teacherUid);
        const teacherClasses = await readClassesByTeacher(db, teacherUid);
        const publicEvents = events.filter((e) => !e.canceled && e.target?.kind !== 'private');

        for (const item of buildScheduleOccurrences(publicEvents, now)) {
          if (item.canceled) continue;
          const classId = item.classSchedule?.classId ?? (item.target.kind === 'class' ? item.target.id : undefined);
          const cls = classId && teacherClasses ? teacherClasses[classId] : undefined;

          if (item.isPast) {
            if (!history[item.occurrenceId]) {
              if (classId && cls) {
                if (isReservedStub(cls)) continue;
                const storedStatus = normalizeClassStatus(cls.status, Boolean(cls.term));
                if (storedStatus === 'active' || storedStatus === 'completed') {
                  const joinedBefore = filterRosterJoinedBeforeSession(cls.students, item.startAtMs);
                  const memberIds = joinedBefore.map((m) => m.id);
                  tickPatch[historyPath(item.occurrenceId)] = memberIds.length ? memberIds : ['!'];
                }
              } else {
                const members = membersOf(rows, item.target);
                tickPatch[historyPath(item.occurrenceId)] = members.length ? members : ['!'];
              }
            }
            continue;
          }

          if (item.startAtMs - now > 30 * 60_000) continue;
          if (classId && cls) {
            if (isReservedStub(cls) || getEffectiveClassStatus(cls, now) !== 'active') continue;
          }

          const members = membersOf(rows, item.target);
          for (const studentUid of members) {
            const minutes = lead(leads?.[studentUid], item.occurrenceId);
            if (minutes === null) continue;
            const fire = item.startAtMs - minutes * 60_000;
            if (fire <= now && fire > now - 120_000) {
              if (remainingBudget(db) <= 3) break;
              const student = await db.profile(studentUid);
              if (
                !active(student)
                || student?.role !== 'student'
                || student.preferences?.notifications?.teacherAlerts === false
              ) {
                continue;
              }
              const id = await buildNotificationId(item.occurrenceId, 'reminder', fire);
              const notice = buildCanonicalNotification({
                id,
                createdAt: fire,
                link: buildRoute('STUDENT_AGENDA'),
                template: {
                  kind: 'teacher-schedule',
                  action: 'reminder',
                  eventTitle: item.title,
                  startAtMs: item.startAtMs,
                },
              });
              if (notice) {
                tickPatch[`notifications/${studentUid}/${id}`] = notice;
              }
            }
          }
        }

        // Sweep expired active/paused term-managed classes AFTER snapshotting final rosters above
        if (teacherClasses) {
          for (const [cId, cls] of Object.entries(teacherClasses)) {
            if (isReservedStub(cls)) continue;
            const storedStatus = normalizeClassStatus(cls.status, Boolean(cls.term));
            if (
              (storedStatus === 'active' || storedStatus === 'paused')
              && cls.term
              && typeof cls.term.endAtMs === 'number'
              && Number.isFinite(cls.term.endAtMs)
              && now > cls.term.endAtMs
            ) {
              tickPatch[`classes/${cId}/status`] = 'completed';
              tickPatch[`classes/${cId}/updatedAt`] = now;
            }
          }

          // Sweep orphan classSchedule events whose class is missing or still a stale reserved stub
          for (const event of events) {
            const cId = event.classSchedule?.classId;
            if (!cId) continue;
            const cls = teacherClasses[cId];
            if (!cls || (isReservedStub(cls) && typeof cls._reservedAtMs === 'number' && now - cls._reservedAtMs > RESERVED_STUB_TTL_MS)) {
              tickPatch[`teacher_schedules/events/${teacherUid}/${event.eventId}`] = null;
            }
          }
        }

        // Sweep abandoned reserved (>5m) and migrating (>2m) receipts when budget allows
        if (hasPatch && remainingBudget(db) >= 5) {
          const operations = await db.read<Record<string, ScheduleOperationReceipt> | null>(
            'teacher_schedules/operations/' + teacherUid,
          );
          for (const [opId, receipt] of Object.entries(operations ?? {})) {
            if (!receipt || typeof receipt !== 'object') continue;
            const ageMs = now - (typeof receipt.updatedAtMs === 'number' ? receipt.updatedAtMs : receipt.createdAtMs);

            if (receipt.phase === 'reserved' && ageMs > RESERVED_STUB_TTL_MS) {
              if (receipt.classCode) {
                const stub = teacherClasses?.[receipt.classCode] ?? (remainingBudget(db) >= 4 ? await readClass(db, receipt.classCode) : null);
                if (stub && stub._reservedByOperationId === opId) {
                  tickPatch[`classes/${receipt.classCode}`] = null;
                }
                for (const ev of events) {
                  if (ev.classSchedule?.classId === receipt.classCode && (!stub || isReservedStub(stub))) {
                    tickPatch[`teacher_schedules/events/${teacherUid}/${ev.eventId}`] = null;
                  }
                }
              }
              tickPatch[operationPath(teacherUid, opId)] = null;
            } else if (receipt.phase === 'migrating' && ageMs > MIGRATING_RECEIPT_TTL_MS) {
              const plan = receipt.migrationPlan;
              if (plan && Array.isArray(plan.nextEventIds)) {
                const swapCommitted = plan.nextEventIds.every((evId) => Boolean(calendar[evId]));
                if (swapCommitted && plan.finalizePatch) {
                  Object.assign(tickPatch, plan.finalizePatch);
                } else {
                  for (const key of plan.copiedAttendanceKeys ?? []) {
                    tickPatch[key] = null;
                  }
                  for (const key of plan.copiedReminderKeys ?? []) {
                    tickPatch[key] = null;
                  }
                  tickPatch[operationPath(teacherUid, opId)] = null;
                }
              } else {
                tickPatch[operationPath(teacherUid, opId)] = null;
              }
            }
          }
        }
      } catch (err) {
        if (err instanceof BudgetExceededError) break;
        // Isolate per-teacher errors so one bad record never stalls the entire cron tick
      }
    }

    nextTeacherIndex = (startIdx + processed) % teacherUids.length;
  }

  // Prune history entries older than 365 days
  for (const occId of Object.keys(history)) {
    const match = /__(\d{4}-\d{2}-\d{2})$/u.exec(occId);
    if (!match || !isValidVietnamDateKey(match[1])) continue;
    if (diffVietnamDays(match[1], todayKey) > HISTORY_RETENTION_DAYS) {
      tickPatch[historyPath(occId)] = null;
    }
  }

  if (hasPatch && teacherUids.length > 0) {
    tickPatch['teacher_schedules/tick_cursor'] = {
      teacherIndex: nextTeacherIndex,
      updatedAtMs: now,
    };
  }

  if (Object.keys(tickPatch).length === 0) return;

  // Fail closed: never commit tick writes without verifying the second restore fence.
  if (remainingBudget(db) < 2) return;
  const fence2 = await readRestoreFence(db);
  if (fence2.restoring || fence2.epoch !== fence1.epoch) return;

  await patchRoot(db, tickPatch);
}

async function handle(request: Request, env: TeacherScheduleWorkerEnv): Promise<Response> {
  const auth = request.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) return denied();

  const identity = env.verifyTeacherToken
    ? await env.verifyTeacherToken(auth.slice(7))
    : await verifier.verifyAuthorizationHeader(auth, env);
  if (!identity || ('valid' in identity && !identity.valid) || !validId(identity.uid)) {
    return error(401, 'UNAUTHORIZED', 'Sign in again.');
  }

  const uid = identity.uid;
  const db = env.SCHEDULE_STORE ?? createFirebaseTeacherScheduleStore(env);
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const now = Date.now();

  // Set compact budget limit for lightweight routes early
  const isCompactRoute =
    /^\/attendance\/classes\/[^/]+\/me$/u.test(path)
    || /^\/schedule\/classes\/[^/]+\/lesson-notes(?:\/[^/]+)?$/u.test(path)
    || (method === 'GET' && /^\/schedule\/classes\/[^/]+$/u.test(path))
    || (method === 'PUT' && /^\/schedule\/student\/[^/]+\/reminders$/u.test(path));
  setStoreBudgetLimit(db, isCompactRoute ? COMPACT_SUBREQUEST_LIMIT : STANDARD_SUBREQUEST_LIMIT);

  const actor = await db.profile(uid);
  if (!actor || !active(actor)) return denied();

  // =========================================================================
  // STUDENT-ACCESSIBLE ROUTES (MUST precede the student deny block!)
  // =========================================================================

  // Route 4: GET /schedule/student/:studentUid (student self or super_admin)
  const studentScheduleMatch = method === 'GET' && /^\/schedule\/student\/([^/]+)$/u.exec(path);
  if (studentScheduleMatch) {
    const targetStudentUid = decodeURIComponent(studentScheduleMatch[1]);
    if (!validId(targetStudentUid)) return denied();
    const allowed =
      actor.role === 'super_admin' || (actor.role === 'student' && uid === targetStudentUid);
    if (!allowed) return denied();
    return json({
      studentId: targetStudentUid,
      occurrences: await projection(db, targetStudentUid, now),
      updatedAtMs: now,
    });
  }

  // Route 5: PUT /schedule/student/:studentUid/reminders (student self)
  const studentReminderMatch = method === 'PUT' && /^\/schedule\/student\/([^/]+)\/reminders$/u.exec(path);
  if (studentReminderMatch) {
    const targetStudentUid = decodeURIComponent(studentReminderMatch[1]);
    if (actor.role !== 'student' || targetStudentUid !== uid) return denied();
    const input = await request
      .json<{ occurrenceId: string; leadMinutes: number | null }>()
      .catch(() => null);
    if (!input || ![null, 5, 15, 30].includes(input.leadMinutes)) return invalid();
    const item = (await projection(db, uid, now)).find(
      (o) => o.occurrenceId === input.occurrenceId && !o.isPast,
    );
    if (!item) return denied();
    const fence = await readRestoreFence(db);
    if (fence.restoring) return denied();
    ensureBudgetBeforeWrite(db, 1);
    await db.put(leadsPath(uid) + '/' + item.occurrenceId, input.leadMinutes ?? false);
    return json({ occurrenceId: item.occurrenceId, reminderLeadMinutes: input.leadMinutes });
  }

  // Route 15: GET /attendance/classes/:classId/me (enrolled active/completed-class student self)
  const studentAttendanceMeMatch = method === 'GET' && /^\/attendance\/classes\/([^/]+)\/me$/u.exec(path);
  if (studentAttendanceMeMatch) {
    if (actor.role !== 'student') return denied();
    const classId = decodeURIComponent(studentAttendanceMeMatch[1]);
    if (!validId(classId)) return error(400, 'INVALID_CLASS_ID', 'Invalid class ID.');
    const cls = await readClass(db, classId);
    if (!cls || isReservedStub(cls)) return error(404, 'CLASS_NOT_FOUND', 'Class not found.');
    const effectiveStatus = getEffectiveClassStatus(cls, now);
    if (!isTermAwareActiveOrCompleted(effectiveStatus, Boolean(cls.term))) {
      return denied();
    }
    if (!isActiveEnrolledStudent(cls, uid)) return denied();
    const ownerUid = cls.createdBy;
    if (!validId(ownerUid)) return denied();

    const [events, attendanceMap, lessonNotesMap] = await Promise.all([
      db.read<Calendar | null>('teacher_schedules/events/' + ownerUid),
      db.read<Record<string, ClassAttendance> | null>('class_attendance/' + classId),
      db.read<Record<string, LessonNote> | null>(lessonNotesClassPath(classId)),
    ]);

    const classEvents = Object.values(events ?? {}).filter((e) => e && e.classSchedule?.classId === classId);
    const occurrences = buildScheduleOccurrences(classEvents, now, { includeCanceled: true });
    const payload = buildStudentMyAttendance({
      classId,
      studentId: uid,
      occurrences,
      attendanceByOccurrenceId: attendanceMap ?? {},
      lessonNotesByOccurrenceId: lessonNotesMap ?? {},
      nowMs: now,
    });
    return json(payload);
  }

  // Route 16a: GET /schedule/classes/:classId/lesson-notes (owner, super_admin, or enrolled student)
  const getLessonNotesMatch = method === 'GET' && /^\/schedule\/classes\/([^/]+)\/lesson-notes$/u.exec(path);
  if (getLessonNotesMatch) {
    const classId = decodeURIComponent(getLessonNotesMatch[1]);
    if (!validId(classId)) return error(400, 'INVALID_CLASS_ID', 'Invalid class ID.');
    const cls = await readClass(db, classId);
    if (!cls || isReservedStub(cls)) return error(404, 'CLASS_NOT_FOUND', 'Class not found.');
    const ownerUid = cls.createdBy;
    if (!validId(ownerUid)) return denied();

    const queryOwnerUid = url.searchParams.get('ownerUid');
    if (queryOwnerUid && queryOwnerUid !== ownerUid) {
      return error(400, 'INVALID_OWNER', 'Supplied ownerUid does not match the class owner.');
    }

    const isOwnerOrAdmin =
      actor.role === 'super_admin' || (actor.role === 'teacher' && uid === ownerUid);
    const isEnrolledStudent =
      actor.role === 'student'
      && isTermAwareActiveOrCompleted(getEffectiveClassStatus(cls, now), Boolean(cls.term))
      && isActiveEnrolledStudent(cls, uid);

    if (!isOwnerOrAdmin && !isEnrolledStudent) return denied();

    const notes = (await db.read<Record<string, LessonNote> | null>(lessonNotesClassPath(classId))) ?? {};
    return json({ classId, lessonNotes: notes, updatedAtMs: now });
  }

  // =========================================================================
  // STUDENT DENY BLOCK & TEACHER / SUPER_ADMIN GATE
  // =========================================================================
  if (actor.role === 'student') return denied();
  if (!['teacher', 'super_admin'].includes(actor.role)) return denied();

  // =========================================================================
  // Route 1: GET /schedule
  // =========================================================================
  if (method === 'GET' && path === '/schedule') {
    const queryOwnerUid = url.searchParams.get('ownerUid');
    let ownerUid = uid;
    if (queryOwnerUid) {
      if (!validId(queryOwnerUid)) return error(400, 'INVALID_OWNER', 'Invalid ownerUid.');
      if (actor.role !== 'super_admin' && queryOwnerUid !== uid) return denied();
      ownerUid = queryOwnerUid;
    }

    const [{ events }, audienceRows, classesMap] = await Promise.all([
      db.snapshot(ownerUid),
      db.audiences(ownerUid, true),
      readClassesByTeacher(db, ownerUid),
    ]);

    const targets = audienceRows.map((row) => row.target);
    const existing = Object.values(events).filter((event) => {
      const cId = event.classSchedule?.classId;
      if (!cId || !classesMap) return true;
      const cls = classesMap[cId];
      if (!cls) return true;
      if (isReservedStub(cls)) return false;
      return normalizeClassStatus(cls.status, Boolean(cls.term)) !== 'deleted';
    });

    const occurrences = buildScheduleOccurrences(existing, now).filter((occ) => {
      const cId = occ.classSchedule?.classId;
      if (!cId || !classesMap || occ.isPast) return true;
      const cls = classesMap[cId];
      if (!cls) return true;
      if (isReservedStub(cls)) return false;
      return getEffectiveClassStatus(cls, now) === 'active';
    });

    const classes: Record<string, {
      id: string;
      classCode: string;
      name: string;
      status: ClassStatus;
      effectiveStatus: ClassStatus;
      term?: ClassTerm;
      scheduleSummary?: ScheduleSummary;
      scheduleRevision?: number;
      pausedAtMs?: number | null;
      archivedAtMs?: number | null;
    }> = {};
    for (const [cId, cls] of Object.entries(classesMap ?? {})) {
      if (isReservedStub(cls)) continue;
      const status = normalizeClassStatus(cls.status, Boolean(cls.term));
      if (status === 'deleted') continue;
      classes[cId] = {
        id: cId,
        classCode: cls.classCode ?? cId,
        name: cls.name ?? cId,
        status,
        effectiveStatus: getEffectiveClassStatus(cls, now),
        ...(cls.term ? { term: cls.term } : {}),
        ...(cls.scheduleSummary ? { scheduleSummary: cls.scheduleSummary } : {}),
        ...(typeof cls.scheduleRevision === 'number' ? { scheduleRevision: cls.scheduleRevision } : {}),
        ...(cls.pausedAtMs !== undefined ? { pausedAtMs: cls.pausedAtMs } : {}),
        ...(cls.archivedAtMs !== undefined ? { archivedAtMs: cls.archivedAtMs } : {}),
      };
    }

    return json({
      teacherId: ownerUid,
      events: existing,
      occurrences,
      targets,
      classes,
      updatedAtMs: now,
    });
  }

  // =========================================================================
  // Route 6: POST /schedule/classes/create
  // =========================================================================
  if (method === 'POST' && path === '/schedule/classes/create') {
    const input = await request
      .json<{
        operationId?: string;
        ownerUid?: string;
        classCode?: string;
        name?: string;
        description?: string;
        term?: { startDate: string; endDate: string; plannedSessionCount?: number };
        schedule?: { slots: ClassScheduleSlot[]; timezone?: 'Asia/Ho_Chi_Minh' };
        settings?: {
          maxStudents?: number;
          allowLateJoin?: boolean;
          requireEmail?: boolean;
          autoArchiveDays?: number;
        };
        reusedFromClassId?: string;
        notifyStudents?: boolean;
      }>()
      .catch(() => null);

    if (!input || typeof input !== 'object') {
      return error(400, 'INVALID_PAYLOAD', 'Invalid class creation payload.');
    }
    if (!validId(input.operationId)) {
      return error(400, 'INVALID_OPERATION_ID', 'A valid operationId is required.');
    }

    const suppliedOwner = url.searchParams.get('ownerUid') ?? input.ownerUid ?? null;
    let ownerUid = uid;
    if (suppliedOwner) {
      if (!validId(suppliedOwner)) return error(400, 'INVALID_OWNER', 'Invalid ownerUid.');
      if (actor.role !== 'super_admin' && suppliedOwner !== uid) return denied();
      ownerUid = suppliedOwner;
      if (ownerUid !== uid) {
        const ownerProfile = await db.profile(ownerUid);
        if (!active(ownerProfile) || !['teacher', 'super_admin'].includes(ownerProfile!.role)) {
          return error(400, 'INVALID_OWNER', 'Target class owner is unavailable.');
        }
      }
    }

    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 120) {
      return error(400, 'INVALID_CLASS_NAME', 'Class name must be between 1 and 120 characters.');
    }
    const description = typeof input.description === 'string' ? input.description.trim() : undefined;
    if (description !== undefined && description.length > 1000) {
      return error(400, 'INVALID_DESCRIPTION', 'Class description cannot exceed 1000 characters.');
    }
    if (input.classCode !== undefined && (typeof input.classCode !== 'string' || !CLASS_CODE_PATTERN.test(input.classCode.trim()))) {
      return error(400, 'INVALID_CLASS_CODE', 'classCode must be 4-32 alphanumeric, dash, or underscore characters.');
    }
    if (input.reusedFromClassId !== undefined && !validId(input.reusedFromClassId)) {
      return error(400, 'INVALID_REUSE_SOURCE', 'Invalid reusedFromClassId.');
    }
    if (!input.term || !input.schedule || !Array.isArray(input.schedule.slots)) {
      return error(400, 'INVALID_SCHEDULE', 'Class term and schedule slots are required.');
    }
    const maxStudents = input.settings?.maxStudents ?? 100;
    if (!Number.isInteger(maxStudents) || maxStudents < 1 || maxStudents > 500) {
      return error(400, 'INVALID_SETTINGS', 'maxStudents must be an integer between 1 and 500.');
    }

    const normalizedPayload = {
      kind: 'class_create',
      ownerUid,
      name,
      description: description || undefined,
      classCode: input.classCode?.trim() || undefined,
      term: {
        startDate: input.term.startDate,
        endDate: input.term.endDate,
        plannedSessionCount: input.term.plannedSessionCount,
      },
      schedule: { slots: input.schedule.slots },
      settings: {
        maxStudents,
        allowLateJoin: input.settings?.allowLateJoin ?? true,
        requireEmail: input.settings?.requireEmail ?? false,
        autoArchiveDays: input.settings?.autoArchiveDays ?? 30,
      },
      reusedFromClassId: input.reusedFromClassId,
      notifyStudents: input.notifyStudents ?? false,
    };
    const payloadHash = await computePayloadHash(normalizedPayload);
    const receiptPath = operationPath(ownerUid, input.operationId);

    const existingReceipt = await db.read<ScheduleOperationReceipt | null>(receiptPath);
    if (existingReceipt) {
      if (existingReceipt.kind !== 'class_create' || existingReceipt.payloadHash !== payloadHash) {
        return error(409, 'IDEMPOTENCY_CONFLICT', 'This operationId was already used with a different request.');
      }
      if (existingReceipt.phase === 'committed' && existingReceipt.response) {
        return json(existingReceipt.response, existingReceipt.responseStatus ?? 201);
      }
    }

    const validation = validateClassTermAndSlots({
      startDate: input.term.startDate,
      endDate: input.term.endDate,
      slots: input.schedule.slots,
      plannedSessionCount: input.term.plannedSessionCount,
      requireFutureOrTodayStart: true,
      nowMs: now,
    });
    if (!validation.valid) {
      return error(400, validation.code, validation.message);
    }

    const fence1 = await readRestoreFence(db);
    if (fence1.restoring) return restoringError();

    const [{ events, etag }, teacherClasses] = await Promise.all([
      db.snapshot(ownerUid),
      readClassesByTeacher(db, ownerUid),
    ]);

    // Check teacher self-overlap BEFORE reserving any code or writing receipt
    const previewEvents = buildClassScheduleEvents({
      classId: existingReceipt?.classCode ?? '__preview__',
      className: name,
      teacherId: ownerUid,
      term: validation.term,
      slots: validation.normalizedSlots,
      effectiveFrom: validation.term.startDate,
      notifyStudents: input.notifyStudents ?? false,
      nowMs: now,
      existingEventIds: Object.keys(events),
    });
    const previewOccs = buildScheduleOccurrences(previewEvents, now);
    const activeExistingEvents = filterActiveTeacherEventsForOverlap(
      Object.values(events),
      teacherClasses,
      now,
      existingReceipt?.classCode,
    );
    const existingCalendar = buildScheduleOccurrences(activeExistingEvents, now);
    for (const proposed of previewOccs) {
      const conflict = findTeacherOverlap(proposed, existingCalendar);
      if (conflict) {
        return error(
          409,
          'OVERLAP_CONFLICT',
          `This schedule overlaps with "${conflict.title}" on ${conflict.localDate}.`,
        );
      }
    }

    // Reserve receipt FIRST via putIfAbsent (unless recovering an existing reserved receipt)
    ensureBudgetBeforeWrite(db, 6);
    let receipt: ScheduleOperationReceipt;
    if (existingReceipt && existingReceipt.phase === 'reserved') {
      receipt = existingReceipt;
    } else {
      receipt = {
        operationId: input.operationId,
        ownerUid,
        kind: 'class_create',
        payloadHash,
        phase: 'reserved',
        createdAtMs: now,
        updatedAtMs: now,
      };
      const reservedReceiptOk = await putIfAbsent(db, receiptPath, receipt);
      if (!reservedReceiptOk) {
        const raced = await db.read<ScheduleOperationReceipt | null>(receiptPath);
        if (raced && (raced.kind !== 'class_create' || raced.payloadHash !== payloadHash)) {
          return error(409, 'IDEMPOTENCY_CONFLICT', 'This operationId was already used with a different request.');
        }
        if (raced?.phase === 'committed' && raced.response) {
          return json(raced.response, raced.responseStatus ?? 201);
        }
        return error(409, 'OPERATION_IN_PROGRESS', 'This class creation is already in progress.');
      }
    }

    // Reserve classes/{classCode} via putIfAbsent (up to 10 retries)
    let reservedClassCode = receipt.classCode;
    if (reservedClassCode) {
      const existingCls = await readClass(db, reservedClassCode);
      if (existingCls && !isReservedStub(existingCls)) {
        // Class was already committed on a previous attempt before receipt update!
        if (existingCls.createdBy !== ownerUid) {
          return error(409, 'IDEMPOTENCY_CONFLICT', 'Reserved class code belongs to another owner.');
        }
      } else if (!existingCls) {
        const reReserved = await putIfAbsent(db, `classes/${reservedClassCode}`, {
          _reservedByOperationId: input.operationId,
          _reservedAtMs: now,
          createdBy: ownerUid,
        });
        if (!reReserved) {
          reservedClassCode = undefined;
        }
      } else if (existingCls._reservedByOperationId !== input.operationId) {
        reservedClassCode = undefined;
      }
    }

    if (!reservedClassCode) {
      const explicitCode = input.classCode?.trim();
      const generateCode = env.generateClassCode ?? defaultGenerateClassCode;
      const attempts = explicitCode ? 1 : MAX_CLASS_CODE_RETRIES;

      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const candidate = explicitCode ?? generateCode();
        if (!CLASS_CODE_PATTERN.test(candidate)) continue;
        const ok = await putIfAbsent(db, `classes/${candidate}`, {
          _reservedByOperationId: input.operationId,
          _reservedAtMs: now,
          createdBy: ownerUid,
        });
        if (ok) {
          reservedClassCode = candidate;
          break;
        }
      }

      if (!reservedClassCode) {
        await deletePath(db, receiptPath);
        return explicitCode
          ? error(409, 'CLASS_CODE_TAKEN', `Class code "${explicitCode}" is already in use.`)
          : error(503, 'CLASS_CODE_UNAVAILABLE', 'Could not reserve a unique class code. Please retry.');
      }

      receipt = {
        ...receipt,
        classId: reservedClassCode,
        classCode: reservedClassCode,
        updatedAtMs: now,
      };
      await db.put(receiptPath, receipt);
    }

    // Check if events for this reservedClassCode were already written (crash recovery between CAS & final patch)
    const existingEventsForClass = Object.values(events).filter(
      (e) => e.classSchedule?.classId === reservedClassCode,
    );
    const createdEvents = existingEventsForClass.length > 0
      ? existingEventsForClass
      : buildClassScheduleEvents({
          classId: reservedClassCode,
          className: name,
          teacherId: ownerUid,
          term: validation.term,
          slots: validation.normalizedSlots,
          effectiveFrom: validation.term.startDate,
          notifyStudents: input.notifyStudents ?? false,
          nowMs: now,
          existingEventIds: Object.keys(events),
        });

    const scheduleSummary = buildClassScheduleSummary(validation.normalizedSlots, now);

    // Re-verify restore_epoch + ETag-CAS events/{ownerUid}
    const fence2 = await readRestoreFence(db);
    if (fence2.restoring || fence2.epoch !== fence1.epoch) {
      await patchRoot(db, {
        [`classes/${reservedClassCode}`]: null,
        [receiptPath]: null,
      });
      return restoringError();
    }

    if (existingEventsForClass.length === 0) {
      const nextEventsMap: Calendar = { ...events };
      for (const ev of createdEvents) {
        nextEventsMap[ev.eventId] = ev;
      }
      const swapped = await db.put('teacher_schedules/events/' + ownerUid, nextEventsMap, etag);
      if (!swapped) {
        await patchRoot(db, {
          [`classes/${reservedClassCode}`]: null,
          [receiptPath]: null,
        });
        return staleOperation('Your calendar changed while creating the class. Please retry.');
      }
    }

    // Single atomic root patch() committing full classes/{classCode}, game_sessions/{classCode}, and committed receipt
    const responseBody = {
      classId: reservedClassCode,
      classCode: reservedClassCode,
      name,
      ownerUid,
      status: 'active' as ClassStatus,
      term: validation.term,
      scheduleSummary,
      scheduleRevision: 1,
      events: createdEvents,
    };

    const committedReceipt: ScheduleOperationReceipt = {
      ...receipt,
      phase: 'committed',
      classId: reservedClassCode,
      classCode: reservedClassCode,
      eventIds: createdEvents.map((e) => e.eventId),
      response: responseBody,
      responseStatus: 201,
      updatedAtMs: now,
    };

    const fullClassRecord: ClassroomRecord = {
      id: reservedClassCode,
      classCode: reservedClassCode,
      name,
      ...(description ? { description } : {}),
      status: 'active',
      mode: 'class',
      createdBy: ownerUid,
      createdAt: now,
      updatedAt: now,
      term: validation.term,
      scheduleSummary,
      scheduleRevision: 1,
      ...(input.reusedFromClassId ? { reusedFromClassId: input.reusedFromClassId } : {}),
      students: {},
      assignments: {},
      settings: {
        allowLateJoin: input.settings?.allowLateJoin ?? true,
        requireEmail: input.settings?.requireEmail ?? false,
        autoArchiveDays: input.settings?.autoArchiveDays ?? 30,
        maxStudents,
      },
      stats: {
        totalStudents: 0,
        activeStudents: 0,
        totalAssignments: 0,
        completedAssignments: 0,
      },
    };

    const legacySessionRecord = {
      sessionCode: reservedClassCode,
      status: 'waiting',
      mode: 'class',
      createdByUserId: ownerUid,
      createdBy: ownerUid,
      teacherId: ownerUid,
      createdAt: now,
      players: {},
      classId: reservedClassCode,
    };

    await patchRoot(db, {
      [`classes/${reservedClassCode}`]: fullClassRecord,
      [`game_sessions/${reservedClassCode}`]: legacySessionRecord,
      [receiptPath]: committedReceipt,
    });

    return json(responseBody, 201);
  }

  // =========================================================================
  // Route 7: GET /schedule/classes/:classId
  // =========================================================================
  const getClassScheduleMatch = method === 'GET' && /^\/schedule\/classes\/([^/]+)$/u.exec(path);
  if (getClassScheduleMatch) {
    const classId = decodeURIComponent(getClassScheduleMatch[1]);
    const resolved = await resolveClassAndAuthorizeOwner({
      db,
      classId,
      actorUid: uid,
      actorRole: actor.role,
      suppliedOwnerUid: url.searchParams.get('ownerUid'),
    });
    if (!resolved.ok) return resolved.response;
    const { cls, ownerUid } = resolved;

    const [events, links] = await Promise.all([
      db.read<Calendar | null>('teacher_schedules/events/' + ownerUid),
      readClassCourseLinks(db, classId),
    ]);

    const classEvents = Object.values(events ?? {}).filter((e) => e && e.classSchedule?.classId === classId);
    const slots = extractActiveSlotsFromClassEvents(classEvents);
    const occurrences = buildScheduleOccurrences(classEvents, now, { includeCanceled: true });
    const linkedOriginalCourseIds = [...new Set(links.map((l) => l.originalCourseId).filter(Boolean))];
    const enrolledStudentUids = getActiveClassStudentIds(cls);

    return json({
      classId,
      classCode: cls.classCode ?? classId,
      name: cls.name ?? classId,
      ownerUid,
      status: normalizeClassStatus(cls.status, Boolean(cls.term)),
      effectiveStatus: getEffectiveClassStatus(cls, now),
      term: cls.term ?? null,
      scheduleSummary: cls.scheduleSummary ?? null,
      scheduleRevision: typeof cls.scheduleRevision === 'number' ? cls.scheduleRevision : 0,
      pausedAtMs: cls.pausedAtMs ?? null,
      archivedAtMs: cls.archivedAtMs ?? null,
      reusedFromClassId: cls.reusedFromClassId ?? null,
      slots,
      events: classEvents,
      occurrences,
      linkedOriginalCourseIds,
      linkedCourses: links,
      enrolledStudentUids,
      updatedAtMs: now,
    });
  }

  // =========================================================================
  // Route 8: PUT /schedule/classes/:classId (crash-safe 3-step migration)
  // =========================================================================
  const putClassScheduleMatch = method === 'PUT' && /^\/schedule\/classes\/([^/]+)$/u.exec(path);
  if (putClassScheduleMatch) {
    const classId = decodeURIComponent(putClassScheduleMatch[1]);
    const input = await request
      .json<{
        operationId?: string;
        ownerUid?: string;
        expectedScheduleRevision?: number;
        term?: { startDate: string; endDate: string } | null;
        schedule?: { slots: ClassScheduleSlot[]; timezone?: 'Asia/Ho_Chi_Minh' };
        effectiveFrom?: string;
        notifyStudents?: boolean;
        override?: boolean;
        keepMakeup?: boolean;
      }>()
      .catch(() => null);

    if (!input || typeof input !== 'object') {
      return error(400, 'INVALID_PAYLOAD', 'Invalid class schedule update payload.');
    }
    if (!validId(input.operationId)) {
      return error(400, 'INVALID_OPERATION_ID', 'A valid operationId is required.');
    }
    if (!input.schedule || !Array.isArray(input.schedule.slots)) {
      return error(400, 'INVALID_SCHEDULE', 'schedule.slots is required.');
    }
    if (typeof input.expectedScheduleRevision !== 'number' || !Number.isInteger(input.expectedScheduleRevision)) {
      return error(400, 'INVALID_REVISION', 'expectedScheduleRevision must be an integer.');
    }

    const resolved = await resolveClassAndAuthorizeOwner({
      db,
      classId,
      actorUid: uid,
      actorRole: actor.role,
      suppliedOwnerUid: url.searchParams.get('ownerUid') ?? input.ownerUid ?? null,
    });
    if (!resolved.ok) return resolved.response;
    const { cls, ownerUid } = resolved;

    const effectiveFrom = input.effectiveFrom ?? vietnamDateKeyFromMs(now);
    const normalizedPayload = {
      kind: 'class_update',
      classId,
      ownerUid,
      expectedScheduleRevision: input.expectedScheduleRevision,
      term: input.term ?? null,
      schedule: { slots: input.schedule.slots },
      effectiveFrom,
      notifyStudents: input.notifyStudents ?? true,
      override: input.override === true,
      keepMakeup: input.keepMakeup === true,
    };
    const payloadHash = await computePayloadHash(normalizedPayload);
    const receiptPath = operationPath(ownerUid, input.operationId);

    const existingReceipt = await db.read<ScheduleOperationReceipt | null>(receiptPath);
    if (existingReceipt) {
      if (existingReceipt.kind !== 'class_update' || existingReceipt.payloadHash !== payloadHash) {
        return error(409, 'IDEMPOTENCY_CONFLICT', 'This operationId was already used with a different request.');
      }
      if (existingReceipt.phase === 'committed' && existingReceipt.response) {
        return json(existingReceipt.response, existingReceipt.responseStatus ?? 200);
      }
      if (existingReceipt.phase === 'migrating' && existingReceipt.migrationPlan) {
        const fenceRecovery = await readRestoreFence(db);
        if (fenceRecovery.restoring) return restoringError();
        const currentEvents = (await db.read<Calendar | null>('teacher_schedules/events/' + ownerUid)) ?? {};
        const plan = existingReceipt.migrationPlan;
        const swapCommitted = plan.nextEventIds.every((evId) => Boolean(currentEvents[evId]));
        if (swapCommitted) {
          ensureBudgetBeforeWrite(db, 1);
          await patchRoot(db, plan.finalizePatch);
          return json(plan.response, 200);
        }
        // Step 2 never committed: clean up copied keys and migrating receipt
        const cleanup: Record<string, unknown> = { [receiptPath]: null };
        for (const key of plan.copiedAttendanceKeys) cleanup[key] = null;
        for (const key of plan.copiedReminderKeys) cleanup[key] = null;
        await patchRoot(db, cleanup);
      }
    }

    const storedStatus = normalizeClassStatus(cls.status, Boolean(cls.term));
    const effectiveStatus = getEffectiveClassStatus(cls, now);
    const isEditableStatus = storedStatus === 'active' || storedStatus === 'paused';
    if (!isEditableStatus || (Boolean(cls.term) && effectiveStatus === 'completed')) {
      return error(409, 'CLASS_NOT_EDITABLE', `Cannot edit timetable for a class in "${effectiveStatus}" status.`);
    }

    const currentRevision = typeof cls.scheduleRevision === 'number' ? cls.scheduleRevision : 0;
    if (input.expectedScheduleRevision !== currentRevision) {
      return staleOperation();
    }

    const fence1 = await readRestoreFence(db);
    if (fence1.restoring) return restoringError();

    const [{ events, etag }, attendanceMap, allReminders, teacherClasses] = await Promise.all([
      db.snapshot(ownerUid),
      db.read<Record<string, ClassAttendance> | null>('class_attendance/' + classId),
      db.read<Record<string, Leads> | null>('teacher_schedules/reminders'),
      readClassesByTeacher(db, ownerUid),
    ]);

    const classEvents: TeacherScheduleEvent[] = [];
    const otherEvents: Calendar = {};
    for (const [evId, ev] of Object.entries(events)) {
      if (ev && ev.classSchedule?.classId === classId) {
        classEvents.push(ev);
      } else if (ev) {
        otherEvents[evId] = ev;
      }
    }

    const existingAttendanceIds = Object.keys(attendanceMap ?? {}).filter((k) => Boolean(attendanceMap?.[k]));
    const reminderOccIds = new Set<string>();
    for (const studentLeads of Object.values(allReminders ?? {})) {
      if (!studentLeads || typeof studentLeads !== 'object') continue;
      for (const occId of Object.keys(studentLeads)) {
        reminderOccIds.add(occId);
      }
    }

    const plan = planClassTimetableUpdate({
      classId,
      className: cls.name ?? classId,
      teacherId: ownerUid,
      existingTerm: cls.term ?? null,
      existingClassEvents: classEvents,
      nextTerm: input.term ?? null,
      nextSlots: input.schedule.slots,
      effectiveFrom,
      existingAttendanceOccurrenceIds: existingAttendanceIds,
      existingReminderOccurrenceIds: reminderOccIds,
      notifyStudents: input.notifyStudents ?? true,
      nowMs: now,
    });
    if (!plan.ok) {
      return error(400, plan.code, plan.message);
    }

    // Check MAKEUP_IN_USE if any replaced future regular occurrence has an active linked makeup
    if (input.keepMakeup !== true) {
      const activeMakeupIds = new Set(
        classEvents
          .filter((e) => !e.canceled && e.classSchedule?.occurrenceKind === 'makeup')
          .map((e) => e.eventId),
      );
      for (const ev of classEvents) {
        if (ev.canceled || ev.classSchedule?.occurrenceKind !== 'regular') continue;
        for (const [origDate, ex] of Object.entries(ev.exceptions ?? {})) {
          if (origDate < effectiveFrom) continue;
          if (ex?.linkedMakeupEventId && activeMakeupIds.has(ex.linkedMakeupEventId)) {
            return error(
              409,
              'MAKEUP_IN_USE',
              'A replaced session has an active linked make-up session. Cancel the make-up or pass keepMakeup: true.',
              {
                linkedMakeupEventId: ex.linkedMakeupEventId,
                linkedMakeupOccurrenceId: ex.linkedMakeupOccurrenceId,
              },
            );
          }
        }
      }
    }

    // Check teacher self-overlap (hard block)
    const proposedOccs = buildScheduleOccurrences(plan.createdEvents, now);
    const activeOtherEvents = filterActiveTeacherEventsForOverlap(
      Object.values(otherEvents),
      teacherClasses,
      now,
      classId,
    );
    const nonReplacedClassEvents = [
      ...plan.keptEvents,
      ...plan.updatedExistingEvents,
      ...plan.preservedBackwardEvents,
    ];
    const teacherCalendar = buildScheduleOccurrences([...activeOtherEvents, ...nonReplacedClassEvents], now);
    for (const occ of proposedOccs) {
      const conflict = findTeacherOverlap(occ, teacherCalendar);
      if (conflict) {
        return error(
          409,
          'OVERLAP_CONFLICT',
          `This timetable overlaps with "${conflict.title}" on ${conflict.localDate}.`,
        );
      }
    }

    // Check cross-teacher student overlap (soft warning unless override === true)
    const memberIds = getActiveClassStudentIds(cls);
    if (memberIds.length > 0 && input.override !== true) {
      const conflicts = await findCrossTeacherStudentConflicts({
        db,
        ownerUid,
        proposedOccurrences: proposedOccs,
        memberSet: new Set(memberIds),
        now,
        stopAtFirst: true,
      });
      if (conflicts.length > 0) {
        const first = conflicts[0];
        return error(
          409,
          'SHARED_CONFLICT',
          `A student also has "${first.otherTitle}" with ${first.otherTeacherName} on ${first.localDate}.`,
          { conflicts },
        );
      }
    }

    // Prepare Step 1 (copy pre-excused attendance & reminders + migrating receipt) & Step 3 (finalizePatch)
    const nextRevision = currentRevision + 1;
    const step1Patch: Record<string, unknown> = {};
    const finalizePatch: Record<string, unknown> = {
      [`classes/${classId}/term`]: plan.term,
      [`classes/${classId}/scheduleSummary`]: plan.scheduleSummary,
      [`classes/${classId}/scheduleRevision`]: nextRevision,
      [`classes/${classId}/updatedAt`]: now,
    };

    const copiedAttendanceKeys: string[] = [];
    const attendanceTargetIds = new Set<string>();
    for (const mig of plan.attendanceMigrations) {
      const existingDoc = attendanceMap?.[mig.fromOccurrenceId];
      if (!existingDoc) continue;
      const targetKey = `class_attendance/${classId}/${mig.toOccurrenceId}`;
      step1Patch[targetKey] = {
        ...existingDoc,
        occurrenceId: mig.toOccurrenceId,
        updatedAtMs: now,
      };
      copiedAttendanceKeys.push(targetKey);
      attendanceTargetIds.add(mig.toOccurrenceId);
    }
    for (const mig of plan.attendanceMigrations) {
      if (!attendanceTargetIds.has(mig.fromOccurrenceId)) {
        finalizePatch[`class_attendance/${classId}/${mig.fromOccurrenceId}`] = null;
      }
    }
    for (const obsoleteId of plan.obsoleteAttendanceOccurrenceIds) {
      if (!attendanceTargetIds.has(obsoleteId)) {
        finalizePatch[`class_attendance/${classId}/${obsoleteId}`] = null;
      }
    }

    const copiedReminderKeys: string[] = [];
    const reminderTargetPaths = new Set<string>();
    for (const [studentUid, studentLeads] of Object.entries(allReminders ?? {})) {
      if (!studentLeads || typeof studentLeads !== 'object' || !validId(studentUid)) continue;
      for (const mig of plan.reminderMigrations) {
        if (!Object.hasOwn(studentLeads, mig.fromOccurrenceId)) continue;
        const targetPath = `teacher_schedules/reminders/${studentUid}/${mig.toOccurrenceId}`;
        step1Patch[targetPath] = studentLeads[mig.fromOccurrenceId];
        copiedReminderKeys.push(targetPath);
        reminderTargetPaths.add(targetPath);
      }
      for (const mig of plan.reminderMigrations) {
        if (!Object.hasOwn(studentLeads, mig.fromOccurrenceId)) continue;
        const sourcePath = `teacher_schedules/reminders/${studentUid}/${mig.fromOccurrenceId}`;
        if (!reminderTargetPaths.has(sourcePath)) {
          finalizePatch[sourcePath] = null;
        }
      }
      for (const obsoleteId of plan.obsoleteReminderOccurrenceIds) {
        if (!Object.hasOwn(studentLeads, obsoleteId)) continue;
        const sourcePath = `teacher_schedules/reminders/${studentUid}/${obsoleteId}`;
        if (!reminderTargetPaths.has(sourcePath)) {
          finalizePatch[sourcePath] = null;
        }
      }
    }

    // Batched student notifications staged directly into finalizePatch (0 extra write subrequests)
    let notifySummary: NotifyManyResult = { notifiedCount: 0, skippedCount: 0, deferredCount: 0 };
    if (input.notifyStudents !== false && memberIds.length > 0) {
      const firstUpcoming = proposedOccs
        .filter((o) => !o.isPast && !o.canceled)
        .sort((a, b) => a.startAtMs - b.startAtMs)[0];
      if (firstUpcoming) {
        notifySummary = await notifyMany(
          db,
          memberIds,
          [{ item: firstUpcoming, action: 'updated', time: now }],
          { patchTarget: finalizePatch, reserveSubrequests: 4 },
        );
      }
    }

    const responseBody = {
      classId,
      term: plan.term,
      scheduleSummary: plan.scheduleSummary,
      scheduleRevision: nextRevision,
      effectiveFrom: plan.effectiveFrom,
      isLegacyBootstrap: plan.isLegacyBootstrap,
      events: plan.nextAllClassEvents,
      migratedAttendanceCount: plan.attendanceMigrations.length,
      migratedReminderCount: plan.reminderMigrations.length,
      notifications: notifySummary,
    };

    const committedReceipt: ScheduleOperationReceipt = {
      operationId: input.operationId,
      ownerUid,
      kind: 'class_update',
      payloadHash,
      phase: 'committed',
      classId,
      eventIds: plan.nextAllClassEvents.map((e) => e.eventId),
      expectedScheduleRevision: currentRevision,
      response: responseBody,
      responseStatus: 200,
      createdAtMs: now,
      updatedAtMs: now,
    };
    finalizePatch[receiptPath] = committedReceipt;

    const migratingReceipt: ScheduleOperationReceipt = {
      operationId: input.operationId,
      ownerUid,
      kind: 'class_update',
      payloadHash,
      phase: 'migrating',
      classId,
      expectedScheduleRevision: currentRevision,
      migrationPlan: {
        classId,
        expectedScheduleRevision: currentRevision,
        nextEventIds: plan.createdEvents.map((e) => e.eventId),
        copiedAttendanceKeys,
        copiedReminderKeys,
        finalizePatch,
        response: responseBody,
      },
      createdAtMs: now,
      updatedAtMs: now,
    };
    step1Patch[receiptPath] = migratingReceipt;

    // Ensure enough budget for Step 1 + fence2 + Step 2 + Step 3 BEFORE any partial write!
    ensureBudgetBeforeWrite(db, 4);

    // Step 1: Write migrating receipt + copies
    await patchRoot(db, step1Patch);

    // Step 2: Re-verify restore_epoch + ETag-CAS swap events/{ownerUid}
    const fence2 = await readRestoreFence(db);
    const cleanupStep1 = async () => {
      const cleanup: Record<string, unknown> = { [receiptPath]: null };
      for (const key of copiedAttendanceKeys) cleanup[key] = null;
      for (const key of copiedReminderKeys) cleanup[key] = null;
      await patchRoot(db, cleanup);
    };

    if (fence2.restoring || fence2.epoch !== fence1.epoch) {
      await cleanupStep1();
      return restoringError();
    }

    const nextEventsMap: Calendar = { ...otherEvents };
    for (const ev of plan.nextAllClassEvents) {
      nextEventsMap[ev.eventId] = ev;
    }

    const swapped = await db.put('teacher_schedules/events/' + ownerUid, nextEventsMap, etag);
    if (!swapped) {
      await cleanupStep1();
      return staleOperation();
    }

    // Step 3: Finalize root patch()
    await patchRoot(db, finalizePatch);
    return json(responseBody, 200);
  }

  // =========================================================================
  // Route 9: POST /schedule/classes/:classId/check-student-conflicts
  // =========================================================================
  const checkConflictsMatch =
    method === 'POST' && /^\/schedule\/classes\/([^/]+)\/check-student-conflicts$/u.exec(path);
  if (checkConflictsMatch) {
    const classId = decodeURIComponent(checkConflictsMatch[1]);
    const input = await request.json<{ ownerUid?: string }>().catch(() => ({} as { ownerUid?: string }));
    const resolved = await resolveClassAndAuthorizeOwner({
      db,
      classId,
      actorUid: uid,
      actorRole: actor.role,
      suppliedOwnerUid: url.searchParams.get('ownerUid') ?? input?.ownerUid ?? null,
    });
    if (!resolved.ok) return resolved.response;
    const { cls, ownerUid } = resolved;

    const memberIds = getActiveClassStudentIds(cls);
    if (memberIds.length === 0) {
      return json({ classId, conflicts: [] });
    }

    const allEvents = await db.all();
    const ownerCalendar = allEvents[ownerUid] ?? {};
    const classEvents = Object.values(ownerCalendar).filter(
      (e) => e && e.classSchedule?.classId === classId && !e.canceled,
    );
    const classOccurrences = buildScheduleOccurrences(classEvents, now);
    const conflicts = await findCrossTeacherStudentConflicts({
      db,
      ownerUid,
      proposedOccurrences: classOccurrences,
      memberSet: new Set(memberIds),
      now,
      stopAtFirst: false,
      allEvents,
    });
    return json({ classId, conflicts });
  }

  // =========================================================================
  // Route 10: POST /schedule/classes/:classId/lifecycle
  // =========================================================================
  const lifecycleMatch =
    method === 'POST' && /^\/schedule\/classes\/([^/]+)\/lifecycle$/u.exec(path);
  if (lifecycleMatch) {
    const classId = decodeURIComponent(lifecycleMatch[1]);
    const input = await request
      .json<{
        operationId?: string;
        ownerUid?: string;
        action?: 'pause' | 'resume' | 'archive' | 'restore' | 'delete';
        override?: boolean;
      }>()
      .catch(() => null);

    if (!input || typeof input !== 'object') {
      return error(400, 'INVALID_PAYLOAD', 'Invalid lifecycle payload.');
    }
    if (!validId(input.operationId)) {
      return error(400, 'INVALID_OPERATION_ID', 'A valid operationId is required.');
    }
    if (!input.action || !['pause', 'resume', 'archive', 'restore', 'delete'].includes(input.action)) {
      return error(400, 'INVALID_ACTION', 'action must be pause, resume, archive, restore, or delete.');
    }

    const resolved = await resolveClassAndAuthorizeOwner({
      db,
      classId,
      actorUid: uid,
      actorRole: actor.role,
      suppliedOwnerUid: url.searchParams.get('ownerUid') ?? input.ownerUid ?? null,
    });
    if (!resolved.ok) return resolved.response;
    const { cls, ownerUid } = resolved;

    const payloadHash = await computePayloadHash({
      kind: 'class_lifecycle',
      classId,
      ownerUid,
      action: input.action,
      override: input.override === true,
    });
    const receiptPath = operationPath(ownerUid, input.operationId);
    const existingReceipt = await db.read<ScheduleOperationReceipt | null>(receiptPath);
    if (existingReceipt) {
      if (existingReceipt.kind !== 'class_lifecycle' || existingReceipt.payloadHash !== payloadHash) {
        return error(409, 'IDEMPOTENCY_CONFLICT', 'This operationId was already used with a different request.');
      }
      if (existingReceipt.phase === 'committed' && existingReceipt.response) {
        return json(existingReceipt.response, existingReceipt.responseStatus ?? 200);
      }
    }

    const storedStatus = normalizeClassStatus(cls.status, Boolean(cls.term));
    const effectiveStatus = getEffectiveClassStatus(cls, now);
    const action = input.action;

    const validTransition =
      (action === 'pause' && storedStatus === 'active' && effectiveStatus === 'active')
      || (action === 'resume' && storedStatus === 'paused')
      || (action === 'archive' && (storedStatus === 'active' || storedStatus === 'paused' || storedStatus === 'completed'))
      || (action === 'restore' && storedStatus === 'archived')
      || (action === 'delete' && storedStatus !== 'deleted');

    if (!validTransition) {
      return error(
        409,
        'INVALID_STATE_TRANSITION',
        `Cannot perform "${action}" on a class in "${effectiveStatus}" status.`,
      );
    }

    const fence1 = await readRestoreFence(db);
    if (fence1.restoring) return restoringError();

    if (action === 'pause' || action === 'archive') {
      const nextStatus: ClassStatus = action === 'pause' ? 'paused' : 'archived';
      const tsField = action === 'pause' ? 'pausedAtMs' : 'archivedAtMs';
      const responseBody = {
        classId,
        action,
        status: nextStatus,
        [tsField]: now,
        materializedOffCount: 0,
        updatedAtMs: now,
      };
      ensureBudgetBeforeWrite(db, 2);
      const fence2 = await readRestoreFence(db);
      if (fence2.restoring || fence2.epoch !== fence1.epoch) return restoringError();

      await patchRoot(db, {
        [`classes/${classId}/status`]: nextStatus,
        [`classes/${classId}/${tsField}`]: now,
        [`classes/${classId}/updatedAt`]: now,
        [receiptPath]: {
          operationId: input.operationId,
          ownerUid,
          kind: 'class_lifecycle',
          payloadHash,
          phase: 'committed',
          classId,
          response: responseBody,
          responseStatus: 200,
          createdAtMs: now,
          updatedAtMs: now,
        } satisfies ScheduleOperationReceipt,
      });
      return json(responseBody, 200);
    }

    if (action === 'delete') {
      const responseBody = {
        classId,
        action: 'delete',
        status: 'deleted' as ClassStatus,
        updatedAtMs: now,
      };
      ensureBudgetBeforeWrite(db, 2);
      const fence2 = await readRestoreFence(db);
      if (fence2.restoring || fence2.epoch !== fence1.epoch) return restoringError();

      const patchUpdates: Record<string, unknown> = {
        [`classes/${classId}/status`]: 'deleted',
        [`classes/${classId}/updatedAt`]: now,
        [receiptPath]: {
          operationId: input.operationId,
          ownerUid,
          kind: 'class_lifecycle',
          payloadHash,
          phase: 'committed',
          classId,
          response: responseBody,
          responseStatus: 200,
          createdAtMs: now,
          updatedAtMs: now,
        } satisfies ScheduleOperationReceipt,
      };
      for (const sid of getAllClassStudentIdsForCleanup(cls)) {
        patchUpdates[`student_classes/${sid}/${classId}`] = null;
      }
      // Deliberately leave game_sessions/{classId} untouched
      await patchRoot(db, patchUpdates);
      return json(responseBody, 200);
    }

    // resume or restore: materialize off exceptions across [pausedAtMs/archivedAtMs, min(nowMs, term.endAtMs))
    const [{ events, etag }, attendanceMap, teacherClasses] = await Promise.all([
      db.snapshot(ownerUid),
      db.read<Record<string, ClassAttendance> | null>('class_attendance/' + classId),
      readClassesByTeacher(db, ownerUid),
    ]);

    const classEvents: TeacherScheduleEvent[] = [];
    const otherEvents: Calendar = {};
    for (const [evId, ev] of Object.entries(events)) {
      if (ev && ev.classSchedule?.classId === classId) {
        classEvents.push(ev);
      } else if (ev) {
        otherEvents[evId] = ev;
      }
    }

    const attendedOccurrenceIds = Object.entries(attendanceMap ?? {})
      .filter(([, doc]) => Boolean(doc))
      .map(([occId]) => occId);

    const pausedOrArchivedAtMs =
      action === 'resume'
        ? (typeof cls.pausedAtMs === 'number' ? cls.pausedAtMs : now)
        : (typeof cls.archivedAtMs === 'number' ? cls.archivedAtMs : now);
    const termEndAtMs = cls.term?.endAtMs ?? Number.POSITIVE_INFINITY;

    const plan = planLifecyclePauseRestoreOffExceptions({
      action,
      classEvents,
      pausedOrArchivedAtMs,
      nowMs: now,
      termEndAtMs,
      attendedOccurrenceIds,
    });

    const nextStatus: ClassStatus = plan.transitionToCompleted ? 'completed' : 'active';

    // When returning to active, verify teacher self-overlap & cross-teacher student overlap
    if (nextStatus === 'active') {
      const upcomingClassOccs = buildScheduleOccurrences(plan.nextClassEvents, now).filter(
        (o) => !o.isPast && !o.canceled,
      );
      const activeOtherEvents = filterActiveTeacherEventsForOverlap(
        Object.values(otherEvents),
        teacherClasses,
        now,
        classId,
      );
      const teacherCalendar = buildScheduleOccurrences(activeOtherEvents, now);
      for (const occ of upcomingClassOccs) {
        const conflict = findTeacherOverlap(occ, teacherCalendar);
        if (conflict) {
          return error(
            409,
            'OVERLAP_CONFLICT',
            `Resuming this class overlaps with "${conflict.title}" on ${conflict.localDate}. Edit the timetable first.`,
          );
        }
      }

      const memberIds = getActiveClassStudentIds(cls);
      if (memberIds.length > 0 && input.override !== true) {
        const conflicts = await findCrossTeacherStudentConflicts({
          db,
          ownerUid,
          proposedOccurrences: upcomingClassOccs,
          memberSet: new Set(memberIds),
          now,
          stopAtFirst: true,
        });
        if (conflicts.length > 0) {
          const first = conflicts[0];
          return error(
            409,
            'SHARED_CONFLICT',
            `A student also has "${first.otherTitle}" with ${first.otherTeacherName} on ${first.localDate}.`,
            { conflicts },
          );
        }
      }
    }

    ensureBudgetBeforeWrite(db, plan.updatedEvents.length > 0 ? 3 : 2);
    const fence2 = await readRestoreFence(db);
    if (fence2.restoring || fence2.epoch !== fence1.epoch) return restoringError();

    if (plan.updatedEvents.length > 0) {
      const nextEventsMap: Calendar = { ...otherEvents };
      for (const ev of plan.nextClassEvents) {
        nextEventsMap[ev.eventId] = ev;
      }
      const swapped = await db.put('teacher_schedules/events/' + ownerUid, nextEventsMap, etag);
      if (!swapped) return staleOperation();
    }

    const clearField = action === 'resume' ? 'pausedAtMs' : 'archivedAtMs';
    const responseBody = {
      classId,
      action,
      status: nextStatus,
      materializedOffCount: plan.materializedExceptions.length,
      materializedOccurrenceIds: plan.materializedExceptions.map((m) => m.occurrenceId),
      updatedAtMs: now,
    };

    await patchRoot(db, {
      [`classes/${classId}/status`]: nextStatus,
      [`classes/${classId}/${clearField}`]: null,
      [`classes/${classId}/updatedAt`]: now,
      [receiptPath]: {
        operationId: input.operationId,
        ownerUid,
        kind: 'class_lifecycle',
        payloadHash,
        phase: 'committed',
        classId,
        response: responseBody,
        responseStatus: 200,
        createdAtMs: now,
        updatedAtMs: now,
      } satisfies ScheduleOperationReceipt,
    });

    return json(responseBody, 200);
  }

  // =========================================================================
  // Route 11: POST /schedule/classes/:classId/extend
  // =========================================================================
  const extendMatch = method === 'POST' && /^\/schedule\/classes\/([^/]+)\/extend$/u.exec(path);
  if (extendMatch) {
    const classId = decodeURIComponent(extendMatch[1]);
    const input = await request
      .json<{
        operationId?: string;
        ownerUid?: string;
        preset?: ClassTermPresetInput;
        customEndDate?: string;
        extendLinkedCourses?: boolean;
        notifyStudents?: boolean;
        override?: boolean;
      }>()
      .catch(() => null);

    if (!input || typeof input !== 'object') {
      return error(400, 'INVALID_PAYLOAD', 'Invalid extension payload.');
    }
    if (!validId(input.operationId)) {
      return error(400, 'INVALID_OPERATION_ID', 'A valid operationId is required.');
    }

    const resolved = await resolveClassAndAuthorizeOwner({
      db,
      classId,
      actorUid: uid,
      actorRole: actor.role,
      suppliedOwnerUid: url.searchParams.get('ownerUid') ?? input.ownerUid ?? null,
    });
    if (!resolved.ok) return resolved.response;
    const { cls, ownerUid } = resolved;

    const payloadHash = await computePayloadHash({
      kind: 'class_extend',
      classId,
      ownerUid,
      preset: input.preset ?? null,
      customEndDate: input.customEndDate ?? null,
      extendLinkedCourses: input.extendLinkedCourses === true,
      notifyStudents: input.notifyStudents ?? true,
      override: input.override === true,
    });
    const receiptPath = operationPath(ownerUid, input.operationId);
    const existingReceipt = await db.read<ScheduleOperationReceipt | null>(receiptPath);
    if (existingReceipt) {
      if (existingReceipt.kind !== 'class_extend' || existingReceipt.payloadHash !== payloadHash) {
        return error(409, 'IDEMPOTENCY_CONFLICT', 'This operationId was already used with a different request.');
      }
      if (existingReceipt.phase === 'committed' && existingReceipt.response) {
        return json(existingReceipt.response, existingReceipt.responseStatus ?? 200);
      }
    }

    if (!cls.term) {
      return error(400, 'MISSING_TERM', 'This class does not have a schedule term to extend.');
    }

    const fence1 = await readRestoreFence(db);
    if (fence1.restoring) return restoringError();

    const [{ events, etag }, teacherClasses] = await Promise.all([
      db.snapshot(ownerUid),
      readClassesByTeacher(db, ownerUid),
    ]);

    const classEvents: TeacherScheduleEvent[] = [];
    const otherEvents: Calendar = {};
    for (const [evId, ev] of Object.entries(events)) {
      if (ev && ev.classSchedule?.classId === classId) {
        classEvents.push(ev);
      } else if (ev) {
        otherEvents[evId] = ev;
      }
    }

    const plan = planClassTermExtension({
      classId,
      className: cls.name ?? classId,
      teacherId: ownerUid,
      currentStatus: cls.status,
      oldTerm: cls.term,
      existingClassEvents: classEvents,
      preset: input.preset,
      customEndDate: input.customEndDate,
      notifyStudents: input.notifyStudents ?? true,
      nowMs: now,
    });
    if (!plan.ok) {
      return error(plan.code === 'CLASS_NOT_EXTENDABLE' ? 409 : 400, plan.code, plan.message);
    }

    // Check overlaps for newly added sessions when resulting class status is active
    const addedOccurrences = buildScheduleOccurrences(plan.nextAllClassEvents, now).filter(
      (o) => !o.isPast && !o.canceled && o.localDate >= plan.effectiveFrom,
    );
    const memberIds = getActiveClassStudentIds(cls);

    if (plan.nextStatus === 'active' && addedOccurrences.length > 0) {
      const activeOtherEvents = filterActiveTeacherEventsForOverlap(
        Object.values(otherEvents),
        teacherClasses,
        now,
        classId,
      );
      const teacherCalendar = buildScheduleOccurrences(activeOtherEvents, now);
      for (const occ of addedOccurrences) {
        const conflict = findTeacherOverlap(occ, teacherCalendar);
        if (conflict) {
          return error(
            409,
            'OVERLAP_CONFLICT',
            `Extending this class overlaps with "${conflict.title}" on ${conflict.localDate}.`,
          );
        }
      }

      if (memberIds.length > 0 && input.override !== true) {
        const conflicts = await findCrossTeacherStudentConflicts({
          db,
          ownerUid,
          proposedOccurrences: addedOccurrences,
          memberSet: new Set(memberIds),
          now,
          stopAtFirst: true,
        });
        if (conflicts.length > 0) {
          const first = conflicts[0];
          return error(
            409,
            'SHARED_CONFLICT',
            `A student also has "${first.otherTitle}" with ${first.otherTeacherName} on ${first.localDate}.`,
            { conflicts },
          );
        }
      }
    }

    // Optional atomic linked-course extension
    let expiringLinks: ClassCourseLinkRecord[] = [];
    let matchingEnrollments: ClassCourseEnrollmentRecord[] = [];
    if (input.extendLinkedCourses === true) {
      const links = await readClassCourseLinks(db, classId);
      expiringLinks = links.filter(
        (link) => typeof link.expiresAt === 'number' && link.expiresAt > 0 && link.expiresAt < plan.term.endAtMs,
      );
      if (expiringLinks.length > 0) {
        const expiringCourseIds = expiringLinks.map((l) => l.courseId);
        const expiringCourseSet = new Set(expiringCourseIds);
        const enrollments = await readClassCourseEnrollments(db, classId, expiringCourseIds);
        matchingEnrollments = enrollments.filter(
          (e) =>
            e.sourceClassId === classId
            && expiringCourseSet.has(e.courseId)
            && (e.status === 'active' || e.status === 'expired'),
        );
      }
    }

    const rootPatch: Record<string, unknown> = {
      [`classes/${classId}/term`]: plan.term,
      [`classes/${classId}/status`]: plan.nextStatus,
      [`classes/${classId}/updatedAt`]: now,
    };

    for (const link of expiringLinks) {
      rootPatch[`class_course_links/${link.id}/expiresAt`] = plan.term.endAtMs;
    }
    for (const enr of matchingEnrollments) {
      rootPatch[`course_enrollments/${enr.id}/expiresAt`] = plan.term.endAtMs;
      if (enr.status === 'expired') {
        rootPatch[`course_enrollments/${enr.id}/status`] = 'active';
      }
    }

    let notifySummary: NotifyManyResult = { notifiedCount: 0, skippedCount: 0, deferredCount: 0 };
    if (input.notifyStudents !== false && memberIds.length > 0 && addedOccurrences.length > 0) {
      const firstAdded = [...addedOccurrences].sort((a, b) => a.startAtMs - b.startAtMs)[0];
      notifySummary = await notifyMany(
        db,
        memberIds,
        [{ item: firstAdded, action: 'updated', time: now }],
        { patchTarget: rootPatch, reserveSubrequests: 4 },
      );
    }

    ensureBudgetBeforeWrite(db, 3);
    const fence2 = await readRestoreFence(db);
    if (fence2.restoring || fence2.epoch !== fence1.epoch) return restoringError();

    const nextEventsMap: Calendar = { ...otherEvents };
    for (const ev of plan.nextAllClassEvents) {
      nextEventsMap[ev.eventId] = ev;
    }
    const swapped = await db.put('teacher_schedules/events/' + ownerUid, nextEventsMap, etag);
    if (!swapped) return staleOperation();

    const responseBody = {
      classId,
      status: plan.nextStatus,
      term: plan.term,
      effectiveFrom: plan.effectiveFrom,
      addedSessionCount: plan.addedSessionCount,
      extendedCourseLinksCount: expiringLinks.length,
      extendedCourseEnrollmentsCount: matchingEnrollments.length,
      notifications: notifySummary,
    };
    rootPatch[receiptPath] = {
      operationId: input.operationId,
      ownerUid,
      kind: 'class_extend',
      payloadHash,
      phase: 'committed',
      classId,
      response: responseBody,
      responseStatus: 200,
      createdAtMs: now,
      updatedAtMs: now,
    } satisfies ScheduleOperationReceipt;

    await patchRoot(db, rootPatch);
    return json(responseBody, 200);
  }

  // =========================================================================
  // Route 12: POST /schedule/classes/:classId/exceptions
  // =========================================================================
  const exceptionsMatch =
    method === 'POST' && /^\/schedule\/classes\/([^/]+)\/exceptions$/u.exec(path);
  if (exceptionsMatch) {
    const classId = decodeURIComponent(exceptionsMatch[1]);
    const input = await request
      .json<{
        operationId?: string;
        ownerUid?: string;
        action?: ScheduleExceptionAction;
        occurrenceId?: string;
        localDate?: string;
        startMinute?: number;
        durationMinutes?: number;
        title?: string;
        reason?: string;
        pairedMakeup?: PairedMakeupInput;
        keepMakeup?: boolean;
        linkedOriginalOccurrenceId?: string;
        linkedOriginalDate?: string;
        notifyStudents?: boolean;
        override?: boolean;
      }>()
      .catch(() => null);

    if (!input || typeof input !== 'object') {
      return error(400, 'INVALID_PAYLOAD', 'Invalid exception payload.');
    }
    if (!validId(input.operationId)) {
      return error(400, 'INVALID_OPERATION_ID', 'A valid operationId is required.');
    }
    if (!input.action) {
      return error(400, 'INVALID_EXCEPTION_INPUT', 'Exception action is required.');
    }

    const resolved = await resolveClassAndAuthorizeOwner({
      db,
      classId,
      actorUid: uid,
      actorRole: actor.role,
      suppliedOwnerUid: url.searchParams.get('ownerUid') ?? input.ownerUid ?? null,
    });
    if (!resolved.ok) return resolved.response;
    const { cls, ownerUid } = resolved;

    const storedStatus = normalizeClassStatus(cls.status, Boolean(cls.term));
    if (storedStatus === 'archived' || storedStatus === 'deleted') {
      return error(409, 'CLASS_NOT_EDITABLE', `Cannot modify exceptions on an "${storedStatus}" class.`);
    }

    const payloadHash = await computePayloadHash({
      kind: 'class_exception',
      classId,
      ownerUid,
      action: input.action,
      occurrenceId: input.occurrenceId,
      localDate: input.localDate,
      startMinute: input.startMinute,
      durationMinutes: input.durationMinutes,
      title: input.title,
      reason: input.reason,
      pairedMakeup: input.pairedMakeup,
      keepMakeup: input.keepMakeup === true,
      linkedOriginalOccurrenceId: input.linkedOriginalOccurrenceId,
      linkedOriginalDate: input.linkedOriginalDate,
      notifyStudents: input.notifyStudents,
      override: input.override === true,
    });
    const receiptPath = operationPath(ownerUid, input.operationId);
    const existingReceipt = await db.read<ScheduleOperationReceipt | null>(receiptPath);
    if (existingReceipt) {
      if (existingReceipt.kind !== 'class_exception' || existingReceipt.payloadHash !== payloadHash) {
        return error(409, 'IDEMPOTENCY_CONFLICT', 'This operationId was already used with a different request.');
      }
      if (existingReceipt.phase === 'committed' && existingReceipt.response) {
        return json(existingReceipt.response, existingReceipt.responseStatus ?? 200);
      }
    }

    const fence1 = await readRestoreFence(db);
    if (fence1.restoring) return restoringError();

    const [{ events, etag }, attendanceMap, teacherClasses] = await Promise.all([
      db.snapshot(ownerUid),
      db.read<Record<string, ClassAttendance> | null>('class_attendance/' + classId),
      readClassesByTeacher(db, ownerUid),
    ]);

    const classEvents: TeacherScheduleEvent[] = [];
    const otherEvents: Calendar = {};
    for (const [evId, ev] of Object.entries(events)) {
      if (ev && ev.classSchedule?.classId === classId) {
        classEvents.push(ev);
      } else if (ev) {
        otherEvents[evId] = ev;
      }
    }

    const attendedOccurrenceIds: string[] = [];
    const rollCallTakenOccurrenceIds: string[] = [];
    for (const [occId, doc] of Object.entries(attendanceMap ?? {})) {
      if (!doc || typeof doc !== 'object') continue;
      const hasRecords = Object.keys(doc.records ?? {}).length > 0;
      if (doc.rollCallTaken === true || hasRecords) {
        attendedOccurrenceIds.push(occId);
      }
      if (doc.rollCallTaken === true) {
        rollCallTakenOccurrenceIds.push(occId);
      }
    }

    const result = validateExceptionOperation({
      action: input.action,
      classId,
      className: cls.name ?? classId,
      teacherId: ownerUid,
      classEvents,
      occurrenceId: input.occurrenceId,
      localDate: input.localDate,
      startMinute: input.startMinute,
      durationMinutes: input.durationMinutes,
      title: input.title,
      reason: input.reason,
      pairedMakeup: input.pairedMakeup,
      keepMakeup: input.keepMakeup,
      linkedOriginalOccurrenceId: input.linkedOriginalOccurrenceId,
      linkedOriginalDate: input.linkedOriginalDate,
      attendedOccurrenceIds,
      rollCallTakenOccurrenceIds,
      notifyStudents: input.notifyStudents,
      nowMs: now,
    });

    if (!result.ok) {
      const status =
        result.code === 'OCCURRENCE_NOT_FOUND'
          ? 404
          : result.code === 'INVALID_EXCEPTION_INPUT'
            ? 400
            : 409;
      return error(status, result.code, result.message, {
        ...(result.linkedMakeupEventId ? { linkedMakeupEventId: result.linkedMakeupEventId } : {}),
        ...(result.linkedMakeupOccurrenceId ? { linkedMakeupOccurrenceId: result.linkedMakeupOccurrenceId } : {}),
      });
    }

    // Teacher self-overlap across OTHER events in teacher's calendar (hard block)
    const activeAffected = result.affectedOccurrences.filter((o) => !o.canceled);
    if (activeAffected.length > 0) {
      const activeOtherEvents = filterActiveTeacherEventsForOverlap(
        Object.values(otherEvents),
        teacherClasses,
        now,
        classId,
      );
      const teacherCalendar = buildScheduleOccurrences(activeOtherEvents, now);
      for (const occ of activeAffected) {
        const conflict = findTeacherOverlap(occ, teacherCalendar);
        if (conflict) {
          return error(
            409,
            'OVERLAP_CONFLICT',
            `This session overlaps with "${conflict.title}" on ${conflict.localDate}.`,
          );
        }
      }
    }

    // Cross-teacher student overlap (soft warning unless override === true)
    const memberIds = getActiveClassStudentIds(cls);
    if (activeAffected.length > 0 && memberIds.length > 0 && input.override !== true) {
      const conflicts = await findCrossTeacherStudentConflicts({
        db,
        ownerUid,
        proposedOccurrences: activeAffected,
        memberSet: new Set(memberIds),
        now,
        stopAtFirst: true,
      });
      if (conflicts.length > 0) {
        const first = conflicts[0];
        return error(
          409,
          'SHARED_CONFLICT',
          `A student also has "${first.otherTitle}" with ${first.otherTeacherName} on ${first.localDate}.`,
          { conflicts },
        );
      }
    }

    const rootPatch: Record<string, unknown> = {};
    const notifyPlans = result.notificationPlans
      .filter((plan) => (input.notifyStudents !== undefined ? input.notifyStudents : plan.defaultNotifyStudents))
      .map((plan) => ({ item: plan.occurrence, action: plan.action, time: now }));

    const notifySummary = notifyPlans.length > 0 && memberIds.length > 0
      ? await notifyMany(db, memberIds, notifyPlans, { patchTarget: rootPatch, reserveSubrequests: 4 })
      : { notifiedCount: 0, skippedCount: 0, deferredCount: 0 };

    ensureBudgetBeforeWrite(db, 3);
    const fence2 = await readRestoreFence(db);
    if (fence2.restoring || fence2.epoch !== fence1.epoch) return restoringError();

    const nextEventsMap: Calendar = { ...otherEvents };
    for (const ev of result.nextAllClassEvents) {
      nextEventsMap[ev.eventId] = ev;
    }
    const swapped = await db.put('teacher_schedules/events/' + ownerUid, nextEventsMap, etag);
    if (!swapped) return staleOperation();

    const responseBody = {
      classId,
      action: input.action,
      affectedOccurrences: result.affectedOccurrences,
      createdEvents: result.createdEvents,
      updatedEvents: result.updatedEvents,
      notifications: notifySummary,
    };
    rootPatch[receiptPath] = {
      operationId: input.operationId,
      ownerUid,
      kind: 'class_exception',
      payloadHash,
      phase: 'committed',
      classId,
      response: responseBody,
      responseStatus: 200,
      createdAtMs: now,
      updatedAtMs: now,
    } satisfies ScheduleOperationReceipt;

    await patchRoot(db, rootPatch);
    return json(responseBody, 200);
  }

  // =========================================================================
  // Route 13: GET /attendance/classes/:classId
  // =========================================================================
  const getAttendanceMatch = method === 'GET' && /^\/attendance\/classes\/([^/]+)$/u.exec(path);
  if (getAttendanceMatch) {
    const classId = decodeURIComponent(getAttendanceMatch[1]);
    const resolved = await resolveClassAndAuthorizeOwner({
      db,
      classId,
      actorUid: uid,
      actorRole: actor.role,
      suppliedOwnerUid: url.searchParams.get('ownerUid'),
    });
    if (!resolved.ok) return resolved.response;
    const { cls, ownerUid } = resolved;

    const [events, attendanceMap, historyMap, lessonNotesMap] = await Promise.all([
      db.read<Calendar | null>('teacher_schedules/events/' + ownerUid),
      db.read<Record<string, ClassAttendance> | null>('class_attendance/' + classId),
      db.read<Record<string, unknown> | null>('teacher_schedules/history'),
      db.read<Record<string, LessonNote> | null>(lessonNotesClassPath(classId)),
    ]);

    const classEvents = Object.values(events ?? {}).filter((e) => e && e.classSchedule?.classId === classId);
    const occurrences = buildScheduleOccurrences(classEvents, now, { includeCanceled: true });
    const ledger = buildClassAttendanceLedger({
      classId,
      className: cls.name ?? classId,
      occurrences,
      attendanceByOccurrenceId: attendanceMap ?? {},
      historyByOccurrenceId: historyMap ?? {},
      currentClassStudents: cls.students,
      lessonNotesByOccurrenceId: lessonNotesMap ?? {},
      nowMs: now,
    });
    return json(ledger, 200);
  }

  // =========================================================================
  // Route 14: PUT /attendance/classes/:classId/:occurrenceId
  // =========================================================================
  const putAttendanceMatch =
    method === 'PUT' && /^\/attendance\/classes\/([^/]+)\/([^/]+)$/u.exec(path);
  if (putAttendanceMatch) {
    const classId = decodeURIComponent(putAttendanceMatch[1]);
    const occurrenceId = decodeURIComponent(putAttendanceMatch[2]);
    if (!validId(occurrenceId)) {
      return error(400, 'INVALID_OCCURRENCE_ID', 'Invalid occurrenceId.');
    }

    const input = await request
      .json<{
        operationId?: string;
        ownerUid?: string;
        expectedUpdatedAtMs?: number | null;
        records?: Record<string, AttendanceRecordDraftInput>;
        includeLateJoinerIds?: string[];
        rollCallTaken?: boolean;
      }>()
      .catch(() => null);

    if (!input || typeof input !== 'object') {
      return error(400, 'INVALID_PAYLOAD', 'Invalid attendance payload.');
    }
    if (!validId(input.operationId)) {
      return error(400, 'INVALID_OPERATION_ID', 'A valid operationId is required.');
    }
    if (!input.records || typeof input.records !== 'object' || Array.isArray(input.records)) {
      return error(400, 'INVALID_RECORDS', 'records map is required.');
    }
    if (typeof input.rollCallTaken !== 'boolean') {
      return error(400, 'INVALID_ROLL_CALL', 'rollCallTaken boolean is required.');
    }

    const resolved = await resolveClassAndAuthorizeOwner({
      db,
      classId,
      actorUid: uid,
      actorRole: actor.role,
      suppliedOwnerUid: url.searchParams.get('ownerUid') ?? input.ownerUid ?? null,
    });
    if (!resolved.ok) return resolved.response;
    const { cls, ownerUid } = resolved;

    const storedStatus = normalizeClassStatus(cls.status, Boolean(cls.term));
    if (storedStatus === 'archived' || storedStatus === 'deleted') {
      return error(409, 'CLASS_NOT_EDITABLE', `Cannot update attendance for an "${storedStatus}" class.`);
    }

    const payloadHash = await computePayloadHash({
      kind: 'class_attendance_put',
      classId,
      occurrenceId,
      ownerUid,
      expectedUpdatedAtMs: input.expectedUpdatedAtMs,
      records: input.records,
      includeLateJoinerIds: input.includeLateJoinerIds ?? [],
      rollCallTaken: input.rollCallTaken,
    });
    const receiptPath = operationPath(ownerUid, input.operationId);
    const existingReceipt = await db.read<ScheduleOperationReceipt | null>(receiptPath);
    if (existingReceipt) {
      if (existingReceipt.kind !== 'class_attendance_put' || existingReceipt.payloadHash !== payloadHash) {
        return error(409, 'IDEMPOTENCY_CONFLICT', 'This operationId was already used with a different request.');
      }
      if (existingReceipt.phase === 'committed' && existingReceipt.response) {
        return json(existingReceipt.response, existingReceipt.responseStatus ?? 200);
      }
    }

    const fence1 = await readRestoreFence(db);
    if (fence1.restoring) return restoringError();

    const [events, existingAttendance, historySnap] = await Promise.all([
      db.read<Calendar | null>('teacher_schedules/events/' + ownerUid),
      db.read<ClassAttendance | null>(`class_attendance/${classId}/${occurrenceId}`),
      typeof db.readVersioned === 'function'
        ? db.readVersioned<unknown>(historyPath(occurrenceId))
        : db.read<unknown>(historyPath(occurrenceId)).then((value) => ({ value, etag: undefined as string | undefined })),
    ]);

    const classEvents = Object.values(events ?? {}).filter((e) => e && e.classSchedule?.classId === classId);
    const occurrence = buildScheduleOccurrences(classEvents, now, { includeCanceled: true }).find(
      (o) => o.occurrenceId === occurrenceId,
    );
    if (!occurrence) {
      return error(404, 'OCCURRENCE_NOT_FOUND', 'Class session occurrence not found.');
    }

    if (input.expectedUpdatedAtMs !== undefined) {
      const actualUpdatedAt = existingAttendance?.updatedAtMs ?? null;
      if (input.expectedUpdatedAtMs !== actualUpdatedAt) {
        return staleOperation('Attendance was updated by another request. Refresh and try again.');
      }
    }

    const validation = validateAttendanceWrite({
      classId,
      occurrence,
      nowMs: now,
      records: input.records,
      rollCallTaken: input.rollCallTaken,
      includeLateJoinerIds: input.includeLateJoinerIds,
      historyIds: historySnap.value,
      existingAttendance,
      currentClassStudents: cls.students,
      actorUid: uid,
    });
    if (!validation.valid) {
      const status = validation.code === 'SESSION_CANCELED' ? 409 : 400;
      return error(status, validation.code, validation.message);
    }

    ensureBudgetBeforeWrite(db, validation.shouldOverwriteStaleHistorySentinel ? 3 : 2);
    const fence2 = await readRestoreFence(db);
    if (fence2.restoring || fence2.epoch !== fence1.epoch) return restoringError();

    let overwroteStaleHistory = false;
    const rootPatch: Record<string, unknown> = {
      [`class_attendance/${classId}/${occurrenceId}`]: validation.attendance,
    };

    if (validation.shouldOverwriteStaleHistorySentinel && validation.snapshotMemberIds.length > 0) {
      if (historySnap.etag) {
        overwroteStaleHistory = await db.put(
          historyPath(occurrenceId),
          validation.snapshotMemberIds,
          historySnap.etag,
        );
      } else {
        rootPatch[historyPath(occurrenceId)] = validation.snapshotMemberIds;
        overwroteStaleHistory = true;
      }
    }

    const responseBody = {
      classId,
      occurrenceId,
      attendance: validation.attendance,
      overwroteStaleHistory,
    };
    rootPatch[receiptPath] = {
      operationId: input.operationId,
      ownerUid,
      kind: 'class_attendance_put',
      payloadHash,
      phase: 'committed',
      classId,
      response: responseBody,
      responseStatus: 200,
      createdAtMs: now,
      updatedAtMs: now,
    } satisfies ScheduleOperationReceipt;

    await patchRoot(db, rootPatch);
    return json(responseBody, 200);
  }

  // =========================================================================
  // Route 16b: PUT /schedule/classes/:classId/lesson-notes/:occurrenceId
  // =========================================================================
  const putLessonNoteMatch =
    method === 'PUT' && /^\/schedule\/classes\/([^/]+)\/lesson-notes\/([^/]+)$/u.exec(path);
  if (putLessonNoteMatch) {
    const classId = decodeURIComponent(putLessonNoteMatch[1]);
    const occurrenceId = decodeURIComponent(putLessonNoteMatch[2]);
    if (!validId(occurrenceId)) {
      return error(400, 'INVALID_OCCURRENCE_ID', 'Invalid occurrenceId.');
    }

    const input = await request
      .json<{ operationId?: string; ownerUid?: string; text?: string }>()
      .catch(() => null);
    if (!input || typeof input !== 'object') {
      return error(400, 'INVALID_PAYLOAD', 'Invalid lesson note payload.');
    }
    if (!validId(input.operationId)) {
      return error(400, 'INVALID_OPERATION_ID', 'A valid operationId is required.');
    }
    if (typeof input.text !== 'string' || input.text.length > 2000) {
      return error(400, 'INVALID_LESSON_NOTE', 'Lesson note text must be a string up to 2000 characters.');
    }

    const resolved = await resolveClassAndAuthorizeOwner({
      db,
      classId,
      actorUid: uid,
      actorRole: actor.role,
      suppliedOwnerUid: url.searchParams.get('ownerUid') ?? input.ownerUid ?? null,
    });
    if (!resolved.ok) return resolved.response;
    const { cls, ownerUid } = resolved;

    const storedStatus = normalizeClassStatus(cls.status, Boolean(cls.term));
    if (storedStatus === 'archived' || storedStatus === 'deleted') {
      return error(409, 'CLASS_NOT_EDITABLE', `Cannot edit lesson notes on an "${storedStatus}" class.`);
    }

    const trimmedText = input.text.trim();
    const payloadHash = await computePayloadHash({
      kind: 'class_lesson_note_put',
      classId,
      occurrenceId,
      ownerUid,
      text: trimmedText,
    });
    const receiptPath = operationPath(ownerUid, input.operationId);
    const existingReceipt = await db.read<ScheduleOperationReceipt | null>(receiptPath);
    if (existingReceipt) {
      if (existingReceipt.kind !== 'class_lesson_note_put' || existingReceipt.payloadHash !== payloadHash) {
        return error(409, 'IDEMPOTENCY_CONFLICT', 'This operationId was already used with a different request.');
      }
      if (existingReceipt.phase === 'committed' && existingReceipt.response) {
        return json(existingReceipt.response, existingReceipt.responseStatus ?? 200);
      }
    }

    const fence1 = await readRestoreFence(db);
    if (fence1.restoring) return restoringError();

    const events = (await db.read<Calendar | null>('teacher_schedules/events/' + ownerUid)) ?? {};
    const classEvents = Object.values(events).filter((e) => e && e.classSchedule?.classId === classId);
    const occurrence = buildScheduleOccurrences(classEvents, now, { includeCanceled: true }).find(
      (o) => o.occurrenceId === occurrenceId,
    );
    if (!occurrence) {
      return error(404, 'OCCURRENCE_NOT_FOUND', 'Class session occurrence not found.');
    }
    if (occurrence.canceled === true || occurrence.exceptionKind === 'off') {
      return error(409, 'SESSION_CANCELED', 'Cannot edit lesson note on a canceled day-off session.');
    }

    ensureBudgetBeforeWrite(db, 2);
    const fence2 = await readRestoreFence(db);
    if (fence2.restoring || fence2.epoch !== fence1.epoch) return restoringError();

    const lessonNote: LessonNote | null = trimmedText
      ? {
          occurrenceId,
          classId,
          text: trimmedText,
          updatedAtMs: now,
          updatedBy: uid,
        }
      : null;

    const responseBody = { classId, occurrenceId, lessonNote };
    await patchRoot(db, {
      [`${lessonNotesClassPath(classId)}/${occurrenceId}`]: lessonNote,
      [receiptPath]: {
        operationId: input.operationId,
        ownerUid,
        kind: 'class_lesson_note_put',
        payloadHash,
        phase: 'committed',
        classId,
        response: responseBody,
        responseStatus: 200,
        createdAtMs: now,
        updatedAtMs: now,
      } satisfies ScheduleOperationReceipt,
    });
    return json(responseBody, 200);
  }

  // =========================================================================
  // Routes 2 & 3: POST /schedule/events & PATCH /schedule/events/:eventId
  // =========================================================================
  const match = method === 'PATCH' && /^\/schedule\/events\/([\w-]+)$/u.exec(path);
  if (!match && !(method === 'POST' && path === '/schedule/events')) {
    return error(404, 'NOT_FOUND', 'Unknown schedule endpoint.');
  }

  const { events, etag } = await db.snapshot(uid);
  const existing = Object.values(events);
  const previous = match && Object.hasOwn(events, match[1]) ? events[match[1]] : undefined;
  if (match && previous?.teacherId !== uid) return denied();

  // Hard guard: NEVER allow generic PATCH /schedule/events/:eventId on a class-owned event
  if (previous?.classSchedule) {
    return error(409, 'CLASS_OWNED', 'Class timetable sessions must be edited from the class schedule.');
  }

  const input = await request
    .json<
      Partial<TeacherScheduleEvent> & {
        operationId?: string;
        override?: boolean;
        scope?: (typeof SCHEDULE_RECURRENCE_SCOPES)[number];
        occurrenceId?: string;
        expectedUpdatedAtMs?: number;
      }
    >()
    .catch(() => null);
  if (!input || typeof input !== 'object') return invalid();
  if (input.classSchedule !== undefined) return invalid('Class timetable events must be created via class routes.');

  // Optional operationId idempotency support on generic event routes
  let genericReceiptPath: string | null = null;
  let genericPayloadHash: string | null = null;
  if (input.operationId !== undefined) {
    if (!validId(input.operationId)) {
      return error(400, 'INVALID_OPERATION_ID', 'A valid operationId is required.');
    }
    genericReceiptPath = operationPath(uid, input.operationId);
    genericPayloadHash = await computePayloadHash({
      kind: previous ? 'event_patch' : 'event_create',
      eventId: previous?.eventId ?? null,
      ...input,
      operationId: undefined,
    });
    const existingReceipt = await db.read<ScheduleOperationReceipt | null>(genericReceiptPath);
    if (existingReceipt) {
      if (existingReceipt.payloadHash !== genericPayloadHash) {
        return error(409, 'IDEMPOTENCY_CONFLICT', 'This operationId was already used with a different request.');
      }
      if (existingReceipt.phase === 'committed' && existingReceipt.response) {
        return json(existingReceipt.response, existingReceipt.responseStatus ?? (previous ? 200 : 201));
      }
    }
  }

  if (previous && input.expectedUpdatedAtMs !== previous.updatedAtMs) return stale();
  const canceled = Boolean(previous && input.canceled === true);
  const target = previous?.target ?? input.target;
  if (!target) return invalid();

  const audience: Audience | undefined =
    target.kind === 'private'
      ? { target: { kind: 'private' }, members: [] }
      : (await db.audiences(uid)).find((row) => sameTarget(row.target, target));
  if (!audience && !canceled) return denied();

  const notifyStudents = target.kind !== 'private' && input.notifyStudents !== false;
  const { title, localDate, startMinute, durationMinutes } = input;
  if (
    !canceled
    && (typeof title !== 'string'
      || !title.trim()
      || title.length > 140
      || !localDate
      || !validDate(localDate)
      || !Number.isInteger(startMinute)
      || startMinute! < 0
      || !Number.isInteger(durationMinutes)
      || durationMinutes! < 1
      || durationMinutes! > 720
      || startMinute! + durationMinutes! > 1440)
  ) {
    return invalid();
  }

  const revision = Math.max(now, (previous?.updatedAtMs ?? 0) + 1);
  let event: TeacherScheduleEvent;
  let affected: TeacherScheduleOccurrence[];

  if (previous) {
    const upcoming = buildScheduleOccurrences([previous], now).filter((o) => !o.isPast);
    const selected = upcoming.find((o) => o.occurrenceId === input.occurrenceId);
    if (!selected || !input.scope || !SCHEDULE_RECURRENCE_SCOPES.includes(input.scope)) return invalid();
    affected = upcoming.filter(
      (o) =>
        input.scope === 'all_upcoming'
        || (input.scope === 'this_occurrence' ? o === selected : o.localDate >= selected.localDate),
    );
    const shift = canceled ? 0 : (Date.parse(localDate!) - Date.parse(selected.localDate)) / 86_400_000;
    const exceptions = { ...previous.exceptions };
    for (const o of affected) {
      exceptions[o.occurrenceId.slice(-10)] = canceled
        ? { canceled: true }
        : {
            title: title!.trim(),
            localDate: addVietnamDays(o.localDate, shift),
            startMinute,
            durationMinutes,
          };
    }
    event = { ...previous, exceptions, notifyStudents, updatedAtMs: revision };
  } else {
    const rule = recurrence(input.recurrence, localDate!);
    if (!rule) return invalid();
    event = {
      eventId: crypto.randomUUID(),
      teacherId: uid,
      title: title!.trim(),
      localDate: localDate!,
      startMinute: startMinute!,
      durationMinutes: durationMinutes!,
      target: audience!.target,
      recurrence: rule,
      canceled: false,
      notifyStudents,
      createdAtMs: now,
      updatedAtMs: revision,
    };
    affected = buildScheduleOccurrences([event], now);
  }

  if (!affected.length) return invalid();
  const ids = new Set(affected.map((o) => o.occurrenceId));
  const next = buildScheduleOccurrences([event], now);
  const changed = next.filter((o) => ids.has(o.occurrenceId));
  if (changed.some((o) => o.isPast)) {
    return error(400, 'PAST_EVENT', 'Choose a future time for every affected date.');
  }

  const teacherClasses = await readClassesByTeacher(db, uid);
  const activeOtherExisting = filterActiveTeacherEventsForOverlap(
    existing.filter((e) => e.eventId !== event.eventId),
    teacherClasses,
    now,
  );
  const calendar = next.concat(buildScheduleOccurrences(activeOtherExisting, now));
  for (const item of changed) {
    const conflict = findTeacherOverlap(item, calendar);
    if (conflict) {
      return error(409, 'OVERLAP_CONFLICT', 'This overlaps with “' + conflict.title + '” on ' + conflict.localDate + '.');
    }
  }

  const members = new Set(audience?.members);
  if (changed.length && members.size && input.override !== true) {
    const conflicts = await findCrossTeacherStudentConflicts({
      db,
      ownerUid: uid,
      proposedOccurrences: changed,
      memberSet: members,
      now,
      stopAtFirst: true,
    });
    if (conflicts.length > 0) {
      const first = conflicts[0];
      return error(
        409,
        'SHARED_CONFLICT',
        'A student also has “' + first.otherTitle + '” with ' + first.otherTeacherName + ' on ' + first.localDate + '.',
      );
    }
  }

  const fence = await readRestoreFence(db);
  if (fence.restoring) return restoringError();

  ensureBudgetBeforeWrite(db, 1);
  if (!(await db.put('teacher_schedules/events/' + uid, { ...events, [event.eventId]: event }, etag))) {
    return stale();
  }

  let notificationFailed = false;
  if (notifyStudents && members.size > 0) {
    const first = (canceled ? affected : changed).sort((a, b) => a.startAtMs - b.startAtMs)[0];
    if (first) {
      try {
        await notifyMany(db, [...members], [
          {
            item: first,
            action: canceled ? 'canceled' : previous ? 'updated' : 'created',
            time: revision,
          },
        ]);
      } catch {
        notificationFailed = true;
      }
    }
  }

  const responseBody = { event, notificationFailed };
  const status = previous ? 200 : 201;
  if (genericReceiptPath && genericPayloadHash && input.operationId) {
    await db.put(genericReceiptPath, {
      operationId: input.operationId,
      ownerUid: uid,
      kind: previous ? 'event_patch' : 'event_create',
      payloadHash: genericPayloadHash,
      phase: 'committed',
      eventIds: [event.eventId],
      response: responseBody,
      responseStatus: status,
      createdAtMs: now,
      updatedAtMs: now,
    } satisfies ScheduleOperationReceipt).catch(() => {});
  }

  return json(responseBody, status);
}

export function createTeacherScheduleWorker(env: TeacherScheduleWorkerEnv) {
  return {
    async fetch(request: Request) {
      const response =
        request.method === 'OPTIONS'
          ? new Response(null, { status: 204 })
          : await handle(request, env).catch((err) => {
              if (
                err instanceof BudgetExceededError
                || (err && typeof err === 'object' && (err as { code?: unknown }).code === 'BUDGET_EXCEEDED')
              ) {
                return error(
                  503,
                  'BUDGET_EXCEEDED',
                  'Schedule request exceeded subrequest budget. Please retry.',
                );
              }
              return error(503, 'UNAVAILABLE', 'Could not sync the schedule. Please retry.');
            });
      response.headers.set('Access-Control-Allow-Origin', '*');
      response.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, OPTIONS');
      response.headers.set('Cache-Control', 'no-store');
      return response;
    },
  };
}

export default {
  fetch: (request: Request, env: TeacherScheduleWorkerEnv) =>
    createTeacherScheduleWorker(env).fetch(request),
  scheduled: (_controller: unknown, env: TeacherScheduleWorkerEnv) =>
    tick(createFirebaseTeacherScheduleStore(env), Date.now()),
};
