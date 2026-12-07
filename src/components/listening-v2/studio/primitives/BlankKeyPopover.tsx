import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import { AnchoredPopover, isBlankPopoverTriggerTarget } from './AnchoredPopover';
import { AnswerKeyVariancePanel } from './AnswerKeyVariancePanel';
import './primitives.css';

/**
 * Splits a synonym input string on `|` only, preserving commas verbatim so
 * answers like `"10 September, 2024"`, `"Smith, J."`, and `"1,500"` stay intact.
 */
export function splitSynonymInput(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  return trimmed
    .split('|')
    .map((part) => part.trim())
    .filter(Boolean);
}

export interface BlankKeyPopoverProps {
  readonly open: boolean;
  readonly questionLabel: string;
  readonly interactionId: string;
  readonly scoringRule: ListeningV2ScoringRule;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly doc?: ListeningV2Document;
  readonly taskGroupId?: string;
  readonly onChange: (nextRule: ListeningV2ScoringRule) => void;
  readonly onTrimWordLimit?: (nextAcceptedAnswers: readonly string[]) => void;
  readonly onRaiseGroupLimit?: (
    nextRule: ListeningV2WordLimitRule,
    nextInstructions?: string,
  ) => void;
  readonly onFindInTranscript?: (query: string) => void;
  readonly onRemoveBlank?: (interactionId: string) => void;
  readonly onClose: () => void;
  readonly anchorEl?: HTMLElement | null;
  readonly restoreFocusTo?: HTMLElement | null;
}

export const BlankKeyPopover: React.FC<BlankKeyPopoverProps> = ({
  open,
  questionLabel,
  interactionId,
  scoringRule,
  wordLimitRule,
  doc,
  taskGroupId,
  onChange,
  onTrimWordLimit,
  onRaiseGroupLimit,
  onFindInTranscript,
  onRemoveBlank,
  onClose,
  anchorEl,
  restoreFocusTo,
}) => {
  const [synonymDraft, setSynonymDraft] = useState('');

  const answers = useMemo(
    () => scoringRule.acceptedAnswers ?? [],
    [scoringRule.acceptedAnswers],
  );
  const primaryAnswer = answers[0] ?? '';
  const synonyms = answers.slice(1);

  const normalizeAnswersOnBlur = useCallback(() => {
    const nonEmpty = answers.map((a) => a.trim()).filter(Boolean);
    const normalized = nonEmpty.length > 0 ? nonEmpty : [''];
    const answersChanged =
      normalized.length !== answers.length ||
      normalized.some((val, idx) => val !== answers[idx]);
    const candidateRule = answersChanged
      ? { ...scoringRule, acceptedAnswers: normalized }
      : scoringRule;
    const prunedRule = pruneStaleExcludedAutoVariants(candidateRule);
    if (answersChanged || prunedRule !== candidateRule) {
      onChange(prunedRule);
    }
  }, [answers, onChange, scoringRule]);

  const handleClose = useCallback(() => {
    normalizeAnswersOnBlur();
    onClose();
  }, [normalizeAnswersOnBlur, onClose]);

  useEffect(() => {
    setSynonymDraft('');
  }, [interactionId, open]);

  const allowedInteractionIds = useMemo(() => {
    if (!doc || !taskGroupId) return undefined;
    const grp = doc.taskGroups[taskGroupId];
    return grp ? new Set(grp.interactionIds) : undefined;
  }, [doc, taskGroupId]);

  const shouldIgnoreOutsideClick = useCallback(
    (target: EventTarget) => isBlankPopoverTriggerTarget(target, allowedInteractionIds),
    [allowedInteractionIds],
  );

  const wordLimitViolations = useMemo(() => {
    if (!wordLimitRule) return [];
    return answers.filter((ans) => {
      if (!ans.trim()) return false;
      const { variants } = expandOptionalParentheticals(ans);
      return variants.some((v) => !satisfiesListeningWordLimit(v, wordLimitRule));
    });
  }, [answers, wordLimitRule]);

  const trimPreview = useMemo(() => {
    if (!doc || !taskGroupId || wordLimitViolations.length === 0) return null;
    return previewTrimWordLimitRepair(doc, taskGroupId, interactionId);
  }, [doc, taskGroupId, interactionId, wordLimitViolations.length]);

  const raisePreview = useMemo(() => {
    if (!doc || !taskGroupId || wordLimitViolations.length === 0) return null;
    return previewRaiseGroupWordLimitRepair(doc, taskGroupId);
  }, [doc, taskGroupId, wordLimitViolations.length]);

  const updatePrimary = (value: string) => {
    onChange({
      ...scoringRule,
      acceptedAnswers: [value, ...synonyms],
    });
  };

  const commitSynonyms = () => {
    const parsed = splitSynonymInput(synonymDraft);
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
      const nextAnswers = primaryAnswer.trim()
        ? [primaryAnswer, ...synonyms, ...additions]
        : [...additions, ...synonyms];
      onChange(
        pruneStaleExcludedAutoVariants({ ...scoringRule, acceptedAnswers: nextAnswers }),
      );
    }
    setSynonymDraft('');
  };

  const removeSynonym = (synonymIndex: number) => {
    const nextSynonyms = synonyms.filter((_, idx) => idx !== synonymIndex);
    onChange(
      pruneStaleExcludedAutoVariants({ ...scoringRule, acceptedAnswers: [primaryAnswer, ...nextSynonyms] }),
    );
  };

  const trimPreviewLabel = trimPreview?.nextAcceptedAnswers?.join(' / ') ?? '';
  const synonymHelpId = `blank-synonym-help-${interactionId}`;

  return (
    <AnchoredPopover
      open={open}
      anchorEl={anchorEl}
      restoreFocusTo={restoreFocusTo}
      ariaLabel={`Q${questionLabel} answer key`}
      className="lisv2-prim-popover lisv2-blank-popover"
      onClose={handleClose}
      shouldIgnoreOutsideClick={shouldIgnoreOutsideClick}
      header={
        <header className="lisv2-prim-popover-header">
          <h2 className="lisv2-prim-popover-title">
            <span className="lisv2-prim-popover-question">Q{questionLabel}</span>
            <span>Answer key</span>
          </h2>
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            aria-label="Close answer key popover"
            onClick={handleClose}
          >
            Close
          </button>
        </header>
      }
      footer={
        onFindInTranscript || onRemoveBlank ? (
          <footer className="lisv2-prim-popover-footer">
            {onFindInTranscript && (
              <button
                type="button"
                className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-prim-popover-find"
                disabled={!primaryAnswer.trim()}
                onClick={() => onFindInTranscript(primaryAnswer.trim())}
              >
                Find in transcript
              </button>
            )}
            {onRemoveBlank && (
              <button
                type="button"
                className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-danger"
                onClick={() => onRemoveBlank(interactionId)}
              >
                Remove blank
              </button>
            )}
          </footer>
        ) : null
      }
    >
      <div className="lisv2-prim-field">
        <label htmlFor={`blank-primary-${interactionId}`} className="lisv2-prim-label">
          Primary accepted answer
        </label>
        <input
          id={`blank-primary-${interactionId}`}
          type="text"
          className="lisv2-prim-input"
          placeholder="e.g. (the) library"
          value={primaryAnswer}
          onChange={(e) => updatePrimary(e.target.value)}
          onBlur={normalizeAnswersOnBlur}
        />
        <p className="lisv2-prim-hint">
          Put optional words in parentheses, e.g. <code>(the) library</code>.
        </p>
      </div>

      {wordLimitRule && wordLimitViolations.length > 0 && (
        <div role="status" className="lisv2-prim-warning-box">
          <div className="lisv2-prim-warning-text">
            <strong>Word limit exceeded</strong>
            <span>{LISTENING_V2_WORD_LIMIT_SPECS[wordLimitRule].instructionText}</span>
            <span>{wordLimitViolations.join(' / ')}</span>
          </div>
          <div className="lisv2-prim-warning-actions">
            {trimPreview?.canApply && trimPreview.nextAcceptedAnswers && (
              <button
                type="button"
                className="lisv2-studio-btn lisv2-studio-btn-compact"
                onClick={() => {
                  if (onTrimWordLimit) {
                    onTrimWordLimit(trimPreview.nextAcceptedAnswers!);
                  } else {
                    onChange({
                      ...scoringRule,
                      acceptedAnswers: trimPreview.nextAcceptedAnswers!,
                    });
                  }
                }}
              >
                Trim to &ldquo;{trimPreviewLabel}&rdquo;
              </button>
            )}
            {raisePreview && onRaiseGroupLimit && (
              <button
                type="button"
                className="lisv2-studio-btn lisv2-studio-btn-compact"
                onClick={() =>
                  onRaiseGroupLimit(raisePreview.nextRule, raisePreview.nextInstructions)
                }
              >
                Raise limit to {raisePreview.nextInstructionText}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="lisv2-prim-field">
        <label htmlFor={`blank-synonym-${interactionId}`} className="lisv2-prim-label">
          Accepted synonyms
        </label>
        <div className="lisv2-prim-inline-row">
          <input
            id={`blank-synonym-${interactionId}`}
            type="text"
            className="lisv2-prim-input"
            placeholder="e.g. 10 Sept | September 10"
            aria-describedby={synonymHelpId}
            value={synonymDraft}
            onChange={(e) => setSynonymDraft(e.target.value)}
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
            onClick={commitSynonyms}
          >
            Add
          </button>
        </div>
        {synonyms.length > 0 && (
          <div className="lisv2-prim-chip-list" aria-label="Accepted synonyms">
            {synonyms.map((syn, idx) => (
              <span key={`${syn}-${idx}`} className="lisv2-prim-chip">
                <span>{syn}</span>
                <button
                  type="button"
                  className="lisv2-prim-chip-remove"
                  aria-label={`Remove synonym ${syn}`}
                  onClick={() => removeSynonym(idx)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        <p id={synonymHelpId} className="lisv2-prim-hint">
          Separate synonyms with <code>|</code>. Press Enter or Add.
        </p>
      </div>

      <AnswerKeyVariancePanel
        key={interactionId}
        interactionId={interactionId}
        scoringRule={scoringRule}
        wordLimitRule={wordLimitRule}
        onChange={onChange}
      />
    </AnchoredPopover>
  );
};
