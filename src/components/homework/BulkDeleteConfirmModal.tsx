import { useEffect, useId, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { IconAlertTriangle, IconCheck } from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../assignment/NativeDialog';

export interface BulkDeleteConfirmModalProps {
    isOpen: boolean;
    selectedCount: number;
    onClose: () => void;
    onConfirm: () => void;
    ariaLabel?: string;
    title?: string;
    description?: string;
    warningText?: string;
    confirmLabel?: string;
}

const CONFIRM_WORD = 'DELETE';
const SLOTS = CONFIRM_WORD.split('');

export function BulkDeleteConfirmModal({
    isOpen,
    selectedCount,
    onClose,
    onConfirm,
    ariaLabel = 'Confirm bulk homework archive',
    title,
    description,
    warningText,
    confirmLabel,
}: BulkDeleteConfirmModalProps) {
    const inputId = useId();
    const [confirmationText, setConfirmationText] = useState('');
    const slotRefs = useRef<Array<HTMLInputElement | null>>([]);

    useEffect(() => {
        if (isOpen) {
            setConfirmationText('');
        }
    }, [isOpen]);

    const normalized = confirmationText.toUpperCase();
    const canConfirm = normalized === CONFIRM_WORD;
    const chars = SLOTS.map((_, index) => normalized[index] ?? '');

    const updateSlot = (index: number, rawValue: string) => {
        const cleaned = rawValue.replace(/[^a-zA-Z]/g, '').toUpperCase();
        if (cleaned.length > 1) {
            const nextText = cleaned.slice(0, SLOTS.length);
            setConfirmationText(nextText);
            const focusIdx = Math.min(nextText.length, SLOTS.length - 1);
            slotRefs.current[focusIdx]?.focus();
            return;
        }

        const nextChars = [...chars];
        nextChars[index] = cleaned;
        const joined = nextChars.join('').trimEnd();
        setConfirmationText(joined);

        if (cleaned && index < SLOTS.length - 1) {
            slotRefs.current[index + 1]?.focus();
        }
    };

    const handleSlotKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Backspace' && !chars[index] && index > 0) {
            event.preventDefault();
            const nextChars = [...chars];
            nextChars[index - 1] = '';
            setConfirmationText(nextChars.join('').trimEnd());
            slotRefs.current[index - 1]?.focus();
        } else if (event.key === 'ArrowLeft' && index > 0) {
            slotRefs.current[index - 1]?.focus();
        } else if (event.key === 'ArrowRight' && index < SLOTS.length - 1) {
            slotRefs.current[index + 1]?.focus();
        }
    };

    const handleSlotPaste = (event: ClipboardEvent<HTMLInputElement>) => {
        const pasted = event.clipboardData.getData('text').replace(/[^a-zA-Z]/g, '').toUpperCase();
        if (!pasted) return;
        event.preventDefault();
        const nextText = pasted.slice(0, SLOTS.length);
        setConfirmationText(nextText);
    };

    const resolvedTitle = title ?? `Archive ${selectedCount} homework ${selectedCount === 1 ? 'assignment' : 'assignments'}`;
    const resolvedSubtitle =
        description ??
        `Restorable within 30 days (${selectedCount} selected)`;

    return (
        <NativeDialog
            opened={isOpen}
            onClose={onClose}
            title={resolvedTitle}
            subtitle={resolvedSubtitle}
            ariaLabel={ariaLabel}
            icon={
                <span className="assignment-dialog__icon-badge assignment-dialog__icon-badge--danger" aria-hidden="true">
                    <IconAlertTriangle size={17} stroke={1.9} />
                </span>
            }
            size="sm"
            closeOnBackdropClick={false}
            className="teacher-modal-dialog"
            footerEndAligned
            footer={
                <>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--secondary"
                        onClick={onClose}
                        ref={setNativeDialogAutofocus}
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--danger"
                        onClick={onConfirm}
                        disabled={!canConfirm}
                    >
                        {confirmLabel ?? 'Archive selected homework'}
                    </button>
                </>
            }
        >
            <div className="assignment-dialog__alert assignment-dialog__alert--error" role="status">
                <span>
                    {warningText ??
                        'Archived homework is hidden from the default teacher list and will be permanently removed after the trash retention window expires.'}
                </span>
            </div>

            <div className="assignment-dialog__field">
                <label htmlFor={inputId} className="assignment-dialog__label">
                    Type DELETE to confirm
                </label>

                {/* Synchronized accessible input for screen readers / paste / full-word entry */}
                <input
                    id={inputId}
                    type="text"
                    className="assignment-dialog__sr-only"
                    tabIndex={-1}
                    value={confirmationText}
                    onChange={(event) => setConfirmationText(event.target.value.slice(0, SLOTS.length))}
                    aria-label="Type DELETE to confirm"
                />

                {/* TavrixUI Alphabetic OTP Slots collapsing into verified crimson chip */}
                {canConfirm ? (
                    <div className="td-otp-verified" role="status">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                            <IconCheck size={16} stroke={2.2} aria-hidden="true" />
                            DELETE verified
                        </span>
                        <button
                            type="button"
                            className="assignment-dialog__btn assignment-dialog__btn--secondary"
                            style={{ minHeight: '28px', padding: '0 0.65rem', fontSize: '0.75rem' }}
                            onClick={() => {
                                setConfirmationText('');
                                requestAnimationFrame(() => slotRefs.current[0]?.focus());
                            }}
                        >
                            Reset
                        </button>
                    </div>
                ) : (
                    <div className="td-otp-grid" role="group" aria-label="DELETE confirmation letters">
                        {SLOTS.map((placeholder, index) => (
                            <input
                                key={`${placeholder}-${index}`}
                                ref={(el) => {
                                    slotRefs.current[index] = el;
                                }}
                                type="text"
                                inputMode="text"
                                maxLength={SLOTS.length}
                                autoComplete="off"
                                spellCheck={false}
                                aria-label={`Letter ${index + 1} of ${CONFIRM_WORD}`}
                                placeholder={placeholder}
                                value={chars[index]}
                                className={`td-otp-cell${chars[index] ? ' is-filled' : ''}`}
                                onChange={(event) => updateSlot(index, event.target.value)}
                                onKeyDown={(event) => handleSlotKeyDown(index, event)}
                                onPaste={handleSlotPaste}
                            />
                        ))}
                    </div>
                )}
            </div>
        </NativeDialog>
    );
}

export default BulkDeleteConfirmModal;
