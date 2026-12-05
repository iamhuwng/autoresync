/**
 * THCSAnswerKeyStep — Soft Iris Answer Key workspace (Opus 5.5 UX upgrades).
 * - Unified completeness stats + live A/B/C/D key-spread balance indicator.
 * - Inline Type-the-key strip (ACBDA... or 1A 2C 3B) alongside Bulk Input dialog.
 * - Separate type tabs + Missing only toggle with safe focus handoff.
 * - Full readOnly support.
 */
import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import THCSAnswerKeyPanel, { type AnswerKeyTypeFilter } from './THCSAnswerKeyPanel';
import { toast } from '../modern/ToastNotification';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import type { THCSSection } from '../../types/thcs-test.types';
import {
    getThcsAnswerKeyStats,
    getThcsKeySpread,
    isThcsClozeQuestion,
    isThcsFillInQuestion,
    isThcsMcqQuestion,
    isThcsWritingQuestion,
} from '../../utils/thcsQuestionReadiness';
import './THCSStudio.css';

export interface THCSAnswerKeyStepProps {
    sections: THCSSection[];
    readOnly?: boolean;
    initialMissingOnly?: boolean;
    onUpdateAnswer: (sectionIndex: number, questionIndex: number, answer: 'A' | 'B' | 'C' | 'D') => void;
    onUpdateFillInAnswers: (sectionIndex: number, questionIndex: number, blankIndex: number, answers: string[]) => void;
    onUpdateModelAnswers: (sectionIndex: number, questionIndex: number, answers: string[]) => void;
    onUpdateClozeMapping: (sectionIndex: number, questionIndex: number, blankNum: number, word: string) => void;
}

const VALID_ANSWERS = ['A', 'B', 'C', 'D'] as const;
type ValidAnswer = typeof VALID_ANSWERS[number];

function parseBulkAnswers(text: string): Map<number, ValidAnswer> {
    const result = new Map<number, ValidAnswer>();
    const cleaned = text.trim();
    if (!cleaned) return result;

    const numberedPattern = /(\d+)\s*[.\-:)]\s*([ABCDabcd])/g;
    let match;
    while ((match = numberedPattern.exec(cleaned)) !== null) {
        const num = parseInt(match[1]!, 10);
        const ans = match[2]!.toUpperCase() as ValidAnswer;
        if (num > 0 && VALID_ANSWERS.includes(ans)) {
            result.set(num, ans);
        }
    }
    if (result.size > 0) return result;

    const compactNumbered = /(\d+)([ABCDabcd])/g;
    while ((match = compactNumbered.exec(cleaned)) !== null) {
        const num = parseInt(match[1]!, 10);
        const ans = match[2]!.toUpperCase() as ValidAnswer;
        if (num > 0 && VALID_ANSWERS.includes(ans)) {
            result.set(num, ans);
        }
    }
    if (result.size > 0) return result;

    const lettersOnly = cleaned.replace(/[^ABCDabcd]/g, '').toUpperCase();
    for (let i = 0; i < lettersOnly.length; i++) {
        const ans = lettersOnly[i] as ValidAnswer;
        if (VALID_ANSWERS.includes(ans)) {
            result.set(i + 1, ans);
        }
    }
    return result;
}

const THCSAnswerKeyStep: React.FC<THCSAnswerKeyStepProps> = ({
    sections,
    readOnly = false,
    initialMissingOnly = false,
    onUpdateAnswer,
    onUpdateFillInAnswers,
    onUpdateModelAnswers,
    onUpdateClozeMapping,
}) => {
    const [showBulkModal, setShowBulkModal] = useState(false);
    const [typeFilter, setTypeFilter] = useState<AnswerKeyTypeFilter>('all');
    const [missingOnly, setMissingOnly] = useState(initialMissingOnly);
    const [quickKeyInput, setQuickKeyInput] = useState('');
    const panelContainerRef = useRef<HTMLDivElement>(null);
    const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);

    useEffect(() => {
        if (initialMissingOnly) setMissingOnly(true);
    }, [initialMissingOnly]);

    const mcqQuestions = useMemo(() => {
        const result: Array<{
            sectionIndex: number;
            questionIndex: number;
            questionNumber: number;
            correctAnswer: string;
            type: string;
        }> = [];
        sections.forEach((s, si) => {
            s.questions.forEach((q, qi) => {
                if (isThcsMcqQuestion(q)) {
                    result.push({
                        sectionIndex: si,
                        questionIndex: qi,
                        questionNumber: q.questionNumber,
                        correctAnswer: q.correctAnswer,
                        type: q.type,
                    });
                }
            });
        });
        return result;
    }, [sections]);

    const typeCounts = useMemo(() => {
        const counts = { mcq: 0, fillin: 0, writing: 0, cloze: 0 };
        sections.forEach((s) => {
            s.questions.forEach((q) => {
                if (q.type === 'raw-text-fallback') return;
                if (isThcsMcqQuestion(q)) counts.mcq += 1;
                else if (isThcsFillInQuestion(q)) counts.fillin += 1;
                else if (isThcsWritingQuestion(q)) counts.writing += 1;
                else if (isThcsClozeQuestion(q)) counts.cloze += 1;
            });
        });
        return counts;
    }, [sections]);

    const { totalQuestions, answeredCount, missingCount, percentage } = useMemo(
        () => getThcsAnswerKeyStats(sections),
        [sections],
    );

    const keySpread = useMemo(() => getThcsKeySpread(sections), [sections]);

    const handleClearAll = useCallback(() => {
        if (readOnly) return;
        mcqQuestions.forEach((q) => {
            if (q.correctAnswer) {
                onUpdateAnswer(q.sectionIndex, q.questionIndex, '' as any);
            }
        });
    }, [mcqQuestions, onUpdateAnswer, readOnly]);

    const handleBulkApply = useCallback(
        (parsed: Map<number, ValidAnswer>) => {
            if (readOnly) return;
            let appliedCount = 0;
            parsed.forEach((answer, questionNumber) => {
                const mcq = mcqQuestions.find((q) => q.questionNumber === questionNumber);
                if (mcq) {
                    onUpdateAnswer(mcq.sectionIndex, mcq.questionIndex, answer);
                    appliedCount++;
                }
            });
            trackAction('applyBulkAnswerKey', { count: appliedCount });
            toast.success(`Applied ${appliedCount} answer${appliedCount === 1 ? '' : 's'}.`);
            setShowBulkModal(false);
        },
        [mcqQuestions, onUpdateAnswer, readOnly, trackAction],
    );

    const handleQuickKeyApply = useCallback(() => {
        if (readOnly) return;
        const cleaned = quickKeyInput.trim();
        if (!cleaned) return;

        let appliedCount = 0;
        if (/\d/.test(cleaned)) {
            const parsed = parseBulkAnswers(cleaned);
            parsed.forEach((answer, questionNumber) => {
                const mcq = mcqQuestions.find((q) => q.questionNumber === questionNumber);
                if (mcq) {
                    onUpdateAnswer(mcq.sectionIndex, mcq.questionIndex, answer);
                    appliedCount += 1;
                }
            });
        } else {
            const letters = cleaned.replace(/[^ABCDabcd]/g, '').toUpperCase();
            const targetList = missingOnly
                ? mcqQuestions.filter((q) => !q.correctAnswer)
                : mcqQuestions;
            for (let i = 0; i < letters.length && i < targetList.length; i++) {
                const ans = letters[i] as ValidAnswer;
                const mcq = targetList[i]!;
                onUpdateAnswer(mcq.sectionIndex, mcq.questionIndex, ans);
                appliedCount += 1;
            }
        }

        if (appliedCount > 0) {
            trackAction('applyBulkAnswerKey', { count: appliedCount, source: 'quick-type' });
            toast.success(`Applied ${appliedCount} MCQ answer${appliedCount === 1 ? '' : 's'}.`);
            setQuickKeyInput('');
        }
    }, [readOnly, quickKeyInput, mcqQuestions, missingOnly, onUpdateAnswer, trackAction]);

    const handleBulkClose = useCallback(() => {
        trackAction('cancelBulkAnswerKey');
        setShowBulkModal(false);
    }, [trackAction]);

    // Safe focus handoff when answering a question inside Missing-only mode:
    // advance to the next remaining row at the same position instead of jumping back to row 0.
    const handleAfterAnswerChange = useCallback((answeredQuestionId: string) => {
        if (!missingOnly) return;
        const root = panelContainerRef.current;
        const beforeRows = root ? Array.from(root.querySelectorAll<HTMLElement>('[data-ak-qid]')) : [];
        const prevIdx = beforeRows.findIndex((el) => el.getAttribute('data-ak-qid') === answeredQuestionId);

        requestAnimationFrame(() => {
            const currentRoot = panelContainerRef.current;
            if (!currentRoot) return;
            // Only move focus if the answered row actually left the filtered list
            if (currentRoot.querySelector(`[data-ak-qid="${answeredQuestionId}"]`)) return;

            const afterRows = Array.from(currentRoot.querySelectorAll<HTMLElement>('[data-ak-qid]'));
            if (afterRows.length === 0) {
                currentRoot.querySelector<HTMLElement>('[data-ak-empty="true"]')?.focus();
                return;
            }
            const targetRow = afterRows[Math.min(Math.max(0, prevIdx), afterRows.length - 1)];
            const nextControl = targetRow?.querySelector<HTMLElement>(
                'button[role="radio"]:not([disabled]), input:not([disabled]), select:not([disabled])',
            );
            nextControl?.focus();
        });
    }, [missingOnly]);

    const availableTabs: Array<{ id: AnswerKeyTypeFilter; label: string; count: number }> = [
        { id: 'all', label: 'All', count: totalQuestions },
        ...(typeCounts.mcq > 0 ? [{ id: 'mcq' as const, label: 'MCQ', count: typeCounts.mcq }] : []),
        ...(typeCounts.fillin > 0 ? [{ id: 'fillin' as const, label: 'Fill-in', count: typeCounts.fillin }] : []),
        ...(typeCounts.writing > 0 ? [{ id: 'writing' as const, label: 'Writing', count: typeCounts.writing }] : []),
        ...(typeCounts.cloze > 0 ? [{ id: 'cloze' as const, label: 'Cloze', count: typeCounts.cloze }] : []),
    ];

    return (
        <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minWidth: 0 }}>
            {/* Top Soft Iris Progress, Key-Spread & Quick-Type Bar */}
            <div className="thcs-ak-top">
                <div className="thcs-ak-top__row">
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.875rem', fontWeight: 650, color: 'var(--thcs-ink)', fontVariantNumeric: 'tabular-nums' }}>
                            {answeredCount}/{totalQuestions} answers completed · {missingCount} missing
                        </span>

                        {keySpread.total >= 4 && (
                            <span
                                style={{
                                    fontSize: '0.74rem',
                                    fontVariantNumeric: 'tabular-nums',
                                    color: keySpread.isSkewed ? 'var(--thcs-warn)' : 'var(--thcs-ink-muted)',
                                    fontWeight: keySpread.isSkewed ? 650 : 500,
                                }}
                                title="MCQ answer distribution across A, B, C, and D"
                            >
                                A:{keySpread.counts.A} · B:{keySpread.counts.B} · C:{keySpread.counts.C} · D:{keySpread.counts.D}
                                {keySpread.isSkewed && keySpread.dominantLetter
                                    ? ` (${keySpread.dominantLetter} ${keySpread.dominantPct}%)`
                                    : ''}
                            </span>
                        )}
                    </div>

                    {!readOnly && (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
                            {mcqQuestions.length > 0 && (
                                <div className="thcs-typekey-bar">
                                    <input
                                        type="text"
                                        className="thcs-typekey-input"
                                        aria-label="Quick type MCQ answer key"
                                        placeholder="Type key: ACBDA… or 1A 2C"
                                        value={quickKeyInput}
                                        onChange={(e) => setQuickKeyInput(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                handleQuickKeyApply();
                                            }
                                        }}
                                    />
                                    {quickKeyInput.trim() && (
                                        <button
                                            type="button"
                                            className="thcs-text-link"
                                            onClick={handleQuickKeyApply}
                                        >
                                            Apply key
                                        </button>
                                    )}
                                </div>
                            )}

                            <button
                                type="button"
                                className="thcs-muted-link thcs-muted-link--danger"
                                disabled={mcqQuestions.filter((q) => q.correctAnswer).length === 0}
                                onClick={handleClearAll}
                            >
                                Clear MCQ answers
                            </button>
                            <button
                                type="button"
                                className="thcs-text-link"
                                disabled={mcqQuestions.length === 0}
                                onClick={() => {
                                    trackAction('openBulkAnswerKey');
                                    setShowBulkModal(true);
                                }}
                            >
                                Bulk Input
                            </button>
                        </div>
                    )}
                </div>

                <div className="thcs-progress-track">
                    <div
                        className={`thcs-progress-fill${percentage === 100 && totalQuestions > 0 ? ' is-complete' : ''}`}
                        style={{ width: `${percentage}%` }}
                    />
                </div>
            </div>

            {/* Type Filter Tabs + Separate Missing-Only Toggle */}
            <div className="thcs-ak-toolbar">
                <div style={{ display: 'flex', alignItems: 'center', gap: '1.15rem', overflowX: 'auto' }} role="tablist" aria-label="Filter answer key by question type">
                    {availableTabs.map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            className="thcs-tab"
                            aria-selected={typeFilter === tab.id}
                            onClick={() => setTypeFilter(tab.id)}
                        >
                            {tab.label} <span className="thcs-tab__count">{tab.count}</span>
                        </button>
                    ))}
                </div>

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.78rem', fontWeight: 500, color: 'var(--thcs-ink-sec)', cursor: 'pointer', padding: '0.4rem 0' }}>
                    <input
                        className="thcs-check"
                        type="checkbox"
                        checked={missingOnly}
                        onChange={(e) => setMissingOnly(e.target.checked)}
                    />
                    <span>Missing only ({missingCount})</span>
                </label>
            </div>

            {/* Answer Key Grid */}
            <div ref={panelContainerRef} style={{ flex: '1 1 auto' }}>
                <THCSAnswerKeyPanel
                    sections={sections}
                    readOnly={readOnly}
                    typeFilter={typeFilter}
                    missingOnly={missingOnly}
                    onUpdateAnswer={onUpdateAnswer}
                    onUpdateFillInAnswers={onUpdateFillInAnswers}
                    onUpdateModelAnswers={onUpdateModelAnswers}
                    onUpdateClozeMapping={onUpdateClozeMapping}
                    onAfterAnswerChange={handleAfterAnswerChange}
                />
            </div>

            {/* Soft Iris Bulk Answer Key Dialog */}
            {showBulkModal && !readOnly && (
                <BulkInputModal
                    mcqCount={mcqQuestions.length}
                    mcqQuestions={mcqQuestions}
                    onApply={handleBulkApply}
                    onClose={handleBulkClose}
                />
            )}
        </div>
    );
};

const BulkInputModal: React.FC<{
    mcqCount: number;
    mcqQuestions: Array<{ questionNumber: number; correctAnswer: string }>;
    onApply: (parsed: Map<number, ValidAnswer>) => void;
    onClose: () => void;
}> = ({ mcqCount, mcqQuestions, onApply, onClose }) => {
    const [text, setText] = useState('');
    const dialogRef = useRef<HTMLDialogElement>(null);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (dialog && !dialog.open) dialog.showModal();
    }, []);

    const parsed = useMemo(() => parseBulkAnswers(text), [text]);
    const mcqMap = useMemo(() => new Map(mcqQuestions.map((q) => [q.questionNumber, q])), [mcqQuestions]);
    const matchedEntries = Array.from(parsed.entries()).filter(([n]) => mcqMap.has(n));
    const unmatchedEntries = Array.from(parsed.entries()).filter(([n]) => !mcqMap.has(n));
    const overwriteCount = matchedEntries.filter(([n, ans]) => {
        const existing = mcqMap.get(n)?.correctAnswer;
        return Boolean(existing) && existing !== ans;
    }).length;
    const matchedCount = matchedEntries.length;

    return (
        <dialog
            ref={dialogRef}
            aria-label="Bulk Answer Key Input"
            className="thcs-sd-dialog thcs-sd-dialog--lg"
            onClose={onClose}
            onCancel={(event) => { event.preventDefault(); onClose(); }}
            onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
        >
            <div className="thcs-sd-dialog__header">
                <div>
                    <h3 className="thcs-sd-dialog__title">Bulk Answer Key Input</h3>
                    <p className="thcs-sd-dialog__subtitle">
                        Paste your MCQ answer key below · {mcqCount} MCQ question{mcqCount === 1 ? '' : 's'} detected
                    </p>
                </div>
                <button type="button" className="thcs-icon-btn" onClick={onClose} aria-label="Close bulk answer key">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                </button>
            </div>

            <div className="thcs-sd-dialog__body">
                <div className="thcs-q-subpanel">
                    <span className="thcs-micro">Supported Formats</span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem 1.25rem', fontSize: '0.75rem', color: 'var(--thcs-ink-sec)', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
                        <span>1.A 2.B 3.C 4.D</span>
                        <span>1A 2B 3C 4D</span>
                        <span>1-A 2-B 3-C</span>
                        <span>ABCDABCD</span>
                        <span>A B C D</span>
                    </div>
                </div>

                <textarea
                    aria-label="Answer key"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="1.A 2.B 3.C 4.D..."
                    rows={6}
                    style={{
                        width: '100%',
                        padding: '0.75rem',
                        boxSizing: 'border-box',
                        borderWidth: '1px',
                        borderStyle: 'solid',
                        borderColor: 'var(--thcs-control-border)',
                        borderRadius: '6px',
                        background: 'var(--thcs-iris)',
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                        fontSize: '0.84rem',
                        color: 'var(--thcs-ink)',
                        resize: 'vertical',
                    }}
                />

                {parsed.size > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--thcs-ink-sec)', fontVariantNumeric: 'tabular-nums' }}>
                            {matchedCount} matched
                            {overwriteCount > 0 ? ` · ${overwriteCount} will overwrite existing` : ''}
                            {unmatchedEntries.length > 0 ? ` · ${unmatchedEntries.length} unmatched (${unmatchedEntries.slice(0, 6).map(([n]) => `Q${n}`).join(', ')})` : ''}
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', maxHeight: 150, overflowY: 'auto' }}>
                            {mcqQuestions.map((q) => {
                                const nextAns = parsed.get(q.questionNumber);
                                if (!nextAns) return null;
                                const isOverwrite = Boolean(q.correctAnswer) && q.correctAnswer !== nextAns;
                                return (
                                    <span key={q.questionNumber} className={`thcs-q-token${isOverwrite ? ' thcs-q-token--warn' : ''}`}>
                                        <strong>Q{q.questionNumber}</strong>
                                        <span>{q.correctAnswer ? `${q.correctAnswer} → ${nextAns}` : nextAns}</span>
                                    </span>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>

            <div className="thcs-sd-dialog__footer thcs-sd-dialog__footer--end">
                <button type="button" className="thcs-btn thcs-btn--ghost" onClick={onClose}>
                    Cancel
                </button>
                <button
                    type="button"
                    className="thcs-btn thcs-btn--primary"
                    disabled={matchedCount === 0}
                    onClick={() => onApply(parsed)}
                >
                    {matchedCount > 0 ? `Apply ${matchedCount} Answer${matchedCount === 1 ? '' : 's'}` : 'Apply'}
                </button>
            </div>
        </dialog>
    );
};

export default THCSAnswerKeyStep;
