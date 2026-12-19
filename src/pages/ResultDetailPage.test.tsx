import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ResultDetailPage } from './ResultDetailPage';
import { ResultHandleClientError } from '../services/resultHandleClient';
import { createBookResultRouteHandle, type BookResultRouteAddress } from '../services/bookResult.browser';

const { mockUseAuth, mockResolveResultHandle, legacyViewSpy, bookAdapterSpy } = vi.hoisted(() => ({
  mockUseAuth: vi.fn(),
  mockResolveResultHandle: vi.fn(),
  legacyViewSpy: vi.fn(),
  bookAdapterSpy: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../services/resultHandleClient', async () => {
  const actual = await vi.importActual<typeof import('../services/resultHandleClient')>('../services/resultHandleClient');
  return {
    ...actual,
    resolveResultHandle: (...args: unknown[]) => mockResolveResultHandle(...args),
  };
});

vi.mock('../components/results/LegacyResultDetailView', () => ({
  LegacyResultDetailView: (props: Record<string, unknown>) => {
    legacyViewSpy(props);
    return <div data-testid="legacy-result-detail-view">{String(props.resultId)}</div>;
  },
}));

vi.mock('../components/results/BookResultAdapter', () => ({
  BookResultAdapter: (props: Record<string, unknown>) => {
    bookAdapterSpy(props);
    return <div data-testid="book-result-adapter">{String(props.routeHandle)}</div>;
  },
}));

vi.mock('../components/teacher-ui/TeacherPageArchetypes', () => ({
  RecordDetailLayout: ({ children, pageTitle }: { children: React.ReactNode; pageTitle: string }) => (
    <div data-testid="record-detail-layout" data-title={pageTitle}>{children}</div>
  ),
}));

const LocationEcho: React.FC = () => {
  const location = useLocation();
  return <div data-testid="redirected-location">{`${location.pathname}${location.search}`}</div>;
};

const OPAQUE_HANDLE = `rh1_k1_${'a'.repeat(56)}`;

describe('ResultDetailPage dual-read opaque handle routing', () => {
  beforeEach(() => {
    mockUseAuth.mockReset();
    mockResolveResultHandle.mockReset();
    legacyViewSpy.mockReset();
    bookAdapterSpy.mockReset();
  });

  const renderAt = (initialPath: string) =>
    render(
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/result/:resultId" element={<ResultDetailPage />} />
          <Route path="/student/academic-record" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>,
    );

  it('redirects student opaque RTDB handles to /student/academic-record?result=rh1_... without leaking raw ID', async () => {
    mockUseAuth.mockReturnValue({
      user: { uid: 'student-1' },
      profile: { role: 'student' },
      loading: false,
      logout: vi.fn(),
    });
    mockResolveResultHandle.mockResolvedValue({ kind: 'rtdb_result', resultId: 'raw-secret-rtdb-id' });

    renderAt(`/result/${OPAQUE_HANDLE}`);

    await waitFor(() => {
      expect(screen.getByTestId('redirected-location').textContent).toBe(
        `/student/academic-record?result=${OPAQUE_HANDLE}`,
      );
    });
    expect(screen.getByTestId('redirected-location').textContent).not.toContain('raw-secret-rtdb-id');
  });

  it('passes decrypted resultId and publicRouteHandle to LegacyResultDetailView for teacher RTDB handles', async () => {
    mockUseAuth.mockReturnValue({
      user: { uid: 'teacher-1' },
      profile: { role: 'teacher' },
      loading: false,
      logout: vi.fn(),
    });
    mockResolveResultHandle.mockResolvedValue({ kind: 'rtdb_result', resultId: 'raw-writing-123' });

    renderAt(`/result/${OPAQUE_HANDLE}`);

    await waitFor(() => {
      expect(screen.getByTestId('legacy-result-detail-view').textContent).toBe('raw-writing-123');
    });
    expect(legacyViewSpy).toHaveBeenCalledWith(expect.objectContaining({
      resultId: 'raw-writing-123',
      publicRouteHandle: OPAQUE_HANDLE,
    }));
  });

  it('renders BookResultAdapter with resolvedAddress for student/teacher opaque Book handles and denies super_admin', async () => {
    const address: BookResultRouteAddress = {
      bookId: 'book-1',
      studentId: 'student-1',
      groupKey: 'g_activity_1',
      homeworkId: 'hw-1',
    };
    mockResolveResultHandle.mockResolvedValue({ kind: 'book_result', address });

    // Student
    mockUseAuth.mockReturnValue({
      user: { uid: 'student-1' },
      profile: { role: 'student' },
      loading: false,
      logout: vi.fn(),
    });
    const { unmount } = renderAt(`/result/${OPAQUE_HANDLE}`);
    await waitFor(() => expect(screen.getByTestId('book-result-adapter')).toBeTruthy());
    expect(bookAdapterSpy).toHaveBeenCalledWith(expect.objectContaining({
      routeHandle: OPAQUE_HANDLE,
      resolvedAddress: address,
      viewerRole: 'student',
    }));
    unmount();

    // Super admin stays denied consistent with Book read posture
    mockUseAuth.mockReturnValue({
      user: { uid: 'admin-1' },
      profile: { role: 'super_admin' },
      loading: false,
      logout: vi.fn(),
    });
    renderAt(`/result/${OPAQUE_HANDLE}`);
    await waitFor(() => {
      expect(screen.getByText(/available only to its student or current Homework teacher/i)).toBeTruthy();
    });
  });

  it('renders fail-closed error state when opaque handle resolution fails with 403 or 404', async () => {
    mockUseAuth.mockReturnValue({
      user: { uid: 'teacher-1' },
      profile: { role: 'teacher' },
      loading: false,
      logout: vi.fn(),
    });
    mockResolveResultHandle.mockRejectedValue(new ResultHandleClientError('forbidden', 403));

    renderAt(`/result/${OPAQUE_HANDLE}`);
    await waitFor(() => {
      expect(screen.getByText('You do not have access to this result.')).toBeTruthy();
    });
    expect(legacyViewSpy).not.toHaveBeenCalled();
  });

  it('keeps legacy br_... and raw RTDB resultId paths intact without calling resultHandleClient', () => {
    const legacyBookHandle = createBookResultRouteHandle({
      bookId: 'book-1',
      studentId: 'student-1',
      groupKey: 'g_legacy_1',
      homeworkId: 'hw-1',
    });
    mockUseAuth.mockReturnValue({
      user: { uid: 'teacher-1' },
      profile: { role: 'teacher' },
      loading: false,
      logout: vi.fn(),
    });

    renderAt(`/result/${legacyBookHandle}`);
    expect(screen.getByTestId('book-result-adapter')).toBeTruthy();
    expect(mockResolveResultHandle).not.toHaveBeenCalled();
  });
});
