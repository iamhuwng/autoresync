import { useRef, useState } from 'react';
import { readingV2CompletionAnswerViolatesRule } from '../../../../services/reading-v2/readingV2Validation.service';
import type { ReadingV2Document, ReadingV2Interaction, ReadingV2TaskGroup } from '../../../../types/readingV2.types';
import { ReadingV2TextAnswerKeyEditor } from './ReadingV2TextAnswerKeyEditor';
import {
  getDefaultWordLimitForEditor,
  hasBlankMarker,
  insertInlineBlankMarker,
  normalizeVisibleBlankMarkers,
  removeInlineBlankMarker,
  type ReadingV2TaskEditorProps,
} from './readingV2EditorHelpers';
import './readingV2Editors.css';

interface SentenceBlankRowProps {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interaction: ReadingV2Interaction;
  readonly qNum: number;
  readonly defaultWordLimit: number;
  readonly editingLocked: boolean;
  readonly pendingDelete: boolean;
  readonly onRequestDelete: () => void;
  readonly onCancelDelete: () => void;
  readonly onConfirmDelete: () => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onDocumentChange: (document: ReadingV2Document) => void;
}

function SentenceBlankRow({
  document,
  taskGroup,
  interaction,
  qNum,
  defaultWordLimit,
  editingLocked,
  pendingDelete,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onInteractionChange,
  onDocumentChange,
}: SentenceBlankRowProps) {
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const sentenceText = normalizeVisibleBlankMarkers(interaction.promptText);
  const blankPresent = hasBlankMarker(sentenceText);
  const answers = interaction.scoringRule.acceptableAnswers ?? [];
  const answerComplete = answers.some((ans) => ans.trim().length > 0);
  const wordLimitExceeded = answers.some((ans) => readingV2CompletionAnswerViolatesRule(ans, defaultWordLimit, taskGroup));
  const needsAttention = !blankPresent || !answerComplete || wordLimitExceeded;

  return (
    <fieldset className="rv2-ed-card reading-v2-completion-editor__row" data-needs-attention={needsAttention ? 'true' : 'false'}>
      <legend className="rv2-ed-legend">Question {qNum}</legend>
      <div className="rv2-ed-section-head">
        <span className="rv2-ed-badge" data-tone={blankPresent ? undefined : 'warn'}>
          {blankPresent ? `Blank in sentence: Q${qNum}` : 'No blank in sentence'}
        </span>
        <div className="rv2-ed-toolbar">
          <button
            type="button"
            className="rv2-soft-btn is-xs is-outlined"
            aria-label={`Insert blank for Question ${qNum}`}
            disabled={editingLocked || blankPresent}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const el = textAreaRef.current;
              onInteractionChange({
                ...interaction,
                promptText: insertInlineBlankMarker(el?.value ?? sentenceText, el?.selectionStart, el?.selectionEnd),
              });
            }}
          >
            + Blank
          </button>
          {blankPresent ? (
            <button
              type="button"
              className="rv2-soft-btn is-xs is-outlined"
              aria-label={`Clear blank for Question ${qNum}`}
              disabled={editingLocked}
              onClick={() => onInteractionChange({ ...interaction, promptText: removeInlineBlankMarker(sentenceText) })}
            >
              Clear blank
            </button>
          ) : null}
          <button type="button" className="rv2-soft-btn is-xs is-danger" aria-label={`Delete row for Question ${qNum}`} disabled={editingLocked} onClick={onRequestDelete}>
            Delete
          </button>
        </div>
      </div>

      <label className="rv2-ed-field">
        Sentence text
        <textarea
          aria-label={`Question ${qNum} sentence text`}
          rows={3}
          disabled={editingLocked}
          ref={textAreaRef}
          value={sentenceText}
          onChange={(e) => onInteractionChange({ ...interaction, promptText: e.currentTarget.value })}
        />
      </label>

      {!blankPresent ? <p className="rv2-ed-error">Insert the blank into this sentence.</p> : null}

      <div className="rv2-ed-field">
        <span>Accepted answers</span>
        <ReadingV2TextAnswerKeyEditor
          document={document}
          taskGroup={taskGroup}
          interaction={interaction}
          questionNumber={qNum}
          ariaLabel={`Accepted answers for Question ${qNum}`}
          wordLimit={defaultWordLimit}
          variant="inline"
          disabled={editingLocked}
          onInteractionChange={onInteractionChange}
          onDocumentChange={onDocumentChange}
        />
      </div>

      {pendingDelete ? (
        <section className="rv2-ed-confirm" role="alert">
          <span>Delete Question {qNum}? This removes the sentence blank and answer key.</span>
          <div className="rv2-ed-toolbar">
            <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={onCancelDelete}>Keep row</button>
            <button type="button" className="rv2-soft-btn is-xs is-danger" disabled={editingLocked} onClick={onConfirmDelete}>Delete row</button>
          </div>
        </section>
      ) : null}
    </fieldset>
  );
}

export function SentenceCompletionEditor({
  document,
  taskGroup,
  interactions,
  numberByInteractionId,
  editingLocked = false,
  onInteractionChange,
  onInteractionRemove,
  onDocumentChange,
  onAddQuestion,
}: ReadingV2TaskEditorProps) {
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const defaultWordLimit = taskGroup.answerRule.wordLimit ?? getDefaultWordLimitForEditor(taskGroup.officialTaskType);

  return (
    <section className="rv2-ed-root reading-v2-completion-editor" aria-label="Sentence Completion dedicated editor">
      <div className="rv2-ed-root">
        {interactions.map((interaction, idx) => (
          <SentenceBlankRow
            key={interaction.interactionId}
            document={document}
            taskGroup={taskGroup}
            interaction={interaction}
            qNum={numberByInteractionId.get(interaction.interactionId) ?? idx + 1}
            defaultWordLimit={defaultWordLimit}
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
            onDocumentChange={onDocumentChange}
          />
        ))}
      </div>
      <div>
        <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => onAddQuestion(taskGroup)}>
          Add blank
        </button>
      </div>
    </section>
  );
}
