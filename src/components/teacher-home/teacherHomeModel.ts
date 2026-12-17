import type { TeacherClassWithMembers } from '../../services/classManager';
import type { TeacherScheduleEvent, TeacherScheduleOccurrence } from '../../services/teacherSchedule.service';
import type { TestResultRecord } from '../../services/testResults.service';
import { getEffectiveClassStatus } from '../../types/class.types';
import type { HomeworkAssignment } from '../../types/homework.types';
import type { WritingSubmission } from '../../types/ielts-writing.types';
import {
    formatMinute,
    formatTimeRange,
    formatVietnamDate,
    getFirstOfVietnamMonth,
    getMondayOfVietnamWeek,
    getTargetLabel,
    isOccurrencePast,
    toVietnamDayKey,
    type HomeScheduleDeadline,
} from '../teacher-schedule/scheduleUtils';
import type { TeacherOriginState } from '../teacher-ui';

export const TEACHER_HOME_ORIGIN: TeacherOriginState = {
    originRoute: 'TEACHER_HOME',
    originLabel: 'Home',
};

export interface PendingClassJoinRequest {
    readonly id: string;
    readonly classId: string;
    readonly className: string;
    readonly classCode: string;
    readonly studentId: string;
    readonly studentName: string;
    readonly joinedAt: number;
    readonly seatsRemaining: number | null;
}

export type FanScheduleCardAction =
    | { readonly kind: 'openClass'; readonly label: string; readonly classId: string }
    | {
        readonly kind: 'openClassSchedule';
        readonly label: string;
        readonly classId: string;
        readonly occurrenceId: string;
        readonly view: 'roll-call' | 'timetable';
    }
    | { readonly kind: 'editEvent'; readonly label: string; readonly occurrence: TeacherScheduleOccurrence }
    | { readonly kind: 'openHomework'; readonly label: string; readonly homeworkId: string };

export interface FanScheduleCard {
    readonly id: string;
    readonly kind: 'event' | 'deadline';
    readonly localDate: string;
    readonly sortKey: number;
    readonly eyebrow: string;
    readonly metaLabel: string;
    readonly title: string;
    readonly subtitle: string;
    readonly tone: 'sage' | 'terra' | 'slate';
    readonly isPast?: boolean;
    readonly isRecurring?: boolean;
    readonly primaryAction: FanScheduleCardAction;
    readonly secondaryAction?: FanScheduleCardAction;
}

export type DeskNoteDotTone = 'sage' | 'amber' | 'slate' | 'terra';

export interface DeskNoteEntry {
    readonly id: string;
    readonly kind: 'event' | 'deadline';
    readonly localDate: string;
    readonly sortKey: number;
    readonly timeLabel: string;
    readonly statusMeta: string;
    readonly title: string;
    readonly contextLine: string;
    readonly detailTooltip: string;
    readonly dotTone: DeskNoteDotTone;
    readonly isFallback: boolean;
    readonly isOverdue?: boolean;
    readonly isPast?: boolean;
    readonly primaryAction: FanScheduleCardAction;
    readonly secondaryAction?: FanScheduleCardAction;
}

export interface DeskDayAgenda {
    readonly selectedDay: string;
    readonly dayNumber: number;
    readonly ordinalDay: string;
    readonly ordinalHeading: string;
    readonly selectedDayCount: number;
    readonly overdueCount: number;
    readonly isShowingFallback: boolean;
    readonly fallbackLabel: string | null;
    readonly entries: readonly DeskNoteEntry[];
    readonly overflowCount: number;
}

export type DecisionInboxItem =
    | {
        readonly id: string;
        readonly kind: 'join-request';
        readonly tone: 'sage';
        readonly title: string;
        readonly subtitle: string;
        readonly classId: string;
        readonly className: string;
        readonly studentId: string;
        readonly studentName: string;
    }
    | {
        readonly id: string;
        readonly kind: 'join-summary';
        readonly tone: 'sage';
        readonly title: string;
        readonly subtitle: string;
        readonly classId: string;
        readonly className: string;
    }
    | {
        readonly id: string;
        readonly kind: 'writing';
        readonly tone: 'terra';
        readonly title: string;
        readonly subtitle: string;
        readonly submissionId: string;
        readonly studentName: string;
    }
    | {
        readonly id: string;
        readonly kind: 'homework';
        readonly tone: 'amber';
        readonly title: string;
        readonly subtitle: string;
        readonly homeworkId: string;
        readonly homeworkTitle: string;
    };

export function formatRelativeAge(timestampMs: number | undefined, nowMs: number): string {
    if (!Number.isFinite(timestampMs) || !timestampMs || timestampMs <= 0) {
        return '';
    }
    const diffMs = Math.max(0, nowMs - timestampMs);
    const mins = Math.floor(diffMs / 60_000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days === 1) return '1 day';
    return `${days} days`;
}

function formatDayPrefix(localDate: string, todayKey: string): string {
    if (localDate === todayKey) return 'Today';
    return formatVietnamDate(localDate, { weekday: 'short', month: 'short', day: 'numeric' });
}

function getHomeworkTargetText(row: HomeworkAssignment): string {
    const target = row.target;
    if (!target) return 'Homework';
    if (target.type === 'class') return target.className?.trim() || 'Class';
    if (target.type === 'group') return target.groupName?.trim() || 'Saved group';
    if (target.type === 'course') return target.courseName?.trim() || 'Course';
    const names = (target.studentNames ?? []).filter(Boolean);
    if (names.length === 1) return names[0];
    if (names.length > 1) return `${names[0]} +${names.length - 1}`;
    const count = target.studentIds?.length ?? 0;
    return count > 0 ? `${count} ${count === 1 ? 'student' : 'students'}` : 'Students';
}

export function buildFanScheduleCards(params: {
    readonly selectedDay: string;
    readonly todayKey: string;
    readonly nowMs: number;
    readonly occurrences: readonly TeacherScheduleOccurrence[];
    readonly eventsById: ReadonlyMap<string, TeacherScheduleEvent>;
    readonly deadlines: readonly HomeScheduleDeadline[];
    readonly homeworkRows: readonly HomeworkAssignment[];
    readonly classes: readonly TeacherClassWithMembers[];
    readonly limit?: number;
}): FanScheduleCard[] {
    const {
        selectedDay,
        todayKey,
        nowMs,
        occurrences,
        eventsById,
        deadlines,
        homeworkRows,
        classes,
        limit = 3,
    } = params;

    const classById = new Map(classes.map((cls) => [cls.id, cls]));
    const homeworkById = new Map(homeworkRows.map((row) => [row.id, row]));

    const toOccurrenceCard = (occ: TeacherScheduleOccurrence, isPrimaryDay: boolean): FanScheduleCard => {
        const parentEvent = eventsById.get(occ.eventId);
        const isRecurring = Boolean(parentEvent && parentEvent.recurrence.frequency !== 'none');
        const isPast = isOccurrencePast(occ, nowMs);
        const targetLabel = getTargetLabel(occ.target);
        const classMatch = occ.target.kind === 'class' ? classById.get(occ.target.id) : undefined;
        const timeRange = formatTimeRange(occ.startMinute, occ.durationMinutes);
        const dayPrefix = isPrimaryDay && !isPast && occ.localDate >= todayKey
            ? `Next Up · ${formatVietnamDate(occ.localDate, { weekday: 'short', day: 'numeric' })}`
            : formatDayPrefix(occ.localDate, todayKey);

        const metaParts: string[] = [targetLabel];
        if (classMatch) {
            const count = classMatch.studentIds.length;
            metaParts.push(`${count} ${count === 1 ? 'seat' : 'seats'}`);
        } else if (isPast) {
            metaParts.push('Past');
        }

        const subParts: string[] = [`${occ.durationMinutes}m`];
        if (isRecurring) subParts.push('Recurring');
        if (isPast) subParts.push('Completed');
        if (occ.target.kind === 'private') subParts.push('Personal schedule');
        else if (classMatch?.classCode) subParts.push(`Code ${classMatch.classCode}`);

        const classScheduleMeta = occ.classSchedule ?? parentEvent?.classSchedule;
        const ownedClassId = classScheduleMeta?.classId ?? (occ.target.kind === 'class' ? occ.target.id : undefined);
        const editAction: FanScheduleCardAction = {
            kind: 'editEvent',
            label: 'Edit event',
            occurrence: occ,
        };
        const classScheduleAction: FanScheduleCardAction | undefined =
            classScheduleMeta && ownedClassId
                ? {
                    kind: 'openClassSchedule',
                    label: isPast ? 'Take attendance →' : 'Manage in class →',
                    classId: ownedClassId,
                    occurrenceId: occ.occurrenceId,
                    view: isPast ? 'roll-call' : 'timetable',
                }
                : undefined;

        const primaryAction: FanScheduleCardAction = occ.target.kind === 'class'
            ? { kind: 'openClass', label: 'Open Class →', classId: occ.target.id }
            : editAction;

        const secondaryAction: FanScheduleCardAction | undefined =
            classScheduleAction ?? (occ.target.kind === 'class' ? editAction : undefined);

        return {
            id: `occ:${occ.occurrenceId}`,
            kind: 'event',
            localDate: occ.localDate,
            sortKey: occ.startAtMs,
            eyebrow: `${dayPrefix} · ${timeRange}`,
            metaLabel: metaParts.join(' · '),
            title: occ.title,
            subtitle: subParts.join(' · '),
            tone: isPast ? 'slate' : occ.target.kind === 'class' ? 'sage' : 'slate',
            isPast,
            isRecurring,
            primaryAction,
            secondaryAction,
        };
    };

    const toDeadlineCard = (deadline: HomeScheduleDeadline): FanScheduleCard => {
        const hw = homeworkById.get(deadline.homeworkId);
        const submitted = hw?.stats?.submitted ?? 0;
        const total = hw?.stats?.totalAssigned ?? 0;
        const hasCounts = Number.isFinite(total) && total > 0;
        const dayPrefix = deadline.localDate === todayKey
            ? 'Today'
            : formatVietnamDate(deadline.localDate, { weekday: 'short', month: 'short', day: 'numeric' });
        const eyebrow = deadline.isOverdue
            ? `Overdue · ${dayPrefix}, ${deadline.dueTimeLabel}`
            : `${dayPrefix} · Due ${deadline.dueTimeLabel}`;
        const metaLabel = hasCounts ? `${submitted}/${total} done` : 'Deadline';
        const remaining = hasCounts ? Math.max(0, total - submitted) : 0;
        const subtitle = hasCounts && remaining > 0
            ? `${remaining} ${remaining === 1 ? 'student' : 'students'} remaining · ${deadline.targetLabel}`
            : deadline.targetLabel;

        return {
            id: `hw:${deadline.homeworkId}`,
            kind: 'deadline',
            localDate: deadline.localDate,
            sortKey: deadline.dueDateMs,
            eyebrow,
            metaLabel,
            title: deadline.title,
            subtitle,
            tone: 'terra',
            primaryAction: {
                kind: 'openHomework',
                label: 'Inspect →',
                homeworkId: deadline.homeworkId,
            },
        };
    };

    const selectedDayCards: FanScheduleCard[] = [
        ...occurrences
            .filter((occ) => occ.localDate === selectedDay)
            .sort((a, b) => a.startMinute - b.startMinute)
            .map((occ) => toOccurrenceCard(occ, true)),
        ...deadlines
            .filter((d) => d.localDate === selectedDay)
            .map((d) => toDeadlineCard(d)),
    ];

    const seen = new Set(selectedDayCards.map((c) => c.id));
    const result: FanScheduleCard[] = selectedDayCards.slice(0, limit);

    if (result.length < limit) {
        const anchorDate = selectedDay >= todayKey ? selectedDay : todayKey;
        const upcomingPool: FanScheduleCard[] = [
            ...occurrences
                .filter((occ) => !seen.has(`occ:${occ.occurrenceId}`) && occ.localDate >= anchorDate && !isOccurrencePast(occ, nowMs))
                .map((occ) => toOccurrenceCard(occ, false)),
            ...deadlines
                .filter((d) => !seen.has(`hw:${d.homeworkId}`) && d.localDate >= anchorDate)
                .map((d) => toDeadlineCard(d)),
        ].sort((a, b) => a.sortKey - b.sortKey);

        for (const card of upcomingPool) {
            if (result.length >= limit) break;
            if (seen.has(card.id)) continue;
            seen.add(card.id);
            result.push(card);
        }
    }

    if (result.length < limit) {
        const remainingPool: FanScheduleCard[] = [
            ...occurrences
                .filter((occ) => !seen.has(`occ:${occ.occurrenceId}`) && occ.localDate >= todayKey)
                .map((occ) => toOccurrenceCard(occ, false)),
            ...deadlines
                .filter((d) => !seen.has(`hw:${d.homeworkId}`))
                .map((d) => toDeadlineCard(d)),
        ].sort((a, b) => a.sortKey - b.sortKey);

        for (const card of remainingPool) {
            if (result.length >= limit) break;
            if (seen.has(card.id)) continue;
            seen.add(card.id);
            result.push(card);
        }
    }

    return result;
}

export function formatOrdinalDay(dayNumber: number): string {
    const safeDay = Number.isFinite(dayNumber) ? Math.max(1, Math.min(31, Math.trunc(dayNumber))) : 1;
    const mod100 = safeDay % 100;
    if (mod100 >= 11 && mod100 <= 13) {
        return `${safeDay}th`;
    }
    switch (safeDay % 10) {
        case 1:
            return `${safeDay}st`;
        case 2:
            return `${safeDay}nd`;
        case 3:
            return `${safeDay}rd`;
        default:
            return `${safeDay}th`;
    }
}

export function buildDeskDayAgenda(params: {
    readonly selectedDay: string;
    readonly todayKey: string;
    readonly nowMs: number;
    readonly occurrences: readonly TeacherScheduleOccurrence[];
    readonly deadlines: readonly HomeScheduleDeadline[];
    readonly homeworkRows: readonly HomeworkAssignment[];
    readonly classes: readonly TeacherClassWithMembers[];
    readonly maxSelectedEntries?: number;
    readonly maxFallbackEntries?: number;
}): DeskDayAgenda {
    const {
        selectedDay,
        todayKey,
        nowMs,
        occurrences,
        deadlines,
        homeworkRows,
        classes,
        maxSelectedEntries = 8,
        maxFallbackEntries = 8,
    } = params;

    const classById = new Map(classes.map((cls) => [cls.id, cls]));
    const homeworkById = new Map(homeworkRows.map((row) => [row.id, row]));

    const parsedDay = Number.parseInt(selectedDay.slice(8, 10), 10);
    const dayNumber = Number.isFinite(parsedDay) && parsedDay >= 1 && parsedDay <= 31 ? parsedDay : 1;
    const ordinalDay = formatOrdinalDay(dayNumber);
    const ordinalHeading = `NOTES FOR THE ${ordinalDay.toUpperCase()}`;

    const toOccurrenceNote = (occ: TeacherScheduleOccurrence, isFallback: boolean): DeskNoteEntry => {
        const isPast = isOccurrencePast(occ, nowMs);
        const startLabel = formatMinute(occ.startMinute);
        const timeRange = formatTimeRange(occ.startMinute, occ.durationMinutes);
        const targetLabel = getTargetLabel(occ.target);
        const classMatch = occ.target.kind === 'class' ? classById.get(occ.target.id) : undefined;
        const shortDate = occ.localDate === todayKey
            ? 'Today'
            : formatVietnamDate(occ.localDate, { month: 'short', day: 'numeric' });
        const timeLabel = isFallback ? `${shortDate} · ${startLabel}` : startLabel;
        const statusMeta = isFallback ? `${shortDate} · ${timeRange}` : timeRange;

        const contextParts: string[] = [targetLabel];
        if (classMatch) {
            const seats = classMatch.studentIds.length;
            contextParts.push(`${seats} ${seats === 1 ? 'seat' : 'seats'}`);
        }
        contextParts.push(`${occ.durationMinutes}m`);
        if (isPast) contextParts.push('Completed');

        const tooltipParts = [timeRange, occ.title, ...contextParts];

        const editAction: FanScheduleCardAction = {
            kind: 'editEvent',
            label: 'Edit',
            occurrence: occ,
        };
        const classScheduleAction: FanScheduleCardAction | undefined = occ.classSchedule?.classId
            ? {
                kind: 'openClassSchedule',
                label: isPast ? 'Take attendance →' : 'Manage in class →',
                classId: occ.classSchedule.classId,
                occurrenceId: occ.occurrenceId,
                view: isPast ? 'roll-call' : 'timetable',
            }
            : undefined;
        const primaryAction: FanScheduleCardAction = occ.target.kind === 'class'
            ? { kind: 'openClass', label: 'Open class →', classId: occ.target.id }
            : editAction;
        const secondaryAction: FanScheduleCardAction | undefined =
            classScheduleAction ?? (occ.target.kind === 'class' ? editAction : undefined);

        return {
            id: `occ:${occ.occurrenceId}`,
            kind: 'event',
            localDate: occ.localDate,
            sortKey: occ.startAtMs,
            timeLabel,
            statusMeta,
            title: occ.title,
            contextLine: contextParts.join(' · '),
            detailTooltip: tooltipParts.join(' · '),
            dotTone: occ.target.kind === 'private' ? 'slate' : 'sage',
            isFallback,
            isPast,
            primaryAction,
            secondaryAction,
        };
    };

    const toDeadlineNote = (deadline: HomeScheduleDeadline, isFallback: boolean): DeskNoteEntry => {
        const hw = homeworkById.get(deadline.homeworkId);
        const submitted = hw?.stats?.submitted ?? 0;
        const total = hw?.stats?.totalAssigned ?? 0;
        const hasCounts = Number.isFinite(total) && total > 0;
        const remaining = hasCounts ? Math.max(0, total - submitted) : 0;
        const shortDate = deadline.localDate === todayKey
            ? 'Today'
            : formatVietnamDate(deadline.localDate, { month: 'short', day: 'numeric' });

        let timeLabel = deadline.dueTimeLabel;
        if (isFallback) {
            timeLabel = deadline.isOverdue
                ? `Overdue · ${shortDate}`
                : `${shortDate} · ${deadline.dueTimeLabel}`;
        } else if (deadline.isOverdue) {
            timeLabel = `Overdue · ${deadline.dueTimeLabel}`;
        }

        const statusMeta = deadline.isOverdue
            ? `Overdue · ${shortDate}, ${deadline.dueTimeLabel}`
            : `Due ${shortDate}, ${deadline.dueTimeLabel}`;

        const contextParts: string[] = [];
        if (hasCounts && remaining > 0) {
            contextParts.push(`${remaining} ${remaining === 1 ? 'student' : 'students'} remaining`);
        }
        contextParts.push(deadline.targetLabel);
        if (hasCounts) {
            contextParts.push(`${submitted}/${total} done`);
        }

        const tooltipParts = [statusMeta, deadline.title, ...contextParts];

        return {
            id: `hw:${deadline.homeworkId}`,
            kind: 'deadline',
            localDate: deadline.localDate,
            sortKey: deadline.dueDateMs,
            timeLabel,
            statusMeta,
            title: deadline.title,
            contextLine: contextParts.join(' · '),
            detailTooltip: tooltipParts.join(' · '),
            dotTone: deadline.isOverdue ? 'terra' : 'amber',
            isFallback,
            isOverdue: deadline.isOverdue,
            primaryAction: {
                kind: 'openHomework',
                label: 'Inspect →',
                homeworkId: deadline.homeworkId,
            },
        };
    };

    const selectedDayEntries: DeskNoteEntry[] = [
        ...occurrences
            .filter((occ) => occ.localDate === selectedDay)
            .map((occ) => toOccurrenceNote(occ, false)),
        ...deadlines
            .filter((deadline) => deadline.localDate === selectedDay)
            .map((deadline) => toDeadlineNote(deadline, false)),
    ].sort((a, b) => a.sortKey - b.sortKey);

    const overdueCount = deadlines.filter((deadline) => deadline.isOverdue).length;
    const selectedDayCount = selectedDayEntries.length;

    if (selectedDayCount > 0) {
        const visible = selectedDayEntries.slice(0, maxSelectedEntries);
        return {
            selectedDay,
            dayNumber,
            ordinalDay,
            ordinalHeading,
            selectedDayCount,
            overdueCount,
            isShowingFallback: false,
            fallbackLabel: null,
            entries: visible,
            overflowCount: Math.max(0, selectedDayCount - visible.length),
        };
    }

    const overdueFallback = deadlines
        .filter((deadline) => deadline.isOverdue)
        .sort((a, b) => a.dueDateMs - b.dueDateMs)
        .map((deadline) => toDeadlineNote(deadline, true));

    const anchorDate = selectedDay >= todayKey ? selectedDay : todayKey;
    const seenFallback = new Set(overdueFallback.map((entry) => entry.id));

    const upcomingFallback: DeskNoteEntry[] = [
        ...occurrences
            .filter((occ) => !seenFallback.has(`occ:${occ.occurrenceId}`) && occ.localDate >= anchorDate && !isOccurrencePast(occ, nowMs))
            .map((occ) => toOccurrenceNote(occ, true)),
        ...deadlines
            .filter((deadline) => !seenFallback.has(`hw:${deadline.homeworkId}`) && !deadline.isOverdue && deadline.localDate >= anchorDate)
            .map((deadline) => toDeadlineNote(deadline, true)),
    ].sort((a, b) => a.sortKey - b.sortKey);

    const fallbackPool = [...overdueFallback, ...upcomingFallback];
    const fallbackEntries = fallbackPool.slice(0, maxFallbackEntries);
    const hasOverdueInFallback = fallbackEntries.some((entry) => entry.isOverdue);
    const hasUpcomingInFallback = fallbackEntries.some((entry) => !entry.isOverdue);

    let fallbackLabel: string | null = null;
    if (fallbackEntries.length > 0) {
        if (hasOverdueInFallback && hasUpcomingInFallback) {
            fallbackLabel = 'Overdue & upcoming';
        } else if (hasOverdueInFallback) {
            fallbackLabel = 'Overdue deadlines';
        } else {
            fallbackLabel = 'Upcoming schedule';
        }
    }

    return {
        selectedDay,
        dayNumber,
        ordinalDay,
        ordinalHeading,
        selectedDayCount: 0,
        overdueCount,
        isShowingFallback: fallbackEntries.length > 0,
        fallbackLabel,
        entries: fallbackEntries,
        overflowCount: Math.max(0, fallbackPool.length - fallbackEntries.length),
    };
}

export function buildDecisionInboxItems(params: {
    readonly writingRows: readonly WritingSubmission[];
    readonly homeworkRows: readonly HomeworkAssignment[];
    readonly classes: readonly TeacherClassWithMembers[];
    readonly pendingJoinRequests: readonly PendingClassJoinRequest[];
    readonly pendingRequestsLoaded: boolean;
    readonly nowMs: number;
}): DecisionInboxItem[] {
    const {
        writingRows,
        homeworkRows,
        classes,
        pendingJoinRequests,
        pendingRequestsLoaded,
        nowMs,
    } = params;

    const items: DecisionInboxItem[] = [];
    // Active workload / join-request checks use effective 'active' only; pending grading from completed classes remains visible.
    const activeClasses = classes.filter((row) => getEffectiveClassStatus(row, nowMs) === 'active');
    const classById = new Map(classes.map((row) => [row.id, row]));

    // 1. Pending class join requests (up to 2 individual requests, or fallback summary if class detail hasn't resolved)
    if (pendingJoinRequests.length > 0) {
        const sortedRequests = [...pendingJoinRequests].sort((a, b) => b.joinedAt - a.joinedAt);
        for (const req of sortedRequests.slice(0, 2)) {
            const parts: string[] = ['Join request'];
            if (req.seatsRemaining !== null) {
                parts.push(
                    req.seatsRemaining <= 0
                        ? 'Class full'
                        : `${req.seatsRemaining} ${req.seatsRemaining === 1 ? 'seat' : 'seats'} left`,
                );
            } else if (req.classCode) {
                parts.push(req.classCode);
            }
            const age = formatRelativeAge(req.joinedAt, nowMs);
            if (age) parts.push(age);

            items.push({
                id: `join:${req.classId}:${req.studentId}`,
                kind: 'join-request',
                tone: 'sage',
                title: `${req.studentName} requested to join ${req.className}`,
                subtitle: parts.join(' · '),
                classId: req.classId,
                className: req.className,
                studentId: req.studentId,
                studentName: req.studentName,
            });
        }
    } else if (pendingRequestsLoaded) {
        const classesWithPending = activeClasses
            .filter((row) => row.pendingRequestCount > 0)
            .sort((a, b) => b.pendingRequestCount - a.pendingRequestCount);
        const totalPending = classesWithPending.reduce((sum, row) => sum + row.pendingRequestCount, 0);
        if (totalPending > 0 && classesWithPending[0]) {
            const first = classesWithPending[0];
            items.push({
                id: `join-summary:${first.id}`,
                kind: 'join-summary',
                tone: 'sage',
                title: `${totalPending} class join ${totalPending === 1 ? 'request' : 'requests'}`,
                subtitle: [
                    first.name,
                    classesWithPending.length > 1 ? `+${classesWithPending.length - 1} more classes` : '',
                ]
                    .filter(Boolean)
                    .join(' · '),
                classId: first.id,
                className: first.name,
            });
        }
    }

    // 2. Oldest ungraded Writing submissions (up to 3 when no join/homework items, else 2)
    const pendingWriting = writingRows
        .filter((row) => row.markingStatus === 'pending-review')
        .sort((a, b) => a.submittedAt - b.submittedAt);

    // 3. Overdue / active homework assignments needing follow-up (up to 2)
    const followUpHomework = homeworkRows
        .filter(
            (row) =>
                !row.archived &&
                (row.status === 'active' || row.status === 'past_due') &&
                Number.isFinite(row.stats?.totalAssigned) &&
                row.stats.totalAssigned > 0 &&
                Number.isFinite(row.stats?.submitted) &&
                row.stats.submitted >= 0 &&
                row.stats.submitted < row.stats.totalAssigned &&
                Number.isFinite(row.scheduling?.dueDate) &&
                row.scheduling.dueDate < nowMs,
        )
        .sort((a, b) => b.scheduling.dueDate - a.scheduling.dueDate);

    const writingLimit = items.length === 0 && followUpHomework.length === 0 ? 3 : 2;
    const shownWriting = pendingWriting.slice(0, writingLimit);
    const remainingWriting = Math.max(0, pendingWriting.length - shownWriting.length);

    shownWriting.forEach((submission, idx) => {
        const studentName = submission.studentName?.trim() || 'Student';
        const testTitle = submission.testMeta?.testTitle?.trim() || 'Writing submission';
        const className = submission.context?.className || classById.get(submission.context?.classId ?? '')?.name;
        const waitAge = formatRelativeAge(submission.submittedAt, nowMs);
        const subParts: string[] = [];
        if (idx === 0 && waitAge) {
            subParts.push(`Oldest ungraded (${waitAge})`);
        } else if (waitAge) {
            subParts.push(`Waiting ${waitAge}`);
        } else {
            subParts.push('Pending review');
        }
        if (className) subParts.push(className);
        if (idx === 0 && remainingWriting > 0) {
            subParts.push(`${remainingWriting} ${remainingWriting === 1 ? 'other' : 'others'} waiting`);
        }

        items.push({
            id: `writing:${submission.id}`,
            kind: 'writing',
            tone: 'terra',
            title: `${studentName} · ${testTitle}`,
            subtitle: subParts.join(' · '),
            submissionId: submission.id,
            studentName,
        });
    });

    for (const hw of followUpHomework.slice(0, 2)) {
        const title = hw.title?.trim() || hw.materialTitle?.trim() || 'Homework assignment';
        const targetLabel = getHomeworkTargetText(hw);
        const submitted = hw.stats.submitted;
        const total = hw.stats.totalAssigned;
        const missing = Math.max(0, total - submitted);
        const overdueAge = formatRelativeAge(hw.scheduling.dueDate, nowMs);
        const subParts = [
            overdueAge ? `Overdue ${overdueAge}` : 'Overdue',
            `${missing} not submitted`,
        ];

        items.push({
            id: `homework:${hw.id}`,
            kind: 'homework',
            tone: 'amber',
            title: `${targetLabel} · ${title} (${submitted}/${total})`,
            subtitle: subParts.join(' · '),
            homeworkId: hw.id,
            homeworkTitle: title,
        });
    }

    return items;
}

export function formatRecentResultScore(result: TestResultRecord): string {
    if (typeof result.bandScore === 'number' && Number.isFinite(result.bandScore) && result.bandScore > 0) {
        const normalized = Number.isInteger(result.bandScore)
            ? result.bandScore.toFixed(1)
            : String(Math.round(result.bandScore * 10) / 10);
        return `Band ${normalized}`;
    }
    if (
        typeof result.thcsData?.scaledScore === 'number' &&
        Number.isFinite(result.thcsData.scaledScore)
    ) {
        const scaled = Math.round(result.thcsData.scaledScore * 10) / 10;
        return `${scaled}/10`;
    }
    if (
        typeof result.totalScore === 'number' &&
        typeof result.maxScore === 'number' &&
        Number.isFinite(result.totalScore) &&
        Number.isFinite(result.maxScore) &&
        result.maxScore > 0
    ) {
        return `${result.totalScore}/${result.maxScore}`;
    }
    if (typeof result.percentage === 'number' && Number.isFinite(result.percentage)) {
        return `${Math.round(result.percentage)}%`;
    }
    return 'Graded';
}

export type TeacherStatsPeriod = 'week' | 'month';

export interface TeacherHomeStats {
    readonly period: TeacherStatsPeriod;
    readonly periodLabel: string;
    readonly writing: {
        readonly gradedCount: number;
        readonly totalCount: number;
        readonly pendingCount: number;
        readonly percent: number;
    };
    readonly speaking: {
        readonly gradedCount: number;
        readonly totalCount: number;
        readonly pendingCount: number;
        readonly percent: number;
    };
    readonly homework: {
        readonly assignedInPeriod: number;
        readonly activeTotal: number;
        readonly submittedCount: number;
        readonly assignedSlotsCount: number;
        readonly submissionPercent: number;
    };
    readonly students: {
        readonly activeInPeriod: number;
        readonly onlineNow: number;
        readonly totalUnique: number;
        readonly percent: number;
    };
    readonly onlineTime: {
        readonly todaySeconds: number;
        readonly periodSeconds: number;
        readonly formattedToday: string;
        readonly formattedPeriod: string;
    };
}

export function formatDeskDuration(totalSeconds: number): string {
    const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
    const totalMinutes = Math.floor(safe / 60);
    if (totalMinutes < 1) {
        return safe > 0 ? '<1m' : '0m';
    }
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return `${minutes}m`;
    if (minutes === 0) return `${hours}h`;
    return `${hours}h ${minutes}m`;
}

export function buildTeacherHomeStats(params: {
    readonly period: TeacherStatsPeriod;
    readonly todayKey: string;
    readonly writingGradedCount: number;
    readonly writingTotalCount: number;
    readonly writingPendingCount: number;
    readonly speakingGradedCount?: number;
    readonly speakingTotalCount?: number;
    readonly speakingPendingCount?: number;
    readonly writingActivity: readonly { readonly studentId: string; readonly submittedAt: number }[];
    readonly resultActivity: readonly { readonly studentId: string; readonly timestampMs: number }[];
    readonly homeworkRows: readonly HomeworkAssignment[];
    readonly classes: readonly TeacherClassWithMembers[];
    readonly todaySeconds: number;
    readonly weekSeconds: number;
    readonly monthSeconds: number;
    readonly nowMs?: number;
}): TeacherHomeStats {
    const {
        period,
        todayKey,
        writingGradedCount,
        writingTotalCount,
        writingPendingCount,
        speakingGradedCount = 0,
        speakingTotalCount = 0,
        speakingPendingCount = 0,
        writingActivity,
        resultActivity,
        homeworkRows,
        classes,
        todaySeconds,
        weekSeconds,
        monthSeconds,
        nowMs = Date.now(),
    } = params;

    const periodStartKey =
        period === 'week' ? getMondayOfVietnamWeek(todayKey) : getFirstOfVietnamMonth(todayKey);
    const periodLabel = period === 'week' ? 'this week' : 'this month';

    // 1. Writing graded / total
    const safeGraded = Math.max(0, Math.trunc(writingGradedCount));
    const safeTotal = Math.max(safeGraded, Math.trunc(writingTotalCount));
    const safePending = Math.max(0, Math.trunc(writingPendingCount));
    const writingPercent = safeTotal > 0 ? Math.round((safeGraded / safeTotal) * 100) : 0;

    // 2. Speaking graded / total
    const safeSpeakGraded = Math.max(0, Math.trunc(speakingGradedCount));
    const safeSpeakTotal = Math.max(safeSpeakGraded, Math.trunc(speakingTotalCount));
    const safeSpeakPending = Math.max(0, Math.trunc(speakingPendingCount));
    const speakingPercent = safeSpeakTotal > 0 ? Math.round((safeSpeakGraded / safeSpeakTotal) * 100) : 0;

    // 3. Homework assigned in selected Asia/Ho_Chi_Minh period + active submission percentage
    let assignedInPeriod = 0;
    let activeTotal = 0;
    let submittedCount = 0;
    let assignedSlotsCount = 0;
    for (const row of homeworkRows) {
        if (row.archived || row.status === 'draft') continue;
        if (row.status === 'active' || row.status === 'past_due') {
            activeTotal += 1;
            const totalAssigned = Number(row.stats?.totalAssigned ?? 0);
            const submitted = Number(row.stats?.submitted ?? 0);
            if (Number.isFinite(totalAssigned) && totalAssigned > 0) {
                assignedSlotsCount += totalAssigned;
                submittedCount += Math.min(totalAssigned, Math.max(0, Number.isFinite(submitted) ? submitted : 0));
            }
        }
        const assignedAtMs = row.scheduling?.availableFrom ?? row.createdAt;
        if (typeof assignedAtMs === 'number' && Number.isFinite(assignedAtMs) && assignedAtMs > 0) {
            const assignedDayKey = toVietnamDayKey(assignedAtMs);
            if (assignedDayKey >= periodStartKey && assignedDayKey <= todayKey) {
                assignedInPeriod += 1;
            }
        }
    }
    const submissionPercent =
        assignedSlotsCount > 0 ? Math.round((submittedCount / assignedSlotsCount) * 100) : 0;

    // 3. Unique enrolled students vs active in period (effective 'active' classes only)
    const activeClasses = classes.filter((cls) => getEffectiveClassStatus(cls, nowMs) === 'active');
    const enrolledIds = new Set<string>();
    const onlineIds = new Set<string>();
    const activeStudentIds = new Set<string>();

    for (const cls of activeClasses) {
        for (const uid of cls.studentIds) {
            if (uid) enrolledIds.add(uid);
        }
        for (const member of cls.studentActivity ?? []) {
            if (!member.uid) continue;
            enrolledIds.add(member.uid);
            if (member.isOnline) {
                onlineIds.add(member.uid);
                activeStudentIds.add(member.uid);
            }
            if (member.lastActiveAt > 0) {
                const activeDay = toVietnamDayKey(member.lastActiveAt);
                if (activeDay >= periodStartKey && activeDay <= todayKey) {
                    activeStudentIds.add(member.uid);
                }
            }
        }
    }

    for (const entry of writingActivity) {
        if (!entry.studentId || !enrolledIds.has(entry.studentId)) continue;
        const dayKey = toVietnamDayKey(entry.submittedAt);
        if (dayKey >= periodStartKey && dayKey <= todayKey) {
            activeStudentIds.add(entry.studentId);
        }
    }

    for (const entry of resultActivity) {
        if (!entry.studentId || !enrolledIds.has(entry.studentId)) continue;
        const dayKey = toVietnamDayKey(entry.timestampMs);
        if (dayKey >= periodStartKey && dayKey <= todayKey) {
            activeStudentIds.add(entry.studentId);
        }
    }

    const totalUnique = enrolledIds.size;
    const activeInPeriod = activeStudentIds.size;
    const studentsPercent = totalUnique > 0 ? Math.round((activeInPeriod / totalUnique) * 100) : 0;

    // 4. Online desk time
    const periodSeconds = period === 'week' ? weekSeconds : monthSeconds;

    return {
        period,
        periodLabel,
        writing: {
            gradedCount: safeGraded,
            totalCount: safeTotal,
            pendingCount: safePending,
            percent: writingPercent,
        },
        speaking: {
            gradedCount: safeSpeakGraded,
            totalCount: safeSpeakTotal,
            pendingCount: safeSpeakPending,
            percent: speakingPercent,
        },
        homework: {
            assignedInPeriod,
            activeTotal,
            submittedCount,
            assignedSlotsCount,
            submissionPercent,
        },
        students: {
            activeInPeriod,
            onlineNow: onlineIds.size,
            totalUnique,
            percent: studentsPercent,
        },
        onlineTime: {
            todaySeconds,
            periodSeconds,
            formattedToday: formatDeskDuration(todaySeconds),
            formattedPeriod: formatDeskDuration(periodSeconds),
        },
    };
}
