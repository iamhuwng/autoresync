import { useState } from 'react';
import type { ReadingV2Document, ReadingV2Interaction, ReadingV2OptionSet, ReadingV2TaskGroup } from '../../../types/readingV2.types';
import type { ReadingV2DerivedNumber } from '../../../services/reading-v2/readingV2Numbering.service';
import type { ReadingV2ReviewIssue } from '../../../services/reading-v2/readingV2ReviewIssueMapping.service';
import { ReadingV2TaskEditorDispatcher } from './editors/ReadingV2TaskEditorDispatcher';
import {
  getDefaultWordLimitForTaskType,
  getInstructionWordLimitLabel,
  getReadingV2BuildTaskTypeLabel,
  IELTS_WORD_LIMIT_OPTIONS,
  normalizeWordLimit,
  QuestionLinkPanel,
  ReadingV2TaskEditorRegistry,
  showsInstructionWordLimit,
  withGroupWordLimit,
  withInteractionWordLimit,
  type ReadingV2QuestionLinkTarget,
} from './ReadingV2BuildWorkspace';

export interface ReadingV2StudioGroupCardProps {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly groupIndex: number;
  readonly totalGroupsInPassage: number;
  readonly interactions: readonly ReadingV2Interaction[];
  readonly optionSet?: ReadingV2OptionSet;
  readonly optionSets: Readonly<Record<string, ReadingV2OptionSet>>;
  readonly visibleRange: string;
  readonly numberByInteractionId: ReadonlyMap<string, number>;
  readonly authoringNumbers: readonly ReadingV2DerivedNumber[];
  readonly expanded: boolean;
  readonly highlighted?: boolean;
  readonly editingLocked?: boolean;
  readonly selectedQuestionLink?: ReadingV2QuestionLinkTarget | null;
  readonly reviewIssues: readonly ReadingV2ReviewIssue[];
  readonly onToggleExpand: () => void;
  readonly onMoveGroup?: (direction: 'up' | 'down') => void;
  readonly onTaskGroupChange: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onInteractionRemove: (interactionId: string, taskGroup: ReadingV2TaskGroup) => void;
  readonly onOptionSetChange: (optionSet: ReadingV2OptionSet) => void;
  readonly onDocumentChange: (document: ReadingV2Document) => void;
  readonly onTableCompletionAction?: (outcome: string, metadata?: Record<string, string | number | boolean | undefined>) => void;
  readonly onReviewIssueActivate: (issue: ReadingV2ReviewIssue) => void;
  readonly onQuestionLinkNavigation?: (target: ReadingV2QuestionLinkTarget) => void;
  readonly onQuestionLinkRepair?: (outcome: string, metadata?: Record<string, string | number | boolean | undefined>) => void;
  readonly onAddQuestion: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onDuplicateQuestionGroup: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onDeleteQuestionGroup: (taskGroup: ReadingV2TaskGroup) => void;
}

const interactionHasKey = (interaction: ReadingV2Interaction): boolean =>
  (interaction.scoringRule.acceptableAnswers ?? []).some((answer) => answer.trim().length > 0);

export function ReadingV2StudioGroupCard({
  document,
  taskGroup,
  groupIndex,
  totalGroupsInPassage,
  interactions,
  optionSet,
  optionSets,
  visibleRange,
  numberByInteractionId,
  authoringNumbers,
  expanded,
  highlighted = false,
  editingLocked = false,
  selectedQuestionLink,
  reviewIssues,
  onToggleExpand,
  onMoveGroup,
  onTaskGroupChange,
  onInteractionChange,
  onInteractionRemove,
  onOptionSetChange,
  onDocumentChange,
  onTableCompletionAction,
  onReviewIssueActivate,
  onQuestionLinkNavigation,
  onQuestionLinkRepair,
  onAddQuestion,
  onDuplicateQuestionGroup,
  onDeleteQuestionGroup,
}: ReadingV2StudioGroupCardProps) {
  const [deletePending, setDeletePending] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);

  const taskType = taskGroup.officialTaskType;
  const taskLabel = getReadingV2BuildTaskTypeLabel(taskType);
  const taskEditor = ReadingV2TaskEditorRegistry[taskType];
  const disabledReason = taskEditor.status === 'inactive' ? taskEditor.blocker : undefined;

  const keyedCount = interactions.filter(interactionHasKey).length;
  const totalCount = interactions.length;
  const allKeyed = totalCount > 0 && keyedCount === totalCount;
  const hasBlocker = reviewIssues.some((issue) => issue.severity === 'publish-blocker');
  const linkIssueCount = interactions.filter((i) => !i.primaryAnchorId || !interactionHasKey(i)).length;

  const showWordLimit = showsInstructionWordLimit(taskType);
  const wordLimitValue = taskGroup.answerRule.wordLimit ?? getDefaultWordLimitForTaskType(taskType);
  const handleWordLimitChange = (nextValue: number) => {
    const normalized = normalizeWordLimit(nextValue, getDefaultWordLimitForTaskType(taskType));
    onTaskGroupChange(withGroupWordLimit(taskGroup, normalized));
    interactions.forEach((interaction) => {
      if (interaction.responseShape.kind === 'free-text') {
        onInteractionChange(withInteractionWordLimit(interaction, normalized));
      }
    });
  };

  if (!expanded) {
    return (
      <section
        className="rv2-group-card-collapsed"
        data-task-group-id={taskGroup.taskGroupId}
        data-task-type={taskType}
        data-expanded="false"
        data-highlighted={String(highlighted)}
        data-testid={`rv2-group-collapsed-${taskGroup.taskGroupId}`}
      >
        <button type="button" className="rv2-group-summary-btn" aria-expanded={false} disabled={editingLocked} onClick={onToggleExpand}>
          <span className="rv2-group-heading-cluster">
            <span className="rv2-group-q-range">{visibleRange}</span>
            <strong className="rv2-group-title">{taskLabel}</strong>
            <span className="rv2-group-badge" data-tone={allKeyed ? 'complete' : undefined}>{keyedCount}/{totalCount} keys</span>
            {reviewIssues.length > 0 ? (
              <span className="rv2-group-badge" data-tone={hasBlocker ? 'danger' : 'warn'}>
                {reviewIssues.length} {reviewIssues.length === 1 ? 'issue' : 'issues'}
              </span>
            ) : null}
          </span>
          <span className="rv2-sheet-meta">Edit ›</span>
        </button>
      </section>
    );
  }

  return (
    <article
      className="rv2-group-card"
      data-task-group-id={taskGroup.taskGroupId}
      data-task-type={taskType}
      data-expanded="true"
      data-highlighted={String(highlighted)}
      data-testid={`rv2-group-expanded-${taskGroup.taskGroupId}`}
    >
      <header className="rv2-group-header">
        <div className="rv2-group-heading-cluster">
          <span className="rv2-group-q-range">{visibleRange}</span>
          <h3 className="rv2-group-title">{taskLabel}</h3>
          <span className="rv2-group-badge" data-tone={allKeyed ? 'complete' : undefined}>{keyedCount}/{totalCount} keys</span>
          {reviewIssues.length > 0 ? (
            <button type="button" className="rv2-group-badge" data-tone={hasBlocker ? 'danger' : 'warn'} onClick={() => onReviewIssueActivate(reviewIssues[0]!)}>
              {reviewIssues.length === 1 ? reviewIssues[0]!.detail : `${reviewIssues.length} issues`}
            </button>
          ) : null}
        </div>

        <div className="rv2-group-actions">
          <button type="button" className="rv2-soft-btn is-xs" aria-expanded={keysOpen} data-testid={`rv2-group-keys-toggle-${taskGroup.taskGroupId}`} onClick={() => setKeysOpen((p) => !p)}>
            Keys ({keyedCount}/{totalCount})
          </button>
          <button type="button" className="rv2-soft-btn is-xs" aria-expanded={linksOpen} data-testid={`rv2-group-links-toggle-${taskGroup.taskGroupId}`} onClick={() => setLinksOpen((p) => !p)}>
            Links{linkIssueCount > 0 ? ` (${linkIssueCount})` : ''}
          </button>
          {onMoveGroup ? (
            <>
              <button type="button" className="rv2-soft-btn is-xs" disabled={editingLocked || groupIndex === 0} onClick={() => onMoveGroup('up')}>Move Up</button>
              <button type="button" className="rv2-soft-btn is-xs" disabled={editingLocked || groupIndex >= totalGroupsInPassage - 1} onClick={() => onMoveGroup('down')}>Move Down</button>
            </>
          ) : null}
          <button type="button" className="rv2-soft-btn is-xs" disabled={editingLocked} onClick={() => onDuplicateQuestionGroup(taskGroup)}>Duplicate</button>
          <button type="button" className="rv2-soft-btn is-xs is-danger" disabled={editingLocked} onClick={() => setDeletePending(true)}>Delete</button>
          <button type="button" className="rv2-soft-btn is-xs" aria-label={`Collapse ${taskLabel}`} aria-expanded onClick={onToggleExpand}>Collapse</button>
        </div>
      </header>

      {deletePending ? (
        <section className="rv2-studio-banner" data-tone="danger" role="alert">
          <span>Delete this {taskLabel} group? All questions and answer keys in the group will be removed.</span>
          <div className="rv2-studio-banner-actions">
            <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => setDeletePending(false)}>Keep group</button>
            <button type="button" className="rv2-soft-btn is-xs is-danger" disabled={editingLocked} onClick={() => { setDeletePending(false); onDeleteQuestionGroup(taskGroup); }}>Delete group</button>
          </div>
        </section>
      ) : null}

      {keysOpen ? (
        <div className="rv2-keys-table-wrap" data-testid={`rv2-group-keys-table-${taskGroup.taskGroupId}`}>
          <table className="rv2-keys-table">
            <thead><tr><th scope="col">Question</th><th scope="col">Accepted Answers</th></tr></thead>
            <tbody>
              {interactions.map((interaction, idx) => {
                const qNum = numberByInteractionId.get(interaction.interactionId) ?? idx + 1;
                const answers = (interaction.scoringRule.acceptableAnswers ?? []).filter((a) => a.trim());
                return (
                  <tr key={interaction.interactionId}>
                    <td>Q{qNum}</td>
                    <td>{answers.length > 0 ? answers.join(' / ') : 'Missing'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {linksOpen ? (
        <div data-testid={`rv2-group-links-popover-${taskGroup.taskGroupId}`}>
          <QuestionLinkPanel
            document={document}
            taskGroup={taskGroup}
            interactions={interactions}
            optionSet={optionSet}
            numberByInteractionId={numberByInteractionId}
            selectedQuestionLink={selectedQuestionLink}
            onInteractionChange={onInteractionChange}
            onOptionSetChange={onOptionSetChange}
            onQuestionLinkNavigation={onQuestionLinkNavigation}
            onQuestionLinkRepair={onQuestionLinkRepair}
          />
        </div>
      ) : null}

      {disabledReason ? (
        <section className="rv2-studio-banner" data-tone="warn" role="note">
          <strong>{taskLabel} is disabled for editing.</strong>
          <span>{disabledReason}</span>
        </section>
      ) : (
        <>
          <section className="reading-v2-build-card__section" aria-label="Instructions">
            {taskGroup.instructionBlocks.map((block, blockIndex) => (
              <div className="reading-v2-build-card__instruction-row" key={block.id}>
                <label className="reading-v2-build-card__instruction-field">
                  Instruction {blockIndex + 1}
                  <textarea
                    aria-label={`${taskLabel} instruction ${blockIndex + 1}`}
                    value={block.text}
                    disabled={editingLocked}
                    onChange={(event) =>
                      onTaskGroupChange({
                        ...taskGroup,
                        instructionBlocks: taskGroup.instructionBlocks.map((c) =>
                          c.id === block.id ? { ...c, text: event.currentTarget.value } : c,
                        ),
                      })
                    }
                  />
                </label>
                {showWordLimit && blockIndex === 0 ? (
                  <label className="reading-v2-build-card__instruction-word-limit">
                    Word limit
                    <select
                      aria-label={getInstructionWordLimitLabel(taskType)}
                      value={wordLimitValue}
                      disabled={editingLocked}
                      onChange={(event) => handleWordLimitChange(Number(event.currentTarget.value))}
                    >
                      {IELTS_WORD_LIMIT_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                    </select>
                  </label>
                ) : null}
              </div>
            ))}
          </section>

          <ReadingV2TaskEditorDispatcher
            document={document}
            taskGroup={taskGroup}
            interactions={interactions}
            optionSet={optionSet}
            optionSets={optionSets}
            numberByInteractionId={numberByInteractionId}
            authoringNumbers={authoringNumbers}
            selectedQuestionLink={selectedQuestionLink}
            editingLocked={editingLocked}
            onTaskGroupChange={onTaskGroupChange}
            onInteractionChange={onInteractionChange}
            onInteractionRemove={onInteractionRemove}
            onOptionSetChange={onOptionSetChange}
            onDocumentChange={onDocumentChange}
            onTableCompletionAction={onTableCompletionAction}
            onQuestionLinkNavigation={onQuestionLinkNavigation}
            onQuestionLinkRepair={onQuestionLinkRepair}
            onAddQuestion={onAddQuestion}
            renderLegacyStructuredEditor={(editorProps) => taskEditor.render(editorProps)}
          />
        </>
      )}
    </article>
  );
}
