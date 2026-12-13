/**
 * useTeacherStudentRoster
 *
 * Loads the roster and teacher-scoped context for `/teacher/students` in the
 * minimum number of round-trips:
 *   1. one indexed query for this teacher's active assignments
 *   2. all assigned student profiles fetched in parallel (tracking partial reads honestly)
 *   3. teacher's classes (with active memberships & pending join counts), own
 *      student requests, and Done classifications fetched in parallel without
 *      blocking the roster
 *
 * All slices share monotonic per-slice request generation guards so overlapping
 * refreshes, teacher switches, or unmounts can never overwrite newer state, and
 * failures retain previously loaded data while surfacing explicit retryable errors.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    getAssignmentsByTeacher,
    getAssignmentRequestsByTeacher,
} from '../../services/assignmentManager';
import {
    getTeacherClassesWithMembers,
    type TeacherClassWithMembers,
} from '../../services/classManager';
import {
    getTeacherDoneStudents,
    getUserById,
    setTeacherDoneStudents,
    type UserProfile,
} from '../../services/userService';
import type { AssignmentRequest, StudentTeacherAssignment } from '../../types/assignment.types';

export interface SelectOptionItem {
    value: string;
    label: string;
}

export interface StudentClassTag {
    id: string;
    name: string;
    classCode: string;
}

export interface TeacherStudentRoster {
    students: UserProfile[];
    assignments: StudentTeacherAssignment[];
    assignmentsByStudent: Record<string, StudentTeacherAssignment[]>;
    classes: TeacherClassWithMembers[];
    classOptions: SelectOptionItem[];
    classesByStudent: Record<string, StudentClassTag[]>;
    classesWithPendingJoins: TeacherClassWithMembers[];
    totalPendingClassJoins: number;
    requests: AssignmentRequest[];
    pendingRequestCount: number;
    /** Number of unique student IDs referenced by active teacher assignments. */
    expectedStudentCount: number;
    /** Number of assigned student profiles successfully verified & loaded. */
    verifiedStudentCount: number;
    /** True when one or more assigned student profiles failed to load. */
    isPartial: boolean;
    /** Unique assigned students whose latest assignment occurred within the last 30 days. */
    newLast30DaysCount: number;
    /** Map of studentId -> markedAt timestamp for teacher-scoped Done classification. */
    doneStudentIds: Record<string, number>;
    /** True only until the first roster load settles (success or failure). */
    loading: boolean;
    /** True while a manual refresh runs after the first load. */
    refreshing: boolean;
    error: string | null;
    classesError: string | null;
    requestsError: string | null;
    reload: () => Promise<void>;
    reloadClasses: () => Promise<void>;
    reloadRequests: () => Promise<void>;
    setStudentsDone: (studentIds: string[], markAsDone: boolean) => Promise<void>;
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const byNameAsc = (a: UserProfile, b: UserProfile) => {
    const aName = (a.displayName || a.email || a.uid).toLowerCase();
    const bName = (b.displayName || b.email || b.uid).toLowerCase();
    return aName.localeCompare(bName);
};

function normalizeDoneMap(raw: unknown): Record<string, number> {
    if (!raw || typeof raw !== 'object') return {};
    const next: Record<string, number> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!key) continue;
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
            next[key] = value;
        } else if (value === true) {
            next[key] = Date.now();
        }
    }
    return next;
}

export function useTeacherStudentRoster(teacherId: string | null | undefined): TeacherStudentRoster {
    const [students, setStudents] = useState<UserProfile[]>([]);
    const [assignments, setAssignments] = useState<StudentTeacherAssignment[]>([]);
    const [classes, setClasses] = useState<TeacherClassWithMembers[]>([]);
    const [requests, setRequests] = useState<AssignmentRequest[]>([]);
    const [expectedStudentCount, setExpectedStudentCount] = useState(0);
    const [failedProfileCount, setFailedProfileCount] = useState(0);
    const [doneStudentIds, setDoneStudentIds] = useState<Record<string, number>>({});
    const [loading, setLoading] = useState<boolean>(Boolean(teacherId));
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [classesError, setClassesError] = useState<string | null>(null);
    const [requestsError, setRequestsError] = useState<string | null>(null);

    const rosterRequestIdRef = useRef(0);
    const classesRequestIdRef = useRef(0);
    const requestsRequestIdRef = useRef(0);
    const doneRequestIdRef = useRef(0);
    // Serialize Done mutations so two quick confirmations cannot each persist
    // a stale whole-map snapshot and silently discard the other update.
    const doneWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
    const currentTeacherIdRef = useRef<string | null>(teacherId ?? null);
    currentTeacherIdRef.current = teacherId ?? null;
    const hasLoadedRef = useRef(false);
    const doneStudentIdsRef = useRef<Record<string, number>>(doneStudentIds);
    doneStudentIdsRef.current = doneStudentIds;

    const reloadDoneState = useCallback(async () => {
        const expectedTeacherId = teacherId ?? null;
        if (expectedTeacherId !== currentTeacherIdRef.current) return;

        const requestId = ++doneRequestIdRef.current;

        if (!teacherId) {
            setDoneStudentIds({});
            return;
        }

        if (typeof getTeacherDoneStudents !== 'function') {
            setDoneStudentIds({});
            return;
        }

        try {
            const loaded = await getTeacherDoneStudents(teacherId);
            if (requestId !== doneRequestIdRef.current || expectedTeacherId !== currentTeacherIdRef.current) return;
            setDoneStudentIds(normalizeDoneMap(loaded));
        } catch (err) {
            // Done classification is a non-blocking teacher preference; do not fail the roster if unavailable.
            console.warn('[useTeacherStudentRoster] Could not read Done student map:', err);
        }
    }, [teacherId]);

    const reloadClasses = useCallback(async () => {
        const expectedTeacherId = teacherId ?? null;
        if (expectedTeacherId !== currentTeacherIdRef.current) return;

        const requestId = ++classesRequestIdRef.current;

        if (!teacherId) {
            setClasses([]);
            setClassesError(null);
            return;
        }

        setClassesError(null);
        try {
            const fetchedClasses = await getTeacherClassesWithMembers(teacherId);
            if (requestId !== classesRequestIdRef.current || expectedTeacherId !== currentTeacherIdRef.current) return;
            setClasses(fetchedClasses);
        } catch (err) {
            console.error('[useTeacherStudentRoster] Failed to load classes:', err);
            if (requestId !== classesRequestIdRef.current || expectedTeacherId !== currentTeacherIdRef.current) return;
            setClassesError('Could not load your classes. Try again.');
        }
    }, [teacherId]);

    const reloadRequests = useCallback(async () => {
        const expectedTeacherId = teacherId ?? null;
        if (expectedTeacherId !== currentTeacherIdRef.current) return;

        const requestId = ++requestsRequestIdRef.current;

        if (!teacherId) {
            setRequests([]);
            setRequestsError(null);
            return;
        }

        setRequestsError(null);
        try {
            const fetchedRequests = await getAssignmentRequestsByTeacher(teacherId);
            if (requestId !== requestsRequestIdRef.current || expectedTeacherId !== currentTeacherIdRef.current) return;
            setRequests(fetchedRequests);
        } catch (err) {
            console.error('[useTeacherStudentRoster] Failed to load requests:', err);
            if (requestId !== requestsRequestIdRef.current || expectedTeacherId !== currentTeacherIdRef.current) return;
            setRequestsError('Could not load your student requests. Try again.');
        }
    }, [teacherId]);

    const reload = useCallback(async () => {
        const expectedTeacherId = teacherId ?? null;
        if (expectedTeacherId !== currentTeacherIdRef.current) return;

        const requestId = ++rosterRequestIdRef.current;

        if (!teacherId) {
            classesRequestIdRef.current += 1;
            requestsRequestIdRef.current += 1;
            doneRequestIdRef.current += 1;
            setStudents([]);
            setAssignments([]);
            setClasses([]);
            setRequests([]);
            setDoneStudentIds({});
            setExpectedStudentCount(0);
            setFailedProfileCount(0);
            setError(null);
            setClassesError(null);
            setRequestsError(null);
            setLoading(false);
            setRefreshing(false);
            return;
        }

        if (hasLoadedRef.current) setRefreshing(true);
        setError(null);

        // Fire auxiliary fetches immediately in parallel via the shared guarded
        // refreshers so they do not block student rows or race standalone refreshes.
        const classesPromise = reloadClasses();
        const requestsPromise = reloadRequests();
        const donePromise = reloadDoneState();

        try {
            const teacherAssignments = await getAssignmentsByTeacher(teacherId);
            const studentIds = Array.from(new Set(
                teacherAssignments.map((a) => a.studentId).filter(Boolean)
            ));

            let failedCount = 0;
            const profiles = await Promise.all(studentIds.map(async (studentId) => {
                try {
                    return await getUserById(studentId);
                } catch (profileError) {
                    failedCount += 1;
                    console.error(`[useTeacherStudentRoster] Failed to load profile ${studentId}:`, profileError);
                    return null;
                }
            }));

            if (requestId !== rosterRequestIdRef.current || expectedTeacherId !== currentTeacherIdRef.current) return;

            if (failedCount > 0 && failedCount === studentIds.length) {
                setExpectedStudentCount(studentIds.length);
                setFailedProfileCount(failedCount);
                setError('Could not load your students. Try Sync again.');
                return;
            }

            const loadedProfiles = profiles
                .filter((profile): profile is UserProfile => profile !== null)
                .sort(byNameAsc);

            setAssignments(teacherAssignments);
            setStudents(loadedProfiles);
            setExpectedStudentCount(studentIds.length);
            setFailedProfileCount(failedCount);

            if (failedCount > 0) {
                setError(`Could not load ${failedCount} student profile(s). Showing ${loadedProfiles.length} of ${studentIds.length}.`);
            }
            hasLoadedRef.current = true;
        } catch (loadError) {
            console.error('[useTeacherStudentRoster] Failed to load roster:', loadError);
            if (requestId !== rosterRequestIdRef.current || expectedTeacherId !== currentTeacherIdRef.current) return;
            setError('Could not load your students. Try Sync again.');
        } finally {
            if (requestId === rosterRequestIdRef.current && expectedTeacherId === currentTeacherIdRef.current) {
                setLoading(false);
                setRefreshing(false);
            }
        }

        await Promise.all([classesPromise, requestsPromise, donePromise]);
    }, [teacherId, reloadClasses, reloadRequests, reloadDoneState]);

    const setStudentsDone = useCallback(async (studentIds: string[], markAsDone: boolean) => {
        if (!teacherId) {
            throw new Error('No teacher account is signed in.');
        }

        const uniqueIds = Array.from(new Set(studentIds.filter(Boolean)));
        if (uniqueIds.length === 0) return;

        const write = doneWriteQueueRef.current
            .catch(() => undefined)
            .then(async () => {
                if (currentTeacherIdRef.current !== teacherId) return;
                doneRequestIdRef.current += 1;
                const nextMap: Record<string, number> = { ...doneStudentIdsRef.current };
                const now = Date.now();
                for (const id of uniqueIds) {
                    if (markAsDone) {
                        nextMap[id] = now;
                    } else {
                        delete nextMap[id];
                    }
                }

                if (typeof setTeacherDoneStudents === 'function') {
                    await setTeacherDoneStudents(teacherId, nextMap);
                }
                if (currentTeacherIdRef.current === teacherId) {
                    doneStudentIdsRef.current = nextMap;
                    setDoneStudentIds(nextMap);
                }
            });
        doneWriteQueueRef.current = write.then(() => undefined, () => undefined);
        await write;
    }, [teacherId]);

    useEffect(() => {
        hasLoadedRef.current = false;
        doneStudentIdsRef.current = {};
        setStudents([]);
        setAssignments([]);
        setClasses([]);
        setRequests([]);
        setDoneStudentIds({});
        setExpectedStudentCount(0);
        setFailedProfileCount(0);
        setError(null);
        setClassesError(null);
        setRequestsError(null);
        setLoading(Boolean(teacherId));
        void reload();

        return () => {
            rosterRequestIdRef.current += 1;
            classesRequestIdRef.current += 1;
            requestsRequestIdRef.current += 1;
            doneRequestIdRef.current += 1;
        };
    }, [reload, teacherId]);

    const assignmentsByStudent = useMemo(() => {
        const grouped: Record<string, StudentTeacherAssignment[]> = {};
        assignments.forEach((assignment) => {
            (grouped[assignment.studentId] ||= []).push(assignment);
        });
        return grouped;
    }, [assignments]);

    const classesByStudent = useMemo(() => {
        const grouped: Record<string, StudentClassTag[]> = {};
        classes.forEach((cls) => {
            if (cls.status === 'archived') return;
            const tag: StudentClassTag = {
                id: cls.id,
                name: cls.name,
                classCode: cls.classCode,
            };
            cls.studentIds.forEach((studentId) => {
                (grouped[studentId] ||= []).push(tag);
            });
        });
        return grouped;
    }, [classes]);

    const classOptions = useMemo<SelectOptionItem[]>(() => (
        classes
            .filter((cls) => cls.status === 'active')
            .map((cls) => ({
                value: cls.id,
                label: `${cls.name} (${cls.classCode})`,
            }))
    ), [classes]);

    const classesWithPendingJoins = useMemo(
        () => classes.filter((cls) => cls.status === 'active' && (cls.pendingRequestCount || 0) > 0),
        [classes]
    );

    const totalPendingClassJoins = useMemo(
        () => classesWithPendingJoins.reduce((sum, cls) => sum + (cls.pendingRequestCount || 0), 0),
        [classesWithPendingJoins]
    );

    const pendingRequestCount = useMemo(
        () => requests.filter((req) => req.status === 'pending').length,
        [requests]
    );

    const newLast30DaysCount = useMemo(() => {
        const cutoff = Date.now() - THIRTY_DAYS_MS;
        const recentIds = new Set<string>();
        assignments.forEach((assignment) => {
            if (
                assignment.status === 'active' &&
                typeof assignment.assignedAt === 'number' &&
                assignment.assignedAt >= cutoff
            ) {
                recentIds.add(assignment.studentId);
            }
        });
        return recentIds.size;
    }, [assignments]);

    const verifiedStudentCount = students.length;
    const isPartial = failedProfileCount > 0 && verifiedStudentCount < expectedStudentCount;

    return {
        students,
        assignments,
        assignmentsByStudent,
        classes,
        classOptions,
        classesByStudent,
        classesWithPendingJoins,
        totalPendingClassJoins,
        requests,
        pendingRequestCount,
        expectedStudentCount,
        verifiedStudentCount,
        isPartial,
        newLast30DaysCount,
        doneStudentIds,
        loading,
        refreshing,
        error,
        classesError,
        requestsError,
        reload,
        reloadClasses,
        reloadRequests,
        setStudentsDone,
    };
}
