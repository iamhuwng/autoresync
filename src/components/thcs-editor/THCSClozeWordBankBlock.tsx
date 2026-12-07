/**
 * THCSClozeWordBankBlock — Native Soft Iris cloze word bank editor.
 * Zero @mantine/core imports; supports readOnly mode.
 */
import React, { useState, useMemo } from 'react';
import type { THCSQuestion } from '../../types/thcs-test.types';
import { pruneClozeBlankMapping } from '../../utils/thcsQuestionReadiness';
import './THCSStudio.css';

interface THCSClozeWordBankBlockProps {
    question: THCSQuestion;
    readOnly?: boolean;
    onUpdate: (q: THCSQuestion) => void;
}

const THCSClozeWordBankBlock: React.FC<THCSClozeWordBankBlockProps> = ({
    question,
    readOnly = false,
    onUpdate,
}) => {
    const [wordInput, setWordInput] = useState('');

    const passageTemplate = question.passageTemplate || '';
    const wordBank = question.wordBank || [];
    const blankMapping = question.blankMapping || {};

    const detectedBlanks = useMemo(() => {
        const regex = /___\((\d+)\)___/g;
        const blanks: number[] = [];
        let match;
        while ((match = regex.exec(passageTemplate)) !== null) {
            const num = parseInt(match[1]!, 10);
            if (!blanks.includes(num)) blanks.push(num);
        }
        return blanks.sort((a, b) => a - b);
    }, [passageTemplate]);

    const wordUsageCounts = useMemo(() => {
        const counts: Record<string, number> = {};
        for (const word of Object.values(blankMapping)) {
            counts[word] = (counts[word] || 0) + 1;
        }
        return counts;
    }, [blankMapping]);

    const distractors = useMemo(() => {
        const mappedWords = new Set(Object.values(blankMapping));
        return wordBank.filter((w) => !mappedWords.has(w));
    }, [wordBank, blankMapping]);

    const hasUnmappedBlanks = detectedBlanks.some((n) => !blankMapping[n]);
    const hasNoDistractors = distractors.length === 0 && wordBank.length > 0;

    const handleAddWord = (word: string) => {
        if (readOnly) return;
        const trimmed = word.trim();
        if (!trimmed || wordBank.includes(trimmed)) return;
        onUpdate({ ...question, wordBank: [...wordBank, trimmed] });
        setWordInput('');
    };

    const handleRemoveWord = (word: string) => {
        if (readOnly) return;
        const newWordBank = wordBank.filter((w) => w !== word);
        const newMapping = { ...blankMapping };
        for (const [key, val] of Object.entries(newMapping)) {
            if (val === word) delete newMapping[Number(key)];
        }
        onUpdate({ ...question, wordBank: newWordBank, blankMapping: newMapping });
    };

    const handleBlankMapping = (blankNum: number, word: string) => {
        if (readOnly) return;
        const newMapping = { ...blankMapping };
        if (word) {
            newMapping[blankNum] = word;
        } else {
            delete newMapping[blankNum];
        }
        onUpdate({ ...question, blankMapping: newMapping });
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <label className="thcs-field">
                <span className="thcs-field__label">Passage Template</span>
                <span className="thcs-field__hint">
                    Use ___(N)___ for numbered blanks. Example: The ___(1)___ ran across ___(2)___ road.
                </span>
                <textarea
                    className="thcs-line-textarea"
                    placeholder="Enter passage with numbered blank markers..."
                    disabled={readOnly}
                    value={passageTemplate}
                    onChange={(e) => {
                        const nextTemplate = e.target.value;
                        onUpdate({
                            ...question,
                            passageTemplate: nextTemplate,
                            blankMapping: pruneClozeBlankMapping(nextTemplate, blankMapping),
                        });
                    }}
                    rows={5}
                />
            </label>

            <div
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    color: detectedBlanks.length > 0 ? 'var(--thcs-ok)' : 'var(--thcs-warn)',
                }}
            >
                <span className={`thcs-dot ${detectedBlanks.length > 0 ? 'thcs-dot--ok' : 'thcs-dot--warn'}`} aria-hidden="true" />
                <span>
                    {detectedBlanks.length > 0
                        ? `Blanks detected: ${detectedBlanks.length} (${detectedBlanks.join(', ')})`
                        : 'No blanks detected — use ___(1)___, ___(2)___, etc.'}
                </span>
            </div>

            <div className="thcs-q-subpanel">
                <span className="thcs-micro">Word Bank</span>
                <div className="thcs-q-token-list">
                    {wordBank.map((word, i) => {
                        const count = wordUsageCounts[word] || 0;
                        const isDistractor = distractors.includes(word);
                        return (
                            <span key={i} className={`thcs-q-token${isDistractor ? ' thcs-q-token--warn' : ''}`}>
                                {word}
                                {count > 1 && <span style={{ fontSize: '0.7rem', color: 'var(--thcs-ink-muted)' }}>×{count}</span>}
                                {!readOnly && (
                                    <button
                                        type="button"
                                        aria-label={`Remove word ${word}`}
                                        onClick={() => handleRemoveWord(word)}
                                    >
                                        ×
                                    </button>
                                )}
                            </span>
                        );
                    })}
                    {wordBank.length === 0 && (
                        <span style={{ fontSize: '0.76rem', color: 'var(--thcs-ink-muted)' }}>
                            No words added yet
                        </span>
                    )}
                </div>

                {!readOnly && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <input
                            className="thcs-line-input"
                            type="text"
                            aria-label="Add word to word bank"
                            placeholder="Type word and press Enter"
                            value={wordInput}
                            onChange={(e) => setWordInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleAddWord(wordInput);
                                }
                            }}
                            style={{ flex: 1 }}
                        />
                        <button type="button" className="thcs-btn thcs-btn--sm" onClick={() => handleAddWord(wordInput)}>
                            Add
                        </button>
                    </div>
                )}

                {distractors.length > 0 && (
                    <div style={{ fontSize: '0.74rem', color: 'var(--thcs-warn)' }}>
                        Distractors: {distractors.join(' · ')}
                    </div>
                )}
            </div>

            {detectedBlanks.length > 0 && wordBank.length > 0 && (
                <div className="thcs-q-subpanel">
                    <span className="thcs-micro">Blank Mapping</span>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                        {detectedBlanks.map((blankNum) => (
                            <div key={blankNum} style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--thcs-indigo-slate)', minWidth: 68, fontVariantNumeric: 'tabular-nums' }}>
                                    Blank {blankNum}
                                </span>
                                <select
                                    className="thcs-line-select"
                                    aria-label={`Correct word for blank ${blankNum}`}
                                    disabled={readOnly}
                                    value={blankMapping[blankNum] || ''}
                                    onChange={(e) => handleBlankMapping(blankNum, e.target.value)}
                                    style={{ flex: 1, maxWidth: 220 }}
                                >
                                    <option value="">Select correct word</option>
                                    {wordBank.map((w) => (
                                        <option key={w} value={w}>{w}</option>
                                    ))}
                                </select>
                                {!blankMapping[blankNum] && (
                                    <span style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--thcs-warn)' }}>
                                        Not mapped
                                    </span>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem', fontSize: '0.8125rem', cursor: readOnly ? 'default' : 'pointer' }}>
                <input
                    className="thcs-check"
                    type="checkbox"
                    checked={question.allowWordReuse || false}
                    disabled={readOnly}
                    onChange={(e) => onUpdate({ ...question, allowWordReuse: e.target.checked })}
                    style={{ marginTop: 2 }}
                />
                <span>
                    <strong style={{ display: 'block', fontWeight: 600, color: 'var(--thcs-ink)' }}>Allow word reuse</strong>
                    <span style={{ fontSize: '0.74rem', color: 'var(--thcs-ink-muted)' }}>
                        Students can select the same word for multiple blanks
                    </span>
                </span>
            </label>

            {hasUnmappedBlanks && (
                <div style={{ padding: '0.45rem 0.7rem', borderLeft: '3px solid var(--thcs-danger)', background: 'var(--thcs-danger-bg)', color: 'var(--thcs-danger)', fontSize: '0.78rem' }}>
                    Some blanks have no correct word assigned.
                </div>
            )}
            {hasNoDistractors && detectedBlanks.length > 0 && (
                <div style={{ padding: '0.45rem 0.7rem', borderLeft: '3px solid #c27803', background: 'var(--thcs-warn-bg)', color: 'var(--thcs-warn)', fontSize: '0.78rem' }}>
                    No distractors in word bank — consider adding extra words.
                </div>
            )}
        </div>
    );
};

export default THCSClozeWordBankBlock;
