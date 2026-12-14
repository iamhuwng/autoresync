import { useCallback, useMemo, useState } from 'react';
import { get, ref, remove, set as setRealtimeValue } from 'firebase/database';
import { toast } from '../../../components/modern/ToastNotification';
import type { HomeworkSubmissionTableRow } from '../../../components/homework/HomeworkSubmissionTable';
import { resetStudentHomework } from '../../../services/homeworkSubmissionService';
import {
    archiveHomework,
    clearSubsumedOverrides,
    closeHomework,
    duplicateHomework,
    extendDeadline,
    updateHomework,
    updateStudentOverride,
} from '../../../services/homeworkManager';
import { reportingService } from '../../../services/reportingService';
import { database } from '../../../services/firebase';
import { refreshReadingV2MasterAssignmentFromLatest } from '../../../services/reading-v2/readingV2AssignmentRefreshRepository.service';
import { assertReadingV2AssignmentCanRefresh } from '../../../services/reading-v2/readingV2PassageHomework.service';
import type { HomeworkAssignment, HomeworkSubmission } from '../../../types/homework.types';

interface UseHomeworkLifecycleActionsParams {
    homeworkId: string | undefined;
    homework: HomeworkAssignment | null;
    submissions: readonly HomeworkSubmission[];
    refetch: () => Promise<void> | void;
    trackAction: (action: string, metadata?: Record<string, unknown>) => void;
    onArchived: () => void;
    onDuplicated: (newHomeworkId: string) => void;
}

export function useHomeworkLifecycleActions({
    homeworkId,
    homework,
    submissions,
    refetch,
    trackAction,
    onArchived,
    onDuplicated,
}: UseHomeworkLifecycleActionsParams) {
    const [extendTarget, setExtendTarget] = useState<HomeworkSubmissionTableRow | null>(null);
    const [exemptTarget, setExemptTarget] = useState<HomeworkSubmissionTableRow | null>(null);
    const [noteTarget, setNoteTarget] = useState<HomeworkSubmissionTableRow | null>(null);
    const [resetTarget, setResetTarget] = useState<HomeworkSubmissionTableRow | null>(null);
    const [resetMessage, setResetMessage] = useState<string | null>(null);
    const [isResetting, setIsResetting] = useState(false);

    const [editModalOpen, setEditModalOpen] = useState(false);
    const [extendHomeworkOpen, setExtendHomeworkOpen] = useState(false);
    const [extendingHomework, setExtendingHomework] = useState(false);
    const [closeDialogOpen, setCloseDialogOpen] = useState(false);
    const [closingHomework, setClosingHomework] = useState(false);
    const [archiveDialogOpen, setArchiveDialogOpen] = useState(false);
    const [archivingHomework, setArchivingHomework] = useState(false);
    const [duplicatingHomework, setDuplicatingHomework] = useState(false);
    const [isRefreshingReadingV2Assignment, setIsRefreshingReadingV2Assignment] = useState(false);

    const handleExtendHomeworkConfirm = useCallback(async (newDate: Date) => {
        if (!homeworkId) return;
        setExtendingHomework(true);
        try {
            await extendDeadline(homeworkId, newDate);
            await clearSubsumedOverrides(homeworkId, newDate.getTime());
            trackAction('extendHomeworkDeadline', { homeworkId });
            toast.success('Homework deadline extended.');
            setExtendHomeworkOpen(false);
            await refetch();
        } catch (err) {
            console.error('[ExtendHomeworkDeadline] Failed:', err);
            toast.error('Failed to extend deadline');
        } finally {
            setExtendingHomework(false);
        }
    }, [homeworkId, refetch, trackAction]);

    const handleDuplicateHomework = useCallback(async () => {
        if (!homeworkId) return;
        setDuplicatingHomework(true);
        try {
            const newId = await duplicateHomework(homeworkId);
            trackAction('duplicateHomework', { homeworkId, newHomeworkId: newId });
            toast.success('Homework duplicated.');
            onDuplicated(newId);
        } catch (err) {
            console.error('[DuplicateHomework] Failed:', err);
            toast.error('Failed to duplicate homework');
        } finally {
            setDuplicatingHomework(false);
        }
    }, [homeworkId, onDuplicated, trackAction]);

    const handleCloseHomeworkConfirm = useCallback(async () => {
        if (!homeworkId) return;
        setClosingHomework(true);
        try {
            await closeHomework(homeworkId);
            trackAction('closeHomework', { homeworkId });
            toast.success('Homework closed.');
            setCloseDialogOpen(false);
            await refetch();
        } catch (err) {
            console.error('[CloseHomework] Failed:', err);
            toast.error('Failed to close homework');
        } finally {
            setClosingHomework(false);
        }
    }, [homeworkId, refetch, trackAction]);

    const handleArchiveHomeworkConfirm = useCallback(async () => {
        if (!homeworkId) return;
        setArchivingHomework(true);
        try {
            await archiveHomework(homeworkId);
            trackAction('archiveHomework', { homeworkId });
            toast.success('Homework archived.');
            setArchiveDialogOpen(false);
            onArchived();
        } catch (err) {
            console.error('[ArchiveHomework] Failed:', err);
            toast.error('Failed to archive homework');
        } finally {
            setArchivingHomework(false);
        }
    }, [homeworkId, onArchived, trackAction]);

    const handleResetConfirm = useCallback(async () => {
        if (!homework || !homeworkId || !resetTarget) return;
        setIsResetting(true);
        setResetMessage(null);
        try {
            const result = await resetStudentHomework(homeworkId, resetTarget.studentId);
            if (result.resultCleanupComplete) {
                toast.success(`Reset ${result.submissionsDeleted} submission(s) and removed ${result.resultsDeleted} linked result(s).`);
            } else {
                toast.warning(`Reset ${result.submissionsDeleted} submission(s), but only ${result.resultsDeleted} linked result(s) could be removed. Contact support to remove the remaining result record(s).`);
            }
            setResetTarget(null);
            setResetMessage(null);
            await refetch();
        } catch (resetError) {
            setResetMessage(resetError instanceof Error ? resetError.message : 'Failed to reset homework');
        } finally {
            setIsResetting(false);
        }
    }, [homework, homeworkId, refetch, resetTarget]);

    const canShowReadingV2AssignmentRefresh =
        homework?.materialType === 'reading-passage-set'
        && Boolean(homework.readingPassageSet?.compositionId);

    const readingV2AssignmentRefreshBlockMessage = useMemo(() => {
        if (!canShowReadingV2AssignmentRefresh) return null;
        try {
            assertReadingV2AssignmentCanRefresh(submissions);
            return null;
        } catch (refreshError) {
            return refreshError instanceof Error
                ? refreshError.message
                : 'Reading V2 assignment cannot refresh after students have started.';
        }
    }, [canShowReadingV2AssignmentRefresh, submissions]);

    const handleRefreshReadingV2Assignment = useCallback(async () => {
        if (!homework || !homeworkId || !canShowReadingV2AssignmentRefresh) return;
        if (readingV2AssignmentRefreshBlockMessage) {
            reportingService.trackAction('homework', 'reading_v2_assignment_refresh_blocked_started', { homeworkId });
            toast.error(readingV2AssignmentRefreshBlockMessage);
            return;
        }
        setIsRefreshingReadingV2Assignment(true);
        try {
            const result = await refreshReadingV2MasterAssignmentFromLatest({
                homework,
                submissions: [...submissions],
                adapter: {
                    readRtdb: async (path) => {
                        const snapshot = await get(ref(database, path));
                        return snapshot.exists() ? snapshot.val() : null;
                    },
                    writeRtdb: async (path, value) => {
                        await setRealtimeValue(ref(database, path), value);
                    },
                    deleteRtdb: async (path) => {
                        await remove(ref(database, path));
                    },
                    updateHomeworkAssignment: async (targetHomeworkId, patch) => {
                        await updateHomework(targetHomeworkId, {
                            readingPassageSet: patch.readingPassageSet,
                            readingV2AssignmentPayloadPath: patch.readingV2AssignmentPayloadPath,
                            updatedAt: patch.updatedAt,
                        });
                    },
                },
            });
            reportingService.trackAction('homework', 'reading_v2_assignment_refresh_submitted', {
                homeworkId,
                passageCount: result.passageCount,
            });
            toast.success(`Reading V2 assignment refreshed (${result.passageCount} passages).`);
            await refetch();
        } catch (refreshError) {
            console.error('[ReadingV2AssignmentRefresh] Failed:', refreshError);
            reportingService.trackAction('homework', 'reading_v2_assignment_refresh_failed', {
                homeworkId,
                message: refreshError instanceof Error ? refreshError.message : 'unknown',
            });
            toast.error(refreshError instanceof Error ? refreshError.message : 'Failed to refresh Reading V2 assignment');
        } finally {
            setIsRefreshingReadingV2Assignment(false);
        }
    }, [canShowReadingV2AssignmentRefresh, homework, homeworkId, readingV2AssignmentRefreshBlockMessage, refetch, submissions]);

    const handleExtendStudentDeadlineConfirm = useCallback(async (newDeadline: number) => {
        if (!homework || !homeworkId || !extendTarget) return;
        try {
            await updateStudentOverride(homeworkId, extendTarget.studentId, { dueDate: newDeadline });
            toast.success(`Deadline extended for ${extendTarget.studentName}`);
            setExtendTarget(null);
            await refetch();
        } catch (err) {
            console.error('[ExtendDeadline] Failed:', err);
            toast.error('Failed to extend deadline');
        }
    }, [extendTarget, homework, homeworkId, refetch]);

    const handleExemptConfirm = useCallback(async (reason: string) => {
        if (!homework || !homeworkId || !exemptTarget) return;
        try {
            const isCurrentlyExempted = exemptTarget.isExempted;
            await updateStudentOverride(homeworkId, exemptTarget.studentId, {
                exempted: !isCurrentlyExempted,
                exemptReason: isCurrentlyExempted ? '' : reason,
            });
            toast.success(
                isCurrentlyExempted
                    ? `Exemption removed for ${exemptTarget.studentName}`
                    : `${exemptTarget.studentName} has been exempted`,
            );
            setExemptTarget(null);
            await refetch();
        } catch (err) {
            console.error('[ExemptStudent] Failed:', err);
            toast.error('Failed to update exemption');
        }
    }, [exemptTarget, homework, homeworkId, refetch]);

    const handleSaveNote = useCallback(async (studentId: string, note: string) => {
        if (!homeworkId) return;
        try {
            await updateStudentOverride(homeworkId, studentId, { notes: note });
            toast.success('Note saved');
            setNoteTarget(null);
            await refetch();
        } catch (err) {
            console.error('[SaveNote] Failed:', err);
            toast.error('Failed to save note');
        }
    }, [homeworkId, refetch]);

    return {
        extendTarget,
        setExtendTarget,
        exemptTarget,
        setExemptTarget,
        noteTarget,
        setNoteTarget,
        resetTarget,
        setResetTarget,
        resetMessage,
        setResetMessage,
        isResetting,
        editModalOpen,
        setEditModalOpen,
        extendHomeworkOpen,
        setExtendHomeworkOpen,
        extendingHomework,
        closeDialogOpen,
        setCloseDialogOpen,
        closingHomework,
        archiveDialogOpen,
        setArchiveDialogOpen,
        archivingHomework,
        duplicatingHomework,
        canShowReadingV2AssignmentRefresh,
        readingV2AssignmentRefreshBlockMessage,
        isRefreshingReadingV2Assignment,
        handleExtendHomeworkConfirm,
        handleDuplicateHomework,
        handleCloseHomeworkConfirm,
        handleArchiveHomeworkConfirm,
        handleResetConfirm,
        handleRefreshReadingV2Assignment,
        handleExtendStudentDeadlineConfirm,
        handleExemptConfirm,
        handleSaveNote,
    };
}
