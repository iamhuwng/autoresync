import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './useAuth';
import { getStudentClasses, subscribeToStudentClasses } from '../services/classManager';
import { useStudentHomeworkList, type StudentHomeworkItem } from './useHomeworkSubmission';
import type { ClassSummary } from '../types/class.types';

export interface StudentShellData {
    enrolledClasses: ClassSummary[];
    homeworkItems: StudentHomeworkItem[];
    notStarted: StudentHomeworkItem[];
    inProgress: StudentHomeworkItem[];
    completed: StudentHomeworkItem[];
    overdue: StudentHomeworkItem[];
    sortedAssignments: StudentHomeworkItem[];
    isHomeworkLoading: boolean;
    homeworkError: string | null;
    isClassesLoading: boolean;
    refreshClasses: () => Promise<void>;
    refreshHomeworkData: () => Promise<void>;
}

interface UseStudentShellDataOptions {
    enabled?: boolean;
}

export function useStudentShellData(options: UseStudentShellDataOptions = {}): StudentShellData {
    const enabled = options.enabled ?? true;
    const { user } = useAuth();
    const [enrolledClasses, setEnrolledClasses] = useState<ClassSummary[]>([]);
    const [isClassesLoading, setIsClassesLoading] = useState(enabled && Boolean(user?.uid));
    const membershipProjectionSignatureRef = useRef<string | null>(null);
    const [classesOwnerStudentId, setClassesOwnerStudentId] = useState<string | null>(null);
    const {
        homeworkItems = [],
        isLoading: isHomeworkLoading,
        error: homeworkError,
        refreshData: refreshHomeworkData,
        notStarted = [],
        inProgress = [],
        completed = [],
        overdue = [],
    } = useStudentHomeworkList(user?.uid || '', {
        enabled: enabled && Boolean(user?.uid) && classesOwnerStudentId === user?.uid,
        studentClasses: enrolledClasses,
    });

    const refreshClasses = useCallback(async () => {
        if (!enabled || !user?.uid) {
            setEnrolledClasses([]);
            setClassesOwnerStudentId(null);
            setIsClassesLoading(false);
            return;
        }

        const studentId = user.uid;
        setIsClassesLoading(true);
        try {
            const classes = await getStudentClasses(studentId);
            setEnrolledClasses(classes || []);
        } catch (error) {
            console.error('Error loading student shell classes:', error);
            setEnrolledClasses([]);
        } finally {
            setClassesOwnerStudentId(studentId);
            setIsClassesLoading(false);
        }
    }, [enabled, user?.uid]);

    useEffect(() => {
        if (enabled) {
            void refreshClasses();
            return;
        }

        setEnrolledClasses([]);
        setClassesOwnerStudentId(null);
        setIsClassesLoading(false);
    }, [enabled, refreshClasses]);

    useEffect(() => {
        if (!enabled || !user?.uid) {
            membershipProjectionSignatureRef.current = null;
            return;
        }

        const unsubscribe = subscribeToStudentClasses(user.uid, (memberships) => {
            const nextSignature = Object.entries(memberships || {})
                .sort(([leftId], [rightId]) => leftId.localeCompare(rightId))
                .map(([classId, membership]) => {
                    const status =
                        typeof membership === 'object' && membership !== null && 'status' in membership
                            ? membership.status ?? 'unknown'
                            : 'unknown';
                    return `${classId}:${status}`;
                })
                .join('|');

            const previousSignature = membershipProjectionSignatureRef.current;
            membershipProjectionSignatureRef.current = nextSignature;

            if (previousSignature === null || previousSignature === nextSignature) {
                return;
            }

            void refreshClasses();
        });

        return () => {
            membershipProjectionSignatureRef.current = null;
            unsubscribe();
        };
    }, [enabled, refreshClasses, user?.uid]);

    const sortedAssignments = useMemo(
        () =>
            [...notStarted, ...inProgress, ...overdue].sort(
                (left, right) =>
                    (left.homework?.scheduling?.dueDate || Number.POSITIVE_INFINITY)
                    - (right.homework?.scheduling?.dueDate || Number.POSITIVE_INFINITY),
            ),
        [inProgress, notStarted, overdue],
    );
    const isHomeworkOwnerPending = Boolean(
        enabled
        && user?.uid
        && classesOwnerStudentId !== user.uid,
    );

    return {
        enrolledClasses,
        homeworkItems,
        notStarted,
        inProgress,
        completed,
        overdue,
        sortedAssignments,
        isHomeworkLoading: isHomeworkOwnerPending || isHomeworkLoading,
        homeworkError,
        isClassesLoading,
        refreshClasses,
        refreshHomeworkData,
    };
}
