import React from 'react';
import type {
  ListeningV2OptionItem,
  ListeningV2OptionSet,
} from '../../../../types/listeningV2.types';
import {
  appendReuseInstructionIfMissing,
  removeReuseInstruction,
} from './OptionPickerPopover';
import './primitives.css';

export type OptionBankLabelRemap = Readonly<Record<string, string | null>>;

export interface OptionBankChangeMeta {
  readonly kind: 'text' | 'add' | 'remove' | 'reorder';
  readonly label?: string;
}

export interface OptionBankPanelProps {
  readonly title?: string;
  readonly optionSet: ListeningV2OptionSet;
  readonly allowReuse?: boolean;
  readonly groupInstructions?: string;
  readonly disabled?: boolean;
  readonly onChange: (
    nextOptionSet: ListeningV2OptionSet,
    labelRemap?: OptionBankLabelRemap,
    meta?: OptionBankChangeMeta,
  ) => void;
  readonly onToggleAllowReuse?: (nextAllowReuse: boolean, nextInstructions?: string) => void;
  /** Optional slot for per-option actions (e.g. M3 option image attachment). */
  readonly renderOptionAction?: (item: ListeningV2OptionItem, index: number) => React.ReactNode;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function labelForIndex(index: number): string {
  return LETTERS[index] ?? String(index + 1);
}

function nextUnusedLabel(existingItems: readonly ListeningV2OptionItem[]): string {
  const used = new Set(existingItems.map((item) => item.label.trim().toUpperCase()));
  for (let i = 0; i < LETTERS.length; i += 1) {
    const candidate = LETTERS[i]!;
    if (!used.has(candidate)) return candidate;
  }
  let num = existingItems.length + 1;
  while (used.has(String(num))) {
    num += 1;
  }
  return String(num);
}

export const OptionBankPanel: React.FC<OptionBankPanelProps> = ({
  title,
  optionSet,
  allowReuse,
  groupInstructions = '',
  disabled = false,
  onChange,
  onToggleAllowReuse,
  renderOptionAction,
}) => {
  const displayTitle = title ?? optionSet.title ?? 'Option Bank';

  const handleTextChange = (index: number, nextText: string) => {
    const editedLabel = optionSet.items[index]?.label;
    const nextItems = optionSet.items.map((item, idx) =>
      idx === index ? { ...item, text: nextText } : item,
    );
    onChange({ ...optionSet, items: nextItems }, undefined, { kind: 'text', label: editedLabel });
  };

  const handleAddOption = () => {
    const nextLabel = nextUnusedLabel(optionSet.items);
    onChange(
      {
        ...optionSet,
        items: [...optionSet.items, { label: nextLabel, text: `Option ${nextLabel}` }],
      },
      undefined,
      { kind: 'add', label: nextLabel },
    );
  };

  const handleRemoveOption = (index: number) => {
    if (optionSet.items.length <= 2) return;
    const removedLabel = optionSet.items[index]?.label;
    const labelRemap: Record<string, string | null> = {};
    let nextIdx = 0;
    const nextItems: ListeningV2OptionItem[] = [];

    optionSet.items.forEach((item, i) => {
      if (i === index) {
        labelRemap[item.label] = null;
        return;
      }
      const nextLabel = labelForIndex(nextIdx);
      labelRemap[item.label] = nextLabel;
      nextIdx += 1;
      nextItems.push({ ...item, label: nextLabel });
    });

    onChange({ ...optionSet, items: nextItems }, labelRemap, { kind: 'remove', label: removedLabel });
  };

  const handleMoveOption = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= optionSet.items.length) return;

    const reordered = [...optionSet.items];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved!);

    const labelRemap: Record<string, string | null> = {};
    const relabelled = reordered.map((item, idx) => {
      const nextLabel = labelForIndex(idx);
      labelRemap[item.label] = nextLabel;
      return { ...item, label: nextLabel };
    });

    onChange({ ...optionSet, items: relabelled }, labelRemap, {
      kind: 'reorder',
      label: moved?.label,
    });
  };

  return (
    <section className="lisv2-prim-panel lisv2-studio-option-bank" aria-label={displayTitle}>
      <div className="lisv2-prim-panel-header">
        <strong className="lisv2-prim-panel-title">{displayTitle}</strong>
        <div className="lisv2-prim-inline-row">
          {typeof allowReuse === 'boolean' && onToggleAllowReuse && (
            <label className="lisv2-prim-checkbox">
              <input
                type="checkbox"
                checked={allowReuse}
                disabled={disabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onToggleAllowReuse(
                    checked,
                    checked
                      ? appendReuseInstructionIfMissing(groupInstructions)
                      : removeReuseInstruction(groupInstructions),
                  );
                }}
              />
              <span>Allow reuse</span>
            </label>
          )}
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            disabled={disabled}
            onClick={handleAddOption}
          >
            + Add option
          </button>
        </div>
      </div>

      <div className="lisv2-prim-option-bank-list">
        {optionSet.items.map((item, idx) => (
          <div key={item.label} className="lisv2-prim-option-bank-row">
            <span className="lisv2-prim-option-letter">{item.label}</span>
            <input
              type="text"
              className="lisv2-prim-input"
              aria-label={`${displayTitle} option ${item.label}`}
              value={item.text}
              disabled={disabled}
              onChange={(e) => handleTextChange(idx, e.target.value)}
            />
            {renderOptionAction?.(item, idx)}
            <div className="lisv2-prim-option-bank-actions">
              <button
                type="button"
                className="lisv2-studio-btn lisv2-studio-btn-compact"
                aria-label={`Move option ${item.label} up`}
                disabled={disabled || idx === 0}
                onClick={() => handleMoveOption(idx, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="lisv2-studio-btn lisv2-studio-btn-compact"
                aria-label={`Move option ${item.label} down`}
                disabled={disabled || idx === optionSet.items.length - 1}
                onClick={() => handleMoveOption(idx, 1)}
              >
                ↓
              </button>
              {optionSet.items.length > 2 && (
                <button
                  type="button"
                  className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-danger"
                  aria-label={`Remove option ${item.label}`}
                  disabled={disabled}
                  onClick={() => handleRemoveOption(idx)}
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
