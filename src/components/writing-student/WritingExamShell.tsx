/**
 * WritingExamShell
 * Shared official IELTS on Computer (Inspera) Writing exam chrome.
 * Used by WritingTestPage (live sessions) and WritingPracticeView (homework & solo practice).
 * NO MANTINE.
 */

import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { storage } from '../../core/platform/storage';
import { useScreenSize } from '../../core/platform/hooks/useScreenSize';
import './WritingExamShell.css';

export type WritingContrastMode = 'standard' | 'white-on-black' | 'yellow-on-black';
export type WritingTextSize = 'standard' | 'large' | 'xlarge';

export interface WritingPromptAnnotation {
    id: string;
    taskNumber: 1 | 2;
    startOffset: number;
    endOffset: number;
    quote: string;
    note?: string;
}

export interface WritingPartTabSummary {
    taskNumber: 1 | 2;
    wordCount: number;
}

interface WritingExamPrefs {
    contrast: WritingContrastMode;
    textSize: WritingTextSize;
}

const PREFS_STORAGE_KEY = 'luyentap:writing-exam-prefs';

export interface WritingExamShellProps {
    title: string;
    subtitle?: string;
    modeLabel: string;
    /** Optional compact right-side banner metadata (e.g. homework due date) kept visible on mobile */
    bannerMetaTone?: 'default' | 'important' | 'overdue';
    showBackButton?: boolean;
    onBack?: () => void;
    /** Countdown seconds remaining, or null if untimed / waiting */
    timeRemaining: number | null;
    isPaused?: boolean;
    sessionStatus?: string;
    autoSaveLabel?: string | null;
    autoSaveState?: 'idle' | 'saving' | 'saved' | 'error';
    activeTask: 1 | 2;
    recommendedMinutes: number;
    wordMinimum: number;
    parts: WritingPartTabSummary[];
    onSelectPart: (taskNumber: 1 | 2) => void;
    submitLabel: string;
    submitDisabled?: boolean;
    onSubmitClick: () => void;
    /** Status banners (paused, completed, retry-submit, etc.) */
    banners?: ReactNode;
    promptPane: ReactNode;
    editorPane: ReactNode;
    /** Optional annotations list for the header Notes drawer */
    notes?: WritingPromptAnnotation[];
    onUpdateNote?: (id: string, note: string) => void;
    onDeleteNote?: (id: string) => void;
    /** Modals rendered inside the shell so they inherit active Contrast CSS tokens */
    modals?: ReactNode;
}

function formatExactTime(seconds: number | null): string {
    if (seconds === null) return '--:--';
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
}

function formatMinutesRemaining(seconds: number): string {
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} remaining`;
}

function isPointerOutsideDialog(event: PointerEvent, dialog: HTMLDialogElement): boolean {
    const rect = dialog.getBoundingClientRect();
    return (
        event.clientX < rect.left
        || event.clientX > rect.right
        || event.clientY < rect.top
        || event.clientY > rect.bottom
    );
}

export default function WritingExamShell({
    title,
    subtitle,
    modeLabel,
    bannerMetaTone = 'default',
    showBackButton = false,
    onBack,
    timeRemaining,
    isPaused = false,
    sessionStatus = 'in-progress',
    autoSaveLabel,
    autoSaveState = 'idle',
    activeTask,
    recommendedMinutes,
    wordMinimum,
    parts,
    onSelectPart,
    submitLabel,
    submitDisabled = false,
    onSubmitClick,
    banners,
    promptPane,
    editorPane,
    notes = [],
    onUpdateNote,
    onDeleteNote,
    modals,
}: WritingExamShellProps) {
    const { isMobile } = useScreenSize();
    const [prefs, setPrefs] = useState<WritingExamPrefs>({
        contrast: 'standard',
        textSize: 'standard',
    });
    const { contrast, textSize } = prefs;
    const [optionsOpen, setOptionsOpen] = useState(false);
    const [helpOpen, setHelpOpen] = useState(false);
    const [notesDrawerOpen, setNotesDrawerOpen] = useState(false);
    const [showExactTimer, setShowExactTimer] = useState(false);
    const [timerHidden, setTimerHidden] = useState(false);
    const [milestoneNotice, setMilestoneNotice] = useState<{ level: 'warn' | 'danger'; text: string } | null>(null);

    const notified10mRef = useRef(false);
    const notified5mRef = useRef(false);
    const prevTimeRef = useRef<number | null>(null);
    const optionsRef = useRef<HTMLDivElement>(null);
    const optionsBtnRef = useRef<HTMLButtonElement>(null);
    const helpDialogRef = useRef<HTMLDialogElement>(null);
    const tabRefs = useRef<Partial<Record<1 | 2, HTMLButtonElement | null>>>({});
    const helpTitleId = useId();
    const optionsPanelId = useId();

    // Hydrate persisted Contrast & Text Size preferences via platform storage adapter
    useEffect(() => {
        let cancelled = false;
        void storage.get<WritingExamPrefs>(PREFS_STORAGE_KEY).then((saved) => {
            if (cancelled || !saved) return;
            setPrefs((prev) => ({
                contrast: (saved.contrast === 'standard' || saved.contrast === 'white-on-black' || saved.contrast === 'yellow-on-black')
                    ? saved.contrast
                    : prev.contrast,
                textSize: (saved.textSize === 'standard' || saved.textSize === 'large' || saved.textSize === 'xlarge')
                    ? saved.textSize
                    : prev.textSize,
            }));
        }).catch(() => {});
        return () => {
            cancelled = true;
        };
    }, []);

    const updatePrefs = (patch: Partial<WritingExamPrefs>) => {
        setPrefs((prev) => {
            const next = { ...prev, ...patch };
            void storage.set(PREFS_STORAGE_KEY, next).catch(() => {});
            return next;
        });
    };

    // Official Inspera final-5-minute escalation & 10m / 5m milestone notices
    useEffect(() => {
        if (timeRemaining === null || sessionStatus !== 'in-progress' || isPaused) {
            return;
        }
        const prev = prevTimeRef.current;
        prevTimeRef.current = timeRemaining;

        if (timeRemaining <= 300 && timerHidden) {
            setTimerHidden(false);
        }

        if (timeRemaining > 0 && timeRemaining <= 300 && !notified5mRef.current) {
            notified5mRef.current = true;
            notified10mRef.current = true;
            const minsLeft = Math.ceil(timeRemaining / 60);
            const text = prev !== null && prev > 300 && timeRemaining > 240
                ? '5 minutes remaining. The countdown now shows exact minutes and seconds.'
                : `Less than ${minsLeft} ${minsLeft === 1 ? 'minute' : 'minutes'} remaining. The countdown now shows exact minutes and seconds.`;
            setMilestoneNotice({ level: 'danger', text });
            return;
        }

        if (timeRemaining > 300 && timeRemaining <= 600 && !notified10mRef.current) {
            notified10mRef.current = true;
            const minsLeft = Math.ceil(timeRemaining / 60);
            const text = prev !== null && prev > 600 && timeRemaining > 540
                ? '10 minutes remaining. Review your progress on both parts.'
                : `${minsLeft} minutes remaining. Review your progress on both parts.`;
            setMilestoneNotice({ level: 'warn', text });
        }
    }, [isPaused, sessionStatus, timeRemaining, timerHidden]);

    // Close Options dropdown on outside click or Escape
    useEffect(() => {
        if (!optionsOpen) return undefined;
        const handleClickOutside = (event: MouseEvent) => {
            const target = event.target as Node | null;
            if (
                optionsRef.current
                && !optionsRef.current.contains(target)
                && optionsBtnRef.current
                && !optionsBtnRef.current.contains(target)
            ) {
                setOptionsOpen(false);
            }
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setOptionsOpen(false);
                optionsBtnRef.current?.focus();
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [optionsOpen]);

    // Native <dialog> sync for Help modal
    useEffect(() => {
        const dialog = helpDialogRef.current;
        if (!dialog) return;
        if (helpOpen && !dialog.open) {
            if (typeof dialog.showModal === 'function') {
                dialog.showModal();
            } else {
                dialog.setAttribute('open', '');
            }
        } else if (!helpOpen && dialog.open) {
            if (typeof dialog.close === 'function') {
                dialog.close();
            } else {
                dialog.removeAttribute('open');
            }
        }
    }, [helpOpen]);

    // Light-dismiss fallback when <dialog closedby="any"> is unsupported
    useEffect(() => {
        const dialog = helpDialogRef.current;
        if (
            !helpOpen
            || !dialog
            || (typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype)
        ) {
            return undefined;
        }
        let pressedOutside = false;
        const handlePointerDown = (event: PointerEvent) => {
            pressedOutside = isPointerOutsideDialog(event, dialog);
        };
        const handlePointerUp = (event: PointerEvent) => {
            if (pressedOutside && isPointerOutsideDialog(event, dialog)) {
                setHelpOpen(false);
            }
            pressedOutside = false;
        };
        dialog.addEventListener('pointerdown', handlePointerDown);
        dialog.addEventListener('pointerup', handlePointerUp);
        return () => {
            dialog.removeEventListener('pointerdown', handlePointerDown);
            dialog.removeEventListener('pointerup', handlePointerUp);
        };
    }, [helpOpen]);

    const isFinalFiveMinutes = timeRemaining !== null && timeRemaining <= 300;
    const isTenMinutesOrLess = timeRemaining !== null && timeRemaining <= 600;
    const forceExactDisplay = isFinalFiveMinutes || isPaused;
    const effectiveShowExact = forceExactDisplay || showExactTimer;
    const effectiveTimerHidden = timerHidden && !isFinalFiveMinutes && !isPaused;

    const timerModifier = isPaused
        ? 'wxs-timer-btn--paused'
        : isFinalFiveMinutes
            ? 'wxs-timer-btn--danger'
            : isTenMinutesOrLess
                ? 'wxs-timer-btn--warning'
                : '';

    const exactFormatted = formatExactTime(timeRemaining);
    const displayTimerText = timeRemaining === null
        ? '--:--'
        : effectiveShowExact
            ? exactFormatted
            : formatMinutesRemaining(timeRemaining);

    const activePartIndex = parts.findIndex((part) => part.taskNumber === activeTask);
    const hasPrevPart = activePartIndex > 0;
    const hasNextPart = activePartIndex >= 0 && activePartIndex < parts.length - 1;
    const activeNotes = notes.filter((item) => item.taskNumber === activeTask && item.note !== undefined);

    const bannerMetaClass = bannerMetaTone === 'overdue'
        ? 'wxs-part-banner-meta wxs-part-banner-meta--overdue'
        : bannerMetaTone === 'important'
            ? 'wxs-part-banner-meta wxs-part-banner-meta--important'
            : 'wxs-part-banner-meta';

    return (
        <div
            className="wxs-shell"
            data-contrast={contrast}
            data-text-size={textSize}
        >
            {/* 1. Official Exam Header Bar */}
            <header className="wxs-header">
                <div className="wxs-header-left">
                    {showBackButton && onBack && (
                        <button
                            type="button"
                            className="wxs-back-btn"
                            onClick={onBack}
                        >
                            ← Back
                        </button>
                    )}
                    <span className="wxs-wordmark" aria-label="IELTS">IELTS</span>
                    <span className="wxs-header-sep" aria-hidden="true" />
                    <div className="wxs-identity">
                        <h1 className="wxs-identity-title" title={title}>{title}</h1>
                        {subtitle && (
                            <p className="wxs-identity-sub" title={subtitle}>{subtitle}</p>
                        )}
                    </div>
                </div>

                <div className="wxs-header-center">
                    {isPaused && (
                        <span className="wxs-status-pill wxs-status-pill--paused">
                            Paused
                        </span>
                    )}
                    {sessionStatus === 'waiting' && (
                        <span className="wxs-status-pill wxs-status-pill--waiting">
                            Waiting to start
                        </span>
                    )}
                    {sessionStatus === 'in-progress' && timeRemaining !== null && (
                        <div className="wxs-timer-group">
                            {effectiveTimerHidden ? (
                                <button
                                    type="button"
                                    className="wxs-timer-btn"
                                    onClick={() => setTimerHidden(false)}
                                    aria-label={`Show timer (${exactFormatted} remaining)`}
                                    title="Show countdown timer"
                                >
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                                        <circle cx="12" cy="12" r="9" />
                                        <polyline points="12 7 12 12 15.5 14" />
                                    </svg>
                                    <span>Show timer</span>
                                </button>
                            ) : (
                                <>
                                    <button
                                        type="button"
                                        className={`wxs-timer-btn ${timerModifier}`.trim()}
                                        onClick={() => setShowExactTimer((prev) => !prev)}
                                        aria-label={effectiveShowExact ? `Time remaining ${exactFormatted}` : displayTimerText}
                                        title={forceExactDisplay ? 'Exact time remaining' : 'Click to toggle minutes remaining / MM:SS'}
                                    >
                                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                                            <circle cx="12" cy="12" r="9" />
                                            <polyline points="12 7 12 12 15.5 14" />
                                        </svg>
                                        <span>{displayTimerText}</span>
                                    </button>
                                    {!forceExactDisplay && (
                                        <button
                                            type="button"
                                            className="wxs-timer-hide-btn"
                                            onClick={() => setTimerHidden(true)}
                                            aria-label="Hide timer"
                                            title="Hide timer (reappears automatically under 5 minutes)"
                                        >
                                            Hide
                                        </button>
                                    )}
                                </>
                            )}
                        </div>
                    )}
                </div>

                <div className="wxs-header-right">
                    {autoSaveLabel && (
                        <span
                            className={`wxs-autosave wxs-autosave--${autoSaveState}`}
                            role="status"
                            aria-live="polite"
                        >
                            <span className="wxs-autosave-dot" aria-hidden="true" />
                            <span>{autoSaveLabel}</span>
                        </span>
                    )}
                    {onUpdateNote && (
                        <button
                            type="button"
                            className="wxs-icon-btn"
                            aria-pressed={notesDrawerOpen}
                            aria-label={`Prompt notes (${activeNotes.length})`}
                            onClick={() => setNotesDrawerOpen((prev) => !prev)}
                        >
                            <span>Notes</span>
                            {activeNotes.length > 0 && (
                                <span className="wxs-notes-badge">{activeNotes.length}</span>
                            )}
                        </button>
                    )}
                    <button
                        type="button"
                        className="wxs-icon-btn"
                        aria-label="Exam help and instructions"
                        title="Help"
                        onClick={() => setHelpOpen(true)}
                    >
                        <span>?</span>
                    </button>
                    <button
                        ref={optionsBtnRef}
                        type="button"
                        className="wxs-icon-btn"
                        aria-expanded={optionsOpen}
                        aria-controls={optionsPanelId}
                        aria-label="Display options"
                        onClick={() => setOptionsOpen((prev) => !prev)}
                    >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                            <line x1="3" y1="6" x2="21" y2="6" />
                            <line x1="3" y1="12" x2="21" y2="12" />
                            <line x1="3" y1="18" x2="21" y2="18" />
                        </svg>
                        <span>Options</span>
                    </button>
                </div>
            </header>

            {/* Inspera Display Options Menu */}
            {optionsOpen && (
                <div ref={optionsRef} id={optionsPanelId} className="wxs-options-panel" role="region" aria-label="Display options">
                    <div className="wxs-options-group">
                        <span className="wxs-options-label">Contrast</span>
                        <div className="wxs-options-stack">
                            <button
                                type="button"
                                className="wxs-opt-btn"
                                aria-pressed={contrast === 'standard'}
                                onClick={() => updatePrefs({ contrast: 'standard' })}
                            >
                                Standard (Black on White)
                            </button>
                            <button
                                type="button"
                                className="wxs-opt-btn"
                                aria-pressed={contrast === 'white-on-black'}
                                onClick={() => updatePrefs({ contrast: 'white-on-black' })}
                            >
                                High Contrast (White on Black)
                            </button>
                            <button
                                type="button"
                                className="wxs-opt-btn"
                                aria-pressed={contrast === 'yellow-on-black'}
                                onClick={() => updatePrefs({ contrast: 'yellow-on-black' })}
                            >
                                Yellow on Black
                            </button>
                        </div>
                    </div>

                    <div className="wxs-options-group">
                        <span className="wxs-options-label">Text Size</span>
                        <div className="wxs-options-row">
                            <button
                                type="button"
                                className="wxs-opt-btn"
                                aria-pressed={textSize === 'standard'}
                                onClick={() => updatePrefs({ textSize: 'standard' })}
                            >
                                Standard
                            </button>
                            <button
                                type="button"
                                className="wxs-opt-btn"
                                aria-pressed={textSize === 'large'}
                                onClick={() => updatePrefs({ textSize: 'large' })}
                            >
                                Large
                            </button>
                            <button
                                type="button"
                                className="wxs-opt-btn"
                                aria-pressed={textSize === 'xlarge'}
                                onClick={() => updatePrefs({ textSize: 'xlarge' })}
                            >
                                Extra Large
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 2. Official Part Instruction Banner */}
            <div className="wxs-part-banner">
                <div className="wxs-part-banner-main">
                    <span className="wxs-part-banner-title">Part {activeTask}</span>
                    <span className="wxs-part-banner-inst">
                        You should spend about {recommendedMinutes} minutes on this task. Write at least {wordMinimum} words.
                    </span>
                </div>
                <span className={bannerMetaClass}>{modeLabel}</span>
            </div>

            {/* Milestone 10m / 5m Notice */}
            {milestoneNotice && (
                <div
                    className={`wxs-milestone-banner ${milestoneNotice.level === 'danger' ? 'wxs-milestone-banner--danger' : ''}`.trim()}
                    role="status"
                    aria-live="polite"
                >
                    <span>{milestoneNotice.text}</span>
                    <button
                        type="button"
                        className="wxs-milestone-dismiss"
                        onClick={() => setMilestoneNotice(null)}
                    >
                        Dismiss
                    </button>
                </div>
            )}

            {/* Mode-specific lifecycle banners (paused, closed, retry) */}
            {banners}

            {/* 3. Resizable Split-Pane Workspace */}
            <main className="wxs-workspace">
                {isMobile ? (
                    <div className="wxs-mobile-workspace">
                        {promptPane}
                        {editorPane}
                    </div>
                ) : (
                    <PanelGroup
                        className="wxs-panel-group"
                        direction="horizontal"
                        id="writing-exam-split-panels"
                    >
                        <Panel defaultSize={46} minSize={28} maxSize={70} id="writing-exam-prompt-pane">
                            <div className="wxs-pane-left">{promptPane}</div>
                        </Panel>
                        <PanelResizeHandle
                            className="wxs-divider"
                            id="writing-exam-divider"
                            aria-label="Resize prompt and writing panes"
                            aria-orientation="vertical"
                            hitAreaMargins={{ coarse: 15, fine: 10 }}
                        >
                            <span className="wxs-divider-handle" aria-hidden="true">↔</span>
                        </PanelResizeHandle>
                        <Panel defaultSize={54} minSize={30} maxSize={72} id="writing-exam-editor-pane">
                            <div className="wxs-pane-right">{editorPane}</div>
                        </Panel>
                    </PanelGroup>
                )}

                {/* Notes Drawer */}
                {notesDrawerOpen && onUpdateNote && (
                    <aside className="wxs-notes-drawer" aria-label={`Part ${activeTask} notes`}>
                        <div className="wxs-notes-drawer-head">
                            <h2>Part {activeTask} Notes</h2>
                            <button
                                type="button"
                                className="wxs-dialog-close"
                                aria-label="Close notes panel"
                                onClick={() => setNotesDrawerOpen(false)}
                            >
                                ✕
                            </button>
                        </div>
                        <div className="wxs-notes-drawer-body">
                            {activeNotes.length === 0 ? (
                                <p className="wxs-notes-empty">
                                    No notes for Part {activeTask} yet. Select text in the prompt and choose <strong>Add Note</strong> to attach a reminder.
                                </p>
                            ) : (
                                activeNotes.map((item) => (
                                    <div key={item.id} className="wxs-note-item">
                                        <p className="wxs-note-item-quote">“{item.quote}”</p>
                                        <textarea
                                            className="wxs-note-item-input"
                                            value={item.note ?? ''}
                                            maxLength={240}
                                            aria-label={`Edit note for ${item.quote}`}
                                            onChange={(event) => onUpdateNote(item.id, event.target.value)}
                                        />
                                        {onDeleteNote && (
                                            <div className="wxs-note-item-actions">
                                                <button
                                                    type="button"
                                                    className="wxs-note-item-del"
                                                    onClick={() => onDeleteNote(item.id)}
                                                >
                                                    Delete note
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    </aside>
                )}
            </main>

            {/* 4. Official Bottom Navigation Bar */}
            <footer className="wxs-footer">
                <div
                    className="wxs-footer-parts"
                    role="tablist"
                    aria-label="Writing tasks"
                    onKeyDown={(event) => {
                        if (parts.length <= 1) return;
                        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                            event.preventDefault();
                            const delta = event.key === 'ArrowRight' ? 1 : -1;
                            const nextIndex = (activePartIndex + delta + parts.length) % parts.length;
                            const nextTask = parts[nextIndex]!.taskNumber;
                            onSelectPart(nextTask);
                            tabRefs.current[nextTask]?.focus();
                        }
                    }}
                >
                    {parts.map((part) => {
                        const isActive = part.taskNumber === activeTask;
                        return (
                            <button
                                key={part.taskNumber}
                                ref={(el) => {
                                    tabRefs.current[part.taskNumber] = el;
                                }}
                                type="button"
                                role="tab"
                                aria-selected={isActive}
                                className={`wxs-part-tab ${isActive ? 'wxs-part-tab--active' : ''}`.trim()}
                                onClick={() => onSelectPart(part.taskNumber)}
                            >
                                <span>Part {part.taskNumber}</span>
                                <span className="wxs-part-tab-words">
                                    ({part.wordCount} {part.wordCount === 1 ? 'word' : 'words'})
                                </span>
                            </button>
                        );
                    })}
                </div>

                <div className="wxs-footer-actions">
                    {parts.length > 1 && (
                        <>
                            <button
                                type="button"
                                className="wxs-nav-arrow"
                                aria-label="Previous part"
                                title="Previous part"
                                disabled={!hasPrevPart}
                                onClick={() => {
                                    if (hasPrevPart) {
                                        onSelectPart(parts[activePartIndex - 1]!.taskNumber);
                                    }
                                }}
                            >
                                ←
                            </button>
                            <button
                                type="button"
                                className="wxs-nav-arrow"
                                aria-label="Next part"
                                title="Next part"
                                disabled={!hasNextPart}
                                onClick={() => {
                                    if (hasNextPart) {
                                        onSelectPart(parts[activePartIndex + 1]!.taskNumber);
                                    }
                                }}
                            >
                                →
                            </button>
                        </>
                    )}
                    <button
                        type="button"
                        className="wxs-submit-btn"
                        onClick={onSubmitClick}
                        disabled={submitDisabled}
                    >
                        {submitLabel}
                    </button>
                </div>
            </footer>

            {/* Help & Exam Info Dialog */}
            {helpOpen && (
                <dialog
                    ref={helpDialogRef}
                    className="wxs-help-dialog"
                    aria-labelledby={helpTitleId}
                    {...({ closedby: 'any' } as Record<string, string>)}
                    onClose={() => setHelpOpen(false)}
                >
                    <div className="wxs-dialog-head">
                        <h1 id={helpTitleId}>Writing Test Instructions &amp; Help</h1>
                        <button
                            type="button"
                            className="wxs-dialog-close"
                            aria-label="Close help"
                            onClick={() => setHelpOpen(false)}
                        >
                            ✕
                        </button>
                    </div>
                    <div className="wxs-dialog-body">
                        <p><strong>Timer:</strong> Click the countdown in the top bar to switch between <em>minutes remaining</em> and exact <em>MM:SS</em>. You can also hide the clock; it automatically reappears and shows exact seconds in the final 5 minutes.</p>
                        <p><strong>Prompt Highlighting &amp; Notes:</strong> Select any text in the left prompt pane (or right-click a selection) to <strong>Highlight</strong> or <strong>Add Note</strong>. Click an existing highlight to edit its note or clear it individually.</p>
                        <p><strong>Workspace &amp; Display:</strong> Drag the center <strong>↔</strong> divider (or focus it and press Left/Right arrow keys) to resize panes. Open <strong>Options</strong> for Contrast modes and Text Size.</p>
                        <p><strong>Editing:</strong> Standard cut, copy, paste, and undo/redo work within your essay. External pasting may be restricted during assessed sessions.</p>
                    </div>
                    <div className="wxs-dialog-actions">
                        <button
                            type="button"
                            className="wxs-submit-btn"
                            autoFocus
                            onClick={() => setHelpOpen(false)}
                        >
                            Close
                        </button>
                    </div>
                </dialog>
            )}

            {/* Mode-owned dialogs (Submit confirmation, Resume modal, etc.) */}
            {modals}
        </div>
    );
}
