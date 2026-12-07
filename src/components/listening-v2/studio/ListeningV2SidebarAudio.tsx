import { useEffect, useRef, useState } from 'react';
import type { ListeningV2Part } from '../../../types/listeningV2.types';
import { SidebarAudioOptions } from './ListeningV2SidebarAudioSettings';
import type { ListeningV2StudioSidebarProps } from './ListeningV2StudioSidebar';

const SPEED_STEPS = [1, 1.25, 1.5, 0.75] as const;

export function formatAudioClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function resolveAudioDisplayFilename(part: ListeningV2Part): { readonly base: string; readonly ext: string } | null {
  const audio = part.audio;
  if (!audio) return null;
  const rawUrl = audio.audioUrl?.trim() || audio.streamUrl?.trim() || '';
  const candidate = rawUrl ? rawUrl.split('?')[0]?.split('/').pop()?.trim() || '' : '';
  if (!candidate) {
    if (audio.externalAudio?.assetId?.trim()) {
      return { base: 'External library recording', ext: '' };
    }
    if (audio.assetId?.trim()) {
      return { base: 'Attached part recording', ext: '' };
    }
    return null;
  }
  const decoded = (() => {
    try {
      return decodeURIComponent(candidate);
    } catch {
      return candidate;
    }
  })();
  const dotIdx = decoded.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < decoded.length - 1 && decoded.length - dotIdx <= 6) {
    return { base: decoded.slice(0, dotIdx), ext: decoded.slice(dotIdx) };
  }
  return { base: decoded, ext: '' };
}


type AudioSectionProps = Pick<ListeningV2StudioSidebarProps,
  'part' | 'scopeMode' | 'ieltsPartType' | 'onChangeIeltsPartType' | 'player' | 'onRequestChooseAudio' | 'onUpdatePart' | 'onTrackAction'
> & { editingLocked: boolean };

function AudioPlayback({ part, player, editingLocked, onRequestChooseAudio }: {
  part: ListeningV2Part;
  player: AudioSectionProps['player'];
  editingLocked: boolean;
  onRequestChooseAudio: () => void;
}) {
  const isPlayable = player.status === 'ready' && Boolean(player.src);
  const maxDuration = Math.max(player.duration, player.currentTime, 0);
  const displayFilename = resolveAudioDisplayFilename(part);
  return (
    <>
      <div className="lisv2-sb-row">
        <span className="lisv2-sb-eyebrow">Part {part.partNumber} Audio</span>
        <span className="lisv2-sb-time" data-testid="lisv2-audio-ribbon-time">
          {formatAudioClock(player.currentTime)} / {formatAudioClock(player.duration)}
        </span>
      </div>

      <div className="lisv2-sb-row">
        {displayFilename ? (
          <span
            className="lisv2-sb-filename"
            title={`${displayFilename.base}${displayFilename.ext}`}
          >
            <span>{displayFilename.base}</span>
            {displayFilename.ext}
          </span>
        ) : (
          <span className="lisv2-sb-filename is-empty">No audio attached</span>
        )}
      </div>

      {player.status === 'empty' ? (
        <button
          type="button"
          className="lisv2-soft-btn is-xs is-primary"
          data-testid="lisv2-ribbon-choose-audio-btn"
          aria-label={`Choose audio for Part ${part.partNumber}`}
          disabled={editingLocked}
          onClick={onRequestChooseAudio}
        >
          Choose Part {part.partNumber} Audio
        </button>
      ) : (
        <div className="lisv2-sb-transport">
          <button
            type="button"
            className="lisv2-sb-play"
            aria-label={player.playing ? 'Pause audio' : 'Play audio'}
            disabled={!isPlayable}
            onClick={() => void player.togglePlay()}
          >
            {player.playing ? '❚❚' : '▶'}
          </button>
          <input
            type="range"
            className="lisv2-sb-scrub"
            aria-label={`Part ${part.partNumber} audio timeline`}
            min={0}
            max={maxDuration > 0 ? maxDuration : 100}
            step={0.5}
            value={Math.min(player.currentTime, maxDuration > 0 ? maxDuration : 100)}
            disabled={!isPlayable}
            onChange={(event) => void player.seekTo(Number(event.target.value))}
          />
        </div>
      )}
    </>
  );
}

function AudioStatus({ player }: Pick<AudioSectionProps, 'player'>) {
  const isSyncing = player.status === 'syncing';
  return (
    <>
      {isSyncing && (
        <span
          className="lisv2-sb-status"
          data-tone="syncing"
          role="status"
          data-testid="lisv2-audio-syncing-lock"
        >
          Syncing audio…
        </span>
      )}
      {player.status === 'loading' && (
        <span className="lisv2-sb-status" role="status">
          Loading audio…
        </span>
      )}
      {player.status === 'unavailable' && (
        <span className="lisv2-sb-status">External audio unavailable</span>
      )}
      {player.status === 'error' && (
        <span className="lisv2-sb-status" data-tone="error" role="alert">
          <span>{player.error ?? 'Audio unavailable'}</span>
          <button type="button" className="lisv2-soft-btn is-xs" onClick={player.retry}>
            Retry
          </button>
        </span>
      )}
    </>
  );
}

export function SidebarAudioSection(props: AudioSectionProps) {
  const { part, player, editingLocked, onRequestChooseAudio } = props;
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsBtnRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { setOptionsOpen(false); }, [part.partId]);

  const hasAttachedAudio = Boolean(
    part.audio?.audioUrl?.trim()
    || part.audio?.streamUrl?.trim()
    || part.audio?.assetId?.trim()
    || part.audio?.externalAudio?.assetId?.trim(),
  );
  const isPlayable = player.status === 'ready' && Boolean(player.src);
  const isSyncing = player.status === 'syncing';
  const cyclePlaybackRate = () => {
    const idx = SPEED_STEPS.indexOf(player.playbackRate as (typeof SPEED_STEPS)[number]);
    player.setPlaybackRate(SPEED_STEPS[(idx + 1) % SPEED_STEPS.length] ?? 1);
  };
  const chooseAudio = () => {
    setOptionsOpen(false);
    onRequestChooseAudio();
  };

  return (
    <section className="lisv2-sb-audio" aria-label={`Part ${part.partNumber} audio player`} data-testid="lisv2-part-audio-ribbon">
      <AudioPlayback part={part} player={player} editingLocked={editingLocked} onRequestChooseAudio={chooseAudio} />
      <div className="lisv2-sb-audio-links">
        <div className="lisv2-sb-audio-link-group">
          <button
            type="button"
            className="lisv2-soft-btn is-xs"
            aria-label="Rewind 5 seconds"
            disabled={!isPlayable}
            onClick={() => void player.skipBy(-5)}
          >
            −5s
          </button>
          <button
            type="button"
            className="lisv2-soft-btn is-xs"
            aria-label={`Playback speed ${player.playbackRate}x`}
            disabled={!isPlayable}
            onClick={cyclePlaybackRate}
          >
            {player.playbackRate}×
          </button>
        </div>

        <div className="lisv2-sb-audio-link-group">
          <button
            ref={optionsBtnRef}
            type="button"
            className="lisv2-soft-btn is-xs"
            aria-haspopup="dialog"
            aria-expanded={optionsOpen}
            data-active={String(optionsOpen)}
            data-testid="lisv2-audio-settings-btn"
            onClick={() => setOptionsOpen((prev) => !prev)}
          >
            Options
          </button>
          <button
            type="button"
            className="lisv2-soft-btn is-xs"
            disabled={isSyncing || editingLocked}
            onClick={chooseAudio}
          >
            {hasAttachedAudio ? 'Replace' : 'Attach'}
          </button>
        </div>
      </div>
      <AudioStatus player={player} />
      <SidebarAudioOptions {...props} isSyncing={isSyncing} open={optionsOpen} anchorEl={optionsBtnRef.current}
        hasAttachedAudio={hasAttachedAudio} onClose={() => setOptionsOpen(false)} />
    </section>
  );
}
