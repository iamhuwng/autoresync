import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ListeningV2Part, ListeningV2TranscriptSegment } from '../../../types/listeningV2.types';
import {
  findTranscriptEvidence,
  formatTranscriptTimestamp,
  type ListeningV2TranscriptEvidenceHit,
} from '../../../services/listening-v2/listeningV2TranscriptEvidence';
import { toast } from '@/components/modern';
import type { ListeningV2StudioSidebarProps } from './ListeningV2StudioSidebar';
import { nextStudioId } from './listeningV2StudioFactories';

type TranscriptMode = 'view' | 'edit';
type UpdatePart = ListeningV2StudioSidebarProps['onUpdatePart'];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedText(text: string, tokens: readonly string[]): ReactNode {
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
      <Fragment key={`${idx}-${piece}`}>{piece}</Fragment>
    ),
  );
}


function TranscriptHeader({
  mode, setMode, searchQuery, setSearchQuery, tabIdPrefix, count, editingLocked, onOpenTranscriptImport, handleAddSegment,
}: {
  mode: TranscriptMode;
  setMode: (mode: TranscriptMode) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  tabIdPrefix: string;
  count: number;
  editingLocked: boolean;
  onOpenTranscriptImport?: () => void;
  handleAddSegment: () => void;
}) {
  const viewTabRef = useRef<HTMLButtonElement | null>(null);
  const editTabRef = useRef<HTMLButtonElement | null>(null);
  return (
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
            ({count})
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
  );
}

function TranscriptViewedLines({ transcript, query, hitBySegmentId, onSeekAudio }: {
  transcript: readonly ListeningV2TranscriptSegment[];
  query: string;
  hitBySegmentId: ReadonlyMap<string, ListeningV2TranscriptEvidenceHit>;
  onSeekAudio?: (seconds: number) => void;
}) {
  if (!transcript.length) {
    return <p className="lisv2-tr-empty">Transcript is optional. Click Import or + to add segments.</p>;
  }
  const trimmedQuery = query.trim();
  if (trimmedQuery && !hitBySegmentId.size) {
    return <p className="lisv2-tr-empty" role="status">No matching transcript lines found.</p>;
  }
  return transcript.map((seg) => {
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
  });
}

function TranscriptEditLine({ segment, editingLocked, onUpdatePart }: {
  segment: ListeningV2TranscriptSegment;
  editingLocked: boolean;
  onUpdatePart: UpdatePart;
}) {
  const update = <Field extends 'startSeconds' | 'speaker' | 'text'>(field: Field, value: ListeningV2TranscriptSegment[Field]) => {
    onUpdatePart(
      (current) => ({
        ...current,
        transcript: (current.transcript ?? []).map((line) =>
          line.segmentId === segment.segmentId ? { ...line, [field]: value } : line,
        ),
      }),
      { coalesceKey: `transcript:${segment.segmentId}:${field}` },
    );
  };
  const remove = () => {
    onUpdatePart(
      (current) => ({ ...current, transcript: (current.transcript ?? []).filter((line) => line.segmentId !== segment.segmentId) }),
      { label: 'Removed transcript segment' },
    );
    toast.info('Removed transcript segment · Ctrl+Z to undo');
  };
  return (
    <div className="lisv2-tr-entry" data-testid={`lisv2-transcript-edit-${segment.segmentId}`}>
      <div className="lisv2-tr-edit-row">
        <input type="number" min={0} disabled={editingLocked} className="lisv2-tr-edit-sec"
          aria-label="Segment start seconds" value={segment.startSeconds}
          onChange={(event) => update('startSeconds', Math.max(0, Number(event.target.value) || 0))} />
        <input type="text" disabled={editingLocked} className="lisv2-tr-edit-speaker"
          aria-label="Segment speaker" placeholder="Speaker" value={segment.speaker ?? ''}
          onChange={(event) => update('speaker', event.target.value)} />
        <button type="button" className="lisv2-soft-btn is-xs is-danger" disabled={editingLocked}
          aria-label="Remove segment" onClick={remove}>×</button>
      </div>
      <textarea rows={2} disabled={editingLocked} className="lisv2-tr-edit-text"
        aria-label="Segment spoken text" placeholder="Spoken text…" value={segment.text}
        onChange={(event) => update('text', event.target.value)} />
    </div>
  );
}

export function SidebarTranscriptSection({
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
  onUpdatePart: UpdatePart;
  onOpenTranscriptImport?: () => void;
}) {
  const [mode, setMode] = useState<'view' | 'edit'>('view');
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const tabIdPrefix = useId();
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
    <section className="lisv2-sb-transcript" aria-label={`Part ${part.partNumber} Transcript`} data-testid="lisv2-transcript-drawer">
      <TranscriptHeader
        mode={mode}
        setMode={setMode}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        tabIdPrefix={tabIdPrefix}
        count={transcript.length}
        editingLocked={editingLocked}
        onOpenTranscriptImport={onOpenTranscriptImport}
        handleAddSegment={handleAddSegment}
      />
      <div ref={listRef} id={`${tabIdPrefix}-panel`} role="tabpanel" aria-labelledby={`${tabIdPrefix}-tab-${mode}`} className="lisv2-sb-tr-list">
        {mode === 'view' ? (
          <TranscriptViewedLines transcript={transcript} query={searchQuery} hitBySegmentId={hitBySegmentId} onSeekAudio={onSeekAudio} />
        ) : transcript.length === 0 ? (
          <p className="lisv2-tr-empty">No transcript segments yet. Click + to create the first line.</p>
        ) : transcript.map((segment) => (
          <TranscriptEditLine key={segment.segmentId} segment={segment} editingLocked={editingLocked} onUpdatePart={onUpdatePart} />
        ))}
      </div>
    </section>
  );
}
