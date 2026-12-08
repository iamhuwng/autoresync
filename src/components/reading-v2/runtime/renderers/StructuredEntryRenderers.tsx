import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ReadingV2ProjectedInteraction } from '../../../../services/reading-v2/readingV2Projection.service';
import type { ReadingV2TableCellContent } from '../../../../types/readingV2.types';
import { ReadingV2FormattedText } from '../../shared/ReadingV2FormattedText';
import { HighlightableRuntimeText } from '../components/ReadingV2HighlightContext';
import { ReadingV2InternalPasteChip } from '../components/ReadingV2InternalPasteContext';
import type { FamilyRendererProps } from '../readingV2Runtime.types';
import {
  getAnchoredInteraction,
  getQuestionAnchorId,
  isAnswered,
} from '../readingV2RuntimeHelpers';
import { InlineAnswerText } from './InlineAnswerControls';

const OVERLAP_X_THRESHOLD_PERCENT = 12;
const OVERLAP_Y_THRESHOLD_PERCENT = 8;
const DIAGRAM_MIN_ZOOM = 100;
const DIAGRAM_MAX_ZOOM = 200;
const DIAGRAM_ZOOM_STEP = 25;

export function hasOverlappingDiagramHotspots(
  hotspots: readonly { readonly xPercent: number; readonly yPercent: number }[],
): boolean {
  for (let i = 0; i < hotspots.length; i += 1) {
    const a = hotspots[i]!;
    for (let j = i + 1; j < hotspots.length; j += 1) {
      const b = hotspots[j]!;
      if (
        Math.abs(a.xPercent - b.xPercent) <= OVERLAP_X_THRESHOLD_PERCENT
        && Math.abs(a.yPercent - b.yPercent) <= OVERLAP_Y_THRESHOLD_PERCENT
      ) {
        return true;
      }
    }
  }
  return false;
}

function ScrollableTableContainer({
  isMobile,
  children,
}: {
  readonly isMobile?: boolean;
  readonly children: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [hasOverflow, setHasOverflow] = useState(Boolean(isMobile));
  const [hasMoreRight, setHasMoreRight] = useState(Boolean(isMobile));

  const updateScrollState = useCallback(() => {
    const node = scrollRef.current;
    if (!node) {
      return;
    }
    const overflows = node.scrollWidth > node.clientWidth + 2;
    setHasOverflow(overflows || Boolean(isMobile));
    setHasMoreRight(
      overflows
        ? node.scrollLeft + node.clientWidth < node.scrollWidth - 2
        : Boolean(isMobile && node.scrollLeft === 0),
    );
  }, [isMobile]);

  useEffect(() => {
    updateScrollState();
  }, [updateScrollState]);

  return (
    <div
      className="reading-v2-runtime__table-scroll-wrap"
      data-overflow-right={hasMoreRight ? 'true' : 'false'}
    >
      {hasOverflow ? (
        <p className="reading-v2-runtime__table-scroll-hint" data-testid="reading-v2-table-scroll-hint">
          Scroll table horizontally
        </p>
      ) : null}
      <div
        ref={scrollRef}
        className="reading-v2-runtime__table-scroll"
        onScroll={updateScrollState}
      >
        {children}
      </div>
    </div>
  );
}

function TableCompletionRuntime({
  taskGroup,
  stimulus,
  answers,
  disabled,
  isMobile,
  onAnswer,
  onClear,
  onFocusInteraction,
  registerQuestionAnchor,
}: FamilyRendererProps) {
  if (stimulus?.content.kind !== 'table-content') {
    return null;
  }

  const renderCellTextWithAnswers = (
    cell: ReadingV2TableCellContent,
    linkedInteractions: readonly ReadingV2ProjectedInteraction[],
  ): ReactNode => {
    if (linkedInteractions.length === 0) {
      return <span className="reading-v2-runtime__blank-marker">Blank</span>;
    }

    const parts = cell.text.split(/_{3,}|\[\s*blank\s*\]|\{\{\s*blank\s*\}\}|\{\s*blank\s*\}/gi);
    return (
      <>
        {parts.map((part, index) => {
          const interaction = index < linkedInteractions.length ? linkedInteractions[index] : null;
          if (!interaction) {
            return part ? <ReadingV2FormattedText key={`${cell.cellId ?? 'cell'}-part-${index}`} text={part} /> : null;
          }

          const answerValue = typeof answers[interaction.interactionId] === 'string'
            ? answers[interaction.interactionId]
            : '';
          const answered = isAnswered(answers[interaction.interactionId]);
          return (
            <span
              className="reading-v2-runtime__cell-answer-line"
              id={getQuestionAnchorId(interaction.displayNumber)}
              key={interaction.interactionId}
              ref={(element) => registerQuestionAnchor?.(interaction, element)}
            >
              <span className="reading-v2-runtime__cell-answer-prefix">
                {part ? <ReadingV2FormattedText text={part} /> : null}
                <span className="reading-v2-runtime__cell-answer-field">
                  {answered ? (
                    <span
                      className="reading-v2-runtime__inline-answer-number reading-v2-runtime__inline-answer-number--filled"
                      aria-hidden="true"
                    >
                      {interaction.displayNumber}
                    </span>
                  ) : null}
                  <input
                    className="reading-v2-runtime__text-input"
                    type="text"
                    aria-label={`Question ${interaction.displayNumber} structured answer`}
                    placeholder={String(interaction.displayNumber)}
                    data-reading-v2-completion-input="true"
                    data-reading-v2-interaction-id={interaction.interactionId}
                    disabled={disabled}
                    value={answerValue}
                    onFocus={() => onFocusInteraction(interaction)}
                    onChange={(event) => {
                      onFocusInteraction(interaction);
                      onAnswer(interaction, event.currentTarget.value);
                    }}
                  />
                  <ReadingV2InternalPasteChip interactionId={interaction.interactionId} disabled={disabled} />
                  {answered && !disabled ? (
                    <button
                      type="button"
                      className="reading-v2-runtime__inline-clear"
                      aria-label={`Clear Question ${interaction.displayNumber}`}
                      onClick={() => onClear(interaction)}
                    >
                      ×
                    </button>
                  ) : null}
                </span>
              </span>
            </span>
          );
        })}
      </>
    );
  };

  return (
    <section className="reading-v2-runtime__structured-answer" aria-label="Table completion answer table">
      <ScrollableTableContainer isMobile={isMobile}>
        <table>
          <tbody>
            {stimulus.content.rows.map((row, rowIndex) => (
              <tr key={`${stimulus.stimulusId}-answer-row-${rowIndex}`}>
                {row.map((cell, cellIndex) => {
                  const anchorIds = cell.anchorIds && cell.anchorIds.length > 0
                    ? cell.anchorIds
                    : cell.anchorId
                      ? [cell.anchorId]
                      : [];
                  const linkedInteractions = anchorIds
                    .map((anchorId) => getAnchoredInteraction(taskGroup, anchorId))
                    .filter((interaction): interaction is ReadingV2ProjectedInteraction => Boolean(interaction));
                  const CellTag = cell.role === 'header' || rowIndex === 0 ? 'th' : 'td';
                  return (
                    <CellTag
                      data-blank={cell.isBlank ? 'true' : 'false'}
                      key={`${cell.cellId ?? cell.anchorId ?? 'answer-cell'}-${rowIndex}-${cellIndex}`}
                      rowSpan={cell.rowSpan}
                      colSpan={cell.colSpan}
                    >
                      {cell.isBlank ? (
                        <span className="reading-v2-runtime__cell-answer-stack">
                          {renderCellTextWithAnswers(cell, linkedInteractions)}
                        </span>
                      ) : (
                        <HighlightableRuntimeText
                          nodeId={`rv2-q-tbl-${stimulus.stimulusId}-${rowIndex}-${cellIndex}`}
                          text={cell.text}
                        />
                      )}
                    </CellTag>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollableTableContainer>
    </section>
  );
}

function FlowchartCompletionRuntime({
  taskGroup,
  stimulus,
  answers,
  disabled,
  onAnswer,
  onClear,
  onFocusInteraction,
  registerQuestionAnchor,
}: FamilyRendererProps) {
  if (stimulus?.content.kind !== 'flowchart-content') {
    return null;
  }

  return (
    <section className="reading-v2-runtime__structured-answer" aria-label="Flowchart completion answer flowchart">
      <h3>{taskGroup.groupTitle?.trim() || stimulus.title?.trim() || 'Flowchart'}</h3>
      <ol className="reading-v2-runtime__flowchart-answer">
        {stimulus.content.steps.map((step) => {
          const interaction = getAnchoredInteraction(taskGroup, step.anchorId);
          return (
            <li
              data-blank={interaction ? 'true' : 'false'}
              id={interaction ? getQuestionAnchorId(interaction.displayNumber) : undefined}
              key={step.stepId}
              ref={(element) => {
                if (interaction) {
                  registerQuestionAnchor?.(interaction, element);
                }
              }}
            >
              <div className="reading-v2-runtime__flowchart-box">
                {interaction ? (
                  <InlineAnswerText
                    nodeIdPrefix={`rv2-q-flow-${step.stepId}`}
                    text={step.text}
                    interaction={interaction}
                    value={answers[interaction.interactionId]}
                    disabled={disabled}
                    ariaSuffix="structured answer"
                    onAnswer={onAnswer}
                    onClear={onClear}
                    onFocusInteraction={onFocusInteraction}
                  />
                ) : (
                  <HighlightableRuntimeText nodeId={`rv2-q-flow-${step.stepId}`} text={step.text} />
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function DiagramLabelingRuntime({
  taskGroup,
  stimulus,
  answers,
  disabled,
  onAnswer,
  onClear,
  onFocusInteraction,
  registerQuestionAnchor,
}: FamilyRendererProps) {
  const [zoomPercent, setZoomPercent] = useState(DIAGRAM_MIN_ZOOM);
  const [domOverlapDetected, setDomOverlapDetected] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const hotspots = stimulus?.content.kind === 'diagram-content' ? stimulus.content.hotspots : [];
  const staticOverlap = hasOverlappingDiagramHotspots(hotspots);
  const useFallbackList = staticOverlap || domOverlapDetected;

  useEffect(() => {
    if (staticOverlap || !stageRef.current) {
      return;
    }
    const measureOverlap = () => {
      const labels = Array.from(
        stageRef.current?.querySelectorAll<HTMLElement>('.reading-v2-runtime__diagram-label') ?? [],
      );
      const rects = labels
        .map((el) => el.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0);
      for (let i = 0; i < rects.length; i += 1) {
        const a = rects[i]!;
        for (let j = i + 1; j < rects.length; j += 1) {
          const b = rects[j]!;
          if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
            setDomOverlapDetected(true);
            return;
          }
        }
      }
    };
    measureOverlap();
    window.addEventListener('resize', measureOverlap);
    return () => window.removeEventListener('resize', measureOverlap);
  }, [hotspots.length, staticOverlap, zoomPercent]);

  if (stimulus?.content.kind !== 'diagram-content') {
    return null;
  }

  return (
    <section
      className="reading-v2-runtime__structured-answer"
      aria-label="Diagram labeling answer diagram"
      data-diagram-layout={useFallbackList ? 'fallback-list' : 'overlay'}
    >
      <div className="reading-v2-runtime__diagram-header">
        <h3>{taskGroup.groupTitle?.trim() || stimulus.title?.trim() || 'Diagram'}</h3>
        <div className="reading-v2-runtime__diagram-toolbar" role="group" aria-label="Diagram zoom controls">
          <button
            type="button"
            className="reading-v2-runtime__diagram-zoom-btn"
            aria-label="Zoom out diagram"
            disabled={zoomPercent <= DIAGRAM_MIN_ZOOM}
            onClick={() => setZoomPercent((current) => Math.max(DIAGRAM_MIN_ZOOM, current - DIAGRAM_ZOOM_STEP))}
          >
            −
          </button>
          <span className="reading-v2-runtime__diagram-zoom-level" data-testid="reading-v2-diagram-zoom">
            {zoomPercent}%
          </span>
          <button
            type="button"
            className="reading-v2-runtime__diagram-zoom-btn"
            aria-label="Zoom in diagram"
            disabled={zoomPercent >= DIAGRAM_MAX_ZOOM}
            onClick={() => setZoomPercent((current) => Math.min(DIAGRAM_MAX_ZOOM, current + DIAGRAM_ZOOM_STEP))}
          >
            +
          </button>
          <button
            type="button"
            className="reading-v2-runtime__diagram-zoom-btn"
            aria-label="Reset diagram zoom"
            disabled={zoomPercent === DIAGRAM_MIN_ZOOM}
            onClick={() => setZoomPercent(DIAGRAM_MIN_ZOOM)}
          >
            Reset
          </button>
        </div>
      </div>

      <div className="reading-v2-runtime__diagram-answer">
        <div
          ref={stageRef}
          className="reading-v2-runtime__diagram-stage"
          style={{ width: `${zoomPercent}%` } as CSSProperties}
        >
          {stimulus.content.imageUrl ? (
            <img src={stimulus.content.imageUrl} alt={stimulus.content.imageAlt || stimulus.title?.trim() || 'Diagram for labelling'} />
          ) : (
            <div className="reading-v2-runtime__diagram-placeholder">Diagram image unavailable</div>
          )}
          {!useFallbackList ? hotspots.map((hotspot) => {
            const interaction = getAnchoredInteraction(taskGroup, hotspot.anchorId);
            if (!interaction) {
              return null;
            }

            return (
              <div
                className="reading-v2-runtime__diagram-label"
                id={getQuestionAnchorId(interaction.displayNumber)}
                key={hotspot.anchorId}
                ref={(element) => registerQuestionAnchor?.(interaction, element)}
                style={{
                  left: `${hotspot.xPercent}%`,
                  top: `${hotspot.yPercent}%`,
                } as CSSProperties}
              >
                <InlineAnswerText
                  nodeIdPrefix={`rv2-q-diag-${hotspot.anchorId}`}
                  text={hotspot.label}
                  interaction={interaction}
                  value={answers[interaction.interactionId]}
                  disabled={disabled}
                  ariaSuffix="structured answer"
                  onAnswer={onAnswer}
                  onClear={onClear}
                  onFocusInteraction={onFocusInteraction}
                />
              </div>
            );
          }) : null}
        </div>
      </div>

      {useFallbackList ? (
        <ol
          className="reading-v2-runtime__diagram-fallback-list"
          data-testid="reading-v2-diagram-fallback-list"
          aria-label="Diagram labels list"
        >
          {hotspots.map((hotspot) => {
            const interaction = getAnchoredInteraction(taskGroup, hotspot.anchorId);
            if (!interaction) {
              return null;
            }
            return (
              <li
                key={hotspot.anchorId}
                id={getQuestionAnchorId(interaction.displayNumber)}
                ref={(element) => registerQuestionAnchor?.(interaction, element)}
              >
                <InlineAnswerText
                  nodeIdPrefix={`rv2-q-diag-${hotspot.anchorId}`}
                  text={hotspot.label}
                  interaction={interaction}
                  value={answers[interaction.interactionId]}
                  disabled={disabled}
                  ariaSuffix="structured answer"
                  onAnswer={onAnswer}
                  onClear={onClear}
                  onFocusInteraction={onFocusInteraction}
                />
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}

export function StructuredEntryRuntime(props: FamilyRendererProps) {
  if (props.taskGroup.officialTaskType === 'table-completion' && props.stimulus?.content.kind === 'table-content') {
    return <TableCompletionRuntime {...props} />;
  }

  if (props.taskGroup.officialTaskType === 'flowchart-completion' && props.stimulus?.content.kind === 'flowchart-content') {
    return <FlowchartCompletionRuntime {...props} />;
  }

  if (props.taskGroup.officialTaskType === 'diagram-labeling' && props.stimulus?.content.kind === 'diagram-content') {
    return <DiagramLabelingRuntime {...props} />;
  }

  return (
    <section className="reading-v2-runtime__structured-answer" aria-label="Structured task display unavailable">
      <p>Structured layout is unavailable for this task group.</p>
    </section>
  );
}
