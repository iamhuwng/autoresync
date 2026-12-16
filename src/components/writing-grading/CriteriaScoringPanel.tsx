/**
 * CriteriaScoringPanel — Editing-mode IELTS Writing scoring panel.
 * Keeps 0.5-step scoring (0.0–9.0) with tactile steppers, per-criterion type-ahead
 * keyboard entry, unset-to-0.0 / sibling carry-forward support, live Task + Overall
 * Band summary strip, and a bounded adjacent-band `? Band Guide` popover.
 * NO MANTINE.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconHelpCircle, IconMinus, IconPlus, IconX } from '@tabler/icons-react';
import { calculateTaskBand } from '../../utils/ieltsWritingBandCalculator';
import { getAdjacentBandGuideEntries } from '../../utils/ieltsBandGuide';
import type { WritingTestFormat } from '../../types/ielts-writing.types';
import './CriteriaScoringPanel.css';

export interface CriteriaScores {
    ta: number | null;
    cc: number | null;
    lr: number | null;
    gra: number | null;
}

type CriterionKey = keyof CriteriaScores;

interface CriteriaScoringPanelProps {
    taskNumber: 1 | 2;
    scores: CriteriaScores;
    onChange: (scores: CriteriaScores) => void;
    isVoided?: boolean;
    liveTaskBand?: number | null;
    liveOverallBand?: number | null;
    testFormat?: WritingTestFormat;
    /** Controlled Band Guide popover state (Contract 2 ActiveGradingOverlay) */
    bandGuideOpen?: boolean;
    onToggleBandGuide?: (nextOpen: boolean, triggerEl: HTMLButtonElement | null) => void;
    /** Teacher-only examiner rubric notes displayed at the top of Band Guide when present */
    rubricNotes?: string;
}

const CRITERIA: ReadonlyArray<{
    key: CriterionKey;
    label1: string;
    label2: string;
    short1: string;
    short2: string;
}> = [
    { key: 'ta', label1: 'Task Achievement', label2: 'Task Response', short1: 'TA', short2: 'TR' },
    { key: 'cc', label1: 'Coherence & Cohesion', label2: 'Coherence & Cohesion', short1: 'CC', short2: 'CC' },
    { key: 'lr', label1: 'Lexical Resource', label2: 'Lexical Resource', short1: 'LR', short2: 'LR' },
    { key: 'gra', label1: 'Grammatical Range & Accuracy', label2: 'Grammatical Range & Accuracy', short1: 'GRA', short2: 'GRA' },
];

const WHOLE_BAND_TICKS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const TYPE_AHEAD_WINDOW_MS = 600;

interface TypeAheadBuffer {
    criterionKey: CriterionKey | null;
    firstDigit: number | null;
    sawDecimal: boolean;
    timer: ReturnType<typeof setTimeout> | null;
}

function formatScore(value: number | null | undefined) {
    return typeof value === 'number' ? value.toFixed(1) : '--';
}

function clampBand(value: number): number {
    const snapped = Math.round(value * 2) / 2;
    return Math.min(9, Math.max(0, snapped));
}

export default function CriteriaScoringPanel({
    taskNumber,
    scores,
    onChange,
    isVoided = false,
    liveTaskBand,
    liveOverallBand,
    testFormat,
    bandGuideOpen,
    onToggleBandGuide,
    rubricNotes,
}: CriteriaScoringPanelProps) {
    const [uncontrolledBandGuideOpen, setUncontrolledBandGuideOpen] = useState(false);
    const isBandGuideOpen = bandGuideOpen !== undefined ? bandGuideOpen : uncontrolledBandGuideOpen;

    const bandGuideTriggerRef = useRef<HTMLButtonElement | null>(null);
    const bandGuidePopoverRef = useRef<HTMLDivElement | null>(null);
    const [bandGuidePos, setBandGuidePos] = useState<{ top: number; left: number }>({ top: 12, left: 12 });

    const lastEditedCriterionRef = useRef<CriterionKey | null>(null);
    const typeAheadRef = useRef<TypeAheadBuffer>({
        criterionKey: null,
        firstDigit: null,
        sawDecimal: false,
        timer: null,
    });

    const clearTypeAhead = useCallback(() => {
        if (typeAheadRef.current.timer !== null) {
            clearTimeout(typeAheadRef.current.timer);
            typeAheadRef.current.timer = null;
        }
        typeAheadRef.current.criterionKey = null;
        typeAheadRef.current.firstDigit = null;
        typeAheadRef.current.sawDecimal = false;
    }, []);

    useEffect(() => {
        clearTypeAhead();
        lastEditedCriterionRef.current = null;
    }, [clearTypeAhead, taskNumber]);

    useEffect(() => () => clearTypeAhead(), [clearTypeAhead]);

    const setBandGuideVisibility = useCallback((nextOpen: boolean) => {
        if (onToggleBandGuide) {
            onToggleBandGuide(nextOpen, bandGuideTriggerRef.current);
        } else {
            setUncontrolledBandGuideOpen(nextOpen);
        }
    }, [onToggleBandGuide]);

    const computedTaskBand = liveTaskBand !== undefined
        ? liveTaskBand
        : (
            !isVoided
            && scores.ta !== null
            && scores.cc !== null
            && scores.lr !== null
            && scores.gra !== null
                ? calculateTaskBand({
                    ...(taskNumber === 1 ? { TA: scores.ta } : { TR: scores.ta }),
                    CC: scores.cc,
                    LR: scores.lr,
                    GRA: scores.gra,
                })
                : null
        );

    const resolveCarryForwardScore = useCallback((targetKey: CriterionKey): number => {
        const lastKey = lastEditedCriterionRef.current;
        if (lastKey && lastKey !== targetKey && scores[lastKey] !== null) {
            return scores[lastKey]!;
        }
        const siblingKeys = CRITERIA.map((entry) => entry.key).filter((key) => key !== targetKey);
        for (let idx = siblingKeys.length - 1; idx >= 0; idx -= 1) {
            const siblingVal = scores[siblingKeys[idx]];
            if (siblingVal !== null) {
                return siblingVal;
            }
        }
        return 5.5;
    }, [scores]);

    const commitCriterionScore = useCallback((key: CriterionKey, nextValue: number) => {
        if (isVoided) return;
        const clamped = clampBand(nextValue);
        lastEditedCriterionRef.current = key;
        onChange({ ...scores, [key]: clamped });
    }, [isVoided, onChange, scores]);

    const handleScore = (key: CriterionKey, value: string) => {
        if (isVoided) return;
        const parsed = Number.parseFloat(value);
        if (Number.isNaN(parsed)) return;
        commitCriterionScore(key, parsed);
    };

    const handleStep = (key: CriterionKey, delta: -0.5 | 0.5) => {
        if (isVoided) return;
        clearTypeAhead();
        const current = scores[key];
        const next = current === null
            ? (delta < 0 ? 0 : resolveCarryForwardScore(key))
            : clampBand(current + delta);
        commitCriterionScore(key, next);
    };

    const handleSliderKeyDown = (key: CriterionKey, event: React.KeyboardEvent<HTMLInputElement>) => {
        if (isVoided) return;
        if (event.ctrlKey || event.metaKey || event.altKey) {
            return;
        }

        if (
            event.key === 'ArrowLeft'
            || event.key === 'ArrowRight'
            || event.key === 'ArrowUp'
            || event.key === 'ArrowDown'
            || event.key === 'Home'
            || event.key === 'End'
            || event.key === 'Tab'
        ) {
            clearTypeAhead();
            return;
        }

        const buffer = typeAheadRef.current;
        if (buffer.criterionKey !== null && buffer.criterionKey !== key) {
            clearTypeAhead();
        }

        if (event.key === '.') {
            if (buffer.criterionKey === key && buffer.firstDigit !== null && buffer.firstDigit < 9) {
                event.preventDefault();
                buffer.sawDecimal = true;
                if (buffer.timer !== null) {
                    clearTimeout(buffer.timer);
                }
                buffer.timer = setTimeout(clearTypeAhead, TYPE_AHEAD_WINDOW_MS);
            } else {
                clearTypeAhead();
            }
            return;
        }

        if (/^[0-9]$/.test(event.key)) {
            event.preventDefault();
            const digit = Number(event.key);

            if (buffer.criterionKey === key && buffer.firstDigit !== null) {
                if (digit === 0 || digit === 5) {
                    const combined = buffer.firstDigit + (digit === 5 ? 0.5 : 0);
                    clearTypeAhead();
                    commitCriterionScore(key, combined);
                    return;
                }
                clearTypeAhead();
            }

            commitCriterionScore(key, digit);
            if (digit === 9) {
                clearTypeAhead();
            } else {
                buffer.criterionKey = key;
                buffer.firstDigit = digit;
                buffer.sawDecimal = false;
                buffer.timer = setTimeout(clearTypeAhead, TYPE_AHEAD_WINDOW_MS);
            }
            return;
        }

        clearTypeAhead();
    };

    const updateBandGuidePosition = useCallback(() => {
        const trigger = bandGuideTriggerRef.current;
        const popover = bandGuidePopoverRef.current;
        if (!trigger || !popover || typeof document === 'undefined') return;

        const margin = 8;
        const gap = 6;
        const vw = document.documentElement.clientWidth || 1280;
        const vh = document.documentElement.clientHeight || 800;
        const triggerRect = trigger.getBoundingClientRect();
        const popoverRect = popover.getBoundingClientRect();
        const width = popoverRect.width || 320;
        const height = Math.min(popoverRect.height || 220, Math.max(120, vh - margin * 2));

        const spaceBelow = vh - triggerRect.bottom - margin - gap;
        const spaceAbove = triggerRect.top - margin - gap;

        let top: number;
        if (spaceBelow >= height || spaceBelow >= spaceAbove) {
            top = Math.min(triggerRect.bottom + gap, Math.max(margin, vh - height - margin));
        } else {
            top = Math.max(margin, triggerRect.top - height - gap);
        }

        const rawLeft = triggerRect.right - width;
        const left = Math.max(margin, Math.min(rawLeft, Math.max(margin, vw - width - margin)));

        setBandGuidePos({
            top: Math.round(top),
            left: Math.round(left),
        });
    }, []);

    useLayoutEffect(() => {
        if (!isBandGuideOpen) return;
        updateBandGuidePosition();
        const raf = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame(updateBandGuidePosition)
            : null;
        return () => {
            if (raf !== null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(raf);
            }
        };
    }, [isBandGuideOpen, updateBandGuidePosition]);

    useEffect(() => {
        if (!isBandGuideOpen) return;

        const handleMouseDown = (event: MouseEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (bandGuidePopoverRef.current?.contains(target)) return;
            if (bandGuideTriggerRef.current?.contains(target)) return;
            setBandGuideVisibility(false);
        };

        const handleScroll = (event: Event) => {
            const target = event.target as Node | null;
            if (target && bandGuidePopoverRef.current?.contains(target)) {
                return;
            }
            updateBandGuidePosition();
        };

        document.addEventListener('mousedown', handleMouseDown);
        document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
        window.addEventListener('resize', updateBandGuidePosition, { passive: true });
        return () => {
            document.removeEventListener('mousedown', handleMouseDown);
            document.removeEventListener('scroll', handleScroll, true);
            window.removeEventListener('resize', updateBandGuidePosition);
        };
    }, [isBandGuideOpen, setBandGuideVisibility, updateBandGuidePosition]);

    const bandGuideEntries = useMemo(
        () => getAdjacentBandGuideEntries(computedTaskBand, taskNumber),
        [computedTaskBand, taskNumber],
    );

    const isFullTest = testFormat === 'full-test';
    const trimmedRubricNotes = rubricNotes?.trim() || '';
    const portalRoot = typeof document !== 'undefined' ? document.body : null;

    const bandGuidePopoverNode = isBandGuideOpen ? (
        <div
            ref={bandGuidePopoverRef}
            className="criteria-band-guide-popover"
            role="dialog"
            aria-label={`Band Guide for Task ${taskNumber}`}
            onKeyDown={(event) => {
                // Only handle Escape locally when uncontrolled; parent Contract 2 owns Escape when controlled
                if (bandGuideOpen === undefined && event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    setUncontrolledBandGuideOpen(false);
                    bandGuideTriggerRef.current?.focus({ preventScroll: true });
                }
            }}
            style={{
                position: 'fixed',
                top: bandGuidePos.top,
                left: bandGuidePos.left,
                maxHeight: 'calc(100dvh - 16px)',
                overflow: 'auto',
            }}
        >
            <div className="criteria-band-guide-header">
                <span className="criteria-band-guide-title">
                    Band Guide · Task {taskNumber}
                </span>
                <button
                    type="button"
                    className="criteria-band-guide-close"
                    onClick={() => {
                        setBandGuideVisibility(false);
                        bandGuideTriggerRef.current?.focus({ preventScroll: true });
                    }}
                    aria-label="Close Band Guide"
                >
                    <IconX size={14} stroke={2} aria-hidden="true" />
                </button>
            </div>

            {trimmedRubricNotes && (
                <div className="criteria-band-guide-rubric">
                    <div className="criteria-band-guide-section-label">Examiner Rubric Notes</div>
                    <p className="criteria-band-guide-rubric-copy">{trimmedRubricNotes}</p>
                </div>
            )}

            <div className="criteria-band-guide-list">
                {bandGuideEntries.map((entry) => (
                    <div key={entry.band} className="criteria-band-guide-row">
                        <strong className="criteria-band-guide-band">Band {entry.band}</strong>
                        <span className="criteria-band-guide-desc">{entry.summary}</span>
                    </div>
                ))}
            </div>
        </div>
    ) : null;

    return (
        <section className={`criteria-scoring-panel ${isVoided ? 'criteria-scoring-panel--voided' : ''}`}>
            <div className="criteria-scoring-panel__live-strip" aria-live="polite">
                <div className="criteria-live-metrics">
                    <div className="criteria-live-metric">
                        <span className="criteria-live-label">Task {taskNumber} Band</span>
                        <strong className={`criteria-live-value ${computedTaskBand === null ? 'is-unset' : ''}`}>
                            {isVoided ? 'Voided' : formatScore(computedTaskBand)}
                        </strong>
                    </div>
                    {liveOverallBand !== undefined && (
                        <>
                            <span className="criteria-live-divider" aria-hidden="true" />
                            <div className="criteria-live-metric">
                                <span className="criteria-live-label">
                                    Overall Writing
                                    {isFullTest && <em className="criteria-live-weight"> (⅓ T1 + ⅔ T2)</em>}
                                </span>
                                <strong className={`criteria-live-value is-overall ${liveOverallBand === null ? 'is-unset' : ''}`}>
                                    {formatScore(liveOverallBand)}
                                </strong>
                            </div>
                        </>
                    )}
                </div>

                <button
                    ref={bandGuideTriggerRef}
                    type="button"
                    className={`criteria-band-guide-btn ${isBandGuideOpen ? 'is-active' : ''}`}
                    onClick={() => setBandGuideVisibility(!isBandGuideOpen)}
                    aria-expanded={isBandGuideOpen}
                    aria-haspopup="dialog"
                    aria-label="Band Guide"
                    title="View adjacent band descriptors"
                >
                    <IconHelpCircle size={14} stroke={1.9} aria-hidden="true" />
                    <span>Band Guide</span>
                </button>
            </div>

            <div className="criteria-scoring-panel__grid">
                {CRITERIA.map((criterion) => {
                    const label = taskNumber === 1 ? criterion.label1 : criterion.label2;
                    const shortLabel = taskNumber === 1 ? criterion.short1 : criterion.short2;
                    const currentVal = scores[criterion.key];
                    const pct = currentVal === null ? 0 : (currentVal / 9) * 100;
                    const carryForwardPreview = currentVal === null
                        ? resolveCarryForwardScore(criterion.key)
                        : null;

                    return (
                        <div key={criterion.key} className="criteria-scoring-panel__card">
                            <div className="criteria-scoring-panel__header">
                                <label className="criteria-scoring-panel__label" htmlFor={`criterion-${criterion.key}`}>
                                    {label} ({shortLabel})
                                </label>
                                <div className="criteria-scoring-panel__stepper">
                                    <button
                                        type="button"
                                        className="criteria-step-btn"
                                        onClick={() => handleStep(criterion.key, -0.5)}
                                        disabled={isVoided || (currentVal !== null && currentVal <= 0)}
                                        aria-label={`Decrease ${shortLabel} by 0.5`}
                                        title={currentVal === null ? 'Set to 0.0' : 'Decrease by 0.5'}
                                    >
                                        <IconMinus size={12} stroke={2.2} aria-hidden="true" />
                                    </button>
                                    <span className={`criteria-scoring-panel__value ${currentVal === null ? 'is-unset' : ''}`}>
                                        {formatScore(currentVal)}
                                    </span>
                                    <button
                                        type="button"
                                        className="criteria-step-btn"
                                        onClick={() => handleStep(criterion.key, 0.5)}
                                        disabled={isVoided || (currentVal !== null && currentVal >= 9)}
                                        aria-label={`Increase ${shortLabel} by 0.5`}
                                        title={
                                            carryForwardPreview !== null
                                                ? `Start at ${carryForwardPreview.toFixed(1)}`
                                                : 'Increase by 0.5'
                                        }
                                    >
                                        <IconPlus size={12} stroke={2.2} aria-hidden="true" />
                                    </button>
                                </div>
                            </div>

                            <input
                                id={`criterion-${criterion.key}`}
                                className={`criteria-scoring-panel__slider ${currentVal === null ? 'is-unset' : ''}`}
                                type="range"
                                min="0"
                                max="9"
                                step="0.5"
                                value={currentVal ?? 0}
                                onChange={(event) => handleScore(criterion.key, event.target.value)}
                                onKeyDown={(event) => handleSliderKeyDown(criterion.key, event)}
                                onBlur={clearTypeAhead}
                                onClick={(event) => {
                                    // Allows explicitly committing 0.0 when clicking the left edge on an unset slider
                                    if (currentVal === null && event.currentTarget.value === '0') {
                                        handleScore(criterion.key, '0');
                                    }
                                }}
                                style={{ ['--slider-pct' as string]: `${pct}%` }}
                                aria-label={`${label} (${shortLabel})`}
                                aria-valuetext={currentVal === null ? 'Unset' : currentVal.toFixed(1)}
                            />

                            <div className="criteria-scoring-panel__ticks" aria-hidden="true">
                                {WHOLE_BAND_TICKS.map((band) => (
                                    <span
                                        key={band}
                                        className={`criteria-scoring-panel__tick ${band >= 4 && band <= 8 ? 'is-core-band' : ''}`}
                                    />
                                ))}
                            </div>

                            <div className="criteria-scoring-panel__range-labels" aria-hidden="true">
                                <span>0.0</span>
                                <span className="criteria-scoring-panel__core-range">4–8</span>
                                <span>9.0</span>
                            </div>
                        </div>
                    );
                })}
            </div>

            {bandGuidePopoverNode && (portalRoot ? createPortal(bandGuidePopoverNode, portalRoot) : bandGuidePopoverNode)}
        </section>
    );
}
