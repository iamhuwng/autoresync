/**
 * THCS Writing Grading Service (Phase 2 — Task 6.5)
 * Two-tier grading: Tier 1 (client-side string similarity) → Tier 2 (AI LLM)
 * 
 * Default behavior: writing questions go to 'teacher-review' UNLESS autoGradeWriting === true
 * Per PRD §4.3.5: Client-side execution, not a Cloud Function
 */

import type {
    THCSSection,
    THCSGradingResult,
    SectionResult,
    QuestionResult,
    THCSQuestionType,
    THCSGradingStatus,
    WritingGradingResult,
    WritingGradingTier,
} from '../types/thcs-test.types';
import { normalizeAnswer } from './thcsAutoMarking.service';
import { runWritingGrade } from './ai-port';
import { ref, update } from 'firebase/database';
import { database } from './firebase';
import { createTrustedNotification } from './notificationProducerClient';
import {
    buildOpaqueResultDetailLinkOrFail,
    isTrustedNotificationWorkerConfigured,
} from './resultHandleNavigation';

const TRUSTED_NOTIFICATION_ID = /^[A-Za-z0-9_-]{1,128}$/u;
const isTrustedNotificationIdentifier = (value: unknown): value is string =>
    typeof value === 'string' && TRUSTED_NOTIFICATION_ID.test(value);

type GradeNotificationBatch = {
    readonly questionPoints: Map<number, number>;
    timer: ReturnType<typeof setTimeout> | null;
};

const gradeNotificationBatches = new Map<string, GradeNotificationBatch>();

const queueGradeUpdatedNotification = (
    studentId: string,
    resultId: string,
    questionNumber: number,
    pointsEarned: number,
): void => {
    const batchKey = `${studentId}:${resultId}`;
    const existing = gradeNotificationBatches.get(batchKey);
    const batch = existing ?? { questionPoints: new Map<number, number>(), timer: null };
    batch.questionPoints.set(questionNumber, pointsEarned);
    if (batch.timer) clearTimeout(batch.timer);
    gradeNotificationBatches.set(batchKey, batch);

    batch.timer = setTimeout(() => {
        const current = gradeNotificationBatches.get(batchKey);
        if (!current) return;
        gradeNotificationBatches.delete(batchKey);

        const questionNumbers = [...current.questionPoints.keys()].sort((left, right) => left - right);
        const isBatch = questionNumbers.length > 1;
        const operationKey = `thcs-grade-updated:${resultId}:questions:${questionNumbers.join(',')}`;
        const firstQuestion = questionNumbers[0];
        const firstPoints = current.questionPoints.get(firstQuestion) ?? 0;

        if (!isTrustedNotificationWorkerConfigured()) {
            return;
        }

        void (async () => {
            const link = await buildOpaqueResultDetailLinkOrFail(resultId);
            await createTrustedNotification({
                producerFamily: 'thcs-grading',
                authorityRecordId: resultId,
                recipientId: studentId,
                operationKey,
                type: 'success',
                title: isBatch ? '📝 Grades Updated' : '📝 Grade Updated',
                message: isBatch
                    ? `${questionNumbers.length} answers in "THCS Test" have been graded.`
                    : `Your answer for Q${firstQuestion} in "THCS Test" has been graded: ${firstPoints} points.`,
                link,
            });
        })().catch(err => console.warn('[WritingGrading] Grade notification failed:', err));
    }, 10000);
};

// ═══════════════════════════════════════════════════════════════
// Levenshtein distance (in-house — per PRD §7.1, no external lib)
// ═══════════════════════════════════════════════════════════════

/**
 * Compute Levenshtein edit distance between two strings
 */
function levenshteinDistance(a: string, b: string): number {
    const m = a.length;
    const n = b.length;

    // Optimize for empty strings
    if (m === 0) return n;
    if (n === 0) return m;

    // Use single-row DP for O(n) space
    const prev = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;

    for (let i = 1; i <= m; i++) {
        let prevDiag = prev[0]!;
        prev[0] = i;
        for (let j = 1; j <= n; j++) {
            const temp = prev[j]!;
            if (a[i - 1] === b[j - 1]) {
                prev[j] = prevDiag;
            } else {
                prev[j] = 1 + Math.min(prevDiag, prev[j - 1]!, prev[j]!);
            }
            prevDiag = temp;
        }
    }

    return prev[n]!;
}

// ═══════════════════════════════════════════════════════════════
// String similarity metrics
// ═══════════════════════════════════════════════════════════════

/**
 * Jaccard similarity between two strings (token-level)
 */
function jaccardSimilarity(a: string, b: string): number {
    const tokensA = new Set(a.split(/\s+/));
    const tokensB = new Set(b.split(/\s+/));
    const intersection = new Set([...tokensA].filter(t => tokensB.has(t)));
    const union = new Set([...tokensA, ...tokensB]);
    return union.size === 0 ? 0 : intersection.size / union.size;
}

/**
 * Word order similarity (positional comparison)
 */
function wordOrderSimilarity(a: string, b: string): number {
    const wordsA = a.split(/\s+/);
    const wordsB = b.split(/\s+/);
    if (wordsA.length === 0 || wordsB.length === 0) return 0;

    let matches = 0;
    const minLen = Math.min(wordsA.length, wordsB.length);

    for (let i = 0; i < minLen; i++) {
        if (wordsA[i] === wordsB[i]) matches++;
    }

    return matches / Math.max(wordsA.length, wordsB.length);
}

/**
 * Compute Tier 1 confidence score using multiple similarity metrics
 * Returns 0-100
 */
function computeTier1Confidence(studentAnswer: string, modelAnswers: string[]): number {
    if (!studentAnswer.trim() || modelAnswers.length === 0) return 0;

    const normalizedStudent = normalizeAnswer(studentAnswer);
    let bestScore = 0;

    for (const model of modelAnswers) {
        const normalizedModel = normalizeAnswer(model);

        // Exact match after normalization
        if (normalizedStudent === normalizedModel) return 100;

        // Compute individual metrics
        const jaccard = jaccardSimilarity(normalizedStudent, normalizedModel);
        const maxLen = Math.max(normalizedStudent.length, normalizedModel.length);
        const lev = maxLen > 0 ? 1 - levenshteinDistance(normalizedStudent, normalizedModel) / maxLen : 0;
        const wordOrder = wordOrderSimilarity(normalizedStudent, normalizedModel);

        // Weighted average: Jaccard 40%, Levenshtein 35%, Word order 25%
        const score = (jaccard * 0.4 + lev * 0.35 + wordOrder * 0.25) * 100;
        bestScore = Math.max(bestScore, score);
    }

    return Math.round(bestScore);
}

// ═══════════════════════════════════════════════════════════════
// Token bucket rate limiter (max 10 LLM calls/min per session)
// ═══════════════════════════════════════════════════════════════

const TOKEN_BUCKET = {
    tokens: 10,
    maxTokens: 10,
    lastRefill: Date.now(),
    refillIntervalMs: 60000, // 1 minute
};

function acquireToken(): boolean {
    const now = Date.now();
    const elapsed = now - TOKEN_BUCKET.lastRefill;
    if (elapsed >= TOKEN_BUCKET.refillIntervalMs) {
        TOKEN_BUCKET.tokens = TOKEN_BUCKET.maxTokens;
        TOKEN_BUCKET.lastRefill = now;
    }
    if (TOKEN_BUCKET.tokens > 0) {
        TOKEN_BUCKET.tokens--;
        return true;
    }
    return false;
}

// ═══════════════════════════════════════════════════════════════
// Main grading function
// ═══════════════════════════════════════════════════════════════

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripSentenceStarterPrefix(studentAnswer: string, sentenceStarter: string): string {
    const normalizedStarter = normalizeAnswer(sentenceStarter);
    if (!normalizedStarter) return studentAnswer;
    const normalizedAnswer = normalizeAnswer(studentAnswer);
    if (normalizedAnswer === normalizedStarter) {
        return '';
    }
    if (normalizedAnswer.startsWith(`${normalizedStarter} `)) {
        return normalizedAnswer.slice(normalizedStarter.length).trim();
    }
    return studentAnswer;
}

function containsRequiredKeyword(studentAnswer: string, keyword: string): boolean {
    const normalizedKeyword = normalizeAnswer(keyword);
    if (!normalizedKeyword) return true;
    const normalizedAnswer = normalizeAnswer(studentAnswer);
    const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(normalizedKeyword)}(?:[^a-z0-9]|$)`, 'u');
    return pattern.test(normalizedAnswer);
}

/**
 * Grade a single writing answer using the two-tier system
 */
async function gradeOneWritingAnswer(
    studentAnswer: string,
    modelAnswers: string[],
    originalSentence: string,
    autoGradeWriting: boolean,
    questionType: 'sentence-rewrite' | 'sentence-rewrite-keyword',
    sentenceStarter?: string,
    keyword?: string,
): Promise<{ gradingTier: WritingGradingTier; aiScore?: number; aiFeedback?: string }> {
    // Default: skip auto-grading, go directly to teacher review
    if (!autoGradeWriting) {
        return { gradingTier: 'teacher-review' };
    }

    // PRD EC4: Strip sentence starter if student re-typed it (E1 only), using normalized text
    // so extra whitespace/punctuation never slices raw characters mid-word.
    let processedAnswer = studentAnswer;
    if (questionType === 'sentence-rewrite' && sentenceStarter) {
        processedAnswer = stripSentenceStarterPrefix(processedAnswer, sentenceStarter);
    }

    // ─── Tier 1: Client-side string similarity ────────────────
    const confidence = computeTier1Confidence(processedAnswer, modelAnswers);
    const keywordSatisfied =
        questionType !== 'sentence-rewrite-keyword'
        || !keyword?.trim()
        || containsRequiredKeyword(processedAnswer, keyword);

    if (confidence >= 80 && keywordSatisfied) {
        return { gradingTier: 'auto-correct', aiScore: confidence };
    }
    if (confidence < 30) {
        return { gradingTier: 'auto-incorrect', aiScore: confidence };
    }

    // ─── Tier 2: AI LLM grading (30% ≤ confidence < 80%) ────
    if (!acquireToken()) {
        // Rate limited — fall back to teacher review
        console.warn('[WritingGrading] Token bucket exhausted, falling back to teacher-review');
        return { gradingTier: 'teacher-review', aiScore: confidence };
    }

    const context = sentenceStarter ? { sentenceStarter } : keyword ? { keyword } : undefined;
    const aiResult = await runWritingGrade({
        studentAnswer: processedAnswer,
        modelAnswers,
        originalSentence,
        ...(context || {}),
    });

    if (!aiResult.ok) {
        // AI failed — fall back to teacher review
        console.warn('[WritingGrading] AI grading failed, falling back to teacher-review');
        return { gradingTier: 'teacher-review', aiScore: confidence, aiFeedback: 'AI Unavailable — Manual Review Required' };
    }

    const llmScore = aiResult.data.score;
    let tier: WritingGradingTier;

    if (llmScore >= 80) {
        tier = 'ai-correct';
    } else if (llmScore < 50) {
        tier = 'ai-incorrect';
    } else {
        tier = 'teacher-review';
    }

    return {
        gradingTier: tier,
        aiScore: llmScore,
        aiFeedback: aiResult.data.feedback,
    };
}

function isWritingPendingTeacher(tier: WritingGradingTier | undefined): boolean {
    return tier === 'pending' || tier === 'teacher-review';
}

function buildSanitizedWritingResult(
    studentAnswer: string,
    modelAnswers: string[],
    result: { gradingTier: WritingGradingTier; aiScore?: number; aiFeedback?: string },
): WritingGradingResult {
    return {
        studentAnswer,
        modelAnswers,
        gradingTier: result.gradingTier,
        ...(result.aiScore !== undefined ? { aiScore: result.aiScore } : {}),
        ...(result.aiFeedback !== undefined ? { aiFeedback: result.aiFeedback } : {}),
    };
}

function recalculateThcsGradingResult(
    gradingResult: THCSGradingResult,
    sections: THCSSection[],
    questionResults: Record<number, QuestionResult>,
): THCSGradingResult {
    let totalPointsEarned = 0;
    let totalMaxPoints = 0;
    const sectionResults: SectionResult[] = [];

    if (sections.length > 0) {
        for (const section of sections) {
            let sectionPointsEarned = 0;
            let sectionPointsMax = 0;
            let sectionCorrectCount = 0;
            const intentBreakdown: Record<string, { correct: number; total: number }> = {};

            for (const question of section.questions) {
                const qResult = questionResults[question.questionNumber];
                if (!qResult) continue;

                sectionPointsEarned += qResult.pointsEarned;
                sectionPointsMax += qResult.pointsMax;
                if (qResult.isCorrect) sectionCorrectCount++;

                const questionType = question.type;
                if (!intentBreakdown[questionType]) {
                    intentBreakdown[questionType] = { correct: 0, total: 0 };
                }
                intentBreakdown[questionType]!.total++;
                if (qResult.isCorrect) {
                    intentBreakdown[questionType]!.correct++;
                }
            }

            sectionResults.push({
                sectionId: section.id,
                sectionName: section.name,
                pointsEarned: sectionPointsEarned,
                pointsMax: sectionPointsMax,
                correctCount: sectionCorrectCount,
                totalCount: section.questions.length,
                percentage: section.questions.length > 0
                    ? (sectionCorrectCount / section.questions.length) * 100
                    : 0,
                intentBreakdown: intentBreakdown as Record<THCSQuestionType, { correct: number; total: number }>,
            });
            totalPointsEarned += sectionPointsEarned;
            totalMaxPoints += sectionPointsMax;
        }
    } else {
        for (const qr of Object.values(questionResults)) {
            totalPointsEarned += qr.pointsEarned;
            totalMaxPoints += qr.pointsMax;
        }
    }

    const scaledScore = totalMaxPoints > 0
        ? Math.round((totalPointsEarned / totalMaxPoints) * 10 * 10) / 10
        : 0;

    const hasPendingWriting = Object.values(questionResults).some(
        qr => isWritingPendingTeacher(qr.writingResult?.gradingTier),
    );
    const gradingStatus: THCSGradingStatus = hasPendingWriting ? 'auto-graded' : 'fully-graded';

    return {
        ...gradingResult,
        totalPoints: totalPointsEarned,
        maxPoints: totalMaxPoints,
        scaledScore,
        sectionResults: sections.length > 0 ? sectionResults : gradingResult.sectionResults,
        questionResults,
        gradingStatus,
    };
}

/**
 * Grade pending writing questions in memory BEFORE persisting a solo/homework
 * THCS result to `test_results/{resultId}`.
 *
 * Unlike live sessions (`game_sessions/{sessionCode}/results/...`), solo practice
 * and homework results are saved once to `test_results/{resultId}` where scores and
 * `questionResults` are immutable to student clients after creation. Grading before
 * `saveTestResult` ensures accurate scores, AI feedback, and zero RTDB write denials.
 */
export async function gradePendingWritingResultsInMemory(
    gradingResult: THCSGradingResult,
    sections: THCSSection[],
): Promise<THCSGradingResult> {
    const pendingEntries = Object.entries(gradingResult.questionResults)
        .filter(([, qr]) => qr.writingResult?.gradingTier === 'pending');

    if (pendingEntries.length === 0) {
        return gradingResult;
    }

    const questionMap = new Map(
        sections.flatMap(s => s.questions).map(q => [q.questionNumber, q]),
    );
    const updatedQuestionResults: Record<number, QuestionResult> = {
        ...gradingResult.questionResults,
    };
    let mutated = false;

    for (const [qNumStr, qr] of pendingEntries) {
        const qNum = Number(qNumStr);
        if (!Number.isInteger(qNum)) continue;
        const question = questionMap.get(qNum);
        if (!question || question.autoGradeWriting !== true) continue;

        const studentAnswer = typeof qr.studentAnswer === 'string' ? qr.studentAnswer : '';
        const modelAnswers = question.modelAnswers || [];

        let graded: { gradingTier: WritingGradingTier; aiScore?: number; aiFeedback?: string };
        try {
            graded = await gradeOneWritingAnswer(
                studentAnswer,
                modelAnswers,
                question.originalSentence || question.questionText,
                true,
                question.type as 'sentence-rewrite' | 'sentence-rewrite-keyword',
                question.sentenceStarter,
                question.keyword,
            );
        } catch (err) {
            console.warn(`[WritingGrading] Q${qNum}: in-memory grading failed, falling back to teacher-review`, err);
            graded = {
                gradingTier: 'teacher-review',
                aiFeedback: 'AI Unavailable — Manual Review Required',
            };
        }

        const writingResult = buildSanitizedWritingResult(studentAnswer, modelAnswers, graded);
        const pointsEarned = (graded.gradingTier === 'auto-correct' || graded.gradingTier === 'ai-correct')
            ? qr.pointsMax
            : 0;

        updatedQuestionResults[qNum] = {
            ...qr,
            writingResult,
            pointsEarned,
            isCorrect: pointsEarned > 0,
        };
        mutated = true;
    }

    if (!mutated) {
        return gradingResult;
    }

    return recalculateThcsGradingResult(gradingResult, sections, updatedQuestionResults);
}

// ═══════════════════════════════════════════════════════════════
// Exported entry point (called fire-and-forget after submission)
// ═══════════════════════════════════════════════════════════════

/**
 * Process all pending writing questions after test submission.
 * Runs on the student's client — NOT a Cloud Function.
 * If the student closes the browser, remaining 'pending' questions
 * go to teacher manual grading via Task 7.0.
 */
export async function gradeWritingQuestions(
    gradingResult: THCSGradingResult,
    sections: THCSSection[],
    sessionCode: string,
    studentId: string,
    resultId = sessionCode,
): Promise<void> {
    if (
        !isTrustedNotificationIdentifier(sessionCode)
        || !isTrustedNotificationIdentifier(studentId)
        || !isTrustedNotificationIdentifier(resultId)
        || gradingResult.studentId !== studentId
    ) return;

    // Build question lookup
    const questionMap = new Map(
        sections.flatMap(s => s.questions).map(q => [q.questionNumber, q])
    );

    // Find all pending writing questions
    const pendingEntries = Object.entries(gradingResult.questionResults)
        .filter(([, qr]) => qr.writingResult?.gradingTier === 'pending');

    if (pendingEntries.length === 0) return;

    console.info(`[WritingGrading] Processing ${pendingEntries.length} writing question(s)...`);

    const updatedQuestionResults: Record<number, QuestionResult> = {
        ...gradingResult.questionResults,
    };
    let mutated = false;

    for (const [qNumStr, qr] of pendingEntries) {
        const qNum = Number(qNumStr);
        if (!Number.isInteger(qNum)) continue;
        const question = questionMap.get(qNum);
        if (!question) continue;

        // Skip if autoGradeWriting is not enabled
        if (question.autoGradeWriting !== true) {
            console.info(`[WritingGrading] Q${qNum}: autoGradeWriting disabled, leaving as pending`);
            continue;
        }

        try {
            const studentAnswer = typeof qr.studentAnswer === 'string' ? qr.studentAnswer : '';
            const modelAnswers = question.modelAnswers || [];
            const result = await gradeOneWritingAnswer(
                studentAnswer,
                modelAnswers,
                question.originalSentence || question.questionText,
                true,
                question.type as 'sentence-rewrite' | 'sentence-rewrite-keyword',
                question.sentenceStarter,
                question.keyword,
            );

            // Omit undefined fields (e.g. aiFeedback on Tier 1) so Firebase RTDB update() never throws.
            const writingResult = buildSanitizedWritingResult(studentAnswer, modelAnswers, result);

            // Compute points based on grading tier
            let pointsEarned = 0;
            if (result.gradingTier === 'auto-correct' || result.gradingTier === 'ai-correct') {
                pointsEarned = qr.pointsMax; // Full marks
            }

            // Write updated result to RTDB
            const updatePath = `game_sessions/${sessionCode}/results/${studentId}/questionResults/${qNum}`;
            await update(ref(database, updatePath), {
                writingResult,
                pointsEarned,
                isCorrect: pointsEarned > 0,
            });

            updatedQuestionResults[qNum] = {
                ...qr,
                writingResult,
                pointsEarned,
                isCorrect: pointsEarned > 0,
            };
            mutated = true;

            console.info(`[WritingGrading] Q${qNum}: graded as ${result.gradingTier} (score: ${result.aiScore})`);

            // Fire-and-forget: preserve the legacy 10-second batching window without raw RTDB writes.
            queueGradeUpdatedNotification(studentId, resultId, qNum, pointsEarned);
        } catch (err) {
            console.warn(`[WritingGrading] Q${qNum}: grading failed`, err);
            // Leave as 'pending' — teacher will grade manually
        }
    }

    if (mutated) {
        const recalculated = recalculateThcsGradingResult(gradingResult, sections, updatedQuestionResults);
        try {
            await update(ref(database, `game_sessions/${sessionCode}/results/${studentId}`), {
                totalPoints: recalculated.totalPoints,
                maxPoints: recalculated.maxPoints,
                scaledScore: recalculated.scaledScore,
                sectionResults: recalculated.sectionResults,
                gradingStatus: recalculated.gradingStatus,
            });
        } catch (err) {
            console.warn('[WritingGrading] Failed to update recalculated session totals:', err);
        }
    }
}
