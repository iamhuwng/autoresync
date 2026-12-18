import type { IntegrityBatchUploadEvent } from '../../services/homeworkIntegrityBatchClient';

export interface AwayTrackerOptions {
  readonly attemptId: string;
  readonly clientId: string;
  readonly resumed?: boolean;
  readonly isAudioPlaying: () => boolean;
  readonly now?: () => number;
  readonly onEvent: (event: IntegrityBatchUploadEvent) => void;
  readonly onUrgentExit?: () => void;
}

export interface AwayTrackerController {
  dispose: () => void;
}

const RESUME_MARKER_PREFIX = 'luyentap:integrity:seen:';
const BLUR_VISIBILITY_MERGE_MS = 1_000;

/**
 * Tracks focus/visibility departures without penalizing micro-flickers:
 * - Merges `blur` and `visibilitychange (hidden)` within 1s into a single episode.
 * - Closes blur-only episodes on `pointermove`, `wheel`, `keydown`, or `focus`.
 * - Tags `duringAudio` when Listening/THCS audio is playing.
 * - Records `session_resume` when the same attemptId reloads in a session.
 */
export function attachAwayTracker(options: AwayTrackerOptions): AwayTrackerController {
  const now = options.now ?? (() => Date.now());
  let disposed = false;
  let activeExitStart: number | null = null;
  let exitViaHidden = false;
  let exitDuringAudio = false;
  let lastStartEventAt = 0;

  // Detect resume of an existing attempt across reloads OR across tabs (server hint or localStorage marker).
  try {
    const markerKey = `${RESUME_MARKER_PREFIX}${options.attemptId}`;
    const seenLocally = typeof window !== 'undefined' && window.localStorage?.getItem(markerKey) === '1';
    if (options.resumed === true || seenLocally) {
      options.onEvent({
        type: 'session_resume',
        at: Math.floor(now()),
        clientId: options.clientId,
      });
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(markerKey, '1');
    }
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }

  const startExit = (fromHidden: boolean): void => {
    if (disposed) return;
    const ts = Math.floor(now());
    if (activeExitStart !== null) {
      if (fromHidden) exitViaHidden = true;
      if (options.isAudioPlaying()) exitDuringAudio = true;
      return;
    }
    if (ts - lastStartEventAt < BLUR_VISIBILITY_MERGE_MS && lastStartEventAt > 0) {
      return;
    }
    activeExitStart = ts;
    lastStartEventAt = ts;
    exitViaHidden = fromHidden;
    exitDuringAudio = options.isAudioPlaying();
    options.onEvent({
      type: 'exit_started',
      at: ts,
      ...(exitDuringAudio ? { duringAudio: true } : {}),
      clientId: options.clientId,
    });
    if (fromHidden) {
      options.onUrgentExit?.();
    }
  };

  const endExit = (force = false): void => {
    if (disposed || activeExitStart === null) return;
    if (!force && exitViaHidden && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    const ts = Math.floor(now());
    const durationMs = Math.max(0, ts - activeExitStart);
    const duringAudio = exitDuringAudio || options.isAudioPlaying();
    activeExitStart = null;
    exitViaHidden = false;
    exitDuringAudio = false;
    options.onEvent({
      type: 'exit_ended',
      at: ts,
      durationMs,
      ...(duringAudio ? { duringAudio: true } : {}),
      clientId: options.clientId,
    });
  };

  const handleVisibility = (): void => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') {
      startExit(true);
    } else if (document.visibilityState === 'visible') {
      endExit(true);
    }
  };

  const handleBlur = (): void => {
    startExit(false);
  };

  const handleFocus = (): void => {
    endExit(true);
  };

  const handleActivityReturn = (): void => {
    if (activeExitStart !== null && !exitViaHidden) {
      endExit(false);
    }
  };

  const handlePageHide = (): void => {
    startExit(true);
    options.onUrgentExit?.();
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('pointermove', handleActivityReturn, { passive: true });
    document.addEventListener('wheel', handleActivityReturn, { passive: true });
    document.addEventListener('keydown', handleActivityReturn, { passive: true });
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('pagehide', handlePageHide);
  }

  return {
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
        document.removeEventListener('pointermove', handleActivityReturn);
        document.removeEventListener('wheel', handleActivityReturn);
        document.removeEventListener('keydown', handleActivityReturn);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('blur', handleBlur);
        window.removeEventListener('focus', handleFocus);
        window.removeEventListener('pagehide', handlePageHide);
      }
    },
  };
}
