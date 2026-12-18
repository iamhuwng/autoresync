import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import {
  IntegrityAttemptProvider,
  useIntegrityAttempt,
  attachInputGuard,
  attachAwayTracker,
  createIntegrityOutbox,
  type IntegrityRuntimeConfig,
} from '../index';
import type { IntegrityBatchUploadEvent } from '../../../services/homeworkIntegrityBatchClient';

vi.mock('../../../components/modern/ToastNotification', () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('../../../services/homeworkIntegrityBatchClient', () => ({
  uploadIntegrityBatch: vi.fn(async () => ({
    ok: true,
    status: 200,
    acceptedBatchIds: ['b_1'],
    attemptToken: 'refreshed-token-1',
  })),
}));

import { uploadIntegrityBatch } from '../../../services/homeworkIntegrityBatchClient';

function createClipboardEvent(type: 'paste' | 'copy' | 'cut', text: string): Event {
  const event = new Event(type, { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (mime: string) => (mime === 'text/plain' ? text : ''),
    },
  });
  return event;
}

describe('Homework Integrity v2 client runtime', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps Open Homework and Solo Practice completely unblocked', () => {
    const openConfig: IntegrityRuntimeConfig = {
      attemptId: 'hw_att_open_1',
      homeworkId: 'hw-open',
      mode: 'open',
      timed: false,
      skill: 'writing',
      guardFlags: { pastePrevention: false, copyOutDetection: false, bulkInputDetection: false },
    };

    const { getByTestId, rerender } = render(
      <IntegrityAttemptProvider config={openConfig}>
        <textarea data-testid="essay" data-integrity-surface="answer" />
      </IntegrityAttemptProvider>,
    );

    const textarea = getByTestId('essay') as HTMLTextAreaElement;
    const pasteEvent = createClipboardEvent('paste', 'External pasted essay paragraph');
    textarea.dispatchEvent(pasteEvent);
    expect(pasteEvent.defaultPrevented).toBe(false);

    const ctxEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 50 });
    textarea.dispatchEvent(ctxEvent);
    expect(ctxEvent.defaultPrevented).toBe(false);

    // Solo practice (config = null) is equally untouched
    rerender(
      <IntegrityAttemptProvider config={null}>
        <textarea data-testid="essay" data-integrity-surface="answer" />
      </IntegrityAttemptProvider>,
    );
    const soloPaste = createClipboardEvent('paste', 'Solo paste');
    textarea.dispatchEvent(soloPaste);
    expect(soloPaste.defaultPrevented).toBe(false);
    expect(uploadIntegrityBatch).not.toHaveBeenCalled();
  });

  it('blocks external paste on [data-integrity-surface="answer"], allows normalized internal paste, preserves Vietnamese IME, and detects bulk input non-destructively', () => {
    const events: IntegrityBatchUploadEvent[] = [];
    let internalClip: string | null = null;
    const container = document.createElement('div');
    container.innerHTML = `
      <div data-testid="prompt">The quick brown fox jumps over the lazy dog in this reading passage.</div>
      <textarea data-testid="answer" data-integrity-surface="answer"></textarea>
    `;
    document.body.appendChild(container);
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;

    const guard = attachInputGuard({
      container,
      skill: 'reading',
      guardFlags: { pastePrevention: true, copyOutDetection: true, bulkInputDetection: true },
      clientId: 'tab-1',
      now: () => 1_700_000_000_000,
      onEvent: (e) => events.push(e),
      getInternalClipboard: () => internalClip,
      setInternalClipboard: (val) => { internalClip = val; },
    });

    try {
      // Attributes applied on monitored answer input
      expect(textarea.getAttribute('translate')).toBe('no');
      expect(textarea.getAttribute('spellcheck')).toBe('false');

      // 1. External paste on [data-integrity-surface="answer"] MUST be blocked!
      const externalPaste = createClipboardEvent('paste', 'Copied from ChatGPT');
      textarea.dispatchEvent(externalPaste);
      expect(externalPaste.defaultPrevented).toBe(true);
      expect(events.map((e) => e.type)).toContain('blocked_paste');

      // 2. Copy inside own answer -> internal paste with CRLF normalization MUST be allowed!
      textarea.value = 'Line one\nLine two';
      textarea.setSelectionRange(0, textarea.value.length);
      const internalCopy = createClipboardEvent('copy', '');
      textarea.dispatchEvent(internalCopy);
      expect(internalClip).toBe('Line one\nLine two');

      const internalPaste = createClipboardEvent('paste', 'Line one\r\nLine two');
      textarea.dispatchEvent(internalPaste);
      expect(internalPaste.defaultPrevented).toBe(false);

      // 3. Vietnamese IME Telex/VNI composition MUST NOT trigger bulk_input_detected or mutate value!
      textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      textarea.value = 'Tiếng Việt có dấu rất đẹp';
      textarea.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        isComposing: true,
        data: 'Tiếng Việt có dấu rất đẹp',
        inputType: 'insertCompositionText',
      }));
      textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      expect(events.filter((e) => e.type === 'bulk_input_detected')).toHaveLength(0);
      expect(textarea.value).toBe('Tiếng Việt có dấu rất đẹp');

      // 4. Multi-word voice/bulk input logs bulk_input_detected NON-DESTRUCTIVELY (never deletes text!)
      const beforeBulk = textarea.value;
      const voiceChunk = 'this entire sentence came from voice dictation';
      textarea.value = `${beforeBulk} ${voiceChunk}`;
      textarea.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        isComposing: false,
        data: voiceChunk,
        inputType: 'insertText',
      }));
      expect(events.filter((e) => e.type === 'bulk_input_detected')).toHaveLength(1);
      expect(textarea.value).toBe(`${beforeBulk} ${voiceChunk}`);
    } finally {
      guard.dispose();
      // Original attributes restored cleanly on dispose
      expect(textarea.getAttribute('translate')).toBeNull();
      expect(textarea.getAttribute('spellcheck')).toBeNull();
      container.remove();
    }
  });

  it('yields SafeContextMenu to inner prevented handlers (Reading MCQ cross-out) and touch long-press', () => {
    const monitoredConfig: IntegrityRuntimeConfig = {
      attemptId: 'hw_att_mon_1',
      homeworkId: 'hw-1',
      mode: 'monitored',
      timed: true,
      skill: 'reading',
      guardFlags: { pastePrevention: true, copyOutDetection: true, bulkInputDetection: true },
    };

    const { getByTestId, queryByRole } = render(
      <IntegrityAttemptProvider config={monitoredConfig}>
        <button
          type="button"
          data-testid="mcq-option"
          onContextMenu={(e) => e.preventDefault()}
        >
          Option A
        </button>
        <textarea data-testid="box" />
      </IntegrityAttemptProvider>,
    );

    // Inner Reading MCQ cross-out calls preventDefault() -> SafeContextMenu MUST yield!
    fireEvent.contextMenu(getByTestId('mcq-option'));
    expect(queryByRole('menu')).toBeNull();

    // Touch long-press -> SafeContextMenu MUST NOT open!
    const box = getByTestId('box');
    const touchDown = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(touchDown, 'pointerType', { value: 'touch' });
    box.dispatchEvent(touchDown);
    const touchCtx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    box.dispatchEvent(touchCtx);
    expect(touchCtx.defaultPrevented).toBe(false);
    expect(queryByRole('menu')).toBeNull();

    // Desktop mouse right-click -> SafeContextMenu opens!
    const mouseDown = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(mouseDown, 'pointerType', { value: 'mouse' });
    box.dispatchEvent(mouseDown);
    fireEvent.contextMenu(box, { clientX: 120, clientY: 140 });
    expect(queryByRole('menu')).not.toBeNull();
  });

  it('merges blur+visibilitychange within 1s, tags duringAudio, and flushes Writing points before submit', async () => {
    const events: IntegrityBatchUploadEvent[] = [];
    let currentTime = 1_000_000;
    let audioPlaying = true;

    const tracker = attachAwayTracker({
      attemptId: 'hw_att_away_1',
      clientId: 'tab-away',
      isAudioPlaying: () => audioPlaying,
      now: () => currentTime,
      onEvent: (e) => events.push(e),
    });

    try {
      window.dispatchEvent(new Event('blur'));
      currentTime += 200;
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));

      // Only one exit_started despite blur + hidden within 200ms
      expect(events.filter((e) => e.type === 'exit_started')).toHaveLength(1);
      expect(events[0].duringAudio).toBe(true);

      currentTime += 12_500;
      audioPlaying = false;
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));

      const ended = events.find((e) => e.type === 'exit_ended');
      expect(ended).toBeDefined();
      expect(ended?.durationMs).toBe(12_700);
      expect(ended?.duringAudio).toBe(true);
    } finally {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      tracker.dispose();
    }

    // Provider pre-submit flushNow() emits Writing checkpoint & calls uploadIntegrityBatch
    let capturedFlush: (() => Promise<void>) | null = null;
    let capturedRecordWriting: ((words: number) => void) | null = null;
    function Harness() {
      const ctx = useIntegrityAttempt();
      capturedFlush = ctx.flushNow;
      capturedRecordWriting = ctx.recordWritingActivity;
      return null;
    }

    render(
      <IntegrityAttemptProvider
        config={{
          attemptId: 'hw_att_writing_1',
          homeworkId: 'hw-w1',
          mode: 'monitored',
          timed: true,
          skill: 'writing',
          guardFlags: { pastePrevention: true, copyOutDetection: true, bulkInputDetection: true },
          attemptToken: 'tok-init',
        }}
      >
        <Harness />
      </IntegrityAttemptProvider>,
    );

    await act(async () => {
      capturedRecordWriting?.(185);
      await capturedFlush?.();
    });

    expect(uploadIntegrityBatch).toHaveBeenCalledTimes(1);
    const firstArg = vi.mocked(uploadIntegrityBatch).mock.calls[0][0];
    expect(firstArg.attemptId).toBe('hw_att_writing_1');
    expect(firstArg.writingPoints).toHaveLength(1);
    expect(firstArg.writingPoints?.[0].wordCount).toBe(185);

    // Outbox clears silently on 409 ATTEMPT_SEALED
    vi.mocked(uploadIntegrityBatch).mockResolvedValueOnce({ ok: false, status: 409, sealed: true });
    const outbox = createIntegrityOutbox({
      attemptId: 'hw_att_sealed',
      clientId: 'tab-s',
      flushIntervalMs: 60_000,
    });
    outbox.enqueueEvent({ type: 'blocked_paste', at: 1_700_000_000_000 });
    await outbox.flushNow();
    // Subsequent flush is a no-op because attempt is marked sealed
    vi.mocked(uploadIntegrityBatch).mockClear();
    await outbox.flushNow();
    expect(uploadIntegrityBatch).not.toHaveBeenCalled();
    outbox.dispose();
  });
});
