/**
 * THCSQuestionsStep — Split Desk Build Test workspace (Opus 5.5 UX upgrades).
 * - Scales cleanly to 16+ sections with exam-part subheaders, Q# range, key-progress bar,
 *   search by name or Q#, and "Missing keys only" filter.
 * - 10-point budget meter with one-click balance fix.
 * - Section presets popover on `+ Add` (creates N typed questions + passage for reading).
 * - Cross-section navigation handoff so floating arrows continue across section boundaries.
 * - Mobile bottom-sheet section switcher (`<= 768px`).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import THCSSectionBlock from './THCSSectionBlock';
import { THCSDndSectionsContainer } from './THCSDndSectionsContainer';
import { toast } from '../modern/ToastNotification';
import type { THCSSection } from '../../types/thcs-test.types';
import {
    classifyThcsExamPart,
    createThcsSectionFromPreset,
    getThcsPointBudgetSuggestion,
    getThcsQuestionAnswerSummary,
    getThcsSectionEffectivePoints,
    isThcsClozePassageBound,
    recalculateThcsQuestionNumbers,
    THCS_EXAM_PARTS,
    THCS_SECTION_PRESETS,
    type ThcsSectionPreset,
} from '../../utils/thcsQuestionReadiness';
import './THCSStudio.css';

export interface THCSQuestionsStepProps {
    sections: THCSSection[];
    draftId: string | null;
    readOnly?: boolean;
    /** Optional externally selected section/question (e.g. Review readiness jump or `/` Jump Q#) */
    targetSectionId?: string | null;
    targetQuestionId?: string | null;
    onTargetConsumed?: () => void;
    onEnsureAudioDraft?: (sectionId: string) => Promise<string | null>;
    onUploadingChange?: (uploading: boolean) => void;
    onSectionUpdate: (index: number, section: THCSSection) => void;
    onSectionDelete: (index: number) => void;
    onSectionMove: (index: number, direction: -1 | 1) => void;
    onAddSection: () => void;
    onReorder: (newSections: THCSSection[]) => void;
    onTrackAction?: (actionName: string, metadata?: Record<string, unknown>) => void;
}

const THCSQuestionsStep: React.FC<THCSQuestionsStepProps> = ({
    sections,
    draftId,
    readOnly = false,
    targetSectionId,
    targetQuestionId,
    onTargetConsumed,
    onEnsureAudioDraft,
    onUploadingChange,
    onSectionUpdate,
    onSectionDelete,
    onSectionMove,
    onAddSection,
    onReorder,
    onTrackAction,
}) => {
    const [activeSectionId, setActiveSectionId] = useState<string | null>(
        sections.length > 0 ? sections[0]!.id : null,
    );
    const [pendingSelectLast, setPendingSelectLast] = useState(false);
    const [focusedQuestionId, setFocusedQuestionId] = useState<string | null>(null);
    const [railQuery, setRailQuery] = useState('');
    const [missingOnlyFilter, setMissingOnlyFilter] = useState(false);
    const [showPresetMenu, setShowPresetMenu] = useState(false);
    const [showMobileSheet, setShowMobileSheet] = useState(false);
    const presetWrapRef = useRef<HTMLDivElement>(null);
    const mobileSheetRef = useRef<HTMLDialogElement>(null);

    useEffect(() => {
        if (!pendingSelectLast || sections.length === 0) return;
        setActiveSectionId(sections[sections.length - 1]!.id);
        setPendingSelectLast(false);
    }, [pendingSelectLast, sections]);

    useEffect(() => {
        if (!targetSectionId) return;
        if (sections.some((s) => s.id === targetSectionId)) {
            setActiveSectionId(targetSectionId);
            setFocusedQuestionId(targetQuestionId ?? null);
            onTargetConsumed?.();
        }
    }, [targetSectionId, targetQuestionId, sections, onTargetConsumed]);

    // Close preset popover on outside click
    useEffect(() => {
        if (!showPresetMenu) return;
        const onDocClick = (e: MouseEvent) => {
            if (presetWrapRef.current && !presetWrapRef.current.contains(e.target as Node)) {
                setShowPresetMenu(false);
            }
        };
        document.addEventListener('mousedown', onDocClick);
        return () => document.removeEventListener('mousedown', onDocClick);
    }, [showPresetMenu]);

    // Sync mobile bottom sheet dialog
    useEffect(() => {
        const sheet = mobileSheetRef.current;
        if (!sheet) return;
        if (showMobileSheet && !sheet.open) {
            if (typeof sheet.showModal === 'function') sheet.showModal();
            else sheet.setAttribute('open', '');
        } else if (!showMobileSheet && sheet.open) {
            if (typeof sheet.close === 'function') sheet.close();
            else sheet.removeAttribute('open');
        }
    }, [showMobileSheet]);

    // Per-section global question offsets & ranges
    const sectionRanges = useMemo(() => {
        const ranges: Array<{ start: number; end: number; offset: number; missing: number; answered: number }> = [];
        let acc = 0;
        for (const sec of sections) {
            const count = sec.questions.length;
            let answered = 0;
            let missing = 0;
            for (const q of sec.questions) {
                if (q.type === 'raw-text-fallback') continue;
                if (getThcsQuestionAnswerSummary(q).answered) answered += 1;
                else missing += 1;
            }
            ranges.push({
                offset: acc,
                start: count > 0 ? acc + 1 : 0,
                end: count > 0 ? acc + count : 0,
                missing,
                answered,
            });
            acc += count;
        }
        return ranges;
    }, [sections]);

    const totalQuestions = sections.reduce((sum, s) => sum + s.questions.length, 0);
    const totalPoints = sections.reduce((sum, s) => sum + getThcsSectionEffectivePoints(s), 0);
    const totalMissingSections = sectionRanges.filter((r) => r.missing > 0).length;
    const budget = useMemo(() => getThcsPointBudgetSuggestion(sections, 10), [sections]);

    const partTotals = useMemo(() => {
        const map = new Map<string, { qCount: number; pts: number; label: string }>();
        for (const meta of THCS_EXAM_PARTS) {
            map.set(meta.key, { qCount: 0, pts: 0, label: meta.label });
        }
        sections.forEach((sec) => {
            const key = classifyThcsExamPart(sec);
            const entry = map.get(key)!;
            entry.qCount += sec.questions.length;
            entry.pts = +(entry.pts + getThcsSectionEffectivePoints(sec)).toFixed(2);
        });
        return map;
    }, [sections]);

    const activeIndex = pendingSelectLast
        ? sections.length - 1
        : activeSectionId === null
            ? 0
            : sections.findIndex((section) => section.id === activeSectionId);
    const selectedIndex = activeIndex >= 0 ? activeIndex : 0;
    const selectedSection = sections[selectedIndex];
    const selectedRange = sectionRanges[selectedIndex] || { start: 0, end: 0, offset: 0, missing: 0, answered: 0 };

    // Previous / Next non-empty structured sections for seamless cross-section arrow navigation
    const prevAdjacent = useMemo(() => {
        for (let i = selectedIndex - 1; i >= 0; i--) {
            const sec = sections[i]!;
            const structured = sec.questions.filter((q) => q.type !== 'raw-text-fallback');
            if (structured.length > 0) {
                return { section: sec, lastQuestionId: structured[structured.length - 1]!.id };
            }
        }
        return null;
    }, [sections, selectedIndex]);

    const nextAdjacent = useMemo(() => {
        for (let i = selectedIndex + 1; i < sections.length; i++) {
            const sec = sections[i]!;
            const structured = sec.questions.filter((q) => q.type !== 'raw-text-fallback');
            if (structured.length > 0) {
                return { section: sec, firstQuestionId: structured[0]!.id };
            }
        }
        return null;
    }, [sections, selectedIndex]);

    // Filter matching for rail
    const isFiltering = railQuery.trim().length > 0 || missingOnlyFilter;
    const visibleSectionIds = useMemo(() => {
        const q = railQuery.trim().toLowerCase();
        const qNumMatch = q.match(/^q?(\d+)$/i);
        const qNum = qNumMatch ? parseInt(qNumMatch[1]!, 10) : null;
        const set = new Set<string>();

        sections.forEach((sec, idx) => {
            const r = sectionRanges[idx]!;
            if (missingOnlyFilter && r.missing === 0) return;
            if (q) {
                const nameMatches = (sec.name || '').toLowerCase().includes(q);
                const rangeMatches = qNum !== null && r.start > 0 && qNum >= r.start && qNum <= r.end;
                if (!nameMatches && !rangeMatches) return;
            }
            set.add(sec.id);
        });
        return set;
    }, [sections, sectionRanges, railQuery, missingOnlyFilter]);

    const selectSection = (sectionId: string, questionId: string | null = null) => {
        setPendingSelectLast(false);
        setActiveSectionId(sectionId);
        setFocusedQuestionId(questionId);
        setShowMobileSheet(false);
    };

    const addBlankSectionAndSelect = () => {
        if (readOnly) return;
        setShowPresetMenu(false);
        setPendingSelectLast(true);
        setFocusedQuestionId(null);
        onAddSection();
    };

    const addPresetSectionAndSelect = (preset: ThcsSectionPreset) => {
        if (readOnly) return;
        setShowPresetMenu(false);
        const created = createThcsSectionFromPreset(preset, sections.length);
        onReorder(recalculateThcsQuestionNumbers([...sections, created]));
        setActiveSectionId(created.id);
        setFocusedQuestionId(null);
        setShowMobileSheet(false);
        toast.success(`Added ${preset.label} (${preset.count} Q).`);
    };

    const handleApplyBudgetFix = () => {
        if (readOnly || !budget.fixOption) return;
        const target = sections[budget.fixOption.sectionIndex];
        if (!target) return;
        onSectionUpdate(budget.fixOption.sectionIndex, {
            ...target,
            pointMode: 'auto',
            totalPoints: budget.fixOption.nextTotalPoints,
        });
        toast.success(
            `Updated "${budget.fixOption.sectionName}" to ${budget.fixOption.nextTotalPoints} pts (${budget.fixOption.perQuestionLabel}).`,
        );
    };

    const handleMoveQuestionsToSection = (questionIds: string[], targetSectionId: string) => {
        if (readOnly || !selectedSection || targetSectionId === selectedSection.id) return;
        const moving = selectedSection.questions.filter((q) => questionIds.includes(q.id));
        if (moving.length === 0) return;

        if (moving.some((q) => isThcsClozePassageBound(q))) {
            toast.warning('Cloze passage questions stay linked to their reading passage section.');
            return;
        }

        const nextSections = sections.map((sec) => {
            if (sec.id === selectedSection.id) {
                return { ...sec, questions: sec.questions.filter((q) => !questionIds.includes(q.id)) };
            }
            if (sec.id === targetSectionId) {
                return { ...sec, questions: [...sec.questions, ...moving] };
            }
            return sec;
        });

        onReorder(recalculateThcsQuestionNumbers(nextSections));
        const destName = sections.find((s) => s.id === targetSectionId)?.name || 'target section';
        toast.success(`Moved ${moving.length} question${moving.length === 1 ? '' : 's'} to "${destName}".`);
    };

    const renderSectionRow = (section: THCSSection, index: number, showPartHeader: boolean) => {
        const isActive = section.id === selectedSection?.id;
        const range = sectionRanges[index] || { start: 0, end: 0, missing: 0, answered: 0 };
        const qCount = section.questions.length;
        const pts = getThcsSectionEffectivePoints(section);
        const needsReview =
            section.importSourceNeedsReview !== false &&
            (section.isRawTextFallback || section.questions.some((q) => q.type === 'raw-text-fallback'));
        const hasWarn = needsReview || range.missing > 0 || qCount === 0;
        const gradable = range.answered + range.missing;
        const pct = gradable > 0 ? Math.round((range.answered / gradable) * 100) : 0;
        const rangeLabel = range.start > 0 ? (range.start === range.end ? `Q${range.start}` : `Q${range.start}–${range.end}`) : 'Empty';
        const partKey = classifyThcsExamPart(section);
        const partInfo = partTotals.get(partKey);

        return (
            <div key={section.id} style={{ width: '100%' }}>
                {showPartHeader && partInfo && (
                    <div className="thcs-rail-part">
                        <span>{partInfo.label}</span>
                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {partInfo.qCount} Q · {partInfo.pts} pts
                        </span>
                    </div>
                )}
                <button
                    type="button"
                    className="thcs-group-row"
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => selectSection(section.id)}
                >
                    <span
                        className={`thcs-dot ${hasWarn ? 'thcs-dot--warn' : 'thcs-dot--ok'}`}
                        style={{ marginTop: 5 }}
                        aria-hidden="true"
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.35rem' }}>
                            <span className="thcs-group-row__title">{section.name || 'Untitled'}</span>
                            {section.externalAudio && (
                                <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="var(--thcs-sky)"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-label="Audio attached"
                                    style={{ flexShrink: 0 }}
                                >
                                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                                </svg>
                            )}
                        </div>
                        <div className="thcs-group-row__meta">
                            {rangeLabel} · {qCount} Q · {pts} pts
                            {needsReview
                                ? ' · Needs review'
                                : range.missing > 0
                                    ? ` · ${range.missing} missing`
                                    : ''}
                        </div>
                        {gradable > 0 && (
                            <div className="thcs-rail-bar" aria-hidden="true">
                                <div
                                    className={`thcs-rail-bar__fill${range.missing > 0 ? ' is-warn' : ''}`}
                                    style={{ width: `${pct}%` }}
                                />
                            </div>
                        )}
                    </div>
                </button>
            </div>
        );
    };

    const addPresetMenu = !readOnly && (
        <div className="thcs-preset-wrap" ref={presetWrapRef}>
            <button
                type="button"
                className="thcs-text-link"
                aria-expanded={showPresetMenu}
                aria-haspopup="menu"
                onClick={() => setShowPresetMenu((prev) => !prev)}
            >
                + Add
            </button>
            {showPresetMenu && (
                <div className="thcs-preset-menu" role="menu" aria-label="Add section preset">
                    <button
                        type="button"
                        role="menuitem"
                        className="thcs-preset-item"
                        style={{ fontWeight: 650 }}
                        onClick={addBlankSectionAndSelect}
                    >
                        <span>Blank section</span>
                        <span style={{ fontSize: '0.7rem', color: 'var(--thcs-ink-muted)' }}>0 Q</span>
                    </button>
                    <div style={{ height: 1, background: 'var(--thcs-hairline)', margin: '0.2rem 0' }} />
                    {THCS_SECTION_PRESETS.map((preset) => (
                        <button
                            key={preset.id}
                            type="button"
                            role="menuitem"
                            className="thcs-preset-item"
                            onClick={() => addPresetSectionAndSelect(preset)}
                        >
                            <span>{preset.label}</span>
                            <span style={{ fontSize: '0.7rem', color: 'var(--thcs-ink-muted)', fontVariantNumeric: 'tabular-nums' }}>
                                {preset.count} Q · {preset.points}p
                            </span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );

    const showPartSubheaders = sections.length >= 4;

    return (
        <div className="thcs-questions-root" style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minWidth: 0, minHeight: 0 }}>
            {/* Compact Mobile Question Group Trigger (opens native bottom sheet) */}
            <div className="thcs-mobile-sec-bar">
                <button
                    type="button"
                    className="thcs-btn thcs-btn--secondary"
                    style={{ flex: 1, justifyContent: 'space-between', fontWeight: 600 }}
                    aria-label="Open section switcher"
                    onClick={() => setShowMobileSheet(true)}
                >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {selectedSection?.name || 'Select section'}{' '}
                        <span style={{ color: 'var(--thcs-ink-muted)', fontWeight: 500 }}>
                            ({selectedRange.start > 0 ? `Q${selectedRange.start}–${selectedRange.end}` : '0 Q'})
                        </span>
                    </span>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <polyline points="6 9 12 15 18 9" />
                    </svg>
                </button>
                {!readOnly && (
                    <button type="button" className="thcs-text-link" onClick={addBlankSectionAndSelect}>
                        + Add
                    </button>
                )}
            </div>

            <div className="thcs-build-desk">
                {/* Left Soft Iris Question Group Rail */}
                <aside className="thcs-group-rail" aria-label="Question groups">
                    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}>
                        <div className="thcs-group-rail__head">
                            <span className="thcs-micro">Sections ({sections.length})</span>
                            {addPresetMenu}
                        </div>

                        {sections.length >= 4 && (
                            <div className="thcs-rail-filter">
                                <input
                                    type="search"
                                    className="thcs-rail-search"
                                    aria-label="Filter sections or question number"
                                    placeholder="Filter sections or Q#..."
                                    value={railQuery}
                                    onChange={(e) => setRailQuery(e.target.value)}
                                />
                                {(totalMissingSections > 0 || missingOnlyFilter) && (
                                    <button
                                        type="button"
                                        className={`thcs-chip${missingOnlyFilter ? ' is-active' : ''}`}
                                        style={{ alignSelf: 'flex-start', fontSize: '0.72rem' }}
                                        aria-pressed={missingOnlyFilter}
                                        onClick={() => setMissingOnlyFilter((prev) => !prev)}
                                    >
                                        Missing keys only ({totalMissingSections})
                                    </button>
                                )}
                            </div>
                        )}

                        <div className="thcs-group-rail__list">
                            {isFiltering ? (
                                (() => {
                                    const filtered = sections
                                        .map((sec, idx) => ({ sec, idx }))
                                        .filter(({ sec }) => visibleSectionIds.has(sec.id));
                                    if (filtered.length === 0) {
                                        return (
                                            <div style={{ padding: '0.75rem 0.6rem', fontSize: '0.78rem', color: 'var(--thcs-ink-muted)' }}>
                                                No sections match filter.
                                            </div>
                                        );
                                    }
                                    return filtered.map(({ sec, idx }) => renderSectionRow(sec, idx, false));
                                })()
                            ) : (
                                <THCSDndSectionsContainer
                                    sections={sections}
                                    disabled={readOnly}
                                    onReorder={onReorder}
                                    renderSection={(section, idx) => {
                                        const prevPart = idx > 0 ? classifyThcsExamPart(sections[idx - 1]!) : null;
                                        const curPart = classifyThcsExamPart(section);
                                        return renderSectionRow(section, idx, showPartSubheaders && curPart !== prevPart);
                                    }}
                                />
                            )}
                        </div>
                    </div>

                    {/* 10-Point Budget Meter */}
                    <div className="thcs-budget" aria-label="Point budget">
                        <div className="thcs-budget__head">
                            <span className="thcs-micro">Point Budget</span>
                            <strong style={{ color: budget.isBalanced ? 'var(--thcs-ok)' : 'var(--thcs-ink)' }}>
                                {budget.totalPoints} / {budget.targetPoints} pts
                            </strong>
                        </div>
                        <div className="thcs-budget__track" aria-hidden="true">
                            {budget.parts.map((part) => (
                                <div
                                    key={part.key}
                                    title={`${part.label}: ${part.points} pts`}
                                    style={{
                                        width: `${Math.min(100, (part.points / Math.max(budget.targetPoints, budget.totalPoints || 1)) * 100)}%`,
                                        background: part.color,
                                    }}
                                />
                            ))}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '0.71rem', color: budget.isBalanced ? 'var(--thcs-ok)' : 'var(--thcs-ink-muted)', fontVariantNumeric: 'tabular-nums' }}>
                                {totalQuestions} Q
                                {!budget.isBalanced && totalQuestions > 0
                                    ? ` · ${Math.abs(budget.delta)} pts ${budget.delta > 0 ? 'short' : 'over'}`
                                    : totalQuestions > 0
                                        ? ' · On target'
                                        : ''}
                            </span>
                            {!readOnly && !budget.isBalanced && budget.fixOption && (
                                <button
                                    type="button"
                                    className="thcs-budget__fix"
                                    onClick={handleApplyBudgetFix}
                                >
                                    Fix: {budget.fixOption.sectionName} → {budget.fixOption.perQuestionLabel}
                                </button>
                            )}
                        </div>
                    </div>
                </aside>

                {/* Right Pure White Work Plane */}
                <div className="thcs-work-plane">
                    {sections.length === 0 ? (
                        <div role="status" style={{ padding: '1.5rem', color: 'var(--thcs-ink-sec)', fontSize: '0.875rem' }}>
                            No sections yet.{' '}
                            {!readOnly && (
                                <button type="button" className="thcs-text-link" onClick={addBlankSectionAndSelect}>
                                    + Add Section
                                </button>
                            )}
                        </div>
                    ) : (
                        selectedSection && (
                            <THCSSectionBlock
                                key={selectedSection.id}
                                section={selectedSection}
                                sectionIndex={selectedIndex}
                                totalSections={sections.length}
                                globalQuestionOffset={selectedRange.offset}
                                draftId={draftId}
                                readOnly={readOnly}
                                focusedQuestionId={focusedQuestionId}
                                onFocusedQuestionChange={setFocusedQuestionId}
                                prevSectionName={prevAdjacent?.section.name}
                                nextSectionName={nextAdjacent?.section.name}
                                onGoToPrevSectionLast={
                                    prevAdjacent
                                        ? () => selectSection(prevAdjacent.section.id, prevAdjacent.lastQuestionId)
                                        : undefined
                                }
                                onGoToNextSectionFirst={
                                    nextAdjacent
                                        ? () => selectSection(nextAdjacent.section.id, nextAdjacent.firstQuestionId)
                                        : undefined
                                }
                                allSections={sections.map((s) => ({ id: s.id, name: s.name || 'Untitled' }))}
                                onMoveQuestionsToSection={handleMoveQuestionsToSection}
                                allowDraftAudio={Boolean(onEnsureAudioDraft) && !readOnly}
                                onEnsureAudioDraft={onEnsureAudioDraft}
                                onUploadingChange={onUploadingChange}
                                onUpdate={(section) => onSectionUpdate(selectedIndex, section)}
                                onDelete={() => onSectionDelete(selectedIndex)}
                                onMoveUp={() => onSectionMove(selectedIndex, -1)}
                                onMoveDown={() => onSectionMove(selectedIndex, 1)}
                                onTrackAction={onTrackAction}
                            />
                        )
                    )}
                </div>
            </div>

            {/* Mobile Section Switcher Bottom Sheet */}
            <dialog
                ref={mobileSheetRef}
                className="thcs-sd-dialog thcs-sd-dialog--sm"
                aria-label="Choose question section"
                onCancel={(e) => {
                    e.preventDefault();
                    setShowMobileSheet(false);
                }}
                onClick={(e) => {
                    if (e.target === mobileSheetRef.current) setShowMobileSheet(false);
                }}
            >
                <div className="thcs-sd-dialog__header">
                    <div>
                        <h3 className="thcs-sd-dialog__title">Sections ({sections.length})</h3>
                        <p className="thcs-sd-dialog__subtitle">
                            {totalQuestions} Q · {totalPoints} / 10 pts
                        </p>
                    </div>
                    <button
                        type="button"
                        className="thcs-icon-btn"
                        aria-label="Close section switcher"
                        onClick={() => setShowMobileSheet(false)}
                    >
                        ×
                    </button>
                </div>
                <div className="thcs-sd-dialog__body" style={{ padding: '0.65rem 0.75rem' }}>
                    {sections.map((sec, idx) => {
                        const prevPart = idx > 0 ? classifyThcsExamPart(sections[idx - 1]!) : null;
                        const curPart = classifyThcsExamPart(sec);
                        return renderSectionRow(sec, idx, showPartSubheaders && curPart !== prevPart);
                    })}
                </div>
            </dialog>
        </div>
    );
};

export default THCSQuestionsStep;
