import { useId, useMemo, useState } from 'react';
import { explainReadingV2AnswerMatch } from '../../../../services/reading-v2/readingV2AnswerScoring';
import {
  expandReadingScoringRuleVariants,
  READING_V2_VARIANT_CATEGORY_LABELS,
} from '../../../../services/reading-v2/readingV2AnswerVariants';
import {
  normalizeReadingAnswerText,
  type ReadingV2WordLimitContext,
} from '../../../../services/reading-v2/readingV2TextNormalization';
import type { ReadingV2ScoringRule } from '../../../../types/readingV2.types';
import './readingV2AnswerKeyEditor.css';

const MAX_VISIBLE_AUTO_CHIPS = 6;

export interface ReadingV2AnswerKeyVariancePanelProps {
  readonly interactionId: string;
  readonly scoringRule: ReadingV2ScoringRule;
  readonly wordLimitContext?: ReadingV2WordLimitContext;
  readonly disabled?: boolean;
  readonly onChange: (nextRule: ReadingV2ScoringRule) => void;
}

export function ReadingV2AnswerKeyVariancePanel({
  interactionId,
  scoringRule,
  wordLimitContext,
  disabled = false,
  onChange,
}: ReadingV2AnswerKeyVariancePanelProps) {
  const testInputId = useId();
  const [testDraft, setTestDraft] = useState('');
  const [showAllAuto, setShowAllAuto] = useState(false);

  const caseSensitive = scoringRule.caseSensitive === true;
  const punctuationSensitive = scoringRule.punctuationSensitive === true;
  const allowThousands = scoringRule.allowThousandsNormalization !== false;

  const expanded = useMemo(
    () => expandReadingScoringRuleVariants(scoringRule, wordLimitContext),
    [scoringRule, wordLimitContext],
  );

  const activeAutoVariants = useMemo(
    () => expanded.autoVariants.filter((variant) => !variant.excluded),
    [expanded.autoVariants],
  );
  const excludedCount = expanded.autoVariants.length - activeAutoVariants.length;

  const extraExplicitForms = useMemo(() => {
    const rawSet = new Set(
      (scoringRule.acceptableAnswers ?? []).map((ans) => ans.trim().toLowerCase()).filter(Boolean),
    );
    return expanded.explicitVariants.filter((variant) => !rawSet.has(variant.trim().toLowerCase()));
  }, [expanded.explicitVariants, scoringRule.acceptableAnswers]);

  const testResult = useMemo(() => {
    if (!testDraft.trim()) return null;
    return explainReadingV2AnswerMatch(testDraft, scoringRule, wordLimitContext);
  }, [testDraft, scoringRule, wordLimitContext]);

  const excludeAutoVariant = (variantText: string) => {
    if (disabled) return;
    const normOpts = {
      caseSensitive,
      punctuationSensitive: scoringRule.punctuationSensitive === true,
      allowThousandsNormalization: allowThousands,
    };
    const targetKey = normalizeReadingAnswerText(variantText, normOpts);
    const existing = scoringRule.excludedAutoVariants ?? [];
    if (existing.some((entry) => normalizeReadingAnswerText(entry, normOpts) === targetKey)) {
      return;
    }
    onChange({
      ...scoringRule,
      excludedAutoVariants: [...existing, variantText],
    });
  };

  const restoreExcludedVariants = () => {
    if (disabled) return;
    const normOpts = {
      caseSensitive,
      punctuationSensitive: scoringRule.punctuationSensitive === true,
      allowThousandsNormalization: allowThousands,
    };
    const visibleExcludedKeys = new Set(
      expanded.autoVariants
        .filter((variant) => variant.excluded)
        .map((variant) => normalizeReadingAnswerText(variant.text, normOpts)),
    );
    const remaining = (scoringRule.excludedAutoVariants ?? []).filter(
      (entry) => !visibleExcludedKeys.has(normalizeReadingAnswerText(entry, normOpts)),
    );
    const { excludedAutoVariants: _dropped, ...rest } = scoringRule;
    onChange(remaining.length > 0 ? { ...rest, excludedAutoVariants: remaining } : rest);
  };

  const visibleAuto = showAllAuto
    ? activeAutoVariants
    : activeAutoVariants.slice(0, MAX_VISIBLE_AUTO_CHIPS);
  const hiddenAutoCount = Math.max(0, activeAutoVariants.length - visibleAuto.length);

  const strictnessBadges: string[] = [];
  if (caseSensitive) strictnessBadges.push('Case sensitive');
  if (punctuationSensitive) strictnessBadges.push('Exact punctuation');
  if (!allowThousands) strictnessBadges.push('Exact commas');

  const hasAlsoAccepted =
    extraExplicitForms.length > 0 || activeAutoVariants.length > 0 || excludedCount > 0;

  return (
    <div className="rv2-ak-variance" data-testid={`rv2-variance-panel-${interactionId}`}>
      {hasAlsoAccepted ? (
        <div aria-label="Also accepted variants">
          <div className="rv2-ak-also-header">
            <span className="rv2-ak-sub-label">Also accepted</span>
            {expanded.detectedCategories.length > 0 ? (
              <span className="rv2-ak-detected-badge">
                Detected:{' '}
                {expanded.detectedCategories
                  .map((cat) => READING_V2_VARIANT_CATEGORY_LABELS[cat])
                  .join(' · ')}
              </span>
            ) : null}
          </div>
          <div className="rv2-ak-chip-list">
            {extraExplicitForms.map((form, idx) => (
              <span key={`opt-${form}-${idx}`} className="rv2-ak-chip is-auto">
                <span>{form}</span>
              </span>
            ))}
            {visibleAuto.map((variant) => (
              <span
                key={`auto-${variant.category}-${variant.text}`}
                className="rv2-ak-chip is-auto"
                title={`Auto-accepted (${READING_V2_VARIANT_CATEGORY_LABELS[variant.category]})`}
              >
                <span>{variant.text}</span>
                {!disabled ? (
                  <button
                    type="button"
                    className="rv2-ak-chip-remove"
                    aria-label={`Exclude auto variant ${variant.text}`}
                    title="Do not auto-accept this variant"
                    onClick={() => excludeAutoVariant(variant.text)}
                  >
                    ×
                  </button>
                ) : null}
              </span>
            ))}
            {hiddenAutoCount > 0 ? (
              <button
                type="button"
                className="rv2-ak-link-btn"
                onClick={() => setShowAllAuto(true)}
              >
                +{hiddenAutoCount} more
              </button>
            ) : null}
            {showAllAuto && activeAutoVariants.length > MAX_VISIBLE_AUTO_CHIPS ? (
              <button
                type="button"
                className="rv2-ak-link-btn"
                onClick={() => setShowAllAuto(false)}
              >
                Show fewer
              </button>
            ) : null}
            {excludedCount > 0 && !disabled ? (
              <button
                type="button"
                className="rv2-ak-link-btn"
                onClick={restoreExcludedVariants}
              >
                Restore {excludedCount} excluded
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="rv2-ak-test-box">
        <label htmlFor={`${testInputId}-${interactionId}`} className="rv2-ak-sub-label">
          Test an answer
        </label>
        <div className="rv2-ak-test-row">
          <input
            id={`${testInputId}-${interactionId}`}
            type="text"
            placeholder="Try a student answer..."
            value={testDraft}
            onChange={(event) => setTestDraft(event.currentTarget.value)}
          />
          {testResult ? (
            <div
              role="status"
              aria-live="polite"
              className={`rv2-ak-test-result ${testResult.matched ? 'is-pass' : 'is-fail'}`}
            >
              <span aria-hidden="true">{testResult.matched ? '✓' : '✗'}</span>
              <span>{testResult.reasonLabel}</span>
            </div>
          ) : null}
        </div>
      </div>

      <details className="rv2-ak-strictness">
        <summary className="rv2-ak-strictness-summary">
          <span>Strictness</span>
          {strictnessBadges.length > 0 ? (
            <span className="rv2-ak-strictness-badge">{strictnessBadges.join(' · ')}</span>
          ) : null}
        </summary>
        <div className="rv2-ak-strictness-body">
          <label className="rv2-ak-checkbox">
            <input
              type="checkbox"
              checked={caseSensitive}
              disabled={disabled}
              onChange={(event) =>
                onChange({ ...scoringRule, caseSensitive: event.currentTarget.checked })
              }
            />
            <span>Case sensitive (Aa)</span>
          </label>
          <label className="rv2-ak-checkbox">
            <input
              type="checkbox"
              checked={punctuationSensitive}
              disabled={disabled}
              onChange={(event) =>
                onChange({ ...scoringRule, punctuationSensitive: event.currentTarget.checked })
              }
            />
            <span>Punctuation sensitive</span>
          </label>
          <label className="rv2-ak-checkbox">
            <input
              type="checkbox"
              checked={allowThousands}
              disabled={disabled}
              onChange={(event) =>
                onChange({
                  ...scoringRule,
                  allowThousandsNormalization: event.currentTarget.checked,
                })
              }
            />
            <span>Allow thousands normalization (1,500)</span>
          </label>
        </div>
      </details>
    </div>
  );
}
