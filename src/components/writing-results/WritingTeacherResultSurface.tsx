import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RichContent } from '../../core/components/RichContent';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import type { WritingSubmission } from '../../types/ielts-writing.types';
import type { WritingTestTaskReference } from '../../services/writingTestService';
import GradingAuditTrail from '../writing-grading/GradingAuditTrail';
import AnnotatedEssayReadOnly from './AnnotatedEssayReadOnly';
import PublishedFeedbackPanel from './PublishedFeedbackPanel';
import WritingPublishedMarkupViewer from './WritingPublishedMarkupViewer';
import type { WritingResultSurfaceData, WritingResultTaskData } from './writingResultSurface';
import { formatElapsedTime, getVisibleCriteriaEntries } from './writingResultSurface';
import './writingResultSurface.css';

interface WritingTeacherResultSurfaceProps {
    data: WritingResultSurfaceData;
    submission: WritingSubmission;
    onOpenGrading?: () => void;
    onReopen?: () => void;
    onClose?: () => void;
    onMarkupViewChange?: (taskNumber: 1 | 2, mode: 'marked' | 'original') => void;
}

const CRITERIA_LABELS: Record<string, string> = {
    TA: 'Task Achievement',
    TR: 'Task Response',
    CC: 'Coherence & Cohesion',
    LR: 'Lexical Resource',
    GRA: 'Grammatical Range & Accuracy',
};

function formatVietnamDate(timestamp: number): string {
    return new Date(timestamp).toLocaleDateString('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    });
}

export default function WritingTeacherResultSurface({
    data,
    submission,
    onOpenGrading,
    onReopen,
    onClose,
    onMarkupViewChange,
}: WritingTeacherResultSurfaceProps) {
    const isActionable = data.viewerMode === 'teacher-actionable';
    const hasDraft = data.phase === 'pending-review' && Boolean(data.draftOwnerTeacherId);
    const [selectedFeedbackId, setSelectedFeedbackId] = useState<string | null>(null);
    const [selectedFeedbackAnchorViewportTop, setSelectedFeedbackAnchorViewportTop] = useState<number | null>(null);
    const [selectedFeedbackRequestKey, setSelectedFeedbackRequestKey] = useState(0);
    const [forceMarkedRequestKey, setForceMarkedRequestKey] = useState(0);
    const [fallbackTaskRefs, setFallbackTaskRefs] = useState<Partial<Record<1 | 2, WritingTestTaskReference>>>({});
    const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
    const taskEssayRefs = useRef<Partial<Record<1 | 2, HTMLElement | null>>>({});
    const locatedAnchorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const locatedAnchorElsRef = useRef<HTMLElement[]>([]);

    const publishedFeedbackIds = useMemo(
        () => new Set(data.tasks.flatMap((task) => [...task.comments, ...task.corrections].map((item) => item.id))),
        [data.tasks],
    );

    // Best-effort read-time fallback for older submissions missing snapshotted modelAnswer / rubricNotes / promptImageCaption
    useEffect(() => {
        if (!data.testId) {
            setFallbackTaskRefs({});
            return;
        }
        const needsFallback = data.tasks.some(
            (task) => task.modelAnswer === undefined && task.rubricNotes === undefined,
        );
        if (!needsFallback) {
            return;
        }

        let cancelled = false;
        void (async () => {
            try {
                const { getWritingTestTaskReferences } = await import('../../services/writingTestService');
                const refs = await getWritingTestTaskReferences(data.testId!);
                if (!cancelled) {
                    setFallbackTaskRefs(refs);
                }
            } catch {
                if (!cancelled) {
                    setFallbackTaskRefs({});
                }
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [data.tasks, data.testId]);

    useEffect(() => {
        if (!selectedFeedbackId || publishedFeedbackIds.has(selectedFeedbackId)) {
            return;
        }

        setSelectedFeedbackId(null);
        setSelectedFeedbackAnchorViewportTop(null);
    }, [publishedFeedbackIds, selectedFeedbackId]);

    const clearLocatedAnchor = useCallback(() => {
        if (locatedAnchorTimerRef.current !== null) {
            clearTimeout(locatedAnchorTimerRef.current);
            locatedAnchorTimerRef.current = null;
        }
        if (locatedAnchorElsRef.current.length > 0) {
            locatedAnchorElsRef.current.forEach((el) => {
                el.removeAttribute('data-located-anchor');
            });
            locatedAnchorElsRef.current = [];
        }
    }, []);

    useEffect(() => clearLocatedAnchor, [clearLocatedAnchor]);

    const locateAnchorInEssay = useCallback((taskNumber: 1 | 2, feedbackId: string) => {
        clearLocatedAnchor();
        const container = taskEssayRefs.current[taskNumber];
        if (!container) return;

        const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(feedbackId)
            : feedbackId.replace(/["\\]/g, '\\$&');
        const anchorElements = Array.from(
            container.querySelectorAll<HTMLElement>(
                `[data-comment-id="${escapedId}"], [data-correction-id="${escapedId}"], [data-annotation-id="${escapedId}"]`,
            ),
        );

        const targetElement = anchorElements[0] ?? container;
        targetElement.scrollIntoView?.({
            behavior: prefersReducedMotion ? 'auto' : 'smooth',
            block: 'center',
        });

        if (anchorElements.length > 0) {
            anchorElements.forEach((el) => {
                el.setAttribute('data-located-anchor', 'true');
            });
            locatedAnchorElsRef.current = anchorElements;
            locatedAnchorTimerRef.current = setTimeout(() => {
                clearLocatedAnchor();
            }, 2200);
        }
    }, [clearLocatedAnchor, prefersReducedMotion]);

    const handleEssayFeedbackSelect = (feedbackId: string, anchorViewportTop: number | null) => {
        setSelectedFeedbackId(feedbackId);
        setSelectedFeedbackAnchorViewportTop(anchorViewportTop);
        setSelectedFeedbackRequestKey((current) => current + 1);
    };

    const handleFeedbackCardSelect = useCallback((taskNumber: 1 | 2, feedbackId: string) => {
        setSelectedFeedbackId(feedbackId);
        setSelectedFeedbackAnchorViewportTop(null);
        setForceMarkedRequestKey((current) => current + 1);

        locateAnchorInEssay(taskNumber, feedbackId);
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
                locateAnchorInEssay(taskNumber, feedbackId);
            });
        }
    }, [locateAnchorInEssay]);

    return (
        <div className="wr-surface" style={{ display: 'grid', gap: '1rem', fontFamily: "'Inter', sans-serif" }}>
            <section style={heroCardStyle()}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
                    <div>
                        <div style={eyebrowStyle()}>{data.contextLabel}</div>
                        <h2 style={{ margin: '0.25rem 0 0', fontSize: '1.55rem', fontWeight: 800, color: 'var(--teacher-ink, #2f3831)' }}>
                            {submission.studentName}
                        </h2>
                        <div style={{ marginTop: '0.45rem', display: 'flex', gap: '0.6rem', flexWrap: 'wrap', color: 'var(--teacher-muted, #63685e)', fontSize: '0.84rem' }}>
                            <span>{data.testTitle}</span>
                            <span>&middot;</span>
                            <span>{data.formatLabel}</span>
                            <span>&middot;</span>
                            <span>{formatVietnamDate(data.submittedAt)}</span>
                            <span>&middot;</span>
                            <span>{formatElapsedTime(data.totalElapsedTimeSeconds)}</span>
                            <span>&middot;</span>
                            <span>{data.totalWordCount} words</span>
                        </div>
                    </div>

                    <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'flex-end' }}>
                        {data.phase === 'published' && data.bandSummaryItems.map((item) => (
                            <div
                                key={item.key}
                                style={{
                                    minWidth: 92,
                                    padding: '0.7rem 0.82rem',
                                    borderRadius: '16px',
                                    borderWidth: '1px',
                                    borderStyle: 'solid',
                                    borderColor: item.tone === 'overall' ? '#c8d6bf' : 'var(--teacher-border, #e7e3d8)',
                                    background: item.tone === 'overall' ? 'var(--teacher-soft, #edf3e8)' : 'rgba(255,255,255,0.85)',
                                    textAlign: 'center',
                                }}
                            >
                                <div style={{ fontSize: '0.68rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--teacher-muted, #63685e)' }}>
                                    {item.label}
                                </div>
                                <div style={{ marginTop: '0.2rem', fontSize: item.tone === 'overall' ? '1.4rem' : '1.05rem', fontWeight: 800, color: 'var(--teacher-ink, #2f3831)' }}>
                                    {item.band !== null ? item.band.toFixed(1) : '\u2014'}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                <div style={{ marginTop: '1rem', display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    {data.phase === 'pending-review' && isActionable && onOpenGrading && (
                        <ActionButton label={hasDraft ? 'Resume Draft' : 'Grade Now'} onClick={onOpenGrading} tone="primary" />
                    )}
                    {data.phase === 'published' && isActionable && onReopen && (
                        <ActionButton label="Reopen Grading" onClick={onReopen} tone="secondary" />
                    )}
                    {onClose && (
                        <ActionButton label="Close" onClick={onClose} tone="ghost" />
                    )}
                </div>

                {data.phase === 'pending-review' ? (
                    <StatusNotice
                        tone={isActionable ? 'warning' : 'info'}
                        title={isActionable ? (hasDraft ? 'Draft in progress' : 'Awaiting grading') : 'Read-only pending review'}
                        body={
                            isActionable
                                ? (hasDraft
                                    ? 'A private grading draft exists for this submission. Resume from the grading tool to continue.'
                                    : 'This submission is ready for grading. The student view stays awaiting review until feedback is published.')
                                : 'This submission is visible to you, but grading actions are disabled by visibility ownership rules.'
                        }
                    />
                ) : (
                    <StatusNotice
                        tone="info"
                        title={data.teacherName ? `Published by ${data.teacherName}` : 'Published feedback'}
                        body={
                            data.auditVersion
                                ? `Published version v${data.auditVersion}${data.gradedAt ? ` on ${formatVietnamDate(data.gradedAt)}` : ''}. Matches the student-visible published feedback.`
                                : 'Matches the student-visible published feedback.'
                        }
                    />
                )}
            </section>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: '1rem', alignItems: 'start' }}>
                <div style={{ display: 'grid', gap: '1rem', minWidth: 0 }}>
                    {data.tasks.map((task) => {
                        const fallbackRef = fallbackTaskRefs[task.taskNumber];
                        const resolvedCaption = task.promptImageCaption || fallbackRef?.promptImageCaption;
                        const resolvedModelAnswer = task.modelAnswer || fallbackRef?.modelAnswer;
                        const resolvedRubricNotes = task.rubricNotes || fallbackRef?.rubricNotes;
                        const studentCanSeeModel = (task.showModelAnswerToStudent ?? fallbackRef?.showModelAnswerToStudent) === true;

                        return (
                            <section
                                key={task.taskNumber}
                                ref={(node) => {
                                    taskEssayRefs.current[task.taskNumber] = node;
                                }}
                                style={surfaceCardStyle()}
                            >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '1rem', flexWrap: 'wrap' }}>
                                    <div>
                                        <div style={eyebrowStyle()}>{task.taskType || `Task ${task.taskNumber}`}</div>
                                        <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.08rem', fontWeight: 800, color: 'var(--teacher-ink, #2f3831)' }}>
                                            Task {task.taskNumber}
                                        </h3>
                                    </div>
                                    <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap', color: 'var(--teacher-muted, #63685e)', fontSize: '0.8rem' }}>
                                        <span>{task.wordCount} words</span>
                                        <span>{formatElapsedTime(task.activeTimeSeconds)}</span>
                                        {task.isVoided && (
                                            <span style={{ color: 'var(--teacher-red-ink, #9a3d34)', fontWeight: 700 }}>
                                                Voided{task.voidReason ? `: ${task.voidReason}` : ''}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <TeacherPromptBlock
                                    task={task}
                                    promptImageCaption={resolvedCaption}
                                    modelAnswer={resolvedModelAnswer}
                                    rubricNotes={resolvedRubricNotes}
                                    studentCanSeeModel={studentCanSeeModel}
                                />

                                <div style={{ marginTop: '1rem' }}>
                                    {data.phase === 'published' ? (
                                        task.fallbackAnnotations.length > 0 && !task.markedContent ? (
                                            <AnnotatedEssayReadOnly
                                                key={task.taskNumber}
                                                essayText={task.essayText}
                                                annotations={task.fallbackAnnotations}
                                                onFeedbackSelect={handleEssayFeedbackSelect}
                                            />
                                        ) : task.markedContent || task.comments.length > 0 || task.corrections.length > 0 ? (
                                            <WritingPublishedMarkupViewer
                                                key={task.taskNumber}
                                                originalEssayText={task.essayText}
                                                markedContent={task.markedContent}
                                                comments={task.comments}
                                                corrections={task.corrections}
                                                selectedFeedbackId={selectedFeedbackId}
                                                forceMarkedRequestKey={forceMarkedRequestKey}
                                                onViewModeChange={(mode) => onMarkupViewChange?.(task.taskNumber, mode)}
                                                onFeedbackSelect={handleEssayFeedbackSelect}
                                            />
                                        ) : (
                                            <PlainEssayCard essayText={task.essayText} />
                                        )
                                    ) : (
                                        <PlainEssayCard essayText={task.essayText} />
                                    )}
                                </div>
                            </section>
                        );
                    })}
                </div>

                <aside style={{ display: 'grid', gap: '1rem', minWidth: 0, position: 'sticky', top: 24 }}>
                    {data.phase === 'published' ? (
                        <>
                            <section style={surfaceCardStyle()}>
                                <div style={eyebrowStyle()}>Published Feedback</div>
                                <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.02rem', fontWeight: 800, color: 'var(--teacher-ink, #2f3831)' }}>
                                    Task Summary
                                </h3>
                                <div style={{ display: 'grid', gap: '0.9rem', marginTop: '0.95rem' }}>
                                    {data.tasks.map((task) => (
                                        <div key={task.taskNumber} style={{ padding: '0.95rem', borderRadius: '16px', background: 'var(--teacher-canvas, #faf8f3)', border: '1px solid var(--teacher-border, #e7e3d8)' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'baseline', marginBottom: '0.45rem' }}>
                                                <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--teacher-ink, #2f3831)' }}>Task {task.taskNumber}</span>
                                                {task.isVoided ? (
                                                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--teacher-red-ink, #9a3d34)' }}>
                                                        Voided
                                                    </span>
                                                ) : task.taskBand !== null ? (
                                                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--teacher-accent, #3f6a58)' }}>
                                                        Band {task.taskBand.toFixed(1)}
                                                    </span>
                                                ) : null}
                                            </div>
                                            {task.taskSummary ? (
                                                <RichContent
                                                    content={task.taskSummary}
                                                    className="wr-rich-prose"
                                                    style={{ color: 'var(--teacher-ink, #2f3831)', lineHeight: 1.6, fontSize: '0.88rem' }}
                                                />
                                            ) : (
                                                <div style={{ color: 'var(--teacher-muted, #63685e)', fontSize: '0.85rem' }}>No published summary.</div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </section>

                            <section style={surfaceCardStyle()}>
                                <div style={eyebrowStyle()}>Published Feedback</div>
                                <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.02rem', fontWeight: 800, color: 'var(--teacher-ink, #2f3831)' }}>
                                    Comments &amp; Corrections
                                </h3>
                                <div style={{ display: 'grid', gap: '0.95rem', marginTop: '0.95rem' }}>
                                    {data.tasks.map((task) => (
                                        <div key={`feedback-${task.taskNumber}`} style={{ padding: '0.95rem', borderRadius: '16px', background: 'var(--teacher-canvas, #faf8f3)', border: '1px solid var(--teacher-border, #e7e3d8)' }}>
                                            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--teacher-ink, #2f3831)', marginBottom: '0.7rem' }}>
                                                Task {task.taskNumber}
                                            </div>
                                            <PublishedFeedbackPanel
                                                comments={task.comments}
                                                corrections={task.corrections}
                                                selectedFeedbackId={selectedFeedbackId}
                                                selectedFeedbackAnchorViewportTop={selectedFeedbackAnchorViewportTop}
                                                selectionRequestKey={selectedFeedbackRequestKey}
                                                alignToEssay
                                                onSelectFeedback={(feedbackId) => handleFeedbackCardSelect(task.taskNumber, feedbackId)}
                                                maxHeight="min(52vh, 560px)"
                                            />
                                        </div>
                                    ))}
                                </div>
                            </section>

                            <section style={surfaceCardStyle()}>
                                <div style={eyebrowStyle()}>Published Feedback</div>
                                <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.02rem', fontWeight: 800, color: 'var(--teacher-ink, #2f3831)' }}>
                                    Criteria Feedback
                                </h3>
                                <div style={{ display: 'grid', gap: '0.95rem', marginTop: '0.95rem' }}>
                                    {data.tasks.map((task) => {
                                        const entries = getVisibleCriteriaEntries(task);
                                        if (entries.length === 0) {
                                            return null;
                                        }

                                        return (
                                            <div key={`criteria-${task.taskNumber}`} style={{ padding: '0.95rem', borderRadius: '16px', background: 'var(--teacher-canvas, #faf8f3)', border: '1px solid var(--teacher-border, #e7e3d8)' }}>
                                                <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--teacher-ink, #2f3831)', marginBottom: '0.7rem' }}>
                                                    Task {task.taskNumber}
                                                </div>
                                                <div style={{ display: 'grid', gap: '0.85rem' }}>
                                                    {entries.map((entry) => (
                                                        <div key={`${task.taskNumber}-${entry.key}`}>
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.5rem', marginBottom: '0.25rem' }}>
                                                                <span style={{ fontSize: '0.79rem', fontWeight: 700, color: 'var(--teacher-ink, #2f3831)' }}>
                                                                    {CRITERIA_LABELS[entry.key] || entry.key}
                                                                </span>
                                                                {entry.score !== undefined && (
                                                                    <span style={{ fontSize: '0.78rem', color: 'var(--teacher-accent, #3f6a58)', fontWeight: 700 }}>
                                                                        {entry.score.toFixed(1)}/9
                                                                    </span>
                                                                )}
                                                            </div>
                                                            {entry.feedback ? (
                                                                <RichContent
                                                                    content={entry.feedback}
                                                                    className="wr-rich-prose"
                                                                    style={{ color: 'var(--teacher-muted, #63685e)', lineHeight: 1.55, fontSize: '0.86rem' }}
                                                                />
                                                            ) : (
                                                                <div style={{ color: 'var(--teacher-muted, #63685e)', fontSize: '0.84rem' }}>No published note.</div>
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </section>

                            {submission.auditTrail?.length > 0 && (
                                <section style={surfaceCardStyle()}>
                                    <div style={eyebrowStyle()}>Audit</div>
                                    <h3 style={{ margin: '0.2rem 0 0.85rem', fontSize: '1.02rem', fontWeight: 800, color: 'var(--teacher-ink, #2f3831)' }}>
                                        Version History
                                    </h3>
                                    <GradingAuditTrail entries={submission.auditTrail} />
                                </section>
                            )}
                        </>
                    ) : (
                        <section style={surfaceCardStyle()}>
                            <div style={eyebrowStyle()}>Submission Status</div>
                            <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.02rem', fontWeight: 800, color: 'var(--teacher-ink, #2f3831)' }}>
                                Pending Review
                            </h3>
                            <div style={{ display: 'grid', gap: '0.7rem', marginTop: '0.9rem', color: 'var(--teacher-muted, #63685e)', fontSize: '0.9rem', lineHeight: 1.55 }}>
                                <div>Published feedback will appear here once grading is published. Private drafts stay hidden from students.</div>
                                <div>{isActionable ? 'Open the grading workspace to review, annotate, score, and publish this submission.' : 'This teacher view is read-only under visibility ownership rules.'}</div>
                            </div>
                        </section>
                    )}
                </aside>
            </div>
        </div>
    );
}

function TeacherPromptBlock({
    task,
    promptImageCaption,
    modelAnswer,
    rubricNotes,
    studentCanSeeModel,
}: {
    task: WritingResultTaskData;
    promptImageCaption?: string;
    modelAnswer?: string;
    rubricNotes?: string;
    studentCanSeeModel: boolean;
}) {
    const [imageError, setImageError] = useState(false);
    useEffect(() => {
        setImageError(false);
    }, [task.promptImageUrl]);

    return (
        <div style={{ marginTop: '0.95rem', display: 'grid', gap: '0.75rem' }}>
            <div style={{ padding: '0.95rem 1rem', borderRadius: '16px', background: 'var(--teacher-canvas, #faf8f3)', border: '1px solid var(--teacher-border, #e7e3d8)' }}>
                <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--teacher-muted, #63685e)', marginBottom: '0.45rem' }}>
                    Prompt
                </div>
                {task.promptImageUrl && (
                    imageError ? (
                        <div style={{ marginBottom: '0.75rem', padding: '0.75rem', borderRadius: '12px', border: '1px dashed var(--teacher-border-strong, #d7d3c6)', color: 'var(--teacher-muted, #63685e)', fontSize: '0.84rem' }}>
                            Task {task.taskNumber} prompt image could not be loaded.
                        </div>
                    ) : (
                        <figure style={{ margin: '0 0 0.75rem', display: 'grid', gap: '0.35rem' }}>
                            <img
                                src={task.promptImageUrl}
                                alt={`Task ${task.taskNumber} prompt visual`}
                                onError={() => setImageError(true)}
                                style={{ width: '100%', maxHeight: 360, objectFit: 'contain', borderRadius: '12px', border: '1px solid var(--teacher-border, #e7e3d8)', background: '#ffffff' }}
                            />
                            {promptImageCaption && (
                                <figcaption style={{ fontSize: '0.8rem', color: 'var(--teacher-muted, #63685e)', lineHeight: 1.45 }}>
                                    {promptImageCaption}
                                </figcaption>
                            )}
                        </figure>
                    )
                )}
                <div style={{ color: 'var(--teacher-ink, #2f3831)', fontSize: '0.94rem', lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>
                    {task.promptText}
                </div>
            </div>

            {modelAnswer && (
                <details className="wr-model-answer" data-testid={`teacher-model-answer-task-${task.taskNumber}`}>
                    <summary>
                        Model Answer (Task {task.taskNumber})
                        <span style={{ marginLeft: '0.5rem', fontSize: '0.74rem', fontWeight: 600, color: 'var(--teacher-muted, #63685e)' }}>
                            {studentCanSeeModel ? 'Visible to student after publish' : 'Teacher reference only'}
                        </span>
                    </summary>
                    <div className="wr-model-answer-body">{modelAnswer}</div>
                </details>
            )}

            {rubricNotes && (
                <details className="wr-model-answer" data-testid={`teacher-rubric-notes-task-${task.taskNumber}`}>
                    <summary>Rubric Notes (Task {task.taskNumber})</summary>
                    <div className="wr-model-answer-body" style={{ fontFamily: "'Inter', sans-serif", fontSize: '0.88rem' }}>
                        {rubricNotes}
                    </div>
                </details>
            )}
        </div>
    );
}

function StatusNotice({
    tone,
    title,
    body,
}: {
    tone: 'warning' | 'info';
    title: string;
    body: string;
}) {
    const warning = tone === 'warning';
    return (
        <div
            style={{
                marginTop: '1rem',
                padding: '0.95rem 1rem',
                borderRadius: '16px',
                background: warning ? 'var(--teacher-warning-soft, #fff4d6)' : 'var(--teacher-soft, #edf3e8)',
                border: warning ? '1px solid var(--teacher-warning-border, #e4c77e)' : '1px solid var(--teacher-border, #e7e3d8)',
            }}
        >
            <div style={{ fontSize: '0.84rem', fontWeight: 800, color: warning ? 'var(--teacher-warning-ink, #815d15)' : 'var(--teacher-accent, #3f6a58)' }}>
                {title}
            </div>
            <div style={{ marginTop: '0.3rem', fontSize: '0.85rem', lineHeight: 1.55, color: warning ? 'var(--teacher-warning-ink, #815d15)' : 'var(--teacher-muted, #63685e)' }}>
                {body}
            </div>
        </div>
    );
}

function ActionButton({
    label,
    onClick,
    tone,
}: {
    label: string;
    onClick: () => void;
    tone: 'primary' | 'secondary' | 'ghost';
}) {
    const styles = tone === 'primary'
        ? { background: 'var(--teacher-ink, #2f3831)', color: 'var(--teacher-surface, #fffefa)', border: '1px solid var(--teacher-ink, #2f3831)' }
        : tone === 'secondary'
            ? { background: 'var(--teacher-surface, #fffefa)', color: 'var(--teacher-accent, #3f6a58)', border: '1px solid var(--teacher-border-strong, #d7d3c6)' }
            : { background: 'var(--teacher-surface, #fffefa)', color: 'var(--teacher-muted, #63685e)', border: '1px solid var(--teacher-border, #e7e3d8)' };

    return (
        <button
            type="button"
            onClick={onClick}
            style={{
                ...styles,
                borderRadius: 999,
                padding: '0.62rem 1rem',
                fontSize: '0.84rem',
                fontWeight: 700,
                cursor: 'pointer',
            }}
        >
            {label}
        </button>
    );
}

function PlainEssayCard({ essayText }: { essayText: string }) {
    return (
        <div
            style={{
                border: '1px solid var(--teacher-border, #e7e3d8)',
                borderRadius: '16px',
                background: 'var(--teacher-surface, #fffefa)',
                padding: '1.05rem 1.15rem',
                whiteSpace: 'pre-wrap',
                lineHeight: 1.82,
                color: 'var(--teacher-ink, #2f3831)',
                fontFamily: "Georgia, 'Iowan Old Style', serif",
                fontSize: '0.98rem',
            }}
        >
            {essayText || 'No essay submitted'}
        </div>
    );
}

function heroCardStyle(): React.CSSProperties {
    return {
        background: 'var(--teacher-surface, #fffefa)',
        border: '1px solid var(--teacher-border, #e7e3d8)',
        borderRadius: '24px',
        padding: '1.25rem 1.3rem',
        boxShadow: '0 18px 40px rgba(47, 56, 49, 0.04)',
    };
}

function surfaceCardStyle(): React.CSSProperties {
    return {
        background: 'var(--teacher-surface, #fffefa)',
        border: '1px solid var(--teacher-border, #e7e3d8)',
        borderRadius: '20px',
        padding: '1.1rem 1.15rem',
        boxShadow: '0 12px 28px rgba(47, 56, 49, 0.03)',
    };
}

function eyebrowStyle(): React.CSSProperties {
    return {
        fontSize: '0.7rem',
        fontWeight: 800,
        color: 'var(--teacher-muted, #63685e)',
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
    };
}
