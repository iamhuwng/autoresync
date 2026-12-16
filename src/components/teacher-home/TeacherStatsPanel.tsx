/**
 * TeacherStatsPanel — Compact recessed Warm-Matte desk telemetry dock + companion AI Core module.
 * Left dock adapted from TavrixUI `@tavrixui/agent-time-split` (recessed stone bezel, 36-tick
 * interactive precision strip, 4 click-through telemetry dials: Writing, Speaking, Homework +
 * submission %, and Students).
 *
 * Right companion module adapts TavrixUI `@tavrixui/agent-mode` + `@tavrixui/progress-pill`
 * (twin recessed stone bezel, raised ivory plate, circular lens with 3x3 living pixel matrix
 * and soft ambient under-glow). It remains a PLACEHOLDER until BYO AI M1 (#489 / `feat/byo-ai-m1`)
 * merges: platform AI is currently always on by default, so this tile only reflects the global
 * gateway ping from `ai-status.service.ts` and will be swapped to owner-aware BYO `accessState`
 * (`active_byo` / `active_platform` / `locked` / `byo_error` / `maintenance`) + Settings deep-link.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TeacherHomeStats, TeacherStatsPeriod } from './teacherHomeModel';
import type { PlaceholderAiConnectionState } from './useTeacherHomeData';

export interface TeacherStatsPanelProps {
    readonly stats: TeacherHomeStats;
    readonly period: TeacherStatsPeriod;
    readonly onPeriodChange: (period: TeacherStatsPeriod) => void;
    readonly writingStatus: 'loading' | 'ready' | 'error';
    readonly speakingStatus: 'loading' | 'ready' | 'error';
    readonly homeworkStatus: 'loading' | 'ready' | 'error';
    readonly classesStatus: 'loading' | 'ready' | 'error';
    /** PLACEHOLDER until BYO AI M1 (#489) introduces owner-aware `useAIStatus()`. */
    readonly aiConnection: PlaceholderAiConnectionState;
    readonly onOpenGrading: () => void;
    readonly onOpenSpeaking: () => void;
    readonly onOpenHomework: () => void;
    readonly onOpenClasses: () => void;
}

type FocusKey = 'writing' | 'speaking' | 'homework' | 'students' | 'online';
type TickTone = 'sage' | 'plum' | 'amber' | 'slate' | 'terra' | 'off';

const TICK_COUNT = 36;
const easeOutQuart = (t: number) => 1 - (1 - t) ** 4;

function prefersReducedMotion(): boolean {
    return (
        typeof window !== 'undefined' &&
        Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    );
}

function useCountUp(target: number, enabled: boolean, durationMs = 480): number {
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
            if (t < 1) rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(rafId);
    }, [target, enabled, durationMs]);

    return enabled ? display : 0;
}

function distributeTicks(weights: readonly number[], totalTicks: number): number[] {
    const sum = weights.reduce((acc, value) => acc + Math.max(0, value), 0);
    if (sum <= 0) return weights.map(() => 0);

    const exact = weights.map((value) => (Math.max(0, value) / sum) * totalTicks);
    const counts = exact.map((value, idx) => (weights[idx] > 0 ? Math.max(1, Math.floor(value)) : 0));
    let remainder = totalTicks - counts.reduce((acc, value) => acc + value, 0);

    const byFraction = exact
        .map((value, idx) => ({ frac: value - Math.floor(value), idx }))
        .sort((a, b) => b.frac - a.frac);

    for (let i = 0; remainder > 0 && i < byFraction.length * 2; i += 1) {
        const idx = byFraction[i % byFraction.length].idx;
        if (weights[idx] > 0) {
            counts[idx] += 1;
            remainder -= 1;
        }
    }
    while (remainder < 0) {
        const maxIdx = counts.indexOf(Math.max(...counts));
        if (maxIdx < 0 || counts[maxIdx] <= 1) break;
        counts[maxIdx] -= 1;
        remainder += 1;
    }

    return counts;
}

function WritingStatIcon() {
    return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9.75 2.75H4a1.25 1.25 0 0 0-1.25 1.25v8A1.25 1.25 0 0 0 4 13.25h8A1.25 1.25 0 0 0 13.25 12V6.25" />
            <path d="m6.2 9.8 5.95-5.95a1.1 1.1 0 1 1 1.55 1.55L7.75 11.35l-2.1.55.55-2.1Z" />
        </svg>
    );
}

function SpeakingStatIcon() {
    return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="5.75" y="2.25" width="4.5" height="7" rx="2.25" />
            <path d="M3.5 7.75a4.5 4.5 0 0 0 9 0M8 12.25v2" />
        </svg>
    );
}

function HomeworkPeriodIcon({ period }: { readonly period: TeacherStatsPeriod }) {
    if (period === 'week') {
        return (
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2.25" y="3.25" width="11.5" height="10.5" rx="2" />
                <path d="M5.25 2v2.25M10.75 2v2.25M2.25 6.5h11.5M5.25 9.75h5.5" />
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

// TavrixUI `@tavrixui/agent-mode` / `@tavrixui/progress-pill` 3x3 living pixel matrix cadence.
// PLACEHOLDER patterns for current always-on platform AI; BYO AI M1 (#489) will add locked/byo_error states.
const AI_MATRIX_DELAYS_MS = [0, 120, 240, 120, 240, 360, 240, 360, 480] as const;

const AI_MATRIX_PATTERNS: Record<PlaceholderAiConnectionState['status'], readonly number[]> = {
    connected: [0, 1, 0, 1, 1, 1, 0, 1, 0],   // living symmetric diamond constellation
    checking: [1, 1, 1, 1, 1, 1, 1, 1, 1],    // diagonal ripple wave across all 9 cells
    unverified: [0, 1, 0, 1, 0, 1, 0, 1, 0],  // hollow beacon ring awaiting verification
    offline: [1, 0, 1, 0, 1, 0, 1, 0, 1],     // static terracotta cross
};

function AiCoreMatrix({ status }: { readonly status: PlaceholderAiConnectionState['status'] }) {
    const pattern = AI_MATRIX_PATTERNS[status];
    const isBusy = status === 'connected' || status === 'checking';

    return (
        <span className="tactile-ai-core" aria-hidden="true">
            <svg className="tactile-ai-orbit" viewBox="0 0 52 52" fill="none">
                <circle
                    className="tactile-ai-orbit-track"
                    cx="26"
                    cy="26"
                    r="24"
                    stroke="currentColor"
                    strokeWidth="1"
                />
                <circle
                    className="tactile-ai-orbit-arc"
                    cx="26"
                    cy="26"
                    r="24"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                    strokeDasharray={status === 'offline' ? '4 6' : '24 128'}
                />
            </svg>
            <span className="tactile-ai-lens">
                <span className="tactile-ai-matrix" data-busy={isBusy || undefined}>
                    {pattern.map((on, idx) => (
                        <i
                            key={idx}
                            data-on={on ? '' : undefined}
                            style={{ animationDelay: `${AI_MATRIX_DELAYS_MS[idx]}ms` }}
                        />
                    ))}
                </span>
            </span>
        </span>
    );
}

export function TeacherStatsPanel({
    stats,
    period,
    onPeriodChange,
    writingStatus,
    speakingStatus,
    homeworkStatus,
    classesStatus,
    aiConnection,
    onOpenGrading,
    onOpenSpeaking,
    onOpenHomework,
    onOpenClasses,
}: TeacherStatsPanelProps) {
    const [focusedKey, setFocusedKey] = useState<FocusKey | null>(null);

    const writingReady = writingStatus === 'ready';
    const speakingReady = speakingStatus === 'ready';
    const homeworkReady = homeworkStatus === 'ready';
    const classesReady = classesStatus === 'ready';

    const shownGraded = useCountUp(stats.writing.gradedCount, writingReady);
    const shownSpeaking = useCountUp(stats.speaking.gradedCount, speakingReady);
    const shownHomework = useCountUp(stats.homework.assignedInPeriod, homeworkReady);
    const shownActiveStudents = useCountUp(stats.students.activeInPeriod, classesReady);

    const { ticks, liveTickIndex, readoutLead, readoutDetail } = useMemo(() => {
        if (focusedKey === 'writing') {
            const lit = writingReady && stats.writing.totalCount > 0
                ? Math.round((stats.writing.gradedCount / stats.writing.totalCount) * TICK_COUNT)
                : 0;
            const waitingLit = writingReady && stats.writing.totalCount > 0
                ? Math.min(TICK_COUNT - lit, Math.round((stats.writing.pendingCount / stats.writing.totalCount) * TICK_COUNT))
                : 0;
            const list: TickTone[] = Array.from({ length: TICK_COUNT }, (_, idx) => {
                if (idx < lit) return 'sage';
                if (idx < lit + waitingLit) return 'terra';
                return 'off';
            });
            return {
                ticks: list,
                liveTickIndex: lit > 0 ? lit - 1 : -1,
                readoutLead: writingStatus === 'error'
                    ? 'Writing unavailable'
                    : `${stats.writing.percent}% writing graded`,
                readoutDetail: writingReady
                    ? stats.writing.pendingCount > 0
                        ? `${stats.writing.pendingCount} waiting`
                        : stats.writing.totalCount > 0
                            ? 'All graded'
                            : 'No essays yet'
                    : writingStatus === 'loading'
                        ? 'Loading…'
                        : 'Unavailable',
            };
        }

        if (focusedKey === 'speaking') {
            const lit = speakingReady && stats.speaking.totalCount > 0
                ? Math.round((stats.speaking.gradedCount / stats.speaking.totalCount) * TICK_COUNT)
                : 0;
            const pendingLit = speakingReady && stats.speaking.totalCount > 0
                ? Math.min(TICK_COUNT - lit, Math.round((stats.speaking.pendingCount / stats.speaking.totalCount) * TICK_COUNT))
                : 0;
            const list: TickTone[] = Array.from({ length: TICK_COUNT }, (_, idx) => {
                if (idx < lit) return 'plum';
                if (idx < lit + pendingLit) return 'terra';
                return 'off';
            });
            return {
                ticks: list,
                liveTickIndex: lit > 0 ? lit - 1 : -1,
                readoutLead: speakingStatus === 'error'
                    ? 'Speaking unavailable'
                    : stats.speaking.totalCount > 0
                        ? `${stats.speaking.percent}% speaking graded`
                        : 'No speaking yet',
                readoutDetail: speakingReady
                    ? stats.speaking.pendingCount > 0
                        ? `${stats.speaking.pendingCount} waiting`
                        : `${stats.speaking.totalCount} total`
                    : speakingStatus === 'loading'
                        ? 'Loading…'
                        : 'Unavailable',
            };
        }

        if (focusedKey === 'homework') {
            const lit = homeworkReady && stats.homework.assignedSlotsCount > 0
                ? Math.round((stats.homework.submittedCount / stats.homework.assignedSlotsCount) * TICK_COUNT)
                : 0;
            const list: TickTone[] = Array.from({ length: TICK_COUNT }, (_, idx) =>
                idx < lit ? 'amber' : 'off',
            );
            return {
                ticks: list,
                liveTickIndex: lit > 0 ? lit - 1 : -1,
                readoutLead: homeworkStatus === 'error'
                    ? 'Homework unavailable'
                    : `${stats.homework.submissionPercent}% homework submitted`,
                readoutDetail: homeworkReady
                    ? `${stats.homework.assignedInPeriod} ${stats.periodLabel} · ${stats.homework.activeTotal} active`
                    : homeworkStatus === 'loading'
                        ? 'Loading…'
                        : 'Unavailable',
            };
        }

        if (focusedKey === 'students') {
            const lit = classesReady && stats.students.totalUnique > 0
                ? Math.round((stats.students.activeInPeriod / stats.students.totalUnique) * TICK_COUNT)
                : 0;
            const list: TickTone[] = Array.from({ length: TICK_COUNT }, (_, idx) =>
                idx < lit ? 'slate' : 'off',
            );
            return {
                ticks: list,
                liveTickIndex: lit > 0 ? lit - 1 : -1,
                readoutLead: classesStatus === 'error'
                    ? 'Roster unavailable'
                    : `${stats.students.percent}% students active`,
                readoutDetail: classesReady
                    ? stats.students.onlineNow > 0
                        ? `${stats.students.onlineNow} online · ${stats.periodLabel}`
                        : `${stats.students.activeInPeriod}/${stats.students.totalUnique} ${stats.periodLabel}`
                    : classesStatus === 'loading'
                        ? 'Loading…'
                        : 'Unavailable',
            };
        }

        if (focusedKey === 'online') {
            const denom = Math.max(stats.onlineTime.periodSeconds, 3600);
            const lit = stats.onlineTime.todaySeconds > 0
                ? Math.max(2, Math.min(TICK_COUNT, Math.round((stats.onlineTime.todaySeconds / denom) * TICK_COUNT)))
                : 0;
            const list: TickTone[] = Array.from({ length: TICK_COUNT }, (_, idx) =>
                idx < lit ? 'sage' : 'off',
            );
            return {
                ticks: list,
                liveTickIndex: lit > 0 ? lit - 1 : -1,
                readoutLead: `${stats.onlineTime.formattedToday} on desk today`,
                readoutDetail: `${stats.onlineTime.formattedPeriod} ${stats.periodLabel}`,
            };
        }

        // Default blended instrument strip across live workspace signals
        const weights = [
            writingReady ? stats.writing.gradedCount : 0,
            writingReady ? stats.writing.pendingCount : 0,
            speakingReady ? stats.speaking.gradedCount : 0,
            homeworkReady ? stats.homework.submittedCount : 0,
            classesReady ? stats.students.activeInPeriod : 0,
        ];
        const tones: TickTone[] = ['sage', 'terra', 'plum', 'amber', 'slate'];
        const totalSignal = weights.reduce((acc, v) => acc + v, 0);

        if (totalSignal <= 0) {
            return {
                ticks: Array.from({ length: TICK_COUNT }, () => 'off' as TickTone),
                liveTickIndex: -1,
                readoutLead: 'Desk pulse ready',
                readoutDetail: `${stats.homework.activeTotal} active hw`,
            };
        }

        const distributed = distributeTicks(weights, TICK_COUNT);
        const list: TickTone[] = [];
        distributed.forEach((count, groupIndex) => {
            for (let i = 0; i < count; i += 1) {
                list.push(tones[groupIndex]);
            }
        });

        const leadParts: string[] = [];
        if (writingReady && stats.writing.totalCount > 0) {
            leadParts.push(`${stats.writing.percent}% graded`);
        }
        if (homeworkReady && stats.homework.assignedSlotsCount > 0) {
            leadParts.push(`${stats.homework.submissionPercent}% submitted`);
        }

        return {
            ticks: list,
            liveTickIndex: list.length - 1,
            readoutLead: leadParts.join(' · ') || 'Desk pulse',
            readoutDetail: `${stats.homework.activeTotal} active hw`,
        };
    }, [
        focusedKey,
        stats,
        writingReady,
        writingStatus,
        speakingReady,
        speakingStatus,
        homeworkReady,
        homeworkStatus,
        classesReady,
        classesStatus,
    ]);

    const shortPeriodTag = period === 'week' ? 'wk' : 'mo';

    // PLACEHOLDER copy for current always-on platform AI before BYO AI M1 (#489) lands.
    const aiCode =
        aiConnection.status === 'connected'
            ? 'ON'
            : aiConnection.status === 'offline'
                ? 'OFF'
                : aiConnection.status === 'unverified'
                    ? 'CHK'
                    : '…';

    const aiTitle =
        aiConnection.status === 'connected'
            ? 'Connected'
            : aiConnection.status === 'offline'
                ? 'Offline'
                : aiConnection.status === 'unverified'
                    ? 'Unverified'
                    : 'Checking';

    const aiSub =
        aiConnection.status === 'connected'
            ? 'Platform default'
            : aiConnection.status === 'offline'
                ? aiConnection.cooldownSeconds
                    ? `Retry ${aiConnection.cooldownSeconds}s`
                    : 'Tap to retry'
                : aiConnection.status === 'unverified'
                    ? 'Tap to check'
                    : 'Pinging…';

    return (
        <div className="tactile-telemetry-row" data-testid="teacher-stats-row">
            <section
                className="tactile-dock"
                aria-label="Teaching statistics"
                data-testid="teacher-stats-panel"
                onMouseLeave={() => setFocusedKey(null)}
            >
                <div className="tactile-dock-bezel">
                    <div
                        className="tactile-dock-clock"
                        data-testid="stat-online-time"
                        data-active={focusedKey === 'online' || undefined}
                        onMouseEnter={() => setFocusedKey('online')}
                        title={`Desk time on this device: ${stats.onlineTime.formattedToday} today, ${stats.onlineTime.formattedPeriod} ${stats.periodLabel}`}
                    >
                        <span className="tactile-dock-clock-dot" aria-hidden="true" />
                        <span className="tactile-dock-clock-icon">
                            <ClockStatIcon />
                        </span>
                        <strong className="tactile-dock-clock-val">{stats.onlineTime.formattedToday}</strong>
                        <span className="tactile-dock-clock-sub">
                            today · {stats.onlineTime.formattedPeriod} {shortPeriodTag}
                        </span>
                    </div>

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

                <div className="tactile-dock-plate" data-picking={focusedKey !== null || undefined}>
                    <div className="tactile-dock-readout">
                        <span className="tactile-dock-lead" data-testid="stats-readout-lead">
                            {readoutLead}
                        </span>
                        <span className="tactile-dock-detail">{readoutDetail}</span>
                    </div>

                    <div className="tactile-dock-strip" aria-hidden="true" data-testid="stats-tick-strip">
                        {ticks.map((tone, idx) => (
                            <span
                                key={idx}
                                className={`tactile-dock-tick tactile-dock-tick--${tone}`}
                                data-live={idx === liveTickIndex || undefined}
                            />
                        ))}
                    </div>

                    <div className="tactile-dock-dials">
                        <button
                            type="button"
                            className="tactile-dock-dial"
                            data-testid="stat-writing"
                            data-on={focusedKey === 'writing' || undefined}
                            onMouseEnter={() => setFocusedKey('writing')}
                            onFocus={() => setFocusedKey('writing')}
                            onBlur={() => setFocusedKey(null)}
                            onClick={onOpenGrading}
                            aria-label={`Writing graded: ${writingReady ? `${stats.writing.gradedCount} of ${stats.writing.totalCount} (${stats.writing.percent}%)` : writingStatus}. Open grading.`}
                        >
                            <span className="tactile-dock-dial-head">
                                <span className="tactile-stat-icon tactile-stat-icon--sage">
                                    <WritingStatIcon />
                                </span>
                                <span>Writing</span>
                            </span>
                            <span className="tactile-dock-dial-val">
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
                        </button>

                        <button
                            type="button"
                            className="tactile-dock-dial"
                            data-testid="stat-speaking"
                            data-on={focusedKey === 'speaking' || undefined}
                            onMouseEnter={() => setFocusedKey('speaking')}
                            onFocus={() => setFocusedKey('speaking')}
                            onBlur={() => setFocusedKey(null)}
                            onClick={onOpenSpeaking}
                            aria-label={`Speaking graded: ${speakingReady ? `${stats.speaking.gradedCount} of ${stats.speaking.totalCount}` : speakingStatus}. Open results.`}
                        >
                            <span className="tactile-dock-dial-head">
                                <span className="tactile-stat-icon tactile-stat-icon--plum">
                                    <SpeakingStatIcon />
                                </span>
                                <span>Speaking</span>
                            </span>
                            <span className="tactile-dock-dial-val">
                                {speakingStatus === 'loading' ? (
                                    <span className="tactile-stat-skel" aria-hidden="true" />
                                ) : speakingStatus === 'error' ? (
                                    '—'
                                ) : (
                                    <>
                                        <strong>{shownSpeaking}</strong>
                                        <span className="tactile-stat-denom">/{stats.speaking.totalCount}</span>
                                    </>
                                )}
                            </span>
                        </button>

                        <button
                            type="button"
                            className="tactile-dock-dial"
                            data-testid="stat-homework"
                            data-on={focusedKey === 'homework' || undefined}
                            onMouseEnter={() => setFocusedKey('homework')}
                            onFocus={() => setFocusedKey('homework')}
                            onBlur={() => setFocusedKey(null)}
                            onClick={onOpenHomework}
                            aria-label={`Homework ${stats.periodLabel}: ${homeworkReady ? `${stats.homework.assignedInPeriod} assigned, ${stats.homework.submissionPercent}% submitted` : homeworkStatus}. Open homework.`}
                        >
                            <span className="tactile-dock-dial-head">
                                <span className="tactile-stat-icon tactile-stat-icon--amber">
                                    <HomeworkPeriodIcon period={period} />
                                </span>
                                <span>Homework</span>
                            </span>
                            <span className="tactile-dock-dial-val">
                                {homeworkStatus === 'loading' ? (
                                    <span className="tactile-stat-skel" aria-hidden="true" />
                                ) : homeworkStatus === 'error' ? (
                                    '—'
                                ) : (
                                    <>
                                        <strong>{shownHomework}</strong>
                                        <span className="tactile-stat-unit">
                                            · {stats.homework.submissionPercent}%
                                        </span>
                                    </>
                                )}
                            </span>
                        </button>

                        <button
                            type="button"
                            className="tactile-dock-dial"
                            data-testid="stat-students"
                            data-on={focusedKey === 'students' || undefined}
                            onMouseEnter={() => setFocusedKey('students')}
                            onFocus={() => setFocusedKey('students')}
                            onBlur={() => setFocusedKey(null)}
                            onClick={onOpenClasses}
                            aria-label={`Active students ${stats.periodLabel}: ${classesReady ? `${stats.students.activeInPeriod} of ${stats.students.totalUnique}` : classesStatus}. Open classes.`}
                        >
                            <span className="tactile-dock-dial-head">
                                <span className="tactile-stat-icon tactile-stat-icon--slate">
                                    <StudentsStatIcon />
                                </span>
                                <span>Students</span>
                            </span>
                            <span className="tactile-dock-dial-val">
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
                        </button>
                    </div>
                </div>
            </section>

            {/* PLACEHOLDER (#489 / BYO AI M1): Platform AI is always on by default today.
                Twin recessed hardware bezel + TavrixUI 3x3 pixel matrix lens (`@tavrixui/agent-mode` + `@tavrixui/progress-pill`).
                Replace with owner-aware `useAIStatus()` (`accessState`, `provider`, Settings -> External AI link) once BYO AI merges. */}
            <button
                type="button"
                className="tactile-ai-box"
                data-placeholder="true"
                data-status={aiConnection.status}
                data-testid="stat-ai-status"
                onClick={aiConnection.refresh}
                title={aiConnection.reason ?? 'Platform AI is currently on by default. Click to re-check gateway status.'}
                aria-label={`AI status: ${aiTitle}, ${aiSub}. Click to refresh status.`}
            >
                <span className="tactile-ai-bezel">
                    <span className="tactile-ai-bezel-id">
                        <span className="tactile-ai-led" aria-hidden="true" />
                        <span>AI</span>
                    </span>
                    <span className="tactile-ai-code">{aiCode}</span>
                </span>

                <span className="tactile-ai-plate">
                    <span className="tactile-ai-glow" aria-hidden="true" />
                    <AiCoreMatrix status={aiConnection.status} />
                    <span className="tactile-ai-meta">
                        <span className="tactile-ai-title">{aiTitle}</span>
                        <span className="tactile-ai-sub">{aiSub}</span>
                    </span>
                </span>
            </button>
        </div>
    );
}
