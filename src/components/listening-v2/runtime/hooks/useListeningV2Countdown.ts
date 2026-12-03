import { useCallback, useEffect, useRef, useState } from 'react';
import type { ListeningV2DeliveryMode } from '../listeningV2Runtime.types';

export interface CountdownTimingSnapshot {
  readonly startedAt: number | null;
  readonly deadlineAt: number | null;
  readonly reviewDeadlineAt: number | null;
}

export interface UseListeningV2CountdownOptions {
  readonly active: boolean;
  readonly durationSeconds: number;
  readonly deliveryMode: ListeningV2DeliveryMode;
  readonly onExpire: () => void;
}

export interface UseListeningV2CountdownResult {
  readonly startedAt: number | null;
  readonly deadlineAt: number | null;
  readonly reviewDeadlineAt: number | null;
  readonly mainRemainingSeconds: number;
  readonly reviewRemainingSeconds: number | null;
  readonly effectiveRemainingSeconds: number;
  readonly elapsedSeconds: number;
  readonly isPreviewExpired: boolean;
  readonly startReviewWindow: (seconds: number) => void;
  readonly hydrateTiming: (snapshot: Partial<CountdownTimingSnapshot>) => void;
}

function secondsUntil(deadlineAt: number | null, now: number, fallback: number): number {
  if (deadlineAt === null) return Math.max(0, fallback);
  return Math.max(0, Math.ceil((deadlineAt - now) / 1000));
}

/**
 * Wall-clock countdown hook for LisV2 runtime.
 * Synchronizes main exam deadline and optional 2-minute post-audio review window,
 * firing `onExpire` in a useEffect (never inside a state updater).
 */
export function useListeningV2Countdown({
  active,
  durationSeconds,
  deliveryMode,
  onExpire,
}: UseListeningV2CountdownOptions): UseListeningV2CountdownResult {
  const safeDuration = Math.max(1, durationSeconds);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [deadlineAt, setDeadlineAt] = useState<number | null>(null);
  const [reviewDeadlineAt, setReviewDeadlineAt] = useState<number | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());

  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const expiredFiredRef = useRef(false);

  // Initialize wall-clock deadlines when exam becomes active
  useEffect(() => {
    if (!active) return;
    const current = Date.now();
    setNow(current);
    setStartedAt((prev) => prev ?? current);
    setDeadlineAt((prev) => prev ?? current + safeDuration * 1000);
  }, [active, safeDuration]);

  // 1-second wall-clock tick (pure state update, zero side effects)
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [active]);

  const startReviewWindow = useCallback((seconds: number) => {
    if (seconds <= 0) return;
    const current = Date.now();
    setNow(current);
    setReviewDeadlineAt((prev) => prev ?? current + seconds * 1000);
  }, []);

  const hydrateTiming = useCallback(
    (snapshot: Partial<CountdownTimingSnapshot>) => {
      const current = Date.now();
      setNow(current);
      if (typeof snapshot.startedAt === 'number' && Number.isFinite(snapshot.startedAt)) {
        setStartedAt(snapshot.startedAt);
      }
      if (typeof snapshot.deadlineAt === 'number' && Number.isFinite(snapshot.deadlineAt)) {
        setDeadlineAt(snapshot.deadlineAt);
      }
      if (
        snapshot.reviewDeadlineAt === null ||
        (typeof snapshot.reviewDeadlineAt === 'number' &&
          Number.isFinite(snapshot.reviewDeadlineAt))
      ) {
        setReviewDeadlineAt(snapshot.reviewDeadlineAt);
      }
    },
    [],
  );

  const mainRemainingSeconds = secondsUntil(deadlineAt, now, safeDuration);
  const reviewRemainingSeconds =
    reviewDeadlineAt !== null ? secondsUntil(reviewDeadlineAt, now, 0) : null;
  const effectiveRemainingSeconds =
    reviewRemainingSeconds !== null
      ? Math.min(mainRemainingSeconds, reviewRemainingSeconds)
      : mainRemainingSeconds;

  const elapsedSeconds =
    startedAt !== null ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;

  const isExpired = active && deadlineAt !== null && effectiveRemainingSeconds <= 0;
  const isPreviewExpired = isExpired && deliveryMode === 'preview';

  // Fire auto-submit side effect strictly in useEffect (never inside a state updater)
  useEffect(() => {
    if (!isExpired) return;
    if (deliveryMode === 'preview') return;
    if (expiredFiredRef.current) return;
    expiredFiredRef.current = true;
    onExpireRef.current();
  }, [isExpired, deliveryMode]);

  return {
    startedAt,
    deadlineAt,
    reviewDeadlineAt,
    mainRemainingSeconds,
    reviewRemainingSeconds,
    effectiveRemainingSeconds,
    elapsedSeconds,
    isPreviewExpired,
    startReviewWindow,
    hydrateTiming,
  };
}
