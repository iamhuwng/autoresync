/**
 * THCS Draft Converter — ParsedTest -> THCSDraft
 *
 * Converts the intermediate ParsedTest format into the final
 * THCSDraft structure used by the editor UI.
 */

import type { THCSQuestionType, MCQIntent } from '../../types/thcs-test.types';
import type { ParsedTest } from './thcsDocumentParser.service';

const SECTION_DISPLAY_NAME_BY_TYPE: Record<THCSQuestionType, string> = {
    'pronunciation': 'Pronunciation',
    'word-stress': 'Word Stress',
    'mcq-grammar': 'MCQ Grammar',
    'mcq-vocabulary': 'MCQ Vocabulary',
    'mcq-sign-notice': 'Sign / Notice',
    'dialogue-response': 'Dialogue Response',
    'reading-cloze-mcq': 'Reading Cloze MCQ',
    'reading-comprehension': 'Reading Comprehension',
    'reading-announcement': 'Reading Announcement',
    'sentence-arrangement': 'Sentence Arrangement',
    'closest-meaning': 'Closest Meaning',
    'error-identification': 'Error Identification',
    'synonym-mcq': 'Synonym MCQ',
    'antonym-mcq': 'Antonym MCQ',
    'word-reference': 'Word Reference',
    'verb-form': 'Verb Form',
    'word-form': 'Word Form',
    'reading-cloze-wordbank': 'Reading Cloze Word Bank',
    'sentence-rewrite': 'Sentence Rewrite',
    'sentence-rewrite-keyword': 'Sentence Rewrite (Keyword)',
    'raw-text-fallback': 'Raw Text Fallback',
};

function getSectionDisplayName(type: THCSQuestionType, fallbackName: string): string {
    return SECTION_DISPLAY_NAME_BY_TYPE[type] || fallbackName;
}

/**
 * Emit `___(blankIndex)___` markers in a SINGLE pass over the passage so:
 * - underscores inside already-generated `___(1)___` markers are never re-matched
 * - canonical `__underlined text__` markdown delimiters are NEVER mistaken for blanks
 */
function buildWordBankPassageTemplate(
    rawPassage: string,
    questions: Array<{ questionNumber: number }>,
): string {
    const cleaned = rawPassage.replace(/\[WORD\s*BANK\s*[:：]\s*.+?\]\s*/gi, '').trim();
    if (!cleaned) return '';

    const blankIndexByQNum = new Map<number, number>();
    questions.forEach((q, idx) => blankIndexByQNum.set(q.questionNumber, idx + 1));

    // Match either:
    //  (a) numbered blank: "(5)______", "(5)__", "5. ______" (1-3 digit question numbers, NOT opening "__word__" markdown!)
    //  (b) standalone unnumbered blank of 3+ underscores NOT adjacent to word characters
    //      (preserves __underlined text__ double-underscore markdown!)
    const blankPattern = /(?:\((\d{1,3})\)\s*|(\d{1,3})\.\s*)_{2,}(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])_{3,}(?![\p{L}\p{N}_])/gu;

    // Pass 1 (scan only): reserve slot indices already claimed by explicit numbered blanks
    const usedBlankIndices = new Set<number>();
    for (const match of cleaned.matchAll(blankPattern)) {
        const numStr = match[1] || match[2];
        if (numStr) {
            const mapped = blankIndexByQNum.get(parseInt(numStr, 10));
            if (mapped !== undefined) usedBlankIndices.add(mapped);
        }
    }

    // Pass 2 (single replacement pass): emit unique ___(slot)___ markers without collisions
    let nextFreeSlot = 1;
    const allocateFreeSlot = () => {
        while (usedBlankIndices.has(nextFreeSlot)) nextFreeSlot++;
        const slot = nextFreeSlot;
        usedBlankIndices.add(slot);
        nextFreeSlot++;
        return slot;
    };

    return cleaned.replace(
        blankPattern,
        (_match, parenNum?: string, dotNum?: string) => {
            const numStr = parenNum || dotNum;
            if (numStr) {
                const mapped = blankIndexByQNum.get(parseInt(numStr, 10));
                if (mapped !== undefined) return `___(${mapped})___`;
            }
            return `___(${allocateFreeSlot()})___`;
        },
    );
}

export interface ConvertedThcsQuestion {
    id: string;
    questionNumber: number;
    type: THCSQuestionType;
    intent?: MCQIntent;
    questionText: string;
    options: [string, string, string, string];
    correctAnswer: string;
    imageCaption?: string;
    optionUnderlines?: [string, string, string, string];
    underlinedParts?: string;
    originalSentence?: string;
    sentenceStarter?: string;
    keyword?: string;
    modelAnswers?: string[];
    sentenceTemplate?: string;
    blankAnswers?: Array<{ acceptedAnswers: string[] }>;
    wordBank?: string[];
    passageTemplate?: string;
    blankMapping?: Record<string, string>;
}

export interface ConvertedThcsSection {
    id: string;
    name: string;
    order: number;
    instructionText: string;
    isCustomInstruction: boolean;
    pointMode: 'auto' | 'manual';
    totalPoints: number;
    defaultQuestionType: THCSQuestionType;
    shuffle: boolean;
    shuffleOptions: boolean;
    layout: 'single-column' | 'two-column';
    questions: ConvertedThcsQuestion[];
    passageTitle?: string;
    passageContent?: string;
    passage?: {
        id: string;
        content: string;
        title?: string;
        wordCount: number;
    };
}

export function convertParsedToThcsDraft(parsedTest: ParsedTest): {
    metadata: {
        title: string;
        gradeLevel: number;
        duration: number;
        totalPoints: number;
        examType?: string;
    };
    sections: ConvertedThcsSection[];
} {
    const READING_TYPES: THCSQuestionType[] = [
        'reading-comprehension',
        'reading-announcement',
        'reading-cloze-mcq',
        'reading-cloze-wordbank',
    ];

    const normalizePassageText = (text: string): string => text.replace(/\r\n/g, '\n').trim();

    const extractPassageTitleFromContent = (rawContent: string, fallbackTitle: string): { title: string; content: string } => {
        let content = rawContent;
        let passageTitle = fallbackTitle;

        const lines = content.split('\n');
        const firstNonEmpty = lines.findIndex(l => l.trim().length > 0);
        if (firstNonEmpty >= 0) {
            const candidateLine = lines[firstNonEmpty]!.trim();
            const secondNonEmpty = lines.findIndex((l, i) => i > firstNonEmpty && l.trim().length > 0);
            // Never strip a single-line notice/passage (e.g. "NO PARKING") into an empty body
            if (secondNonEmpty >= 0) {
                const secondLine = lines[secondNonEmpty]!.trim();

                const isBracketLabel = /^\[[^\]]+\]$/.test(candidateLine);
                const isAllCaps = !isBracketLabel
                    && candidateLine.length > 3
                    && candidateLine === candidateLine.toUpperCase()
                    && /[A-Z]/.test(candidateLine);
                const isShortBeforeLong = !isBracketLabel
                    && candidateLine.length <= 80
                    && secondLine.length > candidateLine.length * 2
                    && !candidateLine.endsWith('.');

                if (isAllCaps || isShortBeforeLong) {
                    passageTitle = candidateLine;
                    lines.splice(firstNonEmpty, 1);
                    content = lines.join('\n').replace(/^\n+/, '');
                }
            }
        }

        return { title: passageTitle, content };
    };

    const MCQ_INTENTS: THCSQuestionType[] = [
        'pronunciation', 'word-stress',
        'mcq-grammar', 'mcq-vocabulary', 'mcq-sign-notice',
        'dialogue-response',
        'reading-cloze-mcq', 'reading-comprehension', 'reading-announcement',
        'sentence-arrangement', 'closest-meaning', 'error-identification',
        'synonym-mcq', 'antonym-mcq', 'word-reference',
    ];

    const stripBraces = (text: string): string => text.replace(/\{\{(.*?)\}\}/g, '$1');

    const totalQuestions = parsedTest.sections.reduce((sum, s) => sum + s.questions.length, 0);
    const pointsPerQuestion = totalQuestions > 0 ? 10 / totalQuestions : 0;
    let runningPointsTotal = 0;

    const sections: ConvertedThcsSection[] = parsedTest.sections.map((ps, si) => {
        const effectiveType = ps.detectedType;
        const isPronunciationType = effectiveType === 'pronunciation' || effectiveType === 'word-stress';
        const isErrorType = effectiveType === 'error-identification';
        const isSynonymAntonym = effectiveType === 'synonym-mcq' || effectiveType === 'antonym-mcq'
            || effectiveType === 'closest-meaning';

        const questions: ConvertedThcsQuestion[] = ps.questions.map((pq) => {
            const qType = pq.type || effectiveType;
            const isMCQIntent = MCQ_INTENTS.includes(qType);

            const q: ConvertedThcsQuestion = {
                id: crypto.randomUUID(),
                questionNumber: pq.questionNumber,
                type: qType,
                questionText: pq.text || '',
                options: (['', '', '', ''] as string[]).map((_, i) => (pq.options?.[i] ?? '')) as [string, string, string, string],
                correctAnswer: pq.correctAnswer || '',
            };

            if (isMCQIntent) {
                q.intent = qType as MCQIntent;
            }

            // Sign / Notice: preserve question-level sign prompt:
            // prioritize this question's own passageContext or [Figure: ...] over section-wide passageText.
            if (qType === 'mcq-sign-notice') {
                const figureMatch = (pq.text || '').match(/\[Figure\s*[:：]\s*(.+?)\]/i);
                const signText = (pq.passageContext || figureMatch?.[1] || ps.passageText || '').trim();
                if (signText) {
                    q.imageCaption = signText;
                }
            }

            // Pronunciation / Word-stress: extract {{}} markup into optionUnderlines
            if (isPronunciationType) {
                const rawOptions = (['', '', '', ''] as string[]).map((_, i) => (pq.options?.[i] ?? ''));
                if (rawOptions.some(opt => opt.includes('{{'))) {
                    q.optionUnderlines = rawOptions as [string, string, string, string];
                    q.options = rawOptions.map(opt => stripBraces(opt)) as [string, string, string, string];
                }
            }

            // Error identification: extract {{}} markup into underlinedParts
            if (isErrorType && pq.text && pq.text.includes('{{')) {
                q.underlinedParts = pq.text;
                q.questionText = stripBraces(pq.text);
                q.options = q.options.map(opt => stripBraces(opt)) as [string, string, string, string];
            }

            // Synonym / Antonym / Closest meaning
            if (isSynonymAntonym && pq.text && pq.text.includes('{{')) {
                q.underlinedParts = pq.text;
                q.questionText = stripBraces(pq.text);
            }

            // Other types with {{}} in question text (e.g. reading-comprehension, word-reference)
            if (!isErrorType && !isSynonymAntonym && !isPronunciationType && pq.text && pq.text.includes('{{')) {
                q.questionText = pq.text;
            }

            // Writing question decomposition (sentence-rewrite / sentence-rewrite-keyword)
            const isWritingType = qType === 'sentence-rewrite' || qType === 'sentence-rewrite-keyword';
            if (isWritingType && pq.text) {
                const rawText = pq.text;
                const answer = pq.correctAnswer || '';

                const arrowMatch = rawText.match(/^(.+?)\s*(?:=>|→|➜|⇒|=\s*>)\s*(.+)$/s);
                if (arrowMatch && arrowMatch[1] && arrowMatch[2]) {
                    q.originalSentence = arrowMatch[1].trim();
                    const starterPart = arrowMatch[2].trim()
                        .replace(/_{2,}.*$/, '')
                        .replace(/\.{3,}$/, '')
                        .trim();
                    if (starterPart) {
                        q.sentenceStarter = starterPart;
                    }
                } else {
                    q.originalSentence = rawText.replace(/_{2,}.*$/, '').trim();
                }

                if (qType === 'sentence-rewrite-keyword') {
                    // Accept both uppercase "(POSSIBLE)" and lowercase "(enough)" per Step 0 prompt spec
                    const parenKwMatch = rawText.match(/\(([A-Za-z][A-Za-z\s'-]{0,30})\)\s*(?:$|(?:=>|→|➜|⇒|=\s*>))/);
                    const usingKwMatch = rawText.match(/(?:Using|KEYWORD|Key\s*word)\s*[:：]\s*([A-Za-z\s'-]+)/i)
                        || answer.match(/(?:Using|KEYWORD|Key\s*word)\s*[:：]\s*([A-Za-z\s'-]+)/i);

                    const kwMatch = parenKwMatch || usingKwMatch;
                    if (kwMatch && kwMatch[1]) {
                        q.keyword = kwMatch[1].trim().toUpperCase();
                        if (parenKwMatch && q.originalSentence) {
                            q.originalSentence = q.originalSentence
                                .replace(/\s*\([A-Za-z][A-Za-z\s'-]{0,30}\)\s*$/, '').trim();
                        }
                    }

                    if (!q.sentenceStarter && answer) {
                        const answerWords = answer.split(/\s+/);
                        if (answerWords.length >= 2) {
                            const firstWord = answerWords[0]!;
                            if (/^[A-Z]/.test(firstWord) || /^(it|we|my|if|her|his|the|she|he|they)$/i.test(firstWord)) {
                                q.sentenceStarter = firstWord;
                            }
                        }
                    }
                }

                if (answer) {
                    const modelAnswers: string[] = [];
                    const starterPrefix = q.sentenceStarter ? `${q.sentenceStarter} ` : '';

                    if (answer.includes('/')) {
                        const slashParts = answer.split('/');
                        if (slashParts.length === 2 && slashParts[0]!.length < 30 && slashParts[1]!.length < 30) {
                            modelAnswers.push(answer);
                            const slashIdx = answer.indexOf('/');
                            const before = answer.substring(0, slashIdx);
                            const afterSlash = answer.substring(slashIdx + 1);
                            const wordBefore = before.match(/^(.*?)(\S+)$/s);
                            const wordAfter = afterSlash.match(/^(\S+)(.*)/s);
                            if (wordBefore && wordAfter) {
                                const expanded1 = (wordBefore[1] ?? '') + (wordBefore[2] ?? '') + (wordAfter[2] ?? '');
                                const expanded2 = (wordBefore[1] ?? '') + (wordAfter[1] ?? '') + (wordAfter[2] ?? '');
                                if (starterPrefix && expanded1.toLowerCase().startsWith(starterPrefix.trim().toLowerCase())) {
                                    modelAnswers.push(expanded1, expanded2);
                                } else {
                                    modelAnswers.push(starterPrefix + expanded1, starterPrefix + expanded2);
                                }
                            }
                        } else {
                            modelAnswers.push(answer);
                        }
                    } else if (starterPrefix && answer.toLowerCase().startsWith(starterPrefix.trim().toLowerCase())) {
                        modelAnswers.push(answer);
                    } else {
                        modelAnswers.push(starterPrefix + answer);
                    }

                    const unique = [...new Set(modelAnswers.map(a => a.trim()).filter(Boolean))];
                    if (unique.length > 0) q.modelAnswers = unique;
                }

                q.questionText = '';
            }

            // Fill-in question mapping (verb-form / word-form)
            const isFillInType = qType === 'verb-form' || qType === 'word-form';
            if (isFillInType && q.questionText) {
                q.sentenceTemplate = q.questionText;
                if (q.correctAnswer) {
                    const blankCount = (q.questionText.match(/_{2,}/g) || []).length;
                    const answers = q.correctAnswer.split(/\s*[/,]\s*/).filter(Boolean);
                    const blankAnswers: Array<{ acceptedAnswers: string[] }> = [];
                    for (let b = 0; b < Math.max(blankCount, 1); b++) {
                        blankAnswers.push({
                            acceptedAnswers: b === 0 ? answers : [answers[b] || ''],
                        });
                    }
                    q.blankAnswers = blankAnswers;
                }
            }

            return q;
        });

        const isReading = READING_TYPES.includes(effectiveType);
        const isCloze = effectiveType === 'reading-cloze-mcq' || effectiveType === 'reading-cloze-wordbank';

        const isLastSection = si === parsedTest.sections.length - 1;
        const sectionPoints = isLastSection && totalQuestions > 0
            ? Math.round((10 - runningPointsTotal) * 100) / 100
            : Math.round(pointsPerQuestion * questions.length * 100) / 100;
        runningPointsTotal += sectionPoints;

        let passageContent = normalizePassageText(ps.passageText || '');

        // Preserve question-to-passage associations in multi-passage reading sections (e.g. 2+ notices/passages in one section)
        if (isReading && effectiveType !== 'reading-cloze-wordbank') {
            const distinctContexts: string[] = [];
            for (const pq of ps.questions) {
                const ctx = (pq.passageContext || '').trim();
                if (ctx && !distinctContexts.includes(ctx)) distinctContexts.push(ctx);
            }
            if (distinctContexts.length > 1) {
                passageContent = distinctContexts
                    .map((ctx, idx) => `[Text ${idx + 1}]\n${normalizePassageText(ctx.replace(/^\[Text\s+\d+\]\s*/i, ''))}`)
                    .join('\n\n');
                ps.questions.forEach((pq, idx) => {
                    const ctx = (pq.passageContext || '').trim();
                    const textIdx = ctx ? distinctContexts.indexOf(ctx) : -1;
                    const qObj = questions[idx];
                    if (textIdx >= 0 && qObj && !/^\[Text\s+\d+\]/i.test(qObj.questionText)) {
                        qObj.questionText = `[Text ${textIdx + 1}] ${qObj.questionText}`.trim();
                    }
                });
            }
        }

        // Reconstruct sentence-level cloze passage BEFORE word-bank placeholder normalization so Q2+ sentences are preserved
        if (
            isCloze &&
            !passageContent &&
            questions.length > 0 &&
            questions.every(q => /_{2,}/.test(q.questionText) && q.questionText.replace(/_{2,}/g, '').trim().length > 0)
        ) {
            passageContent = questions.map(q =>
                (q.questionText || '').replace(/(?<!\(\d+\)\s*)_{2,}/g, `(${q.questionNumber})______`),
            ).join('\n');
            questions.forEach(q => { q.questionText = ''; });
        }

        // Word bank extraction for reading-cloze-wordbank (runs after sentence-level passage reconstruction)
        if (effectiveType === 'reading-cloze-wordbank') {
            const rawBank = ps.wordBank
                || ps.instructionText?.match(/\[WORD\s*BANK\s*[:：]\s*(.+?)\]/i)?.[1]
                || ps.passageText?.match(/\[WORD\s*BANK\s*[:：]\s*(.+?)\]/i)?.[1];

            let wordBankWords: string[] = rawBank
                ? rawBank.split(/\s*[/,|]\s*/).map(w => w.trim()).filter(Boolean)
                : [];

            if (wordBankWords.length === 0) {
                wordBankWords = questions
                    .map(q => q.correctAnswer.trim())
                    .filter(Boolean);
            }

            if (wordBankWords.length > 0) {
                const templatePassage = passageContent
                    ? buildWordBankPassageTemplate(passageContent, questions)
                    : '';

                questions.forEach((q, idx) => {
                    q.wordBank = [...wordBankWords];
                    q.options = ['', '', '', ''];
                    if (idx === 0) {
                        if (templatePassage) q.passageTemplate = templatePassage;
                        const fullMapping: Record<string, string> = {};
                        questions.forEach((mq, mi) => {
                            if (mq.correctAnswer) fullMapping[String(mi + 1)] = mq.correctAnswer;
                        });
                        q.blankMapping = fullMapping;
                    } else {
                        // Only replace Q2+ text with passage placeholder when a passage template actually exists
                        if (templatePassage) {
                            q.questionText = `Fill in blank (${q.questionNumber}) in the passage.`;
                        }
                        if (q.correctAnswer) q.blankMapping = { '1': q.correctAnswer };
                    }
                });
            }
        }

        if (passageContent) {
            passageContent = normalizePassageText(passageContent);
            if (!passageContent.includes('\n\n')) {
                const sentences = passageContent.split(/(?<=[.?!])\s+/);
                if (sentences.length > 4) {
                    const paragraphs: string[] = [];
                    let currentPara: string[] = [];
                    for (let i = 0; i < sentences.length; i++) {
                        currentPara.push(sentences[i]!);
                        const nextSentence = sentences[i + 1] || '';
                        const isTransition = /^(However|Moreover|Furthermore|In addition|On the other hand|Nevertheless|Since then|One night|Another|That)/i.test(nextSentence);
                        if (currentPara.length >= 3 || (currentPara.length >= 2 && isTransition)) {
                            paragraphs.push(currentPara.join(' '));
                            currentPara = [];
                        }
                    }
                    if (currentPara.length > 0) paragraphs.push(currentPara.join(' '));
                    passageContent = paragraphs.join('\n\n');
                }
            }
        }

        const safeFallbackTitle = ps.name && !/^\[TYPE:/i.test(ps.name.trim())
            ? ps.name
            : getSectionDisplayName(effectiveType, 'Reading Passage');

        let passageTitle: string | undefined;
        if (passageContent) {
            const extracted = extractPassageTitleFromContent(passageContent, safeFallbackTitle);
            passageTitle = extracted.title;
            passageContent = extracted.content;
        }

        const passageObj = isReading && passageContent ? {
            passage: {
                id: crypto.randomUUID(),
                content: passageContent,
                title: passageTitle || safeFallbackTitle,
                wordCount: passageContent.split(/\s+/).filter(Boolean).length,
            },
        } : {};

        return {
            id: crypto.randomUUID(),
            name: getSectionDisplayName(effectiveType, ps.name),
            order: si,
            instructionText: ps.instructionText,
            isCustomInstruction: false,
            pointMode: 'auto' as const,
            totalPoints: sectionPoints,
            defaultQuestionType: effectiveType,
            shuffle: false,
            shuffleOptions: false,
            layout: ((isReading && effectiveType !== 'reading-cloze-wordbank') ? 'two-column' : 'single-column') as 'single-column' | 'two-column',
            questions,
            ...(isReading ? {
                passageTitle: passageTitle || safeFallbackTitle,
                passageContent,
            } : {}),
            ...passageObj,
        };
    });

    return {
        metadata: {
            title: parsedTest.metadata.title || 'Imported Test',
            gradeLevel: parsedTest.metadata.gradeLevel || 9,
            duration: parsedTest.metadata.duration || 45,
            totalPoints: 10,
            examType: parsedTest.metadata.examType || '',
        },
        sections,
    };
}
