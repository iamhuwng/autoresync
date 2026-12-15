/**
 * Test Results Modal Component
 * PRD-TEST-END-FLOW: Displays test results in an accessible native dialog overlay
 * within the waiting room after teacher ends a test.
 *
 * Features:
 * - Score header (score/max, percentage, band / THCS scaled score)
 * - Questions summary (correct/incorrect/partial)
 * - Performance feedback & PRD-0040 Phase 2 release governance
 * - Scrollable question-by-question breakdown with keyboard-accessible accordions
 * - Close/reopen support with retry timer cleanup
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { NativeDialog } from '../assignment/NativeDialog';
import {
    getStudentSessionResult,
    getStudentResults,
    getTestResult,
    TestResultRecord,
} from '../../services/testResults.service';
import { calculateBandScore, generatePerformanceFeedback } from '../../services/autoMarking.service';
import { sessionService } from '../../services/sessionService';
import { ref, get } from 'firebase/database';
import { getReleaseVisibility, getEffectiveReleaseState } from '../../types/releaseState.types';
import type { ReviewReleaseState } from '../../types/releaseState.types';
// @ts-ignore
import { database } from '../../services/firebase';
import './live-session-surfaces.css';

interface TestResultsModalProps {
    opened: boolean;
    onClose: () => void;
    sessionCode: string;
    /** PRD-0040 Phase 2: Controls what students can see */
    reviewReleaseState?: ReviewReleaseState;
}

const ChartBadgeIcon = () => (
    <span className="assignment-dialog__icon-badge assignment-dialog__icon-badge--sage" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 3v18h18" />
            <path d="M18 17V9" />
            <path d="M13 17V5" />
            <path d="M8 17v-3" />
        </svg>
    </span>
);

const AlertIcon = () => (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
);

const LockIcon = () => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
);

const ClipboardIcon = () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
        <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
    </svg>
);

const SearchListIcon = () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
);

const FeedbackSparkIcon = () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
        <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
    </svg>
);

const ChevronDownIcon = () => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="6 9 12 15 18 9" />
    </svg>
);

/**
 * TestResultsModal — shows test results inside the StudentWaitingRoomPage
 * so students stay in the lobby instead of navigating away.
 */
export const TestResultsModal: React.FC<TestResultsModalProps> = ({
    opened,
    onClose,
    sessionCode,
    reviewReleaseState,
}) => {
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<TestResultRecord | null>(null);
    const [expandedQuestions, setExpandedQuestions] = useState<Set<number>>(new Set());
    const retryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const openedRef = useRef(opened);

    const clearRetryTimer = useCallback(() => {
        if (retryTimeoutRef.current !== null) {
            clearTimeout(retryTimeoutRef.current);
            retryTimeoutRef.current = null;
        }
    }, []);

    useEffect(() => {
        openedRef.current = opened;
    }, [opened]);

    // Fallback Escape handler for environments without native HTMLDialogElement.showModal() (e.g., jsdom)
    useEffect(() => {
        if (!opened) return;
        const supportsShowModal =
            typeof HTMLDialogElement !== 'undefined' &&
            typeof HTMLDialogElement.prototype.showModal === 'function';
        if (supportsShowModal) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [opened, onClose]);

    /**
     * Multi-path result fetching with 4 fallback strategies:
     *
     * Strategy 1: Query test_results_by_session/{sessionCode} (original path)
     * Strategy 2: Query test_results_by_student/{studentId} and filter by sessionCode
     * Strategy 3: Read player's latestResultId from game session and load canonical row directly
     * Strategy 4: Read player's lastTestId from game session and search by testId
     */
    const loadResult = useCallback(async (retryCount = 0) => {
        const MAX_RETRIES = 7;
        if (!openedRef.current) {
            return;
        }
        try {
            clearRetryTimer();
            setLoading(true);
            setError(null);

            const studentId = sessionService.getPlayerId();
            if (!studentId) {
                if (!openedRef.current) {
                    return;
                }
                setError('Student ID not found');
                setLoading(false);
                return;
            }

            console.log(`📊 [TestResultsModal] Loading result for student ${studentId} in session ${sessionCode} (attempt ${retryCount + 1})`);

            // Strategy 1: Query by session index (fastest path)
            const sessionResult = await getStudentSessionResult(studentId, sessionCode);
            if (!openedRef.current) {
                return;
            }
            if (sessionResult) {
                console.log('✅ [TestResultsModal] Found result via session index');
                setResult(sessionResult);
                setLoading(false);
                return;
            }

            // Strategy 2: Query by student index, filter by sessionCode
            try {
                const studentResults = await getStudentResults(studentId);
                if (!openedRef.current) {
                    return;
                }
                const matchingResult = studentResults
                    .filter((r) => r.sessionCode === sessionCode)
                    .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0))[0];
                if (matchingResult) {
                    console.log('✅ [TestResultsModal] Found result via student index (fallback)');
                    setResult(matchingResult);
                    setLoading(false);
                    return;
                }
            } catch (fallbackErr) {
                console.warn('[TestResultsModal] Student index fallback failed:', fallbackErr);
            }

            // Strategy 3: Read the player's direct canonical result pointer
            try {
                const playerRef = ref(database, `game_sessions/${sessionCode}/players/${studentId}`);
                const playerSnap = await get(playerRef);
                if (!openedRef.current) {
                    return;
                }
                if (playerSnap.exists()) {
                    const playerData = playerSnap.val();
                    const latestResultId = playerData.latestResultId;
                    if (latestResultId) {
                        console.log(`🔍 [TestResultsModal] Trying with latestResultId: ${latestResultId}`);
                        const directResult = await getTestResult(latestResultId);
                        if (!openedRef.current) {
                            return;
                        }
                        if (
                            directResult
                            && directResult.studentId === studentId
                            && directResult.sessionCode === sessionCode
                        ) {
                            console.log('✅ [TestResultsModal] Found result via latestResultId (direct fallback)');
                            setResult(directResult);
                            setLoading(false);
                            return;
                        }
                    }

                    // Strategy 4: Legacy lastTestId fallback via student history
                    if (retryCount >= 2) {
                        const lastTestId = playerData.lastTestId;
                        if (lastTestId) {
                            console.log(`🔍 [TestResultsModal] Trying with lastTestId: ${lastTestId}`);
                            const studentResults = await getStudentResults(studentId);
                            if (!openedRef.current) {
                                return;
                            }
                            const matchByTest = studentResults.find(
                                (r) => r.testId === lastTestId && r.sessionCode === sessionCode
                            );
                            if (matchByTest) {
                                console.log('✅ [TestResultsModal] Found result via lastTestId (fallback 2)');
                                setResult(matchByTest);
                                setLoading(false);
                                return;
                            }
                        }
                    }
                }
            } catch (lastTestErr) {
                console.warn('[TestResultsModal] direct player fallback failed:', lastTestErr);
            }

            // Result not available yet — retry with increasing delays
            if (retryCount < MAX_RETRIES) {
                const delay = Math.min((retryCount + 1) * 1500, 5000);
                console.log(`⏳ [TestResultsModal] Result not found via any path, retrying in ${delay}ms (attempt ${retryCount + 2}/${MAX_RETRIES + 1})`);
                retryTimeoutRef.current = setTimeout(() => {
                    retryTimeoutRef.current = null;
                    if (!openedRef.current) {
                        return;
                    }
                    void loadResult(retryCount + 1);
                }, delay);
                return;
            }

            if (!openedRef.current) {
                return;
            }
            setError('Test results are still being processed. Please close and try again in a moment.');
            setLoading(false);
        } catch (err) {
            if (!openedRef.current) {
                return;
            }
            console.error('[TestResultsModal] Error loading result:', err);
            if (retryCount < MAX_RETRIES) {
                const delay = Math.min((retryCount + 1) * 1500, 5000);
                retryTimeoutRef.current = setTimeout(() => {
                    retryTimeoutRef.current = null;
                    if (!openedRef.current) {
                        return;
                    }
                    void loadResult(retryCount + 1);
                }, delay);
                return;
            }
            setError('Failed to load test results. Please try again.');
            setLoading(false);
        }
    }, [clearRetryTimer, sessionCode]);

    // Load on open
    useEffect(() => {
        clearRetryTimer();
        if (opened) {
            setExpandedQuestions(new Set());
            setLoading(true);
            setError(null);
            setResult(null);
            loadResult();
        }
        return () => {
            clearRetryTimer();
        };
    }, [clearRetryTimer, loadResult, opened]);

    // Toggle question expansion
    const toggleQuestion = (questionNumber: number) => {
        setExpandedQuestions((prev) => {
            const next = new Set(prev);
            if (next.has(questionNumber)) {
                next.delete(questionNumber);
            } else {
                next.add(questionNumber);
            }
            return next;
        });
    };

    // Format answer display
    const formatAnswer = (answer: string | string[] | Record<string, string>): string => {
        if (Array.isArray(answer)) return answer.join(', ');
        if (typeof answer === 'object') return JSON.stringify(answer, null, 2);
        return String(answer ?? '');
    };

    // ───────────────────────────────────────────────────────────
    // RENDER
    // ───────────────────────────────────────────────────────────

    const renderContent = () => {
        if (loading) {
            return (
                <div className="ls-tr-state" aria-live="polite">
                    <span className="ls-spinner ls-spinner--lg" role="status" aria-label="Loading results" />
                    <p className="ls-tr-state-title">Compiling your performance metrics...</p>
                </div>
            );
        }

        if (error || !result) {
            return (
                <div className="ls-tr-state" role="alert">
                    <div className="ls-tr-error-badge">
                        <AlertIcon />
                    </div>
                    <div>
                        <h2 className="ls-tr-state-title">{error || 'Results Unavailable'}</h2>
                        <p className="ls-tr-state-subtitle">
                            We couldn&apos;t retrieve your test data at this moment.
                        </p>
                    </div>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--primary"
                        onClick={() => loadResult()}
                    >
                        Re-fetch Results
                    </button>
                </div>
            );
        }

        // Detect THCS vs IELTS
        const isTHCS = result.testType === 'THCS-THPT' || !!(result as any).thcsData;
        const thcsData = (result as any).thcsData as {
            scaledScore: number;
            sectionResults: Array<{
                sectionTitle: string;
                totalPoints: number;
                maxPoints: number;
                intentBreakdown?: Record<string, { correct: number; total: number }>;
            }>;
            intentBreakdown: Record<string, { correct: number; total: number }>;
        } | undefined;

        // Score display: THCS uses scaledScore (10-point), IELTS uses band score (0.5–9.0)
        const displayScore = isTHCS && thcsData
            ? thcsData.scaledScore
            : calculateBandScore(result.percentage);
        const scoreLabel = isTHCS ? 'Điểm số' : 'Estimated Band';
        const scoreStandard = isTHCS ? 'Thang điểm 10' : 'IELTS Standard';

        // PRD-0040 Phase 2: Derive visibility flags from release state
        const effectiveState = getEffectiveReleaseState(reviewReleaseState);
        const visibility = getReleaseVisibility(effectiveState);
        const questionResults = Array.isArray(result.questionResults)
            ? result.questionResults
            : [];
        const hasQuestionBreakdown = questionResults.length > 0;
        const isWritingResult = result.testSkill === 'writing' || Boolean((result as any).writingData);

        const feedback = visibility.showAIFeedback ? generatePerformanceFeedback(result.percentage) : null;

        return (
            <div className="ls-tr-content">
                {/* ── HEADER SUMMARY ── */}
                <div className="ls-tr-summary-header">
                    <h2 className="ls-tr-test-title">
                        {result.testTitle || 'Final Assessment'}
                    </h2>
                    <div className={`ls-tr-meta-pill${isTHCS ? ' ls-tr-meta-pill--thcs' : ''}`}>
                        <span>{isTHCS ? 'THCS-THPT' : result.testType}</span>
                        <span className="ls-tr-meta-dot" aria-hidden="true" />
                        <span className={`ls-tr-meta-skill${isTHCS ? ' ls-tr-meta-skill--thcs' : ''}`}>
                            {isTHCS ? 'Tổng hợp' : result.testSkill}
                        </span>
                    </div>
                </div>

                {/* ── PRIMARY SCORE CARDS ── */}
                <div className="ls-tr-score-grid">
                    {/* Score */}
                    <div className="ls-tr-score-card">
                        <div className="ls-tr-score-label">{isTHCS ? 'Số điểm đạt' : 'Points Achieved'}</div>
                        <div className="ls-tr-score-points">
                            {result.totalScore} / {result.maxScore}
                        </div>
                        <div className="ls-tr-score-percent">
                            {result.percentage.toFixed(1)}%
                        </div>
                    </div>

                    {/* Band / Scaled Score */}
                    <div className="ls-tr-score-card">
                        <div className="ls-tr-score-label">{scoreLabel}</div>
                        <div className={`ls-tr-score-primary${isTHCS ? ' ls-tr-score-primary--thcs' : ''}`}>
                            {displayScore.toFixed(1)}
                        </div>
                        <div className="ls-tr-score-standard">{scoreStandard}</div>
                    </div>

                    {/* Results Distribution */}
                    <div className="ls-tr-score-card">
                        <div className="ls-tr-score-label">{isTHCS ? 'Phân bố' : 'Distribution'}</div>
                        <div className="ls-tr-dist-row">
                            <div title="Correct">
                                <div className="ls-tr-dist-num ls-tr-dist-num--correct">{result.correct}</div>
                                <div className="ls-tr-dist-label">{isTHCS ? 'ĐÚNG' : 'CORRECT'}</div>
                            </div>
                            <div title="Partial Credit">
                                <div className="ls-tr-dist-num ls-tr-dist-num--partial">{result.partialCredit}</div>
                                <div className="ls-tr-dist-label">{isTHCS ? 'MỘT PHẦN' : 'PARTIAL'}</div>
                            </div>
                            <div title="Incorrect">
                                <div className="ls-tr-dist-num ls-tr-dist-num--incorrect">{result.incorrect}</div>
                                <div className="ls-tr-dist-label">{isTHCS ? 'SAI' : 'WRONG'}</div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* ── THCS SECTION BREAKDOWN (THCS only) ── */}
                {visibility.showCorrectAnswers && isTHCS && thcsData?.sectionResults && thcsData.sectionResults.length > 0 && (
                    <section>
                        <h3 className="ls-tr-section-title">
                            <span className="ls-tr-section-icon ls-tr-section-icon--thcs">
                                <ClipboardIcon />
                            </span>
                            Kết quả theo phần
                        </h3>
                        <div className="ls-tr-section-list">
                            {thcsData.sectionResults.map((sr, i) => {
                                const pct = sr.maxPoints > 0 ? (sr.totalPoints / sr.maxPoints) * 100 : 0;
                                const tier = pct >= 80 ? 'good' : pct >= 60 ? 'mid' : 'low';
                                return (
                                    <div key={i} className="ls-tr-section-card">
                                        <div className="ls-tr-section-card-head">
                                            <span className="ls-tr-section-name">
                                                {sr.sectionTitle || `Phần ${i + 1}`}
                                            </span>
                                            <span className={`ls-tr-section-score ls-tr-section-score--${tier}`}>
                                                {sr.totalPoints}/{sr.maxPoints} ({pct.toFixed(0)}%)
                                            </span>
                                        </div>
                                        <div className="ls-tr-bar-track">
                                            <div
                                                className={`ls-tr-bar-fill ls-tr-bar-fill--${tier}`}
                                                style={{ width: `${Math.min(pct, 100)}%` }}
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                )}

                {/* ── THCS INTENT BREAKDOWN (THCS only) ── */}
                {/* PRD-0040: Only show intent breakdown when review is released (shows scoring detail) */}
                {visibility.showCorrectAnswers && isTHCS && thcsData?.intentBreakdown && Object.keys(thcsData.intentBreakdown).length > 0 && (
                    <section className="ls-tr-intent-box">
                        <div className="ls-tr-intent-heading">Phân tích theo dạng bài</div>
                        <div className="ls-tr-intent-tags">
                            {Object.entries(thcsData.intentBreakdown).map(([intent, data]) => {
                                const pct = data.total > 0 ? (data.correct / data.total) * 100 : 0;
                                const tier = pct >= 80 ? 'good' : pct >= 60 ? 'mid' : 'low';
                                return (
                                    <div key={intent} className={`ls-tr-intent-tag ls-tr-intent-tag--${tier}`}>
                                        <span className="ls-tr-intent-name">{intent.replace(/-/g, ' ')}</span>
                                        <span>{data.correct}/{data.total}</span>
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                )}

                {/* ── FEEDBACK ── */}
                {/* PRD-0040: Only show feedback section when feedback is released */}
                {visibility.showAIFeedback && feedback && (
                    <section className="ls-tr-feedback-card">
                        <div className="ls-tr-feedback-badge">
                            <FeedbackSparkIcon />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="ls-tr-feedback-title">
                                {isTHCS ? 'Nhận xét' : 'Tutor Feedback'}
                            </div>
                            <div className="ls-tr-feedback-copy">{feedback}</div>
                        </div>
                    </section>
                )}

                {/* ── LOCKED-REVIEW NOTICE ── */}
                {/* PRD-0040: Show a notice when content is restricted */}
                {!visibility.showCorrectAnswers && (
                    <div className="ls-tr-notice ls-tr-notice--locked">
                        <span className="ls-tr-notice-icon">
                            <LockIcon />
                        </span>
                        <div>
                            <div className="ls-tr-notice-title">
                                {isTHCS ? 'Kết quả chi tiết đang bị khóa' : 'Detailed Review Locked'}
                            </div>
                            <div className="ls-tr-notice-copy">
                                {isTHCS
                                    ? 'Giáo viên sẽ mở đáp án và phần giải thích sau.'
                                    : 'Your teacher will release correct answers and explanations soon.'}
                            </div>
                        </div>
                    </div>
                )}

                {visibility.showCorrectAnswers && !visibility.showAIFeedback && (
                    <div className="ls-tr-notice ls-tr-notice--released">
                        <span className="ls-tr-notice-icon">
                            <ClipboardIcon />
                        </span>
                        <div>
                            <div className="ls-tr-notice-title">
                                {isTHCS ? 'Đáp án đã được mở' : 'Answers Released'}
                            </div>
                            <div className="ls-tr-notice-copy">
                                {isTHCS
                                    ? 'Phần giải thích và nhận xét chi tiết sẽ được mở sau.'
                                    : 'AI feedback and explanations will be released by your teacher.'}
                            </div>
                        </div>
                    </div>
                )}

                {/* ── QUESTION REVIEW ── */}
                <section>
                    <h3 className="ls-tr-section-title">
                        <span className={`ls-tr-section-icon${isTHCS ? ' ls-tr-section-icon--thcs' : ''}`}>
                            <SearchListIcon />
                        </span>
                        {isTHCS ? 'Chi tiết từng câu' : 'Detailed Question Breakdown'}
                    </h3>

                    <div className="ls-tr-question-list">
                        {hasQuestionBreakdown ? questionResults.map((qr) => {
                            const isExpanded = expandedQuestions.has(qr.questionNumber);
                            // PRD-0040: In locked-review, all questions appear as neutral (no correct/incorrect indication)
                            const tone = !visibility.showCorrectAnswers
                                ? 'neutral'
                                : qr.isCorrect
                                    ? 'correct'
                                    : qr.score > 0
                                        ? 'partial'
                                        : 'incorrect';

                            const iconSymbol = tone === 'neutral'
                                ? '•'
                                : tone === 'correct'
                                    ? '✓'
                                    : tone === 'partial'
                                        ? '◐'
                                        : '✗';

                            const showCorrectKey = visibility.showCorrectAnswers && !qr.isCorrect;

                            return (
                                <div
                                    key={qr.questionNumber}
                                    className={`ls-tr-q-card ls-tr-q-card--${tone}${isExpanded ? ' ls-tr-q-card--expanded' : ''}`}
                                >
                                    {/* Accessible Header Trigger */}
                                    <button
                                        type="button"
                                        className="ls-tr-q-trigger"
                                        onClick={() => toggleQuestion(qr.questionNumber)}
                                        aria-expanded={isExpanded}
                                    >
                                        <span className={`ls-tr-q-num${tone !== 'neutral' ? ` ls-tr-q-num--${tone}` : ''}`}>
                                            {qr.questionNumber}
                                        </span>
                                        <span className="ls-tr-q-summary">
                                            <span className="ls-tr-q-heading">
                                                <span className={`ls-tr-q-tone--${tone}`} aria-hidden="true">
                                                    {iconSymbol}
                                                </span>
                                                <span>Question {qr.questionNumber}</span>
                                            </span>
                                            <span className="ls-tr-q-sub">
                                                {/* PRD-0040: In locked-review, don't show score breakdown */}
                                                {visibility.showCorrectAnswers ? (
                                                    <>
                                                        Result:{' '}
                                                        <span className={`ls-tr-q-tone--${tone}`}>
                                                            {qr.score} / {qr.maxScore} points
                                                        </span>
                                                    </>
                                                ) : (
                                                    <span>Tap to view your answer</span>
                                                )}
                                            </span>
                                        </span>
                                        <span
                                            className={`ls-tr-q-chevron${isExpanded ? ' ls-tr-q-chevron--open' : ''}`}
                                            aria-hidden="true"
                                        >
                                            <ChevronDownIcon />
                                        </span>
                                    </button>

                                    {/* Expanded Detail */}
                                    {isExpanded && (
                                        <div className="ls-tr-q-detail">
                                            <div
                                                className={`ls-tr-q-answers-grid${!showCorrectKey ? ' ls-tr-q-answers-grid--single' : ''}`}
                                            >
                                                {/* Student Answer */}
                                                <div>
                                                    <div className="ls-tr-q-field-label">Your Response</div>
                                                    <div className="ls-tr-q-answer-box">
                                                        {qr.studentAnswer ? (
                                                            formatAnswer(qr.studentAnswer)
                                                        ) : (
                                                            <span className="ls-sd-unanswered-text">
                                                                No answer recorded
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Correct Answer — only when review is released */}
                                                {showCorrectKey && (
                                                    <div>
                                                        <div className="ls-tr-q-field-label">Correct Key</div>
                                                        <div className="ls-tr-q-answer-box ls-tr-q-answer-box--correct">
                                                            {formatAnswer(qr.correctAnswer)}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>

                                            {/* Explainer Feedback — only when feedback is released */}
                                            {visibility.showAIFeedback && qr.feedback && (
                                                <div className="ls-tr-q-explanation">
                                                    <div className="ls-tr-q-explanation-title">Explanation</div>
                                                    {qr.feedback}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        }) : (
                            <div className="ls-tr-empty-breakdown">
                                {isWritingResult
                                    ? 'This writing submission does not include a per-question breakdown. Your writing result is saved, and detailed grading will appear once review is available.'
                                    : 'Detailed question breakdown is not available for this result yet.'}
                            </div>
                        )}
                    </div>
                </section>
            </div>
        );
    };

    return (
        <NativeDialog
            opened={opened}
            onClose={onClose}
            title="Test Results Analysis"
            icon={<ChartBadgeIcon />}
            size="lg"
            flushBody
            className="ls-results-dialog"
            footerEndAligned
            footer={(
                <button
                    type="button"
                    className="assignment-dialog__btn assignment-dialog__btn--primary"
                    onClick={onClose}
                >
                    Close
                </button>
            )}
        >
            {renderContent()}
        </NativeDialog>
    );
};

export default TestResultsModal;
