import React from 'react';
import type { ListeningV2ShortAnswerGroup } from '../../../../types/listeningV2.types';
import type { ListeningV2TaskRendererProps } from '../listeningV2Runtime.types';
import { HighlightableText } from './InlineTemplateRenderer';

export const ShortAnswerRenderer: React.FC<
  ListeningV2TaskRendererProps<ListeningV2ShortAnswerGroup>
> = ({
  group,
  projection,
  answers,
  onAnswerChange,
  onFocusInteraction,
  highlightsByNode,
  disabled = false,
}) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {group.items.map((item) => {
        const numbering = projection.numbering.byInteractionId[item.interactionId];
        const qLabel = numbering?.displayRange ?? item.interactionId;
        const numbers = numbering?.numbers ?? [1];
        const rawVal = answers[item.interactionId];

        if (item.slotCount <= 1) {
          const value = typeof rawVal === 'string' ? rawVal : '';
          return (
            <div key={item.interactionId} style={{ display: 'flex', flexDirection: 'column', gap: '0.375rem' }}>
              <label htmlFor={`lisv2-sa-${item.interactionId}`} style={{ fontWeight: 600 }}>
                <span>{qLabel}. </span>
                <HighlightableText
                  nodeId={`${group.taskGroupId}-${item.interactionId}`}
                  text={item.prompt}
                  highlights={highlightsByNode[`${group.taskGroupId}-${item.interactionId}`]}
                />
              </label>
              <input
                id={`lisv2-sa-${item.interactionId}`}
                type="text"
                className="lisv2-inline-input"
                style={{ width: '100%', maxWidth: '24rem', textAlign: 'left', margin: 0 }}
                data-interaction-id={item.interactionId}
                aria-label={`Question ${qLabel}`}
                placeholder={qLabel}
                value={value}
                disabled={disabled}
                onFocus={() => onFocusInteraction(item.interactionId)}
                onChange={(e) => onAnswerChange(item.interactionId, e.target.value)}
              />
            </div>
          );
        }

        // Multi-slot short-answer (`slotCount: 2 | 3`) — stores string[] cleanly, NEVER comma-splits
        const currentSlots: string[] = Array.from({ length: item.slotCount }, (_, idx) => {
          if (Array.isArray(rawVal)) return String(rawVal[idx] ?? '');
          return idx === 0 && typeof rawVal === 'string' ? rawVal : '';
        });

        const handleSlotChange = (slotIdx: number, nextValue: string) => {
          const updated = [...currentSlots];
          updated[slotIdx] = nextValue;
          onAnswerChange(item.interactionId, updated);
        };

        return (
          <div
            key={item.interactionId}
            data-interaction-id={item.interactionId}
            style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}
          >
            <div style={{ fontWeight: 600 }}>
              <span>Questions {qLabel}. </span>
              <HighlightableText
                nodeId={`${group.taskGroupId}-${item.interactionId}`}
                text={item.prompt}
                highlights={highlightsByNode[`${group.taskGroupId}-${item.interactionId}`]}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {currentSlots.map((slotVal, slotIdx) => {
                const slotNum = numbers[slotIdx] ?? slotIdx + 1;
                return (
                  <label
                    key={`${item.interactionId}-slot-${slotIdx}`}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
                  >
                    <strong style={{ minWidth: '2rem' }}>{slotNum}.</strong>
                    <input
                      type="text"
                      className="lisv2-inline-input"
                      style={{ flex: 1, maxWidth: '22rem', textAlign: 'left', margin: 0 }}
                      data-interaction-id={item.interactionId}
                      data-slot-index={slotIdx}
                      aria-label={`Question ${slotNum}`}
                      placeholder={String(slotNum)}
                      value={slotVal}
                      disabled={disabled}
                      onFocus={() => onFocusInteraction(item.interactionId)}
                      onChange={(e) => handleSlotChange(slotIdx, e.target.value)}
                    />
                  </label>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};
