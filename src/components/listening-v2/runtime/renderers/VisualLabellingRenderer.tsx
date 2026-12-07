import React from 'react';
import type { ListeningV2VisualLabellingGroup } from '../../../../types/listeningV2.types';
import type { ListeningV2TaskRendererProps } from '../listeningV2Runtime.types';
import {
  HighlightableText,
  MobileOptionPreview,
  OptionBankPanel,
} from './InlineTemplateRenderer';
import { useOptionAssignment } from './useOptionAssignment';

export const VisualLabellingRenderer: React.FC<
  ListeningV2TaskRendererProps<ListeningV2VisualLabellingGroup>
> = ({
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
  const optionSet = group.optionSetId ? projection.optionSets[group.optionSetId] : undefined;
  const allowReuse = group.allowReuse === true;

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
    allowReuse,
    disabled,
    activeInteractionId,
    onAnswerChange,
    onAnswersBatchChange,
    isMobile,
    onRequestTapAssign,
    optionSet,
  });

  if (group.presentation === 'hotspot-drag') {
    return (
      <div className="lisv2-split">
        <div className="lisv2-visual-stage" data-visual-kind={group.visualKind}>
          <img src={group.imageUrl} alt={group.imageAlt} />
          {group.items.map((item) => {
            const numbering = projection.numbering.byInteractionId[item.interactionId];
            const qLabel = numbering?.displayRange ?? item.interactionId;
            const rawVal = answers[item.interactionId];
            const value = typeof rawVal === 'string' ? rawVal : '';
            const left = `${item.hotspot?.x ?? 50}%`;
            const top = `${item.hotspot?.y ?? 50}%`;

            return (
              <div
                key={item.interactionId}
                className="lisv2-slot-wrap"
                style={{ position: 'absolute', left, top, transform: 'translate(-50%, -50%)' }}
              >
                <button
                  type="button"
                  className="lisv2-hotspot-pin"
                  style={{ position: 'static', transform: 'none' }}
                  data-interaction-id={item.interactionId}
                  data-filled={String(Boolean(value))}
                  data-active={String(activeInteractionId === item.interactionId)}
                  aria-label={`Question ${qLabel} ${item.label} hotspot${value ? `: ${value}` : ' (empty)'}`}
                  disabled={disabled}
                  onClick={(e) => {
                    onFocusInteraction(item.interactionId);
                    handleSlotClick(item.interactionId, item.label, e.currentTarget);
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
                  {value ? `${qLabel}: ${value}` : `${qLabel}`}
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
              </div>
            );
          })}
        </div>

        {!isMobile && optionSet && (
          <OptionBankPanel
            title={optionSet.title ?? 'Map / Diagram Labels'}
            optionSet={optionSet}
            allowReuse={allowReuse}
            usedLabels={usedLabels}
            pickedLabel={pickedLabel}
            onPickLabel={handlePickOption}
            disabled={disabled}
          />
        )}
        {isMobile && optionSet && (
          <MobileOptionPreview
            title={optionSet.title ?? 'Map / Diagram Labels'}
            optionSet={optionSet}
            allowReuse={allowReuse}
            usedLabels={usedLabels}
          />
        )}
        <div className="lisv2-sr-only" aria-live="polite">
          {liveAnnouncement}
        </div>
      </div>
    );
  }

  if (group.presentation === 'split-matrix') {
    const options = optionSet?.items ?? [];
    return (
      <div className="lisv2-visual-matrix-layout" data-layout="stacked-matrix">
        <div
          className="lisv2-visual-stage lisv2-visual-matrix-stage"
          data-visual-kind={group.visualKind}
        >
          <img src={group.imageUrl} alt={group.imageAlt} />
        </div>
        <div
          className="lisv2-matrix-wrap"
          role="region"
          aria-label={`${group.imageAlt} answer matrix`}
          tabIndex={0}
        >
          <table className="lisv2-table lisv2-matrix-table" aria-label={group.imageAlt}>
            <thead>
              <tr>
                <th scope="col" className="lisv2-matrix-corner-header">
                  Location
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
                        text={item.label}
                        highlights={highlightsByNode[`${group.taskGroupId}-${item.interactionId}`]}
                      />
                    </th>
                    {options.map((opt) => {
                      const upper = opt.label.toUpperCase();
                      const isChecked = current === upper;
                      const isUsedElsewhere = !allowReuse && usedLabels.has(upper) && !isChecked;
                      return (
                        <td key={opt.label} className="lisv2-matrix-opt-col">
                          <label
                            className="lisv2-matrix-cell-label"
                            data-used-elsewhere={String(isUsedElsewhere)}
                          >
                            <input
                              type="radio"
                              name={`lisv2-vis-${item.interactionId}`}
                              value={opt.label}
                              checked={isChecked}
                              disabled={disabled}
                              aria-label={`Question ${qLabel} ${item.label}: ${opt.label}`}
                              aria-description={opt.text === opt.label ? undefined : opt.text}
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

  // text-entry presentation
  return (
    <div className="lisv2-split">
      <div className="lisv2-visual-stage" data-visual-kind={group.visualKind}>
        <img src={group.imageUrl} alt={group.imageAlt} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {group.items.map((item) => {
          const numbering = projection.numbering.byInteractionId[item.interactionId];
          const qLabel = numbering?.displayRange ?? item.interactionId;
          const rawVal = answers[item.interactionId];
          const value = typeof rawVal === 'string' ? rawVal : '';
          return (
            <label
              key={item.interactionId}
              style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}
            >
              <span>
                <strong>{qLabel}. </strong>
                <HighlightableText
                  nodeId={`${group.taskGroupId}-${item.interactionId}`}
                  text={item.label}
                  highlights={highlightsByNode[`${group.taskGroupId}-${item.interactionId}`]}
                />
              </span>
              <input
                type="text"
                className="lisv2-inline-input"
                style={{ width: '100%', maxWidth: 'none', textAlign: 'left', margin: 0 }}
                data-interaction-id={item.interactionId}
                aria-label={`Question ${qLabel} ${item.label}`}
                placeholder={qLabel}
                value={value}
                disabled={disabled}
                onFocus={() => onFocusInteraction(item.interactionId)}
                onChange={(e) => onAnswerChange(item.interactionId, e.target.value)}
              />
            </label>
          );
        })}
      </div>
    </div>
  );
};
