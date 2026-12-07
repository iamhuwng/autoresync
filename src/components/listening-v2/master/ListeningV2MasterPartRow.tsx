import React from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { canCloneMasterPart, type ListeningV2MasterPartRef } from '../../../services/listening-v2/listeningV2MasterComposition.service';
import { IELTS_PART_TYPE_LABELS } from './ListeningV2MasterPartPicker';
import { REPAIRABLE_DIAGNOSTIC_STATES } from './ListeningV2MasterRepairPanel';

export interface ProjectedPartRange {
  readonly start: number | null;
  readonly end: number | null;
  readonly label: string;
}

export interface ListeningV2MasterPartRowProps {
  readonly part: ListeningV2MasterPartRef;
  readonly index: number;
  readonly total: number;
  readonly projectedRange: ProjectedPartRange;
  readonly currentTeacherId: string;
  readonly busy: boolean;
  readonly cloning: boolean;
  readonly onMove: (index: number, delta: -1 | 1) => void;
  readonly onUpgrade: (index: number) => void;
  readonly onSwap: (slot: ListeningV2PartNumber) => void;
  readonly onEditStudio: (partMaterialId: string) => void;
  readonly onClone: (part: ListeningV2MasterPartRef) => void;
  readonly onRemove: (index: number) => void;
}

export const ListeningV2MasterPartRow: React.FC<ListeningV2MasterPartRowProps> = ({
  part,
  index,
  total,
  projectedRange,
  currentTeacherId,
  busy,
  cloning,
  onMove,
  onUpgrade,
  onSwap,
  onEditStudio,
  onClone,
  onRemove,
}) => {
  const ownedByTeacher = Boolean(currentTeacherId && part.ownerId === currentTeacherId);
  const hasUpgrade = part.state !== 'archived' && Boolean(part.latestVersionId && part.latestVersionId !== part.versionId);
  const currentVersionLabel = part.versionNumber ? `v${part.versionNumber}` : 'Pinned version';
  const latestVersionLabel = part.latestVersionNumber ? `v${part.latestVersionNumber}` : 'latest';
  const typeLabel = part.ieltsPartType ? IELTS_PART_TYPE_LABELS[part.ieltsPartType] : null;
  const diag = part.diagnostic;
  const rowModifier = diag && REPAIRABLE_DIAGNOSTIC_STATES.has(diag.state)
    ? (diag.playable || diag.canVerifyOnPublish ? 'listening-v2-master-modal__part-row--warning' : 'listening-v2-master-modal__part-row--blocker')
    : '';

  return (
    <article
      className={`listening-v2-master-modal__part-row ${rowModifier}`}
      data-testid={`listening-master-part-row-${part.partMaterialId}`}
      role="listitem"
    >
      <div className="listening-v2-master-modal__part-info">
        <div className="listening-v2-master-modal__part-heading">
          <span className="listening-v2-master-modal__slot-label">{`Part ${index + 1}`}</span>
          <h3>{part.title}</h3>
        </div>
        <div className="listening-v2-master-modal__pills">
          {typeLabel && <span className="listening-v2-master-modal__pill">{typeLabel}</span>}
          <span className="listening-v2-master-modal__pill">{projectedRange.label}</span>
          <span
            className={`listening-v2-master-modal__pill ${
              part.hasAudio ? 'listening-v2-master-modal__pill--audio' : 'listening-v2-master-modal__pill--no-audio'
            }`}
          >
            {part.hasAudio ? 'Audio attached' : 'No audio'}
          </span>
          <span className="listening-v2-master-modal__pill">{ownedByTeacher ? 'Owned' : part.visibility === 'public' ? 'Public' : 'Source unavailable'}</span>
          {hasUpgrade ? (
            <span className="listening-v2-master-modal__pill listening-v2-master-modal__pill--upgrade">
              {`Update available: ${currentVersionLabel} → ${latestVersionLabel}`}
            </span>
          ) : (
            <span className="listening-v2-master-modal__pill">{currentVersionLabel}</span>
          )}
        </div>
      </div>

      <div className="listening-v2-master-modal__row-actions">
        <button type="button" disabled={busy || index === 0} onClick={() => onMove(index, -1)}>
          Move up
        </button>
        <button type="button" disabled={busy || index === total - 1} onClick={() => onMove(index, 1)}>
          Move down
        </button>
        {hasUpgrade && (
          <button type="button" disabled={busy} onClick={() => onUpgrade(index)}>
            {`Update to ${latestVersionLabel}`}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => onSwap((index + 1) as ListeningV2PartNumber)}>
          Swap Part
        </button>
        <button
          type="button"
          disabled={busy || !ownedByTeacher || !part.partMaterialId || part.state === 'archived'}
          onClick={() => onEditStudio(part.partMaterialId)}
        >
          Edit Part in Studio
        </button>
        {canCloneMasterPart(part, currentTeacherId) && (
          <button type="button" disabled={busy || cloning} onClick={() => onClone(part)}>
            {cloning ? 'Cloning…' : 'Clone to my library'}
          </button>
        )}
        <button
          type="button"
          className="listening-v2-master-modal__btn-danger"
          disabled={busy}
          onClick={() => onRemove(index)}
        >
          Remove
        </button>
      </div>
    </article>
  );
};
