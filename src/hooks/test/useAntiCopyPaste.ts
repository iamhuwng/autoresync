/**
 * useAntiCopyPaste Hook — Copy/Paste Prevention & Keyboard Shortcut Detection
 *
 * PRD-0036: Anti-Cheating & Test Integrity System (Task 3.1, 3.2, 3.3)
 *
 * Prevents and detects:
 *   - Copy, cut, paste events
 *   - Right-click context menu
 *   - Keyboard shortcuts (Ctrl+C/V/X, Ctrl+Shift+I, F12, Ctrl+U)
 *   - Applies `user-select: none` CSS to prevent text selection
 *
 * Exception: Elements with `data-allow-paste` attribute (e.g., IELTS Writing editor)
 * are exempted from paste prevention.
 *
 * @module hooks/test/useAntiCopyPaste
 */

import { useEffect } from 'react';
import type { IntegrityEvent } from '../../types/integrity.types';

// ============================================================================
// TYPES
// ============================================================================

export interface UseAntiCopyPasteOptions {
  /** Master enable flag — maps to config.detectCopyPaste */
  enabled: boolean;
  /** Container element ref to attach listeners to */
  containerRef: React.RefObject<HTMLElement>;
  /** Optional mounted container element (re-attaches listeners when container mounts asynchronously) */
  containerElement?: HTMLElement | null;
  /** Attach clipboard & shortcut listeners on document (gated by container.isConnected) so body-focused passages are covered */
  listenOnDocument?: boolean;
  /** Set to true for IELTS Writing editor — allows paste in [data-allow-paste] (FR-16) */
  allowEditorPaste?: boolean;
  /** Callback to inject events into useTestIntegrity's buffer */
  onEvent: (event: IntegrityEvent) => void;
  /** Whether to detect and prevent right-click (maps to config.detectRightClick) */
  detectRightClick?: boolean;
  /** Whether to detect keyboard shortcuts (maps to config.detectKeyboardShortcuts) */
  detectKeyboardShortcuts?: boolean;
  /** Synchronous exemption for Reading V2 attempt-local <=5 word passage copy */
  shouldAllowInternalCopy?: (event: Event) => boolean;
  /** Synchronous exemption for Reading V2 attempt-local <=5 word completion paste */
  shouldAllowInternalPaste?: (event: Event) => boolean;
}

// ============================================================================
// ANTI-SELECT CSS CLASS NAME
// ============================================================================

const ANTI_SELECT_CLASS = 'anti-select';

// ============================================================================
// HOOK
// ============================================================================

export function useAntiCopyPaste({
  enabled,
  containerRef,
  containerElement,
  listenOnDocument = false,
  allowEditorPaste = false,
  onEvent,
  detectRightClick = false,
  detectKeyboardShortcuts = false,
  shouldAllowInternalCopy,
  shouldAllowInternalPaste,
}: UseAntiCopyPasteOptions): void {
  // ── Copy/Cut/Paste Prevention (Task 3.1) ──
  useEffect(() => {
    const container = containerElement ?? containerRef.current;
    if (!enabled || !container) return;
    let active = true;
    const listenerTarget: EventTarget = listenOnDocument ? document : container;

    const handleCopy = (e: Event) => {
      if (!active || (listenOnDocument && !container.isConnected)) {
        return;
      }
      if (shouldAllowInternalCopy?.(e)) {
        return;
      }
      e.preventDefault();
      onEvent({
        type: 'copy_attempt',
        timestamp: Date.now(),
        withinGrace: false,
        counted: true,
      });
    };

    const handleCut = (e: Event) => {
      if (!active || (listenOnDocument && !container.isConnected)) {
        return;
      }
      e.preventDefault();
      onEvent({
        type: 'copy_attempt', // FR-15: copy and cut grouped
        timestamp: Date.now(),
        withinGrace: false,
        counted: true,
      });
    };

    const handlePaste = (e: Event) => {
      if (!active || (listenOnDocument && !container.isConnected)) {
        return;
      }
      if (shouldAllowInternalPaste?.(e)) {
        return;
      }

      // FR-16: Allow paste in elements with data-allow-paste attribute
      if (allowEditorPaste) {
        const target = e.target as HTMLElement;
        if (
          target?.closest('[data-allow-paste]') ||
          target?.hasAttribute('data-allow-paste')
        ) {
          // Allow paste — do NOT prevent default
          return;
        }
      }

      e.preventDefault();
      onEvent({
        type: 'paste_attempt',
        timestamp: Date.now(),
        withinGrace: false,
        counted: true,
      });
    };

    listenerTarget.addEventListener('copy', handleCopy, { passive: false });
    listenerTarget.addEventListener('cut', handleCut, { passive: false });
    listenerTarget.addEventListener('paste', handlePaste, { passive: false });

    return () => {
      active = false;
      listenerTarget.removeEventListener('copy', handleCopy);
      listenerTarget.removeEventListener('cut', handleCut);
      listenerTarget.removeEventListener('paste', handlePaste);
    };
  }, [
    enabled,
    containerRef,
    containerElement,
    listenOnDocument,
    allowEditorPaste,
    onEvent,
    shouldAllowInternalCopy,
    shouldAllowInternalPaste,
  ]);

  // ── Right-Click Prevention (Task 3.1) ──
  useEffect(() => {
    const container = containerElement ?? containerRef.current;
    if (!detectRightClick || !container) return;

    const handleContextMenu = (e: Event) => {
      e.preventDefault();
      onEvent({
        type: 'right_click',
        timestamp: Date.now(),
        withinGrace: false,
        counted: true,
      });
    };

    container.addEventListener('contextmenu', handleContextMenu, {
      passive: false,
    });

    return () => {
      container.removeEventListener('contextmenu', handleContextMenu);
    };
  }, [detectRightClick, containerRef, containerElement, onEvent]);

  // ── Keyboard Shortcut Detection (Task 3.2) ──
  useEffect(() => {
    const container = containerElement ?? containerRef.current;
    if (!detectKeyboardShortcuts || !container) return;
    let active = true;
    const listenerTarget: EventTarget = listenOnDocument ? document : container;

    const handleKeydown = (e: KeyboardEvent) => {
      if (!active || (listenOnDocument && !container.isConnected)) {
        return;
      }
      const ctrl = e.ctrlKey || e.metaKey;
      const lowerKey = e.key.toLowerCase();
      let captured = false;
      let details = '';

      if (ctrl && e.shiftKey && lowerKey === 'c') {
        captured = true;
        details = 'Ctrl+Shift+C';
      } else if (ctrl && lowerKey === 'c') {
        if (shouldAllowInternalCopy?.(e)) {
          return;
        }
        captured = true;
        details = 'Ctrl+C';
      } else if (ctrl && lowerKey === 'v') {
        if (shouldAllowInternalPaste?.(e)) {
          return;
        }
        captured = true;
        details = 'Ctrl+V';
      } else if (ctrl && lowerKey === 'x') {
        captured = true;
        details = 'Ctrl+X';
      } else if (ctrl && e.shiftKey && lowerKey === 'i') {
        captured = true;
        details = 'Ctrl+Shift+I';
      } else if (e.key === 'F12') {
        captured = true;
        details = 'F12';
      } else if (ctrl && lowerKey === 'u') {
        captured = true;
        details = 'Ctrl+U';
      }

      if (captured) {
        e.preventDefault();
        onEvent({
          type: 'keyboard_shortcut',
          timestamp: Date.now(),
          withinGrace: false,
          counted: true,
          details,
        });
      }
    };

    listenerTarget.addEventListener('keydown', handleKeydown as EventListener, {
      passive: false,
    });

    return () => {
      active = false;
      listenerTarget.removeEventListener(
        'keydown',
        handleKeydown as EventListener,
      );
    };
  }, [
    detectKeyboardShortcuts,
    containerRef,
    containerElement,
    listenOnDocument,
    onEvent,
    shouldAllowInternalCopy,
    shouldAllowInternalPaste,
  ]);

  // ── Anti-Select CSS (Task 3.3) ──
  useEffect(() => {
    const container = containerElement ?? containerRef.current;
    if (!container) return;

    if (enabled) {
      container.classList.add(ANTI_SELECT_CLASS);
    } else {
      container.classList.remove(ANTI_SELECT_CLASS);
    }

    return () => {
      container.classList.remove(ANTI_SELECT_CLASS);
    };
  }, [enabled, containerRef, containerElement]);
}
