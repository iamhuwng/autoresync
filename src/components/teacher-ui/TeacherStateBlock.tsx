import React from 'react';
import { IconAlertTriangle, IconRefresh } from '@tabler/icons-react';
import './TeacherStateBlock.css';

export type TeacherStateVariant = 'loading' | 'empty' | 'partial' | 'error';

export interface TeacherStateBlockProps {
    readonly variant: TeacherStateVariant;
    readonly title: string;
    readonly detail?: string;
    readonly actionLabel?: string;
    readonly onAction?: () => void;
    readonly secondaryActionLabel?: string;
    readonly onSecondaryAction?: () => void;
    readonly compact?: boolean;
}

/**
 * Unified warm-token state feedback block for Teacher Workspace pages.
 * Retires oversized legacy purple spinners and ad-hoc inline error divs.
 */
export const TeacherStateBlock: React.FC<TeacherStateBlockProps> = ({
    variant,
    title,
    detail,
    actionLabel,
    onAction,
    secondaryActionLabel,
    onSecondaryAction,
    compact = false,
}) => {
    const role = variant === 'error' || variant === 'partial' ? 'alert' : 'status';
    const ariaLive = variant === 'error' ? 'assertive' : 'polite';

    return (
        <div
            className={`teacher-state-block teacher-state-block--${variant}${compact ? ' is-compact' : ''}`}
            role={role}
            aria-live={ariaLive}
        >
            <div className="teacher-state-block__content">
                {variant === 'loading' && (
                    <span className="teacher-state-block__spinner" aria-hidden="true" />
                )}
                {(variant === 'error' || variant === 'partial') && (
                    <IconAlertTriangle size={16} stroke={1.8} className="teacher-state-block__icon" aria-hidden="true" />
                )}
                <div className="teacher-state-block__copy">
                    <p className="teacher-state-block__title">{title}</p>
                    {detail && <p className="teacher-state-block__detail">{detail}</p>}
                </div>
            </div>
            {(onAction || onSecondaryAction) && (
                <div className="teacher-state-block__actions">
                    {onAction && actionLabel && (
                        <button
                            type="button"
                            className="teacher-state-block__btn is-primary"
                            onClick={onAction}
                        >
                            {variant === 'error' && <IconRefresh size={14} stroke={1.8} aria-hidden="true" />}
                            <span>{actionLabel}</span>
                        </button>
                    )}
                    {onSecondaryAction && secondaryActionLabel && (
                        <button
                            type="button"
                            className="teacher-state-block__btn"
                            onClick={onSecondaryAction}
                        >
                            {secondaryActionLabel}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
};
