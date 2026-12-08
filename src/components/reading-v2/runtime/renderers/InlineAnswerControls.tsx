import type { ReadingV2ProjectedInteraction } from '../../../../services/reading-v2/readingV2Projection.service';
import { ReadingV2FormattedText } from '../../shared/ReadingV2FormattedText';
import { HighlightableRuntimeText } from '../components/ReadingV2HighlightContext';
import { ReadingV2InternalPasteChip } from '../components/ReadingV2InternalPasteContext';
import type { ReadingV2AnswerValue } from '../readingV2Runtime.types';
import { splitProjectedSummaryPrompt } from '../readingV2RuntimeHelpers';

export interface FreeTextAnswerControlProps {
  readonly label: string;
  readonly prompt: string;
  readonly nodeIdPrefix?: string;
  readonly value: ReadingV2AnswerValue | undefined;
  readonly interaction: ReadingV2ProjectedInteraction;
  readonly disabled: boolean;
  readonly inlineAfterPrompt?: boolean;
  readonly onAnswer: (interaction: ReadingV2ProjectedInteraction, value: ReadingV2AnswerValue) => void;
  readonly onClear?: (interaction: ReadingV2ProjectedInteraction) => void;
}

export function FreeTextAnswerControl({
  label,
  prompt,
  nodeIdPrefix,
  value,
  interaction,
  disabled,
  inlineAfterPrompt = false,
  onAnswer,
  onClear,
}: FreeTextAnswerControlProps) {
  const inputValue = typeof value === 'string' ? value : '';
  const hasValue = inputValue.trim().length > 0;
  const input = (
    <span className="reading-v2-runtime__text-input-shell">
      <input
        className="reading-v2-runtime__text-input"
        aria-label={`${label} answer`}
        placeholder={String(interaction.displayNumber)}
        data-reading-v2-completion-input="true"
        data-reading-v2-interaction-id={interaction.interactionId}
        disabled={disabled}
        value={inputValue}
        onChange={(event) => onAnswer(interaction, event.currentTarget.value)}
      />
      <ReadingV2InternalPasteChip interactionId={interaction.interactionId} disabled={disabled} />
      {hasValue && !disabled && onClear ? (
        <button
          type="button"
          className="reading-v2-runtime__inline-clear"
          aria-label={`Clear Question ${interaction.displayNumber}`}
          title={`Clear Question ${interaction.displayNumber}`}
          onClick={() => onClear(interaction)}
        >
          ×
        </button>
      ) : null}
    </span>
  );
  const blankIndex = prompt.search(/_{3,}/);

  const renderText = (text: string, suffix: string) => (
    nodeIdPrefix ? (
      <HighlightableRuntimeText nodeId={`${nodeIdPrefix}-${suffix}`} text={text} />
    ) : (
      <ReadingV2FormattedText text={text} />
    )
  );

  if (blankIndex < 0) {
    if (inlineAfterPrompt) {
      return (
        <p className="reading-v2-runtime__completion-line reading-v2-runtime__completion-line--short-answer">
          <span>{renderText(prompt, 'prompt')}</span>
          {input}
        </p>
      );
    }
    return (
      <>
        <p className="reading-v2-runtime__prompt">{renderText(prompt, 'prompt')}</p>
        {input}
      </>
    );
  }

  const beforeBlank = prompt.slice(0, blankIndex).trimEnd();
  const afterBlank = prompt.slice(blankIndex).replace(/^_{3,}/, '').trimStart();

  return (
    <p className="reading-v2-runtime__completion-line">
      {beforeBlank ? <span>{renderText(beforeBlank, 'before')}</span> : null}
      {input}
      {afterBlank ? <span>{renderText(afterBlank, 'after')}</span> : null}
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
  readonly onClear?: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onFocusInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
}

export function InlineAnswerInput({
  interaction,
  value,
  disabled,
  ariaSuffix = 'answer',
  showNumber = false,
  onAnswer,
  onClear,
  onFocusInteraction,
}: InlineAnswerInputProps) {
  const inputValue = typeof value === 'string' ? value : '';
  const hasValue = inputValue.trim().length > 0;
  return (
    <span className="reading-v2-runtime__inline-answer">
      {showNumber ? (
        <span className="reading-v2-runtime__inline-answer-number">{interaction.displayNumber}</span>
      ) : hasValue ? (
        <span
          className="reading-v2-runtime__inline-answer-number reading-v2-runtime__inline-answer-number--filled"
          aria-hidden="true"
        >
          {interaction.displayNumber}
        </span>
      ) : null}
      <input
        className="reading-v2-runtime__text-input"
        aria-label={`Question ${interaction.displayNumber} ${ariaSuffix}`}
        placeholder={String(interaction.displayNumber)}
        data-reading-v2-completion-input="true"
        data-reading-v2-interaction-id={interaction.interactionId}
        disabled={disabled}
        value={inputValue}
        onFocus={() => onFocusInteraction(interaction)}
        onChange={(event) => {
          onFocusInteraction(interaction);
          onAnswer(interaction, event.currentTarget.value);
        }}
      />
      <ReadingV2InternalPasteChip interactionId={interaction.interactionId} disabled={disabled} />
      {hasValue && !disabled && onClear ? (
        <button
          type="button"
          className="reading-v2-runtime__inline-clear"
          aria-label={`Clear Question ${interaction.displayNumber}`}
          title={`Clear Question ${interaction.displayNumber}`}
          onClick={() => onClear(interaction)}
        >
          ×
        </button>
      ) : null}
    </span>
  );
}

export interface InlineAnswerTextProps extends InlineAnswerInputProps {
  readonly text: string;
  readonly nodeIdPrefix?: string;
}

export function InlineAnswerText({
  text,
  nodeIdPrefix,
  interaction,
  value,
  disabled,
  ariaSuffix,
  showNumber,
  onAnswer,
  onClear,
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
      onClear={onClear}
      onFocusInteraction={onFocusInteraction}
    />
  );

  const renderText = (segmentText: string, suffix: string) => (
    nodeIdPrefix ? (
      <HighlightableRuntimeText nodeId={`${nodeIdPrefix}-${suffix}`} text={segmentText} />
    ) : (
      <ReadingV2FormattedText text={segmentText} />
    )
  );

  if (!parts.before && !parts.after) {
    return input;
  }

  if (!/(\[blank\]|_{3,})/i.test(text)) {
    return (
      <>
        <span>{renderText(text, 'body')}</span>
        {input}
      </>
    );
  }

  return (
    <>
      {parts.before ? <span>{renderText(`${parts.before} `, 'before')}</span> : null}
      {input}
      {parts.after ? <span>{renderText(` ${parts.after}`, 'after')}</span> : null}
    </>
  );
}
