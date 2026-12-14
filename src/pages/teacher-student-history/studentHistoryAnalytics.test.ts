import { describe, expect, it } from 'vitest';
import type { TestResultRecord } from '../../services/testResults.service';
import {
  classifyProgram, classifyAssessmentFormat, getAvailablePrograms, getThcsScaledScore, matchesWorkSource,
  formatSkillDisplay, formatContextDisplay, reviewStatus, normalizeSkillKey, formatHistoryLabel, computePracticeMixAndPacing,
  computeProgressionSeries,
  computeRowProgressionMap,
  computeTeacherSnapshot,
  computeSkillTrajectories,
} from './studentHistoryAnalytics';

function result(overrides: Partial<TestResultRecord> = {}): TestResultRecord {
  return {
    resultId: 'r1', sessionCode: 's', testId: 't', studentId: 'u', studentName: 'Student',
    totalScore: 8, maxScore: 10, percentage: 80, bandScore: 6, questionResults: [],
    correct: 8, incorrect: 2, partialCredit: 0, totalQuestions: 40, submittedAt: 1_700_000_000_000,
    timeElapsed: 600, testDuration: 15, createdAt: 1_700_000_000_000, testTitle: 'Test', testType: 'quiz', testSkill: 'reading',
    markingStatus: 'auto-marked', ...overrides,
  };
}

describe('student history analytics', () => {
  it('separates visible activity from teacher-owned academic metrics', () => {
    const assigned = result({ percentage: 60, submittedAt: 1_700_000_000_000 });
    const solo = result({ resultId: 'solo', percentage: 100, submittedAt: 1_700_100_000_000, visibility: { contextType: 'solo_practice' } as TestResultRecord['visibility'] });
    const snapshot = computeTeacherSnapshot({ visibleResults: [assigned, solo], analyticsResults: [assigned] });
    expect(snapshot.visibleCount).toBe(2);
    expect(snapshot.soloPracticeCount).toBe(1);
    expect(snapshot.overallAvgPercentage).toBe(60);
    expect(snapshot.hasMeaningfulBand).toBe(true);
  });

  it('computes same-skill deltas across the complete visible history', () => {
    const first = result({ resultId: 'first', percentage: 50, submittedAt: 1_700_000_000_000 });
    const second = result({ resultId: 'second', percentage: 65, submittedAt: 1_700_100_000_000 });
    expect(computeRowProgressionMap([second, first])).toEqual({
      first: { assessmentFormat: 'standard-test', deltaVsPrevSameSkill: null, reviewStatus: null },
      second: { assessmentFormat: 'standard-test', deltaVsPrevSameSkill: 15, reviewStatus: null },
    });
  });

  it('filters progression by timeframe and provides rolling averages', () => {
    const now = 1_700_200_000_000;
    const old = result({ resultId: 'old', submittedAt: now - 31 * 24 * 60 * 60 * 1000 });
    const current = result({ resultId: 'current', percentage: 90, submittedAt: now - 2 * 24 * 60 * 60 * 1000 });
    const series = computeProgressionSeries([old, current], { timeframe: '30d', skill: 'all', nowMs: now });
    expect(series.map((point) => point.resultId)).toEqual(['current']);
    expect(series[0].rollingAvgPercentage).toBe(90);
  });

  it('surfaces weak granular patterns and pacing', () => {
    const sample = result({ questionResults: [
      { questionNumber: 1, questionType: 'matching', isCorrect: false, score: 0, maxScore: 1, studentAnswer: '', correctAnswer: '', feedback: '' },
      { questionNumber: 2, questionType: 'matching', isCorrect: true, score: 1, maxScore: 1, studentAnswer: '', correctAnswer: '', feedback: '' },
    ] });
    const trajectory = computeSkillTrajectories([sample])[0];
    expect(trajectory.weakPatterns[0]).toMatchObject({ pattern: 'matching', total: 2, accuracy: 50 });
    const pacing = computePracticeMixAndPacing([sample]);
    expect(pacing.avgDurationSeconds).toBe(600);
    expect(pacing.avgDurationUtilizationPercent).toBe(66.7);
  });

  it('handles empty assigned results without fabricating momentum windows', () => {
    const empty = computeTeacherSnapshot({ visibleResults: [], analyticsResults: [] });
    expect(empty.momentumDirection).toBe('baseline');
    expect(empty.momentumWindowLabel).toBe('No assigned tests yet');
    expect(empty.strongestSkill).toBeNull();
    expect(empty.weakestSkill).toBeNull();
  });
});

function attempts(...scores:number[]) {
 return scores.map((percentage,i)=>result({percentage,submittedAt:i,resultId:String(i),bandScore:0}));
}
function snapshot(rows:TestResultRecord[]){
 return computeTeacherSnapshot({visibleResults:rows,analyticsResults:rows});
}
function context(contextType:NonNullable<TestResultRecord['visibility']>['contextType']){
 return {contextType} as NonNullable<TestResultRecord['visibility']>;
}
describe('academic signals',()=>{
 it('normalizes keys, handles blank skills and avoids invented bands',()=>{
 expect(normalizeSkillKey(null)).toBe('general');
 expect(formatHistoryLabel(' gap_fill-test ')).toBe('Gap Fill Test');
 expect(snapshot([result({testSkill:' ',testType:' QUIZ ',bandScore:0})])).toMatchObject({
 strongestSkill:{skill:'quiz',avgBand:null},weakestSkill:null,hasMeaningfulBand:false,overallAvgBand:null,recentAvgBand:null,momentumDeltaBand:null,momentumDeltaPercentage:null,consistency:{stability:'single'},momentumWindowLabel:'Single assigned test'});
 });
 it.each([[3,'improving'],[2,'steady'],[-2,'steady'],[-3,'declining']] as const)('classifies %i points',(delta,direction)=>{
 expect(snapshot(attempts(50,50+delta))).toMatchObject({momentumDirection:direction,momentumDeltaPercentage:delta,momentumWindowLabel:'Latest vs prior 1'});
 });
 it.each([[12,'consistent'],[13,'moderate'],[25,'moderate'],[26,'variable']] as const)('classifies a spread of %i',(spread,stability)=>{
 expect(snapshot(attempts(0,spread)).consistency).toEqual({minPercentage:0,maxPercentage:spread,spread,stability});
 });
 it('compares chronological windows and ignores missing bands within each window',()=>{
 const rows=attempts(50,60,70,80,80,90,100);
 rows[0].bandScore=5;rows[4].bandScore=6;rows[6].bandScore=7;
 expect(snapshot(rows.slice(0,3))).toMatchObject({momentumWindowLabel:'Latest vs prior 2',momentumDeltaPercentage:15,recentAvgBand:null,momentumDeltaBand:null});
 expect(snapshot(rows.reverse())).toMatchObject({momentumWindowLabel:'Last 3 vs prior 4',momentumDeltaPercentage:25,recentAvgPercentage:90,overallAvgBand:6,recentAvgBand:6.5,momentumDeltaBand:1.5});
 expect(rows[0].percentage).toBe(100);
 });
 it('filters before rolling and uses the Vietnam calendar across midnight',()=>{
 const nowMs=Date.parse('2026-10-29T17:00:00Z');
 const rows=attempts(10,20,30,50).map((r,i)=>({...r,submittedAt:nowMs-(3-i),bandScore:[0,5,0,6][i]}));
 rows.push(result({testSkill:'writing',submittedAt:nowMs-1}));
 const series=computeProgressionSeries(rows,{skill:' Reading ',timeframe:'all'});
 expect(series.map(p=>p.rollingAvgPercentage)).toEqual([10,15,20,33.3]);
 expect(series.map(p=>p.rollingAvgBand)).toEqual([null,5,5,5.5]);
 expect(series[2]).toMatchObject({dateLabel:'29 Oct',bandScore:null});
 expect(series[3].fullDateLabel).toBe('30 Oct 2026');
 expect(snapshot(rows).lastSubmittedLabel).toBe('30 Oct 2026');
 });
 it('includes the exact 90 day threshold',()=>{
 const nowMs=90*86400000;
 expect(computeProgressionSeries([result({submittedAt:-1}),result({submittedAt:0})],{skill:'all',timeframe:'90d',nowMs}).map(p=>p.timestamp)).toEqual([0]);
 });
 it('ranks by average and compares the latest attempt to the earlier two',()=>{
 const rows=[...attempts(20,40,60),result({testSkill:'writing'})];
 expect(computeSkillTrajectories(rows.reverse())).toMatchObject([{skill:'reading',avgPercentage:40,deltaPercentage:30,earliestPercentage:20,latestPercentage:60,weakPatterns:[]},{skill:'writing',deltaPercentage:null}]);
 expect(snapshot(rows)).toMatchObject({strongestSkill:{skill:'writing'},weakestSkill:{skill:'reading'}});
 });
 it('uses merged intents once, excludes singletons and limits patterns to three',()=>{
 const intents={grammar:{correct:1,total:4},rare:{correct:0,total:1},other:{correct:9,total:10}};
 const sample=result({ieltsData:{passageResults:[{passageName:'News',correct:0,total:3,percentage:0,questionRange:[1,3]}]}, thcsData:{scaledScore:5,intentBreakdown:intents,sectionResults:[{sectionId:'s',sectionName:'Usage',pointsEarned:1,pointsMax:2,correctCount:1,totalCount:2,percentage:50,intentBreakdown:{...intents} as NonNullable<TestResultRecord['thcsData']>['sectionResults'][number]['intentBreakdown']}]}});
 expect(computeSkillTrajectories([sample])[0].weakPatterns).toMatchObject([{label:'News',accuracy:0},{label:'Grammar',total:4,accuracy:25},{label:'Usage',accuracy:50}]);
 });
});
describe('practice and review',()=>{
 it('retains solo deltas while excluding view-only rows from feedback',()=>{
 const rows=attempts(30,50,60,75,77,80);
 rows[0].overallFeedback='  ';
 rows[1].visibility=context('solo_practice');
 rows[1].markingStatus='pending-review';
 rows[2].markingStatus='pending-review';
 rows[3].markingStatus='graded';
 rows[4].markingStatus='reviewed';
 rows[5].overallFeedback='Helpful';
 const signals=computeRowProgressionMap(rows);
 expect(signals[1]).toEqual({assessmentFormat:'standard-test',deltaVsPrevSameSkill:20,reviewStatus:null});
 expect(signals[2]).toEqual({assessmentFormat:'standard-test',deltaVsPrevSameSkill:10,reviewStatus:'needs-grading'});
 expect(signals[5].reviewStatus).toBe('reviewed');
 const counts={manualGradedCount:1,needsGradingCount:1,reviewedCount:1};
 expect(computePracticeMixAndPacing(rows)).toMatchObject({...counts,teacherOwnedCount:5});
 expect(snapshot(rows.filter(r=>!r.visibility))).toMatchObject(counts);
 });
 it('uses different denominators for duration and utilization and retains overtime',()=>{
 const rows=([ 'homework','course_material','class_session','solo_practice','unresolved'] as const).map((key,i)=>result({visibility:context(key),timeElapsed:[180,60,0,-1,0][i],testDuration:i===0?1:0}));
 const mix=computePracticeMixAndPacing(rows);
 expect(Object.values(mix.contextBreakdown)).toEqual(Array(5).fill({count:1,share:20}));
 expect(mix).toMatchObject({timedAttemptCount:2,avgDurationSeconds:120,avgDurationUtilizationPercent:300});
 expect(computePracticeMixAndPacing([])).toMatchObject({avgDurationSeconds:null,avgDurationUtilizationPercent:null});
 });
});

it('keeps band-only Writing in review and band metrics without diluting Reading accuracy', () => {
  const reading = result({ percentage: 80, bandScore: 6, submittedAt: 1 });
  const writing = { writingData: { tasks: [{ taskNumber: 1 }, { taskNumber: 2 }] }, ...result({ resultId: 'w', testSkill: 'writing', maxScore: 0, percentage: 0, bandScore: 7, markingStatus: 'graded', submittedAt: 2 }) };
  const rows = [reading, writing];
  expect(snapshot(rows)).toMatchObject({
    assignedCount: 2, reviewedCount: 1, needsGradingCount: 0, overallAvgPercentage: 80,
    recentAvgPercentage: 80, momentumDeltaPercentage: null, momentumDirection: 'improving',
    overallAvgBand: 6.5, recentAvgBand: 7, momentumDeltaBand: 1,
    consistency: { minPercentage: 80, maxPercentage: 80, stability: 'single' },
    weakestSkill: { skill: 'writing', avgPercentage: null, avgBand: 7 },
  });
  expect(computeProgressionSeries(rows, { timeframe: 'all', skill: 'all' })[1]).toMatchObject({
    percentage: null, rollingAvgPercentage: 80, bandScore: 7, rollingAvgBand: 6.5,
  });
  expect(computeSkillTrajectories(rows)[0]).toMatchObject({
    avgBand: 7, avgPercentage: null, latestPercentage: null, earliestPercentage: null,
    minPercentage: null, maxPercentage: null, deltaPercentage: null,
  });
  const pending = { ...writing, resultId: 'pending', bandScore: 0, submittedAt: 3, markingStatus: 'pending-review' as const };
  expect(snapshot([pending])).toMatchObject({ strongestSkill: null, weakestSkill: null, consistency: null, overallAvgPercentage: null });
  expect(computeRowProgressionMap([writing, pending]).pending.deltaVsPrevSameSkill).toBeNull();
  expect(computeProgressionSeries([pending], { timeframe: 'all', skill: 'all' })[0].rollingAvgPercentage).toBeNull();
});

it('normalizes each timed attempt before averaging duration and utilization', () => {
  expect(computePracticeMixAndPacing([result({ timeElapsed: 600 }), result({ timeElapsed: 600000 })]))
    .toMatchObject({ timedAttemptCount: 2, avgDurationSeconds: 600, avgDurationUtilizationPercent: 66.7 });
});

it('keeps four auto-marked Reading attempts out of grading and ranks strengths separately', () => {
  const rows = attempts(100, 100, 100, 100).map(row => ({ ...row, testType: 'ielts_reading_v2', testSkill: '' }));
  rows[0].thcsData = { scaledScore: 10, sectionResults: [], intentBreakdown: {
    matching_headings: { correct: 7, total: 7 }, matching_information: { correct: 5, total: 5 },
    completion: { correct: 4, total: 5 }, singleton: { correct: 1, total: 1 },
  } };
  expect(snapshot(rows)).toMatchObject({ manualGradedCount: 0, needsGradingCount: 0, reviewedCount: 0 });
  expect(computeSkillTrajectories(rows)[0]).toMatchObject({
    label: 'Reading', weakPatterns: [], strongPatterns: [
      { label: 'Matching Headings', accuracy: 100 }, { label: 'Matching Information', accuracy: 100 },
      { label: 'Completion', accuracy: 80 },
    ],
  });
});

it('distinguishes manual work, explicit pending status, band scores and feedback', () => {
  const writing = result({ testSkill: 'writing', bandScore: 0, overallFeedback: ' ' });
  expect(reviewStatus(writing)).toBe('needs-grading');
  expect(reviewStatus({ ...writing, testSkill: 'speaking' })).toBe('needs-grading');
  expect(reviewStatus({ ...writing, bandScore: 6 })).toBeNull();
  expect(reviewStatus({ ...writing, markingStatus: 'reviewed' })).toBe('reviewed');
  expect(reviewStatus({ ...writing, overallFeedback: 'Good' })).toBe('reviewed');
  expect(reviewStatus({ ...writing, markingStatus: 'pending-review', bandScore: 6, overallFeedback: 'Draft' })).toBe('needs-grading');
  const submission = { ...writing, testSkill: '', writingData: {} };
  expect(reviewStatus(submission)).toBe('needs-grading');
  expect(reviewStatus({ ...writing, testSkill: '', writingSubmission: { text: 'Essay', wordCount: 1 } })).toBe('needs-grading');
});

it('formats objective skills and practice contexts without raw identifiers', () => {
  for (const [testType, label] of Object.entries({
    ielts_reading_v2: 'Reading', ielts_listening_v2: 'Listening', thcs: 'THCS',
    grammar: 'Grammar', vocabulary: 'Vocabulary', unknown: 'General',
  })) {
    const row = result({ testSkill: ' ', testType, bandScore: 0 });
    expect(formatSkillDisplay(row)).toBe(label);
    expect(reviewStatus(row)).toBeNull();
  }
  expect((['homework', 'class_session', 'course_material', 'solo_practice', 'unresolved'] as const)
    .map(key => formatContextDisplay({ visibility: context(key) })))
    .toEqual(['Homework', 'Class Session', 'Course', 'Solo Practice', null]);
});

describe('assessment standards', () => {
  it('separates programs, gives THCS priority and preserves source boundaries', () => {
    const solo = result({ visibility: context('solo_practice') });
    const other = result({ testSkill: 'grammar' });
    const thcs = result({ testType: ' Practice_THCS_a ' });
    expect(getAvailablePrograms([other, thcs, solo])).toEqual([
      { key: 'ielts', label: 'IELTS', count: 1 }, { key: 'thcs', label: 'THCS / THPT', count: 1 },
      { key: 'other', label: 'Other', count: 1 },
    ]);
    expect(classifyProgram({ ...other, writingSubmission: { text: '', wordCount: 0 } })).toBe('ielts');
    expect(classifyAssessmentFormat(other)).toBe('mixed-material');
    expect(matchesWorkSource(solo, 'assigned')).toBe(false);
    expect(matchesWorkSource(solo, 'solo')).toBe(true);
    expect(matchesWorkSource(other, 'all')).toBe(true);
    expect(computeRowProgressionMap([solo, { ...thcs, resultId: 't' }]).t.deltaVsPrevSameSkill).toBeNull();
  });

  it('uses measured THCS thresholds and prefers a recorded scaled score including zero', () => {
    const row = result({ testType: 'THCS-THPT', totalQuestions: 20, percentage: 83 });
    const drill = { ...row, totalQuestions: 19, thcsData: { scaledScore: 0, sectionResults: [], intentBreakdown: {} } };
    expect(snapshot([row, drill])).toMatchObject({
      program: 'thcs', standardTests: { count: 1, avgThcsScore: 8.3, avgBand: null },
      mixedMaterials: { count: 1, avgThcsScore: 0 },
    });
    expect(getThcsScaledScore({ ...row, maxScore: 0 })).toBeNull();
    expect(classifyAssessmentFormat({ ...row, maxScore: 0 })).toBe('mixed-material');
    expect(classifyAssessmentFormat({ ...drill, maxScore: 20 })).toBe('standard-test');
  });

  it('requires distinct Writing tasks, speaking coverage and full Listening evidence', () => {
    const writing = (keys: string[]) => ({ ...result({ testSkill: 'writing' }), writingData: { tasks: keys.map(key => ({ key })) } });
    expect(classifyAssessmentFormat(writing(['1', ' 1 ', ' ']))).toBe('mixed-material');
    expect(classifyAssessmentFormat(writing(['1', '2']))).toBe('standard-test');
    for (const totalQuestions of [0, 3, NaN]) {
      expect(classifyAssessmentFormat(result({ testSkill: 'speaking', totalQuestions }))).toBe('standard-test');
    }
    expect(classifyAssessmentFormat(result({ testSkill: 'speaking', totalQuestions: 2 }))).toBe('mixed-material');
    expect(classifyAssessmentFormat(result({ testSkill: 'speaking', bandScore: 0 }))).toBe('mixed-material');
    const listening = result({ testSkill: 'listening', totalQuestions: 2 });
    expect(classifyAssessmentFormat(listening)).toBe('mixed-material');
    expect(classifyAssessmentFormat({ ...listening, maxScore: 40 })).toBe('standard-test');
    expect(classifyAssessmentFormat({ ...listening, ieltsData: { passageResults: Array(3).fill({}) } })).toBe('standard-test');
  });

  it('keeps chi đỗ’s 33/40 separate from 13/13, 11/13 and 13/13', () => {
    const rows = [13, 11, 13, 33].map((correct, i) => {
      const total = i === 3 ? 40 : 13;
      const percentage = i === 3 ? 83 : correct * 100 / total;
      return result({ resultId: String(i), submittedAt: i, studentName: 'chi đỗ', correct, totalScore: correct,
        totalQuestions: total, maxScore: total, percentage, bandScore: i === 3 ? 7.5 : 9,
        ieltsData: { passageResults: [{ passageName: String(i), correct, total, percentage, questionRange: [1, total] }] } });
    });
    expect(snapshot(rows)).toMatchObject({
      overallAvgBand: 7.5, needsGradingCount: 0,
      standardTests: { count: 1, avgBand: 7.5, avgPercentage: 83, momentumDirection: 'baseline' },
      mixedMaterials: { count: 3, avgPercentage: 94.9, maxPercentage: 100 },
    });
    expect(computeRowProgressionMap(rows)[3].deltaVsPrevSameSkill).toBeNull();
    expect(computeSkillTrajectories(rows)[0]).toMatchObject({
      weakPatterns: [], standardAttemptCount: 1, standardAvgBand: 7.5, standardAvgPercentage: 83,
      mixedAttemptCount: 3, mixedAvgPercentage: 94.9,
    });
    const options = { timeframe: 'all', skill: 'all' } as const;
    expect(computeProgressionSeries(rows, options).map(p => p.bandScore)).toEqual([null, null, null, 7.5]);
    expect(computeProgressionSeries(rows, { ...options, assessmentFormat: 'mixed-material' })).toHaveLength(3);
    expect(computeProgressionSeries(rows, { ...options, assessmentFormat: 'standard-test' })).toMatchObject([
      { assessmentFormat: 'standard-test', rollingAvgPercentage: 83, rollingAvgBand: 7.5 },
    ]);
  });
});
