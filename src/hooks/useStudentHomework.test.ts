import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStudentHomework } from './useStudentHomework';

const { mockGetDocs, mockQuery, mockCollection, mockWhere, mockOrderBy, mockLimit, mockStartAfter } = vi.hoisted(() => ({
    mockGetDocs: vi.fn(),
    mockQuery: vi.fn((...args: unknown[]) => args),
    mockCollection: vi.fn(() => ({})),
    mockWhere: vi.fn((...args: unknown[]) => args),
    mockOrderBy: vi.fn((...args: unknown[]) => args),
    mockLimit: vi.fn((...args: unknown[]) => args),
    mockStartAfter: vi.fn((...args: unknown[]) => args),
}));

vi.mock('firebase/firestore', () => ({
    collection: mockCollection,
    getDocs: mockGetDocs,
    query: mockQuery,
    where: mockWhere,
    orderBy: mockOrderBy,
    limit: mockLimit,
    startAfter: mockStartAfter,
    doc: vi.fn(() => ({})),
    getDoc: vi.fn(),
}));

vi.mock('../services/firebase', () => ({ firestore: {} }));

describe('useStudentHomework', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetDocs.mockResolvedValue({ docs: [] });
    });

    it('clears loading and state when the identity is incomplete', async () => {
        const { result } = renderHook(() => useStudentHomework('', ''));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.groups).toEqual([]);
        expect(mockGetDocs).not.toHaveBeenCalled();
    });

    it('scopes the profile query to the current teacher', async () => {
        const { result } = renderHook(() => useStudentHomework('student-1', 'teacher-1'));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(mockWhere).toHaveBeenCalledWith('studentId', '==', 'student-1');
        expect(mockWhere).toHaveBeenCalledWith('teacherId', '==', 'teacher-1');
        expect(mockOrderBy).toHaveBeenCalledWith('submittedAt', 'desc');
    });

    it('resets the current page when the teacher changes', async () => {
        const { result, rerender } = renderHook(
            ({ teacherId }) => useStudentHomework('student-1', teacherId),
            { initialProps: { teacherId: 'teacher-1' } },
        );

        await waitFor(() => expect(result.current.loading).toBe(false));
        rerender({ teacherId: '' });
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.groups).toEqual([]);
        expect(mockGetDocs).toHaveBeenCalledTimes(1);
    });
});
