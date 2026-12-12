import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { GlobalSearchOverlay } from './GlobalSearchOverlay';
import * as searchService from '../../services/studentMaterialSearch.service';
import * as enrollmentManager from '../../services/enrollmentManager';
import * as courseManager from '../../services/courseManager';
import * as testResultsService from '../../services/testResults.service';

vi.mock('../../services/studentMaterialSearch.service', async () => {
  const actual = await vi.importActual<typeof import('../../services/studentMaterialSearch.service')>(
    '../../services/studentMaterialSearch.service',
  );
  return {
    ...actual,
    loadAuthorizedStudentCatalogue: vi.fn(),
    clearStudentMaterialSearchCache: vi.fn(),
  };
});

vi.mock('../../services/enrollmentManager', () => ({
  getEnrollmentsByStudent: vi.fn(),
}));

vi.mock('../../services/courseManager', () => ({
  getCourse: vi.fn(),
}));

vi.mock('../../services/testResults.service', () => ({
  getStudentResults: vi.fn(),
}));

describe('GlobalSearchOverlay (PRD 0064 Task 3.5, GS-1..GS-3)', () => {
  const mockOnClose = vi.fn();
  const mockOnNavigateRoute = vi.fn();

  const enrolledClasses = [
    { id: 'cls-1', name: 'IELTS Intensive 9A', classCode: 'IELTS9A' } as never,
  ];

  const homeworkItems = [
    {
      homework: { id: 'hw-1', title: 'Cambridge 18 Reading Homework' },
      canViewFeedback: false,
      latestSubmission: { resultId: 'res-locked-hw' },
      allSubmissions: [{ resultId: 'res-locked-hw' }],
    } as never,
    {
      homework: { id: 'hw-2', title: 'Listening Practice Homework' },
      canViewFeedback: true,
      latestSubmission: { resultId: 'res-released-hw' },
      allSubmissions: [{ resultId: 'res-released-hw' }],
    } as never,
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(searchService.loadAuthorizedStudentCatalogue).mockResolvedValue([
      {
        id: 'cam18-r2',
        materialId: 'cam18-r2',
        materialKind: 'full-test',
        sourceKind: 'material_summary',
        title: 'Cambridge IELTS 18 Reading Test 2',
        skillId: 'reading',
        examType: 'ielts',
        tags: ['ielts', 'cambridge'],
        updatedAt: '2026-11-28T09:00:00.000Z',
        studentHistory: { attemptCount: 1, bestScore: 80, lastPracticed: 1733600000000 },
      },
    ]);
    vi.mocked(enrollmentManager.getEnrollmentsByStudent).mockResolvedValue([
      { courseId: 'course-ielts', studentId: 'student-1' } as never,
    ]);
    vi.mocked(courseManager.getCourse).mockResolvedValue({
      id: 'course-ielts',
      name: 'Cambridge IELTS Foundation Course',
    } as never);
    vi.mocked(testResultsService.getStudentResults).mockResolvedValue([
      {
        resultId: 'res-locked-hw',
        testTitle: 'Cambridge Locked Homework Result',
        percentage: 90,
        submittedAt: 1733600000000,
        context: { type: 'homework', homeworkId: 'hw-1' },
      },
      {
        resultId: 'res-released-hw',
        testTitle: 'Cambridge Released Homework Result',
        bandScore: 7.5,
        submittedAt: 1733500000000,
        context: { type: 'homework', homeworkId: 'hw-2' },
      },
      {
        resultId: 'res-pending',
        testTitle: 'Cambridge Pending Writing Result',
        markingStatus: 'pending-review',
        submittedAt: 1733400000000,
        context: { type: 'self_study' },
      },
    ] as never);
  });

  it('shows empty-query shortcuts (including All Books) and authorized recents', async () => {
    render(
      <GlobalSearchOverlay
        open
        isMobile={false}
        studentId="student-1"
        onClose={mockOnClose}
        enrolledClasses={enrolledClasses}
        homeworkItems={homeworkItems}
        onNavigateRoute={mockOnNavigateRoute}
      />,
    );

    expect(screen.getByRole('button', { name: 'All Books' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Recent in Library')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'All Books' }));
    expect(mockOnNavigateRoute).toHaveBeenCalledWith('STUDENT_LIBRARY_BOOKS', undefined, undefined);
  });

  it('searches across Homework, Classes & Courses, Library (+ See all handoff), and permitted Academic Record while failing closed on locked/pending results', async () => {
    render(
      <GlobalSearchOverlay
        open
        isMobile={false}
        studentId="student-1"
        onClose={mockOnClose}
        enrolledClasses={enrolledClasses}
        homeworkItems={homeworkItems}
        homeworkReleaseReady
        onNavigateRoute={mockOnNavigateRoute}
      />,
    );

    const input = screen.getByTestId('global-search-input');
    fireEvent.change(input, { target: { value: 'Cambridge' } });

    await waitFor(() => {
      expect(screen.getByText('Cambridge 18 Reading Homework')).toBeInTheDocument();
      expect(screen.getByText('Cambridge IELTS Foundation Course')).toBeInTheDocument();
      expect(screen.getByText('Cambridge IELTS 18 Reading Test 2')).toBeInTheDocument();
      expect(screen.getByText('Cambridge Released Homework Result')).toBeInTheDocument();
    });

    // Locked homework result and pending-review result MUST NOT leak (HW-8, GS-3)
    expect(screen.queryByText('Cambridge Locked Homework Result')).not.toBeInTheDocument();
    expect(screen.queryByText('Cambridge Pending Writing Result')).not.toBeInTheDocument();

    // "See all in Library" hands off query to Library
    fireEvent.click(screen.getByTestId('global-search-see-all-library'));
    expect(mockOnNavigateRoute).toHaveBeenCalledWith(
      'STUDENT_LIBRARY',
      undefined,
      expect.objectContaining({
        query: { q: 'Cambridge' },
      }),
    );
  });

  it('isolates partial provider failures without hiding healthy groups and fails closed on access_revoked', async () => {
    vi.mocked(searchService.loadAuthorizedStudentCatalogue).mockRejectedValueOnce(
      new Error('Temporary network outage'),
    );

    render(
      <GlobalSearchOverlay
        open
        isMobile={false}
        studentId="student-1"
        onClose={mockOnClose}
        enrolledClasses={enrolledClasses}
        homeworkItems={homeworkItems}
        onNavigateRoute={mockOnNavigateRoute}
      />,
    );

    fireEvent.change(screen.getByTestId('global-search-input'), { target: { value: 'Cambridge' } });

    await waitFor(() => {
      expect(screen.getByText('Library search is temporarily unavailable.')).toBeInTheDocument();
    });
    // Healthy homework group still renders
    expect(screen.getByText('Cambridge 18 Reading Homework')).toBeInTheDocument();
  });

  it('clears results and fails closed when access is revoked, ignoring slower in-flight providers', async () => {
    let resolveSlowResults!: (value: unknown[]) => void;
    vi.mocked(searchService.loadAuthorizedStudentCatalogue).mockRejectedValueOnce(
      Object.assign(new Error('PERMISSION_DENIED'), { code: 'PERMISSION_DENIED' }),
    );
    vi.mocked(testResultsService.getStudentResults).mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveSlowResults = resolve as (value: unknown[]) => void;
      }) as never,
    );

    render(
      <GlobalSearchOverlay
        open
        isMobile={false}
        studentId="student-1"
        onClose={mockOnClose}
        enrolledClasses={enrolledClasses}
        homeworkItems={homeworkItems}
        onNavigateRoute={mockOnNavigateRoute}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('global-search-access-revoked')).toBeInTheDocument();
    });
    expect(searchService.clearStudentMaterialSearchCache).toHaveBeenCalledWith('student-1');

    // Slower sibling provider resolving after denial must NOT overwrite fail-closed state
    resolveSlowResults([
      {
        resultId: 'res-late',
        testTitle: 'Cambridge Late Leaked Result',
        percentage: 95,
        submittedAt: 1733600000000,
        context: { type: 'self_study' },
      },
    ]);
    fireEvent.change(screen.getByTestId('global-search-input'), { target: { value: 'Cambridge' } });
    expect(screen.getByTestId('global-search-access-revoked')).toBeInTheDocument();
    expect(screen.queryByText('Cambridge Late Leaked Result')).not.toBeInTheDocument();
  });
});
