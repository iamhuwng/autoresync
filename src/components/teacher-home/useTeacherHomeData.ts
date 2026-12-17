import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { getClass, type TeacherClassWithMembers } from '../../services/classManager';
import { getEffectiveClassStatus } from '../../types/class.types';
import { getTeacherResults, type TestResultRecord } from '../../services/testResults.service';
import {
    getAIStatusSnapshot,
    refreshAIStatus,
    subscribeAIStatus,
    type AIStatusSnapshot,
} from '../../services/ai-status.service';
import {
    getFirstOfVietnamMonth,
    getMondayOfVietnamWeek,
} from '../teacher-schedule/scheduleUtils';
import type { PendingClassJoinRequest } from './teacherHomeModel';

export interface SpeakingSubmissionsSummary {
    readonly gradedCount: number;
    readonly totalCount: number;
    readonly pendingCount: number;
}

export interface RecentResultsState {
    readonly status: 'loading' | 'ready' | 'error';
    readonly rows: readonly TestResultRecord[];
    readonly totalCount: number;
    readonly activityEntries: readonly { readonly studentId: string; readonly timestampMs: number }[];
    readonly speakingSummary: SpeakingSubmissionsSummary;
}

export interface DeskOnlineTimeState {
    readonly todaySeconds: number;
    readonly weekSeconds: number;
    readonly monthSeconds: number;
}

export interface PendingJoinRequestsState {
    readonly status: 'idle' | 'loading' | 'ready';
    readonly rows: readonly PendingClassJoinRequest[];
}

const MAX_RECENT_RESULTS = 6;
const MAX_PENDING_CLASSES_TO_HYDRATE = 4;

/**
 * Hydrates pending student join requests for active classes that report pendingRequestCount > 0.
 * Bounded to at most 4 classes and race-guarded across account/refresh changes.
 */
export function usePendingClassJoinRequests(
    teacherId: string,
    classesStatus: 'loading' | 'ready' | 'error',
    classes: readonly TeacherClassWithMembers[],
    requestSeq: number,
): PendingJoinRequestsState {
    const [state, setState] = useState<PendingJoinRequestsState>({ status: 'idle', rows: [] });

    const candidateClassIds = useMemo(
        () =>
            classes
                .filter((row) => getEffectiveClassStatus(row) === 'active' && row.pendingRequestCount > 0)
                .sort((a, b) => b.pendingRequestCount - a.pendingRequestCount)
                .slice(0, MAX_PENDING_CLASSES_TO_HYDRATE)
                .map((row) => row.id),
        [classes],
    );

    const candidateKey = candidateClassIds.join(',');

    useEffect(() => {
        let current = true;

        if (!teacherId || classesStatus !== 'ready' || candidateClassIds.length === 0) {
            setState({ status: classesStatus === 'ready' ? 'ready' : 'idle', rows: [] });
            return () => {
                current = false;
            };
        }

        setState((prev) => ({ status: 'loading', rows: prev.rows }));

        void Promise.allSettled(candidateClassIds.map((classId) => getClass(classId))).then((settled) => {
            if (!current) return;
            const extracted: PendingClassJoinRequest[] = [];

            settled.forEach((entry) => {
                if (entry.status !== 'fulfilled' || !entry.value) return;
                const cls = entry.value;
                if (getEffectiveClassStatus(cls) !== 'active') return;
                const allStudents = Object.entries(cls.students ?? {});
                const activeCount = allStudents.filter(
                    ([, student]) => !student.status || student.status === 'active',
                ).length;
                const maxStudents = Number(cls.settings?.maxStudents);
                const seatsRemaining =
                    Number.isFinite(maxStudents) && maxStudents > 0
                        ? Math.max(0, maxStudents - activeCount)
                        : null;

                for (const [studentKey, student] of allStudents) {
                    if (student.status !== 'pending_approval') continue;
                    const studentId = student.id || studentKey;
                    const studentName = student.name?.trim() || student.email?.trim() || 'Student';
                    extracted.push({
                        id: `${cls.id}:${studentId}`,
                        classId: cls.id,
                        className: cls.name || cls.classCode || cls.id,
                        classCode: cls.classCode || cls.id,
                        studentId,
                        studentName,
                        joinedAt: typeof student.joinedAt === 'number' ? student.joinedAt : 0,
                        seatsRemaining,
                    });
                }
            });

            extracted.sort((a, b) => b.joinedAt - a.joinedAt);
            setState({ status: 'ready', rows: extracted });
        });

        return () => {
            current = false;
        };
    }, [teacherId, classesStatus, candidateKey, requestSeq]);

    return state;
}

/**
 * Read-only bounded reader for the teacher's recent results pocket folder.
 * Uses canonical `getTeacherResults(teacherId)` visibility enforcement and fails closed on error.
 */
const EMPTY_SPEAKING_SUMMARY: SpeakingSubmissionsSummary = {
    gradedCount: 0,
    totalCount: 0,
    pendingCount: 0,
};

function isSpeakingResult(row: TestResultRecord): boolean {
    const skill = (row as { testSkill?: string }).testSkill;
    const type = (row as { testType?: string }).testType;
    const hasSpeakingPayload = Boolean((row as { speakingSubmission?: unknown }).speakingSubmission);
    return skill === 'speaking' || type === 'speaking' || hasSpeakingPayload;
}

export function useTeacherRecentResults(teacherId: string, requestSeq: number): RecentResultsState {
    const [state, setState] = useState<RecentResultsState>(() => ({
        status: teacherId ? 'loading' : 'ready',
        rows: [],
        totalCount: 0,
        activityEntries: [],
        speakingSummary: EMPTY_SPEAKING_SUMMARY,
    }));

    useEffect(() => {
        let current = true;
        if (!teacherId) {
            setState({
                status: 'ready',
                rows: [],
                totalCount: 0,
                activityEntries: [],
                speakingSummary: EMPTY_SPEAKING_SUMMARY,
            });
            return () => {
                current = false;
            };
        }

        setState({
            status: 'loading',
            rows: [],
            totalCount: 0,
            activityEntries: [],
            speakingSummary: EMPTY_SPEAKING_SUMMARY,
        });

        void getTeacherResults(teacherId)
            .then((rows) => {
                if (!current) return;
                const sorted = [...rows].sort(
                    (a, b) => (b.submittedAt || b.createdAt || 0) - (a.submittedAt || a.createdAt || 0),
                );
                const activityEntries = sorted
                    .map((row) => ({
                        studentId: row.studentId || '',
                        timestampMs: row.submittedAt || row.createdAt || 0,
                    }))
                    .filter((entry) => Boolean(entry.studentId) && Number.isFinite(entry.timestampMs) && entry.timestampMs > 0);

                let speakingTotal = 0;
                let speakingGraded = 0;
                let speakingPending = 0;
                for (const row of sorted) {
                    if (!isSpeakingResult(row)) continue;
                    speakingTotal += 1;
                    const status = (row as { markingStatus?: string }).markingStatus;
                    if (status === 'pending-review') {
                        speakingPending += 1;
                    } else {
                        speakingGraded += 1;
                    }
                }

                setState({
                    status: 'ready',
                    rows: sorted.slice(0, MAX_RECENT_RESULTS),
                    totalCount: sorted.length,
                    activityEntries,
                    speakingSummary: {
                        gradedCount: speakingGraded,
                        totalCount: speakingTotal,
                        pendingCount: speakingPending,
                    },
                });
            })
            .catch(() => {
                if (!current) return;
                // Fail closed: clear cached rows on permission denied or read error.
                setState({
                    status: 'error',
                    rows: [],
                    totalCount: 0,
                    activityEntries: [],
                    speakingSummary: EMPTY_SPEAKING_SUMMARY,
                });
            });

        return () => {
            current = false;
        };
    }, [teacherId, requestSeq]);

    return state;
}

/**
 * PLACEHOLDER — Transitional AI status contract for Teacher Home before BYO AI M1 (#489).
 *
 * Today, platform AI is always enabled by default for every teacher, and `ai-status.service.ts`
 * only reports global gateway availability (`available`, `inconclusive`, `shortestCooldownRemaining`).
 *
 * TODO(#489 / BYO AI M1 — branch `feat/byo-ai-m1`): Replace this placeholder hook with the
 * owner-aware `useAIStatus()` contract once BYO AI lands:
 * - Consume `accessState` (`'active_byo' | 'active_platform' | 'locked' | 'byo_error' | 'maintenance'`),
 *   `provider`, `model`, and `reasonCode`.
 * - Reflect non-default / locked teacher access and BYO provider errors instead of assuming
 *   always-on platform AI.
 * - Route clicks on `'locked'` / `'byo_error'` directly to Teacher Settings -> External AI.
 */
export interface PlaceholderAiConnectionState {
    readonly isPlaceholder: true;
    readonly status: 'checking' | 'connected' | 'unverified' | 'offline';
    readonly cooldownSeconds: number | null;
    readonly reason: string | null;
    readonly refresh: () => void;
}

const NOOP_UNSUBSCRIBE = () => {};
const IDLE_AI_SNAPSHOT: AIStatusSnapshot = { loaded: false, details: null };

export function usePlaceholderAiConnectionStatus(enabled: boolean): PlaceholderAiConnectionState {
    const snap = useSyncExternalStore(
        enabled ? subscribeAIStatus : () => NOOP_UNSUBSCRIBE,
        enabled ? getAIStatusSnapshot : () => IDLE_AI_SNAPSHOT,
        () => IDLE_AI_SNAPSHOT,
    );

    const refresh = () => {
        if (!enabled) return;
        void refreshAIStatus({ force: true });
    };

    if (!enabled || !snap.loaded || !snap.details) {
        return {
            isPlaceholder: true,
            status: 'checking',
            cooldownSeconds: null,
            reason: null,
            refresh,
        };
    }

    if (snap.details.inconclusive) {
        return {
            isPlaceholder: true,
            status: 'unverified',
            cooldownSeconds: null,
            reason: snap.details.reason ?? 'AI availability could not be verified.',
            refresh,
        };
    }

    if (snap.details.available) {
        return {
            isPlaceholder: true,
            status: 'connected',
            cooldownSeconds: null,
            reason: null,
            refresh,
        };
    }

    const cooldown =
        typeof snap.details.shortestCooldownRemaining === 'number' &&
        Number.isFinite(snap.details.shortestCooldownRemaining) &&
        snap.details.shortestCooldownRemaining > 0
            ? Math.ceil(snap.details.shortestCooldownRemaining / 1000)
            : null;

    return {
        isPlaceholder: true,
        status: 'offline',
        cooldownSeconds: cooldown,
        reason: snap.details.reason ?? 'AI service is temporarily unavailable.',
        refresh,
    };
}

const DESK_TIME_STORAGE_PREFIX = 'luyentap:teacher_desk_time:v1:';
const DESK_TIME_TICK_MS = 15_000;

function readDeskTimeLog(teacherId: string): Record<string, number> {
    if (typeof window === 'undefined' || !teacherId) return {};
    try {
        const raw = window.localStorage.getItem(`${DESK_TIME_STORAGE_PREFIX}${teacherId}`);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== 'object') return {};
        const out: Record<string, number> = {};
        for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
            if (/^\d{4}-\d{2}-\d{2}$/u.test(key) && typeof val === 'number' && Number.isFinite(val) && val >= 0) {
                out[key] = Math.floor(val);
            }
        }
        return out;
    } catch {
        return {};
    }
}

function writeDeskTimeLog(teacherId: string, log: Record<string, number>, minRetainedDate: string): void {
    if (typeof window === 'undefined' || !teacherId) return;
    try {
        const pruned: Record<string, number> = {};
        for (const [key, val] of Object.entries(log)) {
            if (key >= minRetainedDate && val > 0) {
                pruned[key] = Math.floor(val);
            }
        }
        window.localStorage.setItem(`${DESK_TIME_STORAGE_PREFIX}${teacherId}`, JSON.stringify(pruned));
    } catch {
        // Ignore storage quota or private-mode failures.
    }
}

function summarizeDeskTimeLog(log: Record<string, number>, todayKey: string): DeskOnlineTimeState {
    const weekStart = getMondayOfVietnamWeek(todayKey);
    const monthStart = getFirstOfVietnamMonth(todayKey);
    let todaySeconds = 0;
    let weekSeconds = 0;
    let monthSeconds = 0;

    for (const [dayKey, secs] of Object.entries(log)) {
        if (dayKey > todayKey) continue;
        if (dayKey === todayKey) todaySeconds += secs;
        if (dayKey >= weekStart) weekSeconds += secs;
        if (dayKey >= monthStart) monthSeconds += secs;
    }

    return { todaySeconds, weekSeconds, monthSeconds };
}

/**
 * Tracks active visible desk time for the signed-in teacher on this device (Asia/Ho_Chi_Minh days).
 * Uses refs inside the interval so the timer stays stable and never resets on state updates.
 */
export function useTeacherDeskOnlineTime(teacherId: string, todayKey: string): DeskOnlineTimeState {
    const todayKeyRef = useRef(todayKey);
    todayKeyRef.current = todayKey;

    const logRef = useRef<Record<string, number>>({});
    const [totals, setTotals] = useState<DeskOnlineTimeState>(() => {
        const initial = readDeskTimeLog(teacherId);
        logRef.current = initial;
        return summarizeDeskTimeLog(initial, todayKey);
    });

    useEffect(() => {
        if (!teacherId || typeof window === 'undefined') {
            logRef.current = {};
            setTotals({ todaySeconds: 0, weekSeconds: 0, monthSeconds: 0 });
            return;
        }

        const loaded = readDeskTimeLog(teacherId);
        logRef.current = loaded;
        setTotals(summarizeDeskTimeLog(loaded, todayKeyRef.current));

        let lastTickMs = Date.now();

        const flushDelta = () => {
            const now = Date.now();
            const elapsedSec = Math.round((now - lastTickMs) / 1000);
            lastTickMs = now;
            if (document.visibilityState !== 'visible' || elapsedSec <= 0) return;

            const safeDelta = Math.min(elapsedSec, 60);
            const activeDay = todayKeyRef.current;
            const nextLog = {
                ...logRef.current,
                [activeDay]: (logRef.current[activeDay] ?? 0) + safeDelta,
            };
            logRef.current = nextLog;
            const monthStart = getFirstOfVietnamMonth(activeDay);
            const weekStart = getMondayOfVietnamWeek(activeDay);
            const minDate = monthStart < weekStart ? monthStart : weekStart;
            writeDeskTimeLog(teacherId, nextLog, minDate);
            setTotals(summarizeDeskTimeLog(nextLog, activeDay));
        };

        const handleVisibility = () => {
            if (document.visibilityState === 'hidden') {
                flushDelta();
            } else {
                lastTickMs = Date.now();
            }
        };

        const timerId = window.setInterval(flushDelta, DESK_TIME_TICK_MS);
        document.addEventListener('visibilitychange', handleVisibility);
        window.addEventListener('pagehide', flushDelta);

        return () => {
            flushDelta();
            window.clearInterval(timerId);
            document.removeEventListener('visibilitychange', handleVisibility);
            window.removeEventListener('pagehide', flushDelta);
        };
    }, [teacherId]);

    return totals;
}
