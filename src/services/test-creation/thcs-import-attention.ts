import type { ParsedTest, ParsedSection } from './thcsDocumentParser.service';
import { preCleanText } from './thcs-block-parser';
import { convertParsedToThcsDraft } from './thcs-draft-converter';
import {
    MCQ_TYPES,
    PASSAGE_REQUIRED_TYPES,
    hasContiguousOptionLabels,
    hasSentenceLevelClozeQuestions,
    extractSourceQuestionNumbers,
} from './thcs-structural-audit';

export interface ThcsImportIssue {
    kind: 'skipped-content' | 'unusable-structure';
    message: string;
    sectionIndex?: number;
}

const hasQuestionContent = (section: ParsedSection) => section.questions.some(question =>
    question.text.trim() || question.options?.some(option => option.trim()) || section.passageText?.trim());

/** Mechanical/structural loss only: confidence and answer completeness belong in the editor. */
export function classifyThcsImportAttention(parsed: ParsedTest, rawInput: string): ThcsImportIssue[] {
    const issues: ThcsImportIssue[] = [];
    const flaggedSections = new Set<number>();

    const pushSectionIssue = (kind: ThcsImportIssue['kind'], sectionIndex: number, message: string) => {
        if (flaggedSections.has(sectionIndex)) return;
        flaggedSections.add(sectionIndex);
        issues.push({ kind, sectionIndex, message });
    };

    // 1. Skipped unsupported sections (carry sectionIndex so Discard actually drops them!)
    for (const skipped of parsed._pipelineDebug?.skippedSections ?? []) {
        if (typeof skipped.sectionIndex === 'number' && skipped.sectionIndex >= 0 && skipped.sectionIndex < parsed.sections.length) {
            pushSectionIssue('skipped-content', skipped.sectionIndex, skipped.reason);
        } else {
            issues.push({ kind: 'skipped-content', message: skipped.reason });
        }
    }

    for (const warning of parsed.warnings ?? []) {
        if (warning.type === 'skipped-content' || warning.type === 'skipped-section') {
            if (!issues.some(issue => issue.message === warning.message)) {
                issues.push({ kind: 'skipped-content', message: warning.message });
            }
        }
    }

    // 2. Unresolved structural defects from final pipeline audit
    // Note: OUT_OF_RANGE_ANSWER is an answer-key issue (cleared in Stage 5 and surfaced in the Answer Key step),
    // NOT a broken question structure — never discard an entire editable section for one invalid answer key.
    for (const defect of parsed._pipelineDebug?.unresolvedDefects ?? []) {
        if (defect.code === 'OUT_OF_RANGE_ANSWER') continue;
        if (typeof defect.sectionIndex === 'number' && defect.sectionIndex >= 0 && defect.sectionIndex < parsed.sections.length) {
            pushSectionIssue('unusable-structure', defect.sectionIndex, defect.message);
        } else if (!issues.some(issue => issue.message === defect.message)) {
            issues.push({
                kind: defect.code === 'MISSING_SOURCE_QUESTIONS' ? 'skipped-content' : 'unusable-structure',
                message: defect.message,
            });
        }
    }

    if (!parsed.sections.length) {
        issues.push({ kind: 'unusable-structure', message: 'No editable sections were found.' });
    }

    // 3. Direct section-level structural checks (works even when _pipelineDebug is omitted)
    parsed.sections.forEach((section, sectionIndex) => {
        const label = section.name || `Section ${sectionIndex + 1}`;
        const isMcq = MCQ_TYPES.has(section.detectedType);
        const hasTooManyOptions = section.questions.some(q => (q.options?.filter(o => o.trim()).length ?? 0) > 4);
        const hasMissingMcqOptions = isMcq && section.questions.some(q => (q.options?.filter(o => o.trim()).length ?? 0) < 2);
        const hasInvalidOptionLabels = section.questions.some(q => !hasContiguousOptionLabels(q));
        const hasExplicitTypeMismatch = Boolean(section.explicitType && section.explicitType !== section.detectedType);
        const hasMissingReadingPassage = PASSAGE_REQUIRED_TYPES.has(section.detectedType)
            && !(section.passageText || '').trim()
            && !hasSentenceLevelClozeQuestions(section);

        if (
            !hasQuestionContent(section) ||
            section.detectedType === 'raw-text-fallback' ||
            hasTooManyOptions ||
            hasMissingMcqOptions ||
            hasInvalidOptionLabels ||
            hasExplicitTypeMismatch ||
            hasMissingReadingPassage
        ) {
            pushSectionIssue('unusable-structure', sectionIndex, `${label} could not be mapped safely.`);
        }
    });

    const parsedNumbers = new Set(parsed.sections.flatMap(section => section.questions.map(question => question.questionNumber)));
    const sourceNumbers = extractSourceQuestionNumbers(preCleanText(rawInput));
    const missingNumbers = sourceNumbers.filter(number => !parsedNumbers.has(number));
    if (missingNumbers.length && !issues.some(i => i.message.includes(missingNumbers.join(', ')))) {
        issues.push({ kind: 'skipped-content', message: `Source questions were not imported: ${missingNumbers.join(', ')}.` });
    }

    return issues;
}

export function resolveThcsImportAttention(parsed: ParsedTest, rawInput: string, resolution: 'keep-source' | 'discard') {
    const issues = classifyThcsImportAttention(parsed, rawInput);
    const excluded = new Set(issues.flatMap(issue => issue.sectionIndex === undefined ? [] : [issue.sectionIndex]));
    const draft = convertParsedToThcsDraft({ ...parsed, sections: parsed.sections.filter((_, index) => !excluded.has(index)) });

    if (resolution === 'keep-source' && issues.length && rawInput.trim()) {
        const questionNumber = Math.max(0, ...draft.sections.flatMap(section => section.questions.map(question => question.questionNumber))) + 1;
        const sourceSection: (typeof draft.sections)[number] & { rawText: string; isRawTextFallback: boolean; importSourceNeedsReview: boolean } = {
            id: crypto.randomUUID(), name: 'Original source · editable text', order: draft.sections.length,
            instructionText: 'Review the original source and edit this section manually.', isCustomInstruction: true,
            pointMode: 'manual', totalPoints: 0, defaultQuestionType: 'raw-text-fallback',
            shuffle: false, shuffleOptions: false, layout: 'single-column',
            rawText: rawInput, isRawTextFallback: true, importSourceNeedsReview: true,
            questions: [{ id: crypto.randomUUID(), questionNumber, type: 'raw-text-fallback', questionText: rawInput,
                options: ['', '', '', ''], correctAnswer: '' }],
        };
        draft.sections.push(sourceSection);
    }

    return draft;
}
