import { describe, expect, it } from 'vitest';
import {
  parsePositiveIntegerDraft,
  validateCreateHomeworkInput,
  validateHomeworkSchedule,
} from './homeworkValidation';

describe('homework validation', () => {
  it('keeps optional empty numeric drafts unlimited and rejects malformed values', () => {
    expect(parsePositiveIntegerDraft('', { label: 'Attempts' })).toEqual({ value: null, error: null });
    expect(parsePositiveIntegerDraft('1.5', { label: 'Attempts' }).error).toMatch(/whole number/);
    expect(parsePositiveIntegerDraft('-1', { label: 'Attempts' }).error).toMatch(/whole number/);
    expect(parsePositiveIntegerDraft('6', { label: 'Attempts', min: 1, max: 5 }).error).toMatch(/at most 5/);
  });

  it('validates timestamp ordering and separates untouched missing due date from active errors', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    const empty = validateHomeworkSchedule({ now, availableFrom: null, dueDate: null, requireFutureDueDate: true });
    expect(empty.errors).toEqual(['Due date is required.']);
    expect(empty.activeErrors).toEqual([]);

    const availableFrom = new Date('2026-12-02T12:00:00Z');
    const result = validateHomeworkSchedule({
      now,
      availableFrom,
      dueDate: new Date('2026-12-03T11:00:00Z'),
      requireFutureDueDate: true,
    });
    expect(result.errors).toContain('Due date must be in the future.');
    expect(result.activeErrors).toContain('Due date must be in the future.');
    expect(result.minDate).toEqual(now);

    const invalidStart = validateHomeworkSchedule({
      now,
      availableFrom: new Date('not-a-date'),
      dueDate: new Date('2026-12-05T12:00:00Z'),
      requireFutureDueDate: true,
    });
    expect(invalidStart.errors).toContain('Available date is invalid.');
    expect(invalidStart.activeErrors).toContain('Available date is invalid.');
  });

  it('allows >5 max attempts on Standard homework while capping THCS at 5', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    const base = {
      materialId: 'm1',
      teacherId: 't1',
      target: { type: 'class' as const, classId: 'c1', className: 'Class 1' },
      dueDate: new Date('2026-12-05T12:00:00Z'),
      config: {
        timerMinutes: 60,
        maxAttempts: 10,
        feedbackTiming: 'after_completion' as const,
        lateSubmissionAllowed: false,
      },
    };
    expect(validateCreateHomeworkInput({ ...base, materialType: 'test', materialSkill: 'reading' }, { now })).toEqual([]);
    expect(
      validateCreateHomeworkInput({ ...base, materialType: 'thcs-test', materialSkill: 'reading' }, { now }),
    ).toContain('Max attempts must be at most 5.');
  });
});
