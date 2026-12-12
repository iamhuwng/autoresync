import { describe, expect, it, vi } from 'vitest';

vi.mock('../../services/firebase', () => ({
  database: {},
  firestore: {},
  auth: { currentUser: null },
}));

import {
  buildAssignedWorkSummary,
  buildReviewAndImprovePrograms,
} from './home/homeSelectors';
import {
  buildHomeworkTimelineGroups,
  getHomeworkLifecycleMeta,
} from './homework/homeworkTimelineModel';
import type { StudentHomeworkItem } from '../../hooks/useHomeworkSubmission';

function makeHomeworkItem(overrides: Partial<StudentHomeworkItem> = {}): StudentHomeworkItem {
  return {
    homework: {
      id: 'hw-1',
      title: 'IELTS Reading Practice',
      materialId: 'mat-1',
      materialType: 'test',
      materialSkill: 'reading',
      createdBy: 'teacher-1',
      status: 'active',
      target: { type: 'class', classId: 'c1', className: 'IELTS 6.5' },
      scheduling: { dueDate: Date.now() + 86_400_000 },
      config: { maxAttempts: 3, timerMinutes: 60, lateSubmissionAllowed: true, feedbackTiming: 'immediate' },
    } as StudentHomeworkItem['homework'],
    status: 'not_started',
    attemptsUsed: 0,
    attemptsRemaining: 3,
    canSubmit: true,
    canViewFeedback: true,
    isOverdue: false,
    latestSubmission: null,
    allSubmissions: [],
    ...overrides,
  };
}

describe('PRD 0064 Pass A adversarial invariants', () => {
  it('scopes IELTS Review & Improve trends strictly per skill (#13)', () => {
    const programs = buildReviewAndImprovePrograms([
      {
        resultId: 'r-read',
        testTitle: 'Cambridge 18 Reading',
        testType: 'ielts-reading',
        testSkill: 'reading',
        bandScore: 7.5,
        submittedAt: 2000,
      },
      {
        resultId: 'r-write',
        testTitle: 'IELTS Writing Task 2',
        testType: 'ielts-writing',
        testSkill: 'writing',
        bandScore: 6.0,
        submittedAt: 1000,
      },
    ]);

    const ielts = programs.find((p) => p.programKey === 'ielts');
    expect(ielts).toBeTruthy();
    expect(ielts?.nativeScoreLabel).toBe('Band 7.5');
    // Reading must NOT compute a +1.5 delta against Writing
    expect(ielts?.trendLabel).toBeNull();
    expect(ielts?.comparableCount).toBe(1);
  });

  it('does not re-count an optional retake in progress as unfulfilled outstanding work (#6)', () => {
    const retakeItem = makeHomeworkItem({
      status: 'in_progress',
      attemptsUsed: 2,
      attemptsRemaining: 1,
      latestSubmission: {
        id: 'sub-2',
        homeworkId: 'hw-1',
        studentId: 'student-1',
        attemptNumber: 2,
        startedAt: Date.now() - 1000,
        isLate: false,
        status: 'in_progress',
      },
      allSubmissions: [
        {
          id: 'sub-1',
          homeworkId: 'hw-1',
          studentId: 'student-1',
          attemptNumber: 1,
          startedAt: Date.now() - 50_000,
          submittedAt: Date.now() - 40_000,
          isLate: false,
          status: 'graded',
        },
        {
          id: 'sub-2',
          homeworkId: 'hw-1',
          studentId: 'student-1',
          attemptNumber: 2,
          startedAt: Date.now() - 1000,
          isLate: false,
          status: 'in_progress',
        },
      ],
    });

    const summary = buildAssignedWorkSummary([retakeItem], 'student-1');
    expect(summary.outstandingCount).toBe(0);

    const meta = getHomeworkLifecycleMeta(retakeItem, 'student-1');
    expect(meta.isOutstanding).toBe(false);
    expect(meta.isGradedSurface).toBe(true);
  });

  it('classifies attempt exhaustion before closed and groups upcoming weekdays distinctly (#15)', () => {
    const exhaustedItem = makeHomeworkItem({
      status: 'not_started',
      isOverdue: true,
      canSubmit: false,
      attemptsRemaining: 0,
      attemptsUsed: 2,
    });
    const meta = getHomeworkLifecycleMeta(exhaustedItem, 'student-1');
    expect(meta.kind).toBe('attempts_exhausted');

    // Monday 2026-12-07 09:00 Vietnam time (UTC+7 = 02:00Z)
    const mondayMorning = Date.parse('2026-12-07T02:00:00.000Z');
    const wedItem = makeHomeworkItem({
      homework: {
        ...makeHomeworkItem().homework,
        id: 'hw-wed',
        scheduling: { dueDate: Date.parse('2026-12-09T10:00:00.000Z') },
      },
    });
    const friItem = makeHomeworkItem({
      homework: {
        ...makeHomeworkItem().homework,
        id: 'hw-fri',
        scheduling: { dueDate: Date.parse('2026-12-11T10:00:00.000Z') },
      },
    });

    const groups = buildHomeworkTimelineGroups([wedItem, friItem], 'outstanding', 'student-1', mondayMorning);
    const labels = groups.map((g) => g.label);
    expect(labels).toContain('Wednesday');
    expect(labels).toContain('Friday');
    expect(labels).not.toContain('Later this week');
  });
});
