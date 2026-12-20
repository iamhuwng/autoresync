// @ts-nocheck
/**
 * useTestCompletionCheck Hook
 * PRD-0019 Task 6.3: Re-entry prevention for completed tests
 * 
 * Checks if student has already completed the test and redirects accordingly.
 * Prevents students from re-entering a test they've already submitted.
 */

import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { buildRoute } from '../../constants/routes';
import {
  getAttemptInfo,
  getLatestSubmission,
  getSubmissionById,
} from '../../services/homeworkSubmissionService';
import type { HomeworkSubmissionStatus } from '../../types/homework.types';
import { trackAntiCheatAction } from '../../services/antiCheatReporting';

interface UseTestCompletionCheckOptions {
  sessionCode?: string | undefined;
  testSkill?: 'Listening' | 'Reading' | 'Writing' | string;
  enabled?: boolean;
  /**
   * PRD-0036 Task 10.3: Mode for the check.
   * - 'homework': validates real submission and attempt state before entry
   */
  mode?: 'homework';
  /** Homework-only: the homework assignment ID (used for redirect) */
  homeworkId?: string;
  /** Homework-only: max allowed attempts override */
  maxAttempts?: number;
  /** Homework-only: completed attempt count override */
  currentAttempt?: number;
  /** Homework-only: current student ID, used to resolve real attempt state */
  studentId?: string;
  /** Homework-only: active submission ID for resume validation */
  submissionId?: string;
  /** Homework-only: attempts were nullified by anti-cheat enforcement */
  attemptsNullified?: boolean;
  /** Homework-only: submission status override */
  submissionStatus?: HomeworkSubmissionStatus | null;
  /** Observability surface label for anti-cheat telemetry */
  surface?: string;
}

/**
 * Hook to check if student has completed the test and redirect if needed.
 * 
 * @param options - Configuration options
 * @returns void - Redirects automatically if test is completed
 */
export const useTestCompletionCheck = ({
  enabled = true,
  mode = 'homework',
  homeworkId,
  maxAttempts,
  currentAttempt,
  studentId,
  submissionId,
  attemptsNullified,
  submissionStatus,
  surface = 'unknown',
}: UseTestCompletionCheckOptions): void => {
  const navigate = useNavigate();
  const hasCheckedRef = useRef(false);
  const hasRedirectedRef = useRef(false);

  // PRD-0036 Task 10.3: Homework attempt exhaustion / invalid re-entry check
  useEffect(() => {
    if (mode !== 'homework' || !enabled || hasCheckedRef.current || !homeworkId) {
      return;
    }

    let cancelled = false;

    const runHomeworkCheck = async () => {
      try {
        let resolvedMaxAttempts = maxAttempts;
        let resolvedCurrentAttempt = currentAttempt;
        let resolvedAttemptsNullified = attemptsNullified ?? false;
        let resolvedSubmissionStatus = submissionStatus ?? null;
        let requestedSubmissionMissing = false;

        if (
          studentId &&
          (
            resolvedMaxAttempts === undefined ||
            resolvedCurrentAttempt === undefined ||
            attemptsNullified === undefined ||
            submissionStatus === undefined
          )
        ) {
          const [attemptInfo, activeSubmission] = await Promise.all([
            getAttemptInfo(homeworkId, studentId),
            submissionId
              ? getSubmissionById(submissionId)
              : getLatestSubmission(homeworkId, studentId),
          ]);

          if (cancelled) {
            return;
          }

          resolvedMaxAttempts = attemptInfo.maxAttempts;
          resolvedCurrentAttempt = attemptInfo.usedAttempts;
          resolvedAttemptsNullified =
            attemptInfo.attemptsNullified || Boolean(activeSubmission?.attemptsNullified);
          resolvedSubmissionStatus = activeSubmission?.status ?? null;
          requestedSubmissionMissing = Boolean(submissionId) && !activeSubmission;
        }

        const hasFinishedSubmission =
          resolvedSubmissionStatus === 'submitted' || resolvedSubmissionStatus === 'graded';
        const hasInProgressSubmission = resolvedSubmissionStatus === 'in_progress';
        const hasExhaustedAttempts =
          resolvedMaxAttempts !== null &&
          resolvedMaxAttempts !== undefined &&
          resolvedCurrentAttempt !== undefined &&
          resolvedCurrentAttempt >= resolvedMaxAttempts &&
          !hasInProgressSubmission;

        if (
          requestedSubmissionMissing ||
          resolvedAttemptsNullified ||
          hasFinishedSubmission ||
          hasExhaustedAttempts
        ) {
          const blockReason = requestedSubmissionMissing
            ? 'missing_submission'
            : resolvedAttemptsNullified
              ? 'attempts_nullified'
              : hasFinishedSubmission
                ? 'already_submitted'
                : 'max_attempts_reached';

          trackAntiCheatAction(
            'blockHomeworkEntry',
            {
              context: 'homework',
              surface,
              studentId,
              homeworkId,
              submissionId,
            },
            {
              reason: blockReason,
              resolvedMaxAttempts,
              resolvedCurrentAttempt,
              resolvedAttemptsNullified,
              resolvedSubmissionStatus,
            },
          );

          if (requestedSubmissionMissing) {
            console.warn('[PRD-0036] Homework submission is missing. Redirecting to homework detail.');
          } else if (resolvedAttemptsNullified) {
            console.warn('[PRD-0036] Homework attempts were nullified. Redirecting to homework detail.');
          } else if (hasFinishedSubmission) {
            console.warn('[PRD-0036] Homework already submitted. Redirecting to homework detail.');
          } else {
            console.warn(
              `[PRD-0036] Homework max attempts reached (${resolvedCurrentAttempt}/${resolvedMaxAttempts}). Redirecting...`,
            );
          }

          hasCheckedRef.current = true;
          hasRedirectedRef.current = true;
          navigate(buildRoute('STUDENT_HOMEWORK_DETAIL', { homeworkId }), { replace: true });
        }
      } catch (error) {
        if (!cancelled) {
          console.error('[TestCompletionCheck] Error checking homework completion:', error);
        }
      }
    };

    runHomeworkCheck();

    return () => {
      cancelled = true;
    };
  }, [
    mode,
    enabled,
    homeworkId,
    maxAttempts,
    currentAttempt,
    studentId,
    submissionId,
    attemptsNullified,
    submissionStatus,
    navigate,
  ]);
};

export default useTestCompletionCheck;
