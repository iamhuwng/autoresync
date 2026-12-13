/**
 * NativeDialog
 *
 * Accessible modal wrapper built on the native <dialog> element:
 * - Opened via showModal() (top layer, focus containment, inert page, Esc handling)
 * - Light-dismiss via closedby="any" + pointerdown/pointerup fallback for browsers
 *   without HTMLDialogElement.prototype.closedBy
 * - Scroll containment via CSS overscroll-behavior on dialog:modal and dialog::backdrop
 */

import React, { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { IconX } from '@tabler/icons-react';
import './AssignmentModals.css';

export interface NativeDialogProps {
    opened: boolean;
    onClose: () => void;
    title: string;
    icon?: React.ReactNode;
    size?: 'sm' | 'md';
    busy?: boolean;
    className?: string;
    children: React.ReactNode;
}

// Let showModal() apply autofocus after it records the current focus.
export function setNativeDialogAutofocus(element: HTMLElement | null) {
    element?.setAttribute('autofocus', '');
}

const isPointerOutsideDialog = (event: PointerEvent, dialog: HTMLDialogElement): boolean => {
    const rect = dialog.getBoundingClientRect();
    return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
    );
};

export const NativeDialog: React.FC<NativeDialogProps> = ({ opened, ...props }) =>
    opened ? <OpenNativeDialog {...props} /> : null;

const OpenNativeDialog: React.FC<Omit<NativeDialogProps, 'opened'>> = ({
    onClose,
    title,
    icon,
    size = 'md',
    busy = false,
    className,
    children,
}) => {
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const titleId = useId();
    const busyRef = useRef(busy);
    busyRef.current = busy;

    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        if (typeof dialog.showModal === 'function') {
            dialog.showModal();
        } else {
            // Fallback for minimal test environments (e.g. jsdom without showModal).
            dialog.setAttribute('open', '');
        }

        return () => {
            // Close while mounted so the browser can restore focus to the invoker.
            if (!dialog.open) return;
            if (typeof dialog.close === 'function') {
                dialog.close();
            } else {
                dialog.removeAttribute('open');
            }
        };
    }, []);

    // Handle native close/cancel and light-dismiss fallback when `closedBy` is unsupported.
    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        const handleCancel = (event: Event) => {
            if (busyRef.current) {
                event.preventDefault();
            }
        };

        const handleClose = () => {
            if (!dialog.isConnected || dialog.open) return;
            dialog.returnValue = '';
            onClose();
        };

        dialog.addEventListener('cancel', handleCancel);
        dialog.addEventListener('close', handleClose);

        const supportsClosedBy =
            typeof HTMLDialogElement !== 'undefined' &&
            'closedBy' in HTMLDialogElement.prototype;

        let pressedOutside = false;
        const handlePointerDown = (event: PointerEvent) => {
            pressedOutside = isPointerOutsideDialog(event, dialog);
        };
        const handlePointerUp = (event: PointerEvent) => {
            if (pressedOutside && !busyRef.current && isPointerOutsideDialog(event, dialog)) {
                if (typeof dialog.close === 'function') {
                    dialog.close();
                } else {
                    dialog.removeAttribute('open');
                    onClose();
                }
            }
            pressedOutside = false;
        };

        if (!supportsClosedBy) {
            dialog.addEventListener('pointerdown', handlePointerDown);
            dialog.addEventListener('pointerup', handlePointerUp);
        }

        return () => {
            dialog.removeEventListener('cancel', handleCancel);
            dialog.removeEventListener('close', handleClose);
            if (!supportsClosedBy) {
                dialog.removeEventListener('pointerdown', handlePointerDown);
                dialog.removeEventListener('pointerup', handlePointerUp);
            }
        };
    }, [onClose]);

    const dialogAttrs = {
        closedby: busy ? 'none' : 'any',
    } as Record<string, unknown>;

    const dialogClassName = [
        'assignment-dialog',
        size === 'sm' ? 'assignment-dialog--sm' : '',
        className || '',
    ].filter(Boolean).join(' ');

    return (
        <dialog
            ref={dialogRef}
            className={dialogClassName}
            aria-labelledby={titleId}
            {...dialogAttrs}
        >
            <div className="assignment-dialog__header">
                <div className="assignment-dialog__title-row">
                    {icon}
                    <h1 id={titleId} className="assignment-dialog__title">
                        {title}
                    </h1>
                </div>
                <button
                    type="button"
                    className="assignment-dialog__close"
                    onClick={() => {
                        if (!busy) onClose();
                    }}
                    disabled={busy}
                    aria-label={`Close ${title}`}
                >
                    <IconX size={18} aria-hidden="true" />
                </button>
            </div>
            <div className="assignment-dialog__body">{children}</div>
        </dialog>
    );
};
