import React from 'react';
import { IconPlus } from '@tabler/icons-react';
import './TeacherFloatingAction.css';

export interface TeacherFloatingActionProps {
    readonly label: string;
    readonly icon?: React.ReactNode;
    readonly onClick: () => void;
    readonly hidden?: boolean;
    readonly raised?: boolean;
    readonly disabled?: boolean;
    readonly className?: string;
}

/**
 * Warm-sage floating primary action pill for Teacher Workspace pages.
 * Automatically collapses to a circular 46x46 icon FAB on phone widths (< 700px)
 * and lifts cleanly above `TeacherBulkDock` when `raised` is true.
 */
export const TeacherFloatingAction: React.FC<TeacherFloatingActionProps> = ({
    label,
    icon,
    onClick,
    hidden = false,
    raised = false,
    disabled = false,
    className,
}) => {
    if (hidden) {
        return null;
    }

    const classes = [
        'teacher-floating-action',
        raised ? 'is-raised' : '',
        className,
    ].filter(Boolean).join(' ');

    return (
        <button
            type="button"
            className={classes}
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
        >
            {icon ?? <IconPlus size={17} stroke={2} aria-hidden="true" />}
            <span className="teacher-floating-action__label">{label}</span>
        </button>
    );
};
