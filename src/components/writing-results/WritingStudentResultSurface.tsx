import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RichContent } from '../../core/components/RichContent';
import { useMediaQuery } from '../../hooks/useMediaQuery';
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
    const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
    const essayContainerRef = useRef<HTMLElement | null>(null);
    const locatedAnchorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const locatedAnchorElRef = useRef<HTMLElement | null>(null);
    const isPanel = variant === 'panel';
    const useSplitLayout = variant === 'page' || forceWidePanelLayout;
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
        if (locatedAnchorElRef.current) {
            locatedAnchorElRef.current.removeAttribute('data-located-anchor');
            locatedAnchorElRef.current.style.outline = '';
            locatedAnchorElRef.current.style.outlineOffset = '';
            locatedAnchorElRef.current.style.borderRadius = '';
            locatedAnchorElRef.current = null;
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
        const anchorElement = container.querySelector<HTMLElement>(
            `[data-comment-id="${escapedId}"], [data-correction-id="${escapedId}"], [data-annotation-id="${escapedId}"]`,
        );

        const targetElement = anchorElement ?? container;
        targetElement.scrollIntoView?.({
            behavior: prefersReducedMotion ? 'auto' : 'smooth',
            block: 'center',
        });

        if (anchorElement) {
            anchorElement.setAttribute('data-located-anchor', 'true');
            anchorElement.style.outline = '2px solid #4c6547';
            anchorElement.style.outlineOffset = '2px';
            anchorElement.style.borderRadius = '4px';
            locatedAnchorElRef.current = anchorElement;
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

    return (
        <div style={{ display: 'grid', gap: '1rem' }}>
            {releaseNotice && (
                <NoticeCard notice={releaseNotice} />
            )}

            <section className="wsr-header-card" style={cardStyle()}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    <div>
                        <div className="wsr-header-eyebrow" style={eyebrowStyle()}>{data.contextLabel}</div>
                        <h2 className="wsr-header-title" style={{ margin: '0.25rem 0 0', fontSize: isPanel ? '1.25rem' : '1.45rem', fontWeight: 800, color: '#111827' }}>
                            {data.testTitle}
                        </h2>
                        {isPanel && (
                            <div style={{ fontFamily: 'var(--student-font-display, Georgia, serif)', fontSize: '1.65rem', color: '#4d6643', lineHeight: 1.2 }}>
                                {data.phase === 'published' && data.overallBand !== null
                                    ? data.overallBand.toFixed(1)
                                    : 'Awaiting review'}
                            </div>
                        )}
                        <div style={{ marginTop: '0.28rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap', color: '#687762', fontSize: '0.78rem' }}>
                            <span>{data.formatLabel}</span>
                            <span>·</span>
                            <span>{new Date(data.submittedAt).toLocaleDateString()}</span>
                            {!isPanel && (
                                <>
                                    <span>·</span>
                                    <span>{formatElapsedTime(data.totalElapsedTimeSeconds)}</span>
                                    <span>·</span>
                                    <span>{data.totalWordCount} words</span>
                                </>
                            )}
                        </div>
                    </div>

                    {isPanel && data.phase !== 'published' && (
                        <div style={{ textAlign: 'right' }}>
                            <div style={{ fontFamily: 'var(--student-font-display, Georgia, serif)', fontSize: '1.4rem', color: '#4d6643', lineHeight: 1.2 }}>
                                {data.totalWordCount} words
                            </div>
                            <div style={{ fontSize: '0.76rem', color: '#687762', marginTop: '0.15rem' }}>
                                {formatElapsedTime(data.totalElapsedTimeSeconds)}
                            </div>
                        </div>
                    )}

                    {data.phase === 'published' && data.bandSummaryItems.length > 0 && (
                        <div
                            style={{
                                display: 'grid',
                                gridTemplateColumns: `repeat(${bandColumnCount}, minmax(88px, 1fr))`,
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
                                        border: item.tone === 'overall' ? '1px solid #c7d2fe' : '1px solid #dbe4ee',
                                        background: item.tone === 'overall' ? '#eef2ff' : '#f9fafb',
                                        textAlign: 'center',
                                    }}
                                >
                                    <div style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: '#6b7280' }}>
                                        {item.label}
                                    </div>
                                    <div style={{ marginTop: '0.22rem', fontSize: item.tone === 'overall' ? '1.45rem' : '1.08rem', fontWeight: 800, color: '#111827' }}>
                                        {item.band !== null ? item.band.toFixed(1) : '-'}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {data.phase === 'published' ? (
                    <div style={{ marginTop: '0.9rem', color: '#4b5563', fontSize: '0.9rem', lineHeight: 1.6 }}>
                        {data.teacherName
                            ? `Published by ${data.teacherName}${data.gradedAt ? ` on ${new Date(data.gradedAt).toLocaleDateString()}` : ''}.`
                            : 'Published teacher feedback.'}
                    </div>
                ) : (
                    <div className="wsr-pending-notice" style={{ marginTop: '0.9rem', color: '#4b5563', fontSize: '0.88rem', lineHeight: 1.6 }}>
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
                                style={taskTabButtonStyle(active)}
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
                    gridTemplateColumns: useSplitLayout ? 'minmax(0, 1.42fr) minmax(340px, 0.92fr)' : '1fr',
                    gap: '1rem',
                    alignItems: 'start',
                }}
            >
                <section ref={essayContainerRef} style={{ display: 'grid', gap: '1rem' }}>
                    <div className="wsr-paper-card" style={cardStyle()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'baseline' }}>
                            <div>
                                <div className="wsr-paper-eyebrow" style={eyebrowStyle()}>{activeTask.taskType || `Task ${activeTask.taskNumber}`}</div>
                                <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.08rem', fontWeight: 800, color: '#111827' }}>
                                    Task {activeTask.taskNumber} · Your essay
                                </h3>
                            </div>
                            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', color: '#6b7280', fontSize: '0.8rem' }}>
                                <span>{activeTask.wordCount} words</span>
                                <span>{formatElapsedTime(activeTask.activeTimeSeconds)}</span>
                                {activeTask.isVoided && (
                                    <span style={{ color: '#b91c1c', fontWeight: 700 }}>
                                        Voided{activeTask.voidReason ? `: ${activeTask.voidReason}` : ''}
                                    </span>
                                )}
                            </div>
                        </div>

                        <div style={{ marginTop: '1rem' }}>
                            {data.phase === 'published' ? (
                                activeTask.fallbackAnnotations.length > 0 && !activeTask.markedContent ? (
                                    <AnnotatedEssayReadOnly
                                        essayText={activeTask.essayText}
                                        annotations={activeTask.fallbackAnnotations}
                                        onFeedbackSelect={handleEssayFeedbackSelect}
                                    />
                                ) : activeTask.markedContent || activeFeedbackItems.length > 0 ? (
                                    <WritingPublishedMarkupViewer
                                        originalEssayText={activeTask.essayText}
                                        markedContent={activeTask.markedContent}
                                        comments={activeTask.comments}
                                        corrections={activeTask.corrections}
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

                <aside style={{ display: 'grid', gap: '1rem', position: useSplitLayout ? 'sticky' : 'static', top: 24 }}>
                    <section className="wsr-side-card" style={cardStyle()}>
                        <div className="wsr-tab-bar" style={panelTabsWrapStyle()}>
                            <button
                                type="button"
                                className="wsr-tab-btn"
                                data-active={panelTab === 'prompt' ? 'true' : 'false'}
                                onClick={() => setPanelTab('prompt')}
                                style={panelTabButtonStyle(panelTab === 'prompt')}
                            >
                                Prompt
                            </button>
                            {!feedbackLocked && (
                                <button
                                    type="button"
                                    className="wsr-tab-btn"
                                    data-active={panelTab === 'feedback' ? 'true' : 'false'}
                                    onClick={() => setPanelTab('feedback')}
                                    style={panelTabButtonStyle(panelTab === 'feedback')}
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
                                    style={panelTabButtonStyle(panelTab === 'scoring')}
                                >
                                    Scoring
                                </button>
                            )}
                        </div>

                        <div style={{ marginTop: '1rem' }}>
                            {panelTab === 'prompt' && (
                                <PromptTab task={activeTask} phase={data.phase} />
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
                                Back to phrase ↑
                            </button>
                        </div>
                    }
                >
                    {activeFeedbackItem && (
                        <div style={{ display: 'grid', gap: '0.75rem' }}>
                            {activeFeedbackItem.anchorText && (
                                <div style={{ padding: '0.65rem 0.85rem', borderRadius: 10, background: '#edf3e8', color: '#333c32', fontSize: '0.9rem' }}>
                                    “{activeFeedbackItem.anchorText}”
                                </div>
                            )}
                            {activeFeedbackItem.kind === 'comment' ? (
                                <RichContent
                                    content={activeFeedbackItem.text}
                                    style={{ color: '#374151', lineHeight: 1.6, fontSize: '0.9rem' }}
                                />
                            ) : (
                                <div style={{ fontSize: '0.9rem', color: '#374151', lineHeight: 1.6 }}>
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
}: {
    task: WritingResultTaskData;
    phase: WritingResultSurfaceData['phase'];
}) {
    return (
        <div style={{ display: 'grid', gap: '1rem' }}>
            <div>
                <div style={eyebrowStyle()}>Task {task.taskNumber}</div>
                <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.04rem', fontWeight: 800, color: '#111827' }}>
                    Prompt
                </h3>
            </div>

            {task.promptImageUrl && (
                <img
                    src={task.promptImageUrl}
                    alt={`Task ${task.taskNumber} prompt`}
                    style={{ width: '100%', borderRadius: '16px', border: '1px solid #dbe4ee', objectFit: 'cover' }}
                />
            )}

            <div className="wsr-muted-box" style={mutedPanelStyle()}>
                <div style={{ color: '#1f2937', lineHeight: 1.7, fontSize: '0.92rem', whiteSpace: 'pre-wrap' }}>
                    {task.promptText}
                </div>
            </div>

            <div className="wsr-meta-grid" style={metaGridStyle()}>
                <MetaTile label="Words" value={String(task.wordCount)} />
                <MetaTile label="Target" value={`${task.wordMinimum}+`} />
                <MetaTile label="Active Time" value={formatElapsedTime(task.activeTimeSeconds)} />
                <MetaTile label="Status" value={phase === 'published' ? 'Published' : 'Pending'} />
            </div>

            {phase === 'pending-review' && (
                <div className="wsr-muted-box" style={mutedPanelStyle()}>
                    <div style={{ fontSize: '0.78rem', fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: '#6b7280', marginBottom: '0.45rem' }}>
                        What Happens Next
                    </div>
                    <div style={{ display: 'grid', gap: '0.7rem', color: '#4b5563', fontSize: '0.88rem', lineHeight: 1.6 }}>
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
                <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.04rem', fontWeight: 800, color: '#111827' }}>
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
                <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.04rem', fontWeight: 800, color: '#111827' }}>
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
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#374151', marginBottom: '0.55rem' }}>
                    Task Summary
                </div>
                {task.taskSummary ? (
                    <RichContent content={task.taskSummary} style={{ color: '#374151', lineHeight: 1.6, fontSize: '0.88rem' }} />
                ) : (
                    <div style={{ color: '#9ca3af', fontSize: '0.86rem' }}>No published summary.</div>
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
                        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#374151' }}>
                            Criteria Feedback
                        </div>
                        <div style={{ marginTop: '0.18rem', fontSize: '0.82rem', color: '#6b7280' }}>
                            Read the published criterion-by-criterion breakdown
                        </div>
                    </div>
                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#4f46e5' }}>
                        {criteriaExpanded ? 'Hide' : 'Show'}
                    </span>
                </button>

                {criteriaExpanded && (
                    <div style={{ display: 'grid', gap: '0.8rem', marginTop: '1rem' }}>
                        {criteriaEntries.length > 0 ? criteriaEntries.map((entry) => (
                            <div key={entry.key} style={{ padding: '0.85rem', borderRadius: '12px', background: '#ffffff', border: '1px solid #e5e7eb' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'baseline', marginBottom: '0.25rem' }}>
                                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#111827' }}>
                                        {CRITERIA_LABELS[entry.key] || entry.key}
                                    </span>
                                    {entry.score !== undefined && (
                                        <span style={{ fontSize: '0.78rem', color: '#4f46e5', fontWeight: 700 }}>
                                            {entry.score}/9
                                        </span>
                                    )}
                                </div>
                                {entry.feedback ? (
                                    <RichContent content={entry.feedback} style={{ color: '#4b5563', lineHeight: 1.55, fontSize: '0.86rem' }} />
                                ) : (
                                    <div style={{ color: '#9ca3af', fontSize: '0.84rem' }}>No published note.</div>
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
                border: warning ? '1px solid #fcd34d' : '1px solid #bfdbfe',
                background: warning ? '#fffbeb' : '#eff6ff',
            }}
        >
            <div style={{ fontSize: '0.84rem', fontWeight: 800, color: warning ? '#92400e' : '#1d4ed8' }}>
                {notice.title}
            </div>
            <div style={{ marginTop: '0.3rem', fontSize: '0.85rem', lineHeight: 1.55, color: warning ? '#b45309' : '#3b82f6' }}>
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
                border: '1px solid #dbe4ee',
                borderRadius: '18px',
                background: '#ffffff',
                padding: '1rem 1.1rem',
                whiteSpace: 'pre-wrap',
                lineHeight: 1.8,
                color: '#1f2937',
                fontSize: '0.95rem',
            }}
        >
            {essayText || 'No essay submitted'}
        </div>
    );
}

function EmptyPanelMessage({ message }: { message: string }) {
    return (
        <div style={{ padding: '0.95rem', borderRadius: '14px', background: '#f9fafb', border: '1px solid #e5e7eb', color: '#9ca3af', fontSize: '0.86rem' }}>
            {message}
        </div>
    );
}

function MetaTile({ label, value }: { label: string; value: string }) {
    return (
        <div className="wsr-meta-tile" style={{ padding: '0.85rem', borderRadius: '14px', background: '#f8fafc', border: '1px solid #e2e8f0' }}>
            <div style={{ display: 'block', marginBottom: '0.28rem', fontSize: '0.74rem', fontWeight: 700, letterSpacing: '0.03em', textTransform: 'uppercase', color: '#64748b' }}>
                {label}
            </div>
            <strong style={{ fontSize: '1rem', color: '#0f172a' }}>{value}</strong>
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
        background: '#ffffff',
        border: '1px solid #e5e7eb',
        borderRadius: '20px',
        padding: '1.1rem 1.15rem',
    };
}

function mutedPanelStyle(): React.CSSProperties {
    return {
        padding: '0.95rem',
        borderRadius: '14px',
        background: '#f9fafb',
        border: '1px solid #e5e7eb',
    };
}

function eyebrowStyle(): React.CSSProperties {
    return {
        fontSize: '0.7rem',
        fontWeight: 800,
        color: '#6b7280',
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
    };
}

function taskTabsStyle(): React.CSSProperties {
    return {
        display: 'inline-flex',
        gap: '0.55rem',
        padding: '0.35rem',
        borderRadius: '16px',
        background: '#f3f4f6',
        border: '1px solid #e5e7eb',
        width: 'fit-content',
        flexWrap: 'wrap',
    };
}

function taskTabButtonStyle(active: boolean): React.CSSProperties {
    return {
        border: 'none',
        borderRadius: '12px',
        padding: '0.6rem 0.9rem',
        background: active ? '#ffffff' : 'transparent',
        color: active ? '#111827' : '#6b7280',
        fontSize: '0.84rem',
        fontWeight: 700,
        cursor: 'pointer',
        boxShadow: active ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
    };
}

function panelTabsWrapStyle(): React.CSSProperties {
    return {
        display: 'inline-flex',
        gap: '0.45rem',
        padding: '0.35rem',
        borderRadius: '14px',
        background: '#f3f4f6',
        border: '1px solid #e5e7eb',
        width: 'fit-content',
        flexWrap: 'wrap',
    };
}

function panelTabButtonStyle(active: boolean, disabled = false): React.CSSProperties {
    return {
        border: 'none',
        borderRadius: '10px',
        padding: '0.55rem 0.85rem',
        background: active ? '#ffffff' : 'transparent',
        color: disabled ? '#9ca3af' : (active ? '#111827' : '#6b7280'),
        fontSize: '0.82rem',
        fontWeight: 700,
        cursor: disabled ? 'not-allowed' : 'pointer',
        boxShadow: active ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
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
