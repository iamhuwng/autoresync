/**
 * THCSAnswerKeyPanel — Compact Soft Iris Answer Key panel matching the preferred modal mockup.
 * - Clean 2–3 column MCQ grid (`.thcs-ak-grid`) with quiet section headers when 2+ sections exist.
 * - Crisp segmented A | B | C | D radios with option text on hover tooltips & accessible labels.
 * - Focus-derived keyboard A–D auto-advance and WAI-ARIA ArrowLeft/ArrowRight radio semantics.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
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
    const panelRef = useRef<HTMLDivElement | null>(null);
    const cursorQuestionIdRef = useRef<string | null>(cursorQuestionId);
    cursorQuestionIdRef.current = cursorQuestionId;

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
                    visibleMcqs: visible.filter(isThcsMcqQuestion),
                    visibleOther: visible.filter((q) => !isThcsMcqQuestion(q)),
                    totalVisible: visible.length,
                };
            })
            .filter((group) => group.totalVisible > 0);
    }, [sections, typeFilter, missingOnly]);

    const visibleMcqs = useMemo(
        () => groupedSections.flatMap((g) => g.visibleMcqs),
        [groupedSections],
    );

    const visibleMcqsRef = useRef(visibleMcqs);
    visibleMcqsRef.current = visibleMcqs;
    const onUpdateAnswerRef = useRef(onUpdateAnswer);
    onUpdateAnswerRef.current = onUpdateAnswer;
    const onAfterAnswerChangeRef = useRef(onAfterAnswerChange);
    onAfterAnswerChangeRef.current = onAfterAnswerChange;

    useEffect(() => {
        if (cursorQuestionId && !visibleMcqs.some((q) => q.id === cursorQuestionId)) {
            setCursorQuestionId(visibleMcqs[0]?.id ?? null);
        }
    }, [cursorQuestionId, visibleMcqs]);

    // Focus-derived keyboard cursor auto-advance across the MCQ grid
    useEffect(() => {
        if (readOnly) return;

        const focusQuestionRow = (questionId: string) => {
            const root = panelRef.current ?? document;
            const row = Array.from(root.querySelectorAll<HTMLElement>('[data-ak-qid]')).find(
                (el) => el.getAttribute('data-ak-qid') === questionId,
            );
            const btn =
                row?.querySelector<HTMLElement>('button[role="radio"][aria-checked="true"]') ??
                row?.querySelector<HTMLElement>('button[role="radio"]');
            btn?.focus();
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            const mcqs = visibleMcqsRef.current;
            if (mcqs.length === 0) return;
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
            const effectiveId = focusedRowId || cursorQuestionIdRef.current;
            const activeIdx = effectiveId ? mcqs.findIndex((q) => q.id === effectiveId) : -1;

            if (event.key === 'ArrowDown' && activeIdx >= 0) {
                event.preventDefault();
                const next = mcqs[Math.min(mcqs.length - 1, activeIdx + 1)];
                if (next) {
                    cursorQuestionIdRef.current = next.id;
                    setCursorQuestionId(next.id);
                    focusQuestionRow(next.id);
                }
                return;
            }
            if (event.key === 'ArrowUp' && activeIdx >= 0) {
                event.preventDefault();
                const prev = mcqs[Math.max(0, activeIdx - 1)];
                if (prev) {
                    cursorQuestionIdRef.current = prev.id;
                    setCursorQuestionId(prev.id);
                    focusQuestionRow(prev.id);
                }
                return;
            }

            const key = event.key.toUpperCase();
            if (key === 'A' || key === 'B' || key === 'C' || key === 'D') {
                if (activeIdx < 0) return;
                const current = mcqs[activeIdx];
                if (!current) return;
                event.preventDefault();
                onUpdateAnswerRef.current(current.sectionIndex, current.questionIndex, key);
                onAfterAnswerChangeRef.current?.(current.id);
                const next = mcqs[activeIdx + 1];
                if (next) {
                    cursorQuestionIdRef.current = next.id;
                    setCursorQuestionId(next.id);
                    focusQuestionRow(next.id);
                }
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [readOnly]);

    if (groupedSections.length === 0) {
        return (
            <div
                tabIndex={-1}
                data-ak-empty="true"
                role="status"
                style={{
                    padding: '1.5rem 1.25rem',
                    fontSize: '0.85rem',
                    fontWeight: 600,
                    color: missingOnly ? 'var(--thcs-ok)' : 'var(--thcs-ink-muted)',
                }}
            >
                {missingOnly ? 'All matching questions have answers.' : 'No questions to display.'}
            </div>
        );
    }

    const showSectionHeaders = sections.length > 1;

    return (
        <div ref={panelRef} style={{ padding: '0.9rem 1.25rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
            {groupedSections.map((group) => (
                <section key={group.key} aria-label={`${group.name} answer key`}>
                    {showSectionHeaders && (
                        <div className="thcs-ak-sec-head">
                            <span style={{ fontSize: '0.76rem', fontWeight: 650, color: 'var(--thcs-ink)' }}>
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
                                {group.answeredInSection}/{group.totalGradable}
                            </span>
                        </div>
                    )}

                    {/* Compact 2–3 Column MCQ Grid */}
                    {group.visibleMcqs.length > 0 && (
                        <div className="thcs-ak-grid">
                            {group.visibleMcqs.map((q) => {
                                const answered = isThcsQuestionAnswered(q);
                                const isCursor = cursorQuestionId === q.id;
                                const stemTitle = stripInlineHtml(q.questionText);

                                return (
                                    <div
                                        key={q.id}
                                        data-ak-qid={q.id}
                                        className={`thcs-ak-cell${isCursor ? ' is-cursor' : ''}${!answered ? ' is-missing' : ''}`}
                                        title={stemTitle || undefined}
                                        onClick={() => setCursorQuestionId(q.id)}
                                        onFocus={() => setCursorQuestionId(q.id)}
                                    >
                                        <span
                                            style={{
                                                fontWeight: 700,
                                                fontSize: '0.78rem',
                                                minWidth: 30,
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
                                            {LABELS.map((label, optIdx) => {
                                                const picked = q.correctAnswer === label;
                                                const optText = stripInlineHtml(q.options?.[optIdx]);
                                                return (
                                                    <button
                                                        key={label}
                                                        type="button"
                                                        role="radio"
                                                        aria-checked={picked}
                                                        aria-label={`Question ${q.questionNumber}: ${label}`}
                                                        title={optText ? `${label}. ${optText}` : `Option ${label}`}
                                                        disabled={readOnly}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            if (readOnly) return;
                                                            onUpdateAnswer(q.sectionIndex, q.questionIndex, label);
                                                            onAfterAnswerChange?.(q.id);
                                                            setCursorQuestionId(q.id);
                                                        }}
                                                    >
                                                        {label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {/* Fill-in, Writing & Cloze Type-Specific Editors */}
                    {group.visibleOther.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginTop: group.visibleMcqs.length > 0 ? '0.75rem' : 0 }}>
                            {group.visibleOther.map((q) => {
                                const answered = isThcsQuestionAnswered(q);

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
                                                padding: '0.5rem 0.7rem',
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
                                                    <span style={{ fontWeight: 400, color: 'var(--thcs-ink-sec)', marginLeft: '0.5rem' }}>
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
                                                padding: '0.5rem 0.7rem',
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
                                                padding: '0.5rem 0.7rem',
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
                    )}
                </section>
            ))}
        </div>
    );
};

export default THCSAnswerKeyPanel;
