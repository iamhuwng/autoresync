/**
 * Stale-fetch guarded data loader for Teacher Grading Queue (IELTS Writing + THCS).
 * Replaces sequential N+1 RTDB reads in the THCS tab with bounded parallel batching
 * while preserving exact Firestore/RTDB read paths and sorting contracts.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { get, ref } from 'firebase/database';
import { database, firestore } from '../../services/firebase';
import { getPendingSubmissions, getRecentlyGradedSubmissions } from '../../services/writingSubmissionService';
import type { WritingSubmission } from '../../types/ielts-writing.types';
import type { GradingTestCardData } from '../../components/thcs-grading/GradingTestCard';

const THCS_LOAD_CONCURRENCY = 6;

function isPermissionDeniedError(error: unknown, errorText?: string): boolean {
    const code =
        typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code ?? '')
            : '';
    const message =
        error instanceof Error
            ? error.message
            : typeof error === 'string'
                ? error
                : '';
    const combined = `${code} ${message} ${errorText ?? ''}`.toLowerCase();
    return (
        combined.includes('permission-denied') ||
        combined.includes('permission_denied') ||
        combined.includes('permission denied') ||
        combined.includes('unauthenticated') ||
        combined.includes('missing or insufficient permissions')
    );
}

interface RawGameSessionDoc {
    readonly id: string;
    readonly testId?: string;
    readonly sessionCode?: string;
    readonly players?: Record<string, unknown>;
    readonly deadline?: number;
}

interface RawQuestionResult {
    readonly writingResult?: {
        readonly gradingTier?: string;
    };
}

interface RawStudentResult {
    readonly questionResults?: Record<string, RawQuestionResult>;
}

async function resolveThcsCard(sessionDoc: RawGameSessionDoc): Promise<GradingTestCardData | null> {
    if (!sessionDoc.testId) return null;

    const testTypeSnap = await get(ref(database, `tests/${sessionDoc.testId}/testType`));
    if (!testTypeSnap.exists() || testTypeSnap.val() !== 'THCS-THPT') {
        return null;
    }

    const sessionCode = sessionDoc.sessionCode || sessionDoc.id;
    const [titleSnap, resultsSnap] = await Promise.all([
        get(ref(database, `tests/${sessionDoc.testId}/title`)),
        get(ref(database, `game_sessions/${sessionCode}/results`)),
    ]);

    const testTitle = titleSnap.exists() ? String(titleSnap.val()) : 'Untitled Test';
    const results = (resultsSnap.exists() ? resultsSnap.val() : {}) as Record<string, RawStudentResult | null>;

    const totalStudents = sessionDoc.players ? Object.keys(sessionDoc.players).length : 0;
    let submittedStudents = 0;
    let totalWritingQuestions = 0;
    let gradedWritingQuestions = 0;
    let pendingWritingQuestions = 0;

    for (const studentId of Object.keys(results)) {
        const studentResult = results[studentId];
        if (!studentResult) continue;
        submittedStudents += 1;

        const qResults = studentResult.questionResults || {};
        for (const qr of Object.values(qResults)) {
            if (qr?.writingResult) {
                totalWritingQuestions += 1;
                const tier = qr.writingResult.gradingTier;
                if (tier === 'teacher-graded' || tier === 'auto-correct' || tier === 'ai-correct') {
                    gradedWritingQuestions += 1;
                } else {
                    pendingWritingQuestions += 1;
                }
            }
        }
    }

    if (totalWritingQuestions === 0) {
        return null;
    }

    return {
        testId: sessionDoc.testId,
        testTitle,
        sessionCode,
        totalStudents,
        submittedStudents,
        totalWritingQuestions,
        gradedWritingQuestions,
        pendingWritingQuestions,
        deadline: sessionDoc.deadline || undefined,
    };
}

async function mapWithConcurrency<T, R>(
    items: readonly T[],
    concurrency: number,
    worker: (item: T) => Promise<R>
): Promise<R[]> {
    const results = new Array<R>(items.length);
    let cursor = 0;

    const runWorker = async () => {
        while (cursor < items.length) {
            const index = cursor;
            cursor += 1;
            results[index] = await worker(items[index]);
        }
    };

    const workers = Array.from(
        { length: Math.min(concurrency, items.length) },
        () => runWorker()
    );
    await Promise.all(workers);
    return results;
}

export interface UseTeacherGradingDataResult {
    readonly writingSubmissions: WritingSubmission[];
    readonly writingLoading: boolean;
    readonly writingError: string | null;
    readonly reloadWriting: () => Promise<void>;
    readonly recentGradedSubmissions: WritingSubmission[];
    readonly recentGradedLoading: boolean;
    readonly recentGradedError: string | null;
    readonly recentGradedLoaded: boolean;
    readonly reloadRecentGraded: () => Promise<void>;
    readonly thcsCards: GradingTestCardData[];
    readonly thcsLoading: boolean;
    readonly thcsError: string | null;
    readonly reloadThcs: () => Promise<void>;
}

export function useTeacherGradingData(teacherId?: string): UseTeacherGradingDataResult {
    const [writingSubmissions, setWritingSubmissions] = useState<WritingSubmission[]>([]);
    const [writingLoading, setWritingLoading] = useState<boolean>(Boolean(teacherId));
    const [writingError, setWritingError] = useState<string | null>(null);

    const [recentGradedSubmissions, setRecentGradedSubmissions] = useState<WritingSubmission[]>([]);
    const [recentGradedLoading, setRecentGradedLoading] = useState<boolean>(false);
    const [recentGradedError, setRecentGradedError] = useState<string | null>(null);
    const [recentGradedLoaded, setRecentGradedLoaded] = useState<boolean>(false);

    const [thcsCards, setThcsCards] = useState<GradingTestCardData[]>([]);
    const [thcsLoading, setThcsLoading] = useState<boolean>(Boolean(teacherId));
    const [thcsError, setThcsError] = useState<string | null>(null);

    const mountedRef = useRef(true);
    const writingReqIdRef = useRef(0);
    const recentGradedReqIdRef = useRef(0);
    const thcsReqIdRef = useRef(0);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const reloadWriting = useCallback(async () => {
        const requestId = ++writingReqIdRef.current;

        if (!teacherId) {
            setWritingSubmissions([]);
            setWritingError(null);
            setWritingLoading(false);
            return;
        }

        setWritingLoading(true);
        setWritingError(null);

        try {
            const result = await getPendingSubmissions(teacherId);
            if (!mountedRef.current || requestId !== writingReqIdRef.current) {
                return;
            }
            if (result.success && result.data) {
                setWritingSubmissions(result.data);
                setWritingError(null);
            } else {
                const errMsg = result.error || 'Failed to load writing submissions.';
                if (isPermissionDeniedError(result, errMsg)) {
                    setWritingSubmissions([]);
                }
                setWritingError(errMsg);
            }
        } catch (err) {
            if (!mountedRef.current || requestId !== writingReqIdRef.current) {
                return;
            }
            const errMsg = err instanceof Error ? err.message : 'Failed to load writing submissions.';
            if (isPermissionDeniedError(err, errMsg)) {
                setWritingSubmissions([]);
            }
            setWritingError(errMsg);
        } finally {
            if (mountedRef.current && requestId === writingReqIdRef.current) {
                setWritingLoading(false);
            }
        }
    }, [teacherId]);

    const reloadRecentGraded = useCallback(async () => {
        const requestId = ++recentGradedReqIdRef.current;

        if (!teacherId) {
            setRecentGradedSubmissions([]);
            setRecentGradedError(null);
            setRecentGradedLoading(false);
            setRecentGradedLoaded(false);
            return;
        }

        setRecentGradedLoading(true);
        setRecentGradedError(null);

        try {
            const result = await getRecentlyGradedSubmissions(teacherId, 30);
            if (!mountedRef.current || requestId !== recentGradedReqIdRef.current) {
                return;
            }
            if (result.success && result.data) {
                setRecentGradedSubmissions(result.data);
                setRecentGradedError(null);
                setRecentGradedLoaded(true);
            } else {
                const errMsg = result.error || 'Failed to load recently graded submissions.';
                if (isPermissionDeniedError(result, errMsg)) {
                    setRecentGradedSubmissions([]);
                }
                setRecentGradedError(errMsg);
            }
        } catch (err) {
            if (!mountedRef.current || requestId !== recentGradedReqIdRef.current) {
                return;
            }
            const errMsg = err instanceof Error ? err.message : 'Failed to load recently graded submissions.';
            if (isPermissionDeniedError(err, errMsg)) {
                setRecentGradedSubmissions([]);
            }
            setRecentGradedError(errMsg);
        } finally {
            if (mountedRef.current && requestId === recentGradedReqIdRef.current) {
                setRecentGradedLoading(false);
            }
        }
    }, [teacherId]);

    const reloadThcs = useCallback(async () => {
        const requestId = ++thcsReqIdRef.current;

        if (!teacherId) {
            setThcsCards([]);
            setThcsError(null);
            setThcsLoading(false);
            return;
        }

        setThcsLoading(true);
        setThcsError(null);

        try {
            const sessionsRef = collection(firestore, 'game_sessions');
            const q = query(sessionsRef, where('teacherId', '==', teacherId));
            const snapshot = await getDocs(q);

            if (!mountedRef.current || requestId !== thcsReqIdRef.current) {
                return;
            }

            const rawSessions: RawGameSessionDoc[] = snapshot.docs.map((doc) => {
                const data = doc.data() as Omit<RawGameSessionDoc, 'id'>;
                return {
                    id: doc.id,
                    testId: data.testId,
                    sessionCode: data.sessionCode,
                    players: data.players,
                    deadline: data.deadline,
                };
            });

            const resolved = await mapWithConcurrency(
                rawSessions,
                THCS_LOAD_CONCURRENCY,
                resolveThcsCard
            );

            if (!mountedRef.current || requestId !== thcsReqIdRef.current) {
                return;
            }

            const cards = resolved.filter((card): card is GradingTestCardData => card !== null);

            // Sort by deadline (approaching first), then by pending count descending
            cards.sort((a, b) => {
                if (a.deadline && b.deadline) return a.deadline - b.deadline;
                if (a.deadline) return -1;
                if (b.deadline) return 1;
                return b.pendingWritingQuestions - a.pendingWritingQuestions;
            });

            setThcsCards(cards);
            setThcsError(null);
        } catch (err) {
            if (!mountedRef.current || requestId !== thcsReqIdRef.current) {
                return;
            }
            console.error('Error loading THCS grading data:', err);
            const errMsg = err instanceof Error ? err.message : 'Failed to load THCS grading data.';
            if (isPermissionDeniedError(err, errMsg)) {
                setThcsCards([]);
            }
            setThcsError(errMsg);
        } finally {
            if (mountedRef.current && requestId === thcsReqIdRef.current) {
                setThcsLoading(false);
            }
        }
    }, [teacherId]);

    useEffect(() => {
        setRecentGradedSubmissions([]);
        setRecentGradedLoaded(false);
        setRecentGradedError(null);
        void reloadWriting();
        void reloadThcs();
    }, [reloadWriting, reloadThcs]);

    return {
        writingSubmissions,
        writingLoading,
        writingError,
        reloadWriting,
        recentGradedSubmissions,
        recentGradedLoading,
        recentGradedError,
        recentGradedLoaded,
        reloadRecentGraded,
        thcsCards,
        thcsLoading,
        thcsError,
        reloadThcs,
    };
}
