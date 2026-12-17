import { describe, expect, it } from 'vitest';
import { validateInferredAnswerKey, validateParsedAnswerKey } from './answer-key';

describe('answer-key validators', () => {
  it('ignores out-of-range and non-numeric null/invalid entries instead of failing valid in-range parsed answers', () => {
    const result = validateParsedAnswerKey(
      {
        answerKey: {
          note: null,
          '0': null,
          '1': 'TRUE',
          'Q2': 'FALSE',
          '11': null,
          '12': { nested: 'ignored' },
        },
        confidence: 92,
      },
      { startQuestion: 1, endQuestion: 10 },
    );

    expect(result).toEqual({
      ok: true,
      value: {
        answerKey: { 1: 'TRUE', 2: 'FALSE' },
        confidence: 92,
      },
    });
  });

  it('still rejects invalid/null values for in-range parsed questions', () => {
    const result = validateParsedAnswerKey(
      {
        answerKey: { '1': 'TRUE', '2': null },
        confidence: 90,
      },
      { startQuestion: 1, endQuestion: 10 },
    );

    expect(result.ok).toBe(false);
  });

  it('ignores out-of-set null/invalid entries in validateInferredAnswerKey while rejecting invalid expected entries', () => {
    const okResult = validateInferredAnswerKey(
      {
        answerKey: {
          metadata: null,
          '1': 'A',
          'Q2': 'B',
          '99': null,
        },
        confidence: 88,
      },
      [1, 2],
    );
    expect(okResult).toEqual({
      ok: true,
      value: {
        answerKey: { 1: 'A', 2: 'B' },
        confidence: 88,
      },
    });

    const badExpected = validateInferredAnswerKey(
      {
        answerKey: { '1': 'A', '2': null },
      },
      [1, 2],
    );
    expect(badExpected.ok).toBe(false);
  });
});
