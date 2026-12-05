/**
 * THCSAnswerKeyPanel — Section-grouped Soft Iris Answer Key panel (Opus 5.5 UX upgrades).
 * - Groups questions under their actual exam section headers with per-section progress.
 * - Segmented A | B | C | D radio controls with chosen option text rendered in reading serif.
 * - Keyboard cursor auto-advance: click any MCQ row, press A/B/C/D to key & advance to next row.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { THCSSection, THCSQuestion } from '../../types/thcs-test.types';
import THCSFillInAnswerInput from './THCSFillInAnswerInput';
import THCSWritingAnswerInput from './THCSWritingAnswerInput';
import THCSClozeAnswerInput from './THCSClozeAnswerInput';
import {
    getClozeBlankNumbers,
    getFillInBlankCount,
    isThcsClozeQuestion,
    isThcsFillInQuestion,
    isThcsMcqQuestion,
    isThcsQuestionAnswered,
    isThcsWritingQuestion,
} from '../../utils/thcsQuestionReadiness';
import './THCSStudio.css';

export type AnswerKeyTypeFilter = 'all' | 'mcq' | 'fillin' | 'writing' | 'cloze';

interface THCSAnswerKeyPanelProps {
    sections: THCSSection[];
    readOnly?: boolean;
    typeFilter?: AnswerKeyTypeFilter;
    missingOnly?: boolean;
    onUpdateAnswer: (sectionIndex: number, questionIndex: number, answer: 'A' | 'B' | 'C' | 'D') => void;
    onUpdateFillInAnswers?: (sectionIndex: number, questionIndex: number, blankIndex: number, answers: string[]) => void;
    onUpdateModelAnswers?: (sectionIndex: number, questionIndex: number, answers: string[]) => void;
    onUpdateClozeMapping?: (sectionIndex: number, questionIndex: number, blankNum: number, word: string) => void;
    onRequestAISuggestions?: (sectionIndex: number, questionIndex: number) => void;
    onAfterAnswerChange?: (questionId: string) => void;
}

const LABELS = ['A', 'B', 'C', 'D'] as const;

type QuestionWithIndex = THCSQuestion & { sectionIndex: number; questionIndex: number };

const stripInlineHtml = (text?: string): string =>
    (text || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

function matchesTypeFilter(q: THCSQuestion, filter: AnswerKeyTypeFilter): boolean {
    if (filter === 'all') return true;
    if (filter === 'mcq') return isThcsMcqQuestion(q);
    if (filter === 'fillin') return isThcsFillInQuestion(q);
    if (filter === 'writing') return isThcsWritingQuestion(q);
    if (filter === 'cloze') return isThcsClozeQuestion(q);
    return true;
}

const THCSAnswerKeyPanel: React.FC<THCSAnswerKeyPanelProps> = ({
    sections,
    readOnly = false,
    typeFilter = 'all',
    missingOnly = false,
    onUpdateAnswer,
    onUpdateFillInAnswers,
    onUpdateModelAnswers,
    onUpdateClozeMapping,
    onRequestAISuggestions,
    onAfterAnswerChange,
}) => {
    const [cursorQuestionId, setCursorQuestionId] = useState<string | null>(null);

    const groupedSections = useMemo(() => {
        return sections
            .map((section, si) => {
                const gradable: QuestionWithIndex[] = (section.questions || [])
                    .map((q, qi) => ({ ...q, sectionIndex: si, questionIndex: qi }))
                    .filter((q) => q.type !== 'raw-text-fallback');

                const answeredInSection = gradable.filter(isThcsQuestionAnswered).length;
                const visible = gradable.filter(
                    (q) => matchesTypeFilter(q, typeFilter) && (!missingOnly || !isThcsQuestionAnswered(q)),
                );

                return {
                    key: section.id || `section-${si}`,
                    name: section.name || `Section ${si + 1}`,
                    totalGradable: gradable.length,
                    answeredInSection,
                    visible,
                };
            })
            .filter((group) => group.visible.length > 0);
    }, [sections, typeFilter, missingOnly]);

    const visibleMcqs = useMemo(
        () => groupedSections.flatMap((g) => g.visible.filter(isThcsMcqQuestion)),
        [groupedSections],
    );

    // Keep cursor valid if the visible list changes
    useEffect(() => {
        if (cursorQuestionId && !visibleMcqs.some((q) => q.id === cursorQuestionId)) {
            setCursorQuestionId(visibleMcqs[0]?.id ?? null);
        }
    }, [cursorQuestionId, visibleMcqs]);

    // Keyboard cursor auto-advance: derive target from focused row first, fall back to active cursor
    useEffect(() => {
        if (readOnly || visibleMcqs.length === 0) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (document.querySelector('[data-thcs-preview="true"], dialog[open]:not(.thcs-sd-dialog--xl)')) return;

            const target = event.target as HTMLElement | null;
            if (
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.isContentEditable)
            ) {
                return;
            }

            const focusedRowId = target?.closest?.('[data-ak-qid]')?.getAttribute('data-ak-qid') ?? null;
            const effectiveId = focusedRowId || cursorQuestionId;
            const activeIdx = effectiveId ? visibleMcqs.findIndex((q) => q.id === effectiveId) : -1;

            if (event.key === 'ArrowDown' && activeIdx >= 0) {
                event.preventDefault();
                const next = visibleMcqs[Math.min(visibleMcqs.length - 1, activeIdx + 1)];
                if (next) {
                    setCursorQuestionId(next.id);
                    document.querySelector<HTMLElement>(`[data-ak-qid="${next.id}"] button[role="radio"]`)?.focus();
                }
                return;
            }
            if (event.key === 'ArrowUp' && activeIdx >= 0) {
                event.preventDefault();
                const prev = visibleMcqs[Math.max(0, activeIdx - 1)];
                if (prev) {
                    setCursorQuestionId(prev.id);
                    document.querySelector<HTMLElement>(`[data-ak-qid="${prev.id}"] button[role="radio"]`)?.focus();
                }
                return;
            }

            const key = event.key.toUpperCase();
            if (key === 'A' || key === 'B' || key === 'C' || key === 'D') {
                if (activeIdx < 0) return;
                const current = visibleMcqs[activeIdx];
                if (!current) return;
                event.preventDefault();
                onUpdateAnswer(current.sectionIndex, current.questionIndex, key);
                onAfterAnswerChange?.(current.id);
                const next = visibleMcqs[activeIdx + 1];
                if (next) setCursorQuestionId(next.id);
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [readOnly, visibleMcqs, cursorQuestionId, onUpdateAnswer, onAfterAnswerChange]);

    if (groupedSections.length === 0) {
        return (
            <div
                tabIndex={-1}
                data-ak-empty="true"
                role="status"
                style={{
                    padding: '1.75rem 1.35rem',
                    fontSize: '0.875rem',
                    fontWeight: 600,
                    color: missingOnly ? 'var(--thcs-ok)' : 'var(--thcs-ink-muted)',
                }}
            >
                {missingOnly ? 'All matching questions have answers.' : 'No questions to display.'}
            </div>
        );
    }

    return (
        <div style={{ padding: '1rem 1.35rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            {groupedSections.map((group) => (
                <section key={group.key} aria-label={`${group.name} answer key`}>
                    <div className="thcs-ak-sec-head">
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--thcs-ink)', letterSpacing: '-0.01em' }}>
                            {group.name}
                        </span>
                        <span
                            className="thcs-micro"
                            style={{
                                fontVariantNumeric: 'tabular-nums',
                                color:
                                    group.answeredInSection === group.totalGradable && group.totalGradable > 0
                                        ? 'var(--thcs-ok)'
                                        : 'var(--thcs-ink-muted)',
                            }}
                        >
                            {group.answeredInSection}/{group.totalGradable} keyed
                        </span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                        {group.visible.map((q) => {
                            const answered = isThcsQuestionAnswered(q);

                            if (isThcsMcqQuestion(q)) {
                                const isCursor = cursorQuestionId === q.id;
                                const answerIdx = LABELS.indexOf(q.correctAnswer as (typeof LABELS)[number]);
                                const chosenOptionText =
                                    answerIdx >= 0 ? stripInlineHtml(q.options?.[answerIdx]) : '';
                                const fallbackStem = stripInlineHtml(q.questionText);

                                return (
                                    <div
                                        key={q.id}
                                        data-ak-qid={q.id}
                                        className={`thcs-ak-row${isCursor ? ' is-cursor' : ''}${!answered ? ' is-missing' : ''}`}
                                        onClick={() => setCursorQuestionId(q.id)}
                                        onFocus={() => setCursorQuestionId(q.id)}
                                    >
                                        <span
                                            style={{
                                                fontWeight: 700,
                                                fontSize: '0.8rem',
                                                fontVariantNumeric: 'tabular-nums',
                                                color: answered ? 'var(--thcs-ink-sec)' : 'var(--thcs-warn)',
                                            }}
                                        >
                                            Q{q.questionNumber}
                                        </span>

                                        <div
                                            role="radiogroup"
                                            aria-label={`Question ${q.questionNumber}`}
                                            className="thcs-ak-seg"
                                            onKeyDown={(e) => {
                                                if (readOnly) return;
                                                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                                                e.preventDefault();
                                                const curIdx = Math.max(0, LABELS.indexOf(q.correctAnswer as (typeof LABELS)[number]));
                                                const nextIdx =
                                                    e.key === 'ArrowRight'
                                                        ? (curIdx + 1) % LABELS.length
                                                        : (curIdx - 1 + LABELS.length) % LABELS.length;
                                                const nextLabel = LABELS[nextIdx]!;
                                                onUpdateAnswer(q.sectionIndex, q.questionIndex, nextLabel);
                                                onAfterAnswerChange?.(q.id);
                                                const btns = e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]');
                                                btns[nextIdx]?.focus();
                                            }}
                                        >
                                            {LABELS.map((label) => {
                                                const picked = q.correctAnswer === label;
                                                return (
                                                    <button
                                                        key={label}
                                                        type="button"
                                                        role="radio"
                                                        aria-checked={picked}
                                                        aria-label={`Question ${q.questionNumber}: ${label}`}
                                                        disabled={readOnly}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            if (readOnly) return;
                                                            onUpdateAnswer(q.sectionIndex, q.questionIndex, label);
                                                            onAfterAnswerChange?.(q.id);
                                                            const idx = visibleMcqs.findIndex((item) => item.id === q.id);
                                                            const next = idx >= 0 ? visibleMcqs[idx + 1] : undefined;
                                                            setCursorQuestionId(next ? next.id : q.id);
                                                        }}
                                                    >
                                                        {label}
                                                    </button>
                                                );
                                            })}
                                        </div>

                                        <div className="thcs-ak-chosen" title={chosenOptionText || fallbackStem || undefined}>
                                            {chosenOptionText ? (
                                                <span>{chosenOptionText}</span>
                                            ) : answered ? (
                                                <span style={{ color: 'var(--thcs-ink-muted)', fontFamily: 'var(--thcs-font)', fontSize: '0.78rem' }}>
                                                    Option {q.correctAnswer}
                                                </span>
                                            ) : (
                                                <span style={{ color: 'var(--thcs-warn)', fontFamily: 'var(--thcs-font)', fontSize: '0.76rem' }}>
                                                    {fallbackStem ? `Missing · ${fallbackStem}` : 'Select A–D'}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                );
                            }

                            if (isThcsFillInQuestion(q)) {
                                const blankCount = Math.max(1, getFillInBlankCount(q));
                                const normalizedBlanks = Array.from(
                                    { length: blankCount },
                                    (_, i) => q.blankAnswers?.[i] || { acceptedAnswers: [] },
                                );
                                return (
                                    <div
                                        key={q.id}
                                        data-ak-qid={q.id}
                                        style={{
                                            padding: '0.55rem 0.75rem',
                                            borderLeftWidth: '2.5px',
                                            borderLeftStyle: 'solid',
                                            borderLeftColor: answered ? 'var(--thcs-hairline)' : '#c27803',
                                            background: answered ? 'transparent' : 'var(--thcs-warn-bg)',
                                            borderRadius: '0 6px 6px 0',
                                        }}
                                    >
                                        <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--thcs-indigo-slate)', fontVariantNumeric: 'tabular-nums' }}>
                                            Q{q.questionNumber}
                                            {q.sentenceTemplate && (
                                                <span className="thcs-exam-serif" style={{ fontWeight: 400, fontSize: '0.86rem', color: 'var(--thcs-ink-sec)', marginLeft: '0.5rem' }}>
                                                    {q.sentenceTemplate}
                                                </span>
                                            )}
                                        </div>
                                        <THCSFillInAnswerInput
                                            blankAnswers={normalizedBlanks}
                                            readOnly={readOnly}
                                            onUpdate={(blankIndex, answers) => {
                                                onUpdateFillInAnswers?.(q.sectionIndex, q.questionIndex, blankIndex, answers);
                                                onAfterAnswerChange?.(q.id);
                                            }}
                                            onRequestAI={() => onRequestAISuggestions?.(q.sectionIndex, q.questionIndex)}
                                        />
                                    </div>
                                );
                            }

                            if (isThcsWritingQuestion(q)) {
                                return (
                                    <div
                                        key={q.id}
                                        data-ak-qid={q.id}
                                        style={{
                                            padding: '0.55rem 0.75rem',
                                            borderLeftWidth: '2.5px',
                                            borderLeftStyle: 'solid',
                                            borderLeftColor: answered ? 'var(--thcs-hairline)' : '#c27803',
                                            background: answered ? 'transparent' : 'var(--thcs-warn-bg)',
                                            borderRadius: '0 6px 6px 0',
                                        }}
                                    >
                                        <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--thcs-indigo-slate)', fontVariantNumeric: 'tabular-nums' }}>
                                            Q{q.questionNumber} ({q.type === 'sentence-rewrite' ? 'Given start' : 'Keyword'})
                                        </div>
                                        <THCSWritingAnswerInput
                                            modelAnswers={q.modelAnswers || []}
                                            readOnly={readOnly}
                                            onUpdate={(answers) => {
                                                onUpdateModelAnswers?.(q.sectionIndex, q.questionIndex, answers);
                                                onAfterAnswerChange?.(q.id);
                                            }}
                                            onRequestAI={() => onRequestAISuggestions?.(q.sectionIndex, q.questionIndex)}
                                        />
                                    </div>
                                );
                            }

                            if (isThcsClozeQuestion(q)) {
                                const blanks = getClozeBlankNumbers(q.passageTemplate || q.questionText);
                                return (
                                    <div
                                        key={q.id}
                                        data-ak-qid={q.id}
                                        style={{
                                            padding: '0.55rem 0.75rem',
                                            borderLeftWidth: '2.5px',
                                            borderLeftStyle: 'solid',
                                            borderLeftColor: answered ? 'var(--thcs-hairline)' : '#c27803',
                                            background: answered ? 'transparent' : 'var(--thcs-warn-bg)',
                                            borderRadius: '0 6px 6px 0',
                                        }}
                                    >
                                        <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--thcs-indigo-slate)', marginBottom: '0.25rem', fontVariantNumeric: 'tabular-nums' }}>
                                            Q{q.questionNumber} · {blanks.length} blank{blanks.length === 1 ? '' : 's'}
                                        </div>
                                        {blanks.map((blankNum) => (
                                            <THCSClozeAnswerInput
                                                key={blankNum}
                                                wordBank={q.wordBank || []}
                                                selectedWord={(q.blankMapping || {})[blankNum] || ''}
                                                blankNumber={blankNum}
                                                readOnly={readOnly}
                                                onUpdate={(word) => {
                                                    onUpdateClozeMapping?.(q.sectionIndex, q.questionIndex, blankNum, word);
                                                    onAfterAnswerChange?.(q.id);
                                                }}
                                            />
                                        ))}
                                    </div>
                                );
                            }

                            return null;
                        })}
                    </div>
                </section>
            ))}
        </div>
    );
};

export default THCSAnswerKeyPanel;
