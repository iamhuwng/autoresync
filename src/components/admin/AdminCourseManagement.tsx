import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    IconSearch,
    IconTrash,
    IconArchive,
    IconUserPlus,
    IconExternalLink,
    IconDotsVertical,
    IconCheck,
} from '@tabler/icons-react';
import {
    getAllCourses,
    archiveCourse,
    hardDeleteCourse,
    restoreCourse,
} from '../../services/courseManager';
import { getAllUsersSecure } from '../../services/userService';
import { getEnrollmentsByCourse } from '../../services/enrollmentManager';
import type { Course } from '../../types/course.types';
import type { UserProfile } from '../../types/user.types';
import { useNavigation } from '../../hooks/useNavigation';
import { useSecureService } from '../../hooks/useSecureService';
import { toast } from '../modern/ToastNotification';
import { TeacherConfirmDialog } from '../teacher-ui/TeacherConfirmDialog';
import { AdminEnrollmentModal } from './AdminEnrollmentModal';
import './admin-warm-matte.css';

interface AdminCourseManagementProps {
    currentUserId: string;
}

type CourseConfirmAction =
    | { type: 'archive'; course: Course }
    | { type: 'hardDelete'; course: Course };

interface CourseRowActionMenuProps {
    course: Course;
    onEnroll: (course: Course) => void;
    onArchive: (course: Course) => void;
    onRestore: (course: Course) => void;
    onHardDelete: (course: Course) => void;
}

const CourseRowActionMenu: React.FC<CourseRowActionMenuProps> = ({
    course,
    onEnroll,
    onArchive,
    onRestore,
    onHardDelete,
}) => {
    const [open, setOpen] = useState(false);
    const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);

    const closeMenu = useCallback((restoreFocus = false) => {
        setOpen(false);
        if (restoreFocus) {
            triggerRef.current?.focus();
        }
    }, []);

    const computePosition = useCallback(() => {
        const trigger = triggerRef.current;
        if (!trigger) return;
        const rect = trigger.getBoundingClientRect();
        const viewportHeight = window.innerHeight || 800;
        const viewportWidth = window.innerWidth || 1280;
        const estimatedHeight = 160;
        const spaceBelow = viewportHeight - rect.bottom;
        const top =
            spaceBelow < estimatedHeight && rect.top > estimatedHeight
                ? Math.max(8, rect.top - estimatedHeight - 4)
                : Math.min(viewportHeight - 48, rect.bottom + 4);
        const right = Math.max(8, viewportWidth - rect.right);
        setMenuPos({ top, right });
    }, []);

    useEffect(() => {
        if (!open) return undefined;

        computePosition();

        const handlePointerDown = (event: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                closeMenu(false);
            }
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeMenu(true);
            }
        };

        const handleViewportChange = () => computePosition();

        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        window.addEventListener('resize', handleViewportChange);
        window.addEventListener('scroll', handleViewportChange, true);

        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('resize', handleViewportChange);
            window.removeEventListener('scroll', handleViewportChange, true);
        };
    }, [open, closeMenu, computePosition]);

    const handleToggle = () => {
        if (open) {
            closeMenu(false);
        } else {
            computePosition();
            setOpen(true);
        }
    };

    return (
        <div className="admin-wm-menu" ref={containerRef}>
            <button
                ref={triggerRef}
                type="button"
                className="admin-wm-icon-btn"
                aria-label={`More actions for ${course.name}`}
                aria-haspopup="menu"
                aria-expanded={open}
                title="More actions"
                onClick={handleToggle}
            >
                <IconDotsVertical size={16} aria-hidden="true" />
            </button>

            {open && (
                <div
                    role="menu"
                    aria-label={`Actions for ${course.name}`}
                    className="admin-wm-menu-dropdown"
                    style={
                        menuPos && (menuPos.top > 0 || menuPos.right > 0)
                            ? {
                                  position: 'fixed',
                                  top: menuPos.top,
                                  right: menuPos.right,
                                  maxHeight: 'calc(100dvh - 16px)',
                                  overflowY: 'auto',
                              }
                            : undefined
                    }
                >
                    <button
                        type="button"
                        role="menuitem"
                        className="admin-wm-menu-item"
                        onClick={() => {
                            closeMenu(false);
                            onEnroll(course);
                        }}
                    >
                        <IconUserPlus size={15} aria-hidden="true" />
                        <span>Enroll Students</span>
                    </button>

                    <div className="admin-wm-menu-divider" role="separator" />

                    {!course.archivedAt ? (
                        <button
                            type="button"
                            role="menuitem"
                            className="admin-wm-menu-item"
                            style={{ color: 'var(--admin-warm-ink)' }}
                            onClick={() => {
                                closeMenu(false);
                                onArchive(course);
                            }}
                        >
                            <IconArchive size={15} aria-hidden="true" />
                            <span>Archive Course</span>
                        </button>
                    ) : (
                        <>
                            <button
                                type="button"
                                role="menuitem"
                                className="admin-wm-menu-item"
                                style={{ color: 'var(--admin-accent)' }}
                                onClick={() => {
                                    closeMenu(false);
                                    onRestore(course);
                                }}
                            >
                                <IconCheck size={15} aria-hidden="true" />
                                <span>Restore Course</span>
                            </button>
                            <button
                                type="button"
                                role="menuitem"
                                className="admin-wm-menu-item admin-wm-menu-item--danger"
                                onClick={() => {
                                    closeMenu(false);
                                    onHardDelete(course);
                                }}
                            >
                                <IconTrash size={15} aria-hidden="true" />
                                <span>Delete Permanently</span>
                            </button>
                        </>
                    )}
                </div>
            )}
        </div>
    );
};

export const AdminCourseManagement: React.FC<AdminCourseManagementProps> = () => {
    const { navigateTo } = useNavigation('admin');
    const { authContext } = useSecureService();
    const authContextRef = useRef(authContext);
    authContextRef.current = authContext;
    const [courses, setCourses] = useState<Course[]>([]);
    const [users, setUsers] = useState<UserProfile[]>([]);
    const [enrollmentCounts, setEnrollmentCounts] = useState<Record<string, number>>({});
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [typeFilter] = useState<string | null>(null);
    const [teacherFilter, setTeacherFilter] = useState<string>('');
    const [statusFilter, setStatusFilter] = useState<string>('active');

    // Enrollment Modal state
    const [enrollmentModalOpened, setEnrollmentModalOpened] = useState(false);
    const [selectedCourseForEnrollment, setSelectedCourseForEnrollment] = useState<Course | null>(null);

    // Confirmation Dialog state
    const [confirmAction, setConfirmAction] = useState<CourseConfirmAction | null>(null);
    const [confirmBusy, setConfirmBusy] = useState(false);

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            // Use secure version with auth context (PRD-0016 Task 3.11)
            const [allCourses, allUsers] = await Promise.all([
                getAllCourses(),
                getAllUsersSecure(authContextRef.current),
            ]);

            setCourses(allCourses);
            setUsers(
                allUsers.filter(
                    (u) => u.role === 'teacher' || u.role === 'super_admin'
                ) as UserProfile[]
            );

            // Fetch enrollment counts for each course
            const counts: Record<string, number> = {};
            await Promise.all(
                allCourses.map(async (course) => {
                    const enrollments = await getEnrollmentsByCourse(course.id);
                    counts[course.id] = enrollments.filter((e) => e.status === 'active').length;
                })
            );
            setEnrollmentCounts(counts);
        } catch (error) {
            console.error('Error loading admin course data:', error);
            toast.error('Failed to load courses');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadData();
    }, [loadData]);

    const handleArchive = (course: Course) => {
        setConfirmAction({ type: 'archive', course });
    };

    const handleHardDelete = (course: Course) => {
        setConfirmAction({ type: 'hardDelete', course });
    };

    const handleConfirmAction = async () => {
        if (!confirmAction) return;
        const { type, course } = confirmAction;
        setConfirmBusy(true);
        try {
            if (type === 'archive') {
                const res = await archiveCourse(course.id);
                if (res.success) {
                    toast.success(`Archived "${course.name}".`);
                    setConfirmAction(null);
                    await loadData();
                } else {
                    toast.error(res.error || 'Failed to archive course');
                    setConfirmAction(null);
                }
            } else {
                const res = await hardDeleteCourse(course.id);
                if (res.success) {
                    toast.success(`Permanently deleted "${course.name}".`);
                    setConfirmAction(null);
                    await loadData();
                } else {
                    toast.error(res.error || 'Failed to delete course');
                    setConfirmAction(null);
                }
            }
        } catch (err) {
            toast.error(
                type === 'archive'
                    ? 'An unexpected error occurred while archiving the course'
                    : 'Failed to delete course'
            );
            setConfirmAction(null);
        } finally {
            setConfirmBusy(false);
        }
    };

    const handleRestore = async (course: Course) => {
        try {
            const res = await restoreCourse(course.id);
            if (res.success) {
                toast.success(`Restored "${course.name}".`);
                await loadData();
            } else {
                toast.error(res.error || 'Failed to restore course');
            }
        } catch (err) {
            toast.error('Failed to restore course');
        }
    };

    const filteredCourses = useMemo(
        () =>
            courses.filter((course) => {
                const query = searchTerm.toLowerCase();
                const matchesSearch =
                    course.name.toLowerCase().includes(query) ||
                    course.code.toLowerCase().includes(query);
                const matchesType = typeFilter ? course.type === typeFilter : true;
                const matchesTeacher = teacherFilter ? course.ownerId === teacherFilter : true;

                const isArchived = !!course.archivedAt;
                const matchesStatus =
                    statusFilter === 'all'
                        ? true
                        : statusFilter === 'archived'
                          ? isArchived
                          : !isArchived;

                return matchesSearch && matchesType && matchesTeacher && matchesStatus;
            }),
        [courses, searchTerm, typeFilter, teacherFilter, statusFilter]
    );

    const popularCourses = useMemo(
        () =>
            Object.entries(enrollmentCounts)
                .sort(([, a], [, b]) => b - a)
                .slice(0, 3)
                .map(([courseId, count]) => ({
                    course: courses.find((c) => c.id === courseId),
                    count,
                }))
                .filter((entry): entry is { course: Course; count: number } => Boolean(entry.course && entry.count > 0)),
        [courses, enrollmentCounts]
    );

    const handleOpenEnrollment = (course: Course) => {
        setSelectedCourseForEnrollment(course);
        setEnrollmentModalOpened(true);
    };

    const getTeacherName = (ownerId: string): string => {
        const teacher = users.find((u) => u.uid === ownerId);
        if (!teacher) return 'Unknown';
        return (teacher.displayName || teacher.email || 'Unknown') as string;
    };

    return (
        <div className="admin-wm-root admin-wm-stack">
            <div className="admin-wm-group admin-wm-group--between">
                <div className="admin-wm-group" style={{ flex: '1 1 auto' }}>
                    <div className="admin-wm-input-wrap" style={{ width: 'min(100%, 260px)' }}>
                        <span className="admin-wm-input-icon" aria-hidden="true">
                            <IconSearch size={15} />
                        </span>
                        <input
                            type="search"
                            className="admin-wm-input admin-wm-input--with-icon"
                            placeholder="Search courses..."
                            aria-label="Search courses"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.currentTarget.value)}
                        />
                    </div>

                    <select
                        className="admin-wm-select"
                        aria-label="Filter by teacher"
                        value={teacherFilter}
                        onChange={(e) => setTeacherFilter(e.currentTarget.value)}
                        style={{ width: 'min(100%, 210px)' }}
                    >
                        <option value="">All Teachers</option>
                        {users.map((u) => (
                            <option key={u.uid} value={u.uid}>
                                {(u.displayName || u.email) as string}
                            </option>
                        ))}
                    </select>

                    <select
                        className="admin-wm-select"
                        aria-label="Filter by status"
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.currentTarget.value || 'active')}
                        style={{ width: 'min(100%, 160px)' }}
                    >
                        <option value="active">Active Only</option>
                        <option value="archived">Archived Only</option>
                        <option value="all">All Courses</option>
                    </select>
                </div>

                <button
                    type="button"
                    className="admin-wm-btn admin-wm-btn--soft"
                    onClick={() => void loadData()}
                    disabled={loading}
                >
                    Refresh List
                </button>
            </div>

            {/* Basic Analytics */}
            {!loading && popularCourses.length > 0 && (
                <div className="admin-wm-stack admin-wm-stack--sm">
                    <span className="admin-wm-label">Most Popular Courses</span>
                    <div className="admin-wm-group">
                        {popularCourses.map(({ course, count }) => (
                            <span
                                key={course.id}
                                className="admin-wm-badge admin-wm-badge--blue"
                            >
                                {course.name}: {count} students
                            </span>
                        ))}
                    </div>
                </div>
            )}

            {loading ? (
                <div className="admin-wm-sheet admin-wm-empty" role="status">
                    <span className="admin-wm-spinner" aria-hidden="true" />
                    <div className="admin-wm-muted" style={{ marginTop: '10px' }}>
                        Loading courses...
                    </div>
                </div>
            ) : filteredCourses.length === 0 ? (
                <div className="admin-wm-sheet admin-wm-empty">
                    No courses found matching criteria
                </div>
            ) : (
                <div className="admin-wm-table-wrap">
                    <table className="admin-wm-table">
                        <thead>
                            <tr>
                                <th>Course Name / Code</th>
                                <th>Owner (Teacher)</th>
                                <th>Type</th>
                                <th>Students</th>
                                <th>Status</th>
                                <th style={{ textAlign: 'right' }}>Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredCourses.map((course) => {
                                const teacherName = getTeacherName(course.ownerId);
                                return (
                                    <tr key={course.id}>
                                        <td>
                                            <div className="admin-wm-stack" style={{ gap: '4px' }}>
                                                <span style={{ fontWeight: 600 }}>{course.name}</span>
                                                <span>
                                                    <span className="admin-wm-badge">{course.code}</span>
                                                </span>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="admin-wm-group admin-wm-group--nowrap" style={{ gap: '8px' }}>
                                                <span className="admin-wm-avatar" aria-hidden="true">
                                                    {teacherName.charAt(0).toUpperCase() || '?'}
                                                </span>
                                                <span>{teacherName}</span>
                                            </div>
                                        </td>
                                        <td>
                                            <span className="admin-wm-badge admin-wm-badge--blue">
                                                {course.type}
                                            </span>
                                        </td>
                                        <td>
                                            <span className="admin-wm-badge admin-wm-badge--sage">
                                                {enrollmentCounts[course.id] || 0} enrolled
                                            </span>
                                        </td>
                                        <td>
                                            {course.archivedAt ? (
                                                <span className="admin-wm-badge">Archived</span>
                                            ) : (
                                                <span className="admin-wm-badge admin-wm-badge--sage">
                                                    Active
                                                </span>
                                            )}
                                        </td>
                                        <td>
                                            <div className="admin-wm-group admin-wm-group--end admin-wm-group--nowrap" style={{ gap: '4px' }}>
                                                <button
                                                    type="button"
                                                    className="admin-wm-icon-btn admin-wm-icon-btn--accent"
                                                    aria-label={`View details for ${course.name}`}
                                                    title="View Details"
                                                    onClick={() =>
                                                        navigateTo('TEACHER_COURSE_DETAIL', {
                                                            courseId: course.id,
                                                        })
                                                    }
                                                >
                                                    <IconExternalLink size={16} aria-hidden="true" />
                                                </button>

                                                <CourseRowActionMenu
                                                    course={course}
                                                    onEnroll={handleOpenEnrollment}
                                                    onArchive={handleArchive}
                                                    onRestore={(c) => void handleRestore(c)}
                                                    onHardDelete={handleHardDelete}
                                                />
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            <AdminEnrollmentModal
                opened={enrollmentModalOpened}
                onClose={() => setEnrollmentModalOpened(false)}
                course={selectedCourseForEnrollment}
                onSuccess={() => void loadData()}
            />

            <TeacherConfirmDialog
                open={confirmAction !== null}
                title={
                    confirmAction?.type === 'hardDelete'
                        ? 'Delete Course Permanently'
                        : 'Archive Course'
                }
                message={
                    confirmAction?.type === 'hardDelete'
                        ? `Permanently delete "${confirmAction.course.name}"? This cannot be undone.`
                        : `Archive "${confirmAction?.course.name ?? ''}"?`
                }
                confirmLabel={
                    confirmAction?.type === 'hardDelete'
                        ? 'Delete Permanently'
                        : 'Archive Course'
                }
                cancelLabel="Cancel"
                tone={confirmAction?.type === 'hardDelete' ? 'danger' : 'default'}
                busy={confirmBusy}
                onConfirm={handleConfirmAction}
                onCancel={() => {
                    if (!confirmBusy) setConfirmAction(null);
                }}
            />
        </div>
    );
};
