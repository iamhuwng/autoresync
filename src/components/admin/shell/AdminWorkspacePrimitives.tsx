import React, { useEffect, useRef } from 'react';
import {
    IconAlertCircle,
    IconAlertTriangle,
    IconCircleCheck,
    IconCircleDot,
    IconInfoCircle,
    IconRefresh,
} from '@tabler/icons-react';
import '../../../styles/admin-workspace.css';

/* ── AdminPageHeader ──────────────────────────────────────────────────────── */

export interface AdminPageHeaderProps {
    readonly title: string;
    readonly meta?: React.ReactNode;
    readonly actions?: React.ReactNode;
    readonly className?: string;
}

/**
 * Editorial Warm-Matte Admin page header: regular-weight Georgia <h1>,
 * optional concise metadata (e.g. ICT clock or status pill), and action slot.
 * Intentionally omits orientation subtitle prose per DESIGN.md.
 */
export const AdminPageHeader: React.FC<AdminPageHeaderProps> = ({
    title,
    meta,
    actions,
    className,
}) => {
    const classes = ['admin-page-header', className].filter(Boolean).join(' ');
    return (
        <header className={classes}>
            <div className="admin-page-header__lead">
                <h1 className="admin-page-header__title">{title}</h1>
                {meta ? <div className="admin-page-header__meta">{meta}</div> : null}
            </div>
            {actions ? <div className="admin-page-header__actions">{actions}</div> : null}
        </header>
    );
};

/* ── AdminUnderlineTabs ───────────────────────────────────────────────────── */

export interface AdminUnderlineTabItem<T extends string = string> {
    readonly id: T;
    readonly label: string;
    readonly icon?: React.ReactNode;
    readonly count?: number;
    readonly countTestId?: string;
}

export interface AdminUnderlineTabsProps<T extends string = string> {
    readonly items: readonly AdminUnderlineTabItem<T>[];
    readonly activeId: T;
    readonly onChange: (id: T) => void;
    readonly ariaLabel: string;
    readonly className?: string;
}

/**
 * Single-row horizontal scrollable underline tabs with roving keyboard
 * navigation (ArrowLeft, ArrowRight, Home, End), `aria-selected` border
 * underline indicator, and zero `aria-controls` clutter.
 */
export function AdminUnderlineTabs<T extends string = string>({
    items,
    activeId,
    onChange,
    ariaLabel,
    className,
}: AdminUnderlineTabsProps<T>): React.ReactElement {
    const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const classes = ['admin-underline-tabs', className].filter(Boolean).join(' ');

    useEffect(() => {
        const activeIndex = items.findIndex((item) => item.id === activeId);
        if (activeIndex < 0) return;
        tabRefs.current[activeIndex]?.scrollIntoView({
            block: 'nearest',
            inline: 'nearest',
        });
    }, [activeId, items]);

    const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
        if (items.length === 0) return;

        let nextIndex = -1;
        if (event.key === 'ArrowRight') {
            nextIndex = (currentIndex + 1) % items.length;
        } else if (event.key === 'ArrowLeft') {
            nextIndex = (currentIndex - 1 + items.length) % items.length;
        } else if (event.key === 'Home') {
            nextIndex = 0;
        } else if (event.key === 'End') {
            nextIndex = items.length - 1;
        } else {
            return;
        }

        event.preventDefault();
        const nextItem = items[nextIndex];
        if (!nextItem) return;
        onChange(nextItem.id);
        tabRefs.current[nextIndex]?.focus();
    };

    return (
        <div className={classes} role="tablist" aria-label={ariaLabel}>
            {items.map((item, index) => {
                const isActive = item.id === activeId;
                return (
                    <button
                        key={item.id}
                        ref={(node) => {
                            tabRefs.current[index] = node;
                        }}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        tabIndex={isActive ? 0 : -1}
                        className="admin-underline-tabs__tab"
                        onClick={() => onChange(item.id)}
                        onKeyDown={(event) => handleKeyDown(event, index)}
                    >
                        {item.icon}
                        <span>{item.label}</span>
                        {typeof item.count === 'number' && (
                            <span
                                className="admin-underline-tabs__count"
                                data-testid={item.countTestId}
                            >
                                {item.count}
                            </span>
                        )}
                    </button>
                );
            })}
        </div>
    );
}

/* ── AdminStatusPill ──────────────────────────────────────────────────────── */

export type AdminStatusTone = 'healthy' | 'warning' | 'danger' | 'neutral' | 'info';

export interface AdminStatusPillProps {
    readonly tone: AdminStatusTone;
    readonly label: string;
    readonly icon?: React.ReactNode;
    readonly className?: string;
}

function renderDefaultStatusIcon(tone: AdminStatusTone): React.ReactNode {
    switch (tone) {
        case 'healthy':
            return <IconCircleCheck size={14} stroke={1.9} className="admin-status-pill__icon" aria-hidden="true" />;
        case 'warning':
            return <IconAlertTriangle size={14} stroke={1.9} className="admin-status-pill__icon" aria-hidden="true" />;
        case 'danger':
            return <IconAlertCircle size={14} stroke={1.9} className="admin-status-pill__icon" aria-hidden="true" />;
        case 'info':
            return <IconInfoCircle size={14} stroke={1.9} className="admin-status-pill__icon" aria-hidden="true" />;
        case 'neutral':
            return <IconCircleDot size={14} stroke={1.9} className="admin-status-pill__icon" aria-hidden="true" />;
    }
}

/**
 * Status pill that always pairs color fill with an explicit icon and text label.
 */
export const AdminStatusPill: React.FC<AdminStatusPillProps> = ({
    tone,
    label,
    icon,
    className,
}) => {
    const classes = ['admin-status-pill', `admin-status-pill--${tone}`, className]
        .filter(Boolean)
        .join(' ');
    return (
        <span className={classes}>
            {icon ?? renderDefaultStatusIcon(tone)}
            <span>{label}</span>
        </span>
    );
};

/* ── AdminLedgerTable ─────────────────────────────────────────────────────── */

export interface AdminLedgerTableProps {
    readonly label: string;
    readonly children: React.ReactNode;
    readonly maxHeight?: string;
    readonly className?: string;
}

/**
 * Keyboard-scrollable ledger table region with sticky thead support.
 */
export const AdminLedgerTable: React.FC<AdminLedgerTableProps> = ({
    label,
    children,
    maxHeight,
    className,
}) => {
    const classes = ['admin-ledger-table-wrap', className].filter(Boolean).join(' ');
    return (
        <div
            tabIndex={0}
            role="region"
            aria-label={label}
            className={classes}
            style={maxHeight ? { maxBlockSize: maxHeight } : undefined}
        >
            {children}
        </div>
    );
};

/* ── AdminStateBlock ──────────────────────────────────────────────────────── */

export type AdminStateVariant = 'loading' | 'empty' | 'error' | 'partial';

export interface AdminStateBlockProps {
    readonly variant: AdminStateVariant;
    readonly title: string;
    readonly detail?: string;
    readonly actionLabel?: string;
    readonly onRetry?: () => void;
    readonly onAction?: () => void;
    readonly secondaryActionLabel?: string;
    readonly onSecondaryAction?: () => void;
    readonly compact?: boolean;
    readonly className?: string;
}

/**
 * Honest state feedback panel for loading, empty, error, and partial states.
 * Uses `role="status"` for loading/empty and `role="alert"` for error/partial.
 */
export const AdminStateBlock: React.FC<AdminStateBlockProps> = ({
    variant,
    title,
    detail,
    actionLabel,
    onRetry,
    onAction,
    secondaryActionLabel,
    onSecondaryAction,
    compact = false,
    className,
}) => {
    const role = variant === 'error' || variant === 'partial' ? 'alert' : 'status';
    const ariaLive = variant === 'error' ? 'assertive' : 'polite';
    const primaryHandler = onRetry ?? onAction;
    const primaryLabel = actionLabel ?? (onRetry ? 'Retry' : undefined);

    const classes = [
        'admin-state-block',
        `admin-state-block--${variant}`,
        compact ? 'is-compact' : '',
        className,
    ]
        .filter(Boolean)
        .join(' ');

    return (
        <div className={classes} role={role} aria-live={ariaLive}>
            <div className="admin-state-block__content">
                {variant === 'loading' && (
                    <span className="admin-state-block__spinner" aria-hidden="true" />
                )}
                {variant === 'error' && (
                    <IconAlertCircle size={16} stroke={1.85} className="admin-state-block__icon" aria-hidden="true" />
                )}
                {variant === 'partial' && (
                    <IconAlertTriangle size={16} stroke={1.85} className="admin-state-block__icon" aria-hidden="true" />
                )}
                <div className="admin-state-block__copy">
                    <p className="admin-state-block__title">{title}</p>
                    {detail && <p className="admin-state-block__detail">{detail}</p>}
                </div>
            </div>

            {(primaryHandler || onSecondaryAction) && (
                <div className="admin-state-block__actions">
                    {primaryHandler && primaryLabel && (
                        <button
                            type="button"
                            className="admin-state-block__btn is-primary"
                            onClick={primaryHandler}
                        >
                            {(variant === 'error' || onRetry) && (
                                <IconRefresh size={14} stroke={1.85} aria-hidden="true" />
                            )}
                            <span>{primaryLabel}</span>
                        </button>
                    )}
                    {onSecondaryAction && secondaryActionLabel && (
                        <button
                            type="button"
                            className="admin-state-block__btn"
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
