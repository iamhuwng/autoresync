import React from 'react';
import type {
  ListeningV2Document,
  ListeningV2MatchingGroup,
  ListeningV2OptionSet,
} from '../../../../types/listeningV2.types';
import type { DerivedListeningV2Numbering } from '../../../../services/listening-v2/listeningV2Numbering.service';

export interface MatchingMatrixTableProps {
  readonly doc: ListeningV2Document;
  readonly group: ListeningV2MatchingGroup;
  readonly optionSet: ListeningV2OptionSet;
  readonly numbering: DerivedListeningV2Numbering;
  readonly conflictingIds: readonly string[];
  readonly editingLocked: boolean;
  readonly onPromptChange: (interactionId: string, val: string) => void;
  readonly onSelectKey: (interactionId: string, qLabel: string, label: string) => void;
  readonly onMoveItem: (index: number, direction: -1 | 1) => void;
  readonly onRemoveItem: (interactionId: string) => void;
}

export const MatchingMatrixTable: React.FC<MatchingMatrixTableProps> = ({
  doc,
  group,
  optionSet,
  numbering,
  conflictingIds,
  editingLocked,
  onPromptChange,
  onSelectKey,
  onMoveItem,
  onRemoveItem,
}) => (
  <div className="lisv2-studio-matrix-wrap">
    <table className="lisv2-studio-matrix-table" aria-label="Matching answer matrix">
      <thead>
        <tr>
          <th>Question &amp; Item</th>
          {optionSet.items.map((opt) => (
            <th key={opt.label} scope="col">{opt.label}</th>
          ))}
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        {group.items.map((item, idx) => {
          const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
          const key = doc.interactions[item.interactionId]?.scoringRule.acceptedAnswers?.[0]?.toUpperCase() ?? '';
          const isConflicting = conflictingIds.includes(item.interactionId);
          return (
            <tr key={item.interactionId} data-interaction-id={item.interactionId}>
              <td>
                <div className="lisv2-studio-row">
                  <span className="lisv2-studio-range-badge">Q{qLabel}</span>
                  <input
                    type="text"
                    className="lisv2-studio-input"
                    style={{ flex: 1 }}
                    aria-label={`Question ${qLabel} item prompt`}
                    disabled={editingLocked}
                    value={item.prompt}
                    onChange={(e) => onPromptChange(item.interactionId, e.target.value)}
                  />
                </div>
              </td>
              {optionSet.items.map((opt) => {
                const selected = key === opt.label.toUpperCase();
                return (
                  <td key={opt.label} className="lisv2-studio-matrix-cell">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={`Q${qLabel} option ${opt.label}`}
                      className={`lisv2-studio-matrix-radio${selected ? ' is-selected' : ''}${selected && isConflicting ? ' is-conflict' : ''}`}
                      disabled={editingLocked}
                      onClick={() => onSelectKey(item.interactionId, qLabel, opt.label)}
                    >
                      {opt.label}
                    </button>
                  </td>
                );
              })}
              <td>
                <div className="lisv2-studio-m3-actions">
                  <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" aria-label={`Move Q${qLabel} up`} disabled={editingLocked || idx === 0} onClick={() => onMoveItem(idx, -1)}>↑</button>
                  <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" aria-label={`Move Q${qLabel} down`} disabled={editingLocked || idx === group.items.length - 1} onClick={() => onMoveItem(idx, 1)}>↓</button>
                  <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-danger" aria-label={`Remove Q${qLabel}`} disabled={editingLocked || group.items.length <= 1} onClick={() => onRemoveItem(item.interactionId)}>Remove</button>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);
