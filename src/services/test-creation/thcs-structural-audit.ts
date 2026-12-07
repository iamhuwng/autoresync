/**
 * THCS Structural Audit & Unsupported-Type Detector
 *
 * Operates directly on the REAL ParsedStructure / ParsedSection objects produced by
 * thcs-block-parser.ts (never a second divergent regex grammar).
 *
 * Responsibilities:
 *   1. Deterministic section & document defect detection (`auditSection`, `auditParsedTest`).
 *   2. Untagged-only unsupported-type detection (True/False, Matching, Listening, Speaking, etc.).
 *   3. Compact structural fidelity guard (`isSectionRepairAcceptable`, `isRepairAcceptable`)
 *      enforcing explicit [TYPE] immutability, passage preservation, question identity & wording,
 *      option order, and original answer-key semantics.
 */

import type { THCSQuestionType } from '../../types/thcs-test.types';
import { isAnswerKeyHeader } from './thcs-block-parser';
import type { ParsedQuestion, ParsedSection, ParsedStructure } from './thcs-block-parser';

// ── Types ─────────────────────────────────────────────────────

export type StructuralDefectCode =
    | 'NO_QUESTIONS'
    | 'MISSING_SOURCE_QUESTIONS'
    | 'DUPLICATE_QUESTION_NUMBERS'
    | 'INCOMPLETE_MCQ_OPTIONS'
    | 'TOO_MANY_OPTIONS'
    | 'INVALID_OPTION_LABELS'
    | 'OUT_OF_RANGE_ANSWER'
    | 'MISSING_READING_PASSAGE'
    | 'EMPTY_SECTION';

export interface StructuralDefect {
    code: StructuralDefectCode;
    sectionIndex?: number;
    questionNumbers?: number[];
    message: string;
}

export type UnsupportedType =
    | 'matching'
    | 'true-false'
    | 'translation'
    | 'matching-headings'
    | 'gap-fill-open'
    | 'word-ordering'
    | 'picture-description'
    | 'listening'
    | 'speaking'
    | 'essay'
    | 'composition';

export interface UnsupportedTypeEntry {
    type: UnsupportedType;
    sectionIndex: number;
    canCompromise: boolean;
}

export interface StructuralAuditReport {
    defects: StructuralDefect[];
    unsupportedSections: UnsupportedTypeEntry[];
    totalQuestions: number;
    answeredCount: number;
    missingSourceQuestionNumbers: number[];
}

export interface RepairGuardOptions {
    /** When true, reject repairs that add, remove, or merge sections. */
    requireSameSectionCount?: boolean;
}

// ── Type Classification Sets ──────────────────────────────────

export const MCQ_TYPES: ReadonlySet<THCSQuestionType> = new Set<THCSQuestionType>([
    'pronunciation',
    'word-stress',
    'mcq-grammar',
    'mcq-vocabulary',
    'mcq-sign-notice',
    'dialogue-response',
    'reading-cloze-mcq',
    'reading-comprehension',
    'reading-announcement',
    'sentence-arrangement',
    'closest-meaning',
    'error-identification',
    'synonym-mcq',
    'antonym-mcq',
    'word-reference',
]);

export const PASSAGE_REQUIRED_TYPES: ReadonlySet<THCSQuestionType> = new Set<THCSQuestionType>([
    'reading-comprehension',
    'reading-cloze-mcq',
    'reading-cloze-wordbank',
    'reading-announcement',
]);

// ── Option Label & Bounds Helpers ─────────────────────────────

/**
 * Verify that extracted option labels are contiguous starting at 'A' with no gaps or duplicates
 * (e.g. ['A','B'], ['A','B','C'], ['A','B','C','D']).
 */
export function hasContiguousOptionLabels(question: ParsedQuestion): boolean {
    const labels = question.optionLabels;
    if (!labels || labels.length === 0) return true;
    for (let i = 0; i < labels.length; i++) {
        const expected = String.fromCharCode(65 + i);
        if (labels[i]!.toUpperCase() !== expected) return false;
    }
    return true;
}

/** Valid option letters available for a given MCQ question (aligned by original option index). */
export function getValidOptionLetters(question: ParsedQuestion): string[] {
    const rawOpts = question.options || [];
    const letters: string[] = [];
    for (let idx = 0; idx < rawOpts.length; idx++) {
        if (!rawOpts[idx] || rawOpts[idx]!.trim().length === 0) continue;
        const label = question.optionLabels?.[idx] || String.fromCharCode(65 + idx);
        letters.push(label.toUpperCase());
    }
    return letters;
}

// ── Unsupported Type Detection (Untagged Sections Only) ───────

const UNSUPPORTED_PATTERNS: Array<{ type: UnsupportedType; canCompromise: boolean; pattern: RegExp }> = [
    // Non-compromisable (skip with teacher warning)
    { type: 'listening', canCompromise: false, pattern: /\blisten(?:ing)?\s+(?:to|and|carefully)|nghe\s+(?:và|đoạn|bài)/i },
    { type: 'speaking', canCompromise: false, pattern: /\b(?:speaking\s+(?:test|part|section|task)|work\s+in\s+pairs|role[- ]?play|act\s+out\s+the\s+dialogue)\b|phần\s+nói/i },
    { type: 'essay', canCompromise: false, pattern: /\bwrite\s+(?:an?\s+)?(?:essay|paragraph|composition|letter|email)\s+(?:of|about|\d+)/i },
    { type: 'composition', canCompromise: false, pattern: /\bcomposition\b|viết\s+(?:đoạn\s+văn|bài\s+luận)/i },

    // Compromisable (convert section to supported THCS type)
    { type: 'matching-headings', canCompromise: true, pattern: /\bmatch\s+(?:the\s+)?headings?\s+(?:with|to)\s+(?:the\s+)?paragraphs?\b/i },
    { type: 'matching', canCompromise: true, pattern: /\bmatch\s+(?:column\s*a|the\s+words?|the\s+items?|the\s+sentences?)\s+(?:with|to)\s+(?:column\s*b|their\s+(?:meanings?|definitions?))\b|nối\s+cột/i },
    { type: 'true-false', canCompromise: true, pattern: /\b(?:true\s*[/,]\s*false|true\s+or\s+false|(?:decide|state|write|mark)\s+(?:whether|if)\b[^.\n]*\btrue\b|t\s*\/\s*f(?:\s*\/\s*ng)?)\b|đúng\s*[/,]\s*sai|đúng\s+hay\s+sai/i },
    { type: 'translation', canCompromise: true, pattern: /\btranslate\s+(?:the\s+following|into\s+(?:english|vietnamese))\b|dịch\s+(?:các\s+câu|sang\s+tiếng)/i },
    { type: 'picture-description', canCompromise: true, pattern: /\blook\s+at\s+the\s+(?:picture|pictures|photo|image)s?\s+(?:and|below)\b/i },
];

export function detectUnsupportedSections(sections: ParsedSection[]): UnsupportedTypeEntry[] {
    const entries: UnsupportedTypeEntry[] = [];

    sections.forEach((section, sectionIndex) => {
        if (section.explicitType && section.explicitType !== 'raw-text-fallback') return;
        const probeText = `${section.name} ${section.instructionText || ''}`.trim();
        if (!probeText) return;

        for (const rule of UNSUPPORTED_PATTERNS) {
            if (rule.pattern.test(probeText)) {
                entries.push({
                    type: rule.type,
                    sectionIndex,
                    canCompromise: rule.canCompromise,
                });
                break;
            }
        }
    });

    return entries;
}

// ── Structural Audit (Single Source of Truth) ─────────────────

export function extractSourceQuestionNumbers(
    cleanedSource: string,
    answerKeyStartLine?: number,
    trustNoAnswerKeyBoundary = false,
): number[] {
    const nums = new Set<number>();
    const allLines = cleanedSource.split('\n');
    const useExactStartLine =
        answerKeyStartLine !== undefined &&
        answerKeyStartLine >= 0 &&
        answerKeyStartLine < allLines.length &&
        isAnswerKeyHeader(allLines, answerKeyStartLine);
    const skipBoundaryScan = useExactStartLine || (trustNoAnswerKeyBoundary && answerKeyStartLine === -1);
    const limit = useExactStartLine ? answerKeyStartLine! : allLines.length;

    let seenQuestion = false;
    for (let i = 0; i < limit; i++) {
        const line = (allLines[i] || '').trim();
        if (!skipBoundaryScan && isAnswerKeyHeader(allLines, i, { hasSeenQuestions: seenQuestion })) {
            break;
        }
        const m = line.match(/^(?:Question|C[aâ]u|Q\.?)\s*(\d+)\s*[.):]/i);
        if (m) {
            seenQuestion = true;
            nums.add(parseInt(m[1]!, 10));
        }
    }
    return [...nums].sort((a, b) => a - b);
}

/**
 * True when a compact True/False answer key uses `'F'` for False on a question whose
 * options include `'False'` and do NOT have an option letter `'F'` (e.g. `A. True / B. False`).
 */
export function isFalseAliasAnswerForQuestion(answer: string, question: ParsedQuestion): boolean {
    const upper = answer.trim().toUpperCase();
    if (upper !== 'F') return false;
    const validLetters = getValidOptionLetters(question);
    if (validLetters.includes('F')) return false;
    return (question.options || []).some(
        o => o.replace(/^[A-H][.)]\s*/i, '').replace(/[.!?:;,\s]+$/g, '').trim().toLowerCase() === 'false',
    );
}

/**
 * True when a cloze section (`reading-cloze-wordbank` or `reading-cloze-mcq`) uses
 * standalone blanked sentences per question instead of a separate `PASSAGE:` block
 * (which `convertParsedToThcsDraft` reconstructs into a passage + template).
 */
export function hasSentenceLevelClozeQuestions(section: ParsedSection): boolean {
    if (section.detectedType !== 'reading-cloze-wordbank' && section.detectedType !== 'reading-cloze-mcq') {
        return false;
    }
    return section.questions.length > 0 && section.questions.every(q => {
        const text = (q.text || '').trim();
        return /_{2,}/.test(text) && text.replace(/_{2,}/g, '').trim().length > 0;
    });
}

/** Audit a single ParsedSection in isolation (reused by both document audit and in-place section repair). */
export function auditSection(
    section: ParsedSection,
    sectionIndex: number,
    answerKey?: Record<number, string>,
): StructuralDefect[] {
    const defects: StructuralDefect[] = [];

    if (section.questions.length === 0) {
        defects.push({
            code: 'EMPTY_SECTION',
            sectionIndex,
            message: `Section "${section.name}" has 0 parsed questions.`,
        });
        return defects;
    }

    const incompleteMcq: number[] = [];
    const tooManyOpts: number[] = [];
    const invalidLabels: number[] = [];
    const outOfRangeAnswers: number[] = [];
    const isMcq = MCQ_TYPES.has(section.detectedType);

    for (const q of section.questions) {
        const nonEmptyOpts = (q.options || []).filter(o => o.trim().length > 0);
        if (isMcq && nonEmptyOpts.length < 2) incompleteMcq.push(q.questionNumber);
        if (nonEmptyOpts.length > 4) tooManyOpts.push(q.questionNumber);
        if (!hasContiguousOptionLabels(q)) invalidLabels.push(q.questionNumber);

        const ans = (q.correctAnswer || answerKey?.[q.questionNumber] || '').trim();
        if (isMcq && nonEmptyOpts.length >= 2 && ans && /^[A-H]$/i.test(ans)) {
            const validLetters = getValidOptionLetters(q);
            if (validLetters.length > 0 && !validLetters.includes(ans.toUpperCase()) && !isFalseAliasAnswerForQuestion(ans, q)) {
                outOfRangeAnswers.push(q.questionNumber);
            }
        }
    }

    if (incompleteMcq.length > 0) {
        defects.push({
            code: 'INCOMPLETE_MCQ_OPTIONS',
            sectionIndex,
            questionNumbers: incompleteMcq,
            message: `Section "${section.name}" (${section.detectedType}) has MCQ question(s) with fewer than 2 options: ${incompleteMcq.join(', ')}.`,
        });
    }
    if (tooManyOpts.length > 0) {
        defects.push({
            code: 'TOO_MANY_OPTIONS',
            sectionIndex,
            questionNumbers: tooManyOpts,
            message: `Section "${section.name}" has question(s) with more than 4 options: ${tooManyOpts.join(', ')}.`,
        });
    }
    if (invalidLabels.length > 0) {
        defects.push({
            code: 'INVALID_OPTION_LABELS',
            sectionIndex,
            questionNumbers: invalidLabels,
            message: `Section "${section.name}" has question(s) with missing or duplicate option labels (e.g. A, C, D): ${invalidLabels.join(', ')}.`,
        });
    }
    if (outOfRangeAnswers.length > 0) {
        defects.push({
            code: 'OUT_OF_RANGE_ANSWER',
            sectionIndex,
            questionNumbers: outOfRangeAnswers,
            message: `Section "${section.name}" has answer key letter(s) outside the available options: ${outOfRangeAnswers.join(', ')}.`,
        });
    }
    if (
        PASSAGE_REQUIRED_TYPES.has(section.detectedType) &&
        !(section.passageText || '').trim() &&
        !hasSentenceLevelClozeQuestions(section)
    ) {
        defects.push({
            code: 'MISSING_READING_PASSAGE',
            sectionIndex,
            message: `Reading section "${section.name}" (${section.detectedType}) has no extracted PASSAGE block.`,
        });
    }

    return defects;
}

export function auditParsedTest(
    parsed: ParsedStructure,
    cleanedSource: string,
    ignoredSectionIndices?: ReadonlySet<number>,
): StructuralAuditReport {
    const defects: StructuralDefect[] = [];
    const parsedNumbers = new Set<number>();
    const questionNumCounts = new Map<number, number>();
    let totalQuestions = 0;

    parsed.sections.forEach((section, sectionIndex) => {
        totalQuestions += section.questions.length;
        for (const q of section.questions) {
            parsedNumbers.add(q.questionNumber);
            questionNumCounts.set(q.questionNumber, (questionNumCounts.get(q.questionNumber) ?? 0) + 1);
        }

        if (!ignoredSectionIndices?.has(sectionIndex)) {
            defects.push(...auditSection(section, sectionIndex, parsed.answerKey));
        }
    });

    const duplicateNumbers = [...questionNumCounts.entries()]
        .filter(([, count]) => count > 1)
        .map(([num]) => num)
        .sort((a, b) => a - b);
    if (duplicateNumbers.length > 0) {
        defects.push({
            code: 'DUPLICATE_QUESTION_NUMBERS',
            questionNumbers: duplicateNumbers,
            message: `Duplicate question number(s) found across sections: ${duplicateNumbers.join(', ')}. Answer keys for duplicated numbers cannot be mapped unambiguously.`,
        });
    }

    if (totalQuestions === 0) {
        defects.push({ code: 'NO_QUESTIONS', message: 'No questions were parsed from the document.' });
    }

    // Use the parser's exact answerKeyStartLine (including explicit -1 = no answer key) when cleanedSource matches parsed.lines
    const sourceNumbers = extractSourceQuestionNumbers(
        cleanedSource,
        parsed.answerKeyStartLine,
        parsed.lines.join('\n') === cleanedSource,
    );
    const missingSourceQuestionNumbers = sourceNumbers.filter(n => !parsedNumbers.has(n));
    if (missingSourceQuestionNumbers.length > 0) {
        defects.push({
            code: 'MISSING_SOURCE_QUESTIONS',
            questionNumbers: missingSourceQuestionNumbers,
            message: `Source question(s) missing from parsed output: ${missingSourceQuestionNumbers.join(', ')}.`,
        });
    }

    return {
        defects,
        unsupportedSections: detectUnsupportedSections(parsed.sections),
        totalQuestions,
        answeredCount: Object.keys(parsed.answerKey).length,
        missingSourceQuestionNumbers,
    };
}

// ── Compact Structural Fidelity Guard ─────────────────────────

const POLARITY_TOKENS = new Set([
    'not', 'no', 'never', 'none', 'neither', 'nor', 'except', 'without', 'hardly', 'rarely', 'seldom',
    'false', 'true', 'opposite', 'closest', 'incorrect', 'correct', 'least', 'most', 'only',
    'doesn', 'don', 'didn', 'isn', 'aren', 'wasn', 'weren', 'won', 'wouldn', 'couldn', 'shouldn', 'cannot', 'can',
    'không', 'ngoại', 'trừ', 'trái', 'gần', 'đúng', 'sai',
]);

export function extractContentTokens(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/\{\{|\}\}|\*\*|__|\[figure:[^\]]*\]/gi, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
}

/** Fraction of `original` content tokens preserved in order in `candidate` (LCS ratio). */
export function orderedTokenPreservationRatio(original: string, candidate: string): number {
    const orig = extractContentTokens(original);
    if (orig.length === 0) return 1;
    const cand = extractContentTokens(candidate);
    if (cand.length === 0) return 0;

    if (orig.length * cand.length > 2_000_000) {
        let j = 0;
        let matched = 0;
        for (const tok of orig) {
            while (j < cand.length && cand[j] !== tok) j++;
            if (j < cand.length) {
                matched++;
                j++;
            }
        }
        return matched / orig.length;
    }

    let prev = new Int32Array(cand.length + 1);
    let curr = new Int32Array(cand.length + 1);
    for (let i = 1; i <= orig.length; i++) {
        const oTok = orig[i - 1]!;
        for (let j = 1; j <= cand.length; j++) {
            if (oTok === cand[j - 1]) {
                curr[j] = prev[j - 1]! + 1;
            } else {
                const a = prev[j]!;
                const b = curr[j - 1]!;
                curr[j] = a >= b ? a : b;
            }
        }
        const tmp = prev;
        prev = curr;
        curr = tmp;
        curr.fill(0);
    }
    return prev[cand.length]! / orig.length;
}

/** Verify polarity/negation token counts are unchanged between `original` and `candidate`. */
export function hasPreservedPolarity(original: string, candidate: string): boolean {
    const countPolarity = (s: string) => {
        const counts = new Map<string, number>();
        for (const tok of extractContentTokens(s)) {
            if (POLARITY_TOKENS.has(tok)) counts.set(tok, (counts.get(tok) ?? 0) + 1);
        }
        return counts;
    };
    const orig = countPolarity(original);
    const cand = countPolarity(candidate);
    for (const [tok, count] of orig) {
        if ((cand.get(tok) ?? 0) !== count) return false;
    }
    for (const [tok, count] of cand) {
        if ((orig.get(tok) ?? 0) !== count) return false;
    }
    return true;
}

function validateQuestionListFidelity(
    beforeQuestions: ParsedQuestion[],
    afterByNum: Map<number, ParsedQuestion>,
    answerKey: Record<number, string>,
): { accepted: boolean; reason: string } {
    for (const bq of beforeQuestions) {
        const aq = afterByNum.get(bq.questionNumber);
        if (!aq) {
            return { accepted: false, reason: `Original Question ${bq.questionNumber} disappeared after repair.` };
        }

        const origOpts = (bq.options || []).filter(o => o.trim().length > 0);
        const candOpts = (aq.options || []).filter(o => o.trim().length > 0);
        const origStem = (bq.text || '').trim();
        const origStemTokens = extractContentTokens(origStem);

        if (origStemTokens.length >= 2) {
            const candStem = (aq.text || '').trim();
            const candStemTokens = extractContentTokens(candStem);
            const candidateCombined = [candStem, ...candOpts].join(' ');

            if (origOpts.length > 0 && candOpts.length <= origOpts.length) {
                // Separate options already existed: stem wording and word order must stay verbatim
                if (origStemTokens.join(' ') !== candStemTokens.join(' ')) {
                    return {
                        accepted: false,
                        reason: `Question ${bq.questionNumber} stem wording or order was altered by repair.`,
                    };
                }
            } else if (
                orderedTokenPreservationRatio(origStem, candidateCombined) < 0.85 ||
                !hasPreservedPolarity(origStem, candidateCombined)
            ) {
                return {
                    accepted: false,
                    reason: `Question ${bq.questionNumber} stem content or polarity was altered by repair.`,
                };
            }
        }

        if (origOpts.length > 0) {
            const sourceAns = (answerKey[bq.questionNumber] || bq.correctAnswer || '').trim().toUpperCase();
            const origLabels = origOpts.map((_, idx) =>
                (bq.optionLabels?.[idx] || String.fromCharCode(65 + idx)).toUpperCase(),
            );

            // Never allow repair to create or relabel an option to match a source key absent from the original choices
            if (origLabels.length >= 2 && /^[A-H]$/.test(sourceAns) && !origLabels.includes(sourceAns)) {
                if (getValidOptionLetters(aq).includes(sourceAns)) {
                    return {
                        accepted: false,
                        reason: `Question ${bq.questionNumber} repair assigned invalid original key ${sourceAns} to an option.`,
                    };
                }
            }

            if (origOpts.length === 1 && candOpts.length > 1) {
                const rawSingle = origOpts[0]!;
                const strippedOrig = rawSingle.replace(/(?:^|\s)[A-H][.)]\s+/g, ' ');
                if (
                    orderedTokenPreservationRatio(strippedOrig, candOpts.join(' ')) < 0.8 ||
                    !hasPreservedPolarity(strippedOrig, candOpts.join(' '))
                ) {
                    return {
                        accepted: false,
                        reason: `Question ${bq.questionNumber} split options did not preserve original text.`,
                    };
                }

                // Blocker 2: verify the original answered option's text stays bound to its exact label
                if (sourceAns && /^[A-H]$/.test(sourceAns)) {
                    const origFirstLabel = origLabels[0]!;
                    const candLabels = getValidOptionLetters(aq);
                    const candIdx = candLabels.indexOf(sourceAns);
                    if (sourceAns === origFirstLabel) {
                        const origFirstSegment = rawSingle.split(/\s+[B-H][.)]\s+/)[0]!.trim();
                        const candText = candIdx >= 0 ? (candOpts[candIdx] || '') : '';
                        if (
                            !candText ||
                            orderedTokenPreservationRatio(origFirstSegment, candText) < 0.85 ||
                            !hasPreservedPolarity(origFirstSegment, candText)
                        ) {
                            return {
                                accepted: false,
                                reason: `Question ${bq.questionNumber} split options shifted answered choice ${sourceAns} ("${origFirstSegment}").`,
                            };
                        }
                    } else {
                        // Look for an explicit inline marker for `sourceAns` inside the collapsed option/stem
                        const combinedRaw = `${origStem} ${rawSingle}`;
                        const markerRe = new RegExp(`(?:^|\\s)${sourceAns}[.)]\\s+([^]+?)(?=\\s+[A-H][.)]\\s+|$)`);
                        const m = combinedRaw.match(markerRe);
                        if (!m || !m[1]) {
                            return {
                                accepted: false,
                                reason: `Question ${bq.questionNumber} source key ${sourceAns} cannot be verified in original collapsed option.`,
                            };
                        }
                        const origAnsSegment = m[1].trim();
                        const candText = candIdx >= 0 ? (candOpts[candIdx] || '') : '';
                        if (
                            !candText ||
                            orderedTokenPreservationRatio(origAnsSegment, candText) < 0.85 ||
                            !hasPreservedPolarity(origAnsSegment, candText)
                        ) {
                            return {
                                accepted: false,
                                reason: `Question ${bq.questionNumber} split options altered answered choice ${sourceAns}.`,
                            };
                        }
                    }
                }
            } else {
                // Preserve monotonic option order and exact answered-label binding
                let searchFrom = 0;
                for (let oi = 0; oi < origOpts.length; oi++) {
                    const origOpt = origOpts[oi]!;
                    const origLabel = origLabels[oi]!;
                    let matchedIndex = -1;

                    for (let ci = searchFrom; ci < candOpts.length; ci++) {
                        if (
                            orderedTokenPreservationRatio(origOpt, candOpts[ci]!) >= 0.85 &&
                            hasPreservedPolarity(origOpt, candOpts[ci]!)
                        ) {
                            matchedIndex = ci;
                            break;
                        }
                    }

                    if (matchedIndex === -1) {
                        return {
                            accepted: false,
                            reason: `Question ${bq.questionNumber} option ${origLabel} ("${origOpt}") was replaced or reordered.`,
                        };
                    }

                    if (sourceAns && sourceAns === origLabel) {
                        const candLabel = (aq.optionLabels?.[matchedIndex] || String.fromCharCode(65 + matchedIndex)).toUpperCase();
                        if (candLabel !== origLabel) {
                            return {
                                accepted: false,
                                reason: `Question ${bq.questionNumber} shifted answered option ${origLabel} to ${candLabel}.`,
                            };
                        }
                    }

                    searchFrom = matchedIndex + 1;
                }
            }
        }
    }

    return { accepted: true, reason: 'ok' };
}

/** Verify that an updated section preserves explicit [TYPE], passage, and all original questions/options/keys. */
export function validateSectionFidelity(
    beforeSection: ParsedSection,
    afterSection: ParsedSection,
    answerKey: Record<number, string>,
): { accepted: boolean; reason: string } {
    if (afterSection.questions.length === 0) {
        return { accepted: false, reason: 'Repaired section has 0 questions.' };
    }
    if (afterSection.questions.length < beforeSection.questions.length) {
        return {
            accepted: false,
            reason: `Repaired section lost questions (${beforeSection.questions.length} -> ${afterSection.questions.length}).`,
        };
    }
    if (beforeSection.explicitType && afterSection.explicitType !== beforeSection.explicitType) {
        return {
            accepted: false,
            reason: `Explicit [TYPE: ${beforeSection.explicitType}] tag was mutated or dropped.`,
        };
    }
    if ((beforeSection.passageText || '').trim()) {
        const ratio = orderedTokenPreservationRatio(beforeSection.passageText!, afterSection.passageText || '');
        if (ratio < 0.85 || !hasPreservedPolarity(beforeSection.passageText!, afterSection.passageText || '')) {
            return { accepted: false, reason: 'Section passage content or polarity was altered.' };
        }
    }

    const afterByNum = new Map<number, ParsedQuestion>();
    for (const q of afterSection.questions) afterByNum.set(q.questionNumber, q);

    return validateQuestionListFidelity(beforeSection.questions, afterByNum, answerKey);
}

/** Fidelity & improvement gate for an isolated in-place single-section repair. */
export function isSectionRepairAcceptable(
    beforeSection: ParsedSection,
    afterSection: ParsedSection,
    beforeDefects: StructuralDefect[],
    afterDefects: StructuralDefect[],
    answerKey: Record<number, string>,
): { accepted: boolean; reason: string } {
    const fidelity = validateSectionFidelity(beforeSection, afterSection, answerKey);
    if (!fidelity.accepted) return fidelity;

    if (afterDefects.length < beforeDefects.length) {
        return { accepted: true, reason: `Reduced section defects ${beforeDefects.length} -> ${afterDefects.length}.` };
    }
    return {
        accepted: false,
        reason: `No structural improvement (defects ${beforeDefects.length} -> ${afterDefects.length}).`,
    };
}

/** Fidelity & improvement gate for document-level repair (global missing-question recovery). */
export function isRepairAcceptable(
    before: { parsed: ParsedStructure; audit: StructuralAuditReport },
    after: { parsed: ParsedStructure; audit: StructuralAuditReport },
    options: RepairGuardOptions = {},
): { accepted: boolean; reason: string } {
    if (after.audit.totalQuestions === 0) {
        return { accepted: false, reason: 'Repaired output has 0 questions.' };
    }
    if (after.audit.totalQuestions < before.audit.totalQuestions) {
        return {
            accepted: false,
            reason: `Repaired output lost questions (${before.audit.totalQuestions} -> ${after.audit.totalQuestions}).`,
        };
    }
    if (options.requireSameSectionCount && after.parsed.sections.length !== before.parsed.sections.length) {
        return {
            accepted: false,
            reason: `Repair altered section count (${before.parsed.sections.length} -> ${after.parsed.sections.length}).`,
        };
    }

    if (after.parsed.sections.length === before.parsed.sections.length) {
        for (let i = 0; i < before.parsed.sections.length; i++) {
            const bSec = before.parsed.sections[i]!;
            const aSec = after.parsed.sections[i]!;
            if (bSec.explicitType && aSec.explicitType !== bSec.explicitType) {
                return { accepted: false, reason: `Section ${i + 1} explicit [TYPE: ${bSec.explicitType}] was altered.` };
            }
            if ((bSec.passageText || '').trim()) {
                const ratio = orderedTokenPreservationRatio(bSec.passageText!, aSec.passageText || '');
                if (ratio < 0.85 || !hasPreservedPolarity(bSec.passageText!, aSec.passageText || '')) {
                    return { accepted: false, reason: `Section ${i + 1} passage content or polarity was altered.` };
                }
            }
        }
    } else {
        const beforeTags = before.parsed.sections.map(s => s.explicitType).filter(Boolean);
        const afterTags = after.parsed.sections.map(s => s.explicitType).filter(Boolean);
        for (const tag of beforeTags) {
            if (afterTags.filter(t => t === tag).length < beforeTags.filter(t => t === tag).length) {
                return { accepted: false, reason: `Explicit [TYPE: ${tag}] tag was mutated or dropped.` };
            }
        }
    }

    const afterByNum = new Map<number, ParsedQuestion>();
    for (const sec of after.parsed.sections) {
        for (const q of sec.questions) afterByNum.set(q.questionNumber, q);
    }

    const allBeforeQuestions = before.parsed.sections.flatMap(s => s.questions);
    const qVerdict = validateQuestionListFidelity(allBeforeQuestions, afterByNum, before.parsed.answerKey);
    if (!qVerdict.accepted) return qVerdict;

    const defectDelta = before.audit.defects.length - after.audit.defects.length;
    const recoveredQuestions =
        before.audit.missingSourceQuestionNumbers.length - after.audit.missingSourceQuestionNumbers.length;

    if (defectDelta > 0 || (defectDelta === 0 && recoveredQuestions > 0)) {
        return { accepted: true, reason: `Reduced defects ${before.audit.defects.length} -> ${after.audit.defects.length}.` };
    }
    return {
        accepted: false,
        reason: `No structural improvement (defects ${before.audit.defects.length} -> ${after.audit.defects.length}).`,
    };
}
