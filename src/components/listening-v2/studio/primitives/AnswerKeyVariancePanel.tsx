import React, { useId, useMemo, useState } from 'react';
import type { ListeningV2ScoringRule } from '../../../../types/listeningV2.types';
import type { ListeningV2WordLimitRule } from '../../../../types/listeningV2Taxonomy';
import {
  expandListeningScoringRuleVariants,
  LISTENING_V2_VARIANT_CATEGORY_LABELS,
} from '../../../../services/listening-v2/listeningV2AnswerVariants';
import { explainListeningAnswerMatch } from '../../../../services/listening-v2/listeningV2Grading.service';
import { normalizeListeningAnswerText } from '../../../../services/listening-v2/listeningV2TextNormalization';

const MAX_VISIBLE_AUTO_CHIPS = 6;

export interface AnswerKeyVariancePanelProps {
  readonly interactionId: string;
  readonly scoringRule: ListeningV2ScoringRule;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly disabled?: boolean;
  readonly onChange: (nextRule: ListeningV2ScoringRule) => void;
}

export const AnswerKeyVariancePanel: React.FC<AnswerKeyVariancePanelProps> = ({
  interactionId,
  scoringRule,
  wordLimitRule,
  disabled = false,
  onChange,
}) => {
  const testInputId = useId();
  const [testDraft, setTestDraft] = useState('');
  const [showAllAuto, setShowAllAuto] = useState(false);

  const allowThousands = scoringRule.allowThousandsNormalization !== false;
  const caseSensitive = scoringRule.caseSensitive === true;

  const expanded = useMemo(
    () => expandListeningScoringRuleVariants(scoringRule, wordLimitRule),
    [scoringRule, wordLimitRule],
  );

  const activeAutoVariants = useMemo(
    () => expanded.autoVariants.filter((v) => !v.excluded),
    [expanded.autoVariants],
  );
  const excludedCount = expanded.autoVariants.length - activeAutoVariants.length;

  const extraExplicitForms = useMemo(() => {
    const authored =
      scoringRule.acceptedAnswerGroups && scoringRule.acceptedAnswerGroups.length > 0
        ? scoringRule.acceptedAnswerGroups.flat()
        : (scoringRule.acceptedAnswers ?? []);
    const rawSet = new Set(authored.map((a) => a.trim().toLowerCase()).filter(Boolean));
    return expanded.explicitVariants.filter((v) => !rawSet.has(v.trim().toLowerCase()));
  }, [expanded.explicitVariants, scoringRule.acceptedAnswerGroups, scoringRule.acceptedAnswers]);

  const testResult = useMemo(() => {
    if (!testDraft.trim()) return null;
    return explainListeningAnswerMatch(testDraft, scoringRule, wordLimitRule);
  }, [testDraft, scoringRule, wordLimitRule]);

  const excludeAutoVariant = (variantText: string) => {
    if (disabled) return;
    const normOpts = { caseSensitive, allowThousandsNormalization: allowThousands };
    const targetKey = normalizeListeningAnswerText(variantText, normOpts);
    const existing = scoringRule.excludedAutoVariants ?? [];
    if (existing.some((e) => normalizeListeningAnswerText(e, normOpts) === targetKey)) return;
    onChange({
      ...scoringRule,
      excludedAutoVariants: [...existing, variantText],
    });
  };

  const restoreExcludedVariants = () => {
    if (disabled) return;
    const nextRule: ListeningV2ScoringRule = {
      acceptedAnswers: scoringRule.acceptedAnswers,
      ...(scoringRule.acceptedAnswerGroups !== undefined
        ? { acceptedAnswerGroups: scoringRule.acceptedAnswerGroups }
        : {}),
      ...(scoringRule.caseSensitive !== undefined ? { caseSensitive: scoringRule.caseSensitive } : {}),
      ...(scoringRule.allowThousandsNormalization !== undefined
        ? { allowThousandsNormalization: scoringRule.allowThousandsNormalization }
        : {}),
    };
    onChange(nextRule);
  };

  const visibleAuto = showAllAuto
    ? activeAutoVariants
    : activeAutoVariants.slice(0, MAX_VISIBLE_AUTO_CHIPS);
  const hiddenAutoCount = Math.max(0, activeAutoVariants.length - visibleAuto.length);

  const strictnessBadges: string[] = [];
  if (caseSensitive) strictnessBadges.push('Case sensitive');
  if (!allowThousands) strictnessBadges.push('Exact commas');

  const hasAlsoAccepted =
    extraExplicitForms.length > 0 || activeAutoVariants.length > 0 || excludedCount > 0;

  return (
    <div className="lisv2-prim-variance-section">
      {hasAlsoAccepted && (
        <div className="lisv2-prim-also-accepted" aria-label="Also accepted variants">
          <div className="lisv2-prim-also-header">
            <span className="lisv2-prim-label">Also accepted</span>
            {expanded.detectedCategories.length > 0 && (
              <span className="lisv2-prim-detected-badge">
                Detected:{' '}
                {expanded.detectedCategories
                  .map((cat) => LISTENING_V2_VARIANT_CATEGORY_LABELS[cat])
                  .join(' · ')}
              </span>
            )}
          </div>
          <div className="lisv2-prim-chip-list">
            {extraExplicitForms.map((form, idx) => (
              <span key={`opt-${form}-${idx}`} className="lisv2-prim-chip is-auto">
                <span>{form}</span>
              </span>
            ))}
            {visibleAuto.map((variant) => (
              <span
                key={`auto-${variant.category}-${variant.text}`}
                className="lisv2-prim-chip is-auto"
                title={`Auto-accepted (${LISTENING_V2_VARIANT_CATEGORY_LABELS[variant.category]})`}
              >
                <span>{variant.text}</span>
                {!disabled && (
                  <button
                    type="button"
                    className="lisv2-prim-chip-remove"
                    aria-label={`Exclude auto variant ${variant.text}`}
                    title="Do not auto-accept this variant"
                    onClick={() => excludeAutoVariant(variant.text)}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
            {hiddenAutoCount > 0 && (
              <button
                type="button"
                className="lisv2-prim-link-btn"
                onClick={() => setShowAllAuto(true)}
              >
                +{hiddenAutoCount} more
              </button>
            )}
            {showAllAuto && activeAutoVariants.length > MAX_VISIBLE_AUTO_CHIPS && (
              <button
                type="button"
                className="lisv2-prim-link-btn"
                onClick={() => setShowAllAuto(false)}
              >
                Show fewer
              </button>
            )}
            {excludedCount > 0 && !disabled && (
              <button
                type="button"
                className="lisv2-prim-link-btn"
                onClick={restoreExcludedVariants}
              >
                Restore {excludedCount} excluded
              </button>
            )}
          </div>
        </div>
      )}

      <div className="lisv2-prim-field">
        <label htmlFor={`${testInputId}-${interactionId}`} className="lisv2-prim-label">
          Test an answer
        </label>
        <div className="lisv2-prim-inline-row">
          <input
            id={`${testInputId}-${interactionId}`}
            type="text"
            className="lisv2-prim-input"
            placeholder="e.g. 10th September"
            value={testDraft}
            onChange={(e) => setTestDraft(e.target.value)}
          />
        </div>
        {testResult && (
          <div
            role="status"
            aria-live="polite"
            className={`lisv2-prim-test-result ${testResult.matched ? 'is-pass' : 'is-fail'}`}
          >
            <span aria-hidden="true">{testResult.matched ? '✓' : '✗'}</span>
            <span>{testResult.reasonLabel}</span>
          </div>
        )}
      </div>

      <details className="lisv2-prim-strictness">
        <summary className="lisv2-prim-strictness-summary">
          <span>Strictness</span>
          {strictnessBadges.length > 0 && (
            <span className="lisv2-prim-strictness-badge">{strictnessBadges.join(' · ')}</span>
          )}
        </summary>
        <div className="lisv2-prim-toggles lisv2-prim-strictness-body">
          <label className="lisv2-prim-checkbox">
            <input
              type="checkbox"
              checked={caseSensitive}
              disabled={disabled}
              onChange={(e) => onChange({ ...scoringRule, caseSensitive: e.target.checked })}
            />
            <span>Case sensitive (Aa)</span>
          </label>
          <label className="lisv2-prim-checkbox">
            <input
              type="checkbox"
              checked={allowThousands}
              disabled={disabled}
              onChange={(e) =>
                onChange({ ...scoringRule, allowThousandsNormalization: e.target.checked })
              }
            />
            <span>Allow thousands normalization (1,500)</span>
          </label>
        </div>
      </details>
    </div>
  );
};
