/**
 * Class Schedule Exception, Attendance & Lesson Note Types
 *
 * Shared, Worker-safe domain contracts for session-based class attendance,
 * typed schedule exceptions, idempotent Worker operations, and lesson notes.
 *
 * @module types/classAttendance.types
 */

export type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused';

export type OperationPhase = 'reserved' | 'migrating' | 'committed';

export type ScheduleExceptionAction =
  | 'day_off'
  | 'restore_day_off'
  | 'reschedule'
  | 'extra'
  | 'makeup'
  | 'cancel_adhoc';

export type ClassOccurrenceKind = 'regular' | 'extra' | 'makeup';

export interface StoredScheduleException {
  kind: 'off' | 'moved';
  /** MUST be true when kind === 'off' */
  canceled: boolean;
  reason?: string;
  originalDate?: string;
  linkedMakeupEventId?: string;
  linkedMakeupOccurrenceId?: string;
  localDate?: string;
  startMinute?: number;
  durationMinutes?: number;
  title?: string;
}

export interface ClassAttendanceRecord {
  status: AttendanceStatus;
  note?: string;
  updatedAtMs: number;
  updatedBy: string;
}

export interface AttendanceRosterMember {
  id: string;
  name: string;
}

export interface ClassAttendance {
  occurrenceId: string;
  classId: string;
  records: Record<string, ClassAttendanceRecord>;
  rollCallTaken: boolean;
  /** null before session starts; preserves removed/former student display names after roll call */
  rosterSnapshot: AttendanceRosterMember[] | null;
  includeLateJoinerIds?: string[];
  updatedAtMs: number;
  updatedBy: string;
}

export interface LessonNote {
  occurrenceId: string;
  classId: string;
  text: string;
  updatedAtMs: number;
  updatedBy: string;
}

export interface AttendanceSummaryStats {
  present: number;
  late: number;
  absent: number;
  excused: number;
  /** present + late */
  attendedTotal: number;
  /** present + late + absent (excludes excused) */
  countedTotal: number;
  /** present + late + absent + excused */
  totalMarked: number;
  /** attendedTotal / countedTotal in [0, 1], or null when countedTotal === 0 */
  rate: number | null;
  /** Math.round(rate * 100), or null when countedTotal === 0 */
  ratePercent: number | null;
  /** Formatted summary e.g. '90% (18/20)' or '—' */
  rateLabel: string;
}

export interface AttendanceStudentRow {
  studentId: string;
  name: string;
  isFormer: boolean;
  recordsByOccurrenceId: Record<string, ClassAttendanceRecord | null>;
  stats: AttendanceSummaryStats;
}

export interface AttendanceLedgerSession {
  occurrenceId: string;
  eventId: string;
  localDate: string;
  startMinute: number;
  durationMinutes: number;
  startAtMs: number;
  endAtMs: number;
  title: string;
  isPast: boolean;
  occurrenceKind: ClassOccurrenceKind;
  canceled: boolean;
  exceptionKind?: 'off' | 'moved';
  exceptionReason?: string;
  originalDate?: string;
  rollCallTaken: boolean;
  roster: AttendanceRosterMember[];
  records: Record<string, ClassAttendanceRecord>;
  includeLateJoinerIds: string[];
  updatedAtMs: number | null;
  updatedBy: string | null;
  lessonNote?: LessonNote | null;
}

export interface AttendanceClassLedger {
  classId: string;
  className?: string;
  sessions: AttendanceLedgerSession[];
  students: AttendanceStudentRow[];
  summary: AttendanceSummaryStats;
  lessonNotes: Record<string, LessonNote>;
  updatedAtMs: number;
}

export interface StudentMyAttendanceSession {
  occurrenceId: string;
  localDate: string;
  startMinute: number;
  durationMinutes: number;
  startAtMs: number;
  endAtMs: number;
  title: string;
  isPast: boolean;
  occurrenceKind: ClassOccurrenceKind;
  canceled: boolean;
  exceptionKind?: 'off' | 'moved';
  exceptionReason?: string;
  originalDate?: string;
  status: AttendanceStatus | null;
  note?: string;
  rollCallTaken: boolean;
  lessonNote?: LessonNote | null;
}

export interface StudentMyAttendancePayload {
  classId: string;
  studentId: string;
  sessions: StudentMyAttendanceSession[];
  summary: AttendanceSummaryStats;
  lessonNotes: Record<string, LessonNote>;
  updatedAtMs: number;
}
