/**
 * Pure presentation, formatting, filtering, and TeacherOriginState helpers
 * for the Teacher Grading Queue (`/teacher/grading` & `/teacher/grading/writing`).
 */

import type { WritingSubmission, WritingTestFormat } from '../../types/ielts-writing.types';
import type { GradingTestCardData } from '../../components/thcs-grading/GradingTestCard';
import type { TeacherOriginState } from '../../components/teacher-ui';

export type GradingTab = 'writing' | 'thcs';
export type WritingQueueScope = 'pending' | 'graded';
export type WritingSourceKey = 'homework' | 'live-session' | 'solo-practice';
export type WritingQueueStatusKey = 'pending' | 'draft' | 'conflict';
export type WritingSignalKey = 'paste' | 'late' | 'imported';
export type WritingSortOption = 'newest' | 'oldest';
export type ThcsReviewFilter = 'all' | 'pending';

export interface WritingFilterSelection {
    readonly sources: readonly WritingSourceKey[];
    readonly statuses: readonly WritingQueueStatusKey[];
    readonly signals: readonly WritingSignalKey[];
}

export const EMPTY_WRITING_FILTERS: WritingFilterSelection = {
    sources: [],
    statuses: [],
    signals: [],
};

export const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh';

const vnShortDateFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: VIETNAM_TIME_ZONE,
    day: '2-digit',
    month: 'short',
});

const vnTimeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: VIETNAM_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
});

const vnFullDateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: VIETNAM_TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
});

export function formatVietnamSubmittedTime(timestamp?: number): {
    readonly compact: string;
    readonly full: string;
} {
    if (!timestamp || !Number.isFinite(timestamp)) {
        return { compact: '—', full: '—' };
    }
    const date = new Date(timestamp);
    return {
        compact: `${vnShortDateFormatter.format(date)} · ${vnTimeFormatter.format(date)}`,
        full: `${vnFullDateTimeFormatter.format(date)} ICT`,
    };
}

export function formatVietnamDeadline(timestamp?: number): string | null {
    if (!timestamp || !Number.isFinite(timestamp)) {
        return null;
    }
    return `${vnFullDateTimeFormatter.format(new Date(timestamp))} ICT`;
}

export function getStudentDisplayInfo(submission: WritingSubmission): {
    readonly name: string;
    readonly isDeleted: boolean;
    readonly initials: string;
} {
    const trimmed = (submission.studentName || '').trim();
    if (!trimmed) {
        return {
            name: 'Deleted student',
            isDeleted: true,
            initials: '—',
        };
    }

    const parts = trimmed.split(/\s+/).filter(Boolean);
    const initials = parts.length >= 2
        ? `${parts[parts.length - 2][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
        : trimmed.slice(0, 2).toUpperCase();

    return {
        name: trimmed,
        isDeleted: false,
        initials: initials || 'ST',
    };
}

export function getWritingSourceLabel(type?: string): string {
    switch (type) {
        case 'homework':
            return 'Homework';
        case 'live-session':
            return 'Live session';
        case 'solo-practice':
            return 'Solo practice';
        default:
            return 'Submission';
    }
}

export function getWritingSourceSubtitle(submission: WritingSubmission): string {
    const ctx = submission.context;
    if (!ctx) return '';
    if (ctx.className) return ctx.className;
    if (ctx.courseName) return ctx.courseName;
    if (ctx.type === 'live-session' && ctx.sessionCode) {
        return `Session #${ctx.sessionCode}`;
    }
    if (ctx.externalImport) {
        return 'Imported script';
    }
    if (ctx.type === 'solo-practice') {
        return 'Direct request';
    }
    if (typeof ctx.attemptNumber === 'number' && ctx.attemptNumber > 1) {
        return `Attempt ${ctx.attemptNumber}`;
    }
    return '';
}

export function getWritingFormatLabel(format?: WritingTestFormat): string {
    switch (format) {
        case 'full-test':
            return 'Full Test';
        case 'task1-only':
            return 'Task 1';
        case 'task2-only':
            return 'Task 2';
        default:
            return 'Writing';
    }
}

export interface WritingQueueStatusMeta {
    readonly key: WritingQueueStatusKey | 'graded';
    readonly label: string;
    /** Preserved analytics slug for `trackAction('openSubmission', { queueState })` */
    readonly analyticsState: 'pending-review' | 'draft-in-progress' | 'lock conflict' | 'graded';
    readonly cta: string;
    readonly tone: 'warning' | 'success' | 'danger';
}

export function getWritingQueueStatus(
    submission: WritingSubmission,
    currentTeacherId?: string
): WritingQueueStatusMeta {
    if (submission.markingStatus === 'graded') {
        if (submission.gradingDraftMeta?.ownerTeacherId) {
            if (currentTeacherId && submission.gradingDraftMeta.ownerTeacherId === currentTeacherId) {
                return {
                    key: 'draft',
                    label: 'Regrade draft',
                    analyticsState: 'draft-in-progress',
                    cta: 'Resume draft',
                    tone: 'success',
                };
            }
            return {
                key: 'conflict',
                label: 'Lock conflict',
                analyticsState: 'lock conflict',
                cta: 'View conflict',
                tone: 'danger',
            };
        }
        return {
            key: 'graded',
            label: 'Published',
            analyticsState: 'graded',
            cta: 'View / Reopen',
            tone: 'success',
        };
    }

    if (submission.gradingDraftMeta?.ownerTeacherId) {
        if (currentTeacherId && submission.gradingDraftMeta.ownerTeacherId === currentTeacherId) {
            return {
                key: 'draft',
                label: 'Draft saved',
                analyticsState: 'draft-in-progress',
                cta: 'Resume draft',
                tone: 'success',
            };
        }

        return {
            key: 'conflict',
            label: 'Lock conflict',
            analyticsState: 'lock conflict',
            cta: 'View conflict',
            tone: 'danger',
        };
    }

    return {
        key: 'pending',
        label: 'Pending',
        analyticsState: 'pending-review',
        cta: 'Grade',
        tone: 'warning',
    };
}

export function getPublishedOverallBand(submission: WritingSubmission): number | null {
    const publishedBand = submission.publishedGrading?.overallBand;
    if (typeof publishedBand === 'number' && Number.isFinite(publishedBand)) {
        return publishedBand;
    }
    const legacyBand = submission.grading?.overallBand;
    if (submission.markingStatus === 'graded' && typeof legacyBand === 'number' && Number.isFinite(legacyBand)) {
        return legacyBand;
    }
    return null;
}

export function getTotalWordCount(submission: WritingSubmission): number {
    return (submission.tasks || []).reduce((sum, task) => sum + (task.wordCount || 0), 0);
}

export function extractPlainTextExcerpt(raw?: string, maxLength = 260): string {
    if (!raw) return '';
    const cleaned = raw
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (cleaned.length <= maxLength) return cleaned;
    return `${cleaned.slice(0, maxLength).trimEnd()}…`;
}

export function countActiveWritingFilters(filters: WritingFilterSelection): number {
    return filters.sources.length + filters.statuses.length + filters.signals.length;
}

export function filterAndSortWritingSubmissions(
    submissions: readonly WritingSubmission[],
    options: {
        readonly search: string;
        readonly filters: WritingFilterSelection;
        readonly sort: WritingSortOption;
        readonly currentTeacherId?: string;
    }
): WritingSubmission[] {
    const query = options.search.trim().toLowerCase();
    const sourceSet = new Set(options.filters.sources);
    const statusSet = new Set(options.filters.statuses);
    const signalSet = new Set(options.filters.signals);

    const filtered = submissions.filter((submission) => {
        if (query) {
            const studentName = submission.studentName || 'Deleted student';
            const haystack = [
                studentName,
                submission.testMeta?.testTitle || '',
                submission.context?.className || '',
                submission.context?.courseName || '',
                submission.context?.sessionCode || '',
            ]
                .join(' ')
                .toLowerCase();
            if (!haystack.includes(query)) {
                return false;
            }
        }

        if (sourceSet.size > 0) {
            const type = submission.context?.type as WritingSourceKey | undefined;
            if (!type || !sourceSet.has(type)) {
                return false;
            }
        }

        if (statusSet.size > 0) {
            const statusKey = getWritingQueueStatus(submission, options.currentTeacherId).key;
            if (statusKey === 'graded' || !statusSet.has(statusKey)) {
                return false;
            }
        }

        if (signalSet.size > 0) {
            if (signalSet.has('paste') && (submission.pasteAttemptCount || 0) <= 0) {
                return false;
            }
            if (signalSet.has('late') && !submission.context?.isLate) {
                return false;
            }
            if (signalSet.has('imported') && !submission.context?.externalImport) {
                return false;
            }
        }

        return true;
    });

    filtered.sort((a, b) =>
        options.sort === 'newest'
            ? (b.submittedAt || 0) - (a.submittedAt || 0)
            : (a.submittedAt || 0) - (b.submittedAt || 0)
    );

    return filtered;
}

export function filterThcsCards(
    cards: readonly GradingTestCardData[],
    search: string,
    reviewFilter: ThcsReviewFilter
): GradingTestCardData[] {
    const query = search.trim().toLowerCase();
    return cards.filter((card) => {
        if (query && !card.testTitle.toLowerCase().includes(query) && !card.sessionCode.toLowerCase().includes(query)) {
            return false;
        }
        if (reviewFilter === 'pending' && card.pendingWritingQuestions <= 0) {
            return false;
        }
        return true;
    });
}

export interface GradingMetricsSummary {
    readonly totalNeedsGrading: number;
    readonly writingCount: number;
    readonly thcsPendingCount: number;
    readonly myDraftCount: number;
    readonly lockConflictCount: number;
    readonly attentionCount: number;
    readonly pasteAlertCount: number;
    readonly lateCount: number;
    readonly overdueThcsCount: number;
}

export function computeGradingMetrics(
    writingSubmissions: readonly WritingSubmission[],
    thcsCards: readonly GradingTestCardData[],
    currentTeacherId?: string,
    nowMs = Date.now()
): GradingMetricsSummary {
    const writingCount = writingSubmissions.length;
    const thcsPendingCount = thcsCards.reduce((sum, card) => sum + card.pendingWritingQuestions, 0);

    let myDraftCount = 0;
    let lockConflictCount = 0;
    let pasteAlertCount = 0;
    let lateCount = 0;
    let writingAttentionItems = 0;

    for (const submission of writingSubmissions) {
        const status = getWritingQueueStatus(submission, currentTeacherId).key;
        if (status === 'draft') myDraftCount += 1;
        if (status === 'conflict') lockConflictCount += 1;

        const hasPaste = (submission.pasteAttemptCount || 0) > 0;
        const isLate = Boolean(submission.context?.isLate);
        if (hasPaste) pasteAlertCount += 1;
        if (isLate) lateCount += 1;
        if (hasPaste || isLate) writingAttentionItems += 1;
    }

    const overdueThcsCount = thcsCards.filter(
        (card) => card.pendingWritingQuestions > 0 && Boolean(card.deadline) && (card.deadline as number) < nowMs
    ).length;

    return {
        totalNeedsGrading: writingCount + thcsPendingCount,
        writingCount,
        thcsPendingCount,
        myDraftCount,
        lockConflictCount,
        attentionCount: writingAttentionItems + overdueThcsCount,
        pasteAlertCount,
        lateCount,
        overdueThcsCount,
    };
}

const VALID_SOURCES = new Set<WritingSourceKey>(['homework', 'live-session', 'solo-practice']);
const VALID_STATUSES = new Set<WritingQueueStatusKey>(['pending', 'draft', 'conflict']);
const VALID_SIGNALS = new Set<WritingSignalKey>(['paste', 'late', 'imported']);

function parseEnumList<T extends string>(raw: string | undefined, valid: Set<T>): T[] {
    if (!raw) return [];
    return raw
        .split(',')
        .map((part) => part.trim())
        .filter((part): part is T => valid.has(part as T));
}

export function serializeGradingOriginFilters(options: {
    readonly writingFilters: WritingFilterSelection;
    readonly writingSort: WritingSortOption;
    readonly writingScope?: WritingQueueScope;
    readonly thcsFilter: ThcsReviewFilter;
}): Record<string, string> {
    const record: Record<string, string> = {
        sort: options.writingSort,
        thcsFilter: options.thcsFilter,
    };
    if (options.writingScope === 'graded') {
        record.scope = 'graded';
    }
    if (options.writingFilters.sources.length > 0) {
        record.sources = options.writingFilters.sources.join(',');
    }
    if (options.writingFilters.statuses.length > 0) {
        record.statuses = options.writingFilters.statuses.join(',');
    }
    if (options.writingFilters.signals.length > 0) {
        record.signals = options.writingFilters.signals.join(',');
    }
    return record;
}

export function restoreGradingStateFromOrigin(
    origin: TeacherOriginState | null,
    legacyTab?: unknown
): {
    readonly tab: GradingTab;
    readonly search: string;
    readonly writingFilters: WritingFilterSelection;
    readonly writingSort: WritingSortOption;
    readonly writingScope: WritingQueueScope;
    readonly thcsFilter: ThcsReviewFilter;
} {
    const tab: GradingTab =
        origin?.tab === 'thcs' || legacyTab === 'thcs' ? 'thcs' : 'writing';
    const filters = origin?.filters ?? {};

    return {
        tab,
        search: origin?.search ?? '',
        writingFilters: {
            sources: parseEnumList(filters.sources, VALID_SOURCES),
            statuses: parseEnumList(filters.statuses, VALID_STATUSES),
            signals: parseEnumList(filters.signals, VALID_SIGNALS),
        },
        writingSort: filters.sort === 'oldest' ? 'oldest' : 'newest',
        writingScope: filters.scope === 'graded' ? 'graded' : 'pending',
        thcsFilter: filters.thcsFilter === 'pending' ? 'pending' : 'all',
    };
}
