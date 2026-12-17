import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionManager } from '../useSessionManager';

const {
  mockRef,
  mockOnValue,
  mockDbUpdate,
  mockCreateSession,
  mockGetClasses,
} = vi.hoisted(() => ({
  mockRef: vi.fn((_db: unknown, path: string) => ({ path })),
  mockOnValue: vi.fn(),
  mockDbUpdate: vi.fn(),
  mockCreateSession: vi.fn(),
  mockGetClasses: vi.fn(),
}));

vi.mock('../../../services/firebase', () => ({
  database: { __mock: true },
}));

vi.mock('firebase/database', () => ({
  ref: mockRef,
  onValue: mockOnValue,
  update: mockDbUpdate,
}));

vi.mock('../../../services/sessionManager', () => ({
  createSession: mockCreateSession,
}));

vi.mock('../../../services/classManager', () => ({
  getClasses: mockGetClasses,
}));

const OWNED_CLASSES = [
  { id: 'cls-ielts-1', name: 'IELTS 1', classCode: 'IELTS1' },
  { id: 'cls-toeic-2', name: 'TOEIC 2', classCode: 'TOEIC2' },
];

const SAMPLE_TESTS = [
  { id: 'test-reading-1', title: 'Reading Test 1', skill: 'Reading' },
  { id: 'test-listening-1', title: 'Listening Test 1', skill: 'Listening' },
];

describe('useSessionManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockGetClasses.mockResolvedValue(OWNED_CLASSES);
    mockCreateSession.mockResolvedValue({ success: true, sessionCode: 'LIVE999' });
    mockDbUpdate.mockResolvedValue(undefined);
    mockOnValue.mockImplementation(() => vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('preselects defaultClassId on /lobby and links the created session to that class', async () => {
    const navigateTo = vi.fn();

    const { result } = renderHook(() =>
      useSessionManager({
        sessionCode: undefined,
        userId: 'teacher-1',
        userRole: 'teacher',
        tests: SAMPLE_TESTS,
        navigateTo,
        defaultClassId: 'cls-ielts-1',
        defaultClassName: 'IELTS 1',
        defaultClassCode: 'IELTS1',
      }),
    );

    await waitFor(() => {
      expect(result.current.classes).toHaveLength(2);
    });

    expect(result.current.activeClassContext).toEqual({
      id: 'cls-ielts-1',
      name: 'IELTS 1',
      classCode: 'IELTS1',
    });

    await act(async () => {
      await result.current.startSession('test-reading-1', 'test');
    });

    expect(result.current.showClassModal).toBe(true);
    expect(result.current.selectedClassId).toBe('cls-ielts-1');

    await act(async () => {
      await result.current.confirmSession();
    });

    expect(mockCreateSession).toHaveBeenCalledWith(
      expect.objectContaining({
        testId: 'test-reading-1',
        mode: 'test',
        classId: 'cls-ielts-1',
        createdBy: 'teacher-1',
      }),
    );
    expect(navigateTo).toHaveBeenCalledWith(
      'TEACHER_TEST_MONITOR',
      { sessionCode: 'LIVE999' },
      { reason: 'teacher_new_test_session' },
    );
  });

  it('recovers into class launch context when /teacher-lobby/:classCode is not found in game_sessions', async () => {
    vi.useFakeTimers();
    const navigateTo = vi.fn();
    let onSnapshotCb: ((snap: { val: () => unknown }) => void) | null = null;
    mockOnValue.mockImplementation((_ref: unknown, onNext: (snap: { val: () => unknown }) => void) => {
      onSnapshotCb = onNext;
      return vi.fn();
    });

    const { result } = renderHook(() =>
      useSessionManager({
        sessionCode: 'ielts1',
        userId: 'teacher-1',
        userRole: 'teacher',
        tests: SAMPLE_TESTS,
        navigateTo,
      }),
    );

    await act(async () => {
      onSnapshotCb?.({ val: () => null });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.sessionLoading).toBe(false);
    expect(result.current.sessionError).toBeNull();
    expect(result.current.fallbackClassContext).toEqual({
      id: 'cls-ielts-1',
      name: 'IELTS 1',
      classCode: 'IELTS1',
    });
    expect(result.current.activeClassContext).toEqual({
      id: 'cls-ielts-1',
      name: 'IELTS 1',
      classCode: 'IELTS1',
    });

    // Must not redirect to SESSIONS
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(navigateTo).not.toHaveBeenCalled();

    // Starting a test opens ClassSelectionModal with matched class instead of dbUpdate on missing node
    await act(async () => {
      await result.current.startSession('test-reading-1', 'test');
    });
    expect(mockDbUpdate).not.toHaveBeenCalled();
    expect(result.current.showClassModal).toBe(true);
    expect(result.current.selectedClassId).toBe('cls-ielts-1');
  });

  it('recovers into class launch context when RTDB emits PERMISSION_DENIED for an owned classCode', async () => {
    const navigateTo = vi.fn();
    let onErrorCb: ((err: Error & { code?: string }) => void) | null = null;
    mockOnValue.mockImplementation(
      (_ref: unknown, _onNext: unknown, onErr: (err: Error & { code?: string }) => void) => {
        onErrorCb = onErr;
        return vi.fn();
      },
    );

    const { result } = renderHook(() =>
      useSessionManager({
        sessionCode: 'IELTS1',
        userId: 'teacher-1',
        userRole: 'teacher',
        tests: SAMPLE_TESTS,
        navigateTo,
      }),
    );

    const deniedError = Object.assign(new Error('permission_denied at /game_sessions/IELTS1'), {
      code: 'PERMISSION_DENIED',
    });

    await act(async () => {
      onErrorCb?.(deniedError);
    });

    await waitFor(() => {
      expect(result.current.fallbackClassContext).toEqual({
        id: 'cls-ielts-1',
        name: 'IELTS 1',
        classCode: 'IELTS1',
      });
    });

    expect(result.current.sessionError).toBeNull();
    expect(result.current.sessionLoading).toBe(false);
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it('shows error and redirects for unknown sessionCode, and cleans up redirect timer on unmount', async () => {
    vi.useFakeTimers();
    const navigateTo = vi.fn();
    let onSnapshotCb: ((snap: { val: () => unknown }) => void) | null = null;
    mockOnValue.mockImplementation((_ref: unknown, onNext: (snap: { val: () => unknown }) => void) => {
      onSnapshotCb = onNext;
      return vi.fn();
    });

    const { result, unmount } = renderHook(() =>
      useSessionManager({
        sessionCode: 'UNKNOWN999',
        userId: 'teacher-1',
        userRole: 'teacher',
        tests: SAMPLE_TESTS,
        navigateTo,
      }),
    );

    await act(async () => {
      onSnapshotCb?.({ val: () => null });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.sessionError).toBe('Session not found or has expired');
    expect(result.current.fallbackClassContext).toBeNull();

    // Unmounting before 2000ms cancels the redirect timer cleanly
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it('updates live game_sessions node when an actual session exists for sessionCode', async () => {
    const navigateTo = vi.fn();
    let onSnapshotCb: ((snap: { val: () => unknown }) => void) | null = null;
    mockOnValue.mockImplementation((_ref: unknown, onNext: (snap: { val: () => unknown }) => void) => {
      onSnapshotCb = onNext;
      return vi.fn();
    });

    const { result } = renderHook(() =>
      useSessionManager({
        sessionCode: 'LIVE123',
        userId: 'teacher-1',
        userRole: 'teacher',
        tests: SAMPLE_TESTS,
        navigateTo,
      }),
    );

    await act(async () => {
      onSnapshotCb?.({ val: () => ({ status: 'waiting', mode: 'test', testId: 'pending' }) });
    });

    expect(result.current.isSessionActive).toBe(true);
    expect(result.current.fallbackClassContext).toBeNull();

    await act(async () => {
      await result.current.startSession('test-reading-1', 'test');
    });

    expect(mockDbUpdate).toHaveBeenCalledWith(
      { path: 'game_sessions/LIVE123' },
      { testId: 'test-reading-1', mode: 'test' },
    );
    expect(navigateTo).toHaveBeenCalledWith(
      'TEACHER_TEST_MONITOR',
      { sessionCode: 'LIVE123' },
      { reason: 'teacher_start_test' },
    );
  });

  it('does not redirect as not found when owned-class lookup fails transiently', async () => {
    vi.useFakeTimers();
    const navigateTo = vi.fn();
    mockGetClasses.mockRejectedValue(new Error('network_offline'));
    let onSnapshotCb: ((snap: { val: () => unknown }) => void) | null = null;
    mockOnValue.mockImplementation((_ref: unknown, onNext: (snap: { val: () => unknown }) => void) => {
      onSnapshotCb = onNext;
      return vi.fn();
    });

    const { result } = renderHook(() =>
      useSessionManager({
        sessionCode: 'IELTS1',
        userId: 'teacher-1',
        userRole: 'teacher',
        tests: SAMPLE_TESTS,
        navigateTo,
      }),
    );

    await act(async () => {
      onSnapshotCb?.({ val: () => null });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.sessionError).toBe('Could not verify session or class. Please try again.');
    expect(result.current.fallbackClassContext).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(navigateTo).not.toHaveBeenCalled();
  });
});
