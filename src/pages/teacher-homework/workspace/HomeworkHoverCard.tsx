import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isBookHomeworkCompatibilityProjection } from '../../../services/book-homework/bookHomeworkCompatibilityProjection.service';
import type { HomeworkAssignment } from '../../../types/homework.types';
import {
    formatFeedbackPolicyLabel,
    formatMaterialLabel,
    formatVietnamShortDateTime,
    getFallbackAssignmentMetrics,
    getRecipientPresentation,
    type AssignmentMetrics,
} from './homeworkCalendarUtils';

export interface HomeworkHoverCardProps {
    readonly homework: HomeworkAssignment;
    readonly metrics?: AssignmentMetrics;
    readonly hydrating?: boolean;
    readonly onOpenDetail: (homework: HomeworkAssignment) => void;
    readonly className?: string;
}

interface FloatingPosition {
    readonly top: number;
    readonly left: number;
}

const CARD_WIDTH = 304;
const CARD_ESTIMATED_HEIGHT = 232;
const VIEWPORT_PADDING = 12;

export const HomeworkHoverCard: React.FC<HomeworkHoverCardProps> = ({
    homework,
    metrics,
    hydrating = false,
    onOpenDetail,
    className,
}) => {
    const tooltipId = useId();
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [open, setOpen] = useState(false);
    const [position, setPosition] = useState<FloatingPosition | null>(null);

    const clearTimers = useCallback(() => {
        if (openTimerRef.current) {
            clearTimeout(openTimerRef.current);
            openTimerRef.current = null;
        }
        if (closeTimerRef.current) {
            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
    }, []);

    const computePosition = useCallback(() => {
        const trigger = triggerRef.current;
        if (!trigger) return;
        const rect = trigger.getBoundingClientRect();
        const vw = document.documentElement.clientWidth || 1024;
        const vh = document.documentElement.clientHeight || 768;

        const maxLeft = Math.max(VIEWPORT_PADDING, vw - CARD_WIDTH - VIEWPORT_PADDING);
        const left = Math.min(Math.max(VIEWPORT_PADDING, rect.left), maxLeft);
        const fitsBelow = rect.bottom + 8 + CARD_ESTIMATED_HEIGHT <= vh - VIEWPORT_PADDING;
        const top = fitsBelow
            ? rect.bottom + 8
            : Math.max(VIEWPORT_PADDING, rect.top - CARD_ESTIMATED_HEIGHT - 8);

        setPosition({ top, left });
    }, []);

    const scheduleOpen = useCallback(() => {
        clearTimers();
        openTimerRef.current = setTimeout(() => {
            computePosition();
            setOpen(true);
        }, 160);
    }, [clearTimers, computePosition]);

    const scheduleClose = useCallback(() => {
        clearTimers();
        closeTimerRef.current = setTimeout(() => {
            setOpen(false);
        }, 110);
    }, [clearTimers]);

    useEffect(() => {
        if (!open) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setOpen(false);
            }
        };
        const handleScroll = () => setOpen(false);
        document.addEventListener('keydown', handleKeyDown);
        window.addEventListener('scroll', handleScroll, true);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('scroll', handleScroll, true);
        };
    }, [open]);

    useEffect(() => () => clearTimers(), [clearTimers]);

    const title = homework.title || homework.materialTitle;
    const isBook = isBookHomeworkCompatibilityProjection(homework);
    const recipient = getRecipientPresentation(homework);
    const resolvedMetrics = metrics ?? getFallbackAssignmentMetrics(homework);

    const configSummary = isBook
        ? 'Trusted Book Activity projection'
        : [
            formatMaterialLabel(homework),
            homework.config.timerMinutes ? `${homework.config.timerMinutes} min` : 'No timer',
            homework.config.maxAttempts ? `${homework.config.maxAttempts} attempt${homework.config.maxAttempts === 1 ? '' : 's'}` : 'Unlimited attempts',
            homework.config.lateSubmissionAllowed ? 'Late allowed' : 'No late',
        ].join(' · ');

    const breakdownText = isBook
        ? 'Completion tracked per required Activity inside Homework Detail.'
        : [
            `${resolvedMetrics.uniqueSubmitted}/${resolvedMetrics.totalAssigned} submitted`,
            resolvedMetrics.inProgress > 0 ? `${resolvedMetrics.inProgress} in progress` : null,
            resolvedMetrics.pendingReview > 0 ? `${resolvedMetrics.pendingReview} pending review` : null,
            resolvedMetrics.notStarted > 0 ? `${resolvedMetrics.notStarted} not started` : null,
            resolvedMetrics.exempted > 0 ? `${resolvedMetrics.exempted} exempted` : null,
        ].filter(Boolean).join(' · ');

    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                className={['hw-title-trigger', className].filter(Boolean).join(' ')}
                aria-describedby={open ? tooltipId : undefined}
                onClick={(event) => {
                    event.stopPropagation();
                    setOpen(false);
                    onOpenDetail(homework);
                }}
                onMouseEnter={scheduleOpen}
                onMouseLeave={scheduleClose}
                onFocus={scheduleOpen}
                onBlur={scheduleClose}
            >
                {title}
            </button>

            {open && position && typeof document !== 'undefined'
                ? createPortal(
                    <div
                        id={tooltipId}
                        role="tooltip"
                        className="hw-hovercard"
                        style={{ top: `${position.top}px`, left: `${position.left}px`, width: `${CARD_WIDTH}px` }}
                        onMouseEnter={clearTimers}
                        onMouseLeave={scheduleClose}
                    >
                        <div className="hw-hovercard__head">
                            <div className="hw-hovercard__title">{title}</div>
                            <div className="hw-hovercard__meta">
                                <span>Assigned to <strong>{recipient.label}</strong></span>
                                <span>Due {formatVietnamShortDateTime(homework.scheduling.dueDate)}</span>
                            </div>
                        </div>
                        <div className="hw-hovercard__body">
                            <div className="hw-hovercard__config">{configSummary}</div>

                            {homework.description ? (
                                <p className="hw-hovercard__desc">{homework.description}</p>
                            ) : null}

                            {!isBook ? (
                                <div className="hw-hovercard__scores">
                                    <div className="hw-hovercard__score-cell">
                                        <span>Avg</span>
                                        {hydrating && !resolvedMetrics.hydrated ? (
                                            <span className="hw-shimmer" aria-label="Loading average score" />
                                        ) : (
                                            <strong>{resolvedMetrics.averageScore !== null ? `${resolvedMetrics.averageScore}%` : '—'}</strong>
                                        )}
                                    </div>
                                    <div className="hw-hovercard__score-cell">
                                        <span>High</span>
                                        {hydrating && !resolvedMetrics.hydrated ? (
                                            <span className="hw-shimmer" aria-label="Loading highest score" />
                                        ) : (
                                            <strong>{resolvedMetrics.highestScore !== null ? `${resolvedMetrics.highestScore}%` : '—'}</strong>
                                        )}
                                    </div>
                                    <div className="hw-hovercard__score-cell">
                                        <span>Low</span>
                                        {hydrating && !resolvedMetrics.hydrated ? (
                                            <span className="hw-shimmer" aria-label="Loading lowest score" />
                                        ) : (
                                            <strong>{resolvedMetrics.lowestScore !== null ? `${resolvedMetrics.lowestScore}%` : '—'}</strong>
                                        )}
                                    </div>
                                </div>
                            ) : null}

                            <div className="hw-hovercard__breakdown">{breakdownText}</div>
                            <div className="hw-hovercard__footer">
                                {formatFeedbackPolicyLabel(homework.config?.feedbackTiming)}
                            </div>
                        </div>
                    </div>,
                    document.body,
                )
                : null}
        </>
    );
};
