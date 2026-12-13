import React from 'react';
import { NativeDialog } from '../assignment/NativeDialog';
import './TeacherConfirmDialog.css';

export interface TeacherConfirmDialogProps {
    readonly open: boolean;
    readonly title: string;
    readonly message: string;
    readonly confirmLabel?: string;
    readonly cancelLabel?: string;
    readonly tone?: 'default' | 'danger';
    readonly busy?: boolean;
    readonly onConfirm: () => void | Promise<void>;
    readonly onCancel: () => void;
    readonly children?: React.ReactNode;
}

/**
 * Shared native <dialog> confirmation modal for Teacher Workspace surfaces.
 * Retires window.confirm() and window.alert() with warm editorial styling.
 */
export const TeacherConfirmDialog: React.FC<TeacherConfirmDialogProps> = ({
    open,
    title,
    message,
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    tone = 'default',
    busy = false,
    onConfirm,
    onCancel,
    children,
}) => {
    return (
        <NativeDialog
            opened={open}
            onClose={onCancel}
            title={title}
            size="sm"
            busy={busy}
            className="teacher-modal-dialog"
        >
            <div className="teacher-confirm-dialog">
                <p className="teacher-confirm-dialog__message">{message}</p>
                {children}
                <div className="teacher-confirm-dialog__actions">
                    <button
                        type="button"
                        className="teacher-confirm-dialog__btn"
                        disabled={busy}
                        onClick={onCancel}
                    >
                        {cancelLabel}
                    </button>
                    <button
                        type="button"
                        className={`teacher-confirm-dialog__btn ${tone === 'danger' ? 'is-danger' : 'is-primary'}`}
                        disabled={busy}
                        onClick={() => void onConfirm()}
                    >
                        {confirmLabel}
                    </button>
                </div>
            </div>
        </NativeDialog>
    );
};
