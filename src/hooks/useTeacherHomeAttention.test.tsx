import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HomeworkAssignment } from '../types/homework.types';
import type { WritingSubmission } from '../types/ielts-writing.types';

const mockGetTeacherWritingSummary = vi.fn();
const mockGetHomeworkByTeacher = vi.fn();

vi.mock('../services/writingSubmissionService', () => ({
    getTeacherWritingSummary: (...args: unknown[]) => mockGetTeacherWritingSummary(...args),
}));

vi.mock('../services/homeworkManager', () => ({
    getHomeworkByTeacher: (...args: unknown[]) => mockGetHomeworkByTeacher(...args),
}));

import { useTeacherHomeAttention } from './useTeacherHomeAttention';

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe('useTeacherHomeAttention', () => {
    it('clears prior teacher writing, writingOverview, and homework state when teacherId becomes empty', async () => {
        const pendingSub = { id: 'sub-1', studentId: 's1', status: 'submitted' } as unknown as WritingSubmission;
        const ownedHw = { id: 'hw-1', createdBy: 'teacher-1', status: 'active' } as unknown as HomeworkAssignment;

        mockGetTeacherWritingSummary.mockResolvedValue({
            success: true,
            data: {
                pending: [pendingSub],
                gradedCount: 3,
                totalCount: 4,
                activityEntries: [{ studentId: 's1', submittedAt: 1000 }],
            },
        });
        mockGetHomeworkByTeacher.mockResolvedValue([ownedHw]);

        const { result, rerender } = renderHook(
            ({ teacherId }: { teacherId: string }) => useTeacherHomeAttention(teacherId, 0),
            { initialProps: { teacherId: 'teacher-1' } },
        );

        await waitFor(() => {
            expect(result.current.writing.status).toBe('ready');
            expect(result.current.homework.status).toBe('ready');
        });
        expect(result.current.writing.rows).toHaveLength(1);
        expect(result.current.writingOverview.gradedCount).toBe(3);
        expect(result.current.writingOverview.totalCount).toBe(4);
        expect(result.current.homework.rows).toHaveLength(1);

        // Auth clears on logout/account switch -> must wipe prior teacher's data immediately
        rerender({ teacherId: '' });

        await waitFor(() => {
            expect(result.current.writing.rows).toHaveLength(0);
            expect(result.current.writingOverview.gradedCount).toBe(0);
            expect(result.current.writingOverview.totalCount).toBe(0);
            expect(result.current.writingOverview.activityEntries).toHaveLength(0);
            expect(result.current.homework.rows).toHaveLength(0);
        });
    });
});
