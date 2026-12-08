// Pure scoring authority shared by trusted submission, local Reading V2 scoring, and Studio sandbox.
import type {
  ReadingV2Interaction,
  ReadingV2OptionSet,
  ReadingV2ScoringRule,
} from '../../types/readingV2.types';
import {
  expandReadingScoringRuleVariants,
  READING_V2_VARIANT_CATEGORY_LABELS,
  type ReadingV2VariantCategory,
} from './readingV2AnswerVariants';
import { readingV2JudgementAnswersMatch } from './readingV2JudgementAnswers.service';
import {
  expandOptionalParentheticals,
  normalizeReadingAnswerText,
  normalizeWhitespace,
  satisfiesReadingWordLimit,
  type ReadingV2WordLimitContext,
} from './readingV2TextNormalization';

export type ReadingV2MatchedRule =
  | 'exact'
  | 'variant'
  | 'optional-word'
  | 'number-format'
  | 'word-limit-exceeded'
  | 'mismatch'
  | 'unanswered';

export interface ReadingV2AnswerMatchExplanation {
  readonly matched: boolean;
  readonly matchedRule: ReadingV2MatchedRule;
  readonly matchedPattern?: string;
  readonly autoVariantCategory?: ReadingV2VariantCategory;
  readonly autoVariantText?: string;
  readonly wordLimitViolated: boolean;
  readonly reasonLabel: string;
}

interface TextMatchOutcome {
  readonly matched: boolean;
  readonly matchedRule: 'exact' | 'variant' | 'optional-word' | 'number-format' | 'mismatch';
  readonly matchedPattern?: string;
  readonly autoVariantCategory?: ReadingV2VariantCategory;
  readonly autoVariantText?: string;
}

const canonicalNumericAnswer = (value: unknown, allowThousandsNormalization: boolean): string | null => {
  const text = String(value ?? '').trim();
  const integer = allowThousandsNormalization
    ? (text.match(/^\d+$/u) ?? text.match(/^\d{1,3}(?:,\d{3})+$/u))
    : text.match(/^\d+$/u);
  if (integer) {
    return `integer:${text.replace(/,/g, '').replace(/^0+(?=\d)/u, '')}`;
  }

  const decimal = text.match(/^\d+\.\d+$/u);
  if (!decimal) {
    return null;
  }

  const [whole, fraction] = text.split('.');
  const normalizedFraction = fraction?.replace(/0+$/u, '') ?? '';
  return `decimal:${(whole ?? '0').replace(/^0+(?=\d)/u, '')}.${normalizedFraction || '0'}`;
};

const canonicalUnitBearingAnswer = (
  value: unknown,
  allowThousandsNormalization: boolean,
  caseSensitive: boolean,
): string | null => {
  const raw = String(value ?? '').trim().replace(/\s+/g, ' ');
  const text = caseSensitive ? raw : raw.toLowerCase();
  const match = text.match(/^(\d[\d,.\s]*)(\s+)([\p{L}][\p{L}/-]*)$/u);
  if (!match?.[1] || !match[3]) return null;
  const groupedNumber = allowThousandsNormalization
    ? match[1].replace(/(\d),(?=\d{3}(?:[.,\s]|$))/gu, '$1')
    : match[1];
  return `${groupedNumber} ${match[3]}`;
};

const optionKey = (value: unknown): string => String(value ?? '').trim().toLowerCase();

const optionLabelForAnswer = (
  value: unknown,
  optionSet: ReadingV2OptionSet | undefined,
): string => {
  const key = optionKey(value);
  const option = optionSet?.options.find((entry) =>
    optionKey(entry.label) === key || optionKey(entry.optionId) === key,
  );

  return option?.label ?? String(value ?? '');
};

const normalizeOptionValue = (
  value: unknown,
  scoringRule: ReadingV2ScoringRule,
  optionSet?: ReadingV2OptionSet,
): string =>
  normalizeReadingAnswerText(optionLabelForAnswer(value, optionSet), {
    caseSensitive: scoringRule.caseSensitive === true,
    punctuationSensitive: scoringRule.punctuationSensitive === true,
    allowThousandsNormalization: scoringRule.allowThousandsNormalization !== false,
  });

const normalizeAnswerItems = (
  value: unknown,
  scoringRule: ReadingV2ScoringRule,
  optionSet?: ReadingV2OptionSet,
): string[] => (Array.isArray(value) ? value : [value]).map((entry) =>
  normalizeOptionValue(entry, scoringRule, optionSet),
);

const answerListsMatch = (
  studentItems: readonly string[],
  expectedItems: readonly string[],
  orderMatters: boolean,
): boolean => {
  if (studentItems.length !== expectedItems.length) {
    return false;
  }

  const left = orderMatters ? [...studentItems] : [...studentItems].sort();
  const right = orderMatters ? [...expectedItems] : [...expectedItems].sort();
  return left.every((entry, index) => entry === right[index]);
};

function matchSingleTextAgainstPattern(
  studentRaw: string,
  pattern: string,
  isPrimaryCanonical: boolean,
  options: {
    readonly caseSensitive: boolean;
    readonly punctuationSensitive: boolean;
    readonly allowThousandsNormalization: boolean;
  },
  wordLimitContext?: ReadingV2WordLimitContext,
): TextMatchOutcome {
  const strictOpts = {
    caseSensitive: options.caseSensitive,
    punctuationSensitive: options.punctuationSensitive,
    allowThousandsNormalization: false,
  };
  const relaxedOpts = {
    caseSensitive: options.caseSensitive,
    punctuationSensitive: options.punctuationSensitive,
    allowThousandsNormalization: options.allowThousandsNormalization,
  };

  const studentExceedsLimit =
    Boolean(wordLimitContext) && !satisfiesReadingWordLimit(studentRaw, wordLimitContext!);

  const allowsMatchUnderWordLimit = (matchedVariant: string): boolean => {
    if (!studentExceedsLimit) return true;
    // Allow legacy misconfigured keys whose own canonical text exceeds the group limit,
    // but block normalized expansions (e.g. `part time` vs 1-word `part-time`) that bypass the limit.
    return !satisfiesReadingWordLimit(matchedVariant, wordLimitContext!);
  };

  const strictStudent = normalizeReadingAnswerText(studentRaw, strictOpts);
  const relaxedStudent = normalizeReadingAnswerText(studentRaw, relaxedOpts);
  const { hasOptional, variants } = expandOptionalParentheticals(pattern);

  if (!hasOptional) {
    if (!allowsMatchUnderWordLimit(pattern)) {
      return { matched: false, matchedRule: 'mismatch' };
    }

    const strictTarget = normalizeReadingAnswerText(pattern, strictOpts);
    if (strictStudent === strictTarget) {
      return {
        matched: true,
        matchedRule: isPrimaryCanonical ? 'exact' : 'variant',
        matchedPattern: pattern,
      };
    }

    const expectedUnit = canonicalUnitBearingAnswer(
      pattern,
      options.allowThousandsNormalization,
      options.caseSensitive,
    );
    const studentUnit = canonicalUnitBearingAnswer(
      studentRaw,
      options.allowThousandsNormalization,
      options.caseSensitive,
    );
    if (expectedUnit && studentUnit && expectedUnit === studentUnit) {
      return { matched: true, matchedRule: 'number-format', matchedPattern: pattern };
    }

    const expectedNumeric = canonicalNumericAnswer(pattern, options.allowThousandsNormalization);
    const studentNumeric = canonicalNumericAnswer(studentRaw, options.allowThousandsNormalization);
    if (expectedNumeric && studentNumeric && expectedNumeric === studentNumeric) {
      return { matched: true, matchedRule: 'number-format', matchedPattern: pattern };
    }

    if (options.allowThousandsNormalization) {
      const relaxedTarget = normalizeReadingAnswerText(pattern, relaxedOpts);
      if (relaxedStudent === relaxedTarget) {
        return { matched: true, matchedRule: 'number-format', matchedPattern: pattern };
      }
    }

    return { matched: false, matchedRule: 'mismatch' };
  }

  for (const expanded of variants) {
    if (!allowsMatchUnderWordLimit(expanded)) continue;
    const strictExpanded = normalizeReadingAnswerText(expanded, strictOpts);
    if (strictStudent === strictExpanded) {
      return { matched: true, matchedRule: 'optional-word', matchedPattern: pattern };
    }
    if (options.allowThousandsNormalization) {
      const relaxedExpanded = normalizeReadingAnswerText(expanded, relaxedOpts);
      if (relaxedStudent === relaxedExpanded) {
        return { matched: true, matchedRule: 'number-format', matchedPattern: pattern };
      }
    }
  }

  return { matched: false, matchedRule: 'mismatch' };
}

function matchTextAgainstScoringRule(
  studentRaw: string,
  scoringRule: ReadingV2ScoringRule,
  wordLimitContext?: ReadingV2WordLimitContext,
): TextMatchOutcome {
  const acceptableAnswers = scoringRule.acceptableAnswers ?? [];
  const options = {
    caseSensitive: scoringRule.caseSensitive === true,
    punctuationSensitive: scoringRule.punctuationSensitive === true,
    allowThousandsNormalization: scoringRule.allowThousandsNormalization !== false,
  };

  for (let i = 0; i < acceptableAnswers.length; i += 1) {
    const pattern = acceptableAnswers[i]!;
    if (!pattern.trim()) continue;
    const outcome = matchSingleTextAgainstPattern(studentRaw, pattern, i === 0, options, wordLimitContext);
    if (outcome.matched) return outcome;
  }

  // Key-driven auto-variants must never bypass the task group's word-limit rule.
  if (wordLimitContext && !satisfiesReadingWordLimit(studentRaw, wordLimitContext)) {
    return { matched: false, matchedRule: 'mismatch' };
  }

  const { autoVariants } = expandReadingScoringRuleVariants(scoringRule, wordLimitContext);
  const relaxedStudent = normalizeReadingAnswerText(studentRaw, options);
  for (const auto of autoVariants) {
    if (auto.excluded) continue;
    const target = normalizeReadingAnswerText(auto.text, options);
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
      return `Accepted · ${READING_V2_VARIANT_CATEGORY_LABELS[outcome.autoVariantCategory]} format`;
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
 * Single source of truth for testing a student text answer against a `ReadingV2ScoringRule`
 * (shared by the grader and Studio's live "Test an answer" sandbox).
 */
export const explainReadingV2AnswerMatch = (
  studentRaw: string,
  scoringRule: ReadingV2ScoringRule,
  wordLimitContext?: ReadingV2WordLimitContext,
): ReadingV2AnswerMatchExplanation => {
  const cleaned = normalizeWhitespace(studentRaw);
  if (!cleaned) {
    return {
      matched: false,
      matchedRule: 'unanswered',
      wordLimitViolated: false,
      reasonLabel: 'Empty answer',
    };
  }

  const outcome = matchTextAgainstScoringRule(cleaned, scoringRule, wordLimitContext);
  const violatesWordLimit =
    Boolean(wordLimitContext) && !satisfiesReadingWordLimit(cleaned, wordLimitContext!);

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
};

export const scoreReadingV2Answer = (
  studentAnswer: unknown,
  interaction: ReadingV2Interaction,
  optionSet?: ReadingV2OptionSet,
  wordLimitContext?: ReadingV2WordLimitContext,
): {
  readonly score: number;
  readonly answerSlotScores?: readonly number[];
  readonly answerSlotAnswers?: readonly string[];
} => {
  const slotCount = interaction.reviewLabel?.answerSlotCount ?? 1;
  if (interaction.responseShape.kind !== 'multi-select' || slotCount <= 1) {
    return {
      score: answerMatches(studentAnswer, interaction, optionSet, wordLimitContext)
        ? interaction.scoringRule.maxScore
        : 0,
    };
  }

  const answers = interaction.scoringRule.acceptableAnswers ?? [];
  const expected = normalizeAnswerItems(answers, interaction.scoringRule, optionSet).slice(0, slotCount);
  const selected = Array.isArray(studentAnswer)
    ? studentAnswer.map((answer) => optionLabelForAnswer(answer, optionSet))
    : [];
  const normalizedSelected = selected.map((answer) =>
    normalizeOptionValue(answer, interaction.scoringRule),
  );
  const used = new Set<number>();
  const answerSlotScores = Array.from({ length: slotCount }, () => 0);
  const answerSlotAnswers = Array.from({ length: slotCount }, () => '');

  Array.from({ length: slotCount }, (_value, slotIndex) => expected[slotIndex]).forEach((expectedAnswer, slotIndex) => {
    const correctIndex = expectedAnswer === undefined ? -1 : normalizedSelected.findIndex(
      (answer, index) => !used.has(index) && answer === expectedAnswer,
    );
    if (correctIndex >= 0) {
      used.add(correctIndex);
      answerSlotScores[slotIndex] = 1;
      answerSlotAnswers[slotIndex] = selected[correctIndex] ?? '';
    }
  });

  const unscoredSlots = answerSlotScores.flatMap((score, index) => score === 0 ? [index] : []);
  const unmatchedAnswers = selected.flatMap((answer, index) => used.has(index) ? [] : [answer]);
  unscoredSlots.forEach((slotIndex, index) => {
    answerSlotAnswers[slotIndex] = unmatchedAnswers[index] ?? '';
  });

  return {
    score: answerSlotScores.reduce((total, score) => total + score, 0),
    answerSlotScores,
    answerSlotAnswers,
  };
};

export const answerMatches = (
  studentAnswer: unknown,
  interaction: ReadingV2Interaction,
  optionSet?: ReadingV2OptionSet,
  wordLimitContext?: ReadingV2WordLimitContext,
): boolean => {
  const acceptableAnswers = interaction.scoringRule.acceptableAnswers ?? [];
  const responseShape = interaction.responseShape;
  if (acceptableAnswers.length === 0) {
    return false;
  }

  if (responseShape.kind === 'binary-judgement') {
    if (Array.isArray(studentAnswer)) {
      return false;
    }
    return acceptableAnswers.some((answer) =>
      readingV2JudgementAnswersMatch(studentAnswer, answer, responseShape.vocabulary),
    );
  }

  if (responseShape.kind === 'multi-select') {
    if (!Array.isArray(studentAnswer)) {
      return false;
    }
    return answerListsMatch(
      normalizeAnswerItems(studentAnswer, interaction.scoringRule, optionSet),
      normalizeAnswerItems(acceptableAnswers, interaction.scoringRule, optionSet),
      interaction.scoringRule.orderMatters !== false,
    );
  }

  if (Array.isArray(studentAnswer)) {
    return false;
  }

  // Option-based single-choice & matching: resolve option IDs/labels strictly without text auto-variants.
  if (responseShape.kind === 'single-choice' || responseShape.kind === 'matching') {
    const normalizedStudent = normalizeOptionValue(studentAnswer, interaction.scoringRule, optionSet);
    return acceptableAnswers.some(
      (answer) => normalizeOptionValue(answer, interaction.scoringRule, optionSet) === normalizedStudent,
    );
  }

  // Free-text & structured-entry: full IELTS Reading normalization + (optional) + key-driven auto-variants.
  const studentText = normalizeWhitespace(String(studentAnswer ?? ''));
  if (!studentText) {
    return false;
  }

  return matchTextAgainstScoringRule(studentText, interaction.scoringRule, wordLimitContext).matched;
};

export const optionSetIdForInteraction = (
  interaction: ReadingV2Interaction,
): string | undefined => {
  if (
    interaction.responseShape.kind === 'single-choice'
    || interaction.responseShape.kind === 'multi-select'
    || interaction.responseShape.kind === 'matching'
  ) {
    return interaction.responseShape.optionSetId;
  }

  return undefined;
};

export const correctAnswerForInteraction = (
  interaction: ReadingV2Interaction,
  optionSet?: ReadingV2OptionSet,
): unknown => {
  const acceptableAnswers = interaction.scoringRule.acceptableAnswers ?? [];
  const displayAnswers = acceptableAnswers.map((answer) => optionLabelForAnswer(answer, optionSet));

  return interaction.scoringRule.orderMatters === false ? displayAnswers : displayAnswers[0] ?? '';
};
