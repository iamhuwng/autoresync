import { useCallback, useEffect, useRef, useState } from 'react';
import { getTeacherBookHomeworkProgress } from '../../../services/homeworkSubmissionService';
import { isBookHomeworkCompatibilityProjection } from '../../../services/book-homework/bookHomeworkCompatibilityProjection.service';
import { isBookHomeworkAssignment } from '../../../services/book-homework/bookHomeworkManifest.service';
import type { BookHomeworkProgressProjection } from '../../../services/book-homework/bookHomeworkProgress.types';
import {
    isBookActivityEvaluationPresentationEnabled,
    type BookActivityEvaluationLocator,
} from '../../../services/book-activity/activityEvaluation.browser';
import type { HomeworkAssignment } from '../../../types/homework.types';

export function useBookHomeworkProgress(
    homeworkId: string | undefined,
    homework: HomeworkAssignment | null,
    error: string | null,
) {
    const [bookProgressRows, setBookProgressRows] = useState<
        readonly { studentId: string; completion: BookHomeworkProgressProjection | null }[] | null
    >(null);
    const [bookProgressLoading, setBookProgressLoading] = useState(false);
    const [bookProgressError, setBookProgressError] = useState<string | null>(null);
    const [bookProgressAttempted, setBookProgressAttempted] = useState(false);
    const [settledRequestKey, setSettledRequestKey] = useState<string | null>(null);
    const [bookProgressRetry, setBookProgressRetry] = useState(0);
    const [selectedBookEvaluation, setSelectedBookEvaluation] = useState<{
        locator: BookActivityEvaluationLocator;
        studentName: string;
        activityLabel: string;
    } | null>(null);
    const [selectedBookIntegrity, setSelectedBookIntegrity] = useState<{
        locator: { bookId: string; terminalId: string };
        studentName: string;
        activityLabel: string;
    } | null>(null);
    const bookProgressRequestRef = useRef<{
        key: string;
        promise: Promise<readonly { studentId: string; completion: BookHomeworkProgressProjection | null }[] | null>;
    } | null>(null);

    const homeworkCandidate: unknown = homework;
    const isBookCompatibilityHomework = isBookHomeworkCompatibilityProjection(homeworkCandidate);
    const isExistingBookHomework = Boolean(
        homework
        && isBookHomeworkAssignment(
            homework as unknown as Parameters<typeof isBookHomeworkAssignment>[0],
        ),
    );
    const isBookHomework = isBookCompatibilityHomework || isExistingBookHomework;
    const bookEvaluationPresentationEnabled = isBookActivityEvaluationPresentationEnabled();
    const requestId = homeworkId?.trim() || null;
    const shouldCheckBookProgress = Boolean(
        requestId && (isBookHomework || error === 'Homework not found'),
    );
    const activeRequestKey = shouldCheckBookProgress ? `${requestId}:${bookProgressRetry}` : null;
    const pendingBookCheck = Boolean(activeRequestKey && settledRequestKey !== activeRequestKey);

    useEffect(() => {
        if (!shouldCheckBookProgress || !activeRequestKey) {
            bookProgressRequestRef.current = null;
            setBookProgressRows(null);
            setBookProgressError(null);
            setBookProgressLoading(false);
            setBookProgressAttempted(false);
            setSettledRequestKey(null);
            return;
        }

        let cancelled = false;
        setBookProgressAttempted(true);
        setBookProgressLoading(true);
        setBookProgressError(null);

        const requestKey = homeworkId!;
        const cachedRequest = bookProgressRequestRef.current?.key === requestKey
            ? bookProgressRequestRef.current.promise
            : null;
        const progressRequest = cachedRequest ?? getTeacherBookHomeworkProgress(homeworkId!);
        if (!cachedRequest) {
            bookProgressRequestRef.current = { key: requestKey, promise: progressRequest };
        }

        progressRequest
            .then((projectionRows) => {
                if (!cancelled) {
                    setBookProgressRows(projectionRows);
                    if (!projectionRows) {
                        if (bookProgressRequestRef.current?.key === requestKey
                            && bookProgressRequestRef.current.promise === progressRequest) {
                            bookProgressRequestRef.current = null;
                        }
                        setBookProgressError('Book progress is not available for this assignment.');
                    }
                }
            })
            .catch((progressError: unknown) => {
                if (!cancelled) {
                    bookProgressRequestRef.current = null;
                    setBookProgressRows(null);
                    setBookProgressError(
                        progressError instanceof Error
                            ? progressError.message
                            : 'Book progress could not be loaded.',
                    );
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setSettledRequestKey(activeRequestKey);
                    setBookProgressLoading(false);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [activeRequestKey, homeworkId, shouldCheckBookProgress]);

    const retryBookProgress = useCallback(() => {
        bookProgressRequestRef.current = null;
        setBookProgressRetry((value) => value + 1);
    }, []);

    const bookHomeworkCandidate = homework as unknown as {
        assignmentKind?: string;
        bookManifest?: unknown;
    } | null;
    const bookManifest = bookHomeworkCandidate && isBookHomeworkAssignment(bookHomeworkCandidate)
        ? bookHomeworkCandidate.bookManifest
        : null;
    const bookResultBookId = bookManifest?.book?.bookId
        ?? (isBookCompatibilityHomework ? homework?.materialId : null);

    const effectiveLoading = bookProgressLoading || pendingBookCheck;

    return {
        isBookProgressSurface: isBookHomework || (shouldCheckBookProgress && (effectiveLoading || bookProgressAttempted)),
        bookProgressRows: pendingBookCheck ? null : bookProgressRows,
        bookProgressLoading: effectiveLoading,
        bookProgressError: pendingBookCheck ? null : bookProgressError,
        bookProgressAttempted: bookProgressAttempted || pendingBookCheck,
        bookManifest,
        bookResultBookId,
        bookEvaluationPresentationEnabled,
        selectedBookEvaluation,
        setSelectedBookEvaluation,
        selectedBookIntegrity,
        setSelectedBookIntegrity,
        retryBookProgress,
    };
}
