import React, { useState } from 'react';
import type {
  ListeningV2Part,
  ListeningV2PartAudio,
  ListeningV2PartNumber,
  ListeningV2TranscriptSegment,
} from '../../../types/listeningV2.types';
import { nextStudioId } from './listeningV2StudioFactories';

export interface ListeningV2AudioScriptDeskProps {
  readonly part: ListeningV2Part;
  readonly scopeMode?: 'full-test' | 'part';
  readonly ieltsPartType?: ListeningV2PartNumber;
  readonly onChangeIeltsPartType?: (partType: ListeningV2PartNumber) => void;
  readonly audioSyncing?: boolean;
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
  readonly onUpdatePart: (updater: (part: ListeningV2Part) => ListeningV2Part) => void;
  readonly onOpenTranscriptImport?: () => void;
  readonly renderExternalAudioChooser?: (props: {
    partId: string;
    partNumber: ListeningV2Part['partNumber'];
    value?: ListeningV2PartAudio;
    onChange: (audio: ListeningV2PartAudio | undefined) => void;
  }) => React.ReactNode;
}

export const ListeningV2AudioScriptDesk: React.FC<ListeningV2AudioScriptDeskProps> = ({
  part,
  scopeMode = 'full-test',
  ieltsPartType,
  onChangeIeltsPartType,
  audioSyncing = false,
  collapsed,
  onToggleCollapse,
  onUpdatePart,
  onOpenTranscriptImport,
  renderExternalAudioChooser,
}) => {
  const [scriptOpen, setScriptOpen] = useState(false);

  if (collapsed) {
    return (
      <aside className="lisv2-studio-desk" data-collapsed="true" aria-label="Part audio and script">
        <button
          type="button"
          className="lisv2-studio-btn"
          aria-label="Expand audio and script desk"
          onClick={onToggleCollapse}
        >
          →
        </button>
      </aside>
    );
  }

  const audioUrl = part.audio?.audioUrl ?? '';
  const transcript = part.transcript ?? [];

  const updateAudio = (patch: Partial<ListeningV2PartAudio>) => {
    onUpdatePart((current) => ({
      ...current,
      audio: {
        audioUrl: current.audio?.audioUrl ?? '',
        ...current.audio,
        ...patch,
      },
    }));
  };

  const addSegment = () => {
    const nextSeg: ListeningV2TranscriptSegment = {
      segmentId: nextStudioId('seg'),
      startSeconds: transcript.length * 15,
      speaker: 'Speaker',
      text: '',
    };
    onUpdatePart((current) => ({
      ...current,
      transcript: [...(current.transcript ?? []), nextSeg],
    }));
  };

  return (
    <aside className="lisv2-studio-desk" data-collapsed="false" aria-label="Part audio and script">
      <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
        <strong>Part {part.partNumber} Audio &amp; Script</strong>
        <button
          type="button"
          className="lisv2-studio-btn"
          aria-label="Collapse audio and script desk"
          onClick={onToggleCollapse}
        >
          ← Hide
        </button>
      </div>

      <div className="lisv2-studio-field">
        <label htmlFor={`lisv2-part-title-${part.partNumber}`}>
          {scopeMode === 'part' ? 'Part Subtitle (optional)' : 'Part Title'}
        </label>
        <input
          id={`lisv2-part-title-${part.partNumber}`}
          type="text"
          className="lisv2-studio-input"
          placeholder={scopeMode === 'part' ? 'e.g. Library Tour' : undefined}
          value={part.title}
          onChange={(e) => {
            const val = e.target.value;
            onUpdatePart((current) => ({ ...current, title: val }));
          }}
        />
      </div>

      {scopeMode === 'part' && onChangeIeltsPartType && (
        <div className="lisv2-studio-field">
          <label htmlFor="lisv2-ielts-part-type">IELTS Part Type</label>
          <select
            id="lisv2-ielts-part-type"
            aria-label="IELTS Part Type"
            className="lisv2-studio-select"
            value={ieltsPartType ?? 1}
            onChange={(e) => onChangeIeltsPartType(Number(e.target.value) as ListeningV2PartNumber)}
          >
            <option value={1}>Part 1 (Everyday conversation)</option>
            <option value={2}>Part 2 (Everyday monologue)</option>
            <option value={3}>Part 3 (Academic discussion)</option>
            <option value={4}>Part 4 (Academic lecture)</option>
          </select>
        </div>
      )}

      <div className="lisv2-studio-desk-section">
        <strong style={{ fontSize: '0.8125rem' }}>Part Recording</strong>
        {audioSyncing && (
          <div
            role="status"
            data-testid="lisv2-audio-syncing-lock"
            style={{
              fontSize: '0.8125rem',
              color: '#0f766e',
              background: '#f0fdfa',
              border: '1px solid #99f6e4',
              borderRadius: '6px',
              padding: '0.4rem 0.6rem',
            }}
          >
            Syncing audio…
          </div>
        )}
        {renderExternalAudioChooser && (
          <div
            aria-disabled={audioSyncing}
            style={audioSyncing ? { opacity: 0.6, pointerEvents: 'none' } : undefined}
          >
            {renderExternalAudioChooser({
              partId: part.partId,
              partNumber: part.partNumber,
              value: part.audio,
              onChange: (nextAudio) =>
                onUpdatePart((current) => ({ ...current, audio: nextAudio })),
            })}
          </div>
        )}

        {audioUrl && !part.audio?.externalAudio && !audioSyncing && (
          <audio
            controls
            preload="metadata"
            aria-label={`Part ${part.partNumber} audio preview`}
            src={audioUrl}
            style={{ width: '100%', height: '36px' }}
          />
        )}

        <div className="lisv2-studio-row">
          <div className="lisv2-studio-field" style={{ flex: 1 }}>
            <label htmlFor={`lisv2-wait-${part.partNumber}`}>Lead-in delay (sec)</label>
            <input
              id={`lisv2-wait-${part.partNumber}`}
              type="number"
              min={0}
              className="lisv2-studio-input"
              value={part.audio?.waitTimeBefore ?? ''}
              onChange={(e) =>
                updateAudio({
                  waitTimeBefore: e.target.value ? Number(e.target.value) : undefined,
                })
              }
            />
          </div>
          <div className="lisv2-studio-field" style={{ flex: 1 }}>
            <label htmlFor={`lisv2-limit-${part.partNumber}`}>Max plays</label>
            <input
              id={`lisv2-limit-${part.partNumber}`}
              type="number"
              min={1}
              className="lisv2-studio-input"
              value={part.audio?.playLimit ?? ''}
              onChange={(e) =>
                updateAudio({
                  playLimit: e.target.value ? Number(e.target.value) : undefined,
                })
              }
            />
          </div>
        </div>

        {part.audio && (
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-danger"
            onClick={() => onUpdatePart((current) => ({ ...current, audio: undefined }))}
          >
            Remove Audio
          </button>
        )}
      </div>

      <div className="lisv2-studio-desk-section">
        <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
          <strong style={{ fontSize: '0.8125rem' }}>
            Transcript Script ({transcript.length})
          </strong>
          <div className="lisv2-studio-row" style={{ gap: '0.35rem' }}>
            {onOpenTranscriptImport && (
              <button
                type="button"
                className="lisv2-studio-btn"
                data-testid="lisv2-open-transcript-import-btn"
                onClick={onOpenTranscriptImport}
              >
                Import JSON
              </button>
            )}
            <button
              type="button"
              className="lisv2-studio-btn"
              aria-expanded={scriptOpen}
              onClick={() => setScriptOpen((prev) => !prev)}
            >
              {scriptOpen ? 'Hide' : 'Edit'}
            </button>
          </div>
        </div>

        {scriptOpen && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {transcript.map((seg) => (
              <div key={seg.segmentId} className="lisv2-studio-subcard">
                <div className="lisv2-studio-row">
                  <input
                    type="number"
                    min={0}
                    className="lisv2-studio-input"
                    style={{ width: '76px' }}
                    aria-label="Segment start seconds"
                    value={seg.startSeconds}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      onUpdatePart((current) => ({
                        ...current,
                        transcript: (current.transcript ?? []).map((s) =>
                          s.segmentId === seg.segmentId ? { ...s, startSeconds: val } : s,
                        ),
                      }));
                    }}
                  />
                  <input
                    type="text"
                    className="lisv2-studio-input"
                    style={{ flex: 1 }}
                    placeholder="Speaker"
                    value={seg.speaker ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      onUpdatePart((current) => ({
                        ...current,
                        transcript: (current.transcript ?? []).map((s) =>
                          s.segmentId === seg.segmentId ? { ...s, speaker: val } : s,
                        ),
                      }));
                    }}
                  />
                  <button
                    type="button"
                    className="lisv2-studio-btn lisv2-studio-btn-danger"
                    onClick={() =>
                      onUpdatePart((current) => ({
                        ...current,
                        transcript: (current.transcript ?? []).filter(
                          (s) => s.segmentId !== seg.segmentId,
                        ),
                      }))
                    }
                  >
                    Remove
                  </button>
                </div>
                <textarea
                  rows={2}
                  className="lisv2-studio-textarea"
                  placeholder="Spoken text..."
                  value={seg.text}
                  onChange={(e) => {
                    const val = e.target.value;
                    onUpdatePart((current) => ({
                      ...current,
                      transcript: (current.transcript ?? []).map((s) =>
                        s.segmentId === seg.segmentId ? { ...s, text: val } : s,
                      ),
                    }));
                  }}
                />
              </div>
            ))}
            <button type="button" className="lisv2-studio-btn" onClick={addSegment}>
              + Add Script Line
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
