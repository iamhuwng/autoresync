import React, { useId } from 'react';
import { IconUserEdit } from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../assignment/NativeDialog';
import './admin-warm-matte.css';

export interface EditFormState {
    displayName: string;
    studentGroup: string;
    status: string;
}

export interface EditUserModalProps {
    opened: boolean;
    onClose: () => void;
    editForm: EditFormState;
    onFormChange: (form: EditFormState) => void;
    onSave: () => void;
    loading?: boolean;
}

export const EditUserModal: React.FC<EditUserModalProps> = ({
    opened,
    onClose,
    editForm,
    onFormChange,
    onSave,
    loading = false,
}) => {
    const formId = useId();
    const displayNameId = useId();
    const studentGroupId = useId();
    const statusId = useId();

    const handleSubmit = (event: React.FormEvent) => {
        event.preventDefault();
        if (!loading) {
            onSave();
        }
    };

    return (
        <NativeDialog
            opened={opened}
            onClose={onClose}
            title="Edit User"
            closeLabel="Close dialog"
            icon={
                <span
                    className="assignment-dialog__icon-badge assignment-dialog__icon-badge--sage"
                    aria-hidden="true"
                >
                    <IconUserEdit size={17} stroke={1.9} />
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
                        disabled={loading}
                    >
                        {loading ? 'Saving...' : 'Save Changes'}
                    </button>
                </>
            }
        >
            <form
                id={formId}
                onSubmit={handleSubmit}
                className="admin-wm-stack"
                style={{ gap: '0.9rem' }}
            >
                <div className="assignment-dialog__field">
                    <label htmlFor={displayNameId} className="assignment-dialog__label">
                        Display Name
                    </label>
                    <input
                        id={displayNameId}
                        ref={setNativeDialogAutofocus}
                        type="text"
                        className="assignment-dialog__input"
                        value={editForm.displayName}
                        onChange={(e) => onFormChange({ ...editForm, displayName: e.target.value })}
                        disabled={loading}
                    />
                </div>

                <div className="assignment-dialog__field">
                    <label htmlFor={studentGroupId} className="assignment-dialog__label">
                        Student Group
                    </label>
                    <input
                        id={studentGroupId}
                        type="text"
                        className="assignment-dialog__input"
                        value={editForm.studentGroup}
                        onChange={(e) => onFormChange({ ...editForm, studentGroup: e.target.value })}
                        disabled={loading}
                    />
                </div>

                <div className="assignment-dialog__field">
                    <label htmlFor={statusId} className="assignment-dialog__label">
                        Status
                    </label>
                    <select
                        id={statusId}
                        className="assignment-dialog__select"
                        value={editForm.status || 'active'}
                        onChange={(e) => onFormChange({ ...editForm, status: e.target.value || 'active' })}
                        disabled={loading}
                    >
                        <option value="active">Active</option>
                        <option value="blocked">Blocked</option>
                    </select>
                </div>
            </form>
        </NativeDialog>
    );
};
