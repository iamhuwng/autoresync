import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    IconAlertCircle,
    IconArchiveOff,
    IconBook2,
    IconCalendarEvent,
    IconCalendarPlus,
    IconClipboardList,
    IconCopy,
    IconFileText,
    IconPlus,
    IconRepeat,
    IconSettings,
    IconUsers,
} from '@tabler/icons-react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useHomeworkList } from '../hooks/useHomeworkList';
import { useClipboard } from '../core/platform/hooks/useClipboard';
import {
    classManager,
    approveClassStudent,
    rejectClassStudent,
    removeStudentFromClass,
} from '../services/classManager';
import {
    getLinkedCourses,
    unlinkCourseFromClass,
    syncCourseWithOriginal,
} from '../services/enrollmentManager';
import { getCourse } from '../services/courseManager';
import { getUserById } from '../services/userService';
import {
    detectSyncUpdates,
    applySyncMaterials,
    applySyncNewModule,
} from '../services/courseSyncService';
import { isTeacherScheduleWorkerConfigured } from '../services/teacherSchedule.service';
import {
    createOperationId,
    getClassAttendance,
    isClassScheduleWorkerError,
    runClassLifecycle,
} from '../services/classScheduleAttendance.service';
import { diffVietnamDays, vietnamDateKeyFromMs } from '../services/teacherSchedule.domain';
import { LinkCourseModal } from '../components/course/LinkCourseModal';
import { ExtendCourseModal } from '../components/course/ExtendCourseModal';
import { CourseCreateModal } from '../components/course/CourseCreateModal';
import {
    HomeworkAssignmentFlow,
    type HomeworkAssignmentIntent,
    type HomeworkAssignmentResult,
} from '../components/homework';
import {
    RecordDetailLayout,
    TeacherUnderlineTabs,
    TeacherStateBlock,
    TeacherConfirmDialog,
    buildOriginBackLabel,
    createTeacherOriginState,
    readTeacherOriginState,
    toast,
    type TeacherBreadcrumbItem,
    type TeacherUnderlineTabItem,
} from '../components/teacher-ui';
import { FEATURE_IDS } from '../config/featureRegistry';
import {
    getEffectiveClassStatus,
    type ClassSession,
    type ClassStatus,
    type ClassStudent,
} from '../types/class.types';
import type { Course } from '../types/course.types';
import type { AttendanceClassLedger } from '../types/classAttendance.types';
import type { HomeworkTarget } from '../types/homework.types';
import {
    classStatusLabel,
    classStatusTone,
    formatClassTermRange,
    formatVietnamDate,
    formatVietnamDateKey,
} from './teacher-classes/classPresentation';
import { ClassRosterTab } from './teacher-classes/ClassRosterTab';
import { ClassCoursesTab, type LinkedCourseItem } from './teacher-classes/ClassCoursesTab';
import {
    ClassHomeworkTab,
    type ClassHomeworkAssignLessonContext,
} from './teacher-classes/ClassHomeworkTab';
import { buildLessonHomeworkTags } from './teacher-classes/classHomeworkLessons';
import { ClassTestsTab } from './teacher-classes/ClassTestsTab';
import { ClassSettingsTab } from './teacher-classes/ClassSettingsTab';
import {
    ClassScheduleAttendanceTab,
    type ScheduleSubView,
} from './teacher-classes/ClassScheduleAttendanceTab';
import { ExtendClassTermDialog } from './teacher-classes/ExtendClassTermDialog';
import { ReuseClassDialog } from './teacher-classes/ReuseClassDialog';
import './teacher-classes/TeacherClasses.css';

type DetailTab = 'students' | 'schedule' | 'courses' | 'homework' | 'assignments' | 'settings';

type ConfirmRequest =
    | { readonly kind: 'reject'; readonly student: ClassStudent }
    | { readonly kind: 'remove'; readonly student: ClassStudent }
    | { readonly kind: 'unlink'; readonly item: LinkedCourseItem }
    | { readonly kind: 'pause' | 'resume' | 'archive' | 'restore' | 'delete' };

type PendingDirtyExit =
    | { readonly kind: 'tab'; readonly nextTab: DetailTab }
    | { readonly kind: 'subview'; readonly nextView: ScheduleSubView }
    | { readonly kind: 'occurrence'; readonly nextOccurrenceId: string | null }
    | { readonly kind: 'navigate'; readonly run: () => void }
    | { readonly kind: 'shell_guard'; readonly resolve: (allow: boolean) => void };

const VALID_DETAIL_TABS: readonly DetailTab[] = [
    'students',
    'schedule',
    'courses',
    'homework',
    'assignments',
    'settings',
];
const VALID_SCHEDULE_VIEWS: readonly ScheduleSubView[] = ['roll-call', 'timetable', 'attendance'];

function parseDetailTab(tab?: string | null): DetailTab {
    return VALID_DETAIL_TABS.includes(tab as DetailTab) ? (tab as DetailTab) : 'students';
}

function parseScheduleView(view?: string | null): ScheduleSubView {
    return VALID_SCHEDULE_VIEWS.includes(view as ScheduleSubView)
        ? (view as ScheduleSubView)
        : 'roll-call';
}

const TeacherClassDetailPage: React.FC = () => {
    const { classId } = useParams<{ classId: string }>();
    const location = useLocation();
    const [searchParams, setSearchParams] = useSearchParams();
    const originState = useMemo(() => readTeacherOriginState(location.state), [location.state]);

    const { user, profile, loading: authLoading } = useAuth();
    const { navigateTo } = useNavigation('teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.classes);
    const { writeText } = useClipboard();

    const workerConfigured = isTeacherScheduleWorkerConfigured();

    const classReqIdRef = useRef(0);
    const coursesReqIdRef = useRef(0);
    const attendanceReqIdRef = useRef(0);
    const attendanceLoadedKeyRef = useRef<string | null>(null);
    const avatarGenRef = useRef(0);
    const fetchedAvatarUidsRef = useRef<Set<string>>(new Set());

    const [classData, setClassData] = useState<ClassSession | null>(null);
    const [classAttendanceLedger, setClassAttendanceLedger] = useState<AttendanceClassLedger | null>(null);
    const [loadingAttendanceLedger, setLoadingAttendanceLedger] = useState(false);
    const [studentAvatarUrls, setStudentAvatarUrls] = useState<Record<string, string | null>>({});
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [notFound, setNotFound] = useState(false);
    const [accessDenied, setAccessDenied] = useState(false);

    const urlTab = searchParams.get('tab');
    const urlView = searchParams.get('view');
    const urlOccurrence = searchParams.get('occurrence');

    const [activeTab, setActiveTab] = useState<DetailTab>(() =>
        parseDetailTab(urlTab ?? originState?.tab),
    );
    const [scheduleView, setScheduleView] = useState<ScheduleSubView>(() =>
        parseScheduleView(urlView ?? originState?.view),
    );
    const [selectedOccurrenceId, setSelectedOccurrenceId] = useState<string | null>(
        () => urlOccurrence ?? originState?.occurrence ?? null,
    );

    const [linkedCourses, setLinkedCourses] = useState<LinkedCourseItem[]>([]);
    const [loadingCourses, setLoadingCourses] = useState(false);
    const [coursesError, setCoursesError] = useState<string | null>(null);
    const [expandedCourseId, setExpandedCourseId] = useState<string | null>(null);

    const [showLinkModal, setShowLinkModal] = useState(false);
    const [extendModalOpen, setExtendModalOpen] = useState(false);
    const [selectedLinkForExtend, setSelectedLinkForExtend] = useState<string | null>(null);
    const [courseToEditDetails, setCourseToEditDetails] = useState<Course | null>(null);
    const [isEditDetailsModalOpen, setIsEditDetailsModalOpen] = useState(false);
    const [showHomeworkCreateModal, setShowHomeworkCreateModal] = useState(false);
    const [homeworkAssignLesson, setHomeworkAssignLesson] = useState<ClassHomeworkAssignLessonContext | null>(null);
    const [showExtendTermDialog, setShowExtendTermDialog] = useState(false);
    const [showReuseDialog, setShowReuseDialog] = useState(false);

    const [approvingStudentId, setApprovingStudentId] = useState<string | null>(null);
    const [rejectingStudentId, setRejectingStudentId] = useState<string | null>(null);
    const [removingStudentId, setRemovingStudentId] = useState<string | null>(null);
    const [syncingCourseId, setSyncingCourseId] = useState<string | null>(null);
    const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
    const [confirmBusy, setConfirmBusy] = useState(false);
    const [lifecycleConflictMessage, setLifecycleConflictMessage] = useState<string | null>(null);

    // Full 5-exit dirty roll-call guard state
    const [isRollCallDirty, setIsRollCallDirty] = useState(false);
    const isRollCallDirtyRef = useRef(false);
    const [resetDraftToken, setResetDraftToken] = useState(0);
    const [pendingDirtyExit, setPendingDirtyExit] = useState<PendingDirtyExit | null>(null);

    const handleDirtyChange = useCallback((dirty: boolean) => {
        isRollCallDirtyRef.current = dirty;
        setIsRollCallDirty(dirty);
    }, []);

    // Exit 5: Browser tab close / reload guard
    useEffect(() => {
        if (!isRollCallDirty) return undefined;
        const handleBeforeUnload = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = '';
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload);
        };
    }, [isRollCallDirty]);

    // Sync local tab/view/occurrence state when URL query params change externally (e.g. deep-links)
    useEffect(() => {
        if (urlTab && VALID_DETAIL_TABS.includes(urlTab as DetailTab)) {
            setActiveTab(urlTab as DetailTab);
        }
        if (urlView && VALID_SCHEDULE_VIEWS.includes(urlView as ScheduleSubView)) {
            setScheduleView(urlView as ScheduleSubView);
        }
        if (urlOccurrence !== null) {
            setSelectedOccurrenceId(urlOccurrence || null);
        }
    }, [urlOccurrence, urlTab, urlView]);

    const syncUrlParams = useCallback(
        (nextTab: DetailTab, nextView: ScheduleSubView, nextOccurrence: string | null) => {
            const next = new URLSearchParams();
            if (nextTab !== 'students') {
                next.set('tab', nextTab);
            }
            if (nextTab === 'schedule') {
                next.set('view', nextView);
                if (nextOccurrence) {
                    next.set('occurrence', nextOccurrence);
                }
            }
            setSearchParams(next, { replace: true });
        },
        [setSearchParams],
    );

    const homeworkTargetClassId =
        activeTab === 'students' || activeTab === 'homework' ? classId : undefined;
    const {
        filteredHomework: classHomework,
        loading: homeworkLoading,
        error: homeworkError,
        refetch: refetchHomework,
        statusCounts: homeworkStatusCounts,
    } = useHomeworkList({
        classId: homeworkTargetClassId,
        autoRefresh: activeTab === 'homework',
        excludeArchived: true,
        excludeClosed: false,
        pageSize: 200,
    });

    const loadClassAttendanceLedger = useCallback(
        async (targetClassId: string, force = false) => {
            if (!workerConfigured || !targetClassId) return;
            if (!force && attendanceLoadedKeyRef.current === targetClassId) return;
            const reqId = ++attendanceReqIdRef.current;
            setLoadingAttendanceLedger(true);
            try {
                const ledger = await getClassAttendance(targetClassId);
                if (reqId !== attendanceReqIdRef.current) return;
                attendanceLoadedKeyRef.current = targetClassId;
                setClassAttendanceLedger(ledger);
            } catch (error) {
                console.warn('Could not load class attendance/lesson schedule context:', error);
                if (reqId !== attendanceReqIdRef.current) return;
                setClassAttendanceLedger(null);
            } finally {
                if (reqId === attendanceReqIdRef.current) {
                    setLoadingAttendanceLedger(false);
                }
            }
        },
        [workerConfigured],
    );

    const isSuperAdmin = profile?.role === 'super_admin';

    const canAccessClass = useCallback(
        (data: ClassSession): boolean => {
            if (!user?.uid) return false;
            return data.createdBy === user.uid || isSuperAdmin;
        },
        [isSuperAdmin, user?.uid],
    );

    const loadLinkedCourses = useCallback(async () => {
        if (!classId) return;
        const reqId = ++coursesReqIdRef.current;
        setLoadingCourses(true);
        setCoursesError(null);
        try {
            const links = await getLinkedCourses(classId);
            if (reqId !== coursesReqIdRef.current) return;
            const resolved = await Promise.all(
                links.map(async (link) => {
                    const course = await getCourse(link.courseId);
                    return course ? { link, course } : null;
                }),
            );
            if (reqId !== coursesReqIdRef.current) return;
            setLinkedCourses(resolved.filter((item): item is LinkedCourseItem => item !== null));
        } catch (error) {
            console.error('Error loading linked courses:', error);
            if (reqId !== coursesReqIdRef.current) return;
            setCoursesError('Could not load linked courses.');
        } finally {
            if (reqId === coursesReqIdRef.current) {
                setLoadingCourses(false);
            }
        }
    }, [classId]);

    const loadClassData = useCallback(async () => {
        if (authLoading) return;
        if (!classId) {
            setClassData(null);
            setNotFound(true);
            setLoading(false);
            return;
        }
        if (!user?.uid) {
            setClassData(null);
            setAccessDenied(true);
            setLoading(false);
            return;
        }

        const reqId = ++classReqIdRef.current;
        setLoading(true);
        setLoadError(null);
        setNotFound(false);
        setAccessDenied(false);

        try {
            const data = await classManager.getClass(classId);
            if (reqId !== classReqIdRef.current) return;

            if (!data || data.status === 'deleted') {
                setClassData(null);
                setNotFound(true);
                return;
            }

            if (!canAccessClass(data)) {
                setClassData(null);
                setAccessDenied(true);
                return;
            }

            setClassData(data);
            void loadLinkedCourses();
        } catch (error) {
            console.error('Error loading class:', error);
            if (reqId !== classReqIdRef.current) return;
            setClassData(null);
            setLoadError('Could not load class details.');
        } finally {
            if (reqId === classReqIdRef.current) {
                setLoading(false);
            }
        }
    }, [authLoading, canAccessClass, classId, loadLinkedCourses, user?.uid]);

    // Reset all class-scoped state immediately when route param changes
    useEffect(() => {
        classReqIdRef.current += 1;
        coursesReqIdRef.current += 1;
        attendanceReqIdRef.current += 1;
        attendanceLoadedKeyRef.current = null;
        avatarGenRef.current += 1;
        fetchedAvatarUidsRef.current.clear();
        setClassData(null);
        setClassAttendanceLedger(null);
        setLoadingAttendanceLedger(false);
        setHomeworkAssignLesson(null);
        setStudentAvatarUrls({});
        setLinkedCourses([]);
        setExpandedCourseId(null);
        setCoursesError(null);
        setLoadError(null);
        setNotFound(false);
        setAccessDenied(false);
        setConfirmRequest(null);
        setLifecycleConflictMessage(null);
        setApprovingStudentId(null);
        setRejectingStudentId(null);
        setRemovingStudentId(null);
        setSyncingCourseId(null);
        handleDirtyChange(false);
        setPendingDirtyExit(null);
        setActiveTab(parseDetailTab(searchParams.get('tab') ?? originState?.tab));
        setScheduleView(parseScheduleView(searchParams.get('view') ?? originState?.view));
        setSelectedOccurrenceId(searchParams.get('occurrence') ?? originState?.occurrence ?? null);
        setLoading(Boolean(classId));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [classId]);

    useEffect(() => {
        void loadClassData();
        return () => {
            classReqIdRef.current += 1;
        };
    }, [loadClassData]);

    // Hydrate class attendance + lesson schedule context for Roster Inspector and Lesson-Split Homework
    useEffect(() => {
        if (!workerConfigured || !classData?.id) return;
        if (activeTab !== 'students' && activeTab !== 'homework') return;
        void loadClassAttendanceLedger(classData.id, false);
    }, [activeTab, classData?.id, loadClassAttendanceLedger, workerConfigured]);

    // Subscribe to real-time updates with continuous ownership verification
    useEffect(() => {
        if (!classId || authLoading || !user?.uid) return undefined;

        let active = true;
        const unsubscribe = classManager.subscribeToClass(classId, (data) => {
            if (!active) return;
            if (!data || data.status === 'deleted') {
                setClassData(null);
                setNotFound(true);
                return;
            }
            if (!canAccessClass(data)) {
                setClassData(null);
                setAccessDenied(true);
                return;
            }
            setAccessDenied(false);
            setNotFound(false);
            setClassData(data);
        });

        return () => {
            active = false;
            if (unsubscribe) unsubscribe();
        };
    }, [authLoading, canAccessClass, classId, user?.uid]);

    // Execute deferred tab/view/occurrence/navigation helpers
    const commitTabChange = useCallback(
        (nextTab: DetailTab) => {
            setActiveTab(nextTab);
            syncUrlParams(nextTab, scheduleView, selectedOccurrenceId);
            if (classId) {
                trackAction('switchClassDetailTab', { classId, tab: nextTab });
                if (nextTab === 'homework') {
                    trackAction('viewHomeworkTab', { classId });
                }
            }
        },
        [classId, scheduleView, selectedOccurrenceId, syncUrlParams, trackAction],
    );

    const commitScheduleViewChange = useCallback(
        (nextView: ScheduleSubView) => {
            setScheduleView(nextView);
            syncUrlParams('schedule', nextView, selectedOccurrenceId);
        },
        [selectedOccurrenceId, syncUrlParams],
    );

    const commitOccurrenceChange = useCallback(
        (nextOccurrenceId: string | null) => {
            setSelectedOccurrenceId(nextOccurrenceId);
            syncUrlParams('schedule', scheduleView, nextOccurrenceId);
        },
        [scheduleView, syncUrlParams],
    );

    // Guarded Exit 1: Top-level tab switch
    const handleTabChange = useCallback(
        (nextTab: DetailTab) => {
            if (nextTab === activeTab) return;
            if (isRollCallDirtyRef.current) {
                setPendingDirtyExit({ kind: 'tab', nextTab });
                return;
            }
            commitTabChange(nextTab);
        },
        [activeTab, commitTabChange],
    );

    // Guarded Exit 2: Schedule internal sub-view switch
    const handleRequestScheduleViewChange = useCallback(
        (nextView: ScheduleSubView) => {
            if (nextView === scheduleView) return;
            if (isRollCallDirtyRef.current) {
                setPendingDirtyExit({ kind: 'subview', nextView });
                return;
            }
            commitScheduleViewChange(nextView);
        },
        [commitScheduleViewChange, scheduleView],
    );

    // Guarded Exit 3: Switching selected session occurrence inside Roll-call
    const handleRequestOccurrenceChange = useCallback(
        (nextOccurrenceId: string | null) => {
            if (nextOccurrenceId === selectedOccurrenceId) return;
            if (isRollCallDirtyRef.current) {
                setPendingDirtyExit({ kind: 'occurrence', nextOccurrenceId });
                return;
            }
            commitOccurrenceChange(nextOccurrenceId);
        },
        [commitOccurrenceChange, selectedOccurrenceId],
    );

    // Guarded Exit 4: React Router navigation (Back button, in-page links, and TeacherWorkspaceShell nav/breadcrumbs)
    const runGuardedNavigation = useCallback((run: () => void) => {
        if (isRollCallDirtyRef.current) {
            setPendingDirtyExit({ kind: 'navigate', run });
            return;
        }
        run();
    }, []);

    const shellNavigationGuard = useCallback((): boolean | Promise<boolean> => {
        if (!isRollCallDirtyRef.current) return true;
        return new Promise<boolean>((resolve) => {
            setPendingDirtyExit({ kind: 'shell_guard', resolve });
        });
    }, []);

    const handleCancelDirtyExit = useCallback(() => {
        if (pendingDirtyExit?.kind === 'shell_guard') {
            pendingDirtyExit.resolve(false);
        }
        setPendingDirtyExit(null);
    }, [pendingDirtyExit]);

    const handleConfirmDirtyExit = useCallback(() => {
        const pending = pendingDirtyExit;
        setPendingDirtyExit(null);
        handleDirtyChange(false);
        setResetDraftToken((n) => n + 1);
        if (!pending) return;

        switch (pending.kind) {
            case 'tab':
                commitTabChange(pending.nextTab);
                break;
            case 'subview':
                commitScheduleViewChange(pending.nextView);
                break;
            case 'occurrence':
                commitOccurrenceChange(pending.nextOccurrenceId);
                break;
            case 'navigate':
                pending.run();
                break;
            case 'shell_guard':
                pending.resolve(true);
                break;
        }
    }, [
        commitOccurrenceChange,
        commitScheduleViewChange,
        commitTabChange,
        handleDirtyChange,
        pendingDirtyExit,
    ]);

    const handleBack = useCallback(() => {
        runGuardedNavigation(() => {
            if (originState) {
                navigateTo(originState.originRoute, originState.originParams, {
                    reason: 'teacher_class_detail_return',
                    state: createTeacherOriginState(originState),
                });
                return;
            }
            navigateTo('TEACHER_CLASSES', {}, { reason: 'back_to_classes' });
        });
    }, [navigateTo, originState, runGuardedNavigation]);

    const buildClassOriginState = useCallback(
        (tab: DetailTab) =>
            createTeacherOriginState({
                originRoute: 'TEACHER_CLASS_DETAIL',
                originLabel: classData?.name || 'Class',
                originParams: classId ? { classId } : undefined,
                tab,
            }),
        [classData?.name, classId],
    );

    const handleOpenTimetableForConflict = useCallback(() => {
        setLifecycleConflictMessage(null);
        setActiveTab('schedule');
        setScheduleView('timetable');
        syncUrlParams('schedule', 'timetable', selectedOccurrenceId);
    }, [selectedOccurrenceId, syncUrlParams]);

    const handleCopyClassCode = useCallback(async () => {
        if (!classData?.classCode) return;
        const copied = await writeText(classData.classCode);
        if (copied) {
            trackAction('copyClassCode', { classId: classData.id });
            toast.success(`Copied class code ${classData.classCode}.`);
        } else {
            toast.error('Could not copy class code.');
        }
    }, [classData, trackAction, writeText]);

    const handleApproveStudent = useCallback(
        async (student: ClassStudent) => {
            if (!classId || !user?.uid) return;
            setApprovingStudentId(student.id);
            try {
                const result = await approveClassStudent(classId, student.id, user.uid);
                if (result.success) {
                    trackAction('approveStudent', { classId, studentId: student.id, outcome: 'success' });
                    toast.success(`${student.name} is now an active member of this class.`);
                    void loadClassData();
                } else {
                    trackAction('approveStudent', { classId, studentId: student.id, outcome: 'failure' });
                    toast.error(result.error || 'Could not approve student.');
                }
            } catch (error) {
                console.error('Error approving student:', error);
                trackAction('approveStudent', { classId, studentId: student.id, outcome: 'error' });
                toast.error('An unexpected error occurred while approving the student.');
            } finally {
                setApprovingStudentId(null);
            }
        },
        [classId, loadClassData, trackAction, user?.uid],
    );

    const handleSyncCourse = useCallback(
        async (item: LinkedCourseItem) => {
            if (syncingCourseId) return;
            setSyncingCourseId(item.course.id);
            try {
                const metaResult = await syncCourseWithOriginal(item.link.id);
                if (!metaResult.success) {
                    toast.error(metaResult.error || 'Failed to sync course metadata.');
                    return;
                }

                let materialsAdded = 0;
                let modulesAdded = 0;
                let failedUpdates = 0;
                const syncStatus = await detectSyncUpdates(item.course.id);

                if (syncStatus) {
                    for (const modUpdate of syncStatus.moduleUpdates) {
                        if (modUpdate.pendingMaterials.length > 0) {
                            const materialIds = modUpdate.pendingMaterials.map((mat) => mat.materialId);
                            const result = await applySyncMaterials(
                                item.course.id,
                                modUpdate.copyModuleId,
                                materialIds,
                            );
                            if (result.success) {
                                materialsAdded += result.addedCount;
                            } else {
                                failedUpdates += 1;
                            }
                        }
                    }

                    for (const newMod of syncStatus.newModules) {
                        const result = await applySyncNewModule(item.course.id, newMod.originalModuleId);
                        if (result.success) {
                            modulesAdded += 1;
                        } else {
                            failedUpdates += 1;
                        }
                    }
                }

                const parts: string[] = [];
                if (materialsAdded > 0) {
                    parts.push(`${materialsAdded} ${materialsAdded === 1 ? 'material' : 'materials'}`);
                }
                if (modulesAdded > 0) {
                    parts.push(`${modulesAdded} ${modulesAdded === 1 ? 'module' : 'modules'}`);
                }

                if (failedUpdates > 0 && parts.length > 0) {
                    toast.warning(
                        `Synced ${parts.join(' and ')}, but ${failedUpdates} ${failedUpdates === 1 ? 'update failed' : 'updates failed'}.`,
                    );
                } else if (failedUpdates > 0) {
                    toast.error(
                        `Course sync could not apply ${failedUpdates} pending ${failedUpdates === 1 ? 'update' : 'updates'}.`,
                    );
                } else if (parts.length > 0) {
                    toast.success(`Synced ${parts.join(' and ')} from the original course.`);
                } else {
                    toast.info('Course metadata synced. No new materials or modules to add.');
                }

                await loadLinkedCourses();
            } catch (error) {
                console.error('Error syncing course:', error);
                toast.error('Failed to sync course updates.');
            } finally {
                setSyncingCourseId(null);
            }
        },
        [loadLinkedCourses, syncingCourseId],
    );

    const handleCancelConfirm = useCallback(() => {
        if (confirmBusy || !confirmRequest) return;
        if (classId && confirmRequest.kind === 'remove') {
            trackAction('removeStudent', {
                classId,
                studentId: confirmRequest.student.id,
                outcome: 'cancelled',
            });
        } else if (classId && confirmRequest.kind === 'reject') {
            trackAction('rejectStudent', {
                classId,
                studentId: confirmRequest.student.id,
                outcome: 'cancelled',
            });
        }
        setConfirmRequest(null);
    }, [classId, confirmBusy, confirmRequest, trackAction]);

    const handleCommitConfirm = useCallback(async () => {
        if (!confirmRequest || !classId) return;
        setConfirmBusy(true);

        try {
            if (confirmRequest.kind === 'reject') {
                const { student } = confirmRequest;
                setRejectingStudentId(student.id);
                const result = await rejectClassStudent(classId, student.id);
                setRejectingStudentId(null);
                if (!result.success) {
                    trackAction('rejectStudent', { classId, studentId: student.id, outcome: 'failure' });
                    toast.error(result.error || 'Could not reject join request.');
                    return;
                }
                trackAction('rejectStudent', { classId, studentId: student.id, outcome: 'success' });
                toast.warning(`${student.name}'s join request was rejected.`);
                setConfirmRequest(null);
                void loadClassData();
                return;
            }

            if (confirmRequest.kind === 'remove') {
                const { student } = confirmRequest;
                setRemovingStudentId(student.id);
                const result = await removeStudentFromClass(classId, student.id);
                setRemovingStudentId(null);
                if (!result.success) {
                    trackAction('removeStudent', { classId, studentId: student.id, outcome: 'failure' });
                    toast.error(result.error || 'Could not remove student from class.');
                    return;
                }
                trackAction('removeStudent', { classId, studentId: student.id, outcome: 'success' });
                toast.success(`${student.name} was removed from the class.`);
                setConfirmRequest(null);
                return;
            }

            if (confirmRequest.kind === 'unlink') {
                const { course } = confirmRequest.item;
                const result = await unlinkCourseFromClass(classId, course.id);
                if (!result.success) {
                    toast.error(result.error || 'Failed to unlink course.');
                    return;
                }
                toast.success(`Unlinked "${course.name}" from this class.`);
                setConfirmRequest(null);
                await loadLinkedCourses();
                return;
            }

            // Lifecycle transitions: route term-managed classes through Worker runClassLifecycle
            const isTermManaged = Boolean(classData?.term);
            if (isTermManaged) {
                if (!workerConfigured) {
                    toast.error(
                        'Class lifecycle updates for scheduled classes require the Teacher Schedule Worker to be configured.',
                    );
                    setConfirmRequest(null);
                    return;
                }

                const result = await runClassLifecycle(classId, {
                    operationId: createOperationId('lifecycle'),
                    action: confirmRequest.kind,
                });
                setLifecycleConflictMessage(null);

                if (confirmRequest.kind === 'delete') {
                    trackAction('deleteClass', { classId });
                    toast.success(`Deleted class "${classData?.name || 'Class'}".`);
                    setConfirmRequest(null);
                    navigateTo('TEACHER_CLASSES', {}, { reason: 'class_deleted' });
                    return;
                }

                trackAction(confirmRequest.kind === 'archive' ? 'archiveClass' : 'restoreClass', {
                    classId,
                    nextStatus: result.status,
                });
                if (
                    (confirmRequest.kind === 'resume' || confirmRequest.kind === 'restore')
                    && result.status === 'completed'
                ) {
                    toast.success(`Updated class status to Completed (term ended).`);
                } else {
                    toast.success(`Updated class status to ${classStatusLabel(result.status)}.`);
                }
                setConfirmRequest(null);
                await loadClassData();
                return;
            }

            if (confirmRequest.kind === 'delete') {
                const ok = await classManager.deleteClass(classId);
                if (!ok) {
                    toast.error('Could not delete this class.');
                    return;
                }
                trackAction('deleteClass', { classId });
                toast.success(`Deleted class "${classData?.name || 'Class'}".`);
                setConfirmRequest(null);
                navigateTo('TEACHER_CLASSES', {}, { reason: 'class_deleted' });
                return;
            }

            const nextStatus: ClassStatus =
                confirmRequest.kind === 'pause'
                    ? 'paused'
                    : confirmRequest.kind === 'archive'
                        ? 'archived'
                        : 'active';
            const ok = await classManager.updateClassStatus(classId, nextStatus);
            if (!ok) {
                toast.error('Could not update class status.');
                return;
            }
            trackAction(confirmRequest.kind === 'archive' ? 'archiveClass' : 'restoreClass', {
                classId,
                nextStatus,
            });
            toast.success(`Updated class status to ${classStatusLabel(nextStatus)}.`);
            setConfirmRequest(null);
            await loadClassData();
        } catch (error) {
            console.error('Error executing class detail confirmation:', error);
            if (
                isClassScheduleWorkerError(error)
                && error.code === 'OVERLAP_CONFLICT'
                && (confirmRequest.kind === 'resume' || confirmRequest.kind === 'restore')
            ) {
                setLifecycleConflictMessage(error.message);
                setConfirmRequest(null);
                toast.error(error.message);
                return;
            }
            const message =
                error instanceof Error && error.message
                    ? error.message
                    : 'An unexpected error occurred.';
            toast.error(message);
        } finally {
            setRejectingStudentId(null);
            setRemovingStudentId(null);
            setConfirmBusy(false);
        }
    }, [
        classData?.name,
        classData?.term,
        classId,
        confirmRequest,
        loadClassData,
        loadLinkedCourses,
        navigateTo,
        trackAction,
        workerConfigured,
    ]);

    const homeworkFlowIntent = useMemo<HomeworkAssignmentIntent | null>(() => {
        if (!showHomeworkCreateModal || !classData) return null;
        const target: HomeworkTarget = {
            type: 'class',
            classId: classId || classData.id,
            className: classData.name,
        };
        return {
            kind: 'browse',
            audience: {
                mode: 'preselected',
                target,
                locked: true,
            },
            ...(homeworkAssignLesson
                ? {
                    initialTags: buildLessonHomeworkTags(
                        homeworkAssignLesson.occurrenceId,
                        homeworkAssignLesson.localDate,
                    ),
                    lessonContextLabel: homeworkAssignLesson.label,
                    defaultDueDateMs: homeworkAssignLesson.suggestedDueDateMs,
                }
                : {}),
        };
    }, [classData, classId, homeworkAssignLesson, showHomeworkCreateModal]);

    const handleHomeworkFlowFinish = useCallback(
        (result: HomeworkAssignmentResult) => {
            setShowHomeworkCreateModal(false);
            setHomeworkAssignLesson(null);
            if (result.status === 'committed') {
                void refetchHomework();
            }
        },
        [refetchHomework],
    );

    const handleOpenHomeworkCreate = useCallback(
        (lessonContext?: ClassHomeworkAssignLessonContext) => {
            if (classId) {
                trackAction('openHomeworkCreateModal', {
                    classId,
                    ...(lessonContext ? { lessonOccurrenceId: lessonContext.occurrenceId } : {}),
                });
                trackAction('assignHomework', { classId });
            }
            setHomeworkAssignLesson(lessonContext ?? null);
            setShowHomeworkCreateModal(true);
        },
        [classId, trackAction],
    );

    const studentsList = useMemo(
        () => Object.values(classData?.students || {}),
        [classData?.students],
    );
    const studentAvatarLookupUids = useMemo(
        () =>
            Array.from(
                new Set(
                    studentsList
                        .map((student) => (student.uid || student.id || '').trim())
                        .filter(Boolean),
                ),
            ),
        [studentsList],
    );

    // Hydrate student profile avatar URLs (custom avatarUrl overrides photoURL)
    useEffect(() => {
        if (!classId || !user?.uid || studentAvatarLookupUids.length === 0) return;

        const missingUids = studentAvatarLookupUids.filter(
            (uid) => !fetchedAvatarUidsRef.current.has(uid),
        );
        if (missingUids.length === 0) return;

        missingUids.forEach((uid) => fetchedAvatarUidsRef.current.add(uid));
        const gen = avatarGenRef.current;

        void Promise.all(
            missingUids.map(async (uid) => {
                try {
                    const userProfile = await getUserById(uid);
                    const rawAvatarUrl =
                        (typeof userProfile?.avatarUrl === 'string' && userProfile.avatarUrl.trim()) ||
                        (typeof userProfile?.photoURL === 'string' && userProfile.photoURL.trim()) ||
                        null;
                    return [uid, rawAvatarUrl] as const;
                } catch {
                    return [uid, null] as const;
                }
            }),
        ).then((entries) => {
            if (gen !== avatarGenRef.current) return;
            setStudentAvatarUrls((prev) => {
                let changed = false;
                const next = { ...prev };
                for (const [uid, url] of entries) {
                    if (next[uid] !== url) {
                        next[uid] = url;
                        changed = true;
                    }
                }
                return changed ? next : prev;
            });
        });
    }, [classId, studentAvatarLookupUids, user?.uid]);

    const pendingStudents = useMemo(
        () => studentsList.filter((student) => student.status === 'pending_approval'),
        [studentsList],
    );
    const activeStudents = useMemo(
        () => studentsList.filter((student) => !student.status || student.status === 'active'),
        [studentsList],
    );
    const assignmentsList = useMemo(
        () => Object.values(classData?.assignments || {}),
        [classData?.assignments],
    );

    const breadcrumbs = useMemo<readonly TeacherBreadcrumbItem[]>(
        () => [
            { label: 'Classes', route: 'TEACHER_CLASSES' },
            { label: classData?.name || 'Class Detail' },
        ],
        [classData?.name],
    );

    const backLabel = buildOriginBackLabel(originState, 'Classes');

    const confirmCopy = useMemo(() => {
        if (!confirmRequest) return null;
        switch (confirmRequest.kind) {
            case 'reject':
                return {
                    title: `Reject ${confirmRequest.student.name}?`,
                    message: `${confirmRequest.student.name} will be removed from this class's pending queue and will not receive class-linked course access.`,
                    confirmLabel: confirmBusy ? 'Rejecting...' : 'Reject Request',
                    tone: 'danger' as const,
                };
            case 'remove':
                return {
                    title: `Remove ${confirmRequest.student.name}?`,
                    message: `Removing ${confirmRequest.student.name} from this class also removes class-linked course access. Unrelated direct enrollments and teacher oversight remain unchanged.`,
                    confirmLabel: confirmBusy ? 'Removing...' : 'Remove Student',
                    tone: 'danger' as const,
                };
            case 'unlink':
                return {
                    title: `Unlink "${confirmRequest.item.course.name}"?`,
                    message:
                        'Students in this class will lose class-based access to this course copy. Original courses and saved student records remain preserved.',
                    confirmLabel: confirmBusy ? 'Unlinking...' : 'Unlink Course',
                    tone: 'danger' as const,
                };
            case 'pause':
                return {
                    title: 'Pause this class?',
                    message: 'Pausing marks the class as temporarily inactive without removing students or history.',
                    confirmLabel: confirmBusy ? 'Pausing...' : 'Pause Class',
                    tone: 'default' as const,
                };
            case 'resume':
                return {
                    title: 'Resume this class?',
                    message: 'Resuming reopens this class to Active status.',
                    confirmLabel: confirmBusy ? 'Resuming...' : 'Resume Class',
                    tone: 'default' as const,
                };
            case 'archive':
                return {
                    title: 'Archive this class?',
                    message: 'Archiving switches the class to read-only historical status. You can restore it later.',
                    confirmLabel: confirmBusy ? 'Archiving...' : 'Archive Class',
                    tone: 'default' as const,
                };
            case 'restore':
                return {
                    title: 'Restore this class?',
                    message: 'Restoring moves this class back to Active status (or Completed if its term has ended).',
                    confirmLabel: confirmBusy ? 'Restoring...' : 'Restore Class',
                    tone: 'default' as const,
                };
            case 'delete':
                return {
                    title: `Delete "${classData?.name || 'this class'}"?`,
                    message:
                        'This hides the class from teacher and student lists and cleans active class membership projections. Saved test results remain intact.',
                    confirmLabel: confirmBusy ? 'Deleting...' : 'Delete Class',
                    tone: 'danger' as const,
                };
        }
    }, [classData?.name, confirmBusy, confirmRequest]);

    if (authLoading || loading) {
        return (
            <RecordDetailLayout
                route="TEACHER_CLASS_DETAIL"
                pageTitle="Class Detail"
                documentTitle="Class Detail — LuyenTap"
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
            >
                <TeacherStateBlock variant="loading" title="Loading class details..." />
            </RecordDetailLayout>
        );
    }

    if (accessDenied) {
        return (
            <RecordDetailLayout
                route="TEACHER_CLASS_DETAIL"
                pageTitle="Class Detail"
                documentTitle="Access Denied — LuyenTap"
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
            >
                <TeacherStateBlock
                    variant="error"
                    title="Access denied"
                    detail="You do not have permission to view this class. You can only manage classes you created."
                    actionLabel={backLabel}
                    onAction={handleBack}
                />
            </RecordDetailLayout>
        );
    }

    if (loadError) {
        return (
            <RecordDetailLayout
                route="TEACHER_CLASS_DETAIL"
                pageTitle="Class Detail"
                documentTitle="Class Detail — LuyenTap"
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
            >
                <TeacherStateBlock
                    variant="error"
                    title={loadError}
                    actionLabel="Retry"
                    onAction={() => void loadClassData()}
                    secondaryActionLabel={backLabel}
                    onSecondaryAction={handleBack}
                />
            </RecordDetailLayout>
        );
    }

    if (notFound || !classData) {
        return (
            <RecordDetailLayout
                route="TEACHER_CLASS_DETAIL"
                pageTitle="Class Detail"
                documentTitle="Class Not Found — LuyenTap"
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
            >
                <TeacherStateBlock
                    variant="empty"
                    title="Class not found"
                    detail="This class may have been deleted or the link is no longer valid."
                    actionLabel={backLabel}
                    onAction={handleBack}
                />
            </RecordDetailLayout>
        );
    }

    // Exact 6 concise tabs: Roster, Schedule, Courses, Homework, Class Tests, Settings
    const tabItems: TeacherUnderlineTabItem<DetailTab>[] = [
        {
            id: 'students',
            label: 'Roster',
            icon: <IconUsers size={15} stroke={1.8} aria-hidden="true" />,
            count: pendingStudents.length > 0 ? pendingStudents.length : activeStudents.length,
        },
        {
            id: 'schedule',
            label: 'Schedule',
            icon: <IconCalendarEvent size={15} stroke={1.8} aria-hidden="true" />,
        },
        {
            id: 'courses',
            label: 'Courses',
            icon: <IconBook2 size={15} stroke={1.8} aria-hidden="true" />,
            count: linkedCourses.length,
        },
        {
            id: 'homework',
            label: 'Homework',
            icon: <IconClipboardList size={15} stroke={1.8} aria-hidden="true" />,
            count: classHomework.length > 0 ? classHomework.length : undefined,
        },
        {
            id: 'assignments',
            label: 'Class Tests',
            icon: <IconFileText size={15} stroke={1.8} aria-hidden="true" />,
            count: assignmentsList.length,
        },
        {
            id: 'settings',
            label: 'Settings',
            icon: <IconSettings size={15} stroke={1.8} aria-hidden="true" />,
        },
    ];

    const effectiveStatus = getEffectiveClassStatus(classData);
    const isArchived = effectiveStatus === 'archived';
    const isCompleted = effectiveStatus === 'completed';
    const isMutationsLocked = isArchived || isCompleted;
    const isClassOwner = Boolean(user?.uid && classData.createdBy === user.uid);
    const rawDescription = classData.description?.trim() ?? '';
    const mastheadDescription =
        rawDescription && rawDescription.toLowerCase() !== classData.name.trim().toLowerCase()
            ? rawDescription
            : null;

    const todayKey = vietnamDateKeyFromMs(Date.now());
    const daysRemaining =
        classData.term?.endDate ? diffVietnamDays(todayKey, classData.term.endDate) : null;
    const isEndingSoon =
        effectiveStatus === 'active'
        && daysRemaining !== null
        && daysRemaining >= 0
        && daysRemaining <= 7;
    const termRange = formatClassTermRange(classData.term);
    const canExtendTerm =
        workerConfigured && Boolean(classData.term) && !isArchived && effectiveStatus !== 'deleted';
    const termProgress = (() => {
        if (!classData.term) return null;
        const nonCanceledSessions = classAttendanceLedger
            ? classAttendanceLedger.sessions.filter((session) => !session.canceled)
            : null;
        const totalSessions =
            nonCanceledSessions && nonCanceledSessions.length > 0
                ? nonCanceledSessions.length
                : classData.term.plannedSessionCount ?? 0;
        const doneSessions = nonCanceledSessions
            ? nonCanceledSessions.filter((session) => session.rollCallTaken || session.isPast).length
            : null;

        let percent = 0;
        if (doneSessions !== null && totalSessions > 0) {
            percent = Math.max(0, Math.min(100, Math.round((doneSessions / totalSessions) * 100)));
        } else if (classData.term.startDate && classData.term.endDate) {
            const totalDays = Math.max(1, diffVietnamDays(classData.term.startDate, classData.term.endDate));
            const elapsedDays = diffVietnamDays(classData.term.startDate, todayKey);
            percent = Math.max(0, Math.min(100, Math.round((elapsedDays / totalDays) * 100)));
        }

        return {
            percent,
            doneSessions,
            totalSessions,
        };
    })();

    return (
        <>
            <RecordDetailLayout
                route="TEACHER_CLASS_DETAIL"
                pageTitle={classData.name}
                documentTitle={`${classData.name} — Classes — LuyenTap`}
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                navigationGuard={isRollCallDirty ? shellNavigationGuard : null}
                mainClassName="teacher-class-detail-page"
                masthead={
                    <div className="tc-detail-masthead" data-testid="tc-detail-masthead">
                        <div className="tc-detail-masthead__band">
                            <div className="tc-detail-masthead__identity-zone">
                                <div className="tc-detail-masthead__badges">
                                    <span className={`tc-pill ${classStatusTone(effectiveStatus)}`}>
                                        {classStatusLabel(effectiveStatus)}
                                    </span>
                                    <button
                                        type="button"
                                        className="tc-code-btn"
                                        aria-label={`Copy class code ${classData.classCode}`}
                                        title="Copy class code"
                                        onClick={() => void handleCopyClassCode()}
                                    >
                                        <code>{classData.classCode}</code>
                                        <IconCopy size={13} stroke={1.85} aria-hidden="true" />
                                    </button>
                                    {pendingStudents.length > 0 && !isMutationsLocked && (
                                        <button
                                            type="button"
                                            className="tc-pill is-warm is-clickable"
                                            onClick={() => handleTabChange('students')}
                                        >
                                            {pendingStudents.length} pending {pendingStudents.length === 1 ? 'join' : 'joins'}
                                        </button>
                                    )}
                                </div>
                                {mastheadDescription && (
                                    <p
                                        className="tc-detail-masthead__desc"
                                        title={mastheadDescription}
                                    >
                                        {mastheadDescription}
                                    </p>
                                )}
                            </div>

                            <div className="tc-detail-masthead__facts">
                                {classData.scheduleSummary?.label && (
                                    <div className="tc-detail-masthead__fact">
                                        <span className="tc-detail-masthead__fact-label">SCHEDULE</span>
                                        <span className="tc-detail-masthead__fact-value">
                                            {classData.scheduleSummary.label}
                                        </span>
                                    </div>
                                )}

                                {termRange ? (
                                    <div className="tc-detail-masthead__fact">
                                        <span className="tc-detail-masthead__fact-label">TERM</span>
                                        <span className="tc-detail-masthead__fact-value tc-detail-masthead__term">
                                            <span className="tc-tabular">{termRange}</span>
                                            {termProgress && (
                                                <span
                                                    className="tc-term-microbar"
                                                    role="progressbar"
                                                    aria-label="Term progress"
                                                    aria-valuenow={termProgress.percent}
                                                    aria-valuemin={0}
                                                    aria-valuemax={100}
                                                >
                                                    <span
                                                        className="tc-term-microbar__fill"
                                                        style={{ inlineSize: `${termProgress.percent}%` }}
                                                    />
                                                </span>
                                            )}
                                            {termProgress &&
                                                termProgress.doneSessions !== null &&
                                                termProgress.totalSessions > 0 && (
                                                    <span className="tc-detail-masthead__term-count tc-tabular">
                                                        {termProgress.doneSessions} / {termProgress.totalSessions}
                                                    </span>
                                                )}
                                        </span>
                                    </div>
                                ) : !classData.scheduleSummary?.label ? (
                                    <div className="tc-detail-masthead__fact">
                                        <span className="tc-detail-masthead__fact-label">CREATED</span>
                                        <span className="tc-detail-masthead__fact-value">
                                            {formatVietnamDate(classData.createdAt)}
                                        </span>
                                    </div>
                                ) : null}
                            </div>
                        </div>

                        {/* Compact inline masthead notice: Completed or Ending-soon (within 7 days) */}
                        {isCompleted && (
                            <div
                                className="csa-masthead-notice is-completed"
                                role="status"
                                data-testid="tc-masthead-completed-notice"
                            >
                                <span className="csa-masthead-notice__copy">
                                    <IconCalendarEvent size={14} stroke={1.85} aria-hidden="true" />
                                    <span>
                                        Class completed
                                        {classData.term?.endDate
                                            ? ` · Term ended ${formatVietnamDateKey(classData.term.endDate)}`
                                            : ''}
                                    </span>
                                </span>
                                <span className="csa-masthead-notice__actions">
                                    {canExtendTerm && (
                                        <button
                                            type="button"
                                            className="csa-masthead-notice__btn"
                                            onClick={() => setShowExtendTermDialog(true)}
                                        >
                                            <IconCalendarPlus size={13} stroke={1.9} aria-hidden="true" />
                                            <span>Extend term</span>
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="csa-masthead-notice__btn"
                                        onClick={() => setShowReuseDialog(true)}
                                    >
                                        <IconRepeat size={13} stroke={1.9} aria-hidden="true" />
                                        <span>Reuse for next term</span>
                                    </button>
                                </span>
                            </div>
                        )}

                        {isEndingSoon && classData.term?.endDate && (
                            <div
                                className="csa-masthead-notice is-ending-soon"
                                role="status"
                                data-testid="tc-masthead-ending-soon-notice"
                            >
                                <span className="csa-masthead-notice__copy">
                                    <IconCalendarEvent size={14} stroke={1.85} aria-hidden="true" />
                                    <span>
                                        {daysRemaining === 0
                                            ? 'Term ends today'
                                            : `Term ends ${formatVietnamDateKey(classData.term.endDate)} (${daysRemaining}d left)`}
                                    </span>
                                </span>
                                <span className="csa-masthead-notice__actions">
                                    {canExtendTerm && (
                                        <button
                                            type="button"
                                            className="csa-masthead-notice__btn"
                                            onClick={() => setShowExtendTermDialog(true)}
                                        >
                                            <IconCalendarPlus size={13} stroke={1.9} aria-hidden="true" />
                                            <span>Extend term</span>
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="csa-masthead-notice__btn"
                                        onClick={() => setShowReuseDialog(true)}
                                    >
                                        <IconRepeat size={13} stroke={1.9} aria-hidden="true" />
                                        <span>Reuse for next term</span>
                                    </button>
                                </span>
                            </div>
                        )}

                        {lifecycleConflictMessage && (
                            <div
                                className="csa-masthead-notice is-conflict"
                                role="alert"
                                data-testid="tc-masthead-lifecycle-conflict"
                            >
                                <span className="csa-masthead-notice__copy">
                                    <IconAlertCircle size={14} stroke={1.9} aria-hidden="true" />
                                    <span>{lifecycleConflictMessage}</span>
                                </span>
                                <span className="csa-masthead-notice__actions">
                                    <button
                                        type="button"
                                        className="csa-masthead-notice__btn"
                                        onClick={handleOpenTimetableForConflict}
                                    >
                                        <span>Adjust timetable →</span>
                                    </button>
                                    <button
                                        type="button"
                                        className="csa-masthead-notice__btn"
                                        onClick={() => setLifecycleConflictMessage(null)}
                                    >
                                        <span>Dismiss</span>
                                    </button>
                                </span>
                            </div>
                        )}
                    </div>
                }
                actions={
                    isArchived ? (
                        <div className="tc-btn-group">
                            <button
                                type="button"
                                className="tc-btn is-primary"
                                onClick={() => setConfirmRequest({ kind: 'restore' })}
                            >
                                <IconArchiveOff size={15} stroke={1.8} aria-hidden="true" />
                                <span>Restore Class</span>
                            </button>
                        </div>
                    ) : isCompleted ? (
                        <div className="tc-btn-group">
                            {canExtendTerm && (
                                <button
                                    type="button"
                                    className="tc-btn"
                                    onClick={() => setShowExtendTermDialog(true)}
                                >
                                    <IconCalendarPlus size={15} stroke={1.8} aria-hidden="true" />
                                    <span>Extend term</span>
                                </button>
                            )}
                            <button
                                type="button"
                                className="tc-btn is-primary"
                                onClick={() => setShowReuseDialog(true)}
                            >
                                <IconRepeat size={15} stroke={1.8} aria-hidden="true" />
                                <span>Reuse for next term</span>
                            </button>
                        </div>
                    ) : (
                        <div className="tc-btn-group">
                            <button
                                type="button"
                                className="tc-btn"
                                onClick={() => {
                                    trackAction('linkCourse', { classId: classData.id });
                                    setShowLinkModal(true);
                                }}
                            >
                                <IconBook2 size={15} stroke={1.8} aria-hidden="true" />
                                <span>Link Course</span>
                            </button>
                            <button
                                type="button"
                                className="tc-btn is-primary"
                                onClick={() => handleOpenHomeworkCreate()}
                            >
                                <IconPlus size={15} stroke={2} aria-hidden="true" />
                                <span>Assign Homework</span>
                            </button>
                        </div>
                    )
                }
                tabs={
                    <TeacherUnderlineTabs
                        items={tabItems}
                        activeId={activeTab}
                        onChange={handleTabChange}
                        ariaLabel="Class sections"
                        idPrefix="teacher-class-detail"
                    />
                }
            >
                {activeTab === 'students' && (
                    <div
                        role="tabpanel"
                        id="teacher-class-detail-panel-students"
                        aria-labelledby="teacher-class-detail-tab-students"
                    >
                        <ClassRosterTab
                            classId={classData.id}
                            className={classData.name}
                            teacherId={user?.uid}
                            attendanceLedger={classAttendanceLedger}
                            classHomework={classHomework}
                            onOpenResult={(result) =>
                                runGuardedNavigation(() => {
                                    navigateTo(
                                        'RESULT_DETAIL',
                                        { resultId: encodeURIComponent(result.resultId) },
                                        {
                                            reason: 'open_student_result_from_class_roster',
                                            state: buildClassOriginState('students'),
                                        },
                                    );
                                })
                            }
                            classCode={classData.classCode}
                            pendingStudents={pendingStudents}
                            activeStudents={activeStudents}
                            studentAvatarUrls={studentAvatarUrls}
                            readOnly={isMutationsLocked}
                            canDecidePending={isClassOwner && !isMutationsLocked}
                            approvingStudentId={approvingStudentId}
                            rejectingStudentId={rejectingStudentId}
                            removingStudentId={removingStudentId}
                            onApproveStudent={(student) => void handleApproveStudent(student)}
                            onRequestRejectStudent={(student) => setConfirmRequest({ kind: 'reject', student })}
                            onRequestRemoveStudent={(student) => setConfirmRequest({ kind: 'remove', student })}
                            onViewStudentHistory={(student) => {
                                const studentId = student.uid || student.id;
                                runGuardedNavigation(() => {
                                    navigateTo('TEACHER_STUDENT_HISTORY', { studentId }, {
                                        reason: 'view_student_history_from_class',
                                        state: buildClassOriginState('students'),
                                    });
                                });
                            }}
                            onCopyClassCode={() => void handleCopyClassCode()}
                        />
                    </div>
                )}

                {activeTab === 'schedule' && (
                    <div
                        role="tabpanel"
                        id="teacher-class-detail-panel-schedule"
                        aria-labelledby="teacher-class-detail-tab-schedule"
                    >
                        <ClassScheduleAttendanceTab
                            classData={classData}
                            effectiveStatus={effectiveStatus}
                            view={scheduleView}
                            selectedOccurrenceId={selectedOccurrenceId}
                            onRequestViewChange={handleRequestScheduleViewChange}
                            onRequestOccurrenceChange={handleRequestOccurrenceChange}
                            onDirtyChange={handleDirtyChange}
                            onClassUpdated={() => {
                                attendanceLoadedKeyRef.current = null;
                                void loadClassData();
                                if (classData?.id) {
                                    void loadClassAttendanceLedger(classData.id, true);
                                }
                            }}
                            onOpenExtendDialog={
                                canExtendTerm ? () => setShowExtendTermDialog(true) : undefined
                            }
                            resetDraftToken={resetDraftToken}
                        />
                    </div>
                )}

                {activeTab === 'courses' && (
                    <div
                        role="tabpanel"
                        id="teacher-class-detail-panel-courses"
                        aria-labelledby="teacher-class-detail-tab-courses"
                    >
                        <ClassCoursesTab
                            classId={classData.id}
                            linkedCourses={linkedCourses}
                            loading={loadingCourses}
                            error={coursesError}
                            readOnly={isMutationsLocked}
                            expandedCourseId={expandedCourseId}
                            syncingCourseId={syncingCourseId}
                            onRetryLoad={() => void loadLinkedCourses()}
                            onOpenLinkCourse={() => {
                                trackAction('linkCourse', { classId: classData.id });
                                setShowLinkModal(true);
                            }}
                            onToggleExpand={(courseId) =>
                                setExpandedCourseId((current) => (current === courseId ? null : courseId))
                            }
                            onEditCourseDetails={(course) => {
                                setCourseToEditDetails(course);
                                setIsEditDetailsModalOpen(true);
                            }}
                            onOpenCourseProfile={(courseId) =>
                                runGuardedNavigation(() => {
                                    navigateTo('TEACHER_COURSE_DETAIL', { courseId }, {
                                        reason: 'open_course_profile_from_class',
                                        state: buildClassOriginState('courses'),
                                    });
                                })
                            }
                            onExtendCourse={(linkId) => {
                                setSelectedLinkForExtend(linkId);
                                setExtendModalOpen(true);
                            }}
                            onSyncCourse={(item) => void handleSyncCourse(item)}
                            onRequestUnlinkCourse={(item) => setConfirmRequest({ kind: 'unlink', item })}
                        />
                    </div>
                )}

                {activeTab === 'homework' && (
                    <div
                        role="tabpanel"
                        id="teacher-class-detail-panel-homework"
                        aria-labelledby="teacher-class-detail-tab-homework"
                    >
                        <ClassHomeworkTab
                            items={classHomework}
                            statusCounts={homeworkStatusCounts}
                            loading={homeworkLoading}
                            error={homeworkError}
                            readOnly={isMutationsLocked}
                            scheduleOccurrences={classAttendanceLedger?.sessions}
                            lessonNotes={classAttendanceLedger?.lessonNotes}
                            scheduleLoading={loadingAttendanceLedger}
                            onRetry={() => void refetchHomework()}
                            onHomeworkUpdated={() => void refetchHomework()}
                            onAssignHomework={handleOpenHomeworkCreate}
                            onOpenHomeworkDashboard={() => {
                                runGuardedNavigation(() => {
                                    if (classId) trackAction('openHomeworkDashboard', { classId });
                                    navigateTo('TEACHER_HOMEWORK', {}, {
                                        reason: 'view_all_homework_from_class',
                                        state: buildClassOriginState('homework'),
                                    });
                                });
                            }}
                            onOpenHomeworkDetail={(homeworkId) => {
                                runGuardedNavigation(() => {
                                    if (classId) trackAction('openHomeworkDetail', { classId, homeworkId });
                                    navigateTo('TEACHER_HOMEWORK_DETAIL', { homeworkId }, {
                                        reason: 'teacher_open_class_homework_detail',
                                        state: buildClassOriginState('homework'),
                                    });
                                });
                            }}
                        />
                    </div>
                )}

                {activeTab === 'assignments' && (
                    <div
                        role="tabpanel"
                        id="teacher-class-detail-panel-assignments"
                        aria-labelledby="teacher-class-detail-tab-assignments"
                    >
                        <ClassTestsTab
                            assignments={assignmentsList}
                            readOnly={isMutationsLocked}
                            onAssignNewTest={() =>
                                runGuardedNavigation(() => {
                                    navigateTo('LOBBY', {}, {
                                        reason: 'assign_test_from_class',
                                        state: {
                                            ...buildClassOriginState('assignments'),
                                            preselectedClassId: classData.id,
                                            preselectedClassName: classData.name,
                                            preselectedClassCode: classData.classCode,
                                        },
                                    });
                                })
                            }
                            onViewResults={() =>
                                runGuardedNavigation(() => {
                                    navigateTo('TEACHER_TEST_RESULTS', { sessionCode: classData.id }, {
                                        reason: 'view_results_from_class',
                                        state: buildClassOriginState('assignments'),
                                    });
                                })
                            }
                        />
                    </div>
                )}

                {activeTab === 'settings' && (
                    <div
                        role="tabpanel"
                        id="teacher-class-detail-panel-settings"
                        aria-labelledby="teacher-class-detail-tab-settings"
                    >
                        <ClassSettingsTab
                            classData={classData}
                            activeStudentCount={activeStudents.length}
                            teacherId={user?.uid || ''}
                            onCopyClassCode={() => void handleCopyClassCode()}
                            onRequestLifecycleAction={(action) => setConfirmRequest({ kind: action })}
                        />
                    </div>
                )}
            </RecordDetailLayout>

            <LinkCourseModal
                opened={showLinkModal}
                onClose={() => setShowLinkModal(false)}
                classId={classData.id}
                teacherId={user?.uid || ''}
                onSuccess={() => {
                    setShowLinkModal(false);
                    void loadLinkedCourses();
                }}
            />

            <ExtendCourseModal
                opened={extendModalOpen}
                onClose={() => {
                    setExtendModalOpen(false);
                    setSelectedLinkForExtend(null);
                }}
                classCourseId={selectedLinkForExtend}
                onSuccess={() => void loadLinkedCourses()}
            />

            <CourseCreateModal
                opened={isEditDetailsModalOpen}
                onClose={() => {
                    setIsEditDetailsModalOpen(false);
                    setCourseToEditDetails(null);
                }}
                onSuccess={() => {
                    setIsEditDetailsModalOpen(false);
                    setCourseToEditDetails(null);
                    void loadLinkedCourses();
                }}
                courseToEdit={courseToEditDetails}
            />

            <HomeworkAssignmentFlow
                intent={homeworkFlowIntent}
                onFinish={handleHomeworkFlowFinish}
            />

            <ExtendClassTermDialog
                open={showExtendTermDialog}
                classId={showExtendTermDialog ? classData.id : null}
                className={classData.name}
                onClose={() => setShowExtendTermDialog(false)}
                onExtended={() => {
                    attendanceLoadedKeyRef.current = null;
                    void loadClassData();
                    void loadLinkedCourses();
                    if (classData?.id && (activeTab === 'students' || activeTab === 'homework')) {
                        void loadClassAttendanceLedger(classData.id, true);
                    }
                }}
            />

            <ReuseClassDialog
                open={showReuseDialog}
                sourceClassId={showReuseDialog ? classData.id : null}
                userId={user?.uid}
                onClose={() => setShowReuseDialog(false)}
                onCompleted={() => {
                    void loadClassData();
                }}
                onOpenClassSchedule={(newClassId) => {
                    setShowReuseDialog(false);
                    navigateTo('TEACHER_CLASS_DETAIL', { classId: newClassId }, {
                        query: { tab: 'schedule', view: 'timetable' },
                        reason: 'open_reused_class_schedule',
                    });
                }}
                onOpenClass={(newClassId) => {
                    setShowReuseDialog(false);
                    navigateTo('TEACHER_CLASS_DETAIL', { classId: newClassId }, {
                        reason: 'open_reused_class',
                    });
                }}
            />

            <TeacherConfirmDialog
                open={Boolean(confirmRequest && confirmCopy)}
                title={confirmCopy?.title ?? 'Confirm action'}
                message={confirmCopy?.message ?? ''}
                confirmLabel={confirmCopy?.confirmLabel}
                tone={confirmCopy?.tone}
                busy={confirmBusy}
                onCancel={handleCancelConfirm}
                onConfirm={handleCommitConfirm}
            />

            {/* 5-Exit Dirty Roll-Call Guard Confirmation Dialog */}
            <TeacherConfirmDialog
                open={Boolean(pendingDirtyExit)}
                title="Discard unsaved roll-call changes?"
                message="You have unsaved attendance changes for this session. Leaving now will discard them."
                confirmLabel="Discard changes"
                cancelLabel="Keep editing"
                tone="danger"
                onCancel={handleCancelDirtyExit}
                onConfirm={handleConfirmDirtyExit}
            />
        </>
    );
};

export default TeacherClassDetailPage;
