import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    IconArchive,
    IconArchiveOff,
    IconArrowUpRight,
    IconBook2,
    IconCopy,
    IconPencil,
    IconPlus,
    IconRefresh,
    IconSearch,
    IconTrash,
    IconWorld,
    IconX,
} from '@tabler/icons-react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useClipboard } from '../core/platform/hooks/useClipboard';
import {
    getCoursesByOwner,
    getAllCourses,
    getCourseTypes,
    archiveCourse,
    restoreCourse,
    hardDeleteCourse,
} from '../services/courseManager';
import type { Course } from '../types/course.types';
import { CourseCreateModal } from '../components/course/CourseCreateModal';
import {
    WorkspaceLedgerLayout,
    TeacherMetricStrip,
    TeacherUnderlineTabs,
    TeacherStateBlock,
    TeacherConfirmDialog,
    createTeacherOriginState,
    readTeacherOriginState,
    toast,
    type TeacherBreadcrumbItem,
    type TeacherMetricItem,
    type TeacherUnderlineTabItem,
} from '../components/teacher-ui';
import { FEATURE_IDS } from '../config/featureRegistry';
import {
    courseInitials,
    courseVisibilityLabel,
    courseVisibilityTone,
    formatCourseDuration,
    formatCourseVietnamDate,
    getDaysUntilHardDelete,
} from './teacher-courses/coursePresentation';
import './teacher-courses/TeacherCourses.css';

type StatusTab = 'active' | 'archived' | 'all';
type SortOption = 'newest' | 'name' | 'type';

type PendingConfirmation =
    | { readonly kind: 'archive'; readonly course: Course }
    | { readonly kind: 'delete'; readonly course: Course };

const BREADCRUMBS: readonly TeacherBreadcrumbItem[] = [
    { label: 'Home', route: 'TEACHER_HOME' },
    { label: 'Courses' },
];

const DEFAULT_COURSE_TYPES = ['IELTS', 'TOEIC', 'THCS', 'THPT', 'Communicative'] as const;
const VALID_TABS: readonly StatusTab[] = ['active', 'archived', 'all'];
const VALID_SORTS: readonly SortOption[] = ['newest', 'name', 'type'];

function parseInitialTab(tab?: string): StatusTab {
    return VALID_TABS.includes(tab as StatusTab) ? (tab as StatusTab) : 'active';
}

function parseInitialSort(sort?: string): SortOption {
    return VALID_SORTS.includes(sort as SortOption) ? (sort as SortOption) : 'newest';
}

const TeacherCoursesPage: React.FC = () => {
    const location = useLocation();
    const restoredOrigin = useMemo(() => readTeacherOriginState(location.state), [location.state]);
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const scrollRestoredRef = useRef(false);
    const requestIdRef = useRef(0);

    const { user, profile, loading: authLoading } = useAuth();
    const { navigateTo } = useNavigation('teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.courses);
    const { writeText } = useClipboard();

    const isSuperAdmin = profile?.role === 'super_admin';

    const [courses, setCourses] = useState<Course[]>([]);
    const [courseTypes, setCourseTypes] = useState<string[]>([...DEFAULT_COURSE_TYPES]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);

    const [statusTab, setStatusTab] = useState<StatusTab>(() => parseInitialTab(restoredOrigin?.tab));
    const [searchTerm, setSearchTerm] = useState(() => restoredOrigin?.search ?? '');
    const [filterType, setFilterType] = useState(() => restoredOrigin?.filters?.type ?? '');
    const [sortBy, setSortBy] = useState<SortOption>(() =>
        parseInitialSort(restoredOrigin?.filters?.sort),
    );

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [courseToEdit, setCourseToEdit] = useState<Course | null>(null);
    const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
    const [confirmBusy, setConfirmBusy] = useState(false);
    const [restoringCourseId, setRestoringCourseId] = useState<string | null>(null);

    const loadCourses = useCallback(
        async (isManualRefresh = false) => {
            if (authLoading) return;
            if (!user?.uid) {
                setCourses([]);
                setLoading(false);
                setRefreshing(false);
                return;
            }

            const reqId = ++requestIdRef.current;
            if (isManualRefresh) {
                setRefreshing(true);
            } else {
                setLoading(true);
            }
            setLoadError(null);

            try {
                const [fetchedCourses, fetchedTypes] = await Promise.all([
                    isSuperAdmin ? getAllCourses() : getCoursesByOwner(user.uid),
                    getCourseTypes().catch(() => []),
                ]);
                if (reqId !== requestIdRef.current) return;

                setCourses(fetchedCourses);
                const mergedTypes = new Set<string>(DEFAULT_COURSE_TYPES);
                for (const def of fetchedTypes) {
                    if (def?.name?.trim()) mergedTypes.add(def.name.trim());
                }
                for (const item of fetchedCourses) {
                    if (item?.type?.trim()) mergedTypes.add(item.type.trim());
                }
                setCourseTypes(Array.from(mergedTypes));
            } catch (error) {
                console.error('Error loading courses:', error);
                if (reqId !== requestIdRef.current) return;
                setLoadError('Could not load courses. Please try again.');
                setCourses([]);
            } finally {
                if (reqId === requestIdRef.current) {
                    setLoading(false);
                    setRefreshing(false);
                }
            }
        },
        [authLoading, isSuperAdmin, user?.uid],
    );

    useEffect(() => {
        void loadCourses(false);
        return () => {
            requestIdRef.current += 1;
        };
    }, [loadCourses]);

    useEffect(() => {
        if (loading || scrollRestoredRef.current || typeof restoredOrigin?.scrollTop !== 'number') {
            return;
        }
        scrollRestoredRef.current = true;
        const container = viewportRef.current;
        if (container) {
            container.scrollTop = restoredOrigin.scrollTop;
        }
    }, [loading, restoredOrigin?.scrollTop]);

    const statusCounts = useMemo(() => {
        let active = 0;
        let archived = 0;
        let discoverable = 0;
        for (const course of courses) {
            if (course.archivedAt) {
                archived += 1;
            } else {
                active += 1;
                if (course.visibility === 'public' || course.visibility === 'protected') {
                    discoverable += 1;
                }
            }
        }
        return { all: courses.length, active, archived, discoverable };
    }, [courses]);

    const filteredCourses = useMemo(() => {
        const query = searchTerm.trim().toLowerCase();
        const matches = courses.filter((course) => {
            const isArchived = Boolean(course.archivedAt);
            if (statusTab === 'active' && isArchived) return false;
            if (statusTab === 'archived' && !isArchived) return false;
            if (filterType && course.type !== filterType) return false;
            if (!query) return true;
            const name = (course.name || '').toLowerCase();
            const code = (course.code || '').toLowerCase();
            return name.includes(query) || code.includes(query);
        });

        return [...matches].sort((left, right) => {
            switch (sortBy) {
                case 'name':
                    return (left.name || '').localeCompare(right.name || '');
                case 'type': {
                    const typeCmp = (left.type || '').localeCompare(right.type || '');
                    if (typeCmp !== 0) return typeCmp;
                    return (left.name || '').localeCompare(right.name || '');
                }
                case 'newest':
                default:
                    return (right.createdAt || 0) - (left.createdAt || 0);
            }
        });
    }, [courses, filterType, searchTerm, sortBy, statusTab]);

    const buildCurrentOriginState = useCallback(
        () =>
            createTeacherOriginState({
                originRoute: 'TEACHER_COURSES',
                originLabel: 'Courses',
                tab: statusTab,
                search: searchTerm,
                filters: {
                    sort: sortBy,
                    ...(filterType ? { type: filterType } : {}),
                },
                scrollTop: viewportRef.current?.scrollTop ?? 0,
            }),
        [filterType, searchTerm, sortBy, statusTab],
    );

    const handleOpenCourse = useCallback(
        (course: Course) => {
            trackAction('openCourse', { courseId: course.id });
            navigateTo('TEACHER_COURSE_DETAIL', { courseId: course.id }, {
                reason: 'open_course_detail',
                state: buildCurrentOriginState(),
            });
        },
        [buildCurrentOriginState, navigateTo, trackAction],
    );

    const handleCopyCode = useCallback(
        async (course: Course) => {
            const copied = await writeText(course.code);
            if (copied) {
                trackAction('copyCourseCode', { courseId: course.id });
                toast.success(`Copied course code ${course.code}.`);
            } else {
                toast.error('Could not copy course code.');
            }
        },
        [trackAction, writeText],
    );

    const handleRestoreCourse = useCallback(
        async (course: Course) => {
            if (restoringCourseId) return;
            setRestoringCourseId(course.id);
            try {
                const res = await restoreCourse(course.id);
                if (res.success) {
                    trackAction('restoreCourse', { courseId: course.id });
                    toast.success(`Restored course "${course.name}".`);
                    await loadCourses(true);
                } else {
                    toast.error(res.error || `Could not restore "${course.name}".`);
                }
            } catch (error) {
                console.error('Error restoring course:', error);
                toast.error('An unexpected error occurred while restoring the course.');
            } finally {
                setRestoringCourseId(null);
            }
        },
        [loadCourses, restoringCourseId, trackAction],
    );

    const handleConfirmAction = useCallback(async () => {
        if (!pendingConfirm) return;
        const { kind, course } = pendingConfirm;
        setConfirmBusy(true);
        try {
            if (kind === 'archive') {
                const res = await archiveCourse(course.id);
                if (!res.success) {
                    toast.error(res.error || `Could not archive "${course.name}".`);
                    return;
                }
                trackAction('archiveCourse', { courseId: course.id });
                toast.success(`Archived course "${course.name}".`);
                setPendingConfirm(null);
                await loadCourses(true);
                return;
            }

            const res = await hardDeleteCourse(course.id);
            if (!res.success) {
                toast.error(res.error || `Could not delete "${course.name}".`);
                return;
            }
            trackAction('deleteCourse', { courseId: course.id });
            toast.success(`Permanently deleted course "${course.name}".`);
            setPendingConfirm(null);
            await loadCourses(true);
        } catch (error) {
            console.error('Error applying course lifecycle action:', error);
            toast.error('An unexpected error occurred while updating the course.');
        } finally {
            setConfirmBusy(false);
        }
    }, [loadCourses, pendingConfirm, trackAction]);

    const metricItems = useMemo<TeacherMetricItem[]>(
        () => [
            {
                id: 'active-courses',
                label: 'Active Courses',
                value: statusCounts.active,
                note: `${statusCounts.all} total`,
                icon: <IconBook2 size={17} stroke={1.65} />,
                testId: 'metric-active-courses',
            },
            {
                id: 'discoverable-courses',
                label: 'Discoverable',
                value: statusCounts.discoverable,
                note: 'Public & protected',
                icon: <IconWorld size={17} stroke={1.65} />,
                testId: 'metric-discoverable-courses',
            },
            {
                id: 'archived-courses',
                label: 'Archived',
                value: statusCounts.archived,
                note: statusCounts.archived > 0 ? 'Hidden from students' : 'None archived',
                icon: <IconArchive size={17} stroke={1.65} />,
                testId: 'metric-archived-courses',
            },
        ],
        [statusCounts],
    );

    const tabItems = useMemo<TeacherUnderlineTabItem<StatusTab>[]>(
        () => [
            { id: 'active', label: 'Active', count: statusCounts.active },
            { id: 'archived', label: 'Archived', count: statusCounts.archived },
            { id: 'all', label: 'All', count: statusCounts.all },
        ],
        [statusCounts],
    );

    const confirmCopy = useMemo(() => {
        if (!pendingConfirm) return null;
        if (pendingConfirm.kind === 'archive') {
            return {
                title: `Archive "${pendingConfirm.course.name}"?`,
                message:
                    'Archiving moves this course to the Archived tab and pauses student access. You can restore it later.',
                confirmLabel: confirmBusy ? 'Archiving...' : 'Archive Course',
                tone: 'default' as const,
            };
        }
        return {
            title: `Delete "${pendingConfirm.course.name}" permanently?`,
            message:
                'This action cannot be undone and removes all modules and material links. Existing student test records remain preserved.',
            confirmLabel: confirmBusy ? 'Deleting...' : 'Delete Permanently',
            tone: 'danger' as const,
        };
    }, [confirmBusy, pendingConfirm]);

    const hasFilters = Boolean(searchTerm.trim() || filterType);

    let ledgerBody: React.ReactNode;
    if (authLoading || loading) {
        ledgerBody = <TeacherStateBlock variant="loading" title="Loading courses..." />;
    } else if (loadError) {
        ledgerBody = (
            <TeacherStateBlock
                variant="error"
                title={loadError}
                actionLabel="Retry"
                onAction={() => void loadCourses(false)}
            />
        );
    } else if (courses.length === 0) {
        ledgerBody = (
            <TeacherStateBlock
                variant="empty"
                title="No courses yet"
                detail="Create your first course to organize modules, materials, and class delivery."
                actionLabel="Create Course"
                onAction={() => {
                    setCourseToEdit(null);
                    setIsModalOpen(true);
                }}
            />
        );
    } else if (filteredCourses.length === 0) {
        ledgerBody = (
            <TeacherStateBlock
                variant="empty"
                title={
                    statusTab === 'archived' && !hasFilters
                        ? 'No archived courses'
                        : 'No courses match these filters'
                }
                actionLabel={hasFilters || statusTab !== 'all' ? 'Clear filters' : undefined}
                onAction={
                    hasFilters || statusTab !== 'all'
                        ? () => {
                              setSearchTerm('');
                              setFilterType('');
                              setStatusTab('all');
                          }
                        : undefined
                }
            />
        );
    } else {
        ledgerBody = (
            <div className="tco-ledger" role="region" aria-label="Courses ledger">
                <div className="tco-ledger__head" aria-hidden="true">
                    <span>Course &amp; Code</span>
                    <span>Type &amp; Visibility</span>
                    <span>Duration</span>
                    <span className="tco-col-right">Actions</span>
                </div>
                {filteredCourses.map((course) => {
                    const isArchived = Boolean(course.archivedAt);
                    const daysUntilDelete = isArchived
                        ? getDaysUntilHardDelete(course.hardDeleteAt)
                        : null;
                    const visTone = courseVisibilityTone(course.visibility);

                    return (
                        <article
                            key={course.id}
                            className={`tco-ledger__row${isArchived ? ' is-archived' : ''}`}
                        >
                            <div className="tco-ledger__primary">
                                <span
                                    className={`tco-monogram${isArchived ? ' is-archived' : ''}`}
                                    aria-hidden="true"
                                >
                                    {courseInitials(course.name)}
                                </span>
                                <div className="tco-ledger__copy">
                                    <button
                                        type="button"
                                        className="tco-row-link"
                                        onClick={() => handleOpenCourse(course)}
                                    >
                                        {course.name}
                                    </button>
                                    <div className="tco-row-meta">
                                        <button
                                            type="button"
                                            className="tco-code-btn"
                                            aria-label={`Copy course code ${course.code}`}
                                            title="Copy course code"
                                            onClick={() => void handleCopyCode(course)}
                                        >
                                            <code>{course.code}</code>
                                            <IconCopy size={12} stroke={1.8} aria-hidden="true" />
                                        </button>
                                        {isArchived && daysUntilDelete !== null && (
                                            <span className="tco-pill is-warm">
                                                Deletes in {daysUntilDelete}{' '}
                                                {daysUntilDelete === 1 ? 'day' : 'days'}
                                            </span>
                                        )}
                                        {isArchived && daysUntilDelete === null && (
                                            <span className="tco-pill is-archived">Archived</span>
                                        )}
                                        <span>
                                            Created {formatCourseVietnamDate(course.createdAt)}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            <div className="tco-ledger__taxonomy">
                                {course.type && (
                                    <span className="tco-pill is-neutral">{course.type}</span>
                                )}
                                <span className={`tco-pill ${visTone}`}>
                                    {courseVisibilityLabel(course.visibility)}
                                </span>
                            </div>

                            <div className="tco-ledger__duration">
                                {formatCourseDuration(course.duration)}
                            </div>

                            <div className="tco-icon-rail">
                                <button
                                    type="button"
                                    className="tco-icon-btn"
                                    title={`Open ${course.name}`}
                                    aria-label={`Open ${course.name}`}
                                    onClick={() => handleOpenCourse(course)}
                                >
                                    <IconArrowUpRight size={15} stroke={1.8} aria-hidden="true" />
                                </button>
                                {!isArchived ? (
                                    <>
                                        <button
                                            type="button"
                                            className="tco-icon-btn"
                                            title={`Edit ${course.name}`}
                                            aria-label={`Edit ${course.name}`}
                                            onClick={() => {
                                                trackAction('editCourse', { courseId: course.id });
                                                setCourseToEdit(course);
                                                setIsModalOpen(true);
                                            }}
                                        >
                                            <IconPencil size={15} stroke={1.8} aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            className="tco-icon-btn"
                                            title={`Archive ${course.name}`}
                                            aria-label={`Archive ${course.name}`}
                                            onClick={() =>
                                                setPendingConfirm({ kind: 'archive', course })
                                            }
                                        >
                                            <IconArchive size={15} stroke={1.8} aria-hidden="true" />
                                        </button>
                                    </>
                                ) : (
                                    <>
                                        <button
                                            type="button"
                                            className="tco-icon-btn"
                                            title={`Restore ${course.name}`}
                                            aria-label={`Restore ${course.name}`}
                                            disabled={restoringCourseId === course.id}
                                            onClick={() => void handleRestoreCourse(course)}
                                        >
                                            <IconArchiveOff
                                                size={15}
                                                stroke={1.8}
                                                aria-hidden="true"
                                            />
                                        </button>
                                        <button
                                            type="button"
                                            className="tco-icon-btn is-danger"
                                            title={`Delete ${course.name} permanently`}
                                            aria-label={`Delete ${course.name} permanently`}
                                            onClick={() =>
                                                setPendingConfirm({ kind: 'delete', course })
                                            }
                                        >
                                            <IconTrash size={15} stroke={1.8} aria-hidden="true" />
                                        </button>
                                    </>
                                )}
                            </div>
                        </article>
                    );
                })}
            </div>
        );
    }

    return (
        <>
            <WorkspaceLedgerLayout
                route="TEACHER_COURSES"
                pageTitle="Courses"
                documentTitle="Courses — LuyenTap"
                breadcrumbs={BREADCRUMBS}
                viewportRef={viewportRef}
                mainClassName="teacher-courses-page"
                topContext={
                    <div className="tco-top-context">
                        <TeacherMetricStrip items={metricItems} ariaLabel="Courses summary" />
                    </div>
                }
                tabs={
                    <TeacherUnderlineTabs
                        items={tabItems}
                        activeId={statusTab}
                        onChange={(nextTab) => {
                            setStatusTab(nextTab);
                            trackAction('filterCourses', { status: nextTab });
                        }}
                        ariaLabel="Filter courses by status"
                    />
                }
                toolbar={
                    <div className="tco-toolbar">
                        <div className="tco-search-field">
                            <IconSearch
                                size={15}
                                stroke={1.8}
                                aria-hidden="true"
                                className="tco-search-field__icon"
                            />
                            <input
                                type="search"
                                aria-label="Search courses by name or code"
                                placeholder="Search courses by name or code..."
                                value={searchTerm}
                                onChange={(event) => {
                                    setSearchTerm(event.currentTarget.value);
                                    trackAction('searchCourses');
                                }}
                            />
                            {searchTerm && (
                                <button
                                    type="button"
                                    className="tco-search-field__clear"
                                    aria-label="Clear search"
                                    onClick={() => setSearchTerm('')}
                                >
                                    <IconX size={14} stroke={2} aria-hidden="true" />
                                </button>
                            )}
                        </div>

                        <div className="tco-toolbar__right">
                            {hasFilters && (
                                <button
                                    type="button"
                                    className="tco-quiet-btn"
                                    onClick={() => {
                                        setSearchTerm('');
                                        setFilterType('');
                                    }}
                                >
                                    Clear
                                </button>
                            )}
                            <select
                                className="tco-select"
                                aria-label="Filter by course type"
                                value={filterType}
                                onChange={(event) => {
                                    const nextType = event.currentTarget.value;
                                    setFilterType(nextType);
                                    trackAction('filterCourses', { type: nextType || 'all' });
                                }}
                            >
                                <option value="">All types</option>
                                {courseTypes.map((typeName) => (
                                    <option key={typeName} value={typeName}>
                                        {typeName}
                                    </option>
                                ))}
                            </select>
                            <select
                                className="tco-select"
                                aria-label="Sort courses"
                                value={sortBy}
                                onChange={(event) => {
                                    const nextSort = event.currentTarget.value as SortOption;
                                    setSortBy(nextSort);
                                    trackAction('sortCourses', { sort: nextSort });
                                }}
                            >
                                <option value="newest">Sort: Newest</option>
                                <option value="name">Sort: Name A–Z</option>
                                <option value="type">Sort: Type</option>
                            </select>
                            <button
                                type="button"
                                className="tco-btn"
                                disabled={refreshing || loading}
                                onClick={() => {
                                    trackAction('refreshCourses');
                                    void loadCourses(true);
                                }}
                            >
                                <IconRefresh
                                    size={14}
                                    stroke={1.8}
                                    className={refreshing ? 'tco-spin' : undefined}
                                    aria-hidden="true"
                                />
                                <span>Refresh</span>
                            </button>
                            <button
                                type="button"
                                className="tco-btn is-primary"
                                onClick={() => {
                                    trackAction('createCourse');
                                    setCourseToEdit(null);
                                    setIsModalOpen(true);
                                }}
                            >
                                <IconPlus size={15} stroke={2} aria-hidden="true" />
                                <span>Create Course</span>
                            </button>
                        </div>
                    </div>
                }
            >
                {ledgerBody}
            </WorkspaceLedgerLayout>

            <CourseCreateModal
                opened={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                onSuccess={() => {
                    setIsModalOpen(false);
                    void loadCourses(true);
                }}
                courseToEdit={courseToEdit}
            />

            <TeacherConfirmDialog
                open={Boolean(pendingConfirm && confirmCopy)}
                title={confirmCopy?.title ?? 'Confirm action'}
                message={confirmCopy?.message ?? ''}
                confirmLabel={confirmCopy?.confirmLabel}
                tone={confirmCopy?.tone}
                busy={confirmBusy}
                onCancel={() => {
                    if (!confirmBusy) setPendingConfirm(null);
                }}
                onConfirm={handleConfirmAction}
            />
        </>
    );
};

export default TeacherCoursesPage;
