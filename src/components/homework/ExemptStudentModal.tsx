/**
 * ExemptStudentModal — Warm-matte LisV2 native <dialog> modal for exempting a student
 * from a homework assignment, featuring 1-tap quick reasons + optional custom note.
 */

import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { IconUserOff } from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../assignment/NativeDialog';

export interface ExemptStudentModalProps {
    isOpen: boolean;
    studentName: string;
    onClose: () => void;
    onConfirm: (reason: string) => void;
}

const QUICK_REASONS = [
    'Medical absence',
    'Transfer student',
    'Modified curriculum',
    'Completed in class',
] as const;

export default function ExemptStudentModal({
    isOpen,
    studentName,
    onClose,
    onConfirm,
}: ExemptStudentModalProps) {
    const formId = useId();
    const reasonInputId = useId();
    const [reason, setReason] = useState('');

    useEffect(() => {
        if (isOpen) {
            setReason('');
        }
    }, [isOpen, studentName]);

    const handleConfirm = useCallback(
        (event?: FormEvent) => {
            event?.preventDefault();
            onConfirm(reason.trim());
        },
        [onConfirm, reason]
    );

    return (
        <NativeDialog
            opened={isOpen}
            onClose={onClose}
            title="Exempt Student"
            subtitle={studentName}
            icon={
                <span className="assignment-dialog__icon-badge assignment-dialog__icon-badge--warm" aria-hidden="true">
                    <IconUserOff size={17} stroke={1.9} />
                </span>
            }
            size="sm"
            className="teacher-modal-dialog"
            footerEndAligned
            footer={
                <>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--secondary"
                        onClick={onClose}
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        form={formId}
                        className="assignment-dialog__btn assignment-dialog__btn--primary"
                    >
                        Exempt Student
                    </button>
                </>
            }
        >
            <form id={formId} onSubmit={handleConfirm} className="assignment-dialog__field" style={{ gap: '0.85rem' }}>
                <div className="assignment-dialog__alert assignment-dialog__alert--warning" role="status">
                    <span>
                        Exempted students are excluded from completion rate calculations.
                        Their status will show as &ldquo;Exempted&rdquo; in the submission table.
                    </span>
                </div>

                <div className="assignment-dialog__field">
                    <span className="assignment-dialog__label">Quick reason (optional)</span>
                    <div className="td-reason-grid" role="group" aria-label="Quick exemption reasons">
                        {QUICK_REASONS.map((preset) => {
                            const active = reason.trim() === preset;
                            return (
                                <button
                                    key={preset}
                                    type="button"
                                    className={`td-reason-btn${active ? ' is-active' : ''}`}
                                    aria-pressed={active}
                                    onClick={() => setReason(active ? '' : preset)}
                                >
                                    {preset}
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="assignment-dialog__field">
                    <label htmlFor={reasonInputId} className="assignment-dialog__label">
                        Reason (optional)
                    </label>
                    <textarea
                        id={reasonInputId}
                        className="assignment-dialog__textarea"
                        ref={setNativeDialogAutofocus}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        placeholder="e.g. Medical absence, transfer student, modified curriculum…"
                        rows={3}
                    />
                </div>
            </form>
        </NativeDialog>
    );
}
