import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    IconArchiveOff,
    IconBook2,
    IconClipboardList,
    IconCopy,
    IconFileText,
    IconPlus,
    IconSettings,
    IconUsers,
} from '@tabler/icons-react';
import { useLocation, useParams } from 'react-router-dom';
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
import type { ClassSession, ClassStatus, ClassStudent } from '../types/class.types';
import type { Course } from '../types/course.types';
import type { HomeworkTarget } from '../types/homework.types';
import {
    classStatusLabel,
    classStatusTone,
    formatVietnamDate,
} from './teacher-classes/classPresentation';
import { ClassRosterTab } from './teacher-classes/ClassRosterTab';
import { ClassCoursesTab, type LinkedCourseItem } from './teacher-classes/ClassCoursesTab';
import { ClassHomeworkTab } from './teacher-classes/ClassHomeworkTab';
import { ClassTestsTab } from './teacher-classes/ClassTestsTab';
import { ClassSettingsTab } from './teacher-classes/ClassSettingsTab';
import './teacher-classes/TeacherClasses.css';

type DetailTab = 'students' | 'courses' | 'homework' | 'assignments' | 'settings';

type ConfirmRequest =
    | { readonly kind: 'reject'; readonly student: ClassStudent }
    | { readonly kind: 'remove'; readonly student: ClassStudent }
    | { readonly kind: 'unlink'; readonly item: LinkedCourseItem }
    | { readonly kind: 'pause' | 'resume' | 'archive' | 'restore' | 'delete' };

const VALID_DETAIL_TABS: readonly DetailTab[] = ['students', 'courses', 'homework', 'assignments', 'settings'];

function parseInitialDetailTab(tab?: string): DetailTab {
    return VALID_DETAIL_TABS.includes(tab as DetailTab) ? (tab as DetailTab) : 'students';
}

const TeacherClassDetailPage: React.FC = () => {
    const { classId } = useParams<{ classId: string }>();
    const location = useLocation();
    const originState = useMemo(() => readTeacherOriginState(location.state), [location.state]);

    const { user, profile, loading: authLoading } = useAuth();
    const { navigateTo } = useNavigation('teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.classes);
    const { writeText } = useClipboard();

    const classReqIdRef = useRef(0);
    const coursesReqIdRef = useRef(0);
    const avatarGenRef = useRef(0);
    const fetchedAvatarUidsRef = useRef<Set<string>>(new Set());

    const [classData, setClassData] = useState<ClassSession | null>(null);
    const [studentAvatarUrls, setStudentAvatarUrls] = useState<Record<string, string | null>>({});
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [notFound, setNotFound] = useState(false);
    const [accessDenied, setAccessDenied] = useState(false);

    const [activeTab, setActiveTab] = useState<DetailTab>(() => parseInitialDetailTab(originState?.tab));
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

    const [approvingStudentId, setApprovingStudentId] = useState<string | null>(null);
    const [rejectingStudentId, setRejectingStudentId] = useState<string | null>(null);
    const [removingStudentId, setRemovingStudentId] = useState<string | null>(null);
    const [syncingCourseId, setSyncingCourseId] = useState<string | null>(null);
    const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
    const [confirmBusy, setConfirmBusy] = useState(false);

    const homeworkTargetClassId = activeTab === 'homework' ? classId : undefined;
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
        pageSize: 12,
    });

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
        avatarGenRef.current += 1;
        fetchedAvatarUidsRef.current.clear();
        setClassData(null);
        setStudentAvatarUrls({});
        setLinkedCourses([]);
        setExpandedCourseId(null);
        setCoursesError(null);
        setLoadError(null);
        setNotFound(false);
        setAccessDenied(false);
        setConfirmRequest(null);
        setApprovingStudentId(null);
        setRejectingStudentId(null);
        setRemovingStudentId(null);
        setSyncingCourseId(null);
        setActiveTab(parseInitialDetailTab(originState?.tab));
        setLoading(Boolean(classId));
    }, [classId, originState?.tab]);

    useEffect(() => {
        void loadClassData();
        return () => {
            classReqIdRef.current += 1;
        };
    }, [loadClassData]);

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

    const handleBack = useCallback(() => {
        if (originState) {
            navigateTo(originState.originRoute, originState.originParams, {
                reason: 'teacher_class_detail_return',
                state: createTeacherOriginState(originState),
            });
            return;
        }
        navigateTo('TEACHER_CLASSES', {}, { reason: 'back_to_classes' });
    }, [navigateTo, originState]);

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

    const handleTabChange = useCallback(
        (nextTab: DetailTab) => {
            setActiveTab(nextTab);
            if (classId) {
                trackAction('switchClassDetailTab', { classId, tab: nextTab });
                if (nextTab === 'homework') {
                    trackAction('viewHomeworkTab', { classId });
                }
            }
        },
        [classId, trackAction],
    );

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
            toast.error('An unexpected error occurred.');
        } finally {
            setRejectingStudentId(null);
            setRemovingStudentId(null);
            setConfirmBusy(false);
        }
    }, [classData?.name, classId, confirmRequest, loadClassData, loadLinkedCourses, navigateTo, trackAction]);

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
        };
    }, [classData, classId, showHomeworkCreateModal]);

    const handleHomeworkFlowFinish = useCallback(
        (result: HomeworkAssignmentResult) => {
            setShowHomeworkCreateModal(false);
            if (result.status === 'committed') {
                void refetchHomework();
            }
        },
        [refetchHomework],
    );

    const handleOpenHomeworkCreate = useCallback(() => {
        if (classId) {
            trackAction('openHomeworkCreateModal', { classId });
            trackAction('assignHomework', { classId });
        }
        setShowHomeworkCreateModal(true);
    }, [classId, trackAction]);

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
            { label: 'Home', route: 'TEACHER_HOME' },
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
                    message: 'Restoring moves this class back to Active status.',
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

    const tabItems: TeacherUnderlineTabItem<DetailTab>[] = [
        {
            id: 'students',
            label: 'Roster',
            icon: <IconUsers size={15} stroke={1.8} aria-hidden="true" />,
            count: pendingStudents.length > 0 ? pendingStudents.length : activeStudents.length,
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

    const maxSeats = classData.settings?.maxStudents;
    const isArchived = classData.status === 'archived';
    const isClassOwner = Boolean(user?.uid && classData.createdBy === user.uid);

    return (
        <>
            <RecordDetailLayout
                route="TEACHER_CLASS_DETAIL"
                pageTitle={classData.name}
                documentTitle={`${classData.name} — Classes — LuyenTap`}
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                mainClassName="teacher-class-detail-page"
                masthead={
                    <div className="tc-detail-masthead">
                        <div className="tc-detail-masthead__badges">
                            <span className={`tc-pill ${classStatusTone(classData.status)}`}>
                                {classStatusLabel(classData.status)}
                            </span>
                            <button
                                type="button"
                                className="tc-code-btn"
                                aria-label={`Copy class code ${classData.classCode}`}
                                title="Copy class code"
                                onClick={() => void handleCopyClassCode()}
                            >
                                <span>CODE:</span>
                                <code>{classData.classCode}</code>
                                <IconCopy size={13} stroke={1.8} aria-hidden="true" />
                            </button>
                            {pendingStudents.length > 0 && (
                                <button
                                    type="button"
                                    className="tc-pill is-warm is-clickable"
                                    onClick={() => handleTabChange('students')}
                                >
                                    {pendingStudents.length} pending {pendingStudents.length === 1 ? 'join' : 'joins'}
                                </button>
                            )}
                        </div>
                        <div className="tc-row-meta">
                            <span className="tc-tabular">
                                {maxSeats
                                    ? `${activeStudents.length} / ${maxSeats} seats`
                                    : `${activeStudents.length} ${activeStudents.length === 1 ? 'student' : 'students'}`}
                            </span>
                            <span aria-hidden="true">&middot;</span>
                            <span>
                                {linkedCourses.length} {linkedCourses.length === 1 ? 'course' : 'courses'}
                            </span>
                            <span aria-hidden="true">&middot;</span>
                            <span>Created {formatVietnamDate(classData.createdAt)}</span>
                        </div>
                        {classData.description && (
                            <p className="tc-detail-masthead__desc">{classData.description}</p>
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
                                onClick={handleOpenHomeworkCreate}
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
                    />
                }
            >
                {activeTab === 'students' && (
                    <ClassRosterTab
                        classCode={classData.classCode}
                        pendingStudents={pendingStudents}
                        activeStudents={activeStudents}
                        studentAvatarUrls={studentAvatarUrls}
                        readOnly={isArchived}
                        canDecidePending={isClassOwner}
                        approvingStudentId={approvingStudentId}
                        rejectingStudentId={rejectingStudentId}
                        removingStudentId={removingStudentId}
                        onApproveStudent={(student) => void handleApproveStudent(student)}
                        onRequestRejectStudent={(student) => setConfirmRequest({ kind: 'reject', student })}
                        onRequestRemoveStudent={(student) => setConfirmRequest({ kind: 'remove', student })}
                        onViewStudentHistory={(student) => {
                            const studentId = student.uid || student.id;
                            navigateTo('TEACHER_STUDENT_HISTORY', { studentId }, {
                                reason: 'view_student_history_from_class',
                                state: buildClassOriginState('students'),
                            });
                        }}
                        onCopyClassCode={() => void handleCopyClassCode()}
                    />
                )}

                {activeTab === 'courses' && (
                    <ClassCoursesTab
                        classId={classData.id}
                        linkedCourses={linkedCourses}
                        loading={loadingCourses}
                        error={coursesError}
                        readOnly={isArchived}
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
                            navigateTo('TEACHER_COURSE_DETAIL', { courseId }, {
                                reason: 'open_course_profile_from_class',
                                state: buildClassOriginState('courses'),
                            })
                        }
                        onExtendCourse={(linkId) => {
                            setSelectedLinkForExtend(linkId);
                            setExtendModalOpen(true);
                        }}
                        onSyncCourse={(item) => void handleSyncCourse(item)}
                        onRequestUnlinkCourse={(item) => setConfirmRequest({ kind: 'unlink', item })}
                    />
                )}

                {activeTab === 'homework' && (
                    <ClassHomeworkTab
                        items={classHomework}
                        statusCounts={homeworkStatusCounts}
                        loading={homeworkLoading}
                        error={homeworkError}
                        readOnly={isArchived}
                        onRetry={() => void refetchHomework()}
                        onAssignHomework={handleOpenHomeworkCreate}
                        onOpenHomeworkDashboard={() => {
                            if (classId) trackAction('openHomeworkDashboard', { classId });
                            navigateTo('TEACHER_HOMEWORK', {}, {
                                reason: 'view_all_homework_from_class',
                                state: buildClassOriginState('homework'),
                            });
                        }}
                        onOpenHomeworkDetail={(homeworkId) => {
                            if (classId) trackAction('openHomeworkDetail', { classId, homeworkId });
                            navigateTo('TEACHER_HOMEWORK_DETAIL', { homeworkId }, {
                                reason: 'teacher_open_class_homework_detail',
                                state: buildClassOriginState('homework'),
                            });
                        }}
                    />
                )}

                {activeTab === 'assignments' && (
                    <ClassTestsTab
                        assignments={assignmentsList}
                        readOnly={isArchived}
                        onAssignNewTest={() =>
                            navigateTo('TEACHER_LOBBY', { sessionCode: classData.classCode }, {
                                reason: 'assign_test_from_class',
                            })
                        }
                        onViewResults={() =>
                            navigateTo('TEACHER_TEST_RESULTS', { sessionCode: classData.id }, {
                                reason: 'view_results_from_class',
                                state: buildClassOriginState('assignments'),
                            })
                        }
                    />
                )}

                {activeTab === 'settings' && (
                    <ClassSettingsTab
                        classData={classData}
                        activeStudentCount={activeStudents.length}
                        teacherId={user?.uid || ''}
                        onCopyClassCode={() => void handleCopyClassCode()}
                        onRequestLifecycleAction={(action) => setConfirmRequest({ kind: action })}
                    />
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
        </>
    );
};

export default TeacherClassDetailPage;
