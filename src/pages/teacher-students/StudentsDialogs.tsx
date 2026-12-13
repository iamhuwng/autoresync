import React, { useEffect, useId, useMemo, useState } from 'react';
import { IconAlertCircle, IconArrowUpRight } from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../../components/assignment/NativeDialog';
import type { TeacherClassWithMembers } from '../../services/classManager';
import type { SelectOptionItem } from '../../hooks/admin/useTeacherStudentRoster';
import type { UserProfile } from '../../services/userService';
import { getStudentDisplayName } from './studentPresentation';

const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export interface StudentsRequestModalProps {
    readonly opened: boolean;
    readonly initialEmail?: string;
    readonly pendingEmails: Set<string>;
    readonly onClose: () => void;
    readonly onSubmit: (email: string) => Promise<void>;
}

export const StudentsRequestModal: React.FC<StudentsRequestModalProps> = ({
    opened,
    initialEmail = '',
    pendingEmails,
    onClose,
    onSubmit,
}) => {
    const emailId = useId();
    const [email, setEmail] = useState(initialEmail);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (opened) {
            setEmail(initialEmail);
            setError(null);
            setBusy(false);
        }
    }, [opened, initialEmail]);

    const normalized = email.trim().toLowerCase();
    const hasDuplicatePending = normalized.length > 0 && pendingEmails.has(normalized);

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        setError(null);

        if (!normalized) {
            setError('Please enter a student email address.');
            return;
        }
        if (!isValidEmail(normalized)) {
            setError('Please enter a valid email address.');
            return;
        }
        if (hasDuplicatePending) {
            setError('A request for this student email is already pending.');
            return;
        }

        setBusy(true);
        try {
            await onSubmit(normalized);
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not submit student request.');
            setBusy(false);
        }
    };

    return (
        <NativeDialog
            opened={opened}
            onClose={onClose}
            title="Request Student"
            busy={busy}
            className="teacher-modal-dialog"
        >
            <form onSubmit={handleSubmit} noValidate className="ts-dialog-form">
                <p className="ts-dialog-copy">
                    Enter the email address of an existing student account to request teacher oversight. An administrator reviews pending requests.
                </p>

                {error && (
                    <div className="ts-dialog-alert ts-dialog-alert--error" role="alert">
                        <IconAlertCircle size={15} stroke={1.8} aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                {!error && hasDuplicatePending && (
                    <div className="ts-dialog-alert ts-dialog-alert--warning" role="status">
                        <IconAlertCircle size={15} stroke={1.8} aria-hidden="true" />
                        <span>A request for {normalized} is already pending review.</span>
                    </div>
                )}

                <div className="ts-dialog-field">
                    <label htmlFor={emailId}>Student Email</label>
                    <input
                        id={emailId}
                        type="email"
                        placeholder="student@example.com"
                        value={email}
                        onChange={(event) => {
                            setEmail(event.currentTarget.value);
                            if (error) setError(null);
                        }}
                        disabled={busy}
                        autoComplete="email"
                        ref={setNativeDialogAutofocus}
                        required
                    />
                </div>

                <div className="teacher-confirm-dialog__actions">
                    <button
                        type="button"
                        className="teacher-confirm-dialog__btn"
                        onClick={onClose}
                        disabled={busy}
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        className="teacher-confirm-dialog__btn is-primary"
                        disabled={!normalized || hasDuplicatePending || busy}
                    >
                        {busy ? 'Sending...' : 'Send Request'}
                    </button>
                </div>
            </form>
        </NativeDialog>
    );
};

export interface StudentsAddToClassModalProps {
    readonly opened: boolean;
    readonly student: UserProfile | null;
    readonly classes: SelectOptionItem[];
    readonly enrolledClassIds: string[];
    readonly onClose: () => void;
    readonly onConfirm: (classId: string) => Promise<void>;
}

export const StudentsAddToClassModal: React.FC<StudentsAddToClassModalProps> = ({
    opened,
    student,
    classes,
    enrolledClassIds,
    onClose,
    onConfirm,
}) => {
    const selectId = useId();
    const [selectedClass, setSelectedClass] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const enrolledSet = useMemo(() => new Set(enrolledClassIds), [enrolledClassIds]);
    const availableCount = useMemo(
        () => classes.filter((cls) => !enrolledSet.has(cls.value)).length,
        [classes, enrolledSet]
    );

    useEffect(() => {
        if (opened) {
            setSelectedClass('');
            setError(null);
            setBusy(false);
        }
    }, [opened, student?.uid]);

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!selectedClass || !student) return;
        setBusy(true);
        setError(null);

        try {
            await onConfirm(selectedClass);
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not add student to class.');
            setBusy(false);
        }
    };

    const studentName = student ? getStudentDisplayName(student) : 'this student';

    return (
        <NativeDialog
            opened={opened}
            onClose={onClose}
            title="Add Student to Class"
            size="sm"
            busy={busy}
            className="teacher-modal-dialog"
        >
            <form onSubmit={handleSubmit} className="ts-dialog-form">
                <p className="ts-dialog-copy">
                    Add <strong>{studentName}</strong> to one of your active classes.
                </p>

                {error && (
                    <div className="ts-dialog-alert ts-dialog-alert--error" role="alert">
                        <IconAlertCircle size={15} stroke={1.8} aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                {classes.length === 0 ? (
                    <p className="ts-dialog-empty-hint">
                        You do not have any active classes yet. Create a class from Classes first.
                    </p>
                ) : (
                    <div className="ts-dialog-field">
                        <label htmlFor={selectId}>Select Class</label>
                        <select
                            id={selectId}
                            value={selectedClass}
                            onChange={(event) => {
                                setSelectedClass(event.target.value);
                                if (error) setError(null);
                            }}
                            disabled={busy || availableCount === 0}
                            ref={setNativeDialogAutofocus}
                            required
                        >
                            <option value="">
                                {availableCount === 0
                                    ? 'Already enrolled in all active classes'
                                    : 'Choose a class'}
                            </option>
                            {classes.map((cls) => {
                                const alreadyEnrolled = enrolledSet.has(cls.value);
                                return (
                                    <option
                                        key={cls.value}
                                        value={cls.value}
                                        disabled={alreadyEnrolled}
                                    >
                                        {alreadyEnrolled ? `${cls.label} (Already enrolled)` : cls.label}
                                    </option>
                                );
                            })}
                        </select>
                    </div>
                )}

                <div className="teacher-confirm-dialog__actions">
                    <button
                        type="button"
                        className="teacher-confirm-dialog__btn"
                        onClick={onClose}
                        disabled={busy}
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        className="teacher-confirm-dialog__btn is-primary"
                        disabled={!selectedClass || busy}
                    >
                        {busy ? 'Adding...' : 'Add to Class'}
                    </button>
                </div>
            </form>
        </NativeDialog>
    );
};

export interface StudentsClassJoinChooserModalProps {
    readonly opened: boolean;
    readonly classes: TeacherClassWithMembers[];
    readonly onClose: () => void;
    readonly onOpenClass: (classId: string) => void;
}

export const StudentsClassJoinChooserModal: React.FC<StudentsClassJoinChooserModalProps> = ({
    opened,
    classes,
    onClose,
    onOpenClass,
}) => (
    <NativeDialog
        opened={opened}
        onClose={onClose}
        title="Class join requests"
        size="sm"
        className="teacher-modal-dialog"
    >
        <div className="ts-dialog-form">
            <p className="ts-dialog-copy">
                Review student-initiated join requests inside each class.
            </p>
            <div className="ts-class-join-list">
                {classes.map((cls) => (
                    <div key={cls.id} className="ts-class-join-item">
                        <span>
                            <strong>{cls.name}</strong>
                            <small>
                                {cls.pendingRequestCount}{' '}
                                {cls.pendingRequestCount === 1 ? 'student waiting' : 'students waiting'}
                            </small>
                        </span>
                        <button
                            type="button"
                            className="teacher-confirm-dialog__btn"
                            onClick={() => {
                                onClose();
                                onOpenClass(cls.id);
                            }}
                        >
                            <span>Open Class</span>
                            <IconArrowUpRight size={14} stroke={1.8} aria-hidden="true" />
                        </button>
                    </div>
                ))}
            </div>
        </div>
    </NativeDialog>
);
