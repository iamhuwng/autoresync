import { useState } from 'react';
import type { ReadingV2Interaction } from '../../../../types/readingV2.types';
import {
  getJudgementVocabulary,
  READING_V2_EDITOR_TASK_LABELS,
  setInteractionAnswerKey,
  type ReadingV2TaskEditorProps,
} from './readingV2EditorHelpers';
import './readingV2Editors.css';

interface JudgementStatementRowProps {
  readonly interaction: ReadingV2Interaction;
  readonly qNum: number;
  readonly vocabulary: readonly { readonly label: string; readonly value: string }[];
  readonly editingLocked: boolean;
  readonly pendingDelete: boolean;
  readonly onRequestDelete: () => void;
  readonly onCancelDelete: () => void;
  readonly onConfirmDelete: () => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
}

function JudgementStatementRow({
  interaction,
  qNum,
  vocabulary,
  editingLocked,
  pendingDelete,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onInteractionChange,
}: JudgementStatementRowProps) {
  const selectedAnswer = interaction.scoringRule.acceptableAnswers?.[0] ?? '';
  const missingAnswer = selectedAnswer.trim().length === 0;

  return (
    <fieldset
      className="rv2-ed-card reading-v2-judgement-editor__statement"
      data-needs-attention={missingAnswer ? 'true' : 'false'}
    >
      <legend className="reading-v2-studio__sr-only">Statement {qNum}</legend>
      <div className="rv2-ed-section-head">
        <span className="rv2-ed-legend">Q{qNum}</span>
        <button
          type="button"
          className="rv2-soft-btn is-xs is-danger"
          aria-label={`Delete Statement ${qNum}`}
          disabled={editingLocked}
          onClick={onRequestDelete}
        >
          Delete
        </button>
      </div>

      <div className="rv2-ed-field">
        <textarea
          aria-label={`Statement ${qNum} text`}
          placeholder="Enter statement text here..."
          rows={2}
          disabled={editingLocked}
          value={interaction.promptText ?? ''}
          onChange={(e) => onInteractionChange({ ...interaction, promptText: e.currentTarget.value })}
        />
      </div>

      <div className="rv2-ed-seg-group" role="group" aria-label={`Correct answer for Statement ${qNum}`}>
        {vocabulary.map((choice, choiceIdx) => {
          const selected = selectedAnswer === choice.value;
          return (
            <button
              key={choice.value}
              type="button"
              className="rv2-ed-seg-btn"
              data-selected={selected ? 'true' : 'false'}
              data-answer-target={choiceIdx === 0 ? `Correct answer for Statement ${qNum}` : undefined}
              aria-pressed={selected}
              disabled={editingLocked}
              onClick={() => onInteractionChange(setInteractionAnswerKey(interaction, [choice.value]))}
            >
              {choice.label}
            </button>
          );
        })}
      </div>

      {missingAnswer ? <p className="rv2-ed-error">Please select a correct answer for this statement.</p> : null}

      {pendingDelete ? (
        <section className="rv2-ed-confirm" role="alert">
          <span>Delete Statement {qNum}? This removes the statement and answer key.</span>
          <div className="rv2-ed-toolbar">
            <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={onCancelDelete}>
              Keep statement
            </button>
            <button type="button" className="rv2-soft-btn is-xs is-danger" disabled={editingLocked} onClick={onConfirmDelete}>
              Delete statement
            </button>
          </div>
        </section>
      ) : null}
    </fieldset>
  );
}

export function JudgementEditor({
  taskGroup,
  interactions,
  numberByInteractionId,
  editingLocked = false,
  onInteractionChange,
  onInteractionRemove,
  onAddQuestion,
}: ReadingV2TaskEditorProps) {
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const vocabulary = getJudgementVocabulary(taskGroup.officialTaskType);

  return (
    <section
      className="rv2-ed-root reading-v2-judgement-editor"
      aria-label={`${READING_V2_EDITOR_TASK_LABELS[taskGroup.officialTaskType]} dedicated editor`}
    >
      <section className="rv2-ed-guide" aria-label="Judgement labels">
        {vocabulary.map((choice) => (
          <p key={choice.value}>
            <strong>{choice.label}</strong>
            {choice.label === 'NOT GIVEN'
              ? ' if the passage does not give enough information'
              : ` if the statement ${choice.label === 'TRUE' || choice.label === 'YES' ? 'agrees' : 'contradicts'} the passage`}
          </p>
        ))}
      </section>

      <div className="rv2-ed-root">
        {interactions.map((interaction, idx) => (
          <JudgementStatementRow
            key={interaction.interactionId}
            interaction={interaction}
            qNum={numberByInteractionId.get(interaction.interactionId) ?? idx + 1}
            vocabulary={vocabulary}
            editingLocked={editingLocked}
            pendingDelete={pendingDeleteId === interaction.interactionId}
            onRequestDelete={() => setPendingDeleteId(interaction.interactionId)}
            onCancelDelete={() => setPendingDeleteId(null)}
            onConfirmDelete={() => {
              if (editingLocked) return;
              setPendingDeleteId(null);
              onInteractionRemove(interaction.interactionId, taskGroup);
            }}
            onInteractionChange={onInteractionChange}
          />
        ))}
      </div>

      <div>
        <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => onAddQuestion(taskGroup)}>
          Add Statement
        </button>
      </div>
    </section>
  );
}
