/**
 * Unit tests for THCS Writing Grading Service (Phase 2 — Task 6.5)
 * Tests the two-tier grading pipeline: Tier 1 (string similarity) → Tier 2 (AI LLM)
 *
 * We test the EXPORTED utility functions and internal logic via the public API.
 * AI service is mocked to avoid real API calls.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockCreateTrustedNotification = vi.hoisted(() => vi.fn());
const mockMintResultHandle = vi.hoisted(() => vi.fn());

// ═══════════════════════════════════════════════════════════════
// We need to mock Firebase and AI service BEFORE importing the service
// ═══════════════════════════════════════════════════════════════

// Mock Firebase
vi.mock('firebase/database', () => ({
    ref: vi.fn(() => ({})),
    update: vi.fn(() => Promise.resolve()),
}));
vi.mock('./firebase', () => ({
    database: {},
}));
vi.mock('./notificationProducerClient', () => ({
    createTrustedNotification: mockCreateTrustedNotification,
}));

vi.mock('./resultHandleClient', async () => {
    const actual = await vi.importActual<typeof import('./resultHandleClient')>('./resultHandleClient');
    return {
        ...actual,
        mintResultHandle: (...args: unknown[]) => mockMintResultHandle(...args),
    };
});

// Mock AI service — we control when AI "works" vs "fails"
const mockGradeWritingAnswer = vi.fn();
vi.mock('./ai-port', () => ({
    runWritingGrade: (...args: unknown[]) => mockGradeWritingAnswer(...args),
}));

// Mock normalizeAnswer from auto-marking (it's a real dependency, but we re-export it)
vi.mock('./thcsAutoMarking.service', () => ({
    normalizeAnswer: (s: string) => s.toLowerCase().trim().replace(/\s+/g, ' '),
}));

// ═══════════════════════════════════════════════════════════════
// Now import the module under test
// ═══════════════════════════════════════════════════════════════

// We need to test internal functions, so we import the module and
// use the __esModule trick to access non-exported functions.
// For the exported `gradeWritingQuestions`, we test end-to-end.
//
// Since `gradeOneWritingAnswer` and similarity functions are NOT exported,
// we test them indirectly through `gradeWritingQuestions`.
// However, `gradeWritingQuestions` needs full RTDB context. So we also
// create a parallel test by dynamically importing the file.

import { gradePendingWritingResultsInMemory } from './thcsWritingGrading.service';
import type { THCSSection, THCSGradingResult, WritingGradingTier } from '../types/thcs-test.types';

// ═══════════════════════════════════════════════════════════════
// Test Helpers
// ═══════════════════════════════════════════════════════════════

function makeWritingSection(questions: Array<{
    questionNumber: number;
    type: 'sentence-rewrite' | 'sentence-rewrite-keyword';
    originalSentence: string;
    modelAnswers: string[];
    autoGradeWriting: boolean;
    sentenceStarter?: string;
    keyword?: string;
}>): THCSSection {
    return {
        id: 'section-writing',
        name: 'PART E: WRITING',
        order: 0,
        totalPoints: questions.length,
        pointMode: 'auto',
        instructionText: 'Rewrite each sentence.',
        isCustomInstruction: false,
        layout: 'single-column',
        questions: questions.map(q => ({
            id: `q-${q.questionNumber}`,
            questionNumber: q.questionNumber,
            type: q.type,
            questionText: q.originalSentence,
            options: ['', '', '', ''] as [string, string, string, string],
            correctAnswer: 'A' as const,
            originalSentence: q.originalSentence,
            modelAnswers: q.modelAnswers,
            autoGradeWriting: q.autoGradeWriting,
            sentenceStarter: q.sentenceStarter,
            keyword: q.keyword,
        })),
    };
}

function makeGradingResult(
    studentAnswers: Record<number, string>,
    pointsMax: number = 1,
): THCSGradingResult {
    const questionResults: Record<number, any> = {};
    for (const [qNumStr, answer] of Object.entries(studentAnswers)) {
        const qNum = parseInt(qNumStr);
        questionResults[qNum] = {
            questionNumber: qNum,
            isCorrect: false,
            studentAnswer: answer,
            correctAnswer: undefined,
            pointsEarned: 0,
            pointsMax,
            writingResult: {
                studentAnswer: answer,
                modelAnswers: [],
                gradingTier: 'pending' as WritingGradingTier,
            },
        };
    }
    return {
        testId: 'test-writing-1',
        studentId: 'student-1',
        totalPoints: 0,
        maxPoints: Object.keys(studentAnswers).length * pointsMax,
        scaledScore: 0,
        sectionResults: [],
        questionResults,
        gradedAt: Date.now(),
        gradingStatus: 'auto-graded',
    };
}

// ═══════════════════════════════════════════════════════════════
// Tests
// ═══════════════════════════════════════════════════════════════

describe('gradePendingWritingResultsInMemory', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('strips sentence starters using normalized text without chopping characters mid-word', async () => {
        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She has been living here for five years.',
            modelAnswers: ['living here for five years'],
            autoGradeWriting: true,
            sentenceStarter: 'She  has   been',
        }])];
        const result = makeGradingResult({ 1: 'She has   been living here for five years.' });

        const graded = await gradePendingWritingResultsInMemory(result, sections);
        expect(mockGradeWritingAnswer).not.toHaveBeenCalled();
        expect(graded.questionResults[1]?.writingResult?.gradingTier).toBe('auto-correct');
        expect(graded.questionResults[1]?.pointsEarned).toBe(1);
    });

    it('does not auto-correct sentence-rewrite-keyword in Tier 1 when required keyword is missing despite >=80% similarity', async () => {
        mockGradeWritingAnswer.mockResolvedValueOnce({
            ok: true,
            data: { score: 35, feedback: 'Missing required keyword "enough".' },
        });
        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite-keyword',
            originalSentence: 'It is too cold to swim.',
            modelAnswers: ['It is not warm enough to swim in the river today.'],
            autoGradeWriting: true,
            keyword: 'enough',
        }])];
        const result = makeGradingResult({ 1: 'It is not warm to swim in the river today.' });

        const graded = await gradePendingWritingResultsInMemory(result, sections);
        expect(mockGradeWritingAnswer).toHaveBeenCalledTimes(1);
        expect(mockGradeWritingAnswer.mock.calls[0]?.[0]).toMatchObject({ keyword: 'enough' });
        expect(graded.questionResults[1]?.writingResult?.gradingTier).toBe('ai-incorrect');
        expect(graded.questionResults[1]?.pointsEarned).toBe(0);
    });

    it('grades Tier 1 and Tier 2 writing questions in memory, recalculates totals/sections, and performs zero RTDB writes', async () => {
        const { update } = await import('firebase/database');
        mockGradeWritingAnswer.mockResolvedValue({
            ok: true,
            data: { score: 88, feedback: 'Accurate rewrite preserving the original meaning.' },
            meta: { model: 'groq/qwen3.8-27b', attempts: 1 },
        });

        const sections: THCSSection[] = [
            {
                id: 'section-mcq',
                name: 'PART A: MCQ',
                order: 0,
                totalPoints: 2,
                pointMode: 'auto',
                instructionText: 'Choose A, B, C, or D.',
                isCustomInstruction: false,
                layout: 'single-column',
                questions: [{
                    id: 'q-1',
                    questionNumber: 1,
                    type: 'mcq-grammar',
                    questionText: 'Q1',
                    options: ['A', 'B', 'C', 'D'],
                    correctAnswer: 'A',
                }],
            },
            makeWritingSection([
                {
                    questionNumber: 2,
                    type: 'sentence-rewrite',
                    originalSentence: 'She is very beautiful.',
                    modelAnswers: ['She is very pretty.'],
                    autoGradeWriting: true,
                },
                {
                    questionNumber: 3,
                    type: 'sentence-rewrite-keyword',
                    originalSentence: 'It is too cold to swim.',
                    modelAnswers: ['It is not warm enough to swim.'],
                    autoGradeWriting: true,
                    keyword: 'enough',
                },
            ]),
        ];

        const initial: THCSGradingResult = {
            testId: 'thcs-practice-1',
            studentId: 'student-1',
            totalPoints: 2,
            maxPoints: 4,
            scaledScore: 5,
            sectionResults: [],
            questionResults: {
                1: {
                    questionNumber: 1,
                    isCorrect: true,
                    studentAnswer: 'A',
                    correctAnswer: 'A',
                    pointsEarned: 2,
                    pointsMax: 2,
                },
                2: {
                    questionNumber: 2,
                    isCorrect: false,
                    studentAnswer: 'She is very pretty.',
                    correctAnswer: undefined,
                    pointsEarned: 0,
                    pointsMax: 1,
                    writingResult: {
                        studentAnswer: 'She is very pretty.',
                        modelAnswers: ['She is very pretty.'],
                        gradingTier: 'pending',
                    },
                },
                3: {
                    questionNumber: 3,
                    isCorrect: false,
                    studentAnswer: 'The weather is not warm enough for swimming.',
                    correctAnswer: undefined,
                    pointsEarned: 0,
                    pointsMax: 1,
                    writingResult: {
                        studentAnswer: 'The weather is not warm enough for swimming.',
                        modelAnswers: ['It is not warm enough to swim.'],
                        gradingTier: 'pending',
                    },
                },
            },
            gradedAt: 1_700_000_000_000,
            gradingStatus: 'auto-graded',
        };

        const graded = await gradePendingWritingResultsInMemory(initial, sections);

        // Zero legacy game_sessions RTDB writes
        expect(update).not.toHaveBeenCalled();
        expect(mockCreateTrustedNotification).not.toHaveBeenCalled();
        expect(mockGradeWritingAnswer).toHaveBeenCalledTimes(1);

        // Both Q2 (Tier 1 auto-correct) and Q3 (Tier 2 ai-correct) earn full marks
        expect(graded.questionResults[2]!.isCorrect).toBe(true);
        expect(graded.questionResults[2]!.pointsEarned).toBe(1);
        expect(graded.questionResults[2]!.writingResult?.gradingTier).toBe('auto-correct');
        expect('aiFeedback' in (graded.questionResults[2]!.writingResult || {})).toBe(false);

        expect(graded.questionResults[3]!.isCorrect).toBe(true);
        expect(graded.questionResults[3]!.pointsEarned).toBe(1);
        expect(graded.questionResults[3]!.writingResult).toEqual({
            studentAnswer: 'The weather is not warm enough for swimming.',
            modelAnswers: ['It is not warm enough to swim.'],
            gradingTier: 'ai-correct',
            aiScore: 88,
            aiFeedback: 'Accurate rewrite preserving the original meaning.',
        });

        // Recalculated totals, section breakdown, and gradingStatus
        expect(graded.totalPoints).toBe(4);
        expect(graded.maxPoints).toBe(4);
        expect(graded.scaledScore).toBe(10);
        expect(graded.gradingStatus).toBe('fully-graded');
        expect(graded.sectionResults).toHaveLength(2);
        expect(graded.sectionResults[1]!.correctCount).toBe(2);
        expect(graded.sectionResults[1]!.pointsEarned).toBe(2);
        expect(graded.sectionResults[1]!.intentBreakdown['sentence-rewrite']).toEqual({ correct: 1, total: 1 });
        expect(graded.sectionResults[1]!.intentBreakdown['sentence-rewrite-keyword']).toEqual({ correct: 1, total: 1 });
    });

    it('keeps gradingStatus auto-graded when a writing question falls back to teacher-review or has autoGradeWriting disabled', async () => {
        const { update } = await import('firebase/database');
        mockGradeWritingAnswer.mockRejectedValue(new Error('gateway timeout'));

        const sections = [makeWritingSection([
            {
                questionNumber: 1,
                type: 'sentence-rewrite',
                originalSentence: 'She is very beautiful.',
                modelAnswers: ['She is very pretty indeed.'],
                autoGradeWriting: true,
            },
            {
                questionNumber: 2,
                type: 'sentence-rewrite',
                originalSentence: 'He works hard.',
                modelAnswers: ['He is a hard worker.'],
                autoGradeWriting: false,
            },
        ])];

        const initial = makeGradingResult({
            1: 'She is very attractive indeed.',
            2: 'He is a hard worker.',
        });

        const graded = await gradePendingWritingResultsInMemory(initial, sections);

        expect(update).not.toHaveBeenCalled();
        expect(graded.questionResults[1]!.writingResult?.gradingTier).toBe('teacher-review');
        expect(graded.questionResults[1]!.writingResult?.aiFeedback).toContain('Manual Review Required');
        expect(graded.questionResults[1]!.pointsEarned).toBe(0);
        expect(graded.questionResults[2]!.writingResult?.gradingTier).toBe('pending');
        expect(graded.gradingStatus).toBe('auto-graded');
        expect(graded.totalPoints).toBe(0);
        expect(graded.scaledScore).toBe(0);
    });
});
