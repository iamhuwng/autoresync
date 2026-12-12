import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearStudentViewState,
  loadStudentViewState,
  sanitizeStudentViewState,
  saveStudentViewState,
} from './studentViewState.service';
import { sessionStore } from '../core/platform/storage';

describe('studentViewState.service (CJ-6)', () => {
  beforeEach(async () => {
    await sessionStore.clear();
  });

  it('persists and restores lightweight view parameters scoped by studentId and route', async () => {
    await saveStudentViewState('student-1', 'homework', {
      query: 'cambridge',
      filters: { status: 'outstanding', classes: ['cls-1', 'cls-2'] },
      sort: 'due_asc',
      expandedGroups: ['overdue', 'today'],
      scrollY: 420,
    });

    const loaded = await loadStudentViewState('student-1', 'homework');
    expect(loaded).toMatchObject({
      query: 'cambridge',
      filters: { status: 'outstanding', classes: ['cls-1', 'cls-2'] },
      sort: 'due_asc',
      expandedGroups: ['overdue', 'today'],
      scrollY: 420,
    });
    expect(typeof loaded?.updatedAt).toBe('number');

    // Different student or different route scope stays isolated
    expect(await loadStudentViewState('student-2', 'homework')).toBeNull();
    expect(await loadStudentViewState('student-1', 'library')).toBeNull();
  });

  it('rejects sensitive academic payload fields at top level and inside filters', async () => {
    await expect(
      saveStudentViewState('student-1', 'academic-record', {
        lens: 'ielts',
        answers: { q1: 'A' },
      }),
    ).rejects.toThrow(/sensitive academic field/i);

    expect(() =>
      sanitizeStudentViewState({
        query: 'test',
        feedback: 'Strong coherence',
      }),
    ).toThrow(/feedback/i);

    expect(() =>
      sanitizeStudentViewState({
        filters: { score: '8.0' },
      }),
    ).toThrow(/score/i);
  });

  it('clears saved state for a scope cleanly', async () => {
    await saveStudentViewState('student-1', 'library', { query: 'ielts', loadedCount: 24 });
    await clearStudentViewState('student-1', 'library');
    expect(await loadStudentViewState('student-1', 'library')).toBeNull();
  });
});
