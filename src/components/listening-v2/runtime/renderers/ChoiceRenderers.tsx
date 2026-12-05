import React from 'react';
import type {
  ListeningV2MultipleChoiceGroup,
  ListeningV2MultipleSelectGroup,
} from '../../../../types/listeningV2.types';
import type { ListeningV2TaskRendererProps } from '../listeningV2Runtime.types';
import { HighlightableText } from './InlineTemplateRenderer';

export type ChoiceTaskGroup =
  | ListeningV2MultipleChoiceGroup
  | ListeningV2MultipleSelectGroup;

export const ChoiceRenderers: React.FC<ListeningV2TaskRendererProps<ChoiceTaskGroup>> = ({
  group,
  projection,
  answers,
  onAnswerChange,
  onFocusInteraction,
  highlightsByNode,
  disabled = false,
}) => {
  if (group.taskType === 'multiple-choice') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
        {group.items.map((item) => {
          const numbering = projection.numbering.byInteractionId[item.interactionId];
          const qLabel = numbering?.displayRange ?? item.interactionId;
          const optionSet = projection.optionSets[item.optionSetId];
          const rawVal = answers[item.interactionId];
          const selected = typeof rawVal === 'string' ? rawVal.toUpperCase() : '';

          return (
            <fieldset
              key={item.interactionId}
              data-interaction-id={item.interactionId}
              style={{ border: 'none', margin: 0, padding: 0 }}
            >
              <legend style={{ fontWeight: 700, marginBottom: '0.5rem' }}>
                <span>{qLabel}. </span>
                <HighlightableText
                  nodeId={`${group.taskGroupId}-${item.interactionId}-prompt`}
                  text={item.prompt}
                  highlights={highlightsByNode[`${group.taskGroupId}-${item.interactionId}-prompt`]}
                />
              </legend>
              <div className="lisv2-choice-list" role="radiogroup" aria-label={`Question ${qLabel}`}>
                {(optionSet?.items ?? []).map((opt) => {
                  const isChecked = selected === opt.label.toUpperCase();
                  return (
                    <label
                      key={opt.label}
                      className="lisv2-choice-option"
                      data-checked={String(isChecked)}
                    >
                      <input
                        type="radio"
                        name={`lisv2-mc-${item.interactionId}`}
                        value={opt.label}
                        checked={isChecked}
                        disabled={disabled}
                        onFocus={() => onFocusInteraction(item.interactionId)}
                        onChange={() => onAnswerChange(item.interactionId, opt.label)}
                      />
                      <strong>{opt.label}</strong>
                      <span>
                        <HighlightableText
                          nodeId={`${group.taskGroupId}-${item.interactionId}-opt-${opt.label}`}
                          text={opt.text}
                          highlights={highlightsByNode[`${group.taskGroupId}-${item.interactionId}-opt-${opt.label}`]}
                        />
                        {opt.imageUrl && (
                          <img
                            src={opt.imageUrl}
                            alt={`Option ${opt.label}`}
                            style={{ display: 'block', maxWidth: '12rem', marginTop: '0.375rem' }}
                          />
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
      </div>
    );
  }

  // multiple-select
  const numbering = projection.numbering.byInteractionId[group.interactionId];
  const qLabel = numbering?.displayRange ?? group.interactionId;
  const optionSet = projection.optionSets[group.optionSetId];
  const rawVal = answers[group.interactionId];
  const selectedList = Array.isArray(rawVal)
    ? rawVal.map((v) => String(v).toUpperCase())
    : [];
  const limit = group.selectionLimit;
  const atCap = selectedList.length >= limit;

  const handleToggle = (label: string) => {
    if (disabled) return;
    const upper = label.toUpperCase();
    onFocusInteraction(group.interactionId);
    if (selectedList.includes(upper)) {
      onAnswerChange(
        group.interactionId,
        selectedList.filter((v) => v !== upper),
      );
      return;
    }
    if (atCap) return;
    onAnswerChange(group.interactionId, [...selectedList, label]);
  };

  return (
    <fieldset
      data-interaction-id={group.interactionId}
      style={{ border: 'none', margin: 0, padding: 0 }}
    >
      <legend style={{ fontWeight: 700, marginBottom: '0.375rem' }}>
        <span>Questions {qLabel}: </span>
        <HighlightableText
          nodeId={`${group.taskGroupId}-prompt`}
          text={group.prompt}
          highlights={highlightsByNode[`${group.taskGroupId}-prompt`]}
        />
      </legend>
      <p
        aria-live="polite"
        style={{ margin: '0 0 0.625rem', fontSize: '0.875rem', fontWeight: 600 }}
      >
        Selected {selectedList.length} of {limit}
        {atCap ? ' — deselect an option to change your choice' : ''}
      </p>
      <div className="lisv2-choice-list">
        {(optionSet?.items ?? []).map((opt) => {
          const isChecked = selectedList.includes(opt.label.toUpperCase());
          const isOptionDisabled = disabled || (!isChecked && atCap);
          return (
            <label
              key={opt.label}
              className="lisv2-choice-option"
              data-checked={String(isChecked)}
            >
              <input
                type="checkbox"
                value={opt.label}
                checked={isChecked}
                disabled={isOptionDisabled}
                aria-label={`Questions ${qLabel} option ${opt.label}: ${opt.text}`}
                onFocus={() => onFocusInteraction(group.interactionId)}
                onChange={() => handleToggle(opt.label)}
              />
              <strong>{opt.label}</strong>
              <span>
                <HighlightableText
                  nodeId={`${group.taskGroupId}-opt-${opt.label}`}
                  text={opt.text}
                  highlights={highlightsByNode[`${group.taskGroupId}-opt-${opt.label}`]}
                />
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
};
