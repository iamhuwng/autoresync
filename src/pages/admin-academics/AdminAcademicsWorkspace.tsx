import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { get, ref } from 'firebase/database';
import {
    IconArchive,
    IconArchiveOff,
    IconBook2,
    IconRefresh,
    IconSearch,
    IconTrash,
    IconUserPlus,
    IconUsersGroup,
} from '@tabler/icons-react';
import { database } from '../../services/firebase';
import { deleteClass } from '../../services/classManager';
import {
    archiveCourse,
    getAllCourses,
    hardDeleteCourse,
    restoreCourse,
} from '../../services/courseManager';
import { getAllUsersSecure } from '../../services/userService';
import { logAuditEvent } from '../../services/auditService';
import { withRestoreGuard } from '../../services/restoreGuard';
import { useSecureService } from '../../hooks/useSecureService';
import { ROUTES } from '../../constants/routes';
import type { ClassStatus } from '../../types/class.types';
import type { Course } from '../../types/course.types';
import type { UserProfile } from '../../types/user.types';
import {
    AdminContextualInspector,
    AdminDangerConfirmDialog,
    AdminLedgerTable,
    AdminPageHeader,
    AdminStateBlock,
    AdminStatusPill,
    AdminUnderlineTabs,
    type AdminDangerImpactItem,
    type AdminStatusTone,
} from '../../components/admin/shell';
import { AdminEnrollmentModal } from '../../components/admin/AdminEnrollmentModal';
import { toast } from '../../components/modern/ToastNotification';
import '../../components/admin/admin-warm-matte.css';

export type AcademicsTab = 'classes' | 'courses';
type ClassStatusFilter = 'all' | 'active' | 'archived' | 'deleted';
type CourseStatusFilter = 'all' | 'active' | 'archived';

interface AdminClassRow {
    readonly id: string;
    readonly name: string;
    readonly classCode: string;
    readonly ownerId: string;
    readonly status: ClassStatus;
    readonly activeStudentCount: number;
    readonly pendingStudentCount: number;
    readonly totalStudentCount: number;
    readonly linkedCourseId: string | null;
    readonly createdAt: number;
}

type ConfirmActionState =
    | { readonly kind: 'soft-delete-class'; readonly item: AdminClassRow }
    | { readonly kind: 'archive-course'; readonly item: Course }
    | { readonly kind: 'restore-course'; readonly item: Course }
    | { readonly kind: 'hard-delete-course'; readonly item: Course };

export interface AdminAcademicsWorkspaceProps {
    readonly defaultTab?: AcademicsTab;
}

const ICT_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
});

function formatIctTimestamp(timestamp?: number | null): string {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
        return 'Not set';
    }
    return `${ICT_DATETIME_FORMATTER.format(new Date(timestamp))} ICT`;
}

function normalizeClassStatus(raw: unknown): ClassStatus {
    switch (raw) {
        case 'active':
        case 'paused':
        case 'archived':
        case 'deleted':
            return raw;
        case 'waiting':
        case 'in-progress':
        case 'inactive':
            return 'active';
        case 'completed':
        case 'results':
            return 'archived';
        default:
            return 'active';
    }
}

function parseClassRows(rawValue: unknown): AdminClassRow[] {
    if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
        return [];
    }

    const rows: AdminClassRow[] = [];
    for (const [id, entry] of Object.entries(rawValue as Record<string, unknown>)) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            continue;
        }
        const record = entry as Record<string, unknown>;
        const studentsObj =
            record.students && typeof record.students === 'object' && !Array.isArray(record.students)
                ? (record.students as Record<string, Record<string, unknown>>)
                : {};

        let activeStudentCount = 0;
        let pendingStudentCount = 0;
        let totalStudentCount = 0;
        for (const student of Object.values(studentsObj)) {
            if (!student || typeof student !== 'object') continue;
            const status = typeof student.status === 'string' ? student.status : 'active';
            if (status === 'removed') continue;
            totalStudentCount += 1;
            if (status === 'pending_approval') {
                pendingStudentCount += 1;
            } else {
                activeStudentCount += 1;
            }
        }

        const ownerId =
            (typeof record.createdBy === 'string' && record.createdBy) ||
            (typeof record.ownerId === 'string' && record.ownerId) ||
            (typeof record.teacherId === 'string' && record.teacherId) ||
            '';

        const linkedCourseId =
            (typeof record.courseId === 'string' && record.courseId) ||
            (typeof record.linkedCourseId === 'string' && record.linkedCourseId) ||
            null;

        const createdAt =
            typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)
                ? record.createdAt
                : 0;

        rows.push({
            id,
            name:
                (typeof record.name === 'string' && record.name.trim()) ||
                (typeof record.className === 'string' && record.className.trim()) ||
                'Untitled Class',
            classCode:
                (typeof record.classCode === 'string' && record.classCode.trim()) ||
                (typeof record.sessionCode === 'string' && record.sessionCode.trim()) ||
                id.slice(0, 6).toUpperCase(),
            ownerId,
            status: normalizeClassStatus(record.status),
            activeStudentCount,
            pendingStudentCount,
            totalStudentCount,
            linkedCourseId,
            createdAt,
        });
    }

    rows.sort((a, b) => b.createdAt - a.createdAt);
    return rows;
}

function aggregateActiveEnrollments(rawValue: unknown): Map<string, number> {
    const counts = new Map<string, number>();
    if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
        return counts;
    }

    for (const entry of Object.values(rawValue as Record<string, unknown>)) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const record = entry as Record<string, unknown>;
        const courseId = typeof record.courseId === 'string' ? record.courseId : '';
        if (!courseId) continue;
        const status = typeof record.status === 'string' ? record.status : 'active';
        if (status === 'active') {
            counts.set(courseId, (counts.get(courseId) ?? 0) + 1);
        }
    }
    return counts;
}

function aggregateCourseModules(rawValue: unknown): Map<string, number> {
    const counts = new Map<string, number>();
    if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
        return counts;
    }

    for (const entry of Object.values(rawValue as Record<string, unknown>)) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const record = entry as Record<string, unknown>;
        const courseId = typeof record.courseId === 'string' ? record.courseId : '';
        if (!courseId) continue;
        counts.set(courseId, (counts.get(courseId) ?? 0) + 1);
    }
    return counts;
}

function getClassStatusTone(status: ClassStatus): AdminStatusTone {
    switch (status) {
        case 'active':
            return 'healthy';
        case 'paused':
            return 'warning';
        case 'archived':
            return 'neutral';
        case 'deleted':
            return 'danger';
    }
}

function formatClassStatusLabel(status: ClassStatus): string {
    switch (status) {
        case 'active':
            return 'Active';
        case 'paused':
            return 'Paused';
        case 'archived':
            return 'Archived';
        case 'deleted':
            return 'Deleted';
    }
}

function formatVisibilityLabel(visibility: Course['visibility']): string {
    switch (visibility) {
        case 'public':
            return 'Public';
        case 'protected':
            return 'Protected';
        case 'private':
        default:
            return 'Private';
    }
}

const guardedDeleteClass = withRestoreGuard('AdminSoftDeleteClass', false)(
    async (classId: string) => deleteClass(classId)
);

export const AdminAcademicsWorkspace: React.FC<AdminAcademicsWorkspaceProps> = ({
    defaultTab = 'classes',
}) => {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { authContext } = useSecureService();
    const authContextRef = useRef(authContext);
    authContextRef.current = authContext;

    const rawTab = searchParams.get('tab');
    const activeTab: AcademicsTab =
        rawTab === 'classes' || rawTab === 'courses' ? rawTab : defaultTab;
    const inspectId = searchParams.get('inspect') ?? '';

    const [classes, setClasses] = useState<AdminClassRow[]>([]);
    const [courses, setCourses] = useState<Course[]>([]);
    const [usersById, setUsersById] = useState<Map<string, UserProfile>>(new Map());
    const [enrollmentCounts, setEnrollmentCounts] = useState<Map<string, number>>(new Map());
    const [moduleCounts, setModuleCounts] = useState<Map<string, number>>(new Map());
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [partialNotice, setPartialNotice] = useState<string | null>(null);

    const [classSearch, setClassSearch] = useState('');
    const [classStatusFilter, setClassStatusFilter] = useState<ClassStatusFilter>('all');

    const [courseSearch, setCourseSearch] = useState('');
    const [courseStatusFilter, setCourseStatusFilter] = useState<CourseStatusFilter>('all');
    const [courseTeacherFilter, setCourseTeacherFilter] = useState('all');
    const [courseTypeFilter, setCourseTypeFilter] = useState('all');

    const [confirmAction, setConfirmAction] = useState<ConfirmActionState | null>(null);
    const [actionBusy, setActionBusy] = useState(false);
    const [enrollCourse, setEnrollCourse] = useState<Course | null>(null);

    const loadData = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        setPartialNotice(null);

        const [
            classesResult,
            coursesResult,
            enrollmentsResult,
            modulesResult,
            usersResult,
        ] = await Promise.allSettled([
            get(ref(database, 'classes')),
            getAllCourses(),
            get(ref(database, 'course_enrollments')),
            get(ref(database, 'course_modules')),
            getAllUsersSecure(authContextRef.current),
        ]);

        const warnings: string[] = [];

        if (classesResult.status === 'fulfilled') {
            setClasses(parseClassRows(classesResult.value.val()));
        } else {
            warnings.push('classes');
        }

        if (coursesResult.status === 'fulfilled') {
            setCourses(coursesResult.value);
        } else {
            warnings.push('courses');
        }

        if (enrollmentsResult.status === 'fulfilled') {
            setEnrollmentCounts(aggregateActiveEnrollments(enrollmentsResult.value.val()));
        } else {
            warnings.push('enrollment counts');
        }

        if (modulesResult.status === 'fulfilled') {
            setModuleCounts(aggregateCourseModules(modulesResult.value.val()));
        }

        if (usersResult.status === 'fulfilled') {
            const map = new Map<string, UserProfile>();
            for (const user of usersResult.value) {
                if (user?.uid) {
                    map.set(user.uid, user as UserProfile);
                }
            }
            setUsersById(map);
        } else {
            warnings.push('owner directory');
        }

        if (classesResult.status === 'rejected' && coursesResult.status === 'rejected') {
            setLoadError('Could not load classes and courses from the database.');
        } else if (warnings.length > 0) {
            setPartialNotice(`Some data could not be loaded: ${warnings.join(', ')}.`);
        }

        setLoading(false);
    }, []);

    useEffect(() => {
        void loadData();
    }, [loadData]);

    const coursesById = useMemo(() => {
        const map = new Map<string, Course>();
        for (const course of courses) {
            map.set(course.id, course);
        }
        return map;
    }, [courses]);

    const resolveOwnerLabel = useCallback(
        (ownerId?: string | null): string => {
            if (!ownerId) return 'Unassigned';
            const user = usersById.get(ownerId);
            if (!user) return ownerId;
            return user.displayName?.trim() || user.email?.trim() || ownerId;
        },
        [usersById]
    );

    const updateRouteState = useCallback(
        (nextTab: AcademicsTab, nextInspect?: string | null) => {
            const next = new URLSearchParams(searchParams);
            next.set('tab', nextTab);
            if (nextInspect) {
                next.set('inspect', nextInspect);
            } else {
                next.delete('inspect');
            }
            setSearchParams(next, { replace: true });
        },
        [searchParams, setSearchParams]
    );

    const openOwnerProfile = useCallback(
        (ownerId: string) => {
            if (!ownerId) return;
            navigate(`${ROUTES.ADMIN_PEOPLE}?inspect=${encodeURIComponent(ownerId)}`);
        },
        [navigate]
    );

    const filteredClasses = useMemo(() => {
        const query = classSearch.trim().toLowerCase();
        return classes.filter((item) => {
            if (classStatusFilter !== 'all' && item.status !== classStatusFilter) {
                return false;
            }
            if (!query) return true;
            const ownerName = resolveOwnerLabel(item.ownerId).toLowerCase();
            const linkedCourseName = item.linkedCourseId
                ? (coursesById.get(item.linkedCourseId)?.name ?? '').toLowerCase()
                : '';
            return (
                item.name.toLowerCase().includes(query) ||
                item.classCode.toLowerCase().includes(query) ||
                ownerName.includes(query) ||
                linkedCourseName.includes(query)
            );
        });
    }, [classes, classSearch, classStatusFilter, coursesById, resolveOwnerLabel]);

    const availableCourseTypes = useMemo(() => {
        const types = new Set<string>();
        for (const course of courses) {
            if (course.type) types.add(course.type);
        }
        return Array.from(types).sort((a, b) => a.localeCompare(b));
    }, [courses]);

    const availableTeachers = useMemo(() => {
        const teacherIds = new Set<string>();
        for (const course of courses) {
            if (course.ownerId) teacherIds.add(course.ownerId);
        }
        return Array.from(teacherIds)
            .map((uid) => ({ uid, label: resolveOwnerLabel(uid) }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }, [courses, resolveOwnerLabel]);

    const filteredCourses = useMemo(() => {
        const query = courseSearch.trim().toLowerCase();
        return courses.filter((course) => {
            const isArchived = Boolean(course.archivedAt);
            if (courseStatusFilter === 'active' && isArchived) return false;
            if (courseStatusFilter === 'archived' && !isArchived) return false;
            if (courseTeacherFilter !== 'all' && course.ownerId !== courseTeacherFilter) {
                return false;
            }
            if (courseTypeFilter !== 'all' && course.type !== courseTypeFilter) {
                return false;
            }
            if (!query) return true;
            const ownerName = resolveOwnerLabel(course.ownerId).toLowerCase();
            return (
                course.name.toLowerCase().includes(query) ||
                (course.code || '').toLowerCase().includes(query) ||
                (course.type || '').toLowerCase().includes(query) ||
                ownerName.includes(query)
            );
        });
    }, [
        courses,
        courseSearch,
        courseStatusFilter,
        courseTeacherFilter,
        courseTypeFilter,
        resolveOwnerLabel,
    ]);

    const inspectedClass = useMemo(() => {
        if (activeTab !== 'classes' || !inspectId) return null;
        return classes.find((item) => item.id === inspectId) ?? null;
    }, [activeTab, classes, inspectId]);

    const inspectedCourse = useMemo(() => {
        if (activeTab !== 'courses' || !inspectId) return null;
        return courses.find((course) => course.id === inspectId) ?? null;
    }, [activeTab, courses, inspectId]);

    const handleConfirmAction = useCallback(async () => {
        if (!confirmAction) return;
        setActionBusy(true);
        try {
            if (confirmAction.kind === 'soft-delete-class') {
                const target = confirmAction.item;
                const deleted = await guardedDeleteClass(target.id);
                if (!deleted) {
                    toast.error('Class could not be soft-deleted. Check restore status and permissions.');
                    return;
                }
                logAuditEvent(
                    {
                        action: 'DELETE',
                        target: 'class',
                        targetId: target.id,
                        details: {
                            operation: 'soft_delete_class',
                            classCode: target.classCode,
                            activeStudentCount: target.activeStudentCount,
                            linkedCourseId: target.linkedCourseId,
                        },
                    },
                    authContextRef.current
                );
                toast.success(`Class "${target.name}" was soft-deleted.`);
                setConfirmAction(null);
                updateRouteState('classes', null);
                await loadData();
                return;
            }

            if (confirmAction.kind === 'archive-course') {
                const target = confirmAction.item;
                const result = await archiveCourse(target.id);
                if (!result.success) {
                    toast.error(result.error || 'Could not archive course.');
                    return;
                }
                logAuditEvent(
                    {
                        action: 'STATUS_CHANGE',
                        target: 'course',
                        targetId: target.id,
                        details: {
                            operation: 'archive_course',
                            courseCode: target.code,
                            activeEnrollments: enrollmentCounts.get(target.id) ?? 0,
                        },
                    },
                    authContextRef.current
                );
                toast.success(`Course "${target.name}" archived.`);
                setConfirmAction(null);
                await loadData();
                return;
            }

            if (confirmAction.kind === 'restore-course') {
                const target = confirmAction.item;
                const result = await restoreCourse(target.id);
                if (!result.success) {
                    toast.error(result.error || 'Could not restore course.');
                    return;
                }
                logAuditEvent(
                    {
                        action: 'STATUS_CHANGE',
                        target: 'course',
                        targetId: target.id,
                        details: {
                            operation: 'restore_course',
                            courseCode: target.code,
                        },
                    },
                    authContextRef.current
                );
                toast.success(`Course "${target.name}" restored.`);
                setConfirmAction(null);
                await loadData();
                return;
            }

            if (confirmAction.kind === 'hard-delete-course') {
                const target = confirmAction.item;
                const result = await hardDeleteCourse(target.id);
                if (!result.success) {
                    toast.error(result.error || 'Could not permanently delete course.');
                    return;
                }
                logAuditEvent(
                    {
                        action: 'DELETE',
                        target: 'course',
                        targetId: target.id,
                        details: {
                            operation: 'hard_delete_course',
                            courseCode: target.code,
                            activeEnrollments: enrollmentCounts.get(target.id) ?? 0,
                            moduleCount: moduleCounts.get(target.id) ?? 0,
                        },
                    },
                    authContextRef.current
                );
                toast.success(`Course "${target.name}" permanently deleted.`);
                setConfirmAction(null);
                updateRouteState('courses', null);
                await loadData();
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Action failed.';
            toast.error(message);
        } finally {
            setActionBusy(false);
        }
    }, [confirmAction, enrollmentCounts, loadData, moduleCounts, updateRouteState]);

    const dialogConfig = useMemo(() => {
        if (!confirmAction) return null;

        if (confirmAction.kind === 'soft-delete-class') {
            const linkedCourse = confirmAction.item.linkedCourseId
                ? coursesById.get(confirmAction.item.linkedCourseId)
                : null;
            const impactItems: AdminDangerImpactItem[] = [
                {
                    label: 'Active students',
                    value: String(confirmAction.item.activeStudentCount),
                    tone: confirmAction.item.activeStudentCount > 0 ? 'warning' : 'neutral',
                },
                {
                    label: 'Linked course',
                    value: linkedCourse ? linkedCourse.name : 'None',
                    tone: linkedCourse ? 'warning' : 'neutral',
                },
            ];
            return {
                tier: 'standard' as const,
                tone: 'danger' as const,
                title: `Soft-delete class "${confirmAction.item.name}"`,
                description: (
                    <p style={{ margin: 0 }}>
                        Marks this class as deleted and removes it from active rosters while retaining completed Academic Results.
                    </p>
                ),
                impactItems,
                safetyNotice: 'Audit log entry recorded and guarded by restore-in-progress protection.',
                confirmLabel: 'Soft-delete class',
                confirmationPhrase: undefined,
            };
        }

        if (confirmAction.kind === 'archive-course') {
            const activeCount = enrollmentCounts.get(confirmAction.item.id) ?? 0;
            return {
                tier: 'standard' as const,
                tone: 'warning' as const,
                title: `Archive course "${confirmAction.item.name}"`,
                description: (
                    <p style={{ margin: 0 }}>
                        Moves this course to archived state and schedules its retention window while preserving student records.
                    </p>
                ),
                impactItems: [
                    {
                        label: 'Active enrollments',
                        value: String(activeCount),
                        tone: activeCount > 0 ? ('warning' as const) : ('neutral' as const),
                    },
                ] satisfies AdminDangerImpactItem[],
                safetyNotice: 'Archived courses can be restored before permanent deletion.',
                confirmLabel: 'Archive course',
                confirmationPhrase: undefined,
            };
        }

        if (confirmAction.kind === 'restore-course') {
            return {
                tier: 'standard' as const,
                tone: 'primary' as const,
                title: `Restore course "${confirmAction.item.name}"`,
                description: (
                    <p style={{ margin: 0 }}>
                        Returns this course to active status and clears any scheduled permanent deletion window.
                    </p>
                ),
                impactItems: [
                    {
                        label: 'Course code',
                        value: confirmAction.item.code || confirmAction.item.id,
                        tone: 'neutral' as const,
                    },
                ],
                safetyNotice: undefined,
                confirmLabel: 'Restore course',
                confirmationPhrase: undefined,
            };
        }

        const activeCount = enrollmentCounts.get(confirmAction.item.id) ?? 0;
        const modules = moduleCounts.get(confirmAction.item.id) ?? 0;
        return {
            tier: 'high-impact' as const,
            tone: 'danger' as const,
            title: `Permanently delete "${confirmAction.item.name}"`,
            description: (
                <p style={{ margin: 0 }}>
                    Permanently deletes this course and removes its modules and material links. This action cannot be undone.
                </p>
            ),
            impactItems: [
                {
                    label: 'Active enrollments',
                    value: String(activeCount),
                    tone: activeCount > 0 ? ('danger' as const) : ('neutral' as const),
                },
                {
                    label: 'Modules affected',
                    value: String(modules),
                    tone: modules > 0 ? ('warning' as const) : ('neutral' as const),
                },
            ] satisfies AdminDangerImpactItem[],
            safetyNotice: 'Completed Academic Results remain retained in student history.',
            confirmLabel: 'Delete permanently',
            confirmationPhrase: `DELETE ${confirmAction.item.name}`,
        };
    }, [confirmAction, coursesById, enrollmentCounts, moduleCounts]);

    return (
        <div className="admin-workspace-stage">
            <AdminPageHeader
                title="Classes & Courses"
                meta={
                    <span className="admin-tabular-nums">
                        {classes.length} classes · {courses.length} courses
                    </span>
                }
                actions={
                    <button
                        type="button"
                        className="admin-wm-btn"
                        onClick={() => void loadData()}
                        disabled={loading}
                    >
                        <IconRefresh size={16} stroke={1.8} aria-hidden="true" />
                        <span>Refresh</span>
                    </button>
                }
            />

            <AdminUnderlineTabs<AcademicsTab>
                ariaLabel="Classes and Courses views"
                activeId={activeTab}
                onChange={(nextTab) => updateRouteState(nextTab, null)}
                items={[
                    {
                        id: 'classes',
                        label: 'Classes',
                        icon: <IconUsersGroup size={16} stroke={1.8} aria-hidden="true" />,
                        count: classes.length,
                    },
                    {
                        id: 'courses',
                        label: 'Courses',
                        icon: <IconBook2 size={16} stroke={1.8} aria-hidden="true" />,
                        count: courses.length,
                    },
                ]}
            />

            {partialNotice && (
                <AdminStateBlock
                    variant="partial"
                    title={partialNotice}
                    actionLabel="Retry"
                    onRetry={() => void loadData()}
                    compact
                />
            )}

            {loadError ? (
                <AdminStateBlock
                    variant="error"
                    title={loadError}
                    actionLabel="Retry"
                    onRetry={() => void loadData()}
                />
            ) : loading ? (
                <AdminStateBlock variant="loading" title="Loading classes and courses..." />
            ) : activeTab === 'classes' ? (
                <section className="admin-wm-stack" aria-label="Classes ledger">
                    <div className="admin-sheet admin-wm-stack admin-wm-stack--sm">
                        <div className="admin-wm-group admin-wm-group--between">
                            <div className="admin-wm-input-wrap" style={{ flex: '1 1 240px', minWidth: 0 }}>
                                <span className="admin-wm-input-icon" aria-hidden="true">
                                    <IconSearch size={15} />
                                </span>
                                <input
                                    type="search"
                                    aria-label="Search classes"
                                    className="admin-wm-input admin-wm-input--with-icon"
                                    placeholder="Search class name, code, owner, or linked course..."
                                    value={classSearch}
                                    onChange={(event) => setClassSearch(event.currentTarget.value)}
                                />
                            </div>
                            <div className="admin-chip-row" role="group" aria-label="Filter classes by status">
                                {(['all', 'active', 'archived', 'deleted'] as const).map((status) => (
                                    <button
                                        key={status}
                                        type="button"
                                        className="admin-chip"
                                        aria-pressed={classStatusFilter === status}
                                        onClick={() => setClassStatusFilter(status)}
                                    >
                                        {status === 'all'
                                            ? 'All'
                                            : status.charAt(0).toUpperCase() + status.slice(1)}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {filteredClasses.length === 0 ? (
                        <AdminStateBlock
                            variant="empty"
                            title="No classes match the current filters."
                        />
                    ) : (
                        <AdminLedgerTable label="Classes">
                            <table>
                                <thead>
                                    <tr>
                                        <th scope="col">Class</th>
                                        <th scope="col">Owner</th>
                                        <th scope="col">Status</th>
                                        <th scope="col">Roster</th>
                                        <th scope="col">Linked Course</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredClasses.map((item) => {
                                        const linkedCourse = item.linkedCourseId
                                            ? coursesById.get(item.linkedCourseId)
                                            : null;
                                        const isSelected = inspectedClass?.id === item.id;
                                        return (
                                            <tr
                                                key={item.id}
                                                tabIndex={0}
                                                aria-selected={isSelected}
                                                onClick={() => updateRouteState('classes', item.id)}
                                                onKeyDown={(event) => {
                                                    if (event.key === 'Enter' || event.key === ' ') {
                                                        event.preventDefault();
                                                        updateRouteState('classes', item.id);
                                                    }
                                                }}
                                                style={{
                                                    cursor: 'pointer',
                                                    background: isSelected ? 'var(--admin-accent-soft)' : undefined,
                                                }}
                                            >
                                                <td>
                                                    <div style={{ fontWeight: 600 }}>{item.name}</div>
                                                    <div className="admin-wm-dim admin-tabular-nums">
                                                        {item.classCode}
                                                    </div>
                                                </td>
                                                <td>{resolveOwnerLabel(item.ownerId)}</td>
                                                <td>
                                                    <AdminStatusPill
                                                        tone={getClassStatusTone(item.status)}
                                                        label={formatClassStatusLabel(item.status)}
                                                    />
                                                </td>
                                                <td className="admin-tabular-nums">
                                                    {item.activeStudentCount} active
                                                    {item.pendingStudentCount > 0
                                                        ? ` · ${item.pendingStudentCount} pending`
                                                        : ''}
                                                </td>
                                                <td>{linkedCourse ? linkedCourse.name : 'Unlinked'}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </AdminLedgerTable>
                    )}
                </section>
            ) : (
                <section className="admin-wm-stack" aria-label="Courses ledger">
                    <div className="admin-sheet admin-wm-stack admin-wm-stack--sm">
                        <div className="admin-wm-group">
                            <div className="admin-wm-input-wrap" style={{ flex: '1 1 220px', minWidth: 0 }}>
                                <span className="admin-wm-input-icon" aria-hidden="true">
                                    <IconSearch size={15} />
                                </span>
                                <input
                                    type="search"
                                    aria-label="Search courses"
                                    className="admin-wm-input admin-wm-input--with-icon"
                                    placeholder="Search course name, code, type, or owner..."
                                    value={courseSearch}
                                    onChange={(event) => setCourseSearch(event.currentTarget.value)}
                                />
                            </div>
                            <select
                                aria-label="Filter courses by teacher"
                                className="admin-wm-select"
                                style={{ flex: '0 1 200px', minWidth: '140px' }}
                                value={courseTeacherFilter}
                                onChange={(event) => setCourseTeacherFilter(event.currentTarget.value)}
                            >
                                <option value="all">All teachers</option>
                                {availableTeachers.map((teacher) => (
                                    <option key={teacher.uid} value={teacher.uid}>
                                        {teacher.label}
                                    </option>
                                ))}
                            </select>
                            <select
                                aria-label="Filter courses by type"
                                className="admin-wm-select"
                                style={{ flex: '0 1 170px', minWidth: '130px' }}
                                value={courseTypeFilter}
                                onChange={(event) => setCourseTypeFilter(event.currentTarget.value)}
                            >
                                <option value="all">All types</option>
                                {availableCourseTypes.map((typeName) => (
                                    <option key={typeName} value={typeName}>
                                        {typeName}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="admin-chip-row" role="group" aria-label="Filter courses by status">
                            {(['all', 'active', 'archived'] as const).map((status) => (
                                <button
                                    key={status}
                                    type="button"
                                    className="admin-chip"
                                    aria-pressed={courseStatusFilter === status}
                                    onClick={() => setCourseStatusFilter(status)}
                                >
                                    {status === 'all'
                                        ? 'All'
                                        : status.charAt(0).toUpperCase() + status.slice(1)}
                                </button>
                            ))}
                        </div>
                    </div>

                    {filteredCourses.length === 0 ? (
                        <AdminStateBlock
                            variant="empty"
                            title="No courses match the current filters."
                        />
                    ) : (
                        <AdminLedgerTable label="Courses">
                            <table>
                                <thead>
                                    <tr>
                                        <th scope="col">Course</th>
                                        <th scope="col">Owner</th>
                                        <th scope="col">Type &amp; Visibility</th>
                                        <th scope="col">Enrollments</th>
                                        <th scope="col">Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredCourses.map((course) => {
                                        const activeEnrollments = enrollmentCounts.get(course.id) ?? 0;
                                        const isArchived = Boolean(course.archivedAt);
                                        const isSelected = inspectedCourse?.id === course.id;
                                        return (
                                            <tr
                                                key={course.id}
                                                tabIndex={0}
                                                aria-selected={isSelected}
                                                onClick={() => updateRouteState('courses', course.id)}
                                                onKeyDown={(event) => {
                                                    if (event.key === 'Enter' || event.key === ' ') {
                                                        event.preventDefault();
                                                        updateRouteState('courses', course.id);
                                                    }
                                                }}
                                                style={{
                                                    cursor: 'pointer',
                                                    background: isSelected ? 'var(--admin-accent-soft)' : undefined,
                                                }}
                                            >
                                                <td>
                                                    <div style={{ fontWeight: 600 }}>{course.name}</div>
                                                    <div className="admin-wm-dim admin-tabular-nums">
                                                        {course.code || course.id}
                                                    </div>
                                                </td>
                                                <td>{resolveOwnerLabel(course.ownerId)}</td>
                                                <td>
                                                    <span>{course.type || 'General'}</span>
                                                    <span className="admin-wm-dim">
                                                        {' '}
                                                        · {formatVisibilityLabel(course.visibility)}
                                                    </span>
                                                </td>
                                                <td className="admin-tabular-nums">{activeEnrollments}</td>
                                                <td>
                                                    <AdminStatusPill
                                                        tone={isArchived ? 'warning' : 'healthy'}
                                                        label={isArchived ? 'Archived' : 'Active'}
                                                    />
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </AdminLedgerTable>
                    )}
                </section>
            )}

            <AdminContextualInspector
                open={Boolean(inspectedClass)}
                title={inspectedClass?.name ?? 'Class details'}
                subtitle={inspectedClass ? `Code ${inspectedClass.classCode}` : undefined}
                onClose={() => updateRouteState('classes', null)}
                footer={
                    inspectedClass && inspectedClass.status !== 'deleted' ? (
                        <div className="admin-wm-group admin-wm-group--end">
                            <button
                                type="button"
                                className="admin-wm-btn admin-wm-btn--danger"
                                onClick={() =>
                                    setConfirmAction({
                                        kind: 'soft-delete-class',
                                        item: inspectedClass,
                                    })
                                }
                            >
                                <IconTrash size={15} stroke={1.8} aria-hidden="true" />
                                <span>Soft-Delete Class</span>
                            </button>
                        </div>
                    ) : undefined
                }
            >
                {inspectedClass && (
                    <div className="admin-wm-stack">
                        <div className="admin-wm-group">
                            <AdminStatusPill
                                tone={getClassStatusTone(inspectedClass.status)}
                                label={formatClassStatusLabel(inspectedClass.status)}
                            />
                        </div>

                        <dl className="admin-kv-grid">
                            <div>
                                <dt>Class Code</dt>
                                <dd className="admin-tabular-nums">{inspectedClass.classCode}</dd>
                            </div>
                            <div>
                                <dt>Owner</dt>
                                <dd>
                                    {inspectedClass.ownerId ? (
                                        <button
                                            type="button"
                                            className="admin-entity-link"
                                            onClick={() => openOwnerProfile(inspectedClass.ownerId)}
                                        >
                                            {resolveOwnerLabel(inspectedClass.ownerId)}
                                        </button>
                                    ) : (
                                        'Unassigned'
                                    )}
                                </dd>
                            </div>
                            <div>
                                <dt>Roster Summary</dt>
                                <dd className="admin-tabular-nums">
                                    {inspectedClass.activeStudentCount} active ·{' '}
                                    {inspectedClass.pendingStudentCount} pending ({inspectedClass.totalStudentCount} total)
                                </dd>
                            </div>
                            <div>
                                <dt>Created (ICT)</dt>
                                <dd className="admin-tabular-nums">
                                    {formatIctTimestamp(inspectedClass.createdAt)}
                                </dd>
                            </div>
                            <div>
                                <dt>Linked Course</dt>
                                <dd>
                                    {inspectedClass.linkedCourseId &&
                                    coursesById.has(inspectedClass.linkedCourseId) ? (
                                        <button
                                            type="button"
                                            className="admin-entity-link"
                                            onClick={() =>
                                                updateRouteState('courses', inspectedClass.linkedCourseId)
                                            }
                                        >
                                            {coursesById.get(inspectedClass.linkedCourseId)?.name}
                                        </button>
                                    ) : (
                                        'No linked course'
                                    )}
                                </dd>
                            </div>
                        </dl>
                    </div>
                )}
            </AdminContextualInspector>

            <AdminContextualInspector
                open={Boolean(inspectedCourse)}
                title={inspectedCourse?.name ?? 'Course details'}
                subtitle={inspectedCourse ? inspectedCourse.code || inspectedCourse.id : undefined}
                onClose={() => updateRouteState('courses', null)}
                footer={
                    inspectedCourse ? (
                        <div className="admin-wm-group admin-wm-group--between">
                            <button
                                type="button"
                                className="admin-wm-btn admin-wm-btn--soft"
                                onClick={() => setEnrollCourse(inspectedCourse)}
                            >
                                <IconUserPlus size={15} stroke={1.8} aria-hidden="true" />
                                <span>Enroll Student</span>
                            </button>
                            <div className="admin-wm-group">
                                {inspectedCourse.archivedAt ? (
                                    <button
                                        type="button"
                                        className="admin-wm-btn"
                                        onClick={() =>
                                            setConfirmAction({
                                                kind: 'restore-course',
                                                item: inspectedCourse,
                                            })
                                        }
                                    >
                                        <IconArchiveOff size={15} stroke={1.8} aria-hidden="true" />
                                        <span>Restore</span>
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        className="admin-wm-btn"
                                        onClick={() =>
                                            setConfirmAction({
                                                kind: 'archive-course',
                                                item: inspectedCourse,
                                            })
                                        }
                                    >
                                        <IconArchive size={15} stroke={1.8} aria-hidden="true" />
                                        <span>Archive</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="admin-wm-btn admin-wm-btn--danger"
                                    onClick={() =>
                                        setConfirmAction({
                                            kind: 'hard-delete-course',
                                            item: inspectedCourse,
                                        })
                                    }
                                >
                                    <IconTrash size={15} stroke={1.8} aria-hidden="true" />
                                    <span>Permanent Hard Delete</span>
                                </button>
                            </div>
                        </div>
                    ) : undefined
                }
            >
                {inspectedCourse && (
                    <div className="admin-wm-stack">
                        <div className="admin-wm-group">
                            <AdminStatusPill
                                tone={inspectedCourse.archivedAt ? 'warning' : 'healthy'}
                                label={inspectedCourse.archivedAt ? 'Archived' : 'Active'}
                            />
                            <AdminStatusPill
                                tone="info"
                                label={formatVisibilityLabel(inspectedCourse.visibility)}
                            />
                        </div>

                        <dl className="admin-kv-grid">
                            <div>
                                <dt>Owner</dt>
                                <dd>
                                    {inspectedCourse.ownerId ? (
                                        <button
                                            type="button"
                                            className="admin-entity-link"
                                            onClick={() => openOwnerProfile(inspectedCourse.ownerId)}
                                        >
                                            {resolveOwnerLabel(inspectedCourse.ownerId)}
                                        </button>
                                    ) : (
                                        'Unassigned'
                                    )}
                                </dd>
                            </div>
                            <div>
                                <dt>Course Type</dt>
                                <dd>{inspectedCourse.type || 'General'}</dd>
                            </div>
                            <div>
                                <dt>Duration</dt>
                                <dd className="admin-tabular-nums">
                                    {inspectedCourse.duration
                                        ? `${inspectedCourse.duration.value} ${inspectedCourse.duration.unit}`
                                        : 'Not specified'}
                                </dd>
                            </div>
                            <div>
                                <dt>Active Enrollments</dt>
                                <dd className="admin-tabular-nums">
                                    {enrollmentCounts.get(inspectedCourse.id) ?? 0}
                                </dd>
                            </div>
                            <div>
                                <dt>Modules</dt>
                                <dd className="admin-tabular-nums">
                                    {moduleCounts.get(inspectedCourse.id) ?? 0}
                                </dd>
                            </div>
                            <div>
                                <dt>Archived At (ICT)</dt>
                                <dd className="admin-tabular-nums">
                                    {formatIctTimestamp(inspectedCourse.archivedAt)}
                                </dd>
                            </div>
                            <div>
                                <dt>Hard Delete Window (ICT)</dt>
                                <dd className="admin-tabular-nums">
                                    {formatIctTimestamp(inspectedCourse.hardDeleteAt)}
                                </dd>
                            </div>
                        </dl>
                    </div>
                )}
            </AdminContextualInspector>

            <AdminEnrollmentModal
                opened={Boolean(enrollCourse)}
                onClose={() => setEnrollCourse(null)}
                course={enrollCourse}
                onSuccess={() => {
                    void loadData();
                }}
            />

            {dialogConfig && (
                <AdminDangerConfirmDialog
                    opened={Boolean(confirmAction)}
                    onClose={() => {
                        if (!actionBusy) setConfirmAction(null);
                    }}
                    onConfirm={handleConfirmAction}
                    tier={dialogConfig.tier}
                    tone={dialogConfig.tone}
                    title={dialogConfig.title}
                    description={dialogConfig.description}
                    impactItems={dialogConfig.impactItems}
                    safetyNotice={dialogConfig.safetyNotice}
                    confirmationPhrase={dialogConfig.confirmationPhrase}
                    confirmLabel={dialogConfig.confirmLabel}
                    busy={actionBusy}
                />
            )}
        </div>
    );
};

export default AdminAcademicsWorkspace;
