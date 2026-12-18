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
import { isEditableTarget, normalizeClipboardText } from './inputGuard';
import './SafeContextMenu.css';

export interface SafeContextMenuHandle {
  handleContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  handlePointerDown: (pointerType: string) => void;
}

export interface SafeContextMenuProps {
  readonly enabled: boolean;
  readonly getInternalClipboard: () => string | null;
  readonly setInternalClipboard: (text: string) => void;
}

interface MenuPosition {
  readonly x: number;
  readonly y: number;
  readonly target: HTMLElement | null;
  readonly canCut: boolean;
  readonly canCopy: boolean;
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
 * - Offers Cut, Copy, and Paste (from this test's in-memory clipboard only).
 */
export const SafeContextMenu = forwardRef<SafeContextMenuHandle, SafeContextMenuProps>(function SafeContextMenu({
  enabled,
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
      const selected = getSelectedText(target);
      const hasInternalClip = Boolean(getInternalClipboard());

      const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1024;
      const viewportH = typeof window !== 'undefined' ? window.innerHeight : 768;
      const x = Math.max(8, Math.min(event.clientX || 16, viewportW - 220));
      const y = Math.max(8, Math.min(event.clientY || 16, viewportH - 180));

      setMenu({
        x,
        y,
        target,
        canCut: editable && selected.length > 0,
        canCopy: selected.length > 0,
        canPaste: editable && hasInternalClip,
      });
    },
  }), [enabled, getInternalClipboard]);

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
        // Fallback to fixed positioning when popover invocation is unavailable in test/older engines.
      }
    }
    const firstEnabled = el.querySelector<HTMLButtonElement>('button:not(:disabled)');
    firstEnabled?.focus();
  }, [menu]);

  if (!enabled || !menu) return null;

  const handleCopy = () => {
    const selected = normalizeClipboardText(getSelectedText(menu.target));
    if (selected) {
      setInternalClipboard(selected);
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(selected).catch(() => {});
      }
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
        onClick={handleCopy}
      >
        <span>Copy</span>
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
    </div>
  );
});
