/**
 * THCSErrorIdentification — Native Soft Iris error identification editor.
 * Zero @mantine/core imports; supports readOnly mode.
 */
import React, { useRef } from 'react';
import './THCSStudio.css';

interface THCSErrorIdentificationProps {
    questionText: string;
    underlinedParts: string;
    correctAnswer: '' | 'A' | 'B' | 'C' | 'D';
    readOnly?: boolean;
    onUpdate: (updates: {
        questionText?: string;
        underlinedParts?: string;
        correctAnswer?: '' | 'A' | 'B' | 'C' | 'D';
    }) => void;
}

const LABELS = ['A', 'B', 'C', 'D'] as const;

function extractParts(text: string): string[] {
    const matches = text.match(/\{\{(.*?)\}\}/g) || [];
    return matches.map((m) => m.slice(2, -2));
}

function normalizeErrorMarkup(value: string): string {
    return value.replace(/\[([^\[\]]+)\]/g, '{{$1}}');
}

function renderPreview(
    text: string,
    correctAnswer: '' | 'A' | 'B' | 'C' | 'D',
    readOnly: boolean,
    onSelectKey: (letter: 'A' | 'B' | 'C' | 'D') => void,
): React.ReactNode {
    if (!text) return null;
    const parts = text.split(/(\{\{.*?\}\})/g);
    let partIndex = 0;

    return parts.map((part, i) => {
        if (part.startsWith('{{') && part.endsWith('}}')) {
            const label = LABELS[partIndex];
            partIndex++;
            if (!label) {
                return <span key={i}>{part.slice(2, -2)}</span>;
            }
            const isSelected = correctAnswer === label;
            return (
                <button
                    key={i}
                    type="button"
                    disabled={readOnly}
                    onClick={() => !readOnly && onSelectKey(label)}
                    title={readOnly ? undefined : `Click to mark (${label}) as the error`}
                    style={{
                        display: 'inline',
                        border: 0,
                        padding: '0.08rem 0.28rem',
                        margin: '0 0.08rem',
                        borderRadius: '4px',
                        background: isSelected ? 'var(--thcs-wash-active)' : 'transparent',
                        cursor: readOnly ? 'default' : 'pointer',
                        font: 'inherit',
                    }}
                >
                    <u style={{ color: isSelected ? 'var(--thcs-indigo)' : 'var(--thcs-indigo-slate)', fontWeight: 650, textUnderlineOffset: '2px' }}>
                        {part.slice(2, -2)}
                    </u>
                    <sup style={{ fontSize: '0.68rem', fontWeight: 700, color: isSelected ? 'var(--thcs-indigo)' : 'var(--thcs-indigo-slate)', marginLeft: 2 }}>
                        ({label})
                    </sup>
                </button>
            );
        }
        return <span key={i}>{part}</span>;
    });
}

const THCSErrorIdentification: React.FC<THCSErrorIdentificationProps> = ({
    questionText,
    underlinedParts,
    correctAnswer,
    readOnly = false,
    onUpdate,
}) => {
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);

    const handleSentenceChange = (value: string) => {
        if (readOnly) return;
        const normalized = normalizeErrorMarkup(value);
        onUpdate({ questionText: normalized, underlinedParts: normalized });
    };

    const handleUnderlineSelected = () => {
        if (readOnly) return;
        const el = textareaRef.current;
        if (!el) return;
        const start = el.selectionStart ?? 0;
        const end = el.selectionEnd ?? 0;
        if (start === end) return;

        const text = underlinedParts || questionText;
        const newText = text.substring(0, start) + '{{' + text.substring(start, end) + '}}' + text.substring(end);
        onUpdate({ underlinedParts: newText });
    };

    const parts = extractParts(underlinedParts || '');
    const partCount = parts.length;
    const hasError = partCount !== 4 && partCount > 0;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <div className="thcs-field">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <span className="thcs-field__label">Sentence</span>
                    {!readOnly && (
                        <button
                            type="button"
                            className="thcs-text-link"
                            title="Select text in the sentence and click to underline it"
                            onClick={handleUnderlineSelected}
                            style={{ textDecoration: 'underline' }}
                        >
                            Underline selected
                        </button>
                    )}
                </div>
                <textarea
                    ref={textareaRef}
                    className="thcs-line-textarea thcs-exam-serif"
                    aria-label="Error identification sentence"
                    placeholder="Type the sentence using [brackets] or select each part and click Underline selected."
                    disabled={readOnly}
                    value={underlinedParts || questionText}
                    onChange={(e) => handleSentenceChange(e.target.value)}
                    rows={3}
                />
            </div>

            {underlinedParts && underlinedParts.includes('{{') && (
                <div className="thcs-q-subpanel">
                    <span className="thcs-micro">Preview · Click a part to set key</span>
                    <div className="thcs-exam-serif" style={{ lineHeight: 1.65 }}>
                        {renderPreview(underlinedParts, correctAnswer, readOnly, (letter) => onUpdate({ correctAnswer: letter }))}
                    </div>
                </div>
            )}

            {hasError && (
                <div
                    role="alert"
                    style={{
                        padding: '0.5rem 0.75rem',
                        borderLeft: '3px solid var(--thcs-danger)',
                        background: 'var(--thcs-danger-bg)',
                        color: 'var(--thcs-danger)',
                        fontSize: '0.8rem',
                    }}
                >
                    Exactly 4 underlined parts required. Currently: {partCount}.
                </div>
            )}

            <label className="thcs-field">
                <span className="thcs-field__label">Which part needs correction?</span>
                <select
                    className="thcs-line-select"
                    disabled={readOnly}
                    value={correctAnswer || ''}
                    onChange={(e) => onUpdate({ correctAnswer: (e.target.value as 'A' | 'B' | 'C' | 'D') || '' })}
                >
                    <option value="">Select A, B, C, or D</option>
                    {LABELS.map((l, i) => (
                        <option key={l} value={l} disabled={i >= partCount}>
                            {parts[i] ? `${l}: "${parts[i]}"` : l}
                        </option>
                    ))}
                </select>
            </label>
        </div>
    );
};

export default THCSErrorIdentification;
