/**
 * WritingEditor
 * Distraction-free official IELTS on Computer (Inspera) plain-text writing canvas.
 * Preserves external paste prevention and factual live word counter.
 * NO MANTINE.
 */

import { useEffect, useRef } from 'react';
import './WritingTestPage.css';

interface WritingEditorProps {
    value: string;
    onChange: (text: string) => void;
    disabled: boolean;
    attachToTextarea?: (textarea: HTMLTextAreaElement) => (() => void) | void;
    taskNumber?: number;
}

export default function WritingEditor({
    value,
    onChange,
    disabled,
    attachToTextarea,
    taskNumber,
}: WritingEditorProps) {
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        if (textareaRef.current && attachToTextarea) {
            return attachToTextarea(textareaRef.current);
        }

        return undefined;
    }, [attachToTextarea]);

    const wordCount = value.trim()
        ? value.trim().split(/\s+/).filter((word: string) => word.length > 0).length
        : 0;

    return (
        <div className="wtp-editor-wrapper">
            <textarea
                ref={textareaRef}
                className="wtp-editor-textarea"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                disabled={disabled}
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                aria-label={taskNumber ? `Task ${taskNumber} essay editor` : 'Essay editor'}
                placeholder="Write your response here..."
            />
            <div className="wtp-word-counter">
                <span className="wtp-word-count" aria-live="polite">
                    Words: {wordCount}
                </span>
            </div>
        </div>
    );
}
