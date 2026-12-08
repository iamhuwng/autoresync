import { useState } from 'react';
import { readingV2CompletionAnswerViolatesRule } from '../../../../services/reading-v2/readingV2Validation.service';
import { ReadingV2TextAnswerKeyEditor } from './ReadingV2TextAnswerKeyEditor';
import {
  getDefaultWordLimitForEditor,
  type ReadingV2TaskEditorProps,
} from './readingV2EditorHelpers';
import './readingV2Editors.css';

export function ShortAnswerEditor({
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
    <section className="rv2-ed-root reading-v2-short-answer-editor" aria-label="Short Answer Questions dedicated editor">
      {interactions.map((interaction, idx) => {
        const qNum = numberByInteractionId.get(interaction.interactionId) ?? idx + 1;
        const answers = interaction.scoringRule.acceptableAnswers ?? [];
        const answerComplete = answers.some((ans) => ans.trim().length > 0);
        const wordLimitExceeded = answers.some((ans) =>
          readingV2CompletionAnswerViolatesRule(ans, defaultWordLimit, taskGroup),
        );
        const needsAttention = !answerComplete || wordLimitExceeded;

        return (
          <fieldset
            key={interaction.interactionId}
            className="rv2-ed-card reading-v2-short-answer-editor__row"
            data-needs-attention={needsAttention ? 'true' : 'false'}
          >
            <legend className="rv2-ed-legend">Question {qNum}</legend>

            <label className="rv2-ed-field reading-v2-short-answer-editor__prompt">
              Question text
              <textarea
                aria-label={`Question ${qNum} short answer prompt`}
                rows={2}
                disabled={editingLocked}
                value={interaction.promptText ?? ''}
                onChange={(e) => onInteractionChange({ ...interaction, promptText: e.currentTarget.value })}
              />
            </label>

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
                missingMessage="Add at least one accepted answer."
                onInteractionChange={onInteractionChange}
                onDocumentChange={onDocumentChange}
              />
            </div>

            {pendingDeleteId === interaction.interactionId ? (
              <section className="rv2-ed-confirm" role="alert">
                <span>Delete Question {qNum}? This removes the prompt and answer key.</span>
                <div className="rv2-ed-toolbar">
                  <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => setPendingDeleteId(null)}>
                    Keep question
                  </button>
                  <button
                    type="button"
                    className="rv2-soft-btn is-xs is-danger"
                    disabled={editingLocked}
                    onClick={() => {
                      if (editingLocked) return;
                      setPendingDeleteId(null);
                      onInteractionRemove(interaction.interactionId, taskGroup);
                    }}
                  >
                    Delete question
                  </button>
                </div>
              </section>
            ) : (
              <div>
                <button
                  type="button"
                  className="rv2-soft-btn is-xs is-danger"
                  disabled={editingLocked}
                  onClick={() => setPendingDeleteId(interaction.interactionId)}
                >
                  Delete question
                </button>
              </div>
            )}
          </fieldset>
        );
      })}

      <div>
        <button
          type="button"
          className="rv2-soft-btn is-xs is-outlined"
          disabled={editingLocked}
          onClick={() => onAddQuestion(taskGroup)}
        >
          Add Question
        </button>
      </div>
    </section>
  );
}
