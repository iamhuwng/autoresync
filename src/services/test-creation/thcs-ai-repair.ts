/**
 * THCS Targeted AI Repair
 *
 * Runs ONLY when deterministic parsing + classification leaves concrete repairable structural
 * defects (e.g., missing questions, broken MCQ options, non-contiguous option labels, missing PASSAGE:).
 *
 * Key properties:
 * - Zero calls on clean Step 0 input.
 * - Section-scoped defects are parsed in ISOLATION and swapped into `sections[i]` IN-PLACE.
 * - Global recovery (MISSING_SOURCE_QUESTIONS) merges ONLY recovered questions into unlocked
 *   sections while preserving locked (skipped/fallback/converted) sections, unaffected section
 *   objects, original metadata, and source-only answer keys.
 * - Shares `executeFirstValidCandidate` with Compromise and Answer Inference so provider errors
 *   or invalid candidates cleanly fall back through `REPAIR_CHAIN` (Groq -> Cloudflare -> Gemini).
 */

import { parseThcsStructure, isAnswerKeyHeader } from './thcs-block-parser';
import type { ParsedSection, ParsedStructure } from './thcs-block-parser';
import { classifyQuestionTypes, reclassifyByContent } from './thcs-type-classifier';
import {
    auditSection,
    auditParsedTest,
    validateSectionFidelity,
    isSectionRepairAcceptable,
} from './thcs-structural-audit';
import type { StructuralAuditReport, StructuralDefect, StructuralDefectCode } from './thcs-structural-audit';
import {
    REPAIR_CHAIN,
    createRetrySession,
    executeFirstValidCandidate,
} from './thcs-retry-manager';
import type { RetrySession, RetryStep } from './thcs-retry-manager';

export type RepairStepCallAI = (systemMessage: string, prompt: string, step: RetryStep) => Promise<string | null>;

export interface TargetedRepairResult {
    repairedText: string;
    parsed: ParsedStructure;
    audit: StructuralAuditReport;
    wasRepaired: boolean;
    attemptedScopes: string[];
    notes: string[];
}

const NON_REPAIRABLE_DEFECT_CODES: ReadonlySet<StructuralDefectCode> = new Set([
    'OUT_OF_RANGE_ANSWER',
    'DUPLICATE_QUESTION_NUMBERS',
]);

const REPAIR_SYSTEM_MESSAGE =
    'You are a strict formatting repair assistant for Vietnamese THCS/THPT English tests. Fix ONLY the structural formatting issues listed without altering content, answers, or [TYPE: ...] tags. Return plain text only.';

function buildSectionRepairPrompt(sectionSlice: string, defects: StructuralDefect[]): string {
    const defectLines = defects.map((d, idx) => `${idx + 1}. [${d.code}] ${d.message}`).join('\n');
    return `Repair ONLY the formatting defects in this Vietnamese English test section so it follows Step 0 plain-text grammar.

=== DEFECTS TO FIX ===
${defectLines}

=== REQUIRED STEP 0 GRAMMAR ===
- Keep the exact section header and any [TYPE: ...] tag UNCHANGED (do NOT remove, split, or merge sections).
- Put reading passage text after a line containing only "PASSAGE:" and before the first "Question N.".
- Start every question on its own line: "Question N. <question text>" (keep original question numbers and wording verbatim).
- Put every MCQ option on its own line with contiguous labels: "A. ...", "B. ...", "C. ...", "D. ...".
- Preserve all markers (**bold**, __underline__, {{braces}}, [WORD BANK: ...], [Figure: ...]) and all Vietnamese diacritics verbatim.
- Do NOT invent, rewrite, or drop questions, options, or passages; output plain text only with no markdown code fences.

=== SECTION TEXT ===
${sectionSlice}`;
}

function buildDocumentRepairPrompt(cleanedText: string, defects: StructuralDefect[]): string {
    const defectLines = defects.map((d, idx) => `${idx + 1}. [${d.code}] ${d.message}`).join('\n');
    return `Repair ONLY the formatting defects in this Vietnamese English test document so it follows Step 0 plain-text grammar.

=== DEFECTS TO FIX ===
${defectLines}

=== REQUIRED STEP 0 GRAMMAR ===
- Keep metadata lines (TITLE:, GRADE:, DURATION:, EXAM TYPE:) and every [TYPE: ...] tag UNCHANGED.
- Keep the exact same section structure — do NOT add, remove, or reorder sections.
- Start every reading passage with a standalone "PASSAGE:" line before its questions.
- Start every question on its own line: "Question N. <text>" (preserve all original question numbers and wording verbatim).
- Put every MCQ option on its own line with contiguous labels: "A. ...", "B. ...", "C. ...", "D. ...".
- Do NOT invent or change answers.
- Preserve all markers (**bold**, __underline__, {{braces}}, [WORD BANK: ...], [Figure: ...]) and all Vietnamese diacritics verbatim.
- Output plain text only, with no markdown code fences and no commentary.

=== DOCUMENT TEXT ===
${cleanedText}`;
}

function stripCodeFences(raw: string): string {
    return raw.trim().replace(/^```[a-z0-9_-]*\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
}

function containsAnswerKeyHeader(text: string): boolean {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
        if (isAnswerKeyHeader(lines, i)) return true;
    }
    return false;
}

/** Reset question answers strictly to the authoritative `sourceAnswerKey` (never adopt AI-invented answers). */
function syncSectionAnswersFromSource(section: ParsedSection, sourceAnswerKey: Record<number, string>): void {
    for (const q of section.questions) {
        q.correctAnswer = sourceAnswerKey[q.questionNumber] || '';
    }
}

/** True when a reading section slice has non-instruction prose before its first question that repair could mark as PASSAGE:. */
function hasRescuablePassageProse(sectionSlice: string): boolean {
    const lines = sectionSlice.split('\n').slice(1); // skip section header
    const preQuestionLines: string[] = [];
    for (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        if (/^(?:Question|C[aâ]u|Q\.?)\s*\d+\s*[.):]/i.test(line)) break;
        preQuestionLines.push(line);
    }
    if (preQuestionLines.length === 0) return false;
    // Single short instruction line (e.g. "Read the passage.") has no passage prose for AI to rescue without inventing;
    // a long single paragraph (>= 120 chars) is an unmarked reading passage that can be rescued.
    if (preQuestionLines.length === 1) return preQuestionLines[0]!.length >= 120;
    return preQuestionLines.slice(1).some(l => l.length >= 10);
}

/**
 * Attempt targeted AI repair for concrete repairable structural defects.
 * - Section-scoped defects replace `sections[i]` in-place without touching siblings.
 * - Global recovery preserves locked/unaffected sections, metadata, and source-only answer keys.
 */
export async function executeTargetedRepair(
    cleanedText: string,
    initialParsed: ParsedStructure,
    initialAudit: StructuralAuditReport,
    callStepAI: RepairStepCallAI,
    ignoredSectionIndices?: ReadonlySet<number>,
    lockedSectionIndices?: ReadonlySet<number>,
    retrySession: RetrySession = createRetrySession(),
): Promise<TargetedRepairResult> {
    let bestParsed = initialParsed;
    let bestAudit = initialAudit;
    let wasRepaired = false;
    const attemptedScopes: string[] = [];
    const notes: string[] = [];

    const repairableDefects = initialAudit.defects.filter(d => !NON_REPAIRABLE_DEFECT_CODES.has(d.code));
    if (repairableDefects.length === 0) {
        return { repairedText: cleanedText, parsed: bestParsed, audit: bestAudit, wasRepaired, attemptedScopes, notes };
    }

    const globalDefects = repairableDefects.filter(d => d.sectionIndex === undefined);
    const defectsBySection = new Map<number, StructuralDefect[]>();
    for (const defect of repairableDefects) {
        if (defect.sectionIndex === undefined) continue;
        if (ignoredSectionIndices?.has(defect.sectionIndex) || lockedSectionIndices?.has(defect.sectionIndex)) continue;
        const list = defectsBySection.get(defect.sectionIndex) ?? [];
        list.push(defect);
        defectsBySection.set(defect.sectionIndex, list);
    }

    // Strategy 1: Isolated in-place section repair (zero text-splicing, zero sibling reparsing!)
    if (globalDefects.length === 0 && defectsBySection.size > 0) {
        const updatedSections = [...bestParsed.sections];
        const sectionIndices = [...defectsBySection.keys()].sort((a, b) => a - b);

        for (const sectionIdx of sectionIndices) {
            const origSection = updatedSections[sectionIdx];
            const secDefects = defectsBySection.get(sectionIdx) ?? [];
            if (!origSection || secDefects.length === 0) continue;

            const slice = bestParsed.lines.slice(origSection.startLine, origSection.endLine + 1).join('\n');
            // Skip unfixable MISSING_READING_PASSAGE when there is no prose before Q1 to rescue without inventing
            if (
                secDefects.length === 1 &&
                secDefects[0]!.code === 'MISSING_READING_PASSAGE' &&
                !hasRescuablePassageProse(slice)
            ) {
                notes.push(`Section ${sectionIdx + 1} skipped: no prose before Question 1 to rescue as PASSAGE.`);
                continue;
            }
            const prompt = buildSectionRepairPrompt(slice, secDefects);
            const beforeSecDefects = auditSection(origSection, sectionIdx, bestParsed.answerKey);
            attemptedScopes.push(`section-${sectionIdx + 1}`);

            const accepted = await executeFirstValidCandidate<ParsedSection>(
                retrySession,
                REPAIR_CHAIN,
                async (step: RetryStep) => {
                    const rawReply = await callStepAI(REPAIR_SYSTEM_MESSAGE, prompt, step);
                    if (!rawReply) return null;

                    const cleanedReply = stripCodeFences(rawReply);
                    if (!cleanedReply || containsAnswerKeyHeader(cleanedReply)) {
                        notes.push(`Section ${sectionIdx + 1} (${step.provider}) rejected: empty or contains ANSWER KEY.`);
                        return null;
                    }

                    const candParsed = parseThcsStructure(cleanedReply, false);
                    classifyQuestionTypes(candParsed.sections);
                    reclassifyByContent(candParsed.sections);

                    if (candParsed.sections.length !== 1) {
                        notes.push(`Section ${sectionIdx + 1} (${step.provider}) rejected: returned ${candParsed.sections.length} sections.`);
                        return null;
                    }

                    const candSec = candParsed.sections[0]!;
                    if (origSection.name !== 'General' && candSec.name === 'General') {
                        notes.push(`Section ${sectionIdx + 1} (${step.provider}) rejected: omitted section header.`);
                        return null;
                    }

                    const afterSecDefects = auditSection(candSec, sectionIdx, bestParsed.answerKey);
                    const verdict = isSectionRepairAcceptable(
                        origSection,
                        candSec,
                        beforeSecDefects,
                        afterSecDefects,
                        bestParsed.answerKey,
                    );
                    if (!verdict.accepted) {
                        notes.push(`Section ${sectionIdx + 1} (${step.provider}) rejected: ${verdict.reason}`);
                        return null;
                    }

                    candSec.startLine = origSection.startLine;
                    candSec.endLine = origSection.endLine;
                    syncSectionAnswersFromSource(candSec, bestParsed.answerKey);
                    notes.push(`Section ${sectionIdx + 1} (${step.provider}) accepted: ${verdict.reason}`);
                    return candSec;
                },
            );

            if (accepted) {
                updatedSections[sectionIdx] = accepted;
                wasRepaired = true;
            }
        }

        if (wasRepaired) {
            bestParsed = { ...bestParsed, sections: updatedSections };
            bestAudit = auditParsedTest(bestParsed, cleanedText, ignoredSectionIndices);
            return { repairedText: cleanedText, parsed: bestParsed, audit: bestAudit, wasRepaired, attemptedScopes, notes };
        }
    }

    // Strategy 2: Safe missing-question recovery (preserves locked/unaffected sections, metadata, and source-only keys!)
    if (globalDefects.length > 0) {
        attemptedScopes.push('document');
        const prompt = buildDocumentRepairPrompt(cleanedText, repairableDefects);
        const missingSet = new Set(bestAudit.missingSourceQuestionNumbers);
        const allLocked = new Set<number>([
            ...(ignoredSectionIndices ?? []),
            ...(lockedSectionIndices ?? []),
        ]);

        const recovered = await executeFirstValidCandidate<{ parsed: ParsedStructure; audit: StructuralAuditReport }>(
            retrySession,
            REPAIR_CHAIN,
            async (step: RetryStep) => {
                const rawReply = await callStepAI(REPAIR_SYSTEM_MESSAGE, prompt, step);
                if (!rawReply) return null;

                const cleanedReply = stripCodeFences(rawReply);
                if (!cleanedReply) return null;

                const candParsed = parseThcsStructure(cleanedReply, false);
                classifyQuestionTypes(candParsed.sections);
                reclassifyByContent(candParsed.sections);
                if (candParsed.sections.length === 0) return null;

                let mergedSections: ParsedSection[];
                if (bestParsed.sections.length === 0) {
                    // Total parse failure recovery: keep source metadata & source-only answer key
                    mergedSections = candParsed.sections.map(sec => {
                        syncSectionAnswersFromSource(sec, bestParsed.answerKey);
                        return sec;
                    });
                } else {
                    // Require identical section count so locked/skipped section indices can NEVER shift
                    if (candParsed.sections.length !== bestParsed.sections.length) {
                        notes.push(`Document repair (${step.provider}) rejected: altered section count (${bestParsed.sections.length} -> ${candParsed.sections.length}).`);
                        return null;
                    }

                    mergedSections = [];
                    for (let i = 0; i < bestParsed.sections.length; i++) {
                        const origSec = bestParsed.sections[i]!;
                        const candSec = candParsed.sections[i]!;

                        // NEVER overwrite skipped, raw-text-fallback, or already-converted sections!
                        if (allLocked.has(i)) {
                            mergedSections.push(origSec);
                            continue;
                        }

                        const origNums = new Set(origSec.questions.map(q => q.questionNumber));
                        const recoveredMissingHere = candSec.questions.some(
                            q => missingSet.has(q.questionNumber) && !origNums.has(q.questionNumber),
                        );
                        const beforeDefects = auditSection(origSec, i, bestParsed.answerKey);
                        const afterDefects = auditSection(candSec, i, bestParsed.answerKey);
                        const reducedSecDefects = afterDefects.length < beforeDefects.length;

                        // Keep unaffected sections untouched by reference!
                        if (!recoveredMissingHere && !reducedSecDefects) {
                            mergedSections.push(origSec);
                            continue;
                        }

                        const fidelity = validateSectionFidelity(origSec, candSec, bestParsed.answerKey);
                        if (!fidelity.accepted) {
                            notes.push(`Document repair (${step.provider}) rejected section ${i + 1}: ${fidelity.reason}`);
                            return null;
                        }

                        candSec.startLine = origSec.startLine;
                        candSec.endLine = origSec.endLine;
                        syncSectionAnswersFromSource(candSec, bestParsed.answerKey);
                        mergedSections.push(candSec);
                    }
                }

                // Preserve authoritative source metadata, lines, answerKeyStartLine, and source-only answerKey!
                const mergedParsed: ParsedStructure = {
                    ...bestParsed,
                    sections: mergedSections,
                };
                const mergedAudit = auditParsedTest(mergedParsed, cleanedText, ignoredSectionIndices);

                const recoveredCount =
                    bestAudit.missingSourceQuestionNumbers.length - mergedAudit.missingSourceQuestionNumbers.length;
                const defectDelta = bestAudit.defects.length - mergedAudit.defects.length;

                if (recoveredCount > 0 || defectDelta > 0) {
                    notes.push(`Document repair (${step.provider}) accepted: recovered ${recoveredCount} question(s), defects ${bestAudit.defects.length} -> ${mergedAudit.defects.length}.`);
                    return { parsed: mergedParsed, audit: mergedAudit };
                }

                notes.push(`Document repair (${step.provider}) rejected: no missing questions recovered or defects reduced.`);
                return null;
            },
        );

        if (recovered) {
            bestParsed = recovered.parsed;
            bestAudit = recovered.audit;
            wasRepaired = true;
        }
    }

    return {
        repairedText: cleanedText,
        parsed: bestParsed,
        audit: bestAudit,
        wasRepaired,
        attemptedScopes,
        notes,
    };
}
