/**
 * Regression suite covering all 13 Sol-loop Round 1 findings:
 *  B1: Repair fidelity guard rejects stem/option/passage rewrites
 *  B2: Missing/duplicate option labels (A, C, D) caught by audit & import attention
 *  B3: Compromise validates converted structure + maps True/False keys to A-D letters
 *  B4: Canonical mcq-sign-notice PASSAGE: text preserved on draft imageCaption
 *  B5: Passage-only word-bank cloze derives questions & emits clean ___(1)___ in single pass
 *  S6: Multi-section repair rejects section-boundary merges and keeps slice offsets exact
 *  S7: "Part 1 of the plan was cancelled." inside PASSAGE: does not split section
 *  S8: Unresolved reading passage defects & skipped listening sections handled on Discard
 *  S9: Provider fallback continues when Groq returns an unchanged/rejected repair candidate
 *  S10: Untagged rewrite MCQ with 3 options or no answer key reclassifies to closest-meaning
 *  S11: Answer inference rejects option letters that do not exist on a question
 *  M12: [Figure: ...] above an optionless Question 2 attaches to Q2, not Q1
 *  M13: Lowercase rewrite keyword "(enough)" extracted and uppercased to "ENOUGH"
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

const probe = vi.hoisted(() => ({
    groqCreate: vi.fn(),
    geminiRotate: vi.fn(),
    cloudflareFetch: vi.fn(),
}));

vi.mock('../../ai/browser-provider-clients', () => ({
    default: class { chat = { completions: { create: probe.groqCreate } }; },
}));
vi.mock('../../../config/env.config', () => ({ getEnv: () => ({}) }));
vi.mock('../../api-keys.service', () => ({ getActiveKeyIds: async () => ['groq-key'] }));
vi.mock('../../key-cooldown.service', () => ({
    benchKey: vi.fn(),
    filterBenchedKeys: (keys: string[]) => keys,
}));
vi.mock('../../ai/gemini-key-rotation.service', () => ({ executeGeminiWithKeyRotation: probe.geminiRotate }));
vi.mock('firebase/auth', () => ({ getAuth: () => ({ currentUser: { getIdToken: async () => 'token' } }) }));

import { parseThcsStructure } from '../thcs-block-parser';
import { classifyQuestionTypes, reclassifyByContent } from '../thcs-type-classifier';
import { auditParsedTest, isRepairAcceptable } from '../thcs-structural-audit';
import { executeTargetedRepair } from '../thcs-ai-repair';
import { executeCompromiseStep } from '../thcs-compromise-step';
import { executeAnswerInference } from '../thcs-answer-inference';
import { createRetrySession } from '../thcs-retry-manager';
import { convertParsedToThcsDraft } from '../thcs-draft-converter';
import { classifyThcsImportAttention, resolveThcsImportAttention } from '../thcs-import-attention';
import { parseThcsText } from '../thcsDocumentParser.service';

beforeEach(() => {
    probe.groqCreate.mockReset();
    probe.geminiRotate.mockReset();
    probe.cloudflareFetch.mockReset();
    probe.cloudflareFetch.mockResolvedValue({ ok: false, status: 503 });
    vi.stubGlobal('fetch', probe.cloudflareFetch);
});

describe('Sol-loop Round 1 Regressions', () => {
    it('B1: rejects formatting repair that rewrites question stem or replaces options', () => {
        const source = [
            'TITLE: Test',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. She goes home.',
            'ANSWER KEY',
            '1. B',
        ].join('\n');

        const rewritten = [
            'TITLE: Test',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. The sky is green.',
            'A. red',
            'B. green',
            'C. blue',
            'D. yellow',
            'ANSWER KEY',
            '1. B',
        ].join('\n');

        const beforeParsed = parseThcsStructure(source);
        classifyQuestionTypes(beforeParsed.sections);
        const beforeAudit = auditParsedTest(beforeParsed, source);

        const afterParsed = parseThcsStructure(rewritten);
        classifyQuestionTypes(afterParsed.sections);
        const afterAudit = auditParsedTest(afterParsed, source);

        const verdict = isRepairAcceptable(
            { parsed: beforeParsed, audit: beforeAudit },
            { parsed: afterParsed, audit: afterAudit },
        );
        expect(verdict.accepted).toBe(false);
        expect(verdict.reason).toMatch(/stem (?:was rewritten|content|wording)/i);
    });

    it('B2: flags non-contiguous option labels (A, C, D) in audit and import attention', async () => {
        const source = [
            'TITLE: Missing Option Label Test',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. Pick one.',
            'A. one',
            'C. three',
            'D. four',
            'ANSWER KEY',
            '1. C',
        ].join('\n');

        const parsed = parseThcsStructure(source);
        classifyQuestionTypes(parsed.sections);
        expect(parsed.sections[0]!.questions[0]!.optionLabels).toEqual(['A', 'C', 'D']);

        const audit = auditParsedTest(parsed, source);
        expect(audit.defects.some(d => d.code === 'INVALID_OPTION_LABELS')).toBe(true);

        // If AI repair cannot fix it, import attention must block silent mis-grading
        probe.groqCreate.mockResolvedValue({ choices: [{ message: { content: 'unchanged' } }] });
        probe.geminiRotate.mockResolvedValue({ success: false, error: 'none' });
        const result = await parseThcsText(source);
        expect(result.success).toBe(true);
        if (!result.success) return;
        const issues = classifyThcsImportAttention(result.data, source);
        expect(issues.some(i => i.kind === 'unusable-structure' && i.sectionIndex === 0)).toBe(true);
    });

    it('B3: rejects arbitrary compromise prose and maps True/False answers to converted MCQ letters', async () => {
        // Part A: arbitrary prose rejected -> raw-text-fallback
        const badResult = await executeCompromiseStep(
            [{ type: 'matching', sectionIndex: 0, canCompromise: true }],
            'Match column A with B\nQuestion 1. Happy',
            'original',
            createRetrySession(),
            vi.fn().mockResolvedValue('Here is the converted test!'),
        );
        expect(badResult.compromisedSections[0]!.convertedType).toBe('raw-text-fallback');

        // Part B: True/False converted to MCQ maps source key "True" -> "A", "False" -> "B"
        const tfSource = [
            'TITLE: True False Exam',
            'GRADE: 8',
            'PART 1',
            'Read the passage and decide whether the statements are True or False.',
            'PASSAGE:',
            'The sky is blue in summer and the sea is warm.',
            'Question 1. The sky is blue.',
            'Question 2. The sea is frozen.',
            'ANSWER KEY',
            '1. True',
            '2. False',
        ].join('\n');

        const convertedSection = [
            'PART 1 [TYPE: reading-comprehension]',
            'Read the passage and choose the correct answer.',
            'PASSAGE:',
            'The sky is blue in summer and the sea is warm.',
            'Question 1. The sky is blue.',
            'A. True',
            'B. False',
            'C. Not Given',
            'D. Not stated',
            'Question 2. The sea is frozen.',
            'A. True',
            'B. False',
            'C. Not Given',
            'D. Not stated',
        ].join('\n');

        probe.groqCreate.mockResolvedValue({ choices: [{ message: { content: convertedSection } }] });
        const res = await parseThcsText(tfSource);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(res.data.sections[0]!.detectedType).toBe('reading-comprehension');
        expect(res.data.answerKey[1]).toBe('A');
        expect(res.data.answerKey[2]).toBe('B');
        expect(res.data.sections[0]!.questions[0]!.correctAnswer).toBe('A');
        expect(res.data.sections[0]!.questions[1]!.correctAnswer).toBe('B');
    });

    it('B4: preserves canonical mcq-sign-notice PASSAGE text on draft imageCaption', async () => {
        const signSource = [
            'TITLE: Sign Test',
            'GRADE: 9',
            'IV. SIGNS AND NOTICES [TYPE: mcq-sign-notice]',
            'Read the following sign and choose the correct answer.',
            'PASSAGE:',
            'NO PARKING — Violators will be towed',
            'Question 15. What does the sign mean?',
            'A. You can park here.',
            'B. You cannot park here.',
            'C. You can park here for a short time.',
            'D. Parking is free here.',
            'ANSWER KEY',
            '15. B',
        ].join('\n');

        const res = await parseThcsText(signSource);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(classifyThcsImportAttention(res.data, signSource)).toEqual([]);

        const draft = convertParsedToThcsDraft(res.data);
        expect(draft.sections[0]!.questions[0]!.imageCaption).toBe('NO PARKING — Violators will be towed');
    });

    it('B5: derives questions for passage-only word-bank cloze and emits clean ___(1)___ markers', async () => {
        const wbSource = [
            'TITLE: Word Bank Test',
            'GRADE: 9',
            'X. GAP FILLING [TYPE: reading-cloze-wordbank]',
            'Fill in each blank with ONE word from the box.',
            '[WORD BANK: pollution / resources / protect / harmful / benefits]',
            '',
            'PASSAGE:',
            'We should (1)______ the environment. Air (2)______ is very (3)______ to our health.',
            '',
            'ANSWER KEY',
            '1. protect',
            '2. pollution',
            '3. harmful',
        ].join('\n');

        const res = await parseThcsText(wbSource);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(probe.groqCreate).not.toHaveBeenCalled();
        expect(res.data.sections[0]!.questions).toHaveLength(3);
        expect(res.data.sections[0]!.questions.map(q => q.correctAnswer)).toEqual(['protect', 'pollution', 'harmful']);

        const draft = convertParsedToThcsDraft(res.data);
        const tpl = draft.sections[0]!.questions[0]!.passageTemplate;
        expect(tpl).toBe('We should ___(1)___ the environment. Air ___(2)___ is very ___(3)___ to our health.');
        expect(tpl).not.toContain('___(1)___(');
    });

    it('S6: rejects section-scoped repair that drops a section header and keeps multi-section offsets exact', async () => {
        const source = [
            'TITLE: Two Section Repair',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. He ______ football.',
            'PART 2 [TYPE: mcq-vocabulary]',
            'Choose the best word.',
            'Question 2. She is very ______.',
            'ANSWER KEY',
            '1. B',
            '2. A',
        ].join('\n');

        const parsed = parseThcsStructure(source);
        classifyQuestionTypes(parsed.sections);
        const audit = auditParsedTest(parsed, source);
        expect(audit.defects).toHaveLength(2);

        const seenSlices: string[] = [];
        const callStepAI = vi.fn().mockImplementation(async (_sys: string, prompt: string, step: { provider: string }) => {
            if (prompt.includes('PART 2')) {
                seenSlices.push('part2');
                if (step.provider === 'groq') {
                    // Bad reply that omits PART 2 header (would merge into PART 1!)
                    return 'Question 2. She is very ______.\nA. kind\nB. sad\nC. cold\nD. fast';
                }
                return 'PART 2 [TYPE: mcq-vocabulary]\nChoose the best word.\nQuestion 2. She is very ______.\nA. kind\nB. sad\nC. cold\nD. fast';
            }
            seenSlices.push('part1');
            expect(prompt).not.toContain('PART 2');
            return 'PART 1 [TYPE: mcq-grammar]\nChoose the best answer.\nQuestion 1. He ______ football.\nA. play\nB. plays\nC. playing\nD. played';
        });

        const repaired = await executeTargetedRepair(source, parsed, audit, callStepAI);
        expect(repaired.wasRepaired).toBe(true);
        expect(repaired.parsed.sections).toHaveLength(2);
        expect(repaired.audit.defects).toEqual([]);
        expect(seenSlices).toContain('part1');
        expect(seenSlices).toContain('part2');
    });

    it('S7: keeps "Part 1 of the plan was cancelled." inside PASSAGE without splitting section', async () => {
        const source = [
            'TITLE: Prose Part Test',
            'GRADE: 10',
            'PART 1 [TYPE: reading-comprehension]',
            'Read the passage and answer the questions.',
            'PASSAGE:',
            'Project Update',
            '',
            'Part 1 of the plan was cancelled.',
            'Everyone agreed to focus on the second stage.',
            '',
            'Question 1. What happened to the first part?',
            'A. It was cancelled.',
            'B. It was finished.',
            'C. It was delayed.',
            'D. It was expanded.',
            'ANSWER KEY',
            '1. A',
        ].join('\n');

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(res.data.sections).toHaveLength(1);
        expect(res.data.sections[0]!.detectedType).toBe('reading-comprehension');
        expect(res.data.sections[0]!.passageText).toContain('Part 1 of the plan was cancelled.');
    });

    it('S8: flags short missing-passage reading section and drops skipped listening section on Discard', async () => {
        const missingPassageSource = [
            'TITLE: Short Unmarked Reading',
            'GRADE: 9',
            'PART 1 [TYPE: reading-comprehension]',
            'Read the passage.',
            'The cat slept.',
            'Question 1. What did the cat do?',
            'A. Slept',
            'B. Ran',
            'C. Ate',
            'D. Jumped',
            'ANSWER KEY',
            '1. A',
        ].join('\n');

        probe.groqCreate.mockResolvedValue({ choices: [{ message: { content: 'not valid' } }] });
        probe.geminiRotate.mockResolvedValue({ success: false, error: 'none' });
        const r1 = await parseThcsText(missingPassageSource);
        expect(r1.success).toBe(true);
        if (!r1.success) return;
        const issues1 = classifyThcsImportAttention(r1.data, missingPassageSource);
        expect(issues1.some(i => i.sectionIndex === 0)).toBe(true);

        const listeningSource = [
            'TITLE: Mixed Listening Test',
            'GRADE: 9',
            'PART 1',
            'Listen to the recording and answer the questions.',
            'Question 1. Where does he live?',
            'A. Hanoi', 'B. Hue', 'C. Da Nang', 'D. Can Tho',
            'PART 2 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 2. She ______ here.',
            'A. live', 'B. lives', 'C. living', 'D. lived',
            'ANSWER KEY',
            '1. A',
            '2. B',
        ].join('\n');

        const r2 = await parseThcsText(listeningSource);
        expect(r2.success).toBe(true);
        if (!r2.success) return;
        const issues2 = classifyThcsImportAttention(r2.data, listeningSource);
        expect(issues2.some(i => i.kind === 'skipped-content' && i.sectionIndex === 0)).toBe(true);
        const discarded = resolveThcsImportAttention(r2.data, listeningSource, 'discard');
        expect(discarded.sections).toHaveLength(1);
        expect(discarded.sections[0]!.defaultQuestionType).toBe('mcq-grammar');
    });

    it('S9: escalates to Cloudflare/Gemini when Groq echoes defective source unchanged', async () => {
        const defective = [
            'TITLE: Provider Escalation Test',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. She ______ to school.',
            'ANSWER KEY',
            '1. B',
        ].join('\n');

        const fixedSlice = [
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. She ______ to school.',
            'A. go',
            'B. goes',
            'C. going',
            'D. gone',
        ].join('\n');

        // Groq returns unchanged defective text (rejected by isRepairAcceptable)
        probe.groqCreate.mockResolvedValue({ choices: [{ message: { content: defective } }] });
        // Gemini succeeds with valid repair
        probe.geminiRotate.mockResolvedValue({ success: true, value: fixedSlice });

        const res = await parseThcsText(defective);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(probe.groqCreate).toHaveBeenCalledOnce();
        expect(probe.geminiRotate).toHaveBeenCalledOnce();
        expect(res.data._pipelineDebug?.wasRepaired).toBe(true);
        expect(res.data.sections[0]!.questions[0]!.options).toEqual(['go', 'goes', 'going', 'gone']);
    });

    it('S10: reclassifies untagged rewrite MCQ with 3 options and no answer key to closest-meaning', () => {
        const source = [
            'TITLE: Rewrite MCQ',
            'GRADE: 9',
            'PART 1',
            'Rewrite each sentence.',
            'Question 1. She started working here in 2020.',
            'A. She has worked here since 2020.',
            'B. She worked here for 2020.',
            'C. She works here since 2020.',
        ].join('\n');

        const parsed = parseThcsStructure(source);
        classifyQuestionTypes(parsed.sections);
        reclassifyByContent(parsed.sections);
        expect(parsed.sections[0]!.detectedType).toBe('closest-meaning');
    });

    it('S11: rejects inferred answer letters that do not exist on a 2-option question', async () => {
        const sections = parseThcsStructure([
            'TITLE: Two Option Test',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. True or false?',
            'A. Yes',
            'B. No',
        ].join('\n')).sections;

        const inferred = await executeAnswerInference(
            sections,
            vi.fn().mockResolvedValue('1. D [HIGH]'),
        );
        expect(inferred.answers).toEqual([]);
        expect(inferred.totalInferred).toBe(0);
    });

    it('M12: attaches [Figure: ...] immediately above an optionless Question 2 to Q2, not Q1', () => {
        const parsed = parseThcsStructure([
            'TITLE: Figure Attachment',
            'GRADE: 9',
            'PART 1 [TYPE: verb-form]',
            'Supply the correct verb form.',
            'Question 1. She ______ (go) to school every day.',
            '[Figure: The school clock]',
            'Question 2. What time ______ (be) it now?',
            'ANSWER KEY',
            '1. goes',
            '2. is',
        ].join('\n'));

        expect(parsed.sections[0]!.questions[0]!.text).toBe('She ______ (go) to school every day.');
        expect(parsed.sections[0]!.questions[1]!.text).toContain('[Figure: The school clock]');
    });

    it('M13: extracts lowercase parenthesized rewrite keyword "(enough)" as "ENOUGH"', async () => {
        const source = [
            'TITLE: Keyword Rewrite',
            'GRADE: 9',
            'PART 1 [TYPE: sentence-rewrite-keyword]',
            'Rewrite using the word given.',
            'Question 37. He is too young to drive a car. (enough)',
            '=> He ...',
            'ANSWER KEY',
            '37. He is not old enough to drive a car.',
        ].join('\n');

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;
        const draft = convertParsedToThcsDraft(res.data);
        const q = draft.sections[0]!.questions[0]!;
        expect(q.keyword).toBe('ENOUGH');
        expect(q.originalSentence).toBe('He is too young to drive a car.');
        expect(q.sentenceStarter).toBe('He');
    });
});

describe('Sol-loop Round 2 Regressions', () => {
    it('R2-B1: rejects repair that reorders options or drops polarity word "not"', () => {
        const source = [
            'TITLE: Polarity and Order',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. Which of the following pets does not make a barking sound?',
            'A. cat',
            'C. dog',
            'D. bird',
            'ANSWER KEY',
            '1. A',
        ].join('\n');

        const beforeParsed = parseThcsStructure(source);
        classifyQuestionTypes(beforeParsed.sections);
        const beforeAudit = auditParsedTest(beforeParsed, source);

        // Attempt 1: reordered options so A becomes "dog"
        const reordered = source
            .replace('A. cat\nC. dog\nD. bird', 'A. dog\nB. bird\nC. cat');
        const p1 = parseThcsStructure(reordered);
        classifyQuestionTypes(p1.sections);
        expect(isRepairAcceptable(
            { parsed: beforeParsed, audit: beforeAudit },
            { parsed: p1, audit: auditParsedTest(p1, source) },
        ).accepted).toBe(false);

        // Attempt 2: dropped "not" from stem while fixing option labels
        const droppedNot = source
            .replace('does not make', 'does make')
            .replace('A. cat\nC. dog\nD. bird', 'A. cat\nB. dog\nC. bird');
        const p2 = parseThcsStructure(droppedNot);
        classifyQuestionTypes(p2.sections);
        const v2 = isRepairAcceptable(
            { parsed: beforeParsed, audit: beforeAudit },
            { parsed: p2, audit: auditParsedTest(p2, source) },
        );
        expect(v2.accepted).toBe(false);
        expect(v2.reason).toMatch(/polarity|stem wording/i);
    });

    it('R2-B2: detects duplicate inline option labels (C., C.) and 5th inline option (E.)', () => {
        const dupSource = [
            'TITLE: Inline Dups',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. Pick one: A. cat B. dog C. bird C. fish',
            'ANSWER KEY',
            '1. A',
        ].join('\n');

        const pDup = parseThcsStructure(dupSource);
        classifyQuestionTypes(pDup.sections);
        expect(pDup.sections[0]!.questions[0]!.optionLabels).toEqual(['A', 'B', 'C', 'C']);
        expect(auditParsedTest(pDup, dupSource).defects.some(d => d.code === 'INVALID_OPTION_LABELS')).toBe(true);

        const fiveSource = [
            'TITLE: Inline Five',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. Pick one: A. cat B. dog C. bird D. fish E. goat',
            'ANSWER KEY',
            '1. A',
        ].join('\n');

        const pFive = parseThcsStructure(fiveSource);
        classifyQuestionTypes(pFive.sections);
        expect(pFive.sections[0]!.questions[0]!.options).toHaveLength(5);
        expect(auditParsedTest(pFive, fiveSource).defects.some(d => d.code === 'TOO_MANY_OPTIONS')).toBe(true);
    });

    it('R2-B3: rejects multi-section or wrong-type/passage-dropping compromise replies so Discard targets Listening', async () => {
        const source = [
            'TITLE: Boundary Shift Test',
            'GRADE: 9',
            'PART 1',
            'Read the passage and decide whether the statements are True or False.',
            'PASSAGE:',
            'The earth orbits the sun once every year.',
            'Question 1. The earth orbits the sun.',
            'PART 2',
            'Listen to the audio and answer.',
            'Question 2. Where is Tom going?',
            'PART 3 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 3. She ______ home.',
            'A. go', 'B. goes', 'C. going', 'D. gone',
            'ANSWER KEY',
            '1. True',
            '2. A',
            '3. B',
        ].join('\n');

        // Reply tries to inject an extra section AND wrong type without passage -> MUST be rejected!
        const badMultiSectionReply = [
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. The earth orbits the sun.',
            'A. True', 'B. False', 'C. Not Given', 'D. Unknown',
            'PART 1B [TYPE: mcq-grammar]',
            'Question 99. Extra injected question.',
            'A. x', 'B. y', 'C. z', 'D. w',
        ].join('\n');

        probe.groqCreate.mockResolvedValue({ choices: [{ message: { content: badMultiSectionReply } }] });
        probe.geminiRotate.mockResolvedValue({ success: false, error: 'none' });

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;

        // PART 1 fell back to raw-text-fallback, PART 2 Listening stayed at index 1!
        expect(res.data.sections).toHaveLength(3);
        expect(res.data._pipelineDebug?.skippedSections[0]?.sectionIndex).toBe(1);

        const discarded = resolveThcsImportAttention(res.data, source, 'discard');
        // Both PART 1 (raw-text-fallback) and PART 2 (skipped Listening) removed; ONLY PART 3 Grammar survives!
        expect(discarded.sections).toHaveLength(1);
        expect(discarded.sections[0]!.defaultQuestionType).toBe('mcq-grammar');
    });

    it('R2-B4: resolves matching source letter meaning ("B. glad") to the converted option letter ("A")', async () => {
        const matchSource = [
            'TITLE: Matching Answer Map',
            'GRADE: 8',
            'PART 1',
            'Match column A with column B.',
            'Question 1. Happy',
            'A. sad',
            'B. glad',
            'C. bored',
            'ANSWER KEY',
            '1. B',
        ].join('\n');

        const converted = [
            'PART 1 [TYPE: mcq-vocabulary]',
            'Choose the best synonym.',
            'Question 1. The word "Happy" is closest in meaning to:',
            'A. glad',
            'B. sad',
            'C. bored',
            'D. tired',
        ].join('\n');

        probe.groqCreate.mockResolvedValue({ choices: [{ message: { content: converted } }] });
        const res = await parseThcsText(matchSource);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(res.data.answerKey[1]).toBe('A');
        expect(res.data.sections[0]!.questions[0]!.correctAnswer).toBe('A');
    });

    it('R2-B5: preserves __underline__ markup in word-bank passages and derives missing partial blanks', async () => {
        const source = [
            'TITLE: Word Bank Underline & Partial Q',
            'GRADE: 9',
            'PART 1 [TYPE: reading-cloze-wordbank]',
            'Fill in each blank from the box.',
            '[WORD BANK: cat / dog / bird]',
            'PASSAGE:',
            'Our __new pets__ are a (5)______ and a (6)______.',
            'Question 5.',
            'ANSWER KEY',
            '5. cat',
            '6. dog',
        ].join('\n');

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(res.data.sections[0]!.questions.map(q => q.questionNumber)).toEqual([5, 6]);
        expect(res.data.sections[0]!.questions.map(q => q.correctAnswer)).toEqual(['cat', 'dog']);

        const draft = convertParsedToThcsDraft(res.data);
        expect(draft.sections[0]!.questions[0]!.passageTemplate).toBe(
            'Our __new pets__ are a ___(1)___ and a ___(2)___.',
        );
    });

    it('R2-B6: adjacent untagged PART 2: Listening without blank line closes word-bank passage cleanly', async () => {
        const source = [
            'TITLE: Adjacent Untagged Section',
            'GRADE: 9',
            'PART 1 [TYPE: reading-cloze-wordbank]',
            'Fill in the blanks.',
            '[WORD BANK: cat / dog]',
            'PASSAGE:',
            'We have a (5)______ and a (6)______.',
            'PART 2: Listening',
            'Listen to the recording and answer.',
            'Question 7. What animal is mentioned?',
            'ANSWER KEY',
            '5. cat',
            '6. dog',
            '7. A',
        ].join('\n');

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(res.data.sections).toHaveLength(2);
        expect(res.data.sections[0]!.questions.map(q => q.questionNumber)).toEqual([5, 6]);
        expect(res.data.sections[1]!.questions.map(q => q.questionNumber)).toEqual([7]);
        expect(res.data._pipelineDebug?.skippedSections[0]?.sectionIndex).toBe(1);
    });

    it('R2-S1: skipped Listening section does not prevent valid repair of Part 1', async () => {
        const source = [
            'TITLE: Skipped Plus Repair',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. Pick one.',
            'A. cat',
            'C. dog',
            'D. bird',
            'PART 2',
            'Listen carefully and answer.',
            'Question 2. Where is he?',
            'ANSWER KEY',
            '1. A',
            '2. A',
        ].join('\n');

        const fixedPart1 = [
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. Pick one.',
            'A. cat',
            'B. dog',
            'C. bird',
        ].join('\n');

        probe.groqCreate.mockResolvedValue({ choices: [{ message: { content: fixedPart1 } }] });
        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(res.data._pipelineDebug?.wasRepaired).toBe(true);
        expect(res.data.sections[0]!.questions[0]!.optionLabels).toEqual(['A', 'B', 'C']);
    });

    it('R2-S2: inline options row on its own line below Question 1 parses directly into separate options', () => {
        const source = [
            'TITLE: Inline Row',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. Pick one',
            'A. cat B. dog C. bird',
            'ANSWER KEY',
            '1. A',
        ].join('\n');

        const parsed = parseThcsStructure(source);
        expect(parsed.sections[0]!.questions[0]!.options).toEqual(['cat', 'dog', 'bird']);
        expect(parsed.sections[0]!.questions[0]!.optionLabels).toEqual(['A', 'B', 'C']);
    });

    it('R2-S3: question-specific [Figure: No swimming] is not overridden by prior Q1 sign PASSAGE', async () => {
        const source = [
            'TITLE: Multi Sign With Figure',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-sign-notice]',
            'Look at each sign.',
            'PASSAGE:',
            'NO PARKING',
            'Question 1. What does sign 1 mean?',
            'A. Do not park', 'B. Park here', 'C. Slow down', 'D. Turn left',
            '[Figure: No swimming]',
            'Question 2. What does sign 2 mean?',
            'A. Do not swim', 'B. Swim here', 'C. Deep water', 'D. Pool open',
            'ANSWER KEY',
            '1. A',
            '2. A',
        ].join('\n');

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;
        const draft = convertParsedToThcsDraft(res.data);
        expect(draft.sections[0]!.questions[0]!.imageCaption).toBe('NO PARKING');
        expect(draft.sections[0]!.questions[1]!.imageCaption).toBe('No swimming');
    });

    it('R2-S4: detects "decide if the following statements are True or False" as true-false compromise', () => {
        const parsed = parseThcsStructure([
            'TITLE: TF Wording',
            'GRADE: 8',
            'PART 1',
            'Read the passage and decide if the following statements are True or False.',
            'PASSAGE:',
            'Water boils at 100 degrees.',
            'Question 1. Water boils at 100 degrees.',
        ].join('\n'));
        classifyQuestionTypes(parsed.sections);
        const audit = auditParsedTest(parsed, '');
        expect(audit.unsupportedSections.some(u => u.type === 'true-false')).toBe(true);
    });

    it('R2-S5: clears out-of-range source MCQ key (1. D on A/B question), warns teacher, and keeps structured section editable', async () => {
        const source = [
            'TITLE: Out Of Range Key',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. Pick one.',
            'A. cat',
            'B. dog',
            'ANSWER KEY',
            '1. D',
        ].join('\n');

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(res.data.sections[0]!.questions[0]!.correctAnswer).toBe('');
        expect(res.data.answerKey[1]).toBeUndefined();
        expect(probe.geminiRotate).not.toHaveBeenCalled();
        expect(res.data.warnings.some(w => w.type === 'invalid-answer-key')).toBe(true);
        // Should 3: keep the valid structured question editable instead of discarding the entire section
        expect(classifyThcsImportAttention(res.data, source)).toEqual([]);
    });
});
