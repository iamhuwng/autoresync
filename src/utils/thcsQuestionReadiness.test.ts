import { describe, expect, it } from 'vitest';
import type { THCSSection } from '../types/thcs-test.types';
import {
    buildSectionsFromBlueprint,
    classifyThcsExamPart,
    createThcsSectionFromPreset,
    getBlueprintMetadataPatch,
    getClozeBlankNumbers,
    getContractionVariants,
    getThcsKeySpread,
    getThcsPointBudgetSuggestion,
    getThcsSectionEffectivePoints,
    isThcsClozePassageBound,
    normalizeThcsSectionsForPersistence,
    parseSmartPastedMcq,
    resolveThcsQuestionPoints,
    THCS_EXAM_BLUEPRINTS,
    THCS_SECTION_PRESETS,
} from './thcsQuestionReadiness';
import { markThcsTest } from '../services/thcsAutoMarking.service';

describe('thcsQuestionReadiness Opus helpers', () => {
    it('classifies sections into canonical Vietnamese exam parts', () => {
        const listening = { id: 's1', name: 'Part 1: Listening', questions: [], externalAudioRequired: true } as unknown as THCSSection;
        const phonetics = createThcsSectionFromPreset(THCS_SECTION_PRESETS[0]!, 1);
        const reading = createThcsSectionFromPreset(THCS_SECTION_PRESETS.find((p) => p.id === 'reading-cloze-mcq')!, 2);
        const writing = createThcsSectionFromPreset(THCS_SECTION_PRESETS.find((p) => p.id === 'sentence-rewrite')!, 3);
        const grammar = createThcsSectionFromPreset(THCS_SECTION_PRESETS.find((p) => p.id === 'mcq-grammar')!, 4);

        expect(classifyThcsExamPart(listening)).toBe('listening');
        expect(classifyThcsExamPart(phonetics)).toBe('phonetics');
        expect(classifyThcsExamPart(reading)).toBe('reading');
        expect(classifyThcsExamPart(writing)).toBe('writing');
        expect(classifyThcsExamPart(grammar)).toBe('vocab-grammar');
    });

    it('detects 10-point budget imbalance and suggests a clean one-click fix', () => {
        const grammar = { ...createThcsSectionFromPreset(THCS_SECTION_PRESETS[2]!, 0), totalPoints: 6 };
        const writing = { ...createThcsSectionFromPreset(THCS_SECTION_PRESETS[8]!, 1), totalPoints: 3 };
        const suggestion = getThcsPointBudgetSuggestion([grammar, writing], 10);

        expect(suggestion.totalPoints).toBe(9);
        expect(suggestion.delta).toBe(1);
        expect(suggestion.isBalanced).toBe(false);
        expect(suggestion.fixOption).not.toBeNull();
        expect(suggestion.fixOption?.sectionId).toBe(writing.id);
        expect(suggestion.fixOption?.nextTotalPoints).toBe(4);
    });

    it('computes A/B/C/D key spread and flags >40% skew on 8+ keyed MCQs', () => {
        const makeMcq = (idx: number, ans: 'A' | 'B' | 'C' | 'D') => ({
            id: `q-${idx}`,
            questionNumber: idx + 1,
            type: 'mcq-grammar' as const,
            questionText: 'Stem',
            options: ['1', '2', '3', '4'],
            correctAnswer: ans,
        });
        const skewedSection = {
            id: 's1',
            name: 'Grammar',
            questions: [
                makeMcq(0, 'A'),
                makeMcq(1, 'A'),
                makeMcq(2, 'A'),
                makeMcq(3, 'A'),
                makeMcq(4, 'A'),
                makeMcq(5, 'B'),
                makeMcq(6, 'C'),
                makeMcq(7, 'D'),
            ],
        } as unknown as THCSSection;

        const spread = getThcsKeySpread([skewedSection]);
        expect(spread.total).toBe(8);
        expect(spread.dominantLetter).toBe('A');
        expect(spread.dominantPct).toBe(63);
        expect(spread.isSkewed).toBe(true);
    });

    it('auto-splits smart-pasted MCQ with optional trailing Answer key', () => {
        const raw = `Question 12. She ___ to school every day.
A. go
B. goes
C. going
D. gone
Answer: B`;
        const parsed = parseSmartPastedMcq(raw);
        expect(parsed).toEqual({
            questionText: 'She ___ to school every day.',
            options: ['go', 'goes', 'going', 'gone'],
            correctAnswer: 'B',
        });

        expect(parseSmartPastedMcq('Just a normal sentence without choices.')).toBeNull();
    });

    it('generates English contraction variants in both directions', () => {
        expect(getContractionVariants("didn't go")).toContain('did not go');
        expect(getContractionVariants('does not work')).toContain("doesn't work");
        expect(getContractionVariants('walks')).toEqual([]);
    });

    it('builds valid 10-point exam blueprints with sequential numbering and passage containers', () => {
        const midterm = THCS_EXAM_BLUEPRINTS[0]!;
        const sections = buildSectionsFromBlueprint(midterm);
        const totalQuestions = sections.reduce((sum, s) => sum + s.questions.length, 0);
        const totalPoints = sections.reduce((sum, s) => sum + s.totalPoints, 0);

        expect(totalQuestions).toBe(midterm.totalQuestions);
        expect(totalPoints).toBe(10);
        expect(sections[0]!.questions[0]!.questionNumber).toBe(1);
        expect(sections[sections.length - 1]!.questions.at(-1)!.questionNumber).toBe(totalQuestions);

        const clozeSec = sections.find((s) => s.questions.some(isThcsClozePassageBound));
        expect(clozeSec?.passage).toBeDefined();

        expect(getBlueprintMetadataPatch(midterm)).toEqual({
            duration: 45,
            examType: 'giữa kì',
        });
    });

    it('resolves identical point totals across editor budget, normalized persistence, and auto-marking', () => {
        const manualSection = {
            id: 'sec-manual',
            name: 'Manual Section',
            order: 0,
            pointMode: 'manual',
            totalPoints: 4, // intentionally stale stored total
            instructionText: '',
            isCustomInstruction: false,
            layout: 'single-column',
            questions: [
                { id: 'q1', questionNumber: 1, type: 'mcq-grammar', questionText: 'Stem 1', options: ['a', 'b', 'c', 'd'], correctAnswer: 'A', points: 10 },
                { id: 'q2', questionNumber: 2, type: 'mcq-grammar', questionText: 'Stem 2', options: ['a', 'b', 'c', 'd'], correctAnswer: 'B' },
            ],
        } as unknown as THCSSection;

        expect(resolveThcsQuestionPoints(manualSection, manualSection.questions[0]!)).toBe(10);
        expect(resolveThcsQuestionPoints(manualSection, manualSection.questions[1]!)).toBe(0);
        expect(getThcsSectionEffectivePoints(manualSection)).toBe(10);

        const normalized = normalizeThcsSectionsForPersistence([manualSection]);
        expect(normalized[0]!.totalPoints).toBe(10);

        const graded = markThcsTest('t1', 's1', normalized, { '1': 'A', '2': 'B' });
        expect(graded.maxPoints).toBe(10);
        expect(graded.totalPoints).toBe(10);
    });

    it('matches THCSClozeRenderer by only recognizing numbered ___(N)___ blanks and prunes removed blanks before grading', () => {
        expect(getClozeBlankNumbers('Plain ___ blank without number')).toEqual([]);
        expect(getClozeBlankNumbers('Word ___(2)___ then ___(1)___')).toEqual([1, 2]);

        // Reproduces Astra finding: blank 2 was removed from passage, leaving stale key 2 in blankMapping.
        // Answering blank 1 correctly must earn full 10/10, not 5/10.
        const clozeSection = {
            id: 'sec-cloze',
            name: 'Cloze',
            order: 0,
            pointMode: 'auto',
            totalPoints: 10,
            instructionText: '',
            isCustomInstruction: false,
            layout: 'single-column',
            questions: [
                {
                    id: 'q-cloze',
                    questionNumber: 1,
                    type: 'reading-cloze-wordbank',
                    questionText: '',
                    passageTemplate: 'The ___(1)___ sat on the mat.',
                    wordBank: ['cat', 'dog'],
                    blankMapping: { 1: 'cat', 2: 'dog' },
                    correctAnswer: '' as any,
                },
            ],
        } as unknown as THCSSection;

        const graded = markThcsTest('t1', 's1', [clozeSection], { '1': ['', 'cat'] });
        expect(graded.totalPoints).toBe(10);
        expect(graded.maxPoints).toBe(10);

        const persisted = normalizeThcsSectionsForPersistence([clozeSection]);
        expect(persisted[0]!.questions[0]!.blankMapping).toEqual({ 1: 'cat' });
    });
});
