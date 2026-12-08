import {
  readingV2Ids,
  type ReadingV2Document,
  type ReadingV2Interaction,
  type ReadingV2OptionSet,
  type ReadingV2TaskGroup,
} from '../../../types/readingV2.types';
import { answerMatchesOption } from './editors/readingV2EditorHelpers';
import type { ReadingV2QuestionLinkTarget } from './readingV2StudioTaskMeta';

export interface QuestionLinkPanelProps {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interactions: readonly ReadingV2Interaction[];
  readonly optionSet?: ReadingV2OptionSet;
  readonly numberByInteractionId: ReadonlyMap<string, number>;
  readonly selectedQuestionLink?: ReadingV2QuestionLinkTarget | null;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onOptionSetChange: (optionSet: ReadingV2OptionSet) => void;
  readonly onQuestionLinkNavigation?: (target: ReadingV2QuestionLinkTarget) => void;
  readonly onQuestionLinkRepair?: (
    outcome: string,
    metadata?: Record<string, string | number | boolean | undefined>,
  ) => void;
}

const optionRepairIdPart = (value: string): string =>
  value.replace(/[^a-z0-9-]/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'option';

const getFirstPassageAnchorIdForTaskGroup = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): string | undefined => {
  const section = document.sections[taskGroup.sectionId];
  const stimulusIds = section?.stimulusIds ?? [];
  for (const stimulusId of stimulusIds) {
    const stimulus = document.stimuli[stimulusId];
    if (stimulus?.kind === 'passage' && stimulus.anchorIds[0]) {
      return stimulus.anchorIds[0];
    }
  }
  return undefined;
};

export function QuestionLinkPanel({
  document,
  taskGroup,
  interactions,
  optionSet,
  numberByInteractionId,
  selectedQuestionLink,
  onInteractionChange,
  onOptionSetChange,
  onQuestionLinkNavigation,
  onQuestionLinkRepair,
}: QuestionLinkPanelProps) {
  const fallbackPassageAnchorId = getFirstPassageAnchorIdForTaskGroup(document, taskGroup);
  const linkRows = interactions.map((interaction, interactionIndex) => {
    const questionNumber = numberByInteractionId.get(interaction.interactionId) ?? interactionIndex + 1;
    const answers = interaction.scoringRule.acceptableAnswers ?? [];
    const answerMissing = !answers.some((answer) => answer.trim().length > 0);
    const staleOptionAnswer = optionSet
      ? answers.find(
          (answer) =>
            answer.trim().length > 0
            && !optionSet.options.some((option) => answerMatchesOption(answer, option)),
        )
      : undefined;
    const selected =
      selectedQuestionLink?.interactionId === interaction.interactionId
      || Boolean(interaction.primaryAnchorId && selectedQuestionLink?.anchorId === interaction.primaryAnchorId);
    const needsAttention = !interaction.primaryAnchorId || answerMissing || Boolean(staleOptionAnswer);

    return { answerMissing, interaction, needsAttention, questionNumber, selected, staleOptionAnswer };
  });

  const visibleRows = linkRows.filter((row) => row.needsAttention || row.selected);
  if (visibleRows.length === 0) return null;

  const issueCount = linkRows.filter((row) => row.needsAttention).length;

  return (
    <section
      className="rv2-question-links"
      aria-label={`Question links for ${taskGroup.groupTitle ?? taskGroup.taskGroupId}`}
    >
      <div className="rv2-question-links-head">
        <h4>Question Link Checks</h4>
        <span className="rv2-sheet-meta">
          {issueCount > 0 ? `${issueCount} issue${issueCount === 1 ? '' : 's'}` : `${visibleRows.length} selected`}
        </span>
      </div>
      <div className="rv2-question-links-rows">
        {visibleRows.map(({ answerMissing, interaction, needsAttention, questionNumber, selected, staleOptionAnswer }) => (
          <section
            className="rv2-question-links-row"
            data-linked-selected={selected ? 'true' : 'false'}
            data-needs-attention={needsAttention ? 'true' : 'false'}
            key={interaction.interactionId}
          >
            <strong>Q{questionNumber}</strong>
            <span>{interaction.primaryAnchorId ? 'Linked' : 'No block link'}</span>
            {answerMissing ? <span className="rv2-ed-badge" data-tone="warn">Missing answer</span> : null}
            {staleOptionAnswer ? <span className="rv2-ed-badge" data-tone="warn">Stale option</span> : null}
            <div className="rv2-question-links-actions">
              <button
                className="rv2-soft-btn is-xs is-outlined"
                type="button"
                disabled={!interaction.primaryAnchorId}
                onClick={() =>
                  onQuestionLinkNavigation?.({
                    anchorId: interaction.primaryAnchorId,
                    interactionId: interaction.interactionId,
                    taskGroupId: taskGroup.taskGroupId,
                    source: 'question',
                  })
                }
              >
                Reveal linked block
              </button>
              {!interaction.primaryAnchorId && fallbackPassageAnchorId ? (
                <button
                  className="rv2-soft-btn is-xs is-outlined"
                  type="button"
                  onClick={() => {
                    const anchorId = readingV2Ids.anchorId(fallbackPassageAnchorId);
                    onInteractionChange({
                      ...interaction,
                      primaryAnchorId: anchorId,
                      contextAnchorIds: [anchorId],
                    });
                    onQuestionLinkRepair?.('orphan-question-linked-to-passage', {
                      anchorId: fallbackPassageAnchorId,
                      interactionId: interaction.interactionId,
                      taskGroupId: taskGroup.taskGroupId,
                    });
                    onQuestionLinkNavigation?.({
                      anchorId: fallbackPassageAnchorId,
                      interactionId: interaction.interactionId,
                      taskGroupId: taskGroup.taskGroupId,
                      source: 'repair',
                    });
                  }}
                >
                  Link to passage
                </button>
              ) : null}
              {staleOptionAnswer && optionSet ? (
                <button
                  className="rv2-soft-btn is-xs is-outlined"
                  type="button"
                  onClick={() => {
                    const optionId = `${optionSet.optionSetId}-${optionRepairIdPart(staleOptionAnswer)}`;
                    onOptionSetChange({
                      ...optionSet,
                      options: [
                        ...optionSet.options,
                        { optionId, label: staleOptionAnswer, text: staleOptionAnswer },
                      ],
                    });
                    onQuestionLinkRepair?.('stale-option-added-to-bank', {
                      answer: staleOptionAnswer,
                      interactionId: interaction.interactionId,
                      taskGroupId: taskGroup.taskGroupId,
                    });
                  }}
                >
                  Add missing option
                </button>
              ) : null}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}
