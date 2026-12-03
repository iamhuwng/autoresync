import React from 'react';
import type { ListeningV2OptionSet } from '../../../../types/listeningV2.types';

export type OptionLabelRemap = Readonly<Record<string, string | null>>;

export interface OptionSetEditorProps {
  readonly title?: string;
  readonly optionSet: ListeningV2OptionSet;
  readonly onChange: (next: ListeningV2OptionSet, labelRemap?: OptionLabelRemap) => void;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const OptionSetEditor: React.FC<OptionSetEditorProps> = ({
  title = 'Option Bank',
  optionSet,
  onChange,
}) => {
  const updateItem = (index: number, patch: { text?: string; imageUrl?: string }) => {
    const nextItems = optionSet.items.map((item, idx) =>
      idx === index ? { ...item, ...patch } : item,
    );
    onChange({ ...optionSet, items: nextItems });
  };

  const addOption = () => {
    const nextLabel = LETTERS[optionSet.items.length] ?? String(optionSet.items.length + 1);
    onChange({
      ...optionSet,
      items: [...optionSet.items, { label: nextLabel, text: `Option ${nextLabel}` }],
    });
  };

  const removeOption = (index: number) => {
    if (optionSet.items.length <= 2) return;
    const labelRemap: Record<string, string | null> = {};
    let nextIdx = 0;
    const filtered = optionSet.items.reduce<Array<{ label: string; text: string; imageUrl?: string }>>(
      (acc, item, i) => {
        if (i === index) {
          labelRemap[item.label] = null;
          return acc;
        }
        const nextLabel = LETTERS[nextIdx] ?? String(nextIdx + 1);
        labelRemap[item.label] = nextLabel;
        nextIdx += 1;
        acc.push({ ...item, label: nextLabel });
        return acc;
      },
      [],
    );
    onChange({ ...optionSet, items: filtered }, labelRemap);
  };

  return (
    <div className="lisv2-studio-subcard">
      <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
        <strong style={{ fontSize: '0.8125rem' }}>{title}</strong>
        <button type="button" className="lisv2-studio-btn" onClick={addOption}>
          + Add option
        </button>
      </div>
      {optionSet.items.map((item, idx) => (
        <div key={item.label} className="lisv2-studio-row">
          <span className="lisv2-studio-range-badge">{item.label}</span>
          <input
            type="text"
            className="lisv2-studio-input"
            style={{ flex: 1 }}
            aria-label={`${title} option ${item.label}`}
            value={item.text}
            onChange={(e) => updateItem(idx, { text: e.target.value })}
          />
          {optionSet.items.length > 2 && (
            <button
              type="button"
              className="lisv2-studio-btn lisv2-studio-btn-danger"
              aria-label={`Remove option ${item.label}`}
              onClick={() => removeOption(idx)}
            >
              Remove
            </button>
          )}
        </div>
      ))}
    </div>
  );
};
