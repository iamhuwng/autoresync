import { describe, expect, it } from 'vitest';
import type { ListeningV2Document } from '../../types/listeningV2.types';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import {
  convertListeningRawScoreToBand,
  gradeListeningV2Submission,
} from './listeningV2Grading.service';
import { buildListeningV2QuestionResults } from './listeningV2ReviewPayload.service';

describe('listeningV2Grading.service', () => {
  it('grades case-insensitively, trims whitespace, and distinguishes exact vs variant matches', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const result = gradeListeningV2Submission(doc, {
      i1: '  harrison  ',
      i3: 'oct',
    });

    const q1 = result.items.find((item) => item.interactionId === 'i1')!;
    const q3 = result.items.find((item) => item.interactionId === 'i3')!;
    expect(q1).toMatchObject({ earnedScore: 1, maxScore: 1, isCorrect: true, matchedRule: 'exact' });
    expect(q3).toMatchObject({ earnedScore: 1, maxScore: 1, isCorrect: true, matchedRule: 'variant' });
  });

  it('supports optional parenthetical words like "(the) library" and "(the) hospitals"', () => {
    const doc = createCanonical40QuestionListeningV2Document();

    const withoutOptional = gradeListeningV2Submission(doc, {
      i8: 'library',
      i40: 'hospitals',
    });
    expect(withoutOptional.items.find((i) => i.interactionId === 'i8')).toMatchObject({
      earnedScore: 1,
      matchedRule: 'optional-word',
    });
    expect(withoutOptional.items.find((i) => i.interactionId === 'i40')).toMatchObject({
      earnedScore: 1,
      matchedRule: 'optional-word',
    });

    const withOptional = gradeListeningV2Submission(doc, {
      i8: 'the library',
      i40: 'the hospitals',
    });
    expect(withOptional.items.find((i) => i.interactionId === 'i8')).toMatchObject({
      earnedScore: 1,
      matchedRule: 'optional-word',
    });
    expect(withOptional.items.find((i) => i.interactionId === 'i40')).toMatchObject({
      earnedScore: 1,
      matchedRule: 'optional-word',
    });
  });

  it('normalizes thousands separators (1,500 == 1500) while preserving decimals, fractions, and units', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const doc: ListeningV2Document = {
      ...base,
      interactions: {
        ...base.interactions,
        // Single-canonical with comma only to test number-format rule directly
        i4: { ...base.interactions.i4!, scoringRule: { acceptedAnswers: ['1,500'] } },
        i37: { ...base.interactions.i37!, scoringRule: { acceptedAnswers: ['1/3'] } },
        i39: { ...base.interactions.i39!, scoringRule: { acceptedAnswers: ['80 km/h'] } },
      },
    };

    const result = gradeListeningV2Submission(doc, {
      i4: '1500',
      i37: '1/3',
      i38: '3.5',
      i39: '80 km/h',
    });

    expect(result.items.find((i) => i.interactionId === 'i4')).toMatchObject({
      earnedScore: 1,
      matchedRule: 'number-format',
    });
    expect(result.items.find((i) => i.interactionId === 'i37')).toMatchObject({
      earnedScore: 1,
      matchedRule: 'exact',
    });
    expect(result.items.find((i) => i.interactionId === 'i38')).toMatchObject({
      earnedScore: 1,
      matchedRule: 'exact',
    });
    expect(result.items.find((i) => i.interactionId === 'i39')).toMatchObject({
      earnedScore: 1,
      matchedRule: 'exact',
    });

    // Decimal mismatch (35 vs 3.5) and fraction mismatch (13 vs 1/3) must NOT match
    const bad = gradeListeningV2Submission(doc, {
      i37: '13',
      i38: '35',
    });
    expect(bad.items.find((i) => i.interactionId === 'i37')?.earnedScore).toBe(0);
    expect(bad.items.find((i) => i.interactionId === 'i38')?.earnedScore).toBe(0);
  });

  it('enforces official IELTS word limits (ONE WORD ONLY rejects 2 words)', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    // g4-note is one-word-only; canonical answer for i31 is 'asphalt'
    const result = gradeListeningV2Submission(doc, {
      i31: 'black asphalt',
    });

    const q31 = result.items.find((i) => i.interactionId === 'i31')!;
    expect(q31).toMatchObject({
      earnedScore: 0,
      isCorrect: false,
      wordLimitViolated: true,
      matchedRule: 'word-limit-exceeded',
    });
  });

  it('handles suffix/prefix optionals like "bike(s)", trailing punctuation, and hyphen/space equivalence', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const doc: ListeningV2Document = {
      ...base,
      interactions: {
        ...base.interactions,
        i31: { ...base.interactions.i31!, scoringRule: { acceptedAnswers: ['bike(s)'] } },
        i32: { ...base.interactions.i32!, scoringRule: { acceptedAnswers: ['part-time'] } },
      },
    };

    const result = gradeListeningV2Submission(doc, {
      i1: 'Harrison.',
      i31: 'bikes',
      i32: 'part time',
    });

    expect(result.items.find((i) => i.interactionId === 'i1')).toMatchObject({
      earnedScore: 1,
      matchedRule: 'exact',
      matchedPattern: 'Harrison',
    });
    expect(result.items.find((i) => i.interactionId === 'i31')).toMatchObject({
      earnedScore: 1,
      matchedRule: 'optional-word',
      matchedPattern: 'bike(s)',
    });
    expect(result.items.find((i) => i.interactionId === 'i32')).toMatchObject({
      earnedScore: 1,
      matchedRule: 'exact',
      matchedPattern: 'part-time',
    });
  });

  it('scores multiple-select order-independently 1-to-1 with partial credit and duplicate protection', () => {
    const doc = createCanonical40QuestionListeningV2Document();

    // Reversed order ['D', 'B'] earns full 2/2 credit
    const fullCredit = gradeListeningV2Submission(doc, { 'i13-14': ['D', 'B'] });
    expect(fullCredit.items.find((i) => i.interactionId === 'i13-14')).toMatchObject({
      displayRange: '13–14',
      earnedScore: 2,
      maxScore: 2,
      isCorrect: true,
      matchedRule: 'exact',
      resolvedStudentDisplay: 'D — Sensory herb garden; B — Outdoor amphitheatre',
      resolvedCorrectDisplay: 'B — Outdoor amphitheatre; D — Sensory herb garden',
    });

    // Partial credit ['D', 'A'] earns 1/2 with matchedRule: 'partial' and deterministic per-slot breakdown
    const partial = gradeListeningV2Submission(doc, { 'i13-14': ['D', 'A'] });
    expect(partial.items.find((i) => i.interactionId === 'i13-14')).toMatchObject({
      earnedScore: 1,
      maxScore: 2,
      isCorrect: false,
      matchedRule: 'partial',
      slotBreakdowns: [
        { questionNumber: 13, score: 0, studentAnswer: 'A', correctAnswer: 'B' },
        { questionNumber: 14, score: 1, studentAnswer: 'D', correctAnswer: 'D' },
      ],
    });
    const partialQuestionResults = buildListeningV2QuestionResults(partial);
    expect(partialQuestionResults).toHaveLength(40);
    expect(partialQuestionResults.reduce((sum, qr) => sum + qr.score, 0)).toBe(partial.correctCount);
    expect(partialQuestionResults.find((qr) => qr.questionNumber === 13)).toMatchObject({
      isCorrect: false,
      score: 0,
      maxScore: 1,
      studentAnswer: 'A',
      correctAnswer: 'B',
    });
    expect(partialQuestionResults.find((qr) => qr.questionNumber === 14)).toMatchObject({
      isCorrect: true,
      score: 1,
      maxScore: 1,
      studentAnswer: 'D',
      correctAnswer: 'D',
    });

    // Duplicate selection ['B', 'B'] earns only 1/2 and records duplicateSelectionCount
    const dup = gradeListeningV2Submission(doc, { 'i13-14': ['B', 'B'] });
    expect(dup.items.find((i) => i.interactionId === 'i13-14')).toMatchObject({
      earnedScore: 1,
      maxScore: 2,
      duplicateSelectionCount: 1,
      matchedRule: 'duplicate-ignored',
    });
  });

  it('scores multi-slot short-answer 1-to-1 per synonym group so two synonyms for item 1 score only 1/2', () => {
    const doc = createCanonical40QuestionListeningV2Document();

    // Canonical groups for i9-10: [['photo ID', 'passport'], ['water bottle', 'bottle']]
    const reversed = gradeListeningV2Submission(doc, {
      'i9-10': ['bottle', 'passport'],
    });
    expect(reversed.items.find((i) => i.interactionId === 'i9-10')).toMatchObject({
      displayRange: '9–10',
      earnedScore: 2,
      maxScore: 2,
      isCorrect: true,
      matchedRule: 'exact',
    });

    // Two synonyms from the SAME group ('photo ID' + 'passport') must score only 1/2
    const synonymGaming = gradeListeningV2Submission(doc, {
      'i9-10': ['photo ID', 'passport'],
    });
    expect(synonymGaming.items.find((i) => i.interactionId === 'i9-10')).toMatchObject({
      earnedScore: 1,
      maxScore: 2,
      isCorrect: false,
      matchedRule: 'partial',
    });

    const duplicated = gradeListeningV2Submission(doc, {
      'i9-10': ['photo ID', 'photo id'],
    });
    expect(duplicated.items.find((i) => i.interactionId === 'i9-10')).toMatchObject({
      earnedScore: 1,
      maxScore: 2,
      duplicateSelectionCount: 1,
      matchedRule: 'duplicate-ignored',
    });

    // Plain string with comma ("1,500") is NOT split on comma in multi-slot short-answer
    const plainComma = gradeListeningV2Submission(doc, {
      'i9-10': '1,500',
    });
    expect(plainComma.items.find((i) => i.interactionId === 'i9-10')?.studentAnswer).toEqual(['1,500']);
  });

  it('resolves letter + full option text for matching, summary-list, flowchart-list, and map labelling', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const result = gradeListeningV2Submission(doc, {
      i15: 'A',
      i18: 'E',
      i26: 'B',
    });

    expect(result.items.find((i) => i.interactionId === 'i15')).toMatchObject({
      earnedScore: 1,
      resolvedStudentDisplay: 'A — North Gate',
      resolvedCorrectDisplay: 'A — North Gate',
    });
    expect(result.items.find((i) => i.interactionId === 'i18')).toMatchObject({
      earnedScore: 0,
      resolvedStudentDisplay: 'E — Manage tool shed inventory',
      resolvedCorrectDisplay: 'A — Maintain trail signage',
    });
    expect(result.items.find((i) => i.interactionId === 'i26')).toMatchObject({
      earnedScore: 1,
      resolvedStudentDisplay: 'B — sample bias',
      resolvedCorrectDisplay: 'B — sample bias',
    });
  });

  it('maps raw scores to official IELTS Listening band scores (including scaled non-40 totals)', () => {
    expect(convertListeningRawScoreToBand(40, 40)).toBe(9.0);
    expect(convertListeningRawScoreToBand(39, 40)).toBe(9.0);
    expect(convertListeningRawScoreToBand(37, 40)).toBe(8.5);
    expect(convertListeningRawScoreToBand(35, 40)).toBe(8.0);
    expect(convertListeningRawScoreToBand(32, 40)).toBe(7.5);
    expect(convertListeningRawScoreToBand(30, 40)).toBe(7.0);
    expect(convertListeningRawScoreToBand(26, 40)).toBe(6.5);
    expect(convertListeningRawScoreToBand(23, 40)).toBe(6.0);
    expect(convertListeningRawScoreToBand(18, 40)).toBe(5.5);
    expect(convertListeningRawScoreToBand(16, 40)).toBe(5.0);
    expect(convertListeningRawScoreToBand(10, 40)).toBe(4.0);
    expect(convertListeningRawScoreToBand(0, 40)).toBe(0);
    // Non-40 practice sets return null instead of a misleading band claim
    expect(convertListeningRawScoreToBand(9, 10)).toBeNull();
    expect(convertListeningRawScoreToBand(3, 4)).toBeNull();
  });
});
