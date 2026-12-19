import type { IntegritySkill } from '../../../shared/integrity/assessmentIntegrity.types';
import type { IntegrityBatchUploadEvent } from '../../services/homeworkIntegrityBatchClient';
import { toast } from '../../components/modern/ToastNotification';
import type { IntegrityGuardFlags } from './types';

export interface InputGuardOptions {
  readonly container: HTMLElement;
  readonly skill: IntegritySkill;
  readonly guardFlags: IntegrityGuardFlags;
  readonly clientId: string;
  readonly now?: () => number;
  readonly onEvent: (event: IntegrityBatchUploadEvent) => void;
  readonly getInternalClipboard: () => string | null;
  readonly setInternalClipboard: (text: string) => void;
}

export interface InputGuardController {
  dispose: () => void;
}

const TOAST_COOLDOWN_MS = 3_500;
const READING_THCS_COPY_MAX_WORDS = 5;
const READING_THCS_COPY_MAX_CHARS = 60;
const BULK_INPUT_MIN_WORDS = 3;
const BULK_INPUT_MIN_CHARS = 25;

export function normalizeClipboardText(value: string): string {
  return value.replace(/\r\n?/gu, '\n');
}

export function countWords(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/u).length;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  if (target.tagName === 'TEXTAREA') return true;
  if (target.tagName === 'INPUT') {
    const input = target as HTMLInputElement;
    const type = (input.type || 'text').toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'hidden'].includes(type);
  }
  return target.isContentEditable || target.getAttribute('contenteditable') === 'true';
}

export function isAnswerSurface(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  if (isEditableTarget(target)) return true;
  return Boolean(target.closest('[data-integrity-surface="answer"]'));
}

function getSelectedTextForTarget(target: EventTarget | null): string {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const start = target.selectionStart ?? 0;
    const end = target.selectionEnd ?? 0;
    if (end > start) {
      return target.value.slice(start, end);
    }
  }
  if (typeof window !== 'undefined' && window.getSelection) {
    return window.getSelection()?.toString() ?? '';
  }
  return '';
}

export function isCopyOutAllowed(skill: IntegritySkill, text: string): boolean {
  if (skill === 'listening' || skill === 'writing') {
    return false;
  }
  // Reading V2 and THCS allow short phrase selection (<= 5 words AND <= 60 chars).
  return countWords(text) <= READING_THCS_COPY_MAX_WORDS && text.trim().length <= READING_THCS_COPY_MAX_CHARS;
}

/**
 * Browser-hardened, Vietnamese-IME-safe Monitored Homework input guard:
 * - Never blocks Open Homework or Solo Practice (caller only attaches when active).
 * - Blocks external paste & drop on ALL editable inputs (including [data-integrity-surface="answer"]).
 * - Allows internal paste matching the in-memory session clipboard (zero navigator.clipboard.readText()).
 * - Detects multi-word voice/bulk input non-destructively (NEVER reverts or mutates typed text).
 * - Preserves Vietnamese Telex/VNI IME composition completely.
 */
export function attachInputGuard(options: InputGuardOptions): InputGuardController {
  const { container, skill, guardFlags, clientId, onEvent, getInternalClipboard, setInternalClipboard } = options;
  const now = options.now ?? (() => Date.now());
  const composingElements = new WeakSet<EventTarget>();
  const compositionStartValue = new WeakMap<EventTarget, string>();
  const lastKnownValue = new WeakMap<EventTarget, string>();
  const restoredAttrs: Array<{
    el: HTMLElement;
    translate: string | null;
    spellcheck: string | null;
  }> = [];

  let lastToastAt = 0;
  let internalDragText: string | null = null;

  const notifyBlocked = (message: string): void => {
    const ts = now();
    if (ts - lastToastAt < TOAST_COOLDOWN_MS) return;
    lastToastAt = ts;
    toast.info(message);
  };

  // Mark monitored editable fields translate="no" and spellcheck="false" while active.
  const applyMonitoredAttributes = (root: ParentNode): void => {
    if (!guardFlags.pastePrevention) return;
    const fields = root.querySelectorAll<HTMLElement>('textarea, input[type="text"], input:not([type]), [contenteditable="true"]');
    fields.forEach((el) => {
      if (el.dataset.integrityAttrsApplied === '1') return;
      restoredAttrs.push({
        el,
        translate: el.getAttribute('translate'),
        spellcheck: el.getAttribute('spellcheck'),
      });
      el.setAttribute('translate', 'no');
      el.setAttribute('spellcheck', 'false');
      el.dataset.integrityAttrsApplied = '1';
    });
  };

  applyMonitoredAttributes(container);

  const observer = typeof MutationObserver !== 'undefined' && guardFlags.pastePrevention
    ? new MutationObserver(() => applyMonitoredAttributes(container))
    : null;
  observer?.observe(container, { childList: true, subtree: true });

  const handleCopyOrCut = (event: ClipboardEvent): void => {
    const selected = normalizeClipboardText(getSelectedTextForTarget(event.target));
    if (!selected) return;

    if (isAnswerSurface(event.target)) {
      // Unlimited copy/cut inside the student's own answers/essays; store in in-memory clipboard.
      setInternalClipboard(selected);
      return;
    }

    if (!guardFlags.copyOutDetection) {
      setInternalClipboard(selected);
      return;
    }

    if (isCopyOutAllowed(skill, selected)) {
      setInternalClipboard(selected);
      return;
    }

    event.preventDefault();
    onEvent({
      type: 'blocked_copy_out',
      at: Math.floor(now()),
      clientId,
    });
    notifyBlocked('Copying passages or prompts is disabled during Monitored Homework.');
  };

  const handlePaste = (event: ClipboardEvent): void => {
    if (!guardFlags.pastePrevention) return;
    if (!isEditableTarget(event.target)) return;

    const rawText = event.clipboardData?.getData('text/plain') ?? '';
    const normalized = normalizeClipboardText(rawText);
    const internal = getInternalClipboard();

    // Allow legitimate internal paste from within this test attempt.
    if (normalized.length > 0 && internal !== null && normalized === internal) {
      return;
    }

    event.preventDefault();
    onEvent({
      type: 'blocked_paste',
      at: Math.floor(now()),
      clientId,
    });
    notifyBlocked('Pasting from outside this test is turned off in Monitored Homework.');
  };

  const handleDragStart = (event: DragEvent): void => {
    const selected = normalizeClipboardText(getSelectedTextForTarget(event.target));
    internalDragText = selected || null;
  };

  const handleDragEnd = (): void => {
    internalDragText = null;
  };

  const handleDrop = (event: DragEvent): void => {
    if (!guardFlags.pastePrevention) return;
    if (!isEditableTarget(event.target)) return;

    const dropped = normalizeClipboardText(event.dataTransfer?.getData('text/plain') ?? '');
    const internal = getInternalClipboard();
    if (
      dropped.length > 0
      && ((internalDragText !== null && dropped === internalDragText) || (internal !== null && dropped === internal))
    ) {
      internalDragText = null;
      return;
    }

    event.preventDefault();
    internalDragText = null;
    onEvent({
      type: 'blocked_drop',
      at: Math.floor(now()),
      clientId,
    });
    notifyBlocked('Dropping external text is turned off in Monitored Homework.');
  };

  const handleCompositionStart = (event: CompositionEvent): void => {
    if (!event.target) return;
    composingElements.add(event.target);
    const target = event.target;
    const current =
      target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
        ? target.value
        : target instanceof HTMLElement && target.isContentEditable
          ? (target.textContent ?? '')
          : '';
    compositionStartValue.set(target, current);
  };

  const handleCompositionEnd = (event: CompositionEvent): void => {
    if (!event.target) return;
    const target = event.target;
    composingElements.delete(target);
    const startVal = compositionStartValue.get(target) ?? lastKnownValue.get(target) ?? '';
    compositionStartValue.delete(target);

    const currentValue =
      target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
        ? target.value
        : target instanceof HTMLElement && target.isContentEditable
          ? (target.textContent ?? '')
          : '';
    lastKnownValue.set(target, currentValue);

    if (!guardFlags.bulkInputDetection || !isEditableTarget(target)) return;

    // Inspect committed composition delta non-destructively:
    // - 1-word Vietnamese Telex/VNI IME commits (< 3 words & < 25 chars) log 0 events.
    // - Multi-word OS voice dictation (Win+H / macOS Dictation) logs bulk_input_detected without reverting text.
    const rawCommitted = typeof event.data === 'string' && event.data.length > 0
      ? event.data
      : currentValue.length > startVal.length
        ? currentValue.slice(startVal.length)
        : '';
    const normalized = normalizeClipboardText(rawCommitted).trim();
    if (!normalized) return;
    const internal = getInternalClipboard();
    if (internal !== null && normalizeClipboardText(rawCommitted) === internal) return;

    if (countWords(normalized) >= BULK_INPUT_MIN_WORDS || normalized.length >= BULK_INPUT_MIN_CHARS) {
      onEvent({
        type: 'bulk_input_detected',
        at: Math.floor(now()),
        clientId,
      });
    }
  };

  const handleInput = (event: Event): void => {
    if (!guardFlags.bulkInputDetection) return;
    if (!(event.target instanceof HTMLElement) || !isEditableTarget(event.target)) return;

    const inputEvent = event as InputEvent;
    const target = event.target;
    const prevValue = lastKnownValue.get(target) ?? '';
    const currentValue =
      target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
        ? target.value
        : target.textContent ?? '';
    lastKnownValue.set(target, currentValue);

    // Strictly preserve Vietnamese Telex/VNI IME composition and normal paste/undo operations.
    if (inputEvent.isComposing || composingElements.has(target)) return;
    const inputType = inputEvent.inputType ?? '';
    if (
      inputType === 'insertFromPaste'
      || inputType === 'insertFromDrop'
      || inputType === 'historyUndo'
      || inputType === 'historyRedo'
      || inputType.startsWith('delete')
    ) {
      return;
    }

    const inserted = typeof inputEvent.data === 'string' && inputEvent.data.length > 0
      ? inputEvent.data
      : currentValue.length > prevValue.length
        ? currentValue.slice(prevValue.length)
        : '';

    const normalized = normalizeClipboardText(inserted).trim();
    if (!normalized) return;

    const internal = getInternalClipboard();
    if (internal !== null && normalizeClipboardText(inserted) === internal) return;

    if (countWords(normalized) >= BULK_INPUT_MIN_WORDS || normalized.length >= BULK_INPUT_MIN_CHARS) {
      // Non-destructive: NEVER revert or delete student text. Only record the telemetry signal.
      onEvent({
        type: 'bulk_input_detected',
        at: Math.floor(now()),
        clientId,
      });
    }
  };

  const handleFocusIn = (event: FocusEvent): void => {
    const target = event.target;
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
      lastKnownValue.set(target, target.value);
    } else if (target instanceof HTMLElement && target.isContentEditable) {
      lastKnownValue.set(target, target.textContent ?? '');
    }
  };

  container.addEventListener('copy', handleCopyOrCut, true);
  container.addEventListener('cut', handleCopyOrCut, true);
  container.addEventListener('paste', handlePaste, true);
  container.addEventListener('dragstart', handleDragStart, true);
  container.addEventListener('dragend', handleDragEnd, true);
  container.addEventListener('drop', handleDrop, true);
  container.addEventListener('compositionstart', handleCompositionStart, true);
  container.addEventListener('compositionend', handleCompositionEnd, true);
  container.addEventListener('focusin', handleFocusIn, true);
  container.addEventListener('input', handleInput, true);

  return {
    dispose(): void {
      observer?.disconnect();
      container.removeEventListener('copy', handleCopyOrCut, true);
      container.removeEventListener('cut', handleCopyOrCut, true);
      container.removeEventListener('paste', handlePaste, true);
      container.removeEventListener('dragstart', handleDragStart, true);
      container.removeEventListener('dragend', handleDragEnd, true);
      container.removeEventListener('drop', handleDrop, true);
      container.removeEventListener('compositionstart', handleCompositionStart, true);
      container.removeEventListener('compositionend', handleCompositionEnd, true);
      container.removeEventListener('focusin', handleFocusIn, true);
      container.removeEventListener('input', handleInput, true);

      for (const entry of restoredAttrs) {
        if (entry.translate === null) entry.el.removeAttribute('translate');
        else entry.el.setAttribute('translate', entry.translate);
        if (entry.spellcheck === null) entry.el.removeAttribute('spellcheck');
        else entry.el.setAttribute('spellcheck', entry.spellcheck);
        delete entry.el.dataset.integrityAttrsApplied;
      }
    },
  };
}
