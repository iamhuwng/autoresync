import React from 'react';
import type { ListeningV2MatchingGroup } from '../../../../types/listeningV2.types';
import type { ListeningV2TaskRendererProps } from '../listeningV2Runtime.types';
import {
  HighlightableText,
  MobileOptionPreview,
  OptionBankPanel,
} from './InlineTemplateRenderer';
import { useOptionAssignment } from './useOptionAssignment';

export const MatchingRenderer: React.FC<ListeningV2TaskRendererProps<ListeningV2MatchingGroup>> = ({
  group,
  projection,
  answers,
  onAnswerChange,
  onAnswersBatchChange,
  activeInteractionId,
  onFocusInteraction,
  highlightsByNode,
  isMobile,
  onRequestTapAssign,
  disabled = false,
}) => {
  const optionSet = projection.optionSets[group.optionSetId];

  const {
    pickedLabel,
    usedLabels,
    liveAnnouncement,
    assignOption,
    clearSlot,
    handleSlotClick,
    handlePickOption,
  } = useOptionAssignment({
    groupInteractionIds: group.interactionIds,
    projection,
    answers,
    allowReuse: group.allowReuse,
    disabled,
    activeInteractionId,
    onAnswerChange,
    onAnswersBatchChange,
    isMobile,
    onRequestTapAssign,
    optionSet,
  });

  if (group.layout === 'radio-matrix') {
    const options = optionSet?.items ?? [];
    return (
      <div className="lisv2-matching-matrix-layout" data-layout="radio-matrix">
        {optionSet && (
          <div className="lisv2-matrix-legend">
            <strong>{group.optionBankTitle}:</strong>{' '}
            {options.map((opt) => `${opt.label} = ${opt.text}`).join(' · ')}
          </div>
        )}
        <div
          className="lisv2-matrix-wrap"
          role="region"
          aria-label={`${group.optionBankTitle} answer matrix`}
          tabIndex={0}
        >
          <table className="lisv2-table lisv2-matrix-table" aria-label={group.optionBankTitle}>
            <thead>
              <tr>
                <th scope="col" className="lisv2-matrix-corner-header">
                  Item
                </th>
                {options.map((opt) => (
                  <th
                    key={opt.label}
                    scope="col"
                    className="lisv2-matrix-opt-col"
                    title={opt.text}
                  >
                    {opt.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {group.items.map((item) => {
                const numbering = projection.numbering.byInteractionId[item.interactionId];
                const qLabel = numbering?.displayRange ?? item.interactionId;
                const current =
                  typeof answers[item.interactionId] === 'string'
                    ? (answers[item.interactionId] as string).toUpperCase()
                    : '';

                return (
                  <tr key={item.interactionId} data-interaction-id={item.interactionId}>
                    <th scope="row" className="lisv2-matrix-row-header">
                      <strong>{qLabel}. </strong>
                      <HighlightableText
                        nodeId={`${group.taskGroupId}-${item.interactionId}`}
                        text={item.prompt}
                        highlights={highlightsByNode[`${group.taskGroupId}-${item.interactionId}`]}
                      />
                    </th>
                    {options.map((opt) => {
                      const upper = opt.label.toUpperCase();
                      const isChecked = current === upper;
                      const isUsedElsewhere = !group.allowReuse && usedLabels.has(upper) && !isChecked;
                      return (
                        <td key={opt.label} className="lisv2-matrix-opt-col">
                          <label
                            className="lisv2-matrix-cell-label"
                            data-used-elsewhere={String(isUsedElsewhere)}
                          >
                            <input
                              type="radio"
                              name={`lisv2-matrix-${item.interactionId}`}
                              value={opt.label}
                              checked={isChecked}
                              disabled={disabled}
                              aria-label={`Question ${qLabel} ${item.prompt}: ${opt.label} ${opt.text}`}
                              onFocus={() => onFocusInteraction(item.interactionId)}
                              onChange={() => assignOption(item.interactionId, opt.label)}
                            />
                          </label>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="lisv2-sr-only" aria-live="polite">
            {liveAnnouncement}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="lisv2-split">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {group.items.map((item) => {
          const numbering = projection.numbering.byInteractionId[item.interactionId];
          const qLabel = numbering?.displayRange ?? item.interactionId;
          const rawVal = answers[item.interactionId];
          const value = typeof rawVal === 'string' ? rawVal : '';
          const matchedOpt = value
            ? optionSet?.items.find((o) => o.label.toUpperCase() === value.toUpperCase())
            : undefined;
          const displayText = matchedOpt ? `${matchedOpt.label}: ${matchedOpt.text}` : value;

          return (
            <div
              key={item.interactionId}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
                padding: '0.625rem 0.75rem',
                border: '1px solid var(--lisv2-border)',
                borderRadius: '0.375rem',
              }}
            >
              <span>
                <strong>{qLabel}. </strong>
                <HighlightableText
                  nodeId={`${group.taskGroupId}-${item.interactionId}`}
                  text={item.prompt}
                  highlights={highlightsByNode[`${group.taskGroupId}-${item.interactionId}`]}
                />
              </span>
              <span className="lisv2-slot-wrap">
                <button
                  type="button"
                  className="lisv2-slot-btn"
                  data-interaction-id={item.interactionId}
                  data-filled={String(Boolean(value))}
                  data-active={String(activeInteractionId === item.interactionId)}
                  aria-label={`Question ${qLabel} ${item.prompt} slot${displayText ? `: ${displayText}` : ' (empty)'}`}
                  disabled={disabled}
                  onClick={(e) => {
                    onFocusInteraction(item.interactionId);
                    handleSlotClick(item.interactionId, item.prompt, e.currentTarget);
                  }}
                  onKeyDown={(e) => {
                    if ((e.key === 'Backspace' || e.key === 'Delete') && value && !disabled) {
                      e.preventDefault();
                      clearSlot(item.interactionId);
                    }
                  }}
                  onDragOver={(e) => {
                    if (!disabled) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    if (disabled) return;
                    e.preventDefault();
                    const dropped = e.dataTransfer.getData('text/plain').trim();
                    if (dropped) assignOption(item.interactionId, dropped);
                  }}
                >
                  {value ? displayText : qLabel}
                </button>
                {value && !disabled && (
                  <button
                    type="button"
                    className="lisv2-slot-clear"
                    aria-label={`Clear Question ${qLabel}`}
                    onClick={() => clearSlot(item.interactionId)}
                  >
                    ×
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </div>

      {!isMobile && optionSet && (
        <OptionBankPanel
          title={group.optionBankTitle}
          optionSet={optionSet}
          allowReuse={group.allowReuse}
          usedLabels={usedLabels}
          pickedLabel={pickedLabel}
          onPickLabel={handlePickOption}
          disabled={disabled}
        />
      )}
      {isMobile && optionSet && (
        <MobileOptionPreview
          title={group.optionBankTitle}
          optionSet={optionSet}
          allowReuse={group.allowReuse}
          usedLabels={usedLabels}
        />
      )}
      <div className="lisv2-sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>
    </div>
  );
};
