import type { StudentHomeworkItem } from '../../../hooks/useHomeworkSubmission';
import type { HomeworkSubmission } from '../../../types/homework.types';
import { getEffectiveHomeworkDueDate } from '../../../services/homeworkManager';
import { isStudentExempted } from '../../../services/homeworkSubmissionService';
import { isBookHomeworkCompatibilityProjection } from '../../../services/book-homework/bookHomeworkCompatibilityProjection.service';

export type HomeworkTimelineView =
  | 'outstanding'
  | 'todo'
  | 'in_progress'
  | 'awaiting_grading'
  | 'graded'
  | 'all';

export type HomeworkDeadlineFilter =
  | 'all'
  | 'due_today_or_overdue'
  | 'upcoming'
  | 'this_week';

export interface HomeworkTimelineFilters {
  view: HomeworkTimelineView;
  classOrCourse: string;
  materialType: string;
  deadline: HomeworkDeadlineFilter;
  query: string;
}

export type HomeworkLifecycleKind =
  | 'scheduled_not_open'
  | 'overdue_allowed'
  | 'closed'
  | 'attempts_exhausted'
  | 'in_progress'
  | 'awaiting_grading'
  | 'graded'
  | 'optional_retake'
  | 'book_homework'
  | 'exempted'
  | 'todo';

export interface HomeworkLifecycleMeta {
  kind: HomeworkLifecycleKind;
  badgeLabel: string;
  policyReason: string | null;
  isOutstanding: boolean;
  isClosedGroup: boolean;
  isGradedSurface: boolean;
  canOptionalRetake: boolean;
  effectiveDueDate: number;
  isExempted: boolean;
  isBookHomework: boolean;
  visibleOutcomeLabel: string | null;
}

export interface HomeworkTimelineGroup {
  key: string;
  label: string;
  items: StudentHomeworkItem[];
  defaultExpanded: boolean;
  isClosedGroup?: boolean;
}

export const HOMEWORK_TABS: Array<{ key: HomeworkTimelineView; label: string }> = [
  { key: 'outstanding', label: 'Outstanding' },
  { key: 'todo', label: 'To do' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'awaiting_grading', label: 'Awaiting grading' },
  { key: 'graded', label: 'Graded' },
  { key: 'all', label: 'All' },
];

export function getHomeworkTargetLabel(
  target: StudentHomeworkItem['homework']['target'] | undefined,
): string | undefined {
  if (!target) return undefined;
  if ('className' in target && typeof target.className === 'string' && target.className) {
    return target.className;
  }
  if ('courseName' in target && typeof target.courseName === 'string' && target.courseName) {
    return target.courseName;
  }
  return undefined;
}

export function getSubmissionTimestamp(submission: HomeworkSubmission | null | undefined): number {
  if (!submission) return 0;
  const withGradedAt = submission as { gradedAt?: number; submittedAt?: number };
  return withGradedAt.gradedAt ?? withGradedAt.submittedAt ?? 0;
}

export function resolveItemEffectiveDueDate(item: StudentHomeworkItem, studentId: string): number {
  if (typeof item.effectiveDueDate === 'number' && Number.isFinite(item.effectiveDueDate)) {
    return item.effectiveDueDate;
  }
  if (item.homework && studentId) {
    return getEffectiveHomeworkDueDate(item.homework, studentId);
  }
  return item.homework?.scheduling?.dueDate ?? 0;
}

export function resolveItemExempted(item: StudentHomeworkItem, studentId: string): boolean {
  if (typeof item.isExempted === 'boolean') return item.isExempted;
  if (item.homework && studentId) return isStudentExempted(item.homework, studentId);
  return false;
}

export function getItemSubmissions(item: StudentHomeworkItem): HomeworkSubmission[] {
  if (Array.isArray(item.allSubmissions) && item.allSubmissions.length > 0) {
    return [...item.allSubmissions].sort((a, b) => (a.attemptNumber || 0) - (b.attemptNumber || 0));
  }
  return item.latestSubmission ? [item.latestSubmission] : [];
}

/**
 * Formats a permitted submission outcome in its native scale.
 * Strictly respects `canViewFeedback` — returns null when feedback/score is locked (HW-8).
 */
export function formatPermittedSubmissionOutcome(
  submission: HomeworkSubmission | null,
  canViewFeedback: boolean,
): string | null {
  if (!submission) return null;
  if (submission.status === 'in_progress') return 'In progress';
  if (!canViewFeedback) {
    return submission.status === 'graded' ? 'Awaiting release' : 'Awaiting grading';
  }
  if (typeof submission.bandScore === 'number' && submission.bandScore > 0) {
    return `Band ${submission.bandScore.toFixed(1)}`;
  }
  if (typeof submission.percentage === 'number') {
    return `${Math.round(submission.percentage)}%`;
  }
  if (submission.status === 'graded') return 'Graded';
  if (submission.status === 'submitted') return 'Awaiting grading';
  return null;
}

export function normalizeMaterialFamily(item: StudentHomeworkItem): string {
  if (isBookHomeworkCompatibilityProjection(item.homework) || item.bookProgressSummary != null) {
    return 'book';
  }
  const type = (item.homework.materialType || '').toLowerCase();
  const skill = (item.homework.materialSkill || '').toLowerCase();
  if (type.includes('thcs') || type.includes('thpt')) return 'thcs';
  if (skill === 'reading' || type.includes('reading')) return 'reading';
  if (skill === 'listening' || type.includes('listening')) return 'listening';
  if (skill === 'writing' || type.includes('writing')) return 'writing';
  if (skill === 'speaking' || type.includes('speaking')) return 'speaking';
  return 'other';
}

export function getMaterialFamilyLabel(family: string): string {
  switch (family) {
    case 'reading': return 'Reading';
    case 'listening': return 'Listening';
    case 'writing': return 'Writing';
    case 'speaking': return 'Speaking';
    case 'thcs': return 'THCS-THPT';
    case 'book': return 'Book';
    default: return 'Practice';
  }
}

export function getHomeworkLifecycleMeta(
  item: StudentHomeworkItem,
  studentId: string,
  nowMs: number = Date.now(),
): HomeworkLifecycleMeta {
  const effectiveDueDate = resolveItemEffectiveDueDate(item, studentId);
  const isExempted = resolveItemExempted(item, studentId);
  const isBookHomework = isBookHomeworkCompatibilityProjection(item.homework) || item.bookProgressSummary != null;
  const availableFrom = item.homework.scheduling?.availableFrom;
  const isScheduledNotOpen = typeof availableFrom === 'number' && availableFrom > nowMs;
  const isSubmitted = item.status === 'submitted';
  const isGraded = item.status === 'graded';
  const isCompleted = isSubmitted || isGraded;
  const isAttemptsExhausted =
    !isCompleted
    && !isScheduledNotOpen
    && !isExempted
    && item.homework.status !== 'closed'
    && !item.canSubmit
    && (item.attemptsRemaining === 0 || item.attemptsNullified === true);
  const isClosed =
    !isAttemptsExhausted
    && (
      item.homework.status === 'closed'
      || (!isCompleted && item.isOverdue && !item.canSubmit && !isScheduledNotOpen && !isExempted)
    );

  const visibleOutcomeLabel = isBookHomework
    ? (item.bookProgressSummary
      ? `${item.bookProgressSummary.submittedCount}/${item.bookProgressSummary.requiredCount} activities`
      : 'Book activities')
    : formatPermittedSubmissionOutcome(item.latestSubmission, item.canViewFeedback);

  if (isExempted) {
    return {
      kind: 'exempted',
      badgeLabel: 'Exempted',
      policyReason: 'You have been exempted from this assignment.',
      isOutstanding: false,
      isClosedGroup: true,
      isGradedSurface: false,
      canOptionalRetake: false,
      effectiveDueDate,
      isExempted: true,
      isBookHomework,
      visibleOutcomeLabel,
    };
  }

  if (isGraded) {
    return {
      kind: item.canSubmit ? 'optional_retake' : 'graded',
      badgeLabel: 'Graded',
      policyReason: item.canSubmit ? 'Optional retake available under teacher rules.' : null,
      isOutstanding: false,
      isClosedGroup: false,
      isGradedSurface: true,
      canOptionalRetake: Boolean(item.canSubmit && !isBookHomework),
      effectiveDueDate,
      isExempted: false,
      isBookHomework,
      visibleOutcomeLabel,
    };
  }

  if (isSubmitted) {
    return {
      kind: 'awaiting_grading',
      badgeLabel: 'Awaiting grading',
      policyReason: item.canSubmit ? 'Submitted. Optional retake available.' : 'Submitted and awaiting grading.',
      isOutstanding: false,
      isClosedGroup: false,
      isGradedSurface: false,
      canOptionalRetake: Boolean(item.canSubmit && !isBookHomework),
      effectiveDueDate,
      isExempted: false,
      isBookHomework,
      visibleOutcomeLabel,
    };
  }

  if (isClosed) {
    return {
      kind: 'closed',
      badgeLabel: 'Closed',
      policyReason: 'The deadline has passed and late submissions are closed.',
      isOutstanding: false,
      isClosedGroup: true,
      isGradedSurface: false,
      canOptionalRetake: false,
      effectiveDueDate,
      isExempted: false,
      isBookHomework,
      visibleOutcomeLabel,
    };
  }

  if (isAttemptsExhausted) {
    return {
      kind: 'attempts_exhausted',
      badgeLabel: 'No attempts left',
      policyReason: item.attemptsNullified
        ? 'Remaining attempts were disabled by your teacher.'
        : 'All permitted attempts have been used.',
      isOutstanding: false,
      isClosedGroup: true,
      isGradedSurface: false,
      canOptionalRetake: false,
      effectiveDueDate,
      isExempted: false,
      isBookHomework,
      visibleOutcomeLabel,
    };
  }

  if (isScheduledNotOpen) {
    return {
      kind: 'scheduled_not_open',
      badgeLabel: 'Scheduled',
      policyReason: `Opens ${new Date(availableFrom!).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`,
      isOutstanding: true,
      isClosedGroup: false,
      isGradedSurface: false,
      canOptionalRetake: false,
      effectiveDueDate,
      isExempted: false,
      isBookHomework,
      visibleOutcomeLabel,
    };
  }

  if (item.isOverdue && item.canSubmit) {
    return {
      kind: 'overdue_allowed',
      badgeLabel: item.latestSubmission?.status === 'in_progress' ? 'Overdue · In progress' : 'Overdue · Late allowed',
      policyReason: 'Past due date, but late submission is still allowed.',
      isOutstanding: true,
      isClosedGroup: false,
      isGradedSurface: false,
      canOptionalRetake: false,
      effectiveDueDate,
      isExempted: false,
      isBookHomework,
      visibleOutcomeLabel,
    };
  }

  if (item.status === 'in_progress' || (isBookHomework && item.attemptsUsed > 0 && item.status !== 'graded' && item.status !== 'submitted')) {
    const hasFulfilledAttempt =
      !isBookHomework
      && Array.isArray(item.allSubmissions)
      && item.allSubmissions.some((sub) => sub.status === 'submitted' || sub.status === 'graded');
    return {
      kind: 'in_progress',
      badgeLabel: isBookHomework
        ? 'Book · In progress'
        : hasFulfilledAttempt
          ? 'Retake in progress'
          : 'In progress',
      policyReason: hasFulfilledAttempt ? 'Optional retake in progress; an earlier attempt is already submitted.' : null,
      isOutstanding: !hasFulfilledAttempt,
      isClosedGroup: false,
      isGradedSurface: hasFulfilledAttempt && Boolean(item.allSubmissions?.some((sub) => sub.status === 'graded')),
      canOptionalRetake: false,
      effectiveDueDate,
      isExempted: false,
      isBookHomework,
      visibleOutcomeLabel,
    };
  }

  return {
    kind: isBookHomework ? 'book_homework' : 'todo',
    badgeLabel: isBookHomework ? 'Book homework' : 'To do',
    policyReason: null,
    isOutstanding: true,
    isClosedGroup: false,
    isGradedSurface: false,
    canOptionalRetake: false,
    effectiveDueDate,
    isExempted: false,
    isBookHomework,
    visibleOutcomeLabel,
  };
}

function startOfLocalDayMs(nowMs: number, dayOffset = 0): number {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  return d.getTime();
}

/**
 * Returns the start of next Monday (00:00:00.000 local time) for the calendar week containing `nowMs`.
 */
function startOfNextCalendarWeekMs(nowMs: number): number {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  const dayOfWeek = d.getDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const daysUntilNextMonday = dayOfWeek === 0 ? 1 : 8 - dayOfWeek;
  d.setDate(d.getDate() + daysUntilNextMonday);
  return d.getTime();
}

export function filterHomeworkItems(
  items: readonly StudentHomeworkItem[],
  filters: HomeworkTimelineFilters,
  studentId: string,
  nowMs: number = Date.now(),
): StudentHomeworkItem[] {
  const normalizedQuery = filters.query.trim().toLowerCase();
  const endOfTodayMs = startOfLocalDayMs(nowMs, 1) - 1;
  const endOfWeekMs = startOfNextCalendarWeekMs(nowMs) - 1;

  return items.filter((item) => {
    const meta = getHomeworkLifecycleMeta(item, studentId, nowMs);

    // View filter
    if (filters.view === 'outstanding' && !meta.isOutstanding && !meta.isClosedGroup) return false;
    if (filters.view === 'todo' && !(meta.kind === 'todo' || meta.kind === 'book_homework' || meta.kind === 'scheduled_not_open' || (meta.kind === 'overdue_allowed' && item.status !== 'in_progress' && item.latestSubmission?.status !== 'in_progress'))) return false;
    if (filters.view === 'in_progress' && !(item.status === 'in_progress' || item.latestSubmission?.status === 'in_progress' || meta.kind === 'in_progress')) return false;
    if (filters.view === 'awaiting_grading' && item.status !== 'submitted') return false;
    if (filters.view === 'graded' && item.status !== 'graded') return false;

    // Class / Course filter
    if (filters.classOrCourse !== 'all') {
      const targetName = getHomeworkTargetLabel(item.homework.target) || '';
      if (targetName !== filters.classOrCourse) return false;
    }

    // Material filter
    if (filters.materialType !== 'all') {
      if (normalizeMaterialFamily(item) !== filters.materialType) return false;
    }

    // Deadline filter
    if (filters.deadline !== 'all') {
      const due = meta.effectiveDueDate;
      if (filters.deadline === 'due_today_or_overdue' && !(due > 0 && due <= endOfTodayMs)) return false;
      if (filters.deadline === 'upcoming' && !(due > endOfTodayMs)) return false;
      if (filters.deadline === 'this_week' && !(due >= startOfLocalDayMs(nowMs, 0) && due <= endOfWeekMs)) return false;
    }

    // Local search (never matches hidden scores/feedback; HW-8)
    if (normalizedQuery) {
      const haystack = [
        item.homework.title,
        item.homework.materialTitle,
        getHomeworkTargetLabel(item.homework.target),
        item.homework.materialSkill,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(normalizedQuery)) return false;
    }

    return true;
  });
}

/**
 * Groups filtered homework items into deadline timeline groups (HW-2).
 */
export function buildHomeworkTimelineGroups(
  items: readonly StudentHomeworkItem[],
  view: HomeworkTimelineView,
  studentId: string,
  nowMs: number = Date.now(),
): HomeworkTimelineGroup[] {
  if (view === 'awaiting_grading' || view === 'graded') {
    const getHistorySortTime = (item: StudentHomeworkItem): number =>
      getSubmissionTimestamp(item.latestSubmission)
      || item.bookProgressSummary?.latestSubmittedAt
      || resolveItemEffectiveDueDate(item, studentId);
    const sortedHistory = [...items].sort((a, b) => getHistorySortTime(b) - getHistorySortTime(a));
    return sortedHistory.length > 0
      ? [{
        key: view === 'graded' ? 'history_graded' : 'history_awaiting',
        label: view === 'graded' ? 'Graded (newest first)' : 'Awaiting grading (newest first)',
        items: sortedHistory,
        defaultExpanded: true,
      }]
      : [];
  }

  const startToday = startOfLocalDayMs(nowMs, 0);
  const startTomorrow = startOfLocalDayMs(nowMs, 1);
  const startDayAfterTomorrow = startOfLocalDayMs(nowMs, 2);
  const startNextWeek = startOfNextCalendarWeekMs(nowMs);

  const buckets: Record<string, StudentHomeworkItem[]> = {
    overdue: [],
    today: [],
    tomorrow: [],
    later_this_week: [],
    later_weeks: [],
    completed_all: [],
    closed: [],
  };

  for (const item of items) {
    const meta = getHomeworkLifecycleMeta(item, studentId, nowMs);
    if (meta.isClosedGroup) {
      buckets.closed.push(item);
      continue;
    }
    if (!meta.isOutstanding) {
      buckets.completed_all.push(item);
      continue;
    }
    const due = meta.effectiveDueDate;
    if (due > 0 && due < nowMs) {
      buckets.overdue.push(item);
    } else if (due >= startToday && due < startTomorrow) {
      buckets.today.push(item);
    } else if (due >= startTomorrow && due < startDayAfterTomorrow) {
      buckets.tomorrow.push(item);
    } else if (due >= startDayAfterTomorrow && due < startNextWeek) {
      buckets.later_this_week.push(item);
    } else {
      buckets.later_weeks.push(item);
    }
  }

  const byDueAsc = (a: StudentHomeworkItem, b: StudentHomeworkItem) =>
    resolveItemEffectiveDueDate(a, studentId) - resolveItemEffectiveDueDate(b, studentId)
    || a.homework.id.localeCompare(b.homework.id);

  const bySubmittedDesc = (a: StudentHomeworkItem, b: StudentHomeworkItem) =>
    getSubmissionTimestamp(b.latestSubmission) - getSubmissionTimestamp(a.latestSubmission);

  const groups: HomeworkTimelineGroup[] = [];
  if (buckets.overdue.length > 0) {
    groups.push({ key: 'overdue', label: 'Overdue', items: buckets.overdue.sort(byDueAsc), defaultExpanded: true });
  }
  if (buckets.today.length > 0) {
    groups.push({ key: 'today', label: 'Today', items: buckets.today.sort(byDueAsc), defaultExpanded: true });
  }
  if (buckets.tomorrow.length > 0) {
    groups.push({ key: 'tomorrow', label: 'Tomorrow', items: buckets.tomorrow.sort(byDueAsc), defaultExpanded: true });
  }
  if (buckets.later_this_week.length > 0) {
    // Group upcoming days this week by distinct weekday in Vietnam local time (HW-2, Q48)
    const sortedThisWeek = [...buckets.later_this_week].sort(byDueAsc);
    const dayKeyFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const weekdayFmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Ho_Chi_Minh',
      weekday: 'long',
    });
    const byDay = new Map<string, { label: string; items: StudentHomeworkItem[] }>();
    for (const item of sortedThisWeek) {
      const due = resolveItemEffectiveDueDate(item, studentId);
      const dateObj = new Date(due);
      const dayKey = `day_${dayKeyFmt.format(dateObj)}`;
      const dayLabel = weekdayFmt.format(dateObj);
      const bucket = byDay.get(dayKey) ?? { label: dayLabel, items: [] };
      bucket.items.push(item);
      byDay.set(dayKey, bucket);
    }
    for (const [key, bucket] of byDay.entries()) {
      groups.push({ key, label: bucket.label, items: bucket.items, defaultExpanded: true });
    }
  }
  if (buckets.later_weeks.length > 0) {
    // Progressive per-week collapsible groups for future weeks (HW-2)
    const sortedFuture = [...buckets.later_weeks].sort(byDueAsc);
    const byWeek = new Map<string, { label: string; items: StudentHomeworkItem[] }>();
    for (const item of sortedFuture) {
      const due = resolveItemEffectiveDueDate(item, studentId);
      if (!due) {
        const bucket = byWeek.get('no_deadline') ?? { label: 'No deadline', items: [] };
        bucket.items.push(item);
        byWeek.set('no_deadline', bucket);
        continue;
      }
      const d = new Date(due);
      const day = d.getDay();
      const diffToMonday = day === 0 ? -6 : 1 - day;
      const monday = new Date(d);
      monday.setHours(0, 0, 0, 0);
      monday.setDate(d.getDate() + diffToMonday);
      const weekKey = `week_${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
      const weekLabel = `Week of ${monday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
      const bucket = byWeek.get(weekKey) ?? { label: weekLabel, items: [] };
      bucket.items.push(item);
      byWeek.set(weekKey, bucket);
    }
    for (const [weekKey, bucket] of byWeek.entries()) {
      groups.push({ key: weekKey, label: bucket.label, items: bucket.items, defaultExpanded: false });
    }
  }
  if (view === 'all' && buckets.completed_all.length > 0) {
    groups.push({ key: 'completed_all', label: 'Submitted & Graded', items: buckets.completed_all.sort(bySubmittedDesc), defaultExpanded: true });
  }
  if (buckets.closed.length > 0) {
    groups.push({ key: 'closed', label: 'Closed', items: buckets.closed.sort(byDueAsc), defaultExpanded: false, isClosedGroup: true });
  }

  return groups;
}
