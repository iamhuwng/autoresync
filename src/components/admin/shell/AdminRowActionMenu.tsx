import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconDotsVertical } from '@tabler/icons-react';
import './AdminRowActionMenu.css';

export interface AdminRowActionItem {
    readonly id: string;
    readonly label: string;
    readonly icon?: React.ReactNode;
    readonly tone?: 'default' | 'accent' | 'danger';
    readonly disabled?: boolean;
    readonly dividerBefore?: boolean;
    readonly onSelect: () => void;
}

export interface AdminRowActionsProps {
    readonly children: React.ReactNode;
    readonly className?: string;
}

/**
 * Right-aligned inline action strip for Admin ledger rows.
 * Stops click propagation so inline quick actions never accidentally trigger row selection.
 */
export const AdminRowActions: React.FC<AdminRowActionsProps> = ({ children, className }) => (
    <div
        className={className ? `admin-row-actions ${className}` : 'admin-row-actions'}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
    >
        {children}
    </div>
);

export interface AdminRowQuickButtonProps {
    readonly label: string;
    readonly icon?: React.ReactNode;
    readonly tone?: 'default' | 'accent' | 'danger';
    readonly disabled?: boolean;
    readonly title?: string;
    readonly ariaLabel?: string;
    readonly onClick: () => void;
}

export const AdminRowQuickButton: React.FC<AdminRowQuickButtonProps> = ({
    label,
    icon,
    tone = 'default',
    disabled = false,
    title,
    ariaLabel,
    onClick,
}) => (
    <button
        type="button"
        className={`admin-row-quick-btn admin-row-quick-btn--${tone}`}
        disabled={disabled}
        title={title ?? label}
        aria-label={ariaLabel}
        onClick={(event) => {
            event.stopPropagation();
            onClick();
        }}
    >
        {icon}
        <span>{label}</span>
    </button>
);

export interface AdminRowActionMenuProps {
    readonly label: string;
    readonly items: readonly AdminRowActionItem[];
    readonly disabled?: boolean;
}

interface FloatingPosition {
    readonly top: number;
    readonly left: number;
}

function supportsNativePopover(): boolean {
    return (
        typeof HTMLElement !== 'undefined' &&
        Object.prototype.hasOwnProperty.call(HTMLElement.prototype, 'popover')
    );
}

function supportsCssAnchorArea(): boolean {
    return (
        typeof CSS !== 'undefined' &&
        typeof CSS.supports === 'function' &&
        CSS.supports('position-area: block-end')
    );
}

/**
 * Viewport-aware row overflow popover revealing a button group of secondary/destructive actions.
 * - Uses native `popover="auto"` + `@supports (position-area: block-end)` CSS Anchor Positioning
 *   when supported so panels flip automatically at viewport edges in the top layer.
 * - Falls back to `getBoundingClientRect()` viewport-clamped fixed positioning (auto-flipping above
 *   when near the viewport bottom) when anchor positioning or Popover API is unavailable.
 */
export const AdminRowActionMenu: React.FC<AdminRowActionMenuProps> = ({
    label,
    items,
    disabled = false,
}) => {
    const rawId = useId();
    const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
    const popoverId = `admin-row-popover-${safeId}`;
    const anchorToken = `--admin-row-anchor-${safeId}`;

    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);

    const nativePopover = supportsNativePopover();
    const nativeAnchor = nativePopover && supportsCssAnchorArea();

    const [open, setOpen] = useState(false);
    const [coords, setCoords] = useState<FloatingPosition | null>(null);

    const computeFallbackCoords = useCallback(() => {
        const trigger = triggerRef.current;
        if (!trigger) return;
        const rect = trigger.getBoundingClientRect();
        const panelWidth = panelRef.current?.offsetWidth || 216;
        const panelHeight = panelRef.current?.offsetHeight || Math.min(items.length * 40 + 16, 280);
        const gutter = 8;

        const spaceBelow = window.innerHeight - rect.bottom;
        const openAbove = spaceBelow < panelHeight + gutter && rect.top > panelHeight + gutter;
        const top = openAbove
            ? Math.max(gutter, rect.top - panelHeight - 6)
            : Math.min(window.innerHeight - panelHeight - gutter, rect.bottom + 6);
        const left = Math.min(
            Math.max(gutter, rect.right - panelWidth),
            Math.max(gutter, window.innerWidth - panelWidth - gutter),
        );
        setCoords({ top, left });
    }, [items.length]);

    const closeMenu = useCallback(
        (restoreFocus = false) => {
            if (nativePopover && panelRef.current) {
                try {
                    const el = panelRef.current as HTMLDivElement & {
                        hidePopover?: () => void;
                        matches?: (sel: string) => boolean;
                    };
                    if (el.matches?.(':popover-open')) {
                        el.hidePopover?.();
                    }
                } catch {
                    // Popover already closed
                }
            }
            setOpen(false);
            if (restoreFocus) {
                triggerRef.current?.focus();
            }
        },
        [nativePopover],
    );

    useEffect(() => {
        if (!nativePopover) return undefined;
        const panel = panelRef.current;
        if (!panel) return undefined;

        const handleToggle = (event: Event) => {
            const toggleEvent = event as Event & { newState?: string };
            const isNowOpen = toggleEvent.newState === 'open';
            setOpen(isNowOpen);
            if (isNowOpen && !nativeAnchor) {
                computeFallbackCoords();
            }
        };

        panel.addEventListener('toggle', handleToggle);
        return () => panel.removeEventListener('toggle', handleToggle);
    }, [nativePopover, nativeAnchor, computeFallbackCoords]);

    useLayoutEffect(() => {
        if (!open || nativeAnchor) return;
        computeFallbackCoords();
    }, [open, nativeAnchor, computeFallbackCoords]);

    useEffect(() => {
        if (!open || nativePopover) return undefined;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeMenu(true);
            }
        };

        const handlePointerDown = (event: MouseEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) {
                return;
            }
            closeMenu(false);
        };

        const handleViewportChange = () => {
            computeFallbackCoords();
        };

        document.addEventListener('keydown', handleKeyDown, true);
        document.addEventListener('mousedown', handlePointerDown, true);
        window.addEventListener('resize', handleViewportChange);
        window.addEventListener('scroll', handleViewportChange, true);
        return () => {
            document.removeEventListener('keydown', handleKeyDown, true);
            document.removeEventListener('mousedown', handlePointerDown, true);
            window.removeEventListener('resize', handleViewportChange);
            window.removeEventListener('scroll', handleViewportChange, true);
        };
    }, [open, nativePopover, closeMenu, computeFallbackCoords]);

    if (items.length === 0) {
        return null;
    }

    const handleTriggerClick = (event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        if (nativePopover && panelRef.current) {
            const el = panelRef.current as HTMLDivElement & {
                togglePopover?: () => void;
            };
            if (typeof el.togglePopover === 'function') {
                el.togglePopover();
                return;
            }
        }
        setOpen((prev) => !prev);
    };

    const actionButtons = (
        <>
            {items.map((item) => (
                <React.Fragment key={item.id}>
                    {item.dividerBefore && <hr className="admin-row-popover__divider" aria-hidden="true" />}
                    <button
                        type="button"
                        className={`admin-row-popover__item admin-row-popover__item--${item.tone ?? 'default'}`}
                        disabled={item.disabled}
                        onClick={(event) => {
                            event.stopPropagation();
                            closeMenu(false);
                            item.onSelect();
                        }}
                    >
                        {item.icon && (
                            <span className="admin-row-popover__icon" aria-hidden="true">
                                {item.icon}
                            </span>
                        )}
                        <span>{item.label}</span>
                    </button>
                </React.Fragment>
            ))}
        </>
    );

    const triggerStyle = nativeAnchor
        ? ({ anchorName: anchorToken } as React.CSSProperties)
        : undefined;

    const nativePanelStyle: React.CSSProperties | undefined = nativeAnchor
        ? ({ positionAnchor: anchorToken } as React.CSSProperties)
        : coords
          ? { top: `${coords.top}px`, left: `${coords.left}px` }
          : undefined;

    return (
        <span className="admin-row-menu-wrap" onClick={(event) => event.stopPropagation()}>
            <button
                ref={triggerRef}
                type="button"
                className="admin-row-menu-trigger"
                style={triggerStyle}
                disabled={disabled}
                aria-label={label}
                aria-expanded={open}
                title={label}
                onClick={handleTriggerClick}
            >
                <IconDotsVertical size={16} stroke={1.9} aria-hidden="true" />
            </button>

            {nativePopover ? (
                <div
                    ref={panelRef}
                    id={popoverId}
                    {...({ popover: 'auto' } as Record<string, string>)}
                    className={`admin-row-popover${nativeAnchor ? ' admin-row-popover--anchored' : ' admin-row-popover--fixed'}`}
                    style={nativePanelStyle}
                    aria-label={label}
                >
                    {actionButtons}
                </div>
            ) : (
                open &&
                typeof document !== 'undefined' &&
                createPortal(
                    <div
                        ref={panelRef}
                        id={popoverId}
                        className="admin-row-popover admin-row-popover--fallback"
                        style={
                            coords
                                ? { top: `${coords.top}px`, left: `${coords.left}px` }
                                : { top: 0, left: 0 }
                        }
                        aria-label={label}
                        onClick={(event) => event.stopPropagation()}
                    >
                        {actionButtons}
                    </div>,
                    document.body,
                )
            )}
        </span>
    );
};
