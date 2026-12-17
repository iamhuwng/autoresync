import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
    IconAlertCircle,
    IconNotes,
    IconPencil,
} from '@tabler/icons-react';
import { toast } from '../../components/teacher-ui';
import {
    createOperationId,
    isClassScheduleWorkerError,
    saveClassLessonNote,
} from '../../services/classScheduleAttendance.service';
import type { LessonNote } from '../../types/classAttendance.types';

const MAX_LESSON_NOTE_LENGTH = 500;

export interface SessionLessonNoteToggleProps {
    readonly classId: string;
    readonly occurrenceId: string;
    readonly isCanceled: boolean;
    readonly isArchived: boolean;
    readonly initialNote: LessonNote | null;
    readonly onSaved?: (lessonNote: LessonNote | null, occurrenceId: string) => void;
}

export const SessionLessonNoteToggle: React.FC<SessionLessonNoteToggleProps> = ({
    classId,
    occurrenceId,
    isCanceled,
    isArchived,
    initialNote,
    onSaved,
}) => {
    const idPrefix = useId();
    const inputId = `${idPrefix}-lesson-note-input`;
    const errorId = `${idPrefix}-lesson-note-error`;

    const occurrenceKey = `${classId}::${occurrenceId}`;

    const [currentNote, setCurrentNote] = useState<LessonNote | null>(initialNote);
    const savedText = currentNote?.text?.trim() ?? '';
    const hasSavedNote = savedText.length > 0;

    const [isEditing, setIsEditing] = useState(false);
    const [draft, setDraft] = useState(savedText);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const shouldReturnFocusRef = useRef(false);
    const mountedRef = useRef(true);
    const activeOccurrenceKeyRef = useRef(occurrenceKey);
    const lastAttemptRef = useRef<{ operationId: string; trimmedText: string } | null>(null);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    // Reset isolated state whenever the active class/occurrence changes
    useEffect(() => {
        activeOccurrenceKeyRef.current = occurrenceKey;
        shouldReturnFocusRef.current = false;
        lastAttemptRef.current = null;
        setIsEditing(false);
        setSaving(false);
        setError(null);
        setCurrentNote(initialNote);
        setDraft(initialNote?.text?.trim() ?? '');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [occurrenceKey]);

    // Sync note from parent prop updates (only when initialNote prop changes)
    useEffect(() => {
        setCurrentNote(initialNote);
    }, [initialNote]);

    // Sync draft from savedText when not actively editing
    useEffect(() => {
        if (!isEditing) {
            setDraft(savedText);
        }
    }, [isEditing, savedText]);

    // Focus textarea on open, or restore focus to trigger on close synchronously after DOM commit
    useLayoutEffect(() => {
        if (isEditing) {
            const el = textareaRef.current;
            if (el) {
                el.focus();
                const len = el.value.length;
                try {
                    el.setSelectionRange(len, len);
                } catch {
                    // Ignore selection errors in non-standard environments
                }
            }
            return;
        }
        if (shouldReturnFocusRef.current) {
            shouldReturnFocusRef.current = false;
            triggerRef.current?.focus();
        }
    }, [isEditing]);

    const handleOpenEdit = useCallback(() => {
        if (isArchived || isCanceled) return;
        setDraft(savedText);
        setError(null);
        lastAttemptRef.current = null;
        setIsEditing(true);
    }, [isArchived, isCanceled, savedText]);

    const handleCancel = useCallback(
        (returnFocus = true) => {
            if (saving) return;
            shouldReturnFocusRef.current = returnFocus;
            setDraft(savedText);
            setError(null);
            lastAttemptRef.current = null;
            setIsEditing(false);
        },
        [savedText, saving],
    );

    const handleDraftChange = useCallback((nextValue: string) => {
        setDraft(nextValue);
        setError(null);
        if (lastAttemptRef.current && lastAttemptRef.current.trimmedText !== nextValue.trim()) {
            lastAttemptRef.current = null;
        }
    }, []);

    const handleSave = useCallback(
        async (rawText: string) => {
            if (saving || isArchived || isCanceled) return;

            const trimmed = rawText.trim();

            // Nothing to save or clear when unchanged
            if (trimmed === savedText) {
                shouldReturnFocusRef.current = true;
                setError(null);
                lastAttemptRef.current = null;
                setIsEditing(false);
                return;
            }

            // Reuse operationId on retry of identical payload; rotate on edit or after 409
            const operationId =
                lastAttemptRef.current && lastAttemptRef.current.trimmedText === trimmed
                    ? lastAttemptRef.current.operationId
                    : createOperationId('lnote');
            lastAttemptRef.current = { operationId, trimmedText: trimmed };

            const requestKey = `${classId}::${occurrenceId}`;
            setSaving(true);
            setError(null);

            try {
                const response = await saveClassLessonNote(classId, occurrenceId, {
                    operationId,
                    text: trimmed,
                });

                if (!mountedRef.current || !activeOccurrenceKeyRef.current.startsWith(`${classId}::`)) {
                    return;
                }

                onSaved?.(response.lessonNote, occurrenceId);

                if (activeOccurrenceKeyRef.current !== requestKey) {
                    return;
                }

                lastAttemptRef.current = null;
                setCurrentNote(response.lessonNote);
                setDraft(response.lessonNote?.text ?? '');
                shouldReturnFocusRef.current = true;
                setIsEditing(false);
                toast.success(
                    response.lessonNote
                        ? 'Saved session lesson note.'
                        : 'Cleared session lesson note.',
                );
            } catch (err) {
                if (!mountedRef.current || activeOccurrenceKeyRef.current !== requestKey) {
                    return;
                }

                if (isClassScheduleWorkerError(err) && err.status === 409) {
                    lastAttemptRef.current = null;
                }

                const message =
                    err instanceof Error && err.message
                        ? err.message
                        : 'Could not save lesson note. Please try again.';
                setError(message);
                toast.error(message);
            } finally {
                if (mountedRef.current && activeOccurrenceKeyRef.current === requestKey) {
                    setSaving(false);
                }
            }
        },
        [classId, isArchived, isCanceled, occurrenceId, onSaved, savedText, saving],
    );

    const handleKeyDown = useCallback(
        (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
            const isComposing = Boolean(
                event.nativeEvent.isComposing
                || event.keyCode === 229
                || event.nativeEvent.keyCode === 229,
            );

            if (event.key === 'Escape') {
                if (isComposing) return;
                event.preventDefault();
                event.stopPropagation();
                handleCancel(true);
                return;
            }

            if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                if (isComposing) {
                    return;
                }
                void handleSave(draft);
            }
        },
        [draft, handleCancel, handleSave],
    );

    // Hidden completely on canceled / Day off sessions
    if (isCanceled) {
        return null;
    }

    // Archived / deleted classes: read-only if a note exists, hidden otherwise
    if (isArchived) {
        if (!hasSavedNote) {
            return null;
        }
        return (
            <div className="sln-root is-readonly" data-testid="session-lesson-note-readonly">
                <IconNotes size={14} stroke={1.8} className="sln-icon" aria-hidden="true" />
                <p className="sln-readonly-text" data-testid="session-lesson-note-text">
                    {savedText}
                </p>
            </div>
        );
    }

    if (!isEditing) {
        if (hasSavedNote) {
            return (
                <div className="sln-root is-collapsed" data-testid="session-lesson-note">
                    <IconNotes size={14} stroke={1.8} className="sln-icon" aria-hidden="true" />
                    <p className="sln-preview-text" data-testid="session-lesson-note-text">
                        {savedText}
                    </p>
                    <button
                        ref={triggerRef}
                        type="button"
                        className="sln-trigger sln-trigger--edit"
                        aria-expanded={false}
                        data-testid="session-lesson-note-trigger"
                        onClick={handleOpenEdit}
                    >
                        <IconPencil size={13} stroke={1.85} aria-hidden="true" />
                        <span>Edit note</span>
                    </button>
                </div>
            );
        }

        return (
            <div className="sln-root is-collapsed is-empty" data-testid="session-lesson-note">
                <button
                    ref={triggerRef}
                    type="button"
                    className="sln-trigger sln-trigger--add"
                    aria-expanded={false}
                    data-testid="session-lesson-note-trigger"
                    onClick={handleOpenEdit}
                >
                    <IconNotes size={13} stroke={1.85} aria-hidden="true" />
                    <span>+ Add lesson note</span>
                </button>
            </div>
        );
    }

    return (
        <form
            className="sln-root is-editing"
            data-testid="session-lesson-note-form"
            onSubmit={(event) => {
                event.preventDefault();
                void handleSave(draft);
            }}
        >
            <label htmlFor={inputId} className="sln-sr-only">
                Session lesson note
            </label>
            <textarea
                ref={textareaRef}
                id={inputId}
                className="sln-textarea"
                rows={2}
                maxLength={MAX_LESSON_NOTE_LENGTH}
                placeholder="Lesson topic, materials covered, or reminder"
                value={draft}
                disabled={saving}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                data-testid="session-lesson-note-input"
                onChange={(event) => handleDraftChange(event.currentTarget.value)}
                onKeyDown={handleKeyDown}
            />
            {error && (
                <div
                    id={errorId}
                    className="sln-error"
                    role="alert"
                    data-testid="session-lesson-note-error"
                >
                    <IconAlertCircle size={14} stroke={1.85} aria-hidden="true" />
                    <span>{error}</span>
                </div>
            )}
            <div className="sln-actions">
                <span className="sln-char-count tc-tabular">
                    {draft.length}/{MAX_LESSON_NOTE_LENGTH}
                </span>
                <div className="sln-actions__btns">
                    {hasSavedNote && (
                        <button
                            type="button"
                            className="sln-btn is-danger-quiet"
                            disabled={saving}
                            data-testid="session-lesson-note-clear"
                            onClick={() => void handleSave('')}
                        >
                            Clear
                        </button>
                    )}
                    <button
                        type="button"
                        className="sln-btn"
                        disabled={saving}
                        data-testid="session-lesson-note-cancel"
                        onClick={() => handleCancel(true)}
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        className="sln-btn is-primary"
                        disabled={saving}
                        data-testid="session-lesson-note-save"
                    >
                        {saving ? 'Saving...' : 'Save'}
                    </button>
                </div>
            </div>
        </form>
    );
};

export default SessionLessonNoteToggle;
