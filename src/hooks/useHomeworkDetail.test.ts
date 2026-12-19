import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useHomeworkDetail } from './useHomeworkDetail';

const mockGetDoc = vi.fn();
const mockOnSnapshot = vi.fn();

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, name: string) => ({ name })),
  doc: vi.fn((_db: unknown, name: string, id: string) => ({ name, id })),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
  query: vi.fn((...args: unknown[]) => args),
  where: vi.fn((...args: unknown[]) => args),
}));

vi.mock('../services/firebase', () => ({
  firestore: {},
}));

vi.mock('../services/book-homework/bookHomeworkCompatibilityProjection.service', () => ({
  isBookHomeworkCompatibilityProjection: () => false,
}));

describe('useHomeworkDetail rapid switch guard', () => {
  beforeEach(() => {
    mockGetDoc.mockReset();
    mockOnSnapshot.mockReset();
    mockOnSnapshot.mockImplementation((_q: unknown, onNext: (snap: { docs: [] }) => void) => {
      onNext({ docs: [] });
      return vi.fn();
    });
  });

  it('skips the submissions subscription without a teacher UID', async () => {
    mockGetDoc.mockResolvedValueOnce({ exists: () => true, id: 'hw-A', data: () => ({}) });
    const { result } = renderHook(() => useHomeworkDetail('hw-A', undefined));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockOnSnapshot).not.toHaveBeenCalled();
  });

  it('ignores stale out-of-order getDoc resolutions so rapid homeworkId switches never lock in loading', async () => {
    let resolveA!: (snap: { exists: () => boolean; id: string; data: () => Record<string, unknown> }) => void;
    let resolveB!: (snap: { exists: () => boolean; id: string; data: () => Record<string, unknown> }) => void;

    mockGetDoc
      .mockImplementationOnce(() => new Promise((resolve) => { resolveA = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveB = resolve; }));

    const { result, rerender } = renderHook(
      ({ id }) => useHomeworkDetail(id, 'teacher-1'),
      { initialProps: { id: 'hw-A' } },
    );

    expect(result.current.loading).toBe(true);

    // Rapidly switch to hw-B while hw-A is still in flight
    rerender({ id: 'hw-B' });

    // hw-B resolves first
    await act(async () => {
      resolveB({
        exists: () => true,
        id: 'hw-B',
        data: () => ({ title: 'Homework B', materialTitle: 'Material B' }),
      });
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.homework?.id).toBe('hw-B');

    expect(mockOnSnapshot.mock.calls[0][0]).toEqual([
      { name: 'homework_submissions' },
      ['homeworkId', '==', 'hw-B'],
      ['teacherId', '==', 'teacher-1'],
    ]);

    // Stale hw-A resolves late — MUST NOT overwrite homework or revert homeworkReadId to hw-A
    await act(async () => {
      resolveA({
        exists: () => true,
        id: 'hw-A',
        data: () => ({ title: 'Homework A', materialTitle: 'Material A' }),
      });
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.homework?.id).toBe('hw-B');

    expect(mockOnSnapshot.mock.calls[0][0]).toEqual([
      { name: 'homework_submissions' },
      ['homeworkId', '==', 'hw-B'],
      ['teacherId', '==', 'teacher-1'],
    ]);
    expect(result.current.error).toBeNull();
  });
});
