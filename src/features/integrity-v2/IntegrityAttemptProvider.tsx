import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { resolveUploadSignerWorkerOrigin } from '../../services/homeworkAssignmentClient';
import { createAudioWakeLockController, type AudioWakeLockController } from './audioWakeLock';
import { attachAwayTracker } from './awayTracker';
import { attachInputGuard } from './inputGuard';
import { createIntegrityOutbox, type IntegrityOutboxController } from './integrityOutbox';
import { SafeContextMenu, type SafeContextMenuHandle } from './SafeContextMenu';
import {
  INACTIVE_GUARD_FLAGS,
  type IntegrityAttemptContextValue,
  type IntegrityFlushResult,
  type IntegrityRuntimeConfig,
} from './types';
import {
  createWritingTimelineTracker,
  type WritingTimelineTracker,
} from './writingTimelineTracker';

const DEFAULT_CONTEXT: IntegrityAttemptContextValue = {
  active: false,
  attemptId: null,
  mode: null,
  skill: null,
  guardFlags: INACTIVE_GUARD_FLAGS,
  flushNow: async () => null,
  recordWritingActivity: () => {},
  setAudioPlaying: () => {},
  getInternalClipboard: () => null,
  setInternalClipboard: () => {},
};

const IntegrityAttemptContext = createContext<IntegrityAttemptContextValue>(DEFAULT_CONTEXT);

export interface IntegrityAttemptProviderProps {
  readonly config: IntegrityRuntimeConfig | null;
  readonly children: ReactNode;
  readonly className?: string;
  readonly flushRef?: React.MutableRefObject<((options?: { keepalive?: boolean }) => Promise<IntegrityFlushResult | null>) | null>;
}

function createClientTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/gu, '').slice(0, 16);
  }
  return `tab_${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Homework-First Assessment Integrity v2 runtime provider:
 * - Strictly dormant (zero blocking, zero telemetry) when config is null (Solo Practice / Books / Live).
 * - In Open Homework (`mode === 'open'`), zero active paste/copy/right-click blocking and zero away tracking.
 * - In Monitored Homework (`mode === 'monitored'`), attaches browser-hardened guards honoring server `guardFlags`,
 *   tracks away episodes & Writing drafting checkpoints, buffers into an IndexedDB outbox, and exposes `flushNow()`
 *   so every skill flushes pending telemetry BEFORE terminal submission/sealing.
 */
export function IntegrityAttemptProvider({
  config,
  children,
  className,
  flushRef,
}: IntegrityAttemptProviderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const contextMenuRef = useRef<SafeContextMenuHandle | null>(null);
  const clientIdRef = useRef<string>(createClientTabId());
  const outboxRef = useRef<IntegrityOutboxController | null>(null);
  const writingTrackerRef = useRef<WritingTimelineTracker | null>(null);
  const wakeLockRef = useRef<AudioWakeLockController | null>(null);
  const audioPlayingRef = useRef<boolean>(false);
  const internalClipboardRef = useRef<string | null>(null);

  const isMonitored = Boolean(config && config.mode === 'monitored');
  const activeGuardFlags = useMemo(() => {
    if (!config || config.mode !== 'monitored') return INACTIVE_GUARD_FLAGS;
    return config.guardFlags;
  }, [config]);

  const getInternalClipboard = useCallback(() => internalClipboardRef.current, []);
  const setInternalClipboard = useCallback((text: string) => {
    internalClipboardRef.current = text;
  }, []);

  const setAudioPlaying = useCallback((playing: boolean) => {
    audioPlayingRef.current = playing;
    wakeLockRef.current?.setPlaying(playing);
  }, []);

  const recordWritingActivity = useCallback((wordCount: number, isTyping = true) => {
    writingTrackerRef.current?.recordActivity(wordCount, isTyping);
  }, []);

  const flushNow = useCallback(async (options?: { keepalive?: boolean }): Promise<IntegrityFlushResult | null> => {
    writingTrackerRef.current?.emitSnapshotNow();
    if (outboxRef.current) {
      return outboxRef.current.flushNow(options);
    }
    return null;
  }, []);

  useEffect(() => {
    if (!flushRef) return;
    flushRef.current = flushNow;
    return () => {
      if (flushRef.current === flushNow) flushRef.current = null;
    };
  }, [flushNow, flushRef]);

  useEffect(() => {
    internalClipboardRef.current = null;
    audioPlayingRef.current = false;

    if (!config || config.mode !== 'monitored') {
      outboxRef.current = null;
      writingTrackerRef.current = null;
      wakeLockRef.current = null;
      return;
    }

    const clientId = clientIdRef.current;
    const workerOrigin = config.workerOrigin ?? resolveUploadSignerWorkerOrigin();

    const outbox = createIntegrityOutbox({
      attemptId: config.attemptId,
      clientId,
      attemptToken: config.attemptToken,
      flushIntervalMs: config.flushIntervalMs,
      clientOptions: { workerOrigin },
    });
    outboxRef.current = outbox;

    const wakeLock = createAudioWakeLockController();
    wakeLockRef.current = wakeLock;

    const awayTracker = attachAwayTracker({
      attemptId: config.attemptId,
      clientId,
      resumed: config.resumed,
      isAudioPlaying: () => audioPlayingRef.current,
      onEvent: (event) => outbox.enqueueEvent(event),
      onUrgentExit: () => outbox.flushUrgentBeacon(),
    });

    const writingTracker = config.skill === 'writing'
      ? createWritingTimelineTracker({
        onPoint: (point) => outbox.enqueueWritingPoint(point),
      })
      : null;
    writingTrackerRef.current = writingTracker;

    const container = containerRef.current;
    const inputGuard = container && (
      config.guardFlags.pastePrevention
      || config.guardFlags.copyOutDetection
      || config.guardFlags.bulkInputDetection
    )
      ? attachInputGuard({
        container,
        skill: config.skill,
        guardFlags: config.guardFlags,
        clientId,
        onEvent: (event) => outbox.enqueueEvent(event),
        getInternalClipboard,
        setInternalClipboard,
      })
      : null;

    return () => {
      inputGuard?.dispose();
      awayTracker.dispose();
      writingTracker?.dispose();
      wakeLock.dispose();
      outbox.dispose();
      if (outboxRef.current === outbox) outboxRef.current = null;
      if (writingTrackerRef.current === writingTracker) writingTrackerRef.current = null;
      if (wakeLockRef.current === wakeLock) wakeLockRef.current = null;
    };
  }, [config, getInternalClipboard, setInternalClipboard]);

  const contextValue = useMemo<IntegrityAttemptContextValue>(() => ({
    active: isMonitored,
    attemptId: config?.attemptId ?? null,
    mode: config?.mode ?? null,
    skill: config?.skill ?? null,
    guardFlags: activeGuardFlags,
    flushNow,
    recordWritingActivity,
    setAudioPlaying,
    getInternalClipboard,
    setInternalClipboard,
  }), [
    isMonitored,
    config?.attemptId,
    config?.mode,
    config?.skill,
    activeGuardFlags,
    flushNow,
    recordWritingActivity,
    setAudioPlaying,
    getInternalClipboard,
    setInternalClipboard,
  ]);

  const safeContextMenuEnabled = isMonitored && activeGuardFlags.pastePrevention;

  return (
    <IntegrityAttemptContext.Provider value={contextValue}>
      <div
        ref={containerRef}
        className={className}
        data-integrity-mode={config?.mode ?? 'inactive'}
        onPointerDown={(e) => contextMenuRef.current?.handlePointerDown(e.pointerType)}
        onContextMenu={(e) => contextMenuRef.current?.handleContextMenu(e)}
      >
        {children}
        <SafeContextMenu
          ref={contextMenuRef}
          enabled={safeContextMenuEnabled}
          skill={config?.skill ?? null}
          copyOutDetection={activeGuardFlags.copyOutDetection}
          onBlockedCopyOut={() => {
            outboxRef.current?.enqueueEvent({
              type: 'blocked_copy_out',
              at: Date.now(),
              clientId: clientIdRef.current,
            });
          }}
          getInternalClipboard={getInternalClipboard}
          setInternalClipboard={setInternalClipboard}
        />
      </div>
    </IntegrityAttemptContext.Provider>
  );
}

export function useIntegrityAttempt(): IntegrityAttemptContextValue {
  return useContext(IntegrityAttemptContext);
}
