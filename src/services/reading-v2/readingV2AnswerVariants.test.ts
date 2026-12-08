import { describe, expect, it } from 'vitest';
import type { ReadingV2ScoringRule } from '../../types/readingV2.types';
import {
  expandReadingScoringRuleVariants,
  pruneStaleExcludedAutoVariants,
} from './readingV2AnswerVariants';

const rule = (
  acceptableAnswers: readonly string[],
  extra: Partial<ReadingV2ScoringRule> = {},
): ReadingV2ScoringRule => ({
  maxScore: 1,
  acceptableAnswers,
  ...extra,
});

describe('readingV2AnswerVariants', () => {
  it('expands unambiguous UK/US spelling pairs', () => {
    const expanded = expandReadingScoringRuleVariants(rule(['colour centre']));
    const texts = expanded.autoVariants.map((v) => v.text);
    expect(expanded.detectedCategories).toContain('spelling');
    expect(texts).toContain('color centre');
    expect(texts).toContain('colour center');
    expect(texts).toContain('color center');
  });

  it('expands number words and ordinals while guarding compound numbers', () => {
    const simple = expandReadingScoringRuleVariants(rule(['15']));
    expect(simple.autoVariants.map((v) => v.text)).toContain('fifteen');
    expect(simple.detectedCategories).toContain('number');

    const ordinal = expandReadingScoringRuleVariants(rule(['1st floor']));
    expect(ordinal.autoVariants.map((v) => v.text)).toContain('first floor');

    const compound = expandReadingScoringRuleVariants(rule(['twenty five']));
    expect(compound.autoVariants.map((v) => v.text)).not.toContain('20 five');
  });

  it('expands date, currency, time, and percentage variants', () => {
    const date = expandReadingScoringRuleVariants(rule(['10 September']));
    expect(date.detectedCategories).toContain('date');
    expect(date.autoVariants.map((v) => v.text)).toEqual(
      expect.arrayContaining(['10th September', 'September 10', '10 Sept']),
    );

    const currency = expandReadingScoringRuleVariants(rule(['£15.50']));
    expect(currency.detectedCategories).toContain('currency');
    expect(currency.autoVariants.map((v) => v.text)).toEqual(
      expect.arrayContaining(['£15.5', '15.50', '15.5']),
    );

    const time = expandReadingScoringRuleVariants(rule(['9:30am']));
    expect(time.detectedCategories).toContain('time');
    expect(time.autoVariants.map((v) => v.text)).toEqual(
      expect.arrayContaining(['9.30 am', '09:30 am']),
    );

    const pct = expandReadingScoringRuleVariants(rule(['50%']));
    expect(pct.detectedCategories).toContain('percentage');
    expect(pct.autoVariants.map((v) => v.text)).toEqual(
      expect.arrayContaining(['50 percent', '50 per cent']),
    );
  });

  it('filters auto-variants against wordLimitContext so auto-variants never bypass word limits', () => {
    const oneWordOnly = expandReadingScoringRuleVariants(rule(['50%']), {
      wordLimit: 1,
      numberAllowance: 'none',
    });
    expect(oneWordOnly.autoVariants).toEqual([]);

    const oneWordOrNum = expandReadingScoringRuleVariants(rule(['50%']), {
      wordLimit: 1,
      numberAllowance: 'optional',
    });
    expect(oneWordOrNum.autoVariants.map((v) => v.text)).toEqual(['50 percent']);
  });

  it('deliberately omits Listening Part 1 phone and postcode auto-variants', () => {
    expect(expandReadingScoringRuleVariants(rule(['020 7946 0958'])).autoVariants).toEqual([]);
    expect(expandReadingScoringRuleVariants(rule(['SW1A 1AA'])).autoVariants).toEqual([]);
  });

  it('prunes stale excludedAutoVariants when the key changes', () => {
    const initial = rule(['£15.50'], { excludedAutoVariants: ['15.50', 'stale-entry'] });
    const pruned = pruneStaleExcludedAutoVariants(initial);
    expect(pruned.excludedAutoVariants).toEqual(['15.50']);

    const changedKey = pruneStaleExcludedAutoVariants(
      rule(['£20.00'], { excludedAutoVariants: ['15.50'] }),
    );
    expect(changedKey.excludedAutoVariants).toBeUndefined();
  });
});
