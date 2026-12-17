/**
 * Class Schedule Pure Domain Calculators
 *
 * Worker-safe (zero browser / Firebase SDK imports) domain logic for bounded class
 * terms, multi-slot weekly timetables, mid-term effective-date splits, term
 * extensions, lifecycle pause/archive exception materialization, and all 6
 * schedule exception operations.
 *
 * @module services/classSchedule.domain
 */

import type {
  ClassScheduleSlot,
  ClassStatus,
  ClassTerm,
  ScheduleSummary,
  Weekday,
} from '../types/class.types.ts';
import { normalizeClassStatus } from '../types/class.types.ts';
import type {
  ScheduleExceptionAction,
  StoredScheduleException,
} from '../types/classAttendance.types.ts';
import {
  addVietnamDays,
  buildScheduleOccurrences,
  diffVietnamDays,
  expandScheduleDates,
  intervalsOverlap,
  isValidVietnamDateKey,
  localDateTimeToVietnamUtcMs,
  termEndDateToVietnamUtcMs,
  vietnamDateKeyFromMs,
  type TeacherScheduleEvent,
  type TeacherScheduleException,
  type TeacherScheduleOccurrence,
} from './teacherSchedule.domain.ts';

export const CLASS_SCHEDULE_MAX_SLOTS = 7;
export const CLASS_SCHEDULE_MAX_TERM_DAYS = 366;
export const CLASS_SCHEDULE_MAX_OCCURRENCES = 366;
export const CLASS_SCHEDULE_MIN_DURATION_MINUTES = 1;
export const CLASS_SCHEDULE_MAX_DURATION_MINUTES = 720;
export const CLASS_SCHEDULE_DAY_MINUTES = 1440;

const SLOT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u;
const SAFE_EVENT_ID_CHARS = /[^A-Za-z0-9_-]/gu;
const WEEKDAY_SHORT_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MON_FIRST_ORDER: Record<Weekday, number> = { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 0: 6 };

export type ClassScheduleValidationErrorCode =
  | 'INVALID_START_DATE'
  | 'INVALID_END_DATE'
  | 'START_DATE_IN_PAST'
  | 'END_BEFORE_START'
  | 'TERM_SPAN_EXCEEDED'
  | 'INVALID_SLOT_COUNT'
  | 'INVALID_SLOT_ID'
  | 'DUPLICATE_SLOT_ID'
  | 'INVALID_WEEKDAYS'
  | 'DUPLICATE_SLOT_WEEKDAY'
  | 'INVALID_START_MINUTE'
  | 'INVALID_DURATION_MINUTES'
  | 'SLOT_CROSSES_MIDNIGHT'
  | 'INVALID_SLOT_METADATA'
  | 'INTRA_CLASS_OVERLAP'
  | 'NO_MATCHING_SESSIONS'
  | 'OCCURRENCE_CAP_EXCEEDED'
  | 'PLANNED_SESSION_COUNT_MISMATCH'
  | 'INVALID_SESSION_COUNT'
  | 'EFFECTIVE_FROM_OUT_OF_TERM'
  | 'MISSING_TERM'
  | 'CLASS_NOT_EXTENDABLE'
  | 'NO_ACTIVE_SLOTS'
  | 'END_NOT_EXTENDED';

export interface ValidateClassTermAndSlotsInput {
  startDate: string;
  endDate: string;
  slots: ClassScheduleSlot[];
  plannedSessionCount?: number;
  requireFutureOrTodayStart?: boolean;
  todayKey?: string;
  nowMs?: number;
  existingFrozenRegularCount?: number;
  overallTermStartDate?: string;
}

export type ClassScheduleValidationResult =
  | {
      valid: true;
      term: ClassTerm;
      normalizedSlots: ClassScheduleSlot[];
      generatedSessionCount: number;
      totalRegularCount: number;
    }
  | {
      valid: false;
      code: ClassScheduleValidationErrorCode;
      message: string;
    };

export type ClassTermPreset =
  | { kind: '1_month' }
  | { kind: '3_months' }
  | { kind: 'n_sessions'; count: number }
  | { kind: 'custom'; endDate: string };

export type ClassTermPresetInput = '1_month' | '3_months' | ClassTermPreset;

export interface ComputeTermEndDateOptions {
  requireFutureOrTodayStart?: boolean;
  todayKey?: string;
  nowMs?: number;
  existingFrozenRegularCount?: number;
  overallTermStartDate?: string;
}

export type ComputeTermEndDateResult =
  | {
      ok: true;
      startDate: string;
      endDate: string;
      endAtMs: number;
      plannedSessionCount: number;
      generatedSessionCount: number;
      term: ClassTerm;
    }
  | {
      ok: false;
      code: ClassScheduleValidationErrorCode;
      message: string;
    };

function weekdayOfDateKey(dateKey: string): Weekday {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay() as Weekday;
}

function formatMinuteOfDay(minute: number): string {
  const hh = Math.floor(minute / 60);
  const mm = minute % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function sanitizeEventIdSegment(value: string, maxLength: number): string {
  const cleaned = value.replace(SAFE_EVENT_ID_CHARS, '_');
  return cleaned.slice(0, maxLength) || 'slot';
}

function makeUniqueEventId(baseId: string, usedIds: Set<string>): string {
  let candidate = baseId.slice(0, 128);
  let suffix = 2;
  while (usedIds.has(candidate)) {
    const tag = `_${suffix}`;
    candidate = `${baseId.slice(0, 128 - tag.length)}${tag}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

function extractOriginalDateFromOccurrenceId(occurrenceId: string, eventId: string): string | null {
  const prefix = `${eventId}__`;
  if (!occurrenceId.startsWith(prefix)) return null;
  const datePart = occurrenceId.slice(prefix.length);
  return isValidVietnamDateKey(datePart) ? datePart : null;
}

function validateAndNormalizeSlots(
  slots: ClassScheduleSlot[],
):
  | { ok: true; normalizedSlots: ClassScheduleSlot[] }
  | { ok: false; code: ClassScheduleValidationErrorCode; message: string } {
  if (!Array.isArray(slots) || slots.length < 1 || slots.length > CLASS_SCHEDULE_MAX_SLOTS) {
    return {
      ok: false,
      code: 'INVALID_SLOT_COUNT',
      message: `A class timetable must have between 1 and ${CLASS_SCHEDULE_MAX_SLOTS} slots.`,
    };
  }

  const seenSlotIds = new Set<string>();
  const normalizedSlots: ClassScheduleSlot[] = [];

  for (const rawSlot of slots) {
    if (!rawSlot || typeof rawSlot !== 'object') {
      return { ok: false, code: 'INVALID_SLOT_ID', message: 'Each schedule slot must be an object.' };
    }
    const slotId = typeof rawSlot.slotId === 'string' ? rawSlot.slotId.trim() : '';
    if (!slotId || !SLOT_ID_PATTERN.test(slotId)) {
      return {
        ok: false,
        code: 'INVALID_SLOT_ID',
        message: 'Each slot requires a valid slotId (1-64 alphanumeric, dash, or underscore characters).',
      };
    }
    if (seenSlotIds.has(slotId)) {
      return { ok: false, code: 'DUPLICATE_SLOT_ID', message: `Duplicate slotId "${slotId}".` };
    }
    seenSlotIds.add(slotId);

    if (!Array.isArray(rawSlot.weekdays) || rawSlot.weekdays.length < 1 || rawSlot.weekdays.length > 7) {
      return {
        ok: false,
        code: 'INVALID_WEEKDAYS',
        message: `Slot "${slotId}" must include between 1 and 7 weekdays.`,
      };
    }

    const seenDays = new Set<Weekday>();
    for (const day of rawSlot.weekdays) {
      if (!Number.isInteger(day) || day < 0 || day > 6) {
        return {
          ok: false,
          code: 'INVALID_WEEKDAYS',
          message: `Slot "${slotId}" contains an invalid weekday value.`,
        };
      }
      if (seenDays.has(day as Weekday)) {
        return {
          ok: false,
          code: 'DUPLICATE_SLOT_WEEKDAY',
          message: `Slot "${slotId}" repeats weekday ${day}.`,
        };
      }
      seenDays.add(day as Weekday);
    }

    if (!Number.isInteger(rawSlot.startMinute) || rawSlot.startMinute < 0 || rawSlot.startMinute >= CLASS_SCHEDULE_DAY_MINUTES) {
      return {
        ok: false,
        code: 'INVALID_START_MINUTE',
        message: `Slot "${slotId}" startMinute must be an integer between 0 and 1439.`,
      };
    }

    if (
      !Number.isInteger(rawSlot.durationMinutes)
      || rawSlot.durationMinutes < CLASS_SCHEDULE_MIN_DURATION_MINUTES
      || rawSlot.durationMinutes > CLASS_SCHEDULE_MAX_DURATION_MINUTES
    ) {
      return {
        ok: false,
        code: 'INVALID_DURATION_MINUTES',
        message: `Slot "${slotId}" durationMinutes must be an integer between 1 and 720.`,
      };
    }

    if (rawSlot.startMinute + rawSlot.durationMinutes > CLASS_SCHEDULE_DAY_MINUTES) {
      return {
        ok: false,
        code: 'SLOT_CROSSES_MIDNIGHT',
        message: `Slot "${slotId}" cannot extend past midnight.`,
      };
    }

    if (rawSlot.location !== undefined && (typeof rawSlot.location !== 'string' || rawSlot.location.length > 200)) {
      return {
        ok: false,
        code: 'INVALID_SLOT_METADATA',
        message: `Slot "${slotId}" location must be a string up to 200 characters.`,
      };
    }
    if (rawSlot.meetingUrl !== undefined && (typeof rawSlot.meetingUrl !== 'string' || rawSlot.meetingUrl.length > 500)) {
      return {
        ok: false,
        code: 'INVALID_SLOT_METADATA',
        message: `Slot "${slotId}" meetingUrl must be a string up to 500 characters.`,
      };
    }

    const normalized: ClassScheduleSlot = {
      slotId,
      weekdays: [...seenDays].sort((a, b) => a - b),
      startMinute: rawSlot.startMinute,
      durationMinutes: rawSlot.durationMinutes,
    };
    const trimmedLocation = rawSlot.location?.trim();
    if (trimmedLocation) normalized.location = trimmedLocation;
    const trimmedMeetingUrl = rawSlot.meetingUrl?.trim();
    if (trimmedMeetingUrl) normalized.meetingUrl = trimmedMeetingUrl;

    normalizedSlots.push(normalized);
  }

  for (let i = 0; i < normalizedSlots.length; i += 1) {
    const a = normalizedSlots[i];
    const aEnd = a.startMinute + a.durationMinutes;
    const aDays = new Set<Weekday>(a.weekdays);
    for (let j = i + 1; j < normalizedSlots.length; j += 1) {
      const b = normalizedSlots[j];
      const bEnd = b.startMinute + b.durationMinutes;
      const sharesDay = b.weekdays.some((d) => aDays.has(d));
      if (sharesDay && intervalsOverlap(a.startMinute, aEnd, b.startMinute, bEnd)) {
        return {
          ok: false,
          code: 'INTRA_CLASS_OVERLAP',
          message: `Slots "${a.slotId}" and "${b.slotId}" overlap on a shared weekday.`,
        };
      }
    }
  }

  return { ok: true, normalizedSlots };
}

function countSlotSessionsInRange(startDate: string, endDate: string, slots: ClassScheduleSlot[]): number {
  const spanDays = diffVietnamDays(startDate, endDate);
  if (spanDays < 0) return 0;

  // Count how many times each weekday appears in [startDate, endDate] in O(1)
  const totalDays = spanDays + 1;
  const fullWeeks = Math.floor(totalDays / 7);
  const remainder = totalDays % 7;
  const startWeekday = weekdayOfDateKey(startDate);
  const weekdayCounts = new Array<number>(7).fill(fullWeeks);
  for (let i = 0; i < remainder; i += 1) {
    weekdayCounts[(startWeekday + i) % 7] += 1;
  }

  let total = 0;
  for (const slot of slots) {
    for (const weekday of slot.weekdays) {
      total += weekdayCounts[weekday];
    }
  }
  return total;
}

export function validateClassTermAndSlots(
  input: ValidateClassTermAndSlotsInput,
): ClassScheduleValidationResult {
  const { startDate, endDate, slots } = input;
  if (!isValidVietnamDateKey(startDate)) {
    return { valid: false, code: 'INVALID_START_DATE', message: 'Start date must be a valid YYYY-MM-DD calendar date.' };
  }
  if (!isValidVietnamDateKey(endDate)) {
    return { valid: false, code: 'INVALID_END_DATE', message: 'End date must be a valid YYYY-MM-DD calendar date.' };
  }

  const todayKey = input.todayKey ?? vietnamDateKeyFromMs(input.nowMs ?? Date.now());
  if (input.requireFutureOrTodayStart && startDate < todayKey) {
    return {
      valid: false,
      code: 'START_DATE_IN_PAST',
      message: `Start date (${startDate}) cannot be earlier than today (${todayKey}).`,
    };
  }
  if (endDate < startDate) {
    return {
      valid: false,
      code: 'END_BEFORE_START',
      message: 'End date must be on or after the start date.',
    };
  }

  const rangeSpanDays = diffVietnamDays(startDate, endDate);
  if (rangeSpanDays > CLASS_SCHEDULE_MAX_TERM_DAYS) {
    return {
      valid: false,
      code: 'TERM_SPAN_EXCEEDED',
      message: `Class term cannot exceed ${CLASS_SCHEDULE_MAX_TERM_DAYS} days.`,
    };
  }

  if (input.overallTermStartDate !== undefined) {
    if (!isValidVietnamDateKey(input.overallTermStartDate)) {
      return { valid: false, code: 'INVALID_START_DATE', message: 'Overall term start date is invalid.' };
    }
    if (diffVietnamDays(input.overallTermStartDate, endDate) > CLASS_SCHEDULE_MAX_TERM_DAYS) {
      return {
        valid: false,
        code: 'TERM_SPAN_EXCEEDED',
        message: `Total class term span cannot exceed ${CLASS_SCHEDULE_MAX_TERM_DAYS} days.`,
      };
    }
  }

  const slotCheck = validateAndNormalizeSlots(slots);
  if (!slotCheck.ok) {
    return { valid: false, code: slotCheck.code, message: slotCheck.message };
  }

  const generatedSessionCount = countSlotSessionsInRange(startDate, endDate, slotCheck.normalizedSlots);
  if (generatedSessionCount < 1) {
    return {
      valid: false,
      code: 'NO_MATCHING_SESSIONS',
      message: 'The selected weekdays produce no sessions within this term window.',
    };
  }

  const frozenCount = input.existingFrozenRegularCount ?? 0;
  const totalRegularCount = generatedSessionCount + frozenCount;
  if (totalRegularCount > CLASS_SCHEDULE_MAX_OCCURRENCES) {
    return {
      valid: false,
      code: 'OCCURRENCE_CAP_EXCEEDED',
      message: `Total regular sessions (${totalRegularCount}) cannot exceed ${CLASS_SCHEDULE_MAX_OCCURRENCES}.`,
    };
  }

  if (input.plannedSessionCount !== undefined) {
    if (!Number.isInteger(input.plannedSessionCount) || input.plannedSessionCount !== totalRegularCount) {
      return {
        valid: false,
        code: 'PLANNED_SESSION_COUNT_MISMATCH',
        message: `plannedSessionCount (${String(input.plannedSessionCount)}) does not match generated session count (${totalRegularCount}).`,
      };
    }
  }

  const termStart = input.overallTermStartDate ?? startDate;
  return {
    valid: true,
    term: {
      startDate: termStart,
      endDate,
      endAtMs: termEndDateToVietnamUtcMs(endDate),
      plannedSessionCount: totalRegularCount,
    },
    normalizedSlots: slotCheck.normalizedSlots,
    generatedSessionCount,
    totalRegularCount,
  };
}

function addMonthsInclusiveEnd(startDate: string, months: number): string {
  const [year, month, day] = startDate.split('-').map(Number);
  const zeroBasedMonth = month - 1 + months;
  const targetYear = year + Math.floor(zeroBasedMonth / 12);
  const targetMonthIndex = ((zeroBasedMonth % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);
  const targetDateKey = new Date(Date.UTC(targetYear, targetMonthIndex, clampedDay)).toISOString().slice(0, 10);
  if (clampedDay < day) {
    return targetDateKey;
  }
  const inclusiveEnd = addVietnamDays(targetDateKey, -1);
  return inclusiveEnd < startDate ? startDate : inclusiveEnd;
}

export function computeTermEndDateFromPreset(
  startDate: string,
  slots: ClassScheduleSlot[],
  preset: ClassTermPresetInput,
  options: ComputeTermEndDateOptions = {},
): ComputeTermEndDateResult {
  if (!isValidVietnamDateKey(startDate)) {
    return { ok: false, code: 'INVALID_START_DATE', message: 'Start date must be a valid YYYY-MM-DD calendar date.' };
  }
  const slotCheck = validateAndNormalizeSlots(slots);
  if (!slotCheck.ok) {
    return { ok: false, code: slotCheck.code, message: slotCheck.message };
  }

  const normalizedPreset: ClassTermPreset = typeof preset === 'string' ? { kind: preset } : preset;
  let endDate: string;

  if (normalizedPreset.kind === '1_month') {
    endDate = addMonthsInclusiveEnd(startDate, 1);
  } else if (normalizedPreset.kind === '3_months') {
    endDate = addMonthsInclusiveEnd(startDate, 3);
  } else if (normalizedPreset.kind === 'custom') {
    endDate = normalizedPreset.endDate;
  } else if (normalizedPreset.kind === 'n_sessions') {
    const count = normalizedPreset.count;
    if (!Number.isInteger(count) || count < 1) {
      return { ok: false, code: 'INVALID_SESSION_COUNT', message: 'Session count must be an integer >= 1.' };
    }
    const frozen = options.existingFrozenRegularCount ?? 0;
    if (count + frozen > CLASS_SCHEDULE_MAX_OCCURRENCES) {
      return {
        ok: false,
        code: 'OCCURRENCE_CAP_EXCEEDED',
        message: `Requested sessions (${count + frozen}) exceed the ${CLASS_SCHEDULE_MAX_OCCURRENCES}-session cap.`,
      };
    }

    const slotsPerWeekday = new Array<number>(7).fill(0);
    for (const slot of slotCheck.normalizedSlots) {
      for (const wd of slot.weekdays) {
        slotsPerWeekday[wd] += 1;
      }
    }

    const overallStart = options.overallTermStartDate && isValidVietnamDateKey(options.overallTermStartDate)
      ? options.overallTermStartDate
      : startDate;
    const maxOffset = Math.max(
      0,
      CLASS_SCHEDULE_MAX_TERM_DAYS - diffVietnamDays(overallStart, startDate),
    );

    let matched = 0;
    let resolvedEndDate: string | null = null;
    for (let offset = 0; offset <= maxOffset; offset += 1) {
      const cursor = addVietnamDays(startDate, offset);
      matched += slotsPerWeekday[weekdayOfDateKey(cursor)];
      if (matched >= count) {
        resolvedEndDate = cursor;
        break;
      }
    }

    if (!resolvedEndDate) {
      return {
        ok: false,
        code: 'TERM_SPAN_EXCEEDED',
        message: `Cannot fit ${count} sessions within the ${CLASS_SCHEDULE_MAX_TERM_DAYS}-day term cap.`,
      };
    }
    endDate = resolvedEndDate;
  } else {
    return { ok: false, code: 'INVALID_END_DATE', message: 'Unsupported term preset.' };
  }

  const validation = validateClassTermAndSlots({
    startDate,
    endDate,
    slots: slotCheck.normalizedSlots,
    requireFutureOrTodayStart: options.requireFutureOrTodayStart,
    todayKey: options.todayKey,
    nowMs: options.nowMs,
    existingFrozenRegularCount: options.existingFrozenRegularCount,
    overallTermStartDate: options.overallTermStartDate,
  });

  if (!validation.valid) {
    return { ok: false, code: validation.code, message: validation.message };
  }

  return {
    ok: true,
    startDate: validation.term.startDate,
    endDate: validation.term.endDate,
    endAtMs: validation.term.endAtMs,
    plannedSessionCount: validation.term.plannedSessionCount,
    generatedSessionCount: validation.generatedSessionCount,
    term: validation.term,
  };
}

export interface BuildClassScheduleEventsParams {
  classId: string;
  className: string;
  teacherId: string;
  term: Pick<ClassTerm, 'startDate' | 'endDate'>;
  slots: ClassScheduleSlot[];
  effectiveFrom?: string;
  notifyStudents?: boolean;
  nowMs?: number;
  existingEventIds?: Iterable<string>;
  buildEventId?: (slot: ClassScheduleSlot, index: number) => string;
}

export function buildClassScheduleEvents(
  params: BuildClassScheduleEventsParams,
): TeacherScheduleEvent[] {
  const effectiveFrom = params.effectiveFrom ?? params.term.startDate;
  const nowMs = params.nowMs ?? Date.now();
  const notifyStudents = params.notifyStudents ?? true;
  const usedIds = new Set<string>(params.existingEventIds ?? []);
  const dateCompact = effectiveFrom.replace(/-/gu, '');
  const safeClassId = sanitizeEventIdSegment(params.classId, 48);

  return params.slots.map((slot, index) => {
    const sortedWeekdays = [...new Set(slot.weekdays)].sort((a, b) => a - b) as Weekday[];
    const safeSlotId = sanitizeEventIdSegment(slot.slotId, 48);
    const rawId = params.buildEventId
      ? params.buildEventId(slot, index)
      : `cls_${safeClassId}_${safeSlotId}_${dateCompact}`;
    const eventId = makeUniqueEventId(rawId, usedIds);

    const classSchedule: NonNullable<TeacherScheduleEvent['classSchedule']> = {
      classId: params.classId,
      slotId: slot.slotId,
      occurrenceKind: 'regular',
      effectiveFrom,
    };
    const trimmedLocation = slot.location?.trim();
    if (trimmedLocation) classSchedule.location = trimmedLocation;
    const trimmedMeetingUrl = slot.meetingUrl?.trim();
    if (trimmedMeetingUrl) classSchedule.meetingUrl = trimmedMeetingUrl;

    return {
      eventId,
      teacherId: params.teacherId,
      title: params.className.trim() || 'Class session',
      localDate: effectiveFrom,
      startMinute: slot.startMinute,
      durationMinutes: slot.durationMinutes,
      target: {
        kind: 'class',
        id: params.classId,
        label: params.className.trim() || params.classId,
      },
      recurrence: {
        frequency: 'weekdays',
        weekdays: sortedWeekdays,
        endDate: params.term.endDate,
      },
      canceled: false,
      notifyStudents,
      classSchedule,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
  });
}

export function buildClassScheduleSummary(
  slots: ClassScheduleSlot[],
  updatedAtMs = Date.now(),
): ScheduleSummary {
  const uniqueDays = new Set<Weekday>();
  const orderedSlots = [...slots]
    .map((slot) => {
      const displayDays = [...new Set(slot.weekdays)].sort(
        (a, b) => MON_FIRST_ORDER[a] - MON_FIRST_ORDER[b],
      );
      for (const wd of displayDays) uniqueDays.add(wd);
      return { slot, displayDays };
    })
    .sort((a, b) => {
      const aFirst = a.displayDays[0] !== undefined ? MON_FIRST_ORDER[a.displayDays[0]] : 99;
      const bFirst = b.displayDays[0] !== undefined ? MON_FIRST_ORDER[b.displayDays[0]] : 99;
      if (aFirst !== bFirst) return aFirst - bFirst;
      if (a.slot.startMinute !== b.slot.startMinute) return a.slot.startMinute - b.slot.startMinute;
      return a.slot.slotId.localeCompare(b.slot.slotId);
    });

  const parts = orderedSlots.map(({ slot, displayDays }) => {
    const daysText = displayDays.map((d) => WEEKDAY_SHORT_LABELS[d]).join(', ');
    const timeText = `${formatMinuteOfDay(slot.startMinute)}–${formatMinuteOfDay(slot.startMinute + slot.durationMinutes)}`;
    return orderedSlots.length === 1 ? `${daysText} · ${timeText}` : `${daysText} ${timeText}`;
  });

  return {
    label: parts.join(' · '),
    slotCount: slots.length,
    weekdays: [...uniqueDays].sort((a, b) => a - b),
    updatedAtMs,
  };
}

export function extractActiveSlotsFromClassEvents(
  classEvents: TeacherScheduleEvent[],
): ClassScheduleSlot[] {
  const regularEvents = classEvents.filter(
    (event) =>
      !event.canceled
      && event.classSchedule?.occurrenceKind === 'regular'
      && (event.recurrence?.frequency ?? 'none') !== 'none',
  );
  if (regularEvents.length === 0) return [];

  let latestEndDate = '';
  for (const event of regularEvents) {
    const end = event.recurrence?.endDate ?? '';
    if (end > latestEndDate) latestEndDate = end;
  }

  const activeEvents = latestEndDate
    ? regularEvents.filter((event) => (event.recurrence?.endDate ?? '') === latestEndDate)
    : regularEvents;

  const seenSlotIds = new Set<string>();
  const slots: ClassScheduleSlot[] = [];
  for (const event of activeEvents) {
    const slotId = event.classSchedule?.slotId || event.eventId;
    if (seenSlotIds.has(slotId)) continue;
    seenSlotIds.add(slotId);
    const weekdays: Weekday[] = event.recurrence?.frequency === 'weekdays' && event.recurrence.weekdays?.length
      ? ([...new Set(event.recurrence.weekdays)].sort((a, b) => a - b) as Weekday[])
      : [weekdayOfDateKey(event.localDate)];

    const slot: ClassScheduleSlot = {
      slotId,
      weekdays,
      startMinute: event.startMinute,
      durationMinutes: event.durationMinutes,
    };
    if (event.classSchedule?.location) slot.location = event.classSchedule.location;
    if (event.classSchedule?.meetingUrl) slot.meetingUrl = event.classSchedule.meetingUrl;
    slots.push(slot);
  }
  return slots;
}

export interface OccurrenceMigrationEntry {
  fromOccurrenceId: string;
  toOccurrenceId: string;
  matchStrategy: 'preserved_backward' | 'slot_id' | 'unique_weekday';
}

export interface PlanClassTimetableUpdateParams {
  classId: string;
  className: string;
  teacherId: string;
  existingTerm?: ClassTerm | null;
  existingClassEvents: TeacherScheduleEvent[];
  nextTerm?: Pick<ClassTerm, 'startDate' | 'endDate'> | null;
  nextSlots: ClassScheduleSlot[];
  effectiveFrom: string;
  existingAttendanceOccurrenceIds?: Iterable<string>;
  existingReminderOccurrenceIds?: Iterable<string>;
  notifyStudents?: boolean;
  nowMs?: number;
  todayKey?: string;
  buildEventId?: (slot: ClassScheduleSlot, index: number) => string;
}

export type PlanClassTimetableUpdateResult =
  | {
      ok: true;
      isLegacyBootstrap: boolean;
      effectiveFrom: string;
      term: ClassTerm;
      scheduleSummary: ScheduleSummary;
      keptEvents: TeacherScheduleEvent[];
      updatedExistingEvents: TeacherScheduleEvent[];
      removedEventIds: string[];
      preservedBackwardEvents: TeacherScheduleEvent[];
      createdEvents: TeacherScheduleEvent[];
      nextAllClassEvents: TeacherScheduleEvent[];
      occurrenceMigrations: OccurrenceMigrationEntry[];
      attendanceMigrations: OccurrenceMigrationEntry[];
      reminderMigrations: OccurrenceMigrationEntry[];
      obsoleteAttendanceOccurrenceIds: string[];
      obsoleteReminderOccurrenceIds: string[];
      totalRegularCount: number;
    }
  | {
      ok: false;
      code: ClassScheduleValidationErrorCode;
      message: string;
    };

function isBackwardCrossBoundaryMove(
  origDate: string,
  exception: TeacherScheduleException | undefined,
  effectiveFrom: string,
): boolean {
  return Boolean(
    origDate >= effectiveFrom
    && exception
    && !exception.canceled
    && exception.localDate
    && isValidVietnamDateKey(exception.localDate)
    && exception.localDate < effectiveFrom,
  );
}

function buildPreservedBackwardEvent(
  sourceEvent: TeacherScheduleEvent,
  origDate: string,
  exception: TeacherScheduleException,
  usedIds: Set<string>,
  nowMs: number,
): TeacherScheduleEvent {
  const baseId = `${sourceEvent.eventId}__bw_${origDate.replace(/-/gu, '')}`;
  const eventId = makeUniqueEventId(baseId, usedIds);
  const preservedException: StoredScheduleException = {
    kind: 'moved',
    canceled: false,
    originalDate: exception.originalDate ?? origDate,
    localDate: exception.localDate,
    startMinute: exception.startMinute ?? sourceEvent.startMinute,
    durationMinutes: exception.durationMinutes ?? sourceEvent.durationMinutes,
    ...(exception.reason !== undefined ? { reason: exception.reason } : {}),
    ...(exception.title !== undefined ? { title: exception.title } : {}),
  };

  return {
    ...sourceEvent,
    eventId,
    localDate: origDate,
    recurrence: { frequency: 'none' },
    canceled: false,
    exceptions: { [origDate]: preservedException },
    classSchedule: sourceEvent.classSchedule
      ? { ...sourceEvent.classSchedule, occurrenceKind: 'regular' }
      : undefined,
    updatedAtMs: nowMs,
  };
}

export function planClassTimetableUpdate(
  params: PlanClassTimetableUpdateParams,
): PlanClassTimetableUpdateResult {
  const nowMs = params.nowMs ?? Date.now();
  const existingRegularEvents = params.existingClassEvents.filter(
    (event) => !event.canceled && event.classSchedule?.occurrenceKind === 'regular',
  );
  const existingNonRegularEvents = params.existingClassEvents.filter(
    (event) => event.canceled || event.classSchedule?.occurrenceKind !== 'regular',
  );

  const isLegacyBootstrap = !params.existingTerm && existingRegularEvents.length === 0;
  if (isLegacyBootstrap) {
    const startDate = params.nextTerm?.startDate ?? params.effectiveFrom;
    const endDate = params.nextTerm?.endDate;
    if (!endDate) {
      return {
        ok: false,
        code: 'MISSING_TERM',
        message: 'A term startDate and endDate are required when bootstrapping a legacy class.',
      };
    }
    const validation = validateClassTermAndSlots({
      startDate,
      endDate,
      slots: params.nextSlots,
      nowMs,
      todayKey: params.todayKey,
    });
    if (!validation.valid) {
      return { ok: false, code: validation.code, message: validation.message };
    }
    const usedIds = new Set(params.existingClassEvents.map((e) => e.eventId));
    const createdEvents = buildClassScheduleEvents({
      classId: params.classId,
      className: params.className,
      teacherId: params.teacherId,
      term: validation.term,
      slots: validation.normalizedSlots,
      effectiveFrom: startDate,
      notifyStudents: params.notifyStudents,
      nowMs,
      existingEventIds: usedIds,
      buildEventId: params.buildEventId,
    });
    const scheduleSummary = buildClassScheduleSummary(validation.normalizedSlots, nowMs);
    return {
      ok: true,
      isLegacyBootstrap: true,
      effectiveFrom: startDate,
      term: validation.term,
      scheduleSummary,
      keptEvents: existingNonRegularEvents,
      updatedExistingEvents: [],
      removedEventIds: [],
      preservedBackwardEvents: [],
      createdEvents,
      nextAllClassEvents: [...existingNonRegularEvents, ...createdEvents],
      occurrenceMigrations: [],
      attendanceMigrations: [],
      reminderMigrations: [],
      obsoleteAttendanceOccurrenceIds: [],
      obsoleteReminderOccurrenceIds: [],
      totalRegularCount: validation.totalRegularCount,
    };
  }

  if (!isValidVietnamDateKey(params.effectiveFrom)) {
    return { ok: false, code: 'INVALID_START_DATE', message: 'effectiveFrom must be a valid YYYY-MM-DD calendar date.' };
  }

  const termStartDate = params.nextTerm?.startDate ?? params.existingTerm?.startDate ?? '';
  const termEndDate = params.nextTerm?.endDate ?? params.existingTerm?.endDate ?? '';
  if (!isValidVietnamDateKey(termStartDate)) {
    return { ok: false, code: 'INVALID_START_DATE', message: 'Term startDate must be a valid YYYY-MM-DD calendar date.' };
  }
  if (!isValidVietnamDateKey(termEndDate)) {
    return { ok: false, code: 'INVALID_END_DATE', message: 'Term endDate must be a valid YYYY-MM-DD calendar date.' };
  }
  if (termEndDate < termStartDate) {
    return { ok: false, code: 'END_BEFORE_START', message: 'Term endDate must be on or after startDate.' };
  }
  if (params.effectiveFrom < termStartDate || params.effectiveFrom > termEndDate) {
    return {
      ok: false,
      code: 'EFFECTIVE_FROM_OUT_OF_TERM',
      message: `effectiveFrom (${params.effectiveFrom}) must fall within [${termStartDate}, ${termEndDate}].`,
    };
  }

  const previousDay = addVietnamDays(params.effectiveFrom, -1);
  const keptEvents: TeacherScheduleEvent[] = [...existingNonRegularEvents];
  const updatedExistingEvents: TeacherScheduleEvent[] = [];
  const removedEventIds: string[] = [];
  const preservedBackwardEvents: TeacherScheduleEvent[] = [];
  const backwardMigrations: OccurrenceMigrationEntry[] = [];

  interface ReplacedFutureOcc {
    occurrenceId: string;
    originalDate: string;
    slotId?: string;
  }
  const replacedFutureOccurrences: ReplacedFutureOcc[] = [];
  const usedIds = new Set(params.existingClassEvents.map((e) => e.eventId));

  for (const event of existingRegularEvents) {
    const eventRecurrence = event.recurrence ?? { frequency: 'none' as const };
    const eventEndDate = eventRecurrence.endDate;
    const singleDateEffective =
      eventRecurrence.frequency === 'none'
        ? (event.exceptions?.[event.localDate]?.localDate ?? event.localDate)
        : event.localDate;
    const isSingleDateBeforeCutoff =
      eventRecurrence.frequency === 'none' && singleDateEffective < params.effectiveFrom;
    const isRecurringBeforeCutoff =
      eventRecurrence.frequency !== 'none'
      && eventEndDate !== undefined
      && eventEndDate < params.effectiveFrom;

    if (isSingleDateBeforeCutoff || isRecurringBeforeCutoff) {
      // Already frozen before effectiveFrom (including any forward cross-boundary moves on it).
      keptEvents.push(event);
      continue;
    }

    const allDates = expandScheduleDates(event, nowMs, { includeCanceled: true });
    const futureDates = allDates.filter((d) => d >= params.effectiveFrom);

    // Extract backward cross-boundary moves (originalDate >= effectiveFrom, moved to < effectiveFrom)
    const backwardOrigDates = new Set<string>();
    for (const origDate of futureDates) {
      const ex = event.exceptions?.[origDate];
      if (isBackwardCrossBoundaryMove(origDate, ex, params.effectiveFrom)) {
        backwardOrigDates.add(origDate);
        const preserved = buildPreservedBackwardEvent(event, origDate, ex!, usedIds, nowMs);
        preservedBackwardEvents.push(preserved);
        backwardMigrations.push({
          fromOccurrenceId: `${event.eventId}__${origDate}`,
          toOccurrenceId: `${preserved.eventId}__${origDate}`,
          matchStrategy: 'preserved_backward',
        });
      } else {
        replacedFutureOccurrences.push({
          occurrenceId: `${event.eventId}__${origDate}`,
          originalDate: origDate,
          slotId: event.classSchedule?.slotId,
        });
      }
    }

    if (event.localDate >= params.effectiveFrom) {
      // Future-staged event completely on/after effectiveFrom: replace it cleanly
      removedEventIds.push(event.eventId);
      continue;
    }

    // Spanning event (localDate < effectiveFrom, endDate >= effectiveFrom or unbounded):
    // Truncate endDate to previousDay and prune exceptions for origDate >= effectiveFrom,
    // while preserving ALL pre-cutoff exceptions (including forward cross-boundary moves!).
    const nextExceptions: Record<string, TeacherScheduleException> = {};
    for (const [exDate, exVal] of Object.entries(event.exceptions ?? {})) {
      if (exDate < params.effectiveFrom) {
        nextExceptions[exDate] = exVal;
      }
    }

    const truncatedEvent: TeacherScheduleEvent = {
      ...event,
      recurrence: eventRecurrence.frequency === 'none'
        ? { frequency: 'none' }
        : {
            frequency: eventRecurrence.frequency,
            ...(eventRecurrence.weekdays ? { weekdays: [...eventRecurrence.weekdays] } : {}),
            endDate: previousDay,
          },
      updatedAtMs: nowMs,
    };
    if (Object.keys(nextExceptions).length > 0) {
      truncatedEvent.exceptions = nextExceptions;
    } else {
      delete truncatedEvent.exceptions;
    }

    const remainingDates = expandScheduleDates(truncatedEvent, nowMs, { includeCanceled: true });
    if (remainingDates.length === 0) {
      removedEventIds.push(event.eventId);
    } else {
      updatedExistingEvents.push(truncatedEvent);
    }
  }

  const frozenRegularEvents = [
    ...keptEvents.filter((e) => !e.canceled && e.classSchedule?.occurrenceKind === 'regular'),
    ...updatedExistingEvents,
    ...preservedBackwardEvents,
  ];
  const existingFrozenRegularCount = frozenRegularEvents.reduce(
    (sum, event) => sum + expandScheduleDates(event, nowMs, { includeCanceled: true }).length,
    0,
  );

  const validation = validateClassTermAndSlots({
    startDate: params.effectiveFrom,
    endDate: termEndDate,
    slots: params.nextSlots,
    nowMs,
    todayKey: params.todayKey,
    existingFrozenRegularCount,
    overallTermStartDate: termStartDate,
  });
  if (!validation.valid) {
    return { ok: false, code: validation.code, message: validation.message };
  }

  const createdEvents = buildClassScheduleEvents({
    classId: params.classId,
    className: params.className,
    teacherId: params.teacherId,
    term: { startDate: termStartDate, endDate: termEndDate },
    slots: validation.normalizedSlots,
    effectiveFrom: params.effectiveFrom,
    notifyStudents: params.notifyStudents,
    nowMs,
    existingEventIds: usedIds,
    buildEventId: params.buildEventId,
  });

  // Match replaced future occurrences to new occurrences: slotId-first, then unique weekday (same localDate) fallback
  interface NewFutureOcc {
    occurrenceId: string;
    localDate: string;
    slotId?: string;
  }
  const newFutureOccurrences: NewFutureOcc[] = [];
  for (const event of createdEvents) {
    for (const date of expandScheduleDates(event, nowMs, { includeCanceled: true })) {
      newFutureOccurrences.push({
        occurrenceId: `${event.eventId}__${date}`,
        localDate: date,
        slotId: event.classSchedule?.slotId,
      });
    }
  }

  const newBySlotAndDate = new Map<string, NewFutureOcc>();
  const newByDate = new Map<string, NewFutureOcc[]>();
  for (const occ of newFutureOccurrences) {
    if (occ.slotId) {
      newBySlotAndDate.set(`${occ.slotId}::${occ.localDate}`, occ);
    }
    const list = newByDate.get(occ.localDate) ?? [];
    list.push(occ);
    newByDate.set(occ.localDate, list);
  }

  const oldCountByDate = new Map<string, number>();
  for (const occ of replacedFutureOccurrences) {
    oldCountByDate.set(occ.originalDate, (oldCountByDate.get(occ.originalDate) ?? 0) + 1);
  }

  const matchedNewOccurrenceIds = new Set<string>();
  const slotAndWeekdayMigrations: OccurrenceMigrationEntry[] = [];
  const unmatchedReplacedIds = new Set<string>();

  // Pass 1: slotId-first exact matching
  const pendingFallback: ReplacedFutureOcc[] = [];
  for (const oldOcc of replacedFutureOccurrences) {
    if (oldOcc.slotId) {
      const exact = newBySlotAndDate.get(`${oldOcc.slotId}::${oldOcc.originalDate}`);
      if (exact && !matchedNewOccurrenceIds.has(exact.occurrenceId)) {
        matchedNewOccurrenceIds.add(exact.occurrenceId);
        if (oldOcc.occurrenceId !== exact.occurrenceId) {
          slotAndWeekdayMigrations.push({
            fromOccurrenceId: oldOcc.occurrenceId,
            toOccurrenceId: exact.occurrenceId,
            matchStrategy: 'slot_id',
          });
        }
        continue;
      }
    }
    pendingFallback.push(oldOcc);
  }

  // Pass 2: unique weekday (same localDate) fallback when slotId did not match
  for (const oldOcc of pendingFallback) {
    const candidates = (newByDate.get(oldOcc.originalDate) ?? []).filter(
      (candidate) => !matchedNewOccurrenceIds.has(candidate.occurrenceId),
    );
    const oldOnSameDate = oldCountByDate.get(oldOcc.originalDate) ?? 0;
    const totalNewOnSameDate = (newByDate.get(oldOcc.originalDate) ?? []).length;
    if (oldOnSameDate === 1 && totalNewOnSameDate === 1 && candidates.length === 1) {
      const match = candidates[0];
      matchedNewOccurrenceIds.add(match.occurrenceId);
      if (oldOcc.occurrenceId !== match.occurrenceId) {
        slotAndWeekdayMigrations.push({
          fromOccurrenceId: oldOcc.occurrenceId,
          toOccurrenceId: match.occurrenceId,
          matchStrategy: 'unique_weekday',
        });
      }
    } else {
      unmatchedReplacedIds.add(oldOcc.occurrenceId);
    }
  }

  const occurrenceMigrations = [...backwardMigrations, ...slotAndWeekdayMigrations];
  const existingAttendanceSet = new Set<string>(params.existingAttendanceOccurrenceIds ?? []);
  const existingReminderSet = new Set<string>(params.existingReminderOccurrenceIds ?? []);

  const attendanceMigrations = occurrenceMigrations.filter((m) => existingAttendanceSet.has(m.fromOccurrenceId));
  const reminderMigrations = occurrenceMigrations.filter((m) => existingReminderSet.has(m.fromOccurrenceId));
  const obsoleteAttendanceOccurrenceIds = [...unmatchedReplacedIds].filter((id) => existingAttendanceSet.has(id));
  const obsoleteReminderOccurrenceIds = [...unmatchedReplacedIds].filter((id) => existingReminderSet.has(id));

  const nextAllClassEvents = [
    ...keptEvents,
    ...updatedExistingEvents,
    ...preservedBackwardEvents,
    ...createdEvents,
  ];
  const scheduleSummary = buildClassScheduleSummary(validation.normalizedSlots, nowMs);

  return {
    ok: true,
    isLegacyBootstrap: false,
    effectiveFrom: params.effectiveFrom,
    term: validation.term,
    scheduleSummary,
    keptEvents,
    updatedExistingEvents,
    removedEventIds,
    preservedBackwardEvents,
    createdEvents,
    nextAllClassEvents,
    occurrenceMigrations,
    attendanceMigrations,
    reminderMigrations,
    obsoleteAttendanceOccurrenceIds,
    obsoleteReminderOccurrenceIds,
    totalRegularCount: validation.totalRegularCount,
  };
}

export interface PlanClassTermExtensionParams {
  classId: string;
  className: string;
  teacherId: string;
  currentStatus: unknown;
  oldTerm: ClassTerm;
  existingClassEvents: TeacherScheduleEvent[];
  slots?: ClassScheduleSlot[];
  preset?: ClassTermPresetInput;
  customEndDate?: string;
  notifyStudents?: boolean;
  nowMs?: number;
  todayKey?: string;
  buildEventId?: (slot: ClassScheduleSlot, index: number) => string;
}

export type PlanClassTermExtensionResult =
  | {
      ok: true;
      effectiveFrom: string;
      isGapExtension: boolean;
      nextStatus: ClassStatus;
      term: ClassTerm;
      updatedEvents: TeacherScheduleEvent[];
      createdEvents: TeacherScheduleEvent[];
      nextAllClassEvents: TeacherScheduleEvent[];
      addedSessionCount: number;
      totalRegularCount: number;
    }
  | {
      ok: false;
      code: ClassScheduleValidationErrorCode;
      message: string;
    };

export function planClassTermExtension(
  params: PlanClassTermExtensionParams,
): PlanClassTermExtensionResult {
  const nowMs = params.nowMs ?? Date.now();
  const storedStatus = normalizeClassStatus(params.currentStatus, true);
  if (storedStatus === 'archived' || storedStatus === 'deleted') {
    return {
      ok: false,
      code: 'CLASS_NOT_EXTENDABLE',
      message: `Cannot extend a class in "${storedStatus}" status.`,
    };
  }

  if (!isValidVietnamDateKey(params.oldTerm.startDate) || !isValidVietnamDateKey(params.oldTerm.endDate)) {
    return { ok: false, code: 'INVALID_END_DATE', message: 'Existing class term dates are invalid.' };
  }

  const todayKey = params.todayKey ?? vietnamDateKeyFromMs(nowMs);
  const dayAfterOldEnd = addVietnamDays(params.oldTerm.endDate, 1);
  const effectiveFrom = todayKey > dayAfterOldEnd ? todayKey : dayAfterOldEnd;
  const isGapExtension = effectiveFrom > dayAfterOldEnd;

  const activeSlots = params.slots ?? extractActiveSlotsFromClassEvents(params.existingClassEvents);
  if (activeSlots.length === 0) {
    return { ok: false, code: 'NO_ACTIVE_SLOTS', message: 'No active timetable slots found to extend.' };
  }

  const existingRegularEvents = params.existingClassEvents.filter(
    (event) => !event.canceled && event.classSchedule?.occurrenceKind === 'regular',
  );
  const existingRegularCount = existingRegularEvents.reduce(
    (sum, event) => sum + expandScheduleDates(event, nowMs, { includeCanceled: true }).length,
    0,
  );

  const presetInput: ClassTermPresetInput = params.preset
    ?? (params.customEndDate ? { kind: 'custom', endDate: params.customEndDate } : { kind: '1_month' });

  const computed = computeTermEndDateFromPreset(effectiveFrom, activeSlots, presetInput, {
    nowMs,
    todayKey,
    existingFrozenRegularCount: existingRegularCount,
    overallTermStartDate: params.oldTerm.startDate,
  });

  if (!computed.ok) {
    return { ok: false, code: computed.code, message: computed.message };
  }
  if (computed.endDate <= params.oldTerm.endDate) {
    return {
      ok: false,
      code: 'END_NOT_EXTENDED',
      message: `New end date (${computed.endDate}) must be after current end date (${params.oldTerm.endDate}).`,
    };
  }

  const updatedEvents: TeacherScheduleEvent[] = [];
  let createdEvents: TeacherScheduleEvent[] = [];
  let nextAllClassEvents: TeacherScheduleEvent[];

  if (!isGapExtension) {
    // Contiguous extension: extend recurrence.endDate in-place on latest active regular events
    const extendableIds = new Set(
      existingRegularEvents
        .filter((event) => (event.recurrence?.frequency ?? 'none') !== 'none' && event.recurrence?.endDate === params.oldTerm.endDate)
        .map((event) => event.eventId),
    );

    if (extendableIds.size > 0) {
      nextAllClassEvents = params.existingClassEvents.map((event) => {
        if (!extendableIds.has(event.eventId)) return event;
        const eventRecurrence = event.recurrence ?? { frequency: 'none' as const };
        const extended: TeacherScheduleEvent = {
          ...event,
          recurrence: {
            frequency: eventRecurrence.frequency,
            ...(eventRecurrence.weekdays ? { weekdays: [...eventRecurrence.weekdays] } : {}),
            endDate: computed.endDate,
          },
          updatedAtMs: nowMs,
        };
        updatedEvents.push(extended);
        return extended;
      });
    } else {
      const usedIds = new Set(params.existingClassEvents.map((e) => e.eventId));
      createdEvents = buildClassScheduleEvents({
        classId: params.classId,
        className: params.className,
        teacherId: params.teacherId,
        term: { startDate: params.oldTerm.startDate, endDate: computed.endDate },
        slots: activeSlots,
        effectiveFrom,
        notifyStudents: params.notifyStudents,
        nowMs,
        existingEventIds: usedIds,
        buildEventId: params.buildEventId,
      });
      nextAllClassEvents = [...params.existingClassEvents, ...createdEvents];
    }
  } else {
    // Gap / late extension: freeze old events at oldTerm.endDate and add fresh regular events from effectiveFrom (todayKey)
    const usedIds = new Set(params.existingClassEvents.map((e) => e.eventId));
    createdEvents = buildClassScheduleEvents({
      classId: params.classId,
      className: params.className,
      teacherId: params.teacherId,
      term: { startDate: params.oldTerm.startDate, endDate: computed.endDate },
      slots: activeSlots,
      effectiveFrom,
      notifyStudents: params.notifyStudents,
      nowMs,
      existingEventIds: usedIds,
      buildEventId: params.buildEventId,
    });
    nextAllClassEvents = [...params.existingClassEvents, ...createdEvents];
  }

  // Recompute exact total regular count across nextAllClassEvents
  const totalRegularCount = nextAllClassEvents
    .filter((e) => !e.canceled && e.classSchedule?.occurrenceKind === 'regular')
    .reduce((sum, e) => sum + expandScheduleDates(e, nowMs, { includeCanceled: true }).length, 0);

  if (totalRegularCount > CLASS_SCHEDULE_MAX_OCCURRENCES) {
    return {
      ok: false,
      code: 'OCCURRENCE_CAP_EXCEEDED',
      message: `Extended total regular sessions (${totalRegularCount}) cannot exceed ${CLASS_SCHEDULE_MAX_OCCURRENCES}.`,
    };
  }

  const nextStatus: ClassStatus = storedStatus === 'paused' ? 'paused' : 'active';
  const nextTerm: ClassTerm = {
    startDate: params.oldTerm.startDate,
    endDate: computed.endDate,
    endAtMs: computed.endAtMs,
    plannedSessionCount: totalRegularCount,
  };

  return {
    ok: true,
    effectiveFrom,
    isGapExtension,
    nextStatus,
    term: nextTerm,
    updatedEvents,
    createdEvents,
    nextAllClassEvents,
    addedSessionCount: computed.generatedSessionCount,
    totalRegularCount,
  };
}

export interface PlanLifecycleOffExceptionsParams {
  action: 'resume' | 'restore';
  classEvents: TeacherScheduleEvent[];
  pausedOrArchivedAtMs: number;
  nowMs: number;
  termEndAtMs: number;
  attendedOccurrenceIds: Iterable<string>;
}

export interface MaterializedOffException {
  eventId: string;
  occurrenceId: string;
  originalDate: string;
  exception: StoredScheduleException;
}

export interface PlanLifecycleOffExceptionsResult {
  reason: 'Class paused' | 'Class archived';
  windowStartMs: number;
  windowEndMs: number;
  transitionToCompleted: boolean;
  materializedExceptions: MaterializedOffException[];
  updatedEvents: TeacherScheduleEvent[];
  nextClassEvents: TeacherScheduleEvent[];
}

export function planLifecyclePauseRestoreOffExceptions(
  params: PlanLifecycleOffExceptionsParams,
): PlanLifecycleOffExceptionsResult {
  const reason: 'Class paused' | 'Class archived' =
    params.action === 'resume' ? 'Class paused' : 'Class archived';
  const windowStartMs = params.pausedOrArchivedAtMs;
  const windowEndMs = Math.min(params.nowMs, params.termEndAtMs);
  const transitionToCompleted = params.nowMs > params.termEndAtMs;

  if (windowEndMs <= windowStartMs) {
    return {
      reason,
      windowStartMs,
      windowEndMs,
      transitionToCompleted,
      materializedExceptions: [],
      updatedEvents: [],
      nextClassEvents: params.classEvents,
    };
  }

  const attendedSet = new Set<string>(params.attendedOccurrenceIds);
  const occurrences = buildScheduleOccurrences(params.classEvents, params.nowMs, { includeCanceled: false });
  const eventMap = new Map<string, TeacherScheduleEvent>(
    params.classEvents.map((event) => [event.eventId, event]),
  );
  const mutatedByEventId = new Map<string, TeacherScheduleEvent>();
  const materializedExceptions: MaterializedOffException[] = [];

  for (const occ of occurrences) {
    if (occ.startAtMs < windowStartMs || occ.startAtMs >= windowEndMs) continue;
    if (attendedSet.has(occ.occurrenceId)) continue;

    const currentEvent = mutatedByEventId.get(occ.eventId) ?? eventMap.get(occ.eventId);
    if (!currentEvent) continue;

    const originalDate = extractOriginalDateFromOccurrenceId(occ.occurrenceId, currentEvent.eventId);
    if (!originalDate) continue;

    const prevEx = currentEvent.exceptions?.[originalDate];
    const offException: StoredScheduleException = {
      ...(prevEx ?? {}),
      kind: 'off',
      canceled: true,
      reason,
      originalDate: prevEx?.originalDate ?? originalDate,
    };

    const nextEvent: TeacherScheduleEvent = {
      ...currentEvent,
      exceptions: {
        ...(currentEvent.exceptions ?? {}),
        [originalDate]: offException,
      },
      updatedAtMs: params.nowMs,
    };
    mutatedByEventId.set(currentEvent.eventId, nextEvent);
    materializedExceptions.push({
      eventId: currentEvent.eventId,
      occurrenceId: occ.occurrenceId,
      originalDate,
      exception: offException,
    });
  }

  const updatedEvents = [...mutatedByEventId.values()];
  const nextClassEvents = params.classEvents.map(
    (event) => mutatedByEventId.get(event.eventId) ?? event,
  );

  return {
    reason,
    windowStartMs,
    windowEndMs,
    transitionToCompleted,
    materializedExceptions,
    updatedEvents,
    nextClassEvents,
  };
}

export type ExceptionOperationErrorCode =
  | 'INVALID_EXCEPTION_INPUT'
  | 'OCCURRENCE_NOT_FOUND'
  | 'ALREADY_CANCELED'
  | 'NOT_A_DAY_OFF'
  | 'USE_CANCEL_ADHOC'
  | 'USE_DAY_OFF'
  | 'SESSION_CANCELED'
  | 'SESSION_HAS_ATTENDANCE'
  | 'MAKEUP_IN_USE'
  | 'OVERLAP_CONFLICT';

export interface PairedMakeupInput {
  localDate: string;
  startMinute: number;
  durationMinutes: number;
  title?: string;
  reason?: string;
}

export interface ValidateExceptionOperationParams {
  action: ScheduleExceptionAction;
  classId: string;
  className: string;
  teacherId: string;
  classEvents: TeacherScheduleEvent[];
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
  /** Occurrences with any attendance records or rollCallTaken (blocks day_off & cancel_adhoc) */
  attendedOccurrenceIds?: Iterable<string>;
  /** Occurrences with rollCallTaken (blocks reschedule; defaults to attendedOccurrenceIds if omitted) */
  rollCallTakenOccurrenceIds?: Iterable<string>;
  notifyStudents?: boolean;
  nowMs?: number;
  buildEventId?: (kind: 'extra' | 'makeup', localDate: string) => string;
}

export interface ExceptionNotificationPlan {
  action: 'canceled' | 'updated' | 'created';
  occurrence: TeacherScheduleOccurrence;
  defaultNotifyStudents: boolean;
}

export type ValidateExceptionOperationResult =
  | {
      ok: true;
      action: ScheduleExceptionAction;
      updatedEvents: TeacherScheduleEvent[];
      createdEvents: TeacherScheduleEvent[];
      nextAllClassEvents: TeacherScheduleEvent[];
      affectedOccurrences: TeacherScheduleOccurrence[];
      notificationPlans: ExceptionNotificationPlan[];
    }
  | {
      ok: false;
      code: ExceptionOperationErrorCode;
      message: string;
      linkedMakeupEventId?: string;
      linkedMakeupOccurrenceId?: string;
      conflictOccurrence?: TeacherScheduleOccurrence;
    };

function validateSingleSlotTiming(
  localDate: string | undefined,
  startMinute: number | undefined,
  durationMinutes: number | undefined,
): { ok: true; localDate: string; startMinute: number; durationMinutes: number } | { ok: false; message: string } {
  if (!localDate || !isValidVietnamDateKey(localDate)) {
    return { ok: false, message: 'A valid YYYY-MM-DD localDate is required.' };
  }
  if (!Number.isInteger(startMinute) || startMinute! < 0 || startMinute! >= CLASS_SCHEDULE_DAY_MINUTES) {
    return { ok: false, message: 'startMinute must be an integer between 0 and 1439.' };
  }
  if (
    !Number.isInteger(durationMinutes)
    || durationMinutes! < CLASS_SCHEDULE_MIN_DURATION_MINUTES
    || durationMinutes! > CLASS_SCHEDULE_MAX_DURATION_MINUTES
  ) {
    return { ok: false, message: 'durationMinutes must be an integer between 1 and 720.' };
  }
  if (startMinute! + durationMinutes! > CLASS_SCHEDULE_DAY_MINUTES) {
    return { ok: false, message: 'Session cannot cross midnight.' };
  }
  return {
    ok: true,
    localDate,
    startMinute: startMinute!,
    durationMinutes: durationMinutes!,
  };
}

function findIntraClassOverlap(
  startAtMs: number,
  endAtMs: number,
  existingOccurrences: TeacherScheduleOccurrence[],
  excludeOccurrenceIds: Set<string>,
): TeacherScheduleOccurrence | null {
  return (
    existingOccurrences.find(
      (occ) =>
        !occ.canceled
        && !excludeOccurrenceIds.has(occ.occurrenceId)
        && intervalsOverlap(startAtMs, endAtMs, occ.startAtMs, occ.endAtMs),
    ) ?? null
  );
}

function buildAdhocClassEvent(params: {
  kind: 'extra' | 'makeup';
  classId: string;
  className: string;
  teacherId: string;
  localDate: string;
  startMinute: number;
  durationMinutes: number;
  title?: string;
  reason?: string;
  linkedOriginalDate?: string;
  linkedOriginalOccurrenceId?: string;
  notifyStudents: boolean;
  nowMs: number;
  usedIds: Set<string>;
  buildEventId?: (kind: 'extra' | 'makeup', localDate: string) => string;
}): TeacherScheduleEvent {
  const safeClassId = sanitizeEventIdSegment(params.classId, 48);
  const dateCompact = params.localDate.replace(/-/gu, '');
  const rawId = params.buildEventId
    ? params.buildEventId(params.kind, params.localDate)
    : `cls_${safeClassId}_${params.kind}_${dateCompact}`;
  const eventId = makeUniqueEventId(rawId, params.usedIds);

  const classSchedule: NonNullable<TeacherScheduleEvent['classSchedule']> = {
    classId: params.classId,
    occurrenceKind: params.kind,
  };
  if (params.linkedOriginalDate) classSchedule.linkedOriginalDate = params.linkedOriginalDate;
  if (params.linkedOriginalOccurrenceId) classSchedule.linkedOriginalOccurrenceId = params.linkedOriginalOccurrenceId;

  const event: TeacherScheduleEvent = {
    eventId,
    teacherId: params.teacherId,
    title: params.title?.trim() || params.className.trim() || 'Class session',
    localDate: params.localDate,
    startMinute: params.startMinute,
    durationMinutes: params.durationMinutes,
    target: {
      kind: 'class',
      id: params.classId,
      label: params.className.trim() || params.classId,
    },
    recurrence: { frequency: 'none' },
    canceled: false,
    notifyStudents: params.notifyStudents,
    classSchedule,
    createdAtMs: params.nowMs,
    updatedAtMs: params.nowMs,
  };
  const trimmedReason = params.reason?.trim();
  if (trimmedReason) event.notes = trimmedReason;
  return event;
}

export function validateExceptionOperation(
  params: ValidateExceptionOperationParams,
): ValidateExceptionOperationResult {
  const nowMs = params.nowMs ?? Date.now();
  const attendedSet = new Set<string>(params.attendedOccurrenceIds ?? []);
  const rollCallSet = params.rollCallTakenOccurrenceIds !== undefined
    ? new Set<string>(params.rollCallTakenOccurrenceIds)
    : attendedSet;
  const usedIds = new Set(params.classEvents.map((e) => e.eventId));
  const eventMap = new Map(params.classEvents.map((e) => [e.eventId, e]));
  const allOccurrencesWithCanceled = buildScheduleOccurrences(params.classEvents, nowMs, { includeCanceled: true });
  const activeOccurrences = allOccurrencesWithCanceled.filter((o) => !o.canceled);

  const findOccurrence = (occurrenceId?: string) =>
    occurrenceId ? allOccurrencesWithCanceled.find((o) => o.occurrenceId === occurrenceId) : undefined;

  if (params.action === 'day_off') {
    const target = findOccurrence(params.occurrenceId);
    if (!target) {
      return { ok: false, code: 'OCCURRENCE_NOT_FOUND', message: 'Target session occurrence was not found.' };
    }
    const sourceEvent = eventMap.get(target.eventId);
    if (!sourceEvent) {
      return { ok: false, code: 'OCCURRENCE_NOT_FOUND', message: 'Target session event was not found.' };
    }
    if (sourceEvent.classSchedule?.occurrenceKind && sourceEvent.classSchedule.occurrenceKind !== 'regular') {
      return {
        ok: false,
        code: 'USE_CANCEL_ADHOC',
        message: 'Extra and make-up sessions must be canceled with cancel_adhoc.',
      };
    }
    if (target.canceled || target.exceptionKind === 'off') {
      return { ok: false, code: 'ALREADY_CANCELED', message: 'This session is already marked as a day off.' };
    }
    if (attendedSet.has(target.occurrenceId)) {
      return {
        ok: false,
        code: 'SESSION_HAS_ATTENDANCE',
        message: 'Cannot mark a session as day off after attendance has been recorded.',
      };
    }

    const originalDate = extractOriginalDateFromOccurrenceId(target.occurrenceId, sourceEvent.eventId);
    if (!originalDate) {
      return { ok: false, code: 'INVALID_EXCEPTION_INPUT', message: 'Could not derive originalDate from occurrenceId.' };
    }

    const createdEvents: TeacherScheduleEvent[] = [];
    let pairedMakeupEvent: TeacherScheduleEvent | undefined;
    let pairedMakeupOccurrence: TeacherScheduleOccurrence | undefined;

    if (params.pairedMakeup) {
      const timing = validateSingleSlotTiming(
        params.pairedMakeup.localDate,
        params.pairedMakeup.startMinute,
        params.pairedMakeup.durationMinutes,
      );
      if (!timing.ok) {
        return { ok: false, code: 'INVALID_EXCEPTION_INPUT', message: timing.message };
      }
      const startAtMs = localDateTimeToVietnamUtcMs(timing.localDate, timing.startMinute);
      const endAtMs = startAtMs + timing.durationMinutes * 60_000;
      const conflict = findIntraClassOverlap(
        startAtMs,
        endAtMs,
        activeOccurrences,
        new Set([target.occurrenceId]),
      );
      if (conflict) {
        return {
          ok: false,
          code: 'OVERLAP_CONFLICT',
          message: `Paired make-up overlaps with "${conflict.title}" on ${conflict.localDate}.`,
          conflictOccurrence: conflict,
        };
      }

      pairedMakeupEvent = buildAdhocClassEvent({
        kind: 'makeup',
        classId: params.classId,
        className: params.className,
        teacherId: params.teacherId,
        localDate: timing.localDate,
        startMinute: timing.startMinute,
        durationMinutes: timing.durationMinutes,
        title: params.pairedMakeup.title,
        reason: params.pairedMakeup.reason ?? params.reason,
        linkedOriginalDate: originalDate,
        linkedOriginalOccurrenceId: target.occurrenceId,
        notifyStudents: params.notifyStudents ?? true,
        nowMs,
        usedIds,
        buildEventId: params.buildEventId,
      });
      createdEvents.push(pairedMakeupEvent);
      pairedMakeupOccurrence = buildScheduleOccurrences([pairedMakeupEvent], nowMs)[0];
    }

    const prevEx = sourceEvent.exceptions?.[originalDate];
    const offException: StoredScheduleException = {
      ...(prevEx ?? {}),
      kind: 'off',
      canceled: true,
      reason: params.reason?.trim() || 'Day off',
      originalDate: prevEx?.originalDate ?? originalDate,
      ...(pairedMakeupEvent && pairedMakeupOccurrence
        ? {
            linkedMakeupEventId: pairedMakeupEvent.eventId,
            linkedMakeupOccurrenceId: pairedMakeupOccurrence.occurrenceId,
          }
        : {}),
    };

    const updatedEvent: TeacherScheduleEvent = {
      ...sourceEvent,
      exceptions: {
        ...(sourceEvent.exceptions ?? {}),
        [originalDate]: offException,
      },
      updatedAtMs: nowMs,
    };

    const nextAllClassEvents = [
      ...params.classEvents.map((e) => (e.eventId === updatedEvent.eventId ? updatedEvent : e)),
      ...createdEvents,
    ];
    const updatedTargetOcc = buildScheduleOccurrences([updatedEvent], nowMs, { includeCanceled: true })
      .find((o) => o.occurrenceId === target.occurrenceId)!;

    const affectedOccurrences = pairedMakeupOccurrence
      ? [updatedTargetOcc, pairedMakeupOccurrence]
      : [updatedTargetOcc];
    const defaultNotifyOff = !target.isPast;
    const notificationPlans: ExceptionNotificationPlan[] = [
      { action: 'canceled', occurrence: updatedTargetOcc, defaultNotifyStudents: defaultNotifyOff },
    ];
    if (pairedMakeupOccurrence) {
      notificationPlans.push({
        action: 'created',
        occurrence: pairedMakeupOccurrence,
        defaultNotifyStudents: !pairedMakeupOccurrence.isPast,
      });
    }

    return {
      ok: true,
      action: 'day_off',
      updatedEvents: [updatedEvent],
      createdEvents,
      nextAllClassEvents,
      affectedOccurrences,
      notificationPlans,
    };
  }

  if (params.action === 'restore_day_off') {
    const target = findOccurrence(params.occurrenceId);
    if (!target) {
      return { ok: false, code: 'OCCURRENCE_NOT_FOUND', message: 'Target day-off occurrence was not found.' };
    }
    const sourceEvent = eventMap.get(target.eventId);
    if (!sourceEvent) {
      return { ok: false, code: 'OCCURRENCE_NOT_FOUND', message: 'Target session event was not found.' };
    }
    const originalDate = extractOriginalDateFromOccurrenceId(target.occurrenceId, sourceEvent.eventId);
    if (!originalDate) {
      return { ok: false, code: 'INVALID_EXCEPTION_INPUT', message: 'Could not derive originalDate from occurrenceId.' };
    }
    const existingEx = sourceEvent.exceptions?.[originalDate];
    if (!existingEx || !existingEx.canceled || (existingEx.kind && existingEx.kind !== 'off')) {
      return { ok: false, code: 'NOT_A_DAY_OFF', message: 'Target session is not a canceled day off.' };
    }

    const linkedMakeupEvent = existingEx.linkedMakeupEventId
      ? eventMap.get(existingEx.linkedMakeupEventId)
      : undefined;
    const makeupStillActive = Boolean(linkedMakeupEvent && !linkedMakeupEvent.canceled);
    if (makeupStillActive && params.keepMakeup !== true) {
      return {
        ok: false,
        code: 'MAKEUP_IN_USE',
        message: 'This day off has an active linked make-up session. Pass keepMakeup: true or cancel the make-up first.',
        linkedMakeupEventId: linkedMakeupEvent!.eventId,
        linkedMakeupOccurrenceId: existingEx.linkedMakeupOccurrenceId ?? `${linkedMakeupEvent!.eventId}__${linkedMakeupEvent!.localDate}`,
      };
    }

    // Restore occurrence timing (reverting to moved timing if it had localDate/startMinute, or base slot timing)
    const nextExceptions: Record<string, TeacherScheduleException> = { ...(sourceEvent.exceptions ?? {}) };
    delete nextExceptions[originalDate];

    const restoredEvent: TeacherScheduleEvent = {
      ...sourceEvent,
      updatedAtMs: nowMs,
    };
    if (Object.keys(nextExceptions).length > 0) {
      restoredEvent.exceptions = nextExceptions;
    } else {
      delete restoredEvent.exceptions;
    }

    const restoredOccurrence = buildScheduleOccurrences([restoredEvent], nowMs)
      .find((o) => o.occurrenceId === target.occurrenceId);
    if (!restoredOccurrence) {
      return { ok: false, code: 'OCCURRENCE_NOT_FOUND', message: 'Restored occurrence could not be resolved.' };
    }

    const conflict = findIntraClassOverlap(
      restoredOccurrence.startAtMs,
      restoredOccurrence.endAtMs,
      activeOccurrences,
      new Set([target.occurrenceId]),
    );
    if (conflict) {
      return {
        ok: false,
        code: 'OVERLAP_CONFLICT',
        message: `Restoring this session overlaps with "${conflict.title}" on ${conflict.localDate}.`,
        conflictOccurrence: conflict,
      };
    }

    const nextAllClassEvents = params.classEvents.map((e) => (e.eventId === restoredEvent.eventId ? restoredEvent : e));
    return {
      ok: true,
      action: 'restore_day_off',
      updatedEvents: [restoredEvent],
      createdEvents: [],
      nextAllClassEvents,
      affectedOccurrences: [restoredOccurrence],
      notificationPlans: [
        {
          action: 'updated',
          occurrence: restoredOccurrence,
          defaultNotifyStudents: !restoredOccurrence.isPast,
        },
      ],
    };
  }

  if (params.action === 'reschedule') {
    const target = findOccurrence(params.occurrenceId);
    if (!target) {
      return { ok: false, code: 'OCCURRENCE_NOT_FOUND', message: 'Target session occurrence was not found.' };
    }
    const sourceEvent = eventMap.get(target.eventId);
    if (!sourceEvent) {
      return { ok: false, code: 'OCCURRENCE_NOT_FOUND', message: 'Target session event was not found.' };
    }
    if (target.canceled || target.exceptionKind === 'off') {
      return { ok: false, code: 'SESSION_CANCELED', message: 'Cannot reschedule a canceled day-off session.' };
    }
    if (rollCallSet.has(target.occurrenceId)) {
      return {
        ok: false,
        code: 'SESSION_HAS_ATTENDANCE',
        message: 'Cannot reschedule a session after roll call has been recorded.',
      };
    }

    const timing = validateSingleSlotTiming(
      params.localDate ?? target.localDate,
      params.startMinute ?? target.startMinute,
      params.durationMinutes ?? target.durationMinutes,
    );
    if (!timing.ok) {
      return { ok: false, code: 'INVALID_EXCEPTION_INPUT', message: timing.message };
    }

    const originalDate = extractOriginalDateFromOccurrenceId(target.occurrenceId, sourceEvent.eventId);
    if (!originalDate) {
      return { ok: false, code: 'INVALID_EXCEPTION_INPUT', message: 'Could not derive originalDate from occurrenceId.' };
    }

    const startAtMs = localDateTimeToVietnamUtcMs(timing.localDate, timing.startMinute);
    const endAtMs = startAtMs + timing.durationMinutes * 60_000;
    const conflict = findIntraClassOverlap(
      startAtMs,
      endAtMs,
      activeOccurrences,
      new Set([target.occurrenceId]),
    );
    if (conflict) {
      return {
        ok: false,
        code: 'OVERLAP_CONFLICT',
        message: `Rescheduled session overlaps with "${conflict.title}" on ${conflict.localDate}.`,
        conflictOccurrence: conflict,
      };
    }

    const prevEx = sourceEvent.exceptions?.[originalDate];
    const movedException: StoredScheduleException = {
      kind: 'moved',
      canceled: false,
      originalDate: prevEx?.originalDate ?? originalDate,
      localDate: timing.localDate,
      startMinute: timing.startMinute,
      durationMinutes: timing.durationMinutes,
      ...(params.reason?.trim() ? { reason: params.reason.trim() } : prevEx?.reason ? { reason: prevEx.reason } : {}),
      ...(params.title?.trim() ? { title: params.title.trim() } : prevEx?.title ? { title: prevEx.title } : {}),
    };

    const updatedEvent: TeacherScheduleEvent = {
      ...sourceEvent,
      exceptions: {
        ...(sourceEvent.exceptions ?? {}),
        [originalDate]: movedException,
      },
      updatedAtMs: nowMs,
    };

    const nextAllClassEvents = params.classEvents.map((e) => (e.eventId === updatedEvent.eventId ? updatedEvent : e));
    const movedOccurrence = buildScheduleOccurrences([updatedEvent], nowMs)
      .find((o) => o.occurrenceId === target.occurrenceId)!;

    return {
      ok: true,
      action: 'reschedule',
      updatedEvents: [updatedEvent],
      createdEvents: [],
      nextAllClassEvents,
      affectedOccurrences: [movedOccurrence],
      notificationPlans: [
        {
          action: 'updated',
          occurrence: movedOccurrence,
          defaultNotifyStudents: !movedOccurrence.isPast,
        },
      ],
    };
  }

  if (params.action === 'extra' || params.action === 'makeup') {
    const timing = validateSingleSlotTiming(params.localDate, params.startMinute, params.durationMinutes);
    if (!timing.ok) {
      return { ok: false, code: 'INVALID_EXCEPTION_INPUT', message: timing.message };
    }

    const startAtMs = localDateTimeToVietnamUtcMs(timing.localDate, timing.startMinute);
    const endAtMs = startAtMs + timing.durationMinutes * 60_000;
    const conflict = findIntraClassOverlap(startAtMs, endAtMs, activeOccurrences, new Set());
    if (conflict) {
      return {
        ok: false,
        code: 'OVERLAP_CONFLICT',
        message: `New ${params.action} session overlaps with "${conflict.title}" on ${conflict.localDate}.`,
        conflictOccurrence: conflict,
      };
    }

    let linkedOrigOcc: TeacherScheduleOccurrence | undefined;
    let linkedOrigEvent: TeacherScheduleEvent | undefined;
    let linkedOrigDate = params.linkedOriginalDate;

    if (params.action === 'makeup' && params.linkedOriginalOccurrenceId) {
      linkedOrigOcc = findOccurrence(params.linkedOriginalOccurrenceId);
      if (!linkedOrigOcc) {
        return { ok: false, code: 'OCCURRENCE_NOT_FOUND', message: 'Linked original occurrence was not found.' };
      }
      linkedOrigEvent = eventMap.get(linkedOrigOcc.eventId);
      if (linkedOrigEvent) {
        linkedOrigDate = linkedOrigDate ?? extractOriginalDateFromOccurrenceId(linkedOrigOcc.occurrenceId, linkedOrigEvent.eventId) ?? undefined;
      }
    }

    const createdEvent = buildAdhocClassEvent({
      kind: params.action,
      classId: params.classId,
      className: params.className,
      teacherId: params.teacherId,
      localDate: timing.localDate,
      startMinute: timing.startMinute,
      durationMinutes: timing.durationMinutes,
      title: params.title,
      reason: params.reason,
      linkedOriginalDate: params.action === 'makeup' ? linkedOrigDate : undefined,
      linkedOriginalOccurrenceId: params.action === 'makeup' ? params.linkedOriginalOccurrenceId : undefined,
      notifyStudents: params.notifyStudents ?? true,
      nowMs,
      usedIds,
      buildEventId: params.buildEventId,
    });
    const createdOccurrence = buildScheduleOccurrences([createdEvent], nowMs)[0];

    const updatedEvents: TeacherScheduleEvent[] = [];
    let nextAllClassEvents = [...params.classEvents, createdEvent];

    if (params.action === 'makeup' && linkedOrigEvent && linkedOrigDate) {
      const existingEx = linkedOrigEvent.exceptions?.[linkedOrigDate];
      if (existingEx && existingEx.canceled && existingEx.kind === 'off') {
        const updatedOrigEvent: TeacherScheduleEvent = {
          ...linkedOrigEvent,
          exceptions: {
            ...(linkedOrigEvent.exceptions ?? {}),
            [linkedOrigDate]: {
              ...existingEx,
              linkedMakeupEventId: createdEvent.eventId,
              linkedMakeupOccurrenceId: createdOccurrence.occurrenceId,
            },
          },
          updatedAtMs: nowMs,
        };
        updatedEvents.push(updatedOrigEvent);
        nextAllClassEvents = [
          ...params.classEvents.map((e) => (e.eventId === updatedOrigEvent.eventId ? updatedOrigEvent : e)),
          createdEvent,
        ];
      }
    }

    return {
      ok: true,
      action: params.action,
      updatedEvents,
      createdEvents: [createdEvent],
      nextAllClassEvents,
      affectedOccurrences: [createdOccurrence],
      notificationPlans: [
        {
          action: 'created',
          occurrence: createdOccurrence,
          defaultNotifyStudents: !createdOccurrence.isPast,
        },
      ],
    };
  }

  if (params.action === 'cancel_adhoc') {
    const target = findOccurrence(params.occurrenceId);
    if (!target) {
      return { ok: false, code: 'OCCURRENCE_NOT_FOUND', message: 'Target ad-hoc session occurrence was not found.' };
    }
    const sourceEvent = eventMap.get(target.eventId);
    if (!sourceEvent) {
      return { ok: false, code: 'OCCURRENCE_NOT_FOUND', message: 'Target ad-hoc event was not found.' };
    }
    const kind = sourceEvent.classSchedule?.occurrenceKind;
    if (kind !== 'extra' && kind !== 'makeup') {
      return {
        ok: false,
        code: 'USE_DAY_OFF',
        message: 'Regular recurring sessions must use day_off instead of cancel_adhoc.',
      };
    }
    if (sourceEvent.canceled || target.canceled) {
      return { ok: false, code: 'ALREADY_CANCELED', message: 'This ad-hoc session is already canceled.' };
    }
    if (attendedSet.has(target.occurrenceId)) {
      return {
        ok: false,
        code: 'SESSION_HAS_ATTENDANCE',
        message: 'Cannot cancel an ad-hoc session after attendance has been recorded.',
      };
    }

    const canceledEvent: TeacherScheduleEvent = {
      ...sourceEvent,
      canceled: true,
      updatedAtMs: nowMs,
    };

    const updatedEvents: TeacherScheduleEvent[] = [canceledEvent];
    const updatedById = new Map<string, TeacherScheduleEvent>([[canceledEvent.eventId, canceledEvent]]);

    // Clear linkedMakeup back-pointer on any day_off exception referencing this canceled makeup
    if (kind === 'makeup') {
      for (const other of params.classEvents) {
        if (other.eventId === canceledEvent.eventId || !other.exceptions) continue;
        let touched = false;
        const nextExceptions: Record<string, TeacherScheduleException> = {};
        for (const [exDate, exVal] of Object.entries(other.exceptions)) {
          if (
            exVal.linkedMakeupEventId === canceledEvent.eventId
            || exVal.linkedMakeupOccurrenceId === target.occurrenceId
          ) {
            touched = true;
            const cleaned: TeacherScheduleException = { ...exVal };
            delete cleaned.linkedMakeupEventId;
            delete cleaned.linkedMakeupOccurrenceId;
            nextExceptions[exDate] = cleaned;
          } else {
            nextExceptions[exDate] = exVal;
          }
        }
        if (touched) {
          const cleanedEvent: TeacherScheduleEvent = {
            ...other,
            exceptions: nextExceptions,
            updatedAtMs: nowMs,
          };
          updatedEvents.push(cleanedEvent);
          updatedById.set(cleanedEvent.eventId, cleanedEvent);
        }
      }
    }

    const nextAllClassEvents = params.classEvents.map((e) => updatedById.get(e.eventId) ?? e);
    const canceledOcc: TeacherScheduleOccurrence = { ...target, canceled: true };

    return {
      ok: true,
      action: 'cancel_adhoc',
      updatedEvents,
      createdEvents: [],
      nextAllClassEvents,
      affectedOccurrences: [canceledOcc],
      notificationPlans: [
        {
          action: 'canceled',
          occurrence: canceledOcc,
          defaultNotifyStudents: !target.isPast,
        },
      ],
    };
  }

  return {
    ok: false,
    code: 'INVALID_EXCEPTION_INPUT',
    message: `Unsupported exception action "${String(params.action)}".`,
  };
}
