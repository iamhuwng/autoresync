import { useCallback, useEffect, useRef, useState } from 'react';
import { getAuth } from 'firebase/auth';
import {
  createExternalAudioClient,
  externalAudioAuthoringOptedIn,
  externalAudioFeedback,
  resolveExternalAudioOrigin,
} from '../../../services/externalAudioClient';
import type { ListeningV2Part, ListeningV2PartNumber } from '../../../types/listeningV2.types';

export type DraftAudioPreviewStatus = 'empty' | 'unavailable' | 'syncing' | 'loading' | 'ready' | 'error';

export const EXPIRY_REFRESH_LEAD_MS = 10_000;

export interface UseDraftAudioPreviewOptions {
  readonly draftId: string;
  readonly part: ListeningV2Part;
  readonly syncingAudioSlots?: readonly ListeningV2PartNumber[];
  readonly getIdToken?: () => Promise<string>;
}

export interface DraftAudioPlaybackControls {
  readonly play: () => Promise<void>;
  readonly pause: () => void;
  readonly togglePlay: () => Promise<void>;
  readonly seekTo: (seconds: number) => Promise<void>;
  readonly skipBy: (deltaSeconds: number) => Promise<void>;
  readonly setPlaybackRate: (rate: number) => void;
  readonly retry: () => void;
}

export interface UseDraftAudioPreviewResult extends DraftAudioPlaybackControls {
  readonly audioRef: React.RefObject<HTMLAudioElement | null>;
  readonly src: string | null;
  readonly status: DraftAudioPreviewStatus;
  readonly error: string | null;
  readonly playing: boolean;
  readonly currentTime: number;
  readonly duration: number;
  readonly playbackRate: number;
  readonly audioEventHandlers: {
    readonly onPlay: () => void;
    readonly onPause: () => void;
    readonly onEnded: () => void;
    readonly onTimeUpdate: () => void;
    readonly onLoadedMetadata: () => void;
    readonly onDurationChange: () => void;
    readonly onError: () => void;
  };
}

function defaultGetIdToken(): Promise<string> {
  const user = getAuth().currentUser;
  if (!user) {
    return Promise.reject(new Error('Teacher session required for audio preview.'));
  }
  return user.getIdToken();
}

function clampTime(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds)) return 0;
  const nonNegative = Math.max(0, seconds);
  if (Number.isFinite(duration) && duration > 0) {
    return Math.min(duration, nonNegative);
  }
  return nonNegative;
}

export function useDraftAudioPreview({
  draftId,
  part,
  syncingAudioSlots,
  getIdToken,
}: UseDraftAudioPreviewOptions): UseDraftAudioPreviewResult {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const getIdTokenRef = useRef(getIdToken);
  getIdTokenRef.current = getIdToken;

  const isSyncing = Boolean(syncingAudioSlots?.includes(part.partNumber));
  const partId = part.partId;
  const externalAssetId = part.audio?.externalAudio?.assetId ?? null;
  const legacyAssetId = !externalAssetId ? (part.audio?.assetId ?? null) : null;
  const directUrl = !externalAssetId ? (part.audio?.streamUrl || part.audio?.audioUrl || null) : null;
  const fallbackDirectUrl = part.audio?.streamUrl || part.audio?.audioUrl || null;
  const activeAssetId = externalAssetId ?? (!directUrl ? legacyAssetId : null);
  const declaredDuration = part.audio?.durationSeconds ?? 0;

  const [src, setSrc] = useState<string | null>(null);
  const [status, setStatus] = useState<DraftAudioPreviewStatus>('empty');
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(declaredDuration);
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [retryNonce, setRetryNonce] = useState(0);

  const expiresAtRef = useRef<number | null>(null);
  const currentTimeRef = useRef(0);
  const durationRef = useRef(declaredDuration);
  const playingRef = useRef(false);
  const playbackRateRef = useRef(1);
  const mediaErrorRefreshUsedRef = useRef(false);
  const refreshInFlightRef = useRef(false);
  const refreshAbortRef = useRef<AbortController | null>(null);
  const pendingRestoreRef = useRef<{ time: number; autoPlay: boolean } | null>(null);

  currentTimeRef.current = currentTime;
  durationRef.current = duration;
  playingRef.current = playing;
  playbackRateRef.current = playbackRate;

  const audioIdentity = `${partId}::${externalAssetId ?? ''}::${legacyAssetId ?? ''}::${directUrl ?? ''}`;
  const prevAudioIdentityRef = useRef<string>(audioIdentity);

  // Reset playhead and pause ONLY when switching Parts or when audio is attached/removed/changed.
  useEffect(() => {
    if (prevAudioIdentityRef.current === audioIdentity) return;
    prevAudioIdentityRef.current = audioIdentity;
    refreshAbortRef.current?.abort();
    refreshAbortRef.current = null;
    refreshInFlightRef.current = false;
    pendingRestoreRef.current = null;
    mediaErrorRefreshUsedRef.current = false;
    expiresAtRef.current = null;

    const el = audioRef.current;
    if (el) {
      el.pause();
      try {
        el.currentTime = 0;
      } catch {
        // Ignore jsdom / unloaded media currentTime assignment errors.
      }
    }
    currentTimeRef.current = 0;
    durationRef.current = declaredDuration;
    playingRef.current = false;
    setPlaying(false);
    currentTimeRef.current = 0;
    setCurrentTime(0);
    setDuration(declaredDuration);
  }, [audioIdentity, declaredDuration]);

  // Resolve playback URL whenever the active part, audio identity, syncing state, or retry changes.
  useEffect(() => {
    refreshAbortRef.current?.abort();
    refreshAbortRef.current = null;
    refreshInFlightRef.current = false;
    mediaErrorRefreshUsedRef.current = false;

    if (isSyncing) {
      const el = audioRef.current;
      if (el) {
        el.pause();
      }
      setPlaying(false);
      // Preserve current playhead if syncing completes with the same recording.
      pendingRestoreRef.current =
        currentTimeRef.current > 0 ? { time: currentTimeRef.current, autoPlay: false } : null;
      expiresAtRef.current = null;
      setSrc(null);
      setError(null);
      setStatus('syncing');
      return;
    }

    if (directUrl) {
      expiresAtRef.current = null;
      setSrc(directUrl);
      setError(null);
      setStatus('ready');
      return;
    }

    if (!activeAssetId) {
      pendingRestoreRef.current = null;
      expiresAtRef.current = null;
      setSrc(null);
      setError(null);
      setStatus('empty');
      return;
    }

    if (!externalAudioAuthoringOptedIn()) {
      expiresAtRef.current = null;
      if (fallbackDirectUrl) {
        setSrc(fallbackDirectUrl);
        setError(null);
        setStatus('ready');
      } else {
        setSrc(null);
        setError(null);
        setStatus('unavailable');
      }
      return;
    }

    const origin = resolveExternalAudioOrigin({ role: 'teacher' });
    if (!origin) {
      expiresAtRef.current = null;
      if (fallbackDirectUrl) {
        setSrc(fallbackDirectUrl);
        setError(null);
        setStatus('ready');
      } else {
        setSrc(null);
        setError(null);
        setStatus('empty');
      }
      return;
    }

    if (!draftId) {
      expiresAtRef.current = null;
      setSrc(null);
      setError(null);
      setStatus('empty');
      return;
    }

    const controller = new AbortController();
    setSrc(null);
    setError(null);
    setStatus('loading');

    const tokenProvider = () => (getIdTokenRef.current ?? defaultGetIdToken)();
    const client = createExternalAudioClient(origin, tokenProvider);

    client
      .previewDraft(
        { testType: 'ielts-listening', draftId, sectionId: partId },
        activeAssetId,
        controller.signal,
      )
      .then(
        (result) => {
          if (controller.signal.aborted) return;
          expiresAtRef.current = result.expiresAt;
          mediaErrorRefreshUsedRef.current = false;
          setSrc(result.url);
          setError(null);
          setStatus('ready');
        },
        (failure) => {
          if (controller.signal.aborted) return;
          expiresAtRef.current = null;
          setSrc(null);
          setError(externalAudioFeedback(failure));
          setStatus('error');
        },
      );

    return () => controller.abort();
  }, [activeAssetId, directUrl, draftId, fallbackDirectUrl, isSyncing, partId, retryNonce]);

  useEffect(
    () => () => {
      refreshAbortRef.current?.abort();
    },
    [],
  );

  const isExpiringOrExpired = useCallback((): boolean => {
    if (!activeAssetId || expiresAtRef.current === null) return false;
    return Date.now() >= expiresAtRef.current - EXPIRY_REFRESH_LEAD_MS;
  }, [activeAssetId]);

  const applyPlaybackToElement = useCallback(async (targetTime: number, shouldPlay: boolean) => {
    const el = audioRef.current;
    if (!el) return;
    const clamped = clampTime(targetTime, el.duration || durationRef.current);
    try {
      el.currentTime = clamped;
    } catch {
      // Ignore if media is not yet seekable.
    }
    el.playbackRate = playbackRateRef.current;
    setCurrentTime(clamped);
    if (shouldPlay) {
      try {
        await el.play();
        setPlaying(true);
      } catch {
        setPlaying(false);
      }
    }
  }, []);

  const refreshSignedUrlOnce = useCallback(
    async (targetTime: number, shouldResume: boolean): Promise<boolean> => {
      if (!activeAssetId || !draftId || isSyncing) return false;
      if (refreshInFlightRef.current) {
        pendingRestoreRef.current = { time: targetTime, autoPlay: shouldResume };
        return false;
      }
      if (!externalAudioAuthoringOptedIn()) return false;
      const origin = resolveExternalAudioOrigin({ role: 'teacher' });
      if (!origin) return false;

      refreshInFlightRef.current = true;
      pendingRestoreRef.current = { time: targetTime, autoPlay: shouldResume };
      refreshAbortRef.current?.abort();
      const controller = new AbortController();
      refreshAbortRef.current = controller;

      try {
        const tokenProvider = () => (getIdTokenRef.current ?? defaultGetIdToken)();
        const client = createExternalAudioClient(origin, tokenProvider);
        const result = await client.previewDraft(
          { testType: 'ielts-listening', draftId, sectionId: partId },
          activeAssetId,
          controller.signal,
        );
        if (controller.signal.aborted) return false;

        const latestIntent = pendingRestoreRef.current ?? { time: targetTime, autoPlay: shouldResume };
        expiresAtRef.current = result.expiresAt;
        pendingRestoreRef.current = latestIntent;
        setCurrentTime(latestIntent.time);
        setSrc(result.url);
        setError(null);
        setStatus('ready');
        return true;
      } catch (failure) {
        if (!controller.signal.aborted) {
          pendingRestoreRef.current = null;
          setPlaying(false);
          setError(externalAudioFeedback(failure));
          setStatus('error');
        }
        return false;
      } finally {
        refreshInFlightRef.current = false;
      }
    },
    [activeAssetId, applyPlaybackToElement, draftId, isSyncing, partId],
  );

  const play = useCallback(async () => {
    if (isSyncing || !src) return;
    mediaErrorRefreshUsedRef.current = false;
    if (refreshInFlightRef.current) {
      pendingRestoreRef.current = {
        time: pendingRestoreRef.current?.time ?? currentTimeRef.current,
        autoPlay: true,
      };
      return;
    }
    if (isExpiringOrExpired()) {
      await refreshSignedUrlOnce(currentTimeRef.current, true);
      return;
    }
    pendingRestoreRef.current = null;
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = playbackRateRef.current;
    try {
      await el.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
    }
  }, [isExpiringOrExpired, isSyncing, refreshSignedUrlOnce, src]);

  const pause = useCallback(() => {
    if (pendingRestoreRef.current) {
      pendingRestoreRef.current = {
        ...pendingRestoreRef.current,
        autoPlay: false,
      };
    }
    const el = audioRef.current;
    if (el) {
      el.pause();
    }
    setPlaying(false);
  }, []);

  const togglePlay = useCallback(async () => {
    if (playingRef.current) {
      pause();
    } else {
      await play();
    }
  }, [pause, play]);

  const seekTo = useCallback(
    async (seconds: number) => {
      if (isSyncing || !src) return;
      mediaErrorRefreshUsedRef.current = false;
      const target = clampTime(seconds, audioRef.current?.duration || durationRef.current);
      if (refreshInFlightRef.current) {
        pendingRestoreRef.current = {
          time: target,
          autoPlay: pendingRestoreRef.current?.autoPlay ?? playingRef.current,
        };
        setCurrentTime(target);
        return;
      }
      if (isExpiringOrExpired()) {
        await refreshSignedUrlOnce(target, playingRef.current);
        return;
      }
      pendingRestoreRef.current = null;
      await applyPlaybackToElement(target, false);
    },
    [applyPlaybackToElement, isExpiringOrExpired, isSyncing, refreshSignedUrlOnce, src],
  );

  const skipBy = useCallback(
    async (deltaSeconds: number) => {
      const baseTime = audioRef.current?.currentTime ?? currentTimeRef.current;
      await seekTo(baseTime + deltaSeconds);
    },
    [seekTo],
  );

  const setPlaybackRate = useCallback((rate: number) => {
    setPlaybackRateState(rate);
    const el = audioRef.current;
    if (el) {
      el.playbackRate = rate;
    }
  }, []);

  const retry = useCallback(() => {
    setRetryNonce((prev) => prev + 1);
  }, []);

  const onPlay = useCallback(() => {
    setPlaying(true);
  }, []);

  const onPause = useCallback(() => {
    setPlaying(false);
  }, []);

  const onEnded = useCallback(() => {
    setPlaying(false);
  }, []);

  const onTimeUpdate = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    setCurrentTime(el.currentTime);
  }, []);

  const onLoadedMetadata = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    if (Number.isFinite(el.duration) && el.duration > 0) {
      setDuration(el.duration);
    }
    el.playbackRate = playbackRateRef.current;
    const pending = pendingRestoreRef.current;
    if (pending) {
      pendingRestoreRef.current = null;
      void applyPlaybackToElement(pending.time, pending.autoPlay);
    }
  }, [applyPlaybackToElement]);

  const onDurationChange = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    if (Number.isFinite(el.duration) && el.duration > 0) {
      setDuration(el.duration);
    }
  }, []);

  const onError = useCallback(() => {
    if (isExpiringOrExpired() && !mediaErrorRefreshUsedRef.current) {
      mediaErrorRefreshUsedRef.current = true;
      void refreshSignedUrlOnce(currentTimeRef.current, playingRef.current);
      return;
    }
    setPlaying(false);
    setError('Could not play this audio preview.');
    setStatus('error');
  }, [isExpiringOrExpired, refreshSignedUrlOnce]);

  return {
    audioRef,
    src,
    status,
    error,
    playing,
    currentTime,
    duration,
    playbackRate,
    play,
    pause,
    togglePlay,
    seekTo,
    skipBy,
    setPlaybackRate,
    retry,
    audioEventHandlers: {
      onPlay,
      onPause,
      onEnded,
      onTimeUpdate,
      onLoadedMetadata,
      onDurationChange,
      onError,
    },
  };
}
