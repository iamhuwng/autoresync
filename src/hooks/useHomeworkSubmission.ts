/**
 * useHomeworkSubmission Hook
 * PRD-0016: Solo Study & Homework System
 * 
 * React hook for managing homework submission state.
 * Handles attempt tracking, late detection, and auto-save.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import {
    createSubmission,
    getStudentSubmissionsForHomework,
    HomeworkSubmissionError,
    isStudentExempted,
    type StudentHomeworkListRecord,
} from '../services/homeworkSubmissionService';
import { getEffectiveHomeworkDueDate, getHomeworkById } from '../services/homeworkManager';
import type { HomeworkSubmission, HomeworkAssignment } from '../types/homework.types';
import type { ClassSummary } from '../types/class.types';
import { isBookHomeworkCompatibilityProjection } from '../services/book-homework/bookHomeworkCompatibilityProjection.service';
import type { StudentBookHomeworkSummaryRecord } from '../services/book-homework/studentBookHomeworkSummary.types';

// ============================================================================
// TYPES
// ============================================================================

export interface UseHomeworkSubmissionOptions {
    homeworkId: string;
    studentId: string;
    studentName?: string;
    /** Auto-refresh interval in seconds (0 to disable) */
    refreshInterval?: number;
}

export interface UseHomeworkSubmissionReturn {
    // Data
    homework: HomeworkAssignment | null;
    currentSubmission: HomeworkSubmission | null;
    allSubmissions: HomeworkSubmission[];
    latestSubmission: HomeworkSubmission | null;
    bestSubmission: HomeworkSubmission | null;

    // Attempt info
    maxAttempts: number | null;
    attemptsUsed: number;
    attemptsRemaining: number | null;
    attemptsNullified: boolean;

    // Status flags
    isLoading: boolean;
    error: string | null;
    effectiveDueDate: number;
    isExempted: boolean;
    canViewFeedback: boolean;
    isOverdue: boolean;
    isAvailable: boolean;
    canStartAttempt: boolean;
    hasInProgressAttempt: boolean;

    // Actions
    startAttempt: () => Promise<HomeworkSubmission>;
    refreshData: () => Promise<void>;
}

// ============================================================================
// HOOK IMPLEMENTATION
// ============================================================================

export function useHomeworkSubmission({
    homeworkId,
    studentId,
    studentName,
    refreshInterval = 0
}: UseHomeworkSubmissionOptions): UseHomeworkSubmissionReturn {
    // State
    const [homework, setHomework] = useState<HomeworkAssignment | null>(null);
    const [allSubmissions, setAllSubmissions] = useState<HomeworkSubmission[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    // Refs for cleanup
    const isMounted = useRef(true);
    const refreshTimerRef = useRef<NodeJS.Timeout | null>(null);

    // ========================================================================
    // DERIVED STATE
    // ========================================================================

    const currentSubmission = allSubmissions.find(s => s.status === 'in_progress') || null;
    const latestSubmission = allSubmissions.length > 0 ? allSubmissions[0] : null;

    const completedSubmissions = allSubmissions.filter(
        s => s.status === 'submitted' || s.status === 'graded'
    );
    const scoredSubmissions = completedSubmissions.filter(
        submission =>
            typeof submission.percentage === 'number'
            || typeof submission.bandScore === 'number'
    );
    const bestSubmission = scoredSubmissions.reduce<HomeworkSubmission | null>(
        (best, current) => {
            if (!best) return current;

            const currentValue = typeof current.percentage === 'number'
                ? current.percentage
                : current.bandScore ?? Number.NEGATIVE_INFINITY;
            const bestValue = typeof best.percentage === 'number'
                ? best.percentage
                : best.bandScore ?? Number.NEGATIVE_INFINITY;

            return currentValue > bestValue ? current : best;
        },
        null
    );

    const maxAttempts = homework?.config.maxAttempts ?? null;
    const attemptsUsed = completedSubmissions.length;
    const attemptsNullified = allSubmissions.some(
        (submission) => submission.attemptsNullified === true,
    );
    // Assessment Integrity v2: historical attemptsNullified is audit-only and never locks out retakes.
    const attemptsRemaining = maxAttempts !== null
        ? Math.max(0, maxAttempts - attemptsUsed)
        : null;

    const now = Date.now();
    const effectiveDueDate = homework ? getEffectiveHomeworkDueDate(homework, studentId) : 0;
    const isExempted = homework ? isStudentExempted(homework, studentId) : false;
    const isOverdue = homework ? now > effectiveDueDate : false;
    const isAvailable = homework
        ? (!homework.scheduling.availableFrom || now >= homework.scheduling.availableFrom)
        : false;

    let canViewFeedback = false;
    if (homework && completedSubmissions.length > 0) {
        switch (homework.config.feedbackTiming) {
            case 'immediate':
            case 'after_completion':
                canViewFeedback = true;
                break;
            case 'after_deadline':
                canViewFeedback = now > effectiveDueDate;
                break;
            case 'never':
                canViewFeedback = false;
                break;
        }
    }

    const hasInProgressAttempt = currentSubmission !== null;
    const isBookHomework = isBookHomeworkCompatibilityProjection(homework);

    const canStartAttempt =
        homework !== null &&
        !isBookHomework &&
        !isExempted &&
        homework.status !== 'closed' &&
        isAvailable &&
        !hasInProgressAttempt &&
        !attemptsNullified &&
        (attemptsRemaining === null || attemptsRemaining > 0) &&
        (!isOverdue || homework.config.lateSubmissionAllowed);

    // ========================================================================
    // DATA LOADING
    // ========================================================================

    const loadData = useCallback(async () => {
        if (!isMounted.current) return;

        try {
            setIsLoading(true);
            setError(null);

            const homeworkData = await getHomeworkById(homeworkId);

            if (!isMounted.current) return;

            if (!homeworkData) {
                // Preserve the ordinary missing-record submission read performed
                // by the legacy parallel loader. Only a validated Book shell
                // suppresses the legacy submission boundary.
                await getStudentSubmissionsForHomework(homeworkId, studentId);
                if (!isMounted.current) return;
                setError('Homework not found');
                setHomework(null);
                setAllSubmissions([]);
                return;
            }

            const submissionsData = isBookHomeworkCompatibilityProjection(homeworkData)
                ? []
                : await getStudentSubmissionsForHomework(homeworkId, studentId);

            if (!isMounted.current) return;

            setHomework(homeworkData);
            // Sort by attemptNumber descending (most recent first)
            setAllSubmissions(
                submissionsData.sort((a, b) => b.attemptNumber - a.attemptNumber)
            );
        } catch (err) {
            if (!isMounted.current) return;
            console.error('Error loading homework submission data:', err);
            setError(err instanceof Error ? err.message : 'Failed to load homework');
        } finally {
            if (isMounted.current) {
                setIsLoading(false);
            }
        }
    }, [homeworkId, studentId]);

    // ========================================================================
    // ACTIONS
    // ========================================================================

    const startAttempt = useCallback(async (): Promise<HomeworkSubmission> => {
        if (!canStartAttempt) {
            throw new HomeworkSubmissionError(
                'Cannot start a new attempt at this time',
                'UNKNOWN'
            );
        }

        try {
            // Safe retry reconciliation (HW-4): check for an existing active in_progress submission
            // before creating a new attempt so retries after uncertain network errors never duplicate.
            try {
                const existing = await getStudentSubmissionsForHomework(homeworkId, studentId);
                const activeInProgress = existing.find((s) => s.status === 'in_progress');
                if (activeInProgress) {
                    await loadData();
                    return activeInProgress;
                }
            } catch {
                // Proceed to createSubmission if pre-check read fails
            }

            const submission = await createSubmission(homeworkId, studentId, studentName);

            // Refresh data after starting
            await loadData();

            return submission;
        } catch (err) {
            if (err instanceof HomeworkSubmissionError) {
                throw err;
            }
            throw new HomeworkSubmissionError(
                err instanceof Error ? err.message : 'Failed to start attempt',
                'UNKNOWN'
            );
        }
    }, [canStartAttempt, homeworkId, studentId, studentName, loadData]);

    const refreshData = useCallback(async () => {
        await loadData();
    }, [loadData]);

    // ========================================================================
    // EFFECTS
    // ========================================================================

    // Initial load
    useEffect(() => {
        isMounted.current = true;
        loadData();

        return () => {
            isMounted.current = false;
        };
    }, [loadData]);

    // Auto-refresh
    useEffect(() => {
        if (refreshInterval > 0) {
            refreshTimerRef.current = setInterval(() => {
                loadData();
            }, refreshInterval * 1000);
        }

        return () => {
            if (refreshTimerRef.current) {
                clearInterval(refreshTimerRef.current);
                refreshTimerRef.current = null;
            }
        };
    }, [refreshInterval, loadData]);

    // ========================================================================
    // RETURN
    // ========================================================================

    return {
        // Data
        homework,
        currentSubmission,
        allSubmissions,
        latestSubmission,
        bestSubmission,

        // Attempt info
        maxAttempts,
        attemptsUsed,
        attemptsRemaining,
        attemptsNullified,

        // Status flags
        isLoading,
        error,
        effectiveDueDate,
        isExempted,
        canViewFeedback,
        isOverdue,
        isAvailable,
        canStartAttempt,
        hasInProgressAttempt,

        // Actions
        startAttempt,
        refreshData
    };
}

// ============================================================================
// STUDENT HOMEWORK LIST HOOK
// ============================================================================

export interface StudentHomeworkItem {
    homework: HomeworkAssignment;
    latestSubmission: HomeworkSubmission | null;
    allSubmissions?: HomeworkSubmission[];
    bestSubmission: HomeworkSubmission | null;
    attemptsUsed: number;
    attemptsRemaining: number | null;
    attemptsNullified?: boolean;
    effectiveDueDate?: number;
    isExempted?: boolean;
    isOverdue: boolean;
    canSubmit: boolean;
    canViewFeedback: boolean;
    status: 'not_started' | 'in_progress' | 'submitted' | 'graded' | 'overdue';
    bookProgressSummary?: StudentBookHomeworkSummaryRecord | null;
}

export function deriveStudentHomeworkItemStatus(
    record: Pick<StudentHomeworkListRecord, 'homework' | 'submission' | 'isOverdue' | 'bookProgressSummary'>,
): StudentHomeworkItem['status'] {
    const { homework, submission, isOverdue, bookProgressSummary } = record;
    let status: StudentHomeworkItem['status'] = 'not_started';

    if (isBookHomeworkCompatibilityProjection(homework) || bookProgressSummary != null) {
        if (bookProgressSummary) {
            if (bookProgressSummary.isComplete || bookProgressSummary.status === 'completed') {
                status = (
                    bookProgressSummary.scoredCount > 0
                    && bookProgressSummary.scoredCount === bookProgressSummary.submittedCount
                    && bookProgressSummary.pendingReviewCount === 0
                )
                    ? 'graded'
                    : 'submitted';
            } else if (bookProgressSummary.status === 'in_progress' || bookProgressSummary.submittedCount > 0) {
                status = 'in_progress';
            } else {
                status = 'not_started';
            }
        }
    } else if (submission) {
        if (submission.status === 'in_progress') {
            status = 'in_progress';
        } else if (submission.status === 'graded') {
            status = 'graded';
        } else if (submission.status === 'submitted') {
            status = 'submitted';
        }
    }

    if (isOverdue && status !== 'submitted' && status !== 'graded') {
        status = 'overdue';
    }

    return status;
}

export function transformStudentHomeworkListRecords(
    items: readonly StudentHomeworkListRecord[],
): Pick<
    UseStudentHomeworkListReturn,
    'homeworkItems' | 'notStarted' | 'inProgress' | 'completed' | 'overdue'
> {
    const homeworkItems: StudentHomeworkItem[] = items.map((item) => {
        const {
            homework,
            submission,
            submissions,
            attemptsUsed,
            attemptsRemaining,
            attemptsNullified,
            effectiveDueDate,
            isExempted,
            isOverdue,
            canSubmit,
            canViewFeedback,
        } = item;
        const status = deriveStudentHomeworkItemStatus(item);
        const orderedSubmissions = Array.isArray(submissions)
            ? submissions
            : (submission ? [submission] : []);

        return {
            homework,
            latestSubmission: submission,
            allSubmissions: orderedSubmissions,
            bestSubmission: submission?.status === 'submitted' || submission?.status === 'graded'
                ? submission
                : null,
            attemptsUsed,
            attemptsRemaining,
            attemptsNullified: attemptsNullified ?? false,
            effectiveDueDate: effectiveDueDate ?? homework.scheduling.dueDate,
            isExempted: isExempted ?? false,
            isOverdue,
            canSubmit,
            canViewFeedback,
            status,
            bookProgressSummary: item.bookProgressSummary ?? null,
        };
    });

    return {
        homeworkItems,
        notStarted: homeworkItems.filter((item) => item.status === 'not_started'),
        inProgress: homeworkItems.filter((item) => item.status === 'in_progress'),
        completed: homeworkItems.filter((item) => item.status === 'submitted' || item.status === 'graded'),
        overdue: homeworkItems.filter((item) => item.status === 'overdue'),
    };
}

export interface UseStudentHomeworkListReturn {
    homeworkItems: StudentHomeworkItem[];
    isLoading: boolean;
    error: string | null;
    refreshData: () => Promise<void>;

    // Categorized lists
    notStarted: StudentHomeworkItem[];
    inProgress: StudentHomeworkItem[];
    completed: StudentHomeworkItem[];
    overdue: StudentHomeworkItem[];
}

export interface UseStudentHomeworkListOptions {
    enabled?: boolean;
    /** Canonical shell-owned membership input. Omit for callers outside the shell provider. */
    studentClasses?: readonly Pick<ClassSummary, 'id'>[];
}

export function useStudentHomeworkList(
    studentId: string,
    options: UseStudentHomeworkListOptions = {}
): UseStudentHomeworkListReturn {
    const [homeworkItems, setHomeworkItems] = useState<StudentHomeworkItem[]>([]);
    const enabled = options.enabled ?? true;
    const [isLoading, setIsLoading] = useState(Boolean(studentId) && enabled);
    const [error, setError] = useState<string | null>(null);
    const isMounted = useRef(true);
    const lastSuccessfulStudentIdRef = useRef<string | null>(null);
    const requestGenerationRef = useRef(0);

    const loadData = useCallback(async () => {
        const requestGeneration = ++requestGenerationRef.current;
        if (!enabled || !studentId) {
            if (isMounted.current) {
                setHomeworkItems([]);
                setError(null);
                setIsLoading(false);
            }
            return;
        }

        try {
            setIsLoading(lastSuccessfulStudentIdRef.current !== studentId);
            setError(null);

            const { getBookCompatibleStudentHomeworkList } = await import(
                '../services/book-homework/bookHomeworkStudentList.service'
            );
            const items = await getBookCompatibleStudentHomeworkList(studentId, {
                studentClasses: options.studentClasses,
            });

            if (!isMounted.current || requestGeneration !== requestGenerationRef.current) return;

            const { homeworkItems: transformedItems } = transformStudentHomeworkListRecords(items);

            setHomeworkItems(transformedItems);
            lastSuccessfulStudentIdRef.current = studentId;
        } catch (err) {
            if (!isMounted.current || requestGeneration !== requestGenerationRef.current) return;
            console.error('Error loading student homework list:', err);
            const message = err instanceof Error ? err.message : 'Failed to load homework';
            const code = typeof err === 'object' && err !== null && 'code' in err
                ? String((err as { code?: unknown }).code ?? '')
                : '';
            if (/permission[_-]?denied/i.test(`${code} ${message}`)) {
                // Fail closed on access revocation so stale canViewFeedback flags never linger
                setHomeworkItems([]);
                lastSuccessfulStudentIdRef.current = null;
            }
            setError(message);
        } finally {
            if (isMounted.current && requestGeneration === requestGenerationRef.current) {
                setIsLoading(false);
            }
        }
    }, [enabled, options.studentClasses, studentId]);

    useEffect(() => {
        isMounted.current = true;
        if (enabled && studentId) {
            void loadData();
        } else {
            lastSuccessfulStudentIdRef.current = null;
            setHomeworkItems([]);
            setError(null);
            setIsLoading(false);
        }

        return () => {
            isMounted.current = false;
        };
    }, [enabled, loadData, studentId]);

    // Categorized lists
    const notStarted = homeworkItems.filter(i => i.status === 'not_started');
    const inProgress = homeworkItems.filter(i => i.status === 'in_progress');
    const completed = homeworkItems.filter(i => i.status === 'submitted' || i.status === 'graded');
    const overdue = homeworkItems.filter(i => i.status === 'overdue');

    return {
        homeworkItems,
        isLoading,
        error,
        refreshData: loadData,
        notStarted,
        inProgress,
        completed,
        overdue
    };
}
