import {
  getFilteredResults,
  getThcsProgress,
  type ThcsProgressData,
} from '@/services/academicRecordService';
import { getProgressiveFeedback } from '@/services/progressiveFeedback.service';
import type { AcademicRecordFilters, ProgressiveFeedbackRecord } from '@/types/academicRecord.types';
import type { EnhancedTestResultRecord } from '@/types/results.types';

export type AcademicRecordPeriod = 'quarter' | 'year' | 'all';

export const ACADEMIC_RECORD_PERIOD_OPTIONS: ReadonlyArray<{
  readonly value: AcademicRecordPeriod;
  readonly label: string;
  readonly shortLabel: string;
}> = [
  { value: 'quarter', label: 'Last 3 Months', shortLabel: '3 months' },
  { value: 'year', label: 'Last 12 Months', shortLabel: 'Last 12 months' },
  { value: 'all', label: 'All Time', shortLabel: 'All time' },
];

export const academicRecordResultsCache = new Map<string, EnhancedTestResultRecord[]>();
export const academicRecordFeedbackCache = new Map<string, ProgressiveFeedbackRecord | null>();
export const academicRecordThcsCache = new Map<string, ThcsProgressData | null>();

export function getAcademicRecordResultsCacheKey(studentId: string, dateRange: string): string {
  return `${studentId}:${dateRange}`;
}

export async function fetchAcademicRecordResults(
  studentId: string,
  dateRange: string,
): Promise<EnhancedTestResultRecord[]> {
  const appliedFilters: AcademicRecordFilters = {};

  if (dateRange !== 'all') {
    const now = Date.now();
    const ranges: Record<string, number> = {
      week: 7 * 24 * 60 * 60 * 1000,
      month: 30 * 24 * 60 * 60 * 1000,
      quarter: 90 * 24 * 60 * 60 * 1000,
      year: 365 * 24 * 60 * 60 * 1000,
    };

    if (ranges[dateRange]) {
      appliedFilters.dateFrom = now - ranges[dateRange];
      appliedFilters.dateTo = now;
    }
  }

  return getFilteredResults(studentId, appliedFilters);
}

export async function preloadAcademicRecordPageData(studentId: string): Promise<void> {
  if (!studentId) return;

  const resultsKey = getAcademicRecordResultsCacheKey(studentId, 'all');
  const tasks: Promise<unknown>[] = [];

  if (!academicRecordResultsCache.has(resultsKey)) {
    tasks.push(
      fetchAcademicRecordResults(studentId, 'all').then((results) => {
        academicRecordResultsCache.set(resultsKey, results);
      }),
    );
  }

  if (!academicRecordThcsCache.has(studentId)) {
    tasks.push(
      getThcsProgress(studentId).then((progress) => {
        academicRecordThcsCache.set(studentId, progress);
      }),
    );
  }

  if (!academicRecordFeedbackCache.has(studentId)) {
    tasks.push(
      getProgressiveFeedback(studentId).then((feedback) => {
        academicRecordFeedbackCache.set(studentId, feedback);
      }),
    );
  }

  await Promise.allSettled(tasks);
}

export function clearAcademicRecordCachesForStudent(studentId: string): void {
  if (!studentId) return;
  const prefix = `${studentId}:`;
  for (const key of Array.from(academicRecordResultsCache.keys())) {
    if (key.startsWith(prefix)) {
      academicRecordResultsCache.delete(key);
    }
  }
  academicRecordFeedbackCache.delete(studentId);
  academicRecordThcsCache.delete(studentId);
}

export function resetAcademicRecordCachesForTests(): void {
  academicRecordResultsCache.clear();
  academicRecordFeedbackCache.clear();
  academicRecordThcsCache.clear();
}
