import { IconBold, IconItalic, IconUnderline, IconX } from '@tabler/icons-react';
import { Fragment, useRef, useState } from 'react';
import { readingV2CompletionAnswerViolatesRule } from '../../../../services/reading-v2/readingV2Validation.service';
import type { ReadingV2Document, ReadingV2Interaction, ReadingV2TaskGroup } from '../../../../types/readingV2.types';
import { ReadingV2TextAnswerKeyEditor } from './ReadingV2TextAnswerKeyEditor';
import {
  applyNoteTextFormat,
  hasBlankMarker,
  insertInlineBlankMarker,
  normalizeVisibleBlankMarkers,
  removeInlineBlankMarker,
  type ReadingV2TaskEditorProps,
} from './readingV2EditorHelpers';
import { parseNoteCompletionLayout, stringifyNoteCompletionLayout } from './readingV2LayoutHelpers';
import './readingV2Editors.css';

interface NoteFormatToolbarProps {
  readonly qNum: number;
  readonly blankPresent: boolean;
  readonly editingLocked: boolean;
  readonly onFormat: (format: 'bold' | 'italic' | 'underline' | 'bullet' | 'numbered') => void;
  readonly onInsertBlank: () => void;
  readonly onClearBlank: () => void;
}

function NoteFormatToolbar({ qNum, blankPresent, editingLocked, onFormat, onInsertBlank, onClearBlank }: NoteFormatToolbarProps) {
  return (
    <div className="rv2-ed-toolbar" aria-label={`Formatting tools for Question ${qNum}`}>
      <button type="button" className="rv2-soft-btn is-xs is-outlined" aria-label={`Bold note text for Question ${qNum}`} disabled={editingLocked} onMouseDown={(e) => e.preventDefault()} onClick={() => onFormat('bold')}>
        <IconBold aria-hidden="true" size={15} stroke={2} />
      </button>
      <button type="button" className="rv2-soft-btn is-xs is-outlined" aria-label={`Italic note text for Question ${qNum}`} disabled={editingLocked} onMouseDown={(e) => e.preventDefault()} onClick={() => onFormat('italic')}>
        <IconItalic aria-hidden="true" size={15} stroke={2} />
      </button>
      <button type="button" className="rv2-soft-btn is-xs is-outlined" aria-label={`Underline note text for Question ${qNum}`} disabled={editingLocked} onMouseDown={(e) => e.preventDefault()} onClick={() => onFormat('underline')}>
        <IconUnderline aria-hidden="true" size={15} stroke={2} />
      </button>
      <button type="button" className="rv2-soft-btn is-xs is-outlined" aria-label={`Add bullet line for Question ${qNum}`} disabled={editingLocked} onMouseDown={(e) => e.preventDefault()} onClick={() => onFormat('bullet')}>Bullet</button>
      <button type="button" className="rv2-soft-btn is-xs is-outlined" aria-label={`Add numbered line for Question ${qNum}`} disabled={editingLocked} onMouseDown={(e) => e.preventDefault()} onClick={() => onFormat('numbered')}>1.</button>
      <button type="button" className="rv2-soft-btn is-xs is-outlined" aria-label={`Insert blank for Question ${qNum}`} disabled={editingLocked || blankPresent} onMouseDown={(e) => e.preventDefault()} onClick={onInsertBlank}>
        + Blank
      </button>
      {blankPresent ? (
        <button type="button" className="rv2-soft-btn is-xs is-outlined" aria-label={`Clear blank for Question ${qNum}`} disabled={editingLocked} onClick={onClearBlank}>
          Clear blank
        </button>
      ) : null}
    </div>
  );
}

interface NoteBlankRowProps {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interaction: ReadingV2Interaction;
  readonly qNum: number;
  readonly sectionHeading?: string;
  readonly defaultWordLimit: number;
  readonly editingLocked: boolean;
  readonly pendingDelete: boolean;
  readonly onRequestDelete: () => void;
  readonly onCancelDelete: () => void;
  readonly onConfirmDelete: () => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onDocumentChange: (document: ReadingV2Document) => void;
}

function NoteBlankRow({
  document,
  taskGroup,
  interaction,
  qNum,
  sectionHeading,
  defaultWordLimit,
  editingLocked,
  pendingDelete,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onInteractionChange,
  onDocumentChange,
}: NoteBlankRowProps) {
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const noteText = normalizeVisibleBlankMarkers(interaction.promptText);
  const blankPresent = hasBlankMarker(noteText);
  const answers = interaction.scoringRule.acceptableAnswers ?? [];
  const answerComplete = answers.some((ans) => ans.trim().length > 0);
  const wordLimitExceeded = answers.some((ans) => readingV2CompletionAnswerViolatesRule(ans, defaultWordLimit, taskGroup));
  const needsAttention = !blankPresent || !answerComplete || wordLimitExceeded;

  const updateNoteText = (nextText: string) => {
    onInteractionChange({ ...interaction, promptText: normalizeVisibleBlankMarkers(nextText) });
  };

  return (
    <Fragment>
      {sectionHeading ? <div className="rv2-ed-section-divider">{sectionHeading}</div> : null}
      <fieldset className="rv2-ed-card" data-needs-attention={needsAttention ? 'true' : 'false'}>
        <legend className="rv2-ed-legend">Question {qNum}</legend>
        <div className="rv2-ed-section-head">
          <span className="rv2-ed-badge" data-tone={blankPresent ? undefined : 'warn'}>
            {blankPresent ? `Blank in note: Q${qNum}` : 'No blank in note'}
          </span>
          {!pendingDelete ? (
            <button type="button" className="rv2-soft-btn is-xs is-danger" aria-label={`Delete note blank Question ${qNum}`} disabled={editingLocked} onClick={onRequestDelete}>
              <IconX aria-hidden="true" size={15} stroke={2} />
            </button>
          ) : null}
        </div>

        <label className="rv2-ed-field">
          Note text
          <textarea
            aria-label={`Question ${qNum} note text`}
            rows={3}
            disabled={editingLocked}
            ref={textAreaRef}
            value={noteText}
            onChange={(e) => updateNoteText(e.currentTarget.value)}
          />
        </label>

        <NoteFormatToolbar
          qNum={qNum}
          blankPresent={blankPresent}
          editingLocked={editingLocked}
          onFormat={(format) => {
            const el = textAreaRef.current;
            updateNoteText(applyNoteTextFormat(el?.value ?? interaction.promptText, el?.selectionStart, el?.selectionEnd, format));
          }}
          onInsertBlank={() => {
            const el = textAreaRef.current;
            updateNoteText(insertInlineBlankMarker(el?.value ?? noteText, el?.selectionStart, el?.selectionEnd));
          }}
          onClearBlank={() => updateNoteText(removeInlineBlankMarker(noteText))}
        />

        {!blankPresent ? <p className="rv2-ed-error">Insert the blank into this note.</p> : null}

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
            <span>Delete Question {qNum}? This removes the note blank and answer key.</span>
            <div className="rv2-ed-toolbar">
              <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={onCancelDelete}>Keep blank</button>
              <button type="button" className="rv2-soft-btn is-xs is-danger" disabled={editingLocked} onClick={onConfirmDelete}>Delete blank</button>
            </div>
          </section>
        ) : null}
      </fieldset>
    </Fragment>
  );
}

export function NoteCompletionEditor({
  document,
  taskGroup,
  interactions,
  numberByInteractionId,
  editingLocked = false,
  onTaskGroupChange,
  onInteractionChange,
  onInteractionRemove,
  onDocumentChange,
  onAddQuestion,
}: ReadingV2TaskEditorProps) {
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const defaultWordLimit = taskGroup.answerRule.wordLimit ?? 1;
  const layout = parseNoteCompletionLayout(taskGroup);
  const noteHeading = taskGroup.groupTitle ?? 'NOTE COMPLETION';
  const sectionHeadingByFirstQuestion = new Map(
    layout.sections
      .map((section) => [section.questionNumbers[0], section.heading] as const)
      .filter(([qNum]) => typeof qNum === 'number'),
  );

  return (
    <section className="rv2-ed-root reading-v2-note-editor" aria-label="Note Completion dedicated editor">
      <div className="rv2-ed-grid-2">
        <label className="rv2-ed-field">
          Note heading
          <input aria-label="Note completion heading" disabled={editingLocked} value={noteHeading} onChange={(e) => onTaskGroupChange({ ...taskGroup, groupTitle: e.currentTarget.value })} />
        </label>
        <label className="rv2-ed-field">
          Subheading
          <input
            aria-label="Note completion subheading"
            placeholder="Optional subheading"
            disabled={editingLocked}
            value={layout.subheading}
            onChange={(e) => onTaskGroupChange({ ...taskGroup, layoutHint: stringifyNoteCompletionLayout({ ...layout, subheading: e.currentTarget.value }) })}
          />
        </label>
      </div>

      <div className="rv2-ed-root">
        {interactions.map((interaction, idx) => {
          const qNum = numberByInteractionId.get(interaction.interactionId) ?? idx + 1;
          return (
            <NoteBlankRow
              key={interaction.interactionId}
              document={document}
              taskGroup={taskGroup}
              interaction={interaction}
              qNum={qNum}
              sectionHeading={sectionHeadingByFirstQuestion.get(qNum)}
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
          );
        })}
      </div>

      <div>
        <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => onAddQuestion(taskGroup)}>
          Add note blank
        </button>
      </div>
    </section>
  );
}
