import { describe, expect, it } from 'vitest';
import { buildHomeAttentionItems } from './teacherHomeAttention';
import type { HomeworkAssignment } from '../types/homework.types';
import type { TeacherClassWithMembers } from './classManager';

describe('Home Attention lifecycle selection', () => {
    it('does not infer missing students from counters, include archived/closed/draft work, or use future deadlines', () => {
        const homework = [
            { id: 'open', title: 'Open homework', status: 'active', scheduling: { dueDate: 90 }, stats: { submitted: 0, totalAssigned: 1 } },
            { id: 'inconsistent', status: 'active', scheduling: { dueDate: 90 }, stats: { submitted: 7, totalAssigned: 1 } },
            { id: 'complete', status: 'active', scheduling: { dueDate: 90 }, stats: { submitted: 1, totalAssigned: 1 } },
            { id: 'closed', status: 'closed', scheduling: { dueDate: 50 } },
            { id: 'draft', status: 'draft', scheduling: { dueDate: 50 } },
            { id: 'archive', status: 'active', archived: true, scheduling: { dueDate: 50 } },
            { id: 'future', status: 'active', scheduling: { dueDate: 150 } },
        ] as HomeworkAssignment[];
        const rows = buildHomeAttentionItems([], homework, [], 100);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ title: '1 assignment to inspect', params: { homeworkId: 'open' } });
        expect(rows[0].title).not.toContain('student');
    });

    it('counts only active class requests and selects the class with the largest queue', () => {
        const classes = [
            { id: 'a', name: 'A', status: 'active', pendingRequestCount: 1 },
            { id: 'b', name: 'B', status: 'active', pendingRequestCount: 3 },
            { id: 'c', name: 'Archived', status: 'archived', pendingRequestCount: 10 },
        ] as TeacherClassWithMembers[];
        expect(buildHomeAttentionItems([], [], classes, 100)).toEqual([expect.objectContaining({
            title: '4 class join requests', context: 'B · +1 more classes', params: { classId: 'b' },
        })]);
    });
});
