import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useCallback, useRef } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAntiCopyPaste } from '../../../hooks/test/useAntiCopyPaste';
import { storage } from '../../../core/platform/storage';
import type { IntegrityEvent } from '../../../types/integrity.types';
import {
  READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE,
} from '../../../services/reading-v2/fixtures/readingV2ProjectionFixtures';
import type { ReadingV2DerivedProjection } from '../../../services/reading-v2/readingV2Projection.service';
import {
  ReadingV2RuntimeShell,
  type ReadingV2InternalCopyPasteBridge,
  type ReadingV2RuntimeAction,
} from './ReadingV2RuntimeShell';

const setViewport = (width: number, height: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  window.dispatchEvent(new Event('resize'));
};

const createPassageCompletionProjection = (
  projectionId = 'proj-a3-completion',
): ReadingV2DerivedProjection => {
  const base = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['sentence-completion'].studentSafe;
  return {
    ...base,
    projectionId,
    content: {
      ...base.content,
      stimuli: base.content.stimuli.map((stimulus, index) => (
        index === 0 && stimulus.content.kind === 'passage-content'
          ? {
              ...stimulus,
              content: {
                ...stimulus.content,
                paragraphs: [
                  {
                    anchorId: 'p-1',
                    itemId: 'p-1',
                    label: 'A',
                    text: 'Solar energy storage helps coastal towns survive long winter storms cleanly.',
                  },
                ],
              },
            }
          : stimulus
      )),
    },
  };
};

const mockSelectionOnTextNode = (textNode: Text, start: number, end: number) => {
  const range = document.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, end);
  range.getBoundingClientRect = () => ({
    x: 120,
    y: 140,
    top: 140,
    bottom: 160,
    left: 100,
    right: 180,
    width: 80,
    height: 20,
    toJSON: () => ({}),
  }) as DOMRect;
  const text = textNode.textContent?.slice(start, end) ?? '';
  const removeAllRanges = vi.fn();
  vi.spyOn(window, 'getSelection').mockReturnValue({
    isCollapsed: false,
    anchorNode: textNode,
    rangeCount: 1,
    getRangeAt: () => range,
    toString: () => text,
    removeAllRanges,
  } as unknown as Selection);
  return { range, removeAllRanges };
};

const getFirstTextNode = (element: HTMLElement): Text => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const node = walker.nextNode();
  if (!node || node.nodeType !== Node.TEXT_NODE) {
    throw new Error('Expected a text node inside element');
  }
  return node as Text;
};

interface HostHarnessProps {
  readonly detectCopyPaste: boolean;
  readonly detectKeyboardShortcuts: boolean;
  readonly projection?: ReadingV2DerivedProjection;
  readonly persistenceKey?: string;
  readonly onIntegrityEvent: (event: IntegrityEvent) => void;
  readonly onAction?: (action: ReadingV2RuntimeAction, metadata?: Readonly<Record<string, unknown>>) => void;
}

function ReadingV2AntiCheatHostHarness({
  detectCopyPaste,
  detectKeyboardShortcuts,
  projection = createPassageCompletionProjection(),
  persistenceKey = 'reading-v2:a3-test:attempt-1',
  onIntegrityEvent,
  onAction,
}: HostHarnessProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const bridgeRef = useRef<ReadingV2InternalCopyPasteBridge | null>(null);

  const shouldAllowInternalCopy = useCallback(
    (event: Event) => bridgeRef.current?.shouldAllowInternalCopy(event) ?? false,
    [],
  );
  const shouldAllowInternalPaste = useCallback(
    (event: Event) => bridgeRef.current?.shouldAllowInternalPaste(event) ?? false,
    [],
  );

  const restrict = detectCopyPaste || detectKeyboardShortcuts;

  useAntiCopyPaste({
    enabled: restrict,
    containerRef: containerRef as React.RefObject<HTMLElement>,
    listenOnDocument: true,
    onEvent: onIntegrityEvent,
    detectKeyboardShortcuts: restrict,
    shouldAllowInternalCopy,
    shouldAllowInternalPaste,
  });

  return (
    <div ref={containerRef} data-testid="host-anti-cheat-container">
      <ReadingV2RuntimeShell
        projection={projection}
        persistenceKey={persistenceKey}
        onAction={onAction}
        restrictCopyPaste={restrict}
        internalCopyPasteBridgeRef={bridgeRef}
      />
    </div>
  );
}

describe('ReadingV2RuntimeShell Slice A3 (<=5 Words Passage Copy/Paste & Anti-Select Fix)', () => {
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await storage.remove('reading-v2:a3-attempt-a');
    await storage.remove('reading-v2:a3-attempt-b');
  });

  it('OFF x OFF: does NOT intercept native copy/paste or keyboard shortcuts', () => {
    setViewport(1366, 900);
    const onIntegrityEvent = vi.fn();
    render(
      <ReadingV2AntiCheatHostHarness
        detectCopyPaste={false}
        detectKeyboardShortcuts={false}
        onIntegrityEvent={onIntegrityEvent}
      />,
    );

    const passage = screen.getByLabelText('Reading passage');
    const paragraphSpan = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor="p-1"]')!;
    const textNode = getFirstTextNode(paragraphSpan);
    mockSelectionOnTextNode(textNode, 0, 12); // "Solar energy"

    const copyKeyEvent = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true, bubbles: true });
    passage.dispatchEvent(copyKeyEvent);
    const copyEvent = new Event('copy', { cancelable: true, bubbles: true });
    passage.dispatchEvent(copyEvent);

    const input = screen.getAllByRole('textbox')[0] as HTMLInputElement;
    act(() => {
      input.focus();
    });
    const pasteKeyEvent = new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, cancelable: true, bubbles: true });
    input.dispatchEvent(pasteKeyEvent);
    const pasteEvent = new Event('paste', { cancelable: true, bubbles: true });
    input.dispatchEvent(pasteEvent);

    expect(copyKeyEvent.defaultPrevented).toBe(false);
    expect(copyEvent.defaultPrevented).toBe(false);
    expect(pasteKeyEvent.defaultPrevented).toBe(false);
    expect(pasteEvent.defaultPrevented).toBe(false);
    expect(onIntegrityEvent).not.toHaveBeenCalled();
    expect(screen.getByTestId('host-anti-cheat-container')).not.toHaveClass('anti-select');
  });

  it('ON x ON: allows <=5 words passage copy -> completion input paste with 0 violations, e.preventDefault(), one-shot clear, and blocks >5 words / outside / external / notes paste', () => {
    setViewport(1366, 900);
    const onIntegrityEvent = vi.fn();
    const onAction = vi.fn();
    render(
      <ReadingV2AntiCheatHostHarness
        detectCopyPaste
        detectKeyboardShortcuts
        onIntegrityEvent={onIntegrityEvent}
        onAction={onAction}
      />,
    );

    const hostContainer = screen.getByTestId('host-anti-cheat-container');
    expect(hostContainer).toHaveClass('anti-select');

    const passage = screen.getByLabelText('Reading passage');
    expect(passage).toHaveAttribute('data-allow-select', 'true');
    const paragraphSpan = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor="p-1"]')!;
    const textNode = getFirstTextNode(paragraphSpan);

    // 1. Copy 5 words ("Solar energy storage helps coastal") via Ctrl+C -> allowed, 0 violations
    mockSelectionOnTextNode(textNode, 0, 34);
    const copy5KeyEvent = new KeyboardEvent('keydown', { key: 'C', ctrlKey: true, cancelable: true, bubbles: true });
    act(() => {
      passage.dispatchEvent(copy5KeyEvent);
    });
    expect(copy5KeyEvent.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).not.toHaveBeenCalled();
    expect(onAction).toHaveBeenCalledWith('internalCopy', expect.objectContaining({ wordCount: 5 }));

    // 2. Paste into completion input via Ctrl+V -> inserts text, 0 violations, clears buffer
    const input = screen.getAllByRole('textbox')[0] as HTMLInputElement;
    expect(input).toHaveAttribute('data-reading-v2-completion-input', 'true');
    input.focus();
    const pasteKeyEvent = new KeyboardEvent('keydown', { key: 'V', ctrlKey: true, cancelable: true, bubbles: true });
    act(() => {
      input.dispatchEvent(pasteKeyEvent);
    });
    expect(pasteKeyEvent.defaultPrevented).toBe(true);
    expect(input.value).toBe('Solar energy storage helps coastal');
    expect(onIntegrityEvent).not.toHaveBeenCalled();
    expect(onAction).toHaveBeenCalledWith('internalPaste', expect.objectContaining({ wordCount: 5 }));

    // 3. One-shot: second Ctrl+V immediately after has empty buffer -> blocked & counted
    const secondPasteKeyEvent = new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, cancelable: true, bubbles: true });
    act(() => {
      input.dispatchEvent(secondPasteKeyEvent);
    });
    expect(secondPasteKeyEvent.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).toHaveBeenCalledTimes(1);
    expect(onIntegrityEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'keyboard_shortcut', details: 'Ctrl+V', counted: true }),
    );

    // 4. 6 words copy ("Solar energy storage helps coastal towns") -> rejected & counted
    mockSelectionOnTextNode(textNode, 0, 40);
    const copy6Event = new Event('copy', { cancelable: true, bubbles: true });
    act(() => {
      passage.dispatchEvent(copy6Event);
    });
    expect(copy6Event.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).toHaveBeenCalledTimes(2);
    expect(onIntegrityEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'copy_attempt', counted: true }),
    );

    // 5. Copy outside passage (from question prompt text) -> rejected & counted
    const questionPanel = document.querySelector<HTMLElement>('.reading-v2-runtime__section-questions')!;
    expect(questionPanel).toHaveAttribute('data-allow-select', 'true');
    const questionTextNode = getFirstTextNode(questionPanel.querySelector<HTMLElement>('.reading-v2-runtime__completion-line')!);
    mockSelectionOnTextNode(questionTextNode, 0, 6);
    const outsideCopyEvent = new Event('copy', { cancelable: true, bubbles: true });
    act(() => {
      questionPanel.dispatchEvent(outsideCopyEvent);
    });
    expect(outsideCopyEvent.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).toHaveBeenCalledTimes(3);
    expect(onIntegrityEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'copy_attempt', counted: true }),
    );

    // 6. Paste into Notes textarea is NEVER allowed even with a valid buffer
    mockSelectionOnTextNode(textNode, 0, 12); // "Solar energy"
    act(() => {
      passage.dispatchEvent(new Event('copy', { cancelable: true, bubbles: true }));
    });
    expect(onIntegrityEvent).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByRole('button', { name: /Notes/i }));
    const notesTextarea = screen.getByLabelText('New note');
    expect(notesTextarea).not.toHaveAttribute('data-reading-v2-completion-input');
    const notesPasteEvent = new Event('paste', { cancelable: true, bubbles: true });
    act(() => {
      notesTextarea.dispatchEvent(notesPasteEvent);
    });
    expect(notesPasteEvent.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).toHaveBeenCalledTimes(4);
    expect(onIntegrityEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'paste_attempt', counted: true }),
    );
  });

  it('ON x OFF: allows <=5 words via copy/paste events with 0 violations and counts >5 words & external paste', () => {
    setViewport(1366, 900);
    const onIntegrityEvent = vi.fn();
    render(
      <ReadingV2AntiCheatHostHarness
        detectCopyPaste
        detectKeyboardShortcuts={false}
        onIntegrityEvent={onIntegrityEvent}
      />,
    );

    const passage = screen.getByLabelText('Reading passage');
    const paragraphSpan = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor="p-1"]')!;
    const textNode = getFirstTextNode(paragraphSpan);

    // <= 5 words via copy -> paste events
    mockSelectionOnTextNode(textNode, 0, 12); // "Solar energy"
    const copyEvent = new Event('copy', { cancelable: true, bubbles: true });
    act(() => {
      passage.dispatchEvent(copyEvent);
    });
    expect(copyEvent.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).not.toHaveBeenCalled();

    const input = screen.getAllByRole('textbox')[0] as HTMLInputElement;
    act(() => {
      input.focus();
    });
    const pasteEvent = new Event('paste', { cancelable: true, bubbles: true });
    act(() => {
      input.dispatchEvent(pasteEvent);
    });
    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(input.value).toBe('Solar energy');
    expect(onIntegrityEvent).not.toHaveBeenCalled();

    // External paste (buffer now empty) -> counted as paste_attempt
    const externalPaste = new Event('paste', { cancelable: true, bubbles: true });
    act(() => {
      input.dispatchEvent(externalPaste);
    });
    expect(externalPaste.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).toHaveBeenCalledTimes(1);
    expect(onIntegrityEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'paste_attempt', counted: true }),
    );
  });

  it('OFF x ON: allows <=5 words via Ctrl+C / Ctrl+V with 0 violations and counts >5 words & external Ctrl+V', () => {
    setViewport(1366, 900);
    const onIntegrityEvent = vi.fn();
    render(
      <ReadingV2AntiCheatHostHarness
        detectCopyPaste={false}
        detectKeyboardShortcuts
        onIntegrityEvent={onIntegrityEvent}
      />,
    );

    const passage = screen.getByLabelText('Reading passage');
    const paragraphSpan = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor="p-1"]')!;
    const textNode = getFirstTextNode(paragraphSpan);

    // <= 5 words via Ctrl+C -> Ctrl+V
    mockSelectionOnTextNode(textNode, 0, 20); // "Solar energy storage"
    const copyKey = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true, bubbles: true });
    act(() => {
      passage.dispatchEvent(copyKey);
    });
    expect(copyKey.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).not.toHaveBeenCalled();

    const input = screen.getAllByRole('textbox')[0] as HTMLInputElement;
    act(() => {
      input.focus();
    });
    const pasteKey = new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, cancelable: true, bubbles: true });
    act(() => {
      input.dispatchEvent(pasteKey);
    });
    expect(pasteKey.defaultPrevented).toBe(true);
    expect(input.value).toBe('Solar energy storage');
    expect(onIntegrityEvent).not.toHaveBeenCalled();

    // 6 words via Ctrl+C -> blocked & counted as keyboard_shortcut
    mockSelectionOnTextNode(textNode, 0, 40);
    const blockedCopyKey = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true, bubbles: true });
    act(() => {
      passage.dispatchEvent(blockedCopyKey);
    });
    expect(blockedCopyKey.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).toHaveBeenCalledTimes(1);
    expect(onIntegrityEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'keyboard_shortcut', details: 'Ctrl+C', counted: true }),
    );
  });

  it('expires the internal copy buffer after 60s and clears it on attempt/projection change', () => {
    vi.useFakeTimers();
    setViewport(1366, 900);
    const onIntegrityEvent = vi.fn();
    const { rerender } = render(
      <ReadingV2AntiCheatHostHarness
        detectCopyPaste
        detectKeyboardShortcuts
        projection={createPassageCompletionProjection('proj-a3-1')}
        persistenceKey="reading-v2:a3-test:attempt-1"
        onIntegrityEvent={onIntegrityEvent}
      />,
    );

    const passage = screen.getByLabelText('Reading passage');
    const paragraphSpan = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor="p-1"]')!;
    const textNode = getFirstTextNode(paragraphSpan);

    // Copy 2 words then advance 61 seconds -> paste rejected & counted
    mockSelectionOnTextNode(textNode, 0, 12);
    act(() => {
      passage.dispatchEvent(new Event('copy', { cancelable: true, bubbles: true }));
    });
    expect(onIntegrityEvent).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(61_000);
    });

    const input = screen.getAllByRole('textbox')[0] as HTMLInputElement;
    act(() => {
      input.focus();
    });
    act(() => {
      input.dispatchEvent(new Event('paste', { cancelable: true, bubbles: true }));
    });
    expect(input.value).toBe('');
    expect(onIntegrityEvent).toHaveBeenCalledTimes(1);

    // Copy again, then switch projectionId -> buffer cleared, paste rejected & counted
    mockSelectionOnTextNode(textNode, 0, 12);
    act(() => {
      passage.dispatchEvent(new Event('copy', { cancelable: true, bubbles: true }));
    });
    expect(onIntegrityEvent).toHaveBeenCalledTimes(1);

    rerender(
      <ReadingV2AntiCheatHostHarness
        detectCopyPaste
        detectKeyboardShortcuts
        projection={createPassageCompletionProjection('proj-a3-2')}
        persistenceKey="reading-v2:a3-test:attempt-2"
        onIntegrityEvent={onIntegrityEvent}
      />,
    );

    const nextInput = screen.getAllByRole('textbox')[0] as HTMLInputElement;
    act(() => {
      nextInput.focus();
    });
    act(() => {
      nextInput.dispatchEvent(new Event('paste', { cancelable: true, bubbles: true }));
    });
    expect(nextInput.value).toBe('');
    expect(onIntegrityEvent).toHaveBeenCalledTimes(2);
  });

  it('mobile: shows Copy (≤5w) in passage selection popover only for 1..5 words and supports 1-tap Paste chip on focused completion input with 0 violations', () => {
    setViewport(390, 844);
    const onIntegrityEvent = vi.fn();
    render(
      <ReadingV2AntiCheatHostHarness
        detectCopyPaste
        detectKeyboardShortcuts
        onIntegrityEvent={onIntegrityEvent}
      />,
    );

    const passage = screen.getByLabelText('Reading passage');
    const paragraphSpan = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor="p-1"]')!;
    const textNode = getFirstTextNode(paragraphSpan);

    // Select 6 words -> Copy button MUST NOT appear in popover
    mockSelectionOnTextNode(textNode, 0, 40);
    fireEvent.mouseUp(passage);
    const popover6 = screen.getByTestId('reading-v2-selection-popover');
    expect(within(popover6).queryByTestId('reading-v2-popover-copy-btn')).not.toBeInTheDocument();

    // Select 2 words ("Solar energy") -> Copy button appears
    mockSelectionOnTextNode(textNode, 0, 12);
    fireEvent.mouseUp(passage);
    const copyBtn = screen.getByRole('button', { name: 'Copy selected text (up to 5 words)' });
    fireEvent.click(copyBtn);

    // Open mobile Questions sheet and focus completion input -> 1-tap Paste chip appears
    fireEvent.click(screen.getByRole('button', { name: 'Open Questions' }));
    const input = screen.getAllByRole('textbox')[0] as HTMLInputElement;
    fireEvent.focusIn(input);

    const pasteBtn = screen.getByTestId('reading-v2-internal-paste-btn');
    expect(pasteBtn).toHaveAttribute('aria-label', 'Paste "Solar energy"');
    fireEvent.click(pasteBtn);

    expect(input.value).toBe('Solar energy');
    expect(screen.queryByTestId('reading-v2-internal-paste-btn')).not.toBeInTheDocument();
    expect(onIntegrityEvent).not.toHaveBeenCalled();
  });

  it('scopes the .anti-select data-allow-select CSS override to Reading V2 runtime', () => {
    const cssPath = resolve(
      process.cwd(),
      'src/components/reading-v2/runtime/styles/runtime-notes-and-polish.css',
    );
    const css = readFileSync(cssPath, 'utf8');
    expect(css).toContain('.anti-select .reading-v2-runtime [data-allow-select="true"]');
    expect(css).toContain('user-select: text;');
    expect(css).toContain('-webkit-user-select: text;');
  });

  it('handles Ctrl+C when focus is on document.body or host wrapper, deduplicates paired Ctrl+V + paste, and splices at selection range', () => {
    setViewport(1366, 900);
    const onIntegrityEvent = vi.fn();
    render(
      <ReadingV2AntiCheatHostHarness
        detectCopyPaste
        detectKeyboardShortcuts
        onIntegrityEvent={onIntegrityEvent}
      />,
    );

    const hostContainer = screen.getByTestId('host-anti-cheat-container');
    const passage = screen.getByLabelText('Reading passage');
    const paragraphSpan = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor="p-1"]')!;
    const textNode = getFirstTextNode(paragraphSpan);

    // 1. Ctrl+C dispatched on document.body (non-focusable passage) -> approved, 0 violations
    mockSelectionOnTextNode(textNode, 0, 12); // "Solar energy"
    const bodyCopyKey = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true, bubbles: true });
    act(() => {
      document.body.dispatchEvent(bodyCopyKey);
    });
    expect(bodyCopyKey.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).not.toHaveBeenCalled();

    // 2. Ctrl+C dispatched on host wrapper div -> also approved via capture listener, 0 violations
    const wrapperCopyKey = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true, bubbles: true });
    act(() => {
      hostContainer.dispatchEvent(wrapperCopyKey);
    });
    expect(wrapperCopyKey.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).not.toHaveBeenCalled();

    // 3. Splice into existing input value at selectionStart..selectionEnd
    const input = screen.getAllByRole('textbox')[0] as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'The old town' } });
    act(() => {
      input.focus();
      input.setSelectionRange(4, 7); // "old"
    });

    const pasteKey = new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, cancelable: true, bubbles: true });
    act(() => {
      input.dispatchEvent(pasteKey);
    });
    expect(pasteKey.defaultPrevented).toBe(true);
    expect(input.value).toBe('The Solar energy town');
    expect(onIntegrityEvent).not.toHaveBeenCalled();

    // 4. Independent empty-buffer paste immediately after Ctrl+V is rejected & counted (no 50ms bypass window)
    const extraPaste = new Event('paste', { cancelable: true, bubbles: true });
    act(() => {
      input.dispatchEvent(extraPaste);
    });
    expect(extraPaste.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).toHaveBeenCalledTimes(1);

    // 5. Body-focused 6-word copy, cut, and developer shortcuts are all canceled & counted
    mockSelectionOnTextNode(textNode, 0, 39); // > 5 words
    const sixWordBodyCopy = new Event('copy', { cancelable: true, bubbles: true });
    const bodyCutKey = new KeyboardEvent('keydown', { key: 'x', ctrlKey: true, cancelable: true, bubbles: true });
    const bodyDevTools = new KeyboardEvent('keydown', { key: 'F12', cancelable: true, bubbles: true });
    const bodyInspect = new KeyboardEvent('keydown', { key: 'C', ctrlKey: true, shiftKey: true, cancelable: true, bubbles: true });
    const bodyViewSource = new KeyboardEvent('keydown', { key: 'u', ctrlKey: true, cancelable: true, bubbles: true });
    act(() => {
      document.body.dispatchEvent(sixWordBodyCopy);
      document.body.dispatchEvent(bodyCutKey);
      document.body.dispatchEvent(bodyDevTools);
      document.body.dispatchEvent(bodyInspect);
      document.body.dispatchEvent(bodyViewSource);
    });
    expect(sixWordBodyCopy.defaultPrevented).toBe(true);
    expect(bodyCutKey.defaultPrevented).toBe(true);
    expect(bodyDevTools.defaultPrevented).toBe(true);
    expect(bodyInspect.defaultPrevented).toBe(true);
    expect(bodyViewSource.defaultPrevented).toBe(true);
    expect(onIntegrityEvent).toHaveBeenCalledTimes(6);
  });
});
