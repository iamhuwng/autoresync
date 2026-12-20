// @ts-nocheck
/**
 * Student Test Results Page
 * Displays test results with detailed feedback for students
 * 
 * Features:
 * - Overall score and percentage
 * - IELTS band score
 * - Performance feedback
 * - Question-by-question review
 * - Correct/incorrect highlighting
 * - Answer comparison
 */

import React, { useState, useEffect, lazy, Suspense } from 'react';
import { useLocation, useParams } from 'react-router-dom';
// @ts-ignore
import { auth } from '../services/firebase';
import { Card, CardBody, toast } from '../components/modern';
import { Button } from '../components/modern';
import {
  calculateBandScore,
  generatePerformanceFeedback,
  TestMarkingResult,
  Question,
} from '../services/autoMarking.service';
import { generateCertificatePDF, isPDFGenerationAvailable } from '../utils/pdfCertificate';
import { TestResultRecord, getStudentSessionResult, getTestResult } from '../services/testResults.service';
import { WritingSpeakingPlaceholder } from '../components/test/WritingSpeakingPlaceholder';
import { getCourseAverage } from '../services/resultsService';
import { FeedbackDisplay } from '../components/feedback/FeedbackDisplay';
import { getSubmission } from '../services/writingSubmissionService';
import type { WritingSubmission } from '../types/ielts-writing.types';
import { FEATURE_IDS } from '../config/featureRegistry';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useAppNavigate } from '../hooks/useAppNavigate';
import {
  formatResultHandleMintError,
  mintResultHandleOrFail,
} from '../services/resultHandleNavigation';
import { useScreenSize } from '../core/platform';
import { StudentLayout } from '../components/layout/StudentLayout';
import { mobileStyles, studentTokens } from '../components/layout/studentLayoutStyles';
import {
  isSourceMaterialRemovedResult,
  ORIGINAL_MATERIAL_REMOVED_LABEL,
} from '../services/resultSourceMaterialRemoval';


// PRD-0030 Task 6.1.1: Lazy-load WritingResultView for Writing tests
const WritingResultView = lazy(() => import('../components/writing-results/WritingResultView'));

interface TestSession {
  sessionCode: string;
  testId: string;
  quizId?: string;
  status: string;
  createdAt: number;
  players: Record<string, any>;
  courseId?: string;
  courseName?: string;
  reviewReleaseState?: string;
}

interface TestData {
  title: string;
  type: string;
  skill: string;
  questions: Question[];
  duration: number;
}

const centerStateStyle: React.CSSProperties = {
  minHeight: '60vh',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
};

const spinnerStyle: React.CSSProperties = {
  width: '2.5rem',
  height: '2.5rem',
  borderRadius: '50%',
  border: `3px solid ${studentTokens.borderWhisper}`,
  borderTopColor: studentTokens.accent,
  display: 'inline-block',
  animation: 'studentResultsSpin 0.8s linear infinite',
};

const pagePanelStyle: React.CSSProperties = {
  background: studentTokens.bgSurface,
  border: `1px solid ${studentTokens.borderWhisper}`,
  borderRadius: studentTokens.radiusPanel,
  boxShadow: 'none',
  backdropFilter: 'none',
  WebkitBackdropFilter: 'none',
};

const insetPanelStyle: React.CSSProperties = {
  background: studentTokens.bgShell,
  border: `1px solid ${studentTokens.borderWhisper}`,
  borderRadius: studentTokens.radiusSoft,
};

const primaryActionStyle: React.CSSProperties = {
  minHeight: 44,
  borderRadius: studentTokens.radiusSoft,
  border: `1px solid ${studentTokens.accent}`,
  background: studentTokens.accent,
  color: studentTokens.bgSurface,
  boxShadow: 'none',
};

const secondaryActionStyle: React.CSSProperties = {
  minHeight: 44,
  borderRadius: studentTokens.radiusSoft,
  border: `1px solid ${studentTokens.borderSoft}`,
  background: studentTokens.bgSurface,
  color: studentTokens.textBody,
  boxShadow: 'none',
};

const microLabelStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  color: studentTokens.textMuted,
  textTransform: 'uppercase',
  fontWeight: 700,
  letterSpacing: '0.06em',
};

const sectionHeadingStyle: React.CSSProperties = {
  fontSize: '1.5rem',
  fontWeight: 700,
  color: studentTokens.textPrimary,
  marginBottom: '1rem',
};

export const StudentTestResultsPage: React.FC = () => {
  const { sessionCode } = useParams<{ sessionCode: string }>();
  const location = useLocation();
  const { navigateTo } = useAppNavigate();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.results);
  const { isMobile } = useScreenSize();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<TestSession | null>(null);
  const [testData, setTestData] = useState<TestData | null>(null);
  const [results, setResults] = useState<TestMarkingResult | null>(null);
  const [permanentResultRecord, setPermanentResultRecord] = useState<TestResultRecord | null>(null);
  const [courseAverage, setCourseAverage] = useState<number | null>(null);
  const [expandedQuestions, setExpandedQuestions] = useState<Set<number>>(new Set());
  const [pdfAvailable, setPdfAvailable] = useState(false);
  // PRD-0030 Task 6.1.1: Writing submission for WritingResultView
  const [writingSubmission, setWritingSubmission] = useState<WritingSubmission | null>(null);

  const applyPermanentResult = async (
    permanentResult: TestResultRecord,
    studentId: string,
  ) => {
    console.log('[Results] Found permanent result record');
    setPermanentResultRecord(permanentResult);

    if (permanentResult.courseId) {
      getCourseAverage(permanentResult.courseId, permanentResult.testId).then(setCourseAverage);
    }

    setSession({
      sessionCode: permanentResult.sessionCode || sessionCode || '',
      testId: permanentResult.testId,
      status: 'completed',
      createdAt: permanentResult.createdAt || permanentResult.submittedAt || Date.now(),
      players: {},
      courseId: permanentResult.courseId,
      courseName: permanentResult.courseName,
    });

    setTestData({
      title: permanentResult.testTitle || 'Test',
      type: permanentResult.testType || 'reading',
      skill: permanentResult.testSkill || 'Reading',
      questions: (permanentResult.questionResults || []).map(qr => ({
        number: qr.questionNumber,
        type: qr.questionType,
        answer: qr.correctAnswer,
      })) as any,
      duration: permanentResult.testDuration || 0,
    });

    const uid = auth.currentUser?.uid;
    if (uid && uid === studentId && (permanentResult.testSkill || '').toLowerCase() === 'writing') {
      console.log('[Results] Writing test detected — fetching writing submission');
      try {
        const submissionId = (permanentResult as any).writingData?.submissionId || permanentResult.resultId;
        if (submissionId) {
          const subResult = await getSubmission(submissionId);
          if (subResult.success && subResult.data) {
            setWritingSubmission(subResult.data);
            setLoading(false);
            return;
          }
        }
        console.warn('[Results] Writing submission not found in Firestore, falling back to standard results');
      } catch (writingErr) {
        console.warn('[Results] Failed to fetch writing submission:', writingErr);
      }
    }

    const adaptedResult: TestMarkingResult = {
      totalScore: permanentResult.totalScore,
      maxScore: permanentResult.maxScore,
      percentage: permanentResult.percentage,
      questionResults: (permanentResult.questionResults || []).map(qr => ({
        questionId: String(qr.questionNumber),
        questionNumber: qr.questionNumber,
        questionType: qr.questionType as any,
        studentAnswer: qr.studentAnswer,
        correctAnswer: qr.correctAnswer,
        isCorrect: qr.isCorrect,
        score: qr.score,
        maxScore: qr.maxScore,
        feedback: qr.feedback,
        partialCredit: false
      })),
      summary: {
        correct: permanentResult.correct,
        incorrect: permanentResult.incorrect,
        partialCredit: permanentResult.partialCredit,
        totalQuestions: permanentResult.totalQuestions
      },
      completedAt: permanentResult.submittedAt,
      correct: permanentResult.correct,
      incorrect: permanentResult.incorrect,
      partialCredit: permanentResult.partialCredit,
      totalQuestions: permanentResult.totalQuestions
    } as TestMarkingResult;

    setResults(adaptedResult);
    setLoading(false);
  };

  /**
   * Load saved results
   */
  useEffect(() => {
    if (!sessionCode) {
      setError('No result key provided');
      setLoading(false);
      return;
    }

    let cancelled = false;
    const mintController = new AbortController();

    const startLoad = async () => {
      const isLegacyStudentResultLink = location.pathname.startsWith('/student/results/');

      if (isLegacyStudentResultLink) {
        try {
          const directResult = await getTestResult(sessionCode);
          if (!cancelled && directResult) {
            try {
              const routeHandle = await mintResultHandleOrFail(
                directResult.resultId || sessionCode,
                { signal: mintController.signal },
              );
              if (!cancelled) {
                navigateTo('RESULT_DETAIL', { resultId: routeHandle }, { replace: true });
              }
            } catch (mintError) {
              if (!cancelled) {
                const message = formatResultHandleMintError(mintError);
                toast.error(message);
                setError(message);
                setLoading(false);
              }
            }
            return;
          }
        } catch (legacyLookupError) {
          console.warn('[Results] Legacy result link lookup failed, falling back to saved result loading:', legacyLookupError);
        }
      }

      if (!cancelled) {
        await loadResults();
        isPDFGenerationAvailable().then((available) => {
          if (!cancelled) {
            setPdfAvailable(available);
          }
        });
      }
    };

    void startLoad();

    return () => {
      cancelled = true;
      mintController.abort();
    };
  }, [sessionCode, location.pathname, navigateTo]);

  const loadResults = async () => {
    try {
      const studentId = auth.currentUser?.uid;
      if (!studentId) {
        setError('Please sign in to view your results.');
        setLoading(false);
        return;
      }

      const permanentResult = await getStudentSessionResult(studentId, sessionCode!);
      if (permanentResult) {
        await applyPermanentResult(permanentResult, studentId);
        return;
      }

      const directResult = await getTestResult(sessionCode!);
      if (directResult && (directResult.studentId === studentId || (directResult as any).userId === studentId)) {
        await applyPermanentResult(directResult, studentId);
        return;
      }

      setError('Result not found');
      setLoading(false);
    } catch (err) {
      console.error('Error loading results:', err);
      setError('Failed to load results');
      setLoading(false);
    }
  };

  /**
   * Toggle question expansion
   */
  const toggleQuestion = (questionNumber: number) => {
    const newExpanded = new Set(expandedQuestions);
    const willExpand = !newExpanded.has(questionNumber);
    if (newExpanded.has(questionNumber)) {
      newExpanded.delete(questionNumber);
    } else {
      newExpanded.add(questionNumber);
    }
    trackAction('viewQuestion', {
      source: 'student_test_results_page',
      questionNumber,
      expanded: willExpand,
    });
    setExpandedQuestions(newExpanded);
  };

  /**
   * Format answer display
   */
  const formatAnswer = (answer: string | string[] | Record<string, string>): string => {
    if (Array.isArray(answer)) {
      return answer.join(', ');
    }
    if (typeof answer === 'object') {
      return JSON.stringify(answer, null, 2);
    }
    return String(answer);
  };

  /**
   * Render loading state
   */
  if (loading) {
    return (
      <StudentLayout mobileTitle="Test Results">
        <div style={centerStateStyle}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem' }}>
            <span aria-label="Loading" style={spinnerStyle} />
            <span style={{ fontSize: '0.95rem', fontWeight: 600, color: studentTokens.textBody }}>Loading results...</span>
          </div>
        </div>
        <style>{`@keyframes studentResultsSpin { to { transform: rotate(360deg); } }`}</style>
      </StudentLayout>
    );
  }

  /**
   * Render error state
   */
  if (error || !session || !testData || (!results && !writingSubmission)) {
    return (
      <StudentLayout mobileTitle="Test Results">
        <div style={centerStateStyle}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem', textAlign: 'center' }}>
            <div style={{ ...microLabelStyle, fontSize: '0.72rem' }}>Results Unavailable</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 600, color: studentTokens.textPrimary }}>
              {error || 'Failed to load results'}
            </div>
            <Button
              variant="primary"
              onClick={() => {
                trackAction('returnToDashboard', { source: 'student_results_error_state' });
                navigateTo('STUDENT_DASHBOARD');
              }}
              style={primaryActionStyle}
            >
              Return to Home
            </Button>
          </div>
        </div>
        <style>{`@keyframes studentResultsSpin { to { transform: rotate(360deg); } }`}</style>
      </StudentLayout>
    );
  }

  const visibility = {
    showStudentAnswer: true,
    showScoreSummary: true,
    showCounts: true,
    showCorrectAnswers: true,
    showQuestionScoring: true,
    showAIFeedback: true,
    showTeacherFeedback: true,
    showQuestionText: true,
    showFeedbackControls: true,
  };
  const canRevealWritingPublishedData = true;
  const writingReleaseNotice = null;

  // PRD-0030 Task 6.1.1: Writing test — render WritingResultView
  if (writingSubmission && (testData.skill || '').toLowerCase() === 'writing') {
    return (
      <StudentLayout mobileTitle="Test Results">
        <div
          className="student-view-root"
          style={{
            maxWidth: '1200px',
            margin: '0 auto',
            display: 'grid',
            gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : '256px minmax(0, 980px) 1fr',
            gap: isMobile ? '16px' : '24px',
            padding: isMobile ? '16px 0 24px' : '24px 0 40px',
          }}
        >
          <aside
            style={{
              position: isMobile ? 'static' : 'sticky',
              top: isMobile ? 0 : 24,
              alignSelf: 'start',
              display: 'grid',
              gap: '16px',
            }}
          >
            <div style={{ ...pagePanelStyle, padding: '18px' }}>
              <div style={{ ...microLabelStyle, fontSize: '0.72rem' }}>
                Writing Result
              </div>
              <h1 style={{ margin: '8px 0 0', fontSize: '1.45rem', fontWeight: 800, color: studentTokens.textPrimary }}>
                {testData.title}
              </h1>
              <div style={{ marginTop: '8px', color: studentTokens.textBody, fontSize: '0.9rem', lineHeight: 1.6 }}>
                Review the published Writing feedback here once your teacher releases it.
              </div>
            </div>

            <div style={{ ...pagePanelStyle, padding: '18px', display: 'grid', gap: '10px' }}>
              <button
                type="button"
                onClick={() => {
                  trackAction('returnToDashboard', { source: 'student_writing_result_page' });
                  navigateTo('STUDENT_DASHBOARD');
                }}
                style={{
                  ...primaryActionStyle,
                  padding: '12px 16px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  ...(isMobile ? mobileStyles.fullWidthButton : {}),
                }}
              >
                Return to Home
              </button>
              <button
                type="button"
                onClick={() => {
                  trackAction('printWritingResults', {
                    source: 'student_writing_result_page',
                    submissionId: writingSubmission.id,
                  });
                  window.print();
                }}
                style={{
                  ...secondaryActionStyle,
                  padding: '12px 16px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  ...(isMobile ? mobileStyles.fullWidthButton : {}),
                }}
              >
                Print Result
              </button>
            </div>
          </aside>

          <main style={{ minWidth: 0 }}>
            <Suspense
              fallback={
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '3rem 0', gap: '0.5rem' }}>
                  <div style={{
                    width: '2rem', height: '2rem',
                    border: `3px solid ${studentTokens.borderWhisper}`,
                    borderTop: `3px solid ${studentTokens.accent}`,
                    borderRadius: '50%',
                    animation: 'spin 0.8s linear infinite',
                  }} />
                  <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
                </div>
              }
            >
              <WritingResultView
                submission={writingSubmission}
                canRevealPublishedData={canRevealWritingPublishedData}
                releaseNotice={writingReleaseNotice}
                variant="page"
                onMarkupViewChange={(taskNumber, mode) => {
                  trackAction('switchWritingMarkupMode', {
                    source: 'student_writing_result_page',
                    submissionId: writingSubmission.id,
                    taskNumber,
                    mode,
                  });
                }}
                onCriteriaToggle={(expanded) => {
                  trackAction('toggleWritingCriteriaFeedback', {
                    source: 'student_writing_result_page',
                    submissionId: writingSubmission.id,
                    expanded,
                  });
                }}
              />
            </Suspense>
          </main>

          {!isMobile && <aside aria-hidden="true" />}
        </div>
        <style>{`@keyframes studentResultsSpin { to { transform: rotate(360deg); } }`}</style>
      </StudentLayout>
    );
  }

  // At this point, results is guaranteed non-null (error guard + writing branch returned above)
  const safeResults = results!;
  const bandScore = calculateBandScore(safeResults.percentage);
  const storedFeedback =
    permanentResultRecord?.formativeFeedback?.aiFeedback?.summary?.trim()
    || permanentResultRecord?.formativeFeedback?.deterministicFeedback?.trim();
  const feedback = storedFeedback || generatePerformanceFeedback(safeResults.percentage);
  const sourceMaterialRemoved = isSourceMaterialRemovedResult(permanentResultRecord);

  // PRD-0040 Task 4.4: Release-state governance for session-scoped results
  return (
    <StudentLayout mobileTitle="Test Results">
      <div
        className="student-view-root"
        style={{
          minHeight: '100%',
          background: studentTokens.bgPage,
          padding: isMobile ? mobileStyles.feedPadding.padding : '2rem',
        }}
      >
      <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
        {/* Header */}
        <div
          style={{
            ...pagePanelStyle,
            marginBottom: '2rem',
            padding: isMobile ? '1.25rem' : '1.75rem',
            textAlign: 'center',
          }}
        >
          <div style={microLabelStyle}>Result Summary</div>
          <h1
            style={{
              margin: '0.5rem 0 0',
              fontSize: isMobile ? '2rem' : '2.5rem',
              fontWeight: 800,
              color: studentTokens.textPrimary,
            }}
          >
            Test Results
          </h1>
          <div style={{ fontSize: '1.125rem', color: studentTokens.textBody, fontWeight: 600, marginTop: '0.5rem' }}>
            {testData.title}
          </div>
          <div style={{ fontSize: isMobile ? '0.8125rem' : '0.875rem', color: studentTokens.textMuted, marginTop: '0.25rem' }}>
            {testData.type} - {testData.skill}
          </div>
        </div>

        {sourceMaterialRemoved && (
          <div
            data-testid="student-results-source-material-removed"
            style={{
              padding: '1rem 1.5rem',
              ...insetPanelStyle,
              color: studentTokens.textBody,
              fontWeight: 600,
              marginBottom: '1.5rem',
            }}
          >
            {ORIGINAL_MATERIAL_REMOVED_LABEL}
          </div>
        )}

        {/* Score Summary Cards */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fit, minmax(250px, 1fr))',
            gap: isMobile ? '1rem' : '1.5rem',
            marginBottom: '2rem',
          }}
        >
          {/* Total Score */}
          <Card variant="default" hover={false}>
            <CardBody style={{ ...pagePanelStyle, padding: isMobile ? '1.25rem' : '2rem', textAlign: 'center' }}>
              <div style={{ ...microLabelStyle, marginBottom: '0.5rem' }}>
                Your Score
              </div>
              <div style={{ fontSize: isMobile ? '2.25rem' : '3rem', fontWeight: 800, color: studentTokens.accent, marginBottom: '0.5rem', wordBreak: 'break-word' }}>
                {Math.round(safeResults.totalScore * 100) / 100}/{Math.round(safeResults.maxScore * 100) / 100}
              </div>
              <div style={{ fontSize: isMobile ? '1.125rem' : '1.25rem', fontWeight: 700, color: studentTokens.textBody }}>
                {safeResults.percentage.toFixed(1)}%
              </div>
            </CardBody>
          </Card>

          {/* Band Score */}
          <Card variant="default" hover={false}>
            <CardBody style={{ ...pagePanelStyle, padding: isMobile ? '1.25rem' : '2rem', textAlign: 'center' }}>
              <div style={{ ...microLabelStyle, marginBottom: '0.5rem' }}>
                IELTS Band Score
              </div>
              <div style={{ fontSize: isMobile ? '2.25rem' : '3rem', fontWeight: 800, color: studentTokens.textPrimary, marginBottom: '0.5rem' }}>
                {bandScore.toFixed(1)}
              </div>
              <div style={{ fontSize: '0.875rem', color: studentTokens.textBody }}>
                Out of 9.0
              </div>
            </CardBody>
          </Card>

          {/* Questions Summary */}
          <Card variant="default" hover={false}>
            <CardBody style={{ ...pagePanelStyle, padding: isMobile ? '1.25rem' : '2rem', textAlign: 'center' }}>
              <div style={{ ...microLabelStyle, marginBottom: '0.5rem' }}>
                Questions
              </div>
              <div
                style={{
                  display: 'flex',
                  flexDirection: isMobile ? 'column' : 'row',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: isMobile ? '0.75rem' : '1rem',
                  marginTop: '1rem',
                }}
              >
                <div>
                  <div style={{ fontSize: isMobile ? '1.75rem' : '2rem', fontWeight: 800, color: studentTokens.textPrimary }}>
                    {safeResults.summary.correct}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: studentTokens.textBody }}>Correct</div>
                </div>
                <div>
                  <div style={{ fontSize: isMobile ? '1.75rem' : '2rem', fontWeight: 800, color: studentTokens.textPrimary }}>
                    {safeResults.summary.partialCredit}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: studentTokens.textBody }}>Partial</div>
                </div>
                <div>
                  <div style={{ fontSize: isMobile ? '1.75rem' : '2rem', fontWeight: 800, color: studentTokens.textPrimary }}>
                    {safeResults.summary.incorrect}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: studentTokens.textBody }}>Incorrect</div>
                </div>
              </div>
            </CardBody>
          </Card>

          {/* Course Average Card */}
          {session.courseId && courseAverage !== null && (
            <Card variant="default" hover={false}>
              <CardBody style={{ ...pagePanelStyle, padding: isMobile ? '1.25rem' : '2rem', textAlign: 'center' }}>
                <div style={{ ...microLabelStyle, marginBottom: '0.5rem' }}>
                  {session.courseName ? `${session.courseName} Avg` : 'Course Average'}
                </div>
                <div style={{ fontSize: isMobile ? '2.25rem' : '3rem', fontWeight: 800, color: studentTokens.textPrimary, marginBottom: '0.5rem' }}>
                  {courseAverage.toFixed(1)}%
                </div>
                <div style={{
                  fontSize: '0.875rem',
                  color: safeResults.percentage >= courseAverage ? studentTokens.accent : studentTokens.textBody,
                  fontWeight: 700,
                  display: 'flex',
                  flexDirection: isMobile ? 'column' : 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: isMobile ? '0.25rem' : '0.5rem',
                }}>
                  {safeResults.percentage >= courseAverage ? 'Above Average' : 'Below Average'}
                </div>
              </CardBody>
            </Card>
          )}
        </div>

        {/* Performance Feedback — gated by release state */}
        {visibility.showAIFeedback && (
        <Card variant="default" hover={false} style={{ marginBottom: '2rem' }}>
          <CardBody style={{ ...pagePanelStyle, padding: isMobile ? '1.25rem' : '2rem' }}>
            <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', alignItems: isMobile ? 'flex-start' : 'center', gap: '1rem' }}>
              <div aria-hidden="true" style={{ display: 'none' }} />
              <div style={{ flex: 1, width: '100%' }}>
                <div style={microLabelStyle}>AI Feedback</div>
                <div style={{ fontSize: '1.125rem', fontWeight: 700, color: studentTokens.textPrimary, marginBottom: '0.5rem', marginTop: '0.35rem' }}>
                  Performance Feedback
                </div>
                <div style={{ fontSize: '1rem', color: studentTokens.textBody, lineHeight: 1.6 }}>
                  {feedback}
                </div>
              </div>
            </div>
          </CardBody>
        </Card>
        )}

        {/* Teacher Overall Feedback — gated by release state */}
        {visibility.showTeacherFeedback && permanentResultRecord?.overallFeedback && (
          <div style={{ marginBottom: '2rem' }}>
            <FeedbackDisplay
              feedback={permanentResultRecord.overallFeedback}
              teacherName={(permanentResultRecord as any).feedbackUpdatedByTeacherName || permanentResultRecord.feedbackUpdatedBy || 'Your Teacher'}
              updatedAt={permanentResultRecord.feedbackUpdatedAt || Date.now()}
              isOverall={true}
              variant="highlighted"
            />
          </div>
        )}

        {/* Question-by-Question Review */}
        <div style={{ marginBottom: '2rem' }}>
          <h2 style={sectionHeadingStyle}>
            Question Review
          </h2>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {safeResults.questionResults.map((result) => {
              const isExpanded = expandedQuestions.has(result.questionNumber);
              // PRD-0040 Task 4.4: In locked-review, use neutral styling (no correct/incorrect indicators)
              const statusColor = !visibility.showQuestionScoring
                ? { bg: studentTokens.bgShell, border: studentTokens.outlineSoft, text: studentTokens.textBody }
                : result.isCorrect
                  ? { bg: studentTokens.accentSoft, border: studentTokens.accent, text: studentTokens.accent }
                  : result.partialCredit
                    ? { bg: studentTokens.bgSurfaceAlt, border: studentTokens.outlineSoft, text: studentTokens.textPrimary }
                    : { bg: studentTokens.bgShell, border: studentTokens.outlineSoft, text: studentTokens.textPrimary };

              return (
                <Card key={result.questionNumber} variant="default" hover={false}>
                  <CardBody style={{ ...pagePanelStyle, padding: isMobile ? '1rem' : '1.5rem' }}>
                    {/* Question Header */}
                    <button
                      type="button"
                      onClick={() => toggleQuestion(result.questionNumber)}
                      style={{
                        display: 'flex',
                        width: '100%',
                        border: 'none',
                        background: 'transparent',
                        padding: 0,
                        textAlign: 'left',
                        cursor: 'pointer',
                        marginBottom: isExpanded ? '1rem' : 0,
                        ...(isMobile ? mobileStyles.touchTarget : {}),
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: isMobile ? 'column' : 'row',
                          justifyContent: 'space-between',
                          alignItems: isMobile ? 'stretch' : 'center',
                          gap: '1rem',
                          flex: 1,
                          width: '100%',
                          minWidth: 0,
                        }}
                      >
                        {/* Question Number */}
                        <div
                          style={{
                            width: isMobile ? '2.75rem' : '3rem',
                            height: isMobile ? '2.75rem' : '3rem',
                            borderRadius: '50%',
                            background: statusColor.bg,
                            border: `2px solid ${statusColor.border}`,
                            color: statusColor.text,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 700,
                            fontSize: '1.125rem',
                            flexShrink: 0,
                          }}
                        >
                          {result.questionNumber}
                        </div>

                        {/* Question Info */}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: '1rem', fontWeight: 600, color: studentTokens.textPrimary, marginBottom: '0.25rem' }}>
                            Question {result.questionNumber}
                          </div>
                          <div aria-hidden="true" style={{ fontSize: 0, color: 'transparent', fontWeight: 600, lineHeight: 0 }}>
                            {visibility.showQuestionScoring
                              ? `${result.isCorrect ? '✓ Correct' : result.partialCredit ? '⚡ Partial Credit' : '✗ Incorrect'} - ${result.score}/${result.maxScore} points`
                              : 'Tap to view your answer'}
                          </div>
                          <div style={{ fontSize: '0.875rem', color: statusColor.text, fontWeight: 600, lineHeight: 1.5 }}>
                            {visibility.showQuestionScoring
                              ? `${result.isCorrect ? 'Correct' : result.partialCredit ? 'Partial Credit' : 'Incorrect'} - ${result.score}/${result.maxScore} points`
                              : 'Tap to view your answer'}
                          </div>
                        </div>

                        {/* Expand Icon */}
                        <div
                          style={{
                            fontSize: '1.5rem',
                            color: studentTokens.textMuted,
                            transition: 'transform 0.2s',
                            transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                            alignSelf: isMobile ? 'flex-end' : 'center',
                          }}
                        >
                          ▼
                        </div>
                      </div>
                    </button>

                    {/* Question Details (Expanded) */}
                    {isExpanded && (
                      <div style={{ paddingTop: '1rem', borderTop: `1px solid ${studentTokens.borderWhisper}` }}>
                        {/* Your Answer */}
                        <div style={{ marginBottom: '1rem' }}>
                          <div style={{ ...microLabelStyle, marginBottom: '0.5rem' }}>
                            Your Answer
                          </div>
                          <div
                            style={{
                              padding: isMobile ? '0.875rem' : '1rem',
                              background: statusColor.bg,
                              border: `1px solid ${statusColor.border}`,
                              borderRadius: '0.5rem',
                              fontSize: '0.9375rem',
                              fontWeight: 500,
                              color: studentTokens.textPrimary,
                              fontFamily: 'monospace',
                              whiteSpace: 'pre-wrap',
                              wordBreak: 'break-word',
                            }}
                          >
                            {result.studentAnswer ? formatAnswer(result.studentAnswer) : '(No answer submitted)'}
                          </div>
                        </div>

                        {/* Correct Answer — gated by release state */}
                        {visibility.showCorrectAnswers && !result.isCorrect && (
                          <div style={{ marginBottom: '1rem' }}>
                            <div style={{ ...microLabelStyle, marginBottom: '0.5rem' }}>
                              Correct Answer
                            </div>
                            <div
                              style={{
                                padding: isMobile ? '0.875rem' : '1rem',
                                background: studentTokens.bgShell,
                                border: `1px solid ${studentTokens.accent}`,
                                borderRadius: '0.5rem',
                                fontSize: '0.9375rem',
                                fontWeight: 600,
                                color: studentTokens.textPrimary,
                                fontFamily: 'monospace',
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                              }}
                            >
                              {formatAnswer(result.correctAnswer)}
                            </div>
                          </div>
                        )}

                        {/* Auto-Generated Feedback — gated by release state */}
                        {visibility.showAIFeedback && (
                        <div
                          style={{
                            padding: isMobile ? '0.875rem' : '0.75rem 1rem',
                            ...insetPanelStyle,
                            borderRadius: '0.5rem',
                            fontSize: '0.875rem',
                            color: studentTokens.textBody,
                            fontStyle: 'italic',
                            marginBottom: permanentResultRecord?.questionResults?.find(q => q.questionNumber === result.questionNumber)?.teacherFeedback ? '1rem' : 0,
                          }}
                        >
                          {result.feedback}
                        </div>
                        )}

                        {/* Teacher Feedback — gated by release state */}
                        {visibility.showTeacherFeedback && (() => {
                          const questionFeedback = permanentResultRecord?.questionResults?.find(
                            q => q.questionNumber === result.questionNumber
                          )?.teacherFeedback;

                          if (!questionFeedback) return null;

                          return (
                            <div style={{ marginTop: '1rem' }}>
                              <div style={{ ...microLabelStyle, marginBottom: '0.5rem' }}>
                                Teacher's Feedback
                              </div>
                              <FeedbackDisplay
                                feedback={questionFeedback}
                                teacherName={(permanentResultRecord as any)?.feedbackUpdatedByTeacherName || permanentResultRecord?.feedbackUpdatedBy || 'Your Teacher'}
                                updatedAt={permanentResultRecord?.feedbackUpdatedAt || Date.now()}
                                questionId={String(result.questionNumber)}
                                variant="default"
                              />
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </CardBody>
                </Card>
              );
            })}
          </div>
        </div>

        {/* Action Buttons */}
        <div
          style={{
            display: 'flex',
            flexDirection: isMobile ? 'column' : 'row',
            justifyContent: 'center',
            alignItems: isMobile ? 'stretch' : 'center',
            gap: '1rem',
            marginTop: '2rem',
            flexWrap: 'wrap',
          }}
        >
          <Button
            variant="primary"
            aria-label="Return to Home"
            onClick={() => {
              trackAction('returnToDashboard', { source: 'student_test_results_page' });
              navigateTo('STUDENT_DASHBOARD');
            }}
            style={{
              ...primaryActionStyle,
              ...(isMobile ? mobileStyles.fullWidthButton : {}),
              color: 'transparent',
              fontSize: 0,
            }}
          >
            <span style={{ fontSize: '0.95rem', color: studentTokens.bgSurface }}>Return to Home</span>
          </Button>

          {pdfAvailable && (
            <Button
              variant="primary"
              aria-label="Download Certificate"
              onClick={async () => {
                trackAction('exportResultsPdf', {
                  source: 'student_test_results_page',
                  sessionCode,
                  hasPermanentRecord: Boolean(permanentResultRecord),
                });
                // Scenario A: Use Permanent Record (Preferred)
                if (permanentResultRecord) {
                  await generateCertificatePDF(permanentResultRecord);
                  return;
                }

                // Scenario B: Legacy Fallback (Reconstruct from Session)
                if (!session || !testData || !safeResults || !sessionCode) return;
                if (!session.players || Object.keys(session.players).length === 0) return;

                const studentId = Object.keys(session.players)[0];
                if (!studentId) return;

                const studentData = session.players[studentId];

                // Convert to TestResultRecord format
                const resultRecord: TestResultRecord = {
                  resultId: `${sessionCode}_temp`,
                  sessionCode,
                  testId: session.testId,
                  studentId,
                  studentName: studentData?.name || 'Student',
                  totalScore: safeResults.totalScore,
                  maxScore: safeResults.maxScore,
                  percentage: safeResults.percentage,
                  bandScore: calculateBandScore(safeResults.percentage),
                  questionResults: safeResults.questionResults.map(qr => ({
                    questionNumber: qr.questionNumber,
                    questionType: qr.questionType,
                    isCorrect: qr.isCorrect,
                    score: qr.score,
                    maxScore: qr.maxScore,
                    studentAnswer: qr.studentAnswer,
                    correctAnswer: qr.correctAnswer,
                    feedback: qr.feedback,
                  })),
                  correct: safeResults.summary.correct,
                  incorrect: safeResults.summary.incorrect,
                  partialCredit: safeResults.summary.partialCredit,
                  totalQuestions: safeResults.summary.totalQuestions,
                  submittedAt: safeResults.completedAt,
                  timeElapsed: 0,
                  testDuration: testData.duration,
                  createdAt: Date.now(),
                  testTitle: testData.title,
                  testType: testData.type,
                  testSkill: testData.skill,
                };

                await generateCertificatePDF(resultRecord);
              }}
              style={{
                ...primaryActionStyle,
                ...(isMobile ? mobileStyles.fullWidthButton : {}),
                color: 'transparent',
                fontSize: 0,
              }}
            >
              <span style={{ fontSize: '0.95rem', color: studentTokens.bgSurface }}>Download Certificate</span>
            </Button>
          )}

          <Button
            variant="outline"
            aria-label="Print Results"
            onClick={() => {
              trackAction('printResults', {
                source: 'student_test_results_page',
                sessionCode,
              });
              window.print();
            }}
            style={{
              ...secondaryActionStyle,
              ...(isMobile ? mobileStyles.fullWidthButton : {}),
              color: 'transparent',
              fontSize: 0,
            }}
          >
            <span style={{ fontSize: '0.95rem', color: studentTokens.textBody }}>Print Results</span>
          </Button>
        </div>

        {/* Writing/Speaking Placeholder */}
        {(permanentResultRecord?.writingSubmission || permanentResultRecord?.speakingSubmission) && (
          <div style={{ marginTop: '2rem', width: '100%', minWidth: 0 }}>
            <WritingSpeakingPlaceholder
              type={permanentResultRecord.testSkill === 'speaking' ? 'speaking' : 'writing'}
              submission={permanentResultRecord.writingSubmission || permanentResultRecord.speakingSubmission}
              status={permanentResultRecord.markingStatus}
            />
          </div>
        )}
      </div>
      </div>
      <style>{`
        @keyframes studentResultsSpin { to { transform: rotate(360deg); } }
        .student-results-release-banner > span { display: none; }
      `}</style>
    </StudentLayout>
  );
};

export default StudentTestResultsPage;
