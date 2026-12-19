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

import { gradePendingWritingResultsInMemory, gradeWritingQuestions } from './thcsWritingGrading.service';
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

describe('gradeWritingQuestions', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        vi.stubEnv('VITE_NOTIFICATION_COMMAND_WORKER_URL', 'https://luyentap-notification-command.iamhuwng.workers.dev');
        mockCreateTrustedNotification.mockResolvedValue({ success: true, notificationId: 'notification-1' });
        mockMintResultHandle.mockReset();
    });

    afterEach(async () => {
        await vi.runOnlyPendingTimersAsync();
        vi.unstubAllEnvs();
        vi.useRealTimers();
    });

    it('should skip questions where autoGradeWriting is disabled', async () => {
        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is pretty.'],
            autoGradeWriting: false, // disabled
            sentenceStarter: 'She',
        }])];

        const result = makeGradingResult({ 1: 'She is pretty.' });

        await gradeWritingQuestions(result, sections, 'session-1', 'student-1');

        // Should NOT call AI service since autoGradeWriting is false
        expect(mockGradeWritingAnswer).not.toHaveBeenCalled();
        expect(mockCreateTrustedNotification).not.toHaveBeenCalled();
    });

    it('should skip when there are no pending writing questions', async () => {
        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is pretty.'],
            autoGradeWriting: true,
        }])];

        // Already graded (not 'pending')
        const result = makeGradingResult({ 1: 'She is pretty.' });
        result.questionResults[1].writingResult.gradingTier = 'auto-correct';

        await gradeWritingQuestions(result, sections, 'session-1', 'student-1');

        // Should not attempt re-grading
        expect(mockGradeWritingAnswer).not.toHaveBeenCalled();
    });

    it('should auto-grade high-confidence matches via Tier 1 (≥80% similarity)', async () => {
        const { update } = await import('firebase/database');

        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is very pretty.'],
            autoGradeWriting: true,
            // No sentenceStarter — avoids starter-stripping which changes comparison
        }])];

        // Student answer is identical to model answer → 100% similarity
        const result = makeGradingResult({ 1: 'She is very pretty.' });

        await gradeWritingQuestions(result, sections, 'session-1', 'student-1', '-Oresult-1');

        // Tier 1 exact match should NOT escalate to AI
        expect(mockGradeWritingAnswer).not.toHaveBeenCalled();

        // Should update RTDB with sanitized auto-correct result (no undefined aiFeedback)
        expect(update).toHaveBeenCalled();
        const updateCall = (update as any).mock.calls[0];
        expect(updateCall[1].writingResult.gradingTier).toBe('auto-correct');
        expect('aiFeedback' in updateCall[1].writingResult).toBe(false);
        expect(updateCall[1].pointsEarned).toBeGreaterThan(0);
        expect(updateCall[1].isCorrect).toBe(true);
        await vi.runOnlyPendingTimersAsync();
        expect(mockCreateTrustedNotification).toHaveBeenCalledWith({
            producerFamily: 'thcs-grading',
            authorityRecordId: '-Oresult-1',
            recipientId: 'student-1',
            operationKey: 'thcs-grade-updated:-Oresult-1:questions:1',
            type: 'success',
            title: '\uD83D\uDCDD Grade Updated',
            message: 'Your answer for Q1 in "THCS Test" has been graded: 1 points.',
            link: '/result/-Oresult-1',
        });
    });

    it('makes zero mint or notification calls when VITE_NOTIFICATION_COMMAND_WORKER_URL is unset', async () => {
        vi.stubEnv('VITE_NOTIFICATION_COMMAND_WORKER_URL', '');
        vi.stubEnv('VITE_RESULT_HANDLE_WORKER_URL', 'https://luyentap-result-handles-spare.iamhuwng.workers.dev');
        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is very pretty.'],
            autoGradeWriting: true,
        }])];
        const result = makeGradingResult({ 1: 'She is very pretty.' });

        await gradeWritingQuestions(result, sections, 'session-1', 'student-1', '-Oresult-inert');
        await vi.runOnlyPendingTimersAsync();

        expect(mockMintResultHandle).not.toHaveBeenCalled();
        expect(mockCreateTrustedNotification).not.toHaveBeenCalled();
    });

    it('mints rh1_ link when both workers are configured and fails closed when mint fails', async () => {
        const opaqueHandle = `rh1_k1_${'a'.repeat(56)}`;
        vi.stubEnv('VITE_NOTIFICATION_COMMAND_WORKER_URL', 'https://luyentap-notification-command.iamhuwng.workers.dev');
        vi.stubEnv('VITE_RESULT_HANDLE_WORKER_URL', 'https://luyentap-result-handles-spare.iamhuwng.workers.dev');
        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is very pretty.'],
            autoGradeWriting: true,
        }])];

        mockMintResultHandle.mockResolvedValueOnce(opaqueHandle);
        await gradeWritingQuestions(makeGradingResult({ 1: 'She is very pretty.' }), sections, 'session-1', 'student-1', '-Oresult-opaque');
        await vi.runOnlyPendingTimersAsync();
        expect(mockCreateTrustedNotification).toHaveBeenCalledWith(expect.objectContaining({
            link: `/result/${opaqueHandle}`,
        }));

        mockCreateTrustedNotification.mockClear();
        mockMintResultHandle.mockRejectedValueOnce(new Error('forbidden'));
        await gradeWritingQuestions(makeGradingResult({ 1: 'She is very pretty.' }), sections, 'session-1', 'student-1', '-Oresult-fail');
        await vi.runOnlyPendingTimersAsync();
        expect(mockCreateTrustedNotification).not.toHaveBeenCalled();
    });

    it('should auto-grade low-confidence mismatches via Tier 1 (<30% similarity)', async () => {
        const { update } = await import('firebase/database');

        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is very pretty and kind.'],
            autoGradeWriting: true,
        }])];

        // Completely different answer → very low similarity
        const result = makeGradingResult({ 1: 'xyz abc 123 totally different text nothing in common at all whatsoever' });

        await gradeWritingQuestions(result, sections, 'session-1', 'student-1');

        // Low confidence should NOT escalate to AI (auto-incorrect)
        expect(mockGradeWritingAnswer).not.toHaveBeenCalled();

        // Should update RTDB with auto-incorrect result
        expect(update).toHaveBeenCalled();
        const updateCall = (update as any).mock.calls[0];
        expect(updateCall[1].writingResult.gradingTier).toBe('auto-incorrect');
        expect(updateCall[1].pointsEarned).toBe(0);
        expect(updateCall[1].isCorrect).toBe(false);
    });

    it('uses the same trusted operation key when the same grade retries', async () => {
        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is very pretty.'],
            autoGradeWriting: true,
        }])];
        const result = makeGradingResult({ 1: 'She is very pretty.' });

        await gradeWritingQuestions(result, sections, 'session-1', 'student-1');
        await gradeWritingQuestions(result, sections, 'session-1', 'student-1');
        await vi.runOnlyPendingTimersAsync();

        expect(mockCreateTrustedNotification).toHaveBeenCalledTimes(1);
        expect(mockCreateTrustedNotification.mock.calls[0]?.[0].operationKey)
            .toBe('thcs-grade-updated:session-1:questions:1');
    });

    it('fails closed for a cross-user grading request', async () => {
        const { update } = await import('firebase/database');
        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is very pretty.'],
            autoGradeWriting: true,
        }])];
        const result = makeGradingResult({ 1: 'She is very pretty.' });

        await gradeWritingQuestions(result, sections, 'session-1', 'student-2');

        expect(update).not.toHaveBeenCalled();
        expect(mockCreateTrustedNotification).not.toHaveBeenCalled();
    });

    it('keeps grading successful when trusted notification route is disabled', async () => {
        const { update } = await import('firebase/database');
        mockCreateTrustedNotification.mockResolvedValue({
            success: false,
            error: 'notification_command_unavailable',
        });
        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is very pretty.'],
            autoGradeWriting: true,
        }])];

        await expect(
            gradeWritingQuestions(makeGradingResult({ 1: 'She is very pretty.' }), sections, 'session-1', 'student-1')
        ).resolves.toBeUndefined();
        expect(update).toHaveBeenCalled();
    });

    it('should escalate to AI when Tier 1 confidence is 30-79%', async () => {
        const { update } = await import('firebase/database');

        // AI returns high score → ai-correct
        mockGradeWritingAnswer.mockResolvedValueOnce({
            ok: true,
            data: { score: 85, feedback: 'Good answer!' },
        });

        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is very pretty and quite kind.'],
            autoGradeWriting: true,
        }])];

        // Partial match — enough overlap for 30-79% tier
        const result = makeGradingResult({ 1: 'She is pretty and kind.' });

        await gradeWritingQuestions(result, sections, 'session-1', 'student-1');

        // Should have escalated to AI
        expect(mockGradeWritingAnswer).toHaveBeenCalledTimes(1);

        // Should update RTDB
        expect(update).toHaveBeenCalled();
        const updateCall = (update as any).mock.calls[0];
        expect(updateCall[1].writingResult.gradingTier).toBe('ai-correct');
        expect(updateCall[1].writingResult.aiScore).toBe(85);
        expect(updateCall[1].writingResult.aiFeedback).toBe('Good answer!');
    });

    it('should fall back to teacher-review when AI fails', async () => {
        const { update } = await import('firebase/database');

        // AI fails
        mockGradeWritingAnswer.mockResolvedValueOnce({
            ok: false,
            error: 'API error',
        });

        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is very pretty and quite kind.'],
            autoGradeWriting: true,
        }])];

        const result = makeGradingResult({ 1: 'She is pretty and kind.' });

        await gradeWritingQuestions(result, sections, 'session-1', 'student-1');

        expect(mockGradeWritingAnswer).toHaveBeenCalledTimes(1);

        // Should fall back to teacher-review
        expect(update).toHaveBeenCalled();
        const updateCall = (update as any).mock.calls[0];
        expect(updateCall[1].writingResult.gradingTier).toBe('teacher-review');
    });

    it('should handle AI returning score in teacher-review range (50-79%)', async () => {
        const { update } = await import('firebase/database');

        mockGradeWritingAnswer.mockResolvedValueOnce({
            ok: true,
            data: { score: 65, feedback: 'Needs review.' },
        });

        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is very pretty and quite kind.'],
            autoGradeWriting: true,
        }])];

        const result = makeGradingResult({ 1: 'She is pretty and kind.' });

        await gradeWritingQuestions(result, sections, 'session-1', 'student-1');

        expect(update).toHaveBeenCalled();
        const updateCall = (update as any).mock.calls[0];
        expect(updateCall[1].writingResult.gradingTier).toBe('teacher-review');
    });

    it('should handle AI returning low score (<50%) as ai-incorrect', async () => {
        const { update } = await import('firebase/database');

        mockGradeWritingAnswer.mockResolvedValueOnce({
            ok: true,
            data: { score: 30, feedback: 'Incorrect rewrite.' },
        });

        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is very pretty and quite kind.'],
            autoGradeWriting: true,
        }])];

        const result = makeGradingResult({ 1: 'She is pretty and kind.' });

        await gradeWritingQuestions(result, sections, 'session-1', 'student-1');

        expect(update).toHaveBeenCalled();
        const updateCall = (update as any).mock.calls[0];
        expect(updateCall[1].writingResult.gradingTier).toBe('ai-incorrect');
        expect(updateCall[1].pointsEarned).toBe(0);
    });

    it('should process multiple writing questions in sequence', async () => {
        const { update } = await import('firebase/database');

        const sections = [makeWritingSection([
            {
                questionNumber: 1,
                type: 'sentence-rewrite',
                originalSentence: 'She is beautiful.',
                modelAnswers: ['She is very pretty.'],
                autoGradeWriting: true,
                // No sentenceStarter — pure exact match
            },
            {
                questionNumber: 2,
                type: 'sentence-rewrite-keyword',
                originalSentence: 'He runs fast.',
                modelAnswers: ['He is a fast runner.'],
                autoGradeWriting: true,
                keyword: 'runner',
            },
        ])];

        // Q1: exact match → auto-correct, Q2: exact match → auto-correct
        const result = makeGradingResult({
            1: 'She is very pretty.',
            2: 'He is a fast runner.',
        });

        await gradeWritingQuestions(result, sections, 'session-1', 'student-1');

        // Both should be Tier 1 auto-correct, no AI calls
        expect(mockGradeWritingAnswer).not.toHaveBeenCalled();

        // Should have 2 per-question RTDB updates + 1 recalculated session-summary update
        expect(update).toHaveBeenCalledTimes(3);
        const summaryCall = (update as any).mock.calls[2];
        expect(summaryCall[1]).toMatchObject({
            totalPoints: 2,
            maxPoints: 2,
            scaledScore: 10,
            gradingStatus: 'fully-graded',
        });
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
        // Omits "enough" while remaining >=80% similar to the model answer.
        const result = makeGradingResult({ 1: 'It is not warm to swim in the river today.' });

        const graded = await gradePendingWritingResultsInMemory(result, sections);
        expect(mockGradeWritingAnswer).toHaveBeenCalledTimes(1);
        expect(mockGradeWritingAnswer.mock.calls[0]?.[0]).toMatchObject({ keyword: 'enough' });
        expect(graded.questionResults[1]?.writingResult?.gradingTier).toBe('ai-incorrect');
        expect(graded.questionResults[1]?.pointsEarned).toBe(0);
    });

    it('should gracefully handle questions with missing model answers', async () => {
        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: [], // No model answers!
            autoGradeWriting: true,
        }])];

        const result = makeGradingResult({ 1: 'She is pretty.' });

        // Should not crash
        await expect(
            gradeWritingQuestions(result, sections, 'session-1', 'student-1')
        ).resolves.not.toThrow();
    });

    it('should not crash when studentAnswer is empty string', async () => {
        const sections = [makeWritingSection([{
            questionNumber: 1,
            type: 'sentence-rewrite',
            originalSentence: 'She is beautiful.',
            modelAnswers: ['She is pretty.'],
            autoGradeWriting: true,
        }])];

        const result = makeGradingResult({ 1: '' });

        await expect(
            gradeWritingQuestions(result, sections, 'session-1', 'student-1')
        ).resolves.not.toThrow();
    });
});

describe('gradePendingWritingResultsInMemory', () => {
    beforeEach(() => {
        vi.clearAllMocks();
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
