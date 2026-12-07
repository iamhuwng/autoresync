import {
  isTextEntryTaskGroup,
  type ListeningV2Document,
  type ListeningV2Interaction,
  type ListeningV2OptionSet,
  type ListeningV2PartNumber,
  type ListeningV2ScoringRule,
  type ListeningV2TaskGroup,
} from '../../types/listeningV2.types';
import type {
  ListeningV2CanonicalTaskType,
  ListeningV2WordLimitRule,
} from '../../types/listeningV2Taxonomy';
import {
  expandListeningScoringRuleVariants,
  LISTENING_V2_VARIANT_CATEGORY_LABELS,
  type ListeningV2VariantCategory,
} from './listeningV2AnswerVariants';
import { deriveListeningV2Numbers } from './listeningV2Numbering.service';
import {
  expandOptionalParentheticals,
  normalizeListeningAnswerText,
  normalizeWhitespace,
  satisfiesListeningWordLimit,
} from './listeningV2TextNormalization';

export type ListeningV2RawAnswer = string | readonly string[] | null | undefined;
export type ListeningV2RawAnswers = Readonly<Record<string, ListeningV2RawAnswer>>;

export type ListeningV2MatchedRule =
  | 'exact'
  | 'variant'
  | 'optional-word'
  | 'number-format'
  | 'partial'
  | 'word-limit-exceeded'
  | 'duplicate-ignored'
  | 'mismatch'
  | 'unanswered';

export interface ListeningV2SlotBreakdown {
  readonly questionNumber: number;
  readonly score: number;
  readonly studentAnswer: string;
  readonly correctAnswer: string;
}

export interface ListeningV2GradedItem {
  readonly interactionId: string;
  readonly taskGroupId: string;
  readonly partId: string;
  readonly partNumber: ListeningV2PartNumber;
  readonly taskType: ListeningV2CanonicalTaskType;
  readonly numbers: readonly number[];
  readonly start: number;
  readonly end: number;
  readonly displayRange: string;
  readonly earnedScore: number;
  readonly maxScore: number;
  readonly isCorrect: boolean;
  readonly studentAnswer: string | readonly string[];
  readonly canonicalAnswers: readonly string[];
  readonly resolvedStudentDisplay: string;
  readonly resolvedCorrectDisplay: string;
  readonly matchedRule: ListeningV2MatchedRule;
  /** The exact canonical pattern or variant that matched (for §4.1 Result Review). */
  readonly matchedPattern?: string;
  readonly wordLimitViolated: boolean;
  readonly duplicateSelectionCount: number;
  /** Deterministic per-question-number mark attribution for multi-slot items (multi-select & multi-slot short-answer). */
  readonly slotBreakdowns?: readonly ListeningV2SlotBreakdown[];
}

export interface ListeningV2GradingResult {
  readonly totalQuestions: number;
  readonly correctCount: number;
  /** Official IELTS band score for 40-question tests; `null` for non-40 practice sets. */
  readonly bandScore: number | null;
  readonly items: readonly ListeningV2GradedItem[];
}

/** Official IELTS Listening 40-question band conversion table; returns `null` if total !== 40. */
export function convertListeningRawScoreToBand(
  correctCount: number,
  totalQuestions: number,
): number | null {
  if (totalQuestions !== 40) return null;
  if (correctCount <= 0) return 0;
  if (correctCount >= 39) return 9.0;
  if (correctCount >= 37) return 8.5;
  if (correctCount >= 35) return 8.0;
  if (correctCount >= 32) return 7.5;
  if (correctCount >= 30) return 7.0;
  if (correctCount >= 26) return 6.5;
  if (correctCount >= 23) return 6.0;
  if (correctCount >= 18) return 5.5;
  if (correctCount >= 16) return 5.0;
  if (correctCount >= 13) return 4.5;
  if (correctCount >= 10) return 4.0;
  if (correctCount >= 8) return 3.5;
  if (correctCount >= 6) return 3.0;
  if (correctCount >= 4) return 2.5;
  if (correctCount >= 2) return 2.0;
  return 1.0;
}

function getOptionSetForInteraction(
  doc: ListeningV2Document,
  group: ListeningV2TaskGroup,
  interaction: ListeningV2Interaction,
): ListeningV2OptionSet | undefined {
  if (group.taskType === 'multiple-choice') {
    const item = group.items.find((entry) => entry.interactionId === interaction.interactionId);
    const id = item?.optionSetId ?? interaction.optionSetId;
    return id ? doc.optionSets[id] : undefined;
  }
  if (
    group.taskType === 'multiple-select'
    || group.taskType === 'matching'
    || group.taskType === 'summary-completion-list'
    || group.taskType === 'flowchart-completion-list'
  ) {
    return doc.optionSets[group.optionSetId];
  }
  if (group.taskType === 'visual-labelling' && group.optionSetId) {
    return doc.optionSets[group.optionSetId];
  }
  return interaction.optionSetId ? doc.optionSets[interaction.optionSetId] : undefined;
}

function formatOptionLabelDisplay(
  label: string,
  optionSet: ListeningV2OptionSet | undefined,
): string {
  const trimmed = label.trim();
  if (!trimmed) return '';
  if (!optionSet) return trimmed;
  const match = optionSet.items.find(
    (item) => item.label.trim().toUpperCase() === trimmed.toUpperCase(),
  );
  if (!match) return trimmed;
  return match.text.trim() ? `${match.label} — ${match.text.trim()}` : match.label;
}

interface TextMatchOutcome {
  readonly matched: boolean;
  readonly matchedRule: 'exact' | 'variant' | 'optional-word' | 'number-format' | 'mismatch';
  readonly matchedPattern?: string;
  readonly autoVariantCategory?: ListeningV2VariantCategory;
  readonly autoVariantText?: string;
}

export interface ListeningV2AnswerMatchExplanation {
  readonly matched: boolean;
  readonly matchedRule: ListeningV2MatchedRule;
  readonly matchedPattern?: string;
  readonly autoVariantCategory?: ListeningV2VariantCategory;
  readonly autoVariantText?: string;
  readonly wordLimitViolated: boolean;
  readonly reasonLabel: string;
}

function matchSingleTextAgainstPattern(
  studentRaw: string,
  pattern: string,
  isPrimaryCanonical: boolean,
  options: { caseSensitive: boolean; allowThousandsNormalization: boolean },
): TextMatchOutcome {
  const strictStudent = normalizeListeningAnswerText(studentRaw, {
    caseSensitive: options.caseSensitive,
    allowThousandsNormalization: false,
  });
  const relaxedStudent = normalizeListeningAnswerText(studentRaw, {
    caseSensitive: options.caseSensitive,
    allowThousandsNormalization: options.allowThousandsNormalization,
  });

  const { hasOptional, variants } = expandOptionalParentheticals(pattern);

  if (!hasOptional) {
    const strictTarget = normalizeListeningAnswerText(pattern, {
      caseSensitive: options.caseSensitive,
      allowThousandsNormalization: false,
    });
    if (strictStudent === strictTarget) {
      return {
        matched: true,
        matchedRule: isPrimaryCanonical ? 'exact' : 'variant',
        matchedPattern: pattern,
      };
    }
    const relaxedTarget = normalizeListeningAnswerText(pattern, {
      caseSensitive: options.caseSensitive,
      allowThousandsNormalization: options.allowThousandsNormalization,
    });
    if (options.allowThousandsNormalization && relaxedStudent === relaxedTarget) {
      return { matched: true, matchedRule: 'number-format', matchedPattern: pattern };
    }
    return { matched: false, matchedRule: 'mismatch' };
  }

  for (const expanded of variants) {
    const strictExpanded = normalizeListeningAnswerText(expanded, {
      caseSensitive: options.caseSensitive,
      allowThousandsNormalization: false,
    });
    if (strictStudent === strictExpanded) {
      return { matched: true, matchedRule: 'optional-word', matchedPattern: pattern };
    }
    const relaxedExpanded = normalizeListeningAnswerText(expanded, {
      caseSensitive: options.caseSensitive,
      allowThousandsNormalization: options.allowThousandsNormalization,
    });
    if (options.allowThousandsNormalization && relaxedStudent === relaxedExpanded) {
      return { matched: true, matchedRule: 'number-format', matchedPattern: pattern };
    }
  }

  return { matched: false, matchedRule: 'mismatch' };
}

function matchTextAgainstAcceptedList(
  studentRaw: string,
  acceptedAnswers: readonly string[],
  options: {
    caseSensitive: boolean;
    allowThousandsNormalization: boolean;
    excludedAutoVariants?: readonly string[];
    wordLimitRule?: ListeningV2WordLimitRule;
  },
): TextMatchOutcome {
  for (let i = 0; i < acceptedAnswers.length; i += 1) {
    const pattern = acceptedAnswers[i]!;
    if (!pattern.trim()) continue;
    const outcome = matchSingleTextAgainstPattern(studentRaw, pattern, i === 0, options);
    if (outcome.matched) return outcome;
  }

  // Auto-generated variants must never bypass the student word limit.
  if (options.wordLimitRule && !satisfiesListeningWordLimit(studentRaw, options.wordLimitRule)) {
    return { matched: false, matchedRule: 'mismatch' };
  }

  // Key-side IELTS auto-variant fallback (Date, Time, Currency, Phone/Ref, Postcode, UK/US, Number form)
  const { autoVariants } = expandListeningScoringRuleVariants(
    {
      acceptedAnswers,
      caseSensitive: options.caseSensitive,
      allowThousandsNormalization: options.allowThousandsNormalization,
      ...(options.excludedAutoVariants ? { excludedAutoVariants: options.excludedAutoVariants } : {}),
    },
    options.wordLimitRule,
  );
  const relaxedStudent = normalizeListeningAnswerText(studentRaw, {
    caseSensitive: options.caseSensitive,
    allowThousandsNormalization: options.allowThousandsNormalization,
  });
  for (const auto of autoVariants) {
    if (auto.excluded) continue;
    const target = normalizeListeningAnswerText(auto.text, {
      caseSensitive: options.caseSensitive,
      allowThousandsNormalization: options.allowThousandsNormalization,
    });
    if (relaxedStudent === target) {
      return {
        matched: true,
        matchedRule: 'variant',
        matchedPattern: auto.sourcePattern,
        autoVariantCategory: auto.category,
        autoVariantText: auto.text,
      };
    }
  }

  return { matched: false, matchedRule: 'mismatch' };
}

function formatMatchReasonLabel(
  outcome: TextMatchOutcome,
  wordLimitViolated: boolean,
): string {
  if (outcome.matched) {
    if (outcome.autoVariantCategory) {
      return `Accepted · ${LISTENING_V2_VARIANT_CATEGORY_LABELS[outcome.autoVariantCategory]} format`;
    }
    switch (outcome.matchedRule) {
      case 'exact':
        return 'Accepted · Primary answer';
      case 'variant':
        return 'Accepted · Synonym';
      case 'optional-word':
        return 'Accepted · Optional word form';
      case 'number-format':
        return 'Accepted · Number format';
      default:
        return 'Accepted';
    }
  }
  return wordLimitViolated ? 'Not accepted · Exceeds word limit' : 'Not accepted';
}

/**
 * Single source of truth for testing a single student text answer against a
 * `ListeningV2ScoringRule` (shared by the grader and Studio's live "Test an answer" sandbox).
 */
export function explainListeningAnswerMatch(
  studentRaw: string,
  scoringRule: ListeningV2ScoringRule,
  wordLimitRule?: ListeningV2WordLimitRule,
): ListeningV2AnswerMatchExplanation {
  const cleaned = normalizeWhitespace(studentRaw);
  if (!cleaned) {
    return {
      matched: false,
      matchedRule: 'unanswered',
      wordLimitViolated: false,
      reasonLabel: 'Empty answer',
    };
  }

  const patterns =
    scoringRule.acceptedAnswerGroups && scoringRule.acceptedAnswerGroups.length > 0
      ? scoringRule.acceptedAnswerGroups.flat()
      : (scoringRule.acceptedAnswers ?? []);

  const outcome = matchTextAgainstAcceptedList(cleaned, patterns, {
    caseSensitive: scoringRule.caseSensitive === true,
    allowThousandsNormalization: scoringRule.allowThousandsNormalization !== false,
    excludedAutoVariants: scoringRule.excludedAutoVariants,
    wordLimitRule,
  });

  const violatesWordLimit =
    Boolean(wordLimitRule) && !satisfiesListeningWordLimit(cleaned, wordLimitRule!);

  if (violatesWordLimit && !outcome.matched) {
    return {
      matched: false,
      matchedRule: 'word-limit-exceeded',
      wordLimitViolated: true,
      reasonLabel: formatMatchReasonLabel(outcome, true),
    };
  }

  return {
    matched: outcome.matched,
    matchedRule: outcome.matchedRule,
    ...(outcome.matchedPattern !== undefined ? { matchedPattern: outcome.matchedPattern } : {}),
    ...(outcome.autoVariantCategory !== undefined
      ? { autoVariantCategory: outcome.autoVariantCategory }
      : {}),
    ...(outcome.autoVariantText !== undefined ? { autoVariantText: outcome.autoVariantText } : {}),
    wordLimitViolated: false,
    reasonLabel: formatMatchReasonLabel(outcome, false),
  };
}

/**
 * Exact maximum bipartite matching (augmenting path DFS) between student entries
 * and distinct synonym groups so each group can be credited at most once.
 */
function computeBipartiteMatching(
  adjacency: readonly (readonly number[])[],
  rightSize: number,
): { readonly matched: number; readonly matchRight: readonly number[] } {
  const matchRight = new Array<number>(rightSize).fill(-1);

  const dfs = (leftIdx: number, visited: Set<number>): boolean => {
    for (const rightIdx of adjacency[leftIdx]!) {
      if (visited.has(rightIdx)) continue;
      visited.add(rightIdx);
      if (matchRight[rightIdx] === -1 || dfs(matchRight[rightIdx]!, visited)) {
        matchRight[rightIdx] = leftIdx;
        return true;
      }
    }
    return false;
  };

  let matched = 0;
  for (let leftIdx = 0; leftIdx < adjacency.length; leftIdx += 1) {
    if (dfs(leftIdx, new Set<number>())) {
      matched += 1;
    }
  }
  return { matched, matchRight };
}

function toMultiSelectArray(raw: ListeningV2RawAnswer): string[] {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) {
    return raw.map((entry) => normalizeWhitespace(String(entry ?? ''))).filter(Boolean);
  }
  const str = normalizeWhitespace(String(raw));
  if (!str) return [];
  if (str.includes(',')) {
    return str.split(',').map(normalizeWhitespace).filter(Boolean);
  }
  return [str];
}

/** Does NOT split plain strings on commas so values like `"1,500"` remain intact. */
function toMultiSlotTextArray(raw: ListeningV2RawAnswer): string[] {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) {
    return raw.map((entry) => normalizeWhitespace(String(entry ?? ''))).filter(Boolean);
  }
  const str = normalizeWhitespace(String(raw));
  return str ? [str] : [];
}

function toSingleStringAnswer(raw: ListeningV2RawAnswer): string {
  if (raw === null || raw === undefined) return '';
  if (Array.isArray(raw)) {
    return normalizeWhitespace(String(raw[0] ?? ''));
  }
  return normalizeWhitespace(String(raw));
}

/**
 * Dedicated schema-selected LisV2 grader (pure TypeScript, zero browser/Firebase deps).
 * Dispatches strictly on `group.taskType` (+ `group.presentation` for visual-labelling).
 * Never touches legacy `markTest`.
 */
export function gradeListeningV2Submission(
  doc: ListeningV2Document,
  rawAnswers: ListeningV2RawAnswers,
): ListeningV2GradingResult {
  const numbering = deriveListeningV2Numbers(doc);
  const items: ListeningV2GradedItem[] = [];
  let correctCount = 0;

  for (const derived of numbering.orderedInteractions) {
    const group = doc.taskGroups[derived.taskGroupId];
    const interaction = doc.interactions[derived.interactionId];
    if (!group || !interaction) continue;

    const maxScore = derived.numbers.length;
    const raw = rawAnswers[derived.interactionId];
    const acceptedAnswers = interaction.scoringRule.acceptedAnswers;
    const caseSensitive = interaction.scoringRule.caseSensitive === true;
    const allowThousandsNormalization = interaction.scoringRule.allowThousandsNormalization !== false;
    const optionSet = getOptionSetForInteraction(doc, group, interaction);

    // 1. Multi-select (`Choose TWO / THREE`) — order-independent 1-to-1 scoring
    if (group.taskType === 'multiple-select') {
      const limit = group.selectionLimit;
      const submitted = toMultiSelectArray(raw);
      const seen = new Set<string>();
      const uniqueSubmitted: string[] = [];
      let duplicateSelectionCount = 0;

      for (const value of submitted) {
        const key = value.toUpperCase();
        if (seen.has(key)) {
          duplicateSelectionCount += 1;
        } else {
          seen.add(key);
          uniqueSubmitted.push(key);
        }
      }

      const evaluated = uniqueSubmitted.slice(0, limit);
      const expectedLabels = acceptedAnswers.map((ans) => ans.trim().toUpperCase());
      const usedSubmitted = new Set<number>();
      const slotScores = derived.numbers.map(() => 0);
      const slotStudentAnswers = derived.numbers.map(() => '');
      derived.numbers.forEach((_qNum, slotIndex) => {
        const expected = expectedLabels[slotIndex];
        if (!expected) return;
        const hitIdx = evaluated.findIndex((choice, idx) => !usedSubmitted.has(idx) && choice === expected);
        if (hitIdx >= 0) {
          usedSubmitted.add(hitIdx);
          slotScores[slotIndex] = 1;
          slotStudentAnswers[slotIndex] = evaluated[hitIdx]!;
        }
      });
      const unmatchedChoices = evaluated.filter((_choice, idx) => !usedSubmitted.has(idx));
      let unmatchedCursor = 0;
      const slotBreakdowns: ListeningV2SlotBreakdown[] = derived.numbers.map((questionNumber, slotIndex) => {
        const score = slotScores[slotIndex]!;
        const studentAns = score === 1 ? slotStudentAnswers[slotIndex]! : (unmatchedChoices[unmatchedCursor++] ?? '');
        return {
          questionNumber,
          score,
          studentAnswer: studentAns,
          correctAnswer: expectedLabels[slotIndex] ?? '',
        };
      });
      const earnedScore = slotScores.reduce((sum, s) => sum + s, 0);

      const matchedRule: ListeningV2MatchedRule =
        submitted.length === 0
          ? 'unanswered'
          : duplicateSelectionCount > 0 && earnedScore < maxScore
            ? 'duplicate-ignored'
            : earnedScore === maxScore
              ? 'exact'
              : earnedScore > 0
                ? 'partial'
                : 'mismatch';

      correctCount += earnedScore;
      items.push({
        interactionId: derived.interactionId,
        taskGroupId: derived.taskGroupId,
        partId: derived.partId,
        partNumber: derived.partNumber,
        taskType: group.taskType,
        numbers: derived.numbers,
        start: derived.start,
        end: derived.end,
        displayRange: derived.displayRange,
        earnedScore,
        maxScore,
        isCorrect: earnedScore === maxScore,
        studentAnswer: evaluated,
        canonicalAnswers: acceptedAnswers,
        resolvedStudentDisplay: evaluated
          .map((label) => formatOptionLabelDisplay(label, optionSet))
          .join('; '),
        resolvedCorrectDisplay: acceptedAnswers
          .map((label) => formatOptionLabelDisplay(label, optionSet))
          .join('; '),
        matchedRule,
        wordLimitViolated: false,
        duplicateSelectionCount,
        slotBreakdowns,
      });
      continue;
    }

    // 2. Multi-slot Short-Answer (`List TWO / THREE`) — 1-to-1 per distinct synonym group
    if (group.taskType === 'short-answer' && maxScore > 1) {
      const submitted = toMultiSlotTextArray(raw);
      const evaluated = submitted.slice(0, maxScore);
      const answerGroups: readonly (readonly string[])[] =
        interaction.scoringRule.acceptedAnswerGroups && interaction.scoringRule.acceptedAnswerGroups.length > 0
          ? interaction.scoringRule.acceptedAnswerGroups
          : acceptedAnswers.map((ans) => [ans]);

      const uniqueEntries: string[] = [];
      const seenNormalized = new Set<string>();
      let duplicateSelectionCount = 0;
      let wordLimitViolated = false;

      for (const entry of evaluated) {
        const normKey = normalizeListeningAnswerText(entry, {
          caseSensitive,
          allowThousandsNormalization,
        });
        if (seenNormalized.has(normKey)) {
          duplicateSelectionCount += 1;
          continue;
        }
        seenNormalized.add(normKey);
        uniqueEntries.push(entry);
      }

      const adjacency: number[][] = [];
      const matchedPatterns: string[] = [];

      for (const entry of uniqueEntries) {
        const matchingGroupIndices: number[] = [];
        for (let groupIdx = 0; groupIdx < answerGroups.length; groupIdx += 1) {
          const outcome = matchTextAgainstAcceptedList(entry, answerGroups[groupIdx]!, {
            caseSensitive,
            allowThousandsNormalization,
            excludedAutoVariants: interaction.scoringRule.excludedAutoVariants,
            wordLimitRule: group.wordLimitRule,
          });
          if (outcome.matched) {
            matchingGroupIndices.push(groupIdx);
            if (outcome.matchedPattern) matchedPatterns.push(outcome.matchedPattern);
          }
        }
        const violatesLimit =
          Boolean(group.wordLimitRule) && !satisfiesListeningWordLimit(entry, group.wordLimitRule!);
        if (violatesLimit && matchingGroupIndices.length === 0) {
          wordLimitViolated = true;
          adjacency.push([]);
        } else {
          adjacency.push(matchingGroupIndices);
        }
      }

      const { matched: bipartiteMatched, matchRight } = computeBipartiteMatching(
        adjacency,
        answerGroups.length,
      );
      const earnedScore = Math.min(maxScore, bipartiteMatched);

      const matchedRule: ListeningV2MatchedRule =
        submitted.length === 0
          ? 'unanswered'
          : duplicateSelectionCount > 0 && earnedScore < maxScore
            ? 'duplicate-ignored'
            : wordLimitViolated && earnedScore === 0
              ? 'word-limit-exceeded'
              : earnedScore === maxScore
                ? 'exact'
                : earnedScore > 0
                  ? 'partial'
                  : 'mismatch';

      const canonicalDisplay = answerGroups.map((grp) => grp.join(' / '));
      const usedUniqueIdx = new Set<number>(matchRight.filter((idx) => idx >= 0));
      const unmatchedTextEntries = uniqueEntries.filter((_entry, idx) => !usedUniqueIdx.has(idx));
      let unmatchedTextCursor = 0;
      let creditedSlots = 0;
      const slotBreakdowns: ListeningV2SlotBreakdown[] = derived.numbers.map((questionNumber, slotIndex) => {
        const matchedLeft = slotIndex < matchRight.length ? matchRight[slotIndex]! : -1;
        const score = matchedLeft >= 0 && creditedSlots < earnedScore ? 1 : 0;
        if (score === 1) creditedSlots += 1;
        return {
          questionNumber,
          score,
          studentAnswer: score === 1 ? (uniqueEntries[matchedLeft] ?? '') : (unmatchedTextEntries[unmatchedTextCursor++] ?? ''),
          correctAnswer: canonicalDisplay[slotIndex] ?? '',
        };
      });
      correctCount += earnedScore;
      items.push({
        interactionId: derived.interactionId,
        taskGroupId: derived.taskGroupId,
        partId: derived.partId,
        partNumber: derived.partNumber,
        taskType: group.taskType,
        numbers: derived.numbers,
        start: derived.start,
        end: derived.end,
        displayRange: derived.displayRange,
        earnedScore,
        maxScore,
        isCorrect: earnedScore === maxScore,
        studentAnswer: evaluated,
        canonicalAnswers: canonicalDisplay,
        resolvedStudentDisplay: evaluated.join('; '),
        resolvedCorrectDisplay: canonicalDisplay.join('; '),
        matchedRule,
        ...(matchedPatterns.length > 0 ? { matchedPattern: Array.from(new Set(matchedPatterns)).join('; ') } : {}),
        wordLimitViolated,
        duplicateSelectionCount,
        slotBreakdowns,
      });
      continue;
    }

    // 3. Single-slot Option-based (MCQ, Matching, Summary/Flowchart List, Visual Labelling matrix/hotspot)
    if (!isTextEntryTaskGroup(group)) {
      const studentValue = toSingleStringAnswer(raw);
      const normalizedStudent = studentValue.toUpperCase();
      const matchedIndex = acceptedAnswers.findIndex(
        (ans) => ans.trim().toUpperCase() === normalizedStudent,
      );
      const earnedScore = studentValue && matchedIndex !== -1 ? 1 : 0;
      const matchedRule: ListeningV2MatchedRule =
        !studentValue
          ? 'unanswered'
          : matchedIndex === 0
            ? 'exact'
            : matchedIndex > 0
              ? 'variant'
              : 'mismatch';

      correctCount += earnedScore;
      items.push({
        interactionId: derived.interactionId,
        taskGroupId: derived.taskGroupId,
        partId: derived.partId,
        partNumber: derived.partNumber,
        taskType: group.taskType,
        numbers: derived.numbers,
        start: derived.start,
        end: derived.end,
        displayRange: derived.displayRange,
        earnedScore,
        maxScore: 1,
        isCorrect: earnedScore === 1,
        studentAnswer: studentValue,
        canonicalAnswers: acceptedAnswers,
        resolvedStudentDisplay: formatOptionLabelDisplay(studentValue, optionSet),
        resolvedCorrectDisplay: acceptedAnswers
          .map((label) => formatOptionLabelDisplay(label, optionSet))
          .join(' / '),
        matchedRule,
        ...(matchedIndex !== -1 ? { matchedPattern: acceptedAnswers[matchedIndex] } : {}),
        wordLimitViolated: false,
        duplicateSelectionCount: 0,
      });
      continue;
    }

    // 4. Single-slot Text-Entry (Form/Note/Table/Sentence/Summary-Text/Flowchart-Text/Visual-Text/Short-Answer)
    const studentValue = toSingleStringAnswer(raw);
    if (!studentValue) {
      items.push({
        interactionId: derived.interactionId,
        taskGroupId: derived.taskGroupId,
        partId: derived.partId,
        partNumber: derived.partNumber,
        taskType: group.taskType,
        numbers: derived.numbers,
        start: derived.start,
        end: derived.end,
        displayRange: derived.displayRange,
        earnedScore: 0,
        maxScore: 1,
        isCorrect: false,
        studentAnswer: '',
        canonicalAnswers: acceptedAnswers,
        resolvedStudentDisplay: '',
        resolvedCorrectDisplay: acceptedAnswers.join(' / '),
        matchedRule: 'unanswered',
        wordLimitViolated: false,
        duplicateSelectionCount: 0,
      });
      continue;
    }

    const matchOutcome = matchTextAgainstAcceptedList(studentValue, acceptedAnswers, {
      caseSensitive,
      allowThousandsNormalization,
      excludedAutoVariants: interaction.scoringRule.excludedAutoVariants,
      wordLimitRule: group.wordLimitRule,
    });

    const violatesWordLimit =
      Boolean(group.wordLimitRule)
      && !satisfiesListeningWordLimit(studentValue, group.wordLimitRule!);

    if (violatesWordLimit && !matchOutcome.matched) {
      items.push({
        interactionId: derived.interactionId,
        taskGroupId: derived.taskGroupId,
        partId: derived.partId,
        partNumber: derived.partNumber,
        taskType: group.taskType,
        numbers: derived.numbers,
        start: derived.start,
        end: derived.end,
        displayRange: derived.displayRange,
        earnedScore: 0,
        maxScore: 1,
        isCorrect: false,
        studentAnswer: studentValue,
        canonicalAnswers: acceptedAnswers,
        resolvedStudentDisplay: studentValue,
        resolvedCorrectDisplay: acceptedAnswers.join(' / '),
        matchedRule: 'word-limit-exceeded',
        wordLimitViolated: true,
        duplicateSelectionCount: 0,
      });
      continue;
    }

    const earnedScore = matchOutcome.matched ? 1 : 0;
    correctCount += earnedScore;
    items.push({
      interactionId: derived.interactionId,
      taskGroupId: derived.taskGroupId,
      partId: derived.partId,
      partNumber: derived.partNumber,
      taskType: group.taskType,
      numbers: derived.numbers,
      start: derived.start,
      end: derived.end,
      displayRange: derived.displayRange,
      earnedScore,
      maxScore: 1,
      isCorrect: earnedScore === 1,
      studentAnswer: studentValue,
      canonicalAnswers: acceptedAnswers,
      resolvedStudentDisplay: studentValue,
      resolvedCorrectDisplay: acceptedAnswers.join(' / '),
      matchedRule: matchOutcome.matchedRule,
      ...(matchOutcome.matchedPattern !== undefined ? { matchedPattern: matchOutcome.matchedPattern } : {}),
      wordLimitViolated: false,
      duplicateSelectionCount: 0,
    });
  }

  return {
    totalQuestions: numbering.totalQuestions,
    correctCount,
    bandScore: convertListeningRawScoreToBand(correctCount, numbering.totalQuestions),
    items,
  };
}
