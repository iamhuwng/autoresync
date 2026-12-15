import React from 'react';
import { QuestionAnalytics as QuestionAnalyticsType } from '../../types/results.types';

interface QuestionAnalyticsProps {
    data: QuestionAnalyticsType;
}

export const QuestionAnalytics: React.FC<QuestionAnalyticsProps> = ({ data }) => {
    const {
        questionNumber,
        correctCount,
        incorrectCount,
        partialCount,
        totalAttempts,
        difficultyPercent,
        commonWrongAnswers
    } = data;

    // Calculate percentages for the bar
    const correctPercent = totalAttempts > 0 ? (correctCount / totalAttempts) * 100 : 0;
    const partialPercent = totalAttempts > 0 ? (partialCount / totalAttempts) * 100 : 0;
    const incorrectPercent = totalAttempts > 0 ? (incorrectCount / totalAttempts) * 100 : 0;

    return (
        <section className="teacher-result-card" style={{ marginBottom: '1rem', overflow: 'hidden' }}>
            <div style={{ padding: '1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <div style={{
                            width: '2rem', height: '2rem',
                            borderRadius: '50%',
                            background: difficultyPercent < 30 ? 'var(--teacher-red-ink)' : difficultyPercent > 70 ? 'var(--teacher-accent)' : 'var(--teacher-warm-ink)',
                            color: 'white',
                            display: 'flex', justifyContent: 'center', alignItems: 'center',
                            fontWeight: 'bold', fontSize: '1rem'
                        }}>
                            {questionNumber}
                        </div>
                        <div>
                            <div style={{ fontWeight: 600, color: 'var(--teacher-ink, #2f3831)' }}>
                                Question {questionNumber}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--teacher-muted, #63685e)' }}>
                                Difficulty Index: <span style={{ fontWeight: 700 }}>{Math.round(difficultyPercent)}%</span> pass rate
                            </div>
                        </div>
                    </div>

                    <div style={{ fontSize: '0.875rem', color: 'var(--teacher-muted, #63685e)' }}>
                        {totalAttempts} attempts
                    </div>
                </div>

                {/* Response Distribution Bar */}
                <div style={{
                    height: '8px',
                    borderRadius: '4px',
                    overflow: 'hidden',
                    background: 'var(--teacher-subtle)',
                    display: 'flex',
                    marginBottom: '1rem'
                }}>
                    {correctPercent > 0 && <div style={{ width: `${correctPercent}%`, background: 'var(--teacher-accent)' }} title={`Correct: ${correctCount}`} />}
                    {partialPercent > 0 && <div style={{ width: `${partialPercent}%`, background: 'var(--teacher-warm-ink)' }} title={`Partial: ${partialCount}`} />}
                    {incorrectPercent > 0 && <div style={{ width: `${incorrectPercent}%`, background: 'var(--teacher-red-ink)' }} title={`Incorrect: ${incorrectCount}`} />}
                </div>

                {/* Stats Detail */}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: 'var(--teacher-muted, #63685e)', marginBottom: '0.75rem' }}>
                    <div style={{ display: 'flex', gap: '1rem' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <div style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--teacher-accent)' }}></div>
                            Correct: {correctCount}
                        </span>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <div style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--teacher-red-ink)' }}></div>
                            Incorrect: {incorrectCount}
                        </span>
                    </div>
                </div>

                {/* Common Mistakes */}
                {commonWrongAnswers && commonWrongAnswers.length > 0 && (
                    <div style={{
                        background: 'rgba(239, 68, 68, 0.05)',
                        padding: '0.75rem',
                        borderRadius: '0.5rem',
                        border: '1px solid rgba(239, 68, 68, 0.1)'
                    }}>
                        <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--teacher-red-ink)', marginBottom: '0.5rem' }}>
                            Common Wrong Answers:
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                            {commonWrongAnswers.slice(0, 3).map((w, idx) => (
                                <span key={idx} style={{
                                    fontSize: '0.75rem',
                                    padding: '0.25rem 0.5rem',
                                    background: 'white',
                                    borderRadius: '4px',
                                    border: '1px solid var(--teacher-red)',
                                    color: 'var(--teacher-red-ink)'
                                }}>
                                    "{w.answer}" ({w.count})
                                </span>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </section>
    );
};
