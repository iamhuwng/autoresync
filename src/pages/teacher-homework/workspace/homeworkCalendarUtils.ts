import {
    getEffectiveHomeworkDueDate,
    isStudentExemptedFromHomework,
} from '../../../services/homeworkManager';
import { isBookHomeworkCompatibilityProjection } from '../../../services/book-homework/bookHomeworkCompatibilityProjection.service';
import type {
    HomeworkAssignment,
    HomeworkSubmission,
} from '../../../types/homework.types';

export const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh';
export const DAY_IN_MS = 24 * 60 * 60 * 1000;

export interface CalendarCell {
    readonly dayKey: string;
    readonly dayNumber: number;
    readonly isCurrentMonth: boolean;
    readonly isToday: boolean;
    readonly isInSelectedWeek: boolean;
}

export interface DayWorkloadSummary {
    readonly dayKey: string;
    readonly dueCount: number;
    readonly overdueCount: number;
    readonly closingSoonCount: number;
    readonly completedCount: number;
    readonly totalAssigned: number;
    readonly totalSubmitted: number;
}

export interface AssignmentMetrics {
    readonly totalAssigned: number;
    readonly uniqueSubmitted: number;
    readonly inProgress: number;
    readonly pendingReview: number;
    readonly notStarted: number;
    readonly exempted: number;
    readonly lateCount: number;
    readonly completionRate: number;
    readonly averageScore: number | null;
    readonly highestScore: number | null;
    readonly lowestScore: number | null;
    readonly hydrated: boolean;
}

export interface RecipientPresentation {
    readonly kind: 'class' | 'students' | 'group' | 'course';
    readonly label: string;
    readonly monogram: string;
    readonly tone: 'sage' | 'sand' | 'slate';
    readonly count: number;
    readonly studentNames: readonly string[];
}

export interface HumanStatusPresentation {
    readonly label: string;
    readonly tone: 'sage' | 'warm' | 'red' | 'neutral';
    readonly liveDot?: boolean;
}

const vnDayKeyFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: VIETNAM_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
});

const vnTimeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: VIETNAM_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
});

const vnShortDateFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: VIETNAM_TIME_ZONE,
    month: 'short',
    day: 'numeric',
});

const vnShortDateTimeFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: VIETNAM_TIME_ZONE,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
});

const vnFullDayHeadingFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: VIETNAM_TIME_ZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
});

const vnMonthYearFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: VIETNAM_TIME_ZONE,
    month: 'long',
    year: 'numeric',
});

export function normalizeVietnamese(value: string): string {
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'd')
        .toLowerCase()
        .trim();
}

/** Returns true for identifier-shaped values that should never be shown as a student name. */
export function isLikelyRawId(value: string): boolean {
    const trimmed = value.trim();
    return trimmed.length >= 20 && /^[A-Za-z0-9_-]+$/.test(trimmed);
}

export function resolveReadableStudentName(
    studentId: string,
    candidates: Array<string | undefined | null>,
): string {
    for (const candidate of candidates) {
        const name = candidate?.trim();
        if (name && name !== studentId && !isLikelyRawId(name)) return name;
    }
    return 'Student';
}

export function toVietnamDayKey(timestamp: number): string {
    const parts = vnDayKeyFormatter.formatToParts(new Date(timestamp));
    const year = parts.find((part) => part.type === 'year')?.value ?? '2026';
    const month = parts.find((part) => part.type === 'month')?.value ?? '01';
    const day = parts.find((part) => part.type === 'day')?.value ?? '01';
    return `${year}-${month}-${day}`;
}

export function getTodayVietnamDayKey(now = Date.now()): string {
    return toVietnamDayKey(now);
}

/** Parse YYYY-MM-DD as noon UTC+7 (05:00 UTC) so calendar arithmetic is DST/offset safe. */
export function dayKeyToUtcNoon(dayKey: string): Date {
    const [yearRaw, monthRaw, dayRaw] = dayKey.split('-');
    const year = Number(yearRaw) || 2026;
    const month = (Number(monthRaw) || 1) - 1;
    const day = Number(dayRaw) || 1;
    return new Date(Date.UTC(year, month, day, 5, 0, 0));
}

export function shiftVietnamDayKey(dayKey: string, deltaDays: number): string {
    const date = dayKeyToUtcNoon(dayKey);
    date.setUTCDate(date.getUTCDate() + deltaDays);
    return toVietnamDayKey(date.getTime());
}

export function getMondayOfWeek(dayKey: string): string {
    const date = dayKeyToUtcNoon(dayKey);
    // 0 = Sun, 1 = Mon ... 6 = Sat
    const dayOfWeek = date.getUTCDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    return shiftVietnamDayKey(dayKey, diffToMonday);
}

export function formatVietnamFullDayHeading(dayKey: string): string {
    return vnFullDayHeadingFormatter.format(dayKeyToUtcNoon(dayKey));
}

export function formatVietnamMonthYear(dayKey: string): string {
    return vnMonthYearFormatter.format(dayKeyToUtcNoon(dayKey));
}

export function formatVietnamTime(timestamp: number): string {
    return vnTimeFormatter.format(new Date(timestamp));
}

export function formatVietnamShortDate(timestamp: number): string {
    return vnShortDateFormatter.format(new Date(timestamp));
}

export function formatVietnamShortDateTime(timestamp: number): string {
    return vnShortDateTimeFormatter.format(new Date(timestamp));
}

export function formatRelativeDueHint(dueDate: number, now = Date.now()): string {
    const diff = dueDate - now;
    const absHours = Math.max(1, Math.round(Math.abs(diff) / (60 * 60 * 1000)));
    const absDays = Math.max(1, Math.round(Math.abs(diff) / DAY_IN_MS));

    if (diff < 0) {
        if (absHours < 24) return `${absHours}h overdue`;
        return `${absDays}d overdue`;
    }
    if (absHours < 24) return `In ${absHours}h`;
    if (absDays === 1) return 'Tomorrow';
    return `In ${absDays} days`;
}

/**
 * Builds a real Mon–Sun calendar grid (3 weeks on compact/week focus or full month matrix).
 * Uses 42 or 35 cells covering the month of `selectedDayKey`, with the active week banded.
 */
export function buildCalendarMonthGrid(
    selectedDayKey: string,
    todayDayKey: string,
): readonly CalendarCell[] {
    const selectedDate = dayKeyToUtcNoon(selectedDayKey);
    const year = selectedDate.getUTCFullYear();
    const month = selectedDate.getUTCMonth();

    const firstOfMonth = new Date(Date.UTC(year, month, 1, 5, 0, 0));
    const firstKey = toVietnamDayKey(firstOfMonth.getTime());
    const gridStartKey = getMondayOfWeek(firstKey);

    const lastOfMonth = new Date(Date.UTC(year, month + 1, 0, 5, 0, 0));
    const totalMonthDays = lastOfMonth.getUTCDate();
    const firstDow = firstOfMonth.getUTCDay();
    const leadingDays = firstDow === 0 ? 6 : firstDow - 1;
    const totalCells = leadingDays + totalMonthDays > 35 ? 42 : 35;

    const selectedWeekMonday = getMondayOfWeek(selectedDayKey);
    const selectedWeekSet = new Set<string>();
    for (let i = 0; i < 7; i += 1) {
        selectedWeekSet.add(shiftVietnamDayKey(selectedWeekMonday, i));
    }

    const cells: CalendarCell[] = [];
    for (let offset = 0; offset < totalCells; offset += 1) {
        const dayKey = shiftVietnamDayKey(gridStartKey, offset);
        const cellDate = dayKeyToUtcNoon(dayKey);
        cells.push({
            dayKey,
            dayNumber: cellDate.getUTCDate(),
            isCurrentMonth: cellDate.getUTCMonth() === month && cellDate.getUTCFullYear() === year,
            isToday: dayKey === todayDayKey,
            isInSelectedWeek: selectedWeekSet.has(dayKey),
        });
    }

    return cells;
}

export function isAssignmentActiveOrOverdue(homework: HomeworkAssignment): boolean {
    return !homework.archived && homework.status !== 'closed';
}

export function isAssignmentOverdueWithRemainingWork(
    homework: HomeworkAssignment,
    now = Date.now(),
    hydratedMetrics?: AssignmentMetrics,
): boolean {
    if (homework.archived || homework.status === 'closed' || homework.status === 'draft') {
        return false;
    }
    const isPastDue = homework.status === 'past_due' || homework.scheduling.dueDate < now;
    if (!isPastDue) {
        return false;
    }
    if (hydratedMetrics) {
        return hydratedMetrics.totalAssigned === 0
            || hydratedMetrics.uniqueSubmitted < hydratedMetrics.totalAssigned;
    }
    const total = homework.stats?.totalAssigned ?? 0;
    const submitted = Math.min(homework.stats?.submitted ?? 0, total);
    return total === 0 || submitted < total;
}

export function filterHomeworkForInspectedStudent(
    allHomework: readonly HomeworkAssignment[],
    student: { studentId: string; classId?: string },
    scope: 'context' | 'all' = 'context',
): HomeworkAssignment[] {
    const visible = allHomework.filter((hw) => !hw.archived);
    if (scope === 'context' && student.classId) {
        return visible.filter((hw) => hw.target.type === 'class' && hw.target.classId === student.classId);
    }
    return visible.filter((hw) => {
        if (hw.target.type === 'class') return Boolean(student.classId && hw.target.classId === student.classId);
        if (hw.target.type === 'students' || hw.target.type === 'group') {
            return hw.target.studentIds.includes(student.studentId);
        }
        return false;
    });
}

export function getAssignmentDueSubLabel(
    homework: HomeworkAssignment,
    metrics: AssignmentMetrics,
    now = Date.now(),
): { text: string; tone: 'red' | 'warm' | 'sage' | 'muted' } {
    if (metrics.totalAssigned > 0 && metrics.uniqueSubmitted >= metrics.totalAssigned) {
        return { text: 'All submitted', tone: 'sage' };
    }
    if (homework.archived) return { text: 'Archived', tone: 'muted' };
    if (homework.status === 'closed') return { text: 'Closed', tone: 'muted' };
    if (homework.status === 'past_due' || homework.scheduling.dueDate < now) {
        return { text: formatRelativeDueHint(homework.scheduling.dueDate, now), tone: 'red' };
    }
    if (homework.scheduling.dueDate - now <= DAY_IN_MS) {
        return { text: formatRelativeDueHint(homework.scheduling.dueDate, now), tone: 'warm' };
    }
    return { text: formatRelativeDueHint(homework.scheduling.dueDate, now), tone: 'muted' };
}

/**
 * Assignments relevant to `selectedDayKey`:
 * - Always includes non-archived, non-closed assignments whose due date is on `selectedDayKey`.
 * - When `selectedDayKey === todayDayKey`, also surfaces assignments carrying unresolved overdue work
 *   (due before today) and active items closing within 24h so urgent follow-ups are never buried.
 */
export function getAssignmentsForDay(
    assignments: readonly HomeworkAssignment[],
    selectedDayKey: string,
    todayDayKey: string,
    now = Date.now(),
    metricsMap?: ReadonlyMap<string, AssignmentMetrics>,
): HomeworkAssignment[] {
    const visible = assignments.filter((hw) => !hw.archived && hw.status !== 'closed');
    const dueOnDay: HomeworkAssignment[] = [];
    const carryoverOverdue: HomeworkAssignment[] = [];
    const seen = new Set<string>();

    for (const hw of visible) {
        const dueKey = toVietnamDayKey(hw.scheduling.dueDate);
        if (dueKey === selectedDayKey) {
            dueOnDay.push(hw);
            seen.add(hw.id);
        }
    }

    if (selectedDayKey === todayDayKey) {
        for (const hw of visible) {
            if (seen.has(hw.id)) continue;
            const metrics = metricsMap?.get(hw.id);
            if (isAssignmentOverdueWithRemainingWork(hw, now, metrics)) {
                carryoverOverdue.push(hw);
                seen.add(hw.id);
            }
        }
    }

    const sortByUrgency = (a: HomeworkAssignment, b: HomeworkAssignment) => {
        const aOverdue = a.status === 'past_due' || a.scheduling.dueDate < now ? 0 : 1;
        const bOverdue = b.status === 'past_due' || b.scheduling.dueDate < now ? 0 : 1;
        if (aOverdue !== bOverdue) return aOverdue - bOverdue;
        return a.scheduling.dueDate - b.scheduling.dueDate;
    };

    dueOnDay.sort(sortByUrgency);
    carryoverOverdue.sort(sortByUrgency);

    return [...dueOnDay, ...carryoverOverdue];
}

export function buildDayWorkloadMap(
    assignments: readonly HomeworkAssignment[],
    now = Date.now(),
    todayDayKey?: string,
): Map<string, DayWorkloadSummary> {
    const map = new Map<string, {
        dueCount: number;
        overdueCount: number;
        closingSoonCount: number;
        completedCount: number;
        totalAssigned: number;
        totalSubmitted: number;
    }>();

    const getOrCreate = (key: string) => {
        const existing = map.get(key);
        if (existing) return existing;
        const fresh = {
            dueCount: 0,
            overdueCount: 0,
            closingSoonCount: 0,
            completedCount: 0,
            totalAssigned: 0,
            totalSubmitted: 0,
        };
        map.set(key, fresh);
        return fresh;
    };

    for (const hw of assignments) {
        if (hw.archived || hw.status === 'closed') continue;
        const key = toVietnamDayKey(hw.scheduling.dueDate);
        const entry = getOrCreate(key);

        const total = Math.max(0, hw.stats?.totalAssigned ?? 0);
        const submitted = Math.min(Math.max(0, hw.stats?.submitted ?? 0), total);
        const isPastDue = hw.status === 'past_due' || hw.scheduling.dueDate < now;
        const isClosingSoon = !isPastDue && hw.status === 'active'
            && hw.scheduling.dueDate > now
            && hw.scheduling.dueDate - now <= DAY_IN_MS;
        const isDone = total > 0 && submitted >= total;

        entry.dueCount += 1;
        if (isPastDue && !isDone) entry.overdueCount += 1;
        else if (isClosingSoon && !isDone) entry.closingSoonCount += 1;
        else if (isDone) entry.completedCount += 1;

        entry.totalAssigned += total;
        entry.totalSubmitted += submitted;

        // Fold unresolved carryover overdue work into Today's cell so Today visibly signals urgent work.
        if (todayDayKey && key !== todayDayKey && isAssignmentOverdueWithRemainingWork(hw, now)) {
            const todayEntry = getOrCreate(todayDayKey);
            todayEntry.overdueCount += 1;
        }
    }

    const result = new Map<string, DayWorkloadSummary>();
    map.forEach((value, key) => {
        result.set(key, { dayKey: key, ...value });
    });
    return result;
}

export function getFallbackAssignmentMetrics(homework: HomeworkAssignment): AssignmentMetrics {
    const overrides = homework.studentOverrides ?? {};
    const exempted = Object.values(overrides).filter((item) => item.exempted === true).length;
    const rawTotal = Math.max(0, homework.stats?.totalAssigned ?? 0);
    const totalAssigned = Math.max(0, rawTotal - exempted);
    // Clamp denormalized fallback so impossible ratios like 7 / 1 never render even before hydration.
    const uniqueSubmitted = totalAssigned > 0
        ? Math.min(Math.max(0, homework.stats?.submitted ?? 0), totalAssigned)
        : 0;
    const startedRaw = Math.max(0, homework.stats?.started ?? 0);
    const inProgress = Math.max(0, Math.min(startedRaw, totalAssigned) - uniqueSubmitted);
    const notStarted = Math.max(0, totalAssigned - uniqueSubmitted - inProgress);
    const completionRate = totalAssigned > 0
        ? Math.min(100, Math.round((uniqueSubmitted / totalAssigned) * 100))
        : 0;

    return {
        totalAssigned,
        uniqueSubmitted,
        inProgress,
        pendingReview: 0,
        notStarted,
        exempted,
        lateCount: Math.min(Math.max(0, homework.stats?.lateSubmissions ?? 0), uniqueSubmitted),
        completionRate,
        averageScore: typeof homework.stats?.averageScore === 'number'
            ? Math.round(homework.stats.averageScore)
            : null,
        highestScore: null,
        lowestScore: null,
        hydrated: false,
    };
}

function isPendingManualReview(homework: HomeworkAssignment, submission: HomeworkSubmission): boolean {
    if (submission.status !== 'submitted') return false;
    if (homework.materialSkill === 'writing') return true;
    const gradingStatus = submission.thcsData?.gradingStatus;
    return homework.materialType === 'thcs-test'
        && (gradingStatus === 'auto-graded' || gradingStatus === 'partially-graded');
}

/**
 * Reconciles truthful unique-student metrics from hydrated `HomeworkSubmission[]`
 * plus live roster size when available. Mathematically prevents impossible ratios (e.g. 7 / 1).
 */
export function computeTruthfulAssignmentMetrics(
    homework: HomeworkAssignment,
    submissions: readonly HomeworkSubmission[],
    liveRosterStudentIds?: readonly string[],
): AssignmentMetrics {
    const latestByStudent = new Map<string, HomeworkSubmission>();
    const sorted = [...submissions].sort(
        (a, b) => (b.submittedAt ?? 0) - (a.submittedAt ?? 0)
            || (b.startedAt ?? 0) - (a.startedAt ?? 0)
            || (b.attemptNumber ?? 0) - (a.attemptNumber ?? 0),
    );

    for (const sub of sorted) {
        if (!latestByStudent.has(sub.studentId)) {
            latestByStudent.set(sub.studentId, sub);
        }
    }

    const overrides = homework.studentOverrides ?? {};
    const exemptedIds = new Set<string>(
        Object.entries(overrides)
            .filter(([, override]) => override.exempted === true)
            .map(([studentId]) => studentId),
    );

    const knownStudentIds = new Set<string>();
    if (liveRosterStudentIds && liveRosterStudentIds.length > 0) {
        liveRosterStudentIds.forEach((id) => knownStudentIds.add(id));
    } else if (homework.target.type === 'students' || homework.target.type === 'group') {
        homework.target.studentIds.forEach((id) => knownStudentIds.add(id));
    }
    latestByStudent.forEach((_sub, studentId) => knownStudentIds.add(studentId));

    const eligibleKnownCount = Array.from(knownStudentIds).filter((id) => !exemptedIds.has(id)).length;
    const rawAssignedFallback = Math.max(0, (homework.stats?.totalAssigned ?? 0) - exemptedIds.size);

    let uniqueSubmitted = 0;
    let inProgress = 0;
    let pendingReview = 0;
    let lateCount = 0;
    const scores: number[] = [];

    latestByStudent.forEach((sub, studentId) => {
        if (exemptedIds.has(studentId)) return;
        if (typeof sub.percentage === 'number' && Number.isFinite(sub.percentage)) {
            scores.push(Math.round(sub.percentage));
        }

        if (sub.status === 'submitted' || sub.status === 'graded') {
            uniqueSubmitted += 1;
            if (sub.isLate) lateCount += 1;
            if (isPendingManualReview(homework, sub)) pendingReview += 1;
        } else if (sub.status === 'in_progress') {
            inProgress += 1;
        }
    });

    const totalAssigned = Math.max(
        eligibleKnownCount,
        liveRosterStudentIds ? eligibleKnownCount : rawAssignedFallback,
        uniqueSubmitted + inProgress,
    );
    const notStarted = Math.max(0, totalAssigned - uniqueSubmitted - inProgress);
    const completionRate = totalAssigned > 0
        ? Math.min(100, Math.round((uniqueSubmitted / totalAssigned) * 100))
        : 0;

    const averageScore = scores.length > 0
        ? Math.round(scores.reduce((sum, val) => sum + val, 0) / scores.length)
        : null;
    const highestScore = scores.length > 0 ? Math.max(...scores) : null;
    const lowestScore = scores.length > 0 ? Math.min(...scores) : null;

    return {
        totalAssigned,
        uniqueSubmitted,
        inProgress,
        pendingReview,
        notStarted,
        exempted: exemptedIds.size,
        lateCount,
        completionRate,
        averageScore,
        highestScore,
        lowestScore,
        hydrated: true,
    };
}

export function isRawUidLike(value?: string | null): boolean {
    if (!value) return false;
    const trimmed = value.trim();
    if (trimmed.length < 20 || /\s/.test(trimmed)) return false;
    return /^[A-Za-z0-9_-]+$/.test(trimmed);
}

export function resolveStudentDisplayIdentity(
    studentId: string,
    candidateName?: string | null,
): { readonly displayName: string; readonly shortId?: string; readonly isFallback: boolean } {
    const cleaned = candidateName?.trim() ?? '';
    if (cleaned && !isRawUidLike(cleaned)) {
        return { displayName: cleaned, isFallback: false };
    }
    const suffix = studentId.length > 5 ? `…${studentId.slice(-5)}` : studentId;
    return {
        displayName: 'Direct student',
        shortId: suffix,
        isFallback: true,
    };
}

export function getInitials(name: string): string {
    const cleaned = name.trim();
    if (!cleaned) return '?';
    const words = cleaned.split(/\s+/).filter(Boolean);
    if (words.length === 1) {
        return words[0].slice(0, 2).toUpperCase();
    }
    return `${words[0][0] ?? ''}${words[words.length - 1][0] ?? ''}`.toUpperCase();
}

export function pickAvatarTone(seed: string): 'sage' | 'sand' | 'slate' {
    let hash = 0;
    for (let i = 0; i < seed.length; i += 1) {
        hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
    }
    const tones: readonly ('sage' | 'sand' | 'slate')[] = ['sage', 'sand', 'slate'];
    return tones[Math.abs(hash) % tones.length];
}

export function getRecipientPresentation(homework: HomeworkAssignment): RecipientPresentation {
    const target = homework.target;
    if (target.type === 'class') {
        const label = target.className || target.classId;
        return {
            kind: 'class',
            label,
            monogram: getInitials(label),
            tone: pickAvatarTone(target.classId),
            count: homework.stats?.totalAssigned ?? 0,
            studentNames: [],
        };
    }
    if (target.type === 'group') {
        return {
            kind: 'group',
            label: target.groupName || 'Student group',
            monogram: getInitials(target.groupName || 'SG'),
            tone: pickAvatarTone(target.groupId),
            count: target.studentIds.length,
            studentNames: [],
        };
    }
    if (target.type === 'course') {
        const label = target.courseName || target.courseId;
        return {
            kind: 'course',
            label,
            monogram: getInitials(label),
            tone: pickAvatarTone(target.courseId),
            count: homework.stats?.totalAssigned ?? 0,
            studentNames: [],
        };
    }
    const names = (target.studentNames ?? []).filter(Boolean);
    const count = target.studentIds.length;
    const label = names.length === 1
        ? names[0]
        : names.length > 1
            ? `${names[0]}${count > 1 ? ` +${count - 1}` : ''}`
            : `${count} student${count === 1 ? '' : 's'}`;
    return {
        kind: 'students',
        label,
        monogram: names[0] ? getInitials(names[0]) : `${count}`,
        tone: pickAvatarTone(target.studentIds[0] ?? homework.id),
        count,
        studentNames: names,
    };
}

export function formatMaterialLabel(homework: HomeworkAssignment): string {
    if (isBookHomeworkCompatibilityProjection(homework)) {
        return 'Book Homework';
    }
    switch (homework.materialType) {
        case 'thcs-test':
            return 'THCS Test';
        case 'reading-passage':
            return 'Reading Passage';
        case 'reading-passage-set':
            return 'Reading Passage Set';
        case 'quiz':
            return 'Quiz';
        default: {
            const skill = homework.materialSkill;
            if (skill === 'listening') return 'Listening';
            if (skill === 'writing') return 'Writing';
            if (skill === 'speaking') return 'Speaking';
            return 'Reading';
        }
    }
}

export function formatFeedbackPolicyLabel(timing?: string): string {
    switch (timing) {
        case 'never':
            return 'Student view: answers hidden';
        case 'after_deadline':
            return 'Student view: after deadline';
        case 'immediate':
            return 'Student view: immediate answers';
        default:
            return 'Student view: after completion';
    }
}

export function getHumanHomeworkStatus(
    homework: HomeworkAssignment,
    now = Date.now(),
    metrics?: AssignmentMetrics,
): HumanStatusPresentation {
    if (homework.archived) {
        return { label: 'Archived', tone: 'neutral' };
    }
    if (isBookHomeworkCompatibilityProjection(homework)) {
        return { label: 'Book', tone: 'neutral' };
    }
    if (homework.status === 'closed') {
        return { label: 'Closed', tone: 'neutral' };
    }
    if (homework.status === 'draft') {
        return { label: 'Draft', tone: 'neutral' };
    }
    if (homework.status === 'scheduled') {
        return { label: 'Scheduled', tone: 'neutral' };
    }
    const isAllDone = Boolean(metrics && metrics.totalAssigned > 0 && metrics.uniqueSubmitted >= metrics.totalAssigned);
    if (isAllDone) {
        return { label: 'All submitted', tone: 'sage' };
    }
    if (homework.status === 'past_due' || homework.scheduling.dueDate < now) {
        return { label: 'Overdue', tone: 'red' };
    }
    if (homework.scheduling.dueDate > now && homework.scheduling.dueDate - now <= DAY_IN_MS) {
        return { label: 'Closing soon', tone: 'warm', liveDot: true };
    }
    return { label: 'Active', tone: 'sage' };
}

export function getHumanStudentAssignmentStatus(
    homework: HomeworkAssignment,
    submission: HomeworkSubmission | null,
    studentId: string,
    now = Date.now(),
): HumanStatusPresentation {
    if (isStudentExemptedFromHomework(homework, studentId)) {
        return { label: 'Exempted', tone: 'neutral' };
    }
    const effectiveDue = getEffectiveHomeworkDueDate(homework, studentId);
    const isOverdue = now > effectiveDue;

    if (submission) {
        if (submission.status === 'graded') {
            return submission.isLate
                ? { label: 'Graded · Late', tone: 'warm' }
                : { label: 'Graded', tone: 'sage' };
        }
        if (submission.status === 'submitted') {
            if (isPendingManualReview(homework, submission)) {
                return { label: 'Pending Review', tone: 'warm' };
            }
            return submission.isLate
                ? { label: 'Submitted · Late', tone: 'warm' }
                : { label: 'Submitted', tone: 'sage' };
        }
        if (submission.status === 'in_progress') {
            return isOverdue
                ? { label: 'In Progress · Late', tone: 'red' }
                : { label: 'In Progress', tone: 'warm', liveDot: true };
        }
    }

    if (isOverdue && homework.status !== 'closed') {
        return { label: 'Not Started · Late', tone: 'red' };
    }
    return { label: 'Not Started', tone: 'neutral' };
}
