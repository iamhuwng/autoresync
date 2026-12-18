import React, { useEffect, useId, useRef } from 'react';
import './StudentOverlaySurface.css';

export type StudentOverlayVariant = 'dialog' | 'slide-over' | 'bottom-sheet' | 'popover';

export interface StudentOverlaySurfaceProps {
  open: boolean;
  onClose: () => void;
  variant: StudentOverlayVariant;
  title?: string;
  description?: string;
  ariaLabel?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Optional inline positioning style (primarily for `popover`). */
  surfaceStyle?: React.CSSProperties;
  /** Optional ref to the element that triggered the overlay for focus restoration. */
  returnFocusTo?: React.RefObject<HTMLElement | null>;
  /** Optional predicate to skip focus restoration on close (e.g. during route navigation). */
  shouldRestoreFocus?: () => boolean;
  /** Optional CSS selectors treated as inside this popover (for nested/cascading child popovers). */
  ignoreOutsideSelectors?: readonly string[];
  testId?: string;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute('inert') || el.closest('[inert]')) return false;
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  });
}

/**
 * Unified student overlay surface (SH-8, Q147–Q149).
 *
 * Enforces:
 * - Zero underlying page reflow
 * - Escape key dismissal (innermost overlay first)
 * - Focus management & focus restoration on close
 * - Tab focus trapping for modal variants (`dialog`, `slide-over`, `bottom-sheet`)
 * - Safe-area insets and `prefers-reduced-motion`
 */
export const StudentOverlaySurface: React.FC<StudentOverlaySurfaceProps> = ({
  open,
  onClose,
  variant,
  title,
  description,
  ariaLabel,
  children,
  footer,
  surfaceStyle,
  returnFocusTo,
  shouldRestoreFocus,
  ignoreOutsideSelectors,
  testId,
}) => {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const shouldRestoreFocusRef = useRef(shouldRestoreFocus);
  shouldRestoreFocusRef.current = shouldRestoreFocus;
  const titleId = useId();
  const descriptionId = useId();
  const isModal = variant !== 'popover';

  useEffect(() => {
    if (!open) return;

    previousFocusRef.current =
      returnFocusTo?.current ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);

    const surface = surfaceRef.current;
    if (surface) {
      const focusables = getFocusableElements(surface);
      if (focusables.length > 0) {
        focusables[0].focus({ preventScroll: true });
      } else {
        surface.focus({ preventScroll: true });
      }
    }

    return () => {
      if (shouldRestoreFocusRef.current && !shouldRestoreFocusRef.current()) {
        return;
      }
      const target = returnFocusTo?.current ?? previousFocusRef.current;
      if (target && typeof target.focus === 'function' && target.isConnected) {
        target.focus();
      }
    };
  }, [open, returnFocusTo]);

  useEffect(() => {
    if (!open || variant !== 'popover') return;

    const isInsideIgnored = (node: Node): boolean => {
      if (!ignoreOutsideSelectors || ignoreOutsideSelectors.length === 0) return false;
      const el = node instanceof Element ? node : node.parentElement;
      if (!el) return false;
      return ignoreOutsideSelectors.some((sel) => Boolean(el.closest(sel)));
    };

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (surfaceRef.current?.contains(target)) return;
      if (returnFocusTo?.current?.contains(target)) return;
      if (isInsideIgnored(target)) return;
      onClose();
    };

    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const surfaces = document.querySelectorAll('.student-overlay-surface');
        const topmost = surfaces.length > 0 ? surfaces[surfaces.length - 1] : null;
        if (topmost && surfaceRef.current && topmost !== surfaceRef.current) {
          return;
        }
        event.stopPropagation();
        event.preventDefault();
        onClose();
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (surfaceRef.current?.contains(target)) return;
      if (returnFocusTo?.current?.contains(target)) return;
      if (isInsideIgnored(target)) return;
      onClose();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleDocumentKeyDown);
    document.addEventListener('focusin', handleFocusIn);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleDocumentKeyDown);
      document.removeEventListener('focusin', handleFocusIn);
    };
  }, [open, variant, onClose, returnFocusTo, ignoreOutsideSelectors]);

  useEffect(() => {
    if (!open || !isModal) return;

    const handleModalEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const surfaces = document.querySelectorAll('.student-overlay-surface');
      const topmost = surfaces.length > 0 ? surfaces[surfaces.length - 1] : null;
      if (topmost && surfaceRef.current && topmost !== surfaceRef.current) {
        return;
      }
      event.stopPropagation();
      event.preventDefault();
      onClose();
    };

    document.addEventListener('keydown', handleModalEscape);
    return () => {
      document.removeEventListener('keydown', handleModalEscape);
    };
  }, [open, isModal, onClose]);

  if (!open) return null;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      onClose();
      return;
    }

    if (event.key === 'Tab' && isModal && surfaceRef.current) {
      const focusables = getFocusableElements(surfaceRef.current);
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  const surfaceContent = (
    <div
      ref={surfaceRef}
      tabIndex={-1}
      role={isModal ? 'dialog' : 'region'}
      aria-modal={isModal ? true : undefined}
      aria-labelledby={title ? titleId : undefined}
      aria-describedby={description ? descriptionId : undefined}
      aria-label={!title ? ariaLabel : undefined}
      data-testid={testId}
      className={`student-overlay-surface student-overlay-surface--${variant}`}
      style={surfaceStyle}
      onKeyDown={handleKeyDown}
    >
      {variant === 'bottom-sheet' && (
        <div className="student-overlay-sheet-handle" aria-hidden="true" />
      )}

      {(title || isModal) && (
        <div className="student-overlay-header">
          <div style={{ minWidth: 0 }}>
            {title && (
              <h2 id={titleId} className="student-overlay-title">
                {title}
              </h2>
            )}
            {description && (
              <p id={descriptionId} className="student-overlay-description">
                {description}
              </p>
            )}
          </div>
          {isModal && (
            <button
              type="button"
              className="student-overlay-close"
              onClick={onClose}
              aria-label="Close"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>
      )}

      <div className="student-overlay-body">{children}</div>

      {footer && <div className="student-overlay-footer">{footer}</div>}
    </div>
  );

  if (!isModal) {
    return surfaceContent;
  }

  return (
    <div
      className={`student-overlay-backdrop student-overlay-backdrop--${variant}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      {surfaceContent}
    </div>
  );
};
