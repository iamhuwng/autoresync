/**
 * WritingPromptPanel
 * Official IELTS on Computer (Inspera) left prompt pane:
 * - Crisp prompt text with offset-based Highlight & Inline Note annotations (per-highlight Clear + Clear All)
 * - Click-to-zoom image lightbox (<dialog>) for Task 1 charts/graphs/diagrams
 * - Mobile: collapsible floating button + native modal sheet (<dialog>)
 * NO MANTINE. ZERO dangerouslySetInnerHTML.
 */

import { Fragment, type MouseEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { WritingTask } from '../../types/ielts-writing.types';
import type { WritingPromptAnnotation } from './WritingExamShell';
import './WritingTestPage.css';

interface WritingPromptPanelProps {
    task?: WritingTask;
    taskNumber: 1 | 2;
    /** Hide inline task header when WritingExamShell already renders the full-width Part banner */
    showInlineTaskHeader?: boolean;
    /** Controlled annotations array (optional; falls back to internal state when omitted) */
    annotations?: WritingPromptAnnotation[];
    onAnnotationsChange?: (next: WritingPromptAnnotation[]) => void;
}

interface SelectionPopoverState {
    kind: 'selection';
    top: number;
    left: number;
    startOffset: number;
    endOffset: number;
    quote: string;
}

interface HighlightPopoverState {
    kind: 'highlight';
    top: number;
    left: number;
    annotationId: string;
}

interface NoteEditorState {
    top: number;
    left: number;
    annotationId: string | null;
    startOffset: number;
    endOffset: number;
    quote: string;
    draft: string;
}

type ActivePopoverState = SelectionPopoverState | HighlightPopoverState | null;

function isPointerOutsideDialog(event: PointerEvent, dialog: HTMLDialogElement): boolean {
    const rect = dialog.getBoundingClientRect();
    return (
        event.clientX < rect.left
        || event.clientX > rect.right
        || event.clientY < rect.top
        || event.clientY > rect.bottom
    );
}

function syncNativeDialog(dialog: HTMLDialogElement | null, isOpen: boolean) {
    if (!dialog) return;
    if (isOpen && !dialog.open) {
        if (typeof dialog.showModal === 'function') {
            dialog.showModal();
        } else {
            dialog.setAttribute('open', '');
        }
    } else if (!isOpen && dialog.open) {
        if (typeof dialog.close === 'function') {
            dialog.close();
        } else {
            dialog.removeAttribute('open');
        }
    }
}

function getTextOffsetWithinContainer(container: HTMLElement, node: Node, offset: number): number | null {
    if (!container.contains(node)) return null;
    const range = document.createRange();
    range.selectNodeContents(container);
    range.setEnd(node, offset);
    return range.toString().length;
}

function normalizeNonOverlappingAnnotations(
    existing: WritingPromptAnnotation[],
    incoming: WritingPromptAnnotation,
    fullText: string,
): WritingPromptAnnotation[] {
    const otherTasks = existing.filter((item) => item.taskNumber !== incoming.taskNumber);
    const sameTask = existing
        .filter((item) => item.taskNumber === incoming.taskNumber)
        .sort((a, b) => a.startOffset - b.startOffset);

    // Existing annotations with notes are immutable anchors — never delete or overwrite them.
    const protectedNoted = sameTask.filter((item) => item.note !== undefined);
    const unnoted = sameTask.filter((item) => item.note === undefined);

    // Carve incoming span into non-overlapping free segments around protected noted annotations.
    let freeSegments: Array<{ start: number; end: number }> = [
        { start: incoming.startOffset, end: incoming.endOffset },
    ];
    for (const noted of protectedNoted) {
        const nextSegments: Array<{ start: number; end: number }> = [];
        for (const seg of freeSegments) {
            if (seg.end <= noted.startOffset || seg.start >= noted.endOffset) {
                nextSegments.push(seg);
            } else {
                if (seg.start < noted.startOffset) {
                    nextSegments.push({ start: seg.start, end: noted.startOffset });
                }
                if (seg.end > noted.endOffset) {
                    nextSegments.push({ start: noted.endOffset, end: seg.end });
                }
            }
        }
        freeSegments = nextSegments;
    }

    if (freeSegments.length === 0) {
        return existing;
    }

    // Trim existing unnoted highlights around the new segments so nothing overlaps.
    let keptUnnoted = unnoted;
    for (const seg of freeSegments) {
        const trimmed: WritingPromptAnnotation[] = [];
        for (const item of keptUnnoted) {
            if (item.endOffset <= seg.start || item.startOffset >= seg.end) {
                trimmed.push(item);
            } else {
                if (item.startOffset < seg.start) {
                    trimmed.push({
                        ...item,
                        id: `${item.id}-l`,
                        endOffset: seg.start,
                        quote: fullText.slice(item.startOffset, seg.start).trim().slice(0, 80),
                    });
                }
                if (item.endOffset > seg.end) {
                    trimmed.push({
                        ...item,
                        id: `${item.id}-r`,
                        startOffset: seg.end,
                        quote: fullText.slice(seg.end, item.endOffset).trim().slice(0, 80),
                    });
                }
            }
        }
        keptUnnoted = trimmed;
    }

    // Attach incoming note (if any) to the largest carved free segment so the note is preserved cleanly.
    let primaryIndex = 0;
    if (incoming.note !== undefined && freeSegments.length > 1) {
        let bestLen = -1;
        freeSegments.forEach((seg, idx) => {
            const len = seg.end - seg.start;
            if (len > bestLen) {
                bestLen = len;
                primaryIndex = idx;
            }
        });
    }

    const added: WritingPromptAnnotation[] = freeSegments.map((seg, idx) => ({
        id: idx === 0 ? incoming.id : `${incoming.id}-${idx}`,
        taskNumber: incoming.taskNumber,
        startOffset: seg.start,
        endOffset: seg.end,
        quote: fullText.slice(seg.start, seg.end).trim().slice(0, 80) || incoming.quote,
        ...(incoming.note !== undefined && idx === primaryIndex ? { note: incoming.note } : {}),
    }));

    return [...otherTasks, ...protectedNoted, ...keptUnnoted, ...added].sort(
        (a, b) => a.startOffset - b.startOffset,
    );
}

export default function WritingPromptPanel({
    task,
    taskNumber,
    showInlineTaskHeader = true,
    annotations: controlledAnnotations,
    onAnnotationsChange,
}: WritingPromptPanelProps) {
    const [mobileOpen, setMobileOpen] = useState(false);
    const [imageZoomOpen, setImageZoomOpen] = useState(false);
    const [internalAnnotations, setInternalAnnotations] = useState<WritingPromptAnnotation[]>([]);
    const [popover, setPopover] = useState<ActivePopoverState>(null);
    const [noteEditor, setNoteEditor] = useState<NoteEditorState | null>(null);

    const mobileDialogRef = useRef<HTMLDialogElement>(null);
    const lightboxDialogRef = useRef<HTMLDialogElement>(null);
    const desktopPanelRef = useRef<HTMLDivElement>(null);
    const mobilePanelRef = useRef<HTMLDivElement>(null);
    const desktopPromptTextRef = useRef<HTMLDivElement>(null);
    const mobilePromptTextRef = useRef<HTMLDivElement>(null);
    const popoverRef = useRef<HTMLDivElement>(null);
    const noteEditorRef = useRef<HTMLDivElement>(null);
    const mobileTitleId = useId();

    const getActivePanel = useCallback(
        () => (mobileOpen ? mobilePanelRef.current : desktopPanelRef.current),
        [mobileOpen],
    );
    const getActivePromptText = useCallback(
        () => (mobileOpen ? mobilePromptTextRef.current : desktopPromptTextRef.current),
        [mobileOpen],
    );

    const annotations = controlledAnnotations ?? internalAnnotations;
    const setAnnotations = useCallback((next: WritingPromptAnnotation[]) => {
        if (onAnnotationsChange) {
            onAnnotationsChange(next);
        } else {
            setInternalAnnotations(next);
        }
    }, [onAnnotationsChange]);

    const taskAnnotations = useMemo(
        () => annotations
            .filter((item) => item.taskNumber === taskNumber)
            .sort((a, b) => a.startOffset - b.startOffset),
        [annotations, taskNumber],
    );

    useEffect(() => {
        setPopover(null);
        setNoteEditor(null);
    }, [taskNumber]);

    useEffect(() => {
        syncNativeDialog(mobileDialogRef.current, mobileOpen);
    }, [mobileOpen]);

    useEffect(() => {
        syncNativeDialog(lightboxDialogRef.current, imageZoomOpen);
    }, [imageZoomOpen]);

    // Dismiss floating highlight popover or inline note editor on outside click or Escape
    useEffect(() => {
        if (!popover && !noteEditor) return undefined;

        const handlePointerDown = (event: MouseEvent | globalThis.MouseEvent) => {
            const target = event.target as Node | null;
            if (popover && popoverRef.current && !popoverRef.current.contains(target)) {
                setPopover(null);
            }
            if (noteEditor && noteEditorRef.current && !noteEditorRef.current.contains(target)) {
                setNoteEditor(null);
            }
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setPopover(null);
                setNoteEditor(null);
            }
        };
        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [noteEditor, popover]);

    // Fallback light-dismiss for browsers without native <dialog closedby="any">
    useEffect(() => {
        const attachLightDismissFallback = (
            dialog: HTMLDialogElement | null,
            onDismiss: () => void,
        ) => {
            if (!dialog || (typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype)) {
                return undefined;
            }
            let pressedOutside = false;
            const handlePointerDown = (event: PointerEvent) => {
                pressedOutside = isPointerOutsideDialog(event, dialog);
            };
            const handlePointerUp = (event: PointerEvent) => {
                if (pressedOutside && isPointerOutsideDialog(event, dialog)) {
                    onDismiss();
                }
                pressedOutside = false;
            };
            dialog.addEventListener('pointerdown', handlePointerDown);
            dialog.addEventListener('pointerup', handlePointerUp);
            return () => {
                dialog.removeEventListener('pointerdown', handlePointerDown);
                dialog.removeEventListener('pointerup', handlePointerUp);
            };
        };

        const cleanupMobile = mobileOpen
            ? attachLightDismissFallback(mobileDialogRef.current, () => setMobileOpen(false))
            : undefined;
        const cleanupLightbox = imageZoomOpen
            ? attachLightDismissFallback(lightboxDialogRef.current, () => setImageZoomOpen(false))
            : undefined;

        return () => {
            cleanupMobile?.();
            cleanupLightbox?.();
        };
    }, [imageZoomOpen, mobileOpen]);

    const openSelectionMenu = useCallback(() => {
        const container = getActivePromptText();
        const panel = getActivePanel();
        if (!container || !panel) return;

        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || selection.rangeCount < 1) {
            return;
        }

        const range = selection.getRangeAt(0);
        if (!container.contains(range.commonAncestorContainer)) {
            return;
        }

        const selectedText = selection.toString().trim();
        if (selectedText.length < 2) {
            return;
        }

        const startOffset = getTextOffsetWithinContainer(container, range.startContainer, range.startOffset);
        const endOffset = getTextOffsetWithinContainer(container, range.endContainer, range.endOffset);
        if (startOffset === null || endOffset === null || endOffset <= startOffset) {
            return;
        }

        const rangeRect = range.getBoundingClientRect();
        const panelRect = panel.getBoundingClientRect();
        const top = Math.max(8, rangeRect.top - panelRect.top + panel.scrollTop - 40);
        const left = Math.max(8, Math.min(panel.clientWidth - 180, rangeRect.left - panelRect.left));

        setNoteEditor(null);
        setPopover({
            kind: 'selection',
            top,
            left,
            startOffset,
            endOffset,
            quote: selectedText.slice(0, 80),
        });
    }, [getActivePanel, getActivePromptText]);

    const handlePromptContextMenu = useCallback((event: MouseEvent<HTMLDivElement>) => {
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed && getActivePromptText()?.contains(selection.anchorNode)) {
            event.preventDefault();
            openSelectionMenu();
        }
    }, [getActivePromptText, openSelectionMenu]);

    const openHighlightPopoverForElement = useCallback((
        element: HTMLElement,
        annotation: WritingPromptAnnotation,
    ) => {
        const panel = getActivePanel();
        if (!panel) return;

        const targetRect = element.getBoundingClientRect();
        const panelRect = panel.getBoundingClientRect();
        const top = Math.max(8, targetRect.top - panelRect.top + panel.scrollTop - 40);
        const left = Math.max(8, Math.min(panel.clientWidth - 220, targetRect.left - panelRect.left));

        setNoteEditor(null);
        setPopover({
            kind: 'highlight',
            top,
            left,
            annotationId: annotation.id,
        });
    }, [getActivePanel]);

    const handleHighlightClick = useCallback((
        event: MouseEvent<HTMLElement>,
        annotation: WritingPromptAnnotation,
    ) => {
        event.stopPropagation();
        openHighlightPopoverForElement(event.currentTarget, annotation);
    }, [openHighlightPopoverForElement]);

    const handleAddHighlightOnly = () => {
        if (!popover || popover.kind !== 'selection' || !task) return;
        const nextAnnotation: WritingPromptAnnotation = {
            id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            taskNumber,
            startOffset: popover.startOffset,
            endOffset: popover.endOffset,
            quote: popover.quote,
        };
        setAnnotations(normalizeNonOverlappingAnnotations(annotations, nextAnnotation, task.promptText));
        window.getSelection()?.removeAllRanges();
        setPopover(null);
    };

    const handleOpenNoteForSelection = () => {
        if (!popover || popover.kind !== 'selection') return;
        setNoteEditor({
            top: popover.top + 38,
            left: popover.left,
            annotationId: null,
            startOffset: popover.startOffset,
            endOffset: popover.endOffset,
            quote: popover.quote,
            draft: '',
        });
        window.getSelection()?.removeAllRanges();
        setPopover(null);
    };

    const handleOpenNoteForHighlight = (annotationId: string) => {
        const target = annotations.find((item) => item.id === annotationId);
        if (!target || !popover) return;
        setNoteEditor({
            top: popover.top + 38,
            left: popover.left,
            annotationId: target.id,
            startOffset: target.startOffset,
            endOffset: target.endOffset,
            quote: target.quote,
            draft: target.note || '',
        });
        setPopover(null);
    };

    const handleSaveInlineNote = () => {
        if (!noteEditor || !task) return;
        const trimmed = noteEditor.draft.trim();
        if (noteEditor.annotationId) {
            setAnnotations(
                annotations.map((item) => (
                    item.id === noteEditor.annotationId
                        ? { ...item, note: trimmed || undefined }
                        : item
                )),
            );
        } else {
            const nextAnnotation: WritingPromptAnnotation = {
                id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                taskNumber,
                startOffset: noteEditor.startOffset,
                endOffset: noteEditor.endOffset,
                quote: noteEditor.quote,
                note: trimmed || undefined,
            };
            setAnnotations(normalizeNonOverlappingAnnotations(annotations, nextAnnotation, task.promptText));
        }
        setNoteEditor(null);
    };

    const handleClearSingleHighlight = (annotationId: string) => {
        setAnnotations(annotations.filter((item) => item.id !== annotationId));
        setPopover(null);
        if (noteEditor?.annotationId === annotationId) {
            setNoteEditor(null);
        }
    };

    const handleClearAllForTask = () => {
        setAnnotations(annotations.filter((item) => item.taskNumber !== taskNumber));
        setPopover(null);
        setNoteEditor(null);
    };

    if (!task) {
        return (
            <div className="wtp-prompt-panel wtp-prompt-panel--desktop">
                <div className="wtp-prompt-text">Prompt unavailable for Task {taskNumber}.</div>
            </div>
        );
    }

    const recommendedMinutes = task.recommendedTimeMinutes || (taskNumber === 2 ? 40 : 20);
    const wordMinimum = task.wordMinimum || (taskNumber === 2 ? 250 : 150);

    const renderAnnotatedPromptText = (text: string) => {
        if (!taskAnnotations.length) {
            return text;
        }

        const segments: Array<{ key: string; text: string; annotation?: WritingPromptAnnotation }> = [];
        let cursor = 0;

        for (const item of taskAnnotations) {
            const start = Math.max(cursor, Math.min(text.length, item.startOffset));
            const end = Math.max(start, Math.min(text.length, item.endOffset));
            if (start > cursor) {
                segments.push({ key: `t-${cursor}`, text: text.slice(cursor, start) });
            }
            if (end > start) {
                segments.push({ key: item.id, text: text.slice(start, end), annotation: item });
            }
            cursor = end;
        }

        if (cursor < text.length) {
            segments.push({ key: `t-${cursor}`, text: text.slice(cursor) });
        }

        return segments.map((segment) => {
            if (!segment.annotation) {
                return <Fragment key={segment.key}>{segment.text}</Fragment>;
            }
            const ann = segment.annotation;
            const hasNote = Boolean(ann.note?.trim());
            return (
                <mark
                    key={segment.key}
                    className="wtp-prompt-highlight"
                    role="button"
                    tabIndex={0}
                    aria-label={hasNote ? `Highlighted text with note: ${segment.text}` : `Highlighted text: ${segment.text}`}
                    data-has-note={hasNote ? 'true' : 'false'}
                    title={hasNote ? `Note: ${ann.note}` : 'Click or press Enter to edit note or clear highlight'}
                    onClick={(event) => handleHighlightClick(event, ann)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            openHighlightPopoverForElement(event.currentTarget, ann);
                        }
                    }}
                    onContextMenu={(event) => {
                        event.preventDefault();
                        handleHighlightClick(event, ann);
                    }}
                >
                    {segment.text}
                </mark>
            );
        });
    };

    const renderPromptContent = (headingId?: string, interactive = false) => (
        <>
            {showInlineTaskHeader ? (
                <div className="wtp-prompt-header">
                    <span id={headingId} className="wtp-task-label">WRITING TASK {taskNumber}</span>
                    <span className="wtp-rec-time">
                        You should spend about {recommendedMinutes} minutes on this task. Write at least {wordMinimum} words.
                    </span>
                </div>
            ) : headingId ? (
                <div className="wtp-prompt-header">
                    <h2 id={headingId} className="wtp-task-label">Part {taskNumber} Prompt</h2>
                </div>
            ) : null}

            {interactive && (
                <div className="wtp-prompt-tools">
                    <span className="wtp-prompt-tools-hint">Select text to highlight or add a note</span>
                    {taskAnnotations.length > 0 && (
                        <button
                            type="button"
                            className="wtp-prompt-clear-all"
                            onClick={handleClearAllForTask}
                        >
                            Clear all ({taskAnnotations.length})
                        </button>
                    )}
                </div>
            )}

            <div
                ref={interactive ? (headingId ? mobilePromptTextRef : desktopPromptTextRef) : undefined}
                className="wtp-prompt-text"
                onMouseUp={interactive ? openSelectionMenu : undefined}
                onContextMenu={interactive ? handlePromptContextMenu : undefined}
            >
                {interactive ? renderAnnotatedPromptText(task.promptText) : task.promptText}
            </div>

            {task.promptImageUrl && (
                <div className="wtp-prompt-image-wrapper">
                    <button
                        type="button"
                        className="wtp-prompt-image-btn"
                        onClick={() => setImageZoomOpen(true)}
                        aria-label="Zoom task image"
                        title="Click to enlarge image"
                    >
                        <img
                            src={task.promptImageUrl}
                            alt={task.promptImageCaption || `Writing Task ${taskNumber} visual prompt`}
                            className="wtp-prompt-image"
                        />
                        <span className="wtp-prompt-image-bar">Click image to enlarge</span>
                    </button>
                    {task.promptImageCaption && (
                        <p className="wtp-image-caption">{task.promptImageCaption}</p>
                    )}
                </div>
            )}
        </>
    );

    const activeHighlightTarget = popover?.kind === 'highlight'
        ? annotations.find((item) => item.id === popover.annotationId)
        : undefined;

    const renderAnnotationOverlays = () => (
        <>
            {/* Floating Selection / Highlight Context Menu */}
            {popover && (
                <div
                    ref={popoverRef}
                    className="wtp-hl-popover"
                    role="toolbar"
                    aria-label="Prompt annotation actions"
                    style={{ top: popover.top, left: popover.left }}
                >
                    {popover.kind === 'selection' ? (
                        <>
                            <button type="button" onClick={handleAddHighlightOnly}>
                                Highlight
                            </button>
                            <button type="button" onClick={handleOpenNoteForSelection}>
                                Add Note
                            </button>
                        </>
                    ) : (
                        <>
                            <button
                                type="button"
                                onClick={() => handleOpenNoteForHighlight(popover.annotationId)}
                            >
                                {activeHighlightTarget?.note ? 'Edit Note' : 'Add Note'}
                            </button>
                            <button
                                type="button"
                                onClick={() => handleClearSingleHighlight(popover.annotationId)}
                            >
                                Clear
                            </button>
                            {taskAnnotations.length > 1 && (
                                <button type="button" onClick={handleClearAllForTask}>
                                    Clear All
                                </button>
                            )}
                        </>
                    )}
                </div>
            )}

            {/* Floating Inline Yellow Sticky-Note Editor */}
            {noteEditor && (
                <div
                    ref={noteEditorRef}
                    className="wtp-inline-note-popover"
                    role="dialog"
                    aria-label="Prompt note editor"
                    style={{
                        top: noteEditor.top,
                        left: Math.max(
                            12,
                            Math.min(
                                noteEditor.left,
                                Math.max(12, (getActivePanel()?.clientWidth || 320) - 302),
                            ),
                        ),
                    }}
                >
                    <div className="wtp-inline-note-head">
                        <span className="wtp-inline-note-title">Note</span>
                        <button
                            type="button"
                            className="wtp-inline-note-close"
                            aria-label="Close note editor"
                            onClick={() => setNoteEditor(null)}
                        >
                            ✕
                        </button>
                    </div>
                    <p className="wtp-inline-note-quote">“{noteEditor.quote}”</p>
                    <textarea
                        className="wtp-inline-note-input"
                        value={noteEditor.draft}
                        onChange={(event) => setNoteEditor({ ...noteEditor, draft: event.target.value })}
                        placeholder="Write a brief reminder..."
                        maxLength={240}
                        rows={3}
                        autoFocus
                    />
                    <div className="wtp-inline-note-actions">
                        {noteEditor.annotationId && (
                            <button
                                type="button"
                                className="wtp-inline-note-btn wtp-inline-note-btn--danger"
                                onClick={() => handleClearSingleHighlight(noteEditor.annotationId!)}
                            >
                                Delete
                            </button>
                        )}
                        <button
                            type="button"
                            className="wtp-inline-note-btn wtp-inline-note-btn--primary"
                            onClick={handleSaveInlineNote}
                        >
                            Save
                        </button>
                    </div>
                </div>
            )}
        </>
    );

    return (
        <>
            {/* Desktop panel */}
            <div ref={desktopPanelRef} className="wtp-prompt-panel wtp-prompt-panel--desktop">
                {renderPromptContent(undefined, true)}
                {!mobileOpen && renderAnnotationOverlays()}
            </div>

            {/* Mobile: floating button + native modal sheet */}
            <button
                type="button"
                className="wtp-prompt-mobile-btn"
                aria-expanded={mobileOpen}
                onClick={() => setMobileOpen(true)}
            >
                Show Prompt
            </button>
            {mobileOpen && (
                <dialog
                    ref={mobileDialogRef}
                    className="wtp-prompt-mobile-dialog"
                    aria-labelledby={mobileTitleId}
                    {...({ closedby: 'any' } as Record<string, string>)}
                    onClose={() => setMobileOpen(false)}
                >
                    <div ref={mobilePanelRef} className="wtp-prompt-mobile-content">
                        <button
                            type="button"
                            className="wtp-prompt-mobile-close"
                            aria-label="Close prompt"
                            onClick={() => setMobileOpen(false)}
                        >
                            ✕
                        </button>
                        {renderPromptContent(mobileTitleId, true)}
                        {renderAnnotationOverlays()}
                    </div>
                </dialog>
            )}

            {/* Full-size image lightbox for Task 1 charts/tables/diagrams */}
            {imageZoomOpen && task.promptImageUrl && (
                <dialog
                    ref={lightboxDialogRef}
                    className="wtp-lightbox-dialog"
                    aria-label={task.promptImageCaption || `Writing Task ${taskNumber} visual prompt enlarged`}
                    {...({ closedby: 'any' } as Record<string, string>)}
                    onClose={() => setImageZoomOpen(false)}
                >
                    <div className="wtp-lightbox-content">
                        <button
                            type="button"
                            className="wtp-lightbox-close"
                            aria-label="Close enlarged image"
                            autoFocus
                            onClick={() => setImageZoomOpen(false)}
                        >
                            ✕
                        </button>
                        <img
                            src={task.promptImageUrl}
                            alt={task.promptImageCaption || `Writing Task ${taskNumber} visual prompt`}
                            className="wtp-lightbox-image"
                        />
                        {task.promptImageCaption && (
                            <p className="wtp-lightbox-caption">{task.promptImageCaption}</p>
                        )}
                    </div>
                </dialog>
            )}
        </>
    );
}
