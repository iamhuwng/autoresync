// @ts-nocheck
/**
 * Formative Feedback Service
 * Generates AI-powered formative feedback for THCS test results.
 *
 * Architecture:
 * 1. Deterministic analysis: buckets intents by performance (always runs)
 * 2. AI enhancement: gateway → deterministic-only
 * 3. Integration (task ygx4vv): triggers from auto-marking flow
 *
 * Spec: specs/ai-formative-assessment-feedback
 */

import type {
    THCSGradingResult,
    THCSSection,
    THCSQuestionType,
    FormativeFeedback,
    SkillAnalysis,
    SectionResult,
    QuestionResult,
    StudyRecommendation,
} from '../types/thcs-test.types';
import type {
    SavedResultFeedbackKind,
    SavedResultFeedbackOutcome,
} from '../types/results.types';
import { INTENT_SKILL_MAP } from '../types/thcs-test.types';
import {
    findApprovedStudyBook,
} from '../config/studyResources.config';
import type { FormativeInput } from '../../cloudflare/src/ai-gateway/tasks/formative.ts';
import { runFormativeFeedback } from './ai-port';
import {
    classifySavedResultFeedbackKind,
    getIeltsFeedbackSegmentLabel,
    type IeltsFeedbackFormatKind,
    type IeltsFeedbackSegmentLabel,
    type NormalizedIeltsSegmentBreakdown,
    type NormalizedQuestionTypeBreakdown,
} from './feedbackClassification.service';

// ═══════════════════════════════════════════════════════════════
// Threshold Constants
// ═══════════════════════════════════════════════════════════════

/** Minimum percentage to be classified as a strength */
const STRENGTH_THRESHOLD = 80;
/** Minimum percentage to be classified as revision (below this = critical) */
const REVISION_THRESHOLD = 50;
const NO_ANSWER_LABEL = 'No answer provided';
const BLANK_ANSWER_MARKERS = new Set([
    '',
    '-',
    '—',
    '(blank)',
    '(no answer)',
    '(no answer submitted)',
    'blank',
    'no answer provided',
    'no answer submitted',
    'unanswered',
]);

// ═══════════════════════════════════════════════════════════════
// AI Response Types
// ═══════════════════════════════════════════════════════════════

/** Expected JSON shape from AI provider */
interface AIFeedbackResponse {
    questionTopics: Record<string, { topic: string; category: string }>;
    questionExplanations: Record<string, string>;
    feedback: {
        summary: string;
        strengths: string;
        revision: string;
        critical: string;
    };
    studyRecommendations: StudyRecommendation[];
}

/** Result of an AI call attempt */
interface AICallResult {
    success: boolean;
    data?: AIFeedbackResponse;
    model?: string;
    error?: string;
    allKeysExhausted?: boolean;
}

// ═══════════════════════════════════════════════════════════════
// Core: Deterministic Analysis
// ═══════════════════════════════════════════════════════════════

/**
 * Merge intentBreakdown from all sections into a single aggregated map.
 * Each section has its own intentBreakdown; this combines them.
 */
function mergeIntentBreakdowns(
    sectionResults: SectionResult[]
): Record<string, { correct: number; total: number }> {
    const merged: Record<string, { correct: number; total: number }> = {};

    for (const section of sectionResults) {
        if (!section.intentBreakdown) continue;

        for (const [intent, counts] of Object.entries(section.intentBreakdown)) {
            if (!merged[intent]) {
                merged[intent] = { correct: 0, total: 0 };
            }
            merged[intent].correct += counts.correct;
            merged[intent].total += counts.total;
        }
    }

    return merged;
}

/**
 * Extract question numbers for a given intent from the test sections,
 * and determine which ones the student got wrong.
 */
function getQuestionNumbersByIntent(
    sections: THCSSection[],
    intent: string,
    questionResults: Record<number, { isCorrect: boolean }>
): { all: number[]; wrong: number[] } {
    const all: number[] = [];
    const wrong: number[] = [];

    for (const section of sections) {
        const questions = Array.isArray((section as any).questions) ? (section as any).questions : [];
        for (const q of questions) {
            // Match on either intent or type field
            const qIntent = q.intent || q.type;
            if (qIntent === intent) {
                all.push(q.questionNumber);
                // Check if student got this wrong
                const result = questionResults[q.questionNumber];
                if (result && !result.isCorrect) {
                    wrong.push(q.questionNumber);
                } else if (!result) {
                    // No result = not answered = wrong
                    wrong.push(q.questionNumber);
                }
            }
        }
    }

    return { all: all.sort((a, b) => a - b), wrong: wrong.sort((a, b) => a - b) };
}

/**
 * Build skill analysis entries from merged intent breakdown.
 * Returns all entries sorted by percentage (descending).
 */
function buildSkillAnalysisList(
    mergedBreakdown: Record<string, { correct: number; total: number }>,
    sections: THCSSection[],
    questionResults: Record<number, { isCorrect: boolean }>
): SkillAnalysis[] {
    const entries: SkillAnalysis[] = [];

    for (const [intent, counts] of Object.entries(mergedBreakdown)) {
        if (counts.total === 0) continue;

        const percentage = Math.round((counts.correct / counts.total) * 100);
        const skillInfo = INTENT_SKILL_MAP[intent] || { name: intent, category: 'Other' };
        const qNums = getQuestionNumbersByIntent(sections, intent, questionResults);

        entries.push({
            intent: intent as THCSQuestionType,
            skillName: skillInfo.name,
            correct: counts.correct,
            total: counts.total,
            percentage,
            questionNumbers: qNums.all,
            wrongQuestionNumbers: qNums.wrong,
        });
    }

    // Sort by percentage descending (strengths first)
    entries.sort((a, b) => b.percentage - a.percentage);

    return entries;
}

/**
 * Bucket skill analysis entries into strengths, revision, and critical tiers.
 */
function bucketByPerformance(entries: SkillAnalysis[]): {
    strengths: SkillAnalysis[];
    revision: SkillAnalysis[];
    critical: SkillAnalysis[];
} {
    const strengths: SkillAnalysis[] = [];
    const revision: SkillAnalysis[] = [];
    const critical: SkillAnalysis[] = [];

    for (const entry of entries) {
        if (entry.percentage >= STRENGTH_THRESHOLD) {
            strengths.push(entry);
        } else if (entry.percentage >= REVISION_THRESHOLD) {
            revision.push(entry);
        } else {
            critical.push(entry);
        }
    }

    return { strengths, revision, critical };
}

// ═══════════════════════════════════════════════════════════════
// Deterministic Text Generation
// ═══════════════════════════════════════════════════════════════

/**
 * Format a list of question numbers as a human-readable string.
 * e.g., [1, 3, 5] → "Q1, Q3, Q5"
 */
function formatQuestionList(nums: number[]): string {
    return nums.map(n => `Q${n}`).join(', ');
}

/**
 * Generate a single line describing a skill entry.
 * e.g., "Grammar (Q3, Q4, Q5) — 2/4 correct"
 */
function formatSkillLine(entry: SkillAnalysis): string {
    const qList = formatQuestionList(entry.questionNumbers);
    return `${entry.skillName} (${qList}) — ${entry.correct}/${entry.total} correct`;
}

function isBlankAnswerString(value: string): boolean {
    return BLANK_ANSWER_MARKERS.has(value.trim().toLowerCase());
}

function isBlankAnswerValue(value: unknown): boolean {
    if (value === undefined || value === null) {
        return true;
    }

    if (typeof value === 'string') {
        return isBlankAnswerString(value);
    }

    if (Array.isArray(value)) {
        return value.length === 0 || value.every((entry) => isBlankAnswerValue(entry));
    }

    if (typeof value === 'object') {
        const entries = Object.values(value as Record<string, unknown>);
        return entries.length === 0 || entries.every((entry) => isBlankAnswerValue(entry));
    }

    return false;
}

function formatAnswerValue(value: unknown): string {
    if (isBlankAnswerValue(value)) {
        return NO_ANSWER_LABEL;
    }

    if (Array.isArray(value)) {
        const parts = value
            .map((entry) => String(entry ?? '').trim())
            .filter((entry) => entry.length > 0 && !isBlankAnswerString(entry));
        return parts.length > 0 ? parts.join(', ') : NO_ANSWER_LABEL;
    }
    if (value && typeof value === 'object') {
        const parts = Object.entries(value as Record<string, unknown>)
            .map(([key, entryValue]) => `${key}: ${String(entryValue ?? '').trim()}`)
            .filter((entry) => !entry.endsWith(':') && !entry.endsWith(`: ${NO_ANSWER_LABEL}`));
        return parts.length > 0 ? parts.join('; ') : NO_ANSWER_LABEL;
    }
    return String(value);
}

type WeakExplanationContext = SavedResultFeedbackKind | FeedbackPromptMetadata | null | undefined;

function isIeltsReadingMarker(text: string): boolean {
    return [
        'passage',
        'paragraph',
        'line',
        'heading',
        'synonym',
        'paraphrase',
        'scan',
        'scanning',
        'skim',
        'skimming',
        'true false not given',
        'tfng',
        'yes no not given',
        'ynng',
        'matching headings',
        'completion',
        'word limit',
        'location',
    ].some((marker) => text.includes(marker));
}

function isIeltsListeningMarker(text: string): boolean {
    return [
        'listening',
        'speaker',
        'recording',
        'audio',
        'heard',
        'heard it',
        'spelling',
        'plural',
        'number',
        'distractor',
        'map',
        'diagram',
        'form completion',
        'note completion',
        'table completion',
        'answer transfer',
    ].some((marker) => text.includes(marker));
}

function inferIeltsFormatKindFromText(text: string): IeltsFeedbackFormatKind | null {
    const normalized = text.toLowerCase();
    const readingMarkerHit = isIeltsReadingMarker(normalized);
    const listeningMarkerHit = isIeltsListeningMarker(normalized);

    if (listeningMarkerHit && !readingMarkerHit) {
        return 'ielts-listening';
    }

    if (readingMarkerHit && !listeningMarkerHit) {
        return 'ielts-reading';
    }

    return null;
}

export interface FormativeFeedbackSnapshotResult {
    feedback: FormativeFeedback;
    aiApplied: boolean;
    mode: 'ai' | 'deterministic';
}

export async function generateFormativeFeedbackSnapshot(
    gradingResult: THCSGradingResult,
    sections: THCSSection[],
    testMetadata: FeedbackPromptMetadata,
    resultId: string,
): Promise<FormativeFeedbackSnapshotResult> {
    const feedback = generateDeterministicFeedback(gradingResult, sections);
    const aiResult = await generateAIFeedbackViaGateway(gradingResult, sections, testMetadata);

    if (aiResult) {
        feedback.questionTopics = aiResult.data.questionTopics;
        feedback.questionExplanations = getRenderableQuestionExplanations(
            aiResult.data.questionExplanations,
            testMetadata,
        );
        feedback.aiFeedback = aiResult.data.feedback;
        feedback.studyRecommendations = aiResult.data.studyRecommendations;
        feedback.aiModel = aiResult.model;
    } else {
        console.log('[FormativeFeedback] Using deterministic-only feedback');
    }

    feedback.fallbackQuestionExplanations = buildFallbackQuestionExplanations(
        gradingResult.questionResults || {},
        sections,
    );
    feedback.resultId = resultId;
    feedback.generationMode = aiResult ? 'ai' : 'deterministic';

    return {
        feedback,
        aiApplied: Boolean(aiResult),
        mode: aiResult ? 'ai' : 'deterministic',
    };
}

function resolveWeakExplanationContextKind(context?: WeakExplanationContext): SavedResultFeedbackKind {
    if (!context) {
        return null;
    }

    if (typeof context === 'string' || context === null) {
        return context;
    }

    if (context.kind) {
        return context.kind;
    }

    if (context.formatKind === 'ielts-reading' || context.formatKind === 'ielts-listening') {
        return context.formatKind;
    }

    if (context.family === 'ielts') {
        return classifySavedResultFeedbackKind({
            testType: context.type,
            testSkill: context.skill,
            bandScore: context.bandScore,
            thcsData: undefined,
            ieltsData: context.passageResults?.length ? { passageResults: context.passageResults } : undefined,
            questionResults: [],
        } as any);
    }

    const candidate = context as any;
    if (candidate.testType || candidate.testSkill || candidate.ieltsData || candidate.thcsData) {
        return classifySavedResultFeedbackKind(candidate);
    }

    return context.kind ?? null;
}

function isWeakIeltsQuestionExplanation(
    normalized: string,
    kind: IeltsFeedbackFormatKind | null,
): boolean {
    const hasReadingMarkers = isIeltsReadingMarker(normalized);
    const hasListeningMarkers = isIeltsListeningMarker(normalized);

    if (kind === 'ielts-reading') {
        if (hasListeningMarkers && !hasReadingMarkers) {
            return true;
        }

        if (
            normalized.includes('grammar rule')
            || normalized.includes('vocabulary pattern')
            || normalized.includes('sentence arrangement')
        ) {
            return true;
        }
    }

    if (kind === 'ielts-listening') {
        if (hasReadingMarkers && !hasListeningMarkers) {
            return true;
        }

        if (
            normalized.includes('grammar rule')
            || normalized.includes('vocabulary pattern')
            || normalized.includes('sentence arrangement')
        ) {
            return true;
        }
    }

    return false;
}

export interface FallbackQuestionContext {
    text?: string;
    options?: string[];
    intent?: string;
    teacherExplanation?: string;
    sectionName?: string;
    passageTitle?: string;
    passageContent?: string;
    originalSentence?: string;
    sentenceTemplate?: string;
    underlinedParts?: string;
}

const ANALYSIS_STOPWORDS = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'because', 'but', 'by', 'for', 'from', 'had', 'has', 'have',
    'he', 'her', 'his', 'in', 'into', 'is', 'it', 'its', 'of', 'on', 'or', 'she', 'that', 'the', 'their',
    'there', 'they', 'this', 'to', 'was', 'were', 'which', 'with', 'would', 'you', 'your',
]);

function normalizeExplanationText(text: string | undefined): string {
    return String(text || '').replace(/\s+/g, ' ').trim();
}

function shortenText(text: string | undefined, maxLength = 160): string {
    const normalized = normalizeExplanationText(text);
    if (!normalized) {
        return '';
    }

    if (normalized.length <= maxLength) {
        return normalized;
    }

    return `${normalized.slice(0, maxLength - 3).trimEnd()}...`;
}

function humanizeIntent(intent: string | undefined): string {
    const raw = String(intent || '').trim();
    if (!raw) {
        return 'language analysis';
    }

    const skillInfo = INTENT_SKILL_MAP[raw];
    if (skillInfo?.name) {
        return skillInfo.name;
    }

    return raw.replace(/[_-]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

function normalizeIntentKey(intent: string | undefined): string {
    return String(intent || '')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
}

function buildQuestionContextMap(sections?: THCSSection[]): Record<number, FallbackQuestionContext> {
    const questionDataMap: Record<number, FallbackQuestionContext> = {};

    if (!sections) {
        return questionDataMap;
    }

    for (const section of sections) {
        const questions = Array.isArray((section as any).questions) ? (section as any).questions : [];
        const sectionName = (section as any).name || (section as any).sectionName;
        const passageTitle = (section as any).passage?.title || undefined;
        const passageContent = (section as any).passage?.content || undefined;

        for (const question of questions) {
            const explanationText = typeof question.explanation?.text === 'string'
                ? question.explanation.text
                : '';

            questionDataMap[question.questionNumber] = {
                text: question.questionText,
                options: Array.isArray(question.options) ? question.options : undefined,
                intent: question.intent || question.type,
                teacherExplanation: explanationText,
                sectionName,
                passageTitle,
                passageContent,
                originalSentence: (question as any).originalSentence,
                sentenceTemplate: (question as any).sentenceTemplate,
                underlinedParts: (question as any).underlinedParts,
            };
        }
    }

    return questionDataMap;
}

function formatLabeledAnswer(answer: unknown, options?: string[]): string {
    const baseAnswer = formatAnswerValue(answer);
    if (!options || options.length === 0 || baseAnswer === NO_ANSWER_LABEL) {
        return `"${baseAnswer}"`;
    }

    const normalized = baseAnswer.trim().toUpperCase();
    if (/^[A-D]$/.test(normalized)) {
        const optionIndex = normalized.charCodeAt(0) - 65;
        const optionText = options[optionIndex];
        if (optionText) {
            return `"${normalized}" (${optionText})`;
        }
    }

    return `"${baseAnswer}"`;
}

function buildPromptReference(context: FallbackQuestionContext): string {
    const candidate = context.originalSentence
        || context.sentenceTemplate
        || context.underlinedParts
        || context.text
        || context.passageTitle
        || context.sectionName
        || '';

    const promptReference = shortenText(candidate, 180);
    if (!promptReference || /^Question \d+$/i.test(promptReference)) {
        return 'the original prompt';
    }

    return `"${promptReference}"`;
}

function splitIntoAnalysisSentences(text: string | undefined): string[] {
    return normalizeExplanationText(text)
        .split(/(?<=[.!?])\s+|\n+/)
        .map((entry) => entry.trim())
        .filter(Boolean);
}

function tokenizeForAnalysis(text: string | undefined): string[] {
    const tokens = normalizeExplanationText(text)
        .toLowerCase()
        .match(/[a-z][a-z'-]{2,}/g);

    if (!tokens) {
        return [];
    }

    return tokens.filter((token) => !ANALYSIS_STOPWORDS.has(token));
}

function getComparableAnswerText(answer: unknown, options?: string[]): string {
    const rawAnswer = formatAnswerValue(answer).trim();
    if (options && /^[A-D]$/i.test(rawAnswer)) {
        const optionIndex = rawAnswer.toUpperCase().charCodeAt(0) - 65;
        return String(options[optionIndex] || rawAnswer).trim();
    }

    return rawAnswer;
}

type QuestionResultCollection = Record<number, QuestionResult> | QuestionResult[] | null | undefined;

function getQuestionResultEntries(questionResults: QuestionResultCollection): Array<{ key: string; questionResult: QuestionResult }> {
    if (!questionResults) {
        return [];
    }

    if (Array.isArray(questionResults)) {
        return questionResults
            .filter((questionResult): questionResult is QuestionResult => Boolean(questionResult))
            .map((questionResult) => ({
                key: normalizeQuestionMappingKey(String(questionResult.questionNumber)),
                questionResult,
            }))
            .filter((entry) => entry.key.length > 0);
    }

    return Object.entries(questionResults)
        .map(([rawKey, questionResult]) => ({
            key: normalizeQuestionMappingKey(String(questionResult?.questionNumber ?? rawKey)),
            questionResult,
        }))
        .filter((entry): entry is { key: string; questionResult: QuestionResult } => Boolean(entry.key && entry.questionResult));
}

function findBestContextExcerpt(
    sources: Array<string | undefined>,
    targets: Array<string | undefined>,
    fallback: string,
): string {
    const targetTokens = Array.from(new Set(targets.flatMap((target) => tokenizeForAnalysis(target))));
    if (targetTokens.length === 0) {
        return fallback;
    }

    let bestSentence = '';
    let bestScore = -1;

    for (const source of sources) {
        for (const sentence of splitIntoAnalysisSentences(source)) {
            const sentenceTokens = new Set(tokenizeForAnalysis(sentence));
            if (sentenceTokens.size === 0) {
                continue;
            }

            const overlap = targetTokens.filter((token) => sentenceTokens.has(token)).length;
            if (overlap > bestScore) {
                bestScore = overlap;
                bestSentence = sentence;
            }
        }
    }

    return bestScore > 0 ? shortenText(bestSentence, 180) : fallback;
}

function parseSentenceArrangementItems(text: string | undefined): Array<{ key: string; text: string }> {
    const promptText = String(text || '');
    if (!promptText) {
        return [];
    }

    return promptText
        .split(/(?=\b[a-e]\.\s)/i)
        .map((chunk) => chunk.trim())
        .filter(Boolean)
        .map((chunk) => {
            const match = chunk.match(/^([a-e])\.\s([\s\S]+)$/i);
            if (!match) {
                return null;
            }

            return {
                key: match[1].toLowerCase(),
                text: normalizeExplanationText(match[2]),
            };
        })
        .filter((item): item is { key: string; text: string } => Boolean(item));
}

function parseArrangementSequence(answer: unknown, options?: string[]): string[] {
    const rawAnswer = formatAnswerValue(answer).trim();
    const answerText = /^[A-D]$/i.test(rawAnswer)
        ? String(options?.[rawAnswer.toUpperCase().charCodeAt(0) - 65] || rawAnswer)
        : rawAnswer;
    const normalized = answerText.toLowerCase().replace(/\s+/g, '');

    if (/^[a-e](?:[-,>][a-e]){2,7}$/.test(normalized)) {
        return normalized.split(/[-,>]/).filter(Boolean);
    }

    const compact = normalized.replace(/[^a-e]/g, '');
    return compact.length >= 3 && compact.length <= 8 ? compact.split('') : [];
}

function looksLikeDependentSentence(text: string): boolean {
    return /^(he|she|they|it|this|that|these|those|their|his|her|however|but|so|then|therefore|instead|meanwhile|afterwards|finally|also)\b/i
        .test(text.trim());
}

function describeSentenceLink(previousKey: string, previousText: string, nextKey: string, nextText: string): string {
    const previous = normalizeExplanationText(previousText);
    const next = normalizeExplanationText(nextText);
    const nextLower = next.toLowerCase();

    if (previous.endsWith('?')) {
        return `Sentence ${nextKey} follows sentence ${previousKey} because it reads like the response to the question or problem raised just before it.`;
    }

    const connectorMatch = nextLower.match(/^(however|but|so|then|therefore|instead|meanwhile|finally|afterwards|for example|as a result|because)\b/);
    if (connectorMatch) {
        return `Sentence ${nextKey} must come after sentence ${previousKey} because the connector "${connectorMatch[1]}" signals a follow-up, contrast, result, or example rather than a new opening.`;
    }

    if (looksLikeDependentSentence(next)) {
        return `Sentence ${nextKey} belongs after sentence ${previousKey} because it begins with a pronoun or follow-up cue that needs an earlier sentence to establish the reference.`;
    }

    const sharedTokens = tokenizeForAnalysis(previous)
        .filter((token, index, arr) => arr.indexOf(token) === index)
        .filter((token) => tokenizeForAnalysis(next).includes(token))
        .slice(0, 2);

    if (sharedTokens.length > 0) {
        return `Sentence ${nextKey} fits after sentence ${previousKey} because both sentences develop the idea of ${sharedTokens.join(' and ')}, so the second one continues the first naturally.`;
    }

    return `Sentence ${nextKey} works after sentence ${previousKey} because it develops the same situation instead of starting a completely new one.`;
}

function buildSentenceArrangementExplanation(
    questionResult: QuestionResult,
    context: FallbackQuestionContext,
    studentAnswerLabel: string,
    correctAnswerLabel: string,
): string | null {
    const items = parseSentenceArrangementItems(context.text);
    const correctSequence = parseArrangementSequence(questionResult.correctAnswer, context.options);

    if (items.length < 3 || correctSequence.length < 3) {
        return null;
    }

    const itemMap = Object.fromEntries(items.map((item) => [item.key, item.text]));
    const chosenSequence = parseArrangementSequence(questionResult.studentAnswer, context.options);
    const openingKey = correctSequence[0];
    const openingText = itemMap[openingKey] || '';
    const remainingTexts = correctSequence.slice(1).map((key) => itemMap[key]).filter(Boolean);
    const openingReason = looksLikeDependentSentence(openingText)
        ? `it still makes the most sense once you compare the other choices, because the other sentences depend even more heavily on earlier context.`
        : `it introduces the main situation before the later sentences react to it or add consequences.`;

    const parts: string[] = [
        `This is an ordering question, so the key is to find the sentence that can open the paragraph without depending on anything earlier. Sentence ${openingKey} has to come first because ${openingReason}`,
    ];

    if (questionResult.studentAnswer && chosenSequence.length > 0) {
        const mismatchIndex = chosenSequence.findIndex((key, index) => key !== correctSequence[index]);
        if (mismatchIndex === 0) {
            parts.push(`Your chosen order starts with sentence ${chosenSequence[0]}, but that sentence reads like a reaction or continuation instead of a clean introduction.`);
        } else if (mismatchIndex > 0) {
            const previousCorrectKey = correctSequence[mismatchIndex - 1];
            const chosenKey = chosenSequence[mismatchIndex];
            parts.push(`Your order first breaks down after sentence ${previousCorrectKey}: sentence ${chosenKey} does not follow it as naturally as sentence ${correctSequence[mismatchIndex]}.`);
        }
    } else {
        parts.push(`A common trap here is that several orders look possible at first, but only one sequence lets every sentence connect smoothly to the one before it.`);
    }

    const linkReasons = correctSequence
        .slice(1, 4)
        .map((key, index) => describeSentenceLink(correctSequence[index], itemMap[correctSequence[index]] || '', key, itemMap[key] || ''));
    parts.push(...linkReasons);

    const closingKey = correctSequence[correctSequence.length - 1];
    if (closingKey && itemMap[closingKey]) {
        parts.push(`That is why the correct arrangement is ${correctAnswerLabel}: it creates a paragraph that moves logically from "${shortenText(openingText, 80)}" to "${shortenText(itemMap[closingKey], 80)}".`);
    }

    parts.push(`When you solve these questions, lock the opening sentence first, then use pronouns, connectors, and repeated ideas to test each next link instead of guessing the whole order at once.`);

    return parts.join(' ');
}

function detectGrammarSignal(text: string | undefined): { marker: string; rule: string; why: string } | null {
    const normalized = String(text || '').toLowerCase();
    if (!normalized) {
        return null;
    }

    const detectors = [
        {
            pattern: /\b(since|for|already|yet|just|ever|never)\b/,
            rule: 'a tense that connects past action to the present, usually the present perfect',
            why: 'that time marker points to an unfinished time frame rather than a completed past event',
        },
        {
            pattern: /\b(yesterday|last|ago|in \d{4})\b/,
            rule: 'the past simple',
            why: 'the time expression fixes the action at a completed moment in the past',
        },
        {
            pattern: /\b(tomorrow|next week|next month|soon)\b/,
            rule: 'a future form',
            why: 'the time expression points forward rather than backward',
        },
        {
            pattern: /\b(if)\b[\s\S]{0,40}\b(would|could|might)\b/,
            rule: 'a conditional pattern',
            why: 'the sentence is linking a condition with its imagined result',
        },
        {
            pattern: /\b(than|as .* as)\b/,
            rule: 'a comparative structure',
            why: 'the sentence is explicitly comparing two things',
        },
        {
            pattern: /\b(look forward to|interested in|good at|used to|prefer|enjoy|avoid|suggest)\b/,
            rule: 'the verb or structure required by that fixed expression',
            why: 'the key phrase controls the form that can follow it',
        },
    ];

    for (const detector of detectors) {
        const match = normalized.match(detector.pattern);
        if (match) {
            return {
                marker: match[1],
                rule: detector.rule,
                why: detector.why,
            };
        }
    }

    return null;
}

function buildReadingOrContextExplanation(
    questionResult: QuestionResult,
    context: FallbackQuestionContext,
    studentAnswerLabel: string,
    correctAnswerLabel: string,
): string {
    const correctOptionText = getComparableAnswerText(questionResult.correctAnswer, context.options);
    const chosenOptionText = getComparableAnswerText(questionResult.studentAnswer, context.options);
    const clueExcerpt = findBestContextExcerpt(
        [context.passageContent, context.text],
        [correctOptionText, chosenOptionText, context.text],
        buildPromptReference(context),
    );

    const parts = [
        `The strongest clue for this question is ${clueExcerpt.startsWith('"') ? clueExcerpt : `"${clueExcerpt}"`}.`,
    ];

    if (chosenOptionText && chosenOptionText !== NO_ANSWER_LABEL) {
        parts.push(`You chose ${studentAnswerLabel}, which can look plausible if you focus on one repeated word or one surface detail, but it does not match the full meaning of that clue.`);
    } else {
        parts.push(`Because you left it blank, the fastest way in is to anchor your answer to that exact clue instead of trying to remember the whole passage at once.`);
    }

    if (context.teacherExplanation) {
        parts.push(`The correct answer is ${correctAnswerLabel} because ${normalizeExplanationText(context.teacherExplanation).replace(/\.$/, '')}.`);
    } else {
        parts.push(`The correct answer is ${correctAnswerLabel} because it is the option that preserves the full meaning of the relevant line, not just part of the topic.`);
    }

    parts.push(`A good method is to find the key line first, paraphrase it in simple words, and then choose the option that says the same thing without adding or changing information.`);
    return parts.join(' ');
}

function buildGrammarOrVocabularyExplanation(
    questionResult: QuestionResult,
    context: FallbackQuestionContext,
    studentAnswerLabel: string,
    correctAnswerLabel: string,
): string {
    const clueExcerpt = findBestContextExcerpt(
        [context.text, context.sentenceTemplate, context.originalSentence, context.underlinedParts],
        [getComparableAnswerText(questionResult.correctAnswer, context.options), getComparableAnswerText(questionResult.studentAnswer, context.options)],
        buildPromptReference(context),
    );
    const signal = detectGrammarSignal(context.originalSentence || context.sentenceTemplate || context.underlinedParts || context.text);
    const parts: string[] = [];

    if (signal) {
        parts.push(`The clue "${signal.marker}" in ${clueExcerpt.startsWith('"') ? clueExcerpt : `"${clueExcerpt}"`} controls the answer here. It tells you that the sentence needs ${signal.rule} because ${signal.why}.`);
    } else {
        parts.push(`Read the sentence as a whole: ${clueExcerpt.startsWith('"') ? clueExcerpt : `"${clueExcerpt}"`}. The answer has to fit that exact grammar or meaning environment, not just look familiar by itself.`);
    }

    if (!isBlankAnswerValue(questionResult.studentAnswer)) {
        parts.push(`You chose ${studentAnswerLabel}. That choice is tempting if you focus only on the general topic, but it does not fit the structure or meaning of this specific sentence as well as the correct option does.`);
    } else {
        parts.push(`Because you left it blank, the best starting point is to identify the controlling clue in the sentence first, then test each option against that clue.`);
    }

    if (context.teacherExplanation) {
        parts.push(`The correct answer is ${correctAnswerLabel} because ${normalizeExplanationText(context.teacherExplanation).replace(/\.$/, '')}.`);
    } else {
        parts.push(`The correct answer is ${correctAnswerLabel} because it keeps the sentence grammatical, logical, and natural from beginning to end.`);
    }

    parts.push(`To solve similar questions, underline the key signal in the sentence, eliminate any option that breaks that signal, and only then choose the option that still sounds fully correct in context.`);
    return parts.join(' ');
}

function getReasoningGuidance(intent: string | undefined): {
    temptingReason: string;
    correctReason: string;
    solvingSteps: string;
} {
    const normalizedIntent = normalizeIntentKey(intent);

    if (normalizedIntent.includes('pronunciation')) {
        return {
            temptingReason: 'spelling can make two words look similar even when their underlined sounds are pronounced differently.',
            correctReason: 'the correct option is the only one whose underlined sound breaks the common pronunciation pattern shared by the other three choices.',
            solvingSteps: 'say each underlined part aloud, group the words with the same sound, and then choose the odd one out instead of trusting spelling alone.',
        };
    }

    if (normalizedIntent.includes('stress')) {
        return {
            temptingReason: 'words with similar endings often look alike, but their stressed syllables may fall in different positions.',
            correctReason: 'the right answer is the option whose primary stress pattern differs from the other choices.',
            solvingSteps: 'mark the stressed syllable in every option, compare the patterns side by side, and eliminate the three words that share the same stress placement.',
        };
    }

    if (
        normalizedIntent.includes('reading')
        || normalizedIntent.includes('matching')
        || normalizedIntent.includes('notice')
        || normalizedIntent.includes('announcement')
        || normalizedIntent.includes('reference')
        || normalizedIntent.includes('dialogue')
        || normalizedIntent.includes('true_false')
        || normalizedIntent.includes('yes_no')
    ) {
        return {
            temptingReason: 'a distractor often repeats a keyword from the text, but it does not match the full meaning, reference, or detail required by the question.',
            correctReason: 'the right answer is the one supported by the actual clue in the text or dialogue after you check the full idea rather than one isolated word.',
            solvingSteps: 'locate the exact line or idea in the text, paraphrase it in your own words, eliminate options that distort the meaning, and then choose the option that matches the context completely.',
        };
    }

    if (
        normalizedIntent.includes('grammar')
        || normalizedIntent.includes('verb_form')
        || normalizedIntent.includes('word_form')
        || normalizedIntent.includes('rewrite')
        || normalizedIntent.includes('error_identification')
        || normalizedIntent.includes('sentence_arrangement')
    ) {
        return {
            temptingReason: 'the wrong option may look possible in isolation, but it breaks the sentence structure, tense logic, agreement, or transformation pattern once you read the whole sentence.',
            correctReason: 'the correct answer is the one that keeps the sentence grammatical, logical, and natural from start to finish.',
            solvingSteps: 'read the whole sentence first, identify the grammar signal or transformation requirement, test each option against that rule, and keep only the answer that preserves both form and meaning.',
        };
    }

    if (
        normalizedIntent.includes('vocabulary')
        || normalizedIntent.includes('synonym')
        || normalizedIntent.includes('antonym')
        || normalizedIntent.includes('cloze')
    ) {
        return {
            temptingReason: 'a distractor may be related to the topic or share the same root word, but it does not fit the exact meaning or collocation required in context.',
            correctReason: 'the correct answer is the option whose meaning and word partnership fit the sentence or passage most precisely.',
            solvingSteps: 'check the words before and after the gap, decide what meaning the sentence really needs, eliminate any option with the wrong collocation or nuance, and then choose the best semantic fit.',
        };
    }

    return {
        temptingReason: 'the wrong answer can look reasonable at first glance, but it does not satisfy the full logic of the question once every clue is considered.',
        correctReason: 'the correct answer is the option that works with both the language pattern and the overall meaning of the prompt.',
        solvingSteps: 'read the whole prompt carefully, identify the key clue that controls the answer, remove options that only partially fit, and then select the answer that remains correct in full context.',
    };
}

export function isWeakQuestionExplanation(
    text: string | null | undefined,
    context?: WeakExplanationContext,
): boolean {
    const normalized = normalizeExplanationText(text || '');
    if (!normalized) {
        return true;
    }

    if (
        normalized.toLowerCase().includes('review the grammar rule or vocabulary pattern behind this question')
        || normalized.toLowerCase().includes('try again with similar exercises')
    ) {
        return true;
    }

    const scaffoldMarkers = [
        'this question tests',
        'missing a response here usually means',
        'when you review it, go back to',
        'a reliable way to solve questions like this is to',
        'the correct answer works because the correct answer is',
        'the strongest clue for this question is',
        'the fastest way in is to anchor your answer to that exact clue',
        'a good method is to find the key line first',
        'this is an ordering question, so the key is to find the sentence that can open the paragraph',
        'a common trap here is that several orders look possible at first',
        'when you solve these questions, lock the opening sentence first',
    ];
    const scaffoldHits = scaffoldMarkers.filter((marker) => normalized.toLowerCase().includes(marker)).length;
    if (scaffoldHits >= 2) {
        return true;
    }

    const sentenceCount = normalized
        .split(/[.!?]+/)
        .map((sentence) => sentence.trim())
        .filter(Boolean)
        .length;

    if (normalized.length < 110 || sentenceCount < 2) {
        return true;
    }

    const resolvedKind = resolveWeakExplanationContextKind(context);
    const inferredFormatKind = inferIeltsFormatKindFromText(normalized);
    const formatKind = resolvedKind === 'ielts-reading' || resolvedKind === 'ielts-listening'
        ? resolvedKind
        : inferredFormatKind;

    return formatKind
        ? isWeakIeltsQuestionExplanation(normalized.toLowerCase(), formatKind)
        : false;
}

const UNANSWERED_STATE_PATTERNS = [
    /\bleft\s+(?:(?:it|the|this)\s+)?(?:(?:question|item)\s+)?blank\b/,
    /\bleft\s+(?:(?:it|the|this)\s+)?(?:(?:question|item)\s+)?unanswered\b/,
    /\bdid(?:\s+not|n['’]t)\s+(?:answer|provide\s+an?\s+answer|give\s+an?\s+answer|submit\s+an?\s+answer|attempt)\b/,
    /\bno\s+answer\s+(?:was\s+)?(?:provided|submitted|given)\b/,
    /\b(?:was(?:\s+not|n['’]t)|not)\s+answered\b/,
    /\bunanswered\b/,
];

function explanationMentionsUnansweredState(text: string | null | undefined): boolean {
    const normalized = normalizeExplanationText(text || '').toLowerCase();
    return UNANSWERED_STATE_PATTERNS.some((pattern) => pattern.test(normalized));
}

function explanationMentionsChosenState(text: string | null | undefined): boolean {
    const normalized = normalizeExplanationText(text || '').toLowerCase();
    return normalized.includes('you chose')
        || normalized.includes('student chose')
        || normalized.includes('you selected')
        || normalized.includes('student selected')
        || normalized.includes('you picked')
        || normalized.includes('student picked');
}

function hasExplanationAnswerStateMismatch(
    explanations: Record<string, string> | null | undefined,
    questionResults: QuestionResultCollection,
): boolean {
    if (!explanations) {
        return false;
    }

    return getQuestionResultEntries(questionResults).some(({ key, questionResult }) => {
        if (questionResult.isCorrect) {
            return false;
        }

        const explanation = getExplanationForQuestion(explanations, key);
        if (!explanation) {
            return false;
        }

        const mentionsUnanswered = explanationMentionsUnansweredState(explanation);
        const mentionsChosen = explanationMentionsChosenState(explanation);

        const unanswered = isBlankAnswerValue(questionResult.studentAnswer);
        return unanswered
            ? mentionsChosen || !mentionsUnanswered
            : mentionsUnanswered;
    });
}

function hasFallbackAnswerStateMismatch(feedback: FormativeFeedback): boolean {
    return Object.entries(feedback.fallbackQuestionExplanations || {}).some(([key, fallbackExplanation]) => {
        const explanation = getExplanationForQuestion(feedback.questionExplanations || {}, key);
        if (!explanation) {
            return false;
        }

        const fallbackMentionsUnanswered = explanationMentionsUnansweredState(fallbackExplanation);
        const fallbackMentionsChosen = explanationMentionsChosenState(fallbackExplanation);
        const explanationMentionsUnanswered = explanationMentionsUnansweredState(explanation);
        const explanationMentionsChosen = explanationMentionsChosenState(explanation);

        if (fallbackMentionsUnanswered) {
            return explanationMentionsChosen && !explanationMentionsUnanswered;
        }

        if (fallbackMentionsChosen) {
            return explanationMentionsUnanswered && !explanationMentionsChosen;
        }

        return false;
    });
}

export function buildFallbackQuestionExplanation(
    questionNumber: number,
    questionResult: QuestionResult,
    context?: FallbackQuestionContext
): string {
    const qData = context || {};
    const skillLabel = humanizeIntent(qData.intent);
    const promptReference = buildPromptReference(qData);
    const studentAnswer = formatAnswerValue(questionResult.studentAnswer);
    const studentAnswerLabel = formatLabeledAnswer(questionResult.studentAnswer, qData.options);
    const correctAnswerLabel = questionResult.correctAnswer !== undefined
        ? formatLabeledAnswer(questionResult.correctAnswer, qData.options)
        : '"(see correct answer above)"';
    const intent = normalizeIntentKey(qData.intent);

    if (intent.includes('sentence_arrangement')) {
        const sentenceArrangementExplanation = buildSentenceArrangementExplanation(
            questionResult,
            qData,
            studentAnswerLabel,
            correctAnswerLabel,
        );
        if (sentenceArrangementExplanation) {
            return sentenceArrangementExplanation;
        }
    }

    if (
        intent.includes('reading')
        || intent.includes('matching')
        || intent.includes('notice')
        || intent.includes('announcement')
        || intent.includes('reference')
        || intent.includes('dialogue')
        || intent.includes('true_false')
        || intent.includes('yes_no')
    ) {
        return buildReadingOrContextExplanation(questionResult, qData, studentAnswerLabel, correctAnswerLabel);
    }

    if (
        intent.includes('grammar')
        || intent.includes('verb_form')
        || intent.includes('word_form')
        || intent.includes('rewrite')
        || intent.includes('error_identification')
        || intent.includes('vocabulary')
        || intent.includes('synonym')
        || intent.includes('antonym')
        || intent.includes('cloze')
        || intent.includes('closest_meaning')
    ) {
        return buildGrammarOrVocabularyExplanation(questionResult, qData, studentAnswerLabel, correctAnswerLabel);
    }

    const passageReference = shortenText(qData.passageTitle || qData.sectionName, 80);
    const guidance = getReasoningGuidance(qData.intent);
    const parts: string[] = [
        `This question tests ${skillLabel.toLowerCase()} in the context of ${promptReference}.`,
    ];

    if (studentAnswer !== NO_ANSWER_LABEL) {
        parts.push(`You chose ${studentAnswerLabel}, but the correct answer is ${correctAnswerLabel}. ${guidance.temptingReason}`);
    } else {
        parts.push(`You left this question unanswered, but the correct answer is ${correctAnswerLabel}. Missing a response here usually means the key grammar or meaning clue in the prompt was not fully tracked.`);
    }

    if (qData.teacherExplanation) {
        parts.push(`The correct answer works because ${normalizeExplanationText(qData.teacherExplanation).replace(/\.$/, '')}.`);
    } else {
        parts.push(`The correct answer works because ${guidance.correctReason}`);
    }

    if (passageReference) {
        parts.push(`When you review it, go back to ${passageReference} and trace the exact clue before choosing again.`);
    }

    parts.push(`A reliable way to solve questions like this is to ${guidance.solvingSteps}`);

    return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function buildFallbackQuestionExplanations(
    questionResults: Record<number, QuestionResult>,
    sections?: THCSSection[]
): Record<string, string> {
    const explanations: Record<string, string> = {};
    const questionDataMap = buildQuestionContextMap(sections);

    for (const [rawQuestionNumber, questionResult] of Object.entries(questionResults || {})) {
        if (questionResult.isCorrect) continue;

        const questionNumber = Number(rawQuestionNumber);
        explanations[String(questionNumber)] = buildFallbackQuestionExplanation(
            questionNumber,
            questionResult,
            questionDataMap[questionNumber],
        );
    }

    return explanations;
}

/**
 * Build the deterministic fallback text from the analysis buckets.
 * This text is always generated, even when AI succeeds (as a fallback).
 */
function buildDeterministicText(
    analysis: { strengths: SkillAnalysis[]; revision: SkillAnalysis[]; critical: SkillAnalysis[] },
    totalCorrect: number,
    totalQuestions: number,
    scaledScore: number
): string {
    const lines: string[] = [];

    // Summary line
    lines.push(`You achieved ${totalCorrect}/${totalQuestions} correct answers (${scaledScore.toFixed(1)}/10).`);

    // Strengths
    if (analysis.strengths.length > 0) {
        lines.push('');
        lines.push('✅ Strengths:');
        for (const entry of analysis.strengths) {
            lines.push(`  • ${formatSkillLine(entry)}`);
        }
    }

    // Revision
    if (analysis.revision.length > 0) {
        lines.push('');
        lines.push('⚠️ Needs revision:');
        for (const entry of analysis.revision) {
            const wrongList = entry.wrongQuestionNumbers.length > 0
                ? ` (wrong: ${formatQuestionList(entry.wrongQuestionNumbers)})`
                : '';
            lines.push(`  • ${formatSkillLine(entry)}${wrongList}`);
        }
    }

    // Critical
    if (analysis.critical.length > 0) {
        lines.push('');
        lines.push('🔴 Critical gaps:');
        for (const entry of analysis.critical) {
            const wrongList = entry.wrongQuestionNumbers.length > 0
                ? ` (wrong: ${formatQuestionList(entry.wrongQuestionNumbers)})`
                : '';
            lines.push(`  • ${formatSkillLine(entry)}${wrongList}`);
        }
    }

    // If no data at all
    if (analysis.strengths.length === 0 && analysis.revision.length === 0 && analysis.critical.length === 0) {
        lines.push('');
        lines.push('No detailed skill breakdown available for this test.');
    }

    return lines.join('\n');
}

// ═══════════════════════════════════════════════════════════════
// AI Prompt Construction
// ═══════════════════════════════════════════════════════════════

/**
 * Build the feedback prompt from test data.
 */
export interface FeedbackPromptMetadata {
    title: string;
    gradeLevel: number;
    type?: string;
    skill?: string;
    kind?: SavedResultFeedbackKind;
    family?: 'thcs' | 'ielts' | 'generic';
    formatKind?: IeltsFeedbackFormatKind;
    segmentLabel?: IeltsFeedbackSegmentLabel;
    bandScore?: number;
    passageResults?: Array<{
        passageName: string;
        questionRange: [number, number];
        correct: number;
        total: number;
        percentage: number;
    }>;
    segmentBreakdown?: NormalizedIeltsSegmentBreakdown[];
    questionTypeBreakdown?: NormalizedQuestionTypeBreakdown[];
    unansweredCount?: number;
    timeSpent?: number;
    totalQuestions?: number;
}

export interface FormativeFeedbackGenerationResult {
    saved: boolean;
    aiApplied: boolean;
    mode: 'ai' | 'deterministic' | 'failed';
    error?: string;
    reusedExisting?: boolean;
    upgradeAttempted?: boolean;
    upgradeApplied?: boolean;
}

export interface GenerateFormativeFeedbackOptions {
    forceAiUpgrade?: boolean;
    triggerSource?: string;
}

const feedbackGenerationInFlight = new Map<string, Promise<FormativeFeedbackGenerationResult>>();

function resolveFeedbackMetadataKind(testMetadata: FeedbackPromptMetadata): SavedResultFeedbackKind {
    if (testMetadata.kind !== undefined) {
        return testMetadata.kind;
    }

    if (testMetadata.family === 'thcs') {
        return 'thcs';
    }

    if (testMetadata.formatKind === 'ielts-reading' || testMetadata.formatKind === 'ielts-listening') {
        return testMetadata.formatKind;
    }

    if (testMetadata.family === 'ielts') {
        return classifySavedResultFeedbackKind({
            testType: testMetadata.type,
            testSkill: testMetadata.skill,
            ieltsData: testMetadata.passageResults?.length
                ? { passageResults: testMetadata.passageResults as any }
                : undefined,
            questionResults: [],
        } as any);
    }

    return null;
}

async function persistFeedbackGenerationMeta(
    resultId: string,
    testMetadata: FeedbackPromptMetadata,
    outcome: SavedResultFeedbackOutcome,
    options?: {
        error?: string | null;
        triggerSource?: string | null;
    },
): Promise<void> {
    const { ref, update } = await import('firebase/database');
    const { database } = await import('./firebase');

    await update(ref(database, `test_results/${resultId}`), {
        feedbackGenerationMeta: {
            kind: resolveFeedbackMetadataKind(testMetadata),
            lastAttemptAt: Date.now(),
            lastTriggerSource: options?.triggerSource ?? null,
            lastOutcome: outcome,
            lastError: options?.error ?? null,
        },
    });
}

function isStoredFormativeFeedback(value: unknown): value is FormativeFeedback {
    if (!value || typeof value !== 'object') {
        return false;
    }

    const feedback = value as FormativeFeedback;
    return typeof feedback.generatedAt === 'number'
        && typeof feedback.deterministicFeedback === 'string'
        && typeof feedback.totalQuestions === 'number';
}

function buildStoredFeedbackResult(feedback: FormativeFeedback): FormativeFeedbackGenerationResult {
    return {
        saved: true,
        aiApplied: Boolean(feedback.aiFeedback),
        mode: feedback.aiFeedback ? 'ai' : 'deterministic',
        reusedExisting: true,
    };
}

function belongsToResultId(feedback: FormativeFeedback, resultId: string): boolean {
    return !feedback.resultId || feedback.resultId === resultId;
}

function normalizeQuestionMappingKey(key: string): string {
    return key.trim().replace(/^q/i, '');
}

function getExplanationForQuestion(
    explanations: Record<string, string>,
    questionKey: string,
): string | undefined {
    return explanations[questionKey] || explanations[`Q${questionKey}`];
}

type ResultQuestionLike = {
    questionNumber: number;
    isCorrect?: boolean;
    studentAnswer?: unknown;
    correctAnswer?: unknown;
    score?: number;
    maxScore?: number;
    pointsEarned?: number;
    pointsMax?: number;
};

function toQuestionResultLike(question: ResultQuestionLike): QuestionResult {
    return {
        questionNumber: question.questionNumber,
        isCorrect: Boolean(question.isCorrect),
        studentAnswer: question.studentAnswer as any,
        correctAnswer: question.correctAnswer as any,
        pointsEarned: Number(question.pointsEarned ?? question.score ?? 0),
        pointsMax: Number(question.pointsMax ?? question.maxScore ?? 0),
    };
}

export function getRenderableQuestionExplanations(
    explanations: Record<string, string> | null | undefined,
    context?: WeakExplanationContext,
): Record<string, string> {
    if (!explanations || typeof explanations !== 'object') {
        return {};
    }

    const filtered: Record<string, string> = {};
    for (const [key, value] of Object.entries(explanations)) {
        if (typeof value !== 'string') {
            continue;
        }

        const normalizedValue = value.trim();
        if (!normalizedValue || isWeakQuestionExplanation(normalizedValue, context)) {
            continue;
        }

        filtered[normalizeQuestionMappingKey(key)] = normalizedValue;
    }

    return filtered;
}

export function getPreferredQuestionExplanation(
    feedback: FormativeFeedback | null | undefined,
    question: ResultQuestionLike,
): { text: string; source: 'ai' | 'fallback' } | null {
    if (!feedback || question.isCorrect) {
        return null;
    }

    const questionKey = normalizeQuestionMappingKey(String(question.questionNumber));
    const inferredKind = inferStoredFeedbackKind(feedback);
    const normalizedAiExplanations = getRenderableQuestionExplanations(feedback.questionExplanations, inferredKind);
    const aiExplanation = getExplanationForQuestion(normalizedAiExplanations, questionKey);
    const questionResult = toQuestionResultLike(question);

    if (aiExplanation) {
        const mismatch = hasExplanationAnswerStateMismatch(
            { [questionKey]: aiExplanation },
            [questionResult],
        );

        if (!mismatch) {
            return { text: aiExplanation, source: 'ai' };
        }

        const storedFallback = getExplanationForQuestion(feedback.fallbackQuestionExplanations || {}, questionKey);
        if (storedFallback && normalizeExplanationText(storedFallback)) {
            return { text: storedFallback.trim(), source: 'fallback' };
        }

        return {
            text: buildFallbackQuestionExplanation(question.questionNumber, questionResult, undefined, {
                kind: inferredKind,
            }),
            source: 'fallback',
        };
    }

    return null;
}

function hasMeaningfulAIFeedback(feedback: FormativeFeedback | null | undefined): boolean {
    const aiFeedback = feedback?.aiFeedback;
    if (!aiFeedback) {
        return false;
    }

    return [aiFeedback.summary, aiFeedback.strengths, aiFeedback.revision, aiFeedback.critical]
        .some((value) => normalizeExplanationText(value).length > 0);
}

function inferStoredFeedbackKind(feedback: FormativeFeedback | null | undefined): SavedResultFeedbackKind {
    if (!feedback) {
        return null;
    }

    const topicText = Object.values(feedback.questionTopics || {})
        .map((entry) => `${entry.topic} ${entry.category}`)
        .join(' ')
        .toLowerCase();
    const recommendationText = (feedback.studyRecommendations || [])
        .map((entry) => `${entry.skillTag} ${entry.guidance} ${(entry.resources || []).map((resource) => resource.sectionTitle).join(' ')}`)
        .join(' ')
        .toLowerCase();
    const explanationText = Object.values(feedback.questionExplanations || {}).join(' ').toLowerCase();
    const combined = `${topicText} ${recommendationText} ${explanationText}`;

    if (
        combined.includes('ielts')
        || combined.includes('band score')
        || combined.includes('time management')
        || combined.includes('matching headings')
        || combined.includes('true / false / not given')
        || combined.includes('true false not given')
        || combined.includes('yes / no / not given')
        || combined.includes('yes no not given')
        || combined.includes('form completion')
        || combined.includes('note completion')
        || combined.includes('table completion')
        || combined.includes('distractor')
        || combined.includes('spelling')
        || combined.includes('plural')
        || combined.includes('recording')
        || combined.includes('speaker')
        || combined.includes('listening')
        || combined.includes('passage')
        || combined.includes('paragraph')
    ) {
        if (
            combined.includes('listening')
            || combined.includes('recording')
            || combined.includes('speaker')
            || combined.includes('spelling')
            || combined.includes('plural')
            || combined.includes('map')
            || combined.includes('diagram')
            || combined.includes('table completion')
            || combined.includes('note completion')
            || combined.includes('form completion')
        ) {
            return 'ielts-listening';
        }

        return 'ielts-reading';
    }

    return null;
}

export function needsAiFeedbackUpgrade(
    feedback: FormativeFeedback | null | undefined,
    questionResults?: QuestionResultCollection,
    context?: WeakExplanationContext,
): boolean {
    if (!feedback) {
        return false;
    }

    if (!hasMeaningfulAIFeedback(feedback) || feedback.generationMode === 'deterministic') {
        return true;
    }

    const hasWrongAnswers = feedback.totalCorrect < feedback.totalQuestions;
    const explanationValues = Object.values(feedback.questionExplanations || {});
    if (hasWrongAnswers && explanationValues.length === 0) {
        return true;
    }

    if (hasExplanationAnswerStateMismatch(feedback.questionExplanations, questionResults)) {
        return true;
    }

    if (hasFallbackAnswerStateMismatch(feedback)) {
        return true;
    }

    const inferredKind = resolveWeakExplanationContextKind(context) ?? inferStoredFeedbackKind(feedback);

    return hasWrongAnswers && explanationValues.some((value) => isWeakQuestionExplanation(value, inferredKind));
}

function isIeltsPromptMetadata(testMetadata: FeedbackPromptMetadata): boolean {
    if (testMetadata.kind === 'ielts-reading' || testMetadata.kind === 'ielts-listening') {
        return true;
    }

    if (testMetadata.formatKind === 'ielts-reading' || testMetadata.formatKind === 'ielts-listening') {
        return true;
    }

    if (testMetadata.family === 'ielts') {
        return true;
    }

    const type = String(testMetadata.type || '').toLowerCase();
    return type.includes('ielts');
}

const MAX_PROMPT_QUESTIONS = 25;
const MAX_PROMPT_SECTIONS = 100;
const MAX_PROMPT_SEGMENTS = 100;
const MAX_PROMPT_TYPES = 200;
const MAX_TITLE_LENGTH = 500;
const MAX_PERFORMANCE_NAME_LENGTH = 300;
const MAX_SECTION_NAME_LENGTH = 500;
const MAX_SECTION_CONTEXT_LENGTH = 12000;
const MAX_TOTAL_CONTEXT_BUDGET = 36000;
const MAX_QUESTION_TYPE_LENGTH = 150;
const MAX_QUESTION_TEXT_LENGTH = 1200;
const MAX_OPTIONS_COUNT = 50;
const MAX_OPTION_LENGTH = 300;
const MAX_TOTAL_OPTIONS_TEXT_PER_QUESTION = 2000;
const MAX_ANSWER_LENGTH = 500;
const MAX_ORIGINAL_LENGTH = 1000;
const MAX_EXPLANATION_LENGTH = 600;
const TARGET_PROMPT_JSON_BYTES = 140_000;
const STRICT_EXPLANATION_COMPLETENESS_LIMIT = 10;

function truncatePromptText(value: unknown, maxLength: number): string {
    const text = String(value ?? '').trim();
    if (text.length <= maxLength) {
        return text;
    }
    if (maxLength <= 3) {
        return text.slice(0, maxLength);
    }
    return `${text.slice(0, maxLength - 3).trimEnd()}...`;
}

function clampNumber(value: unknown, min: number, max: number): number {
    const num = Number(value);
    if (!Number.isFinite(num)) {
        return min;
    }
    return Math.min(max, Math.max(min, num));
}

function clampInt(value: unknown, min: number, max: number): number {
    return Math.round(clampNumber(value, min, max));
}

function utf8ByteLength(text: string): number {
    return new TextEncoder().encode(text).byteLength;
}

function estimateFormativeRequestBytes(input: FormativeInput): number {
    return utf8ByteLength(JSON.stringify({ taskId: 'feedback.formative', input }));
}

function shrinkInputToByteBudget(input: FormativeInput): FormativeInput {
    if (estimateFormativeRequestBytes(input) <= TARGET_PROMPT_JSON_BYTES) {
        return input;
    }

    const contextCaps = [1200, 400, 0];
    for (const cap of contextCaps) {
        for (const section of input.sections) {
            section.context = cap === 0 ? '' : truncatePromptText(section.context, cap);
        }
        if (estimateFormativeRequestBytes(input) <= TARGET_PROMPT_JSON_BYTES) {
            return input;
        }
    }

    for (const section of input.sections) {
        section.name = truncatePromptText(section.name, 200);
        for (const q of section.questions) {
            q.text = truncatePromptText(q.text, 300);
            q.options = q.options.slice(0, 8).map((opt) => truncatePromptText(opt, 80));
            q.answer = q.answer === null ? null : truncatePromptText(q.answer, 150);
            q.expected = truncatePromptText(q.expected, 150);
            q.original = truncatePromptText(q.original, 200);
            q.explanation = truncatePromptText(q.explanation, 150);
        }
    }

    return input;
}

export function buildFeedbackInput(
    result: THCSGradingResult, sections: THCSSection[], meta: FeedbackPromptMetadata,
): FormativeInput {
    const listening = meta.formatKind === 'ielts-listening' || meta.kind === 'ielts-listening' || meta.segmentLabel === 'Part';
    const merged = mergeIntentBreakdowns(result.sectionResults || []);
    const types = meta.questionTypeBreakdown?.length ? meta.questionTypeBreakdown :
        Object.entries(merged).map(([questionType, { correct, total }]) => ({
            questionType, correct, total, percentage: total ? 100 * correct / total : 0,
        }));
    const segments = meta.segmentBreakdown?.length ? meta.segmentBreakdown : meta.passageResults || [];

    const allMappedSections = (sections || []).map((section) => {
        const rawQuestions = Array.isArray((section as any)?.questions) ? (section as any).questions : [];
        return {
            name: truncatePromptText(section?.name || (section as any)?.sectionName || '', MAX_SECTION_NAME_LENGTH),
            context: String(section?.passage?.content || (section as any)?.passageContent || '').trim(),
            questions: rawQuestions.map((q: any) => {
                const answer = result.questionResults?.[q.questionNumber];
                const rawOptions = Array.isArray(q.options) ? q.options.slice(0, MAX_OPTIONS_COUNT) : [];
                const perOptionCap = Math.min(
                    MAX_OPTION_LENGTH,
                    Math.max(80, Math.floor(MAX_TOTAL_OPTIONS_TEXT_PER_QUESTION / Math.max(1, rawOptions.length))),
                );
                return {
                    number: clampInt(q.questionNumber, 0, 10000),
                    type: truncatePromptText(q.intent || q.type || 'question', MAX_QUESTION_TYPE_LENGTH) || 'question',
                    text: truncatePromptText(q.questionText || '', MAX_QUESTION_TEXT_LENGTH),
                    correct: answer?.isCorrect ?? false,
                    options: rawOptions.map((opt: unknown) => truncatePromptText(opt, perOptionCap)),
                    answer: isBlankAnswerValue(answer?.studentAnswer)
                        ? null
                        : truncatePromptText(formatLabeledAnswer(answer.studentAnswer, rawOptions), MAX_ANSWER_LENGTH),
                    expected: truncatePromptText(
                        formatLabeledAnswer(q.correctAnswer || answer?.correctAnswer || '', rawOptions),
                        MAX_ANSWER_LENGTH,
                    ),
                    original: truncatePromptText(q.originalSentence || '', MAX_ORIGINAL_LENGTH),
                    explanation: truncatePromptText(q.explanation?.text || '', MAX_EXPLANATION_LENGTH),
                };
            }),
        };
    });

    const totalMappedQuestions = allMappedSections.reduce((sum, section) => sum + section.questions.length, 0);
    let selectedSections = allMappedSections;

    if (totalMappedQuestions > MAX_PROMPT_QUESTIONS) {
        const wrongQueues = allMappedSections.map((section) =>
            section.questions
                .map((q, qIdx) => (!q.correct ? qIdx : -1))
                .filter((qIdx) => qIdx >= 0),
        );
        const correctQueues = allMappedSections.map((section) =>
            section.questions
                .map((q, qIdx) => (q.correct ? qIdx : -1))
                .filter((qIdx) => qIdx >= 0),
        );
        const selectedIndicesBySection = allMappedSections.map(() => new Set<number>());
        let selectedCount = 0;

        // Round-robin wrong questions across sections first so all sections are represented.
        let madeProgress = true;
        while (selectedCount < MAX_PROMPT_QUESTIONS && madeProgress) {
            madeProgress = false;
            for (let sIdx = 0; sIdx < allMappedSections.length && selectedCount < MAX_PROMPT_QUESTIONS; sIdx += 1) {
                const nextQIdx = wrongQueues[sIdx].shift();
                if (nextQIdx !== undefined) {
                    selectedIndicesBySection[sIdx].add(nextQIdx);
                    selectedCount += 1;
                    madeProgress = true;
                }
            }
        }

        // Fill remaining prompt slots round-robin with correct questions across sections.
        madeProgress = true;
        while (selectedCount < MAX_PROMPT_QUESTIONS && madeProgress) {
            madeProgress = false;
            for (let sIdx = 0; sIdx < allMappedSections.length && selectedCount < MAX_PROMPT_QUESTIONS; sIdx += 1) {
                const nextQIdx = correctQueues[sIdx].shift();
                if (nextQIdx !== undefined) {
                    selectedIndicesBySection[sIdx].add(nextQIdx);
                    selectedCount += 1;
                    madeProgress = true;
                }
            }
        }

        selectedSections = allMappedSections
            .map((section, sIdx) => ({
                ...section,
                questions: section.questions.filter((_, qIdx) => selectedIndicesBySection[sIdx].has(qIdx)),
            }))
            .filter((section) => section.questions.length > 0);
    }

    selectedSections = selectedSections.slice(0, MAX_PROMPT_SECTIONS);
    const contextCapPerSection = Math.min(
        MAX_SECTION_CONTEXT_LENGTH,
        Math.max(1500, Math.floor(MAX_TOTAL_CONTEXT_BUDGET / Math.max(1, selectedSections.length))),
    );
    const boundedSections = selectedSections.map((section) => ({
        name: section.name,
        context: truncatePromptText(section.context, contextCapPerSection),
        questions: section.questions,
    }));

    const derivedTotalQuestions = Math.max(
        totalMappedQuestions,
        Object.keys(result.questionResults || {}).length,
    );
    const totalQuestions = meta.totalQuestions !== undefined
        ? clampInt(meta.totalQuestions, 0, 10000)
        : (derivedTotalQuestions > 0 ? clampInt(derivedTotalQuestions, 0, 10000) : undefined);

    const input: FormativeInput = {
        title: truncatePromptText(meta.title, MAX_TITLE_LENGTH),
        gradeLevel: clampNumber(meta.gradeLevel ?? 0, 0, 20),
        formatKind: isIeltsPromptMetadata(meta) ? (listening ? 'ielts-listening' : 'ielts-reading') : 'thcs',
        totalPoints: Math.max(0, Number(result.totalPoints) || 0),
        maxPoints: Math.max(0, Number(result.maxPoints) || 0),
        scaledScore: Math.max(0, Number(result.scaledScore) || 0),
        bandScore: meta.bandScore !== undefined ? clampNumber(meta.bandScore, 0, 9) : undefined,
        timeSpent: meta.timeSpent !== undefined ? Math.max(0, Number(meta.timeSpent) || 0) : undefined,
        totalQuestions,
        segments: segments.slice(0, MAX_PROMPT_SEGMENTS).map((segment, i) => ({
            name: truncatePromptText(
                (segment as any).segmentName || (segment as any).passageName || `${listening ? 'Part' : 'Passage'} ${i + 1}`,
                MAX_PERFORMANCE_NAME_LENGTH,
            ),
            correct: clampInt(segment.correct, 0, 10000),
            total: clampInt(segment.total, 0, 10000),
            percentage: clampNumber(segment.percentage, 0, 100),
        })),
        types: types.slice(0, MAX_PROMPT_TYPES).map(({ questionType, correct, total, percentage }) => ({
            name: truncatePromptText(questionType, MAX_PERFORMANCE_NAME_LENGTH),
            correct: clampInt(correct, 0, 10000),
            total: clampInt(total, 0, 10000),
            percentage: clampNumber(percentage, 0, 100),
        })),
        sections: boundedSections,
    };

    return shrinkInputToByteBudget(input);
}

export function validateAIFeedbackResponse(
    raw: unknown,
    requiredExplanationKeys: string[] = [],
    context?: WeakExplanationContext,
): AIFeedbackResponse | null {
    if (!raw || typeof raw !== 'object') return null;

    const obj = raw as Record<string, unknown>;

    // Validate questionTopics
    if (!obj.questionTopics || typeof obj.questionTopics !== 'object' || Array.isArray(obj.questionTopics)
        || !obj.questionExplanations || typeof obj.questionExplanations !== 'object' || Array.isArray(obj.questionExplanations)
        || !Array.isArray(obj.studyRecommendations)) return null;
    const topics: Record<string, { topic: string; category: string }> = {};
    for (const [key, val] of Object.entries(obj.questionTopics as Record<string, unknown>)) {
        const normalizedKey = normalizeQuestionMappingKey(key);
        if (!normalizedKey) continue;
        if (val && typeof val === 'object') {
            const v = val as Record<string, unknown>;
            if (typeof v.topic === 'string' && typeof v.category === 'string') {
                topics[normalizedKey] = { topic: v.topic, category: v.category };
            }
        }
    }

    // Validate questionExplanations
    const rawExplanations: Record<string, string> = {};
    for (const [key, val] of Object.entries(obj.questionExplanations as Record<string, unknown>)) {
        const normalizedKey = normalizeQuestionMappingKey(key);
        if (!normalizedKey) continue;
        if (typeof val === 'string' && val.trim().length > 0) {
            rawExplanations[normalizedKey] = val.trim();
        }
    }

    const normalizedRequiredKeys = Array.from(
        new Set(
            requiredExplanationKeys
                .map((key) => normalizeQuestionMappingKey(key))
                .filter(Boolean),
        ),
    );

    let explanations: Record<string, string>;
    if (normalizedRequiredKeys.length === 0) {
        // When called with default requiredExplanationKeys = [], preserve all non-empty explanations.
        explanations = rawExplanations;
    } else {
        // Filter out extra explanations for correct questions and drop individually weak entries
        // instead of failing the whole batch.
        const requiredKeySet = new Set(normalizedRequiredKeys);
        explanations = {};
        for (const [key, explanation] of Object.entries(rawExplanations)) {
            if (!requiredKeySet.has(key)) {
                continue;
            }
            if (isWeakQuestionExplanation(explanation, context)) {
                continue;
            }
            explanations[key] = explanation;
        }

        const survivingCount = Object.keys(explanations).length;
        if (normalizedRequiredKeys.length <= STRICT_EXPLANATION_COMPLETENESS_LIMIT) {
            if (survivingCount < normalizedRequiredKeys.length) {
                return null;
            }
        } else if (survivingCount < 1) {
            return null;
        }
    }

    const studyRecommendations: StudyRecommendation[] = [];
    if (Array.isArray(obj.studyRecommendations)) {
        for (const entry of obj.studyRecommendations) {
            if (!entry || typeof entry !== 'object') {
                continue;
            }

            const recommendation = entry as Record<string, unknown>;
            const skillTag = typeof recommendation.skillTag === 'string' ? recommendation.skillTag.trim() : '';
            const guidance = typeof recommendation.guidance === 'string' ? recommendation.guidance.trim() : '';
            const questionNumbers = Array.isArray(recommendation.questionNumbers)
                ? recommendation.questionNumbers
                    .map((value) => Number(value))
                    .filter((value) => Number.isInteger(value) && value > 0)
                : [];

            const resources = Array.isArray(recommendation.resources)
                ? recommendation.resources
                    .map((resource) => {
                        if (!resource || typeof resource !== 'object') {
                            return null;
                        }

                        const rawResource = resource as Record<string, unknown>;
                        const bookTitle = typeof rawResource.bookTitle === 'string' ? rawResource.bookTitle.trim() : '';
                        const author = typeof rawResource.author === 'string' ? rawResource.author.trim() : '';
                        const sectionTitle = typeof rawResource.sectionTitle === 'string' ? rawResource.sectionTitle.trim() : '';
                        const reason = typeof rawResource.reason === 'string' ? rawResource.reason.trim() : '';

                        if (!bookTitle || !author || !sectionTitle || !reason) {
                            return null;
                        }

                        const approvedBook = findApprovedStudyBook(bookTitle, author);
                        if (!approvedBook) {
                            return null;
                        }

                        return {
                            bookTitle: approvedBook.title,
                            author: approvedBook.author,
                            sectionTitle,
                            reason,
                        };
                    })
                    .filter((resource): resource is StudyRecommendation['resources'][number] => Boolean(resource))
                : [];

            if (!skillTag || !guidance || resources.length === 0) {
                continue;
            }

            studyRecommendations.push({
                skillTag,
                guidance,
                questionNumbers: Array.from(new Set(questionNumbers)).sort((a, b) => a - b),
                resources,
            });
        }
    }

    // Validate feedback narrative
    if (!obj.feedback || typeof obj.feedback !== 'object') return null;
    const fb = obj.feedback as Record<string, unknown>;
    if (['summary', 'strengths', 'revision', 'critical'].some(field =>
        typeof fb[field] !== 'string' || fb[field].length > 8000)) return null;
    const feedback = {
        summary: typeof fb.summary === 'string' ? fb.summary.trim() : '',
        strengths: typeof fb.strengths === 'string' ? fb.strengths.trim() : '',
        revision: typeof fb.revision === 'string' ? fb.revision.trim() : '',
        critical: typeof fb.critical === 'string' ? fb.critical.trim() : '',
    };

    // Must have at least a summary
    if (!feedback.summary) return null;

    return {
        questionTopics: topics,
        questionExplanations: explanations,
        feedback,
        studyRecommendations: studyRecommendations.slice(0, 3),
    };
}

// ═══════════════════════════════════════════════════════════════
// AI Provider Calls
// ═══════════════════════════════════════════════════════════════

function isExplanationAnswerStateValid(
    explanation: string,
    isUnanswered: boolean,
): boolean {
    const mentionsUnanswered = explanationMentionsUnansweredState(explanation);
    const mentionsChosen = explanationMentionsChosenState(explanation);
    return isUnanswered
        ? mentionsUnanswered && !mentionsChosen
        : !mentionsUnanswered;
}

async function generateAIFeedbackViaGateway(
    gradingResult: THCSGradingResult,
    sections: THCSSection[],
    testMetadata: FeedbackPromptMetadata,
): Promise<{ data: AIFeedbackResponse; model: string } | null> {
    const input = buildFeedbackInput(
        gradingResult, sections, testMetadata
    );
    const questions = input.sections.flatMap(section => section.questions);
    const wrongQuestions = questions.filter(q => !q.correct);
    const requiredExplanationKeys = wrongQuestions.map(q => String(q.number));
    const questionByKey = new Map(questions.map(q => [String(q.number), q]));

    const result = await runFormativeFeedback(
        input,
        (value) => {
            const validated = validateAIFeedbackResponse(value, requiredExplanationKeys, testMetadata);
            if (!validated) {
                return { ok: false, message: 'Formative feedback response failed validation' };
            }

            // Validate questionTopics against the prompted bounded questions.
            const coveredTopicCount = questions.filter(
                q => Boolean(validated.questionTopics[String(q.number)]?.topic.trim()),
            ).length;
            const requiredTopicCount = questions.length <= STRICT_EXPLANATION_COMPLETENESS_LIMIT
                ? questions.length
                : Math.ceil(questions.length * 0.8);
            if (coveredTopicCount < requiredTopicCount) {
                return { ok: false, message: 'Formative feedback response missing required question topics' };
            }

            // Drop explanations for correct questions (including perfect scores) and drop
            // individually answer-state-mismatched explanations instead of discarding valid batches.
            const sanitizedExplanations: Record<string, string> = {};
            if (requiredExplanationKeys.length > 0) {
                for (const [key, explanation] of Object.entries(validated.questionExplanations)) {
                    const q = questionByKey.get(key);
                    if (!q || q.correct) {
                        continue;
                    }
                    if (!isExplanationAnswerStateValid(explanation, q.answer === null)) {
                        continue;
                    }
                    sanitizedExplanations[key] = explanation;
                }

                const survivingCount = Object.keys(sanitizedExplanations).length;
                if (requiredExplanationKeys.length <= STRICT_EXPLANATION_COMPLETENESS_LIMIT) {
                    if (survivingCount < requiredExplanationKeys.length) {
                        return { ok: false, message: 'Formative feedback response failed explanation completeness check' };
                    }
                } else if (survivingCount < 1) {
                    return { ok: false, message: 'Formative feedback response had no valid wrong-answer explanations' };
                }
            }

            return {
                ok: true,
                value: {
                    ...validated,
                    questionExplanations: sanitizedExplanations,
                },
            };
        },
    );

    if (result.ok && !hasExplanationAnswerStateMismatch(result.data.questionExplanations, gradingResult.questionResults)) {
        return { data: result.data, model: result.meta.model };
    }

    console.warn(`[FormativeFeedback] Gateway feedback unavailable: ${result.ok ? 'answer-state mismatch' : result.error}`);
    return null;
}

// ═══════════════════════════════════════════════════════════════
// Public API
// ═══════════════════════════════════════════════════════════════

/**
 * Generate deterministic-only formative feedback.
 * This is the baseline feedback that always works without AI.
 *
 * @param gradingResult - The THCS grading result from auto-marking
 * @param sections - The original test sections (for question number lookup)
 * @returns Complete FormativeFeedback with deterministic analysis
 */
export function generateDeterministicFeedback(
    gradingResult: THCSGradingResult,
    sections: THCSSection[],
): FormativeFeedback {
    // Handle edge case: no section results or no data
    if (!gradingResult.sectionResults || gradingResult.sectionResults.length === 0) {
        const totalCorrect = Object.values(gradingResult.questionResults || {})
            .filter(qr => qr.isCorrect).length;
        const totalQuestions = Object.keys(gradingResult.questionResults || {}).length;

        return {
            analysis: { strengths: [], revision: [], critical: [] },
            deterministicFeedback: `You achieved ${totalCorrect}/${totalQuestions} correct answers (${gradingResult.scaledScore.toFixed(1)}/10).\n\nNo detailed skill breakdown available for this test.`,
            generatedAt: Date.now(),
            totalCorrect,
            totalQuestions,
            scaledScore: gradingResult.scaledScore,
        };
    }

    // Step 1: Merge all section intent breakdowns
    const mergedBreakdown = mergeIntentBreakdowns(gradingResult.sectionResults);

    const hasFullQuestionData = sections.some(section => Array.isArray((section as any).questions) && (section as any).questions.length > 0);

    if (!hasFullQuestionData) {
        const totalCorrect = Object.values(gradingResult.questionResults || {})
            .filter(qr => qr.isCorrect).length;
        const totalQuestions = Object.keys(gradingResult.questionResults || {}).length;
        const analysis = bucketByPerformance(
            Object.entries(mergedBreakdown).map(([intent, counts]) => {
                const percentage = counts.total > 0 ? Math.round((counts.correct / counts.total) * 100) : 0;
                const skillInfo = INTENT_SKILL_MAP[intent] || { name: intent, category: 'Other' };
                return {
                    intent: intent as THCSQuestionType,
                    skillName: skillInfo.name,
                    correct: counts.correct,
                    total: counts.total,
                    percentage,
                    questionNumbers: [],
                    wrongQuestionNumbers: [],
                };
            }).sort((a, b) => b.percentage - a.percentage)
        );

        return {
            analysis,
            deterministicFeedback: buildDeterministicText(
                analysis,
                totalCorrect,
                totalQuestions,
                gradingResult.scaledScore
            ),
            generatedAt: Date.now(),
            totalCorrect,
            totalQuestions,
            scaledScore: gradingResult.scaledScore,
        };
    }

    // Step 2: Build skill analysis entries with question numbers
    const allEntries = buildSkillAnalysisList(
        mergedBreakdown,
        sections,
        gradingResult.questionResults
    );

    // Step 3: Bucket into performance tiers
    const analysis = bucketByPerformance(allEntries);

    // Step 4: Calculate summary stats
    const totalCorrect = Object.values(gradingResult.questionResults)
        .filter(qr => qr.isCorrect).length;
    const totalQuestions = Object.keys(gradingResult.questionResults).length;

    // Step 5: Generate deterministic text
    const deterministicText = buildDeterministicText(
        analysis,
        totalCorrect,
        totalQuestions,
        gradingResult.scaledScore
    );

    return {
        analysis,
        deterministicFeedback: deterministicText,
        generatedAt: Date.now(),
        totalCorrect,
        totalQuestions,
        scaledScore: gradingResult.scaledScore,
    };
}

/**
 * Generate full formative feedback with AI enhancement.
 * Pipeline: deterministic → AI gateway → merge → save to RTDB.
 *
 * This is fire-and-forget: errors are caught and logged, never thrown.
 * The student always gets their test result regardless of feedback status.
 *
 * @param gradingResult - The THCS grading result from auto-marking
 * @param sections - The original test sections
 * @param testMetadata - Test title and grade level for AI prompt context
 * @param resultId - The result ID to write feedback back to RTDB
 */
const FORMATIVE_FEEDBACK_RESTORE_FALLBACK: FormativeFeedbackGenerationResult = {
    saved: false,
    aiApplied: false,
    mode: 'failed',
    error: 'Formative feedback is unavailable during restore.',
};

async function runFormativeFeedbackPersistence(
    gradingResult: THCSGradingResult,
    sections: THCSSection[],
    testMetadata: FeedbackPromptMetadata,
    resultId: string,
    options?: GenerateFormativeFeedbackOptions,
): Promise<FormativeFeedbackGenerationResult> {
    let storedFeedback: FormativeFeedback | null = null;
    let forceAiUpgrade = false;
    try {
        const { ref, update, get } = await import('firebase/database');
        const { database } = await import('./firebase');
        const storedFeedbackRef = ref(database, `test_results/${resultId}/formativeFeedback`);
        const storedFeedbackSnapshot = await get(storedFeedbackRef);

        if (storedFeedbackSnapshot.exists()) {
            const rawStoredFeedback = storedFeedbackSnapshot.val();
            if (isStoredFormativeFeedback(rawStoredFeedback)) {
                if (belongsToResultId(rawStoredFeedback, resultId)) {
                    console.log(`↩️ [FormativeFeedback] Reusing stored feedback for result ${resultId}.`);
                    storedFeedback = rawStoredFeedback;
                    const hasAnswerStateMismatch = hasExplanationAnswerStateMismatch(
                        storedFeedback.questionExplanations,
                        gradingResult.questionResults,
                    );
                    forceAiUpgrade = needsAiFeedbackUpgrade(
                        storedFeedback,
                        gradingResult.questionResults,
                        testMetadata,
                    ) && Boolean(options?.forceAiUpgrade || hasAnswerStateMismatch);
                    if (!forceAiUpgrade) {
                        console.log(`[FormativeFeedback] Reusing stored feedback for result ${resultId}.`);
                        await persistFeedbackGenerationMeta(resultId, testMetadata, 'reused', {
                            triggerSource: options?.triggerSource ?? null,
                        });
                        return buildStoredFeedbackResult(storedFeedback);
                    }
                    console.log(`[FormativeFeedback] Attempting AI upgrade for stored feedback on result ${resultId}.`);
                } else {
                    console.warn(`⚠️ [FormativeFeedback] Ignoring mismatched stored feedback for result ${resultId}.`);
                }
            }
        }

        console.log(`🧠 [FormativeFeedback] Generating feedback for result ${resultId}...`);

        const snapshot = await generateFormativeFeedbackSnapshot(
            gradingResult,
            sections,
            testMetadata,
            resultId,
        );

        if (!snapshot.aiApplied && storedFeedback && forceAiUpgrade) {
            console.log(`[FormativeFeedback] AI upgrade unavailable for result ${resultId}; keeping stored feedback.`);
            const errorMessage = 'AI upgrade did not complete. The existing feedback is still being shown.';
            await persistFeedbackGenerationMeta(resultId, testMetadata, 'reused', {
                error: errorMessage,
                triggerSource: options?.triggerSource ?? null,
            });
            return {
                ...buildStoredFeedbackResult(storedFeedback),
                error: errorMessage,
                upgradeAttempted: true,
                upgradeApplied: false,
            };
        }

        const outcome: SavedResultFeedbackOutcome = snapshot.aiApplied ? 'saved-ai' : 'saved-deterministic';
        await update(ref(database, `test_results/${resultId}`), {
            formativeFeedback: snapshot.feedback,
            feedbackGenerationMeta: {
                kind: resolveFeedbackMetadataKind(testMetadata),
                lastAttemptAt: Date.now(),
                lastTriggerSource: options?.triggerSource ?? null,
                lastOutcome: outcome,
                lastError: null,
            },
        });

        const mode = snapshot.aiApplied
            ? `AI (${snapshot.feedback.aiModel || 'unknown'})`
            : 'deterministic-only';
        console.log(`✅ [FormativeFeedback] Saved feedback for result ${resultId} (${mode})`);
        return {
            saved: true,
            aiApplied: snapshot.aiApplied,
            mode: snapshot.mode,
            upgradeAttempted: forceAiUpgrade,
            upgradeApplied: forceAiUpgrade ? snapshot.aiApplied : undefined,
        };
    } catch (error) {
        // Non-blocking: log and swallow — test result is already saved
        console.error(`❌ [FormativeFeedback] Failed for result ${resultId}:`, error);
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        await persistFeedbackGenerationMeta(resultId, testMetadata, 'failed', {
            error: errorMessage,
            triggerSource: options?.triggerSource ?? null,
        }).catch((persistError) => {
            console.warn(
                `[FormativeFeedback] Failed to persist generation meta for ${resultId}:`,
                persistError,
            );
        });
        return {
            saved: false,
            aiApplied: false,
            mode: 'failed',
            error: errorMessage,
        };
    }
}

export async function generateFormativeFeedback(
    gradingResult: THCSGradingResult,
    sections: THCSSection[],
    testMetadata: FeedbackPromptMetadata,
    resultId: string,
    options?: GenerateFormativeFeedbackOptions,
): Promise<FormativeFeedbackGenerationResult> {
    const inFlightTask = feedbackGenerationInFlight.get(resultId);
    if (inFlightTask) {
        return inFlightTask;
    }

    const task = (async (): Promise<FormativeFeedbackGenerationResult> => {
        const { withRestoreGuard } = await import('./restoreGuard');
        const guarded = withRestoreGuard<FormativeFeedbackGenerationResult>(
            'FormativeFeedback',
            FORMATIVE_FEEDBACK_RESTORE_FALLBACK,
        )(runFormativeFeedbackPersistence);
        return guarded(gradingResult, sections, testMetadata, resultId, options);
    })().finally(() => {
        feedbackGenerationInFlight.delete(resultId);
    });

    feedbackGenerationInFlight.set(resultId, task);
    return task;
}
