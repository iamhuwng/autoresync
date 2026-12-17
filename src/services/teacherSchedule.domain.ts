import type { ClassOccurrenceKind } from '../types/classAttendance.types.ts';

export const SCHEDULE_TIME_ZONE = 'Asia/Ho_Chi_Minh' as const;
export const SCHEDULE_RECURRENCE_SCOPES = ['this_occurrence', 'this_and_future', 'all_upcoming'] as const;
export type ScheduleEditScope = (typeof SCHEDULE_RECURRENCE_SCOPES)[number];
export type ScheduleTarget =
  | { kind: 'private' }
  | { kind: 'class' | 'saved_group' | 'student'; id: string; label?: string };
export type ScheduleRecurrence = {
  frequency: 'none' | 'daily' | 'weekly' | 'weekdays';
  endDate?: string;
  maxOccurrences?: number;
  weekdays?: number[];
};

export interface TeacherScheduleClassMeta {
  classId: string;
  slotId?: string;
  occurrenceKind: ClassOccurrenceKind;
  effectiveFrom?: string;
  linkedOriginalDate?: string;
  linkedOriginalOccurrenceId?: string;
  location?: string;
  meetingUrl?: string;
}

export interface TeacherScheduleException {
  kind?: 'off' | 'moved';
  canceled?: boolean;
  reason?: string;
  originalDate?: string;
  linkedMakeupEventId?: string;
  linkedMakeupOccurrenceId?: string;
  title?: string;
  localDate?: string;
  startMinute?: number;
  durationMinutes?: number;
}

export interface ExpandScheduleOptions {
  includeCanceled?: boolean;
}

export interface TeacherScheduleEvent {
  eventId: string;
  teacherId: string;
  title: string;
  notes?: string;
  localDate: string;
  startMinute: number;
  durationMinutes: number;
  target: ScheduleTarget;
  recurrence: ScheduleRecurrence;
  canceled: boolean;
  notifyStudents: boolean;
  classSchedule?: TeacherScheduleClassMeta;
  exceptions?: Record<string, TeacherScheduleException>;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface TeacherScheduleOccurrence {
  occurrenceId: string;
  eventId: string;
  teacherId: string;
  teacherName?: string;
  title: string;
  localDate: string;
  startMinute: number;
  durationMinutes: number;
  startAtMs: number;
  endAtMs: number;
  target: ScheduleTarget;
  isPast: boolean;
  conflictTeacherName?: string;
  conflictTitle?: string;
  reminderLeadMinutes?: number | null;
  classSchedule?: TeacherScheduleClassMeta;
  exceptionKind?: 'off' | 'moved';
  exceptionReason?: string;
  originalDate?: string;
  canceled?: boolean;
  linkedMakeupOccurrenceId?: string;
}

export interface TeacherSchedulePayload {
  teacherId: string;
  events: TeacherScheduleEvent[];
  occurrences: TeacherScheduleOccurrence[];
  updatedAtMs: number;
  targets?: ScheduleTarget[];
}

export interface CreateTeacherScheduleEventInput {
  title: string;
  notes?: string;
  localDate: string;
  startMinute: number;
  durationMinutes: number;
  target: ScheduleTarget;
  recurrence?: ScheduleRecurrence;
  notifyStudents?: boolean;
}

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/u;

export function isValidVietnamDateKey(value: string): boolean {
  if (typeof value !== 'string') return false;
  const match = DATE_KEY_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day
  );
}

export function vietnamDateKeyFromMs(nowMs = Date.now()): string {
  return new Date(nowMs + VN_OFFSET_MS).toISOString().slice(0, 10);
}

export function diffVietnamDays(startDate: string, endDate: string): number {
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const startUtc = Date.UTC(sy, sm - 1, sd);
  const endUtc = Date.UTC(ey, em - 1, ed);
  return Math.round((endUtc - startUtc) / DAY_MS);
}

export function localDateTimeToVietnamUtcMs(localDate: string, startMinute: number): number {
  const [year, month, day] = localDate.split('-').map(Number);
  return Date.UTC(year, month - 1, day, 0, startMinute) - VN_OFFSET_MS;
}

export function addVietnamDays(localDate: string, days: number): string {
  const [year, month, day] = localDate.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day) + days * DAY_MS);
  return d.toISOString().slice(0, 10);
}

export function termEndDateToVietnamUtcMs(endDate: string): number {
  if (!isValidVietnamDateKey(endDate)) {
    throw new RangeError(`Invalid Vietnam date key: ${String(endDate)}`);
  }
  return localDateTimeToVietnamUtcMs(addVietnamDays(endDate, 1), 0) - 1;
}

function compareLexicographical(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function canonicalizeJsonValue(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  }
  if (typeof value === 'function' || typeof value === 'symbol') {
    return 'null';
  }
  if (typeof value === 'bigint') {
    throw new TypeError('Do not know how to serialize a BigInt');
  }
  if (typeof value === 'object') {
    const maybeToJson = (value as { toJSON?: unknown }).toJSON;
    if (typeof maybeToJson === 'function') {
      return canonicalizeJsonValue(maybeToJson.call(value));
    }
    if (Array.isArray(value)) {
      return `[${value.map((item) => canonicalizeJsonValue(item)).join(',')}]`;
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort(compareLexicographical);
    const parts: string[] = [];
    for (const key of keys) {
      const prop = record[key];
      if (prop === undefined || typeof prop === 'function' || typeof prop === 'symbol') {
        continue;
      }
      parts.push(`${JSON.stringify(key)}:${canonicalizeJsonValue(prop)}`);
    }
    return `{${parts.join(',')}}`;
  }
  return 'null';
}

export function canonicalJsonStringify(value: unknown): string {
  return canonicalizeJsonValue(value);
}

export function expandScheduleDates(
  event: Pick<TeacherScheduleEvent, 'localDate' | 'exceptions' | 'classSchedule'> & {
    recurrence?: ScheduleRecurrence;
  },
  _nowMs = Date.now(),
  options?: ExpandScheduleOptions,
): string[] {
  const rawRecurrence = event.recurrence;
  const recurrence: ScheduleRecurrence =
    rawRecurrence && typeof rawRecurrence.frequency === 'string'
      ? rawRecurrence
      : { ...rawRecurrence, frequency: 'none' };
  const includeCanceled = options?.includeCanceled === true;
  const dates: string[] = [];
  let generated = 0;
  const maxCap = event.classSchedule ? 366 : 180;
  const limit = Math.min(maxCap, recurrence.maxOccurrences ?? maxCap);
  const maxIterations = event.classSchedule ? 2600 : 1260;
  const endDate = recurrence.endDate;
  for (let index = 0, cursor = event.localDate; generated < limit && index < maxIterations; index += 1) {
    if (endDate && cursor > endDate) break;
    const weekday = new Date(`${cursor}T00:00:00Z`).getUTCDay();
    const include = recurrence.frequency === 'none'
      || recurrence.frequency === 'daily'
      || recurrence.frequency === 'weekly'
      || (recurrence.frequency === 'weekdays' && (recurrence.weekdays ?? [1, 2, 3, 4, 5]).includes(weekday));
    if (include) {
      generated++;
      if (includeCanceled || !event.exceptions?.[cursor]?.canceled) dates.push(cursor);
    }
    if (recurrence.frequency === 'none') break;
    cursor = addVietnamDays(cursor, recurrence.frequency === 'weekly' ? 7 : 1);
  }
  return dates;
}

export function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function buildScheduleOccurrences(
  events: TeacherScheduleEvent[],
  nowMs = Date.now(),
  options?: ExpandScheduleOptions,
): TeacherScheduleOccurrence[] {
  return events.filter((event) => !event.canceled).flatMap((event) => expandScheduleDates(event, nowMs, options).map((date) => {
    const exception = event.exceptions?.[date];
    const startMinute = exception?.startMinute ?? event.startMinute;
    const durationMinutes = exception?.durationMinutes ?? event.durationMinutes;
    const localDate = exception?.localDate ?? date;
    const startAtMs = localDateTimeToVietnamUtcMs(localDate, startMinute);
    const occurrence: TeacherScheduleOccurrence = {
      occurrenceId: `${event.eventId}__${date}`,
      eventId: event.eventId,
      teacherId: event.teacherId,
      title: exception?.title ?? event.title,
      localDate,
      startMinute,
      durationMinutes,
      startAtMs,
      endAtMs: startAtMs + durationMinutes * 60_000,
      target: event.target,
      isPast: startAtMs < nowMs,
    };
    if (event.classSchedule) {
      occurrence.classSchedule = event.classSchedule;
    }
    if (exception?.kind) {
      occurrence.exceptionKind = exception.kind;
    }
    if (exception?.reason !== undefined) {
      occurrence.exceptionReason = exception.reason;
    }
    if (exception?.originalDate !== undefined) {
      occurrence.originalDate = exception.originalDate;
    } else if (exception?.localDate && exception.localDate !== date) {
      occurrence.originalDate = date;
    }
    if (exception?.canceled === true) {
      occurrence.canceled = true;
    }
    if (exception?.linkedMakeupOccurrenceId !== undefined) {
      occurrence.linkedMakeupOccurrenceId = exception.linkedMakeupOccurrenceId;
    }
    return occurrence;
  }));
}

export function findTeacherOverlap(proposed: TeacherScheduleOccurrence, existing: TeacherScheduleOccurrence[]): TeacherScheduleOccurrence | null {
  return existing.find((item) => item.teacherId === proposed.teacherId && item.occurrenceId !== proposed.occurrenceId
    && intervalsOverlap(proposed.startAtMs, proposed.endAtMs, item.startAtMs, item.endAtMs)) ?? null;
}
