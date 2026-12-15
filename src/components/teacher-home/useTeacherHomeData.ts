import { useEffect, useMemo, useState } from 'react';
import { getClass, type TeacherClassWithMembers } from '../../services/classManager';
import { getTeacherResults, type TestResultRecord } from '../../services/testResults.service';
import type { PendingClassJoinRequest } from './teacherHomeModel';

export interface RecentResultsState {
    readonly status: 'loading' | 'ready' | 'error';
    readonly rows: readonly TestResultRecord[];
    readonly totalCount: number;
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
                .filter((row) => row.status === 'active' && row.pendingRequestCount > 0)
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
                if (cls.status !== 'active') return;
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
export function useTeacherRecentResults(teacherId: string, requestSeq: number): RecentResultsState {
    const [state, setState] = useState<RecentResultsState>(() => ({
        status: teacherId ? 'loading' : 'ready',
        rows: [],
        totalCount: 0,
    }));

    useEffect(() => {
        let current = true;
        if (!teacherId) {
            setState({ status: 'ready', rows: [], totalCount: 0 });
            return () => {
                current = false;
            };
        }

        setState({ status: 'loading', rows: [], totalCount: 0 });

        void getTeacherResults(teacherId)
            .then((rows) => {
                if (!current) return;
                const sorted = [...rows].sort(
                    (a, b) => (b.submittedAt || b.createdAt || 0) - (a.submittedAt || a.createdAt || 0),
                );
                setState({
                    status: 'ready',
                    rows: sorted.slice(0, MAX_RECENT_RESULTS),
                    totalCount: sorted.length,
                });
            })
            .catch(() => {
                if (!current) return;
                // Fail closed: clear cached rows on permission denied or read error.
                setState({ status: 'error', rows: [], totalCount: 0 });
            });

        return () => {
            current = false;
        };
    }, [teacherId, requestSeq]);

    return state;
}
