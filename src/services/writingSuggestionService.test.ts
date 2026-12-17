import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDoc, setDoc } from 'firebase/firestore';
import { runWritingSuggestions } from './ai-port';
import {
    createWritingSuggestionEssayHash,
    getOrCreateWritingSuggestionCache,
    inferTask1SuggestionType,
    normalizeSuggestionTaskResult,
    resolveSuggestionAnchor,
    segmentEssayIntoSentences,
    updateWritingSuggestionReviewStatus,
} from './writingSuggestionService';
import type { WritingSubmission, WritingSubmissionTask, WritingSuggestionCacheDoc } from '../types/ielts-writing.types';

const { mockGetAIAvailability } = vi.hoisted(() => ({
    mockGetAIAvailability: vi.fn(),
}));

vi.mock('./firebase', () => ({
    firestore: {},
}));

vi.mock('firebase/firestore', () => ({
    collection: vi.fn((...segments: string[]) => segments.join('/')),
    doc: vi.fn((...segments: string[]) => segments.join('/')),
    getDoc: vi.fn(),
    setDoc: vi.fn(),
    Timestamp: { fromMillis: vi.fn((ms: number) => ({ toMillis: () => ms })) },
}));

vi.mock('./draftCloudService', () => ({
    deepRemoveUndefined: vi.fn((value: unknown) => value),
}));

vi.mock('./restoreGuard', () => ({
    withRestoreGuard:
        (_serviceName: string, _safeReturn: unknown) =>
            (fn: (...args: any[]) => Promise<any>) =>
                fn,
}));

vi.mock('./ai-port', () => ({ runWritingSuggestions: vi.fn() }));

vi.mock('./ai-status.service', () => ({
    getAIAvailability: mockGetAIAvailability,
}));

function createTask(overrides: Partial<WritingSubmissionTask> = {}): WritingSubmissionTask {
    return {
        taskNumber: 1,
        taskType: 'bar-chart',
        promptText: 'Summarise the chart below.',
        wordMinimum: 150,
        essayText: 'The chart show a rise. It increase rapidly.',
        wordCount: 9,
        activeTimeSeconds: 600,
        ...overrides,
    };
}

function createSubmission(tasks: WritingSubmissionTask[]): WritingSubmission {
    return {
        id: 'submission-1',
        studentId: 'student-1',
        studentName: 'Student One',
        context: { type: 'live-session', assigningTeacherId: 'teacher-1', selectedTeacherId: 'teacher-1' },
        testMeta: { testId: 'test-1', testTitle: 'Mock', format: 'full-test', duration: 60 },
        submittedAt: Date.now(),
        totalElapsedTimeSeconds: tasks.reduce((sum, task) => sum + task.activeTimeSeconds, 0),
        pasteAttemptCount: 0,
        markingStatus: 'pending-review',
        tasks,
        grading: undefined,
        publishedGrading: undefined,
        gradingDraftMeta: undefined,
        annotations: [],
        auditTrail: [],
    } as WritingSubmission;
}

function createEssayHashForTest(essayText: string): string {
    let hash = 5381;
    for (let index = 0; index < essayText.length; index += 1) {
        hash = ((hash << 5) + hash) + essayText.charCodeAt(index);
        hash &= hash;
    }

    return `essay_${(hash >>> 0).toString(36)}`;
}

function createReadyCache(): WritingSuggestionCacheDoc {
    const normalized = normalizeSuggestionTaskResult(createTask(), {
        combined: [
            {
                sentenceIndex: 0,
                anchorText: 'show',
                title: 'Verb agreement',
                reason: 'Use the singular verb form.',
                focus: 'grammar',
                kind: 'correction',
                issueFamily: 'agreement',
                replacementText: 'shows',
                confidence: 92,
            },
        ],
    });
    const suggestion = normalized.taskResult.grammar.corrections[0]!;

    return {
        submissionId: 'submission-1',
        status: 'ready',
        generatedAt: 100,
        updatedAt: 100,
        perTask: {
            1: normalized.taskResult,
        },
        generatedFromEssayHashByTask: { 1: createWritingSuggestionEssayHash(createTask().essayText) },
        reviewStateByTask: {
            1: {
                [suggestion.reviewKey]: 'pending',
            },
        },
        diagnosticsByTask: {
            1: normalized.diagnosticsByBucket,
        },
        runStateByTask: {
            1: {
                status: 'complete',
                updatedAt: 100,
                acceptedCount: 1,
                lastRunAcceptedCount: 1,
                lastRunHasMorePotential: false,
            },
        },
    };
}

describe('writingSuggestionService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetAIAvailability.mockResolvedValue({
            available: true,
            totalKeys: 4,
            benchedKeys: 0,
            checkedAt: Date.now(),
        });
    });

    it('segments essay text into sentences and resolves exact anchors', () => {
        const sentences = segmentEssayIntoSentences('The chart show a rise. It increase rapidly.');

        expect(sentences.map((sentence) => sentence.text)).toEqual([
            'The chart show a rise.',
            'It increase rapidly.',
        ]);
        expect(resolveSuggestionAnchor(sentences, 1, 'increase')).toEqual({ from: 26, to: 34 });
    });

    it('infers GeneralTraining Task 1 prompts from letter instructions', () => {
        expect(inferTask1SuggestionType(createTask({
            promptText: 'Write a letter to your friend explaining the situation.',
            essayText: 'Dear Anna,\nThank you for your letter.',
        }))).toBe('GeneralTraining');

        expect(inferTask1SuggestionType(createTask())).toBe('Academic');
    });

    it('normalizes legacy raw findings into comment and correction buckets', () => {
        const normalized = normalizeSuggestionTaskResult(createTask(), {
            grammar: [
                {
                    sentenceIndex: 0,
                    anchorText: 'show',
                    title: 'Verb agreement',
                    reason: 'Use the singular verb form.',
                    replacementText: 'shows',
                },
            ],
            'vocabulary-expression': [
                {
                    sentenceIndex: 1,
                    anchorText: 'increase',
                    title: 'Verb choice',
                    reason: 'This is awkward for reported data.',
                },
            ],
        });

        expect(normalized.taskResult.grammar.corrections).toHaveLength(1);
        expect(normalized.taskResult.vocabularyExpression.comments).toHaveLength(1);
        expect(normalized.taskResult.grammar.corrections[0]?.issueFamily).toBe('agreement');
        expect(normalized.taskResult.vocabularyExpression.comments[0]?.issueFamily).toBe('word-choice');
    });

    it('reuses an existing cache for the active task without regenerating', async () => {
        vi.mocked(getDoc).mockResolvedValue({
            exists: () => true,
            data: () => createReadyCache(),
        } as any);

        const result = await getOrCreateWritingSuggestionCache(createSubmission([createTask()]), {
            taskNumber: 1,
        });

        expect(result.success).toBe(true);
        expect(runWritingSuggestions).not.toHaveBeenCalled();
        expect(setDoc).not.toHaveBeenCalled();
    });

    it('generates suggestions for only the requested task and stores run state', async () => {
        vi.mocked(getDoc).mockResolvedValue({
            exists: () => false,
            data: () => undefined,
        } as any);
        mockGetAIAvailability.mockResolvedValueOnce({ available: false, inconclusive: true });
        vi.mocked(runWritingSuggestions).mockResolvedValue({
            ok: true,
            data: {
                findings: [
                    {
                        sentenceIndex: 0,
                        anchorText: 'show',
                        title: 'Verb agreement',
                        reason: 'Use the singular verb form.',
                        focus: 'grammar',
                        kind: 'correction',
                        issueFamily: 'agreement',
                        replacementText: 'shows',
                        confidence: 91,
                    },
                ],
                hasMorePotential: true,
            },
            meta: { provider: 'groq', model: 'groq/qwen3.8-27b', attempts: [], taskVersion: 2 },
            text: 'response',
        } as any);

        const result = await getOrCreateWritingSuggestionCache(createSubmission([
            createTask({ taskNumber: 1 }),
            createTask({ taskNumber: 2, essayText: 'Task 2 stays untouched.' }),
        ]), {
            taskNumber: 1,
            force: true,
            source: 'force',
            sessionId: 'session-1',
        });

        expect(result.success).toBe(true);
        expect(runWritingSuggestions).toHaveBeenCalledTimes(1);
        expect(result.success && result.data.perTask[1]?.grammar.corrections[0]?.anchorText).toBe('show');
        expect(result.success && result.data.perTask[2]).toBeUndefined();
        expect(result.success && result.data.runStateByTask?.[1]?.lastRunHasMorePotential).toBe(true);
    });

    it('updates suggestion review status in the persisted cache', async () => {
        vi.mocked(getDoc).mockResolvedValue({
            exists: () => true,
            data: () => createReadyCache(),
        } as any);

        const cache = createReadyCache();
        const suggestion = cache.perTask[1]!.grammar.corrections[0]!;
        const result = await updateWritingSuggestionReviewStatus('submission-1', 1, suggestion.reviewKey, 'approved');

        expect(result.success).toBe(true);
        expect(result.success && result.data.perTask[1]?.grammar.corrections[0]?.reviewStatus).toBe('approved');
        expect(setDoc).toHaveBeenCalled();
    });

    it('preserves valid cross-focus and comment findings during split-scope fallback without corrupting focus or kind', async () => {
        vi.mocked(getDoc).mockResolvedValue({
            exists: () => false,
            data: () => undefined,
        } as any);

        // 1. Combined attempt fails, triggering the 4 split scopes
        vi.mocked(runWritingSuggestions)
            .mockResolvedValueOnce({
                ok: false,
                error: 'invalid_output',
                message: 'Combined failed',
                meta: { attempts: [] },
            } as any)
            // 2. grammar-correction returns a spelling finding (vocabulary-expression) + a comment lacking replacementText
            .mockResolvedValueOnce({
                ok: true,
                data: {
                    findings: [
                        {
                            focus: 'vocabulary-expression',
                            kind: 'correction',
                            sentenceIndex: 0,
                            anchorText: 'rise',
                            issueFamily: 'spelling',
                            title: 'Spelling fix',
                            reason: 'Use the intended word.',
                            replacementText: 'surge',
                            confidence: 90,
                        },
                        {
                            focus: 'grammar',
                            kind: 'comment',
                            sentenceIndex: 0,
                            anchorText: 'The chart show a rise.',
                            issueFamily: 'sentence-structure',
                            title: 'Combine short clauses',
                            reason: 'Join these short sentences for better flow.',
                            confidence: 82,
                        },
                    ],
                    hasMorePotential: false,
                },
                meta: { provider: 'groq', model: 'groq/qwen3.8-27b', attempts: [], taskVersion: 2 },
                text: 'grammar-correction',
            } as any)
            // 3. grammar-improvement returns a correction with replacementText -> forced to comment with replacementText stripped
            .mockResolvedValueOnce({
                ok: true,
                data: {
                    findings: [
                        {
                            focus: 'grammar',
                            kind: 'correction',
                            sentenceIndex: 0,
                            anchorText: 'show',
                            issueFamily: 'agreement',
                            title: 'Verb agreement habit',
                            reason: 'Check singular subject-verb agreement throughout Task 1.',
                            replacementText: 'shows',
                            confidence: 88,
                        },
                    ],
                    hasMorePotential: false,
                },
                meta: { provider: 'groq', model: 'groq/qwen3.8-27b', attempts: [], taskVersion: 2 },
                text: 'grammar-improvement',
            } as any)
            // 4. vocabulary-correction returns empty
            .mockResolvedValueOnce({
                ok: true,
                data: { findings: [], hasMorePotential: false },
                meta: { provider: 'groq', model: 'groq/qwen3.8-27b', attempts: [], taskVersion: 2 },
                text: 'vocabulary-correction',
            } as any)
            // 5. vocabulary-improvement returns a mismatched grammar issueFamily -> auto-aligned to grammar comment
            .mockResolvedValueOnce({
                ok: true,
                data: {
                    findings: [
                        {
                            focus: 'vocabulary-expression',
                            kind: 'comment',
                            sentenceIndex: 1,
                            anchorText: 'increase',
                            issueFamily: 'tense',
                            title: 'Consistent tense',
                            reason: 'Keep verb tense consistent with the time period.',
                            replacementText: '',
                            confidence: 84,
                        },
                    ],
                    hasMorePotential: false,
                },
                meta: { provider: 'workers-ai', model: 'cf/gemma-4-26b-a4b-it', attempts: [], taskVersion: 2 },
                text: 'vocabulary-improvement',
            } as any);

        const result = await getOrCreateWritingSuggestionCache(createSubmission([createTask()]), {
            taskNumber: 1,
            force: true,
            source: 'force',
            sessionId: 'session-split',
        });

        expect(result.success).toBe(true);
        if (!result.success) throw new Error('expected cache result');
        const task1 = result.data.perTask[1]!;

        // Spelling finding from grammar-correction was NOT corrupted to focus='grammar' and dropped
        expect(task1.vocabularyExpression.corrections).toHaveLength(1);
        expect(task1.vocabularyExpression.corrections[0]).toMatchObject({
            focus: 'vocabulary-expression',
            kind: 'correction',
            issueFamily: 'spelling',
            anchorText: 'rise',
            replacementText: 'surge',
        });

        // Comment without replacementText from grammar-correction was NOT forced into correction
        // Forced comment from grammar-improvement has replacementText stripped and uses reason as suggestedCommentText
        // Mismatched grammar tense finding from vocabulary-improvement was preserved under grammar.comments
        expect(task1.grammar.corrections).toHaveLength(0);
        expect(task1.grammar.comments).toHaveLength(3);
        const agreementComment = task1.grammar.comments.find((item) => item.issueFamily === 'agreement');
        expect(agreementComment).toMatchObject({
            focus: 'grammar',
            kind: 'comment',
            replacementText: undefined,
            suggestedCommentText: 'Check singular subject-verb agreement throughout Task 1.',
        });
        expect(task1.grammar.comments.some((item) => item.issueFamily === 'sentence-structure')).toBe(true);
        expect(task1.grammar.comments.some((item) => item.issueFamily === 'tense')).toBe(true);
    });

    it('auto-aligns focus from issueFamily and strips empty replacementText in normalizeSuggestionTaskResult', () => {
        const normalized = normalizeSuggestionTaskResult(createTask(), {
            combined: [
                {
                    sentenceIndex: 0,
                    anchorText: 'rise',
                    title: 'Spelling',
                    reason: 'Fix spelling.',
                    focus: 'grammar',
                    kind: 'correction',
                    issueFamily: 'spelling',
                    replacementText: 'surge',
                    confidence: 90,
                },
                {
                    sentenceIndex: 1,
                    anchorText: 'increase',
                    title: 'Verb tense',
                    reason: 'Use past tense when describing historical data.',
                    focus: 'vocabulary-expression',
                    kind: 'comment',
                    issueFamily: 'tense',
                    replacementText: '',
                    confidence: 85,
                },
            ],
        });

        expect(normalized.taskResult.vocabularyExpression.corrections).toHaveLength(1);
        expect(normalized.taskResult.vocabularyExpression.corrections[0]?.focus).toBe('vocabulary-expression');
        expect(normalized.taskResult.grammar.comments).toHaveLength(1);
        expect(normalized.taskResult.grammar.comments[0]).toMatchObject({
            focus: 'grammar',
            kind: 'comment',
            replacementText: undefined,
        });
    });

    it('handles abbreviations in sentence segmentation and word-boundary anchor matching for short tokens', () => {
        const essay = 'This is e.g. a very clear chart.\r\n\r\nDr. Smith noted this is rising.';
        const sentences = segmentEssayIntoSentences(essay);
        expect(sentences).toHaveLength(2);
        expect(sentences[0]?.text).toBe('This is e.g. a very clear chart.');
        expect(sentences[1]?.text).toBe('Dr. Smith noted this is rising.');

        // "is" appears inside "This" AND as a standalone word "is" — word-boundary matching resolves cleanly!
        const range = resolveSuggestionAnchor(sentences, 0, 'is');
        expect(range).toEqual({ from: 5, to: 7 });
        expect(essay.slice(range!.from, range!.to)).toBe('is');
    });

    it('clears prior task findings on Force Regenerate and generates compact Firestore-safe reviewKeys', async () => {
        vi.mocked(getDoc).mockResolvedValue({
            exists: () => true,
            data: () => createReadyCache(),
        } as any);
        vi.mocked(runWritingSuggestions).mockResolvedValue({
            ok: true,
            data: {
                findings: [
                    {
                        sentenceIndex: 1,
                        anchorText: 'increase',
                        title: 'Singular verb',
                        reason: 'Use singular form.',
                        focus: 'grammar',
                        kind: 'correction',
                        issueFamily: 'agreement',
                        replacementText: 'increases',
                        confidence: 95,
                    },
                ],
                hasMorePotential: false,
            },
            meta: { provider: 'gemini', model: 'gemini/gemini-3.5-flash-lite', attempts: [], taskVersion: 2 },
            text: '{}',
        } as any);

        const result = await getOrCreateWritingSuggestionCache(createSubmission([createTask()]), {
            taskNumber: 1,
            force: true,
            source: 'force',
            sessionId: 'session-force',
        });

        expect(result.success).toBe(true);
        if (!result.success) throw new Error('expected result');
        const corrections = result.data.perTask[1]!.grammar.corrections;
        // Stale finding ('show') was cleared, only new finding ('increase') exists!
        expect(corrections).toHaveLength(1);
        expect(corrections[0]?.anchorText).toBe('increase');
        expect(corrections[0]?.reviewKey.length).toBeLessThanOrEqual(32);
        expect(corrections[0]?.reviewKey).not.toContain('.');
    });

    it('short-circuits terminal gateway errors without fanning out to 4 split quadrants', async () => {
        vi.mocked(getDoc).mockResolvedValue({
            exists: () => false,
            data: () => undefined,
        } as any);
        vi.mocked(runWritingSuggestions).mockResolvedValue({
            ok: false,
            error: 'rate_limited',
            message: 'Too many requests',
            meta: { attempts: [] },
        } as any);

        const result = await getOrCreateWritingSuggestionCache(createSubmission([createTask()]), {
            taskNumber: 1,
            force: true,
            source: 'force',
            sessionId: 'session-fail',
        });

        expect(result.success).toBe(true);
        if (!result.success) throw new Error('expected result');
        expect(runWritingSuggestions).toHaveBeenCalledTimes(1);
        expect(result.data.runStateByTask?.[1]?.status).toBe('failed');
        expect(result.data.status).toBe('failed');
    });

    it('marks run as failed when combined and all 4 split quadrants fail with retryable invalid_output', async () => {
        vi.mocked(getDoc).mockResolvedValue({
            exists: () => false,
            data: () => undefined,
        } as any);
        vi.mocked(runWritingSuggestions).mockResolvedValue({
            ok: false,
            error: 'invalid_output',
            message: 'Malformed JSON',
            meta: { attempts: [] },
        } as any);

        const result = await getOrCreateWritingSuggestionCache(createSubmission([createTask()]), {
            taskNumber: 1,
            force: true,
            source: 'force',
            sessionId: 'session-split-fail',
        });

        expect(result.success).toBe(true);
        if (!result.success) throw new Error('expected result');
        expect(runWritingSuggestions).toHaveBeenCalledTimes(5);
        expect(result.data.runStateByTask?.[1]?.status).toBe('failed');
        expect(result.data.status).toBe('failed');
    });

    it('continues finalizing suggestions even when artifact persistence rejects', async () => {
        vi.mocked(getDoc).mockResolvedValue({
            exists: () => false,
            data: () => undefined,
        } as any);
        vi.mocked(setDoc).mockImplementation(async (targetRef: unknown) => {
            if (String(targetRef).includes('generation_runs')) {
                throw new Error('Firestore artifact write failed');
            }
        });
        vi.mocked(runWritingSuggestions).mockResolvedValue({
            ok: true,
            data: {
                findings: [
                    {
                        sentenceIndex: 0,
                        anchorText: 'show',
                        title: 'Verb agreement',
                        reason: 'Use the singular verb form.',
                        focus: 'grammar',
                        kind: 'correction',
                        issueFamily: 'agreement',
                        replacementText: 'shows',
                        confidence: 91,
                    },
                ],
                hasMorePotential: false,
            },
            meta: { provider: 'groq', model: 'groq/qwen3.8-27b', attempts: [], taskVersion: 2 },
            text: '{}',
        } as any);

        const result = await getOrCreateWritingSuggestionCache(createSubmission([createTask()]), {
            taskNumber: 1,
            force: true,
            source: 'force',
            sessionId: 'session-artifact-err',
        });

        expect(result.success).toBe(true);
        if (!result.success) throw new Error('expected result');
        expect(result.data.runStateByTask?.[1]?.status).toBe('complete');
        expect(result.data.runStateByTask?.[1]?.lease).toBeNull();
        expect(result.data.perTask[1]?.grammar.corrections).toHaveLength(1);
    });

    it('short-circuits empty essays without invoking AI gateway', async () => {
        vi.mocked(getDoc).mockResolvedValue({
            exists: () => false,
            data: () => undefined,
        } as any);

        const result = await getOrCreateWritingSuggestionCache(createSubmission([createTask({ essayText: '   ' })]), {
            taskNumber: 1,
            force: true,
            source: 'force',
            sessionId: 'session-empty',
        });

        expect(result.success).toBe(true);
        expect(runWritingSuggestions).not.toHaveBeenCalled();
    });
});
