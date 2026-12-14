import { useEffect, useId, useState } from 'react';
import { NativeDialog } from '../../../components/assignment/NativeDialog';
import { TeacherConfirmDialog } from '../../../components/teacher-ui/TeacherConfirmDialog';

const DAY_IN_MS = 24 * 60 * 60 * 1000;

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';

function toDateTimeLocalValue(timestamp: number): string {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: VIETNAM_TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).formatToParts(new Date(timestamp));
    const getPart = (type: Intl.DateTimeFormatPartTypes) =>
        parts.find((part) => part.type === type)?.value ?? '00';
    const rawHour = getPart('hour');
    const hour = rawHour === '24' ? '00' : rawHour;
    return `${getPart('year')}-${getPart('month')}-${getPart('day')}T${hour}:${getPart('minute')}`;
}

function parseVietnamDateTimeLocal(value: string): Date {
    const trimmed = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(trimmed)) {
        return new Date(Number.NaN);
    }
    const normalized = trimmed.length === 16 ? `${trimmed}:00+07:00` : `${trimmed}+07:00`;
    return new Date(normalized);
}

function formatReadableDateTime(timestamp: number): string {
    return new Date(timestamp).toLocaleString('en-US', {
        timeZone: VIETNAM_TIMEZONE,
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export interface ExtendHomeworkDeadlineDialogProps {
    open: boolean;
    homeworkTitle: string;
    currentDueDate: number;
    busy: boolean;
    onClose: () => void;
    onConfirm: (newDate: Date) => void | Promise<void>;
}

export function ExtendHomeworkDeadlineDialog({
    open,
    homeworkTitle,
    currentDueDate,
    busy,
    onClose,
    onConfirm,
}: ExtendHomeworkDeadlineDialogProps) {
    const inputId = useId();
    const [dateTimeValue, setDateTimeValue] = useState('');
    const [validationError, setValidationError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        const suggested = Math.max(currentDueDate, Date.now()) + DAY_IN_MS;
        setDateTimeValue(toDateTimeLocalValue(suggested));
        setValidationError(null);
    }, [open, currentDueDate]);

    const handleSubmit = (event: React.FormEvent) => {
        event.preventDefault();
        const parsed = parseVietnamDateTimeLocal(dateTimeValue);
        if (!dateTimeValue || Number.isNaN(parsed.getTime())) {
            setValidationError('Please choose a valid date and time.');
            return;
        }
        if (parsed.getTime() <= currentDueDate) {
            setValidationError('New deadline must be later than the current due date.');
            return;
        }
        setValidationError(null);
        void onConfirm(parsed);
    };

    return (
        <NativeDialog
            opened={open}
            onClose={onClose}
            title="Extend assignment deadline"
            size="sm"
            busy={busy}
            className="teacher-modal-dialog"
        >
            <form className="hw-dialog-form" onSubmit={handleSubmit}>
                <p className="hw-dialog-copy">
                    Extend the due date for <strong>{homeworkTitle}</strong>. Current due date:{' '}
                    <span className="hw-tnum">{formatReadableDateTime(currentDueDate)}</span>.
                </p>

                <div className="hw-dialog-field">
                    <label htmlFor={inputId} className="hw-dialog-label">
                        New due date and time (Vietnam time, UTC+7)
                    </label>
                    <input
                        id={inputId}
                        type="datetime-local"
                        value={dateTimeValue}
                        onChange={(event) => {
                            setDateTimeValue(event.target.value);
                            setValidationError(null);
                        }}
                        disabled={busy}
                        className="hw-dialog-input hw-tnum"
                        required
                    />
                </div>

                {validationError ? (
                    <p role="alert" className="hw-dialog-error">
                        {validationError}
                    </p>
                ) : null}

                <div className="hw-dialog-actions">
                    <button
                        type="button"
                        className="hw-detail-btn"
                        disabled={busy}
                        onClick={onClose}
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        className="hw-detail-btn hw-detail-btn--primary"
                        disabled={busy}
                    >
                        {busy ? 'Extending…' : 'Extend deadline'}
                    </button>
                </div>
            </form>
        </NativeDialog>
    );
}

export interface StudentNoteDialogProps {
    open: boolean;
    studentName: string;
    initialNote: string;
    busy?: boolean;
    onClose: () => void;
    onSave: (note: string) => void | Promise<void>;
}

export function StudentNoteDialog({
    open,
    studentName,
    initialNote,
    busy = false,
    onClose,
    onSave,
}: StudentNoteDialogProps) {
    const textareaId = useId();
    const [note, setNote] = useState(initialNote);

    useEffect(() => {
        if (open) {
            setNote(initialNote);
        }
    }, [open, initialNote]);

    const handleSubmit = (event: React.FormEvent) => {
        event.preventDefault();
        void onSave(note.trim());
    };

    return (
        <NativeDialog
            opened={open}
            onClose={onClose}
            title={`Note for ${studentName}`}
            size="sm"
            busy={busy}
            className="teacher-modal-dialog"
        >
            <form className="hw-dialog-form" onSubmit={handleSubmit}>
                <div className="hw-dialog-field">
                    <label htmlFor={textareaId} className="hw-dialog-label">
                        Private teacher note
                    </label>
                    <textarea
                        id={textareaId}
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        placeholder="Add a note about this student…"
                        rows={4}
                        disabled={busy}
                        className="hw-dialog-textarea"
                    />
                </div>

                <div className="hw-dialog-actions">
                    <button
                        type="button"
                        className="hw-detail-btn"
                        disabled={busy}
                        onClick={onClose}
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        className="hw-detail-btn hw-detail-btn--primary"
                        disabled={busy}
                    >
                        Save Note
                    </button>
                </div>
            </form>
        </NativeDialog>
    );
}

export interface ResetStudentConfirmDialogProps {
    open: boolean;
    studentName: string;
    homeworkTitle: string;
    errorMessage: string | null;
    busy: boolean;
    onCancel: () => void;
    onConfirm: () => void | Promise<void>;
}

export function ResetStudentConfirmDialog({
    open,
    studentName,
    homeworkTitle,
    errorMessage,
    busy,
    onCancel,
    onConfirm,
}: ResetStudentConfirmDialogProps) {
    return (
        <TeacherConfirmDialog
            open={open}
            title="Reset student homework"
            message={`Reset ${studentName}'s homework for ${homeworkTitle}? This removes all attempts and linked results.`}
            confirmLabel={busy ? 'Resetting…' : 'Reset Homework'}
            cancelLabel="Cancel"
            tone="danger"
            busy={busy}
            onConfirm={onConfirm}
            onCancel={onCancel}
        >
            {errorMessage ? (
                <p role="alert" className="hw-dialog-error">
                    {errorMessage}
                </p>
            ) : null}
        </TeacherConfirmDialog>
    );
}

export interface CloseHomeworkConfirmDialogProps {
    open: boolean;
    homeworkTitle: string;
    busy: boolean;
    onCancel: () => void;
    onConfirm: () => void | Promise<void>;
}

export function CloseHomeworkConfirmDialog({
    open,
    homeworkTitle,
    busy,
    onCancel,
    onConfirm,
}: CloseHomeworkConfirmDialogProps) {
    return (
        <TeacherConfirmDialog
            open={open}
            title="Close assignment"
            message={`Close "${homeworkTitle}"? Students will no longer be able to start or submit new attempts.`}
            confirmLabel={busy ? 'Closing…' : 'Close assignment'}
            cancelLabel="Cancel"
            tone="default"
            busy={busy}
            onConfirm={onConfirm}
            onCancel={onCancel}
        />
    );
}

export interface ArchiveHomeworkConfirmDialogProps {
    open: boolean;
    homeworkTitle: string;
    busy: boolean;
    onCancel: () => void;
    onConfirm: () => void | Promise<void>;
}

export function ArchiveHomeworkConfirmDialog({
    open,
    homeworkTitle,
    busy,
    onCancel,
    onConfirm,
}: ArchiveHomeworkConfirmDialogProps) {
    return (
        <TeacherConfirmDialog
            open={open}
            title="Archive assignment"
            message={`Archive "${homeworkTitle}"? It will be hidden from students and moved to Closed & archived.`}
            confirmLabel={busy ? 'Archiving…' : 'Archive assignment'}
            cancelLabel="Cancel"
            tone="danger"
            busy={busy}
            onConfirm={onConfirm}
            onCancel={onCancel}
        />
    );
}
