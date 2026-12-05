/**
 * THCSClozeAnswerInput — Soft Iris answer key sub-component for cloze questions.
 */
import React from 'react';
import './THCSStudio.css';

interface THCSClozeAnswerInputProps {
    wordBank: string[];
    selectedWord: string;
    blankNumber: number;
    readOnly?: boolean;
    onUpdate: (word: string) => void;
}

const THCSClozeAnswerInput: React.FC<THCSClozeAnswerInputProps> = ({
    wordBank,
    selectedWord,
    blankNumber,
    readOnly = false,
    onUpdate,
}) => {
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.2rem 0' }}>
            <span style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--thcs-indigo-slate)', minWidth: 60, fontVariantNumeric: 'tabular-nums' }}>
                Blank {blankNumber}
            </span>
            <select
                className="thcs-line-select"
                aria-label={`Word for blank ${blankNumber}`}
                disabled={readOnly}
                value={selectedWord || ''}
                onChange={(event) => onUpdate(event.target.value)}
                style={{ flex: 1, maxWidth: 200, fontSize: '0.8rem', padding: '0.2rem 0' }}
            >
                <option value="">Select word</option>
                {wordBank.map((word) => (
                    <option key={word} value={word}>{word}</option>
                ))}
            </select>
            {!selectedWord && (
                <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--thcs-warn)' }}>
                    Missing
                </span>
            )}
        </div>
    );
};

export default THCSClozeAnswerInput;
