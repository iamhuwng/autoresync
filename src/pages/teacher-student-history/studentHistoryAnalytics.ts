import type { TestResultRecord } from '../../services/testResults.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh';

export type MomentumDirection = 'improving' | 'steady' | 'declining' | 'baseline';
export type ReviewStatus = 'needs-grading' | 'reviewed' | null;
export type AcademicProgramKey = 'ielts' | 'thcs' | 'other';
export type WorkSourceFilter = 'all' | 'assigned' | 'solo';
export type AssessmentFormat = 'standard-test' | 'mixed-material';

export interface SkillSummary {
  skill: string;
  label: string;
  avgPercentage: number | null;
  avgBand: number | null;
  count: number;
}

export interface TeacherSnapshot {
  program: AcademicProgramKey;
  assignedCount: number;
  visibleCount: number;
  soloPracticeCount: number;
  hasMeaningfulBand: boolean;
  overallAvgPercentage: number | null;
  overallAvgBand: number | null;
  recentAvgPercentage: number | null;
  recentAvgBand: number | null;
  momentumDeltaPercentage: number | null;
  momentumDeltaBand: number | null;
  momentumDirection: MomentumDirection;
  momentumWindowLabel: string;
  strongestSkill: SkillSummary | null;
  weakestSkill: SkillSummary | null;
  consistency: { minPercentage: number; maxPercentage: number; spread: number; stability: 'consistent' | 'moderate' | 'variable' | 'single' } | null;
  lastSubmittedAt: number | null;
  lastSubmittedLabel: string | null;
  needsGradingCount: number;
  manualGradedCount: number;
  reviewedCount: number;
  standardTests: { count: number; hasMeaningfulBand: boolean; avgBand: number | null; avgPercentage: number | null; avgThcsScore: number | null; momentumDeltaPercentage: number | null; momentumDeltaBand: number | null; momentumDirection: MomentumDirection; momentumWindowLabel: string };
  mixedMaterials: { count: number; avgPercentage: number | null; avgThcsScore: number | null; minPercentage: number | null; maxPercentage: number | null };
}

export interface StudentHistoryRowSignal {
  deltaVsPrevSameSkill: number | null;
  reviewStatus: ReviewStatus;
  assessmentFormat: AssessmentFormat;
}

export interface ProgressionPoint {
  resultId: string;
  timestamp: number;
  dateLabel: string;
  fullDateLabel: string;
  testTitle: string;
  skill: string;
  skillLabel: string;
  percentage: number | null;
  bandScore: number | null;
  thcsScore: number | null;
  assessmentFormat: AssessmentFormat;
  rollingAvgPercentage: number | null;
  rollingAvgBand: number | null;
}

export interface WeakSpotPattern {
  pattern: string;
  label: string;
  accuracy: number;
  total: number;
  correct: number;
}

export interface SkillTrajectory {
  skill: string;
  label: string;
  attemptCount: number;
  avgPercentage: number | null;
  avgBand: number | null;
  latestPercentage: number | null;
  earliestPercentage: number | null;
  deltaPercentage: number | null;
  minPercentage: number | null;
  maxPercentage: number | null;
  lastSubmittedAt: number;
  lastSubmittedLabel: string;
  weakPatterns: WeakSpotPattern[];
  strongPatterns: WeakSpotPattern[];
  standardAttemptCount: number;
  standardAvgBand: number | null;
  standardAvgPercentage: number | null;
  mixedAttemptCount: number;
  mixedAvgPercentage: number | null;
}

export interface PracticeMixAndPacing {
  contextBreakdown: Record<'homework' | 'class_session' | 'course_material' | 'solo_practice' | 'other', { count: number; share: number }>;
  timedAttemptCount: number;
  avgDurationSeconds: number | null;
  avgDurationUtilizationPercent: number | null;
  teacherOwnedCount: number;
  reviewedCount: number;
  needsGradingCount: number;
  manualGradedCount: number;
}

function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function validNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function classifyProgram(result: TestResultRecord): AcademicProgramKey {
  const type = normalizeSkillKey(result.testType).replace(/[-_]+/g, '_');
  if (Boolean(result.thcsData) || type.startsWith('thcs') || type.startsWith('practice_thcs') || type === 'thcs_thpt') return 'thcs';
  if (Boolean(result.ieltsData || (result as TestResultRecord & { writingData?: unknown }).writingData || result.writingSubmission)
    || type.includes('ielts') || ['reading', 'listening', 'writing', 'speaking'].includes(skillOf(result))) return 'ielts';
  return 'other';
}

export function formatProgramLabel(program: AcademicProgramKey): string {
  return program === 'ielts' ? 'IELTS' : program === 'thcs' ? 'THCS / THPT' : 'Other';
}

export function getAvailablePrograms(results: readonly TestResultRecord[]) {
  return (['ielts', 'thcs', 'other'] as AcademicProgramKey[])
    .map(key => ({ key, label: formatProgramLabel(key), count: results.filter(result => classifyProgram(result) === key).length }))
    .filter(item => item.count > 0);
}

export function matchesWorkSource(result: TestResultRecord, source: WorkSourceFilter): boolean {
  return source === 'all' || (source === 'solo' ? isSolo(result) : !isSolo(result));
}

export function classifyAssessmentFormat(result: TestResultRecord): AssessmentFormat {
  const program = classifyProgram(result);
  const skill = skillOf(result);
  if (program === 'ielts' && (skill === 'reading' || skill === 'listening')) {
    const passages = result.ieltsData?.passageResults?.length ?? 0;
    return (validNumber(result.totalQuestions) && result.totalQuestions >= 40) || (validNumber(result.maxScore) && result.maxScore >= 40) || passages >= 3 ? 'standard-test' : 'mixed-material';
  }
  if (program === 'ielts' && skill === 'writing') {
    const tasks = (result as TestResultRecord & { writingData?: { tasks?: Array<{ taskNumber?: number; key?: string }> } }).writingData?.tasks ?? [];
    if (!Array.isArray(tasks)) return 'mixed-material';
    const keys = new Set(tasks.map(task => String(task?.taskNumber ?? task?.key ?? '').trim()).filter(Boolean));
    return keys.size >= 2 ? 'standard-test' : 'mixed-material';
  }
  if (program === 'ielts' && skill === 'speaking') {
    return validNumber(result.bandScore) && result.bandScore > 0 && (!validNumber(result.totalQuestions) || result.totalQuestions === 0 || result.totalQuestions >= 3) ? 'standard-test' : 'mixed-material';
  }
  if (program === 'thcs') {
    return hasMeasuredAccuracy(result) && ((validNumber(result.totalQuestions) && result.totalQuestions >= 20) || (validNumber(result.maxScore) && result.maxScore >= 20)) ? 'standard-test' : 'mixed-material';
  }
  return 'mixed-material';
}

export function getThcsScaledScore(result: TestResultRecord): number | null {
  if (classifyProgram(result) !== 'thcs') return null;
  if (validNumber(result.thcsData?.scaledScore)) return result.thcsData.scaledScore;
  return hasMeasuredAccuracy(result) ? round(result.percentage / 10) : null;
}

export function formatAssessmentFormatLabel(format: AssessmentFormat): string {
  return format === 'standard-test' ? 'Standard Test' : 'Mixed Material';
}

export function hasMeasuredAccuracy(result: TestResultRecord): boolean {
  return validNumber(result.maxScore) && result.maxScore > 0 && validNumber(result.percentage);
}

export function normalizeElapsedSeconds(raw?: number | null): number | null {
  if (!validNumber(raw) || raw <= 0) return null;
  return raw > 86400 ? Math.round(raw / 1000) : Math.round(raw);
}

function measuredPercentages(rows: readonly TestResultRecord[]) {
  return rows.filter(hasMeasuredAccuracy).map(row => row.percentage);
}

function comparableScore({ avgPercentage, avgBand }: Pick<SkillSummary, 'avgPercentage' | 'avgBand'>) {
  return avgPercentage ?? (avgBand !== null ? round(avgBand / 9 * 100) : null);
}

function compareSkills(a: SkillSummary | SkillTrajectory, b: SkillSummary | SkillTrajectory) {
  return (comparableScore(a) ?? Infinity) - (comparableScore(b) ?? Infinity) || a.label.localeCompare(b.label);
}

function ordered(results: readonly TestResultRecord[]): TestResultRecord[] {
  return [...results].sort((a, b) => (a.submittedAt || 0) - (b.submittedAt || 0));
}

export function isSolo(result: Pick<TestResultRecord, 'visibility'>): boolean {
  return result.visibility?.contextType === 'solo_practice';
}

export function isManualGradedResult(result: TestResultRecord & { writingData?: unknown }): boolean {
  const skill = skillOf(result);
  return result.markingStatus === 'pending-review'
    || skill === 'writing'
    || skill === 'speaking'
    || Boolean(result.writingData || result.writingSubmission);
}

export function reviewStatus(result: TestResultRecord): ReviewStatus {
  if (isSolo(result)) return null;
  const manual = isManualGradedResult(result);
  if (result.markingStatus === 'pending-review'
    || (manual
      && result.markingStatus !== 'graded'
      && result.markingStatus !== 'reviewed'
      && !(validNumber(result.bandScore) && result.bandScore > 0)
      && !result.overallFeedback?.trim())) {
    return 'needs-grading';
  }
  if (Boolean(result.overallFeedback?.trim())
    || (manual && (result.markingStatus === 'graded' || result.markingStatus === 'reviewed'))) {
    return 'reviewed';
  }
  return null;
}

function average(values: readonly number[]): number | null {
  return values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
}

export function normalizeSkillKey(value?: string | null): string {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return normalized || 'general';
}

export function formatHistoryLabel(value?: string | null): string {
  const key = normalizeSkillKey(value);
  if (key === 'general') return 'General';
  return key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function skillOf(result: Pick<TestResultRecord, 'testSkill' | 'testType'>): string {
  const skill = normalizeSkillKey(result.testSkill);
  const type = normalizeSkillKey(result.testType);
  for (const key of [skill, type]) {
    const normalized = key.replace(/^ielts_/, '').replace(/_v2$/, '');
    if (skillLabels.has(normalized)) return normalized;
    if (normalized === 'thcs_thpt' || normalized === 'thcs-thpt') return 'thcs';
    if (normalized === 'vocab') return 'vocabulary';
  }
  return skill === 'general' ? type : skill;
}

function bandValues(results: readonly TestResultRecord[]): number[] {
  return results.map(standardBand).filter(validNumber);
}

function standardBand(result: TestResultRecord) {
  return classifyProgram(result) === 'ielts' && classifyAssessmentFormat(result) === 'standard-test'
    && validNumber(result.bandScore) && result.bandScore > 0 ? result.bandScore : null;
}

function splitFormats(rows: readonly TestResultRecord[]) {
  const standard: TestResultRecord[] = [];
  const mixed: TestResultRecord[] = [];
  for (const row of rows) {
    (classifyAssessmentFormat(row) === 'standard-test' ? standard : mixed).push(row);
  }
  return { standard, mixed };
}

function groupSkills(rows: readonly TestResultRecord[]) {
  const groups = new Map<string, TestResultRecord[]>();
  for (const row of rows) {
    const key = skillOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

function coverage(rows: readonly TestResultRecord[]) {
  const owned = rows.filter(row => !isSolo(row));
  return {
    reviewedCount: owned.filter(row => reviewStatus(row) === 'reviewed').length,
    needsGradingCount: owned.filter(row => reviewStatus(row) === 'needs-grading').length,
    manualGradedCount: owned.filter(isManualGradedResult).length,
  };
}

const skillLabels = new Map([
  ['reading', 'Reading'], ['listening', 'Listening'], ['writing', 'Writing'],
  ['speaking', 'Speaking'], ['thcs', 'THCS'], ['grammar', 'Grammar'], ['vocabulary', 'Vocabulary'],
]);

export function formatSkillDisplay(result: Pick<TestResultRecord, 'testSkill' | 'testType'>): string {
  return skillLabels.get(skillOf(result)) ?? 'General';
}

export function formatContextDisplay(result: Pick<TestResultRecord, 'visibility' | 'context'>): string | null {
  const context = result.visibility?.contextType || result.context?.type;
  if (context === 'homework') return 'Homework';
  if (context === 'class_session') return 'Class Session';
  if (context === 'course_material') return 'Course';
  if (context === 'solo_practice') return 'Solo Practice';
  return null;
}

function summarizeSkill(skill: string, results: readonly TestResultRecord[]): SkillSummary {
  return { skill, label: formatSkillDisplay(results[0]), avgPercentage: average(measuredPercentages(results)), avgBand: average(bandValues(results)), count: results.length };
}

function momentum(assigned: readonly TestResultRecord[]) {
  const percentages = measuredPercentages(assigned);
  const n = percentages.length;
  const split = Math.max(0, n - (n >= 4 ? 3 : 1));
  const recentAvgPercentage = average(percentages.slice(split));
  const priorAvgPercentage = average(percentages.slice(0, split));
  const bandSplit = Math.max(0, assigned.length - (assigned.length >= 4 ? 3 : 1));
  const recentAvgBand = average(bandValues(assigned.slice(bandSplit)));
  const priorAvgBand = average(bandValues(assigned.slice(0, bandSplit)));
  const momentumDeltaPercentage = recentAvgPercentage !== null && priorAvgPercentage !== null ? Math.round(recentAvgPercentage - priorAvgPercentage) : null;
  const momentumDeltaBand = recentAvgBand !== null && priorAvgBand !== null ? round(recentAvgBand - priorAvgBand) : null;
  const delta = momentumDeltaPercentage ?? momentumDeltaBand;
  const threshold = momentumDeltaPercentage !== null ? 3 : 0.25;
  const momentumDirection: MomentumDirection = delta === null ? 'baseline' : delta >= threshold ? 'improving' : delta <= -threshold ? 'declining' : 'steady';
  const windowSize = momentumDeltaPercentage !== null ? n : assigned.length;
  const momentumWindowLabel = windowSize === 0 ? 'No assigned tests yet'
    : windowSize === 1 ? 'Single assigned test'
    : delta === null ? 'No comparable attempts'
    : windowSize >= 4 ? `Last 3 vs prior ${windowSize - 3}` : `Latest vs prior ${windowSize - 1}`;
  return { recentAvgPercentage, recentAvgBand, momentumDeltaPercentage, momentumDeltaBand, momentumDirection, momentumWindowLabel };
}

export function computeTeacherSnapshot(input: {
  program?: AcademicProgramKey;
  visibleResults: readonly TestResultRecord[];
  analyticsResults: readonly TestResultRecord[];
  nowMs?: number;
}): TeacherSnapshot {
  const assigned = ordered(input.analyticsResults);
  const visible = input.visibleResults;
  const first = assigned[0] ?? visible[0];
  const { standard, mixed } = splitFormats(assigned);
  const mixedScores = measuredPercentages(mixed);
  const bands = bandValues(standard);
  const hasMeaningfulBand = bands.length > 0;
  const percentages = measuredPercentages(assigned);
  const n = percentages.length;
  const { recentAvgPercentage, ...trend } = momentum(assigned);
  const { recentAvgBand, momentumDeltaBand, momentumDeltaPercentage, momentumDirection, momentumWindowLabel } = momentum(standard);
  const skills = [...groupSkills(assigned)]
    .map(([skill, rows]) => summarizeSkill(skill, rows))
    .filter(summary => comparableScore(summary) !== null)
    .sort(compareSkills);
  const strongestSkill = skills[skills.length-1] ?? null;
  const weakestSkill = skills.length >= 2 ? skills[0] : null;
  const latest = visible.reduce<number | null>((max, result) => validNumber(result.submittedAt) && (max === null || result.submittedAt > max) ? result.submittedAt : max, null);
  const minPercentage = Math.min(...percentages);
  const maxPercentage = Math.max(...percentages);
  const spread = round(maxPercentage - minPercentage);
  const consistency: TeacherSnapshot['consistency'] = n ? {minPercentage,maxPercentage,spread,stability:n === 1 ? 'single' : spread <= 12 ? 'consistent' : spread <= 25 ? 'moderate' : 'variable'} : null;
  return {
    program: input.program ?? (first ? classifyProgram(first) : 'other'),
    standardTests: {
      count: standard.length, hasMeaningfulBand, avgBand: average(bands),
      avgPercentage: average(measuredPercentages(standard)),
      avgThcsScore: average(standard.map(getThcsScaledScore).filter(validNumber)),
      momentumDeltaPercentage, momentumDeltaBand, momentumDirection, momentumWindowLabel,
    },
    mixedMaterials: {
      count: mixed.length, avgPercentage: average(mixedScores),
      avgThcsScore: average(mixed.map(getThcsScaledScore).filter(validNumber)),
      minPercentage: mixedScores.length ? Math.min(...mixedScores) : null,
      maxPercentage: mixedScores.length ? Math.max(...mixedScores) : null,
    },
    assignedCount: assigned.filter(row => !isSolo(row)).length,
    visibleCount: visible.length,
    soloPracticeCount: visible.filter(isSolo).length,
    hasMeaningfulBand,
    overallAvgPercentage: average(percentages),
    overallAvgBand: hasMeaningfulBand ? average(bands) : null,
    ...trend,
    recentAvgPercentage,
    recentAvgBand,
    momentumDeltaBand,
    strongestSkill,
    weakestSkill,
    consistency,
    lastSubmittedAt: latest,
    lastSubmittedLabel: latest === null ? null : fullDate.format(latest),
    ...coverage(assigned),
  };
}

const shortDate = new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',timeZone:VIETNAM_TIME_ZONE});
const fullDate = new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:VIETNAM_TIME_ZONE});

export function computeRowProgressionMap(visibleResults: readonly TestResultRecord[]): Record<string, StudentHistoryRowSignal> {
  const map: Record<string, StudentHistoryRowSignal> = Object.create(null);
  const previousBySkill = new Map<string, TestResultRecord>();
  for (const result of ordered(visibleResults)) {
    const assessmentFormat = classifyAssessmentFormat(result);
    const skill = [classifyProgram(result), skillOf(result), assessmentFormat].join(':');
    const previous = previousBySkill.get(skill);
    map[result.resultId] = { assessmentFormat, deltaVsPrevSameSkill: previous && hasMeasuredAccuracy(previous) && hasMeasuredAccuracy(result) ? round(result.percentage - previous.percentage) : null, reviewStatus: reviewStatus(result) };
    previousBySkill.set(skill, result);
  }
  return map;
}

export function computeProgressionSeries(analyticsResults: readonly TestResultRecord[], options: { timeframe: '30d' | '90d' | 'all'; skill: string; assessmentFormat?: 'all' | AssessmentFormat; nowMs?: number }): ProgressionPoint[] {
  const now = options.nowMs ?? Date.now();
  const cutoff = options.timeframe === 'all' ? -Infinity : now - (options.timeframe === '30d' ? 30 : 90) * DAY_MS;
  const skill = normalizeSkillKey(options.skill);
  const filtered = ordered(analyticsResults).filter((result) => (options.timeframe === 'all' || (result.submittedAt >= cutoff && result.submittedAt <= now)) && (skill === 'all' || skillOf(result) === skill)
    && (!options.assessmentFormat || options.assessmentFormat === 'all' || classifyAssessmentFormat(result) === options.assessmentFormat));
  const windows: Record<AssessmentFormat, TestResultRecord[]> = { 'standard-test': [], 'mixed-material': [] };
  return filtered.map(result => {
    const assessmentFormat = classifyAssessmentFormat(result);
    const window = windows[assessmentFormat];
    window.push(result);
    if (window.length > 3) window.shift();
    return {
      resultId: result.resultId, timestamp: result.submittedAt, dateLabel: shortDate.format(result.submittedAt),
      fullDateLabel: fullDate.format(result.submittedAt), testTitle: result.testTitle,
      skill: skillOf(result), skillLabel: formatSkillDisplay(result), assessmentFormat,
      percentage: hasMeasuredAccuracy(result) ? result.percentage : null,
      bandScore: standardBand(result), thcsScore: getThcsScaledScore(result),
      rollingAvgPercentage: average(measuredPercentages(window)), rollingAvgBand: average(bandValues(window)),
    };
  });
}

function extractPatterns(results: readonly TestResultRecord[]): { weakPatterns: WeakSpotPattern[]; strongPatterns: WeakSpotPattern[] } {
  const aggregates = new Map<string, { correct: number; total: number }>();
  function add(key: string, correct: number, total: number) {
    if (!key?.trim() || !Number.isInteger(correct) || !Number.isInteger(total) || total < 1 || correct < 0 || correct > total) return;
    const normalized = key.trim().toLowerCase();
    const current = aggregates.get(normalized) ?? { correct: 0, total: 0 };
    current.correct += correct;
    current.total += total;
    aggregates.set(normalized, current);
  }
  for (const result of results) {
    const types = new Set<string>();
    for (const question of result.questionResults ?? []) {
      if (!question?.questionType?.trim() || typeof question.isCorrect !== 'boolean') continue;
      types.add(normalizeSkillKey(question.questionType));
      add(question.questionType, Number(question.isCorrect), 1);
    }
    for (const passage of result.ieltsData?.passageResults ?? []) {
      if (passage) add(passage.passageName, passage.correct, passage.total);
    }
    // The test-wide breakdown already includes each section's intents.
    const merged = result.thcsData?.intentBreakdown ?? {};
    for (const section of result.thcsData?.sectionResults ?? []) {
      if (!section) continue;
      add(section.sectionName, section.correctCount, section.totalCount);
      for (const [key, value] of Object.entries(section.intentBreakdown ?? {})) {
        if (value && !merged[key] && !types.has(normalizeSkillKey(key))) add(key, value.correct, value.total);
      }
    }
    for (const [key, value] of Object.entries(merged)) {
      if (value && !types.has(normalizeSkillKey(key))) add(key, value.correct, value.total);
    }
  }
  const patterns = [...aggregates.entries()]
    .filter(([, value]) => value.total >= 2)
    .map(([pattern, value]) => ({ pattern, label: formatHistoryLabel(pattern), accuracy: round((value.correct / value.total) * 100), total: value.total, correct: value.correct }));
  return {
    weakPatterns: patterns.filter((value) => value.correct < value.total && value.accuracy < 80)
      .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total).slice(0, 3),
    strongPatterns: patterns.filter((value) => value.accuracy >= 80)
      .sort((a, b) => b.accuracy - a.accuracy || b.total - a.total).slice(0, 3),
  };
}

export function computeSkillTrajectories(analyticsResults: readonly TestResultRecord[]): SkillTrajectory[] {
  const groups = groupSkills(analyticsResults);
  return [...groups.entries()].map(([skill, values]) => {
    const results = ordered(values);
    const percentages = measuredPercentages(results);
    const split = Math.ceil(percentages.length / 2);
    const earlier = average(percentages.slice(0,split));
    const recent = average(percentages.slice(split));
    const delta = earlier === null || recent === null ? null : round(recent - earlier);
    const last = results[results.length - 1];
    const patterns = extractPatterns(results);
    const { standard, mixed } = splitFormats(results);
    const standardAvgBand = average(bandValues(standard));
    return {
      skill, label: formatSkillDisplay(last), attemptCount: results.length,
      standardAttemptCount: standard.length, standardAvgBand, standardAvgPercentage: average(measuredPercentages(standard)),
      mixedAttemptCount: mixed.length, mixedAvgPercentage: average(measuredPercentages(mixed)),
      avgPercentage: average(percentages), avgBand: standardAvgBand,
      latestPercentage: percentages[percentages.length - 1] ?? null, earliestPercentage: percentages[0] ?? null, deltaPercentage: delta, minPercentage: percentages.length ? Math.min(...percentages) : null, maxPercentage: percentages.length ? Math.max(...percentages) : null, lastSubmittedAt: last.submittedAt, lastSubmittedLabel: fullDate.format(last.submittedAt), ...patterns };
  }).sort(compareSkills);
}

export function computePracticeMixAndPacing(visibleResults: readonly TestResultRecord[]): PracticeMixAndPacing {
  const contextBreakdown: PracticeMixAndPacing['contextBreakdown'] = {
    homework:{count:0,share:0}, class_session:{count:0,share:0}, course_material:{count:0,share:0}, solo_practice:{count:0,share:0}, other:{count:0,share:0},
  };
  for (const row of visibleResults) {
    const context = row.visibility?.contextType;
    const key = context && context !== 'unresolved' ? context : 'other';
    contextBreakdown[key].count++;
  }
  for (const bucket of Object.values(contextBreakdown)) {
    if (visibleResults.length) bucket.share = round(bucket.count * 100 / visibleResults.length);
  }
  const timed: number[] = [];
  const utilization: number[] = [];
  for (const row of visibleResults) {
    const seconds = normalizeElapsedSeconds(row.timeElapsed);
    if (seconds === null) continue;
    timed.push(seconds);
    if (validNumber(row.testDuration) && row.testDuration > 0) {
      utilization.push(100 * seconds / (60 * row.testDuration));
    }
  }
  return { contextBreakdown, timedAttemptCount: timed.length, avgDurationSeconds: average(timed), avgDurationUtilizationPercent: average(utilization), teacherOwnedCount: visibleResults.filter(row=>!isSolo(row)).length, ...coverage(visibleResults) };
}
