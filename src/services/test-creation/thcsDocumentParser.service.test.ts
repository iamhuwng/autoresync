/**
 * Unit tests for the real THCS Block Parser, Type Classifier, and Structural Audit.
 * Imports directly from production modules — no copied regexes.
 */
import { describe, it, expect } from 'vitest';
import {
    preCleanText,
    isStep0Output,
    parseThcsStructure,
    extractExplicitTypeTag,
    splitInlineOptions,
} from './thcs-block-parser';
import { classifyQuestionTypes, reclassifyByContent } from './thcs-type-classifier';
import { auditParsedTest, isRepairAcceptable } from './thcs-structural-audit';
import { convertParsedToThcsDraft } from './thcs-draft-converter';

describe('preCleanText — Marker Preservation & Markdown Normalization', () => {
    it('preserves **bold**, __underline__, *italic*, and {{}} markers inside prose', () => {
        expect(preCleanText('The word **important** is key.')).toBe('The word **important** is key.');
        expect(preCleanText('The __underlined__ word in the passage.')).toBe('The __underlined__ word in the passage.');
        expect(preCleanText('The *emphasized* word.')).toBe('The *emphasized* word.');
        expect(preCleanText('A. {{pro.nun.ci.a.tion}}  B. {{com.mu.ni.ca.tion}}'))
            .toBe('A. {{pro.nun.ci.a.tion}}  B. {{com.mu.ni.ca.tion}}');
        expect(preCleanText('The word {{essential}} in the passage is closest in meaning to:'))
            .toBe('The word {{essential}} in the passage is closest in meaning to:');
    });

    it('strips [cite_start], [cite: N], code fences, leading #, and normalizes line endings', () => {
        expect(preCleanText('Question 1. [cite_start] What is the answer?')).toBe('Question 1.  What is the answer?');
        expect(preCleanText('Some text [cite: 1, 2, 3] here.')).toBe('Some text  here.');
        expect(preCleanText('## Section A\n### Part 1\nContent here.')).toBe('Section A\nPart 1\nContent here.');
        expect(preCleanText('Line 1\r\nLine 2\r\nLine 3')).toBe('Line 1\nLine 2\nLine 3');
        expect(preCleanText('Para 1\n\n\n\nPara 2')).toBe('Para 1\n\nPara 2');
        expect(preCleanText('```text\nTITLE: Sample\n```')).toBe('TITLE: Sample');
    });

    it('normalizes markdown-bolded structural tokens at column 0 without touching passage bolding', () => {
        const input = [
            '**TITLE:** Unit 4 Test',
            '**GRADE:** 10',
            '**PART 1 [TYPE: reading-comprehension]**',
            '**PASSAGE:**',
            'A **bold** word in prose.',
            '**Question 1.** What does it mean?',
            '**A.** First option',
        ].join('\n');

        const cleaned = preCleanText(input);
        expect(cleaned).toContain('TITLE: Unit 4 Test');
        expect(cleaned).toContain('GRADE: 10');
        expect(cleaned).toContain('PART 1 [TYPE: reading-comprehension]');
        expect(cleaned).toContain('PASSAGE:');
        expect(cleaned).toContain('A **bold** word in prose.');
        expect(cleaned).toContain('Question 1. What does it mean?');
        expect(cleaned).toContain('A. First option');
    });
});

describe('isStep0Output — Gate Check (FR-1)', () => {
    it('accepts canonical and markdown-bolded Step 0 output', () => {
        expect(isStep0Output('TITLE: Test\nGRADE: 8\nI. PRONUNCIATION [TYPE: pronunciation]\nQuestion 1. Hi')).toBe(true);
        expect(isStep0Output('TITLE: Test\nPart A – Grammar [TYPE: mcq-grammar]\nQuestion 1. She ______ school.')).toBe(true);
        expect(isStep0Output('EXAM TYPE: Final\nSection I – Reading\nRead the passage.')).toBe(true);
        expect(isStep0Output('**TITLE:** Bold Test\n**PART 1 [TYPE: mcq-grammar]**\n**Question 1.** Hi')).toBe(true);
    });

    it('rejects non-Step-0 text and does not let empty Roman numerals pass', () => {
        expect(isStep0Output('Hello world, this is just random text.')).toBe(false);
        expect(isStep0Output('TITLE: Some Test\nGRADE: 7\n. Leading dot should not pass as Roman numeral')).toBe(false);
        expect(isStep0Output('I. PRONUNCIATION [TYPE: pronunciation]\nQuestion 1. A. head B. bread')).toBe(false);
        expect(isStep0Output('')).toBe(false);
    });
});

describe('thcs-block-parser — Strict Grammar & Edge Cases', () => {
    it('extracts GRADE: 10, DURATION: 50 minutes, EXAM TYPE, and TITLE accurately', () => {
        const text = [
            'TITLE: UNIT 4 TEST',
            'GRADE: 10',
            'DURATION: 50 minutes',
            'EXAM TYPE: unit 4',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. Test',
            'A. a',
            'B. b',
            'C. c',
            'D. d',
        ].join('\n');

        const parsed = parseThcsStructure(text);
        expect(parsed.metadata).toEqual({
            title: 'UNIT 4 TEST',
            gradeLevel: 10,
            duration: 50,
            examType: 'unit 4',
        });
    });

    it('keeps passage prose starting with "A ", "I ", numbers, "Partly", and "Key" intact', () => {
        const text = [
            'TITLE: Tricky Prose Test',
            'GRADE: 10',
            'PART 1 [TYPE: reading-comprehension]',
            'Read the passage and answer the questions.',
            '',
            'PASSAGE:',
            'A Training Course for Volunteers',
            '',
            'A post appears after dinner.',
            'I hope you are well and enjoying a calm week.',
            'Did you know 100 students joined?',
            'Partly because of the rain, classes moved inside.',
            'Key benefits include teamwork and keyboard skills.',
            'Civil rights and mill workers were discussed.',
            '',
            'Question 1. What is the passage about?',
            'A. Volunteering',
            'B. Sports',
            'C. Cooking',
            'D. Music',
            '',
            'ANSWER KEY',
            '1. A',
        ].join('\n');

        const parsed = parseThcsStructure(text);
        classifyQuestionTypes(parsed.sections);
        reclassifyByContent(parsed.sections);

        expect(parsed.sections).toHaveLength(1);
        const sec = parsed.sections[0]!;
        expect(sec.detectedType).toBe('reading-comprehension');
        expect(sec.typeConfidence).toBe(99);
        expect(sec.instructionText).toBe('Read the passage and answer the questions.');
        expect(sec.passageText).toContain('A Training Course for Volunteers');
        expect(sec.passageText).toContain('A post appears after dinner.');
        expect(sec.passageText).toContain('I hope you are well');
        expect(sec.passageText).toContain('100 students joined?');
        expect(sec.passageText).toContain('Partly because of the rain');
        expect(sec.passageText).toContain('Key benefits include teamwork');
        expect(sec.questions).toHaveLength(1);
        expect(sec.questions[0]!.options).toEqual(['Volunteering', 'Sports', 'Cooking', 'Music']);
        expect(sec.questions[0]!.correctAnswer).toBe('A');
    });

    it('keeps dialogue speaker lines A:/B: in question text instead of turning them into options', () => {
        const text = [
            'TITLE: Dialogue Test',
            'GRADE: 9',
            'PART 1 [TYPE: dialogue-response]',
            'Choose the best response.',
            'Question 1.',
            'A: Would you like some tea?',
            'B: ______',
            'A. Yes, please.',
            'B. No, I am.',
            'C. Thank you much.',
            'D. Here you go.',
            'ANSWER KEY',
            '1. A',
        ].join('\n');

        const parsed = parseThcsStructure(text);
        expect(parsed.sections[0]!.questions[0]!.options).toEqual([
            'Yes, please.',
            'No, I am.',
            'Thank you much.',
            'Here you go.',
        ]);
        expect(parsed.sections[0]!.questions[0]!.text).toContain('A: Would you like some tea?');
        expect(parsed.sections[0]!.questions[0]!.text).toContain('B: ______');
    });

    it('parses inline options on a single question line (pronunciation example)', () => {
        const split = splitInlineOptions('A. {{a}}ccept  B. {{e}}ducate  C. {{a}}chieve  D. {{a}}pply');
        expect(split).toEqual({
            stem: '',
            options: ['{{a}}ccept', '{{e}}ducate', '{{a}}chieve', '{{a}}pply'],
            labels: ['A', 'B', 'C', 'D'],
        });

        const text = [
            'TITLE: Pronunciation',
            'GRADE: 9',
            'I. PHONETICS [TYPE: pronunciation]',
            'Question 1. A. {{a}}ccept  B. {{e}}ducate  C. {{a}}chieve  D. {{a}}pply',
            'ANSWER KEY',
            '1. B',
        ].join('\n');

        const parsed = parseThcsStructure(text);
        expect(parsed.sections[0]!.questions[0]!.options).toEqual([
            '{{a}}ccept',
            '{{e}}ducate',
            '{{a}}chieve',
            '{{a}}pply',
        ]);
    });

    it('preserves [Figure: ...] lines, wrapped option continuations, and multiple PASSAGE blocks', () => {
        const text = [
            'TITLE: Signs Test',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-sign-notice]',
            'Look at each sign.',
            'PASSAGE:',
            'NO SMOKING',
            '[Figure: A crossed-out cigarette icon]',
            'Question 1. What does this sign mean?',
            'A. You must not smoke',
            'anywhere inside this building.',
            'B. Smoking is free.',
            'C. Buy cigarettes here.',
            'D. Smoking area ahead.',
            'PASSAGE:',
            'KEEP OFF THE GRASS',
            'Question 2. What does the second sign mean?',
            'A. Do not walk on the grass.',
            'B. Water the grass.',
            'C. Cut the grass.',
            'D. Sit on the grass.',
            'ANSWER KEY',
            '1. A',
            '2. A',
        ].join('\n');

        const parsed = parseThcsStructure(text);
        const sec = parsed.sections[0]!;
        expect(sec.passageText).toContain('NO SMOKING');
        expect(sec.passageText).toContain('KEEP OFF THE GRASS');
        expect(sec.questions[0]!.text).toContain('[Figure: A crossed-out cigarette icon]');
        expect(sec.questions[0]!.options![0]).toBe('You must not smoke anywhere inside this building.');
        expect(sec.questions).toHaveLength(2);
    });

    it('does not merge sub-parts (a)/(b) when their explicit [TYPE] tags differ', () => {
        const text = [
            'TITLE: Subparts Test',
            'GRADE: 9',
            'Choose the best answer (a) [TYPE: mcq-grammar]',
            'Question 1. She ______ home.',
            'A. go',
            'B. goes',
            'C. going',
            'D. gone',
            'Choose the best answer (b) [TYPE: verb-form]',
            'Question 2. He ______ (play) tennis yesterday.',
            'ANSWER KEY',
            '1. B',
            '2. played',
        ].join('\n');

        const parsed = parseThcsStructure(text);
        classifyQuestionTypes(parsed.sections);
        expect(parsed.sections).toHaveLength(2);
        expect(parsed.sections[0]!.detectedType).toBe('mcq-grammar');
        expect(parsed.sections[0]!.instructionText).toBe('Choose the best answer (a)');
        expect(parsed.sections[1]!.detectedType).toBe('verb-form');
        expect(parsed.sections[1]!.instructionText).toBe('Choose the best answer (b)');
    });

    it('recognizes bare PART 1 and PART 10 headers without dropping pre-section content', () => {
        const text = [
            'TITLE: Parts Test',
            'GRADE: 9',
            'PART 1',
            'Choose the best answer.',
            'Question 1. First question.',
            'A. one',
            'B. two',
            'C. three',
            'D. four',
            'PART 10',
            'Choose the best answer.',
            'Question 2. Second question.',
            'A. a',
            'B. b',
            'C. c',
            'D. d',
            'ANSWER KEY',
            '1. A',
            '2. B',
        ].join('\n');

        const parsed = parseThcsStructure(text);
        expect(parsed.sections).toHaveLength(2);
        expect(parsed.sections[0]!.name).toBe('PART 1');
        expect(parsed.sections[1]!.name).toBe('PART 10');
        expect(parsed.sections.flatMap(s => s.questions).map(q => q.questionNumber)).toEqual([1, 2]);
    });

    it('parses [TYPE: ...] tags anywhere on header line and normalizes underscores', () => {
        expect(extractExplicitTypeTag('II. GRAMMAR [TYPE: verb-form] (2 điểm)')).toBe('verb-form');
        expect(extractExplicitTypeTag('PART 1 [TYPE: reading_comprehension]')).toBe('reading-comprehension');
    });

    it('parses compact, spaced, annotated, and free-text answer keys cleanly', () => {
        const text = [
            'TITLE: Answer Key Variants',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-grammar]',
            'Question 1. Q1',
            'A. a', 'B. b', 'C. c', 'D. d',
            'Question 2. Q2',
            'A. a', 'B. b', 'C. c', 'D. d',
            'Question 3. Q3',
            'A. a', 'B. b', 'C. c', 'D. d',
            'Question 4. Q4',
            'A. a', 'B. b', 'C. c', 'D. d',
            'PART 2 [TYPE: verb-form]',
            'Question 5. She ______ (go).',
            'ANSWER KEY',
            '1. B  2. C',
            '3 - D',
            '4. A (because of tense)',
            '5. went',
        ].join('\n');

        const parsed = parseThcsStructure(text);
        expect(parsed.answerKey).toEqual({
            1: 'B',
            2: 'C',
            3: 'D',
            4: 'A',
            5: 'went',
        });
    });

    it('never lets [WORD BANK: stress / relax] hijack classification to word-stress', () => {
        const text = [
            'TITLE: Word Bank Test',
            'GRADE: 9',
            'PART 1',
            'Fill in each blank with one word from the box.',
            '[WORD BANK: stress / relax / healthy / sign]',
            'PASSAGE:',
            'Too much (1)______ is bad.',
            'Question 1.',
            'ANSWER KEY',
            '1. stress',
        ].join('\n');

        const parsed = parseThcsStructure(text);
        classifyQuestionTypes(parsed.sections);
        expect(parsed.sections[0]!.detectedType).toBe('reading-cloze-wordbank');
        expect(parsed.sections[0]!.wordBank).toBe('stress / relax / healthy / sign');
    });

    it('never turns reading-comprehension stems into a fake passage in convertParsedToThcsDraft', () => {
        const draft = convertParsedToThcsDraft({
            metadata: { title: 'Test', gradeLevel: 10, duration: 45 },
            answerKey: { 1: 'A' },
            warnings: [],
            overallConfidence: 99,
            sections: [{
                name: '[TYPE: reading-comprehension]',
                instructionText: 'Read the passage and answer the questions.',
                startLine: 0,
                endLine: 5,
                detectedType: 'reading-comprehension',
                explicitType: 'reading-comprehension',
                typeConfidence: 99,
                passageText: '',
                questions: [{
                    questionNumber: 1,
                    text: 'Where in the passage does the following sentence best fit? Instead, it often depends on calm decisions.',
                    type: 'reading-comprehension',
                    options: ['[I]', '[II]', '[III]', '[IV]'],
                    correctAnswer: 'D',
                }],
            }],
        });

        expect(draft.sections[0]!.passageContent).toBe('');
        expect(draft.sections[0]!.passageTitle).toBe('Reading Comprehension');
    });
});

describe('thcs-structural-audit & isRepairAcceptable', () => {
    it('rejects AI repair outputs that drop questions or mutate explicit [TYPE] tags', () => {
        const source = [
            'TITLE: Fidelity Guard Test',
            'GRADE: 9',
            'PART 1 [TYPE: reading-comprehension]',
            'Read the passage.',
            'Question 1. Missing passage and options.',
            'ANSWER KEY',
            '1. A',
        ].join('\n');

        const beforeParsed = parseThcsStructure(source);
        classifyQuestionTypes(beforeParsed.sections);
        const beforeAudit = auditParsedTest(beforeParsed, source);
        expect(beforeAudit.defects.length).toBeGreaterThan(0);

        // Truncated AI reply (only answer key)
        const truncatedParsed = parseThcsStructure('ANSWER KEY\n1. A');
        const truncatedAudit = auditParsedTest(truncatedParsed, source);
        expect(isRepairAcceptable(
            { parsed: beforeParsed, audit: beforeAudit },
            { parsed: truncatedParsed, audit: truncatedAudit },
        ).accepted).toBe(false);

        // AI reply that mutated [TYPE: reading-comprehension] -> [TYPE: mcq-sign-notice]
        const mutatedText = [
            'TITLE: Fidelity Guard Test',
            'GRADE: 9',
            'PART 1 [TYPE: mcq-sign-notice]',
            'Read the passage.',
            'PASSAGE:',
            'Some text.',
            'Question 1. Fixed options.',
            'A. one', 'B. two', 'C. three', 'D. four',
            'ANSWER KEY',
            '1. A',
        ].join('\n');
        const mutatedParsed = parseThcsStructure(mutatedText);
        classifyQuestionTypes(mutatedParsed.sections);
        const mutatedAudit = auditParsedTest(mutatedParsed, source);
        expect(isRepairAcceptable(
            { parsed: beforeParsed, audit: beforeAudit },
            { parsed: mutatedParsed, audit: mutatedAudit },
        ).accepted).toBe(false);
    });
});
