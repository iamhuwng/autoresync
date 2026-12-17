import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
    IconAlertCircle,
    IconAlertTriangle,
    IconArrowRight,
    IconCalendar,
    IconCalendarEvent,
    IconCalendarOff,
    IconCalendarPlus,
    IconCalendarTime,
    IconCheck,
    IconChevronDown,
    IconChevronLeft,
    IconChevronRight,
    IconChevronUp,
    IconClock,
    IconDownload,
    IconNote,
    IconPlus,
    IconRefresh,
    IconRotate2,
    IconRotateClockwise2,
    IconTrash,
    IconUserPlus,
} from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../../components/assignment/NativeDialog';
import { TeacherStateBlock, toast } from '../../components/teacher-ui';
import { isTeacherScheduleWorkerConfigured } from '../../services/teacherSchedule.service';
import {
    createOperationId,
    getClassAttendance,
    getClassScheduleDetail,
    isClassScheduleWorkerError,
    runClassException,
    saveClassAttendance,
    updateClassSchedule,
    type ClassScheduleDetailResponse,
    type StudentConflictItem,
} from '../../services/classScheduleAttendance.service';
import {
    buildAttendanceCsv,
    computeAttendanceStats,
    resolveAttendanceRoster,
    type AttendanceRecordDraftInput,
} from '../../services/classAttendance.domain';
import {
    extractActiveSlotsFromClassEvents,
    planClassTimetableUpdate,
    type PairedMakeupInput,
} from '../../services/classSchedule.domain';
import {
    addVietnamDays,
    buildScheduleOccurrences,
    diffVietnamDays,
    vietnamDateKeyFromMs,
} from '../../services/teacherSchedule.domain';
import {
    buildVietnamMonthGrid,
    formatMonthHeading,
    formatTimeRange,
    formatVietnamDate,
    getFirstOfVietnamMonth,
    shiftVietnamMonth,
    type MonthCalendarCell,
} from '../../components/teacher-schedule/scheduleUtils';
import type {
    ClassScheduleSlot,
    ClassSession,
    ClassStatus,
    Weekday,
} from '../../types/class.types';
import type {
    AttendanceClassLedger,
    AttendanceLedgerSession,
    AttendanceStatus,
    LessonNote,
} from '../../types/classAttendance.types';
import {
    ClassScheduleSlotEditor,
    createDefaultScheduleSlot,
    createDefaultTermEditorState,
    formatVietnamDateKeyDisplay,
    minuteToTimeString,
    resolveTermPreview,
    timeStringToMinute,
    type ClassTermEditorState,
} from './ClassScheduleSlotEditor';
import {
    MiniCalendarContextMenu,
    useCalendarContextGestures,
    type MiniCalendarContextTarget,
} from './MiniCalendarContextMenu';
import { SessionLessonNoteToggle } from './SessionLessonNoteToggle';
import '../../components/teacher-ui/TeacherConfirmDialog.css';
import './ClassScheduleAttendanceTab.css';

export type ScheduleSubView = 'roll-call' | 'timetable' | 'attendance';

export interface SessionLessonNoteSlotContext {
    readonly classId: string;
    readonly occurrenceId: string;
    readonly isCanceled: boolean;
    readonly isArchived: boolean;
    readonly initialNote: LessonNote | null;
}

export interface ClassScheduleAttendanceTabProps {
    readonly classData: ClassSession;
    readonly effectiveStatus: ClassStatus;
    readonly view: ScheduleSubView;
    readonly selectedOccurrenceId: string | null;
    readonly onRequestViewChange: (nextView: ScheduleSubView) => void;
    readonly onRequestOccurrenceChange: (nextOccurrenceId: string | null) => void;
    readonly onDirtyChange: (isDirty: boolean) => void;
    readonly onClassUpdated?: () => void | Promise<void>;
    readonly onOpenExtendDialog?: () => void;
    readonly nowMs?: number;
    /** Incremented by parent when the user confirms discarding unsaved roll-call edits. */
    readonly resetDraftToken?: number;
    /** Clean integration slot beneath the session date/time header for Slice 6's SessionLessonNoteToggle. */
    readonly renderLessonNoteSlot?: (context: SessionLessonNoteSlotContext) => React.ReactNode;
}

type ExceptionDialogMode =
    | { readonly kind: 'closed' }
    | { readonly kind: 'day_off'; readonly session: AttendanceLedgerSession }
    | { readonly kind: 'restore_makeup_in_use'; readonly session: AttendanceLedgerSession; readonly message: string }
    | { readonly kind: 'reschedule'; readonly session: AttendanceLedgerSession }
    | {
        readonly kind: 'add_adhoc';
        readonly defaultKind: 'extra' | 'makeup';
        readonly linkedSession?: AttendanceLedgerSession | null;
        readonly prefillDate?: string;
    }
    | { readonly kind: 'cancel_adhoc'; readonly session: AttendanceLedgerSession };

const STATUS_META: ReadonlyArray<{
    readonly value: AttendanceStatus;
    readonly label: string;
    readonly short: string;
}> = [
    { value: 'present', label: 'Present', short: 'P' },
    { value: 'late', label: 'Late', short: 'L' },
    { value: 'absent', label: 'Absent', short: 'A' },
    { value: 'excused', label: 'Excused', short: 'E' },
];

const DURATION_CHOICES = [30, 45, 60, 75, 90, 105, 120, 150, 180] as const;

const CALENDAR_WEEKDAY_HEADERS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

const WEEKLY_GRID_DAYS: ReadonlyArray<{
    readonly day: Weekday;
    readonly short: string;
    readonly full: string;
}> = [
    { day: 1, short: 'Mon', full: 'Monday' },
    { day: 2, short: 'Tue', full: 'Tuesday' },
    { day: 3, short: 'Wed', full: 'Wednesday' },
    { day: 4, short: 'Thu', full: 'Thursday' },
    { day: 5, short: 'Fri', full: 'Friday' },
    { day: 6, short: 'Sat', full: 'Saturday' },
    { day: 0, short: 'Sun', full: 'Sunday' },
];

type CalendarDotTone = 'taken' | 'open' | 'extra' | 'upcoming' | 'off';

interface CalendarGridCell {
    readonly key: string;
    readonly dateKey: string | null;
    readonly dayNumber: number | null;
}

function shiftMonthKey(monthKey: string, deltaMonths: number): string {
    const [yearStr, monthStr] = monthKey.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    if (!Number.isInteger(year) || !Number.isInteger(month)) return monthKey;
    const date = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
    const nextYear = date.getUTCFullYear();
    const nextMonth = String(date.getUTCMonth() + 1).padStart(2, '0');
    return `${nextYear}-${nextMonth}`;
}

function formatMonthKeyHeading(monthKey: string): string {
    const [yearStr, monthStr] = monthKey.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    if (!Number.isInteger(year) || !Number.isInteger(month)) return monthKey;
    return new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC',
        month: 'long',
        year: 'numeric',
    }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function buildCalendarMonthCells(monthKey: string): CalendarGridCell[] {
    const [yearStr, monthStr] = monthKey.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    if (!Number.isInteger(year) || !Number.isInteger(month)) return [];
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const firstUtcDay = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const leadingEmpty = (firstUtcDay + 6) % 7;
    const cells: CalendarGridCell[] = [];
    for (let i = 0; i < leadingEmpty; i += 1) {
        cells.push({ key: `lead-${monthKey}-${i}`, dateKey: null, dayNumber: null });
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
        const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        cells.push({ key: dateKey, dateKey, dayNumber: d });
    }
    const remainder = cells.length % 7;
    if (remainder > 0) {
        for (let i = 0; i < 7 - remainder; i += 1) {
            cells.push({ key: `trail-${monthKey}-${i}`, dateKey: null, dayNumber: null });
        }
    }
    return cells;
}

function getCalendarSessionDotTone(
    session: AttendanceLedgerSession,
    nowMs: number,
): CalendarDotTone {
    if (session.canceled || session.exceptionKind === 'off') return 'off';
    if (session.occurrenceKind === 'extra' || session.occurrenceKind === 'makeup') return 'extra';
    if (session.rollCallTaken) return 'taken';
    if (session.isPast || session.startAtMs <= nowMs) return 'open';
    return 'upcoming';
}

function formatCompactSessionKind(session: AttendanceLedgerSession): string {
    if (session.canceled || session.exceptionKind === 'off') return 'Day off';
    if (session.occurrenceKind === 'extra') return 'Extra';
    if (session.occurrenceKind === 'makeup') return 'Make-up';
    return 'Regular';
}

function formatCompactSessionStatus(session: AttendanceLedgerSession): string {
    if (session.canceled || session.exceptionKind === 'off') return 'Off';
    const stats = computeAttendanceStats(session.records);
    const markedCount = stats.totalMarked;
    if (session.rollCallTaken) {
        return `${stats.attendedTotal}/${stats.countedTotal || markedCount}`;
    }
    if (markedCount > 0) {
        return `${markedCount} excused`;
    }
    return session.isPast ? 'Open' : 'Upcoming';
}

function normalizeWeekday(day: number): Weekday {
    return ((((Math.trunc(day) % 7) + 7) % 7) as Weekday);
}

function getVietnamWeekday(dateKey: string): Weekday {
    return normalizeWeekday(new Date(`${dateKey}T00:00:00Z`).getUTCDay());
}

function supportsCssAnchorPositioning(): boolean {
    return (
        typeof CSS !== 'undefined'
        && typeof CSS.supports === 'function'
        && CSS.supports('position-area', 'block-end')
    );
}

function formatCompactWeekRange(startKey: string, endKey: string): string {
    const startYear = startKey.slice(0, 4);
    const endYear = endKey.slice(0, 4);
    const startMonth = startKey.slice(5, 7);
    const endMonth = endKey.slice(5, 7);
    const startDay = Number.parseInt(startKey.slice(8, 10), 10);
    const endDay = Number.parseInt(endKey.slice(8, 10), 10);
    const endMonthShort = formatVietnamDate(endKey, { month: 'short' });
    if (startYear === endYear && startMonth === endMonth) {
        return `${startDay} – ${endDay} ${endMonthShort} ${endYear}`;
    }
    const startMonthShort = formatVietnamDate(startKey, { month: 'short' });
    if (startYear === endYear) {
        return `${startDay} ${startMonthShort} – ${endDay} ${endMonthShort} ${endYear}`;
    }
    return `${startDay} ${startMonthShort} ${startYear} – ${endDay} ${endMonthShort} ${endYear}`;
}

function formatShortDayMonth(dateKey: string, referenceYear: string): string {
    const day = Number.parseInt(dateKey.slice(8, 10), 10);
    const monthShort = formatVietnamDate(dateKey, { month: 'short' });
    const year = dateKey.slice(0, 4);
    return year === referenceYear ? `${day} ${monthShort}` : `${day} ${monthShort} ${year}`;
}

function shiftVietnamDateByMonthsClamped(dateKey: string, deltaMonths: number): string {
    const [yearRaw, monthRaw, dayRaw] = dateKey.split('-');
    const year = Number(yearRaw) || 2026;
    const monthIndex = (Number(monthRaw) || 1) - 1;
    const day = Number(dayRaw) || 1;
    const targetFirst = new Date(Date.UTC(year, monthIndex + deltaMonths, 1, 5, 0, 0));
    const targetYear = targetFirst.getUTCFullYear();
    const targetMonthIndex = targetFirst.getUTCMonth();
    const maxDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0, 5, 0, 0)).getUTCDate();
    const clampedDay = Math.min(day, maxDay);
    return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function pickDefaultSession(
    sessions: readonly AttendanceLedgerSession[],
    requestedId: string | null,
    nowMs: number,
): AttendanceLedgerSession | null {
    if (sessions.length === 0) return null;
    if (requestedId) {
        const matched = sessions.find((s) => s.occurrenceId === requestedId);
        if (matched) return matched;
    }
    const todayKey = vietnamDateKeyFromMs(nowMs);
    const todaySession = sessions.find((s) => s.localDate === todayKey && !s.canceled);
    if (todaySession) return todaySession;

    const startedSessions = sessions.filter((s) => !s.canceled && (s.isPast || s.startAtMs <= nowMs));
    if (startedSessions.length > 0) {
        return startedSessions[startedSessions.length - 1];
    }
    const upcomingNonCanceled = sessions.find((s) => !s.canceled);
    return upcomingNonCanceled ?? sessions[0];
}

function getSessionStatusPills(session: AttendanceLedgerSession): Array<{ readonly label: string; readonly tone: string }> {
    const pills: Array<{ readonly label: string; readonly tone: string }> = [];
    if (session.canceled || session.exceptionKind === 'off') {
        pills.push({ label: 'Day off', tone: 'is-off' });
        return pills;
    }
    if (session.occurrenceKind === 'extra') {
        pills.push({ label: 'Extra', tone: 'is-extra' });
    } else if (session.occurrenceKind === 'makeup') {
        pills.push({ label: 'Make-up', tone: 'is-makeup' });
    } else {
        pills.push({ label: 'Regular', tone: 'is-regular' });
    }
    if (session.exceptionKind === 'moved') {
        pills.push({ label: 'Moved', tone: 'is-moved' });
    }
    return pills;
}

function formatStatusBadgeText(status: AttendanceStatus | null | undefined, canceled: boolean): string {
    if (canceled) return 'Off';
    if (!status) return '—';
    switch (status) {
        case 'present':
            return 'Present';
        case 'late':
            return 'Late';
        case 'absent':
            return 'Absent';
        case 'excused':
            return 'Excused';
    }
}

function clampDateToTerm(dateKey: string, startDate: string, endDate: string): string {
    if (dateKey < startDate) return startDate;
    if (dateKey > endDate) return endDate;
    return dateKey;
}

function normalizeSlotsForCompare(slots: readonly ClassScheduleSlot[]): string {
    return JSON.stringify(
        slots.map((slot) => ({
            weekdays: [...new Set(slot.weekdays)].sort((a, b) => a - b),
            startMinute: slot.startMinute,
            durationMinutes: slot.durationMinutes,
            location: (slot.location ?? '').trim(),
            meetingUrl: (slot.meetingUrl ?? '').trim(),
        })),
    );
}

function buildInitialDraft(
    session: AttendanceLedgerSession | null,
): Record<string, AttendanceRecordDraftInput> {
    if (!session) return {};
    const draft: Record<string, AttendanceRecordDraftInput> = {};
    for (const [studentId, rec] of Object.entries(session.records ?? {})) {
        draft[studentId] = {
            status: rec.status,
            ...(rec.note ? { note: rec.note } : {}),
        };
    }
    return draft;
}

function areDraftsEqual(
    draft: Record<string, AttendanceRecordDraftInput>,
    includedLateJoiners: readonly string[],
    session: AttendanceLedgerSession | null,
): boolean {
    if (!session) return true;
    const baseRecords = session.records ?? {};
    const draftKeys = Object.keys(draft).sort();
    const baseKeys = Object.keys(baseRecords).sort();
    if (draftKeys.length !== baseKeys.length) return false;
    for (let i = 0; i < draftKeys.length; i += 1) {
        const key = draftKeys[i];
        if (key !== baseKeys[i]) return false;
        const d = draft[key];
        const b = baseRecords[key];
        if (d.status !== b.status) return false;
        if ((d.note?.trim() ?? '') !== (b.note?.trim() ?? '')) return false;
    }

    const baseLate = [...(session.includeLateJoinerIds ?? [])].sort();
    const nextLate = [...new Set(includedLateJoiners)].sort();
    if (baseLate.length !== nextLate.length) return false;
    for (let i = 0; i < baseLate.length; i += 1) {
        if (baseLate[i] !== nextLate[i]) return false;
    }
    return true;
}

function countDraftDiffs(
    draft: Record<string, AttendanceRecordDraftInput>,
    includedLateJoiners: readonly string[],
    session: AttendanceLedgerSession | null,
): number {
    if (!session) return 0;
    const baseRecords = session.records ?? {};
    const allKeys = new Set([...Object.keys(draft), ...Object.keys(baseRecords)]);
    let changes = 0;
    for (const key of allKeys) {
        const d = draft[key];
        const b = baseRecords[key];
        if (!d || !b || d.status !== b.status || (d.note?.trim() ?? '') !== (b.note?.trim() ?? '')) {
            changes += 1;
        }
    }
    const baseLate = new Set(session.includeLateJoinerIds ?? []);
    for (const id of includedLateJoiners) {
        if (!baseLate.has(id)) changes += 1;
    }
    return changes;
}

function downloadCsvFile(filename: string, csvText: string): void {
    const blob = new Blob([`\uFEFF${csvText}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

export const ClassScheduleAttendanceTab: React.FC<ClassScheduleAttendanceTabProps> = ({
    classData,
    effectiveStatus,
    view,
    selectedOccurrenceId,
    onRequestViewChange,
    onRequestOccurrenceChange,
    onDirtyChange,
    onClassUpdated,
    onOpenExtendDialog,
    nowMs: nowMsProp,
    resetDraftToken = 0,
    renderLessonNoteSlot,
}) => {
    const workerConfigured = isTeacherScheduleWorkerConfigured();
    const [mountNowMs] = useState(() => Date.now());
    const resolvedNowMs = nowMsProp ?? mountNowMs;
    const todayKey = vietnamDateKeyFromMs(resolvedNowMs);
    const idPrefix = useId();
    const cleanAnchorId = useMemo(() => idPrefix.replace(/[^a-zA-Z0-9_-]/g, ''), [idPrefix]);
    const weekPopoverAnchorName = `--csa-week-pop-${cleanAnchorId}`;
    const effectiveCalAnchorName = `--csa-eff-cal-${cleanAnchorId}`;
    const weekPopoverId = `${idPrefix}-week-session-popover`;
    const effectiveCalPopoverId = `${idPrefix}-effective-cal-popover`;

    const isArchivedOrDeleted = effectiveStatus === 'archived' || effectiveStatus === 'deleted';
    const isCompleted = effectiveStatus === 'completed';

    const reqSeqRef = useRef(0);
    const [loading, setLoading] = useState(workerConfigured);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [detail, setDetail] = useState<ClassScheduleDetailResponse | null>(null);
    const [ledger, setLedger] = useState<AttendanceClassLedger | null>(null);

    // Roll-call draft state
    const [draftRecords, setDraftRecords] = useState<Record<string, AttendanceRecordDraftInput>>({});
    const [includedLateJoinerIds, setIncludedLateJoinerIds] = useState<string[]>([]);
    const [openNoteIds, setOpenNoteIds] = useState<Record<string, boolean>>({});
    const [lateJoinersExpanded, setLateJoinersExpanded] = useState(false);
    const [savingRollCall, setSavingRollCall] = useState(false);
    const [rollCallError, setRollCallError] = useState<string | null>(null);
    const [rollCallStale, setRollCallStale] = useState(false);
    const rollCallOpIdRef = useRef<string>(createOperationId('att'));

    // Roll-call mini-calendar right-click / long-press context menu state
    const [calContextTarget, setCalContextTarget] = useState<MiniCalendarContextTarget | null>(null);

    // Timetable interactive weekly calendar & session quick-action popover state
    const [weekOffset, setWeekOffset] = useState(0);
    const [weekPopoverSession, setWeekPopoverSession] = useState<AttendanceLedgerSession | null>(null);
    const [weekPopoverFallbackPos, setWeekPopoverFallbackPos] = useState<{ top: number; left: number } | null>(null);
    const weekPopoverRef = useRef<HTMLDivElement | null>(null);
    const weekPopoverTriggerRef = useRef<HTMLButtonElement | null>(null);

    // Exception dialog state
    const [exceptionDialog, setExceptionDialog] = useState<ExceptionDialogMode>({ kind: 'closed' });
    const [exReason, setExReason] = useState('');
    const [exLocalDate, setExLocalDate] = useState(todayKey);
    const [exStartTime, setExStartTime] = useState('18:00');
    const [exDuration, setExDuration] = useState<number>(90);
    const [exTitle, setExTitle] = useState('');
    const [exNotifyStudents, setExNotifyStudents] = useState(true);
    const [exAddPairedMakeup, setExAddPairedMakeup] = useState(false);
    const [exMakeupDate, setExMakeupDate] = useState(todayKey);
    const [exMakeupStartTime, setExMakeupStartTime] = useState('18:00');
    const [exMakeupDuration, setExMakeupDuration] = useState<number>(90);
    const [exAdhocKind, setExAdhocKind] = useState<'extra' | 'makeup'>('extra');
    const [exBusy, setExBusy] = useState(false);
    const [exError, setExError] = useState<string | null>(null);
    const [exSharedConflict, setExSharedConflict] = useState<StudentConflictItem[] | null>(null);
    const exOpIdRef = useRef<string>(createOperationId('exc'));

    // Timetable editor state
    const [editSlots, setEditSlots] = useState<ClassScheduleSlot[]>(() => [createDefaultScheduleSlot(1)]);
    const [editTermState, setEditTermState] = useState<ClassTermEditorState>(() =>
        createDefaultTermEditorState(resolvedNowMs),
    );
    const [effectiveFrom, setEffectiveFrom] = useState<string>(todayKey);
    const [effectiveCalOpen, setEffectiveCalOpen] = useState(false);
    const [effectiveCalMonthAnchor, setEffectiveCalMonthAnchor] = useState<string>(() =>
        getFirstOfVietnamMonth(todayKey),
    );
    const [effectiveCalFocusedDay, setEffectiveCalFocusedDay] = useState<string>(todayKey);
    const [effectiveCalFallbackPos, setEffectiveCalFallbackPos] = useState<{ top: number; left: number } | null>(null);
    const effectiveCalTriggerRef = useRef<HTMLButtonElement | null>(null);
    const effectiveCalPopoverRef = useRef<HTMLDivElement | null>(null);
    const effectiveCalDayRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
    const shouldFocusEffectiveDayRef = useRef(false);
    const [timetableNotify, setTimetableNotify] = useState(true);
    const [savingTimetable, setSavingTimetable] = useState(false);
    const [timetableError, setTimetableError] = useState<string | null>(null);
    const [timetableStale, setTimetableStale] = useState(false);
    const [timetableSharedConflict, setTimetableSharedConflict] = useState<StudentConflictItem[] | null>(null);
    const [timetableMakeupInUse, setTimetableMakeupInUse] = useState(false);
    const timetableOpIdRef = useRef<string>(createOperationId('sched'));

    // Mobile ledger expanded student cards
    const [expandedStudentIds, setExpandedStudentIds] = useState<Record<string, boolean>>({});

    const hydrateTimetableDraft = useCallback(
        (nextDetail: ClassScheduleDetailResponse) => {
            const sourceSlots = nextDetail.slots.length > 0
                ? nextDetail.slots
                : nextDetail.events.length > 0
                    ? extractActiveSlotsFromClassEvents(nextDetail.events)
                    : [];
            const nextSlots = sourceSlots.length > 0
                ? sourceSlots.map((s) => ({ ...s, weekdays: [...s.weekdays] }))
                : [createDefaultScheduleSlot(1)];
            setEditSlots(nextSlots);

            if (nextDetail.term) {
                const clampedToday = clampDateToTerm(
                    todayKey,
                    nextDetail.term.startDate,
                    nextDetail.term.endDate,
                );
                setEffectiveFrom(clampedToday);
                setEditTermState({
                    startDate: nextDetail.term.startDate,
                    presetKind: 'custom',
                    sessionCount: nextDetail.term.plannedSessionCount || 24,
                    customEndDate: nextDetail.term.endDate,
                });
            } else {
                setEffectiveFrom(todayKey);
                setEditTermState(createDefaultTermEditorState(resolvedNowMs));
            }
            setEffectiveCalOpen(false);
            setTimetableError(null);
            setTimetableStale(false);
            setTimetableSharedConflict(null);
            setTimetableMakeupInUse(false);
            timetableOpIdRef.current = createOperationId('sched');
        },
        [resolvedNowMs, todayKey],
    );

    const loadScheduleAndAttendance = useCallback(
        async (silent = false) => {
            if (!workerConfigured || !classData.id) {
                setLoading(false);
                return;
            }
            const seq = ++reqSeqRef.current;
            if (!silent) {
                setLoading(true);
            }
            setLoadError(null);

            try {
                const [nextDetail, nextLedger] = await Promise.all([
                    getClassScheduleDetail(classData.id),
                    getClassAttendance(classData.id),
                ]);
                if (seq !== reqSeqRef.current) return;
                setDetail(nextDetail);
                setLedger(nextLedger);
                hydrateTimetableDraft(nextDetail);
            } catch (err) {
                if (seq !== reqSeqRef.current) return;
                const message =
                    err instanceof Error && err.message
                        ? err.message
                        : 'Could not load class schedule and attendance.';
                setLoadError(message);
            } finally {
                if (seq === reqSeqRef.current) {
                    setLoading(false);
                }
            }
        },
        [classData.id, hydrateTimetableDraft, workerConfigured],
    );

    useEffect(() => {
        void loadScheduleAndAttendance(false);
        return () => {
            reqSeqRef.current += 1;
        };
    }, [loadScheduleAndAttendance]);

    const sessions = useMemo(() => ledger?.sessions ?? [], [ledger?.sessions]);
    const selectedSession = useMemo(
        () => pickDefaultSession(sessions, selectedOccurrenceId, resolvedNowMs),
        [resolvedNowMs, selectedOccurrenceId, sessions],
    );

    const sessionsByDate = useMemo(() => {
        const map = new Map<string, AttendanceLedgerSession[]>();
        for (const session of sessions) {
            const list = map.get(session.localDate);
            if (list) {
                list.push(session);
            } else {
                map.set(session.localDate, [session]);
            }
        }
        for (const list of map.values()) {
            list.sort((a, b) => a.startMinute - b.startMinute || a.occurrenceId.localeCompare(b.occurrenceId));
        }
        return map;
    }, [sessions]);

    const selectedMonthKey = (selectedSession?.localDate ?? todayKey).slice(0, 7);
    const [calendarMonth, setCalendarMonth] = useState<string>(selectedMonthKey);
    useEffect(() => {
        setCalendarMonth(selectedMonthKey);
    }, [selectedMonthKey]);

    const calendarCells = useMemo(() => buildCalendarMonthCells(calendarMonth), [calendarMonth]);

    const selectedDateSessions = useMemo(
        () => (selectedSession ? (sessionsByDate.get(selectedSession.localDate) ?? []) : []),
        [selectedSession, sessionsByDate],
    );

    const unmarkedPastOrTodaySessions = useMemo(
        () =>
            sessions
                .filter(
                    (s) =>
                        !s.canceled
                        && s.exceptionKind !== 'off'
                        && !s.rollCallTaken
                        && (s.isPast || s.localDate <= todayKey),
                )
                .sort((a, b) => a.startAtMs - b.startAtMs || a.occurrenceId.localeCompare(b.occurrenceId)),
        [sessions, todayKey],
    );

    const todayJumpTarget = useMemo(() => {
        if (sessions.length === 0) return null;
        const exactToday = sessions.find(
            (s) => s.localDate === todayKey && !s.canceled && s.exceptionKind !== 'off',
        );
        if (exactToday) return exactToday;
        const nonCanceled = sessions.filter((s) => !s.canceled && s.exceptionKind !== 'off');
        const pool = nonCanceled.length > 0 ? nonCanceled : sessions;
        let best = pool[0];
        let bestDist = Math.abs(diffVietnamDays(todayKey, best.localDate));
        for (let i = 1; i < pool.length; i += 1) {
            const cand = pool[i];
            const dist = Math.abs(diffVietnamDays(todayKey, cand.localDate));
            if (
                dist < bestDist
                || (dist === bestDist && cand.localDate >= todayKey && best.localDate < todayKey)
            ) {
                best = cand;
                bestDist = dist;
            }
        }
        return best;
    }, [sessions, todayKey]);

    // Sync roll-call draft whenever selectedSession changes or refreshes
    const selectedSessionKey = selectedSession
        ? `${selectedSession.occurrenceId}:${selectedSession.updatedAtMs ?? 0}:${selectedSession.canceled ? '1' : '0'}`
        : 'none';

    useEffect(() => {
        setDraftRecords(buildInitialDraft(selectedSession));
        setIncludedLateJoinerIds([...(selectedSession?.includeLateJoinerIds ?? [])]);
        setOpenNoteIds({});
        setLateJoinersExpanded(false);
        setRollCallError(null);
        setRollCallStale(false);
        rollCallOpIdRef.current = createOperationId('att');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedSessionKey, resetDraftToken]);

    const isRollCallDirty = useMemo(
        () => !areDraftsEqual(draftRecords, includedLateJoinerIds, selectedSession),
        [draftRecords, includedLateJoinerIds, selectedSession],
    );

    const handleCalendarSelectSession = useCallback(
        (target: AttendanceLedgerSession) => {
            const targetMonth = target.localDate.slice(0, 7);
            if (target.occurrenceId === selectedSession?.occurrenceId) {
                setCalendarMonth(targetMonth);
                return;
            }
            if (!isRollCallDirty) {
                setCalendarMonth(targetMonth);
            }
            onRequestOccurrenceChange(target.occurrenceId);
        },
        [isRollCallDirty, onRequestOccurrenceChange, selectedSession?.occurrenceId],
    );

    const dirtyDiffCount = useMemo(
        () => countDraftDiffs(draftRecords, includedLateJoinerIds, selectedSession),
        [draftRecords, includedLateJoinerIds, selectedSession],
    );

    useEffect(() => {
        onDirtyChange(isRollCallDirty);
    }, [isRollCallDirty, onDirtyChange]);

    useEffect(() => {
        return () => {
            onDirtyChange(false);
        };
    }, [onDirtyChange]);

    // Reset week offset & close popovers on class change or view switch
    useEffect(() => {
        setWeekOffset(0);
        setWeekPopoverSession(null);
        setEffectiveCalOpen(false);
        setCalContextTarget(null);
    }, [classData.id]);

    useEffect(() => {
        if (view !== 'timetable') {
            setWeekPopoverSession(null);
            setEffectiveCalOpen(false);
        }
        if (view !== 'roll-call') {
            setCalContextTarget(null);
        }
    }, [view]);

    const closeCalContextMenu = useCallback((restoreFocus = false) => {
        setCalContextTarget((prev) => {
            if (restoreFocus && prev?.triggerEl) {
                const triggerToFocus = prev.triggerEl;
                requestAnimationFrame(() => {
                    triggerToFocus.focus();
                });
            }
            return null;
        });
    }, []);

    const {
        bindTarget: bindCalContextTarget,
        shouldSuppressClick: shouldSuppressCalClick,
    } = useCalendarContextGestures({
        disabled: isArchivedOrDeleted,
        onOpen: useCallback((nextTarget: MiniCalendarContextTarget) => {
            setCalContextTarget(nextTarget);
        }, []),
    });

    const calContextSessions = useMemo<AttendanceLedgerSession[]>(() => {
        if (!calContextTarget) return [];
        const daySessions = sessionsByDate.get(calContextTarget.dateKey) ?? [];
        if (calContextTarget.focusedOccurrenceId) {
            const matched = daySessions.find(
                (s) => s.occurrenceId === calContextTarget.focusedOccurrenceId,
            );
            return matched ? [matched] : [];
        }
        return daySessions;
    }, [calContextTarget, sessionsByDate]);

    useEffect(() => {
        if (!calContextTarget) return;
        if (isArchivedOrDeleted) {
            setCalContextTarget(null);
            return;
        }
        if (
            calContextTarget.focusedOccurrenceId
            && !(sessionsByDate.get(calContextTarget.dateKey) ?? []).some(
                (s) => s.occurrenceId === calContextTarget.focusedOccurrenceId,
            )
        ) {
            setCalContextTarget(null);
        }
    }, [calContextTarget, isArchivedOrDeleted, sessionsByDate]);

    const closeWeekPopover = useCallback((restoreFocus = false) => {
        const triggerToFocus = restoreFocus ? weekPopoverTriggerRef.current : null;
        setWeekPopoverSession(null);
        if (triggerToFocus) {
            requestAnimationFrame(() => {
                triggerToFocus.focus();
            });
        }
    }, []);

    const closeEffectiveCal = useCallback((restoreFocus = false) => {
        setEffectiveCalOpen(false);
        if (restoreFocus) {
            effectiveCalTriggerRef.current?.focus();
        }
    }, []);

    const handleToggleWeekSessionPopover = useCallback(
        (session: AttendanceLedgerSession, triggerEl: HTMLButtonElement) => {
            setEffectiveCalOpen(false);
            if (weekPopoverSession?.occurrenceId === session.occurrenceId) {
                closeWeekPopover(true);
                return;
            }
            weekPopoverTriggerRef.current = triggerEl;
            setWeekPopoverSession(session);
        },
        [closeWeekPopover, weekPopoverSession?.occurrenceId],
    );

    // Top-layer showPopover / hidePopover + JS viewport-clamped fallback for Weekly Session Quick-Action Popover
    useLayoutEffect(() => {
        if (!weekPopoverSession) {
            setWeekPopoverFallbackPos(null);
            return undefined;
        }
        const el = weekPopoverRef.current as
            | (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void })
            | null;
        if (!el) return undefined;

        try {
            if (typeof el.showPopover === 'function') {
                el.showPopover();
            }
        } catch {
            // Guard for JSDOM or browsers where popover is already open/unsupported
        }

        const updateFallbackPos = () => {
            if (supportsCssAnchorPositioning()) {
                setWeekPopoverFallbackPos(null);
                return;
            }
            const trigger = weekPopoverTriggerRef.current;
            const pop = weekPopoverRef.current;
            if (!trigger || !pop) return;
            const tRect = trigger.getBoundingClientRect();
            const pRect = pop.getBoundingClientRect();
            const vw = window.innerWidth || 1200;
            const vh = window.innerHeight || 800;
            const popW = pRect.width || Math.min(248, vw - 24);
            const popH = pRect.height || 184;
            const gap = 6;
            const fitsBelow = tRect.bottom + gap + popH <= vh - 12;
            const top = fitsBelow
                ? Math.max(12, Math.min(tRect.bottom + gap, vh - popH - 12))
                : Math.max(12, tRect.top - gap - popH);
            const left = Math.max(12, Math.min(tRect.left, vw - popW - 12));
            setWeekPopoverFallbackPos({ top, left });
        };

        updateFallbackPos();
        const useJsFallback = !supportsCssAnchorPositioning();
        if (useJsFallback) {
            window.addEventListener('resize', updateFallbackPos);
            window.addEventListener('scroll', updateFallbackPos, true);
        }

        return () => {
            if (useJsFallback) {
                window.removeEventListener('resize', updateFallbackPos);
                window.removeEventListener('scroll', updateFallbackPos, true);
            }
            try {
                if (typeof el.hidePopover === 'function') {
                    el.hidePopover();
                }
            } catch {
                // Ignore if already closed
            }
        };
    }, [weekPopoverSession]);

    // Capture-phase Escape + outside pointerdown dismiss for Weekly Session Quick-Action Popover
    useEffect(() => {
        if (!weekPopoverSession) return undefined;

        const handleKeyDownCapture = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            closeWeekPopover(true);
        };

        const handlePointerDownOutside = (event: PointerEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (weekPopoverRef.current?.contains(target)) return;
            if (weekPopoverTriggerRef.current?.contains(target)) return;
            closeWeekPopover(false);
        };

        window.addEventListener('keydown', handleKeyDownCapture, true);
        window.addEventListener('pointerdown', handlePointerDownOutside, true);
        return () => {
            window.removeEventListener('keydown', handleKeyDownCapture, true);
            window.removeEventListener('pointerdown', handlePointerDownOutside, true);
        };
    }, [closeWeekPopover, weekPopoverSession]);

    // Open exception dialog cleanly AFTER closing popovers
    const openExceptionDialog = useCallback(
        (mode: ExceptionDialogMode) => {
            closeWeekPopover(false);
            closeEffectiveCal(false);
            closeCalContextMenu(false);
            setExError(null);
            setExSharedConflict(null);
            exOpIdRef.current = createOperationId('exc');

            if (mode.kind === 'day_off') {
                const isPastSession = mode.session.isPast || mode.session.startAtMs <= resolvedNowMs;
                setExReason('');
                setExNotifyStudents(!isPastSession);
                setExAddPairedMakeup(false);
                setExMakeupDate(mode.session.localDate);
                setExMakeupStartTime(minuteToTimeString(mode.session.startMinute));
                setExMakeupDuration(mode.session.durationMinutes);
            } else if (mode.kind === 'reschedule') {
                const isPastSession = mode.session.isPast || mode.session.startAtMs <= resolvedNowMs;
                setExLocalDate(mode.session.localDate);
                setExStartTime(minuteToTimeString(mode.session.startMinute));
                setExDuration(mode.session.durationMinutes);
                setExReason(mode.session.exceptionReason ?? '');
                setExNotifyStudents(!isPastSession);
            } else if (mode.kind === 'add_adhoc') {
                setExAdhocKind(mode.defaultKind);
                setExLocalDate(mode.prefillDate ?? mode.linkedSession?.localDate ?? todayKey);
                setExStartTime(
                    mode.linkedSession
                        ? minuteToTimeString(mode.linkedSession.startMinute)
                        : detail?.slots?.[0]
                            ? minuteToTimeString(detail.slots[0].startMinute)
                            : '18:00',
                );
                setExDuration(
                    mode.linkedSession?.durationMinutes
                    ?? detail?.slots?.[0]?.durationMinutes
                    ?? 90,
                );
                setExTitle('');
                setExReason('');
                setExNotifyStudents(true);
            } else if (mode.kind === 'cancel_adhoc') {
                const isPastSession = mode.session.isPast || mode.session.startAtMs <= resolvedNowMs;
                setExNotifyStudents(!isPastSession);
            }

            setExceptionDialog(mode);
        },
        [closeCalContextMenu, closeEffectiveCal, closeWeekPopover, detail?.slots, resolvedNowMs, todayKey],
    );

    const handleRestoreDayOff = useCallback(
        async (session: AttendanceLedgerSession, options?: { keepMakeup?: boolean; override?: boolean }) => {
            closeWeekPopover(false);
            closeCalContextMenu(false);
            setExBusy(true);
            setExError(null);
            try {
                const isPastSession = session.isPast || session.startAtMs <= resolvedNowMs;
                await runClassException(classData.id, {
                    operationId: exOpIdRef.current,
                    action: 'restore_day_off',
                    occurrenceId: session.occurrenceId,
                    keepMakeup: options?.keepMakeup,
                    notifyStudents: !isPastSession,
                    override: options?.override,
                });
                toast.success('Restored class session.');
                setExceptionDialog({ kind: 'closed' });
                setExSharedConflict(null);
                await loadScheduleAndAttendance(true);
            } catch (err) {
                if (isClassScheduleWorkerError(err) && err.code === 'MAKEUP_IN_USE') {
                    exOpIdRef.current = createOperationId('exc');
                    setExceptionDialog({
                        kind: 'restore_makeup_in_use',
                        session,
                        message: err.message,
                    });
                    return;
                }
                if (isClassScheduleWorkerError(err) && err.code === 'SHARED_CONFLICT') {
                    exOpIdRef.current = createOperationId('exc');
                    setExSharedConflict(err.conflicts ?? (err.conflict ? [err.conflict] : []));
                    setExError(err.message);
                    if (exceptionDialog.kind === 'closed') {
                        setExceptionDialog({
                            kind: 'restore_makeup_in_use',
                            session,
                            message: err.message,
                        });
                    }
                    return;
                }
                if (isClassScheduleWorkerError(err) && err.status === 409) {
                    exOpIdRef.current = createOperationId('exc');
                }
                const message =
                    err instanceof Error && err.message ? err.message : 'Could not restore this session.';
                setExError(message);
                toast.error(message);
            } finally {
                setExBusy(false);
            }
        },
        [
            classData.id,
            closeCalContextMenu,
            closeWeekPopover,
            exceptionDialog.kind,
            loadScheduleAndAttendance,
            resolvedNowMs,
        ],
    );

    const handleSubmitExceptionDialog = async (override = false) => {
        if (exceptionDialog.kind === 'closed') return;
        setExBusy(true);
        setExError(null);

        try {
            if (exceptionDialog.kind === 'day_off') {
                let pairedMakeup: PairedMakeupInput | undefined;
                if (exAddPairedMakeup) {
                    const startMin = timeStringToMinute(exMakeupStartTime);
                    if (startMin === null) {
                        setExError('Choose a valid make-up start time.');
                        setExBusy(false);
                        return;
                    }
                    pairedMakeup = {
                        localDate: exMakeupDate,
                        startMinute: startMin,
                        durationMinutes: exMakeupDuration,
                    };
                }
                await runClassException(classData.id, {
                    operationId: exOpIdRef.current,
                    action: 'day_off',
                    occurrenceId: exceptionDialog.session.occurrenceId,
                    reason: exReason.trim() || undefined,
                    pairedMakeup,
                    notifyStudents: exNotifyStudents,
                    override,
                });
                toast.success(
                    pairedMakeup
                        ? 'Marked session as Day off and scheduled paired make-up.'
                        : 'Marked session as Day off.',
                );
                setExceptionDialog({ kind: 'closed' });
                setExSharedConflict(null);
                await loadScheduleAndAttendance(true);
                return;
            }

            if (exceptionDialog.kind === 'reschedule') {
                const startMin = timeStringToMinute(exStartTime);
                if (startMin === null) {
                    setExError('Choose a valid start time.');
                    setExBusy(false);
                    return;
                }
                await runClassException(classData.id, {
                    operationId: exOpIdRef.current,
                    action: 'reschedule',
                    occurrenceId: exceptionDialog.session.occurrenceId,
                    localDate: exLocalDate,
                    startMinute: startMin,
                    durationMinutes: exDuration,
                    reason: exReason.trim() || undefined,
                    notifyStudents: exNotifyStudents,
                    override,
                });
                toast.success(`Rescheduled session to ${formatVietnamDateKeyDisplay(exLocalDate)}.`);
                setExceptionDialog({ kind: 'closed' });
                setExSharedConflict(null);
                await loadScheduleAndAttendance(true);
                return;
            }

            if (exceptionDialog.kind === 'add_adhoc') {
                const startMin = timeStringToMinute(exStartTime);
                if (startMin === null) {
                    setExError('Choose a valid start time.');
                    setExBusy(false);
                    return;
                }
                await runClassException(classData.id, {
                    operationId: exOpIdRef.current,
                    action: exAdhocKind,
                    localDate: exLocalDate,
                    startMinute: startMin,
                    durationMinutes: exDuration,
                    title: exTitle.trim() || undefined,
                    reason: exReason.trim() || undefined,
                    linkedOriginalOccurrenceId:
                        exAdhocKind === 'makeup' ? exceptionDialog.linkedSession?.occurrenceId : undefined,
                    notifyStudents: exNotifyStudents,
                    override,
                });
                toast.success(
                    exAdhocKind === 'makeup'
                        ? `Added make-up session on ${formatVietnamDateKeyDisplay(exLocalDate)}.`
                        : `Added extra session on ${formatVietnamDateKeyDisplay(exLocalDate)}.`,
                );
                setExceptionDialog({ kind: 'closed' });
                setExSharedConflict(null);
                await loadScheduleAndAttendance(true);
                return;
            }

            if (exceptionDialog.kind === 'cancel_adhoc') {
                await runClassException(classData.id, {
                    operationId: exOpIdRef.current,
                    action: 'cancel_adhoc',
                    occurrenceId: exceptionDialog.session.occurrenceId,
                    notifyStudents: exNotifyStudents,
                    override,
                });
                toast.success('Canceled session.');
                setExceptionDialog({ kind: 'closed' });
                setExSharedConflict(null);
                await loadScheduleAndAttendance(true);
            }
        } catch (err) {
            if (isClassScheduleWorkerError(err) && err.code === 'SHARED_CONFLICT') {
                exOpIdRef.current = createOperationId('exc');
                setExSharedConflict(err.conflicts ?? (err.conflict ? [err.conflict] : []));
                setExError(err.message);
                return;
            }
            if (isClassScheduleWorkerError(err) && err.status === 409) {
                exOpIdRef.current = createOperationId('exc');
            }
            const message =
                err instanceof Error && err.message ? err.message : 'Could not update session.';
            setExError(message);
            if (!isClassScheduleWorkerError(err) || err.code !== 'SESSION_HAS_ATTENDANCE') {
                toast.error(message);
            }
        } finally {
            setExBusy(false);
        }
    };

    // Roll-call roster & handlers
    const isSelectedUpcoming = Boolean(
        selectedSession && !selectedSession.isPast && resolvedNowMs < selectedSession.startAtMs,
    );

    const resolvedRoster = useMemo(() => {
        if (!selectedSession || selectedSession.canceled) {
            return { members: [], lateJoinerCandidates: [], hasStaleEmptySentinel: false };
        }
        return resolveAttendanceRoster({
            occurrenceStartAtMs: selectedSession.startAtMs,
            isPastOrStarted: !isSelectedUpcoming,
            attendance: {
                rosterSnapshot: selectedSession.roster.length > 0 ? selectedSession.roster : null,
                records: selectedSession.records,
                includeLateJoinerIds: includedLateJoinerIds,
            },
            currentClassStudents: classData.students,
            includeLateJoinerIds: includedLateJoinerIds,
            allowStaleSentinelRecovery: true,
        });
    }, [classData.students, includedLateJoinerIds, isSelectedUpcoming, selectedSession]);

    const activeStudentIdSet = useMemo(() => {
        const set = new Set<string>();
        for (const [key, st] of Object.entries(classData.students ?? {})) {
            if (st && (!st.status || st.status === 'active')) {
                set.add((st.uid || st.id || key).trim());
            }
        }
        return set;
    }, [classData.students]);

    const sessionDraftStats = useMemo(
        () => computeAttendanceStats(draftRecords),
        [draftRecords],
    );

    const handleSetStudentStatus = (studentId: string, status: AttendanceStatus) => {
        if (isArchivedOrDeleted) return;
        if (isSelectedUpcoming && status !== 'excused') return;
        setRollCallError(null);
        setRollCallStale(false);
        rollCallOpIdRef.current = createOperationId('att');
        setDraftRecords((prev) => {
            const current = prev[studentId];
            if (isSelectedUpcoming && current?.status === 'excused' && status === 'excused') {
                const next = { ...prev };
                delete next[studentId];
                return next;
            }
            return {
                ...prev,
                [studentId]: {
                    status,
                    ...(current?.note ? { note: current.note } : {}),
                },
            };
        });
    };

    const handleSetStudentNote = (studentId: string, noteText: string) => {
        if (isArchivedOrDeleted) return;
        setRollCallError(null);
        rollCallOpIdRef.current = createOperationId('att');
        setDraftRecords((prev) => {
            const current = prev[studentId];
            if (!current) return prev;
            const nextEntry: AttendanceRecordDraftInput = { status: current.status };
            if (noteText.length > 0) {
                nextEntry.note = noteText;
            }
            return { ...prev, [studentId]: nextEntry };
        });
    };

    const handleMarkAllPresent = () => {
        if (isArchivedOrDeleted || isSelectedUpcoming || resolvedRoster.members.length === 0) return;
        setRollCallError(null);
        setRollCallStale(false);
        rollCallOpIdRef.current = createOperationId('att');
        setDraftRecords((prev) => {
            const next = { ...prev };
            for (const member of resolvedRoster.members) {
                const existingNote = next[member.id]?.note;
                next[member.id] = {
                    status: 'present',
                    ...(existingNote ? { note: existingNote } : {}),
                };
            }
            return next;
        });
    };

    const handleIncludeLateJoiner = (studentId: string) => {
        if (isArchivedOrDeleted || isSelectedUpcoming) return;
        rollCallOpIdRef.current = createOperationId('att');
        setIncludedLateJoinerIds((prev) => (prev.includes(studentId) ? prev : [...prev, studentId]));
    };

    const handleDiscardRollCall = () => {
        setDraftRecords(buildInitialDraft(selectedSession));
        setIncludedLateJoinerIds([...(selectedSession?.includeLateJoinerIds ?? [])]);
        setRollCallError(null);
        setRollCallStale(false);
        rollCallOpIdRef.current = createOperationId('att');
    };

    const handleSaveRollCall = async () => {
        if (!selectedSession || savingRollCall) return;
        setSavingRollCall(true);
        setRollCallError(null);
        setRollCallStale(false);

        try {
            const cleanedRecords: Record<string, AttendanceRecordDraftInput> = {};
            for (const [sid, entry] of Object.entries(draftRecords)) {
                cleanedRecords[sid] = {
                    status: entry.status,
                    ...(entry.note?.trim() ? { note: entry.note.trim() } : {}),
                };
            }

            await saveClassAttendance(classData.id, selectedSession.occurrenceId, {
                operationId: rollCallOpIdRef.current,
                expectedUpdatedAtMs: selectedSession.updatedAtMs,
                records: cleanedRecords,
                includeLateJoinerIds: isSelectedUpcoming ? undefined : includedLateJoinerIds,
                rollCallTaken: !isSelectedUpcoming,
            });
            toast.success(
                isSelectedUpcoming
                    ? 'Saved pre-marked excused attendance.'
                    : 'Saved roll-call attendance.',
            );
            rollCallOpIdRef.current = createOperationId('att');
            await loadScheduleAndAttendance(true);
        } catch (err) {
            if (isClassScheduleWorkerError(err) && err.code === 'STALE_OPERATION') {
                setRollCallStale(true);
                setRollCallError(err.message);
                rollCallOpIdRef.current = createOperationId('att');
                return;
            }
            if (isClassScheduleWorkerError(err) && err.status === 409) {
                rollCallOpIdRef.current = createOperationId('att');
            }
            const message =
                err instanceof Error && err.message ? err.message : 'Could not save roll-call.';
            setRollCallError(message);
            toast.error(message);
        } finally {
            setSavingRollCall(false);
        }
    };

    // Timetable preview & save
    const isLegacyBootstrap = Boolean(detail && !detail.term);
    const canEditTimetable =
        !isArchivedOrDeleted
        && (!isCompleted || isLegacyBootstrap);

    const regularSessionSummary = useMemo(() => {
        if (!detail?.term) return { activeCount: 0, canceledCount: 0, completedCount: 0 };
        if (detail.events.length === 0) {
            return { activeCount: detail.term.plannedSessionCount, canceledCount: 0, completedCount: 0 };
        }
        const regularOccurrences = buildScheduleOccurrences(detail.events, resolvedNowMs, {
            includeCanceled: true,
        }).filter((occ) => occ.classSchedule?.occurrenceKind === 'regular');
        const canceledCount = regularOccurrences.filter((occ) => occ.canceled === true).length;
        const activeRegular = regularOccurrences.filter((occ) => occ.canceled !== true);
        const completedCount = activeRegular.filter(
            (occ) => occ.endAtMs <= resolvedNowMs || occ.isPast,
        ).length;
        return {
            activeCount: activeRegular.length,
            canceledCount,
            completedCount,
        };
    }, [detail?.events, detail?.term, resolvedNowMs]);

    const termDaysLeft = useMemo(() => {
        if (!detail?.term) return 0;
        return Math.max(0, diffVietnamDays(todayKey, detail.term.endDate));
    }, [detail?.term, todayKey]);

    const baselineTimetableSlots = useMemo<ClassScheduleSlot[]>(() => {
        if (!detail) return [];
        if (detail.slots.length > 0) return detail.slots;
        if (detail.events.length > 0) return extractActiveSlotsFromClassEvents(detail.events);
        return [];
    }, [detail]);

    const baselineEffectiveFrom = useMemo(() => {
        if (!detail?.term) return todayKey;
        return clampDateToTerm(todayKey, detail.term.startDate, detail.term.endDate);
    }, [detail?.term, todayKey]);

    const isTimetableDirty = useMemo(() => {
        if (isLegacyBootstrap) return true;
        if (!detail) return false;
        if (effectiveFrom !== baselineEffectiveFrom) return true;
        return normalizeSlotsForCompare(editSlots) !== normalizeSlotsForCompare(baselineTimetableSlots);
    }, [
        baselineEffectiveFrom,
        baselineTimetableSlots,
        detail,
        editSlots,
        effectiveFrom,
        isLegacyBootstrap,
    ]);

    // Pause session quick-action popovers while unsaved slot edits are pending
    useEffect(() => {
        if (isTimetableDirty) {
            setWeekPopoverSession(null);
        }
    }, [isTimetableDirty]);

    const displayedWeekRange = useMemo(() => {
        const todayDay = getVietnamWeekday(todayKey);
        const offsetToMonday = (todayDay + 6) % 7;
        const baseMonday = addVietnamDays(todayKey, -offsetToMonday);
        const startKey = addVietnamDays(baseMonday, weekOffset * 7);
        const endKey = addVietnamDays(startKey, 6);
        return { startKey, endKey };
    }, [todayKey, weekOffset]);

    const weeklyGridColumns = useMemo(() => {
        type WeeklyGridBlock =
            | {
                readonly mode: 'dated';
                readonly key: string;
                readonly kind: 'regular' | 'extra' | 'makeup' | 'off';
                readonly startMinute: number;
                readonly durationMinutes: number;
                readonly session: AttendanceLedgerSession;
                readonly location?: string;
                readonly rollCallSummary?: string;
            }
            | {
                readonly mode: 'preview';
                readonly key: string;
                readonly kind: 'regular' | 'extra' | 'makeup';
                readonly startMinute: number;
                readonly durationMinutes: number;
                readonly location?: string;
            };

        const blocksByDay = new Map<Weekday, WeeklyGridBlock[]>();
        for (const { day } of WEEKLY_GRID_DAYS) {
            blocksByDay.set(day, []);
        }

        const slotLocationBySlotId = new Map<string, string>();
        for (const slot of detail?.slots ?? []) {
            const loc = slot.location?.trim();
            if (loc) slotLocationBySlotId.set(slot.slotId, loc);
        }

        if (isTimetableDirty) {
            for (const slot of editSlots) {
                for (const day of slot.weekdays) {
                    const normalizedDay = normalizeWeekday(day);
                    const bucket = blocksByDay.get(normalizedDay);
                    if (bucket) {
                        bucket.push({
                            mode: 'preview',
                            key: `slot-${slot.slotId}-${normalizedDay}-${slot.startMinute}`,
                            kind: 'regular',
                            startMinute: slot.startMinute,
                            durationMinutes: slot.durationMinutes,
                            location: slot.location?.trim() || undefined,
                        });
                    }
                }
            }

            const seenAdhocIds = new Set<string>();
            const addAdhocPreview = (
                occurrenceId: string,
                kind: 'extra' | 'makeup',
                localDate: string,
                startMinute: number,
                durationMinutes: number,
            ) => {
                if (seenAdhocIds.has(occurrenceId)) return;
                if (localDate < displayedWeekRange.startKey || localDate > displayedWeekRange.endKey) return;
                seenAdhocIds.add(occurrenceId);
                const day = getVietnamWeekday(localDate);
                const bucket = blocksByDay.get(day);
                if (bucket) {
                    bucket.push({
                        mode: 'preview',
                        key: `adhoc-${occurrenceId}`,
                        kind,
                        startMinute,
                        durationMinutes,
                    });
                }
            };

            if (detail?.events && detail.events.length > 0) {
                const expanded = buildScheduleOccurrences(detail.events, resolvedNowMs);
                for (const occ of expanded) {
                    if (occ.canceled) continue;
                    const kind = occ.classSchedule?.occurrenceKind;
                    if (kind === 'extra' || kind === 'makeup') {
                        addAdhocPreview(occ.occurrenceId, kind, occ.localDate, occ.startMinute, occ.durationMinutes);
                    }
                }
            }

            for (const session of sessions) {
                if (session.canceled || session.exceptionKind === 'off') continue;
                if (session.occurrenceKind === 'extra' || session.occurrenceKind === 'makeup') {
                    addAdhocPreview(
                        session.occurrenceId,
                        session.occurrenceKind,
                        session.localDate,
                        session.startMinute,
                        session.durationMinutes,
                    );
                }
            }
        } else {
            const seenOccurrenceIds = new Set<string>();
            const seenEventDateKeys = new Set<string>();

            const pushDatedSession = (session: AttendanceLedgerSession, location?: string) => {
                if (session.localDate < displayedWeekRange.startKey || session.localDate > displayedWeekRange.endKey) {
                    return;
                }
                const day = getVietnamWeekday(session.localDate);
                const bucket = blocksByDay.get(day);
                if (!bucket) return;

                const isOff = Boolean(session.canceled || session.exceptionKind === 'off');
                const kind: 'regular' | 'extra' | 'makeup' | 'off' = isOff
                    ? 'off'
                    : session.occurrenceKind === 'makeup'
                        ? 'makeup'
                        : session.occurrenceKind === 'extra'
                            ? 'extra'
                            : 'regular';

                let rollCallSummary: string | undefined;
                if (!isOff && session.rollCallTaken) {
                    const stats = computeAttendanceStats(session.records);
                    const total = stats.countedTotal || stats.totalMarked;
                    if (total > 0) {
                        rollCallSummary = `${stats.attendedTotal}/${total}`;
                    }
                }

                bucket.push({
                    mode: 'dated',
                    key: `dated-${session.occurrenceId}`,
                    kind,
                    startMinute: session.startMinute,
                    durationMinutes: session.durationMinutes,
                    session,
                    location,
                    rollCallSummary,
                });
            };

            const eventSlotIdByEventId = new Map<string, string>();
            for (const event of detail?.events ?? []) {
                if (event.classSchedule?.slotId) {
                    eventSlotIdByEventId.set(event.eventId, event.classSchedule.slotId);
                }
            }

            // 1. Index all ledger sessions first so rich roll-call metadata always wins
            for (const session of sessions) {
                seenOccurrenceIds.add(session.occurrenceId);
                seenEventDateKeys.add(`${session.eventId}|${session.localDate}`);
                if (session.originalDate) {
                    seenEventDateKeys.add(`${session.eventId}|${session.originalDate}`);
                }
                const slotId = eventSlotIdByEventId.get(session.eventId);
                const loc = slotId ? slotLocationBySlotId.get(slotId) : undefined;
                pushDatedSession(session, loc);
            }

            // 2. Merge any expanded detail.events occurrences not already present in ledger sessions
            if (detail?.events && detail.events.length > 0) {
                const expanded = buildScheduleOccurrences(detail.events, resolvedNowMs, {
                    includeCanceled: true,
                });
                for (const occ of expanded) {
                    if (occ.localDate < displayedWeekRange.startKey || occ.localDate > displayedWeekRange.endKey) {
                        continue;
                    }
                    if (seenOccurrenceIds.has(occ.occurrenceId)) continue;
                    if (
                        seenEventDateKeys.has(`${occ.eventId}|${occ.localDate}`)
                        || (occ.originalDate && seenEventDateKeys.has(`${occ.eventId}|${occ.originalDate}`))
                    ) {
                        continue;
                    }
                    seenOccurrenceIds.add(occ.occurrenceId);
                    seenEventDateKeys.add(`${occ.eventId}|${occ.localDate}`);
                    if (occ.originalDate) {
                        seenEventDateKeys.add(`${occ.eventId}|${occ.originalDate}`);
                    }
                    const synthetic: AttendanceLedgerSession = {
                        occurrenceId: occ.occurrenceId,
                        eventId: occ.eventId,
                        localDate: occ.localDate,
                        startMinute: occ.startMinute,
                        durationMinutes: occ.durationMinutes,
                        startAtMs: occ.startAtMs,
                        endAtMs: occ.endAtMs,
                        title: occ.title,
                        isPast: Boolean(occ.isPast),
                        occurrenceKind: occ.classSchedule?.occurrenceKind ?? 'regular',
                        canceled: Boolean(occ.canceled),
                        exceptionKind: occ.exceptionKind,
                        exceptionReason: occ.exceptionReason,
                        originalDate: occ.originalDate,
                        rollCallTaken: false,
                        roster: [],
                        records: {},
                        includeLateJoinerIds: [],
                        updatedAtMs: null,
                        updatedBy: null,
                        lessonNote: null,
                    };
                    const slotId = occ.classSchedule?.slotId;
                    const loc = slotId ? slotLocationBySlotId.get(slotId) : undefined;
                    pushDatedSession(synthetic, loc);
                }
            }
        }

        return WEEKLY_GRID_DAYS.map((meta, idx) => {
            const dateKey = addVietnamDays(displayedWeekRange.startKey, idx);
            const dateNum = Number.parseInt(dateKey.slice(8, 10), 10);
            const blocks = (blocksByDay.get(meta.day) ?? []).sort(
                (a, b) => a.startMinute - b.startMinute || a.key.localeCompare(b.key),
            );
            return {
                ...meta,
                dateKey,
                dateNum,
                isToday: dateKey === todayKey,
                blocks,
            };
        });
    }, [
        detail?.events,
        detail?.slots,
        displayedWeekRange.endKey,
        displayedWeekRange.startKey,
        editSlots,
        isTimetableDirty,
        resolvedNowMs,
        sessions,
        todayKey,
    ]);

    // Reconcile open week session popover whenever weeklyGridColumns refreshes (sessions / detail.events / week change)
    useEffect(() => {
        setWeekPopoverSession((prev) => {
            if (!prev) return null;
            for (const col of weeklyGridColumns) {
                for (const block of col.blocks) {
                    if (block.mode === 'dated' && block.session.occurrenceId === prev.occurrenceId) {
                        return block.session === prev ? prev : block.session;
                    }
                }
            }
            return null;
        });
    }, [weeklyGridColumns]);

    // Bespoke Warm-Matte TavrixUI Calendar Popover for Effective Start Date
    const effectiveMinDate = detail?.term?.startDate ?? '';
    const effectiveMaxDate = detail?.term?.endDate ?? '';

    const effectiveMonthCells = useMemo(
        () => buildVietnamMonthGrid(effectiveCalMonthAnchor, todayKey),
        [effectiveCalMonthAnchor, todayKey],
    );

    const effectiveMonthRows = useMemo(() => {
        const rows: MonthCalendarCell[][] = [];
        for (let i = 0; i < effectiveMonthCells.length; i += 7) {
            rows.push(effectiveMonthCells.slice(i, i + 7));
        }
        return rows;
    }, [effectiveMonthCells]);

    const effectiveActiveFocusKey = useMemo(() => {
        const inRange = (dayKey: string) =>
            Boolean(effectiveMinDate && effectiveMaxDate && dayKey >= effectiveMinDate && dayKey <= effectiveMaxDate);
        if (
            effectiveCalFocusedDay
            && inRange(effectiveCalFocusedDay)
            && effectiveMonthCells.some((c) => c.dayKey === effectiveCalFocusedDay)
        ) {
            return effectiveCalFocusedDay;
        }
        if (
            effectiveFrom
            && inRange(effectiveFrom)
            && effectiveMonthCells.some((c) => c.dayKey === effectiveFrom)
        ) {
            return effectiveFrom;
        }
        return effectiveMonthCells.find((c) => inRange(c.dayKey))?.dayKey ?? '';
    }, [effectiveCalFocusedDay, effectiveFrom, effectiveMaxDate, effectiveMinDate, effectiveMonthCells]);

    const handleToggleEffectiveCal = useCallback(() => {
        if (savingTimetable || !detail?.term) return;
        setWeekPopoverSession(null);
        if (effectiveCalOpen) {
            closeEffectiveCal(true);
            return;
        }
        const initialDay = clampDateToTerm(effectiveFrom || todayKey, detail.term.startDate, detail.term.endDate);
        setEffectiveCalMonthAnchor(getFirstOfVietnamMonth(initialDay));
        setEffectiveCalFocusedDay(initialDay);
        shouldFocusEffectiveDayRef.current = true;
        setEffectiveCalOpen(true);
    }, [closeEffectiveCal, detail?.term, effectiveCalOpen, effectiveFrom, savingTimetable, todayKey]);

    const handlePickEffectiveDate = useCallback(
        (dayKey: string) => {
            if (!effectiveMinDate || !effectiveMaxDate) return;
            if (dayKey < effectiveMinDate || dayKey > effectiveMaxDate) return;
            setEffectiveFrom(dayKey);
            setTimetableError(null);
            setTimetableSharedConflict(null);
            timetableOpIdRef.current = createOperationId('sched');
            closeEffectiveCal(true);
        },
        [closeEffectiveCal, effectiveMaxDate, effectiveMinDate],
    );

    const moveEffectiveCalFocus = useCallback(
        (nextDayKey: string) => {
            if (!effectiveMinDate || !effectiveMaxDate) return;
            const clamped = clampDateToTerm(nextDayKey, effectiveMinDate, effectiveMaxDate);
            setEffectiveCalFocusedDay(clamped);
            const nextAnchor = getFirstOfVietnamMonth(clamped);
            if (nextAnchor !== effectiveCalMonthAnchor) {
                setEffectiveCalMonthAnchor(nextAnchor);
            }
            requestAnimationFrame(() => {
                effectiveCalDayRefs.current.get(clamped)?.focus();
            });
        },
        [effectiveCalMonthAnchor, effectiveMaxDate, effectiveMinDate],
    );

    const handleEffectiveCalKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        const baseDay = effectiveActiveFocusKey || effectiveMinDate;
        if (!baseDay) return;
        switch (event.key) {
            case 'ArrowLeft':
                event.preventDefault();
                moveEffectiveCalFocus(addVietnamDays(baseDay, -1));
                break;
            case 'ArrowRight':
                event.preventDefault();
                moveEffectiveCalFocus(addVietnamDays(baseDay, 1));
                break;
            case 'ArrowUp':
                event.preventDefault();
                moveEffectiveCalFocus(addVietnamDays(baseDay, -7));
                break;
            case 'ArrowDown':
                event.preventDefault();
                moveEffectiveCalFocus(addVietnamDays(baseDay, 7));
                break;
            case 'PageUp':
                event.preventDefault();
                moveEffectiveCalFocus(shiftVietnamDateByMonthsClamped(baseDay, -1));
                break;
            case 'PageDown':
                event.preventDefault();
                moveEffectiveCalFocus(shiftVietnamDateByMonthsClamped(baseDay, 1));
                break;
            case 'Enter':
            case ' ': {
                if (event.target instanceof HTMLButtonElement && !event.target.disabled) {
                    event.preventDefault();
                    const dayAttr = event.target.getAttribute('data-day-key');
                    if (dayAttr) {
                        handlePickEffectiveDate(dayAttr);
                    }
                }
                break;
            }
            default:
                break;
        }
    };

    useLayoutEffect(() => {
        if (!effectiveCalOpen) {
            setEffectiveCalFallbackPos(null);
            return undefined;
        }
        const el = effectiveCalPopoverRef.current as
            | (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void })
            | null;
        if (!el) return undefined;

        try {
            if (typeof el.showPopover === 'function') {
                el.showPopover();
            }
        } catch {
            // Guard for JSDOM or browsers where popover is already open/unsupported
        }

        const updateFallbackPos = () => {
            if (supportsCssAnchorPositioning()) {
                setEffectiveCalFallbackPos(null);
                return;
            }
            const trigger = effectiveCalTriggerRef.current;
            const pop = effectiveCalPopoverRef.current;
            if (!trigger || !pop) return;
            const tRect = trigger.getBoundingClientRect();
            const pRect = pop.getBoundingClientRect();
            const vw = window.innerWidth || 1200;
            const vh = window.innerHeight || 800;
            const popW = pRect.width || Math.min(296, vw - 24);
            const popH = pRect.height || 320;
            const gap = 6;
            const fitsBelow = tRect.bottom + gap + popH <= vh - 12;
            const top = fitsBelow
                ? Math.max(12, Math.min(tRect.bottom + gap, vh - popH - 12))
                : Math.max(12, tRect.top - gap - popH);
            const left = Math.max(12, Math.min(tRect.left, vw - popW - 12));
            setEffectiveCalFallbackPos({ top, left });
        };

        updateFallbackPos();
        const useJsFallback = !supportsCssAnchorPositioning();
        if (useJsFallback) {
            window.addEventListener('resize', updateFallbackPos);
            window.addEventListener('scroll', updateFallbackPos, true);
        }

        return () => {
            if (useJsFallback) {
                window.removeEventListener('resize', updateFallbackPos);
                window.removeEventListener('scroll', updateFallbackPos, true);
            }
            try {
                if (typeof el.hidePopover === 'function') {
                    el.hidePopover();
                }
            } catch {
                // Ignore if already closed
            }
        };
    }, [effectiveCalOpen]);

    useEffect(() => {
        if (!effectiveCalOpen || !shouldFocusEffectiveDayRef.current) return;
        shouldFocusEffectiveDayRef.current = false;
        if (effectiveActiveFocusKey) {
            effectiveCalDayRefs.current.get(effectiveActiveFocusKey)?.focus({ preventScroll: true });
        }
    }, [effectiveActiveFocusKey, effectiveCalOpen]);

    useEffect(() => {
        if (!effectiveCalOpen) return undefined;

        const handleKeyDownCapture = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            closeEffectiveCal(true);
        };

        const handlePointerDownOutside = (event: PointerEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (effectiveCalPopoverRef.current?.contains(target)) return;
            if (effectiveCalTriggerRef.current?.contains(target)) return;
            closeEffectiveCal(false);
        };

        window.addEventListener('keydown', handleKeyDownCapture, true);
        window.addEventListener('pointerdown', handlePointerDownOutside, true);
        return () => {
            window.removeEventListener('keydown', handleKeyDownCapture, true);
            window.removeEventListener('pointerdown', handlePointerDownOutside, true);
        };
    }, [closeEffectiveCal, effectiveCalOpen]);

    const weekPopoverStyle = useMemo<React.CSSProperties>(() => {
        const base = { positionAnchor: weekPopoverAnchorName } as React.CSSProperties;
        if (weekPopoverFallbackPos) {
            return {
                ...base,
                top: `${weekPopoverFallbackPos.top}px`,
                left: `${weekPopoverFallbackPos.left}px`,
            };
        }
        return base;
    }, [weekPopoverAnchorName, weekPopoverFallbackPos]);

    const effectiveCalPopoverStyle = useMemo<React.CSSProperties>(() => {
        const base = { positionAnchor: effectiveCalAnchorName } as React.CSSProperties;
        if (effectiveCalFallbackPos) {
            return {
                ...base,
                top: `${effectiveCalFallbackPos.top}px`,
                left: `${effectiveCalFallbackPos.left}px`,
            };
        }
        return base;
    }, [effectiveCalAnchorName, effectiveCalFallbackPos]);

    const effectiveCalTriggerStyle = useMemo<React.CSSProperties>(
        () => ({ anchorName: effectiveCalAnchorName } as React.CSSProperties),
        [effectiveCalAnchorName],
    );

    const bootstrapPreview = useMemo(() => {
        if (!isLegacyBootstrap) return null;
        return resolveTermPreview(editTermState, editSlots, {
            requireFutureOrTodayStart: false,
            todayKey,
        });
    }, [editSlots, editTermState, isLegacyBootstrap, todayKey]);

    const timetablePlanPreview = useMemo(() => {
        if (!detail) return null;
        if (isLegacyBootstrap) {
            if (!bootstrapPreview || !bootstrapPreview.ok) {
                return null;
            }
            return planClassTimetableUpdate({
                classId: detail.classId,
                className: detail.name,
                teacherId: detail.ownerUid,
                existingTerm: null,
                existingClassEvents: detail.events,
                nextTerm: {
                    startDate: bootstrapPreview.startDate,
                    endDate: bootstrapPreview.endDate,
                },
                nextSlots: editSlots,
                effectiveFrom: bootstrapPreview.startDate,
                notifyStudents: timetableNotify,
                nowMs: resolvedNowMs,
                todayKey,
            });
        }

        if (!detail.term) return null;
        const attendedIds = (ledger?.sessions ?? [])
            .filter((s) => Object.keys(s.records ?? {}).length > 0)
            .map((s) => s.occurrenceId);

        return planClassTimetableUpdate({
            classId: detail.classId,
            className: detail.name,
            teacherId: detail.ownerUid,
            existingTerm: detail.term,
            existingClassEvents: detail.events,
            nextSlots: editSlots,
            effectiveFrom,
            existingAttendanceOccurrenceIds: attendedIds,
            notifyStudents: timetableNotify,
            nowMs: resolvedNowMs,
            todayKey,
        });
    }, [
        bootstrapPreview,
        detail,
        editSlots,
        effectiveFrom,
        isLegacyBootstrap,
        ledger?.sessions,
        resolvedNowMs,
        timetableNotify,
        todayKey,
    ]);

    const handleResetTimetableEdits = useCallback(() => {
        if (!detail) return;
        const nextSlots = baselineTimetableSlots.length > 0
            ? baselineTimetableSlots.map((slot) => ({ ...slot, weekdays: [...slot.weekdays] }))
            : [createDefaultScheduleSlot(1)];
        setEditSlots(nextSlots);
        setEffectiveFrom(baselineEffectiveFrom);
        setEffectiveCalOpen(false);
        setTimetableError(null);
        setTimetableStale(false);
        setTimetableSharedConflict(null);
        setTimetableMakeupInUse(false);
        timetableOpIdRef.current = createOperationId('sched');
    }, [baselineEffectiveFrom, baselineTimetableSlots, detail]);

    const handleSaveTimetable = async (options?: { override?: boolean; keepMakeup?: boolean }) => {
        if (!detail || savingTimetable) return;
        if (isLegacyBootstrap && (!bootstrapPreview || !bootstrapPreview.ok)) {
            setTimetableError(bootstrapPreview ? bootstrapPreview.message : 'Check term dates and slots.');
            return;
        }
        if (timetablePlanPreview && !timetablePlanPreview.ok) {
            setTimetableError(timetablePlanPreview.message);
            return;
        }

        setEffectiveCalOpen(false);
        setWeekPopoverSession(null);
        setSavingTimetable(true);
        setTimetableError(null);
        setTimetableStale(false);
        setTimetableMakeupInUse(false);
        try {
            const response = await updateClassSchedule(classData.id, {
                operationId: timetableOpIdRef.current,
                expectedScheduleRevision: detail.scheduleRevision,
                term: isLegacyBootstrap && bootstrapPreview?.ok
                    ? { startDate: bootstrapPreview.startDate, endDate: bootstrapPreview.endDate }
                    : undefined,
                schedule: {
                    slots: editSlots,
                    timezone: 'Asia/Ho_Chi_Minh',
                },
                effectiveFrom: isLegacyBootstrap && bootstrapPreview?.ok
                    ? bootstrapPreview.startDate
                    : effectiveFrom,
                notifyStudents: timetableNotify,
                override: options?.override,
                keepMakeup: options?.keepMakeup,
            });
            setTimetableSharedConflict(null);
            toast.success(
                response.isLegacyBootstrap
                    ? `Saved class timetable (${response.scheduleSummary.label}).`
                    : `Updated timetable from ${formatVietnamDateKeyDisplay(response.effectiveFrom)}.`,
            );
            timetableOpIdRef.current = createOperationId('sched');
            await Promise.all([
                loadScheduleAndAttendance(true),
                Promise.resolve(onClassUpdated?.()),
            ]);
        } catch (err) {
            if (isClassScheduleWorkerError(err) && err.code === 'STALE_OPERATION') {
                setTimetableStale(true);
                setTimetableError(err.message);
                timetableOpIdRef.current = createOperationId('sched');
                return;
            }
            if (isClassScheduleWorkerError(err) && err.code === 'SHARED_CONFLICT') {
                setTimetableSharedConflict(err.conflicts ?? (err.conflict ? [err.conflict] : []));
                setTimetableError(err.message);
                timetableOpIdRef.current = createOperationId('sched');
                return;
            }
            if (isClassScheduleWorkerError(err) && err.code === 'MAKEUP_IN_USE') {
                setTimetableMakeupInUse(true);
                setTimetableError(err.message);
                timetableOpIdRef.current = createOperationId('sched');
                return;
            }
            if (isClassScheduleWorkerError(err) && err.status === 409) {
                timetableOpIdRef.current = createOperationId('sched');
            }
            const message =
                err instanceof Error && err.message ? err.message : 'Could not save timetable.';
            setTimetableError(message);
            toast.error(message);
        } finally {
            setSavingTimetable(false);
        }
    };

    const handleExportCsv = () => {
        if (!ledger) return;
        const csv = buildAttendanceCsv(ledger);
        const safeCode = (classData.classCode || classData.id).replace(/[^A-Za-z0-9_-]/gu, '_');
        downloadCsvFile(`${safeCode}-attendance.csv`, csv);
        toast.success(`Exported attendance CSV for ${classData.name}.`);
    };

    const handleLessonNoteSaved = useCallback(
        (occurrenceId: string, savedNote: LessonNote | null) => {
            setLedger((prev) => {
                if (!prev) return prev;
                const nextLessonNotes = { ...(prev.lessonNotes ?? {}) };
                if (savedNote) {
                    nextLessonNotes[occurrenceId] = savedNote;
                } else {
                    delete nextLessonNotes[occurrenceId];
                }
                return {
                    ...prev,
                    lessonNotes: nextLessonNotes,
                    sessions: prev.sessions.map((session) =>
                        session.occurrenceId === occurrenceId
                            ? { ...session, lessonNote: savedNote }
                            : session,
                    ),
                };
            });
        },
        [],
    );

    // Capability gate when Worker is not configured
    if (!workerConfigured) {
        return (
            <div className="csa-root" data-testid="csa-unavailable">
                <TeacherStateBlock
                    variant="empty"
                    title="Class schedule and attendance are unavailable"
                    detail="Configure the Teacher Schedule Worker in this environment to manage class timetables, exceptions, and session attendance."
                />
            </div>
        );
    }

    if (loading && !detail && !ledger) {
        return (
            <div className="csa-root">
                <TeacherStateBlock variant="loading" title="Loading schedule and attendance..." />
            </div>
        );
    }

    if (loadError && !detail && !ledger) {
        return (
            <div className="csa-root">
                <TeacherStateBlock
                    variant="error"
                    title={loadError}
                    actionLabel="Retry"
                    onAction={() => void loadScheduleAndAttendance(false)}
                />
            </div>
        );
    }

    const subViewItems: ReadonlyArray<{ readonly id: ScheduleSubView; readonly label: string }> = [
        { id: 'roll-call', label: 'Roll-call' },
        { id: 'timetable', label: 'Timetable' },
        { id: 'attendance', label: 'Attendance' },
    ];

    return (
        <div className="csa-root" data-testid="class-schedule-attendance-tab">
            {/* Compact 36-40px Sub-View Switcher */}
            <div className="csa-subbar">
                <div className="csa-subnav" role="tablist" aria-label="Schedule views">
                    {subViewItems.map((item) => {
                        const active = view === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                className={`csa-subnav__btn${active ? ' is-active' : ''}`}
                                onClick={() => onRequestViewChange(item.id)}
                            >
                                {item.label}
                            </button>
                        );
                    })}
                </div>

                <div className="csa-subbar__meta">
                    {detail?.scheduleSummary?.label && (
                        <span className="csa-cadence-pill">
                            <IconCalendarEvent size={14} stroke={1.85} aria-hidden="true" />
                            <span>{detail.scheduleSummary.label}</span>
                        </span>
                    )}
                </div>
            </div>

            {/* SUB-VIEW 1: ROLL-CALL */}
            {view === 'roll-call' && (
                <div className="csa-rollcall-stage" data-testid="csa-rollcall-view">
                    {sessions.length === 0 ? (
                        <TeacherStateBlock
                            variant="empty"
                            title="No scheduled sessions yet"
                            detail={
                                detail?.term
                                    ? 'Add an extra session or adjust the class timetable.'
                                    : 'Set up a weekly timetable to generate class sessions and take roll-call.'
                            }
                            actionLabel={!isArchivedOrDeleted ? 'Set up timetable' : undefined}
                            onAction={!isArchivedOrDeleted ? () => onRequestViewChange('timetable') : undefined}
                        />
                    ) : (
                        <div className="csa-master-detail">
                            {/* Left Warm-Matte Mini Month Calendar on >= 960px, compact card above Roll-call on < 960px */}
                            <aside className="csa-session-rail" aria-label="Class sessions">
                                <div className="csa-cal-card" data-testid="csa-mini-calendar">
                                    <div className="csa-cal-header">
                                        <button
                                            type="button"
                                            className="csa-cal-nav"
                                            aria-label="Previous month"
                                            onClick={() => setCalendarMonth((m) => shiftMonthKey(m, -1))}
                                        >
                                            <IconChevronLeft size={16} stroke={2} aria-hidden="true" />
                                        </button>
                                        <span className="csa-cal-month" data-testid="csa-cal-month-label">
                                            {formatMonthKeyHeading(calendarMonth)}
                                        </span>
                                        <button
                                            type="button"
                                            className="csa-cal-nav"
                                            aria-label="Next month"
                                            onClick={() => setCalendarMonth((m) => shiftMonthKey(m, 1))}
                                        >
                                            <IconChevronRight size={16} stroke={2} aria-hidden="true" />
                                        </button>
                                    </div>

                                    <div className="csa-cal-weekdays" aria-hidden="true">
                                        {CALENDAR_WEEKDAY_HEADERS.map((wd) => (
                                            <span key={wd} className="csa-cal-weekday">
                                                {wd}
                                            </span>
                                        ))}
                                    </div>

                                    <div className="csa-cal-grid" role="group" aria-label={formatMonthKeyHeading(calendarMonth)}>
                                        {calendarCells.map((cell) => {
                                            if (!cell.dateKey || cell.dayNumber === null) {
                                                return (
                                                    <span
                                                        key={cell.key}
                                                        className="csa-cal-cell is-pad"
                                                        aria-hidden="true"
                                                    />
                                                );
                                            }
                                            const daySessions = sessionsByDate.get(cell.dateKey) ?? [];
                                            const isToday = cell.dateKey === todayKey;
                                            if (daySessions.length === 0) {
                                                return (
                                                    <span
                                                        key={cell.key}
                                                        className={[
                                                            'csa-cal-cell',
                                                            'is-empty',
                                                            isToday ? 'is-today' : '',
                                                            !isArchivedOrDeleted ? 'is-context-enabled' : '',
                                                        ]
                                                            .filter(Boolean)
                                                            .join(' ')}
                                                        data-date={cell.dateKey}
                                                        data-testid={`csa-cal-empty-${cell.dateKey}`}
                                                        {...bindCalContextTarget(cell.dateKey, null)}
                                                    >
                                                        <span className="csa-cal-day-num tc-tabular">{cell.dayNumber}</span>
                                                    </span>
                                                );
                                            }

                                            const isSelectedDate = selectedSession?.localDate === cell.dateKey;
                                            const allCanceled = daySessions.every(
                                                (s) => s.canceled || s.exceptionKind === 'off',
                                            );
                                            const targetSession =
                                                daySessions.find((s) => !s.canceled && s.exceptionKind !== 'off')
                                                ?? daySessions[0];
                                            const dayFullLabel = formatVietnamDate(cell.dateKey, {
                                                weekday: 'short',
                                                month: 'short',
                                                day: 'numeric',
                                                year: 'numeric',
                                            });
                                            const ariaLabel = allCanceled
                                                ? `${dayFullLabel}, Day off`
                                                : `${dayFullLabel}, ${daySessions.length} ${daySessions.length === 1 ? 'session' : 'sessions'}`;

                                            return (
                                                <button
                                                    key={cell.key}
                                                    type="button"
                                                    className={[
                                                        'csa-cal-day',
                                                        isSelectedDate ? 'is-selected' : '',
                                                        isToday ? 'is-today' : '',
                                                        allCanceled ? 'is-off' : '',
                                                    ]
                                                        .filter(Boolean)
                                                        .join(' ')}
                                                    aria-pressed={isSelectedDate}
                                                    aria-label={ariaLabel}
                                                    data-date={cell.dateKey}
                                                    data-testid={`csa-cal-day-${cell.dateKey}`}
                                                    {...bindCalContextTarget(cell.dateKey, null)}
                                                    onClick={() => {
                                                        if (shouldSuppressCalClick()) return;
                                                        if (!isSelectedDate && targetSession) {
                                                            onRequestOccurrenceChange(targetSession.occurrenceId);
                                                        }
                                                    }}
                                                >
                                                    <span className="csa-cal-day-num tc-tabular">{cell.dayNumber}</span>
                                                    <span className="csa-cal-dots" aria-hidden="true">
                                                        {daySessions.map((s) => (
                                                            <span
                                                                key={s.occurrenceId}
                                                                className={`csa-cal-dot is-${getCalendarSessionDotTone(s, resolvedNowMs)}`}
                                                            />
                                                        ))}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>

                                    {selectedSession && selectedDateSessions.length >= 2 && (
                                        <div
                                            className="csa-day-switcher"
                                            role="group"
                                            aria-label="Sessions on selected date"
                                            data-testid="csa-day-sessions"
                                        >
                                            <div className="csa-day-switcher__head">
                                                <span>
                                                    {formatVietnamDate(selectedSession.localDate, {
                                                        weekday: 'short',
                                                        month: 'short',
                                                        day: 'numeric',
                                                    })}
                                                </span>
                                                <span className="tc-tabular">
                                                    {selectedDateSessions.length} sessions
                                                </span>
                                            </div>
                                            <div className="csa-day-switcher__pills">
                                                {selectedDateSessions.map((daySession) => {
                                                    const active =
                                                        selectedSession.occurrenceId === daySession.occurrenceId;
                                                    return (
                                                        <button
                                                            key={daySession.occurrenceId}
                                                            type="button"
                                                            className={[
                                                                'csa-day-pill',
                                                                active ? 'is-selected' : '',
                                                                daySession.canceled || daySession.exceptionKind === 'off'
                                                                    ? 'is-off'
                                                                    : '',
                                                            ]
                                                                .filter(Boolean)
                                                                .join(' ')}
                                                            aria-pressed={active}
                                                            data-occurrence-id={daySession.occurrenceId}
                                                            data-testid={`csa-day-pill-${daySession.occurrenceId}`}
                                                            {...bindCalContextTarget(
                                                                daySession.localDate,
                                                                daySession.occurrenceId,
                                                            )}
                                                            onClick={() => {
                                                                if (shouldSuppressCalClick()) return;
                                                                onRequestOccurrenceChange(daySession.occurrenceId);
                                                            }}
                                                        >
                                                            <span className="csa-day-pill__time tc-tabular">
                                                                {formatTimeRange(
                                                                    daySession.startMinute,
                                                                    daySession.durationMinutes,
                                                                )}
                                                            </span>
                                                            <span className="csa-day-pill__meta">
                                                                {formatCompactSessionKind(daySession)} ·{' '}
                                                                {formatCompactSessionStatus(daySession)}
                                                            </span>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    )}

                                    <div className="csa-cal-jumps">
                                        {todayJumpTarget && (
                                            <button
                                                type="button"
                                                className="csa-cal-chip"
                                                data-testid="csa-jump-today"
                                                onClick={() => handleCalendarSelectSession(todayJumpTarget)}
                                            >
                                                Today
                                            </button>
                                        )}
                                        {unmarkedPastOrTodaySessions.length > 0 && (
                                            <button
                                                type="button"
                                                className="csa-cal-chip is-accent"
                                                data-testid="csa-jump-unmarked"
                                                onClick={() =>
                                                    handleCalendarSelectSession(unmarkedPastOrTodaySessions[0])
                                                }
                                            >
                                                Next unmarked ({unmarkedPastOrTodaySessions.length})
                                            </button>
                                        )}
                                    </div>

                                    <div className="csa-cal-legend" aria-label="Calendar dot legend">
                                        <span className="csa-cal-legend__item">
                                            <span className="csa-cal-dot is-taken" aria-hidden="true" />
                                            <span>Taken</span>
                                        </span>
                                        <span className="csa-cal-legend__item">
                                            <span className="csa-cal-dot is-open" aria-hidden="true" />
                                            <span>Open</span>
                                        </span>
                                        <span className="csa-cal-legend__item">
                                            <span className="csa-cal-dot is-extra" aria-hidden="true" />
                                            <span>Extra</span>
                                        </span>
                                        <span className="csa-cal-legend__item">
                                            <span className="csa-cal-dot is-upcoming" aria-hidden="true" />
                                            <span>Upcoming</span>
                                        </span>
                                    </div>

                                    {!isArchivedOrDeleted && (
                                        <p className="csa-cal-hint" data-testid="csa-cal-context-hint">
                                            <span className="csa-cal-hint--pointer">
                                                Right-click any date for schedule actions
                                            </span>
                                            <span className="csa-cal-hint--touch">
                                                Hold any date for schedule actions
                                            </span>
                                        </p>
                                    )}
                                </div>

                                {!isArchivedOrDeleted && (
                                    <MiniCalendarContextMenu
                                        target={calContextTarget}
                                        sessions={calContextSessions}
                                        selectedOccurrenceId={selectedSession?.occurrenceId ?? null}
                                        exBusy={exBusy}
                                        getStatusPills={getSessionStatusPills}
                                        onClose={closeCalContextMenu}
                                        onReschedule={(session) =>
                                            openExceptionDialog({ kind: 'reschedule', session })
                                        }
                                        onMarkDayOff={(session) =>
                                            openExceptionDialog({ kind: 'day_off', session })
                                        }
                                        onRestoreDayOff={(session) => void handleRestoreDayOff(session)}
                                        onScheduleMakeup={(session) =>
                                            openExceptionDialog({
                                                kind: 'add_adhoc',
                                                defaultKind: 'makeup',
                                                linkedSession: session,
                                                prefillDate: session.localDate,
                                            })
                                        }
                                        onCancelAdhoc={(session) =>
                                            openExceptionDialog({ kind: 'cancel_adhoc', session })
                                        }
                                        onAddSessionOnDate={(dateKey) =>
                                            openExceptionDialog({
                                                kind: 'add_adhoc',
                                                defaultKind: 'extra',
                                                prefillDate: dateKey,
                                            })
                                        }
                                        onOpenInRollCall={(occurrenceId) => {
                                            closeCalContextMenu(false);
                                            onRequestOccurrenceChange(occurrenceId);
                                        }}
                                    />
                                )}
                            </aside>

                            {/* Right roll-call workspace — natural page flow, NO inner scrollbox */}
                            {selectedSession && (
                                <section className="csa-workspace" aria-label="Session roll-call">
                                    <header className="csa-session-header">
                                        <div className="csa-session-header__main">
                                            <div className="csa-session-header__title-row">
                                                <h2 className="csa-session-header__date">
                                                    {formatVietnamDate(selectedSession.localDate, {
                                                        weekday: 'long',
                                                        month: 'short',
                                                        day: 'numeric',
                                                        year: 'numeric',
                                                    })}
                                                </h2>
                                                <div className="csa-pill-row">
                                                    {getSessionStatusPills(selectedSession).map((pill) => (
                                                        <span key={pill.label} className={`csa-tag ${pill.tone}`}>
                                                            {pill.label}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                            <div className="csa-session-header__meta">
                                                <span className="csa-meta-chip tc-tabular">
                                                    <IconClock size={14} stroke={1.8} aria-hidden="true" />
                                                    <span>
                                                        {formatTimeRange(
                                                            selectedSession.startMinute,
                                                            selectedSession.durationMinutes,
                                                        )}
                                                    </span>
                                                </span>
                                                {selectedSession.exceptionKind === 'moved' && selectedSession.originalDate && (
                                                    <span className="csa-meta-note">
                                                        Moved from {formatVietnamDateKeyDisplay(selectedSession.originalDate)}
                                                    </span>
                                                )}
                                                {selectedSession.exceptionReason && (
                                                    <span className="csa-meta-note">
                                                        {selectedSession.exceptionReason}
                                                    </span>
                                                )}
                                            </div>

                                            {/* Isolated SessionLessonNoteToggle beneath session date/time header */}
                                            <div
                                                className="csa-lesson-note-slot"
                                                data-slot="session-lesson-note"
                                                data-occurrence-id={selectedSession.occurrenceId}
                                            >
                                                {(() => {
                                                    const lessonNoteContext: SessionLessonNoteSlotContext = {
                                                        classId: classData.id,
                                                        occurrenceId: selectedSession.occurrenceId,
                                                        isCanceled:
                                                            selectedSession.canceled
                                                            || selectedSession.exceptionKind === 'off',
                                                        isArchived: isArchivedOrDeleted,
                                                        initialNote:
                                                            selectedSession.lessonNote
                                                            ?? ledger?.lessonNotes?.[selectedSession.occurrenceId]
                                                            ?? null,
                                                    };
                                                    if (renderLessonNoteSlot) {
                                                        return renderLessonNoteSlot(lessonNoteContext);
                                                    }
                                                    return (
                                                        <SessionLessonNoteToggle
                                                            key={lessonNoteContext.occurrenceId}
                                                            classId={lessonNoteContext.classId}
                                                            occurrenceId={lessonNoteContext.occurrenceId}
                                                            isCanceled={lessonNoteContext.isCanceled}
                                                            isArchived={lessonNoteContext.isArchived}
                                                            initialNote={lessonNoteContext.initialNote}
                                                            onSaved={(savedNote) =>
                                                                handleLessonNoteSaved(
                                                                    lessonNoteContext.occurrenceId,
                                                                    savedNote,
                                                                )
                                                            }
                                                        />
                                                    );
                                                })()}
                                            </div>
                                        </div>
                                    </header>

                                    {selectedSession.canceled || selectedSession.exceptionKind === 'off' ? (
                                        <div className="csa-dayoff-notice" role="status">
                                            <IconCalendarOff size={18} stroke={1.8} aria-hidden="true" />
                                            <div className="csa-dayoff-notice__copy">
                                                <strong>Day off</strong>
                                                <span>
                                                    {selectedSession.exceptionReason
                                                        ? selectedSession.exceptionReason
                                                        : 'Attendance is disabled for canceled sessions.'}
                                                </span>
                                            </div>
                                            {!isArchivedOrDeleted && (
                                                <button
                                                    type="button"
                                                    className="tc-btn"
                                                    disabled={exBusy}
                                                    onClick={() => void handleRestoreDayOff(selectedSession)}
                                                >
                                                    <IconRotateClockwise2 size={14} stroke={1.85} aria-hidden="true" />
                                                    <span>Restore Day off</span>
                                                </button>
                                            )}
                                        </div>
                                    ) : (
                                        <>
                                            <div className="csa-rollcall-bar">
                                                <div className="csa-rollcall-bar__left">
                                                    <button
                                                        type="button"
                                                        className="tc-btn"
                                                        disabled={isSelectedUpcoming || isArchivedOrDeleted || resolvedRoster.members.length === 0}
                                                        data-testid="csa-mark-all-present"
                                                        onClick={handleMarkAllPresent}
                                                    >
                                                        <IconCheck size={15} stroke={2} aria-hidden="true" />
                                                        <span>Mark all Present</span>
                                                    </button>
                                                    {isSelectedUpcoming && (
                                                        <span className="csa-upcoming-hint" data-testid="csa-upcoming-hint">
                                                            Upcoming session — only Excused pre-marking is available before class starts.
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="csa-rollcall-summary tc-tabular" aria-label="Session attendance counts">
                                                    <span className="csa-count-pill is-present">P {sessionDraftStats.present}</span>
                                                    <span className="csa-count-pill is-late">L {sessionDraftStats.late}</span>
                                                    <span className="csa-count-pill is-absent">A {sessionDraftStats.absent}</span>
                                                    <span className="csa-count-pill is-excused">E {sessionDraftStats.excused}</span>
                                                </div>
                                            </div>

                                            {rollCallError && (
                                                <div className="csa-inline-alert" role="alert">
                                                    <IconAlertCircle size={16} stroke={1.85} aria-hidden="true" />
                                                    <span>{rollCallError}</span>
                                                    {rollCallStale && (
                                                        <button
                                                            type="button"
                                                            className="tc-btn"
                                                            onClick={() => void loadScheduleAndAttendance(true)}
                                                        >
                                                            <IconRefresh size={14} stroke={1.85} aria-hidden="true" />
                                                            <span>Refresh</span>
                                                        </button>
                                                    )}
                                                </div>
                                            )}

                                            {resolvedRoster.members.length === 0 ? (
                                                <TeacherStateBlock
                                                    variant="empty"
                                                    compact
                                                    title="No students on this session roster"
                                                    detail={
                                                        resolvedRoster.lateJoinerCandidates.length > 0
                                                            ? 'Enrolled students who joined after this session started can be included below.'
                                                            : 'Approve or enroll students in this class to take roll-call.'
                                                    }
                                                />
                                            ) : (
                                                <ul className="csa-roster-list" role="list" data-testid="csa-roster-list">
                                                    {resolvedRoster.members.map((member) => {
                                                        const record = draftRecords[member.id];
                                                        const isFormer = !activeStudentIdSet.has(member.id);
                                                        const hasNote = Boolean(record?.note?.trim());
                                                        const showNote = Boolean(openNoteIds[member.id]) || hasNote;

                                                        return (
                                                            <li
                                                                key={member.id}
                                                                className="csa-student-row"
                                                                data-testid={`csa-student-row-${member.id}`}
                                                            >
                                                                <div className="csa-student-row__line1">
                                                                    <div className="csa-student-row__identity">
                                                                        <span className="csa-student-row__name">{member.name}</span>
                                                                        {isFormer && (
                                                                            <span className="csa-former-badge">Former</span>
                                                                        )}
                                                                    </div>
                                                                    {!isArchivedOrDeleted && record && (
                                                                        <button
                                                                            type="button"
                                                                            className={`csa-note-toggle${showNote ? ' is-open' : ''}`}
                                                                            aria-expanded={showNote}
                                                                            aria-label={`Attendance note for ${member.name}`}
                                                                            onClick={() =>
                                                                                setOpenNoteIds((prev) => ({
                                                                                    ...prev,
                                                                                    [member.id]: !showNote,
                                                                                }))
                                                                            }
                                                                        >
                                                                            <IconNote size={14} stroke={1.8} aria-hidden="true" />
                                                                            <span>Note</span>
                                                                        </button>
                                                                    )}
                                                                </div>

                                                                <div
                                                                    className="csa-status-grid"
                                                                    role="group"
                                                                    aria-label={`Attendance status for ${member.name}`}
                                                                >
                                                                    {STATUS_META.map((opt) => {
                                                                        const pressed = record?.status === opt.value;
                                                                        const btnDisabled =
                                                                            isArchivedOrDeleted
                                                                            || (isSelectedUpcoming && opt.value !== 'excused');
                                                                        return (
                                                                            <button
                                                                                key={opt.value}
                                                                                type="button"
                                                                                className={`csa-status-btn is-${opt.value}${pressed ? ' is-selected' : ''}`}
                                                                                aria-pressed={pressed}
                                                                                disabled={btnDisabled}
                                                                                onClick={() => handleSetStudentStatus(member.id, opt.value)}
                                                                            >
                                                                                <span>{opt.label}</span>
                                                                            </button>
                                                                        );
                                                                    })}
                                                                </div>

                                                                {showNote && record && (
                                                                    <div className="csa-student-note-wrap">
                                                                        <label
                                                                            htmlFor={`${idPrefix}-note-${member.id}`}
                                                                            className="tc-sr-only"
                                                                        >
                                                                            Attendance note for {member.name}
                                                                        </label>
                                                                        <input
                                                                            id={`${idPrefix}-note-${member.id}`}
                                                                            type="text"
                                                                            maxLength={500}
                                                                            className="csa-student-note-input"
                                                                            placeholder="Optional note (e.g. arrived 10m late)"
                                                                            value={record.note ?? ''}
                                                                            disabled={isArchivedOrDeleted}
                                                                            onChange={(e) =>
                                                                                handleSetStudentNote(member.id, e.currentTarget.value)
                                                                            }
                                                                        />
                                                                    </div>
                                                                )}
                                                            </li>
                                                        );
                                                    })}
                                                </ul>
                                            )}

                                            {/* Quiet staged "+ Include later-enrolled student (N)" */}
                                            {!isSelectedUpcoming && !isArchivedOrDeleted && resolvedRoster.lateJoinerCandidates.length > 0 && (
                                                <div className="csa-late-joiners" data-testid="csa-late-joiners">
                                                    <button
                                                        type="button"
                                                        className="csa-late-joiners__toggle"
                                                        aria-expanded={lateJoinersExpanded}
                                                        onClick={() => setLateJoinersExpanded((v) => !v)}
                                                    >
                                                        <IconUserPlus size={15} stroke={1.85} aria-hidden="true" />
                                                        <span>
                                                            + Include later-enrolled student ({resolvedRoster.lateJoinerCandidates.length})
                                                        </span>
                                                        {lateJoinersExpanded ? (
                                                            <IconChevronUp size={14} stroke={1.85} aria-hidden="true" />
                                                        ) : (
                                                            <IconChevronDown size={14} stroke={1.85} aria-hidden="true" />
                                                        )}
                                                    </button>
                                                    {lateJoinersExpanded && (
                                                        <ul className="csa-late-joiners__list" role="list">
                                                            {resolvedRoster.lateJoinerCandidates.map((candidate) => (
                                                                <li key={candidate.id} className="csa-late-joiners__row">
                                                                    <span>{candidate.name}</span>
                                                                    <button
                                                                        type="button"
                                                                        className="tc-btn"
                                                                        onClick={() => handleIncludeLateJoiner(candidate.id)}
                                                                    >
                                                                        Include
                                                                    </button>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    )}
                                                </div>
                                            )}

                                            {/* Sticky dirty Save roll-call bar */}
                                            {isRollCallDirty && !isArchivedOrDeleted && (
                                                <div
                                                    className="csa-sticky-save"
                                                    role="region"
                                                    aria-label="Unsaved roll-call changes"
                                                    data-testid="csa-sticky-save-bar"
                                                >
                                                    <span className="csa-sticky-save__text tc-tabular">
                                                        {dirtyDiffCount}{' '}
                                                        {dirtyDiffCount === 1 ? 'unsaved change' : 'unsaved changes'}
                                                    </span>
                                                    <div className="csa-sticky-save__actions">
                                                        <button
                                                            type="button"
                                                            className="tc-btn"
                                                            disabled={savingRollCall}
                                                            onClick={handleDiscardRollCall}
                                                        >
                                                            Discard
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="tc-btn is-primary"
                                                            disabled={savingRollCall}
                                                            data-testid="csa-save-rollcall-btn"
                                                            onClick={() => void handleSaveRollCall()}
                                                        >
                                                            {savingRollCall ? 'Saving...' : 'Save roll-call'}
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </>
                                    )}
                                </section>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* SUB-VIEW 2: TIMETABLE */}
            {view === 'timetable' && (
                <div className="csa-timetable-view" data-testid="csa-timetable-view">
                    {detail?.term && (
                        <div className="csa-term-ribbon" data-testid="csa-term-ribbon">
                            <div className="csa-term-ribbon__main">
                                <div className="csa-term-ribbon__row">
                                    <strong className="csa-term-ribbon__dates tc-tabular">
                                        Term · {formatVietnamDateKeyDisplay(detail.term.startDate)} –{' '}
                                        {formatVietnamDateKeyDisplay(detail.term.endDate)}
                                    </strong>
                                    <span className="csa-term-ribbon__stats tc-tabular" data-testid="csa-term-session-count">
                                        {regularSessionSummary.completedCount} of {regularSessionSummary.activeCount}{' '}
                                        {regularSessionSummary.activeCount === 1 ? 'planned session' : 'planned sessions'} done ·{' '}
                                        {termDaysLeft} {termDaysLeft === 1 ? 'day' : 'days'} left
                                        {regularSessionSummary.canceledCount > 0
                                            ? ` · ${regularSessionSummary.canceledCount} ${regularSessionSummary.canceledCount === 1 ? 'day off' : 'days off'}`
                                            : ''}
                                    </span>
                                </div>
                                <progress
                                    className="csa-term-ribbon__progress"
                                    value={regularSessionSummary.completedCount}
                                    max={Math.max(1, regularSessionSummary.activeCount)}
                                    aria-label={`Term progress: ${regularSessionSummary.completedCount} of ${regularSessionSummary.activeCount} sessions done`}
                                    data-testid="csa-term-progress"
                                />
                            </div>
                            {onOpenExtendDialog && !isArchivedOrDeleted && (
                                <button
                                    type="button"
                                    className="tc-btn"
                                    onClick={onOpenExtendDialog}
                                >
                                    <IconCalendarPlus size={14} stroke={1.85} aria-hidden="true" />
                                    <span>Extend term</span>
                                </button>
                            )}
                        </div>
                    )}

                    {effectiveStatus === 'paused' && detail?.term && (
                        <div className="csa-info-strip" role="status">
                            <IconAlertTriangle size={15} stroke={1.85} aria-hidden="true" />
                            <span>
                                This class is paused. You can edit its weekly slots here to resolve any conflicts before resuming.
                            </span>
                        </div>
                    )}

                    {isCompleted && detail?.term && (
                        <div className="csa-info-strip" role="status">
                            <IconCalendarEvent size={15} stroke={1.85} aria-hidden="true" />
                            <span>
                                This class term has ended. Extend the term to add future sessions or reuse it for the next term.
                            </span>
                        </div>
                    )}

                    {timetableError && (
                        <div
                            className={timetableSharedConflict ? 'tc-reuse-conflict-banner' : 'csa-inline-alert'}
                            role="alert"
                        >
                            {timetableSharedConflict ? (
                                <>
                                    <div className="tc-reuse-conflict-banner__head">
                                        <IconAlertTriangle size={15} stroke={1.9} aria-hidden="true" />
                                        <strong>Student timetable conflict</strong>
                                    </div>
                                    <p className="tc-reuse-conflict-banner__detail">{timetableError}</p>
                                    <div className="csa-conflict-actions">
                                        <button
                                            type="button"
                                            className="tc-btn is-primary"
                                            disabled={savingTimetable}
                                            onClick={() => void handleSaveTimetable({ override: true })}
                                        >
                                            {savingTimetable ? 'Saving...' : 'Save anyway'}
                                        </button>
                                    </div>
                                </>
                            ) : (
                                <>
                                    <IconAlertCircle size={16} stroke={1.85} aria-hidden="true" />
                                    <span>{timetableError}</span>
                                    {timetableStale && (
                                        <button
                                            type="button"
                                            className="tc-btn"
                                            onClick={() => void loadScheduleAndAttendance(true)}
                                        >
                                            <IconRefresh size={14} stroke={1.85} aria-hidden="true" />
                                            <span>Refresh schedule</span>
                                        </button>
                                    )}
                                    {timetableMakeupInUse && (
                                        <button
                                            type="button"
                                            className="tc-btn is-primary"
                                            disabled={savingTimetable}
                                            onClick={() => void handleSaveTimetable({ keepMakeup: true })}
                                        >
                                            Keep make-up &amp; save
                                        </button>
                                    )}
                                </>
                            )}
                        </div>
                    )}

                    {/* Middle (Full Width): Live Interactive Mon–Sun Weekly Calendar */}
                    <section
                        className="csa-weekly-panel"
                        aria-label="Weekly timetable grid"
                        data-testid="csa-weekly-grid"
                    >
                        <div className="csa-weekly-panel__head">
                            <div className="csa-weekly-panel__nav">
                                <button
                                    type="button"
                                    className="csa-week-nav-btn"
                                    aria-label="Previous week"
                                    data-testid="csa-week-prev"
                                    onClick={() => {
                                        closeWeekPopover(false);
                                        setWeekOffset((prev) => prev - 1);
                                    }}
                                >
                                    <IconChevronLeft size={15} stroke={2} aria-hidden="true" />
                                </button>
                                <span
                                    className="csa-weekly-panel__range tc-tabular"
                                    data-testid="csa-week-range-label"
                                >
                                    {formatCompactWeekRange(displayedWeekRange.startKey, displayedWeekRange.endKey)}
                                </span>
                                <button
                                    type="button"
                                    className="csa-week-nav-btn"
                                    aria-label="Next week"
                                    data-testid="csa-week-next"
                                    onClick={() => {
                                        closeWeekPopover(false);
                                        setWeekOffset((prev) => prev + 1);
                                    }}
                                >
                                    <IconChevronRight size={15} stroke={2} aria-hidden="true" />
                                </button>
                                {weekOffset !== 0 && (
                                    <button
                                        type="button"
                                        className="csa-week-today-chip"
                                        data-testid="csa-week-this-week"
                                        onClick={() => {
                                            closeWeekPopover(false);
                                            setWeekOffset(0);
                                        }}
                                    >
                                        This week
                                    </button>
                                )}
                                {isTimetableDirty && (
                                    <span className="csa-week-unsaved-badge" data-testid="csa-week-unsaved-badge">
                                        Unsaved preview
                                    </span>
                                )}
                            </div>

                            {!isArchivedOrDeleted && Boolean(detail?.term) && (
                                <button
                                    type="button"
                                    className="tc-btn csa-week-add-session-btn"
                                    data-testid="csa-add-session-btn"
                                    onClick={() =>
                                        openExceptionDialog({
                                            kind: 'add_adhoc',
                                            defaultKind: 'extra',
                                            prefillDate: weekOffset === 0 ? todayKey : displayedWeekRange.startKey,
                                        })
                                    }
                                >
                                    <IconPlus size={14} stroke={2.1} aria-hidden="true" />
                                    <span>Add session</span>
                                </button>
                            )}
                        </div>

                        <div className="csa-weekly-grid-scroll">
                            <div className="csa-weekly-grid">
                                {weeklyGridColumns.map((col) => {
                                    const hasBlocks = col.blocks.length > 0;
                                    const showDayAdd = !isArchivedOrDeleted && Boolean(detail?.term) && !isTimetableDirty;
                                    return (
                                        <div
                                            key={col.day}
                                            className={[
                                                'csa-week-col',
                                                hasBlocks ? 'is-active' : '',
                                                col.isToday ? 'is-today' : '',
                                            ]
                                                .filter(Boolean)
                                                .join(' ')}
                                            data-weekday={col.day}
                                            data-date={col.dateKey}
                                            data-testid={`csa-week-col-${col.day}`}
                                        >
                                            <div className="csa-week-col__head" title={`${col.full}, ${formatVietnamDateKeyDisplay(col.dateKey)}`}>
                                                <span className="csa-week-col__head-label">
                                                    <span className="csa-week-col__day-short">{col.short}</span>
                                                    <span className="csa-week-col__date-num tc-tabular">{col.dateNum}</span>
                                                    {col.isToday && (
                                                        <span className="csa-week-col__today-tag">Today</span>
                                                    )}
                                                </span>
                                                {showDayAdd && (
                                                    <button
                                                        type="button"
                                                        className="csa-week-col__add"
                                                        aria-label={`Add session on ${col.full} ${col.dateNum}`}
                                                        title="Add extra / make-up session"
                                                        data-testid={`csa-week-col-add-${col.dateKey}`}
                                                        onClick={() =>
                                                            openExceptionDialog({
                                                                kind: 'add_adhoc',
                                                                defaultKind: 'extra',
                                                                prefillDate: col.dateKey,
                                                            })
                                                        }
                                                    >
                                                        <IconPlus size={12} stroke={2.2} aria-hidden="true" />
                                                    </button>
                                                )}
                                            </div>
                                            <div className="csa-week-col__body">
                                                {hasBlocks ? (
                                                    col.blocks.map((block) => {
                                                        const toneClass =
                                                            block.kind === 'regular'
                                                                ? 'is-regular'
                                                                : block.kind === 'off'
                                                                    ? 'is-off'
                                                                    : block.kind === 'makeup'
                                                                        ? 'is-adhoc is-makeup'
                                                                        : 'is-adhoc is-extra';

                                                        if (block.mode === 'preview') {
                                                            return (
                                                                <div
                                                                    key={block.key}
                                                                    className={`csa-week-block is-preview ${toneClass}`}
                                                                    data-block-kind={block.kind}
                                                                >
                                                                    <strong className="csa-week-block__time tc-tabular">
                                                                        {formatTimeRange(block.startMinute, block.durationMinutes)}
                                                                    </strong>
                                                                    <span className="csa-week-block__sub">
                                                                        {block.kind === 'regular'
                                                                            ? `Regular · ${block.durationMinutes}m`
                                                                            : `${block.kind === 'makeup' ? 'Make-up' : 'Extra'} · ${block.durationMinutes}m`}
                                                                    </span>
                                                                    {block.location && (
                                                                        <span className="csa-week-block__loc">
                                                                            {block.location}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            );
                                                        }

                                                        const isPopoverOpen =
                                                            weekPopoverSession?.occurrenceId === block.session.occurrenceId;
                                                        const isMoved =
                                                            block.kind !== 'off' && block.session.exceptionKind === 'moved';
                                                        const blockInner = (
                                                            <>
                                                                <strong className="csa-week-block__time tc-tabular">
                                                                    {formatTimeRange(block.startMinute, block.durationMinutes)}
                                                                </strong>
                                                                <span className="csa-week-block__sub">
                                                                    {block.kind === 'off'
                                                                        ? 'Day off'
                                                                        : block.kind === 'regular'
                                                                            ? `Regular · ${block.durationMinutes}m`
                                                                            : `${block.kind === 'makeup' ? 'Make-up' : 'Extra'} · ${block.durationMinutes}m`}
                                                                </span>
                                                                {(isMoved || block.rollCallSummary) && (
                                                                    <span className="csa-week-block__badges">
                                                                        {isMoved && (
                                                                            <span className="csa-week-block__badge">Moved</span>
                                                                        )}
                                                                        {block.rollCallSummary && (
                                                                            <span className="csa-week-block__badge tc-tabular">
                                                                                ✓ {block.rollCallSummary}
                                                                            </span>
                                                                        )}
                                                                    </span>
                                                                )}
                                                                {block.location && block.kind !== 'off' && (
                                                                    <span className="csa-week-block__loc">
                                                                        {block.location}
                                                                    </span>
                                                                )}
                                                            </>
                                                        );

                                                        if (isArchivedOrDeleted) {
                                                            return (
                                                                <div
                                                                    key={block.key}
                                                                    className={`csa-week-block ${toneClass}`}
                                                                    data-block-kind={block.kind}
                                                                    data-testid={`csa-week-session-${block.session.occurrenceId}`}
                                                                >
                                                                    {blockInner}
                                                                </div>
                                                            );
                                                        }

                                                        return (
                                                            <button
                                                                key={block.key}
                                                                type="button"
                                                                className={`csa-week-block csa-week-block--btn ${toneClass}${isPopoverOpen ? ' is-selected' : ''}`}
                                                                data-block-kind={block.kind}
                                                                data-testid={`csa-week-session-${block.session.occurrenceId}`}
                                                                aria-expanded={isPopoverOpen}
                                                                aria-controls={isPopoverOpen ? weekPopoverId : undefined}
                                                                style={
                                                                    isPopoverOpen
                                                                        ? ({ anchorName: weekPopoverAnchorName } as React.CSSProperties)
                                                                        : undefined
                                                                }
                                                                onClick={(event) =>
                                                                    handleToggleWeekSessionPopover(block.session, event.currentTarget)
                                                                }
                                                            >
                                                                {blockInner}
                                                            </button>
                                                        );
                                                    })
                                                ) : (
                                                    <span className="csa-week-col__empty" aria-label={`${col.full}: no classes`}>
                                                        —
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Anchored Top-Layer TavrixUI Session Quick-Action Popover */}
                        {weekPopoverSession && !isArchivedOrDeleted && !isTimetableDirty && (
                            <div
                                ref={weekPopoverRef}
                                id={weekPopoverId}
                                {...({ popover: 'manual' } as Record<string, string>)}
                                role="group"
                                aria-label="Session actions"
                                className="csa-week-popover"
                                style={weekPopoverStyle}
                                data-testid="csa-week-session-popover"
                            >
                                <div className="csa-week-popover__plate">
                                    <div className="csa-week-popover__head">
                                        <div className="csa-week-popover__summary tc-tabular">
                                            {formatVietnamDate(weekPopoverSession.localDate, {
                                                weekday: 'short',
                                                day: 'numeric',
                                                month: 'short',
                                            })}{' '}
                                            ·{' '}
                                            {formatTimeRange(
                                                weekPopoverSession.startMinute,
                                                weekPopoverSession.durationMinutes,
                                            )}
                                        </div>
                                        <div className="csa-pill-row">
                                            {getSessionStatusPills(weekPopoverSession).map((pill) => (
                                                <span key={pill.label} className={`csa-tag ${pill.tone}`}>
                                                    {pill.label}
                                                </span>
                                            ))}
                                        </div>
                                        {weekPopoverSession.exceptionReason && (
                                            <span className="csa-week-popover__reason">
                                                {weekPopoverSession.exceptionReason}
                                            </span>
                                        )}
                                    </div>

                                    <div className="csa-week-popover__actions">
                                        {weekPopoverSession.canceled || weekPopoverSession.exceptionKind === 'off' ? (
                                            <>
                                                <button
                                                    type="button"
                                                    className="csa-week-popover__btn"
                                                    disabled={exBusy}
                                                    onClick={() => void handleRestoreDayOff(weekPopoverSession)}
                                                >
                                                    <IconRotateClockwise2 size={15} stroke={1.85} aria-hidden="true" />
                                                    <span>Restore Day off</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    className="csa-week-popover__btn"
                                                    disabled={exBusy}
                                                    onClick={() =>
                                                        openExceptionDialog({
                                                            kind: 'add_adhoc',
                                                            defaultKind: 'makeup',
                                                            linkedSession: weekPopoverSession,
                                                            prefillDate: weekPopoverSession.localDate,
                                                        })
                                                    }
                                                >
                                                    <IconCalendarPlus size={15} stroke={1.85} aria-hidden="true" />
                                                    <span>Schedule Make-up…</span>
                                                </button>
                                            </>
                                        ) : (
                                            <>
                                                <button
                                                    type="button"
                                                    className="csa-week-popover__btn"
                                                    onClick={() =>
                                                        openExceptionDialog({
                                                            kind: 'reschedule',
                                                            session: weekPopoverSession,
                                                        })
                                                    }
                                                >
                                                    <IconCalendarTime size={15} stroke={1.85} aria-hidden="true" />
                                                    <span>Reschedule…</span>
                                                </button>
                                                {weekPopoverSession.occurrenceKind === 'regular' ? (
                                                    <button
                                                        type="button"
                                                        className="csa-week-popover__btn"
                                                        onClick={() =>
                                                            openExceptionDialog({
                                                                kind: 'day_off',
                                                                session: weekPopoverSession,
                                                            })
                                                        }
                                                    >
                                                        <IconCalendarOff size={15} stroke={1.85} aria-hidden="true" />
                                                        <span>Mark Day off…</span>
                                                    </button>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        className="csa-week-popover__btn is-danger"
                                                        onClick={() =>
                                                            openExceptionDialog({
                                                                kind: 'cancel_adhoc',
                                                                session: weekPopoverSession,
                                                            })
                                                        }
                                                    >
                                                        <IconTrash size={15} stroke={1.85} aria-hidden="true" />
                                                        <span>Cancel session…</span>
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    className="csa-week-popover__btn is-accent"
                                                    onClick={() => {
                                                        const targetId = weekPopoverSession.occurrenceId;
                                                        closeWeekPopover(false);
                                                        onRequestOccurrenceChange(targetId);
                                                        onRequestViewChange('roll-call');
                                                    }}
                                                >
                                                    <IconArrowRight size={15} stroke={1.9} aria-hidden="true" />
                                                    <span>Take Roll-call</span>
                                                </button>
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                    </section>

                    {/* Bottom (Full Width): Weekly Meeting Times Editor */}
                    <section className="csa-timetable-editor-section" aria-label="Weekly meeting times">
                        <ClassScheduleSlotEditor
                            slots={editSlots}
                            onSlotsChange={(nextSlots) => {
                                setEditSlots(nextSlots);
                                setTimetableError(null);
                                setTimetableSharedConflict(null);
                                setTimetableMakeupInUse(false);
                                timetableOpIdRef.current = createOperationId('sched');
                            }}
                            termState={editTermState}
                            onTermStateChange={(nextTerm) => {
                                setEditTermState(nextTerm);
                                setTimetableError(null);
                                timetableOpIdRef.current = createOperationId('sched');
                            }}
                            disabled={!canEditTimetable || savingTimetable}
                            requireFutureOrTodayStart={false}
                            showTermEditor={isLegacyBootstrap}
                            compact
                            todayKey={todayKey}
                        />

                        {/* Unified Compact Warm-Matte TavrixUI Action Dock */}
                        {canEditTimetable && (() => {
                            const showImpactPill = Boolean(
                                timetablePlanPreview
                                && (isTimetableDirty || isLegacyBootstrap || !timetablePlanPreview.ok),
                            );
                            const baselineRegularTotal =
                                regularSessionSummary.activeCount + regularSessionSummary.canceledCount;
                            let impactText = '';
                            let impactTitle: string | undefined;
                            if (showImpactPill && timetablePlanPreview) {
                                if (timetablePlanPreview.ok) {
                                    const total = timetablePlanPreview.totalRegularCount;
                                    const delta = total - baselineRegularTotal;
                                    const totalUnit = total === 1 ? 'session' : 'sessions';
                                    if (timetablePlanPreview.isLegacyBootstrap || delta === 0) {
                                        impactText = `${total} ${totalUnit}`;
                                    } else {
                                        const deltaUnit = Math.abs(delta) === 1 ? 'session' : 'sessions';
                                        impactText = `${delta > 0 ? '+' : ''}${delta} ${deltaUnit} · ${total} total`;
                                    }
                                    if (timetablePlanPreview.attendanceMigrations.length > 0) {
                                        const migCount = timetablePlanPreview.attendanceMigrations.length;
                                        impactTitle = `${migCount} pre-marked attendance ${migCount === 1 ? 'record' : 'records'} will carry over automatically`;
                                    }
                                } else {
                                    impactText = timetablePlanPreview.message;
                                }
                            }

                            const refYear = todayKey.slice(0, 4);
                            const effectiveDatePillLabel =
                                effectiveFrom === todayKey
                                    ? `From Today (${formatShortDayMonth(effectiveFrom, refYear)})`
                                    : `From ${formatShortDayMonth(effectiveFrom, refYear)}`;

                            return (
                                <div className="csa-timetable-dock" data-testid="csa-timetable-dock">
                                    <div className="csa-timetable-dock__left">
                                        {!isLegacyBootstrap && detail?.term && (
                                            <div className="csa-dock-date-wrap">
                                                <button
                                                    ref={effectiveCalTriggerRef}
                                                    type="button"
                                                    className={`csa-dock-date-trigger${effectiveCalOpen ? ' is-open' : ''}`}
                                                    style={effectiveCalTriggerStyle}
                                                    disabled={savingTimetable}
                                                    aria-expanded={effectiveCalOpen}
                                                    aria-controls={effectiveCalOpen ? effectiveCalPopoverId : undefined}
                                                    data-testid="csa-effective-date-trigger"
                                                    onClick={handleToggleEffectiveCal}
                                                >
                                                    <IconCalendar size={14} stroke={1.85} aria-hidden="true" />
                                                    <span className="tc-tabular">{effectiveDatePillLabel}</span>
                                                    <IconChevronDown size={13} stroke={2} aria-hidden="true" />
                                                </button>

                                                {effectiveCalOpen && (
                                                    <div
                                                        ref={effectiveCalPopoverRef}
                                                        id={effectiveCalPopoverId}
                                                        {...({ popover: 'manual' } as Record<string, string>)}
                                                        role="dialog"
                                                        aria-label="Choose effective start date"
                                                        className="csa-eff-cal-popover"
                                                        style={effectiveCalPopoverStyle}
                                                        data-testid="csa-effective-date-popover"
                                                    >
                                                        <div className="csa-eff-cal__rail">
                                                            <span className="csa-eff-cal__month" data-testid="csa-eff-cal-month">
                                                                {formatMonthHeading(effectiveCalMonthAnchor)}
                                                            </span>
                                                            <div className="csa-eff-cal__nav-group">
                                                                <button
                                                                    type="button"
                                                                    className="csa-eff-cal__nav-btn"
                                                                    aria-label="Previous effective month"
                                                                    disabled={savingTimetable}
                                                                    onClick={() =>
                                                                        setEffectiveCalMonthAnchor((m) =>
                                                                            shiftVietnamMonth(m, -1),
                                                                        )
                                                                    }
                                                                >
                                                                    <IconChevronLeft size={15} stroke={2} aria-hidden="true" />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="csa-eff-cal__nav-btn"
                                                                    aria-label="Next effective month"
                                                                    disabled={savingTimetable}
                                                                    onClick={() =>
                                                                        setEffectiveCalMonthAnchor((m) =>
                                                                            shiftVietnamMonth(m, 1),
                                                                        )
                                                                    }
                                                                >
                                                                    <IconChevronRight size={15} stroke={2} aria-hidden="true" />
                                                                </button>
                                                            </div>
                                                        </div>

                                                        <div className="csa-eff-cal__plate">
                                                            <div className="csa-eff-cal__weekdays" aria-hidden="true">
                                                                {CALENDAR_WEEKDAY_HEADERS.map((wd) => (
                                                                    <span key={wd} className="csa-eff-cal__weekday">
                                                                        {wd}
                                                                    </span>
                                                                ))}
                                                            </div>
                                                            <div
                                                                className="csa-eff-cal__grid"
                                                                role="grid"
                                                                aria-label={formatMonthHeading(effectiveCalMonthAnchor)}
                                                                onKeyDown={handleEffectiveCalKeyDown}
                                                            >
                                                                {effectiveMonthRows.map((row, rowIndex) => (
                                                                    <div
                                                                        key={row[0]?.dayKey ?? `row-${rowIndex}`}
                                                                        className="csa-eff-cal__row"
                                                                        role="row"
                                                                    >
                                                                        {row.map((cell) => {
                                                                            const isOutOfTerm =
                                                                                cell.dayKey < effectiveMinDate
                                                                                || cell.dayKey > effectiveMaxDate;
                                                                            const isSelected = cell.dayKey === effectiveFrom;
                                                                            const isFocusable =
                                                                                !isOutOfTerm
                                                                                && cell.dayKey === effectiveActiveFocusKey;
                                                                            return (
                                                                                <div
                                                                                    key={cell.dayKey}
                                                                                    className="csa-eff-cal__cell"
                                                                                    role="gridcell"
                                                                                    aria-selected={isSelected}
                                                                                >
                                                                                    <button
                                                                                        ref={(node) => {
                                                                                            if (node) {
                                                                                                effectiveCalDayRefs.current.set(
                                                                                                    cell.dayKey,
                                                                                                    node,
                                                                                                );
                                                                                            } else {
                                                                                                effectiveCalDayRefs.current.delete(
                                                                                                    cell.dayKey,
                                                                                                );
                                                                                            }
                                                                                        }}
                                                                                        type="button"
                                                                                        disabled={isOutOfTerm || savingTimetable}
                                                                                        tabIndex={isFocusable ? 0 : -1}
                                                                                        data-day-key={cell.dayKey}
                                                                                        data-testid={`csa-eff-cal-day-${cell.dayKey}`}
                                                                                        aria-label={formatVietnamDate(
                                                                                            cell.dayKey,
                                                                                            {
                                                                                                weekday: 'long',
                                                                                                month: 'long',
                                                                                                day: 'numeric',
                                                                                                year: 'numeric',
                                                                                            },
                                                                                        )}
                                                                                        className={[
                                                                                            'csa-eff-cal__day',
                                                                                            !cell.isCurrentMonth ? 'is-outside' : '',
                                                                                            cell.isToday ? 'is-today' : '',
                                                                                            isSelected ? 'is-selected' : '',
                                                                                        ]
                                                                                            .filter(Boolean)
                                                                                            .join(' ')}
                                                                                        onClick={() =>
                                                                                            handlePickEffectiveDate(cell.dayKey)
                                                                                        }
                                                                                    >
                                                                                        <span className="tc-tabular">
                                                                                            {cell.dayNumber}
                                                                                        </span>
                                                                                    </button>
                                                                                </div>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        </div>

                                                        <div className="csa-eff-cal__footer">
                                                            <span className="csa-eff-cal__hint tc-tabular">
                                                                {formatShortDayMonth(effectiveMinDate, refYear)} –{' '}
                                                                {formatShortDayMonth(effectiveMaxDate, refYear)}
                                                            </span>
                                                            <div className="csa-eff-cal__footer-actions">
                                                                {todayKey >= effectiveMinDate
                                                                    && todayKey <= effectiveMaxDate
                                                                    && effectiveFrom !== todayKey && (
                                                                    <button
                                                                        type="button"
                                                                        className="csa-eff-cal__action"
                                                                        onClick={() => handlePickEffectiveDate(todayKey)}
                                                                    >
                                                                        Today
                                                                    </button>
                                                                )}
                                                                <button
                                                                    type="button"
                                                                    className="csa-eff-cal__action"
                                                                    onClick={() => closeEffectiveCal(true)}
                                                                >
                                                                    Close
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        <label className="csa-checkbox csa-timetable-dock__notify">
                                            <input
                                                type="checkbox"
                                                checked={timetableNotify}
                                                disabled={savingTimetable}
                                                onChange={(e) => setTimetableNotify(e.currentTarget.checked)}
                                            />
                                            <span>Notify students</span>
                                        </label>
                                    </div>

                                    <div className="csa-timetable-dock__right">
                                        {showImpactPill && timetablePlanPreview && (
                                            <span
                                                className={`csa-dock-delta-pill tc-tabular${timetablePlanPreview.ok ? '' : ' is-error'}`}
                                                role="status"
                                                title={impactTitle}
                                                data-testid="td-change-summary"
                                            >
                                                <span>{impactText}</span>
                                                {timetablePlanPreview.ok
                                                    && timetablePlanPreview.attendanceMigrations.length > 0 && (
                                                    <span className="csa-dock-delta-pill__sub">
                                                        · {timetablePlanPreview.attendanceMigrations.length} carried over
                                                    </span>
                                                )}
                                            </span>
                                        )}

                                        {!isLegacyBootstrap && isTimetableDirty && (
                                            <button
                                                type="button"
                                                className="tc-btn csa-timetable-reset-btn"
                                                disabled={savingTimetable}
                                                data-testid="tc-bulk-reset-edits"
                                                onClick={handleResetTimetableEdits}
                                            >
                                                <IconRotate2 size={14} stroke={1.85} aria-hidden="true" />
                                                <span>Reset edits</span>
                                            </button>
                                        )}

                                        <button
                                            type="button"
                                            className="tc-btn is-primary"
                                            disabled={
                                                savingTimetable
                                                || (!isLegacyBootstrap && !isTimetableDirty)
                                                || (isLegacyBootstrap && !bootstrapPreview?.ok)
                                                || Boolean(timetablePlanPreview && !timetablePlanPreview.ok)
                                            }
                                            data-testid="csa-save-timetable-btn"
                                            onClick={() => void handleSaveTimetable()}
                                        >
                                            {savingTimetable
                                                ? 'Saving...'
                                                : isLegacyBootstrap
                                                    ? 'Save timetable'
                                                    : 'Update timetable'}
                                        </button>
                                    </div>
                                </div>
                            );
                        })()}
                    </section>
                </div>
            )}

            {/* SUB-VIEW 3: ATTENDANCE LEDGER + CSV */}
            {view === 'attendance' && (
                <div className="csa-ledger-view" data-testid="csa-attendance-view">
                    <div className="csa-ledger-summary">
                        <div className="csa-ledger-summary__stats tc-tabular">
                            <span className="csa-ledger-rate" data-testid="csa-ledger-rate">
                                {ledger?.summary.rateLabel ?? '—'}
                            </span>
                            <span className="csa-count-pill is-present">
                                Present {ledger?.summary.present ?? 0}
                            </span>
                            <span className="csa-count-pill is-late">
                                Late {ledger?.summary.late ?? 0}
                            </span>
                            <span className="csa-count-pill is-absent">
                                Absent {ledger?.summary.absent ?? 0}
                            </span>
                            <span className="csa-count-pill is-excused">
                                Excused {ledger?.summary.excused ?? 0}
                            </span>
                        </div>
                        <button
                            type="button"
                            className="tc-btn"
                            disabled={!ledger || (ledger.students.length === 0 && ledger.sessions.length === 0)}
                            data-testid="csa-export-csv-btn"
                            onClick={handleExportCsv}
                        >
                            <IconDownload size={15} stroke={1.85} aria-hidden="true" />
                            <span>Export CSV</span>
                        </button>
                    </div>

                    {!ledger || ledger.students.length === 0 ? (
                        <TeacherStateBlock
                            variant="empty"
                            title="No attendance records yet"
                            detail="Take roll-call on a session to populate the class attendance ledger."
                            actionLabel={sessions.length > 0 ? 'Go to Roll-call' : undefined}
                            onAction={sessions.length > 0 ? () => onRequestViewChange('roll-call') : undefined}
                        />
                    ) : (
                        <>
                            {/* Desktop >= 700px sticky Student-column table */}
                            <div
                                className="csa-ledger-table-wrap"
                                tabIndex={0}
                                role="region"
                                aria-label="Class attendance ledger"
                            >
                                <table className="csa-ledger-table">
                                    <thead>
                                        <tr>
                                            <th scope="col" className="csa-sticky-col">Student</th>
                                            <th scope="col">Rate</th>
                                            <th scope="col">P / L / A / E</th>
                                            {ledger.sessions.map((session) => (
                                                <th key={session.occurrenceId} scope="col" className="csa-session-col">
                                                    <button
                                                        type="button"
                                                        className="csa-col-jump"
                                                        onClick={() => {
                                                            onRequestOccurrenceChange(session.occurrenceId);
                                                            onRequestViewChange('roll-call');
                                                        }}
                                                    >
                                                        <span>
                                                            {formatVietnamDate(session.localDate, {
                                                                month: 'short',
                                                                day: 'numeric',
                                                            })}
                                                        </span>
                                                        <small className="tc-tabular">
                                                            {minuteToTimeString(session.startMinute)}
                                                            {session.canceled ? ' · Off' : ''}
                                                        </small>
                                                    </button>
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {ledger.students.map((student) => (
                                            <tr key={student.studentId}>
                                                <th scope="row" className="csa-sticky-col">
                                                    <span className="csa-ledger-student">
                                                        <span>{student.name}</span>
                                                        {student.isFormer && (
                                                            <span className="csa-former-badge">Former</span>
                                                        )}
                                                    </span>
                                                </th>
                                                <td className="tc-tabular csa-ledger-rate-cell">
                                                    {student.stats.rateLabel}
                                                </td>
                                                <td className="tc-tabular csa-ledger-plae-cell">
                                                    {student.stats.present}/{student.stats.late}/{student.stats.absent}/{student.stats.excused}
                                                </td>
                                                {ledger.sessions.map((session) => {
                                                    const rec = student.recordsByOccurrenceId[session.occurrenceId];
                                                    const statusTone = session.canceled
                                                        ? 'is-off'
                                                        : rec?.status
                                                            ? `is-${rec.status}`
                                                            : 'is-unmarked';
                                                    return (
                                                        <td key={session.occurrenceId} className="csa-ledger-cell">
                                                            <span
                                                                className={`csa-cell-pill ${statusTone}`}
                                                                title={rec?.note ? `${formatStatusBadgeText(rec.status, session.canceled)}: ${rec.note}` : undefined}
                                                            >
                                                                {formatStatusBadgeText(rec?.status, session.canceled)}
                                                            </span>
                                                        </td>
                                                    );
                                                })}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile < 700px tap-to-expand summary cards */}
                            <ul className="csa-ledger-cards" role="list" data-testid="csa-ledger-mobile-cards">
                                {ledger.students.map((student) => {
                                    const expanded = Boolean(expandedStudentIds[student.studentId]);
                                    return (
                                        <li key={student.studentId} className="csa-ledger-card">
                                            <button
                                                type="button"
                                                className="csa-ledger-card__head"
                                                aria-expanded={expanded}
                                                onClick={() =>
                                                    setExpandedStudentIds((prev) => ({
                                                        ...prev,
                                                        [student.studentId]: !expanded,
                                                    }))
                                                }
                                            >
                                                <span className="csa-ledger-card__identity">
                                                    <strong>{student.name}</strong>
                                                    {student.isFormer && (
                                                        <span className="csa-former-badge">Former</span>
                                                    )}
                                                </span>
                                                <span className="csa-ledger-card__right tc-tabular">
                                                    <span className="csa-ledger-card__rate">
                                                        {student.stats.rateLabel}
                                                    </span>
                                                    {expanded ? (
                                                        <IconChevronUp size={15} stroke={1.85} aria-hidden="true" />
                                                    ) : (
                                                        <IconChevronDown size={15} stroke={1.85} aria-hidden="true" />
                                                    )}
                                                </span>
                                            </button>
                                            <div className="csa-ledger-card__totals tc-tabular">
                                                <span>P {student.stats.present}</span>
                                                <span>L {student.stats.late}</span>
                                                <span>A {student.stats.absent}</span>
                                                <span>E {student.stats.excused}</span>
                                            </div>
                                            {expanded && (
                                                <ul className="csa-ledger-card__sessions" role="list">
                                                    {ledger.sessions.map((session) => {
                                                        const rec = student.recordsByOccurrenceId[session.occurrenceId];
                                                        const tone = session.canceled
                                                            ? 'is-off'
                                                            : rec?.status
                                                                ? `is-${rec.status}`
                                                                : 'is-unmarked';
                                                        return (
                                                            <li key={session.occurrenceId} className="csa-ledger-card__session">
                                                                <span className="tc-tabular">
                                                                    {formatVietnamDate(session.localDate, {
                                                                        weekday: 'short',
                                                                        month: 'short',
                                                                        day: 'numeric',
                                                                    })}{' '}
                                                                    · {minuteToTimeString(session.startMinute)}
                                                                </span>
                                                                <span className={`csa-cell-pill ${tone}`}>
                                                                    {formatStatusBadgeText(rec?.status, session.canceled)}
                                                                </span>
                                                            </li>
                                                        );
                                                    })}
                                                </ul>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </>
                    )}
                </div>
            )}

            {/* EXCEPTION DIALOGS (NativeDialog opened strictly AFTER popover is closed) */}
            <NativeDialog
                opened={exceptionDialog.kind === 'day_off'}
                onClose={() => !exBusy && setExceptionDialog({ kind: 'closed' })}
                title="Mark Day off"
                subtitle={
                    exceptionDialog.kind === 'day_off'
                        ? `${formatVietnamDate(exceptionDialog.session.localDate, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · ${formatTimeRange(exceptionDialog.session.startMinute, exceptionDialog.session.durationMinutes)}`
                        : undefined
                }
                size="sm"
                busy={exBusy}
                className="teacher-modal-dialog"
                footerEndAligned
                footer={
                    <div className="teacher-confirm-dialog__actions">
                        <button
                            type="button"
                            className="teacher-confirm-dialog__btn"
                            disabled={exBusy}
                            onClick={() => setExceptionDialog({ kind: 'closed' })}
                        >
                            Cancel
                        </button>
                        {exSharedConflict ? (
                            <button
                                type="button"
                                className="teacher-confirm-dialog__btn is-primary"
                                disabled={exBusy}
                                onClick={() => void handleSubmitExceptionDialog(true)}
                            >
                                {exBusy ? 'Saving...' : 'Continue anyway'}
                            </button>
                        ) : (
                            <button
                                type="button"
                                className="teacher-confirm-dialog__btn is-danger"
                                disabled={exBusy}
                                onClick={() => void handleSubmitExceptionDialog(false)}
                            >
                                {exBusy ? 'Saving...' : 'Confirm Day off'}
                            </button>
                        )}
                    </div>
                }
            >
                <div className="csa-dialog-body">
                    {exError && (
                        <div className={exSharedConflict ? 'tc-reuse-conflict-banner' : 'tc-dialog-alert'} role="alert">
                            <IconAlertCircle size={15} stroke={1.85} aria-hidden="true" />
                            <span>{exError}</span>
                        </div>
                    )}
                    <div className="csa-dialog-field">
                        <label htmlFor={`${idPrefix}-dayoff-reason`}>Reason (optional)</label>
                        <input
                            id={`${idPrefix}-dayoff-reason`}
                            ref={setNativeDialogAutofocus}
                            type="text"
                            maxLength={200}
                            placeholder="e.g. Public holiday"
                            value={exReason}
                            disabled={exBusy}
                            onChange={(e) => setExReason(e.currentTarget.value)}
                        />
                    </div>
                    <label className="csa-checkbox">
                        <input
                            type="checkbox"
                            checked={exAddPairedMakeup}
                            disabled={exBusy}
                            onChange={(e) => setExAddPairedMakeup(e.currentTarget.checked)}
                        />
                        <span>Schedule a paired make-up session</span>
                    </label>
                    {exAddPairedMakeup && (
                        <div className="csa-dialog-grid">
                            <div className="csa-dialog-field">
                                <label htmlFor={`${idPrefix}-makeup-date`}>Make-up date</label>
                                <input
                                    id={`${idPrefix}-makeup-date`}
                                    type="date"
                                    value={exMakeupDate}
                                    disabled={exBusy}
                                    onChange={(e) => setExMakeupDate(e.currentTarget.value)}
                                />
                            </div>
                            <div className="csa-dialog-field">
                                <label htmlFor={`${idPrefix}-makeup-time`}>Start time</label>
                                <input
                                    id={`${idPrefix}-makeup-time`}
                                    type="time"
                                    value={exMakeupStartTime}
                                    disabled={exBusy}
                                    onChange={(e) => setExMakeupStartTime(e.currentTarget.value)}
                                />
                            </div>
                            <div className="csa-dialog-field">
                                <label htmlFor={`${idPrefix}-makeup-dur`}>Duration</label>
                                <select
                                    id={`${idPrefix}-makeup-dur`}
                                    value={String(exMakeupDuration)}
                                    disabled={exBusy}
                                    onChange={(e) => setExMakeupDuration(Number(e.currentTarget.value))}
                                >
                                    {DURATION_CHOICES.map((m) => (
                                        <option key={m} value={String(m)}>{m} min</option>
                                    ))}
                                </select>
                            </div>
                        </div>
                    )}
                    <label className="csa-checkbox">
                        <input
                            type="checkbox"
                            checked={exNotifyStudents}
                            disabled={exBusy}
                            onChange={(e) => setExNotifyStudents(e.currentTarget.checked)}
                        />
                        <span>Notify students in app</span>
                    </label>
                </div>
            </NativeDialog>

            {/* Restore Day off with active linked make-up (409 MAKEUP_IN_USE) */}
            <NativeDialog
                opened={exceptionDialog.kind === 'restore_makeup_in_use'}
                onClose={() => !exBusy && setExceptionDialog({ kind: 'closed' })}
                title="Linked make-up session is active"
                size="sm"
                busy={exBusy}
                className="teacher-modal-dialog"
                footerEndAligned
                footer={
                    <div className="teacher-confirm-dialog__actions">
                        <button
                            type="button"
                            className="teacher-confirm-dialog__btn"
                            disabled={exBusy}
                            onClick={() => setExceptionDialog({ kind: 'closed' })}
                        >
                            Cancel
                        </button>
                        {exceptionDialog.kind === 'restore_makeup_in_use' && (
                            <button
                                type="button"
                                className="teacher-confirm-dialog__btn is-primary"
                                disabled={exBusy}
                                onClick={() =>
                                    void handleRestoreDayOff(exceptionDialog.session, {
                                        keepMakeup: true,
                                        override: Boolean(exSharedConflict),
                                    })
                                }
                            >
                                {exBusy ? 'Restoring...' : exSharedConflict ? 'Restore anyway' : 'Keep make-up & restore'}
                            </button>
                        )}
                    </div>
                }
            >
                <div className="csa-dialog-body">
                    <p className="teacher-confirm-dialog__message">
                        {exceptionDialog.kind === 'restore_makeup_in_use' ? exceptionDialog.message : ''}
                    </p>
                </div>
            </NativeDialog>

            {/* Reschedule dialog */}
            <NativeDialog
                opened={exceptionDialog.kind === 'reschedule'}
                onClose={() => !exBusy && setExceptionDialog({ kind: 'closed' })}
                title="Reschedule session"
                size="sm"
                busy={exBusy}
                className="teacher-modal-dialog"
                footerEndAligned
                footer={
                    <div className="teacher-confirm-dialog__actions">
                        <button
                            type="button"
                            className="teacher-confirm-dialog__btn"
                            disabled={exBusy}
                            onClick={() => setExceptionDialog({ kind: 'closed' })}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="teacher-confirm-dialog__btn is-primary"
                            disabled={exBusy}
                            onClick={() => void handleSubmitExceptionDialog(Boolean(exSharedConflict))}
                        >
                            {exBusy ? 'Saving...' : exSharedConflict ? 'Continue anyway' : 'Save new time'}
                        </button>
                    </div>
                }
            >
                <div className="csa-dialog-body">
                    {exError && (
                        <div className={exSharedConflict ? 'tc-reuse-conflict-banner' : 'tc-dialog-alert'} role="alert">
                            <IconAlertCircle size={15} stroke={1.85} aria-hidden="true" />
                            <span>{exError}</span>
                        </div>
                    )}
                    <div className="csa-dialog-grid">
                        <div className="csa-dialog-field">
                            <label htmlFor={`${idPrefix}-resched-date`}>Date</label>
                            <input
                                id={`${idPrefix}-resched-date`}
                                ref={setNativeDialogAutofocus}
                                type="date"
                                value={exLocalDate}
                                disabled={exBusy}
                                onChange={(e) => setExLocalDate(e.currentTarget.value)}
                            />
                        </div>
                        <div className="csa-dialog-field">
                            <label htmlFor={`${idPrefix}-resched-time`}>Start time</label>
                            <input
                                id={`${idPrefix}-resched-time`}
                                type="time"
                                value={exStartTime}
                                disabled={exBusy}
                                onChange={(e) => setExStartTime(e.currentTarget.value)}
                            />
                        </div>
                        <div className="csa-dialog-field">
                            <label htmlFor={`${idPrefix}-resched-dur`}>Duration</label>
                            <select
                                id={`${idPrefix}-resched-dur`}
                                value={String(exDuration)}
                                disabled={exBusy}
                                onChange={(e) => setExDuration(Number(e.currentTarget.value))}
                            >
                                {DURATION_CHOICES.map((m) => (
                                    <option key={m} value={String(m)}>{m} min</option>
                                ))}
                            </select>
                        </div>
                    </div>
                    <div className="csa-dialog-field">
                        <label htmlFor={`${idPrefix}-resched-reason`}>Reason (optional)</label>
                        <input
                            id={`${idPrefix}-resched-reason`}
                            type="text"
                            maxLength={200}
                            value={exReason}
                            disabled={exBusy}
                            onChange={(e) => setExReason(e.currentTarget.value)}
                        />
                    </div>
                    <label className="csa-checkbox">
                        <input
                            type="checkbox"
                            checked={exNotifyStudents}
                            disabled={exBusy}
                            onChange={(e) => setExNotifyStudents(e.currentTarget.checked)}
                        />
                        <span>Notify students in app</span>
                    </label>
                </div>
            </NativeDialog>

            {/* Add Extra / Make-up dialog */}
            <NativeDialog
                opened={exceptionDialog.kind === 'add_adhoc'}
                onClose={() => !exBusy && setExceptionDialog({ kind: 'closed' })}
                title="Add Extra or Make-up session"
                size="sm"
                busy={exBusy}
                className="teacher-modal-dialog"
                footerEndAligned
                footer={
                    <div className="teacher-confirm-dialog__actions">
                        <button
                            type="button"
                            className="teacher-confirm-dialog__btn"
                            disabled={exBusy}
                            onClick={() => setExceptionDialog({ kind: 'closed' })}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="teacher-confirm-dialog__btn is-primary"
                            disabled={exBusy}
                            onClick={() => void handleSubmitExceptionDialog(Boolean(exSharedConflict))}
                        >
                            {exBusy ? 'Adding...' : exSharedConflict ? 'Add anyway' : 'Add session'}
                        </button>
                    </div>
                }
            >
                <div className="csa-dialog-body">
                    {exError && (
                        <div className={exSharedConflict ? 'tc-reuse-conflict-banner' : 'tc-dialog-alert'} role="alert">
                            <IconAlertCircle size={15} stroke={1.85} aria-hidden="true" />
                            <span>{exError}</span>
                        </div>
                    )}
                    <div className="csa-kind-toggle" role="group" aria-label="Session type">
                        <button
                            type="button"
                            className={`tc-preset-btn${exAdhocKind === 'extra' ? ' is-selected' : ''}`}
                            aria-pressed={exAdhocKind === 'extra'}
                            disabled={exBusy}
                            onClick={() => setExAdhocKind('extra')}
                        >
                            Extra session
                        </button>
                        <button
                            type="button"
                            className={`tc-preset-btn${exAdhocKind === 'makeup' ? ' is-selected' : ''}`}
                            aria-pressed={exAdhocKind === 'makeup'}
                            disabled={exBusy}
                            onClick={() => setExAdhocKind('makeup')}
                        >
                            Make-up session
                        </button>
                    </div>
                    <div className="csa-dialog-grid">
                        <div className="csa-dialog-field">
                            <label htmlFor={`${idPrefix}-adhoc-date`}>Date</label>
                            <input
                                id={`${idPrefix}-adhoc-date`}
                                ref={setNativeDialogAutofocus}
                                type="date"
                                value={exLocalDate}
                                disabled={exBusy}
                                onChange={(e) => setExLocalDate(e.currentTarget.value)}
                            />
                        </div>
                        <div className="csa-dialog-field">
                            <label htmlFor={`${idPrefix}-adhoc-time`}>Start time</label>
                            <input
                                id={`${idPrefix}-adhoc-time`}
                                type="time"
                                value={exStartTime}
                                disabled={exBusy}
                                onChange={(e) => setExStartTime(e.currentTarget.value)}
                            />
                        </div>
                        <div className="csa-dialog-field">
                            <label htmlFor={`${idPrefix}-adhoc-dur`}>Duration</label>
                            <select
                                id={`${idPrefix}-adhoc-dur`}
                                value={String(exDuration)}
                                disabled={exBusy}
                                onChange={(e) => setExDuration(Number(e.currentTarget.value))}
                            >
                                {DURATION_CHOICES.map((m) => (
                                    <option key={m} value={String(m)}>{m} min</option>
                                ))}
                            </select>
                        </div>
                    </div>
                    <div className="csa-dialog-field">
                        <label htmlFor={`${idPrefix}-adhoc-title`}>Title (optional)</label>
                        <input
                            id={`${idPrefix}-adhoc-title`}
                            type="text"
                            maxLength={140}
                            placeholder={classData.name}
                            value={exTitle}
                            disabled={exBusy}
                            onChange={(e) => setExTitle(e.currentTarget.value)}
                        />
                    </div>
                    <label className="csa-checkbox">
                        <input
                            type="checkbox"
                            checked={exNotifyStudents}
                            disabled={exBusy}
                            onChange={(e) => setExNotifyStudents(e.currentTarget.checked)}
                        />
                        <span>Notify students in app</span>
                    </label>
                </div>
            </NativeDialog>

            {/* Cancel ad-hoc session dialog */}
            <NativeDialog
                opened={exceptionDialog.kind === 'cancel_adhoc'}
                onClose={() => !exBusy && setExceptionDialog({ kind: 'closed' })}
                title="Cancel session"
                size="sm"
                busy={exBusy}
                className="teacher-modal-dialog"
                footerEndAligned
                footer={
                    <div className="teacher-confirm-dialog__actions">
                        <button
                            type="button"
                            className="teacher-confirm-dialog__btn"
                            disabled={exBusy}
                            onClick={() => setExceptionDialog({ kind: 'closed' })}
                        >
                            Keep session
                        </button>
                        <button
                            type="button"
                            className="teacher-confirm-dialog__btn is-danger"
                            disabled={exBusy}
                            onClick={() => void handleSubmitExceptionDialog(false)}
                        >
                            {exBusy ? 'Canceling...' : 'Cancel session'}
                        </button>
                    </div>
                }
            >
                <div className="csa-dialog-body">
                    {exError && (
                        <div className="tc-dialog-alert" role="alert">
                            <IconAlertCircle size={15} stroke={1.85} aria-hidden="true" />
                            <span>{exError}</span>
                        </div>
                    )}
                    {exceptionDialog.kind === 'cancel_adhoc' && (
                        <p className="teacher-confirm-dialog__message">
                            Cancel the {exceptionDialog.session.occurrenceKind === 'makeup' ? 'make-up' : 'extra'} session on{' '}
                            <strong>
                                {formatVietnamDate(exceptionDialog.session.localDate, {
                                    weekday: 'short',
                                    month: 'short',
                                    day: 'numeric',
                                })}
                            </strong>{' '}
                            ({formatTimeRange(exceptionDialog.session.startMinute, exceptionDialog.session.durationMinutes)})?
                        </p>
                    )}
                    <label className="csa-checkbox">
                        <input
                            type="checkbox"
                            checked={exNotifyStudents}
                            disabled={exBusy}
                            onChange={(e) => setExNotifyStudents(e.currentTarget.checked)}
                        />
                        <span>Notify students in app</span>
                    </label>
                </div>
            </NativeDialog>
        </div>
    );
};
