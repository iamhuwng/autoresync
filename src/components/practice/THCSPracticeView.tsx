/**
 * THCSPracticeView — THCS test-taking for unsupervised contexts
 *
 * This is a FAITHFUL COPY of THCSTestLayout.tsx (the real test-taking interface)
 * with all RTDB session dependencies removed. The UI is identical.
 *
 * Differences from THCSTestLayout:
 * - No RTDB session listeners (player registration, heartbeat, session status)
 * - No RTDB answer auto-save
 * - Timer is local (not synced from session startTime)
 * - Submission saves to test_results/ + optionally homework_submissions/
 * - Navigation goes to homework detail or academic record (not waiting room)
 *
 * Reused from THCSTestLayout (100% matching UI):
 * - THCSSectionNav (top sections + bottom question pills)
 * - THCSPassagePanel (reading passages)
 * - THCSQuestionRenderer (all question types)
 * - THCSSubmitConfirmation modal
 * - Two-column / single-column layouts
 * - Gradient background, glassmorphism header, 3-zone header
 * - Section auto-advance, visited tracking
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { buildRoute, ROUTES } from '../../constants/routes';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useAuth } from '../../hooks/useAuth';

import THCSQuestionRenderer from '../thcs-student/THCSQuestionRenderer';
import THCSSectionNav from '../thcs-student/THCSSectionNav';
import type { SectionStatus } from '../thcs-student/THCSSectionNav';
import THCSPassagePanel from '../thcs-student/THCSPassagePanel';
import THCSSubmitConfirmation from '../thcs-student/THCSSubmitConfirmation';

import { markThcsTest, thcsResultToTestMarkingResult } from '../../services/thcsAutoMarking.service';
import { gradePendingWritingResultsInMemory } from '../../services/thcsWritingGrading.service';
import { getTestResult, saveTestResult } from '../../services/testResults.service';
import { notifyCommittedEvent } from '../../services/notificationProducerClient';
import { getThcsTestFromFirebase } from '../../services/thcsTestStorage';
import { homeworkServerAuthorityEnabled, isV2AttemptId } from '../../services/homeworkAttemptClient';
import { readThcsStudentTest, submitThcsStudentAttempt } from '../../services/thcsStudentClient';
import { useIntegrityAttempt } from '../../features/integrity-v2';
import { shuffleTest } from '../../utils/thcsShuffle';
import { Button } from '../modern';
import { getSubmissionById } from '../../services/homeworkSubmissionService';
import { getHomeworkById } from '../../services/homeworkManager'; // PRD-0036
import { useTestIntegrity } from '../../hooks/test/useTestIntegrity'; // PRD-0036
import { useAntiCopyPaste } from '../../hooks/test/useAntiCopyPaste'; // PRD-0036
import { useFullscreenMode } from '../../hooks/test/useFullscreenMode'; // PRD-0036 ISSUE-4
import { useTestCompletionCheck } from '../../hooks/test/useTestCompletionCheck';
import { toast } from '../modern/ToastNotification'; // PRD-0036
import type { AntiCheatConfig } from '../../types/integrity.types'; // PRD-0036
import { useBeforeUnloadWarning } from '../../hooks/test/useBeforeUnloadWarning'; // PRD-0036 Task 10.1
import { toHomeworkIntegrity } from '../../utils/integrityUtils';
import { push, ref } from 'firebase/database';
import { storage } from '../../core/platform/storage';
import type { SoloSessionProgress } from '../../types/practice.types';
import { buildSoloProgressStorageKey, readSoloProgress, removeSoloProgress } from '../../services/soloProgress.service';
import { database } from '../../services/firebase';
import {
    summarizeError,
    summarizeIntegritySnapshot,
    trackAntiCheatAction,
} from '../../services/antiCheatReporting';
import { buildThcsPracticePersistenceContext } from './thcsPracticeResultContext';
import { studentResumeService } from '../../services/studentResume.service';
import { createExternalAudioClient, resolveThcsAudioOrigin, type ThcsAudioScope } from '../../services/externalAudioClient';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { ThcsSectionAudio } from './ThcsSectionAudio';

import type { SectionResult, THCSGradingStatus, THCSTest } from '../../types/thcs-test.types';
import type { PracticeContext } from '../../types/practice.types';

// ── Constants ──────────────────────────────────────────────────────────────────

const READING_INTENTS = ['reading-cloze-mcq', 'reading-comprehension', 'reading-announcement', 'reading-cloze-wordbank'];
const PUSH_ID = /^[A-Za-z0-9_-]{20}$/u;

async function prepareHomeworkResultIdentity(input: {
    materialId: string;
    studentId: string;
    homeworkId: string;
    submissionId: string;
    answers: Record<string, string | string[]>;
    currentQuestion: number;
    timeElapsed: number;
}): Promise<{ resultId: string; submissionOperationId: string }> {
    const scopeContext = {
        mode: 'homework' as const,
        homeworkId: input.homeworkId,
        submissionId: input.submissionId,
    };
    const progressKey = buildSoloProgressStorageKey({
        materialId: input.materialId,
        studentId: input.studentId,
        scopeContext,
    });
    const existing = (await readSoloProgress({
        materialId: input.materialId,
        studentId: input.studentId,
        scopeContext,
    })).progress;
    const resultId = existing?.acceptedResultId ?? push(ref(database, 'test_results')).key;
    if (!resultId || !PUSH_ID.test(resultId)) {
        throw new Error('Homework result identity is invalid.');
    }
    const submissionOperationId = existing?.submissionOperationId || `${input.submissionId}__submit`;
    const now = Date.now();
    const progress: SoloSessionProgress = {
        ...(existing ?? {} as SoloSessionProgress),
        materialId: input.materialId,
        studentId: input.studentId,
        scopeContext,
        attemptId: existing?.attemptId || input.submissionId,
        submissionOperationId,
        acceptedResultId: resultId,
        submitPhase: 'submitting',
        answers: input.answers as unknown as Record<number, any>,
        currentQuestion: input.currentQuestion,
        timeElapsed: input.timeElapsed,
        startedAt: existing?.startedAt ?? Math.max(0, now - input.timeElapsed * 1000),
        lastSavedAt: now,
    };
    await storage.set(progressKey, progress);
    return { resultId, submissionOperationId };
}

// ── Props ──────────────────────────────────────────────────────────────────────

export interface THCSPracticeViewProps {
    materialId: string;
    practiceContext: PracticeContext;
}

// ── Component ──────────────────────────────────────────────────────────────────

export const THCSPracticeView: React.FC<THCSPracticeViewProps> = ({
    materialId,
    practiceContext,
}) => {
    const navigate = useNavigate();
    const { user } = useAuth();
    const audioOrigin = resolveThcsAudioOrigin();
    const audioClient = useMemo(() => user && audioOrigin
        ? createExternalAudioClient(audioOrigin, () => user.getIdToken()) : null, [audioOrigin, user]);
    const { homeworkId, submissionId, courseId, moduleId } = practiceContext;
    const thcsScope = useMemo<ThcsAudioScope>(() => ({
        testId: materialId, homeworkId, submissionId, courseId, moduleId,
    }), [materialId, homeworkId, submissionId, courseId, moduleId]);

    // ── Load THCS test data ────────────────────────────────────────────────────
    const [testData, setTestData] = useState<THCSTest | null>(null);
    const [serverShuffled, setServerShuffled] = useState(false);
    const [attemptHandle, setAttemptHandle] = useState<string>();
    const [loadingTest, setLoadingTest] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);

    // ── Calculate elapsed time for homework resume ──────────────────────────────
    // IMPORTANT: All useState/useEffect hooks MUST be above early returns (React Rules of Hooks)
    const [initialElapsedSeconds, setInitialElapsedSeconds] = useState(0);
    const [elapsedLoaded, setElapsedLoaded] = useState(
        // Only need to load elapsed time for homework with a submissionId
        !(practiceContext.type === 'homework' && practiceContext.submissionId)
    );

    useEffect(() => {
        if (!materialId) return;
        const controller = new AbortController();
        const load = async () => {
            setLoadingTest(true);
            setLoadError(null);
            setServerShuffled(false);
            setAttemptHandle(undefined);
            try {
                if (homeworkServerAuthorityEnabled() && (practiceContext.type !== 'homework' || isV2AttemptId(submissionId))) {
                    const serverRead = await readThcsStudentTest(
                        {
                            mode: practiceContext.type,
                            testId: materialId,
                            homeworkId,
                            attemptId: submissionId,
                            courseId,
                            moduleId,
                        },
                        { signal: controller.signal },
                    );
                    if (controller.signal.aborted) return;
                    setTestData(serverRead.document);
                    setServerShuffled(serverRead.serverShuffled === true);
                    return;
                }
                const result = await getThcsTestFromFirebase(materialId);
                if (result.success && result.data) {
                    const loaded = result.data.externalAudioVersionId
                        ? await audioClient?.readThcs(thcsScope, controller.signal) : { document: result.data };
                    if (controller.signal.aborted) return;
                    if (!loaded) {
                        setLoadError('This THCS test is unavailable.');
                        return;
                    }
                    setTestData(loaded.document);
                    setAttemptHandle('attemptHandle' in loaded ? loaded.attemptHandle : undefined);
                } else {
                    if (!controller.signal.aborted) setLoadError('Failed to load THCS test');
                }
            } catch {
                if (!controller.signal.aborted) setLoadError('Failed to load THCS test');
            } finally {
                if (!controller.signal.aborted) setLoadingTest(false);
            }
        };
        void load();
        return () => controller.abort();
    }, [audioClient, materialId, thcsScope]);

    useEffect(() => {
        // If not homework or no submissionId, nothing to load
        if (practiceContext.type !== 'homework' || !practiceContext.submissionId) {
            setElapsedLoaded(true);
            return;
        }

        const loadSubmission = async () => {
            try {
                const submission = await getSubmissionById(practiceContext.submissionId!);
                if (submission?.startedAt && submission.status === 'in_progress') {
                    const elapsedMs = Date.now() - submission.startedAt;
                    const elapsedSec = Math.floor(elapsedMs / 1000);
                    console.log(
                        `[THCSPractice] Resuming homework: startedAt=${new Date(submission.startedAt).toISOString()}, ` +
                        `elapsed=${elapsedSec}s (${Math.floor(elapsedSec / 60)}m ${elapsedSec % 60}s)`
                    );
                    setInitialElapsedSeconds(Math.max(0, elapsedSec));
                }
            } catch (err) {
                console.warn('[THCSPractice] Failed to load submission for timer resume:', err);
                // Fail open: start with fresh timer rather than blocking the student
            } finally {
                setElapsedLoaded(true);
            }
        };

        loadSubmission();
    }, [practiceContext.type, practiceContext.submissionId]);

    // ── Early return: loading / error ──────────────────────────────────────────
    if (loadingTest) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: 'linear-gradient(135deg, #faf5ff 0%, #f0f9ff 50%, #f0fdfa 100%)' }}>
                <div style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⏳</div>
                    <div style={{ fontSize: '1.25rem', fontWeight: 600, color: '#1e293b' }}>Loading test...</div>
                </div>
            </div>
        );
    }

    if (loadError || !testData) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: 'linear-gradient(135deg, #faf5ff 0%, #f0f9ff 50%, #f0fdfa 100%)' }}>
                <div style={{ textAlign: 'center', maxWidth: 400, padding: '2rem' }}>
                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>❌</div>
                    <div style={{ fontSize: '1.25rem', fontWeight: 600, color: '#1e293b', marginBottom: '0.5rem' }}>Test Not Found</div>
                    <div style={{ color: '#64748b', marginBottom: '1.5rem' }}>{loadError || 'Unable to load test.'}</div>
                    <Button variant="primary" onClick={() => navigate(-1)}>Go Back</Button>
                </div>
            </div>
        );
    }

    // Show loading until elapsed time is resolved
    if (!elapsedLoaded) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: 'linear-gradient(135deg, #faf5ff 0%, #f0f9ff 50%, #f0fdfa 100%)' }}>
                <div style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⏳</div>
                    <div style={{ fontSize: '1.25rem', fontWeight: 600, color: '#1e293b' }}>Resuming test...</div>
                </div>
            </div>
        );
    }

    // Render the actual test experience
    return (
        <THCSPracticeInner
            testData={testData}
            serverShuffled={serverShuffled}
            materialId={materialId}
            practiceContext={practiceContext}
            initialElapsedSeconds={initialElapsedSeconds}
            audioClient={audioClient}
            thcsScope={thcsScope}
            attemptHandle={attemptHandle}
        />
    );
};

// ── Inner component (only rendered after testData is loaded) ────────────────

const THCSPracticeInner: React.FC<{
    testData: THCSTest;
    serverShuffled?: boolean;
    materialId: string;
    practiceContext: PracticeContext;
    initialElapsedSeconds?: number;
    audioClient: ReturnType<typeof createExternalAudioClient> | null;
    thcsScope: ThcsAudioScope;
    attemptHandle?: string;
}> = ({ testData, serverShuffled = false, materialId, practiceContext, initialElapsedSeconds = 0, audioClient, thcsScope, attemptHandle }) => {
    const { user, profile } = useAuth();
    const { trackAction } = useFeatureTracking(FEATURE_IDS.testTaking);
    const savedAudioResult = useRef<string | undefined>(undefined);
    const [sectionPlays, setSectionPlays] = useState<Record<string, number>>({});
    const sectionAudioPositions = useRef<Record<string, number>>({});
    const navigate = useNavigate();
    const isHomework = practiceContext.type === 'homework';

    useTestCompletionCheck({
        sessionCode: undefined,
        enabled: isHomework && Boolean(user?.uid) && Boolean(practiceContext.homeworkId),
        mode: 'homework',
        surface: 'thcs_homework',
        homeworkId: practiceContext.homeworkId,
        studentId: user?.uid,
        submissionId: practiceContext.submissionId,
    });

    // ── Back navigation (context-aware) ───────────────────────────────────────
    const handleBack = useCallback(() => {
        void studentResumeService.clearResume();
        if (practiceContext.type === 'homework') {
            navigate(ROUTES.STUDENT_HOMEWORK);
        } else if (practiceContext.courseId) {
            navigate(buildRoute('STUDENT_COURSE_DETAIL', { courseId: practiceContext.courseId }));
        } else {
            navigate(ROUTES.STUDENT_LIBRARY);
        }
    }, [navigate, practiceContext]);

    // Shuffle per student (deterministic); skip when server already shuffled with attempt shuffleSeed.
    const shuffledTestData = useMemo(() => {
        if (serverShuffled || !user?.uid) return testData;
        return shuffleTest(testData, user.uid);
    }, [serverShuffled, testData, user?.uid]);

    // ── Navigation State ───────────────────────────────────────────────────────
    const [currentSectionIndex, setCurrentSectionIndex] = useState(0);
    const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
    const [visitedSections, setVisitedSections] = useState<Set<number>>(new Set([0]));

    // ── Answer State ───────────────────────────────────────────────────────────
    const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
    const [flaggedQuestions, setFlaggedQuestions] = useState<Set<string>>(new Set());

    // ── Submission State ───────────────────────────────────────────────────────
    const [isSubmitted, setIsSubmitted] = useState(false);
    const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const submissionStartedRef = useRef(false);
    const committedGradingSnapshotRef = useRef<{
        resultId: string;
        totalPoints: number;
        maxPoints: number;
        scaledScore: number;
        percentage: number;
        pendingWritingCount: number;
        gradingStatus: THCSGradingStatus;
        sectionResults: SectionResult[];
        questionCorrectMap: Record<string, boolean>;
    } | null>(null);
    const [questionResults, setQuestionResults] = useState<Record<string, boolean>>({});
    const [scoreDisplay, setScoreDisplay] = useState<{
        scaledScore: number;
        rawScore: number;
        maxRaw: number;
        percentage: number;
        pendingWritingCount?: number;
    } | null>(null);

    // PRD-0036 Task 10.1: Warn student before closing/refreshing during active test
    useBeforeUnloadWarning({ enabled: !isSubmitted && !isSubmitting });

    // ── Timer (local, not session-synced) ──────────────────────────────────────
    // BUG FIX: When resuming homework, calculate remaining time from submission's startedAt
    // instead of always starting fresh from full duration.
    const totalDurationSeconds = testData.metadata.duration * 60;
    const clampedInitialElapsed = Math.min(initialElapsedSeconds, totalDurationSeconds);
    const [timeRemaining, setTimeRemaining] = useState(
        Math.max(0, totalDurationSeconds - clampedInitialElapsed)
    );
    const [timeElapsed, setTimeElapsed] = useState(clampedInitialElapsed);
    const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const handleSubmitRef = useRef<(timerExpired?: boolean) => void>(() => { });

    const rawCurrentSection = shuffledTestData.sections[currentSectionIndex];
    const audioSectionId = rawCurrentSection?.id;
    const audioAssetId = rawCurrentSection?.externalAudio?.assetId;
    const audioVersionId = testData.externalAudioVersionId;
    const audioScope = useMemo(() => {
        if (!audioSectionId || !audioAssetId || !audioVersionId) return null;
        return { ...thcsScope, versionId: audioVersionId, sectionId: audioSectionId, assetId: audioAssetId,
            ...(thcsScope.courseId && attemptHandle ? { attemptHandle } : {}) };
    }, [attemptHandle, audioAssetId, audioSectionId, audioVersionId, thcsScope]);

    // ── Passage Resolution ──────────────────────────────────────────────────
    // Backward-compat: the converter outputs both flat fields (passageContent, passageTitle)
    // and a nested `passage` object. Older edits only updated the flat fields.
    // This resolver ensures the student view always gets the best available passage data.
    const currentSection = useMemo(() => {
        if (!rawCurrentSection) return rawCurrentSection;

        const sec = rawCurrentSection as any; // access untyped flat fields
        const flatContent: string | undefined = sec.passageContent;
        const flatTitle: string | undefined = sec.passageTitle;
        const nestedPassage = sec.passage as typeof rawCurrentSection.passage;

        // Case 1: nested passage exists and no flat content → use as-is
        if (nestedPassage?.content && !flatContent) return rawCurrentSection;

        // Case 2: flat content exists but no nested passage → construct from flat
        if (flatContent && !nestedPassage?.content) {
            return {
                ...rawCurrentSection,
                passage: {
                    id: nestedPassage?.id || crypto.randomUUID(),
                    content: flatContent,
                    title: flatTitle || nestedPassage?.title || rawCurrentSection.name,
                    imageUrl: nestedPassage?.imageUrl,
                    wordCount: nestedPassage?.wordCount || flatContent.split(/\s+/).length,
                },
            };
        }

        // Case 3: both exist — prefer whichever is longer (longer = more likely the real passage)
        if (flatContent && nestedPassage?.content && flatContent.length > nestedPassage.content.length) {
            return {
                ...rawCurrentSection,
                passage: {
                    ...nestedPassage,
                    content: flatContent,
                    title: flatTitle || nestedPassage.title,
                    wordCount: flatContent.split(/\s+/).length,
                },
            };
        }

        // Case 4: nested passage is fine as-is
        return rawCurrentSection;
    }, [rawCurrentSection]);

    const allQuestions = shuffledTestData.sections.flatMap(s => s.questions);
    const totalQuestions = allQuestions.length;

    // Responsive
    const isMobile = useMediaQuery('(max-width: 767px)');
    const isTablet = useMediaQuery('(max-width: 1023px)');

    // ── Timer ──────────────────────────────────────────────────────────────────
    useEffect(() => {
        if (isSubmitted) {
            if (timerRef.current) clearInterval(timerRef.current);
            return;
        }

        timerRef.current = setInterval(() => {
            setTimeRemaining(prev => Math.max(0, prev - 1));
            setTimeElapsed(prev => prev + 1);
        }, 1000);

        return () => {
            if (timerRef.current) clearInterval(timerRef.current);
        };
    }, [isSubmitted]);

    useEffect(() => {
        if (timeRemaining <= 0 && !isSubmitted) handleSubmitRef.current(true);
    }, [timeRemaining, isSubmitted]);

    // ── Answer Management (same as THCSTestLayout) ─────────────────────────────
    const handleAnswer = useCallback((questionNumber: number, answer: string | string[] | null) => {
        const qNum = questionNumber.toString();
        setAnswers(prev => {
            const next = { ...prev };
            if (answer === null) {
                delete next[qNum];
            } else {
                next[qNum] = answer;
            }
            return next;
        });
    }, []);

    // ── Flag Toggle ────────────────────────────────────────────────────────────
    const handleToggleFlag = useCallback((questionId: string) => {
        setFlaggedQuestions(prev => {
            const next = new Set(prev);
            if (next.has(questionId)) {
                next.delete(questionId);
            } else {
                next.add(questionId);
            }
            return next;
        });
    }, []);

    // ── Section Navigation (same as THCSTestLayout) ────────────────────────────
    const handleSectionChange = useCallback((index: number) => {
        setCurrentSectionIndex(index);
        setCurrentQuestionIndex(0);
        setVisitedSections(prev => {
            const next = new Set(prev);
            next.add(index);
            return next;
        });
    }, []);

    const handleQuestionClick = useCallback((sectionIndex: number, questionIndex: number) => {
        setCurrentSectionIndex(sectionIndex);
        setCurrentQuestionIndex(questionIndex);
        const qId = shuffledTestData.sections[sectionIndex]?.questions[questionIndex]?.id;
        if (qId) {
            document.getElementById(`thcs-q-${qId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }, [shuffledTestData]);

    // ── Question-level prev/next navigation ────────────────────────────────────
    const isFirstQuestionGlobally = currentSectionIndex === 0 && currentQuestionIndex === 0;
    const isLastQuestionGlobally = currentSectionIndex === shuffledTestData.sections.length - 1
        && currentQuestionIndex >= (currentSection?.questions?.length ?? 1) - 1;

    const handlePrevQuestion = useCallback(() => {
        if (currentQuestionIndex > 0) {
            const prevIdx = currentQuestionIndex - 1;
            setCurrentQuestionIndex(prevIdx);
            const qId = shuffledTestData.sections[currentSectionIndex]?.questions[prevIdx]?.id;
            if (qId) setTimeout(() => document.getElementById(`thcs-q-${qId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
        } else if (currentSectionIndex > 0) {
            const prevSecIdx = currentSectionIndex - 1;
            const prevSec = shuffledTestData.sections[prevSecIdx];
            const lastQIdx = (prevSec?.questions?.length ?? 1) - 1;
            handleSectionChange(prevSecIdx);
            setCurrentQuestionIndex(lastQIdx);
            setTimeout(() => {
                const qId = prevSec?.questions?.[lastQIdx]?.id;
                if (qId) document.getElementById(`thcs-q-${qId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 100);
        }
    }, [currentQuestionIndex, currentSectionIndex, shuffledTestData, handleSectionChange]);

    const handleNextQuestion = useCallback(() => {
        const secQuestions = shuffledTestData.sections[currentSectionIndex]?.questions;
        if (secQuestions && currentQuestionIndex < secQuestions.length - 1) {
            const nextIdx = currentQuestionIndex + 1;
            setCurrentQuestionIndex(nextIdx);
            const qId = secQuestions[nextIdx]?.id;
            if (qId) setTimeout(() => document.getElementById(`thcs-q-${qId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
        } else if (currentSectionIndex < shuffledTestData.sections.length - 1) {
            handleSectionChange(currentSectionIndex + 1);
            setCurrentQuestionIndex(0);
            setTimeout(() => document.getElementById('thcs-questions-start')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
        }
    }, [currentQuestionIndex, currentSectionIndex, shuffledTestData, handleSectionChange]);

    // ── Section Completion Tracking ─────────────────────────────────────────────
    const sectionStatuses: SectionStatus[] = useMemo(() => {
        return shuffledTestData.sections.map((section, i) => {
            const sectionAnswered = section.questions.filter(
                q => !!answers[q.questionNumber.toString()]
            ).length;
            const sectionTotal = section.questions.length;
            const isComplete = sectionAnswered === sectionTotal && sectionTotal > 0;

            if (i === currentSectionIndex) return 'active';
            if (isComplete) return 'completed';
            if (visitedSections.has(i) && !isComplete) return 'incomplete';
            return 'default';
        });
    }, [shuffledTestData.sections, answers, currentSectionIndex, visitedSections]);

    // ── Auto-advance to next section when current is fully answered ─────────
    useEffect(() => {
        if (isSubmitted) return;
        const section = shuffledTestData.sections[currentSectionIndex];
        if (!section) return;

        const sectionAnswered = section.questions.filter(
            q => !!answers[q.questionNumber.toString()]
        ).length;
        const sectionTotal = section.questions.length;

        let timer: ReturnType<typeof setTimeout> | null = null;

        if (sectionAnswered === sectionTotal && sectionTotal > 0) {
            const nextIncomplete = shuffledTestData.sections.findIndex((s, i) => {
                if (i <= currentSectionIndex) return false;
                const answered = s.questions.filter(q => !!answers[q.questionNumber.toString()]).length;
                return answered < s.questions.length;
            });

            if (nextIncomplete !== -1) {
                timer = setTimeout(() => {
                    handleSectionChange(nextIncomplete);
                    document.getElementById('thcs-questions-start')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 600);
            }
        }

        return () => {
            if (timer) clearTimeout(timer);
        };
    }, [answers, currentSectionIndex, shuffledTestData.sections, isSubmitted, handleSectionChange]);

    // ── PRD-0036: Anti-Cheat Integration (Task 6.2) ─────────────────────────
    // IMPORTANT: These MUST be declared before handleSubmit which references them
    const integrityV2 = useIntegrityAttempt();
    const useLegacyHomeworkIntegrity = isHomework && integrityV2.mode === null;
    const [antiCheatConfig, setAntiCheatConfig] = useState<AntiCheatConfig | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    // Fetch antiCheatConfig from homework document (only for legacy homework context)
    useEffect(() => {
        if (!useLegacyHomeworkIntegrity || !practiceContext.homeworkId) return;
        getHomeworkById(practiceContext.homeworkId).then(hw => {
            if (hw?.antiCheatConfig) {
                setAntiCheatConfig(hw.antiCheatConfig as AntiCheatConfig);
            }
        }).catch(err => console.warn('[THCSPractice] Failed to load anti-cheat config:', err));
    }, [useLegacyHomeworkIntegrity, practiceContext.homeworkId]);

    const {
        addEvent,
        warningLevel,
        warningMessage,
        shouldAutoSubmit,
        flushEvents,
        getIntegrityReport,
    } = useTestIntegrity({
        config: useLegacyHomeworkIntegrity ? antiCheatConfig : null,
        context: 'homework',
        surface: 'thcs_homework',
        studentId: user?.uid || '',
        testId: materialId,
        homeworkId: practiceContext.homeworkId,
        submissionId: practiceContext.submissionId,
    });

    // ── Submission ──────────────────────────────────────────────────────────────
    const handleSubmit = useCallback(async (flushReason = 'homework_submit', timerExpired = timeRemaining <= 0) => {
        if (!user?.uid || submissionStartedRef.current) return;

        submissionStartedRef.current = true;
        setIsSubmitting(true);
        setShowSubmitConfirm(false);

        try {
            if (timerRef.current) clearInterval(timerRef.current);

            let flushMeta: Record<string, unknown> | undefined;
            if (isHomework) {
                const flushed = await integrityV2.flushNow();
                if (flushed) flushMeta = { ...flushed };
            }

            if (homeworkServerAuthorityEnabled() && (!isHomework || isV2AttemptId(practiceContext.submissionId))) {
                const submitRes = await submitThcsStudentAttempt({
                    mode: practiceContext.type,
                    testId: testData.id,
                    answers,
                    timeElapsed,
                    operationId: crypto.randomUUID(),
                    homeworkId: practiceContext.homeworkId,
                    attemptId: practiceContext.submissionId,
                    courseId: practiceContext.courseId,
                    moduleId: practiceContext.moduleId,
                    courseName: practiceContext.courseName,
                    ...(flushMeta ? { inlineBatch: flushMeta } : {}),
                });
                setQuestionResults(submitRes.questionCorrectMap ?? {});
                setScoreDisplay({
                    scaledScore: submitRes.scaledScore,
                    rawScore: submitRes.totalScore,
                    maxRaw: submitRes.maxScore,
                    percentage: submitRes.percentage,
                    pendingWritingCount: submitRes.pendingWritingCount,
                });
                if (isHomework && practiceContext.submissionId) {
                    void notifyCommittedEvent({
                        eventKind: 'homework-submitted',
                        submissionId: practiceContext.submissionId,
                    }).catch(() => {});
                    const progressScope = {
                        mode: 'homework' as const,
                        homeworkId: practiceContext.homeworkId,
                        submissionId: practiceContext.submissionId,
                    };
                    void removeSoloProgress({ materialId, studentId: user.uid, scopeContext: progressScope }).catch(() => undefined);
                }
                void notifyCommittedEvent({ eventKind: 'result-completed', resultId: submitRes.resultId }).catch(() => {});
                void studentResumeService.clearResume();
                setIsSubmitted(true);
                if (timerExpired) toast.warning("Time's up! Your answers have been submitted.");
                setTimeout(() => {
                    if (isHomework) {
                        navigate(ROUTES.STUDENT_HOMEWORK, { replace: true, state: { justSubmitted: true } });
                    } else {
                        navigate(ROUTES.STUDENT_ACADEMIC_RECORD, { replace: true, state: { resultId: submitRes.resultId, showResult: true } });
                    }
                }, 4000);
                return;
            }

            const { academicContext, resultContext } = buildThcsPracticePersistenceContext({
                materialId,
                practiceContext,
                title: testData.metadata.title,
                duration: testData.metadata.duration,
            });

            const homeworkIdentity = isHomework
                ? await prepareHomeworkResultIdentity({
                    materialId,
                    studentId: user.uid,
                    homeworkId: practiceContext.homeworkId || '',
                    submissionId: practiceContext.submissionId || '',
                    answers,
                    currentQuestion: currentQuestionIndex,
                    timeElapsed,
                })
                : undefined;

            // Reuse any already-committed canonical grading snapshot on in-session or post-reload retries
            // so non-deterministic AI writing grading cannot diverge from the immutable RTDB result.
            const submitCourse = Boolean(attemptHandle && audioClient && thcsScope.courseId);
            const expectedCommittedResultId = savedAudioResult.current ?? homeworkIdentity?.resultId ?? null;
            let committedSnapshot = (
                expectedCommittedResultId
                && committedGradingSnapshotRef.current?.resultId === expectedCommittedResultId
            )
                ? committedGradingSnapshotRef.current
                : null;

            if (!committedSnapshot && !submitCourse && homeworkIdentity?.resultId) {
                // Fail closed if RTDB lookup rejects so a transient error on a post-reload retry
                // cannot fall through to non-deterministic AI regrading and diverge from RTDB.
                const existingResult = await getTestResult(homeworkIdentity.resultId);
                if (
                    existingResult
                    && existingResult.resultId === homeworkIdentity.resultId
                    && existingResult.studentId === user.uid
                    && existingResult.testId === testData.id
                    && existingResult.submissionOperationId === homeworkIdentity.submissionOperationId
                ) {
                    const existingTotal = Number(existingResult.totalScore ?? 0);
                    const existingMax = Number(existingResult.maxScore ?? 0);
                    const existingScaled = typeof existingResult.thcsData?.scaledScore === 'number'
                        ? existingResult.thcsData.scaledScore
                        : (existingMax > 0 ? Math.round((existingTotal / existingMax) * 10 * 10) / 10 : 0);
                    const existingPct = existingMax > 0
                        ? Math.round((existingTotal / existingMax) * 100 * 10) / 10
                        : Number(existingResult.percentage ?? 0);
                    const existingPending = Number((existingResult.thcsData as { pendingWritingCount?: number } | undefined)?.pendingWritingCount ?? 0);
                    const existingStatus = (
                        (existingResult.thcsData as { gradingStatus?: THCSGradingStatus } | undefined)?.gradingStatus
                        ?? (existingPending > 0 ? 'auto-graded' : 'fully-graded')
                    );
                    const existingQuestionMap: Record<string, boolean> = {};
                    for (const qr of existingResult.questionResults || []) {
                        existingQuestionMap[String(qr.questionNumber)] = Boolean(qr.isCorrect);
                    }
                    committedSnapshot = {
                        resultId: existingResult.resultId,
                        totalPoints: existingTotal,
                        maxPoints: existingMax,
                        scaledScore: existingScaled,
                        percentage: existingPct,
                        pendingWritingCount: existingPending,
                        gradingStatus: existingStatus,
                        sectionResults: existingResult.thcsData?.sectionResults ?? [],
                        questionCorrectMap: existingQuestionMap,
                    };
                    committedGradingSnapshotRef.current = committedSnapshot;
                }
            }

            let effectiveSnapshot = committedSnapshot;
            let markingResultForSave: ReturnType<typeof thcsResultToTestMarkingResult>['markingResult'] | null = null;
            let thcsDataForSave: ReturnType<typeof thcsResultToTestMarkingResult>['thcsData'] | null = null;

            if (!effectiveSnapshot) {
                // Grade the test (including two-tier AI writing grading before persisting immutable test_results)
                let gradingResult = markThcsTest(
                    testData.id,
                    user.uid,
                    testData.sections,
                    answers
                );
                if (!submitCourse && gradingResult.gradingStatus === 'auto-graded') {
                    gradingResult = await gradePendingWritingResultsInMemory(gradingResult, testData.sections);
                }

                const questionCorrectMap: Record<string, boolean> = {};
                for (const [qNum, qr] of Object.entries(gradingResult.questionResults)) {
                    questionCorrectMap[qNum] = qr.isCorrect;
                }

                const converted = thcsResultToTestMarkingResult(
                    gradingResult,
                    testData.metadata,
                    testData.sections
                );
                markingResultForSave = converted.markingResult;
                thcsDataForSave = converted.thcsData;

                const computedPercentage = gradingResult.maxPoints > 0
                    ? Math.round((gradingResult.totalPoints / gradingResult.maxPoints) * 100 * 10) / 10
                    : 0;

                effectiveSnapshot = {
                    resultId: homeworkIdentity?.resultId ?? '',
                    totalPoints: gradingResult.totalPoints,
                    maxPoints: gradingResult.maxPoints,
                    scaledScore: gradingResult.scaledScore,
                    percentage: computedPercentage,
                    pendingWritingCount: converted.thcsData.pendingWritingCount,
                    gradingStatus: gradingResult.gradingStatus,
                    sectionResults: gradingResult.sectionResults,
                    questionCorrectMap,
                };
            }

            setQuestionResults(effectiveSnapshot.questionCorrectMap);
            setScoreDisplay({
                scaledScore: effectiveSnapshot.scaledScore,
                rawScore: effectiveSnapshot.totalPoints,
                maxRaw: effectiveSnapshot.maxPoints,
                percentage: effectiveSnapshot.percentage,
                pendingWritingCount: effectiveSnapshot.pendingWritingCount,
            });

            // Save the canonical result once, using the attempt-scoped identity on homework retries.
            const versionScope = { ...thcsScope, versionId: testData.externalAudioVersionId };
            const resultId = submitCourse
                ? (await audioClient!.submitThcsCourse(versionScope, attemptHandle!, answers, timeElapsed)).resultId
                : savedAudioResult.current ?? await saveTestResult(
                homeworkIdentity
                    ? `homework_practice_${practiceContext.submissionId}`
                    : `practice_${materialId}_${Date.now()}`,
                testData.id,
                user.uid,
                user.displayName || 'Student',
                markingResultForSave ?? {
                    totalScore: effectiveSnapshot.totalPoints,
                    maxScore: effectiveSnapshot.maxPoints,
                    percentage: Math.round(effectiveSnapshot.percentage),
                    completedAt: Date.now(),
                    questionResults: [],
                    summary: { correct: 0, incorrect: 0, partialCredit: 0, totalQuestions: 0 },
                },
                {
                    title: testData.metadata.title,
                    type: 'THCS-THPT',
                    skill: 'Mixed',
                    duration: testData.metadata.duration,
                },
                timeElapsed,
                undefined,
                false,
                undefined,
                academicContext,
                resultContext,
                thcsDataForSave ?? {
                    scaledScore: effectiveSnapshot.scaledScore,
                    sectionResults: effectiveSnapshot.sectionResults,
                    intentBreakdown: {},
                },
                undefined,
                homeworkIdentity || attemptHandle ? {
                    ...(homeworkIdentity ? {
                        stableResultId: homeworkIdentity.resultId,
                        submissionOperationId: homeworkIdentity.submissionOperationId,
                        studentPrivateHomework: true,
                    } : {}),
                    ...(attemptHandle ? { thcsMaterialVersionId: testData.externalAudioVersionId } : {}),
                } : undefined,
            );
            if (!submitCourse) {
                committedGradingSnapshotRef.current = {
                    ...effectiveSnapshot,
                    resultId,
                };
            }
            if (attemptHandle && audioClient && !submitCourse) {
                savedAudioResult.current = resultId;
                await audioClient.retainThcsResult(versionScope, resultId, attemptHandle);
            }
            if (submitCourse) {
                trackAction('finishTest', { mode: 'course_material' });
                toast.success('Test result saved.');
                void notifyCommittedEvent({ eventKind: 'result-completed', resultId });
            }

            // If homework, update homework_submissions
            if (isHomework && practiceContext.submissionId) {
                try {
                    const { submitHomework } = await import('../../services/homeworkSubmissionService');
                    // PRD-0036: Flush integrity events and build report before submission
                    await flushEvents(flushReason);
                    const integrityReport = getIntegrityReport();
                    // Assessment Integrity v2: never write attemptsNullified: true on homework.
                    const shouldNullify = false;
                    const homeworkIntegrity = antiCheatConfig ? toHomeworkIntegrity(integrityReport) : undefined;
                    const currentSubmission = await getSubmissionById(practiceContext.submissionId);
                    if (!currentSubmission
                        || currentSubmission.studentId !== user.uid
                        || currentSubmission.homeworkId !== practiceContext.homeworkId) {
                        throw new Error('Homework attempt no longer matches this student and assignment.');
                    }
                    if (currentSubmission.status === 'submitted' || currentSubmission.status === 'graded') {
                        if (currentSubmission.resultId !== resultId) {
                            throw new Error('Homework attempt is already linked to another result.');
                        }
                    } else {
                        if (currentSubmission.status !== 'in_progress') {
                            throw new Error('Homework attempt is not in progress.');
                        }
                        try {
                            await submitHomework(
                                practiceContext.submissionId,
                                resultId,
                                effectiveSnapshot.totalPoints,
                                effectiveSnapshot.maxPoints,
                                effectiveSnapshot.percentage,
                                effectiveSnapshot.scaledScore,
                                timeElapsed,
                                homeworkIntegrity,
                                shouldNullify || false,
                            );
                        } catch (submitError) {
                            // The transaction may have committed before a later projection/readback failed.
                            const committed = await getSubmissionById(practiceContext.submissionId);
                            if (committed?.studentId !== user.uid
                                || committed.homeworkId !== practiceContext.homeworkId
                                || !['submitted', 'graded'].includes(committed.status)
                                || committed.resultId !== resultId) {
                                throw submitError;
                            }
                        }
                    }
                    if (homeworkIntegrity) {
                        trackAntiCheatAction(
                            'persistHomeworkIntegrity',
                            {
                                context: 'homework',
                                surface: 'thcs_homework',
                                studentId: user.uid,
                                testId: testData.id,
                                homeworkId: practiceContext.homeworkId,
                                submissionId: practiceContext.submissionId,
                            },
                            {
                                status: 'success',
                                attemptsNullified: shouldNullify || false,
                                ...summarizeIntegritySnapshot(homeworkIntegrity),
                            },
                        );
                    }
                    console.log('✅ [THCSPractice] Homework submission updated');
                } catch (err) {
                    const integrityReport = antiCheatConfig ? getIntegrityReport() : null;
                    const homeworkIntegrity = integrityReport
                        ? toHomeworkIntegrity(integrityReport)
                        : undefined;
                    if (homeworkIntegrity) {
                        trackAntiCheatAction(
                            'persistHomeworkIntegrity',
                            {
                                context: 'homework',
                                surface: 'thcs_homework',
                                studentId: user.uid,
                                testId: testData.id,
                                homeworkId: practiceContext.homeworkId,
                                submissionId: practiceContext.submissionId,
                            },
                            {
                                status: 'failed',
                                ...summarizeIntegritySnapshot(homeworkIntegrity),
                                ...summarizeError(err),
                            },
                        );
                    }
                    console.warn('[THCSPractice] Homework submission update failed:', err);
                    throw err;
                }
                const progressScope = {
                    mode: 'homework' as const,
                    homeworkId: practiceContext.homeworkId,
                    submissionId: practiceContext.submissionId,
                };
                void removeSoloProgress({ materialId, studentId: user.uid, scopeContext: progressScope }).catch(() => undefined);
            }

            void studentResumeService.clearResume();
            setIsSubmitted(true);
            if (timerExpired) toast.warning("Time's up! Your answers have been submitted.");

            // Fire-and-forget: academic record
            if (effectiveSnapshot.gradingStatus === 'fully-graded') {
                import('../../services/academicRecordService').then(({ updateThcsProgress }) => {
                    updateThcsProgress(user.uid, {
                        resultId,
                        testId: testData.id,
                        testTitle: testData.metadata.title,
                        scaledScore: effectiveSnapshot.scaledScore,
                        gradeLevel: testData.metadata.gradeLevel || 9,
                        examType: testData.metadata.examType || 'general',
                        sectionResults: effectiveSnapshot.sectionResults,
                    }).catch(err => console.warn('Academic record update failed:', err));
                }).catch(err => console.warn('Failed to load academicRecordService:', err));

            }

            // Fire-and-forget: formative feedback generation from the saved result
            import('../../services/resultFeedbackGeneration.service').then(({ triggerFormativeFeedbackForSavedResult }) => {
                triggerFormativeFeedbackForSavedResult(resultId);
            }).catch(err => console.warn('Failed to load resultFeedbackGeneration service:', err));

            // Navigate after showing results briefly
            setTimeout(() => {
                if (isHomework) {
                    navigate(ROUTES.STUDENT_HOMEWORK, {
                        replace: true,
                        state: { justSubmitted: true },
                    });
                } else {
                    navigate(ROUTES.STUDENT_ACADEMIC_RECORD, {
                        replace: true,
                        state: { resultId, showResult: true },
                    });
                }
            }, 4000);

        } catch (error) {
            submissionStartedRef.current = false;
            console.error('Submission failed:', error);
            toast.error('Failed to submit. Please try again.');
        } finally {
            setIsSubmitting(false);
        }
    }, [
        answers,
        attemptHandle,
        audioClient,
        antiCheatConfig,
        flushEvents,
        getIntegrityReport,
        isHomework,
        materialId,
        navigate,
        practiceContext,
        testData,
        thcsScope,
        trackAction,
        timeElapsed,
        timeRemaining,
        user,
    ]);

    // Keep ref in sync for timer auto-submit
    handleSubmitRef.current = (timerExpired) => {
        void handleSubmit('auto_submit', timerExpired);
    };

    // ── Warn on page leave ─────────────────────────────────────────────────────
    useEffect(() => {
        if (isSubmitted) return;
        const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', handler);
        return () => window.removeEventListener('beforeunload', handler);
    }, [isSubmitted]);

    // Anti-cheat hooks (useAntiCopyPaste, useFullscreenMode, warning effects) ─

    useAntiCopyPaste({
        enabled: useLegacyHomeworkIntegrity && (antiCheatConfig?.detectCopyPaste || false),
        containerRef: containerRef as React.RefObject<HTMLElement>,
        onEvent: addEvent,
        detectRightClick: antiCheatConfig?.detectRightClick || false,
        detectKeyboardShortcuts: antiCheatConfig?.detectKeyboardShortcuts || false,
    });

    // PRD-0036 ISSUE-4: Fullscreen mode enforcement for legacy THCS practice
    useFullscreenMode({
        enabled: useLegacyHomeworkIntegrity && (antiCheatConfig?.requireFullscreen || false),
        onFullscreenExit: addEvent,
    });

    // PRD-0036: Show toast warnings on escalation
    const prevWarningRef = useRef(warningLevel);
    useEffect(() => {
        if (warningLevel !== prevWarningRef.current) {
            prevWarningRef.current = warningLevel;
            if (warningLevel === 'toast' || warningLevel === 'escalated') {
                toast.warning(warningMessage);
            }
        }
    }, [warningLevel, warningMessage]);

    // PRD-0036: Auto-submit on violation threshold
    useEffect(() => {
        if (shouldAutoSubmit && !isSubmitted) {
            handleSubmitRef.current();
        }
    }, [shouldAutoSubmit, isSubmitted]);

    // ── Format Timer ───────────────────────────────────────────────────────────
    const formatTime = (seconds: number) => {
        const m = Math.floor(seconds / 60);
        const s = seconds % 60;
        return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    };

    const answeredCount = Object.keys(answers).length;
    const unansweredCount = totalQuestions - answeredCount;

    // ════════════════════════════════════════════════════════════════════════════
    // RENDER — 100% matching THCSTestLayout UI
    // ════════════════════════════════════════════════════════════════════════════

    return (
        <div ref={containerRef} style={{
            minHeight: '100vh',
            background: 'linear-gradient(135deg, #faf5ff 0%, #f0f9ff 50%, #f0fdfa 100%)',
            display: 'flex', flexDirection: 'column',
        }} className={antiCheatConfig?.detectCopyPaste ? 'anti-select' : ''}>
            {/* Header — 3-zone layout: [Title+meta] [Student name] [Timer+Submit] */}
            <div style={{
                background: 'rgba(255,255,255,0.95)',
                backdropFilter: 'blur(12px)',
                borderBottom: '1px solid rgba(139,92,246,0.1)',
                padding: isMobile ? '0.35rem 0.75rem' : '0.4rem 1rem',
                display: 'flex', alignItems: 'center',
                gap: '0.5rem',
                position: 'sticky', top: 0, zIndex: 11,
            }}>
                {/* Left zone — back + title + metadata */}
                <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', alignItems: 'center', gap: isMobile ? '0.4rem' : '0.75rem', flexWrap: 'wrap' }}>
                    {/* Back button */}
                    {!isSubmitted && (
                        <button
                            onClick={handleBack}
                            style={{
                                background: 'transparent',
                                border: 'none',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                padding: '0.3rem',
                                color: '#64748b',
                                borderRadius: '0.375rem',
                                transition: 'all 0.15s ease',
                                flexShrink: 0,
                            }}
                            onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(139,92,246,0.08)'; (e.currentTarget as HTMLButtonElement).style.color = '#6d28d9'; }}
                            onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; (e.currentTarget as HTMLButtonElement).style.color = '#64748b'; }}
                            title="Go back"
                        >
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="15 18 9 12 15 6"></polyline>
                            </svg>
                        </button>
                    )}
                    <p style={{ margin: 0, fontWeight: 700, fontSize: isMobile ? '0.875rem' : '1rem', lineHeight: isMobile ? 1.45 : 1.55, color: '#1e293b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {testData.metadata.title}
                    </p>
                    {isHomework && (
                        <span style={{
                            fontSize: '0.6rem', fontWeight: 700, padding: '0.1rem 0.4rem',
                            borderRadius: '0.25rem', background: 'rgba(37,99,235,0.1)', color: '#2563eb',
                        }}>
                            HOMEWORK
                        </span>
                    )}
                    <p style={{ margin: 0, fontSize: '0.75rem', lineHeight: 1.4, color: '#868e96', whiteSpace: 'nowrap', flexShrink: 0 }}>
                        {isMobile
                            ? `${answeredCount}/${totalQuestions}`
                            : `Grade ${testData.metadata.gradeLevel} | ${testData.questionCount} questions | ${answeredCount}/${totalQuestions} answered`
                        }
                    </p>
                </div>

                {/* Center zone — student name */}
                <div style={{
                    flex: '0 0 auto',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem',
                    padding: '0.2rem 0.75rem',
                    borderRadius: '1rem',
                    background: 'linear-gradient(135deg, rgba(139,92,246,0.08), rgba(99,102,241,0.08))',
                    border: '1px solid rgba(139,92,246,0.12)',
                    whiteSpace: 'nowrap',
                    maxWidth: isMobile ? '28vw' : '200px',
                    overflow: 'hidden',
                }}>
                    {(profile?.avatarUrl || user?.photoURL) ? (
                        <img src={profile?.avatarUrl || user?.photoURL} alt="" style={{ width: 18, height: 18, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
                    ) : (
                        <div style={{ width: 18, height: 18, borderRadius: '50%', background: 'linear-gradient(135deg, #8b5cf6, #6366f1)', color: '#fff', fontSize: '0.6rem', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            {(user?.displayName || 'S').charAt(0).toUpperCase()}
                        </div>
                    )}
                    <p style={{ margin: 0, fontSize: '0.75rem', lineHeight: 1.4, fontWeight: 600, color: '#6d28d9', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {user?.displayName || 'Student'}
                    </p>
                </div>

                {/* Right zone — timer + submit */}
                <div style={{ flex: '1 1 0', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: isMobile ? '0.4rem' : '0.75rem' }}>
                    {/* Timer */}
                    {!isSubmitted && (
                        <div style={{
                            padding: isMobile ? '0.15rem 0.4rem' : '0.25rem 0.75rem',
                            borderRadius: '2rem',
                            background: timeRemaining < 300 ? 'rgba(239,68,68,0.1)' : 'rgba(139,92,246,0.08)',
                            color: timeRemaining < 300 ? '#ef4444' : '#8b5cf6',
                            fontWeight: 700, fontSize: isMobile ? '0.8rem' : '1rem',
                            fontFamily: 'monospace',
                        }}>
                            ⏱ {formatTime(timeRemaining)}
                        </div>
                    )}

                    {/* Submit button */}
                    {!isSubmitted && (
                        <Button
                            variant="primary"
                            onClick={() => setShowSubmitConfirm(true)}
                            disabled={isSubmitting}
                            style={{ padding: isMobile ? '0.25rem 0.5rem' : '0.3rem 0.75rem', fontSize: isMobile ? '0.8rem' : '0.875rem' }}
                        >
                            {isSubmitting ? '⏳' : isMobile ? '📤' : '📤 Submit'}
                        </Button>
                    )}
                </div>
            </div>

            {/* Section tabs — centered, below header */}
            <THCSSectionNav
                sections={shuffledTestData.sections}
                currentSectionIndex={currentSectionIndex}
                answers={answers}
                flaggedQuestions={flaggedQuestions}
                isReviewMode={isSubmitted}
                questionResults={questionResults}
                onSectionChange={handleSectionChange}
                onQuestionClick={handleQuestionClick}
                position="top"
                mode="sections-only"
                sectionStatuses={sectionStatuses}
            />

            {/* Score display (after submission) */}
            {isSubmitted && scoreDisplay && (
                <div style={{
                    padding: '1.5rem', textAlign: 'center',
                    background: 'linear-gradient(135deg, rgba(139,92,246,0.08) 0%, rgba(99,102,241,0.08) 100%)',
                    borderBottom: '1px solid rgba(139,92,246,0.1)',
                }}>
                    <div style={{ fontSize: '3rem', fontWeight: 800, color: '#1e293b' }}>
                        {scoreDisplay.scaledScore.toFixed(1)}/10.0
                    </div>
                    <p style={{ margin: 0, fontSize: '0.875rem', lineHeight: 1.45, color: '#868e96' }}>
                        Raw: {scoreDisplay.rawScore}/{scoreDisplay.maxRaw} points | {scoreDisplay.percentage.toFixed(1)}%
                    </p>
                    {scoreDisplay.pendingWritingCount && scoreDisplay.pendingWritingCount > 0 && (
                        <p style={{ margin: '4px 0 0', fontSize: '0.75rem', lineHeight: 1.4, color: '#fd7e14', fontWeight: 600 }}>
                            ✍️ {scoreDisplay.pendingWritingCount} writing question{scoreDisplay.pendingWritingCount > 1 ? 's' : ''} pending review
                        </p>
                    )}
                    <p style={{ margin: '8px 0 0', fontSize: '0.75rem', lineHeight: 1.4, color: '#868e96' }}>
                        Redirecting in a few seconds...
                    </p>
                </div>
            )}

            {/* Main content */}
            <div style={{ flex: 1 }}>
                <div style={{ maxWidth: currentSection?.layout === 'two-column' ? '82.5rem' : '60rem', marginInline: 'auto', padding: '1rem' }}>
                    {currentSection && (
                        <>
                            {/* Section name + points */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                                <p style={{ margin: 0, fontWeight: 700, fontSize: '1rem', lineHeight: 1.55, color: '#1e293b' }}>
                                    {currentSection.name}
                                </p>
                                <span style={{
                                    fontSize: '0.65rem',
                                    fontWeight: 600,
                                    padding: '0.1rem 0.4rem',
                                    borderRadius: '0.25rem',
                                    background: 'rgba(139,92,246,0.1)',
                                    color: '#7c3aed',
                                }}>
                                    {currentSection.totalPoints} {currentSection.totalPoints === 1 ? 'pt' : 'pts'}
                                </span>
                            </div>

                            {/* Instruction — boxed */}
                            {currentSection.instructionText && (
                                <div style={{
                                    padding: '0.6rem 0.85rem',
                                    background: 'linear-gradient(135deg, rgba(139,92,246,0.04) 0%, rgba(99,102,241,0.06) 100%)',
                                    borderRadius: '0.5rem',
                                    border: '1px solid rgba(139,92,246,0.1)',
                                    borderLeft: '3px solid rgba(139,92,246,0.35)',
                                    marginBottom: '1rem',
                                }}>
                                    <p style={{ margin: 0, fontSize: '0.875rem', fontWeight: 500, lineHeight: 1.6, color: '#1e293b' }}>
                                        {currentSection.instructionText}
                                    </p>
                                </div>
                            )}

                            {audioAssetId && !isSubmitted && (audioScope && audioClient
                                ? <ThcsSectionAudio key={`${user?.uid}:${audioScope.versionId}:${audioScope.sectionId}`}
                                    client={audioClient} scope={audioScope} settings={currentSection.audioPlayback}
                                    sectionNumber={currentSectionIndex + 1} plays={sectionPlays[currentSection.id] ?? 0}
                                    position={sectionAudioPositions.current[currentSection.id] ?? 0}
                                    onPosition={(seconds) => { sectionAudioPositions.current[currentSection.id] = seconds; }}
                                    onComplete={() => setSectionPlays((previous) => ({
                                        ...previous, [currentSection.id]: (previous[currentSection.id] ?? 0) + 1,
                                    }))}
                                    track={trackAction} />
                                : <p role="status">Section audio is unavailable.</p>)}

                            {/* Two-column reading: dual independent scroll panels */}
                            {currentSection.layout === 'two-column' && currentSection.passage ? (
                                <div style={{
                                    display: isMobile ? 'flex' : 'grid',
                                    ...(isMobile
                                        ? { flexDirection: 'column' as const }
                                        : {
                                            gridTemplateColumns: isTablet ? '2fr 3fr' : '1fr 1fr',
                                            gap: '1rem',
                                        }
                                    ),
                                    ...(!isMobile ? { height: 'calc(100vh - 200px)' } : {}),
                                }}>
                                    {/* Left: Passage */}
                                    <div
                                        className="thcs-passage-scroll"
                                        style={{
                                            ...(isMobile
                                                ? { maxHeight: '50vh' }
                                                : { height: '100%' }
                                            ),
                                            overflowY: 'auto',
                                            scrollbarWidth: 'none',
                                            background: 'rgba(255,255,255,0.97)',
                                            borderRadius: '0.75rem',
                                            border: '1px solid rgba(139,92,246,0.12)',
                                            boxShadow: '0 2px 12px rgba(139,92,246,0.06)',
                                        }}
                                    >
                                        <div style={{
                                            padding: '1rem',
                                            fontSize: '0.9375rem',
                                            lineHeight: 1.8,
                                            whiteSpace: 'pre-wrap',
                                        }}>
                                            {currentSection.passage.imageUrl && (
                                                <img
                                                    src={currentSection.passage.imageUrl}
                                                    alt={currentSection.passage.title || 'Passage image'}
                                                    style={{ maxWidth: '100%', borderRadius: '0.5rem', marginBottom: '0.75rem' }}
                                                />
                                            )}
                                            {currentSection.passage.content}
                                        </div>
                                    </div>

                                    {/* Right: Questions */}
                                    <div style={{
                                        ...(isMobile
                                            ? {}
                                            : { height: '100%', overflowY: 'auto' }
                                        ),
                                        paddingRight: isMobile ? 0 : '0.25rem',
                                    }}>
                                        <div id="thcs-questions-start" />
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                            {currentSection.questions.map((q) => (
                                                <div key={q.id} id={`thcs-q-${q.id}`}>
                                                    <THCSQuestionRenderer
                                                        question={q}
                                                        selectedAnswer={answers[q.questionNumber.toString()] || null}
                                                        onAnswer={(answer) => handleAnswer(q.questionNumber, answer)}
                                                        isFlagged={flaggedQuestions.has(q.id)}
                                                        onToggleFlag={() => handleToggleFlag(q.id)}
                                                        isReviewMode={isSubmitted}
                                                        isCorrect={questionResults[q.questionNumber.toString()]}
                                                    />
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <>
                                    {/* Single-column: passage stacked above questions */}
                                    {currentSection.passage && (
                                        <THCSPassagePanel
                                            passage={currentSection.passage}
                                            layout={currentSection.layout}
                                            isVisible={currentSection.questions.some(q => READING_INTENTS.includes(q.intent || q.type))}
                                            sectionName={currentSection.name}
                                            onScrollToQuestions={() => {
                                                document.getElementById('thcs-questions-start')?.scrollIntoView({ behavior: 'smooth' });
                                            }}
                                        />
                                    )}

                                    {/* Questions */}
                                    <div id="thcs-questions-start" />
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                        {currentSection.questions.map((q) => (
                                            <div key={q.id} id={`thcs-q-${q.id}`}>
                                                <THCSQuestionRenderer
                                                    question={q}
                                                    selectedAnswer={answers[q.questionNumber.toString()] || null}
                                                    onAnswer={(answer) => handleAnswer(q.questionNumber, answer)}
                                                    isFlagged={flaggedQuestions.has(q.id)}
                                                    onToggleFlag={() => handleToggleFlag(q.id)}
                                                    isReviewMode={isSubmitted}
                                                    isCorrect={questionResults[q.questionNumber.toString()]}
                                                />
                                            </div>
                                        ))}
                                    </div>
                                </>
                            )}
                        </>
                    )}
                </div>
            </div>

            {/* Question pills — compact footer */}
            <THCSSectionNav
                sections={shuffledTestData.sections}
                currentSectionIndex={currentSectionIndex}
                answers={answers}
                flaggedQuestions={flaggedQuestions}
                isReviewMode={isSubmitted}
                questionResults={questionResults}
                onSectionChange={handleSectionChange}
                onQuestionClick={handleQuestionClick}
                position="bottom"
                mode="questions-only"
                isFirstQuestion={isFirstQuestionGlobally}
                isLastQuestion={isLastQuestionGlobally}
                onPrevQuestion={handlePrevQuestion}
                onNextQuestion={handleNextQuestion}
            />

            {/* Submit confirmation */}
            <THCSSubmitConfirmation
                opened={showSubmitConfirm}
                unansweredCount={unansweredCount}
                totalCount={totalQuestions}
                onConfirm={() => handleSubmit('manual_submit')}
                onCancel={() => setShowSubmitConfirm(false)}
            />
        </div>
    );
};

export default THCSPracticeView;
