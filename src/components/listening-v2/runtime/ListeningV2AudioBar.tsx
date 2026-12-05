import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2StudentPart } from '../../../services/listening-v2/listeningV2Projection.service';
import type { ListeningV2AudioPolicy } from './listeningV2Runtime.types';
import type { ListeningV2ResolvedAudio } from '../../../services/listening-v2/listeningV2DeliveryClient';
import { isCourseSessionReloadError } from '../../../services/listening-v2/listeningV2CoursePlacement.service';

export interface ListeningV2AudioBarProps {
  readonly parts: readonly ListeningV2StudentPart[];
  readonly playingPartNumber: ListeningV2PartNumber;
  readonly audioPolicy: ListeningV2AudioPolicy;
  readonly volume: number;
  readonly onVolumeChange: (nextVolume: number) => void;
  readonly onPlayingPartChange: (partNumber: ListeningV2PartNumber) => void;
  readonly onAllPartsCompleted: () => void;
  readonly resolvePartAudioUrl?: (
    part: ListeningV2StudentPart,
  ) => Promise<ListeningV2ResolvedAudio> | ListeningV2ResolvedAudio;
  readonly onSessionReloadRequired?: (message: string) => void;
  readonly isActive: boolean;
  readonly initialPositionSeconds?: number;
  readonly onPositionChange?: (seconds: number) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5] as const;
const MAX_ERROR_REFRESHES = 2;
const MAX_PROACTIVE_REFRESHES = 10;
const REFRESH_LEAD_MS = 20_000;
const MIN_REFRESH_DELAY_MS = 1_000;
const SUSTAINED_PLAYBACK_RESET_SECONDS = 1.5;

interface NormalizedAudioUrl {
  readonly url: string;
  readonly expiresAt?: number;
  readonly refreshAfter?: number;
}

function normalizeResolvedAudio(value: ListeningV2ResolvedAudio): NormalizedAudioUrl {
  if (typeof value === 'string') return { url: value };
  if (value && typeof value === 'object') {
    return {
      url: typeof value.url === 'string' ? value.url : '',
      expiresAt: typeof value.expiresAt === 'number' && Number.isFinite(value.expiresAt) ? value.expiresAt : undefined,
      refreshAfter: typeof value.refreshAfter === 'number' && Number.isFinite(value.refreshAfter) ? value.refreshAfter : undefined,
    };
  }
  return { url: '' };
}

function computeRefreshDelayMs(meta: { expiresAt?: number; refreshAfter?: number }): number | null {
  const targetMs = meta.refreshAfter ?? (meta.expiresAt !== undefined ? meta.expiresAt - REFRESH_LEAD_MS : undefined);
  if (targetMs === undefined) return null;
  return Math.max(MIN_REFRESH_DELAY_MS, targetMs - Date.now());
}

export function isInsperaStrictAudioPolicy(policy: ListeningV2AudioPolicy): boolean {
  return !policy.allowReplay && !policy.allowSpeedControl && !policy.allowSkipSection && !policy.allowPauseAudio;
}

function useProactiveAudioRefresh(params: {
  enabled: boolean;
  urlMeta: { expiresAt?: number; refreshAfter?: number };
  allCompletedRef: React.MutableRefObject<boolean>;
  proactiveRefreshCountRef: React.MutableRefObject<number>;
  onRefresh: () => void;
}) {
  const { enabled, urlMeta, allCompletedRef, proactiveRefreshCountRef, onRefresh } = params;
  useEffect(() => {
    if (!enabled || proactiveRefreshCountRef.current >= MAX_PROACTIVE_REFRESHES) return;
    const delayMs = computeRefreshDelayMs(urlMeta);
    if (delayMs === null) return;
    const timer = window.setTimeout(() => {
      if (allCompletedRef.current || proactiveRefreshCountRef.current >= MAX_PROACTIVE_REFRESHES) return;
      proactiveRefreshCountRef.current += 1;
      onRefresh();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [enabled, urlMeta, allCompletedRef, proactiveRefreshCountRef, onRefresh]);
}

function useListeningV2AudioSource(params: {
  currentPart: ListeningV2StudentPart | undefined;
  resolvePartAudioUrl?: ListeningV2AudioBarProps['resolvePartAudioUrl'];
  onSessionReloadRequired?: (message: string) => void;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  playIntentRef: React.MutableRefObject<boolean>;
  currentTimeRef: React.MutableRefObject<number>;
  allCompletedRef: React.MutableRefObject<boolean>;
  onPauseForError: () => void;
}) {
  const {
    currentPart, resolvePartAudioUrl, onSessionReloadRequired, audioRef,
    playIntentRef, currentTimeRef, allCompletedRef, onPauseForError,
  } = params;

  const resolveUrlRef = useRef(resolvePartAudioUrl);
  resolveUrlRef.current = resolvePartAudioUrl;
  const onReloadRef = useRef(onSessionReloadRequired);
  onReloadRef.current = onSessionReloadRequired;
  const currentPartRef = useRef(currentPart);
  currentPartRef.current = currentPart;

  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [urlMeta, setUrlMeta] = useState<{ expiresAt?: number; refreshAfter?: number }>({});
  const [isLoadingUrl, setIsLoadingUrl] = useState<boolean>(true);
  const [hasError, setHasError] = useState<boolean>(false);
  const [retryNonce, setRetryNonce] = useState<number>(0);

  const pendingSeekRef = useRef<number | null>(null);
  const resumeAfterRefreshRef = useRef<boolean>(false);
  const errorRefreshCountRef = useRef<number>(0);
  const retryBaselinePosRef = useRef<number | null>(null);
  const proactiveRefreshCountRef = useRef<number>(0);
  const isRefreshingRef = useRef<boolean>(false);
  const generationRef = useRef<number>(0);

  const fetchForPart = useCallback(async (targetPart: ListeningV2StudentPart, generation: number) => {
    const resolver = resolveUrlRef.current;
    if (!resolver) return { url: targetPart.audio?.streamUrl || targetPart.audio?.audioUrl || '' };
    try {
      const raw = await resolver(targetPart);
      return generationRef.current === generation ? normalizeResolvedAudio(raw) : null;
    } catch (err) {
      if (generationRef.current !== generation) return null;
      const reload = isCourseSessionReloadError(err);
      if (reload) onReloadRef.current?.(reload.message);
      return { url: '' };
    }
  }, []);

  useEffect(() => {
    const generation = ++generationRef.current;
    errorRefreshCountRef.current = 0;
    retryBaselinePosRef.current = null;
    proactiveRefreshCountRef.current = 0;
    isRefreshingRef.current = false;
    pendingSeekRef.current = null;
    resumeAfterRefreshRef.current = false;
    const part = currentPartRef.current;
    if (!part) { setResolvedUrl(''); setUrlMeta({}); setIsLoadingUrl(false); return; }
    if (!resolveUrlRef.current) {
      const fallback = part.audio?.streamUrl || part.audio?.audioUrl || '';
      setResolvedUrl((prev) => (prev === fallback ? prev : fallback));
      setUrlMeta({}); setIsLoadingUrl(false); setHasError(false);
      return;
    }
    setIsLoadingUrl(true); setHasError(false);
    void fetchForPart(part, generation).then((next) => {
      if (!next || generationRef.current !== generation) return;
      setResolvedUrl((prev) => (prev === next.url ? prev : next.url));
      setUrlMeta({ expiresAt: next.expiresAt, refreshAfter: next.refreshAfter });
      setIsLoadingUrl(false);
    });
    return () => { generationRef.current += 1; };
  }, [currentPart?.partId ?? '', currentPart?.audio?.streamUrl ?? '', currentPart?.audio?.audioUrl ?? '', retryNonce, fetchForPart]);

  const refreshSignedUrl = useCallback(async (reason: 'proactive' | 'error') => {
    const part = currentPartRef.current;
    if (!part || !resolveUrlRef.current || isRefreshingRef.current) return;
    isRefreshingRef.current = true;
    const generation = generationRef.current;
    const next = await fetchForPart(part, generation);
    isRefreshingRef.current = false;
    if (!next || generationRef.current !== generation) return;
    if (!next.url) { if (reason === 'error') { setHasError(true); onPauseForError(); } return; }
    // Capture playback position and play intent AT source handoff (after network await) to avoid rewinding active playback or resuming paused audio.
    const el = audioRef.current;
    const handoffTime = el && el.currentTime > 0 ? el.currentTime : currentTimeRef.current;
    pendingSeekRef.current = handoffTime > 0 ? handoffTime : null;
    resumeAfterRefreshRef.current = playIntentRef.current;
    if (reason === 'error') retryBaselinePosRef.current = handoffTime;
    setHasError(false);
    setUrlMeta({ expiresAt: next.expiresAt, refreshAfter: next.refreshAfter });
    setResolvedUrl((prev) => { if (prev === next.url) { audioRef.current?.load?.(); return prev; } return next.url; });
  }, [audioRef, currentTimeRef, fetchForPart, playIntentRef, onPauseForError]);

  useProactiveAudioRefresh({
    enabled: Boolean(resolvedUrl && !hasError && !isLoadingUrl && resolveUrlRef.current),
    urlMeta, allCompletedRef, proactiveRefreshCountRef,
    onRefresh: () => { void refreshSignedUrl('proactive'); },
  });

  const handleAudioError = useCallback(() => {
    if (resolveUrlRef.current && currentPartRef.current && !isRefreshingRef.current && errorRefreshCountRef.current < MAX_ERROR_REFRESHES) {
      errorRefreshCountRef.current += 1;
      void refreshSignedUrl('error');
      return;
    }
    setHasError(true);
    onPauseForError();
  }, [onPauseForError, refreshSignedUrl]);

  const notePlaybackProgress = useCallback((positionSeconds: number) => {
    if (errorRefreshCountRef.current > 0 && positionSeconds - (retryBaselinePosRef.current ?? 0) >= SUSTAINED_PLAYBACK_RESET_SECONDS) {
      errorRefreshCountRef.current = 0;
      retryBaselinePosRef.current = null;
    }
  }, []);

  const manualRetry = useCallback(() => {
    errorRefreshCountRef.current = 0; retryBaselinePosRef.current = null;
    setHasError(false); setRetryNonce((n) => n + 1);
  }, []);

  return {
    resolvedUrl, isLoadingUrl, hasError, setHasError, pendingSeekRef, resumeAfterRefreshRef,
    handleAudioError, notePlaybackProgress, manualRetry,
  };
}

function ListeningV2AudioControls(props: {
  audioPolicy: ListeningV2AudioPolicy;
  audioUnavailable: boolean;
  allCompleted: boolean;
  autoplayBlocked: boolean;
  isPlaying: boolean;
  replayLimitReached: boolean;
  duration: number;
  currentTime: number;
  playbackRate: number;
  volume: number;
  onAttemptPlay: () => void;
  onManualRetry: () => void;
  onAdvanceToNextPart: () => void;
  onTogglePlayPause: () => void;
  onReplay: () => void;
  onSeek: (nextTime: number) => void;
  onPlaybackRateChange: (rate: number) => void;
  onVolumeChange: (volume: number) => void;
}) {
  const {
    audioPolicy, audioUnavailable, allCompleted, autoplayBlocked, isPlaying, replayLimitReached,
    duration, currentTime, playbackRate, volume, onAttemptPlay, onManualRetry, onAdvanceToNextPart,
    onTogglePlayPause, onReplay, onSeek, onPlaybackRateChange, onVolumeChange,
  } = props;
  return (
    <>
      {autoplayBlocked && !audioUnavailable && !allCompleted && (
        <button type="button" className="lisv2-btn lisv2-btn-primary" onClick={onAttemptPlay}>Start audio</button>
      )}
      {audioUnavailable && !allCompleted && (
        <>
          <button type="button" className="lisv2-btn" onClick={onManualRetry}>Retry audio</button>
          <button type="button" className="lisv2-btn" onClick={onAdvanceToNextPart}>Continue</button>
        </>
      )}
      {audioPolicy.allowPauseAudio && !audioUnavailable && (
        <button type="button" className="lisv2-btn" aria-label={isPlaying ? 'Pause audio' : 'Play audio'} onClick={onTogglePlayPause}>
          {isPlaying ? 'Pause' : 'Play'}
        </button>
      )}
      {audioPolicy.allowReplay && !audioUnavailable && (
        <>
          <button type="button" className="lisv2-btn" aria-label="Replay audio" disabled={replayLimitReached} onClick={onReplay}>
            Replay
          </button>
          <input
            type="range" aria-label="Seek audio" min={0} max={Math.max(1, Math.floor(duration))}
            value={Math.min(Math.floor(currentTime), Math.max(1, Math.floor(duration)))}
            onChange={(e) => onSeek(Number(e.target.value))}
          />
        </>
      )}
      {audioPolicy.allowSpeedControl && !audioUnavailable && (
        <select className="lisv2-btn" aria-label="Audio playback speed" value={playbackRate} onChange={(e) => onPlaybackRateChange(Number(e.target.value))}>
          {SPEED_OPTIONS.map((rate) => <option key={rate} value={rate}>{rate}x</option>)}
        </select>
      )}
      {audioPolicy.allowSkipSection && !allCompleted && (
        <button type="button" className="lisv2-btn" aria-label="Skip audio part" onClick={onAdvanceToNextPart}>Skip Part</button>
      )}
      <label className="lisv2-volume-control">
        <span>Vol</span>
        <input type="range" aria-label="Audio volume" min={0} max={1} step={0.05} value={volume} onChange={(e) => onVolumeChange(Number(e.target.value))} />
      </label>
    </>
  );
}

function getAudioStatusText(params: {
  allCompleted: boolean;
  audioUnavailable: boolean;
  playingPartNumber: ListeningV2PartNumber;
  waitRemaining: number;
  autoplayBlocked: boolean;
  isStrict: boolean;
  isPlaying: boolean;
  populatedPartCount: number;
}) {
  const { allCompleted, audioUnavailable, playingPartNumber, waitRemaining, autoplayBlocked, isStrict, isPlaying, populatedPartCount } = params;
  if (allCompleted) return 'Audio finished';
  if (audioUnavailable) return `Audio unavailable for Part ${playingPartNumber}`;
  if (waitRemaining > 0) return `Part ${playingPartNumber} starts in ${waitRemaining}s`;
  if (autoplayBlocked) return 'Audio ready — click Start audio';
  if (!isStrict) return `Part ${playingPartNumber} audio`;
  if (!isPlaying) return `Part ${playingPartNumber} audio ready`;
  return populatedPartCount > 1 ? `Part ${playingPartNumber} · Audio is playing` : 'Audio is playing';
}

function applyLoadedAudioMetadata(params: {
  el: HTMLAudioElement;
  effectiveRate: number;
  isActive: boolean;
  initialPositionSeconds?: number;
  pendingSeekRef: React.MutableRefObject<number | null>;
  resumeAfterRefreshRef: React.MutableRefObject<boolean>;
  restoredPositionAppliedRef: React.MutableRefObject<boolean>;
  setDuration: (d: number) => void;
  setCurrentTime: (t: number) => void;
  attemptPlay: () => void;
}) {
  const {
    el, effectiveRate, isActive, initialPositionSeconds, pendingSeekRef,
    resumeAfterRefreshRef, restoredPositionAppliedRef, setDuration, setCurrentTime, attemptPlay,
  } = params;
  el.playbackRate = effectiveRate;
  setDuration(el.duration || 0);
  if (pendingSeekRef.current !== null) {
    const seekTarget = pendingSeekRef.current;
    const shouldResume = resumeAfterRefreshRef.current;
    pendingSeekRef.current = null;
    resumeAfterRefreshRef.current = false;
    if (!el.duration || seekTarget < el.duration) { el.currentTime = seekTarget; setCurrentTime(seekTarget); }
    if (shouldResume && isActive) attemptPlay();
    return;
  }
  if (!restoredPositionAppliedRef.current && typeof initialPositionSeconds === 'number' && initialPositionSeconds > 0 && (!el.duration || initialPositionSeconds < el.duration)) {
    restoredPositionAppliedRef.current = true;
    el.currentTime = initialPositionSeconds;
    setCurrentTime(initialPositionSeconds);
  }
}

export const ListeningV2AudioBar: React.FC<ListeningV2AudioBarProps> = ({
  parts, playingPartNumber, audioPolicy, volume, onVolumeChange, onPlayingPartChange,
  onAllPartsCompleted, resolvePartAudioUrl, onSessionReloadRequired, isActive,
  initialPositionSeconds, onPositionChange,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentPart = parts.find((p) => p.partNumber === playingPartNumber);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [allCompleted, setAllCompleted] = useState(false);
  const [replaysUsed, setReplaysUsed] = useState(0);
  const [waitRemaining, setWaitRemaining] = useState(0);

  const playIntentRef = useRef<boolean>(isActive);
  const currentTimeRef = useRef(currentTime); currentTimeRef.current = currentTime;
  const allCompletedRef = useRef(allCompleted); allCompletedRef.current = allCompleted;
  const lastReportedPosRef = useRef(0);
  const restoredPositionAppliedRef = useRef(false);

  const onPauseForError = useCallback(() => setIsPlaying(false), []);
  const source = useListeningV2AudioSource({
    currentPart, resolvePartAudioUrl, onSessionReloadRequired, audioRef,
    playIntentRef, currentTimeRef, allCompletedRef, onPauseForError,
  });

  const isStrict = isInsperaStrictAudioPolicy(audioPolicy);
  const populatedParts = parts.filter((p) => p.taskGroupIds.length > 0 || Boolean(p.audio));
  const waitTimeBefore = currentPart?.audio?.waitTimeBefore ?? 0;
  const playLimit = currentPart?.audio?.playLimit;
  const replayLimitReached = typeof playLimit === 'number' && playLimit > 0 && replaysUsed + 1 >= playLimit;
  const effectiveRate = audioPolicy.allowSpeedControl ? playbackRate : 1;

  useEffect(() => {
    source.setHasError(false); setAutoplayBlocked(false); setIsPlaying(false);
    playIntentRef.current = isActive;
    setCurrentTime(0); setDuration(0); setReplaysUsed(0);
    setWaitRemaining(waitTimeBefore > 0 ? Math.ceil(waitTimeBefore) : 0);
    if (audioRef.current) { audioRef.current.currentTime = 0; audioRef.current.load?.(); }
  }, [currentPart?.partId ?? '', waitTimeBefore, source.setHasError]);

  useEffect(() => {
    if (!isActive || waitRemaining <= 0 || !source.resolvedUrl || source.hasError) return;
    const timer = window.setInterval(() => setWaitRemaining((prev) => Math.max(0, prev - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [isActive, waitRemaining, source.resolvedUrl, source.hasError]);

  useEffect(() => { if (audioRef.current) audioRef.current.volume = Math.min(1, Math.max(0, volume)); }, [volume]);
  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = effectiveRate; }, [effectiveRate, source.resolvedUrl]);

  const attemptPlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !source.resolvedUrl) return;
    try {
      const playResult = el.play?.();
      if (playResult && typeof playResult.then === 'function') {
        playResult.then(() => { setIsPlaying(true); setAutoplayBlocked(false); })
          .catch(() => { setIsPlaying(false); setAutoplayBlocked(true); });
      } else { setIsPlaying(true); setAutoplayBlocked(false); }
    } catch { setIsPlaying(false); setAutoplayBlocked(true); }
  }, [source.resolvedUrl]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (!isActive) { playIntentRef.current = false; el.pause?.(); setIsPlaying(false); return; }
    if (!source.resolvedUrl || source.hasError || source.isLoadingUrl || waitRemaining > 0 || allCompleted) return;
    if (source.pendingSeekRef.current !== null) return;
    if (!playIntentRef.current) return;
    attemptPlay();
  }, [isActive, source.resolvedUrl, source.hasError, source.isLoadingUrl, waitRemaining, allCompleted, attemptPlay, source.pendingSeekRef]);

  const advanceToNextPart = () => {
    const nextPart = populatedParts.find((p) => p.partNumber > playingPartNumber);
    if (nextPart) { onPlayingPartChange(nextPart.partNumber); return; }
    if (!allCompleted) { setAllCompleted(true); setIsPlaying(false); setAutoplayBlocked(false); onAllPartsCompleted(); }
  };

  const audioUnavailable = !source.isLoadingUrl && Boolean(currentPart) && (!source.resolvedUrl || source.hasError);
  const statusText = getAudioStatusText({
    allCompleted, audioUnavailable, playingPartNumber, waitRemaining, autoplayBlocked,
    isStrict, isPlaying, populatedPartCount: populatedParts.length,
  });

  return (
    <div className="lisv2-audio-bar" data-testid="lisv2-audio-bar" data-inspera-strict={String(isStrict)}>
      <audio
        ref={audioRef}
        src={source.resolvedUrl || undefined}
        preload="metadata"
        onPlay={() => { playIntentRef.current = true; setIsPlaying(true); setAutoplayBlocked(false); }}
        onPause={() => setIsPlaying(false)}
        onError={source.handleAudioError}
        onTimeUpdate={(e) => {
          const nextTime = e.currentTarget.currentTime;
          setCurrentTime(nextTime);
          source.notePlaybackProgress(nextTime);
          if (onPositionChange && Math.abs(nextTime - lastReportedPosRef.current) >= 2) {
            lastReportedPosRef.current = nextTime;
            onPositionChange(Math.floor(nextTime));
          }
        }}
        onLoadedMetadata={(e) => applyLoadedAudioMetadata({
          el: e.currentTarget, effectiveRate, isActive, initialPositionSeconds,
          pendingSeekRef: source.pendingSeekRef, resumeAfterRefreshRef: source.resumeAfterRefreshRef,
          restoredPositionAppliedRef, setDuration, setCurrentTime, attemptPlay,
        })}
        onEnded={advanceToNextPart}
      />
      <span className="lisv2-audio-status" aria-live="polite">
        <span className="lisv2-audio-dot" data-state={audioUnavailable ? 'error' : autoplayBlocked ? 'blocked' : 'ok'} aria-hidden="true" />
        {statusText}
      </span>
      <ListeningV2AudioControls
        audioPolicy={audioPolicy} audioUnavailable={audioUnavailable} allCompleted={allCompleted}
        autoplayBlocked={autoplayBlocked} isPlaying={isPlaying} replayLimitReached={replayLimitReached}
        duration={duration} currentTime={currentTime} playbackRate={playbackRate} volume={volume}
        onAttemptPlay={() => { playIntentRef.current = true; attemptPlay(); }}
        onManualRetry={() => { playIntentRef.current = true; source.manualRetry(); }}
        onAdvanceToNextPart={advanceToNextPart}
        onTogglePlayPause={() => { if (!audioPolicy.allowPauseAudio || !audioRef.current) return; playIntentRef.current = !isPlaying; if (isPlaying) { audioRef.current.pause?.(); setIsPlaying(false); } else { attemptPlay(); } }}
        onReplay={() => { if (!audioPolicy.allowReplay || replayLimitReached || !audioRef.current) return; playIntentRef.current = true; audioRef.current.currentTime = 0; setCurrentTime(0); setReplaysUsed((p) => p + 1); attemptPlay(); }}
        onSeek={(nextTime) => { if (!audioPolicy.allowReplay || !audioRef.current) return; audioRef.current.currentTime = nextTime; setCurrentTime(nextTime); }}
        onPlaybackRateChange={setPlaybackRate} onVolumeChange={onVolumeChange}
      />
    </div>
  );
};
