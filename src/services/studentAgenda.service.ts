/**
 * Student Personal Agenda & Study Reminders Client Service (PRD 0064 Stream P — AG-1..AG-8, NT-2, ST-4, PR-4)
 *
 * Talks to the authoritative `StudentAgendaObject` Cloudflare Worker (`VITE_STUDENT_AGENDA_WORKER_URL`).
 *
 * Critical safety guarantees:
 * - Fail-closed capability probe (`checkAgendaCapability` via `GET /health`):
 *   when Worker URL is unset or `/health` fails/unreachable, `agendaAvailable = false` and
 *   `remindersEnabled = false` so ZERO nonfunctional controls appear (`PR-4`, `ST-4`).
 * - Explicit `Asia/Ho_Chi_Minh` (`UTC+7`, no DST) calendar/time math everywhere — NEVER uses
 *   browser-local `new Date().getHours()` / `.getDate()` / `.getDay()` getters.
 * - Client-side validation mirrors `AG-4`/`AG-6` for instant feedback, while ALWAYS treating
 *   the Worker's `409 OVERLAP_CONFLICT` response as the sole authority.
 * - Immediately clears cached agenda state on `401`/`403`/`PERMISSION_DENIED` or auth loss (`CJ-5`).
 */


// Firebase auth/database are dynamically imported when needed so pure calendar/validation helpers
// and fail-closed capability probes work without requiring eagerly initialized Firebase config.

// ============================================================================
// CONSTANTS & TYPES (MIRRORING cloudflare/student-agenda-engine.ts)
// ============================================================================

export const AGENDA_TIME_ZONE = 'Asia/Ho_Chi_Minh' as const;
export const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
export const MAX_RECURRENCE_OCCURRENCES = 180;
export const MIN_DURATION_MINUTES = 1;
export const MAX_DURATION_MINUTES = 720;
export const MAX_TITLE_BYTES = 140;
export const MAX_NOTES_BYTES = 500;

export const AGENDA_EVENT_TYPES = [
  'study',
  'class',
  'practice',
  'review',
  'exam_prep',
  'other',
] as const;
export type AgendaEventType = (typeof AGENDA_EVENT_TYPES)[number];

export const RECURRENCE_FREQUENCIES = ['none', 'daily', 'weekly', 'weekdays'] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];

export const AGENDA_EDIT_SCOPES = ['this_occurrence', 'this_and_future', 'all_upcoming'] as const;
export type AgendaEditScope = (typeof AGENDA_EDIT_SCOPES)[number];

export const OCCURRENCE_STATUSES = ['planned', 'done', 'skipped'] as const;
export type OccurrenceStatus = (typeof OCCURRENCE_STATUSES)[number];

export const ALLOWED_REMINDER_LEAD_MINUTES = [0, 5, 15, 30, 60] as const;
export type ReminderLeadMinutes = (typeof ALLOWED_REMINDER_LEAD_MINUTES)[number];

export const ALLOWED_MATERIAL_REF_KINDS = [
  'full-test',
  'reading-passage',
  'book',
  'listening-part',
  'listening-v2-full-test',
  'listening-v2-part',
  'writing-prompt',
  'vocabulary-set',
  'grammar-worksheet',
  'interactive-activity',
  'video',
  'file-attachment',
  'thcs-thpt-test',
  'reading-v2',
  'listening-v2',
  'thcs-test',
  'legacy-test',
  'homework',
] as const;
export type LinkedMaterialRefKind = (typeof ALLOWED_MATERIAL_REF_KINDS)[number];

export interface LinkedMaterialRef {
  materialRefKind: LinkedMaterialRefKind;
  materialId: string;
  displayFallbackLabel: string;
}

export interface RecurrenceRule {
  frequency: RecurrenceFrequency;
  weekdays?: number[];
  endDate?: string;
  maxOccurrences?: number;
}

export interface PersonalAgendaEvent {
  eventId: string;
  studentId: string;
  title: string;
  eventType: AgendaEventType;
  notes?: string;
  timeZone: typeof AGENDA_TIME_ZONE;
  localDate: string;
  startMinute: number;
  durationMinutes: number;
  recurrence: RecurrenceRule;
  linkedMaterial?: LinkedMaterialRef | null;
  reminderLeadMinutes: ReminderLeadMinutes | null;
  canceled: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PersonalAgendaOccurrence {
  occurrenceId: string;
  eventId: string;
  studentId: string;
  occurrenceIndex: number;
  title: string;
  eventType: AgendaEventType;
  notes?: string;
  timeZone: typeof AGENDA_TIME_ZONE;
  localDate: string;
  startMinute: number;
  durationMinutes: number;
  startAtMs: number;
  endAtMs: number;
  status: OccurrenceStatus;
  linkedMaterial?: LinkedMaterialRef | null;
  reminderLeadMinutes: ReminderLeadMinutes | null;
  canceled: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AssignedAgendaOccurrence {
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
  audienceLabel: string;
  conflictTeacherName?: string;
  conflictTitle?: string;
  reminderLeadMinutes: number | null;
  canceled: boolean;
}

export interface AcademicObligationReminder {
  homeworkId: string;
  enabled: boolean;
  leadMinutes: ReminderLeadMinutes;
  dueAtMs: number;
  title: string;
  scheduledFireAtMs: number;
  operationKey: string;
  status: 'scheduled' | 'sent' | 'suppressed' | 'disabled';
  updatedAtMs: number;
  deliveredAtMs?: number;
  suppressedReason?: string;
}

export interface ReminderPreferences {
  enabled: boolean;
  personalEventLeadMinutes: ReminderLeadMinutes | null;
  academicObligationLeadMinutes: ReminderLeadMinutes | null;
  updatedAtMs: number;
}

export interface AgendaOverlapConflict {
  isDuplicate: boolean;
  conflictingEventId: string;
  conflictingOccurrenceId: string;
  conflictingTitle: string;
  conflictingStartAtMs: number;
  conflictingEndAtMs: number;
  proposedStartAtMs: number;
  proposedEndAtMs: number;
}

export interface StudentAgendaPayload {
  studentId: string;
  events: PersonalAgendaEvent[];
  occurrences: PersonalAgendaOccurrence[];
  obligationReminders: AcademicObligationReminder[];
  reminderPreferences: ReminderPreferences;
  version: number;
  updatedAtMs: number;
  assignedOccurrences: AssignedAgendaOccurrence[];
}

export interface AgendaCapabilityState {
  agendaAvailable: boolean;
  remindersEnabled: boolean;
}

export interface CreatePersonalEventPayload {
  title: string;
  eventType: AgendaEventType;
  notes?: string;
  localDate: string;
  startMinute: number;
  durationMinutes: number;
  recurrence: RecurrenceRule;
  linkedMaterial?: LinkedMaterialRef | null;
  reminderLeadMinutes?: ReminderLeadMinutes | null;
}

export interface UpdatePersonalEventPayload {
  scope?: AgendaEditScope;
  occurrenceId?: string;
  occurrenceDate?: string;
  title?: string;
  eventType?: AgendaEventType;
  notes?: string | null;
  localDate?: string;
  startMinute?: number;
  durationMinutes?: number;
  recurrence?: RecurrenceRule;
  linkedMaterial?: LinkedMaterialRef | null;
  reminderLeadMinutes?: ReminderLeadMinutes | null;
}

export interface DeletePersonalEventPayload {
  scope?: AgendaEditScope;
  occurrenceId?: string;
  occurrenceDate?: string;
}

export interface UpsertObligationReminderPayload {
  enabled: boolean;
  leadMinutes?: ReminderLeadMinutes;
  dueAtMs?: number;
  title?: string;
}

export interface UpdateReminderPreferencesPayload {
  enabled?: boolean;
  personalEventLeadMinutes?: ReminderLeadMinutes | null;
  academicObligationLeadMinutes?: ReminderLeadMinutes | null;
}

export interface VietnamWeekDayInfo {
  dateKey: string;
  dow: string;
  dowLong: string;
  dayNum: number;
  monthShort: string;
  monthLong: string;
  fullLabel: string;
  shortLabel: string;
  isToday: boolean;
}

export class AgendaApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly conflict?: AgendaOverlapConflict;
  readonly isPermissionDenied: boolean;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    conflict?: AgendaOverlapConflict;
    isPermissionDenied?: boolean;
  }) {
    super(params.message);
    this.name = 'AgendaApiError';
    this.status = params.status;
    this.code = params.code;
    this.conflict = params.conflict;
    this.isPermissionDenied =
      params.isPermissionDenied
      ?? (params.status === 401
        || params.status === 403
        || params.code === 'PERMISSION_DENIED'
        || params.code === 'UNAUTHENTICATED'
        || params.code === 'FORBIDDEN');
  }
}

// ============================================================================
// EXPLICIT ASIA/HO_CHI_MINH (UTC+7, NO DST) CALENDAR & TIME MATH
// ============================================================================

const LOCAL_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/u;
const TIME_HHMM_REGEX = /^(\d{1,2}):(\d{2})$/u;
const DEFAULT_WEEKDAYS = [1, 2, 3, 4, 5] as const;

const WEEKDAY_SHORT_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_LONG_EN = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;
const MONTH_SHORT_EN = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;
const MONTH_LONG_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

export function parseVietnamLocalDate(
  localDate: unknown,
): { year: number; month: number; day: number } | null {
  if (typeof localDate !== 'string') return null;
  const match = LOCAL_DATE_REGEX.exec(localDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year
    || check.getUTCMonth() !== month - 1
    || check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function formatUtcDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function formatVietnamLocalDate(utcMs: number): string {
  const vn = new Date(utcMs + VN_UTC_OFFSET_MS);
  return formatUtcDateParts(
    vn.getUTCFullYear(),
    vn.getUTCMonth() + 1,
    vn.getUTCDate(),
  );
}

export function getVietnamTodayDateKey(nowMs: number = Date.now()): string {
  return formatVietnamLocalDate(nowMs);
}

export function formatVietnamTime24(utcMs: number): string {
  const vn = new Date(utcMs + VN_UTC_OFFSET_MS);
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mm = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function getVietnamStartOfDayUtcMs(localDate: string): number {
  return vietnamDateTimeToUtcMs(localDate, 0);
}

export function addDaysToVietnamDate(localDate: string, days: number): string | null {
  const parsed = parseVietnamLocalDate(localDate);
  if (!parsed) return null;
  const shifted = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
  const year = shifted.getUTCFullYear();
  if (year < 2000 || year > 2100) return null;
  return formatUtcDateParts(year, shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

/** 0 = Sun, 1 = Mon, ..., 6 = Sat */
export function dayOfWeekForVietnamDate(localDate: string): number {
  const parsed = parseVietnamLocalDate(localDate);
  if (!parsed) return 0;
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
}

export function vietnamDateTimeToUtcMs(localDate: string, startMinute: number): number {
  const parsed = parseVietnamLocalDate(localDate);
  if (!parsed) throw new Error(`Invalid Vietnam localDate: ${localDate}`);
  const midnightUtcMs = Date.UTC(parsed.year, parsed.month - 1, parsed.day, 0, 0, 0, 0) - VN_UTC_OFFSET_MS;
  return midnightUtcMs + startMinute * 60_000;
}

export function formatMinuteAs24h(minuteOfDay: number): string {
  const wrapped = ((Math.trunc(minuteOfDay) % 1440) + 1440) % 1440;
  const hh = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function parseTimeInputToMinute(value: string): number | null {
  const match = TIME_HHMM_REGEX.exec(value.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isSafeInteger(hh) || !Number.isSafeInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

export function formatVietnamDateHeading(localDate: string): string {
  const parsed = parseVietnamLocalDate(localDate);
  if (!parsed) return localDate;
  const dow = dayOfWeekForVietnamDate(localDate);
  return `${WEEKDAY_LONG_EN[dow]}, ${parsed.day} ${MONTH_SHORT_EN[parsed.month - 1]}`;
}

export function formatVietnamShortDate(localDate: string): string {
  const parsed = parseVietnamLocalDate(localDate);
  if (!parsed) return localDate;
  return `${parsed.day} ${MONTH_SHORT_EN[parsed.month - 1]}`;
}

/**
 * Builds Monday–Sunday week info for the Vietnam calendar week containing `anchorDateKey`.
 */
export function buildVietnamWeekDays(
  anchorDateKey: string,
  todayDateKey: string = getVietnamTodayDateKey(),
): VietnamWeekDayInfo[] {
  const safeAnchor = parseVietnamLocalDate(anchorDateKey) ? anchorDateKey : todayDateKey;
  const dow = dayOfWeekForVietnamDate(safeAnchor);
  const diffFromMonday = dow === 0 ? 6 : dow - 1;
  const mondayKey = addDaysToVietnamDate(safeAnchor, -diffFromMonday) ?? safeAnchor;

  const days: VietnamWeekDayInfo[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const dateKey = addDaysToVietnamDate(mondayKey, offset) ?? mondayKey;
    const parsed = parseVietnamLocalDate(dateKey);
    const dayDow = dayOfWeekForVietnamDate(dateKey);
    const dayNum = parsed?.day ?? 1;
    const monthIdx = (parsed?.month ?? 1) - 1;
    const monthShort = MONTH_SHORT_EN[monthIdx] ?? 'Jan';
    const monthLong = MONTH_LONG_EN[monthIdx] ?? 'January';
    const dowShort = WEEKDAY_SHORT_EN[dayDow] ?? 'Mon';
    const dowLong = WEEKDAY_LONG_EN[dayDow] ?? 'Monday';
    days.push({
      dateKey,
      dow: dowShort,
      dowLong,
      dayNum,
      monthShort,
      monthLong,
      fullLabel: `${dowLong}, ${dayNum} ${monthShort}`,
      shortLabel: `${dayNum} ${monthShort}`,
      isToday: dateKey === todayDateKey,
    });
  }
  return days;
}

export function formatVietnamWeekRangeLabel(days: readonly VietnamWeekDayInfo[]): string {
  if (days.length < 7) return '';
  if (days[0].monthLong === days[6].monthLong) {
    return `${days[0].dayNum}–${days[6].dayNum} ${days[6].monthLong}`;
  }
  return `${days[0].dayNum} ${days[0].monthShort}–${days[6].dayNum} ${days[6].monthShort}`;
}

export function formatVietnamWeekShortRange(days: readonly VietnamWeekDayInfo[]): string {
  if (days.length < 7) return '';
  if (days[0].monthShort === days[6].monthShort) {
    return `${days[0].dayNum}–${days[6].dayNum} ${days[6].monthShort}`;
  }
  return `${days[0].dayNum} ${days[0].monthShort}–${days[6].dayNum} ${days[6].monthShort}`;
}

// ============================================================================
// CLIENT-SIDE VALIDATION & OVERLAP PREVIEW (MIRRORS AG-4 / AG-6)
// ============================================================================

export function expandClientRecurrenceDates(
  startLocalDate: string,
  recurrence: RecurrenceRule,
): { ok: true; dates: string[] } | { ok: false; message: string } {
  if (!parseVietnamLocalDate(startLocalDate)) {
    return { ok: false, message: 'Please choose a valid date.' };
  }
  if (recurrence.frequency === 'none') {
    return { ok: true, dates: [startLocalDate] };
  }
  const endDate = recurrence.endDate?.trim() || undefined;
  const maxOccurrences = recurrence.maxOccurrences;

  if (!endDate && maxOccurrences === undefined) {
    return {
      ok: false,
      message: 'Repeating events must set an end date or occurrence limit (max 180).',
    };
  }
  if (endDate && !parseVietnamLocalDate(endDate)) {
    return { ok: false, message: 'Repeat end date must be a valid date.' };
  }
  if (endDate && endDate < startLocalDate) {
    return { ok: false, message: 'Repeat end date cannot be earlier than the start date.' };
  }
  if (maxOccurrences !== undefined) {
    if (!Number.isSafeInteger(maxOccurrences) || maxOccurrences < 1) {
      return { ok: false, message: 'Occurrences must be at least 1.' };
    }
    if (maxOccurrences > MAX_RECURRENCE_OCCURRENCES) {
      return {
        ok: false,
        message: `Repeating events cannot exceed ${MAX_RECURRENCE_OCCURRENCES} occurrences.`,
      };
    }
  }

  const dates: string[] = [];
  const limit = maxOccurrences ?? MAX_RECURRENCE_OCCURRENCES + 1;

  if (recurrence.frequency === 'daily' || recurrence.frequency === 'weekly') {
    const stepDays = recurrence.frequency === 'daily' ? 1 : 7;
    let cursor = startLocalDate;
    while (true) {
      if (endDate && cursor > endDate) break;
      dates.push(cursor);
      if (dates.length > MAX_RECURRENCE_OCCURRENCES) {
        return {
          ok: false,
          message: `Recurrence expands past the ${MAX_RECURRENCE_OCCURRENCES}-occurrence limit.`,
        };
      }
      if (maxOccurrences !== undefined && dates.length >= limit) break;
      const next = addDaysToVietnamDate(cursor, stepDays);
      if (!next) {
        if (endDate) break;
        return { ok: false, message: 'Recurrence extends beyond supported calendar dates.' };
      }
      cursor = next;
    }
  } else {
    const weekdays = recurrence.weekdays && recurrence.weekdays.length > 0
      ? recurrence.weekdays
      : [...DEFAULT_WEEKDAYS];
    if (weekdays.length === 0) {
      return { ok: false, message: 'Choose at least one weekday.' };
    }
    const allowed = new Set(weekdays);
    let cursor = startLocalDate;
    const maxScan = MAX_RECURRENCE_OCCURRENCES * 7 + 14;
    for (let i = 0; i < maxScan; i += 1) {
      if (endDate && cursor > endDate) break;
      if (allowed.has(dayOfWeekForVietnamDate(cursor))) {
        dates.push(cursor);
        if (dates.length > MAX_RECURRENCE_OCCURRENCES) {
          return {
            ok: false,
            message: `Recurrence expands past the ${MAX_RECURRENCE_OCCURRENCES}-occurrence limit.`,
          };
        }
        if (maxOccurrences !== undefined && dates.length >= limit) break;
      }
      const next = addDaysToVietnamDate(cursor, 1);
      if (!next) {
        if (endDate) break;
        return { ok: false, message: 'Recurrence extends beyond supported calendar dates.' };
      }
      cursor = next;
    }
  }

  if (dates.length === 0) {
    return { ok: false, message: 'Selected repeat range produces no matching dates.' };
  }

  return { ok: true, dates };
}

export function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export function findClientOverlapPreview(params: {
  localDate: string;
  startMinute: number;
  durationMinutes: number;
  recurrence: RecurrenceRule;
  existingOccurrences: readonly PersonalAgendaOccurrence[];
  excludeOccurrenceIds?: ReadonlySet<string>;
}): AgendaOverlapConflict | null {
  if (!parseVietnamLocalDate(params.localDate)) return null;
  if (
    !Number.isSafeInteger(params.startMinute)
    || params.startMinute < 0
    || params.startMinute > 1439
  ) {
    return null;
  }
  if (
    !Number.isSafeInteger(params.durationMinutes)
    || params.durationMinutes < MIN_DURATION_MINUTES
    || params.durationMinutes > MAX_DURATION_MINUTES
  ) {
    return null;
  }

  const expanded = expandClientRecurrenceDates(params.localDate, params.recurrence);
  if (!expanded.ok) return null;

  const activeExisting = params.existingOccurrences.filter(
    (occ) => !occ.canceled && !params.excludeOccurrenceIds?.has(occ.occurrenceId),
  );

  for (const dateKey of expanded.dates) {
    const startAtMs = vietnamDateTimeToUtcMs(dateKey, params.startMinute);
    const endAtMs = startAtMs + params.durationMinutes * 60_000;
    for (const existing of activeExisting) {
      if (intervalsOverlap(startAtMs, endAtMs, existing.startAtMs, existing.endAtMs)) {
        return {
          isDuplicate: startAtMs === existing.startAtMs && endAtMs === existing.endAtMs,
          conflictingEventId: existing.eventId,
          conflictingOccurrenceId: existing.occurrenceId,
          conflictingTitle: existing.title,
          conflictingStartAtMs: existing.startAtMs,
          conflictingEndAtMs: existing.endAtMs,
          proposedStartAtMs: startAtMs,
          proposedEndAtMs: endAtMs,
        };
      }
    }
  }
  return null;
}

export function formatOverlapConflictMessage(conflict: AgendaOverlapConflict): string {
  const conflictDate = formatVietnamDateHeading(formatVietnamLocalDate(conflict.conflictingStartAtMs));
  return `That time overlaps ${conflict.conflictingTitle} on ${conflictDate}. Nothing was saved.`;
}

// ============================================================================
// CAPABILITY PROBE, CACHE & PUB/SUB
// ============================================================================

const CAPABILITY_TTL_MS = 15_000;
const HEALTH_TIMEOUT_MS = 5_000;

interface CachedCapability {
  readonly baseUrl: string;
  readonly state: AgendaCapabilityState;
  readonly checkedAtMs: number;
}

let cachedCapability: CachedCapability | null = null;
const agendaCacheByStudent = new Map<string, StudentAgendaPayload>();
const agendaCacheGenByStudent = new Map<string, number>();

function getAgendaCacheGen(studentId: string): number {
  return agendaCacheGenByStudent.get(studentId.trim()) ?? 0;
}

function bumpAgendaCacheGen(studentId?: string): void {
  if (studentId) {
    const key = studentId.trim();
    agendaCacheGenByStudent.set(key, getAgendaCacheGen(key) + 1);
    return;
  }
  for (const key of new Set([...agendaCacheByStudent.keys(), ...agendaCacheGenByStudent.keys()])) {
    agendaCacheGenByStudent.set(key, getAgendaCacheGen(key) + 1);
  }
}
const listenersByStudent = new Map<string, Set<() => void>>();

let workerUrlOverrideForTests: string | null | undefined = undefined;

export function setAgendaWorkerUrlOverrideForTests(url: string | null | undefined): void {
  workerUrlOverrideForTests = url;
  cachedCapability = null;
}

export function getAgendaWorkerBaseUrl(): string {
  const raw =
    workerUrlOverrideForTests !== undefined
      ? workerUrlOverrideForTests ?? ''
      : ((import.meta as { env?: Record<string, string | undefined> }).env
          ?.VITE_STUDENT_AGENDA_WORKER_URL ?? '');
  return raw.trim().replace(/\/+$/u, '');
}

export function createEmptyReminderPreferences(): ReminderPreferences {
  return {
    enabled: false,
    personalEventLeadMinutes: 15,
    academicObligationLeadMinutes: 60,
    updatedAtMs: 0,
  };
}

export function createEmptyStudentAgendaPayload(studentId: string): StudentAgendaPayload {
  return {
    studentId,
    events: [],
    occurrences: [],
    obligationReminders: [],
    reminderPreferences: createEmptyReminderPreferences(),
    version: 0,
    updatedAtMs: 0,
    assignedOccurrences: [],
  };
}

export function getCachedStudentAgenda(studentId: string): StudentAgendaPayload | null {
  if (!studentId.trim()) return null;
  return agendaCacheByStudent.get(studentId.trim()) ?? null;
}

export function clearStudentAgendaCache(studentId?: string): void {
  if (studentId) {
    const key = studentId.trim();
    bumpAgendaCacheGen(key);
    agendaCacheByStudent.delete(key);
    notifyAgendaSubscribers(key);
    return;
  }
  const previousIds = [...agendaCacheByStudent.keys()];
  bumpAgendaCacheGen();
  agendaCacheByStudent.clear();
  cachedCapability = null;
  for (const id of previousIds) {
    notifyAgendaSubscribers(id);
  }
}

export function subscribeStudentAgendaChanges(
  studentId: string,
  listener: () => void,
): () => void {
  const key = studentId.trim();
  if (!key) return () => undefined;
  let set = listenersByStudent.get(key);
  if (!set) {
    set = new Set();
    listenersByStudent.set(key, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      listenersByStudent.delete(key);
    }
  };
}

function notifyAgendaSubscribers(studentId: string): void {
  const set = listenersByStudent.get(studentId.trim());
  if (!set) return;
  for (const listener of set) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function isPermissionDeniedError(error: unknown): boolean {
  if (error instanceof AgendaApiError) {
    return error.isPermissionDenied;
  }
  if (!error) return false;
  const code = String((error as { code?: string }).code ?? '').toLowerCase();
  const message = String((error as { message?: string }).message ?? error).toLowerCase();
  return (
    code.includes('permission_denied')
    || code.includes('permission-denied')
    || code.includes('unauthenticated')
    || code.includes('forbidden')
    || message.includes('permission_denied')
    || message.includes('permission denied')
  );
}

/**
 * Fail-closed capability probe (`PR-4`, `ST-4`):
 * Calls `GET /health` on `VITE_STUDENT_AGENDA_WORKER_URL`.
 * If URL is unconfigured, unreachable, or unhealthy, returns `{ agendaAvailable: false, remindersEnabled: false }`.
 */
export async function checkAgendaCapability(options?: {
  forceRefresh?: boolean;
  fetcher?: typeof fetch;
}): Promise<AgendaCapabilityState> {
  const baseUrl = getAgendaWorkerBaseUrl();
  if (!baseUrl) {
    return { agendaAvailable: false, remindersEnabled: false };
  }

  const now = Date.now();
  if (
    !options?.forceRefresh
    && cachedCapability
    && cachedCapability.baseUrl === baseUrl
    && now - cachedCapability.checkedAtMs < CAPABILITY_TTL_MS
  ) {
    return cachedCapability.state;
  }

  const fetcher = options?.fetcher ?? fetch;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS) : null;

  try {
    const res = await fetcher(`${baseUrl}/health`, {
      method: 'GET',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res.ok) {
      const state: AgendaCapabilityState = { agendaAvailable: false, remindersEnabled: false };
      cachedCapability = { baseUrl, state, checkedAtMs: Date.now() };
      return state;
    }
    const data = (await res.json()) as Record<string, unknown> | null;
    const ok = data?.ok === true && data?.service === 'student-agenda';
    const storageReady = ok && data?.storageReady === true;
    const firebaseReady = ok && (data?.firebaseReady === undefined ? true : data?.firebaseReady === true);
    const agendaAvailable = storageReady && firebaseReady;
    const remindersEnabled = agendaAvailable && data?.remindersEnabled === true;
    const state: AgendaCapabilityState = {
      agendaAvailable,
      remindersEnabled,
    };
    cachedCapability = { baseUrl, state, checkedAtMs: Date.now() };
    return state;
  } catch {
    const state: AgendaCapabilityState = { agendaAvailable: false, remindersEnabled: false };
    cachedCapability = { baseUrl, state, checkedAtMs: Date.now() };
    return state;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

// ============================================================================
// AUTH TOKEN & RTDB FALLBACK SNAPSHOT READER
// ============================================================================

async function requireStudentIdToken(expectedStudentId: string): Promise<string> {
  const { auth } = await import('./firebase');
  const currentUser = auth?.currentUser;
  if (!currentUser || !expectedStudentId || currentUser.uid !== expectedStudentId) {
    clearStudentAgendaCache(expectedStudentId);
    throw new AgendaApiError({
      status: 401,
      code: 'UNAUTHENTICATED',
      message: 'Please sign in as this student to access your personal agenda.',
      isPermissionDenied: true,
    });
  }
  if (typeof currentUser.getIdToken !== 'function') {
    throw new AgendaApiError({
      status: 401,
      code: 'UNAUTHENTICATED',
      message: 'Authentication token is unavailable.',
      isPermissionDenied: true,
    });
  }
  const token = await currentUser.getIdToken();
  if (!token) {
    clearStudentAgendaCache(expectedStudentId);
    throw new AgendaApiError({
      status: 401,
      code: 'UNAUTHENTICATED',
      message: 'Authentication token could not be retrieved.',
      isPermissionDenied: true,
    });
  }
  return token;
}

function normalizeAgendaPayload(studentId: string, raw: Record<string, unknown>): StudentAgendaPayload {
  const rawEvents = raw.events;
  const events: PersonalAgendaEvent[] = Array.isArray(rawEvents)
    ? (rawEvents as PersonalAgendaEvent[]).filter((e) => e && !e.canceled)
    : rawEvents && typeof rawEvents === 'object'
      ? Object.values(rawEvents as Record<string, PersonalAgendaEvent>).filter((e) => e && !e.canceled)
      : [];

  const rawOccurrences = raw.occurrences;
  const occurrences: PersonalAgendaOccurrence[] = Array.isArray(rawOccurrences)
    ? (rawOccurrences as PersonalAgendaOccurrence[]).filter((o) => o && !o.canceled)
    : rawOccurrences && typeof rawOccurrences === 'object'
      ? Object.values(rawOccurrences as Record<string, PersonalAgendaOccurrence>).filter((o) => o && !o.canceled)
      : [];

  const rawObligations = raw.obligationReminders;
  const obligationReminders: AcademicObligationReminder[] = Array.isArray(rawObligations)
    ? (rawObligations as AcademicObligationReminder[])
    : rawObligations && typeof rawObligations === 'object'
      ? Object.values(rawObligations as Record<string, AcademicObligationReminder>)
      : [];
  const assignedOccurrences: AssignedAgendaOccurrence[] = [];

  const rawPrefs = raw.reminderPreferences as Partial<ReminderPreferences> | undefined;
  const reminderPreferences: ReminderPreferences = {
    enabled: rawPrefs?.enabled === true,
    personalEventLeadMinutes:
      rawPrefs?.personalEventLeadMinutes === null
        ? null
        : typeof rawPrefs?.personalEventLeadMinutes === 'number'
          && (ALLOWED_REMINDER_LEAD_MINUTES as readonly number[]).includes(rawPrefs.personalEventLeadMinutes)
          ? (rawPrefs.personalEventLeadMinutes as ReminderLeadMinutes)
          : 15,
    academicObligationLeadMinutes:
      rawPrefs?.academicObligationLeadMinutes === null
        ? null
        : typeof rawPrefs?.academicObligationLeadMinutes === 'number'
          && (ALLOWED_REMINDER_LEAD_MINUTES as readonly number[]).includes(rawPrefs.academicObligationLeadMinutes)
          ? (rawPrefs.academicObligationLeadMinutes as ReminderLeadMinutes)
          : 60,
    updatedAtMs: typeof rawPrefs?.updatedAtMs === 'number' ? rawPrefs.updatedAtMs : 0,
  };

  events.sort((a, b) => a.localDate.localeCompare(b.localDate) || a.startMinute - b.startMinute);
  occurrences.sort((a, b) => a.startAtMs - b.startAtMs || a.occurrenceId.localeCompare(b.occurrenceId));
  obligationReminders.sort((a, b) => a.dueAtMs - b.dueAtMs || a.homeworkId.localeCompare(b.homeworkId));

  return {
    studentId: typeof raw.studentId === 'string' && raw.studentId ? raw.studentId : studentId,
    events,
    occurrences,
    obligationReminders,
    reminderPreferences,
    version: typeof raw.version === 'number' ? raw.version : 0,
    updatedAtMs: typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : 0,
    assignedOccurrences,
  };
}

/**
 * Reads the student-owner RTDB mirror `student_agenda/{studentId}` as a read-only fallback snapshot.
 * Immediately clears cached state and fails closed on `PERMISSION_DENIED` (`CJ-5`).
 */
export async function readRtdbAgendaSnapshot(
  studentId: string,
): Promise<StudentAgendaPayload | null> {
  const trimmed = studentId.trim();
  if (!trimmed) return null;
  const [{ get, ref }, { database }] = await Promise.all([
    import('firebase/database'),
    import('./firebase'),
  ]);
  if (!database) return null;
  try {
    const snap = await get(ref(database, `student_agenda/${trimmed}`));
    if (!snap.exists()) {
      return createEmptyStudentAgendaPayload(trimmed);
    }
    const val = snap.val();
    if (!val || typeof val !== 'object') {
      return createEmptyStudentAgendaPayload(trimmed);
    }
    const normalized = normalizeAgendaPayload(trimmed, val as Record<string, unknown>);
    agendaCacheByStudent.set(trimmed, normalized);
    return normalized;
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      clearStudentAgendaCache(trimmed);
      throw new AgendaApiError({
        status: 403,
        code: 'PERMISSION_DENIED',
        message: 'You no longer have access to this personal agenda.',
        isPermissionDenied: true,
      });
    }
    return null;
  }
}

// ============================================================================
// AUTHORITATIVE WORKER REST CLIENT
// ============================================================================

async function callAgendaWorker<T>(params: {
  studentId: string;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  body?: Record<string, unknown>;
  fetcher?: typeof fetch;
}): Promise<T> {
  const baseUrl = getAgendaWorkerBaseUrl();
  if (!baseUrl) {
    throw new AgendaApiError({
      status: 503,
      code: 'AGENDA_UNCONFIGURED',
      message: 'Personal agenda service is not available right now.',
    });
  }

  const token = await requireStudentIdToken(params.studentId);
  const fetcher = params.fetcher ?? fetch;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  const hasBody = params.body !== undefined;
  if (hasBody) {
    headers['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetcher(`${baseUrl}${params.path}`, {
      method: params.method,
      headers,
      ...(hasBody ? { body: JSON.stringify(params.body) } : {}),
    });
  } catch {
    throw new AgendaApiError({
      status: 503,
      code: 'NETWORK_ERROR',
      message: 'Could not reach the personal agenda service. Please check your connection and try again.',
    });
  }

  let data: Record<string, unknown> = {};
  try {
    const parsed = await res.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    data = {};
  }

  if (!res.ok) {
    const code = typeof data.code === 'string' ? data.code : `HTTP_${res.status}`;
    const conflict =
      data.conflict && typeof data.conflict === 'object'
        ? (data.conflict as AgendaOverlapConflict)
        : undefined;
    const message =
      code === 'OVERLAP_CONFLICT' && conflict
        ? formatOverlapConflictMessage(conflict)
        : typeof data.message === 'string' && data.message.trim()
          ? data.message
          : 'Could not complete that agenda action. Please try again.';

    const apiError = new AgendaApiError({
      status: res.status,
      code,
      message,
      conflict,
    });

    if (apiError.isPermissionDenied) {
      clearStudentAgendaCache(params.studentId);
    }

    throw apiError;
  }

  return data as T;
}

export async function fetchAgenda(
  studentId: string,
  options?: { fetcher?: typeof fetch; allowRtdbFallback?: boolean },
): Promise<StudentAgendaPayload> {
  const trimmed = studentId.trim();
  if (!trimmed) {
    return createEmptyStudentAgendaPayload('');
  }

  const requestGen = getAgendaCacheGen(trimmed) + 1;
  agendaCacheGenByStudent.set(trimmed, requestGen);

  try {
    const raw = await callAgendaWorker<Record<string, unknown>>({
      studentId: trimmed,
      method: 'GET',
      path: '/agenda',
      fetcher: options?.fetcher,
    });
    const payload = normalizeAgendaPayload(trimmed, raw);
    // Guard against late responses repopulating cache after a newer PERMISSION_DENIED or cache clear
    if (getAgendaCacheGen(trimmed) === requestGen) {
      agendaCacheByStudent.set(trimmed, payload);
    }
    return payload;
  } catch (error) {
    if (error instanceof AgendaApiError && error.isPermissionDenied) {
      clearStudentAgendaCache(trimmed);
      throw error;
    }
    if (options?.allowRtdbFallback) {
      const snapshot = await readRtdbAgendaSnapshot(trimmed);
      if (snapshot) return snapshot;
    }
    throw error;
  }
}

export async function createEvent(
  studentId: string,
  input: CreatePersonalEventPayload,
  options?: { fetcher?: typeof fetch },
): Promise<{
  event: PersonalAgendaEvent;
  occurrences: PersonalAgendaOccurrence[];
  version: number;
}> {
  const result = await callAgendaWorker<{
    event: PersonalAgendaEvent;
    occurrences: PersonalAgendaOccurrence[];
    version: number;
  }>({
    studentId: studentId.trim(),
    method: 'POST',
    path: '/agenda/events',
    body: input as unknown as Record<string, unknown>,
    fetcher: options?.fetcher,
  });

  // Update cached snapshot optimistically from authoritative response & notify subscribers
  const cached = agendaCacheByStudent.get(studentId.trim());
  if (cached) {
    const nextEvents = [...cached.events.filter((e) => e.eventId !== result.event.eventId), result.event]
      .sort((a, b) => a.localDate.localeCompare(b.localDate) || a.startMinute - b.startMinute);
    const nextOccMap = new Map(cached.occurrences.map((o) => [o.occurrenceId, o]));
    for (const occ of result.occurrences) {
      nextOccMap.set(occ.occurrenceId, occ);
    }
    const nextOccurrences = [...nextOccMap.values()].sort(
      (a, b) => a.startAtMs - b.startAtMs || a.occurrenceId.localeCompare(b.occurrenceId),
    );
    agendaCacheByStudent.set(studentId.trim(), {
      ...cached,
      events: nextEvents,
      occurrences: nextOccurrences,
      version: result.version,
      updatedAtMs: result.event.updatedAtMs,
    });
  }
  notifyAgendaSubscribers(studentId.trim());
  return result;
}

export async function updateEvent(
  studentId: string,
  eventId: string,
  input: UpdatePersonalEventPayload,
  options?: { fetcher?: typeof fetch },
): Promise<{
  event: PersonalAgendaEvent;
  occurrences: PersonalAgendaOccurrence[];
  unaffectedPastCount: number;
  version: number;
}> {
  const result = await callAgendaWorker<{
    event: PersonalAgendaEvent;
    occurrences: PersonalAgendaOccurrence[];
    unaffectedPastCount: number;
    version: number;
  }>({
    studentId: studentId.trim(),
    method: 'PATCH',
    path: `/agenda/events/${encodeURIComponent(eventId)}`,
    body: input as unknown as Record<string, unknown>,
    fetcher: options?.fetcher,
  });

  const cached = agendaCacheByStudent.get(studentId.trim());
  if (cached) {
    const nextEvents = [...cached.events.filter((e) => e.eventId !== result.event.eventId), result.event]
      .sort((a, b) => a.localDate.localeCompare(b.localDate) || a.startMinute - b.startMinute);
    const otherEventOccs = cached.occurrences.filter((o) => o.eventId !== eventId);
    const nextOccurrences = [...otherEventOccs, ...result.occurrences].sort(
      (a, b) => a.startAtMs - b.startAtMs || a.occurrenceId.localeCompare(b.occurrenceId),
    );
    agendaCacheByStudent.set(studentId.trim(), {
      ...cached,
      events: nextEvents,
      occurrences: nextOccurrences,
      version: result.version,
      updatedAtMs: result.event.updatedAtMs,
    });
  }
  notifyAgendaSubscribers(studentId.trim());
  return result;
}

export async function deleteEvent(
  studentId: string,
  eventId: string,
  input: DeletePersonalEventPayload = {},
  options?: { fetcher?: typeof fetch },
): Promise<{
  deletedOccurrenceIds: string[];
  preservedPastCount: number;
  eventDeleted: boolean;
  version: number;
}> {
  const query = new URLSearchParams();
  if (input.scope) query.set('scope', input.scope);
  if (input.occurrenceId) query.set('occurrenceId', input.occurrenceId);
  if (input.occurrenceDate) query.set('occurrenceDate', input.occurrenceDate);
  const suffix = query.toString() ? `?${query.toString()}` : '';

  const result = await callAgendaWorker<{
    deletedOccurrenceIds: string[];
    preservedPastCount: number;
    eventDeleted: boolean;
    version: number;
  }>({
    studentId: studentId.trim(),
    method: 'DELETE',
    path: `/agenda/events/${encodeURIComponent(eventId)}${suffix}`,
    body: input as unknown as Record<string, unknown>,
    fetcher: options?.fetcher,
  });

  const cached = agendaCacheByStudent.get(studentId.trim());
  if (cached) {
    const deletedSet = new Set(result.deletedOccurrenceIds);
    const nextOccurrences = cached.occurrences.filter((o) => !deletedSet.has(o.occurrenceId));
    const nextEvents = result.eventDeleted
      ? cached.events.filter((e) => e.eventId !== eventId)
      : cached.events;
    agendaCacheByStudent.set(studentId.trim(), {
      ...cached,
      events: nextEvents,
      occurrences: nextOccurrences,
      version: result.version,
      updatedAtMs: Date.now(),
    });
  }
  notifyAgendaSubscribers(studentId.trim());
  return result;
}

export async function updateOccurrenceStatus(
  studentId: string,
  occurrenceId: string,
  status: OccurrenceStatus,
  options?: { fetcher?: typeof fetch },
): Promise<{
  occurrence: PersonalAgendaOccurrence;
  version: number;
}> {
  const result = await callAgendaWorker<{
    occurrence: PersonalAgendaOccurrence;
    version: number;
  }>({
    studentId: studentId.trim(),
    method: 'PATCH',
    path: `/agenda/occurrences/${encodeURIComponent(occurrenceId)}/status`,
    body: { status },
    fetcher: options?.fetcher,
  });

  const cached = agendaCacheByStudent.get(studentId.trim());
  if (cached) {
    const nextOccurrences = cached.occurrences.map((o) =>
      o.occurrenceId === occurrenceId ? result.occurrence : o,
    );
    agendaCacheByStudent.set(studentId.trim(), {
      ...cached,
      occurrences: nextOccurrences,
      version: result.version,
      updatedAtMs: result.occurrence.updatedAtMs,
    });
  }
  notifyAgendaSubscribers(studentId.trim());
  return result;
}

export async function setObligationReminder(
  studentId: string,
  homeworkId: string,
  input: UpsertObligationReminderPayload,
  options?: { fetcher?: typeof fetch },
): Promise<{
  obligationReminder: AcademicObligationReminder;
  version: number;
}> {
  const result = await callAgendaWorker<{
    obligationReminder: AcademicObligationReminder;
    version: number;
  }>({
    studentId: studentId.trim(),
    method: 'PUT',
    path: `/agenda/obligation-reminders/${encodeURIComponent(homeworkId)}`,
    body: input as unknown as Record<string, unknown>,
    fetcher: options?.fetcher,
  });

  const cached = agendaCacheByStudent.get(studentId.trim());
  if (cached) {
    const nextObligations = [
      ...cached.obligationReminders.filter((r) => r.homeworkId !== homeworkId),
      result.obligationReminder,
    ].sort((a, b) => a.dueAtMs - b.dueAtMs || a.homeworkId.localeCompare(b.homeworkId));
    agendaCacheByStudent.set(studentId.trim(), {
      ...cached,
      obligationReminders: nextObligations,
      version: result.version,
      updatedAtMs: result.obligationReminder.updatedAtMs,
    });
  }
  notifyAgendaSubscribers(studentId.trim());
  return result;
}

export async function updateReminderPreferences(
  studentId: string,
  input: UpdateReminderPreferencesPayload,
  options?: { fetcher?: typeof fetch },
): Promise<{
  reminderPreferences: ReminderPreferences;
  version: number;
}> {
  const result = await callAgendaWorker<{
    reminderPreferences: ReminderPreferences;
    version: number;
  }>({
    studentId: studentId.trim(),
    method: 'PUT',
    path: '/agenda/preferences',
    body: input as unknown as Record<string, unknown>,
    fetcher: options?.fetcher,
  });

  const cached = agendaCacheByStudent.get(studentId.trim());
  if (cached) {
    agendaCacheByStudent.set(studentId.trim(), {
      ...cached,
      reminderPreferences: result.reminderPreferences,
      version: result.version,
      updatedAtMs: result.reminderPreferences.updatedAtMs,
    });
  }
  notifyAgendaSubscribers(studentId.trim());
  return result;
}
