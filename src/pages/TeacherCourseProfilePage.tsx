import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import {
    IconArchive,
    IconArchiveOff,
    IconArrowUpRight,
    IconClock,
    IconCopy,
    IconExternalLink,
    IconList,
    IconPencil,
    IconPlus,
    IconSettings,
    IconShieldCheck,
    IconSpeakerphone,
    IconTrash,
    IconUsers,
} from '@tabler/icons-react';
import { RichContent } from '../core/components/RichContent';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useClipboard } from '../core/platform/hooks/useClipboard';
import {
    getCourse,
    getModulesByCourse,
    updateCourse,
    archiveCourse,
    restoreCourse,
    hardDeleteCourse,
} from '../services/courseManager';
import { getClasses } from '../services/classManager';
import { getLinkedCourses, getEnrollmentsByCourse } from '../services/enrollmentManager';
import { getRequestsByCourse } from '../services/courseRequestManager';
import {
    createCourseAnnouncement,
    getCourseAnnouncements,
    type CourseAnnouncement,
} from '../services/courseAnnouncementService';
import type {
    ClassCourseLink,
    Course,
    CourseEnrollment,
    CourseRequest,
    Module,
} from '../types/course.types';
import { ModuleList } from '../components/course/ModuleList';
import type { ExtendedMaterial } from '../components/course/ModuleItem';
import { RequestReviewList } from '../components/course/RequestReviewList';
import CourseAnnouncementEditor from '../components/course/CourseAnnouncementEditor';
import { CourseCreateModal } from '../components/course/CourseCreateModal';
import { ModuleSessionModal } from '../components/session/ModuleSessionModal';
import { PracticeSettingsModal } from '../components/PracticeSettingsModal';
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
    CourseMaterialInspector,
    type CourseMaterialInspectorTarget,
} from './teacher-courses/CourseMaterialInspector';
import {
    courseVisibilityLabel,
    courseVisibilityTone,
    formatCourseDuration,
    formatCourseVietnamDate,
} from './teacher-courses/coursePresentation';
import './teacher-courses/TeacherCourses.css';

type CourseDetailTab = 'modules' | 'classes_requests' | 'announcements' | 'settings';
type LifecycleConfirmKind = 'archive' | 'restore' | 'delete';

const VALID_TABS: readonly CourseDetailTab[] = [
    'modules',
    'classes_requests',
    'announcements',
    'settings',
];

function parseInitialTab(tab?: string): CourseDetailTab {
    return VALID_TABS.includes(tab as CourseDetailTab) ? (tab as CourseDetailTab) : 'modules';
}

function formatAnnouncementBodyHtml(raw: string): string {
    if (!raw) return '';
    // Preserve existing legacy HTML announcements as-is
    if (/<\/?(?:p|div|br|strong|em|b|i|ul|ol|li|h[1-6]|a|span)\b/i.test(raw)) {
        return raw;
    }
    const escaped = raw
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const lines = escaped.split(/\r?\n/);
    const out: string[] = [];
    let inList = false;
    for (const line of lines) {
        const inline = (value: string) =>
            value
                .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
                .replace(/\*([^*]+)\*/g, '<em>$1</em>');
        if (/^###\s+/.test(line)) {
            if (inList) {
                out.push('</ul>');
                inList = false;
            }
            out.push(`<h4>${inline(line.replace(/^###\s+/, ''))}</h4>`);
        } else if (/^-\s+/.test(line)) {
            if (!inList) {
                out.push('<ul>');
                inList = true;
            }
            out.push(`<li>${inline(line.replace(/^-\s+/, ''))}</li>`);
        } else {
            if (inList) {
                out.push('</ul>');
                inList = false;
            }
            out.push(line.trim() ? `<p>${inline(line)}</p>` : '');
        }
    }
    if (inList) out.push('</ul>');
    return out.filter(Boolean).join('');
}

const TeacherCourseProfilePage: React.FC = () => {
    const { courseId } = useParams<{ courseId: string }>();
    const location = useLocation();
    const originState = useMemo(() => readTeacherOriginState(location.state), [location.state]);

    const { user, profile, loading: authLoading } = useAuth();
    const { navigateTo } = useNavigation('teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.courses);
    const { writeText } = useClipboard();

    const reqIdRef = useRef(0);

    const [course, setCourse] = useState<Course | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [notFound, setNotFound] = useState(false);

    const [activeTab, setActiveTab] = useState<CourseDetailTab>(() =>
        parseInitialTab(originState?.tab),
    );
    const [moduleCount, setModuleCount] = useState(0);
    const [announcements, setAnnouncements] = useState<CourseAnnouncement[]>([]);
    const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
    const [linkedClasses, setLinkedClasses] = useState<ClassCourseLink[]>([]);
    const [enrollments, setEnrollments] = useState<CourseEnrollment[]>([]);
    const [pendingRequestsCount, setPendingRequestsCount] = useState(0);

    const [isCreatingAnnouncement, setIsCreatingAnnouncement] = useState(false);
    const [isSubmittingAnnouncement, setIsSubmittingAnnouncement] = useState(false);
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);
    const [isSessionModalOpen, setIsSessionModalOpen] = useState(false);
    const [selectedModule, setSelectedModule] = useState<Module | null>(null);
    const [inspectedMaterial, setInspectedMaterial] =
        useState<CourseMaterialInspectorTarget | null>(null);
    const [lifecycleConfirm, setLifecycleConfirm] = useState<LifecycleConfirmKind | null>(null);
    const [lifecycleBusy, setLifecycleBusy] = useState(false);

    const loadCourseData = useCallback(async () => {
        if (authLoading) return;
        if (!courseId) {
            setCourse(null);
            setNotFound(true);
            setLoading(false);
            return;
        }
        if (!user?.uid) {
            setCourse(null);
            setLoadError('Sign in to view this course.');
            setLoading(false);
            return;
        }

        const reqId = ++reqIdRef.current;
        setLoading(true);
        setLoadError(null);
        setNotFound(false);

        try {
            const filterTeacherId = profile?.role === 'super_admin' ? undefined : user.uid;
            const [
                fetchedCourse,
                fetchedAnnouncements,
                fetchedClasses,
                fetchedEnrollments,
                fetchedRequests,
                fetchedModules,
            ] = await Promise.all([
                getCourse(courseId),
                getCourseAnnouncements(courseId).catch(() => [] as CourseAnnouncement[]),
                getClasses(filterTeacherId).catch(() => []),
                getEnrollmentsByCourse(courseId).catch(() => [] as CourseEnrollment[]),
                getRequestsByCourse(courseId).catch(() => [] as CourseRequest[]),
                getModulesByCourse(courseId).catch(() => [] as Module[]),
            ]);

            if (reqId !== reqIdRef.current) return;

            if (!fetchedCourse) {
                setCourse(null);
                setNotFound(true);
                return;
            }

            const linkedByClass = await Promise.all(
                fetchedClasses.map((cls) => getLinkedCourses(cls.id).catch(() => [] as ClassCourseLink[])),
            );
            if (reqId !== reqIdRef.current) return;
            const fetchedLinks = linkedByClass
                .flat()
                .filter((link) => link.originalCourseId === courseId || link.courseId === courseId);

            setCourse(fetchedCourse);
            setAnnouncements(fetchedAnnouncements);
            setClasses(
                fetchedClasses.map((c) => ({
                    id: c.id,
                    name: c.name || 'Unnamed Class',
                })),
            );
            setLinkedClasses(fetchedLinks);
            setEnrollments(fetchedEnrollments);
            setPendingRequestsCount(
                fetchedRequests.filter((req) => req.status === 'pending').length,
            );
            setModuleCount(fetchedModules.length);
        } catch (err) {
            console.error('Error loading course profile:', err);
            if (reqId !== reqIdRef.current) return;
            setCourse(null);
            setLoadError('Could not load course details. Please try again.');
        } finally {
            if (reqId === reqIdRef.current) {
                setLoading(false);
            }
        }
    }, [authLoading, courseId, profile?.role, user?.uid]);

    useEffect(() => {
        setInspectedMaterial(null);
        setIsCreatingAnnouncement(false);
        setLifecycleConfirm(null);
        setActiveTab(parseInitialTab(originState?.tab));
    }, [courseId, originState?.tab]);

    useEffect(() => {
        void loadCourseData();
        return () => {
            reqIdRef.current += 1;
        };
    }, [loadCourseData]);

    const handleTabChange = useCallback(
        (nextTab: CourseDetailTab) => {
            setActiveTab(nextTab);
            if (nextTab !== 'modules') {
                setInspectedMaterial(null);
            }
            if (courseId) {
                trackAction('viewCourseTab', { courseId, tab: nextTab });
            }
        },
        [courseId, trackAction],
    );

    const handleBack = useCallback(() => {
        if (originState) {
            navigateTo(originState.originRoute, originState.originParams, {
                reason: 'teacher_course_detail_return',
                state: createTeacherOriginState(originState),
            });
            return;
        }
        navigateTo('TEACHER_COURSES', {}, { reason: 'back_to_courses' });
    }, [navigateTo, originState]);

    const buildCourseOriginState = useCallback(
        () =>
            createTeacherOriginState({
                originRoute: 'TEACHER_COURSE_DETAIL',
                originLabel: course?.name || 'Course',
                originParams: courseId ? { courseId } : undefined,
                tab: activeTab,
            }),
        [activeTab, course?.name, courseId],
    );

    const handleCopyCode = useCallback(async () => {
        if (!course?.code) return;
        const copied = await writeText(course.code);
        if (copied) {
            trackAction('copyCourseCode', { courseId: course.id });
            toast.success(`Copied course code ${course.code}.`);
        } else {
            toast.error('Could not copy course code.');
        }
    }, [course, trackAction, writeText]);

    const handleCreateAnnouncement = async (data: {
        title: string;
        content: string;
        attachments: { name: string; url: string; type: string; size?: number }[];
        targetClassIds: string[];
    }) => {
        if (!course || !user?.uid) return;

        trackAction('addAnnouncement', { courseId: course.id });
        setIsSubmittingAnnouncement(true);
        try {
            const result = await createCourseAnnouncement({
                courseId: course.id,
                courseName: course.name,
                teacherId: user.uid,
                teacherName: profile?.displayName || user.displayName || 'Teacher',
                title: data.title,
                content: data.content,
                attachments: data.attachments,
                targetClassIds: data.targetClassIds,
            });

            if (result.success) {
                toast.success('Announcement posted.');
                void result.deliveryPromise
                    ?.then((delivery) => {
                        if (
                            delivery.delivered > 0 &&
                            delivery.failed + delivery.unknown + delivery.unattempted === 0
                        ) {
                            toast.info(`${delivery.delivered} student notifications sent.`);
                        } else if (delivery.delivered > 0) {
                            toast.warning(
                                `${delivery.delivered} notifications sent; ${delivery.failed + delivery.unknown + delivery.unattempted} others were not confirmed.`,
                            );
                        } else if (delivery.status === 'skipped' && delivery.unattempted === 0) {
                            toast.info('No eligible enrolled students to notify.');
                        } else {
                            toast.warning('Notification delivery could not be confirmed.');
                        }
                    })
                    .catch(() => toast.warning('Notification delivery could not be confirmed.'));
                setIsCreatingAnnouncement(false);
                const updated = await getCourseAnnouncements(course.id);
                setAnnouncements(updated);
            } else {
                throw new Error(result.error);
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not post announcement.');
        } finally {
            setIsSubmittingAnnouncement(false);
        }
    };

    const handleToggleAutoApprove = async (nextVal: boolean) => {
        if (!course) return;
        const previousVal = Boolean(course.autoApproveWithCode);
        setCourse({ ...course, autoApproveWithCode: nextVal });
        trackAction('editCourse', { courseId: course.id, setting: 'autoApproveWithCode' });
        try {
            const result = await updateCourse(course.id, { autoApproveWithCode: nextVal });
            if (!result.success) {
                throw new Error(result.error || 'Could not update enrollment flow.');
            }
            toast.success('Enrollment flow updated.');
        } catch (err) {
            setCourse((current) =>
                current ? { ...current, autoApproveWithCode: previousVal } : current,
            );
            toast.error(err instanceof Error ? err.message : 'Could not update enrollment flow.');
        }
    };

    const handleCommitLifecycle = async () => {
        if (!course || !lifecycleConfirm) return;
        setLifecycleBusy(true);
        try {
            if (lifecycleConfirm === 'archive') {
                const res = await archiveCourse(course.id);
                if (!res.success) {
                    toast.error(res.error || 'Could not archive course.');
                    return;
                }
                trackAction('archiveCourse', { courseId: course.id });
                toast.success(`Archived course "${course.name}".`);
                setLifecycleConfirm(null);
                await loadCourseData();
                return;
            }

            if (lifecycleConfirm === 'restore') {
                const res = await restoreCourse(course.id);
                if (!res.success) {
                    toast.error(res.error || 'Could not restore course.');
                    return;
                }
                trackAction('restoreCourse', { courseId: course.id });
                toast.success(`Restored course "${course.name}".`);
                setLifecycleConfirm(null);
                await loadCourseData();
                return;
            }

            const res = await hardDeleteCourse(course.id);
            if (!res.success) {
                toast.error(res.error || 'Could not delete course.');
                return;
            }
            trackAction('deleteCourse', { courseId: course.id });
            toast.success(`Permanently deleted course "${course.name}".`);
            setLifecycleConfirm(null);
            navigateTo('TEACHER_COURSES', {}, { reason: 'course_deleted' });
        } catch (err) {
            console.error('Error updating course lifecycle:', err);
            toast.error('An unexpected error occurred.');
        } finally {
            setLifecycleBusy(false);
        }
    };

    const handleStartModuleSession = useCallback(
        (module: Module) => {
            trackAction('startModuleSession', { courseId: course?.id, moduleId: module.id });
            setSelectedModule(module);
            setIsSessionModalOpen(true);
        },
        [course?.id, trackAction],
    );

    const handleInspectMaterial = useCallback(
        (material: ExtendedMaterial) => {
            setInspectedMaterial({
                materialId: material.materialId,
                title: material.title,
                courseId: courseId || material.courseId,
                courseName: course?.name,
                moduleId: material.moduleId,
                materialKind: material.materialKind,
                titleSnapshot: material.titleSnapshot || material.title,
                snapshotVersionId: material.snapshotVersionId,
            });
        },
        [course?.name, courseId],
    );

    const classNameMap = useMemo(() => {
        const map = new Map<string, string>();
        for (const cls of classes) {
            map.set(cls.id, cls.name);
        }
        return map;
    }, [classes]);

    const activeDirectEnrollmentCount = useMemo(
        () =>
            enrollments.filter(
                (item) => item.status === 'active' && item.enrollmentType !== 'class-based',
            ).length,
        [enrollments],
    );

    const breadcrumbs = useMemo<readonly TeacherBreadcrumbItem[]>(
        () => [
            { label: 'Home', route: 'TEACHER_HOME' },
            { label: 'Courses', route: 'TEACHER_COURSES' },
            { label: course?.name || 'Course Detail' },
        ],
        [course?.name],
    );

    const backLabel = buildOriginBackLabel(originState, 'Courses');

    const lifecycleConfirmCopy = useMemo(() => {
        if (!course || !lifecycleConfirm) return null;
        if (lifecycleConfirm === 'archive') {
            return {
                title: `Archive "${course.name}"?`,
                message:
                    'Archiving hides this course from the catalog and pauses student access. You can restore it later.',
                confirmLabel: lifecycleBusy ? 'Archiving...' : 'Archive Course',
                tone: 'default' as const,
            };
        }
        if (lifecycleConfirm === 'restore') {
            return {
                title: `Restore "${course.name}"?`,
                message: 'Restoring moves this course back to Active status.',
                confirmLabel: lifecycleBusy ? 'Restoring...' : 'Restore Course',
                tone: 'default' as const,
            };
        }
        return {
            title: `Delete "${course.name}" permanently?`,
            message:
                'This action cannot be undone and removes all modules and material links. Student test records remain preserved.',
            confirmLabel: lifecycleBusy ? 'Deleting...' : 'Delete Permanently',
            tone: 'danger' as const,
        };
    }, [course, lifecycleBusy, lifecycleConfirm]);

    if (authLoading || loading) {
        return (
            <RecordDetailLayout
                route="TEACHER_COURSE_DETAIL"
                pageTitle="Course Detail"
                documentTitle="Course Detail — LuyenTap"
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                mainClassName="teacher-course-detail-page"
            >
                <TeacherStateBlock variant="loading" title="Loading course details..." />
            </RecordDetailLayout>
        );
    }

    if (loadError) {
        return (
            <RecordDetailLayout
                route="TEACHER_COURSE_DETAIL"
                pageTitle="Course Detail"
                documentTitle="Course Detail — LuyenTap"
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                mainClassName="teacher-course-detail-page"
            >
                <TeacherStateBlock
                    variant="error"
                    title={loadError}
                    actionLabel="Retry"
                    onAction={() => void loadCourseData()}
                    secondaryActionLabel={backLabel}
                    onSecondaryAction={handleBack}
                />
            </RecordDetailLayout>
        );
    }

    if (notFound || !course) {
        return (
            <RecordDetailLayout
                route="TEACHER_COURSE_DETAIL"
                pageTitle="Course Detail"
                documentTitle="Course Not Found — LuyenTap"
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                mainClassName="teacher-course-detail-page"
            >
                <TeacherStateBlock
                    variant="empty"
                    title="Course not found"
                    detail="This course may have been deleted or the link is no longer valid."
                    actionLabel={backLabel}
                    onAction={handleBack}
                />
            </RecordDetailLayout>
        );
    }

    const isArchived = Boolean(course.archivedAt);
    const durationLabel = formatCourseDuration(course.duration);
    const hasRequirements = Boolean(course.entranceRequirements || course.graduateTarget);

    const tabItems: TeacherUnderlineTabItem<CourseDetailTab>[] = [
        {
            id: 'modules',
            label: 'Modules',
            icon: <IconList size={15} stroke={1.8} aria-hidden="true" />,
            count: moduleCount,
        },
        {
            id: 'classes_requests',
            label: 'Classes & Requests',
            icon: <IconUsers size={15} stroke={1.8} aria-hidden="true" />,
            count: pendingRequestsCount > 0 ? pendingRequestsCount : linkedClasses.length,
        },
        {
            id: 'announcements',
            label: 'Announcements',
            icon: <IconSpeakerphone size={15} stroke={1.8} aria-hidden="true" />,
            count: announcements.length,
        },
        {
            id: 'settings',
            label: 'Settings',
            icon: <IconSettings size={15} stroke={1.8} aria-hidden="true" />,
        },
    ];

    return (
        <>
            <RecordDetailLayout
                route="TEACHER_COURSE_DETAIL"
                pageTitle={course.name}
                documentTitle={`${course.name} — Courses — LuyenTap`}
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                mainClassName="teacher-course-detail-page"
                inspectorOpen={Boolean(inspectedMaterial)}
                inspector={
                    <CourseMaterialInspector
                        target={inspectedMaterial}
                        mode="split"
                        originState={buildCourseOriginState()}
                        onClose={() => setInspectedMaterial(null)}
                    />
                }
                masthead={
                    <div className="tco-detail-masthead">
                        <div className="tco-detail-masthead__badges">
                            <span className={`tco-pill ${isArchived ? 'is-archived' : 'is-active'}`}>
                                {isArchived ? 'Archived' : 'Active'}
                            </span>
                            {course.type && (
                                <span className="tco-pill is-neutral">{course.type}</span>
                            )}
                            <span className={`tco-pill ${courseVisibilityTone(course.visibility)}`}>
                                {courseVisibilityLabel(course.visibility)}
                            </span>
                            <button
                                type="button"
                                className="tco-code-btn"
                                aria-label={`Copy course code ${course.code}`}
                                title="Copy course code"
                                onClick={() => void handleCopyCode()}
                            >
                                <code>{course.code}</code>
                                <IconCopy size={12} stroke={1.8} aria-hidden="true" />
                            </button>
                            {durationLabel !== '—' && (
                                <span className="tco-pill is-neutral">{durationLabel}</span>
                            )}
                            {hasRequirements && (
                                <span className="tco-pill is-neutral">
                                    {course.entranceRequirements || 'Open'} &rarr;{' '}
                                    {course.graduateTarget || 'Flexible'}
                                </span>
                            )}
                        </div>
                        {course.description && (
                            <p className="tco-detail-masthead__desc">{course.description}</p>
                        )}
                    </div>
                }
                actions={
                    <div className="tco-btn-group">
                        <button
                            type="button"
                            className="tco-btn"
                            onClick={() => {
                                trackAction('editCourse', { courseId: course.id });
                                setIsEditModalOpen(true);
                            }}
                        >
                            <IconPencil size={14} stroke={1.8} aria-hidden="true" />
                            <span>Edit Course</span>
                        </button>
                        <button
                            type="button"
                            className="tco-btn is-primary"
                            onClick={() => {
                                handleTabChange('announcements');
                                setIsCreatingAnnouncement(true);
                            }}
                        >
                            <IconSpeakerphone size={14} stroke={1.8} aria-hidden="true" />
                            <span>Post Announcement</span>
                        </button>
                        {isArchived ? (
                            <button
                                type="button"
                                className="tco-btn"
                                onClick={() => setLifecycleConfirm('restore')}
                            >
                                <IconArchiveOff size={14} stroke={1.8} aria-hidden="true" />
                                <span>Restore</span>
                            </button>
                        ) : (
                            <button
                                type="button"
                                className="tco-btn"
                                onClick={() => setLifecycleConfirm('archive')}
                            >
                                <IconArchive size={14} stroke={1.8} aria-hidden="true" />
                                <span>Archive</span>
                            </button>
                        )}
                    </div>
                }
                tabs={
                    <TeacherUnderlineTabs
                        items={tabItems}
                        activeId={activeTab}
                        onChange={handleTabChange}
                        ariaLabel="Course sections"
                    />
                }
            >
                {activeTab === 'modules' && courseId && (
                    <section role="tabpanel" aria-label="Modules">
                        <ModuleList
                            courseId={courseId}
                            onStartSession={handleStartModuleSession}
                            onInspectMaterial={handleInspectMaterial}
                            selectedMaterialId={inspectedMaterial?.materialId ?? null}
                            onModulesCountChange={setModuleCount}
                        />

                        {selectedModule && (
                            <ModuleSessionModal
                                opened={isSessionModalOpen}
                                onClose={() => {
                                    setIsSessionModalOpen(false);
                                    setSelectedModule(null);
                                }}
                                courseId={courseId}
                                courseName={course.name}
                                moduleId={selectedModule.id}
                                moduleName={selectedModule.name}
                            />
                        )}
                    </section>
                )}

                {activeTab === 'classes_requests' && courseId && (
                    <section role="tabpanel" aria-label="Classes & Requests" className="tco-tab-stack">
                        <div className="tco-section">
                            <div className="tco-section-bar">
                                <div className="tco-section-bar__title">
                                    <h2 className="tco-section-heading">
                                        Pending Enrollment Requests
                                    </h2>
                                    {pendingRequestsCount > 0 && (
                                        <span className="tco-pill is-warm">
                                            {pendingRequestsCount}
                                        </span>
                                    )}
                                </div>
                            </div>
                            <RequestReviewList courseId={courseId} courseName={course.name} />
                        </div>

                        <div className="tco-section">
                            <div className="tco-section-bar">
                                <div className="tco-section-bar__title">
                                    <h2 className="tco-section-heading">
                                        Linked Classes &amp; Enrollments
                                    </h2>
                                    <span className="tco-pill is-neutral">
                                        {linkedClasses.length}{' '}
                                        {linkedClasses.length === 1 ? 'class' : 'classes'}
                                    </span>
                                    <span className="tco-pill is-active">
                                        {activeDirectEnrollmentCount} direct{' '}
                                        {activeDirectEnrollmentCount === 1
                                            ? 'enrollment'
                                            : 'enrollments'}
                                    </span>
                                </div>
                            </div>

                            {linkedClasses.length === 0 ? (
                                <TeacherStateBlock
                                    variant="empty"
                                    title="No classes linked to this course yet"
                                    detail="Open any class in Classes to link this course for automatic student delivery."
                                    compact
                                />
                            ) : (
                                <div className="tco-linked-grid">
                                    {linkedClasses.map((link) => {
                                        const resolvedName =
                                            classNameMap.get(link.classId) || 'Class';
                                        const isExpired =
                                            typeof link.expiresAt === 'number' &&
                                            link.expiresAt < Date.now();
                                        return (
                                            <article key={link.id} className="tco-linked-card">
                                                <div className="tco-linked-card__info">
                                                    <span className="tco-linked-card__name">
                                                        {resolvedName}
                                                    </span>
                                                    <div className="tco-row-meta">
                                                        {link.expiresAt ? (
                                                            <span
                                                                className={
                                                                    isExpired
                                                                        ? 'tco-pill is-warm'
                                                                        : undefined
                                                                }
                                                            >
                                                                {isExpired ? 'Expired' : 'Expires'}{' '}
                                                                {formatCourseVietnamDate(
                                                                    link.expiresAt,
                                                                )}
                                                            </span>
                                                        ) : (
                                                            <span>No expiry</span>
                                                        )}
                                                        {link.isAutoEnroll && (
                                                            <span className="tco-pill is-active">
                                                                Auto-enroll
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                                <button
                                                    type="button"
                                                    className="tco-btn is-compact"
                                                    onClick={() => {
                                                        trackAction('openLinkedClass', {
                                                            courseId: course.id,
                                                            classId: link.classId,
                                                        });
                                                        navigateTo(
                                                            'TEACHER_CLASS_DETAIL',
                                                            { classId: link.classId },
                                                            {
                                                                reason: 'open_linked_class_from_course',
                                                                state: buildCourseOriginState(),
                                                            },
                                                        );
                                                    }}
                                                >
                                                    <span>Open Class</span>
                                                    <IconArrowUpRight
                                                        size={13}
                                                        stroke={1.8}
                                                        aria-hidden="true"
                                                    />
                                                </button>
                                            </article>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </section>
                )}

                {activeTab === 'announcements' && (
                    <section role="tabpanel" aria-label="Announcements" className="tco-tab-stack">
                        <div className="tco-section-bar">
                            <div className="tco-section-bar__title">
                                <h2 className="tco-section-heading">Course Announcements</h2>
                                <span className="tco-pill is-neutral">{announcements.length}</span>
                            </div>
                            {!isCreatingAnnouncement && (
                                <button
                                    type="button"
                                    className="tco-btn is-primary"
                                    onClick={() => setIsCreatingAnnouncement(true)}
                                >
                                    <IconPlus size={15} stroke={2} aria-hidden="true" />
                                    <span>Post Announcement</span>
                                </button>
                            )}
                        </div>

                        {isCreatingAnnouncement ? (
                            <div className="tco-composer-card">
                                <CourseAnnouncementEditor
                                    courseName={course.name}
                                    classes={classes}
                                    onSubmit={handleCreateAnnouncement}
                                    onCancel={() => setIsCreatingAnnouncement(false)}
                                    isSubmitting={isSubmittingAnnouncement}
                                />
                            </div>
                        ) : announcements.length === 0 ? (
                            <TeacherStateBlock
                                variant="empty"
                                title="No announcements yet"
                                detail="Keep enrolled students updated by posting your first course announcement."
                                actionLabel="Post Announcement"
                                onAction={() => setIsCreatingAnnouncement(true)}
                                compact
                            />
                        ) : (
                            <div className="tco-announcement-list">
                                {announcements.map((announcement) => (
                                    <article
                                        key={announcement.id}
                                        className="tco-announcement-card"
                                    >
                                        <div className="tco-announcement-card__head">
                                            <div>
                                                <h3 className="tco-announcement-card__title">
                                                    {announcement.title}
                                                </h3>
                                                <div className="tco-row-meta">
                                                    <IconClock
                                                        size={12}
                                                        stroke={1.8}
                                                        aria-hidden="true"
                                                    />
                                                    <span>
                                                        {formatCourseVietnamDate(
                                                            announcement.createdAt,
                                                        )}
                                                    </span>
                                                </div>
                                            </div>
                                            <span className="tco-pill is-neutral">
                                                {(Array.isArray(announcement.targetClassIds)
                                                    ? announcement.targetClassIds.length > 0
                                                    : Boolean(
                                                          announcement.targetClassIds &&
                                                              Object.keys(announcement.targetClassIds)
                                                                  .length > 0,
                                                      ))
                                                    ? 'Selected classes'
                                                    : 'All enrolled students'}
                                            </span>
                                        </div>

                                        <RichContent
                                            className="tco-announcement-card__body"
                                            content={formatAnnouncementBodyHtml(announcement.content)}
                                            format="html"
                                        />

                                        {announcement.attachments &&
                                            announcement.attachments.length > 0 && (
                                                <div className="tco-announcement-card__attachments">
                                                    {announcement.attachments.map((att, idx) => (
                                                        <a
                                                            key={`${att.url}-${idx}`}
                                                            href={att.url}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="tco-attachment-link"
                                                        >
                                                            <IconExternalLink
                                                                size={12}
                                                                stroke={1.8}
                                                                aria-hidden="true"
                                                            />
                                                            <span>{att.name}</span>
                                                        </a>
                                                    ))}
                                                </div>
                                            )}

                                        <div className="tco-announcement-card__foot">
                                            <span>{announcement.teacherName || 'Teacher'}</span>
                                        </div>
                                    </article>
                                ))}
                            </div>
                        )}
                    </section>
                )}

                {activeTab === 'settings' && courseId && (
                    <section role="tabpanel" aria-label="Settings" className="tco-tab-stack">
                        <div className="tco-settings-panel">
                            <h2 className="tco-section-heading">Practice Settings</h2>
                            <PracticeSettingsModal
                                inline
                                opened={true}
                                onClose={() => {}}
                                courseId={courseId}
                            />
                        </div>

                        <div className="tco-settings-panel">
                            <h2 className="tco-section-heading">Enrollment Flow</h2>
                            <div className="tco-settings-row">
                                <div className="tco-settings-row__copy">
                                    <span className="tco-settings-row__title">
                                        <IconShieldCheck
                                            size={15}
                                            stroke={1.8}
                                            aria-hidden="true"
                                            style={{ verticalAlign: 'text-bottom', marginRight: 6 }}
                                        />
                                        Auto-approve with code
                                    </span>
                                    <p className="tco-settings-row__desc">
                                        When enabled, students who enter the correct course code for
                                        a protected course are enrolled automatically without manual
                                        review.
                                    </p>
                                </div>
                                <label className="tco-switch-label">
                                    <input
                                        type="checkbox"
                                        role="switch"
                                        aria-label="Auto-approve with code"
                                        className="tco-switch-input"
                                        checked={Boolean(course.autoApproveWithCode)}
                                        onChange={(event) =>
                                            void handleToggleAutoApprove(
                                                event.currentTarget.checked,
                                            )
                                        }
                                    />
                                </label>
                            </div>
                        </div>

                        {course.note && (
                            <div className="tco-settings-panel">
                                <div className="tco-section-bar">
                                    <h2 className="tco-section-heading">Private Notes</h2>
                                    <button
                                        type="button"
                                        className="tco-btn is-compact"
                                        onClick={() => setIsEditModalOpen(true)}
                                    >
                                        <IconPencil size={13} stroke={1.8} aria-hidden="true" />
                                        <span>Edit Course</span>
                                    </button>
                                </div>
                                <p className="tco-private-note">{course.note}</p>
                            </div>
                        )}

                        <div className="tco-settings-panel is-danger">
                            <h2 className="tco-section-heading">Lifecycle &amp; Danger Zone</h2>
                            {!isArchived ? (
                                <div className="tco-settings-row">
                                    <div className="tco-settings-row__copy">
                                        <span className="tco-settings-row__title">
                                            Archive Course
                                        </span>
                                        <p className="tco-settings-row__desc">
                                            Hide this course from the catalog and pause student
                                            access. You can restore it later.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        className="tco-btn is-danger-outline"
                                        onClick={() => setLifecycleConfirm('archive')}
                                    >
                                        <IconArchive size={14} stroke={1.8} aria-hidden="true" />
                                        <span>Archive Course</span>
                                    </button>
                                </div>
                            ) : (
                                <>
                                    <div className="tco-settings-row">
                                        <div className="tco-settings-row__copy">
                                            <span className="tco-settings-row__title">
                                                Restore Course
                                            </span>
                                            <p className="tco-settings-row__desc">
                                                Return this course to Active status so it can be
                                                delivered again.
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            className="tco-btn"
                                            onClick={() => setLifecycleConfirm('restore')}
                                        >
                                            <IconArchiveOff
                                                size={14}
                                                stroke={1.8}
                                                aria-hidden="true"
                                            />
                                            <span>Restore Course</span>
                                        </button>
                                    </div>
                                    <div className="tco-settings-row">
                                        <div className="tco-settings-row__copy">
                                            <span className="tco-settings-row__title">
                                                Delete Permanently
                                            </span>
                                            <p className="tco-settings-row__desc">
                                                Permanently remove this course, its modules, and
                                                material links. Historical student test records are
                                                preserved.
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            className="tco-btn is-danger-outline"
                                            onClick={() => setLifecycleConfirm('delete')}
                                        >
                                            <IconTrash size={14} stroke={1.8} aria-hidden="true" />
                                            <span>Delete Permanently</span>
                                        </button>
                                    </div>
                                </>
                            )}
                        </div>
                    </section>
                )}
            </RecordDetailLayout>

            <CourseCreateModal
                opened={isEditModalOpen}
                onClose={() => setIsEditModalOpen(false)}
                onSuccess={() => {
                    setIsEditModalOpen(false);
                    void loadCourseData();
                }}
                courseToEdit={course}
            />

            <TeacherConfirmDialog
                open={Boolean(lifecycleConfirm && lifecycleConfirmCopy)}
                title={lifecycleConfirmCopy?.title ?? 'Confirm action'}
                message={lifecycleConfirmCopy?.message ?? ''}
                confirmLabel={lifecycleConfirmCopy?.confirmLabel}
                tone={lifecycleConfirmCopy?.tone}
                busy={lifecycleBusy}
                onCancel={() => {
                    if (!lifecycleBusy) setLifecycleConfirm(null);
                }}
                onConfirm={handleCommitLifecycle}
            />
        </>
    );
};

export default TeacherCourseProfilePage;
