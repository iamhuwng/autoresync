/**
 * THCSWritingBlock — Native Soft Iris sentence rewriting editor.
 * Zero @mantine/core imports; supports readOnly mode.
 */
import React, { useState } from 'react';
import type { THCSQuestion } from '../../types/thcs-test.types';
import { formatAnswerKeyPortError, suggestAlternativesViaPort } from '../../services/ai-port';
import { toast } from '../modern';
import './THCSStudio.css';

interface THCSWritingBlockProps {
    question: THCSQuestion;
    readOnly?: boolean;
    onUpdate: (q: THCSQuestion) => void;
}

const THCSWritingBlock: React.FC<THCSWritingBlockProps> = ({ question, readOnly = false, onUpdate }) => {
    const [isGeneratingSuggestions, setIsGeneratingSuggestions] = useState(false);
    const [modelAnswerInput, setModelAnswerInput] = useState('');

    const isE1 = question.type === 'sentence-rewrite';
    const isE2 = question.type === 'sentence-rewrite-keyword';
    const modelAnswers = question.modelAnswers || [];

    const handleAddModelAnswer = (answer: string) => {
        if (readOnly) return;
        const trimmed = answer.trim();
        if (!trimmed || modelAnswers.includes(trimmed)) return;
        onUpdate({ ...question, modelAnswers: [...modelAnswers, trimmed] });
        setModelAnswerInput('');
    };

    const handleRemoveModelAnswer = (index: number) => {
        if (readOnly) return;
        onUpdate({ ...question, modelAnswers: modelAnswers.filter((_, i) => i !== index) });
    };

    const handleSuggestAlternatives = async () => {
        if (readOnly || isGeneratingSuggestions) return;
        const originalSentence = (question.originalSentence || '').trim();
        if (!originalSentence) {
            toast.error('Enter an original sentence before requesting AI suggestions.');
            return;
        }
        setIsGeneratingSuggestions(true);
        try {
            const result = await suggestAlternativesViaPort({
                originalSentence,
                existingAnswers: modelAnswers,
                questionType: 'writing',
                context: {
                    ...(question.sentenceStarter ? { sentenceStarter: question.sentenceStarter } : {}),
                    ...(question.keyword ? { keyword: question.keyword } : {}),
                },
            });
            if (!result.ok) {
                toast.error(
                    formatAnswerKeyPortError(
                        result,
                        'Could not generate alternative answers. You can enter model answers manually.',
                    ),
                );
                return;
            }
            const existingLower = new Set(modelAnswers.map((a) => a.trim().toLowerCase()));
            const newAnswers = result.data
                .map((s) => s.answer)
                .filter((a) => !existingLower.has(a.trim().toLowerCase()));
            if (newAnswers.length > 0) {
                onUpdate({ ...question, modelAnswers: [...modelAnswers, ...newAnswers] });
            } else {
                toast.info('No new alternative answers suggested. You can add model answers manually.');
            }
        } catch (err) {
            console.warn('AI suggestion failed:', err);
            toast.error('Could not generate alternative answers. You can enter model answers manually.');
        } finally {
            setIsGeneratingSuggestions(false);
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <label className="thcs-field">
                <span className="thcs-field__label">Original Sentence</span>
                <input
                    className="thcs-line-input"
                    type="text"
                    placeholder="Enter the original sentence to be rewritten..."
                    disabled={readOnly}
                    value={question.originalSentence || ''}
                    onChange={(e) => onUpdate({ ...question, originalSentence: e.target.value })}
                    required
                />
            </label>

            {isE1 && (
                <label className="thcs-field">
                    <span className="thcs-field__label">Sentence Starter</span>
                    <span className="thcs-field__hint">The beginning words students must start their rewrite with</span>
                    <input
                        className="thcs-line-input"
                        type="text"
                        placeholder="e.g., Although she..."
                        disabled={readOnly}
                        value={question.sentenceStarter || ''}
                        onChange={(e) => onUpdate({ ...question, sentenceStarter: e.target.value })}
                        required
                    />
                </label>
            )}

            {isE2 && (
                <label className="thcs-field">
                    <span className="thcs-field__label">Keyword</span>
                    <span className="thcs-field__hint">The word students must use (displayed in uppercase)</span>
                    <input
                        className="thcs-line-input"
                        type="text"
                        placeholder="e.g., ALTHOUGH"
                        disabled={readOnly}
                        value={question.keyword || ''}
                        onChange={(e) => onUpdate({ ...question, keyword: e.target.value })}
                        style={{ textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.04em' }}
                        required
                    />
                </label>
            )}

            <div className="thcs-q-subpanel">
                <span className="thcs-micro">Model Answers</span>
                <div className="thcs-q-token-list">
                    {modelAnswers.map((ans, i) => (
                        <span key={i} className="thcs-q-token">
                            {ans}
                            {!readOnly && (
                                <button
                                    type="button"
                                    aria-label={`Remove model answer ${ans}`}
                                    onClick={() => handleRemoveModelAnswer(i)}
                                >
                                    ×
                                </button>
                            )}
                        </span>
                    ))}
                    {modelAnswers.length === 0 && (
                        <span style={{ fontSize: '0.76rem', color: 'var(--thcs-ink-muted)' }}>
                            No model answers added yet
                        </span>
                    )}
                </div>

                {!readOnly && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <input
                            className="thcs-line-input"
                            type="text"
                            aria-label="Add model answer"
                            placeholder="Type model answer and press Enter"
                            value={modelAnswerInput}
                            onChange={(e) => setModelAnswerInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleAddModelAnswer(modelAnswerInput);
                                }
                            }}
                            style={{ flex: 1 }}
                        />
                        <button
                            type="button"
                            className="thcs-btn thcs-btn--sm"
                            onClick={() => handleAddModelAnswer(modelAnswerInput)}
                        >
                            Add
                        </button>
                    </div>
                )}
            </div>

            {!readOnly && (
                <div>
                    <button
                        type="button"
                        className="thcs-btn thcs-btn--sm"
                        onClick={handleSuggestAlternatives}
                        disabled={isGeneratingSuggestions}
                    >
                        {isGeneratingSuggestions ? 'Generating suggestions…' : 'Suggest Alternatives'}
                    </button>
                </div>
            )}

            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem', fontSize: '0.8125rem', cursor: readOnly ? 'default' : 'pointer' }}>
                <input
                    className="thcs-check"
                    type="checkbox"
                    checked={question.autoGradeWriting || false}
                    disabled={readOnly}
                    onChange={(e) => onUpdate({ ...question, autoGradeWriting: e.target.checked })}
                    style={{ marginTop: 2 }}
                />
                <span>
                    <strong style={{ display: 'block', fontWeight: 600, color: 'var(--thcs-ink)' }}>
                        Enable auto-grading for this question
                    </strong>
                    <span style={{ fontSize: '0.74rem', color: 'var(--thcs-ink-muted)' }}>
                        Automatically grades responses while keeping teacher review available
                    </span>
                </span>
            </label>
        </div>
    );
};

export default THCSWritingBlock;
