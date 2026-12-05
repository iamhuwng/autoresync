/**
 * THCSPreviewOverlay — Soft Iris student preview for THCS Studio & Editing Modal.
 * Zero purple gradients, zero emojis; supports static & interactive modes plus optional audioLimitationNote.
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { THCSSection, THCSTestMetadata, THCSTest, QuestionResult } from '../../types/thcs-test.types';
import { markThcsTest, thcsResultToTestMarkingResult } from '../../services/thcsAutoMarking.service';
import { getThcsSectionEffectivePoints } from '../../utils/thcsQuestionReadiness';
import { plog } from './previewLogCollector';
import { SavedSectionAudio } from '../results/SavedSectionAudio';
import THCSQuestionRenderer from '../thcs-student/THCSQuestionRenderer';
import THCSRawTextFallback from '../thcs-student/THCSRawTextFallback';
import THCSPassagePanel from '../thcs-student/THCSPassagePanel';
import './THCSStudio.css';

export interface THCSPreviewOverlayProps {
    sections: THCSSection[];
    metadata: THCSTestMetadata;
    onClose: () => void;
    issueRecording?: (sectionId: string, assetId: string, signal?: AbortSignal) => Promise<{ url: string; expiresAt: number }>;
    onAudioAction?: () => void;
    /** Explicit disclosure when previewing a published audio-protected test outside draft grant context */
    audioLimitationNote?: string;
}

function PreviewRecording({
    sectionId,
    assetId,
    number,
    issueRecording,
    onAudioAction,
}: {
    sectionId: string;
    assetId: string;
    number: number;
    issueRecording: NonNullable<THCSPreviewOverlayProps['issueRecording']>;
    onAudioAction: () => void;
}) {
    const issue = useCallback(
        async (_handle?: string, signal?: AbortSignal) => {
            const grant = await issueRecording(sectionId, assetId, signal);
            return { ...grant, refreshAfter: grant.expiresAt - 15_000, crossOrigin: 'anonymous' as const };
        },
        [assetId, issueRecording, sectionId],
    );
    return <SavedSectionAudio sectionNumber={number} issue={issue} onAction={onAudioAction} />;
}

const READING_INTENTS = ['reading-cloze-mcq', 'reading-comprehension', 'reading-announcement', 'reading-cloze-wordbank'];

function convertDraftToPreviewTest(sections: THCSSection[], metadata: THCSTestMetadata): THCSTest {
    const totalQs = sections.flatMap((s) => s.questions).length;
    const totalPts = Math.round(sections.reduce((sum, s) => sum + getThcsSectionEffectivePoints(s), 0) * 100) / 100;

    plog('[Preview] Converting draft -> preview test');
    plog(`[Preview]   Sections: ${sections.length}, Questions: ${totalQs}, Points: ${totalPts}`);

    return {
        id: 'preview-' + Date.now(),
        testType: 'THCS-THPT',
        metadata,
        sections,
        questionCount: totalQs,
        totalPoints: totalPts,
        createdBy: 'preview',
        ownerId: 'preview',
        isPublic: false,
        isComplete: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
    };
}

function isSectionReading(section: THCSSection): boolean {
    if (!section.questions.length) return false;
    const firstType = section.questions[0]?.type || '';
    return READING_INTENTS.some((intent) => firstType.includes(intent));
}

export const THCSPreviewOverlay: React.FC<THCSPreviewOverlayProps> = ({
    sections,
    metadata,
    onClose,
    issueRecording,
    onAudioAction,
    audioLimitationNote,
}) => {
    const [interactive, setInteractive] = useState(false);
    const [currentSectionIndex, setCurrentSectionIndex] = useState(0);
    const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
    const [flaggedQuestions, setFlaggedQuestions] = useState<Set<string>>(new Set());
    const [isSubmitted, setIsSubmitted] = useState(false);
    const [questionResults, setQuestionResults] = useState<Record<string, boolean>>({});
    const [scoreDisplay, setScoreDisplay] = useState<{
        scaledScore: number;
        rawScore: number;
        maxRaw: number;
        percentage: number;
        pendingWritingCount?: number;
    } | null>(null);

    const [timeRemaining, setTimeRemaining] = useState((metadata.duration || 45) * 60);
    const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const handleSubmitRef = useRef<() => void>(() => {});
    const dialogRef = useRef<HTMLDialogElement>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);

    const testData = useMemo(() => convertDraftToPreviewTest(sections, metadata), [sections, metadata]);
    const currentSection = testData.sections[currentSectionIndex];
    const allQuestions = testData.sections.flatMap((s) => s.questions);
    const totalQuestions = allQuestions.length;

    // Open in native top-layer <dialog> for focus trapping & restore focus on close
    useEffect(() => {
        const dialog = dialogRef.current;
        previousFocusRef.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (dialog && !dialog.open) {
            if (typeof dialog.showModal === 'function') {
                dialog.showModal();
            } else {
                dialog.setAttribute('open', '');
            }
        }
        return () => {
            if (dialog?.open) {
                if (typeof dialog.close === 'function') dialog.close();
                else dialog.removeAttribute('open');
            }
            const prev = previousFocusRef.current;
            if (prev && prev.isConnected) prev.focus();
        };
    }, []);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [onClose]);

    const handleSubmitPreview = useCallback(() => {
        if (timerRef.current) clearInterval(timerRef.current);

        try {
            const gradingResult = markThcsTest(testData.id, 'preview-student', testData.sections, answers);
            const results: Record<string, boolean> = {};
            for (const [qNum, qr] of Object.entries(gradingResult.questionResults)) {
                results[qNum] = (qr as QuestionResult).isCorrect;
            }
            setQuestionResults(results);

            const { markingResult, thcsData } = thcsResultToTestMarkingResult(
                gradingResult,
                testData.metadata,
                testData.sections,
            );

            setScoreDisplay({
                scaledScore: gradingResult.scaledScore,
                rawScore: gradingResult.totalPoints,
                maxRaw: gradingResult.maxPoints,
                percentage: markingResult.percentage,
                pendingWritingCount: thcsData.pendingWritingCount,
            });
        } catch (err) {
            plog('[Preview] Grading failed:', err);
        }

        setIsSubmitted(true);
    }, [answers, testData]);

    handleSubmitRef.current = handleSubmitPreview;

    useEffect(() => {
        if (!interactive || isSubmitted) return;
        timerRef.current = setInterval(() => {
            setTimeRemaining((prev) => {
                if (prev <= 1) {
                    handleSubmitRef.current();
                    return 0;
                }
                return prev - 1;
            });
        }, 1000);
        return () => {
            if (timerRef.current) clearInterval(timerRef.current);
        };
    }, [interactive, isSubmitted]);

    const handleAnswer = useCallback(
        (questionNumber: number, answer: string | string[] | null) => {
            if (!interactive) return;
            setAnswers((prev) => {
                const next = { ...prev };
                if (answer === null) delete next[questionNumber.toString()];
                else next[questionNumber.toString()] = answer;
                return next;
            });
        },
        [interactive],
    );

    const handleToggleFlag = useCallback((questionId: string) => {
        setFlaggedQuestions((prev) => {
            const next = new Set(prev);
            next.has(questionId) ? next.delete(questionId) : next.add(questionId);
            return next;
        });
    }, []);

    const resetInteractiveState = () => {
        setAnswers({});
        setIsSubmitted(false);
        setQuestionResults({});
        setScoreDisplay(null);
        setTimeRemaining((metadata.duration || 45) * 60);
        setCurrentSectionIndex(0);
    };

    const formatTime = (seconds: number) => {
        const m = Math.floor(seconds / 60);
        const s = seconds % 60;
        return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    };

    const isTwoColumn = currentSection ? isSectionReading(currentSection) : false;
    const answeredCount = Object.keys(answers).length;

    return (
        <dialog
            ref={dialogRef}
            className="thcs-sd-preview"
            data-thcs-preview="true"
            aria-label="Student Test Preview"
            onCancel={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }}
            style={{
                position: 'fixed',
                inset: 0,
                width: '100vw',
                maxWidth: '100vw',
                height: '100dvh',
                maxHeight: '100dvh',
                margin: 0,
                padding: 0,
                border: 0,
                zIndex: 2500,
                background: 'var(--thcs-canvas)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
            }}
        >
            {/* Calm Dark-Ink Editorial Preview Header */}
            <div
                style={{
                    background: '#1d2433',
                    color: '#ffffff',
                    padding: '0.62rem 1.25rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '1rem',
                    flexWrap: 'wrap',
                    flexShrink: 0,
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span className="thcs-dot thcs-dot--sky" aria-hidden="true" />
                        <span style={{ fontSize: '0.84rem', fontWeight: 650, letterSpacing: '-0.01em' }}>
                            Preview Mode — {metadata.title || 'Untitled THCS Test'}
                        </span>
                    </div>

                    <div role="group" aria-label="Preview mode" style={{ display: 'inline-flex', gap: '0.25rem', background: 'rgba(255,255,255,0.1)', padding: '2px', borderRadius: '6px' }}>
                        <button
                            type="button"
                            onClick={() => { setInteractive(false); resetInteractiveState(); }}
                            style={{
                                border: 0,
                                borderRadius: '4px',
                                padding: '0.22rem 0.65rem',
                                fontSize: '0.75rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                                background: !interactive ? '#ffffff' : 'transparent',
                                color: !interactive ? '#1d2433' : 'rgba(255,255,255,0.82)',
                            }}
                        >
                            Static
                        </button>
                        <button
                            type="button"
                            onClick={() => { setInteractive(true); resetInteractiveState(); }}
                            style={{
                                border: 0,
                                borderRadius: '4px',
                                padding: '0.22rem 0.65rem',
                                fontSize: '0.75rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                                background: interactive ? '#ffffff' : 'transparent',
                                color: interactive ? '#1d2433' : 'rgba(255,255,255,0.82)',
                            }}
                        >
                            Interactive
                        </button>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                    {interactive && !isSubmitted && (
                        <span
                            style={{
                                color: timeRemaining < 60 ? '#fca5a5' : '#e2e8f0',
                                fontWeight: 700,
                                fontVariantNumeric: 'tabular-nums',
                                fontSize: '0.9rem',
                            }}
                        >
                            {formatTime(timeRemaining)}
                        </span>
                    )}
                    <button
                        type="button"
                        onClick={onClose}
                        style={{
                            background: 'rgba(255,255,255,0.14)',
                            border: '1px solid rgba(255,255,255,0.2)',
                            borderRadius: '6px',
                            color: '#ffffff',
                            padding: '0.32rem 0.8rem',
                            fontWeight: 600,
                            fontSize: '0.8rem',
                            cursor: 'pointer',
                        }}
                    >
                        Close Preview
                    </button>
                </div>
            </div>

            {audioLimitationNote && (
                <div className="thcs-banner thcs-banner--warn" role="status">
                    <span>{audioLimitationNote}</span>
                </div>
            )}

            {isSubmitted && scoreDisplay && (
                <div
                    style={{
                        background: 'var(--thcs-ok-bg)',
                        borderBottom: '1px solid var(--thcs-ok-border)',
                        padding: '0.85rem 1.35rem',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '1.5rem',
                        flexWrap: 'wrap',
                    }}
                >
                    <div style={{ fontWeight: 700, fontSize: '1.35rem', color: 'var(--thcs-ok)', fontVariantNumeric: 'tabular-nums' }}>
                        {scoreDisplay.scaledScore.toFixed(1)}/10
                    </div>
                    <div style={{ fontSize: '0.8125rem', color: 'var(--thcs-ok)', fontVariantNumeric: 'tabular-nums' }}>
                        <div>
                            Raw: {scoreDisplay.rawScore.toFixed(1)} / {scoreDisplay.maxRaw.toFixed(1)} pts ·{' '}
                            {scoreDisplay.percentage.toFixed(1)}% correct
                        </div>
                        {scoreDisplay.pendingWritingCount != null && scoreDisplay.pendingWritingCount > 0 && (
                            <div style={{ color: 'var(--thcs-warn)' }}>
                                {scoreDisplay.pendingWritingCount} writing question(s) pending manual review
                            </div>
                        )}
                    </div>
                    <button type="button" className="thcs-btn thcs-btn--sm" onClick={resetInteractiveState}>
                        Retry
                    </button>
                </div>
            )}

            {/* Main Split Preview Body */}
            <div style={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0 }}>
                <aside
                    style={{
                        width: 230,
                        background: 'var(--thcs-iris)',
                        borderRight: '1px solid var(--thcs-hairline)',
                        overflowY: 'auto',
                        padding: '1rem 0.75rem',
                        flexShrink: 0,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.35rem',
                    }}
                >
                    <span className="thcs-micro" style={{ padding: '0 0.5rem 0.25rem' }}>
                        Sections
                    </span>
                    {testData.sections.map((section, i) => (
                        <button
                            key={section.id}
                            type="button"
                            className="thcs-group-row"
                            aria-current={i === currentSectionIndex ? 'true' : undefined}
                            onClick={() => setCurrentSectionIndex(i)}
                        >
                            <div style={{ minWidth: 0, flex: 1 }}>
                                <div className="thcs-group-row__title">{section.name}</div>
                                <div className="thcs-group-row__meta">
                                    {section.questions.length} Q · {getThcsSectionEffectivePoints(section)} pts
                                </div>
                            </div>
                        </button>
                    ))}

                    <div style={{ marginTop: '1rem', padding: '0 0.5rem' }}>
                        <div style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--thcs-ink-muted)', marginBottom: '0.3rem', fontVariantNumeric: 'tabular-nums' }}>
                            Progress: {answeredCount}/{totalQuestions}
                        </div>
                        <div className="thcs-progress-track">
                            <div
                                className="thcs-progress-fill"
                                style={{ width: `${totalQuestions > 0 ? (answeredCount / totalQuestions) * 100 : 0}%` }}
                            />
                        </div>
                    </div>

                    {interactive && !isSubmitted && (
                        <button
                            type="button"
                            className="thcs-btn thcs-btn--primary"
                            style={{ width: '100%', marginTop: '0.85rem' }}
                            onClick={handleSubmitPreview}
                        >
                            Submit Preview
                        </button>
                    )}
                </aside>

                <div style={{ flex: 1, overflowY: 'auto', padding: '1.35rem 1.5rem' }}>
                    {currentSection && (
                        <>
                            <div
                                style={{
                                    marginBottom: '1rem',
                                    paddingBottom: '0.75rem',
                                    borderBottom: '1px solid var(--thcs-hairline)',
                                }}
                            >
                                <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 650, color: 'var(--thcs-ink)' }}>
                                    {currentSection.name}
                                </h2>
                                {currentSection.instructionText && (
                                    <p style={{ margin: '0.25rem 0 0', fontSize: '0.84rem', color: 'var(--thcs-ink-sec)', fontStyle: 'italic' }}>
                                        {currentSection.instructionText}
                                    </p>
                                )}
                            </div>

                            {currentSection.externalAudio && issueRecording && onAudioAction && (
                                <PreviewRecording
                                    key={currentSection.id}
                                    sectionId={currentSection.id}
                                    assetId={currentSection.externalAudio.assetId}
                                    number={currentSectionIndex + 1}
                                    issueRecording={issueRecording}
                                    onAudioAction={onAudioAction}
                                />
                            )}

                            <div
                                style={{
                                    display: isTwoColumn ? 'grid' : 'block',
                                    gridTemplateColumns: isTwoColumn ? '1fr 1fr' : undefined,
                                    gap: '1.5rem',
                                }}
                            >
                                {isTwoColumn && currentSection.passage && (
                                    <THCSPassagePanel
                                        passage={currentSection.passage}
                                        layout={currentSection.layout || 'two-column'}
                                        isVisible={true}
                                    />
                                )}

                                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                    {currentSection.isRawTextFallback || currentSection.questions.some((q) => q.type === 'raw-text-fallback') ? (
                                        <THCSRawTextFallback
                                            section={currentSection}
                                            answers={Object.fromEntries(
                                                currentSection.questions.map((q) => [
                                                    q.questionNumber.toString(),
                                                    String(answers[q.questionNumber.toString()] || ''),
                                                ]),
                                            )}
                                            onAnswerChange={(number, answer) => handleAnswer(Number(number), answer)}
                                            isReviewMode={!interactive || isSubmitted}
                                        />
                                    ) : (
                                        currentSection.questions.map((question) => {
                                            const qNum = question.questionNumber.toString();
                                            const studentAnswer = answers[qNum] || null;
                                            const isCorrect = isSubmitted ? questionResults[qNum] : undefined;
                                            return (
                                                <div key={question.id} id={`thcs-q-${question.id}`}>
                                                    <THCSQuestionRenderer
                                                        question={question}
                                                        selectedAnswer={studentAnswer}
                                                        onAnswer={(ans) => handleAnswer(question.questionNumber, ans)}
                                                        isReviewMode={isSubmitted}
                                                        isCorrect={isCorrect}
                                                        isFlagged={flaggedQuestions.has(question.id)}
                                                        onToggleFlag={() => handleToggleFlag(question.id)}
                                                    />
                                                </div>
                                            );
                                        })
                                    )}
                                </div>
                            </div>
                        </>
                    )}
                </div>
            </div>
        </dialog>
    );
};

export default THCSPreviewOverlay;
