interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

export interface AudioWakeLockController {
  setPlaying: (playing: boolean) => void;
  dispose: () => void;
}

/**
 * Acquires Screen Wake Lock silently while Listening/THCS audio is playing so mobile
 * devices do not sleep mid-track and trigger false away events.
 */
export function createAudioWakeLockController(): AudioWakeLockController {
  let playing = false;
  let disposed = false;
  let sentinel: WakeLockSentinelLike | null = null;

  const acquire = async (): Promise<void> => {
    if (disposed || !playing) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const nav = typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorWithWakeLock) : null;
    if (!nav?.wakeLock?.request) return;
    try {
      if (sentinel && !sentinel.released) return;
      sentinel = await nav.wakeLock.request('screen');
    } catch {
      // Silently ignore unsupported / permission-denied Wake Lock environments.
    }
  };

  const release = async (): Promise<void> => {
    const active = sentinel;
    sentinel = null;
    if (!active) return;
    try {
      await active.release();
    } catch {
      // Ignore release failures.
    }
  };

  const handleVisibility = (): void => {
    if (disposed) return;
    if (document.visibilityState === 'visible' && playing) {
      void acquire();
    } else if (document.visibilityState === 'hidden') {
      void release();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }

  return {
    setPlaying(next: boolean): void {
      if (disposed || playing === next) return;
      playing = next;
      if (playing) {
        void acquire();
      } else {
        void release();
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      playing = false;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      void release();
    },
  };
}
