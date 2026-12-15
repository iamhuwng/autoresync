import { describe, expect, it } from 'vitest';
import {
    buildDecisionInboxItems,
    buildFanScheduleCards,
    formatRecentResultScore,
    formatRelativeAge,
} from './teacherHomeModel';

describe('teacherHomeModel', () => {
    it('formats relative wait ages accurately', () => {
        const now = 1_765_800_000_000;
        expect(formatRelativeAge(now - 30_000, now)).toBe('just now');
        expect(formatRelativeAge(now - 14 * 60_000, now)).toBe('14m ago');
        expect(formatRelativeAge(now - 3 * 3_600_000, now)).toBe('3h ago');
        expect(formatRelativeAge(now - 26 * 3_600_000, now)).toBe('1 day');
        expect(formatRelativeAge(now - 74 * 3_600_000, now)).toBe('3 days');
    });

    it('prioritizes selected day events/deadlines in Fanning Schedule Deck and fills up to 3 upcoming cards', () => {
        const nowMs = new Date('2026-12-15T10:00:00+07:00').getTime();
        const occurrences = [
            {
                occurrenceId: 'ev-1__2026-12-16',
                eventId: 'ev-1',
                teacherId: 't1',
                title: 'Small Kids — Speaking',
                localDate: '2026-12-16',
                startMinute: 1110,
                durationMinutes: 90,
                startAtMs: new Date('2026-12-16T18:30:00+07:00').getTime(),
                endAtMs: new Date('2026-12-16T20:00:00+07:00').getTime(),
                target: { kind: 'class' as const, id: 'cls-1', label: 'Small Kids' },
                isPast: false,
            },
            {
                occurrenceId: 'ev-2__2026-12-18',
                eventId: 'ev-2',
                teacherId: 't1',
                title: 'IELTS Writing Workshop',
                localDate: '2026-12-18',
                startMinute: 1140,
                durationMinutes: 90,
                startAtMs: new Date('2026-12-18T19:00:00+07:00').getTime(),
                endAtMs: new Date('2026-12-18T20:30:00+07:00').getTime(),
                target: { kind: 'private' as const },
                isPast: false,
            },
        ];

        const deadlines = [
            {
                homeworkId: 'hw-1',
                title: 'Grade 10 Unit 4 Practice 1',
                dueDateMs: new Date('2026-12-15T23:59:00+07:00').getTime(),
                localDate: '2026-12-15',
                dueTimeLabel: '23:59',
                targetLabel: 'Small Kids',
                isOverdue: false,
            },
        ];

        const cards = buildFanScheduleCards({
            selectedDay: '2026-12-16',
            todayKey: '2026-12-15',
            nowMs,
            occurrences,
            eventsById: new Map(),
            deadlines,
            homeworkRows: [
                {
                    id: 'hw-1',
                    title: 'Grade 10 Unit 4 Practice 1',
                    stats: { totalAssigned: 3, submitted: 2 },
                } as any,
            ],
            classes: [
                {
                    id: 'cls-1',
                    name: 'Small Kids',
                    classCode: 'DEG8PE',
                    status: 'active',
                    studentIds: ['s1', 's2', 's3'],
                    pendingRequestCount: 0,
                    createdAt: 1,
                    studentCount: 3,
                    activeAssignments: 1,
                    completedAssignments: 0,
                },
            ],
        });

        expect(cards).toHaveLength(3);
        // Selected day (Dec 16) card is first!
        expect(cards[0].title).toBe('Small Kids — Speaking');
        expect(cards[0].primaryAction).toEqual({
            kind: 'openClass',
            label: 'Open Class →',
            classId: 'cls-1',
        });
        expect(cards[0].secondaryAction?.kind).toBe('editEvent');
        // Next upcoming card (Dec 18) and remaining deadline (Dec 15) fill the stack
        expect(cards.map((c) => c.id)).toEqual([
            'occ:ev-1__2026-12-16',
            'occ:ev-2__2026-12-18',
            'hw:hw-1',
        ]);
    });

    it('builds Decision Inbox items strictly from live join requests, ungraded essays, and overdue homework', () => {
        const nowMs = new Date('2026-12-15T18:00:00+07:00').getTime();
        const items = buildDecisionInboxItems({
            writingRows: [
                {
                    id: 'sub-old',
                    markingStatus: 'pending-review',
                    submittedAt: nowMs - 3 * 86_400_000,
                    studentName: 'Minh',
                    testMeta: { testTitle: 'IELTS Task 2' },
                    context: { classId: 'cls-1', className: 'Small Kids' },
                } as any,
                {
                    id: 'sub-newer',
                    markingStatus: 'pending-review',
                    submittedAt: nowMs - 86_400_000,
                    studentName: 'Lan',
                    testMeta: { testTitle: 'IELTS Task 1' },
                    context: {},
                } as any,
                {
                    id: 'sub-third',
                    markingStatus: 'pending-review',
                    submittedAt: nowMs - 3_600_000,
                    studentName: 'An',
                    testMeta: { testTitle: 'Task 2 Extra' },
                    context: {},
                } as any,
            ],
            homeworkRows: [
                {
                    id: 'hw-overdue',
                    createdBy: 't1',
                    title: 'Reading Lesson 6',
                    status: 'active',
                    archived: false,
                    target: { type: 'class', classId: 'cls-2', className: 'DD-IELTS-1' },
                    scheduling: { dueDate: nowMs - 2 * 86_400_000 },
                    stats: { totalAssigned: 5, submitted: 0 },
                } as any,
            ],
            classes: [
                {
                    id: 'cls-1',
                    name: 'Small Kids',
                    classCode: 'DEG8PE',
                    status: 'active',
                    studentIds: ['s1', 's2', 's3'],
                    pendingRequestCount: 1,
                    createdAt: 1,
                    studentCount: 3,
                    activeAssignments: 0,
                    completedAssignments: 0,
                },
            ],
            pendingJoinRequests: [
                {
                    id: 'cls-1:stu-9',
                    classId: 'cls-1',
                    className: 'Small Kids',
                    classCode: 'DEG8PE',
                    studentId: 'stu-9',
                    studentName: 'Ph Mai Ng',
                    joinedAt: nowMs - 14 * 60_000,
                    seatsRemaining: 2,
                },
            ],
            pendingRequestsLoaded: true,
            nowMs,
        });

        expect(items.map((i) => i.kind)).toEqual(['join-request', 'writing', 'writing', 'homework']);
        expect(items[0].title).toBe('Ph Mai Ng requested to join Small Kids');
        expect(items[0].subtitle).toContain('2 seats left');
        expect(items[1].title).toBe('Minh · IELTS Task 2');
        expect(items[1].subtitle).toContain('1 other waiting');
        expect(items[3].title).toBe('DD-IELTS-1 · Reading Lesson 6 (0/5)');
    });

    it('formats recent result scores across band, THCS 10-scale, raw score, and percentage', () => {
        expect(formatRecentResultScore({ bandScore: 7.5 } as any)).toBe('Band 7.5');
        expect(formatRecentResultScore({ bandScore: 0, thcsData: { scaledScore: 8.5 } } as any)).toBe('8.5/10');
        expect(formatRecentResultScore({ bandScore: 0, totalScore: 34, maxScore: 40 } as any)).toBe('34/40');
        expect(formatRecentResultScore({ bandScore: 0, totalScore: 0, maxScore: 0, percentage: 88.4 } as any)).toBe('88%');
    });
});
