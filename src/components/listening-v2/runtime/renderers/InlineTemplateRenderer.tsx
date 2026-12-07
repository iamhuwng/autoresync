import React from 'react';
import type { ListeningV2OptionSet } from '../../../../types/listeningV2.types';
import type { ListeningV2RawAnswers } from '../../../../services/listening-v2/listeningV2Grading.service';
import type { ListeningV2StudentProjection } from '../../../../services/listening-v2/listeningV2Projection.service';
import {
  hasAnyRichMarks,
  hasCanonicalRichMarkup,
  parseRichTemplate,
  type ListeningV2RichMarks,
  type ListeningV2RichSegment,
} from '../../../../services/listening-v2/listeningV2RichText';
import type { ListeningV2Highlight } from '../listeningV2Runtime.types';

export interface HighlightableTextProps {
  readonly nodeId: string;
  readonly text: string;
  readonly highlights?: readonly ListeningV2Highlight[];
}

interface RichTextRun {
  readonly text: string;
  readonly marks: ListeningV2RichMarks;
}

function wrapMarkedNode(
  content: React.ReactNode,
  marks: ListeningV2RichMarks,
  key: string,
): React.ReactNode {
  let node: React.ReactNode = content;
  if (marks.strike) node = <s>{node}</s>;
  if (marks.underline) node = <u>{node}</u>;
  if (marks.italic) node = <em>{node}</em>;
  if (marks.bold) node = <strong>{node}</strong>;
  if (marks.fontSize) {
    node = <span className={`lisv2-rt-fs-${marks.fontSize}`}>{node}</span>;
  }
  return <React.Fragment key={key}>{node}</React.Fragment>;
}

const RichHighlightableRuns: React.FC<{
  readonly nodeId?: string;
  readonly runs: readonly RichTextRun[];
  readonly highlights?: readonly ListeningV2Highlight[];
}> = ({ nodeId, runs, highlights }) => {
  if (!highlights || highlights.length === 0) {
    return (
      <span data-allow-select="" data-highlight-node-id={nodeId}>
        {runs.map((run, idx) =>
          hasAnyRichMarks(run.marks)
            ? wrapMarkedNode(run.text, run.marks, `r-${idx}`)
            : <React.Fragment key={`r-${idx}`}>{run.text}</React.Fragment>,
        )}
      </span>
    );
  }

  const totalLength = runs.reduce((sum, run) => sum + run.text.length, 0);
  const sorted = [...highlights]
    .filter((h) => h.start < h.end && h.start < totalLength && h.end > 0)
    .sort((a, b) => a.start - b.start);

  const renderedRuns: React.ReactNode[] = [];
  let offset = 0;

  for (let rIdx = 0; rIdx < runs.length; rIdx += 1) {
    const run = runs[rIdx]!;
    const runStart = offset;
    const runEnd = offset + run.text.length;
    offset = runEnd;

    const pieces: React.ReactNode[] = [];
    let cursor = runStart;

    for (const hl of sorted) {
      if (hl.end <= runStart) continue;
      if (hl.start >= runEnd) break;
      const start = Math.max(cursor, hl.start);
      const end = Math.min(runEnd, hl.end);
      if (start > cursor) {
        pieces.push(
          <React.Fragment key={`t-${rIdx}-${cursor}`}>
            {run.text.slice(cursor - runStart, start - runStart)}
          </React.Fragment>,
        );
      }
      if (end > start) {
        pieces.push(
          <mark key={`${hl.id}-${rIdx}-${start}`} className="lisv2-highlight" data-highlight-id={hl.id}>
            {run.text.slice(start - runStart, end - runStart)}
          </mark>,
        );
        cursor = end;
      }
    }

    if (cursor < runEnd) {
      pieces.push(
        <React.Fragment key={`t-${rIdx}-${cursor}`}>
          {run.text.slice(cursor - runStart)}
        </React.Fragment>,
      );
    }

    renderedRuns.push(
      hasAnyRichMarks(run.marks)
        ? wrapMarkedNode(pieces, run.marks, `r-${rIdx}`)
        : <React.Fragment key={`r-${rIdx}`}>{pieces}</React.Fragment>,
    );
  }

  return (
    <span data-allow-select="" data-highlight-node-id={nodeId}>
      {renderedRuns}
    </span>
  );
};

/**
 * Renders text (plain or canonical Listening V2 rich formatting) with user highlights
 * using safe React node slicing (zero raw HTML injection).
 */
export const HighlightableText: React.FC<HighlightableTextProps> = ({
  nodeId,
  text,
  highlights,
}) => {
  if (!hasCanonicalRichMarkup(text)) {
    return (
      <RichHighlightableRuns
        nodeId={nodeId}
        runs={text ? [{ text, marks: {} }] : []}
        highlights={highlights}
      />
    );
  }

  const paragraphs = parseRichTemplate(text);
  const toTextRuns = (segs: readonly ListeningV2RichSegment[]): RichTextRun[] =>
    segs.map((seg) =>
      seg.type === 'text'
        ? { text: seg.text, marks: seg.marks }
        : { text: `{{${seg.interactionId}}}`, marks: {} },
    );

  if (paragraphs.length === 1) {
    const para = paragraphs[0]!;
    const content = (
      <RichHighlightableRuns
        nodeId={nodeId}
        runs={toTextRuns(para.segments)}
        highlights={highlights}
      />
    );
    if (para.align !== 'left') {
      return (
        <span className={`lisv2-rt-block lisv2-rt-align-${para.align}`} data-align={para.align}>
          {content}
        </span>
      );
    }
    return content;
  }

  let offset = 0;
  return (
    <span data-allow-select="" data-highlight-node-id={nodeId}>
      {paragraphs.map((para, pIdx) => {
        const runs = toTextRuns(para.segments);
        const start = offset;
        offset += runs.reduce((sum, run) => sum + run.text.length, 0);
        return (
          <span
            key={`${nodeId}-p-${pIdx}`}
            className={`lisv2-rt-block lisv2-rt-align-${para.align}`}
            data-align={para.align}
          >
            <RichHighlightableRuns
              runs={runs}
              highlights={highlights?.map((hl) => ({ ...hl, start: hl.start - start, end: hl.end - start }))}
            />
          </span>
        );
      })}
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
  const paragraphs = parseRichTemplate(template);

  const renderParagraphSegments = (
    segments: readonly ListeningV2RichSegment[],
    paraPrefix: string,
  ): React.ReactNode[] => {
    const nodes: React.ReactNode[] = [];
    let pendingRuns: RichTextRun[] = [];
    let chunkIndex = 0;

    const flushRuns = () => {
      if (pendingRuns.length === 0) return;
      const nodeId = `${paraPrefix}-seg-${chunkIndex}`;
      chunkIndex += 1;
      const runs = pendingRuns;
      pendingRuns = [];
      nodes.push(
        <RichHighlightableRuns
          key={nodeId}
          nodeId={nodeId}
          runs={runs}
          highlights={highlightsByNode[nodeId]}
        />,
      );
    };

    for (const seg of segments) {
      if (seg.type === 'text') {
        if (seg.text) {
          pendingRuns.push({ text: seg.text, marks: seg.marks });
        }
        continue;
      }

      flushRuns();
      chunkIndex += 1;

      const interactionId = seg.interactionId;
      const numbering = projection.numbering.byInteractionId[interactionId];
      const qLabel = numbering?.displayRange ?? interactionId;
      const rawVal = answers[interactionId];
      const value = typeof rawVal === 'string' ? rawVal : '';

      if (mode === 'text') {
        nodes.push(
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
          />,
        );
        continue;
      }

      const optionItem = value
        ? optionSet?.items.find((o) => o.label.toUpperCase() === value.toUpperCase())
        : undefined;
      const displayValue = optionItem ? `${optionItem.label}: ${optionItem.text}` : value;

      nodes.push(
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
        </span>,
      );
    }

    flushRuns();
    return nodes;
  };

  if (paragraphs.length === 1 && paragraphs[0]!.align === 'left') {
    return <>{renderParagraphSegments(paragraphs[0]!.segments, nodeIdPrefix)}</>;
  }

  return (
    <>
      {paragraphs.map((para, pIdx) => (
        <span
          key={`${nodeIdPrefix}-p-${pIdx}`}
          className={`lisv2-rt-block lisv2-rt-para lisv2-rt-align-${para.align}`}
          data-align={para.align}
        >
          {renderParagraphSegments(
            para.segments,
            pIdx === 0 ? nodeIdPrefix : `${nodeIdPrefix}-p${pIdx}`,
          )}
        </span>
      ))}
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
