import React, { useCallback, useEffect, useId, useState } from 'react';
import { IconAlertCircle } from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../../components/assignment/NativeDialog';
import { classManager } from '../../services/classManager';
import { toast } from '../../components/modern/ToastNotification';
import type { CreateClassRequest } from '../../types/class.types';
import '../../components/teacher-ui/TeacherConfirmDialog.css';

export interface CreateClassDialogProps {
    readonly open: boolean;
    readonly userId?: string;
    readonly onClose: () => void;
    readonly onCreated: (created?: { classId?: string; classCode?: string }) => void;
}

export const CreateClassDialog: React.FC<CreateClassDialogProps> = ({
    open,
    userId,
    onClose,
    onCreated,
}) => {
    const nameId = useId();
    const descId = useId();
    const maxId = useId();

    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [maxStudents, setMaxStudents] = useState<number>(50);
    const [allowLateJoin, setAllowLateJoin] = useState(true);
    const [requireEmail, setRequireEmail] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const reset = useCallback(() => {
        setName('');
        setDescription('');
        setMaxStudents(50);
        setAllowLateJoin(true);
        setRequireEmail(false);
        setError(null);
    }, []);

    useEffect(() => {
        if (!open) {
            reset();
        }
    }, [open, reset]);

    const handleClose = useCallback(() => {
        if (busy) return;
        reset();
        onClose();
    }, [busy, onClose, reset]);

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setError(null);

        const trimmedName = name.trim();
        if (trimmedName.length < 3) {
            setError('Class name must be at least 3 characters.');
            return;
        }
        if (!Number.isFinite(maxStudents) || !Number.isInteger(maxStudents) || maxStudents < 1 || maxStudents > 200) {
            setError('Max students must be a whole number between 1 and 200.');
            return;
        }
        if (!userId) {
            setError('Teacher authentication is required to create a class.');
            return;
        }

        setBusy(true);
        try {
            const request: CreateClassRequest = {
                name: trimmedName,
                description: description.trim() || undefined,
                settings: {
                    allowLateJoin,
                    requireEmail,
                    maxStudents,
                },
            };

            const result = await classManager.createClass(request, userId);
            if (!result.success) {
                const message = result.error || 'Could not create class.';
                setError(message);
                toast.error(message);
                return;
            }

            const codeSuffix = result.classCode ? ` (code ${result.classCode})` : '';
            toast.success(`Created class "${trimmedName}"${codeSuffix}.`);
            reset();
            onCreated({ classId: result.classId, classCode: result.classCode });
            onClose();
        } catch (err) {
            const message = err instanceof Error && err.message ? err.message : 'An unexpected error occurred while creating the class.';
            setError(message);
            toast.error(message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <NativeDialog
            opened={open}
            onClose={handleClose}
            title="Create New Class"
            size="md"
            busy={busy}
            className="teacher-modal-dialog"
        >
            <form className="tc-create-form" onSubmit={handleSubmit} noValidate>
                {error && (
                    <div className="tc-dialog-alert" role="alert">
                        <IconAlertCircle size={15} stroke={1.8} aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                <div className="tc-field">
                    <label htmlFor={nameId}>Class Name *</label>
                    <input
                        id={nameId}
                        type="text"
                        placeholder="e.g., IELTS 6.5 Evening"
                        value={name}
                        disabled={busy}
                        ref={setNativeDialogAutofocus}
                        onChange={(event) => {
                            setName(event.currentTarget.value);
                            if (error) setError(null);
                        }}
                        required
                    />
                </div>

                <div className="tc-field">
                    <label htmlFor={descId}>Description (Optional)</label>
                    <textarea
                        id={descId}
                        rows={3}
                        placeholder="Course focus, schedule, or cohort notes"
                        value={description}
                        disabled={busy}
                        onChange={(event) => setDescription(event.currentTarget.value)}
                    />
                </div>

                <div className="tc-field tc-field--compact">
                    <label htmlFor={maxId}>Max Students (1–200)</label>
                    <input
                        id={maxId}
                        type="number"
                        min={1}
                        max={200}
                        step={1}
                        value={Number.isNaN(maxStudents) ? '' : maxStudents}
                        disabled={busy}
                        onChange={(event) => {
                            const raw = event.currentTarget.value;
                            setMaxStudents(raw === '' ? Number.NaN : Number(raw));
                            if (error) setError(null);
                        }}
                    />
                </div>

                <div className="tc-toggle-group">
                    <label className="tc-toggle-row">
                        <input
                            type="checkbox"
                            checked={allowLateJoin}
                            disabled={busy}
                            onChange={(event) => setAllowLateJoin(event.currentTarget.checked)}
                        />
                        <span>
                            <strong>Allow late join</strong>
                            <small>Students can join after assignments have started.</small>
                        </span>
                    </label>
                    <label className="tc-toggle-row">
                        <input
                            type="checkbox"
                            checked={requireEmail}
                            disabled={busy}
                            onChange={(event) => setRequireEmail(event.currentTarget.checked)}
                        />
                        <span>
                            <strong>Require email</strong>
                            <small>Students must have an email address to join.</small>
                        </span>
                    </label>
                </div>

                <div className="teacher-confirm-dialog__actions">
                    <button
                        type="button"
                        className="teacher-confirm-dialog__btn"
                        disabled={busy}
                        onClick={handleClose}
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        className="teacher-confirm-dialog__btn is-primary"
                        disabled={busy}
                    >
                        {busy ? 'Creating...' : 'Create Class'}
                    </button>
                </div>
            </form>
        </NativeDialog>
    );
};
