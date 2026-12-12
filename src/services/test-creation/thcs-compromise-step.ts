/**
 * THCS Compromise Step — Unsupported Question Type Conversion
 *
 * Self-contained module for converting genuinely unsupported, UNTAGGED sections
 * (e.g., matching, true-false, translation, picture-description) into supported THCS types,
 * or skipping truly unrepresentable types (listening, speaking, essay, composition) with a teacher warning.
 *
 * Dispatches `thcs.compromise` (`light` route) through `/ai/run` with cumulative `exclude` retries
 * bounded by the shared 12-call import session budget. Every AI conversion candidate is parsed and
 * structurally validated before acceptance (rejecting arbitrary prose, lost questions, or malformed MCQ options).
 */

import {
    THCS_COMPROMISE_TEMPLATES,
    isKnownThcsCompromiseRoute,
    thcsCompromiseTask,
    type ThcsCompromiseInput,
    type ThcsCompromiseRoute,
} from '../../../cloudflare/src/ai-gateway/tasks/index.ts';
import { runThcsCompromiseViaPort, type AiPortResult } from '../ai-port';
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
import { executeGatewayTaskWithExclude } from './thcs-retry-manager';
import type { RetrySession } from './thcs-retry-manager';

// ── Types ─────────────────────────────────────────────────────

export type CompromiseRoute = ThcsCompromiseRoute | 'picture-description-open';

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

export type CompromiseGatewayCallFn = (
    input: ThcsCompromiseInput,
    exclude: readonly string[],
) => Promise<AiPortResult<string>>;

const defaultCompromiseCall: CompromiseGatewayCallFn = (input, exclude) =>
    runThcsCompromiseViaPort(input, { exclude });

// ── Skip Reasons & Alternate Routes ───────────────────────────

const SKIP_REASONS: Record<string, string> = {
    'listening': 'Listening comprehension requires audio files — cannot be digitized. Section skipped.',
    'speaking': 'Speaking tasks require oral interaction — cannot be digitized. Section skipped.',
    'essay': 'Extended essay writing needs manual grading setup — section skipped.',
    'composition': 'Composition tasks need manual grading — section skipped.',
    'picture-description-open': 'Open-ended picture description cannot be auto-graded. Section skipped.',
};

const ALTERNATE_ROUTES: Partial<Record<ThcsCompromiseRoute, ThcsCompromiseRoute>> = {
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

/**
 * Validate a converted section candidate before accepting it into the document.
 * Enforces:
 * - Exactly 1 parsed section (never shifts sibling section indices like Listening/Discard!)
 * - Converted section's type matches expectedTargetType (when header carries [TYPE:] or matches classifier)
 * - Source PASSAGE: content and polarity preserved when the source section had a passage
 * - All original explicit question numbers preserved
 * - Valid contiguous 2-4 MCQ options when targetType is an MCQ type
 */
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
    if (!isKnownThcsCompromiseRoute(sourceType)) return '';
    return thcsCompromiseTask.buildPrompt({
        route: sourceType,
        sectionText,
        originalContextLength: originalInput.length,
    }).user;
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
    callGateway: CompromiseGatewayCallFn = defaultCompromiseCall,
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

        if (!isKnownThcsCompromiseRoute(route)) {
            skippedSections.push({
                sectionIndex: entry.sectionIndex,
                type: entry.type,
                reason: SKIP_REASONS[route] || `Type "${entry.type}" cannot be auto-graded. Section skipped.`,
            });
            continue;
        }

        const template = THCS_COMPROMISE_TEMPLATES[route];

        const runRoute = async (routeId: ThcsCompromiseRoute, expectedTargetType: string) => {
            const input: ThcsCompromiseInput = {
                route: routeId,
                sectionText: targetText,
                originalContextLength: originalInput.length,
            };
            return executeGatewayTaskWithExclude<{
                text: string;
                section: ParsedSection;
                reasoning: CompromisedSection['reasoning'];
            }>(
                retrySession,
                'thcs.compromise',
                (exclude) => callGateway(input, exclude),
                (rawResponse) => {
                    if (!rawResponse || rawResponse.trim().length < 3) return null;
                    const parsed = parseCompromiseResponse(rawResponse);
                    const convertedSection = parseCompromiseSection(
                        parsed.convertedText,
                        targetText,
                        expectedTargetType,
                        entry.type,
                    );
                    if (!convertedSection) return null;
                    return {
                        text: parsed.convertedText,
                        section: convertedSection,
                        reasoning: parsed.reasoning,
                    };
                },
            );
        };

        const primaryBest = await runRoute(route, template.targetType);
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
            const altTemplate = THCS_COMPROMISE_TEMPLATES[altRoute];
            const altBest = await runRoute(altRoute, altTemplate.targetType);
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
