import { ReadingV2FormattedText } from '../../shared/ReadingV2FormattedText';
import {
  ReadingV2QuestionBadge,
  ReadingV2ReferenceBank,
} from '../task-type-components/ReadingV2TaskTypeComponents';
import type { FamilyRendererProps } from '../readingV2Runtime.types';
import {
  getMatchingReferenceLabel,
  getMatchingSelectPlaceholder,
  getOptionSet,
  getPromptText,
  getQuestionAnchorId,
  getTaskGroupOptionReuse,
  isAnswered,
} from '../readingV2RuntimeHelpers';

export function MatchingRuntime({
  taskGroup,
  stimulus,
  optionSets,
  answers,
  disabled,
  onAnswer,
  onFocusInteraction,
  registerQuestionAnchor,
}: FamilyRendererProps) {
  const firstMatchingInteraction = taskGroup.interactions.find((interaction) => interaction.responseShape.kind === 'matching');
  const optionSet = firstMatchingInteraction?.responseShape.kind === 'matching'
    ? getOptionSet(optionSets, firstMatchingInteraction.responseShape.optionSetId)
    : undefined;

  if (!firstMatchingInteraction || firstMatchingInteraction.responseShape.kind !== 'matching' || !optionSet) {
    return null;
  }

  const optionReuse = getTaskGroupOptionReuse(taskGroup) ?? firstMatchingInteraction.responseShape.optionReuse;
  const selectedOptionIds = new Set(
    taskGroup.interactions
      .map((interaction) => answers[interaction.interactionId])
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0),
  );

  return (
    <section className="reading-v2-runtime__matching-task" aria-label="Matching answer task">
      <ReadingV2ReferenceBank
        title={getMatchingReferenceLabel(taskGroup.officialTaskType).replace(' reference list', '')}
        ariaLabel={getMatchingReferenceLabel(taskGroup.officialTaskType)}
        items={optionSet.options.map((option) => ({
          id: option.optionId,
          label: option.label,
          text: option.text,
          used: optionReuse !== 'allowed' && selectedOptionIds.has(option.optionId),
        }))}
      />
      <div className="reading-v2-runtime__matching-rows">
        {taskGroup.interactions.map((interaction) => {
          const value = answers[interaction.interactionId];
          const prompt = getPromptText(interaction, taskGroup, stimulus);
          const isFeatureTask = taskGroup.officialTaskType === 'matching-features';

          return (
            <section
              className="reading-v2-runtime__matching-row"
              id={getQuestionAnchorId(interaction.displayNumber)}
              key={interaction.interactionId}
              ref={(element) => registerQuestionAnchor?.(interaction, element)}
              aria-label={`Question ${interaction.displayNumber}`}
            >
              <ReadingV2QuestionBadge
                className="reading-v2-runtime__question-number"
                number={interaction.displayNumber}
                state={isAnswered(value) ? 'answered' : 'empty'}
              />
              <p><ReadingV2FormattedText text={prompt} /></p>
              {isFeatureTask ? (
                <div className="reading-v2-runtime__matching-options" aria-label={`Question ${interaction.displayNumber} tap to assign choices`}>
                  {optionSet.options.map((option) => (
                    <button
                      className="reading-v2-runtime__choice-button"
                      key={option.optionId}
                      type="button"
                      disabled={disabled}
                      aria-pressed={value === option.optionId}
                      onClick={() => {
                        onFocusInteraction(interaction);
                        onAnswer(interaction, option.optionId);
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : (
                <label className="reading-v2-runtime__matching-select">
                  <span>Answer</span>
                  <select
                    aria-label={`Question ${interaction.displayNumber} answer`}
                    disabled={disabled}
                    value={typeof value === 'string' ? value : ''}
                    onChange={(event) => {
                      onFocusInteraction(interaction);
                      onAnswer(interaction, event.currentTarget.value);
                    }}
                  >
                    <option value="">{getMatchingSelectPlaceholder(taskGroup.officialTaskType)}</option>
                    {optionSet.options.map((option) => {
                      const usedElsewhere = optionReuse !== 'allowed'
                        && taskGroup.interactions.some((otherInteraction) =>
                          otherInteraction.interactionId !== interaction.interactionId
                          && answers[otherInteraction.interactionId] === option.optionId,
                        );
                      return (
                        <option key={option.optionId} value={option.optionId} disabled={usedElsewhere}>
                          {option.text ? `${option.label}. ${option.text}` : option.label}
                        </option>
                      );
                    })}
                  </select>
                </label>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
