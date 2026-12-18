import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { get, ref } from 'firebase/database';
import { database } from '../../../services/firebase';
import {
    getHomeworkSubmissions,
    requireHomeworkTeacherId,
    getStudentSubmissions,
    getTeacherBookHomeworkProgress,
    type TeacherBookHomeworkProgressRow,
} from '../../../services/homeworkSubmissionService';
import {
    getEffectiveHomeworkDueDate,
    isStudentExemptedFromHomework,
} from '../../../services/homeworkManager';
import { isBookHomeworkCompatibilityProjection } from '../../../services/book-homework/bookHomeworkCompatibilityProjection.service';
import { isBookHomeworkAssignment } from '../../../services/book-homework/bookHomeworkManifest.service';
import { getUserById } from '../../../services/userService';
import { useClassRoster, type ClassRosterStudent } from '../../../hooks/useClassRoster';
import type { HomeworkAssignment, HomeworkSubmission } from '../../../types/homework.types';
import type { BookHomeworkProgressProjection } from '../../../services/book-homework/bookHomeworkProgress.types';
import {
    computeTruthfulAssignmentMetrics,
    getFallbackAssignmentMetrics,
    type AssignmentMetrics,
} from './homeworkCalendarUtils';
import { resolveReadableStudentName } from './homeworkCalendarUtils';

const MAX_DAY_HYDRATION = 10;
const MAX_CLASS_HOMEWORK_HYDRATION = 12;
const MAX_BOOK_INSPECTOR_HYDRATION = 6;
const HYDRATION_CONCURRENCY = 4;
const MAX_DIRECT_STUDENT_NAME_LOOKUPS = 20;
const MAX_CLASS_ROSTER_SEARCH_CLASSES = 25;

async function runWithConcurrency<T, R>(
    items: readonly T[],
    limit: number,
    worker: (item: T) => Promise<R>,
): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let cursor = 0;

    async function next(): Promise<void> {
        while (cursor < items.length) {
            const index = cursor;
            cursor += 1;
            results[index] = await worker(items[index]);
        }
    }

    const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
    await Promise.all(workers);
    return results;
}

function isBookLikeHomework(homework: HomeworkAssignment): boolean {
    if (isBookHomeworkCompatibilityProjection(homework)) return true;
    return isBookHomeworkAssignment(homework as unknown as Parameters<typeof isBookHomeworkAssignment>[0]);
}

/** Bounded direct-recipient name hydration with stale-request protection. */
export function useDirectStudentNameMap(
    assignments: readonly HomeworkAssignment[],
): ReadonlyMap<string, string> {
    const [names, setNames] = useState<Map<string, string>>(() => new Map());
    const requestSeqRef = useRef(0);

    const harvested = useMemo(() => {
        const next = new Map<string, string>();
        assignments.forEach((hw) => {
            if (hw.target.type !== 'students') return;
            hw.target.studentIds.forEach((studentId, index) => {
                const target = hw.target as { studentNames?: readonly (string | undefined | null)[] };
                const name = resolveReadableStudentName(studentId, [target.studentNames?.[index]]);
                if (name !== 'Student' && !next.has(studentId)) next.set(studentId, name);
            });
        });
        return next;
    }, [assignments]);

    const directIds = useMemo(() => {
        const ids = new Set<string>();
        assignments.forEach((hw) => {
            if (hw.target.type === 'students') hw.target.studentIds.forEach((id) => ids.add(id));
        });
        return Array.from(ids).filter((id) => !harvested.has(id)).slice(0, MAX_DIRECT_STUDENT_NAME_LOOKUPS);
    }, [assignments, harvested]);

    useEffect(() => {
        const requestSeq = ++requestSeqRef.current;
        setNames((previous) => {
            const next = new Map<string, string>();
            harvested.forEach((name, id) => next.set(id, name));
            const knownIds = new Set(directIds);
            harvested.forEach((_name, id) => knownIds.add(id));
            previous.forEach((name, id) => { if (knownIds.has(id) && !next.has(id)) next.set(id, name); });
            return next;
        });
        if (directIds.length === 0) return;
        let cancelled = false;
        void runWithConcurrency(directIds, HYDRATION_CONCURRENCY, async (studentId) => {
            try {
                const profile = await getUserById(studentId);
                return [studentId, resolveReadableStudentName(studentId, [profile?.displayName, profile?.email])] as const;
            } catch {
                return [studentId, 'Student'] as const;
            }
        }).then((rows) => {
            if (cancelled || requestSeq !== requestSeqRef.current) return;
            setNames((previous) => {
                const next = new Map(previous);
                rows.forEach(([id, name]) => next.set(id, name));
                return next;
            });
        });
        return () => { cancelled = true; };
    }, [directIds, harvested]);

    return names;
}

async function fetchClassRosterIds(classId: string): Promise<string[]> {
    try {
        const snapshot = await get(ref(database, `classes/${classId}/students`));
        if (!snapshot.exists()) return [];
        const raw = snapshot.val() as Record<string, { uid?: string; id?: string }>;
        return Object.entries(raw).map(([key, value]) => value?.uid || value?.id || key);
    } catch {
        return [];
    }
}

export interface UseDayHydrationReturn {
    readonly metricsByHomeworkId: ReadonlyMap<string, AssignmentMetrics>;
    readonly submissionsByHomeworkId: ReadonlyMap<string, readonly HomeworkSubmission[]>;
    readonly rosterIdsByClassId: ReadonlyMap<string, readonly string[]>;
    readonly hydratingIds: ReadonlySet<string>;
    readonly invalidateAll: () => void;
    readonly invalidateHomework: (homeworkId: string) => void;
}

/**
 * Bounded progressive hydration for ONLY the selected day's visible non-Book assignments.
 * Never fans out across historical assignments; caches submissions & class roster IDs cleanly.
 */
export function useSelectedDayHydration(
    dayAssignments: readonly HomeworkAssignment[],
): UseDayHydrationReturn {
    const [submissionsCache, setSubmissionsCache] = useState<Map<string, HomeworkSubmission[]>>(() => new Map());
    const [rosterCache, setRosterCache] = useState<Map<string, string[]>>(() => new Map());
    const [hydratingIds, setHydratingIds] = useState<Set<string>>(() => new Set());
    const inFlightRef = useRef<Set<string>>(new Set());
    const rosterInFlightRef = useRef<Set<string>>(new Set());
    const [cacheVersion, setCacheVersion] = useState(0);

    const targetsToHydrate = useMemo(
        () => dayAssignments.filter((hw) => !isBookLikeHomework(hw)).slice(0, MAX_DAY_HYDRATION),
        [dayAssignments],
    );

    const invalidateAll = useCallback(() => {
        inFlightRef.current.clear();
        rosterInFlightRef.current.clear();
        setSubmissionsCache(new Map());
        setRosterCache(new Map());
        setCacheVersion((v) => v + 1);
    }, []);

    const invalidateHomework = useCallback((homeworkId: string) => {
        inFlightRef.current.delete(homeworkId);
        setSubmissionsCache((prev) => {
            if (!prev.has(homeworkId)) return prev;
            const next = new Map(prev);
            next.delete(homeworkId);
            return next;
        });
        setCacheVersion((v) => v + 1);
    }, []);

    useEffect(() => {
        const missingHomework = targetsToHydrate.filter(
            (hw) => !submissionsCache.has(hw.id) && !inFlightRef.current.has(hw.id),
        );
        const missingClassIds = Array.from(
            new Set(
                targetsToHydrate
                    .filter((hw) => hw.target.type === 'class')
                    .map((hw) => (hw.target.type === 'class' ? hw.target.classId : ''))
                    .filter((id) => Boolean(id) && !rosterCache.has(id) && !rosterInFlightRef.current.has(id)),
            ),
        );

        if (missingHomework.length === 0 && missingClassIds.length === 0) {
            return;
        }

        let cancelled = false;
        missingHomework.forEach((hw) => inFlightRef.current.add(hw.id));
        missingClassIds.forEach((classId) => rosterInFlightRef.current.add(classId));

        if (missingHomework.length > 0) {
            setHydratingIds((prev) => {
                const next = new Set(prev);
                missingHomework.forEach((hw) => next.add(hw.id));
                return next;
            });
        }

        void (async () => {
            const [subResults, rosterResults] = await Promise.all([
                runWithConcurrency(missingHomework, HYDRATION_CONCURRENCY, async (hw) => {
                    try {
                        const rows = await getHomeworkSubmissions(hw.id, requireHomeworkTeacherId());
                        return { id: hw.id, rows };
                    } catch (err) {
                        console.warn(`[DayHydration] Failed to hydrate submissions for ${hw.id}:`, err);
                        return { id: hw.id, rows: null as HomeworkSubmission[] | null };
                    }
                }),
                runWithConcurrency(missingClassIds, HYDRATION_CONCURRENCY, async (classId) => {
                    const ids = await fetchClassRosterIds(classId);
                    return { classId, ids };
                }),
            ]);

            missingHomework.forEach((hw) => inFlightRef.current.delete(hw.id));
            missingClassIds.forEach((classId) => rosterInFlightRef.current.delete(classId));

            if (cancelled) return;

            if (subResults.length > 0) {
                setSubmissionsCache((prev) => {
                    const next = new Map(prev);
                    subResults.forEach(({ id, rows }) => {
                        if (rows !== null) next.set(id, rows);
                    });
                    return next;
                });
                setHydratingIds((prev) => {
                    const next = new Set(prev);
                    subResults.forEach(({ id }) => next.delete(id));
                    return next;
                });
            }

            if (rosterResults.length > 0) {
                setRosterCache((prev) => {
                    const next = new Map(prev);
                    rosterResults.forEach(({ classId, ids }) => {
                        next.set(classId, ids);
                    });
                    return next;
                });
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [cacheVersion, rosterCache, submissionsCache, targetsToHydrate]);

    const metricsByHomeworkId = useMemo(() => {
        const map = new Map<string, AssignmentMetrics>();
        for (const hw of dayAssignments) {
            if (isBookLikeHomework(hw)) {
                map.set(hw.id, getFallbackAssignmentMetrics(hw));
                continue;
            }
            const subs = submissionsCache.get(hw.id);
            if (!subs) {
                map.set(hw.id, getFallbackAssignmentMetrics(hw));
                continue;
            }
            const rosterIds = hw.target.type === 'class' ? rosterCache.get(hw.target.classId) : undefined;
            map.set(hw.id, computeTruthfulAssignmentMetrics(hw, subs, rosterIds));
        }
        return map;
    }, [dayAssignments, rosterCache, submissionsCache]);

    return {
        metricsByHomeworkId,
        submissionsByHomeworkId: submissionsCache,
        rosterIdsByClassId: rosterCache,
        hydratingIds,
        invalidateAll,
        invalidateHomework,
    };
}

export interface ClassRosterHealthRow {
    readonly studentId: string;
    readonly studentName: string;
    readonly studentEmail?: string;
    readonly assignedCount: number;
    readonly completedCount: number;
    readonly inProgressCount: number;
    readonly overdueCount: number;
    readonly averageScore: number | null;
    readonly lastSubmittedAt: number | null;
}

export interface UseClassRosterHealthReturn {
    readonly students: readonly ClassRosterStudent[];
    readonly rows: readonly ClassRosterHealthRow[];
    readonly loading: boolean;
    readonly error: string | null;
    readonly hydratedAssignmentCount: number;
    readonly totalAssignmentCount: number;
    readonly refetch: () => Promise<void>;
}

export interface DirectoryRosterStudent {
    readonly studentId: string;
    readonly studentName: string;
    readonly studentEmail?: string;
    readonly classId: string;
}

export interface UseClassDirectoryRosterSearchReturn {
    readonly studentsByClassId: ReadonlyMap<string, readonly DirectoryRosterStudent[]>;
    readonly loading: boolean;
    readonly failedCount: number;
    readonly retry: () => void;
}

type RosterFetchOutcome =
    | { readonly ok: true; readonly students: DirectoryRosterStudent[] }
    | { readonly ok: false };

async function fetchClassRosterStudents(classId: string): Promise<RosterFetchOutcome> {
    try {
        const snapshot = await get(ref(database, `classes/${classId}/students`));
        if (!snapshot.exists()) return { ok: true, students: [] };
        const raw = snapshot.val() as Record<string, {
            uid?: string;
            id?: string;
            name?: string;
            displayName?: string;
            email?: string;
        }>;
        return {
            ok: true,
            students: Object.entries(raw).map(([key, value]) => {
                const studentId = value?.uid || value?.id || key;
                return {
                    studentId,
                    studentName: resolveReadableStudentName(studentId, [value?.name, value?.displayName, value?.email]),
                    studentEmail: value?.email,
                    classId,
                };
            }),
        };
    } catch {
        return { ok: false };
    }
}

/**
 * Lazily hydrates class rosters ONLY when a teacher types a search query in the By Class view,
 * allowing student search-to-inspect without cluttering the default view or making idle reads.
 */
export function useClassDirectoryRosterSearch(
    classIds: readonly string[],
    enabled: boolean,
): UseClassDirectoryRosterSearchReturn {
    const [studentsByClassId, setStudentsByClassId] = useState<Map<string, readonly DirectoryRosterStudent[]>>(
        () => new Map(),
    );
    const [loading, setLoading] = useState(false);
    const [failedCount, setFailedCount] = useState(0);
    const [retryNonce, setRetryNonce] = useState(0);
    const loadedClassIdsRef = useRef<Set<string>>(new Set());
    const failedClassIdsRef = useRef<Set<string>>(new Set());
    const inFlightClassIdsRef = useRef<Set<string>>(new Set());

    const boundedClassIds = useMemo(
        () => Array.from(new Set(classIds)).slice(0, MAX_CLASS_ROSTER_SEARCH_CLASSES),
        [classIds],
    );
    const boundedClassKey = useMemo(() => boundedClassIds.join('|'), [boundedClassIds]);

    const retry = useCallback(() => {
        failedClassIdsRef.current.clear();
        setFailedCount(0);
        setRetryNonce((value) => value + 1);
    }, []);

    useEffect(() => {
        if (!enabled || boundedClassIds.length === 0) {
            failedClassIdsRef.current.clear();
            setFailedCount(0);
            setLoading(false);
            return;
        }

        const missing = boundedClassIds.filter(
            (id) =>
                !loadedClassIdsRef.current.has(id)
                && !failedClassIdsRef.current.has(id)
                && !inFlightClassIdsRef.current.has(id),
        );
        if (missing.length === 0) {
            setLoading(false);
            return;
        }

        let cancelled = false;
        missing.forEach((id) => inFlightClassIdsRef.current.add(id));
        setLoading(true);

        void runWithConcurrency(missing, HYDRATION_CONCURRENCY, async (classId) => {
            const outcome = await fetchClassRosterStudents(classId);
            return { classId, outcome };
        }).then((results) => {
            missing.forEach((id) => inFlightClassIdsRef.current.delete(id));
            if (cancelled) return;
            setStudentsByClassId((prev) => {
                const next = new Map(prev);
                results.forEach(({ classId, outcome }) => {
                    if (outcome.ok) {
                        loadedClassIdsRef.current.add(classId);
                        failedClassIdsRef.current.delete(classId);
                        next.set(classId, outcome.students);
                    } else {
                        failedClassIdsRef.current.add(classId);
                    }
                });
                return next;
            });
            setFailedCount(
                boundedClassIds.filter((id) => failedClassIdsRef.current.has(id)).length,
            );
            setLoading(false);
        });

        return () => {
            cancelled = true;
            missing.forEach((id) => inFlightClassIdsRef.current.delete(id));
        };
    }, [boundedClassIds, boundedClassKey, enabled, retryNonce]);

    return { studentsByClassId, loading, failedCount, retry };
}

/**
 * Bounded per-class student health summary for `By Class`.
 * Hydrates at most `MAX_CLASS_HOMEWORK_HYDRATION` recent/active non-Book assignments with concurrency 4,
 * excludes exempted assignments, honors personal deadlines, and returns `null` (honest `—`) when unscored.
 */
export function useClassRosterHealth(
    classId: string | null,
    classHomework: readonly HomeworkAssignment[],
): UseClassRosterHealthReturn {
    const { students, loading: rosterLoading, error: rosterError, refetch: refetchRoster } = useClassRoster(
        classId || undefined,
    );
    const [submissionsByHw, setSubmissionsByHw] = useState<Map<string, HomeworkSubmission[]>>(() => new Map());
    const [loadingSubs, setLoadingSubs] = useState(false);
    const [subsError, setSubsError] = useState<string | null>(null);
    const cacheRef = useRef<Map<string, Map<string, HomeworkSubmission[]>>>(new Map());
    const requestSeqRef = useRef(0);

    const boundedAssignments = useMemo(() => {
        const eligible = classHomework.filter((hw) => !hw.archived && !isBookLikeHomework(hw));
        return [...eligible]
            .sort((a, b) => {
                const aActive = a.status === 'active' || a.status === 'past_due' ? 0 : 1;
                const bActive = b.status === 'active' || b.status === 'past_due' ? 0 : 1;
                if (aActive !== bActive) return aActive - bActive;
                return b.scheduling.dueDate - a.scheduling.dueDate;
            })
            .slice(0, MAX_CLASS_HOMEWORK_HYDRATION);
    }, [classHomework]);

    const boundedAssignmentsRef = useRef(boundedAssignments);
    boundedAssignmentsRef.current = boundedAssignments;
    const boundedAssignmentKey = useMemo(
        () => boundedAssignments.map((hw) => hw.id).join('|'),
        [boundedAssignments],
    );

    const loadClassSubmissions = useCallback(async (force = false) => {
        const requestSeq = ++requestSeqRef.current;
        const currentAssignments = boundedAssignmentsRef.current;

        if (!classId || currentAssignments.length === 0) {
            setSubmissionsByHw((prev) => (prev.size === 0 ? prev : new Map()));
            setLoadingSubs(false);
            setSubsError(null);
            return;
        }

        const cacheKey = `${classId}::${boundedAssignmentKey}`;
        if (!force && cacheRef.current.has(cacheKey)) {
            const cached = cacheRef.current.get(cacheKey)!;
            setSubmissionsByHw((prev) => (prev === cached ? prev : cached));
            setLoadingSubs(false);
            return;
        }

        setLoadingSubs(true);
        setSubsError(null);
        setSubmissionsByHw((prev) => (prev.size === 0 ? prev : new Map()));
        try {
            const fetched = await runWithConcurrency(
                currentAssignments,
                HYDRATION_CONCURRENCY,
                async (hw) => {
                    try {
                        const rows = await getHomeworkSubmissions(hw.id, requireHomeworkTeacherId());
                        return { id: hw.id, rows };
                    } catch {
                        return { id: hw.id, rows: [] as HomeworkSubmission[] };
                    }
                },
            );
            const nextMap = new Map<string, HomeworkSubmission[]>();
            fetched.forEach(({ id, rows }) => nextMap.set(id, rows));
            cacheRef.current.set(cacheKey, nextMap);
            if (requestSeq !== requestSeqRef.current) return;
            setSubmissionsByHw(nextMap);
        } catch (err) {
            if (requestSeq !== requestSeqRef.current) return;
            setSubsError(err instanceof Error ? err.message : 'Failed to load class progress');
        } finally {
            if (requestSeq === requestSeqRef.current) {
                setLoadingSubs(false);
            }
        }
    }, [boundedAssignmentKey, classId]);

    useEffect(() => {
        void loadClassSubmissions(false);
    }, [loadClassSubmissions]);

    const refetch = useCallback(async () => {
        if (classId) {
            cacheRef.current.delete(`${classId}::${boundedAssignmentKey}`);
        }
        await Promise.all([refetchRoster(), loadClassSubmissions(true)]);
    }, [boundedAssignmentKey, classId, loadClassSubmissions, refetchRoster]);

    const rows = useMemo<ClassRosterHealthRow[]>(() => {
        if (!classId) return [];
        const now = Date.now();

        // Union roster students with any student who has submitted on this class's assignments
        const studentMap = new Map<string, { uid: string; name: string; email?: string }>();
        students.forEach((student) => {
            studentMap.set(student.uid, { uid: student.uid, name: student.name, email: student.email });
        });
        submissionsByHw.forEach((subs) => {
            subs.forEach((sub) => {
                if (!studentMap.has(sub.studentId)) {
                    studentMap.set(sub.studentId, {
                        uid: sub.studentId,
                        name: sub.studentName || sub.studentId,
                    });
                }
            });
        });

        return Array.from(studentMap.values())
            .map((student) => {
                let assignedCount = 0;
                let completedCount = 0;
                let inProgressCount = 0;
                let overdueCount = 0;
                let lastSubmittedAt: number | null = null;
                const latestScores: number[] = [];

                for (const hw of boundedAssignments) {
                    if (isStudentExemptedFromHomework(hw, student.uid)) {
                        continue;
                    }
                    assignedCount += 1;

                    const subsForStudent = (submissionsByHw.get(hw.id) ?? [])
                        .filter((sub) => sub.studentId === student.uid)
                        .sort((a, b) => (b.submittedAt ?? 0) - (a.submittedAt ?? 0) || b.startedAt - a.startedAt);
                    const latest = subsForStudent[0] ?? null;

                    if (latest && (latest.status === 'submitted' || latest.status === 'graded')) {
                        completedCount += 1;
                        if (typeof latest.percentage === 'number' && Number.isFinite(latest.percentage)) {
                            latestScores.push(Math.round(latest.percentage));
                        }
                        if (latest.submittedAt && (!lastSubmittedAt || latest.submittedAt > lastSubmittedAt)) {
                            lastSubmittedAt = latest.submittedAt;
                        }
                    } else {
                        if (latest?.status === 'in_progress') {
                            inProgressCount += 1;
                        }
                        const effectiveDue = getEffectiveHomeworkDueDate(hw, student.uid);
                        if (hw.status !== 'closed' && now > effectiveDue) {
                            overdueCount += 1;
                        }
                    }
                }

                const averageScore = latestScores.length > 0
                    ? Math.round(latestScores.reduce((sum, val) => sum + val, 0) / latestScores.length)
                    : null;

                return {
                    studentId: student.uid,
                    studentName: student.name,
                    studentEmail: student.email,
                    assignedCount,
                    completedCount,
                    inProgressCount,
                    overdueCount,
                    averageScore,
                    lastSubmittedAt,
                };
            })
            .sort((a, b) => {
                if (b.overdueCount !== a.overdueCount) return b.overdueCount - a.overdueCount;
                const aDone = a.assignedCount > 0 && a.completedCount >= a.assignedCount ? 1 : 0;
                const bDone = b.assignedCount > 0 && b.completedCount >= b.assignedCount ? 1 : 0;
                if (aDone !== bDone) return aDone - bDone;
                return a.studentName.localeCompare(b.studentName, 'vi', { sensitivity: 'base' });
            });
    }, [boundedAssignments, classId, students, submissionsByHw]);

    return {
        students,
        rows,
        loading: rosterLoading || loadingSubs,
        error: rosterError || subsError,
        hydratedAssignmentCount: boundedAssignments.length,
        totalAssignmentCount: classHomework.filter((hw) => !hw.archived && !isBookLikeHomework(hw)).length,
        refetch,
    };
}

export interface StudentInspectorAssignmentEntry {
    readonly homework: HomeworkAssignment;
    readonly latestSubmission: HomeworkSubmission | null;
    readonly attemptsUsed: number;
    readonly bookProgress: BookHomeworkProgressProjection | null;
    readonly isBook: boolean;
}

export interface UseStudentInspectorReturn {
    readonly entries: readonly StudentInspectorAssignmentEntry[];
    readonly loading: boolean;
    readonly error: string | null;
    readonly refetch: () => Promise<void>;
}

/**
 * Real per-student inspector data loader:
 * - 1 bounded Firestore read: `getStudentSubmissions(studentId, requireHomeworkTeacherId())`
 * - Bounded `getTeacherBookHomeworkProgress(hw.id)` ONLY when the student has Book assignments.
 */
export function useStudentHomeworkInspector(
    studentId: string | null,
    assignedHomework: readonly HomeworkAssignment[],
): UseStudentInspectorReturn {
    const [submissions, setSubmissions] = useState<HomeworkSubmission[]>([]);
    const [bookProgressByHw, setBookProgressByHw] = useState<Map<string, BookHomeworkProgressProjection | null>>(
        () => new Map(),
    );
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const requestSeqRef = useRef(0);

    const bookAssignments = useMemo(
        () => assignedHomework.filter((hw) => isBookLikeHomework(hw)).slice(0, MAX_BOOK_INSPECTOR_HYDRATION),
        [assignedHomework],
    );
    const bookAssignmentsRef = useRef(bookAssignments);
    bookAssignmentsRef.current = bookAssignments;
    const bookAssignmentKey = useMemo(
        () => bookAssignments.map((hw) => hw.id).join('|'),
        [bookAssignments],
    );

    const fetchStudentData = useCallback(async () => {
        const requestSeq = ++requestSeqRef.current;

        if (!studentId) {
            setSubmissions((prev) => (prev.length === 0 ? prev : []));
            setBookProgressByHw((prev) => (prev.size === 0 ? prev : new Map()));
            setLoading(false);
            setError(null);
            return;
        }

        setLoading(true);
        setError(null);
        setBookProgressByHw((prev) => (prev.size === 0 ? prev : new Map()));
        try {
            const studentSubs = await getStudentSubmissions(studentId, requireHomeworkTeacherId());
            if (requestSeq !== requestSeqRef.current) return;
            setSubmissions(studentSubs);
        } catch (err) {
            if (requestSeq !== requestSeqRef.current) return;
            console.error('[StudentInspector] Failed to load student submissions:', err);
            setError(err instanceof Error ? err.message : 'Failed to load student submissions');
        } finally {
            if (requestSeq === requestSeqRef.current) {
                setLoading(false);
            }
        }

        // Hydrate Book Homework progress asynchronously so slow/unavailable Book Worker
        // never blocks ordinary student submission rows from appearing.
        const currentBookAssignments = bookAssignmentsRef.current;
        if (currentBookAssignments.length > 0) {
            const bookResults = await runWithConcurrency(currentBookAssignments, HYDRATION_CONCURRENCY, async (hw) => {
                try {
                    const rows: readonly TeacherBookHomeworkProgressRow[] | null =
                        await getTeacherBookHomeworkProgress(hw.id);
                    const matched = rows?.find((row) => row.studentId === studentId)?.completion ?? null;
                    return { homeworkId: hw.id, completion: matched };
                } catch {
                    return { homeworkId: hw.id, completion: null as BookHomeworkProgressProjection | null };
                }
            });
            if (requestSeq !== requestSeqRef.current) return;
            const nextBookMap = new Map<string, BookHomeworkProgressProjection | null>();
            bookResults.forEach(({ homeworkId, completion }) => nextBookMap.set(homeworkId, completion));
            setBookProgressByHw(nextBookMap);
        }
    }, [bookAssignmentKey, studentId]);

    useEffect(() => {
        void fetchStudentData();
    }, [fetchStudentData]);

    const entries = useMemo<StudentInspectorAssignmentEntry[]>(() => {
        if (!studentId) return [];
        const byHw = new Map<string, HomeworkSubmission[]>();
        submissions.forEach((sub) => {
            const list = byHw.get(sub.homeworkId) ?? [];
            list.push(sub);
            byHw.set(sub.homeworkId, list);
        });

        return [...assignedHomework]
            .filter((hw) => !hw.archived)
            .sort((a, b) => b.scheduling.dueDate - a.scheduling.dueDate)
            .map((homework) => {
                const isBook = isBookLikeHomework(homework);
                const list = [...(byHw.get(homework.id) ?? [])].sort(
                    (a, b) => (b.submittedAt ?? 0) - (a.submittedAt ?? 0)
                        || b.startedAt - a.startedAt
                        || b.attemptNumber - a.attemptNumber,
                );
                const completedAttempts = list.filter(
                    (item) => item.status === 'submitted' || item.status === 'graded',
                ).length;

                return {
                    homework,
                    latestSubmission: list[0] ?? null,
                    attemptsUsed: completedAttempts,
                    bookProgress: isBook ? (bookProgressByHw.get(homework.id) ?? null) : null,
                    isBook,
                };
            });
    }, [assignedHomework, bookProgressByHw, studentId, submissions]);

    return {
        entries,
        loading,
        error,
        refetch: fetchStudentData,
    };
}
