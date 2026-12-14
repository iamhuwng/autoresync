import type { TestResultRecord } from '../../services/testResults.service';
import type { ResultFilters as FilterType } from '../../types/results.types';
import { type AcademicProgramKey, type WorkSourceFilter, skillOf, type StudentHistoryRowSignal } from './studentHistoryAnalytics';

export type HistoryTab = 'overview' | 'progression';

interface RestoredHistoryContext {
    program?: AcademicProgramKey;
    workSource?: WorkSourceFilter;
    tab?: string;
    filters?: Record<string, string>;
}

export const DEFAULT_HISTORY_FILTERS: FilterType = { scoreMin: 0, scoreMax: 100 };

export function parseRestoredHistoryContext(state: unknown): {
    program?: AcademicProgramKey;
    workSource?: WorkSourceFilter;
    tab: HistoryTab;
    filters: FilterType;
    needsGradingOnly: boolean;
} {
    const restored = (state as { restoredHistoryContext?: RestoredHistoryContext } | null)?.restoredHistoryContext;
    const tab: HistoryTab = restored?.tab === 'progression' ? 'progression' : 'overview';
    const raw = restored?.filters ?? {};
    const parseNum = (value?: string): number | undefined => {
        if (!value) return undefined;
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
    };
    const filters: FilterType = {
        scoreMin: parseNum(raw.scoreMin) ?? 0,
        scoreMax: parseNum(raw.scoreMax) ?? 100,
        ...(raw.testType ? { testType: raw.testType } : {}),
        ...(raw.skill ? { skill: raw.skill } : {}),
        ...(parseNum(raw.dateFrom) !== undefined ? { dateFrom: parseNum(raw.dateFrom) } : {}),
        ...(parseNum(raw.dateTo) !== undefined ? { dateTo: parseNum(raw.dateTo) } : {}),
    };
    const program = raw.program ?? restored?.program;
    const source = raw.workSource ?? restored?.workSource;
    return {
        program: program === 'ielts' || program === 'thcs' || program === 'other' ? program : undefined,
        workSource: source === 'assigned' || source === 'solo' || source === 'all' ? source : undefined,
        tab, filters, needsGradingOnly: raw.needsGrading === '1' };
}

export function serializeHistoryFilters(
    filters: FilterType,
    needsGradingOnly: boolean,
    program?: AcademicProgramKey,
    workSource?: WorkSourceFilter,
): Record<string, string> | undefined {
    const serialized: Record<string, string> = {};
    if (program) serialized.program = program;
    if (workSource) serialized.workSource = workSource;
    if (filters.testType) serialized.testType = filters.testType;
    if (filters.skill) serialized.skill = filters.skill;
    if (filters.dateFrom !== undefined) serialized.dateFrom = String(filters.dateFrom);
    if (filters.dateTo !== undefined) serialized.dateTo = String(filters.dateTo);
    if (filters.scoreMin !== undefined && filters.scoreMin !== 0) serialized.scoreMin = String(filters.scoreMin);
    if (filters.scoreMax !== undefined && filters.scoreMax !== 100) serialized.scoreMax = String(filters.scoreMax);
    if (needsGradingOnly) serialized.needsGrading = '1';
    return Object.keys(serialized).length > 0 ? serialized : undefined;
}

export function matchesHistoryFilters(result: TestResultRecord, filters: FilterType): boolean {
    if (filters.testType && result.testType !== filters.testType) return false;
    if (filters.skill) {
        const matchesExact = result.testSkill === filters.skill;
        const matchesNormalized = skillOf(result) === skillOf({ testSkill: filters.skill, testType: '' });
        if (!matchesExact && !matchesNormalized) return false;
    }
    if (filters.dateFrom && result.submittedAt < filters.dateFrom) return false;
    if (filters.dateTo && result.submittedAt > filters.dateTo) return false;
    if (filters.scoreMin !== undefined && result.percentage < filters.scoreMin) return false;
    if (filters.scoreMax !== undefined && result.percentage > filters.scoreMax) return false;
    return true;
}

export function needsGrading(signal?: StudentHistoryRowSignal): boolean {
    return signal?.reviewStatus === 'needs-grading';
}
