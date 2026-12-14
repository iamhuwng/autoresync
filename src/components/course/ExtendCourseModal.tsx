import React, { useCallback, useEffect, useId, useState } from 'react';
import { NativeDialog } from '../assignment/NativeDialog';
import { toast } from '../modern/ToastNotification';
import '../teacher-ui/TeacherConfirmDialog.css';
import './ClassCourseModals.css';
import { extendCourseDuration } from '../../services/enrollmentManager';

interface ExtendCourseModalProps {
    opened: boolean;
    onClose: () => void;
    classCourseId: string | null;
    onSuccess: () => void;
}

type DurationUnit = 'days' | 'months' | 'years';

export const ExtendCourseModal: React.FC<ExtendCourseModalProps> = ({
    opened,
    onClose,
    classCourseId,
    onSuccess,
}) => {
    const durationId = useId();
    const unitId = useId();

    const [submitting, setSubmitting] = useState(false);
    const [durationValue, setDurationValue] = useState<number>(30);
    const [durationUnit, setDurationUnit] = useState<DurationUnit>('days');
    const [validationError, setValidationError] = useState<string | null>(null);

    const reset = useCallback(() => {
        setDurationValue(30);
        setDurationUnit('days');
        setValidationError(null);
    }, []);

    useEffect(() => {
        if (!opened) {
            reset();
        }
    }, [opened, reset]);

    const handleClose = useCallback(() => {
        if (submitting) return;
        reset();
        onClose();
    }, [onClose, reset, submitting]);

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!Number.isFinite(durationValue) || !Number.isInteger(durationValue) || durationValue <= 0) {
            setValidationError('Duration must be a positive whole number.');
            return;
        }
        if (!classCourseId) return;

        setValidationError(null);
        setSubmitting(true);
        try {
            const result = await extendCourseDuration(classCourseId, {
                value: durationValue,
                unit: durationUnit,
            });
            if (result.success) {
                toast.success('Course access extended.');
                onSuccess();
                reset();
                onClose();
            } else {
                toast.error(result.error || 'Failed to extend course access.');
            }
        } catch (error) {
            console.error('Error extending duration:', error);
            toast.error('An unexpected error occurred while extending access.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <NativeDialog
            opened={opened}
            onClose={handleClose}
            title="Extend Course Access"
            size="sm"
            busy={submitting}
            className="teacher-modal-dialog"
        >
            <div className="class-course-modal">
                <form onSubmit={handleSubmit} noValidate className="class-course-modal__form">
                    <div className="class-course-modal__fields">
                        <div className="class-course-modal__field">
                            <label htmlFor={durationId}>Extend by</label>
                            <input
                                id={durationId}
                                className="class-course-modal__input"
                                type="number"
                                min={1}
                                step={1}
                                value={Number.isNaN(durationValue) ? '' : durationValue}
                                disabled={submitting}
                                onChange={(event) => {
                                    const raw = event.currentTarget.value;
                                    setDurationValue(raw === '' ? Number.NaN : Number(raw));
                                    if (validationError) setValidationError(null);
                                }}
                            />
                        </div>
                        <div className="class-course-modal__field">
                            <label htmlFor={unitId}>Unit</label>
                            <select
                                id={unitId}
                                className="class-course-modal__select"
                                value={durationUnit}
                                disabled={submitting}
                                onChange={(event) => setDurationUnit(event.currentTarget.value as DurationUnit)}
                            >
                                <option value="days">Days</option>
                                <option value="months">Months</option>
                                <option value="years">Years</option>
                            </select>
                        </div>
                    </div>

                    {validationError && (
                        <div className="class-course-modal__error" role="alert">
                            {validationError}
                        </div>
                    )}

                    <div className="teacher-confirm-dialog__actions">
                        <button
                            type="button"
                            className="teacher-confirm-dialog__btn"
                            onClick={handleClose}
                            disabled={submitting}
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="teacher-confirm-dialog__btn is-primary"
                            disabled={submitting || !classCourseId}
                        >
                            {submitting ? 'Extending...' : 'Extend'}
                        </button>
                    </div>
                </form>
            </div>
        </NativeDialog>
    );
};
