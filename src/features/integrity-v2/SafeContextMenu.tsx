import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  forwardRef,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import type { IntegritySkill } from '../../../shared/integrity/assessmentIntegrity.types';
import { toast } from '../../components/modern/ToastNotification';
import {
  isAnswerSurface,
  isCopyOutAllowed,
  isEditableTarget,
  normalizeClipboardText,
} from './inputGuard';
import './SafeContextMenu.css';

export interface SafeContextMenuHandle {
  handleContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  handlePointerDown: (pointerType: string) => void;
}

export interface SafeContextMenuProps {
  readonly enabled: boolean;
  readonly skill: IntegritySkill | null;
  readonly copyOutDetection: boolean;
  readonly onBlockedCopyOut?: () => void;
  readonly getInternalClipboard: () => string | null;
  readonly setInternalClipboard: (text: string) => void;
}

interface MenuPosition {
  readonly x: number;
  readonly y: number;
  readonly target: HTMLElement | null;
  readonly editable: boolean;
  readonly canCut: boolean;
  readonly canCopy: boolean;
  readonly copyBlockedByPolicy: boolean;
  readonly canPaste: boolean;
}

function getSelectedText(target: HTMLElement | null): string {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const start = target.selectionStart ?? 0;
    const end = target.selectionEnd ?? 0;
    return end > start ? target.value.slice(start, end) : '';
  }
  return window.getSelection()?.toString() ?? '';
}

function insertTextAtCursor(target: HTMLElement, text: string): void {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? target.value.length;
    target.focus();
    const proto = target instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const valueSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    const nextValue = `${target.value.slice(0, start)}${text}${target.value.slice(end)}`;
    if (valueSetter) {
      valueSetter.call(target, nextValue);
    } else {
      target.value = nextValue;
    }
    const caret = start + text.length;
    target.setSelectionRange(caret, caret);
    target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: text }));
    return;
  }
  if (target.isContentEditable) {
    target.focus();
    document.execCommand('insertText', false, text);
  }
}

function cutSelection(target: HTMLElement): string {
  const selected = getSelectedText(target);
  if (!selected) return '';
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const start = target.selectionStart ?? 0;
    const end = target.selectionEnd ?? 0;
    if (end > start) {
      insertTextAtCursor(target, '');
    }
  } else if (target.isContentEditable) {
    document.execCommand('delete');
  }
  return selected;
}

/**
 * Bubble-phase desktop mouse & keyboard custom right-click menu for Monitored Homework:
 * - Yields if an inner handler already called event.preventDefault() (e.g. Reading V2 MCQ cross-out).
 * - Never interferes with touch/pen long-press selection handles.
 * - Enforces the exact same copy-out policy as inputGuard (never copies forbidden prompt/passage text).
 * - Offers Cut, Copy, Paste (this test), Undo, Redo, and Select All on editable fields.
 */
export const SafeContextMenu = forwardRef<SafeContextMenuHandle, SafeContextMenuProps>(function SafeContextMenu({
  enabled,
  skill,
  copyOutDetection,
  onBlockedCopyOut,
  getInternalClipboard,
  setInternalClipboard,
}, ref) {
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const lastPointerTypeRef = useRef<string>('mouse');
  const [menu, setMenu] = useState<MenuPosition | null>(null);

  const closeMenu = useCallback(() => {
    const el = menuRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    if (el && typeof el.hidePopover === 'function') {
      try {
        if (el.matches(':popover-open')) el.hidePopover();
      } catch {
        // Ignore if not open.
      }
    }
    setMenu(null);
  }, []);

  useImperativeHandle(ref, () => ({
    handlePointerDown(pointerType: string) {
      lastPointerTypeRef.current = pointerType || 'mouse';
    },
    handleContextMenu(event: ReactMouseEvent<HTMLElement>) {
      if (!enabled) return;
      if (event.isDefaultPrevented() || event.nativeEvent.defaultPrevented) return;
      if (lastPointerTypeRef.current === 'touch' || lastPointerTypeRef.current === 'pen') {
        return;
      }
      event.preventDefault();
      const target = event.target instanceof HTMLElement ? event.target : null;
      const editable = isEditableTarget(target);
      const selected = normalizeClipboardText(getSelectedText(target));
      const hasInternalClip = Boolean(getInternalClipboard());
      const allowedToCopy =
        selected.length > 0
        && (isAnswerSurface(target) || !copyOutDetection || !skill || isCopyOutAllowed(skill, selected));
      const copyBlockedByPolicy = selected.length > 0 && !allowedToCopy;

      const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1024;
      const viewportH = typeof window !== 'undefined' ? window.innerHeight : 768;
      const x = Math.max(8, Math.min(event.clientX || 16, viewportW - 220));
      const y = Math.max(8, Math.min(event.clientY || 16, viewportH - 310));

      setMenu({
        x,
        y,
        target,
        editable,
        canCut: editable && selected.length > 0,
        canCopy: allowedToCopy,
        copyBlockedByPolicy,
        canPaste: editable && hasInternalClip,
      });
    },
  }), [copyOutDetection, enabled, getInternalClipboard, skill]);

  useEffect(() => {
    if (!enabled) {
      closeMenu();
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMenu();
      }
    };

    const handleOutsideClick = (event: MouseEvent) => {
      if (menuRef.current && event.target instanceof Node && !menuRef.current.contains(event.target)) {
        closeMenu();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [enabled, closeMenu]);

  useEffect(() => {
    if (!menu || !menuRef.current) return;
    const el = menuRef.current as HTMLDivElement & { showPopover?: () => void };
    if (Object.hasOwn(HTMLElement.prototype, 'popover') && typeof el.showPopover === 'function') {
      try {
        el.showPopover();
      } catch {
        // Fallback to fixed positioning when popover invocation is unavailable.
      }
    }
    const firstEnabled = el.querySelector<HTMLButtonElement>('button:not(:disabled)');
    firstEnabled?.focus();
  }, [menu]);

  if (!enabled || !menu) return null;

  const handleCopy = () => {
    const selected = normalizeClipboardText(getSelectedText(menu.target));
    if (!selected) {
      closeMenu();
      return;
    }
    const allowed =
      isAnswerSurface(menu.target) || !copyOutDetection || !skill || isCopyOutAllowed(skill, selected);
    if (!allowed) {
      onBlockedCopyOut?.();
      toast.info('Copying passages or prompts is disabled during Monitored Homework.');
      closeMenu();
      return;
    }
    setInternalClipboard(selected);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(selected).catch(() => {});
    }
    closeMenu();
  };

  const handleCut = () => {
    if (menu.target && isEditableTarget(menu.target)) {
      const cut = normalizeClipboardText(cutSelection(menu.target));
      if (cut) {
        setInternalClipboard(cut);
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(cut).catch(() => {});
        }
      }
    }
    closeMenu();
  };

  const handlePaste = () => {
    const internal = getInternalClipboard();
    if (menu.target && isEditableTarget(menu.target) && internal) {
      insertTextAtCursor(menu.target, internal);
    }
    closeMenu();
  };

  const handleUndo = () => {
    if (menu.target && isEditableTarget(menu.target)) {
      menu.target.focus();
      document.execCommand('undo');
    }
    closeMenu();
  };

  const handleRedo = () => {
    if (menu.target && isEditableTarget(menu.target)) {
      menu.target.focus();
      document.execCommand('redo');
    }
    closeMenu();
  };

  const handleSelectAll = () => {
    if (menu.target && (menu.target instanceof HTMLTextAreaElement || menu.target instanceof HTMLInputElement)) {
      menu.target.focus();
      menu.target.select();
    } else if (menu.target && menu.target.isContentEditable) {
      menu.target.focus();
      document.execCommand('selectAll');
    }
    closeMenu();
  };

  const supportsPopover = typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');

  return (
    <div
      id={menuId}
      ref={menuRef}
      role="menu"
      aria-label="LuyenTap editing menu"
      className="lt-safe-ctx-menu"
      style={{ left: `${menu.x}px`, top: `${menu.y}px` }}
      {...(supportsPopover ? ({ popover: 'auto' } as Record<string, string>) : {})}
    >
      <button
        type="button"
        role="menuitem"
        className="lt-safe-ctx-menu__item"
        disabled={!menu.canCut}
        onClick={handleCut}
      >
        <span>Cut</span>
        <span className="lt-safe-ctx-menu__hint">Ctrl+X</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="lt-safe-ctx-menu__item"
        disabled={!menu.canCopy}
        title={menu.copyBlockedByPolicy ? 'Copying passages or prompts is disabled in Monitored Homework' : undefined}
        onClick={handleCopy}
      >
        <span>{menu.copyBlockedByPolicy ? 'Copy (blocked)' : 'Copy'}</span>
        <span className="lt-safe-ctx-menu__hint">Ctrl+C</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="lt-safe-ctx-menu__item"
        disabled={!menu.canPaste}
        onClick={handlePaste}
      >
        <span>Paste (this test)</span>
        <span className="lt-safe-ctx-menu__hint">Ctrl+V</span>
      </button>
      {menu.editable ? (
        <>
          <button
            type="button"
            role="menuitem"
            className="lt-safe-ctx-menu__item"
            onClick={handleUndo}
          >
            <span>Undo</span>
            <span className="lt-safe-ctx-menu__hint">Ctrl+Z</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="lt-safe-ctx-menu__item"
            onClick={handleRedo}
          >
            <span>Redo</span>
            <span className="lt-safe-ctx-menu__hint">Ctrl+Y</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="lt-safe-ctx-menu__item"
            onClick={handleSelectAll}
          >
            <span>Select All</span>
            <span className="lt-safe-ctx-menu__hint">Ctrl+A</span>
          </button>
        </>
      ) : null}
    </div>
  );
});
