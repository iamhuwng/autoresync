import React from 'react';
import './TeacherBulkDock.css';

export interface TeacherBulkDockAction {
    readonly id: string;
    readonly label: string;
    readonly onClick: () => void;
    readonly tone?: 'default' | 'primary' | 'danger';
    readonly disabled?: boolean;
}

export interface TeacherBulkDockProps {
    readonly selectedCount: number;
    readonly itemLabelSingular?: string;
    readonly itemLabelPlural?: string;
    readonly actions: readonly TeacherBulkDockAction[];
    readonly onClear: () => void;
    readonly clearLabel?: string;
    readonly ariaLabel?: string;
}

/**
 * Zero-space floating dark-sage bulk action dock for Teacher Workspace ledgers.
 * Renders only when `selectedCount > 0` without shifting page layout.
 */
export const TeacherBulkDock: React.FC<TeacherBulkDockProps> = ({
    selectedCount,
    itemLabelSingular = 'item',
    itemLabelPlural = 'items',
    actions,
    onClear,
    clearLabel = 'Clear',
    ariaLabel = 'Bulk actions',
}) => {
    if (selectedCount <= 0) {
        return null;
    }

    const unit = selectedCount === 1 ? itemLabelSingular : itemLabelPlural;

    return (
        <div className="teacher-bulk-dock" role="region" aria-label={ariaLabel}>
            <span className="teacher-bulk-dock__count">
                <strong>{selectedCount}</strong> {unit} selected
            </span>
            <div className="teacher-bulk-dock__actions">
                {actions.map((action) => (
                    <button
                        key={action.id}
                        type="button"
                        disabled={action.disabled}
                        className={[
                            'teacher-bulk-dock__btn',
                            action.tone === 'primary' ? 'is-primary' : '',
                            action.tone === 'danger' ? 'is-danger' : '',
                        ].filter(Boolean).join(' ')}
                        onClick={action.onClick}
                    >
                        {action.label}
                    </button>
                ))}
                <button
                    type="button"
                    className="teacher-bulk-dock__btn"
                    onClick={onClear}
                >
                    {clearLabel}
                </button>
            </div>
        </div>
    );
};
