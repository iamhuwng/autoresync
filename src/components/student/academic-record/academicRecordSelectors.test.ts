import { describe, expect, it } from 'vitest';
import type { StudentHomeworkItem } from '@/hooks/useHomeworkSubmission';
import type { AcademicRecordBookResultRow } from '@/services/academicRecordBookResults.service';
import type { EnhancedTestResultRecord } from '@/types/results.types';
import {
  buildIeltsSkillSummaries,
  buildAcademicActivity,
  buildAcademicProgramTrends,
  buildMonthGroupedHistoryItems,
  computeOverviewMetrics,
  filterAuthorizedAcademicResults,
  formatNativeResultScore,
  resolveThcsHistoryResultId,
} from './academicRecordSelectors';

function makeResult(overrides: Partial<EnhancedTestResultRecord> & Record<string, unknown>): EnhancedTestResultRecord {
  return {
    resultId: 'res-1',
    testId: 'test-1',
    testTitle: 'Cambridge 18 Reading',
    testType: 'reading',
    testSkill: 'reading',
    studentId: 'stu-1',
    studentName: 'Minh Anh',
    percentage: 75,
    totalScore: 30,
    maxScore: 40,
    bandScore: 6.5,
    submittedAt: Date.UTC(2026, 11, 8),
    correct: 30,
    incorrect: 10,
    partialCredit: 0,
    totalQuestions: 40,
    questionResults: [],
    ...overrides,
  } as EnhancedTestResultRecord;
}

describe('academicRecordSelectors (PRD 0064 Phase 4)', () => {
  it('counts local calendar months and emits twelve rolling week buckets', () => {
    const now = new Date(2026, 0, 7, 12);
    const entries = [
      new Date(2025, 11, 31, 23, 59),
      new Date(2026, 0, 1),
      new Date(2026, 0, 7, 11, 59),
      new Date(2026, 0, 7, 12, 1),
    ].map((date) => makeResult({ submittedAt: date.getTime() }));
    const activity = buildAcademicActivity(entries, now);
    expect(activity.thisMonthCount).toBe(2);
    expect(activity.lastMonthCount).toBe(1);
    expect(activity.weeklyActivity).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]);
    expect(buildAcademicActivity([], now).weeklyActivity).toEqual(Array(12).fill(0));
  });

  it('uses the latest eight graded points in chronological order and separates native scoring scales', () => {
    const attempts = Array.from({ length: 9 }, (_, index) => makeResult({
      bandScore: index, submittedAt: index + 1,
    }));
    const mixed = [
      ...attempts,
      makeResult({ markingStatus: 'pending-review', bandScore: 9, submittedAt: 10 }),
      makeResult({ testType: 'thcs-thpt', percentage: 92, bandScore: 9, submittedAt: 11 }),
    ].reverse();
    const trends = buildAcademicProgramTrends(mixed);
    expect(trends.find(({ key }) => key === 'reading')).toMatchObject({
      attempts: 10, pendingCount: 1, scaleLabel: 'Band', points: [1, 2, 3, 4, 5, 6, 7, 8], average: 4.5,
    });
    expect(trends.find(({ key }) => key === 'thcs')).toMatchObject({
      attempts: 1, pendingCount: 0, scaleLabel: '/10', points: [9.2], average: 9.2,
    });
  });

  it('applies the search, pending, and track filters together before grouping', () => {
    const results = [
      makeResult({ resultId: 'wanted', testTitle: 'Cambridge Map 1', markingStatus: 'pending-review' }),
      makeResult({ resultId: 'graded', testTitle: 'Cambridge Map 2' }),
      makeResult({ resultId: 'thcs', testTitle: 'Cambridge Map 3', testType: 'thcs-thpt', markingStatus: 'pending-review' }),
      makeResult({ resultId: 'other', testTitle: 'Other reading', markingStatus: 'pending-review' }),
    ];
    const input = { results, bookRows: [], track: 'ielts', skill: 'reading', status: 'pending' } as const;
    expect(buildMonthGroupedHistoryItems({ ...input, query: ' CAMBRIDGE map ' }).flatMap(({ entries }) => entries.map(({ id }) => id))).toEqual(['res:wanted']);
    expect(buildMonthGroupedHistoryItems({ ...input, query: 'missing' })).toEqual([]);
  });

  it('formats native scales strictly and never renders 0% for pending Writing (AR-3)', () => {
    const reading = makeResult({ testSkill: 'reading', bandScore: 6.5, percentage: 75 });
    const thcs = makeResult({
      resultId: 'res-thcs',
      testType: 'THCS-THPT',
      testSkill: 'mixed' as any,
      percentage: 85,
      thcsData: { scaledScore: 8.5, gradeLevel: 8, examType: 'unit_test' },
    });
    const pendingWriting = makeResult({
      resultId: 'res-w-pending',
      testType: 'writing',
      testSkill: 'writing',
      percentage: 0,
      bandScore: 0,
      markingStatus: 'pending-review',
      writingData: { overallBand: null, markingStatus: 'pending-review' },
    });
    const gradedWriting = makeResult({
      resultId: 'res-w-graded',
      testType: 'writing',
      testSkill: 'writing',
      percentage: 0,
      bandScore: 0,
      markingStatus: 'reviewed',
      writingData: { overallBand: 7.0, markingStatus: 'graded' },
    });

    expect(formatNativeResultScore(reading)).toEqual({
      label: '6.5',
      compactValue: '6.5',
      unit: 'Band',
      isPending: false,
    });
    expect(formatNativeResultScore(thcs)).toEqual({
      label: '8.5/10',
      compactValue: '8.5',
      unit: '/10',
      isPending: false,
    });
    expect(formatNativeResultScore(pendingWriting)).toEqual({
      label: 'Pending',
      compactValue: 'Pending',
      unit: null,
      isPending: true,
    });
    expect(formatNativeResultScore(gradedWriting)).toEqual({
      label: '7.0',
      compactValue: '7.0',
      unit: 'Band',
      isPending: false,
    });
  });

  it('computes truthful Overview metrics distinguishing attempts from distinct assessments (OQ 7)', () => {
    const a1 = makeResult({ resultId: 'r1', testId: 't1' });
    const a2 = makeResult({ resultId: 'r2', testId: 't1' });
    const w1 = makeResult({
      resultId: 'r3',
      testId: 't2',
      testSkill: 'writing',
      markingStatus: 'pending-review',
      bandScore: 0,
    });
    const w2Graded = makeResult({
      resultId: 'r4',
      testId: 't2',
      testSkill: 'writing',
      markingStatus: 'reviewed',
      bandScore: 6.5,
    });

    // Even though w2Graded is the latest attempt for t2, the earlier pending attempt w1 must still be counted (Q85–Q86, AR-2).
    const metrics = computeOverviewMetrics([a1, a2, w1, w2Graded], [a2, w2Graded]);
    expect(metrics).toEqual({
      recordedAttempts: 4,
      distinctAssessments: 2,
      awaitingGrading: 1,
    });
  });

  it('filters locked homework results fail-closed (HW-8, CJ-5)', () => {
    const soloResult = makeResult({ resultId: 'solo-1', context: { type: 'solo_practice' } });
    const lockedHwResult = makeResult({ resultId: 'hw-locked', context: { type: 'homework' } });
    const releasedHwResult = makeResult({ resultId: 'hw-released', context: { type: 'homework' } });
    const explicitLocked = makeResult({ resultId: 'explicit-locked', feedbackReleased: false });

    const homeworkItems = [
      {
        homework: { id: 'hw-1' },
        canViewFeedback: false,
        latestSubmission: { resultId: 'hw-locked' },
        allSubmissions: [{ resultId: 'hw-locked' }],
      },
      {
        homework: { id: 'hw-2' },
        canViewFeedback: true,
        latestSubmission: { resultId: 'hw-released' },
        allSubmissions: [{ resultId: 'hw-released' }],
      },
    ] as unknown as StudentHomeworkItem[];

    const whileLoading = filterAuthorizedAcademicResults(
      [soloResult, lockedHwResult, releasedHwResult, explicitLocked],
      homeworkItems,
      true,
    );
    expect(whileLoading.visibleResults.map((r) => r.resultId)).toEqual(['solo-1']);
    expect(whileLoading.lockedResultIds.has('hw-locked')).toBe(true);
    expect(whileLoading.lockedResultIds.has('hw-released')).toBe(true);

    const onceLoaded = filterAuthorizedAcademicResults(
      [soloResult, lockedHwResult, releasedHwResult, explicitLocked],
      homeworkItems,
      false,
    );
    expect(onceLoaded.visibleResults.map((r) => r.resultId)).toEqual(['solo-1', 'hw-released']);
    expect(onceLoaded.lockedResultIds.has('hw-locked')).toBe(true);
    expect(onceLoaded.lockedResultIds.has('explicit-locked')).toBe(true);

    // Fails closed when homework list is empty or errored (Sol self-review finding #1)
    const emptyHwList = filterAuthorizedAcademicResults(
      [soloResult, lockedHwResult, releasedHwResult],
      [],
      false,
      null,
    );
    expect(emptyHwList.visibleResults.map((r) => r.resultId)).toEqual(['solo-1']);

    const erroredHwList = filterAuthorizedAcademicResults(
      [soloResult, releasedHwResult],
      homeworkItems,
      false,
      new Error('permission_denied'),
    );
    expect(erroredHwList.visibleResults.map((r) => r.resultId)).toEqual(['solo-1']);
  });

  it('builds 4 IELTS skill summary tiles without counting pending Writing as 0 (AR-4)', () => {
    const tiles = buildIeltsSkillSummaries([
      makeResult({ resultId: 'r1', testSkill: 'reading', bandScore: 6.5 }),
      makeResult({ resultId: 'r2', testSkill: 'reading', bandScore: 7.5 }),
      makeResult({ resultId: 'l1', testSkill: 'listening', bandScore: 7.0 }),
      makeResult({ resultId: 'w1', testSkill: 'writing', bandScore: 0, markingStatus: 'pending-review' }),
    ]);

    expect(tiles).toHaveLength(4);
    expect(tiles.find((t) => t.skill === 'reading')).toMatchObject({
      avgBand: 7.0,
      bestBand: 7.5,
      assessmentCount: 2,
      pendingCount: 0,
    });
    expect(tiles.find((t) => t.skill === 'writing')).toMatchObject({
      avgBand: null,
      bestBand: null,
      assessmentCount: 1,
      pendingCount: 1,
    });
    expect(tiles.find((t) => t.skill === 'speaking')).toMatchObject({
      avgBand: null,
      assessmentCount: 0,
    });
  });

  it('resolves THCS history clicks by canonical resultId first before legacy testId fallback (OQ 7, AR-7)', () => {
    const olderAttempt = makeResult({
      resultId: 'thcs-old-res',
      testId: 'thcs-test-1',
      submittedAt: 1_700_000_000_000,
    });
    const newerAttempt = makeResult({
      resultId: 'thcs-new-res',
      testId: 'thcs-test-1',
      submittedAt: 1_700_050_000_000,
    });

    // Canonical resultId points directly to the older attempt
    expect(
      resolveThcsHistoryResultId(
        { resultId: 'thcs-old-res', testId: 'thcs-test-1', completedAt: 1_700_000_000_000 },
        [olderAttempt, newerAttempt],
      ),
    ).toBe('thcs-old-res');

    // Legacy entry without resultId matches closest timestamp within 5 min
    expect(
      resolveThcsHistoryResultId(
        { testId: 'thcs-test-1', completedAt: 1_700_000_010_000 },
        [olderAttempt, newerAttempt],
      ),
    ).toBe('thcs-old-res');
  });

  it('groups Result History chronologically by month and respects track & IELTS skill filters (AR-6)', () => {
    const decReading = makeResult({
      resultId: 'dec-r',
      testSkill: 'reading',
      submittedAt: Date.UTC(2026, 11, 8),
    });
    const novThcs = makeResult({
      resultId: 'nov-thcs',
      testType: 'THCS-THPT',
      testSkill: 'mixed' as any,
      thcsData: { scaledScore: 9.0, gradeLevel: 8, examType: 'midterm' },
      submittedAt: Date.UTC(2026, 10, 14),
    });
    const decBook: AcademicRecordBookResultRow = {
      homeworkId: 'bhw-1',
      homeworkTitle: 'English Workbook',
      bookId: 'book-1',
      activityId: 'act-3',
      activityLabel: 'Activity 3',
      order: 3,
      gradingState: 'scored',
      statusLabel: 'Scored',
      scoreLabel: '8/10',
      submittedAt: Date.UTC(2026, 11, 7),
      resultHandle: 'br_validhandle',
    };

    const allGroups = buildMonthGroupedHistoryItems({
      results: [decReading, novThcs],
      bookRows: [decBook],
      track: 'all',
      skill: 'all',
    });

    expect(allGroups.map((g) => g.monthKey)).toEqual(['2026-12', '2026-11']);
    expect(allGroups[0].entries.map((e) => e.id)).toEqual(['res:dec-r', 'book:bhw-1:act-3']);
    expect(allGroups[1].entries.map((e) => e.id)).toEqual(['res:nov-thcs']);

    const ieltsListeningOnly = buildMonthGroupedHistoryItems({
      results: [decReading, novThcs],
      bookRows: [decBook],
      track: 'ielts',
      skill: 'listening',
    });
    expect(ieltsListeningOnly).toEqual([]);
  });
});
