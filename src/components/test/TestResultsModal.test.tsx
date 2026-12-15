import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const {
  mockGetStudentSessionResult,
  mockGetStudentResults,
  mockGetTestResult,
  mockGeneratePerformanceFeedback,
  mockGetPlayerId,
  mockGet,
} = vi.hoisted(() => ({
  mockGetStudentSessionResult: vi.fn(),
  mockGetStudentResults: vi.fn(),
  mockGetTestResult: vi.fn(),
  mockGeneratePerformanceFeedback: vi.fn(),
  mockGetPlayerId: vi.fn(),
  mockGet: vi.fn(),
}));

vi.mock('../../services/testResults.service', () => ({
  getStudentSessionResult: (...args: any[]) => mockGetStudentSessionResult(...args),
  getStudentResults: (...args: any[]) => mockGetStudentResults(...args),
  getTestResult: (...args: any[]) => mockGetTestResult(...args),
}));

vi.mock('../../services/autoMarking.service', () => ({
  calculateBandScore: vi.fn(() => 6.5),
  generatePerformanceFeedback: (...args: any[]) => mockGeneratePerformanceFeedback(...args),
}));

vi.mock('../../services/sessionService', () => ({
  sessionService: {
    getPlayerId: (...args: any[]) => mockGetPlayerId(...args),
  },
}));

vi.mock('firebase/database', () => ({
  ref: vi.fn((_database: any, path: string) => path),
  get: (...args: any[]) => mockGet(...args),
}));

vi.mock('../../services/firebase', () => ({
  database: {},
}));

import { TestResultsModal } from './TestResultsModal';

const MOCK_RESULT = {
  resultId: 'result-1',
  sessionCode: 'SESSION-1',
  studentId: 'student-1',
  testTitle: 'THCS Grammar Review',
  testType: 'THCS-THPT',
  testSkill: 'grammar',
  percentage: 72,
  totalScore: 18,
  maxScore: 25,
  correct: 3,
  incorrect: 1,
  partialCredit: 1,
  questionResults: [
    {
      questionNumber: 1,
      isCorrect: true,
      score: 1,
      maxScore: 1,
      studentAnswer: 'A',
      correctAnswer: 'A',
      feedback: 'Solid answer.',
    },
    {
      questionNumber: 2,
      isCorrect: false,
      score: 0,
      maxScore: 1,
      studentAnswer: 'B',
      correctAnswer: 'C',
      feedback: 'Review the grammar cue.',
    },
  ],
  thcsData: {
    scaledScore: 7.2,
    sectionResults: [
      {
        sectionTitle: 'Grammar',
        totalPoints: 8,
        maxPoints: 10,
      },
    ],
    intentBreakdown: {
      grammar: { correct: 3, total: 4 },
    },
  },
};

describe('TestResultsModal release governance and native dialog behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPlayerId.mockReturnValue('student-1');
    mockGetStudentSessionResult.mockResolvedValue(MOCK_RESULT);
    mockGetStudentResults.mockResolvedValue([MOCK_RESULT]);
    mockGetTestResult.mockResolvedValue(MOCK_RESULT);
    mockGeneratePerformanceFeedback.mockReturnValue('Mock tutor feedback');
    mockGet.mockResolvedValue({
      exists: () => false,
      val: () => null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders an accessible native dialog when opened and returns null when closed', async () => {
    const { rerender } = render(
      <TestResultsModal
        opened
        onClose={vi.fn()}
        sessionCode="SESSION-1"
        reviewReleaseState="review-released"
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Test Results Analysis' });
    expect(dialog).toBeInTheDocument();
    expect(dialog.tagName).toBe('DIALOG');

    await waitFor(() => {
      expect(screen.getByText('THCS Grammar Review')).toBeInTheDocument();
    });

    rerender(
      <TestResultsModal
        opened={false}
        onClose={vi.fn()}
        sessionCode="SESSION-1"
        reviewReleaseState="review-released"
      />,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('calls onClose via Escape key, header close button, and footer Close button', async () => {
    const onClose = vi.fn();
    render(
      <TestResultsModal
        opened
        onClose={onClose}
        sessionCode="SESSION-1"
        reviewReleaseState="review-released"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('THCS Grammar Review')).toBeInTheDocument();
    });

    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close Test Results Analysis' }));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: /^Close$/i }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('keeps THCS breakdown, correct answers, and feedback hidden in locked review', async () => {
    render(
      <TestResultsModal
        opened
        onClose={vi.fn()}
        sessionCode="SESSION-1"
        reviewReleaseState="locked-review"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('THCS Grammar Review')).toBeInTheDocument();
    });

    const q2Button = screen.getByRole('button', { name: /Question 2/i });
    expect(q2Button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(q2Button);
    expect(q2Button).toHaveAttribute('aria-expanded', 'true');

    expect(screen.queryByText('Grammar')).not.toBeInTheDocument();
    expect(screen.queryByText('Correct Key')).not.toBeInTheDocument();
    expect(screen.queryByText(/Result:/)).not.toBeInTheDocument();
    expect(screen.queryByText('Mock tutor feedback')).not.toBeInTheDocument();
    expect(screen.getAllByText('Tap to view your answer').length).toBeGreaterThan(0);
  });

  it('releases review detail but keeps feedback hidden in review-released', async () => {
    render(
      <TestResultsModal
        opened
        onClose={vi.fn()}
        sessionCode="SESSION-1"
        reviewReleaseState="review-released"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('THCS Grammar Review')).toBeInTheDocument();
    });

    expect(screen.getByText('Grammar')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Question 2'));

    expect(screen.getByText('Correct Key')).toBeInTheDocument();
    expect(screen.getAllByText(/Result:/).length).toBeGreaterThan(0);
    expect(screen.queryByText('Tap to view your answer')).not.toBeInTheDocument();
    expect(screen.queryByText('Mock tutor feedback')).not.toBeInTheDocument();
  });

  it('releases feedback only in feedback-released', async () => {
    render(
      <TestResultsModal
        opened
        onClose={vi.fn()}
        sessionCode="SESSION-1"
        reviewReleaseState="feedback-released"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Mock tutor feedback')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Question 2'));

    expect(screen.getByText('Explanation')).toBeInTheDocument();
    expect(screen.getByText('Review the grammar cue.')).toBeInTheDocument();
  });

  it('stops background retry timers when the modal is closed', async () => {
    vi.useFakeTimers();

    try {
      mockGetStudentSessionResult.mockResolvedValueOnce(null);
      mockGetStudentResults.mockResolvedValueOnce([]);

      const { rerender } = render(
        <TestResultsModal
          opened
          onClose={vi.fn()}
          sessionCode="SESSION-1"
          reviewReleaseState="review-released"
        />,
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockGetStudentSessionResult).toHaveBeenCalledTimes(1);

      rerender(
        <TestResultsModal
          opened={false}
          onClose={vi.fn()}
          sessionCode="SESSION-1"
          reviewReleaseState="review-released"
        />,
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      expect(mockGetStudentSessionResult).toHaveBeenCalledTimes(1);
      expect(mockGetStudentResults).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the player latestResultId pointer when session and student indexes miss', async () => {
    mockGetStudentSessionResult.mockResolvedValueOnce(null);
    mockGetStudentResults.mockResolvedValueOnce([]);
    mockGet.mockResolvedValueOnce({
      exists: () => true,
      val: () => ({
        latestResultId: 'result-direct',
        lastTestId: 'test-1',
      }),
    });
    mockGetTestResult.mockResolvedValueOnce({
      ...MOCK_RESULT,
      resultId: 'result-direct',
    });

    render(
      <TestResultsModal
        opened
        onClose={vi.fn()}
        sessionCode="SESSION-1"
        reviewReleaseState="review-released"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('THCS Grammar Review')).toBeInTheDocument();
    });

    expect(mockGetTestResult).toHaveBeenCalledWith('result-direct');
  });

  it('renders a safe empty state when the result has no questionResults array', async () => {
    mockGetStudentSessionResult.mockResolvedValueOnce({
      ...MOCK_RESULT,
      testSkill: 'writing',
      questionResults: undefined,
    });

    render(
      <TestResultsModal
        opened
        onClose={vi.fn()}
        sessionCode="SESSION-1"
        reviewReleaseState="review-released"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('THCS Grammar Review')).toBeInTheDocument();
    });

    expect(
      screen.getByText('This writing submission does not include a per-question breakdown. Your writing result is saved, and detailed grading will appear once review is available.')
    ).toBeInTheDocument();
  });

  it('renders error alert and allows re-fetching when student ID is missing', async () => {
    mockGetPlayerId.mockReturnValueOnce(null).mockReturnValueOnce('student-1');

    render(
      <TestResultsModal
        opened
        onClose={vi.fn()}
        sessionCode="SESSION-1"
        reviewReleaseState="review-released"
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(screen.getByText('Student ID not found')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Re-fetch Results' }));

    await waitFor(() => {
      expect(screen.getByText('THCS Grammar Review')).toBeInTheDocument();
    });
  });
});
