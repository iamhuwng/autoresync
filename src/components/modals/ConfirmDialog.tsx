import React from 'react';
import { IconAlertTriangle } from '@tabler/icons-react';
import { useUIStore } from '../../store/ui.store';
import { NativeDialog, setNativeDialogAutofocus } from '../assignment/NativeDialog';

/**
 * ConfirmDialog Component
 * Global confirmation modal listening to ui.store, built on native <dialog>
 * (NativeDialog) with warm-matte LisV2 styling, Escape handling, and focus restoration.
 */
export const ConfirmDialog: React.FC = () => {
    const showConfirmDialog = useUIStore((state) => state.showConfirmDialog);
    const confirmDialogConfig = useUIStore((state) => state.confirmDialogConfig);
    const hideConfirm = useUIStore((state) => state.hideConfirm);

    if (!showConfirmDialog || !confirmDialogConfig) {
        return null;
    }

    const { title, message, onConfirm, onCancel, confirmText, cancelText } = confirmDialogConfig;

    const handleConfirm = () => {
        onConfirm();
        hideConfirm();
    };

    const handleCancel = () => {
        if (onCancel) {
            onCancel();
        }
        hideConfirm();
    };

    return (
        <NativeDialog
            opened={showConfirmDialog}
            onClose={handleCancel}
            title={title}
            icon={
                <span className="assignment-dialog__icon-badge assignment-dialog__icon-badge--warm" aria-hidden="true">
                    <IconAlertTriangle size={17} stroke={1.9} />
                </span>
            }
            size="sm"
            closeOnBackdropClick={false}
            footerEndAligned
            footer={
                <>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--secondary"
                        onClick={handleCancel}
                        ref={setNativeDialogAutofocus}
                    >
                        {cancelText || 'Cancel'}
                    </button>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--warning"
                        onClick={handleConfirm}
                    >
                        {confirmText || 'Confirm'}
                    </button>
                </>
            }
        >
            <p className="assignment-dialog__text">{message}</p>
        </NativeDialog>
    );
};
