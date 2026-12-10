import type { StudentHomeworkItem } from '@/hooks/useHomeworkSubmission';
import type { AcademicRecordBookResultRow } from '@/services/academicRecordBookResults.service';
import type { ThcsScoreHistoryEntry } from '@/services/academicRecordService';
import type { EnhancedTestResultRecord } from '@/types/results.types';

function collectHomeworkResultIds(
  homeworkItems: readonly StudentHomeworkItem[],
  predicate: (item: StudentHomeworkItem) => boolean,
): Set<string> {
  const ids = new Set<string>();
  for (const item of homeworkItems) {
    if (!predicate(item)) continue;
    if (item.latestSubmission?.resultId) {
      ids.add(item.latestSubmission.resultId);
    }
    if (Array.isArray(item.allSubmissions)) {
      for (const sub of item.allSubmissions) {
        if (sub.resultId) ids.add(sub.resultId);
      }
    }
  }
  return ids;
}

export function buildLockedHomeworkResultIds(
  homeworkItems: readonly StudentHomeworkItem[],
): Set<string> {
  return collectHomeworkResultIds(homeworkItems, (item) => !item.canViewFeedback);
}

export function buildReleasedHomeworkResultIds(
  homeworkItems: readonly StudentHomeworkItem[],
): Set<string> {
  return collectHomeworkResultIds(homeworkItems, (item) => Boolean(item.canViewFeedback));
}

export type AcademicRecordTrackFilter = 'all' | 'ielts' | 'thcs' | 'books';
export type IeltsSkillKey = 'reading' | 'listening' | 'writing' | 'speaking';
export type IeltsSkillFilter = 'all' | IeltsSkillKey;

export interface NativeScorePresentation {
  readonly label: string;
  readonly compactValue: string;
  readonly unit: string | null;
  readonly isPending: boolean;
}

export interface AcademicOverviewMetrics {
  readonly recordedAttempts: number;
  readonly distinctAssessments: number;
  readonly awaitingGrading: number;
}

/** Calendar activity stays independent of the selected record period. */
export function buildAcademicActivity(
  authorizedAttempts: readonly EnhancedTestResultRecord[],
  now: Date,
) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const monthStart = new Date(year, month, 1).getTime();
  const previousMonthStart = new Date(year, month - 1, 1).getTime();
  const day = now.getDate();
  // Use local calendar days so daylight-saving changes cannot move an attempt to another bucket.
  const boundaries = Array.from({ length: 13 }, (_, index) =>
    new Date(year, month, day + 1 - (12 - index) * 7).getTime(),
  );
  const weeklyActivity = Array<number>(12).fill(0);
  let thisMonthCount = 0;
  let lastMonthCount = 0;

  for (const { submittedAt } of authorizedAttempts) {
    if (!Number.isFinite(submittedAt) || submittedAt <= 0 || submittedAt > now.getTime()) continue;
    if (submittedAt >= monthStart) thisMonthCount++;
    else if (submittedAt >= previousMonthStart) lastMonthCount++;
    const upper = boundaries.findIndex((boundary) => submittedAt < boundary);
    if (upper > 0) weeklyActivity[upper - 1]++;
  }
  return { thisMonthCount, lastMonthCount, weeklyActivity };
}

export function summarizeAcademicTrend(
  attempts: readonly EnhancedTestResultRecord[],
  track: 'ielts' | 'thcs',
) {
  const nativeAttempts = attempts.filter((result) =>
    track === 'ielts' ? getIeltsSkill(result) !== null : isThcsResult(result),
  );
  const pendingCount = nativeAttempts.filter(isResultPendingGrading).length;
  const points = nativeAttempts
    .filter((result) => !isResultPendingGrading(result))
    .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0))
    .map(track === 'ielts' ? getResultBandScore : getThcsScaledScore)
    .filter((score): score is number => score !== null)
    .slice(0, 8)
    .reverse();
  return {
    points,
    attempts: nativeAttempts.length,
    pendingCount,
    scaleLabel: track === 'ielts' ? 'Band' : '/10',
    average: points.length ? points.reduce((sum, score) => sum + score, 0) / points.length : null,
  };
}

export function buildAcademicProgramTrends(attempts: readonly EnhancedTestResultRecord[]) {
  return [
    ...IELTS_SKILL_META.map(({ skill, label }) => ({
      key: skill,
      label: `IELTS ${label}`,
      ...summarizeAcademicTrend(attempts.filter((result) => getIeltsSkill(result) === skill), 'ielts'),
    })),
    { key: 'thcs' as const, label: 'THCS / THPT', ...summarizeAcademicTrend(attempts, 'thcs') },
  ];
}

export function getAcademicBookKey(row: AcademicRecordBookResultRow) {
  return row.bookId || `assignment:${row.homeworkId}`;
}

export function isAcademicBookPending(row: AcademicRecordBookResultRow) {
  return row.gradingState === 'review_required' || (!row.scoreLabel && row.gradingState !== 'scored');
}

export function groupAcademicActivitiesByBook(rows: readonly AcademicRecordBookResultRow[]) {
  const groups = new Map<string, { key: string; label: string; rows: AcademicRecordBookResultRow[] }>();
  for (const row of [...rows].sort((a, b) => b.submittedAt - a.submittedAt)) {
    const key = getAcademicBookKey(row);
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { key, label: row.bookTitle || row.homeworkTitle, rows: [row] });
  }
  return [...groups.values()];
}

export interface IeltsSkillSummaryTile {
  readonly skill: IeltsSkillKey;
  readonly label: string;
  readonly symbol: string;
  readonly avgBand: number | null;
  readonly bestBand: number | null;
  readonly assessmentCount: number;
  readonly pendingCount: number;
}

export type AcademicHistoryEntry =
  | {
      readonly kind: 'assessment';
      readonly id: string;
      readonly resultId: string;
      readonly title: string;
      readonly submittedAt: number;
      readonly track: 'ielts' | 'thcs' | 'other';
      readonly skill: IeltsSkillKey | null;
      readonly sigil: string;
      readonly sigilTone: 'reading' | 'listening' | 'writing' | 'speaking' | 'thcs' | 'book';
      readonly subtitle: string;
      readonly score: NativeScorePresentation;
      readonly result: EnhancedTestResultRecord;
    }
  | {
      readonly kind: 'book';
      readonly id: string;
      readonly title: string;
      readonly submittedAt: number;
      readonly track: 'books';
      readonly skill: null;
      readonly sigil: 'B';
      readonly sigilTone: 'book';
      readonly subtitle: string;
      readonly score: NativeScorePresentation;
      readonly bookRow: AcademicRecordBookResultRow;
    };

export interface AcademicHistoryMonthGroup {
  readonly monthKey: string;
  readonly monthLabel: string;
  readonly entries: readonly AcademicHistoryEntry[];
}

export const IELTS_SKILL_META: ReadonlyArray<{
  readonly skill: IeltsSkillKey;
  readonly label: string;
  readonly symbol: string;
}> = [
  { skill: 'reading', label: 'Reading', symbol: 'R' },
  { skill: 'listening', label: 'Listening', symbol: 'L' },
  { skill: 'writing', label: 'Writing', symbol: 'W' },
  { skill: 'speaking', label: 'Speaking', symbol: 'S' },
];

export function isThcsResult(result: EnhancedTestResultRecord): boolean {
  const testType = String(result.testType || '').toLowerCase();
  return Boolean(
    (result as { thcsData?: unknown }).thcsData
    || testType === 'thcs-thpt'
    || testType.startsWith('thcs')
    || testType.startsWith('practice_thcs'),
  );
}

export function getIeltsSkill(result: EnhancedTestResultRecord): IeltsSkillKey | null {
  if (isThcsResult(result)) return null;
  const skill = String(result.testSkill || '').toLowerCase();
  if (skill === 'reading' || skill === 'listening' || skill === 'writing' || skill === 'speaking') {
    return skill;
  }
  const testType = String(result.testType || '').toLowerCase();
  if (testType.includes('reading')) return 'reading';
  if (testType.includes('listening')) return 'listening';
  if (testType.includes('writing')) return 'writing';
  if (testType.includes('speaking')) return 'speaking';
  return null;
}

export function isResultPendingGrading(result: EnhancedTestResultRecord): boolean {
  if (result.markingStatus === 'pending-review') {
    return true;
  }

  const writingData = (result as {
    writingData?: { markingStatus?: string; overallBand?: number | null };
  }).writingData;
  if (writingData?.markingStatus === 'pending-review') {
    return true;
  }

  const skill = getIeltsSkill(result);
  if (skill === 'writing') {
    const overallBand = writingData?.overallBand;
    const hasNumericBand =
      (typeof overallBand === 'number' && Number.isFinite(overallBand) && overallBand > 0)
      || (typeof result.bandScore === 'number' && Number.isFinite(result.bandScore) && result.bandScore > 0);
    if (!hasNumericBand) {
      return true;
    }
  }

  return false;
}

export function getResultBandScore(result: EnhancedTestResultRecord): number | null {
  if (isResultPendingGrading(result) || isThcsResult(result)) {
    return null;
  }
  const writingBand = (result as { writingData?: { overallBand?: number | null } }).writingData?.overallBand;
  if (typeof writingBand === 'number' && Number.isFinite(writingBand) && writingBand > 0) {
    return writingBand;
  }
  if (typeof result.bandScore === 'number' && Number.isFinite(result.bandScore) && result.bandScore >= 0) {
    // For non-writing IELTS (Reading, Listening, Speaking), 0.0 is a valid native Band score (AR-3)
    const skill = getIeltsSkill(result);
    if (result.bandScore > 0 || (skill && skill !== 'writing')) {
      return result.bandScore;
    }
  }
  return null;
}

export function getThcsScaledScore(result: EnhancedTestResultRecord): number | null {
  if (!isThcsResult(result)) return null;
  const scaled = (result as { thcsData?: { scaledScore?: number } }).thcsData?.scaledScore;
  if (typeof scaled === 'number' && Number.isFinite(scaled)) {
    return scaled;
  }
  if (typeof result.percentage === 'number' && Number.isFinite(result.percentage)) {
    return Math.round((result.percentage / 10) * 10) / 10;
  }
  return null;
}

/**
 * Formats a test result strictly in its native scale (AR-3).
 * Never renders `0%` for pending/ungraded Writing or blends unlike scales.
 */
export function formatNativeResultScore(result: EnhancedTestResultRecord): NativeScorePresentation {
  if (isResultPendingGrading(result)) {
    return {
      label: 'Pending',
      compactValue: 'Pending',
      unit: null,
      isPending: true,
    };
  }

  if (isThcsResult(result)) {
    const scaled = getThcsScaledScore(result);
    if (scaled !== null) {
      const formatted = scaled.toFixed(1);
      return {
        label: `${formatted}/10`,
        compactValue: formatted,
        unit: '/10',
        isPending: false,
      };
    }
  }

  const skill = getIeltsSkill(result);
  const band = getResultBandScore(result);
  if (skill && band !== null) {
    const formatted = band.toFixed(1);
    return {
      label: formatted,
      compactValue: formatted,
      unit: 'Band',
      isPending: false,
    };
  }

  if (typeof result.percentage === 'number' && Number.isFinite(result.percentage)) {
    const rounded = `${Math.round(result.percentage)}%`;
    return {
      label: rounded,
      compactValue: rounded,
      unit: null,
      isPending: false,
    };
  }

  return {
    label: 'Completed',
    compactValue: '—',
    unit: null,
    isPending: false,
  };
}

/**
 * Fail-closed homework release filter (HW-8, CJ-5).
 * Ensures unreleased homework attempts never leak scores into Overview, Lenses, or History,
 * including when the homework list is still loading, errored, or empty after a revoked read.
 */
export function filterAuthorizedAcademicResults(
  results: readonly EnhancedTestResultRecord[],
  homeworkItems: readonly StudentHomeworkItem[],
  isHomeworkLoading: boolean,
  homeworkError: unknown = null,
): {
  readonly visibleResults: EnhancedTestResultRecord[];
  readonly lockedResultIds: Set<string>;
  readonly releasedResultIds: Set<string>;
} {
  const lockedResultIds = buildLockedHomeworkResultIds(homeworkItems);
  const releasedResultIds = buildReleasedHomeworkResultIds(homeworkItems);
  const releaseAuthorityReady = !isHomeworkLoading && !homeworkError;

  const visibleResults = results.filter((result) => {
    if (!result?.resultId) return false;
    if ((result as { feedbackReleased?: boolean }).feedbackReleased === false) {
      lockedResultIds.add(result.resultId);
      return false;
    }
    if (lockedResultIds.has(result.resultId)) {
      return false;
    }

    const isHomeworkResult =
      result.context?.type === 'homework'
      || Boolean((result as { homeworkId?: string }).homeworkId);

    if (isHomeworkResult) {
      if (!releaseAuthorityReady || !releasedResultIds.has(result.resultId)) {
        lockedResultIds.add(result.resultId);
        return false;
      }
    }

    return true;
  });

  return { visibleResults, lockedResultIds, releasedResultIds };
}

/**
 * Truthful Overview metrics (OQ 7, AR-2, Q89):
 * Distinguishes total recorded attempts from distinct assessments and awaiting grading.
 */
export function computeOverviewMetrics(
  allAttempts: readonly EnhancedTestResultRecord[],
  latestPerAssessment: readonly EnhancedTestResultRecord[],
): AcademicOverviewMetrics {
  // Count ALL awaiting-grading attempts across visible results so an earlier pending attempt
  // is never hidden when a newer attempt for the same assessment exists (Q85–Q86, Q89, AR-2).
  const awaitingGrading = allAttempts.filter((result) => isResultPendingGrading(result)).length;
  return {
    recordedAttempts: allAttempts.length,
    distinctAssessments: latestPerAssessment.length,
    awaitingGrading,
  };
}

/**
 * Builds the four IELTS skill summary/filter tiles (AR-4).
 * Uses native Band scale strictly on graded results; pending Writing is counted separately.
 */
export function buildIeltsSkillSummaries(
  ieltsLatestResults: readonly EnhancedTestResultRecord[],
): IeltsSkillSummaryTile[] {
  return IELTS_SKILL_META.map(({ skill, label, symbol }) => {
    const skillRows = ieltsLatestResults.filter((result) => getIeltsSkill(result) === skill);
    const gradedBands = skillRows
      .map((result) => getResultBandScore(result))
      .filter((band): band is number => band !== null);
    const pendingCount = skillRows.filter((result) => isResultPendingGrading(result)).length;
    const avgBand = gradedBands.length > 0
      ? Math.round((gradedBands.reduce((sum, b) => sum + b, 0) / gradedBands.length) * 10) / 10
      : null;
    const bestBand = gradedBands.length > 0 ? Math.max(...gradedBands) : null;

    return {
      skill,
      label,
      symbol,
      avgBand,
      bestBand,
      assessmentCount: skillRows.length,
      pendingCount,
    };
  });
}

/**
 * Canonical THCS history click resolver (OQ 7, AR-7):
 * Uses `entry.resultId` directly when present; falls back to timestamp-closest `testId` match
 * (or newest matching `testId`) ONLY for legacy entries lacking `resultId`.
 */
export function resolveThcsHistoryResultId(
  entry: Pick<ThcsScoreHistoryEntry, 'resultId' | 'testId' | 'completedAt' | 'date'>,
  allResults: readonly EnhancedTestResultRecord[],
): string | null {
  if (entry.resultId && entry.resultId.trim()) {
    return entry.resultId.trim();
  }

  const matching = allResults
    .filter((result) => {
      const candidateIds = [
        (result as { testId?: string }).testId,
        (result as { quizId?: string }).quizId,
        result.resultId,
      ].filter(Boolean);
      return candidateIds.includes(entry.testId);
    })
    .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));

  if (matching.length === 0) return null;

  const entryTime = entry.completedAt ?? entry.date ?? 0;
  if (entryTime > 0) {
    let closest = matching[0];
    let minDelta = Math.abs((closest.submittedAt || 0) - entryTime);
    for (const candidate of matching) {
      const delta = Math.abs((candidate.submittedAt || 0) - entryTime);
      if (delta < minDelta) {
        minDelta = delta;
        closest = candidate;
      }
    }
    if (minDelta <= 5 * 60 * 1000) {
      return closest.resultId;
    }
  }

  return matching[0]?.resultId ?? null;
}

export function formatShortRecordDate(timestamp: number | undefined): string {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) {
    return 'Date unavailable';
  }
  return new Date(timestamp).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
  });
}

export function getResultSigil(result: EnhancedTestResultRecord): {
  readonly sigil: string;
  readonly tone: 'reading' | 'listening' | 'writing' | 'speaking' | 'thcs' | 'book';
} {
  if (isThcsResult(result)) {
    const grade = (result as { thcsData?: { gradeLevel?: number } }).thcsData?.gradeLevel;
    return { sigil: grade ? `G${grade}` : 'TH', tone: 'thcs' };
  }
  const skill = getIeltsSkill(result);
  if (skill === 'reading') return { sigil: 'R', tone: 'reading' };
  if (skill === 'listening') return { sigil: 'L', tone: 'listening' };
  if (skill === 'writing') return { sigil: 'W', tone: 'writing' };
  if (skill === 'speaking') return { sigil: 'S', tone: 'speaking' };
  return { sigil: 'T', tone: 'reading' };
}

export function buildResultSubtitle(
  result: EnhancedTestResultRecord,
  options?: { readonly showAttempts?: boolean },
): string {
  const parts: string[] = [];

  if (isThcsResult(result)) {
    const thcs = (result as { thcsData?: { gradeLevel?: number; examType?: string } }).thcsData;
    if (thcs?.gradeLevel) parts.push(`Grade ${thcs.gradeLevel}`);
    if (thcs?.examType) {
      parts.push(
        thcs.examType
          .replace(/[_-]+/g, ' ')
          .replace(/\b\w/g, (char) => char.toUpperCase()),
      );
    }
    if (parts.length === 0) parts.push('THCS');
  } else {
    const skill = getIeltsSkill(result);
    if (skill) {
      parts.push(`IELTS ${skill.charAt(0).toUpperCase()}${skill.slice(1)}`);
    } else if (result.testType) {
      parts.push(
        String(result.testType)
          .replace(/[_-]+/g, ' ')
          .replace(/\b\w/g, (char) => char.toUpperCase()),
      );
    }
  }

  if (result.context?.type === 'homework') {
    parts.push('Homework');
  } else if (result.context?.type === 'class_session') {
    parts.push('Class test');
  }

  parts.push(formatShortRecordDate(result.submittedAt));

  if (
    options?.showAttempts !== false
    && result.attemptSummary?.totalAttempts
    && result.attemptSummary.totalAttempts > 1
  ) {
    parts.push(`${result.attemptSummary.totalAttempts} attempts`);
  }

  return parts.join(' · ');
}

function formatMonthKeyAndLabel(timestamp: number): { monthKey: string; monthLabel: string } {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) {
    return { monthKey: '0000-00', monthLabel: 'EARLIER' };
  }
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const monthLabel = date
    .toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    .toUpperCase();
  return { monthKey: `${year}-${month}`, monthLabel };
}

export function groupAcademicRowsByMonth<T>(entries: readonly T[], dateFor: (entry: T) => number) {
  const groups = new Map<string, { monthKey: string; monthLabel: string; entries: T[] }>();
  for (const entry of entries) {
    const { monthKey, monthLabel } = formatMonthKeyAndLabel(dateFor(entry));
    const group = groups.get(monthKey);
    if (group) group.entries.push(entry);
    else groups.set(monthKey, { monthKey, monthLabel, entries: [entry] });
  }
  return [...groups.values()];
}

/**
 * Combines canonical results + authorized Book Activity rows into chronological
 * month-grouped sections for `/student/academic-record/history` (AR-6, AR-7).
 */
export function buildMonthGroupedHistoryItems(input: {
  readonly results: readonly EnhancedTestResultRecord[];
  readonly bookRows: readonly AcademicRecordBookResultRow[];
  readonly track: AcademicRecordTrackFilter;
  readonly skill: IeltsSkillFilter;
  readonly query?: string;
  readonly status?: 'all' | 'pending';
}): AcademicHistoryMonthGroup[] {
  const { results, bookRows, track, skill } = input;
  const entries: AcademicHistoryEntry[] = [];

  if (track !== 'books') {
    for (const result of results) {
      const thcs = isThcsResult(result);
      const ieltsSkill = getIeltsSkill(result);
      const itemTrack: 'ielts' | 'thcs' | 'other' = thcs ? 'thcs' : ieltsSkill ? 'ielts' : 'other';

      if (track === 'thcs' && itemTrack !== 'thcs') continue;
      if (track === 'ielts' && itemTrack !== 'ielts') continue;
      if (track === 'ielts' && skill !== 'all' && ieltsSkill !== skill) continue;

      const { sigil, tone } = getResultSigil(result);
      entries.push({
        kind: 'assessment',
        id: `res:${result.resultId}`,
        resultId: result.resultId,
        title: result.visibility?.sourceNameSnapshot || result.testTitle || 'Assessment',
        submittedAt: result.submittedAt || 0,
        track: itemTrack,
        skill: ieltsSkill,
        sigil,
        sigilTone: tone,
        subtitle: buildResultSubtitle(result),
        score: formatNativeResultScore(result),
        result,
      });
    }
  }

  if (track === 'all' || track === 'books') {
    for (const row of bookRows) {
      const isPending = isAcademicBookPending(row);
      entries.push({
        kind: 'book',
        id: `book:${row.homeworkId}:${row.activityId}`,
        title: `${row.homeworkTitle} · ${row.activityLabel}`,
        submittedAt: row.submittedAt || 0,
        track: 'books',
        skill: null,
        sigil: 'B',
        sigilTone: 'book',
        subtitle: `Book homework · ${row.statusLabel} · ${formatShortRecordDate(row.submittedAt)}`,
        score: {
          label: isPending ? 'Pending' : row.scoreLabel ?? row.statusLabel,
          compactValue: isPending ? 'Pending' : row.scoreLabel ?? row.statusLabel,
          unit: null,
          isPending,
        },
        bookRow: row,
      });
    }
  }

  entries.sort((left, right) => right.submittedAt - left.submittedAt || left.id.localeCompare(right.id));

  const query = input.query?.trim().toLocaleLowerCase();
  return groupAcademicRowsByMonth(entries.filter((entry) => (
    (input.status !== 'pending' || entry.score.isPending)
    && (!query || `${entry.title} ${entry.subtitle}`.toLocaleLowerCase().includes(query))
  )), (entry) => entry.submittedAt);
}
