import type { WritingTimelinePoint } from '../../../shared/integrity/assessmentIntegrity.types';

export interface WritingTimelineTrackerOptions {
  readonly sampleIntervalMs?: number;
  readonly idleThresholdMs?: number;
  readonly now?: () => number;
  readonly onPoint: (point: WritingTimelinePoint) => void;
}

export interface WritingTimelineTracker {
  recordActivity: (wordCount: number, isTyping?: boolean) => void;
  emitSnapshotNow: () => void;
  dispose: () => void;
}

/**
 * Tracks coarse Writing drafting checkpoints (~45s intervals): timestamp, word count,
 * and cumulative active typing seconds. Never stores keystrokes or draft text.
 */
export function createWritingTimelineTracker(options: WritingTimelineTrackerOptions): WritingTimelineTracker {
  const sampleIntervalMs = options.sampleIntervalMs ?? 45_000;
  const idleThresholdMs = options.idleThresholdMs ?? 5_000;
  const now = options.now ?? (() => Date.now());

  let latestWordCount = 0;
  let activeTypingMs = 0;
  let lastTypingAt: number | null = null;
  let dirtySinceLastEmit = false;
  let disposed = false;

  const emitPoint = (): void => {
    if (disposed) return;
    const at = Math.floor(now());
    options.onPoint({
      at,
      wordCount: Math.max(0, Math.floor(latestWordCount)),
      activeTypingSeconds: Math.max(0, Math.floor(activeTypingMs / 1000)),
    });
    dirtySinceLastEmit = false;
  };

  const timer = typeof window !== 'undefined'
    ? window.setInterval(() => {
      if (dirtySinceLastEmit || latestWordCount > 0) {
        emitPoint();
      }
    }, sampleIntervalMs)
    : null;

  return {
    recordActivity(wordCount: number, isTyping = true): void {
      if (disposed) return;
      const ts = now();
      const safeWords = Number.isFinite(wordCount) && wordCount >= 0 ? Math.floor(wordCount) : 0;
      if (safeWords !== latestWordCount) {
        latestWordCount = safeWords;
        dirtySinceLastEmit = true;
      }
      if (isTyping) {
        if (lastTypingAt !== null) {
          const delta = ts - lastTypingAt;
          if (delta > 0 && delta <= idleThresholdMs) {
            activeTypingMs += delta;
          } else if (delta > idleThresholdMs) {
            activeTypingMs += 1_000;
          }
        } else {
          activeTypingMs += 1_000;
        }
        lastTypingAt = ts;
        dirtySinceLastEmit = true;
      }
    },
    emitSnapshotNow(): void {
      if (disposed) return;
      if (dirtySinceLastEmit || latestWordCount > 0) {
        emitPoint();
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (timer !== null && typeof window !== 'undefined') {
        window.clearInterval(timer);
      }
    },
  };
}
