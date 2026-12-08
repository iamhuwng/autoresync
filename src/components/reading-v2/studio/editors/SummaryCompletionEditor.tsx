import { useEffect, useState } from 'react';
import { readingV2CompletionAnswerViolatesRule } from '../../../../services/reading-v2/readingV2Validation.service';
import type { ReadingV2Document, ReadingV2Interaction, ReadingV2OptionSet, ReadingV2TaskGroup } from '../../../../types/readingV2.types';
import { MatchingOptionBank } from './MatchingOptionBank';
import { ReadingV2TextAnswerKeyEditor } from './ReadingV2TextAnswerKeyEditor';
import {
  answerMatchesOption,
  createOptionSetForEditor,
  findSelectedOptionLabel,
  getDefaultWordLimitForEditor,
  setInteractionAnswerKey,
  withTaskGroupOptionSetRef,
  type ReadingV2TaskEditorProps,
} from './readingV2EditorHelpers';
import {
  formatSummaryBodyText,
  removeSummaryBlankSegment,
  updateSummaryListBodyFromText,
} from './readingV2LayoutHelpers';
import './readingV2Editors.css';

interface SummaryBlankRowProps {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interaction: ReadingV2Interaction;
  readonly interactions: readonly ReadingV2Interaction[];
  readonly qNum: number;
  readonly isListMode: boolean;
  readonly optionReuse: 'allowed' | 'disallowed';
  readonly optionSet?: ReadingV2OptionSet;
  readonly defaultWordLimit: number;
  readonly editingLocked: boolean;
  readonly pendingDelete: boolean;
  readonly onRequestDelete: () => void;
  readonly onCancelDelete: () => void;
  readonly onConfirmDelete: () => void;
  readonly onSelectListAnswer: (optionLabel: string) => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onDocumentChange: (document: ReadingV2Document) => void;
}

function SummaryBlankRow({
  document,
  taskGroup,
  interaction,
  interactions,
  qNum,
  isListMode,
  optionReuse,
  optionSet,
  defaultWordLimit,
  editingLocked,
  pendingDelete,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onSelectListAnswer,
  onInteractionChange,
  onDocumentChange,
}: SummaryBlankRowProps) {
  const answers = interaction.scoringRule.acceptableAnswers ?? [];
  const answerComplete = answers.some((ans) => ans.trim().length > 0);
  const wordLimitExceeded = !isListMode && answers.some((ans) => readingV2CompletionAnswerViolatesRule(ans, defaultWordLimit, taskGroup));
  const needsAttention = !answerComplete || wordLimitExceeded;

  return (
    <section className="rv2-ed-card" data-needs-attention={needsAttention ? 'true' : 'false'}>
      <div className="rv2-ed-row">
        <span className="rv2-ed-legend">Q{qNum}</span>
        {isListMode && optionSet ? (
          <label className="rv2-ed-field">
            Answer key
            <select
              aria-label={`Answer key for Question ${qNum}`}
              data-answer-state={answerComplete ? 'complete' : 'missing'}
              disabled={editingLocked}
              value={findSelectedOptionLabel(answers[0], optionSet)}
              onChange={(e) => onSelectListAnswer(e.currentTarget.value)}
            >
              <option value="">Choose option</option>
              {optionSet.options.map((opt) => {
                const usedElsewhere = optionReuse === 'disallowed'
                  && interactions.some((cand) =>
                    cand.interactionId !== interaction.interactionId
                    && (cand.scoringRule.acceptableAnswers ?? []).some((ans) => answerMatchesOption(ans, opt)),
                  );
                return (
                  <option key={opt.optionId} value={opt.label} disabled={usedElsewhere}>
                    {opt.label}{opt.text ? ` - ${opt.text}` : ''}
                  </option>
                );
              })}
            </select>
          </label>
        ) : (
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
        )}
        <button type="button" className="rv2-soft-btn is-xs is-danger" disabled={editingLocked} onClick={onRequestDelete}>
          Delete blank
        </button>
      </div>

      {isListMode && !answerComplete ? (
        <p className="rv2-ed-error">Choose the option for this blank.</p>
      ) : null}

      {pendingDelete ? (
        <section className="rv2-ed-confirm" role="alert">
          <span>Delete blank {qNum}? This removes its answer key row.</span>
          <div className="rv2-ed-toolbar">
            <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={onCancelDelete}>Keep blank</button>
            <button type="button" className="rv2-soft-btn is-xs is-danger" disabled={editingLocked} onClick={onConfirmDelete}>Delete blank</button>
          </div>
        </section>
      ) : null}
    </section>
  );
}

export function SummaryCompletionEditor({
  document,
  taskGroup,
  interactions,
  optionSet,
  numberByInteractionId,
  editingLocked = false,
  onTaskGroupChange,
  onInteractionChange,
  onInteractionRemove,
  onOptionSetChange,
  onDocumentChange,
  onAddQuestion,
}: ReadingV2TaskEditorProps) {
  const isListMode = taskGroup.officialTaskType === 'summary-completion-list';
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [bodyError, setBodyError] = useState<string | null>(null);
  const summaryBodyText = formatSummaryBodyText(taskGroup, interactions, numberByInteractionId);
  const [draftSummaryBody, setDraftSummaryBody] = useState(summaryBodyText);

  useEffect(() => { setDraftSummaryBody(summaryBodyText); setBodyError(null); }, [summaryBodyText]);

  const defaultWordLimit = taskGroup.answerRule.wordLimit ?? getDefaultWordLimitForEditor(taskGroup.officialTaskType);
  const expectedNumbers = interactions.map((item, idx) => numberByInteractionId.get(item.interactionId) ?? idx + 1);
  const firstMatchingShape = interactions.find((item) => item.responseShape.kind === 'matching')?.responseShape;
  const optionReuse: 'allowed' | 'disallowed' =
    taskGroup.answerRule.optionReuse
    ?? (taskGroup.answerRule.responseShape.kind === 'matching' ? taskGroup.answerRule.responseShape.optionReuse : undefined)
    ?? (firstMatchingShape?.kind === 'matching' ? firstMatchingShape.optionReuse : undefined)
    ?? 'disallowed';

  const handleSelectListAnswer = (interaction: ReadingV2Interaction, optionLabel: string) => {
    onInteractionChange(setInteractionAnswerKey(interaction, optionLabel ? [optionLabel] : []));
    if (optionReuse === 'disallowed' && optionLabel) {
      const matchedOpt = optionSet?.options.find((opt) => opt.label === optionLabel);
      interactions
        .filter((cand) => cand.interactionId !== interaction.interactionId)
        .filter((cand) =>
          (cand.scoringRule.acceptableAnswers ?? []).some((ans) =>
            matchedOpt ? answerMatchesOption(ans, matchedOpt) : ans === optionLabel,
          ),
        )
        .forEach((cand) => onInteractionChange(setInteractionAnswerKey(cand, [])));
    }
  };

  const handleDeleteBlank = (interactionId: string, removedIndex: number) => {
    if (editingLocked) return;
    setPendingDeleteId(null);
    const nextLayoutHint = removeSummaryBlankSegment(taskGroup, interactions, removedIndex);
    onTaskGroupChange({ ...taskGroup, layoutHint: nextLayoutHint });
    onInteractionRemove(interactionId, { ...taskGroup, layoutHint: nextLayoutHint });
  };

  return (
    <section
      className="rv2-ed-root reading-v2-summary-list-editor"
      aria-label={isListMode
        ? 'Summary Completion: choose from list dedicated editor'
        : 'Summary Completion: words from passage dedicated editor'}
    >
      {isListMode ? (
        optionSet ? (
          <MatchingOptionBank taskGroup={taskGroup} optionSet={optionSet} interactions={interactions} numberByInteractionId={numberByInteractionId} editingLocked={editingLocked} showUsage onOptionSetChange={onOptionSetChange} onInteractionChange={onInteractionChange} />
        ) : (
          <div className="rv2-ed-row">
            <span>This list-completion task needs a visible word bank.</span>
            <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => {
              const nextOptionSet = createOptionSetForEditor(taskGroup, taskGroup.officialTaskType);
              onOptionSetChange(nextOptionSet);
              onTaskGroupChange(withTaskGroupOptionSetRef(taskGroup, nextOptionSet.optionSetId));
            }}>
              Add word bank
            </button>
          </div>
        )
      ) : null}

      <section className="rv2-ed-root">
        <div className="rv2-ed-section-head">
          <h4>Summary Text</h4>
          <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => onAddQuestion(taskGroup)}>
            Insert Blank
          </button>
        </div>
        <div className="rv2-ed-field">
          <textarea
            aria-label={isListMode ? 'Summary completion list body' : 'Summary completion text body'}
            rows={5}
            disabled={editingLocked}
            value={draftSummaryBody}
            onChange={(e) => { setDraftSummaryBody(e.currentTarget.value); setBodyError(null); }}
            onBlur={(e) => setBodyError(updateSummaryListBodyFromText(
              e.currentTarget.value,
              taskGroup,
              interactions,
              onTaskGroupChange,
              onInteractionChange,
              expectedNumbers,
            ))}
          />
        </div>
        {bodyError ? <p className="rv2-ed-error" role="alert">{bodyError}</p> : null}
      </section>

      <section className="rv2-ed-root" aria-label={isListMode ? 'Summary completion answer key' : 'Summary completion free-text answer key'}>
        <div className="rv2-ed-section-head"><h4>Answer Key</h4></div>
        {interactions.map((interaction, idx) => (
          <SummaryBlankRow
            key={interaction.interactionId}
            document={document}
            taskGroup={taskGroup}
            interaction={interaction}
            interactions={interactions}
            qNum={expectedNumbers[idx] ?? idx + 1}
            isListMode={isListMode}
            optionReuse={optionReuse}
            optionSet={optionSet}
            defaultWordLimit={defaultWordLimit}
            editingLocked={editingLocked}
            pendingDelete={pendingDeleteId === interaction.interactionId}
            onRequestDelete={() => setPendingDeleteId(interaction.interactionId)}
            onCancelDelete={() => setPendingDeleteId(null)}
            onConfirmDelete={() => handleDeleteBlank(interaction.interactionId, idx)}
            onSelectListAnswer={(label) => handleSelectListAnswer(interaction, label)}
            onInteractionChange={onInteractionChange}
            onDocumentChange={onDocumentChange}
          />
        ))}
      </section>
    </section>
  );
}
