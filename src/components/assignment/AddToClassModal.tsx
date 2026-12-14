/**
 * AddToClassModal Component
 *
 * Warm-matte LisV2 native <dialog> modal for enrolling a student into one of
 * the teacher's classes. Pairs TavrixUI interactive selectable class cards and
 * student avatar identity with a synchronized accessible <select> control.
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import { IconSchool, IconAlertCircle } from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from './NativeDialog';

export interface AddToClassModalProps {
    opened: boolean;
    onClose: () => void;
    student: {
        uid: string;
        displayName: string;
        email: string;
    } | null;
    classes: Array<{ value: string; label: string }>;
    /** Optional list of class IDs the student is already actively enrolled in. */
    enrolledClassIds?: string[];
    onConfirm: (classId: string) => Promise<void>;
}

function getInitials(name: string, email: string): string {
    const source = (name || email || 'S').trim();
    const parts = source.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
        return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return source.slice(0, 2).toUpperCase();
}

export const AddToClassModal: React.FC<AddToClassModalProps> = ({
    opened,
    onClose,
    student,
    classes,
    enrolledClassIds = [],
    onConfirm,
}) => {
    const selectId = useId();
    const formId = useId();
    const [selectedClass, setSelectedClass] = useState<string>('');
    const [loading, setLoading] = useState(false);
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
            setLoading(false);
        }
    }, [opened, student?.uid]);

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!selectedClass || !student) return;

        setLoading(true);
        setError(null);

        try {
            await onConfirm(selectedClass);
            onClose();
        } catch (err) {
            console.error('Error in add to class modal:', err);
            setError(err instanceof Error ? err.message : 'Failed to add student to class');
            setLoading(false);
        }
    };

    const showCards = classes.length > 0 && classes.length <= 8;

    return (
        <NativeDialog
            opened={opened}
            onClose={onClose}
            title="Add Student to Class"
            icon={
                <span className="assignment-dialog__icon-badge assignment-dialog__icon-badge--sage" aria-hidden="true">
                    <IconSchool size={17} stroke={1.9} />
                </span>
            }
            size="sm"
            busy={loading}
            footerEndAligned
            footer={
                <>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--secondary"
                        onClick={onClose}
                        disabled={loading}
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        form={formId}
                        className="assignment-dialog__btn assignment-dialog__btn--primary"
                        disabled={!selectedClass || loading}
                    >
                        {loading ? 'Adding...' : 'Add to Class'}
                    </button>
                </>
            }
        >
            <form id={formId} onSubmit={handleSubmit} className="assignment-dialog__field" style={{ gap: '0.85rem' }}>
                {student && (
                    <div className="td-person-strip">
                        <span className="td-avatar" aria-hidden="true">
                            {getInitials(student.displayName, student.email)}
                        </span>
                        <div className="td-person-strip__meta">
                            <span className="td-person-strip__name">
                                {student.displayName || student.email}
                            </span>
                            {student.displayName && student.email ? (
                                <span className="td-person-strip__sub">{student.email}</span>
                            ) : null}
                        </div>
                    </div>
                )}

                {error && (
                    <div className="assignment-dialog__alert assignment-dialog__alert--error" role="alert">
                        <IconAlertCircle size={16} className="assignment-dialog__alert-icon" aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                {classes.length === 0 ? (
                    <p className="assignment-dialog__empty-hint">
                        You do not have any active classes yet. Create a class from the Classes tab first.
                    </p>
                ) : (
                    <div className="assignment-dialog__field">
                        <label
                            htmlFor={selectId}
                            className="assignment-dialog__label"
                        >
                            Select Class
                        </label>

                        {showCards ? (
                            <div className="td-card-list" role="group" aria-label="Available classes">
                                {classes.map((cls, index) => {
                                    const alreadyEnrolled = enrolledSet.has(cls.value);
                                    const isSelected = selectedClass === cls.value;
                                    const isFirstSelectable =
                                        !alreadyEnrolled &&
                                        classes.findIndex((item) => !enrolledSet.has(item.value)) === index;

                                    return (
                                        <button
                                            key={cls.value}
                                            type="button"
                                            className={`td-card-row${isSelected ? ' is-selected' : ''}`}
                                            disabled={loading || alreadyEnrolled}
                                            aria-pressed={isSelected}
                                            ref={isFirstSelectable ? setNativeDialogAutofocus : undefined}
                                            onClick={() => {
                                                setSelectedClass(cls.value);
                                                if (error) setError(null);
                                            }}
                                        >
                                            <span className="td-card-row__title">{cls.label}</span>
                                            <span
                                                className={`td-card-row__badge${isSelected ? ' td-card-row__badge--sage' : ''}`}
                                            >
                                                {alreadyEnrolled
                                                    ? 'Already enrolled'
                                                    : isSelected
                                                        ? 'Selected'
                                                        : 'Available'}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        ) : null}

                        <select
                            id={selectId}
                            className={showCards ? 'assignment-dialog__sr-only' : 'assignment-dialog__select'}
                            tabIndex={showCards ? -1 : undefined}
                            value={selectedClass}
                            onChange={(e) => {
                                setSelectedClass(e.target.value);
                                if (error) setError(null);
                            }}
                            disabled={loading || availableCount === 0}
                            ref={!showCards ? setNativeDialogAutofocus : undefined}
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
            </form>
        </NativeDialog>
    );
};
