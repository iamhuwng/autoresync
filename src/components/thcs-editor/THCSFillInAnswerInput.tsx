/**
 * THCSFillInAnswerInput — Soft Iris answer key sub-component for fill-in questions.
 */
import React, { useState } from 'react';
import type { BlankAnswer } from '../../types/thcs-test.types';
import './THCSStudio.css';

interface THCSFillInAnswerInputProps {
    blankAnswers: BlankAnswer[];
    readOnly?: boolean;
    onUpdate: (blankIndex: number, answers: string[]) => void;
    onRequestAI: () => void;
}

const THCSFillInAnswerInput: React.FC<THCSFillInAnswerInputProps> = ({
    blankAnswers,
    readOnly = false,
    onUpdate,
}) => {
    const [inputValues, setInputValues] = useState<Record<number, string>>({});

    const handleAdd = (blankIndex: number) => {
        if (readOnly) return;
        const val = (inputValues[blankIndex] || '').trim();
        if (!val) return;
        const current = blankAnswers[blankIndex]?.acceptedAnswers || [];
        if (current.includes(val)) return;
        onUpdate(blankIndex, [...current, val]);
        setInputValues((prev) => ({ ...prev, [blankIndex]: '' }));
    };

    const handleRemove = (blankIndex: number, answerIndex: number) => {
        if (readOnly) return;
        const current = blankAnswers[blankIndex]?.acceptedAnswers || [];
        onUpdate(blankIndex, current.filter((_, i) => i !== answerIndex));
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.35rem' }}>
            {blankAnswers.map((blank, bi) => (
                <div key={bi} style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: 650, color: 'var(--thcs-indigo-slate)' }}>
                            Blank {bi + 1}
                        </span>
                        <div className="thcs-q-token-list">
                            {blank.acceptedAnswers.map((ans, ai) => (
                                <span key={ai} className="thcs-q-token">
                                    {ans}
                                    {!readOnly && (
                                        <button
                                            type="button"
                                            aria-label={`Remove ${ans} from blank ${bi + 1}`}
                                            onClick={() => handleRemove(bi, ai)}
                                        >
                                            ×
                                        </button>
                                    )}
                                </span>
                            ))}
                            {blank.acceptedAnswers.length === 0 && (
                                <span style={{ fontSize: '0.72rem', color: 'var(--thcs-warn)', fontWeight: 600 }}>
                                    No answers
                                </span>
                            )}
                        </div>
                    </div>

                    {!readOnly && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                            <input
                                className="thcs-line-input"
                                placeholder="Add accepted answer..."
                                value={inputValues[bi] || ''}
                                onChange={(e) => setInputValues((prev) => ({ ...prev, [bi]: e.target.value }))}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleAdd(bi);
                                    }
                                }}
                                aria-label={`Accepted answer for blank ${bi + 1}`}
                                style={{ flex: 1, fontSize: '0.8rem', padding: '0.25rem 0' }}
                            />
                            <button
                                type="button"
                                className="thcs-btn thcs-btn--sm"
                                aria-label={`Add answer for blank ${bi + 1}`}
                                onClick={() => handleAdd(bi)}
                            >
                                +
                            </button>
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
};

export default THCSFillInAnswerInput;
