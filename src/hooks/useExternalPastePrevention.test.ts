import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useExternalPastePrevention } from './useExternalPastePrevention';

const { mockToastWarning } = vi.hoisted(() => ({
    mockToastWarning: vi.fn(),
}));

vi.mock('../components/modern/ToastNotification', () => ({
    toast: {
        warning: (...args: unknown[]) => mockToastWarning(...args),
    },
}));

function createPasteEvent(text: string) {
    const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', {
        value: {
            getData: (type: string) => (type === 'text/plain' ? text : ''),
        },
    });
    return event;
}

describe('useExternalPastePrevention', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        document.body.innerHTML = '';
    });

    afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        document.body.innerHTML = '';
    });

    it('blocks only external paste and drop before insertion when enabled', () => {
        const { result } = renderHook(() => useExternalPastePrevention({ enabled: true }));
        const textarea = document.createElement('textarea');
        const cleanup = result.current.attachToTextarea(textarea);

        const pasteEvent = createPasteEvent('external text');
        act(() => {
            textarea.dispatchEvent(pasteEvent);
        });
        expect(pasteEvent.defaultPrevented).toBe(true);
        expect(result.current.pasteAttemptCount).toBe(1);

        const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
        act(() => {
            textarea.dispatchEvent(dropEvent);
        });
        expect(dropEvent.defaultPrevented).toBe(true);
        expect(result.current.pasteAttemptCount).toBe(2);

        cleanup();
    });

    it('allows recent internal copy and paste without increasing the count', () => {
        const { result } = renderHook(() => useExternalPastePrevention({ enabled: true }));
        const textarea = document.createElement('textarea');
        const cleanup = result.current.attachToTextarea(textarea);

        textarea.value = 'hello';
        textarea.selectionStart = 0;
        textarea.selectionEnd = 5;
        act(() => {
            textarea.dispatchEvent(new Event('copy', { bubbles: true }));
        });

        textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
        const pasteEvent = createPasteEvent('hello');
        act(() => {
            textarea.dispatchEvent(pasteEvent);
        });

        expect(pasteEvent.defaultPrevented).toBe(true);
        expect(textarea.value).toBe('hellohello');
        expect(result.current.pasteAttemptCount).toBe(0);

        cleanup();
    });

    it('allows paste when disabled and leaves the count unchanged', () => {
        const { result } = renderHook(() => useExternalPastePrevention({ enabled: false }));
        const textarea = document.createElement('textarea');
        const cleanup = result.current.attachToTextarea(textarea);

        const pasteEvent = createPasteEvent('external text');
        act(() => {
            textarea.dispatchEvent(pasteEvent);
        });

        expect(pasteEvent.defaultPrevented).toBe(false);
        expect(result.current.pasteAttemptCount).toBe(0);

        cleanup();
    });

    it('announces blocks via the shared toast system and allows undo and IME composition', () => {
        const { result } = renderHook(() => useExternalPastePrevention({ enabled: true }));
        const textarea = document.createElement('textarea');
        const cleanup = result.current.attachToTextarea(textarea);

        mockToastWarning.mockClear();
        act(() => {
            textarea.dispatchEvent(createPasteEvent('external text'));
        });
        expect(mockToastWarning).toHaveBeenCalledWith(
            'External paste is not allowed during the writing test.',
        );
        expect(document.body.textContent).not.toContain('External paste is not allowed');

        // Undo restoring > 10 chars should be permitted without incrementing count
        act(() => {
            textarea.value = '';
            const beforeUndo = new Event('beforeinput', { bubbles: true });
            Object.defineProperty(beforeUndo, 'inputType', { value: 'historyUndo' });
            textarea.dispatchEvent(beforeUndo);
            textarea.value = 'Restored paragraph from undo history.';
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(textarea.value).toBe('Restored paragraph from undo history.');
        expect(result.current.pasteAttemptCount).toBe(1);

        // IME composition commit > 10 chars should be permitted
        act(() => {
            textarea.dispatchEvent(new Event('compositionstart', { bubbles: true }));
            textarea.value += ' tiếng Việt có dấu dài hơn mười ký tự';
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
            textarea.dispatchEvent(new Event('compositionend', { bubbles: true }));
        });
        expect(result.current.pasteAttemptCount).toBe(1);

        // UniKey/EVKey can commit a multi-word burst without composition events.
        act(() => {
            textarea.value = '';
            textarea.dispatchEvent(new Event('beforeinput', { bubbles: true }));
            textarea.value = 'Tôi đang gõ tiếng Việt';
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(textarea.value).toBe('Tôi đang gõ tiếng Việt');
        expect(result.current.pasteAttemptCount).toBe(1);
        expect(mockToastWarning).toHaveBeenCalledTimes(1);

        cleanup();
    });

    it.each([
        ['UniKey / EVKey (no composition)', 'insertText', 'Tôi đang gõ tiếng Việt.'],
        ['Telex composition', 'insertCompositionText', 'Cộng hoà xã hội chủ nghĩa Việt Nam'],
        ['mobile glide replacement', 'insertReplacementText', 'Tôi yêu trường học của mình.'],
        ['voice', 'insertText', 'I am writing an essay using voice input.'],
        ['undo', 'historyUndo', 'A previously deleted sentence.'],
        ['redo', 'historyRedo', 'A previously deleted sentence.'],
    ])('preserves %s without a paste warning or a second input event', (_, inputType, text) => {
        const { result } = renderHook(() => useExternalPastePrevention({ enabled: true }));
        const textarea = document.createElement('textarea');
        const cleanup = result.current.attachToTextarea(textarea);
        const input = vi.fn();
        textarea.addEventListener('input', input);
        mockToastWarning.mockClear();
        act(() => {
            textarea.dispatchEvent(new InputEvent('beforeinput', { inputType, data: text, bubbles: true }));
            textarea.value = text;
            textarea.setSelectionRange(3, 3);
            textarea.dispatchEvent(new InputEvent('input', { inputType, data: text, bubbles: true }));
        });
        expect(textarea.value).toBe(text);
        expect(textarea.selectionStart).toBe(3);
        expect(input).toHaveBeenCalledTimes(1);
        expect(result.current.pasteAttemptCount).toBe(0);
        expect(mockToastWarning).not.toHaveBeenCalled();
        cleanup();
    });

    it('recognizes a Windows multiline cut across tasks, then expires the buffer', () => {
        const { result } = renderHook(() => useExternalPastePrevention({ enabled: true }));
        const first = document.createElement('textarea');
        const second = document.createElement('textarea');
        const detach = [first, second].map(result.current.attachToTextarea);
        first.value = 'Một\nHai';
        first.select();
        first.dispatchEvent(new Event('cut'));
        second.dispatchEvent(createPasteEvent('Một\r\nHai'));
        expect(second.value).toBe(first.value);
        expect(result.current.pasteAttemptCount).toBe(0);
        vi.advanceTimersByTime(60_000);
        const expired = createPasteEvent(first.value);
        act(() => { second.dispatchEvent(expired); });
        expect(expired.defaultPrevented).toBe(true);
        expect(second.value).toBe(first.value);
        expect(result.current.pasteAttemptCount).toBe(1);
        detach.forEach(cleanup => cleanup());
        expect(second.dispatchEvent(createPasteEvent('external'))).toBe(true);
    });
});
