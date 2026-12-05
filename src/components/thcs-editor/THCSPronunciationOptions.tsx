/**
 * THCSPronunciationOptions — Native Soft Iris pronunciation/stress editor with underline support.
 * Zero @mantine/core imports; supports readOnly mode.
 */
import React, { useState, useRef, useId } from 'react';
import './THCSStudio.css';

interface THCSPronunciationOptionsProps {
    options: [string, string, string, string];
    optionUnderlines: [string, string, string, string];
    correctAnswer: '' | 'A' | 'B' | 'C' | 'D';
    readOnly?: boolean;
    onUpdate: (updates: {
        options?: [string, string, string, string];
        optionUnderlines?: [string, string, string, string];
        correctAnswer?: '' | 'A' | 'B' | 'C' | 'D';
    }) => void;
}

const LABELS = ['A', 'B', 'C', 'D'] as const;

function renderUnderlinePreview(text: string): React.ReactNode {
    if (!text) return null;
    const parts = text.split(/(\{\{.*?\}\})/g);
    return parts.map((part, i) => {
        if (part.startsWith('{{') && part.endsWith('}}')) {
            return (
                <u key={i} style={{ color: 'var(--thcs-indigo-slate)', fontWeight: 700, textUnderlineOffset: '2px' }}>
                    {part.slice(2, -2)}
                </u>
            );
        }
        return <span key={i}>{part}</span>;
    });
}

function toggleCharUnderline(text: string, charIndex: number): string {
    const plainText = text.replace(/\{\{|\}\}/g, '');
    const underlineMap: boolean[] = [];
    let plainIdx = 0;
    let inMarker = false;

    for (let i = 0; i < text.length; i++) {
        if (text.substring(i, i + 2) === '{{') {
            inMarker = true;
            i++;
            continue;
        }
        if (text.substring(i, i + 2) === '}}') {
            inMarker = false;
            i++;
            continue;
        }
        underlineMap[plainIdx] = inMarker;
        plainIdx++;
    }

    if (charIndex >= 0 && charIndex < underlineMap.length) {
        underlineMap[charIndex] = !underlineMap[charIndex];
    }

    let result = '';
    let prevState = false;
    for (let i = 0; i < plainText.length; i++) {
        const curr = underlineMap[i] || false;
        if (curr && !prevState) result += '{{';
        if (!curr && prevState) result += '}}';
        result += plainText[i];
        prevState = curr;
    }
    if (prevState) result += '}}';

    return result;
}

const THCSPronunciationOptions: React.FC<THCSPronunciationOptionsProps> = ({
    options,
    optionUnderlines,
    correctAnswer,
    readOnly = false,
    onUpdate,
}) => {
    const [quickMode, setQuickMode] = useState(false);
    const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
    const groupId = useId();

    const handleTextChange = (index: number, value: string) => {
        if (readOnly) return;
        const newOpts = [...options] as [string, string, string, string];
        const newUnds = [...optionUnderlines] as [string, string, string, string];
        newOpts[index] = value;
        newUnds[index] = value;
        onUpdate({ options: newOpts, optionUnderlines: newUnds });
    };

    const handleUnderlineSelected = (index: number) => {
        if (readOnly) return;
        const input = inputRefs.current[index];
        if (!input) return;
        const start = input.selectionStart ?? 0;
        const end = input.selectionEnd ?? 0;
        if (start === end) return;

        const text = optionUnderlines[index] || options[index];
        const plain = text.replace(/\{\{|\}\}/g, '');
        const newText = plain.substring(0, start) + '{{' + plain.substring(start, end) + '}}' + plain.substring(end);

        const newUnds = [...optionUnderlines] as [string, string, string, string];
        newUnds[index] = newText;
        onUpdate({ optionUnderlines: newUnds });
    };

    const handleQuickClick = (index: number, charIdx: number) => {
        if (readOnly) return;
        const text = optionUnderlines[index] || options[index];
        const newText = toggleCharUnderline(text, charIdx);
        const newUnds = [...optionUnderlines] as [string, string, string, string];
        newUnds[index] = newText;
        onUpdate({ optionUnderlines: newUnds });
    };

    // Match the underlined substring from Option A across Options B, C, and D
    const optionAUnderlineMatch = (optionUnderlines[0] || '').match(/\{\{(.+?)\}\}/);
    const patternFromA = optionAUnderlineMatch?.[1] || '';

    const handleMatchUnderlineFromA = () => {
        if (readOnly || !patternFromA) return;
        const escaped = patternFromA.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(escaped, 'i');
        const nextUnds = [...optionUnderlines] as [string, string, string, string];
        for (let i = 1; i < 4; i++) {
            const plain = (options[i] || optionUnderlines[i] || '').replace(/\{\{|\}\}/g, '');
            if (plain && re.test(plain)) {
                nextUnds[i] = plain.replace(re, (m) => `{{${m}}}`);
            }
        }
        onUpdate({ optionUnderlines: nextUnds });
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
            {!readOnly && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem', color: 'var(--thcs-ink-sec)', cursor: 'pointer' }}>
                        <input
                            className="thcs-check"
                            type="checkbox"
                            checked={quickMode}
                            onChange={(e) => setQuickMode(e.target.checked)}
                        />
                        <span>
                            <strong style={{ color: 'var(--thcs-ink)' }}>Quick Underline Mode</strong>
                            <span style={{ color: 'var(--thcs-ink-muted)', marginLeft: '0.35rem' }}>Click individual letters to underline</span>
                        </span>
                    </label>
                    {patternFromA && (
                        <button
                            type="button"
                            className="thcs-text-link"
                            onClick={handleMatchUnderlineFromA}
                            title={`Underline "${patternFromA}" in options B, C, and D`}
                        >
                            Match underline &ldquo;{patternFromA}&rdquo; from A
                        </button>
                    )}
                </div>
            )}

            <div className="thcs-q-opt-list">
                {LABELS.map((label, i) => {
                    const isCorrect = correctAnswer === label;
                    const underlineText = optionUnderlines[i] || options[i] || '';
                    const plainText = underlineText.replace(/\{\{|\}\}/g, '');

                    return (
                        <div key={label} style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                            <div className={`thcs-q-opt-row${isCorrect ? ' is-correct' : ''}`}>
                                <input
                                    className="thcs-radio"
                                    type="radio"
                                    name={`pronunciation-correct-${groupId}`}
                                    aria-label={`Mark option ${label} as correct`}
                                    checked={isCorrect}
                                    disabled={readOnly}
                                    onChange={() => !readOnly && onUpdate({ correctAnswer: label })}
                                />
                                <span className="thcs-q-opt-key">{label}</span>
                                <input
                                    ref={(el) => { inputRefs.current[i] = el; }}
                                    className="thcs-line-input thcs-exam-serif"
                                    type="text"
                                    aria-label={`Option ${label}`}
                                    placeholder={`Option ${label}`}
                                    disabled={readOnly}
                                    value={options[i] || ''}
                                    onChange={(e) => handleTextChange(i, e.target.value)}
                                    style={{ flex: 1 }}
                                />
                                {!quickMode && !readOnly && (
                                    <button
                                        type="button"
                                        className="thcs-btn thcs-btn--sm thcs-btn--ghost"
                                        title="Underline selected text"
                                        aria-label={`Underline selected text in option ${label}`}
                                        onClick={() => handleUnderlineSelected(i)}
                                        style={{ textDecoration: 'underline', fontWeight: 700, minWidth: 30, padding: '0.2rem 0.45rem' }}
                                    >
                                        U
                                    </button>
                                )}
                            </div>

                            {quickMode && !readOnly && plainText && (
                                <div
                                    style={{
                                        display: 'flex',
                                        flexWrap: 'wrap',
                                        gap: '2px',
                                        padding: '0.3rem 0.45rem',
                                        background: 'var(--thcs-iris)',
                                        borderRadius: '4px',
                                        marginLeft: 38,
                                    }}
                                >
                                    {plainText.split('').map((char, ci) => {
                                        const uMap: boolean[] = [];
                                        let pIdx = 0;
                                        let inM = false;
                                        for (let t = 0; t < underlineText.length; t++) {
                                            if (underlineText.substring(t, t + 2) === '{{') { inM = true; t++; continue; }
                                            if (underlineText.substring(t, t + 2) === '}}') { inM = false; t++; continue; }
                                            uMap[pIdx++] = inM;
                                        }
                                        const isUnd = uMap[ci] || false;

                                        return (
                                            <button
                                                key={ci}
                                                type="button"
                                                onClick={() => handleQuickClick(i, ci)}
                                                style={{
                                                    border: 0,
                                                    background: isUnd ? 'var(--thcs-wash-active)' : 'transparent',
                                                    borderRadius: '3px',
                                                    cursor: 'pointer',
                                                    padding: '2px 3px',
                                                    textDecoration: isUnd ? 'underline' : 'none',
                                                    textDecorationColor: 'var(--thcs-indigo)',
                                                    fontWeight: isUnd ? 700 : 400,
                                                    color: isUnd ? 'var(--thcs-indigo-slate)' : 'var(--thcs-ink)',
                                                    fontSize: '0.95rem',
                                                    lineHeight: 1.2,
                                                }}
                                            >
                                                {char === ' ' ? '\u00A0' : char}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}

                            {underlineText.includes('{{') && (
                                <div className="thcs-exam-serif" style={{ marginLeft: 38, fontSize: '0.86rem', color: 'var(--thcs-ink-muted)' }}>
                                    Preview: {renderUnderlinePreview(underlineText)}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default THCSPronunciationOptions;
