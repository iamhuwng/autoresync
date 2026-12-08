import type { ReadingV2Interaction, ReadingV2TaskGroup } from '../../../../types/readingV2.types';
import { clampHotspotPercent } from '../../../shared/VisualHotspotStage';
import { AcceptedAnswersInput } from './AcceptedAnswersInput';
import { findWordLimitExceededAnswers } from './structuredEditorHelpers';

export interface DiagramLabelingItemRowProps {
  readonly anchorId: string;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly xPercent: number;
  readonly yPercent: number;
  readonly questionNumber: number;
  readonly interaction?: ReadingV2Interaction;
  readonly wordLimit: number;
  readonly isActivePin: boolean;
  readonly linkedSelected: boolean;
  readonly editingLocked: boolean;
  readonly onMoveCoords: (xPercent: number, yPercent: number) => void;
  readonly onArmPin: () => void;
  readonly onReveal: () => void;
  readonly onDelete: () => void;
  readonly onChangeAnswers: (nextAnswers: readonly string[]) => void;
  readonly onCreateAnswerKey: () => void;
}

export function DiagramLabelingItemRow({
  taskGroup,
  xPercent,
  yPercent,
  questionNumber,
  interaction,
  wordLimit,
  isActivePin,
  linkedSelected,
  editingLocked,
  onMoveCoords,
  onArmPin,
  onReveal,
  onDelete,
  onChangeAnswers,
  onCreateAnswerKey,
}: DiagramLabelingItemRowProps) {
  const answers = interaction?.scoringRule.acceptableAnswers ?? [];
  const answerComplete = answers.some((a) => a.trim().length > 0);
  const overLimit = findWordLimitExceededAnswers(answers, wordLimit, taskGroup);

  return (
    <section
      className="rv2-diagram-row"
      data-linked-selected={linkedSelected ? 'true' : 'false'}
      data-needs-attention={!answerComplete ? 'true' : 'false'}
      data-active-pin={isActivePin ? 'true' : 'false'}
    >
      <div className="rv2-diagram-row-head">
        <span className="rv2-ed-option-badge">Q{questionNumber}</span>
        <div className="rv2-diagram-coords">
          <label className="rv2-diagram-coord-field">
            <span>X%</span>
            <input
              type="number"
              min={0}
              max={100}
              aria-label={`Question ${questionNumber} X percent`}
              disabled={editingLocked}
              value={clampHotspotPercent(xPercent)}
              onChange={(e) => onMoveCoords(Number(e.currentTarget.value), yPercent)}
            />
          </label>
          <label className="rv2-diagram-coord-field">
            <span>Y%</span>
            <input
              type="number"
              min={0}
              max={100}
              aria-label={`Question ${questionNumber} Y percent`}
              disabled={editingLocked}
              value={clampHotspotPercent(yPercent)}
              onChange={(e) => onMoveCoords(xPercent, Number(e.currentTarget.value))}
            />
          </label>
        </div>
        <div className="rv2-ed-toolbar">
          <button
            className={`rv2-soft-btn is-xs${isActivePin ? ' is-primary' : ' is-outlined'}`}
            type="button"
            disabled={editingLocked}
            onClick={onArmPin}
          >
            {isActivePin ? 'Pin armed' : 'Place pin'}
          </button>
          {interaction ? (
            <button className="rv2-soft-btn is-xs" type="button" onClick={onReveal}>
              Reveal
            </button>
          ) : null}
          <button
            className="rv2-soft-btn is-xs is-danger"
            type="button"
            disabled={editingLocked}
            aria-label={`Delete answer field for Question ${questionNumber}`}
            onClick={onDelete}
          >
            Delete
          </button>
        </div>
      </div>

      <div className="rv2-ed-field">
        {interaction ? (
          <>
            <span>Accepted answers</span>
            <AcceptedAnswersInput
              ariaLabel={`Diagram answer for Question ${questionNumber}`}
              answers={answers}
              answerState={answerComplete ? 'complete' : 'missing'}
              placeholder="Correct answer (use | for alternatives)"
              disabled={editingLocked}
              onChangeAnswers={onChangeAnswers}
            />
            {overLimit.length > 0 ? (
              <p className="rv2-ed-error" role="status">
                Exceeds {wordLimit}-word limit: {overLimit.join(', ')}
              </p>
            ) : null}
          </>
        ) : (
          <button className="rv2-soft-btn is-xs is-outlined" type="button" disabled={editingLocked} onClick={onCreateAnswerKey}>
            Create answer key
          </button>
        )}
      </div>
    </section>
  );
}
