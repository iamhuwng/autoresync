/**
 * THCSFillInBlock — Native Soft Iris fill-in (verb-form / word-form) editor.
 * Zero @mantine/core imports; supports readOnly mode.
 */
import React, { useState, useMemo } from 'react';
import type { THCSQuestion, BlankAnswer } from '../../types/thcs-test.types';
import { getContractionVariants } from '../../utils/thcsQuestionReadiness';
import { formatAnswerKeyPortError, suggestAlternativesViaPort } from '../../services/ai-port';
import { toast } from '../modern';
import './THCSStudio.css';

interface THCSFillInBlockProps {
    question: THCSQuestion;
    readOnly?: boolean;
    onUpdate: (q: THCSQuestion) => void;
}

const THCSFillInBlock: React.FC<THCSFillInBlockProps> = ({ question, readOnly = false, onUpdate }) => {
    const [isGeneratingSuggestions, setIsGeneratingSuggestions] = useState(false);
    const [blankInputValues, setBlankInputValues] = useState<Record<number, string>>({});

    const blankCount = useMemo(() => {
        const matches = (question.sentenceTemplate || '').match(/___/g);
        return matches ? matches.length : 0;
    }, [question.sentenceTemplate]);

    const blankAnswers: BlankAnswer[] = useMemo(() => {
        const existing = question.blankAnswers || [];
        const result: BlankAnswer[] = [];
        for (let i = 0; i < blankCount; i++) {
            result.push(existing[i] || { acceptedAnswers: [] });
        }
        return result;
    }, [question.blankAnswers, blankCount]);

    const handleAddAnswer = (blankIndex: number, answer: string) => {
        if (readOnly) return;
        const trimmed = answer.trim();
        if (!trimmed) return;
        const newBlankAnswers = [...blankAnswers];
        const current = { ...newBlankAnswers[blankIndex]! };
        if (current.acceptedAnswers.includes(trimmed)) return;
        current.acceptedAnswers = [...current.acceptedAnswers, trimmed];
        newBlankAnswers[blankIndex] = current;
        onUpdate({ ...question, blankAnswers: newBlankAnswers });
        setBlankInputValues((prev) => ({ ...prev, [blankIndex]: '' }));
    };

    const handleRemoveAnswer = (blankIndex: number, answerIndex: number) => {
        if (readOnly) return;
        const newBlankAnswers = [...blankAnswers];
        const current = { ...newBlankAnswers[blankIndex]! };
        current.acceptedAnswers = current.acceptedAnswers.filter((_, i) => i !== answerIndex);
        newBlankAnswers[blankIndex] = current;
        onUpdate({ ...question, blankAnswers: newBlankAnswers });
    };

    const handleSuggestAlternatives = async () => {
        if (readOnly || isGeneratingSuggestions) return;
        const sentenceTemplate = (question.sentenceTemplate || '').trim();
        if (!sentenceTemplate) {
            toast.error('Enter a sentence template before requesting AI suggestions.');
            return;
        }
        setIsGeneratingSuggestions(true);
        try {
            const existingAnswers = blankAnswers.flatMap((b) => b.acceptedAnswers);
            const result = await suggestAlternativesViaPort({
                originalSentence: sentenceTemplate,
                existingAnswers,
                questionType: 'fill-in',
                context: { sentenceTemplate },
            });
            if (!result.ok) {
                toast.error(
                    formatAnswerKeyPortError(
                        result,
                        'Could not generate alternative answers. You can enter answers manually.',
                    ),
                );
                return;
            }
            if (result.data.length === 0) {
                toast.info('No new alternative answers suggested. You can add answers manually.');
                return;
            }
            const newBlankAnswers = [...blankAnswers];
            for (let i = 0; i < newBlankAnswers.length; i++) {
                const existing = { ...newBlankAnswers[i]! };
                const existingSuggestionSet = new Set(
                    (existing.aiSuggestions || []).map((s) => s.answer.trim().toLowerCase()),
                );
                const fresh = result.data
                    .filter((s) => !existingSuggestionSet.has(s.answer.trim().toLowerCase()))
                    .map((s) => ({ answer: s.answer, confidence: s.confidence, approved: false }));
                existing.aiSuggestions = [...(existing.aiSuggestions || []), ...fresh];
                newBlankAnswers[i] = existing;
            }
            onUpdate({ ...question, blankAnswers: newBlankAnswers });
        } catch (err) {
            console.warn('AI suggestion failed:', err);
            toast.error('Could not generate alternative answers. You can enter answers manually.');
        } finally {
            setIsGeneratingSuggestions(false);
        }
    };

    const handleApproveSuggestion = (blankIndex: number, suggestionIndex: number) => {
        if (readOnly) return;
        const newBlankAnswers = [...blankAnswers];
        const blank = { ...newBlankAnswers[blankIndex]! };
        const suggestion = blank.aiSuggestions?.[suggestionIndex];
        if (!suggestion) return;
        blank.acceptedAnswers = [...blank.acceptedAnswers, suggestion.answer];
        blank.aiSuggestions = blank.aiSuggestions!.map((s, i) =>
            i === suggestionIndex ? { ...s, approved: true } : s,
        );
        newBlankAnswers[blankIndex] = blank;
        onUpdate({ ...question, blankAnswers: newBlankAnswers });
    };

    const handleDismissSuggestion = (blankIndex: number, suggestionIndex: number) => {
        if (readOnly) return;
        const newBlankAnswers = [...blankAnswers];
        const blank = { ...newBlankAnswers[blankIndex]! };
        blank.aiSuggestions = blank.aiSuggestions?.filter((_, i) => i !== suggestionIndex);
        newBlankAnswers[blankIndex] = blank;
        onUpdate({ ...question, blankAnswers: newBlankAnswers });
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <label className="thcs-field">
                <span className="thcs-field__label">Sentence Template</span>
                <span className="thcs-field__hint">
                    Use ___ (triple underscore) to mark blanks. Example: She ___ (teach) English for 5 years.
                </span>
                <textarea
                    className="thcs-line-textarea thcs-exam-serif"
                    placeholder="Enter sentence with ___ markers..."
                    disabled={readOnly}
                    value={question.sentenceTemplate || ''}
                    onChange={(e) => onUpdate({ ...question, sentenceTemplate: e.target.value })}
                    rows={3}
                />
            </label>

            <div
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    color: blankCount > 0 ? 'var(--thcs-ok)' : 'var(--thcs-warn)',
                }}
            >
                <span className={`thcs-dot ${blankCount > 0 ? 'thcs-dot--ok' : 'thcs-dot--warn'}`} aria-hidden="true" />
                <span>{blankCount > 0 ? `Blanks detected: ${blankCount}` : 'No blanks detected — add ___ markers'}</span>
            </div>

            {blankCount > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                    {Array.from({ length: blankCount }, (_, i) => (
                        <div key={i} className="thcs-q-subpanel">
                            <span className="thcs-micro">Blank {i + 1} · Accepted Answers</span>

                            {blankAnswers[i]!.acceptedAnswers.length > 0 && (
                                <div className="thcs-q-token-list">
                                    {blankAnswers[i]!.acceptedAnswers.map((ans, ai) => (
                                        <span key={ai} className="thcs-q-token">
                                            {ans}
                                            {!readOnly && (
                                                <button
                                                    type="button"
                                                    aria-label={`Remove ${ans} from blank ${i + 1}`}
                                                    onClick={() => handleRemoveAnswer(i, ai)}
                                                >
                                                    ×
                                                </button>
                                            )}
                                        </span>
                                    ))}
                                </div>
                            )}

                            {!readOnly && (() => {
                                const existingSet = new Set(blankAnswers[i]!.acceptedAnswers.map((a) => a.toLowerCase()));
                                const variants = Array.from(
                                    new Set(blankAnswers[i]!.acceptedAnswers.flatMap((a) => getContractionVariants(a))),
                                ).filter((v) => !existingSet.has(v.toLowerCase()));
                                if (variants.length === 0) return null;
                                return (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                                        <span style={{ fontSize: '0.72rem', color: 'var(--thcs-ink-muted)' }}>Variants:</span>
                                        {variants.map((variant) => (
                                            <button
                                                key={variant}
                                                type="button"
                                                className="thcs-chip"
                                                onClick={() => handleAddAnswer(i, variant)}
                                            >
                                                + {variant}
                                            </button>
                                        ))}
                                    </div>
                                );
                            })()}

                            {!readOnly && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                    <input
                                        className="thcs-line-input"
                                        type="text"
                                        aria-label={`Add accepted answer for blank ${i + 1}`}
                                        placeholder="Type accepted answer and press Enter"
                                        value={blankInputValues[i] || ''}
                                        onChange={(e) => setBlankInputValues((prev) => ({ ...prev, [i]: e.target.value }))}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                handleAddAnswer(i, blankInputValues[i] || '');
                                            }
                                        }}
                                        style={{ flex: 1 }}
                                    />
                                    <button
                                        type="button"
                                        className="thcs-btn thcs-btn--sm"
                                        onClick={() => handleAddAnswer(i, blankInputValues[i] || '')}
                                    >
                                        Add
                                    </button>
                                </div>
                            )}

                            {blankAnswers[i]!.aiSuggestions?.filter((s) => !s.approved).map((suggestion, si) => (
                                <div
                                    key={si}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '0.5rem',
                                        padding: '0.35rem 0.55rem',
                                        borderLeft: '2.5px solid #c27803',
                                        background: 'var(--thcs-warn-bg)',
                                        fontSize: '0.76rem',
                                    }}
                                >
                                    <strong style={{ color: 'var(--thcs-warn)' }}>{suggestion.answer}</strong>
                                    <span style={{ color: 'var(--thcs-ink-muted)' }}>({suggestion.confidence}%)</span>
                                    <div style={{ flex: 1 }} />
                                    {!readOnly && (
                                        <>
                                            <button type="button" className="thcs-text-link" onClick={() => handleApproveSuggestion(i, si)}>
                                                Approve
                                            </button>
                                            <button type="button" className="thcs-muted-link thcs-muted-link--danger" onClick={() => handleDismissSuggestion(i, si)}>
                                                Dismiss
                                            </button>
                                        </>
                                    )}
                                </div>
                            ))}
                        </div>
                    ))}
                </div>
            )}

            {blankCount > 0 && !readOnly && (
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
        </div>
    );
};

export default THCSFillInBlock;
