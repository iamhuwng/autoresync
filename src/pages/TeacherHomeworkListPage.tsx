/**
 * Teacher Homework List Page — Tier 3 UX-First Reimagination
 *
 * Archetype 2 (WorkspaceLedgerLayout + TeacherContextualInspector) inside
 * the persistent TeacherShellRoute:
 *   1. Today & This Week (default): 2-column selected-day agenda + real visual calendar
 *   2. All Homework: Recipient-first catalog with HoverCard preview, FilterMenu & Bulk Dock
 *   3. By Class: Full-width class directory with student search + student-truthful inspector
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { get, ref } from 'firebase/database';
import {
    IconPlus,
} from '@tabler/icons-react';
import { useAuth } from '../hooks/useAuth';
import { useBulkSelection } from '../hooks/useBulkSelection';
import { useHomeworkTags } from '../hooks/useHomeworkTags';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useHomeworkList } from '../hooks/useHomeworkList';
import { useScreenSize } from '../core/platform';
import { FEATURE_IDS } from '../config/featureRegistry';
import { database } from '../services/firebase';
import {
    archiveHomework,
    clearSubsumedOverrides,
    duplicateHomework,
    extendDeadline,
    getEffectiveHomeworkDueDate,
    getStudentOverride,
    isStudentExemptedFromHomework,
    permanentlyDeleteHomework,
    recordManualHomeworkReminder,
    restoreHomework,
    updateStudentOverride,
} from '../services/homeworkManager';
import {
    bulkCloseHomework,
    bulkExtendDeadlines,
    closeAllPastDueHomework,
} from '../services/homeworkBulkOperations';
import {
    getHomeworkSubmissions,
    resetStudentHomework,
} from '../services/homeworkSubmissionService';
import { notifyCommittedEvent } from '../services/notificationProducerClient';
import { isBookHomeworkCompatibilityProjection } from '../services/book-homework/bookHomeworkCompatibilityProjection.service';
import type { HomeworkAssignment } from '../types/homework.types';
import {
    BulkExtendModal,
    HomeworkAssignmentFlow,
    HomeworkEditModal,
    type HomeworkAssignmentIntent,
    type HomeworkAssignmentResult,
} from '../components/homework';
import { ResultDetailModal } from '../components/results/ResultDetailModal';
import {
    WorkspaceLedgerLayout,
    TeacherBulkDock,
    TeacherConfirmDialog,
    TeacherStateBlock,
    createTeacherOriginState,
    readTeacherOriginState,
    toast,
    type TeacherBulkDockAction,
    type TeacherOriginState,
} from '../components/teacher-ui';
import {
    DAY_IN_MS,
    getAssignmentsForDay,
    getTodayVietnamDayKey,
    normalizeVietnamese,
} from './teacher-homework/workspace/homeworkCalendarUtils';
import { useSelectedDayHydration } from './teacher-homework/workspace/useHomeworkHydration';
import { TodayCalendarWorkspace } from './teacher-homework/workspace/TodayCalendarWorkspace';
import {
    HomeworkLayerStackTabs,
    type HomeworkLayerStackTabItem,
} from './teacher-homework/workspace/HomeworkLayerStackTabs';
import {
    AllHomeworkLedger,
    type AllHomeworkFilterState,
    type CatalogGroupingMode,
} from './teacher-homework/workspace/AllHomeworkLedger';
import {
    ByClassStudentWorkspace,
    type InspectedStudentTarget,
    type SelectedClassContext,
} from './teacher-homework/workspace/ByClassStudentWorkspace';
import { StudentHomeworkInspector } from './teacher-homework/workspace/StudentHomeworkInspector';
import {
    DeadlineExtendDialog,
    StudentExemptDialog,
    StudentNoteDialog,
} from './teacher-homework/workspace/HomeworkWorkspaceDialogs';
import './TeacherHomeworkListPage.css';

type HomeworkWorkspaceTab = 'today' | 'all' | 'by_class';

export function TeacherHomeworkListPage() {
    const location = useLocation();
    const restoredOrigin = useMemo(() => readTeacherOriginState(location.state), [location.state]);

    const { user, logout } = useAuth();
    const { navigateTo } = useNavigation('teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.homework);
    const { isMobile } = useScreenSize();
    const { selected, toggle, deselectAll } = useBulkSelection<string>();
    const { tags: homeworkTags } = useHomeworkTags();

    const todayDayKey = useMemo(() => getTodayVietnamDayKey(), []);

    const [activeTab, setActiveTab] = useState<HomeworkWorkspaceTab>(() => {
        if (restoredOrigin?.tab === 'all' || restoredOrigin?.tab === 'by_class') {
            return restoredOrigin.tab;
        }
        return 'today';
    });
    const [selectedDayKey, setSelectedDayKey] = useState<string>(
        restoredOrigin?.filters?.dayKey || todayDayKey,
    );
    const [searchInput, setSearchInput] = useState<string>(restoredOrigin?.search ?? '');
    const [debouncedSearch, setDebouncedSearch] = useState<string>(restoredOrigin?.search ?? '');
    const [grouping, setGrouping] = useState<CatalogGroupingMode>(
        restoredOrigin?.grouping === 'by_status' ? 'by_status' : 'timeline',
    );
    const [filters, setFilters] = useState<AllHomeworkFilterState>({
        statuses: [],
        tag: null,
        showClosed: false,
        showArchived: false,
        sort: 'dueDate_asc',
    });

    const [selectedClass, setSelectedClass] = useState<SelectedClassContext | null>(() => {
        const classId = restoredOrigin?.filters?.classId;
        const className = restoredOrigin?.filters?.className;
        return classId ? { classId, className: className || classId } : null;
    });
    const [inspectedStudent, setInspectedStudent] = useState<InspectedStudentTarget | null>(null);

    // Modals & action dialogs
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [editingHomework, setEditingHomework] = useState<HomeworkAssignment | null>(null);
    const [extendHomeworkTarget, setExtendHomeworkTarget] = useState<HomeworkAssignment | null>(null);
    const [archiveTarget, setArchiveTarget] = useState<HomeworkAssignment | null>(null);
    const [permanentDeleteTarget, setPermanentDeleteTarget] = useState<HomeworkAssignment | null>(null);
    const [showBulkExtendModal, setShowBulkExtendModal] = useState(false);
    const [bulkExtendOverrideIds, setBulkExtendOverrideIds] = useState<readonly string[] | null>(null);
    const [showBulkArchiveConfirm, setShowBulkArchiveConfirm] = useState(false);
    const [showClosePastDueConfirm, setShowClosePastDueConfirm] = useState(false);
    const [busyAction, setBusyAction] = useState(false);
    const [remindingHomeworkId, setRemindingHomeworkId] = useState<string | null>(null);
    const [batchReminding, setBatchReminding] = useState(false);
    const [remindingStudentKey, setRemindingStudentKey] = useState<string | null>(null);

    // Student-scoped inspector dialogs & ResultDetailModal
    const [reviewTarget, setReviewTarget] = useState<{
        readonly resultId: string;
        readonly studentName: string;
        readonly homeworkTitle: string;
    } | null>(null);
    const [studentExtendTarget, setStudentExtendTarget] = useState<{
        readonly homework: HomeworkAssignment;
        readonly student: InspectedStudentTarget;
    } | null>(null);
    const [studentExemptTarget, setStudentExemptTarget] = useState<{
        readonly homework: HomeworkAssignment;
        readonly student: InspectedStudentTarget;
    } | null>(null);
    const [studentNoteTarget, setStudentNoteTarget] = useState<{
        readonly homework: HomeworkAssignment;
        readonly student: InspectedStudentTarget;
    } | null>(null);
    const [studentResetTarget, setStudentResetTarget] = useState<{
        readonly homework: HomeworkAssignment;
        readonly student: InspectedStudentTarget;
    } | null>(null);

    useEffect(() => {
        const timeout = setTimeout(() => {
            setDebouncedSearch(searchInput);
        }, 300);
        return () => clearTimeout(timeout);
    }, [searchInput]);

    const {
        homework,
        filteredHomework,
        loading,
        error,
        refetch,
        loadMore,
        hasMore,
    } = useHomeworkList({
        teacherId: user?.uid,
        autoRefresh: true,
        includeArchived: filters.showArchived,
        excludeArchived: !filters.showArchived,
        excludeClosed: !filters.showClosed,
        sortBy: filters.sort,
        tagFilter: filters.tag,
        pageSize: 30,
        searchQuery: debouncedSearch,
    });

    const legacyHomework = useMemo(
        () => homework.filter((hw) => !isBookHomeworkCompatibilityProjection(hw)),
        [homework],
    );
    const legacyHomeworkIdSet = useMemo(
        () => new Set(legacyHomework.map((hw) => hw.id)),
        [legacyHomework],
    );
    const selectedLegacyIds = useMemo(
        () => Array.from(selected).filter((id) => legacyHomeworkIdSet.has(id)),
        [legacyHomeworkIdSet, selected],
    );
    const effectiveBulkExtendIds = useMemo(
        () => (bulkExtendOverrideIds ? Array.from(bulkExtendOverrideIds) : selectedLegacyIds),
        [bulkExtendOverrideIds, selectedLegacyIds],
    );

    const visibleDayAssignments = useMemo(
        () => getAssignmentsForDay(homework, selectedDayKey, todayDayKey),
        [homework, selectedDayKey, todayDayKey],
    );

    const dayHydration = useSelectedDayHydration(
        activeTab === 'today' ? visibleDayAssignments : [],
    );

    const catalogItems = useMemo(() => {
        let next = filteredHomework;
        if (filters.statuses.length > 0) {
            next = next.filter((hw) => {
                if (isBookHomeworkCompatibilityProjection(hw)) return false;
                return filters.statuses.includes(hw.status);
            });
        }
        if (debouncedSearch.trim()) {
            const q = normalizeVietnamese(debouncedSearch);
            next = next.filter((hw) => {
                const targetLabel = hw.target.type === 'class'
                    ? hw.target.className ?? hw.target.classId
                    : hw.target.type === 'group'
                        ? hw.target.groupName
                        : hw.target.type === 'course'
                            ? hw.target.courseName ?? hw.target.courseId
                            : (hw.target.studentNames ?? hw.target.studentIds).join(', ');
                return [
                    hw.title ?? '',
                    hw.materialTitle ?? '',
                    targetLabel,
                    ...(hw.tags ?? []),
                ].some((field) => normalizeVietnamese(field).includes(q));
            });
        }
        return next;
    }, [debouncedSearch, filteredHomework, filters.statuses]);

    const todayUrgentCount = useMemo(
        () => getAssignmentsForDay(
            homework,
            todayDayKey,
            todayDayKey,
            Date.now(),
            dayHydration.metricsByHomeworkId,
        ).length,
        [dayHydration.metricsByHomeworkId, homework, todayDayKey],
    );
    const activeCatalogCount = useMemo(
        () => homework.filter((hw) => !hw.archived && hw.status !== 'closed').length,
        [homework],
    );
    const pastDueCount = useMemo(
        () => legacyHomework.filter((hw) => !hw.archived && hw.status === 'past_due').length,
        [legacyHomework],
    );

    const buildOriginState = useCallback((): TeacherOriginState => ({
        originRoute: 'TEACHER_HOMEWORK',
        originLabel: 'Homework',
        tab: activeTab,
        search: searchInput || undefined,
        grouping,
        filters: {
            dayKey: selectedDayKey,
            ...(selectedClass ? { classId: selectedClass.classId, className: selectedClass.className } : {}),
        },
    }), [activeTab, grouping, searchInput, selectedClass, selectedDayKey]);

    const refreshAll = useCallback(async () => {
        dayHydration.invalidateAll();
        await refetch();
    }, [dayHydration, refetch]);

    const handleLogout = useCallback(async () => {
        try {
            await logout();
            navigateTo('LOGIN', {}, { reason: 'teacher_logout', replace: true, userInitiated: true });
        } catch (logoutError) {
            console.error('Logout error:', logoutError);
        }
    }, [logout, navigateTo]);

    const handleOpenDetail = useCallback((hw: HomeworkAssignment) => {
        const homeworkId = hw.id;
        if (isBookHomeworkCompatibilityProjection(hw)) {
            trackAction('bookHomeworkTeacherDetailOpened', {
                homeworkId,
                source: 'teacher_homework_list',
            });
        }
        navigateTo('TEACHER_HOMEWORK_DETAIL', { homeworkId }, {
            userInitiated: true,
            reason: 'teacher_open_homework_detail',
            state: createTeacherOriginState(buildOriginState()),
        });
    }, [buildOriginState, navigateTo, trackAction]);

    const handleOpenStudentHistory = useCallback((student: InspectedStudentTarget) => {
        navigateTo('TEACHER_STUDENT_HISTORY', { studentId: student.studentId }, {
            userInitiated: true,
            reason: 'teacher_homework_student_history',
            state: createTeacherOriginState(buildOriginState()),
        });
    }, [buildOriginState, navigateTo]);

    const createHomeworkIntent = useMemo<HomeworkAssignmentIntent | null>(
        () => (showCreateModal ? { kind: 'browse', initialFilter: 'all' } : null),
        [showCreateModal],
    );

    const handleCreateFinish = useCallback((result: HomeworkAssignmentResult) => {
        setShowCreateModal(false);
        if (result.status === 'committed') {
            void refreshAll();
        }
    }, [refreshAll]);

    // ── Assignment-level mutations ─────────────────────────────────────────
    const handleExtendHomeworkConfirm = useCallback(async (newDeadline: number) => {
        if (!extendHomeworkTarget || isBookHomeworkCompatibilityProjection(extendHomeworkTarget)) return;
        setBusyAction(true);
        try {
            const newDate = new Date(newDeadline);
            await extendDeadline(extendHomeworkTarget.id, newDate);
            await clearSubsumedOverrides(extendHomeworkTarget.id, newDeadline);
            toast.success(`Extended deadline for "${extendHomeworkTarget.title || extendHomeworkTarget.materialTitle}".`);
            setExtendHomeworkTarget(null);
            await refreshAll();
        } catch (err) {
            console.error('[ExtendHomework] Failed:', err);
            toast.error('Failed to extend homework deadline.');
        } finally {
            setBusyAction(false);
        }
    }, [extendHomeworkTarget, refreshAll]);

    const handleDuplicateHomework = useCallback(async (hw: HomeworkAssignment) => {
        if (isBookHomeworkCompatibilityProjection(hw)) return;
        try {
            await duplicateHomework(hw.id, {});
            toast.success(`Duplicated "${hw.title || hw.materialTitle}".`);
            await refreshAll();
        } catch (err) {
            console.error('[DuplicateHomework] Failed:', err);
            toast.error('Failed to duplicate homework.');
        }
    }, [refreshAll]);

    const handleArchiveConfirm = useCallback(async () => {
        if (!archiveTarget || isBookHomeworkCompatibilityProjection(archiveTarget)) return;
        setBusyAction(true);
        try {
            await archiveHomework(archiveTarget.id);
            trackAction('archiveHomework', { homeworkId: archiveTarget.id });
            toast.warning(`Archived "${archiveTarget.title || archiveTarget.materialTitle}". You can restore it for 30 days.`);
            setArchiveTarget(null);
            await refreshAll();
        } catch (err) {
            console.error('[ArchiveHomework] Failed:', err);
            toast.error('Failed to archive homework.');
        } finally {
            setBusyAction(false);
        }
    }, [archiveTarget, refreshAll, trackAction]);

    const handleRestoreHomework = useCallback(async (hw: HomeworkAssignment) => {
        if (isBookHomeworkCompatibilityProjection(hw)) return;
        try {
            await restoreHomework(hw.id);
            toast.success(`Restored "${hw.title || hw.materialTitle}" as draft.`);
            await refreshAll();
        } catch (err) {
            console.error('[RestoreHomework] Failed:', err);
            toast.error(err instanceof Error ? err.message : 'Failed to restore homework.');
        }
    }, [refreshAll]);

    const handlePermanentDeleteConfirm = useCallback(async () => {
        if (!permanentDeleteTarget || isBookHomeworkCompatibilityProjection(permanentDeleteTarget)) return;
        setBusyAction(true);
        try {
            await permanentlyDeleteHomework(permanentDeleteTarget.id);
            toast.success(`Permanently deleted "${permanentDeleteTarget.title || permanentDeleteTarget.materialTitle}".`);
            setPermanentDeleteTarget(null);
            await refreshAll();
        } catch (err) {
            console.error('[PermanentDelete] Failed:', err);
            toast.error('Failed to permanently delete homework.');
        } finally {
            setBusyAction(false);
        }
    }, [permanentDeleteTarget, refreshAll]);

    // ── Quick Remind Unsubmitted (Today & This Week) ───────────────────────
    const resolveEligibleReminderStudents = useCallback(async (hw: HomeworkAssignment): Promise<string[]> => {
        let studentIds: string[] = [];
        if (hw.target.type === 'class') {
            const cached = dayHydration.rosterIdsByClassId.get(hw.target.classId);
            if (cached && cached.length > 0) {
                studentIds = [...cached];
            } else {
                const snap = await get(ref(database, `classes/${hw.target.classId}/students`));
                if (snap.exists()) {
                    const raw = snap.val() as Record<string, { uid?: string; id?: string }>;
                    studentIds = Object.entries(raw).map(([key, val]) => val?.uid || val?.id || key);
                }
            }
        } else if (hw.target.type === 'students' || hw.target.type === 'group') {
            studentIds = [...hw.target.studentIds];
        }

        const submissions = dayHydration.submissionsByHomeworkId.get(hw.id)
            ?? await getHomeworkSubmissions(hw.id);
        const submittedSet = new Set<string>(
            submissions
                .filter((sub) => sub.status === 'submitted' || sub.status === 'graded')
                .map((sub) => sub.studentId),
        );

        const now = Date.now();
        return studentIds.filter((studentId) => {
            if (isStudentExemptedFromHomework(hw, studentId)) return false;
            if (submittedSet.has(studentId)) return false;
            const override = getStudentOverride(hw, studentId);
            if ((override.reminderCount ?? 0) >= 3) return false;
            if (override.lastRemindedAt && now - override.lastRemindedAt < DAY_IN_MS) return false;
            return true;
        });
    }, [dayHydration]);

    const handleQuickRemindHomework = useCallback(async (hw: HomeworkAssignment) => {
        if (!user?.uid || isBookHomeworkCompatibilityProjection(hw)) return;
        if (!import.meta.env.VITE_HOMEWORK_NOTIFICATION_URL?.trim()) {
            toast.error('Reminder delivery is unavailable. No reminder requests were recorded.');
            return;
        }

        setRemindingHomeworkId(hw.id);
        try {
            const eligible = await resolveEligibleReminderStudents(hw);

            if (eligible.length === 0) {
                toast.info('No students are eligible for a reminder right now (submitted, cooldown, or limit reached).');
                return;
            }

            let sent = 0;
            let failed = 0;
            let unknown = 0;
            let attempted = 0;

            for (const studentId of eligible.slice(0, 20)) {
                attempted += 1;
                try {
                    const eventId = crypto.randomUUID();
                    await recordManualHomeworkReminder(hw.id, studentId, user.uid, eventId, Date.now());
                    const delivery = await notifyCommittedEvent({ eventKind: 'homework-reminder', eventId });
                    if (delivery.status === 'written') {
                        sent += 1;
                    } else {
                        if (delivery.status === 'unknown') unknown += 1;
                        else failed += 1;
                        break;
                    }
                } catch {
                    failed += 1;
                    break;
                }
            }

            const parts = [`${sent} reminder${sent === 1 ? '' : 's'} sent.`];
            if (failed > 0) parts.push(`${failed} failed.`);
            if (unknown > 0) parts.push(`${unknown} unconfirmed.`);
            if (eligible.length > attempted) parts.push(`${eligible.length - attempted} not attempted.`);

            if (failed > 0 || unknown > 0 || eligible.length > attempted) {
                toast.warning(parts.join(' '));
            } else {
                toast.success(parts.join(' '));
            }
            dayHydration.invalidateHomework(hw.id);
            await refetch();
        } catch (err) {
            console.error('[QuickRemind] Failed:', err);
            toast.error('Failed to send reminders.');
        } finally {
            setRemindingHomeworkId(null);
        }
    }, [dayHydration, refetch, resolveEligibleReminderStudents, user?.uid]);

    const handleBatchRemindHomework = useCallback(async (targets: readonly HomeworkAssignment[]) => {
        const legacyTargets = targets.filter((hw) => !isBookHomeworkCompatibilityProjection(hw));
        if (!user?.uid || legacyTargets.length === 0) return;
        if (!import.meta.env.VITE_HOMEWORK_NOTIFICATION_URL?.trim()) {
            toast.error('Reminder delivery is unavailable. No reminder requests were recorded.');
            return;
        }

        setBatchReminding(true);
        try {
            let sent = 0;
            let failed = 0;
            let unknown = 0;
            let totalEligible = 0;
            let totalAttempted = 0;
            let halted = false;
            const touchedIds: string[] = [];

            for (const hw of legacyTargets) {
                const eligible = await resolveEligibleReminderStudents(hw);
                totalEligible += eligible.length;
                if (eligible.length === 0 || halted) continue;

                let attemptedForHw = 0;
                for (const studentId of eligible.slice(0, 20)) {
                    totalAttempted += 1;
                    attemptedForHw += 1;
                    try {
                        const eventId = crypto.randomUUID();
                        await recordManualHomeworkReminder(hw.id, studentId, user.uid, eventId, Date.now());
                        const delivery = await notifyCommittedEvent({ eventKind: 'homework-reminder', eventId });
                        if (delivery.status === 'written') {
                            sent += 1;
                        } else {
                            if (delivery.status === 'unknown') unknown += 1;
                            else failed += 1;
                            halted = true;
                            break;
                        }
                    } catch {
                        failed += 1;
                        halted = true;
                        break;
                    }
                }
                if (attemptedForHw > 0) {
                    touchedIds.push(hw.id);
                }
            }

            if (totalEligible === 0) {
                toast.info('No students are eligible for a reminder right now (submitted, cooldown, or limit reached).');
                return;
            }

            const notAttempted = Math.max(0, totalEligible - totalAttempted);
            const parts = [`${sent} reminder${sent === 1 ? '' : 's'} sent.`];
            if (failed > 0) parts.push(`${failed} failed.`);
            if (unknown > 0) parts.push(`${unknown} unconfirmed.`);
            if (notAttempted > 0) parts.push(`${notAttempted} not attempted.`);

            if (failed > 0 || unknown > 0 || notAttempted > 0) {
                toast.warning(parts.join(' '));
            } else {
                toast.success(parts.join(' '));
            }
            for (const id of touchedIds) {
                dayHydration.invalidateHomework(id);
            }
            await refetch();
        } catch (err) {
            console.error('[BatchRemind] Failed:', err);
            toast.error('Failed to send reminders.');
        } finally {
            setBatchReminding(false);
        }
    }, [dayHydration, refetch, resolveEligibleReminderStudents, user?.uid]);

    const handleTodayBatchExtend = useCallback((targets: readonly HomeworkAssignment[]) => {
        const ids = targets
            .filter((hw) => !isBookHomeworkCompatibilityProjection(hw))
            .map((hw) => hw.id);
        if (ids.length === 0) return;
        setBulkExtendOverrideIds(ids);
        setShowBulkExtendModal(true);
    }, []);

    // ── Bulk actions (All Homework & Today multi-select) ───────────────────
    const handleBulkExtendConfirm = useCallback(async (params: {
        mode: 'absolute' | 'relative';
        absoluteDate?: number;
        relativeHours?: number;
    }) => {
        if (effectiveBulkExtendIds.length === 0) return;
        const usedOverride = Boolean(bulkExtendOverrideIds);
        try {
            const result = await bulkExtendDeadlines({
                homeworkIds: effectiveBulkExtendIds,
                ...(params.mode === 'absolute' && params.absoluteDate
                    ? { newDueDate: new Date(params.absoluteDate) }
                    : {}),
                ...(params.mode === 'relative' && params.relativeHours
                    ? { extendByHours: params.relativeHours }
                    : {}),
            });
            setShowBulkExtendModal(false);
            setBulkExtendOverrideIds(null);
            if (!usedOverride) {
                deselectAll();
            }
            await refreshAll();
            if (result.failed > 0) {
                toast.warning(`Extended ${result.success} of ${result.total} deadlines (${result.failed} failed).`);
            } else {
                toast.success(`Extended ${result.success} of ${result.total} deadlines.`);
            }
        } catch {
            toast.error('Failed to extend selected homework deadlines.');
        }
    }, [bulkExtendOverrideIds, deselectAll, effectiveBulkExtendIds, refreshAll]);

    const handleBulkClose = useCallback(async () => {
        if (selectedLegacyIds.length === 0) return;
        try {
            const result = await bulkCloseHomework({ homeworkIds: selectedLegacyIds });
            deselectAll();
            await refreshAll();
            if (result.failed > 0) {
                toast.warning(`Closed ${result.success} of ${result.total} assignments (${result.failed} failed).`);
            } else {
                toast.success(`Closed ${result.success} assignment${result.success === 1 ? '' : 's'}.`);
            }
        } catch {
            toast.error('Failed to close selected homework.');
        }
    }, [deselectAll, refreshAll, selectedLegacyIds]);

    const handleBulkDuplicate = useCallback(async () => {
        if (selectedLegacyIds.length === 0) return;
        let ok = 0;
        let fail = 0;
        for (const id of selectedLegacyIds) {
            try {
                await duplicateHomework(id, {});
                ok += 1;
            } catch {
                fail += 1;
            }
        }
        deselectAll();
        await refreshAll();
        if (fail > 0) toast.warning(`Duplicated ${ok} assignments (${fail} failed).`);
        else toast.success(`Duplicated ${ok} assignment${ok === 1 ? '' : 's'}.`);
    }, [deselectAll, refreshAll, selectedLegacyIds]);

    const handleBulkArchiveConfirm = useCallback(async () => {
        if (selectedLegacyIds.length === 0) return;
        setBusyAction(true);
        let ok = 0;
        let fail = 0;
        try {
            for (const id of selectedLegacyIds) {
                try {
                    await archiveHomework(id);
                    ok += 1;
                } catch {
                    fail += 1;
                }
            }
            setShowBulkArchiveConfirm(false);
            deselectAll();
            await refreshAll();
            if (fail > 0) toast.warning(`Archived ${ok} assignments (${fail} failed).`);
            else toast.success(`Archived ${ok} assignment${ok === 1 ? '' : 's'}.`);
        } finally {
            setBusyAction(false);
        }
    }, [deselectAll, refreshAll, selectedLegacyIds]);

    const handleClosePastDueConfirm = useCallback(async () => {
        if (!user?.uid) return;
        setBusyAction(true);
        try {
            const result = await closeAllPastDueHomework(user.uid);
            setShowClosePastDueConfirm(false);
            deselectAll();
            await refreshAll();
            if (result.failed > 0) {
                toast.warning(`Closed ${result.success} past-due assignments (${result.failed} failed).`);
            } else {
                toast.success(`Closed ${result.success} past-due assignment${result.success === 1 ? '' : 's'}.`);
            }
        } catch {
            toast.error('Failed to close past-due homework.');
        } finally {
            setBusyAction(false);
        }
    }, [deselectAll, refreshAll, user?.uid]);

    // ── Student-scoped Inspector Actions ───────────────────────────────────
    const handleStudentRemind = useCallback(async (hw: HomeworkAssignment, student: InspectedStudentTarget) => {
        if (!user?.uid) return;
        if (!import.meta.env.VITE_HOMEWORK_NOTIFICATION_URL?.trim()) {
            toast.error('Reminder delivery is unavailable. No reminder request was recorded.');
            return;
        }
        const key = `${hw.id}:${student.studentId}`;
        setRemindingStudentKey(key);
        let recorded = false;
        try {
            const eventId = crypto.randomUUID();
            await recordManualHomeworkReminder(hw.id, student.studentId, user.uid, eventId, Date.now());
            recorded = true;
            const delivery = await notifyCommittedEvent({ eventKind: 'homework-reminder', eventId });
            if (delivery.status === 'written') {
                toast.success(`Reminder sent to ${student.studentName}.`);
            } else if (delivery.status === 'unknown') {
                toast.warning(`Reminder recorded for ${student.studentName}; delivery is unconfirmed.`);
            } else {
                toast.error(`Reminder recorded for ${student.studentName}, but delivery failed.`);
            }
            await refreshAll();
        } catch {
            if (recorded) {
                toast.warning(`Reminder recorded for ${student.studentName}; delivery is unconfirmed.`);
                await refreshAll();
            } else {
                toast.error('Failed to send reminder.');
            }
        } finally {
            setRemindingStudentKey(null);
        }
    }, [refreshAll, user?.uid]);

    const handleStudentExtendConfirm = useCallback(async (newDeadline: number) => {
        if (!studentExtendTarget) return;
        setBusyAction(true);
        try {
            await updateStudentOverride(
                studentExtendTarget.homework.id,
                studentExtendTarget.student.studentId,
                { dueDate: newDeadline },
            );
            toast.success(`Extended personal deadline for ${studentExtendTarget.student.studentName}.`);
            setStudentExtendTarget(null);
            await refreshAll();
        } catch {
            toast.error('Failed to extend personal deadline.');
        } finally {
            setBusyAction(false);
        }
    }, [refreshAll, studentExtendTarget]);

    const handleStudentExemptConfirm = useCallback(async (reason: string) => {
        if (!studentExemptTarget) return;
        setBusyAction(true);
        try {
            const currentlyExempted = isStudentExemptedFromHomework(
                studentExemptTarget.homework,
                studentExemptTarget.student.studentId,
            );
            await updateStudentOverride(
                studentExemptTarget.homework.id,
                studentExemptTarget.student.studentId,
                {
                    exempted: !currentlyExempted,
                    exemptReason: currentlyExempted ? '' : reason,
                },
            );
            toast.success(
                currentlyExempted
                    ? `Removed exemption for ${studentExemptTarget.student.studentName}.`
                    : `${studentExemptTarget.student.studentName} exempted from assignment.`,
            );
            setStudentExemptTarget(null);
            await refreshAll();
        } catch {
            toast.error('Failed to update exemption.');
        } finally {
            setBusyAction(false);
        }
    }, [refreshAll, studentExemptTarget]);

    const handleStudentNoteSave = useCallback(async (note: string) => {
        if (!studentNoteTarget) return;
        setBusyAction(true);
        try {
            await updateStudentOverride(
                studentNoteTarget.homework.id,
                studentNoteTarget.student.studentId,
                { notes: note },
            );
            toast.success('Teacher note saved.');
            setStudentNoteTarget(null);
            await refreshAll();
        } catch {
            toast.error('Failed to save note.');
        } finally {
            setBusyAction(false);
        }
    }, [refreshAll, studentNoteTarget]);

    const handleStudentResetConfirm = useCallback(async () => {
        if (!studentResetTarget) return;
        setBusyAction(true);
        try {
            const result = await resetStudentHomework(
                studentResetTarget.homework.id,
                studentResetTarget.student.studentId,
            );
            if (result.resultCleanupComplete) {
                toast.success(`Reset ${studentResetTarget.student.studentName}'s attempts (${result.submissionsDeleted} removed).`);
            } else {
                toast.warning(`Reset ${result.submissionsDeleted} submission(s), but some linked results could not be removed.`);
            }
            setStudentResetTarget(null);
            await refreshAll();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to reset student homework.');
        } finally {
            setBusyAction(false);
        }
    }, [refreshAll, studentResetTarget]);

    const classTargetCount = useMemo(() => {
        const classIds = new Set<string>();
        for (const hw of homework) {
            if (hw.archived) continue;
            if (hw.target.type === 'class') {
                classIds.add(hw.target.classId);
            }
        }
        return classIds.size;
    }, [homework]);

    const tabItems = useMemo<readonly HomeworkLayerStackTabItem<HomeworkWorkspaceTab>[]>(() => [
        {
            id: 'today',
            label: 'Today & This Week',
            count: todayUrgentCount,
        },
        {
            id: 'all',
            label: 'All Homework',
            count: activeCatalogCount,
        },
        {
            id: 'by_class',
            label: 'By Class',
            count: classTargetCount > 0 ? classTargetCount : undefined,
        },
    ], [activeCatalogCount, classTargetCount, todayUrgentCount]);

    const bulkActions = useMemo<readonly TeacherBulkDockAction[]>(() => {
        const actions: TeacherBulkDockAction[] = [
            { id: 'extend', label: 'Extend', onClick: () => setShowBulkExtendModal(true) },
            { id: 'duplicate', label: 'Duplicate', onClick: () => void handleBulkDuplicate() },
            { id: 'close', label: 'Close', onClick: () => void handleBulkClose() },
            { id: 'archive', label: 'Archive', tone: 'danger', onClick: () => setShowBulkArchiveConfirm(true) },
        ];
        if (pastDueCount > 0) {
            actions.push({
                id: 'close-past-due',
                label: `Close overdue (${pastDueCount})`,
                onClick: () => setShowClosePastDueConfirm(true),
            });
        }
        return actions;
    }, [handleBulkClose, handleBulkDuplicate, pastDueCount]);

    const anyOverlayOpen = Boolean(
        inspectedStudent
        || showCreateModal
        || editingHomework
        || reviewTarget
        || extendHomeworkTarget
        || archiveTarget
        || permanentDeleteTarget
        || showBulkExtendModal
        || showBulkArchiveConfirm
        || showClosePastDueConfirm
        || studentExtendTarget
        || studentExemptTarget
        || studentNoteTarget
        || studentResetTarget,
    );

    const hideFab = anyOverlayOpen || (isMobile && activeTab === 'by_class' && Boolean(selectedClass));

    const handleTabChange = useCallback((nextTab: HomeworkWorkspaceTab) => {
        setActiveTab(nextTab);
        trackAction('filterHomeworkList', { tab: nextTab });
        setBulkExtendOverrideIds(null);
        if (nextTab !== 'all') {
            deselectAll();
        }
        if (nextTab !== 'by_class') {
            setInspectedStudent(null);
        }
    }, [deselectAll, trackAction]);

    return (
        <WorkspaceLedgerLayout
            route="TEACHER_HOMEWORK"
            pageTitle="Homework"
            documentTitle="Homework — LuyenTap Teacher"
            onLogout={handleLogout}
            mainClassName={`hw-workspace-main hw-workspace-main--tab-${activeTab}`}
            inspectorOpen={Boolean(inspectedStudent)}
            tabs={
                <div className="hw-tabs-header-bar">
                    <HomeworkLayerStackTabs
                        items={tabItems}
                        activeId={activeTab}
                        onChange={handleTabChange}
                        ariaLabel="Homework workspace views"
                    />
                    {!hideFab ? (
                        <button
                            type="button"
                            className="hw-ws-btn hw-ws-btn--primary hw-assign-cta"
                            onClick={() => setShowCreateModal(true)}
                        >
                            <IconPlus size={15} stroke={2} aria-hidden="true" />
                            <span>Assign Homework</span>
                        </button>
                    ) : null}
                </div>
            }
            selectionDock={
                activeTab === 'all' ? (
                    <TeacherBulkDock
                        selectedCount={selectedLegacyIds.length}
                        itemLabelSingular="assignment"
                        itemLabelPlural="assignments"
                        actions={bulkActions}
                        onClear={deselectAll}
                        ariaLabel="Selected homework bulk actions"
                    />
                ) : null
            }
            inspector={
                <StudentHomeworkInspector
                    student={inspectedStudent}
                    allHomework={homework}
                    remindingKey={remindingStudentKey}
                    onClose={() => setInspectedStudent(null)}
                    onOpenFullHistory={handleOpenStudentHistory}
                    onOpenDetail={handleOpenDetail}
                    onReviewResult={setReviewTarget}
                    onRemindStudent={handleStudentRemind}
                    onExtendPersonalDeadline={(hw, student) => setStudentExtendTarget({ homework: hw, student })}
                    onExemptStudent={(hw, student) => setStudentExemptTarget({ homework: hw, student })}
                    onEditNote={(hw, student) => setStudentNoteTarget({ homework: hw, student })}
                    onResetStudent={(hw, student) => setStudentResetTarget({ homework: hw, student })}
                />
            }
        >
            {loading ? (
                <TeacherStateBlock
                    variant="loading"
                    title="Loading homework workspace..."
                    detail="Fetching your assignments and schedule."
                />
            ) : error ? (
                <TeacherStateBlock
                    variant="error"
                    title="Could not load homework"
                    detail={error}
                    actionLabel="Retry"
                    onAction={() => void refreshAll()}
                />
            ) : (
                <>
                    {activeTab === 'today' ? (
                        <TodayCalendarWorkspace
                            assignments={homework}
                            selectedDayKey={selectedDayKey}
                            todayDayKey={todayDayKey}
                            metricsByHomeworkId={dayHydration.metricsByHomeworkId}
                            hydratingIds={dayHydration.hydratingIds}
                            remindingHomeworkId={remindingHomeworkId}
                            batchReminding={batchReminding}
                            onSelectDay={setSelectedDayKey}
                            onOpenDetail={handleOpenDetail}
                            onQuickExtend={setExtendHomeworkTarget}
                            onQuickRemind={(hw) => void handleQuickRemindHomework(hw)}
                            onBatchExtend={handleTodayBatchExtend}
                            onBatchRemind={(items) => void handleBatchRemindHomework(items)}
                            onCreateHomework={() => setShowCreateModal(true)}
                        />
                    ) : null}

                    {activeTab === 'all' ? (
                        <AllHomeworkLedger
                            items={catalogItems}
                            searchInput={searchInput}
                            grouping={grouping}
                            filters={filters}
                            availableTags={homeworkTags}
                            metricsByHomeworkId={dayHydration.metricsByHomeworkId}
                            selectedIds={selected}
                            hasMore={hasMore}
                            onSearchInputChange={setSearchInput}
                            onGroupingChange={setGrouping}
                            onFiltersChange={setFilters}
                            onToggleSelect={(id) => {
                                if (legacyHomeworkIdSet.has(id)) toggle(id);
                            }}
                            onOpenDetail={handleOpenDetail}
                            onEdit={setEditingHomework}
                            onExtend={setExtendHomeworkTarget}
                            onDuplicate={(hw) => void handleDuplicateHomework(hw)}
                            onArchive={setArchiveTarget}
                            onRestore={(hw) => void handleRestoreHomework(hw)}
                            onPermanentDelete={setPermanentDeleteTarget}
                            onLoadMore={loadMore}
                            onCreateHomework={() => setShowCreateModal(true)}
                        />
                    ) : null}

                    {activeTab === 'by_class' ? (
                        <ByClassStudentWorkspace
                            assignments={homework}
                            selectedClass={selectedClass}
                            inspectedStudentId={inspectedStudent?.studentId ?? null}
                            metricsByHomeworkId={dayHydration.metricsByHomeworkId}
                            onSelectClass={(next) => {
                                setSelectedClass(next);
                                setInspectedStudent(null);
                            }}
                            onSelectStudent={setInspectedStudent}
                            onOpenDetail={handleOpenDetail}
                            onCreateHomework={() => setShowCreateModal(true)}
                        />
                    ) : null}
                </>
            )}

            {/* Assignment Creation Flow (preserves existing wizard logic) */}
            <HomeworkAssignmentFlow
                intent={createHomeworkIntent}
                onFinish={handleCreateFinish}
            />

            {/* Assignment Edit Modal */}
            <HomeworkEditModal
                isOpen={Boolean(editingHomework)}
                homework={editingHomework}
                onClose={() => setEditingHomework(null)}
                onSuccess={refreshAll}
            />

            {/* Single Assignment Extend Dialog */}
            <DeadlineExtendDialog
                open={Boolean(extendHomeworkTarget)}
                title="Extend homework deadline"
                subtitle={extendHomeworkTarget?.title || extendHomeworkTarget?.materialTitle || ''}
                currentDeadline={extendHomeworkTarget?.scheduling.dueDate ?? Date.now()}
                requireAfterCurrent
                busy={busyAction}
                onCancel={() => setExtendHomeworkTarget(null)}
                onConfirm={handleExtendHomeworkConfirm}
            />

            {/* Bulk Extend Modal */}
            <BulkExtendModal
                isOpen={showBulkExtendModal}
                selectedCount={effectiveBulkExtendIds.length}
                onClose={() => {
                    setShowBulkExtendModal(false);
                    setBulkExtendOverrideIds(null);
                }}
                onConfirm={handleBulkExtendConfirm}
            />

            {/* Native Confirmation Dialogs */}
            <TeacherConfirmDialog
                open={Boolean(archiveTarget)}
                title="Archive homework?"
                message={`Move "${archiveTarget?.title || archiveTarget?.materialTitle || 'this homework'}" to archived recovery? You can restore it for 30 days.`}
                confirmLabel="Archive"
                tone="danger"
                busy={busyAction}
                onCancel={() => setArchiveTarget(null)}
                onConfirm={handleArchiveConfirm}
            />

            <TeacherConfirmDialog
                open={showBulkArchiveConfirm}
                title={`Archive ${selectedLegacyIds.length} assignment${selectedLegacyIds.length === 1 ? '' : 's'}?`}
                message="Selected assignments will move to archived recovery and can be restored for 30 days."
                confirmLabel="Archive selected"
                tone="danger"
                busy={busyAction}
                onCancel={() => setShowBulkArchiveConfirm(false)}
                onConfirm={handleBulkArchiveConfirm}
            />

            <TeacherConfirmDialog
                open={Boolean(permanentDeleteTarget)}
                title="Delete homework forever?"
                message={`Permanently delete "${permanentDeleteTarget?.title || permanentDeleteTarget?.materialTitle || 'this homework'}"? This cannot be undone.`}
                confirmLabel="Delete forever"
                tone="danger"
                busy={busyAction}
                onCancel={() => setPermanentDeleteTarget(null)}
                onConfirm={handlePermanentDeleteConfirm}
            />

            <TeacherConfirmDialog
                open={showClosePastDueConfirm}
                title={`Close ${pastDueCount} overdue assignment${pastDueCount === 1 ? '' : 's'}?`}
                message="Closed assignments stop accepting new student submissions."
                confirmLabel="Close overdue"
                busy={busyAction}
                onCancel={() => setShowClosePastDueConfirm(false)}
                onConfirm={handleClosePastDueConfirm}
            />

            {/* Student-Scoped Inspector Dialogs */}
            <DeadlineExtendDialog
                open={Boolean(studentExtendTarget)}
                title={`Extend deadline for ${studentExtendTarget?.student.studentName ?? ''}`}
                subtitle={studentExtendTarget?.homework.title || studentExtendTarget?.homework.materialTitle || ''}
                currentDeadline={
                    studentExtendTarget
                        ? getEffectiveHomeworkDueDate(
                            studentExtendTarget.homework,
                            studentExtendTarget.student.studentId,
                        )
                        : Date.now()
                }
                busy={busyAction}
                onCancel={() => setStudentExtendTarget(null)}
                onConfirm={handleStudentExtendConfirm}
            />

            <StudentExemptDialog
                open={Boolean(studentExemptTarget)}
                studentName={studentExemptTarget?.student.studentName ?? ''}
                homeworkTitle={studentExemptTarget?.homework.title || studentExemptTarget?.homework.materialTitle || ''}
                currentlyExempted={
                    studentExemptTarget
                        ? isStudentExemptedFromHomework(
                            studentExemptTarget.homework,
                            studentExemptTarget.student.studentId,
                        )
                        : false
                }
                busy={busyAction}
                onCancel={() => setStudentExemptTarget(null)}
                onConfirm={handleStudentExemptConfirm}
            />

            <StudentNoteDialog
                open={Boolean(studentNoteTarget)}
                studentName={studentNoteTarget?.student.studentName ?? ''}
                homeworkTitle={studentNoteTarget?.homework.title || studentNoteTarget?.homework.materialTitle || ''}
                initialNote={
                    studentNoteTarget
                        ? getStudentOverride(
                            studentNoteTarget.homework,
                            studentNoteTarget.student.studentId,
                        ).notes ?? ''
                        : ''
                }
                busy={busyAction}
                onCancel={() => setStudentNoteTarget(null)}
                onSave={handleStudentNoteSave}
            />

            <TeacherConfirmDialog
                open={Boolean(studentResetTarget)}
                title={`Reset ${studentResetTarget?.student.studentName ?? 'student'}'s attempts?`}
                message={`This deletes all submissions and linked results for "${studentResetTarget?.homework.title || studentResetTarget?.homework.materialTitle || 'this assignment'}" so the student can retake it.`}
                confirmLabel="Reset attempts"
                tone="danger"
                busy={busyAction}
                onCancel={() => setStudentResetTarget(null)}
                onConfirm={handleStudentResetConfirm}
            />

            {/* Rebuilt Teacher ResultDetailModal (PRD-0040 compliant in-place shell) */}
            <ResultDetailModal
                opened={Boolean(reviewTarget)}
                onClose={() => setReviewTarget(null)}
                resultId={reviewTarget?.resultId ?? ''}
                studentName={reviewTarget?.studentName}
                homeworkTitle={reviewTarget?.homeworkTitle}
                originState={buildOriginState()}
            />
        </WorkspaceLedgerLayout>
    );
}

export default TeacherHomeworkListPage;
