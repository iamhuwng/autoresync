import React from 'react';
import type { ListeningV2OptionSet } from '../../../../types/listeningV2.types';
import type { ListeningV2RawAnswers } from '../../../../services/listening-v2/listeningV2Grading.service';
import type { ListeningV2StudentProjection } from '../../../../services/listening-v2/listeningV2Projection.service';
import type { ListeningV2Highlight } from '../listeningV2Runtime.types';

const TEMPLATE_SPLIT_PATTERN = /(\{\{\s*[a-zA-Z0-9_-]+\s*\}\})/g;
const TEMPLATE_ID_PATTERN = /^\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}$/;

export interface HighlightableTextProps {
  readonly nodeId: string;
  readonly text: string;
  readonly highlights?: readonly ListeningV2Highlight[];
}

/**
 * Renders text with user highlights using safe React node slicing.
 */
export const HighlightableText: React.FC<HighlightableTextProps> = ({
  nodeId,
  text,
  highlights,
}) => {
  if (!highlights || highlights.length === 0) {
    return (
      <span data-allow-select="" data-highlight-node-id={nodeId}>
        {text}
      </span>
    );
  }

  const sorted = [...highlights]
    .filter((h) => h.start < h.end && h.start < text.length && h.end > 0)
    .sort((a, b) => a.start - b.start);

  const nodes: React.ReactNode[] = [];
  let cursor = 0;

  for (const hl of sorted) {
    const start = Math.max(cursor, Math.min(text.length, hl.start));
    const end = Math.max(start, Math.min(text.length, hl.end));
    if (start > cursor) {
      nodes.push(<React.Fragment key={`t-${cursor}`}>{text.slice(cursor, start)}</React.Fragment>);
    }
    if (end > start) {
      nodes.push(
        <mark key={hl.id} className="lisv2-highlight" data-highlight-id={hl.id}>
          {text.slice(start, end)}
        </mark>,
      );
      cursor = end;
    }
  }

  if (cursor < text.length) {
    nodes.push(<React.Fragment key={`t-${cursor}`}>{text.slice(cursor)}</React.Fragment>);
  }

  return (
    <span data-allow-select="" data-highlight-node-id={nodeId}>
      {nodes}
    </span>
  );
};

export interface InlineTemplateRendererProps {
  readonly nodeIdPrefix: string;
  readonly template: string;
  readonly mode: 'text' | 'option-slot';
  readonly projection: ListeningV2StudentProjection;
  readonly answers: ListeningV2RawAnswers;
  readonly onAnswerChange: (interactionId: string, value: string) => void;
  readonly activeInteractionId: string | null;
  readonly onFocusInteraction: (interactionId: string) => void;
  readonly highlightsByNode: Readonly<Record<string, readonly ListeningV2Highlight[]>>;
  readonly optionSet?: ListeningV2OptionSet;
  readonly onSlotClick?: (interactionId: string, triggerEl?: HTMLElement | null) => void;
  readonly onSlotDrop?: (interactionId: string, label: string) => void;
  readonly disabled?: boolean;
}

export const InlineTemplateRenderer: React.FC<InlineTemplateRendererProps> = ({
  nodeIdPrefix,
  template,
  mode,
  projection,
  answers,
  onAnswerChange,
  activeInteractionId,
  onFocusInteraction,
  highlightsByNode,
  optionSet,
  onSlotClick,
  onSlotDrop,
  disabled = false,
}) => {
  const parts = template.split(TEMPLATE_SPLIT_PATTERN);

  return (
    <>
      {parts.map((segment, index) => {
        const match = TEMPLATE_ID_PATTERN.exec(segment);
        if (!match) {
          if (!segment) return null;
          const nodeId = `${nodeIdPrefix}-seg-${index}`;
          return (
            <HighlightableText
              key={nodeId}
              nodeId={nodeId}
              text={segment}
              highlights={highlightsByNode[nodeId]}
            />
          );
        }

        const interactionId = match[1]!;
        const numbering = projection.numbering.byInteractionId[interactionId];
        const qLabel = numbering?.displayRange ?? interactionId;
        const rawVal = answers[interactionId];
        const value = typeof rawVal === 'string' ? rawVal : '';

        if (mode === 'text') {
          return (
            <input
              key={interactionId}
              type="text"
              className="lisv2-inline-input"
              data-interaction-id={interactionId}
              aria-label={`Question ${qLabel}`}
              placeholder={qLabel}
              value={value}
              disabled={disabled}
              onFocus={() => onFocusInteraction(interactionId)}
              onChange={(e) => onAnswerChange(interactionId, e.target.value)}
            />
          );
        }

        const optionItem = value
          ? optionSet?.items.find((o) => o.label.toUpperCase() === value.toUpperCase())
          : undefined;
        const displayValue = optionItem ? `${optionItem.label}: ${optionItem.text}` : value;

        return (
          <span key={interactionId} className="lisv2-slot-wrap">
            <button
              type="button"
              className="lisv2-slot-btn"
              data-interaction-id={interactionId}
              data-filled={String(Boolean(value))}
              data-active={String(activeInteractionId === interactionId)}
              aria-label={`Question ${qLabel} slot${displayValue ? `: ${displayValue}` : ' (empty)'}`}
              disabled={disabled}
              onClick={(e) => {
                onFocusInteraction(interactionId);
                onSlotClick?.(interactionId, e.currentTarget);
              }}
              onKeyDown={(e) => {
                if ((e.key === 'Backspace' || e.key === 'Delete') && value && !disabled) {
                  e.preventDefault();
                  onAnswerChange(interactionId, '');
                }
              }}
              onDragOver={(e) => {
                if (!disabled) e.preventDefault();
              }}
              onDrop={(e) => {
                if (disabled) return;
                e.preventDefault();
                const label = e.dataTransfer.getData('text/plain').trim();
                if (label) {
                  onSlotDrop ? onSlotDrop(interactionId, label) : onAnswerChange(interactionId, label);
                }
              }}
            >
              {value ? displayValue : qLabel}
            </button>
            {value && !disabled && (
              <button
                type="button"
                className="lisv2-slot-clear"
                aria-label={`Clear Question ${qLabel}`}
                onClick={() => onAnswerChange(interactionId, '')}
              >
                ×
              </button>
            )}
          </span>
        );
      })}
    </>
  );
};

export interface OptionBankPanelProps {
  readonly title: string;
  readonly optionSet: ListeningV2OptionSet;
  readonly allowReuse: boolean;
  readonly usedLabels: ReadonlySet<string>;
  readonly pickedLabel: string | null;
  readonly onPickLabel: (label: string) => void;
  readonly disabled?: boolean;
}

export const OptionBankPanel: React.FC<OptionBankPanelProps> = ({
  title,
  optionSet,
  allowReuse,
  usedLabels,
  pickedLabel,
  onPickLabel,
  disabled = false,
}) => {
  return (
    <aside className="lisv2-option-bank" aria-label={title}>
      <h4 className="lisv2-option-bank-title">{title}</h4>
      <div className="lisv2-option-bank-list">
        {optionSet.items.map((item) => {
          const upper = item.label.toUpperCase();
          const isUsed = !allowReuse && usedLabels.has(upper);
          const isPicked = pickedLabel?.toUpperCase() === upper;

          return (
            <button
              key={item.label}
              type="button"
              className="lisv2-option-chip"
              draggable={!disabled && !isUsed}
              disabled={disabled || isUsed}
              data-used={String(isUsed)}
              data-selected={String(isPicked)}
              aria-pressed={isPicked}
              onClick={() => onPickLabel(item.label)}
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', item.label);
                e.dataTransfer.effectAllowed = 'move';
              }}
            >
              <strong>{item.label}</strong>
              <span>{item.text}</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
};

export interface MobileOptionPreviewProps {
  readonly title: string;
  readonly optionSet: ListeningV2OptionSet;
  readonly allowReuse: boolean;
  readonly usedLabels: ReadonlySet<string>;
}

export const MobileOptionPreview: React.FC<MobileOptionPreviewProps> = ({
  title,
  optionSet,
  allowReuse,
  usedLabels,
}) => {
  const [expanded, setExpanded] = React.useState(false);

  return (
    <div style={{ marginTop: '0.75rem' }}>
      <button
        type="button"
        className="lisv2-btn"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        {expanded ? `Hide ${title}` : `View options (${optionSet.items.length})`}
      </button>
      {expanded && (
        <ul
          className="lisv2-option-bank"
          style={{ marginTop: '0.5rem', listStyle: 'none', paddingLeft: '0.875rem' }}
        >
          {optionSet.items.map((item) => {
            const isUsed = !allowReuse && usedLabels.has(item.label.toUpperCase());
            return (
              <li
                key={item.label}
                style={{
                  padding: '0.25rem 0',
                  opacity: isUsed ? 0.55 : 1,
                }}
              >
                <strong>{item.label}.</strong> {item.text}
                {isUsed ? ' (used)' : ''}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
