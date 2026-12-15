import {
    SCHEDULE_TIME_ZONE,
    addVietnamDays,
    expandScheduleDates,
    type CreateTeacherScheduleEventInput,
    type ScheduleEditScope,
    type ScheduleRecurrence,
    type ScheduleTarget,
    type TeacherScheduleEvent,
    type TeacherScheduleOccurrence,
    type TeacherSchedulePayload,
} from '../../services/teacherSchedule.service';
import type { HomeworkAssignment } from '../../types/homework.types';

export type TeacherSchedulePayloadWithTargets = TeacherSchedulePayload & {
    readonly targets?: readonly ScheduleTarget[];
};

export type CreateTeacherScheduleEventRequest = CreateTeacherScheduleEventInput & {
    readonly override?: boolean;
};

export interface ScheduleWriteResponse {
    readonly event: TeacherScheduleEvent;
    readonly warnings?: readonly string[];
    readonly notificationFailed?: boolean;
}

export interface MonthCalendarCell {
    readonly dayKey: string;
    readonly dayNumber: number;
    readonly isCurrentMonth: boolean;
    readonly isToday: boolean;
}

export interface HomeScheduleDeadline {
    readonly homeworkId: string;
    readonly title: string;
    readonly dueDateMs: number;
    readonly localDate: string;
    readonly dueTimeLabel: string;
    readonly targetLabel: string;
    readonly isOverdue: boolean;
}

export interface ScheduleErrorInfo {
    readonly code?: string;
    readonly message: string;
    readonly isSharedConflict: boolean;
}

export interface ScopedOccurrencesResult {
    readonly affected: readonly TeacherScheduleOccurrence[];
    readonly frozenPastCount: number;
}

export const WEEKDAY_OPTIONS: readonly { readonly value: number; readonly short: string; readonly label: string }[] = [
    { value: 1, short: 'Mon', label: 'Monday' },
    { value: 2, short: 'Tue', label: 'Tuesday' },
    { value: 3, short: 'Wed', label: 'Wednesday' },
    { value: 4, short: 'Thu', label: 'Thursday' },
    { value: 5, short: 'Fri', label: 'Friday' },
    { value: 6, short: 'Sat', label: 'Saturday' },
    { value: 0, short: 'Sun', label: 'Sunday' },
];

export const DURATION_OPTIONS: readonly { readonly value: number; readonly label: string }[] = [
    { value: 30, label: '30 minutes' },
    { value: 45, label: '45 minutes' },
    { value: 60, label: '1 hour' },
    { value: 90, label: '1.5 hours' },
    { value: 120, label: '2 hours' },
    { value: 180, label: '3 hours' },
];

export const SCHEDULE_SCOPE_META: Record<
    ScheduleEditScope,
    { readonly label: string; readonly description: string }
> = {
    this_occurrence: {
        label: 'This occurrence only',
        description: 'Only this single occurrence date',
    },
    this_and_future: {
        label: 'This and future upcoming',
        description: 'This occurrence and later upcoming dates in the series',
    },
    all_upcoming: {
        label: 'All upcoming occurrences',
        description: 'Every upcoming date in the series',
    },
};

const vnDayKeyFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: SCHEDULE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
});

const vnHourFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: SCHEDULE_TIME_ZONE,
    hour: '2-digit',
    hour12: false,
});

const vnTimeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: SCHEDULE_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
});

export function isValidLocalDate(localDate: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(localDate)) return false;
    const [year, month, day] = localDate.split('-').map(Number);
    const probe = new Date(Date.UTC(year, month - 1, day, 5, 0, 0));
    return (
        probe.getUTCFullYear() === year &&
        probe.getUTCMonth() === month - 1 &&
        probe.getUTCDate() === day
    );
}

/** Parse YYYY-MM-DD as 12:00 Vietnam time (05:00 UTC) so date formatting never drifts across timezones. */
export function localDateToUtcNoon(localDate: string): Date {
    const [yearRaw, monthRaw, dayRaw] = localDate.split('-');
    const year = Number(yearRaw) || 2026;
    const month = (Number(monthRaw) || 1) - 1;
    const day = Number(dayRaw) || 1;
    return new Date(Date.UTC(year, month, day, 5, 0, 0));
}

export function toVietnamDayKey(timestampMs: number): string {
    const parts = vnDayKeyFormatter.formatToParts(new Date(timestampMs));
    const year = parts.find((part) => part.type === 'year')?.value ?? '2026';
    const month = parts.find((part) => part.type === 'month')?.value ?? '01';
    const day = parts.find((part) => part.type === 'day')?.value ?? '01';
    return `${year}-${month}-${day}`;
}

export function getTodayVietnamKey(nowMs = Date.now()): string {
    return toVietnamDayKey(nowMs);
}

export function getVietnamHour(nowMs = Date.now()): number {
    const hourRaw = vnHourFormatter.format(new Date(nowMs));
    const parsed = Number.parseInt(hourRaw, 10);
    return Number.isFinite(parsed) ? parsed % 24 : 9;
}

export function formatVietnamTimeFromMs(timestampMs: number): string {
    return vnTimeFormatter.format(new Date(timestampMs));
}

export function getVietnamWeekday(localDate: string): number {
    return localDateToUtcNoon(localDate).getUTCDay();
}

export function getMondayOfVietnamWeek(localDate: string): string {
    const dow = getVietnamWeekday(localDate);
    const diffToMonday = dow === 0 ? -6 : 1 - dow;
    return addVietnamDays(localDate, diffToMonday);
}

export function getVietnamWeekDays(weekStartMonday: string): string[] {
    return Array.from({ length: 7 }, (_, index) => addVietnamDays(weekStartMonday, index));
}

export function getFirstOfVietnamMonth(localDate: string): string {
    const [year, month] = localDate.split('-');
    return `${year}-${month}-01`;
}

export function shiftVietnamMonth(monthAnchor: string, deltaMonths: number): string {
    const [yearRaw, monthRaw] = monthAnchor.split('-');
    const year = Number(yearRaw) || 2026;
    const month = (Number(monthRaw) || 1) - 1;
    const shifted = new Date(Date.UTC(year, month + deltaMonths, 1, 5, 0, 0));
    return toVietnamDayKey(shifted.getTime());
}

export function buildVietnamMonthGrid(monthAnchor: string, todayKey: string): MonthCalendarCell[] {
    const firstKey = getFirstOfVietnamMonth(monthAnchor);
    const [yearRaw, monthRaw] = firstKey.split('-');
    const year = Number(yearRaw) || 2026;
    const monthIndex = (Number(monthRaw) || 1) - 1;
    const gridStart = getMondayOfVietnamWeek(firstKey);
    const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0, 5, 0, 0)).getUTCDate();
    const firstDow = getVietnamWeekday(firstKey);
    const leadingDays = firstDow === 0 ? 6 : firstDow - 1;
    const totalCells = leadingDays + daysInMonth > 35 ? 42 : 35;
    const activeMonthPrefix = firstKey.slice(0, 7);

    return Array.from({ length: totalCells }, (_, offset) => {
        const dayKey = addVietnamDays(gridStart, offset);
        const dayNumber = Number.parseInt(dayKey.slice(8, 10), 10);
        return {
            dayKey,
            dayNumber,
            isCurrentMonth: dayKey.slice(0, 7) === activeMonthPrefix,
            isToday: dayKey === todayKey,
        };
    });
}

export function formatVietnamDate(localDate: string, options: Intl.DateTimeFormatOptions): string {
    return new Intl.DateTimeFormat('en-US', {
        ...options,
        timeZone: SCHEDULE_TIME_ZONE,
    }).format(localDateToUtcNoon(localDate));
}

export function formatWeekRangeHeading(weekStartMonday: string): string {
    const weekEndSunday = addVietnamDays(weekStartMonday, 6);
    const sameYear = weekStartMonday.slice(0, 4) === weekEndSunday.slice(0, 4);
    const startLabel = formatVietnamDate(
        weekStartMonday,
        sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' },
    );
    const endLabel = formatVietnamDate(weekEndSunday, { month: 'short', day: 'numeric', year: 'numeric' });
    return `${startLabel} – ${endLabel}`;
}

export function formatMonthHeading(monthAnchor: string): string {
    return formatVietnamDate(getFirstOfVietnamMonth(monthAnchor), { month: 'long', year: 'numeric' });
}

export function formatMinute(minute: number): string {
    const safe = ((Math.round(minute) % 1440) + 1440) % 1440;
    const hours = Math.floor(safe / 60);
    const mins = safe % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export function formatTimeRange(startMinute: number, durationMinutes: number): string {
    return `${formatMinute(startMinute)} – ${formatMinute(startMinute + durationMinutes)}`;
}

export function parseTimeInputToMinute(value: string): number | null {
    const match = /^(\d{2}):(\d{2})$/u.exec(value.trim());
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    return hours * 60 + minutes;
}

export function getTargetKey(target: ScheduleTarget): string {
    return target.kind === 'private' ? 'private' : `${target.kind}:${target.id}`;
}

export function getTargetKindLabel(kind: ScheduleTarget['kind']): string {
    switch (kind) {
        case 'private':
            return 'Personal';
        case 'class':
            return 'Class';
        case 'saved_group':
            return 'Saved group';
        case 'student':
            return 'Student';
    }
}

function isLikelyOpaqueId(value: string): boolean {
    const trimmed = value.trim();
    return trimmed.length >= 20 && /^[A-Za-z0-9_-]+$/u.test(trimmed);
}

export function getTargetLabel(target: ScheduleTarget): string {
    if (target.kind === 'private') return 'Private';
    const label = target.label?.trim();
    if (label && label !== target.id && !isLikelyOpaqueId(label)) {
        return label;
    }
    return getTargetKindLabel(target.kind);
}

export function isAssignedTarget(target: ScheduleTarget): boolean {
    return target.kind !== 'private';
}

export function normalizeScheduleTargets(targets?: readonly ScheduleTarget[]): ScheduleTarget[] {
    const result: ScheduleTarget[] = [{ kind: 'private' }];
    const seen = new Set<string>(['private']);

    for (const target of targets ?? []) {
        if (!target || typeof target !== 'object') continue;
        if (target.kind === 'private') continue;
        if (
            (target.kind !== 'class' && target.kind !== 'saved_group' && target.kind !== 'student') ||
            typeof target.id !== 'string' ||
            target.id.trim().length === 0
        ) {
            continue;
        }
        const key = getTargetKey(target);
        if (seen.has(key)) continue;
        seen.add(key);
        result.push({
            kind: target.kind,
            id: target.id.trim(),
            label: target.label?.trim() || getTargetKindLabel(target.kind),
        });
    }

    return result;
}

export function formatRecurrenceSummary(recurrence: ScheduleRecurrence): string {
    if (!recurrence || recurrence.frequency === 'none') {
        return 'Does not repeat';
    }

    let base: string;
    if (recurrence.frequency === 'daily') {
        base = 'Daily';
    } else if (recurrence.frequency === 'weekly') {
        base = 'Weekly';
    } else {
        const selected = recurrence.weekdays?.length ? recurrence.weekdays : [1, 2, 3, 4, 5];
        const ordered = WEEKDAY_OPTIONS.filter((day) => selected.includes(day.value)).map((day) => day.short);
        base = ordered.length === 5 && !selected.includes(0) && !selected.includes(6)
            ? 'Weekdays (Mon–Fri)'
            : ordered.length > 0
                ? ordered.join(', ')
                : 'Selected weekdays';
    }

    if (recurrence.endDate && isValidLocalDate(recurrence.endDate)) {
        return `${base} · until ${formatVietnamDate(recurrence.endDate, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    }
    if (typeof recurrence.maxOccurrences === 'number' && recurrence.maxOccurrences > 0) {
        return `${base} · ${recurrence.maxOccurrences} ${recurrence.maxOccurrences === 1 ? 'occurrence' : 'occurrences'}`;
    }
    return base;
}

export function isOccurrencePast(occurrence: TeacherScheduleOccurrence, nowMs = Date.now()): boolean {
    return Boolean(occurrence.isPast || occurrence.startAtMs < nowMs);
}

export function getScopedAffectedOccurrences(
    allEventOccurrences: readonly TeacherScheduleOccurrence[],
    selectedOccurrence: TeacherScheduleOccurrence,
    scope: ScheduleEditScope,
    nowMs = Date.now(),
): ScopedOccurrencesResult {
    const sameEvent = allEventOccurrences
        .filter((occ) => occ.eventId === selectedOccurrence.eventId)
        .sort((a, b) => a.startAtMs - b.startAtMs);

    const frozenPastCount = sameEvent.filter((occ) => isOccurrencePast(occ, nowMs)).length;
    const upcoming = sameEvent.filter((occ) => !isOccurrencePast(occ, nowMs));

    if (isOccurrencePast(selectedOccurrence, nowMs)) {
        return { affected: [], frozenPastCount };
    }

    if (scope === 'this_occurrence') {
        const matched = upcoming.find((occ) => occ.occurrenceId === selectedOccurrence.occurrenceId);
        return {
            affected: matched ? [matched] : [selectedOccurrence],
            frozenPastCount,
        };
    }

    if (scope === 'this_and_future') {
        return {
            affected: upcoming.filter((occ) => occ.localDate >= selectedOccurrence.localDate),
            frozenPastCount,
        };
    }

    return {
        affected: upcoming,
        frozenPastCount,
    };
}

export function previewFiniteRecurrenceDates(
    localDate: string,
    recurrence: ScheduleRecurrence,
    nowMs = Date.now(),
): string[] {
    if (!isValidLocalDate(localDate)) return [];
    if (recurrence.frequency !== 'none') {
        const hasEndDate = Boolean(recurrence.endDate && isValidLocalDate(recurrence.endDate));
        const hasCount = typeof recurrence.maxOccurrences === 'number' && Number.isInteger(recurrence.maxOccurrences) && recurrence.maxOccurrences >= 1;
        if (!hasEndDate && !hasCount) return [];
        if (recurrence.frequency === 'weekdays' && (!recurrence.weekdays || recurrence.weekdays.length === 0)) {
            return [];
        }
    }
    return expandScheduleDates({ localDate, recurrence }, nowMs);
}

export function extractScheduleError(error: unknown): ScheduleErrorInfo {
    const obj = error && typeof error === 'object' ? (error as Record<string, unknown>) : null;
    const cause = obj?.cause && typeof obj.cause === 'object' ? (obj.cause as Record<string, unknown>) : null;
    const rawCode = typeof obj?.code === 'string'
        ? obj.code
        : typeof cause?.code === 'string'
            ? cause.code
            : undefined;
    const rawMessage = error instanceof Error && error.message.trim()
        ? error.message.trim()
        : typeof obj?.message === 'string' && obj.message.trim()
            ? obj.message.trim()
            : 'Could not save the scheduled event.';

    return {
        code: rawCode,
        message: rawMessage,
        isSharedConflict: rawCode === 'SHARED_CONFLICT',
    };
}

function getHomeworkTargetLabel(homework: HomeworkAssignment): string {
    const target = homework.target;
    if (!target) return 'Homework';
    if (target.type === 'class') return target.className?.trim() || 'Class';
    if (target.type === 'group') return target.groupName?.trim() || 'Saved group';
    if (target.type === 'course') return target.courseName?.trim() || 'Course';
    const names = (target.studentNames ?? []).filter((name) => Boolean(name && !isLikelyOpaqueId(name)));
    const count = target.studentIds?.length ?? 0;
    if (names.length === 1) return names[0];
    if (names.length > 1) return `${names[0]} +${Math.max(1, count - 1)}`;
    return count > 0 ? `${count} ${count === 1 ? 'student' : 'students'}` : 'Students';
}

export function extractHomeScheduleDeadlines(
    homeworkRows: readonly HomeworkAssignment[],
    nowMs = Date.now(),
): HomeScheduleDeadline[] {
    return homeworkRows
        .filter(
            (row) =>
                !row.archived &&
                row.status !== 'draft' &&
                row.status !== 'closed' &&
                Number.isFinite(row.scheduling?.dueDate),
        )
        .map((row) => ({
            homeworkId: row.id,
            title: row.title?.trim() || row.materialTitle?.trim() || 'Homework assignment',
            dueDateMs: row.scheduling.dueDate,
            localDate: toVietnamDayKey(row.scheduling.dueDate),
            dueTimeLabel: formatVietnamTimeFromMs(row.scheduling.dueDate),
            targetLabel: getHomeworkTargetLabel(row),
            isOverdue: row.status === 'past_due' || row.scheduling.dueDate < nowMs,
        }))
        .sort((a, b) => a.dueDateMs - b.dueDateMs);
}
