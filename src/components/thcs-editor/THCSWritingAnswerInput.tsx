/**
 * THCSWritingAnswerInput — Soft Iris answer key sub-component for writing questions.
 */
import React, { useState } from 'react';
import './THCSStudio.css';

interface THCSWritingAnswerInputProps {
    modelAnswers: string[];
    readOnly?: boolean;
    onUpdate: (answers: string[]) => void;
    onRequestAI: () => void;
}

const THCSWritingAnswerInput: React.FC<THCSWritingAnswerInputProps> = ({
    modelAnswers,
    readOnly = false,
    onUpdate,
}) => {
    const [inputValue, setInputValue] = useState('');

    const handleAdd = () => {
        if (readOnly) return;
        const val = inputValue.trim();
        if (!val || modelAnswers.includes(val)) return;
        onUpdate([...modelAnswers, val]);
        setInputValue('');
    };

    const handleRemove = (index: number) => {
        if (readOnly) return;
        onUpdate(modelAnswers.filter((_, i) => i !== index));
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', marginTop: '0.35rem' }}>
            <div className="thcs-q-token-list">
                {modelAnswers.map((ans, i) => (
                    <span key={i} className="thcs-q-token">
                        {ans.length > 48 ? `${ans.substring(0, 48)}…` : ans}
                        {!readOnly && (
                            <button
                                type="button"
                                aria-label={`Remove model answer ${ans}`}
                                onClick={() => handleRemove(i)}
                            >
                                ×
                            </button>
                        )}
                    </span>
                ))}
                {modelAnswers.length === 0 && (
                    <span style={{ fontSize: '0.72rem', color: 'var(--thcs-warn)', fontWeight: 600 }}>
                        No model answers
                    </span>
                )}
            </div>

            {!readOnly && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <input
                        className="thcs-line-input"
                        placeholder="Add model answer..."
                        value={inputValue}
                        onChange={(e) => setInputValue(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAdd();
                            }
                        }}
                        aria-label="Model answer"
                        style={{ flex: 1, fontSize: '0.8rem', padding: '0.25rem 0' }}
                    />
                    <button
                        type="button"
                        className="thcs-btn thcs-btn--sm"
                        aria-label="Add model answer"
                        onClick={handleAdd}
                    >
                        +
                    </button>
                </div>
            )}
        </div>
    );
};

export default THCSWritingAnswerInput;
