import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2StudentPart } from '../../../services/listening-v2/listeningV2Projection.service';
import type { ListeningV2AudioPolicy } from './listeningV2Runtime.types';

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
  ) => Promise<string | null> | string | null;
  readonly isActive: boolean;
  readonly initialPositionSeconds?: number;
  readonly onPositionChange?: (seconds: number) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5] as const;

export function isInsperaStrictAudioPolicy(policy: ListeningV2AudioPolicy): boolean {
  return (
    !policy.allowReplay &&
    !policy.allowSpeedControl &&
    !policy.allowSkipSection &&
    !policy.allowPauseAudio
  );
}

export const ListeningV2AudioBar: React.FC<ListeningV2AudioBarProps> = ({
  parts,
  playingPartNumber,
  audioPolicy,
  volume,
  onVolumeChange,
  onPlayingPartChange,
  onAllPartsCompleted,
  resolvePartAudioUrl,
  isActive,
  initialPositionSeconds,
  onPositionChange,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const resolveUrlRef = useRef(resolvePartAudioUrl);
  resolveUrlRef.current = resolvePartAudioUrl;

  const currentPart = parts.find((p) => p.partNumber === playingPartNumber);
  const currentPartRef = useRef(currentPart);
  currentPartRef.current = currentPart;

  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [isLoadingUrl, setIsLoadingUrl] = useState<boolean>(true);
  const [hasError, setHasError] = useState<boolean>(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [allCompleted, setAllCompleted] = useState<boolean>(false);
  const [retryNonce, setRetryNonce] = useState<number>(0);
  const [replaysUsed, setReplaysUsed] = useState<number>(0);
  const [waitRemaining, setWaitRemaining] = useState<number>(0);

  const lastReportedPosRef = useRef<number>(0);
  const restoredPositionAppliedRef = useRef<boolean>(false);

  const isStrict = isInsperaStrictAudioPolicy(audioPolicy);
  const populatedParts = parts.filter((p) => p.taskGroupIds.length > 0 || Boolean(p.audio));

  const currentPartId = currentPart?.partId ?? '';
  const fallbackStreamUrl = currentPart?.audio?.streamUrl ?? '';
  const fallbackAudioUrl = currentPart?.audio?.audioUrl ?? '';
  const waitTimeBefore = currentPart?.audio?.waitTimeBefore ?? 0;
  const playLimit = currentPart?.audio?.playLimit;
  const replayLimitReached =
    typeof playLimit === 'number' && playLimit > 0 && replaysUsed + 1 >= playLimit;

  // Reset per-part state on part switch
  useEffect(() => {
    setHasError(false);
    setAutoplayBlocked(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setReplaysUsed(0);
    setWaitRemaining(waitTimeBefore > 0 ? Math.ceil(waitTimeBefore) : 0);

    const el = audioRef.current;
    if (el) {
      el.currentTime = 0;
      el.load?.();
    }
  }, [currentPartId, waitTimeBefore]);

  // Resolve audio URL keyed on stable part identity (never re-runs on callback identity change)
  useEffect(() => {
    let cancelled = false;
    const part = currentPartRef.current;
    if (!part) {
      setResolvedUrl('');
      setIsLoadingUrl(false);
      return;
    }

    setIsLoadingUrl(true);
    setHasError(false);

    async function loadUrl(targetPart: ListeningV2StudentPart) {
      const resolver = resolveUrlRef.current;
      let nextUrl = '';
      if (resolver) {
        try {
          const url = await resolver(targetPart);
          nextUrl = url ?? '';
        } catch {
          nextUrl = '';
        }
      } else {
        nextUrl = targetPart.audio?.streamUrl || targetPart.audio?.audioUrl || '';
      }

      if (cancelled) return;
      setResolvedUrl((prev) => (prev === nextUrl ? prev : nextUrl));
      setIsLoadingUrl(false);
    }

    void loadUrl(part);
    return () => {
      cancelled = true;
    };
  }, [currentPartId, fallbackStreamUrl, fallbackAudioUrl, retryNonce]);

  // Optional waitTimeBefore countdown before autoplay
  useEffect(() => {
    if (!isActive || waitRemaining <= 0 || !resolvedUrl || hasError) return;
    const timer = window.setInterval(() => {
      setWaitRemaining((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isActive, waitRemaining, resolvedUrl, hasError]);

  // Sync volume
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = Math.min(1, Math.max(0, volume));
  }, [volume]);

  // Sync playbackRate whenever rate, policy, or src changes
  const effectiveRate = audioPolicy.allowSpeedControl ? playbackRate : 1;
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = effectiveRate;
  }, [effectiveRate, resolvedUrl]);

  // Helper to attempt playback cleanly and handle autoplay rejection
  const attemptPlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !resolvedUrl) return;
    try {
      const playResult = el.play?.();
      if (playResult && typeof playResult.then === 'function') {
        playResult
          .then(() => {
            setIsPlaying(true);
            setAutoplayBlocked(false);
          })
          .catch(() => {
            setIsPlaying(false);
            setAutoplayBlocked(true);
          });
      } else {
        setIsPlaying(true);
        setAutoplayBlocked(false);
      }
    } catch {
      setIsPlaying(false);
      setAutoplayBlocked(true);
    }
  }, [resolvedUrl]);

  // Pause when inactive; attempt autoplay when active & ready
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (!isActive) {
      el.pause?.();
      setIsPlaying(false);
      return;
    }
    if (!resolvedUrl || hasError || isLoadingUrl || waitRemaining > 0 || allCompleted) {
      return;
    }
    attemptPlay();
  }, [isActive, resolvedUrl, hasError, isLoadingUrl, waitRemaining, allCompleted, attemptPlay]);

  const handleTogglePlayPause = () => {
    if (!audioPolicy.allowPauseAudio) return;
    const el = audioRef.current;
    if (!el) return;
    if (isPlaying) {
      el.pause?.();
      setIsPlaying(false);
    } else {
      attemptPlay();
    }
  };

  const handleReplay = () => {
    if (!audioPolicy.allowReplay || replayLimitReached) return;
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = 0;
    setCurrentTime(0);
    setReplaysUsed((prev) => prev + 1);
    attemptPlay();
  };

  const handleSeek = (nextTime: number) => {
    if (!audioPolicy.allowReplay) return;
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const advanceToNextPart = () => {
    const nextPart = populatedParts.find((p) => p.partNumber > playingPartNumber);
    if (nextPart) {
      onPlayingPartChange(nextPart.partNumber);
    } else if (!allCompleted) {
      setAllCompleted(true);
      setIsPlaying(false);
      setAutoplayBlocked(false);
      onAllPartsCompleted();
    }
  };

  const audioUnavailable = !isLoadingUrl && Boolean(currentPart) && (!resolvedUrl || hasError);

  const statusText = allCompleted
    ? 'Audio finished'
    : audioUnavailable
      ? `Audio unavailable for Part ${playingPartNumber}`
      : waitRemaining > 0
        ? `Part ${playingPartNumber} starts in ${waitRemaining}s`
        : autoplayBlocked
          ? 'Audio ready — click Start audio'
          : isStrict
            ? isPlaying
              ? populatedParts.length > 1
                ? `Part ${playingPartNumber} · Audio is playing`
                : 'Audio is playing'
              : `Part ${playingPartNumber} audio ready`
            : `Part ${playingPartNumber} audio`;

  return (
    <div
      className="lisv2-audio-bar"
      data-testid="lisv2-audio-bar"
      data-inspera-strict={String(isStrict)}
    >
      <audio
        ref={audioRef}
        src={resolvedUrl || undefined}
        preload="metadata"
        onPlay={() => {
          setIsPlaying(true);
          setAutoplayBlocked(false);
        }}
        onPause={() => setIsPlaying(false)}
        onError={() => {
          setHasError(true);
          setIsPlaying(false);
        }}
        onTimeUpdate={(e) => {
          const nextTime = e.currentTarget.currentTime;
          setCurrentTime(nextTime);
          if (onPositionChange && Math.abs(nextTime - lastReportedPosRef.current) >= 2) {
            lastReportedPosRef.current = nextTime;
            onPositionChange(Math.floor(nextTime));
          }
        }}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          el.playbackRate = effectiveRate;
          setDuration(el.duration || 0);
          if (
            !restoredPositionAppliedRef.current &&
            typeof initialPositionSeconds === 'number' &&
            initialPositionSeconds > 0 &&
            (!el.duration || initialPositionSeconds < el.duration)
          ) {
            restoredPositionAppliedRef.current = true;
            el.currentTime = initialPositionSeconds;
            setCurrentTime(initialPositionSeconds);
          }
        }}
        onEnded={advanceToNextPart}
      />

      <span className="lisv2-audio-status" aria-live="polite">
        <span
          className="lisv2-audio-dot"
          data-state={audioUnavailable ? 'error' : autoplayBlocked ? 'blocked' : 'ok'}
          aria-hidden="true"
        />
        {statusText}
      </span>

      {autoplayBlocked && !audioUnavailable && !allCompleted && (
        <button
          type="button"
          className="lisv2-btn lisv2-btn-primary"
          onClick={attemptPlay}
        >
          Start audio
        </button>
      )}

      {audioUnavailable && !allCompleted && (
        <>
          <button
            type="button"
            className="lisv2-btn"
            onClick={() => {
              setHasError(false);
              setRetryNonce((n) => n + 1);
            }}
          >
            Retry audio
          </button>
          <button
            type="button"
            className="lisv2-btn"
            onClick={advanceToNextPart}
          >
            Continue
          </button>
        </>
      )}

      {audioPolicy.allowPauseAudio && !audioUnavailable && (
        <button
          type="button"
          className="lisv2-btn"
          aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          onClick={handleTogglePlayPause}
        >
          {isPlaying ? 'Pause' : 'Play'}
        </button>
      )}

      {audioPolicy.allowReplay && !audioUnavailable && (
        <>
          <button
            type="button"
            className="lisv2-btn"
            aria-label="Replay audio"
            disabled={replayLimitReached}
            onClick={handleReplay}
          >
            Replay
          </button>
          <input
            type="range"
            aria-label="Seek audio"
            min={0}
            max={Math.max(1, Math.floor(duration))}
            value={Math.min(Math.floor(currentTime), Math.max(1, Math.floor(duration)))}
            onChange={(e) => handleSeek(Number(e.target.value))}
          />
        </>
      )}

      {audioPolicy.allowSpeedControl && !audioUnavailable && (
        <select
          className="lisv2-btn"
          aria-label="Audio playback speed"
          value={playbackRate}
          onChange={(e) => setPlaybackRate(Number(e.target.value))}
        >
          {SPEED_OPTIONS.map((rate) => (
            <option key={rate} value={rate}>
              {rate}x
            </option>
          ))}
        </select>
      )}

      {audioPolicy.allowSkipSection && !allCompleted && (
        <button
          type="button"
          className="lisv2-btn"
          aria-label="Skip audio part"
          onClick={advanceToNextPart}
        >
          Skip Part
        </button>
      )}

      <label className="lisv2-volume-control">
        <span>Vol</span>
        <input
          type="range"
          aria-label="Audio volume"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          onChange={(e) => onVolumeChange(Number(e.target.value))}
        />
      </label>
    </div>
  );
};
