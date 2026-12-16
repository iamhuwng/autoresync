import React from 'react';
import { IconCheck } from '@tabler/icons-react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2ImportPartCheckpoint } from '../../../services/listening-v2/import/listeningV2ImportSession';
import type { ListeningV2PdfOcrProgress } from '../../../services/listening-v2/import/listeningV2PdfOcr';
import type { ListeningV2SourceChannel } from '../../../services/listening-v2/import/listeningV2ImportSourceZones';

export interface ListeningV2ImportProgressOverlayProps {
  readonly extractingFile: boolean;
  readonly runningAi: boolean;
  readonly fileOcrProgress: ListeningV2PdfOcrProgress | null;
  readonly lastUploadChannel: ListeningV2SourceChannel;
  readonly structuringTotal: number;
  readonly retryingPartNumber: ListeningV2PartNumber | null;
  readonly checkpoints: readonly ListeningV2ImportPartCheckpoint[];
  readonly onStop: () => void;
}

function clampPercent(value: number): number {
  return Math.max(5, Math.min(99, Math.round(value)));
}

function computeProgressState(props: ListeningV2ImportProgressOverlayProps): {
  readonly percent: number;
  readonly label: string;
  readonly phase: 'read' | 'structure';
} {
  const {
    extractingFile, fileOcrProgress, lastUploadChannel, structuringTotal, retryingPartNumber, checkpoints,
  } = props;

  if (extractingFile) {
    if (fileOcrProgress && fileOcrProgress.totalPages > 0) {
      const ratio = fileOcrProgress.currentPage / fileOcrProgress.totalPages;
      return {
        percent: clampPercent(Math.min(45, ratio * 45)),
        label: `Reading PDF · page ${fileOcrProgress.currentPage}/${fileOcrProgress.totalPages}`,
        phase: 'read',
      };
    }
    return { percent: 10, label: 'Reading file…', phase: 'read' };
  }

  if (retryingPartNumber !== null) {
    const target = checkpoints.find((c) => c.partNumber === retryingPartNumber);
    const percent = target?.status === 'retrying' ? 85 : 60;
    return {
      percent,
      label: `Rebuilding Part ${retryingPartNumber}…`,
      phase: 'structure',
    };
  }

  const total = Math.max(1, structuringTotal || checkpoints.filter((c) => c.routingHint?.route !== 'external-ai').length);
  const completedCount = checkpoints.filter((c) => c.status === 'ready' || c.status === 'failed').length;
  const boundedCompleted = Math.min(total, completedCount);
  const activeOrdinal = Math.min(total, boundedCompleted + 1);
  const startPct = lastUploadChannel === 'pdf-ocr' ? 45 : lastUploadChannel === 'paste' ? 5 : 10;
  const span = 98 - startPct;
  const percent = clampPercent(startPct + (boundedCompleted / total) * span);

  return {
    percent,
    label: `Structuring · Part ${activeOrdinal} of ${total}`,
    phase: 'structure',
  };
}

export const ListeningV2ImportProgressOverlay: React.FC<ListeningV2ImportProgressOverlayProps> = (props) => {
  const { percent, label, phase } = computeProgressState(props);
  const readDone = phase === 'structure';
  const readActive = phase === 'read';
  const structureActive = phase === 'structure';

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="lisv2-import-loading-overlay"
      className="lisv2-import-loading-overlay"
    >
      <div className="lisv2-import-progress-card">
        <div className="lisv2-import-progress-head">
          <span data-testid="lisv2-import-progress-label" className="lisv2-import-progress-label">
            {label}
          </span>
          <span data-testid="lisv2-import-progress-percent" className="lisv2-import-progress-percent">
            {percent}%
          </span>
        </div>

        <div
          role="progressbar"
          aria-label="Import progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="lisv2-import-progress-track"
        >
          <div className="lisv2-import-progress-fill" style={{ width: `${percent}%` }} />
        </div>

        <div className="lisv2-import-progress-foot">
          <div className="lisv2-import-tracker" aria-hidden="true">
            <span className={`lisv2-import-tracker-step ${readDone ? 'is-done' : readActive ? 'is-active' : ''}`}>
              <span className="lisv2-import-tracker-tick">
                {readDone ? <IconCheck size={10} stroke={2.6} /> : readActive ? <span className="lisv2-spin-ring" /> : null}
              </span>
              <span>Read</span>
            </span>
            <span className="lisv2-import-tracker-sep" />
            <span className={`lisv2-import-tracker-step ${structureActive ? 'is-active' : ''}`}>
              <span className="lisv2-import-tracker-tick">
                {structureActive ? <span className="lisv2-spin-ring" /> : null}
              </span>
              <span>Structure</span>
            </span>
            <span className="lisv2-import-tracker-sep" />
            <span className="lisv2-import-tracker-step">
              <span className="lisv2-import-tracker-tick" />
              <span>Ready</span>
            </span>
          </div>

          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            data-testid="lisv2-inapp-stop-btn"
            onClick={props.onStop}
          >
            Stop
          </button>
        </div>
      </div>
    </div>
  );
};
