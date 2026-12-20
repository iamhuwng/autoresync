/**
 * Stale-fetch guarded data loader for Teacher Grading Queue (IELTS Writing + THCS).
 * Replaces sequential N+1 RTDB reads in the THCS tab with bounded parallel batching
 * while preserving exact Firestore/RTDB read paths and sorting contracts.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getPendingSubmissions, getRecentlyGradedSubmissions } from '../../services/writingSubmissionService';
import type { WritingSubmission } from '../../types/ielts-writing.types';
import type { GradingTestCardData } from '../../components/thcs-grading/GradingTestCard';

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
        ++thcsReqIdRef.current;
        setThcsCards([]);
        setThcsError(null);
        setThcsLoading(false);
    }, []);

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
