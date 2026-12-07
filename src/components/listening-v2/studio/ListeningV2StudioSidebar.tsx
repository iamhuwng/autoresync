import type React from 'react';
import type { ListeningV2Part, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { SidebarAudioSection, formatAudioClock } from './ListeningV2SidebarAudio';
import { SidebarTranscriptSection } from './ListeningV2SidebarTranscript';
import type { ListeningV2PatchOptions } from './listeningV2Studio.types';
import type { UseDraftAudioPreviewResult } from './useDraftAudioPreview';
import './listeningV2StudioSidebar.css';

export { formatAudioClock };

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

      <SidebarAudioSection part={part} scopeMode={scopeMode} ieltsPartType={ieltsPartType}
        onChangeIeltsPartType={onChangeIeltsPartType} player={player} editingLocked={editingLocked}
        onRequestChooseAudio={onRequestChooseAudio} onUpdatePart={onUpdatePart} onTrackAction={onTrackAction} />

      <SidebarTranscriptSection
        key={part.partId}
        part={part}
        editingLocked={editingLocked}
        initialSearchQuery={initialSearchQuery}
        searchTriggerToken={searchTriggerToken}
        onSeekAudio={player.status === 'ready' && player.src ? player.seekTo : undefined}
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
