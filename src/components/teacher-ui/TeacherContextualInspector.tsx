import React, { useEffect, useId, useRef, useState } from 'react';
import { IconX } from '@tabler/icons-react';
import { useScreenSize } from '../../core/platform/hooks/useScreenSize';
import './TeacherContextualInspector.css';

const OVERLAY_MAX_WIDTH_PX = 1119;
const WORKSPACE_CONTAINER_SELECTOR = '.teacher-workspace-viewport';
const FOCUSABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isVisibleFocusable(el: HTMLElement): boolean {
    if (el.tabIndex === -1 || el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') {
        return false;
    }
    if (el.closest('[hidden], [inert]')) {
        return false;
    }
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
}

export interface TeacherContextualInspectorProps {
    readonly open: boolean;
    readonly title: string;
    readonly subtitle?: string;
    readonly headerActions?: React.ReactNode;
    readonly footer?: React.ReactNode;
    readonly onClose: () => void;
    readonly children: React.ReactNode;
}

/**
 * Responsive contextual right-side inspector shared across Teacher Archetype 2 & 3 pages:
 * - >= 1120px: push/split column beside the main sheet (non-modal)
 * - 700px–1119px: right-side slide-over overlay with scrim (modal + focus trap + scroll lock)
 * - < 700px: full-screen sheet (modal + focus trap + scroll lock)
 * Observes the `.teacher-workspace-viewport` container inline width to stay synchronized with
 * `@container teacher-workspace (max-width: 1119px)` even inside constrained layouts.
 * Restores focus to the triggering element on close and dismisses on Escape or scrim click.
 */
export const TeacherContextualInspector: React.FC<TeacherContextualInspectorProps> = ({
    open,
    title,
    subtitle,
    headerActions,
    footer,
    onClose,
    children,
}) => {
    const titleId = useId();
    const { width: viewportWidth } = useScreenSize();
    const [containerWidth, setContainerWidth] = useState<number | null>(null);
    const hostRef = useRef<HTMLDivElement | null>(null);
    const panelRef = useRef<HTMLElement | null>(null);
    const closeButtonRef = useRef<HTMLButtonElement | null>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (!open) {
            setContainerWidth(null);
            return;
        }
        const container = hostRef.current?.closest<HTMLElement>(WORKSPACE_CONTAINER_SELECTOR) ?? null;
        if (!container) {
            setContainerWidth(null);
            return;
        }

        const updateFromContainer = (measuredWidth: number) => {
            if (measuredWidth > 0) {
                setContainerWidth(measuredWidth);
            }
        };

        updateFromContainer(container.getBoundingClientRect().width);

        if (typeof ResizeObserver === 'undefined') {
            return;
        }
        const observer = new ResizeObserver((entries) => {
            const nextWidth = entries[0]?.contentRect?.width ?? container.getBoundingClientRect().width;
            updateFromContainer(nextWidth);
        });
        observer.observe(container);
        return () => observer.disconnect();
    }, [open]);

    const effectiveWidth = containerWidth !== null && containerWidth > 0 ? containerWidth : viewportWidth;
    const isOverlay = effectiveWidth <= OVERLAY_MAX_WIDTH_PX;

    useEffect(() => {
        if (!open || !isOverlay) return;
        const container = hostRef.current?.closest<HTMLElement>(WORKSPACE_CONTAINER_SELECTOR) ?? null;
        if (container) {
            container.setAttribute('data-inspector-scroll-lock', 'true');
            return () => {
                container.removeAttribute('data-inspector-scroll-lock');
            };
        }
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.body.style.overflow = previousOverflow;
        };
    }, [open, isOverlay]);

    useEffect(() => {
        if (open) {
            previousFocusRef.current = document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
            closeButtonRef.current?.focus();
            return;
        }
        if (previousFocusRef.current && previousFocusRef.current.isConnected) {
            previousFocusRef.current.focus();
            previousFocusRef.current = null;
        }
    }, [open]);

    useEffect(() => {
        if (!open) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            // Yield Escape and Tab when a top-layer native <dialog> (e.g. TeacherConfirmDialog) is open.
            if (document.querySelector('dialog[open]')) {
                return;
            }

            if (event.key === 'Escape') {
                event.stopPropagation();
                onClose();
                return;
            }

            if (event.key === 'Tab' && isOverlay && panelRef.current) {
                const focusables = Array.from(
                    panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
                ).filter(isVisibleFocusable);

                if (focusables.length === 0) {
                    event.preventDefault();
                    panelRef.current.focus();
                    return;
                }

                const first = focusables[0];
                const last = focusables[focusables.length - 1];
                const active = document.activeElement as HTMLElement | null;

                if (event.shiftKey) {
                    if (!active || active === first || !panelRef.current.contains(active)) {
                        event.preventDefault();
                        last.focus();
                    }
                } else if (!active || active === last || !panelRef.current.contains(active)) {
                    event.preventDefault();
                    first.focus();
                }
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [open, isOverlay, onClose]);

    if (!open) {
        return null;
    }

    return (
        <div
            ref={hostRef}
            className="teacher-inspector-host"
            data-open="true"
            data-overlay={isOverlay ? 'true' : 'false'}
        >
            <div
                className="teacher-inspector-scrim"
                aria-hidden="true"
                onClick={onClose}
            />
            <aside
                ref={panelRef}
                className="teacher-inspector-panel"
                role="dialog"
                aria-modal={isOverlay ? 'true' : 'false'}
                aria-labelledby={titleId}
                tabIndex={-1}
            >
                <header className="teacher-inspector-header">
                    <div className="teacher-inspector-title-wrap">
                        <h2 id={titleId} className="teacher-inspector-title">{title}</h2>
                        {subtitle && <p className="teacher-inspector-subtitle">{subtitle}</p>}
                    </div>
                    <div className="teacher-inspector-header-actions">
                        {headerActions}
                        <button
                            ref={closeButtonRef}
                            type="button"
                            className="teacher-inspector-close"
                            aria-label={`Close ${title}`}
                            onClick={onClose}
                        >
                            <IconX size={16} stroke={1.8} aria-hidden="true" />
                        </button>
                    </div>
                </header>
                <div className="teacher-inspector-body">{children}</div>
                {footer && <footer className="teacher-inspector-footer">{footer}</footer>}
            </aside>
        </div>
    );
};
