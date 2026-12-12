import { describe, expect, it } from 'vitest';
import {
  analyzeReadingIeltsTokens,
  expandOptionalParentheticals,
  foldUnicodePunctuation,
  normalizeReadingAnswerText,
  normalizeThousandsSeparators,
  satisfiesReadingWordLimit,
  stripAbbreviationPeriods,
  tokenizeReadingIeltsAnswer,
} from './readingV2TextNormalization';

describe('readingV2TextNormalization', () => {
  it('folds Unicode punctuation, smart quotes, dashes, and non-breaking spaces', () => {
    expect(foldUnicodePunctuation('“part–time”\u00A0worker’s')).toBe('"part-time" worker\'s');
    expect(foldUnicodePunctuation('１５００')).toBe('1500');
  });

  it('strips abbreviation periods while preserving decimals, time dots, and emails/domains', () => {
    expect(stripAbbreviationPeriods('Mr. Smith')).toBe('Mr Smith');
    expect(stripAbbreviationPeriods('U.K.')).toBe('UK');
    expect(stripAbbreviationPeriods('9.30a.m.')).toBe('9.30am');
    expect(stripAbbreviationPeriods('3.5')).toBe('3.5');
    expect(stripAbbreviationPeriods('9.30')).toBe('9.30');
    expect(stripAbbreviationPeriods('info@bbc.co.uk')).toBe('info@bbc.co.uk');
  });

  it('normalizes thousands separators while preserving decimals, non-thousands commas, and fractions', () => {
    expect(normalizeThousandsSeparators('1,500')).toBe('1500');
    expect(normalizeThousandsSeparators('£1,500.50')).toBe('£1500.50');
    expect(normalizeThousandsSeparators('2,000,000')).toBe('2000000');
    expect(normalizeThousandsSeparators('3.5')).toBe('3.5');
    expect(normalizeThousandsSeparators('1,5')).toBe('1,5');
    expect(normalizeThousandsSeparators('1/3')).toBe('1/3');
  });

  it('normalizes hyphenated words cleanly as spaces without squashing them together', () => {
    expect(normalizeReadingAnswerText('part-time')).toBe('part time');
    expect(normalizeReadingAnswerText('part time')).toBe('part time');
    expect(normalizeReadingAnswerText('state-of-the-art')).toBe('state of the art');
    expect(normalizeReadingAnswerText('km/h')).toBe('km/h');
    expect(normalizeReadingAnswerText('3.5')).toBe('3.5');
    expect(normalizeReadingAnswerText('1,500', { allowThousandsNormalization: false })).toBe('1,500');
    expect(normalizeReadingAnswerText('Library', { caseSensitive: true })).toBe('Library');
    expect(normalizeReadingAnswerText('part-time!', { punctuationSensitive: true })).toBe('part-time!');
  });

  it('expands Cambridge (optional) parentheticals and caps at 6 optional groups', () => {
    expect(expandOptionalParentheticals('(the) library')).toEqual({
      hasOptional: true,
      variants: ['library', 'the library'],
    });
    expect(expandOptionalParentheticals('bike(s)')).toEqual({
      hasOptional: true,
      variants: ['bike', 'bikes'],
    });
    expect(expandOptionalParentheticals('(a) (small) dog')).toEqual({
      hasOptional: true,
      variants: ['dog', 'small dog', 'a dog', 'a small dog'],
    });
    const sevenOptional = expandOptionalParentheticals('(a) (b) (c) (d) (e) (f) (g) core');
    expect(sevenOptional.variants.length).toBeLessThanOrEqual(64);
  });

  it('counts hyphenated words as 1 word per official IELTS Reading rules', () => {
    expect(tokenizeReadingIeltsAnswer('part-time')).toEqual([{ text: 'part-time', kind: 'word' }]);
    expect(tokenizeReadingIeltsAnswer('state-of-the-art')).toEqual([
      { text: 'state-of-the-art', kind: 'word' },
    ]);
    expect(analyzeReadingIeltsTokens('check-in desk')).toEqual({
      wordCount: 2,
      numberCount: 0,
      numberExpressionCount: 0,
      totalTokens: 2,
    });
    expect(satisfiesReadingWordLimit('state-of-the-art', { wordLimit: 1, numberAllowance: 'none' })).toBe(true);
    expect(satisfiesReadingWordLimit('50%', { wordLimit: 1, numberAllowance: 'optional' })).toBe(true);
    expect(satisfiesReadingWordLimit('50 percent', { wordLimit: 1, numberAllowance: 'optional' })).toBe(true);
    expect(satisfiesReadingWordLimit('50 per cent', { wordLimit: 1, numberAllowance: 'optional' })).toBe(false);
  });
});
