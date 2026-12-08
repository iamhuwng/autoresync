import { ReadingV2FormattedText } from '../../shared/ReadingV2FormattedText';
import { ReadingV2QuestionBadge } from '../task-type-components/ReadingV2TaskTypeComponents';
import type {
  FamilyRendererProps,
  ProjectedNoteCompletionLayout,
  ProjectedSummaryListLayout,
  ProjectedSummaryTextLayout,
} from '../readingV2Runtime.types';
import {
  getOptionSet,
  getPromptText,
  getQuestionAnchorId,
  isAnswered,
  noteCompletionSections,
} from '../readingV2RuntimeHelpers';
import { InlineAnswerInput, InlineAnswerText } from './InlineAnswerControls';

interface SummaryListRuntimeProps extends FamilyRendererProps {
  readonly layout: ProjectedSummaryListLayout;
}

export function SummaryListRuntime({
  taskGroup,
  optionSets,
  answers,
  disabled,
  onAnswer,
  onFocusInteraction,
  registerQuestionAnchor,
  layout,
}: SummaryListRuntimeProps) {
  const firstChoiceInteraction = taskGroup.interactions.find((interaction) => interaction.responseShape.kind === 'single-choice');
  const optionSet = firstChoiceInteraction?.responseShape.kind === 'single-choice'
    ? getOptionSet(optionSets, firstChoiceInteraction.responseShape.optionSetId)
    : undefined;
  const usedOptionIds = new Set(
    taskGroup.interactions
      .map((interaction) => answers[interaction.interactionId])
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0),
  );

  return (
    <section className="reading-v2-runtime__summary-list" aria-label="Summary completion choose from list">
      {optionSet ? (
        <section className="reading-v2-runtime__summary-word-bank" aria-label="Summary completion option list">
          <h3>List of phrases</h3>
          <ul>
            {optionSet.options.map((option) => (
              <li key={option.optionId} data-used={usedOptionIds.has(option.optionId) ? 'true' : 'false'}>
                <strong>{option.label}</strong>
                {' '}
                <span><ReadingV2FormattedText text={option.text} /></span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="reading-v2-runtime__summary-body">
        {taskGroup.interactions.map((interaction, index) => {
          const segment = layout.segments[index];
          const value = answers[interaction.interactionId];
          return (
            <span className="reading-v2-runtime__summary-segment" key={interaction.interactionId}>
              {segment ? <span>{`${segment} `}</span> : null}
              {interaction.responseShape.kind === 'single-choice' && optionSet ? (
                <label
                  className="reading-v2-runtime__summary-blank"
                  id={getQuestionAnchorId(interaction.displayNumber)}
                  ref={(element) => registerQuestionAnchor?.(interaction, element)}
                >
                  <span className="reading-v2-runtime__summary-number">{interaction.displayNumber}</span>
                  <select
                    aria-label={`Question ${interaction.displayNumber} answer`}
                    disabled={disabled}
                    value={typeof value === 'string' ? value : ''}
                    onChange={(event) => {
                      onFocusInteraction(interaction);
                      onAnswer(interaction, event.currentTarget.value);
                    }}
                  >
                    <option value="">Select</option>
                    {optionSet.options.map((option) => {
                      const usedElsewhere = taskGroup.interactions.some((otherInteraction) =>
                        otherInteraction.interactionId !== interaction.interactionId
                        && answers[otherInteraction.interactionId] === option.optionId,
                      );
                      return (
                        <option key={option.optionId} value={option.optionId} disabled={usedElsewhere}>
                          {usedElsewhere ? `${option.label} (used)` : option.label}
                        </option>
                      );
                    })}
                  </select>
                </label>
              ) : (
                <span
                  className="reading-v2-runtime__blank-marker"
                  id={getQuestionAnchorId(interaction.displayNumber)}
                  ref={(element) => registerQuestionAnchor?.(interaction, element)}
                >
                  Q{interaction.displayNumber}
                </span>
              )}
            </span>
          );
        })}
        {layout.segments[taskGroup.interactions.length] ? (
          <span>{` ${layout.segments[taskGroup.interactions.length]}`}</span>
        ) : null}
      </p>
    </section>
  );
}

interface SummaryTextRuntimeProps extends FamilyRendererProps {
  readonly layout: ProjectedSummaryTextLayout;
}

export function SummaryTextRuntime({
  taskGroup,
  answers,
  disabled,
  onAnswer,
  onFocusInteraction,
  registerQuestionAnchor,
  layout,
}: SummaryTextRuntimeProps) {
  return (
    <section className="reading-v2-runtime__summary-list reading-v2-runtime__summary-list--text" aria-label="Summary completion answer text">
      <div className="reading-v2-runtime__answer-frame">
        <h3>{taskGroup.groupTitle?.trim() || 'Summary'}</h3>
        <p className="reading-v2-runtime__summary-body">
          {taskGroup.interactions.map((interaction, index) => (
            <span
              className="reading-v2-runtime__summary-segment"
              id={getQuestionAnchorId(interaction.displayNumber)}
              key={interaction.interactionId}
              ref={(element) => registerQuestionAnchor?.(interaction, element)}
            >
              {layout.segments[index] ? <span>{`${layout.segments[index]} `}</span> : null}
              <InlineAnswerInput
                interaction={interaction}
                value={answers[interaction.interactionId]}
                disabled={disabled}
                onAnswer={onAnswer}
                onFocusInteraction={onFocusInteraction}
              />
            </span>
          ))}
          {layout.segments[taskGroup.interactions.length] ? (
            <span>{` ${layout.segments[taskGroup.interactions.length]}`}</span>
          ) : null}
        </p>
      </div>
    </section>
  );
}

interface NoteCompletionRuntimeProps extends FamilyRendererProps {
  readonly layout: ProjectedNoteCompletionLayout;
}

export function NoteCompletionRuntime({
  taskGroup,
  stimulus,
  answers,
  disabled,
  onAnswer,
  onFocusInteraction,
  registerQuestionAnchor,
  layout,
}: NoteCompletionRuntimeProps) {
  const sections = noteCompletionSections(taskGroup, layout);

  return (
    <section className="reading-v2-runtime__note-completion" aria-label="Note completion answer notes">
      <div className="reading-v2-runtime__answer-frame reading-v2-runtime__answer-frame--notes">
        <h3>{layout.subheading?.trim() || taskGroup.groupTitle?.trim() || stimulus?.title?.trim() || 'Notes'}</h3>
        {sections.map((section, sectionIndex) => (
          <section className="reading-v2-runtime__note-section" key={`${section.heading ?? 'note-section'}-${sectionIndex}`}>
            {section.heading ? <h4>{section.heading}</h4> : null}
            <ul>
              {section.interactions.map((interaction) => (
                <li
                  id={getQuestionAnchorId(interaction.displayNumber)}
                  key={interaction.interactionId}
                  ref={(element) => registerQuestionAnchor?.(interaction, element)}
                >
                  <span className="reading-v2-runtime__note-line">
                    <ReadingV2QuestionBadge
                      number={interaction.displayNumber}
                      state={isAnswered(answers[interaction.interactionId]) ? 'answered' : 'empty'}
                    />
                    <span className="reading-v2-runtime__note-text">
                      <InlineAnswerText
                        text={getPromptText(interaction, taskGroup, stimulus)}
                        interaction={interaction}
                        value={answers[interaction.interactionId]}
                        disabled={disabled}
                        showNumber={false}
                        onAnswer={onAnswer}
                        onFocusInteraction={onFocusInteraction}
                      />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}
