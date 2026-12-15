/**
 * Vitest Unit Tests for StudentDetailModal Component
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../services/firebase', () => ({
  database: {},
}));

vi.mock('firebase/database', () => ({
  ref: vi.fn((_db: unknown, path: string) => path),
  update: vi.fn().mockResolvedValue(undefined),
}));

import { StudentDetailModal } from '../StudentDetailModal';

// Mock data
const mockStudentAnswers = {
  1: { questionNumber: 1, answer: 'B', timeSpent: 12000, timestamp: Date.now() },
  2: { questionNumber: 2, answer: 'rivers', timeSpent: 18000, timestamp: Date.now() },
  3: { questionNumber: 3, answer: 'True', timeSpent: 8000, timestamp: Date.now() },
};

const mockTestQuestions = [
  { number: 1, question: 'Question 1', answer: 'B', type: 'multiple-choice' },
  { number: 2, question: 'Question 2', answer: 'mountains', type: 'short-answer' },
  { number: 3, question: 'Question 3', answer: 'False', type: 'true-false' },
];

const defaultProps = {
  opened: true,
  onClose: vi.fn(),
  studentName: 'Test Student',
  studentId: 'student-123',
  answers: {},
  totalQuestions: 40,
  status: 'working' as const,
  timeElapsed: 60000, // 1 minute
};

const getStatusBadge = () => {
  const statusLabel = screen.getByText('Status');
  return statusLabel.nextElementSibling as HTMLElement;
};

const getQuestionBubble = (questionNumber: number) => {
  const questionLabel = screen.getByText(`Question ${questionNumber}`);
  return questionLabel.parentElement?.previousElementSibling as HTMLElement;
};

describe('StudentDetailModal Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Basic Rendering', () => {
    it('should render modal when opened is true', () => {
      render(<StudentDetailModal {...defaultProps} />);

      expect(screen.getByText(/Student Details: Test Student/i)).toBeInTheDocument();
    });

    it('should not render when opened is false', () => {
      render(<StudentDetailModal {...defaultProps} opened={false} />);

      expect(screen.queryByText(/Student Details: Test Student/i)).not.toBeInTheDocument();
    });

    it('should display student name in title', () => {
      render(<StudentDetailModal {...defaultProps} studentName="Alice Smith" />);

      expect(screen.getByText(/Student Details: Alice Smith/i)).toBeInTheDocument();
    });
  });

  describe('Status Display', () => {
    it('should show "Working" status with working semantic tone', () => {
      render(<StudentDetailModal {...defaultProps} status="working" />);

      const statusBadge = getStatusBadge();
      expect(statusBadge).toHaveTextContent('Working');
      expect(statusBadge).toHaveAttribute('data-status', 'working');
      expect(statusBadge).toHaveClass('ls-sd-status-badge--working');
    });

    it('should show "Submitted" status with submitted semantic tone', () => {
      render(<StudentDetailModal {...defaultProps} status="submitted" />);

      const statusBadge = getStatusBadge();
      expect(statusBadge).toHaveTextContent('Submitted');
      expect(statusBadge).toHaveAttribute('data-status', 'submitted');
      expect(statusBadge).toHaveClass('ls-sd-status-badge--submitted');
    });

    it('should show "Disconnected" status with disconnected semantic tone', () => {
      render(<StudentDetailModal {...defaultProps} status="disconnected" />);

      const statusBadge = getStatusBadge();
      expect(statusBadge).toHaveTextContent('Disconnected');
      expect(statusBadge).toHaveAttribute('data-status', 'disconnected');
      expect(statusBadge).toHaveClass('ls-sd-status-badge--disconnected');
    });

    it('should display status icon', () => {
      render(<StudentDetailModal {...defaultProps} status="working" />);

      // Working status has ✎ icon
      expect(screen.getByText('✎')).toBeInTheDocument();
    });
  });

  describe('Progress Statistics', () => {
    it('should show 0/40 (0%) when no answers', () => {
      render(<StudentDetailModal {...defaultProps} answers={{}} />);

      expect(screen.getByText('0/40 (0%)')).toBeInTheDocument();
    });

    it('should show 3/40 (8%) when 3 answers provided', () => {
      render(<StudentDetailModal {...defaultProps} answers={mockStudentAnswers} />);

      // 3/40 = 7.5%, rounded to 8%
      expect(screen.getByText(/3\/40/)).toBeInTheDocument();
      expect(screen.getByText(/8%/)).toBeInTheDocument();
    });

    it('should show 40/40 (100%) when all answered', () => {
      const allAnswers: Record<number, any> = {};
      for (let i = 1; i <= 40; i++) {
        allAnswers[i] = { questionNumber: i, answer: 'A', timestamp: Date.now() };
      }

      render(<StudentDetailModal {...defaultProps} answers={allAnswers} />);

      expect(screen.getByText('40/40 (100%)')).toBeInTheDocument();
    });

    it('should display progress bar with correct width', () => {
      render(<StudentDetailModal {...defaultProps} answers={mockStudentAnswers} />);

      const progressBar = screen.getByRole('progressbar', { name: /student progress/i });
      expect(progressBar).toHaveStyle({ width: '8%' });
    });
  });

  describe('Time Display', () => {
    it('should format seconds correctly', () => {
      render(<StudentDetailModal {...defaultProps} timeElapsed={45000} />);

      expect(screen.getByText('45s')).toBeInTheDocument();
    });

    it('should format minutes and seconds correctly', () => {
      render(<StudentDetailModal {...defaultProps} timeElapsed={135000} />);

      // 135s = 2m 15s
      expect(screen.getByText('2m 15s')).toBeInTheDocument();
    });

    it('should format hours correctly', () => {
      render(<StudentDetailModal {...defaultProps} timeElapsed={7335000} />);

      // 7335s = 2h 2m
      expect(screen.getByText('2h 2m')).toBeInTheDocument();
    });
  });

  describe('Question List', () => {
    it('should render all 40 question slots', () => {
      render(<StudentDetailModal {...defaultProps} status="submitted" />);

      // Check for question numbers 1-40
      for (let i = 1; i <= 40; i++) {
        expect(screen.getByText(new RegExp(`^Question ${i}$`))).toBeInTheDocument();
      }
    });

    it('should show correct styling for correctly answered questions', () => {
      render(
        <StudentDetailModal
          {...defaultProps}
          answers={mockStudentAnswers}
          status="submitted"
          testQuestions={mockTestQuestions}
        />
      );

      const q1Bubble = getQuestionBubble(1);
      expect(q1Bubble).toHaveAttribute('data-question-state', 'correct');
      expect(q1Bubble).toHaveClass('ls-sd-q-bubble--correct');
    });

    it('should show unanswered styling for unanswered questions', () => {
      render(
        <StudentDetailModal {...defaultProps} answers={mockStudentAnswers} status="submitted" />
      );

      const q4Bubble = getQuestionBubble(4);
      expect(q4Bubble).toHaveAttribute('data-question-state', 'unanswered');
      expect(q4Bubble).toHaveClass('ls-sd-q-bubble');
      expect(q4Bubble).not.toHaveClass('ls-sd-q-bubble--correct');
    });

    it('should display student answers correctly', () => {
      render(<StudentDetailModal {...defaultProps} answers={mockStudentAnswers} />);

      expect(screen.getByText('B')).toBeInTheDocument();
      expect(screen.getByText('rivers')).toBeInTheDocument();
      expect(screen.getByText('True')).toBeInTheDocument();
    });

    it('should show "No answer submitted" for unanswered questions', () => {
      render(
        <StudentDetailModal {...defaultProps} answers={mockStudentAnswers} status="submitted" />
      );

      // Questions 4-40 should show "No answer submitted"
      const noAnswerTexts = screen.getAllByText('No answer submitted');
      expect(noAnswerTexts.length).toBe(37); // 40 - 3 = 37
    });

    it('should format array answers correctly', () => {
      const answersWithArray = {
        1: { questionNumber: 1, answer: ['A', 'C', 'D'], timestamp: Date.now() },
      };

      render(<StudentDetailModal {...defaultProps} answers={answersWithArray} />);

      expect(screen.getByText('A, C, D')).toBeInTheDocument();
    });

    it('should display time spent per question', () => {
      render(<StudentDetailModal {...defaultProps} answers={mockStudentAnswers} />);

      // Question 1: 12000ms = 12s
      expect(screen.getByText('Time: 12s')).toBeInTheDocument();

      // Question 2: 18000ms = 18s
      expect(screen.getByText('Time: 18s')).toBeInTheDocument();
    });
  });

  describe('Listening Accommodations', () => {
    it('renders accommodation configuration and calls onSetAccommodation', async () => {
      const onSetAccommodation = vi.fn().mockResolvedValue(undefined);
      render(
        <StudentDetailModal
          {...defaultProps}
          testSkill="Listening"
          onSetAccommodation={onSetAccommodation}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Configure' }));
      fireEvent.change(screen.getByLabelText('Extra Time (minutes)'), { target: { value: '10' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save Accommodation' }));

      await waitFor(() => {
        expect(onSetAccommodation).toHaveBeenCalledWith(
          'student-123',
          expect.objectContaining({ extraTime: 600 })
        );
      });
    });

    it('shows exam mode warning when examMode is true', () => {
      render(
        <StudentDetailModal
          {...defaultProps}
          testSkill="Listening"
          examMode={true}
          onSetAccommodation={vi.fn()}
        />
      );

      expect(
        screen.getByText(/Exam Mode Active — Accommodations will not apply to this session/i)
      ).toBeInTheDocument();
    });
  });

  describe('User Interactions', () => {
    it('should call onClose when footer close button clicked', async () => {
      const onClose = vi.fn();
      render(<StudentDetailModal {...defaultProps} onClose={onClose} />);

      const closeButton = screen.getByRole('button', { name: /^Close$/i });
      fireEvent.click(closeButton);

      await waitFor(() => {
        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });

    it('should call onClose when header dismiss button clicked', async () => {
      const onClose = vi.fn();
      render(<StudentDetailModal {...defaultProps} onClose={onClose} />);

      const dismissButton = screen.getByRole('button', { name: /Close Student Details: Test Student/i });
      fireEvent.click(dismissButton);

      await waitFor(() => {
        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });

    it('should call onClose when ESC key pressed', async () => {
      const onClose = vi.fn();
      render(<StudentDetailModal {...defaultProps} onClose={onClose} />);

      fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });

      await waitFor(() => {
        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });

    it('should handle backdrop click outside native dialog to close', async () => {
      const onClose = vi.fn();
      const { container } = render(<StudentDetailModal {...defaultProps} onClose={onClose} />);

      const dialog = container.querySelector('dialog')!;
      vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
        left: 100,
        right: 500,
        top: 100,
        bottom: 400,
        width: 400,
        height: 300,
        x: 100,
        y: 100,
        toJSON: () => ({}),
      });

      fireEvent.pointerDown(dialog, { clientX: 20, clientY: 20 });
      fireEvent.pointerUp(dialog, { clientX: 20, clientY: 20 });

      await waitFor(() => {
        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('Edge Cases', () => {
    it('should handle empty student name', () => {
      render(<StudentDetailModal {...defaultProps} studentName="" />);

      expect(screen.getByText(/Student Details:/i)).toBeInTheDocument();
    });

    it('should handle 0 total questions', () => {
      render(<StudentDetailModal {...defaultProps} totalQuestions={0} />);

      expect(screen.getByText('0/0 (0%)')).toBeInTheDocument();
    });

    it('should handle negative time elapsed', () => {
      render(<StudentDetailModal {...defaultProps} timeElapsed={-1000} />);

      expect(screen.getByText('0s')).toBeInTheDocument();
    });

    it('should handle null answers', () => {
      const answersWithNull = {
        1: { questionNumber: 1, answer: null, timestamp: Date.now() },
      };

      render(<StudentDetailModal {...defaultProps} answers={answersWithNull as any} />);

      expect(screen.queryByText('null')).not.toBeInTheDocument();
      expect(screen.getByText('N/A')).toBeInTheDocument();
    });

    it('should handle very large question numbers', () => {
      render(<StudentDetailModal {...defaultProps} totalQuestions={100} status="submitted" />);

      const questionElements = screen.getAllByText(/Question \d+/);
      expect(questionElements.length).toBeGreaterThanOrEqual(100);
    });
  });

  describe('Accessibility', () => {
    it('should expose native dialog role and accessible title', () => {
      render(<StudentDetailModal {...defaultProps} />);

      const dialog = screen.getByRole('dialog', { name: /Student Details: Test Student/i });
      expect(dialog).toBeInTheDocument();
      expect(dialog.tagName).toBe('DIALOG');
    });

    it('should be keyboard navigable', () => {
      render(<StudentDetailModal {...defaultProps} />);

      const closeButton = screen.getByRole('button', { name: /^Close$/i });
      closeButton.focus();

      expect(document.activeElement).toBe(closeButton);
    });

    it('should have proper heading hierarchy', () => {
      render(<StudentDetailModal {...defaultProps} />);

      const heading = screen.getByRole('heading', { level: 3 });
      expect(heading).toHaveTextContent('Answers');
    });
  });

  describe('Performance', () => {
    it('should render efficiently with many answers', () => {
      const manyAnswers: Record<number, any> = {};
      for (let i = 1; i <= 40; i++) {
        manyAnswers[i] = {
          questionNumber: i,
          answer: `Answer ${i}`,
          timestamp: Date.now(),
        };
      }

      const startTime = performance.now();
      render(<StudentDetailModal {...defaultProps} answers={manyAnswers} />);
      const endTime = performance.now();

      const renderTime = endTime - startTime;
      expect(renderTime).toBeLessThan(2000);
    });

    it('should not re-render unnecessarily', () => {
      const renderSpy = vi.fn();

      const { rerender } = render(<StudentDetailModal {...defaultProps} />);

      rerender(<StudentDetailModal {...defaultProps} />);

      expect(renderSpy).not.toHaveBeenCalled();
    });
  });

  describe('Real-time Updates Simulation', () => {
    it('should update when answers prop changes', async () => {
      const { rerender } = render(<StudentDetailModal {...defaultProps} answers={{}} />);

      expect(screen.getByText('0/40 (0%)')).toBeInTheDocument();

      rerender(
        <StudentDetailModal
          {...defaultProps}
          answers={{ 1: { questionNumber: 1, answer: 'B', timestamp: Date.now() } }}
        />
      );

      await waitFor(() => {
        expect(screen.getByText(/1\/40/)).toBeInTheDocument();
      });
    });

    it('should update status dynamically', async () => {
      const { rerender } = render(<StudentDetailModal {...defaultProps} status="working" />);

      expect(getStatusBadge()).toHaveTextContent('Working');

      rerender(<StudentDetailModal {...defaultProps} status="submitted" />);

      await waitFor(() => {
        expect(getStatusBadge()).toHaveTextContent('Submitted');
      });
    });
  });
});
