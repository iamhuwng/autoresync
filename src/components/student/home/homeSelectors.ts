import type { StudentHomeworkItem } from '../../../hooks/useHomeworkSubmission';
import type { StudentShellLiveSession } from '../../../hooks/useStudentShellData';
import { getEffectiveHomeworkDueDate } from '../../../services/homeworkManager';
import { isStudentExempted } from '../../../services/homeworkSubmissionService';
import { storage } from '../../../core/platform/storage';
import { isReadingV2RuntimeDraft } from '../../../services/reading-v2/readingV2RuntimeDraft.service';

const SOLO_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

export interface PendingWritingReviewItem {
  id: string;
  testTitle: string;
  submittedAt: number;
  contextType: string;
}

export interface HomeAttentionItem {
  id: string;
  kind: 'live' | 'overdue' | 'due_today' | 'upcoming' | 'pending_review' | 'feedback';
  title: string;
  statusLabel: string;
  secondaryMeta?: string;
  liveSession?: StudentShellLiveSession;
  homeworkItem?: StudentHomeworkItem;
  resultId?: string;
  sortRank: number;
  sortTime: number;
}

export interface HomeAttentionResult {
  items: HomeAttentionItem[];
  pyramidItems: HomeAttentionItem[];
  overflowItems: HomeAttentionItem[];
  liveSessions: StudentShellLiveSession[];
  hasUrgentOrLive: boolean;
}

export interface HomeAssignedWorkSummary {
  dueTodayOrOverdueCount: number;
  upcomingCount: number;
  outstandingCount: number;
  inProgressCount: number;
}

export interface HomeAgendaDeadlineMarker {
  homeworkId: string;
  title: string;
  className?: string;
  dueDateMs: number;
  localDateKey: string;
  timeLabel: string;
  status: StudentHomeworkItem['status'];
  homeworkItem: StudentHomeworkItem;
}

export interface HomeUnfinishedActivity {
  id: string;
  materialId: string;
  title: string;
  progressLabel: string;
  percentComplete: number | null;
  lastSavedAt: number;
  isWriting?: boolean;
  materialKind?: 'solo' | 'writing' | 'reading-v2';
  readingV2ProjectionId?: string;
}

export interface HomeReviewProgramEntry {
  programKey: string;
  programLabel: string;
  latestResultId: string;
  testTitle: string;
  nativeScoreLabel: string;
  submittedAt: number;
  trendLabel: string | null;
  comparableCount: number;
}

export interface HomeTestResultLike {
  resultId?: string;
  id?: string;
  testId?: string;
  testTitle?: string;
  testType?: string;
  testSkill?: string;
  totalScore?: number;
  maxScore?: number;
  percentage?: number;
  bandScore?: number;
  submittedAt?: number;
  createdAt?: number;
  bookId?: string;
  activityId?: string;
  bookScoreLabel?: string | null;
}

const CURATED_GREETING_SUBLINES = [
  'A quiet space for what matters next.',
  'Pick one focused step and build from there.',
  'Steady progress adds up one session at a time.',
  'Everything due and in progress, organized in one place.',
  'Start with the clearest next step for today.',
];

export function getStableGreetingSubline(now: Date = new Date()): string {
  const dayOrdinal = Math.floor(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000,
  );
  return CURATED_GREETING_SUBLINES[Math.abs(dayOrdinal) % CURATED_GREETING_SUBLINES.length];
}

export function formatLocalDateKey(timestampMs: number): string {
  const date = new Date(timestampMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isSameLocalDay(timestampA: number, timestampB: number): boolean {
  return formatLocalDateKey(timestampA) === formatLocalDateKey(timestampB);
}

export function resolveEffectiveDueDate(
  item: StudentHomeworkItem,
  studentId: string,
): number {
  if (typeof item.effectiveDueDate === 'number' && Number.isFinite(item.effectiveDueDate)) {
    return item.effectiveDueDate;
  }
  if (item.homework && studentId) {
    return getEffectiveHomeworkDueDate(item.homework, studentId);
  }
  return item.homework?.scheduling?.dueDate ?? 0;
}

export function resolveIsExempted(
  item: StudentHomeworkItem,
  studentId: string,
): boolean {
  if (typeof item.isExempted === 'boolean') {
    return item.isExempted;
  }
  if (item.homework && studentId) {
    return isStudentExempted(item.homework, studentId);
  }
  return false;
}

function isActionableOutstanding(item: StudentHomeworkItem, studentId: string): boolean {
  if (resolveIsExempted(item, studentId)) return false;
  if (item.status === 'submitted' || item.status === 'graded') return false;
  // Optional retake in progress after an already-fulfilled attempt is NOT unfulfilled outstanding work (HW-6, HM-6, Q59)
  if (
    item.status === 'in_progress'
    && Array.isArray(item.allSubmissions)
    && item.allSubmissions.some((sub) => sub.status === 'submitted' || sub.status === 'graded')
  ) {
    return false;
  }
  if (item.homework?.status === 'closed') return false;
  if (item.isOverdue && !item.canSubmit) return false;
  if (!item.canSubmit && (item.attemptsRemaining === 0 || item.attemptsNullified === true)) {
    return false;
  }
  return true;
}

function getHomeworkTargetLabel(target: StudentHomeworkItem['homework']['target'] | undefined): string | undefined {
  if (!target) return undefined;
  if ('className' in target && typeof target.className === 'string' && target.className) {
    return target.className;
  }
  if ('courseName' in target && typeof target.courseName === 'string' && target.courseName) {
    return target.courseName;
  }
  return undefined;
}

function getHomeworkTitle(homework: StudentHomeworkItem['homework']): string {
  return homework.title || homework.materialTitle || 'Homework assignment';
}

function getSubmissionGradedOrSubmittedAt(submission: StudentHomeworkItem['latestSubmission']): number {
  if (!submission) return 0;
  const withGradedAt = submission as { gradedAt?: number; submittedAt?: number };
  return withGradedAt.gradedAt ?? withGradedAt.submittedAt ?? 0;
}

function formatShortTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatShortDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Builds ranked Home Attention items (HM-3, HM-4).
 * Rank:
 * 1. Joinable live sessions (NEVER hidden in overflow)
 * 2. Overdue & due-today actionable homework by earliest effective deadline
 * 3. Upcoming homework (next 7 days) & pending Writing reviews / recently graded feedback
 */
export function buildAttentionItems(params: {
  classLiveSessions: readonly StudentShellLiveSession[];
  homeworkItems: readonly StudentHomeworkItem[];
  pendingWritingReviews: readonly PendingWritingReviewItem[];
  studentId: string;
  nowMs?: number;
}): HomeAttentionResult {
  const nowMs = params.nowMs ?? Date.now();
  const liveItems: HomeAttentionItem[] = params.classLiveSessions.map((session) => ({
    id: `live:${session.code}`,
    kind: 'live',
    title: session.title || 'Live Session',
    statusLabel: session.status === 'in-progress' ? 'Live now · In progress' : 'Live now · Join',
    secondaryMeta: session.className,
    liveSession: session,
    sortRank: 0,
    sortTime: session.createdAt || 0,
  }));

  const homeworkAttention: HomeAttentionItem[] = [];
  const sevenDaysFromNow = nowMs + 7 * 24 * 60 * 60 * 1000;
  const recentGradedCutoff = nowMs - 7 * 24 * 60 * 60 * 1000;

  for (const item of params.homeworkItems) {
    if (resolveIsExempted(item, params.studentId)) continue;
    const dueMs = resolveEffectiveDueDate(item, params.studentId);

    if (isActionableOutstanding(item, params.studentId)) {
      if (dueMs > 0 && dueMs < nowMs) {
        homeworkAttention.push({
          id: `hw:${item.homework.id}`,
          kind: 'overdue',
          title: getHomeworkTitle(item.homework),
          statusLabel: `Overdue · ${formatShortDate(dueMs)}`,
          secondaryMeta: getHomeworkTargetLabel(item.homework.target),
          homeworkItem: item,
          sortRank: 1,
          sortTime: dueMs,
        });
      } else if (dueMs > 0 && isSameLocalDay(dueMs, nowMs)) {
        homeworkAttention.push({
          id: `hw:${item.homework.id}`,
          kind: 'due_today',
          title: getHomeworkTitle(item.homework),
          statusLabel: `Due today · ${formatShortTime(dueMs)}`,
          secondaryMeta: getHomeworkTargetLabel(item.homework.target),
          homeworkItem: item,
          sortRank: 2,
          sortTime: dueMs,
        });
      } else if (dueMs > nowMs && dueMs <= sevenDaysFromNow) {
        homeworkAttention.push({
          id: `hw:${item.homework.id}`,
          kind: 'upcoming',
          title: getHomeworkTitle(item.homework),
          statusLabel: `Due ${formatShortDate(dueMs)}`,
          secondaryMeta: getHomeworkTargetLabel(item.homework.target),
          homeworkItem: item,
          sortRank: 3,
          sortTime: dueMs,
        });
      }
      continue;
    }

    // Recently graded homework with released feedback (strictly from existing fields, no feedbackViewedAt write; OQ 6)
    const gradedAt = getSubmissionGradedOrSubmittedAt(item.latestSubmission);
    if (
      item.status === 'graded'
      && item.canViewFeedback
      && item.latestSubmission?.resultId
      && gradedAt >= recentGradedCutoff
    ) {
      homeworkAttention.push({
        id: `feedback:${item.latestSubmission.resultId}`,
        kind: 'feedback',
        title: getHomeworkTitle(item.homework),
        statusLabel: 'Feedback ready',
        secondaryMeta: getHomeworkTargetLabel(item.homework.target),
        homeworkItem: item,
        resultId: item.latestSubmission.resultId,
        sortRank: 4,
        sortTime: -gradedAt,
      });
    }
  }

  const pendingItems: HomeAttentionItem[] = params.pendingWritingReviews.map((review) => ({
    id: `pending:${review.id}`,
    kind: 'pending_review',
    title: review.testTitle,
    statusLabel: 'Pending teacher review',
    resultId: review.id,
    sortRank: 4,
    sortTime: -(review.submittedAt || 0),
  }));

  const nonLiveSorted = [...homeworkAttention, ...pendingItems].sort((a, b) => {
    if (a.sortRank !== b.sortRank) return a.sortRank - b.sortRank;
    if (a.sortTime !== b.sortTime) return a.sortTime - b.sortTime;
    return a.id.localeCompare(b.id);
  });

  const allItems = [...liveItems, ...nonLiveSorted];
  const hasUrgentOrLive = allItems.some(
    (item) => item.kind === 'live' || item.kind === 'overdue' || item.kind === 'due_today',
  );

  // Pyramid shows up to 3 items; live sessions are never hidden in overflow (HM-4).
  const pyramidItems = allItems.slice(0, 3);
  const overflowItems = allItems.slice(3);

  return {
    items: allItems,
    pyramidItems,
    overflowItems,
    liveSessions: [...params.classLiveSessions],
    hasUrgentOrLive,
  };
}

/**
 * Computes accurate Assigned Work counts (HM-6) without double counting.
 */
export function buildAssignedWorkSummary(
  homeworkItems: readonly StudentHomeworkItem[],
  studentId: string,
  nowMs: number = Date.now(),
): HomeAssignedWorkSummary {
  let dueTodayOrOverdueCount = 0;
  let upcomingCount = 0;
  let inProgressCount = 0;

  for (const item of homeworkItems) {
    if (!isActionableOutstanding(item, studentId)) continue;
    if (item.status === 'in_progress') {
      inProgressCount += 1;
    }
    const dueMs = resolveEffectiveDueDate(item, studentId);
    if (dueMs > 0 && (dueMs < nowMs || isSameLocalDay(dueMs, nowMs))) {
      dueTodayOrOverdueCount += 1;
    } else {
      upcomingCount += 1;
    }
  }

  return {
    dueTodayOrOverdueCount,
    upcomingCount,
    outstandingCount: dueTodayOrOverdueCount + upcomingCount,
    inProgressCount,
  };
}

/**
 * Projects read-only effective homework deadlines for the Study Agenda (AG-1, HM-1).
 */
export function buildAgendaDeadlineMarkers(
  homeworkItems: readonly StudentHomeworkItem[],
  studentId: string,
): HomeAgendaDeadlineMarker[] {
  const markers: HomeAgendaDeadlineMarker[] = [];

  for (const item of homeworkItems) {
    if (resolveIsExempted(item, studentId)) continue;
    const dueMs = resolveEffectiveDueDate(item, studentId);
    if (!dueMs || !Number.isFinite(dueMs)) continue;

    markers.push({
      homeworkId: item.homework.id,
      title: getHomeworkTitle(item.homework),
      className: getHomeworkTargetLabel(item.homework.target),
      dueDateMs: dueMs,
      localDateKey: formatLocalDateKey(dueMs),
      timeLabel: formatShortTime(dueMs),
      status: item.status,
      homeworkItem: item,
    });
  }

  return markers.sort((a, b) => a.dueDateMs - b.dueDateMs || a.homeworkId.localeCompare(b.homeworkId));
}

function classifyResultProgram(result: HomeTestResultLike): {
  key: string;
  label: string;
  nativeScoreLabel: string;
  comparableNumeric: number | null;
  scaleKey: string;
} | null {
  const testType = (result.testType || '').toLowerCase();
  const hasBook = Boolean(result.bookId || result.activityId || testType.includes('book'));

  if (hasBook) {
    const score = typeof result.totalScore === 'number' && typeof result.maxScore === 'number' && result.maxScore > 0
      ? `${result.totalScore}/${result.maxScore}`
      : typeof result.percentage === 'number'
      ? `${Math.round(result.percentage)}%`
      : 'Completed';
    const numeric = typeof result.percentage === 'number'
      ? result.percentage
      : (typeof result.totalScore === 'number' && typeof result.maxScore === 'number' && result.maxScore > 0
        ? (result.totalScore / result.maxScore) * 100
        : null);
    return {
      key: 'book',
      label: 'Book Activity',
      nativeScoreLabel: score,
      comparableNumeric: numeric,
      scaleKey: 'book_pct',
    };
  }

  if (testType.includes('thcs') || testType.includes('thpt')) {
    const scoreTen = typeof result.totalScore === 'number' && typeof result.maxScore === 'number' && result.maxScore > 0
      ? (result.totalScore / result.maxScore) * 10
      : typeof result.percentage === 'number'
      ? result.percentage / 10
      : null;
    return {
      key: 'thcs',
      label: 'THCS-THPT',
      nativeScoreLabel: scoreTen !== null ? `${scoreTen.toFixed(1)}/10` : 'Recorded',
      comparableNumeric: scoreTen,
      scaleKey: 'thcs_10',
    };
  }

  const markingStatus = String((result as { markingStatus?: string }).markingStatus || '').toLowerCase();
  const isPendingWriting =
    markingStatus === 'pending-review'
    || markingStatus === 'pending_review'
    || markingStatus === 'ungraded'
    || markingStatus === 'awaiting-grading';

  if (isPendingWriting) {
    return null;
  }

  if (testType === 'book-activity' || Boolean(result.bookId && result.activityId)) {
    return {
      key: 'books',
      label: 'Books',
      nativeScoreLabel:
        typeof result.bookScoreLabel === 'string' && result.bookScoreLabel.trim()
          ? result.bookScoreLabel.trim()
          : 'Recorded',
      comparableNumeric: null,
      scaleKey: 'book_activity',
    };
  }

  const rawSkill = String(result.testSkill || '').toLowerCase();
  const normalizedIeltsSkill =
    rawSkill === 'reading' || testType.includes('reading')
      ? 'reading'
      : rawSkill === 'listening' || testType.includes('listening')
        ? 'listening'
        : rawSkill === 'writing' || testType.includes('writing')
          ? 'writing'
          : rawSkill === 'speaking' || testType.includes('speaking')
            ? 'speaking'
            : '';

  if (typeof result.bandScore === 'number' && result.bandScore >= 0) {
    return {
      key: 'ielts',
      label: 'IELTS',
      nativeScoreLabel: `Band ${result.bandScore.toFixed(1)}`,
      comparableNumeric: result.bandScore,
      scaleKey: normalizedIeltsSkill ? `ielts_band_${normalizedIeltsSkill}` : 'ielts_band',
    };
  }

  if (typeof result.percentage === 'number') {
    const isIelts = testType.includes('ielts') || Boolean(normalizedIeltsSkill);
    return {
      key: isIelts ? 'ielts' : 'general',
      label: isIelts ? 'IELTS' : 'Practice',
      nativeScoreLabel: `${Math.round(result.percentage)}%`,
      comparableNumeric: result.percentage,
      scaleKey: isIelts
        ? (normalizedIeltsSkill ? `ielts_pct_${normalizedIeltsSkill}` : 'ielts_pct')
        : 'pct',
    };
  }

  return null;
}

/**
 * Collects resultIds belonging to homework assignments whose feedback/score is currently locked (HW-8).
 */
export function buildLockedHomeworkResultIds(
  homeworkItems: readonly StudentHomeworkItem[],
): Set<string> {
  const locked = new Set<string>();
  for (const item of homeworkItems) {
    if (item.canViewFeedback) continue;
    if (item.latestSubmission?.resultId) {
      locked.add(item.latestSubmission.resultId);
    }
    if (Array.isArray(item.allSubmissions)) {
      for (const sub of item.allSubmissions) {
        if (sub.resultId) locked.add(sub.resultId);
      }
    }
  }
  return locked;
}

/**
 * Collects resultIds belonging to homework assignments positively confirmed released (HW-8, CJ-5).
 */
export function buildReleasedHomeworkResultIds(
  homeworkItems: readonly StudentHomeworkItem[],
): Set<string> {
  const released = new Set<string>();
  for (const item of homeworkItems) {
    if (!item.canViewFeedback) continue;
    if (item.latestSubmission?.resultId) {
      released.add(item.latestSubmission.resultId);
    }
    if (Array.isArray(item.allSubmissions)) {
      for (const sub of item.allSubmissions) {
        if (sub.resultId) released.add(sub.resultId);
      }
    }
  }
  return released;
}

export interface ReviewProgramReleasePolicy {
  readonly homeworkReleaseReady?: boolean;
  readonly releasedHomeworkResultIds?: ReadonlySet<string>;
}

/**
 * Builds Review & Improve program entries in native scales (HM-8, Q37, Q41, HW-8).
 * Never blends unlike scales into a universal average and fails closed on homework scores
 * until release policy is positively confirmed.
 */
export function buildReviewAndImprovePrograms(
  results: readonly HomeTestResultLike[],
  lockedResultIds: ReadonlySet<string> = new Set(),
  releasePolicy?: ReviewProgramReleasePolicy,
): HomeReviewProgramEntry[] {
  const byProgram = new Map<string, Array<{
    resultId: string;
    title: string;
    submittedAt: number;
    nativeScoreLabel: string;
    comparableNumeric: number | null;
    scaleKey: string;
    programLabel: string;
  }>>();

  for (const result of results) {
    const resultId = result.resultId || result.id;
    if (!resultId) continue;
    if (lockedResultIds.has(resultId)) continue;
    if ((result as { feedbackReleased?: boolean }).feedbackReleased === false) continue;

    // Exclude pending / ungraded results from scored outcomes & trends (HM-8)
    const markingStatus = String((result as { markingStatus?: string }).markingStatus || '').toLowerCase();
    if (
      markingStatus === 'pending-review'
      || markingStatus === 'pending_review'
      || markingStatus === 'ungraded'
      || markingStatus === 'awaiting-grading'
    ) {
      continue;
    }

    // Fail-closed for homework-origin results until homework release policy is confirmed (HW-8, CJ-5)
    const resultCtx = (result as { context?: { type?: string; homeworkId?: string }; homeworkId?: string });
    const isHomeworkResult = resultCtx.context?.type === 'homework' || Boolean(resultCtx.context?.homeworkId || resultCtx.homeworkId);
    if (isHomeworkResult && releasePolicy) {
      if (!releasePolicy.homeworkReleaseReady) continue;
      if (releasePolicy.releasedHomeworkResultIds && !releasePolicy.releasedHomeworkResultIds.has(resultId)) {
        continue;
      }
    }

    const classified = classifyResultProgram(result);
    if (!classified) continue;

    const list = byProgram.get(classified.key) ?? [];
    list.push({
      resultId,
      title: result.testTitle || 'Completed assessment',
      submittedAt: result.submittedAt || result.createdAt || 0,
      nativeScoreLabel: classified.nativeScoreLabel,
      comparableNumeric: classified.comparableNumeric,
      scaleKey: classified.scaleKey,
      programLabel: classified.label,
    });
    byProgram.set(classified.key, list);
  }

  const entries: HomeReviewProgramEntry[] = [];

  for (const [programKey, items] of byProgram.entries()) {
    const sorted = [...items].sort((a, b) => b.submittedAt - a.submittedAt);
    const latest = sorted[0];
    if (!latest) continue;

    // Trend cue ONLY when >= 2 comparable results share the exact same scaleKey
    const comparable = sorted.filter(
      (item) => item.scaleKey === latest.scaleKey && item.comparableNumeric !== null,
    );

    let trendLabel: string | null = null;
    if (comparable.length >= 2 && comparable[0].comparableNumeric !== null && comparable[1].comparableNumeric !== null) {
      const delta = comparable[0].comparableNumeric - comparable[1].comparableNumeric;
      if (Math.abs(delta) < 0.05) {
        trendLabel = 'Steady vs previous attempt';
      } else if (latest.scaleKey.startsWith('ielts_band')) {
        trendLabel = `${delta > 0 ? '+' : ''}${delta.toFixed(1)} band vs previous`;
      } else if (latest.scaleKey === 'thcs_10') {
        trendLabel = `${delta > 0 ? '+' : ''}${delta.toFixed(1)} vs previous`;
      } else {
        trendLabel = `${delta > 0 ? '+' : ''}${Math.round(delta)}% vs previous`;
      }
    }

    entries.push({
      programKey,
      programLabel: latest.programLabel,
      latestResultId: latest.resultId,
      testTitle: latest.title,
      nativeScoreLabel: latest.nativeScoreLabel,
      submittedAt: latest.submittedAt,
      trendLabel,
      comparableCount: comparable.length,
    });
  }

  return entries.sort((a, b) => b.submittedAt - a.submittedAt);
}

/**
 * Loads genuine unfinished independent learning sessions (solo + writing drafts) from platform storage (HM-7).
 * Never invents resume availability.
 */
export async function loadUnfinishedIndependentActivities(
  studentId: string,
): Promise<HomeUnfinishedActivity[]> {
  if (!studentId.trim()) return [];

  const encodedStudentId = encodeURIComponent(studentId);
  const readingV2Prefix = `reading-v2:practice:${studentId}:`;
  const [soloV2Keys, soloLegacyKeys, writingV2Keys, writingLegacyKeys, readingV2Keys] = await Promise.all([
    storage.keys(`solo_progress_v2__self_study__${encodedStudentId}__`),
    storage.keys('solo_progress_'),
    storage.keys(`writing_practice_v2__self_study__${encodedStudentId}__`),
    storage.keys('writing_practice_'),
    storage.keys(readingV2Prefix),
  ]);

  const soloCandidateKeys = Array.from(
    new Set([
      ...soloV2Keys,
      ...soloLegacyKeys.filter((key) => !key.startsWith('solo_progress_v2__') && key.endsWith(`_${studentId}`)),
    ]),
  );

  const writingCandidateKeys = Array.from(
    new Set([
      ...writingV2Keys.filter((key) => !key.endsWith('__pending_submission')),
      ...writingLegacyKeys.filter(
        (key) =>
          !key.startsWith('writing_practice_v2__')
          && !key.endsWith('__pending_submission')
          && key.endsWith(`_${studentId}`),
      ),
    ]),
  );

  const byMaterial = new Map<string, HomeUnfinishedActivity>();
  const now = Date.now();

  for (const key of soloCandidateKeys) {
    try {
      const stored = await storage.get<Record<string, unknown>>(key);
      if (!stored || typeof stored !== 'object') continue;
      if (stored.studentId !== studentId) continue;
      if (stored.homeworkId) continue; // independent learning only

      const materialId = typeof stored.materialId === 'string' ? stored.materialId : '';
      const lastSavedAt =
        (typeof stored.updatedAt === 'number' ? stored.updatedAt : undefined)
        ?? (typeof stored.lastSavedAt === 'number' ? stored.lastSavedAt : undefined)
        ?? (typeof stored.savedAt === 'number' ? stored.savedAt : undefined)
        ?? (typeof stored.startedAt === 'number' ? stored.startedAt : 0);
      if (!materialId || !lastSavedAt || now - lastSavedAt > SOLO_EXPIRY_MS) continue;

      const answersObj = stored.answers && typeof stored.answers === 'object'
        ? Object.keys(stored.answers as Record<string, unknown>).filter((k) => {
          const val = (stored.answers as Record<string, unknown>)[k];
          return val !== undefined && val !== null && val !== '';
        })
        : [];
      const answeredCount = answersObj.length;
      const totalQuestions = typeof stored.totalQuestions === 'number' && stored.totalQuestions > 0
        ? stored.totalQuestions
        : null;
      const percentComplete = totalQuestions
        ? Math.min(100, Math.round((answeredCount / totalQuestions) * 100))
        : null;

      const title =
        (typeof stored.materialTitle === 'string' && stored.materialTitle.trim())
        || (typeof stored.testTitle === 'string' && stored.testTitle.trim())
        || `Practice session (${materialId.slice(0, 8)})`;

      const progressLabel = totalQuestions
        ? `${answeredCount}/${totalQuestions} answered (${percentComplete}%)`
        : answeredCount > 0
        ? `${answeredCount} answers saved`
        : 'Saved draft ready to resume';

      const existing = byMaterial.get(materialId);
      if (!existing || lastSavedAt > existing.lastSavedAt) {
        byMaterial.set(materialId, {
          id: key,
          materialId,
          title,
          progressLabel,
          percentComplete,
          lastSavedAt,
          materialKind: 'solo',
        });
      }
    } catch {
      // Skip malformed entries
    }
  }

  const WRITING_EXPIRY_MS = 72 * 60 * 60 * 1000;
  for (const key of writingCandidateKeys) {
    try {
      const stored = await storage.get<Record<string, unknown>>(key);
      if (!stored || typeof stored !== 'object') continue;
      const lastSavedAt =
        (typeof stored.updatedAt === 'number' ? stored.updatedAt : undefined)
        ?? (typeof stored.savedAt === 'number' ? stored.savedAt : undefined)
        ?? (typeof stored.startedAt === 'number' ? stored.startedAt : 0);
      if (!lastSavedAt || now - lastSavedAt > WRITING_EXPIRY_MS) continue;

      let materialId = '';
      if (key.startsWith(`writing_practice_v2__self_study__${encodedStudentId}__`)) {
        const rest = key.slice(`writing_practice_v2__self_study__${encodedStudentId}__`.length);
        materialId = decodeURIComponent(rest.split('__')[0] || '');
      } else if (key.startsWith('writing_practice_') && key.endsWith(`_${studentId}`)) {
        materialId = key.slice('writing_practice_'.length, -(`_${studentId}`).length);
      }
      if (!materialId) continue;

      const essays = stored.essays as { 1?: string; 2?: string } | undefined;
      const words = [essays?.[1] || '', essays?.[2] || '']
        .join(' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;

      const progressLabel = words > 0
        ? `Writing draft · ${words} words saved`
        : 'Writing draft ready to resume';

      const writingTitle =
        (typeof stored.materialTitle === 'string' && stored.materialTitle.trim())
        || (typeof stored.testTitle === 'string' && stored.testTitle.trim())
        || `Writing practice (${materialId.slice(0, 8)})`;

      const existing = byMaterial.get(materialId);
      if (!existing || lastSavedAt > existing.lastSavedAt) {
        byMaterial.set(materialId, {
          id: key,
          materialId,
          title: writingTitle,
          progressLabel,
          percentComplete: null,
          lastSavedAt,
          isWriting: true,
          materialKind: 'writing',
        });
      }
    } catch {
      // Skip malformed writing drafts
    }
  }

  for (const key of readingV2Keys) {
    try {
      const stored = await storage.get<unknown>(key);
      if (!isReadingV2RuntimeDraft(stored)) continue;
      const updatedAt = stored.updatedAt;
      if (!updatedAt || now - updatedAt > SOLO_EXPIRY_MS) continue;

      const remainder = key.slice(readingV2Prefix.length);
      const colonIdx = remainder.indexOf(':');
      const materialId = colonIdx > 0 ? remainder.slice(0, colonIdx) : remainder;
      if (!materialId || materialId === 'unknown') continue;

      const answeredCount = Object.values(stored.answers).filter((value) => {
        if (typeof value === 'string') return value.trim().length > 0;
        if (Array.isArray(value)) return value.some((item) => typeof item === 'string' && item.trim().length > 0);
        return false;
      }).length;
      const hasNotesOrHighlights = stored.highlights.length > 0 || (stored.notes?.length ?? 0) > 0;
      if (answeredCount === 0 && !hasNotesOrHighlights) continue;

      const rawMeta = stored as unknown as Record<string, unknown>;
      const readingTitle =
        (typeof rawMeta.materialTitle === 'string' && rawMeta.materialTitle.trim())
        || (typeof rawMeta.title === 'string' && rawMeta.title.trim())
        || `Reading practice (${materialId.slice(0, 8)})`;

      const progressLabel =
        answeredCount > 0
          ? `${answeredCount} ${answeredCount === 1 ? 'answer' : 'answers'} saved`
          : 'Reading draft ready to resume';

      const existing = byMaterial.get(materialId);
      if (!existing || updatedAt > existing.lastSavedAt) {
        byMaterial.set(materialId, {
          id: key,
          materialId,
          title: readingTitle,
          progressLabel,
          percentComplete: null,
          lastSavedAt: updatedAt,
          materialKind: 'reading-v2',
          readingV2ProjectionId: stored.projectionId,
        });
      }
    } catch {
      // Skip malformed reading drafts
    }
  }

  return Array.from(byMaterial.values()).sort((a, b) => b.lastSavedAt - a.lastSavedAt);
}
