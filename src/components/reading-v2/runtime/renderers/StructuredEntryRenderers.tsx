import type { CSSProperties, ReactNode } from 'react';
import type { ReadingV2ProjectedInteraction } from '../../../../services/reading-v2/readingV2Projection.service';
import type { ReadingV2TableCellContent } from '../../../../types/readingV2.types';
import { ReadingV2FormattedText } from '../../shared/ReadingV2FormattedText';
import { ReadingV2QuestionBadge } from '../task-type-components/ReadingV2TaskTypeComponents';
import type { FamilyRendererProps } from '../readingV2Runtime.types';
import {
  getAnchoredInteraction,
  getQuestionAnchorId,
  isAnswered,
} from '../readingV2RuntimeHelpers';
import { InlineAnswerText } from './InlineAnswerControls';

function TableCompletionRuntime({
  taskGroup,
  stimulus,
  answers,
  disabled,
  onAnswer,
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
                  <ReadingV2QuestionBadge
                    number={interaction.displayNumber}
                    state={isAnswered(answers[interaction.interactionId]) ? 'answered' : 'empty'}
                  />
                  <input
                    className="reading-v2-runtime__text-input"
                    type="text"
                    aria-label={`Question ${interaction.displayNumber} structured answer`}
                    disabled={disabled}
                    value={answerValue}
                    onFocus={() => onFocusInteraction(interaction)}
                    onChange={(event) => {
                      onFocusInteraction(interaction);
                      onAnswer(interaction, event.currentTarget.value);
                    }}
                  />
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
      <div className="reading-v2-runtime__table-scroll">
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
                      ) : <ReadingV2FormattedText text={cell.text} />}
                    </CellTag>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FlowchartCompletionRuntime({
  taskGroup,
  stimulus,
  answers,
  disabled,
  onAnswer,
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
                    text={step.text}
                    interaction={interaction}
                    value={answers[interaction.interactionId]}
                    disabled={disabled}
                    ariaSuffix="structured answer"
                    onAnswer={onAnswer}
                    onFocusInteraction={onFocusInteraction}
                  />
                ) : (
                  <ReadingV2FormattedText text={step.text} />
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
  onFocusInteraction,
  registerQuestionAnchor,
}: FamilyRendererProps) {
  if (stimulus?.content.kind !== 'diagram-content') {
    return null;
  }

  return (
    <section className="reading-v2-runtime__structured-answer" aria-label="Diagram labeling answer diagram">
      <h3>{taskGroup.groupTitle?.trim() || stimulus.title?.trim() || 'Diagram'}</h3>
      <div className="reading-v2-runtime__diagram-answer">
        {stimulus.content.imageUrl ? (
          <img src={stimulus.content.imageUrl} alt={stimulus.content.imageAlt || stimulus.title?.trim() || 'Diagram for labelling'} />
        ) : (
          <div className="reading-v2-runtime__diagram-placeholder">Diagram image unavailable</div>
        )}
        {stimulus.content.hotspots.map((hotspot) => {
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
                text={hotspot.label}
                interaction={interaction}
                value={answers[interaction.interactionId]}
                disabled={disabled}
                ariaSuffix="structured answer"
                onAnswer={onAnswer}
                onFocusInteraction={onFocusInteraction}
              />
            </div>
          );
        })}
      </div>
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
