/**
 * THCS Answer Inference
 *
 * Dedicated AI step that runs ONLY when the parsed test has 0 source answer-key entries.
 * Sends MCQ questions + question-specific or section-wide passage context (up to 2500 chars)
 * to AI, skips LOW-confidence guesses, and validates every inferred letter against the actual
 * choices of that question.
 */

import type { ParsedSection } from './thcs-block-parser';
import {
    ANSWER_INFERENCE_CHAIN,
    createRetrySession,
    executeFirstValidCandidate,
} from './thcs-retry-manager';
import type { RetrySession, RetryStep } from './thcs-retry-manager';

// ── Types ─────────────────────────────────────────────────────

export interface InferredAnswer {
    questionNumber: number;
    answer: string;
    confidence: 'high' | 'medium';
}

export interface AnswerInferenceResult {
    answers: InferredAnswer[];
    totalAttempted: number;
    totalInferred: number;
}

const SYSTEM_MESSAGE =
    'You are an expert English teacher grading a Vietnamese THCS/THPT English test. Answer each multiple-choice question accurately.';

const MAX_PASSAGE_CONTEXT_CHARS = 2500;

function truncateContext(text: string): string {
    const trimmed = text.trim();
    return trimmed.length > MAX_PASSAGE_CONTEXT_CHARS
        ? trimmed.substring(0, MAX_PASSAGE_CONTEXT_CHARS) + '...'
        : trimmed;
}

function buildInferencePrompt(
    sections: ParsedSection[],
): { prompt: string; allowedLettersByQuestion: Map<number, Set<string>> } {
    const lines: string[] = [];
    const allowedLettersByQuestion = new Map<number, Set<string>>();

    // Track duplicate question numbers across sections so ambiguous questions are never mis-bound
    const qCounts = new Map<number, number>();
    for (const section of sections) {
        for (const q of section.questions) {
            qCounts.set(q.questionNumber, (qCounts.get(q.questionNumber) ?? 0) + 1);
        }
    }

    lines.push('Below are multiple-choice questions from a Vietnamese THCS/THPT English test.');
    lines.push('For each question, identify the CORRECT answer using ONLY one of the option letters shown for that question.');
    lines.push('');
    lines.push('Output format — one line per question, nothing else:');
    lines.push('  <number>. <letter> [<confidence>]');
    lines.push('  confidence = HIGH | MEDIUM | LOW');
    lines.push('');
    lines.push('RULES:');
    lines.push('- Only answer questions listed below');
    lines.push('- If you cannot determine the answer confidently, output: <number>. ? [LOW]');
    lines.push('- Do NOT add explanations or commentary — only the answer lines');
    lines.push('');
    lines.push('--- QUESTIONS ---');
    lines.push('');

    for (const section of sections) {
        const mcqs = section.questions.filter(
            q => (q.options || []).filter(o => o.trim()).length >= 2 && (qCounts.get(q.questionNumber) ?? 0) === 1,
        );
        if (mcqs.length === 0) continue;

        const hasQuestionSpecificContext = mcqs.some(q => Boolean(q.passageContext?.trim()));
        if (!hasQuestionSpecificContext && section.passageText) {
            lines.push(`[Passage: ${section.name}]`);
            lines.push(truncateContext(section.passageText));
            lines.push('');
        }

        let lastPrintedContext = '';
        for (const q of mcqs) {
            const qContext = q.passageContext?.trim() || '';
            if (hasQuestionSpecificContext && qContext && qContext !== lastPrintedContext) {
                lines.push(`[Context for Question ${q.questionNumber}]`);
                lines.push(truncateContext(qContext));
                lines.push('');
                lastPrintedContext = qContext;
            }

            const rawOptions = q.options || [];
            const allowed = new Set<string>();
            lines.push(`Question ${q.questionNumber}. ${q.text}`);
            rawOptions.forEach((opt, idx) => {
                if (!opt || opt.trim().length === 0) return;
                const letter = (q.optionLabels?.[idx] || String.fromCharCode(65 + idx)).toUpperCase();
                allowed.add(letter);
                lines.push(`  ${letter}. ${opt.trim()}`);
            });
            allowedLettersByQuestion.set(q.questionNumber, allowed);
            lines.push('');
        }
    }

    if (allowedLettersByQuestion.size === 0) {
        return { prompt: '', allowedLettersByQuestion };
    }

    return { prompt: lines.join('\n'), allowedLettersByQuestion };
}

function parseInferenceResponse(
    response: string,
    allowedLettersByQuestion: Map<number, Set<string>>,
): InferredAnswer[] {
    const answers: InferredAnswer[] = [];
    const seen = new Set<number>();
    const answerLineRE = /^\s*(\d+)\.\s*([A-Ha-h?])\s*(?:\[(\w+)\])?\s*$/;

    for (const line of response.trim().split('\n')) {
        const match = line.match(answerLineRE);
        if (!match) continue;

        const qNum = parseInt(match[1]!, 10);
        const allowed = allowedLettersByQuestion.get(qNum);
        if (!allowed || seen.has(qNum)) continue;

        const letter = match[2]!.toUpperCase();
        if (letter === '?' || !allowed.has(letter)) continue;

        const confStr = (match[3] || 'MEDIUM').toUpperCase();
        // Skip LOW-confidence guesses so teachers fill uncertain answers manually
        if (confStr === 'LOW') continue;
        const confidence: InferredAnswer['confidence'] = confStr === 'HIGH' ? 'high' : 'medium';

        seen.add(qNum);
        answers.push({ questionNumber: qNum, answer: letter, confidence });
    }

    return answers;
}

export async function executeAnswerInference(
    sections: ParsedSection[],
    callAI: (systemMessage: string, prompt: string) => Promise<string | null>,
): Promise<AnswerInferenceResult> {
    const { prompt, allowedLettersByQuestion } = buildInferencePrompt(sections);
    const totalAttempted = allowedLettersByQuestion.size;

    if (!prompt || totalAttempted === 0) {
        return { answers: [], totalAttempted: 0, totalInferred: 0 };
    }

    try {
        const response = await callAI(SYSTEM_MESSAGE, prompt);
        if (!response || response.trim().length < 3) {
            return { answers: [], totalAttempted, totalInferred: 0 };
        }

        const answers = parseInferenceResponse(response, allowedLettersByQuestion);
        return { answers, totalAttempted, totalInferred: answers.length };
    } catch (err) {
        console.warn('[AnswerInference] AI call failed:', err);
        return { answers: [], totalAttempted, totalInferred: 0 };
    }
}

/**
 * Run answer inference across `ANSWER_INFERENCE_CHAIN`, validating that each provider returns
 * at least one valid parsed answer before terminating fallback.
 */
export async function executeAnswerInferenceWithChain(
    sections: ParsedSection[],
    callStepAI: (systemMessage: string, prompt: string, step: RetryStep) => Promise<string | null>,
    retrySession: RetrySession = createRetrySession(),
): Promise<AnswerInferenceResult> {
    const { prompt, allowedLettersByQuestion } = buildInferencePrompt(sections);
    const totalAttempted = allowedLettersByQuestion.size;

    if (!prompt || totalAttempted === 0) {
        return { answers: [], totalAttempted: 0, totalInferred: 0 };
    }

    const answers = await executeFirstValidCandidate<InferredAnswer[]>(
        retrySession,
        ANSWER_INFERENCE_CHAIN,
        async (step) => {
            const response = await callStepAI(SYSTEM_MESSAGE, prompt, step);
            if (!response || response.trim().length < 3) return null;
            const parsed = parseInferenceResponse(response, allowedLettersByQuestion);
            return parsed.length > 0 ? parsed : null;
        },
    );

    const finalAnswers = answers ?? [];
    return { answers: finalAnswers, totalAttempted, totalInferred: finalAnswers.length };
}
