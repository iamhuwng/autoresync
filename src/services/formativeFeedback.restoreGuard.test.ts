import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGet, mockUpdate, mockRef, mockRunFormativeFeedback } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockUpdate: vi.fn(),
  mockRef: vi.fn((_db: unknown, path: string) => ({ path })),
  mockRunFormativeFeedback: vi.fn(),
}));

vi.mock('./firebase', () => ({
  database: {},
}));

vi.mock('firebase/database', () => ({
  ref: mockRef,
  get: mockGet,
  update: mockUpdate,
}));

vi.mock('./ai-port', () => ({
  runFormativeFeedback: mockRunFormativeFeedback,
}));

import { clearRestoreGuardCache } from './restoreGuard';
import { generateFormativeFeedback } from './formativeFeedback.service';

describe('generateFormativeFeedback restore guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearRestoreGuardCache();
  });

  it('blocks RTDB writes and AI gateway calls when system_flags/restore_in_progress is active', async () => {
    mockGet.mockImplementation(async (target: { path: string }) => {
      if (target.path === 'system_flags/restore_in_progress') {
        return { exists: () => true, val: () => ({ active: true }) };
      }
      return { exists: () => false, val: () => null };
    });

    const res = await generateFormativeFeedback(
      {
        totalPoints: 5,
        maxPoints: 10,
        scaledScore: 5,
        sectionResults: [],
        questionResults: {},
      } as any,
      [],
      { title: 'Midterm', gradeLevel: 8 },
      'result-restore-1',
    );

    expect(res).toEqual({
      saved: false,
      aiApplied: false,
      mode: 'failed',
      error: 'Formative feedback is unavailable during restore.',
    });
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockRunFormativeFeedback).not.toHaveBeenCalled();
  });
});
