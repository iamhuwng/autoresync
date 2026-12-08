import { useState } from 'react';
import { HighlightableRuntimeText } from '../components/ReadingV2HighlightContext';
import { ReadingV2InternalPasteChip } from '../components/ReadingV2InternalPasteContext';
import {
  ReadingV2ChoiceOption,
  ReadingV2QuestionBadge,
} from '../task-type-components/ReadingV2TaskTypeComponents';
import type { FamilyRendererProps } from '../readingV2Runtime.types';
import {
  asArray,
  getInteractionQuestionLabel,
  getOptionSet,
  getPromptText,
  getQuestionAnchorId,
  isAnswered,
  parseProjectedNoteCompletionLayout,
  parseProjectedSummaryListLayout,
  parseProjectedSummaryTextLayout,
} from '../readingV2RuntimeHelpers';
import { FreeTextAnswerControl } from './InlineAnswerControls';
import { MatchingRuntime } from './MatchingRenderer';
import { StructuredEntryRuntime } from './StructuredEntryRenderers';
import {
  NoteCompletionRuntime,
  SummaryListRuntime,
  SummaryTextRuntime,
} from './SummaryAndNoteRenderers';

export function RuntimeInteractionControls(props: FamilyRendererProps) {
  const {
    taskGroup,
    stimulus,
    optionSets,
    answers,
    disabled,
    onAnswer,
    onClear,
    onFocusInteraction,
    registerQuestionAnchor,
  } = props;
  const [eliminatedOptions, setEliminatedOptions] = useState<Readonly<Record<string, boolean>>>({});

  const toggleEliminatedOption = (interactionId: string, optionId: string) => {
    const key = `${interactionId}:${optionId}`;
    setEliminatedOptions((current) => ({
      ...current,
      [key]: !current[key],
    }));
  };

  const summaryTextLayout = parseProjectedSummaryTextLayout(taskGroup);
  if (summaryTextLayout) {
    return <SummaryTextRuntime {...props} layout={summaryTextLayout} />;
  }

  const summaryListLayout = parseProjectedSummaryListLayout(taskGroup);
  if (summaryListLayout) {
    return <SummaryListRuntime {...props} layout={summaryListLayout} />;
  }

  const noteLayout = parseProjectedNoteCompletionLayout(taskGroup);
  if (noteLayout) {
    return <NoteCompletionRuntime {...props} layout={noteLayout} />;
  }

  if (
    taskGroup.officialTaskType === 'table-completion'
    || taskGroup.officialTaskType === 'flowchart-completion'
    || taskGroup.officialTaskType === 'diagram-labeling'
  ) {
    return <StructuredEntryRuntime {...props} />;
  }

  if (taskGroup.engineeringFamily === 'matching') {
    return <MatchingRuntime {...props} />;
  }

  return (
    <div className="reading-v2-runtime__interactions">
      {taskGroup.interactions.map((interaction) => {
        const value = answers[interaction.interactionId];
        const answered = isAnswered(value);
        const prompt = getPromptText(interaction, taskGroup, stimulus);
        const label = getInteractionQuestionLabel(interaction);
        const promptNodeId = `rv2-q-prompt-${interaction.interactionId}`;

        if (interaction.responseShape.kind === 'free-text') {
          const isShortAnswer = taskGroup.officialTaskType === 'short-answer';
          return (
            <section
              className={`reading-v2-runtime__question-card ${isShortAnswer ? 'reading-v2-runtime__question-card--short-answer' : ''}`}
              id={getQuestionAnchorId(interaction.displayNumber)}
              key={interaction.interactionId}
              ref={(element) => registerQuestionAnchor?.(interaction, element)}
              aria-label={label}
              onFocus={() => onFocusInteraction(interaction)}
            >
              <ReadingV2QuestionBadge
                className="reading-v2-runtime__question-number"
                number={interaction.displayNumberEnd && interaction.displayNumberEnd > interaction.displayNumber
                  ? `${interaction.displayNumber}-${interaction.displayNumberEnd}`
                  : interaction.displayNumber}
                state={answered ? 'answered' : 'empty'}
              />
              <FreeTextAnswerControl
                label={label}
                prompt={prompt}
                nodeIdPrefix={promptNodeId}
                value={value}
                interaction={interaction}
                disabled={disabled}
                onAnswer={(currentInteraction, nextValue) => {
                  onFocusInteraction(currentInteraction);
                  onAnswer(currentInteraction, nextValue);
                }}
                onClear={onClear}
                inlineAfterPrompt={isShortAnswer}
              />
            </section>
          );
        }

        if (interaction.responseShape.kind === 'single-choice') {
          const optionSet = getOptionSet(optionSets, interaction.responseShape.optionSetId);
          return (
            <section
              className="reading-v2-runtime__question-card"
              id={getQuestionAnchorId(interaction.displayNumber)}
              key={interaction.interactionId}
              ref={(element) => registerQuestionAnchor?.(interaction, element)}
              aria-label={label}
            >
              <ReadingV2QuestionBadge
                className="reading-v2-runtime__question-number"
                number={interaction.displayNumberEnd && interaction.displayNumberEnd > interaction.displayNumber
                  ? `${interaction.displayNumber}-${interaction.displayNumberEnd}`
                  : interaction.displayNumber}
                state={answered ? 'answered' : 'empty'}
              />
              <p className="reading-v2-runtime__prompt">
                <HighlightableRuntimeText nodeId={promptNodeId} text={prompt} />
              </p>
              <div className="reading-v2-runtime__option-stack">
                {optionSet?.options.map((option) => (
                  <ReadingV2ChoiceOption
                    key={option.optionId}
                    label={option.label}
                    text={option.text}
                    nodeId={`rv2-q-opt-${interaction.interactionId}-${option.optionId}`}
                    selected={value === option.optionId}
                    eliminated={Boolean(eliminatedOptions[`${interaction.interactionId}:${option.optionId}`])}
                    disabled={disabled}
                    name={interaction.interactionId}
                    variant="radio"
                    onChange={() => {
                      onFocusInteraction(interaction);
                      onAnswer(interaction, option.optionId);
                    }}
                    onToggleEliminated={() => toggleEliminatedOption(interaction.interactionId, option.optionId)}
                  />
                ))}
              </div>
              {answered && !disabled ? (
                <button
                  type="button"
                  className="reading-v2-runtime__link-button reading-v2-runtime__clear-answer-btn"
                  aria-label={`Clear Question ${interaction.displayNumber}`}
                  onClick={() => onClear(interaction)}
                >
                  Clear
                </button>
              ) : null}
            </section>
          );
        }

        if (interaction.responseShape.kind === 'multi-select') {
          const selected = asArray(value);
          const selectionLimit = interaction.responseShape.selectionLimit;
          const optionSet = getOptionSet(optionSets, interaction.responseShape.optionSetId);
          const spansMultipleQuestions = (interaction.displayNumberEnd ?? interaction.displayNumber) > interaction.displayNumber;
          return (
            <section
              className="reading-v2-runtime__question-card"
              id={getQuestionAnchorId(interaction.displayNumber)}
              key={interaction.interactionId}
              ref={(element) => registerQuestionAnchor?.(interaction, element)}
              aria-label={label}
            >
              {!spansMultipleQuestions ? (
                <ReadingV2QuestionBadge
                  className="reading-v2-runtime__question-number"
                  number={interaction.displayNumber}
                  state={answered ? 'answered' : 'empty'}
                />
              ) : null}
              <p className="reading-v2-runtime__prompt">
                <HighlightableRuntimeText nodeId={promptNodeId} text={prompt} />
              </p>
              <p className="reading-v2-runtime__selection-count">
                Selected {selected.length} of {selectionLimit}
              </p>
              <div className="reading-v2-runtime__option-stack">
                {optionSet?.options.map((option) => (
                  <ReadingV2ChoiceOption
                    key={option.optionId}
                    label={option.label}
                    text={option.text}
                    nodeId={`rv2-q-opt-${interaction.interactionId}-${option.optionId}`}
                    selected={selected.includes(option.optionId)}
                    eliminated={Boolean(eliminatedOptions[`${interaction.interactionId}:${option.optionId}`])}
                    disabled={disabled || (!selected.includes(option.optionId) && selected.length >= selectionLimit)}
                    variant="checkbox"
                    title={!selected.includes(option.optionId) && selected.length >= selectionLimit ? `Deselect another answer first. Choose ${selectionLimit}.` : undefined}
                    onChange={() => {
                      const next = selected.includes(option.optionId)
                        ? selected.filter((optionId) => optionId !== option.optionId)
                        : [...selected, option.optionId].slice(0, selectionLimit);
                      onFocusInteraction(interaction);
                      onAnswer(interaction, next);
                    }}
                    onToggleEliminated={() => toggleEliminatedOption(interaction.interactionId, option.optionId)}
                  />
                ))}
              </div>
              {answered && !disabled ? (
                <button
                  type="button"
                  className="reading-v2-runtime__link-button reading-v2-runtime__clear-answer-btn"
                  aria-label={`Clear Question ${interaction.displayNumber}`}
                  onClick={() => onClear(interaction)}
                >
                  Clear
                </button>
              ) : null}
            </section>
          );
        }

        if (interaction.responseShape.kind === 'binary-judgement') {
          const vocabulary = interaction.responseShape.vocabulary === 'TFNG'
            ? [
              { value: 'True', label: 'TRUE' },
              { value: 'False', label: 'FALSE' },
              { value: 'Not Given', label: 'NOT GIVEN' },
            ]
            : [
              { value: 'Yes', label: 'YES' },
              { value: 'No', label: 'NO' },
              { value: 'Not Given', label: 'NOT GIVEN' },
            ];
          return (
            <section
              className="reading-v2-runtime__question-card reading-v2-runtime__question-card--judgement"
              id={getQuestionAnchorId(interaction.displayNumber)}
              key={interaction.interactionId}
              ref={(element) => registerQuestionAnchor?.(interaction, element)}
              aria-label={label}
            >
              <ReadingV2QuestionBadge
                className="reading-v2-runtime__question-number"
                number={interaction.displayNumber}
                state={answered ? 'answered' : 'empty'}
              />
              <p className="reading-v2-runtime__prompt">
                <HighlightableRuntimeText nodeId={promptNodeId} text={prompt} />
              </p>
              <div className="reading-v2-runtime__segmented reading-v2-runtime__segmented--judgement" aria-label={`${label} locked vocabulary`}>
                {vocabulary.map((item) => (
                  <label
                    className="reading-v2-runtime__segmented-button"
                    data-selected={value === item.value ? 'true' : 'false'}
                    key={item.value}
                  >
                    <input
                      type="radio"
                      name={interaction.interactionId}
                      disabled={disabled}
                      checked={value === item.value}
                      onChange={() => {
                        onFocusInteraction(interaction);
                        onAnswer(interaction, item.value);
                      }}
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
              {answered && !disabled ? (
                <button
                  type="button"
                  className="reading-v2-runtime__link-button reading-v2-runtime__clear-answer-btn"
                  aria-label={`Clear Question ${interaction.displayNumber}`}
                  onClick={() => onClear(interaction)}
                >
                  Clear
                </button>
              ) : null}
            </section>
          );
        }

        if (interaction.responseShape.kind === 'matching') {
          const responseShape = interaction.responseShape;
          const optionSet = getOptionSet(optionSets, responseShape.optionSetId);
          return (
            <section
              className="reading-v2-runtime__question-card"
              id={getQuestionAnchorId(interaction.displayNumber)}
              key={interaction.interactionId}
              ref={(element) => registerQuestionAnchor?.(interaction, element)}
              aria-label={label}
            >
              <ReadingV2QuestionBadge
                className="reading-v2-runtime__question-number"
                number={interaction.displayNumber}
                state={answered ? 'answered' : 'empty'}
              />
              <p className="reading-v2-runtime__prompt">
                <HighlightableRuntimeText nodeId={promptNodeId} text={prompt} />
              </p>
              <p className="reading-v2-runtime__selection-count">Option reuse: {responseShape.optionReuse}</p>
              <div className="reading-v2-runtime__matching-options" aria-label={`${label} tap to assign choices`}>
                {optionSet?.options.map((option) => {
                  const usedElsewhere = responseShape.optionReuse !== 'allowed'
                    && taskGroup.interactions.some((otherInteraction) =>
                      otherInteraction.interactionId !== interaction.interactionId
                      && answers[otherInteraction.interactionId] === option.optionId,
                    );
                  return (
                    <button
                      className="reading-v2-runtime__choice-button"
                      key={option.optionId}
                      type="button"
                      disabled={disabled || usedElsewhere}
                      aria-pressed={value === option.optionId}
                      title={usedElsewhere ? 'Already used for another question.' : undefined}
                      onClick={() => {
                        onFocusInteraction(interaction);
                        onAnswer(interaction, option.optionId);
                      }}
                    >
                      {option.text ? `${option.label}. ${option.text}` : option.label}
                    </button>
                  );
                })}
              </div>
              {answered && !disabled ? (
                <button
                  type="button"
                  className="reading-v2-runtime__link-button reading-v2-runtime__clear-answer-btn"
                  aria-label={`Clear Question ${interaction.displayNumber}`}
                  onClick={() => onClear(interaction)}
                >
                  Clear
                </button>
              ) : null}
            </section>
          );
        }

        return (
          <section
            className="reading-v2-runtime__question-card"
            id={getQuestionAnchorId(interaction.displayNumber)}
            key={interaction.interactionId}
            ref={(element) => registerQuestionAnchor?.(interaction, element)}
            aria-label={label}
          >
            <ReadingV2QuestionBadge
              className="reading-v2-runtime__question-number"
              number={interaction.displayNumber}
              state={answered ? 'answered' : 'empty'}
            />
            <p className="reading-v2-runtime__prompt">
              <HighlightableRuntimeText nodeId={promptNodeId} text={prompt} />
            </p>
            <p className="reading-v2-runtime__selection-count">
              {interaction.responseShape.structure === 'table'
                ? 'Use the table overview and focused answer entry.'
                : interaction.responseShape.structure === 'flowchart'
                  ? 'Use the flowchart overview and focused answer entry.'
                  : 'Use the zoomable diagram overview and label target entry.'}
            </p>
            <input
              className="reading-v2-runtime__text-input"
              aria-label={`${label} structured answer`}
              placeholder={String(interaction.displayNumber)}
              data-reading-v2-completion-input="true"
              data-reading-v2-interaction-id={interaction.interactionId}
              disabled={disabled}
              value={typeof value === 'string' ? value : ''}
              onChange={(event) => {
                onFocusInteraction(interaction);
                onAnswer(interaction, event.currentTarget.value);
              }}
            />
            <ReadingV2InternalPasteChip interactionId={interaction.interactionId} disabled={disabled} />
            {answered && !disabled ? (
              <button
                type="button"
                className="reading-v2-runtime__link-button reading-v2-runtime__clear-answer-btn"
                aria-label={`Clear Question ${interaction.displayNumber}`}
                onClick={() => onClear(interaction)}
              >
                Clear
              </button>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
