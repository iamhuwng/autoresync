import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LessonNote } from '../../types/classAttendance.types';
import { ClassScheduleWorkerError } from '../../services/classScheduleAttendance.service';
import { SessionLessonNoteToggle } from './SessionLessonNoteToggle';

const { mockSaveClassLessonNote, mockToastSuccess, mockToastError } = vi.hoisted(() => ({
    mockSaveClassLessonNote: vi.fn(),
    mockToastSuccess: vi.fn(),
    mockToastError: vi.fn(),
}));

vi.mock('../../services/classScheduleAttendance.service', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../services/classScheduleAttendance.service')>();
    return {
        ...actual,
        saveClassLessonNote: mockSaveClassLessonNote,
    };
});

vi.mock('../../components/teacher-ui', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../components/teacher-ui')>();
    return {
        ...actual,
        toast: {
            ...actual.toast,
            success: mockToastSuccess,
            error: mockToastError,
        },
    };
});

const SAMPLE_NOTE: LessonNote = {
    occurrenceId: 'occ-1',
    classId: 'cls-1',
    text: 'Covered Unit 4 Reading passage 1 + assigned workbook p. 22',
    updatedAtMs: 1797466324000,
    updatedBy: 'teacher-1',
};

beforeEach(() => {
    mockSaveClassLessonNote.mockReset();
    mockToastSuccess.mockReset();
    mockToastError.mockReset();
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('SessionLessonNoteToggle', () => {
    it('returns null on canceled / Day off sessions even when a note exists', () => {
        const { container } = render(
            <SessionLessonNoteToggle
                classId="cls-1"
                occurrenceId="occ-1"
                isCanceled
                isArchived={false}
                initialNote={SAMPLE_NOTE}
            />,
        );

        expect(container.innerHTML).toBe('');
    });

    it('renders read-only without edit button on Archived classes when a note exists, and returns null when empty', () => {
        const { container, rerender } = render(
            <SessionLessonNoteToggle
                classId="cls-1"
                occurrenceId="occ-1"
                isCanceled={false}
                isArchived
                initialNote={null}
            />,
        );

        expect(container.innerHTML).toBe('');

        rerender(
            <SessionLessonNoteToggle
                classId="cls-1"
                occurrenceId="occ-1"
                isCanceled={false}
                isArchived
                initialNote={SAMPLE_NOTE}
            />,
        );

        expect(screen.getByTestId('session-lesson-note-readonly')).toBeTruthy();
        expect(screen.getByTestId('session-lesson-note-text').textContent).toBe(SAMPLE_NOTE.text);
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('expands from + Add lesson note, ignores IME-composing Enter (isComposing and keyCode 229), allows Shift+Enter, and saves on plain Enter', async () => {
        const onSaved = vi.fn();
        const savedNote: LessonNote = {
            occurrenceId: 'occ-1',
            classId: 'cls-1',
            text: 'Tiếng Việt — Unit 5 Listening',
            updatedAtMs: 1797466400000,
            updatedBy: 'teacher-1',
        };
        mockSaveClassLessonNote.mockResolvedValueOnce({
            classId: 'cls-1',
            occurrenceId: 'occ-1',
            lessonNote: savedNote,
        });

        render(
            <SessionLessonNoteToggle
                classId="cls-1"
                occurrenceId="occ-1"
                isCanceled={false}
                isArchived={false}
                initialNote={null}
                onSaved={onSaved}
            />,
        );

        const trigger = screen.getByRole('button', { name: '+ Add lesson note' });
        fireEvent.click(trigger);

        const textarea = screen.getByTestId('session-lesson-note-input') as HTMLTextAreaElement;
        expect(document.activeElement).toBe(textarea);
        expect(textarea.maxLength).toBe(500);

        fireEvent.change(textarea, { target: { value: 'Tiếng Việt — Unit 5 Listening' } });

        // 1. IME composing (isComposing: true) MUST NOT submit
        const composingEvent = new KeyboardEvent('keydown', {
            key: 'Enter',
            bubbles: true,
            cancelable: true,
            isComposing: true,
        });
        textarea.dispatchEvent(composingEvent);
        expect(mockSaveClassLessonNote).not.toHaveBeenCalled();

        // 2. Safari / legacy IME (keyCode: 229) MUST NOT submit
        fireEvent.keyDown(textarea, { key: 'Enter', keyCode: 229 });
        expect(mockSaveClassLessonNote).not.toHaveBeenCalled();

        // 3. Shift+Enter MUST NOT submit
        fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true });
        expect(mockSaveClassLessonNote).not.toHaveBeenCalled();

        // 4. Plain Enter submits and collapses with focus restored to trigger
        fireEvent.keyDown(textarea, { key: 'Enter', keyCode: 13 });

        await waitFor(() => {
            expect(screen.getByTestId('session-lesson-note-text').textContent).toBe(
                'Tiếng Việt — Unit 5 Listening',
            );
        });
        expect(mockSaveClassLessonNote).toHaveBeenCalledTimes(1);
        expect(mockSaveClassLessonNote).toHaveBeenCalledWith(
            'cls-1',
            'occ-1',
            expect.objectContaining({
                operationId: expect.stringMatching(/^lnote_/u),
                text: 'Tiếng Việt — Unit 5 Listening',
            }),
        );
        expect(onSaved).toHaveBeenCalledWith(savedNote, 'occ-1');
        expect(mockToastSuccess).toHaveBeenCalledWith('Saved session lesson note.');
        expect(document.activeElement).toBe(screen.getByTestId('session-lesson-note-trigger'));
    });

    it('collapses on Escape, discards unsaved draft edits, and restores focus cleanly to the trigger button', () => {
        render(
            <SessionLessonNoteToggle
                classId="cls-1"
                occurrenceId="occ-1"
                isCanceled={false}
                isArchived={false}
                initialNote={SAMPLE_NOTE}
            />,
        );

        expect(screen.getByTestId('session-lesson-note-text').textContent).toBe(SAMPLE_NOTE.text);
        fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));

        const textarea = screen.getByTestId('session-lesson-note-input') as HTMLTextAreaElement;
        fireEvent.change(textarea, { target: { value: 'Unsaved temporary edit' } });

        fireEvent.keyDown(textarea, { key: 'Escape' });

        expect(screen.queryByTestId('session-lesson-note-form')).toBeNull();
        expect(screen.getByTestId('session-lesson-note-text').textContent).toBe(SAMPLE_NOTE.text);
        expect(document.activeElement).toBe(screen.getByTestId('session-lesson-note-trigger'));
        expect(mockSaveClassLessonNote).not.toHaveBeenCalled();
    });

    it('clears the note cleanly when saving empty trimmed text or clicking Clear', async () => {
        const onSaved = vi.fn();
        mockSaveClassLessonNote.mockResolvedValue({
            classId: 'cls-1',
            occurrenceId: 'occ-1',
            lessonNote: null,
        });

        const { rerender } = render(
            <SessionLessonNoteToggle
                classId="cls-1"
                occurrenceId="occ-1"
                isCanceled={false}
                isArchived={false}
                initialNote={SAMPLE_NOTE}
                onSaved={onSaved}
            />,
        );

        // Clear via empty trimmed text + Save
        fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
        fireEvent.change(screen.getByTestId('session-lesson-note-input'), {
            target: { value: '   ' },
        });
        fireEvent.click(screen.getByTestId('session-lesson-note-save'));

        await waitFor(() => {
            expect(mockSaveClassLessonNote).toHaveBeenCalledTimes(1);
        });
        expect(mockSaveClassLessonNote).toHaveBeenLastCalledWith(
            'cls-1',
            'occ-1',
            expect.objectContaining({ text: '' }),
        );
        expect(onSaved).toHaveBeenCalledWith(null, 'occ-1');
        expect(screen.getByRole('button', { name: '+ Add lesson note' })).toBeTruthy();

        // Re-hydrate with a note and clear via dedicated Clear button
        rerender(
            <SessionLessonNoteToggle
                classId="cls-1"
                occurrenceId="occ-2"
                isCanceled={false}
                isArchived={false}
                initialNote={{ ...SAMPLE_NOTE, occurrenceId: 'occ-2' }}
                onSaved={onSaved}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
        fireEvent.click(screen.getByTestId('session-lesson-note-clear'));

        await waitFor(() => {
            expect(mockSaveClassLessonNote).toHaveBeenCalledTimes(2);
        });
        expect(mockSaveClassLessonNote).toHaveBeenLastCalledWith(
            'cls-1',
            'occ-2',
            expect.objectContaining({ text: '' }),
        );
        expect(onSaved).toHaveBeenLastCalledWith(null, 'occ-2');
    });

    it('preserves draft and reuses operationId on transient failure, then rotates operationId on edit or 409 conflict', async () => {
        const onSaved = vi.fn();
        mockSaveClassLessonNote
            .mockRejectedValueOnce(new Error('Network offline'))
            .mockRejectedValueOnce(
                new ClassScheduleWorkerError({
                    message: 'Conflict detected.',
                    status: 409,
                    code: 'IDEMPOTENCY_CONFLICT',
                }),
            )
            .mockResolvedValueOnce({
                classId: 'cls-1',
                occurrenceId: 'occ-1',
                lessonNote: { ...SAMPLE_NOTE, text: 'Draft note v2' },
            });

        render(
            <SessionLessonNoteToggle
                classId="cls-1"
                occurrenceId="occ-1"
                isCanceled={false}
                isArchived={false}
                initialNote={null}
                onSaved={onSaved}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: '+ Add lesson note' }));
        const textarea = screen.getByTestId('session-lesson-note-input') as HTMLTextAreaElement;
        fireEvent.change(textarea, { target: { value: 'Draft note v1' } });

        // First attempt fails with network error -> draft preserved, alert shown
        fireEvent.click(screen.getByTestId('session-lesson-note-save'));
        await waitFor(() => {
            expect(screen.getByTestId('session-lesson-note-error').textContent).toContain('Network offline');
        });
        expect((screen.getByTestId('session-lesson-note-input') as HTMLTextAreaElement).value).toBe('Draft note v1');
        const firstOpId = mockSaveClassLessonNote.mock.calls[0][2].operationId as string;

        // Retry exact same payload -> MUST reuse operationId; this attempt returns 409
        fireEvent.click(screen.getByTestId('session-lesson-note-save'));
        await waitFor(() => {
            expect(mockSaveClassLessonNote).toHaveBeenCalledTimes(2);
        });
        const retryOpId = mockSaveClassLessonNote.mock.calls[1][2].operationId as string;
        expect(retryOpId).toBe(firstOpId);
        expect(screen.getByTestId('session-lesson-note-error').textContent).toContain('Conflict detected.');

        // Edit draft and retry after 409 -> MUST rotate operationId
        fireEvent.change(screen.getByTestId('session-lesson-note-input'), {
            target: { value: 'Draft note v2' },
        });
        fireEvent.click(screen.getByTestId('session-lesson-note-save'));
        await waitFor(() => {
            expect(mockSaveClassLessonNote).toHaveBeenCalledTimes(3);
        });
        const rotatedOpId = mockSaveClassLessonNote.mock.calls[2][2].operationId as string;
        expect(rotatedOpId).not.toBe(firstOpId);
        expect(onSaved).toHaveBeenCalledWith(
            expect.objectContaining({ text: 'Draft note v2' }),
            'occ-1',
        );
    });

    it('resets open editor state cleanly when switching occurrenceId', () => {
        const { rerender } = render(
            <SessionLessonNoteToggle
                classId="cls-1"
                occurrenceId="occ-1"
                isCanceled={false}
                isArchived={false}
                initialNote={SAMPLE_NOTE}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
        fireEvent.change(screen.getByTestId('session-lesson-note-input'), {
            target: { value: 'Edited occ-1' },
        });
        expect(screen.getByTestId('session-lesson-note-form')).toBeTruthy();

        rerender(
            <SessionLessonNoteToggle
                classId="cls-1"
                occurrenceId="occ-2"
                isCanceled={false}
                isArchived={false}
                initialNote={null}
            />,
        );

        expect(screen.queryByTestId('session-lesson-note-form')).toBeNull();
        expect(screen.getByRole('button', { name: '+ Add lesson note' })).toBeTruthy();
    });
});
