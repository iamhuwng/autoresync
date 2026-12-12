/**
 * End-to-end regression test on the real Grade 10 Unit 4 Test 1 Step 0 fixture.
 * Verifies:
 *  - Zero AI calls on canonical Step 0 input
 *  - Part 5 (Q23-30) parses as reading-comprehension (NOT mcq-sign-notice) with full passage intact
 *  - Part 1 (Q1-6) keeps all 3 subheadings ("A place to meet", "A helpful habit", "A positive result")
 *  - Part 2 & Part 4 normalize degraded cloze markers ((9)**, (10)**, (12)__, (18)__ -> (N)______)
 *  - Part 3 (Q13-17) is not split on "I hope you are well..." and Q15 keeps all 4 options
 *  - Part 6 (Q31-40) keeps full passage starting with "A Training Course for Young Volunteers"
 *  - All 40 questions and 40 answers map cleanly with 0 import-attention issues
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const spyAI = vi.hoisted(() => ({
    runRepair: vi.fn(),
    runCompromise: vi.fn(),
    runInference: vi.fn(),
}));

vi.mock('../../ai-port', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../ai-port')>();
    return {
        ...actual,
        runThcsRepairViaPort: spyAI.runRepair,
        runThcsCompromiseViaPort: spyAI.runCompromise,
        runThcsAnswerInferenceViaPort: spyAI.runInference,
    };
});

import { parseThcsText, convertParsedToThcsDraft } from '../thcsDocumentParser.service';
import { classifyThcsImportAttention } from '../thcs-import-attention';

const FIXTURE_PATH = resolve(__dirname, 'fixtures/grade10-unit4-test1.step0.txt');

describe('Grade 10 Unit 4 Test 1 — Full End-to-End Regression', () => {
    it('parses all 6 parts, 40 questions, 40 answers, and full passages with 0 AI calls', async () => {
        const raw = readFileSync(FIXTURE_PATH, 'utf8');
        const result = await parseThcsText(raw);

        expect(spyAI.runRepair).not.toHaveBeenCalled();
        expect(spyAI.runCompromise).not.toHaveBeenCalled();
        expect(spyAI.runInference).not.toHaveBeenCalled();

        expect(result.success).toBe(true);
        if (!result.success) return;

        const parsed = result.data;
        expect(parsed._pipelineDebug?.pipeline).toBe('v3-parser-first');
        expect(parsed._pipelineDebug?.defectsFound).toEqual([]);
        expect(parsed._pipelineDebug?.repairAttempted).toBe(false);

        // Metadata
        expect(parsed.metadata.gradeLevel).toBe(10);
        expect(parsed.metadata.duration).toBe(50);
        expect(parsed.metadata.examType).toBe('unit 4');
        expect(parsed.metadata.title).toContain('UNIT 4: FOR A BETTER COMMUNITY');

        // Exact 6 sections with authoritative types
        expect(parsed.sections).toHaveLength(6);
        expect(parsed.sections.map(s => s.detectedType)).toEqual([
            'reading-cloze-mcq',
            'reading-cloze-mcq',
            'sentence-arrangement',
            'reading-cloze-mcq',
            'reading-comprehension',
            'reading-comprehension',
        ]);
        expect(parsed.sections.every(s => s.typeConfidence === 99)).toBe(true);
        expect(parsed.sections.every(s => !s.name.includes('[TYPE:'))).toBe(true);

        // Question counts per section: 6, 6, 5, 5, 8, 10 = 40
        expect(parsed.sections.map(s => s.questions.length)).toEqual([6, 6, 5, 5, 8, 10]);

        // Every single question has 4 non-empty options and an answer
        const allQuestions = parsed.sections.flatMap(s => s.questions);
        expect(allQuestions).toHaveLength(40);
        expect(allQuestions.map(q => q.questionNumber)).toEqual(
            Array.from({ length: 40 }, (_, i) => i + 1),
        );
        for (const q of allQuestions) {
            expect(q.options?.filter(o => o.trim())).toHaveLength(4);
            expect(q.correctAnswer).toMatch(/^[A-D]$/);
        }

        // Part 1: full passage including all 3 "A ..." subheadings
        const part1 = parsed.sections[0]!;
        expect(part1.passageText).toContain('Why community gardens are becoming popular');
        expect(part1.passageText).toContain('A place to meet');
        expect(part1.passageText).toContain('A helpful habit');
        expect(part1.passageText).toContain('A positive result');
        expect(part1.passageText).toContain('Many families look forward to (6)______');

        // Part 2: degraded cloze blanks normalized
        const part2 = parsed.sections[1]!;
        expect(part2.passageText).toContain('(9)______');
        expect(part2.passageText).toContain('(10)______');
        expect(part2.passageText).toContain('(12)______');
        expect(part2.passageText).not.toContain('(9)**');

        // Part 3: Q15 intact (no split on "I hope you are well...")
        const part3 = parsed.sections[2]!;
        const q15 = part3.questions.find(q => q.questionNumber === 15)!;
        expect(q15.text).toContain('Dear Ms Rivera,');
        expect(q15.text).toContain('I hope you are well and enjoying a calm week.');
        expect(q15.text).toContain('Class 10A2');
        expect(q15.options).toEqual(['d – b – e – a – c', 'b – e – d – c – a', 'd – e – b – a – c', 'a – b – e – c – d']);

        // Part 4: degraded cloze blanks normalized
        const part4 = parsed.sections[3]!;
        expect(part4.passageText).toContain('(18)______');
        expect(part4.passageText).toContain('(22)______');

        // Part 5 (the original bug!): reading-comprehension, NOT mcq-sign-notice, full passage intact
        const part5 = parsed.sections[4]!;
        expect(part5.detectedType).toBe('reading-comprehension');
        expect(part5.instructionText).toBe(
            'Read the passage and mark the letter A, B, C or D on your answer sheet to indicate the best answer to each of the following questions from 23 to 30.',
        );
        expect(part5.passageText).toContain('Advice Note: Before You Apply for a Volunteer Position');
        expect(part5.passageText).toContain('A post appears after dinner');
        expect(part5.passageText).toContain('Nor is asking questions a sign that you care less.');
        expect(part5.passageText).toContain('Kindness is most trustworthy when it is both open-hearted and well prepared.');
        expect(part5.questions.map(q => q.questionNumber)).toEqual([23, 24, 25, 26, 27, 28, 29, 30]);
        expect(part5.questions.every(q => q.type === 'reading-comprehension')).toBe(true);

        // Part 6: full passage starting with "A Training Course for Young Volunteers"
        const part6 = parsed.sections[5]!;
        expect(part6.detectedType).toBe('reading-comprehension');
        expect(part6.passageText).toContain('A Training Course for Young Volunteers');
        expect(part6.passageText).toContain('The first thing on the floor is not a poster about kindness');
        expect(part6.passageText).toContain('[I]');
        expect(part6.passageText).toContain('[IV]');
        expect(part6.passageText).toContain('protect a person’s dignity.');

        // Zero import-attention issues
        expect(classifyThcsImportAttention(parsed, raw)).toEqual([]);

        // Draft conversion produces clean titles, layouts, and passages
        const draft = convertParsedToThcsDraft(parsed);
        expect(draft.sections).toHaveLength(6);
        expect(draft.sections[4]!.defaultQuestionType).toBe('reading-comprehension');
        expect(draft.sections[4]!.layout).toBe('two-column');
        expect(draft.sections[4]!.passageTitle).toBe('Advice Note: Before You Apply for a Volunteer Position');
        expect(draft.sections[4]!.passageContent?.length).toBeGreaterThan(1500);
        expect(draft.sections[5]!.passageTitle).toBe('A Training Course for Young Volunteers');
        expect(draft.sections[5]!.passageContent?.length).toBeGreaterThan(1800);
        expect(draft.sections.every(s => !s.passageTitle?.includes('[TYPE:'))).toBe(true);
    });
});
