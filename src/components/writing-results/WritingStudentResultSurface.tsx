import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RichContent } from '../../core/components/RichContent';
import { useScreenSize } from '../../core/platform';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import type { WritingTestTaskReference } from '../../services/writingTestService';
import { StudentOverlaySurface } from '../student/ui';
import AnnotatedEssayReadOnly from './AnnotatedEssayReadOnly';
import PublishedFeedbackPanel from './PublishedFeedbackPanel';
import WritingPublishedMarkupViewer from './WritingPublishedMarkupViewer';
import type {
    PublishedCommentData,
    PublishedCorrectionData,
    WritingResultSurfaceData,
    WritingResultTaskData,
} from './writingResultSurface';
import { formatElapsedTime, getVisibleCriteriaEntries } from './writingResultSurface';
import './writingResultSurface.css';

interface WritingStudentResultSurfaceProps {
    data: WritingResultSurfaceData;
    variant?: 'page' | 'panel';
    forceWidePanelLayout?: boolean;
    releaseNotice?: {
        title: string;
        body: string;
        tone: 'warning' | 'info';
    } | null;
    onMarkupViewChange?: (taskNumber: 1 | 2, mode: 'marked' | 'original') => void;
    onCriteriaToggle?: (expanded: boolean) => void;
}

type StudentPanelTab = 'prompt' | 'feedback' | 'scoring';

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

export default function WritingStudentResultSurface({
    data,
    variant = 'page',
    forceWidePanelLayout = false,
    releaseNotice = null,
    onMarkupViewChange,
    onCriteriaToggle,
}: WritingStudentResultSurfaceProps) {
    const [criteriaExpanded, setCriteriaExpanded] = useState(false);
    const [activeTaskNumber, setActiveTaskNumber] = useState<1 | 2>(data.tasks[0]?.taskNumber ?? 1);
    const [panelTab, setPanelTab] = useState<StudentPanelTab>('prompt');
    const [selectedFeedbackId, setSelectedFeedbackId] = useState<string | null>(null);
    const [selectedFeedbackAnchorViewportTop, setSelectedFeedbackAnchorViewportTop] = useState<number | null>(null);
    const [selectedFeedbackRequestKey, setSelectedFeedbackRequestKey] = useState(0);
    const [forceMarkedRequestKey, setForceMarkedRequestKey] = useState(0);
    const [mobileAnnotationSheetOpen, setMobileAnnotationSheetOpen] = useState(false);
    const [fallbackTaskRefs, setFallbackTaskRefs] = useState<Partial<Record<1 | 2, WritingTestTaskReference>>>({});
    const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
    const { isMobile } = useScreenSize();
    const essayContainerRef = useRef<HTMLElement | null>(null);
    const locatedAnchorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const locatedAnchorElsRef = useRef<HTMLElement[]>([]);
    const isPanel = variant === 'panel';
    const useSplitLayout = (variant === 'page' && !isMobile) || forceWidePanelLayout;
    const bandColumnCount = data.bandSummaryItems.length >= 3 ? 3 : Math.max(1, data.bandSummaryItems.length);
    const activeTask = useMemo(
        () => data.tasks.find((task) => task.taskNumber === activeTaskNumber) ?? data.tasks[0] ?? null,
        [activeTaskNumber, data.tasks],
    );
    const activeCriteriaEntries = useMemo(
        () => (activeTask ? getVisibleCriteriaEntries(activeTask) : []),
        [activeTask],
    );
    const activeFeedbackItems = useMemo(
        () => activeTask
            ? [...activeTask.comments, ...activeTask.corrections].sort((left, right) => left.from - right.from)
            : [],
        [activeTask],
    );
    const scoringLocked = data.phase !== 'published';
    const feedbackLocked = data.phase !== 'published';

    // Best-effort read-time fallback for older submissions that lack snapshotted Model Answer / caption metadata.
    // Strictly gated on phase === 'published' AND showModelAnswerToStudent === true for students.
    useEffect(() => {
        if (data.phase !== 'published' || !data.testId) {
            setFallbackTaskRefs({});
            return;
        }
        const needsFallback = data.tasks.some(
            (task) => !task.modelAnswer && task.showModelAnswerToStudent !== false,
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
    }, [data.phase, data.tasks, data.testId]);

    useEffect(() => {
        if (!activeTask) {
            return;
        }

        if (!data.tasks.some((task) => task.taskNumber === activeTaskNumber)) {
            setActiveTaskNumber(activeTask.taskNumber);
        }
    }, [activeTask, activeTaskNumber, data.tasks]);

    useEffect(() => {
        if ((panelTab === 'feedback' && feedbackLocked) || (panelTab === 'scoring' && scoringLocked)) {
            setPanelTab('prompt');
        }
    }, [feedbackLocked, panelTab, scoringLocked]);

    useEffect(() => {
        if (!selectedFeedbackId) {
            return;
        }

        if (!activeFeedbackItems.some((item) => item.id === selectedFeedbackId)) {
            setSelectedFeedbackId(null);
            setSelectedFeedbackAnchorViewportTop(null);
        }
    }, [activeFeedbackItems, selectedFeedbackId]);

    const handleCriteriaToggle = () => {
        const nextExpanded = !criteriaExpanded;
        setCriteriaExpanded(nextExpanded);
        onCriteriaToggle?.(nextExpanded);
    };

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

    const locateAnchorInEssay = useCallback((feedbackId: string) => {
        clearLocatedAnchor();
        const container = essayContainerRef.current;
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
        if (feedbackLocked) {
            return;
        }

        setSelectedFeedbackId(feedbackId);
        setSelectedFeedbackAnchorViewportTop(anchorViewportTop);
        setSelectedFeedbackRequestKey((current) => current + 1);
        if (useSplitLayout) {
            setPanelTab('feedback');
        } else {
            setMobileAnnotationSheetOpen(true);
        }
    };

    const handleFeedbackCardSelect = useCallback((feedbackId: string) => {
        if (feedbackLocked) {
            return;
        }

        setSelectedFeedbackId(feedbackId);
        setMobileAnnotationSheetOpen(false);
        setForceMarkedRequestKey((current) => current + 1);

        // Locate immediately if marked view is already active, and re-run on next frame if
        // WritingPublishedMarkupViewer just switched back from Original to Marked mode.
        locateAnchorInEssay(feedbackId);
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
                locateAnchorInEssay(feedbackId);
            });
        }
    }, [feedbackLocked, locateAnchorInEssay]);

    const activeFeedbackIndex = useMemo(
        () => (selectedFeedbackId ? activeFeedbackItems.findIndex((item) => item.id === selectedFeedbackId) : -1),
        [activeFeedbackItems, selectedFeedbackId],
    );
    const activeFeedbackItem = activeFeedbackIndex >= 0 ? activeFeedbackItems[activeFeedbackIndex] : null;

    if (!activeTask) {
        return null;
    }

    const activeTaskFallbackRef = fallbackTaskRefs[activeTask.taskNumber];
    const resolvedPromptImageCaption = activeTask.promptImageCaption || activeTaskFallbackRef?.promptImageCaption;
    const effectiveShowModelAnswer = activeTask.showModelAnswerToStudent !== undefined
        ? activeTask.showModelAnswerToStudent
        : activeTaskFallbackRef?.showModelAnswerToStudent;
    const resolvedModelAnswer = data.phase === 'published' && effectiveShowModelAnswer === true
        ? (activeTask.modelAnswer || activeTaskFallbackRef?.modelAnswer || undefined)
        : undefined;

    return (
        <div className="wr-surface" style={{ display: 'grid', gap: '1rem' }}>
            {releaseNotice && (
                <NoticeCard notice={releaseNotice} />
            )}

            <section className="wsr-header-card" style={cardStyle()}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    <div>
                        <div className="wsr-header-eyebrow" style={eyebrowStyle()}>{data.contextLabel}</div>
                        <h2 className="wsr-header-title" style={{ margin: '0.25rem 0 0', fontSize: isPanel ? '1.25rem' : '1.45rem', fontWeight: 800, color: 'var(--wr-heading, #384a3b)' }}>
                            {data.testTitle}
                        </h2>
                        {isPanel && (
                            <div style={{ fontFamily: 'var(--student-font-display, Georgia, serif)', fontSize: '1.65rem', color: '#4c6547', lineHeight: 1.2 }}>
                                {data.phase === 'published' && data.overallBand !== null
                                    ? data.overallBand.toFixed(1)
                                    : 'Awaiting review'}
                            </div>
                        )}
                        <div style={{ marginTop: '0.28rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap', color: 'var(--wr-muted, #63685e)', fontSize: '0.78rem' }}>
                            <span>{data.formatLabel}</span>
                            <span>&middot;</span>
                            <span>{formatVietnamDate(data.submittedAt)}</span>
                            {!isPanel && (
                                <>
                                    <span>&middot;</span>
                                    <span>{formatElapsedTime(data.totalElapsedTimeSeconds)}</span>
                                    <span>&middot;</span>
                                    <span>{data.totalWordCount} words</span>
                                </>
                            )}
                        </div>
                    </div>

                    {isPanel && data.phase !== 'published' && (
                        <div style={{ textAlign: 'right' }}>
                            <div style={{ fontFamily: 'var(--student-font-display, Georgia, serif)', fontSize: '1.4rem', color: '#4c6547', lineHeight: 1.2 }}>
                                {data.totalWordCount} words
                            </div>
                            <div style={{ fontSize: '0.76rem', color: 'var(--wr-muted, #63685e)', marginTop: '0.15rem' }}>
                                {formatElapsedTime(data.totalElapsedTimeSeconds)}
                            </div>
                        </div>
                    )}

                    {data.phase === 'published' && data.bandSummaryItems.length > 0 && (
                        <div
                            style={{
                                display: 'grid',
                                gridTemplateColumns: `repeat(${bandColumnCount}, minmax(84px, 1fr))`,
                                gap: '0.6rem',
                                minWidth: useSplitLayout ? '280px' : '100%',
                                maxWidth: useSplitLayout ? '380px' : '100%',
                                width: useSplitLayout ? 'auto' : '100%',
                            }}
                        >
                            {data.bandSummaryItems.map((item) => (
                                <div
                                    key={item.key}
                                    style={{
                                        padding: '0.75rem 0.8rem',
                                        borderRadius: '16px',
                                        borderWidth: '1px',
                                        borderStyle: 'solid',
                                        borderColor: item.tone === 'overall' ? '#c8d6bf' : 'var(--wr-border, #e3dfd4)',
                                        background: item.tone === 'overall' ? '#edf3e8' : 'var(--wr-canvas, #faf8f3)',
                                        textAlign: 'center',
                                    }}
                                >
                                    <div style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--wr-muted, #63685e)' }}>
                                        {item.label}
                                    </div>
                                    <div style={{ marginTop: '0.22rem', fontSize: item.tone === 'overall' ? '1.45rem' : '1.08rem', fontWeight: 800, color: item.tone === 'overall' ? '#384a3b' : 'var(--wr-ink, #2f3831)' }}>
                                        {item.band !== null ? item.band.toFixed(1) : '-'}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {data.phase === 'published' ? (
                    <div style={{ marginTop: '0.9rem', color: 'var(--wr-muted, #63685e)', fontSize: '0.9rem', lineHeight: 1.6 }}>
                        {data.teacherName
                            ? `Published by ${data.teacherName}${data.gradedAt ? ` on ${formatVietnamDate(data.gradedAt)}` : ''}.`
                            : 'Published teacher feedback.'}
                    </div>
                ) : (
                    <div className="wsr-pending-notice" style={{ marginTop: '0.9rem', color: 'var(--wr-muted, #63685e)', fontSize: '0.88rem', lineHeight: 1.6 }}>
                        Your submission is recorded. Your teacher has not published feedback yet, and your submitted essay remains available.
                    </div>
                )}
            </section>

            {data.tasks.length > 1 && (
                <div style={taskTabsStyle()}>
                    {data.tasks.map((task) => {
                        const active = task.taskNumber === activeTask.taskNumber;
                        return (
                            <button
                                key={task.taskNumber}
                                type="button"
                                className="wsr-task-btn"
                                data-active={active ? 'true' : 'false'}
                                onClick={() => setActiveTaskNumber(task.taskNumber)}
                                style={taskTabButtonStyle(active, isMobile)}
                            >
                                Task {task.taskNumber}
                                {task.isVoided ? ' | Voided' : ''}
                            </button>
                        );
                    })}
                </div>
            )}

            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: useSplitLayout ? 'minmax(0, 1.42fr) minmax(320px, 0.92fr)' : 'minmax(0, 1fr)',
                    gap: '1rem',
                    alignItems: 'start',
                }}
            >
                <section ref={essayContainerRef} style={{ display: 'grid', gap: '1rem', minWidth: 0 }}>
                    <div className="wsr-paper-card" style={cardStyle()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'baseline' }}>
                            <div>
                                <div className="wsr-paper-eyebrow" style={eyebrowStyle()}>{activeTask.taskType || `Task ${activeTask.taskNumber}`}</div>
                                <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.08rem', fontWeight: 800, color: 'var(--wr-heading, #384a3b)' }}>
                                    Task {activeTask.taskNumber} &middot; Your essay
                                </h3>
                            </div>
                            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', color: 'var(--wr-muted, #63685e)', fontSize: '0.8rem' }}>
                                <span>{activeTask.wordCount} words</span>
                                <span>{formatElapsedTime(activeTask.activeTimeSeconds)}</span>
                                {activeTask.isVoided && (
                                    <span style={{ color: 'var(--wr-red-ink, #9a3d34)', fontWeight: 700 }}>
                                        Voided{activeTask.voidReason ? `: ${activeTask.voidReason}` : ''}
                                    </span>
                                )}
                            </div>
                        </div>

                        <div style={{ marginTop: '1rem' }}>
                            {data.phase === 'published' ? (
                                activeTask.fallbackAnnotations.length > 0 && !activeTask.markedContent ? (
                                    <AnnotatedEssayReadOnly
                                        key={activeTask.taskNumber}
                                        essayText={activeTask.essayText}
                                        annotations={activeTask.fallbackAnnotations}
                                        onFeedbackSelect={handleEssayFeedbackSelect}
                                    />
                                ) : activeTask.markedContent || activeFeedbackItems.length > 0 ? (
                                    <WritingPublishedMarkupViewer
                                        key={activeTask.taskNumber}
                                        originalEssayText={activeTask.essayText}
                                        markedContent={activeTask.markedContent}
                                        comments={activeTask.comments}
                                        corrections={activeTask.corrections}
                                        selectedFeedbackId={selectedFeedbackId}
                                        compact={isPanel}
                                        forceMarkedRequestKey={forceMarkedRequestKey}
                                        onViewModeChange={(mode) => onMarkupViewChange?.(activeTask.taskNumber, mode)}
                                        onFeedbackSelect={handleEssayFeedbackSelect}
                                    />
                                ) : (
                                    <PlainEssayCard essayText={activeTask.essayText} />
                                )
                            ) : (
                                <PlainEssayCard essayText={activeTask.essayText} />
                            )}
                        </div>
                    </div>
                </section>

                <aside style={{ display: 'grid', gap: '1rem', minWidth: 0, position: useSplitLayout ? 'sticky' : 'static', top: 24 }}>
                    <section className="wsr-side-card" style={cardStyle()}>
                        <div className="wsr-tab-bar" style={panelTabsWrapStyle()}>
                            <button
                                type="button"
                                className="wsr-tab-btn"
                                data-active={panelTab === 'prompt' ? 'true' : 'false'}
                                onClick={() => setPanelTab('prompt')}
                                style={panelTabButtonStyle(panelTab === 'prompt', false, isMobile)}
                            >
                                Prompt
                            </button>
                            {!feedbackLocked && (
                                <button
                                    type="button"
                                    className="wsr-tab-btn"
                                    data-active={panelTab === 'feedback' ? 'true' : 'false'}
                                    onClick={() => setPanelTab('feedback')}
                                    style={panelTabButtonStyle(panelTab === 'feedback', false, isMobile)}
                                >
                                    Feedback
                                </button>
                            )}
                            {!scoringLocked && (
                                <button
                                    type="button"
                                    className="wsr-tab-btn"
                                    data-active={panelTab === 'scoring' ? 'true' : 'false'}
                                    onClick={() => setPanelTab('scoring')}
                                    style={panelTabButtonStyle(panelTab === 'scoring', false, isMobile)}
                                >
                                    Scoring
                                </button>
                            )}
                        </div>

                        <div style={{ marginTop: '1rem' }}>
                            {panelTab === 'prompt' && (
                                <PromptTab
                                    task={activeTask}
                                    phase={data.phase}
                                    promptImageCaption={resolvedPromptImageCaption}
                                    modelAnswer={resolvedModelAnswer}
                                />
                            )}

                            {panelTab === 'feedback' && !feedbackLocked && (
                                <FeedbackTab
                                    comments={activeTask.comments}
                                    corrections={activeTask.corrections}
                                    taskNumber={activeTask.taskNumber}
                                    selectedFeedbackId={selectedFeedbackId}
                                    selectedFeedbackAnchorViewportTop={selectedFeedbackAnchorViewportTop}
                                    selectedFeedbackRequestKey={selectedFeedbackRequestKey}
                                    alignToEssay={useSplitLayout}
                                    onSelectFeedback={handleFeedbackCardSelect}
                                />
                            )}

                            {panelTab === 'scoring' && (
                                <ScoringTab
                                    data={data}
                                    task={activeTask}
                                    criteriaEntries={activeCriteriaEntries}
                                    criteriaExpanded={criteriaExpanded}
                                    onCriteriaToggle={handleCriteriaToggle}
                                />
                            )}
                        </div>
                    </section>
                </aside>
            </div>

            {!useSplitLayout && !feedbackLocked && (
                <StudentOverlaySurface
                    open={mobileAnnotationSheetOpen && Boolean(activeFeedbackItem)}
                    onClose={() => setMobileAnnotationSheetOpen(false)}
                    variant="bottom-sheet"
                    title={
                        activeFeedbackItem
                            ? (activeFeedbackItem.kind === 'comment'
                                ? activeFeedbackItem.categoryLabel || 'Comment'
                                : activeFeedbackItem.label || 'Correction')
                            : 'Feedback'
                    }
                    description={
                        activeFeedbackItems.length > 1 && activeFeedbackIndex >= 0
                            ? `Annotation ${activeFeedbackIndex + 1} of ${activeFeedbackItems.length}`
                            : undefined
                    }
                    testId="writing-mobile-annotation-sheet"
                    footer={
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, width: '100%', flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', gap: 6 }}>
                                {activeFeedbackItems.length > 1 && (
                                    <>
                                        <button
                                            type="button"
                                            className="student-btn student-btn--secondary"
                                            disabled={activeFeedbackIndex <= 0}
                                            onClick={() => {
                                                const prev = activeFeedbackItems[activeFeedbackIndex - 1];
                                                if (prev) setSelectedFeedbackId(prev.id);
                                            }}
                                        >
                                            Previous
                                        </button>
                                        <button
                                            type="button"
                                            className="student-btn student-btn--secondary"
                                            disabled={activeFeedbackIndex < 0 || activeFeedbackIndex >= activeFeedbackItems.length - 1}
                                            onClick={() => {
                                                const next = activeFeedbackItems[activeFeedbackIndex + 1];
                                                if (next) setSelectedFeedbackId(next.id);
                                            }}
                                        >
                                            Next
                                        </button>
                                    </>
                                )}
                            </div>
                            <button
                                type="button"
                                className="student-btn student-btn--primary"
                                onClick={() => {
                                    if (activeFeedbackItem) {
                                        handleFeedbackCardSelect(activeFeedbackItem.id);
                                    } else {
                                        setMobileAnnotationSheetOpen(false);
                                    }
                                }}
                            >
                                Back to phrase &uarr;
                            </button>
                        </div>
                    }
                >
                    {activeFeedbackItem && (
                        <div style={{ display: 'grid', gap: '0.75rem' }}>
                            {activeFeedbackItem.anchorText && (
                                <div style={{ padding: '0.65rem 0.85rem', borderRadius: 10, background: '#edf3e8', color: '#333c32', fontSize: '0.9rem' }}>
                                    &ldquo;{activeFeedbackItem.anchorText}&rdquo;
                                </div>
                            )}
                            {activeFeedbackItem.kind === 'comment' ? (
                                <RichContent
                                    content={activeFeedbackItem.text}
                                    className="wr-rich-prose"
                                    style={{ color: 'var(--wr-ink, #2f3831)', lineHeight: 1.6, fontSize: '0.9rem' }}
                                />
                            ) : (
                                <div style={{ fontSize: '0.9rem', color: 'var(--wr-ink, #2f3831)', lineHeight: 1.6 }}>
                                    <strong>Replace with:</strong> {activeFeedbackItem.correctionText || 'No replacement text'}
                                </div>
                            )}
                        </div>
                    )}
                </StudentOverlaySurface>
            )}
        </div>
    );
}

function PromptTab({
    task,
    phase,
    promptImageCaption,
    modelAnswer,
}: {
    task: WritingResultTaskData;
    phase: WritingResultSurfaceData['phase'];
    promptImageCaption?: string;
    modelAnswer?: string;
}) {
    const [imageError, setImageError] = useState(false);
    useEffect(() => {
        setImageError(false);
    }, [task.promptImageUrl]);

    return (
        <div style={{ display: 'grid', gap: '1rem' }}>
            <div>
                <div style={eyebrowStyle()}>Task {task.taskNumber}</div>
                <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.04rem', fontWeight: 800, color: 'var(--wr-heading, #384a3b)' }}>
                    Prompt
                </h3>
            </div>

            {task.promptImageUrl && (
                imageError ? (
                    <div style={{ padding: '0.85rem 1rem', borderRadius: '14px', border: '1px dashed var(--wr-border-strong, #d4cfc2)', background: 'var(--wr-canvas, #faf8f3)', color: 'var(--wr-muted, #63685e)', fontSize: '0.85rem' }}>
                        Prompt chart image could not be loaded.
                    </div>
                ) : (
                    <figure style={{ margin: 0, display: 'grid', gap: '0.45rem' }}>
                        <img
                            src={task.promptImageUrl}
                            alt={`Task ${task.taskNumber} prompt`}
                            onError={() => setImageError(true)}
                            style={{ width: '100%', borderRadius: '16px', border: '1px solid var(--wr-border, #e3dfd4)', objectFit: 'contain', background: '#ffffff' }}
                        />
                        {promptImageCaption && (
                            <figcaption style={{ fontSize: '0.8rem', color: 'var(--wr-muted, #63685e)', lineHeight: 1.5 }}>
                                {promptImageCaption}
                            </figcaption>
                        )}
                    </figure>
                )
            )}

            <div className="wsr-muted-box" style={mutedPanelStyle()}>
                <div style={{ color: 'var(--wr-ink, #2f3831)', lineHeight: 1.7, fontSize: '0.92rem', whiteSpace: 'pre-wrap' }}>
                    {task.promptText}
                </div>
            </div>

            {phase === 'published' && modelAnswer && (
                <details className="wr-model-answer" data-testid="student-model-answer-disclosure">
                    <summary>Model Answer (Task {task.taskNumber})</summary>
                    <div className="wr-model-answer-body">{modelAnswer}</div>
                </details>
            )}

            <div className="wsr-meta-grid" style={metaGridStyle()}>
                <MetaTile label="Words" value={String(task.wordCount)} />
                <MetaTile label="Target" value={`${task.wordMinimum}+`} />
                <MetaTile label="Active Time" value={formatElapsedTime(task.activeTimeSeconds)} />
                <MetaTile label="Status" value={phase === 'published' ? 'Published' : 'Pending'} />
            </div>

            {phase === 'pending-review' && (
                <div className="wsr-muted-box" style={mutedPanelStyle()}>
                    <div style={{ fontSize: '0.78rem', fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--wr-muted, #63685e)', marginBottom: '0.45rem' }}>
                        What Happens Next
                    </div>
                    <div style={{ display: 'grid', gap: '0.7rem', color: 'var(--wr-muted, #63685e)', fontSize: '0.88rem', lineHeight: 1.6 }}>
                        <div>Your teacher will grade this submission in the Writing grading tool.</div>
                        <div>Comments, corrections, and scores stay hidden until that feedback is published.</div>
                        <div>Once published, this panel will show the same prompt, feedback, and scoring structure in read-only form.</div>
                    </div>
                </div>
            )}
        </div>
    );
}

function FeedbackTab({
    comments,
    corrections,
    taskNumber,
    selectedFeedbackId,
    selectedFeedbackAnchorViewportTop,
    selectedFeedbackRequestKey,
    alignToEssay,
    onSelectFeedback,
}: {
    comments: PublishedCommentData[];
    corrections: PublishedCorrectionData[];
    taskNumber: 1 | 2;
    selectedFeedbackId: string | null;
    selectedFeedbackAnchorViewportTop: number | null;
    selectedFeedbackRequestKey: number;
    alignToEssay: boolean;
    onSelectFeedback?: (feedbackId: string) => void;
}) {
    return (
        <div style={{ display: 'grid', gap: '1rem' }}>
            <div>
                <div style={eyebrowStyle()}>Task {taskNumber}</div>
                <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.04rem', fontWeight: 800, color: 'var(--wr-heading, #384a3b)' }}>
                    Published Feedback
                </h3>
            </div>

            <PublishedFeedbackPanel
                comments={comments}
                corrections={corrections}
                selectedFeedbackId={selectedFeedbackId}
                selectedFeedbackAnchorViewportTop={selectedFeedbackAnchorViewportTop}
                selectionRequestKey={selectedFeedbackRequestKey}
                alignToEssay={alignToEssay}
                onSelectFeedback={onSelectFeedback}
            />
        </div>
    );
}

function ScoringTab({
    data,
    task,
    criteriaEntries,
    criteriaExpanded,
    onCriteriaToggle,
}: {
    data: WritingResultSurfaceData;
    task: WritingResultTaskData;
    criteriaEntries: ReturnType<typeof getVisibleCriteriaEntries>;
    criteriaExpanded: boolean;
    onCriteriaToggle: () => void;
}) {
    return (
        <div style={{ display: 'grid', gap: '1rem' }}>
            <div>
                <div style={eyebrowStyle()}>Task {task.taskNumber}</div>
                <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.04rem', fontWeight: 800, color: 'var(--wr-heading, #384a3b)' }}>
                    Published Scoring
                </h3>
            </div>

            <div style={scoreGridStyle()}>
                <MetaTile label={task.taskNumber === 1 ? 'TA' : 'TR'} value={formatScoreValue(task.criteriaScores[task.taskNumber === 1 ? 'TA' : 'TR'])} />
                <MetaTile label="CC" value={formatScoreValue(task.criteriaScores.CC)} />
                <MetaTile label="LR" value={formatScoreValue(task.criteriaScores.LR)} />
                <MetaTile label="GRA" value={formatScoreValue(task.criteriaScores.GRA)} />
                <MetaTile label="Task Band" value={task.isVoided ? 'Voided' : formatBandValue(task.taskBand)} />
                <MetaTile label="Overall Band" value={formatBandValue(data.overallBand)} />
            </div>

            <div style={mutedPanelStyle()}>
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--wr-heading, #384a3b)', marginBottom: '0.55rem' }}>
                    Task Summary
                </div>
                {task.taskSummary ? (
                    <RichContent
                        content={task.taskSummary}
                        className="wr-rich-prose"
                        style={{ color: 'var(--wr-ink, #2f3831)', lineHeight: 1.6, fontSize: '0.88rem' }}
                    />
                ) : (
                    <div style={{ color: 'var(--wr-dim, #77786d)', fontSize: '0.86rem' }}>No published summary.</div>
                )}
            </div>

            <div style={mutedPanelStyle()}>
                <button
                    type="button"
                    onClick={onCriteriaToggle}
                    style={{
                        width: '100%',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        border: 'none',
                        background: 'transparent',
                        padding: 0,
                        cursor: 'pointer',
                    }}
                >
                    <div style={{ textAlign: 'left' }}>
                        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--wr-heading, #384a3b)' }}>
                            Criteria Feedback
                        </div>
                        <div style={{ marginTop: '0.18rem', fontSize: '0.82rem', color: 'var(--wr-muted, #63685e)' }}>
                            Read the published criterion-by-criterion breakdown
                        </div>
                    </div>
                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#4c6547' }}>
                        {criteriaExpanded ? 'Hide' : 'Show'}
                    </span>
                </button>

                {criteriaExpanded && (
                    <div style={{ display: 'grid', gap: '0.8rem', marginTop: '1rem' }}>
                        {criteriaEntries.length > 0 ? criteriaEntries.map((entry) => (
                            <div key={entry.key} style={{ padding: '0.85rem', borderRadius: '12px', background: 'var(--wr-surface, #fffefa)', border: '1px solid var(--wr-border, #e3dfd4)' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'baseline', marginBottom: '0.25rem' }}>
                                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--wr-heading, #384a3b)' }}>
                                        {CRITERIA_LABELS[entry.key] || entry.key}
                                    </span>
                                    {entry.score !== undefined && (
                                        <span style={{ fontSize: '0.78rem', color: '#4c6547', fontWeight: 700 }}>
                                            {entry.score}/9
                                        </span>
                                    )}
                                </div>
                                {entry.feedback ? (
                                    <RichContent
                                        content={entry.feedback}
                                        className="wr-rich-prose"
                                        style={{ color: 'var(--wr-ink, #2f3831)', lineHeight: 1.55, fontSize: '0.86rem' }}
                                    />
                                ) : (
                                    <div style={{ color: 'var(--wr-dim, #77786d)', fontSize: '0.84rem' }}>No published note.</div>
                                )}
                            </div>
                        )) : (
                            <EmptyPanelMessage message="No published criteria feedback for this task." />
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

function NoticeCard({
    notice,
}: {
    notice: NonNullable<WritingStudentResultSurfaceProps['releaseNotice']>;
}) {
    const warning = notice.tone === 'warning';
    return (
        <div
            style={{
                padding: '0.95rem 1rem',
                borderRadius: '16px',
                border: warning ? '1px solid #e4c77e' : '1px solid #c8d6bf',
                background: warning ? '#fff8e6' : '#edf3e8',
            }}
        >
            <div style={{ fontSize: '0.84rem', fontWeight: 800, color: warning ? '#815d15' : '#384a3b' }}>
                {notice.title}
            </div>
            <div style={{ marginTop: '0.3rem', fontSize: '0.85rem', lineHeight: 1.55, color: warning ? '#8b6520' : '#4c6547' }}>
                {notice.body}
            </div>
        </div>
    );
}

function PlainEssayCard({ essayText }: { essayText: string }) {
    return (
        <div
            className="wsr-plain-essay"
            style={{
                border: '1px solid var(--wr-border, #e3dfd4)',
                borderRadius: '16px',
                background: 'var(--wr-surface, #fffefa)',
                padding: '1.05rem 1.15rem',
                whiteSpace: 'pre-wrap',
                lineHeight: 1.82,
                color: 'var(--wr-ink, #2f3831)',
                fontFamily: "Georgia, 'Iowan Old Style', serif",
                fontSize: '0.98rem',
            }}
        >
            {essayText || 'No essay submitted'}
        </div>
    );
}

function EmptyPanelMessage({ message }: { message: string }) {
    return (
        <div style={{ padding: '0.95rem', borderRadius: '14px', background: 'var(--wr-canvas, #faf8f3)', border: '1px dashed var(--wr-border-strong, #d4cfc2)', color: 'var(--wr-muted, #63685e)', fontSize: '0.86rem' }}>
            {message}
        </div>
    );
}

function MetaTile({ label, value }: { label: string; value: string }) {
    return (
        <div className="wsr-meta-tile" style={{ padding: '0.85rem', borderRadius: '14px', background: 'var(--wr-canvas, #faf8f3)', border: '1px solid var(--wr-border, #e3dfd4)' }}>
            <div style={{ display: 'block', marginBottom: '0.28rem', fontSize: '0.74rem', fontWeight: 700, letterSpacing: '0.03em', textTransform: 'uppercase', color: 'var(--wr-muted, #63685e)' }}>
                {label}
            </div>
            <strong style={{ fontSize: '1rem', color: 'var(--wr-heading, #384a3b)' }}>{value}</strong>
        </div>
    );
}

function formatScoreValue(score: number | undefined) {
    return score !== undefined ? `${score}/9` : '-';
}

function formatBandValue(score: number | null) {
    return score !== null ? score.toFixed(1) : '-';
}

function cardStyle(): React.CSSProperties {
    return {
        background: 'var(--wr-surface, #fffefa)',
        border: '1px solid var(--wr-border, #e3dfd4)',
        borderRadius: '20px',
        padding: '1.1rem 1.15rem',
    };
}

function mutedPanelStyle(): React.CSSProperties {
    return {
        padding: '0.95rem',
        borderRadius: '14px',
        background: 'var(--wr-canvas, #faf8f3)',
        border: '1px solid var(--wr-border, #e3dfd4)',
    };
}

function eyebrowStyle(): React.CSSProperties {
    return {
        fontSize: '0.7rem',
        fontWeight: 800,
        color: 'var(--wr-muted, #63685e)',
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
    };
}

function taskTabsStyle(): React.CSSProperties {
    return {
        display: 'inline-flex',
        gap: '0.45rem',
        padding: '0.32rem',
        borderRadius: '16px',
        background: 'var(--wr-subtle, #f3f1ea)',
        border: '1px solid var(--wr-border, #e3dfd4)',
        width: 'fit-content',
        flexWrap: 'wrap',
    };
}

function taskTabButtonStyle(active: boolean, isMobile: boolean): React.CSSProperties {
    return {
        border: 'none',
        borderRadius: '12px',
        padding: '0.55rem 0.9rem',
        minHeight: isMobile ? 44 : 36,
        background: active ? 'var(--wr-surface, #fffefa)' : 'transparent',
        color: active ? 'var(--wr-heading, #384a3b)' : 'var(--wr-muted, #63685e)',
        fontSize: '0.84rem',
        fontWeight: 700,
        cursor: 'pointer',
        boxShadow: active ? '0 1px 2px rgba(47, 56, 49, 0.08)' : 'none',
    };
}

function panelTabsWrapStyle(): React.CSSProperties {
    return {
        display: 'inline-flex',
        gap: '0.4rem',
        padding: '0.32rem',
        borderRadius: '14px',
        background: 'var(--wr-subtle, #f3f1ea)',
        border: '1px solid var(--wr-border, #e3dfd4)',
        width: 'fit-content',
        flexWrap: 'wrap',
    };
}

function panelTabButtonStyle(active: boolean, disabled = false, isMobile = false): React.CSSProperties {
    return {
        border: 'none',
        borderRadius: '10px',
        padding: '0.5rem 0.85rem',
        minHeight: isMobile ? 44 : 34,
        background: active ? 'var(--wr-surface, #fffefa)' : 'transparent',
        color: disabled ? 'var(--wr-dim, #77786d)' : (active ? 'var(--wr-heading, #384a3b)' : 'var(--wr-muted, #63685e)'),
        fontSize: '0.82rem',
        fontWeight: 700,
        cursor: disabled ? 'not-allowed' : 'pointer',
        boxShadow: active ? '0 1px 2px rgba(47, 56, 49, 0.08)' : 'none',
    };
}

function metaGridStyle(): React.CSSProperties {
    return {
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: '0.75rem',
    };
}

function scoreGridStyle(): React.CSSProperties {
    return {
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: '0.75rem',
    };
}
