import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2StudentPart } from '../../../services/listening-v2/listeningV2Projection.service';
import type { ListeningV2AudioPolicy } from './listeningV2Runtime.types';
import type { ListeningV2ResolvedAudio } from '../../../services/listening-v2/listeningV2DeliveryClient';
import { isCourseSessionReloadError } from '../../../services/listening-v2/listeningV2CoursePlacement.service';
import { useIntegrityAttempt } from '../../../features/integrity-v2';

export const LISTENING_V2_SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2] as const;
export const LISTENING_V2_SKIP_STEP_SECONDS = 5;

export interface ListeningV2AudioBarHandle {
  readonly pause: (preservePlayIntent?: boolean) => number | undefined;
}

export interface ListeningV2SecondaryAudioState {
  readonly audioPolicy: ListeningV2AudioPolicy;
  readonly audioUnavailable: boolean;
  readonly isLoadingUrl: boolean;
  readonly allCompleted: boolean;
  readonly waitRemaining: number;
  readonly replayLimitReached: boolean;
  readonly replaysRemaining: number | null;
  readonly playbackRate: number;
  readonly onPlaybackRateChange: (rate: number) => void;
  readonly onSkipBy: (deltaSeconds: number) => void;
  readonly onReplay: () => void;
  readonly onAdvanceToNextPart: () => void;
  readonly onSkipWait: () => void;
}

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
  readonly initiallyCompleted?: boolean;
  readonly onPositionChange?: (seconds: number) => void;
  readonly onSecondaryControlsChange?: (state: ListeningV2SecondaryAudioState) => void;
}

const MAX_ERROR_REFRESHES = 2;
const MAX_PROACTIVE_REFRESHES = 10;
const REFRESH_LEAD_MS = 20_000;
const MIN_REFRESH_DELAY_MS = 1_000;
const SUSTAINED_PLAYBACK_RESET_SECONDS = 1.5;
const SKIP_STEP_SECONDS = LISTENING_V2_SKIP_STEP_SECONDS;

export function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const safe = Math.floor(seconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function describeMediaError(code: number | undefined): string | null {
  switch (code) {
    case 1:
      return 'Audio loading was interrupted.';
    case 2:
      return 'Network error while loading audio. Check your connection and retry.';
    case 3:
      return 'Audio format could not be decoded by this browser.';
    case 4:
      return 'Audio file could not be found or is not supported.';
    default:
      return null;
  }
}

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
  currentTimeRef: React.MutableRefObject<number>;
  allCompletedRef: React.MutableRefObject<boolean>;
  onPauseForError: () => void;
}) {
  const {
    currentPart, resolvePartAudioUrl, onSessionReloadRequired, audioRef,
    currentTimeRef, allCompletedRef, onPauseForError,
  } = params;

  const resolveUrlRef = useRef(resolvePartAudioUrl);
  resolveUrlRef.current = resolvePartAudioUrl;
  const onReloadRef = useRef(onSessionReloadRequired);
  onReloadRef.current = onSessionReloadRequired;
  const currentPartRef = useRef(currentPart);
  currentPartRef.current = currentPart;

  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [resolvedSourceKey, setResolvedSourceKey] = useState<string | null>(null);
  const [urlMeta, setUrlMeta] = useState<{ expiresAt?: number; refreshAfter?: number }>({});
  const [hasError, setHasError] = useState<boolean>(false);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState<number>(0);
  const sourceKey = JSON.stringify([currentPart?.partId, currentPart?.audio?.streamUrl, currentPart?.audio?.audioUrl, retryNonce]);
  const isLoadingUrl = resolvedSourceKey !== sourceKey;

  const pendingSeekRef = useRef<number | null>(null);
  const errorRefreshCountRef = useRef<number>(0);
  const retryBaselinePosRef = useRef<number | null>(null);
  const proactiveRefreshCountRef = useRef<number>(0);
  const refreshingReasonRef = useRef<'proactive' | 'error' | null>(null);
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
    refreshingReasonRef.current = null;
    pendingSeekRef.current = null;
    setHasError(false);
    setErrorDetail(null);
    const part = currentPartRef.current;
    if (!part || !resolveUrlRef.current) {
      setResolvedUrl(part?.audio?.streamUrl || part?.audio?.audioUrl || '');
      setResolvedSourceKey(sourceKey);
      setUrlMeta({});
      return;
    }
    void fetchForPart(part, generation).then((next) => {
      if (!next || generationRef.current !== generation) return;
      setResolvedUrl(next.url);
      setUrlMeta({ expiresAt: next.expiresAt, refreshAfter: next.refreshAfter });
      setResolvedSourceKey(sourceKey);
    });
    return () => { generationRef.current += 1; };
  }, [sourceKey, fetchForPart]);

  const refreshSignedUrl = useCallback(async (reason: 'proactive' | 'error') => {
    const part = currentPartRef.current;
    if (!part || !resolveUrlRef.current || refreshingReasonRef.current) return;
    refreshingReasonRef.current = reason;
    const generation = generationRef.current;
    const next = await fetchForPart(part, generation);
    if (generationRef.current !== generation) return;
    const recoveringFromError = refreshingReasonRef.current === 'error';
    refreshingReasonRef.current = null;
    if (!next || allCompletedRef.current) return;
    if (!next.url) { if (recoveringFromError) { setHasError(true); onPauseForError(); } return; }
    // Capture playback position and play intent AT source handoff (after network await) to avoid rewinding active playback or resuming paused audio.
    const el = audioRef.current;
    const handoffTime = el && Number.isFinite(el.currentTime) ? el.currentTime : currentTimeRef.current;
    pendingSeekRef.current = handoffTime;
    if (recoveringFromError) retryBaselinePosRef.current = handoffTime;
    setHasError(false);
    setErrorDetail(null);
    setUrlMeta({ expiresAt: next.expiresAt, refreshAfter: next.refreshAfter });
    if (resolvedUrl === next.url) el?.load?.();
    else setResolvedUrl(next.url);
  }, [allCompletedRef, audioRef, currentTimeRef, fetchForPart, onPauseForError, resolvedUrl]);

  const proactiveRefresh = useCallback(() => { void refreshSignedUrl('proactive'); }, [refreshSignedUrl]);

  useProactiveAudioRefresh({
    enabled: Boolean(resolvedUrl && !hasError && !isLoadingUrl && resolveUrlRef.current),
    urlMeta, allCompletedRef, proactiveRefreshCountRef,
    onRefresh: proactiveRefresh,
  });

  const handleAudioError = useCallback(() => {
    if (isLoadingUrl || allCompletedRef.current || refreshingReasonRef.current === 'error') return;
    if (resolveUrlRef.current && currentPartRef.current && errorRefreshCountRef.current < MAX_ERROR_REFRESHES) {
      errorRefreshCountRef.current += 1;
      if (refreshingReasonRef.current === 'proactive') refreshingReasonRef.current = 'error';
      else void refreshSignedUrl('error');
      return;
    }
    setErrorDetail(describeMediaError(audioRef.current?.error?.code));
    setHasError(true);
    onPauseForError();
  }, [allCompletedRef, audioRef, isLoadingUrl, onPauseForError, refreshSignedUrl]);

  const notePlaybackProgress = useCallback((positionSeconds: number) => {
    if (errorRefreshCountRef.current > 0 && positionSeconds - (retryBaselinePosRef.current ?? 0) >= SUSTAINED_PLAYBACK_RESET_SECONDS) {
      errorRefreshCountRef.current = 0;
      retryBaselinePosRef.current = null;
    }
  }, []);

  const manualRetry = useCallback(() => {
    errorRefreshCountRef.current = 0; retryBaselinePosRef.current = null;
    setHasError(false); setErrorDetail(null); setRetryNonce((n) => n + 1);
  }, []);

  return {
    resolvedUrl: isLoadingUrl ? '' : resolvedUrl,
    isLoadingUrl, hasError, errorDetail, pendingSeekRef,
    handleAudioError, notePlaybackProgress, manualRetry,
  };
}

function ListeningV2AudioControls(props: {
  audioPolicy: ListeningV2AudioPolicy;
  audioUnavailable: boolean;
  isLoadingUrl: boolean;
  allCompleted: boolean;
  autoplayBlocked: boolean;
  isPlaying: boolean;
  waitRemaining: number;
  duration: number;
  currentTime: number;
  volume: number;
  onAttemptPlay: () => void;
  onManualRetry: () => void;
  onTogglePlayPause: () => void;
  onSeek: (nextTime: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
}) {
  const {
    audioPolicy, audioUnavailable, isLoadingUrl, allCompleted, autoplayBlocked, isPlaying,
    waitRemaining, duration, currentTime, volume,
    onAttemptPlay, onManualRetry, onTogglePlayPause, onSeek, onVolumeChange, onToggleMute,
  } = props;
  const maxDuration = duration > 0 ? duration : 1;
  const clampedTime = Math.max(0, Math.min(currentTime, maxDuration));
  const progressPercent = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const isMuted = volume <= 0;

  return (
    <>
      {autoplayBlocked && !audioUnavailable && !allCompleted && (
        <button type="button" className="lisv2-btn lisv2-btn-primary" onClick={onAttemptPlay}>Start audio</button>
      )}
      {audioUnavailable && !allCompleted && (
        <button type="button" className="lisv2-btn" onClick={onManualRetry}>Retry audio</button>
      )}
      {audioPolicy.allowPauseAudio && !audioUnavailable && !allCompleted && (
        <button
          type="button"
          className="lisv2-btn lisv2-audio-compact-btn"
          aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          disabled={waitRemaining > 0 || isLoadingUrl}
          onClick={onTogglePlayPause}
        >
          {isPlaying ? 'Pause' : currentTime > 0 ? 'Resume' : 'Play'}
        </button>
      )}
      {!audioUnavailable && (
        <div className="lisv2-audio-timeline">
          {audioPolicy.allowReplay ? (
            <input
              type="range"
              className="lisv2-audio-seek"
              aria-label="Seek audio"
              aria-valuetext={`${formatAudioTime(currentTime)} of ${formatAudioTime(duration)}`}
              min={0}
              max={maxDuration}
              step="any"
              value={clampedTime}
              disabled={isLoadingUrl || waitRemaining > 0 || allCompleted}
              style={{ '--lisv2-audio-percent': `${progressPercent}%` } as React.CSSProperties}
              onChange={(e) => onSeek(Number(e.target.value))}
            />
          ) : (
            <div
              className="lisv2-audio-progress-track"
              role="progressbar"
              aria-label="Audio playback progress"
              aria-valuemin={0}
              aria-valuemax={maxDuration}
              aria-valuenow={clampedTime}
              aria-valuetext={`${formatAudioTime(currentTime)} of ${formatAudioTime(duration)}`}
            >
              <div
                className="lisv2-audio-progress-fill"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          )}
          <span className="lisv2-audio-time" data-testid="lisv2-audio-time">
            {formatAudioTime(currentTime)} / {formatAudioTime(duration)}
          </span>
        </div>
      )}
      <div className="lisv2-volume-control">
        <button
          type="button"
          className="lisv2-btn lisv2-audio-mute-btn"
          aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
          data-muted={isMuted}
          title={isMuted ? 'Unmute audio (M)' : 'Mute audio (M)'}
          onClick={onToggleMute}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M3 9h4l5-4v14l-5-4H3V9Z" strokeLinejoin="round" />
            {isMuted ? (
              <path d="m16 9 5 6m0-6-5 6" strokeLinecap="round" />
            ) : (
              <path d="M16 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12" strokeLinecap="round" />
            )}
          </svg>
        </button>
        <input
          type="range"
          className="lisv2-audio-volume-slider"
          aria-label="Audio volume"
          aria-valuetext={`${Math.round(volume * 100)}%`}
          min={0}
          max={1}
          step={0.05}
          value={volume}
          onChange={(e) => onVolumeChange(Number(e.target.value))}
        />
        <output className="lisv2-audio-vol-pct" aria-hidden="true">
          {Math.round(volume * 100)}%
        </output>
      </div>
    </>
  );
}

function getAudioStatusText(params: {
  isLoadingUrl: boolean;
  allCompleted: boolean;
  audioUnavailable: boolean;
  playingPartNumber: ListeningV2PartNumber;
  waitRemaining: number;
  autoplayBlocked: boolean;
  isStrict: boolean;
  isPlaying: boolean;
  populatedPartCount: number;
}) {
  const {
    isLoadingUrl, allCompleted, audioUnavailable, playingPartNumber, waitRemaining,
    autoplayBlocked, isStrict, isPlaying, populatedPartCount,
  } = params;
  if (isLoadingUrl) return `Loading Part ${playingPartNumber} audio…`;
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
  playIntentRef: React.MutableRefObject<boolean>;
  restoredPositionAppliedRef: React.MutableRefObject<boolean>;
  setDuration: (d: number) => void;
  setCurrentTime: (t: number) => void;
  attemptPlay: () => void;
}) {
  const {
    el, effectiveRate, isActive, initialPositionSeconds, pendingSeekRef,
    playIntentRef, restoredPositionAppliedRef, setDuration, setCurrentTime, attemptPlay,
  } = params;
  el.playbackRate = effectiveRate;
  setDuration(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0);
  if (pendingSeekRef.current !== null) {
    const seekTarget = pendingSeekRef.current;
    pendingSeekRef.current = null;
    if (!el.duration || seekTarget < el.duration) { el.currentTime = seekTarget; setCurrentTime(seekTarget); }
    if (playIntentRef.current && isActive) attemptPlay();
    return;
  }
  if (!restoredPositionAppliedRef.current && typeof initialPositionSeconds === 'number' && initialPositionSeconds > 0 && (!el.duration || initialPositionSeconds <= el.duration)) {
    restoredPositionAppliedRef.current = true;
    el.currentTime = initialPositionSeconds;
    setCurrentTime(initialPositionSeconds);
  }
}

export const ListeningV2AudioBar = forwardRef<ListeningV2AudioBarHandle, ListeningV2AudioBarProps>(({
  parts, playingPartNumber, audioPolicy, volume, onVolumeChange, onPlayingPartChange,
  onAllPartsCompleted, resolvePartAudioUrl, onSessionReloadRequired, isActive,
  initialPositionSeconds, initiallyCompleted = false, onPositionChange, onSecondaryControlsChange,
}, ref) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentPart = parts.find((p) => p.partNumber === playingPartNumber);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const integrityV2 = useIntegrityAttempt();

  useEffect(() => {
    integrityV2.setAudioPlaying(isPlaying);
    return () => {
      integrityV2.setAudioPlaying(false);
    };
  }, [integrityV2, isPlaying]);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [allCompleted, setAllCompleted] = useState(initiallyCompleted);
  const [replaysUsed, setReplaysUsed] = useState(0);
  const [waitRemaining, setWaitRemaining] = useState(0);

  const playIntentRef = useRef(!initiallyCompleted);
  const playAttemptRef = useRef(0);
  const currentTimeRef = useRef(currentTime); currentTimeRef.current = currentTime;
  const allCompletedRef = useRef(allCompleted); allCompletedRef.current = allCompleted;
  const completionReportedRef = useRef(initiallyCompleted);
  const lastReportedPosRef = useRef(0);
  const restoredPositionAppliedRef = useRef(false);
  const lastNonZeroVolumeRef = useRef<number>(volume > 0 ? volume : 0.85);
  if (volume > 0) {
    lastNonZeroVolumeRef.current = volume;
  }

  const onPauseForError = useCallback(() => {
    playAttemptRef.current += 1;
    setIsPlaying(false);
  }, []);
  const source = useListeningV2AudioSource({
    currentPart, resolvePartAudioUrl, onSessionReloadRequired, audioRef,
    currentTimeRef, allCompletedRef, onPauseForError,
  });

  const isStrict = isInsperaStrictAudioPolicy(audioPolicy);
  const populatedParts = parts.filter((p) => p.taskGroupIds.length > 0 || Boolean(p.audio));
  const waitTimeBefore = currentPart?.audio?.waitTimeBefore ?? 0;
  const playLimit = currentPart?.audio?.playLimit;
  const hasPlayLimit = typeof playLimit === 'number' && playLimit > 0;
  const replaysRemaining = hasPlayLimit ? Math.max(0, playLimit - 1 - replaysUsed) : null;
  const replayLimitReached = hasPlayLimit && replaysUsed + 1 >= playLimit;
  const effectiveRate = audioPolicy.allowSpeedControl ? playbackRate : 1;
  const effectiveDuration = duration > 0 ? duration : (currentPart?.audio?.durationSeconds ?? 0);

  useEffect(() => {
    playAttemptRef.current += 1;
    setAutoplayBlocked(false);
    setIsPlaying(false);
    allCompletedRef.current = initiallyCompleted;
    setAllCompleted(initiallyCompleted);
    playIntentRef.current = !initiallyCompleted;
    if (initiallyCompleted) completionReportedRef.current = true;
    lastReportedPosRef.current = 0;
    setCurrentTime(0); setDuration(0); setReplaysUsed(0);
    setWaitRemaining(waitTimeBefore > 0 ? Math.ceil(waitTimeBefore) : 0);
  }, [currentPart?.partId, waitTimeBefore, initiallyCompleted]);

  const isWaiting = waitRemaining > 0;
  useEffect(() => {
    if (!isActive || !isWaiting || !source.resolvedUrl || source.hasError) return;
    const timer = window.setInterval(() => setWaitRemaining((prev) => Math.max(0, prev - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [isActive, isWaiting, source.resolvedUrl, source.hasError]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.muted = volume <= 0;
    el.volume = Math.min(1, Math.max(0, volume));
  }, [volume]);
  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = effectiveRate; }, [effectiveRate, source.resolvedUrl]);

  const attemptPlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !source.resolvedUrl || !isActive || source.hasError || isWaiting) return;
    const attempt = ++playAttemptRef.current;
    const isCurrentAttempt = () => playAttemptRef.current === attempt && el.getAttribute('src') === source.resolvedUrl;
    const onPlaying = () => {
      if (!isCurrentAttempt()) return;
      setIsPlaying(true);
      setAutoplayBlocked(false);
    };
    const onPlayFailed = (err: unknown) => {
      if (!isCurrentAttempt() || ((err instanceof Error || err instanceof DOMException) && err.name === 'AbortError')) return;
      setIsPlaying(false);
      setAutoplayBlocked(true);
    };
    try {
      const playResult = el.play?.();
      if (playResult && typeof playResult.then === 'function') {
        void playResult.then(onPlaying, onPlayFailed);
      } else {
        onPlaying();
      }
    } catch (err) {
      onPlayFailed(err);
    }
  }, [isActive, isWaiting, source.hasError, source.resolvedUrl]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (!isActive) {
      playAttemptRef.current += 1;
      el.pause();
      setIsPlaying(false);
      return;
    }
    if (source.isLoadingUrl || allCompletedRef.current) return;
    if (source.pendingSeekRef.current !== null) return;
    if (!playIntentRef.current) return;
    attemptPlay();
  }, [isActive, source.isLoadingUrl, attemptPlay, source.pendingSeekRef]);

  const advanceToNextPart = () => {
    if (allCompletedRef.current) return;
    playAttemptRef.current += 1;
    playIntentRef.current = false;
    const el = audioRef.current;
    if (el && !el.ended) el.pause();
    const nextPart = populatedParts.find((p) => p.partNumber > playingPartNumber);
    if (nextPart) { onPlayingPartChange(nextPart.partNumber); return; }
    allCompletedRef.current = true;
    setAllCompleted(true);
    setIsPlaying(false);
    setAutoplayBlocked(false);
    if (!completionReportedRef.current) {
      completionReportedRef.current = true;
      onAllPartsCompleted();
    }
  };

  const handleTogglePlayPause = () => {
    if (!audioPolicy.allowPauseAudio || !audioRef.current || isWaiting || allCompleted || audioUnavailable || source.isLoadingUrl) return;
    playIntentRef.current = !isPlaying;
    if (isPlaying) {
      playAttemptRef.current += 1;
      audioRef.current.pause?.();
      setIsPlaying(false);
    } else {
      attemptPlay();
    }
  };

  const handleSeek = (nextTime: number) => {
    if (!audioPolicy.allowReplay || !audioRef.current || isWaiting || allCompleted || audioUnavailable || source.isLoadingUrl) return;
    const ceiling = effectiveDuration > 0 ? effectiveDuration : Math.max(nextTime, 0);
    const clamped = Math.max(0, Math.min(ceiling, nextTime));
    audioRef.current.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const handleSkipBy = (deltaSeconds: number) => {
    if (!audioPolicy.allowReplay || !audioRef.current) return;
    handleSeek(audioRef.current.currentTime + deltaSeconds);
  };

  const handleReplay = () => {
    if (!audioPolicy.allowReplay || replayLimitReached || !audioRef.current || isWaiting || audioUnavailable || source.isLoadingUrl) return;
    allCompletedRef.current = false;
    setAllCompleted(false);
    playIntentRef.current = true;
    audioRef.current.currentTime = 0;
    setCurrentTime(0);
    setReplaysUsed((p) => p + 1);
    attemptPlay();
  };

  const handleToggleMute = () => {
    if (volume <= 0) {
      onVolumeChange(lastNonZeroVolumeRef.current > 0 ? lastNonZeroVolumeRef.current : 0.85);
    } else {
      lastNonZeroVolumeRef.current = volume;
      onVolumeChange(0);
    }
  };

  const handleBarKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const target = event.target;
    if (target instanceof HTMLElement && (
      target.isContentEditable || target.closest('input, select, textarea, [role="textbox"], [contenteditable]:not([contenteditable="false"])')
    )) return;
    const key = event.key.toLowerCase();
    if (key === 'm' && !event.repeat) {
      event.preventDefault();
      handleToggleMute();
    } else if (key === 'k' && !event.repeat && audioPolicy.allowPauseAudio && !isWaiting && !allCompleted && !audioUnavailable && !source.isLoadingUrl) {
      event.preventDefault();
      handleTogglePlayPause();
    } else if (key === 'j' && audioPolicy.allowReplay && !isWaiting && !allCompleted && !audioUnavailable && !source.isLoadingUrl) {
      event.preventDefault();
      handleSkipBy(-SKIP_STEP_SECONDS);
    } else if (key === 'l' && audioPolicy.allowReplay && !isWaiting && !allCompleted && !audioUnavailable && !source.isLoadingUrl) {
      event.preventDefault();
      handleSkipBy(SKIP_STEP_SECONDS);
    }
  };

  const audioUnavailable = !source.isLoadingUrl && Boolean(currentPart) && (!source.resolvedUrl || source.hasError);
  const statusText = getAudioStatusText({
    isLoadingUrl: source.isLoadingUrl, allCompleted, audioUnavailable, playingPartNumber,
    waitRemaining, autoplayBlocked, isStrict, isPlaying, populatedPartCount: populatedParts.length,
  });

  useImperativeHandle(ref, () => ({
    pause: (preservePlayIntent = false) => {
      const audio = audioRef.current;
      playAttemptRef.current += 1;
      if (!preservePlayIntent) playIntentRef.current = false;
      audio?.pause?.();
      setIsPlaying(false);
      return audio?.currentTime;
    },
  }), []);

  const secondaryHandlersRef = useRef({
    onPlaybackRateChange: (rate: number) => setPlaybackRate(rate),
    onSkipBy: handleSkipBy,
    onReplay: handleReplay,
    onAdvanceToNextPart: advanceToNextPart,
    onSkipWait: () => { setWaitRemaining(0); playIntentRef.current = true; },
  });
  secondaryHandlersRef.current = {
    onPlaybackRateChange: (rate: number) => setPlaybackRate(rate),
    onSkipBy: handleSkipBy,
    onReplay: handleReplay,
    onAdvanceToNextPart: advanceToNextPart,
    onSkipWait: () => { setWaitRemaining(0); playIntentRef.current = true; },
  };
  const onSecondaryControlsChangeRef = useRef(onSecondaryControlsChange);
  onSecondaryControlsChangeRef.current = onSecondaryControlsChange;

  const stableSecondaryActions = useRef({
    onPlaybackRateChange: (rate: number) => secondaryHandlersRef.current.onPlaybackRateChange(rate),
    onSkipBy: (deltaSeconds: number) => secondaryHandlersRef.current.onSkipBy(deltaSeconds),
    onReplay: () => secondaryHandlersRef.current.onReplay(),
    onAdvanceToNextPart: () => secondaryHandlersRef.current.onAdvanceToNextPart(),
    onSkipWait: () => secondaryHandlersRef.current.onSkipWait(),
  }).current;

  useEffect(() => {
    onSecondaryControlsChangeRef.current?.({
      audioPolicy,
      audioUnavailable,
      isLoadingUrl: source.isLoadingUrl,
      allCompleted,
      waitRemaining,
      replayLimitReached,
      replaysRemaining,
      playbackRate,
      ...stableSecondaryActions,
    });
  }, [
    audioPolicy,
    audioUnavailable,
    source.isLoadingUrl,
    allCompleted,
    waitRemaining,
    replayLimitReached,
    replaysRemaining,
    playbackRate,
    stableSecondaryActions,
  ]);

  return (
    <div
      className="lisv2-audio-bar"
      role="group"
      aria-label="Listening audio controls"
      data-testid="lisv2-audio-bar"
      data-inspera-strict={String(isStrict)}
      onKeyDown={handleBarKeyDown}
    >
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
          pendingSeekRef: source.pendingSeekRef, playIntentRef,
          restoredPositionAppliedRef, setDuration, setCurrentTime, attemptPlay,
        })}
        onEnded={advanceToNextPart}
      />
      <span
        className="lisv2-audio-status"
        aria-live="polite"
        title={source.errorDetail ?? undefined}
        data-error-detail={source.errorDetail ?? undefined}
      >
        <span
          className="lisv2-audio-dot"
          data-state={
            audioUnavailable
              ? 'error'
              : source.isLoadingUrl
                ? 'loading'
                : autoplayBlocked
                  ? 'blocked'
                  : 'ok'
          }
          aria-hidden="true"
        />
        {statusText}
      </span>
      <ListeningV2AudioControls
        audioPolicy={audioPolicy}
        audioUnavailable={audioUnavailable}
        isLoadingUrl={source.isLoadingUrl}
        allCompleted={allCompleted}
        autoplayBlocked={autoplayBlocked}
        isPlaying={isPlaying}
        waitRemaining={waitRemaining}
        duration={effectiveDuration}
        currentTime={currentTime}
        volume={volume}
        onAttemptPlay={() => { playIntentRef.current = true; attemptPlay(); }}
        onManualRetry={() => { playIntentRef.current = true; source.manualRetry(); }}
        onTogglePlayPause={handleTogglePlayPause}
        onSeek={handleSeek}
        onVolumeChange={onVolumeChange}
        onToggleMute={handleToggleMute}
      />
    </div>
  );
});
ListeningV2AudioBar.displayName = 'ListeningV2AudioBar';
