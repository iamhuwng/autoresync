/**
 * Student Detail Modal Component
 * Displays detailed view of individual student's test progress
 *
 * Features:
 * - Student information and status
 * - Question-by-question answer review (IELTS & THCS grouped sections)
 * - Listening test accommodations & Exam Mode guard
 * - Auto-marking summary & teacher manual re-marking
 * - Time spent per question & overall progress statistics
 */

import React, { useState, useEffect } from 'react';
import { NativeDialog } from '../assignment/NativeDialog';
// @ts-ignore - Firebase is a .js file
import { database } from '../../services/firebase';
// @ts-ignore - Firebase is a .js file
import { ref, update } from 'firebase/database';
import { calculateBandScoreFromConfig } from '../../config/scoring.config';
import './live-session-surfaces.css';

interface StudentAnswer {
  questionNumber: number;
  answer: string | string[];
  timeSpent?: number;
  timestamp?: number;
}

/** Per-student accommodation settings */
interface StudentAccommodationInput {
  extraTime?: number;
  unlimitedReplays?: boolean;
  maxReplays?: number;
  fullAudioControls?: boolean;
}

interface StudentDetailModalProps {
  /**
   * Whether modal is open
   */
  opened: boolean;

  /**
   * Close handler
   */
  onClose: () => void;

  /**
   * Student name
   */
  studentName: string;

  /**
   * Student ID
   */
  studentId: string;

  /**
   * Student answers
   */
  answers: Record<number, StudentAnswer>;

  /**
   * Total questions in test
   */
  totalQuestions: number;

  /**
   * Student status
   */
  status: 'working' | 'submitted' | 'disconnected';

  /**
   * Time elapsed (ms)
   */
  timeElapsed: number;

  /**
   * Session code for Firebase updates
   */
  sessionCode?: string;

  /**
   * Test questions with correct answers (for re-marking)
   */
  testQuestions?: Array<{
    number: number;
    question: string;
    answer: string | string[] | Record<string, string>;
    type: string;
  }>;

  /**
   * Test skill type (for showing accommodation options)
   */
  testSkill?: string;

  /**
   * Callback to set student accommodation (for listening tests)
   */
  onSetAccommodation?: (studentId: string, accommodation: StudentAccommodationInput) => Promise<void>;

  /**
   * Callback to clear student accommodation
   */
  onClearAccommodation?: (studentId: string) => Promise<void>;

  /**
   * Current accommodation for this student (if any)
   */
  currentAccommodation?: StudentAccommodationInput | null;

  /**
   * PRD-0018 Task 10.6: Whether exam mode is active (disables accommodations)
   */
  examMode?: boolean;

  /**
   * PRD-0028: THCS section data for grouped answer view
   */
  thcsSections?: Array<{
    id: string;
    name: string;
    questions: Array<{
      questionNumber: number;
      type: string;
      questionText: string;
      correctAnswer?: string;
      options?: string[];
      sentenceTemplate?: string;
      blankAnswers?: Array<{ answer: string; alternatives?: string[] }>;
      originalSentence?: string;
      modelAnswers?: string[];
    }>;
  }>;

  /**
   * PRD-0028: THCS grading results per question
   */
  thcsResults?: Record<number, {
    pointsEarned?: number;
    isCorrect?: boolean;
    writingResult?: {
      teacherScore?: number;
      teacherFeedback?: string;
      gradingTier?: string;
    };
  }>;
}

export const StudentDetailModal: React.FC<StudentDetailModalProps> = ({
  opened,
  onClose,
  studentName,
  studentId,
  answers,
  totalQuestions,
  status,
  timeElapsed,
  sessionCode,
  testQuestions,
  testSkill,
  onSetAccommodation,
  onClearAccommodation,
  currentAccommodation,
  examMode = false,
  thcsSections,
  thcsResults,
}) => {
  // Re-marking state
  const [isReMarking, setIsReMarking] = useState(false);
  const [manualMarks, setManualMarks] = useState<Record<number, boolean>>({});
  const [isSubmittingRemarks, setIsSubmittingRemarks] = useState(false);

  // Accommodation state (for listening tests)
  const [showAccommodationPanel, setShowAccommodationPanel] = useState(false);
  const [accommodationForm, setAccommodationForm] = useState<StudentAccommodationInput>({
    extraTime: currentAccommodation?.extraTime || 0,
    unlimitedReplays: currentAccommodation?.unlimitedReplays || false,
    maxReplays: currentAccommodation?.maxReplays || 2,
    fullAudioControls: currentAccommodation?.fullAudioControls || false,
  });
  const [isSavingAccommodation, setIsSavingAccommodation] = useState(false);

  // Fallback Escape handler for environments without native HTMLDialogElement.showModal() (e.g., jsdom)
  useEffect(() => {
    if (!opened) return;
    const supportsShowModal =
      typeof HTMLDialogElement !== 'undefined' &&
      typeof HTMLDialogElement.prototype.showModal === 'function';
    if (supportsShowModal) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmittingRemarks) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [opened, isSubmittingRemarks, onClose]);

  // Update form when currentAccommodation changes
  useEffect(() => {
    if (currentAccommodation) {
      setAccommodationForm({
        extraTime: currentAccommodation.extraTime || 0,
        unlimitedReplays: currentAccommodation.unlimitedReplays || false,
        maxReplays: currentAccommodation.maxReplays || 2,
        fullAudioControls: currentAccommodation.fullAudioControls || false,
      });
    }
  }, [currentAccommodation]);

  // Handle saving accommodation
  const handleSaveAccommodation = async () => {
    if (!onSetAccommodation || isSavingAccommodation) return;

    setIsSavingAccommodation(true);
    try {
      await onSetAccommodation(studentId, accommodationForm);
      setShowAccommodationPanel(false);
    } catch (error) {
      console.error('Failed to save accommodation:', error);
    } finally {
      setIsSavingAccommodation(false);
    }
  };

  // Handle clearing accommodation
  const handleClearAccommodation = async () => {
    if (!onClearAccommodation || isSavingAccommodation) return;

    const confirmed = window.confirm('Clear all accommodations for this student?');
    if (!confirmed) return;

    setIsSavingAccommodation(true);
    try {
      await onClearAccommodation(studentId);
      setAccommodationForm({
        extraTime: 0,
        unlimitedReplays: false,
        maxReplays: 2,
        fullAudioControls: false,
      });
      setShowAccommodationPanel(false);
    } catch (error) {
      console.error('Failed to clear accommodation:', error);
    } finally {
      setIsSavingAccommodation(false);
    }
  };

  // Initialize manual marks from existing answers when entering re-marking mode
  const initializeReMarking = () => {
    if (!testQuestions) return;

    const initialMarks: Record<number, boolean> = {};
    testQuestions.forEach((question) => {
      const studentAnswer = answers[question.number]?.answer;
      if (studentAnswer !== undefined) {
        // Auto-mark based on correct answer
        let isCorrect = false;
        if (Array.isArray(question.answer) && Array.isArray(studentAnswer)) {
          isCorrect =
            JSON.stringify([...question.answer].sort()) ===
            JSON.stringify([...studentAnswer].sort());
        } else if (
          typeof question.answer === 'object' &&
          typeof studentAnswer === 'object' &&
          !Array.isArray(question.answer) &&
          !Array.isArray(studentAnswer)
        ) {
          const correctAnswers = question.answer as Record<string, string>;
          const studentAnswers = studentAnswer as Record<string, string>;
          isCorrect = Object.keys(correctAnswers).every(
            (key) => correctAnswers[key] === studentAnswers[key]
          );
        } else {
          const normalize = (text: string) => text.toLowerCase().trim().replace(/\s+/g, ' ');
          isCorrect = normalize(String(studentAnswer)) === normalize(String(question.answer));
        }
        initialMarks[question.number] = isCorrect;
      }
    });
    setManualMarks(initialMarks);
    setIsReMarking(true);
  };

  // Toggle mark for a question
  const toggleMark = (questionNumber: number) => {
    setManualMarks((prev) => ({
      ...prev,
      [questionNumber]: !prev[questionNumber],
    }));
  };

  // Submit re-marking
  const handleSubmitRemarks = async () => {
    if (!sessionCode || !studentId || isSubmittingRemarks) return;

    const confirmed = window.confirm(
      'Are you sure you want to submit these marks? This will override the auto-marking and notify the student.'
    );

    if (!confirmed) return;

    setIsSubmittingRemarks(true);

    try {
      // Calculate scores
      const correctCount = Object.values(manualMarks).filter(Boolean).length;
      const totalScore = correctCount;
      const maxScore = totalQuestions;
      const percentage = Math.round((correctCount / totalQuestions) * 100);
      const bandScore = calculateBandScoreFromConfig(percentage);

      // Prepare re-mark details
      const reMarkDetails: Record<string, number> = {};
      Object.entries(manualMarks).forEach(([qNum, isCorrect]) => {
        reMarkDetails[qNum] = isCorrect ? 1 : 0;
      });

      // Update Firebase
      const playerRef = ref(database, `game_sessions/${sessionCode}/players/${studentId}`);
      await update(playerRef, {
        isReMarked: true,
        reMarkTimestamp: Date.now(),
        correctCount,
        score: totalScore,
        maxScore,
        percentage,
        bandScore,
        reMarkDetails,
      });

      alert('Re-marking submitted successfully! The student will be notified.');
      setIsReMarking(false);
    } catch (error) {
      console.error('Error submitting re-marks:', error);
      alert('Failed to submit re-marks. Please try again.');
    } finally {
      setIsSubmittingRemarks(false);
    }
  };

  /**
   * Get status display
   */
  const getStatusDisplay = () => {
    switch (status) {
      case 'submitted':
        return { label: 'Submitted', icon: '✓', modifier: 'submitted' as const };
      case 'disconnected':
        return { label: 'Disconnected', icon: '⚠', modifier: 'disconnected' as const };
      default:
        return { label: 'Working', icon: '✎', modifier: 'working' as const };
    }
  };

  const statusDisplay = getStatusDisplay();

  /**
   * Format time
   */
  const formatTime = (ms: number): string => {
    const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
    const seconds = Math.floor(safeMs / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);

    if (hours > 0) {
      return `${hours}h ${minutes % 60}m`;
    }
    if (minutes > 0) {
      return `${minutes}m ${seconds % 60}s`;
    }
    return `${seconds}s`;
  };

  /**
   * Calculate statistics
   */
  const answeredCount = Object.keys(answers || {}).length;
  const progress = totalQuestions > 0
    ? Math.round((answeredCount / totalQuestions) * 100)
    : 0;

  /**
   * Format answer display
   */
  const formatAnswer = (answer: string | string[] | Record<string, string>): string => {
    if (Array.isArray(answer)) {
      return answer.join(', ');
    }
    if (typeof answer === 'object' && answer !== null) {
      // Format dropdown matching answers as "key1: value1, key2: value2"
      return Object.entries(answer)
        .map(([key, value]) => `${key}: ${value}`)
        .join(', ');
    }
    return String(answer);
  };

  /**
   * Check if an answer is correct
   */
  const checkAnswerCorrectness = React.useCallback((questionNumber: number, studentAnswer: any): boolean => {
    if (!testQuestions || !studentAnswer) return false;

    const question = testQuestions.find((q) => q.number === questionNumber);
    if (!question || !question.answer) return false;

    const correctAnswer = question.answer;

    // Handle different answer types
    if (Array.isArray(correctAnswer) && Array.isArray(studentAnswer)) {
      // Multiple select - arrays must match
      return (
        JSON.stringify([...correctAnswer].sort()) ===
        JSON.stringify([...studentAnswer].sort())
      );
    } else if (
      typeof correctAnswer === 'object' &&
      typeof studentAnswer === 'object' &&
      !Array.isArray(correctAnswer) &&
      !Array.isArray(studentAnswer)
    ) {
      // Dropdown matching - object comparison
      const correctAnswers = correctAnswer as Record<string, string>;
      const studentAnswers = studentAnswer as Record<string, string>;
      return Object.keys(correctAnswers).every(
        (key) => correctAnswers[key] === studentAnswers[key]
      );
    } else {
      // Simple text/choice comparison
      const normalize = (text: any) => String(text).toLowerCase().trim().replace(/\s+/g, ' ');
      return normalize(studentAnswer) === normalize(correctAnswer);
    }
  }, [testQuestions]);

  /**
   * Calculate correct/incorrect counts for auto-marking display
   */
  const autoMarkingStats = React.useMemo(() => {
    if (!testQuestions || !answers) {
      return { correct: 0, incorrect: 0, unanswered: totalQuestions };
    }

    let correct = 0;
    let incorrect = 0;
    let unanswered = 0;

    for (let i = 1; i <= totalQuestions; i++) {
      const answer = answers[i];
      if (!answer?.answer) {
        unanswered++;
      } else {
        const isCorrect = checkAnswerCorrectness(i, answer.answer);
        if (isCorrect) {
          correct++;
        } else {
          incorrect++;
        }
      }
    }

    return { correct, incorrect, unanswered };
  }, [answers, testQuestions, totalQuestions, checkAnswerCorrectness]);

  /**
   * Create question list with status and correctness
   * During test (before submission): only show answered questions
   * After submission: show all questions
   */
  const questionList = React.useMemo(() => {
    const allQuestions = Array.from({ length: totalQuestions }, (_, i) => {
      const questionNum = i + 1;
      const answer = answers ? answers[questionNum] : null;
      const isCorrect = answer?.answer ? checkAnswerCorrectness(questionNum, answer.answer) : null;

      return {
        number: questionNum,
        hasAnswer: !!answer,
        answer: answer?.answer,
        timeSpent: answer?.timeSpent,
        isCorrect, // null if no answer, true/false if answered
      };
    });

    // If student hasn't submitted yet, only show answered questions
    if (status !== 'submitted') {
      return allQuestions.filter((q) => q.hasAnswer);
    }

    // After submission, show all questions
    return allQuestions;
  }, [answers, totalQuestions, status, checkAnswerCorrectness]);

  const footerContent = (
    <>
      <div className="ls-sd-footer-left">
        {status === 'submitted' && testQuestions && sessionCode && (
          !isReMarking ? (
            <button
              type="button"
              className="assignment-dialog__btn assignment-dialog__btn--warning"
              onClick={initializeReMarking}
            >
              Re-mark Test
            </button>
          ) : (
            <>
              <button
                type="button"
                className="assignment-dialog__btn assignment-dialog__btn--primary"
                onClick={handleSubmitRemarks}
                disabled={isSubmittingRemarks}
              >
                {isSubmittingRemarks ? 'Submitting...' : '✓ Submit Re-marks'}
              </button>
              <button
                type="button"
                className="assignment-dialog__btn assignment-dialog__btn--secondary"
                onClick={() => {
                  setIsReMarking(false);
                  setManualMarks({});
                }}
                disabled={isSubmittingRemarks}
              >
                Cancel
              </button>
              <div className="ls-sd-remark-count">
                Correct: {Object.values(manualMarks).filter(Boolean).length}/{Object.keys(manualMarks).length}
              </div>
            </>
          )
        )}
      </div>

      <button
        type="button"
        className="assignment-dialog__btn assignment-dialog__btn--primary"
        onClick={onClose}
        disabled={isSubmittingRemarks}
      >
        Close
      </button>
    </>
  );

  return (
    <NativeDialog
      opened={opened}
      onClose={onClose}
      title={`Student Details: ${studentName}`}
      size="lg"
      flushBody
      busy={isSubmittingRemarks}
      className="ls-student-detail-dialog"
      footer={footerContent}
    >
      {/* Student Info Section */}
      <div className="ls-sd-summary">
        <div className="ls-sd-metrics-grid">
          {/* Status */}
          <div>
            <div className="ls-sd-metric-label">Status</div>
            <div
              className={`ls-sd-status-badge ls-sd-status-badge--${statusDisplay.modifier}`}
              data-status={statusDisplay.modifier}
            >
              <span aria-hidden="true">{statusDisplay.icon}</span>
              <span>{statusDisplay.label}</span>
            </div>
          </div>

          {/* Time Elapsed */}
          <div>
            <div className="ls-sd-metric-label">Time Elapsed</div>
            <div className="ls-sd-elapsed-value">{formatTime(timeElapsed)}</div>
          </div>
        </div>

        {/* Progress Bar */}
        <div>
          <div className="ls-sd-progress-header">
            <span className="ls-sd-metric-label" style={{ marginBottom: 0 }}>Progress</span>
            <span className="ls-sd-progress-value">
              {answeredCount}/{totalQuestions} ({progress}%)
            </span>
          </div>

          <div className="ls-sd-progress-track">
            <div
              className={`ls-sd-progress-fill ${
                status === 'submitted'
                  ? 'ls-sd-progress-fill--submitted'
                  : 'ls-sd-progress-fill--working'
              }`}
              style={{ width: `${progress}%` }}
              role="progressbar"
              aria-label="Student progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
            />
          </div>
        </div>
      </div>

      {/* Listening Test Accommodations */}
      {testSkill === 'Listening' && onSetAccommodation && (
        <div
          className={`ls-sd-accommodations${examMode ? ' ls-sd-accommodations--exam' : ''}`}
        >
          {/* PRD-0018 Task 10.6: Exam Mode Warning */}
          {examMode && (
            <div className="ls-sd-exam-warning">
              <span aria-hidden="true">⚠</span>
              <span>Exam Mode Active — Accommodations will not apply to this session</span>
            </div>
          )}
          <div className="ls-sd-accommodations-header">
            <div className="ls-sd-accommodations-title">
              Student Accommodations {examMode && '(Disabled)'}
            </div>
            <button
              type="button"
              onClick={() => setShowAccommodationPanel(!showAccommodationPanel)}
              className={`ls-sd-accommodations-toggle${
                showAccommodationPanel ? ' ls-sd-accommodations-toggle--active' : ''
              }`}
            >
              {showAccommodationPanel ? 'Hide' : 'Configure'}
            </button>
          </div>

          {/* Current accommodation status */}
          {currentAccommodation && !showAccommodationPanel && (
            <div className="ls-sd-accommodations-active">
              <strong>Active:</strong>
              {currentAccommodation.extraTime ? ` +${Math.round(currentAccommodation.extraTime / 60)}min time` : ''}
              {currentAccommodation.unlimitedReplays
                ? ' • Unlimited replays'
                : currentAccommodation.maxReplays
                  ? ` • ${currentAccommodation.maxReplays} replays`
                  : ''}
              {currentAccommodation.fullAudioControls ? ' • Full controls' : ''}
            </div>
          )}

          {/* Accommodation configuration panel */}
          {showAccommodationPanel && (
            <div className="ls-sd-accommodations-form">
              {/* Extra Time */}
              <div>
                <label className="ls-sd-field-label" htmlFor={`extra-time-${studentId}`}>
                  Extra Time (minutes)
                </label>
                <select
                  id={`extra-time-${studentId}`}
                  className="assignment-dialog__select"
                  value={accommodationForm.extraTime ? accommodationForm.extraTime / 60 : 0}
                  onChange={(e) =>
                    setAccommodationForm((prev) => ({
                      ...prev,
                      extraTime: Number(e.target.value) * 60,
                    }))
                  }
                >
                  <option value={0}>No extra time</option>
                  <option value={5}>+5 minutes</option>
                  <option value={10}>+10 minutes</option>
                  <option value={15}>+15 minutes</option>
                  <option value={30}>+30 minutes</option>
                </select>
              </div>

              {/* Replay Settings */}
              <div>
                <label className="ls-sd-checkbox-label">
                  <input
                    type="checkbox"
                    checked={accommodationForm.unlimitedReplays || false}
                    onChange={(e) =>
                      setAccommodationForm((prev) => ({
                        ...prev,
                        unlimitedReplays: e.target.checked,
                      }))
                    }
                  />
                  Unlimited Audio Replays
                </label>
              </div>

              {!accommodationForm.unlimitedReplays && (
                <div>
                  <label className="ls-sd-field-label" htmlFor={`max-replays-${studentId}`}>
                    Max Replays (override)
                  </label>
                  <select
                    id={`max-replays-${studentId}`}
                    className="assignment-dialog__select"
                    value={accommodationForm.maxReplays || 2}
                    onChange={(e) =>
                      setAccommodationForm((prev) => ({
                        ...prev,
                        maxReplays: Number(e.target.value),
                      }))
                    }
                  >
                    <option value={1}>1 replay</option>
                    <option value={2}>2 replays</option>
                    <option value={3}>3 replays</option>
                    <option value={5}>5 replays</option>
                  </select>
                </div>
              )}

              {/* Full Audio Controls */}
              <div>
                <label className="ls-sd-checkbox-label">
                  <input
                    type="checkbox"
                    checked={accommodationForm.fullAudioControls || false}
                    onChange={(e) =>
                      setAccommodationForm((prev) => ({
                        ...prev,
                        fullAudioControls: e.target.checked,
                      }))
                    }
                  />
                  Enable All Audio Controls (pause, seek, speed)
                </label>
              </div>

              {/* Action Buttons */}
              <div className="ls-sd-accommodations-actions">
                <button
                  type="button"
                  className="assignment-dialog__btn assignment-dialog__btn--warning"
                  onClick={handleSaveAccommodation}
                  disabled={isSavingAccommodation}
                  style={{ flex: 1 }}
                >
                  {isSavingAccommodation ? 'Saving...' : 'Save Accommodation'}
                </button>
                {currentAccommodation && (
                  <button
                    type="button"
                    className="assignment-dialog__btn assignment-dialog__btn--danger"
                    onClick={handleClearAccommodation}
                    disabled={isSavingAccommodation}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Auto-Marking Summary */}
      {testQuestions && answeredCount > 0 && (
        <div className="ls-sd-automark">
          <div className="ls-sd-automark-title">Auto-Marking Results</div>
          <div className="ls-sd-automark-grid">
            <div className="ls-sd-automark-cell">
              <div className="ls-sd-automark-count ls-sd-automark-count--correct">
                {autoMarkingStats.correct}
              </div>
              <div className="ls-sd-automark-caption">Correct</div>
            </div>
            <div className="ls-sd-automark-cell">
              <div className="ls-sd-automark-count ls-sd-automark-count--incorrect">
                {autoMarkingStats.incorrect}
              </div>
              <div className="ls-sd-automark-caption">Incorrect</div>
            </div>
            <div className="ls-sd-automark-cell">
              <div className="ls-sd-automark-count ls-sd-automark-count--unanswered">
                {autoMarkingStats.unanswered}
              </div>
              <div className="ls-sd-automark-caption">Unanswered</div>
            </div>
          </div>
          {autoMarkingStats.correct + autoMarkingStats.incorrect > 0 && (
            <div className="ls-sd-automark-score">
              Score: {autoMarkingStats.correct}/{autoMarkingStats.correct + autoMarkingStats.incorrect}
              {' '}({Math.round((autoMarkingStats.correct / (autoMarkingStats.correct + autoMarkingStats.incorrect)) * 100) || 0}%)
            </div>
          )}
        </div>
      )}

      {/* Questions List */}
      <div className="ls-sd-answers-section">
        <h3 className="ls-sd-answers-heading">
          {status === 'submitted'
            ? `Answers (${answeredCount}/${totalQuestions} answered)`
            : `Answers (${answeredCount} answered so far)`}
        </h3>

        <div className="ls-sd-question-list">
          {/* PRD-0028: THCS grouped section view */}
          {thcsSections && thcsSections.length > 0 ? (
            thcsSections.map((section) => (
              <div key={section.id} className="ls-sd-thcs-section">
                {/* Section header */}
                <div className="ls-sd-thcs-section-header">{section.name}</div>
                {section.questions.map((sq) => {
                  const studentAnswer = answers?.[sq.questionNumber];
                  const hasAnswer = !!studentAnswer;
                  const result = thcsResults?.[sq.questionNumber];
                  const isMCQ =
                    sq.type.includes('mcq') ||
                    sq.type.includes('pronunciation') ||
                    sq.type.includes('word-stress') ||
                    sq.type.includes('dialogue') ||
                    sq.type.includes('reading-comprehension') ||
                    sq.type.includes('reading-announcement') ||
                    sq.type.includes('sentence-arrangement') ||
                    sq.type.includes('closest-meaning') ||
                    sq.type.includes('error-identification') ||
                    sq.type.includes('synonym') ||
                    sq.type.includes('antonym') ||
                    sq.type.includes('word-reference') ||
                    sq.type.includes('reading-cloze-mcq') ||
                    sq.type.includes('sign-notice');
                  const isWriting =
                    sq.type === 'sentence-rewrite' || sq.type === 'sentence-rewrite-keyword';
                  const isFillIn = sq.type === 'verb-form' || sq.type === 'word-form';
                  const isCorrect =
                    result?.isCorrect ??
                    (hasAnswer && isMCQ && sq.correctAnswer
                      ? String(studentAnswer?.answer) === sq.correctAnswer
                      : null);

                  const cardModifier =
                    isCorrect === true
                      ? ' ls-sd-thcs-card--correct'
                      : isCorrect === false
                        ? ' ls-sd-thcs-card--incorrect'
                        : '';
                  const qNumModifier =
                    isCorrect === true
                      ? ' ls-sd-thcs-qnum--correct'
                      : isCorrect === false
                        ? ' ls-sd-thcs-qnum--incorrect'
                        : '';

                  return (
                    <div
                      key={sq.questionNumber}
                      className={`ls-sd-thcs-card${cardModifier}`}
                    >
                      <div className="ls-sd-thcs-card-head">
                        <span className={`ls-sd-thcs-qnum${qNumModifier}`}>
                          Q{sq.questionNumber}
                        </span>
                        {isMCQ && hasAnswer && (
                          <span aria-hidden="true">{isCorrect ? '✓' : '✕'}</span>
                        )}
                        {isWriting && (
                          <span className="ls-sd-tag ls-sd-tag--writing">Writing</span>
                        )}
                        {isFillIn && (
                          <span className="ls-sd-tag ls-sd-tag--fillin">Fill-in</span>
                        )}
                      </div>

                      {/* MCQ answer display */}
                      {isMCQ && (
                        <div className="ls-sd-thcs-row">
                          <span className="ls-sd-thcs-meta">Answer:</span>
                          <span className={isCorrect ? 'ls-sd-text-correct' : 'ls-sd-text-incorrect'}>
                            {hasAnswer ? String(studentAnswer?.answer) : '—'}
                          </span>
                          {!isCorrect && sq.correctAnswer && (
                            <span className="ls-sd-text-correct" style={{ fontStyle: 'italic' }}>
                              ({sq.correctAnswer})
                            </span>
                          )}
                        </div>
                      )}

                      {/* Fill-in side-by-side */}
                      {isFillIn && (
                        <div className="ls-sd-thcs-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '0.2rem' }}>
                          <div className="ls-sd-thcs-row">
                            <span className="ls-sd-thcs-meta">Student:</span>
                            <span style={{ fontWeight: 600 }}>
                              {hasAnswer ? String(studentAnswer?.answer) : '—'}
                            </span>
                          </div>
                          {sq.blankAnswers && sq.blankAnswers[0] && (
                            <div className="ls-sd-thcs-row">
                              <span className="ls-sd-thcs-meta">Correct:</span>
                              <span className="ls-sd-text-correct">
                                {sq.blankAnswers[0].answer}
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Writing answer with grade */}
                      {isWriting && (
                        <div style={{ fontSize: '0.82rem' }}>
                          <div style={{ marginBottom: '0.25rem' }}>
                            <strong>Student:</strong>{' '}
                            {hasAnswer ? (
                              String(studentAnswer?.answer)
                            ) : (
                              <em className="ls-sd-unanswered-text">No answer</em>
                            )}
                          </div>
                          {sq.modelAnswers && sq.modelAnswers.length > 0 && (
                            <div className="ls-sd-text-correct" style={{ marginBottom: '0.25rem' }}>
                              <strong>Model:</strong> {sq.modelAnswers[0]}
                            </div>
                          )}
                          {result?.writingResult?.gradingTier === 'teacher-graded' && (
                            <div className="ls-sd-thcs-graded-box">
                              <span style={{ fontWeight: 700 }}>
                                Score: {result.writingResult.teacherScore}
                              </span>
                              {result.writingResult.teacherFeedback && (
                                <p style={{ margin: '0.25rem 0 0', fontSize: '0.78rem', fontStyle: 'italic' }}>
                                  {result.writingResult.teacherFeedback}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Section score */}
                {thcsResults && (
                  <div className="ls-sd-thcs-section-score">
                    Section:{' '}
                    {section.questions
                      .reduce((sum, q) => sum + (thcsResults[q.questionNumber]?.pointsEarned || 0), 0)
                      .toFixed(1)}{' '}
                    pts
                  </div>
                )}
              </div>
            ))
          ) : (
            questionList.map((q) => {
              const questionState = q.hasAnswer
                ? testQuestions
                  ? q.isCorrect
                    ? 'correct'
                    : 'incorrect'
                  : 'answered'
                : 'unanswered';

              const cardClass =
                questionState === 'unanswered'
                  ? 'ls-sd-question-card'
                  : `ls-sd-question-card ls-sd-question-card--${questionState}`;

              const bubbleClass =
                questionState === 'unanswered'
                  ? 'ls-sd-q-bubble'
                  : `ls-sd-q-bubble ls-sd-q-bubble--${questionState}`;

              return (
                <div key={q.number} className={cardClass}>
                  {/* Question Number with Correctness Indicator */}
                  <div className={bubbleClass} data-question-state={questionState}>
                    {q.number}
                    {q.hasAnswer && testQuestions && (
                      <div
                        className={`ls-sd-q-bubble-mark ${
                          q.isCorrect
                            ? 'ls-sd-q-bubble-mark--correct'
                            : 'ls-sd-q-bubble-mark--incorrect'
                        }`}
                        aria-hidden="true"
                      >
                        {q.isCorrect ? '✓' : '✗'}
                      </div>
                    )}
                  </div>

                  {/* Answer Details */}
                  <div className="ls-sd-q-body">
                    <div className="ls-sd-q-label">Question {q.number}</div>

                    {q.hasAnswer ? (
                      <>
                        <div className="ls-sd-q-answer-row">
                          <div className="ls-sd-q-answer-text">
                            {q.answer ? formatAnswer(q.answer) : 'N/A'}
                          </div>

                          {/* Correctness Label */}
                          {testQuestions && (
                            <span
                              className={`ls-sd-correctness-pill ${
                                q.isCorrect
                                  ? 'ls-sd-correctness-pill--correct'
                                  : 'ls-sd-correctness-pill--incorrect'
                              }`}
                            >
                              {q.isCorrect ? 'Correct' : 'Incorrect'}
                            </span>
                          )}
                        </div>

                        {/* Show correct answer if incorrect */}
                        {testQuestions && !q.isCorrect && (() => {
                          const correctQuestion = testQuestions.find((tq) => tq.number === q.number);
                          if (correctQuestion?.answer) {
                            return (
                              <div className="ls-sd-correct-hint">
                                Correct answer: {formatAnswer(correctQuestion.answer)}
                              </div>
                            );
                          }
                          return null;
                        })()}

                        {q.timeSpent && (
                          <div className="ls-sd-time-spent">
                            Time: {formatTime(q.timeSpent)}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="ls-sd-unanswered-text">No answer submitted</div>
                    )}
                  </div>

                  {/* Re-marking Toggle */}
                  {isReMarking && q.hasAnswer && (
                    <div style={{ flexShrink: 0 }}>
                      <button
                        type="button"
                        onClick={() => toggleMark(q.number)}
                        className={`ls-sd-remark-toggle ${
                          manualMarks[q.number]
                            ? 'ls-sd-remark-toggle--correct'
                            : 'ls-sd-remark-toggle--incorrect'
                        }`}
                        title={manualMarks[q.number] ? 'Mark as Incorrect' : 'Mark as Correct'}
                        aria-label={
                          manualMarks[q.number]
                            ? `Mark Question ${q.number} as Incorrect`
                            : `Mark Question ${q.number} as Correct`
                        }
                      >
                        {manualMarks[q.number] ? '✓' : '✗'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </NativeDialog>
  );
};
