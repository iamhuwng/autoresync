import { useEffect, useRef, useState } from 'react';
import { formatAcceptedAnswers, parseAcceptedAnswers } from './readingV2EditorHelpers';

export interface AcceptedAnswersInputProps {
  readonly ariaLabel: string;
  readonly answers: readonly string[];
  readonly answerState: 'complete' | 'missing';
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly onChangeAnswers: (nextAnswers: readonly string[]) => void;
}

/**
 * Controlled pipe-delimited accepted-answers field that preserves in-progress spaces and
 * separators while typing, then normalizes formatting on blur.
 */
export function AcceptedAnswersInput({
  ariaLabel,
  answers,
  answerState,
  placeholder = 'Use | for alternatives',
  disabled = false,
  onChangeAnswers,
}: AcceptedAnswersInputProps) {
  const formatted = formatAcceptedAnswers(answers);
  const [draftValue, setDraftValue] = useState(formatted);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraftValue(formatted);
    }
  }, [formatted]);

  return (
    <input
      aria-label={ariaLabel}
      data-answer-state={answerState}
      placeholder={placeholder}
      disabled={disabled}
      value={draftValue}
      onFocus={() => { focusedRef.current = true; }}
      onChange={(e) => {
        const raw = e.currentTarget.value;
        setDraftValue(raw);
        onChangeAnswers(parseAcceptedAnswers(raw));
      }}
      onBlur={() => {
        focusedRef.current = false;
        setDraftValue(formatAcceptedAnswers(parseAcceptedAnswers(draftValue)));
      }}
    />
  );
}
