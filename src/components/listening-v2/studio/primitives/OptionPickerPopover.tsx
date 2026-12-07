import React, { useCallback, useMemo } from 'react';
import type { ListeningV2OptionSet } from '../../../../types/listeningV2.types';
import {
  findOptionReuseConflicts,
  type OptionReuseEntry,
} from '../../../../services/listening-v2/listeningV2OptionReuse';
import { AnchoredPopover, isBlankPopoverTriggerTarget } from './AnchoredPopover';
import './primitives.css';

export const REUSE_INSTRUCTION_SENTENCE = 'You may use any letter more than once.';

const FORBID_REUSE_RE =
  /(?:you\s+)?(?:do\s+not|don't|cannot|can't|may\s+not|must\s+not|never)\s+(?:use\s+(?:any\s+)?(?:letter|option)s?\s+more\s+than\s+once|reuse\s+(?:any\s+)?(?:letter|option)s?)\.?/i;
const PERMIT_REUSE_RE =
  /(?:you\s+)?(?:may|can)\s+(?:use\s+(?:any\s+)?(?:letter|option)s?\s+more\s+than\s+once|reuse\s+(?:any\s+)?(?:letter|option)s?)/i;

export function appendReuseInstructionIfMissing(instructions: string): string {
  const trimmed = instructions.trim();
  if (!trimmed) return REUSE_INSTRUCTION_SENTENCE;
  if (FORBID_REUSE_RE.test(trimmed)) {
    return trimmed
      .replace(FORBID_REUSE_RE, REUSE_INSTRUCTION_SENTENCE)
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  }
  if (PERMIT_REUSE_RE.test(trimmed)) return trimmed;
  return `${trimmed} ${REUSE_INSTRUCTION_SENTENCE}`;
}

const GENERATED_REUSE_SENTENCE_CORE = 'You may use any letter more than once\\.?';
const GENERATED_REUSE_LEADING_LINE_RE = new RegExp(
  `^[ \\t]*${GENERATED_REUSE_SENTENCE_CORE}[ \\t]*(?:\\r?\\n){1,2}`,
  'i',
);
const GENERATED_REUSE_STANDALONE_LINE_RE = new RegExp(
  `(?:\\r?\\n){1,2}[ \\t]*${GENERATED_REUSE_SENTENCE_CORE}[ \\t]*(?=\\r?\\n|$)`,
  'gi',
);
const GENERATED_REUSE_INLINE_RE = new RegExp(
  `[ \\t]*${GENERATED_REUSE_SENTENCE_CORE}[ \\t]*`,
  'gi',
);

export function removeReuseInstruction(instructions: string): string {
  const withoutLeading = instructions.replace(GENERATED_REUSE_LEADING_LINE_RE, '');
  const withoutStandalone = withoutLeading.replace(GENERATED_REUSE_STANDALONE_LINE_RE, '');
  const withoutInline = withoutStandalone.replace(
    GENERATED_REUSE_INLINE_RE,
    (match, offset: number, full: string) => {
      const before = offset > 0 ? full[offset - 1] : '';
      const after = offset + match.length < full.length ? full[offset + match.length] : '';
      if (
        before &&
        before !== '\n' &&
        before !== '\r' &&
        after &&
        after !== '\n' &&
        after !== '\r'
      ) {
        return ' ';
      }
      return '';
    },
  );
  return withoutInline.trim();
}

export interface OptionPickerPopoverProps {
  readonly open: boolean;
  readonly questionLabel: string;
  readonly interactionId: string;
  readonly optionSet: ListeningV2OptionSet;
  readonly selectedLabels: readonly string[];
  readonly allowReuse: boolean;
  readonly multiAlternative?: boolean;
  readonly groupEntries?: readonly OptionReuseEntry[];
  readonly groupInstructions?: string;
  readonly onChangeSelected: (nextLabels: readonly string[]) => void;
  readonly onEnableReuse?: (nextInstructions: string) => void;
  readonly onRemoveBlank?: (interactionId: string) => void;
  readonly onClose: () => void;
  readonly anchorEl?: HTMLElement | null;
  readonly restoreFocusTo?: HTMLElement | null;
}

export const OptionPickerPopover: React.FC<OptionPickerPopoverProps> = ({
  open,
  questionLabel,
  interactionId,
  optionSet,
  selectedLabels,
  allowReuse,
  multiAlternative = false,
  groupEntries = [],
  groupInstructions = '',
  onChangeSelected,
  onEnableReuse,
  onRemoveBlank,
  onClose,
  anchorEl,
  restoreFocusTo,
}) => {
  const allowedInteractionIds = useMemo(() => {
    if (groupEntries.length === 0) return undefined;
    return new Set(groupEntries.map((entry) => entry.id));
  }, [groupEntries]);

  const shouldIgnoreOutsideClick = useCallback(
    (target: EventTarget) => isBlankPopoverTriggerTarget(target, allowedInteractionIds),
    [allowedInteractionIds],
  );

  const normalizedSelected = useMemo(
    () => new Set(selectedLabels.map((label) => label.trim().toUpperCase()).filter(Boolean)),
    [selectedLabels],
  );

  const reuseConflict = useMemo(() => {
    if (allowReuse) return undefined;
    return findOptionReuseConflicts(groupEntries).components.find(({ ids }) => ids.includes(interactionId));
  }, [allowReuse, groupEntries, interactionId]);

  const handleToggleOption = (label: string) => {
    const upper = label.trim().toUpperCase();
    if (!multiAlternative) {
      onChangeSelected([upper]);
      return;
    }

    if (normalizedSelected.has(upper)) {
      onChangeSelected(selectedLabels.filter((l) => l.trim().toUpperCase() !== upper));
    } else {
      onChangeSelected([...selectedLabels, upper]);
    }
  };

  return (
    <AnchoredPopover
      open={open}
      anchorEl={anchorEl}
      restoreFocusTo={restoreFocusTo}
      ariaLabel={`Q${questionLabel} option picker`}
      className="lisv2-prim-popover lisv2-option-popover"
      onClose={onClose}
      shouldIgnoreOutsideClick={shouldIgnoreOutsideClick}
      header={
        <header className="lisv2-prim-popover-header">
          <h2 className="lisv2-prim-popover-title">
            <span className="lisv2-prim-popover-question">Q{questionLabel}</span>
            <span>{optionSet.title || 'Choose an option'}</span>
          </h2>
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            aria-label="Close option picker"
            onClick={onClose}
          >
            Close
          </button>
        </header>
      }
      footer={
        onRemoveBlank ? (
          <footer className="lisv2-prim-popover-footer">
            <button
              type="button"
              className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-danger"
              onClick={() => onRemoveBlank(interactionId)}
            >
              Remove blank
            </button>
          </footer>
        ) : null
      }
    >
      {reuseConflict && (
        <div role="status" className="lisv2-prim-warning-box">
          <div className="lisv2-prim-warning-text">
            Option conflict: {reuseConflict.labels.join(', ')}. These questions need distinct
            answers while reuse is off.
          </div>
          {onEnableReuse && (
            <div className="lisv2-prim-warning-actions">
              <button
                type="button"
                className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-primary"
                onClick={() => onEnableReuse(appendReuseInstructionIfMissing(groupInstructions))}
              >
                Allow reuse
              </button>
            </div>
          )}
        </div>
      )}

      <div className="lisv2-prim-option-grid" role="group" aria-label="Available options">
        {optionSet.items.map((item) => {
          const upper = item.label.trim().toUpperCase();
          const isSelected = normalizedSelected.has(upper);
          const isConflicting =
            isSelected && reuseConflict?.labels.includes(upper);

          return (
            <button
              key={item.label}
              type="button"
              className={`lisv2-prim-option-chip${isSelected ? ' is-selected' : ''}${
                isConflicting ? ' is-conflict' : ''
              }`}
              aria-pressed={isSelected}
              onClick={() => handleToggleOption(item.label)}
            >
              <span className="lisv2-prim-option-letter">{item.label}</span>
              <span className="lisv2-prim-option-text">{item.text}</span>
              <span className="lisv2-prim-option-check" aria-hidden="true">
                {isSelected ? '✓' : ''}
              </span>
            </button>
          );
        })}
      </div>
    </AnchoredPopover>
  );
};
