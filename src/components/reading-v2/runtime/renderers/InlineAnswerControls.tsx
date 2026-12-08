import type { ReadingV2ProjectedInteraction } from '../../../../services/reading-v2/readingV2Projection.service';
import { ReadingV2FormattedText } from '../../shared/ReadingV2FormattedText';
import type { ReadingV2AnswerValue } from '../readingV2Runtime.types';
import { splitProjectedSummaryPrompt } from '../readingV2RuntimeHelpers';

export interface FreeTextAnswerControlProps {
  readonly label: string;
  readonly prompt: string;
  readonly value: ReadingV2AnswerValue | undefined;
  readonly interaction: ReadingV2ProjectedInteraction;
  readonly disabled: boolean;
  readonly inlineAfterPrompt?: boolean;
  readonly onAnswer: (interaction: ReadingV2ProjectedInteraction, value: ReadingV2AnswerValue) => void;
}

export function FreeTextAnswerControl({
  label,
  prompt,
  value,
  interaction,
  disabled,
  inlineAfterPrompt = false,
  onAnswer,
}: FreeTextAnswerControlProps) {
  const inputValue = typeof value === 'string' ? value : '';
  const input = (
    <span className="reading-v2-runtime__text-input-shell">
      <input
        className="reading-v2-runtime__text-input"
        aria-label={`${label} answer`}
        disabled={disabled}
        value={inputValue}
        onChange={(event) => onAnswer(interaction, event.currentTarget.value)}
      />
    </span>
  );
  const blankIndex = prompt.search(/_{3,}/);

  if (blankIndex < 0) {
    if (inlineAfterPrompt) {
      return (
        <p className="reading-v2-runtime__completion-line reading-v2-runtime__completion-line--short-answer">
          <span><ReadingV2FormattedText text={prompt} /></span>
          {input}
        </p>
      );
    }
    return (
      <>
        <p className="reading-v2-runtime__prompt"><ReadingV2FormattedText text={prompt} /></p>
        {input}
      </>
    );
  }

  const beforeBlank = prompt.slice(0, blankIndex).trimEnd();
  const afterBlank = prompt.slice(blankIndex).replace(/^_{3,}/, '').trimStart();

  return (
    <p className="reading-v2-runtime__completion-line">
      {beforeBlank ? <span>{beforeBlank}</span> : null}
      {input}
      {afterBlank ? <span>{afterBlank}</span> : null}
    </p>
  );
}

export interface InlineAnswerInputProps {
  readonly interaction: ReadingV2ProjectedInteraction;
  readonly value: ReadingV2AnswerValue | undefined;
  readonly disabled: boolean;
  readonly ariaSuffix?: string;
  readonly showNumber?: boolean;
  readonly onAnswer: (interaction: ReadingV2ProjectedInteraction, value: ReadingV2AnswerValue) => void;
  readonly onFocusInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
}

export function InlineAnswerInput({
  interaction,
  value,
  disabled,
  ariaSuffix = 'answer',
  showNumber = true,
  onAnswer,
  onFocusInteraction,
}: InlineAnswerInputProps) {
  return (
    <label className="reading-v2-runtime__inline-answer">
      {showNumber ? (
        <span className="reading-v2-runtime__inline-answer-number">{interaction.displayNumber}</span>
      ) : null}
      <input
        className="reading-v2-runtime__text-input"
        aria-label={`Question ${interaction.displayNumber} ${ariaSuffix}`}
        disabled={disabled}
        value={typeof value === 'string' ? value : ''}
        onFocus={() => onFocusInteraction(interaction)}
        onChange={(event) => {
          onFocusInteraction(interaction);
          onAnswer(interaction, event.currentTarget.value);
        }}
      />
    </label>
  );
}

export interface InlineAnswerTextProps extends InlineAnswerInputProps {
  readonly text: string;
}

export function InlineAnswerText({
  text,
  interaction,
  value,
  disabled,
  ariaSuffix,
  showNumber,
  onAnswer,
  onFocusInteraction,
}: InlineAnswerTextProps) {
  const parts = splitProjectedSummaryPrompt(text);
  const input = (
    <InlineAnswerInput
      interaction={interaction}
      value={value}
      disabled={disabled}
      ariaSuffix={ariaSuffix}
      showNumber={showNumber}
      onAnswer={onAnswer}
      onFocusInteraction={onFocusInteraction}
    />
  );

  if (!parts.before && !parts.after) {
    return input;
  }

  if (!/(\[blank\]|_{3,})/i.test(text)) {
    return (
      <>
        <span><ReadingV2FormattedText text={text} /></span>
        {input}
      </>
    );
  }

  return (
    <>
      {parts.before ? <span><ReadingV2FormattedText text={`${parts.before} `} /></span> : null}
      {input}
      {parts.after ? <span><ReadingV2FormattedText text={` ${parts.after}`} /></span> : null}
    </>
  );
}
