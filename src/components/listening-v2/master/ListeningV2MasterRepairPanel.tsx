import React, { useMemo, useState } from 'react';
import type {
  ListeningV2MasterPartRef,
  SelectableListeningV2Part,
} from '../../../services/listening-v2/listeningV2MasterComposition.service';
import type { ListeningV2SlotDiagnosticState } from '../../../services/listening-v2/listeningV2SlotDiagnostics.service';

export const REPAIRABLE_DIAGNOSTIC_STATES: ReadonlySet<ListeningV2SlotDiagnosticState> = new Set([
  'archived',
  'missing',
  'inaccessible',
  'missing-version',
  'missing-projection',
  'audio-unavailable',
  'unverified',
  'stale-draft-pin',
]);

const REASON_LABELS: Readonly<Record<ListeningV2SlotDiagnosticState, string>> = {
  archived: 'Archived in library',
  missing: 'Missing metadata',
  inaccessible: 'Private / Inaccessible',
  'missing-version': 'Missing version snapshot',
  'missing-projection': 'Missing runtime projection',
  'audio-unavailable': 'Audio unavailable',
  unverified: 'Playback unverified',
  'stale-draft-pin': 'Update available',
};

export interface ListeningV2MasterRepairPanelProps {
  readonly flaggedParts: readonly ListeningV2MasterPartRef[];
  readonly selectableParts: readonly SelectableListeningV2Part[];
  readonly selectedPartIds: readonly string[];
  readonly busy?: boolean;
  readonly blockerPartIds?: readonly string[];
  readonly onReplacePart: (target: ListeningV2MasterPartRef, replacement: SelectableListeningV2Part) => void;
  readonly onRestorePart: (target: ListeningV2MasterPartRef) => void;
  readonly onRemovePart: (target: ListeningV2MasterPartRef) => void;
  readonly onRemakePart: (target: ListeningV2MasterPartRef) => void;
}

export const ListeningV2MasterRepairPanel: React.FC<ListeningV2MasterRepairPanelProps> = ({
  flaggedParts,
  selectableParts,
  selectedPartIds,
  busy = false,
  blockerPartIds = [],
  onReplacePart,
  onRestorePart,
  onRemovePart,
  onRemakePart,
}) => {
  const [replacementIdByPart, setReplacementIdByPart] = useState<Record<string, string>>({});

  const selectedSet = useMemo(() => new Set(selectedPartIds), [selectedPartIds]);
  const replacementCandidates = useMemo(
    () => selectableParts.filter((part) => !selectedSet.has(part.partMaterialId)),
    [selectableParts, selectedSet],
  );

  if (flaggedParts.length === 0) {
    return null;
  }

  return (
    <section
      className="listening-v2-master-repair"
      aria-label="Listening Part diagnostics and repair"
      data-testid="listening-master-repair-panel"
    >
      {flaggedParts.map((part) => {
        const diag = part.diagnostic;
        if (!diag) return null;
        const isBlocker = blockerPartIds.includes(part.partMaterialId);
        const selectedId = replacementIdByPart[part.partMaterialId] ?? '';
        const chosenReplacement = replacementCandidates.find((c) => c.partMaterialId === selectedId);
        const canRestore = (diag.isArchived || diag.state === 'archived') && diag.isOwned;

        return (
          <article
            key={part.partMaterialId}
            className={`listening-v2-master-repair__item ${isBlocker ? 'listening-v2-master-repair__item--blocker' : ''}`}
            data-testid={`listening-master-repair-row-${part.partMaterialId}`}
          >
            <div>
              <p className="listening-v2-master-repair__status">
                {isBlocker ? 'Publish blocked' : 'Check pinned Part'}
                {` · ${REASON_LABELS[diag.state]}`}
              </p>
              <h3>
                {`Part ${part.slot}: ${part.title}`}
              </h3>
              <p>{diag.message}</p>
            </div>

            <div className="listening-v2-master-repair__existing">
              <label>
                <span>{`Replacement for ${part.title}`}</span>
                <select
                  aria-label={`Replacement for ${part.title}`}
                  value={selectedId}
                  disabled={busy}
                  onChange={(event) => {
                    const value = event.target.value;
                    setReplacementIdByPart((prev) => ({ ...prev, [part.partMaterialId]: value }));
                  }}
                >
                  <option value="">Choose published Listening Part</option>
                  {replacementCandidates.map((candidate) => (
                    <option key={candidate.partMaterialId} value={candidate.partMaterialId}>
                      {`${candidate.title} (${candidate.questionCount} questions)`}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={!chosenReplacement || busy}
                onClick={() => {
                  if (chosenReplacement) {
                    onReplacePart(part, chosenReplacement);
                  }
                }}
              >
                Replace with existing Part
              </button>
            </div>

            <div className="listening-v2-master-repair__actions">
              {canRestore && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRestorePart(part)}
                >
                  Restore source Part
                </button>
              )}
              <button type="button" disabled={busy} onClick={() => onRemovePart(part)}>
                Remove Part
              </button>
              <button type="button" disabled={busy} onClick={() => onRemakePart(part)}>
                Remake in single-part Studio
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
};

export default ListeningV2MasterRepairPanel;
