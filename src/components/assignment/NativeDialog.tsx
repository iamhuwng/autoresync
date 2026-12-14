/**
 * NativeDialog
 *
 * Canonical accessible modal wrapper for Teacher & shared surfaces, built on the
 * native <dialog> element (TavrixUI Dialog + AlertDialog mechanics):
 * - Opened via showModal() (top layer, focus containment, inert page, Esc handling)
 * - Light-dismiss via closedby="any" | "closerequest" | "none" + pointerdown/pointerup
 *   fallback for browsers without HTMLDialogElement.prototype.closedBy (Safari)
 * - Scroll containment via CSS overscroll-behavior on dialog:modal and dialog::backdrop
 * - Sticky header, optional pinned headerSlot/footer, and independently scrollable body
 */

import React, { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { IconX } from '@tabler/icons-react';
import './AssignmentModals.css';

export interface NativeDialogProps {
    opened: boolean;
    onClose: () => void;
    title: string;
    subtitle?: React.ReactNode;
    icon?: React.ReactNode;
    headerBadges?: React.ReactNode;
    headerSlot?: React.ReactNode;
    footer?: React.ReactNode;
    footerClassName?: string;
    footerEndAligned?: boolean;
    flushBody?: boolean;
    size?: 'sm' | 'md' | 'lg' | 'xl';
    busy?: boolean;
    closeOnBackdropClick?: boolean;
    ariaLabel?: string;
    closeLabel?: string;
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
    subtitle,
    icon,
    headerBadges,
    headerSlot,
    footer,
    footerClassName,
    footerEndAligned = false,
    flushBody = false,
    size = 'md',
    busy = false,
    closeOnBackdropClick = true,
    ariaLabel,
    closeLabel,
    className,
    children,
}) => {
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const titleId = useId();
    const busyRef = useRef(busy);
    busyRef.current = busy;
    const closeOnBackdropRef = useRef(closeOnBackdropClick);
    closeOnBackdropRef.current = closeOnBackdropClick;

    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        if (typeof dialog.showModal === 'function') {
            if (!dialog.open) {
                dialog.showModal();
            }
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
            if (
                pressedOutside &&
                !busyRef.current &&
                closeOnBackdropRef.current &&
                isPointerOutsideDialog(event, dialog)
            ) {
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

    const closedByValue = busy
        ? 'none'
        : closeOnBackdropClick
            ? 'any'
            : 'closerequest';

    const dialogAttrs = {
        closedby: closedByValue,
    } as Record<string, unknown>;

    const sizeClass =
        size === 'sm'
            ? 'assignment-dialog--sm'
            : size === 'lg'
                ? 'assignment-dialog--lg'
                : size === 'xl'
                    ? 'assignment-dialog--xl'
                    : '';

    const dialogClassName = [
        'assignment-dialog',
        sizeClass,
        className || '',
    ].filter(Boolean).join(' ');

    return (
        <dialog
            ref={dialogRef}
            className={dialogClassName}
            aria-labelledby={ariaLabel ? undefined : titleId}
            aria-label={ariaLabel}
            {...dialogAttrs}
        >
            <div className="assignment-dialog__header">
                <div className="assignment-dialog__header-main">
                    <div className="assignment-dialog__title-row">
                        {icon}
                        <h1 id={titleId} className="assignment-dialog__title">
                            {title}
                        </h1>
                        {headerBadges}
                    </div>
                    {subtitle ? (
                        <div className="assignment-dialog__subtitle">{subtitle}</div>
                    ) : null}
                </div>
                <button
                    type="button"
                    className="assignment-dialog__close"
                    onClick={() => {
                        if (!busy) onClose();
                    }}
                    disabled={busy}
                    aria-label={closeLabel ?? `Close ${title}`}
                >
                    <IconX size={18} aria-hidden="true" />
                </button>
            </div>
            {headerSlot ? (
                <div className="assignment-dialog__header-slot">{headerSlot}</div>
            ) : null}
            <div
                className={`assignment-dialog__body${flushBody ? ' assignment-dialog__body--flush' : ''}`}
            >
                {children}
            </div>
            {footer ? (
                <div
                    className={[
                        'assignment-dialog__footer-bar',
                        footerEndAligned ? 'assignment-dialog__footer-bar--end' : '',
                        footerClassName || '',
                    ].filter(Boolean).join(' ')}
                >
                    {footer}
                </div>
            ) : null}
        </dialog>
    );
};
