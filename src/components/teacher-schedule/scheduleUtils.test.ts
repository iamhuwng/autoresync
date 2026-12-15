import { describe, expect, it } from 'vitest';
import type { HomeworkAssignment } from '../../types/homework.types';
import type { TeacherScheduleOccurrence } from '../../services/teacherSchedule.service';
import {
    buildVietnamMonthGrid,
    extractHomeScheduleDeadlines,
    extractScheduleError,
    formatMonthHeading,
    formatRecurrenceSummary,
    formatWeekRangeHeading,
    getMondayOfVietnamWeek,
    getScopedAffectedOccurrences,
    getTargetLabel,
    getVietnamWeekDays,
    normalizeScheduleTargets,
    previewFiniteRecurrenceDates,
    shiftVietnamMonth,
    toVietnamDayKey,
} from './scheduleUtils';

describe('scheduleUtils', () => {
    it('computes Monday-first Vietnam weeks accurately across UTC/GMT+7 date boundaries', () => {
        // Sunday 2026-12-13 17:30:00Z is Monday 2026-12-14 00:30:00 in Asia/Ho_Chi_Minh.
        const mondayEarlyVn = Date.UTC(2026, 11, 13, 17, 30, 0);
        const dayKey = toVietnamDayKey(mondayEarlyVn);
        expect(dayKey).toBe('2026-12-14');
        expect(getMondayOfVietnamWeek(dayKey)).toBe('2026-12-14');

        // Sunday 2026-12-20 belongs to the week starting Monday 2026-12-14.
        expect(getMondayOfVietnamWeek('2026-12-20')).toBe('2026-12-14');
        expect(getVietnamWeekDays('2026-12-14')).toEqual([
            '2026-12-14',
            '2026-12-15',
            '2026-12-16',
            '2026-12-17',
            '2026-12-18',
            '2026-12-19',
            '2026-12-20',
        ]);
        expect(formatWeekRangeHeading('2026-12-28')).toBe('Dec 28, 2026 – Jan 3, 2027');
    });

    it('builds a real Monday-first Month grid and shifts calendar months without skipping February', () => {
        expect(shiftVietnamMonth('2026-01-31', 1)).toBe('2026-02-01');
        expect(shiftVietnamMonth('2026-01-31', -1)).toBe('2025-12-01');
        expect(formatMonthHeading('2026-12-15')).toBe('December 2026');

        // Dec 1, 2026 is Tuesday, so Monday Nov 30 leads the grid; 1 leading + 31 days = 32 <= 35 cells.
        const decGrid = buildVietnamMonthGrid('2026-12-15', '2026-12-15');
        expect(decGrid).toHaveLength(35);
        expect(decGrid[0]).toEqual({
            dayKey: '2026-11-30',
            dayNumber: 30,
            isCurrentMonth: false,
            isToday: false,
        });
        expect(decGrid.find((c) => c.dayKey === '2026-12-15')).toEqual({
            dayKey: '2026-12-15',
            dayNumber: 15,
            isCurrentMonth: true,
            isToday: true,
        });
        expect(decGrid[decGrid.length - 1].dayKey).toBe('2027-01-03');
    });

    it('normalizes targets with private always included and never exposes opaque IDs', () => {
        const normalized = normalizeScheduleTargets([
            { kind: 'class', id: 'cls-8a', label: 'Class 8A' },
            { kind: 'private' },
            { kind: 'class', id: 'cls-8a', label: 'Class 8A duplicate' },
            { kind: 'saved_group', id: 'grp-1', label: 'IELTS Intensive' },
            { kind: 'student', id: 'stu_12345678901234567890', label: 'stu_12345678901234567890' },
            { kind: 'student', id: '', label: 'Invalid empty id' },
        ]);
        expect(normalized).toHaveLength(4);
        expect(normalized[0]).toEqual({ kind: 'private' });
        expect(getTargetLabel(normalized[1])).toBe('Class 8A');
        expect(getTargetLabel(normalized[2])).toBe('IELTS Intensive');
        // Opaque ID fallback returns clean role label instead of raw ID.
        expect(getTargetLabel(normalized[3])).toBe('Student');
    });

    it('computes exact affected occurrences per scope while excluding frozen past occurrences', () => {
        const nowMs = Date.UTC(2026, 11, 15, 2, 0, 0); // 2026-12-15 09:00 VN
        const makeOcc = (date: string, isPast: boolean, startAtMs: number): TeacherScheduleOccurrence => ({
            occurrenceId: `ev-1__${date}`,
            eventId: 'ev-1',
            teacherId: 'teacher-1',
            title: 'Weekly Listening',
            localDate: date,
            startMinute: 600,
            durationMinutes: 60,
            startAtMs,
            endAtMs: startAtMs + 3_600_000,
            target: { kind: 'class', id: 'cls-1', label: 'Class 8A' },
            isPast,
        });

        const all = [
            makeOcc('2026-12-07', true, nowMs - 8 * 86_400_000),
            makeOcc('2026-12-14', true, nowMs - 86_400_000),
            makeOcc('2026-12-21', false, nowMs + 6 * 86_400_000),
            makeOcc('2026-12-28', false, nowMs + 13 * 86_400_000),
            makeOcc('2027-01-04', false, nowMs + 20 * 86_400_000),
        ];

        // Frozen past occurrence yields 0 affected occurrences and reports 2 frozen past.
        expect(getScopedAffectedOccurrences(all, all[0], 'this_occurrence', nowMs)).toEqual({
            affected: [],
            frozenPastCount: 2,
        });

        // Selecting Dec 28:
        expect(getScopedAffectedOccurrences(all, all[3], 'this_occurrence', nowMs).affected.map((o) => o.localDate)).toEqual([
            '2026-12-28',
        ]);
        expect(getScopedAffectedOccurrences(all, all[3], 'this_and_future', nowMs).affected.map((o) => o.localDate)).toEqual([
            '2026-12-28',
            '2027-01-04',
        ]);
        expect(getScopedAffectedOccurrences(all, all[3], 'all_upcoming', nowMs).affected.map((o) => o.localDate)).toEqual([
            '2026-12-21',
            '2026-12-28',
            '2027-01-04',
        ]);
        expect(getScopedAffectedOccurrences(all, all[3], 'all_upcoming', nowMs).frozenPastCount).toBe(2);
    });

    it('requires finite bounds for recurring preview and formats recurrence summaries', () => {
        const nowMs = Date.UTC(2026, 11, 14, 0, 0, 0);
        expect(previewFiniteRecurrenceDates('2026-12-14', { frequency: 'weekly' }, nowMs)).toEqual([]);
        expect(previewFiniteRecurrenceDates('2026-12-14', { frequency: 'weekly', maxOccurrences: 3 }, nowMs)).toEqual([
            '2026-12-14',
            '2026-12-21',
            '2026-12-28',
        ]);
        expect(formatRecurrenceSummary({ frequency: 'none' })).toBe('Does not repeat');
        expect(formatRecurrenceSummary({ frequency: 'weekly', maxOccurrences: 6 })).toBe('Weekly · 6 occurrences');
        expect(formatRecurrenceSummary({ frequency: 'weekdays', weekdays: [1, 3, 5], endDate: '2026-12-31' }))
            .toContain('Mon, Wed, Fri');
    });

    it('detects SHARED_CONFLICT error codes cleanly', () => {
        const conflictErr = Object.assign(new Error('Class 8A already has Math at 09:00.'), { code: 'SHARED_CONFLICT' });
        expect(extractScheduleError(conflictErr)).toEqual({
            code: 'SHARED_CONFLICT',
            message: 'Class 8A already has Math at 09:00.',
            isSharedConflict: true,
        });

        const overlapErr = Object.assign(new Error('This overlaps with your own class.'), { code: 'OVERLAP_CONFLICT' });
        expect(extractScheduleError(overlapErr)).toEqual({
            code: 'OVERLAP_CONFLICT',
            message: 'This overlaps with your own class.',
            isSharedConflict: false,
        });
    });

    it('extracts active/past_due/scheduled homework deadlines in Vietnam time while excluding drafts/closed/archived', () => {
        // 2026-12-15 16:30 UTC = 2026-12-15 23:30 VN
        const dueMs = Date.UTC(2026, 11, 15, 16, 30, 0);
        const rows = [
            {
                id: 'hw-1',
                title: 'Essay Task 2',
                materialTitle: 'Essay Task 2',
                status: 'active',
                archived: false,
                target: { type: 'class', classId: 'c1', className: 'IELTS 6.5' },
                scheduling: { dueDate: dueMs },
            },
            {
                id: 'hw-draft',
                title: 'Draft HW',
                status: 'draft',
                archived: false,
                target: { type: 'class', classId: 'c1', className: 'IELTS 6.5' },
                scheduling: { dueDate: dueMs },
            },
            {
                id: 'hw-closed',
                title: 'Closed HW',
                status: 'closed',
                archived: false,
                target: { type: 'class', classId: 'c1', className: 'IELTS 6.5' },
                scheduling: { dueDate: dueMs },
            },
            {
                id: 'hw-archived',
                title: 'Archived HW',
                status: 'active',
                archived: true,
                target: { type: 'class', classId: 'c1', className: 'IELTS 6.5' },
                scheduling: { dueDate: dueMs },
            },
        ] as unknown as HomeworkAssignment[];

        const deadlines = extractHomeScheduleDeadlines(rows, dueMs - 3_600_000);
        expect(deadlines).toEqual([
            {
                homeworkId: 'hw-1',
                title: 'Essay Task 2',
                dueDateMs: dueMs,
                localDate: '2026-12-15',
                dueTimeLabel: '23:30',
                targetLabel: 'IELTS 6.5',
                isOverdue: false,
            },
        ]);
    });
});
