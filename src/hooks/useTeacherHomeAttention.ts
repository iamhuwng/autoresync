import { useEffect, useState } from 'react';
import { getTeacherWritingSummary } from '../services/writingSubmissionService';
import { getHomeworkByTeacher } from '../services/homeworkManager';
import type { WritingSubmission } from '../types/ielts-writing.types';
import type { HomeworkAssignment } from '../types/homework.types';

type ReadState<T> = { status: 'loading' | 'ready' | 'error'; rows: T[] };

export interface WritingOverviewState {
    readonly status: 'loading' | 'ready' | 'error';
    readonly gradedCount: number;
    readonly totalCount: number;
    readonly activityEntries: readonly { readonly studentId: string; readonly submittedAt: number }[];
}

/** Read-only Home summaries. Do not use useHomeworkList: visiting Home must not auto-purge homework. */
export function useTeacherHomeAttention(teacherId: string, request: number) {
    const [writing, setWriting] = useState<ReadState<WritingSubmission>>({ status: teacherId ? 'loading' : 'ready', rows: [] });
    const [writingOverview, setWritingOverview] = useState<WritingOverviewState>({
        status: teacherId ? 'loading' : 'ready',
        gradedCount: 0,
        totalCount: 0,
        activityEntries: [],
    });
    const [homework, setHomework] = useState<ReadState<HomeworkAssignment>>({ status: teacherId ? 'loading' : 'ready', rows: [] });

    useEffect(() => {
        let current = true;
        if (!teacherId) {
            setWriting({ status: 'ready', rows: [] });
            setWritingOverview({ status: 'ready', gradedCount: 0, totalCount: 0, activityEntries: [] });
            setHomework({ status: 'ready', rows: [] });
            return;
        }
        setWriting({ status: 'loading', rows: [] });
        setWritingOverview({ status: 'loading', gradedCount: 0, totalCount: 0, activityEntries: [] });
        setHomework({ status: 'loading', rows: [] });

        void getTeacherWritingSummary(teacherId).then(result => {
            if (!current) return;
            if (result.success && result.data) {
                setWriting({ status: 'ready', rows: result.data.pending });
                setWritingOverview({
                    status: 'ready',
                    gradedCount: result.data.gradedCount,
                    totalCount: result.data.totalCount,
                    activityEntries: result.data.activityEntries,
                });
            } else {
                setWriting({ status: 'error', rows: [] });
                setWritingOverview({ status: 'error', gradedCount: 0, totalCount: 0, activityEntries: [] });
            }
        }).catch(() => {
            if (!current) return;
            setWriting({ status: 'error', rows: [] });
            setWritingOverview({ status: 'error', gradedCount: 0, totalCount: 0, activityEntries: [] });
        });

        void getHomeworkByTeacher(teacherId).then(rows => {
            if (current) setHomework({ status: 'ready', rows: rows.filter(row => row.createdBy === teacherId) });
        }).catch(() => { if (current) setHomework({ status: 'error', rows: [] }); });
        return () => { current = false; };
    }, [teacherId, request]);

    return { writing, writingOverview, homework };
}
