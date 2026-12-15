import { describe, expect, it } from 'vitest';
import { buildScheduleOccurrences, expandScheduleDates, findTeacherOverlap, localDateTimeToVietnamUtcMs, type TeacherScheduleEvent } from './teacherSchedule.service';

const event = (overrides: Partial<TeacherScheduleEvent> = {}): TeacherScheduleEvent => ({
  eventId: 'event-1', teacherId: 'teacher-1', title: 'Algebra review', localDate: '2026-12-14', startMinute: 600, durationMinutes: 60,
  target: { kind: 'class', id: 'class-8a', label: 'Class 8A' }, recurrence: { frequency: 'weekly', maxOccurrences: 3 }, canceled: false,
  notifyStudents: true, createdAtMs: 0, updatedAtMs: 0, ...overrides,
});

describe('teacher schedule domain', () => {
  it('uses Vietnam local time when converting an event', () => {
    expect(new Date(localDateTimeToVietnamUtcMs('2026-12-14', 600)).toISOString()).toBe('2026-12-14T03:00:00.000Z');
  });

  it('expands weekly series and freezes canceled exceptions', () => {
    expect(expandScheduleDates(event({ exceptions: { '2026-12-28': { canceled: true } } }))).toEqual(['2026-12-14', '2026-12-21']);
  });

  it('detects strict overlap for the same teacher', () => {
    const first = buildScheduleOccurrences([event()])[0];
    const second = buildScheduleOccurrences([event({ eventId: 'event-2', startMinute: 630 })])[0];
    expect(findTeacherOverlap(second, [first])?.title).toBe('Algebra review');
    expect(findTeacherOverlap({ ...second, teacherId: 'teacher-2' }, [first])).toBeNull();
  });
});
