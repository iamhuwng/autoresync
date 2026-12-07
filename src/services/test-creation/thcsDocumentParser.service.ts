/**
 * THCS Document Parser Service
 *
 * Compact Parser-First Pipeline (v3):
 *   1. Pre-clean + Step 0 Gate Check (deterministic)
 *   2. Strict Context-Aware Block Parser (single grammar, deterministic)
 *   3. Type Classification (explicit [TYPE] tag immutable > instruction regex > content rules)
 *   4. Structural Integrity Audit (operates on the real parsed structure)
 *      4a. Unsupported Section Compromise — untagged unsupported sections, replaced IN-PLACE
 *      4b. Targeted AI Repair — remaining structural defects, section repairs replaced IN-PLACE
 *   5. Authoritative Source Answer Key Restoration (with option-text mapping for converted MCQs)
 *      + AI Answer Inference (ONLY if 0 source answers)
 */

import {
    preCleanText,
    isStep0Output,
    parseThcsStructure,
    splitInlineOptions,
} from './thcs-block-parser';
import type {
    ParsedMetadata,
    ParsedQuestion,
    ParsedSection,
    ParsedStructure,
} from './thcs-block-parser';
import { classifyQuestionTypes, reclassifyByContent } from './thcs-type-classifier';
import type { AmbiguousItem } from './thcs-type-classifier';
import { auditParsedTest, MCQ_TYPES, getValidOptionLetters, isFalseAliasAnswerForQuestion } from './thcs-structural-audit';
import type { StructuralDefect } from './thcs-structural-audit';
import { executeTargetedRepair } from './thcs-ai-repair';
import { executeCompromiseStep } from './thcs-compromise-step';
import type { CompromiseResult } from './thcs-compromise-step';
import { executeAnswerInferenceWithChain } from './thcs-answer-inference';
import { createRetrySession, THCS_GROQ_MODEL } from './thcs-retry-manager';
import type { RetryStep } from './thcs-retry-manager';
import { executeGeminiWithKeyRotation } from '../ai/gemini-key-rotation.service';

export { convertParsedToThcsDraft } from './thcs-draft-converter';
export { preCleanText, isStep0Output, parseThcsStructure } from './thcs-block-parser';
export type { ParsedMetadata, ParsedQuestion, ParsedSection, AmbiguousItem };

// ── Public Contract Types ─────────────────────────────────────

export interface ParseProgress {
    stage: 'extracting' | 'parsing' | 'classifying' | 'ai-polish' | 'done';
    percent: number;
    message: string;
}

export interface ParseWarning {
    type:
        | 'missing-answer'
        | 'invalid-answer-key'
        | 'duplicate-question-numbers'
        | 'skipped-content'
        | 'ambiguous-type'
        | 'no-sections'
        | 'images-detected'
        | 'multi-variant'
        | 'skipped-section'
        | 'compromised-section'
        | 'answer-key-restored';
    message: string;
    line?: number;
}

export interface PipelineDebug {
    pipeline: string;
    defectsFound: string[];
    unresolvedDefects: StructuralDefect[];
    repairAttempted: boolean;
    wasRepaired: boolean;
    compromisedSections: CompromiseResult['compromisedSections'];
    skippedSections: CompromiseResult['skippedSections'];
    hasInferredAnswers: boolean;
    inferredAnswerCount: number;
    parseDurationMs: number;
}

export interface ParsedTest {
    metadata: ParsedMetadata;
    sections: ParsedSection[];
    answerKey: Record<number, string>;
    warnings: ParseWarning[];
    overallConfidence: number;
    _pipelineDebug?: PipelineDebug;
}

export type Result<T> = { success: true; data: T } | { success: false; error: string };

// ── Converted-Section Answer Mapping ──────────────────────────

function normalizeAnswerToken(val: string): string {
    return val.trim().toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
}

/**
 * Extract lettered item definitions from an original source section (e.g. matching Column B:
 * "A. sad", "B. glad", or inline "A. sad B. glad C. bored") so a letter key like "1. B" resolves
 * to "glad" before matching against converted MCQ options.
 */
function extractSourceLetterMeanings(
    originalSectionText: string,
    origQuestion?: ParsedQuestion,
): Map<string, string> {
    const map = new Map<string, string>();
    if (origQuestion?.options?.length) {
        origQuestion.options.forEach((opt, idx) => {
            const label = (origQuestion.optionLabels?.[idx] || String.fromCharCode(65 + idx)).toUpperCase();
            if (opt.trim() && !map.has(label)) map.set(label, opt.trim());
        });
    }
    for (const rawLine of originalSectionText.split('\n')) {
        const line = rawLine.trim();
        if (!line) continue;
        // Handle single or inline lettered options starting at column 0 ("A. sad B. glad", "a. sad b. glad", or "B) glad")
        if (/^[A-Ha-h][.):\-]\s+/.test(line)) {
            const markerRe = /(?:^|\s)([A-Ha-h])[.):\-]\s+/g;
            const markers: Array<{ letter: string; start: number; contentStart: number }> = [];
            let m: RegExpExecArray | null;
            while ((m = markerRe.exec(line)) !== null) {
                const leadingSpace = m[0].length - m[0].trimStart().length;
                markers.push({
                    letter: m[1]!.toUpperCase(),
                    start: m.index + leadingSpace,
                    contentStart: m.index + m[0].length,
                });
            }
            for (let i = 0; i < markers.length; i++) {
                const start = markers[i]!.contentStart;
                const end = i + 1 < markers.length ? markers[i + 1]!.start : line.length;
                const val = line.slice(start, end).trim();
                if (val && !map.has(markers[i]!.letter)) {
                    map.set(markers[i]!.letter, val);
                }
            }
            continue;
        }
        // Also handle inline options trailing a question stem ("Question 1. Happy: A. sad B. glad C. bored")
        const split = splitInlineOptions(line);
        if (split) {
            split.options.forEach((opt, idx) => {
                const letter = split.labels[idx]!.toUpperCase();
                if (opt.trim() && !map.has(letter)) map.set(letter, opt.trim());
            });
        }
    }
    return map;
}

/**
 * Map a source answer (e.g. "True", "T", "False", "F", "Not Given", "NG", option text, or a
 * matching column-B letter like "B" resolved to its source meaning "glad") to a valid letter
 * choice on a converted MCQ question.
 *
 * When `isCompromised` is true, NEVER blindly reuse the old letter without verifying its meaning!
 */
function mapSourceAnswerToConvertedMcq(
    sourceAnswer: string,
    question: ParsedQuestion,
    options?: {
        isCompromised?: boolean;
        originalCompromiseType?: string;
        sourceLetterMeanings?: Map<string, string>;
    },
): string | null {
    const opts = (question.options || []).filter(o => o.trim().length > 0);
    if (opts.length === 0) return null;

    const validLetters = getValidOptionLetters(question);
    const trimmed = sourceAnswer.trim();

    // Resolve meaning if this is a compromised section with a letter key (e.g. matching "1. B" -> "glad", or T/F "2. F" -> "false")
    let candidateText = trimmed;
    if (options?.isCompromised && /^[A-H]$/i.test(trimmed)) {
        const letter = trimmed.toUpperCase();
        const resolved = options.sourceLetterMeanings?.get(letter);
        if (resolved) {
            candidateText = resolved;
        } else if (
            letter === 'F' &&
            (options.originalCompromiseType === 'true-false' ||
                opts.some(o => normalizeAnswerToken(o) === 'false'))
        ) {
            candidateText = 'false';
        } else {
            // Cannot verify what letter meant in original matching/converted section — do NOT guess!
            return null;
        }
    } else if (!options?.isCompromised && /^[A-H]$/i.test(trimmed)) {
        const upper = trimmed.toUpperCase();
        if (validLetters.includes(upper)) return upper;
        if (isFalseAliasAnswerForQuestion(upper, question)) {
            candidateText = 'false';
        } else {
            return null;
        }
    }

    const normSource = normalizeAnswerToken(candidateText);
    const aliases = new Set<string>([normSource]);
    if (normSource === 't' || normSource === 'đúng' || normSource === 'dung') aliases.add('true');
    if (normSource === 'f' || normSource === 'sai') aliases.add('false');
    if (normSource === 'ng' || normSource === 'not stated') aliases.add('not given');

    for (let idx = 0; idx < opts.length; idx++) {
        const normOpt = normalizeAnswerToken(opts[idx]!);
        if (aliases.has(normOpt)) {
            return validLetters[idx]!;
        }
    }

    return null;
}

// ── Main Orchestrator ─────────────────────────────────────────

export async function parseThcsText(
    rawText: string,
    onProgress?: (progress: ParseProgress) => void,
): Promise<Result<ParsedTest>> {
    try {
        const parseStart = Date.now();
        const warnings: ParseWarning[] = [];

        // ── Stage 1: Gate & Pre-Clean ──
        onProgress?.({ stage: 'extracting', percent: 5, message: 'Cleaning text...' });
        const cleaned = preCleanText(rawText);

        if (!isStep0Output(cleaned)) {
            return {
                success: false,
                error: "This text doesn't appear to be Step 0 output. Please use the Copy Prompt button in the test creation wizard to get the extraction prompt, paste it into Gemini or ChatGPT along with your test images, then paste the AI's output here.",
            };
        }

        if (cleaned.trim().length < 50) {
            return { success: false, error: 'Text too short to parse. Please paste the full test content.' };
        }

        // ── Stage 2 & 3: Deterministic Parse + Type Classification ──
        onProgress?.({ stage: 'parsing', percent: 25, message: 'Parsing structure...' });
        let parsed: ParsedStructure = parseThcsStructure(cleaned, true);
        // Single source of truth: sourceAnswerKey uses the block parser's context-aware answer-key boundary
        const sourceAnswerKey: Record<number, string> = { ...parsed.answerKey };
        const retrySession = createRetrySession();

        onProgress?.({ stage: 'classifying', percent: 40, message: 'Classifying question types...' });
        classifyQuestionTypes(parsed.sections);
        reclassifyByContent(parsed.sections);

        // ── Stage 4: Structural Audit → Targeted AI Steps (ONLY if needed) ──
        let audit = auditParsedTest(parsed, cleaned);
        const initialDefectCodes = audit.defects.map(d => d.code);
        let repairAttempted = false;
        let wasRepaired = false;

        // 4a. Compromise Step FIRST — runs ONLY for untagged unsupported sections
        // (e.g., untagged True/False has 0 options by design and must be converted, not "repaired" as broken MCQ)
        let compromiseResult: CompromiseResult | null = null;
        const compromisedQuestionNumbers = new Set<number>();
        const compromisedSectionIndices = new Set<number>();
        const compromiseOriginTypeByQuestion = new Map<number, string>();
        const sourceLetterMeaningsByQuestion = new Map<number, Map<string, string>>();
        const rawTextFallbackSectionIndices = new Set<number>();

        if (audit.unsupportedSections.length > 0) {
            onProgress?.({ stage: 'ai-polish', percent: 55, message: 'Converting unsupported sections...' });

            const textLines = parsed.lines;
            const sectionTexts = new Map<number, string>();
            for (const entry of audit.unsupportedSections) {
                const sec = parsed.sections[entry.sectionIndex];
                if (sec) {
                    sectionTexts.set(
                        entry.sectionIndex,
                        textLines.slice(sec.startLine, sec.endLine + 1).join('\n'),
                    );
                }
            }

            compromiseResult = await executeCompromiseStep(
                audit.unsupportedSections,
                cleaned,
                rawText,
                retrySession,
                (system, prompt, step) => callStepAI(prompt, system, step),
                sectionTexts,
            );

            // Apply converted sections IN-PLACE (no raw-text splicing, no whole-document reparse!)
            for (const cs of compromiseResult.compromisedSections) {
                const origSec = parsed.sections[cs.sectionIndex];
                if (!origSec) continue;

                if (cs.convertedType !== 'raw-text-fallback' && cs.convertedSection) {
                    compromisedSectionIndices.add(cs.sectionIndex);
                    const origText = sectionTexts.get(cs.sectionIndex) || '';
                    const sectionMeanings = extractSourceLetterMeanings(origText);
                    for (const q of origSec.questions) {
                        compromisedQuestionNumbers.add(q.questionNumber);
                        compromiseOriginTypeByQuestion.set(q.questionNumber, cs.originalType);
                        sourceLetterMeaningsByQuestion.set(q.questionNumber, extractSourceLetterMeanings(origText, q));
                    }
                    const nextSec = cs.convertedSection;
                    nextSec.startLine = origSec.startLine;
                    nextSec.endLine = origSec.endLine;
                    for (const q of nextSec.questions) {
                        compromisedQuestionNumbers.add(q.questionNumber);
                        if (!compromiseOriginTypeByQuestion.has(q.questionNumber)) {
                            compromiseOriginTypeByQuestion.set(q.questionNumber, cs.originalType);
                        }
                        if (!sourceLetterMeaningsByQuestion.has(q.questionNumber)) {
                            sourceLetterMeaningsByQuestion.set(q.questionNumber, sectionMeanings);
                        }
                    }
                    parsed.sections[cs.sectionIndex] = nextSec;
                } else if (cs.convertedType === 'raw-text-fallback') {
                    rawTextFallbackSectionIndices.add(cs.sectionIndex);
                    origSec.detectedType = 'raw-text-fallback';
                    for (const q of origSec.questions) q.type = 'raw-text-fallback';
                }
            }
        }

        // Snapshot invalid original MCQ keys BEFORE repair so relabeling can never assign a new meaning to an invalid key
        const skippedIndices = new Set((compromiseResult?.skippedSections ?? []).map(s => s.sectionIndex));
        const frozenSectionIndices = new Set<number>([...skippedIndices, ...rawTextFallbackSectionIndices]);
        const lockedSectionIndices = new Set<number>([...frozenSectionIndices, ...compromisedSectionIndices]);
        const invalidOriginalSourceKeys = new Set<number>();
        parsed.sections.forEach((sec, secIdx) => {
            if (frozenSectionIndices.has(secIdx) || !MCQ_TYPES.has(sec.detectedType)) return;
            for (const q of sec.questions) {
                if (compromisedQuestionNumbers.has(q.questionNumber)) continue;
                const rawAns = sourceAnswerKey[q.questionNumber]?.trim().toUpperCase();
                if (rawAns && /^[A-H]$/.test(rawAns)) {
                    const origLabels = getValidOptionLetters(q);
                    if (origLabels.length >= 2 && !origLabels.includes(rawAns) && !isFalseAliasAnswerForQuestion(rawAns, q)) {
                        invalidOriginalSourceKeys.add(q.questionNumber);
                    }
                }
            }
        });

        // 4b. Targeted AI Repair — runs ONLY for remaining repairable structural defects on unlocked sections
        audit = auditParsedTest(parsed, cleaned, frozenSectionIndices);
        const hasRepairableDefects = audit.defects.some(
            d => d.code !== 'OUT_OF_RANGE_ANSWER' && d.code !== 'DUPLICATE_QUESTION_NUMBERS',
        );
        if (hasRepairableDefects) {
            repairAttempted = true;
            onProgress?.({ stage: 'ai-polish', percent: 70, message: 'Repairing formatting issues with AI...' });

            const repairResult = await executeTargetedRepair(
                cleaned,
                parsed,
                audit,
                (system, prompt, step) => callStepAI(prompt, system, step),
                frozenSectionIndices,
                lockedSectionIndices,
                retrySession,
            );

            parsed = repairResult.parsed;
            audit = repairResult.audit;
            wasRepaired = repairResult.wasRepaired;
        }

        // ── Stage 5: Restore Authoritative Source Answer Key ──
        let restoredAnswers = 0;
        const stage5OutOfRangeDefects: StructuralDefect[] = [];
        const invalidClearedQuestions: number[] = [];

        // Detect duplicate question numbers across sections so one scalar key is NEVER cross-bound ambiguously
        const questionNumCounts = new Map<number, number>();
        for (const section of parsed.sections) {
            for (const q of section.questions) {
                questionNumCounts.set(q.questionNumber, (questionNumCounts.get(q.questionNumber) ?? 0) + 1);
            }
        }
        const duplicateQuestionNumbers = new Set<number>(
            [...questionNumCounts.entries()].filter(([, c]) => c > 1).map(([num]) => num),
        );

        const questionByNumber = new Map<number, { section: ParsedSection; sectionIndex: number; question: ParsedQuestion }>();
        parsed.sections.forEach((section, sectionIndex) => {
            for (const q of section.questions) {
                if (duplicateQuestionNumbers.has(q.questionNumber)) {
                    q.correctAnswer = '';
                    delete parsed.answerKey[q.questionNumber];
                    continue;
                }
                questionByNumber.set(q.questionNumber, { section, sectionIndex, question: q });
            }
        });

        if (duplicateQuestionNumbers.size > 0) {
            const sortedDups = [...duplicateQuestionNumbers].sort((a, b) => a - b);
            warnings.push({
                type: 'duplicate-question-numbers',
                message: `Duplicate question number(s) (${sortedDups.join(', ')}) appeared in multiple sections; answer keys for those questions were left blank for manual review.`,
            });
        }

        for (const [qNumStr, rawSourceAnswer] of Object.entries(sourceAnswerKey)) {
            const qNum = Number(qNumStr);
            if (duplicateQuestionNumbers.has(qNum)) continue;
            const target = questionByNumber.get(qNum);
            const isMcqTarget = Boolean(target && MCQ_TYPES.has(target.section.detectedType));

            if (target && isMcqTarget) {
                const isCompromised = compromisedQuestionNumbers.has(qNum);
                const wasInvalidOriginally = !isCompromised && invalidOriginalSourceKeys.has(qNum);
                const mappedLetter = wasInvalidOriginally
                    ? null
                    : mapSourceAnswerToConvertedMcq(rawSourceAnswer, target.question, {
                        isCompromised,
                        originalCompromiseType: compromiseOriginTypeByQuestion.get(qNum),
                        sourceLetterMeanings: sourceLetterMeaningsByQuestion.get(qNum),
                    });

                if (mappedLetter) {
                    if (!isCompromised && parsed.answerKey[qNum] !== mappedLetter) restoredAnswers++;
                    parsed.answerKey[qNum] = mappedLetter;
                    target.question.correctAnswer = mappedLetter;
                } else {
                    // Clear invalid/unmappable MCQ key while keeping the structured question editable for the Answer Key step
                    delete parsed.answerKey[qNum];
                    target.question.correctAnswer = '';
                    if (!isCompromised && !frozenSectionIndices.has(target.sectionIndex)) {
                        invalidClearedQuestions.push(qNum);
                        const alreadyFlagged = stage5OutOfRangeDefects.some(
                            d => d.code === 'OUT_OF_RANGE_ANSWER' && d.sectionIndex === target.sectionIndex,
                        );
                        if (!alreadyFlagged) {
                            stage5OutOfRangeDefects.push({
                                code: 'OUT_OF_RANGE_ANSWER',
                                sectionIndex: target.sectionIndex,
                                questionNumbers: [qNum],
                                message: `Section "${target.section.name}" has answer key "${rawSourceAnswer}" outside available options for Question ${qNum}.`,
                            });
                        }
                    }
                }
                continue;
            }

            // Compromised non-MCQ target (e.g. matching-alt -> verb-form): resolve single-letter key
            // via sourceLetterMeanings, or clear it so a bare column letter like "B" never grades a fill-in question!
            if (target && compromisedQuestionNumbers.has(qNum) && /^[A-H]$/i.test(rawSourceAnswer.trim())) {
                const resolved = sourceLetterMeaningsByQuestion.get(qNum)?.get(rawSourceAnswer.trim().toUpperCase());
                if (resolved) {
                    parsed.answerKey[qNum] = resolved;
                    target.question.correctAnswer = resolved;
                } else {
                    delete parsed.answerKey[qNum];
                    target.question.correctAnswer = '';
                }
                continue;
            }

            if (parsed.answerKey[qNum] !== rawSourceAnswer) restoredAnswers++;
            parsed.answerKey[qNum] = rawSourceAnswer;
            if (target) {
                target.question.correctAnswer = rawSourceAnswer;
            }
        }

        if (invalidClearedQuestions.length > 0) {
            const sortedInvalid = [...new Set(invalidClearedQuestions)].sort((a, b) => a - b);
            warnings.push({
                type: 'invalid-answer-key',
                message: `Cleared invalid answer key(s) for Question ${sortedInvalid.join(', ')} (outside available options). Review in the Answer Key step.`,
            });
        }

        if (restoredAnswers > 0) {
            warnings.push({
                type: 'answer-key-restored',
                message: `AI formatting lost or changed ${restoredAnswers} answer(s); restored them from the original answer key.`,
            });
        }

        for (const section of parsed.sections) {
            for (const q of section.questions) {
                if (duplicateQuestionNumbers.has(q.questionNumber)) continue;
                if (!q.correctAnswer && parsed.answerKey[q.questionNumber]) {
                    q.correctAnswer = parsed.answerKey[q.questionNumber];
                }
            }
        }

        // Recompute final structural audit AFTER Stage 5 answer mapping so stale pre-mapping defects
        // (e.g. True/False key "2. F" before mapping to "B") never falsely flag a cleanly converted section.
        const finalAudit = auditParsedTest(parsed, cleaned, frozenSectionIndices);
        for (const defect of stage5OutOfRangeDefects) {
            const exists = finalAudit.defects.some(
                d => d.code === defect.code && d.sectionIndex === defect.sectionIndex,
            );
            if (!exists) finalAudit.defects.push(defect);
        }
        audit = finalAudit;

        const totalQuestions = parsed.sections.reduce((sum, s) => sum + s.questions.length, 0);
        if (totalQuestions === 0) {
            return { success: false, error: 'No questions could be parsed from the text. Please check the text format.' };
        }

        // 5b. AI Answer Inference — runs ONLY when no source answer key existed (skipping frozen/Listening sections)
        const countAnsweredQuestions = () =>
            parsed.sections.reduce(
                (sum, s) => sum + s.questions.filter(q => (q.correctAnswer || '').trim().length > 0).length,
                0,
            );
        let answeredCount = countAnsweredQuestions();
        let inferredAnswerCount = 0;

        if (answeredCount === 0 && Object.keys(sourceAnswerKey).length === 0) {
            onProgress?.({ stage: 'ai-polish', percent: 85, message: 'No answer key found — inferring answers with AI...' });
            const inferableSections = parsed.sections.filter((_, idx) => !frozenSectionIndices.has(idx));
            const inferResult = await executeAnswerInferenceWithChain(
                inferableSections,
                (system, prompt, step) => callStepAI(prompt, system, step),
                retrySession,
            );
            inferredAnswerCount = inferResult.totalInferred;

            for (const inferred of inferResult.answers) {
                if (duplicateQuestionNumbers.has(inferred.questionNumber)) continue;
                if (!parsed.answerKey[inferred.questionNumber]) {
                    parsed.answerKey[inferred.questionNumber] = inferred.answer;
                }
                for (const section of parsed.sections) {
                    for (const q of section.questions) {
                        if (q.questionNumber === inferred.questionNumber && !q.correctAnswer) {
                            q.correctAnswer = inferred.answer;
                        }
                    }
                }
            }

            answeredCount = countAnsweredQuestions();
            if (inferredAnswerCount > 0) {
                warnings.push({
                    type: 'missing-answer',
                    message: `No answer key found in the original text. AI inferred ${inferredAnswerCount}/${inferResult.totalAttempted} answers — please verify in the editor.`,
                });
            } else {
                warnings.push({
                    type: 'missing-answer',
                    message: 'No answer key found and AI could not infer answers. You can add answers manually in the editor.',
                });
            }
        } else if (answeredCount < totalQuestions) {
            warnings.push({
                type: 'missing-answer',
                message: `${totalQuestions - answeredCount} question(s) are missing answer keys. Review in editor.`,
            });
        }

        if (compromiseResult) {
            for (const skip of compromiseResult.skippedSections) {
                warnings.push({ type: 'skipped-section', message: skip.reason });
            }
            for (const comp of compromiseResult.compromisedSections) {
                warnings.push({
                    type: 'compromised-section',
                    message: `[COMPROMISED: ${comp.originalType} -> ${comp.convertedType}] Section ${comp.sectionIndex + 1}`,
                });
            }
        }

        const overallConfidence = Math.round(
            parsed.sections.reduce((sum, s) => sum + s.typeConfidence, 0) / Math.max(parsed.sections.length, 1),
        );

        const result: ParsedTest = {
            metadata: parsed.metadata,
            sections: parsed.sections,
            answerKey: parsed.answerKey,
            warnings,
            overallConfidence,
            _pipelineDebug: {
                pipeline: 'v3-parser-first',
                defectsFound: initialDefectCodes,
                unresolvedDefects: audit.defects,
                repairAttempted,
                wasRepaired,
                compromisedSections: compromiseResult?.compromisedSections || [],
                skippedSections: compromiseResult?.skippedSections || [],
                hasInferredAnswers: inferredAnswerCount > 0,
                inferredAnswerCount,
                parseDurationMs: Date.now() - parseStart,
            },
        };

        onProgress?.({ stage: 'done', percent: 100, message: `Done! ${totalQuestions} questions, ${answeredCount} answers.` });
        return { success: true, data: result };
    } catch (error) {
        console.error('[parseThcsText] Pipeline error:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Text parsing failed',
        };
    }
}

// ── Unified Plain-Text AI Provider Routing ────────────────────

async function callStepAI(
    prompt: string,
    systemMessage: string,
    step: RetryStep,
): Promise<string | null> {
    if (step.provider === 'gemini') {
        return callGeminiDirectPlainText(prompt, systemMessage, step.model, step.temperature);
    }
    if (step.provider === 'cloudflare') {
        return callCloudflareDirectPlainText(prompt, systemMessage, step.temperature);
    }
    return callGroqDirectPlainText(prompt, systemMessage, step.model, step.temperature);
}

async function callCloudflareDirectPlainText(
    prompt: string,
    systemMessage: string,
    temperature = 0.1,
): Promise<string | null> {
    try {
        const baseUrl = import.meta.env.VITE_THCS_GEMMA_WORKER_URL?.trim().replace(/\/+$/, '');
        if (!baseUrl) return null;
        const { getAuth } = await import('firebase/auth');
        const user = getAuth().currentUser;
        if (!user) return null;
        const response = await fetch(`${baseUrl}/thcs/gemma`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${await user.getIdToken()}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ prompt, systemMessage, temperature }),
            signal: AbortSignal.timeout(90_000),
        });
        if (!response.ok) {
            console.warn(`[callCloudflareDirectPlainText] Cloudflare unavailable (${response.status})`);
            return null;
        }
        const result = await response.json() as { text?: unknown };
        return typeof result.text === 'string' && result.text.trim().length >= 3 ? result.text : null;
    } catch (error) {
        console.warn('[callCloudflareDirectPlainText] Failed:', error);
        return null;
    }
}

async function callGroqDirectPlainText(
    prompt: string,
    systemMessage = 'You are a text restructuring assistant for Vietnamese English tests.',
    model = THCS_GROQ_MODEL,
    temperature = 0.1,
): Promise<string | null> {
    try {
        const { default: Groq } = await import('../ai/browser-provider-clients');
        const { getActiveKeyIds } = await import('../api-keys.service');
        const { benchKey, filterBenchedKeys } = await import('../key-cooldown.service');

        const allKeys = await getActiveKeyIds('groq');
        if (allKeys.length === 0) return null;

        const keys = filterBenchedKeys(allKeys, 'groq');
        if (keys.length === 0) return null;

        const outputBudgets = [4096, 2048, 1024];
        for (let i = 0; i < keys.length; i++) {
            const client = new Groq({ apiKey: keys[i] });
            for (const maxTokens of outputBudgets) {
                try {
                    const completion = await client.chat.completions.create({
                        model,
                        messages: [
                            { role: 'system', content: systemMessage },
                            { role: 'user', content: prompt },
                        ],
                        temperature,
                        max_tokens: maxTokens,
                        reasoning_effort: 'none',
                    });
                    const text = completion.choices[0]?.message?.content;
                    if (completion.choices[0]?.finish_reason === 'length') {
                        console.warn('[callGroqDirectPlainText] Truncated Groq response — falling back');
                        return null;
                    }
                    if (text && text.trim().length >= 3) {
                        return text;
                    }
                    break;
                } catch (err) {
                    const msg = err instanceof Error ? err.message : String(err);
                    if (msg.includes('model_not_found')) return null;

                    const limit = Number(msg.match(/\bLimit:?\s*([\d,]+)/i)?.[1]?.replaceAll(',', ''));
                    const requested = Number(msg.match(/\bRequested:?\s*([\d,]+)/i)?.[1]?.replaceAll(',', ''));
                    if (/\b413\b/.test(msg) || (/input tokens per minute|\bITPM\b/i.test(msg) && requested > limit)) {
                        return null;
                    }
                    const oversized =
                        /request too large|reduce your message size/i.test(msg) ||
                        (/tokens per minute|\btpm\b/i.test(msg) && Number.isFinite(limit) && Number.isFinite(requested) && requested > limit);
                    if (oversized) {
                        if (maxTokens === outputBudgets[outputBudgets.length - 1]) return null;
                        continue;
                    }
                    if (msg.includes('429') || msg.includes('rate limit')) {
                        benchKey(keys[i]!, 'groq', msg);
                    }
                    break;
                }
            }
        }
        return null;
    } catch (err) {
        console.warn('[callGroqDirectPlainText] Failed:', err);
        return null;
    }
}

async function callGeminiDirectPlainText(
    prompt: string,
    systemMessage = 'You are a text restructuring assistant for Vietnamese English tests.',
    model = 'gemini-3.5-flash-lite',
    temperature = 0.1,
): Promise<string | null> {
    try {
        const rotationResult = await executeGeminiWithKeyRotation<string>({
            callerName: 'THCSDocumentParser',
            benchedKeysError: ({ totalConfiguredKeys }) =>
                `All ${totalConfiguredKeys} key(s) are benched — skipping Gemini`,
            exhaustedError: 'All Gemini keys exhausted',
            attempt: async ({ key, GoogleGenerativeAI }) => {
                const genAI = new GoogleGenerativeAI(key);
                const genModel = genAI.getGenerativeModel({
                    model,
                    systemInstruction: systemMessage,
                    generationConfig: { temperature },
                });
                const result = await genModel.generateContent(prompt);
                const finishReason = result.response.candidates?.[0]?.finishReason;
                if (finishReason === 'MAX_TOKENS') {
                    console.warn('[callGeminiDirectPlainText] Truncated Gemini response (MAX_TOKENS) — rejecting');
                    return { status: 'continue' };
                }
                const text = result.response.text();
                if (text && text.trim().length >= 3) {
                    return { status: 'success', value: text };
                }
                return { status: 'continue' };
            },
        });

        return rotationResult.success ? (rotationResult.value ?? null) : null;
    } catch (err) {
        console.warn('[callGeminiDirectPlainText] Failed:', err);
        return null;
    }
}
