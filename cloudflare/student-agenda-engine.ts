import {
  LABEL_MAX_BYTES,
  SAFE_ID_PATTERN,
  sanitizeDisplayText,
} from '../src/services/notificationTemplates.ts';

export const AGENDA_TIME_ZONE = 'Asia/Ho_Chi_Minh' as const;
export const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
export const MAX_RECURRENCE_OCCURRENCES = 180;
export const MIN_DURATION_MINUTES = 1;
export const MAX_DURATION_MINUTES = 720;
export const MAX_TITLE_BYTES = 140;
export const MAX_NOTES_BYTES = 500;
export const REMINDER_STALE_GRACE_MS = 15 * 60 * 1000;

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

export type StudyReminderTargetKind = 'personal_event' | 'academic_obligation';

export type ReminderLedgerStatus =
  | 'sent'
  | 'suppressed_stale'
  | 'suppressed_unauthorized'
  | 'suppressed_canceled'
  | 'suppressed_completed'
  | 'suppressed_rescheduled'
  | 'suppressed_closed'
  | 'suppressed_notice_invalid';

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

export interface ReminderLedgerEntry {
  operationKey: string;
  targetKind: StudyReminderTargetKind;
  targetId: string;
  occurrenceKey: string;
  scheduledFireAtMs: number;
  status: ReminderLedgerStatus;
  notificationId?: string;
  processedAtMs: number;
  reason?: string;
}

export interface StudentAgendaState {
  schemaVersion: 1;
  studentId: string;
  version: number;
  mirrorRevisionToken?: string;
  events: Record<string, PersonalAgendaEvent>;
  occurrences: Record<string, PersonalAgendaOccurrence>;
  obligationReminders: Record<string, AcademicObligationReminder>;
  reminderPreferences: ReminderPreferences;
  reminderLedger: Record<string, ReminderLedgerEntry>;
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

export interface EngineFailure {
  ok: false;
  httpStatus: 400 | 404 | 409;
  code: string;
  message: string;
  conflict?: AgendaOverlapConflict;
}

export type EngineResult<T> = ({ ok: true } & T) | EngineFailure;

export interface CreateEventInput {
  title: unknown;
  eventType?: unknown;
  notes?: unknown;
  localDate: unknown;
  startMinute: unknown;
  durationMinutes: unknown;
  recurrence?: unknown;
  linkedMaterial?: unknown;
  reminderLeadMinutes?: unknown;
}

export interface UpdateEventInput {
  scope?: unknown;
  occurrenceId?: unknown;
  occurrenceDate?: unknown;
  title?: unknown;
  eventType?: unknown;
  notes?: unknown;
  localDate?: unknown;
  startMinute?: unknown;
  durationMinutes?: unknown;
  recurrence?: unknown;
  linkedMaterial?: unknown;
  reminderLeadMinutes?: unknown;
}

export interface DeleteEventInput {
  scope?: unknown;
  occurrenceId?: unknown;
  occurrenceDate?: unknown;
}

export interface UpsertObligationReminderInput {
  enabled: unknown;
  leadMinutes?: unknown;
  dueAtMs?: unknown;
  title?: unknown;
}

export interface UpdatePreferencesInput {
  enabled?: unknown;
  personalEventLeadMinutes?: unknown;
  academicObligationLeadMinutes?: unknown;
}

export interface PendingStudyReminder {
  operationKey: string;
  studentId: string;
  targetKind: StudyReminderTargetKind;
  targetId: string;
  occurrenceKey: string;
  title: string;
  leadMinutes: ReminderLeadMinutes;
  scheduledFireAtMs: number;
  expectedTargetAtMs: number;
}

export interface RtdbAgendaProjectionMeta {
  mirrorRevisionToken: string;
  version: number;
  updatedAtMs: number;
}

export interface RtdbAgendaProjection {
  schemaVersion: 1;
  studentId: string;
  version: number;
  updatedAtMs: number;
  _meta: RtdbAgendaProjectionMeta;
  events: Record<string, PersonalAgendaEvent>;
  occurrences: Record<string, PersonalAgendaOccurrence>;
  obligationReminders: Record<string, AcademicObligationReminder>;
  reminderPreferences: ReminderPreferences;
}

const LOCAL_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/u;
const SAFE_MATERIAL_ID_REGEX = /^[A-Za-z0-9_.:-]{1,128}$/u;
const DEFAULT_WEEKDAYS = [1, 2, 3, 4, 5] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const fail = (
  httpStatus: 400 | 404 | 409,
  code: string,
  message: string,
  conflict?: AgendaOverlapConflict,
): EngineFailure => ({
  ok: false,
  httpStatus,
  code,
  message,
  ...(conflict ? { conflict } : {}),
});

export function createEmptyAgendaState(studentId: string, nowMs = 0): StudentAgendaState {
  return {
    schemaVersion: 1,
    studentId,
    version: 0,
    events: {},
    occurrences: {},
    obligationReminders: {},
    reminderPreferences: {
      enabled: false,
      personalEventLeadMinutes: 15,
      academicObligationLeadMinutes: 60,
      updatedAtMs: nowMs,
    },
    reminderLedger: {},
    updatedAtMs: nowMs,
  };
}

// ============================================================================
// EXPLICIT ASIA/HO_CHI_MINH (UTC+7, NO DST) CALENDAR & TIME MATH
// ============================================================================

export function parseLocalDate(localDate: unknown): { year: number; month: number; day: number } | null {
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
  const vnDate = new Date(utcMs + VN_UTC_OFFSET_MS);
  return formatUtcDateParts(
    vnDate.getUTCFullYear(),
    vnDate.getUTCMonth() + 1,
    vnDate.getUTCDate(),
  );
}

export function addDaysToLocalDateSafe(localDate: string, days: number): string | null {
  const parsed = parseLocalDate(localDate);
  if (!parsed) return null;
  const shifted = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
  const year = shifted.getUTCFullYear();
  if (year < 2000 || year > 2100) return null;
  return formatUtcDateParts(
    year,
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
}

export function addDaysToLocalDate(localDate: string, days: number): string {
  const result = addDaysToLocalDateSafe(localDate, days);
  if (!result) throw new Error(`Date out of supported range: ${localDate} + ${days}d`);
  return result;
}

export function dayOfWeekForLocalDate(localDate: string): number {
  const parsed = parseLocalDate(localDate);
  if (!parsed) throw new Error(`Invalid localDate: ${localDate}`);
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
}

export function localDateTimeToUtcMs(localDate: string, startMinute: number): number {
  const parsed = parseLocalDate(localDate);
  if (!parsed) throw new Error(`Invalid localDate: ${localDate}`);
  const midnightUtcMs = Date.UTC(parsed.year, parsed.month - 1, parsed.day, 0, 0, 0, 0) - VN_UTC_OFFSET_MS;
  return midnightUtcMs + startMinute * 60_000;
}

// ============================================================================
// VALIDATION & NORMALIZATION
// ============================================================================

export function isAllowedReminderLeadMinutes(value: unknown): value is ReminderLeadMinutes {
  return typeof value === 'number'
    && Number.isSafeInteger(value)
    && (ALLOWED_REMINDER_LEAD_MINUTES as readonly number[]).includes(value);
}

function parseReminderLeadMinutes(
  value: unknown,
  defaultValue: ReminderLeadMinutes | null,
): EngineResult<{ value: ReminderLeadMinutes | null }> {
  if (value === undefined) return { ok: true, value: defaultValue };
  if (value === null) return { ok: true, value: null };
  if (!isAllowedReminderLeadMinutes(value)) {
    return fail(
      400,
      'INVALID_REMINDER_LEAD_MINUTES',
      `reminderLeadMinutes must be null or one of ${ALLOWED_REMINDER_LEAD_MINUTES.join(', ')}.`,
    );
  }
  return { ok: true, value };
}

function parseEventType(value: unknown, fallback: AgendaEventType): EngineResult<{ value: AgendaEventType }> {
  if (value === undefined) return { ok: true, value: fallback };
  if (typeof value !== 'string' || !(AGENDA_EVENT_TYPES as readonly string[]).includes(value)) {
    return fail(400, 'INVALID_EVENT_TYPE', `eventType must be one of ${AGENDA_EVENT_TYPES.join(', ')}.`);
  }
  return { ok: true, value: value as AgendaEventType };
}

function parseLinkedMaterial(value: unknown): EngineResult<{ value: LinkedMaterialRef | null | undefined }> {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null) return { ok: true, value: null };
  if (!isRecord(value)) {
    return fail(400, 'INVALID_LINKED_MATERIAL', 'linkedMaterial must be an object or null.');
  }
  const kind = value.materialRefKind;
  if (typeof kind !== 'string' || !(ALLOWED_MATERIAL_REF_KINDS as readonly string[]).includes(kind)) {
    return fail(400, 'INVALID_LINKED_MATERIAL_KIND', 'Unsupported materialRefKind.');
  }
  const materialId = typeof value.materialId === 'string' ? value.materialId.trim() : '';
  if (!SAFE_MATERIAL_ID_REGEX.test(materialId)) {
    return fail(400, 'INVALID_LINKED_MATERIAL_ID', 'Invalid linked materialId.');
  }
  const displayFallbackLabel = sanitizeDisplayText(value.displayFallbackLabel, LABEL_MAX_BYTES);
  if (!displayFallbackLabel) {
    return fail(400, 'INVALID_LINKED_MATERIAL_LABEL', 'displayFallbackLabel is required.');
  }
  return {
    ok: true,
    value: {
      materialRefKind: kind as LinkedMaterialRefKind,
      materialId,
      displayFallbackLabel,
    },
  };
}

function parseStartMinute(value: unknown): EngineResult<{ value: number }> {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 1439) {
    return fail(400, 'INVALID_START_MINUTE', 'startMinute must be an integer between 0 and 1439.');
  }
  return { ok: true, value };
}

function parseDurationMinutes(value: unknown): EngineResult<{ value: number }> {
  if (
    typeof value !== 'number'
    || !Number.isSafeInteger(value)
    || value < MIN_DURATION_MINUTES
    || value > MAX_DURATION_MINUTES
  ) {
    return fail(
      400,
      'INVALID_DURATION',
      `durationMinutes must be an integer between ${MIN_DURATION_MINUTES} and ${MAX_DURATION_MINUTES}.`,
    );
  }
  return { ok: true, value };
}

export function validateAndNormalizeRecurrence(
  raw: unknown,
  startLocalDate: string,
): EngineResult<{ recurrence: RecurrenceRule }> {
  if (raw === undefined || raw === null) {
    return { ok: true, recurrence: { frequency: 'none' } };
  }
  if (!isRecord(raw)) {
    return fail(400, 'INVALID_RECURRENCE', 'recurrence must be an object.');
  }
  const frequency = raw.frequency;
  if (typeof frequency !== 'string' || !(RECURRENCE_FREQUENCIES as readonly string[]).includes(frequency)) {
    return fail(
      400,
      'INVALID_RECURRENCE_FREQUENCY',
      `recurrence.frequency must be one of ${RECURRENCE_FREQUENCIES.join(', ')}.`,
    );
  }
  if (frequency === 'none') {
    return { ok: true, recurrence: { frequency: 'none' } };
  }

  let endDate: string | undefined;
  if (raw.endDate !== undefined && raw.endDate !== null && raw.endDate !== '') {
    if (!parseLocalDate(raw.endDate)) {
      return fail(400, 'INVALID_RECURRENCE_END_DATE', 'recurrence.endDate must be a valid YYYY-MM-DD date.');
    }
    endDate = String(raw.endDate).trim();
    if (endDate < startLocalDate) {
      return fail(400, 'INVALID_RECURRENCE_END_DATE', 'recurrence.endDate cannot be before localDate.');
    }
  }

  let maxOccurrences: number | undefined;
  if (raw.maxOccurrences !== undefined && raw.maxOccurrences !== null) {
    if (
      typeof raw.maxOccurrences !== 'number'
      || !Number.isSafeInteger(raw.maxOccurrences)
      || raw.maxOccurrences < 1
    ) {
      return fail(400, 'INVALID_MAX_OCCURRENCES', 'recurrence.maxOccurrences must be a positive integer.');
    }
    if (raw.maxOccurrences > MAX_RECURRENCE_OCCURRENCES) {
      return fail(
        400,
        'RECURRENCE_LIMIT_EXCEEDED',
        `recurrence.maxOccurrences cannot exceed ${MAX_RECURRENCE_OCCURRENCES}.`,
      );
    }
    maxOccurrences = raw.maxOccurrences;
  }

  if (endDate === undefined && maxOccurrences === undefined) {
    return fail(
      400,
      'RECURRENCE_UNBOUNDED',
      'Repeating events must define a finite endDate or maxOccurrences (up to 180).',
    );
  }

  let weekdays: number[] | undefined;
  if (frequency === 'weekdays') {
    if (raw.weekdays === undefined) {
      weekdays = [...DEFAULT_WEEKDAYS];
    } else {
      if (!Array.isArray(raw.weekdays) || raw.weekdays.length === 0) {
        return fail(400, 'INVALID_WEEKDAYS', 'recurrence.weekdays must be a non-empty array of integers 0..6.');
      }
      const unique = new Set<number>();
      for (const day of raw.weekdays) {
        if (typeof day !== 'number' || !Number.isSafeInteger(day) || day < 0 || day > 6) {
          return fail(400, 'INVALID_WEEKDAYS', 'recurrence.weekdays values must be integers 0..6.');
        }
        unique.add(day);
      }
      weekdays = [...unique].sort((a, b) => a - b);
    }
  }

  return {
    ok: true,
    recurrence: {
      frequency: frequency as RecurrenceFrequency,
      ...(weekdays ? { weekdays } : {}),
      ...(endDate ? { endDate } : {}),
      ...(maxOccurrences !== undefined ? { maxOccurrences } : {}),
    },
  };
}

export function expandRecurrenceDates(
  startLocalDate: string,
  recurrence: RecurrenceRule,
): EngineResult<{ dates: string[] }> {
  if (!parseLocalDate(startLocalDate)) {
    return fail(400, 'INVALID_LOCAL_DATE', 'localDate must be a valid YYYY-MM-DD date.');
  }
  if (recurrence.frequency === 'none') {
    return { ok: true, dates: [startLocalDate] };
  }
  if (!recurrence.endDate && recurrence.maxOccurrences === undefined) {
    return fail(400, 'RECURRENCE_UNBOUNDED', 'Repeating events require endDate or maxOccurrences.');
  }
  if (recurrence.maxOccurrences !== undefined && recurrence.maxOccurrences > MAX_RECURRENCE_OCCURRENCES) {
    return fail(
      400,
      'RECURRENCE_LIMIT_EXCEEDED',
      `Repeating events cannot exceed ${MAX_RECURRENCE_OCCURRENCES} occurrences.`,
    );
  }

  const dates: string[] = [];
  const limit = recurrence.maxOccurrences ?? MAX_RECURRENCE_OCCURRENCES + 1;
  const endDate = recurrence.endDate;

  if (recurrence.frequency === 'daily' || recurrence.frequency === 'weekly') {
    const stepDays = recurrence.frequency === 'daily' ? 1 : 7;
    let cursor = startLocalDate;
    while (true) {
      if (endDate && cursor > endDate) break;
      dates.push(cursor);
      if (dates.length > MAX_RECURRENCE_OCCURRENCES) {
        return fail(
          400,
          'RECURRENCE_LIMIT_EXCEEDED',
          `Recurrence expands past the ${MAX_RECURRENCE_OCCURRENCES}-occurrence limit.`,
        );
      }
      if (recurrence.maxOccurrences !== undefined && dates.length >= limit) break;
      const nextCursor = addDaysToLocalDateSafe(cursor, stepDays);
      if (!nextCursor) {
        if (endDate) break;
        return fail(
          400,
          'INVALID_RECURRENCE_RANGE',
          'Recurrence exceeds supported calendar range (2000-01-01 to 2100-12-31).',
        );
      }
      cursor = nextCursor;
    }
  } else if (recurrence.frequency === 'weekdays') {
    const allowedDays = new Set(recurrence.weekdays && recurrence.weekdays.length > 0
      ? recurrence.weekdays
      : DEFAULT_WEEKDAYS);
    let cursor = startLocalDate;
    // Upper safety bound in calendar days: 180 occurrences * 7 days + 7
    const maxCalendarScan = MAX_RECURRENCE_OCCURRENCES * 7 + 14;
    for (let scanned = 0; scanned < maxCalendarScan; scanned += 1) {
      if (endDate && cursor > endDate) break;
      if (allowedDays.has(dayOfWeekForLocalDate(cursor))) {
        dates.push(cursor);
        if (dates.length > MAX_RECURRENCE_OCCURRENCES) {
          return fail(
            400,
            'RECURRENCE_LIMIT_EXCEEDED',
            `Recurrence expands past the ${MAX_RECURRENCE_OCCURRENCES}-occurrence limit.`,
          );
        }
        if (recurrence.maxOccurrences !== undefined && dates.length >= limit) break;
      }
      const nextCursor = addDaysToLocalDateSafe(cursor, 1);
      if (!nextCursor) {
        if (endDate) break;
        return fail(
          400,
          'INVALID_RECURRENCE_RANGE',
          'Recurrence exceeds supported calendar range (2000-01-01 to 2100-12-31).',
        );
      }
      cursor = nextCursor;
    }
  }

  if (dates.length === 0) {
    return fail(400, 'EMPTY_RECURRENCE', 'Recurrence rule produced zero occurrences.');
  }

  return { ok: true, dates };
}

// ============================================================================
// OVERLAP & DUPLICATE DETECTION (AG-6)
// ============================================================================

export function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export function findOverlapConflict(
  proposed: readonly Pick<PersonalAgendaOccurrence, 'eventId' | 'occurrenceId' | 'title' | 'startAtMs' | 'endAtMs'>[],
  existingActive: readonly PersonalAgendaOccurrence[],
): AgendaOverlapConflict | null {
  for (let i = 0; i < proposed.length; i += 1) {
    const p = proposed[i];
    // Check self-overlap within proposed set
    for (let j = i + 1; j < proposed.length; j += 1) {
      const other = proposed[j];
      if (intervalsOverlap(p.startAtMs, p.endAtMs, other.startAtMs, other.endAtMs)) {
        return {
          isDuplicate: p.startAtMs === other.startAtMs && p.endAtMs === other.endAtMs,
          conflictingEventId: other.eventId,
          conflictingOccurrenceId: other.occurrenceId,
          conflictingTitle: other.title,
          conflictingStartAtMs: other.startAtMs,
          conflictingEndAtMs: other.endAtMs,
          proposedStartAtMs: p.startAtMs,
          proposedEndAtMs: p.endAtMs,
        };
      }
    }
    // Check overlap against existing active occurrences
    for (const existing of existingActive) {
      if (existing.canceled) continue;
      if (intervalsOverlap(p.startAtMs, p.endAtMs, existing.startAtMs, existing.endAtMs)) {
        return {
          isDuplicate: p.startAtMs === existing.startAtMs && p.endAtMs === existing.endAtMs,
          conflictingEventId: existing.eventId,
          conflictingOccurrenceId: existing.occurrenceId,
          conflictingTitle: existing.title,
          conflictingStartAtMs: existing.startAtMs,
          conflictingEndAtMs: existing.endAtMs,
          proposedStartAtMs: p.startAtMs,
          proposedEndAtMs: p.endAtMs,
        };
      }
    }
  }
  return null;
}

// ============================================================================
// DETERMINISTIC STUDY REMINDER KEYS & PROJECTION
// ============================================================================

export function buildStudyReminderOperationKey(input: {
  studentId: string;
  targetKind: StudyReminderTargetKind;
  targetId: string;
  occurrenceKey: string;
  leadMinutes: ReminderLeadMinutes;
  scheduledFireAtMs: number;
}): string {
  return [
    'study-reminder',
    input.studentId,
    input.targetKind,
    input.targetId,
    input.occurrenceKey,
    String(input.leadMinutes),
    String(input.scheduledFireAtMs),
  ].join('|');
}

export async function deriveStudyReminderNotificationId(operationKey: string): Promise<string> {
  const bytes = new TextEncoder().encode(operationKey);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sr_${hex.slice(0, 32)}`;
}

export function collectPendingStudyReminders(state: StudentAgendaState): PendingStudyReminder[] {
  const pending: PendingStudyReminder[] = [];

  for (const occ of Object.values(state.occurrences)) {
    if (occ.canceled || occ.status !== 'planned' || !isAllowedReminderLeadMinutes(occ.reminderLeadMinutes)) continue;
    const scheduledFireAtMs = occ.startAtMs - occ.reminderLeadMinutes * 60_000;
    const operationKey = buildStudyReminderOperationKey({
      studentId: state.studentId,
      targetKind: 'personal_event',
      targetId: occ.eventId,
      occurrenceKey: occ.occurrenceId,
      leadMinutes: occ.reminderLeadMinutes,
      scheduledFireAtMs,
    });
    if (state.reminderLedger[operationKey]) continue;
    pending.push({
      operationKey,
      studentId: state.studentId,
      targetKind: 'personal_event',
      targetId: occ.eventId,
      occurrenceKey: occ.occurrenceId,
      title: occ.title,
      leadMinutes: occ.reminderLeadMinutes,
      scheduledFireAtMs,
      expectedTargetAtMs: occ.startAtMs,
    });
  }

  for (const rem of Object.values(state.obligationReminders)) {
    if (!rem.enabled || rem.status !== 'scheduled') continue;
    if (state.reminderLedger[rem.operationKey]) continue;
    pending.push({
      operationKey: rem.operationKey,
      studentId: state.studentId,
      targetKind: 'academic_obligation',
      targetId: rem.homeworkId,
      occurrenceKey: `due_${rem.dueAtMs}`,
      title: rem.title,
      leadMinutes: rem.leadMinutes,
      scheduledFireAtMs: rem.scheduledFireAtMs,
      expectedTargetAtMs: rem.dueAtMs,
    });
  }

  pending.sort((a, b) => a.scheduledFireAtMs - b.scheduledFireAtMs || a.operationKey.localeCompare(b.operationKey));
  return pending;
}

export function findEarliestPendingReminderFireAtMs(state: StudentAgendaState): number | null {
  const pending = collectPendingStudyReminders(state);
  return pending.length > 0 ? pending[0].scheduledFireAtMs : null;
}

export function buildRtdbAgendaProjection(state: StudentAgendaState): RtdbAgendaProjection {
  const token = state.mirrorRevisionToken ?? `v${state.version}_${state.updatedAtMs}`;
  return {
    schemaVersion: 1,
    studentId: state.studentId,
    version: state.version,
    updatedAtMs: state.updatedAtMs,
    _meta: {
      mirrorRevisionToken: token,
      version: state.version,
      updatedAtMs: state.updatedAtMs,
    },
    events: state.events,
    occurrences: state.occurrences,
    obligationReminders: state.obligationReminders,
    reminderPreferences: state.reminderPreferences,
  };
}

export function extractProjectionRevisionToken(projection: unknown): string | null {
  if (!isRecord(projection)) return null;
  const meta = isRecord(projection._meta) ? projection._meta : null;
  if (meta && typeof meta.mirrorRevisionToken === 'string' && meta.mirrorRevisionToken.trim()) {
    return meta.mirrorRevisionToken.trim();
  }
  const version = typeof projection.version === 'number' && Number.isSafeInteger(projection.version)
    ? projection.version
    : null;
  const updatedAtMs = typeof projection.updatedAtMs === 'number' && Number.isSafeInteger(projection.updatedAtMs)
    ? projection.updatedAtMs
    : 0;
  return version !== null ? `v${version}_${updatedAtMs}` : null;
}

export function rehydrateAgendaStateFromProjection(
  studentId: string,
  projection: unknown,
  nowMs: number,
): StudentAgendaState {
  if (!isRecord(projection)) {
    return createEmptyAgendaState(studentId, nowMs);
  }
  const version = typeof projection.version === 'number' && Number.isSafeInteger(projection.version) && projection.version >= 0
    ? projection.version
    : 0;
  const updatedAtMs = typeof projection.updatedAtMs === 'number' && Number.isSafeInteger(projection.updatedAtMs)
    ? projection.updatedAtMs
    : nowMs;
  const rawEvents = isRecord(projection.events)
    ? (structuredClone(projection.events) as Record<string, PersonalAgendaEvent>)
    : {};
  const events: Record<string, PersonalAgendaEvent> = {};
  for (const [id, ev] of Object.entries(rawEvents)) {
    if (!isRecord(ev)) continue;
    events[id] = {
      ...ev,
      reminderLeadMinutes: isAllowedReminderLeadMinutes(ev.reminderLeadMinutes)
        ? ev.reminderLeadMinutes
        : null,
      canceled: ev.canceled === true,
    };
  }
  const rawOccurrences = isRecord(projection.occurrences)
    ? (structuredClone(projection.occurrences) as Record<string, PersonalAgendaOccurrence>)
    : {};
  const occurrences: Record<string, PersonalAgendaOccurrence> = {};
  for (const [id, occ] of Object.entries(rawOccurrences)) {
    if (!isRecord(occ)) continue;
    occurrences[id] = {
      ...occ,
      reminderLeadMinutes: isAllowedReminderLeadMinutes(occ.reminderLeadMinutes)
        ? occ.reminderLeadMinutes
        : null,
      canceled: occ.canceled === true,
      status: occ.status === 'done' || occ.status === 'skipped' ? occ.status : 'planned',
    };
  }
  const obligationReminders = isRecord(projection.obligationReminders)
    ? (structuredClone(projection.obligationReminders) as Record<string, AcademicObligationReminder>)
    : {};
  const rawPrefs = isRecord(projection.reminderPreferences) ? projection.reminderPreferences : null;
  const reminderPreferences: ReminderPreferences = {
    enabled: rawPrefs?.enabled === true,
    // Firebase RTDB strips `null` values on write/restore, so an omitted key inside a saved `reminderPreferences`
    // object means `null` ("None"), NEVER silently flipping back to 15/60 minutes!
    personalEventLeadMinutes: rawPrefs === null
      ? 15
      : (isAllowedReminderLeadMinutes(rawPrefs.personalEventLeadMinutes)
        ? rawPrefs.personalEventLeadMinutes
        : null),
    academicObligationLeadMinutes: rawPrefs === null
      ? 60
      : (isAllowedReminderLeadMinutes(rawPrefs.academicObligationLeadMinutes)
        ? rawPrefs.academicObligationLeadMinutes
        : null),
    updatedAtMs: typeof rawPrefs?.updatedAtMs === 'number' && Number.isSafeInteger(rawPrefs.updatedAtMs)
      ? rawPrefs.updatedAtMs
      : updatedAtMs,
  };
  const mirrorRevisionToken = extractProjectionRevisionToken(projection) ?? `v${version}_${updatedAtMs}`;

  return {
    schemaVersion: 1,
    studentId,
    version,
    mirrorRevisionToken,
    events,
    occurrences,
    obligationReminders,
    reminderPreferences,
    reminderLedger: {},
    updatedAtMs,
  };
}

// ============================================================================
// MUTATION OPERATIONS (PURE — RETURN NEW STATE OR FAILURE WITH ZERO SIDE EFFECT)
// ============================================================================

export function createPersonalEvent(
  state: StudentAgendaState,
  input: CreateEventInput,
  options: { nowMs: number; eventId: string },
): EngineResult<{
  nextState: StudentAgendaState;
  event: PersonalAgendaEvent;
  occurrences: PersonalAgendaOccurrence[];
}> {
  const title = sanitizeDisplayText(input.title, MAX_TITLE_BYTES);
  if (!title) {
    return fail(400, 'INVALID_TITLE', 'Event title is required.');
  }

  const eventTypeResult = parseEventType(input.eventType, 'study');
  if (!eventTypeResult.ok) return eventTypeResult;

  const notes = input.notes === undefined || input.notes === null
    ? undefined
    : sanitizeDisplayText(input.notes, MAX_NOTES_BYTES) || undefined;

  if (!parseLocalDate(input.localDate)) {
    return fail(400, 'INVALID_LOCAL_DATE', 'localDate must be a valid YYYY-MM-DD date.');
  }
  const localDate = String(input.localDate).trim();

  const startMinuteResult = parseStartMinute(input.startMinute);
  if (!startMinuteResult.ok) return startMinuteResult;

  const durationResult = parseDurationMinutes(input.durationMinutes);
  if (!durationResult.ok) return durationResult;

  const recurrenceResult = validateAndNormalizeRecurrence(input.recurrence, localDate);
  if (!recurrenceResult.ok) return recurrenceResult;

  const linkedMaterialResult = parseLinkedMaterial(input.linkedMaterial);
  if (!linkedMaterialResult.ok) return linkedMaterialResult;

  const reminderResult = parseReminderLeadMinutes(input.reminderLeadMinutes, null);
  if (!reminderResult.ok) return reminderResult;

  const expanded = expandRecurrenceDates(localDate, recurrenceResult.recurrence);
  if (!expanded.ok) return expanded;

  const event: PersonalAgendaEvent = {
    eventId: options.eventId,
    studentId: state.studentId,
    title,
    eventType: eventTypeResult.value,
    ...(notes ? { notes } : {}),
    timeZone: AGENDA_TIME_ZONE,
    localDate,
    startMinute: startMinuteResult.value,
    durationMinutes: durationResult.value,
    recurrence: recurrenceResult.recurrence,
    ...(linkedMaterialResult.value !== undefined ? { linkedMaterial: linkedMaterialResult.value } : {}),
    reminderLeadMinutes: reminderResult.value,
    canceled: false,
    createdAtMs: options.nowMs,
    updatedAtMs: options.nowMs,
  };

  const proposedOccurrences: PersonalAgendaOccurrence[] = expanded.dates.map((dateStr, idx) => {
    const startAtMs = localDateTimeToUtcMs(dateStr, event.startMinute);
    const endAtMs = startAtMs + event.durationMinutes * 60_000;
    return {
      occurrenceId: `${event.eventId}__${dateStr}`,
      eventId: event.eventId,
      studentId: state.studentId,
      occurrenceIndex: idx,
      title: event.title,
      eventType: event.eventType,
      ...(event.notes ? { notes: event.notes } : {}),
      timeZone: AGENDA_TIME_ZONE,
      localDate: dateStr,
      startMinute: event.startMinute,
      durationMinutes: event.durationMinutes,
      startAtMs,
      endAtMs,
      status: 'planned',
      ...(event.linkedMaterial !== undefined ? { linkedMaterial: event.linkedMaterial } : {}),
      reminderLeadMinutes: event.reminderLeadMinutes,
      canceled: false,
      createdAtMs: options.nowMs,
      updatedAtMs: options.nowMs,
    };
  });

  const activeExisting = Object.values(state.occurrences).filter((occ) => !occ.canceled);
  const conflict = findOverlapConflict(proposedOccurrences, activeExisting);
  if (conflict) {
    return fail(
      409,
      'OVERLAP_CONFLICT',
      conflict.isDuplicate
        ? `Duplicate event slot conflicts with "${conflict.conflictingTitle}".`
        : `Event overlaps with "${conflict.conflictingTitle}".`,
      conflict,
    );
  }

  const nextOccurrences: Record<string, PersonalAgendaOccurrence> = { ...state.occurrences };
  for (const occ of proposedOccurrences) {
    nextOccurrences[occ.occurrenceId] = occ;
  }

  const nextState: StudentAgendaState = {
    ...state,
    version: state.version + 1,
    events: { ...state.events, [event.eventId]: event },
    occurrences: nextOccurrences,
    updatedAtMs: options.nowMs,
  };

  return { ok: true, nextState, event, occurrences: proposedOccurrences };
}

function resolveTargetAnchorOccurrence(
  eventOccurrences: PersonalAgendaOccurrence[],
  occurrenceId: unknown,
  occurrenceDate: unknown,
): PersonalAgendaOccurrence | null {
  if (typeof occurrenceId === 'string' && occurrenceId.trim()) {
    return eventOccurrences.find((o) => o.occurrenceId === occurrenceId.trim()) ?? null;
  }
  if (typeof occurrenceDate === 'string' && occurrenceDate.trim()) {
    return eventOccurrences.find((o) => o.localDate === occurrenceDate.trim()) ?? null;
  }
  if (eventOccurrences.length === 1) {
    return eventOccurrences[0];
  }
  return null;
}

export function updatePersonalEvent(
  state: StudentAgendaState,
  eventId: string,
  input: UpdateEventInput,
  options: { nowMs: number },
): EngineResult<{
  nextState: StudentAgendaState;
  event: PersonalAgendaEvent;
  occurrences: PersonalAgendaOccurrence[];
  unaffectedPastCount: number;
}> {
  const existingEvent = state.events[eventId];
  if (!existingEvent || existingEvent.canceled) {
    return fail(404, 'EVENT_NOT_FOUND', 'Agenda event not found.');
  }

  const rawScope = input.scope ?? (existingEvent.recurrence.frequency === 'none' ? 'this_occurrence' : undefined);
  if (typeof rawScope !== 'string' || !(AGENDA_EDIT_SCOPES as readonly string[]).includes(rawScope)) {
    return fail(
      400,
      'INVALID_SCOPE',
      `scope is required for series edits and must be one of ${AGENDA_EDIT_SCOPES.join(', ')}.`,
    );
  }
  const scope = rawScope as AgendaEditScope;

  const eventOccurrences = Object.values(state.occurrences)
    .filter((o) => o.eventId === eventId && !o.canceled)
    .sort((a, b) => a.startAtMs - b.startAtMs);

  if (eventOccurrences.length === 0) {
    return fail(404, 'EVENT_NOT_FOUND', 'No active occurrences found for this event.');
  }

  const isRecurring = existingEvent.recurrence.frequency !== 'none';
  const hasHistoricalOccurrences = eventOccurrences.some((o) => o.startAtMs <= options.nowMs);
  let anchorOccurrence: PersonalAgendaOccurrence | null = null;
  let affected: PersonalAgendaOccurrence[] = [];

  if (scope === 'this_occurrence') {
    const anchor = resolveTargetAnchorOccurrence(eventOccurrences, input.occurrenceId, input.occurrenceDate);
    if (!anchor) {
      return fail(400, 'OCCURRENCE_REQUIRED', 'occurrenceId or occurrenceDate is required for this_occurrence.');
    }
    if ((isRecurring || hasHistoricalOccurrences) && anchor.startAtMs <= options.nowMs) {
      return fail(409, 'PAST_OCCURRENCE_IMMUTABLE', 'Past or in-progress occurrences cannot be modified.');
    }
    anchorOccurrence = anchor;
    affected = [anchor];
  } else if (scope === 'this_and_future') {
    const anchor = resolveTargetAnchorOccurrence(eventOccurrences, input.occurrenceId, input.occurrenceDate);
    if (!anchor) {
      return fail(400, 'OCCURRENCE_REQUIRED', 'occurrenceId or occurrenceDate is required for this_and_future.');
    }
    anchorOccurrence = anchor;
    affected = eventOccurrences.filter((o) => o.startAtMs >= anchor.startAtMs && o.startAtMs > options.nowMs);
    if (affected.length === 0) {
      return fail(409, 'NO_UPCOMING_OCCURRENCES', 'No upcoming occurrences are eligible for update.');
    }
  } else {
    // all_upcoming: strictly preserves any occurrence already started/past (startAtMs <= nowMs)
    affected = eventOccurrences.filter((o) => o.startAtMs > options.nowMs);
    if (affected.length === 0) {
      return fail(409, 'NO_UPCOMING_OCCURRENCES', 'No upcoming occurrences are eligible for update.');
    }
  }

  const affectedIds = new Set(affected.map((o) => o.occurrenceId));
  const preservedEventOccurrences = eventOccurrences.filter((o) => !affectedIds.has(o.occurrenceId));
  const unaffectedPastCount = preservedEventOccurrences.filter((o) => o.startAtMs <= options.nowMs).length;

  // Validate updated fields
  const nextTitle = input.title !== undefined
    ? sanitizeDisplayText(input.title, MAX_TITLE_BYTES)
    : existingEvent.title;
  if (!nextTitle) {
    return fail(400, 'INVALID_TITLE', 'Event title cannot be empty.');
  }

  const eventTypeResult = parseEventType(input.eventType, existingEvent.eventType);
  if (!eventTypeResult.ok) return eventTypeResult;

  const nextNotes = input.notes === undefined
    ? existingEvent.notes
    : (input.notes === null ? undefined : sanitizeDisplayText(input.notes, MAX_NOTES_BYTES) || undefined);

  const hasExplicitStartMinute = input.startMinute !== undefined;
  const nextStartMinuteResult = hasExplicitStartMinute
    ? parseStartMinute(input.startMinute)
    : { ok: true as const, value: affected[0].startMinute };
  if (!nextStartMinuteResult.ok) return nextStartMinuteResult;

  const hasExplicitDuration = input.durationMinutes !== undefined;
  const nextDurationResult = hasExplicitDuration
    ? parseDurationMinutes(input.durationMinutes)
    : { ok: true as const, value: affected[0].durationMinutes };
  if (!nextDurationResult.ok) return nextDurationResult;

  const linkedMaterialResult = parseLinkedMaterial(input.linkedMaterial);
  if (!linkedMaterialResult.ok) return linkedMaterialResult;

  const hasExplicitReminderUpdate = input.reminderLeadMinutes !== undefined;
  const reminderResult = hasExplicitReminderUpdate
    ? parseReminderLeadMinutes(input.reminderLeadMinutes, null)
    : { ok: true as const, value: existingEvent.reminderLeadMinutes };
  if (!reminderResult.ok) return reminderResult;

  // Track all reserved IDs that belong to untouched occurrences (never overwrite preserved history!)
  const reservedOccurrenceIds = new Set<string>(
    Object.keys(state.occurrences).filter((id) => !affectedIds.has(id)),
  );
  const allocateUniqueOccurrenceId = (dateStr: string, startMinute: number): string => {
    const base = `${eventId}__${dateStr}`;
    if (!reservedOccurrenceIds.has(base)) {
      reservedOccurrenceIds.add(base);
      return base;
    }
    const withMinute = `${base}__m${startMinute}`;
    if (!reservedOccurrenceIds.has(withMinute)) {
      reservedOccurrenceIds.add(withMinute);
      return withMinute;
    }
    let counter = 2;
    while (reservedOccurrenceIds.has(`${withMinute}_${counter}`)) {
      counter += 1;
    }
    const unique = `${withMinute}_${counter}`;
    reservedOccurrenceIds.add(unique);
    return unique;
  };

  let nextEventRecurrence = existingEvent.recurrence;
  let proposedOccurrences: PersonalAgendaOccurrence[];

  if (scope === 'this_occurrence') {
    const target = affected[0];
    let nextLocalDate = target.localDate;
    if (input.localDate !== undefined) {
      if (!parseLocalDate(input.localDate)) {
        return fail(400, 'INVALID_LOCAL_DATE', 'localDate must be a valid YYYY-MM-DD date.');
      }
      nextLocalDate = String(input.localDate).trim();
    }
    const startAtMs = localDateTimeToUtcMs(nextLocalDate, nextStartMinuteResult.value);
    const endAtMs = startAtMs + nextDurationResult.value * 60_000;
    if (target.startAtMs >= options.nowMs && startAtMs <= options.nowMs) {
      return fail(409, 'PAST_OCCURRENCE_IMMUTABLE', 'Cannot move an upcoming occurrence into the past.');
    }
    proposedOccurrences = [
      {
        ...target,
        title: input.title !== undefined ? nextTitle : target.title,
        eventType: input.eventType !== undefined ? eventTypeResult.value : target.eventType,
        ...(input.notes !== undefined
          ? (nextNotes ? { notes: nextNotes } : { notes: undefined })
          : {}),
        localDate: nextLocalDate,
        startMinute: nextStartMinuteResult.value,
        durationMinutes: nextDurationResult.value,
        startAtMs,
        endAtMs,
        ...(linkedMaterialResult.value !== undefined ? { linkedMaterial: linkedMaterialResult.value } : {}),
        reminderLeadMinutes: hasExplicitReminderUpdate ? reminderResult.value : target.reminderLeadMinutes,
        updatedAtMs: options.nowMs,
      },
    ];
  } else if (input.recurrence !== undefined || input.localDate !== undefined) {
    // Re-expand affected upcoming series from new/anchor localDate
    const baseLocalDate = input.localDate !== undefined
      ? String(input.localDate).trim()
      : affected[0].localDate;
    if (!parseLocalDate(baseLocalDate)) {
      return fail(400, 'INVALID_LOCAL_DATE', 'localDate must be a valid YYYY-MM-DD date.');
    }
    if (scope === 'this_and_future' && anchorOccurrence && baseLocalDate < anchorOccurrence.localDate) {
      return fail(
        400,
        'INVALID_LOCAL_DATE',
        'localDate cannot be earlier than the selected anchor occurrence for this_and_future.',
      );
    }
    const recResult = input.recurrence !== undefined
      ? validateAndNormalizeRecurrence(input.recurrence, baseLocalDate)
      : { ok: true as const, recurrence: existingEvent.recurrence };
    if (!recResult.ok) return recResult;
    nextEventRecurrence = recResult.recurrence;

    const expanded = expandRecurrenceDates(baseLocalDate, nextEventRecurrence);
    if (!expanded.ok) return expanded;

    const existingByDate = new Map(affected.map((o) => [o.localDate, o]));
    const minAnchorDate = scope === 'this_and_future' && anchorOccurrence ? anchorOccurrence.localDate : null;
    const preservedDates = new Set(preservedEventOccurrences.map((o) => o.localDate));
    const startDateShifted = input.localDate !== undefined && baseLocalDate !== affected[0].localDate;
    proposedOccurrences = [];
    for (let idx = 0; idx < expanded.dates.length; idx += 1) {
      const dateStr = expanded.dates[idx];
      if (minAnchorDate && dateStr < minAnchorDate) continue;
      // When the series shifts to new dates, match strictly by occurrence position so per-occurrence opt-outs
      // stay attached to their own occurrence (never sliding onto an adjacent occurrence via overlapping old dates!).
      const reused = startDateShifted
        ? (idx < affected.length ? affected[idx] : undefined)
        : (existingByDate.get(dateStr) ?? (idx < affected.length ? affected[idx] : undefined));
      const occStartMinute = hasExplicitStartMinute
        ? nextStartMinuteResult.value
        : (reused ? reused.startMinute : nextStartMinuteResult.value);
      const occDurationMinutes = hasExplicitDuration
        ? nextDurationResult.value
        : (reused ? reused.durationMinutes : nextDurationResult.value);
      const startAtMs = localDateTimeToUtcMs(dateStr, occStartMinute);
      // If a date matches an already-preserved past occurrence and isn't in `affected`, skip it;
      // otherwise moving an upcoming occurrence into the past must fail explicitly (never silently drop it!)
      if (startAtMs <= options.nowMs) {
        if (preservedDates.has(dateStr) && !existingByDate.has(dateStr)) {
          continue;
        }
        return fail(409, 'PAST_OCCURRENCE_IMMUTABLE', 'Cannot move an upcoming occurrence into the past.');
      }
      const endAtMs = startAtMs + occDurationMinutes * 60_000;
      const occurrenceId = reused && reused.localDate === dateStr && !reservedOccurrenceIds.has(reused.occurrenceId)
        ? (reservedOccurrenceIds.add(reused.occurrenceId), reused.occurrenceId)
        : allocateUniqueOccurrenceId(dateStr, occStartMinute);
      proposedOccurrences.push({
        occurrenceId,
        eventId,
        studentId: state.studentId,
        occurrenceIndex: reused ? reused.occurrenceIndex : idx,
        title: nextTitle,
        eventType: eventTypeResult.value,
        ...(nextNotes ? { notes: nextNotes } : {}),
        timeZone: AGENDA_TIME_ZONE,
        localDate: dateStr,
        startMinute: occStartMinute,
        durationMinutes: occDurationMinutes,
        startAtMs,
        endAtMs,
        status: reused ? reused.status : 'planned',
        ...(linkedMaterialResult.value !== undefined
          ? { linkedMaterial: linkedMaterialResult.value }
          : existingEvent.linkedMaterial !== undefined
            ? { linkedMaterial: existingEvent.linkedMaterial }
            : {}),
        reminderLeadMinutes: hasExplicitReminderUpdate
          ? reminderResult.value
          : (reused ? reused.reminderLeadMinutes : existingEvent.reminderLeadMinutes),
        canceled: false,
        createdAtMs: reused ? reused.createdAtMs : options.nowMs,
        updatedAtMs: options.nowMs,
      });
    }
    if (proposedOccurrences.length === 0) {
      return fail(400, 'NO_UPCOMING_OCCURRENCES', 'Updated recurrence produces no upcoming occurrences.');
    }
    if (preservedEventOccurrences.length + proposedOccurrences.length > MAX_RECURRENCE_OCCURRENCES) {
      return fail(
        400,
        'RECURRENCE_LIMIT_EXCEEDED',
        `Total occurrences in series (${preservedEventOccurrences.length + proposedOccurrences.length}) cannot exceed ${MAX_RECURRENCE_OCCURRENCES}.`,
      );
    }
  } else {
    // Update affected upcoming occurrences in-place preserving their dates, occurrenceIds, custom times/durations, and per-occurrence reminder choices
    proposedOccurrences = [];
    for (const occ of affected) {
      const occStartMinute = hasExplicitStartMinute ? nextStartMinuteResult.value : occ.startMinute;
      const occDurationMinutes = hasExplicitDuration ? nextDurationResult.value : occ.durationMinutes;
      const startAtMs = localDateTimeToUtcMs(occ.localDate, occStartMinute);
      if (startAtMs <= options.nowMs) {
        return fail(409, 'PAST_OCCURRENCE_IMMUTABLE', 'Cannot move an upcoming occurrence into the past.');
      }
      const endAtMs = startAtMs + occDurationMinutes * 60_000;
      proposedOccurrences.push({
        ...occ,
        title: nextTitle,
        eventType: eventTypeResult.value,
        ...(input.notes !== undefined
          ? (nextNotes ? { notes: nextNotes } : { notes: undefined })
          : {}),
        startMinute: occStartMinute,
        durationMinutes: occDurationMinutes,
        startAtMs,
        endAtMs,
        ...(linkedMaterialResult.value !== undefined ? { linkedMaterial: linkedMaterialResult.value } : {}),
        reminderLeadMinutes: hasExplicitReminderUpdate ? reminderResult.value : occ.reminderLeadMinutes,
        updatedAtMs: options.nowMs,
      });
    }
  }

  // Check overlap against ALL untouched active occurrences (other events + untouched occurrences of this event)
  const untouchedActive = Object.values(state.occurrences).filter(
    (occ) => !occ.canceled && !affectedIds.has(occ.occurrenceId),
  );
  const conflict = findOverlapConflict(proposedOccurrences, untouchedActive);
  if (conflict) {
    return fail(
      409,
      'OVERLAP_CONFLICT',
      conflict.isDuplicate
        ? `Duplicate event slot conflicts with "${conflict.conflictingTitle}".`
        : `Event overlaps with "${conflict.conflictingTitle}".`,
      conflict,
    );
  }

  // Commit atomically into nextState
  const nextOccurrences: Record<string, PersonalAgendaOccurrence> = { ...state.occurrences };
  for (const id of affectedIds) {
    delete nextOccurrences[id];
  }
  for (const occ of proposedOccurrences) {
    // Clean undefined notes property for tidy serialization
    if (occ.notes === undefined) {
      const cleaned = { ...occ };
      delete cleaned.notes;
      nextOccurrences[occ.occurrenceId] = cleaned;
    } else {
      nextOccurrences[occ.occurrenceId] = occ;
    }
  }

  const nextEvent: PersonalAgendaEvent = scope === 'this_occurrence' && isRecurring
    ? { ...existingEvent, updatedAtMs: options.nowMs }
    : {
        ...existingEvent,
        title: nextTitle,
        eventType: eventTypeResult.value,
        ...(nextNotes ? { notes: nextNotes } : {}),
        ...(scope === 'this_occurrence' && input.localDate !== undefined
          ? { localDate: String(input.localDate).trim() }
          : {}),
        startMinute: nextStartMinuteResult.value,
        durationMinutes: nextDurationResult.value,
        recurrence: nextEventRecurrence,
        ...(linkedMaterialResult.value !== undefined ? { linkedMaterial: linkedMaterialResult.value } : {}),
        reminderLeadMinutes: hasExplicitReminderUpdate ? reminderResult.value : existingEvent.reminderLeadMinutes,
        updatedAtMs: options.nowMs,
      };
  if (nextNotes === undefined) {
    delete nextEvent.notes;
  }

  const nextState: StudentAgendaState = {
    ...state,
    version: state.version + 1,
    events: { ...state.events, [eventId]: nextEvent },
    occurrences: nextOccurrences,
    updatedAtMs: options.nowMs,
  };

  const allEventOccurrences = Object.values(nextOccurrences)
    .filter((o) => o.eventId === eventId && !o.canceled)
    .sort((a, b) => a.startAtMs - b.startAtMs);

  return {
    ok: true,
    nextState,
    event: nextEvent,
    occurrences: allEventOccurrences,
    unaffectedPastCount,
  };
}

export function deletePersonalEvent(
  state: StudentAgendaState,
  eventId: string,
  input: DeleteEventInput,
  options: { nowMs: number },
): EngineResult<{
  nextState: StudentAgendaState;
  deletedOccurrenceIds: string[];
  preservedPastCount: number;
  eventDeleted: boolean;
}> {
  const existingEvent = state.events[eventId];
  if (!existingEvent || existingEvent.canceled) {
    return fail(404, 'EVENT_NOT_FOUND', 'Agenda event not found.');
  }

  const eventOccurrences = Object.values(state.occurrences)
    .filter((o) => o.eventId === eventId && !o.canceled)
    .sort((a, b) => a.startAtMs - b.startAtMs);

  if (eventOccurrences.length === 0) {
    return fail(404, 'EVENT_NOT_FOUND', 'No active occurrences found for this event.');
  }

  const isRecurring = existingEvent.recurrence.frequency !== 'none';
  const hasHistoricalOccurrences = eventOccurrences.some((o) => o.startAtMs <= options.nowMs);
  const rawScope = input.scope ?? (isRecurring || eventOccurrences.length > 1 ? undefined : 'this_occurrence');
  if (typeof rawScope !== 'string' || !(AGENDA_EDIT_SCOPES as readonly string[]).includes(rawScope)) {
    return fail(
      400,
      'INVALID_SCOPE',
      `scope is required for series deletes and must be one of ${AGENDA_EDIT_SCOPES.join(', ')}.`,
    );
  }
  const scope = rawScope as AgendaEditScope;

  let toDelete: PersonalAgendaOccurrence[] = [];
  if (scope === 'this_occurrence') {
    const anchor = resolveTargetAnchorOccurrence(eventOccurrences, input.occurrenceId, input.occurrenceDate);
    if (!anchor) {
      return fail(400, 'OCCURRENCE_REQUIRED', 'occurrenceId or occurrenceDate is required for this_occurrence.');
    }
    if ((isRecurring || hasHistoricalOccurrences) && anchor.startAtMs <= options.nowMs) {
      return fail(409, 'PAST_OCCURRENCE_IMMUTABLE', 'Past or in-progress occurrences cannot be deleted.');
    }
    toDelete = [anchor];
  } else if (scope === 'this_and_future') {
    const anchor = resolveTargetAnchorOccurrence(eventOccurrences, input.occurrenceId, input.occurrenceDate);
    if (!anchor) {
      return fail(400, 'OCCURRENCE_REQUIRED', 'occurrenceId or occurrenceDate is required for this_and_future.');
    }
    toDelete = eventOccurrences.filter((o) => o.startAtMs >= anchor.startAtMs && o.startAtMs > options.nowMs);
    if (toDelete.length === 0) {
      return fail(409, 'NO_UPCOMING_OCCURRENCES', 'No upcoming occurrences are eligible for deletion.');
    }
  } else {
    toDelete = eventOccurrences.filter((o) => o.startAtMs > options.nowMs);
    if (toDelete.length === 0) {
      return fail(409, 'NO_UPCOMING_OCCURRENCES', 'No upcoming occurrences are eligible for deletion.');
    }
  }

  const deleteIds = new Set(toDelete.map((o) => o.occurrenceId));
  const preservedPastCount = eventOccurrences.filter(
    (o) => !deleteIds.has(o.occurrenceId) && o.startAtMs <= options.nowMs,
  ).length;
  const remainingActiveCount = eventOccurrences.length - toDelete.length;

  const nextOccurrences: Record<string, PersonalAgendaOccurrence> = { ...state.occurrences };
  for (const occ of toDelete) {
    nextOccurrences[occ.occurrenceId] = {
      ...occ,
      canceled: true,
      updatedAtMs: options.nowMs,
    };
  }

  const eventDeleted = remainingActiveCount === 0;
  const nextEvents: Record<string, PersonalAgendaEvent> = {
    ...state.events,
    [eventId]: {
      ...existingEvent,
      canceled: eventDeleted,
      updatedAtMs: options.nowMs,
    },
  };

  const nextState: StudentAgendaState = {
    ...state,
    version: state.version + 1,
    events: nextEvents,
    occurrences: nextOccurrences,
    updatedAtMs: options.nowMs,
  };

  return {
    ok: true,
    nextState,
    deletedOccurrenceIds: [...deleteIds],
    preservedPastCount,
    eventDeleted,
  };
}

export function updateOccurrencePlanningStatus(
  state: StudentAgendaState,
  occurrenceId: string,
  rawStatus: unknown,
  options: { nowMs: number },
): EngineResult<{
  nextState: StudentAgendaState;
  occurrence: PersonalAgendaOccurrence;
}> {
  if (typeof rawStatus !== 'string' || !(OCCURRENCE_STATUSES as readonly string[]).includes(rawStatus)) {
    return fail(400, 'INVALID_STATUS', `status must be one of ${OCCURRENCE_STATUSES.join(', ')}.`);
  }
  const existing = state.occurrences[occurrenceId];
  if (!existing || existing.canceled) {
    return fail(404, 'OCCURRENCE_NOT_FOUND', 'Agenda occurrence not found.');
  }

  const updated: PersonalAgendaOccurrence = {
    ...existing,
    status: rawStatus as OccurrenceStatus,
    updatedAtMs: options.nowMs,
  };

  const nextState: StudentAgendaState = {
    ...state,
    version: state.version + 1,
    occurrences: {
      ...state.occurrences,
      [occurrenceId]: updated,
    },
    updatedAtMs: options.nowMs,
  };

  return { ok: true, nextState, occurrence: updated };
}

export function upsertObligationReminder(
  state: StudentAgendaState,
  homeworkId: string,
  input: UpsertObligationReminderInput,
  options: { nowMs: number },
): EngineResult<{
  nextState: StudentAgendaState;
  obligationReminder: AcademicObligationReminder;
}> {
  if (!SAFE_ID_PATTERN.test(homeworkId)) {
    return fail(400, 'INVALID_HOMEWORK_ID', 'Invalid homeworkId.');
  }
  if (typeof input.enabled !== 'boolean') {
    return fail(400, 'INVALID_ENABLED', 'enabled must be a boolean.');
  }

  const existing = state.obligationReminders[homeworkId];

  if (!input.enabled) {
    const disabled: AcademicObligationReminder = existing
      ? {
          ...existing,
          enabled: false,
          status: 'disabled',
          updatedAtMs: options.nowMs,
        }
      : {
          homeworkId,
          enabled: false,
          leadMinutes: 60,
          dueAtMs: typeof input.dueAtMs === 'number' && Number.isSafeInteger(input.dueAtMs) ? input.dueAtMs : 0,
          title: sanitizeDisplayText(input.title, LABEL_MAX_BYTES) || 'Homework',
          scheduledFireAtMs: 0,
          operationKey: '',
          status: 'disabled',
          updatedAtMs: options.nowMs,
        };

    const nextState: StudentAgendaState = {
      ...state,
      version: state.version + 1,
      obligationReminders: {
        ...state.obligationReminders,
        [homeworkId]: disabled,
      },
      updatedAtMs: options.nowMs,
    };
    return { ok: true, nextState, obligationReminder: disabled };
  }

  if (!isAllowedReminderLeadMinutes(input.leadMinutes)) {
    return fail(
      400,
      'INVALID_REMINDER_LEAD_MINUTES',
      `leadMinutes must be one of ${ALLOWED_REMINDER_LEAD_MINUTES.join(', ')}.`,
    );
  }
  if (typeof input.dueAtMs !== 'number' || !Number.isSafeInteger(input.dueAtMs) || input.dueAtMs <= 0) {
    return fail(400, 'INVALID_DUE_AT', 'dueAtMs must be a positive integer epoch timestamp.');
  }
  const title = sanitizeDisplayText(input.title, LABEL_MAX_BYTES) || existing?.title || 'Homework';
  const scheduledFireAtMs = input.dueAtMs - input.leadMinutes * 60_000;
  const operationKey = buildStudyReminderOperationKey({
    studentId: state.studentId,
    targetKind: 'academic_obligation',
    targetId: homeworkId,
    occurrenceKey: `due_${input.dueAtMs}`,
    leadMinutes: input.leadMinutes,
    scheduledFireAtMs,
  });

  const alreadySent = state.reminderLedger[operationKey]?.status === 'sent';
  const updated: AcademicObligationReminder = {
    homeworkId,
    enabled: true,
    leadMinutes: input.leadMinutes,
    dueAtMs: input.dueAtMs,
    title,
    scheduledFireAtMs,
    operationKey,
    status: alreadySent ? 'sent' : 'scheduled',
    updatedAtMs: options.nowMs,
    ...(alreadySent && state.reminderLedger[operationKey]?.processedAtMs
      ? { deliveredAtMs: state.reminderLedger[operationKey].processedAtMs }
      : {}),
  };

  const nextState: StudentAgendaState = {
    ...state,
    version: state.version + 1,
    obligationReminders: {
      ...state.obligationReminders,
      [homeworkId]: updated,
    },
    updatedAtMs: options.nowMs,
  };

  return { ok: true, nextState, obligationReminder: updated };
}

export function updateReminderPreferences(
  state: StudentAgendaState,
  input: UpdatePreferencesInput,
  options: { nowMs: number },
): EngineResult<{
  nextState: StudentAgendaState;
  reminderPreferences: ReminderPreferences;
}> {
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
    return fail(400, 'INVALID_ENABLED', 'enabled must be a boolean.');
  }

  const eventLead = parseReminderLeadMinutes(
    input.personalEventLeadMinutes,
    state.reminderPreferences.personalEventLeadMinutes,
  );
  if (!eventLead.ok) return eventLead;

  const obligationLead = parseReminderLeadMinutes(
    input.academicObligationLeadMinutes,
    state.reminderPreferences.academicObligationLeadMinutes,
  );
  if (!obligationLead.ok) return obligationLead;

  const reminderPreferences: ReminderPreferences = {
    enabled: input.enabled ?? state.reminderPreferences.enabled,
    personalEventLeadMinutes: eventLead.value,
    academicObligationLeadMinutes: obligationLead.value,
    updatedAtMs: options.nowMs,
  };

  const nextState: StudentAgendaState = {
    ...state,
    version: state.version + 1,
    reminderPreferences,
    updatedAtMs: options.nowMs,
  };

  return { ok: true, nextState, reminderPreferences };
}
