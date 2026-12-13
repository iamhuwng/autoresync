import { useEffect, useState } from 'react';
import { getPendingSubmissions } from '../services/writingSubmissionService';
import { getHomeworkByTeacher } from '../services/homeworkManager';
import type { WritingSubmission } from '../types/ielts-writing.types';
import type { HomeworkAssignment } from '../types/homework.types';

type ReadState<T> = { status: 'loading' | 'ready' | 'error'; rows: T[] };

/** Read-only Home summaries. Do not use useHomeworkList: visiting Home must not auto-purge homework. */
export function useTeacherHomeAttention(teacherId: string, request: number) {
    const [writing, setWriting] = useState<ReadState<WritingSubmission>>({ status: teacherId ? 'loading' : 'ready', rows: [] });
    const [homework, setHomework] = useState<ReadState<HomeworkAssignment>>({ status: teacherId ? 'loading' : 'ready', rows: [] });
    useEffect(() => {
        let current = true;
        if (!teacherId) return;
        setWriting({ status: 'loading', rows: [] });
        setHomework({ status: 'loading', rows: [] });
        void getPendingSubmissions(teacherId).then(result => {
            if (current) setWriting(result.success ? { status: 'ready', rows: result.data ?? [] } : { status: 'error', rows: [] });
        }).catch(() => { if (current) setWriting({ status: 'error', rows: [] }); });
        void getHomeworkByTeacher(teacherId).then(rows => {
            if (current) setHomework({ status: 'ready', rows: rows.filter(row => row.createdBy === teacherId) });
        }).catch(() => { if (current) setHomework({ status: 'error', rows: [] }); });
        return () => { current = false; };
    }, [teacherId, request]);
    return { writing, homework };
}
