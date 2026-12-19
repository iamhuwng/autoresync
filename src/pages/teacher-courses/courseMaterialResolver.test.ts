import {
  formatCourseVietnamDate,
  formatCourseDuration,
  getDaysUntilHardDelete,
} from './coursePresentation';
import { loadResolvedCourseMaterialDetail } from './courseMaterialResolver';
import { getTestFromFirebase } from '../../services/testStorage';
import { getMaterialUsageCount } from '../../services/materialLinkManager';
import { get } from 'firebase/database';
vi.mock('firebase/database', () => ({ ref: (_: unknown, path: string) => path, get: vi.fn() }));
import { describe, expect, it } from 'vitest';
import { vi } from 'vitest';
vi.mock('../../services/firebase', () => ({ database: {} }));
vi.mock('../../services/testStorage', () => ({ getTestFromFirebase: vi.fn() }));
vi.mock('../../services/materialLinkManager', () => ({ getMaterialUsageCount: vi.fn() }));
import {
  canEditCourseMaterial,
  normalizeCourseMaterialRecord,
  resolveCourseMaterialEditTarget,
} from './courseMaterialResolver';

describe('course material resolver', () => {
  it('normalizes THCS metadata without undefined labels', () => {
    const detail = normalizeCourseMaterialRecord(
      'thcs-1',
      {
        testType: 'THCS-THPT',
        metadata: { title: 'Grade 9', subject: 'English', gradeLevel: '9' },
        sections: [{ questions: [{}, {}] }],
      },
      null,
      2,
    );
    expect(detail).toMatchObject({
      title: 'Grade 9',
      type: 'THCS-THPT',
      skill: 'English',
      questionCount: 2,
      usageCount: 2,
    });
    expect(detail.duration).toBeUndefined();
  });
  it('uses Listening Part edit routing and ownership checks', () => {
    const detail = normalizeCourseMaterialRecord(
      'part-1',
      null,
      {
        engine: 'listening-v2',
        materialKind: 'listening-v2-part',
        title: 'Part 1',
        ownerId: 'teacher-1',
      },
      0,
    );
    expect(resolveCourseMaterialEditTarget(detail)).toEqual({
      route: 'TEACHER_LISTENING_V2_REVISE',
      params: { testId: 'part-1' },
    });
    expect(canEditCourseMaterial(detail, 'teacher-1', 'teacher')).toBe(true);
    expect(canEditCourseMaterial(detail, 'teacher-2', 'teacher')).toBe(false);
  });
});

it('uses Vietnam midnight and honest duration values', () => {
  expect(formatCourseVietnamDate(Date.parse('2026-11-30T17:00:00Z'))).toBe('01 Dec 2026');
  expect(formatCourseDuration({ value: 3 })).toBe('—');
  expect(formatCourseDuration({ value: 1, unit: 'days' })).toBe('1 day');
  expect(getDaysUntilHardDelete(200, 100)).toBe(1);
});
it('preserves task, passage and classic statistics', () => {
  expect(
    normalizeCourseMaterialRecord(
      'w',
      { testType: 'IELTS', skill: 'writing', metadata: { format: 'full-test' } },
      null,
      0,
    ),
  ).toMatchObject({ taskCount: 2, title: 'Untitled Writing Test' });
  expect(
    normalizeCourseMaterialRecord(
      'r',
      { deliveryEngine: 'reading-v2', passages: [{}], isComplete: false, questions: [] },
      null,
      0,
    ),
  ).toMatchObject({ passageCount: 1, questionCount: 0, isComplete: false, engine: 'Reading V2' });
  const classic = normalizeCourseMaterialRecord(
    'c',
    {
      type: 'Custom',
      createdBy: 'a',
      statistics: { attempts: 0, averageScore: 0 },
      metadata: { tags: ['', 'review'] },
    },
    null,
    0,
  );
  expect(classic).toMatchObject({ tags: ['review'], attempts: 0, averageScore: 0 });
  expect(canEditCourseMaterial(classic)).toBe(false);
  expect(canEditCourseMaterial(classic, 'a')).toBe(true);
  expect(canEditCourseMaterial(classic, 'b', 'super_admin')).toBe(true);
  expect(resolveCourseMaterialEditTarget(classic)).toEqual({
    route: 'TEACHER_MATERIALS',
    state: { editMaterialId: 'c', editSource: 'material-profile' },
  });
});
it('keeps full-test metadata when optional reads are denied', async () => {
  vi.mocked(getTestFromFirebase).mockResolvedValue({ success: false });
  vi.mocked(getMaterialUsageCount).mockRejectedValue(new Error('denied'));
  vi.mocked(get)
    .mockResolvedValueOnce({
      exists: () => true,
      val: () => ({
        engine: 'listening-v2',
        totalQuestions: 40,
        durationMinutes: 32,
        latestVersionId: 'new',
        visibility: 'public',
      }),
    } as Awaited<ReturnType<typeof get>>)
    .mockRejectedValueOnce(new Error('denied'));
  const result = await loadResolvedCourseMaterialDetail('m', {
    snapshotVersionId: 'pin',
    titleSnapshot: 'Exam',
  });
  expect(get).toHaveBeenCalledWith('listening_v2/versions/pin');
  expect(result.data).toMatchObject({
    title: 'Exam',
    questionCount: 40,
    duration: 32,
    isPublic: true,
    supportsLiveSession: true,
    usageCount: 0,
  });
});
