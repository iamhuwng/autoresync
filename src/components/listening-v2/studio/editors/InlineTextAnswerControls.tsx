import React, { useId, useMemo, useState } from 'react';
import type {
  ListeningV2Document,
  ListeningV2ScoringRule,
} from '../../../../types/listeningV2.types';
import {
  LISTENING_V2_WORD_LIMIT_SPECS,
  type ListeningV2WordLimitRule,
} from '../../../../types/listeningV2Taxonomy';
import {
  expandOptionalParentheticals,
  satisfiesListeningWordLimit,
} from '../../../../services/listening-v2/listeningV2TextNormalization';
import { pruneStaleExcludedAutoVariants } from '../../../../services/listening-v2/listeningV2AnswerVariants';
import {
  previewRaiseGroupWordLimitRepair,
  previewTrimWordLimitRepair,
} from '../../../../services/listening-v2/listeningV2WordLimitRepair';
import { AnswerKeyVariancePanel, splitSynonymInput } from '../primitives';

export interface InlineTextAnswerControlsProps {
  readonly doc: ListeningV2Document;
  readonly taskGroupId: string;
  readonly interactionId: string;
  readonly questionLabel: string;
  readonly scoringRule: ListeningV2ScoringRule;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly disabled?: boolean;
  readonly onChangeRule: (nextRule: ListeningV2ScoringRule, coalesceKey?: string) => void;
  readonly onTrimWordLimit: () => void;
  readonly onRaiseGroupLimit: () => void;
  readonly onFindInTranscript?: (query: string) => void;
}

export const InlineTextAnswerControls: React.FC<InlineTextAnswerControlsProps> = ({
  doc,
  taskGroupId,
  interactionId,
  questionLabel,
  scoringRule,
  wordLimitRule,
  disabled = false,
  onChangeRule,
  onTrimWordLimit,
  onRaiseGroupLimit,
  onFindInTranscript,
}) => {
  const primaryId = useId();
  const synId = useId();
  const [synDraft, setSynDraft] = useState('');

  const answers = scoringRule.acceptedAnswers ?? [];
  const primary = answers[0] ?? '';
  const synonyms = answers.slice(1);
  const firstSearchableAnswer = answers.find((a) => a.trim())?.trim() ?? '';

  const violations = useMemo(() => {
    if (!wordLimitRule) return [];
    return answers.filter((ans) => {
      if (!ans.trim()) return false;
      const { variants } = expandOptionalParentheticals(ans);
      return variants.some((v) => !satisfiesListeningWordLimit(v, wordLimitRule));
    });
  }, [answers, wordLimitRule]);

  const trimPreview = useMemo(
    () => (violations.length > 0 ? previewTrimWordLimitRepair(doc, taskGroupId, interactionId) : null),
    [doc, taskGroupId, interactionId, violations.length],
  );
  const raisePreview = useMemo(
    () => (violations.length > 0 ? previewRaiseGroupWordLimitRepair(doc, taskGroupId) : null),
    [doc, taskGroupId, violations.length],
  );

  const commitSynonyms = () => {
    if (disabled) return;
    const parsed = splitSynonymInput(synDraft);
    if (parsed.length === 0) return;
    const existingKeys = new Set(
      answers.map((a) => (scoringRule.caseSensitive ? a.trim() : a.trim().toLowerCase())),
    );
    const additions = parsed.filter((item) => {
      const key = scoringRule.caseSensitive ? item : item.toLowerCase();
      if (existingKeys.has(key)) return false;
      existingKeys.add(key);
      return true;
    });
    if (additions.length > 0) {
      const nextAnswers = primary.trim()
        ? [primary, ...synonyms, ...additions]
        : [...additions, ...synonyms];
      onChangeRule(
        pruneStaleExcludedAutoVariants({ ...scoringRule, acceptedAnswers: nextAnswers }),
      );
    }
    setSynDraft('');
  };

  const removeSynonym = (synIndex: number) => {
    if (disabled) return;
    const nextSynonyms = synonyms.filter((_, idx) => idx !== synIndex);
    onChangeRule(
      pruneStaleExcludedAutoVariants({ ...scoringRule, acceptedAnswers: [primary, ...nextSynonyms] }),
    );
  };

  const trimLabel = trimPreview?.nextAcceptedAnswers?.join(' / ') ?? '';

  return (
    <div className="lisv2-studio-inline-key">
      <div className="lisv2-studio-inline-key-grid">
        <div className="lisv2-prim-field">
          <label htmlFor={primaryId} className="lisv2-prim-label">
            Q{questionLabel} primary answer
          </label>
          <input
            id={primaryId}
            type="text"
            className="lisv2-studio-input"
            placeholder="e.g. (the) library"
            disabled={disabled}
            value={primary}
            onChange={(e) =>
              onChangeRule(
                { ...scoringRule, acceptedAnswers: [e.target.value, ...synonyms] },
                `int:${interactionId}:primary`,
              )
            }
            onBlur={() => {
              if (disabled) return;
              let candidate = scoringRule;
              if (!primary.trim() && synonyms.length > 0) {
                const normalized = synonyms.map((s) => s.trim()).filter(Boolean);
                if (normalized.length > 0) {
                  candidate = { ...scoringRule, acceptedAnswers: normalized };
                }
              }
              const pruned = pruneStaleExcludedAutoVariants(candidate);
              if (candidate !== scoringRule || pruned !== candidate) {
                onChangeRule(pruned);
              }
            }}
          />
        </div>

        <div className="lisv2-prim-field">
          <label htmlFor={synId} className="lisv2-prim-label">
            Synonyms (Enter to add, | for multiple)
          </label>
          <div className="lisv2-prim-inline-row">
            <input
              id={synId}
              type="text"
              className="lisv2-studio-input"
              placeholder="e.g. 10 September, 2024 | 10 Sept"
              disabled={disabled}
              value={synDraft}
              onChange={(e) => setSynDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  commitSynonyms();
                }
              }}
            />
            <button
              type="button"
              className="lisv2-studio-btn lisv2-studio-btn-compact"
              disabled={disabled || !synDraft.trim()}
              onClick={commitSynonyms}
            >
              Add
            </button>
          </div>
        </div>
      </div>

      {synonyms.length > 0 && (
        <div className="lisv2-prim-chip-list" aria-label={`Q${questionLabel} synonyms`}>
          {synonyms.map((syn, idx) => (
            <span key={`${syn}-${idx}`} className="lisv2-prim-chip">
              <span>{syn}</span>
              <button
                type="button"
                className="lisv2-prim-chip-remove"
                aria-label={`Remove synonym ${syn}`}
                disabled={disabled}
                onClick={() => removeSynonym(idx)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <AnswerKeyVariancePanel
        key={interactionId}
        interactionId={interactionId}
        scoringRule={scoringRule}
        wordLimitRule={wordLimitRule}
        disabled={disabled}
        onChange={(nextRule) => onChangeRule(nextRule)}
      />

      {onFindInTranscript && (
        <div className="lisv2-prim-toggles">
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            disabled={disabled || !firstSearchableAnswer}
            onClick={() => onFindInTranscript(firstSearchableAnswer)}
          >
            Find in transcript
          </button>
        </div>
      )}

      {wordLimitRule && violations.length > 0 && (
        <div role="status" className="lisv2-prim-warning-box">
          <div className="lisv2-prim-warning-text">
            Exceeds {LISTENING_V2_WORD_LIMIT_SPECS[wordLimitRule].instructionText}:{' '}
            {violations.join(', ')}
          </div>
          <div className="lisv2-prim-warning-actions">
            {trimPreview?.canApply && trimPreview.nextAcceptedAnswers && (
              <button
                type="button"
                className="lisv2-studio-btn lisv2-studio-btn-compact"
                disabled={disabled}
                onClick={onTrimWordLimit}
              >
                Trim to &ldquo;{trimLabel}&rdquo;
              </button>
            )}
            {raisePreview && (
              <button
                type="button"
                className="lisv2-studio-btn lisv2-studio-btn-compact"
                disabled={disabled}
                onClick={onRaiseGroupLimit}
              >
                Raise limit to {raisePreview.nextInstructionText}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
