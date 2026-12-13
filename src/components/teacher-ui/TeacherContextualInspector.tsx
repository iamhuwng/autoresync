import React, { useEffect, useId, useRef } from 'react';
import { IconX } from '@tabler/icons-react';
import './TeacherContextualInspector.css';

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
 * - >= 1120px: push/split column beside the main sheet
 * - 700px–1119px: right-side slide-over overlay with scrim
 * - < 700px: full-screen sheet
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
    const closeButtonRef = useRef<HTMLButtonElement | null>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);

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
            if (event.key === 'Escape') {
                event.stopPropagation();
                onClose();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [open, onClose]);

    if (!open) {
        return null;
    }

    return (
        <div className="teacher-inspector-host" data-open="true">
            <div
                className="teacher-inspector-scrim"
                aria-hidden="true"
                onClick={onClose}
            />
            <aside
                className="teacher-inspector-panel"
                role="dialog"
                aria-modal="false"
                aria-labelledby={titleId}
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
