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
  exceptions?: Record<string, { title?: string; canceled?: boolean; localDate?: string; startMinute?: number; durationMinutes?: number }>;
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

export function localDateTimeToVietnamUtcMs(localDate: string, startMinute: number): number {
  const [year, month, day] = localDate.split('-').map(Number);
  return Date.UTC(year, month - 1, day, 0, startMinute) - VN_OFFSET_MS;
}

export function addVietnamDays(localDate: string, days: number): string {
  const [year, month, day] = localDate.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day) + days * DAY_MS);
  return d.toISOString().slice(0, 10);
}

export function expandScheduleDates(event: Pick<TeacherScheduleEvent, 'localDate' | 'recurrence' | 'exceptions'>, _nowMs = Date.now()): string[] {
  const recurrence = event.recurrence;
  const dates: string[] = [];
  let generated = 0;
  const limit = Math.min(180, recurrence.maxOccurrences ?? 180);
  const endDate = recurrence.endDate;
  for (let index = 0, cursor = event.localDate; generated < limit && index < 1260; index += 1) {
    if (endDate && cursor > endDate) break;
    const weekday = new Date(`${cursor}T00:00:00Z`).getUTCDay();
    const include = recurrence.frequency === 'none'
      || recurrence.frequency === 'daily'
      || recurrence.frequency === 'weekly'
      || (recurrence.frequency === 'weekdays' && (recurrence.weekdays ?? [1, 2, 3, 4, 5]).includes(weekday));
    if (include) {
      generated++;
      if (!event.exceptions?.[cursor]?.canceled) dates.push(cursor);
    }
    if (recurrence.frequency === 'none') break;
    cursor = addVietnamDays(cursor, recurrence.frequency === 'weekly' ? 7 : 1);

  }
  return dates;
}

export function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function buildScheduleOccurrences(events: TeacherScheduleEvent[], nowMs = Date.now()): TeacherScheduleOccurrence[] {
  return events.filter((event) => !event.canceled).flatMap((event) => expandScheduleDates(event, nowMs).map((date) => {
    const exception = event.exceptions?.[date];
    const startMinute = exception?.startMinute ?? event.startMinute;
    const durationMinutes = exception?.durationMinutes ?? event.durationMinutes;
    const localDate = exception?.localDate ?? date;
    const startAtMs = localDateTimeToVietnamUtcMs(localDate, startMinute);
    return {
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
  }));
}

export function findTeacherOverlap(proposed: TeacherScheduleOccurrence, existing: TeacherScheduleOccurrence[]): TeacherScheduleOccurrence | null {
  return existing.find((item) => item.teacherId === proposed.teacherId && item.occurrenceId !== proposed.occurrenceId
    && intervalsOverlap(proposed.startAtMs, proposed.endAtMs, item.startAtMs, item.endAtMs)) ?? null;
}
