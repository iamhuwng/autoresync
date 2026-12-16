import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './TopLayerMenu.css';

export interface TopLayerMenuProps {
    open: boolean;
    triggerEl: HTMLElement | null;
    role: 'menu' | 'listbox';
    ariaLabel: string;
    id?: string;
    className?: string;
    align?: 'start' | 'end';
    onClose: (options?: { restoreFocus?: boolean }) => void;
    children: React.ReactNode;
}

interface MenuPosition {
    top: number;
    left: number;
}

export default function TopLayerMenu({
    open,
    triggerEl,
    role,
    ariaLabel,
    id,
    className = '',
    align = 'start',
    onClose,
    children,
}: TopLayerMenuProps) {
    const menuRef = useRef<HTMLDivElement | null>(null);
    const onCloseRef = useRef(onClose);
    const [pos, setPos] = useState<MenuPosition>({ top: 8, left: 8 });

    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    const updatePosition = useCallback(() => {
        const menuEl = menuRef.current;
        if (!triggerEl || !menuEl || typeof document === 'undefined') {
            return;
        }

        const margin = 8;
        const gap = 6;
        const vw = document.documentElement.clientWidth || 1280;
        const vh = document.documentElement.clientHeight || 800;
        const triggerRect = triggerEl.getBoundingClientRect();
        const menuRect = menuEl.getBoundingClientRect();
        const menuWidth = menuRect.width || 180;
        const menuHeight = Math.min(menuRect.height || 160, Math.max(80, vh - margin * 2));

        const spaceBelow = vh - triggerRect.bottom - margin - gap;
        const spaceAbove = triggerRect.top - margin - gap;

        let top: number;
        if (spaceBelow >= menuHeight || spaceBelow >= spaceAbove) {
            top = Math.min(triggerRect.bottom + gap, Math.max(margin, vh - menuHeight - margin));
        } else {
            top = Math.max(margin, triggerRect.top - menuHeight - gap);
        }

        const rawLeft = align === 'end'
            ? triggerRect.right - menuWidth
            : triggerRect.left;
        const maxLeft = Math.max(margin, vw - menuWidth - margin);
        const left = Math.max(margin, Math.min(rawLeft, maxLeft));

        setPos({
            top: Math.round(top),
            left: Math.round(left),
        });
    }, [align, triggerEl]);

    useLayoutEffect(() => {
        if (!open || !triggerEl) return;
        updatePosition();

        const raf = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame(() => {
                updatePosition();
                const menuEl = menuRef.current;
                if (!menuEl) return;
                const selectedItem = menuEl.querySelector<HTMLElement>(
                    '[role="option"][aria-selected="true"]:not([disabled])',
                );
                const firstItem = selectedItem ?? menuEl.querySelector<HTMLElement>(
                    '[role="menuitem"]:not([disabled]), [role="option"]:not([disabled])',
                );
                firstItem?.focus({ preventScroll: true });
            })
            : null;

        return () => {
            if (raf !== null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(raf);
            }
        };
    }, [open, triggerEl, updatePosition]);

    useEffect(() => {
        if (!open) return;

        const handleMouseDown = (event: MouseEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (menuRef.current?.contains(target)) return;
            if (triggerEl?.contains(target)) return;
            onCloseRef.current({ restoreFocus: false });
        };

        const handleScroll = (event: Event) => {
            const target = event.target as Node | null;
            if (target && menuRef.current?.contains(target)) {
                return;
            }
            onCloseRef.current({ restoreFocus: false });
        };

        const handleResize = () => {
            updatePosition();
        };

        document.addEventListener('mousedown', handleMouseDown);
        document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
        window.addEventListener('resize', handleResize, { passive: true });
        return () => {
            document.removeEventListener('mousedown', handleMouseDown);
            document.removeEventListener('scroll', handleScroll, true);
            window.removeEventListener('resize', handleResize);
        };
    }, [open, triggerEl, updatePosition]);

    const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
        const menuEl = menuRef.current;
        if (!menuEl) return;

        if (event.key === 'Tab') {
            onCloseRef.current({ restoreFocus: false });
            return;
        }

        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onCloseRef.current({ restoreFocus: true });
            return;
        }

        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            return;
        }

        const items = Array.from(
            menuEl.querySelectorAll<HTMLElement>(
                '[role="menuitem"]:not([disabled]), [role="option"]:not([disabled])',
            ),
        );
        if (items.length === 0) return;

        event.preventDefault();
        event.stopPropagation();
        const currentIndex = items.indexOf(document.activeElement as HTMLElement);
        let nextIndex = 0;

        if (event.key === 'Home') {
            nextIndex = 0;
        } else if (event.key === 'End') {
            nextIndex = items.length - 1;
        } else if (event.key === 'ArrowDown') {
            nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
        } else if (event.key === 'ArrowUp') {
            nextIndex = currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length;
        }

        items[nextIndex]?.focus({ preventScroll: true });
    }, []);

    if (!open || !triggerEl) {
        return null;
    }

    const menuNode = (
        <div
            ref={menuRef}
            id={id}
            role={role}
            aria-label={ariaLabel}
            className={`wgp-top-layer-menu ${className}`.trim()}
            onKeyDown={handleKeyDown}
            onClick={(event) => event.stopPropagation()}
            style={{
                position: 'fixed',
                top: pos.top,
                left: pos.left,
                maxHeight: 'calc(100dvh - 16px)',
                overflow: 'auto',
            }}
        >
            {children}
        </div>
    );

    const portalRoot = typeof document !== 'undefined' ? document.body : null;
    return portalRoot ? createPortal(menuNode, portalRoot) : menuNode;
}
