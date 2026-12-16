/**
 * TeacherStatsPanel — Compact Warm-Matte statistics overview for Teacher Home.
 * Interaction and metric-tile mechanics adapted from TavrixUI `@tavrixui/stat-card`,
 * `@tavrixui/usage-meter`, and `@tavrixui/segmented-control` (MIT License, cavaldos/TavrixUI),
 * wired to live writing, homework, class-roster, and foreground desk-time signals.
 */
import { useEffect, useRef, useState } from 'react';
import type { TeacherHomeStats, TeacherStatsPeriod } from './teacherHomeModel';

export interface TeacherStatsPanelProps {
    readonly stats: TeacherHomeStats;
    readonly period: TeacherStatsPeriod;
    readonly onPeriodChange: (period: TeacherStatsPeriod) => void;
    readonly writingStatus: 'loading' | 'ready' | 'error';
    readonly homeworkStatus: 'loading' | 'ready' | 'error';
    readonly classesStatus: 'loading' | 'ready' | 'error';
    readonly onOpenGrading: () => void;
    readonly onOpenHomework: () => void;
    readonly onOpenClasses: () => void;
}

const easeOutQuart = (t: number) => 1 - (1 - t) ** 4;

function prefersReducedMotion(): boolean {
    return (
        typeof window !== 'undefined' &&
        Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    );
}

/** Adapted from TavrixUI stat-card `useCount`: smooth ease-out count-up, instant under reduced motion. */
function useCountUp(target: number, enabled: boolean, durationMs = 540): number {
    const [display, setDisplay] = useState<number>(() => (enabled ? target : 0));
    const latestRef = useRef(display);
    latestRef.current = display;

    useEffect(() => {
        if (!enabled || prefersReducedMotion()) {
            setDisplay(target);
            return;
        }
        const from = latestRef.current;
        if (from === target) return;

        const start = performance.now();
        let rafId = 0;

        const tick = (now: number) => {
            const t = Math.min(1, (now - start) / durationMs);
            const next = Math.round(from + (target - from) * easeOutQuart(t));
            setDisplay(next);
            if (t < 1) {
                rafId = requestAnimationFrame(tick);
            }
        };

        rafId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(rafId);
    }, [target, enabled, durationMs]);

    return enabled ? display : 0;
}

function WritingStatIcon() {
    return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9.75 2.75H4a1.25 1.25 0 0 0-1.25 1.25v8A1.25 1.25 0 0 0 4 13.25h8A1.25 1.25 0 0 0 13.25 12V6.25" />
            <path d="m6.2 9.8 5.95-5.95a1.1 1.1 0 1 1 1.55 1.55L7.75 11.35l-2.1.55.55-2.1Z" />
        </svg>
    );
}

function HomeworkPeriodIcon({ period }: { readonly period: TeacherStatsPeriod }) {
    if (period === 'week') {
        return (
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2.25" y="3.25" width="11.5" height="10.5" rx="2" />
                <path d="M5.25 2v2.25M10.75 2v2.25M2.25 6.5h11.5" />
                <path d="M5.25 9.75h5.5" />
            </svg>
        );
    }
    return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="2.25" y="3.25" width="11.5" height="10.5" rx="2" />
            <path d="M5.25 2v2.25M10.75 2v2.25M2.25 6.5h11.5" />
            <path d="M5.25 9.25h1.5M9.25 9.25h1.5M5.25 11.5h1.5M9.25 11.5h1.5" />
        </svg>
    );
}

function StudentsStatIcon() {
    return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="6.25" cy="5.5" r="2.25" />
            <path d="M2.25 13c.45-2.1 2-3.25 4-3.25s3.55 1.15 4 3.25" />
            <circle cx="11.25" cy="6.25" r="1.65" />
            <path d="M11.4 9.9c1.35.2 2.35 1.1 2.75 2.85" />
        </svg>
    );
}

function ClockStatIcon() {
    return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="8" cy="8" r="5.75" />
            <path d="M8 4.75V8l2.25 1.5" />
        </svg>
    );
}

export function TeacherStatsPanel({
    stats,
    period,
    onPeriodChange,
    writingStatus,
    homeworkStatus,
    classesStatus,
    onOpenGrading,
    onOpenHomework,
    onOpenClasses,
}: TeacherStatsPanelProps) {
    const writingReady = writingStatus === 'ready';
    const homeworkReady = homeworkStatus === 'ready';
    const classesReady = classesStatus === 'ready';

    const shownGraded = useCountUp(stats.writing.gradedCount, writingReady);
    const shownHomework = useCountUp(stats.homework.assignedInPeriod, homeworkReady);
    const shownActiveStudents = useCountUp(stats.students.activeInPeriod, classesReady);

    const writingMeta = (() => {
        if (writingStatus === 'error') return 'Unavailable';
        if (!writingReady) return 'Loading…';
        if (stats.writing.totalCount === 0) return 'No submissions yet';
        if (stats.writing.pendingCount > 0) {
            return `${stats.writing.percent}% graded · ${stats.writing.pendingCount} waiting`;
        }
        return `${stats.writing.percent}% graded · All caught up`;
    })();

    const homeworkMeta = (() => {
        if (homeworkStatus === 'error') return 'Unavailable';
        if (!homeworkReady) return 'Loading…';
        return `${stats.homework.activeTotal} active total`;
    })();

    const studentsMeta = (() => {
        if (classesStatus === 'error') return 'Unavailable';
        if (!classesReady) return 'Loading…';
        if (stats.students.totalUnique === 0) return 'No enrolled students';
        if (stats.students.onlineNow > 0) {
            return `${stats.students.onlineNow} online · ${stats.periodLabel}`;
        }
        return `${stats.students.percent}% active ${stats.periodLabel}`;
    })();

    return (
        <section
            className="tactile-stats-box"
            aria-label="Teaching statistics"
            data-testid="teacher-stats-panel"
        >
            <div className="tactile-stats-head">
                <h2>Statistics</h2>
                <div
                    className="tactile-seg-tray"
                    role="group"
                    aria-label="Statistics period"
                    data-testid="teacher-stats-period"
                >
                    {(['week', 'month'] as const).map((option) => (
                        <button
                            key={option}
                            type="button"
                            className={`tactile-seg-btn${period === option ? ' is-active' : ''}`}
                            aria-pressed={period === option}
                            onClick={() => onPeriodChange(option)}
                        >
                            {option === 'week' ? 'Week' : 'Month'}
                        </button>
                    ))}
                </div>
            </div>

            <div className="tactile-stats-grid">
                {/* 1. Graded Writing / All Writing */}
                <button
                    type="button"
                    className="tactile-stat-cell tactile-stat-cell--link"
                    onClick={onOpenGrading}
                    data-testid="stat-writing"
                    aria-label={`Writing graded: ${writingReady ? `${stats.writing.gradedCount} of ${stats.writing.totalCount}` : writingStatus}. Open grading.`}
                >
                    <span className="tactile-stat-label">
                        <span className="tactile-stat-icon tactile-stat-icon--sage">
                            <WritingStatIcon />
                        </span>
                        <span>Writing graded</span>
                    </span>
                    <span className="tactile-stat-value">
                        {writingStatus === 'loading' ? (
                            <span className="tactile-stat-skel" aria-hidden="true" />
                        ) : writingStatus === 'error' ? (
                            '—'
                        ) : (
                            <>
                                <strong>{shownGraded}</strong>
                                <span className="tactile-stat-denom">/{stats.writing.totalCount}</span>
                            </>
                        )}
                    </span>
                    <span className="tactile-stat-meter" aria-hidden="true">
                        <span
                            className="tactile-stat-meter-fill tactile-stat-meter-fill--sage"
                            style={{ width: `${writingReady ? stats.writing.percent : 0}%` }}
                        />
                    </span>
                    <span className="tactile-stat-meta">{writingMeta}</span>
                </button>

                {/* 2. Homework Assigned (Week / Month) */}
                <button
                    type="button"
                    className="tactile-stat-cell tactile-stat-cell--link"
                    onClick={onOpenHomework}
                    data-testid="stat-homework"
                    aria-label={`Homework assigned ${stats.periodLabel}: ${homeworkReady ? stats.homework.assignedInPeriod : homeworkStatus}. Open homework.`}
                >
                    <span className="tactile-stat-label">
                        <span className="tactile-stat-icon tactile-stat-icon--amber">
                            <HomeworkPeriodIcon period={period} />
                        </span>
                        <span>Homework</span>
                    </span>
                    <span className="tactile-stat-value">
                        {homeworkStatus === 'loading' ? (
                            <span className="tactile-stat-skel" aria-hidden="true" />
                        ) : homeworkStatus === 'error' ? (
                            '—'
                        ) : (
                            <>
                                <strong>{shownHomework}</strong>
                                <span className="tactile-stat-unit">{stats.periodLabel}</span>
                            </>
                        )}
                    </span>
                    <span className="tactile-stat-meta">{homeworkMeta}</span>
                </button>

                {/* 3. Active Students / Total Students */}
                <button
                    type="button"
                    className="tactile-stat-cell tactile-stat-cell--link"
                    onClick={onOpenClasses}
                    data-testid="stat-students"
                    aria-label={`Active students ${stats.periodLabel}: ${classesReady ? `${stats.students.activeInPeriod} of ${stats.students.totalUnique}` : classesStatus}. Open classes.`}
                >
                    <span className="tactile-stat-label">
                        <span className="tactile-stat-icon tactile-stat-icon--slate">
                            <StudentsStatIcon />
                        </span>
                        <span>Active students</span>
                    </span>
                    <span className="tactile-stat-value">
                        {classesStatus === 'loading' ? (
                            <span className="tactile-stat-skel" aria-hidden="true" />
                        ) : classesStatus === 'error' ? (
                            '—'
                        ) : (
                            <>
                                <strong>{shownActiveStudents}</strong>
                                <span className="tactile-stat-denom">/{stats.students.totalUnique}</span>
                            </>
                        )}
                    </span>
                    <span className="tactile-stat-meter" aria-hidden="true">
                        <span
                            className="tactile-stat-meter-fill tactile-stat-meter-fill--slate"
                            style={{ width: `${classesReady ? stats.students.percent : 0}%` }}
                        />
                    </span>
                    <span className="tactile-stat-meta">{studentsMeta}</span>
                </button>

                {/* 4. Teacher Foreground Online Time */}
                <div className="tactile-stat-cell" data-testid="stat-online-time">
                    <span className="tactile-stat-label">
                        <span className="tactile-stat-icon tactile-stat-icon--sage">
                            <ClockStatIcon />
                        </span>
                        <span>Your online time</span>
                    </span>
                    <span className="tactile-stat-value">
                        <strong>{stats.onlineTime.formattedToday}</strong>
                        <span className="tactile-stat-live" aria-label="Active now">
                            <span className="tactile-stat-live-dot" aria-hidden="true" />
                            <span>today</span>
                        </span>
                    </span>
                    <span className="tactile-stat-meta">
                        {stats.onlineTime.formattedPeriod} {stats.periodLabel} · this device
                    </span>
                </div>
            </div>
        </section>
    );
}
