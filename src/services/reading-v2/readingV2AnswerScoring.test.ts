import { describe, expect, it } from 'vitest';
import { createReadingV2CanonicalFixture } from './fixtures/readingV2CanonicalFixtures';
import { explainReadingV2AnswerMatch, scoreReadingV2Answer } from './readingV2AnswerScoring';

const interactionFor = (acceptableAnswers: readonly string[]) => {
  const interaction = Object.values(createReadingV2CanonicalFixture('sentence-completion').interactions)[0];
  if (!interaction) {
    throw new Error('Expected a sentence-completion fixture interaction.');
  }

  return {
    ...interaction,
    responseShape: { kind: 'free-text' as const, wordLimit: 3 },
    scoringRule: {
      maxScore: 1,
      acceptableAnswers,
      caseSensitive: false,
      punctuationSensitive: false,
    },
  };
};

const groupedMultiSelectInteraction = () => {
  const interaction = Object.values(createReadingV2CanonicalFixture('multiple-select').interactions)[0];
  if (!interaction || interaction.responseShape.kind !== 'multi-select') {
    throw new Error('Expected a multiple-select fixture interaction.');
  }

  return {
    ...interaction,
    responseShape: { ...interaction.responseShape, selectionLimit: 3 as const },
    scoringRule: { maxScore: 3, acceptableAnswers: ['A', 'B', 'C'], orderMatters: false },
    reviewLabel: { displayNumber: 8, answerSlotCount: 3 },
  };
};

describe('readingV2AnswerScoring', () => {
  it.each([
    ['1,000', '1000', 1],
    ['3,000', '3.000', 0],
    ['1.5', '1,5', 0],
    ['1,000', '1.000', 0],
    ['1,000 kg', '1000 kg', 1],
    ['1,000 kg', '1.000 kg', 0],
    ['1.5 kg', '1,5 kg', 0],
    ['1,000 kg', '1000kg', 0],
    ['10 kg', '10', 0],
    ['km/h', 'kmh', 0],
    ['A/B', 'A/B', 1],
    ['A/B', 'AB', 0],
  ] as const)('scores %s against %s as %s', (expected, student, score) => {
    expect(scoreReadingV2Answer(student, interactionFor([expected])).score).toBe(score);
  });

  it.each([
    [['A', 'B', 'C'], 3],
    [['B', 'C', 'A'], 3],
    [['C', 'A', 'B'], 3],
    [['A', 'A', 'C'], 2],
  ] as const)('scores grouped multiple-answer selections one-to-one', (student, score) => {
    const result = scoreReadingV2Answer(student, groupedMultiSelectInteraction());
    expect(result.score).toBe(score);
    expect(result.answerSlotScores).toHaveLength(3);
  });

  it('supports Cambridge (optional) parentheticals, hyphenated words, and abbreviations', () => {
    expect(scoreReadingV2Answer('library', interactionFor(['(the) library'])).score).toBe(1);
    expect(scoreReadingV2Answer('the library', interactionFor(['(the) library'])).score).toBe(1);
    expect(scoreReadingV2Answer('bikes', interactionFor(['bike(s)'])).score).toBe(1);
    expect(scoreReadingV2Answer('part time', interactionFor(['part-time'])).score).toBe(1);
    expect(scoreReadingV2Answer('parttime', interactionFor(['part-time'])).score).toBe(0);
    expect(scoreReadingV2Answer('UK', interactionFor(['U.K.'])).score).toBe(1);
    expect(scoreReadingV2Answer('Mr Smith', interactionFor(['Mr. Smith'])).score).toBe(1);
  });

  it('supports key-driven auto-variants, exclusions, strictness flags, and explainReadingV2AnswerMatch', () => {
    const colourRule = { maxScore: 1, acceptableAnswers: ['colour'] };
    expect(explainReadingV2AnswerMatch('color', colourRule)).toMatchObject({
      matched: true,
      autoVariantCategory: 'spelling',
      reasonLabel: 'Accepted · UK / US spelling format',
    });

    const excludedColour = { ...colourRule, excludedAutoVariants: ['color'] };
    expect(explainReadingV2AnswerMatch('color', excludedColour)).toMatchObject({
      matched: false,
      matchedRule: 'mismatch',
    });

    const pctRule = { maxScore: 1, acceptableAnswers: ['50%'] };
    expect(
      explainReadingV2AnswerMatch('50 percent', pctRule, { wordLimit: 1, numberAllowance: 'optional' }),
    ).toMatchObject({
      matched: true,
      autoVariantCategory: 'percentage',
    });
    expect(
      explainReadingV2AnswerMatch('50 per cent', pctRule, { wordLimit: 1, numberAllowance: 'optional' }),
    ).toMatchObject({
      matched: false,
      matchedRule: 'word-limit-exceeded',
      wordLimitViolated: true,
    });

    const exactCommas = { maxScore: 1, acceptableAnswers: ['1,500'], allowThousandsNormalization: false };
    expect(explainReadingV2AnswerMatch('1500', exactCommas).matched).toBe(false);
    expect(explainReadingV2AnswerMatch('1,500', exactCommas).matched).toBe(true);

    // Normalized match must not bypass word limit (part-time is 1 word, part time is 2 words)
    const hyphenRule = { maxScore: 1, acceptableAnswers: ['part-time'] };
    expect(
      explainReadingV2AnswerMatch('part time', hyphenRule, { wordLimit: 1, numberAllowance: 'none' }),
    ).toMatchObject({ matched: false, matchedRule: 'word-limit-exceeded', wordLimitViolated: true });
    expect(
      explainReadingV2AnswerMatch('part-time', hyphenRule, { wordLimit: 1, numberAllowance: 'none' }),
    ).toMatchObject({ matched: true });
    expect(
      explainReadingV2AnswerMatch('part time', hyphenRule, { wordLimit: 2, numberAllowance: 'none' }),
    ).toMatchObject({ matched: true });

    // Internal punctuation compatibility (e.g. Washington, D.C. <-> Washington DC)
    expect(scoreReadingV2Answer('Washington DC', interactionFor(['Washington, D.C.'])).score).toBe(1);

    // Case sensitivity respected for unit-bearing answers
    const caseSensitiveUnit = { maxScore: 1, acceptableAnswers: ['5 kg'], caseSensitive: true };
    expect(explainReadingV2AnswerMatch('5 KG', caseSensitiveUnit).matched).toBe(false);
    expect(explainReadingV2AnswerMatch('5 kg', caseSensitiveUnit).matched).toBe(true);

    // Ordinal words like "second" do NOT bypass ONE WORD AND/OR A NUMBER for hyphenated keys
    const secondHandRule = { maxScore: 1, acceptableAnswers: ['second-hand'] };
    expect(
      explainReadingV2AnswerMatch('second hand', secondHandRule, { wordLimit: 1, numberAllowance: 'optional' }),
    ).toMatchObject({ matched: false, matchedRule: 'word-limit-exceeded', wordLimitViolated: true });
    expect(
      explainReadingV2AnswerMatch('second-hand', secondHandRule, { wordLimit: 1, numberAllowance: 'optional' }),
    ).toMatchObject({ matched: true });

    // Strictness flags preserved on auto-variants
    const upperPct = { maxScore: 1, acceptableAnswers: ['50 PER CENT'], caseSensitive: true };
    expect(explainReadingV2AnswerMatch('50 per cent', upperPct).matched).toBe(false);
    expect(explainReadingV2AnswerMatch('50 PERCENT', upperPct).matched).toBe(true);

    const strictPunctTime = { maxScore: 1, acceptableAnswers: ['9:30'], punctuationSensitive: true };
    expect(explainReadingV2AnswerMatch('9.30', strictPunctTime).matched).toBe(false);
    expect(explainReadingV2AnswerMatch('9:30', strictPunctTime).matched).toBe(true);
  });
});
