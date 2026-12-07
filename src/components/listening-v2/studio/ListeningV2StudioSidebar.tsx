import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { toast } from '@/components/modern';
import type {
  ListeningV2Part,
  ListeningV2PartAudio,
  ListeningV2PartNumber,
  ListeningV2TranscriptSegment,
} from '../../../types/listeningV2.types';
import {
  findTranscriptEvidence,
  formatTranscriptTimestamp,
} from '../../../services/listening-v2/listeningV2TranscriptEvidence';
import type { ListeningV2PatchOptions } from './listeningV2Studio.types';
import { nextStudioId } from './listeningV2StudioFactories';
import type { UseDraftAudioPreviewResult } from './useDraftAudioPreview';
import './listeningV2StudioSidebar.css';

const SPEED_STEPS = [1, 1.25, 1.5, 0.75] as const;
const WAIT_TIME_PRESETS = [0, 2, 5, 10] as const;
const PLAY_LIMIT_PRESETS = [1, 2, 3] as const;

export function formatAudioClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function clampOptionalInt(raw: string, min: number, max: number): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedText(text: string, tokens: readonly string[]): React.ReactNode {
  const cleaned = tokens.filter((t) => t.trim().length > 0);
  if (cleaned.length === 0) return text;
  const pattern = new RegExp(`(${cleaned.map(escapeRegExp).join('|')})`, 'gi');
  const parts = text.split(pattern);
  if (parts.length <= 1) return text;
  return parts.map((piece, idx) =>
    idx % 2 === 1 ? (
      <mark key={`${idx}-${piece}`} className="lisv2-tr-highlight">
        {piece}
      </mark>
    ) : (
      <React.Fragment key={`${idx}-${piece}`}>{piece}</React.Fragment>
    ),
  );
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

export interface ListeningV2StudioSidebarProps {
  readonly part: ListeningV2Part;
  readonly scopeMode?: 'full-test' | 'part';
  readonly ieltsPartType?: ListeningV2PartNumber;
  readonly onChangeIeltsPartType?: (partType: ListeningV2PartNumber) => void;
  readonly player: UseDraftAudioPreviewResult;
  readonly editingLocked?: boolean;
  readonly initialSearchQuery?: string;
  readonly searchTriggerToken?: number;
  readonly onCollapseSidebar: () => void;
  readonly onRequestChooseAudio: () => void;
  readonly onUpdatePart: (
    updater: (part: ListeningV2Part) => ListeningV2Part,
    options?: ListeningV2PatchOptions,
  ) => void;
  readonly onOpenTranscriptImport?: () => void;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
}

function SidebarAudioOptions({
  part,
  scopeMode,
  ieltsPartType,
  onChangeIeltsPartType,
  hasAttachedAudio,
  isSyncing,
  editingLocked,
  onClose,
  onRequestChooseAudio,
  onUpdateAudioSettings,
  onRemoveAudio,
}: {
  part: ListeningV2Part;
  scopeMode: 'full-test' | 'part';
  ieltsPartType?: ListeningV2PartNumber;
  onChangeIeltsPartType?: (partType: ListeningV2PartNumber) => void;
  hasAttachedAudio: boolean;
  isSyncing: boolean;
  editingLocked: boolean;
  onClose: () => void;
  onRequestChooseAudio: () => void;
  onUpdateAudioSettings: (patch: Partial<ListeningV2PartAudio>, options?: ListeningV2PatchOptions) => void;
  onRemoveAudio: () => void;
}) {
  return (
    <div
      className="lisv2-sb-audio-opts"
      role="region"
      aria-label={`Part ${part.partNumber} audio settings`}
      data-testid="lisv2-audio-settings-popover"
    >
      {scopeMode === 'part' && onChangeIeltsPartType && (
        <div className="lisv2-sb-opt-field">
          <label htmlFor="lisv2-ribbon-ielts-part-type">IELTS Part Type</label>
          <select
            id="lisv2-ribbon-ielts-part-type"
            aria-label="IELTS Part Type"
            className="lisv2-sb-opt-select"
            disabled={editingLocked}
            value={ieltsPartType ?? 1}
            onChange={(event) =>
              onChangeIeltsPartType(Number(event.target.value) as ListeningV2PartNumber)
            }
          >
            <option value={1}>Part 1 — Everyday Conversation</option>
            <option value={2}>Part 2 — Everyday Monologue</option>
            <option value={3}>Part 3 — Academic Discussion</option>
            <option value={4}>Part 4 — Academic Lecture</option>
          </select>
        </div>
      )}

      <div className="lisv2-sb-opt-grid">
        <div className="lisv2-sb-opt-field">
          <label htmlFor={`lisv2-ribbon-wait-${part.partNumber}`}>Lead-in delay (0–60s)</label>
          <input
            id={`lisv2-ribbon-wait-${part.partNumber}`}
            type="number"
            min={0}
            max={60}
            disabled={editingLocked}
            className="lisv2-sb-opt-input"
            value={part.audio?.waitTimeBefore ?? ''}
            onChange={(event) =>
              onUpdateAudioSettings(
                { waitTimeBefore: clampOptionalInt(event.target.value, 0, 60) },
                { coalesceKey: `part:${part.partId}:audio:waitTimeBefore`, label: 'Updated lead-in delay' },
              )
            }
          />
          <div className="lisv2-sb-preset-row">
            {WAIT_TIME_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="lisv2-sb-preset-btn"
                disabled={editingLocked}
                aria-pressed={part.audio?.waitTimeBefore === preset}
                onClick={() => onUpdateAudioSettings({ waitTimeBefore: preset })}
              >
                {preset}s
              </button>
            ))}
          </div>
        </div>

        <div className="lisv2-sb-opt-field">
          <label htmlFor={`lisv2-ribbon-limit-${part.partNumber}`}>Max plays (1–10)</label>
          <input
            id={`lisv2-ribbon-limit-${part.partNumber}`}
            type="number"
            min={1}
            max={10}
            disabled={editingLocked}
            className="lisv2-sb-opt-input"
            value={part.audio?.playLimit ?? ''}
            onChange={(event) =>
              onUpdateAudioSettings(
                { playLimit: clampOptionalInt(event.target.value, 1, 10) },
                { coalesceKey: `part:${part.partId}:audio:playLimit`, label: 'Updated max plays' },
              )
            }
          />
          <div className="lisv2-sb-preset-row">
            {PLAY_LIMIT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="lisv2-sb-preset-btn"
                disabled={editingLocked}
                aria-pressed={part.audio?.playLimit === preset}
                onClick={() => onUpdateAudioSettings({ playLimit: preset })}
              >
                {preset}×
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="lisv2-sb-opt-footer">
        <button
          type="button"
          className="lisv2-soft-btn is-xs is-primary"
          disabled={isSyncing || editingLocked}
          onClick={() => {
            onClose();
            onRequestChooseAudio();
          }}
        >
          {hasAttachedAudio ? 'Change Recording' : 'Attach Recording'}
        </button>

        {(hasAttachedAudio || Boolean(part.audio)) && (
          <button
            type="button"
            className="lisv2-soft-btn is-xs is-danger"
            disabled={isSyncing || editingLocked}
            onClick={onRemoveAudio}
          >
            Remove Audio
          </button>
        )}
      </div>
    </div>
  );
}

function SidebarTranscriptSection({
  part,
  editingLocked,
  initialSearchQuery = '',
  searchTriggerToken,
  onSeekAudio,
  onUpdatePart,
  onOpenTranscriptImport,
}: {
  part: ListeningV2Part;
  editingLocked: boolean;
  initialSearchQuery?: string;
  searchTriggerToken?: number;
  onSeekAudio?: (seconds: number) => void;
  onUpdatePart: (updater: (part: ListeningV2Part) => ListeningV2Part, options?: ListeningV2PatchOptions) => void;
  onOpenTranscriptImport?: () => void;
}) {
  const [mode, setMode] = useState<'view' | 'edit'>('view');
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const tabIdPrefix = useId();
  const viewTabRef = useRef<HTMLButtonElement | null>(null);
  const editTabRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastSeekTokenRef = useRef<number>(0);

  useEffect(() => {
    setSearchQuery(initialSearchQuery);
    setMode('view');
  }, [initialSearchQuery, searchTriggerToken]);

  const transcript = useMemo(() => part.transcript ?? [], [part.transcript]);
  const evidenceHits = useMemo(
    () => findTranscriptEvidence(transcript, searchQuery, { maxResults: Math.max(transcript.length, 8) }),
    [searchQuery, transcript],
  );
  const hitBySegmentId = useMemo(() => {
    const map = new Map<string, (typeof evidenceHits)[number]>();
    for (const hit of evidenceHits) map.set(hit.segmentId, hit);
    return map;
  }, [evidenceHits]);

  // Wait for the requested query and View panel to commit before using the match.
  useEffect(() => {
    if (!searchTriggerToken || searchTriggerToken === lastSeekTokenRef.current
      || mode !== 'view' || searchQuery !== initialSearchQuery) return;
    lastSeekTokenRef.current = searchTriggerToken;
    const firstHit = evidenceHits[0];
    if (!firstHit) return;
    const matchedSeg = transcript.find((s) => s.segmentId === firstHit.segmentId);
    if (matchedSeg) onSeekAudio?.(matchedSeg.startSeconds);
    const match = Array.from(listRef.current?.children ?? [])
      .find((el) => el.getAttribute('data-segment-id') === firstHit.segmentId);
    match?.scrollIntoView?.({ block: 'nearest' });
  }, [evidenceHits, initialSearchQuery, mode, onSeekAudio, searchQuery, searchTriggerToken, transcript]);

  const trimmedQuery = searchQuery.trim();

  const handleAddSegment = () => {
    if (editingLocked) return;
    const lastStart = transcript.length > 0 ? transcript[transcript.length - 1]!.startSeconds : -15;
    const nextSeg: ListeningV2TranscriptSegment = {
      segmentId: nextStudioId('seg'),
      startSeconds: Math.max(0, lastStart + 15),
      speaker: 'Speaker',
      text: '',
    };
    onUpdatePart(
      (current) => ({ ...current, transcript: [...(current.transcript ?? []), nextSeg] }),
      { label: 'Added transcript segment' },
    );
    setMode('edit');
  };

  return (
    <section
      className="lisv2-sb-transcript"
      aria-label={`Part ${part.partNumber} Transcript`}
      data-testid="lisv2-transcript-drawer"
    >
      <div className="lisv2-sb-tr-head">
        <div className="lisv2-sb-row">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <div
              className="lisv2-soft-seg"
              role="tablist"
              aria-label="Transcript mode"
              onKeyDown={(event) => {
                if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                  event.preventDefault();
                  const next = mode === 'view' ? 'edit' : 'view';
                  setMode(next);
                  (next === 'view' ? viewTabRef.current : editTabRef.current)?.focus();
                } else if (event.key === 'Home') {
                  event.preventDefault();
                  setMode('view');
                  viewTabRef.current?.focus();
                } else if (event.key === 'End') {
                  event.preventDefault();
                  setMode('edit');
                  editTabRef.current?.focus();
                }
              }}
            >
              <button
                ref={viewTabRef}
                id={`${tabIdPrefix}-tab-view`}
                type="button"
                role="tab"
                aria-selected={mode === 'view'}
                aria-controls={`${tabIdPrefix}-panel`}
                tabIndex={mode === 'view' ? 0 : -1}
                className="lisv2-soft-seg-btn"
                onClick={() => setMode('view')}
              >
                View
              </button>
              <button
                ref={editTabRef}
                id={`${tabIdPrefix}-tab-edit`}
                type="button"
                role="tab"
                aria-selected={mode === 'edit'}
                aria-controls={`${tabIdPrefix}-panel`}
                tabIndex={mode === 'edit' ? 0 : -1}
                className="lisv2-soft-seg-btn"
                onClick={() => setMode('edit')}
              >
                Edit
              </button>
            </div>
            <span className="lisv2-sb-tr-count" data-testid="lisv2-transcript-count">
              ({transcript.length})
            </span>
          </div>

          <div className="lisv2-sb-audio-link-group">
            {onOpenTranscriptImport && (
              <button
                type="button"
                className="lisv2-soft-btn is-xs"
                data-testid="lisv2-open-transcript-import-btn"
                disabled={editingLocked}
                onClick={onOpenTranscriptImport}
              >
                Import
              </button>
            )}
            <button
              type="button"
              className="lisv2-soft-btn is-xs"
              aria-label="Add Segment"
              title="Add transcript segment"
              disabled={editingLocked}
              onClick={handleAddSegment}
            >
              +
            </button>
          </div>
        </div>

        <input
          type="search"
          className="lisv2-sb-search"
          aria-label="Search transcript"
          placeholder="Search transcript…"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
        />
      </div>

      <div
        ref={listRef}
        id={`${tabIdPrefix}-panel`}
        role="tabpanel"
        aria-labelledby={mode === 'view' ? `${tabIdPrefix}-tab-view` : `${tabIdPrefix}-tab-edit`}
        className="lisv2-sb-tr-list"
      >
        {mode === 'view' ? (
          transcript.length === 0 ? (
            <p className="lisv2-tr-empty">
              Transcript is optional. Click Import or + to add segments.
            </p>
          ) : trimmedQuery && evidenceHits.length === 0 ? (
            <p className="lisv2-tr-empty" role="status">No matching transcript lines found.</p>
          ) : (
            transcript.map((seg) => {
              const hit = hitBySegmentId.get(seg.segmentId);
              const timestamp = formatTranscriptTimestamp(seg.startSeconds);
              return (
                <article
                  key={seg.segmentId}
                  className="lisv2-tr-entry"
                  data-segment-id={seg.segmentId}
                  data-match={String(Boolean(hit))}
                  data-testid={`lisv2-transcript-seg-${seg.segmentId}`}
                >
                  <div className="lisv2-tr-meta">
                    <div className="lisv2-tr-meta-left">
                      <span className="lisv2-tr-speaker">{seg.speaker || 'Speaker'}</span>
                      {hit && <span className="lisv2-tr-match-badge">{hit.label}</span>}
                    </div>
                    <button
                      type="button"
                      className="lisv2-tr-seek"
                      aria-label={`Seek audio to ${timestamp}`}
                      disabled={!onSeekAudio}
                      onClick={() => onSeekAudio?.(seg.startSeconds)}
                    >
                      {timestamp}
                    </button>
                  </div>
                  <p className="lisv2-tr-text">
                    {hit
                      ? renderHighlightedText(
                          seg.text,
                          hit.matchKind === 'exact' ? [trimmedQuery, ...hit.matchedTokens] : hit.matchedTokens,
                        )
                      : seg.text}
                  </p>
                </article>
              );
            })
          )
        ) : transcript.length === 0 ? (
          <p className="lisv2-tr-empty">No transcript segments yet. Click + to create the first line.</p>
        ) : (
          transcript.map((seg) => (
            <div
              key={seg.segmentId}
              className="lisv2-tr-entry"
              data-testid={`lisv2-transcript-edit-${seg.segmentId}`}
            >
              <div className="lisv2-tr-edit-row">
                <input
                  type="number"
                  min={0}
                  disabled={editingLocked}
                  className="lisv2-tr-edit-sec"
                  aria-label="Segment start seconds"
                  value={seg.startSeconds}
                  onChange={(event) => {
                    const val = Math.max(0, Number(event.target.value) || 0);
                    onUpdatePart(
                      (current) => ({
                        ...current,
                        transcript: (current.transcript ?? []).map((s) =>
                          s.segmentId === seg.segmentId ? { ...s, startSeconds: val } : s,
                        ),
                      }),
                      { coalesceKey: `transcript:${seg.segmentId}:startSeconds` },
                    );
                  }}
                />
                <input
                  type="text"
                  disabled={editingLocked}
                  className="lisv2-tr-edit-speaker"
                  aria-label="Segment speaker"
                  placeholder="Speaker"
                  value={seg.speaker ?? ''}
                  onChange={(event) => {
                    const val = event.target.value;
                    onUpdatePart(
                      (current) => ({
                        ...current,
                        transcript: (current.transcript ?? []).map((s) =>
                          s.segmentId === seg.segmentId ? { ...s, speaker: val } : s,
                        ),
                      }),
                      { coalesceKey: `transcript:${seg.segmentId}:speaker` },
                    );
                  }}
                />
                <button
                  type="button"
                  className="lisv2-soft-btn is-xs is-danger"
                  disabled={editingLocked}
                  aria-label="Remove segment"
                  onClick={() => {
                    onUpdatePart(
                      (current) => ({
                        ...current,
                        transcript: (current.transcript ?? []).filter((s) => s.segmentId !== seg.segmentId),
                      }),
                      { label: 'Removed transcript segment' },
                    );
                    toast.info('Removed transcript segment · Ctrl+Z to undo');
                  }}
                >
                  ×
                </button>
              </div>
              <textarea
                rows={2}
                disabled={editingLocked}
                className="lisv2-tr-edit-text"
                aria-label="Segment spoken text"
                placeholder="Spoken text…"
                value={seg.text}
                onChange={(event) => {
                  const val = event.target.value;
                  onUpdatePart(
                    (current) => ({
                      ...current,
                      transcript: (current.transcript ?? []).map((s) =>
                        s.segmentId === seg.segmentId ? { ...s, text: val } : s,
                      ),
                    }),
                    { coalesceKey: `transcript:${seg.segmentId}:text` },
                  );
                }}
              />
            </div>
          ))
        )}
      </div>
    </section>
  );
}

export const ListeningV2StudioSidebar: React.FC<ListeningV2StudioSidebarProps> = ({
  part,
  scopeMode = 'full-test',
  ieltsPartType,
  onChangeIeltsPartType,
  player,
  editingLocked = false,
  initialSearchQuery,
  searchTriggerToken,
  onCollapseSidebar,
  onRequestChooseAudio,
  onUpdatePart,
  onOpenTranscriptImport,
  onTrackAction,
}) => {
  const [optionsOpen, setOptionsOpen] = useState(false);

  const hasAttachedAudio = Boolean(
    part.audio?.audioUrl?.trim()
    || part.audio?.streamUrl?.trim()
    || part.audio?.assetId?.trim()
    || part.audio?.externalAudio?.assetId?.trim(),
  );
  const isPlayable = player.status === 'ready' && Boolean(player.src);
  const isSyncing = player.status === 'syncing';
  const maxDuration = Math.max(player.duration, player.currentTime, 0);
  const displayFilename = useMemo(() => resolveAudioDisplayFilename(part), [part]);

  const cyclePlaybackRate = () => {
    const idx = SPEED_STEPS.indexOf(player.playbackRate as (typeof SPEED_STEPS)[number]);
    const nextRate = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length] ?? 1;
    player.setPlaybackRate(nextRate);
  };

  const updateAudioSettings = (patch: Partial<ListeningV2PartAudio>, options?: ListeningV2PatchOptions) => {
    onUpdatePart(
      (current) => ({
        ...current,
        audio: { audioUrl: current.audio?.audioUrl ?? '', ...current.audio, ...patch },
      }),
      options,
    );
  };

  const handleRemoveAudio = () => {
    setOptionsOpen(false);
    onUpdatePart((current) => ({ ...current, audio: undefined }), {
      barrier: true,
      label: 'Removed part audio',
    });
    onTrackAction?.('listeningV2StudioRemovePartAudio', { partNumber: part.partNumber });
    toast.success(`Part ${part.partNumber} audio removed.`);
  };

  return (
    <aside
      id="lisv2-audio-transcript-sidebar"
      className="lisv2-amb-sidebar"
      aria-label="Part Audio and Transcript"
      data-testid="lisv2-studio-sidebar"
    >
      <div className="lisv2-sb-top">
        <span className="lisv2-sb-eyebrow">Audio &amp; Transcript</span>
        <button
          type="button"
          className="lisv2-soft-btn is-xs"
          aria-label="Hide sidebar"
          aria-expanded
          aria-controls="lisv2-audio-transcript-sidebar"
          title="Collapse sidebar for wide tables or maps"
          data-testid="lisv2-toggle-sidebar-btn"
          onClick={onCollapseSidebar}
        >
          ◧
        </button>
      </div>

      <section
        className="lisv2-sb-audio"
        aria-label={`Part ${part.partNumber} audio player`}
        data-testid="lisv2-part-audio-ribbon"
      >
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
            disabled={isSyncing || editingLocked}
            onClick={() => {
              setOptionsOpen(false);
              onRequestChooseAudio();
            }}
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
              type="button"
              className="lisv2-soft-btn is-xs"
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
              onClick={() => {
                setOptionsOpen(false);
                onRequestChooseAudio();
              }}
            >
              {hasAttachedAudio ? 'Replace' : 'Attach'}
            </button>
          </div>
        </div>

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

        {optionsOpen && (
          <SidebarAudioOptions
            part={part}
            scopeMode={scopeMode}
            ieltsPartType={ieltsPartType}
            onChangeIeltsPartType={onChangeIeltsPartType}
            hasAttachedAudio={hasAttachedAudio}
            isSyncing={isSyncing}
            editingLocked={editingLocked}
            onClose={() => setOptionsOpen(false)}
            onRequestChooseAudio={onRequestChooseAudio}
            onUpdateAudioSettings={updateAudioSettings}
            onRemoveAudio={handleRemoveAudio}
          />
        )}
      </section>

      <SidebarTranscriptSection
        key={part.partId}
        part={part}
        editingLocked={editingLocked}
        initialSearchQuery={initialSearchQuery}
        searchTriggerToken={searchTriggerToken}
        onSeekAudio={isPlayable ? player.seekTo : undefined}
        onUpdatePart={onUpdatePart}
        onOpenTranscriptImport={onOpenTranscriptImport}
      />
    </aside>
  );
};

export interface ListeningV2MiniAudioStripProps {
  readonly part: ListeningV2Part;
  readonly player: UseDraftAudioPreviewResult;
  readonly onExpandSidebar: () => void;
}

export const ListeningV2MiniAudioStrip: React.FC<ListeningV2MiniAudioStripProps> = ({
  part,
  player,
  onExpandSidebar,
}) => {
  const isPlayable = player.status === 'ready' && Boolean(player.src);
  const transcriptCount = part.transcript?.length ?? 0;

  return (
    <div
      className="lisv2-amb-mini-strip"
      aria-label={`Part ${part.partNumber} compact audio controls`}
      data-testid="lisv2-mini-audio-strip"
    >
      <button
        type="button"
        className="lisv2-sb-play"
        aria-label={player.playing ? 'Pause audio' : 'Play audio'}
        disabled={!isPlayable}
        onClick={() => void player.togglePlay()}
      >
        {player.playing ? '❚❚' : '▶'}
      </button>
      <span className="lisv2-sb-time">
        {formatAudioClock(player.currentTime)} / {formatAudioClock(player.duration)}
      </span>
      <span className="lisv2-amb-mini-label">Part {part.partNumber} Audio</span>
      <div className="lisv2-amb-mini-actions">
        <button
          type="button"
          className="lisv2-soft-btn is-xs"
          data-testid="lisv2-show-sidebar-btn"
          aria-expanded={false}
          aria-controls="lisv2-audio-transcript-sidebar"
          onClick={onExpandSidebar}
        >
          Show Transcript ({transcriptCount})
        </button>
      </div>
    </div>
  );
};
