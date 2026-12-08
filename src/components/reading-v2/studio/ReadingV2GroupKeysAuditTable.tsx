import { useEffect, useMemo, useRef, useState } from 'react';
import { pruneStaleExcludedAutoVariants } from '../../../services/reading-v2/readingV2AnswerVariants';
import {
  canonicalizeReadingV2JudgementAnswer,
  READING_V2_CANONICAL_JUDGEMENT_ANSWERS,
} from '../../../services/reading-v2/readingV2JudgementAnswers.service';
import { readingV2CompletionAnswerViolatesRule } from '../../../services/reading-v2/readingV2Validation.service';
import type {
  ReadingV2Interaction,
  ReadingV2OptionSet,
  ReadingV2TaskGroup,
} from '../../../types/readingV2.types';
import { toast } from '../../modern';
import {
  formatAcceptedAnswers,
  getInteractionOptionSet,
  parseAcceptedAnswers,
  setInteractionAnswerKey,
} from './editors/readingV2EditorHelpers';
import { getDefaultWordLimitForTaskType, showsInstructionWordLimit } from './readingV2StudioTaskMeta';
import './editors/readingV2AnswerKeyEditor.css';

type AuditStatusTone = 'ok' | 'missing-key' | 'word-limit';

const STATUS_LABELS: Readonly<Record<AuditStatusTone, string>> = {
  ok: 'OK',
  'missing-key': 'Missing key',
  'word-limit': 'Word limit',
};

export interface ReadingV2GroupKeysAuditTableProps {
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interactions: readonly ReadingV2Interaction[];
  readonly optionSet?: ReadingV2OptionSet;
  readonly optionSets: Readonly<Record<string, ReadingV2OptionSet>>;
  readonly numberByInteractionId: ReadonlyMap<string, number>;
  readonly disabled?: boolean;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
}

function resolveOptionLabel(raw: string, optionSet: ReadingV2OptionSet): string | null {
  const key = raw.trim().toLowerCase();
  const match = optionSet.options.find(
    (opt) => opt.label.trim().toLowerCase() === key || opt.optionId.trim().toLowerCase() === key,
  );
  return match ? match.label : null;
}

export function ReadingV2GroupKeysAuditTable({
  taskGroup,
  interactions,
  optionSet,
  optionSets,
  numberByInteractionId,
  disabled = false,
  onInteractionChange,
}: ReadingV2GroupKeysAuditTableProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState('');
  const activeEditIdRef = useRef<string | null>(null);
  const initialValueRef = useRef<string>('');
  const isDirtyRef = useRef<boolean>(false);

  const isTextEntry = showsInstructionWordLimit(taskGroup.officialTaskType);
  const wordLimit = taskGroup.answerRule.wordLimit ?? getDefaultWordLimitForTaskType(taskGroup.officialTaskType);

  const rows = useMemo(
    () =>
      interactions.map((interaction, idx) => {
        const qNum = numberByInteractionId.get(interaction.interactionId) ?? idx + 1;
        const answers = (interaction.scoringRule.acceptableAnswers ?? []).filter((a) => a.trim().length > 0);
        const rowOptionSet = getInteractionOptionSet(interaction, optionSets, optionSet);
        const displayAnswers =
          rowOptionSet && (
            interaction.responseShape.kind === 'single-choice'
            || interaction.responseShape.kind === 'matching'
            || interaction.responseShape.kind === 'multi-select'
          )
            ? answers.map((ans) => resolveOptionLabel(ans, rowOptionSet) ?? ans)
            : answers;

        const answerText =
          interaction.responseShape.kind === 'multi-select'
            ? displayAnswers.join(', ')
            : formatAcceptedAnswers(displayAnswers);

        const missing = answers.length === 0;
        const violatesWordLimit =
          !missing
          && isTextEntry
          && answers.some((ans) => readingV2CompletionAnswerViolatesRule(ans, wordLimit, taskGroup));
        const status: AuditStatusTone = missing ? 'missing-key' : violatesWordLimit ? 'word-limit' : 'ok';

        return {
          interaction,
          qNum,
          answerText,
          status,
          rowOptionSet,
        };
      }),
    [interactions, numberByInteractionId, optionSets, optionSet, isTextEntry, wordLimit, taskGroup],
  );

  const activeRowAnswer = useMemo(
    () => (editingId ? rows.find((row) => row.interaction.interactionId === editingId)?.answerText : undefined),
    [editingId, rows],
  );

  useEffect(() => {
    if (!editingId) return;
    if (disabled || activeRowAnswer === undefined) {
      activeEditIdRef.current = null;
      isDirtyRef.current = false;
      setEditingId(null);
      return;
    }
    if (activeRowAnswer !== initialValueRef.current) {
      initialValueRef.current = activeRowAnswer;
      isDirtyRef.current = false;
      setDraftValue(activeRowAnswer);
    }
  }, [editingId, activeRowAnswer, disabled]);

  const beginEdit = (interactionId: string, currentText: string) => {
    activeEditIdRef.current = interactionId;
    initialValueRef.current = currentText;
    isDirtyRef.current = false;
    setEditingId(interactionId);
    setDraftValue(currentText);
  };

  const cancelEdit = () => {
    activeEditIdRef.current = null;
    isDirtyRef.current = false;
    setEditingId(null);
  };

  const commitEdit = (interactionId: string) => {
    if (activeEditIdRef.current !== interactionId) return;
    const shouldCommit = isDirtyRef.current && draftValue !== initialValueRef.current;
    const rawValue = draftValue;
    activeEditIdRef.current = null;
    isDirtyRef.current = false;
    setEditingId(null);

    if (!shouldCommit || disabled) return;

    const row = rows.find((entry) => entry.interaction.interactionId === interactionId);
    if (!row) return;
    const { interaction, rowOptionSet } = row;
    const shape = interaction.responseShape;

    if (!rawValue.trim()) {
      const updated = setInteractionAnswerKey(interaction, []);
      onInteractionChange({ ...updated, scoringRule: pruneStaleExcludedAutoVariants(updated.scoringRule) });
      return;
    }

    if (shape.kind === 'binary-judgement') {
      const canonical = canonicalizeReadingV2JudgementAnswer(rawValue, shape.vocabulary);
      if (!canonical) {
        const allowed = READING_V2_CANONICAL_JUDGEMENT_ANSWERS[shape.vocabulary].join(', ');
        toast.warning(`Invalid answer for Q${row.qNum}. Enter one of: ${allowed}.`);
        return;
      }
      onInteractionChange(setInteractionAnswerKey(interaction, [canonical]));
      return;
    }

    if (
      (shape.kind === 'single-choice' || shape.kind === 'matching' || shape.kind === 'multi-select')
      && rowOptionSet
    ) {
      const rawTokens = shape.kind === 'multi-select'
        ? rawValue.split(/[,|]/).map((s) => s.trim()).filter(Boolean)
        : [rawValue.trim()];
      const resolved: string[] = [];
      const invalid: string[] = [];
      for (const token of rawTokens) {
        const label = resolveOptionLabel(token, rowOptionSet);
        if (label) {
          if (!resolved.includes(label)) resolved.push(label);
        } else {
          invalid.push(token);
        }
      }
      if (invalid.length > 0) {
        const validLabels = rowOptionSet.options.map((opt) => opt.label).join(', ');
        toast.warning(`Invalid option "${invalid[0]}" for Q${row.qNum}. Valid options: ${validLabels}.`);
        return;
      }
      onInteractionChange(setInteractionAnswerKey(interaction, resolved));
      return;
    }

    const parsed = parseAcceptedAnswers(rawValue);
    const updated = setInteractionAnswerKey(interaction, parsed);
    onInteractionChange({ ...updated, scoringRule: pruneStaleExcludedAutoVariants(updated.scoringRule) });
  };

  return (
    <div className="rv2-keys-table-wrap" data-testid={`rv2-group-keys-table-${taskGroup.taskGroupId}`}>
      <table className="rv2-keys-table">
        <thead>
          <tr>
            <th scope="col">Question</th>
            <th scope="col">Accepted Answers</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const isEditing = editingId === row.interaction.interactionId;
            return (
              <tr key={row.interaction.interactionId}>
                <td>Q{row.qNum}</td>
                <td>
                  <input
                    type="text"
                    className="rv2-keys-input"
                    aria-label={`Q${row.qNum} answer key`}
                    placeholder="Missing"
                    disabled={disabled}
                    value={isEditing ? draftValue : row.answerText}
                    onFocus={() => beginEdit(row.interaction.interactionId, row.answerText)}
                    onChange={(event) => {
                      if (activeEditIdRef.current !== row.interaction.interactionId) {
                        beginEdit(row.interaction.interactionId, row.answerText);
                      }
                      isDirtyRef.current = true;
                      setDraftValue(event.currentTarget.value);
                    }}
                    onBlur={() => commitEdit(row.interaction.interactionId)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        commitEdit(row.interaction.interactionId);
                        event.currentTarget.blur();
                      } else if (event.key === 'Escape') {
                        event.preventDefault();
                        cancelEdit();
                        event.currentTarget.blur();
                      }
                    }}
                  />
                </td>
                <td>
                  <span className="rv2-keys-status-badge" data-tone={row.status}>
                    {STATUS_LABELS[row.status]}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
