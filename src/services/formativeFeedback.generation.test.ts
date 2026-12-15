import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockGet,
  mockRef,
  mockUpdate,
  mockExecuteGeminiWithKeyRotation,
  mockGetActiveKeyIds,
} = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockRef: vi.fn((_database: unknown, path: string) => ({ path })),
  mockUpdate: vi.fn(),
  mockExecuteGeminiWithKeyRotation: vi.fn(),
  mockGetActiveKeyIds: vi.fn(),
}));

vi.mock('firebase/database', () => ({
  get: (...args: unknown[]) => mockGet(...args),
  ref: (...args: unknown[]) => mockRef(...args),
  update: (...args: unknown[]) => mockUpdate(...args),
}));

vi.mock('./firebase', () => ({
  database: {},
  firestore: {},
}));

vi.mock('./ai/gemini-key-rotation.service', () => ({
  executeGeminiWithKeyRotation: (...args: unknown[]) => mockExecuteGeminiWithKeyRotation(...args),
}));

vi.mock('./api-keys.service', () => ({
  getActiveKeyIds: (...args: unknown[]) => mockGetActiveKeyIds(...args),
}));

vi.mock('../config/env.config', () => ({
  getEnv: () => ({}),
}));

import { generateFormativeFeedback } from './formativeFeedback.service';

const gradingResult = {
  testId: 'test-1',
  studentId: 'student-1',
  totalPoints: 7,
  maxPoints: 10,
  scaledScore: 7.0,
  sectionResults: [],
  questionResults: {
    1: {
      questionNumber: 1,
      isCorrect: false,
      studentAnswer: 'B',
      correctAnswer: 'C',
      pointsEarned: 0,
      pointsMax: 1,
    },
  },
} as any;

const sections = [
  {
    id: 'section-1',
    name: 'Grammar',
    questions: [
      {
        questionNumber: 1,
        questionText: 'Choose the best answer.',
        type: 'mcq-grammar',
        options: ['A', 'B', 'C', 'D'],
        correctAnswer: 'C',
      },
    ],
  },
] as any;

const testMetadata = {
  title: 'THCS Progress Check',
  gradeLevel: 8,
  family: 'thcs',
  type: 'THCS-THPT',
} as const;

const storedFeedback = {
  analysis: { strengths: [], revision: [], critical: [] },
  deterministicFeedback: 'Stored feedback already finalized.',
  generatedAt: 1710921600000,
  resultId: 'result-1',
  generationMode: 'deterministic',
  totalCorrect: 7,
  totalQuestions: 10,
  scaledScore: 7.0,
} as const;

describe('generateFormativeFeedback single-write guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExecuteGeminiWithKeyRotation.mockResolvedValue({
      success: false,
      error: 'Gemini disabled in generation test',
      allKeysExhausted: true,
    });
    mockGetActiveKeyIds.mockResolvedValue([]);
  });

  it('reuses stored feedback without overwriting the result payload', async () => {
    mockGet.mockResolvedValue({
      exists: () => true,
      val: () => storedFeedback,
    });

    const result = await generateFormativeFeedback(
      gradingResult,
      sections,
      testMetadata,
      'result-1',
    );

    expect(result).toEqual({
      saved: true,
      aiApplied: false,
      mode: 'deterministic',
      reusedExisting: true,
    });
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith(
      { path: 'test_results/result-1' },
      expect.objectContaining({
        feedbackGenerationMeta: expect.objectContaining({
          kind: 'thcs',
          lastOutcome: 'reused',
        }),
      }),
    );
  });

  it('bypasses stored deterministic feedback when a force-upgrade is requested, but keeps the old payload if AI upgrade fails', async () => {
    mockGet.mockResolvedValue({
      exists: () => true,
      val: () => storedFeedback,
    });

    const result = await generateFormativeFeedback(
      gradingResult,
      sections,
      testMetadata,
      'result-1',
      { forceAiUpgrade: true },
    );

    expect(result).toEqual({
      saved: true,
      aiApplied: false,
      mode: 'deterministic',
      reusedExisting: true,
      error: 'AI upgrade did not complete. The existing feedback is still being shown.',
      upgradeAttempted: true,
      upgradeApplied: false,
    });
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith(
      { path: 'test_results/result-1' },
      expect.objectContaining({
        feedbackGenerationMeta: expect.objectContaining({
          kind: 'thcs',
          lastOutcome: 'reused',
          lastError: 'AI upgrade did not complete. The existing feedback is still being shown.',
        }),
      }),
    );
  });

  it('dedupes concurrent generation requests for the same result id', async () => {
    let resolveGet: ((value: { exists: () => boolean; val: () => typeof storedFeedback }) => void) | undefined;
    const pendingSnapshot = new Promise<{ exists: () => boolean; val: () => typeof storedFeedback }>((resolve) => {
      resolveGet = resolve;
    });
    mockGet.mockReturnValue(pendingSnapshot);

    const firstRequest = generateFormativeFeedback(
      gradingResult,
      sections,
      testMetadata,
      'result-1',
    );
    const secondRequest = generateFormativeFeedback(
      gradingResult,
      sections,
      testMetadata,
      'result-1',
    );

    resolveGet?.({
      exists: () => true,
      val: () => storedFeedback,
    });

    await expect(Promise.all([firstRequest, secondRequest])).resolves.toEqual([
      {
        saved: true,
        aiApplied: false,
        mode: 'deterministic',
        reusedExisting: true,
      },
      {
        saved: true,
        aiApplied: false,
        mode: 'deterministic',
        reusedExisting: true,
      },
    ]);
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });

  it('reuses stored 40Q IELTS AI feedback with partial valid explanations without triggering an upgrade loop', async () => {
    const fortyQuestionResults: Record<number, any> = {};
    for (let q = 1; q <= 40; q += 1) {
      fortyQuestionResults[q] = {
        questionNumber: q,
        isCorrect: false,
        studentAnswer: 'FALSE',
        correctAnswer: 'TRUE',
        pointsEarned: 0,
        pointsMax: 1,
      };
    }

    const partialValidExplanations: Record<string, string> = {};
    for (const qNum of [1, 4, 8, 14, 19, 28, 36]) {
      partialValidExplanations[String(qNum)] =
        `This IELTS Reading TFNG item tests paraphrase matching in the passage for Q${qNum}. You chose FALSE, which misreads the supporting paragraph clue confirming the claim. Therefore TRUE is correct. Always verify synonyms against the exact passage sentence.`;
    }

    const storedPartialIeltsFeedback = {
      analysis: { strengths: [], revision: [], critical: [] },
      deterministicFeedback: 'Stored 40Q deterministic baseline.',
      generatedAt: 1710921600000,
      resultId: 'ielts-40q-stored',
      generationMode: 'ai',
      aiModel: 'cf/gemma-4-26b-a4b-it',
      totalCorrect: 0,
      totalQuestions: 40,
      scaledScore: 0,
      aiFeedback: {
        summary: 'Band 0.0 diagnostic attempt across three IELTS Reading passages.',
        strengths: 'Completed timed session across all passages.',
        revision: 'Target TFNG paraphrases and paragraph location tracking.',
        critical: 'Manage 20 minutes per passage to avoid rushing.',
      },
      questionExplanations: partialValidExplanations,
      fallbackQuestionExplanations: {},
    };

    mockGet.mockResolvedValue({
      exists: () => true,
      val: () => storedPartialIeltsFeedback,
    });

    const result = await generateFormativeFeedback(
      {
        ...gradingResult,
        totalPoints: 0,
        maxPoints: 40,
        scaledScore: 0,
        questionResults: fortyQuestionResults,
      },
      sections,
      {
        title: 'IELTS Reading 40Q',
        gradeLevel: 12,
        family: 'ielts',
        kind: 'ielts-reading',
        formatKind: 'ielts-reading',
        totalQuestions: 40,
      },
      'ielts-40q-stored',
      { forceAiUpgrade: true },
    );

    expect(result).toEqual({
      saved: true,
      aiApplied: true,
      mode: 'ai',
      reusedExisting: true,
    });
    expect(mockUpdate).toHaveBeenCalledWith(
      { path: 'test_results/ielts-40q-stored' },
      expect.objectContaining({
        feedbackGenerationMeta: expect.objectContaining({
          kind: 'ielts-reading',
          lastOutcome: 'reused',
        }),
      }),
    );
  });
});
