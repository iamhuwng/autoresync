import { useEffect, useMemo, useRef, useState } from 'react';
import { pruneStaleExcludedAutoVariants } from '../../../../services/reading-v2/readingV2AnswerVariants';
import { readingV2CompletionAnswerViolatesRule } from '../../../../services/reading-v2/readingV2Validation.service';
import {
  applyRaiseReadingGroupWordLimitRepair,
  applyTrimReadingWordLimitRepair,
  previewRaiseReadingGroupWordLimitRepair,
  previewTrimReadingWordLimitRepair,
  readTaskGroupWordLimitContext,
} from '../../../../services/reading-v2/readingV2WordLimitRepair';
import type {
  ReadingV2Document,
  ReadingV2Interaction,
  ReadingV2ScoringRule,
  ReadingV2TaskGroup,
} from '../../../../types/readingV2.types';
import { toast } from '../../../modern';
import { ReadingV2AnswerKeyVariancePanel } from './ReadingV2AnswerKeyVariancePanel';
import { parseAcceptedAnswers, setInteractionAnswerKey } from './readingV2EditorHelpers';
import './readingV2AnswerKeyEditor.css';

export interface ReadingV2TextAnswerKeyEditorProps {
  readonly document?: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interaction: ReadingV2Interaction;
  readonly questionNumber: number;
  readonly ariaLabel: string;
  readonly wordLimit: number;
  readonly variant?: 'inline' | 'compact';
  readonly disabled?: boolean;
  readonly missingMessage?: string;
  readonly wordLimitExceededMessage?: string;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onDocumentChange?: (document: ReadingV2Document) => void;
}

export function ReadingV2TextAnswerKeyEditor({
  document,
  taskGroup,
  interaction,
  questionNumber,
  ariaLabel,
  wordLimit,
  variant = 'inline',
  disabled = false,
  missingMessage = 'Add the answer for this blank.',
  wordLimitExceededMessage = 'Answer does not meet the word limit or number rule.',
  onInteractionChange,
  onDocumentChange,
}: ReadingV2TextAnswerKeyEditorProps) {
  const answers = interaction.scoringRule.acceptableAnswers ?? [];
  const primaryAnswer = answers[0] ?? '';
  const synonyms = answers.slice(1);

  const [primaryDraft, setPrimaryDraft] = useState(primaryAnswer);
  const [synonymDraft, setSynonymDraft] = useState('');
  const [varianceExpanded, setVarianceExpanded] = useState(variant === 'inline');
  const focusedRef = useRef(false);
  const editingSynonymsRef = useRef<readonly string[]>(synonyms);

  useEffect(() => {
    if (!focusedRef.current) {
      setPrimaryDraft(primaryAnswer);
      editingSynonymsRef.current = synonyms;
    }
  }, [primaryAnswer, synonyms]);

  const answerComplete = answers.some((ans) => ans.trim().length > 0);
  const wordLimitExceeded = answers.some((ans) =>
    readingV2CompletionAnswerViolatesRule(ans, wordLimit, taskGroup),
  );

  const wordLimitContext = useMemo(
    () => readTaskGroupWordLimitContext(taskGroup, wordLimit) ?? { wordLimit, numberAllowance: 'none' as const },
    [taskGroup, wordLimit],
  );

  const trimPreview = useMemo(() => {
    if (!wordLimitExceeded || !document || !onDocumentChange) return null;
    return previewTrimReadingWordLimitRepair(document, taskGroup.taskGroupId, interaction.interactionId);
  }, [wordLimitExceeded, document, onDocumentChange, taskGroup.taskGroupId, interaction.interactionId]);

  const raisePreview = useMemo(() => {
    if (!wordLimitExceeded || !document || !onDocumentChange) return null;
    return previewRaiseReadingGroupWordLimitRepair(document, taskGroup.taskGroupId);
  }, [wordLimitExceeded, document, onDocumentChange, taskGroup.taskGroupId]);

  const commitAnswers = (nextAnswers: readonly string[], pruneStaleExclusions = false) => {
    const updated = setInteractionAnswerKey(interaction, nextAnswers);
    const nextRule = pruneStaleExclusions
      ? pruneStaleExcludedAutoVariants(updated.scoringRule)
      : updated.scoringRule;
    onInteractionChange({ ...updated, scoringRule: nextRule });
  };

  const commitScoringRule = (nextRule: ReadingV2ScoringRule) => {
    onInteractionChange({
      ...interaction,
      scoringRule: nextRule,
      placeholder: (nextRule.acceptableAnswers ?? []).length === 0,
    });
  };

  const handlePrimaryChange = (raw: string) => {
    setPrimaryDraft(raw);
    if (raw.includes('|')) {
      const parsed = parseAcceptedAnswers(raw);
      editingSynonymsRef.current = parsed.slice(1);
      commitAnswers(parsed, false);
      return;
    }
    const keptSynonyms = editingSynonymsRef.current;
    const trimmed = raw.trim();
    if (!trimmed) {
      commitAnswers(keptSynonyms, false);
      return;
    }
    commitAnswers([trimmed, ...keptSynonyms], false);
  };

  const handlePrimaryBlur = () => {
    focusedRef.current = false;
    const finalAnswers = primaryDraft.includes('|')
      ? parseAcceptedAnswers(primaryDraft)
      : primaryDraft.trim()
        ? [primaryDraft.trim(), ...editingSynonymsRef.current]
        : editingSynonymsRef.current;
    const updated = setInteractionAnswerKey(interaction, finalAnswers);
    const prunedRule = pruneStaleExcludedAutoVariants(updated.scoringRule);
    const answersChanged =
      finalAnswers.length !== answers.length
      || finalAnswers.some((entry, idx) => entry !== answers[idx]);
    const exclusionsChanged =
      (prunedRule.excludedAutoVariants?.length ?? 0) !== (interaction.scoringRule.excludedAutoVariants?.length ?? 0);
    if (answersChanged || exclusionsChanged) {
      commitScoringRule(prunedRule);
    }
    setPrimaryDraft(finalAnswers[0] ?? '');
    editingSynonymsRef.current = finalAnswers.slice(1);
  };

  const addSynonymsFromText = (raw: string) => {
    const additions = parseAcceptedAnswers(raw);
    if (additions.length === 0) {
      setSynonymDraft('');
      return;
    }
    const caseSensitive = interaction.scoringRule.caseSensitive === true;
    const normalizeKey = (value: string) => (caseSensitive ? value.trim() : value.trim().toLowerCase());
    const existingKeys = new Set(answers.map(normalizeKey));
    const next = [...answers];
    for (const candidate of additions) {
      const key = normalizeKey(candidate);
      if (!existingKeys.has(key)) {
        existingKeys.add(key);
        next.push(candidate);
      }
    }
    setSynonymDraft('');
    editingSynonymsRef.current = next.slice(1);
    commitAnswers(next, true);
  };

  const removeSynonymAt = (synonymIndex: number) => {
    if (disabled) return;
    const nextSynonyms = synonyms.filter((_entry, idx) => idx !== synonymIndex);
    editingSynonymsRef.current = nextSynonyms;
    commitAnswers(primaryAnswer ? [primaryAnswer, ...nextSynonyms] : nextSynonyms, true);
  };

  const handleTrimRepair = () => {
    if (disabled || !document || !onDocumentChange || !trimPreview?.canApply) return;
    onDocumentChange(applyTrimReadingWordLimitRepair(document, taskGroup.taskGroupId, interaction.interactionId));
    const targetText = trimPreview.changes.length === 1 ? `"${trimPreview.changes[0]!.after}"` : 'fit the word limit';
    toast.success(`Trimmed Q${questionNumber} answer to ${targetText} · Ctrl+Z to undo`);
  };

  const handleRaiseRepair = () => {
    if (disabled || !document || !onDocumentChange || !raisePreview) return;
    onDocumentChange(applyRaiseReadingGroupWordLimitRepair(document, taskGroup.taskGroupId));
    toast.success(`Raised group limit to ${raisePreview.nextInstructionText} · Ctrl+Z to undo`);
  };

  const trimLabel = trimPreview?.canApply
    ? trimPreview.changes.length === 1
      ? `Trim to "${trimPreview.changes[0]!.after}"`
      : 'Trim answer'
    : null;

  return (
    <div className="rv2-ak-root" data-testid={`rv2-text-answer-key-editor-${interaction.interactionId}`}>
      <div className="rv2-ak-primary-row">
        <input
          type="text"
          aria-label={ariaLabel}
          data-answer-state={answerComplete && !wordLimitExceeded ? 'complete' : 'missing'}
          placeholder="e.g. (the) library"
          disabled={disabled}
          value={primaryDraft}
          onFocus={() => {
            focusedRef.current = true;
            editingSynonymsRef.current = synonyms;
          }}
          onChange={(event) => handlePrimaryChange(event.currentTarget.value)}
          onBlur={handlePrimaryBlur}
        />
        {variant === 'compact' ? (
          <button
            type="button"
            className="rv2-soft-btn is-xs is-outlined"
            aria-expanded={varianceExpanded}
            onClick={() => setVarianceExpanded((prev) => !prev)}
          >
            {varianceExpanded ? 'Hide variants' : 'Variants & Test'}
          </button>
        ) : null}
      </div>

      <div className="rv2-ak-synonym-area" aria-label={`Synonyms for Question ${questionNumber}`}>
        {(focusedRef.current ? editingSynonymsRef.current : synonyms).map((syn, idx) => (
          <span key={`syn-${syn}-${idx}`} className="rv2-ak-chip">
            <span>{syn}</span>
            {!disabled ? (
              <button
                type="button"
                className="rv2-ak-chip-remove"
                aria-label={`Remove synonym ${syn}`}
                onClick={() => removeSynonymAt(idx)}
              >
                ×
              </button>
            ) : null}
          </span>
        ))}
        {!disabled ? (
          <input
            type="text"
            className="rv2-ak-synonym-input"
            aria-label={`Add synonym for Question ${questionNumber}`}
            placeholder="+ Synonym (Enter or |)"
            value={synonymDraft}
            onChange={(event) => {
              const raw = event.currentTarget.value;
              if (raw.includes('|')) {
                addSynonymsFromText(raw);
              } else {
                setSynonymDraft(raw);
              }
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                addSynonymsFromText(synonymDraft);
              }
            }}
            onBlur={() => {
              if (synonymDraft.trim()) {
                addSynonymsFromText(synonymDraft);
              }
            }}
          />
        ) : null}
      </div>

      {variant === 'inline' ? (
        <p className="rv2-ak-hint">Use (parentheses) for optional words, e.g. (the) library or bike(s).</p>
      ) : null}

      {wordLimitExceeded ? (
        <div className="rv2-ak-repair-box" role="status">
          <p className="rv2-ed-error">{wordLimitExceededMessage}</p>
          {(trimLabel || raisePreview) && !disabled ? (
            <div className="rv2-ak-repair-actions">
              {trimLabel ? (
                <button
                  type="button"
                  className="rv2-soft-btn is-xs is-outlined"
                  onClick={handleTrimRepair}
                >
                  {trimLabel}
                </button>
              ) : null}
              {raisePreview ? (
                <button
                  type="button"
                  className="rv2-soft-btn is-xs is-outlined"
                  onClick={handleRaiseRepair}
                >
                  Raise limit to {raisePreview.nextInstructionText}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : !answerComplete ? (
        <p className="rv2-ed-error">{missingMessage}</p>
      ) : null}

      {varianceExpanded ? (
        <ReadingV2AnswerKeyVariancePanel
          interactionId={interaction.interactionId}
          scoringRule={interaction.scoringRule}
          wordLimitContext={wordLimitContext}
          disabled={disabled}
          onChange={commitScoringRule}
        />
      ) : null}
    </div>
  );
}
