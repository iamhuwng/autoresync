import React from 'react';
import type {
  ListeningV2Document,
  ListeningV2OptionSet,
  ListeningV2ScoringRule,
  ListeningV2VisualLabellingGroup,
  ListeningV2VisualLabellingItem,
} from '../../../../types/listeningV2.types';
import { InlineTextAnswerControls } from './InlineTextAnswerControls';

export interface VisualLabellingItemRowProps {
  readonly doc: ListeningV2Document;
  readonly group: ListeningV2VisualLabellingGroup;
  readonly item: ListeningV2VisualLabellingItem;
  readonly index: number;
  readonly totalCount: number;
  readonly questionLabel: string;
  readonly optionSet?: ListeningV2OptionSet;
  readonly isActive: boolean;
  readonly isConflicting: boolean;
  readonly editingLocked: boolean;
  readonly onArmPin: () => void;
  readonly onLabelChange: (val: string) => void;
  readonly onSelectOption: (label: string) => void;
  readonly onChangeRule: (nextRule: ListeningV2ScoringRule, coalesceKey?: string) => void;
  readonly onTrimWordLimit: () => void;
  readonly onRaiseGroupLimit: () => void;
  readonly onFindInTranscript?: (query: string) => void;
  readonly onMove: (direction: -1 | 1) => void;
  readonly onRemove: () => void;
}

export const VisualLabellingItemRow: React.FC<VisualLabellingItemRowProps> = ({
  doc,
  group,
  item,
  index,
  totalCount,
  questionLabel,
  optionSet,
  isActive,
  isConflicting,
  editingLocked,
  onArmPin,
  onLabelChange,
  onSelectOption,
  onChangeRule,
  onTrimWordLimit,
  onRaiseGroupLimit,
  onFindInTranscript,
  onMove,
  onRemove,
}) => {
  const interaction = doc.interactions[item.interactionId];
  const currentKey = interaction?.scoringRule.acceptedAnswers?.[0]?.toUpperCase() ?? '';

  return (
    <div data-interaction-id={item.interactionId} tabIndex={-1} className="lisv2-studio-m3-item">
      <div className="lisv2-studio-m3-item-header">
        <div className="lisv2-studio-row" style={{ flex: 1 }}>
          <span className="lisv2-studio-range-badge">Q{questionLabel}</span>
          <input
            type="text"
            className="lisv2-studio-input"
            style={{ flex: 1 }}
            aria-label={`Question ${questionLabel} location label`}
            disabled={editingLocked}
            value={item.label}
            onChange={(e) => onLabelChange(e.target.value)}
          />
        </div>
        <div className="lisv2-studio-m3-actions">
          {group.presentation === 'hotspot-drag' && (
            <button
              type="button"
              className={`lisv2-studio-btn lisv2-studio-btn-compact${isActive ? ' lisv2-studio-btn-primary' : ''}`}
              disabled={editingLocked}
              aria-label={`Arm pin for Q${questionLabel}`}
              onClick={onArmPin}
            >
              Arm pin
            </button>
          )}
          <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" aria-label={`Move Q${questionLabel} up`} disabled={editingLocked || index === 0} onClick={() => onMove(-1)}>↑</button>
          <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" aria-label={`Move Q${questionLabel} down`} disabled={editingLocked || index === totalCount - 1} onClick={() => onMove(1)}>↓</button>
          <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-danger" aria-label={`Remove Q${questionLabel}`} disabled={editingLocked || totalCount <= 1} onClick={onRemove}>Remove</button>
        </div>
      </div>

      {group.presentation !== 'text-entry' && optionSet && (
        <div className="lisv2-studio-key-pills" role="group" aria-label={`Q${questionLabel} answer letter`}>
          {optionSet.items.map((opt) => {
            const selected = currentKey === opt.label.toUpperCase();
            return (
              <button
                key={opt.label}
                type="button"
                className={`lisv2-studio-key-pill${selected ? ' is-selected' : ''}${selected && isConflicting ? ' is-conflict' : ''}`}
                aria-pressed={selected}
                disabled={editingLocked}
                onClick={() => onSelectOption(opt.label)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}

      {group.presentation === 'text-entry' && interaction && (
        <InlineTextAnswerControls
          doc={doc}
          taskGroupId={group.taskGroupId}
          interactionId={item.interactionId}
          questionLabel={questionLabel}
          scoringRule={interaction.scoringRule}
          wordLimitRule={group.wordLimitRule}
          disabled={editingLocked}
          onFindInTranscript={onFindInTranscript}
          onChangeRule={onChangeRule}
          onTrimWordLimit={onTrimWordLimit}
          onRaiseGroupLimit={onRaiseGroupLimit}
        />
      )}
    </div>
  );
};
