import { useEffect, useRef, useState } from 'react';
import { storage } from '../../../../core/platform/storage';
import type {
  ReadingV2DerivedProjection,
  ReadingV2ProjectedInteraction,
} from '../../../../services/reading-v2/readingV2Projection.service';
import type {
  ReadingV2AnswerValue,
  ReadingV2RuntimeLifecycle,
  ReadingV2RuntimeSubmitHandler,
  ReadingV2RuntimeTimer,
} from '../readingV2Runtime.types';
import {
  buildReadingV2SubmitPayload,
  formatInsperaClock,
  formatInsperaHeaderTimer,
  logRuntimeDiagnostic,
} from '../readingV2RuntimeHelpers';

interface UseReadingV2TimerAndSubmitOptions {
  readonly runtimeProjection?: ReadingV2DerivedProjection;
  readonly allInteractions: readonly ReadingV2ProjectedInteraction[];
  readonly answers: Readonly<Record<string, ReadingV2AnswerValue>>;
  readonly onSubmit?: ReadingV2RuntimeSubmitHandler;
  readonly persistenceKey?: string;
  readonly lifecycle?: ReadingV2RuntimeLifecycle;
  readonly timer?: ReadingV2RuntimeTimer;
  readonly persistedTimerStartedAt: number | null;
  readonly setShowReviewSummary: (open: boolean) => void;
}

export function useReadingV2TimerAndSubmit({
  runtimeProjection,
  allInteractions,
  answers,
  onSubmit,
  persistenceKey,
  lifecycle,
  timer,
  persistedTimerStartedAt,
  setShowReviewSummary,
}: UseReadingV2TimerAndSubmitOptions) {
  const [submitPhase, setSubmitPhase] = useState<'idle' | 'pending' | 'failure' | 'success'>('idle');
  const [timeRemaining, setTimeRemaining] = useState<number | null>(null);
  const [autoSubmitReason, setAutoSubmitReason] = useState<'timer' | 'force-submit' | null>(null);

  const submitLockRef = useRef(false);
  const lastForceSubmitTokenRef = useRef<string | number | null | undefined>(null);
  const autoSubmitTokenRef = useRef<string | null>(null);
  const evaluatedTimerTokenRef = useRef<string | null>(null);

  const runtimeProjectionId = runtimeProjection?.projectionId;
  const canSubmit = typeof onSubmit === 'function';
  const submitDisabled = submitPhase === 'pending' || submitPhase === 'success';
  const lifecycleStatus = lifecycle?.status;
  const lifecycleLocksInput =
    lifecycleStatus === 'waiting' ||
    lifecycleStatus === 'paused' ||
    lifecycleStatus === 'completed';
  const inputsDisabled = submitDisabled || lifecycleLocksInput;
  const manualSubmitDisabled = submitDisabled || lifecycleLocksInput;

  const timerDurationSeconds =
    typeof timer?.durationMinutes === 'number' && timer.durationMinutes > 0
      ? Math.round(timer.durationMinutes * 60)
      : null;
  const activeSeconds = timeRemaining ?? timerDurationSeconds;
  const isTimerCountdownActive =
    lifecycleStatus !== 'paused' && submitPhase !== 'success' && activeSeconds !== null;
  const headerTimerLabel = lifecycleStatus === 'paused'
    ? 'Paused'
    : submitPhase === 'success'
      ? 'Done'
      : activeSeconds === null
        ? 'Untimed'
        : formatInsperaHeaderTimer(activeSeconds, false);
  const exactTimerLabel = isTimerCountdownActive && activeSeconds !== null
    ? formatInsperaClock(activeSeconds)
    : headerTimerLabel;
  const isTimerWarning = timeRemaining !== null && timeRemaining > 0 && timeRemaining <= 600;
  const isTimerUrgent = timeRemaining !== null && timeRemaining > 0 && timeRemaining <= 300;
  const isTimerLow = isTimerUrgent;

  useEffect(() => {
    if (!persistenceKey || submitPhase !== 'success') {
      return;
    }

    void storage.remove(persistenceKey);
  }, [persistenceKey, submitPhase]);

  useEffect(() => {
    const timerStartedAt = persistedTimerStartedAt ?? timer?.startedAt;
    if (!timerDurationSeconds || !timerStartedAt) {
      setTimeRemaining(null);
      return;
    }

    const updateRemaining = () => {
      const timerToken = `timer:${timerStartedAt}:${timerDurationSeconds}`;
      const isInitialTimerEvaluation = evaluatedTimerTokenRef.current !== timerToken;
      if (isInitialTimerEvaluation) {
        evaluatedTimerTokenRef.current = timerToken;
      }

      const elapsedSeconds = Math.max(
        0,
        Math.floor((Date.now() - timerStartedAt - (timer?.pausedDurationMs ?? 0)) / 1000),
      );
      const nextRemaining = Math.max(0, timerDurationSeconds - elapsedSeconds);
      setTimeRemaining(nextRemaining);

      if (
        nextRemaining <= 0 &&
        timer?.autoSubmitOnExpiry === true &&
        timer?.running !== false &&
        canSubmit &&
        autoSubmitTokenRef.current !== timerToken
      ) {
        autoSubmitTokenRef.current = timerToken;

        if (isInitialTimerEvaluation) {
          logRuntimeDiagnostic('timer_initial_expired_auto_submit_suppressed', {
            projectionId: runtimeProjectionId,
            startedAt: timerStartedAt,
            durationMinutes: timer?.durationMinutes,
          });
          return;
        }

        logRuntimeDiagnostic('timer_auto_submit_requested', {
          projectionId: runtimeProjectionId,
          startedAt: timerStartedAt,
          durationMinutes: timer?.durationMinutes,
        });
        setAutoSubmitReason('timer');
      }
    };

    updateRemaining();

    if (timer?.running === false || submitPhase === 'success') {
      return;
    }

    const intervalId = setInterval(updateRemaining, 1000);
    return () => clearInterval(intervalId);
  }, [
    timer?.autoSubmitOnExpiry,
    timer?.pausedDurationMs,
    timer?.running,
    timer?.startedAt,
    persistedTimerStartedAt,
    timerDurationSeconds,
    canSubmit,
    runtimeProjectionId,
    submitPhase,
  ]);

  useEffect(() => {
    const token = lifecycle?.forceSubmitToken;
    if (token === null || token === undefined || token === lastForceSubmitTokenRef.current) {
      return;
    }

    lastForceSubmitTokenRef.current = token;
    logRuntimeDiagnostic('force_submit_requested', {
      projectionId: runtimeProjectionId,
      token,
    });
    setAutoSubmitReason('force-submit');
  }, [lifecycle?.forceSubmitToken, runtimeProjectionId]);

  useEffect(() => {
    if (!autoSubmitReason || !runtimeProjection || !onSubmit || submitLockRef.current) {
      return;
    }

    submitLockRef.current = true;
    setSubmitPhase('pending');

    const payload = buildReadingV2SubmitPayload(runtimeProjection, allInteractions, answers);

    void Promise.resolve(onSubmit(payload))
      .then(() => {
        logRuntimeDiagnostic('auto_submit_succeeded', {
          projectionId: runtimeProjection.projectionId,
          reason: autoSubmitReason,
          answerCount: payload.answers.length,
        });
        setSubmitPhase('success');
        setShowReviewSummary(false);
      })
      .catch(() => {
        logRuntimeDiagnostic('auto_submit_failed', {
          projectionId: runtimeProjection.projectionId,
          reason: autoSubmitReason,
          answerCount: payload.answers.length,
        });
        setSubmitPhase('failure');
        submitLockRef.current = false;
        setShowReviewSummary(true);
      })
      .finally(() => {
        setAutoSubmitReason(null);
      });
  }, [allInteractions, answers, autoSubmitReason, onSubmit, runtimeProjection, setShowReviewSummary]);

  const confirmSubmit = async () => {
    if (!runtimeProjection || !onSubmit || submitLockRef.current) {
      return;
    }

    submitLockRef.current = true;
    setSubmitPhase('pending');

    try {
      await onSubmit(buildReadingV2SubmitPayload(runtimeProjection, allInteractions, answers));
      setSubmitPhase('success');
      setShowReviewSummary(false);
    } catch {
      setSubmitPhase('failure');
      submitLockRef.current = false;
    }
  };

  return {
    submitPhase,
    canSubmit,
    inputsDisabled,
    manualSubmitDisabled,
    headerTimerLabel,
    exactTimerLabel,
    isTimerCountdownActive,
    isTimerWarning,
    isTimerUrgent,
    isTimerLow,
    confirmSubmit,
  };
}
