import React from 'react';
import type { ListeningV2ScoringRule } from '../../../../types/listeningV2.types';
import {
  LISTENING_V2_WORD_LIMIT_SPECS,
  type ListeningV2WordLimitRule,
} from '../../../../types/listeningV2Taxonomy';
import {
  expandOptionalParentheticals,
  satisfiesListeningWordLimit,
} from '../../../../services/listening-v2/listeningV2TextNormalization';

export interface AnswerKeyEditorProps {
  readonly interactionId?: string;
  readonly questionLabel: string;
  readonly scoringRule: ListeningV2ScoringRule;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly onChange: (nextRule: ListeningV2ScoringRule) => void;
  readonly onRemoveBlank?: () => void;
}

export const AnswerKeyEditor: React.FC<AnswerKeyEditorProps> = ({
  interactionId,
  questionLabel,
  scoringRule,
  wordLimitRule,
  onChange,
  onRemoveBlank,
}) => {
  const answers = scoringRule.acceptedAnswers ?? [''];

  const updateAnswer = (index: number, value: string) => {
    const next = [...answers];
    next[index] = value;
    onChange({ ...scoringRule, acceptedAnswers: next });
  };

  const addVariant = () => {
    onChange({ ...scoringRule, acceptedAnswers: [...answers, ''] });
  };

  const removeVariant = (index: number) => {
    if (answers.length <= 1) return;
    onChange({
      ...scoringRule,
      acceptedAnswers: answers.filter((_, i) => i !== index),
    });
  };

  const wordLimitViolations = wordLimitRule
    ? answers.filter((a) => {
        if (a.trim().length === 0) return false;
        const { variants } = expandOptionalParentheticals(a);
        return variants.some((v) => !satisfiesListeningWordLimit(v, wordLimitRule));
      })
    : [];

  return (
    <div className="lisv2-studio-answer-box" data-interaction-id={interactionId} tabIndex={interactionId ? -1 : undefined}>
      <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
        <strong style={{ fontSize: '0.8125rem' }}>Q{questionLabel} Answer Key</strong>
        <div className="lisv2-studio-row">
          <button type="button" className="lisv2-studio-btn" onClick={addVariant}>
            + Add variant
          </button>
          {onRemoveBlank && (
            <button
              type="button"
              className="lisv2-studio-btn lisv2-studio-btn-danger"
              aria-label={`Remove blank Q${questionLabel}`}
              onClick={onRemoveBlank}
            >
              Remove blank
            </button>
          )}
        </div>
      </div>

      {answers.map((ans, idx) => (
        <div key={idx} className="lisv2-studio-row">
          <input
            type="text"
            className="lisv2-studio-input"
            style={{ flex: 1 }}
            aria-label={`Question ${questionLabel} accepted answer ${idx + 1}`}
            placeholder={idx === 0 ? 'Primary answer (e.g. (the) library)' : 'Accepted variant'}
            value={ans}
            onChange={(e) => updateAnswer(idx, e.target.value)}
          />
          {answers.length > 1 && (
            <button
              type="button"
              className="lisv2-studio-btn lisv2-studio-btn-danger"
              aria-label={`Remove variant ${idx + 1} for Question ${questionLabel}`}
              onClick={() => removeVariant(idx)}
            >
              Remove
            </button>
          )}
        </div>
      ))}

      <div className="lisv2-studio-row" style={{ fontSize: '0.75rem', color: 'var(--studio-muted)' }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
          <input
            type="checkbox"
            checked={scoringRule.caseSensitive === true}
            onChange={(e) => onChange({ ...scoringRule, caseSensitive: e.target.checked })}
          />
          Case sensitive
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
          <input
            type="checkbox"
            checked={scoringRule.allowThousandsNormalization !== false}
            onChange={(e) => onChange({ ...scoringRule, allowThousandsNormalization: e.target.checked })}
          />
          Accept 1,500 / 1500
        </label>
      </div>

      {wordLimitRule && wordLimitViolations.length > 0 && (
        <div
          role="status"
          style={{ fontSize: '0.75rem', color: 'var(--studio-warn)', fontWeight: 600 }}
        >
          Exceeds word limit ({LISTENING_V2_WORD_LIMIT_SPECS[wordLimitRule].instructionText}):{' '}
          {wordLimitViolations.join(', ')}
        </div>
      )}
    </div>
  );
};
