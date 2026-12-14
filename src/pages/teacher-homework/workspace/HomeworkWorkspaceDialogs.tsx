import React, { useEffect, useState } from 'react';
import { NativeDialog } from '../../../components/assignment/NativeDialog';
import { formatVietnamShortDateTime } from './homeworkCalendarUtils';

function toLocalDateTimeInput(timestamp: number): string {
    const date = new Date(timestamp);
    const offset = date.getTimezoneOffset() * 60_000;
    return new Date(timestamp - offset).toISOString().slice(0, 16);
}

export interface DeadlineExtendDialogProps {
    readonly open: boolean;
    readonly title: string;
    readonly subtitle: string;
    readonly currentDeadline: number;
    readonly requireAfterCurrent?: boolean;
    readonly busy?: boolean;
    readonly onCancel: () => void;
    readonly onConfirm: (newDeadline: number) => void | Promise<void>;
}

export const DeadlineExtendDialog: React.FC<DeadlineExtendDialogProps> = ({
    open,
    title,
    subtitle,
    currentDeadline,
    requireAfterCurrent = false,
    busy = false,
    onCancel,
    onConfirm,
}) => {
    const [value, setValue] = useState('');
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        const base = Math.max(currentDeadline, Date.now());
        setValue(toLocalDateTimeInput(base + 24 * 60 * 60 * 1000));
        setError(null);
    }, [currentDeadline, open]);

    const applyPresetHours = (hours: number) => {
        const base = Math.max(currentDeadline, Date.now());
        setValue(toLocalDateTimeInput(base + hours * 60 * 60 * 1000));
        setError(null);
    };

    const handleSubmit = (event: React.FormEvent) => {
        event.preventDefault();
        const parsed = new Date(value).getTime();
        if (Number.isNaN(parsed)) {
            setError('Please select a valid date and time.');
            return;
        }
        if (requireAfterCurrent && parsed <= currentDeadline) {
            setError('New deadline must be after the current deadline.');
            return;
        }
        if (parsed <= Date.now()) {
            setError('New deadline must be in the future.');
            return;
        }
        setError(null);
        void onConfirm(parsed);
    };

    return (
        <NativeDialog
            opened={open}
            onClose={onCancel}
            title={title}
            size="sm"
            busy={busy}
            className="teacher-modal-dialog"
        >
            <form className="hw-dialog-form" onSubmit={handleSubmit}>
                <p className="hw-dialog-form__sub">{subtitle}</p>
                <div className="hw-dialog-form__info">
                    <span className="hw-dim">Current deadline</span>
                    <strong className="hw-tnum">{formatVietnamShortDateTime(currentDeadline)}</strong>
                </div>

                <div className="hw-dialog-form__presets">
                    <button type="button" className="hw-ws-btn hw-ws-btn--sm" onClick={() => applyPresetHours(24)}>
                        +1 day
                    </button>
                    <button type="button" className="hw-ws-btn hw-ws-btn--sm" onClick={() => applyPresetHours(48)}>
                        +2 days
                    </button>
                    <button type="button" className="hw-ws-btn hw-ws-btn--sm" onClick={() => applyPresetHours(168)}>
                        +1 week
                    </button>
                </div>

                <label className="hw-dialog-form__field">
                    <span>New deadline</span>
                    <input
                        type="datetime-local"
                        value={value}
                        onChange={(e) => {
                            setValue(e.target.value);
                            setError(null);
                        }}
                        required
                    />
                </label>

                {error ? <p className="hw-dialog-form__error" role="alert">{error}</p> : null}

                <div className="hw-dialog-form__actions">
                    <button type="button" className="hw-ws-btn" disabled={busy} onClick={onCancel}>
                        Cancel
                    </button>
                    <button type="submit" className="hw-ws-btn hw-ws-btn--primary" disabled={busy}>
                        {busy ? 'Saving…' : 'Extend deadline'}
                    </button>
                </div>
            </form>
        </NativeDialog>
    );
};

export interface StudentNoteDialogProps {
    readonly open: boolean;
    readonly studentName: string;
    readonly homeworkTitle: string;
    readonly initialNote: string;
    readonly busy?: boolean;
    readonly onCancel: () => void;
    readonly onSave: (note: string) => void | Promise<void>;
}

export const StudentNoteDialog: React.FC<StudentNoteDialogProps> = ({
    open,
    studentName,
    homeworkTitle,
    initialNote,
    busy = false,
    onCancel,
    onSave,
}) => {
    const [note, setNote] = useState(initialNote);

    useEffect(() => {
        if (open) setNote(initialNote);
    }, [initialNote, open]);

    return (
        <NativeDialog
            opened={open}
            onClose={onCancel}
            title={`Note for ${studentName}`}
            size="sm"
            busy={busy}
            className="teacher-modal-dialog"
        >
            <form
                className="hw-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void onSave(note.trim());
                }}
            >
                <p className="hw-dialog-form__sub">{homeworkTitle}</p>
                <label className="hw-dialog-form__field">
                    <span>Teacher note</span>
                    <textarea
                        rows={4}
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        placeholder="Add private context or follow-up reminder..."
                    />
                </label>
                <div className="hw-dialog-form__actions">
                    <button type="button" className="hw-ws-btn" disabled={busy} onClick={onCancel}>
                        Cancel
                    </button>
                    <button type="submit" className="hw-ws-btn hw-ws-btn--primary" disabled={busy}>
                        {busy ? 'Saving…' : 'Save note'}
                    </button>
                </div>
            </form>
        </NativeDialog>
    );
};

export interface StudentExemptDialogProps {
    readonly open: boolean;
    readonly studentName: string;
    readonly homeworkTitle: string;
    readonly currentlyExempted: boolean;
    readonly busy?: boolean;
    readonly onCancel: () => void;
    readonly onConfirm: (reason: string) => void | Promise<void>;
}

export const StudentExemptDialog: React.FC<StudentExemptDialogProps> = ({
    open,
    studentName,
    homeworkTitle,
    currentlyExempted,
    busy = false,
    onCancel,
    onConfirm,
}) => {
    const [reason, setReason] = useState('');

    useEffect(() => {
        if (open) setReason('');
    }, [open]);

    return (
        <NativeDialog
            opened={open}
            onClose={onCancel}
            title={currentlyExempted ? `Remove exemption for ${studentName}` : `Exempt ${studentName}`}
            size="sm"
            busy={busy}
            className="teacher-modal-dialog"
        >
            <form
                className="hw-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void onConfirm(reason.trim());
                }}
            >
                <p className="hw-dialog-form__sub">
                    {currentlyExempted
                        ? `${studentName} will be included again in completion tracking for "${homeworkTitle}".`
                        : `Exempted students are excluded from completion counts for "${homeworkTitle}".`}
                </p>
                {!currentlyExempted ? (
                    <label className="hw-dialog-form__field">
                        <span>Reason (optional)</span>
                        <textarea
                            rows={3}
                            value={reason}
                            onChange={(event) => setReason(event.target.value)}
                            placeholder="e.g. Excused absence, transfer student..."
                        />
                    </label>
                ) : null}
                <div className="hw-dialog-form__actions">
                    <button type="button" className="hw-ws-btn" disabled={busy} onClick={onCancel}>
                        Cancel
                    </button>
                    <button type="submit" className="hw-ws-btn hw-ws-btn--primary" disabled={busy}>
                        {busy
                            ? 'Updating…'
                            : currentlyExempted
                                ? 'Remove exemption'
                                : 'Exempt student'}
                    </button>
                </div>
            </form>
        </NativeDialog>
    );
};
