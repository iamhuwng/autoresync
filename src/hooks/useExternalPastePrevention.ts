/**
 * useExternalPastePrevention
 * Prevents external paste/drop into a writing textarea when enabled.
 * Internal copy/cut is tracked and allowed within 60 seconds.
 */

import { useCallback, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { toast } from '../components/modern/ToastNotification';

interface UseExternalPastePreventionOptions {
    enabled: boolean;
    initialPasteAttemptCount?: number;
}

interface PastePreventionResult {
    pasteAttemptCount: number;
    setPasteAttemptCount: Dispatch<SetStateAction<number>>;
    attachToTextarea: (textarea: HTMLTextAreaElement) => () => void;
}

const INTERNAL_COPY_TTL_MS = 60_000;

function setTextareaValueForReact(textarea: HTMLTextAreaElement, nextValue: string) {
    const prototypeSetter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
    )?.set;

    if (prototypeSetter) {
        prototypeSetter.call(textarea, nextValue);
    } else {
        textarea.value = nextValue;
    }
}

export function useExternalPastePrevention({
    enabled,
    initialPasteAttemptCount = 0,
}: UseExternalPastePreventionOptions): PastePreventionResult {
    const [pasteAttemptCount, setPasteAttemptCount] = useState(initialPasteAttemptCount);
    const lastInternalCopyRef = useRef<{ text: string; timestamp: number } | null>(null);

    const attachToTextarea = useCallback((textarea: HTMLTextAreaElement): () => void => {
        if (!enabled) {
            return () => {};
        }

        const incrementAttemptCount = () => {
            setPasteAttemptCount((current) => current + 1);
        };

        const handleCopy = () => {
            const selection = textarea.value.substring(
                textarea.selectionStart,
                textarea.selectionEnd,
            );

            if (selection) {
                lastInternalCopyRef.current = {
                    text: selection,
                    timestamp: Date.now(),
                };
            }
        };

        // Keep enforcement before insertion. IME and glide typing can commit whole phrases
        // without composition events and must never be reverted or counted as paste.
        const handlePaste = (event: ClipboardEvent) => {
            const pastedText = event.clipboardData?.getData('text/plain').replace(/\r\n?/gu, '\n') ?? '';
            const lastInternalCopy = lastInternalCopyRef.current;
            const isRecentInternalCopy = Boolean(
                lastInternalCopy
                && lastInternalCopy.text === pastedText
                && Date.now() - lastInternalCopy.timestamp < INTERNAL_COPY_TTL_MS,
            );

            if (isRecentInternalCopy) {
                event.preventDefault();
                const start = textarea.selectionStart;
                const end = textarea.selectionEnd;
                const before = textarea.value.substring(0, start);
                const after = textarea.value.substring(end);
                const nextValue = before + pastedText + after;
                setTextareaValueForReact(textarea, nextValue);
                textarea.selectionStart = textarea.selectionEnd = start + pastedText.length;
                textarea.dispatchEvent(new Event('input', { bubbles: true }));
                return;
            }

            event.preventDefault();
            incrementAttemptCount();
            toast.warning('External paste is not allowed during the writing test.');
        };

        const handleDrop = (event: DragEvent) => {
            event.preventDefault();
            incrementAttemptCount();
            toast.warning('Drag and drop is not allowed during the writing test.');
        };

        const handleDragOver = (event: DragEvent) => {
            event.preventDefault();
        };

        textarea.addEventListener('copy', handleCopy);
        textarea.addEventListener('cut', handleCopy);
        textarea.addEventListener('paste', handlePaste);
        textarea.addEventListener('drop', handleDrop);
        textarea.addEventListener('dragover', handleDragOver);

        return () => {
            textarea.removeEventListener('copy', handleCopy);
            textarea.removeEventListener('cut', handleCopy);
            textarea.removeEventListener('paste', handlePaste);
            textarea.removeEventListener('drop', handleDrop);
            textarea.removeEventListener('dragover', handleDragOver);
        };
    }, [enabled]);

    return {
        pasteAttemptCount,
        setPasteAttemptCount,
        attachToTextarea,
    };
}
