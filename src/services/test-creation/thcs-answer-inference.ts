/**
 * THCS Answer Inference
 *
 * Dedicated AI step that runs ONLY when the parsed test has 0 source answer-key entries.
 * Dispatches `thcs.answerInference` (`heavyThenLight` route) through `/ai/run` with
 * cumulative `exclude` retries bounded by the shared 12-call import session budget.
 * Skips LOW-confidence guesses and validates every inferred letter against the actual
 * choices of that question.
 */

import type {
    ThcsAnswerInferenceInput,
    ThcsAnswerInferenceOption,
    ThcsAnswerInferenceQuestion,
    ThcsAnswerInferenceSection,
} from '../../../cloudflare/src/ai-gateway/tasks/index.ts';
import { truncateThcsPassageContext } from '../../../cloudflare/src/ai-gateway/tasks/thcs.ts';
import { runThcsAnswerInferenceViaPort, type AiPortResult } from '../ai-port';
import type { ParsedSection } from './thcs-block-parser';
import {
    createRetrySession,
    executeGatewayTaskWithExclude,
} from './thcs-retry-manager';
import type { RetrySession } from './thcs-retry-manager';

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

export type AnswerInferenceGatewayCallFn = (
    input: ThcsAnswerInferenceInput,
    exclude: readonly string[],
) => Promise<AiPortResult<string>>;

const defaultAnswerInferenceCall: AnswerInferenceGatewayCallFn = (input, exclude) =>
    runThcsAnswerInferenceViaPort(input, { exclude });

export function buildAnswerInferenceInput(
    sections: ParsedSection[],
): {
    input: ThcsAnswerInferenceInput | null;
    allowedLettersByQuestion: Map<number, Set<string>>;
} {
    const allowedLettersByQuestion = new Map<number, Set<string>>();

    // Track duplicate question numbers across sections so ambiguous questions are never mis-bound
    const qCounts = new Map<number, number>();
    for (const section of sections) {
        for (const q of section.questions) {
            qCounts.set(q.questionNumber, (qCounts.get(q.questionNumber) ?? 0) + 1);
        }
    }

    const inferenceSections: ThcsAnswerInferenceSection[] = [];

    for (const section of sections) {
        const mcqs = section.questions.filter(
            q => (q.options || []).filter(o => o.trim()).length >= 2 && (qCounts.get(q.questionNumber) ?? 0) === 1,
        );
        if (mcqs.length === 0) continue;

        const questions: ThcsAnswerInferenceQuestion[] = [];
        let lastPassageContext = '';
        for (const q of mcqs) {
            const rawOptions = q.options || [];
            const options: ThcsAnswerInferenceOption[] = [];
            const allowed = new Set<string>();
            rawOptions.forEach((opt, idx) => {
                if (!opt || opt.trim().length === 0) return;
                const letter = (q.optionLabels?.[idx] || String.fromCharCode(65 + idx)).toUpperCase();
                if (!/^[A-H]$/.test(letter)) return;
                allowed.add(letter);
                options.push({ letter, text: opt.trim() });
            });
            if (options.length < 2) continue;

            allowedLettersByQuestion.set(q.questionNumber, allowed);
            const context = q.passageContext?.trim();
            const passageContext = context && context !== lastPassageContext
                ? truncateThcsPassageContext(context)
                : undefined;
            if (passageContext && context) lastPassageContext = context;
            questions.push({
                number: q.questionNumber,
                text: q.text,
                options,
                ...(passageContext ? { passageContext } : {}),
            });
        }

        if (questions.length === 0) continue;

        const sectionPassage = lastPassageContext ? '' : truncateThcsPassageContext(section.passageText ?? '');
        inferenceSections.push({
            name: section.name || 'General',
            ...(sectionPassage ? { passageText: sectionPassage } : {}),
            questions,
        });
    }

    if (inferenceSections.length === 0 || allowedLettersByQuestion.size === 0) {
        return { input: null, allowedLettersByQuestion };
    }

    return {
        input: { sections: inferenceSections },
        allowedLettersByQuestion,
    };
}

export function parseInferenceResponse(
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

/**
 * Run answer inference via `thcs.answerInference` (`heavyThenLight` route) with
 * cumulative `exclude` retries bounded by the shared session AI call budget.
 */
export async function executeAnswerInference(
    sections: ParsedSection[],
    callGateway: AnswerInferenceGatewayCallFn = defaultAnswerInferenceCall,
    retrySession: RetrySession = createRetrySession(),
): Promise<AnswerInferenceResult> {
    const { input, allowedLettersByQuestion } = buildAnswerInferenceInput(sections);
    const totalAttempted = allowedLettersByQuestion.size;

    if (!input || totalAttempted === 0) {
        return { answers: [], totalAttempted: 0, totalInferred: 0 };
    }

    const answers = await executeGatewayTaskWithExclude<InferredAnswer[]>(
        retrySession,
        'thcs.answerInference',
        (exclude) => callGateway(input, exclude),
        (response) => {
            if (!response || response.trim().length < 3) return null;
            const parsed = parseInferenceResponse(response, allowedLettersByQuestion);
            return parsed.length > 0 ? parsed : null;
        },
    );

    const finalAnswers = answers ?? [];
    return { answers: finalAnswers, totalAttempted, totalInferred: finalAnswers.length };
}
