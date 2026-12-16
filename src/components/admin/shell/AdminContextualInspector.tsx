import React, { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { IconArrowLeft, IconX } from '@tabler/icons-react';
import { setNativeDialogAutofocus } from '../../assignment/NativeDialog';
import './AdminContextualInspector.css';

export interface AdminContextualInspectorProps {
    readonly open: boolean;
    readonly title: string;
    readonly subtitle?: string;
    readonly backLabel?: string;
    readonly onBack?: () => void;
    readonly headerActions?: React.ReactNode;
    readonly footer?: React.ReactNode;
    readonly onClose: () => void;
    readonly children: React.ReactNode;
}

/**
 * Right-side slide-over drawer built on native `<dialog>` (`showModal()` + `closedby="any"`):
 * - Renders in the browser top layer at every viewport width (never trapped by container queries
 *   or pushed below tall ledger tables).
 * - Native Escape, top-layer stacking for nested Tier-1/Tier-2 confirmation dialogs, focus
 *   containment, and automatic focus restoration to the invoking trigger on close.
 * - Includes pointerdown/pointerup outside-rect fallback for Safari where `closedby` is absent.
 */
export const AdminContextualInspector: React.FC<AdminContextualInspectorProps> = ({
    open,
    ...props
}) => (open ? <OpenAdminContextualInspector {...props} /> : null);

const OpenAdminContextualInspector: React.FC<Omit<AdminContextualInspectorProps, 'open'>> = ({
    title,
    subtitle,
    backLabel,
    onBack,
    headerActions,
    footer,
    onClose,
    children,
}) => {
    const titleId = useId();
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const onCloseRef = useRef(onClose);
    const closingFromCleanupRef = useRef(false);

    onCloseRef.current = onClose;

    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        if (!dialog.open) {
            if (typeof dialog.showModal === 'function') {
                dialog.showModal();
            } else {
                dialog.setAttribute('open', '');
            }
        }

        return () => {
            if (!dialog.open) return;
            closingFromCleanupRef.current = true;
            if (typeof dialog.close === 'function') {
                dialog.close();
            } else {
                dialog.removeAttribute('open');
            }
            closingFromCleanupRef.current = false;
        };
    }, []);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return undefined;

        const handleClose = () => {
            if (closingFromCleanupRef.current || !dialog.isConnected || dialog.open) return;
            onCloseRef.current();
        };

        dialog.addEventListener('close', handleClose);

        // Safari fallback for closedby="any": require both pointerdown & pointerup outside dialog rect
        const supportsClosedBy =
            typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
        if (supportsClosedBy) {
            return () => {
                dialog.removeEventListener('close', handleClose);
            };
        }

        let pressedOutside = false;
        const isOutside = (event: PointerEvent) => {
            const rect = dialog.getBoundingClientRect();
            return (
                event.clientX < rect.left ||
                event.clientX > rect.right ||
                event.clientY < rect.top ||
                event.clientY > rect.bottom
            );
        };

        const handlePointerDown = (event: PointerEvent) => {
            if (!dialog.open) return;
            pressedOutside = isOutside(event);
        };

        const handlePointerUp = (event: PointerEvent) => {
            if (!dialog.open) return;
            if (pressedOutside && isOutside(event)) {
                if (typeof dialog.close === 'function') {
                    dialog.close();
                } else {
                    dialog.removeAttribute('open');
                    onCloseRef.current();
                }
            }
            pressedOutside = false;
        };

        dialog.addEventListener('pointerdown', handlePointerDown);
        dialog.addEventListener('pointerup', handlePointerUp);
        return () => {
            dialog.removeEventListener('close', handleClose);
            dialog.removeEventListener('pointerdown', handlePointerDown);
            dialog.removeEventListener('pointerup', handlePointerUp);
        };
    }, []);

    return (
        <dialog
            ref={dialogRef}
            className="admin-inspector-dialog"
            aria-labelledby={titleId}
            {...({ closedby: 'any' } as Record<string, string>)}
        >
            <div className="admin-inspector-panel">
                <header className="admin-inspector-header">
                    <div className="admin-inspector-title-wrap">
                        {onBack && (
                            <button
                                type="button"
                                className="admin-inspector-back"
                                onClick={onBack}
                            >
                                <IconArrowLeft size={14} stroke={1.8} aria-hidden="true" />
                                <span>{backLabel || 'Back'}</span>
                            </button>
                        )}
                        <h2 id={titleId} className="admin-inspector-title">
                            {title}
                        </h2>
                        {subtitle && <p className="admin-inspector-subtitle">{subtitle}</p>}
                    </div>
                    <div className="admin-inspector-header-actions">
                        {headerActions}
                        <button
                            ref={setNativeDialogAutofocus}
                            type="button"
                            className="admin-inspector-close"
                            aria-label={`Close ${title}`}
                            onClick={onClose}
                        >
                            <IconX size={16} stroke={1.8} aria-hidden="true" />
                        </button>
                    </div>
                </header>
                <div className="admin-inspector-body">{children}</div>
                {footer && <footer className="admin-inspector-footer">{footer}</footer>}
            </div>
        </dialog>
    );
};
