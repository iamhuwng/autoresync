import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { IconAlertCircle, IconAward, IconCheck, IconClock } from '@tabler/icons-react';
import { toast } from '../components/modern/ToastNotification';
import { RecordDetailLayout } from '../components/teacher-ui/TeacherPageArchetypes';
import { TeacherMetricStrip } from '../components/teacher-ui/TeacherMetricStrip';
import { TeacherStateBlock } from '../components/teacher-ui/TeacherStateBlock';
import HomeworkAlertBanner from '../components/homework/HomeworkAlertBanner';
import type { HomeworkSubmissionTableRow } from '../components/homework/HomeworkSubmissionTable';
import { HomeworkEditModal } from '../components/homework/HomeworkEditModal';
import ExtendStudentDeadlineModal from '../components/homework/ExtendStudentDeadlineModal';
import ExemptStudentModal from '../components/homework/ExemptStudentModal';
import { ResultDetailModal } from '../components/results/ResultDetailModal';
import { IntegrityDetailPanel } from '../components/test/IntegrityDetailPanel';
import { IntegrityReportDrawer } from '../components/homework/integrity/IntegrityReportDrawer';
import {
    getHomeworkIntegrityReports,
    type HomeworkIntegrityReportDoc,
} from '../services/homeworkIntegrityTeacherService';
import { useHomeworkDetail } from '../hooks/useHomeworkDetail';
import { useClassRoster } from '../hooks/useClassRoster';
import { useAuth } from '../hooks/useAuth';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { useOpaqueResultNavigation } from '../hooks/useOpaqueResultNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { recordManualHomeworkReminder } from '../services/homeworkManager';
import { notifyCommittedEvent } from '../services/notificationProducerClient';
import { reportingService } from '../services/reportingService';
import { getReadingPassageHomeworkSummary } from '../services/reading-v2/readingV2PassageHomeworkLaunch.service';
import type { HomeworkAssignment } from '../types/homework.types';
import type { HomeworkIntegrity } from '../types/integrity.types';
import {
    buildOriginBackLabel,
    createTeacherOriginState,
    readTeacherOriginState,
} from '../utils/teacherOriginState';
import { HomeworkBookProgressSurface } from './teacher-homework/detail/HomeworkBookProgressPanel';
import {
    HomeworkDetailActions,
    HomeworkDetailMasthead,
} from './teacher-homework/detail/HomeworkDetailMasthead';
import { HomeworkDetailMetadata } from './teacher-homework/detail/HomeworkDetailMetadata';
import { HomeworkDetailSubmissions } from './teacher-homework/detail/HomeworkDetailSubmissions';
import { HomeworkStudentInspector } from './teacher-homework/detail/HomeworkStudentInspector';
import {
    ArchiveHomeworkConfirmDialog,
    CloseHomeworkConfirmDialog,
    ExtendHomeworkDeadlineDialog,
    ResetStudentConfirmDialog,
    StudentNoteDialog,
} from './teacher-homework/detail/HomeworkDetailDialogs';
import {
    buildLatestSubmissionMap,
    DAY_IN_MS,
    deriveAssignedStudents,
    deriveHomeworkAlerts,
    deriveHomeworkSummary,
    deriveSubmissionRows,
} from './teacher-homework/detail/homeworkDetailDerived';
import { useBookHomeworkProgress } from './teacher-homework/detail/useBookHomeworkProgress';
import { useHomeworkLifecycleActions } from './teacher-homework/detail/useHomeworkLifecycleActions';
import './TeacherHomeworkDetailPage.css';

export { TeacherBookHomeworkProgressPanel } from './teacher-homework/detail/HomeworkBookProgressPanel';

function TeacherHomeworkDetailPage() {
    const { homeworkId } = useParams<{ homeworkId: string }>();
    const location = useLocation();
    const originState = useMemo(() => readTeacherOriginState(location.state), [location.state]);
    const { user, logout } = useAuth();
    const { navigateTo } = useAppNavigate();
    const { openResultDetail } = useOpaqueResultNavigation();
    const { trackAction } = useFeatureTracking(FEATURE_IDS.homework);
    const { homework: rawHomework, submissions, loading, error, refetch } = useHomeworkDetail(homeworkId, user?.uid);
    const homework = useMemo<HomeworkAssignment | null>(() => {
        if (!rawHomework) return null;
        const rawConfig = rawHomework.config;
        const rawScheduling = rawHomework.scheduling;
        const rawVisibility = rawHomework.visibility;
        return {
            ...rawHomework,
            config: {
                ...(rawConfig ?? {}),
                timerMinutes: rawConfig?.timerMinutes ?? null,
                maxAttempts: rawConfig?.maxAttempts ?? null,
                feedbackTiming: rawConfig?.feedbackTiming ?? 'after_completion',
                lateSubmissionAllowed: rawConfig?.lateSubmissionAllowed ?? false,
            },
            scheduling: {
                ...(rawScheduling ?? {}),
                availableFrom: rawScheduling?.availableFrom ?? rawHomework.createdAt ?? 0,
                dueDate: rawScheduling?.dueDate ?? 0,
            },
            visibility: {
                ...(rawVisibility ?? {}),
                showTimer: rawVisibility?.showTimer ?? true,
                showAttempts: rawVisibility?.showAttempts ?? true,
                showDueDate: rawVisibility?.showDueDate ?? true,
                showQuestionCount: rawVisibility?.showQuestionCount ?? true,
                showDuration: rawVisibility?.showDuration ?? true,
            },
        };
    }, [rawHomework]);
    const classId = homework?.target?.type === 'class' ? homework.target.classId : undefined;
    const { students, loading: rosterLoading, error: rosterError } = useClassRoster(classId);

    const [inspectedStudentId, setInspectedStudentId] = useState<string | null>(
        () => typeof location.state?.inspectorStudentId === 'string' ? location.state.inspectorStudentId : null,
    );
    const [selectedResultId, setSelectedResultId] = useState<string | null>(null);
    const [selectedIntegrity, setSelectedIntegrity] = useState<{ report: HomeworkIntegrity; studentName: string } | null>(null);
    const [selectedIntegrityV2, setSelectedIntegrityV2] = useState<{ report: HomeworkIntegrityReportDoc; studentName: string } | null>(null);
    const [integrityReportsByStudent, setIntegrityReportsByStudent] = useState<Map<string, HomeworkIntegrityReportDoc>>(() => new Map());
    const [remindAllLoading, setRemindAllLoading] = useState(false);

    useEffect(() => {
        if (!homeworkId || !user?.uid || homework?.integrityMode === 'open') {
            setIntegrityReportsByStudent(new Map());
            return;
        }
        let cancelled = false;
        void getHomeworkIntegrityReports(homeworkId, user.uid)
            .then((map) => {
                if (!cancelled) setIntegrityReportsByStudent(map);
            })
            .catch((err) => {
                console.warn('[TeacherHomeworkDetailPage] Failed to load integrity reports:', err);
            });
        return () => {
            cancelled = true;
        };
    }, [homeworkId, homework?.integrityMode, submissions.length, user?.uid]);

    const handleBack = useCallback(() => {
        if (originState) {
            navigateTo(originState.originRoute, originState.originParams, {
                state: createTeacherOriginState(originState),
            });
            return;
        }
        navigateTo('TEACHER_HOMEWORK');
    }, [navigateTo, originState]);

    const handleLogout = useCallback(async () => {
        try {
            await logout();
            navigateTo('LOGIN', undefined, { replace: true });
        } catch (logoutError) {
            console.error('Logout error:', logoutError);
        }
    }, [logout, navigateTo]);

    const handleDuplicated = useCallback((newHomeworkId: string) => {
        navigateTo('TEACHER_HOMEWORK_DETAIL', { homeworkId: newHomeworkId });
    }, [navigateTo]);

    const bookProgress = useBookHomeworkProgress(homeworkId, homework, error);
    const lifecycle = useHomeworkLifecycleActions({
        homeworkId,
        homework,
        submissions,
        refetch,
        trackAction,
        onArchived: handleBack,
        onDuplicated: handleDuplicated,
    });

    const latestSubmissionByStudent = useMemo(() => buildLatestSubmissionMap(submissions), [submissions]);
    const assignedStudents = useMemo(
        () => deriveAssignedStudents(homework, students, latestSubmissionByStudent),
        [homework, latestSubmissionByStudent, students],
    );
    const rows = useMemo(
        () => deriveSubmissionRows(homework, assignedStudents, latestSubmissionByStudent).map((row) => ({
            ...row,
            integrityReportV2: integrityReportsByStudent.get(row.studentId) ?? null,
        })),
        [assignedStudents, homework, integrityReportsByStudent, latestSubmissionByStudent],
    );

    useEffect(() => {
        if (!loading && !rosterLoading && inspectedStudentId && !rows.some((row) => row.studentId === inspectedStudentId)) {
            setInspectedStudentId(null);
        }
    }, [inspectedStudentId, loading, rosterLoading, rows]);

    const inspectedStudent = useMemo(
        () => (inspectedStudentId ? rows.find((row) => row.studentId === inspectedStudentId) ?? null : null),
        [inspectedStudentId, rows],
    );
    const rosterUnavailable = homework?.target?.type === 'class' && (Boolean(rosterError) || students.length === 0);
    const summary = useMemo(
        () => deriveHomeworkSummary(homework, rows, latestSubmissionByStudent, { rosterUnavailable }),
        [homework, latestSubmissionByStudent, rosterUnavailable, rows],
    );
    const scoreDistribution = useMemo(
        () => rows.flatMap((row) => (!row.isExempted && row.score !== null ? [row.score] : [])),
        [rows],
    );
    const assignedStudentNameMap = useMemo(
        () => new Map(assignedStudents.map((student) => [student.studentId, student.studentName])),
        [assignedStudents],
    );
    const alerts = useMemo(
        () => deriveHomeworkAlerts(homework, rosterError, summary),
        [homework, rosterError, summary],
    );

    const handleSendReminder = useCallback(async (row: HomeworkSubmissionTableRow) => {
        if (!homework || !homeworkId || !user?.uid) return;
        if (!import.meta.env.VITE_HOMEWORK_NOTIFICATION_URL?.trim()) {
            toast.error('Reminder delivery is unavailable. No reminder request was recorded.');
            return;
        }
        if (row.isExempted || row.status === 'submitted' || row.status === 'graded') return;
        if ((row.reminderCount ?? 0) >= 3) return;
        if (row.lastRemindedAt && Date.now() - row.lastRemindedAt < DAY_IN_MS) return;

        let recorded = false;
        try {
            const eventId = crypto.randomUUID();
            await recordManualHomeworkReminder(homeworkId, row.studentId, user.uid, eventId, Date.now());
            recorded = true;
            const delivery = await notifyCommittedEvent({ eventKind: 'homework-reminder', eventId });
            trackAction('sendHomeworkReminder', { homeworkId, studentId: row.studentId });
            if (delivery.status === 'written') toast.success(`Reminder sent to ${row.studentName}`);
            else if (delivery.status === 'unknown') toast.warning(`Reminder request recorded for ${row.studentName}. Delivery is unconfirmed.`);
            else toast.error(`Reminder request recorded for ${row.studentName}, but the reminder was not sent.`);
            await refetch();
        } catch (err) {
            console.error('[SendReminder] Failed:', err);
            if (recorded) {
                toast.warning(`Reminder request recorded for ${row.studentName}. Delivery is unconfirmed.`);
                await refetch();
            } else {
                toast.error('Failed to send reminder');
            }
        }
    }, [homework, homeworkId, refetch, trackAction, user?.uid]);

    const handleRemindAll = useCallback(async () => {
        if (!homework || !homeworkId || !user?.uid) return;
        if (!import.meta.env.VITE_HOMEWORK_NOTIFICATION_URL?.trim()) {
            toast.error('Reminder delivery is unavailable. No reminder requests were recorded.');
            return;
        }

        const eligible = rows.filter((row) => {
            if (row.isExempted) return false;
            if (row.status === 'submitted' || row.status === 'graded') return false;
            if ((row.reminderCount ?? 0) >= 3) return false;
            if (row.lastRemindedAt && Date.now() - row.lastRemindedAt < DAY_IN_MS) return false;
            return true;
        });

        const skippedCount = rows.length - eligible.length;
        if (eligible.length === 0) {
            toast.info(`No students eligible for reminders. ${skippedCount} skipped (already submitted, limit reached, or cooldown).`);
            return;
        }

        setRemindAllLoading(true);
        let sentCount = 0;
        let failCount = 0;
        let unknownCount = 0;
        let attemptedCount = 0;

        try {
            for (const row of eligible.slice(0, 20)) {
                attemptedCount++;
                try {
                    const eventId = crypto.randomUUID();
                    await recordManualHomeworkReminder(homeworkId, row.studentId, user.uid, eventId, Date.now());
                    const delivery = await notifyCommittedEvent({ eventKind: 'homework-reminder', eventId });
                    if (delivery.status === 'written') sentCount++;
                    else {
                        if (delivery.status === 'unknown') unknownCount++;
                        else failCount++;
                        break;
                    }
                } catch (err) {
                    console.error('[RemindAll] Failed for', row.studentId, err);
                    failCount++;
                    break;
                }
            }

            const parts = [`${sentCount} reminder(s) sent.`];
            if (skippedCount > 0) parts.push(`${skippedCount} skipped (already submitted, limit reached, or cooldown).`);
            if (failCount > 0) parts.push(`${failCount} failed.`);
            if (unknownCount > 0) parts.push(`${unknownCount} delivery unconfirmed.`);
            if (eligible.length > attemptedCount) parts.push(`${eligible.length - attemptedCount} not attempted.`);
            if (unknownCount || failCount || eligible.length > attemptedCount) toast.warning(parts.join(' '));
            else toast.success(parts.join(' '));
            await refetch();
        } catch (err) {
            console.error('[RemindAll] Unexpected error:', err);
            toast.error('Failed to send bulk reminders');
        } finally {
            setRemindAllLoading(false);
        }
    }, [homework, homeworkId, refetch, rows, user?.uid]);

    const handleIntegrityClick = useCallback((report: HomeworkIntegrity, studentName: string) => {
        reportingService.trackAction('homework', 'viewIntegrityDetails', {
            homeworkId: homework?.id,
            studentName,
            violationCount: report.violationCount,
        });
        setSelectedIntegrity({ report, studentName });
    }, [homework?.id]);

    const handleIntegrityReportV2Click = useCallback((report: HomeworkIntegrityReportDoc, studentName: string) => {
        reportingService.trackAction('homework', 'viewIntegrityDetails', {
            homeworkId: homework?.id,
            studentName,
            level: report.summary.level,
            attemptId: report.attemptId,
        });
        setSelectedIntegrityV2({ report, studentName });
    }, [homework?.id]);

    const resolvedTitle = homework?.title || homework?.materialTitle || 'Homework Detail';
    const breadcrumbs = useMemo(() => ([
        { label: 'Homework', route: 'TEACHER_HOMEWORK' as const },
        { label: resolvedTitle },
    ]), [resolvedTitle]);
    const backLabel = buildOriginBackLabel(originState, 'Homework');

    if (bookProgress.isBookProgressSurface) {
        return (
            <RecordDetailLayout
                route="TEACHER_HOMEWORK_DETAIL"
                pageTitle={resolvedTitle}
                documentTitle={`${resolvedTitle} · Homework · LuyenTap`}
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                onLogout={handleLogout}
            >
                <HomeworkBookProgressSurface
                    homeworkId={homeworkId}
                    loading={bookProgress.bookProgressLoading}
                    attempted={bookProgress.bookProgressAttempted}
                    rows={bookProgress.bookProgressRows}
                    error={bookProgress.bookProgressError}
                    studentNames={assignedStudentNameMap}
                    bookManifest={bookProgress.bookManifest}
                    bookResultBookId={bookProgress.bookResultBookId}
                    evaluationEnabled={bookProgress.bookEvaluationPresentationEnabled}
                    selectedEvaluation={bookProgress.selectedBookEvaluation}
                    selectedIntegrity={bookProgress.selectedBookIntegrity}
                    onSelectEvaluation={bookProgress.setSelectedBookEvaluation}
                    onSelectIntegrity={bookProgress.setSelectedBookIntegrity}
                    onRetry={bookProgress.retryBookProgress}
                    onBackToList={() => {
                        if (originState) {
                            navigateTo(originState.originRoute, originState.originParams, {
                                state: createTeacherOriginState(originState),
                            });
                            return;
                        }
                        navigateTo('TEACHER_HOMEWORK');
                    }}
                    onOpenResult={(resultId) => {
                        void openResultDetail(resultId);
                    }}
                    onTrackAction={trackAction}
                />
            </RecordDetailLayout>
        );
    }

    const pageLoading = loading || (homework?.target?.type === 'class' && rosterLoading);
    if (pageLoading) {
        return (
            <RecordDetailLayout
                route="TEACHER_HOMEWORK_DETAIL"
                pageTitle="Homework Detail"
                documentTitle="Homework Detail · LuyenTap"
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                onLogout={handleLogout}
            >
                <TeacherStateBlock variant="loading" title="Loading homework detail..." />
            </RecordDetailLayout>
        );
    }

    if (!homework) {
        return (
            <RecordDetailLayout
                route="TEACHER_HOMEWORK_DETAIL"
                pageTitle="Homework Detail"
                documentTitle="Homework Detail · LuyenTap"
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                onLogout={handleLogout}
            >
                <TeacherStateBlock
                    variant="error"
                    title="Homework not found"
                    detail={error || 'This assignment may have been archived or deleted.'}
                    actionLabel="Back to homework list"
                    onAction={() => navigateTo('TEACHER_HOMEWORK')}
                />
            </RecordDetailLayout>
        );
    }

    const readingPassageSummary = getReadingPassageHomeworkSummary(homework);
    const materialTypeLabel = readingPassageSummary?.label ?? homework.materialType;

    return (
        <RecordDetailLayout
            route="TEACHER_HOMEWORK_DETAIL"
            pageTitle={resolvedTitle}
            documentTitle={`${resolvedTitle} · Homework · LuyenTap`}
            breadcrumbs={breadcrumbs}
            backLabel={backLabel}
            onBack={handleBack}
            onLogout={handleLogout}
            mainClassName="hw-detail-main"
            masthead={<HomeworkDetailMasthead homework={homework} materialTypeLabel={materialTypeLabel} />}
            actions={
                <HomeworkDetailActions
                    homework={homework}
                    eligibleRemindCount={summary.needsAttentionCount}
                    remindAllLoading={remindAllLoading}
                    duplicating={lifecycle.duplicatingHomework}
                    onExtendDeadline={() => lifecycle.setExtendHomeworkOpen(true)}
                    onEditSettings={() => lifecycle.setEditModalOpen(true)}
                    onRemindAll={() => void handleRemindAll()}
                    onRefresh={() => void refetch()}
                    onDuplicate={() => void lifecycle.handleDuplicateHomework()}
                    onCloseAssignment={() => lifecycle.setCloseDialogOpen(true)}
                    onArchiveAssignment={() => lifecycle.setArchiveDialogOpen(true)}
                />
            }
            inspectorOpen={Boolean(inspectedStudent)}
            inspector={
                <HomeworkStudentInspector
                    student={inspectedStudent}
                    resettingStudentId={lifecycle.isResetting ? lifecycle.resetTarget?.studentId ?? null : null}
                    onClose={() => setInspectedStudentId(null)}
                    onOpenStudentProfile={(row) =>
                        navigateTo('TEACHER_HOMEWORK_STUDENT', { studentId: row.studentId }, {
                            state: createTeacherOriginState({
                                originRoute: 'TEACHER_HOMEWORK_DETAIL',
                                originParams: { homeworkId },
                                filters: { studentName: row.studentName },
                                originLabel: resolvedTitle,
                                parentOrigin: originState ?? undefined,
                            }),
                        })
                    }
                    onViewResult={setSelectedResultId}
                    homeworkId={homeworkId}
                    teacherId={user?.uid}
                    integrityMode={homework.integrityMode ?? 'open'}
                    onIntegrityClick={handleIntegrityClick}
                    onIntegrityReportV2Click={handleIntegrityReportV2Click}
                    onExtendDeadline={lifecycle.setExtendTarget}
                    onExempt={lifecycle.setExemptTarget}
                    onEditNote={lifecycle.setNoteTarget}
                    onSendReminder={(row) => void handleSendReminder(row)}
                    onResetStudent={lifecycle.setResetTarget}
                />
            }
        >
            <div className="hw-detail-content">
                <HomeworkAlertBanner alerts={alerts} />
                {error ? (
                    <TeacherStateBlock
                        variant="error"
                        title="Could not refresh assignment"
                        detail={error}
                        actionLabel="Retry"
                        onAction={() => void refetch()}
                        compact
                    />
                ) : null}

                <TeacherMetricStrip
                    className="hw-detail-metrics"
                    ariaLabel="Homework summary metrics"
                    items={[
                        {
                            id: 'completion',
                            label: 'Completion',
                            value: `${summary.submittedCount} / ${summary.totalAssigned}`,
                            note: `${summary.completionRate}% · ${summary.inProgressCount} in progress · ${summary.notStartedCount} not started${summary.pendingReviewCount > 0 ? ` · ${summary.pendingReviewCount} pending review` : ''}`,
                            icon: <IconCheck size={18} stroke={1.8} />,
                            testId: 'hw-metric-completion',
                        },
                        {
                            id: 'score-range',
                            label: 'Score Range',
                            value: summary.averageScore !== null ? `${summary.averageScore}%` : '—',
                            note: summary.highestScore !== null && summary.lowestScore !== null
                                ? `High ${summary.highestScore}% · Low ${summary.lowestScore}%`
                                : 'No scored submissions yet',
                            icon: <IconAward size={18} stroke={1.8} />,
                            testId: 'hw-metric-average',
                        },
                        {
                            id: 'timeliness',
                            label: 'Timeliness',
                            value: `${summary.onTimeCount} on time`,
                            note: `${summary.lateCount} late · ${summary.exemptedCount} exempted`,
                            icon: <IconClock size={18} stroke={1.8} />,
                            testId: 'hw-metric-timeliness',
                        },
                        {
                            id: 'follow-up',
                            label: 'Follow-up',
                            value: summary.needsAttentionCount,
                            note: 'Eligible for follow-up',
                            icon: <IconAlertCircle size={18} stroke={1.8} />,
                            testId: 'hw-metric-attention',
                        },
                    ]}
                />

                <HomeworkDetailSubmissions
                    rows={rows}
                    inspectedStudentId={inspectedStudentId}
                    integrityMode={homework.integrityMode ?? 'open'}
                    onInspectStudent={(row) => setInspectedStudentId(row.studentId)}
                    onViewResult={(row) => {
                        setInspectedStudentId(row.studentId);
                        if (row.resultId) {
                            setSelectedResultId(row.resultId);
                        }
                    }}
                    onIntegrityClick={handleIntegrityClick}
                    onIntegrityReportV2Click={handleIntegrityReportV2Click}
                />

                <details className="hw-detail-disclosure hw-detail-disclosure--secondary">
                    <summary className="hw-detail-disclosure__summary">Assignment settings, analytics, and delivery</summary>
                    <HomeworkDetailMetadata
                        homework={homework}
                        readingPassageSummary={readingPassageSummary}
                        canShowReadingV2AssignmentRefresh={lifecycle.canShowReadingV2AssignmentRefresh}
                        readingV2AssignmentRefreshBlockMessage={lifecycle.readingV2AssignmentRefreshBlockMessage}
                        isRefreshingReadingV2Assignment={lifecycle.isRefreshingReadingV2Assignment}
                        onRefreshReadingV2Assignment={() => void lifecycle.handleRefreshReadingV2Assignment()}
                        scoreDistribution={scoreDistribution}
                        assignedStudentNameMap={assignedStudentNameMap}
                    />
                </details>
            </div>

            <ResultDetailModal
                opened={Boolean(selectedResultId)}
                onClose={() => setSelectedResultId(null)}
                resultId={selectedResultId || ''}
                studentName={inspectedStudent?.studentName}
                homeworkTitle={resolvedTitle}
                originState={originState ?? undefined}
            />
            {lifecycle.editModalOpen ? (
                <HomeworkEditModal
                    isOpen={lifecycle.editModalOpen}
                    homework={homework}
                    onClose={() => lifecycle.setEditModalOpen(false)}
                    onSuccess={() => {
                        lifecycle.setEditModalOpen(false);
                        void refetch();
                    }}
                />
            ) : null}
            <ExtendHomeworkDeadlineDialog
                open={lifecycle.extendHomeworkOpen}
                homeworkTitle={resolvedTitle}
                currentDueDate={homework.scheduling?.dueDate ?? 0}
                busy={lifecycle.extendingHomework}
                onClose={() => lifecycle.setExtendHomeworkOpen(false)}
                onConfirm={lifecycle.handleExtendHomeworkConfirm}
            />
            <ExtendStudentDeadlineModal
                isOpen={Boolean(lifecycle.extendTarget)}
                studentName={lifecycle.extendTarget?.studentName ?? ''}
                currentDeadline={lifecycle.extendTarget?.extendedDueDate ?? homework.scheduling?.dueDate ?? 0}
                onClose={() => lifecycle.setExtendTarget(null)}
                onConfirm={lifecycle.handleExtendStudentDeadlineConfirm}
            />
            <ExemptStudentModal
                isOpen={Boolean(lifecycle.exemptTarget)}
                studentName={lifecycle.exemptTarget?.studentName ?? ''}
                onClose={() => lifecycle.setExemptTarget(null)}
                onConfirm={lifecycle.handleExemptConfirm}
            />
            <StudentNoteDialog
                open={Boolean(lifecycle.noteTarget)}
                studentName={lifecycle.noteTarget?.studentName ?? ''}
                initialNote={lifecycle.noteTarget?.note ?? ''}
                onClose={() => lifecycle.setNoteTarget(null)}
                onSave={(note) => {
                    if (lifecycle.noteTarget) void lifecycle.handleSaveNote(lifecycle.noteTarget.studentId, note);
                }}
            />
            <ResetStudentConfirmDialog
                open={Boolean(lifecycle.resetTarget)}
                studentName={lifecycle.resetTarget?.studentName ?? ''}
                homeworkTitle={resolvedTitle}
                errorMessage={lifecycle.resetMessage}
                busy={lifecycle.isResetting}
                onCancel={() => {
                    lifecycle.setResetTarget(null);
                    lifecycle.setResetMessage(null);
                }}
                onConfirm={lifecycle.handleResetConfirm}
            />
            <CloseHomeworkConfirmDialog
                open={lifecycle.closeDialogOpen}
                homeworkTitle={resolvedTitle}
                busy={lifecycle.closingHomework}
                onCancel={() => lifecycle.setCloseDialogOpen(false)}
                onConfirm={lifecycle.handleCloseHomeworkConfirm}
            />
            <ArchiveHomeworkConfirmDialog
                open={lifecycle.archiveDialogOpen}
                homeworkTitle={resolvedTitle}
                busy={lifecycle.archivingHomework}
                onCancel={() => lifecycle.setArchiveDialogOpen(false)}
                onConfirm={lifecycle.handleArchiveHomeworkConfirm}
            />
            {selectedIntegrity ? (
                <IntegrityDetailPanel
                    report={selectedIntegrity.report}
                    studentName={selectedIntegrity.studentName}
                    isOpen={true}
                    onClose={() => setSelectedIntegrity(null)}
                />
            ) : null}
            <IntegrityReportDrawer
                opened={Boolean(selectedIntegrityV2)}
                report={selectedIntegrityV2?.report ?? null}
                studentName={selectedIntegrityV2?.studentName ?? ''}
                testDurationSeconds={
                    rows.find((r) => r.studentId === selectedIntegrityV2?.report.studentId)?.timeSpent
                    ?? (homework.config.timerMinutes ? homework.config.timerMinutes * 60 : undefined)
                }
                onClose={() => setSelectedIntegrityV2(null)}
            />
        </RecordDetailLayout>
    );
}

export default TeacherHomeworkDetailPage;
