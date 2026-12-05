import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './HomeworkModalShell.css';

// Module-level stack of currently mounted modal shells so Escape, Tab trapping,
// and stacked-dialog isolation (aria-hidden + inert) only leave the topmost shell active.
interface ModalStackEntry {
  id: string;
  overlayEl: HTMLDivElement | null;
}

const activeModalStack: ModalStackEntry[] = [];

function syncModalStackIsolation(): void {
  const topIndex = activeModalStack.length - 1;
  activeModalStack.forEach((entry, index) => {
    const el = entry.overlayEl;
    if (!el) return;
    const isTop = index === topIndex;
    if (isTop) {
      el.removeAttribute('aria-hidden');
      if ('inert' in el) el.inert = false;
    } else {
      el.setAttribute('aria-hidden', 'true');
      if ('inert' in el) el.inert = true;
    }
  });
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isVisibleFocusableElement(el: HTMLElement): boolean {
  if (el.closest('[hidden]')) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  // jsdom has no layout boxes. The style and hidden checks still provide a
  // useful visibility signal there while browsers use the real client rect.
  if (el.getClientRects().length > 0) return true;
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
}

export interface HomeworkModalStep {
  readonly id: string;
  readonly label: string;
  readonly status: 'upcoming' | 'active' | 'completed';
}

export interface HomeworkModalShellProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly disabledClose?: boolean;
  readonly closeOnBackdropClick?: boolean;
  readonly title: string;
  readonly subtitle?: ReactNode;
  readonly headerBadges?: ReactNode;
  readonly size?: 'md' | 'lg' | 'xl';
  readonly flushBody?: boolean;
  readonly overlayClassName?: string;
  readonly modalClassName?: string;
  readonly zIndex?: number;
  readonly usePortal?: boolean;
  readonly ariaLabel?: string;
  readonly steps?: readonly HomeworkModalStep[];
  readonly onStepClick?: (stepId: string) => void;
  readonly banner?: ReactNode;
  readonly footer?: ReactNode;
  readonly footerEndAligned?: boolean;
  readonly children: ReactNode;
}

export function HomeworkModalShell({
  isOpen,
  onClose,
  disabledClose = false,
  closeOnBackdropClick = true,
  title,
  subtitle,
  headerBadges,
  size = 'lg',
  flushBody = false,
  overlayClassName,
  modalClassName,
  zIndex,
  usePortal = false,
  ariaLabel,
  steps,
  onStepClick,
  banner,
  footer,
  footerEndAligned = false,
  children,
}: HomeworkModalShellProps) {
  const titleId = useId();
  const instanceId = useId();
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const pointerDownOnOverlayRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Register on topmost dialog stack and manage initial focus + focus restoration + stacked isolation
  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const entry: ModalStackEntry = { id: instanceId, overlayEl: overlayRef.current };
    activeModalStack.push(entry);
    syncModalStackIsolation();

    // Move focus inside dialog if focus is not already inside it
    const dialogNode = dialogRef.current;
    if (dialogNode && !dialogNode.contains(document.activeElement)) {
      dialogNode.focus({ preventScroll: true });
    }

    return () => {
      const idx = activeModalStack.findIndex((item) => item.id === instanceId);
      if (idx !== -1) activeModalStack.splice(idx, 1);
      if (entry.overlayEl) {
        entry.overlayEl.removeAttribute('aria-hidden');
        if ('inert' in entry.overlayEl) entry.overlayEl.inert = false;
      }
      syncModalStackIsolation();
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [instanceId, isOpen]);

  // Topmost-only Escape + Tab focus trap
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (activeModalStack[activeModalStack.length - 1]?.id !== instanceId) {
        return;
      }

      if (event.key === 'Escape' && !disabledClose) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key === 'Tab') {
        const dialogNode = dialogRef.current;
        if (!dialogNode) return;
        const focusables = Array.from(
          dialogNode.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => isVisibleFocusableElement(el) || el === document.activeElement);

        if (focusables.length === 0) {
          event.preventDefault();
          dialogNode.focus();
          return;
        }

        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const current = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!current || current === first || !dialogNode.contains(current)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!current || current === last || !dialogNode.contains(current)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [disabledClose, instanceId, isOpen]);

  if (!isOpen) return null;

  const overlayClasses = ['hw-modal-overlay', 'hw-shell-overlay', overlayClassName]
    .filter(Boolean)
    .join(' ');
  const modalClasses = ['hw-modal', 'hw-shell-modal', `hw-modal--${size}`, modalClassName]
    .filter(Boolean)
    .join(' ');

  const content = (
    <div
      ref={overlayRef}
      className={overlayClasses}
      style={zIndex ? { zIndex } : undefined}
      onPointerDown={(event) => {
        pointerDownOnOverlayRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const shouldClose =
          closeOnBackdropClick &&
          !disabledClose &&
          event.target === event.currentTarget &&
          (pointerDownOnOverlayRef.current || event.detail === 0);
        pointerDownOnOverlayRef.current = false;
        if (shouldClose) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ariaLabel ? undefined : titleId}
        aria-label={ariaLabel}
        className={modalClasses}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="hw-modal-header">
          <div className="hw-modal-header-main">
            <div className="hw-modal-title-row">
              <h2 id={titleId} className="hw-modal-title">
                {title}
              </h2>
              {headerBadges}
            </div>
            {subtitle ? <p className="hw-modal-subtitle">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            className="hw-modal-close"
            onClick={onClose}
            disabled={disabledClose}
            aria-label="Close dialog"
            title="Close"
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <path
                d="M4.5 4.5L13.5 13.5M13.5 4.5L4.5 13.5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        {steps && steps.length > 0 ? (
          <nav className="hw-stepper" aria-label="Assignment progress">
            <ol className="hw-stepper-list">
              {steps.map((step, index) => {
                const clickable = step.status === 'completed' && Boolean(onStepClick);
                return (
                  <li
                    key={step.id}
                    className={`hw-stepper-item hw-stepper-item--${step.status}`}
                    aria-current={step.status === 'active' ? 'step' : undefined}
                  >
                    {clickable ? (
                      <button
                        type="button"
                        className="hw-stepper-btn"
                        onClick={() => onStepClick?.(step.id)}
                      >
                        <span className="hw-stepper-badge" aria-hidden="true">
                          ✓
                        </span>
                        <span className="hw-stepper-label">{step.label}</span>
                      </button>
                    ) : (
                      <>
                        <span className="hw-stepper-badge" aria-hidden="true">
                          {step.status === 'completed' ? '✓' : index + 1}
                        </span>
                        <span className="hw-stepper-label">{step.label}</span>
                      </>
                    )}
                    {index < steps.length - 1 ? (
                      <span className="hw-stepper-connector" aria-hidden="true" />
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </nav>
        ) : null}

        {banner}

        <div className={`hw-modal-body${flushBody ? ' hw-modal-body--flush' : ''}`}>{children}</div>

        {footer ? (
          <div className={`hw-modal-footer${footerEndAligned ? ' hw-modal-footer--end' : ''}`}>
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );

  return usePortal ? createPortal(content, document.body) : content;
}

export default HomeworkModalShell;
