import { beforeEach, describe, expect, it, vi } from 'vitest';
import { storage } from '../core/platform/storage';
import {
  DEFAULT_STUDENT_HOME_LAYOUT_PREFERENCE,
  getCachedStudentHomeLayoutPreference,
  getStudentHomeLayoutStorageKey,
  loadStudentHomeLayoutPreference,
  parseStudentHomeLayoutPreference,
  resetStudentHomeLayoutPreferenceCacheForTest,
  resolveDesktopHomeLayout,
  saveStudentHomeLayoutPreference,
} from './studentHomeLayoutPreference.service';

describe('studentHomeLayoutPreference.service', () => {
  beforeEach(async () => {
    await storage.clear();
    resetStudentHomeLayoutPreferenceCacheForTest();
  });

  it('defaults to random when unset or invalid', async () => {
    expect(DEFAULT_STUDENT_HOME_LAYOUT_PREFERENCE).toBe('random');
    expect(parseStudentHomeLayoutPreference(null)).toBe('random');
    expect(parseStudentHomeLayoutPreference('legacy')).toBe('random');
    expect(parseStudentHomeLayoutPreference('"above"')).toBe('above');
    expect(parseStudentHomeLayoutPreference('beside')).toBe('beside');

    expect(await loadStudentHomeLayoutPreference('student-1')).toBe('random');
  });

  it('resolves deterministic beside/above and 50/50 random layout', () => {
    expect(resolveDesktopHomeLayout('beside', () => 0.99)).toBe('beside');
    expect(resolveDesktopHomeLayout('above', () => 0.01)).toBe('above');
    expect(resolveDesktopHomeLayout('random', () => 0.12)).toBe('beside');
    expect(resolveDesktopHomeLayout('random', () => 0.499)).toBe('beside');
    expect(resolveDesktopHomeLayout('random', () => 0.5)).toBe('above');
    expect(resolveDesktopHomeLayout('random', () => 0.91)).toBe('above');
  });

  it('persists per-student preferences via platform storage and updates cache', async () => {
    await saveStudentHomeLayoutPreference('above', 'student-a');
    await saveStudentHomeLayoutPreference('beside', 'student-b');

    expect(getCachedStudentHomeLayoutPreference('student-a')).toBe('above');
    expect(getCachedStudentHomeLayoutPreference('student-b')).toBe('beside');

    resetStudentHomeLayoutPreferenceCacheForTest();
    expect(await loadStudentHomeLayoutPreference('student-a')).toBe('above');
    expect(await loadStudentHomeLayoutPreference('student-b')).toBe('beside');
    expect(await loadStudentHomeLayoutPreference('student-c')).toBe('random');
  });

  it('falls back safely when storage throws', async () => {
    const spy = vi.spyOn(storage, 'getString').mockRejectedValueOnce(new Error('storage offline'));
    expect(await loadStudentHomeLayoutPreference('student-err')).toBe('random');
    spy.mockRestore();
  });

  it('builds normalized per-user storage keys', () => {
    expect(getStudentHomeLayoutStorageKey(' stu-1 ')).toBe('luyentap:student-home-layout:v1:stu-1');
    expect(getStudentHomeLayoutStorageKey('')).toBe('luyentap:student-home-layout:v1:default');
    expect(getStudentHomeLayoutStorageKey(undefined)).toBe('luyentap:student-home-layout:v1:default');
  });
});
