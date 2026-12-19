import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { BookResultAdapter, resetBookResultAdapterCacheForTests } from './BookResultAdapter';
import type { BookResultBrowserClient, BookResultRouteAddress } from '../../services/bookResult.browser';
import type { BookResultAttemptDetail, BookResultGroupSummary } from '../../services/book-activity/results/bookResult.types';

vi.mock('../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));

vi.mock('../layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="student-layout">{children}</div>,
}));

vi.mock('./BookGroupedResultView', () => ({
  BookGroupedResultView: ({ group }: { group: BookResultGroupSummary }) => (
    <div data-testid="book-grouped-result-view">{group.groupKey}</div>
  ),
}));

const OPAQUE_HANDLE = `rh1_k1_${'c'.repeat(56)}`;

const ADDRESS: BookResultRouteAddress = {
  bookId: 'book-1',
  studentId: 'student-1',
  groupKey: 'g_activity_opaque_1',
  homeworkId: 'hw-1',
};

const GROUP: BookResultGroupSummary = {
  groupKey: ADDRESS.groupKey,
  recipientId: ADDRESS.studentId,
  studentId: ADDRESS.studentId,
  activityId: 'act-1',
  attemptCount: 1,
  latestAttemptId: 'att-1',
  contexts: [{ contextId: 'hw-1', deliveryId: 'del-1', surface: 'homework', attemptCount: 1 }],
  attempts: [{
    attemptId: 'att-1',
    resultId: 'att-1:result',
    studentId: ADDRESS.studentId,
    recipientId: ADDRESS.studentId,
    activityId: 'act-1',
    attemptNumber: 1,
    submittedAt: '2026-10-01T10:00:00.000Z',
    surface: 'homework',
    contextId: 'hw-1',
    deliveryContextId: 'hw-1',
    completionStatus: 'completed',
    sources: [],
    pageGroupKeys: [],
    sourceProvenance: [],
    evaluation: { status: 'graded' },
    feedback: { release: 'released' },
    completion: { status: 'completed' },
  } as unknown as BookResultGroupSummary['attempts'][number]],
};

const DETAIL = {
  ...GROUP.attempts[0]!,
  response: {},
} as unknown as BookResultAttemptDetail;

describe('BookResultAdapter opaque resolvedAddress support', () => {
  beforeEach(() => {
    resetBookResultAdapterCacheForTests();
  });

  it('uses supplied resolvedAddress directly when routeHandle is an opaque rh1_... handle', async () => {
    const client: BookResultBrowserClient = {
      readGroup: vi.fn(async () => GROUP),
      readDetail: vi.fn(async () => DETAIL),
      releaseFeedback: vi.fn(),
    };

    render(
      <BookResultAdapter
        routeHandle={OPAQUE_HANDLE}
        resolvedAddress={ADDRESS}
        viewerRole="teacher"
        viewerId="teacher-1"
        client={client}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('book-grouped-result-view').textContent).toBe(ADDRESS.groupKey);
    });
    expect(client.readGroup).toHaveBeenCalledWith(ADDRESS);
    expect(client.readDetail).toHaveBeenCalledWith(ADDRESS, 'att-1:result');
  });
});
