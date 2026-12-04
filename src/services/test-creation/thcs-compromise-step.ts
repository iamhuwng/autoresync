/**
 * THCS Compromise Step — Unsupported Question Type Conversion
 *
 * Self-contained module for converting genuinely unsupported, UNTAGGED sections
 * (e.g., matching, true-false, translation, picture-description) into supported THCS types,
 * or skipping truly unrepresentable types (listening, speaking, essay, composition) with a teacher warning.
 *
 * Every AI conversion candidate is parsed and structurally validated before acceptance
 * (rejecting arbitrary prose, lost questions, or malformed MCQ options).
 */

import { parseThcsStructure, isAnswerKeyHeader } from './thcs-block-parser';
import type { ParsedSection } from './thcs-block-parser';
import { classifyQuestionTypes, reclassifyByContent } from './thcs-type-classifier';
import {
    MCQ_TYPES,
    hasContiguousOptionLabels,
    extractContentTokens,
    orderedTokenPreservationRatio,
    hasPreservedPolarity,
} from './thcs-structural-audit';
import type { UnsupportedTypeEntry, UnsupportedType } from './thcs-structural-audit';
import type { THCSQuestionType } from '../../types/thcs-test.types';
import { executeFirstValidCandidate, COMPROMISE_CHAIN } from './thcs-retry-manager';
import type { RetrySession, RetryStep } from './thcs-retry-manager';

// ── Types ─────────────────────────────────────────────────────

export type CompromiseRoute =
    | 'matching'
    | 'true-false'
    | 'translation'
    | 'matching-headings'
    | 'gap-fill-open'
    | 'word-ordering'
    | 'picture-description-mcq'
    | 'picture-description-open'
    | 'matching-alt'
    | 'true-false-alt'
    | 'gap-fill-alt'
    | 'translation-alt'
    | 'word-ordering-alt';

interface CompromiseTemplate {
    sourceType: CompromiseRoute;
    targetType: string;
    instruction: string;
    example: string;
    constraint: string;
    preserveFields: string[];
}

export interface CompromisedSection {
    sectionIndex: number;
    originalType: string;
    convertedType: string;
    convertedText: string;
    /** Isolated parsed section ready for in-place replacement (never splices into sibling sections). */
    convertedSection?: ParsedSection;
    extractedQuestions?: { number: number; text: string }[];
    reasoning: {
        originalType: string;
        convertedType: string;
        preserved: string;
        lost: string;
        confidence: string;
        teacherNotes: string;
    };
}

export interface SkippedSection {
    sectionIndex: number;
    type: string;
    reason: string;
}

export interface CompromiseResult {
    compromisedSections: CompromisedSection[];
    skippedSections: SkippedSection[];
}

export type CompromiseAICallFn = (system: string, prompt: string, step: RetryStep) => Promise<string | null>;

// ── Templates & Routes ────────────────────────────────────────

const COMPROMISE_TEMPLATES: Record<CompromiseRoute, CompromiseTemplate> = {
    'matching': {
        sourceType: 'matching', targetType: 'mcq-vocabulary',
        instruction: 'Convert matching pairs into MCQ format. Each item in column A becomes a question; column B items become options.',
        example: 'Question 1. The word "Happy" is closest in meaning to:\nA. Sad\nB. Large\nC. Small\nD. Angry',
        constraint: 'Generate plausible distractors if fewer than 4 options.',
        preserveFields: ['questionNumber', 'originalPairs'],
    },
    'true-false': {
        sourceType: 'true-false', targetType: 'reading-comprehension',
        instruction: 'Convert True/False/Not Given into MCQ. Each statement becomes a question with A. True, B. False, and (only if Not Given applies) C. Not Given.',
        example: 'Question 1. Minh lives in Hue.\nA. True\nB. False\nC. Not Given',
        constraint: 'Preserve the original statement verbatim. Do not invent duplicate options.',
        preserveFields: ['passage', 'statements'],
    },
    'translation': {
        sourceType: 'translation', targetType: 'sentence-rewrite',
        instruction: 'Convert translation exercises into sentence rewrite format.',
        example: 'Question 1. Tôi thích đọc sách.\n=> I like ...',
        constraint: 'Keep original Vietnamese sentence. Use => separator.',
        preserveFields: ['originalSentence', 'questionNumber'],
    },
    'matching-headings': {
        sourceType: 'matching-headings', targetType: 'reading-comprehension',
        instruction: 'Convert heading-matching into MCQ. Each paragraph becomes a "What is the main idea?" question with heading options.',
        example: 'Question 1. What is the main idea of paragraph 1?\nA. Heading 1\nB. Heading 2\nC. Heading 3\nD. Heading 4',
        constraint: 'Keep passage text intact. Use headings as MCQ options.',
        preserveFields: ['passage', 'headings'],
    },
    'gap-fill-open': {
        sourceType: 'gap-fill-open', targetType: 'verb-form',
        instruction: 'Convert open gap-fill into verb-form or word-form. Use the answer key to infer bracket content.',
        example: 'Question 1. He ______ (go) to school.',
        constraint: 'Preserve original sentence and question numbers.',
        preserveFields: ['questionText', 'answerKey'],
    },
    'word-ordering': {
        sourceType: 'word-ordering', targetType: 'sentence-arrangement',
        instruction: 'Convert word ordering into sentence arrangement format.',
        example: 'Question 1. school / to / I / go',
        constraint: 'Keep the word list separator consistent.',
        preserveFields: ['words', 'questionNumber'],
    },
    'picture-description-mcq': {
        sourceType: 'picture-description-mcq', targetType: 'mcq-sign-notice',
        instruction: 'Convert picture-based MCQ to sign/notice interpretation. Add [Figure: description] tag.',
        example: 'Question 1. [Figure: A road sign showing speed limit 60]\nA. You must drive at 60 km/h\nB. You must not exceed 60 km/h',
        constraint: 'Describe the picture content in [Figure:] tag. Keep MCQ options unchanged.',
        preserveFields: ['options', 'questionNumber'],
    },
    'picture-description-open': {
        sourceType: 'picture-description-open', targetType: 'skip',
        instruction: 'Skip open-ended picture description.',
        example: '',
        constraint: 'Always skip.',
        preserveFields: [],
    },
    'matching-alt': {
        sourceType: 'matching-alt', targetType: 'verb-form',
        instruction: 'Convert matching exercise into fill-in-the-blank questions.',
        example: 'Question 1. A ______ is a place to borrow books. (library)',
        constraint: 'Preserve ALL original content items.',
        preserveFields: ['questionNumber', 'correctAnswer'],
    },
    'true-false-alt': {
        sourceType: 'true-false-alt', targetType: 'closest-meaning',
        instruction: 'Convert each True/False statement into a 4-option MCQ paraphrase question.',
        example: 'Question 1. Which sentence has the closest meaning?\nA. ...\nB. ...\nC. ...\nD. ...',
        constraint: 'The correct option must reflect the TRUE version of the statement.',
        preserveFields: ['questionNumber'],
    },
    'gap-fill-alt': {
        sourceType: 'gap-fill-alt', targetType: 'mcq-grammar',
        instruction: 'Convert open-ended gap-fill into 4-option MCQ format.',
        example: 'Question 1. She ______ to school every day.\nA. go\nB. goes\nC. going\nD. gone',
        constraint: 'Include the expected answer among the 4 options.',
        preserveFields: ['questionNumber', 'correctAnswer', 'questionText'],
    },
    'translation-alt': {
        sourceType: 'translation-alt', targetType: 'sentence-rewrite',
        instruction: 'Convert translation exercise into sentence-rewrite format.',
        example: 'Question 1. She goes to school every day.\n=> ...',
        constraint: 'Preserve original sentence.',
        preserveFields: ['questionNumber'],
    },
    'word-ordering-alt': {
        sourceType: 'word-ordering-alt', targetType: 'sentence-arrangement',
        instruction: 'Re-tag word-ordering exercise as [TYPE: sentence-arrangement].',
        example: '',
        constraint: 'Preserve all original content verbatim.',
        preserveFields: ['questionNumber', 'options', 'correctAnswer', 'questionText'],
    },
};

const SKIP_REASONS: Record<string, string> = {
    'listening': 'Listening comprehension requires audio files — cannot be digitized. Section skipped.',
    'speaking': 'Speaking tasks require oral interaction — cannot be digitized. Section skipped.',
    'essay': 'Extended essay writing needs manual grading setup — section skipped.',
    'composition': 'Composition tasks need manual grading — section skipped.',
    'picture-description-open': 'Open-ended picture description cannot be auto-graded. Section skipped.',
};

const ALTERNATE_ROUTES: Partial<Record<CompromiseRoute, CompromiseRoute>> = {
    'matching': 'matching-alt',
    'gap-fill-open': 'gap-fill-alt',
    'translation': 'translation-alt',
    'word-ordering': 'word-ordering-alt',
};

function toCompromiseRoute(type: UnsupportedType, hasOptions: boolean): CompromiseRoute | null {
    switch (type) {
        case 'matching': return 'matching';
        case 'true-false': return 'true-false';
        case 'translation': return 'translation';
        case 'matching-headings': return 'matching-headings';
        case 'gap-fill-open': return 'gap-fill-open';
        case 'word-ordering': return 'word-ordering';
        case 'picture-description':
            return hasOptions ? 'picture-description-mcq' : 'picture-description-open';
        default: return null;
    }
}

function extractField(text: string, fieldName: string): string | null {
    const re = new RegExp(`^${fieldName}:\\s*(.+)`, 'im');
    const m = text.match(re);
    return m ? m[1]!.trim() : null;
}

/**
 * Validate a converted section candidate before accepting it into the document.
 * Enforces:
 * - Exactly 1 parsed section (never shifts sibling section indices like Listening/Discard!)
 * - Converted section's type matches expectedTargetType (when header carries [TYPE:] or matches classifier)
 * - Source PASSAGE: content and polarity preserved when the source section had a passage
 * - All original explicit question numbers preserved
 * - Valid contiguous 2-4 MCQ options when targetType is an MCQ type
 */
function containsContiguousTokens(haystack: string[], needle: string[]): boolean {
    if (needle.length === 0) return true;
    if (needle.length > haystack.length) return false;
    for (let i = 0; i <= haystack.length - needle.length; i++) {
        let match = true;
        for (let j = 0; j < needle.length; j++) {
            if (haystack[i + j] !== needle[j]) {
                match = false;
                break;
            }
        }
        if (match) return true;
    }
    return false;
}

function parseCompromiseSection(
    convertedText: string,
    sourceSectionText: string,
    targetType: string,
    sourceType?: UnsupportedType,
): ParsedSection | null {
    if (!convertedText.trim()) return null;

    // Never allow a converted section to contain an embedded ANSWER KEY section
    const candLines = convertedText.split('\n');
    for (let i = 0; i < candLines.length; i++) {
        if (isAnswerKeyHeader(candLines, i)) return null;
    }

    const parsedCandidate = parseThcsStructure(convertedText, false);
    classifyQuestionTypes(parsedCandidate.sections);
    reclassifyByContent(parsedCandidate.sections);

    // Must produce EXACTLY one isolated section for in-place replacement
    if (parsedCandidate.sections.length !== 1) return null;
    const candidateSection = parsedCandidate.sections[0]!;
    const candidateQuestions = candidateSection.questions;
    if (candidateQuestions.length === 0) return null;

    const sourceParsed = parseThcsStructure(sourceSectionText, false);
    const sourceHadHeader = Boolean(sourceParsed.sections[0] && sourceParsed.sections[0].name !== 'General');

    if (sourceHadHeader && candidateSection.name === 'General') {
        return null;
    }

    if (candidateSection.explicitType && candidateSection.explicitType !== targetType) {
        return null;
    }
    if ((sourceHadHeader || candidateSection.name !== 'General') && candidateSection.detectedType !== targetType) {
        return null;
    }

    // Preserve source PASSAGE: content, order, and polarity when the source section had a passage
    const sourcePassage = (sourceParsed.sections[0]?.passageText || '').trim();
    if (sourcePassage) {
        const candPassage = (candidateSection.passageText || '').trim();
        if (!candPassage) return null;
        if (
            orderedTokenPreservationRatio(sourcePassage, candPassage) < 0.8 ||
            !hasPreservedPolarity(sourcePassage, candPassage)
        ) {
            return null;
        }
    }

    // Preserve exact question-number set AND route-appropriate statement fidelity (no invented/rewritten statements!)
    const sourceQuestions = sourceParsed.sections.flatMap(s => s.questions);
    if (sourceQuestions.length > 0) {
        const candByNum = new Map(candidateQuestions.map(q => [q.questionNumber, q]));
        if (candByNum.size !== sourceQuestions.length || candidateQuestions.length !== sourceQuestions.length) {
            return null;
        }
        for (const sq of sourceQuestions) {
            const cq = candByNum.get(sq.questionNumber);
            if (!cq) return null;

            const origTokens = extractContentTokens(sq.text || '');
            if (origTokens.length === 0) continue;

            if (sourceType === 'true-false') {
                // True/False truth value only remains valid if the statement itself is preserved verbatim
                const candTokens = extractContentTokens(cq.text || '');
                if (
                    !containsContiguousTokens(candTokens, origTokens) ||
                    candTokens.length > origTokens.length + 6 ||
                    !hasPreservedPolarity(sq.text || '', cq.text || '')
                ) {
                    return null;
                }
            } else {
                const sqTarget = sourceType === 'matching'
                    ? (sq.text || '').split('\n')[0] || ''
                    : (sq.text || '');
                const candCombined = [cq.text || '', ...(cq.options || [])].join(' ');
                if (orderedTokenPreservationRatio(sqTarget, candCombined) < 0.7) {
                    return null;
                }
            }
        }
    }

    // If the target type is an MCQ type, require valid contiguous options on every question
    if (MCQ_TYPES.has(targetType as THCSQuestionType)) {
        for (const q of candidateQuestions) {
            const nonEmpty = (q.options || []).filter(o => o.trim().length > 0);
            if (nonEmpty.length < 2 || nonEmpty.length > 4) return null;
            if (!hasContiguousOptionLabels(q)) return null;
        }
    }

    return candidateSection;
}

export function buildCompromisePrompt(
    sourceType: CompromiseRoute,
    sectionText: string,
    originalInput: string,
): string {
    const template = COMPROMISE_TEMPLATES[sourceType];
    if (!template || template.targetType === 'skip') return '';

    return `Convert this ${sourceType} section into ${template.targetType} format for a Vietnamese THCS English test.
Put [TYPE: ${template.targetType}] at the end of the section header line.

=== SECTION TO CONVERT ===
${sectionText}

=== CONVERSION RULES ===
${template.instruction}

=== EXAMPLE ===
${template.example}

=== CONSTRAINTS ===
${template.constraint}
Fields to preserve: ${template.preserveFields.join(', ')}
Keep original question numbers. Output plain text only (no markdown code blocks).

=== OUTPUT FORMAT ===
[Converted section text with [TYPE: ${template.targetType}] on header]

--- REASONING ---
ORIGINAL_TYPE: ${sourceType}
CONVERTED_TYPE: ${template.targetType}
PRESERVED: [what was kept]
LOST: [what was adapted/dropped]
CONFIDENCE: [high/medium/low]
TEACHER_NOTES: [suggestions for teacher review]

(Original context length: ${originalInput.length} chars)`;
}

export function parseCompromiseResponse(rawResponse: string): {
    convertedText: string;
    reasoning: CompromisedSection['reasoning'];
} {
    const response = rawResponse.trim().replace(/^```[a-z0-9_-]*\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
    let convertedText = response;
    let reasoningBlock = '';

    const reasonSplitters = [
        /---\s*REASONING\s*---/i,
        /===\s*REASONING\s*===/i,
        /###\s*REASONING/i,
        /^REASONING\s*:/im,
    ];

    for (const pattern of reasonSplitters) {
        const m = response.match(pattern);
        if (m && m.index !== undefined) {
            convertedText = response.slice(0, m.index).trim();
            reasoningBlock = response.slice(m.index + m[0].length).trim();
            break;
        }
    }

    convertedText = convertedText.replace(/^\[COMPROMISED:[^\]]*\]\s*\n?/i, '').trim();

    return {
        convertedText,
        reasoning: {
            originalType: extractField(reasoningBlock, 'ORIGINAL_TYPE') || '',
            convertedType: extractField(reasoningBlock, 'CONVERTED_TYPE') || '',
            preserved: extractField(reasoningBlock, 'PRESERVED') || '',
            lost: extractField(reasoningBlock, 'LOST') || '',
            confidence: extractField(reasoningBlock, 'CONFIDENCE') || '',
            teacherNotes: extractField(reasoningBlock, 'TEACHER_NOTES') || '',
        },
    };
}

// ── Main Orchestrator ─────────────────────────────────────────

export async function executeCompromiseStep(
    unsupportedTypes: UnsupportedTypeEntry[],
    processedText: string,
    originalInput: string,
    retrySession: RetrySession,
    callAI: CompromiseAICallFn,
    sectionTexts?: Map<number, string>,
): Promise<CompromiseResult> {
    const compromisedSections: CompromisedSection[] = [];
    const skippedSections: SkippedSection[] = [];

    for (const entry of unsupportedTypes) {
        if (!entry.canCompromise) {
            skippedSections.push({
                sectionIndex: entry.sectionIndex,
                type: entry.type,
                reason: SKIP_REASONS[entry.type] || `Type "${entry.type}" cannot be converted. Section skipped.`,
            });
            continue;
        }

        const targetText = sectionTexts?.get(entry.sectionIndex) ?? processedText;
        const hasOptions = /^[A-D][.)]\s/m.test(targetText);
        const route = toCompromiseRoute(entry.type, hasOptions);

        if (!route) {
            skippedSections.push({
                sectionIndex: entry.sectionIndex,
                type: entry.type,
                reason: SKIP_REASONS[entry.type] || `No compromise route for "${entry.type}".`,
            });
            continue;
        }

        const template = COMPROMISE_TEMPLATES[route];
        if (template.targetType === 'skip') {
            skippedSections.push({
                sectionIndex: entry.sectionIndex,
                type: entry.type,
                reason: SKIP_REASONS[route] || `Type "${entry.type}" cannot be auto-graded. Section skipped.`,
            });
            continue;
        }

        const prompt = buildCompromisePrompt(route, targetText, originalInput);
        if (!prompt) {
            skippedSections.push({
                sectionIndex: entry.sectionIndex,
                type: entry.type,
                reason: `Failed to build compromise prompt for "${entry.type}".`,
            });
            continue;
        }

        const runRoute = async (routePrompt: string, expectedTargetType: string) =>
            executeFirstValidCandidate<{ text: string; section: ParsedSection; reasoning: CompromisedSection['reasoning'] }>(
                retrySession,
                COMPROMISE_CHAIN,
                async (step: RetryStep) => {
                    const rawResponse = await callAI(
                        'You are an expert at converting Vietnamese THCS English test question types.',
                        routePrompt,
                        step,
                    );
                    if (!rawResponse) return null;
                    const parsed = parseCompromiseResponse(rawResponse);
                    const convertedSection = parseCompromiseSection(
                        parsed.convertedText,
                        targetText,
                        expectedTargetType,
                        entry.type,
                    );
                    if (!convertedSection) return null;
                    return { text: parsed.convertedText, section: convertedSection, reasoning: parsed.reasoning };
                },
            );

        const primaryBest = await runRoute(prompt, template.targetType);
        if (primaryBest) {
            compromisedSections.push({
                sectionIndex: entry.sectionIndex,
                originalType: entry.type,
                convertedType: template.targetType,
                convertedText: primaryBest.text,
                convertedSection: primaryBest.section,
                reasoning: primaryBest.reasoning,
            });
            continue;
        }

        const altRoute = ALTERNATE_ROUTES[route];
        if (altRoute) {
            const altTemplate = COMPROMISE_TEMPLATES[altRoute];
            const altPrompt = buildCompromisePrompt(altRoute, targetText, originalInput);
            if (altPrompt) {
                const altBest = await runRoute(altPrompt, altTemplate.targetType);
                if (altBest) {
                    compromisedSections.push({
                        sectionIndex: entry.sectionIndex,
                        originalType: entry.type,
                        convertedType: altTemplate.targetType,
                        convertedText: altBest.text,
                        convertedSection: altBest.section,
                        reasoning: altBest.reasoning,
                    });
                    continue;
                }
            }
        }

        // Both routes failed → raw-text-fallback
        const rawLines = targetText.split('\n');
        const extractedQuestions: { number: number; text: string }[] = [];
        for (let i = 0; i < rawLines.length; i++) {
            const m = rawLines[i]!.match(/^(?:Question|C[aâ]u|Q\.?)\s*(\d+)\s*[.):]/i);
            if (m) extractedQuestions.push({ number: parseInt(m[1]!, 10), text: rawLines[i]! });
        }
        if (extractedQuestions.length === 0) {
            for (let i = 0; i < rawLines.length; i++) {
                if (/^\s*\d+[.)]\s+\S/.test(rawLines[i]!) && rawLines[i]!.trim().length > 5) {
                    extractedQuestions.push({ number: i + 1, text: rawLines[i]! });
                }
            }
        }

        compromisedSections.push({
            sectionIndex: entry.sectionIndex,
            originalType: entry.type,
            convertedType: 'raw-text-fallback',
            convertedText: targetText,
            extractedQuestions,
            reasoning: {
                originalType: entry.type,
                convertedType: 'raw-text-fallback',
                preserved: 'All original text preserved as-is',
                lost: 'Structured parsing not possible',
                confidence: '0',
                teacherNotes: 'This section could not be auto-converted. Students will see the raw text and type their answers.',
            },
        });
    }

    return { compromisedSections, skippedSections };
}
