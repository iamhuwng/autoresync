/**
 * useThcsValidation — Validation hook for THCS-THPT editor (PRD-0027 Task 4.11)
 * Uses shared thcsQuestionReadiness helpers so Answer Key, Build Test, Review, and Modal stay in lockstep.
 * Returns structured per-issue records (severity, message, target, category) alongside backward-compatible arrays.
 */
import { useMemo } from 'react';
import type { THCSTestMetadata, THCSSection } from '../../types/thcs-test.types';
import { EXTERNAL_AUDIO_REPLACEMENT_REQUIRED } from '../../types/assessmentAudio.types';
import {
    getClozeBlankNumbers,
    getFillInBlankCount,
    getFillInTemplateText,
    getThcsSectionEffectivePoints,
    getWritingOriginalText,
    isThcsClozeQuestion,
    isThcsFillInQuestion,
    isThcsMcqQuestion,
    isThcsWritingQuestion,
} from '../../utils/thcsQuestionReadiness';

export interface ThcsValidationIssueTarget {
    sectionId?: string;
    questionId?: string;
    step: 0 | 1 | 2;
    filterMissing?: boolean;
}

export interface ThcsValidationIssue {
    severity: 'error' | 'warning';
    category: 'setup' | 'answer-key' | 'content' | 'points';
    message: string;
    target?: ThcsValidationIssueTarget;
}

export interface ValidationResult {
    metadataErrors: string[];
    errors: string[];
    warnings: string[];
    issues: ThcsValidationIssue[];
    isValid: boolean;
    firstIssueTarget: ThcsValidationIssueTarget | null;
}

const STEM_OPTIONAL_MCQ_TYPES = new Set([
    'pronunciation',
    'word-stress',
    'reading-cloze-mcq',
    'mcq-sign-notice',
]);

export function useThcsValidation({
    metadata,
    sections,
}: {
    metadata: THCSTestMetadata;
    sections: THCSSection[];
}): ValidationResult {
    return useMemo(() => {
        const metadataErrors: string[] = [];
        const issues: ThcsValidationIssue[] = [];

        const pushError = (
            category: ThcsValidationIssue['category'],
            message: string,
            target?: ThcsValidationIssueTarget,
        ) => {
            issues.push({ severity: 'error', category, message, target });
        };

        const pushWarning = (
            category: ThcsValidationIssue['category'],
            message: string,
            target?: ThcsValidationIssueTarget,
        ) => {
            issues.push({ severity: 'warning', category, message, target });
        };

        // === SETUP ERRORS (block publish) ===
        if (!metadata.title?.trim()) {
            const msg = 'Test title is required.';
            metadataErrors.push(msg);
            pushError('setup', msg, { step: 0 });
        }
        if (!metadata.duration || metadata.duration <= 0) {
            const msg = 'Test duration must be greater than 0.';
            metadataErrors.push(msg);
            pushError('setup', msg, { step: 0 });
        }
        if (!metadata.gradeLevel) {
            const msg = 'Grade level is required.';
            metadataErrors.push(msg);
            pushError('setup', msg, { step: 0 });
        }
        if (!metadata.examType?.trim()) {
            const msg = 'Exam type is required.';
            metadataErrors.push(msg);
            pushError('setup', msg, { step: 0 });
        }

        // === SECTION & QUESTION ERRORS ===
        sections.forEach((section) => {
            if (section.externalAudioRequired && !section.externalAudio) {
                pushError(
                    'content',
                    `${section.name}: ${EXTERNAL_AUDIO_REPLACEMENT_REQUIRED}`,
                    { step: 1, sectionId: section.id },
                );
            }
            if (section.importSourceNeedsReview) {
                pushError(
                    'content',
                    `Review the preserved source in Build Test before publishing section "${section.name}".`,
                    { step: 1, sectionId: section.id },
                );
            }
            if (section.questions.length === 0) {
                pushError(
                    'content',
                    `Section "${section.name}" has no questions.`,
                    { step: 1, sectionId: section.id },
                );
            }

            section.questions.forEach((q) => {
                if (q.type === 'raw-text-fallback') return;
                const qTarget: ThcsValidationIssueTarget = {
                    step: 1,
                    sectionId: section.id,
                    questionId: q.id,
                };
                const akTarget: ThcsValidationIssueTarget = {
                    step: 2,
                    sectionId: section.id,
                    questionId: q.id,
                    filterMissing: true,
                };

                // All MCQ question types (including pronunciation, word-stress, dialogue, error-id, etc.)
                if (isThcsMcqQuestion(q)) {
                    const effectiveType = q.intent || q.type;
                    const hasStem = Boolean(
                        q.questionText?.trim() || q.imageUrl?.trim() || q.imageCaption?.trim(),
                    );
                    const filledOptionCount = [0, 1, 2, 3].filter((idx) => {
                        const rawOpt = q.options?.[idx]?.trim();
                        const underlineOpt = q.optionUnderlines?.[idx]?.trim();
                        return Boolean(rawOpt || underlineOpt);
                    }).length;

                    if (effectiveType === 'error-identification') {
                        const markerCount = (q.questionText?.match(/\{\{[^}]+\}\}/g) || []).length;
                        if (!q.questionText?.trim() || (markerCount < 4 && filledOptionCount < 4)) {
                            pushError(
                                'content',
                                `Question ${q.questionNumber} in "${section.name}" needs a sentence with 4 underlined segments (or 4 options).`,
                                qTarget,
                            );
                        }
                    } else {
                        if (!STEM_OPTIONAL_MCQ_TYPES.has(effectiveType) && !hasStem) {
                            pushError(
                                'content',
                                `Question ${q.questionNumber} in "${section.name}" is missing its question prompt.`,
                                qTarget,
                            );
                        }
                        if (filledOptionCount < 2) {
                            pushError(
                                'content',
                                `Question ${q.questionNumber} in "${section.name}" needs answer options filled in.`,
                                qTarget,
                            );
                        } else if (filledOptionCount < 4) {
                            pushWarning(
                                'content',
                                `Question ${q.questionNumber} in "${section.name}" only has ${filledOptionCount}/4 answer options filled in.`,
                                qTarget,
                            );
                        }
                    }

                    if (!q.correctAnswer?.trim()) {
                        pushError(
                            'answer-key',
                            `Question ${q.questionNumber} in "${section.name}" has no correct answer.`,
                            akTarget,
                        );
                    }
                }

                // Fill-in (verb-form / word-form)
                if (isThcsFillInQuestion(q)) {
                    const template = getFillInTemplateText(q);
                    if (!template.includes('___')) {
                        pushError(
                            'content',
                            `Question ${q.questionNumber}: Fill-in question has no ___ blank markers.`,
                            qTarget,
                        );
                    }
                    const blankCount = getFillInBlankCount(q);
                    const answers = q.blankAnswers || [];
                    for (let bi = 0; bi < blankCount; bi++) {
                        const accepted = answers[bi]?.acceptedAnswers || [];
                        if (!accepted.some((value) => value.trim().length > 0)) {
                            pushError(
                                'answer-key',
                                `Question ${q.questionNumber}: Blank ${bi + 1} has no correct answers.`,
                                akTarget,
                            );
                        }
                    }
                    if (answers.some((b) => (b as any)._aiSuggested && !(b as any)._aiReviewed)) {
                        pushWarning(
                            'content',
                            `Question ${q.questionNumber}: AI-suggested answers not reviewed.`,
                            qTarget,
                        );
                    }
                }

                // Writing (sentence-rewrite / sentence-rewrite-keyword)
                if (isThcsWritingQuestion(q)) {
                    if (!getWritingOriginalText(q).trim()) {
                        pushError(
                            'content',
                            `Question ${q.questionNumber}: Writing question has no original sentence.`,
                            qTarget,
                        );
                    }
                    if (q.type === 'sentence-rewrite' && !q.sentenceStarter?.trim()) {
                        pushError(
                            'content',
                            `Question ${q.questionNumber}: Sentence rewrite has no sentence starter.`,
                            qTarget,
                        );
                    }
                    if (q.type === 'sentence-rewrite-keyword' && !q.keyword?.trim()) {
                        pushError(
                            'content',
                            `Question ${q.questionNumber}: Keyword rewrite has no keyword.`,
                            qTarget,
                        );
                    }
                    if (!q.modelAnswers || q.modelAnswers.length === 0 || q.modelAnswers.every((a) => !a?.trim())) {
                        pushError(
                            'answer-key',
                            `Question ${q.questionNumber}: Writing question has no model answers.`,
                            akTarget,
                        );
                    }
                }

                // Cloze word bank — strictly enforces ___(N)___ to match THCSClozeRenderer.tsx
                if (isThcsClozeQuestion(q)) {
                    const blanks = getClozeBlankNumbers(q.passageTemplate || q.questionText);
                    const mapping = q.blankMapping || {};
                    const wordBank = (q.wordBank || []).filter((w) => w.trim().length > 0);
                    if (blanks.length === 0) {
                        pushError(
                            'content',
                            `Question ${q.questionNumber}: Cloze question needs numbered ___(1)___ blank markers.`,
                            qTarget,
                        );
                    } else {
                        for (const blankNum of blanks) {
                            if (!mapping[blankNum]?.trim()) {
                                pushError(
                                    'answer-key',
                                    `Question ${q.questionNumber}: Cloze blank ${blankNum} has no correct word.`,
                                    akTarget,
                                );
                            }
                        }
                    }
                    if (wordBank.length === 0) {
                        pushError(
                            'content',
                            `Question ${q.questionNumber}: Cloze word bank has no words.`,
                            qTarget,
                        );
                    } else {
                        const correctWords = Object.values(mapping).map((w) => w?.toLowerCase().trim());
                        const distractors = wordBank.filter((w) => !correctWords.includes(w.toLowerCase().trim()));
                        if (distractors.length === 0 && blanks.length > 0) {
                            pushWarning(
                                'content',
                                `Question ${q.questionNumber}: Cloze word bank has no distractors.`,
                                qTarget,
                            );
                        }
                        if (!q.allowWordReuse && blanks.length > wordBank.length) {
                            pushError(
                                'content',
                                `Question ${q.questionNumber}: More blanks (${blanks.length}) than words in word bank (${wordBank.length}).`,
                                qTarget,
                            );
                        }
                    }
                }

                // Pronunciation without underlines warning (word-stress does not need underlines)
                if (
                    (q.type === 'pronunciation' || q.intent === 'pronunciation') &&
                    (!q.optionUnderlines || q.optionUnderlines.every((u) => !u || !u.includes('{{')))
                ) {
                    pushWarning(
                        'content',
                        `Question ${q.questionNumber}: Pronunciation question without underlines.`,
                        qTarget,
                    );
                }
            });

            const uniqueTypes = new Set(
                section.questions.filter((q) => q.type !== 'raw-text-fallback').map((q) => q.type),
            );
            if (uniqueTypes.size > 1) {
                pushWarning(
                    'content',
                    `Section "${section.name}" has mixed question types — consider splitting into separate sections.`,
                    { step: 1, sectionId: section.id },
                );
            }
        });

        // === POINT WARNINGS (allow publish; Review & Publish share identical severity) ===
        const totalPoints = Math.round(
            sections.reduce((sum, s) => sum + getThcsSectionEffectivePoints(s), 0) * 100,
        ) / 100;
        if (totalPoints !== 10 && totalPoints !== 0) {
            pushWarning('points', `Total points is ${totalPoints} (standard is 10).`, { step: 1 });
        }

        sections.forEach((section) => {
            const pts = getThcsSectionEffectivePoints(section);
            if (pts === 0 && section.questions.length > 0) {
                pushWarning(
                    'points',
                    `Section "${section.name}" has 0 points — questions will earn 0 regardless of answers.`,
                    { step: 1, sectionId: section.id },
                );
            }
        });

        const errorIssues = issues.filter((i) => i.severity === 'error');
        const warningIssues = issues.filter((i) => i.severity === 'warning');
        const errors = errorIssues.map((i) => i.message);
        const warnings = warningIssues.map((i) => i.message);
        const firstIssueTarget = errorIssues.find((i) => i.target)?.target ?? null;

        return {
            metadataErrors,
            errors,
            warnings,
            issues,
            isValid: errors.length === 0,
            firstIssueTarget,
        };
    }, [metadata, sections]);
}
