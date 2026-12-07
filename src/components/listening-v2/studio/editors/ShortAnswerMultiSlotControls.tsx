import React, { useEffect, useState } from 'react';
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
import {
  previewRaiseGroupWordLimitRepair,
  previewTrimWordLimitRepair,
} from '../../../../services/listening-v2/listeningV2WordLimitRepair';
import { pruneStaleExcludedAutoVariants } from '../../../../services/listening-v2/listeningV2AnswerVariants';
import { AnswerKeyVariancePanel } from '../primitives';

export interface ShortAnswerMultiSlotControlsProps {
  readonly doc: ListeningV2Document;
  readonly taskGroupId: string;
  readonly interactionId: string;
  readonly questionLabel: string;
  readonly slotCount: 2 | 3;
  readonly scoringRule: ListeningV2ScoringRule;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly disabled: boolean;
  readonly onUpdatePool: (slotIdx: number, parsed: readonly string[]) => void;
  readonly onChangeRule?: (nextRule: ListeningV2ScoringRule) => void;
  readonly onToggleFlag: (flag: 'caseSensitive' | 'allowThousandsNormalization', checked: boolean) => void;
  readonly onTrimWordLimit: () => void;
  readonly onRaiseGroupLimit: () => void;
  readonly onFindInTranscript?: (query: string) => void;
}

/**
 * Splits multi-slot synonym pools on `/`, `|`, and `;` only (never commas),
 * keeping dates like `"10 September, 2024"` and numbers like `"1,500"` intact
 * regardless of grading strictness flags.
 */
function parseMultiSlotSynonyms(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  return trimmed
    .split(/[|/;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export const ShortAnswerMultiSlotControls: React.FC<ShortAnswerMultiSlotControlsProps> = ({
  doc,
  taskGroupId,
  interactionId,
  questionLabel,
  slotCount,
  scoringRule,
  wordLimitRule,
  disabled,
  onUpdatePool,
  onChangeRule,
  onToggleFlag,
  onTrimWordLimit,
  onRaiseGroupLimit,
  onFindInTranscript,
}) => {
  const groups = scoringRule.acceptedAnswerGroups ?? [];
  const [focusedSlot, setFocusedSlot] = useState<number | null>(null);
  const [draftBySlot, setDraftBySlot] = useState<Record<number, string>>({});

  useEffect(() => {
    if (disabled) {
      setFocusedSlot(null);
      setDraftBySlot({});
    }
  }, [disabled]);

  useEffect(() => {
    setDraftBySlot((prev) => {
      if (focusedSlot === null) {
        return Object.keys(prev).length > 0 ? {} : prev;
      }
      const activeDraft = prev[focusedSlot];
      if (activeDraft === undefined) return prev;
      const canonical = (groups[focusedSlot] ?? []).join(' / ');
      const parsedDraft = parseMultiSlotSynonyms(activeDraft).join(' / ');
      // If an external change (Undo, Trim repair, AI import) diverged from the active draft, resync.
      if (parsedDraft !== canonical) {
        return { ...prev, [focusedSlot]: canonical };
      }
      return prev;
    });
  }, [groups, focusedSlot]);

  const violations = wordLimitRule
    ? groups.flat().filter((ans) => {
        if (!ans.trim()) return false;
        const { variants } = expandOptionalParentheticals(ans);
        return variants.some((v) => !satisfiesListeningWordLimit(v, wordLimitRule));
      })
    : [];

  const trimPreview =
    violations.length > 0 ? previewTrimWordLimitRepair(doc, taskGroupId, interactionId) : null;
  const raisePreview =
    violations.length > 0 ? previewRaiseGroupWordLimitRepair(doc, taskGroupId) : null;
  const firstAnswer = groups.flat().find((a) => a.trim()) ?? '';

  return (
    <div className="lisv2-studio-inline-key">
      <strong className="lisv2-prim-panel-title">
        Distinct Item Answer Pools (order-independent, 1-to-1)
      </strong>
      {Array.from({ length: slotCount }, (_, slotIdx) => {
        const pool = groups[slotIdx] ?? [];
        const canonicalValue = pool.join(' / ');
        const displayValue =
          focusedSlot === slotIdx && draftBySlot[slotIdx] !== undefined
            ? draftBySlot[slotIdx]!
            : canonicalValue;
        return (
          <div key={slotIdx} className="lisv2-prim-field">
            <label className="lisv2-prim-label">
              Item {slotIdx + 1} accepted synonyms (separate with / or |)
            </label>
            <input
              type="text"
              className="lisv2-studio-input"
              aria-label={`Question ${questionLabel} Item ${slotIdx + 1} synonyms`}
              placeholder="e.g. photo ID / passport (1,500 preserved)"
              disabled={disabled}
              value={displayValue}
              onFocus={() => {
                setFocusedSlot(slotIdx);
                setDraftBySlot((prev) => ({ ...prev, [slotIdx]: canonicalValue }));
              }}
              onBlur={() => {
                setFocusedSlot((prev) => (prev === slotIdx ? null : prev));
                setDraftBySlot((prev) => {
                  const next = { ...prev };
                  delete next[slotIdx];
                  return next;
                });
                if (onChangeRule) {
                  const pruned = pruneStaleExcludedAutoVariants(scoringRule);
                  if (pruned !== scoringRule) onChangeRule(pruned);
                }
              }}
              onChange={(e) => {
                const raw = e.target.value;
                if (focusedSlot === slotIdx) {
                  setDraftBySlot((prev) => ({ ...prev, [slotIdx]: raw }));
                }
                onUpdatePool(slotIdx, parseMultiSlotSynonyms(raw));
              }}
            />
          </div>
        );
      })}

      <AnswerKeyVariancePanel
        key={interactionId}
        interactionId={interactionId}
        scoringRule={scoringRule}
        wordLimitRule={wordLimitRule}
        disabled={disabled}
        onChange={(nextRule) => {
          if (onChangeRule) {
            onChangeRule(nextRule);
            return;
          }
          if (nextRule.caseSensitive !== scoringRule.caseSensitive) {
            onToggleFlag('caseSensitive', nextRule.caseSensitive === true);
          }
          if (nextRule.allowThousandsNormalization !== scoringRule.allowThousandsNormalization) {
            onToggleFlag('allowThousandsNormalization', nextRule.allowThousandsNormalization !== false);
          }
        }}
      />

      {onFindInTranscript && (
        <div className="lisv2-prim-toggles">
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            disabled={disabled || !firstAnswer}
            onClick={() => onFindInTranscript(firstAnswer)}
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
            {trimPreview?.canApply && (
              <button
                type="button"
                className="lisv2-studio-btn lisv2-studio-btn-compact"
                disabled={disabled}
                onClick={onTrimWordLimit}
              >
                Trim to fit word limit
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
