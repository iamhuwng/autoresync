import { describe, expect, it } from 'vitest';
import type { ListeningV2Document } from '../../types/listeningV2.types';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import { expandListeningScoringRuleVariants, pruneStaleExcludedAutoVariants } from './listeningV2AnswerVariants';
import {
  explainListeningAnswerMatch,
  gradeListeningV2Submission,
} from './listeningV2Grading.service';
import { hydrateListeningV2Document } from './listeningV2Hydration';
import { normalizeListeningAnswerText } from './listeningV2TextNormalization';
import { validateListeningV2Document } from './listeningV2Validation.service';

describe('Listening V2 Phase 0 normalization fixes', () => {
  it('normalizes decimal + thousands, smart quotes/dashes, full-width Unicode, and abbreviation dots symmetrically', () => {
    // Decimal + thousands (`£1,500.50` == `£1500.50`)
    expect(normalizeListeningAnswerText('£1,500.50')).toBe('£1500.50');
    expect(normalizeListeningAnswerText('1,250.75')).toBe('1250.75');

    // Smart apostrophes, curly quotes, en/em dashes, NBSP, full-width NFKC
    expect(normalizeListeningAnswerText('Mum\u2019s')).toBe("mum's");
    expect(normalizeListeningAnswerText('10\u201315')).toBe('10-15');
    expect(normalizeListeningAnswerText('part\u2014time')).toBe('part time');
    expect(normalizeListeningAnswerText('\uFF11\uFF15\uFF10\uFF10')).toBe('1500');

    // Symmetric abbreviation period stripping without breaking decimals or emails/domains
    expect(normalizeListeningAnswerText('Mr. Smith')).toBe('mr smith');
    expect(normalizeListeningAnswerText('U.K.')).toBe('uk');
    expect(normalizeListeningAnswerText('U.S.A.')).toBe('usa');
    expect(normalizeListeningAnswerText('9:30 a.m.')).toBe('9:30 am');
    expect(normalizeListeningAnswerText('09.30a.m.')).toBe('09.30am');
    expect(normalizeListeningAnswerText('3.5')).toBe('3.5');
    expect(normalizeListeningAnswerText('9.30')).toBe('9.30');
    expect(normalizeListeningAnswerText('info@bbc.co.uk')).toBe('info@bbc.co.uk');
    expect(normalizeListeningAnswerText('info@x.co.uk')).toBe('info@x.co.uk');
    expect(normalizeListeningAnswerText('x.co.uk')).toBe('x.co.uk');
  });

  it('preserves contact punctuation and malformed comma groups during text normalization', () => {
    expect(normalizeListeningAnswerText('first-last@my-site.co.uk')).toBe('first-last@my-site.co.uk');
    expect(normalizeListeningAnswerText('Visit my-site.co.uk. today')).toBe('visit my-site.co.uk. today');
    expect(normalizeListeningAnswerText('12,34,567')).toBe('12,34,567');
    expect(normalizeListeningAnswerText('15.1,500')).toBe('15.1,500');
    expect(normalizeListeningAnswerText('£1,234,567.89')).toBe('£1234567.89');
  });
});

describe('Listening V2 Phase 2 key-driven IELTS auto-variants & explainListeningAnswerMatch', () => {
  it('expands dates into natural IELTS forms while rejecting ambiguous numeric slash dates', () => {
    const rule = { acceptedAnswers: ['10 September'] };
    const expanded = expandListeningScoringRuleVariants(rule);
    expect(expanded.detectedCategories).toContain('date');

    for (const valid of [
      '10 September',
      '10th September',
      'September 10',
      'September 10th',
      '10 Sept',
      '10 Sep',
      '10th of September',
      '10 Sept.',
    ]) {
      expect(explainListeningAnswerMatch(valid, rule).matched).toBe(true);
    }

    expect(explainListeningAnswerMatch('10/9', rule).matched).toBe(false);
    expect(explainListeningAnswerMatch('09/10', rule).matched).toBe(false);
    expect(explainListeningAnswerMatch('11 September', rule).matched).toBe(false);

    // Date with comma + year
    const datedYear = { acceptedAnswers: ['10 September, 2024'] };
    expect(explainListeningAnswerMatch('September 10, 2024', datedYear).matched).toBe(true);
    expect(explainListeningAnswerMatch('10th September 2024', datedYear).matched).toBe(true);
  });

  it('expands times while keeping bare 9.30 decimal-only', () => {
    const timeRule = { acceptedAnswers: ['9:30 am'] };
    expect(expandListeningScoringRuleVariants(timeRule).detectedCategories).toContain('time');

    for (const valid of ['9:30 am', '9.30 am', '9.30am', '9:30am', '09:30 am', '9:30 a.m.']) {
      expect(explainListeningAnswerMatch(valid, timeRule).matched).toBe(true);
    }
    expect(explainListeningAnswerMatch('9:30 pm', timeRule).matched).toBe(false);

    // Explicit colon without am/pm still allows dot separator
    expect(explainListeningAnswerMatch('9.30', { acceptedAnswers: ['9:30'] }).matched).toBe(true);

    // Bare `9.30` (without am/pm or colon) stays decimal-only
    const decimalRule = { acceptedAnswers: ['9.30'] };
    expect(expandListeningScoringRuleVariants(decimalRule).detectedCategories).not.toContain('time');
    expect(explainListeningAnswerMatch('9:30', decimalRule).matched).toBe(false);
  });

  it('expands currency forms without ever crossing currency symbols', () => {
    const rule = { acceptedAnswers: ['£15.50'] };
    expect(expandListeningScoringRuleVariants(rule).detectedCategories).toContain('currency');

    expect(explainListeningAnswerMatch('£15.50', rule).matched).toBe(true);
    expect(explainListeningAnswerMatch('15.50', rule).matched).toBe(true);
    expect(explainListeningAnswerMatch('£15.5', rule).matched).toBe(true);
    expect(explainListeningAnswerMatch('15.5', rule).matched).toBe(true);
    expect(explainListeningAnswerMatch('$15.50', rule).matched).toBe(false);
    expect(explainListeningAnswerMatch('£1550', rule).matched).toBe(false);

    // Decimal + thousands currency
    const thousandsCurrency = { acceptedAnswers: ['£1,500.50'] };
    expect(explainListeningAnswerMatch('£1500.50', thousandsCurrency).matched).toBe(true);
    expect(explainListeningAnswerMatch('1500.5', thousandsCurrency).matched).toBe(true);
    expect(explainListeningAnswerMatch('$1,500.50', thousandsCurrency).matched).toBe(false);
  });

  it('expands phone numbers and postcodes while preserving leading zeros', () => {
    const phoneRule = { acceptedAnswers: ['020 7946 0958'] };
    expect(expandListeningScoringRuleVariants(phoneRule).detectedCategories).toContain('phone');

    expect(explainListeningAnswerMatch('02079460958', phoneRule).matched).toBe(true);
    expect(explainListeningAnswerMatch('020-7946-0958', phoneRule).matched).toBe(true);
    // Dropping leading zero must NOT match
    expect(explainListeningAnswerMatch('2079460958', phoneRule).matched).toBe(false);

    const postcodeRule = { acceptedAnswers: ['SW1A 1AA'] };
    expect(expandListeningScoringRuleVariants(postcodeRule).detectedCategories).toContain('postcode');
    expect(explainListeningAnswerMatch('SW1A1AA', postcodeRule).matched).toBe(true);
    expect(explainListeningAnswerMatch('sw1a 1aa', postcodeRule).matched).toBe(true);
  });

  it('expands UK/US spelling pairs and small number words, respecting excludedAutoVariants and hydration', () => {
    const spellingRule = { acceptedAnswers: ['sports centre'] };
    expect(expandListeningScoringRuleVariants(spellingRule).detectedCategories).toContain('spelling');
    expect(explainListeningAnswerMatch('sports center', spellingRule)).toMatchObject({
      matched: true,
      autoVariantCategory: 'spelling',
    });

    // Multi-word UK/US swap
    expect(
      explainListeningAnswerMatch('local theater center', { acceptedAnswers: ['local theatre centre'] }).matched,
    ).toBe(true);

    // Opt-out via excludedAutoVariants blocks the specific variant in both explain & grader
    const optedOut = { acceptedAnswers: ['colour'], excludedAutoVariants: ['color'] };
    expect(explainListeningAnswerMatch('color', optedOut).matched).toBe(false);
    expect(explainListeningAnswerMatch('colour', optedOut).matched).toBe(true);

    // Small number words & ordinals
    expect(explainListeningAnswerMatch('two weeks', { acceptedAnswers: ['2 weeks'] }).matched).toBe(true);
    expect(explainListeningAnswerMatch('1st floor', { acceptedAnswers: ['first floor'] }).matched).toBe(true);

    // End-to-end grader + RTDB hydration + word-limit non-blocker parity
    const base = createCanonical40QuestionListeningV2Document();
    const customDoc: ListeningV2Document = {
      ...base,
      interactions: {
        ...base.interactions,
        i1: {
          ...base.interactions.i1!,
          scoringRule: {
            acceptedAnswers: ['10 September'],
            excludedAutoVariants: ['10 Sep'],
          },
        },
        i4: {
          ...base.interactions.i4!,
          scoringRule: {
            acceptedAnswers: ['£1,500.50'],
          },
        },
      },
    };

    // Simulate RTDB object-map conversion on excludedAutoVariants
    const rtdbRaw = structuredClone(customDoc) as unknown as {
      interactions: Record<string, { scoringRule: { excludedAutoVariants?: unknown } }>;
    };
    rtdbRaw.interactions.i1!.scoringRule.excludedAutoVariants = { '0': '10 Sep' };
    const hydrated = hydrateListeningV2Document(rtdbRaw as unknown as ListeningV2Document);
    expect(hydrated.interactions.i1!.scoringRule.excludedAutoVariants).toEqual(['10 Sep']);

    const gradedPass = gradeListeningV2Submission(hydrated, { i1: 'September 10th', i4: '1500.5' });
    expect(gradedPass.items.find((i) => i.interactionId === 'i1')?.isCorrect).toBe(true);
    expect(gradedPass.items.find((i) => i.interactionId === 'i4')?.isCorrect).toBe(true);

    const gradedExcluded = gradeListeningV2Submission(hydrated, { i1: '10 Sep' });
    expect(gradedExcluded.items.find((i) => i.interactionId === 'i1')?.isCorrect).toBe(false);

    // Auto-generated variants (like "10th of September" = 3 tokens) are accept-only for publish
    // validation (teacher key "10 September" stays valid), AND student submissions still respect
    // the group's word-limit rule (so "10th of September" is rejected under one-word-and-or-number).
    const report = validateListeningV2Document(hydrated);
    const i1Blockers = report.blockers.filter((b) => b.interactionId === 'i1');
    expect(i1Blockers).toEqual([]);

    const gradedOverLimit = gradeListeningV2Submission(hydrated, { i1: '10th of September' });
    expect(gradedOverLimit.items.find((i) => i.interactionId === 'i1')).toMatchObject({
      isCorrect: false,
      matchedRule: 'word-limit-exceeded',
    });
    expect(
      explainListeningAnswerMatch('10th of September', { acceptedAnswers: ['10 September'] }, 'one-word-and-or-number'),
    ).toMatchObject({ matched: false, matchedRule: 'word-limit-exceeded' });
    expect(
      expandListeningScoringRuleVariants({ acceptedAnswers: ['10 September'] }, 'one-word-and-or-number')
        .autoVariants.some((v) => v.text === '10th of September'),
    ).toBe(false);
  });

  it('guards Sol review edge cases: emails, homographs, compound numbers, malformed exclusions, strict casing, invalid dates/year ranges, and currency precision', () => {
    // Email domain never corrupted
    expect(explainListeningAnswerMatch('info@xcouk', { acceptedAnswers: ['info@x.co.uk'] }).matched).toBe(false);

    // Meaning-changing homograph `check`/`cheque` is NOT swapped
    expect(explainListeningAnswerMatch('safety cheque', { acceptedAnswers: ['safety check'] }).matched).toBe(false);

    // Compound numbers never mangle `one hundred` into `one 100` / `1 100` or `twenty five` into `20 five`
    expect(explainListeningAnswerMatch('100', { acceptedAnswers: ['one hundred'] }).matched).toBe(true);
    expect(explainListeningAnswerMatch('one 100', { acceptedAnswers: ['one hundred'] }).matched).toBe(false);
    expect(explainListeningAnswerMatch('1 100', { acceptedAnswers: ['one hundred'] }).matched).toBe(false);
    expect(explainListeningAnswerMatch('20 five', { acceptedAnswers: ['twenty five'] }).matched).toBe(false);

    // Malformed non-string excludedAutoVariants never crashes hydration or grading
    const malformedRule = {
      acceptedAnswers: ['colour'],
      excludedAutoVariants: [42 as unknown as string],
    };
    expect(explainListeningAnswerMatch('color', malformedRule).matched).toBe(true);
    const base = createCanonical40QuestionListeningV2Document();
    const rawWithBadExcl = structuredClone(base) as unknown as {
      interactions: Record<string, { scoringRule: { excludedAutoVariants?: unknown } }>;
    };
    rawWithBadExcl.interactions.i1!.scoringRule.excludedAutoVariants = { '0': 42 };
    const hydratedClean = hydrateListeningV2Document(rawWithBadExcl as unknown as ListeningV2Document);
    expect(hydratedClean.interactions.i1!.scoringRule.excludedAutoVariants).toBeUndefined();

    // Case-sensitive keys preserve teacher casing for month, meridiem, and postcode
    const strictDate = { acceptedAnswers: ['10 september'], caseSensitive: true };
    expect(explainListeningAnswerMatch('september 10', strictDate).matched).toBe(true);
    expect(explainListeningAnswerMatch('September 10', strictDate).matched).toBe(false);

    const strictTime = { acceptedAnswers: ['9:30 AM'], caseSensitive: true };
    expect(explainListeningAnswerMatch('9.30 AM', strictTime).matched).toBe(true);
    expect(explainListeningAnswerMatch('9.30 am', strictTime).matched).toBe(false);

    const strictPostcode = { acceptedAnswers: ['sw1a 1aa'], caseSensitive: true };
    expect(explainListeningAnswerMatch('sw1a1aa', strictPostcode).matched).toBe(true);
    expect(explainListeningAnswerMatch('SW1A1AA', strictPostcode).matched).toBe(false);

    // Invalid calendar dates & year ranges produce zero bogus auto-variants
    expect(expandListeningScoringRuleVariants({ acceptedAnswers: ['29 Feb 2023'] }).autoVariants).toEqual([]);
    expect(expandListeningScoringRuleVariants({ acceptedAnswers: ['31 April'] }).autoVariants).toEqual([]);
    expect(expandListeningScoringRuleVariants({ acceptedAnswers: ['2019-2020'] }).autoVariants).toEqual([]);
    expect(explainListeningAnswerMatch('20192020', { acceptedAnswers: ['2019-2020'] }).matched).toBe(false);

    // Attached dotted meridiem and single-decimal currency precision
    expect(explainListeningAnswerMatch('09.30a.m.', { acceptedAnswers: ['9:30 a.m.'] }).matched).toBe(true);
    expect(explainListeningAnswerMatch('£15.50', { acceptedAnswers: ['£15.5'] }).matched).toBe(true);
    expect(explainListeningAnswerMatch('15.50', { acceptedAnswers: ['£15.5'] }).matched).toBe(true);
  });

  it('honors strict case and the word limit with attached dotted meridiems', () => {
    const rule = { acceptedAnswers: ['9:30AM'], caseSensitive: true };
    for (const valid of ['09.30A.M.', '09.30A.M', '09.30A.M.,', '09:30AM']) {
      expect(explainListeningAnswerMatch(valid, rule, 'number-only').matched).toBe(true);
    }
    for (const invalid of ['09.30A.m.', '09.30a.m.', '09.30 A.M.']) {
      expect(explainListeningAnswerMatch(invalid, rule, 'number-only').matched).toBe(false);
    }
  });

  it('keeps malformed dates, year spans and meaning-changing homographs out of auto-acceptance', () => {
    expect(expandListeningScoringRuleVariants({ acceptedAnswers: ['30 February'] }).autoVariants).toEqual([]);
    expect(expandListeningScoringRuleVariants({ acceptedAnswers: ['10st September'] }).autoVariants).toEqual([]);
    expect(explainListeningAnswerMatch('September 10TH', {
      acceptedAnswers: ['10TH September'],
      caseSensitive: true,
    }).matched).toBe(true);
    expect(explainListeningAnswerMatch('18991900', { acceptedAnswers: ['1899-1900'] }).matched).toBe(false);
    expect(explainListeningAnswerMatch('tyre', { acceptedAnswers: ['tire'] }).matched).toBe(false);
    expect(explainListeningAnswerMatch('parking metre', { acceptedAnswers: ['parking meter'] }).matched).toBe(false);
    expect(explainListeningAnswerMatch('computer programme', { acceptedAnswers: ['computer program'] }).matched).toBe(false);
    expect(explainListeningAnswerMatch('a hundred', { acceptedAnswers: ['100'] }).matched).toBe(true);
  });

  it('exposes and retains an exclusion for a variant that is explicit in another multi-slot pool', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const interaction = base.interactions['i9-10']!;
    const scoringRule = {
      acceptedAnswers: [],
      acceptedAnswerGroups: [['colour'], ['color', 'shade']],
    };
    const wordLimit = base.taskGroups[interaction.taskGroupId]!.wordLimitRule;
    const active = expandListeningScoringRuleVariants(scoringRule, wordLimit);
    expect(active.autoVariants).toContainEqual({
      text: 'color', category: 'spelling', sourcePattern: 'colour', excluded: false,
    });

    const excluded = { ...scoringRule, excludedAutoVariants: ['color'] };
    expect(pruneStaleExcludedAutoVariants(excluded)).toBe(excluded);
    const score = (rule: typeof scoringRule) => gradeListeningV2Submission({
      ...base,
      interactions: { ...base.interactions, 'i9-10': { ...interaction, scoringRule: rule } },
    }, { 'i9-10': ['color', 'shade'] }).items.find((item) => item.interactionId === 'i9-10')?.earnedScore;
    expect(score(scoringRule)).toBe(2);
    expect(score(excluded)).toBe(1);
    expect(explainListeningAnswerMatch('color', excluded).matched).toBe(true);
  });

  it('filters multi-slot variants against the group word limit in preview and grading', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const interaction = base.interactions['i9-10']!;
    const scoringRule = { acceptedAnswers: [], acceptedAnswerGroups: [['10 September'], ['bottle']] };
    const wordLimitRule = 'one-word-and-or-number';
    const doc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        [interaction.taskGroupId]: { ...base.taskGroups[interaction.taskGroupId]!, wordLimitRule },
      },
      interactions: { ...base.interactions, 'i9-10': { ...interaction, scoringRule } },
    };
    expect(expandListeningScoringRuleVariants(scoringRule, wordLimitRule).autoVariants)
      .not.toContainEqual(expect.objectContaining({ text: '10th of September' }));
    expect(gradeListeningV2Submission(doc, {
      'i9-10': ['10th of September', 'bottle'],
    }).items.find((item) => item.interactionId === 'i9-10')).toMatchObject({
      earnedScore: 1,
      wordLimitViolated: true,
    });
  });
});
