/**
 * WritingPracticeView — PRD-0030 Phase 7 (Task 7.1)
 *
 * Solo practice writing view for students.
 * Mirrors WritingTestPage's 40/60 layout but uses localStorage auto-save
 * instead of RTDB. Supports teacher submission via SubmitToTeacherModal.
 *
 * Props:
 *   - materialId: test ID from RTDB
 *   - testData: IELTSWritingTest loaded by caller
 *
 * Key differences from live-session WritingTestPage:
 *   - No sessionCode — fully offline/local
 *   - localStorage auto-save (not RTDB)
 *   - SubmitToTeacherModal instead of WritingSubmitModal
 *   - context.type = 'solo-practice' in submission
 *   - Unlimited submissions (one stable ID per pending attempt)
 *   - Optional timer from soloConfig
 *   - SoloResumeModal for session recovery (native, NO Mantine)
 *
 * NO MANTINE.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { ref, push } from 'firebase/database';
// @ts-ignore — JS service file
import { database } from '../../services/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { getStudentClasses, getClass } from '../../services/classManager';
import { getHomeworkById } from '../../services/homeworkManager';
import { getUserById } from '../../services/userService';
import { createSubmission, materializeSubmissionResult, readCommittedWritingSubmission } from '../../services/writingSubmissionService';
import { getSubmissionById as getHomeworkSubmissionById, submitHomework } from '../../services/homeworkSubmissionService';
import { verifyHomeworkResultAuthority } from '../../services/homeworkResultAuthorityClient';
import {
    homeworkServerAuthorityEnabled,
    isV2AttemptId,
    submitHomeworkSkillAttempt,
} from '../../services/homeworkAttemptClient';
import { useIntegrityAttempt } from '../../features/integrity-v2';
import { toast } from '../modern/ToastNotification';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { notifyCommittedEvent } from '../../services/notificationProducerClient';
import { studentResumeService } from '../../services/studentResume.service';
import {
    readWritingProgress,
    readPendingWritingSubmission,
    writePendingWritingSubmission,
    removePendingWritingSubmission,
    removeWritingProgress,
    type SavedWritingPracticeState,
    writeWritingProgress,
} from '../../services/writingProgress.service';
import { useExternalPastePrevention } from '../../hooks/useExternalPastePrevention';
import { useActiveTimeTracking } from '../../hooks/useActiveTimeTracking';
import { useAppLifecycle } from '../../core/platform/hooks/useAppLifecycle';
import WritingExamShell, { type WritingPartTabSummary, type WritingPromptAnnotation } from '../writing-student/WritingExamShell';
import WritingPromptPanel from '../writing-student/WritingPromptPanel';
import WritingEditor from '../writing-student/WritingEditor';
import SubmitToTeacherModal from './SubmitToTeacherModal';
import type { IELTSWritingTest, WritingSubmission } from '../../types/ielts-writing.types';
import type { AntiCheatConfig } from '../../types/integrity.types';
import type { SoloProgressScopeContext } from '../../types/practice.types';
import { buildRoute } from '../../constants/routes';
import './WritingPracticeView.css';

// ── Types ──────────────────────────────────────────────────
export interface HomeworkWritingContext {
    homeworkId: string;
    submissionId: string;
    teacherId: string;
    dueDate?: number;              // epoch ms
    lateSubmissionAllowed?: boolean;
    timerMinutes?: number | null;
    maxAttempts?: number | null;
    startedAt?: number;
    previousEssay?: { 1: string; 2: string };  // re-attempt pre-load
}

interface WritingPracticeViewProps {
    materialId: string;
    testData: IELTSWritingTest;
    practiceContext?: SoloProgressScopeContext;
    homeworkContext?: HomeworkWritingContext;
    autoResume?: boolean;
}

interface TeacherInfo {
    id: string;
    name: string;
    classId?: string;
}

// ── localStorage helpers ───────────────────────────────────
function getTimerSecondsRemaining(timerMinutes: number | null, startedAt?: number | null): number | null {
    if (timerMinutes === null || timerMinutes <= 0) {
        return null;
    }

    const totalSeconds = timerMinutes * 60;
    if (!startedAt) {
        return totalSeconds;
    }

    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    return Math.max(0, totalSeconds - elapsedSeconds);
}

function resolveWritingScopeContext(
    practiceContext?: SoloProgressScopeContext,
    homeworkContext?: HomeworkWritingContext,
): SoloProgressScopeContext {
    if (practiceContext) {
        return practiceContext;
    }

    if (homeworkContext) {
        return {
            mode: 'homework',
            homeworkId: homeworkContext.homeworkId,
            submissionId: homeworkContext.submissionId,
        };
    }

    return { mode: 'self_study' };
}

// ── Component ──────────────────────────────────────────────
export default function WritingPracticeView({
    materialId,
    testData,
    practiceContext,
    homeworkContext,
    autoResume = false,
}: WritingPracticeViewProps) {
    const { user } = useAuth();
    const { trackAction } = useFeatureTracking(FEATURE_IDS.testTaking);
    const navigate = useNavigate();
    const studentId = user?.uid || '';
    const studentName = user?.displayName || user?.email || 'Anonymous';

    // Homework mode detection
    const isHomework = !!homeworkContext;
    const homeworkDueDate = homeworkContext?.dueDate ?? null;
    const homeworkLateAllowed = homeworkContext?.lateSubmissionAllowed ?? false;
    const timerMinutes = isHomework
        ? homeworkContext?.timerMinutes !== undefined
            ? homeworkContext.timerMinutes
            : testData.metadata.duration
        : testData.soloConfig?.defaults?.timerMinutes ?? null;
    const shouldForceResume = isHomework && homeworkContext?.maxAttempts === 1;

    // Task config (constant for test lifetime)
    const taskCount = testData.metadata.format === 'full-test' ? 2 : 1;
    const hasBothTasks = taskCount === 2;
    const showTask1 = testData.metadata.format !== 'task2-only';
    const showTask2 = testData.metadata.format !== 'task1-only';
    const defaultTask = (showTask1 ? 1 : 2) as 1 | 2;
    const clampTaskNumber = useCallback((candidate: number): 1 | 2 => {
        if (candidate === 1 && showTask1) return 1;
        if (candidate === 2 && showTask2) return 2;
        return defaultTask;
    }, [defaultTask, showTask1, showTask2]);

    // State
    const [activeTask, setActiveTask] = useState<1 | 2>(defaultTask);
    const [essays, setEssays] = useState<{ 1: string; 2: string }>(
        homeworkContext?.previousEssay || { 1: '', 2: '' }
    );
    const [promptAnnotations, setPromptAnnotations] = useState<WritingPromptAnnotation[]>([]);
    const [submitted, setSubmitted] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [showSubmitModal, setShowSubmitModal] = useState(false);
    const [showResumeModal, setShowResumeModal] = useState(false);
    const [antiCheatConfig, setAntiCheatConfig] = useState<AntiCheatConfig | null>(null);
    const [persistenceReady, setPersistenceReady] = useState(false);
    const [pendingSubmissionId, setPendingSubmissionId] = useState<string | null>(null);
    const [recoveryBlocked, setRecoveryBlocked] = useState(false);
    const pendingSubmissionRef = useRef<WritingSubmission | null>(null);
    const submissionInFlightRef = useRef(false);
    const submittedRef = useRef(false);
    submittedRef.current = submitted;
    const persistenceReadyRef = useRef(false);
    persistenceReadyRef.current = persistenceReady;
    const essaysRef = useRef<{ 1: string; 2: string }>(homeworkContext?.previousEssay || { 1: '', 2: '' });
    const activeTaskRef = useRef<1 | 2>(defaultTask);
    const pasteAttemptCountRef = useRef(0);
    const activeTimeSeededRef = useRef(false);
    const hasPendingSaveRef = useRef(false);
    const resumeDialogRef = useRef<HTMLDialogElement>(null);

    // Teacher list for SubmitToTeacherModal
    const [teachers, setTeachers] = useState<TeacherInfo[]>([]);
    const [teachersLoaded, setTeachersLoaded] = useState(false);

    // Auto-save indicator
    const [autoSaveStatus, setAutoSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved');
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const startedAtRef = useRef<number>(homeworkContext?.startedAt ?? Date.now());
    const timerExpiredRef = useRef(false);
    const timeRemainingRef = useRef<number | null>(null);
    const [autoSubmitOnTimeout, setAutoSubmitOnTimeout] = useState(false);
    const [timeRemaining, setTimeRemaining] = useState<number | null>(
        getTimerSecondsRemaining(timerMinutes, homeworkContext?.startedAt ?? null)
    );
    timeRemainingRef.current = timeRemaining;

    // Hooks
    const integrityV2 = useIntegrityAttempt();
    const activeTime = useActiveTimeTracking(taskCount as 1 | 2);
    const pastePrevention = useExternalPastePrevention({
        enabled: isHomework && integrityV2.mode === null ? Boolean(antiCheatConfig?.detectCopyPaste) : false,
        initialPasteAttemptCount: 0,
    });
    const { pasteAttemptCount, setPasteAttemptCount, attachToTextarea } = pastePrevention;
    pasteAttemptCountRef.current = pasteAttemptCount;

    const writingScopeContext = useMemo(
        () => resolveWritingScopeContext(practiceContext, homeworkContext),
        [
            homeworkContext?.homeworkId,
            homeworkContext?.submissionId,
            practiceContext?.courseId,
            practiceContext?.homeworkId,
            practiceContext?.mode,
            practiceContext?.moduleId,
            practiceContext?.submissionId,
        ],
    );

    const buildProgressPayload = useCallback((
        overrideEssays?: { 1: string; 2: string },
        overrideTask?: 1 | 2,
    ): SavedWritingPracticeState => ({
        essays: overrideEssays ?? essaysRef.current,
        activeTask: overrideTask ?? activeTaskRef.current,
        startedAt: startedAtRef.current,
        pasteAttemptCount: isHomework ? pasteAttemptCountRef.current : undefined,
        activeTimeSeconds: {
            1: activeTime.getActiveTime?.(1) ?? 0,
            2: activeTime.getActiveTime?.(2) ?? 0,
        },
    }), [activeTime, isHomework]);

    const flushLocalProgressNow = useCallback(() => {
        clearTimeout(saveTimerRef.current);
        if (
            !hasPendingSaveRef.current
            || !studentId
            || !persistenceReadyRef.current
            || submittedRef.current
            || pendingSubmissionRef.current
        ) {
            return;
        }
        hasPendingSaveRef.current = false;
        void writeWritingProgress({
            materialId,
            studentId,
            scopeContext: writingScopeContext,
        }, buildProgressPayload()).then(() => {
            setAutoSaveStatus('saved');
        }).catch(() => {
            setAutoSaveStatus('error');
            console.warn('[WritingPracticeView] storage save failed');
        });
    }, [buildProgressPayload, materialId, studentId, writingScopeContext]);

    const handleBack = useCallback(() => {
        activeTime.pause?.();
        flushLocalProgressNow();
        void studentResumeService.clearResume();
        if (isHomework) {
            navigate(buildRoute('STUDENT_HOMEWORK'));
            return;
        }

        navigate(-1);
    }, [activeTime, flushLocalProgressNow, isHomework, navigate]);

    const hasValidHomeworkIdentity = !isHomework
        || Boolean(homeworkContext?.homeworkId && homeworkContext?.submissionId);

    const applySavedProgress = useCallback((saved: SavedWritingPracticeState) => {
        essaysRef.current = saved.essays;
        const clampedTask = clampTaskNumber(saved.activeTask);
        activeTaskRef.current = clampedTask;
        setEssays(saved.essays);
        setActiveTask(clampedTask);

        if (isHomework) {
            setPasteAttemptCount(saved.pasteAttemptCount ?? 0);
        }

        if (!activeTimeSeededRef.current && saved.activeTimeSeconds) {
            activeTimeSeededRef.current = true;
            activeTime.seedActiveTimes?.(saved.activeTimeSeconds);
        }

        const resolvedStartedAt = isHomework
            ? homeworkContext?.startedAt ?? saved.startedAt
            : saved.startedAt;

        startedAtRef.current = resolvedStartedAt;
        setTimeRemaining(getTimerSecondsRemaining(timerMinutes, resolvedStartedAt));
    }, [activeTime, clampTaskNumber, homeworkContext?.startedAt, isHomework, setPasteAttemptCount, timerMinutes]);

    const resetPracticeSession = useCallback(() => {
        if (pendingSubmissionRef.current) return;
        void removeWritingProgress({
            materialId,
            studentId,
            scopeContext: writingScopeContext,
        });
        setEssays({ 1: '', 2: '' });
        setActiveTask(defaultTask);
        setPasteAttemptCount(0);

        const nextStartedAt = isHomework
            ? homeworkContext?.startedAt ?? Date.now()
            : Date.now();

        startedAtRef.current = nextStartedAt;
        timerExpiredRef.current = false;
        setTimeRemaining(getTimerSecondsRemaining(timerMinutes, isHomework ? nextStartedAt : null));
        setShowResumeModal(false);
    }, [
        defaultTask,
        homeworkContext?.startedAt,
        isHomework,
        materialId,
        setPasteAttemptCount,
        studentId,
        timerMinutes,
        writingScopeContext,
    ]);

    useEffect(() => {
        if (!isHomework || !homeworkContext?.homeworkId) {
            setAntiCheatConfig(null);
            return;
        }

        let cancelled = false;

        getHomeworkById(homeworkContext.homeworkId)
            .then((homework) => {
                if (!cancelled) {
                    setAntiCheatConfig((homework?.antiCheatConfig as AntiCheatConfig) || null);
                }
            })
            .catch((error) => {
                console.warn('[WritingPracticeView] Failed to load anti-cheat config:', error);
            });

        return () => {
            cancelled = true;
        };
    }, [homeworkContext?.homeworkId, isHomework]);

    // ── Load saved state on mount ──────────────────────────
    useEffect(() => {
        if (!studentId) return;

        let cancelled = false;

        void (async () => {
            const pending = await readPendingWritingSubmission({ materialId, studentId, scopeContext: writingScopeContext });
            if (cancelled) return;
            if (pending) {
                if (pending.testMeta.testId !== testData.id
                    || pending.context.type !== (isHomework ? 'homework' : 'solo-practice')
                    || (isHomework && (pending.context.homeworkId !== homeworkContext?.homeworkId
                        || pending.context.homeworkSubmissionId !== homeworkContext?.submissionId))) {
                    throw new Error('Saved Writing recovery does not match this page');
                }
                pendingSubmissionRef.current = pending;
                setPendingSubmissionId(pending.id);
                setEssays({ 1: pending.tasks.find(task => task.taskNumber === 1)?.essayText ?? '',
                    2: pending.tasks.find(task => task.taskNumber === 2)?.essayText ?? '' });
                setPersistenceReady(true);
                return;
            }
            const { progress } = await readWritingProgress({
                materialId,
                studentId,
                scopeContext: writingScopeContext,
            });

            if (cancelled) {
                return;
            }

            if (progress) {
                if (shouldForceResume || autoResume) {
                    applySavedProgress(progress);
                    setPersistenceReady(true);
                } else {
                    setShowResumeModal(true);
                }
                return;
            }

            startedAtRef.current = homeworkContext?.startedAt ?? Date.now();
            setPersistenceReady(true);
        })().catch((error) => {
            console.warn('[WritingPracticeView] Failed to load saved progress:', error);
            if (!cancelled) {
                setRecoveryBlocked(true);
                toast.error('Could not load Writing recovery. Reopen this attempt before submitting.');
                setPersistenceReady(true);
            }
        });

        return () => {
            cancelled = true;
        };
    }, [
        applySavedProgress,
        autoResume,
        homeworkContext?.startedAt,
        homeworkContext?.homeworkId,
        homeworkContext?.submissionId,
        isHomework,
        materialId,
        shouldForceResume,
        studentId,
        testData.id,
        writingScopeContext,
    ]);

    useEffect(() => {
        essaysRef.current = essays;
        activeTaskRef.current = activeTask;
    }, [activeTask, essays]);

    // ── Load teachers from enrolled classes ─────────────────
    useEffect(() => {
        if (!studentId || teachersLoaded) return;

        const loadTeachers = async () => {
            try {
                if (isHomework) {
                    if (!homeworkContext?.teacherId) {
                        setTeachers([]);
                        return;
                    }

                    const profile = await getUserById(homeworkContext.teacherId);
                    setTeachers([
                        {
                            id: homeworkContext.teacherId,
                            name: profile?.displayName || profile?.email || 'Assigned teacher',
                        },
                    ]);
                    return;
                }

                const classes = await getStudentClasses(studentId);
                const teacherClassIds = new Map<string, string>();

                // Collect unique teacher IDs from enrolled classes
                for (const cls of classes) {
                    const fullClass = await getClass(cls.id);
                    if (fullClass?.status === 'active' && fullClass.students?.[studentId]?.status === 'active'
                        && fullClass.createdBy && !teacherClassIds.has(fullClass.createdBy)) {
                        teacherClassIds.set(fullClass.createdBy, cls.id);
                    }
                }

                // Fetch actual teacher profiles for displayName
                const teacherList: TeacherInfo[] = [];
                for (const [teacherId, classId] of teacherClassIds) {
                    const profile = await getUserById(teacherId);
                    teacherList.push({
                        id: teacherId,
                        name: profile?.displayName || profile?.email || 'Teacher',
                        classId,
                    });
                }

                setTeachers(teacherList);
            } catch (err) {
                console.warn('[WritingPracticeView] Failed to load teachers:', err);
            } finally {
                setTeachersLoaded(true);
            }
        };

        loadTeachers();
    }, [studentId, teachersLoaded, isHomework, homeworkContext?.teacherId]);

    // ── Timer (optional — wall-clock synchronized so background tabs cannot drift) ──
    useEffect(() => {
        if (!persistenceReady || pendingSubmissionId || recoveryBlocked || timerMinutes === null || timerMinutes <= 0 || submitted || showResumeModal) return;

        const checkRemaining = () => {
            const remaining = getTimerSecondsRemaining(timerMinutes, startedAtRef.current);
            if (remaining === null) return false;
            setTimeRemaining(remaining);

            if (remaining <= 0) {
                if (!timerExpiredRef.current) {
                    timerExpiredRef.current = true;
                    if (isHomework) {
                        setAutoSubmitOnTimeout(true);
                    } else {
                        setShowSubmitModal(true);
                    }
                }
                return true;
            }
            return false;
        };

        if (checkRemaining()) {
            return;
        }

        const interval = setInterval(() => {
            if (checkRemaining()) {
                clearInterval(interval);
            }
        }, 1000);
        return () => clearInterval(interval);
    }, [isHomework, pendingSubmissionId, persistenceReady, recoveryBlocked, showResumeModal, submitted, timerMinutes]);

    // ── Flush unsaved local draft via shared platform lifecycle + unmount ──
    const handleLifecycleBackground = useCallback(() => {
        activeTime.pause?.();
        flushLocalProgressNow();
    }, [activeTime, flushLocalProgressNow]);

    useAppLifecycle({
        onBackground: handleLifecycleBackground,
        onPageHide: handleLifecycleBackground,
        onBeforeUnload: () => {
            if (!submittedRef.current && (essaysRef.current[1] || essaysRef.current[2])) {
                return 'You have unsaved writing progress.';
            }
            return undefined;
        },
    });

    useEffect(() => {
        return () => {
            flushLocalProgressNow();
        };
    }, [flushLocalProgressNow]);

    // ── Native modal sync for Resume dialog ─────────────────
    useEffect(() => {
        const dialog = resumeDialogRef.current;
        if (!dialog) return;

        if (showResumeModal && !dialog.open) {
            if (typeof dialog.showModal === 'function') {
                dialog.showModal();
            } else {
                dialog.setAttribute('open', '');
            }
        } else if (!showResumeModal && dialog.open) {
            if (typeof dialog.close === 'function') {
                dialog.close();
            } else {
                dialog.removeAttribute('open');
            }
        }
    }, [showResumeModal]);

    // ── Auto-save to localStorage (debounced 2s) ────────────
    const triggerAutoSave = useCallback((updatedEssays: { 1: string; 2: string }, task: 1 | 2) => {
        hasPendingSaveRef.current = true;
        setAutoSaveStatus('saving');
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
            hasPendingSaveRef.current = false;
            void writeWritingProgress({
                materialId,
                studentId,
                scopeContext: writingScopeContext,
            }, buildProgressPayload(updatedEssays, task)).then(() => {
                setAutoSaveStatus('saved');
            }).catch(() => {
                setAutoSaveStatus('error');
                console.warn('[WritingPracticeView] storage save failed');
            });
        }, 2000);
    }, [buildProgressPayload, materialId, studentId, writingScopeContext]);

    useEffect(() => {
        if (!isHomework || !persistenceReady || !studentId) {
            return;
        }

        void writeWritingProgress({
            materialId,
            studentId,
            scopeContext: writingScopeContext,
        }, {
            ...buildProgressPayload(),
            pasteAttemptCount,
        });
    }, [buildProgressPayload, isHomework, materialId, pasteAttemptCount, persistenceReady, studentId, writingScopeContext]);

    // ── Essay change handler ────────────────────────────────
    const handleEssayChange = useCallback((text: string) => {
        const currentTask = activeTaskRef.current;
        const updated = { ...essaysRef.current, [currentTask]: text } as { 1: string; 2: string };
        essaysRef.current = updated;
        setEssays(updated);
        activeTime.onKeystroke(currentTask);
        const totalWords =
            (updated[1]?.trim() ? updated[1].trim().split(/\s+/u).length : 0)
            + (updated[2]?.trim() ? updated[2].trim().split(/\s+/u).length : 0);
        integrityV2.recordWritingActivity(totalWords, true);
        triggerAutoSave(updated, currentTask);
    }, [activeTime, integrityV2, triggerAutoSave]);

    // ── Tab switch ──────────────────────────────────────────
    const handleTabSwitch = useCallback((taskNum: 1 | 2) => {
        // Flush pending saves
        clearTimeout(saveTimerRef.current);
        hasPendingSaveRef.current = false;
        activeTime.switchTask(taskNum);
        activeTaskRef.current = taskNum;
        void writeWritingProgress({
            materialId,
            studentId,
            scopeContext: writingScopeContext,
        }, buildProgressPayload(essaysRef.current, taskNum)).then(() => {
            setAutoSaveStatus('saved');
        }).catch(() => {
            setAutoSaveStatus('error');
            console.warn('[WritingPracticeView] storage save failed');
        });
        setActiveTask(taskNum);
    }, [activeTime, buildProgressPayload, materialId, studentId, writingScopeContext]);

    // ── Word count helper ───────────────────────────────────
    const getWordCount = (text: string) =>
        text.trim() ? text.trim().split(/\s+/).filter(w => w.length > 0).length : 0;

    // ── Resume handlers ─────────────────────────────────────
    const handleResume = () => {
        void readWritingProgress({
            materialId,
            studentId,
            scopeContext: writingScopeContext,
        }).then(({ progress }) => {
            if (progress) {
                applySavedProgress(progress);
            }
            setPersistenceReady(true);
            setShowResumeModal(false);
        });
    };

    const handleStartNew = () => {
        trackAction('startNewWritingPractice');
        resetPracticeSession();
        setPersistenceReady(true);
    };

    // ── Submit flow ─────────────────────────────────────────
    const handleSubmit = useCallback(async (data: { teacherId: string | null; note: string }) => {
        if (!persistenceReady || recoveryBlocked || submissionInFlightRef.current) return;
        submissionInFlightRef.current = true;
        trackAction(pendingSubmissionRef.current ? 'retryWritingSubmission' : 'submitWritingPractice');
        setSubmitting(true);
        setShowSubmitModal(false);
        let accepted = false;
        let sharingHeld = false;

        try {
            const pending = pendingSubmissionRef.current;
            const committed = pending ? await readCommittedWritingSubmission(pending) : null;
            accepted = Boolean(committed);
            const assignedTeacherId = pending
                ? pending.context.assigningTeacherId ?? pending.context.selectedTeacherId ?? null
                : isHomework
                ? homeworkContext?.teacherId || null
                : data.teacherId;
            const homeworkSubmissionId = isHomework
                ? homeworkContext?.submissionId || null
                : null;

            if (isHomework && (!assignedTeacherId || !homeworkSubmissionId)) {
                throw new Error('Homework submission context is incomplete. Please reopen this assignment from the homework page.');
            }

            let flushMeta: Record<string, unknown> | undefined;
            if (isHomework) {
                // Guaranteed pre-submit telemetry flush before server sealing.
                const flushed = await integrityV2.flushNow();
                if (flushed) flushMeta = { ...flushed };
            }

            if (isHomework && homeworkSubmissionId && homeworkServerAuthorityEnabled() && isV2AttemptId(homeworkSubmissionId)) {
                const latestEssaysForServer = essaysRef.current;
                activeTime.pause?.();
                const workerTasks = testData.tasks
                    .filter(t => {
                        if (testData.metadata.format === 'task1-only') return t.taskNumber === 1;
                        if (testData.metadata.format === 'task2-only') return t.taskNumber === 2;
                        return true;
                    })
                    .map(t => {
                        const sec = activeTime.getActiveTime(t.taskNumber);
                        return {
                            taskNumber: t.taskNumber,
                            essayText: latestEssaysForServer[t.taskNumber as 1 | 2] || '',
                            activeTimeSeconds: sec,
                            timeSpentSeconds: sec,
                        };
                    });
                const serverSubmit = await submitHomeworkSkillAttempt({
                    skill: 'writing',
                    attemptId: homeworkSubmissionId,
                    homeworkId: homeworkContext!.homeworkId,
                    testId: testData.id,
                    payload: {
                        tasks: workerTasks,
                        totalElapsedTimeSeconds: Math.round((Date.now() - startedAtRef.current) / 1000),
                        ...(data.note ? { studentNote: data.note } : {}),
                        ...(flushMeta ? { inlineBatch: flushMeta } : {}),
                    },
                });
                accepted = true;
                const authority = await verifyHomeworkResultAuthority(serverSubmit.resultId);
                sharingHeld = authority.status !== 'created' && authority.status !== 'replayed';
                void notifyCommittedEvent({ eventKind: 'homework-submitted', submissionId: homeworkSubmissionId })
                    .catch(error => console.warn('[WritingPracticeView] Homework notification failed:', error));
                void notifyCommittedEvent({ eventKind: 'result-completed', resultId: serverSubmit.resultId })
                    .catch(error => console.warn('[WritingPracticeView] Notification failed:', error));
                void removeWritingProgress({
                    materialId,
                    studentId,
                    scopeContext: writingScopeContext,
                });
                void studentResumeService.clearResume();
                await removePendingWritingSubmission({ materialId, studentId, scopeContext: writingScopeContext });
                pendingSubmissionRef.current = null;
                setPendingSubmissionId(null);
                setSubmitted(true);
                if (sharingHeld) toast.warning('Essay saved. Teacher sharing could not be verified.');
                else toast.success('Essay submitted for review!');
                navigate(buildRoute('STUDENT_HOMEWORK'), { replace: true });
                return;
            }

            // Generate resultId
            const resultId = pending?.id ?? push(ref(database)).key;
            if (!resultId) throw new Error('Failed to generate resultId');

            // Build submission tasks from latest ref so timeout auto-submits never drop keystrokes
            const latestEssays = essaysRef.current;
            activeTime.pause?.();
            const submissionTasks = testData.tasks
                .filter(t => {
                    if (testData.metadata.format === 'task1-only') return t.taskNumber === 1;
                    if (testData.metadata.format === 'task2-only') return t.taskNumber === 2;
                    return true;
                })
                .map(t => ({
                    taskNumber: t.taskNumber,
                    taskType: t.taskType,
                    promptText: t.promptText,
                    promptImageUrl: t.promptImageUrl,
                    ...(t.promptImageCaption ? { promptImageCaption: t.promptImageCaption } : {}),
                    wordMinimum: t.wordMinimum,
                    essayText: latestEssays[t.taskNumber as 1 | 2] || '',
                    wordCount: getWordCount(latestEssays[t.taskNumber as 1 | 2] || ''),
                    activeTimeSeconds: activeTime.getActiveTime(t.taskNumber),
                    ...(t.modelAnswer ? { modelAnswer: t.modelAnswer } : {}),
                    ...(typeof t.showModelAnswerToStudent === 'boolean'
                        ? { showModelAnswerToStudent: t.showModelAnswerToStudent }
                        : {}),
                    ...(t.rubricNotes ? { rubricNotes: t.rubricNotes } : {}),
                }));

            // Submission context
            const contextType = isHomework ? 'homework' : 'solo-practice';

            // Late check for homework
            let isLate = false;
            if (!committed && isHomework && homeworkDueDate) {
                if (Date.now() > homeworkDueDate) {
                    if (!homeworkLateAllowed) {
                        toast.warning('The deadline has passed. Submissions are no longer accepted.');
                        setSubmitting(false);
                        return;
                    }
                    isLate = true;
                }
            }

            // Create Firestore submission
            const submission: WritingSubmission = committed ?? pending ?? {
                id: resultId,
                studentId,
                studentName,
                context: {
                    type: contextType as 'homework' | 'solo-practice',
                    studentNote: data.note || undefined,
                    ...(isHomework
                        ? {
                            homeworkId: homeworkContext!.homeworkId,
                            homeworkSubmissionId: homeworkSubmissionId || undefined,
                            assigningTeacherId: assignedTeacherId || undefined,
                            isLate,
                        }
                        : {
                            selectedTeacherId: assignedTeacherId || undefined,
                            classId: teachers.find(teacher => teacher.id === assignedTeacherId)?.classId,
                        }),
                },
                testMeta: {
                    testId: testData.id,
                    testTitle: testData.metadata.title,
                    format: testData.metadata.format,
                    duration: testData.metadata.duration,
                },
                tasks: submissionTasks,
                submittedAt: Date.now(),
                totalElapsedTimeSeconds: Math.round((Date.now() - startedAtRef.current) / 1000),
                pasteAttemptCount,
                markingStatus: 'pending-review',
                annotations: [],
                auditTrail: [],
            };

            if (!pending) {
                await writePendingWritingSubmission({ materialId, studentId, scopeContext: writingScopeContext }, submission);
                pendingSubmissionRef.current = submission;
                setPendingSubmissionId(submission.id);
            }
            if (!committed) {
                const saved = await createSubmission(submission);
                if (!saved.success) throw new Error(saved.error || 'Writing save is unconfirmed. Retry the same attempt.');
            }
            const verified = committed ?? await readCommittedWritingSubmission(submission);
            if (!verified) throw new Error('Writing save is unconfirmed. Retry the same attempt.');
            accepted = true;
            const result = await materializeSubmissionResult(verified);
            if (!result.success) throw new Error(result.error || 'Failed to save writing result');

            if (isHomework && homeworkSubmissionId) {
                const readAttempt = async () => {
                    const attempt = await getHomeworkSubmissionById(homeworkSubmissionId);
                    if (!attempt || attempt.id !== homeworkSubmissionId || attempt.homeworkId !== homeworkContext!.homeworkId
                        || attempt.studentId !== studentId) throw new Error('Homework attempt does not match this submission.');
                    if ((attempt.status === 'submitted' || attempt.status === 'graded') && attempt.resultId !== resultId) {
                        throw new Error('Homework was submitted with a different result.');
                    }
                    return attempt;
                };
                const attempt = await readAttempt();
                if (attempt.status !== 'submitted' && attempt.status !== 'graded') {
                    try {
                        await submitHomework(homeworkSubmissionId, resultId, undefined, undefined, undefined, undefined,
                            verified.totalElapsedTimeSeconds);
                    } catch (error) {
                        const savedAttempt = await readAttempt();
                        if (savedAttempt.status !== 'submitted' && savedAttempt.status !== 'graded') throw error;
                    }
                }
                const authority = await verifyHomeworkResultAuthority(resultId);
                sharingHeld = authority.status !== 'created' && authority.status !== 'replayed';
                void notifyCommittedEvent({ eventKind: 'homework-submitted', submissionId: homeworkSubmissionId })
                    .catch(error => console.warn('[WritingPracticeView] Homework notification failed:', error));
            } else {
                void notifyCommittedEvent({ eventKind: 'writing-submitted', submissionId: resultId,
                    occurredAt: verified.submittedAt, audience: 'student' }).catch(error => console.warn('[WritingPracticeView] Notification failed:', error));
                sharingHeld = result.sharingStatus === 'held';
                if (verified.context.selectedTeacherId && result.sharingStatus === 'shared') void notifyCommittedEvent({ eventKind: 'writing-submitted', submissionId: resultId,
                    occurredAt: verified.submittedAt, audience: 'teacher' }).catch(error => console.warn('[WritingPracticeView] Teacher notification failed:', error));
            }

            if (isHomework) {
                void notifyCommittedEvent({ eventKind: 'result-completed', resultId })
                    .catch(error => console.warn('[WritingPracticeView] Notification failed:', error));
            }

            void removeWritingProgress({
                materialId,
                studentId,
                scopeContext: writingScopeContext,
            });
            void studentResumeService.clearResume();
            await removePendingWritingSubmission({ materialId, studentId, scopeContext: writingScopeContext });
            pendingSubmissionRef.current = null;
            setPendingSubmissionId(null);
            setSubmitted(true);

            // Show brief confirmation, then navigate
            const teacherName = assignedTeacherId
                ? teachers.find(t => t.id === assignedTeacherId)?.name || 'your teacher'
                : null;

            const confirmMsg = teacherName
                ? `✅ Essay submitted to ${teacherName} for review!`
                : '✅ Essay saved for self-review!';

            // Use a brief visible confirmation before navigating
            if (sharingHeld) toast.warning('Essay saved. Teacher sharing could not be verified.');
            else toast.success(confirmMsg.replace('✅ ', ''));

            if (isHomework) {
                console.log('✅ [WritingPracticeView] Homework submitted — redirecting to homework page');
                navigate(buildRoute('STUDENT_HOMEWORK'), { replace: true });
            } else {
                console.log('✅ [WritingPracticeView] Solo essay submitted — redirecting to dashboard');
                navigate(buildRoute('STUDENT_DASHBOARD'), { replace: true });
            }
        } catch (err) {
            console.error('[WritingPracticeView] Submit failed:', err);
            if (accepted) toast.warning('Essay saved. Result recovery is incomplete. Retry this attempt.');
            else toast.error(err instanceof Error ? err.message : 'Save unconfirmed. Retry this attempt.');
        } finally {
            submissionInFlightRef.current = false;
            setSubmitting(false);
        }
    }, [
        activeTime,
        essays,
        homeworkContext,
        homeworkDueDate,
        homeworkLateAllowed,
        isHomework,
        materialId,
        navigate,
        pasteAttemptCount,
        persistenceReady,
        recoveryBlocked,
        studentId,
        studentName,
        teachers,
        testData,
        trackAction,
        writingScopeContext,
    ]);

    useEffect(() => {
        if (!persistenceReady || pendingSubmissionId || !autoSubmitOnTimeout || !isHomework || submitted || submitting) {
            return;
        }

        setAutoSubmitOnTimeout(false);
        void handleSubmit({ teacherId: homeworkContext?.teacherId || null, note: '' });
    }, [autoSubmitOnTimeout, handleSubmit, homeworkContext?.teacherId, isHomework, pendingSubmissionId, persistenceReady, submitted, submitting]);

    // ── Current task data ───────────────────────────────────
    const currentTestTask = (testData.tasks.find(t => t.taskNumber === activeTask) || testData.tasks[0])!;
    const recommendedMinutes = currentTestTask?.recommendedTimeMinutes || (activeTask === 2 ? 40 : 20);
    const wordMinimum = currentTestTask?.wordMinimum || (activeTask === 2 ? 250 : 150);

    // ── Build word count summary for submit modal ───────────
    const submitTasks = testData.tasks
        .filter(t => {
            if (testData.metadata.format === 'task1-only') return t.taskNumber === 1;
            if (testData.metadata.format === 'task2-only') return t.taskNumber === 2;
            return true;
        })
        .map(t => ({
            taskNumber: t.taskNumber,
            wordCount: getWordCount(essays[t.taskNumber as 1 | 2] || ''),
            wordMinimum: t.wordMinimum,
        }));

    const parts: WritingPartTabSummary[] = hasBothTasks
        ? [
            ...(showTask1 ? [{ taskNumber: 1 as const, wordCount: getWordCount(essays[1]) }] : []),
            ...(showTask2 ? [{ taskNumber: 2 as const, wordCount: getWordCount(essays[2]) }] : []),
        ]
        : [{ taskNumber: activeTask, wordCount: getWordCount(essays[activeTask]) }];

    const handleUpdateNote = useCallback((id: string, note: string) => {
        setPromptAnnotations((prev) => prev.map((item) => (
            item.id === id ? { ...item, note } : item
        )));
    }, []);

    const handleDeleteNote = useCallback((id: string) => {
        setPromptAnnotations((prev) => prev.filter((item) => item.id !== id));
    }, []);

    // NOTE: No submitted overlay — after submit, we navigate immediately
    // (see handleSubmit above). The submitted state is only used to disable inputs.

    // ── Homework: deadline check (hard block) ────────────────
    if (!hasValidHomeworkIdentity) {
        return (
            <div className="wpv-submitted-overlay">
                <div className="wpv-overlay-badge" aria-hidden="true">!</div>
                <h1>Homework Unavailable</h1>
                <p>This homework launch is missing attempt details. Please reopen it from the homework page.</p>
                <button type="button" className="wpv-done-btn" onClick={handleBack}>
                    Back to Homework
                </button>
            </div>
        );
    }

    if (persistenceReady && !pendingSubmissionId && isHomework && homeworkDueDate && !homeworkLateAllowed && Date.now() > homeworkDueDate) {
        return (
            <div className="wpv-submitted-overlay">
                <div className="wpv-overlay-badge" aria-hidden="true">⏰</div>
                <h1>Deadline Passed</h1>
                <p>The deadline for this homework has passed. Submissions are no longer accepted.</p>
                <button type="button" className="wpv-done-btn" onClick={handleBack}>
                    Back to Homework
                </button>
            </div>
        );
    }

    const isHomeworkOverdue = Boolean(isHomework && homeworkDueDate && Date.now() > homeworkDueDate);
    const dueSubtitle = isHomework && homeworkDueDate
        ? `Due: ${new Date(homeworkDueDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}${isHomeworkOverdue && homeworkLateAllowed ? ' (Late)' : ''}`
        : testData.metadata.format === 'full-test'
            ? 'Part 1 + Part 2'
            : testData.metadata.format === 'task1-only'
                ? 'Part 1 Only'
                : 'Part 2 Only';

    const bannerLabel = isHomework && homeworkDueDate
        ? dueSubtitle
        : isHomework
            ? 'Homework'
            : 'Solo Practice';

    const bannerTone: 'default' | 'important' | 'overdue' = isHomeworkOverdue
        ? 'overdue'
        : isHomework && homeworkDueDate
            ? 'important'
            : 'default';

    const autoSaveLabel = autoSaveStatus === 'saving'
        ? 'Saving...'
        : autoSaveStatus === 'error'
            ? 'Save failed'
            : 'Saved';

    return (
        <WritingExamShell
            title={testData.metadata.title}
            subtitle={dueSubtitle}
            modeLabel={bannerLabel}
            bannerMetaTone={bannerTone}
            showBackButton={true}
            onBack={handleBack}
            timeRemaining={timeRemaining}
            sessionStatus="in-progress"
            autoSaveLabel={autoSaveLabel}
            autoSaveState={autoSaveStatus}
            activeTask={activeTask}
            recommendedMinutes={recommendedMinutes}
            wordMinimum={wordMinimum}
            parts={parts}
            onSelectPart={handleTabSwitch}
            submitLabel={submitting ? 'Submitting...' : pendingSubmissionId ? 'Retry submission' : 'Submit'}
            submitDisabled={submitting || !persistenceReady || recoveryBlocked}
            onSubmitClick={() => (
                pendingSubmissionId
                    ? void handleSubmit({ teacherId: null, note: '' })
                    : setShowSubmitModal(true)
            )}
            notes={promptAnnotations}
            onUpdateNote={handleUpdateNote}
            onDeleteNote={handleDeleteNote}
            promptPane={(
                <WritingPromptPanel
                    task={currentTestTask}
                    taskNumber={activeTask}
                    showInlineTaskHeader={false}
                    annotations={promptAnnotations}
                    onAnnotationsChange={setPromptAnnotations}
                />
            )}
            editorPane={(
                <WritingEditor
                    value={essays[activeTask]}
                    onChange={handleEssayChange}
                    disabled={submitting || Boolean(pendingSubmissionId) || recoveryBlocked}
                    attachToTextarea={attachToTextarea}
                    taskNumber={activeTask}
                />
            )}
            modals={(
                <>
                    <SubmitToTeacherModal
                        isOpen={showSubmitModal}
                        onClose={() => setShowSubmitModal(false)}
                        onSubmit={handleSubmit}
                        studentTeachers={teachers}
                        tasks={submitTasks}
                        isSubmitting={submitting}
                    />

                    {showResumeModal && (
                        <dialog
                            ref={resumeDialogRef}
                            className="wpv-resume-dialog"
                            aria-labelledby="wpv-resume-title"
                            onCancel={(event) => {
                                event.preventDefault();
                                handleResume();
                            }}
                        >
                            <div className="wpv-resume-modal">
                                <h1 id="wpv-resume-title">Resume Practice?</h1>
                                <p>
                                    You have a saved practice session for this test.
                                    Would you like to resume where you left off, or start fresh?
                                </p>
                                <div className="wpv-resume-actions">
                                    {!shouldForceResume && (
                                        <button type="button" className="wpv-resume-btn wpv-resume-btn--new" onClick={handleStartNew}>
                                            Start New
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="wpv-resume-btn wpv-resume-btn--resume"
                                        onClick={handleResume}
                                        autoFocus
                                    >
                                        Resume
                                    </button>
                                </div>
                            </div>
                        </dialog>
                    )}
                </>
            )}
        />
    );
}
