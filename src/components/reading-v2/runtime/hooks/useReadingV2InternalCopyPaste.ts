import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import type { ReadingV2ProjectedInteraction } from '../../../../services/reading-v2/readingV2Projection.service';
import type {
  ReadingV2AnswerValue,
  ReadingV2InternalCopyPasteBridge,
  ReadingV2RuntimeAction,
} from '../readingV2Runtime.types';

export const READING_V2_INTERNAL_COPY_MAX_WORDS = 5;
export const READING_V2_INTERNAL_COPY_TTL_MS = 60_000;

export interface ReadingV2InternalCopyBuffer {
  readonly text: string;
  readonly nonce: string;
  readonly ts: number;
  readonly scopeKey: string;
}

export function countReadingV2CopyWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/).length;
}

export function isReadingV2InternalCopyAllowed(text: string): boolean {
  const wordCount = countReadingV2CopyWords(text);
  return wordCount >= 1 && wordCount <= READING_V2_INTERNAL_COPY_MAX_WORDS;
}

function normalizeCopiedText(rawText: string): string {
  return rawText.trim().replace(/\s+/g, ' ');
}

function resolveNodeElement(node: Node | null): Element | null {
  if (!node) {
    return null;
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    return node as Element;
  }
  return node.parentElement;
}

const BLOCK_SEPARATOR_TAGS = new Set([
  'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'DD', 'DIV', 'DL', 'DT',
  'FIGCAPTION', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION',
  'TABLE', 'TD', 'TH', 'TR', 'UL',
]);

function extractSelectableFragmentText(fragment: DocumentFragment): string {
  fragment.querySelectorAll('[data-allow-select="false"]').forEach((node) => node.remove());
  const parts: string[] = [];

  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.nodeValue) {
        parts.push(node.nodeValue);
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
      return;
    }
    const isBlock = node.nodeType === Node.ELEMENT_NODE
      && BLOCK_SEPARATOR_TAGS.has((node as Element).tagName.toUpperCase());
    if (isBlock) {
      parts.push(' ');
    }
    node.childNodes.forEach(visit);
    if (isBlock) {
      parts.push(' ');
    }
  };

  visit(fragment);
  return parts.join('');
}

function getValidPassageSelectionText(
  rootEl: HTMLElement,
  target: EventTarget | null,
): string | null {
  if (
    target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
  ) {
    return null;
  }

  const selection = typeof window !== 'undefined' ? window.getSelection?.() ?? null : null;
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }

  let sharedPassageEl: Element | null = null;
  const cleanedChunks: string[] = [];
  for (let index = 0; index < selection.rangeCount; index += 1) {
    const range = selection.getRangeAt(index);
    const startEl = resolveNodeElement(range.startContainer);
    const endEl = resolveNodeElement(range.endContainer);
    const startPassage = startEl?.closest('[data-reading-v2-passage-surface="true"]') ?? null;
    const endPassage = endEl?.closest('[data-reading-v2-passage-surface="true"]') ?? null;

    if (!startPassage || startPassage !== endPassage || !rootEl.contains(startPassage)) {
      return null;
    }

    if (
      startEl?.closest('[data-allow-select="false"]')
      && endEl?.closest('[data-allow-select="false"]')
      && startEl.closest('[data-allow-select="false"]') === endEl.closest('[data-allow-select="false"]')
    ) {
      return null;
    }

    if (sharedPassageEl && sharedPassageEl !== startPassage) {
      return null;
    }
    sharedPassageEl = startPassage;

    const fragment = range.cloneContents();
    const chunkText = extractSelectableFragmentText(fragment);
    if (chunkText.trim()) {
      cleanedChunks.push(chunkText);
    }
  }

  const rawText = cleanedChunks.join(' ');
  if (!isReadingV2InternalCopyAllowed(rawText)) {
    return null;
  }

  return normalizeCopiedText(rawText);
}

export interface UseReadingV2InternalCopyPasteOptions {
  readonly runtimeRootEl: HTMLElement | null;
  readonly restrictCopyPaste: boolean;
  readonly disabled: boolean;
  readonly attemptScopeKey: string;
  readonly allInteractions: readonly ReadingV2ProjectedInteraction[];
  readonly onAnswer: (interaction: ReadingV2ProjectedInteraction, value: ReadingV2AnswerValue) => void;
  readonly onFocusInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onAction?: (
    action: ReadingV2RuntimeAction,
    metadata?: Readonly<Record<string, unknown>>,
  ) => void;
  readonly bridgeRef?: MutableRefObject<ReadingV2InternalCopyPasteBridge | null>;
}

export function useReadingV2InternalCopyPaste({
  runtimeRootEl,
  restrictCopyPaste,
  disabled,
  attemptScopeKey,
  allInteractions,
  onAnswer,
  onFocusInteraction,
  onAction,
  bridgeRef,
}: UseReadingV2InternalCopyPasteOptions) {
  const [activeBuffer, setActiveBuffer] = useState<ReadingV2InternalCopyBuffer | null>(null);
  const [focusedCompletionInteractionId, setFocusedCompletionInteractionId] = useState<string | null>(null);

  const bufferRef = useRef<ReadingV2InternalCopyBuffer | null>(null);
  const expiryTimerRef = useRef<number | null>(null);
  const focusedCompletionInputRef = useRef<HTMLInputElement | null>(null);
  const approvedCopyEventsRef = useRef<WeakSet<Event>>(new WeakSet());
  const approvedPasteEventsRef = useRef<WeakSet<Event>>(new WeakSet());

  const restrictCopyPasteRef = useRef(restrictCopyPaste);
  const disabledRef = useRef(disabled);
  const attemptScopeKeyRef = useRef(attemptScopeKey);
  const allInteractionsRef = useRef(allInteractions);
  const onAnswerRef = useRef(onAnswer);
  const onFocusInteractionRef = useRef(onFocusInteraction);
  const onActionRef = useRef(onAction);

  restrictCopyPasteRef.current = restrictCopyPaste;
  disabledRef.current = disabled;
  attemptScopeKeyRef.current = attemptScopeKey;
  allInteractionsRef.current = allInteractions;
  onAnswerRef.current = onAnswer;
  onFocusInteractionRef.current = onFocusInteraction;
  onActionRef.current = onAction;

  const clearBuffer = useCallback(() => {
    if (expiryTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(expiryTimerRef.current);
      expiryTimerRef.current = null;
    }
    bufferRef.current = null;
    setActiveBuffer(null);
  }, []);

  const readValidBuffer = useCallback((): ReadingV2InternalCopyBuffer | null => {
    const current = bufferRef.current;
    if (!current) {
      return null;
    }
    if (
      current.scopeKey !== attemptScopeKeyRef.current
      || Date.now() - current.ts >= READING_V2_INTERNAL_COPY_TTL_MS
    ) {
      clearBuffer();
      return null;
    }
    return current;
  }, [clearBuffer]);

  const storeBuffer = useCallback(
    (rawText: string, source: 'keyboard' | 'copy-event' | 'popover'): boolean => {
      const normalized = normalizeCopiedText(rawText);
      const wordCount = countReadingV2CopyWords(normalized);
      if (wordCount < 1 || wordCount > READING_V2_INTERNAL_COPY_MAX_WORDS) {
        return false;
      }

      if (expiryTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(expiryTimerRef.current);
        expiryTimerRef.current = null;
      }

      const entry: ReadingV2InternalCopyBuffer = {
        text: normalized,
        nonce: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        ts: Date.now(),
        scopeKey: attemptScopeKeyRef.current,
      };
      bufferRef.current = entry;
      setActiveBuffer(entry);

      if (typeof window !== 'undefined') {
        expiryTimerRef.current = window.setTimeout(() => {
          if (bufferRef.current?.nonce === entry.nonce) {
            clearBuffer();
          }
        }, READING_V2_INTERNAL_COPY_TTL_MS);
      }

      onActionRef.current?.('internalCopy', { wordCount, source });
      return true;
    },
    [clearBuffer],
  );

  const pasteIntoCompletionInput = useCallback(
    (input: HTMLInputElement, source: 'keyboard' | 'paste-event' | 'button'): boolean => {
      if (
        disabledRef.current
        || input.disabled
        || input.readOnly
        || input.dataset.readingV2CompletionInput !== 'true'
      ) {
        return false;
      }

      const interactionId = input.dataset.readingV2InteractionId;
      if (!interactionId) {
        return false;
      }

      const interaction = allInteractionsRef.current.find(
        (item) => item.interactionId === interactionId,
      );
      if (!interaction) {
        return false;
      }

      const entry = readValidBuffer();
      if (!entry) {
        return false;
      }

      const currentValue = input.value;
      const start = typeof input.selectionStart === 'number'
        ? input.selectionStart
        : currentValue.length;
      const end = typeof input.selectionEnd === 'number'
        ? input.selectionEnd
        : currentValue.length;
      const nextValue = `${currentValue.slice(0, start)}${entry.text}${currentValue.slice(end)}`;
      const nextCaret = start + entry.text.length;

      clearBuffer();
      onFocusInteractionRef.current(interaction);
      onAnswerRef.current(interaction, nextValue);
      onActionRef.current?.('internalPaste', {
        wordCount: countReadingV2CopyWords(entry.text),
        source,
      });

      if (source === 'button') {
        input.focus();
      }
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          if (source === 'button' && document.activeElement !== input) {
            input.focus();
          }
          if (document.activeElement === input) {
            try {
              input.setSelectionRange(nextCaret, nextCaret);
            } catch {
              // Ignore input types that do not support setSelectionRange.
            }
          }
        });
      }

      return true;
    },
    [clearBuffer, readValidBuffer],
  );

  useEffect(() => {
    clearBuffer();
  }, [attemptScopeKey, clearBuffer]);

  useEffect(() => () => {
    clearBuffer();
  }, [clearBuffer]);

  useEffect(() => {
    if (!bridgeRef) {
      return;
    }

    bridgeRef.current = {
      shouldAllowInternalCopy: (event: Event) =>
        restrictCopyPasteRef.current && approvedCopyEventsRef.current.has(event),
      shouldAllowInternalPaste: (event: Event) =>
        restrictCopyPasteRef.current && approvedPasteEventsRef.current.has(event),
    };

    return () => {
      bridgeRef.current = null;
    };
  }, [bridgeRef]);

  useEffect(() => {
    if (!runtimeRootEl) {
      return;
    }

    const handleFocusIn = (event: FocusEvent) => {
      if (
        event.target instanceof HTMLInputElement
        && event.target.dataset.readingV2CompletionInput === 'true'
        && !event.target.disabled
        && !event.target.readOnly
      ) {
        focusedCompletionInputRef.current = event.target;
        setFocusedCompletionInteractionId(event.target.dataset.readingV2InteractionId ?? null);
        return;
      }

      if (
        event.target instanceof Element
        && event.target.closest('[data-reading-v2-internal-paste-btn="true"]')
      ) {
        return;
      }

      focusedCompletionInputRef.current = null;
      setFocusedCompletionInteractionId(null);
    };

    const handleFocusOut = (event: FocusEvent) => {
      const nextTarget = event.relatedTarget;
      if (
        nextTarget instanceof Element
        && (nextTarget.closest('[data-reading-v2-internal-paste-btn="true"]')
          || (nextTarget instanceof HTMLInputElement
            && nextTarget.dataset.readingV2CompletionInput === 'true'))
      ) {
        return;
      }
      focusedCompletionInputRef.current = null;
      setFocusedCompletionInteractionId(null);
    };

    runtimeRootEl.addEventListener('focusin', handleFocusIn);
    runtimeRootEl.addEventListener('focusout', handleFocusOut);
    return () => {
      runtimeRootEl.removeEventListener('focusin', handleFocusIn);
      runtimeRootEl.removeEventListener('focusout', handleFocusOut);
    };
  }, [runtimeRootEl]);

  useEffect(() => {
    if (!runtimeRootEl || !restrictCopyPaste) {
      return;
    }
    let active = true;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!active || !runtimeRootEl.isConnected) {
        return;
      }
      const ctrl = event.ctrlKey || event.metaKey;
      if (!ctrl || event.shiftKey || event.altKey) {
        return;
      }

      const lowerKey = event.key.toLowerCase();
      if (lowerKey === 'c') {
        const selectedText = getValidPassageSelectionText(runtimeRootEl, event.target);
        if (selectedText && storeBuffer(selectedText, 'keyboard')) {
          approvedCopyEventsRef.current.add(event);
          event.preventDefault();
        }
        return;
      }

      if (lowerKey === 'v') {
        const target = event.target instanceof HTMLInputElement && runtimeRootEl.contains(event.target)
          ? event.target
          : null;
        if (target && pasteIntoCompletionInput(target, 'keyboard')) {
          approvedPasteEventsRef.current.add(event);
          event.preventDefault();
        }
      }
    };

    const handleCopy = (event: Event) => {
      if (!active || !runtimeRootEl.isConnected) {
        return;
      }
      const selectedText = getValidPassageSelectionText(runtimeRootEl, event.target);
      if (selectedText && storeBuffer(selectedText, 'copy-event')) {
        approvedCopyEventsRef.current.add(event);
        event.preventDefault();
      }
    };

    const handlePaste = (event: Event) => {
      if (!active || !runtimeRootEl.isConnected) {
        return;
      }
      const target = event.target instanceof HTMLInputElement && runtimeRootEl.contains(event.target)
        ? event.target
        : null;
      if (target && pasteIntoCompletionInput(target, 'paste-event')) {
        approvedPasteEventsRef.current.add(event);
        event.preventDefault();
      }
    };

    // Capture-phase listeners on document validate every keydown/copy/paste gesture strictly
    // on its own — even when focus is on document.body (non-focusable passage article).
    document.addEventListener('keydown', handleKeyDown, { capture: true, passive: false });
    document.addEventListener('copy', handleCopy, { capture: true, passive: false });
    document.addEventListener('paste', handlePaste, { capture: true, passive: false });

    return () => {
      active = false;
      document.removeEventListener('keydown', handleKeyDown, { capture: true });
      document.removeEventListener('copy', handleCopy, { capture: true });
      document.removeEventListener('paste', handlePaste, { capture: true });
    };
  }, [pasteIntoCompletionInput, restrictCopyPaste, runtimeRootEl, storeBuffer]);

  const copyFromSelectionPopover = useCallback(
    (quote: string): boolean => storeBuffer(quote, 'popover'),
    [storeBuffer],
  );

  const pasteIntoInteractionByButton = useCallback(
    (interactionId: string): boolean => {
      const focused = focusedCompletionInputRef.current;
      if (
        focused
        && focused.dataset.readingV2InteractionId === interactionId
        && runtimeRootEl?.contains(focused)
      ) {
        return pasteIntoCompletionInput(focused, 'button');
      }

      if (!runtimeRootEl) {
        return false;
      }

      const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(interactionId)
        : interactionId.replace(/"/g, '\\"');
      const input = runtimeRootEl.querySelector<HTMLInputElement>(
        `input[data-reading-v2-completion-input="true"][data-reading-v2-interaction-id="${escapedId}"]`,
      );
      if (!input) {
        return false;
      }
      return pasteIntoCompletionInput(input, 'button');
    },
    [pasteIntoCompletionInput, runtimeRootEl],
  );

  return {
    activeBuffer,
    focusedCompletionInteractionId,
    copyFromSelectionPopover,
    pasteIntoInteractionByButton,
    clearBuffer,
  };
}
