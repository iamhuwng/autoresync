import type { MCQIntent, THCSQuestion, THCSQuestionType, THCSSection, THCSTestMetadata } from '../types/thcs-test.types';
import { INSTRUCTION_TEMPLATES } from '../types/thcs-test.types';

export function isThcsMcqQuestion(question: Pick<THCSQuestion, 'type'>): boolean {
    return question.type in INSTRUCTION_TEMPLATES;
}

export function isThcsFillInQuestion(question: Pick<THCSQuestion, 'type'>): boolean {
    return question.type === 'verb-form' || question.type === 'word-form';
}

export function isThcsWritingQuestion(question: Pick<THCSQuestion, 'type'>): boolean {
    return question.type === 'sentence-rewrite' || question.type === 'sentence-rewrite-keyword';
}

export function isThcsClozeQuestion(question: Pick<THCSQuestion, 'type'>): boolean {
    return question.type === 'reading-cloze-wordbank';
}

export function isThcsPassageReadingQuestion(question: Pick<THCSQuestion, 'type' | 'intent'>): boolean {
    const t = question.intent || question.type;
    return (
        t === 'reading-cloze-mcq' ||
        t === 'reading-comprehension' ||
        t === 'reading-announcement' ||
        t === 'reading-cloze-wordbank'
    );
}

export function isThcsClozePassageBound(question: Pick<THCSQuestion, 'type' | 'intent'>): boolean {
    const t = question.intent || question.type;
    return t === 'reading-cloze-mcq' || t === 'reading-cloze-wordbank';
}

export function getFillInTemplateText(question: Pick<THCSQuestion, 'sentenceTemplate' | 'questionText'>): string {
    return question.sentenceTemplate || question.questionText || '';
}

export function getFillInBlankCount(question: Pick<THCSQuestion, 'sentenceTemplate' | 'questionText' | 'blankAnswers'>): number {
    const template = getFillInTemplateText(question);
    const matches = template.match(/___/g);
    if (matches && matches.length > 0) return matches.length;
    return question.blankAnswers?.length || 0;
}

export function getWritingOriginalText(question: Pick<THCSQuestion, 'originalSentence' | 'questionText'>): string {
    return question.originalSentence || question.questionText || '';
}

export function getClozeBlankNumbers(passageTemplate?: string): number[] {
    if (!passageTemplate) return [];
    // Matches THCSClozeRenderer.tsx strictly: only ___(N)___ markers render student dropdowns.
    const numberedRegex = /___\((\d+)\)___/g;
    const numbered: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = numberedRegex.exec(passageTemplate)) !== null) {
        const num = parseInt(match[1]!, 10);
        if (!numbered.includes(num)) numbered.push(num);
    }
    return numbered.sort((a, b) => a - b);
}

/**
 * Keeps only blankMapping entries whose blank number still exists in the passage template.
 * Prevents deleted Cloze blanks from inflating the auto-grading divisor.
 */
export function pruneClozeBlankMapping(
    passageTemplate: string | undefined,
    blankMapping: Record<number, string> | undefined,
): Record<number, string> {
    if (!blankMapping) return {};
    if (!passageTemplate?.trim()) return { ...blankMapping };
    const activeSet = new Set(getClozeBlankNumbers(passageTemplate));
    const pruned: Record<number, string> = {};
    for (const [key, value] of Object.entries(blankMapping)) {
        const num = Number(key);
        if (activeSet.has(num) && value) {
            pruned[num] = value;
        }
    }
    return pruned;
}

export function isThcsQuestionAnswered(question: THCSQuestion): boolean {
    if (question.type === 'raw-text-fallback') return true;

    if (isThcsFillInQuestion(question)) {
        const blankCount = getFillInBlankCount(question);
        if (blankCount === 0) return false;
        const answers = question.blankAnswers || [];
        for (let i = 0; i < blankCount; i++) {
            const accepted = answers[i]?.acceptedAnswers || [];
            if (!accepted.some((value) => value.trim().length > 0)) {
                return false;
            }
        }
        return true;
    }

    if (isThcsWritingQuestion(question)) {
        return Boolean(question.modelAnswers?.some((value) => value.trim().length > 0));
    }

    if (isThcsClozeQuestion(question)) {
        const blanks = getClozeBlankNumbers(question.passageTemplate || question.questionText);
        if (blanks.length === 0) return false;
        const mapping = question.blankMapping || {};
        return blanks.every((blankNum) => Boolean(mapping[blankNum]?.trim()));
    }

    return Boolean(question.correctAnswer?.trim());
}

export function getThcsQuestionAnswerSummary(question: THCSQuestion): {
    answered: boolean;
    label: string;
} {
    const answered = isThcsQuestionAnswered(question);
    if (!answered) {
        return { answered: false, label: 'Missing' };
    }
    if (isThcsMcqQuestion(question)) {
        return { answered: true, label: question.correctAnswer };
    }
    if (isThcsFillInQuestion(question)) {
        const first = question.blankAnswers?.[0]?.acceptedAnswers?.[0]?.trim() || '';
        const count = getFillInBlankCount(question);
        if (count === 1 && first && first.length <= 12) {
            return { answered: true, label: first };
        }
        return { answered: true, label: `${count} blank${count === 1 ? '' : 's'}` };
    }
    if (isThcsClozeQuestion(question)) {
        const count = getClozeBlankNumbers(question.passageTemplate || question.questionText).length;
        return { answered: true, label: `${count} mapped` };
    }
    if (isThcsWritingQuestion(question)) {
        const count = (question.modelAnswers || []).filter((a) => a.trim().length > 0).length;
        return { answered: true, label: `${count} model${count === 1 ? '' : 's'}` };
    }
    return { answered: true, label: 'Set' };
}

export function getThcsAnswerKeyStats(sections: THCSSection[]): {
    totalQuestions: number;
    answeredCount: number;
    missingCount: number;
    percentage: number;
} {
    let totalQuestions = 0;
    let answeredCount = 0;

    for (const section of sections) {
        for (const question of section.questions) {
            if (question.type === 'raw-text-fallback') continue;
            totalQuestions += 1;
            if (isThcsQuestionAnswered(question)) {
                answeredCount += 1;
            }
        }
    }

    const missingCount = Math.max(0, totalQuestions - answeredCount);
    const percentage = totalQuestions > 0 ? Math.round((answeredCount / totalQuestions) * 100) : 0;

    return { totalQuestions, answeredCount, missingCount, percentage };
}

/**
 * Canonical per-question point resolver shared by THCS Studio, Editing Modal,
 * persistence payloads, and thcsAutoMarking.service.ts so displayed, saved, and graded totals never diverge.
 */
export function resolveThcsQuestionPoints(
    section: Pick<THCSSection, 'pointMode' | 'totalPoints' | 'questions'>,
    question: Pick<THCSQuestion, 'points'>,
): number {
    if (section.pointMode === 'manual') {
        const val = Number(question.points);
        return Number.isFinite(val) && val > 0 ? val : 0;
    }
    const count = section.questions.length;
    if (count === 0) return 0;
    const total = Number(section.totalPoints);
    return Number.isFinite(total) && total > 0 ? total / count : 0;
}

export function getThcsSectionEffectivePoints(section: Pick<THCSSection, 'pointMode' | 'totalPoints' | 'questions'>): number {
    if (section.pointMode === 'manual') {
        const sum = section.questions.reduce(
            (acc, question) => acc + resolveThcsQuestionPoints(section, question),
            0,
        );
        return Math.round(sum * 100) / 100;
    }
    const total = Number(section.totalPoints);
    return Number.isFinite(total) && total > 0 ? Math.round(total * 100) / 100 : 0;
}

export function normalizeThcsSectionsForPersistence(sections: THCSSection[]): THCSSection[] {
    return recalculateThcsQuestionNumbers(sections).map((section) => ({
        ...section,
        totalPoints: getThcsSectionEffectivePoints(section),
        questions: section.questions.map((question) =>
            isThcsClozeQuestion(question)
                ? {
                    ...question,
                    blankMapping: pruneClozeBlankMapping(
                        question.passageTemplate || question.questionText,
                        question.blankMapping,
                    ),
                }
                : question,
        ),
    }));
}

export function recalculateThcsQuestionNumbers(sections: THCSSection[]): THCSSection[] {
    let globalNumber = 1;
    return sections.map((section, order) => ({
        ...section,
        order,
        questions: section.questions.map((question) => ({
            ...question,
            questionNumber: globalNumber++,
        })),
    }));
}

// ─── Exam Part Grouping (for 16+ section rails & Review tables) ──

export type ThcsExamPartKey = 'listening' | 'phonetics' | 'vocab-grammar' | 'reading' | 'writing';

export interface ThcsExamPartMeta {
    key: ThcsExamPartKey;
    label: string;
    color: string;
}

export const THCS_EXAM_PARTS: readonly ThcsExamPartMeta[] = [
    { key: 'listening', label: 'Listening', color: '#0284c7' },
    { key: 'phonetics', label: 'Phonetics', color: '#4d44e3' },
    { key: 'vocab-grammar', label: 'Vocabulary & Grammar', color: '#6366f1' },
    { key: 'reading', label: 'Reading', color: '#0d9488' },
    { key: 'writing', label: 'Writing', color: '#d97706' },
];

export function classifyThcsExamPart(section: THCSSection): ThcsExamPartKey {
    if (section.externalAudio || section.externalAudioRequired || /listen/i.test(section.name)) {
        return 'listening';
    }
    const first = section.questions.find((q) => q.type !== 'raw-text-fallback');
    const t = first?.intent || first?.type || '';
    if (t === 'pronunciation' || t === 'word-stress' || /pronun|stress|phonetic/i.test(section.name)) {
        return 'phonetics';
    }
    if (
        t === 'reading-cloze-mcq' ||
        t === 'reading-comprehension' ||
        t === 'reading-announcement' ||
        t === 'reading-cloze-wordbank' ||
        t === 'word-reference' ||
        /reading|passage|cloze/i.test(section.name)
    ) {
        return 'reading';
    }
    if (
        t === 'sentence-rewrite' ||
        t === 'sentence-rewrite-keyword' ||
        t === 'sentence-arrangement' ||
        t === 'closest-meaning' ||
        /writing|rewrite|arrangement/i.test(section.name)
    ) {
        return 'writing';
    }
    return 'vocab-grammar';
}

// ─── 10-Point Budget Advisor ─────────────────────────────────────

export interface ThcsPointBudgetSuggestion {
    targetPoints: number;
    totalPoints: number;
    delta: number;
    isBalanced: boolean;
    parts: Array<{
        key: ThcsExamPartKey;
        label: string;
        color: string;
        points: number;
        questionCount: number;
    }>;
    fixOption: {
        sectionIndex: number;
        sectionId: string;
        sectionName: string;
        nextTotalPoints: number;
        perQuestionLabel: string;
    } | null;
}

export function getThcsPointBudgetSuggestion(
    sections: THCSSection[],
    targetPoints = 10,
): ThcsPointBudgetSuggestion {
    const partMap = new Map<ThcsExamPartKey, { points: number; questionCount: number }>();
    for (const part of THCS_EXAM_PARTS) {
        partMap.set(part.key, { points: 0, questionCount: 0 });
    }

    let totalPoints = 0;
    sections.forEach((sec) => {
        const pts = getThcsSectionEffectivePoints(sec);
        totalPoints += pts;
        const partKey = classifyThcsExamPart(sec);
        const entry = partMap.get(partKey)!;
        entry.points = +(entry.points + pts).toFixed(2);
        entry.questionCount += sec.questions.length;
    });

    totalPoints = +totalPoints.toFixed(2);
    const delta = +(targetPoints - totalPoints).toFixed(2);
    const isBalanced = Math.abs(delta) < 0.005;

    let fixOption: ThcsPointBudgetSuggestion['fixOption'] = null;
    if (!isBalanced && sections.length > 0) {
        // Prefer adjusting an auto-mode section (writing or last non-empty) whose new per-Q point is a clean multiple of 0.05
        const candidates = sections
            .map((sec, index) => ({ sec, index }))
            .filter(({ sec }) => sec.pointMode !== 'manual' && sec.questions.length > 0)
            .sort((a, b) => {
                const aWrite = classifyThcsExamPart(a.sec) === 'writing' ? 0 : 1;
                const bWrite = classifyThcsExamPart(b.sec) === 'writing' ? 0 : 1;
                if (aWrite !== bWrite) return aWrite - bWrite;
                return b.index - a.index;
            });

        for (const { sec, index } of candidates) {
            const nextTotal = +(getThcsSectionEffectivePoints(sec) + delta).toFixed(2);
            if (nextTotal <= 0) continue;
            const perQ = nextTotal / sec.questions.length;
            const cleanStep = Math.abs(Math.round(perQ * 20) - perQ * 20) < 0.001;
            if (cleanStep || !fixOption) {
                fixOption = {
                    sectionIndex: index,
                    sectionId: sec.id,
                    sectionName: sec.name || `Section ${index + 1}`,
                    nextTotalPoints: nextTotal,
                    perQuestionLabel: `${+perQ.toFixed(2)}/Q`,
                };
                if (cleanStep) break;
            }
        }
    }

    return {
        targetPoints,
        totalPoints,
        delta,
        isBalanced,
        parts: THCS_EXAM_PARTS.map((meta) => ({
            ...meta,
            points: partMap.get(meta.key)!.points,
            questionCount: partMap.get(meta.key)!.questionCount,
        })).filter((p) => p.questionCount > 0 || p.points > 0),
        fixOption,
    };
}

// ─── Key-Spread Tally (A/B/C/D balance check) ───────────────────

export interface ThcsKeySpread {
    counts: Record<'A' | 'B' | 'C' | 'D', number>;
    total: number;
    dominantLetter: 'A' | 'B' | 'C' | 'D' | null;
    dominantPct: number;
    isSkewed: boolean;
}

export function getThcsKeySpread(sections: THCSSection[]): ThcsKeySpread {
    const counts: Record<'A' | 'B' | 'C' | 'D', number> = { A: 0, B: 0, C: 0, D: 0 };
    let total = 0;

    for (const section of sections) {
        for (const q of section.questions) {
            if (!isThcsMcqQuestion(q)) continue;
            const ans = q.correctAnswer?.trim().toUpperCase();
            if (ans === 'A' || ans === 'B' || ans === 'C' || ans === 'D') {
                counts[ans] += 1;
                total += 1;
            }
        }
    }

    let dominantLetter: 'A' | 'B' | 'C' | 'D' | null = null;
    let maxCount = 0;
    (['A', 'B', 'C', 'D'] as const).forEach((letter) => {
        if (counts[letter] > maxCount) {
            maxCount = counts[letter];
            dominantLetter = letter;
        }
    });

    const dominantPct = total > 0 ? Math.round((maxCount / total) * 100) : 0;
    const isSkewed = total >= 8 && dominantPct > 40;

    return { counts, total, dominantLetter, dominantPct, isSkewed };
}

// ─── Smart Paste MCQ Auto-Splitter ──────────────────────────────

export interface SmartPastedMcqResult {
    questionText: string;
    options: [string, string, string, string];
    correctAnswer?: 'A' | 'B' | 'C' | 'D';
}

export function parseSmartPastedMcq(rawText: string): SmartPastedMcqResult | null {
    const normalized = rawText.replace(/\r\n/g, '\n').trim();
    if (!normalized) return null;

    // Extract optional trailing "Answer: B" or "Key: B"
    let working = normalized;
    let detectedAnswer: 'A' | 'B' | 'C' | 'D' | undefined;
    const answerMatch = working.match(/(?:^|\n)\s*(?:answer|key|đáp\s*án)\s*[:\-]\s*([ABCD])\b/i);
    if (answerMatch) {
        detectedAnswer = answerMatch[1]!.toUpperCase() as 'A' | 'B' | 'C' | 'D';
        working = working.slice(0, answerMatch.index).trim();
    }

    // Match A. / A) ... B. / B) ... C. / C) ... D. / D)
    const optionPattern = /(?:^|[\n\t\s])(\*?)([ABCD])\s*[.)]\s+/g;
    const hits: Array<{ letter: string; starred: boolean; start: number; contentStart: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = optionPattern.exec(working)) !== null) {
        const letter = m[2]!.toUpperCase();
        hits.push({
            letter,
            starred: m[1] === '*',
            start: m.index,
            contentStart: m.index + m[0].length,
        });
    }

    // Find a clean A -> B -> C -> D sequence
    const seqIndices: number[] = [];
    const expected = ['A', 'B', 'C', 'D'];
    for (let i = 0; i < hits.length && seqIndices.length < 4; i++) {
        if (hits[i]!.letter === expected[seqIndices.length]) {
            seqIndices.push(i);
        }
    }
    if (seqIndices.length !== 4) return null;

    const aHit = hits[seqIndices[0]!]!;
    const bHit = hits[seqIndices[1]!]!;
    const cHit = hits[seqIndices[2]!]!;
    const dHit = hits[seqIndices[3]!]!;

    const stem = working
        .slice(0, aHit.start)
        .replace(/^(?:question|câu|q)?\s*\d+\s*[.):\-]\s*/i, '')
        .trim();

    const optA = working.slice(aHit.contentStart, bHit.start).trim();
    const optB = working.slice(bHit.contentStart, cHit.start).trim();
    const optC = working.slice(cHit.contentStart, dHit.start).trim();
    const optD = working.slice(dHit.contentStart).trim();

    if (!optA || !optB || !optC || !optD) return null;

    if (!detectedAnswer) {
        if (aHit.starred) detectedAnswer = 'A';
        else if (bHit.starred) detectedAnswer = 'B';
        else if (cHit.starred) detectedAnswer = 'C';
        else if (dHit.starred) detectedAnswer = 'D';
    }

    return {
        questionText: stem,
        options: [optA, optB, optC, optD],
        correctAnswer: detectedAnswer,
    };
}

// ─── Contraction Variants Helper (Fill-in & Writing) ────────────

const CONTRACTION_PAIRS: ReadonlyArray<[string, string]> = [
    ["don't", 'do not'],
    ["doesn't", 'does not'],
    ["didn't", 'did not'],
    ["isn't", 'is not'],
    ["aren't", 'are not'],
    ["wasn't", 'was not'],
    ["weren't", 'were not'],
    ["haven't", 'have not'],
    ["hasn't", 'has not'],
    ["hadn't", 'had not'],
    ["won't", 'will not'],
    ["wouldn't", 'would not'],
    ["can't", 'cannot'],
    ["couldn't", 'could not'],
    ["shouldn't", 'should not'],
    ["mustn't", 'must not'],
    ["I'm", 'I am'],
    ["it's", 'it is'],
    ["that's", 'that is'],
    ["there's", 'there is'],
];

export function getContractionVariants(text: string): string[] {
    const trimmed = text.trim();
    if (!trimmed) return [];
    const normalized = trimmed.replace(/’/g, "'");
    const variants = new Set<string>();

    for (const [shortForm, longForm] of CONTRACTION_PAIRS) {
        const shortRe = new RegExp(`\\b${shortForm.replace("'", "['’]")}\\b`, 'i');
        const longRe = new RegExp(`\\b${longForm}\\b`, 'i');
        if (shortRe.test(normalized)) {
            variants.add(normalized.replace(shortRe, longForm));
        } else if (longRe.test(normalized)) {
            variants.add(normalized.replace(longRe, shortForm));
        }
    }

    variants.delete(trimmed);
    return Array.from(variants);
}

// ─── Section Presets & Exam Blueprints ──────────────────────────

export interface ThcsSectionPreset {
    id: string;
    label: string;
    part: ThcsExamPartKey;
    questionType: THCSQuestionType;
    count: number;
    points: number;
    hasPassage?: boolean;
    layout?: 'single-column' | 'two-column';
}

export const THCS_SECTION_PRESETS: readonly ThcsSectionPreset[] = [
    { id: 'pronunciation', label: 'Pronunciation', part: 'phonetics', questionType: 'pronunciation', count: 2, points: 0.5, layout: 'two-column' },
    { id: 'word-stress', label: 'Word Stress', part: 'phonetics', questionType: 'word-stress', count: 2, points: 0.5, layout: 'two-column' },
    { id: 'mcq-grammar', label: 'Grammar MCQ', part: 'vocab-grammar', questionType: 'mcq-grammar', count: 5, points: 1.25 },
    { id: 'mcq-vocabulary', label: 'Vocabulary MCQ', part: 'vocab-grammar', questionType: 'mcq-vocabulary', count: 5, points: 1.25 },
    { id: 'error-identification', label: 'Error Identification', part: 'vocab-grammar', questionType: 'error-identification', count: 3, points: 0.75 },
    { id: 'verb-form', label: 'Verb Form (Fill-in)', part: 'vocab-grammar', questionType: 'verb-form', count: 4, points: 1 },
    { id: 'reading-cloze-mcq', label: 'Reading Cloze MCQ', part: 'reading', questionType: 'reading-cloze-mcq', count: 5, points: 1.25, hasPassage: true, layout: 'two-column' },
    { id: 'reading-comprehension', label: 'Reading Comprehension', part: 'reading', questionType: 'reading-comprehension', count: 5, points: 1.25, hasPassage: true },
    { id: 'sentence-rewrite', label: 'Sentence Rewrite', part: 'writing', questionType: 'sentence-rewrite', count: 4, points: 2 },
    { id: 'sentence-rewrite-keyword', label: 'Keyword Rewrite', part: 'writing', questionType: 'sentence-rewrite-keyword', count: 4, points: 2 },
];

const createUid = (prefix: string) =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

export function createThcsSectionFromPreset(preset: ThcsSectionPreset, order: number): THCSSection {
    const isMcq = preset.questionType in INSTRUCTION_TEMPLATES;
    const instructionText = isMcq
        ? INSTRUCTION_TEMPLATES[preset.questionType as MCQIntent] || ''
        : preset.questionType === 'verb-form'
            ? 'Give the correct form of the verbs in brackets.'
            : preset.questionType === 'sentence-rewrite'
                ? 'Rewrite each sentence so that it keeps the same meaning.'
                : preset.questionType === 'sentence-rewrite-keyword'
                    ? 'Rewrite each sentence using the given word without changing its form.'
                    : '';

    const questions: THCSQuestion[] = Array.from({ length: preset.count }, (_, idx) => {
        const base: THCSQuestion = {
            id: createUid('q'),
            questionNumber: idx + 1,
            type: preset.questionType,
            ...(isMcq ? { intent: preset.questionType as MCQIntent } : {}),
            questionText: '',
            options: ['', '', '', ''],
            correctAnswer: '' as THCSQuestion['correctAnswer'],
        };
        if (preset.questionType === 'verb-form' || preset.questionType === 'word-form') {
            base.sentenceTemplate = '';
            base.blankAnswers = [{ acceptedAnswers: [] }];
        } else if (preset.questionType === 'sentence-rewrite') {
            base.originalSentence = '';
            base.sentenceStarter = '';
            base.modelAnswers = [];
        } else if (preset.questionType === 'sentence-rewrite-keyword') {
            base.originalSentence = '';
            base.keyword = '';
            base.modelAnswers = [];
        } else if (preset.questionType === 'reading-cloze-wordbank') {
            base.passageTemplate = '';
            base.wordBank = [];
            base.blankMapping = {};
        }
        return base;
    });

    return {
        id: createUid('sec'),
        name: preset.label,
        order,
        totalPoints: preset.points,
        pointMode: 'auto',
        instructionText,
        isCustomInstruction: false,
        layout: preset.layout || 'single-column',
        questions,
        ...(preset.hasPassage
            ? {
                passage: {
                    id: createUid('pas'),
                    title: `${preset.label} Passage`,
                    content: '',
                    wordCount: 0,
                },
            }
            : {}),
    };
}

export interface ThcsExamBlueprint {
    id: string;
    name: string;
    subtitle: string;
    duration: number;
    examType: string;
    totalQuestions: number;
    totalPoints: number;
    outline: string[];
    sections: Array<{ presetId: string; count: number; points: number; name?: string }>;
}

export const THCS_EXAM_BLUEPRINTS: readonly ThcsExamBlueprint[] = [
    {
        id: 'midterm-45',
        name: 'Giữa kì (45m · 40 Q)',
        subtitle: 'Balanced 10-pt midterm structure',
        duration: 45,
        examType: 'giữa kì',
        totalQuestions: 40,
        totalPoints: 10,
        outline: ['Phonetics (4 Q)', 'Grammar & Vocab (14 Q)', 'Reading (12 Q)', 'Writing (10 Q)'],
        sections: [
            { presetId: 'pronunciation', count: 2, points: 0.5 },
            { presetId: 'word-stress', count: 2, points: 0.5 },
            { presetId: 'mcq-grammar', count: 10, points: 2.5 },
            { presetId: 'error-identification', count: 4, points: 1 },
            { presetId: 'reading-cloze-mcq', count: 6, points: 1.5 },
            { presetId: 'reading-comprehension', count: 6, points: 1.5 },
            { presetId: 'sentence-rewrite', count: 6, points: 1.5 },
            { presetId: 'sentence-rewrite-keyword', count: 4, points: 1 },
        ],
    },
    {
        id: 'entrance-10',
        name: 'Thi vào 10 (60m · 40 Q)',
        subtitle: 'Standard Grade 10 entrance exam',
        duration: 60,
        examType: 'thi vào 10',
        totalQuestions: 40,
        totalPoints: 10,
        outline: ['Phonetics (4 Q)', 'Vocab & Grammar (12 Q)', 'Fill-in (4 Q)', 'Reading (12 Q)', 'Writing (8 Q)'],
        sections: [
            { presetId: 'pronunciation', count: 2, points: 0.5 },
            { presetId: 'word-stress', count: 2, points: 0.5 },
            { presetId: 'mcq-grammar', count: 8, points: 2 },
            { presetId: 'mcq-vocabulary', count: 4, points: 1 },
            { presetId: 'verb-form', count: 4, points: 1 },
            { presetId: 'reading-cloze-mcq', count: 6, points: 1.5 },
            { presetId: 'reading-comprehension', count: 6, points: 1.5 },
            { presetId: 'sentence-rewrite', count: 4, points: 1 },
            { presetId: 'sentence-rewrite-keyword', count: 4, points: 1 },
        ],
    },
    {
        id: 'quiz-15',
        name: 'Kiểm tra 15 phút (15m · 10 Q)',
        subtitle: 'Quick formative check (1 pt/Q)',
        duration: 15,
        examType: 'ôn tập',
        totalQuestions: 10,
        totalPoints: 10,
        outline: ['Pronunciation (2 Q)', 'Grammar MCQ (6 Q)', 'Sentence Rewrite (2 Q)'],
        sections: [
            { presetId: 'pronunciation', count: 2, points: 2 },
            { presetId: 'mcq-grammar', count: 6, points: 6 },
            { presetId: 'sentence-rewrite', count: 2, points: 2 },
        ],
    },
];

export function buildSectionsFromBlueprint(blueprint: ThcsExamBlueprint): THCSSection[] {
    const built = blueprint.sections.map((item, idx) => {
        const basePreset = THCS_SECTION_PRESETS.find((p) => p.id === item.presetId) || THCS_SECTION_PRESETS[2]!;
        return createThcsSectionFromPreset(
            {
                ...basePreset,
                label: item.name || basePreset.label,
                count: item.count,
                points: item.points,
            },
            idx,
        );
    });
    return recalculateThcsQuestionNumbers(built);
}

export function getBlueprintMetadataPatch(blueprint: ThcsExamBlueprint): Partial<THCSTestMetadata> {
    return {
        duration: blueprint.duration,
        examType: blueprint.examType,
    };
}
