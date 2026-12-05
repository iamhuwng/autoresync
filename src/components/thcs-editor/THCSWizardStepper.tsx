/**
 * THCSWizardStepper — Editorial underline step rail for THCS Studio.
 * Honest completion checks, Answer Key missing-count badge, `/` Jump-to-Q# box,
 * `?` keyboard shortcuts dialog, and inline save status.
 */
import React, { useEffect, useRef, useState } from 'react';
import './THCSStudio.css';

export interface WizardStep {
    label: string;
    icon?: string;
}

export interface THCSWizardStepperProps {
    steps: WizardStep[];
    currentStep: number;
    /** Allow clicking any step (edit mode) instead of completed steps only */
    freeNavigation?: boolean;
    onStepClick?: (step: number) => void;
    /** Per-step honest completion flags (true shows checkmark instead of merely visited) */
    stepCompletion?: boolean[];
    /** Missing answer-key count shown as an amber pill on the Answer Key step */
    missingKeysCount?: number;
    /** Total questions available for Jump-to-Q# */
    totalQuestions?: number;
    /** Jump directly to a 1-based global question number across sections */
    onJumpToQuestionNumber?: (questionNumber: number) => void;
    /** Save status indicator text */
    saveStatusText?: string;
    /** Save status tone */
    saveStatusTone?: 'ok' | 'warn' | 'danger' | 'muted';
    /** Legacy color prop retained for callers that pass it */
    saveStatusColor?: string;
    presentation?: 'page' | 'embedded';
}

const resolveTone = (
    tone: THCSWizardStepperProps['saveStatusTone'],
    text?: string,
): 'ok' | 'warn' | 'danger' | 'muted' => {
    if (tone) return tone;
    if (!text) return 'muted';
    if (/fail|error/i.test(text)) return 'danger';
    if (/unsaved|saving/i.test(text)) return 'warn';
    if (/saved/i.test(text)) return 'ok';
    return 'muted';
};

const SHORTCUT_ITEMS: readonly { keys: string; desc: string }[] = [
    { keys: 'Alt + ← / →', desc: 'Previous / next question (crosses section boundaries)' },
    { keys: 'A / B / C / D', desc: 'Set MCQ correct key when not typing in an input' },
    { keys: '/', desc: 'Focus Jump to Q# box' },
    { keys: 'Shift + Click', desc: 'Select multiple question pills for Move / Duplicate / Delete' },
    { keys: '?', desc: 'Open or close keyboard shortcuts' },
    { keys: 'Esc', desc: 'Close Preview or active dialog' },
];

const THCSWizardStepper: React.FC<THCSWizardStepperProps> = ({
    steps,
    currentStep,
    freeNavigation = false,
    onStepClick,
    stepCompletion,
    missingKeysCount = 0,
    totalQuestions = 0,
    onJumpToQuestionNumber,
    saveStatusText,
    saveStatusTone,
    presentation = 'page',
}) => {
    const tone = resolveTone(saveStatusTone, saveStatusText);
    const [jumpValue, setJumpValue] = useState('');
    const [showJumpInput, setShowJumpInput] = useState(false);
    const [showShortcuts, setShowShortcuts] = useState(false);
    const jumpInputRef = useRef<HTMLInputElement>(null);
    const shortcutsDialogRef = useRef<HTMLDialogElement>(null);

    // Global `/` (jump to Q#) and `?` (shortcuts) listeners when not focused inside an editable field or top-layer overlay
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (document.querySelector('[data-thcs-preview="true"]')) return;
            const otherDialogOpen = document.querySelector('dialog[open]:not(.thcs-sd-dialog--xl)');
            if (otherDialogOpen && otherDialogOpen !== shortcutsDialogRef.current) return;

            const target = event.target as HTMLElement | null;
            const isEditable =
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.isContentEditable);
            if (isEditable || event.ctrlKey || event.metaKey || event.altKey) return;

            if (event.key === '/' && onJumpToQuestionNumber && totalQuestions > 0) {
                if (showShortcuts) return;
                event.preventDefault();
                setShowJumpInput(true);
                requestAnimationFrame(() => {
                    jumpInputRef.current?.focus();
                    jumpInputRef.current?.select();
                });
            } else if (event.key === '?') {
                event.preventDefault();
                setShowShortcuts((prev) => !prev);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onJumpToQuestionNumber, totalQuestions, showShortcuts]);

    useEffect(() => {
        const dialog = shortcutsDialogRef.current;
        if (!dialog) return;
        if (showShortcuts && !dialog.open) {
            if (typeof dialog.showModal === 'function') dialog.showModal();
            else dialog.setAttribute('open', '');
        } else if (!showShortcuts && dialog.open) {
            if (typeof dialog.close === 'function') dialog.close();
            else dialog.removeAttribute('open');
        }
    }, [showShortcuts]);

    const handleJumpSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const num = parseInt(jumpValue.replace(/\D/g, ''), 10);
        if (!Number.isFinite(num) || num < 1 || num > totalQuestions) return;
        onJumpToQuestionNumber?.(num);
        setJumpValue('');
        setShowJumpInput(false);
        jumpInputRef.current?.blur();
    };

    return (
        <nav
            className={`thcs-step-rail${presentation === 'embedded' ? ' thcs-step-rail--embedded' : ''}`}
            aria-label="THCS Studio steps"
        >
            <div className="thcs-step-tabs" role="tablist">
                {steps.map((step, index) => {
                    const isActive = index === currentStep;
                    const isCompleted = stepCompletion
                        ? Boolean(stepCompletion[index]) && !isActive
                        : index < currentStep;
                    const isClickable = Boolean(onStepClick) && (freeNavigation || index < currentStep || isCompleted);
                    const showMissingBadge = index === 2 && missingKeysCount > 0;

                    return (
                        <button
                            key={step.label}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            aria-current={isActive ? 'step' : undefined}
                            disabled={!isClickable && !isActive}
                            className={`thcs-step-tab${isActive ? ' is-active' : ''}${isCompleted ? ' is-done' : ''}`}
                            onClick={() => {
                                if (isClickable && !isActive) {
                                    onStepClick?.(index);
                                }
                            }}
                        >
                            <span className="thcs-step-num" aria-hidden="true">
                                {isCompleted ? (
                                    <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
                                        <path
                                            d="M3.5 8.5 6.5 11.5 12.5 4.5"
                                            stroke="currentColor"
                                            strokeWidth="2.2"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                        />
                                    </svg>
                                ) : (
                                    index + 1
                                )}
                            </span>
                            <span>{step.label}</span>
                            {showMissingBadge && (
                                <span
                                    className="thcs-step-badge"
                                    title={`${missingKeysCount} missing answer key${missingKeysCount === 1 ? '' : 's'}`}
                                >
                                    {missingKeysCount}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>

            <div className="thcs-step-utils">
                {onJumpToQuestionNumber && totalQuestions > 0 && (
                    showJumpInput ? (
                        <form onSubmit={handleJumpSubmit} style={{ display: 'inline-flex', alignItems: 'center' }}>
                            <input
                                ref={jumpInputRef}
                                type="text"
                                inputMode="numeric"
                                className="thcs-jump-input"
                                aria-label="Jump to question number"
                                placeholder={`Q# (1–${totalQuestions})`}
                                value={jumpValue}
                                onChange={(e) => setJumpValue(e.target.value)}
                                onBlur={() => {
                                    if (!jumpValue.trim()) setShowJumpInput(false);
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                        setJumpValue('');
                                        setShowJumpInput(false);
                                    }
                                }}
                            />
                        </form>
                    ) : (
                        <button
                            type="button"
                            className="thcs-muted-link"
                            style={{ fontSize: '0.74rem' }}
                            title="Jump to question number (press /)"
                            aria-label="Jump to question number"
                            onClick={() => {
                                setShowJumpInput(true);
                                requestAnimationFrame(() => jumpInputRef.current?.focus());
                            }}
                        >
                            Go to Q#
                        </button>
                    )
                )}

                {saveStatusText && (
                    <div className="thcs-save-status" role="status" aria-live="polite">
                        <span className={`thcs-dot thcs-dot--${tone}`} aria-hidden="true" />
                        <span>{saveStatusText}</span>
                    </div>
                )}

                <button
                    type="button"
                    className="thcs-icon-btn"
                    aria-label="Keyboard shortcuts"
                    title="Keyboard shortcuts (?)"
                    onClick={() => setShowShortcuts(true)}
                >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="10" />
                        <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                        <line x1="12" y1="17" x2="12.01" y2="17" />
                    </svg>
                </button>
            </div>

            <dialog
                ref={shortcutsDialogRef}
                className="thcs-sd-dialog thcs-sd-dialog--sm"
                aria-labelledby="thcs-shortcuts-title"
                onCancel={(e) => {
                    e.preventDefault();
                    setShowShortcuts(false);
                }}
                onClick={(e) => {
                    if (e.target === shortcutsDialogRef.current) setShowShortcuts(false);
                }}
            >
                <div className="thcs-sd-dialog__header">
                    <h2 id="thcs-shortcuts-title" className="thcs-sd-dialog__title">
                        Keyboard Shortcuts
                    </h2>
                    <button
                        type="button"
                        className="thcs-icon-btn"
                        aria-label="Close shortcuts"
                        onClick={() => setShowShortcuts(false)}
                    >
                        ×
                    </button>
                </div>
                <div className="thcs-sd-dialog__body">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                        {SHORTCUT_ITEMS.map((item) => (
                            <div
                                key={item.keys}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: '0.75rem',
                                    fontSize: '0.8125rem',
                                }}
                            >
                                <span style={{ color: 'var(--thcs-ink-sec)' }}>{item.desc}</span>
                                <kbd
                                    style={{
                                        flexShrink: 0,
                                        padding: '0.15rem 0.45rem',
                                        borderRadius: '4px',
                                        borderWidth: '1px',
                                        borderStyle: 'solid',
                                        borderColor: 'var(--thcs-hairline)',
                                        background: 'var(--thcs-iris)',
                                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                                        fontSize: '0.74rem',
                                        color: 'var(--thcs-ink)',
                                    }}
                                >
                                    {item.keys}
                                </kbd>
                            </div>
                        ))}
                    </div>
                </div>
            </dialog>
        </nav>
    );
};

export const WIZARD_STEPS: WizardStep[] = [
    { label: 'Test Setup' },
    { label: 'Build Test' },
    { label: 'Answer Key' },
    { label: 'Review & Publish' },
];

export default THCSWizardStepper;
