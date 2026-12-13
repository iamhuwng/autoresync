import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    thcsAnswerInferenceTask,
    type ModelId,
    type ProviderName,
    type ThcsRepairInput,
} from '../../../../cloudflare/src/ai-gateway/tasks/index.ts';
import type { AiPortResult } from '../../ai-port';

const mocks = vi.hoisted(() => ({
    runRepair: vi.fn(),
    runCompromise: vi.fn(),
    runInference: vi.fn(),
}));

vi.mock('../../ai-port', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../ai-port')>();
    return {
        ...actual,
        runThcsRepairViaPort: mocks.runRepair,
        runThcsCompromiseViaPort: mocks.runCompromise,
        runThcsAnswerInferenceViaPort: mocks.runInference,
    };
});

function gatewayOk(text: string, model: ModelId = 'groq/qwen3.8-27b', provider: ProviderName = 'groq'): AiPortResult<string> {
    return {
        ok: true,
        data: text,
        text,
        meta: {
            provider,
            model,
            taskVersion: 1,
            attempts: [{ model, outcome: 'ok' }],
        },
    };
}

function gatewayUnavailable(): AiPortResult<string> {
    return {
        ok: false,
        error: 'unavailable',
        status: 503,
        meta: { attempts: [] },
    };
}

import { parseThcsText, convertParsedToThcsDraft } from '../thcsDocumentParser.service';
import { parseThcsStructure } from '../thcs-block-parser';
import { classifyQuestionTypes } from '../thcs-type-classifier';
import { auditParsedTest } from '../thcs-structural-audit';
import { executeTargetedRepair } from '../thcs-ai-repair';
import { classifyThcsImportAttention, resolveThcsImportAttention } from '../thcs-import-attention';
import { executeAnswerInference } from '../thcs-answer-inference';
import type { THCSQuestionType } from '../../../types/thcs-test.types';

const ALL_20_TYPES_FIXTURE = `TITLE: Comprehensive 20-Type Canonical THCS/THPT Exam
GRADE: 9
DURATION: 60 minutes
EXAM TYPE: cuối kì

PART 1 [TYPE: pronunciation]
Mark the letter A, B, C, or D whose underlined part differs in pronunciation.
Question 1. A. {{a}}ccept  B. {{e}}ducate  C. {{a}}chieve  D. {{a}}pply

PART 2 [TYPE: word-stress]
Mark the letter A, B, C, or D that differs in primary stress.
Question 2.
A. {{be}}auty
B. {{mo}}dern
C. ho{{tel}}
D. {{stu}}dent

PART 3 [TYPE: mcq-grammar]
Choose the best answer.
Question 3. She ______ to school every day.
A. go
B. goes
C. going
D. gone

PART 4 [TYPE: mcq-vocabulary]
Choose the best word to complete the sentence.
Question 4. Volunteers helped ______ warm clothes for the villagers.
A. collect
B. make
C. do
D. take

PART 5 [TYPE: mcq-sign-notice]
Read the following sign and choose the correct answer.
PASSAGE:
NO PARKING — Violators will be towed
Question 5. What does the sign mean?
A. You can park here.
B. You cannot park here.
C. Parking is free.
D. Only buses may park here.

PART 6 [TYPE: dialogue-response]
Choose the most suitable response to complete the exchange.
Question 6.
A: Would you like to go to the cinema tonight?
B: ______
A. Yes, I'd love to.
B. No, I don't like it.
C. Yes, please do.
D. That's right.

PART 7 [TYPE: reading-cloze-mcq]
Read the passage and choose the correct word for each blank.
PASSAGE:
Solar energy can be (7)______ almost anywhere.
Question 7.
A. used
B. using
C. use
D. to use

PART 8 [TYPE: reading-comprehension]
Read the passage and answer the question.
PASSAGE:
A Training Course for Young Volunteers

The course teaches students how to stay calm and help safely during emergencies while checking danger before acting and respecting the injured person's dignity.
Question 8. What does the course teach students?
A. To stay calm and help safely
B. To run fast
C. To build houses
D. To paint posters

PART 9 [TYPE: reading-announcement]
Read the following advertisement and answer the question.
PASSAGE:
*** SUMMER ENGLISH CAMP 2026 ***
Dates: July 15 - August 10
Fee: 2,500,000 VND
Question 9. When does the camp start?
A. July 15
B. August 10
C. June 1
D. September 5

PART 10 [TYPE: sentence-arrangement]
Put the words in the correct order.
Question 10. school / every day / goes / She / to
A. She goes to school every day.
B. She to school goes every day.
C. Every day goes she to school.
D. Goes she to school every day.

PART 11 [TYPE: closest-meaning]
Choose the sentence closest in meaning to the given one.
Question 11. "You should study harder," the teacher said to me.
A. The teacher advised me to study harder.
B. The teacher told me study harder.
C. The teacher said me to study harder.
D. The teacher asked me study harder.

PART 12 [TYPE: error-identification]
Choose the underlined part that needs correction.
Question 12. He should {{study}} in a quiet place with {{light enough}} and a {{comfortable}} chair.
A. study
B. light enough
C. comfortable
D. quiet place

PART 13 [TYPE: synonym-mcq]
Choose the word CLOSEST in meaning to the underlined word.
Question 13. The word {{essential}} is closest in meaning to:
A. necessary
B. optional
C. tiny
D. noisy

PART 14 [TYPE: antonym-mcq]
Choose the word OPPOSITE in meaning to the underlined word.
Question 14. The word {{ancient}} is opposite in meaning to:
A. old
B. historic
C. modern
D. dusty

PART 15 [TYPE: word-reference]
Choose what the highlighted word refers to.
Question 15. The word {{they}} in paragraph 2 refers to:
A. students
B. books
C. schools
D. classrooms

PART 16 [TYPE: verb-form]
Supply the correct verb form in brackets.
Question 16. The children ______ (play) in the garden when it started to rain.

PART 17 [TYPE: word-form]
Supply the correct word form in brackets.
Question 17. This river is heavily ______ (POLLUTE).

PART 18 [TYPE: reading-cloze-wordbank]
Fill in each blank with ONE word from the box.
[WORD BANK: protect / pollution / harmful]
PASSAGE:
We should (18)______ our __green planet__ from air (19)______.

PART 19 [TYPE: sentence-rewrite]
Rewrite the sentence starting with the given words.
Question 20. "Does she see her tutor every Thursday?" asked Thanh.
=> Thanh asked ...

PART 20 [TYPE: sentence-rewrite-keyword]
Rewrite the sentence using the word in brackets.
Question 21. He is too young to drive a car. (enough)
=> He ...

ANSWER KEY
1. B
2. C
3. B
4. A
5. B
6. A
7. A
8. A
9. A
10. A
11. A
12. B
13. A
14. C
15. A
16. were playing
17. polluted
18. protect
19. pollution
20. Thanh asked if she saw her tutor every Thursday.
21. He is not old enough to drive a car.`;

describe('All 20 canonical THCS question types end-to-end', () => {
    beforeEach(() => {
        vi.resetAllMocks();
    });

    it('parses, classifies, validates, and converts all 20 Step 0 types with ZERO AI calls and zero import issues', async () => {
        const res = await parseThcsText(ALL_20_TYPES_FIXTURE);
        expect(res.success).toBe(true);
        if (!res.success) return;

        // Zero AI calls on canonical Step 0 input
        expect(mocks.runRepair).not.toHaveBeenCalled();
        expect(mocks.runCompromise).not.toHaveBeenCalled();
        expect(mocks.runInference).not.toHaveBeenCalled();

        const expectedTypes: THCSQuestionType[] = [
            'pronunciation', 'word-stress', 'mcq-grammar', 'mcq-vocabulary', 'mcq-sign-notice',
            'dialogue-response', 'reading-cloze-mcq', 'reading-comprehension', 'reading-announcement',
            'sentence-arrangement', 'closest-meaning', 'error-identification', 'synonym-mcq',
            'antonym-mcq', 'word-reference', 'verb-form', 'word-form', 'reading-cloze-wordbank',
            'sentence-rewrite', 'sentence-rewrite-keyword',
        ];
        expect(res.data.sections.map(s => s.detectedType)).toEqual(expectedTypes);
        expect(classifyThcsImportAttention(res.data, ALL_20_TYPES_FIXTURE)).toEqual([]);

        const draft = convertParsedToThcsDraft(res.data);
        expect(draft.sections).toHaveLength(20);

        // Pronunciation inline options + {{}} underlines
        expect(draft.sections[0]!.questions[0]!.options).toEqual(['accept', 'educate', 'achieve', 'apply']);
        expect(draft.sections[0]!.questions[0]!.optionUnderlines).toEqual(['{{a}}ccept', '{{e}}ducate', '{{a}}chieve', '{{a}}pply']);
        expect(draft.sections[0]!.questions[0]!.correctAnswer).toBe('B');

        // Sign/Notice maps PASSAGE text into imageCaption
        expect(draft.sections[4]!.questions[0]!.imageCaption).toBe('NO PARKING — Violators will be towed');

        // Dialogue-response preserves A:/B: exchange without turning speakers into options
        expect(draft.sections[5]!.questions[0]!.questionText).toContain('A: Would you like');
        expect(draft.sections[5]!.questions[0]!.options[0]).toBe("Yes, I'd love to.");

        // Reading comprehension preserves passage starting with "A ..."
        expect(draft.sections[7]!.passage?.content).toContain('stay calm and help safely');
        expect(draft.sections[7]!.passage?.title).toBe('A Training Course for Young Volunteers');

        // Error identification preserves underlinedParts
        expect(draft.sections[11]!.questions[0]!.underlinedParts).toContain('light enough');

        // Verb-form & word-form extract blank answers
        expect(draft.sections[15]!.questions[0]!.blankAnswers?.[0]?.acceptedAnswers).toContain('were playing');
        expect(draft.sections[16]!.questions[0]!.blankAnswers?.[0]?.acceptedAnswers).toContain('polluted');

        // Reading-cloze-wordbank derives Q18 & Q19 from blanks and preserves __green planet__ markdown
        const wbQ = draft.sections[17]!.questions[0]!;
        expect(wbQ.wordBank).toEqual(['protect', 'pollution', 'harmful']);
        expect(wbQ.passageTemplate).toBe('We should ___(1)___ our __green planet__ from air ___(2)___.');
        expect(wbQ.blankMapping).toEqual({ '1': 'protect', '2': 'pollution' });

        // Sentence-rewrite & sentence-rewrite-keyword
        expect(draft.sections[18]!.questions[0]!.sentenceStarter).toContain('Thanh asked');
        expect(draft.sections[19]!.questions[0]!.keyword).toBe('ENOUGH');
        expect(draft.sections[19]!.questions[0]!.modelAnswers).toContain('He is not old enough to drive a car.');
    });
});

describe('In-place section isolation & real-world edge cases', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.runRepair.mockResolvedValue(gatewayUnavailable());
        mocks.runCompromise.mockResolvedValue(gatewayUnavailable());
        mocks.runInference.mockResolvedValue(gatewayUnavailable());
    });

    it('isolates Compromise in-place: headerless or ANSWER KEY replies cannot merge or truncate sibling sections', async () => {
        const source = [
            'TITLE: Multi Section Isolation',
            'GRADE: 8',
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. She ______ happy.',
            'A. is', 'B. are', 'C. am', 'D. be',
            'PART 2',
            'Decide whether the statements are True or False.',
            'PASSAGE:',
            'Fish live in water.',
            'Question 2. Fish can swim.',
            'PART 3',
            'Listen to the recording and answer.',
            'Question 3. Where is Nam?',
            'PART 4 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 4. They ______ home.',
            'A. go', 'B. goes', 'C. going', 'D. gone',
            'ANSWER KEY',
            '1. A',
            '2. F',
            '3. A',
            '4. A',
        ].join('\n');

        // Provider 1 returns headerless reply (rejected); Provider 2 returns embedded ANSWER KEY (rejected);
        // Provider 3 returns valid headed conversion
        mocks.runCompromise
            .mockResolvedValueOnce(gatewayOk('Question 2. Fish can swim.\nA. True\nB. False'))
            .mockResolvedValueOnce(gatewayOk(
                'PART 2 [TYPE: reading-comprehension]\nPASSAGE:\nFish live in water.\nQuestion 2. Fish can swim.\nA. True\nB. False\nANSWER KEY\n2. B',
                'cf/gemma-4-26b-a4b-it', 'workers-ai',
            ))
            .mockResolvedValueOnce(gatewayOk(
                'PART 2 [TYPE: reading-comprehension]\nRead and choose.\nPASSAGE:\nFish live in water.\nQuestion 2. Fish can swim.\nA. True\nB. False',
                'gemini/gemini-3.5-flash-lite', 'gemini',
            ));

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;

        // Exact 4 sections preserved; Listening stays at index 2; Q4 intact at index 3
        expect(res.data.sections).toHaveLength(4);
        expect(res.data.sections[1]!.detectedType).toBe('reading-comprehension');
        expect(res.data.sections[1]!.questions[0]!.correctAnswer).toBe('B'); // "2. F" mapped to "B" (False)
        expect(res.data._pipelineDebug?.skippedSections[0]?.sectionIndex).toBe(2);

        // Discard drops ONLY Listening (index 2), retaining Part 1, converted Part 2, and Part 4!
        const discarded = resolveThcsImportAttention(res.data, source, 'discard');
        expect(discarded.sections).toHaveLength(3);
        expect(discarded.sections.flatMap(s => s.questions.map(q => q.questionNumber))).toEqual([1, 2, 4]);
    });

    it('isolates Section Repair in-place: invalid key in Part 1 never blocks repair in Part 2, and repair never erases raw-text-fallback', async () => {
        const source = [
            'TITLE: Isolated Repair',
            'GRADE: 8',
            'PART 1',
            'Match column A with column B.',
            'Question 1. Happy',
            'A. sad', 'B. glad', 'C. bored',
            'PART 2 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 2. Pick one.',
            'A. one', 'B. two',
            'PART 3 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 3. Pick a pet.',
            'A. cat', 'C. dog', 'D. bird',
            'ANSWER KEY',
            '1. B',
            '2. D',
            '3. A',
        ].join('\n');

        // Matching (Part 1) fails -> raw-text-fallback; Part 3 repair succeeds -> A/B/C
        mocks.runRepair.mockImplementation(async ({ text }: ThcsRepairInput) => {
            if (text.includes('Pick a pet')) {
                return gatewayOk('PART 3 [TYPE: mcq-grammar]\nChoose the best answer.\nQuestion 3. Pick a pet.\nA. cat\nB. dog\nC. bird');
            }
            return gatewayUnavailable();
        });

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;

        // Part 1 stays raw-text-fallback; Part 2 invalid key 'D' cleared; Part 3 cleanly repaired
        expect(res.data.sections[0]!.detectedType).toBe('raw-text-fallback');
        expect(res.data.sections[1]!.questions[0]!.correctAnswer).toBe('');
        expect(res.data.sections[2]!.questions[0]!.optionLabels).toEqual(['A', 'B', 'C']);

        // Discard drops Part 1 (fallback), keeping Part 2 (editable, invalid key cleared + warned) and repaired Part 3!
        expect(res.data.warnings.some(w => w.type === 'invalid-answer-key')).toBe(true);
        const discarded = resolveThcsImportAttention(res.data, source, 'discard');
        expect(discarded.sections).toHaveLength(2);
        expect(discarded.sections.flatMap(s => s.questions.map(q => q.questionNumber))).toEqual([2, 3]);
    });

    it('handles inline matching options (A. sad B. glad C. bored), wrapped MCQ rows, word-bank underlining/slots, passage subheadings, and invalid original key', async () => {
        // 1. Wrapped option rows
        const wrapped = parseThcsStructure([
            'TITLE: Wrapped Options',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. Pick one:',
            'A. cat B. dog',
            'C. fish D. bird',
            'ANSWER KEY',
            '1. D',
        ].join('\n'));
        expect(wrapped.sections[0]!.questions[0]!.options).toEqual(['cat', 'dog', 'fish', 'bird']);
        expect(wrapped.sections[0]!.questions[0]!.optionLabels).toEqual(['A', 'B', 'C', 'D']);

        // 2. Passage subheading ("Part 2: What happened next?") stays inside PASSAGE
        const subheading = parseThcsStructure([
            'TITLE: Subheading Passage',
            'GRADE: 9',
            'PART 1 [TYPE: reading-comprehension]',
            'Read the passage.',
            'PASSAGE:',
            'The storm started early.',
            'Part 2: What happened next?',
            'Everyone stayed inside.',
            'Question 1. What happened?',
            'A. Rain', 'B. Snow', 'C. Wind', 'D. Fog',
        ].join('\n'));
        expect(subheading.sections).toHaveLength(1);
        expect(subheading.sections[0]!.passageText).toContain('Part 2: What happened next?');

        // 3. Word-bank "(2025) __new pets__" + mixed numbered/unnumbered blanks
        const wbSource = [
            'TITLE: Word Bank Underlines',
            'GRADE: 8',
            'PART 1 [TYPE: reading-cloze-wordbank]',
            'Fill in the blanks.',
            '[WORD BANK: cat / dog]',
            'PASSAGE:',
            'In (2025) __new pets__ include a (5)______ and a ______.',
            'Question 5.',
            'Question 6.',
            'ANSWER KEY',
            '5. cat',
            '6. dog',
        ].join('\n');
        const wbRes = await parseThcsText(wbSource);
        expect(wbRes.success).toBe(true);
        if (!wbRes.success) return;
        expect(wbRes.data.sections[0]!.questions.map(q => q.questionNumber)).toEqual([5, 6]);
        const wbDraft = convertParsedToThcsDraft(wbRes.data);
        expect(wbDraft.sections[0]!.questions[0]!.passageTemplate).toBe(
            'In (2025) __new pets__ include a ___(1)___ and a ___(2)___.',
        );

        // 4. Inline matching column-B key resolution ("A. sad B. glad C. bored" with "1. B" -> "glad")
        const matchingSource = [
            'TITLE: Inline Matching',
            'GRADE: 8',
            'PART 1',
            'Match column A with column B.',
            'Question 1. Happy',
            'A. sad B. glad C. bored',
            'ANSWER KEY',
            '1. B',
        ].join('\n');
        mocks.runCompromise.mockResolvedValueOnce(gatewayOk(
            'PART 1 [TYPE: mcq-vocabulary]\nChoose the synonym.\nQuestion 1. Happy\nA. glad\nB. sad\nC. bored',
        ));
        const matchRes = await parseThcsText(matchingSource);
        expect(matchRes.success).toBe(true);
        if (!matchRes.success) return;
        expect(matchRes.data.sections[0]!.questions[0]!.correctAnswer).toBe('A'); // 'glad' is now A!

        // 5. Invalid original source key ("2. B" on A/C/D) cannot be silently bound after relabeling
        const invalidKeySource = [
            'TITLE: Invalid Original Key',
            'GRADE: 8',
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 2. Pick an animal.',
            'A. dog', 'C. cat', 'D. mouse',
            'ANSWER KEY',
            '2. B',
        ].join('\n');
        mocks.runRepair.mockResolvedValueOnce(gatewayOk(
            'PART 1 [TYPE: mcq-grammar]\nChoose the best answer.\nQuestion 2. Pick an animal.\nA. dog\nB. cat\nC. mouse',
        ));
        const invalidKeyRes = await parseThcsText(invalidKeySource);
        expect(invalidKeyRes.success).toBe(true);
        if (!invalidKeyRes.success) return;
        expect(invalidKeyRes.data.sections[0]!.questions[0]!.correctAnswer).toBe('');
        expect(classifyThcsImportAttention(invalidKeyRes.data, invalidKeySource).length).toBeGreaterThan(0);
    });
});

describe('executeAnswerInference unit tests', () => {
    it('filters answers to requested question numbers and valid option letters, skips ?, and includes passage preview', async () => {
        const longPassage = 'Community volunteering builds empathy. '.repeat(80); // > 2500 chars
        const parsed = parseThcsStructure([
            'TITLE: Inference Test',
            'GRADE: 9',
            'PART 1 [TYPE: reading-comprehension]',
            'PASSAGE:',
            longPassage,
            'Question 1. True or false?',
            'A. True',
            'B. False',
            'Question 2. Pick one.',
            'A. One',
            'B. Two',
            'C. Three',
            'D. Four',
            'Question 3. Uncertain?',
            'A. Yes',
            'B. No',
        ].join('\n'));

        let capturedPrompt = '';
        const result = await executeAnswerInference(parsed.sections, async (input) => {
            capturedPrompt = thcsAnswerInferenceTask.buildPrompt(input).user;
            return gatewayOk(
                [
                    '1. D [HIGH]',    // Out-of-range for 2-option Q1 -> rejected!
                    '2. C [HIGH]',    // Valid -> accepted
                    '3. ? [LOW]',     // Unknown -> skipped
                    '99. A [HIGH]',   // Unrequested Q99 -> rejected!
                ].join('\n'),
                'gemini/gemini-3.5-flash-lite',
                'gemini',
            );
        });

        expect(capturedPrompt).toContain('Community volunteering builds empathy.');
        expect(capturedPrompt.length).toBeLessThan(longPassage.length + 1000);
        expect(result.totalAttempted).toBe(3);
        expect(result.totalInferred).toBe(1);
        expect(result.answers).toEqual([{ questionNumber: 2, answer: 'C', confidence: 'high' }]);
    });

    it('returns empty results gracefully when gateway throws or returns unavailable', async () => {
        const parsed = parseThcsStructure([
            'TITLE: Failure Test',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. Pick one.',
            'A. One', 'B. Two',
        ].join('\n'));

        const res1 = await executeAnswerInference(parsed.sections, async () => gatewayUnavailable());
        expect(res1).toEqual({ answers: [], totalAttempted: 1, totalInferred: 0 });

        const res2 = await executeAnswerInference(parsed.sections, async () => {
            throw new Error('network down');
        });
        expect(res2).toEqual({ answers: [], totalAttempted: 1, totalInferred: 0 });
    });

    it('uses per-question passageContext, skips LOW-confidence guesses, and falls back via cumulative exclude on unparseable output', async () => {
        const parsed = parseThcsStructure([
            'TITLE: Multi Sign Inference',
            'GRADE: 8',
            'PART 1 [TYPE: mcq-sign-notice]',
            'Look at each sign.',
            'PASSAGE:',
            'NO PARKING',
            'Question 1. What does sign 1 mean?',
            'A. Do not park', 'B. Park free',
            'PASSAGE:',
            'SILENCE PLEASE',
            'Question 2. What does sign 2 mean?',
            'A. Be quiet', 'B. Shout loudly',
        ].join('\n'));

        const seenPrompts: string[] = [];
        const seenExcludes: Array<readonly string[]> = [];
        const res = await executeAnswerInference(parsed.sections, async (input, exclude) => {
            seenExcludes.push(exclude);
            const prompt = thcsAnswerInferenceTask.buildPrompt(input).user;
            seenPrompts.push(prompt);
            if (!exclude.includes('gemini/gemini-3.5-flash-lite')) {
                return gatewayOk('I cannot format answers right now.', 'gemini/gemini-3.5-flash-lite', 'gemini');
            }
            if (!exclude.includes('cf/gemma-4-26b-a4b-it')) {
                return {
                    ok: false,
                    error: 'truncated',
                    status: 422,
                    meta: { attempts: [{ model: 'cf/gemma-4-26b-a4b-it', outcome: 'truncated' }] },
                };
            }
            return gatewayOk('1. A [HIGH]\n2. B [LOW]', 'groq/qwen3.8-27b', 'groq'); // Q2 is LOW -> must be skipped!
        });

        expect(seenExcludes).toEqual([
            [],
            ['gemini/gemini-3.5-flash-lite'],
            ['gemini/gemini-3.5-flash-lite', 'cf/gemma-4-26b-a4b-it'],
        ]);
        expect(seenPrompts.some(p => p.includes('[Context for Question 1]') && p.includes('NO PARKING'))).toBe(true);
        expect(seenPrompts.some(p => p.includes('[Context for Question 2]') && p.includes('SILENCE PLEASE'))).toBe(true);
        expect(res.totalAttempted).toBe(2);
        expect(res.totalInferred).toBe(1);
        expect(res.answers).toEqual([{ questionNumber: 1, answer: 'A', confidence: 'high' }]);
    });
});

describe('Top-down review regressions (Blockers 1–3, Shoulds 1–4, Minor)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.runRepair.mockResolvedValue(gatewayUnavailable());
        mocks.runCompromise.mockResolvedValue(gatewayUnavailable());
        mocks.runInference.mockResolvedValue(gatewayUnavailable());
    });

    it('B1: Strategy 2 document recovery preserves locked/skipped sections, metadata, and source-only keys', async () => {
        const baseDoc = [
            'TITLE: Original Title',
            'GRADE: 9',
            'PART 1',
            'Listen to the audio and answer.',
            'Question 1. Where is Nam?',
            'A. Hue', 'B. Hanoi',
            'PART 2 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 2. She ______ here.',
            'A. live', 'B. lives',
            'ANSWER KEY',
            '1. A',
            '2. B',
        ].join('\n');

        // Simulate missing Q3 in cleaned source so Strategy 2 triggers
        const sourceWithMissingQ3 = baseDoc.replace('ANSWER KEY', 'Question 3. He ______ home.\nANSWER KEY');
        const parsed = parseThcsStructure(baseDoc, true);
        classifyQuestionTypes(parsed.sections);
        const skipped = new Set([0]);
        const locked = new Set([0]);
        const audit = auditParsedTest(parsed, sourceWithMissingQ3, skipped);
        expect(audit.missingSourceQuestionNumbers).toEqual([3]);

        // Model 1 tries to add a section, change title, alter Listening, and invent answer 3. D -> REJECTED
        // Model 2 (with model 1 excluded) recovers Q3 in Part 2 while leaving Part 1 untouched -> ACCEPTED
        const repaired = await executeTargetedRepair(
            sourceWithMissingQ3,
            parsed,
            audit,
            async (_input, exclude) => {
                if (!exclude.includes('groq/qwen3.8-27b')) {
                    return gatewayOk(
                        [
                            'TITLE: Hijacked Title',
                            'PART 1 [TYPE: mcq-grammar]',
                            'Question 1. Hijacked?',
                            'A. Yes', 'B. No',
                            'PART 2 [TYPE: mcq-grammar]',
                            'Question 2. She ______ here.',
                            'A. live', 'B. lives',
                            'PART 3 [TYPE: mcq-grammar]',
                            'Question 3. He ______ home.',
                            'A. go', 'B. goes',
                            'ANSWER KEY',
                            '3. D',
                        ].join('\n'),
                        'groq/qwen3.8-27b',
                        'groq',
                    );
                }
                return gatewayOk(
                    [
                        'TITLE: Altered Title Ignored',
                        'PART 1',
                        'Listen to the audio and answer.',
                        'Question 1. Hijacked listening text should be ignored!',
                        'A. Hue', 'B. Hanoi',
                        'PART 2 [TYPE: mcq-grammar]',
                        'Choose the best answer.',
                        'Question 2. She ______ here.',
                        'A. live', 'B. lives',
                        'Question 3. He ______ home.',
                        'A. go', 'B. goes',
                        'ANSWER KEY',
                        '1. B',
                        '2. A',
                        '3. B',
                    ].join('\n'),
                    'gemini/gemini-3.5-flash-lite',
                    'gemini',
                );
            },
            skipped,
            locked,
        );

        expect(repaired.wasRepaired).toBe(true);
        expect(repaired.parsed.metadata.title).toBe('Original Title');
        expect(repaired.parsed.sections).toHaveLength(2);
        // Locked Part 1 was NEVER overwritten
        expect(repaired.parsed.sections[0]!.questions[0]!.text).toBe('Where is Nam?');
        // Part 2 recovered Q3, but did NOT adopt AI-invented answer 'B' for Q3
        expect(repaired.parsed.sections[1]!.questions.map(q => q.questionNumber)).toEqual([2, 3]);
        expect(repaired.parsed.sections[1]!.questions[1]!.correctAnswer).toBe('');
        expect(repaired.parsed.answerKey[3]).toBeUndefined();
    });

    it('B2: rejects single-option split that shifts answered choice A ("goes" -> "A. go / B. goes")', async () => {
        const source = [
            'TITLE: Single Option Shift',
            'GRADE: 8',
            'PART 1 [TYPE: mcq-grammar]',
            'Choose the best answer.',
            'Question 1. She ______ home.',
            'A. goes',
            'ANSWER KEY',
            '1. A',
        ].join('\n');

        mocks.runRepair.mockResolvedValueOnce(
            gatewayOk('PART 1 [TYPE: mcq-grammar]\nChoose the best answer.\nQuestion 1. She ______ home.\nA. go\nB. goes'),
        );

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(res.data._pipelineDebug?.wasRepaired).toBe(false);
        expect(res.data.sections[0]!.questions[0]!.options).toEqual(['goes']);
    });

    it('B3: rejects True/False compromise that alters statement facts ("Hue" -> "Hanoi") or adds extra questions', async () => {
        const source = [
            'TITLE: TF Fidelity',
            'GRADE: 8',
            'PART 1',
            'Decide if the following statements are True or False.',
            'PASSAGE:',
            'Minh lives in Hue with his family.',
            'Question 1. Minh lives in Hue.',
            'ANSWER KEY',
            '1. True',
        ].join('\n');

        mocks.runCompromise.mockResolvedValue(
            gatewayOk(
                [
                    'PART 1 [TYPE: reading-comprehension]',
                    'Read and choose.',
                    'PASSAGE:',
                    'Minh lives in Hue with his family.',
                    'Question 1. Minh lives in Hanoi.',
                    'A. True',
                    'B. False',
                    'Question 2. Invented extra question.',
                    'A. True',
                    'B. False',
                ].join('\n'),
            ),
        );

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;
        // Bad compromise rejected -> falls back to raw-text-fallback instead of silently grading "Hanoi" as True!
        expect(res.data.sections[0]!.detectedType).toBe('raw-text-fallback');
    });

    it('S1: recognizes untagged Roman exam header "II. WRITING" after optionless verb-form questions', async () => {
        const source = [
            'TITLE: Mixed Tagged And Roman',
            'GRADE: 8',
            'I. VERB FORM [TYPE: verb-form]',
            'Give the correct form of the verb.',
            'Question 1. She ______ (go) to school yesterday.',
            'II. WRITING',
            'Rewrite each sentence starting with the given words.',
            'Question 2. He is too young to drive.',
            '=> He is not ...',
            'ANSWER KEY',
            '1. went',
            '2. He is not old enough to drive.',
        ].join('\n');

        const res = await parseThcsText(source);
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(res.data.sections).toHaveLength(2);
        expect(res.data.sections[0]!.detectedType).toBe('verb-form');
        expect(res.data.sections[0]!.questions).toHaveLength(1);
        expect(res.data.sections[1]!.detectedType).toBe('sentence-rewrite');
        expect(res.data.sections[1]!.questions).toHaveLength(1);
    });

    it('S2: keeps map KEY legend inside PASSAGE and detects duplicate question numbers without cross-binding keys', async () => {
        const keyLegendSource = [
            'TITLE: Map Legend Test',
            'GRADE: 9',
            'PART 1 [TYPE: reading-comprehension]',
            'Read the park guide.',
            'PASSAGE:',
            'Green Park Map',
            'KEY',
            '1. Lake: north gate',
            '2. Cafe: east path',
            'Question 1. Where is the lake?',
            'A. North gate', 'B. South gate', 'C. West gate', 'D. Center',
            'ANSWER KEY',
            '1. A',
        ].join('\n');

        const res1 = await parseThcsText(keyLegendSource);
        expect(res1.success).toBe(true);
        if (!res1.success) return;
        expect(res1.data.sections[0]!.questions).toHaveLength(1);
        expect(res1.data.sections[0]!.passageText).toContain('1. Lake: north gate');
        expect(res1.data.sections[0]!.questions[0]!.correctAnswer).toBe('A');

        const duplicateNumSource = [
            'TITLE: Duplicate Numbering',
            'GRADE: 8',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. She ______ here.',
            'A. live', 'B. lives',
            'PART 2 [TYPE: mcq-vocabulary]',
            'Question 1. He is very ______.',
            'A. kind', 'B. sad',
            'ANSWER KEY',
            '1. B',
        ].join('\n');

        const res2 = await parseThcsText(duplicateNumSource);
        expect(res2.success).toBe(true);
        if (!res2.success) return;
        expect(res2.data.sections[0]!.questions[0]!.correctAnswer).toBe('');
        expect(res2.data.sections[1]!.questions[0]!.correctAnswer).toBe('');
        expect(res2.data.warnings.some(w => w.type === 'duplicate-question-numbers')).toBe(true);
        expect(classifyThcsImportAttention(res2.data, duplicateNumSource).some(i => i.message.includes('Duplicate question'))).toBe(true);
    });

    it('S4 + Minor: preserves single-line ALL CAPS notice content, multi-passage [Text N] links, and catches thrown repair callbacks', async () => {
        const noticeSource = [
            'TITLE: Single Line Notice & Multi Passage',
            'GRADE: 8',
            'PART 1 [TYPE: reading-announcement]',
            'Read the notice.',
            'PASSAGE:',
            'NO PARKING',
            'Question 1. What does this notice say?',
            'A. Do not park', 'B. Park here',
            'PART 2 [TYPE: reading-announcement]',
            'Read the notices.',
            'PASSAGE:',
            'LIBRARY CLOSED MONDAY',
            'Question 2. When is the library closed?',
            'A. Monday', 'B. Tuesday',
            'PASSAGE:',
            'POOL OPENS AT 8 AM',
            'Question 3. When does the pool open?',
            'A. 8 AM', 'B. 9 AM',
            'ANSWER KEY',
            '1. A',
            '2. A',
            '3. A',
        ].join('\n');

        const res = await parseThcsText(noticeSource);
        expect(res.success).toBe(true);
        if (!res.success) return;
        const draft = convertParsedToThcsDraft(res.data);
        // Single-line ALL CAPS notice MUST NOT be stripped to empty passage.content!
        expect(draft.sections[0]!.passage?.content).toBe('NO PARKING');
        // Multi-passage reading section preserves [Text 1] and [Text 2] links
        expect(draft.sections[1]!.passage?.content).toContain('[Text 1]');
        expect(draft.sections[1]!.passage?.content).toContain('[Text 2]');
        expect(draft.sections[1]!.questions[0]!.questionText).toMatch(/^\[Text 1\]/);
        expect(draft.sections[1]!.questions[1]!.questionText).toMatch(/^\[Text 2\]/);

        // Minor: truncated first gateway reply inside executeTargetedRepair falls back via exclude to next model
        const broken = 'TITLE: Throw Fallback\nGRADE: 8\nPART 1 [TYPE: mcq-grammar]\nQuestion 1. Pick one.\nA. cat\nC. dog\nD. bird\nANSWER KEY\n1. A';
        const parsed = parseThcsStructure(broken, true);
        classifyQuestionTypes(parsed.sections);
        const audit = auditParsedTest(parsed, broken);
        const repairRes = await executeTargetedRepair(broken, parsed, audit, async (_input, exclude) => {
            if (!exclude.includes('groq/qwen3.8-27b')) {
                return {
                    ok: false,
                    error: 'truncated',
                    status: 422,
                    meta: { attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'truncated' }] },
                };
            }
            return gatewayOk(
                'PART 1 [TYPE: mcq-grammar]\nQuestion 1. Pick one.\nA. cat\nB. dog\nC. bird',
                'cf/gemma-4-26b-a4b-it',
                'workers-ai',
            );
        });
        expect(repairRes.wasRepaired).toBe(true);
        expect(repairRes.parsed.sections[0]!.questions[0]!.optionLabels).toEqual(['A', 'B', 'C']);
    });

    it('Council R1 fixes: compact T/F keys, Roman imperative header, bare-numbered rewrite, non-MCQ compromise keys, call cap, and import-attention key boundary', async () => {
        // 1. Compact True/False answer keys ("1. T  2. F  3. B" and "1. True  2. False")
        const compactTf = parseThcsStructure([
            'TITLE: Compact TF Keys',
            'GRADE: 8',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. S1', 'A. True', 'B. False',
            'Question 2. S2', 'A. True', 'B. False',
            'Question 3. S3', 'A. One', 'B. Two',
            'ANSWER KEY',
            '1. T  2. F  3. B',
        ].join('\n'));
        expect(compactTf.answerKey).toEqual({ 1: 'T', 2: 'F', 3: 'B' });

        const compactWords = parseThcsStructure([
            'TITLE: Compact Words',
            'GRADE: 8',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. S1', 'A. True', 'B. False',
            'Question 2. S2', 'A. True', 'B. False',
            'ANSWER KEY',
            '1. True  2. False',
        ].join('\n'));
        expect(compactWords.answerKey).toEqual({ 1: 'True', 2: 'False' });

        // 2. Untagged Roman imperative header ("II. Choose the best answer.") after optionless T/F section
        const imperativeRoman = parseThcsStructure([
            'TITLE: Imperative Roman',
            'GRADE: 8',
            'I. READING',
            'Read the passage and decide True or False.',
            'PASSAGE:',
            'Minh lives in Hue.',
            'Question 1. Minh lives in Hue.',
            'II. Choose the best answer.',
            'Question 2. She ______ happy.',
            'A. is', 'B. are', 'C. am', 'D. be',
        ].join('\n'));
        expect(imperativeRoman.sections).toHaveLength(2);
        expect(imperativeRoman.sections[0]!.questions.map(q => q.questionNumber)).toEqual([1]);
        expect(imperativeRoman.sections[1]!.questions.map(q => q.questionNumber)).toEqual([2]);

        // 3. Tagged sentence-rewrite with bare-numbered questions ("1.", "2.")
        const bareRewrite = await parseThcsText([
            'TITLE: Bare Rewrite',
            'GRADE: 9',
            'II. WRITING [TYPE: sentence-rewrite]',
            'Rewrite the sentences.',
            '1. He is too young to drive.',
            '=> He is not ...',
            '2. She started learning English 3 years ago.',
            '=> She has ...',
            'ANSWER KEY',
            '1. He is not old enough to drive.',
            '2. She has learned English for 3 years.',
        ].join('\n'));
        expect(bareRewrite.success).toBe(true);
        if (!bareRewrite.success) return;
        expect(bareRewrite.data.sections[0]!.questions.map(q => q.questionNumber)).toEqual([1, 2]);
        expect(classifyThcsImportAttention(bareRewrite.data, '')).toEqual([]);

        // 4. Import Attention ignores "Câu N." lines inside ANSWER KEY (no false skipped-content)
        const cauKeySource = [
            'TITLE: Cau Answer Key',
            'GRADE: 8',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. Pick one.',
            'A. cat', 'B. dog',
            'ANSWER KEY',
            'Câu 1: A',
            'Câu 2: B',
        ].join('\n');
        const cauRes = await parseThcsText(cauKeySource);
        expect(cauRes.success).toBe(true);
        if (!cauRes.success) return;
        expect(classifyThcsImportAttention(cauRes.data, cauKeySource)).toEqual([]);

        // 5. Unfixable MISSING_READING_PASSAGE (no prose before Q1) skips AI repair without burning calls
        const noProseReading = [
            'TITLE: No Prose Reading',
            'GRADE: 9',
            'PART 1 [TYPE: reading-comprehension]',
            'Read the passage.',
            'Question 1. What is the main idea?',
            'A. One', 'B. Two', 'C. Three', 'D. Four',
            'ANSWER KEY',
            '1. A',
        ].join('\n');
        const noProseParsed = parseThcsStructure(noProseReading, true);
        classifyQuestionTypes(noProseParsed.sections);
        const noProseAudit = auditParsedTest(noProseParsed, noProseReading);
        const aiSpy = vi.fn();
        await executeTargetedRepair(noProseReading, noProseParsed, noProseAudit, aiSpy);
        expect(aiSpy).not.toHaveBeenCalled();

        // 6. Compromised non-MCQ (matching-alt -> verb-form) resolves lowercase column-B "b. glad" instead of grading "B"
        const nonMcqMatchSource = [
            'TITLE: Matching Alt Lowercase',
            'GRADE: 8',
            'PART 1',
            'Match column A with column B.',
            'Question 1. Happy',
            'a. sad',
            'b. glad',
            'ANSWER KEY',
            '1. b',
        ].join('\n');
        mocks.runCompromise.mockImplementation(async (input: { route: string }) => {
            if (input.route === 'matching-alt') {
                return gatewayOk('PART 1 [TYPE: verb-form]\nFill in the matching meaning.\nQuestion 1. Happy means ______.');
            }
            return gatewayUnavailable();
        });
        const nonMcqRes = await parseThcsText(nonMcqMatchSource);
        expect(nonMcqRes.success).toBe(true);
        if (!nonMcqRes.success) return;
        expect(nonMcqRes.data.sections[0]!.detectedType).toBe('verb-form');
        expect(nonMcqRes.data.sections[0]!.questions[0]!.correctAnswer).toBe('glad');
    });

    it('handles Council Round 2 regressions (non-compromised T/F F-key, sentence word-bank, compact free-text keys, non-doubled [Text N], missing-answer count, Vietnamese Đọc header)', async () => {
        // 1. Non-compromised A. True / B. False MCQ with compact "1. T  2. F" key maps cleanly without clearing F
        const tfMcqSource = [
            'TITLE: Compact TF MCQ',
            'GRADE: 8',
            'PART 1: READING [TYPE: reading-comprehension]',
            'PASSAGE:',
            'Minh walks to school every morning and plays football on Sundays.',
            'Question 1. Minh walks to school.',
            'A. True',
            'B. False',
            'Question 2. Minh hates football.',
            'A. True',
            'B. False',
            'ANSWER KEY',
            '1. T  2. F',
        ].join('\n');
        const tfRes = await parseThcsText(tfMcqSource);
        expect(tfRes.success).toBe(true);
        if (!tfRes.success) return;
        expect(tfRes.data.sections[0]!.questions.map(q => q.correctAnswer)).toEqual(['A', 'B']);
        expect(tfRes.data.warnings.some(w => w.type === 'invalid-answer-key')).toBe(false);
        expect(tfRes.data._pipelineDebug?.unresolvedDefects).toEqual([]);

        // Meanwhile, F on a non-T/F 3-option MCQ is still flagged and cleared
        const badFSource = [
            'TITLE: Invalid F MCQ',
            'GRADE: 8',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. Pick one.',
            'A. cat',
            'B. dog',
            'C. bird',
            'ANSWER KEY',
            '1. F',
        ].join('\n');
        const badFRes = await parseThcsText(badFSource);
        expect(badFRes.success).toBe(true);
        if (!badFRes.success) return;
        expect(badFRes.data.sections[0]!.questions[0]!.correctAnswer).toBe('');
        expect(badFRes.data.warnings.some(w => w.type === 'invalid-answer-key')).toBe(true);

        // 2. Sentence-level reading-cloze-wordbank (no PASSAGE:) preserves Q2+ sentences in reconstructed passage & template
        const sentenceWbSource = [
            'TITLE: Sentence Word Bank',
            'GRADE: 7',
            'PART 1: VOCABULARY [TYPE: reading-cloze-wordbank]',
            '[WORD BANK: apple / banana / cherry]',
            'Question 1. I eat an ______ every morning.',
            'Question 2. Monkeys like ______ very much.',
            'Question 3. She put a ______ on top of the cake.',
            'ANSWER KEY',
            '1. apple 2. banana 3. cherry',
        ].join('\n');
        const wbRes = await parseThcsText(sentenceWbSource);
        expect(wbRes.success).toBe(true);
        if (!wbRes.success) return;
        // Compact free-text line "1. apple 2. banana 3. cherry" splits into 3 distinct answers
        expect(wbRes.data.sections[0]!.questions.map(q => q.correctAnswer)).toEqual(['apple', 'banana', 'cherry']);
        // Sentence-level cloze word-bank passes audit & import attention cleanly without triggering MISSING_READING_PASSAGE
        expect(wbRes.data._pipelineDebug?.unresolvedDefects).toEqual([]);
        expect(classifyThcsImportAttention(wbRes.data, sentenceWbSource)).toEqual([]);
        const wbDraft = convertParsedToThcsDraft(wbRes.data);
        const wbSec = wbDraft.sections[0]!;
        expect(wbSec.passage?.content).toContain('I eat an (1)______ every morning.');
        expect(wbSec.passage?.content).toContain('Monkeys like (2)______ very much.');
        expect(wbSec.passage?.content).toContain('She put a (3)______ on top of the cake.');
        expect(wbSec.questions[0]!.passageTemplate).toContain('___(1)___');
        expect(wbSec.questions[0]!.passageTemplate).toContain('___(2)___');
        expect(wbSec.questions[0]!.passageTemplate).toContain('___(3)___');
        expect(wbSec.questions[0]!.blankMapping).toEqual({ '1': 'apple', '2': 'banana', '3': 'cherry' });

        // 3. Compact free-text splitting handles tabular "1. apple   21. banana" without splitting sentences with stray numbers
        const freeTextKeys = parseThcsStructure([
            'TITLE: Free Text Keys',
            'GRADE: 8',
            'PART 1 [TYPE: sentence-rewrite]',
            'Question 1. Rewrite 1.',
            'Question 2. Rewrite 2.',
            'Question 21. Rewrite 21.',
            'ANSWER KEY',
            '1. She arrived at 5.30 pm. There were 10. Everyone left.',
            '2. apple, 21. banana',
        ].join('\n'), true);
        expect(freeTextKeys.answerKey[1]).toBe('She arrived at 5.30 pm. There were 10. Everyone left.');
        expect(freeTextKeys.answerKey[2]).toBe('apple');
        expect(freeTextKeys.answerKey[21]).toBe('banana');

        // 4. Multi-passage reading with existing [Text 1] / [Text 2] labels does not double the labels
        const multiTextSource = [
            'TITLE: Multi Text Labels',
            'GRADE: 9',
            'PART 1 [TYPE: reading-comprehension]',
            'PASSAGE:',
            '[Text 1]',
            'Anna is a doctor.',
            'Question 1. What is Anna?',
            'A. Doctor', 'B. Pilot',
            'PASSAGE:',
            '[Text 2]',
            'Ben is a pilot.',
            'Question 2. What is Ben?',
            'A. Doctor', 'B. Pilot',
            'ANSWER KEY',
            '1. A',
            '2. B',
        ].join('\n');
        const multiTextRes = await parseThcsText(multiTextSource);
        expect(multiTextRes.success).toBe(true);
        if (!multiTextRes.success) return;
        const multiTextDraft = convertParsedToThcsDraft(multiTextRes.data);
        expect(multiTextDraft.sections[0]!.passage?.content).not.toContain('[Text 1]\n[Text 1]');
        expect(multiTextDraft.sections[0]!.passage?.content).not.toContain('[Text 2]\n[Text 2]');

        // 5. Stray answer keys for non-existent questions do not undercount missing-answer warning
        const strayKeySource = [
            'TITLE: Stray Keys',
            'GRADE: 8',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. First.',
            'A. one', 'B. two',
            'Question 2. Second.',
            'A. one', 'B. two',
            'ANSWER KEY',
            '1. A',
            '99. B',
        ].join('\n');
        const strayKeyRes = await parseThcsText(strayKeySource);
        expect(strayKeyRes.success).toBe(true);
        if (!strayKeyRes.success) return;
        expect(strayKeyRes.data.warnings.some(w => w.type === 'missing-answer' && w.message.includes('1 question(s) are missing'))).toBe(true);

        // 6. Mixed-case Vietnamese "PART 2: Đọc hiểu" inside PASSAGE starts a new section
        const vnHeaderParsed = parseThcsStructure([
            'TITLE: Vietnamese Header',
            'GRADE: 9',
            'PART 1: NGỮ PHÁP [TYPE: mcq-grammar]',
            'PASSAGE:',
            'Intro text without questions.',
            'PART 2: Đọc hiểu',
            'Question 1. Pick one.',
            'A. one', 'B. two',
        ].join('\n'), true);
        expect(vnHeaderParsed.sections.length).toBe(2);
        expect(vnHeaderParsed.sections[1]!.name).toContain('Đọc hiểu');
        expect(vnHeaderParsed.sections[1]!.questions.map(q => q.questionNumber)).toEqual([1]);
    });
});
