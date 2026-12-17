import { describe, expect, it } from 'vitest';
import {
    buildDecisionInboxItems,
    buildDeskDayAgenda,
    buildFanScheduleCards,
    buildTeacherHomeStats,
    formatDeskDuration,
    formatOrdinalDay,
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

    it('formats ordinal days cleanly across 1st/2nd/3rd/11th-13th/21st/31st boundaries', () => {
        expect(formatOrdinalDay(1)).toBe('1st');
        expect(formatOrdinalDay(2)).toBe('2nd');
        expect(formatOrdinalDay(3)).toBe('3rd');
        expect(formatOrdinalDay(4)).toBe('4th');
        expect(formatOrdinalDay(11)).toBe('11th');
        expect(formatOrdinalDay(12)).toBe('12th');
        expect(formatOrdinalDay(13)).toBe('13th');
        expect(formatOrdinalDay(17)).toBe('17th');
        expect(formatOrdinalDay(21)).toBe('21st');
        expect(formatOrdinalDay(22)).toBe('22nd');
        expect(formatOrdinalDay(23)).toBe('23rd');
        expect(formatOrdinalDay(31)).toBe('31st');
    });

    it('builds chronological DeskDayAgenda entries with editorial heading, semantic dots, and overdue fallback', () => {
        const nowMs = new Date('2026-12-17T08:00:00+07:00').getTime();
        const occurrences = [
            {
                occurrenceId: 'ev-speaking__2026-12-17',
                eventId: 'ev-speaking',
                teacherId: 't1',
                title: 'Speaking practice',
                localDate: '2026-12-17',
                startMinute: 1170,
                durationMinutes: 60,
                startAtMs: new Date('2026-12-17T19:30:00+07:00').getTime(),
                endAtMs: new Date('2026-12-17T20:30:00+07:00').getTime(),
                target: { kind: 'private' as const },
                isPast: false,
            },
            {
                occurrenceId: 'ev-reading__2026-12-17',
                eventId: 'ev-reading',
                teacherId: 't1',
                title: 'IELTS Reading class',
                localDate: '2026-12-17',
                startMinute: 540,
                durationMinutes: 90,
                startAtMs: new Date('2026-12-17T09:00:00+07:00').getTime(),
                endAtMs: new Date('2026-12-17T10:30:00+07:00').getTime(),
                target: { kind: 'class' as const, id: 'cls-1', label: 'IELTS 6.5' },
                isPast: false,
            },
        ];

        const deadlines = [
            {
                homeworkId: 'hw-writing',
                title: 'Review writing assignments',
                dueDateMs: new Date('2026-12-17T14:00:00+07:00').getTime(),
                localDate: '2026-12-17',
                dueTimeLabel: '14:00',
                targetLabel: 'IELTS 6.5',
                isOverdue: false,
            },
            {
                homeworkId: 'hw-overdue',
                title: 'Overdue Midterm',
                dueDateMs: new Date('2026-12-14T12:00:00+07:00').getTime(),
                localDate: '2026-12-14',
                dueTimeLabel: '12:00',
                targetLabel: 'Grade 9',
                isOverdue: true,
            },
        ];

        const populated = buildDeskDayAgenda({
            selectedDay: '2026-12-17',
            todayKey: '2026-12-17',
            nowMs,
            occurrences,
            deadlines,
            homeworkRows: [],
            classes: [],
        });

        expect(populated.dayNumber).toBe(17);
        expect(populated.ordinalHeading).toBe('NOTES FOR THE 17TH');
        expect(populated.selectedDayCount).toBe(3);
        expect(populated.isShowingFallback).toBe(false);
        expect(populated.entries.map((entry) => `${entry.dotTone}:${entry.timeLabel}:${entry.title}`)).toEqual([
            'sage:09:00:IELTS Reading class',
            'amber:14:00:Review writing assignments',
            'slate:19:30:Speaking practice',
        ]);

        const emptySelected = buildDeskDayAgenda({
            selectedDay: '2026-12-20',
            todayKey: '2026-12-17',
            nowMs,
            occurrences,
            deadlines,
            homeworkRows: [],
            classes: [],
        });

        expect(emptySelected.ordinalHeading).toBe('NOTES FOR THE 20TH');
        expect(emptySelected.selectedDayCount).toBe(0);
        expect(emptySelected.overdueCount).toBe(1);
        expect(emptySelected.isShowingFallback).toBe(true);
        expect(emptySelected.fallbackLabel).toBe('Overdue deadlines');
        expect(emptySelected.entries[0]?.dotTone).toBe('terra');
        expect(emptySelected.entries[0]?.timeLabel).toBe('Overdue · Dec 14');

        const pastEmpty = buildDeskDayAgenda({
            selectedDay: '2026-12-10',
            todayKey: '2026-12-17',
            nowMs,
            occurrences: [],
            deadlines: [],
            homeworkRows: [],
            classes: [],
        });

        expect(pastEmpty.ordinalHeading).toBe('NOTES FOR THE 10TH');
        expect(pastEmpty.selectedDayCount).toBe(0);
        expect(pastEmpty.entries).toHaveLength(0);
    });

    it('formats foreground desk durations and computes period-scoped TeacherHomeStats', () => {
        expect(formatDeskDuration(0)).toBe('0m');
        expect(formatDeskDuration(40)).toBe('<1m');
        expect(formatDeskDuration(15 * 60)).toBe('15m');
        expect(formatDeskDuration(120 * 60)).toBe('2h');
        expect(formatDeskDuration(95 * 60)).toBe('1h 35m');

        const classes = [
            {
                id: 'cls-1',
                name: 'IELTS 6.5',
                classCode: 'ABC123',
                status: 'active' as const,
                studentIds: ['stu-1', 'stu-2', 'stu-3'],
                pendingRequestCount: 0,
                createdAt: 1,
                studentCount: 3,
                activeAssignments: 1,
                completedAssignments: 0,
                studentActivity: [
                    { uid: 'stu-1', isOnline: true, lastActiveAt: new Date('2026-12-17T09:00:00+07:00').getTime() },
                    { uid: 'stu-2', isOnline: false, lastActiveAt: new Date('2026-12-03T10:00:00+07:00').getTime() },
                    { uid: 'stu-3', isOnline: false, lastActiveAt: new Date('2026-11-20T10:00:00+07:00').getTime() },
                ],
            },
        ];

        const homeworkRows = [
            {
                id: 'hw-week',
                status: 'active',
                archived: false,
                createdAt: new Date('2026-12-15T10:00:00+07:00').getTime(),
                scheduling: { availableFrom: new Date('2026-12-15T10:00:00+07:00').getTime() },
                stats: { submitted: 3, totalAssigned: 4 },
            } as any,
            {
                id: 'hw-month',
                status: 'active',
                archived: false,
                createdAt: new Date('2026-12-02T10:00:00+07:00').getTime(),
                scheduling: { availableFrom: new Date('2026-12-02T10:00:00+07:00').getTime() },
                stats: { submitted: 1, totalAssigned: 4 },
            } as any,
            {
                id: 'hw-archived',
                status: 'closed',
                archived: true,
                createdAt: new Date('2026-12-16T10:00:00+07:00').getTime(),
            } as any,
        ];

        const weekStats = buildTeacherHomeStats({
            period: 'week',
            todayKey: '2026-12-17',
            writingGradedCount: 6,
            writingTotalCount: 10,
            writingPendingCount: 4,
            speakingGradedCount: 3,
            speakingTotalCount: 4,
            speakingPendingCount: 1,
            writingActivity: [],
            resultActivity: [
                { studentId: 'stu-3', timestampMs: new Date('2026-12-16T11:00:00+07:00').getTime() },
            ],
            homeworkRows,
            classes,
            todaySeconds: 2700,
            weekSeconds: 5400,
            monthSeconds: 14_400,
        });

        expect(weekStats.writing).toEqual({ gradedCount: 6, totalCount: 10, pendingCount: 4, percent: 60 });
        expect(weekStats.speaking).toEqual({ gradedCount: 3, totalCount: 4, pendingCount: 1, percent: 75 });
        expect(weekStats.homework).toEqual({
            assignedInPeriod: 1,
            activeTotal: 2,
            submittedCount: 4,
            assignedSlotsCount: 8,
            submissionPercent: 50,
        });
        // stu-1 (online) + stu-3 (submitted result Dec 16) = 2 active of 3 enrolled this week
        expect(weekStats.students).toEqual({ activeInPeriod: 2, onlineNow: 1, totalUnique: 3, percent: 67 });
        expect(weekStats.onlineTime.formattedToday).toBe('45m');
        expect(weekStats.onlineTime.formattedPeriod).toBe('1h 30m');

        const monthStats = buildTeacherHomeStats({
            period: 'month',
            todayKey: '2026-12-17',
            writingGradedCount: 6,
            writingTotalCount: 10,
            writingPendingCount: 4,
            writingActivity: [],
            resultActivity: [
                { studentId: 'stu-3', timestampMs: new Date('2026-12-16T11:00:00+07:00').getTime() },
            ],
            homeworkRows,
            classes,
            todaySeconds: 2700,
            weekSeconds: 5400,
            monthSeconds: 14_400,
        });

        expect(monthStats.homework).toEqual({
            assignedInPeriod: 2,
            activeTotal: 2,
            submittedCount: 4,
            assignedSlotsCount: 8,
            submissionPercent: 50,
        });
        // All 3 students active in December (stu-2 lastActiveAt Dec 3)
        expect(monthStats.students).toEqual({ activeInPeriod: 3, onlineNow: 1, totalUnique: 3, percent: 100 });
        expect(monthStats.onlineTime.formattedPeriod).toBe('4h');
    });

    it('routes class-owned schedule cards to class schedule/attendance and excludes completed term classes from active workload counts while keeping pending grading', () => {
        const nowMs = new Date('2026-12-17T10:00:00+07:00').getTime();
        const classOwnedUpcoming = {
            occurrenceId: 'cls_1_slot1__2026-12-18',
            eventId: 'cls_1_slot1',
            teacherId: 't1',
            title: 'IELTS 6.5',
            localDate: '2026-12-18',
            startMinute: 1080,
            durationMinutes: 90,
            startAtMs: new Date('2026-12-18T18:00:00+07:00').getTime(),
            endAtMs: new Date('2026-12-18T19:30:00+07:00').getTime(),
            target: { kind: 'class' as const, id: 'cls-active', label: 'IELTS 6.5' },
            isPast: false,
            classSchedule: { classId: 'cls-active', slotId: 'slot-1', occurrenceKind: 'regular' as const },
        };
        const classOwnedPast = {
            ...classOwnedUpcoming,
            occurrenceId: 'cls_1_slot1__2026-12-16',
            localDate: '2026-12-16',
            startAtMs: new Date('2026-12-16T18:00:00+07:00').getTime(),
            endAtMs: new Date('2026-12-16T19:30:00+07:00').getTime(),
            isPast: true,
        };

        const cards = buildFanScheduleCards({
            selectedDay: '2026-12-18',
            todayKey: '2026-12-17',
            nowMs,
            occurrences: [classOwnedUpcoming, classOwnedPast],
            eventsById: new Map(),
            deadlines: [],
            homeworkRows: [],
            classes: [],
        });

        expect(cards[0].secondaryAction).toEqual({
            kind: 'openClassSchedule',
            label: 'Manage in class →',
            classId: 'cls-active',
            occurrenceId: classOwnedUpcoming.occurrenceId,
            view: 'timetable',
        });

        const pastAgenda = buildDeskDayAgenda({
            selectedDay: '2026-12-16',
            todayKey: '2026-12-17',
            nowMs,
            occurrences: [classOwnedPast],
            deadlines: [],
            homeworkRows: [],
            classes: [],
        });
        expect(pastAgenda.entries[0]?.secondaryAction).toEqual({
            kind: 'openClassSchedule',
            label: 'Take attendance →',
            classId: 'cls-active',
            occurrenceId: classOwnedPast.occurrenceId,
            view: 'roll-call',
        });

        const expiredTermClass = {
            id: 'cls-ended',
            name: 'Autumn IELTS',
            classCode: 'END123',
            status: 'active' as const,
            term: {
                startDate: '2026-09-01',
                endDate: '2026-12-10',
                endAtMs: new Date('2026-12-10T23:59:59.999+07:00').getTime(),
                plannedSessionCount: 30,
            },
            studentIds: ['stu-ended'],
            pendingRequestCount: 2,
            createdAt: 1,
            studentCount: 1,
            activeAssignments: 0,
            completedAssignments: 1,
        };

        const activeClass = {
            id: 'cls-active',
            name: 'Winter IELTS',
            classCode: 'WIN123',
            status: 'active' as const,
            studentIds: ['stu-active'],
            pendingRequestCount: 0,
            createdAt: 1,
            studentCount: 1,
            activeAssignments: 1,
            completedAssignments: 0,
        };

        // Active workload excludes expired-term class students
        const stats = buildTeacherHomeStats({
            period: 'week',
            todayKey: '2026-12-17',
            writingGradedCount: 0,
            writingTotalCount: 1,
            writingPendingCount: 1,
            writingActivity: [],
            resultActivity: [],
            homeworkRows: [],
            classes: [activeClass, expiredTermClass],
            todaySeconds: 0,
            weekSeconds: 0,
            monthSeconds: 0,
            nowMs,
        });
        expect(stats.students.totalUnique).toBe(1);

        // Decision Inbox excludes join-request summary for expired-term class,
        // while keeping pending writing submissions from that completed class!
        const inbox = buildDecisionInboxItems({
            writingRows: [
                {
                    id: 'sub-from-completed',
                    markingStatus: 'pending-review',
                    submittedAt: nowMs - 3_600_000,
                    studentName: 'Minh',
                    testMeta: { testTitle: 'Final Essay' },
                    context: { classId: 'cls-ended', className: 'Autumn IELTS' },
                } as any,
            ],
            homeworkRows: [],
            classes: [activeClass, expiredTermClass],
            pendingJoinRequests: [],
            pendingRequestsLoaded: true,
            nowMs,
        });
        expect(inbox.map((item) => item.kind)).toEqual(['writing']);
        expect(inbox[0]?.subtitle).toContain('Autumn IELTS');
    });
});
