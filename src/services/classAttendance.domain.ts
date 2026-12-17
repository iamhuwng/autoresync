/**
 * Class Attendance Pure Domain Calculators
 *
 * Worker-safe (zero browser / Firebase SDK imports) domain logic for session
 * roster resolution, history sentinel stripping, attendance write validation,
 * rate/stat calculation, teacher ledger & student private attendance projections,
 * and RFC-4180 formula-safe CSV export.
 *
 * @module services/classAttendance.domain
 */

import type { ClassStudent } from '../types/class.types.ts';
import type {
  AttendanceClassLedger,
  AttendanceLedgerSession,
  AttendanceRosterMember,
  AttendanceStatus,
  AttendanceStudentRow,
  AttendanceSummaryStats,
  ClassAttendance,
  ClassAttendanceRecord,
  ClassOccurrenceKind,
  LessonNote,
  StudentMyAttendancePayload,
  StudentMyAttendanceSession,
} from '../types/classAttendance.types.ts';
import type { TeacherScheduleOccurrence } from './teacherSchedule.domain.ts';

export const HISTORY_EMPTY_SENTINEL = '!' as const;
export const FORMER_STUDENT_LABEL = 'Former student' as const;
export const ATTENDANCE_STATUSES: readonly AttendanceStatus[] = [
  'present',
  'late',
  'absent',
  'excused',
] as const;

const VALID_ATTENDANCE_STATUS_SET = new Set<string>(ATTENDANCE_STATUSES);
const MAX_ATTENDANCE_NOTE_LENGTH = 500;
const CSV_FORMULA_TRIGGER = /^[ \t\r]*[=+\-@]|^[\t\r]/u;

export type ClassStudentRosterInput = Pick<ClassStudent, 'id' | 'uid' | 'name' | 'status' | 'joinedAt'>;

export function isAttendanceStatus(value: unknown): value is AttendanceStatus {
  return typeof value === 'string' && VALID_ATTENDANCE_STATUS_SET.has(value);
}

/**
 * Strips the RTDB empty-array sentinel `'!'`, non-strings, blank strings, and duplicates
 * while preserving first-seen order.
 */
export function stripHistorySentinel(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of ids) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === HISTORY_EMPTY_SENTINEL || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function compareRosterMembers(a: AttendanceRosterMember, b: AttendanceRosterMember): number {
  const nameDiff = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  if (nameDiff !== 0) return nameDiff;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function resolveStudentCanonicalId(key: string, student: Partial<ClassStudentRosterInput>): string {
  const candidate = student.uid || student.id || key;
  return typeof candidate === 'string' ? candidate.trim() : '';
}

function isActiveClassStudentStatus(status: ClassStudent['status']): boolean {
  return status === undefined || status === 'active';
}

/**
 * Returns active class students who joined on or before `sessionStartAtMs`,
 * skipping `removed` and `pending_approval` rows and preserving `{ id, name }`.
 */
export function filterRosterJoinedBeforeSession(
  students: Record<string, ClassStudentRosterInput> | null | undefined,
  sessionStartAtMs: number,
): AttendanceRosterMember[] {
  if (!students || typeof students !== 'object') return [];
  const byId = new Map<string, AttendanceRosterMember>();

  for (const [key, student] of Object.entries(students)) {
    if (!student || typeof student !== 'object') continue;
    if (!isActiveClassStudentStatus(student.status)) continue;

    const id = resolveStudentCanonicalId(key, student);
    if (!id || id === HISTORY_EMPTY_SENTINEL) continue;

    if (
      typeof student.joinedAt === 'number'
      && Number.isFinite(student.joinedAt)
      && student.joinedAt > sessionStartAtMs
    ) {
      continue;
    }

    if (!byId.has(id)) {
      const name = typeof student.name === 'string' && student.name.trim()
        ? student.name.trim()
        : FORMER_STUDENT_LABEL;
      byId.set(id, { id, name });
    }
  }

  return [...byId.values()].sort(compareRosterMembers);
}

export interface ResolveAttendanceRosterParams {
  occurrenceStartAtMs: number;
  isPastOrStarted: boolean;
  historyIds?: unknown;
  attendance?: Pick<ClassAttendance, 'rosterSnapshot' | 'records' | 'includeLateJoinerIds'> | null;
  currentClassStudents?: Record<string, ClassStudentRosterInput> | null;
  includeLateJoinerIds?: string[];
  /**
   * When true and history is explicitly `['!']` with no rosterSnapshot yet,
   * still checks active students who joined before session start (for stale-sentinel overwrite during roll call).
   * Defaults to false so ledger/read paths treat `['!']` strictly as an empty roster.
   */
  allowStaleSentinelRecovery?: boolean;
}

export interface ResolvedAttendanceRoster {
  members: AttendanceRosterMember[];
  lateJoinerCandidates: AttendanceRosterMember[];
  hasStaleEmptySentinel: boolean;
}

/**
 * Resolves the session roster in O(n) with zero extra lookups:
 * display names resolve via `currentClassStudents[id]?.name ?? snapshotMap.get(id)?.name ?? 'Former student'`.
 */
export function resolveAttendanceRoster(
  params: ResolveAttendanceRosterParams,
): ResolvedAttendanceRoster {
  const currentNameById = new Map<string, string>();
  const activeMembersById = new Map<string, AttendanceRosterMember>();

  for (const [key, student] of Object.entries(params.currentClassStudents ?? {})) {
    if (!student || typeof student !== 'object') continue;
    const id = resolveStudentCanonicalId(key, student);
    if (!id || id === HISTORY_EMPTY_SENTINEL) continue;

    const trimmedName = typeof student.name === 'string' ? student.name.trim() : '';
    if (trimmedName) {
      currentNameById.set(id, trimmedName);
      if (key && key !== id && !currentNameById.has(key)) {
        currentNameById.set(key, trimmedName);
      }
    }
    if (isActiveClassStudentStatus(student.status) && !activeMembersById.has(id)) {
      activeMembersById.set(id, { id, name: trimmedName || FORMER_STUDENT_LABEL });
    }
  }

  const snapshotNameById = new Map<string, string>();
  for (const member of params.attendance?.rosterSnapshot ?? []) {
    if (!member || typeof member.id !== 'string') continue;
    const id = member.id.trim();
    if (!id || id === HISTORY_EMPTY_SENTINEL) continue;
    const name = typeof member.name === 'string' ? member.name.trim() : '';
    if (name && !snapshotNameById.has(id)) {
      snapshotNameById.set(id, name);
    }
  }

  const resolveDisplayName = (id: string): string =>
    currentNameById.get(id) ?? snapshotNameById.get(id) ?? FORMER_STUDENT_LABEL;

  const memberIds = new Set<string>();
  let hasStaleEmptySentinel = false;

  if (params.isPastOrStarted) {
    const hasExplicitHistoryArray = Array.isArray(params.historyIds);
    const cleanHistory = stripHistorySentinel(params.historyIds);
    const snapshotIds = (params.attendance?.rosterSnapshot ?? [])
      .map((m) => (typeof m?.id === 'string' ? m.id.trim() : ''))
      .filter((id) => Boolean(id) && id !== HISTORY_EMPTY_SENTINEL);

    for (const id of snapshotIds) memberIds.add(id);
    for (const id of cleanHistory) memberIds.add(id);

    const joinedBefore = filterRosterJoinedBeforeSession(
      params.currentClassStudents,
      params.occurrenceStartAtMs,
    );

    if (hasExplicitHistoryArray && cleanHistory.length === 0 && joinedBefore.length > 0) {
      hasStaleEmptySentinel = true;
    }

    if (memberIds.size === 0) {
      if (!hasExplicitHistoryArray || params.allowStaleSentinelRecovery === true) {
        for (const member of joinedBefore) {
          memberIds.add(member.id);
        }
      }
    }
  } else {
    for (const id of activeMembersById.keys()) {
      memberIds.add(id);
    }
  }

  // Always include explicit late joiners and anyone already marked in records
  for (const id of stripHistorySentinel(params.attendance?.includeLateJoinerIds)) {
    memberIds.add(id);
  }
  for (const id of stripHistorySentinel(params.includeLateJoinerIds)) {
    memberIds.add(id);
  }
  for (const rawId of Object.keys(params.attendance?.records ?? {})) {
    const id = rawId.trim();
    if (id && id !== HISTORY_EMPTY_SENTINEL) {
      memberIds.add(id);
    }
  }

  const members: AttendanceRosterMember[] = [...memberIds]
    .map((id) => ({ id, name: resolveDisplayName(id) }))
    .sort(compareRosterMembers);

  const lateJoinerCandidates: AttendanceRosterMember[] = [...activeMembersById.values()]
    .filter((member) => !memberIds.has(member.id))
    .sort(compareRosterMembers);

  return {
    members,
    lateJoinerCandidates,
    hasStaleEmptySentinel,
  };
}

export type AttendanceWriteErrorCode =
  | 'SESSION_CANCELED'
  | 'INVALID_STUDENT_ID'
  | 'INVALID_ATTENDANCE_STATUS'
  | 'INVALID_ATTENDANCE_NOTE'
  | 'UPCOMING_EXCUSED_ONLY';

export interface AttendanceRecordDraftInput {
  status: AttendanceStatus;
  note?: string;
}

export interface ValidateAttendanceWriteParams {
  classId: string;
  occurrence: Pick<TeacherScheduleOccurrence, 'occurrenceId' | 'startAtMs' | 'canceled' | 'exceptionKind'>;
  nowMs: number;
  records: Record<string, AttendanceRecordDraftInput>;
  rollCallTaken: boolean;
  includeLateJoinerIds?: string[];
  historyIds?: unknown;
  existingAttendance?: ClassAttendance | null;
  currentClassStudents?: Record<string, ClassStudentRosterInput> | null;
  actorUid: string;
}

export type ValidateAttendanceWriteResult =
  | {
      valid: true;
      isUpcoming: boolean;
      attendance: ClassAttendance;
      shouldOverwriteStaleHistorySentinel: boolean;
      snapshotMemberIds: string[];
    }
  | {
      valid: false;
      code: AttendanceWriteErrorCode;
      message: string;
    };

export function validateAttendanceWrite(
  params: ValidateAttendanceWriteParams,
): ValidateAttendanceWriteResult {
  if (params.occurrence.canceled === true || params.occurrence.exceptionKind === 'off') {
    return {
      valid: false,
      code: 'SESSION_CANCELED',
      message: 'Cannot record attendance for a canceled day-off session.',
    };
  }

  const isUpcoming = params.nowMs < params.occurrence.startAtMs;
  const normalizedRecords: Record<string, ClassAttendanceRecord> = {};
  const existingRecords = params.existingAttendance?.records ?? {};

  for (const [rawStudentId, entry] of Object.entries(params.records ?? {})) {
    const studentId = rawStudentId.trim();
    if (!studentId || studentId === HISTORY_EMPTY_SENTINEL) {
      return {
        valid: false,
        code: 'INVALID_STUDENT_ID',
        message: 'Attendance record contains an invalid student ID.',
      };
    }
    if (!entry || typeof entry !== 'object' || !isAttendanceStatus(entry.status)) {
      return {
        valid: false,
        code: 'INVALID_ATTENDANCE_STATUS',
        message: `Invalid attendance status for student "${studentId}".`,
      };
    }
    if (isUpcoming && entry.status !== 'excused') {
      return {
        valid: false,
        code: 'UPCOMING_EXCUSED_ONLY',
        message: 'Before a session starts, students can only be pre-marked as excused.',
      };
    }
    if (entry.note !== undefined && (typeof entry.note !== 'string' || entry.note.length > MAX_ATTENDANCE_NOTE_LENGTH)) {
      return {
        valid: false,
        code: 'INVALID_ATTENDANCE_NOTE',
        message: `Attendance note for student "${studentId}" must be a string up to ${MAX_ATTENDANCE_NOTE_LENGTH} characters.`,
      };
    }

    const trimmedNote = entry.note?.trim();
    const prev = existingRecords[studentId];
    const unchanged = Boolean(
      prev
      && prev.status === entry.status
      && (prev.note ?? '') === (trimmedNote ?? ''),
    );

    const record: ClassAttendanceRecord = {
      status: entry.status,
      updatedAtMs: unchanged ? prev!.updatedAtMs : params.nowMs,
      updatedBy: unchanged ? prev!.updatedBy : params.actorUid,
    };
    if (trimmedNote) {
      record.note = trimmedNote;
    }
    normalizedRecords[studentId] = record;
  }

  if (isUpcoming) {
    const attendance: ClassAttendance = {
      occurrenceId: params.occurrence.occurrenceId,
      classId: params.classId,
      records: normalizedRecords,
      rollCallTaken: false,
      rosterSnapshot: null,
      updatedAtMs: params.nowMs,
      updatedBy: params.actorUid,
    };
    return {
      valid: true,
      isUpcoming: true,
      attendance,
      shouldOverwriteStaleHistorySentinel: false,
      snapshotMemberIds: [],
    };
  }

  const cleanLateJoiners = stripHistorySentinel(params.includeLateJoinerIds);
  const resolved = resolveAttendanceRoster({
    occurrenceStartAtMs: params.occurrence.startAtMs,
    isPastOrStarted: true,
    historyIds: params.historyIds,
    attendance: {
      rosterSnapshot: params.existingAttendance?.rosterSnapshot ?? null,
      records: normalizedRecords,
      includeLateJoinerIds: cleanLateJoiners,
    },
    currentClassStudents: params.currentClassStudents,
    includeLateJoinerIds: cleanLateJoiners,
    allowStaleSentinelRecovery: true,
  });

  const attendance: ClassAttendance = {
    occurrenceId: params.occurrence.occurrenceId,
    classId: params.classId,
    records: normalizedRecords,
    rollCallTaken: Boolean(params.rollCallTaken),
    rosterSnapshot: resolved.members,
    updatedAtMs: params.nowMs,
    updatedBy: params.actorUid,
  };
  if (cleanLateJoiners.length > 0) {
    attendance.includeLateJoinerIds = cleanLateJoiners;
  }

  return {
    valid: true,
    isUpcoming: false,
    attendance,
    shouldOverwriteStaleHistorySentinel: resolved.hasStaleEmptySentinel && resolved.members.length > 0,
    snapshotMemberIds: resolved.members.map((m) => m.id),
  };
}

export function formatAttendanceRate(
  stats: Pick<AttendanceSummaryStats, 'attendedTotal' | 'countedTotal' | 'ratePercent'>,
): string {
  if (stats.countedTotal <= 0 || stats.ratePercent === null) {
    return '—';
  }
  return `${stats.ratePercent}% (${stats.attendedTotal}/${stats.countedTotal})`;
}

export type AttendanceStatInput =
  | Iterable<Pick<ClassAttendanceRecord, 'status'> | AttendanceStatus | null | undefined>
  | Record<string, Pick<ClassAttendanceRecord, 'status'> | AttendanceStatus | null | undefined>;

export function computeAttendanceStats(records: AttendanceStatInput): AttendanceSummaryStats {
  let present = 0;
  let late = 0;
  let absent = 0;
  let excused = 0;

  const items: Iterable<Pick<ClassAttendanceRecord, 'status'> | AttendanceStatus | null | undefined> =
    typeof (records as Iterable<unknown>)[Symbol.iterator] === 'function'
      ? (records as Iterable<Pick<ClassAttendanceRecord, 'status'> | AttendanceStatus | null | undefined>)
      : Object.values(records as Record<string, Pick<ClassAttendanceRecord, 'status'> | AttendanceStatus | null | undefined>);

  for (const item of items) {
    if (!item) continue;
    const status = typeof item === 'string' ? item : item.status;
    if (status === 'present') present += 1;
    else if (status === 'late') late += 1;
    else if (status === 'absent') absent += 1;
    else if (status === 'excused') excused += 1;
  }

  const attendedTotal = present + late;
  const countedTotal = present + late + absent;
  const totalMarked = countedTotal + excused;
  const rate = countedTotal > 0 ? attendedTotal / countedTotal : null;
  const ratePercent = rate !== null ? Math.round(rate * 100) : null;

  return {
    present,
    late,
    absent,
    excused,
    attendedTotal,
    countedTotal,
    totalMarked,
    rate,
    ratePercent,
    rateLabel: formatAttendanceRate({ attendedTotal, countedTotal, ratePercent }),
  };
}

export interface BuildClassAttendanceLedgerParams {
  classId: string;
  className?: string;
  occurrences: TeacherScheduleOccurrence[];
  attendanceByOccurrenceId?: Record<string, ClassAttendance | null | undefined>;
  historyByOccurrenceId?: Record<string, unknown>;
  currentClassStudents?: Record<string, ClassStudentRosterInput> | null;
  lessonNotesByOccurrenceId?: Record<string, LessonNote | null | undefined>;
  nowMs?: number;
}

function sortOccurrencesChronologically(
  occurrences: TeacherScheduleOccurrence[],
): TeacherScheduleOccurrence[] {
  return [...occurrences].sort(
    (a, b) => a.startAtMs - b.startAtMs || (a.occurrenceId < b.occurrenceId ? -1 : a.occurrenceId > b.occurrenceId ? 1 : 0),
  );
}

export function buildClassAttendanceLedger(
  params: BuildClassAttendanceLedgerParams,
): AttendanceClassLedger {
  const nowMs = params.nowMs ?? Date.now();
  const attendanceMap = params.attendanceByOccurrenceId ?? {};
  const historyMap = params.historyByOccurrenceId ?? {};
  const notesMap = params.lessonNotesByOccurrenceId ?? {};
  const sortedOccurrences = sortOccurrencesChronologically(params.occurrences);

  const activeStudentIds = new Set<string>();
  const studentDisplayNameById = new Map<string, string>();
  const allStudentIds = new Set<string>();

  for (const [key, student] of Object.entries(params.currentClassStudents ?? {})) {
    if (!student || typeof student !== 'object') continue;
    const id = resolveStudentCanonicalId(key, student);
    if (!id || id === HISTORY_EMPTY_SENTINEL) continue;
    const name = typeof student.name === 'string' && student.name.trim() ? student.name.trim() : '';
    if (name) studentDisplayNameById.set(id, name);
    if (isActiveClassStudentStatus(student.status)) {
      activeStudentIds.add(id);
      allStudentIds.add(id);
    }
  }

  const ledgerSessions: AttendanceLedgerSession[] = [];
  const lessonNotes: Record<string, LessonNote> = {};
  const allNonCanceledRecords: ClassAttendanceRecord[] = [];

  for (const occ of sortedOccurrences) {
    const isCanceled = occ.canceled === true || occ.exceptionKind === 'off';
    const isPastOrStarted = occ.startAtMs <= nowMs;
    const doc = attendanceMap[occ.occurrenceId] ?? null;
    const resolved = isCanceled
      ? { members: [] as AttendanceRosterMember[] }
      : resolveAttendanceRoster({
          occurrenceStartAtMs: occ.startAtMs,
          isPastOrStarted,
          historyIds: historyMap[occ.occurrenceId],
          attendance: doc,
          currentClassStudents: params.currentClassStudents,
          allowStaleSentinelRecovery: false,
        });

    for (const member of resolved.members) {
      allStudentIds.add(member.id);
      if (!studentDisplayNameById.has(member.id) || studentDisplayNameById.get(member.id) === FORMER_STUDENT_LABEL) {
        studentDisplayNameById.set(member.id, member.name);
      }
    }

    const records: Record<string, ClassAttendanceRecord> = {};
    if (!isCanceled && doc?.records) {
      for (const [rawId, rec] of Object.entries(doc.records)) {
        const sid = rawId.trim();
        if (!sid || sid === HISTORY_EMPTY_SENTINEL || !rec || !isAttendanceStatus(rec.status)) continue;
        records[sid] = rec;
        allStudentIds.add(sid);
        allNonCanceledRecords.push(rec);
      }
    }

    const rawNote = !isCanceled ? (notesMap[occ.occurrenceId] ?? null) : null;
    if (rawNote) {
      lessonNotes[occ.occurrenceId] = rawNote;
    }

    const occurrenceKind: ClassOccurrenceKind = occ.classSchedule?.occurrenceKind ?? 'regular';
    ledgerSessions.push({
      occurrenceId: occ.occurrenceId,
      eventId: occ.eventId,
      localDate: occ.localDate,
      startMinute: occ.startMinute,
      durationMinutes: occ.durationMinutes,
      startAtMs: occ.startAtMs,
      endAtMs: occ.endAtMs,
      title: occ.title,
      isPast: isPastOrStarted,
      occurrenceKind,
      canceled: isCanceled,
      ...(occ.exceptionKind ? { exceptionKind: occ.exceptionKind } : {}),
      ...(occ.exceptionReason !== undefined ? { exceptionReason: occ.exceptionReason } : {}),
      ...(occ.originalDate !== undefined ? { originalDate: occ.originalDate } : {}),
      rollCallTaken: !isCanceled && Boolean(doc?.rollCallTaken),
      roster: resolved.members,
      records,
      includeLateJoinerIds: isCanceled ? [] : stripHistorySentinel(doc?.includeLateJoinerIds),
      updatedAtMs: doc?.updatedAtMs ?? null,
      updatedBy: doc?.updatedBy ?? null,
      lessonNote: rawNote,
    });
  }

  const students: AttendanceStudentRow[] = [...allStudentIds]
    .map((studentId) => {
      const recordsByOccurrenceId: Record<string, ClassAttendanceRecord | null> = {};
      const studentRecordsForStats: ClassAttendanceRecord[] = [];
      for (const session of ledgerSessions) {
        if (session.canceled) {
          recordsByOccurrenceId[session.occurrenceId] = null;
          continue;
        }
        const rec = session.records[studentId] ?? null;
        recordsByOccurrenceId[session.occurrenceId] = rec;
        if (rec) studentRecordsForStats.push(rec);
      }
      return {
        studentId,
        name: studentDisplayNameById.get(studentId) ?? FORMER_STUDENT_LABEL,
        isFormer: !activeStudentIds.has(studentId),
        recordsByOccurrenceId,
        stats: computeAttendanceStats(studentRecordsForStats),
      };
    })
    .sort((a, b) => {
      const nameDiff = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      if (nameDiff !== 0) return nameDiff;
      return a.studentId < b.studentId ? -1 : a.studentId > b.studentId ? 1 : 0;
    });

  return {
    classId: params.classId,
    ...(params.className !== undefined ? { className: params.className } : {}),
    sessions: ledgerSessions,
    students,
    summary: computeAttendanceStats(allNonCanceledRecords),
    lessonNotes,
    updatedAtMs: nowMs,
  };
}

export interface BuildStudentMyAttendanceParams {
  classId: string;
  studentId: string;
  occurrences: TeacherScheduleOccurrence[];
  attendanceByOccurrenceId?: Record<string, ClassAttendance | null | undefined>;
  historyByOccurrenceId?: Record<string, unknown>;
  lessonNotesByOccurrenceId?: Record<string, LessonNote | null | undefined>;
  nowMs?: number;
}

/**
 * Projects a strictly single-student private attendance payload.
 * Never includes sibling student records or roster names, and treats `['!']` as an empty roster.
 */
export function buildStudentMyAttendance(
  params: BuildStudentMyAttendanceParams,
): StudentMyAttendancePayload {
  const nowMs = params.nowMs ?? Date.now();
  const studentId = params.studentId.trim();
  const attendanceMap = params.attendanceByOccurrenceId ?? {};
  const notesMap = params.lessonNotesByOccurrenceId ?? {};
  const sortedOccurrences = sortOccurrencesChronologically(params.occurrences);

  const sessions: StudentMyAttendanceSession[] = [];
  const lessonNotes: Record<string, LessonNote> = {};
  const ownStatuses: AttendanceStatus[] = [];

  for (const occ of sortedOccurrences) {
    const isCanceled = occ.canceled === true || occ.exceptionKind === 'off';
    const isPastOrStarted = occ.startAtMs <= nowMs;
    const doc = attendanceMap[occ.occurrenceId] ?? null;

    // Never treat the RTDB empty-roster sentinel `'!'` as a student ID
    const ownRecord = !isCanceled && studentId && studentId !== HISTORY_EMPTY_SENTINEL
      ? doc?.records?.[studentId] ?? null
      : null;

    const status: AttendanceStatus | null =
      ownRecord && isAttendanceStatus(ownRecord.status)
        ? ownRecord.status
        : null;

    if (status) {
      ownStatuses.push(status);
    }

    const rawNote = !isCanceled ? (notesMap[occ.occurrenceId] ?? null) : null;
    if (rawNote) {
      lessonNotes[occ.occurrenceId] = rawNote;
    }

    const occurrenceKind: ClassOccurrenceKind = occ.classSchedule?.occurrenceKind ?? 'regular';
    const sessionRow: StudentMyAttendanceSession = {
      occurrenceId: occ.occurrenceId,
      localDate: occ.localDate,
      startMinute: occ.startMinute,
      durationMinutes: occ.durationMinutes,
      startAtMs: occ.startAtMs,
      endAtMs: occ.endAtMs,
      title: occ.title,
      isPast: isPastOrStarted,
      occurrenceKind,
      canceled: isCanceled,
      ...(occ.exceptionKind ? { exceptionKind: occ.exceptionKind } : {}),
      ...(occ.exceptionReason !== undefined ? { exceptionReason: occ.exceptionReason } : {}),
      ...(occ.originalDate !== undefined ? { originalDate: occ.originalDate } : {}),
      status,
      ...(ownRecord?.note ? { note: ownRecord.note } : {}),
      rollCallTaken: !isCanceled && Boolean(doc?.rollCallTaken),
      lessonNote: rawNote,
    };

    sessions.push(sessionRow);
  }

  return {
    classId: params.classId,
    studentId,
    sessions,
    summary: computeAttendanceStats(ownStatuses),
    lessonNotes,
    updatedAtMs: nowMs,
  };
}

/**
 * Escapes a single CSV cell per RFC-4180 and neutralizes spreadsheet formula injection
 * by prefixing a leading apostrophe `'` when the cell starts with `=`, `+`, `-`, `@`
 * (including after leading horizontal whitespace) or leading tab/CR.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = CSV_FORMULA_TRIGGER.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/u.test(safe)) {
    return `"${safe.replace(/"/gu, '""')}"`;
  }
  return safe;
}

function formatSessionHeaderTime(minute: number): string {
  const hh = Math.floor(minute / 60);
  const mm = minute % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function formatAttendanceStatusCell(record: ClassAttendanceRecord | null | undefined, canceled: boolean): string {
  if (canceled) return 'Off';
  if (!record) return '';
  const labels: Record<AttendanceStatus, string> = {
    present: 'Present',
    late: 'Late',
    absent: 'Absent',
    excused: 'Excused',
  };
  const label = labels[record.status];
  return record.note ? `${label} (${record.note})` : label;
}

/**
 * Builds an RFC-4180 formula-safe CSV export of the full class attendance ledger.
 */
export function buildAttendanceCsv(ledger: AttendanceClassLedger): string {
  const headers: string[] = [
    'Student',
    'Rate',
    'Present',
    'Late',
    'Absent',
    'Excused',
    ...ledger.sessions.map((session) => {
      const base = `${session.localDate} ${formatSessionHeaderTime(session.startMinute)}`;
      return session.canceled ? `${base} (Off)` : base;
    }),
  ];

  const rows: string[][] = [
    headers,
    ...ledger.students.map((student) => [
      student.isFormer ? `${student.name} (Former)` : student.name,
      student.stats.rateLabel,
      String(student.stats.present),
      String(student.stats.late),
      String(student.stats.absent),
      String(student.stats.excused),
      ...ledger.sessions.map((session) =>
        formatAttendanceStatusCell(student.recordsByOccurrenceId[session.occurrenceId], session.canceled),
      ),
    ]),
  ];

  return rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(',')).join('\r\n');
}
